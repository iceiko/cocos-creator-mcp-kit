/* MCP stdio 前端：只做协议转换。工具列表在本地返回，工具调用转发给工程守护进程（不在就拉起）。 */
"use strict";

const fs = require("node:fs");
const readline = require("node:readline");
const { DEFAULT_WAIT_MS } = require("./tools");
const { allowedToolNames, clientScope, listResources, readResource } = require("./surface");
const { connectFront } = require("./front-connection");
const { CocosMcpError, ERROR_CODES, toWireError } = require("./errors");

const SERVER_INFO = { name: "cocos-mcp", version: require("../../../package.json").version };
const SUPPORTED_PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

/**
 * @param {{projectDir: string, codeHash: string, input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream, log?: (msg: string) => void}} options
 */
function runMcpStdio(options) {
    const input = options.input || process.stdin;
    const output = options.output || process.stdout;
    const log = options.log || ((message) => process.stderr.write(`[cocos-mcp] ${message}\n`));
    let connection = null;
    let connecting = null;

    const send = (message) => output.write(JSON.stringify(message) + "\n");
    // 工具组在启动时按环境变量定下来；配错了组名就在这里报错退出
    const allowedTools = allowedToolNames();
    const { definitions, groups, allowed } = clientScope(allowedTools);
    const resourceScope = { groups, projectDir: options.projectDir };

    async function daemon() {
        if (connection && !connection.peer.closed) return connection.peer;
        if (!connecting) {
            connecting = connectFront(options.projectDir, { role: "front", client: "mcp-stdio", pid: process.pid, allowedTools }, { codeHash: options.codeHash, log })
                .then((result) => {
                    connection = result;
                    result.peer.once("close", () => {
                        if (connection === result) connection = null;
                    });
                    return result.peer;
                })
                .finally(() => {
                    connecting = null;
                });
        }
        return connecting;
    }

    function toolResult(payload, isError) {
        const content = [{ type: "text", text: JSON.stringify(payload) }];
        // 截图：结果里带 image.inline 时把文件内容作为图片一并返回
        const image = payload && payload.image;
        if (!isError && image && image.inline && image.path) {
            try {
                content.push({ type: "image", data: fs.readFileSync(image.path).toString("base64"), mimeType: image.mimeType || "image/png" });
            } catch (error) {
                log(`could not inline ${image.path}: ${error.message}`);
            }
        }
        return { content, isError: Boolean(isError) };
    }

    async function callTool(params) {
        const name = params && params.name;
        const args = (params && params.arguments) || {};
        if (!allowed.has(name)) {
            return toolResult({ error: { code: ERROR_CODES.NOT_FOUND, message: `unknown or disabled tool ${name}`, retryable: false } }, true);
        }
        const waitMs = Number.isInteger(args.waitMs) ? args.waitMs : DEFAULT_WAIT_MS;
        try {
            const peer = await daemon();
            // 守护进程保证在 waitMs 附近返回；这里的时限只是兜底
            const outcome = await peer.request("tools/call", { name, arguments: args }, waitMs + 30000);
            return outcome.ok ? toolResult(outcome.result, false) : toolResult({ error: outcome.error }, true);
        } catch (error) {
            const wire = toWireError(error);
            if (wire.code === ERROR_CODES.INTERNAL) wire.code = ERROR_CODES.DAEMON_UNAVAILABLE;
            wire.retryable = wire.code !== ERROR_CODES.INVALID_PARAMS;
            return toolResult({ error: wire }, true);
        }
    }

    async function handle(message) {
        const { id, method, params } = message;
        const isRequest = id !== undefined && id !== null;
        try {
            let result;
            switch (method) {
                case "initialize": {
                    const requested = params && params.protocolVersion;
                    result = {
                        protocolVersion: SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0],
                        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
                        serverInfo: SERVER_INFO,
                        instructions:
                            "Cocos Creator 3.8.8 tools for this project. Domain tools (cocos_editor and others) take {op, params}. Use op \"help\" or resource cocos://guide/<tool> for parameters. For {status:\"running\", jobId}, poll with cocos_job. On failure read error.code and error.message. Retry only when error.retryable is true, honoring error.retryAfterMs. Check cocos_status when unsure.",
                    };
                    // 预热：初始化时就连接或拉起守护进程，首个工具调用不必等
                    daemon().catch((error) => log(`daemon warm-up failed: ${error.message}`));
                    break;
                }
                case "ping":
                    result = {};
                    break;
                case "tools/list":
                    result = { tools: definitions };
                    break;
                case "tools/call":
                    result = await callTool(params);
                    break;
                case "resources/list":
                    result = { resources: listResources(resourceScope) };
                    break;
                case "resources/templates/list":
                    result = { resourceTemplates: [] };
                    break;
                case "resources/read":
                    try {
                        result = { contents: [readResource(params && params.uri, resourceScope)] };
                    } catch (error) {
                        throw Object.assign(new Error(error.message), { rpcCode: -32002 });
                    }
                    break;
                case "prompts/list":
                    result = { prompts: [] };
                    break;
                default:
                    if (!isRequest) return;
                    throw Object.assign(new Error(`method not found: ${method}`), { rpcCode: -32601 });
            }
            if (isRequest) send({ jsonrpc: "2.0", id, result });
        } catch (error) {
            if (isRequest) send({ jsonrpc: "2.0", id, error: { code: error.rpcCode || -32603, message: error.message } });
        }
    }

    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    rl.on("line", (line) => {
        const text = line.trim();
        if (!text) return;
        let message;
        try {
            message = JSON.parse(text);
        } catch {
            send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
            return;
        }
        handle(message);
    });
    return new Promise((resolve) => {
        rl.on("close", () => {
            if (connection) connection.peer.close();
            resolve();
        });
    });
}

module.exports = { runMcpStdio, SERVER_INFO, CocosMcpError };
