/* cocos_scene 处理编辑器当前场景或 Prefab、撤销记录、节点与组件。
 * 消息和参数按 @cocos/creator-types 的 scene 消息声明和 Creator 3.8.8 自带的消息说明。
 * 改动类 op 直接改编辑器里打开的内容，不自动保存；传 save: true 或之后调 save。 */
"use strict";

const { CocosMcpError, ERROR_CODES } = require("../errors");
const { defineDomain } = require("../domain");
const { current, saveOpen, recorded, finish } = require("./common");

const SCENE_TEMPLATES = {
    default: "db://internal/default_file_content/scene/default.scene",
    "2d": "db://internal/default_file_content/scene/scene-2d.scene",
    quality: "db://internal/default_file_content/scene/scene-quality.scene",
};

const nodeRef = { type: "string", minLength: 1, description: "Node path in the open scene or prefab, or UUID." };
const nodeList = { type: "array", items: nodeRef, minItems: 1, maxItems: 200 };
const saveFlag = { type: "boolean", default: false, description: "Save the scene or prefab afterwards." };
const discardFlag = { type: "boolean", default: false, description: "Throw away unsaved changes in the open scene or prefab first (reload it from disk)." };
const obj = (properties, required) => ({ type: "object", additionalProperties: false, properties, required });

const fail = (code, message) => new CocosMcpError(code, message);

/** 节点引用 → 条目。 */
function nodesOf(env, list, refs) {
    return refs.map((ref) => env.ops.resolveNode(ref, list));
}

/** 节点上的组件 UUID。 */
async function componentUuid(env, node, selector) {
    const dump = await env.ops.nodeDump(node.uuid);
    const index = env.ops.findComponent(dump, selector);
    const comp = dump.__comps__[index];
    return { uuid: comp.value.uuid.value, type: comp.type };
}

/** 节点所在的 Prefab 实例：实例根、Prefab 资源和 Creator 给出的可应用/可还原/可解除标记。不是实例时报冲突。 */
async function prefabInstance(env, node, list) {
    const dump = await env.ops.nodeDump(node.uuid);
    const prefab = dump && dump.__prefab__;
    if (!prefab || !prefab.uuid || !prefab.rootUuid) throw fail(ERROR_CODES.CONFLICT, `${node.path} is not part of a prefab instance`);
    const root = list.find((item) => item.uuid === prefab.rootUuid);
    // 实测：prefabStateInfo 是逐节点的，实例内部节点上全是 false，要读实例根的
    const rootDump = prefab.rootUuid === node.uuid ? dump : await env.ops.nodeDump(prefab.rootUuid);
    const flags = (rootDump && rootDump.__prefab__ && rootDump.__prefab__.prefabStateInfo) || {};
    return { rootUuid: prefab.rootUuid, rootPath: root ? root.path : node.path, assetUuid: prefab.uuid, flags };
}

/** 有未保存改动时：discard 为真就丢弃，否则报冲突。 */
async function guardDirty(env, state, discard, action) {
    if (!(await env.ops.flushDirty())) return;
    if (!discard) {
        throw fail(ERROR_CODES.CONFLICT, `${state.url || "the open scene"} has unsaved changes; save it first (op save) or pass discardUnsaved: true to ${action}`);
    }
    await env.ops.reloadFromDisk();
}

const editLocks = ["editor-scene"];
const saveLocks = ["editor-scene", "asset-db"];

/** 这个守护进程里最近一次 copy / cut 的节点（paste 用它）。 */
let clipboard = null;

/** undo_begin 发出、还没结束的记录 id → 所在场景。Creator 对不存在的 id 不报错，所以在这里校验。 */
const recordings = new Map();

function takeRecording(recordingId) {
    if (!recordings.has(recordingId)) throw fail(ERROR_CODES.CONFLICT, `unknown recording id ${recordingId} (not started by undo_begin, already finished, or the daemon restarted)`);
    const url = recordings.get(recordingId);
    recordings.delete(recordingId);
    return url;
}

module.exports = defineDomain({
    name: "cocos_scene",
    group: "scene",
    description:
        "Trace saved references with asset_impact. Use asset_review for a Markdown retest list covering one asset or images changed since a Git ref. In Creator: open, save, create, close or reload a scene or prefab, record undo, apply/revert/unlink instances, reset nodes and components, copy/cut/paste nodes across scenes, call component methods, list classes and locate nodes using an asset. Edits stay unsaved unless save: true.",
    ops: {
        asset_impact: {
            summary: "Read saved references to an asset, including its subassets, and follow them to nodes and scenes. Check warnings and truncated. Dynamic loads and unsaved changes need separate review. Works with Node.js alone.",
            backend: "local",
            skipEditorProbe: true,
            params: obj({
                asset: { type: "string", minLength: 1, description: "Project path, db://assets URL, unique filename or UUID." },
                limit: { type: "integer", minimum: 1, maximum: 500, default: 50 },
                maxDepth: { type: "integer", minimum: 1, maximum: 16, default: 8 },
            }, ["asset"]),
            async run(env, params) {
                const { scanProject } = require("../../../../skills/cocos-asset-impact/scripts/trace.cjs");
                let result;
                try {
                    result = await scanProject(env.projectDir, params, env.job);
                } catch (error) {
                    if (error instanceof CocosMcpError) throw error;
                    throw fail(ERROR_CODES.INVALID_PARAMS, error.message);
                }
                if (!result.ok) throw new CocosMcpError(ERROR_CODES.INVALID_PARAMS, result.error, { details: result.warnings });
                return result;
            },
        },
        asset_review: {
            summary: "Draft a Markdown scene and node checklist. Supply asset for a saved reference lookup or base for a Git image comparison. With base, head defaults to the working tree. Verify warnings, dynamic loads and instance overrides separately.",
            backend: "local",
            skipEditorProbe: true,
            params: obj({
                asset: { type: "string", minLength: 1, description: "Asset path, filename or UUID. With base, restrict to one changed assets/ image path." },
                base: { type: "string", minLength: 1, description: "Local Git revision, e.g. HEAD for uncommitted changes." },
                head: { type: "string", minLength: 1, description: "Optional second Git revision. Requires base." },
                lang: { type: "string", enum: ["en", "zh"], default: "en" },
                limit: { type: "integer", minimum: 1, maximum: 500, default: 50 },
                maxDepth: { type: "integer", minimum: 1, maximum: 16, default: 8 },
            }),
            async run(env, params) {
                const { review } = require("../../../../skills/cocos-asset-impact/scripts/trace.cjs");
                try {
                    const report = await review(env.projectDir, params, env.job);
                    const items = report.items.map(({ path, state, flags, stale }) => ({ path, state, flags, stale: stale?.direct.length ?? 0 }));
                    return { ...report, items };
                } catch (error) {
                    if (error instanceof CocosMcpError) throw error;
                    throw fail(ERROR_CODES.INVALID_PARAMS, error.message);
                }
            },
        },
        open: {
            summary: "Open a scene or prefab (prefab edit mode) in Creator and wait until it is ready.",
            backend: "editor",
            locks: editLocks,
            params: obj({ target: { type: "string", minLength: 1, description: "Scene or prefab: db:// URL, UUID or project path." }, discardUnsaved: discardFlag }, ["target"]),
            async run(env, { target, discardUnsaved }) {
                const info = await env.ops.resolveAsset(target);
                const state = await env.ops.sceneState();
                if (state.uuid === info.uuid) return { opened: info.url, alreadyOpen: true, mode: state.mode };
                if (state.uuid) await guardDirty(env, state, discardUnsaved, "open");
                env.job.setPhase("opening", { url: info.url });
                await env.ops.openAsset(info);
                return { opened: info.url, mode: info.type === "cc.Prefab" ? "prefab" : "general" };
            },
        },
        save: {
            summary: "Save the open scene or prefab.",
            backend: "editor",
            locks: saveLocks,
            async run(env) {
                const { state } = await current(env);
                return { saved: await saveOpen(env, state) };
            },
        },
        create: {
            summary: "Create a scene from Creator's template (default 3D, 2d, or quality) at a new db:// URL; optionally open it.",
            backend: "editor",
            locks: saveLocks,
            params: obj(
                {
                    url: { type: "string", minLength: 1, description: "New scene: db://assets/....scene" },
                    template: { type: "string", enum: Object.keys(SCENE_TEMPLATES), default: "default" },
                    open: { type: "boolean", default: false },
                    discardUnsaved: discardFlag,
                },
                ["url"],
            ),
            async run(env, { url, template, open, discardUnsaved }) {
                if (!/^db:\/\/assets\/.+\.scene$/.test(url)) throw fail(ERROR_CODES.INVALID_PARAMS, `url must be db://assets/....scene, got ${url}`);
                if (await env.ops.resolveAsset(url, { optional: true })) throw fail(ERROR_CODES.CONFLICT, `${url} already exists`);
                const created = await env.ops.msg("asset-db", "copy-asset", SCENE_TEMPLATES[template], url);
                const info = (created && created.uuid ? created : null) || (await env.ops.resolveAsset(url));
                const out = { created: info.url || url, uuid: info.uuid, template };
                if (open) {
                    const state = await env.ops.sceneState();
                    if (state.uuid) await guardDirty(env, state, discardUnsaved, "open the new scene");
                    await env.ops.openAsset(Object.assign({ type: "cc.SceneAsset" }, info));
                    out.opened = true;
                }
                return out;
            },
        },
        close: {
            summary: "Leave prefab edit mode and return to the scene that was open before. (Creator always keeps a scene open; in scene mode open another scene instead.)",
            backend: "editor",
            locks: editLocks,
            params: obj({ discardUnsaved: discardFlag }),
            async run(env, { discardUnsaved }) {
                const { state } = await current(env);
                // 实测：场景模式下 close-scene 返回 false，什么也不做；Prefab 编辑模式下回到之前的场景
                if (state.mode !== "prefab") throw fail(ERROR_CODES.CONFLICT, `${state.url} is a scene; Creator always keeps a scene open (close only leaves prefab edit mode). Open another scene instead`);
                await guardDirty(env, state, discardUnsaved, "close");
                await env.ops.msg("scene", "close-scene");
                let after = state;
                await env.ops.waitFor(async () => {
                    after = await env.ops.sceneState();
                    return (after.uuid !== state.uuid && after.mode !== "prefab") || after.url || "still open";
                }, 15000, `${state.url} is still open after close`);
                return { closed: state.url, nowOpen: after.url };
            },
        },
        discard: {
            summary: "Throw away unsaved changes: reload the open scene or prefab from disk.",
            backend: "editor",
            locks: editLocks,
            async run(env) {
                const { state } = await current(env);
                await env.ops.reloadFromDisk();
                return { reloaded: state.url };
            },
        },
        soft_reload: {
            summary: "Soft-reload the open scene (re-create it in place, e.g. after script changes) without reading the file again.",
            backend: "editor",
            locks: editLocks,
            async run(env) {
                const { state } = await current(env);
                await env.ops.msg("scene", "soft-reload");
                await env.ops.waitFor(async () => Boolean(await env.ops.msg("scene", "query-is-ready")), 30000, "scene did not become ready after soft reload");
                return { reloaded: state.url };
            },
        },
        snapshot_abort: {
            summary: "Drop the pending undo snapshot (changes made since the last snapshot are not recorded as an undo step).",
            backend: "editor",
            locks: editLocks,
            async run(env) {
                await env.ops.msg("scene", "snapshot-abort");
                return {};
            },
        },
        undo_begin: {
            summary: "Start recording an undo step for the given nodes; returns a recording id for undo_end or undo_cancel.",
            backend: "editor",
            locks: editLocks,
            params: obj({ nodes: nodeList }, ["nodes"]),
            async run(env, { nodes }) {
                const { state, list } = await current(env);
                const uuids = nodesOf(env, list, nodes).map((node) => node.uuid);
                const id = String(await env.ops.msg("scene", "begin-recording", uuids));
                recordings.set(id, state.url);
                return { recordingId: id };
            },
        },
        undo_end: {
            summary: "Finish an undo recording started by undo_begin (it becomes one undo step).",
            backend: "editor",
            locks: editLocks,
            params: obj({ recordingId: { type: "string", minLength: 1 } }, ["recordingId"]),
            async run(env, { recordingId }) {
                const url = takeRecording(recordingId);
                await env.ops.msg("scene", "end-recording", recordingId);
                return { recordingId, scene: url, dirty: await env.ops.flushDirty() };
            },
        },
        undo_cancel: {
            summary: "Drop an undo recording started by undo_begin without making it an undo step. Changes already made stay (use discard to throw them away).",
            backend: "editor",
            locks: editLocks,
            params: obj({ recordingId: { type: "string", minLength: 1 } }, ["recordingId"]),
            async run(env, { recordingId }) {
                const url = takeRecording(recordingId);
                await env.ops.msg("scene", "cancel-recording", recordingId);
                return { recordingId, scene: url };
            },
        },
        list_components: {
            summary: "Component classes that can be added (engine and project), with cid, menu path and script asset. Filter by name or path fragment.",
            backend: "editor",
            params: obj({ contains: { type: "string", minLength: 1 }, offset: { type: "integer", minimum: 0, default: 0 }, limit: { type: "integer", minimum: 1, maximum: 500, default: 200 } }),
            async run(env, { contains, offset, limit }) {
                const all = (await env.ops.msg("scene", "query-components")) || [];
                const needle = contains && contains.toLowerCase();
                const hits = needle ? all.filter((item) => `${item.name} ${item.path || ""}`.toLowerCase().includes(needle)) : all;
                const page = hits.slice(offset, offset + limit).map((item) => ({ name: item.name, cid: item.cid, path: item.path || undefined, script: item.assetUuid || undefined }));
                return { total: hits.length, components: page, nextOffset: offset + page.length < hits.length ? offset + page.length : undefined };
            },
        },
        list_classes: {
            summary: "Registered ccclass names, optionally only subclasses of a base class (e.g. cc.Component, cc.Asset).",
            backend: "editor",
            params: obj({
                extends: { type: "string", minLength: 1 },
                excludeSelf: { type: "boolean", default: true },
                contains: { type: "string", minLength: 1 },
                limit: { type: "integer", minimum: 1, maximum: 2000, default: 500 },
            }),
            async run(env, params) {
                const options = params.extends ? { extends: params.extends, excludeSelf: params.excludeSelf } : {};
                const all = ((await env.ops.msg("scene", "query-classes", options)) || []).map((item) => item.name).filter(Boolean).sort();
                const needle = params.contains && params.contains.toLowerCase();
                const hits = needle ? all.filter((name) => name.toLowerCase().includes(needle)) : all;
                return { total: hits.length, classes: hits.slice(0, params.limit) };
            },
        },
        nodes_using_asset: {
            summary: "Nodes in the open scene or prefab that reference an asset (sprite frame, prefab, material, ...).",
            backend: "editor",
            params: obj({ asset: { type: "string", minLength: 1, description: "db:// URL, UUID or project path." } }, ["asset"]),
            async run(env, { asset }) {
                const info = await env.ops.resolveAsset(asset);
                const { list } = await current(env);
                const uuids = (await env.ops.msg("scene", "query-nodes-by-asset-uuid", info.uuid)) || [];
                const byUuid = new Map(list.map((node) => [node.uuid, node.path]));
                return { asset: info.url, nodes: uuids.map((uuid) => ({ uuid, path: byUuid.get(uuid) })) };
            },
        },
        bounds: {
            summary: "Bounding rectangle of the open scene's content.",
            backend: "editor",
            async run(env) {
                return { bounds: await env.ops.msg("scene", "query-scene-bounds") };
            },
        },
        prefab_apply: {
            summary: "Apply a prefab instance's changes back to its prefab asset (writes the .prefab). node may be the instance root or any node inside it. The scene itself is left dirty unless save: true.",
            backend: "editor",
            locks: saveLocks,
            params: obj({ node: nodeRef, save: saveFlag }, ["node"]),
            async run(env, { node, save }) {
                const { state, list } = await current(env);
                const instance = await prefabInstance(env, env.ops.resolveNode(node, list), list);
                if (instance.flags.isApplicable === false) throw fail(ERROR_CODES.CONFLICT, `Creator says ${instance.rootPath} cannot be applied (nested or added instance; apply on its own prefab)`);
                // Creator 3.8.8 实测：写回成功也返回 false，所以不看返回值
                await env.ops.msg("scene", "apply-prefab", instance.rootUuid);
                const asset = await env.ops.msg("asset-db", "query-url", instance.assetUuid);
                return finish(env, state, save, { applied: instance.rootPath, prefab: asset || instance.assetUuid });
            },
        },
        prefab_revert: {
            summary: "Revert a prefab instance to its prefab asset (drop its overrides). node may be the instance root or any node inside it.",
            backend: "editor",
            locks: editLocks,
            params: obj({ node: nodeRef, save: saveFlag }, ["node"]),
            async run(env, { node, save }) {
                const { state, list } = await current(env);
                const instance = await prefabInstance(env, env.ops.resolveNode(node, list), list);
                const ok = await env.ops.msg("scene", "restore-prefab", instance.rootUuid, instance.assetUuid);
                if (ok === false) throw fail(ERROR_CODES.EXEC_FAILED, `Creator refused to revert ${instance.rootPath}`);
                return finish(env, state, save, { reverted: instance.rootPath });
            },
        },
        prefab_unlink: {
            summary: "Turn a prefab instance into plain nodes (break the link to the prefab asset). node may be the instance root or any node inside it; removeNested also unlinks nested instances inside it.",
            backend: "editor",
            locks: editLocks,
            params: obj({ node: nodeRef, removeNested: { type: "boolean", default: false }, save: saveFlag }, ["node"]),
            async run(env, { node, removeNested, save }) {
                const { state, list } = await current(env);
                const instance = await prefabInstance(env, env.ops.resolveNode(node, list), list);
                if (instance.flags.isUnwrappable === false) throw fail(ERROR_CODES.CONFLICT, `Creator says ${instance.rootPath} cannot be unlinked here (nested instance; unlink its outer instance with removeNested)`);
                await env.ops.msg("scene", "unlink-prefab", instance.rootUuid, removeNested);
                return finish(env, state, save, { unlinked: instance.rootPath });
            },
        },
        reset_node: {
            summary: "Reset nodes' transform (position, rotation, scale) to defaults.",
            backend: "editor",
            locks: editLocks,
            params: obj({ nodes: nodeList, save: saveFlag }, ["nodes"]),
            async run(env, { nodes, save }) {
                const { state, list } = await current(env);
                const targets = nodesOf(env, list, nodes);
                const uuids = targets.map((item) => item.uuid);
                await recorded(env, uuids, () => env.ops.msg("scene", "reset-node", { uuid: uuids }));
                return finish(env, state, save, { reset: targets.map((item) => item.path) });
            },
        },
        reset_component: {
            summary: "Reset a component's properties to their defaults.",
            backend: "editor",
            locks: editLocks,
            params: obj({ node: nodeRef, component: { type: "string", minLength: 1, description: "Type (cc.Label), Type#n, or component UUID." }, save: saveFlag }, ["node", "component"]),
            async run(env, { node, component, save }) {
                const { state, list } = await current(env);
                const target = env.ops.resolveNode(node, list);
                const comp = await componentUuid(env, target, component);
                await recorded(env, [target.uuid], () => env.ops.msg("scene", "reset-component", { uuid: comp.uuid }));
                return finish(env, state, save, { reset: `${target.path} ${comp.type}` });
            },
        },
        reset_property: {
            summary: "Reset one property to its default: a node property (position, active, ...) or a component property (component + prop).",
            backend: "editor",
            locks: editLocks,
            params: obj(
                {
                    node: nodeRef,
                    component: { type: "string", minLength: 1, description: "Omit for a node property." },
                    prop: { type: "string", minLength: 1, description: "Property name, e.g. position, string, color." },
                    save: saveFlag,
                },
                ["node", "prop"],
            ),
            async run(env, { node, component, prop, save }) {
                const { state, list } = await current(env);
                const target = env.ops.resolveNode(node, list);
                let pathInDump = prop;
                if (component) {
                    const dump = await env.ops.nodeDump(target.uuid);
                    pathInDump = `__comps__.${env.ops.findComponent(dump, component)}.${prop}`;
                }
                const ok = await recorded(env, [target.uuid], () => env.ops.msg("scene", "reset-property", { uuid: target.uuid, path: pathInDump, dump: { value: null } }));
                if (ok === false) throw fail(ERROR_CODES.EXEC_FAILED, `Creator refused to reset ${target.path} ${pathInDump}`);
                return finish(env, state, save, { reset: `${target.path} ${pathInDump}` });
            },
        },
        copy: {
            summary: "Copy nodes to Creator's node clipboard (paste them later, also into another scene or prefab).",
            backend: "editor",
            params: obj({ nodes: nodeList }, ["nodes"]),
            async run(env, { nodes }) {
                const { state, list } = await current(env);
                const targets = nodesOf(env, list, nodes);
                const uuids = targets.map((item) => item.uuid);
                const copied = await env.ops.msg("scene", "copy-node", uuids);
                clipboard = { uuids: Array.isArray(copied) && copied.length ? copied : uuids, from: state.url, cut: false };
                return { copied: targets.map((item) => item.path), from: state.url };
            },
        },
        cut: {
            summary: "Cut nodes: the next paste in the same scene or prefab moves them (keeping their UUIDs). To move nodes into another scene, copy, paste there, then delete the originals.",
            backend: "editor",
            params: obj({ nodes: nodeList }, ["nodes"]),
            async run(env, { nodes }) {
                const { state, list } = await current(env);
                const targets = nodesOf(env, list, nodes);
                // 实测：Creator 的 cut-node 只做标记，之后 paste-node 不会移动原节点（只生成一个空的 New Node），所以这里只记下节点，粘贴时用 set-parent 移动
                clipboard = { uuids: targets.map((item) => item.uuid), from: state.url, sceneUuid: state.uuid, cut: true };
                return { cut: targets.map((item) => item.path), from: state.url };
            },
        },
        paste: {
            summary: "Paste the last copied or cut nodes under a parent node in the open scene or prefab.",
            backend: "editor",
            locks: editLocks,
            params: obj({ parent: nodeRef, keepWorldTransform: { type: "boolean", default: false }, save: saveFlag }, ["parent"]),
            async run(env, { parent, keepWorldTransform, save }) {
                if (!clipboard) throw fail(ERROR_CODES.CONFLICT, "nothing copied or cut yet (op copy or cut first)");
                const { state, list } = await current(env);
                const target = env.ops.resolveNode(parent, list);
                let created;
                if (clipboard.cut) {
                    if (clipboard.sceneUuid !== state.uuid) throw fail(ERROR_CODES.CONFLICT, `cut nodes are in ${clipboard.from}; they can only be pasted there. To move them into ${state.url}, copy, paste here, then delete the originals`);
                    const missing = clipboard.uuids.filter((uuid) => !list.some((node) => node.uuid === uuid));
                    if (missing.length) throw fail(ERROR_CODES.CONFLICT, `cut nodes no longer exist: ${missing.join(", ")}`);
                    created = (await env.ops.msg("scene", "set-parent", { parent: target.uuid, uuids: clipboard.uuids, keepWorldTransform })) || clipboard.uuids;
                } else {
                    created = (await env.ops.msg("scene", "paste-node", { target: target.uuid, uuids: clipboard.uuids, keepWorldTransform, pasteAsChild: true })) || [];
                }
                const after = (await env.ops.nodes(state)).list;
                const byUuid = new Map(after.map((node) => [node.uuid, node.path]));
                const out = { pasted: created.map((uuid) => byUuid.get(uuid) || uuid), from: clipboard.from };
                if (clipboard.cut) clipboard = null;
                return finish(env, state, save, out);
            },
        },
        call_method: {
            summary: "Call a method on a component in the editor scene (e.g. a component's own editor helper) and return its result.",
            backend: "editor",
            locks: editLocks,
            params: obj(
                {
                    node: nodeRef,
                    component: { type: "string", minLength: 1 },
                    method: { type: "string", minLength: 1 },
                    args: { type: "array", maxItems: 20, default: [] },
                    save: saveFlag,
                },
                ["node", "component", "method"],
            ),
            async run(env, { node, component, method, args, save }) {
                const { state, list } = await current(env);
                const target = env.ops.resolveNode(node, list);
                const comp = await componentUuid(env, target, component);
                // 方法可能改动节点，包在撤销记录里，改了就能撤销、场景会变脏
                const result = await recorded(env, [target.uuid], () => env.ops.msg("scene", "execute-component-method", { uuid: comp.uuid, name: method, args }));
                return finish(env, state, save, { node: target.path, component: comp.type, method, result });
            },
        },
    },
});

module.exports.SCENE_TEMPLATES = SCENE_TEMPLATES;
