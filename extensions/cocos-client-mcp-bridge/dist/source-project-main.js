/* 源工程主进程：启动编辑器桥，把 Creator 广播转给守护进程。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createBridge } = require("./bridge-client");

const PROJECT_ROOT = path.resolve(__dirname, "../../..");
let bridge = null;

function forward(name) {
    return function (...args) {
        if (bridge) bridge.emit(name, args.length ? safeArgs(args) : undefined);
    };
}

function safeArgs(args) {
    try {
        return JSON.parse(JSON.stringify(args)).slice(0, 4);
    } catch {
        return undefined;
    }
}

function assetEvent(kind) {
    return function (uuid, info) {
        if (bridge) bridge.onAssetEvent(kind, uuid, info);
    };
}

/**
 * Creator 主进程的 console 同时写到进程的 stdout/stderr。用不接输出的方式启动 Creator、启动它的终端又先退出时，
 * 写入会得到 EPIPE；流上没有 error 监听时这是未捕获异常，会拖垮整个 Creator。桥自己会写日志，cocos_exec 收集的输出也照常转给 console，
 * 所以在桥加载期间给两个流挂一个只吞 EPIPE 的监听：输出丢掉，进程不崩。其他错误照旧在下一轮抛出（流上只有这一个监听时），不改变原有行为。
 */
function guardBrokenPipe(stream) {
    if (!stream || typeof stream.on !== "function") return () => {};
    const listener = (error) => {
        if (error && error.code === "EPIPE") return;
        if (stream.listenerCount("error") === 1) process.nextTick(() => { throw error; });
    };
    stream.on("error", listener);
    return () => stream.removeListener("error", listener);
}

let releaseGuards = [];

module.exports = {
    guardBrokenPipe,
    load() {
        releaseGuards = [guardBrokenPipe(process.stdout), guardBrokenPipe(process.stderr)];
        const editor = globalThis.Editor;
        const projectPath = (editor && editor.Project && editor.Project.path) || PROJECT_ROOT;
        bridge = createBridge({
            Editor: globalThis.Editor,
            projectPath,
            toolsDir: fs.existsSync(path.join(__dirname, "lib", "discovery.js")) ? __dirname : path.join(PROJECT_ROOT, "tools", "cocos-mcp"),
            requireFn: require,
        });
        bridge.start();
    },
    unload() {
        if (bridge) bridge.stop();
        bridge = null;
        for (const release of releaseGuards) release();
        releaseGuards = [];
    },
    methods: {
        onCompileStart: forward("programming:compile-start"),
        onCompiled: forward("programming:compiled"),
        onPackBuildEnd: forward("programming:pack-build-end"),
        onAssetDbReady: forward("asset-db:ready"),
        onAssetDbClose: forward("asset-db:close"),
        onRefreshFinish: forward("asset-db:refresh-finish"),
        onSceneReady: forward("scene:ready"),
        onSceneClose: forward("scene:close"),
        onAssetChange: assetEvent("change"),
        onAssetAdd: assetEvent("add"),
        onAssetDelete: assetEvent("delete"),
        queryBridgeState() {
            return bridge ? { connected: bridge.connected, state: bridge.state } : { connected: false };
        },
    },
};
