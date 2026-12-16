"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { setImmediate } = require("node:timers/promises");
const vm = require("node:vm");

// Run the shipped reader and page handlers. Only model the controls and outputs used by the tests.
const docs = path.resolve(__dirname, "../../../docs");
const scripts = ["impact-data.js", "impact.js"].map((filename) =>
    new vm.Script(fs.readFileSync(path.join(docs, filename), "utf8"), { filename }));

function explorer() {
    const element = () => ({
        dataset: {}, value: "", children: [],
        setAttribute(key, value) { this[key] = value; },
        replaceChildren(...children) { this.children = children; this.textContent = ""; },
        append(...children) { this.children.push(...children); }, querySelector() { return null; },
    });
    const elements = {};
    const document = {
        documentElement: { dataset: { lang: "en" } },
        getElementById: (id) => elements[id] ??= element(),
        createElement: element,
    };
    const context = vm.createContext({ document, location: { protocol: "file:", search: "" }, URLSearchParams, TextDecoder, clearTimeout });
    for (const script of scripts) script.runInContext(context);
    const picker = elements.folder;
    picker.click = () => {};
    picker.files = [];
    const choose = (...files) => {
        elements.choose.onclick();
        picker.files = files;
        picker.onchange();
        // The page starts an async read from a synchronous change handler.
        return setImmediate();
    };
    return { elements, choose, document };
}

function file(webkitRelativePath) {
    const data = new File([JSON.stringify({ uuid: webkitRelativePath })], path.basename(webkitRelativePath));
    return Object.assign(data, { webkitRelativePath });
}

test("the Cloud Rail setup link stays with the built-in image, even for a local file of the same name", async () => {
    const { elements, choose } = explorer();
    assert.equal(elements.sampleMcp.hidden, false);
    assert.equal(elements.sampleMcp.href, "index.html?project=sample#connect");
    elements.language.onclick(new Event("click", { cancelable: true }));
    assert.equal(elements.sampleMcp.href, "zh/index.html?project=sample#connect");
    elements.search.value = "Board.prefab";
    elements.search.oninput();
    assert.equal(elements.sampleMcp.hidden, true);
    await choose(file("assets/cloud-rail.png.meta"));
    assert.equal(elements.target.textContent, "assets/cloud-rail.png");
    assert.equal(elements.sampleMcp.hidden, true);
    elements.sample.onclick();
    assert.equal(elements.sampleMcp.hidden, false);
});

test("checklist preview belongs to one selection and flags an image missing from a local folder", async () => {
    const { elements, choose } = explorer();
    const details = elements.checklistDetails;
    const preview = elements.checklist;
    assert.equal(preview.textContent, "");
    details.open = true;
    details.ontoggle();
    assert.match(preview.textContent, /Canvas\/Board/);
    await choose(file("assets/card.png.meta"));
    assert.equal(preview.textContent, "");
    assert.equal(details.open, false);
    details.open = true;
    details.ontoggle();
    assert.match(preview.textContent, /Check the current file/);
    assert.doesNotMatch(preview.textContent, /Canvas\/Board/);
    assert.equal(elements.sharePaths.checked, false);
    elements.search.value = "empty";
    elements.search.oninput();
    assert.equal(details.hidden, true);
    assert.equal(preview.textContent, "");
});

test("the retest summary follows the current asset and clears the scene on empty results", async () => {
    const { elements, choose } = explorer();
    assert.match(elements.retest.textContent, /cloud-rail\.png/);
    assert.equal(elements.retest.children[0].textContent, "CloudRail.scene → Canvas/Board");
    elements.search.value = "Board.prefab";
    elements.search.oninput();
    assert.match(elements.retest.textContent, /Board\.prefab/);
    assert.equal(elements.retest.children[0].textContent, "CloudRail.scene → Canvas/Board");
    elements.search.value = "CloudRail.scene";
    elements.search.oninput();
    assert.match(elements.retest.textContent, /No scene/);
    assert.equal(elements.retest.children.length, 0);
    await choose();
    assert.equal(elements.retest.hidden, true);
    assert.equal(elements.retest.textContent, "");
});

test("the Cloud Rail handoff gives an assistant enough saved evidence without a tool installation", () => {
    const { elements } = explorer();
    const prompt = elements.prompt.textContent;
    for (const term of ["Cloud Rail", "assets/cloud-rail.png", "Board.prefab", "CloudRail.scene", "Canvas/Board", "cc.Sprite._spriteFrame"]) {
        assert.ok(prompt.includes(term), term);
    }
    assert.doesNotMatch(prompt, /94a8c257|d14c13aa/);
    assert.equal(elements.sharePaths.checked, true);
    elements.language.onclick(new Event("click", { cancelable: true }));
    assert.match(elements.prompt.textContent, /回归/);
    assert.match(elements.prompt.textContent, /Canvas\/Board/);
});

test("local result paths require opt-in for each folder and remain plain data", async () => {
    const { choose, elements } = explorer();
    const local = (name, value) => Object.assign(new File([JSON.stringify(value)], path.basename(name)), { webkitRelativePath: name });
    const image = "assets/header.png";
    const uuid = "66666666-6666-4666-8666-666666666666";
    const scene = (i) => local(`assets/team-${i}.scene`, [
        { __type__: "cc.SceneAsset" },
        { __type__: "cc.Sprite", _spriteFrame: { __uuid__: uuid } },
    ]);
    const inputs = [local(`${image}.meta`, { uuid }), ...Array.from({ length: 12 }, (_, i) => scene(i))];
    await choose(...inputs);
    assert.equal(elements.sharePaths.checked, false);
    assert.match(elements.prompt.textContent, /assets\/header.png/);
    assert.doesNotMatch(elements.prompt.textContent, /team-/);
    elements.sharePaths.checked = true;
    elements.sharePaths.onchange();
    assert.match(elements.prompt.textContent, /team-/);
    assert.match(elements.prompt.textContent, /12/);
    assert.match(elements.prompt.textContent, /partial/i);
    assert.ok(elements.prompt.textContent.match(/team-/g).length <= 5);
    assert.doesNotMatch(elements.prompt.textContent, /66666666/);
    await choose(...inputs);
    assert.equal(elements.sharePaths.checked, false);
    assert.doesNotMatch(elements.prompt.textContent, /team-/);
});

test("an empty change clears the previous result and prompt", async () => {
    const { choose, elements } = explorer();
    assert.ok(elements.prompt.textContent);
    await choose();
    assert.equal(elements.status.role, "alert");
    assert.equal(elements.target.textContent, "");
    assert.equal(elements.prompt.textContent, "");
    assert.equal(elements.handoff.hidden, true);
});

test("canceling the picker preserves the last local result", async () => {
    const { choose, elements } = explorer();
    await choose(file("assets/header.png.meta"));
    const prompt = elements.prompt.textContent;
    elements.choose.onclick();
    elements.folder.files = [];
    elements.folder.oncancel?.(new Event("cancel"));
    assert.equal(elements.target.textContent, "assets/header.png");
    assert.equal(elements.prompt.textContent, prompt);
});

test("a third-party package.json inside assets is not a project root", async () => {
    const { choose, elements } = explorer();
    await choose(file("assets/vendor/package.json"), file("assets/header.png.meta"));
    assert.equal(elements.status.role, "status");
    assert.equal(elements.target.textContent, "assets/header.png");
});

test("reading assets immediately replaces a previous project folder error with progress", async () => {
    const { choose, elements } = explorer();
    await choose(file("demo/package.json"), file("demo/assets/header.png.meta"));
    assert.equal(elements.status.role, "alert");
    const done = choose(file("assets/header.png.meta"));
    assert.equal(elements.search.disabled, true);
    assert.equal(elements.status.role, "status");
    assert.match(elements.status.textContent, /0\s*\/\s*1/);
    await done;
    assert.equal(elements.target.textContent, "assets/header.png");
});

test("switching language in a local page preserves the filter, asset path and handoff", async () => {
    const { choose, elements, document } = explorer();
    await choose(file("assets/footer.png.meta"), file("assets/ui/header.png.meta"));
    elements.search.value = "header";
    elements.search.oninput();
    const click = new Event("click", { cancelable: true });
    elements.language.onclick(click);
    assert.ok(click.defaultPrevented);
    assert.equal(document.documentElement.lang, "zh");
    assert.equal(elements.search.value, "header");
    assert.equal(elements.target.textContent, "assets/ui/header.png");
    assert.ok(elements.prompt.textContent.includes(elements.target.textContent));
});
