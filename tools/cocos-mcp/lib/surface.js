/* 对外的工具面：按组开关工具，列出和读取 MCP resource（领域工具说明、知识库）。
 * 核心组始终开启。直接执行代码需显式设置 COCOS_MCP_ALLOW_EXEC=1。
 * COCOS_MCP_GROUPS=core,ui,animation 只开列出的组，COCOS_MCP_EXCLUDE_GROUPS=view,editor 关掉列出的组。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DEFINITIONS, CORE_TOOL_NAMES } = require("./tools");
const { DOMAINS } = require("./domains");
const { domainGuide } = require("./domain");
const { CocosMcpError, ERROR_CODES } = require("./errors");

const { knowledgeFiles, knowledgeEntries, KNOWLEDGE_DIR, KNOWLEDGE_TYPES } = require("./knowledge");

const splitList = (text) =>
    String(text || "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);

/** 所有组名：core 加上各领域的组。 */
function allGroups() {
    return ["core"].concat(Array.from(new Set(DOMAINS.map((domain) => domain.group))));
}

/** 按环境变量算出开启的组。未知组名直接报错，免得配错了却悄悄少了工具。 */
function enabledGroups(env = process.env) {
    const known = allGroups();
    const only = splitList(env.COCOS_MCP_GROUPS);
    const exclude = splitList(env.COCOS_MCP_EXCLUDE_GROUPS);
    for (const name of only.concat(exclude)) {
        if (name !== "all" && !known.includes(name)) throw new Error(`unknown tool group "${name}"; groups: ${known.join(", ")}`);
    }
    const base = only.length === 0 || only.includes("all") ? known : only;
    return known.filter((name) => name === "core" || (base.includes(name) && !exclude.includes("all") && !exclude.includes(name)));
}

/** 工具名到组名。 */
function groupOf(name) {
    if (CORE_TOOL_NAMES.includes(name)) return "core";
    const domain = DOMAINS.find((item) => item.name === name);
    return domain ? domain.group : null;
}

/** 开启的组里的工具定义。 */
function listedDefinitions(groups = enabledGroups(), env = process.env) {
    return DEFINITIONS.filter(({ name }) => groups.includes(groupOf(name)) && (name !== "cocos_exec" || env.COCOS_MCP_ALLOW_EXEC === "1"));
}

/** Capture the calling client's policy. The daemon may have been started by a different client. */
function allowedToolNames(env = process.env) {
    return listedDefinitions(enabledGroups(env), env).map(({ name }) => name);
}

function clientScope(names) {
    // Legacy clients have no explicit opt-in. Unknown tool names grant no capabilities.
    const requested = new Set(Array.isArray(names) ? names : allowedToolNames({ COCOS_MCP_GROUPS: "core" }));
    const definitions = DEFINITIONS.filter(({ name }) => requested.has(name));
    const allowed = new Set(definitions.map(({ name }) => name));
    const groups = [...new Set(definitions.map(({ name }) => groupOf(name)))];
    return { definitions, groups, allowed };
}

/** MCP resources/list 的内容。 */
function listResources({ groups = enabledGroups(), knowledgeDir, projectDir } = {}) {
    const guides = DOMAINS.filter((domain) => groups.includes(domain.group)).map((domain) => ({
        uri: `cocos://guide/${domain.name}`,
        name: `${domain.name} guide`,
        description: `Ops and params of ${domain.name}`,
        mimeType: "text/markdown",
    }));
    if (!groups.includes("knowledge")) return guides;
    const knowledge = knowledgeFiles(knowledgeDir, projectDir).map((rel) => ({
        uri: `cocos://knowledge/${rel}`,
        name: rel,
        mimeType: KNOWLEDGE_TYPES[path.extname(rel)],
    }));
    return guides.concat(knowledge);
}

/** MCP resources/read：返回 {uri, mimeType, text}。 */
function readResource(uri, { groups = enabledGroups(), knowledgeDir, projectDir } = {}) {
    const guide = /^cocos:\/\/guide\/(cocos_[a-z]+)$/.exec(uri);
    if (guide) {
        const domain = DOMAINS.find((item) => item.name === guide[1] && groups.includes(item.group));
        if (!domain) throw new CocosMcpError(ERROR_CODES.NOT_FOUND, `no guide for ${guide[1]}`);
        return { uri, mimeType: "text/markdown", text: domainGuide(domain) };
    }
    const knowledge = /^cocos:\/\/knowledge\/(.+)$/.exec(uri);
    if (knowledge) {
        const rel = knowledge[1];
        const file = groups.includes("knowledge") && knowledgeEntries(knowledgeDir, projectDir).get(rel);
        if (!file) throw new CocosMcpError(ERROR_CODES.NOT_FOUND, `no knowledge file ${rel}`);
        return { uri, mimeType: KNOWLEDGE_TYPES[path.extname(rel)], text: fs.readFileSync(file, "utf8") };
    }
    throw new CocosMcpError(ERROR_CODES.NOT_FOUND, `unknown resource ${uri}`);
}

module.exports = { allGroups, enabledGroups, groupOf, listedDefinitions, allowedToolNames, clientScope, listResources, readResource, knowledgeFiles, KNOWLEDGE_DIR };
