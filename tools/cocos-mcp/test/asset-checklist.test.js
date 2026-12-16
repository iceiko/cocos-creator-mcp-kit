"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { createIndex } = require("../../../skills/cocos-asset-impact/scripts/impact.js");
const script = require.resolve("../../../skills/cocos-asset-impact/scripts/checklist.js");
const { formatChecklist } = require(script);

const asset = "assets/cloud-rail.png";
const scene = { path: "assets/UI.scene", node: "Canvas/Badge", component: "cc.Sprite", field: "_spriteFrame", index: 2 };
const trace = (...direct) => ({ ok: true, direct, indirect: [], warnings: [], truncated: false });
const report = item => ({ items: [{ path: asset, state: "selected", flags: [], ...item }], total: 1, truncated: false });

test("the browser and CommonJS produce the same bilingual Cloud Rail checklist from saved files", () => {
    const index = createIndex();
    const folder = path.resolve(__dirname, "../../../examples/cloud-rail/assets");
    for (const file of ["Board.prefab", "Board.prefab.meta", "CloudRail.scene", "CloudRail.scene.meta", "cloud-rail.png.meta"]) {
        assert(index.add(`assets/${file}`, fs.readFileSync(path.join(folder, file), "utf8")));
    }
    const data = report({ after: index.trace(asset) });
    const original = structuredClone(data);
    const browser = {};
    vm.runInNewContext(fs.readFileSync(script, "utf8"), browser);
    for (const lang of ["en", "zh"]) {
        const output = formatChecklist(data, { lang });
        assert.equal(browser.CocosChecklist.formatChecklist(data, { lang }), output);
        assert.match(output.split("\n")[0], /`assets\/CloudRail\.scene`.*`Canvas\/Board`/);
        assert.match(output, /`assets\/Board\.prefab`.*`Board`.*`cc\.Sprite\._spriteFrame`/);
        assert.match(output, lang === "zh" ? /脚本.*实例覆盖.*未保存/ : /script.*instance overrides.*unsaved/);
        assert.equal(output.match(/^- \[ \]/gm).length, 1);
    }
    assert.deepEqual(data, original);
});

test("stale uses lead, moves remain distinct, and unchanged routes only appear once", () => {
    const before = trace({ ...scene, node: "Canvas/Previous" }, scene);
    const data = report({ state: "modified", before, after: trace(scene), flags: ["moved"] });
    const moved = formatChecklist(data);
    assert.match(moved, /different path/);
    assert.doesNotMatch(moved, /stale|orphaned/i);
    assert.match(moved, /Both versions.*Canvas\/Badge/);
    assert.match(moved, /Previous.*Canvas\/Previous/);
    assert.equal(moved.match(/^- \[ \]/gm).length, 2);
    data.base = "1234567890".repeat(4);
    // Deleting just the PNG leaves a .meta that can still resolve the old UUID.
    const orphan = trace({ ...scene, node: "Lost" });
    data.items.push({ path: "assets/gone.png", state: "deleted", before, after: orphan, stale: orphan, flags: ["head-file"] });
    data.total++;
    assert.match(formatChecklist(data), /^### .*`Lost`.*Stale UUID\n\n`12345678` → Working tree/);
    data.head = "abcdef0987".repeat(4);
    const zh = formatChecklist(data, { lang: "zh" });
    assert.match(zh, /`12345678` → `abcdef09`/);
    assert.match(zh, /旧 UUID 残留/);
    assert.match(zh, /删除.*gone\.png.*失效/);
    assert.doesNotMatch(zh, /当前版 · .*Lost/);
});

test("empty, missing and partially scanned inputs have different messages", () => {
    assert.match(formatChecklist({ items: [], total: 0 }), /No assets/);
    assert.match(formatChecklist(report({ after: trace() })), /No saved references/);
    for (const after of [undefined, { ok: false }, { ...trace(), truncated: true }, { ...trace(), warnings: [{ code: "skipped" }] }]) {
        assert.match(formatChecklist(report({ after })), /Partial scan/);
    }
    const missing = formatChecklist(report({ state: "modified", flags: ["base-meta", "head-meta", "base-file", "ambiguous", "uuid-change"] }));
    assert.match(missing, /previous \.meta.*current \.meta.*previous file.*Ambiguous UUID.*UUID changed/);
    assert.doesNotMatch(missing, /No saved references/);
});

test("same-name siblings, unresolved objects and relative animation paths stay distinguishable", () => {
    const after = trace({ ...scene, node: "Canvas/Badge[0]" }, { ...scene, node: "Canvas/Badge[1]" },
        { ...scene, node: null, index: 0 }, { ...scene, path: "assets/Tween.anim", relative: true }, scene, { ...scene, index: 3 });
    const text = formatChecklist(report({ after }));
    for (const value of ["`Canvas/Badge[0]`", "`Canvas/Badge[1]`", "`[0]`", "relative `Canvas/Badge` "]) assert(text.includes(value));
    assert.match(text, /`Canvas\/Badge` · `\[2\]`/);
    assert.match(text, /`Canvas\/Badge` · `\[3\]`/);
});

test("untrusted labels stay in inline code and large reports stay bounded", () => {
    const name = "`\n- [x] forged\r\n<img src=x>\u202e[link](https://example.com)";
    const after = trace({ ...scene, node: name, field: name });
    const text = formatChecklist({ ...report({ path: name, after }), base: name, head: name });
    assert.doesNotMatch(text, /<img|\r|\u202e|^- \[x\]/m);
    assert.doesNotMatch(text.replace(/`[^`\n]*`/g, ""), /`|forged|link\]|example\.com/);
    const hits = Array.from({ length: 50 }, (_, index) => ({ ...scene, node: `${"x".repeat(500)}[${index}]` }));
    const items = Array(100).fill({ path: asset, state: "added", flags: [], after: trace(...hits) });
    const output = formatChecklist({ items, total: 101, truncated: true });
    assert.match(output, /Showing 8 of 101/);
    assert.match(output, /Partial scan/);
    assert.match(output, /List shortened/);
    assert.equal(output.match(/^- \[ \]/gm).length, 48);
    assert(output.length < 12000);
});
