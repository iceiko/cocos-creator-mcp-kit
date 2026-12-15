"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { PROJECT_ROOT, startDaemon } = require("./support");

const skill = path.join(PROJECT_ROOT, "skills/cocos-asset-impact");
const source = path.join(PROJECT_ROOT, "examples/cloud-rail/assets");
const env = { ...process.env };
for (const key of Object.keys(env)) {
    if (/^COCOS_MCP_|^COCOS_CREATOR_EXECUTABLE$/i.test(key)) delete env[key];
}

function sandbox(t) {
    const tmp = fs.realpathSync.native(os.tmpdir());
    const root = fs.mkdtempSync(path.join(tmp, "cocos-impact-"));
    t.after(() => {
        assert.equal(fs.realpathSync.native(root), root);
        assert.equal(path.dirname(root), tmp);
        fs.rmSync(root, { recursive: true, maxRetries: 3 });
    });
    const project = path.join(root, "工程 Cloud Rail");
    const assets = path.join(project, "assets");
    fs.mkdirSync(assets, { recursive: true });
    fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ type: "module", creator: { version: "3.8.8" } }));
    for (const name of fs.readdirSync(source)) {
        if (/\.(meta|prefab|scene)$/.test(name)) fs.copyFileSync(path.join(source, name), path.join(assets, name));
    }
    const installed = path.join(project, ".agents/skills/cocos-asset-impact");
    fs.mkdirSync(path.join(installed, "scripts"), { recursive: true });
    for (const file of ["package.json", "scripts/trace.cjs", "scripts/impact.js"]) {
        fs.copyFileSync(path.join(skill, file), path.join(installed, file));
    }
    function cli(args, exit = 0) {
        const entry = path.join(installed, "scripts/trace.cjs");
        const result = spawnSync(process.execPath, [entry, "--project", project, "--json", ...args], {
            cwd: root, env, encoding: "utf8", timeout: 15000, windowsHide: true,
        });
        assert.equal(result.status, exit, result.stderr || result.stdout || String(result.error));
        assert.equal(result.stderr, "");
        return JSON.parse(result.stdout);
    }
    return { root, project, assets, cli };
}

test("trace.cjs works from another cwd inside an ESM project with spaces and no engine", t => {
    const { cli, assets, project } = sandbox(t);
    const result = cli(["--asset", "db://assets/cloud-rail.png"]);
    assert.equal(result.ok, true);
    assert.equal(result.direct[0].field, "_spriteFrame");
    assert.deepEqual(result.indirect[0].chain.map(edge => edge.node), ["Board", "Canvas/Board"]);
    assert.equal(result.truncated, false);
    assert.equal(fs.existsSync(path.join(project, "temp")), false);
    for (const name of fs.readdirSync(assets)) {
        assert.deepEqual(fs.readFileSync(path.join(assets, name)), fs.readFileSync(path.join(source, name)));
    }
});

test("unreadable metadata and linked folders produce warnings without importing external assets", t => {
    const { cli, root, assets } = sandbox(t);
    fs.writeFileSync(path.join(assets, "broken.png.meta"), "{");
    const outside = path.join(root, "elsewhere");
    fs.mkdirSync(outside);
    fs.copyFileSync(path.join(assets, "cloud-rail.png.meta"), path.join(outside, "duplicate.png.meta"));
    fs.symlinkSync(outside, path.join(assets, "linked"), process.platform === "win32" ? "junction" : "dir");
    const result = cli(["--asset", "cloud-rail.png"]);
    assert.equal(result.ok, true);
    assert.equal(result.stats.meta, 3);
    assert.ok(result.warnings.some(w => w.path === "assets/linked" && /link/i.test(w.message)));
    assert.ok(result.warnings.some(w => w.path === "assets/broken.png.meta" && /json/i.test(w.message)));
    const missing = cli(["--asset", "broken.png"], 1);
    assert.equal(missing.ok, false);
    assert.match(missing.error, /\.meta/);
});

test("trace.cjs distinguishes ambiguous names from invalid options and lists explicit paths", t => {
    const { cli, assets } = sandbox(t);
    fs.mkdirSync(path.join(assets, "ui"));
    fs.writeFileSync(path.join(assets, "ui/cloud-rail.png.meta"), JSON.stringify({ uuid: "another-image" }));
    const ambiguous = cli(["--asset", "cloud-rail.png"], 1);
    assert.equal(ambiguous.ok, false);
    assert.match(ambiguous.error, /ambiguous.*assets\//i);
    const list = cli(["--list", "--filter", "CLOUD-RAIL"]);
    assert.deepEqual(list.paths, ["assets/cloud-rail.png", "assets/ui/cloud-rail.png"]);
    assert.equal(cli(["--asset", list.paths[0]]).indirect[0].node, "Canvas/Board");
    const invalid = cli(["--asset", list.paths[0], "--limit", "0"], 2);
    assert.equal(invalid.ok, false);
    assert.match(invalid.error, /--limit/);
});

test("cocos_scene asset_impact uses the local scanner without waiting for Creator or starting the engine", async t => {
    const { project, cli } = sandbox(t);
    const expected = cli(["--asset", "cloud-rail.png"]);
    const { daemon, front, call } = await startDaemon(project, { headless: { env } });
    try {
        const bridge = t.mock.method(daemon.link, "ensureOnline", async () => {});
        const engine = t.mock.method(daemon.headless, "start", async () => assert.fail("Unexpected engine startup"));
        const query = asset => call("cocos_scene", { op: "asset_impact", params: { asset }, waitMs: 15000 });
        const result = await query("cloud-rail.png");
        assert.equal(result.ok, true, JSON.stringify(result.error));
        const { status, jobId, elapsedMs, ...report } = result.result;
        assert.equal(status, "succeeded");
        assert.deepEqual(report, { op: "asset_impact", ...expected });
        const missing = await query("missing.png");
        assert.equal(missing.error.code, "invalid_params");
        assert.match(missing.error.message, /\.meta/);
        assert.equal(bridge.mock.callCount(), 0);
        assert.equal(engine.mock.callCount(), 0);
    } finally {
        front.peer.close();
        daemon.stop("test");
    }
});
