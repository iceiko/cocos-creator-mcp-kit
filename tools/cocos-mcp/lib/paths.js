/* 工程目录与 Cocos MCP 运行文件的位置。运行文件都在被 Git 忽略的 temp/cocos-mcp/ 下。 */
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const TOOL_ROOT = path.resolve(__dirname, "..");
/** 本工具位于 <工程>/tools/cocos-mcp，默认工程就是它所在的工程。 */
const DEFAULT_PROJECT_DIR = path.resolve(TOOL_ROOT, "../..");

function normalizeProjectDir(projectDir) {
    const resolved = path.resolve(projectDir || DEFAULT_PROJECT_DIR);
    let real = resolved;
    try {
        real = fs.realpathSync.native(resolved);
    } catch {
        // 目录不存在时由调用方报错
    }
    return real;
}

/** 比较路径时忽略 Windows 的大小写与分隔符差异。 */
function samePath(a, b) {
    const norm = (p) => path.resolve(p).replace(/[\\/]+$/, "").replace(/\\/g, "/");
    return process.platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

function runtimePaths(projectDir) {
    const runtimeDir = path.join(projectDir, "temp", "cocos-mcp");
    return {
        runtimeDir,
        daemonFile: path.join(runtimeDir, "daemon.json"),
        spawnLock: path.join(runtimeDir, "spawn.lock"),
        logDir: path.join(runtimeDir, "logs"),
        editorLog: path.join(projectDir, "temp", "logs", "project.log"),
        compileLog: path.join(projectDir, "temp", "programming", "packer-driver", "logs", "debug.log"),
    };
}

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
        return null;
    }
}

function readProjectPackage(projectDir) {
    return readJson(path.join(projectDir, "package.json")) || {};
}

function readProjectSettings(projectDir) {
    const project = readJson(path.join(projectDir, "settings", "v2", "packages", "project.json")) || {};
    return {
        designResolution: project.general?.designResolution || null,
        layers: project.layer,
        sortingLayers: project["sorting-layer"]?.layers,
    };
}

function assertProjectDir(projectDir) {
    const { creator } = readProjectPackage(projectDir);
    if (!creator?.version) {
        throw new Error(`not a Cocos Creator project (package.json without creator.version): ${projectDir}`);
    }
    return creator.version;
}

/** 守护进程代码指纹：代码变了，前端会让旧守护进程退出并拉起新的。 */
function computeCodeHash(projectDir = DEFAULT_PROJECT_DIR, env = process.env) {
    const hash = crypto.createHash("sha1");
    // lib/ 和 headless/ 连同子目录（如 lib/domains）一起算
    const addDir = (dir, prefix) => {
        const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        for (const entry of entries) {
            const rel = `${prefix}/${entry.name}`;
            if (entry.isDirectory()) {
                addDir(path.join(dir, entry.name), rel);
            } else if (entry.name.endsWith(".js")) {
                hash.update(rel);
                hash.update(fs.readFileSync(path.join(dir, entry.name)));
            }
        }
    };
    addDir(path.join(TOOL_ROOT, "lib"), "lib");
    hash.update(fs.readFileSync(path.join(TOOL_ROOT, "cli.js")));
    addDir(path.join(TOOL_ROOT, "headless"), "headless");
    hash.update(fs.readFileSync(path.resolve(TOOL_ROOT, "../cocos-cli-vendor/dist/cocos-cli-serializer.js")));
    // 已启动的守护进程会保留旧的环境变量和已加载的引擎。切换引擎时也需要换代。
    const { resolveEngineRoot } = require("../headless/engine");
    try {
        const engine = resolveEngineRoot(projectDir, { env });
        hash.update(JSON.stringify(engine));
    } catch (error) {
        hash.update(error.message);
    }
    return hash.digest("hex").slice(0, 12);
}

module.exports = {
    TOOL_ROOT,
    DEFAULT_PROJECT_DIR,
    normalizeProjectDir,
    samePath,
    runtimePaths,
    readProjectPackage,
    readProjectSettings,
    assertProjectDir,
    computeCodeHash,
};
