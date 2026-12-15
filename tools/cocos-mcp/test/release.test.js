"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const scripts = path.resolve(__dirname, "../../../scripts");
const checksum = (data) => createHash("sha256").update(data).digest("hex");

function invoke(dir, ...args) {
    return spawnSync(process.execPath, [path.join(dir, "release.js"), ...args], {
        encoding: "utf8", timeout: 30000,
    });
}

const list = invoke(scripts, "--list");
const missingPython = list.stderr?.includes("Install Python 3");
if (!missingPython) assert.equal(list.status, 0, list.stderr || String(list.error));
const manifest = missingPython ? null : JSON.parse(list.stdout);
const options = { skip: missingPython && "Python 3 required for packaging tests" };

function sample(t) {
    const temp = fs.realpathSync(os.tmpdir());
    const dir = fs.mkdtempSync(path.join(temp, "prefab-proof-release-"));
    t.after(() => {
        assert.equal(path.dirname(fs.realpathSync(dir)), temp);
        assert.match(path.basename(dir), /^prefab-proof-release-[\w-]+$/);
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const file = (name) => path.join(dir, name);
    const write = (name, data = `test ${name}\n`) => {
        fs.mkdirSync(path.dirname(file(name)), { recursive: true });
        fs.writeFileSync(file(name), data);
    };
    for (const script of ["release.js", "release.py"]) {
        write(`scripts/${script}`, fs.readFileSync(path.join(scripts, script)));
    }
    for (const name of manifest.required) write(name);
    write("package.json", JSON.stringify({ name: "sample", version: "1.2.3" }));
    const run = (...args) => invoke(file("scripts"), ...args);
    const succeeds = (...args) => {
        const res = run(...args);
        assert.equal(res.status, 0, res.stderr || String(res.error));
    };
    const fails = (expected, ...args) => {
        const res = run(...args);
        assert.notEqual(res.status, 0);
        assert.match(res.stderr, expected);
    };
    return { file, write, succeeds, fails };
}

// Independently read the stored entries, without the packager's ZIP implementation.
function readArchive(filename) {
    const archive = fs.readFileSync(filename);
    const entries = new Map();
    let offset = 0;
    while (archive.readUInt32LE(offset) === 0x04034b50) {
        assert.equal(archive.readUInt16LE(offset + 8), 0, "expected an uncompressed ZIP entry");
        const size = archive.readUInt32LE(offset + 18);
        const nameLength = archive.readUInt16LE(offset + 26);
        const extraLength = archive.readUInt16LE(offset + 28);
        const name = archive.toString("utf8", offset + 30, offset + 30 + nameLength);
        assert.ok(!entries.has(name), `duplicate ZIP entry ${name}`);
        offset += 30 + nameLength + extraLength;
        entries.set(name, archive.subarray(offset, offset + size));
        offset += size;
    }
    assert.equal(archive.readUInt32LE(offset), 0x02014b50, "missing central directory");
    const hashes = [...entries].filter(([name]) => name !== "SHA256SUMS");
    const lines = hashes.map(([name, data]) => `${checksum(data)}  ${name}\n`).join("");
    assert.equal(entries.get("SHA256SUMS").toString(), lines);
    assert.equal(fs.readFileSync(`${filename}.sha256`, "utf8"), `${checksum(archive)}  ${path.basename(filename)}\n`);
    return entries;
}

test("release: only a private preview can omit the license, unknown files stay out", options, (t) => {
    const { file, write, succeeds, fails } = sample(t);
    write(".env");
    write("docs/media/private.png");
    write("tools/cocos-mcp/lib/local-only.js");
    write("tools/cocos-mcp/test/fixtures/headless-project/private.json");
    fails(/root LICENSE/);
    assert.ok(!fs.existsSync(file("build/releases")));
    succeeds("--preview");
    const entries = readArchive(file("build/releases/sample-1.2.3-preview.zip"));
    assert.deepEqual([...entries.keys()], [...manifest.required, "PREVIEW.txt", "SHA256SUMS"].sort());
    assert.equal([...entries.keys()].filter((name) => name.includes("test/fixtures/")).length, 10);
    assert.equal([...entries.keys()].filter((name) => name.startsWith("extensions/")).length, 5);
});

test("release: identical inputs give identical ZIPs, changed ZIP or checksum fails verification", options, (t) => {
    const { file, write, succeeds, fails } = sample(t);
    write("LICENSE", "Test fixture license\n");
    const extras = manifest.optionalGroups.flat();
    for (const name of extras) write(name);
    write("examples/cloud-rail/assets/unlisted.png");
    const dir = file("local staging");
    succeeds("--out", dir);
    const archive = path.join(dir, "sample-1.2.3.zip");
    const expected = [...manifest.required, ...extras, "LICENSE", "SHA256SUMS"].sort();
    assert.deepEqual([...readArchive(archive).keys()], expected);
    fs.utimesSync(file("README.md"), 123456, 123456);
    succeeds("--check", archive);
    succeeds("--out", file("other"));
    assert.deepEqual(fs.readFileSync(file("other/sample-1.2.3.zip")), fs.readFileSync(archive));
    fs.writeFileSync(`${archive}.sha256`, "changed");
    fails(/Checksum mismatch/, "--check", archive);
    fs.appendFileSync(archive, "changed");
    fails(/ZIP does not match/, "--check", archive);
    fails(/different contents/, "--out", dir);
});

test("release: missing files and linked source directories stop packaging", options, (t) => {
    const { file, write, fails } = sample(t);
    write("LICENSE");
    write("examples/cloud-rail/package.json");
    fails(/Incomplete release group.*CloudRail\.scene/);
    fs.unlinkSync(file("scripts/verify.js"));
    fails(/Missing release input.*verify\.js/);
    write("scripts/verify.js");
    fs.mkdirSync(file("local"));
    fs.symlinkSync(file("local"), file("docs/media"), process.platform === "win32" ? "junction" : "dir");
    fails(/Linked release input.*docs/);
});
