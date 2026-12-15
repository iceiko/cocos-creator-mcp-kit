/* 领域 cocos_editor：工程信息、项目设置、偏好设置、编辑器选择、控制台、窗口重载和预览。对应旧扩展 editor 的
 * project_*、pref_*、console_clear、reload、run / refresh_preview，以及 scene 视图里的选择（人和 AI 协作时，“我选中的那个节点”）。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { defineDomain, mainExec } = require("../domain");
const { CocosMcpError, ERROR_CODES } = require("../errors");

const fail = (code, message) => new CocosMcpError(code, message);
const obj = (properties, required) => ({ type: "object", additionalProperties: false, properties, required });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const missing = (value) => value === undefined || value === null;
const prefScope = { type: "string", enum: ["local", "global"], default: "local", description: "local = this project only; global = every project on this machine (also other Creators that are open)." };

/** 读偏好的某一层（default / global / local）。preferences 的 query-config 带 "default" 时返回的是合并后的值，所以分层读走 Editor.Profile。 */
function readPrefLayer(env, category, key, scope) {
    return mainExec(env, `return await Editor.Profile.getConfig(${JSON.stringify(category)}, ${JSON.stringify(key)}, ${JSON.stringify(scope)});`);
}

const readJson = (file) => {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
        return null;
    }
};

const selectionType = { type: "string", enum: ["node", "asset"], default: "node" };

// 消息记录器在 Creator 主进程里 require 这个文件，状态留在主进程的模块缓存里（见 message-recorder.js 文件头）
const RECORDER_FILE = path.join(__dirname, "..", "message-recorder.js");
const recorderCall = (env, body) => mainExec(env, `const { recorder } = require(${JSON.stringify(RECORDER_FILE)}); ${body}`);
const messageDir = { type: "string", enum: ["request", "send", "broadcast"] };

/** 场景进程里统计打开的场景或 Prefab：节点数、组件数（按类型）、上一帧的渲染统计。 */
const SCENE_PERF_CODE = `
    const scene = cc.director.getScene();
    const out = { nodes: 0, activeNodes: 0, components: 0, componentTypes: {} };
    const visit = (node) => {
        out.nodes++;
        if (node.activeInHierarchy) out.activeNodes++;
        for (const comp of node.components || []) {
            out.components++;
            const name = cc.js.getClassName(comp) || "unknown";
            out.componentTypes[name] = (out.componentTypes[name] || 0) + 1;
        }
        for (const child of node.children) visit(child);
    };
    if (scene) for (const child of scene.children) visit(child);
    out.componentTypes = Object.fromEntries(Object.entries(out.componentTypes).sort((a, b) => b[1] - a[1]).slice(0, 30));
    const root = cc.director.root;
    const device = root && root.device;
    if (device) {
        out.lastFrame = { drawCalls: device.numDrawCalls, instances: device.numInstances, triangles: device.numTris };
        const memory = device.memoryStatus;
        if (memory) out.gpuMemory = { bufferBytes: memory.bufferSize, textureBytes: memory.textureSize };
    }
    if (typeof process !== "undefined" && process.memoryUsage) {
        const m = process.memoryUsage();
        out.sceneProcessMemory = { rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal };
    }
    return out;
`;

const MAIN_PERF_CODE = `
    const m = process.memoryUsage();
    const out = { uptimeSec: Math.round(process.uptime()), mainProcessMemory: { rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external } };
    try {
        const { app } = require("electron");
        out.processes = app.getAppMetrics().map((p) => ({
            pid: p.pid,
            type: p.type,
            name: p.name || p.serviceName || undefined,
            cpuPercent: p.cpu ? Math.round(p.cpu.percentCPUUsage * 10) / 10 : undefined,
            workingSetKB: p.memory ? p.memory.workingSetSize : undefined,
            privateKB: p.memory ? p.memory.privateBytes : undefined,
        }));
    } catch (error) {
        out.processesError = error.message;
    }
    return out;
`;

module.exports = defineDomain({
    name: "cocos_editor",
    group: "editor",
    description: "Project information and settings (design resolution, layers, physics, script, engine macros and modules), editor preferences, the editor selection (what the user has selected, or select something for them), clearing the console, reloading the editor window, and previews (open the browser or play in Creator, stop the game panel, or reload connected browser pages).",
    ops: {
        project_info: {
            summary: "Project name, uuid, Creator version, design resolution and fit mode, user layers and sorting layers, read from package.json and settings/v2/packages/project.json. Works without Creator.",
            backend: "local",
            async run(env) {
                const pkg = readJson(path.join(env.projectDir, "package.json")) || {};
                const project = readJson(path.join(env.projectDir, "settings", "v2", "packages", "project.json")) || {};
                const general = project.general || {};
                return {
                    projectDir: env.projectDir,
                    name: pkg.name,
                    uuid: pkg.uuid,
                    creatorVersion: pkg.creator && pkg.creator.version,
                    designResolution: general.designResolution || null,
                    layers: (project.layer || []).map((item) => ({ name: item.name, value: item.value })),
                    sortingLayers: ((project["sorting-layer"] && project["sorting-layer"].layers) || []).map((item) => ({ id: item.id, name: item.name, value: item.value })),
                };
            },
        },
        project_settings: {
            summary: "Read project settings (Project Settings panel): category project (general.designResolution, layer, sorting-layer, physics, script, ...) or engine (macroConfig, modules, ...); key is a dotted path inside the category, omit for all of it.",
            backend: "editor",
            params: obj({ category: { type: "string", minLength: 1, default: "project" }, key: { type: "string", minLength: 1 } }),
            async run(env, { category, key }) {
                const value = await env.ops.msg("project", "query-config", category, key);
                if (missing(value)) throw fail(ERROR_CODES.NOT_FOUND, `no project setting ${category}${key ? ":" + key : ""}`);
                return { category, key: key || null, value };
            },
        },
        project_settings_set: {
            summary: "Change one project setting by dotted key (e.g. general.designResolution.width); the key must exist. Written to settings/v2/packages and read back.",
            backend: "editor",
            locks: ["project-settings"],
            params: obj({ category: { type: "string", minLength: 1, default: "project" }, key: { type: "string", minLength: 1 }, value: { description: "New value (JSON)." } }, ["key", "value"]),
            async run(env, { category, key, value }) {
                const before = await env.ops.msg("project", "query-config", category, key);
                // 不存在的键读出来是 null；照样 set-config 会新建它，所以先拒绝
                if (missing(before)) throw fail(ERROR_CODES.NOT_FOUND, `no project setting ${category}:${key}; read the category with project_settings to see the keys`);
                await env.ops.msg("project", "set-config", category, key, value);
                const after = await env.ops.msg("project", "query-config", category, key);
                if (!same(after, value)) throw fail(ERROR_CODES.EXEC_FAILED, `Creator kept ${JSON.stringify(after)} for ${category}:${key}`);
                return { category, key, before, after };
            },
        },
        prefs: {
            summary: "Editor preferences. Without category: the categories (one per editor package that has preferences). With category: its settings, or one dotted key; scope default = the effective value, global / local = only what is stored there.",
            backend: "editor",
            params: obj({ category: { type: "string", minLength: 1 }, key: { type: "string", minLength: 1 }, scope: { type: "string", enum: ["global", "local", "default"] } }),
            async run(env, { category, key, scope }) {
                if (!category) {
                    if (key || scope) throw fail(ERROR_CODES.INVALID_PARAMS, "key and scope need a category");
                    const configs = (await env.ops.msg("preferences", "query-preferences-configs")) || {};
                    return { categories: Object.entries(configs).map(([name, config]) => ({ name, title: config.title, settings: Object.keys(config.properties || {}) })) };
                }
                const value = scope ? await readPrefLayer(env, category, key, scope) : await env.ops.msg("preferences", "query-config", category, key);
                if (missing(value)) throw fail(ERROR_CODES.NOT_FOUND, `no preference ${category}${key ? ":" + key : ""}${scope ? ` in ${scope}` : ""}`);
                return { category, key: key || null, scope: scope || "effective", value };
            },
        },
        prefs_set: {
            summary: "Change one editor preference by dotted key (it must have a value, e.g. preview / preview.showFps) in scope local (this project, default) or global; reset: true removes the value stored in that scope so the next one down applies. Read back afterwards.",
            backend: "editor",
            locks: ["preferences"],
            params: obj({ category: { type: "string", minLength: 1 }, key: { type: "string", minLength: 1 }, value: { description: "New value (JSON)." }, reset: { type: "boolean", default: false }, scope: prefScope }, ["category", "key"]),
            async run(env, { category, key, value, reset, scope }) {
                if (reset === (value !== undefined)) throw fail(ERROR_CODES.INVALID_PARAMS, "pass value or reset: true");
                const before = await env.ops.msg("preferences", "query-config", category, key);
                if (missing(before)) throw fail(ERROR_CODES.NOT_FOUND, `no preference ${category}:${key}; list them with prefs`);
                if (reset) {
                    await mainExec(env, `await Editor.Profile.removeConfig(${JSON.stringify(category)}, ${JSON.stringify(key)}, ${JSON.stringify(scope)}); return true;`);
                    const left = await readPrefLayer(env, category, key, scope);
                    if (!missing(left)) throw fail(ERROR_CODES.EXEC_FAILED, `Creator kept ${JSON.stringify(left)} for ${category}:${key} in ${scope}`);
                } else {
                    await env.ops.msg("preferences", "set-config", category, key, value, scope);
                    const stored = await readPrefLayer(env, category, key, scope);
                    if (!same(stored, value)) throw fail(ERROR_CODES.EXEC_FAILED, `Creator kept ${JSON.stringify(stored)} for ${category}:${key} in ${scope}`);
                }
                const after = await env.ops.msg("preferences", "query-config", category, key);
                const out = { category, key, scope, before, after };
                if (!reset && !same(after, value)) out.note = `the effective value differs: a ${scope === "global" ? "local (project)" : "higher"} setting overrides it`;
                return out;
            },
        },
        settings_open: {
            summary: "Open the Project Settings or Preferences panel for the user, optionally on a tab (a category name).",
            backend: "editor",
            params: obj({ panel: { type: "string", enum: ["project", "preferences"] }, tab: { type: "string", minLength: 1 } }, ["panel"]),
            async run(env, { panel, tab }) {
                await env.ops.msg(panel, "open-settings", ...(tab ? [tab] : []));
                return { opened: panel, tab: tab || null };
            },
        },
        console_clear: {
            summary: "Clear Creator's console panel (the log files cocos_logs reads are kept).",
            backend: "editor",
            async run(env) {
                await mainExec(env, `Editor.Message.send("console", "clear"); return true;`);
                return { cleared: true };
            },
        },
        reload_window: {
            summary: "Reload Creator's main window (Developer > Reload), e.g. after changing an editor extension's panels; waits until the scene is ready again. Refuses while the open scene has unsaved changes unless discardUnsaved.",
            backend: "editor",
            locks: ["editor-scene"],
            params: obj({ discardUnsaved: { type: "boolean", default: false } }),
            async run(env, { discardUnsaved }) {
                const state = await env.ops.sceneState();
                if (state.dirty) {
                    // 有未保存改动时重载会弹保存确认框
                    if (!discardUnsaved) throw fail(ERROR_CODES.CONFLICT, `${state.url || "the open scene"} has unsaved changes; save it, or pass discardUnsaved: true`);
                    await env.ops.reloadFromDisk();
                }
                const reloaded = await mainExec(env, `
                    // 只认可见、标题带 Cocos Creator 的主窗口；Creator 还有 Blank、Worker 等隐藏窗口，有的比主窗口还大
                    const { BrowserWindow } = require("electron");
                    const mains = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible() && / - Cocos Creator /.test(w.getTitle()));
                    if (mains.length !== 1) return mains.map((w) => w.getTitle());
                    setTimeout(() => mains[0].webContents.reload(), 50);
                    return true;
                `);
                if (reloaded !== true) throw fail(ERROR_CODES.NOT_FOUND, `expected one visible Creator main window, found ${JSON.stringify(reloaded)}`);
                await new Promise((resolve) => setTimeout(resolve, 2000));
                await env.ops.waitFor(async () => {
                    const now = await env.ops.sceneState().catch(() => null);
                    return (now && now.url === state.url) || "reloading";
                }, 90000, "the scene did not come back after the reload");
                return { reloaded: true, scene: state.url || null };
            },
        },
        preview_info: {
            summary: "Browser preview URLs, connected page count, preferred platform, auto refresh and start scene. Open localUrl on this machine. The platform preference can differ from active Game panel playback.",
            backend: "editor",
            async run(env) {
                const pref = (key) => env.ops.msg("preferences", "query-config", "preview", key);
                const url = await env.ops.msg("preview", "query-preview-url");
                const local = URL.canParse(url) ? new URL(url) : null;
                if (local) local.hostname = "127.0.0.1";
                return {
                    url,
                    localUrl: local?.href,
                    connected: await env.ops.msg("preview", "query-connect-num"),
                    platform: await pref("preview.current.platform"),
                    autoRefresh: await pref("general.auto_refresh"),
                    startScene: await pref("general.start_scene"),
                };
            },
        },
        preview_open: {
            summary: "Start preview in the system browser (default), simulator or Creator game panel (gameView). A gameView reply confirms the Play request. Check the panel or PreviewInEditor logs for the result.",
            backend: "editor",
            params: obj({ platform: { type: "string", enum: ["browser", "simulator", "gameView"], default: "browser" } }),
            async run(env, { platform }) {
                await env.ops.msg("preview", "change-platform", platform);
                if (platform === "gameView") {
                    await env.ops.exec("main", 'await Editor.Message.request("scene", "editor-preview-set-play", true); return true;', { timeoutMs: 600000 });
                    return { platform, playRequested: true };
                }
                await env.ops.msg("preview", "open-terminal");
                return { platform, url: await env.ops.msg("preview", "query-preview-url") };
            },
        },
        preview_stop_game_view: {
            summary: "Stop playback in Creator's game panel. Leaves the selected toolbar platform and external browser tabs alone.",
            backend: "editor",
            async run(env) {
                await env.ops.msg("scene", "editor-preview-set-play", false);
                return { platform: "gameView", stopRequested: true };
            },
        },
        preview_reload: {
            summary: "Reload every connected browser preview page (after editing scenes or scripts; new assets need cocos_refresh first). Reports how many pages were connected.",
            backend: "editor",
            async run(env) {
                const connected = await env.ops.msg("preview", "query-connect-num");
                await env.ops.msg("preview", "reload-terminal");
                const out = { reloaded: connected };
                if (!connected) out.note = "no preview page is connected; open preview_info's URL or use preview_open";
                return out;
            },
        },
        performance: {
            summary: "Editor-side numbers: Creator's processes (CPU and memory per process, uptime), and for the open scene or prefab its node and component counts (by type) and the scene view's last rendered frame (draw calls, triangles, GPU buffer and texture memory). It measures the editor, not the running game: for game performance, open the preview and measure there.",
            backend: "editor",
            async run(env) {
                const editor = await mainExec(env, MAIN_PERF_CODE);
                const state = await env.ops.sceneState().catch(() => null);
                let scene;
                try {
                    scene = Object.assign({ url: (state && state.url) || null }, await env.ops.exec("scene", SCENE_PERF_CODE, { timeoutMs: 15000 }));
                } catch (error) {
                    scene = { error: error.message };
                }
                if (editor.processes) {
                    const totalKB = editor.processes.reduce((sum, p) => sum + (p.workingSetKB || 0), 0);
                    editor.totalWorkingSetMB = Math.round(totalKB / 1024);
                }
                return {
                    editor,
                    scene,
                    note: "lastFrame is the scene view's most recent render; edit mode only redraws when something changes, so it is not a frame rate",
                };
            },
        },
        message_record: {
            summary: "Record the Editor.Message traffic in Creator's main process (request / send / broadcast with target, message, arguments, result and duration) — for working out which messages an editor action uses, e.g. while writing an editor extension. Only messages sent from the main process are seen (extensions' main.js, Creator's own main process code, this MCP's own calls); panels and the scene process are not. action start (clears earlier records unless clear: false; stops by itself after maxMinutes), stop, status. Read the records with message_log.",
            backend: "editor",
            params: obj({ action: { type: "string", enum: ["start", "stop", "status"] }, clear: { type: "boolean", default: true }, maxMinutes: { type: "number", minimum: 1, maximum: 120, default: 10 } }, ["action"]),
            async run(env, { action, clear, maxMinutes }) {
                if (action === "start") return recorderCall(env, `return recorder.start(Editor.Message, { clear: ${clear !== false}, maxMs: ${Math.round((maxMinutes || 10) * 60000)} });`);
                if (action === "stop") return recorderCall(env, `return recorder.stop();`);
                return recorderCall(env, `return recorder.status();`);
            },
        },
        message_log: {
            summary: "Read what message_record captured (oldest first, last 2000 kept): filter by plugin (exact target, e.g. scene), method (substring), dir (request / send / broadcast), keep the last tail entries. export: true also writes every record matching the filters (tail not applied) as JSONL under the project's temp/logs and returns the file.",
            backend: "editor",
            params: obj({ plugin: { type: "string", minLength: 1 }, method: { type: "string", minLength: 1 }, dir: messageDir, tail: { type: "integer", minimum: 1, maximum: 2000, default: 100 }, export: { type: "boolean", default: false } }),
            async run(env, { plugin, method, dir, tail, export: toFile }) {
                const filter = JSON.stringify({ plugin, method, dir, tail });
                const out = await recorderCall(env, `return Object.assign(recorder.query(${filter}), { status: recorder.status() });`);
                if (toFile) {
                    const exportDir = path.join(env.projectDir, "temp", "logs");
                    out.exported = await recorderCall(env, `return recorder.exportTo(${JSON.stringify(exportDir)}, ${JSON.stringify({ plugin, method, dir })});`);
                }
                if (!out.status.recording && !out.total) out.note = "nothing recorded; start with message_record action start";
                return out;
            },
        },
        message_log_clear: {
            summary: "Drop the records message_record has captured (recording, if on, continues).",
            backend: "editor",
            async run(env) {
                return recorderCall(env, `return recorder.clear();`);
            },
        },
        selection_get: {
            summary: "What is selected in Creator. Nodes come back with their path in the open scene or prefab; assets with their db:// URL and type.",
            backend: "editor",
            params: { type: "object", additionalProperties: false, properties: { type: selectionType } },
            async run(env, { type }) {
                const uuids = (await mainExec(env, `return Editor.Selection.getSelected(${JSON.stringify(type)}) || [];`)) || [];
                if (type === "asset") {
                    const assets = [];
                    for (const uuid of uuids) {
                        const info = await env.ops.msg("asset-db", "query-asset-info", uuid).catch(() => null);
                        assets.push(info ? { uuid, url: info.url, type: info.type } : { uuid, missing: true });
                    }
                    return { type, assets };
                }
                const state = await env.ops.sceneState();
                const { list } = await env.ops.nodes(state);
                const byUuid = new Map(list.map((node) => [node.uuid, node]));
                return {
                    type,
                    scene: state.url,
                    nodes: uuids.map((uuid) => (byUuid.has(uuid) ? { uuid, path: byUuid.get(uuid).path } : { uuid, outsideOpenScene: true })),
                };
            },
        },
        selection_set: {
            summary: "Select nodes (paths or UUIDs in the open scene or prefab) or assets (db:// URL, UUID or project path) in Creator, replacing the current selection of that type. An empty list clears it.",
            backend: "editor",
            params: {
                type: "object",
                additionalProperties: false,
                required: ["items"],
                properties: {
                    type: selectionType,
                    items: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 200 },
                },
            },
            async run(env, { type, items }) {
                let uuids;
                let resolved;
                if (type === "asset") {
                    resolved = [];
                    for (const ref of items) {
                        const info = await env.ops.resolveAsset(ref);
                        resolved.push({ uuid: info.uuid, url: info.url });
                    }
                    uuids = resolved.map((item) => item.uuid);
                } else {
                    const state = await env.ops.sceneState();
                    const { list } = await env.ops.nodes(state);
                    resolved = items.map((ref) => {
                        const node = env.ops.resolveNode(ref, list);
                        return { uuid: node.uuid, path: node.path };
                    });
                    uuids = resolved.map((item) => item.uuid);
                }
                await mainExec(env, `Editor.Selection.clear(${JSON.stringify(type)}); const ids = ${JSON.stringify(uuids)}; if (ids.length) Editor.Selection.select(${JSON.stringify(type)}, ids); return true;`);
                return { type, selected: resolved };
            },
        },
    },
});
