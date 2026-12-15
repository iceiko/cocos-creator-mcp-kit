/* 领域工具框架（op 分发、help、分组、resource）和各领域工具的测试，编辑器用内存里的假 Creator。 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { makeProject, until, startBridge, startDaemon } = require("./support");
const { createFakeSceneEditor, fakeSpineCc, LAYERS } = require("./fake-scene-editor");
const { defineDomain, domainDefinition, domainGuide } = require("../lib/domain");
const { DOMAINS } = require("../lib/domains");
const { enabledGroups, listedDefinitions, listResources, readResource, allGroups } = require("../lib/surface");
const { closest } = require("../lib/schema");

const UI_2D = LAYERS[1].value;
const FAKE_HOST = path.join(__dirname, "fake-headless-host.js");

/** 守护进程 + 桥 + 假 Creator，打开一个 Canvas/Title、Canvas/Icon 的场景；headless 时无头后端用假宿主。 */
async function setup(options = {}) {
    const project = makeProject();
    fs.mkdirSync(path.join(project, "settings", "v2", "packages"), { recursive: true });
    fs.writeFileSync(
        path.join(project, "settings", "v2", "packages", "project.json"),
        JSON.stringify({ layer: [{ name: "BATTLE", value: 1 }], "sorting-layer": { layers: [{ id: 0, name: "default", value: 0 }] }, general: { designResolution: { width: 1080, height: 1920, fitWidth: true, fitHeight: true } } }),
    );
    const fake = createFakeSceneEditor(project);
    const canvas = fake.makeNode("Canvas", { layer: UI_2D });
    fake.addComponent(canvas, "cc.Canvas");
    const title = fake.makeNode("Title", { layer: UI_2D });
    fake.addComponent(title, "cc.Label");
    const icon = fake.makeNode("Icon", { layer: UI_2D });
    const badgeRoot = fake.makeNode("Badge");
    fake.addComponent(badgeRoot, "cc.Label");
    const prefab = fake.addPrefab("db://assets/Badge.prefab", badgeRoot);
    const badge = fake.makeNode("Badge", { layer: UI_2D, prefabAsset: prefab.uuid });
    badge.children.push(fake.makeNode("Inner", { prefabAsset: "nested-prefab" }));
    canvas.children.push(title, icon, badge);
    const scene = fake.addScene("db://assets/main.scene", [canvas]);
    const other = fake.addScene("db://assets/other.scene", [fake.makeNode("Root")]);
    fake.addScene("db://internal/default_file_content/scene/default.scene", [fake.makeNode("Main Camera")]);
    const frame = fake.addAsset("db://assets/icon.png/spriteFrame", "cc.SpriteFrame");
    fake.open(scene);
    globalThis.cce = fake.cce;
    const hostLog = path.join(project, "temp", "fake-host-edits.jsonl");
    const { daemon, front, call } = await startDaemon(project, options.headless ? { headless: { hostFile: FAKE_HOST, env: { FAKE_HOST_LOG: hostLog } } } : {});
    const bridge = startBridge(project, fake.Editor, options.bridge);
    await until(() => daemon.link.online);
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
        bridge.stop();
        front.peer.close();
        daemon.stop("test");
        if (options.headless) await daemon.headless.stop("test");
        delete globalThis.cce;
    };
    const hostEdits = () => (fs.existsSync(hostLog) ? fs.readFileSync(hostLog, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
    return { project, fake, scene, other, prefab, frame, ok, err, close, hostEdits };
}

test("defineDomain rejects malformed domains", () => {
    const run = async () => ({});
    assert.throws(() => defineDomain({ name: "editor", group: "g", description: "d", ops: {} }), /bad domain tool name/);
    assert.throws(() => defineDomain({ name: "cocos_x", group: "g", description: "d", ops: { help: { summary: "s", backend: "local", run } } }), /bad op name help/);
    assert.throws(() => defineDomain({ name: "cocos_x", group: "g", description: "d", ops: { a: { summary: "s", backend: "browser", run } } }), /backend/);
    assert.throws(() => defineDomain({ name: "cocos_x", group: "g", description: "d", ops: { a: { backend: "local", run } } }), /summary/);
    const ok = defineDomain({ name: "cocos_x", group: "g", description: "Things.", ops: { a_b: { summary: "Do a.", backend: "local", params: { type: "object", required: ["n"], properties: { n: { type: "integer" } } }, run } } });
    const definition = domainDefinition(ok, { type: "integer" });
    assert.deepEqual(definition.inputSchema.properties.op.enum, ["a_b", "help"]);
    assert.match(definition.description, /Ops: a_b\./);
    assert.match(domainGuide(ok), /- `n` \(integer; required\)/);
});

test("every registered domain is well formed and has a unique name", () => {
    const names = new Set();
    for (const domain of DOMAINS) {
        assert.ok(!names.has(domain.name), `duplicate ${domain.name}`);
        names.add(domain.name);
        defineDomain(domain);
    }
});

test("opacity preset honors the requested time range", () => {
    const { expandPreset } = require("../headless/clip-presets");
    const { ops } = expandPreset("reveal", { node: "Panel", at: 3, duration: 12 }, { sample: 60 });
    assert.deepEqual(ops[0].keys, [{ frame: 3, value: 0 }, { frame: 15, value: 255 }]);
});

test("long enums suggest the closest values", () => {
    const ops = ["create_clip", "save_clip", "create_key", "remove_key", "update_key", "move_keys", "clear_keys", "add_event", "delete_event"];
    assert.deepEqual(closest("create_keys", ops).slice(0, 1), ["create_key"]);
    assert.ok(closest("event", ops).includes("add_event"));
});

test("tool groups: core is always on, others follow COCOS_MCP_GROUPS and COCOS_MCP_EXCLUDE_GROUPS", () => {
    const groups = allGroups();
    assert.equal(groups[0], "core");
    assert.ok(groups.includes("editor"));
    assert.deepEqual(enabledGroups({}), groups);
    assert.deepEqual(enabledGroups({ COCOS_MCP_GROUPS: "core" }), ["core"]);
    assert.deepEqual(enabledGroups({ COCOS_MCP_GROUPS: "editor" }), ["core", "editor"]);
    assert.ok(!enabledGroups({ COCOS_MCP_EXCLUDE_GROUPS: "editor" }).includes("editor"));
    assert.ok(enabledGroups({ COCOS_MCP_EXCLUDE_GROUPS: "core" }).includes("core"), "core cannot be excluded");
    assert.throws(() => enabledGroups({ COCOS_MCP_GROUPS: "animtion" }), /unknown tool group "animtion"/);
    const coreOnly = listedDefinitions(["core"]).map((definition) => definition.name);
    assert.ok(coreOnly.includes("cocos_query") && !coreOnly.includes("cocos_editor"));
    assert.ok(listedDefinitions(groups).some((definition) => definition.name === "cocos_editor"));
});

test("resources: a guide per enabled domain and the knowledge files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cocos-mcp-knowledge-"));
    fs.mkdirSync(path.join(dir, "rules"));
    fs.writeFileSync(path.join(dir, "rules", "ui.md"), "# UI rules\n");
    fs.writeFileSync(path.join(dir, "README.md"), "not a resource");
    fs.writeFileSync(path.join(dir, "notes.txt"), "ignored");
    const list = listResources({ groups: ["core", "editor", "knowledge"], knowledgeDir: dir });
    assert.deepEqual(list.map((item) => item.uri), ["cocos://guide/cocos_editor", "cocos://guide/cocos_knowledge", "cocos://knowledge/rules/ui.md"]);
    assert.deepEqual(listResources({ groups: ["core"], knowledgeDir: dir }), []);
    assert.throws(() => readResource("cocos://knowledge/rules/ui.md", { groups: ["core"], knowledgeDir: dir }), /no knowledge file/);
    assert.throws(() => readResource("cocos://guide/cocos_editor", { groups: ["core"] }), /no guide/);
    assert.equal(readResource("cocos://knowledge/rules/ui.md", { groups: ["knowledge"], knowledgeDir: dir }).text, "# UI rules\n");
    assert.throws(() => readResource("cocos://knowledge/../secret.md", { knowledgeDir: dir }), /no knowledge file/);
    assert.match(readResource("cocos://guide/cocos_editor", { groups: ["editor"] }).text, /^# cocos_editor/);
});

test("local read-only ops skip the editor probe while component reflection and note writes still probe", async (t) => {
    const project = makeProject();
    const { daemon, front, call } = await startDaemon(project);
    t.after(() => {
        front.peer.close();
        daemon.stop("test");
    });
    const probe = t.mock.method(daemon.link, "ensureOnline");
    const engine = t.mock.method(daemon.headless, "request", async () => ({ value: { name: "cc.Sprite", properties: [] } }));
    const run = async (tool, op, params) => {
        const reply = await call(tool, { op, params });
        assert.equal(reply.ok, true, JSON.stringify(reply.error));
        return reply.result;
    };

    const note = await run("cocos_knowledge", "note_write", { name: "guide", title: "Guide", content: "Local fixture" });
    assert.equal(probe.mock.callCount(), 1);
    probe.mock.resetCalls();
    await run("cocos_editor", "project_info");
    await run("cocos_knowledge", "topics");
    await run("cocos_knowledge", "read", { topic: note.topic });
    await run("cocos_knowledge", "search", { query: "fixture" });
    await run("cocos_knowledge", "rules");
    await run("cocos_animation", "presets");
    assert.equal(probe.mock.callCount(), 0);
    assert.equal(engine.mock.callCount(), 0);

    const sprite = await run("cocos_knowledge", "component", { name: "Sprite" });
    assert.equal(probe.mock.callCount(), 1);
    assert.equal(sprite.via, "headless");
    assert.equal(engine.mock.callCount(), 1);
});

test("cocos_editor: help, project info, and node and asset selection", async () => {
    const env = await setup();
    try {
        const help = await env.ok("cocos_editor", { op: "help" });
        assert.deepEqual(help.ops.map((item) => item.op), ["project_info", "project_settings", "project_settings_set", "prefs", "prefs_set", "settings_open", "console_clear", "reload_window", "preview_info", "preview_open", "preview_stop_game_view", "preview_reload", "performance", "message_record", "message_log", "message_log_clear", "selection_get", "selection_set"]);
        const one = await env.ok("cocos_editor", { op: "help", params: { op: "selection_set" } });
        assert.deepEqual(one.ops[0].params.required, ["items"]);
        assert.match((await env.err("cocos_editor", { op: "help", params: { op: "nope" } })).message, /has no op nope/);

        const info = await env.ok("cocos_editor", { op: "project_info" });
        assert.deepEqual(info.designResolution, { width: 1080, height: 1920, fitWidth: true, fitHeight: true });
        assert.equal(info.creatorVersion, "3.8.8");
        assert.deepEqual(info.layers, [{ name: "BATTLE", value: 1 }]);

        assert.deepEqual((await env.ok("cocos_editor", { op: "selection_get" })).nodes, []);
        const set = await env.ok("cocos_editor", { op: "selection_set", params: { items: ["Canvas/Title", "Canvas/Icon"] } });
        assert.deepEqual(set.selected.map((item) => item.path), ["Canvas/Title", "Canvas/Icon"]);
        const got = await env.ok("cocos_editor", { op: "selection_get" });
        assert.deepEqual(got.nodes.map((item) => item.path), ["Canvas/Title", "Canvas/Icon"]);
        assert.equal(got.scene, "db://assets/main.scene");

        env.fake.selection.node.push("not-in-scene");
        assert.deepEqual((await env.ok("cocos_editor", { op: "selection_get" })).nodes.pop(), { uuid: "not-in-scene", outsideOpenScene: true });
        await env.ok("cocos_editor", { op: "selection_set", params: { items: [] } });
        assert.deepEqual(env.fake.selection.node, []);

        await env.ok("cocos_editor", { op: "selection_set", params: { type: "asset", items: ["db://assets/icon.png/spriteFrame"] } });
        const assets = await env.ok("cocos_editor", { op: "selection_get", params: { type: "asset" } });
        assert.deepEqual(assets.assets, [{ uuid: env.frame.uuid, url: "db://assets/icon.png/spriteFrame", type: "cc.SpriteFrame" }]);

        const bad = await env.err("cocos_editor", { op: "selection_set", params: { items: ["Canvas/Nope"] } });
        assert.equal(bad.code, "not_found");
        assert.match((await env.err("cocos_editor", { op: "selection_set", params: { items: ["x"], extra: 1 } })).message, /params\.extra: unknown field|arguments\.extra: unknown field/);
        assert.match((await env.err("cocos_editor", { op: "select" })).message, /must be one of/);
    } finally {
        env.close();
    }
});

test("cocos_scene: open, save, create, close and discard keep away from Creator's dialogs", async () => {
    const env = await setup();
    try {
        const calls = (message) => env.fake.calls.filter((call) => call.message === message);
        assert.equal((await env.ok("cocos_scene", { op: "open", params: { target: "db://assets/main.scene" } })).alreadyOpen, true);

        // 有未保存改动时不切换，除非明确丢弃
        await env.ok("cocos_scene", { op: "reset_node", params: { nodes: ["Canvas/Title"] } });
        assert.equal(env.fake.state.dirty, true);
        const blocked = await env.err("cocos_scene", { op: "open", params: { target: "db://assets/other.scene" } });
        assert.equal(blocked.code, "conflict");
        assert.match(blocked.message, /unsaved changes/);
        assert.equal(env.fake.hung, null);
        assert.equal((await env.ok("cocos_scene", { op: "save" })).saved, "db://assets/main.scene");
        assert.equal(env.fake.state.dirty, false);
        const opened = await env.ok("cocos_scene", { op: "open", params: { target: "db://assets/other.scene" } });
        assert.equal(opened.opened, "db://assets/other.scene");
        assert.equal(env.fake.state.uuid, env.other.uuid);

        const created = await env.ok("cocos_scene", { op: "create", params: { url: "db://assets/levels/new.scene", open: true } });
        assert.equal(created.created, "db://assets/levels/new.scene");
        assert.deepEqual(calls("copy-asset").pop().args, ["db://internal/default_file_content/scene/default.scene", "db://assets/levels/new.scene"]);
        assert.equal(env.fake.state.uuid, created.uuid);
        assert.equal((await env.err("cocos_scene", { op: "create", params: { url: "db://assets/levels/new.scene" } })).code, "conflict");
        assert.equal((await env.err("cocos_scene", { op: "create", params: { url: "db://assets/x.prefab" } })).code, "invalid_params");

        await env.ok("cocos_scene", { op: "open", params: { target: "db://assets/main.scene" } });
        assert.match((await env.err("cocos_scene", { op: "close" })).message, /always keeps a scene open/);
        // close 只退出 Prefab 编辑模式，有未保存改动时先拦下
        await env.ok("cocos_scene", { op: "open", params: { target: "db://assets/Badge.prefab" } });
        assert.equal(env.fake.state.mode, "prefab");
        await env.ok("cocos_scene", { op: "reset_node", params: { nodes: ["Badge"] } });
        assert.equal((await env.err("cocos_scene", { op: "close" })).code, "conflict");
        await env.ok("cocos_scene", { op: "discard" });
        assert.equal(env.fake.state.dirty, false);
        const closed = await env.ok("cocos_scene", { op: "close" });
        assert.equal(closed.closed, "db://assets/Badge.prefab");
        assert.equal(closed.nowOpen, "db://assets/main.scene");
        assert.equal(env.fake.state.mode, "general");
        assert.equal(env.fake.hung, null);
    } finally {
        env.close();
    }
});

test("cocos_scene: prefab links, resets, clipboard across scenes, undo recording, component method and lookups", async () => {
    const env = await setup();
    try {
        const last = (message) => env.fake.calls.filter((call) => call.message === message).pop();
        const badge = () => env.fake.state.roots[0].children.find((node) => node.name === "Badge");

        const applied = await env.ok("cocos_scene", { op: "prefab_apply", params: { node: "Canvas/Badge" } });
        assert.deepEqual(last("apply-prefab").args, [badge().uuid]);
        assert.equal(applied.prefab, "db://assets/Badge.prefab");
        assert.equal(applied.dirty, true);
        assert.equal((await env.err("cocos_scene", { op: "prefab_apply", params: { node: "Canvas/Badge/Inner" } })).code, "conflict");
        assert.match((await env.err("cocos_scene", { op: "prefab_revert", params: { node: "Canvas/Title" } })).message, /not part of a prefab instance/);
        const reverted = await env.ok("cocos_scene", { op: "prefab_revert", params: { node: "Canvas/Badge", save: true } });
        assert.deepEqual(last("restore-prefab").args, [badge().uuid, env.prefab.uuid]);
        assert.equal(reverted.saved, "db://assets/main.scene");
        const users = await env.ok("cocos_scene", { op: "nodes_using_asset", params: { asset: "db://assets/Badge.prefab" } });
        assert.deepEqual(users.nodes.map((node) => node.path), ["Canvas/Badge"]);
        const unlinked = await env.ok("cocos_scene", { op: "prefab_unlink", params: { node: "Canvas/Badge", removeNested: true, save: true } });
        assert.equal(unlinked.saved, "db://assets/main.scene");
        assert.equal(badge().prefabAsset, undefined);
        assert.equal(badge().children[0].prefabAsset, undefined);

        const title = env.fake.state.roots[0].children[0];
        title.position = { x: 5, y: 6, z: 0 };
        title.comps.find((comp) => comp.type === "cc.Label").props.string.value = "changed";
        await env.ok("cocos_scene", { op: "reset_property", params: { node: "Canvas/Title", prop: "position" } });
        assert.deepEqual(last("reset-property").args[0].path, "position");
        assert.deepEqual(title.position, { x: 0, y: 0, z: 0 });
        await env.ok("cocos_scene", { op: "reset_property", params: { node: "Canvas/Title", component: "cc.Label", prop: "string" } });
        assert.equal(last("reset-property").args[0].path, "__comps__.1.string");
        title.comps.find((comp) => comp.type === "cc.Label").props.fontSize.value = 99;
        const reset = await env.ok("cocos_scene", { op: "reset_component", params: { node: "Canvas/Title", component: "Label" } });
        assert.equal(reset.dirty, true);
        assert.equal(title.comps.find((comp) => comp.type === "cc.Label").props.fontSize.value, 40);
        await env.ok("cocos_scene", { op: "save" });

        // 复制后换场景粘贴
        await env.ok("cocos_scene", { op: "copy", params: { nodes: ["Canvas/Title", "Canvas/Icon"] } });
        await env.ok("cocos_scene", { op: "open", params: { target: "db://assets/other.scene" } });
        const pasted = await env.ok("cocos_scene", { op: "paste", params: { parent: "Root", save: true } });
        assert.deepEqual(pasted.pasted, ["Root/Title", "Root/Icon"]);
        assert.equal(pasted.from, "db://assets/main.scene");
        assert.deepEqual(env.fake.savedPaths(env.other), ["Root", "Root/Title", "Root/Icon"]);
        // 剪切后粘贴是移动，剪贴板随之清空
        await env.ok("cocos_scene", { op: "cut", params: { nodes: ["Root/Icon"] } });
        await env.ok("cocos_scene", { op: "paste", params: { parent: "Root/Title" } });
        await env.ok("cocos_scene", { op: "save" });
        assert.deepEqual(env.fake.savedPaths(env.other), ["Root", "Root/Title", "Root/Title/Icon"]);
        assert.equal((await env.err("cocos_scene", { op: "paste", params: { parent: "Root" } })).code, "conflict");
        // 剪切的节点只能在原场景里粘贴
        await env.ok("cocos_scene", { op: "cut", params: { nodes: ["Root/Title"] } });
        await env.ok("cocos_scene", { op: "open", params: { target: "db://assets/main.scene" } });
        assert.match((await env.err("cocos_scene", { op: "paste", params: { parent: "Canvas" } })).message, /can only be pasted there/);
        await env.ok("cocos_scene", { op: "open", params: { target: "db://assets/other.scene" } });

        const begun = await env.ok("cocos_scene", { op: "undo_begin", params: { nodes: ["Root/Title"] } });
        assert.match(begun.recordingId, /^rec-/);
        await env.ok("cocos_scene", { op: "undo_end", params: { recordingId: begun.recordingId } });
        assert.deepEqual(last("end-recording").args, [begun.recordingId]);
        assert.equal((await env.err("cocos_scene", { op: "undo_end", params: { recordingId: begun.recordingId } })).code, "conflict");
        const again = await env.ok("cocos_scene", { op: "undo_begin", params: { nodes: ["Root/Title"] } });
        assert.equal((await env.ok("cocos_scene", { op: "undo_cancel", params: { recordingId: again.recordingId } })).scene, "db://assets/other.scene");

        const method = await env.ok("cocos_scene", { op: "call_method", params: { node: "Root/Title", component: "cc.Label", method: "updateRenderData", args: [true] } });
        assert.equal(method.result.called, "updateRenderData");
        assert.deepEqual(method.result.args, [true]);

        const comps = await env.ok("cocos_scene", { op: "list_components", params: { contains: "label" } });
        assert.deepEqual(comps.components, [{ name: "cc.Label", cid: "cc.Label", path: "2D/Label" }]);
        assert.equal((await env.ok("cocos_scene", { op: "list_components", params: { limit: 2 } })).nextOffset, 2);
        assert.deepEqual((await env.ok("cocos_scene", { op: "list_classes", params: { extends: "cc.Component" } })).classes, ["cc.Label", "cc.Sprite"]);
        assert.deepEqual((await env.ok("cocos_scene", { op: "bounds" })).bounds, { x: -540, y: -960, width: 1080, height: 1920 });
    } finally {
        env.close();
    }
});

test("cocos_view: settings, focus, alignment and reference images", async () => {
    const env = await setup();
    try {
        const fs = require("node:fs");
        const path = require("node:path");
        const got = await env.ok("cocos_view", { op: "get" });
        assert.deepEqual(got.settings, { tool: "position", pivot: "pivot", coordinate: "local", is2D: false, grid: true, icon3d: false, iconSize: 2, viewMode: "select" });
        assert.equal(got.reference, null);

        const changed = await env.ok("cocos_view", { op: "set", params: { tool: "rect", is2D: true, grid: false, iconSize: 3 } });
        assert.equal(changed.settings.tool, "rect");
        assert.equal(env.fake.view.is2D, true);
        // Creator 静默忽略不认识的名字，所以在参数里就拦下
        assert.equal((await env.err("cocos_view", { op: "set", params: { tool: "move" } })).code, "invalid_params");
        assert.equal((await env.err("cocos_view", { op: "set" })).code, "invalid_params");
        assert.equal((await env.ok("cocos_view", { op: "reset" })).settings.tool, "position");
        assert.equal(env.fake.view.grid, true);

        await env.ok("cocos_view", { op: "focus", params: { nodes: ["Canvas/Title"] } });
        assert.deepEqual(env.fake.view.focused, [env.fake.state.roots[0].children[0].uuid]);

        // 对齐只临时改选择，之后恢复用户原来的选择
        env.fake.Editor.Selection.select("node", [env.fake.state.roots[0].children[1].uuid]);
        const aligned = await env.ok("cocos_view", { op: "align_nodes_to_view", params: { nodes: ["Canvas/Title"], save: true } });
        assert.equal(aligned.saved, "db://assets/main.scene");
        assert.deepEqual(env.fake.savedNode(env.scene, "Canvas/Title").position, { x: 100, y: 200, z: 300 });
        assert.deepEqual(env.fake.selection.node, [env.fake.state.roots[0].children[1].uuid]);
        await env.ok("cocos_view", { op: "align_view_to_node", params: { node: "Canvas/Icon" } });
        assert.deepEqual(env.fake.view.alignedTo, [env.fake.state.roots[0].children[1].uuid]);

        // 参考图：相对工程的路径转成绝对路径；文件不存在就不加
        fs.mkdirSync(path.join(env.project, "refs"), { recursive: true });
        fs.writeFileSync(path.join(env.project, "refs", "a.png"), "");
        fs.writeFileSync(path.join(env.project, "refs", "b.png"), "");
        const a = path.join(env.project, "refs", "a.png").split(path.sep).join("/");
        const b = path.join(env.project, "refs", "b.png").split(path.sep).join("/");
        assert.equal((await env.err("cocos_view", { op: "ref_add", params: { paths: ["refs/none.png"] } })).code, "not_found");
        assert.equal((await env.err("cocos_view", { op: "ref_set", params: { x: 1 } })).code, "conflict");
        const added = await env.ok("cocos_view", { op: "ref_add", params: { paths: ["refs/a.png", b] } });
        assert.deepEqual(added.images.map((item) => item.path), [a, b]);
        assert.equal(added.current.path, a);
        assert.equal((await env.ok("cocos_view", { op: "ref_switch", params: { path: "refs/b.png" } })).current.path, b);
        assert.equal((await env.err("cocos_view", { op: "ref_switch", params: { path: "refs/c.png" } })).code, "not_found");
        const set = await env.ok("cocos_view", { op: "ref_set", params: { x: 12, y: -7, sx: 2, opacity: 40 } });
        assert.deepEqual([set.current.x, set.current.y, set.current.sx, set.current.sy, set.current.opacity], [12, -7, 2, 1, 40]);
        assert.equal((await env.err("cocos_view", { op: "ref_set", params: { opacity: 0.4, sx: 0 } })).code, "invalid_params");
        assert.equal((await env.ok("cocos_view", { op: "get" })).reference.path, b);
        const removed = await env.ok("cocos_view", { op: "ref_remove" });
        assert.deepEqual(removed.removed, [b]);
        assert.equal(removed.current.path, a);
        await env.ok("cocos_view", { op: "ref_refresh" });
        const cleared = await env.ok("cocos_view", { op: "ref_clear" });
        assert.deepEqual(cleared.removed, [a]);
        assert.deepEqual(cleared.images, []);
    } finally {
        env.close();
    }
});

test("cocos_animation: clips on a node, edit mode and preview, and clip files through the headless backend", async () => {
    const env = await setup({ headless: true });
    try {
        const last = (message) => env.fake.calls.filter((call) => call.message === message).pop();
        const title = env.fake.state.roots[0].children[0];
        env.fake.addComponent(title, "cc.Animation");
        const fx = env.fake.addAsset("db://assets/anim/fx.anim", "cc.AnimationClip");
        const idle = env.fake.addAsset("db://assets/anim/idle.anim", "cc.AnimationClip");
        const comp = title.comps.find((item) => item.type === "cc.Animation");
        comp.props.clips.value = [{ uuid: fx.uuid }, { uuid: idle.uuid }];
        comp.props.defaultClip.value = { uuid: idle.uuid };

        const presets = (await env.ok("cocos_animation", { op: "presets" })).presets;
        assert.ok(presets.some((item) => item.name === "reveal" && item.category === "opacity" && item.params.duration));
        const clips = await env.ok("cocos_animation", { op: "clips_of_node", params: { node: "Canvas/Title" } });
        assert.deepEqual(clips.clips.map((item) => item.url), ["db://assets/anim/fx.anim", "db://assets/anim/idle.anim"]);
        assert.equal(clips.defaultClip.url, "db://assets/anim/idle.anim");
        const props = await env.ok("cocos_animation", { op: "animatable_props", params: { node: "Canvas/Title", contains: "label.color" } });
        assert.deepEqual(props.props, [{ key: "cc.Label.color", component: "cc.Label", property: "color", type: "cc.Color" }]);

        // 编辑模式：没进入时预览报冲突；没有 Animation 组件的节点进不去；进入时打开动画面板、选中动画根
        assert.equal((await env.ok("cocos_animation", { op: "edit_state" })).editing, false);
        assert.equal((await env.err("cocos_animation", { op: "preview", params: { action: "play" } })).code, "conflict");
        assert.match((await env.err("cocos_animation", { op: "edit_enter", params: { node: "Canvas/Icon" } })).message, /refused to enter/);
        env.fake.Editor.Selection.select("node", [env.fake.state.roots[0].children[1].uuid]);
        const entered = await env.ok("cocos_animation", { op: "edit_enter", params: { node: "Canvas/Title", clip: "db://assets/anim/fx.anim" } });
        assert.deepEqual([entered.editing, entered.root, entered.clip, entered.state], [true, "Canvas/Title", "db://assets/anim/fx.anim", 0]);
        assert.equal(env.fake.animation.panelOpen, true);
        assert.deepEqual(env.fake.selection.node, [title.uuid]);
        assert.equal((await env.ok("cocos_animation", { op: "preview", params: { action: "play" } })).state, 1);
        assert.equal((await env.ok("cocos_animation", { op: "preview", params: { action: "pause" } })).state, 2);
        // 帧号按片段的帧率换成秒
        const moved = await env.ok("cocos_animation", { op: "preview_frame", params: { frame: 15 } });
        assert.equal(moved.time, 0.5);
        assert.equal(env.fake.animation.time, 0.5);

        // 正在编辑模式里的片段不从外面改；别的片段照常改，存盘后通知 Creator 重新导入
        const blocked = await env.err("cocos_animation", { op: "clip_edit", params: { clip: "db://assets/anim/fx.anim", ops: [{ op: "set_clip", speed: 2 }] } });
        assert.equal(blocked.code, "conflict");
        assert.match(blocked.message, /edit_exit/);
        assert.equal((await env.ok("cocos_animation", { op: "clip_edit", params: { clip: "db://assets/anim/fx.anim", dryRun: true, ops: [{ op: "set_clip", speed: 2 }] } })).saved, false);
        const edited = await env.ok("cocos_animation", { op: "clip_edit", params: { clip: "db://assets/anim/idle.anim", ops: [{ op: "set_clip", speed: 2 }] } });
        assert.equal(edited.editorRefreshed, true);
        assert.deepEqual(last("refresh-asset").args, ["db://assets/anim/idle.anim"]);

        // 编辑模式里在动画面板手工改的，用 edit_save 让 Creator 存
        assert.equal((await env.ok("cocos_animation", { op: "edit_save" })).saved, "db://assets/anim/fx.anim");
        assert.equal(env.fake.animation.saves, 1);
        await env.ok("cocos_animation", { op: "preview", params: { action: "stop" } });
        const exited = await env.ok("cocos_animation", { op: "edit_exit" });
        assert.equal(exited.editing, false);
        assert.match((await env.ok("cocos_animation", { op: "edit_exit" })).note, /was not in animation edit mode/);
        assert.equal((await env.err("cocos_animation", { op: "edit_save" })).code, "conflict");
        assert.deepEqual((await env.ok("cocos_animation", { op: "clip_edit", params: { clip: "db://assets/anim/fx.anim", ops: [{ op: "set_clip", speed: 2 }] } })).applied, [{ op: "set_clip" }]);
        // 选择一变，Creator 就退出编辑模式
        await env.ok("cocos_animation", { op: "edit_enter", params: { node: "Canvas/Title" } });
        assert.equal(env.fake.animation.clip, idle.uuid, "without clip it edits the default clip");
        await env.ok("cocos_editor", { op: "selection_set", params: { items: ["Canvas/Icon"] } });
        assert.equal((await env.ok("cocos_animation", { op: "edit_state" })).editing, false);

        // 新建片段：Creator 在线时经 asset-db 建，内容是无头后端生成的文本
        const created = await env.ok("cocos_animation", { op: "clip_create", params: { url: "db://assets/anim/pop.anim", sample: 30, ops: [{ op: "apply_preset", preset: "reveal" }] } });
        assert.equal(created.imported, true);
        assert.equal(last("create-asset").args[0], "db://assets/anim/pop.anim");
        assert.equal(JSON.parse(last("create-asset").args[1])[0]._name, "pop");
        assert.equal((await env.err("cocos_animation", { op: "clip_create", params: { url: "db://assets/anim/pop.anim" } })).code, "conflict");
        assert.equal((await env.err("cocos_animation", { op: "clip_create", params: { url: "db://assets/anim/pop.prefab" } })).code, "invalid_params");
        assert.equal((await env.err("cocos_animation", { op: "clip_edit", params: { clip: "db://assets/anim/fx.anim", ops: [{ op: "set_keys", nope: 1 }] } })).code, "invalid_params");
    } finally {
        await env.close();
    }
});

test("Spine JSON is read without the engine, 3.x and 4.x skins alike", () => {
    const { parseSkeletonJson } = require("../lib/domains/spine");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cocos-mcp-spine-"));
    const bones = [{ name: "root" }, { name: "body", parent: "root" }, { name: "hand", parent: "body" }];
    fs.writeFileSync(path.join(dir, "v4.json"), JSON.stringify({ skeleton: { spine: "4.2.22" }, bones, slots: [{}], skins: [{ name: "default" }, { name: "red" }], animations: { idle: {}, run: {} }, events: { hit: {} } }));
    fs.writeFileSync(path.join(dir, "v3.json"), JSON.stringify({ skeleton: { spine: "3.8.99" }, bones, skins: { default: {} }, animations: { idle: {} } }));
    const v4 = parseSkeletonJson(path.join(dir, "v4.json"), true);
    assert.deepEqual([v4.version, v4.skins, v4.animations.map((item) => item.name), v4.events, v4.bones, v4.slots], ["4.2.22", ["default", "red"], ["idle", "run"], ["hit"], 3, 1]);
    assert.deepEqual(v4.bonePaths, ["root", "root/body", "root/body/hand"]);
    assert.deepEqual(parseSkeletonJson(path.join(dir, "v3.json"), false).skins, ["default"]);
    fs.writeFileSync(path.join(dir, "other.json"), "{}");
    assert.throws(() => parseSkeletonJson(path.join(dir, "other.json"), false), /not Spine skeleton JSON/);
});

test("cocos_spine: skeleton info, settings checked against the data, sockets, and files through the headless backend", async () => {
    const env = await setup({ headless: true });
    try {
        const last = (message) => env.fake.calls.filter((call) => call.message === message).pop();
        const canvas = env.fake.state.roots[0];
        const hero = env.fake.makeNode("Hero", { layer: UI_2D });
        env.fake.addComponent(hero, "sp.Skeleton");
        hero.children.push(env.fake.makeNode("Hat", { layer: UI_2D }));
        canvas.children.push(hero);
        const data = env.fake.addAsset("db://assets/spine/hero.json", "sp.SkeletonData");
        const skeleton = hero.comps.find((comp) => comp.type === "sp.Skeleton");
        skeleton.props.skeletonData.value = { uuid: data.uuid };
        globalThis.cc = fakeSpineCc(env.fake);

        const info = await env.ok("cocos_spine", { op: "info", params: { node: "Canvas/Hero", bones: true } });
        assert.equal(info.settings.skeletonData, "db://assets/spine/hero.json");
        assert.deepEqual([info.settings.skin, info.settings.animation, info.settings.cacheMode], ["default", "", "UNSET"]);
        assert.deepEqual(info.animations, [{ name: "idle", duration: 1 }, { name: "run", duration: 0.5 }]);
        assert.deepEqual([info.version, info.skins, info.events, info.bones, info.slots], ["4.2.22", ["default", "red"], ["hit"], 2, 2]);
        assert.deepEqual(info.bonePaths, ["root", "root/hand"]);
        assert.match((await env.err("cocos_spine", { op: "info", params: { node: "Canvas/Title" } })).message, /sp\.Skeleton not found/);

        // 名字对着骨骼数据核对；改动登记撤销、不自动保存
        assert.match((await env.err("cocos_spine", { op: "set", params: { node: "Canvas/Hero", animation: "jump" } })).message, /no animation "jump".*idle, run/);
        assert.match((await env.err("cocos_spine", { op: "set", params: { node: "Canvas/Hero", skin: "blue" } })).message, /no skin "blue"/);
        const set = await env.ok("cocos_spine", { op: "set", params: { node: "Canvas/Hero", animation: "run", skin: "red", loop: false, cacheMode: "REALTIME" } });
        assert.deepEqual([set.settings.animation, set.settings.skin, set.settings.loop, set.settings.cacheMode], ["run", "red", false, "REALTIME"]);
        assert.equal(set.dirty, true);
        assert.ok(last("end-recording"));
        // “不播动画”写空串，不经下拉框（经下拉框会存进 "<None>"）
        await env.ok("cocos_spine", { op: "set", params: { node: "Canvas/Hero", animation: null } });
        assert.equal(skeleton.props.defaultAnimation.value, "");
        assert.equal((await env.err("cocos_spine", { op: "set", params: { node: "Canvas/Hero" } })).code, "invalid_params");

        // 挂点：骨骼名可以只写最后一段；不是骨骼节点的子节点时提示
        const added = await env.ok("cocos_spine", { op: "socket_add", params: { node: "Canvas/Hero", bone: "hand", attach: "Canvas/Hero/Hat" } });
        assert.equal(added.bone, "root/hand");
        assert.deepEqual(added.sockets, [{ bone: "root/hand", target: "Canvas/Hero/Hat" }]);
        assert.equal(added.note, undefined);
        assert.equal((await env.ok("cocos_spine", { op: "socket_add", params: { node: "Canvas/Hero", bone: "root/hand", attach: "Canvas/Hero/Hat" } })).note, "already attached");
        assert.match((await env.err("cocos_spine", { op: "socket_add", params: { node: "Canvas/Hero", bone: "tail", attach: "Canvas/Hero/Hat" } })).message, /no bone tail; bones: root, root\/hand/);
        assert.match((await env.ok("cocos_spine", { op: "socket_add", params: { node: "Canvas/Hero", bone: "root", attach: "Canvas/Icon" } })).note, /not a child/);
        const removed = await env.ok("cocos_spine", { op: "socket_remove", params: { node: "Canvas/Hero", attach: "Canvas/Icon", save: true } });
        assert.deepEqual(removed.removed, [{ bone: "root", target: "Canvas/Icon" }]);
        assert.deepEqual(removed.sockets, [{ bone: "root/hand", target: "Canvas/Hero/Hat" }]);
        assert.equal(removed.saved, "db://assets/main.scene");
        assert.equal((await env.err("cocos_spine", { op: "socket_remove", params: { node: "Canvas/Hero", bone: "root" } })).code, "not_found");
        assert.equal((await env.err("cocos_spine", { op: "socket_remove", params: { node: "Canvas/Hero" } })).code, "invalid_params");

        const dataInfo = await env.ok("cocos_spine", { op: "data_info", params: { data: "db://assets/spine/hero.json", bones: true } });
        assert.deepEqual([dataInfo.uuid, dataInfo.skins, dataInfo.bonePaths], [data.uuid, ["default", "red"], ["root", "root/hand"]]);
        assert.equal((await env.err("cocos_spine", { op: "data_info", params: { data: "db://assets/main.scene" } })).code, "invalid_params");

        // 改文件走无头后端：名字对着 .json 核对，写完通知 Creator 重新导入
        fs.mkdirSync(path.join(env.project, "assets", "spine"), { recursive: true });
        fs.writeFileSync(path.join(env.project, "assets", "spine", "hero.json"), JSON.stringify({ skeleton: { spine: "4.2.22" }, bones: [{ name: "root" }], skins: [{ name: "default" }], animations: { idle: {} } }));
        env.fake.addPrefab("db://assets/Hero.prefab", env.fake.makeNode("Hero"));
        const file = { target: "db://assets/Hero.prefab", node: "Hero", data: "db://assets/spine/hero.json" };
        assert.match((await env.err("cocos_spine", { op: "set", params: Object.assign({ animation: "run" }, file) })).message, /no animation "run"/);
        const written = await env.ok("cocos_spine", { op: "set", params: Object.assign({ animation: "idle", timeScale: 2 }, file) });
        assert.deepEqual(written.changed, ["timeScale", "skeletonData", "defaultAnimation"]);
        assert.equal(written.saved, true);
        assert.deepEqual(last("refresh-asset").args, ["db://assets/Hero.prefab"]);
        assert.equal((await env.err("cocos_spine", { op: "set", params: Object.assign({ loop: true, save: true }, file) })).code, "invalid_params");
    } finally {
        delete globalThis.cc;
        await env.close();
    }
});

test("cocos_text: find, read and change text components in the open scene and across files", async () => {
    const env = await setup({ headless: true });
    try {
        const title = env.fake.state.roots[0].children[0];
        const label = () => title.comps.find((comp) => comp.type === "cc.Label").props;
        const font = env.fake.addAsset("db://assets/fonts/Mono.ttf", "cc.TTFFont", { extends: ["cc.Font", "cc.Asset"] });
        env.fake.addComponent(env.fake.state.roots[0].children[2], "cc.Label");

        // 打开的场景
        const found = await env.ok("cocos_text", { op: "find" });
        assert.deepEqual(found.matches.map((row) => row.path), ["Canvas/Title", "Canvas/Badge"]);
        assert.deepEqual(found.matches[0], { path: "Canvas/Title", type: "cc.Label", text: "label", useSystemFont: true, fontFamily: "Arial", fontSize: 40 });
        assert.deepEqual((await env.ok("cocos_text", { op: "find", params: { contains: "LAB", fontSize: 40, components: ["Label"] } })).matches.length, 2);

        const set = await env.ok("cocos_text", { op: "set", params: { nodes: ["Canvas/Title"], text: "Hello", font: "db://assets/fonts/Mono.ttf", fontSize: 32, bold: true, overflow: "SHRINK", color: "#ffcc00", outline: { width: 3 }, maxWidth: 100 } });
        // 换字体时先关系统字体；只给描边宽度时也打开描边；Label 没有 maxWidth，跳过并说明
        assert.deepEqual(set.changed[0].props, ["useSystemFont", "string", "font", "fontSize", "overflow", "isBold", "color", "outlineWidth", "enableOutline"]);
        assert.deepEqual(set.skipped, [{ path: "Canvas/Title", type: "cc.Label", settings: ["maxWidth"] }]);
        assert.equal(set.dirty, true);
        assert.deepEqual([label().string.value, label().font.value.uuid, label().useSystemFont.value, label().overflow.value, label().color.value.g, label().enableOutline.value], ["Hello", font.uuid, false, 2, 204, true]);
        const info = await env.ok("cocos_text", { op: "info", params: { node: "Canvas/Title" } });
        assert.equal(info.components[0].props.font.url, "db://assets/fonts/Mono.ttf");
        assert.equal((await env.ok("cocos_text", { op: "find", params: { font: "db://assets/fonts/Mono.ttf" } })).matches[0].font, "db://assets/fonts/Mono.ttf");
        assert.equal((await env.err("cocos_text", { op: "info", params: { node: "Canvas/Icon" } })).code, "not_found");
        assert.equal((await env.err("cocos_text", { op: "set", params: { nodes: ["Canvas/Icon"], text: "x" } })).code, "not_found");
        assert.equal((await env.err("cocos_text", { op: "set", params: { nodes: ["Canvas/Title"] } })).code, "invalid_params");

        // 批量：筛选放在 where 里；不给筛选不让改全部
        assert.equal((await env.err("cocos_text", { op: "batch_set", params: { fontSize: 10 } })).code, "invalid_params");
        const preview = await env.ok("cocos_text", { op: "batch_set", params: { where: { font: "system" }, fontSize: 18, dryRun: true } });
        assert.deepEqual(preview.wouldChange.map((row) => row.path), ["Canvas/Badge"]);
        const batch = await env.ok("cocos_text", { op: "batch_set", params: { where: { font: "system" }, fontSize: 18, save: true } });
        assert.equal(batch.matched, 1);
        assert.equal(batch.saved, "db://assets/main.scene");
        assert.equal(env.fake.savedNode(env.scene, "Canvas/Badge").comps.find((comp) => comp.type === "cc.Label").props.fontSize.value, 18);
        assert.equal(label().fontSize.value, 32);

        // 文件：按文件分组改，每类组件只设它有的属性；Creator 里开着的文件不改
        for (const name of ["A", "B", "Text"]) env.fake.addPrefab(`db://assets/ui/${name}.prefab`, env.fake.makeNode(name));
        const files = await env.ok("cocos_text", { op: "find", params: { pattern: "db://assets/ui/**", contains: "start" } });
        assert.deepEqual(files.matches.map((row) => `${row.url}#${row.path}`), ["db://assets/ui/A.prefab#A/Title", "db://assets/ui/B.prefab#B/Name"]);
        assert.equal(files.matches[0].font, "db://assets/fonts/A.ttf");
        const dry = await env.ok("cocos_text", { op: "batch_set", params: { pattern: "db://assets/ui/**", where: { fontSize: 30 }, bold: true, dryRun: true } });
        assert.equal(dry.matched, 2);
        assert.deepEqual(env.hostEdits(), []);
        const written = await env.ok("cocos_text", { op: "batch_set", params: { pattern: "db://assets/ui/**", components: ["Label", "RichText"], where: { font: "system" }, text: "Go", bold: true } });
        assert.deepEqual(written.files.map((item) => [item.url, item.components]), [["db://assets/ui/A.prefab", 1], ["db://assets/ui/B.prefab", 1]]);
        assert.deepEqual(written.skipped, [{ url: "db://assets/ui/A.prefab", path: "A/Tip", type: "cc.RichText", settings: ["bold"] }]);
        assert.deepEqual(env.hostEdits().map((edit) => edit.ops), [
            [{ op: "set", node: "A/Tip", component: "cc.RichText", props: { string: "Go" } }],
            [{ op: "set", node: "B/Name", component: "cc.Label", props: { string: "Go", isBold: true } }],
        ]);
        await env.ok("cocos_scene", { op: "open", params: { target: "db://assets/ui/B.prefab" } });
        const blocked = await env.err("cocos_text", { op: "batch_set", params: { pattern: "db://assets/ui/**", where: { contains: "start" }, italic: true } });
        assert.equal(blocked.code, "conflict");
        assert.match(blocked.message, /Nothing was written/);
        assert.equal(env.hostEdits().length, 2);

        const one = await env.ok("cocos_text", { op: "set", params: { target: "db://assets/ui/Text.prefab", nodes: ["Root/Label"], underline: true } });
        assert.deepEqual(one.files, [{ url: "db://assets/ui/Text.prefab", components: 1, changed: true, saved: true }]);
        assert.equal((await env.err("cocos_text", { op: "set", params: { target: "db://assets/ui/Text.prefab", nodes: ["Empty"], underline: true } })).code, "not_found");
        assert.equal((await env.ok("cocos_text", { op: "info", params: { target: "db://assets/ui/Text.prefab", node: "Root/Label" } })).components[0].props.isBold, false);
    } finally {
        await env.close();
    }
});

test("cocos_ui: controls from built-in templates, widget presets, click events and scripts", async () => {
    const env = await setup();
    try {
        const canvas = env.fake.state.roots[0];
        const children = () => canvas.children.map((node) => node.name);
        // Creator 内置模板：Button 带一个 Label 子节点
        const buttonRoot = env.fake.makeNode("Button", { layer: UI_2D });
        env.fake.addComponent(buttonRoot, "cc.Sprite");
        env.fake.addComponent(buttonRoot, "cc.Button");
        const buttonLabel = env.fake.makeNode("Label", { layer: UI_2D });
        env.fake.addComponent(buttonLabel, "cc.Label");
        buttonRoot.children.push(buttonLabel);
        env.fake.addPrefab("db://internal/default_prefab/ui/Button.prefab", buttonRoot);
        const labelRoot = env.fake.makeNode("Label", { layer: UI_2D });
        env.fake.addComponent(labelRoot, "cc.Label");
        env.fake.addPrefab("db://internal/default_prefab/ui/Label.prefab", labelRoot);
        const spriteRoot = env.fake.makeNode("Sprite", { layer: UI_2D });
        env.fake.addComponent(spriteRoot, "cc.Sprite");
        env.fake.addPrefab("db://internal/default_prefab/ui/Sprite.prefab", spriteRoot);
        env.fake.addAsset("db://assets/icon.png", "cc.ImageAsset");
        env.fake.addComponent(canvas.children[1], "LabComponent");
        globalThis.cc = fakeSpineCc(env.fake, { methods: { LabComponent: ["onStart"] } });

        const templates = await env.ok("cocos_ui", { op: "templates" });
        assert.equal(templates.templates.PageView, "db://internal/default_prefab/ui/pageView.prefab");
        assert.ok(templates.widgetPresets.includes("full"));

        const made = await env.ok("cocos_ui", {
            op: "create",
            params: { parent: "Canvas", type: "Button", name: "Start", text: "Go", fontSize: 30, size: [200, 60], position: { x: 0, y: -100 }, image: "db://assets/icon.png", widget: { preset: "bottom", margins: { bottom: 80 } }, clickEvent: { target: "Canvas/Icon", component: "LabComponent", handler: "onStart", data: "x" } },
        });
        assert.equal(made.node, "Canvas/Start");
        assert.equal(made.dirty, true);
        const start = canvas.children.find((node) => node.name === "Start");
        assert.equal(start.prefabAsset, undefined, "created unlinked, like Creator's menu");
        const comp = (node, type) => node.comps.find((item) => item.type === type).props;
        assert.equal(comp(start.children[0], "cc.Label").string.value, "Go");
        assert.equal(comp(start.children[0], "cc.Label").fontSize.value, 30);
        assert.deepEqual(comp(start, "cc.UITransform").contentSize.value, { width: 200, height: 60 });
        assert.deepEqual(start.position, { x: 0, y: -100, z: 0 });
        assert.equal(comp(start, "cc.Sprite").spriteFrame.value.uuid, env.frame.uuid, "an image means its sprite frame");
        assert.deepEqual([comp(start, "cc.Widget").isAlignBottom.value, comp(start, "cc.Widget").bottom.value, comp(start, "cc.Widget").isAlignHorizontalCenter.value, comp(start, "cc.Widget").isAlignTop.value], [true, 80, true, false]);
        const event = comp(start, "cc.Button").clickEvents.value[0].value;
        assert.deepEqual([event.component.value, event._componentId.value, event.handler.value, event.customEventData.value], ["LabComponent", "LabComponent", "onStart", "x"]);

        // 参数先核对，失败时一个节点都不建
        const before = children();
        assert.match((await env.err("cocos_ui", { op: "create_many", params: { parent: "Canvas", items: [{ type: "Label", name: "A" }, { type: "Button", name: "B", clickEvent: { target: "Canvas/Icon", component: "LabComponent", handler: "nope" } }] } })).message, /items\[1\] \(Button\): .*has no method nope/);
        assert.match((await env.err("cocos_ui", { op: "create", params: { parent: "Canvas", type: "Sprite", text: "x" } })).message, /Sprite has no text/);
        assert.match((await env.err("cocos_ui", { op: "create", params: { parent: "Canvas", type: "Label", image: "db://assets/icon.png" } })).message, /image applies to Sprite and Button/);
        assert.match((await env.err("cocos_ui", { op: "create", params: { parent: "Canvas", type: "Label", widget: "middle" } })).message, /unknown widget preset middle/);
        assert.deepEqual(children(), before);
        // 不在 Canvas 下不建（Creator 会另套一个 Canvas）
        env.fake.state.roots.push(env.fake.makeNode("Loose"));
        assert.equal((await env.err("cocos_ui", { op: "create", params: { parent: "Loose", type: "Label" } })).code, "conflict");

        const many = await env.ok("cocos_ui", { op: "create_many", params: { parent: "Canvas", items: [{ type: "Label", name: "Score", text: "0", color: "#ffcc00", widget: "top_right" }, { type: "Sprite", name: "Pic", image: "db://assets/icon.png/spriteFrame" }], save: true } });
        assert.deepEqual(many.created, ["Canvas/Score", "Canvas/Pic"]);
        assert.equal(many.saved, "db://assets/main.scene");
        assert.equal(comp(env.fake.savedNode(env.scene, "Canvas/Score"), "cc.Label").color.value.g, 204);

        const aligned = await env.ok("cocos_ui", { op: "widget", params: { nodes: ["Canvas/Title"], preset: "full", margins: { top: 10 }, alignMode: "ALWAYS" } });
        assert.deepEqual([aligned.widget.isAlignTop, aligned.widget.top, aligned.widget.isAlignRight, aligned.widget.isAlignVerticalCenter], [true, 10, true, false]);
        assert.equal(comp(canvas.children[0], "cc.Widget").alignMode.value, 2);
        assert.equal((await env.err("cocos_ui", { op: "widget", params: { nodes: ["Canvas/Title"] } })).code, "invalid_params");

        // 点击事件：追加、替换、清空
        const added = await env.ok("cocos_ui", { op: "click_event", params: { nodes: ["Canvas/Start"], target: "Canvas/Icon", component: "LabComponent", handler: "onStart" } });
        assert.equal(added.buttons[0].events, 2);
        assert.equal((await env.ok("cocos_ui", { op: "click_event", params: { nodes: ["Canvas/Start"], mode: "replace", target: "Canvas/Icon", component: "LabComponent", handler: "onStart" } })).buttons[0].events, 1);
        assert.equal((await env.ok("cocos_ui", { op: "click_event", params: { nodes: ["Canvas/Start"], mode: "clear" } })).buttons[0].events, 0);
        assert.equal((await env.err("cocos_ui", { op: "click_event", params: { nodes: ["Canvas/Title"], mode: "clear" } })).code, "not_found");
        assert.equal((await env.err("cocos_ui", { op: "click_event", params: { nodes: ["Canvas/Start"] } })).code, "invalid_params");

        const attached = await env.ok("cocos_ui", { op: "attach_script", params: { node: "Canvas/Title", script: "LabComponent", props: { speed: 3 } } });
        assert.equal(attached.component, "LabComponent");
        assert.equal(comp(canvas.children[0], "LabComponent").speed.value, 3);
        assert.match((await env.err("cocos_ui", { op: "attach_script", params: { node: "Canvas/Title", script: "NoSuchScript" } })).message, /did not add NoSuchScript/);
    } finally {
        delete globalThis.cc;
        await env.close();
    }
});

/** 场景进程里校验用的 cc：按名字和世界坐标描述的小节点树（单位缩放，锚点居中）。 */
function fakeLayoutCc(fake, shapes) {
    class Rect {
        constructor(x = 0, y = 0, width = 0, height = 0) {
            Object.assign(this, { x, y, width, height });
        }
        intersects(other) {
            return this.x < other.x + other.width && other.x < this.x + this.width && this.y < other.y + other.height && other.y < this.y + this.height;
        }
        containsRect(other) {
            return other.x >= this.x && other.y >= this.y && other.x + other.width <= this.x + this.width && other.y + other.height <= this.y + this.height;
        }
        static intersection(out, a, b) {
            const x = Math.max(a.x, b.x);
            const y = Math.max(a.y, b.y);
            return Object.assign(out, { x, y, width: Math.min(a.x + a.width, b.x + b.width) - x, height: Math.min(a.y + a.height, b.y + b.height) - y });
        }
    }
    const classes = Object.fromEntries(["cc.Canvas", "cc.UITransform", "cc.UIRenderer", "cc.Button", "cc.Label", "cc.Sprite"].map((name) => [name, class {}]));
    const UI_2D_LAYER = 1 << 25;
    const make = (fakeNode) => {
        const shape = shapes[fakeNode.name] || {};
        const comps = [];
        const add = (name, extra) => comps.push(Object.assign(new classes[name](), extra));
        if (shape.size) add("cc.UITransform", { width: shape.size[0], height: shape.size[1], anchorX: 0.5, anchorY: 0.5 });
        if (shape.canvas) add("cc.Canvas", { cameraComponent: { visibility: UI_2D_LAYER } });
        if (shape.button) add("cc.Button", { interactable: true, enabledInHierarchy: true });
        if (shape.label) add("cc.UIRenderer") && add("cc.Label", { fontSize: shape.label });
        if (shape.sprite !== undefined) add("cc.UIRenderer") && add("cc.Sprite", { spriteFrame: shape.sprite });
        const [x, y] = shape.at || [0, 0];
        const node = {
            uuid: fakeNode.uuid,
            name: fakeNode.name,
            layer: shape.layer || UI_2D_LAYER,
            _objFlags: shape.editor ? 8 : 0,
            activeInHierarchy: shape.active !== false,
            worldMatrix: { m00: 1, m01: 0, m04: 0, m05: 1, m12: x, m13: y },
            getComponent: (Class) => comps.find((comp) => comp instanceof Class) || null,
        };
        comps.forEach((comp) => (comp.node = node));
        node.children = fakeNode.children.map((child) => Object.assign(make(child), { parent: node }));
        return node;
    };
    const scene = { name: "scene", children: fake.state.roots.map(make), getComponent: () => null };
    scene.children.forEach((child) => (child.parent = scene));
    return { Object: { Flags: { DontSave: 8, EditorOnly: 16 } }, js: { getClassByName: (name) => classes[name] }, Rect, director: { getScene: () => scene } };
}

test("cocos_ui check: layout and hierarchy issues by world bounds", async () => {
    const env = await setup();
    try {
        const canvas = env.fake.state.roots[0];
        const child = (parent, name) => {
            const node = env.fake.makeNode(name, { layer: UI_2D });
            parent.children.push(node);
            return node;
        };
        for (const name of ["Tiny", "A", "B", "Far", "Edge", "Small", "Empty", "Hidden", "Odd"]) child(canvas, name);
        child(canvas.children.find((node) => node.name === "Far"), "FarLabel");
        let deep = canvas;
        for (let i = 0; i < 4; i++) deep = child(deep, "Deep" + i);
        env.fake.state.roots.push(env.fake.makeNode("Editor Scene Background"));
        globalThis.cc = fakeLayoutCc(env.fake, {
            Canvas: { canvas: true, size: [1280, 720], at: [640, 360] },
            Tiny: { button: true, size: [30, 30], at: [100, 100] },
            A: { button: true, size: [200, 80], at: [640, 360] },
            B: { button: true, size: [200, 80], at: [740, 380] },
            Far: { button: true, size: [200, 80], at: [3000, 360] },
            FarLabel: { label: 30, size: [100, 40], at: [3000, 360] },
            Edge: { button: true, size: [200, 80], at: [1240, 360] },
            Small: { label: 10, size: [100, 20], at: [640, 600] },
            Empty: { sprite: null, size: [50, 50], at: [300, 300] },
            Hidden: { label: 8, size: [10, 10], active: false },
            Odd: { label: 20, size: [100, 20], at: [640, 100], layer: 1 << 30 },
            "Editor Scene Background": { editor: true, label: 1, size: [1, 1] },
        });

        const result = await env.ok("cocos_ui", { op: "check", params: { maxDepth: 3, maxChildren: 9 } });
        const found = result.issues.map((issue) => `${issue.category}:${issue.node}`);
        assert.deepEqual(found.sort(), [
            "button_clipped:Canvas/Edge",
            "buttons_overlap:Canvas/B",
            "deep_nesting:Canvas/Deep0/Deep1/Deep2",
            "font_small:Canvas/Small",
            "invisible_layer:Canvas/Odd",
            "many_children:Canvas",
            "offscreen:Canvas/Far",
            "sprite_empty:Canvas/Empty",
            "touch_small:Canvas/Tiny",
        ], "children of an off-screen node, inactive and editor nodes are not reported");
        assert.equal(result.issues[0].severity, "error", "errors first");
        assert.equal(result.issues.find((issue) => issue.category === "buttons_overlap").other, "Canvas/A");
        assert.deepEqual(result.stats, { nodes: 18, maxDepth: 5, maxChildren: 13, skippedInactive: 1 }, "setup already puts 3 nodes under Canvas, one with a child");
        assert.equal(result.target, "db://assets/main.scene");

        const sub = await env.ok("cocos_ui", { op: "check", params: { node: "Canvas/Far", includeInactive: true } });
        assert.deepEqual([sub.root, sub.issueCount, sub.issues[0].category], ["Canvas/Far", 1, "offscreen"]);
        const capped = await env.ok("cocos_ui", { op: "check", params: { limit: 2, minFontSize: 40 } });
        assert.equal(capped.issues.length, 2);
        assert.match(capped.truncated, /more/);
    } finally {
        delete globalThis.cc;
        await env.close();
    }
});

test("cocos_editor: project settings, preferences by scope, console, window reload and the browser preview", async () => {
    let reloads = 0;
    let blankReloads = 0;
    const window = (title, visible, onReload) => ({ isDestroyed: () => false, isVisible: () => visible, getTitle: () => title, webContents: { reload: onReload } });
    // 实测：Creator 有隐藏的 Blank 窗口，比主窗口还大
    const electron = { BrowserWindow: { getAllWindows: () => [window("Blank", false, () => blankReloads++), window("main.scene - lab - Cocos Creator 3.8.8", true, () => reloads++)] } };
    const env = await setup({ bridge: { requireFn: (name) => (name === "electron" ? electron : require(name)) } });
    try {
        // 项目设置：读、改、读回；不存在的键不新建
        assert.deepEqual((await env.ok("cocos_editor", { op: "project_settings", params: { key: "general.designResolution" } })).value, { width: 1280, height: 720, fitWidth: true, fitHeight: false });
        const changed = await env.ok("cocos_editor", { op: "project_settings_set", params: { key: "general.designResolution.width", value: 1334 } });
        assert.deepEqual([changed.before, changed.after], [1280, 1334]);
        assert.equal((await env.err("cocos_editor", { op: "project_settings_set", params: { key: "general.nope", value: 1 } })).code, "not_found");
        assert.equal(env.fake.projectConfig.project.general.nope, undefined, "a missing key is not created");
        assert.equal((await env.err("cocos_editor", { op: "project_settings", params: { category: "engine", key: "macroConfig.NOPE" } })).code, "not_found");

        // 偏好：默认写本工程（local），复位是删掉该层的值；global 层不受影响
        const categories = await env.ok("cocos_editor", { op: "prefs" });
        assert.deepEqual(categories.categories[0], { name: "preview", title: "i18n:preview.title", settings: ["general.auto_refresh"] });
        const set = await env.ok("cocos_editor", { op: "prefs_set", params: { category: "preview", key: "preview.showFps", value: true } });
        assert.deepEqual([set.scope, set.before, set.after], ["local", false, true]);
        assert.equal(env.fake.profile.local.preview.preview.showFps, true);
        assert.equal(((env.fake.profile.global.preview || {}).preview || {}).showFps, undefined, "global is left alone");
        assert.equal((await env.ok("cocos_editor", { op: "prefs", params: { category: "preview", key: "preview.showFps", scope: "local" } })).value, true);
        const shadowed = await env.ok("cocos_editor", { op: "prefs_set", params: { category: "preview", key: "preview.showFps", value: false, scope: "global" } });
        assert.match(shadowed.note, /local \(project\) setting overrides it/);
        const reset = await env.ok("cocos_editor", { op: "prefs_set", params: { category: "preview", key: "preview.showFps", reset: true } });
        assert.deepEqual([reset.before, reset.after], [true, false]);
        assert.equal(env.fake.profile.local.preview.preview.showFps, undefined);
        assert.equal(env.fake.profile.default.preview.preview.showFps, false, "the default layer is never written");
        assert.equal((await env.err("cocos_editor", { op: "prefs_set", params: { category: "preview", key: "preview.showFps" } })).code, "invalid_params");
        assert.equal((await env.err("cocos_editor", { op: "prefs_set", params: { category: "preview", key: "preview.nope", value: 1 } })).code, "not_found");
        assert.equal((await env.err("cocos_editor", { op: "prefs", params: { key: "x" } })).code, "invalid_params");

        await env.ok("cocos_editor", { op: "settings_open", params: { panel: "preferences", tab: "preview" } });
        assert.deepEqual(env.fake.preview.settingsOpened, [["preferences", "preview"]]);
        await env.ok("cocos_editor", { op: "console_clear" });
        assert.ok(env.fake.calls.some((call) => call.target === "console" && call.message === "clear" && call.send));

        // 预览：信息、打开（工具栏平台按参数切换）、刷新已连接的页面
        const info = await env.ok("cocos_editor", { op: "preview_info" });
        assert.equal(info.localUrl, "http://127.0.0.1:7456/");
        assert.deepEqual(info, Object.assign({}, info, { url: "http://192.168.0.2:7456", connected: 0, platform: "browser", autoRefresh: true, startScene: "current_scene" }));
        assert.match((await env.ok("cocos_editor", { op: "preview_reload" })).note, /no preview page is connected/);
        const opened = await env.ok("cocos_editor", { op: "preview_open", params: { platform: "simulator" } });
        assert.deepEqual([opened.platform, opened.url, env.fake.preview.opened[0]], ["simulator", "http://192.168.0.2:7456", "simulator"]);
        assert.equal((await env.ok("cocos_editor", { op: "preview_reload" })).reloaded, 1);
        assert.equal(env.fake.preview.reloads, 2);
        const gameView = await env.ok("cocos_editor", { op: "preview_open", params: { platform: "gameView" } });
        assert.equal(gameView.playRequested, true);
        assert.equal(env.fake.preview.playing, true);
        assert.deepEqual(env.fake.preview.opened, ["simulator"]);
        await env.ok("cocos_editor", { op: "preview_stop_game_view" });
        assert.equal(env.fake.preview.playing, false);
        assert.equal((await env.ok("cocos_editor", { op: "preview_info" })).platform, "gameView");

        // 重载窗口：有未保存改动先拒绝，丢弃后再重载
        env.fake.state.dirty = true;
        assert.equal((await env.err("cocos_editor", { op: "reload_window" })).code, "conflict");
        assert.equal(reloads, 0);
        const reloaded = await env.ok("cocos_editor", { op: "reload_window", params: { discardUnsaved: true } });
        assert.deepEqual(reloaded, Object.assign({}, reloaded, { reloaded: true, scene: "db://assets/main.scene" }));
        assert.deepEqual([reloads, blankReloads], [1, 0]);
        assert.equal(env.fake.state.dirty, false);
    } finally {
        env.close();
    }
});

test("cocos_editor: editor performance numbers and the Editor.Message recorder", async () => {
    const electron = { app: { getAppMetrics: () => [{ pid: 1, type: "Browser", cpu: { percentCPUUsage: 3.14 }, memory: { workingSetSize: 2048, privateBytes: 1024 } }, { pid: 2, type: "Tab", cpu: { percentCPUUsage: 0 }, memory: { workingSetSize: 1024 } }] } };
    const env = await setup({ bridge: { requireFn: (name) => (name === "electron" ? electron : require(name)) } });
    class Sprite {}
    class Label {}
    const node = (name, comps, children = [], active = true) => ({ name, activeInHierarchy: active, components: comps, children });
    globalThis.cc = {
        js: { getClassName: (comp) => (comp instanceof Sprite ? "cc.Sprite" : comp instanceof Label ? "cc.Label" : "") },
        director: {
            getScene: () => node("scene", [], [node("Canvas", [new Sprite()], [node("A", [new Sprite(), new Label()]), node("B", [], [], false)])]),
            root: { device: { numDrawCalls: 7, numInstances: 2, numTris: 120, memoryStatus: { bufferSize: 100, textureSize: 200 } } },
        },
    };
    const { recorder } = require("../lib/message-recorder");
    try {
        const perf = await env.ok("cocos_editor", { op: "performance" });
        assert.deepEqual(perf.editor.processes[0], { pid: 1, type: "Browser", cpuPercent: 3.1, workingSetKB: 2048, privateKB: 1024 });
        assert.equal(perf.editor.totalWorkingSetMB, 3);
        assert.ok(perf.editor.mainProcessMemory.rss > 0);
        assert.deepEqual([perf.scene.nodes, perf.scene.activeNodes, perf.scene.components], [3, 2, 3]);
        assert.deepEqual(perf.scene.componentTypes, { "cc.Sprite": 2, "cc.Label": 1 });
        assert.deepEqual(perf.scene.lastFrame, { drawCalls: 7, instances: 2, triangles: 120 });
        assert.deepEqual(perf.scene.gpuMemory, { bufferBytes: 100, textureBytes: 200 });

        // 记录：MCP 自己经主进程发的消息也算；停止后 Editor.Message 还原
        const message = env.fake.Editor.Message;
        const originalSend = message.send;
        assert.match((await env.ok("cocos_editor", { op: "message_log" })).note, /nothing recorded/);
        const started = await env.ok("cocos_editor", { op: "message_record", params: { action: "start" } });
        assert.deepEqual([started.recording, started.records], [true, 0]);
        assert.notEqual(message.send, originalSend);
        await env.ok("cocos_editor", { op: "console_clear" });
        await env.ok("cocos_editor", { op: "preview_info" });
        const all = await env.ok("cocos_editor", { op: "message_log" });
        assert.ok(all.records.some((item) => item.dir === "send" && item.plugin === "console" && item.method === "clear"));
        const preview = await env.ok("cocos_editor", { op: "message_log", params: { plugin: "preview", method: "query-preview", tail: 1 } });
        assert.equal(preview.records.length, 1);
        assert.deepEqual([preview.records[0].dir, preview.records[0].method, preview.records[0].result], ["request", "query-preview-url", JSON.stringify("http://192.168.0.2:7456")]);
        assert.equal(typeof preview.records[0].durationMs, "number");
        const exported = await env.ok("cocos_editor", { op: "message_log", params: { dir: "send", export: true } });
        assert.ok(exported.exported.file.startsWith(path.join(env.project, "temp", "logs")));
        const lines = fs.readFileSync(exported.exported.file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
        assert.ok(lines.length >= 1 && lines.every((item) => item.dir === "send"));
        assert.ok((await env.ok("cocos_editor", { op: "message_log_clear" })).cleared > 0);
        const stopped = await env.ok("cocos_editor", { op: "message_record", params: { action: "stop" } });
        assert.deepEqual([stopped.recording, stopped.uninstalled.restored, stopped.stoppedBy], [false, true, "requested"]);
        assert.equal(message.send, originalSend);
        assert.equal((await env.err("cocos_editor", { op: "message_record", params: { action: "pause" } })).code, "invalid_params");
    } finally {
        recorder.stop();
        recorder.clear();
        delete globalThis.cc;
        env.close();
    }
});

test("message recorder: leaves a later wrapper in place, clips large arguments and stops by itself", async () => {
    const { MessageRecorder, brief } = require("../lib/message-recorder");
    const calls = [];
    const message = { send: (...args) => calls.push(args), async request(target, name) { if (name === "boom") throw new Error("boom"); return { target, name }; }, broadcast() {} };
    const recorder = new MessageRecorder();
    recorder.start(message, { maxMs: 30 });
    message.send("a", "b", "x".repeat(5000));
    await message.request("scene", "q");
    await assert.rejects(message.request("scene", "boom"), /boom/);
    assert.deepEqual(recorder.records.map((item) => [item.dir, item.method, item.error || null]), [["send", "b", null], ["request", "q", null], ["request", "boom", "boom"]]);
    assert.match(recorder.records[0].args, /…\(5004 chars\)$/);
    assert.equal(calls.length, 1, "the original still runs");
    const circular = { a: 1 };
    circular.self = circular;
    assert.equal(brief(circular), '{"a":1,"self":"[circular]"}');
    // 别人在我们之后又包了一层：不拆掉它，只停止记录
    const theirs = message.send;
    message.send = (...args) => theirs(...args);
    const laterWrapper = message.send;
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(recorder.recording, false);
    assert.equal(recorder.stoppedBy, "timeout");
    assert.equal(message.send, laterWrapper);
    message.send("a", "c");
    assert.equal(recorder.records.length, 3, "nothing recorded after the stop");
});

test("cocos_knowledge: topics, read, search and rules from AGENTS.md, component reflection through the editor, team notes", async () => {
    const notesDir = fs.mkdtempSync(path.join(os.tmpdir(), "cocos-mcp-knowledge-"));
    fs.mkdirSync(path.join(notesDir, "guides"));
    fs.writeFileSync(path.join(notesDir, "guides", "popup.md"), "<!-- 来源：测试 -->\n\n# 弹窗\n\n## 打开\n\n弹窗打开用预设。\n");
    fs.mkdirSync(path.join(notesDir, "engine"));
    fs.writeFileSync(path.join(notesDir, "engine", "component-docs.json"), JSON.stringify({ $source: "测试", classes: { "cc.Sprite": { description: "Sprite doc", properties: { color: "Tint color." } } } }));
    process.env.COCOS_MCP_KNOWLEDGE_DIR = notesDir;
    const env = await setup();
    const savedCc = globalThis.cc;
    try {
        fs.mkdirSync(path.join(env.project, ".git"));
        fs.writeFileSync(path.join(env.project, "AGENTS.md"), "# 规则\n\n## 非全屏弹窗关闭交互\n\n仅遮罩响应关闭，不做关闭按钮。\n\n## 资源\n\n用 Scope。\n");
        const topics = await env.ok("cocos_knowledge", { op: "topics" });
        assert.deepEqual(topics.docs.map((item) => [item.topic, item.title]), [["engine/component-docs.json", "component-docs"], ["guides/popup.md", "弹窗"]]);
        assert.deepEqual(topics.rules, [{ file: "AGENTS.md", sections: 2 }]);
        assert.match((await env.ok("cocos_knowledge", { op: "read", params: { topic: "popup" } })).text, /预设/);
        assert.equal((await env.err("cocos_knowledge", { op: "read", params: { topic: "nope" } })).code, "not_found");

        const found = await env.ok("cocos_knowledge", { op: "search", params: { query: "弹窗" } });
        assert.deepEqual(found.hits.map((hit) => [hit.source, hit.title]), [["rules", "非全屏弹窗关闭交互"], ["knowledge", "打开"]]);
        const rules = await env.ok("cocos_knowledge", { op: "rules" });
        assert.deepEqual(rules.sections.map((item) => item.title), ["非全屏弹窗关闭交互", "资源"]);
        const ruleHits = await env.ok("cocos_knowledge", { op: "rules", params: { query: "关闭按钮" } });
        assert.equal(ruleHits.sections[0].body, "仅遮罩响应关闭，不做关闭按钮。");

        // 场景进程里的 cc：最小的 ccclass 系统
        const Component = class {};
        Component.__props__ = [];
        const Sprite = class extends Component {};
        Sprite.__props__ = ["color", "_color"];
        const names = { "cc.Component": Component, "cc.Sprite": Sprite };
        const attrs = { color: { hasGetter: true, tooltip: undefined }, _color: { visible: false, default: 7 } };
        globalThis.cc = {
            js: { _registeredClassNames: names, getClassByName: (name) => names[name], getClassName: (ctor) => Object.keys(names).find((key) => names[key] === ctor), getSuper: (ctor) => (ctor === Sprite ? Component : null) },
            Class: { attr: (ctor, prop) => attrs[prop] },
            Component,
        };
        const sprite = await env.ok("cocos_knowledge", { op: "component", params: { name: "Sprite" } });
        assert.equal(sprite.via, "editor");
        assert.equal(sprite.description, "Sprite doc");
        assert.deepEqual(sprite.properties, [{ name: "color", type: "Number", default: 7, serializedAs: "_color", doc: "Tint color." }]);
        const missing = await env.err("cocos_knowledge", { op: "component", params: { name: "Nope" } });
        assert.equal(missing.code, "not_found");

        const note = await env.ok("cocos_knowledge", { op: "note_write", params: { name: "spine-mix", title: "Spine 过渡", content: "用 setMix。" } });
        assert.deepEqual([note.topic, note.replaced], ["notes/spine-mix.md", false]);
        const notePath = path.join(env.project, ".cocos-mcp", "notes", "spine-mix.md");
        assert.match(fs.readFileSync(notePath, "utf8"), /^<!-- 团队笔记.*\n\n# Spine 过渡\n\n用 setMix。\n$/);
        assert.equal(fs.existsSync(path.join(notesDir, "notes")), false);
        assert.equal((await env.ok("cocos_knowledge", { op: "search", params: { query: "setMix" } })).hits[0].file, "knowledge/notes/spine-mix.md");
        assert.equal((await env.err("cocos_knowledge", { op: "note_write", params: { name: "../x", title: "t", content: "c" } })).code, "invalid_params");
        await env.ok("cocos_knowledge", { op: "note_delete", params: { name: "spine-mix" } });
        assert.equal(fs.existsSync(notePath), false);
        assert.equal((await env.err("cocos_knowledge", { op: "note_delete", params: { name: "spine-mix" } })).code, "not_found");
    } finally {
        globalThis.cc = savedCc;
        delete process.env.COCOS_MCP_KNOWLEDGE_DIR;
        env.close();
    }
});
