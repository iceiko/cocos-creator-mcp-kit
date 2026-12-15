"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFile, spawnSync } = require("node:child_process");
const { promisify } = require("node:util");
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
    for (const term of ["doctor --local", "install-bridge", "config", "--project", "--engine", "stop"]) assert.ok(help.includes(term));
    assert.equal(run(["--version"], 0, root), version);
    const invalid = json(["doctor"], 1, root);
    assert.equal(invalid.supported, false);
    assert.match(invalid.nextStep, /--project/);
    const offline = json(["doctor"], 1);
    assert.equal(offline.projectDir, project);
    assert.equal(offline.supported, true);
    assert.equal(offline.engine.available, false);
    assert.match(offline.nextStep, /--engine/);
    assert.match(offline.nextStep, /doctor --local/);
    assert.match(offline.nextStep, /asset_impact/);
    assert.equal(offline.bridge.live, "unchecked");
    assert.deepEqual(fs.readdirSync(project).sort(), ["assets", "package.json"]);
});

test("doctor --local reads the selected project without an engine, bridge or MCP runtime", (t) => {
    const { project, root } = sandbox(t);
    // Only the CLI and local project reader are present. Loading a runtime dependency would fail.
    const kit = path.join(root, "kit");
    const tool = path.join(kit, "tools/cocos-mcp");
    fs.mkdirSync(path.join(tool, "lib"), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, "../../../package.json"), path.join(kit, "package.json"));
    for (const name of ["cli.js", "lib/onboarding.js", "lib/paths.js"]) {
        fs.copyFileSync(path.resolve(__dirname, "..", name), path.join(tool, name));
    }
    const pkg = JSON.stringify({ name: "CloudRail", creator: { version: "3.8.8" } });
    fs.writeFileSync(path.join(project, "package.json"), pkg);
    const settings = path.join(project, "settings/v2/packages/project.json");
    const designResolution = { width: 1200, height: 800, fitWidth: true, fitHeight: true };
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    const data = JSON.stringify({ general: { designResolution } });
    fs.writeFileSync(settings, data);
    const before = fs.readdirSync(project, { recursive: true }).sort();
    const result = spawnSync(process.execPath, [path.join(tool, "cli.js"), "doctor", "--local", "--project", path.relative(root, project)], {
        cwd: root, env, encoding: "utf8", timeout: 10000, windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.ok, true);
    assert.equal(report.version, version);
    assert.equal(report.projectDir, project);
    assert.equal(report.creator, "3.8.8");
    assert.equal(report.supported, true);
    assert.equal(report.name, "CloudRail");
    assert.deepEqual(report.designResolution, designResolution);
    assert.equal(report.engine, undefined);
    assert.equal(report.bridge, undefined);
    assert.deepEqual(fs.readdirSync(project, { recursive: true }).sort(), before);
    assert.equal(fs.readFileSync(settings, "utf8"), data);
    assert.equal(fs.readFileSync(path.join(project, "package.json"), "utf8"), pkg);
});

test("doctor --local tolerates missing or invalid settings and reports unsupported projects", (t) => {
    const { project, root, json } = sandbox(t);
    const args = ["doctor", "--local"];
    const missing = json(args);
    assert.equal(missing.name, null);
    assert.equal(missing.designResolution, null);
    const settings = path.join(project, "settings/v2/packages/project.json");
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, "{");
    assert.equal(json(args).designResolution, null);
    fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ creator: { version: "2.4.1" } }));
    const unsupported = json(args, 1);
    assert.equal(unsupported.ok, false);
    assert.equal(unsupported.creator, "2.4.1");
    assert.equal(unsupported.supported, false);
    assert.match(unsupported.nextStep, /3\.8\.8/);
    fs.writeFileSync(path.join(project, "package.json"), "{");
    assert.equal(json(args, 1).creator, null);
    assert.equal(json([...args, "--project", root], 1).supported, false);
});

test("--local only applies to doctor and accepts only project selection", (t) => {
    const { project, engine, run } = sandbox(t);
    assert.equal(run(["config", "--local", "--client", "codex", "--project", project, "--apply"], 1), "");
    assert.equal(run(["doctor", "--local", "--engine", engine], 1), "");
    assert.equal(run(["doctor", "--local", "--client", "codex"], 1), "");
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

test("config --apply creates exactly the selected project file and preserves identical entries", (t) => {
    const { project, root, engine, run, json } = sandbox(t);
    for (const [client, relative] of [["codex", ".codex/config.toml"], ["cursor", ".cursor/mcp.json"], ["claude", ".mcp.json"]]) {
        const args = ["config", "--project", path.relative(root, project), "--engine", engine, "--client", client];
        const preview = run(args, 0, root);
        const file = path.join(project, relative);
        assert.equal(fs.existsSync(file), false);
        const first = json([...args, "--apply"], 0, root);
        assert.equal(first.path, file);
        assert.equal(first.projectDir, project);
        assert.equal(first.client, client);
        assert.equal(first.state, "created");
        assert(first.changed && first.ok);
        assert.equal(fs.readFileSync(file, "utf8"), preview + "\n");
        const before = fs.statSync(file);
        const second = json([...args, "--apply"], 0, root);
        assert.equal(second.state, "unchanged");
        assert(!second.changed && second.ok);
        assert.equal(fs.statSync(file).mtimeMs, before.mtimeMs);
    }
    assert.deepEqual(fs.readdirSync(project).sort(), [".codex", ".cursor", ".mcp.json", "assets", "package.json"]);
    assert.deepEqual(fs.readdirSync(path.join(project, ".codex")), ["config.toml"]);
    assert.deepEqual(fs.readdirSync(path.join(project, ".cursor")), ["mcp.json"]);
});

test("config --apply requires an explicit project and a supported client and project version", (t) => {
    const { project, json, run } = sandbox(t);
    const args = ["config", "--apply"];
    assert.equal(run([...args, "--client", "codex"], 1), "");
    assert.equal(run([...args, "--client", "../codex", "--project", project], 1), "");
    assert.equal(run([...args, "--client", "constructor", "--project", project], 1), "");
    assert.equal(run([...args, "--project", project], 1), "");
    fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ creator: { version: "2.4.1" } }));
    const report = json([...args, "--project", project, "--client", "codex"], 1);
    assert.equal(report.state, "error");
    assert.match(report.nextStep, /3\.8\.8/);
    assert.deepEqual(fs.readdirSync(project).sort(), ["assets", "package.json"]);
});

test("config --apply leaves every differing file intact and prints the manual merge step", (t) => {
    const { project, run, json } = sandbox(t);
    const file = path.join(project, ".mcp.json");
    const args = ["config", "--client", "claude", "--project", project];
    for (const text of ["", "{", '{"anotherServer":"private-content"}', run(args), run(args) + "\r\n"]) {
        fs.writeFileSync(file, text);
        const report = json([...args, "--apply", "--force"], 1);
        assert.equal(report.state, "conflict");
        assert(!report.changed && !report.ok);
        assert.match(report.nextStep, /config --client claude.*merge/);
        assert.doesNotMatch(JSON.stringify(report), /private-content/);
        assert.equal(fs.readFileSync(file, "utf8"), text);
    }
});

test("config --apply allows only one concurrent creator for different configurations", async (t) => {
    const { project, engine, root, run } = sandbox(t);
    const args = ["config", "--client", "codex", "--project", project];
    const requests = [args, [...args, "--engine", engine]];
    const results = await Promise.allSettled(requests.map(request => promisify(execFile)(process.execPath, [cli, ...request, "--apply"], {
        cwd: root, env, windowsHide: true, timeout: 10000,
    })));
    const states = results.map(result => {
        if (result.status === "rejected") {
            assert.equal(result.reason.code, 1);
            return JSON.parse(result.reason.stdout).state;
        }
        return JSON.parse(result.value.stdout).state;
    });
    assert.deepEqual([...states].sort(), ["conflict", "created"]);
    const file = path.join(project, ".codex", "config.toml");
    assert.equal(fs.readFileSync(file, "utf8"), run(requests[states.indexOf("created")]) + "\n");
});

test("config --apply rejects redirected projects, client folders and linked or irregular destinations", (t) => {
    const { project, root, json, run } = sandbox(t);
    const link = (target, dir) => fs.symlinkSync(target, dir, process.platform === "win32" ? "junction" : "dir");
    const redirect = path.join(root, "redirect");
    const external = path.join(root, "external");
    fs.mkdirSync(external);
    link(project, redirect);
    const args = ["config", "--client", "cursor", "--apply", "--project"];
    assert.equal(json([...args, redirect], 1).state, "conflict");
    const parent = path.join(project, ".cursor");
    assert.equal(fs.existsSync(parent), false);
    link(external, parent);
    assert.equal(json([...args, project], 1).state, "conflict");
    assert.deepEqual(fs.readdirSync(external), []);
    fs.writeFileSync(path.join(project, ".codex"), "reserved");
    assert.equal(json(["config", "--client", "codex", "--apply", "--project", project], 1).state, "conflict");
    const claude = ["config", "--client", "claude", "--project", project];
    const original = path.join(external, "identical");
    const file = path.join(project, ".mcp.json");
    fs.writeFileSync(original, run(claude) + "\n");
    fs.linkSync(original, file);
    assert.equal(json([...claude, "--apply"], 1).state, "conflict");
    fs.unlinkSync(file);
    fs.mkdirSync(file);
    assert.equal(json([...claude, "--apply"], 1).state, "conflict");
    assert.equal(fs.readFileSync(original, "utf8"), run(claude) + "\n");
});

test("config --apply rejects a link at the client file itself", (t) => {
    const { project, root, json } = sandbox(t);
    const destination = path.join(root, "outside.json");
    const file = path.join(project, ".mcp.json");
    try {
        fs.symlinkSync(destination, file, "file");
    } catch (error) {
        if (process.platform !== "win32" || error.code !== "EPERM") throw error;
        // Windows supports junctions without the file-symlink privilege.
        fs.symlinkSync(destination, file, "junction");
    }
    assert(fs.lstatSync(file).isSymbolicLink());
    const report = json(["config", "--client", "claude", "--project", project, "--apply"], 1);
    assert.equal(report.state, "conflict");
    assert.equal(fs.existsSync(destination), false);
    assert(fs.lstatSync(file).isSymbolicLink());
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
