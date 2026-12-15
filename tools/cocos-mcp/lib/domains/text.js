/* 领域 cocos_text：文本组件（cc.Label、cc.RichText、cc.EditBox）的查找、读取和批量修改。对应旧扩展 label 的 9 个动作。
 * 不给 target / pattern 时作用于 Creator 里打开的场景或 Prefab（改动登记撤销，不自动保存）；
 * 给了就用无头后端读写文件，可以一次跨很多 Prefab 和场景（比如整批换字体），Creator 不需要开着。
 * 参数用通俗的名字（text、bold、outline …），按组件类型换成引擎属性；某类组件没有的属性跳过并在结果里说明。 */
"use strict";

const { CocosMcpError, ERROR_CODES } = require("../errors");
const { defineDomain } = require("../domain");
const { current, recorded, finish, headlessEdit, HEADLESS_MS } = require("./common");

const TYPES = ["cc.Label", "cc.RichText", "cc.EditBox"];
const fail = (code, message) => new CocosMcpError(code, message);
const obj = (properties, required) => ({ type: "object", additionalProperties: false, properties, required });
const short = (type) => String(type).replace(/^cc\./, "");

/** 通俗参数 → 各组件的引擎属性。没有列出的组合表示该组件没有这个设置。 */
const PROP_MAP = {
    text: { "cc.Label": "string", "cc.RichText": "string", "cc.EditBox": "string" },
    placeholder: { "cc.EditBox": "placeholder" },
    font: { "cc.Label": "font", "cc.RichText": "font" },
    useSystemFont: { "cc.Label": "useSystemFont", "cc.RichText": "useSystemFont" },
    fontFamily: { "cc.Label": "fontFamily", "cc.RichText": "fontFamily" },
    fontSize: { "cc.Label": "fontSize", "cc.RichText": "fontSize" },
    lineHeight: { "cc.Label": "lineHeight", "cc.RichText": "lineHeight" },
    horizontalAlign: { "cc.Label": "horizontalAlign", "cc.RichText": "horizontalAlign" },
    verticalAlign: { "cc.Label": "verticalAlign", "cc.RichText": "verticalAlign" },
    overflow: { "cc.Label": "overflow" },
    wrap: { "cc.Label": "enableWrapText" },
    maxWidth: { "cc.RichText": "maxWidth" },
    bold: { "cc.Label": "isBold" },
    italic: { "cc.Label": "isItalic" },
    underline: { "cc.Label": "isUnderline" },
    underlineHeight: { "cc.Label": "underlineHeight" },
    cacheMode: { "cc.Label": "cacheMode", "cc.RichText": "cacheMode" },
    color: { "cc.Label": "color", "cc.RichText": "fontColor" },
    maxLength: { "cc.EditBox": "maxLength" },
};
const OUTLINE = { enabled: "enableOutline", color: "outlineColor", width: "outlineWidth" };
const SHADOW = { enabled: "enableShadow", color: "shadowColor", offset: "shadowOffset", blur: "shadowBlur" };
/** 读的时候列出的属性（按类型）。 */
const READ_PROPS = {
    "cc.Label": ["string", "font", "useSystemFont", "fontFamily", "fontSize", "lineHeight", "horizontalAlign", "verticalAlign", "overflow", "enableWrapText", "isBold", "isItalic", "isUnderline", "underlineHeight", "cacheMode", "color", "enableOutline", "outlineColor", "outlineWidth", "enableShadow", "shadowColor", "shadowOffset", "shadowBlur"],
    "cc.RichText": ["string", "font", "useSystemFont", "fontFamily", "fontSize", "lineHeight", "horizontalAlign", "verticalAlign", "maxWidth", "cacheMode", "fontColor"],
    "cc.EditBox": ["string", "placeholder", "maxLength", "inputMode", "inputFlag", "returnType"],
};
/** 查找结果每行带的属性（短）。 */
const ROW_PROPS = ["string", "font", "useSystemFont", "fontFamily", "fontSize", "placeholder"];

const color = { description: "\"#rrggbb\" / \"#rrggbbaa\" or {r,g,b,a}." };
const style = {
    text: { type: "string" },
    placeholder: { type: "string", description: "EditBox only." },
    font: { type: ["string", "null"], description: "Font asset (db:// URL or UUID; TTF or bitmap font); null clears it. Setting a font also turns useSystemFont off." },
    useSystemFont: { type: "boolean" },
    fontFamily: { type: "string", description: "System font family, e.g. Arial." },
    fontSize: { type: "number", minimum: 0 },
    lineHeight: { type: "number", minimum: 0 },
    horizontalAlign: { type: "string", enum: ["LEFT", "CENTER", "RIGHT"] },
    verticalAlign: { type: "string", enum: ["TOP", "CENTER", "BOTTOM"] },
    overflow: { type: "string", enum: ["NONE", "CLAMP", "SHRINK", "RESIZE_HEIGHT"] },
    wrap: { type: "boolean" },
    maxWidth: { type: "number", minimum: 0, description: "RichText only." },
    bold: { type: "boolean" },
    italic: { type: "boolean" },
    underline: { type: "boolean" },
    underlineHeight: { type: "number", minimum: 0 },
    cacheMode: { type: "string", enum: ["NONE", "BITMAP", "CHAR"] },
    color,
    maxLength: { type: "integer", description: "EditBox only." },
    outline: obj({ enabled: { type: "boolean" }, color, width: { type: "number", minimum: 0 } }),
    shadow: obj({ enabled: { type: "boolean" }, color, offset: { description: "{x, y} or [x, y]." }, blur: { type: "number", minimum: 0 } }),
};
const files = {
    target: { type: "string", minLength: 1, description: "Scene or prefab file, or a folder of them, read and written with the headless backend (Creator not needed). Omit to work on what is open in Creator." },
    pattern: { type: "string", minLength: 1, description: "Glob of scene and prefab files for the headless backend, e.g. db://assets/ui/**/*.prefab." },
};
const filters = {
    components: { type: "array", items: { type: "string", enum: ["Label", "RichText", "EditBox", ...TYPES] }, description: "Component types (default all three)." },
    contains: { type: "string", minLength: 1, description: "Text contains (case-insensitive)." },
    font: { type: "string", minLength: 1, description: "Uses this font asset (db:// URL or UUID); \"system\" = uses a system font." },
    fontSize: { type: "number" },
};

/** 通俗参数 → { 组件类型: 引擎属性表 }，以及跳过的设置。 */
function propsFor(type, params) {
    const props = {};
    const skipped = [];
    for (const [key, map] of Object.entries(PROP_MAP)) {
        if (params[key] === undefined) continue;
        if (map[type]) props[map[type]] = params[key];
        else skipped.push(key);
    }
    for (const [group, map] of [["outline", OUTLINE], ["shadow", SHADOW]]) {
        if (!params[group]) continue;
        if (type !== "cc.Label") {
            skipped.push(group);
            continue;
        }
        for (const [key, prop] of Object.entries(map)) if (params[group][key] !== undefined) props[prop] = params[group][key];
        // 只给颜色、宽度时默认也打开
        if (params[group].enabled === undefined) props[map.enabled] = true;
    }
    // 换了字体就不再用系统字体
    if (props.font && params.useSystemFont === undefined && type !== "cc.EditBox") props.useSystemFont = false;
    // useSystemFont 要排在 font 前面
    if ("useSystemFont" in props) {
        const ordered = { useSystemFont: props.useSystemFont };
        for (const [key, value] of Object.entries(props)) if (key !== "useSystemFont") ordered[key] = value;
        return { props: ordered, skipped };
    }
    return { props, skipped };
}

function styleGiven(params) {
    return Object.keys(style).some((key) => params[key] !== undefined);
}

function typesOf(list) {
    if (!list || !list.length) return TYPES;
    return list.map((item) => (item.startsWith("cc.") ? item : `cc.${item}`));
}

/** 读到的属性值是否满足筛选。 */
function passes(type, values, { contains, font, fontSize }) {
    if (contains !== undefined && !String(values.string || "").toLowerCase().includes(contains.toLowerCase())) return false;
    if (fontSize !== undefined && values.fontSize !== fontSize) return false;
    if (font !== undefined) {
        if (type === "cc.EditBox") return false;
        if (font === "system") return values.useSystemFont === true || !values.font;
        const asset = values.font || {};
        if (asset.url !== font && asset.uuid !== font) return false;
    }
    return true;
}

/** 编辑器里打开的内容中的文本组件。 */
async function findInEditor(env, { types, filter, limit }) {
    const { state, list } = await current(env);
    const rows = [];
    for (const entry of list) {
        const hits = entry.components.filter((type) => types.includes(type));
        if (!hits.length) continue;
        for (const type of [...new Set(hits)]) {
            const view = await env.ops.describeNode(entry, { components: [type], props: READ_PROPS[type] });
            for (const comp of view.components) {
                const values = comp.props;
                if (values.font && values.font.uuid) values.font.url = (await env.ops.msg("asset-db", "query-url", values.font.uuid).catch(() => null)) || undefined;
                if (!passes(type, values, filter)) continue;
                rows.push({ path: entry.path, uuid: entry.uuid, type, index: comp.index, props: values });
            }
        }
        if (rows.length >= limit) break;
    }
    return { state, list, rows };
}

/** 文件里的文本组件（无头后端）。 */
async function findInFiles(env, { target, pattern, types, filter, offset, limit }) {
    const where = {};
    if (filter.fontSize !== undefined) where.fontSize = filter.fontSize;
    const result = await env.headless.request(
        "components",
        { target, pattern, types, props: [...new Set(Object.values(READ_PROPS).flat())], where: Object.keys(where).length ? where : undefined, offset, limit },
        HEADLESS_MS,
    );
    const rows = result.matches.filter((row) => passes(row.type, row.props, filter));
    for (const row of rows) for (const key of Object.keys(row.props)) if (!READ_PROPS[row.type].includes(key)) delete row.props[key];
    return { result, rows };
}

const brief = (row) => {
    const out = { path: row.path, type: row.type };
    if (row.url) out.url = row.url;
    for (const key of ROW_PROPS) {
        if (row.props[key] === undefined || row.props[key] === null) continue;
        out[key === "string" ? "text" : key] = key === "font" ? row.props.font.url || row.props.font.uuid : row.props[key];
    }
    return out;
};

/** 编辑器里改一批节点上的文本组件。 */
async function setInEditor(env, { state, list }, targets, params) {
    const changed = [];
    const skipped = [];
    await recorded(env, [...new Set(targets.map((item) => item.uuid))], async () => {
        for (const item of targets) {
            const { props, skipped: missing } = propsFor(item.type, params);
            if (missing.length) skipped.push({ path: item.path, type: item.type, settings: missing });
            if (!Object.keys(props).length) continue;
            const selector = item.order ? `${item.type}#${item.order}` : item.type;
            await env.ops.setProps({ uuid: item.uuid, component: selector, props, list });
            changed.push({ path: item.path, type: item.type, props: Object.keys(props) });
        }
    });
    const out = { changed };
    if (skipped.length) out.skipped = skipped;
    return finish(env, state, params.save, out);
}

/** 无头后端按文件分组改。 */
async function setInFiles(env, rows, params) {
    const byFile = new Map();
    const skipped = [];
    for (const row of rows) {
        const { props, skipped: missing } = propsFor(row.type, params);
        if (missing.length) skipped.push({ url: row.url, path: row.path, type: row.type, settings: missing });
        if (!Object.keys(props).length) continue;
        if (!byFile.has(row.url)) byFile.set(row.url, []);
        byFile.get(row.url).push({ op: "set", node: row.path, component: row.order ? `${row.type}#${row.order}` : row.type, props });
    }
    // 先整体核对：Creator 里正开着的文件不从外面改，免得改到一半才发现
    if (env.link.online && !params.dryRun) {
        const state = await env.ops.sceneState();
        if (state && state.url && byFile.has(state.url)) {
            throw fail(ERROR_CODES.CONFLICT, `${state.url} is open in Creator and among the files to change; change it there (no target / pattern), or open another scene first. Nothing was written`);
        }
    }
    const filesOut = [];
    for (const [url, ops] of byFile) {
        env.job.setPhase(`editing ${url}`);
        const result = await headlessEdit(env, url, ops, { dryRun: params.dryRun });
        const file = { url, components: ops.length, changed: result.changed, saved: Boolean(result.saved) };
        if (result.editorWarning) file.editorWarning = result.editorWarning;
        filesOut.push(file);
    }
    const out = { files: filesOut };
    if (skipped.length) out.skipped = skipped;
    return out;
}

/** 同一节点上同类组件的序号（headless components 返回的是全体组件里的下标）。 */
function withOrder(rows) {
    const seen = new Map();
    for (const row of rows) {
        const key = `${row.url || ""}|${row.path}|${row.type}`;
        row.order = seen.get(key) || 0;
        seen.set(key, row.order + 1);
    }
    return rows;
}

module.exports = defineDomain({
    name: "cocos_text",
    group: "text",
    description:
        "Text components (cc.Label, cc.RichText, cc.EditBox): find them (by text, font, size), read their settings, and change text, font, size, alignment, overflow, bold/italic/underline, color, outline and shadow on chosen nodes or on every match at once. Works on the scene or prefab open in Creator, or with target / pattern on scene and prefab files through the headless backend (e.g. swap a font in every prefab of a folder).",
    ops: {
        find: {
            summary: "List text components with their text, font and size, filtered by component type, text fragment, font or size. With target / pattern it scans files (pages of up to 200 files, nextOffset to continue).",
            backend: "local",
            params: obj(Object.assign({}, files, filters, { offset: { type: "integer", minimum: 0, default: 0 }, limit: { type: "integer", minimum: 1, maximum: 1000, default: 200, description: "Editor: most components; files: most files per page." } })),
            async run(env, params) {
                const types = typesOf(params.components);
                if (params.target || params.pattern) {
                    const { result, rows } = await findInFiles(env, { target: params.target, pattern: params.pattern, types, filter: params, offset: params.offset, limit: params.limit });
                    const out = { files: result.total, scanned: result.scanned, matches: rows.map(brief) };
                    if (result.nextOffset !== undefined) out.nextOffset = result.nextOffset;
                    if (result.errors) out.errors = result.errors;
                    return out;
                }
                await requireOnline(env);
                const { state, rows } = await findInEditor(env, { types, filter: params, limit: params.limit });
                return { scene: state.url, matches: rows.map(brief) };
            },
        },
        info: {
            summary: "All text settings of the text components on a node (Label: font, size, line height, alignment, overflow, wrap, bold/italic/underline, cache mode, color, outline, shadow; RichText; EditBox).",
            backend: "local",
            params: obj({ node: { type: "string", minLength: 1 }, target: files.target }, ["node"]),
            async run(env, { node, target }) {
                if (target) {
                    const view = await env.headless.request("node", { target, node, components: TYPES, props: [...new Set(Object.values(READ_PROPS).flat())] }, HEADLESS_MS);
                    const comps = (view.components || []).map((comp) => ({ index: comp.index, type: comp.type, props: pick(comp.props, READ_PROPS[comp.type]) }));
                    if (!comps.length) throw fail(ERROR_CODES.NOT_FOUND, `${node} in ${target} has no text component`);
                    return { target: view.target && view.target.url, node: view.path, components: comps };
                }
                await requireOnline(env);
                const { list } = await current(env);
                const entry = env.ops.resolveNode(node, list);
                const types = entry.components.filter((type) => TYPES.includes(type));
                if (!types.length) throw fail(ERROR_CODES.NOT_FOUND, `${entry.path} has no text component; it has: ${entry.components.join(", ") || "none"}`);
                const comps = [];
                for (const type of [...new Set(types)]) {
                    const view = await env.ops.describeNode(entry, { components: [type], props: READ_PROPS[type] });
                    for (const comp of view.components) {
                        if (comp.props.font && comp.props.font.uuid) comp.props.font.url = (await env.ops.msg("asset-db", "query-url", comp.props.font.uuid).catch(() => null)) || undefined;
                        comps.push({ index: comp.index, type: comp.type, props: comp.props });
                    }
                }
                return { node: entry.path, components: comps };
            },
        },
        set: {
            summary: "Change text settings on the text components of the given nodes (every text component on each node, or only components). Settings a component type does not have are skipped and listed.",
            backend: "local",
            locks: ["editor-scene", "asset-db"],
            params: obj(Object.assign({ nodes: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1, maxItems: 500 }, components: filters.components, target: files.target, save: { type: "boolean", default: false } }, style), ["nodes"]),
            async run(env, params) {
                if (!styleGiven(params)) throw fail(ERROR_CODES.INVALID_PARAMS, `nothing to set; give any of ${Object.keys(style).join(", ")}`);
                const types = typesOf(params.components);
                if (params.target) {
                    if (params.save) throw fail(ERROR_CODES.INVALID_PARAMS, "save applies to the scene open in Creator; with target the file is always written");
                    const rows = [];
                    for (const node of params.nodes) {
                        const view = await env.headless.request("node", { target: params.target, node, components: types, props: [] }, HEADLESS_MS);
                        if (!view.components.length) throw fail(ERROR_CODES.NOT_FOUND, `${node} in ${params.target} has no ${types.map(short).join(" / ")}`);
                        for (const comp of view.components) rows.push({ url: view.target.url, path: view.path, type: comp.type });
                    }
                    return setInFiles(env, withOrder(rows), params);
                }
                await requireOnline(env);
                const scene = await current(env);
                const targets = [];
                for (const node of params.nodes) {
                    const entry = env.ops.resolveNode(node, scene.list);
                    const hits = entry.components.filter((type) => types.includes(type));
                    if (!hits.length) throw fail(ERROR_CODES.NOT_FOUND, `${entry.path} has no ${types.map(short).join(" / ")}; it has: ${entry.components.join(", ") || "none"}`);
                    for (const type of hits) targets.push({ uuid: entry.uuid, path: entry.path, type });
                }
                return setInEditor(env, scene, withOrder(targets), params);
            },
        },
        batch_set: {
            summary: "Find text components (same filters as find; at least one filter, or components) and change them all. In Creator it covers the open scene or prefab; with target / pattern every matching file is edited and saved (a page of files per call; dryRun lists what would change).",
            backend: "local",
            locks: ["editor-scene", "asset-db"],
            params: obj(
                Object.assign({}, files, { components: filters.components, dryRun: { type: "boolean", default: false }, save: { type: "boolean", default: false }, offset: { type: "integer", minimum: 0, default: 0 }, limit: { type: "integer", minimum: 1, maximum: 1000, default: 200 } }, style, {
                    where: obj({ contains: filters.contains, font: filters.font, fontSize: filters.fontSize }),
                }),
            ),
            async run(env, params) {
                if (!styleGiven(params)) throw fail(ERROR_CODES.INVALID_PARAMS, `nothing to set; give any of ${Object.keys(style).join(", ")}`);
                // 筛选和要设的值重名（font、fontSize），所以筛选放在 where 里
                const filter = params.where || {};
                if (!Object.keys(filter).length && !params.components) throw fail(ERROR_CODES.INVALID_PARAMS, "give where (contains / font / fontSize) or components, so that not every text component is changed by accident");
                const types = typesOf(params.components);
                if (params.target || params.pattern) {
                    if (params.save) throw fail(ERROR_CODES.INVALID_PARAMS, "save applies to the scene open in Creator; files are always written (use dryRun to preview)");
                    const { result, rows } = await findInFiles(env, { target: params.target, pattern: params.pattern, types, filter, offset: params.offset, limit: params.limit });
                    withOrder(rows);
                    const out = params.dryRun ? { wouldChange: rows.map(brief) } : await setInFiles(env, rows, params);
                    Object.assign(out, { matched: rows.length, filesScanned: result.scanned, totalFiles: result.total });
                    if (result.nextOffset !== undefined) out.nextOffset = result.nextOffset;
                    if (result.errors) out.errors = result.errors;
                    return out;
                }
                await requireOnline(env);
                const found = await findInEditor(env, { types, filter, limit: 100000 });
                if (params.dryRun) return { scene: found.state.url, matched: found.rows.length, wouldChange: found.rows.map(brief) };
                if (!found.rows.length) return { scene: found.state.url, matched: 0, changed: [] };
                const out = await setInEditor(env, found, withOrder(found.rows.map((row) => ({ uuid: row.uuid, path: row.path, type: row.type }))), params);
                return Object.assign({ scene: found.state.url, matched: found.rows.length }, out);
            },
        },
    },
});

function pick(values, keys) {
    const out = {};
    for (const key of keys) if (key in values) out[key] = values[key];
    return out;
}

async function requireOnline(env) {
    if (!env.link.online) throw fail(ERROR_CODES.EDITOR_OFFLINE, "Creator is not running; pass target or pattern to work on scene and prefab files without it");
}
