#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { connect } = require("./mcp-client");
const { resolveEngineRoot } = require("../tools/cocos-mcp/headless/engine");

const source = path.resolve(__dirname, "../examples/cloud-rail");
const scene = "assets/CloudRail.scene";
const prefab = "assets/Board.prefab";
const clip = "assets/CameraPan.anim";
const camera = "Canvas/Camera";
const files = [
    "package.json", "settings/v2/packages/project.json", scene, `${scene}.meta`,
    prefab, `${prefab}.meta`, "assets/cloud-rail.png", "assets/cloud-rail.png.meta",
];
const usage = "node scripts/project-tour.js [--engine <Creator 3.8.8 engine folder>] [--lang zh|en]";

function hash(file) {
    return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function snapshot(root) {
    return Object.fromEntries(files.map(file => [file, hash(path.join(root, file))]));
}

async function inspectScene(client) {
    const target = `db://${scene}`;
    const tree = await client.call("cocos_query", { kind: "tree", target });
    assert.equal(tree.nodes.length, tree.total);
    const board = tree.nodes.find(node => node.path === "Canvas/Board");
    assert.ok(board?.prefab, "Expected a Prefab instance at Canvas/Board");
    const node = await client.call("cocos_query", { kind: "node", target, node: camera, components: ["cc.Camera"] });
    assert.ok(node.components.some(component => component.type === "cc.Camera" && component.enabled));
    return { nodes: tree.total, position: node.position, prefabId: board.prefab };
}

async function panCamera(client, project, start) {
    const url = `db://${clip}`;
    const animation = (op, params) => client.call("cocos_animation", { op, params });
    // The track is relative to Canvas. Sample the file's curves without attaching a player.
    const created = await animation("clip_create", {
        url, sample: 30, duration: 30,
        ops: [{ op: "set_keys", node: "Camera", property: "position", keys: [
            { frame: 0, value: start, easing: "quad_out" },
            { frame: 30, value: { ...start, x: start.x + 120 } },
        ] }],
    });
    assert.equal(created.created, url);
    const file = path.join(project, clip);
    const original = hash(file);
    const info = await animation("clip_info", { clip: url });
    assert.equal(info.uuid, null);
    assert.equal(info.sample, 30);
    assert.equal(info.frames, 30);
    assert.equal(info.tracks.length, 1);
    const positions = [];
    for (const frame of [0, 15, 30]) {
        const at = await animation("value_at", { clip: url, frame, node: "Camera", property: "position" });
        assert.equal(at.values.length, 1);
        positions.push(at.values[0].value);
    }
    assert.deepEqual(positions, [start, { ...start, x: 90 }, { ...start, x: 120 }]);
    assert.equal(hash(file), original);
    assert.equal(fs.existsSync(`${file}.meta`), false);
    return positions;
}

async function tour(project, engine, say) {
    const baseline = snapshot(project);
    const boardId = JSON.parse(fs.readFileSync(path.join(project, `${prefab}.meta`))).uuid;
    const open = () => connect(project, engine, "core,animation,text");
    let client = await open();
    try {
        const before = await inspectScene(client);
        assert.equal(before.prefabId, boardId);
        assert.deepEqual(before.position, { x: 0, y: 0, z: 1000 });
        say(`1/6  CloudRail.scene · ${before.nodes} nodes · ${camera} at (0, 0, 1000)`,
            `1/6  CloudRail.scene · ${before.nodes} 个节点 · ${camera} 位于 (0, 0, 1000)`);

        const positions = await panCamera(client, project, before.position);
        const xs = positions.map(p => p.x).join(" → ");
        say(`2/6  CameraPan.anim · 30 fps · frames 0/15/30 · x = ${xs}`,
            `2/6  CameraPan.anim · 30 帧/秒 · 第 0/15/30 帧 · x = ${xs}`);

        const edit = {
            backend: "headless", target: `db://${scene}`,
            ops: [{ op: "set", node: camera, props: { position: positions[1] } }],
        };
        const dry = await client.call("cocos_edit", { ...edit, dryRun: true });
        assert.ok(dry.changed && dry.dryRun && dry.saved === false);
        assert.equal(dry.sourceSha256, baseline[scene]);
        assert.deepEqual(snapshot(project), baseline);
        say("3/6  Dry run · set the camera to frame 15 · 0 files changed",
            "3/6  试跑 · 把相机移到第 15 帧的位置 · 改动 0 个文件");

        const saved = await client.call("cocos_edit", { ...edit, expectedSha256: dry.sourceSha256 });
        assert.equal(saved.saved, true);
        const first = client.pid;
        await client.stop();
        client = null;
        client = await open();
        assert.notEqual(client.pid, first);
        const after = await inspectScene(client);
        assert.deepEqual(after, { ...before, position: positions[1] });
        say(`4/6  Saved and reopened in a fresh process · ${camera}.x = ${after.position.x} · Board linked`,
            `4/6  保存后用新进程回读 · ${camera}.x = ${after.position.x} · Board 实例关联正确`);

        const found = await client.call("cocos_text", {
            op: "find", params: { pattern: "db://assets/**", contains: "NEW", components: ["Label"] },
        });
        assert.equal(found.scanned, 2);
        assert.equal(found.matches.length, 4);
        for (const [file, root] of [[prefab, "Board"], [scene, "Canvas/Board"]]) {
            const matches = found.matches.filter(row => row.url === `db://${file}` && row.text === "NEW");
            assert.deepEqual(matches.map(row => row.path).sort(), [`${root}/Gifts/Badge`, `${root}/Tickets/Badge`]);
        }
        say(`5/6  Found NEW at ${found.matches.length} paths · Tickets and Gifts in Board.prefab and CloudRail.scene`,
            `5/6  查找 NEW · Board.prefab 和 CloudRail.scene 中的 Tickets、Gifts，共 ${found.matches.length} 条路径`);

        const check = await client.call("cocos_query", { kind: "check", pattern: "db://assets/**" });
        assert.equal(check.checked, 2);
        assert.equal(check.counts.identical, check.checked);
        assert.deepEqual(check.problems, []);
        // Compare the complete scene independently, including instance overrides and other nodes.
        const expected = JSON.parse(fs.readFileSync(path.join(source, scene)));
        const cameraNode = expected.find(row => row.__type__ === "cc.Node" && row._name === "Camera");
        cameraNode._lpos.x = positions[1].x;
        const actual = JSON.parse(fs.readFileSync(path.join(project, scene)));
        assert.deepEqual(actual, expected, "Expected only the camera's local x position to change");
        assert.deepEqual(snapshot(project), { ...baseline, [scene]: hash(path.join(project, scene)) });
        say(`6/6  Scene and Prefab round-trip · ${check.checked}/2 match · 0 missing scripts or assets`,
            `6/6  场景和预制体回存一致 · ${check.checked}/2 通过 · 缺失脚本和资源 0 项`);
    } finally {
        if (client) await client.stop();
    }
}

async function main() {
    const { values } = parseArgs({ options: {
        engine: { type: "string" }, lang: { type: "string", default: "en" }, help: { type: "boolean", short: "h" },
    } });
    if (values.help) return console.log(usage);
    if (!["zh", "en"].includes(values.lang)) throw new Error(usage);
    const say = (en, zh) => console.log(values.lang === "zh" ? zh : en);
    const start = performance.now();
    let engine;
    try {
        engine = resolveEngineRoot(source, { engineRoot: values.engine });
        assert.equal(JSON.parse(fs.readFileSync(path.join(engine.root, "package.json"))).version, "3.8.8");
    } catch {
        throw new Error(values.lang === "zh" ? "请用 --engine 或 COCOS_MCP_ENGINE_ROOT 指向 Creator 3.8.8 的 resources/resources/3d/engine 目录。"
            : "Point --engine or COCOS_MCP_ENGINE_ROOT to Creator 3.8.8's resources/resources/3d/engine folder.");
    }
    const original = snapshot(source);
    const temp = fs.realpathSync.native(os.tmpdir());
    const project = fs.mkdtempSync(path.join(temp, "cloud-rail-tour-"));
    try {
        for (const file of files) {
            const dest = path.join(project, file);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(path.join(source, file), dest, fs.constants.COPYFILE_EXCL);
        }
        assert.deepEqual(snapshot(project), original);
        say("Cloud Rail · Starting local MCP on a temporary copy…", "Cloud Rail · 正在临时工程副本中启动本地 MCP…");
        await tour(project, engine.root, say);
    } finally {
        assert.equal(fs.realpathSync.native(project), project);
        assert.equal(path.dirname(project), temp);
        assert.match(path.basename(project), /^cloud-rail-tour-[a-zA-Z0-9]{6}$/);
        assert.ok(!fs.existsSync(path.join(project, "temp/cocos-mcp/daemon.json")), "Stop the project daemon before cleanup");
        await fs.promises.rm(project, { recursive: true, maxRetries: 5, retryDelay: 150 });
        assert.deepEqual(snapshot(source), original, "Check the Cloud Rail source files");
    }
    const time = ((performance.now() - start) / 1000).toFixed(2);
    say(`PASS  ${time}s · ${files.length} original files verified · Creator 3.8.8 headless`,
        `PASS  ${time}s · ${files.length} 个原文件哈希一致 · Creator 3.8.8 无头模式`);
    say('Try this in a connected project · “Call cocos_status, then list cameras in my saved scenes. Read only.”',
        '接入自己的工程后，可以问 AI “先调 cocos_status，再列出已保存场景里的相机。只读。”');
}

main().catch(error => {
    console.error(`[project-tour] ${error.message}`);
    process.exitCode = 1;
});
