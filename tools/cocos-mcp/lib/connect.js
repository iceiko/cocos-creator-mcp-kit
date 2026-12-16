"use strict";

const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DEFAULT_PROJECT_DIR, samePath } = require("./paths");
const { applyConfig, config, doctor, regularDirectory, version } = require("./onboarding");
const manifest = require("./installation.json");

// The release packager checks this list against the ZIP and MCPB. Copy only
// those files, even when invoked from a development checkout or an npm cache.
function readRuntime() {
    const files = new Map();
    const hash = createHash("sha256");
    for (const name of manifest) {
        if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) || name.split("/").some(part => /^\.+$/.test(part)) || files.has(name)) {
            throw new Error("Check the runtime file list in installation.json.");
        }
        const source = path.join(DEFAULT_PROJECT_DIR, name);
        if (!fs.lstatSync(source).isFile() || !samePath(fs.realpathSync.native(source), source)) {
            throw new Error(`Expected a regular runtime file at ${name}.`);
        }
        const data = fs.readFileSync(source);
        files.set(name, data);
        hash.update(`${name}\0${data.length}\0`).update(data);
    }
    const folders = new Set();
    for (const name of files.keys()) {
        for (let folder = path.posix.dirname(name); folder !== "."; folder = path.posix.dirname(folder)) folders.add(folder);
    }
    return { files, folders, id: hash.digest("hex").slice(0, 12) };
}

// A version directory may be shared by several projects. Verify it before
// pointing another client at it. A modified installation needs manual review.
function verifyRuntime(directory, { files, folders }) {
    const pending = [""];
    let count = 0;
    while (pending.length) {
        const relative = pending.pop();
        for (const entry of fs.readdirSync(path.join(directory, relative), { withFileTypes: true })) {
            const name = relative ? `${relative}/${entry.name}` : entry.name;
            if (entry.isDirectory()) {
                if (!folders.has(name)) return false;
                pending.push(name);
                continue;
            }
            const file = path.join(directory, name);
            const expected = files.get(name);
            if (!expected || !entry.isFile()) return false;
            const info = fs.lstatSync(file);
            if (info.nlink !== 1 || info.size !== expected.length || !fs.readFileSync(file).equals(expected)) return false;
            count++;
        }
    }
    return count === files.size;
}

function installRuntime(directory, source, apply) {
    const parent = path.dirname(directory);
    const conflict = () => new Error(`Check local changes or links at ${directory}. Use a fresh ZIP directory for manual setup.`);
    if (apply) {
        try { fs.mkdirSync(parent, { mode: 0o700 }); }
        catch (error) { if (error.code !== "EEXIST") throw error; }
    }
    if (!fs.lstatSync(parent, { throwIfNoEntry: false })) return false;
    if (!regularDirectory(parent)) throw conflict();
    if (fs.lstatSync(directory, { throwIfNoEntry: false })) {
        if (!regularDirectory(directory) || !verifyRuntime(directory, source)) throw conflict();
        return false;
    }
    if (!apply) return false;

    const stage = fs.mkdtempSync(path.join(parent, ".install-"));
    let published = false;
    try {
        for (const [name, bytes] of source.files) {
            const target = path.join(stage, name);
            fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
            fs.writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
        }
        try {
            fs.renameSync(stage, directory);
            published = true;
            return true;
        } catch (error) {
            // A concurrent install can publish the same runtime first.
            if (!fs.lstatSync(directory, { throwIfNoEntry: false })) throw error;
            if (!regularDirectory(directory) || !verifyRuntime(directory, source)) throw conflict();
            return false;
        }
    } finally {
        // Only this private staging directory can be rolled back.
        if (!published && path.dirname(stage) === parent && samePath(fs.realpathSync.native(stage), stage)) {
            fs.rmSync(stage, { recursive: true, maxRetries: 3 });
        }
    }
}

function connect(requested, client, apply) {
    const projectDir = path.resolve(requested);
    const report = { ok: false, version, client, projectDir, changed: false, runtimeChanged: false };
    try {
        if (Number(process.versions.node.split(".")[0]) < 22) throw new Error("Install Node.js 22 or later.");
        if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw new Error("Check the version in the Kit package.json.");
        if (!regularDirectory(projectDir) || !fs.lstatSync(path.join(projectDir, "assets"), { throwIfNoEntry: false })?.isDirectory()) {
            throw new Error("Run connect from the Creator project root containing assets/ and package.json, or use --project.");
        }
        const home = fs.realpathSync.native(os.homedir());
        const root = path.join(home, ".cocos-creator-mcp-kit");
        for (const relative of [path.relative(projectDir, root), path.relative(root, projectDir)]) {
            if (!relative || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..")) {
                throw new Error("The game and the runtime installation must be in separate directories.");
            }
        }
        const source = readRuntime();
        const runtime = path.join(root, `${version}-${source.id}`);
        const cli = path.join(runtime, "tools/cocos-mcp/cli.js");
        const plan = applyConfig(projectDir, client, { preview: true, cli });
        if (!plan.ok && !plan.entry) return { ...report, ...plan };
        report.runtime = runtime;
        report.path = plan.path;
        report.runtimeChanged = installRuntime(runtime, source, apply);

        // Prove the persistent copy can open the selected project before writing
        // the client config. A live MCP call would also start the project's daemon.
        const project = apply ? JSON.parse(execFileSync(process.execPath,
            [cli, "doctor", "--local", "--project", projectDir],
            { encoding: "utf8", timeout: 15000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }))
            : doctor(projectDir, { local: true });
        if (!project.ok || !samePath(project.projectDir, projectDir) || project.version !== version) {
            throw new Error("Verify the Creator project path and the installed CLI version.");
        }
        Object.assign(report, { name: project.name, creator: project.creator, designResolution: project.designResolution });
        const result = apply && plan.ok ? applyConfig(projectDir, client, { cli }) : plan;
        if (result.entry) {
            result.nextStep = apply
                ? "Merge only the suggested cocos entry into the existing configuration. Reopen your project and call cocos_status."
                : "Run connect with --apply to install the runtime, then merge the suggested cocos entry manually.";
        } else if (!apply && result.ok) {
            result.state = "preview";
            result.entry = config(projectDir, client, cli);
            result.nextStep = "Check the project and paths, then rerun connect with --apply.";
        }
        return { ...report, ...result };
    } catch (error) {
        return { ...report, state: "error", nextStep: error.message };
    }
}

module.exports = { connect };
