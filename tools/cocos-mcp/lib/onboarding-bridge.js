/* Install the project-scoped editor bridge, including its small local transport. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DEFAULT_PROJECT_DIR } = require("./paths");

const NAME = "cocos-client-mcp-bridge";
const SOURCE = path.join(DEFAULT_PROJECT_DIR, "extensions", NAME);
const DISABLE = "In Creator's Extension Manager, disable Cocos Creator MCP Bridge for this project.";
const ACTIVATE = "Open or reload the project in Creator 3.8.8. In Extension Manager, enable Cocos Creator MCP Bridge, then run status.";

// Keep this allowlist in sync with the bridge handshake. The daemon and MCP server
// stay in the CLI installation, outside the user's game project.
function bridgeFiles() {
    const files = new Map();
    for (const name of ["discovery.js", "paths.js", "wire.js", "errors.js"]) {
        files.set(`dist/lib/${name}`, fs.readFileSync(path.join(__dirname, name)));
    }
    for (const name of ["bridge-client.js", "result-serializer.js", "scene.js", "source-project-main.js"]) {
        files.set(`dist/${name}`, fs.readFileSync(path.join(SOURCE, "dist", name)));
    }
    files.set("LICENSE", fs.readFileSync(path.join(DEFAULT_PROJECT_DIR, "LICENSE")));
    files.set("package.json", fs.readFileSync(path.join(SOURCE, "package.json")));
    return files;
}

// Inspect each level with lstat. Never follow links or junctions into an
// unrelated extension, and treat local edits and extra files as conflicts.
function inspectBridge(projectDir, files = bridgeFiles()) {
    const extensions = path.join(projectDir, "extensions");
    const target = path.join(extensions, NAME);
    const result = { path: target, installed: false, state: "missing" };
    const conflict = (reason) => ({ ...result, state: "conflict", reason });
    for (const dir of [extensions, target]) {
        const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
        if (!stat) return result;
        if (!stat.isDirectory()) return conflict(`Expected a regular directory at ${dir}.`);
    }
    const dirs = ["", "dist", "dist/lib"];
    for (const dir of dirs) {
        const current = path.join(target, dir);
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const rel = dir ? `${dir}/${entry.name}` : entry.name;
            if (entry.isDirectory() && dirs.includes(rel)) continue;
            if (!entry.isFile() || !files.has(rel)) return conflict(`Unexpected entry ${rel}.`);
            const file = path.join(target, rel);
            const expected = files.get(rel);
            if (fs.statSync(file).size !== expected.length || !fs.readFileSync(file).equals(expected)) return conflict(`Local file differs at ${rel}.`);
        }
        for (const rel of [...dirs.slice(1), ...files.keys()]) {
            if (path.posix.dirname(rel) !== (dir || ".")) continue;
            if (!fs.existsSync(path.join(target, rel))) return conflict(`Missing ${rel} inside an existing extension directory.`);
        }
    }
    return { path: target, installed: true, state: "installed" };
}

function installBridge(projectDir, apply) {
    const files = bridgeFiles();
    const current = inspectBridge(projectDir, files);
    const report = { ok: true, projectDir, ...current, files: [...files.keys()], changed: false, disable: DISABLE };
    if (current.state === "conflict") {
        return { ...report, ok: false, nextStep: "Review the existing extension and its local changes. Choose an empty project or move the existing copy before installing." };
    }
    if (current.installed) return { ...report, nextStep: ACTIVATE };
    if (!apply) return { ...report, state: "preview", nextStep: "Review the path and files, then rerun install-bridge with --apply." };

    // Reserve a new directory exclusively. Expose package.json to Creator last.
    const extensions = path.dirname(current.path);
    fs.mkdirSync(extensions, { recursive: true });
    if (!fs.lstatSync(extensions).isDirectory()) throw new Error(`Expected a regular directory at ${extensions}.`);
    fs.mkdirSync(current.path);
    const dist = path.join(current.path, "dist");
    const lib = path.join(dist, "lib");
    const created = [];
    try {
        fs.mkdirSync(dist);
        fs.mkdirSync(lib);
        for (const [name, content] of files) {
            const file = path.join(current.path, name);
            fs.writeFileSync(file, content, { flag: "wx" });
            created.push(file);
        }
    } catch (error) {
        // Only undo additions made by this attempt. Nonempty directories survive.
        for (const file of created.reverse()) {
            try { fs.unlinkSync(file); } catch { /* Keep the original failure. */ }
        }
        for (const dir of [lib, dist, current.path]) {
            try { fs.rmdirSync(dir); } catch { /* Keep the original failure. */ }
        }
        throw error;
    }
    return { ...report, installed: true, state: "installed", changed: true, nextStep: ACTIVATE };
}

module.exports = { inspectBridge, installBridge };
