/* 加载 Creator 已经编译好的项目脚本（编辑器目标），让项目里的 ccclass 注册进引擎。
 * 无头后端自己不编译脚本：产物来自 Creator 上一次编译，位置是 temp/programming/packer-driver/targets/editor。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { SystemLoader } = require("./system-loader");

const EDITOR_TARGET = "temp/programming/packer-driver/targets/editor";
const ENTRY = "cce:/internal/x/prerequisite-imports";
/** cc/env 是 Creator 提供的虚拟模块，对应引擎包里的 internal:constants。 */
const ENGINE_ALIASES = { "cc/env": "q-bundled:///virtual/internal%253Aconstants.js" };

const isEngineId = (id) => id === "cc" || id.startsWith("cc/") || id.startsWith("cce:/internal/x/cc-fu/");

/** 编译产物的状态：是否存在、何时生成、有多少个模块。 */
function scriptTargetInfo(projectDir) {
    const targetDir = path.join(projectDir, EDITOR_TARGET);
    const importMapFile = path.join(targetDir, "import-map.json");
    if (!fs.existsSync(importMapFile)) return { available: false, targetDir };
    return { available: true, targetDir, importMapFile, compiledAt: fs.statSync(importMapFile).mtimeMs };
}

/**
 * @param {object} options
 * @param {string} options.projectDir
 * @param {object} options.engineLoader 引擎的模块加载器（startEngine 返回的 loader）。
 * @returns {Promise<{available: boolean, modules: number, failures: {key: string, message: string}[], compiledAt?: number, elapsedMs: number}>}
 */
async function loadProjectScripts({ projectDir, engineLoader }) {
    const startedAt = Date.now();
    const info = scriptTargetInfo(projectDir);
    if (!info.available) return { available: false, modules: 0, failures: [], elapsedMs: 0 };
    const importMap = JSON.parse(fs.readFileSync(info.importMapFile, "utf8"));
    const loader = new SystemLoader({
        baseDir: info.targetDir,
        importMap,
        isExternal: isEngineId,
        importExternal: (id) => engineLoader.import(ENGINE_ALIASES[id] || id),
    });
    // 入口模块逐个动态导入项目脚本，单个脚本失败不影响其余；它们的 console 输出在这段时间里收起来
    const saved = { log: console.log, warn: console.warn, error: console.error };
    const muted = [];
    for (const level of Object.keys(saved)) console[level] = (...args) => muted.push({ level, text: args.map(String).join(" ").slice(0, 500) });
    try {
        await loader.import(ENTRY);
    } finally {
        Object.assign(console, saved);
    }
    const projectModules = Object.keys(importMap.imports || {}).filter((id) => id.startsWith("file:")).length;
    return {
        available: true,
        modules: projectModules,
        failures: loader.failures(),
        console: muted.filter((entry) => entry.level !== "log").slice(0, 50),
        compiledAt: info.compiledAt,
        elapsedMs: Date.now() - startedAt,
    };
}

module.exports = { loadProjectScripts, scriptTargetInfo, EDITOR_TARGET };
