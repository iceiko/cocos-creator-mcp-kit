/* 测试用的假 Creator：在内存里模拟场景编辑、asset-db 和两个项目扩展的消息。
 * 行为照 Creator 3.8.8 的实测结果写（见 README 的“Creator 行为备忘”），包括那些容易踩的地方：
 * set-property 对不存在的路径也返回 true、create-component 遇到未知类什么都不做、
 * dirty 只在 snapshot 之后才变、带未保存缓存或 dirty 时打开/重载会卡在对话框上。 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const LAYERS = [
    { name: "DEFAULT", value: 1073741824 },
    { name: "UI_2D", value: 33554432 },
];
const OVERFLOW = [
    { name: "NONE", value: 0 },
    { name: "CLAMP", value: 1 },
    { name: "SHRINK", value: 2 },
];

const vec3 = (x, y, z) => ({ type: "cc.Vec3", extends: ["cc.ValueType"], value: { x, y, z } });
const str = (value) => ({ type: "String", value });
const num = (value) => ({ type: "Number", value });
const bool = (value) => ({ type: "Boolean", value });
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/** 已知组件类：属性模板和依赖的组件。 */
const COMPONENT_CLASSES = {
    "cc.UITransform": { props: () => ({ contentSize: { type: "cc.Size", extends: ["cc.ValueType"], value: { width: 100, height: 100 } } }) },
    "cc.Canvas": { requires: ["cc.UITransform"], props: () => ({ alignCanvasWithScreen: bool(true) }) },
    "cc.Label": {
        requires: ["cc.UITransform"],
        props: () => ({
            string: str("label"),
            fontSize: num(40),
            color: { type: "cc.Color", extends: ["cc.ValueType"], value: { r: 255, g: 255, b: 255, a: 255 } },
            overflow: { type: "Enum", value: 0, enumList: OVERFLOW },
            font: { type: "cc.Font", extends: ["cc.Asset"], value: { uuid: "" } },
            frozen: num(1),
            _hidden: num(7),
            useSystemFont: bool(true),
            fontFamily: str("Arial"),
            isBold: bool(false),
            enableOutline: bool(false),
            outlineColor: { type: "cc.Color", extends: ["cc.ValueType"], value: { r: 0, g: 0, b: 0, a: 255 } },
            outlineWidth: num(2),
        }),
    },
    "cc.Sprite": {
        requires: ["cc.UITransform"],
        props: () => ({ spriteFrame: { type: "cc.SpriteFrame", extends: ["cc.Asset"], value: { uuid: "" } }, target: { type: "cc.Node", value: { uuid: "" } } }),
    },
    "cc.Animation": {
        props: () => ({
            clips: { type: "cc.AnimationClip", extends: ["cc.Asset"], isArray: true, value: [] },
            defaultClip: { type: "cc.AnimationClip", extends: ["cc.Asset"], value: { uuid: "" } },
        }),
    },
    // 皮肤和动画的下拉框按测试用的骨骼数据固定（实测：缓存模式 UNSET 是 -1；defaultSkin、defaultAnimation 在 dump 里不可见）
    "sp.Skeleton": {
        props: () => ({
            skeletonData: { type: "sp.SkeletonData", extends: ["cc.Asset"], value: { uuid: "" } },
            defaultSkin: Object.assign(str("default"), { visible: false }),
            defaultAnimation: Object.assign(str(""), { visible: false }),
            _defaultSkinIndex: { type: "Enum", value: 0, enumList: [{ name: "default", value: 0 }, { name: "red", value: 1 }] },
            _animationIndex: { type: "Enum", value: 0, enumList: [{ name: "<None>", value: 0 }, { name: "idle", value: 1 }, { name: "run", value: 2 }] },
            loop: bool(true),
            timeScale: num(1),
            premultipliedAlpha: bool(true),
            useTint: bool(false),
            enableBatch: bool(false),
            defaultCacheMode: { type: "Enum", value: -1, enumList: [{ name: "UNSET", value: -1 }, { name: "REALTIME", value: 0 }, { name: "SHARED_CACHE", value: 1 }, { name: "PRIVATE_CACHE", value: 2 }] },
            sockets: { type: "sp.Skeleton.SpineSocket", isArray: true, value: [], elementTypeData: { type: "sp.Skeleton.SpineSocket", value: { path: str(""), target: { type: "cc.Node", extends: ["cc.Object"], value: { uuid: "" } } } } },
        }),
    },
    "cc.Widget": {
        requires: ["cc.UITransform"],
        props: () => ({
            isAlignTop: bool(false),
            isAlignBottom: bool(false),
            isAlignLeft: bool(false),
            isAlignRight: bool(false),
            isAlignHorizontalCenter: bool(false),
            isAlignVerticalCenter: bool(false),
            top: num(0),
            bottom: num(0),
            left: num(0),
            right: num(0),
            horizontalCenter: num(0),
            verticalCenter: num(0),
            alignMode: { type: "Enum", value: 1, enumList: [{ name: "ONCE", value: 0 }, { name: "ON_WINDOW_RESIZE", value: 1 }, { name: "ALWAYS", value: 2 }] },
        }),
    },
    LabComponent: { props: () => ({ speed: num(1), tags: { type: "String", isArray: true, elementTypeData: { type: "String", value: "" }, value: [] } }) },
    "cc.Button": {
        requires: ["cc.UITransform"],
        props: () => ({ clickEvents: { type: "cc.ClickEvent", extends: [], isArray: true, elementTypeData: { type: "cc.ClickEvent", extends: [], value: clickEventFields() }, value: [] } }),
    },
};

/** cc.ClickEvent 的字段 dump（对象类属性：值是一组字段 dump）。 */
function clickEventFields() {
    return { target: { type: "cc.Node", extends: ["cc.Object"], value: { uuid: "" } }, component: str(""), _componentId: str(""), handler: str(""), customEventData: str("") };
}

function createFakeSceneEditor(projectDir) {
    let seq = 0;
    const id = (prefix) => `${prefix}-${++seq}`;
    /** url → 资源信息 */
    const assets = new Map();
    /** 场景/Prefab uuid → 已保存的节点树 */
    const saved = new Map();
    /** uuid → 未保存缓存的生成时间 */
    const caches = new Map();
    const calls = [];
    const state = { mode: "general", uuid: "", roots: [], dirty: false, pending: false, justSaved: false };
    const extensions = { resourceBuild: null, ui: null };
    let hung = null;

    function addAsset(url, type, extra = {}) {
        const info = Object.assign({ url, uuid: extra.uuid || id("asset"), type, importer: extra.importer || type, file: path.join(projectDir, url.slice("db://".length)), extends: [] }, extra);
        assets.set(url, info);
        return info;
    }
    const assetByRef = (ref) => assets.get(ref) || [...assets.values()].find((info) => info.uuid === ref) || null;

    function makeNode(name, { layer = LAYERS[0].value, prefabAsset } = {}) {
        return { uuid: id("node"), name, active: true, layer, position: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, comps: [], children: [], prefabAsset };
    }
    function addComponent(node, type) {
        const definition = COMPONENT_CLASSES[type];
        if (!definition) return false;
        for (const need of definition.requires || []) if (!node.comps.some((comp) => comp.type === need)) addComponent(node, need);
        node.comps.push({ uuid: id("comp"), type, enabled: true, props: definition.props() });
        return true;
    }

    function find(uuid, list = state.roots, parent = null) {
        for (const node of list) {
            if (node.uuid === uuid) return { node, parent, siblings: list };
            const hit = find(uuid, node.children, node);
            if (hit) return hit;
        }
        return null;
    }
    const containerUuid = () => (state.mode === "prefab" ? "prefab-holder" : state.uuid);
    const childrenOf = (uuid) => (uuid === containerUuid() ? state.roots : (find(uuid) || { node: { children: null } }).node.children);

    const treeNode = (node) => {
        const out = { uuid: node.uuid, name: node.name, active: node.active, components: node.comps.map((comp) => ({ type: comp.type, value: comp.uuid })), children: node.children.map(treeNode) };
        if (node.prefabAsset) out.prefab = { assetUuid: node.prefabAsset };
        return out;
    };
    function queryTree() {
        if (state.mode === "prefab") {
            const root = treeNode(state.roots[0]);
            root.prefab = { assetUuid: state.uuid };
            return { uuid: "prefab-scene", name: `${state.roots[0].name}-scene`, children: [{ uuid: "prefab-holder", name: "should_hide_in_hierarchy", components: [], children: [root] }] };
        }
        return { uuid: state.uuid, name: "scene", children: state.roots.map(treeNode) };
    }
    function queryNode(uuid) {
        const hit = find(uuid);
        if (!hit) return null;
        const { node, parent } = hit;
        return {
            name: str(node.name),
            active: bool(node.active),
            position: vec3(node.position.x, node.position.y, node.position.z),
            rotation: vec3(0, 0, 0),
            scale: vec3(node.scale.x, node.scale.y, node.scale.z),
            layer: { type: "Enum", value: node.layer, enumList: LAYERS },
            parent: { value: { uuid: parent ? parent.uuid : containerUuid() } },
            __comps__: node.comps.map((comp) => ({ type: comp.type, cid: comp.type, value: Object.assign({ uuid: { value: comp.uuid }, enabled: bool(comp.enabled) }, clone(comp.props)) })),
            __prefab__: prefabInfo(uuid),
        };
    }
    /** 实测：实例里的每个节点都有 __prefab__，uuid 是 Prefab 资源，rootUuid 是最近的实例根；prefabStateInfo 的可应用/可还原/可解除只在实例根上为 true；
     * 嵌套实例不可单独应用和解除（这一条没有实测）。 */
    function prefabInfo(uuid) {
        let nested = false;
        for (let hit = find(uuid); hit; hit = hit.parent ? find(hit.parent.uuid) : null) {
            if (hit.node.prefabAsset) {
                for (let up = hit.parent ? find(hit.parent.uuid) : null; up; up = up.parent ? find(up.parent.uuid) : null) {
                    if (up.node.prefabAsset) nested = true;
                }
                const isRoot = hit.node.uuid === uuid;
                const flags = { isApplicable: isRoot && !nested, isRevertable: isRoot, isUnwrappable: isRoot && !nested, isNested: nested, assetUuid: hit.node.prefabAsset };
                return { uuid: hit.node.prefabAsset, rootUuid: hit.node.uuid, prefabStateInfo: flags };
            }
        }
        return undefined;
    }
    function setProperty({ uuid, path: propPath, dump }) {
        const hit = find(uuid);
        if (!hit) return true;
        const segments = propPath.split(".");
        if (segments[0] === "__comps__") {
            const comp = hit.node.comps[Number(segments[1])];
            if (!comp) return true;
            if (segments[2] === "enabled") comp.enabled = dump.value;
            else if (segments[2] === "frozen") return true; // 模拟“返回 true 但没生效”
            else if (comp.props[segments[2]] && comp.props[segments[2]].type === "cc.ClickEvent") {
                // 对象数组：元素是一组字段 dump，没给的字段取默认值
                comp.props[segments[2]].value = dump.value.map((item) => {
                    const fields = clickEventFields();
                    for (const [key, field] of Object.entries(item.value)) fields[key].value = clone(field.value);
                    return { type: "cc.ClickEvent", extends: [], value: fields };
                });
            } else if (comp.props[segments[2]]) {
                comp.props[segments[2]].value = clone(dump.value);
                // 实测：设下拉框时引擎同步写名字，选 <None> 时写进去的就是 "<None>"
                if (comp.type === "sp.Skeleton" && segments[2] === "_animationIndex") comp.props.defaultAnimation.value = comp.props._animationIndex.enumList.find((item) => item.value === dump.value).name;
                if (comp.type === "sp.Skeleton" && segments[2] === "_defaultSkinIndex") comp.props.defaultSkin.value = comp.props._defaultSkinIndex.enumList.find((item) => item.value === dump.value).name;
            }
        } else if (segments[0] in hit.node && segments.length === 1) {
            hit.node[segments[0]] = clone(dump.value);
        }
        state.pending = true;
        return true;
    }

    /** 模拟卡在模态对话框上：请求永不返回，并记下原因供断言。 */
    const hang = (reason) => {
        hung = reason;
        return new Promise(() => {});
    };
    function loadCurrent(uuid) {
        const info = assetByRef(uuid);
        if (info.type === "cc.Prefab" && state.mode !== "prefab") state.previousScene = state.uuid;
        state.uuid = uuid;
        state.mode = info.type === "cc.Prefab" ? "prefab" : "general";
        state.roots = clone(saved.get(uuid));
        state.dirty = false;
        state.pending = false;
    }

    const scene = {
        "editor-preview-set-play": (play) => { preview.playing = play; },
        "query-scene-mode": () => state.mode,
        "query-current-scene": () => state.uuid,
        "query-is-ready": () => true,
        "query-dirty": () => state.dirty,
        "multi-scene-query": () => [{ name: "tab", uuid: state.uuid, dirty: state.dirty, url: (assetByRef(state.uuid) || {}).url }],
        "query-node-tree": () => queryTree(),
        "query-node": (uuid) => queryNode(uuid),
        "set-property": (options) => setProperty(options),
        "create-node": ({ parent, name, assetUuid, type, unlinkPrefab }) => {
            const list = childrenOf(parent);
            assert.ok(list, `create-node: unknown parent ${parent}`);
            let node;
            if (assetUuid) {
                node = clone(saved.get(assetUuid)[0]);
                const renew = (item) => {
                    item.uuid = id("node");
                    item.comps.forEach((comp) => { comp.uuid = id("comp"); });
                    item.children.forEach(renew);
                };
                renew(node);
                // 3.8.8 实测：不带 type: "cc.Prefab" 时只复制节点，不保留 Prefab 关联
                node.prefabAsset = type === "cc.Prefab" && !unlinkPrefab ? assetUuid : undefined;
                if (name) node.name = name;
            } else {
                node = makeNode(name || "New Node");
                // Creator 3.8.8 attaches a UITransform to a new child of Canvas.
                if (find(parent)?.node.comps.some((comp) => comp.type === "cc.Canvas")) addComponent(node, "cc.UITransform");
            }
            list.push(node);
            state.pending = true;
            return node.uuid;
        },
        "create-component": ({ uuid, component }) => {
            const hit = find(uuid);
            if (hit && addComponent(hit.node, component)) state.pending = true;
        },
        "remove-component": ({ uuid }) => {
            const visit = (list) => list.forEach((node) => {
                const index = node.comps.findIndex((comp) => comp.uuid === uuid);
                if (index >= 0) {
                    const type = node.comps[index].type;
                    const needed = node.comps.some((comp) => (COMPONENT_CLASSES[comp.type].requires || []).includes(type));
                    if (!needed) {
                        node.comps.splice(index, 1);
                        state.pending = true;
                    }
                }
                visit(node.children);
            });
            visit(state.roots);
        },
        "duplicate-node": (uuid) => {
            const hit = find(uuid);
            if (!hit) return [];
            const copy = clone(hit.node);
            const renew = (item) => {
                item.uuid = id("node");
                item.comps.forEach((comp) => { comp.uuid = id("comp"); });
                item.children.forEach(renew);
            };
            renew(copy);
            copy.name = `${hit.node.name}-001`;
            hit.siblings.push(copy);
            state.pending = true;
            return [copy.uuid];
        },
        "create-prefab": (uuid, url) => {
            assert.ok(!assets.has(url), "create-prefab over an existing asset would open a dialog");
            const hit = find(uuid);
            const info = addAsset(url, "cc.Prefab", { importer: "prefab" });
            const name = url.split("/").pop().replace(/\.prefab$/, "");
            saved.set(info.uuid, [Object.assign(clone(hit.node), { name })]);
            // Creator 用新节点替换原节点：UUID 变了，名字变成文件名
            const instance = Object.assign(clone(hit.node), { uuid: id("node"), name, prefabAsset: info.uuid });
            hit.siblings.splice(hit.siblings.indexOf(hit.node), 1, instance);
            state.pending = true;
            return info.uuid;
        },
        "remove-node": ({ uuid }) => {
            const hit = find(uuid);
            if (!hit) return;
            hit.siblings.splice(hit.siblings.indexOf(hit.node), 1);
            state.pending = true;
        },
        "set-parent": ({ parent, uuids }) => {
            const target = childrenOf(parent);
            for (const uuid of uuids) {
                const hit = find(uuid);
                hit.siblings.splice(hit.siblings.indexOf(hit.node), 1);
                target.push(hit.node);
            }
            state.pending = true;
            return uuids;
        },
        "move-array-element": ({ uuid, path: field, target, offset }) => {
            assert.equal(field, "children");
            const list = childrenOf(uuid);
            const [node] = list.splice(target, 1);
            list.splice(target + offset, 0, node);
            state.pending = true;
        },
        snapshot: () => {
            if (state.pending) {
                state.pending = false;
                state.dirty = true;
                if (state.uuid) caches.set(state.uuid, Date.now());
            }
        },
        "save-scene": () => {
            saved.set(state.uuid, clone(state.roots));
            state.dirty = false;
            state.pending = false;
            state.justSaved = true;
            caches.delete(state.uuid);
            return (assetByRef(state.uuid) || {}).url;
        },
        "open-scene": (uuid) => {
            if (state.dirty) return hang("open-scene while dirty");
            if (caches.has(uuid)) return hang("open-scene with cached data");
            loadCurrent(uuid);
        },
        "query-latest-cache": (uuid) => (caches.has(uuid) ? { url: (assetByRef(uuid) || {}).url, time: caches.get(uuid), data: "[]" } : undefined),
        "clear-scene-cache": (uuid) => {
            caches.delete(uuid);
        },
        // 以下是领域工具用到的消息：只做最小的状态变化，参数形态和返回值按 Creator 3.8.8 实测
        // 实测：场景模式下返回 false 不做事；Prefab 编辑模式下回到之前的场景
        "close-scene": () => {
            if (state.dirty) return hang("close-scene while dirty");
            if (state.mode !== "prefab") return false;
            loadCurrent(state.previousScene);
            return true;
        },
        "soft-reload": () => undefined,
        "snapshot-abort": () => {
            state.pending = false;
        },
        // 场景视图（实测）：不认识的 gizmo 名静默忽略；align-with-view 把选中节点移到视图相机处并登记改动
        "query-gizmo-tool-name": () => view.tool,
        "change-gizmo-tool": (name) => {
            if (["position", "rotation", "scale", "rect"].includes(name)) view.tool = name;
        },
        "query-gizmo-pivot": () => view.pivot,
        "change-gizmo-pivot": (name) => {
            if (["pivot", "center"].includes(name)) view.pivot = name;
        },
        "query-gizmo-coordinate": () => view.coordinate,
        "change-gizmo-coordinate": (name) => {
            if (["local", "global"].includes(name)) view.coordinate = name;
        },
        "query-gizmo-view-mode": () => "select",
        "query-is2D": () => view.is2D,
        "change-is2D": (value) => {
            view.is2D = Boolean(value);
        },
        "query-is-grid-visible": () => view.grid,
        "set-grid-visible": (value) => {
            view.grid = Boolean(value);
        },
        "query-is-icon-gizmo-3d": () => view.icon3d,
        "set-icon-gizmo-3d": (value) => {
            view.icon3d = Boolean(value);
        },
        "query-icon-gizmo-size": () => view.iconSize,
        "set-icon-gizmo-size": (value) => {
            view.iconSize = Number(value);
        },
        "focus-camera": (uuids) => {
            assert.ok(Array.isArray(uuids), "focus-camera takes an array of node uuids");
            view.focused = uuids.slice();
        },
        "align-with-view": () => {
            for (const uuid of selection.node) find(uuid).node.position = Object.assign({}, view.camera);
            state.pending = true;
        },
        "align-view-with-node": () => {
            view.alignedTo = selection.node.slice();
        },
        // 动画编辑模式（实测）：进入后要动画面板开着、选中的正是动画根，否则 Creator 马上自己退出（这里在进入时就判定）；
        // 节点没有 Animation 组件时返回 false；不指定片段时编辑默认片段；预览状态 0 停止、1 播放、2 暂停
        "record-animation": (uuid, enter, clipUuid) => {
            if (!enter) {
                Object.assign(animation, { root: "", clip: "", state: 0 });
                return true;
            }
            const hit = find(uuid);
            const comp = hit && hit.node.comps.find((item) => item.type === "cc.Animation");
            if (!comp) return false;
            if (!animation.panelOpen || selection.node.length !== 1 || selection.node[0] !== uuid) return true;
            Object.assign(animation, { root: uuid, clip: clipUuid || comp.props.defaultClip.value.uuid, state: 0, time: 0 });
            return true;
        },
        "query-current-animation-info": () => ({ rootid: animation.root, clipid: animation.clip }),
        "query-animation-state": () => animation.state,
        "change-clip-state": (op, clipUuid) => {
            if (!animation.root || clipUuid !== animation.clip) return false;
            animation.state = { play: 1, resume: 1, pause: 2, stop: 0 }[op];
            return true;
        },
        "save-clip": () => {
            if (!animation.root) return false;
            animation.saves = (animation.saves || 0) + 1;
            return true;
        },
        "set-edit-time": (time) => {
            if (!animation.root) return false;
            animation.time = time;
            return true;
        },
        "query-animation-clips-info": (uuid) => {
            const comp = find(uuid).node.comps.find((item) => item.type === "cc.Animation");
            if (!comp) return { clipsMenu: [], defaultClip: "" };
            return { clipsMenu: comp.props.clips.value.map((item) => ({ name: path.posix.basename(assetByRef(item.uuid).url, ".anim"), uuid: item.uuid })), defaultClip: comp.props.defaultClip.value.uuid };
        },
        "query-animation-properties": (uuid) => {
            const props = [
                { key: "position", name: "position", comp: "", type: { value: "cc.Vec3" } },
                { key: "scale", name: "scale", comp: "", type: { value: "cc.Vec3" } },
            ];
            for (const comp of find(uuid).node.comps) {
                for (const [name, dump] of Object.entries(comp.props)) if (!name.startsWith("_")) props.push({ key: `${comp.type}.${name}`, name, comp: comp.type, type: { value: dump.type } });
            }
            return props;
        },
        // 实测：set-property、reset-*、execute-component-method 自己不登记改动，snapshot 后场景也不变脏；包在 begin/end-recording 之间才会
        "begin-recording": (uuids) => {
            assert.ok(Array.isArray(uuids), "begin-recording takes an array of node uuids");
            recording = { id: id("rec"), touched: false };
            return recording.id;
        },
        "end-recording": (recordingId) => {
            assert.ok(recording && recording.id === recordingId, "end-recording takes the id from begin-recording");
            if (recording.touched) state.pending = true;
            recording = null;
            return true;
        },
        "cancel-recording": (recordingId) => {
            assert.ok(recording && recording.id === recordingId, "cancel-recording takes the id from begin-recording");
            recording = null;
            return true;
        },
        "query-components": () => [
            { name: "cc.Label", cid: "cc.Label", path: "2D/Label", assetUuid: "" },
            { name: "cc.Sprite", cid: "cc.Sprite", path: "2D/Sprite", assetUuid: "" },
            { name: "HeroCard", cid: "a1b2c", path: "", assetUuid: "script-hero" },
        ],
        "query-classes": (options) => {
            const names = ["cc.Component", "cc.Label", "cc.Sprite", "cc.Asset", "cc.Prefab"];
            if (options && options.extends === "cc.Component") return names.filter((name) => name !== "cc.Asset" && name !== "cc.Prefab" && (!options.excludeSelf || name !== "cc.Component")).map((name) => ({ name }));
            return names.map((name) => ({ name }));
        },
        "query-nodes-by-asset-uuid": (uuid) => {
            const out = [];
            const visit = (list) => list.forEach((node) => {
                if (node.prefabAsset === uuid) out.push(node.uuid);
                visit(node.children);
            });
            visit(state.roots);
            return out;
        },
        "query-scene-bounds": () => ({ x: -540, y: -960, width: 1080, height: 1920 }),
        // 实测：写回 Prefab 成功也返回 false，场景变脏
        "apply-prefab": (uuid) => {
            assert.ok(find(uuid) && find(uuid).node.prefabAsset, "apply-prefab takes the instance root uuid");
            state.pending = true;
            return false;
        },
        "restore-prefab": (uuid, assetUuid) => {
            assert.ok(find(uuid) && find(uuid).node.prefabAsset === assetUuid, "restore-prefab takes (rootUuid, prefab asset uuid)");
            state.pending = true;
            return true;
        },
        "unlink-prefab": (uuid, removeNested) => {
            const hit = find(uuid);
            hit.node.prefabAsset = undefined;
            if (removeNested) {
                const visit = (node) => node.children.forEach((child) => { child.prefabAsset = undefined; visit(child); });
                visit(hit.node);
            }
            state.pending = true;
        },
        "reset-node": ({ uuid }) => {
            for (const one of [].concat(uuid)) {
                const hit = find(one);
                hit.node.position = { x: 0, y: 0, z: 0 };
                hit.node.scale = { x: 1, y: 1, z: 1 };
            }
            touch();
            return true;
        },
        "reset-component": ({ uuid }) => {
            const visit = (list) => list.forEach((node) => {
                for (const comp of node.comps) if (comp.uuid === uuid) comp.props = COMPONENT_CLASSES[comp.type].props();
                visit(node.children);
            });
            visit(state.roots);
            touch();
        },
        "reset-property": ({ uuid, path: propPath }) => {
            const hit = find(uuid);
            const segments = propPath.split(".");
            if (segments[0] === "__comps__") {
                const comp = hit.node.comps[Number(segments[1])];
                comp.props[segments[2]] = COMPONENT_CLASSES[comp.type].props()[segments[2]];
            } else if (propPath === "position") {
                hit.node.position = { x: 0, y: 0, z: 0 };
            }
            touch();
            return true;
        },
        "copy-node": (uuids) => {
            clipboard = { nodes: uuids.map((uuid) => clone(find(uuid).node)), cut: false };
            return uuids;
        },
        // 实测：cut-node 只做标记，之后的 paste-node 不移动原节点；工具改用 set-parent，不应再调它
        "cut-node": () => {
            throw new Error("cut-node does not move nodes in Creator 3.8.8; use set-parent");
        },
        "paste-node": ({ target, uuids, pasteAsChild }) => {
            assert.equal(pasteAsChild, true);
            const list = childrenOf(target);
            assert.deepEqual(uuids, clipboard.nodes.map((node) => node.uuid), "paste-node takes the copied uuids");
            const created = clipboard.nodes.map((node) => {
                const copy = clone(node);
                const renew = (item) => {
                    item.uuid = id("node");
                    item.comps.forEach((comp) => { comp.uuid = id("comp"); });
                    item.children.forEach(renew);
                };
                renew(copy);
                list.push(copy);
                return copy.uuid;
            });
            state.pending = true;
            return created;
        },
        "execute-component-method": ({ uuid, name, args }) => {
            touch();
            return { component: uuid, called: name, args };
        },
    };
    let clipboard = null;
    /** 场景视图设置，默认值同 Creator 3.8.8 新工程。camera 是编辑器视图相机的位置。 */
    const view = { tool: "position", pivot: "pivot", coordinate: "local", is2D: false, grid: true, icon3d: false, iconSize: 2, camera: { x: 100, y: 200, z: 300 } };
    /** 进行中的撤销记录；不在记录里的 reset 类改动不会让场景变脏。 */
    let recording = null;
    /** 动画编辑模式：根节点、片段、预览状态、时间光标，以及动画面板是否开着。 */
    const animation = { root: "", clip: "", state: 0, time: 0, panelOpen: false };
    /** 实测：选中的不再只是动画根时，Creator 退出动画编辑模式。 */
    const selectionChanged = () => {
        if (animation.root && (selection.node.length !== 1 || selection.node[0] !== animation.root)) Object.assign(animation, { root: "", clip: "", state: 0 });
    };
    const touch = () => {
        if (recording) recording.touched = true;
    };

    const assetDb = {
        "query-ready": () => true,
        "query-url": (uuid) => (assetByRef(uuid) || {}).url,
        "query-uuid": (url) => (assetByRef(url) || {}).uuid,
        "query-asset-info": (ref) => assetByRef(ref),
        "query-asset-meta": (ref) => ({ ver: "1.0.0", uuid: assetByRef(ref).uuid, userData: clone(assetByRef(ref).userData || {}) }),
        // 实测：改图片导入类型后 Creator 异步重新导入，sprite-frame 才有 spriteFrame 子资源
        "save-asset-meta": (uuid, text) => {
            const info = assetByRef(uuid);
            info.userData = JSON.parse(text).userData;
            if (info.userData.type === "sprite-frame") {
                setTimeout(() => {
                    const frame = addAsset(info.url + "/spriteFrame", "cc.SpriteFrame");
                    info.subAssets = Object.assign({}, info.subAssets, { spriteFrame: { name: "spriteFrame", uuid: frame.uuid, type: "cc.SpriteFrame" } });
                }, 100);
            }
            return true;
        },
        // 实测：目标已存在又不覆盖时 Creator 弹“覆盖 / 重命名 / 取消”模态框，请求一直挂着；这里记下并报错
        "import-asset": (source, target, options = {}) => {
            if (assets.has(target) && !options.overwrite) {
                state.importDialog = target;
                throw new Error(`a modal overwrite dialog is open for ${target}`);
            }
            const walk = (file, url) => {
                if (fs.statSync(file).isDirectory()) {
                    if (!assets.has(url)) addAsset(url, "cc.Asset", { isDirectory: true, importer: "directory" });
                    for (const name of fs.readdirSync(file)) if (!name.endsWith(".meta")) walk(path.join(file, name), `${url}/${name}`);
                } else if (/\.png$/.test(file)) {
                    const texture = addAsset(url + "/texture", "cc.Texture2D");
                    addAsset(url, "cc.ImageAsset", { importer: "image", userData: { type: "texture" }, subAssets: { texture: { name: "texture", uuid: texture.uuid, type: "cc.Texture2D" } } });
                } else {
                    addAsset(url, "cc.Asset", { content: fs.readFileSync(file, "utf8") });
                }
            };
            walk(source, target);
            return assets.get(target);
        },
        "query-asset-dependencies": () => [],
        "query-asset-users": () => [],
        "query-assets": ({ pattern, ccType } = {}) => {
            const prefix = pattern ? pattern.replace(/\*.*$/, "") : "";
            const suffix = pattern && /\*\.(\w+)$/.test(pattern) ? "." + RegExp.$1 : "";
            return [...assets.values()].filter((info) => info.url.startsWith(prefix) && info.url.endsWith(suffix) && (!ccType || info.type === ccType));
        },
        "create-asset": (url, content) => addAsset(url, content === null ? "cc.Asset" : url.endsWith(".json") ? "cc.JsonAsset" : "cc.TextAsset", content === null ? { isDirectory: true, importer: "directory" } : { content }),
        "copy-asset": (from, to) => {
            const source = assetByRef(from);
            const info = addAsset(to, source.type, { content: source.content });
            if (saved.has(source.uuid)) saved.set(info.uuid, clone(saved.get(source.uuid)));
            return info;
        },
        "move-asset": (from, to) => {
            const source = assetByRef(from);
            assets.delete(from);
            source.url = to;
            assets.set(to, source);
            return source;
        },
        "delete-asset": (url) => {
            for (const key of [...assets.keys()]) if (key === url || key.startsWith(url + "/")) assets.delete(key);
        },
        "reimport-asset": () => undefined,
        "refresh-asset": () => undefined,
    };

    /** 参考图（实测）：透明度 0～100，默认 50；加进来的第一张成为当前场景的当前图；不存在的文件也加进来，标 missing；
     * remove-image 不带参数删当前图，删掉当前图后剩下的第一张成为当前图；query-config / query-current 返回的是活对象。 */
    const references = { images: [], sceneUUID: {} };
    const currentImage = () => {
        const entry = references.sceneUUID[state.uuid];
        return (entry && references.images.find((item) => item.path === entry.path)) || null;
    };
    const referenceImage = {
        "query-config": () => Object.assign(references, { scene: state.uuid }),
        "query-current": () => currentImage() || { path: "", x: 0, y: 0, sx: 1, sy: 1, opacity: 50 },
        "add-image": (paths) => {
            assert.ok(Array.isArray(paths), "add-image takes an array of absolute paths");
            for (const file of paths) {
                if (!references.images.some((item) => item.path === file)) references.images.push({ path: file, x: 0, y: 0, sx: 1, sy: 1, opacity: 50, missing: !fs.existsSync(file) });
            }
            references.sceneUUID[state.uuid] = { path: paths[0] };
        },
        "switch-image": (file) => {
            assert.equal(typeof file, "string", "switch-image takes one path");
            references.sceneUUID[state.uuid] = { path: file };
        },
        "set-image-data": (key, value) => {
            const image = currentImage();
            if (image) image[key] = value;
        },
        "remove-image": (paths) => {
            const drop = paths || (currentImage() ? [currentImage().path] : []);
            references.images = references.images.filter((item) => !drop.includes(item.path));
            // 实测：删掉的是某场景的当前图时，剩下的第一张成为当前图，没有剩下的就为空
            const next = references.images.length ? references.images[0].path : "";
            for (const entry of Object.values(references.sceneUUID)) if (drop.includes(entry.path)) entry.path = next;
        },
        refresh: () => undefined,
    };

    /** 按点分路径读写嵌套对象；值为 undefined 时删除（实测 project set-config 传 undefined 会删掉这个键）。 */
    const dotted = {
        get: (root, key) => (key ? key.split(".").reduce((node, part) => (node === undefined || node === null ? undefined : node[part]), root) : root),
        set: (root, key, value) => {
            const parts = key.split(".");
            const last = parts.pop();
            let node = root;
            for (const part of parts) node = node[part] === undefined ? (node[part] = {}) : node[part];
            if (value === undefined) delete node[last];
            else node[last] = clone(value);
        },
    };
    /** 项目设置（实测：不存在的键 query-config 返回 null，set-config 会新建）。 */
    const projectConfig = { project: { general: { designResolution: { width: 1280, height: 720, fitWidth: true, fitHeight: false } }, layer: [] }, engine: { macroConfig: { ENABLE_MULTI_TOUCH: true } } };
    /** 偏好设置分三层：default（各编辑器包的默认值）、global（本机）、local（本工程）。有效值按 local > global > default。 */
    const profile = { default: { preview: { general: { auto_refresh: true, start_scene: "current_scene" }, preview: { showFps: false, current: { platform: "browser" } } } }, global: {}, local: {} };
    const prefLayer = (scope, pkg) => profile[scope][pkg] || (profile[scope][pkg] = {});
    const prefEffective = (pkg, key) => {
        for (const scope of ["local", "global", "default"]) {
            const value = dotted.get(prefLayer(scope, pkg), key);
            if (value !== undefined) return clone(value);
        }
        return undefined;
    };
    const preview = { connected: 0, opened: [], reloads: 0, settingsOpened: [] };
    const builder = { opened: 0 };

    const targets = {
        scene,
        "asset-db": assetDb,
        project: {
            "query-config": (category, key) => {
                const value = dotted.get(projectConfig[category], key);
                return value === undefined ? null : clone(value);
            },
            "set-config": (category, key, value) => {
                dotted.set(projectConfig[category], key, value);
                return true;
            },
            "open-settings": (tab) => preview.settingsOpened.push(["project", tab]),
        },
        preferences: {
            "query-preferences-configs": () => ({ preview: { title: "i18n:preview.title", properties: { "general.auto_refresh": {} } }, scene: { title: "i18n:scene.title", properties: null } }),
            // 实测：带 "default" 时返回的也是合并后的值
            "query-config": (pkg, key, scope) => (scope === "global" || scope === "local" ? clone(dotted.get(prefLayer(scope, pkg), key)) : prefEffective(pkg, key)),
            "set-config": (pkg, key, value, scope = "global") => {
                dotted.set(prefLayer(scope, pkg), key, value);
                return true;
            },
            "open-settings": (tab) => preview.settingsOpened.push(["preferences", tab]),
        },
        preview: {
            "change-platform": (platform) => dotted.set(prefLayer("global", "preview"), "preview.current.platform", platform),
            "query-preview-url": () => "http://192.168.0.2:7456",
            "query-connect-num": () => preview.connected,
            "open-terminal": () => {
                preview.opened.push(prefEffective("preview", "preview.current.platform"));
                preview.connected++;
            },
            "reload-terminal": () => {
                preview.reloads++;
            },
        },
        "reference-image": referenceImage,
    };

    const selection = { node: [], asset: [] };
    const Editor = {
        App: { version: "3.8.8" },
        Project: { path: projectDir },
        Selection: {
            getSelected: (type) => selection[type].slice(),
            select: (type, uuids) => {
                for (const uuid of [].concat(uuids)) if (!selection[type].includes(uuid)) selection[type].push(uuid);
                selectionChanged();
            },
            clear: (type) => {
                selection[type] = [];
                selectionChanged();
            },
        },
        Panel: {
            async open(name) {
                if (name === "animator") animation.panelOpen = true;
            },
        },
        Profile: {
            async getConfig(pkg, key, scope) {
                return scope ? clone(dotted.get(prefLayer(scope, pkg), key)) : prefEffective(pkg, key);
            },
            async setConfig(pkg, key, value, scope = "global") {
                dotted.set(prefLayer(scope, pkg), key, value);
            },
            async removeConfig(pkg, key, scope = "global") {
                dotted.set(prefLayer(scope, pkg), key, undefined);
            },
        },
        Message: {
            send(target, message, ...args) {
                calls.push({ target, message, args, send: true });
            },
            async request(target, message, ...args) {
                if (target === "scene" && message === "execute-scene-script") {
                    const sceneScript = require(path.resolve(__dirname, "../../../extensions/cocos-client-mcp-bridge/dist/scene"));
                    return sceneScript.methods[args[0].method](...args[0].args);
                }
                const handler = targets[target] && targets[target][message];
                if (!handler) throw new Error(`Message does not exist: ${target} - ${message}`);
                calls.push({ target, message, args });
                return handler(...args);
            },
        },
    };

    /** 场景进程里的 cce 全局对象，回滚代码会用到。 */
    const facade = {
        _sceneProxy: {
            get _sceneJustSaved() { return state.justSaved; },
            set _sceneJustSaved(value) { state.justSaved = value; },
        },
        abortSnapshot() { state.pending = false; },
        resetUndo() { state.dirty = false; },
        async querySceneDirty() { return state.dirty; },
    };
    const cce = {
        SceneFacadeManager: {
            _facadeFSM: { currentState: facade },
            async reloadScene() {
                if (state.dirty) return hang("reload while dirty");
                if (caches.has(state.uuid)) return hang("reload with cached data");
                if (state.justSaved) {
                    state.justSaved = false;
                    return true; // Creator 在刚保存后会跳过一次重载
                }
                loadCurrent(state.uuid);
                return true;
            },
        },
    };

    return {
        Editor,
        cce,
        state,
        selection,
        view,
        animation,
        references,
        calls,
        caches,
        saved,
        assets,
        projectConfig,
        profile,
        preview,
        builder,
        extensions,
        get hung() { return hung; },
        makeNode,
        addComponent,
        addScene(url, roots = []) {
            const info = addAsset(url, "cc.SceneAsset", { importer: "scene" });
            saved.set(info.uuid, clone(roots));
            return info;
        },
        addPrefab(url, root) {
            const info = addAsset(url, "cc.Prefab", { importer: "prefab" });
            saved.set(info.uuid, clone([root]));
            return info;
        },
        addAsset,
        open(info) {
            loadCurrent(info.uuid);
        },
        /** 已保存内容里的节点路径列表。 */
        savedPaths(info) {
            const out = [];
            const walk = (list, prefix) => list.forEach((node) => {
                out.push(prefix + node.name);
                walk(node.children, prefix + node.name + "/");
            });
            walk(saved.get(info.uuid), "");
            return out;
        },
        savedNode(info, nodePath) {
            let list = saved.get(info.uuid);
            let node;
            for (const segment of nodePath.split("/")) {
                node = list.find((item) => item.name === segment);
                assert.ok(node, `saved node ${nodePath} not found`);
                list = node.children;
            }
            return node;
        },
    };
}

/** 场景进程里的 cc（够 cocos_spine、cocos_ui 用）：节点树取自假 Creator，sp.Skeleton 带一份固定的骨骼数据；
 * methods 给组件类型挂上方法名（点击事件核对处理函数用）。 */
function fakeSpineCc(fake, { methods = {} } = {}) {
    const runtime = {
        version: "4.2.22",
        animations: [{ name: "idle", duration: 1 }, { name: "run", duration: 0.5 }],
        skins: [{ name: "default" }, { name: "red" }],
        events: [{ name: "hit" }],
        bones: [{ name: "root", parent: null }, { name: "hand", parent: { name: "root" } }],
        slots: [{}, {}],
    };
    const data = { getRuntimeData: () => runtime };
    const view = (node) => ({
        components: node.comps.map((comp) => Object.assign(
            {
                uuid: comp.uuid,
                skeletonData: comp.type === "sp.Skeleton" && comp.props.skeletonData.value.uuid ? data : null,
                querySockets: () => ["root", "root/hand"],
            },
            Object.fromEntries((methods[comp.type] || []).map((name) => [name, () => {}])),
        )),
        children: node.children.map(view),
    });
    return {
        director: { getScene: () => ({ components: [], children: fake.state.roots.map(view) }) },
        assetManager: { loadAny: (request, done) => done(null, data) },
    };
}

module.exports = { createFakeSceneEditor, fakeSpineCc, LAYERS };
