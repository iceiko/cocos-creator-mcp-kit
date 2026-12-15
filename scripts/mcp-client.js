"use strict";

const { spawn, execFile } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const readline = require("node:readline");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");

const run = promisify(execFile);
const cli = path.resolve(__dirname, "../tools/cocos-mcp/cli.js");

// A small stdio client for the isolated demo. Only one request is in flight at a time.
async function connect(project, engineRoot, groups = "core") {
    const env = { ...process.env, COCOS_MCP_ENGINE_ROOT: engineRoot, COCOS_MCP_GROUPS: groups };
    delete env.COCOS_MCP_ALLOW_EXEC;
    delete env.COCOS_MCP_EXCLUDE_GROUPS;
    const child = spawn(process.execPath, [cli, "mcp", "--project", project], { env, windowsHide: true });
    let sequence = 0;
    let failure;
    let pending;
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-1024); });
    function fail(error) {
        failure = error;
        if (pending) pending.reject(error);
    }
    child.on("error", fail);
    child.stdin.on("error", fail);
    const closed = new Promise((resolve) => child.once("close", (code) => {
        fail(new Error(`MCP process exited (${code}). ${stderr.trim()}`));
        resolve();
    }));
    const reader = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    reader.on("line", (line) => {
        try {
            const message = JSON.parse(line);
            if (!pending || message.id !== pending.id) return;
            if (message.error) pending.reject(new Error(message.error.message));
            else pending.resolve(message.result);
        } catch (error) {
            fail(error);
        }
    });
    function send(message) {
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
    }
    async function request(method, params) {
        if (failure) throw failure;
        if (pending) throw new Error("Expected the previous MCP request to finish first");
        const id = ++sequence;
        let timer;
        try {
            return await new Promise((resolve, reject) => {
                pending = { id, resolve, reject };
                timer = setTimeout(() => reject(new Error(`Timed out waiting for ${method}`)), 125000);
                send({ id, method, params });
            });
        } finally {
            clearTimeout(timer);
            pending = undefined;
        }
    }
    async function call(name, args = {}) {
        const reply = await request("tools/call", { name, arguments: { waitMs: 100000, ...args } });
        const result = JSON.parse(reply.content[0].text);
        if (reply.isError) throw Object.assign(new Error(result.error.message), { code: result.error.code });
        if (result.status === "running") throw new Error(`${name} exceeded the demo time limit`);
        return result;
    }
    async function stop() {
        child.stdin.end();
        const timer = setTimeout(() => child.kill(), 4000);
        await closed;
        clearTimeout(timer);
        await run(process.execPath, [cli, "stop", "--project", project], { env, windowsHide: true, timeout: 15000 });
        const discovery = path.join(project, "temp/cocos-mcp/daemon.json");
        for (let i = 0; i < 100 && fs.existsSync(discovery); ++i) await delay(50);
        if (fs.existsSync(discovery)) throw new Error("The demo daemon is still running");
    }
    try {
        await request("initialize", {
            protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "cocos-creator-mcp-demo", version: "1" },
        });
        send({ method: "notifications/initialized" });
        const { tools } = await request("tools/list", {});
        if (tools.some((tool) => tool.name === "cocos_exec")) throw new Error("Demo expects code execution to be disabled");
        const status = await call("cocos_status", { live: false });
        if (!status.headless.available) throw new Error(status.headless.reason);
        return { call, stop, pid: status.daemon.pid };
    } catch (error) {
        await stop();
        throw error;
    }
}

module.exports = { connect };
