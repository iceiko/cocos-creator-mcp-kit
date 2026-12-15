/* 编辑器消息记录：在 Creator 主进程里包住 Editor.Message 的 request / send / broadcast，记下经过的消息。
 * 由 cocos_editor 的 message_record / message_log 经编辑器桥在主进程里 require 本文件使用，状态留在主进程的模块缓存里。
 * 只记得到主进程发起的消息（各扩展的 main.js、Creator 主进程代码、MCP 自己经桥发的消息）；面板和场景进程发的消息走 IPC，不经过这里。
 * 用途是开发编辑器扩展时看某个操作背后发了哪些消息。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const KINDS = ["request", "send", "broadcast"];
const MAX_RECORDS = 2000;
const MAX_TEXT = 2000;
const DEFAULT_MAX_MS = 10 * 60 * 1000;

/** 参数和结果转成截断后的 JSON 文本，不持有原对象（避免撑住大对象，也避免循环引用）。 */
function brief(value) {
    if (value === undefined) return undefined;
    let text;
    try {
        const seen = new WeakSet();
        text = JSON.stringify(value, (key, item) => {
            if (typeof item === "function") return "[function]";
            if (item && typeof item === "object") {
                if (seen.has(item)) return "[circular]";
                seen.add(item);
            }
            return item;
        });
    } catch (error) {
        text = `[unserializable: ${error.message}]`;
    }
    if (text === undefined) return undefined;
    return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + `…(${text.length} chars)` : text;
}

class MessageRecorder {
    constructor() {
        this.records = [];
        this.recording = false;
        this.message = null;
        this.originals = {};
        this.wrappers = {};
        this.startedAt = 0;
        this.stopTimer = null;
        this.dropped = 0;
        this.stoppedBy = null;
    }

    /** 包住 Editor.Message 的三个方法；已经包过就不再包。 */
    install(message) {
        if (this.message === message) return;
        if (this.message) this.uninstall();
        const recorder = this;
        for (const kind of KINDS) {
            const original = message[kind];
            if (typeof original !== "function") continue;
            this.originals[kind] = original;
            const wrapper = function (target, name, ...args) {
                if (!recorder.recording) return original.call(this, target, name, ...args);
                const started = Date.now();
                const record = { ts: new Date(started).toISOString(), dir: kind, plugin: target, method: name, args: brief(args) };
                let result;
                try {
                    result = original.call(this, target, name, ...args);
                } catch (error) {
                    record.error = error && error.message;
                    record.durationMs = Date.now() - started;
                    recorder.add(record);
                    throw error;
                }
                if (kind === "request" && result && typeof result.then === "function") {
                    return result.then(
                        (value) => {
                            record.result = brief(value);
                            record.durationMs = Date.now() - started;
                            recorder.add(record);
                            return value;
                        },
                        (error) => {
                            record.error = error && error.message;
                            record.durationMs = Date.now() - started;
                            recorder.add(record);
                            throw error;
                        },
                    );
                }
                record.durationMs = Date.now() - started;
                recorder.add(record);
                return result;
            };
            this.wrappers[kind] = wrapper;
            message[kind] = wrapper;
        }
        this.message = message;
    }

    /** 还原 Editor.Message。别的扩展在我们之后又包了一层时不动它（还原会把它的包装一起去掉），只停止记录。 */
    uninstall() {
        if (!this.message) return { restored: true };
        const kept = [];
        for (const kind of Object.keys(this.wrappers)) {
            if (this.message[kind] === this.wrappers[kind]) this.message[kind] = this.originals[kind];
            else kept.push(kind);
        }
        if (kept.length) return { restored: false, wrappedByOthers: kept };
        this.message = null;
        this.originals = {};
        this.wrappers = {};
        return { restored: true };
    }

    add(record) {
        this.records.push(record);
        if (this.records.length > MAX_RECORDS) {
            this.dropped += this.records.length - MAX_RECORDS;
            this.records.splice(0, this.records.length - MAX_RECORDS);
        }
    }

    start(message, { clear = true, maxMs = DEFAULT_MAX_MS } = {}) {
        if (!message) throw new Error("Editor.Message is not available in this process");
        this.install(message);
        if (clear) {
            this.records = [];
            this.dropped = 0;
        }
        this.recording = true;
        this.startedAt = Date.now();
        this.stoppedBy = null;
        // 忘了停（或 MCP 断开）时自动停，不让包装一直记下去
        if (this.stopTimer) clearTimeout(this.stopTimer);
        this.stopTimer = setTimeout(() => this.stop("timeout"), maxMs);
        if (this.stopTimer.unref) this.stopTimer.unref();
        return this.status();
    }

    stop(reason = "requested") {
        if (this.stopTimer) clearTimeout(this.stopTimer);
        this.stopTimer = null;
        const wasRecording = this.recording;
        this.recording = false;
        if (wasRecording) this.stoppedBy = reason;
        const uninstalled = this.uninstall();
        return Object.assign(this.status(), { uninstalled });
    }

    status() {
        return {
            recording: this.recording,
            installed: Boolean(this.message),
            startedAt: this.startedAt ? new Date(this.startedAt).toISOString() : null,
            stoppedBy: this.stoppedBy,
            records: this.records.length,
            dropped: this.dropped,
            maxRecords: MAX_RECORDS,
        };
    }

    query({ plugin, method, dir, tail } = {}) {
        let list = this.records;
        if (plugin) list = list.filter((item) => item.plugin === plugin);
        if (method) list = list.filter((item) => typeof item.method === "string" && item.method.includes(method));
        if (dir) list = list.filter((item) => item.dir === dir);
        const total = list.length;
        if (tail && tail > 0) list = list.slice(-tail);
        return { total, records: list };
    }

    exportTo(dir, filter) {
        const { records } = this.query(filter);
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `editor-messages-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
        fs.writeFileSync(file, records.map((item) => JSON.stringify(item)).join("\n") + (records.length ? "\n" : ""));
        return { file, count: records.length };
    }

    clear() {
        const count = this.records.length;
        this.records = [];
        this.dropped = 0;
        return { cleared: count };
    }
}

module.exports = { recorder: new MessageRecorder(), MessageRecorder, brief, MAX_RECORDS };
