/* Load a local Creator engine and the bundled cocos-cli serializer. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { installNodeEnv } = require("./node-env");

const ENGINE_WORKSPACE = "engine-workspaces/cocos-3.8.8";
const EDITOR_LOADER = "bin/.cache/dev/editor/loader.js";
const SERIALIZER_BUNDLE = path.resolve(__dirname, "../../cocos-cli-vendor/dist/cocos-cli-serializer.js");

/** 编辑器目标的模块。除 cc 外都是序列化器和 Prefab 工具要用的编辑器专用入口。 */
const ENGINE_MODULES = [
    "cc",
    "cc/editor/populate-internal-constants",
    "cc/editor/serialization",
    "cc/editor/new-gen-anim",
    "cc/editor/embedded-player",
    "cc/editor/reflection-probe",
    "cc/editor/lod-group-utils",
    "cc/editor/material",
    "cc/editor/2d-misc",
    "cc/editor/offline-mappings",
    "cc/editor/custom-pipeline",
    "cc/editor/animation-clip-migration",
    "cc/editor/exotic-animation",
    "cc/editor/color-utils",
];

function hasEditorTarget(engineRoot) {
    return Boolean(engineRoot) && fs.existsSync(path.join(engineRoot, EDITOR_LOADER));
}

/** Creator 里“自定义引擎”的设置（偏好设置 → 引擎管理器），存在工程的 profiles 下，不入库。 */
function profileEngine(projectDir) {
    let profile;
    try {
        profile = JSON.parse(fs.readFileSync(path.join(projectDir, "profiles/v2/packages/engine.json"), "utf8"));
    } catch {
        return null;
    }
    for (const version of Object.values((profile && profile.engine) || {})) {
        const javascript = version && version.javascript;
        if (javascript && javascript.builtin === false && typeof javascript.custom === "string" && javascript.custom) return javascript.custom;
    }
    return null;
}

/**
 * 找引擎目录，目标是和这个工程的 Creator 用同一份引擎。顺序：显式指定 → 环境变量 COCOS_MCP_ENGINE_ROOT →
 * Creator 里设置的自定义引擎 → 工程的 engine-workspaces → Creator 自带引擎（由 COCOS_CREATOR_EXECUTABLE 推出）。
 * 明确指定的目录（前三种）不可用时直接报错，不静默换别的。
 * @returns {{root: string, source: "option"|"env"|"creator-profile"|"project"|"creator-builtin"}}
 */
function resolveEngineRoot(projectDir, { engineRoot, env = process.env } = {}) {
    const explicit = [
        ["option", engineRoot],
        ["env", env.COCOS_MCP_ENGINE_ROOT],
        ["creator-profile", profileEngine(projectDir)],
    ];
    for (const [source, root] of explicit) {
        if (!root) continue;
        if (!hasEditorTarget(root)) throw new Error(`engine root (${source}) has no editor target (${EDITOR_LOADER}): ${root}`);
        return { root: path.resolve(root), source };
    }
    const workspace = path.join(projectDir, ENGINE_WORKSPACE);
    if (hasEditorTarget(workspace)) return { root: workspace, source: "project" };
    if (env.COCOS_CREATOR_EXECUTABLE) {
        const builtin = path.join(path.dirname(env.COCOS_CREATOR_EXECUTABLE), "resources/resources/3d/engine");
        if (hasEditorTarget(builtin)) return { root: builtin, source: "creator-builtin" };
    }
    throw new Error(
        `no engine found for ${projectDir}. Set COCOS_MCP_ENGINE_ROOT to a Creator 3.8.8 engine directory containing ${EDITOR_LOADER}, or set COCOS_CREATOR_EXECUTABLE.`,
    );
}

/** esbuild 不内联外部模块的 const enum：从引擎源码读出枚举值。 */
function readConstEnum(file, name) {
    const source = fs.readFileSync(file, "utf8");
    const start = source.indexOf(`const enum ${name} {`);
    if (start < 0) throw new Error(`const enum ${name} not found in ${file}`);
    const body = source.slice(source.indexOf("{", start) + 1, source.indexOf("\n}", start));
    const values = {};
    let next = 0;
    for (const raw of body.split("\n")) {
        const line = raw.replace(/\/\/.*$/, "").trim();
        const match = /^([A-Za-z_]\w*)\s*(?:=\s*([^,]+))?,?$/.exec(line);
        if (!match) continue;
        const value = match[2] !== undefined ? Number(match[2].trim()) : next;
        if (Number.isNaN(value)) throw new Error(`non-numeric initializer for ${name}.${match[1]}: ${match[2]}`);
        values[match[1]] = value;
        values[value] = match[1];
        next = value + 1;
    }
    return values;
}

let started = null;

/**
 * 启动引擎。一个进程只能启动一次（引擎和 require 钩子都是进程级的），重复调用返回同一个结果。
 * @returns {Promise<{cc: object, EditorExtends: object, prefabTools: object, loader: object, engineRoot: string, engineSource: string, elapsedMs: number}>}
 */
function startEngine(projectDir, options = {}) {
    if (!started) started = boot(projectDir, options);
    return started;
}

async function boot(projectDir, options) {
    const startedAt = Date.now();
    const { root: engineRoot, source: engineSource } = resolveEngineRoot(projectDir, options);
    installNodeEnv();
    const g = globalThis;
    // 编辑器模式下引擎只向 Editor 查询 native 目录（加载 wasm）；其余请求一律报不支持，不装作成功
    g.Editor = {
        Message: {
            request: async (target, message) => {
                if (target === "engine" && message === "query-engine-info") {
                    return { native: { path: path.join(engineRoot, "native").split(path.sep).join("/") }, typescript: { path: engineRoot } };
                }
                throw new Error(`headless: Editor.Message.request ${target}/${message} is not available`);
            },
            send: () => {},
            broadcast: () => {},
        },
        Utils: { refreshSelectedInspector: () => {} },
        Selection: { getLastSelected: () => null },
    };
    // 编辑器目标的引擎代码直接调用全局 require（Creator 的渲染进程里有）
    if (typeof g.require !== "function") g.require = require;
    g.CC_EDITOR = true;
    g.CC_PREVIEW = false;
    g.isPreviewProcess = false;

    const modules = Object.create(null);
    const isEngineId = (request) => request === "cc" || request.startsWith("cc/") || request.startsWith("cce:/internal/");
    const resolveFilename = Module._resolveFilename;
    const load = Module._load;
    Module._resolveFilename = function (request, ...rest) {
        return isEngineId(request) ? request : resolveFilename.call(this, request, ...rest);
    };
    Module._load = function (request, ...rest) {
        if (!isEngineId(request)) return load.call(this, request, ...rest);
        if (modules[request]) return modules[request];
        throw new Error(`engine module not loaded: ${request}`);
    };

    // 引擎在加载过程中（注册类时）就调用全局 EditorExtends，所以序列化器先于引擎加载
    const serializer = require(SERIALIZER_BUNDLE);
    const EditorExtends = serializer.EditorExtends;
    const uuidUtils = EditorExtends.UuidUtils;
    uuidUtils.compressUuid = uuidUtils.compressUUID;
    uuidUtils.decompressUuid = uuidUtils.decompressUUID;
    uuidUtils.isUuid = uuidUtils.isUUID;
    uuidUtils.uuid = uuidUtils.generate;
    g.EditorExtends = EditorExtends;

    const loader = require(path.join(engineRoot, EDITOR_LOADER)).default;
    for (const id of ENGINE_MODULES) modules[id] = await loader.import(id);
    const cc = modules.cc;
    // 全局 cc：模块命名空间是冻结的，复制一份；cc.Object 是序列化器沿用的 Cocos 4 名称
    const ccGlobal = Object.assign({}, cc);
    if (!ccGlobal.Object) ccGlobal.Object = cc.CCObject;
    g.cc = ccGlobal;
    cc.deserialize.Internal = Object.assign(cc.deserialize.Internal || {}, {
        DataTypeID_: readConstEnum(path.join(engineRoot, "cocos/serialization/deserialize.ts"), "DataTypeID"),
    });

    await EditorExtends.init();
    // 完整初始化引擎，渲染设备用引擎自带的 EmptyDevice（renderMode 3）：不画任何东西，但 director.root、
    // batcher2D 这些对象都在，组件属性的 setter（Sprite.type、Label.string 等）才能像在 Creator 里一样执行。
    // Spine、物理等 wasm 模块也在这一步初始化。
    await cc.game.init({
        debugMode: cc.DebugMode ? cc.DebugMode.WARN : 2,
        overrideSettings: {
            engine: { builtinAssets: [] },
            profiling: { showFPS: false },
            screen: { frameRate: 30, exactFitScreen: true },
            rendering: { renderMode: 3 },
            physics: { enabled: false },
            assets: { remoteBundles: [], server: "" },
        },
        exactFitScreen: true,
    });
    if (!cc.director.root) throw new Error("engine initialized without a render root");
    // Prefab 工具在顶层依赖 cc，引擎加载完才能取
    const prefabTools = serializer.loadPrefabTools();
    return { cc, EditorExtends, prefabTools, loader, engineRoot, engineSource, elapsedMs: Date.now() - startedAt };
}

module.exports = { startEngine, resolveEngineRoot, ENGINE_WORKSPACE };
