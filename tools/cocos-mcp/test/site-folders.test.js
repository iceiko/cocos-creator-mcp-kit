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
        append() {}, querySelector() { return null; },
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
