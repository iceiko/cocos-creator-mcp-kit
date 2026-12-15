#!/usr/bin/env node
"use strict";

// An independent check of the demo's assets. Uses no engine, CLI or MCP code.
const fs = require("node:fs");
const path = require("node:path");

const fixture = path.resolve(__dirname, "../tools/cocos-mcp/test/fixtures/headless-project");
const usage = "Usage: node scripts/verify.js <project-directory> <original|edited>";

function manifest(root, expected) {
    const files = new Map();
    function visit(relative) {
        const absolute = path.join(root, "assets", relative);
        const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
        if (!stat) throw new Error(`Missing assets/${relative}`);
        if (stat.isSymbolicLink()) throw new Error(`Unexpected link at assets/${relative}`);
        if (stat.isDirectory()) {
            const children = fs.readdirSync(absolute);
            if (!children.length) throw new Error(`Empty directory at assets/${relative}`);
            for (const child of children) visit(relative ? `${relative}/${child}` : child);
            return;
        }
        if (!stat.isFile() || (expected && !expected.has(relative))) throw new Error(`Unexpected file assets/${relative}`);
        files.set(relative, absolute);
    }
    visit("");
    return files;
}

function labelAt(items, nodePath) {
    const [root, ...children] = nodePath.split("/");
    let node = items[items[0].data.__id__];
    if (node._name !== root) throw new Error(`Title.prefab expected root ${root}`);
    for (const name of children) {
        node = node._children.map((child) => items[child.__id__]).find((child) => child._name === name);
        if (!node) throw new Error(`Title.prefab missing node ${nodePath}`);
    }
    const label = node._components.map((ref) => items[ref.__id__]).find((item) => item.__type__ === "cc.Label");
    if (!label) throw new Error(`Title.prefab missing ${nodePath} cc.Label`);
    return label;
}

function expectedPrefab(original, stage) {
    const items = JSON.parse(original);
    const badge = labelAt(items, "Title/Badge");
    const { r, g, b, a } = badge._color;
    if (badge._string !== "new" || [r, g, b, a].some((value) => value !== 255)) {
        throw new Error('Fixture Title.prefab expected Title/Badge cc.Label.string = "new" and color = #ffffff');
    }
    if (stage === "original") return original;
    badge._string = "SALE";
    badge._color.g = 189;
    badge._color.b = 57;
    return Buffer.from(JSON.stringify(items, null, 2));
}

function describeDifference(name, expected, actual) {
    const prefix = `assets/${name}`;
    // Report which of the two similar labels changed, even when the target was missed.
    if (name === "Title.prefab") {
        const wanted = JSON.parse(expected);
        const got = JSON.parse(actual);
        for (const node of ["Title/Sub/Badge2", "Title/Badge"]) {
            const before = labelAt(wanted, node);
            const after = labelAt(got, node);
            for (const key of ["_string", "_color"]) {
                if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
                    return `${prefix} ${node} cc.Label.${key.slice(1)} expected ${JSON.stringify(before[key])}, got ${JSON.stringify(after[key])}`;
                }
            }
        }
    }
    const a = expected.toString().split("\n");
    const b = actual.toString().split("\n");
    let index = 0;
    while (index < a.length && a[index] === b[index]) index++;
    const key = /^\s*"([^"]+)"\s*:/.exec(a[index] || b[index] || "")?.[1];
    return `${prefix} differs at line ${index + 1}${key ? ` (${key})` : ""}. Expected the exact demo bytes, including line endings.`;
}

function verify(projectDir, stage) {
    if (!projectDir || !["original", "edited"].includes(stage)) throw new Error(usage);
    const originals = manifest(fixture);
    if (originals.size !== 9) throw new Error(`Expected 9 files in the demo fixture, found ${originals.size}`);
    const candidates = manifest(path.resolve(projectDir), originals);
    const changed = [];
    for (const [name, file] of originals) {
        if (!candidates.has(name)) throw new Error(`Missing assets/${name}`);
        const original = fs.readFileSync(file);
        const expected = name === "Title.prefab" ? expectedPrefab(original, stage) : original;
        const actual = fs.readFileSync(candidates.get(name));
        if (!expected.equals(actual)) {
            let detail;
            try {
                detail = describeDifference(name, expected, actual);
            } catch (error) {
                detail = `assets/${name} could not be compared as Creator JSON. ${error.message}`;
            }
            throw new Error(detail);
        }
        if (!actual.equals(original)) changed.push(name);
    }
    const { uuid } = JSON.parse(fs.readFileSync(candidates.get("Title.prefab.meta")));
    const scene = JSON.parse(fs.readFileSync(candidates.get("ui.scene")));
    const link = scene.find((item) => item.__type__ === "cc.PrefabInfo" && item.asset?.__uuid__ === uuid);
    if (!uuid || scene[link?.instance?.__id__]?.__type__ !== "cc.PrefabInstance") {
        throw new Error(`assets/ui.scene missing cc.PrefabInfo instance for Title.prefab.meta uuid ${uuid}`);
    }
    return { files: originals.size, changed, uuid };
}

// Copy only the reference files. Avoid recursive cp across drives on Node 22 for Windows.
function copySample(project) {
    const assets = path.join(project, "assets");
    fs.mkdirSync(assets);
    fs.copyFileSync(path.join(fixture, "package.json"), path.join(project, "package.json"), fs.constants.COPYFILE_EXCL);
    for (const [relative, file] of manifest(fixture)) {
        const dest = path.join(assets, relative);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL);
    }
}

module.exports = { verify, fixture, copySample };

if (require.main === module) {
    try {
        if (process.argv.length !== 4) throw new Error(usage);
        console.log(JSON.stringify(verify(process.argv[2], process.argv[3]), null, 2));
    } catch (error) {
        console.error(`[verify] ${error.message}`);
        process.exitCode = 1;
    }
}
