/* 领域工具：一个领域一个 MCP 工具，用 op 选操作，操作参数放在 params 里。
 * 每个 op 登记说明、参数 schema、后端（editor / headless / local）、锁键和实现；
 * 工具定义里只列 op 名，参数细节由 op "help" 和 cocos://guide/<工具名> 提供，免得工具定义过大。 */
"use strict";

const { CocosMcpError, ERROR_CODES } = require("./errors");
const { validateArguments } = require("./schema");

const BACKENDS = new Set(["editor", "headless", "local"]);
const EMPTY_PARAMS = { type: "object", additionalProperties: false, properties: {} };
const NAME = /^cocos_[a-z]+$/;
const OP = /^[a-z][a-z0-9_]*$/;

/**
 * 检查并返回领域定义。
 * @param {{name: string, group: string, description: string, ops: Record<string, {summary: string, params?: object, backend: string, locks?: string[], run: Function}>}} spec
 */
function defineDomain(spec) {
    if (!NAME.test(spec.name)) throw new Error(`bad domain tool name ${spec.name}`);
    if (!spec.group || !spec.description) throw new Error(`${spec.name}: group and description are required`);
    for (const [op, entry] of Object.entries(spec.ops)) {
        if (!OP.test(op) || op === "help") throw new Error(`${spec.name}: bad op name ${op}`);
        if (!entry.summary) throw new Error(`${spec.name}.${op}: summary is required`);
        if (!BACKENDS.has(entry.backend)) throw new Error(`${spec.name}.${op}: backend must be editor, headless or local`);
        if (typeof entry.run !== "function") throw new Error(`${spec.name}.${op}: run is required`);
        if (entry.params && entry.params.type !== "object") throw new Error(`${spec.name}.${op}: params must be an object schema`);
    }
    return spec;
}

/** 领域工具的 MCP 定义。 */
function domainDefinition(spec, waitMsSchema) {
    const ops = Object.keys(spec.ops);
    return {
        name: spec.name,
        description: `${spec.description} Ops: ${ops.join(", ")}. op "help" lists each op's params (params.op narrows it to one); the same text is in resource cocos://guide/${spec.name}.`,
        inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["op"],
            properties: {
                op: { type: "string", enum: ops.concat("help") },
                params: { type: "object", description: "Parameters of the op; see op \"help\"." },
                waitMs: waitMsSchema,
            },
        },
    };
}

/** 一个 op 的说明（给 help 和 guide 用）。 */
function describeOp(op, entry) {
    return {
        op,
        summary: entry.summary,
        backend: entry.backend,
        locks: entry.locks && entry.locks.length ? entry.locks : undefined,
        params: entry.params || EMPTY_PARAMS,
    };
}

/** 领域的使用说明，Markdown。 */
function domainGuide(spec) {
    const lines = [`# ${spec.name}`, "", spec.description, "", `Group: ${spec.group}. Call as {"op": "<op>", "params": {...}}.`, ""];
    for (const [op, entry] of Object.entries(spec.ops)) {
        const info = describeOp(op, entry);
        lines.push(`## ${op}`, "", info.summary, "", `Backend: ${info.backend}${info.locks ? `; locks: ${info.locks.join(", ")}` : ""}.`, "");
        const props = info.params.properties || {};
        const required = new Set(info.params.required || []);
        if (Object.keys(props).length === 0) {
            lines.push("No params.", "");
            continue;
        }
        for (const [key, schema] of Object.entries(props)) {
            const type = schema.enum ? schema.enum.map((v) => JSON.stringify(v)).join(" | ") : schema.type || "any";
            const extra = [required.has(key) ? "required" : null, schema.default !== undefined ? `default ${JSON.stringify(schema.default)}` : null].filter(Boolean).join(", ");
            lines.push(`- \`${key}\` (${type}${extra ? `; ${extra}` : ""})${schema.description ? `: ${schema.description}` : ""}`);
        }
        lines.push("");
    }
    return lines.join("\n");
}

/**
 * 创建领域工具的处理函数。
 * @param {object} spec defineDomain 的结果
 * @param {{runJob: Function, requireEditor: () => Promise<void>, env: object}} deps env 原样传给 op 的 run
 */
function createDomainHandler(spec, { runJob, requireEditor, env }) {
    return async function handle({ op, params, waitMs }) {
        if (op === "help") {
            const only = params && params.op;
            if (only !== undefined && !spec.ops[only]) {
                throw new CocosMcpError(ERROR_CODES.INVALID_PARAMS, `${spec.name} has no op ${only}; ops: ${Object.keys(spec.ops).join(", ")}`);
            }
            const names = only ? [only] : Object.keys(spec.ops);
            return { tool: spec.name, group: spec.group, ops: names.map((name) => describeOp(name, spec.ops[name])) };
        }
        const entry = spec.ops[op];
        const args = validateArguments(entry.params || EMPTY_PARAMS, params);
        if (entry.backend === "editor") await requireEditor();
        // 其他后端的 op 也按 link.online 决定是否通知或改走编辑器：守护进程刚换代、桥还没重连时先等一等，等不到就按离线处理
        else if (!entry.skipEditorProbe && env.link && env.link.ensureOnline) await env.link.ensureOnline().catch(() => {});
        return runJob({
            tool: spec.name,
            summary: op,
            lockKeys: entry.locks || [],
            waitMs,
            run: async (job) => {
                const result = await entry.run(Object.assign({ job }, env), args);
                return Object.assign({ op }, result === undefined ? {} : result);
            },
        });
    };
}

/** 在 Creator 主进程执行一段代码（可用 Editor 和 await），失败时抛 exec_failed。给领域 op 用。 */
async function mainExec(env, code) {
    const reply = await env.link.request("exec", { target: "main", code, timeoutMs: 15000, returnLogs: false }, 25000);
    if (!reply || reply.ok === false) {
        throw new CocosMcpError(ERROR_CODES.EXEC_FAILED, `editor main process: ${(reply && reply.error && reply.error.message) || "no reply"}`);
    }
    return reply.value;
}

module.exports = { defineDomain, domainDefinition, domainGuide, createDomainHandler, describeOp, mainExec };
