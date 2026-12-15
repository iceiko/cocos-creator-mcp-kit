/* 测试公用：临时工程目录、守护进程与桥的启动、轮询等待。 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDaemon } = require("../lib/daemon");
const { connectDaemon } = require("../lib/discovery");
const { allowedToolNames } = require("../lib/surface");

const TOOL_ROOT = path.resolve(__dirname, "..");
const PROJECT_ROOT = path.resolve(TOOL_ROOT, "../..");
const { createBridge } = require(path.join(PROJECT_ROOT, "extensions/cocos-client-mcp-bridge/dist/bridge-client"));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeProject() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cocos-mcp-test-"));
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "fixture", creator: { version: "3.8.8" } }));
    fs.mkdirSync(path.join(dir, "assets"));
    return fs.realpathSync.native(dir);
}

async function until(predicate, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await predicate()) return;
        await sleep(20);
    }
    throw new Error("condition not met in time");
}

/** 用假的 Editor 对象启动编辑器桥。 */
function startBridge(projectDir, Editor, extra = {}) {
    const quiet = { log() {}, warn() {}, error() {} };
    const bridge = createBridge(Object.assign({ Editor, projectPath: projectDir, toolsDir: TOOL_ROOT, logger: quiet, pollMs: 50 }, extra));
    bridge.start();
    return bridge;
}

async function startDaemon(projectDir, extra = {}, clientEnv = {}) {
    // 默认不去查本机的 Creator 进程（要起一个系统命令）；要测离线原因的用例自己传 creatorProbe
    const daemon = createDaemon(Object.assign({ projectDir, codeHash: "test", startupGraceMs: 0, creatorProbe: async () => null }, extra));
    await daemon.start();
    const front = await connectDaemon(projectDir, { role: "front", client: "test", allowedTools: allowedToolNames(clientEnv) });
    const call = async (name, args) => front.peer.request("tools/call", { name, arguments: args }, 60000);
    return { daemon, front, call };
}

module.exports = { TOOL_ROOT, PROJECT_ROOT, sleep, makeProject, until, startBridge, startDaemon };
