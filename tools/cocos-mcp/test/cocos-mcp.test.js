/* Cocos MCP 守护进程、前端与编辑器桥的纯 Node 测试。编辑器用假的 Editor 对象代替。 */
"use strict";

const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { TOOL_ROOT, PROJECT_ROOT, sleep, makeProject, until, startDaemon, startBridge: startBridgeWith } = require("./support");
const { validateArguments } = require("../lib/schema");
const { JobManager } = require("../lib/jobs");
const { parseEditorLog, parseCompileLog, decodeErrorModule, filterEntries } = require("../lib/logs");
const { toDbUrl, DEFINITIONS } = require("../lib/tools");
const { connectDaemon, readDaemonFile } = require("../lib/discovery");
const { DOMAINS } = require("../lib/domains");
const { runtimePaths } = require("../lib/paths");
const sceneScript = require(path.join(PROJECT_ROOT, "extensions/cocos-client-mcp-bridge/dist/scene"));
const { serializeResult } = require(path.join(PROJECT_ROOT, "extensions/cocos-client-mcp-bridge/dist/result-serializer"));

/** 假的 Creator：Editor.Message.request 按目标分派；refresh-asset 时按脚本模拟编译事件和日志。 */
function makeFakeEditor(projectDir, hooks = {}) {
    const paths = runtimePaths(projectDir);
    let bridge = null;
    const Editor = {
        App: { version: "3.8.8" },
        Project: { path: projectDir },
        Message: {
            async request(target, message, ...args) {
                if (target === "scene" && message === "execute-scene-script") {
                    const request = args[0];
                    assert.equal(request.name, "cocos-client-mcp-bridge");
                    return sceneScript.methods[request.method](...request.args);
                }
                if (target === "asset-db" && message === "query-ready") return true;
                if (target === "scene" && message === "query-is-ready") return true;
                if (target === "scene" && message === "query-dirty") return false;
                if (target === "scene" && message === "query-current-scene") return "scene-uuid";
                if (target === "asset-db" && message === "query-url") return "db://assets/main.scene";
                if (target === "asset-db" && message === "refresh-asset") {
                    if (hooks.onRefresh) await hooks.onRefresh(args[0], bridge, paths);
                    return null;
                }
                throw new Error(`fake editor: unsupported ${target}/${message}`);
            },
        },
    };
    return {
        Editor,
        setBridge(value) {
            bridge = value;
        },
    };
}

function startBridge(projectDir, fake) {
    const bridge = startBridgeWith(projectDir, fake.Editor);
    fake.setBridge(bridge);
    return bridge;
}

test("schema rejects unknown fields and applies defaults", () => {
    const schema = DEFINITIONS.find((d) => d.name === "cocos_exec").inputSchema;
    assert.throws(() => validateArguments(schema, { target: "editor-main", code: "1", extra: 1 }), /unknown field/);
    assert.throws(() => validateArguments(schema, { target: "nope", code: "1" }), /must be one of/);
    assert.throws(() => validateArguments(schema, { target: "editor-main" }), /code: required/);
    const args = validateArguments(schema, { target: "editor-main", code: "return 1" });
    assert.equal(args.timeoutMs, 60000);
    assert.equal(args.returnLogs, true);
});

test("job manager returns running jobs, serializes locks and supports cancel", async () => {
    const jobs = new JobManager();
    const order = [];
    const a = jobs.start({ tool: "t", lockKeys: ["k"], run: async () => { order.push("a-start"); await sleep(60); order.push("a-end"); return { v: 1 }; } });
    const b = jobs.start({ tool: "t", lockKeys: ["k"], run: async () => { order.push("b-start"); return { v: 2 }; } });
    assert.equal(await jobs.wait(a, 5), false);
    assert.equal(jobs.view(a).status, "running");
    assert.ok(jobs.view(a).retryAfterMs > 0);
    assert.equal(await jobs.wait(b, 1000), true);
    assert.deepEqual(order, ["a-start", "a-end", "b-start"]);
    assert.deepEqual(jobs.view(b).result, { v: 2 });
    const c = jobs.start({ tool: "t", run: (ctx) => new Promise((resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new Error("aborted")))) });
    jobs.cancel(c.id);
    await jobs.wait(c, 100);
    assert.equal(jobs.view(c).status, "cancelled");
});

test("log parsing handles editor log, compile log and encoded error modules", () => {
    const editor = parseEditorLog("2026-12-8 23:24:19 - warn: hello\n  at stack\n2026-12-8 23:24:20 - error: boom\n");
    assert.equal(editor.length, 2);
    assert.equal(editor[0].message, "hello\n  at stack");
    assert.deepEqual(filterEntries(editor, { level: "error" }).map((e) => e.message), ["boom"]);
    const reference = new Date(2026, 11, 8, 23, 30).getTime();
    const compile = parseCompileLog("23:25:13.965 debug: Target(editor) ends with cost 1ms.\n01:00:00.000 error: late\n", reference);
    assert.equal(new Date(compile[0].time).getDate(), 8);
    assert.equal(new Date(compile[1].time).getDate(), 8);
    const encoded = "E:\\cocos\\data:text\\javascript," + encodeURIComponent("// auto\nthrow new Error(`Error: bad import x.ts`);");
    assert.match(decodeErrorModule("data:text/javascript," + encodeURIComponent("throw new Error(`Error: bad import x.ts`);")), /\[decoded\] Error: bad import x\.ts/);
    assert.ok(decodeErrorModule(encoded).length > 0);
});

test("compile messages drop the editor working directory prefix", () => {
    const { tidyCompileMessage } = require("../lib/tools");
    assert.equal(
        tidyCompileMessage("SyntaxError: E:\\work\\proj\\file:\\E:\\lab\\assets\\broken.ts: Unexpected token (2:23)"),
        "SyntaxError: E:\\lab\\assets\\broken.ts: Unexpected token (2:23)",
    );
});

test("paths convert to asset-db urls and reject paths outside assets", () => {
    const project = makeProject();
    assert.equal(toDbUrl(project, "db://assets/a/"), "db://assets/a");
    assert.equal(toDbUrl(project, "assets/scripts/x.ts"), "db://assets/scripts/x.ts");
    assert.equal(toDbUrl(project, path.join(project, "assets", "y")), "db://assets/y");
    assert.throws(() => toDbUrl(project, "../other"), /outside the project/);
    assert.throws(() => toDbUrl(project, "tools/x.js"), /not under assets/);
});

test("result serializer handles cycles, maps, errors and size limits", () => {
    const value = { a: 1, nested: { list: [1, 2, 3] }, m: new Map([["k", 1]]), e: new Error("x"), f() {} };
    value.self = value;
    const { value: out } = serializeResult(value);
    assert.equal(out.self, "[Circular]");
    assert.deepEqual(out.m.$map, [["k", 1]]);
    assert.equal(out.e.message, "x");
    assert.equal(out.f, "[Function f]");
    const big = serializeResult({ s: "x".repeat(2000) }, { maxBytes: 500, maxString: 5000 });
    assert.equal(big.truncated, true);
    assert.equal(big.value.$truncated, true);
});

test("daemon answers editor_offline immediately, then works through the bridge", async () => {
    const project = makeProject();
    const { daemon, front, call } = await startDaemon(project, {}, { COCOS_MCP_ALLOW_EXEC: "1" });
    try {
        const t0 = Date.now();
        const offline = await call("cocos_exec", { target: "editor-main", code: "return 1" });
        assert.equal(offline.ok, false);
        assert.equal(offline.error.code, "editor_offline");
        assert.ok(Date.now() - t0 < 1000);
        assert.equal(offline.error.status.editor, "offline");

        const invalid = await call("cocos_exec", { target: "editor-main" });
        assert.equal(invalid.error.code, "invalid_params");

        const fake = makeFakeEditor(project);
        const bridge = startBridge(project, fake);
        await until(() => daemon.link.online);

        const main = await call("cocos_exec", { target: "editor-main", code: "console.log('hi', {x: 1}); return { sum: 1 + 1, editor: typeof Editor };" });
        assert.equal(main.ok, true, JSON.stringify(main));
        assert.deepEqual(main.result.value, { sum: 2, editor: "object" });
        assert.equal(main.result.status, "succeeded");
        assert.equal(main.result.logs[0].message, 'hi {"x":1}');

        const scene = await call("cocos_exec", { target: "editor-scene", code: "return typeof require;" });
        assert.equal(scene.result.value, "function");

        const thrown = await call("cocos_exec", { target: "editor-main", code: "throw new TypeError('nope');" });
        assert.equal(thrown.error.code, "exec_failed");
        assert.match(thrown.error.message, /TypeError: nope/);

        const syntax = await call("cocos_exec", { target: "editor-main", code: "return (" });
        assert.equal(syntax.error.code, "exec_failed");

        const slow = await call("cocos_exec", { target: "editor-main", code: "await new Promise(r => setTimeout(r, 300)); return 'late';", waitMs: 20 });
        assert.equal(slow.result.status, "running");
        const waited = await call("cocos_job", { action: "wait", jobId: slow.result.jobId, waitMs: 5000 });
        assert.equal(waited.result.status, "succeeded");
        assert.equal(waited.result.result.value, "late");

        const timeout = await call("cocos_exec", { target: "editor-main", code: "await new Promise(r => setTimeout(r, 1000));", timeoutMs: 100 });
        assert.equal(timeout.error.code, "timeout");
        // 超时提示说明能做什么：调大 timeoutMs，以及代码可能还在 Creator 里跑
        assert.match(timeout.error.message, /timeoutMs was 100; pass a larger timeoutMs \(up to 600000\)/);
        assert.match(timeout.error.message, /may still be running/);

        // 每个工具都接受 waitMs，立即返回的工具传了也不报未知字段
        const status = await call("cocos_status", { waitMs: 5000 });
        assert.equal((await call("cocos_logs", { source: "daemon", limit: 1, waitMs: 5000 })).ok, true);
        assert.equal(status.result.editor.state, "online");
        assert.equal(status.result.editor.assetDbReady, true);
        assert.equal(status.result.editor.currentScene.url, "db://assets/main.scene");

        const inflight = await call("cocos_exec", { target: "editor-main", code: "await new Promise(r => setTimeout(r, 2000)); return 1;", waitMs: 20 });
        assert.equal(inflight.result.status, "running");
        bridge.stop();
        await until(() => !daemon.link.online);
        const dropped = await call("cocos_job", { action: "wait", jobId: inflight.result.jobId, waitMs: 3000 });
        assert.equal(dropped.result.status, "failed");
        assert.equal(dropped.result.error.code, "editor_reloading");
        const reloading = await call("cocos_exec", { target: "editor-main", code: "return 1" });
        assert.equal(reloading.error.code, "editor_reloading");
        assert.equal(reloading.error.retryable, true);
        assert.ok(reloading.error.retryAfterMs > 0);
    } finally {
        front.peer.close();
        daemon.stop("test");
    }
});

test("cocos_refresh waits for compilation and reports compile errors", async () => {
    const project = makeProject();
    const { daemon, front, call } = await startDaemon(project);
    const fake = makeFakeEditor(project, {
        async onRefresh(url, bridge, paths) {
            if (url === "db://assets/no-scripts") return;
            bridge.onAssetEvent("change", "u1", { importer: "typescript", url: "db://assets/a.ts", file: "a.ts" });
            setTimeout(() => {
                bridge.emit("programming:compile-start");
                fs.mkdirSync(path.dirname(paths.compileLog), { recursive: true });
                fs.appendFileSync(paths.compileLog, "10:00:00.000 debug: Build iteration starts.\n");
                const encoded = encodeURIComponent("throw new Error(`Error: cannot resolve ./missing from a.ts`);");
                fs.appendFileSync(paths.compileLog, `10:00:00.100 error: E:\\cocos\\data:text\\javascript,${encoded}\n`);
                setTimeout(() => bridge.emit("programming:compiled"), 200);
            }, 100);
        },
    });
    const bridge = startBridge(project, fake);
    try {
        await until(() => daemon.link.online);
        const result = await call("cocos_refresh", { paths: ["assets"] });
        assert.equal(result.ok, true, JSON.stringify(result));
        assert.deepEqual(result.result.refreshed, ["db://assets"]);
        assert.deepEqual(result.result.changedScripts, ["db://assets/a.ts"]);
        assert.equal(result.result.compile.ran, true);
        assert.equal(result.result.compile.ok, false);
        assert.match(result.result.compile.errors[0], /cannot resolve \.\/missing/);

        const quiet = await call("cocos_refresh", { paths: ["db://assets/no-scripts"], compileGraceMs: 100 });
        assert.equal(quiet.result.compile.ran, false);

        const logs = await call("cocos_logs", { source: "calls", limit: 5 });
        assert.ok(logs.result.entries.length >= 2);
        const compileLogs = await call("cocos_logs", { source: "compile", level: "error" });
        assert.equal(compileLogs.result.returned, 1);
    } finally {
        bridge.stop();
        front.peer.close();
        daemon.stop("test");
    }
});

test("mcp stdio front spawns the daemon, lists tools and calls through it", async () => {
    const project = makeProject();
    const env = { ...process.env, COCOS_MCP_GROUPS: "all", COCOS_MCP_EXCLUDE_GROUPS: "" };
    delete env.COCOS_MCP_ALLOW_EXEC;
    const child = childProcess.spawn(process.execPath, [path.join(TOOL_ROOT, "cli.js"), "mcp", "--project", project], { stdio: ["pipe", "pipe", "pipe"], env });
    const replies = new Map();
    let buffer = "";
    child.stdout.on("data", (chunk) => {
        buffer += chunk;
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
            const message = JSON.parse(buffer.slice(0, index));
            buffer = buffer.slice(index + 1);
            replies.set(message.id, message);
        }
    });
    const rpc = async (id, method, params) => {
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        await until(() => replies.has(id), 20000);
        return replies.get(id);
    };
    try {
        const init = await rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
        assert.equal(init.result.serverInfo.name, "cocos-mcp");
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        const list = await rpc(2, "tools/list", {});
        assert.deepEqual(list.result.tools.map((t) => t.name), ["cocos_status", "cocos_job", "cocos_refresh", "cocos_logs", "cocos_query", "cocos_edit", "cocos_asset", "cocos_capture", ...DOMAINS.map((domain) => domain.name)]);
        assert.equal(init.result.serverInfo.version, require("../../../package.json").version);
        assert.equal(DOMAINS[0].name, "cocos_editor");
        assert.ok(init.result.capabilities.resources, "resources capability");
        const resources = await rpc(5, "resources/list", {});
        assert.ok(resources.result.resources.some((item) => item.uri === "cocos://guide/cocos_editor"));
        const guide = await rpc(6, "resources/read", { uri: "cocos://guide/cocos_editor" });
        assert.match(guide.result.contents[0].text, /## selection_set/);
        const missing = await rpc(7, "resources/read", { uri: "cocos://guide/cocos_nothing" });
        assert.ok(missing.error, "unknown resource is an error");
        const info = await rpc(8, "tools/call", { name: "cocos_editor", arguments: { op: "project_info" } });
        assert.equal(JSON.parse(info.result.content[0].text).creatorVersion, "3.8.8");
        const status = await rpc(3, "tools/call", { name: "cocos_status", arguments: {} });
        assert.equal(status.result.isError, false);
        assert.equal(JSON.parse(status.result.content[0].text).editor.state, "offline");
        const offline = await rpc(4, "tools/call", { name: "cocos_refresh", arguments: {} });
        assert.equal(offline.result.isError, true);
        assert.equal(JSON.parse(offline.result.content[0].text).error.code, "editor_offline");
        assert.ok(readDaemonFile(project));
    } finally {
        child.stdin.end();
        const connection = await connectDaemon(project, { role: "front", client: "test" });
        if (connection) {
            await connection.peer.request("shutdown", { reason: "test", force: true }, 3000).catch(() => {});
            connection.peer.close();
        }
        await until(() => !readDaemonFile(project), 5000).catch(() => {});
        child.kill();
    }
});

test("waitMs above the maximum is lowered to it with a note instead of being rejected", async () => {
    const project = makeProject();
    const { daemon, front, call } = await startDaemon(project);
    try {
        const reply = await call("cocos_job", { action: "list", waitMs: 120000 });
        assert.equal(reply.ok, true, JSON.stringify(reply));
        assert.match(reply.result.waitMsNote, /waitMs 120000 is above the maximum 110000/);
        const plain = await call("cocos_job", { action: "list", waitMs: 110000 });
        assert.equal(plain.result.waitMsNote, undefined);
        assert.equal((await call("cocos_job", { action: "list", waitMs: -1 })).error.code, "invalid_params");
    } finally {
        front.peer.close();
        daemon.stop("test");
    }
});

test("the editor bridge keeps Creator alive when its stdout or stderr pipe is broken (EPIPE), and changes nothing else", () => {
    const { EventEmitter } = require("node:events");
    const { guardBrokenPipe } = require(path.join(PROJECT_ROOT, "extensions/cocos-client-mcp-bridge/dist/source-project-main"));
    const stream = new EventEmitter();
    const release = guardBrokenPipe(stream);
    assert.doesNotThrow(() => stream.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" })));
    // 其他错误：流上只有这一个监听时照旧抛出（下一轮），和没有监听时一样
    const thrown = [];
    const savedNextTick = process.nextTick;
    process.nextTick = (fn) => {
        try {
            fn();
        } catch (error) {
            thrown.push(error.code);
        }
    };
    try {
        stream.emit("error", Object.assign(new Error("boom"), { code: "EIO" }));
    } finally {
        process.nextTick = savedNextTick;
    }
    assert.deepEqual(thrown, ["EIO"]);
    release();
    assert.equal(stream.listenerCount("error"), 0);
});
