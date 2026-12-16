"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { gunzipSync } = require("node:zlib");

const root = path.resolve(__dirname, "../../..");
const manifest = "tools/cocos-mcp/lib/installation.json";
const cli = "tools/cocos-mcp/cli.js";
const candidates = process.platform === "win32" ? [["py", "-3"], ["python"], ["python3"]] : [["python3"], ["python"]];
const python = candidates.find(([cmd, ...args]) => spawnSync(cmd, [...args, "--version"]).status === 0);
const options = { skip: !python && "Python 3 required for packaging tests" };

function fixture(t) {
    const temp = fs.realpathSync.native(os.tmpdir());
    const dir = fs.mkdtempSync(path.join(temp, "kit-pack-"));
    t.after(() => {
        assert.equal(fs.realpathSync.native(dir), dir);
        assert.equal(path.dirname(dir), temp);
        fs.rmSync(dir, { recursive: true, maxRetries: 3 });
    });
    const file = name => path.join(dir, name);
    function run(script, ...args) {
        const result = spawnSync(python[0], [...python.slice(1), "-B", "-X", "utf8", `scripts/${script}.py`, ...args], {
            cwd: dir, encoding: "utf8", timeout: 30000, windowsHide: true,
        });
        if (result.error) throw result.error;
        if (result.status !== 0) throw Error(result.stderr);
        return result.stdout;
    }
    function copy(name) {
        fs.mkdirSync(path.dirname(file(name)), { recursive: true });
        fs.copyFileSync(path.join(root, name), file(name));
    }
    for (const name of ["release", "bundle", "connect-package"]) copy(`scripts/${name}.py`);
    const { required, license } = JSON.parse(run("release", "--list"));
    for (const name of [license, ...required]) copy(name);
    const { name, version } = JSON.parse(fs.readFileSync(file("package.json")));
    const source = file(`build/releases/${name}-${version}.zip`);
    const install = JSON.parse(fs.readFileSync(file(manifest)));
    const pack = (...args) => run("connect-package", ...args);
    return { run, file, source, install, pack };
}

// Independently check each ustar entry, including executable permissions.
function inspect(data, file) {
    const tar = gunzipSync(data);
    const names = [];
    let start = 0;
    while (tar[start]) {
        const field = (offset, length) => tar.toString("utf8", start + offset, start + offset + length).split("\0")[0];
        const name = field(0, 100);
        assert.match(name, /^package\//);
        const relative = name.slice("package/".length);
        const size = parseInt(field(124, 12), 8);
        assert.equal(field(257, 6), "ustar");
        assert.equal(field(156, 1), "0");
        assert.equal(parseInt(field(136, 12), 8), 0);
        assert.equal(parseInt(field(100, 8), 8), relative === cli ? 0o755 : 0o644);
        const bytes = tar.subarray(start + 512, start + 512 + size);
        assert.deepEqual(bytes, fs.readFileSync(file(relative)));
        names.push(relative);
        start += 512 + Math.ceil(size / 512) * 512;
    }
    assert.ok(tar.length - start >= 1024 && tar.subarray(start).every(byte => byte === 0));
    return names;
}

test("connect package matches the released runtime and reproduces across output directories", options, t => {
    const { run, file, source, install, pack } = fixture(t);
    run("release");
    pack();
    pack(source, "--out", "second build");
    const data = fs.readFileSync(file("build/connect/kit.tgz"));
    const checksum = createHash("sha256").update(data).digest("hex");
    assert.deepEqual(inspect(data, file), install.sort());
    assert.deepEqual(fs.readFileSync(file("second build/kit.tgz")), data);
    assert.equal(fs.readFileSync(file("second build/kit.tgz.sha256"), "utf8"), `${checksum}  kit.tgz\n`);
    fs.writeFileSync(file("second build/kit.tgz.sha256"), "keep");
    assert.throws(() => pack(source, "--out", "second build"), /different contents/);
    assert.equal(fs.readFileSync(file("second build/kit.tgz.sha256"), "utf8"), "keep");
});

test("connect package rejects previews, mismatched snapshots and unreviewed installation lists", options, t => {
    const { run, file, source, install, pack } = fixture(t);
    run("release", "--preview");
    assert.throws(() => pack(source.replace(/\.zip$/, "-preview.zip")), /formal ZIP/);
    run("release");
    fs.appendFileSync(file(cli), "\n");
    assert.throws(() => pack(), /differs.*cli\.js/);
    for (const invalid of [install.slice(1), [...install, manifest], [...install, "../unlisted.txt"]]) {
        fs.writeFileSync(file(manifest), JSON.stringify(invalid));
        assert.throws(() => pack(), /installation\.json must list/);
    }
    assert.equal(fs.existsSync(file("build/connect/kit.tgz")), false);
});
