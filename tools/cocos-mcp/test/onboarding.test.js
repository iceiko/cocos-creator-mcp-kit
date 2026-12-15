"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { createDaemon } = require("../lib/daemon");
const { until } = require("./support");
const { version } = require("../../../package.json");

const cli = path.resolve(__dirname, "../cli.js");
const env = { ...process.env };
for (const key of Object.keys(env)) {
    if (/^COCOS_MCP_|^COCOS_CREATOR_EXECUTABLE$/i.test(key)) delete env[key];
}

function sandbox(t) {
    const tmp = fs.realpathSync.native(os.tmpdir());
    const root = fs.mkdtempSync(path.join(tmp, "cocos-onboarding-"));
    t.after(() => {
        const actual = fs.realpathSync.native(root);
        assert.equal(actual, root);
        assert.equal(path.dirname(actual), tmp);
        fs.rmSync(actual, { recursive: true, maxRetries: 3 });
    });
    const project = path.join(root, "中文 目录");
    fs.mkdirSync(path.join(project, "assets"), { recursive: true });
    fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ creator: { version: "3.8.8" } }));
    const engine = path.join(root, "引擎 3.8.8");
    const loader = path.join(engine, "bin/.cache/dev/editor/loader.js");
    fs.mkdirSync(path.dirname(loader), { recursive: true });
    fs.writeFileSync(loader, 'throw new Error("A setup command loaded the engine");');
    const run = (args, status = 0, cwd = project) => {
        const result = spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8", timeout: 10000, windowsHide: true });
        assert.equal(result.status, status, result.stderr || result.stdout || String(result.error));
        return result.stdout.trim();
    };
    const json = (...args) => JSON.parse(run(...args));
    return { run, json, root, project, engine };
}

test("help and version work outside projects, and doctor explains the next setup step", (t) => {
    const { run, json, root, project } = sandbox(t);
    const help = run(["--help"], 0, root);
    for (const term of ["doctor", "install-bridge", "config", "--project", "--engine", "stop"]) assert.ok(help.includes(term));
    assert.equal(run(["--version"], 0, root), version);
    const invalid = json(["doctor"], 1, root);
    assert.equal(invalid.supported, false);
    assert.match(invalid.nextStep, /--project/);
    const offline = json(["doctor"], 1);
    assert.equal(offline.projectDir, project);
    assert.equal(offline.supported, true);
    assert.equal(offline.engine.available, false);
    assert.match(offline.nextStep, /--engine/);
    assert.equal(offline.bridge.live, "unchecked");
    assert.deepEqual(fs.readdirSync(project).sort(), ["assets", "package.json"]);
});

test("doctor checks the selected engine without running it, and rejects an unsupported Creator version", (t) => {
    const { project, root, engine, json } = sandbox(t);
    const report = json(["doctor", "--project", project, "--engine", path.relative(root, engine)], 0, root);
    assert.equal(report.ok, true);
    assert.equal(report.creator, "3.8.8");
    assert.equal(report.engine.root, engine);
    assert.equal(report.bridge.state, "missing");
    fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ creator: { version: "2.4.1" } }));
    assert.equal(json(["doctor", "--engine", engine], 1).supported, false);
    assert.equal(json(["install-bridge", "--apply"], 1).ok, false);
    assert.deepEqual(fs.readdirSync(project).sort(), ["assets", "package.json"]);
});

test("config emits project-scoped Cursor, Claude Code and Codex entries with absolute paths", (t) => {
    const { run, json, root, project, engine } = sandbox(t);
    const paths = ["--project", path.relative(root, project), "--engine", path.relative(root, engine)];
    const args = [cli, "mcp", "--project", project];
    for (const client of ["cursor", "claude"]) {
        const entry = json(["config", "--client", client, ...paths], 0, root).mcpServers.cocos;
        assert.equal(entry.command, process.execPath);
        assert.deepEqual(entry.args, args);
        assert.deepEqual(entry.env, { COCOS_MCP_ENGINE_ROOT: engine });
        if (client === "claude") assert.equal(entry.type, "stdio");
    }
    const codex = run(["config", "--client", "codex", ...paths], 0, root);
    assert.deepEqual(codex.split("\n"), [
        "[mcp_servers.cocos]",
        `command = ${JSON.stringify(process.execPath)}`,
        `args = ${JSON.stringify(args)}`,
        "",
        "[mcp_servers.cocos.env]",
        `COCOS_MCP_ENGINE_ROOT = ${JSON.stringify(engine)}`,
    ]);
    assert.equal(json(["config", "--client", "cursor"]).mcpServers.cocos.env, undefined);
    assert.equal(run(["config", "--client", "invalid"], 1), "");
    assert.deepEqual(fs.readdirSync(project).sort(), ["assets", "package.json"]);
});

test("bridge installation requires --apply, repeat installs are idempotent, local changes block writes", (t) => {
    const { project, json } = sandbox(t);
    const preview = json(["install-bridge"]);
    assert.equal(preview.state, "preview");
    assert.equal(preview.changed, false);
    assert.equal(fs.existsSync(path.join(project, "extensions")), false);
    const install = ["install-bridge", "--apply"];
    const first = json(install);
    assert.equal(first.changed, true);
    assert.match(first.disable, /Extension Manager/);
    assert.equal(first.path, preview.path);
    assert.deepEqual(fs.readFileSync(path.join(first.path, "LICENSE")), fs.readFileSync(path.resolve(__dirname, "../../../LICENSE")));
    assert.equal(first.files.length, 10);
    assert.equal(json(["doctor"]).bridge.installed, true);
    assert.equal(json(install).changed, false);
    const modified = path.join(first.path, "dist/scene.js");
    fs.writeFileSync(modified, "// local modifications");
    assert.equal(json(install, 1).state, "conflict");
    assert.equal(fs.readFileSync(modified, "utf8"), "// local modifications");
    assert.equal(fs.existsSync(path.join(project, "tools")), false);
    assert.equal(fs.existsSync(path.join(project, "temp")), false);
});

test("installer refuses a linked extensions directory and an existing unrelated folder", (t) => {
    const { root, project, json } = sandbox(t);
    const extensions = path.join(project, "extensions");
    const other = path.join(root, "other");
    fs.mkdirSync(other);
    fs.symlinkSync(other, extensions, process.platform === "win32" ? "junction" : "dir");
    const install = ["install-bridge", "--apply"];
    try {
        assert.equal(json(install, 1).state, "conflict");
        assert.deepEqual(fs.readdirSync(other), []);
    } finally {
        fs.unlinkSync(extensions);
    }
    const owned = path.join(extensions, "cocos-client-mcp-bridge");
    fs.mkdirSync(owned, { recursive: true });
    fs.writeFileSync(path.join(owned, "keep.txt"), "local");
    assert.equal(json(install, 1).state, "conflict");
    assert.deepEqual(fs.readdirSync(owned), ["keep.txt"]);
});

test("the installed bridge loads in an external project and connects to its own daemon", async (t) => {
    const { project, json } = sandbox(t);
    const target = json(["install-bridge", "--apply"]).path;
    const daemon = createDaemon({ projectDir: project, codeHash: "onboarding-test" });
    const extension = require(target);
    const previous = globalThis.Editor;
    await daemon.start();
    try {
        globalThis.Editor = { Project: { path: project }, App: { version: "3.8.8" } };
        extension.load();
        await until(() => daemon.link.online && extension.methods.queryBridgeState().connected);
        assert.equal(fs.existsSync(path.join(project, "tools")), false);
    } finally {
        extension.unload();
        if (previous === undefined) delete globalThis.Editor;
        else globalThis.Editor = previous;
        daemon.stop("test");
    }
});
