"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createCreatorProbe, creatorProbeHint } = require("../lib/creator-process");
const { createFakeSceneEditor } = require("./fake-scene-editor");
const { makeProject, startBridge, startDaemon, until } = require("./support");

const target = "db://assets/Panel.prefab";
const edit = { target, backend: "headless", ops: [{ op: "set", node: "Panel", props: { active: false } }] };

async function setup(t, creatorProbe, project = makeProject()) {
    const touch = path.join(project, "temp", "test-headless-write.json");
    const { daemon, front, call } = await startDaemon(project, {
        creatorProbe,
        headless: { hostFile: path.join(__dirname, "fake-headless-host.js"), env: { FAKE_HOST_TOUCH: touch } },
    });
    const writes = () => fs.existsSync(touch);
    let bridge;
    async function connect(override) {
        const fake = createFakeSceneEditor(project);
        const scene = fake.addScene("db://assets/main.scene", [fake.makeNode("Canvas")]);
        fake.addPrefab(target, fake.makeNode("Panel"));
        fake.open(scene);
        if (override) override(fake.Editor.Message);
        bridge = startBridge(project, fake.Editor);
        await until(() => daemon.link.online);
        return bridge;
    }
    t.after(() => {
        if (bridge) bridge.stop();
        front.peer.close();
        daemon.stop("test");
    });
    return { daemon, call, connect, project, writes };
}

test("the first headless write checks for a running unbridged Creator, while dry runs remain available", async (t) => {
    const { call, writes } = await setup(t, async () => true);
    const dry = await call("cocos_edit", { ...edit, dryRun: true });
    assert.equal(dry.result.saved, false);
    const blocked = await call("cocos_edit", edit);
    assert.equal(blocked.error.code, "conflict");
    assert.match(blocked.error.message, /Creator is running this project/);
    assert.equal(writes(), false);
});

test("a recently disconnected bridge blocks file edits from all scene and Prefab write paths", async (t) => {
    const { call, connect, daemon, writes } = await setup(t, async () => false);
    const bridge = await connect();
    bridge.stop();
    await until(() => daemon.link.state() === "reloading");
    const requests = [
        ["cocos_edit", edit],
        ["cocos_spine", { op: "set", params: { target, node: "Panel", loop: false } }],
        ["cocos_text", { op: "batch_set", params: { pattern: "db://assets/ui/**", where: { fontSize: 30 }, bold: true } }],
    ];
    for (const [name, params] of requests) {
        const response = await call(name, params);
        assert.equal(response.error.code, "editor_reloading", JSON.stringify(response));
    }
    assert.equal(writes(), false);
});

test("an offline project with a bridge refreshes cached process information before saving", async (t) => {
    const project = makeProject();
    const dir = path.join(project, "extensions/cocos-client-mcp-bridge");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), "{}");
    let running = false;
    const probe = createCreatorProbe({ projectDir: project, list: async () => running ? [`CocosCreator.exe --project ${project}`] : [] });
    assert.equal(await probe(), false);
    const { call, writes } = await setup(t, probe, project);
    running = true;
    assert.equal((await call("cocos_edit", edit)).error.code, "conflict");
    assert.equal(writes(), false);
    running = false;
    assert.equal((await call("cocos_edit", edit)).result.saved, true);
});

test("process inspection hints match the platform used by the daemon", () => {
    assert.match(creatorProbeHint("win32"), /PowerShell 7 \(pwsh\.exe\).*PATH.*reopen the MCP client/i);
    for (const platform of ["linux", "darwin"]) {
        assert.match(creatorProbeHint(platform), /\bps\b.*PATH.*reopen the MCP client/i);
    }
    assert.match(creatorProbeHint("freebsd"), /bridge.*editor backend/);
});

test("an unknown process state blocks a previously imported project and warns on a clean offline sample", async (t) => {
    const known = await setup(t, async () => null);
    fs.mkdirSync(path.join(known.project, "library"));
    const { error } = await known.call("cocos_edit", edit);
    assert.equal(error.code, "editor_busy");
    assert.equal(error.retryable, false);
    assert.equal("retryAfterMs" in error, false);
    assert.ok(error.message.includes(creatorProbeHint()));
    assert.doesNotMatch(error.message, /retry after Creator is ready/);
    assert.equal(known.writes(), false);
    const sample = await setup(t, async () => null);
    const response = await sample.call("cocos_edit", edit);
    assert.equal(response.result.saved, true);
    assert.match(response.result.editorWarning, /inspect Creator/);
});

test("only a live status check diagnoses a failed process query for an offline bridge", async (t) => {
    const { call, project } = await setup(t, async () => null);
    const directory = path.join(project, "extensions/cocos-client-mcp-bridge");
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), "{}");
    const cached = await call("cocos_status", { live: false });
    assert.equal(cached.result.editor.reason, undefined);
    const live = await call("cocos_status", { live: true });
    assert.equal(live.result.editor.state, "offline");
    assert.ok(live.result.editor.reason.includes(creatorProbeHint()));
});

test("a project becoming connected during the process check is rechecked against the editor", async (t) => {
    const session = await setup(t, async () => {
        await session.connect();
        return false;
    });
    const result = await session.call("cocos_edit", { ...edit, target: "db://assets/main.scene" });
    assert.equal(result.error.code, "conflict");
    assert.equal(session.writes(), false);
});

test("unverified editor state, unresolved assets and inactive tabs keep the file intact", async (t) => {
    const { call, connect, writes } = await setup(t, async () => false);
    let intercept;
    await connect((messages) => {
        const original = messages.request;
        messages.request = async (owner, method, ...args) => {
            if (intercept.method === method) return intercept.response();
            return original(owner, method, ...args);
        };
    });
    const unavailable = () => { throw new Error("Creator query unavailable"); };
    const cases = [
        { method: "query-asset-info", response: unavailable, code: "exec_failed" },
        { method: "query-asset-info", response: () => null, code: "not_found" },
        { method: "query-is-ready", response: () => false, code: "editor_busy" },
        { method: "query-current-scene", response: unavailable, code: "exec_failed" },
        { method: "query-current-scene", response: () => null, code: "editor_busy" },
        { method: "multi-scene-query", response: unavailable, code: "exec_failed" },
        { method: "multi-scene-query", response: () => undefined, code: "editor_busy" },
        { method: "multi-scene-query", response: () => [{ url: target, dirty: true }], code: "conflict" },
    ];
    for (intercept of cases) {
        const response = await call("cocos_edit", edit);
        assert.equal(response.error?.code, intercept.code, `${intercept.method} ${JSON.stringify(response)}`);
        if (intercept.code === "editor_busy") {
            assert.equal(response.error.retryable, true);
            assert.equal(response.error.retryAfterMs, 2000);
        }
        assert.equal(writes(), false);
    }
});
