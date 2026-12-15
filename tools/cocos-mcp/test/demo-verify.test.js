"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const script = path.resolve(__dirname, "../../../scripts/verify.js");
const { fixture, verify } = require(script);
const uuid = "45f260d3-efae-4e87-ae1e-dc6cbfc441c9";

function demoCopy(t) {
    const tmp = fs.realpathSync.native(os.tmpdir());
    const project = fs.mkdtempSync(path.join(tmp, "demo 验收 "));
    t.after(() => {
        const actual = fs.realpathSync.native(project);
        assert.equal(project, actual);
        assert.equal(path.dirname(actual), tmp);
        fs.rmSync(project, { recursive: true, maxRetries: 3 });
    });
    fs.cpSync(fixture, project, { recursive: true });
    const asset = (name) => path.join(project, "assets", name);
    const patch = (name, change) => {
        const json = JSON.parse(fs.readFileSync(asset(name)));
        change(json);
        fs.writeFileSync(asset(name), JSON.stringify(json, null, 2));
    };
    const sale = (index) => patch("Title.prefab", (items) => {
        const badges = items.filter((item) => item.__type__ === "cc.Label" && ["Badge", "Badge2"].includes(items[item.node.__id__]._name));
        badges[index]._string = "SALE";
        Object.assign(badges[index]._color, { g: 189, b: 57 });
    });
    return { project, asset, patch, sale };
}

test("independent verifier accepts the original and the exact single-label edit, including through its CLI", (t) => {
    const { project, sale } = demoCopy(t);
    assert.ok(path.isAbsolute(fixture));
    assert.deepEqual(verify(project, "original"), { files: 9, changed: [], uuid });
    assert.throws(() => verify(project, "edited"), /Title\.prefab Title\/Badge cc\.Label\.string/);
    sale(0);
    assert.throws(() => verify(project, "original"), /Title\.prefab Title\/Badge cc\.Label\.string/);
    const expected = { files: 9, changed: ["Title.prefab"], uuid };
    assert.deepEqual(verify(project, "edited"), expected);
    const call = spawnSync(process.execPath, [script, project, "edited"], { encoding: "utf8", windowsHide: true });
    assert.equal(call.status, 0, call.stderr);
    assert.deepEqual(JSON.parse(call.stdout), expected);
});

test("the other new label cannot take the change, even if both labels were edited", (t) => {
    const { project, sale } = demoCopy(t);
    sale(1);
    assert.throws(() => verify(project, "edited"), /Title\/Sub\/Badge2 cc\.Label\.string/);
    sale(0);
    assert.throws(() => verify(project, "edited"), /Title\/Sub\/Badge2 cc\.Label\.string/);
});

test("verifier rejects the wrong color and unrelated properties in the right file", (t) => {
    const { project, sale, patch } = demoCopy(t);
    sale(0);
    patch("Title.prefab", (items) => { items.find((item) => item._string === "SALE")._color.g = 190; });
    assert.throws(() => verify(project, "edited"), /Title\/Badge cc\.Label\.color/);
    sale(0);
    patch("Title.prefab", (items) => { items.find((item) => item._name === "Badge")._active = false; });
    assert.throws(() => verify(project, "edited"), /Title\.prefab.*_active/);
});

test("broken Prefab references fail independent verification with the UUID field", (t) => {
    const { project, sale, patch } = demoCopy(t);
    sale(0);
    patch("ui.scene", (items) => { items.find((item) => item.asset?.__uuid__ === uuid).asset.__uuid__ = "broken"; });
    assert.throws(() => verify(project, "edited"), /ui\.scene.*__uuid__/);
    const call = spawnSync(process.execPath, [script, project, "edited"], { encoding: "utf8", windowsHide: true });
    assert.equal(call.status, 1);
    assert.match(call.stderr, /ui\.scene.*__uuid__/);
});

test("byte changes to metadata, added assets, and missing files fail independent verification", (t) => {
    const { project, sale, asset } = demoCopy(t);
    sale(0);
    const meta = asset("Title.prefab.meta");
    fs.appendFileSync(meta, "\n");
    assert.throws(() => verify(project, "edited"), /Title\.prefab\.meta differs/);
    fs.unlinkSync(meta);
    assert.throws(() => verify(project, "edited"), /Missing assets\/Title\.prefab\.meta/);
    fs.writeFileSync(asset("extra.prefab"), "[]");
    assert.throws(() => verify(project, "edited"), /Unexpected file assets\/extra\.prefab/);
    assert.throws(() => verify(project, "unknown"), /original\|edited/);
});
