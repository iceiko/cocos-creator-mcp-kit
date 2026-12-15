/* 无头后端的动画片段（.anim）读写：用引擎自己的 AnimationClip、Track、Curve 类反序列化、修改，再按 Creator 的保存路径序列化，
 * 不需要 Creator 的动画编辑模式。对外用帧号（和动画编辑器一致），文件里存的是秒（帧号 / sample）。
 * 实测（Creator 3.8.8）：工程里 58 个 .anim 回存 57 个逐字节一致，另一个带嵌入播放器的只是对象顺序不同。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { HeadlessError } = require("./documents");
const { expandPreset } = require("./clip-presets");

const fail = (code, message, details) => new HeadlessError(code, message, details);

// A clip created offline has no UUID until Creator imports it. Permit a path-based
// inspection of the saved animation without inventing a .meta or indexing it.
function pendingClip(assets, ref) {
    if (typeof ref !== "string" || !ref.endsWith(".anim")) return null;
    const url = ref.startsWith("assets/") ? `db://${ref}` : ref;
    if (!url.startsWith("db://assets/")) return null;
    const file = assets.urlToFile(url);
    if (!file || assets.fileToUrl(file) !== url || fs.lstatSync(`${file}.meta`, { throwIfNoEntry: false })) return null;
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null;
    if (assets.fileToUrl(fs.realpathSync.native(file)) !== url) return null;
    return { url, file, uuid: null };
}

/** 片段文件 → 文本、引擎对象和条目。 */
function loadClip({ cc, workspace, assets }, ref, { readOnly = false } = {}) {
    const entry = assets.resolve(ref) || (readOnly && pendingClip(assets, ref));
    if (!entry) throw fail("not_found", `asset not found: ${ref}`);
    if (path.extname(entry.file).toLowerCase() !== ".anim" || entry.uuid?.includes("@")) throw fail("invalid_params", `not an animation clip file (.anim): ${entry.url}`);
    let text;
    try {
        text = fs.readFileSync(entry.file, "utf8");
    } catch (error) {
        throw fail("not_found", `cannot read ${entry.file}: ${error.message}`);
    }
    const clip = parseClip({ cc, workspace }, text, entry.url);
    return { entry, text, clip };
}

function parseClip({ cc, workspace }, text, label) {
    let json;
    try {
        json = JSON.parse(text);
    } catch (error) {
        throw fail("exec_failed", `${label} is not valid JSON: ${error.message}`);
    }
    const clip = workspace.deserialize(json, null);
    if (!(clip instanceof cc.AnimationClip)) throw fail("exec_failed", `${label} did not deserialize to an AnimationClip`);
    return clip;
}

/** 序列化；保留原文件末尾的换行习惯。 */
function serializeClip({ EditorExtends }, clip, previousText) {
    const text = EditorExtends.serialize(clip);
    return previousText && previousText.endsWith("\n") ? text + "\n" : text;
}

// ---------- 轨道路径 ----------

/** 属性写法：property 可以是 "contentSize"，也可以是 "cc.UITransform.contentSize"（没给 component 时拆出来）。 */
function normalizeTarget(op) {
    let { component, property } = op;
    const node = op.node ? String(op.node).replace(/^\/+|\/+$/g, "") : "";
    if (!property) throw fail("invalid_params", `${op.op || "op"}: property is required`);
    if (!component && property.includes(".")) {
        const dot = property.lastIndexOf(".");
        component = property.slice(0, dot);
        property = property.slice(dot + 1);
    }
    return { node, component: component || "", property };
}

function describeTrack(cc, track) {
    const trackPath = track.path;
    let node = "";
    let component = "";
    let property = "";
    for (let i = 0; i < trackPath.length; i++) {
        if (trackPath.isHierarchyAt(i)) node = node ? `${node}/${trackPath.parseHierarchyAt(i)}` : trackPath.parseHierarchyAt(i);
        else if (trackPath.isComponentAt(i)) component = trackPath.parseComponentAt(i);
        else if (trackPath.isPropertyAt(i)) property = property ? `${property}.${trackPath.parsePropertyAt(i)}` : String(trackPath.parsePropertyAt(i));
    }
    return { node, component, property, kind: kindOf(cc, track) };
}

const sameTarget = (a, b) => a.node === b.node && a.component === b.component && a.property === b.property;
const targetLabel = (t) => `${t.node || "(root)"} ${t.component ? t.component + "." : ""}${t.property}`;

function kindOf(cc, track) {
    const A = cc.animation;
    if (track instanceof A.VectorTrack) return `vec${track.componentsCount}`;
    if (track instanceof A.ColorTrack) return "color";
    if (track instanceof A.SizeTrack) return "size";
    if (track instanceof A.QuatTrack) return "quat";
    if (track instanceof A.RealTrack) return "real";
    if (track instanceof A.ObjectTrack) return "object";
    return track.constructor && track.constructor.name;
}

function findTrack(cc, clip, target) {
    let index = 0;
    for (const track of clip.tracks) {
        if (sameTarget(describeTrack(cc, track), target)) return { track, index };
        index++;
    }
    return null;
}

function newTrack(cc, kind) {
    const A = cc.animation;
    switch (kind) {
        case "real":
            return new A.RealTrack();
        case "vec2":
        case "vec3":
        case "vec4": {
            const track = new A.VectorTrack();
            track.componentsCount = Number(kind.slice(3));
            return track;
        }
        case "color":
            return new A.ColorTrack();
        case "size":
            return new A.SizeTrack();
        case "quat":
            return new A.QuatTrack();
        case "object":
            return new A.ObjectTrack();
        default:
            throw fail("invalid_params", `unknown track kind ${kind}; use real, vec2, vec3, vec4, color, size, quat or object`);
    }
}

function addTrack(cc, clip, target, kind) {
    const track = newTrack(cc, kind);
    let trackPath = new cc.animation.TrackPath();
    if (target.node) trackPath = trackPath.toHierarchy(target.node);
    if (target.component) trackPath = trackPath.toComponent(target.component);
    for (const segment of String(target.property).split(".")) {
        trackPath = /^\d+$/.test(segment) ? trackPath.toElement(Number(segment)) : trackPath.toProperty(segment);
    }
    track.path = trackPath;
    clip.addTrack(track);
    return track;
}

/** 节点属性的轨道类型是固定的；其他按第一个关键帧的值推断。 */
const NODE_PROPERTY_KINDS = { position: "vec3", scale: "vec3", eulerAngles: "vec3", rotation: "quat" };

function inferKind(target, keys) {
    if (!target.component && NODE_PROPERTY_KINDS[target.property]) return NODE_PROPERTY_KINDS[target.property];
    const value = keys && keys.length ? keys[0].value : undefined;
    if (typeof value === "number") return "real";
    if (typeof value === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value)) return "color";
    if (value && typeof value === "object" && !Array.isArray(value)) {
        if ("r" in value || "g" in value || "b" in value) return "color";
        if ("width" in value || "height" in value) return "size";
        if ("w" in value) return "vec4";
        if ("z" in value) return "vec3";
        if ("x" in value || "y" in value) return "vec2";
    }
    if (value !== undefined) return "object";
    throw fail("invalid_params", `cannot tell the track type of ${targetLabel(target)}; pass kind (real, vec2, vec3, vec4, color, size, quat, object) or a key value`);
}

/** 轨道的通道：[{ name, curve }]。 */
function channelsOf(cc, track) {
    const kind = kindOf(cc, track);
    if (kind === "real" || kind === "object") return [{ name: "value", curve: track.channel.curve }];
    if (kind === "quat") return [{ name: "value", curve: track.channel.curve }];
    const names = kind === "color" ? ["r", "g", "b", "a"] : kind === "size" ? ["width", "height"] : ["x", "y", "z", "w"].slice(0, track.componentsCount);
    return [...track.channels()].map((channel, i) => ({ name: names[i], curve: channel.curve }));
}

// ---------- 值的转换 ----------

const INTERP = { linear: 0, constant: 1, cubic: 2 };
const INTERP_NAMES = Object.fromEntries(Object.entries(INTERP).map(([name, value]) => [value, name]));

function easingValue(cc, name) {
    const table = cc.EasingMethod || (cc.RealCurve && cc.RealCurve.EasingMethod);
    if (!table) throw fail("unsupported", "this engine build has no EasingMethod");
    const key = String(name).toUpperCase();
    if (table[key] === undefined) throw fail("invalid_params", `unknown easing ${name}; e.g. linear, quad_in, quad_out, sine_in_out, back_out, bounce_out, elastic_out`);
    return table[key];
}

function easingName(cc, value) {
    const table = cc.EasingMethod || {};
    const hit = Object.keys(table).find((key) => table[key] === value && isNaN(Number(key)));
    return hit ? hit.toLowerCase() : value;
}

function parseHexColor(text) {
    const hex = text.slice(1);
    return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16), a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255 };
}

/** 一个关键帧值 → 各通道的数值（只含给出的分量）。 */
function channelValues(kind, value, label) {
    if (kind === "real") {
        if (typeof value !== "number") throw fail("invalid_params", `${label}: expected a number, got ${JSON.stringify(value)}`);
        return { value };
    }
    let source = value;
    if (kind === "color" && typeof value === "string") source = parseHexColor(value);
    if (kind.startsWith("vec") && Array.isArray(value)) source = Object.fromEntries(value.map((item, i) => [["x", "y", "z", "w"][i], item]));
    if (!source || typeof source !== "object") throw fail("invalid_params", `${label}: expected an object like {x, y} / {r, g, b, a} / {width, height}, got ${JSON.stringify(value)}`);
    const out = {};
    for (const [key, item] of Object.entries(source)) {
        if (typeof item !== "number") throw fail("invalid_params", `${label}: ${key} must be a number`);
        out[key] = item;
    }
    return out;
}

/** 对象轨道的值：db:// 地址或 UUID 换成资源替身，其余原样。 */
function objectValue({ cc, workspace, assets }, target, value, label) {
    if (value && typeof value === "object" && typeof value.asset === "string") value = value.asset;
    if (typeof value === "string" && (value.startsWith("db://") || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(value))) {
        let entry = assets.resolve(value);
        if (!entry) throw fail("not_found", `${label}: asset not found: ${value}`);
        const wantSpriteFrame = target.property === "spriteFrame";
        if (wantSpriteFrame && entry.type !== "cc.SpriteFrame") {
            const sub = entry.subs.find((item) => item.type === "cc.SpriteFrame");
            if (!sub) throw fail("invalid_params", `${label}: ${entry.url} has no sprite frame`);
            entry = sub;
        }
        const ctor = (entry.type && cc.js.getClassByName(entry.type)) || cc.Asset;
        return workspace.standIn(entry.uuid, ctor, null);
    }
    return value;
}

function describeObjectValue(value) {
    if (value && typeof value === "object" && value._uuid) return { asset: value._uuid };
    return value;
}

// ---------- 关键帧 ----------

function frameToTime(clip, frame) {
    return frame / clip.sample;
}

function timeToFrame(clip, time) {
    return Math.round(time * clip.sample * 1000) / 1000;
}

function indexAtFrame(clip, curve, frame) {
    for (let i = 0; i < curve.keyFramesCount; i++) {
        if (Math.abs(timeToFrame(clip, curve.getKeyframeTime(i)) - frame) < 1e-3) return i;
    }
    return -1;
}

function setRealKey(cc, clip, curve, frame, number, key) {
    const time = frameToTime(clip, frame);
    const params = { value: number };
    if (key.interp !== undefined) {
        if (INTERP[key.interp] === undefined) throw fail("invalid_params", `interp must be linear, constant or cubic`);
        params.interpolationMode = INTERP[key.interp];
    }
    if (key.easing !== undefined) params.easingMethod = easingValue(cc, key.easing);
    const existing = indexAtFrame(clip, curve, frame);
    if (existing >= 0) {
        const keyframe = curve.getKeyframeValue(existing);
        keyframe.value = number;
        if (params.interpolationMode !== undefined) keyframe.interpolationMode = params.interpolationMode;
        if (params.easingMethod !== undefined) keyframe.easingMethod = params.easingMethod;
        return;
    }
    if (params.interpolationMode === undefined) params.interpolationMode = INTERP.linear;
    curve.addKeyFrame(time, params);
}

function setObjectKey(clip, curve, frame, value) {
    const existing = indexAtFrame(clip, curve, frame);
    if (existing >= 0) curve.removeKeyframe(existing);
    curve.addKeyFrame(frameToTime(clip, frame), value);
}

/** 读一条轨道的全部关键帧：按帧合并各通道。 */
function readKeys(cc, clip, track) {
    const kind = kindOf(cc, track);
    const frames = new Map();
    for (const { name, curve } of channelsOf(cc, track)) {
        for (let i = 0; i < curve.keyFramesCount; i++) {
            const frame = timeToFrame(clip, curve.getKeyframeTime(i));
            const raw = curve.getKeyframeValue(i);
            const row = frames.get(frame) || { frame, time: curve.getKeyframeTime(i) };
            if (kind === "object") row.value = describeObjectValue(raw);
            else if (kind === "quat") row.value = { x: raw.value.x, y: raw.value.y, z: raw.value.z, w: raw.value.w };
            else {
                if (kind === "real") row.value = raw.value;
                else (row.value = row.value || {})[name] = raw.value;
                const interp = INTERP_NAMES[raw.interpolationMode];
                if (interp && interp !== "linear") row.interp = interp;
                if (raw.easingMethod) row.easing = easingName(cc, raw.easingMethod);
            }
            frames.set(frame, row);
        }
    }
    return [...frames.values()].sort((a, b) => a.frame - b.frame);
}

/** 选中的帧（不给 frames 时是全部）。 */
const pick = (frames, frame) => !frames || frames.some((item) => Math.abs(item - frame) < 1e-3);

/** 在一条轨道的所有通道上按帧变换关键帧：map(frame) 返回新帧号，或 null 表示删除。copy 为真时保留原帧。 */
function remapKeys(cc, clip, track, frames, map, { copy = false } = {}) {
    let touched = 0;
    for (const { curve } of channelsOf(cc, track)) {
        const entries = [];
        for (let i = 0; i < curve.keyFramesCount; i++) entries.push([curve.getKeyframeTime(i), curve.getKeyframeValue(i)]);
        const result = new Map();
        const keep = (time, value) => result.set(Math.round(timeToFrame(clip, time) * 1000), [time, value]);
        for (const [time, value] of entries) {
            const frame = timeToFrame(clip, time);
            if (!pick(frames, frame)) {
                keep(time, value);
                continue;
            }
            touched++;
            if (copy) keep(time, value);
            const next = map(frame);
            if (next === null) continue;
            if (next < 0) throw fail("invalid_params", `keys would move before frame 0 (frame ${frame} → ${next})`);
            const cloned = copy && value && typeof value === "object" && typeof value.clone === "function" ? value.clone() : value;
            result.set(Math.round(next * 1000), [frameToTime(clip, next), cloned]);
        }
        const sorted = [...result.values()].sort((a, b) => a[0] - b[0]);
        curve.assignSorted(sorted.map((item) => item[0]), sorted.map((item) => item[1]));
    }
    return touched;
}

// ---------- 事件 ----------

function readEvents(clip) {
    return clip.events.map((event) => ({ frame: timeToFrame(clip, event.frame), time: event.frame, func: event.func, params: event.params || [] }));
}

function writeEvents(clip, events) {
    clip.events = events.map((event) => ({ frame: event.time, func: event.func, params: event.params || [] })).sort((a, b) => a.frame - b.frame);
}

// ---------- 片段信息 ----------

const WRAP_NAMES = ["default", "normal", "loop", "ping_pong", "reverse", "loop_reverse", "ping_pong_reverse"];

function wrapModeValue(cc, name) {
    if (typeof name === "number") return name;
    const table = cc.AnimationClip.WrapMode;
    const key = String(name).replace(/[-\s]/g, "_").toUpperCase().replace("PINGPONG", "PING_PONG");
    const map = { DEFAULT: table.Default, NORMAL: table.Normal, LOOP: table.Loop, PING_PONG: table.PingPong, REVERSE: table.Reverse, LOOP_REVERSE: table.LoopReverse, PING_PONG_REVERSE: table.PingPongReverse };
    if (map[key] === undefined) throw fail("invalid_params", `unknown wrapMode ${name}; use ${WRAP_NAMES.join(", ")}`);
    return map[key];
}

function wrapModeName(cc, value) {
    const table = cc.AnimationClip.WrapMode;
    const names = { [table.Default]: "default", [table.Normal]: "normal", [table.Loop]: "loop", [table.PingPong]: "ping_pong", [table.Reverse]: "reverse", [table.LoopReverse]: "loop_reverse", [table.PingPongReverse]: "ping_pong_reverse" };
    return names[value] || value;
}

function lastKeyTime(cc, clip) {
    let last = 0;
    for (const track of clip.tracks) {
        for (const { curve } of channelsOf(cc, track)) {
            if (curve.keyFramesCount) last = Math.max(last, curve.getKeyframeTime(curve.keyFramesCount - 1));
        }
    }
    for (const event of clip.events) last = Math.max(last, event.frame);
    return last;
}

function summary(cc, clip, { keys = true } = {}) {
    const tracks = [];
    for (const track of clip.tracks) {
        const target = describeTrack(cc, track);
        const row = Object.assign({}, target);
        const list = readKeys(cc, clip, track);
        row.keyCount = list.length;
        if (keys) row.keys = list;
        tracks.push(row);
    }
    return {
        name: clip.name,
        sample: clip.sample,
        speed: clip.speed,
        wrapMode: wrapModeName(cc, clip.wrapMode),
        duration: clip.duration,
        frames: timeToFrame(clip, clip.duration),
        tracks,
        events: readEvents(clip),
    };
}

// ---------- 批量操作 ----------

function requireTrack(cc, clip, op) {
    const target = normalizeTarget(op);
    const hit = findTrack(cc, clip, target);
    if (!hit) throw fail("not_found", `no track for ${targetLabel(target)}`);
    return { target, track: hit.track, index: hit.index };
}

/** 不给 property 时作用于全部轨道。 */
function selectedTracks(cc, clip, op) {
    if (!op.property) return [...clip.tracks];
    return [requireTrack(cc, clip, op).track];
}

function applyOp(ctx, clip, op, notes) {
    const { cc } = ctx;
    switch (op.op) {
        case "set_clip": {
            if (op.sample !== undefined) {
                // 改帧率时保持关键帧的时间（秒）不变，和动画编辑器一样
                if (!(op.sample > 0)) throw fail("invalid_params", "sample must be > 0");
                clip.sample = op.sample;
            }
            if (op.speed !== undefined) clip.speed = op.speed;
            if (op.wrapMode !== undefined) clip.wrapMode = wrapModeValue(cc, op.wrapMode);
            if (op.duration !== undefined) clip.duration = frameToTime(clip, op.duration);
            return { op: op.op };
        }
        case "add_track": {
            const target = normalizeTarget(op);
            if (findTrack(cc, clip, target)) throw fail("conflict", `track already exists: ${targetLabel(target)}`);
            addTrack(cc, clip, target, op.kind || inferKind(target, op.keys));
            return { op: op.op, track: targetLabel(target) };
        }
        case "remove_track": {
            const { target, index } = requireTrack(cc, clip, op);
            clip.removeTrack(index);
            return { op: op.op, track: targetLabel(target) };
        }
        case "set_keys": {
            const target = normalizeTarget(op);
            if (!Array.isArray(op.keys) || !op.keys.length) throw fail("invalid_params", "set_keys: keys must be a non-empty array of {frame, value}");
            let hit = findTrack(cc, clip, target);
            const track = hit ? hit.track : addTrack(cc, clip, target, op.kind || inferKind(target, op.keys));
            const kind = kindOf(cc, track);
            const channels = channelsOf(cc, track);
            for (const key of op.keys) {
                if (typeof key.frame !== "number" || key.frame < 0) throw fail("invalid_params", `set_keys ${targetLabel(target)}: frame must be a number >= 0`);
                const label = `${targetLabel(target)} frame ${key.frame}`;
                if (kind === "object") {
                    setObjectKey(clip, channels[0].curve, key.frame, objectValue(ctx, target, key.value, label));
                } else if (kind === "quat") {
                    const v = key.value || {};
                    const quat = new cc.Quat(v.x || 0, v.y || 0, v.z || 0, v.w === undefined ? 1 : v.w);
                    setObjectKey(clip, channels[0].curve, key.frame, { value: quat });
                } else {
                    const values = channelValues(kind, key.value, label);
                    for (const [name, number] of Object.entries(values)) {
                        const channel = channels.find((item) => item.name === name);
                        if (!channel) throw fail("invalid_params", `${label}: ${kind} track has no ${name}; channels are ${channels.map((item) => item.name).join(", ")}`);
                        setRealKey(cc, clip, channel.curve, key.frame, number, key);
                    }
                }
            }
            hit = hit || { created: true };
            return { op: op.op, track: targetLabel(target), keys: op.keys.length, createdTrack: hit.created || undefined };
        }
        case "remove_keys": {
            const tracks = selectedTracks(cc, clip, op);
            let removed = 0;
            for (const track of tracks) removed += remapKeys(cc, clip, track, op.frames, () => null);
            return { op: op.op, removed };
        }
        case "move_keys": {
            if (typeof op.offset !== "number") throw fail("invalid_params", "move_keys: offset (frames) is required");
            let moved = 0;
            for (const track of selectedTracks(cc, clip, op)) moved += remapKeys(cc, clip, track, op.frames, (frame) => frame + op.offset);
            return { op: op.op, moved };
        }
        case "copy_keys": {
            if (typeof op.to !== "number") throw fail("invalid_params", "copy_keys: to (first frame of the copy) is required");
            const tracks = selectedTracks(cc, clip, op);
            let first = Infinity;
            for (const track of tracks) for (const key of readKeys(cc, clip, track)) if (pick(op.frames, key.frame)) first = Math.min(first, key.frame);
            if (first === Infinity) return { op: op.op, copied: 0 };
            let copied = 0;
            for (const track of tracks) copied += remapKeys(cc, clip, track, op.frames, (frame) => frame - first + op.to, { copy: true });
            return { op: op.op, copied };
        }
        case "space_keys": {
            if (typeof op.spacing !== "number" || op.spacing <= 0) throw fail("invalid_params", "space_keys: spacing (frames between keys) must be > 0");
            let spaced = 0;
            for (const track of selectedTracks(cc, clip, op)) {
                const frames = readKeys(cc, clip, track).map((key) => key.frame).filter((frame) => pick(op.frames, frame));
                if (!frames.length) continue;
                const order = new Map(frames.map((frame, i) => [frame, frames[0] + i * op.spacing]));
                spaced += remapKeys(cc, clip, track, frames, (frame) => order.get(frame));
            }
            return { op: op.op, spaced };
        }
        case "set_curve": {
            const tracks = selectedTracks(cc, clip, op);
            let changed = 0;
            for (const track of tracks) {
                const kind = kindOf(cc, track);
                if (kind === "object" || kind === "quat") continue;
                for (const { curve } of channelsOf(cc, track)) {
                    for (let i = 0; i < curve.keyFramesCount; i++) {
                        if (!pick(op.frames, timeToFrame(clip, curve.getKeyframeTime(i)))) continue;
                        const keyframe = curve.getKeyframeValue(i);
                        if (op.interp !== undefined) {
                            if (INTERP[op.interp] === undefined) throw fail("invalid_params", "interp must be linear, constant or cubic");
                            keyframe.interpolationMode = INTERP[op.interp];
                        }
                        if (op.easing !== undefined) keyframe.easingMethod = easingValue(cc, op.easing);
                        if (op.leftTangent !== undefined) keyframe.leftTangent = op.leftTangent;
                        if (op.rightTangent !== undefined) keyframe.rightTangent = op.rightTangent;
                        changed++;
                    }
                }
            }
            return { op: op.op, changed };
        }
        case "add_event": {
            if (typeof op.frame !== "number" || !op.func) throw fail("invalid_params", "add_event: frame and func are required");
            const events = readEvents(clip);
            events.push({ time: frameToTime(clip, op.frame), func: op.func, params: op.params || [] });
            writeEvents(clip, events);
            return { op: op.op, frame: op.frame, func: op.func };
        }
        case "remove_events": {
            const before = readEvents(clip);
            const kept = before.filter((event) => !(pick(op.frames, event.frame) && (!op.func || event.func === op.func)));
            writeEvents(clip, kept);
            return { op: op.op, removed: before.length - kept.length };
        }
        case "update_event": {
            if (typeof op.frame !== "number") throw fail("invalid_params", "update_event: frame is required");
            const events = readEvents(clip);
            const matches = events.filter((event) => Math.abs(event.frame - op.frame) < 1e-3 && (!op.func || event.func === op.func));
            if (!matches.length) throw fail("not_found", `no event at frame ${op.frame}${op.func ? ` calling ${op.func}` : ""}`);
            if (matches.length > 1) throw fail("conflict", `${matches.length} events at frame ${op.frame}; pass func to pick one`);
            const event = matches[0];
            if (op.newFrame !== undefined) event.time = frameToTime(clip, op.newFrame);
            if (op.newFunc !== undefined) event.func = op.newFunc;
            if (op.params !== undefined) event.params = op.params;
            writeEvents(clip, events);
            return { op: op.op };
        }
        case "move_events":
        case "copy_events": {
            const events = readEvents(clip);
            const chosen = events.filter((event) => pick(op.frames, event.frame));
            if (op.op === "move_events") {
                if (typeof op.offset !== "number") throw fail("invalid_params", "move_events: offset (frames) is required");
                for (const event of chosen) {
                    if (event.frame + op.offset < 0) throw fail("invalid_params", "events would move before frame 0");
                    event.time = frameToTime(clip, event.frame + op.offset);
                }
                writeEvents(clip, events);
            } else {
                if (typeof op.to !== "number") throw fail("invalid_params", "copy_events: to (first frame of the copy) is required");
                const first = Math.min(...chosen.map((event) => event.frame));
                const copies = chosen.map((event) => ({ time: frameToTime(clip, event.frame - first + op.to), func: event.func, params: JSON.parse(JSON.stringify(event.params)) }));
                writeEvents(clip, events.concat(copies));
            }
            return { op: op.op, events: chosen.length };
        }
        case "rename_node": {
            if (typeof op.from !== "string" || typeof op.to !== "string") throw fail("invalid_params", "rename_node: from and to (node paths relative to the animation root) are required");
            const from = op.from.replace(/^\/+|\/+$/g, "");
            const to = op.to.replace(/^\/+|\/+$/g, "");
            let renamed = 0;
            for (const track of clip.tracks) {
                const target = describeTrack(cc, track);
                if (target.node !== from && !target.node.startsWith(from + "/")) continue;
                const node = to + target.node.slice(from.length);
                let trackPath = new cc.animation.TrackPath();
                if (node) trackPath = trackPath.toHierarchy(node.replace(/^\/+/, ""));
                if (target.component) trackPath = trackPath.toComponent(target.component);
                for (const segment of target.property.split(".")) trackPath = /^\d+$/.test(segment) ? trackPath.toElement(Number(segment)) : trackPath.toProperty(segment);
                track.path = trackPath;
                renamed++;
            }
            if (!renamed) throw fail("not_found", `no track animates ${from || "(root)"}`);
            return { op: op.op, renamed };
        }
        case "remove_node": {
            const node = String(op.node || "").replace(/^\/+|\/+$/g, "");
            if (!node) throw fail("invalid_params", "remove_node: node (path relative to the animation root) is required; to drop every track use remove_track per track");
            const doomed = [];
            let index = 0;
            for (const track of clip.tracks) {
                const target = describeTrack(cc, track);
                if (target.node === node || target.node.startsWith(node + "/")) doomed.push(index);
                index++;
            }
            if (!doomed.length) throw fail("not_found", `no track animates ${node}`);
            for (const i of doomed.reverse()) clip.removeTrack(i);
            return { op: op.op, removedTracks: doomed.length };
        }
        case "apply_preset": {
            const expanded = expandPreset(op.preset, op, { sample: clip.sample });
            if (expanded.clip) applyOp(ctx, clip, Object.assign({ op: "set_clip" }, expanded.clip), notes);
            for (const inner of expanded.ops) applyOp(ctx, clip, inner, notes);
            if (expanded.note) notes.push(expanded.note);
            return { op: op.op, preset: op.preset, expandedOps: expanded.ops.length };
        }
        default:
            throw fail("invalid_params", `unknown clip op ${op.op}`);
    }
}

/** 依次执行操作；片段时长不够放下最后一个关键帧或事件时自动延长（和动画编辑器一样）。 */
function applyOps(ctx, clip, ops) {
    const notes = [];
    const applied = [];
    ops.forEach((op, i) => {
        try {
            applied.push(applyOp(ctx, clip, op, notes));
        } catch (error) {
            if (error instanceof HeadlessError) {
                error.message = `ops[${i}] ${op.op}: ${error.message}`;
                error.details = Object.assign({ applied }, error.details || {});
            }
            throw error;
        }
    });
    const last = lastKeyTime(ctx.cc, clip);
    if (last > clip.duration + 1e-6) {
        notes.push(`duration extended from frame ${timeToFrame(clip, clip.duration)} to ${timeToFrame(clip, last)} to cover the last key or event`);
        clip.duration = last;
    }
    return { applied, notes };
}

/** 写出前的自检：读回来内容一致，再存一次不变。 */
function verifyText(ctx, clip, text, label) {
    const reopened = parseClip(ctx, text, label);
    const before = JSON.stringify(summary(ctx.cc, clip));
    const after = JSON.stringify(summary(ctx.cc, reopened));
    if (before !== after) throw fail("exec_failed", `${label}: the saved clip would not load back the same; nothing was written`);
    if (serializeClip(ctx, reopened, text) !== text) throw fail("exec_failed", `${label}: the saved clip would not be stable (saving it again changes it); nothing was written`);
}

function writeAtomic(file, text) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
}

/** 片段工具，挂在无头宿主上。 */
function createClipTools(ctx) {
    const { cc } = ctx;
    return {
        clipInfo({ target, keys = true }) {
            const { entry, clip } = loadClip(ctx, target, { readOnly: true });
            return Object.assign({ url: entry.url, uuid: entry.uuid }, summary(cc, clip, { keys }));
        },
        clipEdit({ target, ops, dryRun = false }) {
            const { entry, text, clip } = loadClip(ctx, target);
            const { applied, notes } = applyOps(ctx, clip, ops || []);
            const out = serializeClip(ctx, clip, text);
            verifyText(ctx, clip, out, entry.url);
            const changed = out !== text;
            const result = { url: entry.url, uuid: entry.uuid, applied, changed, clip: summary(cc, clip, { keys: false }) };
            if (notes.length) result.notes = notes;
            if (dryRun || !changed) {
                result.saved = false;
                if (dryRun) result.dryRun = true;
                return result;
            }
            if (fs.readFileSync(entry.file, "utf8") !== text) throw fail("conflict", `${entry.url} changed on disk while it was being edited; nothing was written`);
            writeAtomic(entry.file, out);
            result.saved = true;
            return result;
        },
        /** 新片段的文本（不落盘；由调用方经 asset-db 创建或直接写文件）。name 是资源名（文件名）。 */
        clipBuild({ name, sample = 60, speed = 1, wrapMode, duration, ops }) {
            const clip = new cc.AnimationClip();
            clip.name = name;
            clip.sample = sample;
            clip.speed = speed;
            if (wrapMode !== undefined) clip.wrapMode = wrapModeValue(cc, wrapMode);
            clip.duration = duration !== undefined ? duration / sample : 1;
            const { applied, notes } = applyOps(ctx, clip, ops || []);
            const text = serializeClip(ctx, clip, "");
            verifyText(ctx, clip, text, name);
            const result = { text, applied, clip: summary(cc, clip, { keys: false }) };
            if (notes.length) result.notes = notes;
            return result;
        },
        /** 一帧上各轨道的值（按曲线求值，和运行时一致；不考虑 wrapMode）。 */
        clipValueAt({ target, frame, node, component, property }) {
            const { entry, clip } = loadClip(ctx, target, { readOnly: true });
            const time = frameToTime(clip, frame);
            const filter = property ? normalizeTarget({ node, component, property, op: "value_at" }) : null;
            const values = [];
            for (const track of clip.tracks) {
                const t = describeTrack(cc, track);
                if (filter && !sameTarget(t, filter)) continue;
                if (!filter && node !== undefined && t.node !== String(node).replace(/^\/+|\/+$/g, "")) continue;
                const kind = kindOf(cc, track);
                let value;
                if (kind === "object") value = describeObjectValue(channelsOf(cc, track)[0].curve.evaluate(time));
                else if (kind === "quat") {
                    const q = channelsOf(cc, track)[0].curve.evaluate(time);
                    value = q && { x: q.x, y: q.y, z: q.z, w: q.w };
                } else if (kind === "real") {
                    const curve = channelsOf(cc, track)[0].curve;
                    value = curve.keyFramesCount ? curve.evaluate(time) : undefined;
                } else {
                    value = {};
                    for (const { name, curve } of channelsOf(cc, track)) if (curve.keyFramesCount) value[name] = curve.evaluate(time);
                }
                values.push(Object.assign(t, { value }));
            }
            if (filter && !values.length) throw fail("not_found", `no track for ${targetLabel(filter)}`);
            return { url: entry.url, frame, time, values };
        },
    };
}

module.exports = { createClipTools, WRAP_NAMES };
