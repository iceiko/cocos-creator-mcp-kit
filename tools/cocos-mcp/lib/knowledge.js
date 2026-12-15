/* Project guides, component reflection and project-local AGENTS.md. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { CocosMcpError, ERROR_CODES } = require("./errors");
const KNOWLEDGE_DIR = path.join(__dirname, "..", "knowledge");
const KNOWLEDGE_TYPES = { ".md": "text/markdown", ".json": "application/json" };
const NOTES_DIR = "notes";
/** Only read shared documentation here. Team notes belong to the active project. */
const knowledgeDir = () => process.env.COCOS_MCP_KNOWLEDGE_DIR || KNOWLEDGE_DIR;

function notesDirectory(projectDir, forWrite = false) {
    let current = projectDir;
    for (const part of [".cocos-mcp", NOTES_DIR]) {
        current = path.join(current, part);
        const stat = fs.lstatSync(current, { throwIfNoEntry: false });
        if (stat && !stat.isDirectory()) {
            if (!forWrite) return null;
            throw new CocosMcpError(ERROR_CODES.CONFLICT, "Use a regular project directory for .cocos-mcp/notes");
        }
    }
    return current;
}

/** Resolve virtual topics once for both the domain tool and MCP resources. */
function knowledgeEntries(dir = knowledgeDir(), projectDir) {
    const out = new Map();
    const walk = (current, prefix) => {
        let entries;
        try {
            entries = fs.readdirSync(current, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
            // Legacy installations may contain another project's notes in the shared package.
            if (!prefix && entry.name.toLowerCase() === NOTES_DIR) continue;
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
            const file = path.join(current, entry.name);
            if (entry.isDirectory() && prefix !== NOTES_DIR) walk(file, rel);
            if (!entry.isFile() || !KNOWLEDGE_TYPES[path.extname(entry.name)] || entry.name === "README.md") continue;
            if (prefix === NOTES_DIR && (!entry.name.endsWith(".md") || fs.lstatSync(file, { throwIfNoEntry: false })?.nlink !== 1)) continue;
            out.set(rel, file);
        }
    };
    walk(dir, "");
    const notes = projectDir && notesDirectory(projectDir);
    if (notes) walk(notes, NOTES_DIR);
    return out;
}

function knowledgeFiles(dir, projectDir) {
    return [...knowledgeEntries(dir, projectDir).keys()];
}

function readText(file) {
    try {
        return fs.readFileSync(file, "utf8");
    } catch {
        return null;
    }
}

/** 文档标题：第一行 # 标题；JSON 用 $source 前半句。 */
function describe(rel, text) {
    if (rel.endsWith(".json")) {
        try {
            const source = JSON.parse(text).$source || "";
            return { title: path.posix.basename(rel, ".json"), source: source.split("。")[0] };
        } catch {
            return { title: rel };
        }
    }
    const heading = /^#\s+(.+)$/m.exec(text);
    const source = /^<!--\s*(.+?)\s*-->/.exec(text);
    return { title: heading ? heading[1].trim() : rel, source: source ? source[1].split("；")[0] : undefined };
}

function ruleFiles(projectDir) {
    const file = path.join(projectDir, "AGENTS.md");
    return fs.existsSync(file) ? [file] : [];
}

/** 按标题切小节：标题路径（二级 / 三级）、正文。 */
function splitSections(text) {
    const sections = [];
    const trail = [];
    let current = null;
    for (const line of text.split(/\r?\n/)) {
        const match = /^(#{1,4})\s+(.+)$/.exec(line);
        if (match) {
            const level = match[1].length;
            trail.length = Math.max(0, level - 1);
            trail[level - 1] = match[2].trim();
            current = { title: trail.filter(Boolean).slice(1).join(" / ") || trail.filter(Boolean).join(" / "), level, lines: [] };
            sections.push(current);
        } else if (current) {
            current.lines.push(line);
        }
    }
    return sections.map((item) => ({ title: item.title, level: item.level, body: item.lines.join("\n").trim() })).filter((item) => item.body);
}

function projectRules(projectDir) {
    const repoRoot = ruleFiles(projectDir).slice(-1)[0];
    const base = repoRoot ? path.dirname(repoRoot) : projectDir;
    const out = [];
    for (const file of ruleFiles(projectDir)) {
        const rel = path.relative(base, file).split(path.sep).join("/");
        for (const section of splitSections(readText(file) || "")) out.push(Object.assign({ file: rel }, section));
    }
    return out;
}

function knowledgeSections(dir, projectDir) {
    const out = [];
    for (const [rel, file] of knowledgeEntries(dir, projectDir)) {
        if (!rel.endsWith(".md")) continue;
        const text = readText(file) || "";
        for (const section of splitSections(text)) out.push(Object.assign({ file: `knowledge/${rel}` }, section));
    }
    return out;
}

/** 关键词打分：每个词在标题里算 5 分、正文里每次出现 1 分（最多 10）；全部词都要出现。 */
function score(section, terms) {
    const title = section.title.toLowerCase();
    const body = section.body.toLowerCase();
    let total = 0;
    for (const term of terms) {
        const inTitle = title.includes(term);
        let count = 0;
        for (let at = body.indexOf(term); at !== -1 && count < 10; at = body.indexOf(term, at + term.length)) count += 1;
        if (!inTitle && count === 0) return 0;
        total += (inTitle ? 5 : 0) + count;
    }
    return total;
}

function excerpt(body, terms, max = 600) {
    const lower = body.toLowerCase();
    const first = Math.max(0, Math.min(...terms.map((term) => lower.indexOf(term)).filter((at) => at >= 0)));
    const start = Math.max(0, lower.lastIndexOf("\n", Math.max(0, first - 200)) + 1);
    const text = body.slice(start, start + max);
    return (start > 0 ? "…" : "") + text + (start + max < body.length ? "…" : "");
}

function search(sections, query, limit) {
    const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    return sections
        .map((section) => ({ section, value: score(section, terms) }))
        .filter((item) => item.value > 0)
        .sort((a, b) => b.value - a.value)
        .slice(0, limit)
        .map(({ section }) => ({ file: section.file, title: section.title, excerpt: excerpt(section.body, terms) }));
}

function componentDocs(dir = KNOWLEDGE_DIR) {
    try {
        return JSON.parse(readText(path.join(dir, "engine", "component-docs.json"))).classes || {};
    } catch {
        return {};
    }
}

module.exports = { KNOWLEDGE_DIR, knowledgeDir, KNOWLEDGE_TYPES, knowledgeFiles, knowledgeEntries, notesDirectory, describe, projectRules, knowledgeSections, search, componentDocs, ruleFiles, splitSections, readText, NOTES_DIR };
