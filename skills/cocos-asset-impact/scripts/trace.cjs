#!/usr/bin/env node
"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { accepts, createIndex, imagePath } = require("./impact.js");

const help = `Trace saved Cocos Creator 3.8.8 asset references locally with Node.js 22+.

  node trace.cjs --project <directory> --asset <path, filename or UUID> [--json]
  node trace.cjs --project <directory> --list [--filter <substring>] [--json]
  node trace.cjs --project <directory> --asset <path> --checklist [--lang zh]
  node trace.cjs --project <directory> --base HEAD [--head <ref>] [--lang zh | --json]

  --asset       Example: assets/ui/banner.png or db://assets/ui/banner.png
  --list        List indexed paths from .meta files
  --limit       Maximum results, 1–500 (default 50)
  --max-depth   Maximum reference chain length, 1–16 (default 8)
  --checklist   Print a Markdown retest list for one asset
  --base        Compare changed images and metadata from a Git ref to the working tree
  --head        Compare two local commits instead of reading the working tree
  --lang        Markdown language, en (default) or zh
  --json        Print one JSON object, including errors

Scans .meta, .prefab, .scene, .anim and .mtl under assets/. Warnings identify
skipped entries and checks still needed for runtime loading. Exit 0 for a
successful query, 1 for an unresolved asset, 2 for usage or project errors.`;

const maxBytes = 32 * 1024 * 1024;
const readers = 8;

function number(value, upper, option) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > upper) throw Error(`Use ${option} between 1 and ${upper}.`);
    return n;
}

async function fileText(file) {
    const stat = await fs.lstat(file);
    if (!stat.isFile()) throw Error("Expected a regular file");
    if (stat.size > maxBytes) throw Error("File exceeds 32 MiB");
    return new TextDecoder("utf-8", { fatal: true }).decode(await fs.readFile(file));
}

async function readProject(project, { list = false, inventory = false } = {}, job) {
    if (!project?.trim()) throw Error("Choose a Creator project with --project <directory>.");
    const root = path.resolve(project);
    const pkg = JSON.parse(await fileText(path.join(root, "package.json")).catch(() => "null"));
    if (pkg?.creator?.version !== "3.8.8") throw Error("Choose the project folder whose package.json sets creator.version to 3.8.8.");
    const index = createIndex();
    const paths = new Set();
    const folders = ["assets"];
    job?.setPhase("scanning-assets");
    while (folders.length) {
        job?.throwIfCancelled();
        const folder = folders.pop();
        const directory = path.join(root, folder);
        let entries;
        try {
            if (!(await fs.lstat(directory)).isDirectory()) throw Error();
            entries = await fs.readdir(directory, { withFileTypes: true });
        } catch {
            if (folder === "assets") throw Error("Choose a readable project with a regular assets/ directory.");
            index.warn(folder, "Could not read directory");
            continue;
        }
        const files = [];
        for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
            const name = `${folder}/${entry.name}`;
            if (entry.isSymbolicLink()) index.warn(name, "Skipped link");
            else if (entry.isDirectory()) folders.push(name);
            else if (entry.isFile()) {
                if (inventory) paths.add(name);
                if (accepts(name) && (!list || name.endsWith(".meta"))) files.push(name);
            }
        }
        for (let i = 0; i < files.length; i += readers) {
            job?.throwIfCancelled();
            const names = files.slice(i, i + readers);
            const results = await Promise.allSettled(names.map(name => fileText(path.join(root, name))));
            for (const [n, result] of results.entries()) {
                if (result.status === "fulfilled") index.add(names[n], result.value);
                else index.warn(names[n], result.reason.message === "File exceeds 32 MiB" ? result.reason.message : "Could not read a regular UTF-8 file");
            }
        }
    }
    return { index, files: paths };
}

async function scanProject(project, { asset, limit = 50, maxDepth = 8, list, filter = "" }, job) {
    if (list && asset !== undefined) throw Error("Choose either --asset or --list.");
    if (!list && !asset?.trim()) throw Error("Pass --asset <path, filename or UUID> or use --list.");
    if (!list && filter) throw Error("Use --filter with --list.");
    limit = number(limit, 500, "--limit");
    maxDepth = number(maxDepth, 16, "--max-depth");
    const { index } = await readProject(project, { list }, job);
    if (list) {
        const paths = index.list().filter(name => name.toLowerCase().includes(filter.toLowerCase()));
        return { ok: true, paths: paths.slice(0, limit), total: paths.length, truncated: paths.length > limit };
    }
    job?.setPhase("tracing-references");
    return index.trace(asset, { maxDepth, limit });
}

async function review(project, params, job) {
    const { asset, base, head, lang = "en" } = params;
    if (!["en", "zh"].includes(lang)) throw Error("Choose en or zh for --lang.");
    if (head !== undefined && base === undefined) throw Error("Use --head with --base.");
    const options = {
        limit: number(params.limit ?? 50, 500, "--limit"),
        maxDepth: number(params.maxDepth ?? 8, 16, "--max-depth"),
    };
    let report;
    if (base !== undefined) {
        const { changedImages } = require("./changes.cjs");
        report = await changedImages(project, params, options, job, readProject);
    } else {
        if (!asset?.trim()) throw Error("Pass --asset for one asset or --base for a Git comparison.");
        const { index, files } = await readProject(project, { inventory: true }, job);
        const after = index.trace(asset, options);
        if (!after.ok) throw Object.assign(Error(after.error), { code: "UNRESOLVED_ASSET" });
        const path = after.target.path;
        const flags = imagePath.test(path) && !files.has(path) ? ["head-file"] : [];
        report = { items: [{ path, state: "selected", after, flags }], total: 1, truncated: false };
    }
    for (const item of report.items) {
        const traces = [item.before, item.after, item.stale].filter(Boolean);
        if (traces.some(trace => trace.truncated)) report.truncated = true;
        if (traces.some(trace => trace.warnings?.some(w => !["dynamic", "overrides"].includes(w.code))) && !item.flags.includes("partial")) {
            item.flags.push("partial");
        }
    }
    const { formatChecklist } = require("./checklist.js");
    return { ok: true, ...report, markdown: formatChecklist(report, { lang }) };
}

function format(result) {
    if (!result.ok) return result.error;
    const lines = [];
    if (result.paths) lines.push(...result.paths, `${result.total} candidate paths`);
    else {
        lines.push(`${result.target.path} · ${result.stats.direct} direct · ${result.stats.indirect} indirect`);
        const location = edge => [edge.path, edge.node, [edge.component, edge.field].filter(Boolean).join(".")].filter(Boolean).join("  ");
        for (const hit of result.direct) lines.push(`  → ${location(hit)}`);
        for (const hit of result.indirect) lines.push(`  ↳ ${hit.chain.map(location).join(" → ")}`);
        for (const warning of result.warnings) lines.push(["Check", warning.path, warning.message].filter(Boolean).join(" · "));
    }
    if (result.truncated) lines.push("Partial results. Check --limit and --max-depth.");
    return lines.join("\n");
}

async function main() {
    const { values } = parseArgs({ options: {
        project: { type: "string" }, asset: { type: "string" }, list: { type: "boolean" }, filter: { type: "string" },
        checklist: { type: "boolean" }, lang: { type: "string" }, base: { type: "string" }, head: { type: "string" },
        limit: { type: "string" }, "max-depth": { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
    } });
    if (values.help) return console.log(help);
    if (values.head !== undefined && values.base === undefined) throw Error("Use --head with --base.");
    if (values.checklist || values.base !== undefined) {
        if (values.list || values.filter !== undefined) throw Error("Use --list and --filter separately from checklists.");
        if (values.json && (values.checklist || values.lang !== undefined)) throw Error("Choose either --json or Markdown output.");
        const result = await review(values.project, { ...values, maxDepth: values["max-depth"] });
        return console.log(values.json ? JSON.stringify(result) : result.markdown);
    }
    if (values.lang !== undefined) throw Error("Use --lang with --checklist or --base.");
    const result = await scanProject(values.project, { ...values, maxDepth: values["max-depth"] });
    if (!result.ok) process.exitCode = 1;
    console.log(values.json ? JSON.stringify(result) : format(result));
}

if (require.main === module) main().catch(error => {
    const message = error instanceof SyntaxError ? "Check the project's package.json format." : error.message;
    if (process.argv.includes("--json")) console.log(JSON.stringify({ ok: false, error: message }));
    else console.error(message);
    process.exitCode = error.code === "UNRESOLVED_ASSET" ? 1 : 2;
});

module.exports = { scanProject, review };
