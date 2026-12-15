/* UI 布局与层级校验：在 Creator 场景进程里按节点的世界包围盒检查打开的场景或 Prefab。
 * checkUi 整个函数被序列化后送进场景进程执行（那里有 cc），不能引用本文件的其他变量。 */
"use strict";

/* global cc */

/**
 * 场景进程里执行。opts: { root（节点 UUID，空为整个场景）, minFontSize, minTouchSize, maxDepth, maxChildren, includeInactive }。
 * 返回 { issues: [{ category, severity, uuid, message, ... }], stats }，节点只给 UUID，路径由调用方换算。
 * 编辑器自己的节点（DontSave / EditorOnly）跳过；Prefab 模式下 Creator 套的隐藏 Canvas 照常参与（Prefab 靠它显示）。
 */
function checkUi(opts) {
    const flags = (cc.CCObject || cc.Object).Flags;
    const scene = cc.director.getScene();
    // 场景进程的全局 cc 上缺 UITransform、UIRenderer 等导出，统一按类名取
    const cls = (name) => cc.js.getClassByName(name);
    const [Canvas, UITransform, UIRenderer, Button, Label, Sprite] = ["cc.Canvas", "cc.UITransform", "cc.UIRenderer", "cc.Button", "cc.Label", "cc.Sprite"].map(cls);
    const editorOwned = (node) => node._objFlags & (flags.DontSave | flags.EditorOnly);
    const find = (node, uuid) => {
        if (node.uuid === uuid) return node;
        for (const child of node.children) {
            const hit = find(child, uuid);
            if (hit) return hit;
        }
        return null;
    };
    const root = opts.root ? find(scene, opts.root) : scene;
    if (!root) throw new Error(`node ${opts.root} not found in the scene process`);
    const issues = [];
    const stats = { nodes: 0, maxDepth: 0, maxChildren: 0, skippedInactive: 0 };
    const add = (category, severity, node, message, extra) => issues.push(Object.assign({ category, severity, uuid: node.uuid, message }, extra));
    const canvasOf = (node) => {
        for (let current = node; current; current = current.parent) {
            const canvas = current.getComponent && current.getComponent(Canvas);
            if (canvas) return canvas;
        }
        return null;
    };
    // 节点自身的世界包围盒（getBoundingBoxToWorld 会并入子节点，不能用）
    const rectOf = (node) => {
        const transform = node.getComponent(UITransform);
        if (!transform) return null;
        const { width, height, anchorX, anchorY } = transform;
        const m = node.worldMatrix;
        const xs = [];
        const ys = [];
        for (const [x, y] of [[-anchorX * width, -anchorY * height], [(1 - anchorX) * width, -anchorY * height], [-anchorX * width, (1 - anchorY) * height], [(1 - anchorX) * width, (1 - anchorY) * height]]) {
            xs.push(m.m00 * x + m.m04 * y + m.m12);
            ys.push(m.m01 * x + m.m05 * y + m.m13);
        }
        const left = Math.min(...xs);
        const bottom = Math.min(...ys);
        return new cc.Rect(left, bottom, Math.max(...xs) - left, Math.max(...ys) - bottom);
    };
    const round = (rect) => ({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) });
    const canvasRects = new Map();
    const screenOf = (canvas) => {
        if (!canvasRects.has(canvas)) canvasRects.set(canvas, rectOf(canvas.node));
        return canvasRects.get(canvas);
    };

    // outside：祖先已报出屏，子节点不再重复报
    const visit = (node, depth, outside) => {
        if (editorOwned(node)) return;
        if (!opts.includeInactive && !node.activeInHierarchy) {
            stats.skippedInactive++;
            return;
        }
        stats.nodes++;
        stats.maxDepth = Math.max(stats.maxDepth, depth);
        stats.maxChildren = Math.max(stats.maxChildren, node.children.length);
        if (depth === opts.maxDepth + 1) add("deep_nesting", "warning", node, `nested ${depth} levels deep (limit ${opts.maxDepth}); deeper nodes are not reported again`, { depth });
        if (node.children.length > opts.maxChildren) add("many_children", "warning", node, `${node.children.length} children (limit ${opts.maxChildren}); consider a ScrollView with pooled items or pagination`, { children: node.children.length });

        const canvas = canvasOf(node);
        const rect = rectOf(node);
        let offscreen = outside;
        if (canvas && rect) {
            const camera = canvas.cameraComponent;
            if (camera && node.getComponent(UIRenderer) && !(camera.visibility & node.layer)) {
                add("invisible_layer", "error", node, `layer ${node.layer} is not rendered by the Canvas camera (visibility ${camera.visibility}); UI nodes normally use UI_2D`, { layer: node.layer });
            }
            const screen = screenOf(canvas);
            if (screen && rect.width > 0 && rect.height > 0) {
                const isButton = !!node.getComponent(Button);
                if (!rect.intersects(screen)) {
                    if (!outside) add("offscreen", "warning", node, "entirely outside the Canvas area (children not reported again)", { rect: round(rect), canvas: round(screen) });
                    offscreen = true;
                } else if (isButton && !screen.containsRect(rect)) add("button_clipped", "warning", node, "button is partly outside the Canvas area", { rect: round(rect), canvas: round(screen) });
            }
        }
        const button = node.getComponent(Button);
        if (button && rect) {
            const { width, height } = rect;
            if (width < opts.minTouchSize && height < opts.minTouchSize) add("touch_small", "warning", node, `touch area ${Math.round(width)}x${Math.round(height)} is under ${opts.minTouchSize} in both directions`, { size: { width: Math.round(width), height: Math.round(height) } });
        }
        const label = node.getComponent(Label);
        if (label && label.fontSize < opts.minFontSize) add("font_small", "warning", node, `font size ${label.fontSize} is under ${opts.minFontSize}`, { fontSize: label.fontSize });
        const sprite = node.getComponent(Sprite);
        if (sprite && !sprite.spriteFrame) add("sprite_empty", "info", node, "Sprite has no sprite frame and draws nothing");

        // 同一父节点下可点的按钮互相压住：后面的会挡住前面的点击
        const buttons = node.children
            .filter((child) => child.activeInHierarchy && !editorOwned(child))
            .map((child) => ({ child, button: child.getComponent(Button), rect: rectOf(child) }))
            .filter((item) => item.button && item.button.interactable && item.button.enabledInHierarchy && item.rect && item.rect.width > 0 && item.rect.height > 0);
        for (let i = 0; i < buttons.length; i++) {
            for (let j = i + 1; j < buttons.length; j++) {
                const overlap = cc.Rect.intersection(new cc.Rect(), buttons[i].rect, buttons[j].rect);
                if (overlap.width > 0 && overlap.height > 0) {
                    add("buttons_overlap", "warning", buttons[j].child, `overlaps sibling button ${buttons[i].child.name} by ${Math.round(overlap.width)}x${Math.round(overlap.height)}; the later one takes the touch`, { other: buttons[i].child.uuid });
                }
            }
        }
        for (const child of node.children) visit(child, depth + 1, offscreen);
    };
    if (root === scene) for (const child of scene.children) visit(child, 1, false);
    else visit(root, 0, false);
    return { issues, stats };
}

/** 生成送进场景进程的代码。 */
function uiCheckCode(opts) {
    return `return (${checkUi.toString()})(${JSON.stringify(opts)});`;
}

module.exports = { checkUi, uiCheckCode };
