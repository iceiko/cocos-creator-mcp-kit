/* 工具面：cocos_status、cocos_job、cocos_exec、cocos_refresh、cocos_logs，以及场景工具、项目动作和领域工具的汇总。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { CocosMcpError, ERROR_CODES } = require("./errors");
const { createCreatorProbe, creatorProbeHint } = require("./creator-process");
const { fileSize, readRange, readTail, parseEditorLog, parseCompileLog, filterEntries, clip } = require("./logs");
const { EditorOps } = require("./editor-ops");
const { createSceneTools, SCENE_DEFINITIONS } = require("./tools-scene");
const { DOMAINS } = require("./domains");
const { domainDefinition, createDomainHandler } = require("./domain");
const { resolveEngineRoot } = require("../headless/engine");
const { scriptTargetInfo } = require("../headless/project-scripts");

const DEFAULT_WAIT_MS = 25000;
const MAX_WAIT_MS = 110000;
const LONG_REQUEST_MS = 15 * 60 * 1000;

const waitMsSchema = {
    type: "integer",
    minimum: 0,
    maximum: MAX_WAIT_MS,
    description: `How long to wait synchronously before returning {status:"running", jobId}. Default ${DEFAULT_WAIT_MS}, at most ${MAX_WAIT_MS} (larger values are lowered to it).`,
};
/** 立即返回的工具也接受 waitMs，让每个工具的参数表一致；传了不起作用。 */
const instantWaitMsSchema = { type: "integer", minimum: 0, description: "Accepted like on every other tool; this one always answers at once." };

const CORE_DEFINITIONS = [
    {
        name: "cocos_status",
        description:
            "State of the Cocos MCP daemon, the Creator editor bridge (online/reloading/offline, asset-db ready, compiling, scene ready, edit mode, dirty, current scene), the headless backend (engine found, compiled scripts, host process) and running jobs. Call first when anything fails.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            properties: {
                live: { type: "boolean", default: true, description: "Query Creator and allow an installed bridge to reconnect. Use false for a fast cached status." },
                waitMs: instantWaitMsSchema,
            },
        },
    },
    {
        name: "cocos_job",
        description:
            "Get, wait for, cancel or list jobs. Any tool that does not finish within its waitMs returns {status:\"running\", jobId}; poll here. action defaults to wait when jobId is given, else list. Cancel stops waiting and drops the result; code already running inside Creator cannot be interrupted.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            properties: {
                action: { type: "string", enum: ["get", "wait", "cancel", "list"] },
                jobId: { type: "string", minLength: 1 },
                waitMs: waitMsSchema,
            },
        },
    },
    {
        name: "cocos_exec",
        description:
            "Run JavaScript. target editor-main = Creator extension main process (has Editor, require); editor-scene = Creator scene process (has cc, cce, Editor, require); headless = the engine in a Node process without Creator (has cc, EditorExtends, workspace, assets, require; nothing is rendered). The code is an async function body: use await and return a value. console output is captured. Returns {value, logs, durationMs}.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["target", "code"],
            properties: {
                target: { type: "string", enum: ["editor-main", "editor-scene", "headless"] },
                code: { type: "string", minLength: 1, maxLength: 200000 },
                timeoutMs: { type: "integer", minimum: 100, maximum: 600000, default: 60000, description: "Hard limit. Default 60000. Creator cannot interrupt running code; the headless host is killed and restarted." },
                waitMs: waitMsSchema,
                returnLogs: { type: "boolean", default: true },
                locks: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 8, description: "Resource lock keys to serialize with other jobs, e.g. \"asset-db\" or a prefab path." },
            },
        },
    },
    {
        name: "cocos_refresh",
        description:
            "Refresh assets in Creator's asset-db, then (by default) wait for script compilation to finish and return compile errors. paths accept db:// URLs, project-relative paths (assets/...) or absolute paths inside the project. Default refreshes db://assets.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            properties: {
                paths: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 50 },
                waitCompile: { type: "boolean", default: true },
                compileGraceMs: { type: "integer", minimum: 0, maximum: 60000, description: "How long to wait for compilation to start after the refresh. Default 1500, or 15000 when scripts changed." },
                waitMs: waitMsSchema,
            },
        },
    },
    {
        name: "cocos_logs",
        description:
            "Read logs. source editor = Creator temp/logs/project.log; compile = script compiler (packer-driver) log; calls = this daemon's call records; daemon = daemon log; headless = console output of the headless host. Newest last.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["source"],
            properties: {
                source: { type: "string", enum: ["editor", "compile", "calls", "daemon", "headless"] },
                level: { type: "string", enum: ["all", "info", "warn", "error"], default: "all" },
                contains: { type: "string", minLength: 1 },
                exclude: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20 },
                sinceMinutes: { type: "number", minimum: 0, maximum: 10080 },
                limit: { type: "integer", minimum: 1, maximum: 500, default: 50 },
                maxChars: { type: "integer", minimum: 100, maximum: 20000, default: 1500, description: "Per-entry character cap." },
                waitMs: instantWaitMsSchema,
            },
        },
    },
];

/** 核心工具（core 组）：始终开启。 */
const CORE_TOOL_NAMES = CORE_DEFINITIONS.concat(SCENE_DEFINITIONS).map((definition) => definition.name);
const DEFINITIONS = CORE_DEFINITIONS.concat(
    SCENE_DEFINITIONS,
    DOMAINS.map((domain) => domainDefinition(domain, waitMsSchema)),
);

/** cocos_exec 超时时补上能做什么：调大 timeoutMs、怎么确认代码是否跑完。其他错误原样返回。 */
function execTimeoutHint(error, timeoutMs, target) {
    if (!error || !/timed out|did not finish within/i.test(error.message || "")) return error;
    const next = target === "headless"
        ? "The headless host was stopped, so the code did not finish; files it had already written stay as written."
        : "Creator cannot interrupt it, so it may still be running: check its effect (cocos_query, or read what it writes), or cocos_logs source editor for its console output. Do not simply re-run code that changes things.";
    error.message = `${error.message}. timeoutMs was ${timeoutMs}; pass a larger timeoutMs (up to 600000) for longer work, and waitMs / cocos_job to wait for it. ${next}`;
    return error;
}

/** 把 paths 参数转换成 asset-db URL。 */
function toDbUrl(projectDir, input) {
    if (input.startsWith("db://")) return input.replace(/\/+$/, "");
    const absolute = path.isAbsolute(input) ? input : path.join(projectDir, input);
    const relative = path.relative(projectDir, absolute).replace(/\\/g, "/");
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
        throw new CocosMcpError(ERROR_CODES.INVALID_PARAMS, `path is outside the project: ${input}`);
    }
    if (relative === "assets" || relative.startsWith("assets/")) return "db://" + relative.replace(/\/+$/, "");
    if (relative.startsWith("extensions/") || relative.startsWith("internal/")) return "db://" + relative;
    throw new CocosMcpError(ERROR_CODES.INVALID_PARAMS, `path is not under assets/: ${input}`);
}

const COMPILE_ERROR_PATTERN = /encountered an? .*error|error TS\d+|SyntaxError|Transform error|failed to (compile|resolve|load)/i;

/** 编译器把 file:// 路径当相对路径拼到了 Creator 的工作目录后面，去掉这段前缀。 */
function tidyCompileMessage(message) {
    return message.replace(/[A-Za-z]:\\[^\r\n:]*?\\file:\\(?=[A-Za-z]:\\)/g, "");
}

/** 编辑器错误只保留消息和前两行调用栈。 */
function tidyEditorError(message) {
    const lines = message.split(/\r?\n/);
    const head = lines.filter((line) => !/^\s+at /.test(line));
    const stack = lines.filter((line) => /^\s+at /.test(line)).slice(0, 2);
    return head.concat(stack).join("\n");
}

function collectCompileIssues(paths, window, now) {
    const compileText = readRange(paths.compileLog, window.compileLogStart, undefined, 8 * 1024 * 1024);
    const compileEntries = parseCompileLog(compileText, now);
    const seen = new Set();
    const errors = [];
    let warnings = 0;
    for (const entry of compileEntries) {
        const isError = entry.level === "error" || (entry.level === "debug" && COMPILE_ERROR_PATTERN.test(entry.message));
        if (entry.level === "warn") warnings += 1;
        if (!isError) continue;
        const message = clip(tidyCompileMessage(entry.message.replace(/^We encountered an? load error: /, "")), 1200);
        const key = message.slice(0, 300);
        if (seen.has(key)) continue;
        seen.add(key);
        errors.push(message);
    }
    const editorEntries = filterEntries(parseEditorLog(readRange(paths.editorLog, window.editorLogStart, undefined, 4 * 1024 * 1024)), { level: "error" });
    return {
        errors: errors.slice(0, 20),
        errorCount: errors.length,
        compilerWarnings: warnings,
        editorErrors: editorEntries.slice(-10).map((entry) => clip(tidyEditorError(entry.message), 800)),
        editorErrorCount: editorEntries.length,
    };
}

function isScriptChange(event) {
    return event.name === "asset-db:asset-change" && event.args && /^(typescript|javascript)$/.test(event.args.importer || "");
}

/**
 * 创建工具表。
 * @param {{projectDir: string, paths: object, link: import("./editor-link").EditorLink, headless: import("./headless-link").HeadlessLink, jobs: import("./jobs").JobManager, daemonSummary: () => object}} ctx
 */
function createTools(ctx) {
    const { link, jobs, paths, projectDir, headless } = ctx;

    /** 无头后端的状态：不启动宿主，只看引擎和脚本编译产物在不在。 */
    function headlessSummary() {
        const out = headless.state();
        if (!out.engine) {
            try {
                out.engine = resolveEngineRoot(projectDir);
            } catch (error) {
                out.available = false;
                out.reason = error.message;
                return out;
            }
        }
        out.available = true;
        if (!out.scripts) {
            const target = scriptTargetInfo(projectDir);
            out.scripts = target.available
                ? { available: true, compiledAt: new Date(target.compiledAt).toISOString() }
                : { available: false, note: "no compiled scripts (open the project in Creator once); project components load as missing scripts and are kept as-is" };
        }
        return out;
    }

    /** 以任务方式执行；在 waitMs 内结束就直接返回结果，否则返回任务号。 */
    async function runJob({ tool, summary, lockKeys, waitMs, run }) {
        const job = jobs.start({ tool, summary, lockKeys, run });
        const done = await jobs.wait(job, waitMs === undefined ? DEFAULT_WAIT_MS : waitMs);
        if (!done) return jobs.view(job);
        if (job.status === "succeeded") {
            return Object.assign({ status: "succeeded", jobId: job.id, elapsedMs: job.endedAt - job.createdAt }, job.result);
        }
        const error = new CocosMcpError(job.error.code, job.error.message, {
            retryable: job.error.retryable,
            retryAfterMs: job.error.retryAfterMs,
            details: Object.assign({ jobId: job.id }, job.error.details ? { cause: job.error.details } : {}),
        });
        throw error;
    }

    const creatorProbe = ctx.creatorProbe || createCreatorProbe({ projectDir });

    /**
     * 编辑器不在线时说明原因：桥扩展装没装、本机有没有 Creator 正开着这个工程。
     * probe 为 false 时不查进程（查一次要启动一个系统命令）。
     */
    async function offlineDetail(probe) {
        const out = { bridgeInstalled: fs.existsSync(path.join(projectDir, "extensions", "cocos-client-mcp-bridge", "package.json")) };
        const running = probe ? await creatorProbe() : null;
        if (running !== null) out.creatorRunning = running;
        if (!out.bridgeInstalled) {
            out.reason = `${running ? "Creator is running this project, but " : ""}the bridge extension is not installed in this project (extensions/cocos-client-mcp-bridge is missing)`;
        } else if (running === true) {
            out.reason = "Creator is running this project but its bridge has not connected; restart Creator once so it loads the extension cocos-client-mcp-bridge, or enable it in the Extension Manager";
        } else if (running === false) {
            out.reason = "Creator is not running this project";
        } else if (probe) {
            out.reason = `Could not check whether Creator is running this project. ${creatorProbeHint()}`;
        }
        return out;
    }

    /** 确认编辑器在线；不在线时把具体原因写进错误信息。 */
    async function requireEditor() {
        try {
            await link.ensureOnline();
        } catch (error) {
            if (error && error.code === ERROR_CODES.EDITOR_OFFLINE) {
                const detail = await offlineDetail(true);
                if (detail.reason) error.message = `editor offline: ${detail.reason}`;
            }
            throw error;
        }
    }

    const ops = new EditorOps({ link, projectDir });
    const sceneTools = createSceneTools({ projectDir, link, ops, runJob, paths, headless, requireEditor, creatorProbe });

    const handlers = {
        async cocos_status({ live }) {
            // 未安装工程桥的独立项目可以直接报告进程状态。保持编辑与保存路径的重连等待。
            let detail;
            if (live && !link.online) {
                detail = await offlineDetail(true);
                if (detail.bridgeInstalled && detail.creatorRunning !== false) await link.ensureOnline().catch(() => {});
            }
            const editor = link.summary();
            if (live && link.online) {
                try {
                    Object.assign(editor, await link.request("state", {}, 4000));
                    if (editor.sceneReady) editor.scene = await sceneTools.sceneSummary();
                } catch (error) {
                    editor.liveError = { code: error.code, message: error.message };
                }
            }
            if (editor.state === "offline") Object.assign(editor, detail || await offlineDetail(Boolean(live)));
            return {
                daemon: ctx.daemonSummary(),
                editor,
                headless: headlessSummary(),
                jobs: { running: jobs.running().map((job) => jobs.view(job, { includeResult: false })), locks: jobs.locks.snapshot() },
            };
        },

        async cocos_job({ action = undefined, jobId, waitMs }) {
            if (!action) action = jobId ? "wait" : "list";
            if (action === "list") {
                return { jobs: Array.from(jobs.jobs.values()).slice(-50).map((job) => jobs.view(job, { includeResult: false })) };
            }
            if (!jobId) throw new CocosMcpError(ERROR_CODES.INVALID_PARAMS, `jobId is required for action ${action}`);
            const job = jobs.get(jobId);
            if (action === "cancel") return jobs.view(jobs.cancel(jobId));
            if (action === "wait") await jobs.wait(job, waitMs === undefined ? DEFAULT_WAIT_MS : waitMs);
            return jobs.view(job);
        },

        async cocos_exec({ target, code, timeoutMs, waitMs, returnLogs, locks }) {
            if (target === "headless") {
                return runJob({
                    tool: "cocos_exec",
                    summary: `headless: ${clip(code.replace(/\s+/g, " "), 80)}`,
                    lockKeys: locks || [],
                    waitMs,
                    run: async (job) => {
                        job.setPhase("executing", { target });
                        const reply = await headless.request("exec", { code, returnLogs }, timeoutMs).catch((error) => {
                            throw execTimeoutHint(error, timeoutMs, "headless");
                        });
                        job.throwIfCancelled();
                        return reply;
                    },
                });
            }
            await requireEditor();
            const bridgeTarget = target === "editor-main" ? "main" : "scene";
            return runJob({
                tool: "cocos_exec",
                summary: `${target}: ${clip(code.replace(/\s+/g, " "), 80)}`,
                lockKeys: locks || [],
                waitMs,
                run: async (job) => {
                    job.setPhase("executing", { target });
                    const reply = await link.request("exec", { target: bridgeTarget, code, timeoutMs, returnLogs }, timeoutMs + 15000).catch((error) => {
                        throw execTimeoutHint(error, timeoutMs, target);
                    });
                    // 桥在 Creator 里超时时把它当作代码的失败结果返回（ok: false），不是请求失败
                    if (reply && reply.ok === false && reply.error) execTimeoutHint(reply.error, timeoutMs, target);
                    job.throwIfCancelled();
                    return reply;
                },
            });
        },

        async cocos_refresh({ paths: inputs, waitCompile, compileGraceMs, waitMs }) {
            const urls = (inputs && inputs.length ? inputs : ["db://assets"]).map((input) => toDbUrl(projectDir, input));
            await link.ensureOnline();
            return runJob({
                tool: "cocos_refresh",
                summary: urls.join(", "),
                lockKeys: ["asset-db"],
                waitMs,
                run: async (job) => {
                    const window = {
                        seq: link.seq,
                        compileLogStart: fileSize(paths.compileLog),
                        editorLogStart: fileSize(paths.editorLog),
                    };
                    const startedAt = Date.now();
                    for (const url of urls) {
                        job.setPhase("refreshing", { url });
                        await link.request("message", { target: "asset-db", message: "refresh-asset", args: [url], timeoutMs: LONG_REQUEST_MS }, LONG_REQUEST_MS + 5000);
                        job.throwIfCancelled();
                    }
                    const refreshMs = Date.now() - startedAt;
                    const sinceRefresh = link.eventsSince(window.seq);
                    const changedScripts = sinceRefresh.filter(isScriptChange).map((event) => event.args.url || event.args.path).filter(Boolean);
                    const result = { refreshed: urls, refreshMs, changedScripts: changedScripts.slice(0, 50) };
                    if (!waitCompile) return result;

                    const grace = compileGraceMs !== undefined ? compileGraceMs : changedScripts.length ? 15000 : 1500;
                    let sinceSeq = window.seq;
                    let compileStartedAt;
                    let cycles = 0;
                    for (;;) {
                        job.setPhase("waiting-compile-start", { graceMs: grace });
                        const start = await link.waitForEvent((event) => event.name === "programming:compile-start", { sinceSeq, timeoutMs: cycles === 0 ? grace : 800, signal: job.signal });
                        if (!start) break;
                        if (!compileStartedAt) compileStartedAt = start.at;
                        job.setPhase("compiling", { since: new Date(start.at).toISOString() });
                        const end = await link.waitForEvent((event) => event.name === "programming:compiled", { sinceSeq: start.seq, timeoutMs: LONG_REQUEST_MS, signal: job.signal });
                        if (!end) throw new CocosMcpError(ERROR_CODES.TIMEOUT, "script compilation did not finish within 15 minutes", { retryable: true });
                        sinceSeq = end.seq;
                        cycles += 1;
                    }
                    if (cycles === 0) {
                        result.compile = { ran: false, compiling: link.compiling };
                        return result;
                    }
                    job.setPhase("collecting-errors");
                    const issues = collectCompileIssues(paths, window, Date.now());
                    result.compile = Object.assign({ ran: true, cycles, durationMs: Date.now() - compileStartedAt, ok: issues.errorCount === 0 }, issues);
                    return result;
                },
            });
        },

        async cocos_logs({ source, level, contains, exclude, sinceMinutes, limit, maxChars }) {
            const sinceTime = sinceMinutes !== undefined ? Date.now() - sinceMinutes * 60000 : undefined;
            let entries;
            if (source === "editor") {
                entries = parseEditorLog(readTail(paths.editorLog, 4 * 1024 * 1024));
            } else if (source === "compile") {
                entries = parseCompileLog(readTail(paths.compileLog, 4 * 1024 * 1024));
            } else if (source === "headless") {
                // 宿主的 console 输出是纯文本，没有逐行时间
                const stamp = Date.now();
                entries = readTail(headless.logFile(), 2 * 1024 * 1024)
                    .split(/\r?\n/)
                    .filter(Boolean)
                    .map((line) => ({ time: stamp, level: /error|exception|failed/i.test(line) ? "error" : /warn/i.test(line) ? "warn" : "info", message: line }));
            } else {
                const file = ctx.logFile(source);
                entries = readTail(file, 4 * 1024 * 1024)
                    .split(/\r?\n/)
                    .filter(Boolean)
                    .map((line) => {
                        try {
                            const record = JSON.parse(line);
                            return { time: Date.parse(record.at), level: record.level || (record.error ? "error" : "info"), message: line, record };
                        } catch {
                            return null;
                        }
                    })
                    .filter(Boolean);
            }
            const filtered = filterEntries(entries, { level, contains, sinceTime, exclude });
            const picked = filtered.slice(-limit);
            return {
                source,
                total: filtered.length,
                returned: picked.length,
                entries: picked.map((entry) => {
                    if (entry.record) {
                        const record = Object.assign({}, entry.record);
                        delete record.at;
                        return { time: new Date(entry.time).toISOString(), level: entry.level, record };
                    }
                    return { time: new Date(entry.time).toISOString(), level: entry.level, message: clip(entry.message, maxChars) };
                }),
            };
        },
    };

    Object.assign(handlers, sceneTools.handlers);

    const domainEnv = { ops, link, headless, projectDir, paths, checkHeadlessWrite: sceneTools.checkHeadlessWrite };
    for (const domain of DOMAINS) {
        handlers[domain.name] = createDomainHandler(domain, { runJob, requireEditor, env: domainEnv });
    }

    return { definitions: DEFINITIONS, handlers };
}

module.exports = { DEFINITIONS, CORE_TOOL_NAMES, createTools, toDbUrl, collectCompileIssues, tidyCompileMessage, DEFAULT_WAIT_MS, MAX_WAIT_MS };
