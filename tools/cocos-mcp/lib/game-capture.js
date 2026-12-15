/* 游戏相机截图：在 Creator 场景进程里把场景中的游戏相机按设计分辨率渲染到 RenderTexture，读像素写成 PNG。
 * renderGameView 整个函数体被序列化后送进场景进程执行（那里有 cc、cce、document、require），不能引用本文件的其他变量。 */
"use strict";

/* global cc, cce, document */

/**
 * 场景进程里执行。opts: { file, scale, background, frames, maxWidth }。
 * 编辑器自己的相机、辅助线相机挂在 DontSave 节点下，不算；Prefab 模式下 Creator 套的隐藏 Canvas 带的相机算（Prefab 就靠它显示）；跟随 Canvas 的相机按设计高度设正交高度，
 * 和运行时窗口正好等于设计分辨率时一样。截完恢复相机的渲染目标和正交高度。
 */
async function renderGameView(opts) {
    const flags = (cc.CCObject || cc.Object).Flags;
    const hidden = (node) => {
        for (let current = node; current; current = current.parent) {
            if (current._objFlags & (flags.DontSave | flags.EditorOnly)) return true;
        }
        return false;
    };
    const scene = cc.director.getScene();
    const cameras = scene.getComponentsInChildren(cc.Camera).filter((cam) => cam.enabledInHierarchy && !hidden(cam.node));
    if (!cameras.length) {
        const error = new Error("no enabled game camera in what is open");
        error.code = "conflict";
        throw error;
    }
    cameras.sort((a, b) => a.priority - b.priority);
    const design = cc.view.getDesignResolutionSize();
    let scale = opts.scale;
    if (opts.maxWidth && design.width * scale > opts.maxWidth) scale = opts.maxWidth / design.width;
    const width = Math.max(1, Math.round(design.width * scale));
    const height = Math.max(1, Math.round(design.height * scale));
    const aligned = new Set(scene.getComponentsInChildren(cc.Canvas).filter((canvas) => canvas.cameraComponent && canvas.alignCanvasWithScreen).map((canvas) => canvas.cameraComponent));
    const rt = new cc.RenderTexture();
    rt.reset({ width, height });
    const saved = cameras.map((cam) => ({ cam, target: cam.targetTexture, ortho: cam.orthoHeight }));
    let drawn = 0;
    const onDraw = () => {
        drawn++;
    };
    try {
        for (const cam of cameras) {
            cam.targetTexture = rt;
            if (aligned.has(cam)) cam.orthoHeight = design.height / 2;
        }
        cc.director.on(cc.Director.EVENT_AFTER_DRAW, onDraw);
        // 编辑器按需重绘；窗口最小化时可能不走帧循环，等不到就自己推一帧
        for (let frame = 0; frame < opts.frames; frame++) {
            const before = drawn;
            cce.Engine.repaintInEditMode();
            const deadline = Date.now() + 1000;
            while (drawn === before && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 16));
            if (drawn === before) cc.director.tick(0);
        }
        const pixels = rt.readPixels();
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        const image = context.createImageData(width, height);
        const row = width * 4;
        // RenderTexture 的行自下而上
        for (let y = 0; y < height; y++) image.data.set(pixels.subarray((height - 1 - y) * row, (height - y) * row), y * row);
        if (opts.background) {
            const layer = document.createElement("canvas");
            layer.width = width;
            layer.height = height;
            layer.getContext("2d").putImageData(image, 0, 0);
            context.fillStyle = opts.background;
            context.fillRect(0, 0, width, height);
            context.drawImage(layer, 0, 0);
        } else {
            context.putImageData(image, 0, 0);
        }
        const png = Buffer.from(canvas.toDataURL("image/png").split(",")[1], "base64");
        const fs = require("fs");
        fs.mkdirSync(require("path").dirname(opts.file), { recursive: true });
        fs.writeFileSync(opts.file, png);
        return {
            path: opts.file,
            width,
            height,
            bytes: png.length,
            designResolution: { width: design.width, height: design.height },
            cameras: cameras.map((cam) => cam.node.getPathInHierarchy()),
        };
    } finally {
        cc.director.off(cc.Director.EVENT_AFTER_DRAW, onDraw);
        for (const { cam, target, ortho } of saved) {
            cam.targetTexture = target;
            cam.orthoHeight = ortho;
        }
        rt.destroy();
        cce.Engine.repaintInEditMode();
    }
}

/** 生成送进场景进程的代码。 */
function gameCaptureCode(opts) {
    return `return await (${renderGameView.toString()})(${JSON.stringify(opts)});`;
}

module.exports = { gameCaptureCode, renderGameView };
