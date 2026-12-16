"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const script = require.resolve("../../../skills/cocos-asset-impact/scripts/trace.cjs");
const { review } = require(script);

const image = "assets/cloud-rail.png";
const meta = `${image}.meta`;
const board = "assets/Board.prefab";
const scene = "assets/CloudRail.scene";

function fixture(t) {
    const tmp = fs.realpathSync.native(os.tmpdir());
    const project = fs.mkdtempSync(path.join(tmp, "cocos-review-"));
    t.after(() => {
        assert.equal(path.dirname(project), tmp);
        assert.equal(fs.realpathSync.native(project), project);
        fs.rmSync(project, { recursive: true, maxRetries: 3 });
    });
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
    Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });
    function git(...args) {
        return execFileSync("git", ["-C", project, "-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args],
            { env, windowsHide: true, encoding: "utf8" }).trim();
    }
    function commit() {
        git("add", "--all");
        git("commit", "-qm", "回归样例");
        return git("rev-parse", "HEAD");
    }
    const file = name => path.join(project, name);
    const read = name => fs.readFileSync(file(name), "utf8");
    const put = (name, text) => fs.writeFileSync(file(name), text);
    const compare = params => review(project, { base: "HEAD", ...params });
    fs.mkdirSync(file("assets"));
    for (const name of [image, meta, board, `${board}.meta`, scene, `${scene}.meta`, "package.json"]) {
        fs.copyFileSync(path.resolve(__dirname, "../../../examples/cloud-rail", name), file(name));
    }
    git("init", "-q");
    return { project, git, commit, file, read, put, compare, base: commit() };
}

test("a regenerated .meta can have zero matches while the old frame still reaches a renamed scene node", async t => {
    const { project, git, read, put, compare, base } = fixture(t);
    const old = JSON.parse(read(meta)).uuid;
    put(meta, read(meta).replaceAll(old, "eeea3911-578c-49b8-b546-09210a87a20c"));
    git("add", "--", meta);
    put(scene, read(scene).replace('"Board"', '"看板"'));
    const status = git("status", "--porcelain");
    const result = await compare({ lang: "zh" });
    assert.equal(result.base, base);
    assert.equal(result.total, 1);
    const [item] = result.items;
    assert.deepEqual(item.flags, ["uuid-change"]);
    assert.equal(item.after.direct.length, 0);
    assert.equal(item.before.indirect[0].node, "Canvas/Board");
    assert.equal(item.stale.indirect[0].node, "Canvas/看板");
    assert.equal(item.stale.direct[0].uuid, `${old}@f9941`);
    assert.match(result.markdown, /^### .*Canvas\/看板.*旧 UUID 残留/);
    assert.match(result.markdown, /旧版.*Canvas\/Board/);
    const cli = JSON.parse(execFileSync(process.execPath, [script, "--project", project, "--base", "HEAD", "--json"], { windowsHide: true }));
    assert.deepEqual(cli.items, JSON.parse(JSON.stringify(result.items)));
    assert.equal(git("status", "--porcelain"), status);
});

test("compare only the specified commits for a subasset UUID change and ignore later repairs", async t => {
    const { commit, read, put, compare, base } = fixture(t);
    put(meta, read(meta).replaceAll("f9941", "fa988"));
    const head = commit();
    put(board, read(board).replaceAll("f9941", "fa988"));
    const committed = await compare({ base: "HEAD^", head: "HEAD" });
    assert.equal(committed.base, base);
    assert.equal(committed.head, head);
    assert.equal(committed.items[0].stale.direct.length, 1);
    assert.equal(committed.markdown.match(/^- \[ \]/gm).length, 1);
    const [fixed] = (await compare({ base })).items;
    assert.equal(fixed.stale, undefined);
    assert.match(fixed.after.direct[0].uuid, /@fa988$/);
    assert.deepEqual(fixed.flags, ["uuid-change"]);
});

test("missing files, a full deletion and a move keeping UUIDs produce distinct evidence", async t => {
    const { file, read, put, compare } = fixture(t);
    const renamed = "assets/新 图.png";
    const previous = read(meta);
    const bytes = fs.readFileSync(file(image));
    fs.unlinkSync(file(image));
    const [missing] = (await compare()).items;
    assert.equal(missing.state, "deleted");
    assert.deepEqual(missing.flags, ["head-file"]);
    assert.equal(missing.stale.indirect[0].path, scene);
    fs.unlinkSync(file(meta));
    const [deleted] = (await compare()).items;
    assert.equal(deleted.after, undefined);
    assert.equal(deleted.stale.direct[0].path, board);
    put(renamed, bytes);
    put(`${renamed}.meta`, previous);
    const moved = await compare();
    assert.equal(moved.total, 2);
    assert.deepEqual(moved.items[0].flags, ["moved"]);
    assert.equal(moved.items[0].stale, undefined);
    assert.equal(moved.items[1].state, "added");
    assert.equal(moved.items[1].after.indirect[0].node, "Canvas/Board");
});

test("untracked metadata, collisions and invalid files cannot silently produce a clean scan", async t => {
    const { read, put, compare } = fixture(t);
    assert.equal((await compare()).total, 0);
    put("assets/extra.png.meta", read(meta));
    const [added] = (await compare()).items;
    assert.equal(added.state, "added");
    assert.ok(added.flags.includes("ambiguous"));
    assert.ok(added.flags.includes("head-file"));
    put(meta, "{");
    const invalid = await compare({ asset: image });
    assert.ok(invalid.items[0].flags.includes("head-meta"));
    assert.match(invalid.markdown, /Partial scan/);
    await assert.rejects(compare({ asset: "extra.png" }), /full assets/);
});

test("truncated reports can be narrowed by asset, including paths beyond the first 50", async t => {
    const { project, put, compare } = fixture(t);
    for (let n = 0; n < 50; n++) put(`assets/${n}.webp`, "new");
    put(image, "changed");
    const large = await compare();
    assert.equal(large.total, 51);
    assert.equal(large.items.length, 50);
    assert.equal(large.truncated, true);
    assert.match(large.markdown, /Showing 8 of 51/);
    const one = await compare({ asset: `db://${meta}`, limit: 1 });
    assert.equal(one.total, 1);
    assert.equal(one.items[0].path, image);
    assert.equal(one.truncated, true);
    assert.match(one.markdown, /Partial scan/);
    await assert.rejects(review(project, { head: "HEAD" }), /--base/);
    await assert.rejects(review(project, { asset: image, lang: "xx" }), /--lang/);
});
