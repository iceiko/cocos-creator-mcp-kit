/* 按工程目录发现守护进程；找不到就拉起一个。多个前端同时启动时用目录锁串行。 */
"use strict";

const childProcess = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { Peer } = require("./wire");
const { runtimePaths, TOOL_ROOT } = require("./paths");
const { CocosMcpError, ERROR_CODES } = require("./errors");

const PROTOCOL_VERSION = 1;

function readDaemonFile(projectDir) {
    const { daemonFile } = runtimePaths(projectDir);
    try {
        const info = JSON.parse(fs.readFileSync(daemonFile, "utf8"));
        if (info && Number.isInteger(info.port) && typeof info.token === "string") return info;
    } catch {
        // 不存在或写了一半
    }
    return null;
}

function isProcessAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === "EPERM";
    }
}

function connectSocket(port, timeoutMs) {
    return new Promise((resolve, reject) => {
        const socket = net.connect({ host: "127.0.0.1", port });
        const timer = setTimeout(() => {
            socket.destroy();
            reject(new Error("connect timeout"));
        }, timeoutMs);
        socket.once("connect", () => {
            clearTimeout(timer);
            resolve(socket);
        });
        socket.once("error", (error) => {
            clearTimeout(timer);
            reject(error);
        });
    });
}

/**
 * 连接守护进程并完成握手。
 * @returns {Promise<{peer: Peer, info: object, hello: object} | null>} 守护进程不在时返回 null。
 */
/**
 * 连接工程的守护进程并握手。requestHandler 在握手之前就挂上：
 * 守护进程收到 hello 后可能立刻发请求，晚挂会丢。
 */
async function connectDaemon(projectDir, hello, { timeoutMs = 3000, requestHandler } = {}) {
    // Only front ends load the tool catalog. The Creator bridge ships a small transport subset.
    if (hello.role === "front" && hello.allowedTools === undefined) {
        hello = { ...hello, allowedTools: require("./surface").allowedToolNames() };
    }
    const info = readDaemonFile(projectDir);
    if (!info) return null;
    if (info.pid && !isProcessAlive(info.pid)) return null;
    let socket;
    try {
        socket = await connectSocket(info.port, timeoutMs);
    } catch {
        return null;
    }
    const peer = new Peer(socket);
    if (requestHandler) peer.setRequestHandler(requestHandler);
    try {
        const reply = await peer.request("hello", Object.assign({ token: info.token, protocol: PROTOCOL_VERSION }, hello), timeoutMs);
        return { peer, info, hello: reply };
    } catch (error) {
        peer.close();
        if (error.code === ERROR_CODES.UNAUTHORIZED) return null;
        throw error;
    }
}

function tryAcquireLock(lockDir) {
    try {
        fs.mkdirSync(lockDir);
        return true;
    } catch (error) {
        if (error.code !== "EEXIST") throw error;
        try {
            const age = Date.now() - fs.statSync(lockDir).mtimeMs;
            if (age > 20000) {
                fs.rmdirSync(lockDir);
                fs.mkdirSync(lockDir);
                return true;
            }
        } catch {
            // 另一个进程刚释放或刚抢到
        }
        return false;
    }
}

function spawnDaemon(projectDir, nodePath) {
    const { logDir } = runtimePaths(projectDir);
    fs.mkdirSync(logDir, { recursive: true });
    const env = Object.assign({}, process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    const child = childProcess.spawn(nodePath || process.execPath, [path.join(TOOL_ROOT, "cli.js"), "daemon", "--project", projectDir], {
        cwd: projectDir,
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env,
    });
    child.unref();
    return child.pid;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 连接守护进程；不在就拉起。codeHash 与运行中的守护进程不同且它空闲时，让它退出后重新拉起。
 */
async function connectOrSpawn(projectDir, hello, { codeHash, spawnTimeoutMs = 15000, log = () => {} } = {}) {
    const { runtimeDir, spawnLock } = runtimePaths(projectDir);
    fs.mkdirSync(runtimeDir, { recursive: true });
    const deadline = Date.now() + spawnTimeoutMs;
    let spawned = false;
    let restartRequested = false;
    while (Date.now() < deadline) {
        const connection = await connectDaemon(projectDir, hello);
        if (connection) {
            const stale = codeHash && connection.hello.codeHash !== codeHash;
            if (!stale || restartRequested) return connection;
            if (connection.hello.runningJobs > 0) {
                log(`the Cocos MCP tool code changed since the running daemon started (${connection.hello.codeHash} → ${codeHash}), but it still has ${connection.hello.runningJobs} running job(s), so this session uses the old code. Results stay valid for the old code; to switch, wait for the jobs (cocos_job list) and restart (cli.js stop, or reconnect the MCP client).`);
                return connection;
            }
            log(`the Cocos MCP tool code changed since the running daemon started (${connection.hello.codeHash} → ${codeHash}); restarting it so this call uses the new code. Nothing to do: the headless host restarts with it, and earlier results are unaffected.`);
            restartRequested = true;
            try {
                await connection.peer.request("shutdown", { reason: "code-changed" }, 3000);
            } catch {
                // 守护进程退出时连接会断开
            }
            connection.peer.close();
            const oldPid = connection.info.pid;
            for (let i = 0; i < 50 && isProcessAlive(oldPid); i++) await sleep(100);
            continue;
        }
        if (!spawned && tryAcquireLock(spawnLock)) {
            try {
                const again = await connectDaemon(projectDir, hello);
                if (again) return again;
                spawnDaemon(projectDir);
                spawned = true;
                log("daemon spawned");
                for (let i = 0; i < 100; i++) {
                    await sleep(100);
                    const ready = await connectDaemon(projectDir, hello);
                    if (ready) return ready;
                }
            } finally {
                try {
                    fs.rmdirSync(spawnLock);
                } catch {
                    // 已被清理
                }
            }
        }
        await sleep(200);
    }
    throw new CocosMcpError(ERROR_CODES.DAEMON_UNAVAILABLE, `cocos-mcp daemon did not start within ${spawnTimeoutMs}ms; see temp/cocos-mcp/logs/`, {
        retryable: true,
        retryAfterMs: 3000,
    });
}

module.exports = { PROTOCOL_VERSION, readDaemonFile, isProcessAlive, connectDaemon, connectOrSpawn, spawnDaemon };
