"use strict";

const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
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
        if (/\.(meta|prefab|scene|png)$/.test(name)) fs.copyFileSync(path.join(source, name), path.join(assets, name));
    }
    const installed = path.join(project, ".agents/skills/cocos-asset-impact");
    for (const file of ["SKILL.md", "package.json", "agents/openai.yaml", "scripts/trace.cjs", "scripts/impact.js",
        "scripts/checklist.js", "scripts/changes.cjs", "scripts/git-snapshot.cjs"]) {
        fs.mkdirSync(path.dirname(path.join(installed, file)), { recursive: true });
        fs.copyFileSync(path.join(skill, file), path.join(installed, file));
    }
    function invoke(args, exit = 0) {
        const entry = path.join(installed, "scripts/trace.cjs");
        const result = spawnSync(process.execPath, [entry, "--project", project, ...args], {
            cwd: root, env, encoding: "utf8", timeout: 15000, windowsHide: true,
        });
        assert.equal(result.status, exit, result.stderr || result.stdout || String(result.error));
        assert.equal(result.stderr, "");
        return result.stdout;
    }
    const cli = (args, exit) => JSON.parse(invoke(["--json", ...args], exit));
    return { root, project, assets, cli, invoke };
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

test("cocos_scene asset_impact and asset_review match the installed skill without probing Creator or starting the engine", async t => {
    const { project, cli, invoke, assets } = sandbox(t);
    const expected = cli(["--asset", "cloud-rail.png"]);
    const asset = "assets/cloud-rail.png";
    const checklist = invoke(["--asset", asset, "--checklist", "--lang", "zh"]).trimEnd();
    assert.match(checklist, /^### 回归检查 .*CloudRail\.scene.*Canvas\/Board/);
    assert.match(checklist, /- \[ \].*Board\.prefab.*cc\.Sprite\._spriteFrame/);
    assert.equal(fs.existsSync(path.join(project, "temp")), false);
    const creatorProbe = t.mock.fn(async () => null);
    const { daemon, front, call } = await startDaemon(project, { headless: { env }, creatorProbe });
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

        async function review(params) {
            const reply = await call("cocos_scene", { op: "asset_review", params, waitMs: 15000 });
            assert.equal(reply.ok, true, JSON.stringify(reply.error));
            assert.equal(reply.result.status, "succeeded");
            assert.equal(reply.result.op, "asset_review");
            assert.equal(reply.result.total, 1);
            assert.equal(reply.result.truncated, false);
            return reply.result;
        }
        const selected = await review({ asset, lang: "zh" });
        assert.deepEqual(selected.items, [{ path: asset, state: "selected", flags: [], stale: 0 }]);
        assert.equal(selected.markdown, checklist);

        const gitEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !/^GIT_/i.test(key)));
        Object.assign(gitEnv, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
        const git = (...args) => execFileSync("git", ["-C", project, "-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args],
            { env: gitEnv, windowsHide: true, encoding: "utf8" }).trim();
        git("init", "-q");
        git("add", "--", "assets", "package.json");
        git("commit", "-qm", "测试素材基线");
        const image = path.join(assets, "cloud-rail.png");
        fs.appendFileSync(image, "changed");
        const index = path.join(project, ".git/index");
        const before = [fs.readFileSync(index), fs.readFileSync(image)];
        const changed = await review({ base: "HEAD" });
        assert.equal(changed.base, git("rev-parse", "HEAD"));
        assert.deepEqual(changed.items, [{ path: asset, state: "modified", flags: [], stale: 0 }]);
        assert.match(changed.markdown, /Both versions.*CloudRail\.scene.*Canvas\/Board/);
        assert.equal(changed.markdown, invoke(["--base", "HEAD"]).trimEnd());
        assert.deepEqual([fs.readFileSync(index), fs.readFileSync(image)], before);
        assert.equal(creatorProbe.mock.callCount(), 0);
        assert.equal(bridge.mock.callCount(), 0);
        assert.equal(engine.mock.callCount(), 0);
    } finally {
        front.peer.close();
        await daemon.stop("test");
    }
});
