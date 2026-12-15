/* 把 cocos_exec 的返回值转换成可 JSON 传输的数据：处理循环引用、引擎对象、二进制和超大结果。 */
"use strict";

const DEFAULTS = { maxDepth: 6, maxKeys: 200, maxArray: 200, maxString: 100000, maxBytes: 512 * 1024 };

function className(value) {
    try {
        const cc = globalThis.cc;
        if (cc && cc.js && typeof cc.js.getClassName === "function") {
            const name = cc.js.getClassName(value);
            if (name) return name;
        }
    } catch {
        // 非引擎对象
    }
    return value && value.constructor && value.constructor.name ? value.constructor.name : "Object";
}

function nodePath(node) {
    const names = [];
    let current = node;
    for (let i = 0; current && i < 64; i++) {
        names.unshift(current.name);
        current = current.parent;
    }
    return names.join("/");
}

function describeEngineObject(value) {
    const cc = globalThis.cc;
    if (!cc) return null;
    try {
        if (cc.Node && value instanceof cc.Node) {
            return { $node: value.name, uuid: value.uuid, path: nodePath(value), active: value.active, children: value.children ? value.children.length : 0 };
        }
        if (cc.Component && value instanceof cc.Component) {
            return { $component: className(value), node: value.node ? value.node.name : null, uuid: value.uuid, enabled: value.enabled };
        }
        if (cc.Asset && value instanceof cc.Asset) {
            return { $asset: className(value), uuid: value._uuid, name: value.name };
        }
    } catch {
        // 引擎对象读属性失败时按普通对象处理
    }
    return null;
}

/**
 * @param {unknown} input
 * @param {Partial<typeof DEFAULTS>} [options]
 * @returns {{value: unknown, truncated: boolean}}
 */
function serializeResult(input, options) {
    const limits = Object.assign({}, DEFAULTS, options || {});
    const seen = new WeakSet();
    let truncated = false;

    function walk(value, depth) {
        if (value === undefined) return depth === 0 ? null : undefined;
        if (value === null || typeof value === "boolean") return value;
        if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
        if (typeof value === "bigint") return value.toString();
        if (typeof value === "string") {
            if (value.length > limits.maxString) {
                truncated = true;
                return value.slice(0, limits.maxString) + `…(+${value.length - limits.maxString} chars)`;
            }
            return value;
        }
        if (typeof value === "function") return `[Function ${value.name || "anonymous"}]`;
        if (typeof value === "symbol") return value.toString();
        if (value instanceof Error) {
            return { $error: value.name, message: value.message, stack: value.stack ? String(value.stack).split(/\r?\n/).slice(0, 10).join("\n") : undefined };
        }
        if (value instanceof Date) return value.toISOString();
        if (typeof ArrayBuffer !== "undefined" && (value instanceof ArrayBuffer || ArrayBuffer.isView(value))) {
            return { $bytes: value.byteLength, type: className(value) };
        }
        if (seen.has(value)) return "[Circular]";
        const engine = describeEngineObject(value);
        if (engine) return engine;
        if (depth >= limits.maxDepth) {
            truncated = true;
            return `[${className(value)} depth limit]`;
        }
        seen.add(value);
        try {
            if (value instanceof Map) {
                const entries = [];
                for (const [k, v] of value) {
                    if (entries.length >= limits.maxArray) {
                        truncated = true;
                        break;
                    }
                    entries.push([walk(k, depth + 1), walk(v, depth + 1)]);
                }
                return { $map: entries, size: value.size };
            }
            if (value instanceof Set) value = Array.from(value);
            if (Array.isArray(value)) {
                const out = value.slice(0, limits.maxArray).map((item) => {
                    const v = walk(item, depth + 1);
                    return v === undefined ? null : v;
                });
                if (value.length > limits.maxArray) {
                    truncated = true;
                    out.push(`…(+${value.length - limits.maxArray} items)`);
                }
                return out;
            }
            if (typeof value.toJSON === "function" && !(globalThis.cc && globalThis.cc.ValueType && value instanceof globalThis.cc.ValueType)) {
                try {
                    return walk(value.toJSON(), depth + 1);
                } catch {
                    // 继续按普通对象处理
                }
            }
            const out = {};
            const keys = Object.keys(value);
            let count = 0;
            for (const key of keys) {
                if (count >= limits.maxKeys) {
                    truncated = true;
                    out["…"] = `+${keys.length - limits.maxKeys} keys`;
                    break;
                }
                let item;
                try {
                    item = value[key];
                } catch (error) {
                    item = `[getter threw ${error && error.message}]`;
                }
                const v = walk(item, depth + 1);
                if (v !== undefined) {
                    out[key] = v;
                    count++;
                }
            }
            const name = className(value);
            if (name !== "Object" && !("$class" in out)) out.$class = name;
            return out;
        } finally {
            seen.delete(value);
        }
    }

    let value = walk(input, 0);
    let text = JSON.stringify(value === undefined ? null : value);
    if (text && text.length > limits.maxBytes) {
        truncated = true;
        value = { $truncated: true, bytes: text.length, preview: text.slice(0, limits.maxBytes) };
    }
    return { value, truncated };
}

/** 包装 console，收集日志并照常输出。 */
function createCapturingConsole(base, enabled, limit = 200) {
    const logs = [];
    const capture = (level) => (...args) => {
        if (enabled && logs.length < limit) {
            logs.push({
                level,
                message: args
                    .map((arg) => (typeof arg === "string" ? arg : JSON.stringify(serializeResult(arg, { maxDepth: 3, maxBytes: 4000 }).value)))
                    .join(" ")
                    .slice(0, 4000),
            });
        }
        const fn = base[level] || base.log;
        fn.apply(base, args);
    };
    const proxy = Object.create(base);
    for (const level of ["log", "info", "warn", "error", "debug"]) proxy[level] = capture(level);
    return { console: proxy, logs };
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

/**
 * 执行一段 async 函数体，带硬时限。时限到了只是停止等待，代码本身无法中断。
 * @param {{code: string, timeoutMs?: number, returnLogs?: boolean, limits?: object, scope: Record<string, unknown>, baseConsole?: Console}} options
 */
async function executeCode(options) {
    const started = Date.now();
    const { console: proxy, logs } = createCapturingConsole(options.baseConsole || console, options.returnLogs !== false);
    const names = Object.keys(options.scope).concat("console");
    const values = names.map((name) => (name === "console" ? proxy : options.scope[name]));
    let fn;
    try {
        fn = new AsyncFunction(...names, options.code);
    } catch (error) {
        return { ok: false, error: { name: error.name, message: error.message }, logs, durationMs: Date.now() - started };
    }
    const timeoutMs = options.timeoutMs || 60000;
    let timer;
    try {
        const value = await Promise.race([
            fn(...values),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(Object.assign(new Error(`code did not finish within ${timeoutMs}ms (it may still be running inside Creator)`), { name: "TimeoutError" })), timeoutMs);
            }),
        ]);
        const serialized = serializeResult(value, options.limits);
        return { ok: true, value: serialized.value, truncated: serialized.truncated || undefined, logs, durationMs: Date.now() - started };
    } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        return {
            ok: false,
            error: { name: err.name, message: err.message, stack: err.stack ? String(err.stack).split(/\r?\n/).slice(0, 12).join("\n") : undefined },
            logs,
            durationMs: Date.now() - started,
        };
    } finally {
        clearTimeout(timer);
    }
}

module.exports = { serializeResult, createCapturingConsole, executeCode };
