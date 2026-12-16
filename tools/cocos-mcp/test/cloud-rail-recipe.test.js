"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { resolveEngineRoot } = require("../headless/engine");
const { PROJECT_ROOT, makeProject, startDaemon } = require("./support");

const guide = fs.readFileSync(path.join(PROJECT_ROOT, "docs/workflows.md"), "utf8");
const recipe = guide.split('<a id="verify"></a>')[1];
const edit = JSON.parse(recipe.match(/^cocos_edit (\{.+\})$/m)[1]);
const queries = Array.from(recipe.matchAll(/^cocos_query (\{.+\})$/gm), match => JSON.parse(match[1]));
const labels = queries.filter(query => query.kind === "node");

test("the ticket recipe previews the source and reads text and color from both badges in both files", () => {
    assert.equal(edit.dryRun, true);
    assert.equal(edit.target, "db://assets/Board.prefab");
    const paths = labels.map(query => `${query.target}#${query.node}`);
    assert.deepEqual(paths.sort(), [
        "db://assets/Board.prefab#Board/Gifts/Badge",
        "db://assets/Board.prefab#Board/Tickets/Badge",
        "db://assets/CloudRail.scene#Canvas/Board/Gifts/Badge",
        "db://assets/CloudRail.scene#Canvas/Board/Tickets/Badge",
    ]);
    for (const query of labels) {
        assert.deepEqual(query.components, ["cc.Label"]);
        assert.deepEqual(query.props.toSorted(), ["color", "string"]);
    }
});

test("the documented queries catch a scene text override even when the Prefab and link pass", { timeout: 90000 }, async t => {
    let engine;
    try {
        engine = resolveEngineRoot(PROJECT_ROOT).root;
    } catch (error) {
        return t.skip(error.message);
    }

    const project = makeProject();
    const asset = name => path.join(project, "assets", name);
    t.after(() => {
        assert.equal(fs.realpathSync.native(project), project);
        assert.equal(path.dirname(project), fs.realpathSync.native(os.tmpdir()));
        assert.match(path.basename(project), /^cocos-mcp-test-[a-zA-Z0-9]{6}$/);
        fs.rmSync(project, { recursive: true, maxRetries: 5 });
    });
    for (const name of ["Board.prefab", "CloudRail.scene", "cloud-rail.png"]) {
        for (const file of [name, `${name}.meta`]) {
            fs.copyFileSync(path.join(PROJECT_ROOT, "examples/cloud-rail/assets", file), asset(file));
        }
    }

    // Pin only the ticket text at its initial value. The instance still inherits the source color.
    const prefab = JSON.parse(fs.readFileSync(asset("Board.prefab")));
    const badge = prefab.find(item => item._name === "Badge" && prefab[item._parent.__id__]._name === "Tickets");
    const label = badge._components.map(ref => prefab[ref.__id__]).find(item => item.__type__ === "cc.Label");
    const scene = JSON.parse(fs.readFileSync(asset("CloudRail.scene")));
    const instance = scene.find(item => item.__type__ === "cc.PrefabInstance");
    const targetInfo = { __id__: scene.length };
    scene.push({ __type__: "cc.TargetInfo", localID: [prefab[label.__prefab.__id__].fileId] });
    instance.propertyOverrides.push({ __id__: scene.length });
    scene.push({ __type__: "CCPropertyOverrideInfo", targetInfo, propertyPath: ["_string"], value: "NEW" });
    const originalScene = JSON.stringify(scene, null, 2);
    fs.writeFileSync(asset("CloudRail.scene"), originalScene);

    const { daemon, front, call } = await startDaemon(project, { headless: { env: { COCOS_MCP_ENGINE_ROOT: engine } } });
    async function invoke(name, args) {
        const result = await call(name, { ...args, waitMs: 55000 });
        assert.equal(result.ok, true, result.error?.message);
        return result.result;
    }
    try {
        const dry = await invoke("cocos_edit", edit);
        assert.equal(dry.saved, false);
        assert.match(dry.sourceSha256, /^[a-f0-9]{64}$/);
        const saved = await invoke("cocos_edit", { ...edit, dryRun: false, expectedSha256: dry.sourceSha256 });
        assert.equal(saved.saved, true);
        const tree = await invoke("cocos_query", queries.find(query => query.kind === "tree"));
        assert.equal(tree.nodes.find(node => node.path === "Canvas/Board").prefab, saved.target.uuid);
        const check = await invoke("cocos_query", queries.find(query => query.kind === "check"));
        assert.equal(check.resave, "identical");
        assert.equal(check.ok, true);
        const actual = {};
        for (const query of labels) {
            const node = await invoke("cocos_query", query);
            const { string, color } = node.components.find(item => item.type === "cc.Label").props;
            actual[query.node] = [string, color.r, color.g, color.b, color.a];
        }
        assert.deepEqual(actual, {
            "Board/Tickets/Badge": ["SALE", 255, 189, 57, 255],
            "Canvas/Board/Tickets/Badge": ["NEW", 255, 189, 57, 255],
            "Board/Gifts/Badge": ["NEW", 136, 238, 219, 255],
            "Canvas/Board/Gifts/Badge": ["NEW", 136, 238, 219, 255],
        });
        assert.equal(fs.readFileSync(asset("CloudRail.scene"), "utf8"), originalScene);
    } finally {
        front.peer.close();
        await daemon.stop("test");
    }
});
