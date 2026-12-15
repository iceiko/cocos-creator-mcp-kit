/* 编辑器桥核心：连接本工程的 Cocos MCP 守护进程，提供执行代码、转发 Editor.Message、上报状态和事件。
 * 只依赖注入的 Editor 对象，便于在纯 Node 测试中使用。 */
"use strict";

const path = require("node:path");
const { executeCode, serializeResult } = require("./result-serializer");

const BRIDGE_VERSION = require("../package.json").version;
const POLL_MS = 2000;
const SCRIPT_IMPORTERS = new Set(["typescript", "javascript"]);

function withTimeout(promise, timeoutMs, label) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(Object.assign(new Error(`${label} timed out after ${timeoutMs}ms`), { code: "timeout", retryable: true, isCocosMcpWire: true })), timeoutMs);
        }),
    ]).finally(() => clearTimeout(timer));
}

const MAX_MESSAGE_BYTES = 32 * 1024 * 1024;

/** Editor.Message 的返回值本身是可克隆的数据：能直接转 JSON 就原样返回，否则走带限制的序列化。 */
function passThrough(value) {
    if (value === undefined) return null;
    try {
        const text = JSON.stringify(value);
        if (text === undefined) return null;
        if (text.length <= MAX_MESSAGE_BYTES) return JSON.parse(text);
    } catch {
        // 有循环引用等情况
    }
    return serializeResult(value, { maxBytes: 4 * 1024 * 1024 }).value;
}

/**
 * @param {{Editor: any, projectPath: string, toolsDir: string, requireFn?: NodeRequire, logger?: Console, pollMs?: number}} options
 */
function createBridge(options) {
    const Editor = options.Editor;
    const logger = options.logger || console;
    const toolsDir = options.toolsDir;
    const { connectDaemon } = require(path.join(toolsDir, "lib", "discovery"));
    const projectPath = options.projectPath;
    const pollMs = options.pollMs || POLL_MS;
    const state = { compiling: false, lastCompile: undefined, assetDbReady: undefined, sceneReady: undefined, compileStartedAt: undefined };
    let peer = null;
    let connecting = false;
    let timer = null;
    let stopped = false;
    let everConnected = false;

    function helloPayload() {
        return {
            role: "bridge",
            projectPath,
            pid: process.pid,
            creatorVersion: Editor.App && Editor.App.version,
            bridgeVersion: BRIDGE_VERSION,
            state: { compiling: state.compiling, lastCompile: state.lastCompile, assetDbReady: state.assetDbReady, sceneReady: state.sceneReady },
        };
    }

    async function editorRequest(target, message, args, timeoutMs) {
        return withTimeout(Promise.resolve(Editor.Message.request(target, message, ...(args || []))), timeoutMs, `${target}/${message}`);
    }

    async function exec({ target, code, timeoutMs, returnLogs, limits }) {
        let reply;
        if (target === "main") {
            reply = await executeCode({ code, timeoutMs, returnLogs, limits, scope: { Editor, require: options.requireFn || require } });
        } else if (target === "scene") {
            reply = await editorRequest(
                "scene",
                "execute-scene-script",
                [{ name: "cocos-client-mcp-bridge", method: "exec", args: [{ code, timeoutMs, returnLogs, limits }] }],
                (timeoutMs || 60000) + 5000,
            );
            if (!reply || typeof reply !== "object") {
                throw Object.assign(new Error("scene process returned no result (scene not ready or reloading)"), { code: "editor_busy", retryable: true, retryAfterMs: 2000, isCocosMcpWire: true });
            }
        } else {
            throw Object.assign(new Error(`unknown exec target ${target}`), { code: "invalid_params", isCocosMcpWire: true });
        }
        if (!reply.ok) {
            throw Object.assign(new Error(reply.error ? `${reply.error.name}: ${reply.error.message}` : "exec failed"), {
                code: reply.error && reply.error.name === "TimeoutError" ? "timeout" : "exec_failed",
                isCocosMcpWire: true,
                details: { error: reply.error, logs: reply.logs, durationMs: reply.durationMs },
            });
        }
        return { value: reply.value, truncated: reply.truncated, logs: reply.logs && reply.logs.length ? reply.logs : undefined, durationMs: reply.durationMs };
    }

    async function liveState() {
        const ask = async (target, message, args) => {
            try {
                return { ok: true, value: await editorRequest(target, message, args, 1500) };
            } catch (error) {
                return { ok: false, error: error.message };
            }
        };
        const [assetDb, sceneReady, dirty, currentScene, mode] = await Promise.all([
            ask("asset-db", "query-ready"),
            ask("scene", "query-is-ready"),
            ask("scene", "query-dirty"),
            ask("scene", "query-current-scene"),
            ask("scene", "query-scene-mode"),
        ]);
        const live = {};
        if (assetDb.ok) live.assetDbReady = Boolean(assetDb.value);
        if (sceneReady.ok) live.sceneReady = Boolean(sceneReady.value);
        if (dirty.ok) live.dirty = Boolean(dirty.value);
        if (mode.ok && mode.value) live.mode = mode.value;
        if (currentScene.ok && currentScene.value) {
            live.currentScene = { uuid: currentScene.value };
            const url = await ask("asset-db", "query-url", [currentScene.value]);
            if (url.ok && url.value) live.currentScene.url = url.value;
        }
        live.compiling = state.compiling;
        return live;
    }

    async function onRequest(method, params) {
        switch (method) {
            case "ping":
                return { pong: true };
            case "exec":
                return exec(params || {});
            case "message": {
                const { target, message, args, timeoutMs } = params || {};
                const value = await editorRequest(target, message, args, timeoutMs || 60000);
                return passThrough(value);
            }
            case "state":
                return liveState();
            default:
                throw Object.assign(new Error(`unknown bridge method ${method}`), { code: "not_found", isCocosMcpWire: true });
        }
    }

    function emit(name, args) {
        const at = Date.now();
        if (name === "programming:compile-start") {
            state.compiling = true;
            state.compileStartedAt = at;
        } else if (name === "programming:compiled") {
            state.compiling = false;
            state.lastCompile = { startedAt: state.compileStartedAt, endedAt: at };
        } else if (name === "asset-db:ready") {
            state.assetDbReady = true;
        } else if (name === "asset-db:close") {
            state.assetDbReady = false;
        } else if (name === "scene:ready") {
            state.sceneReady = true;
        } else if (name === "scene:close") {
            state.sceneReady = false;
        }
        if (peer && !peer.closed) peer.notify("event", { name, at, args });
    }

    /** 资源变化只上报脚本，避免刷屏。 */
    function onAssetEvent(kind, uuid, info) {
        const importer = info && info.importer;
        if (!SCRIPT_IMPORTERS.has(importer)) return;
        emit("asset-db:asset-change", { kind, uuid, importer, url: info.url, path: info.file });
    }

    async function tryConnect() {
        if (stopped || connecting || (peer && !peer.closed)) return;
        connecting = true;
        try {
            const connection = await connectDaemon(projectPath, helloPayload(), { timeoutMs: 2000, requestHandler: onRequest });
            if (!connection || stopped) {
                if (connection) connection.peer.close();
                return;
            }
            peer = connection.peer;
            peer.setRequestHandler(onRequest);
            peer.on("socket-error", () => {});
            peer.on("notification", (method) => {
                if (method === "replaced") logger.log("[cocos-client-mcp-bridge] replaced by a newer bridge connection");
            });
            peer.once("close", () => {
                if (!stopped) logger.log("[cocos-client-mcp-bridge] daemon connection closed; will reconnect");
                peer = null;
            });
            logger.log(`[cocos-client-mcp-bridge] connected to daemon pid ${connection.info.pid}${everConnected ? " (reconnected)" : ""}`);
            everConnected = true;
        } catch (error) {
            logger.warn(`[cocos-client-mcp-bridge] connect failed: ${error.message}`);
        } finally {
            connecting = false;
        }
    }

    function start() {
        stopped = false;
        tryConnect();
        timer = setInterval(tryConnect, pollMs);
        if (timer.unref) timer.unref();
    }

    function stop() {
        stopped = true;
        clearInterval(timer);
        if (peer) peer.close();
        peer = null;
    }

    return {
        start,
        stop,
        emit,
        onAssetEvent,
        get connected() {
            return Boolean(peer && !peer.closed);
        },
        state,
        onRequest,
    };
}

module.exports = { createBridge, BRIDGE_VERSION };
