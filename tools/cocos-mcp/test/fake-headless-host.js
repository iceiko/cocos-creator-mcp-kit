/* 测试用的假无头宿主：不加载引擎，按 host.js 的 IPC 约定应答，用来测守护进程一侧的拉起、排队、超时和路由。 */
"use strict";

const fs = require("node:fs");

if (process.env.FAKE_HOST_FAIL) {
    process.send({ event: "failed", message: process.env.FAKE_HOST_FAIL });
    setTimeout(() => process.exit(1), 20);
} else {
    process.on("disconnect", () => process.exit(0));
    process.on("message", (message) => {
        const { id, method, params } = message;
        if (method === "hang") return; // 永不应答，用来测超时
        if (method === "crash") process.exit(3);
        if (method === "exec") {
            process.send({ id, result: { value: { echoed: params.code, pid: process.pid }, logs: [], durationMs: 1 } });
            return;
        }
        if (method === "edit") {
            if (params.target === "db://assets/broken.prefab") {
                process.send({ id, error: { code: "invalid_params", message: "ops[0] (set): no such property", details: { failedOp: 0, applied: [] } } });
                return;
            }
            // 假装写了文件，方便测试核对“写之后才通知编辑器”
            if (!params.dryRun && process.env.FAKE_HOST_TOUCH) fs.writeFileSync(process.env.FAKE_HOST_TOUCH, JSON.stringify(params));
            if (process.env.FAKE_HOST_LOG) fs.appendFileSync(process.env.FAKE_HOST_LOG, JSON.stringify(params) + "\n");
            process.send({ id, result: { backend: "headless", target: { url: params.target, uuid: "fake-uuid", type: "cc.Prefab" }, applied: params.ops.map((op) => ({ op: op.op })), changed: true, saved: !params.dryRun } });
            return;
        }
        // 文本组件：两个 Prefab 里的一组固定组件，按类型和 where 筛选
        if (method === "components") {
            const font = { uuid: "font-1", url: "db://assets/fonts/A.ttf" };
            const all = [
                { url: "db://assets/ui/A.prefab", path: "A/Title", type: "cc.Label", index: 1, props: { string: "Start", font, useSystemFont: false, fontSize: 30 } },
                { url: "db://assets/ui/A.prefab", path: "A/Tip", type: "cc.RichText", index: 1, props: { string: "<b>hi</b>", font: null, useSystemFont: true, fontSize: 20 } },
                { url: "db://assets/ui/B.prefab", path: "B/Input", type: "cc.EditBox", index: 1, props: { string: "", placeholder: "Name" } },
                { url: "db://assets/ui/B.prefab", path: "B/Name", type: "cc.Label", index: 1, props: { string: "Start game", font: null, useSystemFont: true, fontSize: 30 } },
            ];
            const matches = all.filter((row) => (!params.types || params.types.includes(row.type)) && (!params.where || Object.entries(params.where).every(([key, value]) => row.props[key] === value)));
            process.send({ id, result: { backend: "headless", total: 2, offset: params.offset || 0, scanned: 2, matches } });
            return;
        }
        if (method === "node" && /Text\.prefab$/.test(params.target)) {
            process.send({ id, result: { backend: "headless", target: { url: params.target }, path: params.node, components: params.node === "Empty" ? [] : [{ index: 1, type: "cc.Label", props: { string: "x", fontSize: 20, isBold: false } }] } });
            return;
        }
        // 动画片段：只回形态，内容由引擎测试覆盖
        if (method === "clipInfo") {
            process.send({ id, result: { backend: "headless", url: params.target, sample: 30, duration: 1, frames: 30, tracks: [], events: [] } });
            return;
        }
        if (method === "clipBuild") {
            process.send({ id, result: { text: JSON.stringify([{ __type__: "cc.AnimationClip", _name: params.name }]), applied: (params.ops || []).map((op) => ({ op: op.op })), clip: { name: params.name, sample: params.sample } } });
            return;
        }
        if (method === "clipEdit") {
            process.send({ id, result: { url: params.target, applied: params.ops.map((op) => ({ op: op.op })), changed: true, saved: !params.dryRun } });
            return;
        }
        const reply = () => process.send({ id, result: { backend: "headless", method, params, pid: process.pid } });
        // pattern 里带 slow 的请求晚一点应答，用来测“超过 waitMs 转成任务”
        if (params && typeof params.pattern === "string" && params.pattern.includes("slow")) setTimeout(reply, 300);
        else reply();
    });
    process.send({ event: "ready", info: { pid: process.pid, engine: { root: "fake-engine", source: "option", bootMs: 1 }, scripts: { available: false, modules: 0, failed: 0 } } });
}
