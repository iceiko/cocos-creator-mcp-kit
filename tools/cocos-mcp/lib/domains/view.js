/* 领域 cocos_view：场景编辑器视图本身（不改场景内容，对齐节点除外）。对应旧扩展 view 的 gizmo_*、mode_2d_3d / mode_query、
 * grid_*、icon_*、status、reset_view、camera_focus / camera_align_view / camera_align_node，以及参考图 ref_*。
 * 每个 op 都在 Creator 3.8.8 上实测过（2026-12-09）：gizmo 名不认识时 Creator 静默忽略，所以这里先校验枚举；
 * 参考图的透明度是 0～100；不存在的图片文件也会被加进列表（标 missing），所以先查文件。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { CocosMcpError, ERROR_CODES } = require("../errors");
const { defineDomain, mainExec } = require("../domain");

const fail = (code, message) => new CocosMcpError(code, message);
const obj = (properties, required) => ({ type: "object", additionalProperties: false, properties, required });
const nodeRef = { type: "string", minLength: 1, description: "Node path in the open scene or prefab, or UUID." };
const nodeList = { type: "array", items: nodeRef, minItems: 1, maxItems: 200 };
const imagePath = { type: "string", minLength: 1, description: "Image file: absolute path, or relative to the project." };

/** 视图设置：参数名 → 查询和修改消息。 */
const SETTINGS = {
    tool: { query: "query-gizmo-tool-name", change: "change-gizmo-tool", schema: { type: "string", enum: ["position", "rotation", "scale", "rect"], description: "Transform gizmo." } },
    pivot: { query: "query-gizmo-pivot", change: "change-gizmo-pivot", schema: { type: "string", enum: ["pivot", "center"], description: "Gizmo at the node's pivot or the selection's center." } },
    coordinate: { query: "query-gizmo-coordinate", change: "change-gizmo-coordinate", schema: { type: "string", enum: ["local", "global"] } },
    is2D: { query: "query-is2D", change: "change-is2D", schema: { type: "boolean", description: "2D view (orthographic, front) or 3D view." } },
    grid: { query: "query-is-grid-visible", change: "set-grid-visible", schema: { type: "boolean" } },
    icon3d: { query: "query-is-icon-gizmo-3d", change: "set-icon-gizmo-3d", schema: { type: "boolean", description: "Draw component icons (camera, light, ...) in 3D." } },
    iconSize: { query: "query-icon-gizmo-size", change: "set-icon-gizmo-size", schema: { type: "number", minimum: 0, maximum: 100 } },
};

/** Creator 3.8.8 新工程的视图设置（实测）。reset 回到这些值。 */
const DEFAULTS = { tool: "position", pivot: "pivot", coordinate: "local", is2D: false, grid: true, icon3d: false, iconSize: 2 };

async function readSettings(env) {
    const out = {};
    for (const [key, spec] of Object.entries(SETTINGS)) out[key] = await env.ops.msg("scene", spec.query);
    out.viewMode = await env.ops.msg("scene", "query-gizmo-view-mode").catch(() => undefined);
    return out;
}

async function applySettings(env, values) {
    for (const [key, value] of Object.entries(values)) {
        if (value === undefined || !SETTINGS[key]) continue;
        await env.ops.msg("scene", SETTINGS[key].change, value);
    }
    return readSettings(env);
}

/** 选中给定节点、在主进程里发一条依赖选择的消息，然后恢复原来的选择。 */
async function withSelection(env, uuids, message) {
    const code = `
        const before = Editor.Selection.getSelected("node") || [];
        Editor.Selection.clear("node");
        Editor.Selection.select("node", ${JSON.stringify(uuids)});
        try {
            await Editor.Message.request("scene", ${JSON.stringify(message)});
        } finally {
            Editor.Selection.clear("node");
            if (before.length) Editor.Selection.select("node", before);
        }
        return true;`;
    await mainExec(env, code);
}

async function resolveNodes(env, refs) {
    const state = await env.ops.sceneState();
    if (!state.uuid) throw fail(ERROR_CODES.CONFLICT, "no scene or prefab is open in Creator");
    const { list } = await env.ops.nodes(state);
    return { state, nodes: refs.map((ref) => env.ops.resolveNode(ref, list)) };
}

/** 图片路径 → 绝对路径（正斜杠，和 Creator 记录的一致）。 */
function absoluteImage(env, file, { mustExist = true } = {}) {
    const absolute = path.resolve(env.projectDir, file).replace(/\\/g, "/");
    if (mustExist && !fs.existsSync(absolute)) throw fail(ERROR_CODES.NOT_FOUND, `image file not found: ${absolute}`);
    return absolute;
}

const samePath = (a, b) => a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();

/** 参考图列表和当前场景的当前图片。返回值复制一份，Creator 给的是活对象。 */
async function references(env) {
    const config = JSON.parse(JSON.stringify((await env.ops.msg("reference-image", "query-config")) || {}));
    const current = JSON.parse(JSON.stringify((await env.ops.msg("reference-image", "query-current")) || {}));
    return {
        images: (config.images || []).map((item) => ({ path: item.path, x: item.x, y: item.y, sx: item.sx, sy: item.sy, opacity: item.opacity, missing: item.missing || undefined })),
        current: current.path ? current : null,
        scene: config.scene,
    };
}

function findImage(list, file) {
    return list.images.find((item) => samePath(item.path, file));
}

module.exports = defineDomain({
    name: "cocos_view",
    group: "view",
    description:
        "Creator's scene view: gizmo tool / pivot / coordinate, 2D or 3D view, grid and icon display, focus the view on nodes, align nodes with the view (or the view with a node), and reference images (a picture overlaid on the scene view to build UI against). Does not change scene content except align_nodes_to_view.",
    ops: {
        get: {
            summary: "Current view settings (tool, pivot, coordinate, is2D, grid, icon3d, iconSize, viewMode) and the current reference image.",
            backend: "editor",
            async run(env) {
                const settings = await readSettings(env);
                const refs = await references(env);
                return { settings, reference: refs.current };
            },
        },
        set: {
            summary: "Change view settings; pass only the ones to change. Returns all settings after the change.",
            backend: "editor",
            params: obj(Object.fromEntries(Object.entries(SETTINGS).map(([key, spec]) => [key, spec.schema]))),
            async run(env, params) {
                if (!Object.keys(params).length) throw fail(ERROR_CODES.INVALID_PARAMS, `nothing to change; pass one or more of ${Object.keys(SETTINGS).join(", ")}`);
                return { settings: await applySettings(env, params) };
            },
        },
        reset: {
            summary: `Put the view settings back to Creator's defaults (${Object.entries(DEFAULTS).map(([key, value]) => `${key} ${value}`).join(", ")}).`,
            backend: "editor",
            async run(env) {
                return { settings: await applySettings(env, DEFAULTS) };
            },
        },
        focus: {
            summary: "Move the scene view camera to frame the given nodes (like double-clicking them in the hierarchy).",
            backend: "editor",
            params: obj({ nodes: nodeList }, ["nodes"]),
            async run(env, { nodes }) {
                const { nodes: targets } = await resolveNodes(env, nodes);
                await env.ops.msg("scene", "focus-camera", targets.map((node) => node.uuid));
                return { focused: targets.map((node) => node.path) };
            },
        },
        align_nodes_to_view: {
            summary: "Move the given nodes (typically a Camera) to the scene view camera's position and rotation. Changes the scene: it becomes dirty unless save: true.",
            backend: "editor",
            locks: ["editor-scene", "asset-db"],
            params: obj({ nodes: nodeList, save: { type: "boolean", default: false } }, ["nodes"]),
            async run(env, { nodes, save }) {
                const { state, nodes: targets } = await resolveNodes(env, nodes);
                await withSelection(env, targets.map((node) => node.uuid), "align-with-view");
                const out = { aligned: targets.map((node) => node.path) };
                if (save) {
                    await env.ops.msg("scene", "snapshot");
                    await env.ops.assertOpen({ uuid: state.uuid, url: state.url, type: state.type });
                    await env.ops.msg("scene", "save-scene");
                    await env.ops.waitFor(async () => !(await env.ops.msg("scene", "query-dirty")) || "dirty", 15000, `${state.url} still dirty after save`);
                    out.saved = state.url;
                } else {
                    out.dirty = await env.ops.flushDirty();
                }
                return out;
            },
        },
        align_view_to_node: {
            summary: "Move the scene view camera to a node's position and rotation (e.g. look through a Camera node). Does not change the scene.",
            backend: "editor",
            params: obj({ node: nodeRef }, ["node"]),
            async run(env, { node }) {
                const { nodes: targets } = await resolveNodes(env, [node]);
                await withSelection(env, [targets[0].uuid], "align-view-with-node");
                return { alignedTo: targets[0].path };
            },
        },
        ref_list: {
            summary: "Reference images known to this project (path, offset x/y, scale sx/sy, opacity 0-100, missing file) and the current one of the open scene.",
            backend: "editor",
            async run(env) {
                return references(env);
            },
        },
        ref_add: {
            summary: "Add image files as reference images. The first one becomes the open scene's current reference image.",
            backend: "editor",
            params: obj({ paths: { type: "array", items: imagePath, minItems: 1, maxItems: 50 } }, ["paths"]),
            async run(env, { paths }) {
                const files = paths.map((file) => absoluteImage(env, file));
                await env.ops.msg("reference-image", "add-image", files);
                return Object.assign({ added: files }, await references(env));
            },
        },
        ref_switch: {
            summary: "Make an added reference image the open scene's current one.",
            backend: "editor",
            params: obj({ path: imagePath }, ["path"]),
            async run(env, { path: file }) {
                const list = await references(env);
                const hit = findImage(list, absoluteImage(env, file, { mustExist: false }));
                if (!hit) throw fail(ERROR_CODES.NOT_FOUND, `not a reference image of this project: ${file} (ref_add it first)`);
                await env.ops.msg("reference-image", "switch-image", hit.path);
                return { current: (await references(env)).current };
            },
        },
        ref_set: {
            summary: "Adjust the current reference image: offset x/y (scene units), scale sx/sy, opacity 0-100. Pass only what to change.",
            backend: "editor",
            params: obj({
                x: { type: "number" },
                y: { type: "number" },
                sx: { type: "number", exclusiveMinimum: 0 },
                sy: { type: "number", exclusiveMinimum: 0 },
                opacity: { type: "number", minimum: 0, maximum: 100 },
            }),
            async run(env, params) {
                const keys = Object.keys(params);
                if (!keys.length) throw fail(ERROR_CODES.INVALID_PARAMS, "nothing to change; pass x, y, sx, sy or opacity");
                if (!(await references(env)).current) throw fail(ERROR_CODES.CONFLICT, "the open scene has no current reference image (ref_add or ref_switch first)");
                for (const key of keys) await env.ops.msg("reference-image", "set-image-data", key, params[key]);
                return { current: (await references(env)).current };
            },
        },
        ref_remove: {
            summary: "Remove reference images from the project's list (the image files stay). Without paths, removes the open scene's current one; Creator then makes the first remaining image current.",
            backend: "editor",
            params: obj({ paths: { type: "array", items: imagePath, minItems: 1, maxItems: 50 } }),
            async run(env, { paths }) {
                const list = await references(env);
                let files;
                if (paths) {
                    files = paths.map((file) => {
                        const hit = findImage(list, absoluteImage(env, file, { mustExist: false }));
                        if (!hit) throw fail(ERROR_CODES.NOT_FOUND, `not a reference image of this project: ${file}`);
                        return hit.path;
                    });
                } else {
                    if (!list.current) throw fail(ERROR_CODES.CONFLICT, "the open scene has no current reference image");
                    files = [list.current.path];
                }
                await env.ops.msg("reference-image", "remove-image", files);
                return Object.assign({ removed: files }, await references(env));
            },
        },
        ref_clear: {
            summary: "Remove all reference images from the project's list (the image files stay).",
            backend: "editor",
            async run(env) {
                const files = (await references(env)).images.map((item) => item.path);
                if (files.length) await env.ops.msg("reference-image", "remove-image", files);
                return Object.assign({ removed: files }, await references(env));
            },
        },
        ref_refresh: {
            summary: "Reload reference images from disk (after the image files changed).",
            backend: "editor",
            async run(env) {
                await env.ops.msg("reference-image", "refresh");
                return references(env);
            },
        },
    },
});

module.exports.DEFAULTS = DEFAULTS;
