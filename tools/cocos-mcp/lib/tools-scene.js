/* 场景工具：cocos_query、cocos_edit、cocos_asset、cocos_capture。默认走编辑器后端；cocos_query 带 target、cocos_edit 带 backend:"headless" 时走无头后端。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { creatorProbeHint } = require("./creator-process");
const { CocosMcpError, ERROR_CODES, toWireError } = require("./errors");
const { clip } = require("./logs");
const { gameCaptureCode } = require("./game-capture");

const RESULT_BUDGET_BYTES = 8000;

function fail(code, message, options) {
    return new CocosMcpError(code, message, options);
}

const waitMsSchema = { type: "integer", minimum: 0, maximum: 110000, description: "Synchronous wait before returning {status:\"running\", jobId}. Default 25000, at most 110000 (larger values are lowered to it)." };
const nodeRef = { type: "string", minLength: 1, description: "Node path (Canvas/Title, same-name siblings as Name[1]), node UUID, or $alias from an earlier create_node." };

const DEFINITIONS = [
    {
        name: "cocos_query",
        description:
            "Read the scene or prefab open in Creator, and assets. kind: scene = what is open (mode, url, dirty, tabs); tree = node list with paths, UUIDs and component types (node = subtree root, depth, offset/limit); node = one node's transform and components with property values (components / props filter) and whether it is ui, 2d or 3d (space); asset = one asset's info (include: meta, dependencies, users); assets = search by glob pattern and ccType. Paths omit the scene root; in prefab mode they start at the prefab root. With target, tree / node read that scene or prefab file from disk with the headless backend instead (Creator not needed, nothing is opened in the editor). check (headless) = load target, or every prefab/scene matching pattern, and report missing scripts, missing assets and whether re-saving would change the file.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["kind"],
            properties: {
                kind: { type: "string", enum: ["scene", "tree", "node", "asset", "assets", "check"] },
                target: { type: "string", minLength: 1, description: "tree / node / check: scene or prefab file (db:// URL, UUID or project path), read headless; check also takes a folder." },
                node: nodeRef,
                depth: { type: "integer", minimum: 0, maximum: 64, description: "tree: levels below the start node. Default unlimited." },
                find: { type: "string", minLength: 1, description: "tree: keep nodes whose name contains this text, or that have a component of this type (case-insensitive)." },
                components: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20, description: "node: only these component types." },
                props: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 50, description: "node: only these properties (may name hidden or underscore-prefixed ones)." },
                asset: { type: "string", minLength: 1, description: "asset: db:// URL, UUID or project path." },
                include: { type: "array", items: { type: "string", enum: ["meta", "dependencies", "users"] }, maxItems: 3 },
                pattern: { type: "string", minLength: 1, description: "assets / check: glob, e.g. db://assets/**/*.prefab" },
                resaved: { type: "boolean", default: false, description: "check with a file target: when re-saving differs, write the re-saved text under temp/cocos-mcp/resave/ and return its path (diff it against the file)." },
                ccType: { type: "string", minLength: 1, description: "assets: e.g. cc.Prefab, cc.SpriteFrame" },
                offset: { type: "integer", minimum: 0, default: 0 },
                limit: { type: "integer", minimum: 1, maximum: 2000 },
                waitMs: waitMsSchema,
            },
        },
    },
    {
        name: "cocos_edit",
        description:
            "Apply a batch of edits to a scene or prefab in Creator as one transaction, then save. target = scene/prefab asset to open (default: what is open). ops run in order: set {node, component?, props}, create_node {parent?, name?, components?, prefab?, index?, props?, as?} (takes the parent's layer), duplicate_node {node, parent?, name?, index?, props?, as?}, remove_node {node}, move_node {node, parent, index?}, add_component {node, component, props?}, remove_component {node, component}, create_prefab {node, url} (node becomes its instance). Values: plain JSON; enums by name or number; vectors/colors as objects (partial ok) or \"#rrggbb\"; assets by db:// URL or UUID; node refs by path/UUID/$alias; component refs by node or {node, component}; data objects (Button clickEvents items) as {field: value}; null clears. Values are read back and verified. If an op fails nothing is saved and the asset is reloaded from disk. Refuses to run over unsaved changes unless save:false or discardUnsaved:true. backend headless edits the target file on disk without Creator (target required); ops on prefab instances (create_node with prefab, create_prefab, edits inside a nested instance) are unsupported there.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["ops"],
            properties: {
                target: { type: "string", minLength: 1, description: "Scene or prefab: db:// URL, UUID or project path." },
                backend: { type: "string", enum: ["editor", "headless"], default: "editor" },
                expectedSha256: {
                    type: "string", pattern: "^[0-9a-fA-F]{64}$",
                    description: "Headless only. Pass sourceSha256 from a dry run to reject a changed file before applying ops.",
                },
                ops: {
                    type: "array",
                    maxItems: 200,
                    items: {
                        type: "object",
                        additionalProperties: false,
                        required: ["op"],
                        properties: {
                            op: { type: "string", enum: ["set", "create_node", "duplicate_node", "remove_node", "move_node", "add_component", "remove_component", "create_prefab"] },
                            node: nodeRef,
                            parent: nodeRef,
                            component: { type: "string", minLength: 1, description: "Component type (cc.Label, MyScript), Type#n for the nth of that type, or component UUID." },
                            components: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20 },
                            props: { type: "object" },
                            name: { type: "string", minLength: 1 },
                            prefab: { type: "string", minLength: 1, description: "create_node: prefab asset to instantiate (stays linked to the prefab)." },
                            unlink: { type: "boolean", description: "create_node with prefab: plain copy without the prefab link." },
                            url: { type: "string", minLength: 1, description: "create_prefab: new prefab asset, db://assets/....prefab" },
                            index: { type: "integer", minimum: 0, description: "Sibling index." },
                            keepWorldTransform: { type: "boolean" },
                            as: { type: "string", minLength: 1, description: "Alias of the created node for later ops ($alias)." },
                        },
                    },
                },
                save: { type: "boolean", default: true },
                discardUnsaved: { type: "boolean", default: false, description: "First throw away unsaved changes in the open scene/prefab (reload it from disk). ops may be empty." },
                restore: { type: "boolean", default: true, description: "Reopen the previously open scene/prefab afterwards when target switched it." },
                dryRun: { type: "boolean", default: false, description: "Verify without saving. Headless returns sourceSha256 and a compact review for Prefabs." },
                waitMs: waitMsSchema,
            },
        },
    },
    {
        name: "cocos_asset",
        description:
            "Asset-db file operations, each waits for the import to finish. create {url, content | json} writes a text asset (omit both for a folder); copy / move {source, url}; delete {url}; reimport {url}; import {source, url, imageType?} brings a file or a whole folder from outside the project in as url (every target is checked first: existing ones are a conflict unless overwrite), imageType sets how imported images import (sprite-frame for UI). URLs are db://assets/... or project paths. Creator templates can be copied from db://internal/default_file_content/ (e.g. scene/default.scene, prefab/default.prefab). To read assets use cocos_query.",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["action", "url"],
            properties: {
                action: { type: "string", enum: ["create", "copy", "move", "delete", "reimport", "import"] },
                url: { type: "string", minLength: 1 },
                source: { type: "string", minLength: 1, description: "copy / move: asset to copy; import: absolute file or folder path outside the project's assets." },
                imageType: { type: "string", enum: ["sprite-frame", "texture", "normal map", "texture cube", "raw"], description: "import: import type for the images brought in." },
                content: { type: "string" },
                json: { description: "create: value written as formatted JSON." },
                overwrite: { type: "boolean", default: false },
                waitMs: waitMsSchema,
            },
        },
    },
    {
        name: "cocos_capture",
        description:
            "Screenshot saved as PNG under temp/cocos-mcp/captures/ and returned inline. view scene (default) = Creator's scene view with gizmos and the editor camera; focus = node to frame first. view game = what the scene's game cameras render at the project's design resolution (times scale), no editor overlays, transparent unless background is given; includes unsaved edits; Widget layout is as laid out in the editor; in prefab mode the prefab is shown through the Canvas Creator wraps it in (only UI_2D-layer nodes show, as at runtime).",
        inputSchema: {
            type: "object",
            additionalProperties: false,
            properties: {
                view: { type: "string", enum: ["scene", "game"], default: "scene" },
                focus: nodeRef,
                maxWidth: { type: "integer", minimum: 64, maximum: 4096, description: "Downscale wider images to this width. Default 1024 for scene; none for game (caps scale)." },
                scale: { type: "number", minimum: 0.1, maximum: 4, default: 1, description: "game: output size relative to the design resolution." },
                background: { type: "string", pattern: "^#[0-9a-fA-F]{6}$", description: "game: fill behind the render, e.g. #000000. Default transparent." },
                frames: { type: "integer", minimum: 1, maximum: 30, default: 2, description: "game: frames rendered before reading pixels, so freshly loaded assets show." },
                inline: { type: "boolean", default: true, description: "Return the image in the tool result (false: path only)." },
                waitMs: { type: "integer", minimum: 0, description: "Accepted like on every other tool; a capture always answers when the image is ready (a few seconds at most)." },
            },
        },
    },
];

const REQUIRED_BY_OP = {
    set: ["node", "props"],
    create_node: [],
    duplicate_node: ["node"],
    create_prefab: ["node", "url"],
    remove_node: ["node"],
    move_node: ["node", "parent"],
    add_component: ["node", "component"],
    remove_component: ["node", "component"],
};
const ALLOWED_BY_OP = {
    set: ["node", "component", "props"],
    create_node: ["parent", "name", "components", "prefab", "unlink", "index", "props", "as"],
    duplicate_node: ["node", "parent", "name", "index", "props", "as"],
    create_prefab: ["node", "url", "as"],
    remove_node: ["node"],
    move_node: ["node", "parent", "index", "keepWorldTransform"],
    add_component: ["node", "component", "props"],
    remove_component: ["node", "component"],
};

function checkOps(ops) {
    ops.forEach((op, i) => {
        for (const key of REQUIRED_BY_OP[op.op]) {
            if (op[key] === undefined) throw fail(ERROR_CODES.INVALID_PARAMS, `ops[${i}] (${op.op}): ${key} is required`);
        }
        for (const key of Object.keys(op)) {
            if (key !== "op" && !ALLOWED_BY_OP[op.op].includes(key)) throw fail(ERROR_CODES.INVALID_PARAMS, `ops[${i}] (${op.op}): ${key} is not used by this op (allowed: ${ALLOWED_BY_OP[op.op].join(", ")})`);
        }
        if (op.as !== undefined && !/^[A-Za-z_][\w-]*$/.test(op.as)) throw fail(ERROR_CODES.INVALID_PARAMS, `ops[${i}]: alias must be an identifier`);
    });
}

/** 资源 URL 参数：db:// 或工程路径 → db://assets/...；只允许 assets 下的写操作。 */
function toWritableUrl(projectDir, input) {
    let url = input;
    if (!url.startsWith("db://")) {
        const absolute = path.isAbsolute(url) ? url : path.join(projectDir, url);
        const relative = path.relative(projectDir, absolute).replace(/\\/g, "/");
        if (relative.startsWith("..") || path.isAbsolute(relative)) throw fail(ERROR_CODES.INVALID_PARAMS, `path is outside the project: ${input}`);
        url = "db://" + relative;
    }
    url = url.replace(/\/+$/, "");
    if (!url.startsWith("db://assets/")) throw fail(ERROR_CODES.INVALID_PARAMS, `only assets under db://assets/ can be written: ${input}`);
    return url;
}

const IMAGE_FILE = /\.(png|jpe?g|webp|bmp|tga|tiff?|psd|hdr|exr)$/i;
const IMPORT_FILE_LIMIT = 5000;

/** 要导入的文件和文件夹（第一项是源本身）及其目标 URL。源必须存在、是绝对路径、不在本工程的 assets 下（那里用 copy / move）。 */
function importPlan(projectDir, source, url) {
    if (!path.isAbsolute(source)) throw fail(ERROR_CODES.INVALID_PARAMS, `import source must be an absolute path: ${source}`);
    if (!fs.existsSync(source)) throw fail(ERROR_CODES.NOT_FOUND, `import source not found: ${source}`);
    const inAssets = path.relative(path.join(projectDir, "assets"), source);
    if (!inAssets.startsWith("..") && !path.isAbsolute(inAssets)) throw fail(ERROR_CODES.INVALID_PARAMS, `${source} is already in the project; use copy or move`);
    if (!url.startsWith("db://assets/")) throw fail(ERROR_CODES.INVALID_PARAMS, `import target must be under db://assets/: ${url}`);
    const plan = [];
    const walk = (file, target) => {
        if (plan.length >= IMPORT_FILE_LIMIT) throw fail(ERROR_CODES.INVALID_PARAMS, `${source} has more than ${IMPORT_FILE_LIMIT} files and folders; import it in parts`);
        const directory = fs.statSync(file).isDirectory();
        plan.push({ path: file, url: target, directory });
        if (directory) for (const name of fs.readdirSync(file).sort()) if (!name.endsWith(".meta")) walk(path.join(file, name), `${target}/${name}`);
    };
    walk(source, url);
    return plan;
}

function briefAsset(info) {
    if (!info) return null;
    const out = { url: info.url, uuid: info.uuid, type: info.type, importer: info.importer };
    if (info.isDirectory) out.isDirectory = true;
    if (info.imported === false) out.imported = false;
    if (info.invalid) out.invalid = true;
    const subs = Object.values(info.subAssets || {});
    if (subs.length) out.subAssets = subs.slice(0, 30).map((sub) => ({ name: sub.name, uuid: sub.uuid, type: sub.type }));
    return out;
}

/**
 * @param {{projectDir: string, link: object, ops: import("./editor-ops").EditorOps, runJob: Function, paths: object, headless: import("./headless-link").HeadlessLink, creatorProbe: Function}} ctx
 */
function createSceneTools(ctx) {
    const { ops, link, runJob, projectDir, headless } = ctx;

    const HEADLESS_REQUEST_MS = 10 * 60 * 1000;

    const requireOnline = ctx.requireEditor || (() => link.ensureOnline());

    /** Check the target while holding the asset lock. A disconnected editor can still have unsaved changes. */
    async function checkHeadlessWrite(target) {
        const retry = { retryable: true, retryAfterMs: 2000 };
        const busy = (message) => fail(ERROR_CODES.EDITOR_BUSY, `${message}. Check cocos_status and retry after Creator is ready.`, retry);
        if (!link.online) {
            if (link.state() === "reloading") throw link.offlineError();
            const knownProject = Boolean(link.connectedAt)
                || fs.existsSync(path.join(projectDir, "extensions/cocos-client-mcp-bridge/package.json"))
                || fs.existsSync(path.join(projectDir, "library"))
                || fs.existsSync(path.join(projectDir, "temp/programming"));
            const running = await ctx.creatorProbe({ fresh: knownProject });
            // The bridge may have connected or disconnected while the OS query was running.
            if (!link.online) {
                if (link.state() === "reloading") throw link.offlineError();
                if (running === true) {
                    throw fail(ERROR_CODES.CONFLICT, "Creator is running this project without a connected bridge. Connect the bridge and use the editor backend, or close the project before a headless write.", retry);
                }
                if (running === false) return;
                if (knownProject) throw fail(ERROR_CODES.EDITOR_BUSY, `Cannot confirm whether Creator has this project open. ${creatorProbeHint()}`);
                // A sample copied into a clean directory can run even on hosts without process inspection.
                return "Could not inspect Creator processes for this clean project. Keep the project closed during headless writes.";
            }
        }
        const peer = link.peer;
        if (link.assetDbReady === false || link.compiling) throw busy("Creator is compiling or importing assets");
        const info = await ops.resolveAsset(target);
        if (!info?.uuid || !info.url || info.invalid || info.imported === false) throw busy(`Cannot identify ${target} in Creator`);
        const state = await ops.sceneState();
        const matches = (entry) => entry.uuid === info.uuid || entry.url === info.url;
        const conflict = () => fail(ERROR_CODES.CONFLICT, `${info.url} is open in Creator. Use the editor backend or close its tab first.`);
        if (state && matches(state)) throw conflict();
        if (!state?.ready || !state.uuid || !state.url) throw busy("Cannot identify the scene or Prefab open in Creator");
        const tabs = await ops.msg("scene", "multi-scene-query");
        if (!Array.isArray(tabs) || tabs.some((tab) => !tab?.uuid && !tab?.url)) throw busy("Cannot verify Creator's open tabs");
        if (tabs.some(matches)) throw conflict();
        if (!link.online || link.peer !== peer || link.compiling || link.assetDbReady === false || link.sceneReady === false) {
            throw busy("The editor connection or project state changed during the write check");
        }
    }

    async function sceneSummary() {
        const state = await ops.sceneState();
        const tabs = await ops.msg("scene", "multi-scene-query").catch(() => null);
        const out = { mode: state.mode, ready: state.ready, dirty: state.dirty, current: state.url ? { url: state.url, uuid: state.uuid, type: state.type } : null };
        if (Array.isArray(tabs)) out.tabs = tabs.map((tab) => ({ url: tab.url, uuid: tab.uuid, dirty: Boolean(tab.dirty) }));
        if (!state.url) out.note = "untitled scene (never saved)";
        return out;
    }

    /** 按顺序执行编辑操作；返回每一步的摘要。 */
    async function applyOps(batch, state, job, createdAssets) {
        const aliases = {};
        const applied = [];
        let { list, rootUuid } = await ops.nodes(state);
        const refresh = async () => {
            ({ list, rootUuid } = await ops.nodes(state));
        };
        const prefabRoot = state.mode === "prefab" ? list.find((node) => node.depth === 0) : null;
        const defaultParent = () => (prefabRoot ? prefabRoot.uuid : rootUuid);
        const moveToIndex = async (uuid, index) => {
            await refresh();
            const entry = list.find((node) => node.uuid === uuid);
            if (!entry || entry.index === index) return;
            const siblings = list.filter((node) => node.parent === entry.parent).length;
            const wanted = Math.min(index, siblings - 1);
            if (wanted === entry.index) return;
            await ops.msg("scene", "move-array-element", { uuid: entry.parent, path: "children", target: entry.index, offset: wanted - entry.index });
            await refresh();
            const after = list.find((node) => node.uuid === uuid);
            if (!after || after.index !== wanted) throw fail(ERROR_CODES.EXEC_FAILED, `could not move node to sibling index ${index} (now at ${after && after.index})`);
        };

        /** 添加组件并核对；返回新增的组件类型（含引擎自动补上的依赖组件）。 */
        const addComponent = async (uuid, component) => {
            const before = (await ops.nodeDump(uuid)).__comps__.length;
            await ops.msg("scene", "create-component", { uuid, component });
            const dump = await ops.nodeDump(uuid);
            if (dump.__comps__.length <= before) {
                throw fail(ERROR_CODES.NOT_FOUND, `component class not found or not addable: ${component} (script not compiled, wrong class name, or it conflicts with an existing component)`);
            }
            return dump.__comps__.slice(before).map((comp) => comp.type);
        };

        /** 新建的节点沿用父节点的 layer（Creator 的 create-node 一律给 DEFAULT，放在 UI 节点下不会被 UI 相机渲染）。 */
        const inheritLayer = async (uuid, parentUuid) => {
            if (!list.some((node) => node.uuid === parentUuid)) return;
            const parentLayer = (await ops.nodeDump(parentUuid)).layer;
            const own = (await ops.nodeDump(uuid)).layer;
            if (!parentLayer || !own || parentLayer.value === own.value) return;
            await ops.msg("scene", "set-property", { uuid, path: "layer", dump: { type: own.type, value: parentLayer.value } });
        };

        for (let i = 0; i < batch.length; i++) {
            const op = batch[i];
            job.setPhase("applying", { op: i, of: batch.length, kind: op.op });
            job.throwIfCancelled();
            try {
                if (op.op === "set") {
                    const node = ops.resolveNode(op.node, list, aliases);
                    const done = await ops.setProps({ uuid: node.uuid, component: op.component, props: op.props, list, aliases });
                    if (!op.component && op.props.name !== undefined) await refresh();
                    applied.push({ op: "set", node: node.path, props: done.length });
                } else if (op.op === "create_node") {
                    const parent = op.parent ? ops.resolveNode(op.parent, list, aliases).uuid : defaultParent();
                    const request = { parent };
                    if (op.name) request.name = op.name;
                    let prefabInfo = null;
                    if (op.prefab) {
                        prefabInfo = await ops.resolveAsset(op.prefab);
                        if (prefabInfo.type !== "cc.Prefab") throw fail(ERROR_CODES.INVALID_PARAMS, `not a prefab: ${prefabInfo.url} (${prefabInfo.type})`);
                        if (state.mode === "prefab" && prefabInfo.uuid === state.uuid) throw fail(ERROR_CODES.INVALID_PARAMS, "cannot instantiate a prefab inside itself");
                        // 不带 type 时 Creator 只复制节点、不保留 Prefab 关联
                        Object.assign(request, { assetUuid: prefabInfo.uuid, type: "cc.Prefab", unlinkPrefab: op.unlink === true });
                    }
                    const created = await ops.msg("scene", "create-node", request);
                    const uuid = Array.isArray(created) ? created[0] : created;
                    await refresh();
                    const made = uuid && list.find((node) => node.uuid === uuid);
                    if (!made) throw fail(ERROR_CODES.EXEC_FAILED, "Creator did not create the node");
                    if (prefabInfo && !op.unlink && made.prefab !== prefabInfo.uuid) throw fail(ERROR_CODES.EXEC_FAILED, `the new node is not linked to ${prefabInfo.url}`);
                    if (prefabInfo && op.unlink && made.prefab) throw fail(ERROR_CODES.EXEC_FAILED, "Creator kept the prefab link although unlink was requested");
                    // create-node 的 components 参数在 3.8.8 不生效，逐个添加并核对
                    if (!op.prefab && !(op.props && op.props.layer !== undefined)) await inheritLayer(uuid, parent);
                    for (const component of op.components || []) {
                        // Creator 3.8.8 can attach UITransform when creating a Canvas child, or as a Label/Sprite dependency.
                        if (component === "cc.UITransform" && (await ops.nodeDump(uuid)).__comps__.some((item) => item.type === component)) continue;
                        await addComponent(uuid, component);
                    }
                    if (op.as) aliases[op.as] = uuid;
                    if (op.props) await ops.setProps({ uuid, props: op.props, list, aliases });
                    if (op.index !== undefined) await moveToIndex(uuid, op.index);
                    await refresh();
                    applied.push({ op: "create_node", node: list.find((node) => node.uuid === uuid).path, uuid });
                } else if (op.op === "duplicate_node") {
                    const source = ops.resolveNode(op.node, list, aliases);
                    if (prefabRoot && source.uuid === prefabRoot.uuid) throw fail(ERROR_CODES.INVALID_PARAMS, "cannot duplicate the prefab root node");
                    const created = await ops.msg("scene", "duplicate-node", source.uuid);
                    const uuid = Array.isArray(created) ? created[0] : created;
                    await refresh();
                    if (!uuid || !list.some((node) => node.uuid === uuid)) throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not duplicate ${source.path}`);
                    if (op.parent) {
                        const parent = ops.resolveNode(op.parent, list, aliases);
                        if (parent.uuid !== source.parent) {
                            await ops.msg("scene", "set-parent", { parent: parent.uuid, uuids: [uuid], keepWorldTransform: false });
                            await refresh();
                            if (list.find((node) => node.uuid === uuid).parent !== parent.uuid) throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not move the copy under ${parent.path}`);
                        }
                    }
                    if (op.as) aliases[op.as] = uuid;
                    const nodeProps = Object.assign({}, op.name ? { name: op.name } : {}, op.props);
                    if (Object.keys(nodeProps).length) await ops.setProps({ uuid, props: nodeProps, list, aliases });
                    if (op.index !== undefined) await moveToIndex(uuid, op.index);
                    await refresh();
                    applied.push({ op: "duplicate_node", node: list.find((node) => node.uuid === uuid).path, uuid, from: source.path });
                } else if (op.op === "create_prefab") {
                    const node = ops.resolveNode(op.node, list, aliases);
                    if (prefabRoot && node.uuid === prefabRoot.uuid) throw fail(ERROR_CODES.INVALID_PARAMS, "the prefab root is already this prefab; pick a child node");
                    const url = toWritableUrl(projectDir, op.url);
                    if (!url.endsWith(".prefab")) throw fail(ERROR_CODES.INVALID_PARAMS, `prefab url must end with .prefab: ${url}`);
                    // 空文件名（目录/.prefab）或空路径段会在资源入口里留下无名 .meta，资源入口生成随后报 “conflicting records”
                    if (/\/\.prefab$/.test(url) || url.slice("db://".length).split("/").some((part) => part === "" || part.trim() !== part)) {
                        throw fail(ERROR_CODES.INVALID_PARAMS, `prefab url needs a file name and no empty or space-padded path parts: ${url}`);
                    }
                    // 目标已存在时 Creator 会弹覆盖确认框，这里直接拒绝
                    if (await ops.resolveAsset(url, { optional: true })) throw fail(ERROR_CODES.CONFLICT, `asset already exists: ${url}`);
                    await ops.msg("scene", "create-prefab", node.uuid, url);
                    const info = await ops.resolveAsset(url, { optional: true });
                    if (!info || info.type !== "cc.Prefab") throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not create ${url}`);
                    createdAssets.push(url);
                    await refresh();
                    // Creator 用一个新节点替换原节点：UUID 变了，名字变成 Prefab 文件名
                    const instance = list.find((entry) => entry.prefab === info.uuid && entry.parent === node.parent);
                    if (!instance) throw fail(ERROR_CODES.EXEC_FAILED, `prefab ${url} was created but its instance was not found in the scene`);
                    for (const [alias, uuid] of Object.entries(aliases)) if (uuid === node.uuid) aliases[alias] = instance.uuid;
                    if (op.as) aliases[op.as] = instance.uuid;
                    applied.push({ op: "create_prefab", prefab: { url, uuid: info.uuid }, node: instance.path, uuid: instance.uuid, replaced: node.path });
                } else if (op.op === "remove_node") {
                    const node = ops.resolveNode(op.node, list, aliases);
                    if (prefabRoot && node.uuid === prefabRoot.uuid) throw fail(ERROR_CODES.INVALID_PARAMS, "cannot remove the prefab root node");
                    await ops.msg("scene", "remove-node", { uuid: node.uuid });
                    await refresh();
                    if (list.some((entry) => entry.uuid === node.uuid)) throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not remove ${node.path}`);
                    applied.push({ op: "remove_node", node: node.path });
                } else if (op.op === "move_node") {
                    const node = ops.resolveNode(op.node, list, aliases);
                    const parent = ops.resolveNode(op.parent, list, aliases);
                    if (parent.uuid === node.uuid || parent.path.startsWith(node.path + "/")) throw fail(ERROR_CODES.INVALID_PARAMS, "cannot move a node under itself");
                    if (node.parent !== parent.uuid) {
                        await ops.msg("scene", "set-parent", { parent: parent.uuid, uuids: [node.uuid], keepWorldTransform: op.keepWorldTransform === true });
                        await refresh();
                        const moved = list.find((entry) => entry.uuid === node.uuid);
                        if (!moved || moved.parent !== parent.uuid) throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not move ${node.path} under ${parent.path}`);
                    }
                    if (op.index !== undefined) await moveToIndex(node.uuid, op.index);
                    applied.push({ op: "move_node", node: list.find((entry) => entry.uuid === node.uuid).path });
                } else if (op.op === "add_component") {
                    const node = ops.resolveNode(op.node, list, aliases);
                    const added = await addComponent(node.uuid, op.component);
                    if (op.props) await ops.setProps({ uuid: node.uuid, component: op.component, props: op.props, list, aliases });
                    await refresh();
                    applied.push({ op: "add_component", node: node.path, added });
                } else if (op.op === "remove_component") {
                    const node = ops.resolveNode(op.node, list, aliases);
                    const dump = await ops.nodeDump(node.uuid);
                    const index = ops.findComponent(dump, op.component);
                    const uuid = dump.__comps__[index].value.uuid.value;
                    await ops.msg("scene", "remove-component", { uuid });
                    const after = await ops.nodeDump(node.uuid);
                    if (after.__comps__.some((comp) => comp.value.uuid.value === uuid)) {
                        throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not remove ${dump.__comps__[index].type} from ${node.path} (another component may depend on it)`);
                    }
                    await refresh();
                    applied.push({ op: "remove_component", node: node.path, removed: dump.__comps__[index].type });
                }
            } catch (error) {
                const wire = toWireError(error);
                throw new CocosMcpError(wire.code, `ops[${i}] (${op.op}): ${wire.message}`, { retryable: wire.retryable, details: { failedOp: i, applied } });
            }
        }
        return { applied, aliases };
    }

    const handlers = {
        async cocos_query({ kind, target, node, depth, find, components, props, asset, include, pattern, ccType, offset, limit, waitMs, resaved }) {
            if (kind === "check" || (target && (kind === "tree" || kind === "node"))) {
                if (kind === "check" && !target && !pattern) throw fail(ERROR_CODES.INVALID_PARAMS, "target or pattern is required for kind check");
                if (kind === "node" && !node) throw fail(ERROR_CODES.INVALID_PARAMS, "node is required for kind node");
                const params = kind === "tree" ? { target, node, depth, find, offset, limit } : kind === "node" ? { target, node, components, props } : { target, pattern, offset, limit, resaved };
                return runJob({
                    tool: "cocos_query",
                    summary: `headless ${kind}: ${target || pattern}`,
                    lockKeys: [],
                    waitMs,
                    run: () => headless.request(kind, params, HEADLESS_REQUEST_MS),
                });
            }
            if (target) throw fail(ERROR_CODES.INVALID_PARAMS, `target is only used by kinds tree, node and check (got ${kind})`);
            await requireOnline();
            if (kind === "scene") return sceneSummary();
            if (kind === "tree") {
                const state = await ops.sceneState();
                let { list } = await ops.nodes(state);
                let baseDepth = 0;
                if (node) {
                    const start = ops.resolveNode(node, list);
                    list = list.filter((entry) => entry.uuid === start.uuid || entry.path.startsWith(start.path + "/"));
                    baseDepth = start.depth;
                }
                if (depth !== undefined) list = list.filter((entry) => entry.depth - baseDepth <= depth);
                if (find) {
                    const wanted = find.toLowerCase();
                    const bare = (type) => type.toLowerCase().replace(/^cc\./, "");
                    list = list.filter((entry) => entry.name.toLowerCase().includes(wanted) || entry.components.some((type) => bare(type) === bare(wanted)));
                }
                const total = list.length;
                const rows = [];
                let bytes = 0;
                let index = offset;
                const max = limit || 2000;
                for (; index < list.length && rows.length < max; index++) {
                    const entry = list[index];
                    const row = { path: entry.path, uuid: entry.uuid };
                    if (entry.components.length) row.components = entry.components;
                    if (!entry.active) row.active = false;
                    if (entry.prefab) row.prefab = entry.prefab;
                    if (depth !== undefined && entry.depth - baseDepth === depth && entry.childCount) row.children = entry.childCount;
                    const size = JSON.stringify(row).length + 1;
                    if (!limit && rows.length && bytes + size > RESULT_BUDGET_BYTES) break;
                    bytes += size;
                    rows.push(row);
                }
                const out = { mode: state.mode, current: state.url || null, total, offset, returned: rows.length, nodes: rows };
                if (index < total) out.nextOffset = index;
                return out;
            }
            if (kind === "node") {
                if (!node) throw fail(ERROR_CODES.INVALID_PARAMS, "node is required for kind node");
                const state = await ops.sceneState();
                const { list } = await ops.nodes(state);
                const entry = ops.resolveNode(node, list);
                const view = await ops.describeNode(entry, { components, props });
                view.childNodes = list.filter((item) => item.parent === entry.uuid).slice(0, 50).map((item) => item.path.split("/").pop());
                view.space = nodeSpace(list, entry, view.position, view.layer);
                return view;
            }
            if (kind === "asset") {
                if (!asset) throw fail(ERROR_CODES.INVALID_PARAMS, "asset is required for kind asset");
                const info = await ops.resolveAsset(asset);
                const out = briefAsset(info);
                out.file = info.file;
                for (const item of include || []) {
                    if (item === "meta") out.meta = await ops.msg("asset-db", "query-asset-meta", info.uuid);
                    if (item === "dependencies") out.dependencies = await ops.msg("asset-db", "query-asset-dependencies", info.uuid).catch((error) => `unavailable: ${error.message}`);
                    if (item === "users") out.users = await ops.msg("asset-db", "query-asset-users", info.uuid).catch((error) => `unavailable: ${error.message}`);
                }
                return out;
            }
            // assets
            if (!pattern && !ccType) throw fail(ERROR_CODES.INVALID_PARAMS, "pattern or ccType is required for kind assets");
            const options = {};
            if (pattern) options.pattern = pattern;
            if (ccType) options.ccType = ccType;
            const found = (await ops.msg("asset-db", "query-assets", options)) || [];
            const max = limit || 100;
            const page = found.slice(offset, offset + max).map((info) => ({ url: info.url, uuid: info.uuid, type: info.type }));
            const out = { total: found.length, offset, returned: page.length, assets: page };
            if (offset + page.length < found.length) out.nextOffset = offset + page.length;
            return out;
        },

        async cocos_edit({ target, backend, ops: batch, save, discardUnsaved, restore, dryRun, expectedSha256, waitMs }) {
            checkOps(batch);
            if (expectedSha256 !== undefined && backend !== "headless") {
                throw fail(ERROR_CODES.INVALID_PARAMS, "expectedSha256 requires backend headless");
            }
            if (backend === "headless") {
                if (!target) throw fail(ERROR_CODES.INVALID_PARAMS, "backend headless needs target (the file to edit)");
                if (!batch.length) throw fail(ERROR_CODES.INVALID_PARAMS, "ops is empty");
                if (discardUnsaved) throw fail(ERROR_CODES.INVALID_PARAMS, "discardUnsaved applies to the editor backend only");
                if (!save && !dryRun) throw fail(ERROR_CODES.INVALID_PARAMS, "the headless backend keeps nothing in memory between calls; use dryRun:true to try a batch without writing");
                return runJob({
                    tool: "cocos_edit",
                    summary: `headless ${target}: ${batch.length} ops${dryRun ? " (dry run)" : ""}`,
                    lockKeys: ["asset-db"],
                    waitMs,
                    run: async (job) => {
                        job.setPhase("checking");
                        const warning = dryRun ? undefined : await checkHeadlessWrite(target);
                        job.throwIfCancelled();
                        job.setPhase("editing");
                        const result = await headless.request("edit", { target, ops: batch, dryRun, save, expectedSha256 }, HEADLESS_REQUEST_MS);
                        if (warning) result.editorWarning = warning;
                        if (result.saved && link.online) {
                            job.setPhase("refreshing-editor");
                            try {
                                await ops.msg("asset-db", "refresh-asset", result.target.url);
                                result.editorRefreshed = true;
                            } catch (error) {
                                result.editorRefreshed = false;
                                result.note = `saved, but Creator was not told to reimport it: ${error.message}`;
                            }
                        }
                        return result;
                    },
                });
            }
            if (!batch.length && !discardUnsaved) throw fail(ERROR_CODES.INVALID_PARAMS, "ops is empty");
            await requireOnline();
            return runJob({
                tool: "cocos_edit",
                summary: `${target || "current"}: ${batch.length} ops${dryRun ? " (dry run)" : ""}`,
                lockKeys: ["asset-db", "editor-scene"],
                waitMs,
                run: async (job) => {
                    job.setPhase("checking");
                    const before = await ops.sceneState();
                    if (!before.ready) throw fail(ERROR_CODES.EDITOR_BUSY, "scene is not ready", { retryable: true, retryAfterMs: 2000 });
                    if (before.mode !== "general" && before.mode !== "prefab") {
                        throw fail(ERROR_CODES.CONFLICT, `editor is in ${before.mode} mode; leave it before editing`);
                    }
                    let dirtyBefore = await ops.flushDirty();
                    let discarded;
                    if (dirtyBefore && discardUnsaved) {
                        if (!before.url) throw fail(ERROR_CODES.CONFLICT, "the open scene is untitled and has no file to reload; its unsaved changes cannot be discarded here");
                        job.setPhase("discarding", { url: before.url });
                        await ops.reloadFromDisk();
                        dirtyBefore = false;
                        discarded = before.url;
                    }
                    const targetInfo = target ? await ops.resolveAsset(target) : null;
                    const switching = Boolean(targetInfo && targetInfo.uuid !== before.uuid);
                    const willSave = save && !dryRun;
                    if (dirtyBefore && switching) {
                        throw fail(ERROR_CODES.CONFLICT, `${before.url || "the open scene"} has unsaved changes; save them in Creator or pass discardUnsaved:true before editing ${targetInfo.url}`);
                    }
                    if (dirtyBefore && (willSave || dryRun)) {
                        throw fail(ERROR_CODES.CONFLICT, `${before.url || "the open scene"} has unsaved changes; save them in Creator, pass discardUnsaved:true to drop them, or save:false to edit on top of them`);
                    }
                    if (!targetInfo && !before.url && willSave) {
                        throw fail(ERROR_CODES.CONFLICT, "the open scene is untitled; pass target, or save:false");
                    }
                    if (switching) {
                        job.setPhase("opening", { url: targetInfo.url });
                        await ops.openAsset(targetInfo);
                    }
                    const state = switching ? await ops.sceneState() : before;
                    const current = targetInfo || (state.url ? { uuid: state.uuid, url: state.url, type: state.type } : null);
                    const result = { target: current ? { url: current.url, uuid: current.uuid, type: current.type } : null };
                    if (discarded) result.discardedUnsaved = discarded;
                    if (!batch.length) return result;
                    const signature = dirtyBefore ? null : await ops.structureSignature(state);
                    const createdAssets = [];
                    /** 从磁盘重载并核对节点结构回到了编辑前；本批次新建的 Prefab 资源一并删掉。 */
                    const rollback = async () => {
                        await ops.reloadFromDisk();
                        for (const url of createdAssets.splice(0)) await ops.msg("asset-db", "delete-asset", url);
                        if ((await ops.structureSignature(state)) !== signature) throw fail(ERROR_CODES.EXEC_FAILED, "scene structure differs from before the edit after reloading");
                    };
                    let outcome;
                    try {
                        outcome = await applyOps(batch, state, job, createdAssets);
                    } catch (error) {
                        const details = Object.assign({}, error.details);
                        if (!dirtyBefore) {
                            job.setPhase("rolling-back");
                            await rollback().then(
                                () => { details.rolledBack = true; },
                                (reloadError) => { details.rolledBack = false; details.rollbackError = reloadError.message; },
                            );
                        } else {
                            details.rolledBack = false;
                            details.note = "earlier ops of this batch remain in the editor, unsaved";
                            if (createdAssets.length) details.createdAssets = createdAssets.slice();
                        }
                        if (switching && restore && before.url && details.rolledBack) {
                            await ops.openAsset({ uuid: before.uuid, url: before.url, type: before.type }).catch(() => {});
                        }
                        throw new CocosMcpError(error.code || ERROR_CODES.EXEC_FAILED, error.message, { retryable: false, details });
                    }
                    result.applied = outcome.applied;
                    if (Object.keys(outcome.aliases).length) result.aliases = outcome.aliases;
                    if (dryRun) {
                        job.setPhase("rolling-back");
                        await rollback();
                        result.dryRun = true;
                        result.saved = false;
                    } else if (willSave) {
                        job.setPhase("saving");
                        if (current) await ops.assertOpen(current);
                        await ops.msg("scene", "snapshot");
                        await ops.msg("scene", "save-scene");
                        await ops.waitFor(async () => !(await ops.msg("scene", "query-dirty")) || "dirty", 15000, "scene still dirty after save");
                        result.saved = true;
                    } else {
                        await ops.msg("scene", "snapshot");
                        result.saved = false;
                        result.dirty = true;
                    }
                    if (switching && restore && before.url && (willSave || dryRun)) {
                        job.setPhase("restoring", { url: before.url });
                        await ops.openAsset({ uuid: before.uuid, url: before.url, type: before.type });
                        result.restored = before.url;
                    } else if (switching) {
                        result.nowOpen = current.url;
                        if (restore && !before.url) result.note = "the previously open scene was untitled and cannot be reopened";
                    }
                    return result;
                },
            });
        },

        async cocos_asset({ action, url: rawUrl, source, content, json, overwrite, imageType, waitMs }) {
            const url = toWritableUrl(projectDir, rawUrl);
            if ((action === "copy" || action === "move" || action === "import") && !source) throw fail(ERROR_CODES.INVALID_PARAMS, `source is required for ${action}`);
            if (imageType && action !== "import") throw fail(ERROR_CODES.INVALID_PARAMS, "imageType applies to import");
            const incoming = action === "import" ? importPlan(projectDir, source, url) : null;
            if (content !== undefined && json !== undefined) throw fail(ERROR_CODES.INVALID_PARAMS, "pass content or json, not both");
            await requireOnline();
            return runJob({
                tool: "cocos_asset",
                summary: `${action} ${url}`,
                lockKeys: ["asset-db"],
                waitMs,
                run: async (job) => {
                    job.setPhase(action);
                    const existing = await ops.resolveAsset(url, { optional: true });
                    const options = { overwrite: overwrite === true, rename: false };
                    let info;
                    if (action === "create") {
                        if (existing && !overwrite) throw fail(ERROR_CODES.CONFLICT, `asset already exists: ${url} (pass overwrite:true)`);
                        const text = json !== undefined ? JSON.stringify(json, null, 2) + "\n" : content === undefined ? null : content;
                        info = await ops.msg("asset-db", "create-asset", url, text, options);
                    } else if (action === "copy" || action === "move") {
                        const from = await ops.resolveAsset(source);
                        if (action === "move" && !from.url.startsWith("db://assets/")) throw fail(ERROR_CODES.INVALID_PARAMS, `only assets under db://assets/ can be moved: ${from.url}`);
                        if (existing && !overwrite) throw fail(ERROR_CODES.CONFLICT, `asset already exists: ${url} (pass overwrite:true)`);
                        info = await ops.msg("asset-db", action === "copy" ? "copy-asset" : "move-asset", from.url, url, options);
                    } else if (action === "import") {
                        // 目标已存在且不覆盖时 Creator 会弹“覆盖 / 重命名 / 取消”对话框，所以逐个先查
                        const taken = [];
                        for (const item of incoming) if (await ops.resolveAsset(item.url, { optional: true })) taken.push(item.url);
                        if (taken.length && !overwrite) throw fail(ERROR_CODES.CONFLICT, `${taken.length} target(s) already exist: ${taken.slice(0, 10).join(", ")}${taken.length > 10 ? ", ..." : ""} (pass overwrite:true)`);
                        await ops.msg("asset-db", "import-asset", incoming[0].path, url, { overwrite: overwrite === true, rename: false });
                        info = await ops.resolveAsset(url, { optional: true });
                        if (!info) throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not import ${source}`);
                        const result = { action, asset: briefAsset(info), files: incoming.filter((item) => !item.directory).length };
                        if (taken.length) result.overwritten = taken.length;
                        if (imageType) {
                            job.setPhase("image type", { imageType });
                            const changed = [];
                            for (const item of incoming.filter((entry) => IMAGE_FILE.test(entry.path))) {
                                const meta = await ops.msg("asset-db", "query-asset-meta", item.url);
                                if (!meta || (meta.userData && meta.userData.type === imageType)) continue;
                                meta.userData = Object.assign({}, meta.userData, { type: imageType });
                                await ops.msg("asset-db", "save-asset-meta", meta.uuid, JSON.stringify(meta));
                                changed.push(item.url);
                            }
                            // 改 meta 后 Creator 异步重新导入；等到图片按新类型导好（sprite-frame 要出现 spriteFrame 子资源）
                            for (const changedUrl of changed) {
                                await ops.waitFor(async () => {
                                    const now = await ops.resolveAsset(changedUrl, { optional: true });
                                    const subs = Object.values((now && now.subAssets) || {});
                                    return imageType !== "sprite-frame" || subs.some((sub) => sub.type === "cc.SpriteFrame") || "reimporting";
                                }, 15000, `${changedUrl} did not reimport as ${imageType}`);
                            }
                            result.imageType = { type: imageType, changed: changed.length };
                            if (changed.length === 1) result.asset = briefAsset(await ops.resolveAsset(changed[0]));
                        }
                        return result;
                    } else if (action === "delete") {
                        if (!existing) throw fail(ERROR_CODES.NOT_FOUND, `asset not found: ${url}`);
                        const state = await ops.sceneState();
                        if (state.uuid === existing.uuid) throw fail(ERROR_CODES.CONFLICT, `${url} is open in the editor; open another scene first`);
                        await ops.msg("asset-db", "delete-asset", url);
                        if (await ops.resolveAsset(url, { optional: true })) throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not delete ${url}`);
                        return { action, deleted: briefAsset(existing) };
                    } else {
                        if (!existing) throw fail(ERROR_CODES.NOT_FOUND, `asset not found: ${url}`);
                        await ops.msg("asset-db", "reimport-asset", url);
                        info = await ops.resolveAsset(url);
                    }
                    if (!info) {
                        info = await ops.resolveAsset(url, { optional: true });
                        if (!info) throw fail(ERROR_CODES.EXEC_FAILED, `Creator did not ${action} ${url}`);
                    }
                    return { action, asset: briefAsset(info) };
                },
            });
        },

        async cocos_capture({ view, focus, maxWidth, scale, background, frames, inline }) {
            await requireOnline();
            if (view === "game") {
                if (focus) throw fail(ERROR_CODES.INVALID_PARAMS, "focus applies to view scene");
                const file = path.join(ctx.paths.runtimeDir, "captures", `game-${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
                const shot = await ops.exec("scene", gameCaptureCode({ file, scale, background, frames, maxWidth: maxWidth || 0 }), { timeoutMs: 20000 + frames * 1000 }).catch((error) => {
                    if (/no enabled game camera/.test(error.message)) throw fail(ERROR_CODES.CONFLICT, error.message.replace(/^.*?(no enabled game camera)/, "$1"));
                    throw error;
                });
                return inlined({ image: Object.assign({ mimeType: "image/png" }, shot) }, inline);
            }
            if (scale !== 1 || background || frames !== 2) throw fail(ERROR_CODES.INVALID_PARAMS, "scale, background and frames apply to view game");
            if (focus) {
                const { list } = await ops.nodes();
                const node = ops.resolveNode(focus, list);
                await ops.msg("scene", "focus-camera", [node.uuid]);
                await new Promise((resolve) => setTimeout(resolve, 400));
            }
            const file = path.join(ctx.paths.runtimeDir, "captures", `scene-${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
            const width = maxWidth || 1024;
            const code = `
                const { webContents } = require("electron");
                const fs = require("fs"); const path = require("path");
                const view = webContents.getAllWebContents().find((w) => w.getURL().startsWith("packages://scene/"));
                if (!view) throw new Error("scene view not found (scene panel closed?)");
                let image = await view.capturePage();
                if (image.isEmpty()) throw new Error("scene view returned an empty image (window hidden?)");
                const size = image.getSize();
                if (size.width > ${Number(width)}) image = image.resize({ width: ${Number(width)}, quality: "good" });
                const png = image.toPNG();
                const file = ${JSON.stringify(file)};
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, png);
                return { path: file, width: image.getSize().width, height: image.getSize().height, bytes: png.length, sourceWidth: size.width, sourceHeight: size.height };
            `;
            const shot = await ops.exec("main", code, { timeoutMs: 20000 });
            return inlined({ image: Object.assign({ mimeType: "image/png" }, shot) }, inline);
        },
    };

    return { definitions: DEFINITIONS, handlers, sceneSummary, checkHeadlessWrite };
}

const SPACE_3D = /^cc\.(MeshRenderer|SkinnedMeshRenderer|SkinnedMeshBatchRenderer|Terrain|DirectionalLight|SphereLight|PointLight|SpotLight|RangedDirectionalLight|ParticleSystem|BoxCollider|SphereCollider|CapsuleCollider|MeshCollider|RigidBody|SkeletalAnimation)$/;

/**
 * 节点属于 UI、2D 还是 3D（对应旧 node detect_type），附判断依据。
 * ui：有 UITransform 且在某个 Canvas 下，由 Canvas 的相机按 UI 层画；2d：世界空间里的 2D（SpriteRenderer，或有 UITransform 却不在 Canvas 下）；3d：其余。
 */
function nodeSpace(list, entry, position, layer) {
    const byUuid = new Map(list.map((item) => [item.uuid, item]));
    let canvas = null;
    for (let current = entry; current; current = byUuid.get(current.parent)) {
        if (current.components.includes("cc.Canvas")) {
            canvas = current;
            break;
        }
    }
    const types = entry.components;
    const has2d = types.includes("cc.UITransform");
    const found3d = types.filter((type) => SPACE_3D.test(type));
    const reasons = [];
    let kind;
    if (has2d && canvas) {
        kind = "ui";
        reasons.push(`has UITransform under Canvas ${canvas.path}`);
    } else if (types.includes("cc.SpriteRenderer")) {
        kind = "2d";
        reasons.push("SpriteRenderer draws a sprite in world space");
    } else if (has2d) {
        kind = "2d";
        reasons.push("has UITransform but no Canvas above it, so no UI camera draws it");
    } else {
        kind = "3d";
        reasons.push(found3d.length ? `3D components: ${found3d.join(", ")}` : "no UITransform; a plain node in world space");
    }
    // UI_2D 是 1 << 25，UI_3D 是 1 << 23
    if (kind === "ui" && typeof layer === "number" && !(layer & ((1 << 25) | (1 << 23)))) reasons.push(`layer ${layer} is not UI_2D; the Canvas camera normally does not draw it`);
    if (kind === "ui" && found3d.length) reasons.push(`also has 3D components: ${found3d.join(", ")}`);
    if (kind !== "3d" && position && Math.abs(position.z || 0) > 1e-3) reasons.push(`position z is ${position.z}; 2D content normally keeps z at 0`);
    return { kind, reasons, transform: kind === "3d" ? "x, y, z all used" : "position x, y; rotation about z; scale x, y" };
}

/** 图片不超过 2 MB 时标记为随结果返回。 */
function inlined(result, inline) {
    if (inline && result.image.bytes <= 2 * 1024 * 1024) result.image.inline = true;
    else if (inline) result.note = `image is ${clip(String(result.image.bytes), 12)} bytes, too large to inline; read it from path`;
    return result;
}

module.exports = { createSceneTools, SCENE_DEFINITIONS: DEFINITIONS, toWritableUrl };
