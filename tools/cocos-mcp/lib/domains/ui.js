/* 领域 cocos_ui：在 Creator 里打开的场景或 Prefab 中搭 UI。对应旧扩展 composite 的 10 个动作和 node 的 click_event。
 * 新建控件和层级管理器“创建 → UI 组件”菜单一样，用 Creator 内置模板 db://internal/default_prefab/ui/<类型>.prefab
 * 建节点并解除 Prefab 关联（实测 create-node 带 unlinkPrefab: true），得到的结构、组件和 Layer 与手工创建一致；之后按参数设文本、尺寸、图片、Widget 和点击事件。
 * 本工程规则：可以由 Prefab 表达的 UI 在 Creator 里做成 Prefab，业务运行时代码不拼节点。本工具是编辑期搭建工具，做出来的东西照样存成场景或 Prefab。
 * 改动登记撤销，不自动保存；传 save: true 或之后 cocos_scene save。 */
"use strict";

const { CocosMcpError, ERROR_CODES } = require("../errors");
const { defineDomain } = require("../domain");
const { current, recorded, finish } = require("./common");
const { uiCheckCode } = require("../ui-check");

const fail = (code, message) => new CocosMcpError(code, message);
const obj = (properties, required) => ({ type: "object", additionalProperties: false, properties, required });

/** 类型 → 内置模板（文件名大小写照 Creator 3.8.8 实际）。 */
const TEMPLATES = {
    Button: "ui/Button.prefab",
    Label: "ui/Label.prefab",
    RichText: "ui/RichText.prefab",
    Sprite: "ui/Sprite.prefab",
    SpriteSplash: "ui/SpriteSplash.prefab",
    EditBox: "ui/EditBox.prefab",
    ScrollView: "ui/ScrollView.prefab",
    PageView: "ui/pageView.prefab",
    Slider: "ui/Slider.prefab",
    ProgressBar: "ui/ProgressBar.prefab",
    Toggle: "ui/Toggle.prefab",
    ToggleContainer: "ui/ToggleContainer.prefab",
    Layout: "ui/Layout.prefab",
    Mask: "ui/Mask.prefab",
    Graphics: "ui/Graphics.prefab",
    Widget: "ui/Widget.prefab",
    ParticleSystem2D: "ui/ParticleSystem2D.prefab",
    VideoPlayer: "ui/VideoPlayer.prefab",
    WebView: "ui/WebView.prefab",
    TiledMap: "ui/TiledMap.prefab",
};
const TEMPLATE_ROOT = "db://internal/default_prefab/";

/** Widget 预设：对齐哪几边、居中哪几个方向。 */
const WIDGET_PRESETS = {
    full: { top: 0, bottom: 0, left: 0, right: 0 },
    stretch_horizontal: { left: 0, right: 0 },
    stretch_vertical: { top: 0, bottom: 0 },
    top: { top: 0, horizontalCenter: 0 },
    bottom: { bottom: 0, horizontalCenter: 0 },
    left: { left: 0, verticalCenter: 0 },
    right: { right: 0, verticalCenter: 0 },
    center: { horizontalCenter: 0, verticalCenter: 0 },
    top_left: { top: 0, left: 0 },
    top_right: { top: 0, right: 0 },
    bottom_left: { bottom: 0, left: 0 },
    bottom_right: { bottom: 0, right: 0 },
    top_stretch: { top: 0, left: 0, right: 0 },
    bottom_stretch: { bottom: 0, left: 0, right: 0 },
};
const SIDES = { top: "isAlignTop", bottom: "isAlignBottom", left: "isAlignLeft", right: "isAlignRight", horizontalCenter: "isAlignHorizontalCenter", verticalCenter: "isAlignVerticalCenter" };

const nodeRef = { type: "string", minLength: 1, description: "Node path in the open scene or prefab, or UUID." };
const saveFlag = { type: "boolean", default: false, description: "Save the scene or prefab afterwards." };
const color = { description: "\"#rrggbb\" / \"#rrggbbaa\" or {r,g,b,a}." };
const vec2 = { description: "{x, y} or [x, y]." };
const widgetParam = {
    description: "Widget preset name, or { preset, margins: {top, bottom, left, right, horizontalCenter, verticalCenter}, alignMode: ONCE | ALWAYS | ON_WINDOW_RESIZE }.",
};
const clickParam = obj(
    {
        target: { type: "string", minLength: 1, description: "Node holding the handler component." },
        component: { type: "string", minLength: 1, description: "Component class on target (e.g. MainMenu)." },
        handler: { type: "string", minLength: 1, description: "Method name on that component." },
        data: { type: "string", description: "customEventData passed to the handler." },
    },
    ["target", "component", "handler"],
);
const itemProps = {
    type: { type: "string", enum: Object.keys(TEMPLATES) },
    name: { type: "string", minLength: 1 },
    position: vec2,
    size: { description: "{width, height} or [width, height] (UITransform content size)." },
    text: { type: "string", description: "Label / RichText / Button label / EditBox text." },
    fontSize: { type: "number", minimum: 0 },
    color,
    image: { type: "string", minLength: 1, description: "Sprite frame for Sprite / Button background: image or sprite frame db:// URL, or UUID." },
    widget: widgetParam,
    clickEvent: clickParam,
};

function vecOf(value, keys, label) {
    if (Array.isArray(value)) return Object.fromEntries(keys.map((key, i) => [key, value[i]]));
    if (value && typeof value === "object") return value;
    throw fail(ERROR_CODES.INVALID_PARAMS, `${label}: expected {${keys.join(", ")}} or [${keys.join(", ")}]`);
}

/** 图片地址：图片本身给的是 image 资源，Sprite 要的是它下面的 spriteFrame。 */
async function spriteFrameOf(env, ref) {
    let info = await env.ops.resolveAsset(ref);
    if (info.type !== "cc.SpriteFrame") {
        const sub = await env.ops.resolveAsset(`${info.url}/spriteFrame`, { optional: true });
        if (!sub || sub.type !== "cc.SpriteFrame") throw fail(ERROR_CODES.INVALID_PARAMS, `${info.url} is ${info.type} without a sprite frame (an image needs its import type set to sprite-frame)`);
        info = sub;
    }
    return info.url;
}

/** Widget 设置 → 组件属性。 */
function widgetProps(spec) {
    const options = typeof spec === "string" ? { preset: spec } : spec || {};
    if (options.preset && !WIDGET_PRESETS[options.preset]) throw fail(ERROR_CODES.INVALID_PARAMS, `unknown widget preset ${options.preset}; presets: ${Object.keys(WIDGET_PRESETS).join(", ")}`);
    const sides = Object.assign({}, options.preset ? WIDGET_PRESETS[options.preset] : {}, options.margins || {});
    if (!Object.keys(sides).length) throw fail(ERROR_CODES.INVALID_PARAMS, "widget needs a preset or margins");
    const props = {};
    for (const [side, flag] of Object.entries(SIDES)) {
        props[flag] = side in sides;
        if (side in sides) props[side] = sides[side];
    }
    if (options.alignMode) props.alignMode = options.alignMode;
    return props;
}

/** 节点是否在某个 Canvas 下（UI 节点要在 Canvas 下才显示；否则 Creator 会给新节点另套一个 Canvas）。 */
function underCanvas(list, entry) {
    for (let item = entry; item; item = list.find((other) => other.uuid === item.parent)) {
        if (item.components.includes("cc.Canvas")) return true;
    }
    return false;
}

/** 组件的 cid（点击事件的 _componentId 用它）。 */
async function componentCid(env, nodeUuid, component) {
    const dump = await env.ops.nodeDump(nodeUuid);
    const index = env.ops.findComponent(dump, component);
    return { type: dump.__comps__[index].type, cid: dump.__comps__[index].cid || dump.__comps__[index].type, componentUuid: dump.__comps__[index].value.uuid.value };
}

/** 点击事件：核对处理函数存在（场景进程里看组件实例），返回 clickEvents 的一项。 */
async function clickEntry(env, list, spec) {
    const target = env.ops.resolveNode(spec.target, list);
    const comp = await componentCid(env, target.uuid, spec.component);
    const has = await env.ops.exec(
        "scene",
        `const find = (node) => { for (const c of node.components || []) if (c.uuid === ${JSON.stringify(comp.componentUuid)}) return c; for (const child of node.children) { const hit = find(child); if (hit) return hit; } return null; };
         const c = find(cc.director.getScene());
         return c ? typeof c[${JSON.stringify(spec.handler)}] === "function" : null;`,
    );
    if (has === false) throw fail(ERROR_CODES.INVALID_PARAMS, `${comp.type} on ${target.path} has no method ${spec.handler}`);
    return { target: target.uuid, component: comp.type, _componentId: comp.cid, handler: spec.handler, customEventData: spec.data || "" };
}

const TEXT_COMPONENT = { Label: "cc.Label", RichText: "cc.RichText", EditBox: "cc.EditBox", Button: "cc.Label" };

/** 建节点之前把每一项的参数都核对一遍（模板、图片、点击事件、哪些设置适用），免得建到一半才失败。 */
async function prepare(env, list, item) {
    const ready = { template: await env.ops.resolveAsset(TEMPLATE_ROOT + TEMPLATES[item.type]) };
    if ((item.text !== undefined || item.fontSize !== undefined) && !TEXT_COMPONENT[item.type]) {
        throw fail(ERROR_CODES.INVALID_PARAMS, `${item.type} has no text; text / fontSize apply to Label, RichText, EditBox and Button`);
    }
    if (item.image) {
        if (!["Sprite", "Button", "SpriteSplash"].includes(item.type)) throw fail(ERROR_CODES.INVALID_PARAMS, `image applies to Sprite and Button, not ${item.type}`);
        ready.image = await spriteFrameOf(env, item.image);
    }
    if (item.widget) ready.widget = widgetProps(item.widget);
    if (item.clickEvent) {
        if (item.type !== "Button") throw fail(ERROR_CODES.INVALID_PARAMS, "clickEvent applies to Button");
        ready.click = await clickEntry(env, list, item.clickEvent);
    }
    if (item.position) ready.position = Object.assign({ z: 0 }, vecOf(item.position, ["x", "y"], "position"));
    if (item.size) ready.size = vecOf(item.size, ["width", "height"], "size");
    return ready;
}

/** 建一个控件并按参数设置。返回新节点的 UUID 和路径。 */
async function createOne(env, scene, parent, item, ready, made) {
    const uuid = await env.ops.msg("scene", "create-node", { parent: parent.uuid, assetUuid: ready.template.uuid, type: "cc.Prefab", unlinkPrefab: true, name: item.name || item.type });
    const created = Array.isArray(uuid) ? uuid[0] : uuid;
    if (!created) throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not create the ${item.type}`);
    made.push(created);
    scene.list = (await env.ops.nodes(scene.state)).list;
    const entry = scene.list.find((node) => node.uuid === created);
    const set = (props, component) => env.ops.setProps({ uuid: created, component, props, list: scene.list });
    if (ready.position) await set({ position: ready.position });
    if (ready.size) await set({ contentSize: ready.size }, "cc.UITransform");
    const comp = TEXT_COMPONENT[item.type];
    if (comp && (item.text !== undefined || item.fontSize !== undefined || item.color)) {
        // Button 的文字在子节点 Label 上
        const labelNode = item.type === "Button" ? scene.list.find((node) => node.parent === created && node.components.includes("cc.Label")) : entry;
        const props = {};
        if (item.text !== undefined) props.string = item.text;
        if (item.fontSize !== undefined && comp !== "cc.EditBox") props.fontSize = item.fontSize;
        if (item.color && comp !== "cc.EditBox") props[comp === "cc.RichText" ? "fontColor" : "color"] = item.color;
        if (Object.keys(props).length) await env.ops.setProps({ uuid: labelNode.uuid, component: comp, props, list: scene.list });
    }
    if (item.color && !comp) await set({ color: item.color }, "cc.Sprite");
    if (ready.image) await set({ spriteFrame: ready.image }, "cc.Sprite");
    if (ready.widget) {
        if (!entry.components.includes("cc.Widget")) await env.ops.msg("scene", "create-component", { uuid: created, component: "cc.Widget" });
        await set(ready.widget, "cc.Widget");
    }
    if (ready.click) await set({ clickEvents: [ready.click] }, "cc.Button");
    return entry.path;
}

async function createItems(env, { parent, items, save, allowNoCanvas }) {
    const scene = await current(env);
    const parentEntry = env.ops.resolveNode(parent, scene.list);
    if (!allowNoCanvas && !underCanvas(scene.list, parentEntry)) {
        throw fail(ERROR_CODES.CONFLICT, `${parentEntry.path} is not inside a Canvas; UI nodes there are not drawn (and Creator would wrap them in a new Canvas). Pick a parent under a Canvas, or pass allowNoCanvas: true`);
    }
    const prepared = [];
    for (const [index, item] of items.entries()) {
        try {
            prepared.push(await prepare(env, scene.list, item));
        } catch (error) {
            if (items.length > 1) error.message = `items[${index}] (${item.type}): ${error.message}`;
            throw error;
        }
    }
    const created = [];
    const made = [];
    try {
        await recorded(env, [parentEntry.uuid], async () => {
            for (const [index, item] of items.entries()) created.push(await createOne(env, scene, parentEntry, item, prepared[index], made));
        });
    } catch (error) {
        // 建到一半失败：删掉这次建的节点，不留半成品（撤销记录取消后不会自己还原）
        for (const uuid of made.reverse()) await env.ops.msg("scene", "remove-node", { uuid }).catch(() => {});
        throw error;
    }
    return finish(env, scene.state, save, { created });
}

module.exports = defineDomain({
    name: "cocos_ui",
    group: "ui",
    description:
        "Build UI in the scene or prefab open in Creator: create controls from Creator's built-in templates (Button, Label, Sprite, EditBox, ScrollView, Slider, Toggle, Layout, ... the same as Create > UI Component) with text, size, position, image, Widget and click event in one call, or many at once; set Widget alignment by preset; add or replace Button click events (the handler method is checked); attach a script component and fill its properties; check layout and hierarchy (invisible layers, off-screen or clipped buttons, overlapping buttons, small touch areas and fonts, empty sprites, deep nesting).",
    ops: {
        templates: {
            summary: "Control types create accepts and the built-in template each uses; Widget presets.",
            backend: "local",
            async run() {
                return { templates: Object.fromEntries(Object.entries(TEMPLATES).map(([type, file]) => [type, TEMPLATE_ROOT + file])), widgetPresets: Object.keys(WIDGET_PRESETS) };
            },
        },
        create: {
            summary: "Create one control under parent from its built-in template (unlinked, like Creator's menu), then apply name, position, size, text, fontSize, color, image, widget and clickEvent.",
            backend: "editor",
            locks: ["editor-scene"],
            params: obj(Object.assign({ parent: nodeRef, save: saveFlag, allowNoCanvas: { type: "boolean", default: false } }, itemProps), ["parent", "type"]),
            async run(env, params) {
                const { parent, save, allowNoCanvas } = params;
                const item = Object.assign({}, params);
                delete item.parent;
                delete item.save;
                delete item.allowNoCanvas;
                const out = await createItems(env, { parent, items: [item], save, allowNoCanvas });
                return Object.assign({ node: out.created[0] }, out);
            },
        },
        create_many: {
            summary: "Create several controls under parent in one undo step; each item takes the same fields as create.",
            backend: "editor",
            locks: ["editor-scene"],
            params: obj({ parent: nodeRef, items: { type: "array", items: obj(itemProps, ["type"]), minItems: 1, maxItems: 200 }, save: saveFlag, allowNoCanvas: { type: "boolean", default: false } }, ["parent", "items"]),
            async run(env, params) {
                return createItems(env, params);
            },
        },
        widget: {
            summary: "Align nodes with a Widget (added if missing): preset (full, stretch_horizontal, stretch_vertical, top, bottom, left, right, center, top_left, ...) and/or margins; unlisted sides are turned off.",
            backend: "editor",
            locks: ["editor-scene"],
            params: obj(
                {
                    nodes: { type: "array", items: nodeRef, minItems: 1, maxItems: 200 },
                    preset: { type: "string", enum: Object.keys(WIDGET_PRESETS) },
                    margins: obj({ top: { type: "number" }, bottom: { type: "number" }, left: { type: "number" }, right: { type: "number" }, horizontalCenter: { type: "number" }, verticalCenter: { type: "number" } }),
                    alignMode: { type: "string", enum: ["ONCE", "ALWAYS", "ON_WINDOW_RESIZE"] },
                    save: saveFlag,
                },
                ["nodes"],
            ),
            async run(env, { nodes, preset, margins, alignMode, save }) {
                const props = widgetProps({ preset, margins, alignMode });
                const { state, list } = await current(env);
                const entries = nodes.map((ref) => env.ops.resolveNode(ref, list));
                await recorded(env, entries.map((entry) => entry.uuid), async () => {
                    for (const entry of entries) {
                        if (!entry.components.includes("cc.Widget")) await env.ops.msg("scene", "create-component", { uuid: entry.uuid, component: "cc.Widget" });
                        await env.ops.setProps({ uuid: entry.uuid, component: "cc.Widget", props, list });
                    }
                });
                return finish(env, state, save, { nodes: entries.map((entry) => entry.path), widget: props });
            },
        },
        click_event: {
            summary: "Button click events: add one (default), replace all with one, or clear them. The handler method must exist on the component.",
            backend: "editor",
            locks: ["editor-scene"],
            params: obj(
                {
                    nodes: { type: "array", items: nodeRef, minItems: 1, maxItems: 200, description: "Buttons." },
                    mode: { type: "string", enum: ["add", "replace", "clear"], default: "add" },
                    target: clickParam.properties.target,
                    component: clickParam.properties.component,
                    handler: clickParam.properties.handler,
                    data: clickParam.properties.data,
                    save: saveFlag,
                },
                ["nodes"],
            ),
            async run(env, params) {
                const { state, list } = await current(env);
                const entries = params.nodes.map((ref) => env.ops.resolveNode(ref, list));
                for (const entry of entries) if (!entry.components.includes("cc.Button")) throw fail(ERROR_CODES.NOT_FOUND, `${entry.path} has no cc.Button`);
                let entry = null;
                if (params.mode !== "clear") {
                    if (!params.target || !params.component || !params.handler) throw fail(ERROR_CODES.INVALID_PARAMS, "target, component and handler are required to add or replace a click event");
                    entry = await clickEntry(env, list, params);
                }
                const out = [];
                await recorded(env, entries.map((item) => item.uuid), async () => {
                    for (const item of entries) {
                        const dump = await env.ops.nodeDump(item.uuid);
                        const index = env.ops.findComponent(dump, "cc.Button");
                        const existing = (dump.__comps__[index].value.clickEvents.value || []).map((event) => {
                            const fields = event.value || {};
                            const value = (key) => fields[key] && fields[key].value;
                            return { target: (value("target") || {}).uuid || null, component: value("component") || "", _componentId: value("_componentId") || "", handler: value("handler") || "", customEventData: value("customEventData") || "" };
                        });
                        const events = params.mode === "clear" ? [] : params.mode === "replace" ? [entry] : existing.concat([entry]);
                        await env.ops.setProps({ uuid: item.uuid, component: "cc.Button", props: { clickEvents: events }, list });
                        out.push({ node: item.path, events: events.length });
                    }
                });
                return finish(env, state, params.save, { buttons: out });
            },
        },
        check: {
            summary: "Check the layout and hierarchy of the open scene or prefab (or the subtree under node) by world bounds: invisible_layer (error: the Canvas camera does not render the node's layer), offscreen, button_clipped, buttons_overlap, touch_small, font_small, sprite_empty, deep_nesting, many_children. Inactive nodes are skipped unless includeInactive.",
            backend: "editor",
            params: obj({
                node: nodeRef,
                minFontSize: { type: "number", minimum: 0, default: 16 },
                minTouchSize: { type: "number", minimum: 0, default: 44, description: "A button is too small when both sides are under this." },
                maxDepth: { type: "integer", minimum: 1, default: 10 },
                maxChildren: { type: "integer", minimum: 1, default: 30 },
                includeInactive: { type: "boolean", default: false },
                limit: { type: "integer", minimum: 1, maximum: 500, default: 100 },
            }),
            async run(env, { node, minFontSize, minTouchSize, maxDepth, maxChildren, includeInactive, limit }) {
                const { state, list } = await current(env);
                const root = node ? env.ops.resolveNode(node, list) : null;
                const result = await env.ops.exec("scene", uiCheckCode({ root: root && root.uuid, minFontSize, minTouchSize, maxDepth, maxChildren, includeInactive }), { timeoutMs: 20000 });
                const paths = new Map(list.map((entry) => [entry.uuid, entry.path]));
                const named = (uuid) => paths.get(uuid) || uuid;
                const counts = {};
                for (const issue of result.issues) counts[issue.category] = (counts[issue.category] || 0) + 1;
                const order = { error: 0, warning: 1, info: 2 };
                const issues = result.issues
                    .sort((a, b) => order[a.severity] - order[b.severity])
                    .slice(0, limit)
                    .map((issue) => {
                        const out = Object.assign({ node: named(issue.uuid) }, issue);
                        delete out.uuid;
                        if (out.other) out.other = named(out.other);
                        return out;
                    });
                const out = { target: state.url, root: root ? root.path : null, issueCount: result.issues.length, counts, stats: result.stats, issues };
                if (result.issues.length > issues.length) out.truncated = `${result.issues.length - issues.length} more; raise limit or narrow node`;
                return out;
            },
        },
        attach_script: {
            summary: "Add a script component to a node (by class name, or by its .ts asset) and set its properties in the same undo step; node and component references take node paths.",
            backend: "editor",
            locks: ["editor-scene"],
            params: obj(
                {
                    node: nodeRef,
                    script: { type: "string", minLength: 1, description: "Component class name, or the script asset (db://assets/....ts or UUID)." },
                    props: { type: "object", description: "Property values, e.g. {\"title\": \"Canvas/Title\", \"speed\": 2}; node references by path, component references by {node, component}." },
                    save: saveFlag,
                },
                ["node", "script"],
            ),
            async run(env, { node, script, props, save }) {
                const { state, list } = await current(env);
                const entry = env.ops.resolveNode(node, list);
                let component = script;
                if (/\.ts$/.test(script) || /^[0-9a-f-]{36}$/.test(script)) {
                    const info = await env.ops.resolveAsset(script);
                    // 项目脚本的类 ID 是压缩后的 UUID
                    component = await env.ops.exec("main", `return Editor.Utils.UUID.compressUUID(${JSON.stringify(info.uuid)}, false);`);
                }
                const before = (await env.ops.nodeDump(entry.uuid)).__comps__.length;
                await recorded(env, [entry.uuid], async () => {
                    await env.ops.msg("scene", "create-component", { uuid: entry.uuid, component });
                    const dump = await env.ops.nodeDump(entry.uuid);
                    if (dump.__comps__.length === before) throw fail(ERROR_CODES.NOT_FOUND, `Creator did not add ${script}: no such component class (is the script compiled?)`);
                    const added = dump.__comps__[dump.__comps__.length - 1];
                    if (props && Object.keys(props).length) await env.ops.setProps({ uuid: entry.uuid, component: added.value.uuid.value, props, list });
                });
                const dump = await env.ops.nodeDump(entry.uuid);
                const added = dump.__comps__[dump.__comps__.length - 1];
                return finish(env, state, save, { node: entry.path, component: added.type, index: dump.__comps__.length - 1, props: props ? Object.keys(props) : [] });
            },
        },
    },
});

module.exports.WIDGET_PRESETS = WIDGET_PRESETS;
module.exports.widgetProps = widgetProps;
