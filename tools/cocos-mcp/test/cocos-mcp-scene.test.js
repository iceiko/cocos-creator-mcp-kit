/* cocos_query / cocos_edit / cocos_asset / cocos_capture / cocos_project 的测试，编辑器用内存里的假 Creator。 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");

const { makeProject, until, startBridge, startDaemon } = require("./support");
const { createFakeSceneEditor, LAYERS } = require("./fake-scene-editor");
const { flattenTree, EditorOps, simplifyDump, matches } = require("../lib/editor-ops");

const UI_2D = LAYERS[1].value;

/** 起一套守护进程 + 桥 + 假 Creator，打开一个带 Canvas/Title 的场景。 */
async function setup(options = {}) {
    const project = makeProject();
    const fake = createFakeSceneEditor(project);
    const canvas = fake.makeNode("Canvas", { layer: UI_2D });
    fake.addComponent(canvas, "cc.Canvas");
    const title = fake.makeNode("Title", { layer: UI_2D });
    fake.addComponent(title, "cc.Label");
    canvas.children.push(title);
    const scene = fake.addScene("db://assets/main.scene", [canvas]);
    const badgeRoot = fake.makeNode("Badge");
    fake.addComponent(badgeRoot, "cc.Label");
    const prefab = fake.addPrefab("db://assets/Badge.prefab", badgeRoot);
    const frame = fake.addAsset("db://assets/icon.png/spriteFrame", "cc.SpriteFrame");
    fake.open(scene);
    globalThis.cce = fake.cce;
    const { daemon, front, call } = await startDaemon(project);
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
    const close = () => {
        bridge.stop();
        front.peer.close();
        daemon.stop("test");
        delete globalThis.cce;
    };
    return { project, fake, scene, prefab, frame, call, ok, err, close };
}

const treePaths = async (env) => (await env.ok("cocos_query", { kind: "tree" })).nodes.map((node) => node.path);

test("flattenTree builds paths, numbers same-name siblings and starts at the prefab root", () => {
    const tree = {
        uuid: "scene",
        children: [
            {
                uuid: "a",
                name: "Canvas",
                components: [{ type: "cc.Canvas" }],
                children: [
                    { uuid: "b", name: "Item", children: [] },
                    { uuid: "c", name: "Item", active: false, children: [{ uuid: "d", name: "Leaf", children: [] }] },
                ],
            },
        ],
    };
    const list = flattenTree(tree);
    assert.deepEqual(list.map((node) => node.path), ["Canvas", "Canvas/Item[0]", "Canvas/Item[1]", "Canvas/Item[1]/Leaf"]);
    assert.equal(list[2].active, false);
    assert.equal(list[3].parent, "c");
    const ops = new EditorOps({ link: null, projectDir: "." });
    assert.equal(ops.resolveNode("Canvas/Item[1]/Leaf", list).uuid, "d");
    assert.equal(ops.resolveNode("Canvas/Item/Leaf", list).uuid, "d");
    assert.equal(ops.resolveNode("b", list).path, "Canvas/Item[0]");
    assert.equal(ops.resolveNode("$x", list, { x: "c" }).uuid, "c");
    assert.throws(() => ops.resolveNode("Canvas/Item", list), /ambiguous/);
    assert.throws(() => ops.resolveNode("Leaf", list), /nodes with that name: Canvas\/Item\[1\]\/Leaf/);
    assert.throws(() => ops.resolveNode("$nope", list), /unknown alias/);

    const prefabTree = {
        uuid: "s",
        name: "P-scene",
        children: [
            {
                uuid: "h",
                name: "should_hide_in_hierarchy",
                children: [{ uuid: "r", name: "P", prefab: { assetUuid: "pu" }, children: [{ uuid: "k", name: "Kid", children: [] }] }],
            },
        ],
    };
    assert.deepEqual(flattenTree(prefabTree, { prefabUuid: "pu" }).map((node) => node.path), ["P", "P/Kid"]);
});

test("dump helpers simplify values and compare with tolerance", () => {
    assert.deepEqual(simplifyDump({ type: "cc.Vec3", value: { x: 1, y: 2, z: 3 } }), { x: 1, y: 2, z: 3 });
    assert.equal(simplifyDump({ type: "cc.Font", value: { uuid: "" } }), null);
    assert.deepEqual(simplifyDump({ type: "String", isArray: true, value: [{ type: "String", value: "a" }] }), ["a"]);
    assert.equal(matches({ x: 1 }, { x: 1.00000001, y: 5 }), true);
    assert.equal(matches({ x: 1 }, { x: 2 }), false);
    assert.equal(matches(null, undefined), true);
});

test("cocos_query reads scene state, tree pages, node details and assets", async () => {
    const env = await setup();
    try {
        const summary = await env.ok("cocos_query", { kind: "scene" });
        assert.equal(summary.mode, "general");
        assert.equal(summary.current.url, "db://assets/main.scene");
        assert.equal(summary.dirty, false);

        const tree = await env.ok("cocos_query", { kind: "tree" });
        assert.deepEqual(tree.nodes.map((node) => node.path), ["Canvas", "Canvas/Title"]);
        assert.deepEqual(tree.nodes[1].components, ["cc.UITransform", "cc.Label"]);
        const paged = await env.ok("cocos_query", { kind: "tree", limit: 1 });
        assert.equal(paged.returned, 1);
        assert.equal(paged.nextOffset, 1);
        const shallow = await env.ok("cocos_query", { kind: "tree", depth: 0 });
        assert.deepEqual(shallow.nodes.map((node) => [node.path, node.children]), [["Canvas", 1]]);

        const node = await env.ok("cocos_query", { kind: "node", node: "Canvas/Title", components: ["Label"] });
        assert.equal(node.layer, UI_2D);
        assert.equal(node.components.length, 1);
        assert.equal(node.components[0].props.string, "label");
        assert.equal(node.components[0].props._hidden, undefined);
        assert.deepEqual(node.space, { kind: "ui", reasons: ["has UITransform under Canvas Canvas"], transform: "position x, y; rotation about z; scale x, y" });
        // 不在 Canvas 下的空节点是 3D；不在 Canvas 下却有 UITransform 的是 2D；UI 节点的图层不是 UI_2D 时提示
        const world = env.fake.makeNode("World");
        const loose = env.fake.makeNode("Loose");
        env.fake.addComponent(loose, "cc.Label");
        env.fake.state.roots.push(world, loose);
        assert.equal((await env.ok("cocos_query", { kind: "node", node: "World" })).space.kind, "3d");
        assert.match((await env.ok("cocos_query", { kind: "node", node: "Loose" })).space.reasons[0], /no Canvas above it/);
        env.fake.state.roots[0].children[0].layer = 1 << 30;
        assert.match((await env.ok("cocos_query", { kind: "node", node: "Canvas/Title" })).space.reasons[1], /is not UI_2D/);
        env.fake.state.roots[0].children[0].layer = UI_2D;
        env.fake.state.roots.splice(1, 2);
        const hidden = await env.ok("cocos_query", { kind: "node", node: "Canvas/Title", components: ["cc.Label"], props: ["_hidden"] });
        assert.deepEqual(hidden.components[0].props, { _hidden: 7 });
        assert.equal((await env.err("cocos_query", { kind: "node", node: "Canvas/Nope" })).code, "not_found");
        assert.equal((await env.err("cocos_query", { kind: "node" })).code, "invalid_params");

        const asset = await env.ok("cocos_query", { kind: "asset", asset: "assets/Badge.prefab", include: ["meta", "users"] });
        assert.equal(asset.uuid, env.prefab.uuid);
        assert.equal(asset.meta.uuid, env.prefab.uuid);
        assert.deepEqual(asset.users, []);
        const found = await env.ok("cocos_query", { kind: "assets", pattern: "db://assets/**/*.prefab" });
        assert.deepEqual(found.assets.map((item) => item.url), ["db://assets/Badge.prefab"]);
        assert.equal((await env.err("cocos_query", { kind: "assets" })).code, "invalid_params");
    } finally {
        env.close();
    }
});

test("cocos_edit reuses the UITransform Creator 3.8.8 attaches under Canvas", async () => {
    const env = await setup();
    try {
        const result = await env.ok("cocos_edit", {
            ops: [{ op: "create_node", parent: "Canvas", name: "Panel", components: ["cc.UITransform", "cc.Sprite"] }],
        });
        assert.equal(result.saved, true);
        const additions = env.fake.calls.filter((call) => call.message === "create-component");
        assert.deepEqual(additions.map((call) => call.args[0].component), ["cc.Sprite"]);
        const panel = env.fake.savedNode(env.scene, "Canvas/Panel");
        assert.deepEqual(panel.comps.map((comp) => comp.type), ["cc.UITransform", "cc.Sprite"]);
    } finally {
        env.close();
    }
});

test("cocos_edit applies a batch, verifies values and saves", async () => {
    const env = await setup();
    try {
        const result = await env.ok("cocos_edit", {
            ops: [
                { op: "create_node", parent: "Canvas", name: "Panel", components: ["cc.Sprite"], as: "panel", props: { position: { y: 30 } } },
                { op: "create_node", parent: "$panel", name: "Text", components: ["cc.Label"], as: "text" },
                { op: "set", node: "$text", component: "cc.Label", props: { string: "hello", fontSize: 24, color: "#ff8000", overflow: "SHRINK", enabled: false } },
                { op: "set", node: "$panel", component: "cc.Sprite", props: { spriteFrame: "db://assets/icon.png/spriteFrame", target: "$text" } },
                { op: "create_node", parent: "Canvas", name: "FromPrefab", prefab: "db://assets/Badge.prefab", index: 0 },
                { op: "add_component", node: "Canvas/Title", component: "LabComponent", props: { speed: 3, tags: ["a", "b"] } },
                { op: "move_node", node: "Canvas/Title", parent: "$panel", index: 0 },
                { op: "set", node: "Canvas", props: { name: "Root", active: false } },
            ],
        });
        assert.equal(result.saved, true);
        assert.equal(result.applied.length, 8);
        assert.equal(result.applied[1].node, "Canvas/Panel/Text");
        assert.equal(env.fake.state.dirty, false);
        assert.deepEqual(env.fake.savedPaths(env.scene), ["Root", "Root/FromPrefab", "Root/Panel", "Root/Panel/Title", "Root/Panel/Text"]);
        const panel = env.fake.savedNode(env.scene, "Root/Panel");
        assert.equal(panel.layer, UI_2D, "new node takes the layer of its parent");
        assert.deepEqual(panel.position, { x: 0, y: 30, z: 0 });
        const text = env.fake.savedNode(env.scene, "Root/Panel/Text");
        const label = text.comps.find((comp) => comp.type === "cc.Label");
        assert.equal(label.props.string.value, "hello");
        assert.deepEqual(label.props.color.value, { r: 255, g: 128, b: 0, a: 255 });
        assert.equal(label.props.overflow.value, 2);
        assert.equal(label.enabled, false);
        const sprite = panel.comps.find((comp) => comp.type === "cc.Sprite");
        assert.equal(sprite.props.spriteFrame.value.uuid, env.frame.uuid);
        assert.equal(sprite.props.target.value.uuid, text.uuid);
        const lab = env.fake.savedNode(env.scene, "Root/Panel/Title").comps.find((comp) => comp.type === "LabComponent");
        assert.deepEqual(lab.props.tags.value.map((item) => item.value), ["a", "b"]);
        assert.equal(lab.props.speed.value, 3);
        assert.equal(env.fake.savedNode(env.scene, "Root").active, false);
        assert.equal(env.fake.savedNode(env.scene, "Root/FromPrefab").prefabAsset, env.prefab.uuid);

        const removal = await env.ok("cocos_edit", {
            ops: [
                { op: "remove_component", node: "Root/Panel/Title", component: "LabComponent" },
                { op: "remove_node", node: "Root/FromPrefab" },
            ],
        });
        assert.equal(removal.applied[0].removed, "LabComponent");
        assert.ok(!env.fake.savedPaths(env.scene).includes("Root/FromPrefab"));
    } finally {
        env.close();
    }
});

test("cocos_edit duplicates nodes, links prefab instances, writes object arrays and creates prefabs", async () => {
    const env = await setup();
    try {
        const result = await env.ok("cocos_edit", {
            ops: [
                { op: "create_node", parent: "Canvas", prefab: "db://assets/Badge.prefab", name: "Linked" },
                { op: "create_node", parent: "Canvas", prefab: "db://assets/Badge.prefab", name: "Copied", unlink: true },
                { op: "duplicate_node", node: "Canvas/Title", name: "TitleCopy", index: 0, as: "copy", props: { position: { x: 50 } } },
                { op: "duplicate_node", node: "Canvas/Title", parent: "$copy" },
                {
                    op: "add_component",
                    node: "Canvas/Title",
                    component: "cc.Button",
                    props: { clickEvents: [{ target: "$copy", component: "cc.Label", handler: "onEnable" }, { target: "Canvas/Title", handler: "start", customEventData: "x" }] },
                },
                { op: "create_node", parent: "Canvas", name: "Card", components: ["cc.Sprite"], as: "card" },
                { op: "create_prefab", node: "$card", url: "db://assets/made/Card.prefab" },
                { op: "set", node: "$card", props: { position: { x: -80 } } },
            ],
        });
        assert.equal(result.saved, true);
        assert.deepEqual(env.fake.savedPaths(env.scene), ["Canvas", "Canvas/TitleCopy", "Canvas/TitleCopy/Title-001", "Canvas/Title", "Canvas/Linked", "Canvas/Copied", "Canvas/Card"]);
        assert.equal(env.fake.savedNode(env.scene, "Canvas/Linked").prefabAsset, env.prefab.uuid);
        assert.equal(env.fake.savedNode(env.scene, "Canvas/Copied").prefabAsset, undefined);
        const copy = env.fake.savedNode(env.scene, "Canvas/TitleCopy");
        assert.equal(copy.position.x, 50);
        assert.equal(result.applied[2].from, "Canvas/Title");
        const events = env.fake.savedNode(env.scene, "Canvas/Title").comps.find((comp) => comp.type === "cc.Button").props.clickEvents.value;
        assert.equal(events.length, 2);
        assert.equal(events[0].value.target.value.uuid, copy.uuid);
        assert.equal(events[0].value.handler.value, "onEnable");
        assert.equal(events[1].value.customEventData.value, "x");
        const made = result.applied[6];
        assert.equal(made.prefab.url, "db://assets/made/Card.prefab");
        assert.equal(made.replaced, "Canvas/Card");
        assert.equal(result.aliases.card, made.uuid, "alias follows the node that replaced the original");
        const card = env.fake.savedNode(env.scene, "Canvas/Card");
        assert.equal(card.prefabAsset, made.prefab.uuid);
        assert.equal(card.position.x, -80);

        const found = await env.ok("cocos_query", { kind: "tree", find: "button" });
        assert.deepEqual(found.nodes.map((node) => node.path), ["Canvas/Title"]);
        const byName = await env.ok("cocos_query", { kind: "tree", find: "titlec" });
        assert.deepEqual(byName.nodes.map((node) => node.path), ["Canvas/TitleCopy"]);
        const button = await env.ok("cocos_query", { kind: "node", node: "Canvas/Title", components: ["cc.Button"] });
        assert.equal(button.components[0].props.clickEvents[1].handler, "start");

        const patched = await env.ok("cocos_edit", { ops: [{ op: "set", node: "Canvas/Title", component: "cc.Button", props: { clickEvents: [{ handler: "only" }] } }] });
        assert.equal(patched.saved, true);
        const badField = await env.err("cocos_edit", { ops: [{ op: "set", node: "Canvas/Title", component: "cc.Button", props: { clickEvents: [{ nope: 1 }] } }] });
        assert.match(badField.message, /cc\.ClickEvent has no field nope \(fields: target, component/);

        // 失败的批次要把本批次新建的 Prefab 资源一并删掉
        const failed = await env.err("cocos_edit", {
            ops: [
                { op: "create_prefab", node: "Canvas/TitleCopy", url: "db://assets/made/Gone.prefab" },
                { op: "add_component", node: "Canvas/Title", component: "NoSuchComponent" },
            ],
        });
        assert.equal(failed.details.cause.rolledBack, true);
        assert.equal((await env.ok("cocos_query", { kind: "assets", pattern: "db://assets/made/**/*.prefab" })).total, 1);
        assert.ok((await treePaths(env)).includes("Canvas/TitleCopy"));
        assert.equal((await env.err("cocos_edit", { ops: [{ op: "create_prefab", node: "Canvas/TitleCopy", url: "db://assets/made/Card.prefab" }] })).code, "conflict");
        assert.equal((await env.err("cocos_edit", { ops: [{ op: "create_prefab", node: "Canvas/TitleCopy", url: "db://assets/made/x.txt" }] })).code, "invalid_params");
        // 目录形式、空文件名、空路径段都拒绝：旧扩展在这种情况下会留下无名 .meta
        for (const url of ["db://assets/made/", "db://assets/made/.prefab", "db://assets/made//Card2.prefab", "db://assets/made/ x/Card2.prefab"]) {
            assert.equal((await env.err("cocos_edit", { ops: [{ op: "create_prefab", node: "Canvas/TitleCopy", url }] })).code, "invalid_params", url);
        }
        assert.equal((await env.err("cocos_edit", { ops: [{ op: "duplicate_node", node: "Canvas/TitleCopy", url: "x" }] })).code, "invalid_params");
        assert.equal(env.fake.hung, null);
    } finally {
        env.close();
    }
});

test("cocos_edit rolls back a failed batch and leaves the editor clean", async () => {
    const env = await setup();
    try {
        const before = env.fake.savedPaths(env.scene);
        const failed = await env.err("cocos_edit", {
            ops: [
                { op: "create_node", parent: "Canvas", name: "Temp" },
                { op: "set", node: "Canvas/Title", component: "cc.Label", props: { string: "changed" } },
                { op: "add_component", node: "Canvas/Title", component: "NoSuchComponent" },
            ],
        });
        assert.equal(failed.code, "not_found");
        assert.match(failed.message, /ops\[2\] \(add_component\)/);
        assert.equal(failed.details.cause.failedOp, 2);
        assert.equal(failed.details.cause.rolledBack, true);
        assert.equal(env.fake.hung, null, "rollback must not open an editor dialog");
        assert.deepEqual(env.fake.savedPaths(env.scene), before);
        assert.deepEqual(await treePaths(env), ["Canvas", "Canvas/Title"]);
        const label = await env.ok("cocos_query", { kind: "node", node: "Canvas/Title", components: ["cc.Label"], props: ["string"] });
        assert.equal(label.components[0].props.string, "label");

        const cases = [
            [{ op: "set", node: "Canvas/Title", component: "cc.Label", props: { nope: 1 } }, "invalid_params", /no such property; cc\.Label has: enabled, string/],
            [{ op: "set", node: "Canvas/Title", component: "cc.Label", props: { overflow: "WRONG" } }, "invalid_params", /options: NONE, CLAMP, SHRINK/],
            [{ op: "set", node: "Canvas/Title", component: "cc.Label", props: { fontSize: "big" } }, "invalid_params", /expected number/],
            [{ op: "set", node: "Canvas/Title", component: "cc.Label", props: { frozen: 5 } }, "exec_failed", /value was not applied \(wanted 5, editor has 1\)/],
            [{ op: "set", node: "Canvas/Title", component: "cc.Label", props: { font: "db://assets/Badge.prefab" } }, "invalid_params", /is cc\.Prefab, property needs cc\.Font/],
            [{ op: "set", node: "Canvas/Title", props: { string: "x" } }, "invalid_params", /not a node property/],
            [{ op: "remove_component", node: "Canvas/Title", component: "cc.UITransform" }, "exec_failed", /another component may depend on it/],
            [{ op: "move_node", node: "Canvas", parent: "Canvas/Title" }, "invalid_params", /under itself/],
        ];
        for (const [op, code, pattern] of cases) {
            const error = await env.err("cocos_edit", { ops: [op] });
            assert.equal(error.code, code, error.message);
            assert.match(error.message, pattern);
            assert.equal(error.details.cause.rolledBack, true, error.message);
        }
        assert.equal((await env.err("cocos_edit", { ops: [{ op: "set", node: "Canvas" }] })).code, "invalid_params");
        assert.equal((await env.err("cocos_edit", { ops: [{ op: "remove_node", node: "Canvas", name: "x" }] })).code, "invalid_params");
        assert.equal((await env.err("cocos_edit", { ops: [] })).code, "invalid_params");

        // 回滚之后下一次编辑不应被当成“有未保存改动”
        const next = await env.ok("cocos_edit", { ops: [{ op: "set", node: "Canvas/Title", component: "cc.Label", props: { string: "after" } }] });
        assert.equal(next.saved, true);
        assert.equal(env.fake.hung, null);
    } finally {
        env.close();
    }
});

test("cocos_edit handles unsaved changes, dry runs and save:false", async () => {
    const env = await setup();
    try {
        const dry = await env.ok("cocos_edit", { dryRun: true, ops: [{ op: "create_node", parent: "Canvas", name: "DryOnly" }] });
        assert.equal(dry.dryRun, true);
        assert.equal(dry.saved, false);
        assert.deepEqual(env.fake.savedPaths(env.scene), ["Canvas", "Canvas/Title"]);
        assert.deepEqual(await treePaths(env), ["Canvas", "Canvas/Title"]);

        const unsaved = await env.ok("cocos_edit", { save: false, ops: [{ op: "create_node", parent: "Canvas", name: "Draft" }] });
        assert.equal(unsaved.saved, false);
        assert.equal(unsaved.dirty, true);
        assert.equal(env.fake.state.dirty, true);
        assert.ok(env.fake.caches.has(env.scene.uuid));

        const blocked = await env.err("cocos_edit", { ops: [{ op: "set", node: "Canvas", props: { active: false } }] });
        assert.equal(blocked.code, "conflict");
        assert.match(blocked.message, /discardUnsaved:true/);
        const switching = await env.err("cocos_edit", { target: "db://assets/Badge.prefab", ops: [{ op: "set", node: "Badge", props: { active: false } }] });
        assert.equal(switching.code, "conflict");

        const onTop = await env.ok("cocos_edit", { save: false, ops: [{ op: "set", node: "Canvas/Draft", props: { active: false } }] });
        assert.equal(onTop.dirty, true);

        const discarded = await env.ok("cocos_edit", { discardUnsaved: true, ops: [] });
        assert.equal(discarded.discardedUnsaved, "db://assets/main.scene");
        assert.equal(env.fake.state.dirty, false);
        assert.equal(env.fake.caches.has(env.scene.uuid), false);
        assert.equal(env.fake.hung, null);
        assert.deepEqual(await treePaths(env), ["Canvas", "Canvas/Title"]);
    } finally {
        env.close();
    }
});

test("cocos_edit opens a prefab target in prefab mode, saves and reopens the scene", async () => {
    const env = await setup();
    try {
        const result = await env.ok("cocos_edit", {
            target: "assets/Badge.prefab",
            ops: [
                { op: "create_node", name: "Dot", components: ["cc.Sprite"] },
                { op: "set", node: "Badge", component: "cc.Label", props: { string: "9" } },
            ],
        });
        assert.equal(result.target.type, "cc.Prefab");
        assert.equal(result.applied[0].node, "Badge/Dot");
        assert.equal(result.restored, "db://assets/main.scene");
        assert.equal(env.fake.state.uuid, env.scene.uuid);
        assert.equal(env.fake.state.mode, "general");
        assert.deepEqual(env.fake.savedPaths(env.prefab), ["Badge", "Badge/Dot"]);
        assert.equal(env.fake.savedNode(env.prefab, "Badge").comps.find((comp) => comp.type === "cc.Label").props.string.value, "9");
        assert.ok(!env.fake.calls.some((call) => call.message === "open-asset"), "prefabs are opened with scene/open-scene only");

        const stay = await env.ok("cocos_edit", { target: env.prefab.uuid, restore: false, ops: [{ op: "remove_node", node: "Badge/Dot" }] });
        assert.equal(stay.nowOpen, "db://assets/Badge.prefab");
        assert.equal(env.fake.state.mode, "prefab");
        assert.equal((await env.err("cocos_edit", { ops: [{ op: "remove_node", node: "Badge" }] })).code, "invalid_params");

        // 目标带未保存缓存时不去打开它（Creator 会弹“是否应用该数据”）
        env.fake.caches.set(env.scene.uuid, 1796747609426);
        const cached = await env.err("cocos_edit", { target: "db://assets/main.scene", ops: [{ op: "set", node: "Canvas", props: { active: true } }] });
        assert.equal(cached.code, "conflict");
        assert.match(cached.message, /unsaved cached data.*clear-scene-cache/);
        assert.equal(env.fake.hung, null);
        const wrongType = await env.err("cocos_edit", { target: "db://assets/icon.png/spriteFrame", ops: [{ op: "set", node: "x", props: {} }] });
        assert.equal(wrongType.code, "invalid_params");
    } finally {
        env.close();
    }
});

test("cocos_asset creates, copies, moves, deletes and guards its targets", async () => {
    const env = await setup();
    try {
        const created = await env.ok("cocos_asset", { action: "create", url: "assets/data/config.json", json: { a: 1 } });
        assert.equal(created.asset.url, "db://assets/data/config.json");
        assert.equal(created.asset.type, "cc.JsonAsset");
        assert.equal((await env.err("cocos_asset", { action: "create", url: "db://assets/data/config.json", content: "x" })).code, "conflict");
        await env.ok("cocos_asset", { action: "create", url: "db://assets/data/config.json", content: "x", overwrite: true });
        const folder = await env.ok("cocos_asset", { action: "create", url: "db://assets/folder" });
        assert.equal(folder.asset.isDirectory, true);

        const copied = await env.ok("cocos_asset", { action: "copy", source: "db://assets/Badge.prefab", url: "db://assets/Badge2.prefab" });
        assert.equal(copied.asset.type, "cc.Prefab");
        const moved = await env.ok("cocos_asset", { action: "move", source: "db://assets/Badge2.prefab", url: "db://assets/folder/Badge3.prefab" });
        assert.equal(moved.asset.url, "db://assets/folder/Badge3.prefab");
        assert.equal((await env.ok("cocos_asset", { action: "reimport", url: "db://assets/folder/Badge3.prefab" })).asset.uuid, copied.asset.uuid);

        const deleted = await env.ok("cocos_asset", { action: "delete", url: "db://assets/folder" });
        assert.equal(deleted.deleted.isDirectory, true);
        assert.equal((await env.err("cocos_asset", { action: "delete", url: "db://assets/folder" })).code, "not_found");
        assert.equal((await env.err("cocos_asset", { action: "delete", url: "db://assets/main.scene" })).code, "conflict");
        assert.equal((await env.err("cocos_asset", { action: "delete", url: "db://internal/x" })).code, "invalid_params");
        assert.equal((await env.err("cocos_asset", { action: "copy", url: "db://assets/y.prefab" })).code, "invalid_params");
        assert.equal((await env.err("cocos_asset", { action: "create", url: "db://assets/z.txt", content: "a", json: 1 })).code, "invalid_params");
        assert.equal((await env.err("cocos_asset", { action: "move", source: "db://assets/missing.prefab", url: "db://assets/w.prefab" })).code, "not_found");
    } finally {
        env.close();
    }
});

test("cocos_capture writes the scene view to a png", async () => {
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    let resizedTo = null;
    const makeImage = (width, height) => ({
        isEmpty: () => false,
        getSize: () => ({ width, height }),
        resize: (options) => {
            resizedTo = options.width;
            return makeImage(options.width, Math.round((height * options.width) / width));
        },
        toPNG: () => png,
    });
    const electron = {
        webContents: {
            getAllWebContents: () => [
                { getURL: () => "file:///main.html" },
                { getURL: () => "packages://scene/static/index.html", capturePage: async () => makeImage(2000, 1000) },
            ],
        },
    };
    const env = await setup({ bridge: { requireFn: (name) => (name === "electron" ? electron : require(name)) } });
    try {
        const shot = await env.ok("cocos_capture", { focus: "Canvas/Title", maxWidth: 500 });
        assert.equal(resizedTo, 500);
        assert.equal(shot.image.width, 500);
        assert.equal(shot.image.height, 250);
        assert.equal(shot.image.inline, true);
        assert.deepEqual(fs.readFileSync(shot.image.path), png);
        assert.ok(env.fake.calls.some((call) => call.message === "focus-camera"));
        const pathOnly = await env.ok("cocos_capture", { inline: false });
        assert.equal(pathOnly.image.inline, undefined);
    } finally {
        env.close();
    }
});

/** 场景进程里游戏相机截图用到的 cc：两台游戏相机（一台跟随 Canvas）、一台挂在 DontSave 节点下的编辑器相机，设计分辨率 4×2。 */
function fakeGameCc() {
    const DontSave = 8;
    class Camera {}
    class Canvas {}
    class RenderTexture {
        reset({ width, height }) {
            this.width = width;
            this.height = height;
            this.destroyed = false;
        }
        // 行自下而上：第 0 行是画面最下面一行，每个像素的 R 记行号
        readPixels() {
            const pixels = new Uint8Array(this.width * this.height * 4);
            for (let row = 0; row < this.height; row++) for (let x = 0; x < this.width; x++) pixels.set([row, 0, 0, 255], (row * this.width + x) * 4);
            return pixels;
        }
        destroy() {
            this.destroyed = true;
        }
    }
    const node = (name, parent, flags = 0) => ({ name, parent, _objFlags: flags, getPathInHierarchy: () => (parent ? parent.name + "/" : "") + name });
    const camera = (name, parent, extra) => Object.assign(new Camera(), { node: node(name, parent), enabledInHierarchy: true, priority: 0, targetTexture: null, orthoHeight: 999 }, extra);
    const canvasNode = node("Canvas", null);
    const uiCamera = camera("Camera", canvasNode, { priority: 5 });
    const mainCamera = camera("Main Camera", null, { orthoHeight: 10 });
    const editorCamera = camera("Editor Camera", node("Editor Scene Background", null, DontSave));
    const canvas = Object.assign(new Canvas(), { cameraComponent: uiCamera, alignCanvasWithScreen: true });
    const seen = [];
    const handlers = new Set();
    const director = {
        getScene: () => ({ getComponentsInChildren: (type) => (type === Camera ? [uiCamera, editorCamera, mainCamera] : type === Canvas ? [canvas] : []) }),
        on: (event, fn) => handlers.add(fn),
        off: (event, fn) => handlers.delete(fn),
        tick: () => {},
    };
    const cc = { Object: { Flags: { DontSave, EditorOnly: 16 } }, Camera, Canvas, RenderTexture, director, Director: { EVENT_AFTER_DRAW: "after-draw" }, view: { getDesignResolutionSize: () => ({ width: 4, height: 2 }) } };
    const cce = {
        Engine: {
            repaintInEditMode: () => {
                // 渲染时记下每台相机的目标和正交高度
                seen.push([uiCamera, mainCamera, editorCamera].map((cam) => [cam.node.name, cam.targetTexture ? `${cam.targetTexture.width}x${cam.targetTexture.height}` : null, cam.orthoHeight]));
                setTimeout(() => handlers.forEach((fn) => fn()), 1);
            },
        },
    };
    const document = {
        createElement: () => {
            const target = { width: 0, height: 0, ops: [] };
            target.getContext = () => ({
                createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
                putImageData: (image) => target.ops.push(["put", Array.from(image.data.filter((_, i) => i % (image.width * 4) === 0))]),
                fillRect: () => target.ops.push(["fill", target.getContext.fillStyle]),
                drawImage: () => target.ops.push(["draw"]),
                set fillStyle(value) {
                    target.getContext.fillStyle = value;
                },
            });
            target.toDataURL = () => "data:image/png;base64," + Buffer.from(JSON.stringify(target.ops)).toString("base64");
            return target;
        },
    };
    return { cc, cce, document, seen, cameras: { uiCamera, mainCamera, editorCamera } };
}

test("cocos_capture view game renders the game cameras at the design resolution and restores them", async () => {
    const env = await setup();
    const game = fakeGameCc();
    const saved = { cc: globalThis.cc, cce: globalThis.cce, document: globalThis.document };
    Object.assign(globalThis, { cc: game.cc, cce: game.cce, document: game.document });
    try {
        const shot = await env.ok("cocos_capture", { view: "game", scale: 2, background: "#102030" });
        assert.deepEqual([shot.image.width, shot.image.height, shot.image.inline], [8, 4, true]);
        assert.deepEqual(shot.image.designResolution, { width: 4, height: 2 });
        assert.deepEqual(shot.image.cameras, ["Main Camera", "Canvas/Camera"], "editor cameras are left out; lower priority renders first");
        // 渲染时两台游戏相机都画到 8×4 的贴图上，跟随 Canvas 的相机正交高度是设计高度的一半，编辑器相机不动
        assert.deepEqual(game.seen[0], [["Camera", "8x4", 1], ["Main Camera", "8x4", 10], ["Editor Camera", null, 999]]);
        const { uiCamera, mainCamera } = game.cameras;
        assert.deepEqual([uiCamera.targetTexture, uiCamera.orthoHeight, mainCamera.targetTexture], [null, 999, null]);
        // 底色先铺，画面后叠；行序翻成自上而下
        const ops = JSON.parse(fs.readFileSync(shot.image.path, "utf8"));
        assert.deepEqual(ops, [["fill", "#102030"], ["draw"]]);
        const plain = JSON.parse(fs.readFileSync((await env.ok("cocos_capture", { view: "game", maxWidth: 64 })).image.path, "utf8"));
        assert.deepEqual(plain, [["put", [1, 0]]], "first output row is the texture's top row");
        assert.equal((await env.ok("cocos_capture", { view: "game", scale: 4, maxWidth: 64 })).image.width, 16);
        assert.equal((await env.err("cocos_capture", { view: "game", focus: "Canvas/Title" })).code, "invalid_params");
        assert.equal((await env.err("cocos_capture", { scale: 2 })).code, "invalid_params");
        uiCamera.enabledInHierarchy = false;
        mainCamera.enabledInHierarchy = false;
        assert.equal((await env.err("cocos_capture", { view: "game" })).code, "conflict");
    } finally {
        Object.assign(globalThis, saved);
        env.close();
    }
});

test("cocos_asset import brings in files and folders from outside, checks every target first and sets the image type", async () => {
    const env = await setup();
    const outside = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "cocos-mcp-import-"));
    const join = (...parts) => require("node:path").join(outside, ...parts);
    fs.mkdirSync(join("ui", "sub"), { recursive: true });
    fs.writeFileSync(join("ui", "a.png"), "png");
    fs.writeFileSync(join("ui", "a.png.meta"), "{}");
    fs.writeFileSync(join("ui", "sub", "b.png"), "png");
    fs.writeFileSync(join("ui", "data.json"), "{}");
    try {
        const folder = await env.ok("cocos_asset", { action: "import", source: join("ui"), url: "db://assets/art/ui", imageType: "sprite-frame" });
        assert.equal(folder.asset.url, "db://assets/art/ui");
        assert.equal(folder.files, 3, ".meta files beside the source are not counted");
        assert.deepEqual(folder.imageType, { type: "sprite-frame", changed: 2 });
        assert.ok(env.fake.assets.has("db://assets/art/ui/sub/b.png/spriteFrame"), "waits until the sprite frame exists");

        // 目标已存在：先查出来报冲突，不去碰 Creator 的覆盖对话框
        const taken = await env.err("cocos_asset", { action: "import", source: join("ui"), url: "db://assets/art/ui" });
        assert.equal(taken.code, "conflict");
        assert.match(taken.message, /5 target\(s\) already exist: db:\/\/assets\/art\/ui, db:\/\/assets\/art\/ui\/a.png/);
        assert.equal(env.fake.state.importDialog, undefined);
        assert.equal((await env.ok("cocos_asset", { action: "import", source: join("ui"), url: "db://assets/art/ui", overwrite: true })).overwritten, 5);

        const one = await env.ok("cocos_asset", { action: "import", source: join("ui", "a.png"), url: "db://assets/art/icon.png", imageType: "sprite-frame" });
        assert.ok(one.asset.subAssets.some((sub) => sub.name === "spriteFrame"), "a single image comes back with its sprite frame");
        assert.equal((await env.err("cocos_asset", { action: "import", source: "relative/a.png", url: "db://assets/x.png" })).code, "invalid_params");
        assert.equal((await env.err("cocos_asset", { action: "import", source: join("nope.png"), url: "db://assets/x.png" })).code, "not_found");
        const inside = require("node:path").join(env.project, "assets", "in.png");
        fs.mkdirSync(require("node:path").dirname(inside), { recursive: true });
        fs.writeFileSync(inside, "png");
        assert.match((await env.err("cocos_asset", { action: "import", source: inside, url: "db://assets/x.png" })).message, /already in the project; use copy or move/);
        assert.equal((await env.err("cocos_asset", { action: "copy", source: "db://assets/main.scene", url: "db://assets/y.scene", imageType: "texture" })).code, "invalid_params");
    } finally {
        fs.rmSync(outside, { recursive: true, force: true });
        env.close();
    }
});
