/* 编辑器操作：用桥的 message / exec 原语组合出场景状态、打开资源、节点解析、属性读写和回滚。
 * 这里记录的 Creator 3.8.8 行为都是实测结果，见 README 的“Creator 行为备忘”。 */
"use strict";

const path = require("node:path");
const { CocosMcpError, ERROR_CODES } = require("./errors");

const MESSAGE_TIMEOUT_MS = 60000;
const OPEN_TIMEOUT_MS = 30000;
const HIDDEN_PREFAB_PARENT = "should_hide_in_hierarchy";
const NODE_PROPS = ["name", "active", "position", "rotation", "scale", "layer", "mobility"];
const SKIPPED_COMPONENT_KEYS = new Set(["uuid", "name", "enabled", "node", "__scriptAsset"]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(code, message, options) {
    return new CocosMcpError(code, message, options);
}

/** 把节点树拍平。路径不含场景根；Prefab 编辑模式下以 Prefab 根节点为起点。同名兄弟用 name[n] 区分。 */
function flattenTree(tree, { prefabUuid } = {}) {
    const nodes = [];
    let base = tree;
    if (prefabUuid) {
        const holder = (tree.children || []).find((child) => child.name === HIDDEN_PREFAB_PARENT);
        const root = holder && (holder.children || []).find((child) => child.prefab && child.prefab.assetUuid === prefabUuid);
        if (root) base = { children: [root] };
    }
    const walk = (node, parentPath, depth, parentUuid) => {
        const siblings = node.children || [];
        const counts = new Map();
        for (const child of siblings) counts.set(child.name, (counts.get(child.name) || 0) + 1);
        const seen = new Map();
        siblings.forEach((child, index) => {
            const order = seen.get(child.name) || 0;
            seen.set(child.name, order + 1);
            const segment = counts.get(child.name) > 1 ? `${child.name}[${order}]` : child.name;
            const childPath = parentPath ? `${parentPath}/${segment}` : segment;
            const entry = {
                path: childPath,
                uuid: child.uuid,
                name: child.name,
                depth,
                index,
                parent: parentUuid,
                active: child.active !== false,
                components: (child.components || []).map((component) => component.type),
                childCount: (child.children || []).length,
            };
            if (child.prefab && child.prefab.assetUuid) entry.prefab = child.prefab.assetUuid;
            nodes.push(entry);
            walk(child, childPath, depth + 1, child.uuid);
        });
    };
    walk(base, "", 0, base.uuid);
    return nodes;
}

function isClose(a, b) {
    return Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** 读回值与期望值是否一致（数字带容差，对象只比较期望里出现的字段）。 */
function matches(expected, actual) {
    if (typeof expected === "number" && typeof actual === "number") return isClose(expected, actual);
    if (expected === null || typeof expected !== "object") return expected === actual || (expected === null && actual === undefined);
    if (actual === null || typeof actual !== "object") return false;
    if (Array.isArray(expected)) {
        return Array.isArray(actual) && expected.length === actual.length && expected.every((item, index) => matches(item, actual[index]));
    }
    return Object.keys(expected).every((key) => matches(expected[key], actual[key]));
}

function isDump(value) {
    return value !== null && typeof value === "object" && "value" in value && ("type" in value || "extends" in value || "default" in value);
}

/** 对象类属性（cc.ClickEvent 这类非值类型）的字段模板：当前值，或者空元素带的默认值。 */
function objectTemplate(propDump) {
    const candidates = [propDump.value, propDump.default && propDump.default.value];
    for (const candidate of candidates) {
        if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
            const fields = Object.values(candidate);
            if (fields.length && fields.every(isDump)) return candidate;
        }
    }
    return null;
}

/** 把属性 dump 简化成普通数据。 */
function simplifyDump(dump, depth = 0) {
    if (!isDump(dump)) return dump;
    const value = dump.value;
    if (value === null || value === undefined || typeof value !== "object") return value === undefined ? null : value;
    if (Array.isArray(value)) return value.map((item) => simplifyDump(item, depth + 1));
    if ("uuid" in value && Object.keys(value).length <= 2) return value.uuid ? { uuid: value.uuid } : null;
    const keys = Object.keys(value);
    if (keys.length && keys.every((key) => isDump(value[key]))) {
        if (depth >= 4) return `[${dump.type}]`;
        const out = {};
        for (const key of keys) out[key] = simplifyDump(value[key], depth + 1);
        return out;
    }
    return value;
}

/** 按 set-property 的路径从节点 dump 里取出属性 dump。 */
function readAt(nodeDump, propPath) {
    const segments = propPath.split(".");
    let current;
    let rest;
    if (segments[0] === "__comps__") {
        current = nodeDump.__comps__[Number(segments[1])].value[segments[2]];
        rest = segments.slice(3);
    } else {
        current = nodeDump[segments[0]];
        rest = segments.slice(1);
    }
    for (const segment of rest) {
        const inner = current && current.value;
        current = Array.isArray(inner) ? inner[Number(segment)] : inner && inner[segment];
    }
    return current;
}

function parseColor(text) {
    const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text);
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: m[2] ? parseInt(m[2], 16) : 255 };
}

class EditorOps {
    /**
     * @param {{link: import("./editor-link").EditorLink, projectDir: string}} options
     */
    constructor({ link, projectDir }) {
        this.link = link;
        this.projectDir = projectDir;
    }

    /** 向编辑器发一条消息。Creator 抛的普通异常整理成一句话，不带编辑器内部堆栈。 */
    async msg(target, message, ...args) {
        try {
            return await this.link.request("message", { target, message, args, timeoutMs: MESSAGE_TIMEOUT_MS }, MESSAGE_TIMEOUT_MS + 5000);
        } catch (error) {
            if (error.code && error.code !== ERROR_CODES.INTERNAL) throw error;
            const text = String((error && error.message) || error);
            if (/Message does not exist/i.test(text)) {
                throw fail(ERROR_CODES.UNSUPPORTED, `Creator has no message ${target}/${message} (extension "${target}" is not loaded in this editor)`);
            }
            throw fail(ERROR_CODES.EXEC_FAILED, `${target}/${message} failed: ${text}`);
        }
    }

    exec(target, code, { timeoutMs = 30000, limits } = {}) {
        return this.link.request("exec", { target, code, timeoutMs, returnLogs: false, limits }, timeoutMs + 10000).then((reply) => reply.value);
    }

    /** 当前编辑状态。dirty 只在 Creator 记录过快照后才准确，要可靠判断先调 flushDirty。 */
    async sceneState() {
        const [mode, uuid, ready, dirty] = await Promise.all([
            this.msg("scene", "query-scene-mode"),
            this.msg("scene", "query-current-scene"),
            this.msg("scene", "query-is-ready"),
            this.msg("scene", "query-dirty"),
        ]);
        const state = { mode, uuid: uuid || "", ready: Boolean(ready), dirty: Boolean(dirty) };
        if (state.uuid) {
            const info = await this.msg("asset-db", "query-asset-info", state.uuid);
            if (info) {
                state.url = info.url;
                state.type = info.type;
            }
        }
        return state;
    }

    /** 记一次快照再读 dirty：没记快照的改动不会反映在 query-dirty 里。 */
    async flushDirty() {
        await this.msg("scene", "snapshot");
        return Boolean(await this.msg("scene", "query-dirty"));
    }

    /** 资源引用（db:// URL、UUID、工程相对或绝对路径）→ 资源信息。 */
    async resolveAsset(ref, { optional = false } = {}) {
        let query = String(ref);
        if (!query.startsWith("db://") && /[\\/]/.test(query)) {
            const absolute = path.isAbsolute(query) ? query : path.join(this.projectDir, query);
            const relative = path.relative(this.projectDir, absolute).replace(/\\/g, "/");
            if (relative.startsWith("..") || path.isAbsolute(relative)) throw fail(ERROR_CODES.INVALID_PARAMS, `path is outside the project: ${ref}`);
            query = "db://" + relative;
        }
        const info = await this.msg("asset-db", "query-asset-info", query);
        if (!info) {
            if (optional) return null;
            throw fail(ERROR_CODES.NOT_FOUND, `asset not found: ${ref}`);
        }
        return info;
    }

    async waitFor(predicate, timeoutMs, describe) {
        const deadline = Date.now() + timeoutMs;
        let last;
        while (Date.now() < deadline) {
            last = await predicate();
            if (last === true) return;
            await sleep(60);
        }
        throw fail(ERROR_CODES.TIMEOUT, `${describe} (last state: ${JSON.stringify(last)})`, { retryable: true });
    }

    /**
     * 在编辑器里打开场景或 Prefab 并等它就绪。
     * 只用 scene/open-scene：asset-db/open-asset 打开 Prefab 时会换掉场景内容却不切换编辑模式，
     * 之后 save-scene 会把 Prefab 编辑场景写进原来的 .scene 文件。
     */
    async openAsset(info) {
        const expectedMode = info.type === "cc.Prefab" ? "prefab" : "general";
        if (info.type !== "cc.Prefab" && info.type !== "cc.SceneAsset") {
            throw fail(ERROR_CODES.INVALID_PARAMS, `not a scene or prefab: ${info.url} (${info.type})`);
        }
        const cachedAt = await this.cachedSceneTime(info.uuid);
        if (cachedAt) {
            throw fail(
                ERROR_CODES.CONFLICT,
                `${info.url} has unsaved cached data from ${new Date(cachedAt).toISOString()}; opening it would show Creator's "apply cached data?" dialog. ` +
                    `Open it in Creator and answer the dialog, or discard the cache with cocos_exec: await Editor.Message.request("scene", "clear-scene-cache", "${info.uuid}")`,
            );
        }
        await this.msg("scene", "open-scene", info.uuid);
        await this.waitFor(
            async () => {
                const [mode, uuid, ready] = await Promise.all([
                    this.msg("scene", "query-scene-mode"),
                    this.msg("scene", "query-current-scene"),
                    this.msg("scene", "query-is-ready"),
                ]);
                if (mode !== expectedMode || uuid !== info.uuid || !ready) return { mode, uuid, ready };
                const tree = await this.msg("scene", "query-node-tree");
                if (!tree) return { tree: null };
                if (expectedMode === "general") return tree.uuid === info.uuid ? true : { treeRoot: tree.name };
                return flattenTree(tree, { prefabUuid: info.uuid }).length > 0 && tree.children.some((c) => c.name === HIDDEN_PREFAB_PARENT) ? true : { treeRoot: tree.name };
            },
            OPEN_TIMEOUT_MS,
            `editor did not finish opening ${info.url}`,
        );
    }

    /** 保存前确认编辑器里打开的确实是预期的资源，避免把内容写进别的文件。 */
    async assertOpen(info) {
        const state = await this.sceneState();
        const expectedMode = info.type === "cc.Prefab" ? "prefab" : "general";
        const tree = await this.msg("scene", "query-node-tree");
        const consistent =
            state.uuid === info.uuid &&
            state.mode === expectedMode &&
            tree &&
            (expectedMode === "general" ? tree.uuid === info.uuid : (tree.children || []).some((c) => c.name === HIDDEN_PREFAB_PARENT));
        if (!consistent) {
            throw fail(ERROR_CODES.CONFLICT, `editor state changed during the edit: expected ${info.url} (${expectedMode}), found mode=${state.mode} current=${state.url || state.uuid || "none"} root=${tree && tree.name}`);
        }
    }

    /**
     * Creator 会把未保存的场景改动缓存到 temp/scene/cache；打开或重载带缓存的场景时弹出
     * “是否应用该数据”的模态对话框，open-scene / reloadScene 会一直挂到有人点掉它。
     * 返回缓存的生成时间（毫秒），没有缓存返回 0。
     */
    async cachedSceneTime(uuid) {
        const cache = await this.msg("scene", "query-latest-cache", uuid);
        return cache && cache.time ? Number(cache.time) : 0;
    }

    /** 清掉某个场景的未保存缓存并确认清干净：缓存在改动后约半秒才落盘，所以要连续两次（间隔 350ms）都查不到才算。 */
    async clearSceneCache(uuid) {
        let clean = 0;
        for (let attempt = 0; attempt < 10; attempt++) {
            if (await this.cachedSceneTime(uuid)) {
                clean = 0;
                await this.msg("scene", "clear-scene-cache", uuid);
            } else if (++clean >= 2) {
                return;
            }
            await sleep(350);
        }
        throw fail(ERROR_CODES.EXEC_FAILED, "Creator keeps re-creating the unsaved-scene cache; not reloading (it would open a dialog)");
    }

    /**
     * 丢弃未保存的改动，从磁盘重新载入当前场景或 Prefab。
     * Creator 的 reload 在场景 dirty 时会弹“是否保存”，有未保存缓存时会弹“是否应用该数据”，刚保存过时还会跳过一次重载。
     * 所以依次：清待记录节点和撤销记录（dirty 随之归零）→ 清缓存 → 清“刚保存”标记 → 重载 → 再清一次撤销记录。
     * 任何一步没达到就不重载，绝不触发对话框。
     */
    async reloadFromDisk() {
        const uuid = await this.msg("scene", "query-current-scene");
        const reset = `
            const facade = cce.SceneFacadeManager._facadeFSM && cce.SceneFacadeManager._facadeFSM.currentState;
            if (!facade || typeof facade.resetUndo !== "function") throw new Error("this Creator version has no resetUndo; cannot discard changes safely");
            // 先丢掉“待记录节点”列表：留着它，下一次 snapshot 会拿它和已清空的旧值比较，凭空记出一条改动
            if (typeof facade.abortSnapshot === "function") facade.abortSnapshot();
            facade.resetUndo();
            if (await facade.querySceneDirty()) throw new Error("scene is still dirty after resetting undo; not reloading (it would open a save dialog)");
            return true;
        `;
        await this.exec("scene", reset, { timeoutMs: 15000 });
        if (uuid) await this.clearSceneCache(uuid);
        const reload = `
            const facade = cce.SceneFacadeManager._facadeFSM.currentState;
            if (await facade.querySceneDirty()) throw new Error("scene became dirty again before reload; not reloading");
            if (facade._sceneProxy && facade._sceneProxy._sceneJustSaved) facade._sceneProxy._sceneJustSaved = false;
            const ok = await cce.SceneFacadeManager.reloadScene();
            const after = cce.SceneFacadeManager._facadeFSM.currentState;
            if (typeof after.abortSnapshot === "function") after.abortSnapshot();
            after.resetUndo();
            return ok !== false;
        `;
        // execute-scene-script 在 Creator 内部约 30 秒硬超时，这里留在它之内
        const ok = await this.exec("scene", reload, { timeoutMs: 20000 });
        if (!ok) throw fail(ERROR_CODES.EXEC_FAILED, "Creator refused to reload the scene");
        await this.waitFor(async () => Boolean(await this.msg("scene", "query-is-ready")), OPEN_TIMEOUT_MS, "scene did not become ready after reload");
    }

    /** 节点结构签名（路径与组件类型），用来核对回滚确实生效。 */
    async structureSignature(state) {
        const { list } = await this.nodes(state);
        return list.map((node) => `${node.path}|${node.components.join(",")}|${node.active ? 1 : 0}`).join(";");
    }

    /** 当前节点列表。 */
    async nodes(state) {
        const current = state || (await this.sceneState());
        const tree = await this.msg("scene", "query-node-tree");
        if (!tree) throw fail(ERROR_CODES.EDITOR_BUSY, "scene tree is not available (scene not ready)", { retryable: true, retryAfterMs: 2000 });
        const list = flattenTree(tree, { prefabUuid: current.mode === "prefab" ? current.uuid : undefined });
        return { list, rootUuid: tree.uuid, tree };
    }

    /** 节点引用（$别名、UUID、路径）→ 节点条目。 */
    resolveNode(ref, list, aliases = {}) {
        if (typeof ref !== "string" || !ref) throw fail(ERROR_CODES.INVALID_PARAMS, "node reference must be a non-empty string");
        if (ref.startsWith("$")) {
            const uuid = aliases[ref.slice(1)];
            if (!uuid) throw fail(ERROR_CODES.INVALID_PARAMS, `unknown alias ${ref}`);
            ref = uuid;
        }
        const byUuid = list.find((node) => node.uuid === ref);
        if (byUuid) return byUuid;
        const normalized = ref.replace(/^\/+|\/+$/g, "");
        const exact = list.filter((node) => node.path === normalized);
        if (exact.length === 1) return exact[0];
        // 路径里省略 [n] 时，只有唯一匹配才接受
        const loose = list.filter((node) => node.path.replace(/\[\d+\]/g, "") === normalized);
        if (loose.length === 1) return loose[0];
        if (loose.length > 1) {
            throw fail(ERROR_CODES.INVALID_PARAMS, `node path is ambiguous: ${ref} (${loose.map((node) => node.path).slice(0, 5).join(", ")})`);
        }
        const tail = list.filter((node) => node.name === normalized).slice(0, 5).map((node) => node.path);
        throw fail(ERROR_CODES.NOT_FOUND, `node not found: ${ref}${tail.length ? ` (nodes with that name: ${tail.join(", ")})` : ""}`);
    }

    async nodeDump(uuid) {
        const dump = await this.msg("scene", "query-node", uuid);
        if (!dump) throw fail(ERROR_CODES.NOT_FOUND, `node not found: ${uuid}`);
        return dump;
    }

    /** 组件选择器（类型名、类型名#序号、组件 UUID）→ 组件在节点上的下标。 */
    findComponent(dump, selector) {
        const comps = dump.__comps__ || [];
        const byUuid = comps.findIndex((comp) => comp.value && comp.value.uuid && comp.value.uuid.value === selector);
        if (byUuid >= 0) return byUuid;
        const m = /^(.*?)(?:#(\d+))?$/.exec(selector);
        const wanted = m[1];
        const order = m[2] ? Number(m[2]) : 0;
        const short = (type) => String(type).replace(/^cc\./, "");
        const hits = comps.map((comp, index) => ({ comp, index })).filter(({ comp }) => comp.type === wanted || comp.cid === wanted || short(comp.type) === short(wanted));
        if (!hits[order]) {
            throw fail(ERROR_CODES.NOT_FOUND, `component ${selector} not found on node ${dump.name && dump.name.value}; it has: ${comps.map((comp) => comp.type).join(", ") || "none"}`);
        }
        return hits[order].index;
    }

    /** 把调用方给的值转换成 set-property 需要的 dump。 */
    async toDump(propDump, value, context) {
        const type = propDump.type;
        const ext = propDump.extends || [];
        const bad = (expected) => fail(ERROR_CODES.INVALID_PARAMS, `${context.label}: expected ${expected}, got ${JSON.stringify(value)}`);
        if (propDump.isArray) {
            if (!Array.isArray(value)) throw bad("array");
            const element = propDump.elementTypeData || { type, extends: ext, value: null };
            const items = [];
            for (let i = 0; i < value.length; i++) {
                // 已有元素可能是空位（value 为 null、只带 default），这时类型取自元素模板
                const existing = Array.isArray(propDump.value) && propDump.value[i] && propDump.value[i].type ? propDump.value[i] : null;
                const template = Object.assign({}, existing || element, { isArray: false });
                items.push(await this.toDump(template, value[i], Object.assign({}, context, { label: `${context.label}[${i}]` })));
            }
            return { dump: { type, isArray: true, value: items.map((item) => item.dump) }, expected: items.map((item) => item.expected) };
        }
        if (type === "String") {
            if (typeof value !== "string") throw bad("string");
            return { dump: { type, value }, expected: value };
        }
        if (type === "Boolean") {
            if (typeof value !== "boolean") throw bad("boolean");
            return { dump: { type, value }, expected: value };
        }
        if (type === "Number" || type === "Integer" || type === "Float") {
            if (typeof value !== "number" || !Number.isFinite(value)) throw bad("number");
            return { dump: { type, value }, expected: value };
        }
        if (type === "Enum" || type === "BitMask") {
            const list = propDump.enumList || propDump.bitmaskList || [];
            let numeric = value;
            if (typeof value === "string") {
                const item = list.find((entry) => entry.name === value || String(entry.name).toLowerCase() === value.toLowerCase());
                if (!item) throw fail(ERROR_CODES.INVALID_PARAMS, `${context.label}: unknown enum name ${value}; options: ${list.map((entry) => entry.name).join(", ")}`);
                numeric = item.value;
            }
            if (typeof numeric !== "number") throw bad("enum name or number");
            return { dump: { type, value: numeric }, expected: numeric };
        }
        if (ext.includes("cc.ValueType")) {
            let patch = value;
            if (type === "cc.Color" && typeof value === "string") patch = parseColor(value);
            if (Array.isArray(patch)) {
                const keys = Object.keys(propDump.value || {});
                patch = Object.fromEntries(patch.map((item, i) => [keys[i], item]));
            }
            if (!patch || typeof patch !== "object") throw bad(`${type} object`);
            const known = Object.keys(propDump.value || {});
            for (const [key, item] of Object.entries(patch)) {
                if (known.length && !known.includes(key)) throw fail(ERROR_CODES.INVALID_PARAMS, `${context.label}: ${type} has no field ${key} (fields: ${known.join(", ")})`);
                if (typeof item !== "number") throw fail(ERROR_CODES.INVALID_PARAMS, `${context.label}.${key}: expected number`);
            }
            return { dump: { type, value: Object.assign({}, propDump.value, patch) }, expected: patch };
        }
        if (type === "cc.Node") {
            if (value === null) return { dump: { type, value: { uuid: "" } }, expected: null };
            const node = this.resolveNode(value, context.list, context.aliases);
            return { dump: { type, value: { uuid: node.uuid } }, expected: { uuid: node.uuid } };
        }
        if (type === "cc.Asset" || ext.includes("cc.Asset")) {
            if (value === null) return { dump: { type, value: { uuid: "" } }, expected: null };
            if (typeof value !== "string") throw bad("asset url, uuid or null");
            const info = await this.resolveAsset(value);
            const compatible = info.type === type || (info.extends || []).includes(type) || type === "cc.Asset";
            if (!compatible) throw fail(ERROR_CODES.INVALID_PARAMS, `${context.label}: asset ${info.url} is ${info.type}, property needs ${type}`);
            return { dump: { type, value: { uuid: info.uuid } }, expected: { uuid: info.uuid } };
        }
        if (ext.includes("cc.Component") || type === "cc.Component") {
            if (value === null) return { dump: { type, value: { uuid: "" } }, expected: null };
            const ref = typeof value === "string" ? { node: value } : value;
            if (!ref || typeof ref.node !== "string") throw bad("node reference or {node, component}");
            const node = this.resolveNode(ref.node, context.list, context.aliases);
            const dump = await this.nodeDump(node.uuid);
            const index = this.findComponent(dump, ref.component || type);
            const uuid = dump.__comps__[index].value.uuid.value;
            return { dump: { type, value: { uuid } }, expected: { uuid } };
        }
        const template = objectTemplate(propDump);
        if (template && value && typeof value === "object" && !Array.isArray(value)) {
            const fields = {};
            const expected = {};
            for (const [key, item] of Object.entries(value)) {
                if (!isDump(template[key])) {
                    throw fail(ERROR_CODES.INVALID_PARAMS, `${context.label}: ${type} has no field ${key} (fields: ${Object.keys(template).join(", ")})`);
                }
                const converted = await this.toDump(template[key], item, Object.assign({}, context, { label: `${context.label}.${key}` }));
                fields[key] = converted.dump;
                expected[key] = converted.expected;
            }
            return { dump: { type, value: fields }, expected };
        }
        throw fail(ERROR_CODES.UNSUPPORTED, `${context.label}: property type ${type} is not supported by cocos_edit (got ${JSON.stringify(value)}); use cocos_exec`);
    }

    /**
     * 设置一个节点上的若干属性并读回校验。
     * component 为空时设置节点自身属性（name、active、position、rotation、scale、layer、mobility）。
     */
    async setProps({ uuid, component, props, list, aliases }) {
        let dump = await this.nodeDump(uuid);
        const index = component ? this.findComponent(dump, component) : -1;
        const checks = [];
        for (const [key, value] of Object.entries(props)) {
            const segments = key.split(".");
            const label = `${component || "node"}.${key}`;
            let propDump;
            let propPath;
            if (index < 0) {
                if (!NODE_PROPS.includes(segments[0])) {
                    throw fail(ERROR_CODES.INVALID_PARAMS, `${label}: not a node property; node properties: ${NODE_PROPS.join(", ")} (pass "component" for component properties)`);
                }
                propDump = dump[segments[0]];
                propPath = segments[0];
            } else {
                const fields = dump.__comps__[index].value;
                if (segments[0] === "enabled") propDump = fields.enabled;
                else if (!SKIPPED_COMPONENT_KEYS.has(segments[0])) propDump = fields[segments[0]];
                if (!isDump(propDump)) {
                    const names = Object.keys(fields).filter((name) => !name.startsWith("_") && !SKIPPED_COMPONENT_KEYS.has(name));
                    throw fail(ERROR_CODES.INVALID_PARAMS, `${label}: no such property; ${dump.__comps__[index].type} has: enabled, ${names.join(", ")}`);
                }
                propPath = `__comps__.${index}.${segments[0]}`;
            }
            for (const segment of segments.slice(1)) {
                const inner = propDump.value;
                const next = Array.isArray(inner) ? inner[Number(segment)] : inner && inner[segment];
                if (!isDump(next)) {
                    // 值类型的字段（position.x 之类）整体设置
                    if (propDump.extends && propDump.extends.includes("cc.ValueType") && inner && segment in inner) {
                        propDump = Object.assign({}, propDump, { __field: segment });
                        break;
                    }
                    throw fail(ERROR_CODES.INVALID_PARAMS, `${label}: no such field ${segment}`);
                }
                propDump = next;
                propPath += `.${segment}`;
            }
            if (propDump.readonly) throw fail(ERROR_CODES.INVALID_PARAMS, `${label}: property is read-only`);
            const input = propDump.__field ? { [propDump.__field]: value } : value;
            const converted = await this.toDump(propDump, input, { label, list, aliases });
            const ok = await this.msg("scene", "set-property", { uuid, path: propPath, dump: converted.dump });
            if (ok === false) throw fail(ERROR_CODES.EXEC_FAILED, `${label}: Creator rejected the value`);
            checks.push({ label, propPath, expected: converted.expected });
        }
        // set-property 对不存在的路径也返回 true，所以必须读回
        dump = await this.nodeDump(uuid);
        for (const check of checks) {
            const actual = simplifyDump(readAt(dump, check.propPath));
            if (!matches(check.expected, actual)) {
                throw fail(ERROR_CODES.EXEC_FAILED, `${check.label}: value was not applied (wanted ${JSON.stringify(check.expected)}, editor has ${JSON.stringify(actual)})`);
            }
        }
        return checks.map((check) => check.label);
    }

    /** 节点详情（简化后的 dump）。 */
    async describeNode(entry, { components, props } = {}) {
        const dump = await this.nodeDump(entry.uuid);
        const out = {
            uuid: entry.uuid,
            path: entry.path,
            name: simplifyDump(dump.name),
            active: simplifyDump(dump.active),
            position: simplifyDump(dump.position),
            rotation: simplifyDump(dump.rotation),
            scale: simplifyDump(dump.scale),
            layer: simplifyDump(dump.layer),
            parent: dump.parent && dump.parent.value ? dump.parent.value.uuid : null,
            children: entry.childCount,
        };
        if (entry.prefab) out.prefab = entry.prefab;
        const short = (type) => String(type).replace(/^cc\./, "");
        out.components = (dump.__comps__ || [])
            .map((comp, index) => ({ comp, index }))
            .filter(({ comp }) => !components || components.some((wanted) => wanted === comp.type || short(wanted) === short(comp.type)))
            .map(({ comp, index }) => {
                const fields = comp.value;
                const view = { index, type: comp.type, uuid: fields.uuid && fields.uuid.value, enabled: simplifyDump(fields.enabled), props: {} };
                for (const [key, item] of Object.entries(fields)) {
                    if (SKIPPED_COMPONENT_KEYS.has(key) || !isDump(item)) continue;
                    if (props ? !props.includes(key) : key.startsWith("_") || item.visible === false) continue;
                    view.props[key] = simplifyDump(item);
                }
                return view;
            });
        return out;
    }
}

module.exports = { EditorOps, flattenTree, simplifyDump, matches, NODE_PROPS, HIDDEN_PREFAB_PARENT };
