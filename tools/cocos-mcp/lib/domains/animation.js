/* cocos_animation 处理动画片段（.anim）和 Creator 动画编辑模式。
 * 片段的读、建、改、求值走无头后端，直接用引擎的 AnimationClip / Track / Curve 读写文件，不需要进入编辑模式，
 * Creator 开着时写完通知它重新导入；正在 Creator 动画编辑模式里的片段不从外面改。
 * 编辑模式、预览播放、节点上的片段和可动画属性走编辑器（消息签名按 Creator 3.8.8 实测）。帧号和动画编辑器一致，文件里存秒。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { CocosMcpError, ERROR_CODES } = require("../errors");
const { defineDomain, mainExec } = require("../domain");
const { listPresets, PRESETS } = require("../../headless/clip-presets");

const HEADLESS_MS = 5 * 60 * 1000;
const fail = (code, message) => new CocosMcpError(code, message);
const obj = (properties, required) => ({ type: "object", additionalProperties: false, properties, required });

const clipRef = { type: "string", minLength: 1, description: "Animation clip (.anim): db:// URL, UUID or project path." };
const nodeRef = { type: "string", minLength: 1, description: "Node path in the open scene or prefab, or UUID." };
const frames = { type: "array", items: { type: "number", minimum: 0 }, maxItems: 1000, description: "Frames to act on (default: all)." };
const WRAP_MODES = ["default", "normal", "loop", "ping_pong", "reverse", "loop_reverse", "ping_pong_reverse"];

const CLIP_OPS = [
    "set_clip",
    "add_track",
    "remove_track",
    "set_keys",
    "remove_keys",
    "move_keys",
    "copy_keys",
    "space_keys",
    "set_curve",
    "add_event",
    "remove_events",
    "update_event",
    "move_events",
    "copy_events",
    "rename_node",
    "remove_node",
    "apply_preset",
];

const keySchema = {
    type: "object",
    additionalProperties: false,
    required: ["frame", "value"],
    properties: {
        frame: { type: "number", minimum: 0 },
        value: { description: "number; {x,y,z} / [x,y,z] (partial sets only those channels); {r,g,b,a} or \"#rrggbb\"; {width,height}; for object tracks any value, assets as db:// URL or UUID (an image URL means its sprite frame)." },
        interp: { type: "string", enum: ["linear", "constant", "cubic"], description: "Interpolation to the next key (default linear for new keys)." },
        easing: { type: "string", description: "Easing to the next key, e.g. quad_out, sine_in_out, back_out, bounce_out, elastic_out." },
    },
};

const clipOpSchema = {
    type: "object",
    additionalProperties: false,
    required: ["op"],
    properties: {
        op: { type: "string", enum: CLIP_OPS },
        node: { type: "string", description: "Node path relative to the animation root ('' or omitted = the root)." },
        component: { type: "string", description: "Component class (cc.Sprite); omit for node properties (position, scale, eulerAngles, rotation)." },
        property: { type: "string", description: "Property name, or Component.property (cc.UIOpacity.opacity). Omit in move/copy/space/remove_keys/set_curve to act on every track." },
        kind: { type: "string", enum: ["real", "vec2", "vec3", "vec4", "color", "size", "quat", "object"], description: "Track type when it cannot be inferred from the first key value." },
        keys: { type: "array", items: keySchema, maxItems: 2000 },
        frames,
        offset: { type: "number", description: "move_keys / move_events: frames to shift by." },
        to: { description: "copy_keys / copy_events: first frame of the copy (number). rename_node: new node path (string)." },
        spacing: { type: "number", description: "space_keys: frames between keys." },
        interp: { type: "string", enum: ["linear", "constant", "cubic"] },
        easing: { type: "string" },
        leftTangent: { type: "number" },
        rightTangent: { type: "number" },
        frame: { type: "number", minimum: 0 },
        func: { type: "string", minLength: 1 },
        params: { type: "array", maxItems: 20 },
        newFrame: { type: "number", minimum: 0 },
        newFunc: { type: "string", minLength: 1 },
        from: { type: "string", description: "rename_node: current node path." },
        sample: { type: "number", exclusiveMinimum: 0 },
        speed: { type: "number" },
        wrapMode: { type: "string", enum: WRAP_MODES },
        duration: { type: "number", minimum: 0, description: "set_clip: length in frames; presets: effect length in frames." },
        preset: { type: "string", enum: Object.keys(PRESETS) },
        at: { type: "number", minimum: 0, description: "apply_preset: first frame." },
    },
};

const opsParam = { type: "array", items: clipOpSchema, minItems: 1, maxItems: 200 };

// Inspect each component before creating a clip. The editor index may lag behind
// disk, especially immediately after an offline write or a version control update.
function newClipPath(projectDir, url, createParents = false) {
    const parts = url.slice("db://".length).split("/");
    const filename = parts.pop();
    const invalid = (part) => !part || /[\\:\x00-\x1f]|[. ]$/.test(part);
    if (!url.startsWith("db://assets/") || !filename.endsWith(".anim") || invalid(filename.slice(0, -5)) || parts.some(invalid)) {
        throw fail(ERROR_CODES.INVALID_PARAMS, `Use a path such as db://assets/animations/Walk.anim, got ${url}`);
    }
    let dir = fs.realpathSync.native(projectDir);
    for (const part of parts) {
        dir = path.join(dir, part);
        let entry = fs.lstatSync(dir, { throwIfNoEntry: false });
        if (!entry) {
            if (!createParents) return;
            try {
                fs.mkdirSync(dir);
            } catch (error) {
                if (error.code !== "EEXIST") throw error;
            }
            entry = fs.lstatSync(dir);
        }
        if (!entry.isDirectory() || path.relative(dir, fs.realpathSync.native(dir))) {
            throw fail(ERROR_CODES.CONFLICT, `Choose a regular directory for ${url}. Check ${dir} for a file or link.`);
        }
    }
    const file = path.join(dir, filename);
    if (fs.lstatSync(file, { throwIfNoEntry: false }) || fs.lstatSync(`${file}.meta`, { throwIfNoEntry: false })) {
        throw fail(ERROR_CODES.CONFLICT, `${url} or its .meta already exists. Choose a new name or use clip_edit for an imported clip.`);
    }
    return file;
}

/** Creator 在线时：片段正被动画编辑模式打开就拒绝从外面改。 */
async function assertNotInEditMode(env, uuid, url) {
    if (!env.link.online) return;
    const info = await env.ops.msg("scene", "query-current-animation-info").catch(() => null);
    if (info && info.rootid && info.clipid === uuid) {
        throw fail(ERROR_CODES.CONFLICT, `${url} is open in Creator's animation edit mode; leave it first (op edit_exit), or edit it there`);
    }
}

async function refreshInEditor(env, url, result) {
    if (!env.link.online || !result.saved) return result;
    try {
        await env.ops.msg("asset-db", "refresh-asset", url);
        result.editorRefreshed = true;
    } catch (error) {
        result.editorRefreshed = false;
        result.note = `saved, but Creator was not told to reimport it: ${error.message}`;
    }
    return result;
}

/** 片段引用 → { url, uuid }（只为编辑模式检查，解析不到时交给无头后端报错）。 */
async function clipIdentity(env, ref) {
    if (!env.link.online) return null;
    return env.ops.resolveAsset(ref, { optional: true }).catch(() => null);
}

async function openNodes(env) {
    const state = await env.ops.sceneState();
    if (!state.uuid) throw fail(ERROR_CODES.CONFLICT, "no scene or prefab is open in Creator");
    const { list } = await env.ops.nodes(state);
    return { state, list };
}

async function editInfo(env) {
    const info = (await env.ops.msg("scene", "query-current-animation-info")) || {};
    const state = await env.ops.msg("scene", "query-animation-state").catch(() => undefined);
    const out = { editing: Boolean(info.rootid) };
    if (info.rootid) {
        const { list } = await openNodes(env);
        const root = list.find((node) => node.uuid === info.rootid);
        out.root = root ? root.path : info.rootid;
    }
    if (info.clipid) {
        out.clip = (await env.ops.msg("asset-db", "query-url", info.clipid).catch(() => null)) || info.clipid;
        out.clipUuid = info.clipid;
    }
    if (typeof state === "number") out.state = state;
    return out;
}

async function requireEditMode(env) {
    const info = (await env.ops.msg("scene", "query-current-animation-info")) || {};
    if (!info.rootid || !info.clipid) throw fail(ERROR_CODES.CONFLICT, "Creator is not in animation edit mode (op edit_enter first)");
    return info;
}

module.exports = defineDomain({
    name: "cocos_animation",
    group: "animation",
    description:
        "Animation clips (.anim) and Creator's animation edit mode. clip_info / clip_create / clip_edit / value_at read and write clip files directly with the engine (no edit mode, Creator optional): tracks, keyframes (frame numbers, like the animation editor), curves and easing, events, node paths, presets. edit_enter / edit_exit / edit_save / edit_state / preview / preview_frame drive Creator's animation editor; clips_of_node and animatable_props inspect a node.",
    ops: {
        presets: {
            summary: "Opacity presets and frame parameters for apply_preset.",
            backend: "local",
            skipEditorProbe: true,
            async run() {
                return { presets: listPresets() };
            },
        },
        clip_info: {
            summary: "A clip's settings (sample, speed, wrapMode, duration in seconds and frames), tracks (node path, component, property, kind) with their keys, and events.",
            backend: "headless",
            params: obj({ clip: clipRef, keys: { type: "boolean", default: true, description: "Include every key (false: counts only)." } }, ["clip"]),
            async run(env, { clip, keys }) {
                return env.headless.request("clipInfo", { target: clip, keys }, HEADLESS_MS);
            },
        },
        clip_create: {
            summary: "Create a new .anim, optionally filled by ops (same as clip_edit, e.g. apply_preset). With Creator online it is created through asset-db and imported; otherwise the file is written and Creator imports it on its next refresh.",
            backend: "headless",
            locks: ["asset-db"],
            params: obj(
                {
                    url: { type: "string", minLength: 1, description: "New clip under db://assets/ (e.g. db://assets/animations/Walk.anim). Choose a regular folder and an unused name, including its .meta." },
                    sample: { type: "number", exclusiveMinimum: 0, default: 60, description: "Frames per second." },
                    speed: { type: "number", default: 1 },
                    wrapMode: { type: "string", enum: WRAP_MODES },
                    duration: { type: "number", minimum: 0, description: "Length in frames (default 1 second; grows to cover the last key)." },
                    ops: opsParam,
                },
                ["url"],
            ),
            async run(env, { url, sample, speed, wrapMode, duration, ops }) {
                newClipPath(env.projectDir, url);
                const name = path.posix.basename(url, ".anim");
                const built = await env.headless.request("clipBuild", { name, sample, speed, wrapMode, duration, ops }, HEADLESS_MS);
                const result = { created: url, applied: built.applied, clip: built.clip };
                if (built.notes) result.notes = built.notes;
                if (env.link.online) {
                    if (await env.ops.resolveAsset(url, { optional: true })) throw fail(ERROR_CODES.CONFLICT, `${url} already exists; edit it with clip_edit`);
                    newClipPath(env.projectDir, url);
                    let info = await env.ops.msg("asset-db", "create-asset", url, built.text, { overwrite: false, rename: false });
                    if (!info?.uuid) info = await env.ops.resolveAsset(url, { optional: true });
                    if (!info?.uuid) throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not confirm creation of ${url}. Check the Assets panel before retrying.`);
                    result.uuid = info.uuid;
                    result.imported = true;
                    return result;
                }
                const file = newClipPath(env.projectDir, url, true);
                try {
                    fs.writeFileSync(file, built.text, { flag: "wx" });
                } catch (error) {
                    if (error.code === "EEXIST") throw fail(ERROR_CODES.CONFLICT, `${url} was created concurrently. Choose a new name.`);
                    throw error;
                }
                result.imported = false;
                result.note = "Read the new clip by URL with clip_info or value_at. Creator assigns its UUID and creates .meta on import. Refresh in Creator before using clip_edit.";
                return result;
            },
        },
        clip_edit: {
            summary:
                "Edit a clip file with a batch of ops (all or nothing): set_clip {sample, speed, wrapMode, duration}; add_track / remove_track {node, component, property, kind}; set_keys {node, component, property, keys:[{frame, value, interp, easing}]} (creates the track); remove_keys / move_keys {offset} / copy_keys {to} / space_keys {spacing} / set_curve {interp, easing, leftTangent, rightTangent} with optional frames (omit property for all tracks); add_event {frame, func, params}; remove_events {frames, func}; update_event {frame, func, newFrame, newFunc, params}; move_events {frames, offset}; copy_events {frames, to}; rename_node {from, to}; remove_node {node}; apply_preset {preset, node, at, ...} (see op presets).",
            backend: "headless",
            locks: ["asset-db"],
            params: obj({ clip: clipRef, ops: opsParam, dryRun: { type: "boolean", default: false } }, ["clip", "ops"]),
            async run(env, { clip, ops, dryRun }) {
                const identity = await clipIdentity(env, clip);
                if (identity && !dryRun) await assertNotInEditMode(env, identity.uuid, identity.url);
                env.job.setPhase("editing");
                const result = await env.headless.request("clipEdit", { target: clip, ops, dryRun }, HEADLESS_MS);
                return refreshInEditor(env, result.url, result);
            },
        },
        value_at: {
            summary: "Evaluate a clip at a frame: each track's value (or one track's, with property). Curve values, ignoring wrapMode.",
            backend: "headless",
            params: obj(
                {
                    clip: clipRef,
                    frame: { type: "number", minimum: 0 },
                    node: { type: "string", description: "Only tracks of this node path (relative to the animation root)." },
                    component: { type: "string" },
                    property: { type: "string" },
                },
                ["clip", "frame"],
            ),
            async run(env, params) {
                return env.headless.request("clipValueAt", Object.assign({ target: params.clip }, params), HEADLESS_MS);
            },
        },
        clips_of_node: {
            summary: "Clips on a node's Animation component (the animation root) and its default clip.",
            backend: "editor",
            params: obj({ node: nodeRef }, ["node"]),
            async run(env, { node }) {
                const { list } = await openNodes(env);
                const target = env.ops.resolveNode(node, list);
                const info = (await env.ops.msg("scene", "query-animation-clips-info", target.uuid)) || {};
                const clips = [];
                for (const item of info.clipsMenu || []) {
                    clips.push({ name: item.name, uuid: item.uuid, url: (await env.ops.msg("asset-db", "query-url", item.uuid).catch(() => null)) || undefined });
                }
                const defaultClip = info.defaultClip ? clips.find((item) => item.uuid === info.defaultClip) || { uuid: info.defaultClip } : null;
                return { node: target.path, clips, defaultClip };
            },
        },
        animatable_props: {
            summary: "Properties of a node that the animation editor can animate: node transform and each component's properties, with their types (e.g. cc.UIOpacity.opacity Number, cc.Sprite.spriteFrame cc.SpriteFrame).",
            backend: "editor",
            params: obj({ node: nodeRef, contains: { type: "string", minLength: 1, description: "Filter by key fragment." } }, ["node"]),
            async run(env, { node, contains }) {
                const { list } = await openNodes(env);
                const target = env.ops.resolveNode(node, list);
                const props = ((await env.ops.msg("scene", "query-animation-properties", target.uuid)) || []).map((item) => ({
                    key: item.key,
                    component: item.comp || undefined,
                    property: item.name,
                    type: item.type && item.type.value,
                }));
                const needle = contains && contains.toLowerCase();
                return { node: target.path, props: needle ? props.filter((item) => item.key.toLowerCase().includes(needle)) : props };
            },
        },
        edit_enter: {
            summary: "Enter Creator's animation edit mode on a node with an Animation component (the animation root), optionally choosing which clip to edit. Opens the Animation panel and selects the node: Creator leaves edit mode as soon as either is missing.",
            backend: "editor",
            locks: ["editor-scene"],
            params: obj({ node: nodeRef, clip: clipRef }, ["node"]),
            async run(env, { node, clip }) {
                const { list } = await openNodes(env);
                const target = env.ops.resolveNode(node, list);
                const clipInfo = clip ? await env.ops.resolveAsset(clip) : null;
                // 实测：动画面板没开、或选中的不是这个节点时，Creator 在几百毫秒内自己退出编辑模式
                const code = `
                    const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
                    const uuid = ${JSON.stringify(target.uuid)};
                    await Editor.Panel.open("animator");
                    const selected = Editor.Selection.getSelected("node") || [];
                    if (selected.length !== 1 || selected[0] !== uuid) {
                        Editor.Selection.clear("node");
                        Editor.Selection.select("node", [uuid]);
                    }
                    // 面板处理选择变化要一点时间，处理完之前进入会被它退掉；所以进入后核对，退掉了就等一等再进
                    let ok;
                    let root;
                    for (let attempt = 0; attempt < 4 && root !== uuid; attempt++) {
                        await sleep(400 + attempt * 600);
                        ok = await Editor.Message.request("scene", "record-animation", uuid, true, ${JSON.stringify(clipInfo ? clipInfo.uuid : undefined)});
                        if (ok === false) break;
                        await sleep(600);
                        const info = await Editor.Message.request("scene", "query-current-animation-info");
                        root = info && info.rootid;
                    }
                    return { ok, root };`;
                const entered = (await mainExec(env, code)) || {};
                if (entered.ok === false) throw fail(ERROR_CODES.EXEC_FAILED, `Creator refused to enter animation edit mode on ${target.path} (does it have an Animation component with clips?)`);
                if (entered.root !== target.uuid) throw fail(ERROR_CODES.EXEC_FAILED, `Creator left animation edit mode right after entering it on ${target.path} (the Animation panel closed or the selection changed)`);
                return editInfo(env);
            },
        },
        edit_exit: {
            summary: "Leave Creator's animation edit mode.",
            backend: "editor",
            locks: ["editor-scene"],
            async run(env) {
                const info = (await env.ops.msg("scene", "query-current-animation-info")) || {};
                if (!info.rootid) return { editing: false, note: "was not in animation edit mode" };
                await env.ops.msg("scene", "record-animation", info.rootid, false);
                return editInfo(env);
            },
        },
        edit_save: {
            summary: "Save the clip being edited in Creator's animation edit mode (changes made by hand in the Animation panel). Clips changed with clip_edit are already saved.",
            backend: "editor",
            locks: ["asset-db"],
            async run(env) {
                await requireEditMode(env);
                const ok = await env.ops.msg("scene", "save-clip");
                if (ok === false) throw fail(ERROR_CODES.EXEC_FAILED, "Creator refused to save the clip being edited");
                const info = await editInfo(env);
                return Object.assign({ saved: info.clip }, info);
            },
        },
        edit_state: {
            summary: "Whether Creator is in animation edit mode, on which root node and clip, and the preview state (0 stopped, 1 playing, 2 paused).",
            backend: "editor",
            async run(env) {
                return editInfo(env);
            },
        },
        preview: {
            summary: "Play, pause, resume or stop the clip being edited in Creator's animation edit mode (scene view preview).",
            backend: "editor",
            params: obj({ action: { type: "string", enum: ["play", "pause", "resume", "stop"] } }, ["action"]),
            async run(env, { action }) {
                const info = await requireEditMode(env);
                const ok = await env.ops.msg("scene", "change-clip-state", action, info.clipid);
                if (ok === false) throw fail(ERROR_CODES.EXEC_FAILED, `Creator refused to ${action} the clip (an empty clip cannot play)`);
                return Object.assign({ action }, await editInfo(env));
            },
        },
        preview_frame: {
            summary: "Move the animation edit mode's time cursor to a frame (the scene shows the clip's pose at that frame).",
            backend: "editor",
            params: obj({ frame: { type: "number", minimum: 0 } }, ["frame"]),
            async run(env, { frame }) {
                const info = await requireEditMode(env);
                const clip = await env.headless.request("clipInfo", { target: info.clipid, keys: false }, HEADLESS_MS);
                const ok = await env.ops.msg("scene", "set-edit-time", frame / clip.sample);
                if (ok === false) throw fail(ERROR_CODES.EXEC_FAILED, `Creator refused to move the time cursor to frame ${frame}`);
                return Object.assign({ frame, time: frame / clip.sample }, await editInfo(env));
            },
        },
    },
});

module.exports.CLIP_OPS = CLIP_OPS;
