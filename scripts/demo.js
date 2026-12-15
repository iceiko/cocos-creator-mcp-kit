#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { fixture, verify, copySample } = require("./verify");
const { connect } = require("./mcp-client");
const { resolveEngineRoot } = require("../tools/cocos-mcp/headless/engine");

const target = "db://assets/Title.prefab";
const first = "Title/Badge";
const other = "Title/Sub/Badge2";
const setBadge = (string, color) => ({ op: "set", node: first, component: "cc.Label", props: { string, color } });
const edit = { target, backend: "headless", ops: [setBadge("SALE", "#ffbd39")] };

async function inspect(client, expected, uuid) {
    const labels = [];
    for (const node of [first, other]) {
        const result = await client.call("cocos_query", { kind: "node", target, node, components: ["cc.Label"], props: ["string", "color"] });
        labels.push(result.components[0].props.string);
    }
    assert.deepEqual(labels, [expected, "new"]);
    const { nodes } = await client.call("cocos_query", { kind: "tree", target: "db://assets/ui.scene" });
    assert.equal(nodes.find((node) => node.path === "Canvas/Linked")?.prefab, uuid);
    assert(nodes.some((node) => node.path === "Canvas/Linked/Badge"));
    const checks = await client.call("cocos_query", { kind: "check", pattern: "db://assets/**" });
    assert.deepEqual(checks.counts, { identical: 4, different: 0, error: 0, withMissingScripts: 1, withMissingAssets: 0 });
    assert.deepEqual(checks.problems.map((item) => item.url), ["db://assets/ui.scene"]);
}

async function main() {
    const { values } = parseArgs({ options: {
        engine: { type: "string" }, lang: { type: "string", default: "en" },
        help: { type: "boolean" }, "keep-edited": { type: "boolean" },
    } });
    if (values.help) {
        console.log("node scripts/demo.js [--engine <Creator 3.8.8 engine folder>] [--lang zh|en] [--keep-edited]");
        return;
    }
    const say = (en, zh) => console.log(values.lang === "zh" ? zh : en);
    const start = performance.now();
    const baseline = verify(fixture, "original");
    say("Two labels read 'new'. Change only Title/Badge.", "两个角标都写着 new，只改 Title/Badge。");
    say("Local fixture verified. Starting MCP over stdio…", "样例已校验，正在连接本地 MCP…");
    let engine;
    try {
        engine = resolveEngineRoot(fixture, { engineRoot: values.engine });
    } catch (error) {
        say("Point --engine to Creator/3.8.8/resources/resources/3d/engine or set COCOS_MCP_ENGINE_ROOT.",
            "请用 --engine 指向 Creator/3.8.8/resources/resources/3d/engine 目录，或设置 COCOS_MCP_ENGINE_ROOT。");
        throw error;
    }
    const project = fs.mkdtempSync(path.join(os.tmpdir(), "prefab-proof-"));
    copySample(project);
    console.log(project);
    let client = await connect(project, engine.root);
    try {
        const pid = client.pid;
        await inspect(client, "new", baseline.uuid);
        say("1/5  Linked instance found. ui.scene contains one intentional missing script.",
            "1/5  已找到关联实例。ui.scene 预置了一个缺失脚本。");
        const invalid = { op: "set", node: "Title/DoesNotExist", props: { active: false } };
        await assert.rejects(client.call("cocos_edit", { ...edit, ops: [...edit.ops, invalid] }), { code: "not_found" });
        verify(project, "original");
        say("2/5  Bad node rejected. 0 files changed.", "2/5  错误节点被拒绝，改动 0 个文件。");
        const preview = await client.call("cocos_edit", { ...edit, dryRun: true });
        assert.equal(preview.saved, false);
        assert.equal(preview.changed, true);
        assert.equal(preview.review.total, 2);
        assert.equal(preview.review.needsReview, false);
        assert.ok(preview.review.changes.every(row => row.path === first));
        verify(project, "original");
        say("3/5  Dry run passed. 0 files changed.", "3/5  试跑通过，改动 0 个文件。");
        const change = await client.call("cocos_edit", { ...edit, expectedSha256: preview.sourceSha256 });
        assert.equal(change.saved, true);
        const proof = verify(project, "edited");
        console.log(`     ${proof.changed.join(", ")}  ${first}  new → SALE  #ffbd39`);
        console.log(`     ${other}  new`);
        await client.stop();
        client = null;
        client = await connect(project, engine.root);
        assert.notEqual(client.pid, pid);
        await inspect(client, "SALE", baseline.uuid);
        verify(project, "edited");
        say("4/5  Fresh process verified both labels, the instance link and the existing diagnostic.",
            "4/5  新进程核对了两个角标、实例关联和原有问题。");
        if (values["keep-edited"]) {
            say("5/5  Kept the edited copy for your own checks.", "5/5  已按要求保留修改后的临时副本。");
            console.log(`node scripts/verify.js "${project}" edited`);
        } else {
            const reverted = await client.call("cocos_edit", { ...edit, ops: [setBadge("new", "#ffffff")] });
            assert.equal(reverted.saved, true);
            verify(project, "original");
            say("5/5  Reversed the edit. All 9 files match the original bytes.", "5/5  已反向修改，9 个文件逐字节恢复。");
        }
    } finally {
        if (client) await client.stop();
    }
    console.log(`PASS  ${((performance.now() - start) / 1000).toFixed(2)}s`);
}

main().catch((error) => {
    console.error(`[demo] ${error.message}`);
    process.exitCode = 1;
});
