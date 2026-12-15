/* 工程守护进程：每个工程目录一个。接受前端和编辑器桥的连接，执行工具调用，管理任务与日志。 */
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { Peer } = require("./wire");
const { CocosMcpError, ERROR_CODES, toWireError } = require("./errors");
const { JobManager } = require("./jobs");
const { EditorLink } = require("./editor-link");
const { HeadlessLink } = require("./headless-link");
const { JsonlWriter, AsyncJsonlWriter, dayStamp, clip } = require("./logs");
const { runtimePaths, samePath } = require("./paths");
const { validateArguments } = require("./schema");
const { createTools, MAX_WAIT_MS } = require("./tools");
const { allowedToolNames, clientScope, listResources, readResource } = require("./surface");
const { PROTOCOL_VERSION } = require("./discovery");

const DEFAULT_IDLE_MS = 30 * 60 * 1000;

function summarizeArgs(name, args) {
    if (!args || typeof args !== "object") return args;
    const copy = Object.assign({}, args);
    if (typeof copy.code === "string") copy.code = `${copy.code.length} chars: ${clip(copy.code.replace(/\s+/g, " "), 120)}`;
    const text = JSON.stringify(copy);
    return text.length > 600 ? clip(text, 600) : copy;
}

/**
 * @param {{projectDir: string, codeHash: string, idleMs?: number, startupGraceMs?: number, onStop?: Function, headless?: {hostFile?: string, idleMs?: number, env?: object}}} options
 */
function createDaemon(options) {
    const projectDir = options.projectDir;
    const paths = runtimePaths(projectDir);
    const idleMs = options.idleMs || DEFAULT_IDLE_MS;
    const token = crypto.randomBytes(18).toString("base64url");
    const startedAt = Date.now();
    const callLog = new JsonlWriter(paths.logDir, "calls");
    const daemonLog = new AsyncJsonlWriter(paths.logDir, "daemon");
    const link = new EditorLink({ startupGraceMs: options.startupGraceMs });
    const jobs = new JobManager();
    const fronts = new Set();
    let server = null;
    let lastActivity = Date.now();
    let idleTimer = null;
    let stopping = null;

    const log = (level, message, extra) => daemonLog.write(Object.assign({ level, message, pid: process.pid }, extra || {}));
    const headless = new HeadlessLink(Object.assign({ projectDir, logDir: paths.logDir, log }, options.headless));

    const tools = createTools({
        projectDir,
        paths,
        link,
        headless,
        jobs,
        creatorProbe: options.creatorProbe,
        logFile: (source) => path.join(paths.logDir, `${source === "calls" ? "calls" : "daemon"}-${dayStamp()}.jsonl`),
        daemonSummary: () => ({
            pid: process.pid,
            projectDir,
            codeHash: options.codeHash,
            startedAt: new Date(startedAt).toISOString(),
            uptimeMs: Date.now() - startedAt,
            fronts: fronts.size,
            idleExitAfterMs: idleMs,
        }),
    });
    const definitionByName = new Map(tools.definitions.map((definition) => [definition.name, definition]));

    function statusBrief() {
        return { editor: link.state(), compiling: link.online ? link.compiling : undefined, runningJobs: jobs.running().length };
    }

    async function callTool(name, rawArgs, scope = clientScope(allowedToolNames())) {
        const started = Date.now();
        lastActivity = started;
        const definition = definitionByName.get(name);
        let outcome;
        try {
            if (!definition || !scope.allowed.has(name)) {
                throw new CocosMcpError(ERROR_CODES.NOT_FOUND, `unknown or disabled tool ${name}`);
            }
            // waitMs 超过上限时按上限等，不报错：等不完的照样转成任务，用 cocos_job 继续等
            const requestedWait = rawArgs && rawArgs.waitMs;
            const clampWait = Number.isInteger(requestedWait) && requestedWait > MAX_WAIT_MS;
            const args = validateArguments(definition.inputSchema, clampWait ? Object.assign({}, rawArgs, { waitMs: MAX_WAIT_MS }) : rawArgs);
            const visible = (job) => scope.allowed.has(job.tool);
            // Job IDs survive reconnects. Reading or cancelling a job still requires its tool.
            if (name === "cocos_job" && args.jobId && !visible(jobs.get(args.jobId))) {
                throw new CocosMcpError(ERROR_CODES.NOT_FOUND, `job ${args.jobId} not found`);
            }
            const result = await tools.handlers[name](args);
            if (name === "cocos_status") {
                result.toolGroups = scope.groups;
                result.execEnabled = scope.allowed.has("cocos_exec");
                result.jobs.running = result.jobs.running.filter(visible);
                const ids = new Set(result.jobs.running.map((job) => job.jobId));
                result.jobs.locks = Object.fromEntries(Object.entries(result.jobs.locks).filter(([, id]) => ids.has(id)));
            } else if (name === "cocos_job" && result.jobs) {
                result.jobs = result.jobs.filter(visible);
            } else if (name === "cocos_logs" && result.source === "calls") {
                result.entries = result.entries.filter(({ record }) => record && visible(record));
                result.returned = result.entries.length;
            }
            if (clampWait && result && typeof result === "object" && !Array.isArray(result)) {
                result.waitMsNote = `waitMs ${requestedWait} is above the maximum ${MAX_WAIT_MS}; waited ${MAX_WAIT_MS} ms instead. Work that takes longer becomes a job: poll it with cocos_job.`;
            }
            outcome = { ok: true, result };
        } catch (error) {
            const wire = toWireError(error);
            wire.status = statusBrief();
            outcome = { ok: false, error: wire };
        }
        lastActivity = Date.now();
        const record = { tool: name, args: scope.allowed.has(name) ? summarizeArgs(name, rawArgs) : undefined, durationMs: lastActivity - started };
        if (outcome.ok) {
            record.status = outcome.result && outcome.result.status ? outcome.result.status : "ok";
            if (outcome.result && outcome.result.jobId) record.jobId = outcome.result.jobId;
        } else {
            record.level = "error";
            record.error = { code: outcome.error.code, message: clip(outcome.error.message, 300) };
        }
        callLog.write(record);
        return outcome;
    }

    function handleFront(peer, hello) {
        const scope = clientScope(hello.allowedTools);
        const resourceScope = { projectDir, groups: scope.groups };
        fronts.add(peer);
        peer.once("close", () => fronts.delete(peer));
        peer.setRequestHandler(async (method, params) => {
            lastActivity = Date.now();
            switch (method) {
                case "ping":
                    return { pong: true };
                case "tools/list":
                    return { tools: scope.definitions };
                case "tools/call":
                    return callTool(params && params.name, params && params.arguments, scope);
                case "resources/list":
                    return { resources: listResources(resourceScope) };
                case "resources/read":
                    return { contents: [readResource(params && params.uri, resourceScope)] };
                case "shutdown": {
                    const force = params && params.force === true;
                    if (!force && jobs.running().length > 0) {
                        throw new CocosMcpError(ERROR_CODES.CONFLICT, `${jobs.running().length} jobs still running`, { retryable: true, retryAfterMs: 5000 });
                    }
                    setTimeout(() => stop(`shutdown requested: ${(params && params.reason) || "client"}`), 50);
                    return { stopping: true };
                }
                default:
                    throw new CocosMcpError(ERROR_CODES.NOT_FOUND, `unknown method ${method}`);
            }
        });
        log("info", "front connected", { client: hello.client });
    }

    function handleBridge(peer, hello) {
        if (!hello.projectPath || !samePath(hello.projectPath, projectDir)) {
            throw new CocosMcpError(ERROR_CODES.CONFLICT, `bridge project ${hello.projectPath} does not match daemon project ${projectDir}`);
        }
        peer.setRequestHandler(async (method) => {
            if (method === "ping") return { pong: true };
            throw new CocosMcpError(ERROR_CODES.NOT_FOUND, `unknown method ${method}`);
        });
        peer.once("close", () => log("info", "bridge disconnected"));
        // 桥答得上 ping 才算在线：握手应答和桥挂上请求处理之间有一小段空档，这时发过去的请求会被拒
        (async () => {
            for (let attempt = 0; attempt < 40 && !peer.closed; attempt++) {
                try {
                    await peer.request("ping", {}, 2000);
                    link.attach(peer, hello);
                    log("info", "bridge connected", { creatorPid: hello.pid, creatorVersion: hello.creatorVersion });
                    return;
                } catch {
                    if (peer.closed) return;
                    await new Promise((resolve) => setTimeout(resolve, 50));
                }
            }
            if (!peer.closed) {
                log("error", "bridge did not answer ping; closing the connection");
                peer.close();
            }
        })();
    }

    function onConnection(socket) {
        const peer = new Peer(socket);
        let role = null;
        const handshakeTimer = setTimeout(() => {
            if (!role) peer.close();
        }, 5000);
        peer.on("socket-error", () => {});
        peer.setRequestHandler(async (method, params) => {
            if (method !== "hello") throw new CocosMcpError(ERROR_CODES.UNAUTHORIZED, "hello required");
            const hello = params || {};
            if (hello.token !== token) throw new CocosMcpError(ERROR_CODES.UNAUTHORIZED, "bad token");
            clearTimeout(handshakeTimer);
            role = hello.role;
            if (role === "front") handleFront(peer, hello);
            else if (role === "bridge") handleBridge(peer, hello);
            else throw new CocosMcpError(ERROR_CODES.INVALID_PARAMS, `unknown role ${role}`);
            return { protocol: PROTOCOL_VERSION, codeHash: options.codeHash, pid: process.pid, runningJobs: jobs.running().length };
        });
    }

    function writeDaemonFile(port) {
        fs.mkdirSync(paths.runtimeDir, { recursive: true });
        const info = { pid: process.pid, port, token, protocol: PROTOCOL_VERSION, codeHash: options.codeHash, projectDir, startedAt: new Date(startedAt).toISOString() };
        const tmp = paths.daemonFile + "." + process.pid + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(info, null, 2), { mode: 0o600, flag: "wx" });
        fs.renameSync(tmp, paths.daemonFile);
    }

    function removeDaemonFile() {
        try {
            const info = JSON.parse(fs.readFileSync(paths.daemonFile, "utf8"));
            if (info.pid === process.pid) fs.unlinkSync(paths.daemonFile);
        } catch {
            // 已被替换或删除
        }
    }

    function checkIdle() {
        if (stopping) return;
        const busy = fronts.size > 0 || link.online || jobs.running().length > 0;
        if (busy) {
            lastActivity = Date.now();
            return;
        }
        if (Date.now() - lastActivity > idleMs) stop("idle");
    }

    function start() {
        return new Promise((resolve, reject) => {
            server = net.createServer(onConnection);
            server.once("error", reject);
            server.listen(0, "127.0.0.1", () => {
                const port = server.address().port;
                writeDaemonFile(port);
                idleTimer = setInterval(checkIdle, Math.min(60000, Math.max(1000, Math.floor(idleMs / 4))));
                log("info", "daemon started", { port, codeHash: options.codeHash });
                resolve({ port, token });
            });
        });
    }

    function stop(reason) {
        if (stopping) return stopping;
        log("info", "daemon stopping", { reason });
        clearInterval(idleTimer);
        removeDaemonFile();
        for (const peer of fronts) peer.close();
        if (link.peer) link.peer.close();
        if (server) server.close();
        stopping = headless.stop("daemon stopping")
            .then(() => daemonLog.flush())
            .then(() => { if (options.onStop) options.onStop(reason); });
        return stopping;
    }

    return { start, stop, link, headless, jobs, callTool, paths, get token() { return token; } };
}

module.exports = { createDaemon };
