/* 判断本机有没有 Creator 进程正开着这个工程。状态查询可使用缓存，写入前可请求刷新。 */
"use strict";

const { execFile } = require("node:child_process");

const PROBE_TIMEOUT_MS = 4000;
const DEFAULT_TTL_MS = 10000;

const normalize = (text) => text.replace(/\\/g, "/").replace(/"/g, "").toLowerCase();

/** 命令行是否是用 --project 打开这个工程目录的 Creator 主进程。 */
function commandLineOpensProject(commandLine, projectDir) {
    const line = normalize(commandLine);
    const dir = normalize(projectDir).replace(/\/+$/, "");
    const at = line.indexOf("--project");
    if (at < 0) return false;
    const rest = line.slice(at + "--project".length).replace(/^[=\s]+/, "");
    return rest === dir || rest === `${dir}/` || rest.startsWith(`${dir} `) || rest.startsWith(`${dir}/ `);
}

/** 列出本机 Creator 进程的命令行；这个平台查不了或查询失败时返回 null。 */
function listCreatorCommandLines(platform = process.platform) {
    return new Promise((resolve) => {
        const done = (error, stdout) => {
            if (error) resolve(null);
            else resolve(String(stdout).split(/\r?\n/).map((line) => line.trim()).filter((line) => /cocoscreator/i.test(line)));
        };
        const options = { timeout: PROBE_TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024 };
        if (platform === "win32") {
            execFile("pwsh.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='CocosCreator.exe'\" | ForEach-Object { $_.CommandLine }"], options, done);
        } else if (platform === "darwin" || platform === "linux") {
            execFile("ps", ["-axo", "command="], options, done);
        } else {
            resolve(null);
        }
    });
}

/**
 * @param {{projectDir: string, list?: () => Promise<string[] | null>, ttlMs?: number, now?: () => number}} options
 * @returns {(options?: {fresh?: boolean}) => Promise<boolean | null>} true 正开着，false 没开，null 不知道
 */
function createCreatorProbe({ projectDir, list = listCreatorCommandLines, ttlMs = DEFAULT_TTL_MS, now = Date.now }) {
    let cachedAt = -Infinity;
    let cached = null;
    let pending = null;
    return ({ fresh = false } = {}) => {
        if (!fresh && now() - cachedAt < ttlMs) return Promise.resolve(cached);
        if (!pending) {
            pending = Promise.resolve()
                .then(() => list())
                .then(
                    (lines) => (Array.isArray(lines) ? lines.some((line) => commandLineOpensProject(line, projectDir)) : null),
                    () => null,
                )
                .then((value) => {
                    cached = value;
                    cachedAt = now();
                    pending = null;
                    return value;
                });
        }
        return pending;
    };
}

module.exports = { createCreatorProbe, commandLineOpensProject, listCreatorCommandLines };
