#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const { parseArgs } = require("node:util");
const { compare, MAX_CHARS } = require("../docs/prefab-diff.js");

const usage = "node scripts/review.js before.prefab after.prefab [--json]";
const help = `${usage}
Compare two local Creator Prefabs, read-only. UTF-8, up to 2 MiB per file.
--json  Print the web comparison result, including changed values.
Exit 0  Comparison complete with no review flags
Exit 1  Manual review required
Exit 2  Invalid arguments or input`;

const errors = {
    usage,
    read: "Provide a readable, regular file.",
    size: "Each file must be at most 2 MiB.",
    utf8: "Use valid UTF-8.",
    json: "Check the JSON syntax of both files.",
    prefab: "Choose two Creator Prefab object tables.",
    limit: "The Prefab exceeds the comparison complexity limit.",
};

function invalid(error, input) {
    return { ok: false, same: false, review: true, total: 0, truncated: false, changes: [], warnings: [], error, input };
}

function readBytes(file) {
    const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    try {
        const stat = fs.fstatSync(descriptor);
        if (!stat.isFile()) return "read";
        // The browser limits decoded characters. Limit bytes before allocation as well.
        if (stat.size > MAX_CHARS) return "size";
        const bytes = Buffer.allocUnsafe(stat.size);
        let offset = 0;
        while (offset < bytes.length) {
            const count = fs.readSync(descriptor, bytes, offset, bytes.length - offset);
            if (!count) return "read";
            offset += count;
        }
        return fs.fstatSync(descriptor).size === stat.size ? bytes : "read";
    } finally {
        fs.closeSync(descriptor);
    }
}

function review(files) {
    if (files.length !== 2) return invalid("usage");
    const texts = [];
    for (const [index, input] of ["before", "after"].entries()) {
        try {
            const bytes = readBytes(files[index]);
            if (typeof bytes === "string") return invalid(bytes, input);
            texts.push(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        } catch (error) {
            return invalid(error.code === "ERR_ENCODING_INVALID_ENCODED_DATA" ? "utf8" : "read", input);
        }
    }
    return compare(...texts);
}

function print(result) {
    if (result.help) return console.log(help);
    if (!result.ok) {
        const side = result.input ? ` ${result.input}` : "";
        return console.error(`[review${side}] ${errors[result.error] || "Comparison failed."}`);
    }
    console.log(result.same ? "Identical Prefab text." : `Prefab text differs. Changed fields: ${result.total}`);
    for (const { path, component, field, before, after, kind } of result.changes) {
        const show = kind === "text" ? JSON.stringify : String;
        console.log(`${path}  ${component}.${field} [${kind}]  ${show(before)} -> ${show(after)}`);
    }
    if (result.truncated) console.log("Some values or changes were shortened or omitted.");
    if (result.review) console.log(`Manual review required (${result.warnings.join(", ")}).`);
    if (!result.same) console.log("Confirm the intended node and appearance in Creator.");
}

function main(args) {
    let flags;
    try {
        flags = parseArgs({ args, allowPositionals: true, options: {
            json: { type: "boolean" }, help: { type: "boolean", short: "h" },
        } });
    } catch {
        flags = { values: { json: args.includes("--json") }, positionals: [] };
    }
    const result = flags.values.help ? { help } : review(flags.positionals);
    if (flags.values.json) console.log(JSON.stringify(result));
    else print(result);
    if (!result.help) process.exitCode = !result.ok ? 2 : result.review ? 1 : 0;
}

main(process.argv.slice(2));
