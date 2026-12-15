"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { compare, MAX_CHARS } = require("../../../docs/prefab-diff");

const board = fs.readFileSync(path.join(__dirname, "../../../examples/cloud-rail/assets/Board.prefab"), "utf8");
const title = fs.readFileSync(path.join(__dirname, "fixtures/headless-project/assets/Title.prefab"), "utf8");

function edit(text, apply) {
    const rows = JSON.parse(text);
    apply(rows);
    return JSON.stringify(rows, null, 2);
}

function sale(label) {
    label._string = "SALE";
    Object.assign(label._color, { r: 255, g: 189, b: 57 });
}

test("Prefab diff: only the ticket badge changed, gift badge has the same name", () => {
    const result = compare(board, edit(board, rows => sale(rows[42])));
    assert(result.ok && !result.review && !result.same && !result.truncated);
    assert.equal(result.error, null);
    assert.equal(result.total, 2);
    assert.deepEqual(result.warnings, []);
    const ticket = { path: "Board/Tickets/Badge", component: "cc.Label" };
    assert.deepEqual(result.changes, [
        { ...ticket, kind: "color", field: "_color", before: "#88eedb", after: "#ffbd39" },
        { ...ticket, kind: "text", field: "_string", before: "NEW", after: "SALE" },
    ]);
    const both = compare(board, edit(board, rows => { sale(rows[42]); sale(rows[58]); }));
    assert(both.review && both.warnings.includes("multiple"));
    assert.equal(both.changes[2].path, "Board/Gifts/Badge");
});

test("Prefab diff: measured Creator width appears beside the text and color changes", () => {
    const result = compare(board, edit(board, rows => {
        sale(rows[42]);
        rows[40]._contentSize.width = 93.3447265625;
    }));
    assert(result.ok && result.review);
    assert.equal(result.total, 3);
    assert.deepEqual(result.changes.find(row => row.kind === "layout"), {
        path: "Board/Tickets/Badge", component: "cc.UITransform", field: "_contentSize.width",
        before: "81.6552734375", after: "93.3447265625", kind: "layout",
    });
});

test("Prefab diff: Title, sibling collisions and duplicate labels", () => {
    const result = compare(title, edit(title, rows => sale(rows[5])));
    assert(!result.review);
    assert.equal(result.changes[0].path, "Title/Badge");
    const duplicate = edit(title, rows => { rows[8]._name = "Badge"; });
    const conflict = compare(duplicate, edit(duplicate, rows => sale(rows[5])));
    assert(conflict.review && conflict.warnings.includes("structure"));
    assert.equal(conflict.changes[0].path, "Title/Badge [#2]");
    const repeated = compare(title, edit(title, rows => rows[2]._components.push({ __id__: 5 })));
    assert(repeated.review && repeated.warnings.includes("reference"));
});

test("Prefab diff: extra property changes, other components and file references require review", () => {
    for (const [field, change] of [
        ["_fontSize", rows => rows[5]._fontSize++],
        ["_color.a", rows => rows[5]._color.a--],
        ["_color.r", rows => { rows[5]._color.r = 256; }],
        ["_lpos.x", rows => rows[2]._lpos.x++],
        ["_color.b", rows => rows[17]._color.b++],
        ["_left", rows => rows[19]._left++],
        ["fileId", rows => { rows[6].fileId = "changed"; }],
        ["_enabled", rows => { delete rows[5]._enabled; }],
        ["custom._string", rows => { rows[5].custom._string = "SALE"; }],
    ]) {
        const initial = edit(title, rows => { rows[5].custom = { _string: "unchanged" }; });
        const result = compare(initial, edit(initial, rows => { sale(rows[5]); change(rows); }));
        assert(result.ok && result.review, field);
        assert(result.changes.some(row => row.kind === "other" && row.field === field), field);
    }
    const changed = compare(board, edit(board, rows => { rows[66]._spriteFrame.__uuid__ = "replacement"; }));
    assert(changed.review && changed.warnings.includes("reference"));
});

test("Prefab diff: bad references, cycles, row moves and unsupported types cannot pass as simple edits", () => {
    for (const change of [
        rows => { rows[5].node.__id__ = 8; },
        rows => { rows[2]._parent = null; },
        rows => { rows[7].asset.__id__ = 3; },
        rows => { rows[4].fileId = rows[6].fileId; },
        rows => { rows[5]._font = { __id__: 999 }; },
        rows => { rows[1]._children.push({ __id__: 1 }); },
        rows => { rows[1]._children[0] = { __id__: -1 }; },
        rows => { rows[1]._children[1].__id__ = 2; },
        rows => { rows[1]._components[0] = null; },
        rows => { rows[17].__type__ = "CustomComponent"; },
        rows => { rows.push({ __type__: "cc.Label" }); },
        rows => { rows.pop(); },
    ]) {
        const input = edit(title, change);
        const result = compare(input, edit(input, rows => sale(rows[5])));
        assert(result.review, String(change));
    }
    for (const mutate of [rows => rows[1]._children.reverse(), rows => rows[2]._components.reverse(),
        rows => { [rows[5], rows[12]] = [rows[12], rows[5]]; }]) {
        const result = compare(title, edit(title, mutate));
        assert(result.review && result.warnings.includes("structure"));
    }
    assert(compare(title, board).review);
});

test("Prefab diff: changed types, added keys, cross-node changes and key order require review", () => {
    for (const change of [
        rows => { rows[5].__type__ = "cc.Label.Fake"; },
        rows => { rows[5].__type__ = "cc.Sprite"; },
        rows => { rows[5]._color.extra = 1; },
        rows => { rows[5]._color.__type__ = "cc.Vec3"; },
        rows => { rows[5]._color._string = "SALE"; },
        rows => { rows[5].node.hidden = "extra"; },
        rows => { rows[5].constructor = { prototype: { _string: "SALE" } }; },
        rows => { rows[8]._active = false; },
        rows => { rows[5].node = { __id__: 9 }; },
        rows => { rows[5]._color = { a: 255, r: 255, g: 189, b: 57, __type__: "cc.Color" }; },
    ]) {
        const result = compare(title, edit(title, rows => { sale(rows[5]); change(rows); }));
        assert(result.review, String(change));
    }
    const changed = compare(title, edit(title, rows => { rows[5]._fontSize = "20"; }));
    assert.equal(changed.changes[0].before, "20");
    assert.equal(changed.changes[0].after, '"20"');
    assert(changed.review);
});

test("Prefab diff: hidden duplicate keys, formatting changes and malformed input are flagged", () => {
    const identical = compare(title, title);
    assert(identical.ok && identical.same && !identical.review && identical.total === 0);
    const duplicate = title.replace('"_string": "new"', '"_string":"ignore", "_string": "new"');
    for (const value of [duplicate, title + "\n", JSON.stringify(JSON.parse(title))]) {
        const result = compare(title, value);
        assert(!result.same && result.review && result.warnings.includes("format"));
    }
    for (const [input, reason] of [["{", "json"], [null, "json"], ["[]", "prefab"], ["{}", "prefab"],
        ['[{"__type__":"cc.Prefab","data":{"__id__":5}}]', "prefab"],
        ["[".repeat(10000), "limit"], ["[" + "0,".repeat(100001) + "0]", "limit"], ["x".repeat(MAX_CHARS + 1), "size"]]) {
        const result = compare(title, input);
        assert(!result.ok && result.review && !result.same);
        assert.equal(result.error, reason);
        assert.deepEqual(result.changes, []);
    }
});

test("Prefab diff: caps rows and field sizes, including late changes", () => {
    const input = edit(title, rows => { rows[2]._padding = Array(500).fill(0); });
    const result = compare(input, edit(input, rows => { rows[2]._padding.fill(1); sale(rows[5]); }));
    assert(result.review && result.truncated);
    assert.equal(result.total, 502);
    assert.equal(result.changes.length, 80);
    const big = compare(title, edit(title, rows => { rows[5]._string = '"\\[]'.repeat(6000); }));
    assert(big.review && big.truncated && big.changes[0].after.length <= 240);
});

test("Prefab diff: ordinary browser script works without DOM, networking or code generation", () => {
    const sandbox = { touched: false };
    vm.runInNewContext(fs.readFileSync(require.resolve("../../../docs/prefab-diff"), "utf8"), sandbox,
        { contextCodeGeneration: { strings: false, wasm: false } });
    const text = '<svg onload="globalThis.touched=true">[]</svg>\u202e';
    const value = edit(title, rows => { rows[5]._string = text; });
    const result = sandbox.PrefabDiff.compare(title, value);
    assert.equal(sandbox.PrefabDiff.MAX_CHARS, MAX_CHARS);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), compare(title, value));
    assert.equal(result.changes[0].after, text.replace("\u202e", "\\u202e"));
    assert.equal(sandbox.touched, false);
});
