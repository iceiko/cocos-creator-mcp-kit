"use strict";

const assert = require("node:assert/strict");
const { execFile, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { promisify } = require("node:util");
const files = require("../lib/installation.json");
const { version } = require("../../../package.json");
const root = path.resolve(__dirname, "../../..");
const cli = path.join(root, "tools/cocos-mcp/cli.js");

function sandbox(t) {
    const temp = fs.realpathSync.native(os.tmpdir());
    const work = fs.mkdtempSync(path.join(temp, "creator-connect-"));
    t.after(() => {
        assert.equal(path.dirname(work), temp);
        assert.equal(fs.realpathSync.native(work), work);
        fs.rmSync(work, { recursive: true, maxRetries: 3 });
    });
    const home = path.join(work, "用户 home");
    const project = path.join(work, "游戏 Cloud Rail");
    fs.mkdirSync(home);
    fs.mkdirSync(path.join(project, "assets"), { recursive: true });
    for (const name of ["package.json", "settings/v2/packages/project.json"]) {
        fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true });
        fs.copyFileSync(path.join(root, "examples/cloud-rail", name), path.join(project, name));
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(COCOS_|HOME$|USERPROFILE$)/i.test(key)));
    const options = { encoding: "utf8", cwd: project, env: { ...env, HOME: home, USERPROFILE: home }, windowsHide: true, timeout: 30000 };
    const run = (client, args = ["--apply"], expected = 0) => {
        const result = spawnSync(process.execPath, [cli, "connect", "--client", client, ...args], options);
        assert.equal(result.status, expected, result.stderr + result.stdout);
        return JSON.parse(result.stdout);
    };
    return { work, home, project, run, options };
}

test("connect previews the current project, then installs one stable runtime for three clients", t => {
    const { home, project, run } = sandbox(t);
    const plan = run("codex", []);
    assert.equal(plan.state, "preview");
    assert.equal(plan.projectDir, project);
    assert.equal(plan.name, "CloudRail");
    assert.equal(plan.creator, "3.8.8");
    assert.equal(plan.designResolution.width, 1200);
    assert.equal(plan.designResolution.height, 800);
    assert.deepEqual(fs.readdirSync(home), []);
    assert.deepEqual(fs.readdirSync(project).sort(), ["assets", "package.json", "settings"]);
    assert.equal(path.dirname(plan.runtime), path.join(home, ".cocos-creator-mcp-kit"));
    assert.ok(path.basename(plan.runtime).startsWith(`${version}-`));

    for (const [client, name] of [["codex", ".codex/config.toml"], ["claude", ".mcp.json"], ["cursor", ".cursor/mcp.json"]]) {
        const first = run(client);
        assert.equal(first.state, "created");
        assert.equal(first.runtime, plan.runtime);
        assert.equal(first.runtimeChanged, client === "codex");
        assert.equal(first.path, path.join(project, name));
        const text = fs.readFileSync(first.path, "utf8");
        if (client === "codex") assert.equal(text.trimEnd(), plan.entry);
        const args = client === "codex" ? JSON.parse(/^args = (.+)$/m.exec(text)[1]) : JSON.parse(text).mcpServers.cocos.args;
        assert.deepEqual(args, [path.join(plan.runtime, "tools/cocos-mcp/cli.js"), "mcp", "--project", project]);
        const again = run(client);
        assert.equal(again.changed, false);
        assert.equal(again.runtimeChanged, false);
        assert.equal(again.state, "unchanged");
    }
    assert.equal(fs.existsSync(path.join(project, "temp")), false);
    for (const file of files) {
        assert(fs.readFileSync(path.join(plan.runtime, file)).equals(fs.readFileSync(path.join(root, file))), file);
    }
});

test("an existing configuration gets a working merge suggestion without revealing other values", t => {
    const { project, run } = sandbox(t);
    const file = path.join(project, ".mcp.json");
    const previous = JSON.stringify({ mcpServers: { other: { command: "private-value" } } });
    fs.writeFileSync(file, previous);
    const report = run("claude", ["--apply"], 1);
    assert.equal(report.state, "conflict");
    assert.equal(report.changed, false);
    assert.equal(report.runtimeChanged, true);
    assert.match(report.nextStep, /merge/i);
    assert.equal(fs.readFileSync(file, "utf8"), previous);
    assert.doesNotMatch(JSON.stringify(report), /private-value/);
    assert.ok(fs.statSync(JSON.parse(report.entry).mcpServers.cocos.args[0]).isFile());
});

test("a modified shared runtime is preserved and a second project stays unconfigured", t => {
    const { work, project, run } = sandbox(t);
    const { runtime } = run("codex");
    const other = path.join(work, "other");
    fs.mkdirSync(path.join(other, "assets"), { recursive: true });
    fs.copyFileSync(path.join(project, "package.json"), path.join(other, "package.json"));
    const installed = path.join(runtime, "tools/cocos-mcp/cli.js");
    const changed = fs.readFileSync(installed, "utf8").replace("Cocos MCP CLI", "Cocos MCP BAD");
    fs.writeFileSync(installed, changed);
    const report = run("codex", ["--apply", "--project", other], 1);
    assert.match(report.nextStep, /local changes/);
    assert.equal(fs.readFileSync(installed, "utf8"), changed);
    assert.equal(fs.existsSync(path.join(other, ".codex")), false);
});

test("invalid projects, unsupported clients and linked destinations stop before any installation", t => {
    const { home, project, run, work } = sandbox(t);
    assert.equal(run("codex", ["--project", work, "--apply"], 1).state, "error");
    assert.equal(run("missing", ["--apply"], 1).state, "error");
    const link = (to, name) => fs.symlinkSync(to, name, process.platform === "win32" ? "junction" : "dir");
    const target = path.join(work, "other");
    fs.mkdirSync(target);
    link(target, path.join(project, ".codex"));
    assert.equal(run("codex", ["--apply"], 1).state, "conflict");
    assert.deepEqual(fs.readdirSync(home), []);
    link(target, path.join(home, ".cocos-creator-mcp-kit"));
    assert.equal(run("cursor", ["--apply"], 1).state, "error");
    assert.deepEqual(fs.readdirSync(target), []);
    assert.equal(fs.existsSync(path.join(project, ".cursor")), false);
});

test("parallel connects publish a complete runtime and a single client file", async t => {
    const { options } = sandbox(t);
    const args = [cli, "connect", "--client", "codex", "--apply"];
    const results = await Promise.allSettled([0, 1, 2].map(() => promisify(execFile)(process.execPath, args, options)));
    const reports = results.map(result => {
        if (result.status === "rejected") throw result.reason;
        return JSON.parse(result.value.stdout);
    });
    assert.equal(reports.filter(r => r.runtimeChanged).length, 1);
    assert.equal(reports.filter(r => r.changed).length, 1);
    assert.deepEqual(fs.readdirSync(path.dirname(reports[0].runtime)), [path.basename(reports[0].runtime)]);
});

test("npx recommends connect for both preview and install and keeps the engine setting", t => {
    const { options, project, work } = sandbox(t);
    const cache = path.join(work, "_npx", "hash", "node_modules", "cocos-creator-mcp-kit");
    for (const file of files) {
        fs.mkdirSync(path.dirname(path.join(cache, file)), { recursive: true });
        fs.copyFileSync(path.join(root, file), path.join(cache, file));
    }
    const engine = path.join(work, "Engine 3.8.8");
    const loader = path.join(engine, "bin/.cache/dev/editor/loader.js");
    fs.mkdirSync(path.dirname(loader), { recursive: true });
    fs.writeFileSync(loader, "throw new Error('Setup must not load the engine');");
    const invoke = (...args) => spawnSync(process.execPath, [path.join(cache, "tools/cocos-mcp/cli.js"),
        ...args, "--project", project, "--engine", engine], options);
    const check = invoke("doctor");
    assert.equal(check.status, 0, check.stderr);
    assert.match(JSON.parse(check.stdout).nextStep, /connect --client.*--engine/);
    for (const client of ["codex", "claude", "cursor"]) {
        for (const flags of [[], ["--apply"]]) {
            const result = invoke("config", "--client", client, ...flags);
            assert.equal(result.status, 1);
            assert.match(result.stderr, /npm cache.*connect.*--engine/);
            assert.equal(result.stdout, "");
        }
        const preview = invoke("connect", "--client", client);
        assert.equal(preview.status, 0, preview.stderr);
        const plan = JSON.parse(preview.stdout);
        assert.equal(plan.state, "preview");
        assert.equal(fs.existsSync(plan.path), false);
        assert.equal(fs.existsSync(plan.runtime), false);
        assert.doesNotMatch(plan.entry, /_npx/);
        assert.ok(plan.entry.includes(JSON.stringify(engine)));
    }
});
