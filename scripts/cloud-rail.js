#!/usr/bin/env node
"use strict";

// Exercise the public CLI against a private copy of the same scene shown in the README.
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { setTimeout: delay } = require("node:timers/promises");
const { parseArgs, promisify } = require("node:util");
const { isProcessAlive } = require("../tools/cocos-mcp/lib/discovery");

const execute = promisify(execFile);
const source = path.resolve(__dirname, "../examples/cloud-rail");
const cli = path.resolve(__dirname, "../tools/cocos-mcp/cli.js");
const prefab = "assets/Board.prefab";
const scene = "db://assets/CloudRail.scene";
const files = [
    "package.json", "settings/v2/packages/project.json",
    prefab, `${prefab}.meta`, "assets/CloudRail.scene", "assets/CloudRail.scene.meta",
    "assets/cloud-rail.png", "assets/cloud-rail.png.meta",
];
const original = { string: "NEW", color: "#88eedb" };
const sale = { string: "SALE", color: "#ffbd39" };

// This is a recorded editor result, not an expected width on every platform.
const recordedCreatorWidth = 93.3447265625;

function ticketWidth(project) {
    const items = JSON.parse(fs.readFileSync(path.join(project, prefab), "utf8"));
    const badge = items.find((item) => item.__type__ === "cc.Node" && item._name === "Badge"
        && items[item._parent?.__id__]?._name === "Tickets");
    const transform = badge?._components.map((ref) => items[ref.__id__]).find((item) => item.__type__ === "cc.UITransform");
    const width = transform?._contentSize?.width;
    assert(Number.isFinite(width), "Expected a saved width on Board/Tickets/Badge");
    return width;
}

function snapshot(project) {
    const hashes = {};
    for (const file of fs.readdirSync(project, { recursive: true, withFileTypes: true })) {
        const absolute = path.join(file.parentPath, file.name);
        const relative = path.relative(project, absolute).split(path.sep).join("/");
        if (relative.startsWith("temp/") || file.isDirectory()) continue;
        assert(file.isFile(), `Unexpected entry ${relative}`);
        hashes[relative] = createHash("sha256").update(fs.readFileSync(absolute)).digest("hex");
    }
    return hashes;
}

function difference(before, after) {
    const names = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...names].filter((name) => before[name] !== after[name]);
}

async function run(project, engine) {
    let daemonPid;
    async function request(...args) {
        const command = [cli, ...args, "--project", project];
        if (engine) command.push("--engine", engine);
        let response;
        try {
            response = await execute(process.execPath, command, { timeout: 150000, windowsHide: true });
        } catch (error) {
            if (!error.stdout) throw error;
            response = error;
        }
        const result = JSON.parse(response.stdout);
        if (result.error) throw new Error(`${args[1]} ${result.error.code} ${result.error.message}`);
        assert.notEqual(result.status, "running", `The operation still has a running job ${result.jobId}`);
        return result;
    }

    const call = (tool, args) => request("call", tool, JSON.stringify({ ...args, waitMs: 110000 }));
    async function start() {
        const { daemon, editor, headless } = await call("cocos_status", { live: false });
        assert.equal(daemon.projectDir, project);
        daemonPid = daemon.pid;
        assert.equal(editor.state, "offline");
        if (!headless.available) throw new Error(headless.reason);
        return daemon.pid;
    }

    async function stop() {
        const marker = path.join(project, "temp/cocos-mcp/daemon.json");
        if (!fs.existsSync(marker) && !daemonPid) return;
        await request("stop");
        for (let tries = 0; tries < 60; tries++) {
            // The daemon unpublishes its discovery file before releasing its
            // working directory. On Windows both must happen before cleanup.
            if (!fs.existsSync(marker) && !isProcessAlive(daemonPid)) {
                daemonPid = undefined;
                return;
            }
            await delay(100);
        }
        throw new Error("Timed out while stopping the Cloud Rail daemon");
    }

    async function edit(props) {
        const saved = await call("cocos_edit", {
            backend: "headless",
            target: `db://${prefab}`,
            ops: [{ op: "set", node: "Board/Tickets/Badge", component: "cc.Label", props }],
        });
        assert.equal(saved.saved, true);
    }

    async function readBadge(parent) {
        const node = `Canvas/Board/${parent}/Badge`;
        const result = await call("cocos_query", { kind: "node", target: scene, node, components: ["cc.Label"] });
        const label = result.components.find((component) => component.type === "cc.Label");
        assert(label, `Missing cc.Label at ${node}`);
        const { string, color } = label.props;
        assert.equal(color.a, 255, `Unexpected alpha at ${node}`);
        return { string, color: "#" + [color.r, color.g, color.b].map((n) => n.toString(16).padStart(2, "0")).join("") };
    }

    const baseline = snapshot(project);
    const { uuid } = JSON.parse(fs.readFileSync(path.join(project, `${prefab}.meta`)));
    assert(uuid, "Board.prefab.meta is missing its UUID");
    async function verify(expected) {
        const tree = await call("cocos_query", { kind: "tree", target: scene });
        const board = tree.nodes.find((node) => node.path === "Canvas/Board");
        assert.equal(board?.prefab, uuid, "Check the Canvas/Board Prefab link");
        const tickets = await readBadge("Tickets");
        const gifts = await readBadge("Gifts");
        assert.deepEqual(tickets, expected, "Check the Tickets badge in CloudRail.scene");
        assert.deepEqual(gifts, original, "Check the Gifts badge in CloudRail.scene");
        const current = snapshot(project);
        const changed = difference(baseline, current);
        assert.deepEqual(changed, expected.string === "SALE" ? [prefab] : []);
        return { tickets, gifts, ticketWidth: ticketWidth(project), changed, sha256: current[prefab] };
    }

    try {
        const first = await start();
        const before = await verify(original);
        console.error("Found two NEW badges. Updating Board/Tickets/Badge and restarting the project daemon.");
        await edit(sale);
        await stop();
        const second = await start();
        assert.notEqual(first, second, "Expected a fresh project daemon");
        const after = await verify(sale);
        const layout = {
            recordedCreatorWidth,
            headlessWidth: after.ticketWidth,
            note: "Creator 3.8.8 remeasured SALE in the recorded example. Check auto-sized text in Creator before approving the layout.",
        };
        console.error(`Tickets width: headless ${after.ticketWidth}, recorded Creator ${recordedCreatorWidth}. ${layout.note}`);
        console.error("Read SALE on Tickets and NEW on Gifts. Restoring Tickets and checking file hashes.");
        await edit(original);
        const restored = await verify(original);
        return { files: files.length, uuid, restarted: true, before, after, restored, layout };
    } finally {
        await stop();
    }
}

async function main() {
    const { values } = parseArgs({ options: { engine: { type: "string" }, help: { type: "boolean", short: "h" } } });
    if (values.help) {
        console.log("Usage: node scripts/cloud-rail.js [--engine <Creator 3.8.8 engine directory>]\nYou can also set COCOS_MCP_ENGINE_ROOT.");
        return;
    }
    const temp = fs.realpathSync.native(os.tmpdir());
    const project = fs.mkdtempSync(path.join(temp, "cloud-rail-"));
    console.error(`Testing a copy of Cloud Rail at ${project}`);
    try {
        // Exclude editor caches and the original project's daemon discovery file.
        for (const file of files) {
            const target = path.join(project, file);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.copyFileSync(path.join(source, file), target, fs.constants.COPYFILE_EXCL);
        }
        const result = await run(project, values.engine);
        assert.equal(fs.realpathSync.native(project), project);
        assert.equal(path.dirname(project), temp);
        await fs.promises.rm(project, { recursive: true, maxRetries: 5, retryDelay: 150 });
        console.log(JSON.stringify(result, null, 2));
    } catch (error) {
        console.error(`Inspect the temporary copy at ${project}`);
        throw error;
    }
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
