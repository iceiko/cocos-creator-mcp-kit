/* 日志：守护进程自己的调用记录（JSONL），以及读取 Creator 编辑器日志和脚本编译日志。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

function dayStamp(time = Date.now()) {
    const d = new Date(time);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 追加写 JSONL，按天分文件。写失败不影响调用本身。 */
class JsonlWriter {
    constructor(logDir, prefix) {
        this.logDir = logDir;
        this.prefix = prefix;
    }

    file(time) {
        return path.join(this.logDir, `${this.prefix}-${dayStamp(time)}.jsonl`);
    }

    entry(record) {
        const time = Date.now();
        const line = JSON.stringify(Object.assign({ at: new Date(time).toISOString() }, record)) + "\n";
        return { file: this.file(time), line };
    }

    write(record) {
        try {
            const { file, line } = this.entry(record);
            fs.mkdirSync(this.logDir, { recursive: true });
            fs.appendFileSync(file, line);
        } catch {
            // 日志目录不可写时忽略
        }
    }
}

// Diagnostic writes can stall for seconds on a cold filesystem. Keep the most
// recent events in order and bound the backlog while the disk is busy.
class AsyncJsonlWriter extends JsonlWriter {
    queue = [];
    pending = null;

    write(record) {
        let entry;
        try {
            entry = this.entry(record);
        } catch {
            return;
        }
        if (entry.line.length > 16384) return;
        if (this.queue.length >= 256) this.queue.shift();
        this.queue.push(entry);
        if (!this.pending) this.pending = this.drain();
    }

    async drain() {
        while (this.queue.length) {
            const { file, line } = this.queue.shift();
            try {
                await fs.promises.mkdir(this.logDir, { recursive: true });
                await fs.promises.appendFile(file, line);
            } catch {
                // A failed diagnostic write must allow later records to proceed.
            }
        }
        this.pending = null;
    }

    flush() {
        return this.pending || Promise.resolve();
    }
}

function fileSize(file) {
    try {
        return fs.statSync(file).size;
    } catch {
        return 0;
    }
}

/** 读文件 [start, end) 区间，最多 maxBytes（超出时保留末尾）。 */
function readRange(file, start, end, maxBytes = 4 * 1024 * 1024) {
    const size = fileSize(file);
    const to = Math.min(end === undefined ? size : end, size);
    let from = Math.max(0, Math.min(start, to));
    if (to - from > maxBytes) from = to - maxBytes;
    if (to <= from) return "";
    const fd = fs.openSync(file, "r");
    try {
        const buffer = Buffer.alloc(to - from);
        fs.readSync(fd, buffer, 0, buffer.length, from);
        let text = buffer.toString("utf8");
        if (from > 0) {
            const firstBreak = text.indexOf("\n");
            text = firstBreak >= 0 ? text.slice(firstBreak + 1) : "";
        }
        return text;
    } finally {
        fs.closeSync(fd);
    }
}

function readTail(file, maxBytes) {
    const size = fileSize(file);
    return readRange(file, Math.max(0, size - maxBytes), size, maxBytes);
}

const EDITOR_LINE = /^(\d{4})-(\d{1,2})-(\d{1,2}) (\d{1,2}):(\d{2}):(\d{2}) - (\w+): ?(.*)$/;
const COMPILE_LINE = /^(\d{2}):(\d{2}):(\d{2})\.(\d{3}) (\w+): ?(.*)$/;

/** 把 Creator 的 project.log 文本拆成条目（续行并入上一条）。 */
function parseEditorLog(text) {
    const entries = [];
    for (const line of text.split(/\r?\n/)) {
        const m = EDITOR_LINE.exec(line);
        if (m) {
            const time = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
            entries.push({ time, level: m[7].toLowerCase(), message: m[8] });
        } else if (entries.length && line) {
            const last = entries[entries.length - 1];
            if (last.message.length < 4000) last.message += "\n" + line;
        }
    }
    return entries;
}

/** packer-driver 的 debug.log 只记时分秒；按“不晚于 referenceTime”推断日期。 */
function parseCompileLog(text, referenceTime = Date.now()) {
    const entries = [];
    const ref = new Date(referenceTime);
    for (const line of text.split(/\r?\n/)) {
        const m = COMPILE_LINE.exec(line);
        if (m) {
            const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), +m[1], +m[2], +m[3], +m[4]);
            if (d.getTime() > referenceTime + 60000) d.setDate(d.getDate() - 1);
            entries.push({ time: d.getTime(), level: m[5].toLowerCase(), message: decodeErrorModule(m[6]) });
        } else if (entries.length && line) {
            const last = entries[entries.length - 1];
            if (last.message.length < 4000) last.message += "\n" + line;
        }
    }
    return entries;
}

/**
 * 编译失败时 packer-driver 生成一个 data:text/javascript 模块来报告错误，日志里是 URL 编码的源码。
 * 解出其中的注释和字符串，便于阅读。
 */
function decodeErrorModule(message) {
    // Windows 下日志里是 data:text\javascript,（被当成路径拼接过）
    const match = /data:text[\\/]javascript,/.exec(message);
    if (!match) return message;
    const index = match.index;
    let decoded;
    try {
        decoded = decodeURIComponent(message.slice(index + match[0].length));
    } catch {
        return message;
    }
    const strings = [];
    const pattern = /(?:throw new Error\(|console\.error\()\s*(["'`])((?:\\.|(?!\1).)*)\1/g;
    let m;
    while ((m = pattern.exec(decoded))) {
        try {
            strings.push(JSON.parse('"' + m[2].replace(/"/g, '\\"').replace(/\\'/g, "'") + '"'));
        } catch {
            strings.push(m[2]);
        }
    }
    const summary = strings.length ? strings.join("\n") : decoded.replace(/\s+/g, " ").slice(0, 800);
    const prefix = message.slice(0, index).replace(/[A-Za-z]:\\cocos\\?$/, "").trim();
    return (prefix ? prefix + " " : "") + "[decoded] " + summary;
}

const LEVEL_RANK = { debug: 0, log: 1, info: 1, warn: 2, warning: 2, error: 3, fatal: 3 };

function filterEntries(entries, { level = "all", contains, sinceTime, exclude } = {}) {
    const min = level === "error" ? 3 : level === "warn" ? 2 : level === "info" ? 1 : 0;
    const needle = contains ? String(contains).toLowerCase() : null;
    const excludes = (exclude || []).map((s) => String(s).toLowerCase());
    return entries.filter((entry) => {
        if ((LEVEL_RANK[entry.level] ?? 1) < min) return false;
        if (sinceTime && entry.time < sinceTime) return false;
        const lower = entry.message.toLowerCase();
        if (needle && !lower.includes(needle)) return false;
        if (excludes.some((s) => lower.includes(s))) return false;
        return true;
    });
}

function clip(text, max) {
    return text.length > max ? text.slice(0, max) + `…(+${text.length - max} chars)` : text;
}

module.exports = {
    JsonlWriter,
    AsyncJsonlWriter,
    dayStamp,
    fileSize,
    readRange,
    readTail,
    parseEditorLog,
    parseCompileLog,
    decodeErrorModule,
    filterEntries,
    clip,
};
