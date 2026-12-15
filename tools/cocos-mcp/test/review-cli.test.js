"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { compare } = require("../../../docs/prefab-diff.js");

const script = path.resolve(__dirname, "../../../scripts/review.js");
const board = path.resolve(__dirname, "../../../examples/cloud-rail/assets/Board.prefab");
const original = fs.readFileSync(board, "utf8");

function temporaryFile(t, contents) {
    const file = path.join(os.tmpdir(), `review 对比 ${crypto.randomUUID()}.prefab`);
    fs.writeFileSync(file, contents, { flag: "wx" });
    t.after(() => fs.unlinkSync(file));
    return file;
}

function run(status, ...args) {
    const result = spawnSync(process.execPath, [script, ...args], {
        encoding: "utf8", cwd: os.tmpdir(), windowsHide: true,
    });
    assert.equal(result.status, status, result.stderr);
    if (args.includes("--json") || !status) assert.equal(result.stderr, "");
    return result;
}

test("review prints the node, text and color and preserves the shared JSON result and both inputs", (t) => {
    const data = JSON.parse(original);
    const label = data.find(row => row.__type__ === "cc.Label" && data[row.node.__id__]._name === "Badge");
    label._string = "SALE";
    Object.assign(label._color, { r: 255, g: 189, b: 57 });
    const edited = JSON.stringify(data, null, 2);
    const before = temporaryFile(t, original);
    const after = temporaryFile(t, edited);
    const { stdout } = run(0, before, after);
    assert.match(stdout, /Board\/Tickets\/Badge.*cc\.Label\._string.*"NEW" -> "SALE"/);
    assert.match(stdout, /Board\/Tickets\/Badge.*cc\.Label\._color.*#88eedb -> #ffbd39/);
    assert.ok(!stdout.includes(os.tmpdir()));
    assert.deepEqual(JSON.parse(run(0, before, after, "--json").stdout), compare(original, edited));
    assert.equal(fs.readFileSync(before, "utf8"), original);
    assert.equal(fs.readFileSync(after, "utf8"), edited);
});

test("review returns 1 even when manual review only concerns formatting", (t) => {
    const changed = temporaryFile(t, original + "\n");
    assert.match(run(1, board, changed).stdout, /Manual review required/);
    const report = JSON.parse(run(1, "--json", board, changed).stdout);
    assert.deepEqual(report, compare(original, original + "\n"));
    assert.equal(report.review, true);
});

test("review measures UTF-8 bytes before decoding and rejects malformed UTF-8", (t) => {
    const limit = 2 * 1024 * 1024;
    const padded = original.padEnd(original.length + limit - Buffer.byteLength(original));
    const exact = temporaryFile(t, padded);
    assert.equal(JSON.parse(run(1, board, exact, "--json").stdout).ok, true);
    const large = temporaryFile(t, padded.slice(0, -2) + "中");
    const invalid = temporaryFile(t, Buffer.from([0xc3, 0x28]));
    for (const [file, error] of [[large, "size"], [invalid, "utf8"]]) {
        const report = JSON.parse(run(2, board, file, "--json").stdout);
        assert.equal(report.ok, false);
        assert.equal(report.input, "after");
        assert.equal(report.error, error);
    }
});

test("review explains usage and keeps filenames, file contents and stack traces out of errors", (t) => {
    assert.match(run(0, "--help").stdout, /before\.prefab after\.prefab/);
    assert.equal(JSON.parse(run(2, "--json", "--unsupported").stdout).error, "usage");
    const bad = temporaryFile(t, "{private-fragment");
    const missing = bad + ".missing";
    for (const [file, error] of [[missing, "read"], [os.tmpdir(), "read"], [bad, "json"]]) {
        const { stdout, stderr } = run(2, file, board);
        assert.equal(stdout, "");
        assert.ok(stderr.length > 0 && !stderr.includes(os.tmpdir()));
        assert.doesNotMatch(stderr, /private-fragment|\bat Object\b/);
        const json = run(2, file, board, "--json").stdout;
        assert.equal(JSON.parse(json).error, error);
        assert.ok(!json.includes("private-fragment") && !json.includes(".prefab"));
    }
});
