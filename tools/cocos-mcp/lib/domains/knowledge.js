"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { CocosMcpError, ERROR_CODES } = require("../errors");
const { defineDomain } = require("../domain");
const { knowledgeEntries, knowledgeDir, notesDirectory, describe, projectRules, knowledgeSections, search, componentDocs, readText, NOTES_DIR } = require("../knowledge");
const { reflectCode } = require("../component-reflect");
const { scriptTargetInfo } = require("../../headless/project-scripts");

const fail = (code, message, details) => new CocosMcpError(code, message, details ? { details } : undefined);
const obj = (properties, required) => ({ type: "object", additionalProperties: false, properties, required });
const NOTE_NAME = "^[a-z0-9]+(?:-[a-z0-9]+)*$";

/** 笔记文件只能落在 notes 目录下（参数校验之外再挡一次）。 */
function noteFile(projectDir, name) {
    if (!new RegExp(NOTE_NAME).test(name)) throw fail(ERROR_CODES.INVALID_PARAMS, `note name must be kebab-case: ${name}`);
    const file = path.join(notesDirectory(projectDir, true), `${name}.md`);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw fail(ERROR_CODES.CONFLICT, `note must be a regular, unlinked file: ${name}`);
    return file;
}

/** 主题名可写相对路径（guides/first-edit.md）或不带目录和扩展名（first-edit）。 */
function resolveTopic(entries, topic) {
    const files = [...entries.keys()];
    const wanted = topic.replace(/\\/g, "/").replace(/^knowledge\//, "");
    const hit = files.find((rel) => rel === wanted) || files.find((rel) => path.posix.basename(rel).replace(/\.(md|json)$/, "") === wanted);
    if (!hit) throw fail(ERROR_CODES.NOT_FOUND, `no knowledge topic ${topic}; see op topics`);
    return hit;
}

module.exports = defineDomain({
    name: "cocos_knowledge",
    group: "knowledge",
    description:
        "Look up component metadata, project rules, local guides and team notes for Cocos Creator 3.8.8.",
    ops: {
        topics: {
            summary: "Knowledge documents (path, title, source) and the project rule files with their section count.",
            backend: "local",
            skipEditorProbe: true,
            async run(env) {
                const entries = knowledgeEntries(knowledgeDir(), env.projectDir);
                const docs = [...entries].map(([rel, file]) => Object.assign({ topic: rel }, describe(rel, readText(file) || "")));
                const rules = projectRules(env.projectDir);
                const files = [...new Set(rules.map((item) => item.file))].map((file) => ({ file, sections: rules.filter((item) => item.file === file).length }));
                return { docs, rules: files };
            },
        },
        read: {
            summary: "One knowledge document in full (topic from op topics: path or bare name like first-edit).",
            backend: "local",
            skipEditorProbe: true,
            params: obj({ topic: { type: "string", minLength: 1 } }, ["topic"]),
            async run(env, { topic }) {
                const entries = knowledgeEntries(knowledgeDir(), env.projectDir);
                const rel = resolveTopic(entries, topic);
                return { topic: rel, text: readText(entries.get(rel)) };
            },
        },
        search: {
            summary: "Search knowledge documents and the project rules together (all words must match; Chinese or English). Returns matching sections with an excerpt; rule sections are marked source: rules.",
            backend: "local",
            skipEditorProbe: true,
            params: obj({ query: { type: "string", minLength: 1 }, limit: { type: "integer", minimum: 1, maximum: 50, default: 8 } }, ["query"]),
            async run(env, { query, limit }) {
                const rules = projectRules(env.projectDir).map((item) => Object.assign(item, { source: "rules" }));
                const docs = knowledgeSections(knowledgeDir(), env.projectDir).map((item) => Object.assign(item, { source: "knowledge" }));
                const hits = search(rules.concat(docs), query, limit);
                const sources = new Map(rules.concat(docs).map((item) => [`${item.file}#${item.title}`, item.source]));
                return { query, hits: hits.map((hit) => Object.assign({ source: sources.get(`${hit.file}#${hit.title}`) }, hit)) };
            },
        },
        rules: {
            summary: "The project's rules from AGENTS.md: without query, the section titles; with query, the matching sections in full (they override generic knowledge).",
            backend: "local",
            skipEditorProbe: true,
            params: obj({ query: { type: "string", minLength: 1 }, limit: { type: "integer", minimum: 1, maximum: 20, default: 5 } }),
            async run(env, { query, limit }) {
                const rules = projectRules(env.projectDir);
                if (!query) return { sections: rules.map((item) => ({ file: item.file, title: item.title })) };
                const hits = search(rules, query, limit);
                return { query, sections: hits.map((hit) => rules.find((item) => item.file === hit.file && item.title === hit.title)) };
            },
        },
        component: {
            summary: "Properties of a component or any ccclass, reflected from the running 3.8.8 engine and project scripts: type, enum values, default, range, Inspector tooltip (Chinese, with Creator open), the serialized field behind it; plus base classes and required components. Snapshot doc text fills properties without a tooltip. Uses Creator when it is open, else the headless backend.",
            backend: "local",
            params: obj({ name: { type: "string", minLength: 1, description: "Class name: cc.Sprite, Sprite, sp.Skeleton, or a project @ccclass name." }, includeHidden: { type: "boolean", default: false, description: "Also list hidden and private serialized fields." } }, ["name"]),
            async run(env, { name, includeHidden }) {
                const code = reflectCode({ name, includeHidden });
                let result;
                let via;
                if (env.link.online) {
                    result = await env.ops.exec("scene", code, { timeoutMs: 15000 });
                    via = "editor";
                } else {
                    result = (await env.headless.request("exec", { code, returnLogs: false }, 60000)).value;
                    via = "headless";
                }
                if (!result || result.missing) {
                    const similar = result && result.similar && result.similar.length ? `; similar: ${result.similar.join(", ")}` : "";
                    // 无头后端只认得 Creator 编译过的项目脚本
                    const hint = via === "headless" && !scriptTargetInfo(env.projectDir).available ? "; the headless backend has no compiled project scripts (open the project in Creator once), so only engine classes are known" : "";
                    throw fail(ERROR_CODES.NOT_FOUND, `no class ${name}${similar}${hint}`, result && { similar: result.similar });
                }
                const docs = componentDocs(knowledgeDir())[result.name];
                if (docs) {
                    if (docs.description) result.description = docs.description;
                    for (const property of result.properties) {
                        if (!property.tooltip && docs.properties && docs.properties[property.name]) property.doc = docs.properties[property.name];
                    }
                }
                return Object.assign({ via }, result);
            },
        },
        note_write: {
            summary: "Add or replace a project note in .cocos-mcp/notes/<name>.md. It becomes searchable in this project and available as a cocos://knowledge resource.",
            backend: "local",
            params: obj({ name: { type: "string", pattern: NOTE_NAME, description: "kebab-case file name without extension." }, title: { type: "string", minLength: 1 }, content: { type: "string", minLength: 1, maxLength: 100000, description: "Markdown body (without the title line)." } }, ["name", "title", "content"]),
            async run(env, { name, title, content }) {
                const file = noteFile(env.projectDir, name);
                const existed = fs.existsSync(file);
                fs.mkdirSync(path.dirname(file), { recursive: true });
                const stamp = new Date().toISOString().slice(0, 10);
                fs.writeFileSync(file, `<!-- 团队笔记，由 cocos_knowledge note_write 写入，${stamp}。 -->\n\n# ${title.trim()}\n\n${content.trim()}\n`);
                return { topic: `${NOTES_DIR}/${name}.md`, replaced: existed };
            },
        },
        note_delete: {
            summary: "Delete a team note from this project's .cocos-mcp/notes directory.",
            backend: "local",
            params: obj({ name: { type: "string", pattern: NOTE_NAME } }, ["name"]),
            async run(env, { name }) {
                const file = noteFile(env.projectDir, name);
                if (!fs.existsSync(file)) throw fail(ERROR_CODES.NOT_FOUND, `no note ${name}`);
                fs.unlinkSync(file);
                return { deleted: `${NOTES_DIR}/${name}.md` };
            },
        },
    },
});
