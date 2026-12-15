/* 守护进程一侧的无头宿主：按需拉起子进程、请求排队、项目脚本重新编译后换代、超时可杀、空闲退出。 */
"use strict";

const { fork } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { CocosMcpError, ERROR_CODES } = require("./errors");
const { dayStamp } = require("./logs");
const { TOOL_ROOT } = require("./paths");

const HOST_FILE = path.join(TOOL_ROOT, "headless", "host.js");
const BOOT_TIMEOUT_MS = 180000;
const DEFAULT_REQUEST_MS = 120000;
const DEFAULT_IDLE_MS = 10 * 60 * 1000;

class HeadlessLink {
    /**
     * @param {{projectDir: string, logDir: string, log?: Function, hostFile?: string, idleMs?: number, env?: object}} options
     */
    constructor({ projectDir, logDir, log = () => {}, hostFile = HOST_FILE, idleMs = DEFAULT_IDLE_MS, env }) {
        this.projectDir = projectDir;
        this.logDir = logDir;
        this.log = log;
        this.hostFile = hostFile;
        this.idleMs = idleMs;
        this.env = env;
        this.child = null;
        this.info = null;
        this.starting = null;
        this.lastError = null;
        this.pending = new Map();
        this.seq = 0;
        this.queue = Promise.resolve();
        this.idleTimer = null;
        this.lastUsedAt = 0;
        this.scriptStamp = undefined;
    }

    /** Creator 编译产物的时间戳；变了说明脚本重新编译过，宿主里的类已经过期。 */
    currentScriptStamp() {
        try {
            return fs.statSync(path.join(this.projectDir, "temp/programming/packer-driver/targets/editor/import-map.json")).mtimeMs;
        } catch {
            return 0;
        }
    }

    state() {
        const out = { state: this.child && this.info ? "ready" : this.starting ? "starting" : "stopped" };
        if (this.info) Object.assign(out, this.info);
        if (this.lastError) out.lastError = this.lastError;
        if (this.child && this.info && this.currentScriptStamp() !== this.scriptStamp) out.note = "project scripts were recompiled; the host restarts on the next headless call";
        return out;
    }

    logFile() {
        return path.join(this.logDir, `headless-${dayStamp()}.log`);
    }

    start() {
        if (this.starting) return this.starting;
        this.starting = new Promise((resolve, reject) => {
            fs.mkdirSync(this.logDir, { recursive: true });
            const logFd = fs.openSync(this.logFile(), "a");
            const stamp = this.currentScriptStamp();
            let settled = false;
            const child = fork(this.hostFile, [this.projectDir], {
                stdio: ["ignore", logFd, logFd, "ipc"],
                env: Object.assign({}, process.env, this.env),
                windowsHide: true,
            });
            fs.closeSync(logFd);
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                child.kill();
                reject(new CocosMcpError(ERROR_CODES.TIMEOUT, `headless host did not become ready within ${BOOT_TIMEOUT_MS / 1000}s; see ${this.logFile()}`, { retryable: true }));
            }, BOOT_TIMEOUT_MS);
            child.on("message", (message) => {
                if (!message) return;
                if (message.event === "ready" && !settled) {
                    settled = true;
                    clearTimeout(timer);
                    this.child = child;
                    this.info = message.info;
                    this.scriptStamp = stamp;
                    this.lastError = null;
                    this.log("info", "headless host ready", { pid: child.pid, engine: message.info.engine, scripts: message.info.scripts && { modules: message.info.scripts.modules, failed: message.info.scripts.failed } });
                    resolve();
                } else if (message.event === "failed" && !settled) {
                    settled = true;
                    clearTimeout(timer);
                    // 起不来通常是这台机器没有准备项目引擎，属于“此处不可用”而不是偶发故障
                    reject(new CocosMcpError(ERROR_CODES.UNSUPPORTED, `headless host could not start: ${message.message}`));
                } else if (typeof message.id === "number") {
                    const waiter = this.pending.get(message.id);
                    if (!waiter) return;
                    this.pending.delete(message.id);
                    if (message.error) {
                        waiter.reject(new CocosMcpError(message.error.code || ERROR_CODES.INTERNAL, message.error.message || "headless error", { details: message.error.details }));
                    } else {
                        waiter.resolve(message.result);
                    }
                }
            });
            child.on("exit", (code, signal) => {
                clearTimeout(timer);
                if (this.child === child) {
                    this.child = null;
                    this.info = null;
                }
                const reason = `headless host exited (${signal || `code ${code}`})`;
                for (const waiter of this.pending.values()) waiter.reject(new CocosMcpError(ERROR_CODES.EXEC_FAILED, `${reason}; see ${this.logFile()}`, { retryable: true }));
                this.pending.clear();
                if (!settled) {
                    settled = true;
                    reject(new CocosMcpError(ERROR_CODES.EXEC_FAILED, `${reason} while starting; see ${this.logFile()}`));
                }
                this.log("info", reason);
            });
        }).then(
            () => {
                this.starting = null;
            },
            (error) => {
                this.starting = null;
                this.lastError = { code: error.code, message: error.message, at: new Date().toISOString() };
                throw error;
            },
        );
        return this.starting;
    }

    async ensure() {
        if (this.child && this.info && this.currentScriptStamp() !== this.scriptStamp) {
            this.log("info", "project scripts recompiled; restarting headless host");
            await this.stop("scripts recompiled");
        }
        if (!this.child || !this.info) await this.start();
    }

    /** 发一个请求。请求逐个执行；超时就杀掉宿主（下次调用重新拉起）。 */
    request(method, params, timeoutMs = DEFAULT_REQUEST_MS) {
        const run = async () => {
            await this.ensure();
            this.lastUsedAt = Date.now();
            const id = ++this.seq;
            const child = this.child;
            try {
                return await new Promise((resolve, reject) => {
                    const timer = setTimeout(() => {
                        this.pending.delete(id);
                        // 进程退出是异步的：先把它摘掉，排在后面的请求才不会发给一个正在退出的宿主
                        if (this.child === child) {
                            this.child = null;
                            this.info = null;
                        }
                        child.kill();
                        reject(new CocosMcpError(ERROR_CODES.TIMEOUT, `headless ${method} did not finish within ${Math.round(timeoutMs / 1000)}s; the host was stopped`, { retryable: true }));
                    }, timeoutMs);
                    this.pending.set(id, {
                        resolve: (value) => {
                            clearTimeout(timer);
                            resolve(value);
                        },
                        reject: (error) => {
                            clearTimeout(timer);
                            reject(error);
                        },
                    });
                    try {
                        child.send({ id, method, params });
                    } catch (error) {
                        this.pending.delete(id);
                        clearTimeout(timer);
                        reject(new CocosMcpError(ERROR_CODES.EXEC_FAILED, `headless host is not reachable: ${error.message}`, { retryable: true }));
                    }
                });
            } finally {
                this.lastUsedAt = Date.now();
                this.armIdle();
            }
        };
        const result = this.queue.then(run, run);
        this.queue = result.catch(() => {});
        return result;
    }

    armIdle() {
        clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => {
            if (this.pending.size === 0) this.stop("idle");
        }, this.idleMs);
        if (this.idleTimer.unref) this.idleTimer.unref();
    }

    stop(reason) {
        clearTimeout(this.idleTimer);
        const child = this.child;
        this.child = null;
        this.info = null;
        if (!child) return Promise.resolve();
        this.log("info", "stopping headless host", { reason });
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                child.kill();
                resolve();
            }, 3000);
            child.once("exit", () => {
                clearTimeout(timer);
                resolve();
            });
            // 断开 IPC，宿主收到 disconnect 自己退出
            if (child.connected) child.disconnect();
        });
    }
}

module.exports = { HeadlessLink };
