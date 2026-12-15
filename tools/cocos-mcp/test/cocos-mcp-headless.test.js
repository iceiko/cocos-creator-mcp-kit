/* 无头后端的测试。前半部分不需要引擎（模块加载器、资源索引、引擎查找、宿主管理、工具路由）；
 * 后半部分用真实的 3.8.8 引擎对 fixtures/headless-project 里由 Creator 保存的文件做回存对照和编辑，本机找不到引擎时跳过。 */
"use strict";

const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { promisify } = require("node:util");

const { PROJECT_ROOT, makeProject, until, startBridge, startDaemon } = require("./support");
const { createFakeSceneEditor } = require("./fake-scene-editor");
const { SystemLoader } = require("../headless/system-loader");
const { AssetIndex } = require("../headless/asset-index");
const { resolveEngineRoot } = require("../headless/engine");
const { HeadlessLink } = require("../lib/headless-link");
const { createCreatorProbe, commandLineOpensProject } = require("../lib/creator-process");

const FAKE_HOST = path.join(__dirname, "fake-headless-host.js");

const tempDir = (prefix) => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

function write(file, content) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
}

// ---- 模块加载器 ----

test("SystemLoader resolves through the import map, keeps live bindings and survives cycles and failing modules", async () => {
    const dir = tempDir("cocos-mcp-loader-");
    write(path.join(dir, "chunks/a.js"), `System.register(["./b.js", "cc"], function (_export, _context) {
        var b, cc; var count = 0;
        _export("bump", function () { count++; _export("count", count); });
        return { setters: [function (m) { b = m; }, function (m) { cc = m; }], execute: function () { _export("count", count); _export("fromB", b.name); _export("engine", cc.version); _export("url", _context.meta.url); } };
    });`);
    write(path.join(dir, "chunks/b.js"), `System.register(["./a.js"], function (_export) {
        var a;
        _export("readCount", function () { return a.count; });
        return { setters: [function (m) { a = m; }], execute: function () { _export("name", "module-b"); } };
    });`);
    write(path.join(dir, "chunks/bad.js"), `System.register([], function () { return { execute: function () { throw new Error("boom at load"); } }; });`);
    write(path.join(dir, "chunks/entry.js"), `System.register([], function (_export, _context) {
        return { execute: async function () {
            var loaded = [];
            for (var id of ["__unresolved_0", "__unresolved_1"]) { try { await _context.import(id); loaded.push(id); } catch (e) { loaded.push("failed:" + e.message); } }
            _export("loaded", loaded);
        } };
    });`);
    const loader = new SystemLoader({
        baseDir: dir,
        importMap: {
            imports: { "cce:/entry": "./chunks/entry.js", "file:///project/a.ts": "./chunks/a.js", "file:///project/bad.ts": "./chunks/bad.js" },
            scopes: { "./chunks/entry.js": { __unresolved_0: "file:///project/a.ts", __unresolved_1: "file:///project/bad.ts" } },
        },
        isExternal: (id) => id === "cc",
        importExternal: async () => ({ version: "3.8.8" }),
    });
    const entry = await loader.import("cce:/entry");
    assert.deepEqual(entry.loaded, ["__unresolved_0", "failed:boom at load"]);
    const a = await loader.import("file:///project/a.ts");
    const b = await loader.import("./chunks/b.js");
    assert.equal(a.fromB, "module-b");
    assert.equal(a.engine, "3.8.8");
    assert.match(a.url, /^file:.*chunks\/a\.js$/);
    a.bump();
    assert.equal(b.readCount(), 1, "importers see later exports of a dependency");
    assert.deepEqual(loader.failures().map((failure) => failure.key), ["./chunks/bad.js"]);
    await assert.rejects(loader.import("no-such-module"), /cannot resolve module/);
});

// ---- 资源索引 ----

test("AssetIndex resolves URLs, sub-assets, paths and UUIDs, preferring Creator's library index and falling back to a scan", () => {
    const project = makeProject();
    write(path.join(project, "assets/ui/icon.png"), "png");
    write(path.join(project, "assets/ui/icon.png.meta"), {
        uuid: "11111111-1111-4111-8111-111111111111",
        importer: "image",
        subMetas: { f9941: { uuid: "11111111-1111-4111-8111-111111111111@f9941", importer: "sprite-frame", name: "spriteFrame" }, "6c48a": { importer: "texture", name: "texture" } },
    });
    write(path.join(project, "assets/ui/Panel.prefab"), "[]");
    write(path.join(project, "assets/ui/Panel.prefab.meta"), { uuid: "22222222-2222-4222-8222-222222222222", importer: "prefab" });
    write(path.join(project, "assets/moved/Late.prefab"), "[]");
    write(path.join(project, "assets/moved/Late.prefab.meta"), { uuid: "33333333-3333-4333-8333-333333333333", importer: "prefab" });
    // library 的索引里 Late.prefab 还在旧位置
    write(path.join(project, "library/.assets-data.json"), {
        "22222222-2222-4222-8222-222222222222": { url: "db://assets/ui/Panel.prefab" },
        "33333333-3333-4333-8333-333333333333": { url: "db://assets/old/Late.prefab" },
    });
    const index = new AssetIndex(project);

    const frame = index.resolve("db://assets/ui/icon.png/spriteFrame");
    assert.equal(frame.uuid, "11111111-1111-4111-8111-111111111111@f9941");
    assert.equal(frame.type, "cc.SpriteFrame");
    assert.equal(index.resolve("assets/ui/icon.png").type, "cc.ImageAsset");
    assert.equal(index.resolve(path.join(project, "assets/ui/Panel.prefab")).uuid, "22222222-2222-4222-8222-222222222222");
    assert.equal(index.resolve("db://assets/ui/missing.prefab"), null);

    const fresh = new AssetIndex(project);
    assert.equal(fresh.resolve("22222222-2222-4222-8222-222222222222").url, "db://assets/ui/Panel.prefab");
    assert.equal(fresh.scanned, false, "a library hit needs no scan");
    assert.equal(fresh.resolve("33333333-3333-4333-8333-333333333333").url, "db://assets/moved/Late.prefab", "stale library entry falls back to the scan");
    assert.equal(fresh.scanned, true);
    assert.equal(fresh.resolve("11111111-1111-4111-8111-111111111111@6c48a").type, "cc.Texture2D");
    assert.equal(fresh.resolve("99999999-9999-4999-8999-999999999999"), null);
});

// ---- 引擎查找 ----

test("resolveEngineRoot follows Creator's custom engine setting and refuses an explicit root that is unusable", () => {
    const project = makeProject();
    const makeEngine = (name) => {
        const root = path.join(tempDir("cocos-mcp-engine-"), name);
        write(path.join(root, "bin/.cache/dev/editor/loader.js"), "");
        return root;
    };
    assert.throws(() => resolveEngineRoot(project, { env: {} }), /no engine found/);

    const workspace = path.join(project, "engine-workspaces/cocos-3.8.8");
    write(path.join(workspace, "bin/.cache/dev/editor/loader.js"), "");
    assert.deepEqual(resolveEngineRoot(project, { env: {} }), { root: workspace, source: "project" });

    const custom = makeEngine("custom");
    write(path.join(project, "profiles/v2/packages/engine.json"), { engine: { 388: { javascript: { builtin: false, custom } } } });
    assert.deepEqual(resolveEngineRoot(project, { env: {} }), { root: custom, source: "creator-profile" });

    const fromEnv = makeEngine("env");
    assert.equal(resolveEngineRoot(project, { env: { COCOS_MCP_ENGINE_ROOT: fromEnv } }).source, "env");
    assert.throws(() => resolveEngineRoot(project, { env: { COCOS_MCP_ENGINE_ROOT: path.join(project, "nope") } }), /has no editor target/);

    write(path.join(project, "profiles/v2/packages/engine.json"), { engine: { 388: { javascript: { builtin: true, custom } } } });
    assert.equal(resolveEngineRoot(project, { env: {} }).source, "project", "builtin:true ignores the custom path");
});

// ---- 宿主管理 ----

function makeLink(project, options = {}) {
    return new HeadlessLink(Object.assign({ projectDir: project, logDir: path.join(project, "temp/cocos-mcp/logs"), hostFile: FAKE_HOST }, options));
}

test("HeadlessLink starts the host on demand, kills it on timeout and restarts it after a script recompile", async () => {
    const project = makeProject();
    const link = makeLink(project);
    try {
        assert.equal(link.state().state, "stopped");
        const first = await link.request("tree", { target: "x" });
        assert.equal(first.method, "tree");
        assert.equal(link.state().state, "ready");

        // 两个请求排队执行，互不串结果
        const [a, b] = await Promise.all([link.request("node", { n: 1 }), link.request("check", { n: 2 })]);
        assert.deepEqual([a.params.n, b.params.n], [1, 2]);
        assert.equal(a.pid, first.pid, "same host process");

        await assert.rejects(link.request("hang", {}, 300), (error) => error.code === "timeout" && error.retryable === true);
        const afterTimeout = await link.request("tree", {});
        assert.notEqual(afterTimeout.pid, first.pid, "the stuck host was killed and a new one started");

        await assert.rejects(link.request("crash", {}), (error) => error.code === "exec_failed");
        const afterCrash = await link.request("tree", {});
        assert.notEqual(afterCrash.pid, afterTimeout.pid);

        // 脚本重新编译（import-map.json 的时间变了）后，下一次调用换一个宿主
        write(path.join(project, "temp/programming/packer-driver/targets/editor/import-map.json"), "{}");
        assert.match(link.state().note, /recompiled/);
        const afterCompile = await link.request("tree", {});
        assert.notEqual(afterCompile.pid, afterCrash.pid);
    } finally {
        await link.stop("test");
    }
    assert.equal(link.state().state, "stopped");
});

test("HeadlessLink reports a host that cannot start as unsupported", async () => {
    const project = makeProject();
    const link = makeLink(project, { env: { FAKE_HOST_FAIL: "no engine found for this project" } });
    await assert.rejects(link.request("tree", {}), (error) => error.code === "unsupported" && /no engine found/.test(error.message));
    assert.equal(link.state().lastError.code, "unsupported");
    await link.stop("test");
});

// ---- 离线原因 ----

test("the Creator probe matches the project by its --project argument and caches the answer", async () => {
    const dir = "E:\\work\\my game\\ExampleGame";
    assert.equal(commandLineOpensProject('"F:\\Creator\\3.8.8\\CocosCreator.exe" --project E:\\work\\my game\\ExampleGame', dir), true);
    assert.equal(commandLineOpensProject("F:\\Creator\\3.8.8\\CocosCreator.exe --project e:/work/my game/examplegame/ --can-show-upgrade-dialog true", dir), true);
    assert.equal(commandLineOpensProject('"F:\\Creator\\3.8.8\\CocosCreator.exe" --project "E:\\work\\my game\\ExampleGame-other"', dir), false);
    assert.equal(commandLineOpensProject('"F:\\Creator\\3.8.8\\CocosCreator.exe" --type=renderer --user-data-dir=x', dir), false);

    let calls = 0;
    let clock = 0;
    const probe = createCreatorProbe({ projectDir: dir, ttlMs: 1000, now: () => clock, list: async () => (++calls === 1 ? [`CocosCreator.exe --project ${dir}`] : null) });
    assert.deepEqual(await Promise.all([probe(), probe()]), [true, true]);
    assert.equal(calls, 1, "concurrent calls share one query");
    clock = 500;
    assert.equal(await probe(), true);
    assert.equal(calls, 1, "cached within the ttl");
    clock = 2000;
    assert.equal(await probe(), null, "a failed query means unknown");
});

test("when the editor is offline, status and errors say whether the bridge is installed and whether Creator is running", async () => {
    const project = makeProject();
    let running = true;
    const { daemon, front, call } = await startDaemon(project, { headless: { hostFile: FAKE_HOST }, creatorProbe: async () => running }, { COCOS_MCP_ALLOW_EXEC: "1" });
    try {
        let status = (await call("cocos_status", {})).result;
        assert.equal(status.editor.state, "offline");
        assert.equal(status.editor.bridgeInstalled, false);
        assert.equal(status.editor.creatorRunning, true);
        assert.match(status.editor.reason, /Creator is running this project, but the bridge extension is not installed/);
        const error = (await call("cocos_query", { kind: "scene" })).error;
        assert.equal(error.code, "editor_offline");
        assert.match(error.message, /bridge extension is not installed/);

        write(path.join(project, "extensions/cocos-client-mcp-bridge/package.json"), { name: "cocos-client-mcp-bridge" });
        status = (await call("cocos_status", {})).result;
        assert.equal(status.editor.bridgeInstalled, true);
        assert.match(status.editor.reason, /restart Creator once/);
        assert.match((await call("cocos_exec", { target: "editor-main", code: "return 1" })).error.message, /bridge has not connected/);

        running = false;
        status = (await call("cocos_status", {})).result;
        assert.equal(status.editor.creatorRunning, false);
        assert.equal(status.editor.reason, "Creator is not running this project");

        // live:false 不查进程，只给装没装
        const cached = (await call("cocos_status", { live: false })).result;
        assert.equal(cached.editor.bridgeInstalled, true);
        assert.equal(cached.editor.creatorRunning, undefined);
    } finally {
        front.peer.close();
        daemon.stop("test");
        await daemon.headless.stop("test");
    }
});

// ---- 工具路由 ----

async function setupRouting(options = {}) {
    const project = makeProject();
    const touch = path.join(project, "temp", "fake-host-wrote.json");
    fs.mkdirSync(path.dirname(touch), { recursive: true });
    const { daemon, front, call } = await startDaemon(project, { headless: { hostFile: FAKE_HOST, env: { FAKE_HOST_TOUCH: touch } } }, { COCOS_MCP_ALLOW_EXEC: "1" });
    let fake = null;
    let bridge = null;
    if (options.editor) {
        fake = createFakeSceneEditor(project);
        const scene = fake.addScene("db://assets/main.scene", [fake.makeNode("Canvas")]);
        fake.addPrefab("db://assets/Panel.prefab", fake.makeNode("Panel"));
        fake.addPrefab("db://assets/broken.prefab", fake.makeNode("Broken"));
        fake.open(scene);
        globalThis.cce = fake.cce;
        bridge = startBridge(project, fake.Editor);
        await until(() => daemon.link.online);
    }
    const ok = async (name, args) => {
        const reply = await call(name, args);
        assert.equal(reply.ok, true, JSON.stringify(reply));
        return reply.result;
    };
    const err = async (name, args) => {
        const reply = await call(name, args);
        assert.equal(reply.ok, false, JSON.stringify(reply));
        return reply.error;
    };
    const close = async () => {
        if (bridge) bridge.stop();
        front.peer.close();
        daemon.stop("test");
        await daemon.headless.stop("test");
        delete globalThis.cce;
    };
    return { project, touch, fake, daemon, ok, err, close };
}

test("cocos_query with target, cocos_exec headless and cocos_logs headless go to the headless host without an editor", async () => {
    const env = await setupRouting();
    try {
        const tree = await env.ok("cocos_query", { kind: "tree", target: "db://assets/Panel.prefab", depth: 2, find: "Label" });
        assert.equal(tree.backend, "headless");
        assert.equal(tree.method, "tree");
        assert.deepEqual(tree.params, { target: "db://assets/Panel.prefab", depth: 2, find: "Label", offset: 0 });

        const node = await env.ok("cocos_query", { kind: "node", target: "assets/Panel.prefab", node: "Panel", props: ["string"] });
        assert.deepEqual(node.params, { target: "assets/Panel.prefab", node: "Panel", props: ["string"] });

        const check = await env.ok("cocos_query", { kind: "check", pattern: "db://assets/**/*.prefab" });
        assert.equal(check.method, "check");
        assert.equal(check.params.pattern, "db://assets/**/*.prefab");

        // 慢的无头查询按 waitMs 转成任务，之后用 cocos_job 取结果
        const slow = await env.ok("cocos_query", { kind: "check", pattern: "db://assets/slow/**", waitMs: 50 });
        assert.equal(slow.status, "running");
        // 只给 jobId 就是等它结束；什么都不给就是列出任务
        const done = await env.ok("cocos_job", { jobId: slow.jobId });
        assert.equal(done.status, "succeeded");
        assert.equal(done.result.method, "check");
        assert.ok((await env.ok("cocos_job", {})).jobs.some((job) => job.jobId === slow.jobId));

        const withText = await env.ok("cocos_query", { kind: "check", target: "db://assets/Panel.prefab", resaved: true });
        assert.equal(withText.params.resaved, true);

        assert.equal((await env.err("cocos_query", { kind: "check" })).code, "invalid_params");
        assert.equal((await env.err("cocos_query", { kind: "node", target: "assets/Panel.prefab" })).code, "invalid_params");
        assert.equal((await env.err("cocos_query", { kind: "scene", target: "assets/Panel.prefab" })).code, "invalid_params");
        // 不带 target 的查询仍然走编辑器，编辑器不在线就照常报离线
        assert.equal((await env.err("cocos_query", { kind: "tree" })).code, "editor_offline");

        const exec = await env.ok("cocos_exec", { target: "headless", code: "return 1" });
        assert.equal(exec.value.echoed, "return 1");

        const status = await env.ok("cocos_status", { live: false });
        assert.equal(status.headless.state, "ready");
        assert.equal(status.headless.engine.root, "fake-engine");

        const logs = await env.ok("cocos_logs", { source: "headless" });
        assert.equal(logs.source, "headless");
    } finally {
        await env.close();
    }
});

test("cocos_edit backend headless validates its options, refuses files open in Creator and refreshes Creator after saving", async () => {
    const env = await setupRouting({ editor: true });
    try {
        const ops = [{ op: "set", node: "Panel", props: { active: false } }];
        assert.match((await env.err("cocos_edit", { backend: "headless", ops })).message, /needs target/);
        assert.match((await env.err("cocos_edit", { backend: "headless", target: "db://assets/Panel.prefab", ops, save: false })).message, /dryRun/);
        assert.match((await env.err("cocos_edit", { backend: "headless", target: "db://assets/Panel.prefab", ops, discardUnsaved: true })).message, /editor backend only/);
        const expectedSha256 = "a".repeat(64);
        for (const backend of [undefined, "editor"]) {
            const error = await env.err("cocos_edit", { backend, ops, expectedSha256 });
            assert.equal(error.code, "invalid_params");
            assert.match(error.message, /expectedSha256/);
        }
        for (const bad of ["", "x".repeat(64), "a".repeat(63), "a".repeat(65), null, 123]) {
            const error = await env.err("cocos_edit", {
                backend: "headless", target: "db://assets/Panel.prefab", ops, expectedSha256: bad,
            });
            assert.equal(error.code, "invalid_params");
            assert.match(error.message, /expectedSha256/);
        }

        const open = await env.err("cocos_edit", { backend: "headless", target: "db://assets/main.scene", ops });
        assert.equal(open.code, "conflict");
        assert.match(open.message, /open in Creator/);
        assert.equal(fs.existsSync(env.touch), false, "nothing was sent to the host");

        const dry = await env.ok("cocos_edit", { backend: "headless", target: "db://assets/Panel.prefab", ops, dryRun: true });
        assert.equal(dry.saved, false);
        assert.equal(dry.editorRefreshed, undefined);
        assert.equal(env.fake.calls.some((call) => call.message === "refresh-asset"), false);

        const saved = await env.ok("cocos_edit", { backend: "headless", target: "db://assets/Panel.prefab", ops, expectedSha256 });
        assert.equal(saved.backend, "headless");
        assert.equal(saved.saved, true);
        assert.equal(saved.editorRefreshed, true);
        const request = JSON.parse(fs.readFileSync(env.touch, "utf8"));
        assert.deepEqual(request.ops, ops);
        assert.equal(request.expectedSha256, expectedSha256);
        const refresh = env.fake.calls.filter((call) => call.message === "refresh-asset");
        assert.deepEqual(refresh.map((call) => call.args), [["db://assets/Panel.prefab"]]);
        // 编辑器里打开的场景没有被动过
        assert.equal(env.fake.calls.some((call) => call.message === "open-scene" || call.message === "save-scene"), false);

        const failed = await env.err("cocos_edit", { backend: "headless", target: "db://assets/broken.prefab", ops });
        assert.equal(failed.code, "invalid_params");
        assert.equal(failed.details.cause.failedOp, 0);
    } finally {
        await env.close();
    }
});

test("clip_create reserves a new .anim under assets and preserves existing files, links and concurrent writes", async (t) => {
    const projectDir = makeProject();
    const file = (name) => path.join(projectDir, "assets", name);
    const create = require("../lib/domains/animation").ops.clip_create.run;
    const env = { projectDir, link: { online: false }, headless: { request: async () => ({ text: "new clip" }) } };
    const run = (name) => create(env, { url: `db://assets/${name}` });
    for (const name of ["../outside.anim", "folder/../clip.anim", "folder\\clip.anim", "folder//clip.anim", "folder/.anim", "C:/clip.anim"]) {
        await assert.rejects(run(name), { code: "invalid_params" });
    }
    assert.equal(fs.existsSync(path.join(projectDir, "outside.anim")), false);
    assert.equal((await run("new/folder/clip.anim")).imported, false);
    assert.equal(fs.readFileSync(file("new/folder/clip.anim"), "utf8"), "new clip");
    write(file("taken.anim"), "original");
    write(file("orphan.anim.meta"), "existing uuid");
    await assert.rejects(run("taken.anim"), { code: "conflict" });
    await assert.rejects(run("orphan.anim"), { code: "conflict" });
    assert.equal(fs.readFileSync(file("taken.anim"), "utf8"), "original");
    assert.equal(fs.existsSync(file("orphan.anim")), false);

    const other = path.join(projectDir, "other");
    fs.mkdirSync(other);
    fs.symlinkSync(other, file("linked"), process.platform === "win32" ? "junction" : "dir");
    fs.symlinkSync(path.join(other, "missing.anim"), file("dangling.anim"), process.platform === "win32" ? "junction" : "file");
    await assert.rejects(run("linked/clip.anim"), { code: "conflict" });
    await assert.rejects(run("dangling.anim"), { code: "conflict" });
    assert.deepEqual(fs.readdirSync(other), []);

    // Place another writer's clip after the final check, just before the actual open.
    const writeFile = fs.writeFileSync;
    const race = t.mock.method(fs, "writeFileSync", (target, ...args) => {
        if (target === file("race.anim")) writeFile(target, "first writer", { flag: "wx" });
        return writeFile(target, ...args);
    });
    await assert.rejects(run("race.anim"), { code: "conflict" });
    race.mock.restore();
    assert.equal(fs.readFileSync(file("race.anim"), "utf8"), "first writer");

    env.link.online = true;
    env.ops = {
        resolveAsset: async () => { write(file("late.anim"), "awaiting import"); },
        msg: () => assert.fail("Creator should not receive a create request for a file awaiting import"),
    };
    await assert.rejects(run("late.anim"), { code: "conflict" });
    assert.equal(fs.readFileSync(file("late.anim"), "utf8"), "awaiting import");

    let imported;
    env.ops = {
        resolveAsset: async () => imported,
        async msg(...args) {
            assert.deepEqual(args, ["asset-db", "create-asset", "db://assets/import.anim", "new clip", { overwrite: false, rename: false }]);
            imported = { uuid: "imported-clip" };
        },
    };
    assert.equal((await run("import.anim")).uuid, imported.uuid);
});

// ---- 真实引擎 ----

function findEngine() {
    try {
        return resolveEngineRoot(PROJECT_ROOT).root;
    } catch {
        return null;
    }
}

const ENGINE_ROOT = findEngine();
const skipEngine = ENGINE_ROOT ? false : "no Cocos Creator 3.8.8 engine on this machine (prepare the project engine, or set COCOS_MCP_ENGINE_ROOT / COCOS_CREATOR_EXECUTABLE)";

function copyFixture() {
    const dir = tempDir("cocos-mcp-headless-");
    require("../../../scripts/verify").copySample(dir);
    return dir;
}

test("CLI retries a project after --engine is supplied and reuses the corrected daemon", { skip: skipEngine, timeout: 90000 }, async (t) => {
    const project = copyFixture();
    const env = { ...process.env };
    delete env.COCOS_MCP_ENGINE_ROOT;
    delete env.COCOS_CREATOR_EXECUTABLE;
    const run = async (args, expectedExit = 0) => {
        const argv = [path.join(__dirname, "..", "cli.js"), ...args, "--project", project];
        const response = await promisify(execFile)(process.execPath, argv, { env, timeout: 30000 }).catch((error) => error);
        assert.equal(response.code || 0, expectedExit, response.stderr);
        return JSON.parse(response.stdout);
    };
    t.after(async () => { await run(["stop"]); });
    const status = ["call", "cocos_status", JSON.stringify({ live: false })];
    const query = ["call", "cocos_query", JSON.stringify({ kind: "node", target: "db://assets/Title.prefab", node: "Title", components: ["cc.Label"] })];
    const initial = await run(status);
    assert.equal(initial.headless.available, false);
    assert.equal((await run(query, 1)).error.code, "unsupported");
    const engine = ["--engine", ENGINE_ROOT];
    const label = await run([...query, ...engine]);
    assert.equal(label.components[0].props.string, "无头编辑");
    const recovered = await run([...status, ...engine]);
    assert.equal(recovered.headless.available, true);
    assert.notEqual(recovered.daemon.codeHash, initial.daemon.codeHash);
    assert.equal((await run([...status, ...engine])).daemon.pid, recovered.daemon.pid);
});

test("headless engine: files saved by Creator re-save byte-identically, edits are written, verified and stay stable", { skip: skipEngine, timeout: 240000 }, async (t) => {
    const project = copyFixture();
    const read = (rel) => fs.readFileSync(path.join(project, rel), "utf8");
    const { daemon, front, call } = await startDaemon(project, { headless: { env: { COCOS_MCP_ENGINE_ROOT: ENGINE_ROOT } } }, { COCOS_MCP_ALLOW_EXEC: "1" });
    const ok = async (name, args) => {
        const reply = await call(name, Object.assign({ waitMs: 110000 }, args));
        assert.equal(reply.ok, true, JSON.stringify(reply).slice(0, 2000));
        return reply.result;
    };
    const query = async (args) => {
        const reply = await call("cocos_query", args);
        assert.equal(reply.ok, true, JSON.stringify(reply).slice(0, 2000));
        if (reply.result.status === "running") return (await call("cocos_job", { action: "wait", jobId: reply.result.jobId, waitMs: 110000 })).result.result;
        return reply.result;
    };
    const editError = async (args) => {
        const reply = await call("cocos_edit", Object.assign({ backend: "headless", waitMs: 110000 }, args));
        assert.equal(reply.ok, false, JSON.stringify(reply).slice(0, 2000));
        return reply.error;
    };
    t.after(async () => {
        front.peer.close();
        daemon.stop("test");
        await daemon.headless.stop("test");
    });

    await t.test("every fixture file re-saves identically; a missing script is reported and its data kept", async () => {
        const all = await query({ kind: "check", pattern: "db://assets/**" });
        assert.equal(all.total, 4);
        assert.deepEqual(all.counts, { identical: 4, different: 0, error: 0, withMissingScripts: 1, withMissingAssets: 0 });
        assert.deepEqual(all.problems.map((problem) => problem.url), ["db://assets/ui.scene"]);

        const scene = await query({ kind: "check", target: "db://assets/ui.scene" });
        assert.equal(scene.resave, "identical");
        assert.equal(scene.missingScripts.length, 1);
        assert.equal(scene.ok, false);
        const prefab = await query({ kind: "check", target: "assets/Title.prefab" });
        assert.equal(prefab.ok, true);
    });

    await t.test("a prefab whose component classes are unknown here re-saves identically", async () => {
        // 这台机器没编译过项目脚本时，项目组件都按缺失脚本载入。用 Creator 保存的 Title.prefab 造一个这样的文件：
        // 把其中一个组件的类名换成这里不存在的类。
        const source = read("assets/Title.prefab");
        assert.ok(source.includes('"__type__": "cc.Widget"'));
        const text = source.replace('"__type__": "cc.Widget"', '"__type__": "d41d8cd98f00b204e9800998"').replace('"_name": "Title"', '"_name": "Unknown"');
        fs.writeFileSync(path.join(project, "assets/Unknown.prefab"), text);
        fs.writeFileSync(path.join(project, "assets/Unknown.prefab.meta"), read("assets/Title.prefab.meta").replace("45f260d3-efae-4e87-ae1e-dc6cbfc441c9", "5a0b6c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d"));
        const check = await query({ kind: "check", target: "db://assets/Unknown.prefab" });
        assert.equal(check.missingScripts.length, 1);
        assert.equal(check.resave, "identical", JSON.stringify(check.difference));

        // 改别的节点后，缺失脚本那个组件的数据原样留在文件里
        const result = await ok("cocos_edit", { backend: "headless", target: "db://assets/Unknown.prefab", ops: [{ op: "set", node: "Title/Badge", props: { active: false } }] });
        assert.equal(result.saved, true);
        const after = read("assets/Unknown.prefab").split("\n");
        const before = text.split("\n");
        assert.equal(after.length, before.length);
        assert.deepEqual(after.filter((line, index) => line !== before[index]), ['    "_active": false,']);
    });

    await t.test("check takes a folder, and writes the re-saved text of a differing file on request", async () => {
        const folder = await query({ kind: "check", target: "db://assets/made" });
        assert.equal(folder.pattern, "db://assets/made/**");
        assert.equal(folder.total, 1);
        assert.equal(folder.counts.identical, 1);

        // 复制出来的文件里存的还是旧资源名，Creator 导入后保存会改成文件名：这就是一个“回存有差异”的文件
        fs.mkdirSync(path.join(project, "assets/copied"));
        fs.writeFileSync(path.join(project, "assets/copied/Renamed.prefab"), read("assets/Title.prefab"));
        fs.writeFileSync(path.join(project, "assets/copied/Renamed.prefab.meta"), read("assets/Title.prefab.meta").replace("45f260d3-efae-4e87-ae1e-dc6cbfc441c9", "6b1c7d2e-3f40-4b5c-9d6e-8f9a0b1c2d3e"));
        const plain = await query({ kind: "check", target: "assets/copied/Renamed.prefab" });
        assert.equal(plain.resave, "different");
        assert.equal(plain.resavedFile, undefined);
        const withText = await query({ kind: "check", target: "assets/copied/Renamed.prefab", resaved: true });
        assert.equal(withText.resavedFile, path.join(project, "temp", "cocos-mcp", "resave", "Renamed.prefab"));
        const resaved = fs.readFileSync(withText.resavedFile, "utf8");
        const original = read("assets/Title.prefab").split(/\n/);
        const changed = resaved.split(/\n/).filter((line, index) => line !== original[index]).map((line) => line.trim());
        assert.deepEqual(changed, ['"_name": "Renamed",']);
        assert.equal(read("assets/copied/Renamed.prefab"), read("assets/Title.prefab"), "check never changes the file itself");
        fs.rmSync(path.join(project, "assets/copied"), { recursive: true });
    });

    await t.test("tree and node read a scene with nested prefab instances expanded", async () => {
        const tree = await query({ kind: "tree", target: "db://assets/ui.scene" });
        assert.equal(tree.target.type, "cc.SceneAsset");
        const paths = tree.nodes.map((node) => node.path);
        assert.ok(paths.includes("Canvas/Linked"), paths.join(", "));
        const linked = tree.nodes.find((node) => node.path === "Canvas/Linked");
        assert.equal(linked.prefab, "45f260d3-efae-4e87-ae1e-dc6cbfc441c9");
        assert.ok(paths.includes("Canvas/Linked/Badge"), "children of the instance come from Title.prefab");
        assert.ok(tree.nodes.every((node) => typeof node.uuid === "string"));

        const labels = await query({ kind: "tree", target: "db://assets/Title.prefab", find: "Label" });
        assert.ok(labels.nodes.length >= 2);
        assert.ok(labels.nodes.every((node) => node.fileId && node.components.includes("cc.Label")));

        const node = await query({ kind: "node", target: "db://assets/Title.prefab", node: "Title", components: ["cc.Label"] });
        assert.equal(node.components.length, 1);
        assert.equal(typeof node.components[0].props.string, "string");
        assert.equal(typeof node.components[0].props.fontSize, "number");
        assert.deepEqual(Object.keys(node.components[0].props.color), ["r", "g", "b", "a"]);

        const inside = await query({ kind: "node", target: "db://assets/ui.scene", node: "Canvas/Linked/Badge" });
        assert.match(inside.readOnly, /nested prefab instance/);
    });

    await t.test("a failing batch and a dry run leave the file untouched", async () => {
        const before = read("assets/made/Card.prefab");
        const dry = await ok("cocos_edit", { backend: "headless", target: "db://assets/made/Card.prefab", dryRun: true, ops: [{ op: "create_node", parent: "Card", name: "Probe", components: ["cc.UITransform"] }] });
        assert.equal(dry.changed, true);
        assert.equal(dry.saved, false);
        assert.equal(read("assets/made/Card.prefab"), before);

        const cases = [
            [[{ op: "set", node: "Card", component: "cc.Sprite", props: { sizeMode: "NOPE" } }], "invalid_params", /unknown enum name/],
            [[{ op: "set", node: "Card", component: "cc.Sprite", props: { nope: 1 } }], "invalid_params", /no such property/],
            [[{ op: "set", node: "Card", component: "cc.UITransform", props: { contentSize: { width: "wide" } } }], "invalid_params", /expected number/],
            [[{ op: "add_component", node: "Card", component: "NoSuchComponent" }], "not_found", /component class not found/],
            [[{ op: "remove_component", node: "Card", component: "cc.UITransform" }], "conflict", /required by/],
            [[{ op: "create_node", parent: "Card", prefab: "db://assets/Title.prefab" }], "unsupported", /editor backend/],
            [[{ op: "create_node", name: "Kept" }, { op: "set", node: "Card/Nope", props: { active: false } }], "not_found", /node not found/],
        ];
        for (const [ops, code, pattern] of cases) {
            const error = await editError({ target: "db://assets/made/Card.prefab", ops });
            assert.equal(error.code, code, error.message);
            assert.match(error.message, pattern);
        }
        assert.equal(read("assets/made/Card.prefab"), before);
    });

    await t.test("dry run reviews the Prefab and conditional edits check the raw bytes before parsing", async () => {
        const file = path.join(project, "assets/Title.prefab");
        const original = fs.readFileSync(file);
        const sha = bytes => createHash("sha256").update(bytes).digest("hex");
        const edit = {
            backend: "headless", target: "db://assets/Title.prefab",
            ops: [{ op: "set", node: "Title/Badge", component: "cc.Label", props: { string: "SALE", color: "#ffbd39" } }],
        };
        const dry = await ok("cocos_edit", { ...edit, dryRun: true });
        assert.equal(dry.sourceSha256, sha(original));
        assert.equal(dry.review.needsReview, false);
        assert.deepEqual(dry.review.changes.map(row => [row.path, row.field, row.after]), [
            ["Title/Badge", "_color", "#ffbd39"], ["Title/Badge", "_string", "SALE"],
        ]);
        assert.deepEqual(fs.readFileSync(file), original);
        const crlf = Buffer.from(original.toString("utf8").replace(/\r?\n/g, "\r\n"));
        assert.notEqual(sha(crlf), dry.sourceSha256);
        try {
            for (const replacement of [Buffer.from("{"), Buffer.from([0xff]), crlf]) {
                fs.writeFileSync(file, replacement);
                const stale = await editError({ ...edit, expectedSha256: dry.sourceSha256 });
                assert.equal(stale.code, "conflict");
                assert.match(stale.message, /dry run/);
                assert.deepEqual(fs.readFileSync(file), replacement);
            }
            const staleDry = await editError({ ...edit, dryRun: true, expectedSha256: dry.sourceSha256 });
            assert.equal(staleDry.code, "conflict");
            const fresh = await ok("cocos_edit", { ...edit, dryRun: true });
            assert.equal(fresh.sourceSha256, sha(crlf));
            assert.equal(fresh.review.needsReview, true);
            assert(fresh.review.warnings.includes("format"));
            const saved = await ok("cocos_edit", { ...edit, expectedSha256: fresh.sourceSha256.toUpperCase() });
            assert.equal(saved.saved, true);
            assert.equal(saved.review, undefined);
            assert.equal(JSON.parse(fs.readFileSync(file))[5]._string, "SALE");
            assert.equal((await editError({ ...edit, expectedSha256: fresh.sourceSha256 })).code, "conflict");
        } finally {
            fs.writeFileSync(file, original);
        }
    });

    await t.test("oversized Prefab reviews stay bounded and keep the source hash usable", async () => {
        const file = path.join(project, "assets/Title.prefab");
        const original = fs.readFileSync(file);
        const target = "db://assets/Title.prefab";
        const ops = Array.from({ length: 10 }, (_, i) => ({ op: "create_node", parent: "Title", name: "星".repeat(110) + i }));
        const many = await ok("cocos_edit", { backend: "headless", target, dryRun: true, ops });
        assert(many.review.needsReview && many.review.truncated);
        assert(many.review.warnings.includes("truncated"));
        assert(many.review.total > many.review.changes.length);
        assert(Buffer.byteLength(JSON.stringify(many.review)) < 4000);
        try {
            fs.appendFileSync(file, " ".repeat(2 * 1024 * 1024));
            const batch = { backend: "headless", target, ops: [{ op: "set", node: "Title/Badge", props: { active: false } }] };
            const preview = await ok("cocos_edit", { ...batch, dryRun: true });
            assert.deepEqual(preview.review, { total: null, needsReview: true, truncated: true, warnings: ["size"], changes: [] });
            assert.equal(preview.sourceSha256, createHash("sha256").update(fs.readFileSync(file)).digest("hex"));
            assert.equal((await ok("cocos_edit", { ...batch, expectedSha256: preview.sourceSha256 })).saved, true);
        } finally {
            fs.writeFileSync(file, original);
        }
    });

    await t.test("a scene dry run returns a file hash without a Prefab review", async () => {
        const edit = {
            backend: "headless", target: "db://assets/ui.scene", dryRun: true,
            ops: [{ op: "set", node: "Main Camera", component: "cc.Camera", props: { orthoHeight: 400 } }],
        };
        const dry = await ok("cocos_edit", edit);
        assert.equal(dry.sourceSha256, createHash("sha256").update(read("assets/ui.scene")).digest("hex"));
        assert.equal(dry.review, undefined);
        assert.equal((await editError({ ...edit, expectedSha256: "0".repeat(64) })).code, "conflict");
    });

    await t.test("a batch on a prefab is saved, reads back, and re-saves identically", async () => {
        const result = await ok("cocos_edit", {
            backend: "headless",
            target: "db://assets/made/Card.prefab",
            ops: [
                { op: "set", node: "Card", component: "cc.Sprite", props: { color: "#336699", type: "SLICED", sizeMode: "CUSTOM", grayscale: true } },
                { op: "set", node: "Card", component: "cc.UITransform", props: { contentSize: { width: 300, height: 180 }, "anchorPoint.x": 0 } },
                { op: "create_node", parent: "Card", name: "Icon", components: ["cc.UITransform", "cc.Sprite"], props: { position: { x: -100, y: 40 }, scale: { x: 0.5, y: 0.5 } }, as: "icon" },
                { op: "duplicate_node", node: "$icon", name: "Icon2", props: { position: { x: 100 }, active: false }, as: "icon2" },
                { op: "create_node", parent: "Card", name: "Group", as: "group" },
                { op: "move_node", node: "$icon2", parent: "$group" },
                { op: "add_component", node: "$group", component: "cc.Button", props: { transition: "SCALE", zoomScale: 0.9, clickEvents: [{ target: "Card", component: "LabComponent", handler: "onTap", customEventData: "x" }] } },
                { op: "set", node: "$group", component: "cc.Button", props: { "clickEvents.0.handler": "onPress" } },
                { op: "create_node", parent: "Card", name: "Scrap", as: "scrap" },
                { op: "remove_node", node: "$scrap" },
            ],
        });
        assert.equal(result.saved, true);
        assert.equal(result.changed, true);
        assert.deepEqual(result.aliases, { icon: "Card/Icon", icon2: "Card/Group/Icon2", group: "Card/Group" });
        // grayscale 的 setter 要用内置材质，无头环境里没有：值照写，并在结果里说明
        assert.deepEqual(result.setterSkipped.props, ["cc.Sprite.grayscale"]);

        const tree = await query({ kind: "tree", target: "db://assets/made/Card.prefab" });
        assert.deepEqual(tree.nodes.map((node) => node.path), ["Card", "Card/Icon", "Card/Group", "Card/Group/Icon2"]);
        assert.ok(tree.nodes.every((node) => node.fileId), "new nodes got a fileId");
        assert.equal(new Set(tree.nodes.map((node) => node.fileId)).size, 4, "the duplicate has its own fileId");
        assert.equal(tree.nodes[3].active, false);

        const card = await query({ kind: "node", target: "db://assets/made/Card.prefab", node: "Card" });
        const sprite = card.components.find((component) => component.type === "cc.Sprite").props;
        assert.deepEqual(sprite.color, { r: 0x33, g: 0x66, b: 0x99, a: 255 });
        assert.equal(sprite.type, 1);
        assert.equal(sprite.grayscale, true);
        const transform = card.components.find((component) => component.type === "cc.UITransform").props;
        assert.deepEqual(transform.contentSize, { width: 300, height: 180 });
        assert.equal(transform.anchorPoint.x, 0);

        const icon2 = await query({ kind: "node", target: "db://assets/made/Card.prefab", node: "Card/Group/Icon2" });
        assert.deepEqual(icon2.position, { x: 100, y: 40, z: 0 });
        assert.deepEqual(icon2.scale, { x: 0.5, y: 0.5, z: 1 });

        const group = await query({ kind: "node", target: "db://assets/made/Card.prefab", node: "Card/Group", components: ["cc.Button"], props: ["transition", "zoomScale", "clickEvents"] });
        assert.deepEqual(group.components[0].props, {
            transition: 3,
            zoomScale: 0.9,
            clickEvents: [{ target: { node: "Card" }, component: "LabComponent", handler: "onPress", customEventData: "x" }],
        });

        assert.equal((await query({ kind: "check", target: "db://assets/made/Card.prefab" })).resave, "identical");
        const again = await ok("cocos_edit", { backend: "headless", target: "db://assets/made/Card.prefab", ops: [{ op: "set", node: "Card", component: "cc.Sprite", props: { type: "SLICED" } }] });
        assert.equal(again.changed, false, "setting the same value changes nothing");
        assert.equal(again.saved, false);
    });

    await t.test("in a scene: nested prefab instances are read-only but can be moved and removed whole", async () => {
        const before = read("assets/ui.scene");
        const root = await editError({ target: "db://assets/ui.scene", ops: [{ op: "set", node: "Canvas/Linked", props: { position: { x: 5 } } }] });
        assert.equal(root.code, "unsupported");
        assert.match(root.message, /nested prefab instance/);
        const inside = await editError({ target: "db://assets/ui.scene", ops: [{ op: "set", node: "Canvas/Linked/Badge", props: { active: false } }] });
        assert.equal(inside.code, "unsupported");
        assert.equal(read("assets/ui.scene"), before);

        const result = await ok("cocos_edit", {
            backend: "headless",
            target: "db://assets/ui.scene",
            ops: [
                { op: "create_node", parent: "Canvas", name: "Holder", components: ["cc.UITransform"], as: "holder" },
                { op: "create_node", parent: "Canvas", name: "Solo", components: ["cc.UITransform", "cc.Sprite"], as: "solo" },
                { op: "duplicate_node", node: "$solo", name: "SoloCopy" },
                { op: "set", node: "Main Camera", component: "cc.Camera", props: { orthoHeight: 400, clearColor: "#102030" } },
                { op: "set", node: "Main Light", props: { rotation: { x: -30, y: 45 } } },
                { op: "move_node", node: "Canvas/Linked", parent: "$holder" },
                { op: "remove_node", node: "Canvas/Card" },
            ],
        });
        assert.equal(result.saved, true);
        const tree = await query({ kind: "tree", target: "db://assets/ui.scene" });
        const paths = tree.nodes.map((node) => node.path);
        assert.ok(paths.includes("Canvas/Holder/Linked/Badge"));
        assert.ok(!paths.includes("Canvas/Card"));
        // 场景里每个节点都有自己的 _id，副本也是
        assert.ok(paths.includes("Canvas/SoloCopy"));
        assert.ok(tree.nodes.every((node) => typeof node.uuid === "string" && node.uuid.length > 0), "every node has an id");
        assert.equal(new Set(tree.nodes.map((node) => node.uuid)).size, tree.nodes.length, "ids are unique");
        const componentIds = JSON.parse(read("assets/ui.scene")).filter((item) => /^cc\.(UITransform|Sprite)$/.test(item.__type__)).map((item) => item._id);
        assert.ok(componentIds.every((id) => typeof id === "string" && id.length > 0), "every component has an id");
        assert.equal(new Set(componentIds).size, componentIds.length, "component ids are unique");
        const camera = await query({ kind: "node", target: "db://assets/ui.scene", node: "Main Camera", components: ["cc.Camera"], props: ["orthoHeight", "clearColor"] });
        assert.deepEqual(camera.components[0].props, { orthoHeight: 400, clearColor: { r: 0x10, g: 0x20, b: 0x30, a: 255 } });
        const light = await query({ kind: "node", target: "db://assets/ui.scene", node: "Main Light" });
        assert.ok(Math.abs(light.rotation.x + 30) < 1e-3 && Math.abs(light.rotation.y - 45) < 1e-3);
        const check = await query({ kind: "check", target: "db://assets/ui.scene" });
        assert.equal(check.resave, "identical");
        assert.equal(check.missingScripts.length, 1, "the missing script is still there after the edit");
    });

    await t.test("layout-dependent edits are flagged, and cocos_exec runs code in the engine", async () => {
        const result = await ok("cocos_edit", {
            backend: "headless",
            target: "db://assets/Title.prefab",
            dryRun: true,
            ops: [{ op: "set", node: "Title", component: "cc.Label", props: { string: "longer text", overflow: "SHRINK" } }],
        });
        assert.match(result.layout.note, /layout is not run headless/);
        assert.match(result.layout.nodes[0], /^Title \(/);

        const exec = await ok("cocos_exec", { target: "headless", code: "const doc = workspace.open('db://assets/Title.prefab'); console.log('opened'); return { engine: cc.VERSION, root: doc.root.name, labels: doc.root.getComponentsInChildren(cc.Label).length };" });
        assert.equal(exec.value.engine, "3.8.8");
        assert.equal(exec.value.root, "Title");
        assert.ok(exec.value.labels >= 2);
        assert.deepEqual(exec.logs.map((entry) => entry.text), ["opened"]);

        const failed = await call("cocos_exec", { target: "headless", code: "throw new Error('nope')" });
        assert.equal(failed.ok, false);
        assert.equal(failed.error.code, "exec_failed");

        const status = (await call("cocos_status", { live: false })).result;
        assert.equal(status.headless.state, "ready");
        assert.equal(status.headless.scripts.available, false);
    });

    await t.test("particle systems on active nodes take _mainTexture from their material, as Creator's onLoad writes it", async () => {
        const material = (props) =>
            JSON.stringify({ __type__: "cc.Material", _name: "", _objFlags: 0, __editorExtras__: {}, _native: "", _effectAsset: null, _techIdx: 0, _defines: [{}], _states: [{}], _props: props }, null, 2);
        const meta = (uuid) => JSON.stringify({ ver: "1.0.21", importer: "material", imported: true, uuid, files: [".json"], subMetas: {}, userData: {} });
        const TEXTURE = "0f1e2d3c-4b5a-4968-8776-655443322110@6c48a";
        write(path.join(project, "assets/Fire.mtl"), material([{ mainTexture: { __uuid__: TEXTURE, __expectedType__: "cc.Texture2D" } }]));
        write(path.join(project, "assets/Fire.mtl.meta"), meta("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"));
        write(path.join(project, "assets/Plain.mtl"), material([{}]));
        write(path.join(project, "assets/Plain.mtl.meta"), meta("2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e"));
        const code = `
            const path = require("path");
            for (const name of ["Fire.mtl", "Plain.mtl"]) assets.readMeta(path.join(workspace.projectDir, "assets", name));
            const make = (uuid, active) => {
                const root = new cc.Node("Root");
                const child = new cc.Node("Fx");
                child.parent = root;
                child.active = active;
                const particle = child.addComponent(cc.ParticleSystem);
                particle.renderer._cpuMaterial = workspace.standIn(uuid, cc.Material);
                const doc = { root, warnings: [], missingAssets: new Set() };
                workspace.applyEditorLoadEffects(doc);
                return { texture: particle.renderer._mainTexture ? particle.renderer._mainTexture._uuid : null, warnings: doc.warnings };
            };
            return { fire: make("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", true), inactive: make("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", false), plain: make("2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e", true) };`;
        const { value } = await ok("cocos_exec", { target: "headless", code });
        assert.deepEqual(value.fire, { texture: TEXTURE, warnings: [] });
        assert.deepEqual(value.inactive, { texture: null, warnings: [] }, "onLoad does not run on inactive nodes");
        assert.equal(value.plain.texture, null);
        assert.match(value.plain.warnings[0], /does not set mainTexture/);
    });

    await t.test("text components are found across files and changed in a batch", async () => {
        const text = async (op, params) => {
            const reply = await call("cocos_text", { op, params, waitMs: 110000 });
            assert.equal(reply.ok, true, JSON.stringify(reply).slice(0, 2000));
            return reply.result;
        };
        const found = await text("find", { pattern: "db://assets/**", components: ["Label"] });
        const inTitle = found.matches.filter((row) => row.url === "db://assets/Title.prefab");
        assert.ok(inTitle.length >= 2, JSON.stringify(found.matches));
        assert.ok(found.matches.every((row) => row.type === "cc.Label" && typeof row.fontSize === "number"));
        const written = await text("batch_set", { target: "db://assets/Title.prefab", components: ["Label"], fontSize: 33, bold: true });
        assert.deepEqual(written.files.map((item) => [item.url, item.saved]), [["db://assets/Title.prefab", true]]);
        const info = await text("info", { target: "db://assets/Title.prefab", node: inTitle[0].path });
        assert.deepEqual([info.components[0].props.fontSize, info.components[0].props.isBold], [33, true]);
        const check = await query({ kind: "check", target: "db://assets/Title.prefab" });
        assert.equal(check.resave, "identical");
    });

    await t.test("animation clips: a Creator-saved clip re-saves identically; create, edit, read and evaluate", async () => {
        const anim = (op, params) => ok("cocos_animation", { op, params });
        const animError = async (op, params) => {
            const reply = await call("cocos_animation", { op, params, waitMs: 110000 });
            assert.equal(reply.ok, false, JSON.stringify(reply).slice(0, 2000));
            return reply.error;
        };
        fs.mkdirSync(path.join(project, "assets/anim"), { recursive: true });
        // 没开 Creator：新建直接写文件，补上 .meta 后就能按地址改
        const created = await anim("clip_create", {
            url: "db://assets/anim/pop.anim",
            sample: 30,
            ops: [
                { op: "apply_preset", preset: "reveal", node: "Panel" },
                { op: "set_keys", property: "position", keys: [{ frame: 0, value: [0, 0, 0], easing: "quad_out" }, { frame: 10, value: { x: 100 } }] },
                { op: "add_event", frame: 20, func: "onShown", params: ["pop"] },
            ],
        });
        assert.equal(created.imported, false);
        assert.equal(created.clip.frames, 30, "1 second by default, longer only when keys go past it");
        const pending = await anim("clip_info", { clip: created.created });
        assert.equal(pending.uuid, null);
        assert.equal(pending.frames, 30);
        const midpoint = await anim("value_at", { clip: "assets/anim/pop.anim", frame: 5, property: "position" });
        assert.equal(midpoint.values[0].value.x, 75);
        assert.equal((await animError("clip_edit", { clip: created.created, ops: [{ op: "move_keys", offset: 1 }] })).code, "not_found");
        assert.equal(fs.existsSync(path.join(project, "assets/anim/pop.anim.meta")), false);
        fs.writeFileSync(path.join(project, "assets/anim/pop.anim.meta"), JSON.stringify({ ver: "2.0.4", importer: "animation-clip", imported: true, uuid: "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f", files: [".bin"], subMetas: {}, userData: { name: "pop" } }));
        const pop = await anim("clip_info", { clip: "db://assets/anim/pop.anim" });
        const labels = pop.tracks.map((track) => `${track.node}:${track.component}.${track.property}:${track.kind}`);
        assert.ok(labels.includes(":.position:vec3"), labels.join(", "));
        assert.ok(labels.includes("Panel:cc.UIOpacity.opacity:real"), labels.join(", "));
        assert.deepEqual(pop.events, [{ frame: 20, time: 20 / 30, func: "onShown", params: ["pop"] }]);

        // 求值：第 5 帧在 0 → 100 的 quad_out 曲线上，过半
        const at = await anim("value_at", { clip: "db://assets/anim/pop.anim", frame: 5, property: "position" });
        assert.ok(at.values[0].value.x > 50 && at.values[0].value.x < 100, JSON.stringify(at.values));
        assert.equal(at.time, 5 / 30);

        // 一批改动全成或全不成；成了就写盘，再改一次不变
        const before = read("assets/anim/pop.anim");
        const failed = await animError("clip_edit", { clip: "db://assets/anim/pop.anim", ops: [{ op: "move_keys", offset: 5 }, { op: "remove_track", property: "nope" }] });
        assert.equal(failed.code, "not_found");
        assert.equal(read("assets/anim/pop.anim"), before);
        const edited = await anim("clip_edit", {
            clip: "db://assets/anim/pop.anim",
            ops: [
                { op: "move_keys", property: "position", offset: 5 },
                { op: "rename_node", from: "Panel", to: "Root/Panel" },
                { op: "update_event", frame: 20, func: "onShown", newFrame: 25 },
                { op: "set_clip", wrapMode: "loop" },
            ],
        });
        assert.equal(edited.saved, true);
        assert.equal(edited.clip.wrapMode, "loop");
        const after = await anim("clip_info", { clip: "db://assets/anim/pop.anim" });
        assert.deepEqual(after.tracks.find((track) => track.property === "position").keys.map((key) => key.frame), [5, 15]);
        assert.ok(after.tracks.some((track) => track.node === "Root/Panel"));
        assert.equal(after.events[0].frame, 25);
        const again = await anim("clip_edit", { clip: "db://assets/anim/pop.anim", ops: [{ op: "set_clip", wrapMode: "loop" }] });
        assert.equal(again.changed, false);
    });
});
