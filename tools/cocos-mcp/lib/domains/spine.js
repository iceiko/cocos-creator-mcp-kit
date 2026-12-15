/* 领域 cocos_spine：Spine 骨骼动画组件（sp.Skeleton）和骨骼数据。对应旧扩展 spine 的 9 个动作。
 * 读：编辑器在线时从场景进程里的运行时数据取动画、皮肤、骨骼、事件和可挂点路径（.json 和 .skel 都行）；
 * 骨骼数据的 .json 也可以不开 Creator 直接解析。
 * 写：不给 target 时改编辑器里打开的场景或 Prefab（登记撤销，不自动保存）；给 target 时用无头后端改文件。
 * 皮肤和动画名先按骨骼数据核对。编辑器里的皮肤、动画下拉框是 _defaultSkinIndex、_animationIndex 两个枚举（实测），设它们才会刷新预览。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { CocosMcpError, ERROR_CODES } = require("../errors");
const { defineDomain } = require("../domain");
const { current, recorded, finish, headlessEdit, HEADLESS_MS } = require("./common");

const COMPONENT = "sp.Skeleton";
const NONE = "<None>";
const CACHE_MODES = ["UNSET", "REALTIME", "SHARED_CACHE", "PRIVATE_CACHE"];

const fail = (code, message) => new CocosMcpError(code, message);
const obj = (properties, required) => ({ type: "object", additionalProperties: false, properties, required });
const nodeRef = { type: "string", minLength: 1, description: "Node with an sp.Skeleton: path in the open scene or prefab (or in target), or UUID." };
const saveFlag = { type: "boolean", default: false, description: "Save the open scene or prefab afterwards (editor only)." };
const target = { type: "string", minLength: 1, description: "Scene or prefab file to edit with the headless backend (Creator not needed). Omit to edit what is open in Creator." };

/** 场景进程里取一个 sp.Skeleton 的运行时数据（组件 UUID 定位）。 */
function runtimeCode(componentUuid, withBones) {
    return `
        const find = (node) => {
            for (const comp of node.components || []) if (comp.uuid === ${JSON.stringify(componentUuid)}) return comp;
            for (const child of node.children) { const hit = find(child); if (hit) return hit; }
            return null;
        };
        const comp = find(cc.director.getScene());
        if (!comp) return { error: "component not found in the scene process" };
        const data = comp.skeletonData;
        if (!data) return { data: null };
        let rt = null;
        try { rt = data.getRuntimeData(); } catch (error) { return { error: String(error.message || error) }; }
        if (!rt) return { error: "the skeleton data could not be parsed by this engine's Spine runtime" };
        const out = {
            version: rt.version,
            animations: rt.animations.map((item) => ({ name: item.name, duration: Math.round(item.duration * 1000) / 1000 })),
            skins: rt.skins.map((item) => item.name),
            events: rt.events.map((item) => item.name),
            bones: rt.bones.length,
            slots: rt.slots.length,
        };
        if (${withBones ? "true" : "false"}) out.bonePaths = comp.querySockets ? comp.querySockets() : [];
        return out;`;
}

/** 场景进程里按资源 UUID 载入骨骼数据。 */
function loadDataCode(uuid, withBones) {
    return `
        const data = await new Promise((done, reject) => cc.assetManager.loadAny({ uuid: ${JSON.stringify(uuid)} }, (error, asset) => (error ? reject(error) : done(asset))));
        const rt = data.getRuntimeData();
        if (!rt) return { error: "the skeleton data could not be parsed by this engine's Spine runtime" };
        const out = {
            version: rt.version,
            animations: rt.animations.map((item) => ({ name: item.name, duration: Math.round(item.duration * 1000) / 1000 })),
            skins: rt.skins.map((item) => item.name),
            events: rt.events.map((item) => item.name),
            bones: rt.bones.length,
            slots: rt.slots.length,
        };
        if (${withBones ? "true" : "false"}) {
            const names = rt.bones.map((bone) => ({ name: bone.name, parent: bone.parent ? bone.parent.name : null }));
            const byName = new Map(names.map((bone) => [bone.name, bone]));
            const full = (bone) => (bone.parent ? full(byName.get(bone.parent)) + "/" : "") + bone.name;
            out.bonePaths = names.map(full);
        }
        return out;`;
}

/** 不经引擎解析 Spine 的 .json（3.x 和 4.x）。时长不算，只列名字。 */
function parseSkeletonJson(file, withBones) {
    let json;
    try {
        json = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
        throw fail(ERROR_CODES.INVALID_PARAMS, `cannot read ${file} as Spine JSON: ${error.message}`);
    }
    if (!json || !json.skeleton || !Array.isArray(json.bones)) throw fail(ERROR_CODES.INVALID_PARAMS, `${file} is not Spine skeleton JSON`);
    const skins = Array.isArray(json.skins) ? json.skins.map((item) => item.name) : Object.keys(json.skins || {});
    const out = {
        version: json.skeleton.spine,
        animations: Object.keys(json.animations || {}).map((name) => ({ name })),
        skins,
        events: Object.keys(json.events || {}),
        bones: json.bones.length,
        slots: (json.slots || []).length,
    };
    if (withBones) {
        const byName = new Map(json.bones.map((bone) => [bone.name, bone]));
        const full = (bone) => (bone.parent ? full(byName.get(bone.parent)) + "/" : "") + bone.name;
        out.bonePaths = json.bones.map(full);
    }
    return out;
}

/** 骨骼数据资源 → 内容概要。编辑器在线用运行时解析；否则只能读 .json。 */
async function dataInfo(env, ref, withBones) {
    if (env.link.online) {
        const info = await env.ops.resolveAsset(ref);
        if (info.type !== "sp.SkeletonData") throw fail(ERROR_CODES.INVALID_PARAMS, `${info.url} is ${info.type}, not Spine skeleton data`);
        const out = await env.ops.exec("scene", loadDataCode(info.uuid, withBones));
        if (out && out.error) throw fail(ERROR_CODES.EXEC_FAILED, `${info.url}: ${out.error}`);
        return Object.assign({ data: info.url, uuid: info.uuid }, out);
    }
    if (!/^db:\/\/assets\/.+\.json$/.test(ref)) {
        throw fail(ERROR_CODES.EDITOR_OFFLINE, `Creator is not running: only Spine .json data can be read without it, given as db://assets/....json (got ${ref})`);
    }
    return Object.assign({ data: ref, parsedFrom: "json" }, parseSkeletonJson(path.join(env.projectDir, ref.slice("db://".length)), withBones));
}

/** 名字核对：不在列表里就报错并列出可选项。 */
function checkName(kind, name, list) {
    if (!list.includes(name)) throw fail(ERROR_CODES.INVALID_PARAMS, `no ${kind} "${name}" in the skeleton data; it has: ${list.join(", ") || "none"}`);
}

/** 编辑器里的 sp.Skeleton：节点条目、组件下标和 UUID。 */
async function skeletonOf(env, list, ref) {
    const node = env.ops.resolveNode(ref, list);
    const dump = await env.ops.nodeDump(node.uuid);
    const index = env.ops.findComponent(dump, COMPONENT);
    return { node, dump, index, comp: dump.__comps__[index].value, uuid: dump.__comps__[index].value.uuid.value };
}

/** 枚举 dump 的当前名字（实测缓存模式 UNSET 是 -1，不能按下标取）。 */
function enumName(dump) {
    if (!dump) return undefined;
    const item = (dump.enumList || []).find((entry) => entry.value === dump.value);
    return item ? item.name : dump.value;
}

/** 组件 dump → 设置概要。 */
function settingsOf(comp, list) {
    const value = (key) => comp[key] && comp[key].value;
    const nodePath = (uuid) => (list.find((item) => item.uuid === uuid) || { path: uuid }).path;
    const data = value("skeletonData");
    return {
        skeletonData: data && data.uuid ? data.uuid : null,
        skin: value("defaultSkin"),
        animation: value("defaultAnimation") === NONE ? "" : value("defaultAnimation") || "",
        loop: value("loop"),
        timeScale: value("timeScale"),
        premultipliedAlpha: value("premultipliedAlpha"),
        useTint: value("useTint"),
        enableBatch: value("enableBatch"),
        cacheMode: enumName(comp.defaultCacheMode),
        sockets: (value("sockets") || []).map((item) => ({ bone: item.value.path.value, target: item.value.target.value && item.value.target.value.uuid ? nodePath(item.value.target.value.uuid) : null })),
    };
}

async function withDataUrl(env, settings) {
    if (settings.skeletonData) settings.skeletonData = (await env.ops.msg("asset-db", "query-url", settings.skeletonData).catch(() => null)) || settings.skeletonData;
    return settings;
}

const setParams = {
    data: { type: ["string", "null"], description: "Skeleton data asset (db:// URL or UUID); null clears it." },
    skin: { type: "string", minLength: 1, description: "Default skin name." },
    animation: { type: ["string", "null"], description: "Animation played on load; \"\" or null for none." },
    loop: { type: "boolean" },
    timeScale: { type: "number" },
    premultipliedAlpha: { type: "boolean" },
    useTint: { type: "boolean" },
    enableBatch: { type: "boolean" },
    cacheMode: { type: "string", enum: CACHE_MODES },
};

async function setInEditor(env, params) {
    const { state, list } = await current(env);
    const first = await skeletonOf(env, list, params.node);
    const plain = {};
    for (const key of ["loop", "timeScale", "premultipliedAlpha", "useTint", "enableBatch"]) if (params[key] !== undefined) plain[key] = params[key];
    if (params.cacheMode !== undefined) plain.defaultCacheMode = params.cacheMode;
    const changed = [];
    await recorded(env, [first.node.uuid], async () => {
        // 先换数据：皮肤和动画的下拉框随数据重建
        if (params.data !== undefined) changed.push(...(await env.ops.setProps({ uuid: first.node.uuid, component: COMPONENT, props: { skeletonData: params.data }, list })));
        if (params.skin !== undefined || (params.animation !== undefined && params.animation !== null && params.animation !== "")) {
            const runtime = await env.ops.exec("scene", runtimeCode(first.uuid, false));
            if (!runtime || runtime.data === null) throw fail(ERROR_CODES.CONFLICT, `${first.node.path} has no skeleton data; set data first`);
            if (runtime.error) throw fail(ERROR_CODES.EXEC_FAILED, `${first.node.path}: ${runtime.error}`);
            if (params.skin !== undefined) checkName("skin", params.skin, runtime.skins);
            if (params.animation) checkName("animation", params.animation, runtime.animations.map((item) => item.name));
        }
        const enums = {};
        if (params.skin !== undefined) enums._defaultSkinIndex = params.skin;
        // 实测：下拉框选 <None> 时引擎把字符串 "<None>" 存进 defaultAnimation，运行时会去找这个名字的动画；所以“不播”直接写空串
        if (params.animation) enums._animationIndex = params.animation;
        else if (params.animation !== undefined) enums.defaultAnimation = "";
        if (Object.keys(enums).length) {
            await env.ops.setProps({ uuid: first.node.uuid, component: COMPONENT, props: enums, list });
            changed.push(...Object.keys(enums).map((key) => (key === "_defaultSkinIndex" ? "skin" : "animation")));
        }
        if (Object.keys(plain).length) changed.push(...(await env.ops.setProps({ uuid: first.node.uuid, component: COMPONENT, props: plain, list })));
    });
    const after = await skeletonOf(env, list, first.node.uuid);
    return finish(env, state, params.save, { node: first.node.path, changed, settings: await withDataUrl(env, settingsOf(after.comp, list)) });
}

async function setInFile(env, params) {
    const props = {};
    for (const key of ["loop", "timeScale", "premultipliedAlpha", "useTint", "enableBatch"]) if (params[key] !== undefined) props[key] = params[key];
    if (params.cacheMode !== undefined) props.defaultCacheMode = params.cacheMode;
    if (params.data !== undefined) props.skeletonData = params.data;
    if (params.skin !== undefined) props.defaultSkin = params.skin;
    if (params.animation !== undefined) props.defaultAnimation = params.animation || "";
    const notes = [];
    if (params.skin !== undefined || params.animation) {
        // 无头后端里骨骼数据只是占位对象，名字只能对着 .json 核对
        let dataUrl = typeof params.data === "string" && params.data.startsWith("db://") ? params.data : null;
        if (!dataUrl && params.data === undefined) {
            const view = await env.headless.request("node", { target: params.target, node: params.node, components: [COMPONENT], props: ["skeletonData"] }, HEADLESS_MS);
            const comp = (view.components || []).find((item) => item.type === COMPONENT);
            if (!comp) throw fail(ERROR_CODES.NOT_FOUND, `${params.node} in ${params.target} has no ${COMPONENT}`);
            dataUrl = comp.props.skeletonData && comp.props.skeletonData.url;
        }
        if (dataUrl && dataUrl.endsWith(".json")) {
            const data = parseSkeletonJson(path.join(env.projectDir, dataUrl.slice("db://".length)), false);
            if (params.skin !== undefined) checkName("skin", params.skin, data.skins);
            if (params.animation) checkName("animation", params.animation, data.animations.map((item) => item.name));
        } else {
            notes.push("skin and animation names were not checked (the skeleton data is not a .json file this tool can read without Creator)");
        }
    }
    const result = await headlessEdit(env, params.target, [{ op: "set", node: params.node, component: COMPONENT, props }]);
    const out = { target: result.target.url, node: params.node, changed: Object.keys(props), saved: result.saved };
    if (result.editorWarning) out.editorWarning = result.editorWarning;
    if (notes.length) out.notes = notes;
    return out;
}

module.exports = defineDomain({
    name: "cocos_spine",
    group: "spine",
    description:
        "Spine skeletons (sp.Skeleton) and skeleton data: what a skeleton or data asset contains (animations with durations, skins, events, bones and their paths for sockets), set data / skin / animation / loop / timeScale and other settings (names are checked against the data), and attach nodes to bones (sockets). Edits the scene or prefab open in Creator, or a file through the headless backend with target.",
    ops: {
        info: {
            summary: "A skeleton node's settings (data, skin, animation, loop, timeScale, premultipliedAlpha, useTint, cacheMode, sockets) and its data's animations, skins, events and bone counts (bones: true adds bone paths usable as socket bones).",
            backend: "editor",
            params: obj({ node: nodeRef, bones: { type: "boolean", default: false } }, ["node"]),
            async run(env, { node, bones }) {
                const { list } = await current(env);
                const skeleton = await skeletonOf(env, list, node);
                const settings = await withDataUrl(env, settingsOf(skeleton.comp, list));
                const runtime = await env.ops.exec("scene", runtimeCode(skeleton.uuid, bones));
                const out = { node: skeleton.node.path, settings };
                if (runtime && runtime.error) out.dataError = runtime.error;
                else if (runtime && runtime.data !== null) Object.assign(out, runtime);
                return out;
            },
        },
        data_info: {
            summary: "What a skeleton data asset contains: Spine version, animations (with durations when read through Creator), skins, events, bone and slot counts; bones: true adds bone paths. Without Creator only .json data can be read.",
            backend: "local",
            params: obj({ data: { type: "string", minLength: 1, description: "Skeleton data asset: db:// URL or UUID (db://assets/....json without Creator)." }, bones: { type: "boolean", default: false } }, ["data"]),
            async run(env, { data, bones }) {
                return dataInfo(env, data, bones);
            },
        },
        set: {
            summary: "Change a skeleton's data, default skin, animation played on load, loop, timeScale, premultipliedAlpha, useTint, enableBatch or cacheMode. Skin and animation names are checked against the data (after the data change, if any).",
            backend: "local",
            locks: ["editor-scene"],
            params: obj(Object.assign({ node: nodeRef, target, save: saveFlag }, setParams), ["node"]),
            async run(env, params) {
                const given = Object.keys(setParams).filter((key) => params[key] !== undefined);
                if (!given.length) throw fail(ERROR_CODES.INVALID_PARAMS, `nothing to set; give any of ${Object.keys(setParams).join(", ")}`);
                if (params.target) {
                    if (params.save) throw fail(ERROR_CODES.INVALID_PARAMS, "save applies to the scene open in Creator; with target the file is always written");
                    return setInFile(env, params);
                }
                if (!env.link.online) throw fail(ERROR_CODES.EDITOR_OFFLINE, "Creator is not running; pass target to edit a scene or prefab file without it");
                return setInEditor(env, params);
            },
        },
        socket_add: {
            summary: "Attach a node to a bone (sp.Skeleton socket): the node follows the bone. bone is a bone path (root/body/hand) or a bone name; the node should be a child of the skeleton node.",
            backend: "editor",
            locks: ["editor-scene"],
            params: obj({ node: nodeRef, bone: { type: "string", minLength: 1 }, attach: { type: "string", minLength: 1, description: "Node to attach (path or UUID)." }, save: saveFlag }, ["node", "bone", "attach"]),
            async run(env, { node, bone, attach, save }) {
                const { state, list } = await current(env);
                const skeleton = await skeletonOf(env, list, node);
                const target = env.ops.resolveNode(attach, list);
                const runtime = await env.ops.exec("scene", runtimeCode(skeleton.uuid, true));
                if (!runtime || runtime.data === null) throw fail(ERROR_CODES.CONFLICT, `${skeleton.node.path} has no skeleton data`);
                if (runtime.error) throw fail(ERROR_CODES.EXEC_FAILED, `${skeleton.node.path}: ${runtime.error}`);
                const paths = runtime.bonePaths || [];
                const bonePath = paths.includes(bone) ? bone : paths.find((item) => item.split("/").pop() === bone);
                if (!bonePath) throw fail(ERROR_CODES.INVALID_PARAMS, `no bone ${bone}; bones: ${paths.join(", ")}`);
                const sockets = settingsOf(skeleton.comp, list).sockets.map((item) => ({ path: item.bone, target: item.target }));
                if (sockets.some((item) => item.path === bonePath && item.target === target.path)) {
                    return { node: skeleton.node.path, sockets: settingsOf(skeleton.comp, list).sockets, note: "already attached" };
                }
                sockets.push({ path: bonePath, target: target.uuid });
                await recorded(env, [skeleton.node.uuid], () => env.ops.setProps({ uuid: skeleton.node.uuid, component: COMPONENT, props: { sockets }, list }));
                const after = await skeletonOf(env, list, skeleton.node.uuid);
                const out = { node: skeleton.node.path, bone: bonePath, attached: target.path, sockets: settingsOf(after.comp, list).sockets };
                if (!target.path.startsWith(skeleton.node.path + "/")) out.note = "the attached node is not a child of the skeleton node; Creator only moves socket nodes that are its children";
                return finish(env, state, save, out);
            },
        },
        socket_remove: {
            summary: "Remove sockets of a skeleton: those on bone, those holding attach, or both filters together. The attached nodes stay where they are.",
            backend: "editor",
            locks: ["editor-scene"],
            params: obj({ node: nodeRef, bone: { type: "string", minLength: 1 }, attach: { type: "string", minLength: 1 }, save: saveFlag }, ["node"]),
            async run(env, { node, bone, attach, save }) {
                if (!bone && !attach) throw fail(ERROR_CODES.INVALID_PARAMS, "give bone, attach or both");
                const { state, list } = await current(env);
                const skeleton = await skeletonOf(env, list, node);
                const attachPath = attach ? env.ops.resolveNode(attach, list).path : null;
                const before = settingsOf(skeleton.comp, list).sockets;
                const hit = (item) => (!bone || item.bone === bone || item.bone.split("/").pop() === bone) && (!attachPath || item.target === attachPath);
                const removed = before.filter(hit);
                if (!removed.length) throw fail(ERROR_CODES.NOT_FOUND, `no socket matches; sockets: ${JSON.stringify(before)}`);
                const kept = before.filter((item) => !hit(item)).map((item) => ({ path: item.bone, target: item.target }));
                await recorded(env, [skeleton.node.uuid], () => env.ops.setProps({ uuid: skeleton.node.uuid, component: COMPONENT, props: { sockets: kept }, list }));
                const after = await skeletonOf(env, list, skeleton.node.uuid);
                return finish(env, state, save, { node: skeleton.node.path, removed, sockets: settingsOf(after.comp, list).sockets });
            },
        },
    },
});

module.exports.parseSkeletonJson = parseSkeletonJson;
