/* 守护进程、前端和编辑器桥之间的通道：TCP 上逐行 JSON，支持请求/响应和通知。 */
"use strict";

const { EventEmitter } = require("node:events");
const { CocosMcpError, ERROR_CODES, toWireError, fromWireError } = require("./errors");

const MAX_LINE_BYTES = 64 * 1024 * 1024;

/**
 * 包装一个 socket。消息格式：
 * - 请求 `{ id, method, params }`
 * - 响应 `{ id, result }` 或 `{ id, error }`
 * - 通知 `{ method, params }`
 */
class Peer extends EventEmitter {
    constructor(socket, options = {}) {
        super();
        this.socket = socket;
        this.closed = false;
        this.nextId = 1;
        this.pending = new Map();
        this.requestHandler = options.onRequest || null;
        this.buffer = "";
        socket.setEncoding("utf8");
        socket.setNoDelay(true);
        socket.on("data", (chunk) => this.onData(chunk));
        socket.on("error", (error) => this.emit("socket-error", error));
        socket.on("close", () => this.onClose());
    }

    setRequestHandler(handler) {
        this.requestHandler = handler;
    }

    onData(chunk) {
        this.buffer += chunk;
        if (this.buffer.length > MAX_LINE_BYTES) {
            this.emit("socket-error", new Error("cocos-mcp wire line too large"));
            this.close();
            return;
        }
        let index;
        while ((index = this.buffer.indexOf("\n")) >= 0) {
            const line = this.buffer.slice(0, index).trim();
            this.buffer = this.buffer.slice(index + 1);
            if (line) this.onLine(line);
        }
    }

    onLine(line) {
        let message;
        try {
            message = JSON.parse(line);
        } catch (error) {
            this.emit("socket-error", new Error("cocos-mcp wire bad json: " + error.message));
            return;
        }
        if (message.id !== undefined && message.method === undefined) {
            const waiter = this.pending.get(message.id);
            if (!waiter) return;
            this.pending.delete(message.id);
            clearTimeout(waiter.timer);
            if (message.error) waiter.reject(fromWireError(message.error));
            else waiter.resolve(message.result);
            return;
        }
        if (message.id !== undefined) {
            this.handleRequest(message);
            return;
        }
        if (typeof message.method === "string") {
            this.emit("notification", message.method, message.params);
        }
    }

    async handleRequest(message) {
        const respond = (payload) => {
            if (!this.closed) this.write(Object.assign({ id: message.id }, payload));
        };
        if (!this.requestHandler) {
            respond({ error: toWireError(new CocosMcpError(ERROR_CODES.UNSUPPORTED, "no request handler")) });
            return;
        }
        try {
            const result = await this.requestHandler(message.method, message.params, this);
            respond({ result: result === undefined ? null : result });
        } catch (error) {
            respond({ error: toWireError(error) });
        }
    }

    write(message) {
        if (this.closed) return false;
        let text;
        try {
            text = JSON.stringify(message);
        } catch (error) {
            text = JSON.stringify({ id: message.id, error: toWireError(error) });
        }
        return this.socket.write(text + "\n");
    }

    notify(method, params) {
        return this.write({ method, params });
    }

    /**
     * 发出请求。timeoutMs 只是通道层的兜底，业务时限由调用方控制。
     * @returns {Promise<unknown>}
     */
    request(method, params, timeoutMs = 30000) {
        if (this.closed) {
            return Promise.reject(new CocosMcpError(ERROR_CODES.DAEMON_UNAVAILABLE, "connection closed", { retryable: true }));
        }
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = timeoutMs > 0
                ? setTimeout(() => {
                    this.pending.delete(id);
                    reject(new CocosMcpError(ERROR_CODES.TIMEOUT, `${method} timed out after ${timeoutMs}ms`, { retryable: true }));
                }, timeoutMs)
                : null;
            if (timer && timer.unref) timer.unref();
            this.pending.set(id, { resolve, reject, timer });
            this.write({ id, method, params });
        });
    }

    onClose() {
        if (this.closed) return;
        this.closed = true;
        for (const waiter of this.pending.values()) {
            clearTimeout(waiter.timer);
            waiter.reject(new CocosMcpError(ERROR_CODES.DAEMON_UNAVAILABLE, "connection closed", { retryable: true }));
        }
        this.pending.clear();
        this.emit("close");
    }

    close() {
        if (!this.closed) this.socket.end();
        setTimeout(() => this.socket.destroy(), 200).unref();
    }
}

module.exports = { Peer };
