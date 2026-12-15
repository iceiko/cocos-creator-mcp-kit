/* 守护进程一侧的编辑器桥连接：在线状态、事件序列、编译跟踪，以及“编辑器不在线”的快速失败。 */
"use strict";

const { EventEmitter } = require("node:events");
const { CocosMcpError, ERROR_CODES } = require("./errors");

/** 桥断开后这么久之内，视为编辑器在重启或重载。 */
const RELOAD_WINDOW_MS = 3 * 60 * 1000;
const MAX_EVENTS = 500;
/** 桥每 2 秒检查一次守护进程，留出两个周期多一点。 */
const STARTUP_GRACE_MS = 5000;

class EditorLink extends EventEmitter {
    constructor({ now = Date.now, startupGraceMs = STARTUP_GRACE_MS } = {}) {
        super();
        this.now = now;
        this.startupGraceMs = startupGraceMs;
        this.startedAt = now();
        this.peer = null;
        this.info = null;
        this.connectedAt = undefined;
        this.disconnectedAt = undefined;
        this.disconnectReason = undefined;
        this.events = [];
        this.seq = 0;
        this.compiling = false;
        this.compileStartedAt = undefined;
        this.lastCompile = undefined;
        this.assetDbReady = undefined;
        this.sceneReady = undefined;
    }

    get online() {
        return Boolean(this.peer && !this.peer.closed);
    }

    attach(peer, info) {
        if (this.peer && this.peer !== peer) {
            this.peer.notify("replaced", {});
            this.peer.close();
        }
        this.peer = peer;
        this.info = info;
        this.connectedAt = this.now();
        this.disconnectedAt = undefined;
        // 桥带来的缓存状态（桥在守护进程启动前就可能收到了事件）
        const state = info.state || {};
        if (typeof state.compiling === "boolean") this.compiling = state.compiling;
        if (state.lastCompile) this.lastCompile = state.lastCompile;
        if (typeof state.assetDbReady === "boolean") this.assetDbReady = state.assetDbReady;
        if (typeof state.sceneReady === "boolean") this.sceneReady = state.sceneReady;
        peer.on("notification", (method, params) => {
            if (method === "event") this.recordEvent(params || {});
        });
        peer.once("close", () => {
            if (this.peer !== peer) return;
            this.peer = null;
            this.disconnectedAt = this.now();
            this.compiling = false;
            this.emit("change");
        });
        this.emit("change");
    }

    recordEvent({ name, at, args }) {
        const event = { seq: ++this.seq, name: String(name), at: at || this.now() };
        if (args !== undefined) event.args = args;
        this.events.push(event);
        if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
        switch (event.name) {
            case "programming:compile-start":
                this.compiling = true;
                this.compileStartedAt = event.at;
                break;
            case "programming:compiled":
                this.compiling = false;
                this.lastCompile = { startedAt: this.compileStartedAt, endedAt: event.at };
                break;
            case "asset-db:ready":
                this.assetDbReady = true;
                break;
            case "asset-db:close":
                this.assetDbReady = false;
                break;
            case "scene:ready":
                this.sceneReady = true;
                break;
            case "scene:close":
                this.sceneReady = false;
                break;
            default:
                break;
        }
        this.emit("event", event);
        return event;
    }

    eventsSince(seq) {
        return this.events.filter((event) => event.seq > seq);
    }

    /** 在线状态与离线原因。 */
    state() {
        if (this.online) return "online";
        if (this.disconnectedAt && this.now() - this.disconnectedAt < RELOAD_WINDOW_MS) return "reloading";
        return "offline";
    }

    offlineError() {
        const state = this.state();
        if (state === "reloading") {
            return new CocosMcpError(
                ERROR_CODES.EDITOR_RELOADING,
                `Creator bridge disconnected ${Math.round((this.now() - this.disconnectedAt) / 1000)}s ago (editor restarting or reloading)`,
                { retryable: true, retryAfterMs: 3000 },
            );
        }
        return new CocosMcpError(
            ERROR_CODES.EDITOR_OFFLINE,
            this.connectedAt
                ? "Creator bridge is offline; open the project in Creator 3.8.8"
                : "Creator has not connected to this daemon; open the project in Creator 3.8.8 (extension cocos-client-mcp-bridge)",
            { retryable: false },
        );
    }

    /**
     * 确认桥在线。守护进程刚启动（含代码变更后换代）的几秒内桥还没来得及重连，
     * 这段时间内先等它连上；过了这段时间不在线就立即失败。
     */
    async ensureOnline() {
        if (this.online) return;
        const remaining = this.startupGraceMs - (this.now() - this.startedAt);
        if (!this.connectedAt && remaining > 0) {
            await new Promise((resolve) => {
                const timer = setTimeout(done, remaining);
                const onChange = () => {
                    if (this.online) done();
                };
                const self = this;
                function done() {
                    clearTimeout(timer);
                    self.off("change", onChange);
                    resolve();
                }
                this.on("change", onChange);
            });
        }
        if (!this.online) throw this.offlineError();
    }

    /** 发给桥的请求；不在线立即失败。 */
    async request(method, params, timeoutMs) {
        if (!this.online) throw this.offlineError();
        const peer = this.peer;
        try {
            return await peer.request(method, params, timeoutMs);
        } catch (error) {
            if (error.code === ERROR_CODES.DAEMON_UNAVAILABLE) throw this.offlineError();
            throw error;
        }
    }

    /**
     * 等一个满足条件的事件（含 sinceSeq 之后已发生的）。超时返回 null，桥断开抛错。
     */
    waitForEvent(predicate, { sinceSeq = this.seq, timeoutMs, signal } = {}) {
        const existing = this.eventsSince(sinceSeq).find(predicate);
        if (existing) return Promise.resolve(existing);
        return new Promise((resolve, reject) => {
            let timer;
            const cleanup = () => {
                clearTimeout(timer);
                this.off("event", onEvent);
                this.off("change", onChange);
                if (signal) signal.removeEventListener("abort", onAbort);
            };
            const onEvent = (event) => {
                if (predicate(event)) {
                    cleanup();
                    resolve(event);
                }
            };
            const onChange = () => {
                if (!this.online) {
                    cleanup();
                    reject(this.offlineError());
                }
            };
            const onAbort = () => {
                cleanup();
                reject(new CocosMcpError(ERROR_CODES.CANCELLED, "job cancelled"));
            };
            this.on("event", onEvent);
            this.on("change", onChange);
            if (signal) signal.addEventListener("abort", onAbort, { once: true });
            timer = setTimeout(() => {
                cleanup();
                resolve(null);
            }, Math.max(0, timeoutMs));
        });
    }

    summary() {
        const view = { state: this.state() };
        if (this.info) {
            view.creatorVersion = this.info.creatorVersion;
            view.creatorPid = this.info.pid;
            view.bridgeVersion = this.info.bridgeVersion;
        }
        if (this.connectedAt) view.connectedAt = new Date(this.connectedAt).toISOString();
        if (this.disconnectedAt) view.disconnectedAt = new Date(this.disconnectedAt).toISOString();
        if (this.online) {
            view.compiling = this.compiling;
            if (this.compiling && this.compileStartedAt) view.compilingForMs = this.now() - this.compileStartedAt;
            if (this.assetDbReady !== undefined) view.assetDbReady = this.assetDbReady;
            if (this.sceneReady !== undefined) view.sceneReady = this.sceneReady;
        }
        if (this.events.length) {
            view.recentEvents = this.events.slice(-8).map((event) => `${new Date(event.at).toISOString().slice(11, 23)} ${event.name}`);
        }
        if (this.lastCompile) {
            view.lastCompile = {
                endedAt: this.lastCompile.endedAt ? new Date(this.lastCompile.endedAt).toISOString() : undefined,
                durationMs: this.lastCompile.startedAt && this.lastCompile.endedAt ? this.lastCompile.endedAt - this.lastCompile.startedAt : undefined,
            };
        }
        return view;
    }
}

module.exports = { EditorLink, RELOAD_WINDOW_MS, STARTUP_GRACE_MS };
