"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const local = (file) => pathToFileURL(path.join(root, "docs", file));
const englishPages = ["index.html", "impact.html", "preview.html"];
const pages = [...englishPages, ...englishPages.map(file => `zh/${file}`)];
const html = Object.fromEntries(pages.map((file) => [file, read(`docs/${file}`)]));

// Check the static markup that ships in the ZIP, before any page scripts run.
function attribute(tag, name) {
    return tag.match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "i"))?.[2];
}

for (const file of pages) {
    test(`${file} has one language anchor and local links resolve to files`, () => {
        const nav = html[file].match(/<nav>([\s\S]*?)<\/nav>/)?.[1];
        assert.match(nav, /<a href="https:\/\/github\.com\/iceiko\/cocos-creator-mcp-kit">GitHub ↗<\/a>/);
        const tags = html[file].match(/<(?:a|button|link|script|img)\b[^>]*>/gi);
        const switches = tags.filter((tag) => ["language", "languageLink"].includes(attribute(tag, "id")));
        assert.equal(switches.length, 1, "one language switch");
        assert.match(switches[0], /^<a\s/i);
        assert.equal(attribute(switches[0], "id"), "language");
        const other = file.startsWith("zh/") ? file.slice(3) : `zh/${file}`;
        const target = new URL(attribute(switches[0], "href"), local(file));
        assert.equal(target.protocol, "file:");
        assert.equal(target.pathname, local(other).pathname);
        for (const tag of tags) {
            const href = attribute(tag, "href") ?? attribute(tag, "src");
            if (href == null) continue;
            const target = new URL(href, local(file));
            if (target.protocol !== "file:") continue;
            assert.ok(fs.statSync(target, { throwIfNoEntry: false })?.isFile(), `${file} → ${href}`);
        }
    });
}

test("the saved-asset pages explain zero hits and link to the Git review instructions offline", () => {
    assert.match(read("docs/workflows.md"), /<a id="review"><\/a>/);
    for (const file of ["impact.html", "zh/impact.html"]) {
        const section = html[file].match(/<details id="zero">([\s\S]*?)<\/details>/)?.[1];
        assert.match(section, /SpriteFrame.*UUID/);
        const guide = section.match(/<a id="review"[^>]*>/)?.[0];
        assert.equal(new URL(attribute(guide, "href"), local(file)).href, local("workflows.md").href + "#review");
    }
});

for (const file of englishPages) {
    test(`${file} translations share DOM IDs and include a Chinese heading and Cloud Rail example`, () => {
        const ids = (page) => [...page.matchAll(/\sid\s*=\s*["']([^"']+)["']/gi)].map((match) => match[1]).sort();
        const chinese = html[`zh/${file}`];
        const shared = ids(html[file]);
        assert.equal(new Set(shared).size, shared.length, "unique DOM IDs");
        assert.deepEqual(ids(chinese), shared);
        for (const tag of ["title", "h1"]) {
            const markup = chinese.match(new RegExp(`<${tag}\\b[^>]*>(.*?)</${tag}>`, "is"))?.[1];
            assert.match(markup?.replace(/<[^>]*>/g, "") ?? "", /\p{Script=Han}/u, `Chinese ${tag}`);
        }
        const main = chinese.match(/<main\b[^>]*>(.*?)<\/main>/is)?.[1] ?? "";
        assert.match(main.replace(/<[^>]*>/g, ""), /Cloud\s*Rail/i);
        if (file === "impact.html") {
            assert.match(main, /Board\.prefab/);
            assert.match(main, /Canvas\/Board/);
        }
    });
}

function renderHome(page, search = "") {
    const nodes = new Map();
    const sections = [];
    for (const tag of html[page].match(/<\w+\b[^>]*>/g)) {
        const id = attribute(tag, "id");
        const node = {
            href: attribute(tag, "href"), style: {}, dataset: { project: attribute(tag, "data-project") },
            childNodes: [], textContent: "", setAttribute() {}, focus() {}, scrollIntoView() {},
            replaceChildren() { this.childNodes = []; this.textContent = ""; },
            append(child) { this.childNodes.push(child); this.textContent += child.textContent ?? child; },
        };
        if (id) nodes.set(id, node);
        if (node.dataset.project) sections.push(node);
    }
    const document = {
        documentElement: { dataset: { lang: attribute(html[page].match(/<html\b[^>]*>/i)[0], "data-lang") } },
        getElementById: (id) => nodes.get(id),
        querySelectorAll: selector => selector === "[data-project]" ? sections : [],
        querySelector: () => ({ dataset: {} }),
        createElement: () => ({}),
    };
    const location = new URL(search, local(page));
    const original = nodes.get("details").href;
    vm.runInNewContext(read("docs/kit.js"), { document, location, URL, URLSearchParams, clearTimeout, navigator: { language: "en" } });
    return { nodes, sections, original };
}

test("Chinese task details open the shared workflow guide before and after kit.js renders", () => {
    const page = "zh/index.html";
    const guide = read("docs/workflows.md");
    const { nodes, original } = renderHome(page);
    for (const href of [original, nodes.get("details").href]) {
        const url = new URL(href, local(page));
        assert.equal(url.protocol, "file:");
        assert.equal(url.pathname, local("workflows.md").pathname);
        assert.ok(url.hash && guide.includes(`id="${url.hash.slice(1)}"`), `unknown workflow ${url.hash}`);
    }
});

const clients = new Map([["Codex", "codex"], ["Claude Code", "claude"], ["Cursor", "cursor"]]);
const site = new URL("https://iceiko.github.io/cocos-creator-mcp-kit/");
test("the hero and teammate invite open the chosen public sample without carrying local data or answers", () => {
    for (const file of ["index.html", "zh/index.html"]) {
        const hero = html[file].match(/<section class="hero">([\s\S]*?)<\/section>/)[1];
        assert.match(hero, /id="heroSample" href="\?project=sample#connect"/);
        assert.match(hero, /id="setup" href="#connect"/);
        assert.match(hero, /id="impact" href="impact.html"/);
        assert.doesNotMatch(hero, /id="zip"/);
        assert.match(html[file], /<details id="sampleAnswer">[\s\S]*?data-copy="shareTask"[\s\S]*?<\/details>/);
        for (const [name, client] of clients) {
            const { nodes } = renderHome(file, `?client=${client}&note=private-path`);
            const query = `?project=sample&client=${client}#connect`;
            assert.equal(nodes.get("heroSample").href, query);
            nodes.get("trySample").onclick();
            assert.equal(nodes.get("setup").href, `?client=${client}#connect`);
            const home = new URL(file.replace("index.html", ""), site);
            for (const language of [file.startsWith("zh/") ? "zh" : "en", file.startsWith("zh/") ? "en" : "zh"]) {
                const invitation = nodes.get("shareTask").textContent;
                assert.ok(invitation.includes(name));
                assert.match(invitation, /cloud-rail\.png.*Node\.js 22\+/);
                assert.doesNotMatch(invitation, /private-path|file:|Canvas\/Board|Board\.prefab|CloudRail\.scene|_spriteFrame/);
                const target = new URL(language === "zh" ? "zh/" : "", site);
                assert.equal(invitation.split("\n").at(-1), target.href + query);
                assert.equal(new URL(nodes.get("heroSample").href, home).href.replace("index.html", ""), target.href + query);
                nodes.get("language").onclick({ preventDefault() {} });
            }
        }
    }
});

test("the public sample configures the extracted project and keeps its answer out of the prompt", () => {
    const setup = read("docs/usage.md");
    for (const [file, readme] of [["index.html", "README.md"], ["zh/index.html", "README.zh-CN.md"]]) {
        const link = new URL("?project=sample#connect", new URL(file.replace("index.html", ""), site));
        for (const doc of [setup, read(readme)]) assert.ok(doc.includes(link.href));
        for (const client of clients.values()) {
            const { nodes, sections } = renderHome(file, `?project=sample&client=${client}#connect`);
            const command = `node tools/cocos-mcp/cli.js config --client ${client} --project examples/cloud-rail --apply`;
            assert.equal(nodes.get("quickCommand").textContent, command);
            assert.equal(nodes.get("sampleZip").href, nodes.get("zip").href);
            assert.ok(nodes.get("language").href.endsWith(`?project=sample&client=${client}#connect`));
            assert.match(nodes.get("configNote").textContent, /cd examples\/cloud-rail/);
            const prompt = nodes.get("checkPrompt").textContent;
            assert.match(prompt, /cocos_status .*"live":false.*daemon\.projectDir.*project_info.*asset_impact.*assets\/cloud-rail\.png/);
            assert.doesNotMatch(prompt, /Canvas\/Board|Board\.prefab|CloudRail\.scene|_spriteFrame/);
            assert.match(nodes.get("sampleEvidence").textContent, /Board\.prefab.*cc\.Sprite\._spriteFrame/);
            assert.ok(sections.every(node => node.hidden === (node.dataset.project === "own")));
            nodes.get("ownProject").onclick();
            assert.ok(sections.every(node => node.hidden === (node.dataset.project === "sample")));
            assert.ok(nodes.get("quickCommand").textContent.endsWith(` connect --client ${client} --apply`));
            assert.doesNotMatch(nodes.get("checkPrompt").textContent, /asset_impact/);
            nodes.get("trySample").onclick();
            assert.equal(nodes.get("quickCommand").textContent, command);
        }
    }
    assert.ok(fs.existsSync(path.join(root, ".github/ISSUE_TEMPLATE/sample.yml")));
});

test("the published setup path previews the bridge from the same project root", () => {
    const { version } = require("../../../package.json");
    const npx = `npx --yes --ignore-scripts https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v${version}/kit.tgz`;
    const connect = `${npx} connect --client codex --apply`;
    const preview = `${npx} install-bridge --project .`;
    for (const file of ["README.md", "README.zh-CN.md", "docs/usage.md"]) {
        const commands = read(file).split(/\r?\n/).map(line => line.trim());
        assert.ok(commands.includes(connect), file);
        assert.ok(commands.indexOf(preview) > commands.indexOf(connect), file);
    }
    for (const file of ["index.html", "zh/index.html"]) {
        assert.match(html[file], /<a id="openEditor" href="#online" data-project="own">/);
        assert.match(html[file], /<section id="online">/);
        assert.ok(html[file].includes(`<code id="bridgeCommand">${preview}</code>`), file);
        for (const field of ["bridgeCommand", "livePrompt"]) assert.ok(html[file].includes(`data-copy="${field}"`), file);
    }
});

test("the VS Code Local snippet resolves from the sample folder to the Kit CLI and the same project", () => {
    const guide = read("docs/usage.md");
    const section = guide.split('<a id="vscode"></a>')[1].split('<a id="bundle"></a>')[0];
    const config = JSON.parse(section.match(/```json\s*([\s\S]*?)```/)[1]);
    const sample = path.join(root, "examples", "cloud-rail");
    const entry = config.servers.cocos;
    assert.equal(entry.type, "stdio");
    assert.equal(entry.command, "node");
    const args = entry.args.map(arg => arg.replace("${workspaceFolder}", () => sample));
    assert.equal(path.resolve(args[0]), path.join(root, "tools", "cocos-mcp", "cli.js"));
    assert.deepEqual(args.slice(1), ["mcp", "--project", sample]);
    assert.match(section, /\.vscode\/mcp\.json/);
    assert.match(guide, /<a id="sample-prompt"><\/a>\s*> Read only\. Use `cocos_status/);
    for (const file of ["index.html", "zh/index.html"]) {
        assert.ok(html[file].includes("https://github.com/iceiko/cocos-creator-mcp-kit/blob/main/docs/usage.md#vscode"));
    }
    for (const file of ["README.md", "README.zh-CN.md"]) assert.ok(read(file).includes("docs/usage.md#vscode"));
});

for (const [file, languages] of [["README.md", ["en"]], ["README.zh-CN.md", ["zh"]], ["docs/usage.md", ["en", "zh"]]]) {
    test(`${file} setup links select each client in the correct language`, () => {
        const found = new Set();
        for (const [, label, href] of read(file).matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)) {
            if (!clients.has(label) || !href.includes("client=")) continue;
            const url = new URL(href);
            assert.equal(url.origin, site.origin, href);
            assert.equal(url.hash, "#connect", href);
            assert.deepEqual(url.searchParams.getAll("client"), [clients.get(label)], href);
            const chinesePath = url.pathname === `${site.pathname}zh/`;
            assert.ok(chinesePath || url.pathname === site.pathname, href);
            const lang = url.searchParams.get("lang") ?? (chinesePath ? "zh" : "en");
            if (chinesePath) assert.equal(lang, "zh", href);
            found.add(`${lang}/${label}`);
        }
        assert.deepEqual(found, new Set(languages.flatMap((lang) => [...clients.keys()].map((label) => `${lang}/${label}`))));
    });
}

test("preview snippets match the observed browser, Game panel and editing flags", () => {
    // Rows are EDITOR, EDITOR_NOT_IN_PREVIEW, PREVIEW. The last row models a standard build.
    const flags = [[false, false, true], [true, false, false], [true, true, false], [false, false, false]];
    const expected = { both: [true, true, false, false], game: [false, true, false, false], run: [true, true, false, true] };
    for (const file of ["preview.html", "zh/preview.html"]) {
        const nodes = new Map();
        for (const tag of html[file].match(/<\w+\b[^>]*>/g)) {
            const id = attribute(tag, "id");
            if (id) nodes.set(id, { id, href: new URL(attribute(tag, "href") || "", local(file)).href });
        }
        const radios = Object.keys(expected).map(id => nodes.get(id));
        const document = {
            documentElement: { lang: file.startsWith("zh/") ? "zh-Hans" : "en" },
            getElementById: id => nodes.get(id), querySelectorAll: () => radios,
        };
        const location = new URL("?mode=unknown", local(file));
        vm.runInNewContext(read("docs/preview.js"), { document, location, URL, URLSearchParams, clearTimeout });
        assert.equal(nodes.get("both").checked, true);
        for (const radio of radios) {
            radio.onchange();
            const snippet = nodes.get("snippet").textContent;
            const condition = snippet.match(/^if \((.*)\) \{$/m)[1];
            const actual = flags.map(([EDITOR, EDITOR_NOT_IN_PREVIEW, PREVIEW]) =>
                vm.runInNewContext(condition, { EDITOR, EDITOR_NOT_IN_PREVIEW, PREVIEW }));
            assert.deepEqual(actual, expected[radio.id]);
            assert.equal(new URL(nodes.get("language").href).searchParams.get("mode"), radio.id);
        }
    }
});

test("release manifest ships the linked pages, scripts and preview frame", (t) => {
    const list = spawnSync(process.execPath, [path.join(root, "scripts/release.js"), "--list"], { encoding: "utf8", timeout: 30000 });
    if (list.stderr?.includes("Install Python 3")) return t.skip("Python 3 required for packaging tests");
    assert.equal(list.status, 0, list.stderr || String(list.error));
    const { required, optionalGroups } = JSON.parse(list.stdout);
    const groups = [required, ...optionalGroups];
    assert.ok(groups.some(group => [...pages, "preview.js", "preview.css"].every(file => group.includes(`docs/${file}`))),
        "English and Chinese HTML must share one release group");
    assert.ok(groups.flat().includes("docs/media/game-panel.jpg"));
});
