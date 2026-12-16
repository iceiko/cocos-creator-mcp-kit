"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { readSnapshot, changedAssets } = require("../../../skills/cocos-asset-impact/scripts/git-snapshot.cjs");

function fixture(t, nested = false) {
    const temp = fs.realpathSync.native(os.tmpdir());
    const root = fs.mkdtempSync(path.join(temp, "cocos-git-"));
    t.after(() => {
        assert.equal(path.dirname(root), temp);
        assert.equal(fs.realpathSync.native(root), root);
        fs.rmSync(root, { recursive: true, maxRetries: 3 });
    });
    const project = nested ? path.join(root, "games", "天空 工程") : root;
    fs.mkdirSync(path.join(project, "assets"), { recursive: true });
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
    Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
    function git(...args) {
        return execFileSync("git", ["-C", root, "-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args],
            { env, windowsHide: true, encoding: "utf8" }).trim();
    }
    function put(name, content) {
        fs.writeFileSync(path.join(project, name), content);
    }
    function commit() {
        git("add", "--all");
        git("commit", "-qm", "fixture");
        return git("rev-parse", "HEAD");
    }
    function stage(mode, name, text) {
        put("blob", text);
        const id = git("hash-object", "-w", "--no-filters", "blob");
        fs.unlinkSync(path.join(project, "blob"));
        git("update-index", "--add", "--cacheinfo", `${mode},${id},${name}`);
    }
    git("init", "-q");
    put("package.json", JSON.stringify({ creator: { version: "3.8.8" } }));
    put("assets/界面 A.png", Buffer.from([255, 1, 2]));
    put("assets/界面 A.png.meta", JSON.stringify({ uuid: "image", subMetas: { frame: { uuid: "image@frame" } } }));
    put("assets/Board.prefab.meta", JSON.stringify({ uuid: "board" }));
    put("assets/Board.prefab", JSON.stringify([{ __type__: "cc.Prefab" },
        { __type__: "cc.Sprite", _spriteFrame: { __uuid__: "image@frame" } }]));
    put("assets/Scene.scene", JSON.stringify([{ __type__: "cc.SceneAsset" },
        { __type__: "cc.PrefabInfo", asset: { __uuid__: "board" } }]));
    if (nested) {
        fs.mkdirSync(path.join(root, "assets"));
        fs.writeFileSync(path.join(root, "assets/other.scene"), Buffer.from([255]));
        fs.writeFileSync(path.join(root, "package.json"), "{}");
    }
    return { root, project, git, put, stage, commit, base: commit() };
}

test("Git reads a nested project's committed documents and IDs, leaving changes and the index intact", async t => {
    const { root, project, git, put, base, commit } = fixture(t, true);
    const old = "assets/界面 A.png";
    const id = git("rev-parse", `${base}:games/天空 工程/${old}`);
    fs.renameSync(path.join(project, old), path.join(project, "assets/B.png"));
    fs.writeFileSync(path.join(root, "assets/other.scene"), "[]");
    const head = commit();
    put("assets/Board.prefab", "[]");
    put("package.json", "{}");
    const index = path.join(root, ".git/index");
    const before = fs.readFileSync(index);
    const snapshot = await readSnapshot(project, "HEAD~1");
    assert.equal(snapshot.ref, base);
    assert.equal(snapshot.files.size, 5);
    assert.equal(snapshot.files.get(old), id);
    const trace = snapshot.index.trace(old);
    assert.equal(trace.direct[0].field, "_spriteFrame");
    assert.equal(trace.indirect[0].path, "assets/Scene.scene");
    assert.deepEqual(await changedAssets(project, base, head), ["assets/B.png", old]);
    assert.deepEqual(await changedAssets(project, head), ["assets/Board.prefab"]);
    assert.deepEqual(fs.readFileSync(index), before);
    assert.equal(fs.readFileSync(path.join(project, "package.json"), "utf8"), "{}");
});

test("Git returns net staged, unstaged and untracked paths, respecting ignores and restored files", async t => {
    const { root, git, put, base } = fixture(t);
    const original = fs.readFileSync(path.join(root, "assets/Board.prefab"));
    put("assets/Board.prefab", "[]");
    put("assets/added.txt", "staged");
    git("add", "assets");
    put("assets/Board.prefab", original);
    put("assets/界面 A.png", "changed");
    put("assets/-- 带 空格.txt", "new");
    put("assets/ignored.txt", "ignored");
    put(".gitignore", "assets/ignored.txt\n");
    assert.deepEqual(await changedAssets(root, base, ""), ["assets/-- 带 空格.txt", "assets/added.txt", "assets/界面 A.png"]);
    assert.deepEqual(await changedAssets(root, base, "HEAD"), []);
});

test("Git avoids configured clean, textconv, external diff and filesystem monitor helpers", async t => {
    const { root, git, put, base } = fixture(t);
    put(".gitattributes", "*.png filter=example diff=example\n");
    put("assets/界面 A.png", Buffer.from([255, 3, 4]));
    const older = new Date(Date.now() - 30000);
    fs.utimesSync(path.join(root, "assets/界面 A.png"), older, older);
    const command = "echo unexpected >> git-helper-ran";
    for (const key of ["diff.example.textconv", "diff.external", "filter.example.clean", "filter.example.process", "core.fsmonitor"]) {
        git("config", key, command);
    }
    git("config", "filter.example.required", "true");
    assert.equal((await readSnapshot(root, base)).ref, base);
    assert.deepEqual(await changedAssets(root, base), ["assets/界面 A.png"]);
    assert.equal(fs.existsSync(path.join(root, "git-helper-ran")), false);
});

test("Git reports missing history, unsupported projects and invalid refs", async t => {
    const { root, put, commit, base } = fixture(t);
    await assert.rejects(readSnapshot(root, "HEAD^"), /commit unavailable/);
    for (const ref of ["--help", "HEAD:assets", "HEAD...other", "HEAD\n", "--output=out"]) {
        await assert.rejects(readSnapshot(root, ref), /Invalid Git ref/);
    }
    await assert.rejects(changedAssets(root, base, "--help"), /Invalid Git ref/);
    await assert.rejects(readSnapshot(root, base, { throwIfCancelled() { throw Error("cancelled"); } }), /cancelled/);
    put("package.json", JSON.stringify({ creator: { version: "3.8.7" } }));
    await assert.rejects(readSnapshot(root, commit()), /Unsupported.*3\.8\.8/);
    fs.renameSync(path.join(root, ".git"), path.join(root, "saved-git"));
    await assert.rejects(readSnapshot(root, "HEAD"), /Git working tree/);
});

test("Git rejects symlinks and ambiguous committed names without checking out the tree", async t => {
    const { root, git, stage, base } = fixture(t);
    stage("120000", "assets/link.meta", "../package.json");
    git("commit", "-qm", "link");
    await assert.rejects(readSnapshot(root, "HEAD"), /symbolic link/);
    await assert.rejects(changedAssets(root, base, "HEAD"), /symbolic link/);
    git("update-index", "--force-remove", "assets/link.meta");
    git("config", "core.ignorecase", "false");
    stage("100644", "assets/board.prefab", "[]");
    git("commit", "-qm", "case collision");
    await assert.rejects(readSnapshot(root, "HEAD"), /Ambiguous Git paths/);
});

test("Git rejects non-UTF-8 and oversized serialized documents", async t => {
    const { root, put, commit } = fixture(t);
    put("assets/broken.scene", Buffer.from([255, 254]));
    await assert.rejects(readSnapshot(root, commit()), /Invalid UTF-8.*broken.scene/);
    put("assets/broken.scene", Buffer.alloc(32 * 1024 * 1024 + 1));
    await assert.rejects(readSnapshot(root, commit()), /exceeds 32 MiB/);
});
