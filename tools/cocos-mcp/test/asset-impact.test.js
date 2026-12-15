"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const modulePath = require.resolve("../../../skills/cocos-asset-impact/scripts/impact.js");
const impact = require(modulePath);

function cloudRail(api = impact, changeScene = () => {}) {
    const index = api.createIndex();
    const assets = path.resolve(__dirname, "../../../examples/cloud-rail/assets");
    // Feed documents before metadata, as a browser file picker can do.
    const scene = JSON.parse(fs.readFileSync(path.join(assets, "CloudRail.scene"), "utf8"));
    changeScene(scene);
    assert.equal(index.add("assets/CloudRail.scene", scene), true);
    for (const name of ["Board.prefab", "Board.prefab.meta", "CloudRail.scene.meta", "cloud-rail.png.meta"]) {
        assert.equal(index.add(`assets/${name}`, fs.readFileSync(path.join(assets, name), "utf8")), true);
    }
    return index;
}

test("Cloud Rail follows the saved SpriteFrame UUID through Board to its scene instance", () => {
    const index = cloudRail();
    assert.deepEqual(index.list(), ["assets/Board.prefab", "assets/CloudRail.scene", "assets/cloud-rail.png"]);
    const result = index.trace("db://assets/cloud-rail.png.meta");
    assert.equal(result.ok, true);
    assert.equal(result.direct.length, 1);
    assert.equal(result.indirect.length, 1);
    const frame = result.direct[0];
    assert.equal(frame.uuid, "94a8c257-cdeb-4565-9602-03aab696b624@f9941");
    assert.deepEqual([frame.path, frame.node, frame.component, frame.field, frame.index, frame.type],
        ["assets/Board.prefab", "Board", "cc.Sprite", "_spriteFrame", 66, "cc.SpriteFrame"]);
    const scene = result.indirect[0];
    assert.deepEqual([scene.node, scene.component, scene.field, scene.index, scene.override], ["Canvas/Board", "cc.PrefabInfo", "asset", 6, true]);
    assert.deepEqual(scene.chain.map(edge => edge.path), [frame.path, "assets/CloudRail.scene"]);
    assert.ok(result.warnings.some(w => w.code === "dynamic"));
    assert.ok(result.warnings.some(w => w.code === "overrides"));
    assert.equal(index.trace("Board.prefab").direct[0].node, scene.node);
    assert.equal(index.trace(frame.uuid).direct.length, 1);
    assert.equal(index.trace(result.target.uuid + "@6c48a").direct.length, 0);
    assert.equal(index.trace("assets\\cloud-rail.png").truncated, false);
    assert.equal(index.trace("cloud-rail.png", { maxDepth: 1 }).truncated, true);
    assert.equal(index.trace("cloud-rail.png", { limit: 1 }).truncated, true);
});

test("the browser build resolves only the matching localID and keeps an unresolved name explicit", () => {
    const browser = {};
    vm.runInNewContext(fs.readFileSync(modulePath, "utf8"), browser);
    const api = browser.CocosAssetImpact;
    const renamed = cloudRail(api, scene => {
        scene[8].value = "Departure";
        scene[7].propertyOverrides.unshift({ __id__: scene.length });
        scene.push({ __type__: "CCPropertyOverrideInfo", targetInfo: { localID: ["nested", scene[6].fileId] }, propertyPath: ["_name"], value: "Wrong" });
    });
    assert.equal(renamed.trace("Board.prefab").direct[0].node, "Canvas/Departure");
    const unresolved = cloudRail(api, scene => {
        scene[6].fileId = "unmatched";
    }).trace("Board.prefab");
    assert.equal(unresolved.direct[0].node, null);
    assert.ok(unresolved.warnings.some(w => w.code === "node"));
});

test("each saved instance contributes one chain, including siblings sharing a name", () => {
    const index = cloudRail(impact, scene => {
        // CloudRail.scene objects 5 through 12 form one saved node and its overrides.
        for (const name of ["Board", "Other"]) {
            const offset = scene.length - 5;
            const instance = JSON.parse(JSON.stringify(scene.slice(5, 13)), (key, value) =>
                key === "__id__" && value >= 5 && value < 13 ? value + offset : value);
            instance[2].fileId = `instance-${offset}`;
            instance[3].value = name;
            scene[2]._children.push({ __id__: scene.length });
            scene[16].nestedPrefabInstanceRoots.push({ __id__: scene.length });
            scene.push(...instance);
        }
    });
    const result = index.trace("cloud-rail.png");
    assert.equal(result.direct.length, 1);
    assert.deepEqual(result.indirect.map(edge => edge.node), ["Canvas/Board[0]", "Canvas/Board[1]", "Canvas/Other"]);
    assert.equal(result.warnings.filter(w => w.code === "overrides").length, 1);
});

test("an animation ObjectTrack points to a relative binding and the saved keyframe field", () => {
    const index = cloudRail();
    const frame = index.trace("cloud-rail.png").direct[0].uuid;
    // Shape from a 3.8.8 AnimationClip with a spriteFrame key at frame zero.
    index.add("assets/Icon.anim", [
        { __type__: "cc.AnimationClip", _tracks: [{ __id__: 1 }] },
        { __type__: "cc.animation.ObjectTrack", _binding: { __type__: "cc.animation.TrackBinding", path: { __id__: 2 } }, _channel: { __id__: 5 } },
        { __type__: "cc.animation.TrackPath", _paths: [{ __id__: 3 }, { __id__: 4 }, "spriteFrame"] },
        { __type__: "cc.animation.HierarchyPath", path: "Panel/Icon" },
        { __type__: "cc.animation.ComponentPath", component: "cc.Sprite" },
        { __type__: "cc.animation.Channel", _curve: { __id__: 6 } },
        { __type__: "cc.ObjectCurve", _times: [0], _values: [{ __uuid__: frame, __expectedType__: "cc.SpriteFrame" }] },
    ]);
    const result = index.trace(frame);
    const edge = result.direct.find(item => item.path === "assets/Icon.anim");
    assert.deepEqual([edge.relative, edge.node, edge.component, edge.field, edge.index], [true, "Panel/Icon", "cc.Sprite", "_values[0]", 6]);
    assert.ok(result.warnings.some(item => item.code === "meta" && item.path === edge.path));
});

test("the index follows exact UUIDs through nested fields and bounds cyclic dependency chains", () => {
    const index = impact.createIndex();
    for (const [name, uuid] of [["icon.png", "image"], ["glow.mtl", "material"], ["pulse.anim", "clip"]]) {
        index.add(`assets/${name}.meta`, { uuid });
    }
    const material = { __type__: "cc.Material", _props: [{ mainTexture: { __uuid__: "image" } }], clip: { __uuid__: "clip" } };
    index.add("assets/glow.mtl", material);
    material._props[0].mainTexture.__uuid__ = "changed";
    index.add("assets/pulse.anim", [
        { __type__: "cc.AnimationClip", name: "image", _tracks: [{ __id__: 1 }] },
        { __type__: "cc.ObjectCurve", _values: [{ __uuid__: "material" }, { __uuid__: "image@unknown" }] },
    ]);
    const result = index.trace("icon.png");
    assert.equal(result.direct.length, 1);
    assert.equal(result.direct[0].field, "_props[0].mainTexture");
    assert.equal(result.indirect.length, 1);
    assert.deepEqual(result.indirect[0].chain.map(e => e.uuid), ["image", "material"]);
    assert.equal(result.indirect[0].field, "_values[0]");
    assert.equal(result.indirect[0].node, null);
    assert.ok(result.warnings.some(w => w.code === "cycle"));
});

test("ambiguous targets, invalid input and skipped files stay visible", () => {
    const index = impact.createIndex();
    assert.equal(impact.accepts("assets/ui/icon.png.meta"), true);
    assert.equal(impact.accepts("assets/ui/icon.png"), false);
    assert.equal(index.add("assets/bad.scene", "{"), false);
    assert.equal(index.add("assets/missing.prefab.meta", {}), false);
    index.warn("assets/large.anim", "File size limit");
    index.add("assets/one/icon.png.meta", { uuid: "one" });
    index.add("assets/two/icon.png.meta", { uuid: "two" });
    assert.match(index.trace("icon.png").error, /ambiguous/i);
    assert.equal(index.trace("assets/missing.prefab").ok, false);
    const result = index.trace("assets/one/icon.png");
    assert.equal(result.ok, true);
    assert.ok(result.warnings.some(w => w.path === "assets/bad.scene"));
    assert.ok(result.warnings.some(w => w.path === "assets/large.anim"));
    index.add("assets/other.png.meta", { uuid: "one" });
    assert.equal(index.trace("one").ok, false);
    assert.equal(index.trace("assets/one/icon.png").ok, false);
});

test("large scans report a bounded warning list with the omitted count", () => {
    const index = cloudRail();
    for (let i = 0; i < 1000; i++) index.warn(`assets/file${i}.anim`, "Skipped");
    const result = index.trace("cloud-rail.png");
    assert.equal(result.warnings.length, 25);
    assert.equal(result.warnings.at(-1).code, "omitted");
    assert.equal(result.warnings.at(-1).omitted, 978); // 1000 skips and two scan notes, 24 shown.
    assert.equal(index.trace("unavailable").warnings.at(-1).omitted, 976);
});
