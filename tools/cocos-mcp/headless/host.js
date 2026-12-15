/* 无头宿主进程：由守护进程 fork，启动引擎、加载项目脚本，然后经 IPC 逐个处理请求。
 * 用法：node host.js <工程目录>。引擎和项目脚本的 console 输出都落到本进程的 stdout/stderr（守护进程把它们接到日志文件）。 */
"use strict";

const { isUtf8 } = require("node:buffer");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { startEngine } = require("./engine");
const { loadProjectScripts, scriptTargetInfo } = require("./project-scripts");
const { AssetIndex } = require("./asset-index");
const { Workspace, HeadlessError, matches } = require("./documents");
const { createClipTools } = require("./clips");

const RESULT_BUDGET_BYTES = 8000;
const fail = (code, message, details) => new HeadlessError(code, message, details);

const normalizeEol = (text) => text.replace(/\r\n/g, "\n");

/** Bound the review in serialized UTF-8 bytes, including escaped strings and warnings. */
function prefabReview(before, after) {
    let diff;
    try {
        diff = require("../../../docs/prefab-diff.js").compare(before, after);
    } catch {
        // A missing comparison helper must not invalidate the engine's own verification.
        return { total: null, needsReview: true, truncated: true, warnings: ["unavailable"], changes: [] };
    }
    if (!diff.ok) return { total: null, needsReview: true, truncated: true, warnings: [diff.error], changes: [] };
    const review = { total: diff.total, needsReview: diff.review, truncated: diff.truncated, warnings: diff.warnings, changes: [] };
    let bytes = Buffer.byteLength(JSON.stringify(review));
    for (const change of diff.changes) {
        bytes += Buffer.byteLength(JSON.stringify(change)) + 1;
        if (bytes > 3900) {
            review.needsReview = true;
            review.truncated = true;
            if (!review.warnings.includes("truncated")) review.warnings.push("truncated");
            break;
        }
        review.changes.push(change);
    }
    return review;
}

/** 第一处不同所在的行，以及两边各自的内容。 */
function firstDifference(disk, resaved) {
    const a = disk.split("\n");
    const b = resaved.split("\n");
    let line = 0;
    while (line < a.length && line < b.length && a[line] === b[line]) line++;
    let changed = 0;
    const seen = new Map();
    for (const item of a) seen.set(item, (seen.get(item) || 0) + 1);
    for (const item of b) {
        const left = seen.get(item) || 0;
        if (left > 0) seen.set(item, left - 1);
        else changed++;
    }
    for (const left of seen.values()) changed += left;
    return { line: line + 1, disk: (a[line] || "").trim().slice(0, 160), resaved: (b[line] || "").trim().slice(0, 160), changedLines: changed, diskLines: a.length, resavedLines: b.length };
}

function globToRegExp(pattern) {
    let source = "";
    for (let i = 0; i < pattern.length; i++) {
        const ch = pattern[i];
        if (ch === "*") {
            if (pattern[i + 1] === "*") {
                source += ".*";
                i++;
                if (pattern[i + 1] === "/") i++;
            } else {
                source += "[^/]*";
            }
        } else if (ch === "?") {
            source += "[^/]";
        } else {
            source += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
        }
    }
    return new RegExp(`^${source}$`, process.platform === "win32" ? "i" : "");
}

function createHost({ projectDir, engine, scripts, assets }) {
    const workspace = new Workspace({ projectDir, engine, assets });
    const { cc } = engine;
    const clips = createClipTools({ cc, workspace, assets, EditorExtends: engine.EditorExtends });

    function info() {
        return {
            pid: process.pid,
            engine: { root: engine.engineRoot, source: engine.engineSource, bootMs: engine.elapsedMs },
            scripts: {
                available: scripts.available,
                modules: scripts.modules,
                failed: scripts.failures.length,
                failures: scripts.failures.slice(0, 5),
                compiledAt: scripts.compiledAt ? new Date(scripts.compiledAt).toISOString() : undefined,
                loadMs: scripts.elapsedMs,
            },
            memoryMb: Math.round(process.memoryUsage().rss / 1048576),
        };
    }

    function header(doc) {
        return { backend: "headless", target: { url: doc.url, uuid: doc.uuid, type: doc.kind === "prefab" ? "cc.Prefab" : "cc.SceneAsset" } };
    }

    function tree({ target, node, depth, find, offset = 0, limit }) {
        const doc = workspace.open(target);
        let list = workspace.nodes(doc);
        let baseDepth = 0;
        if (node) {
            const start = workspace.resolveNode(doc, node, {}, list);
            list = list.filter((entry) => entry === start || entry.path.startsWith(start.path + "/"));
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
            const row = { path: entry.path };
            if (entry.id) row[doc.kind === "scene" ? "uuid" : "fileId"] = entry.id;
            if (entry.components.length) row.components = entry.components;
            if (!entry.active) row.active = false;
            if (entry.prefab) row.prefab = entry.prefab;
            if (depth !== undefined && entry.depth - baseDepth === depth && entry.childCount) row.children = entry.childCount;
            const size = JSON.stringify(row).length + 1;
            if (!limit && rows.length && bytes + size > RESULT_BUDGET_BYTES) break;
            bytes += size;
            rows.push(row);
        }
        const out = Object.assign(header(doc), { total, offset, returned: rows.length, nodes: rows });
        if (index < total) out.nextOffset = index;
        return out;
    }

    function node({ target, node: ref, components, props }) {
        const doc = workspace.open(target);
        const list = workspace.nodes(doc);
        const entry = workspace.resolveNode(doc, ref, {}, list);
        const view = workspace.describeNode(doc, entry, { components, props }, list);
        if (!components && !props && JSON.stringify(view.components).length > RESULT_BUDGET_BYTES) {
            // 粒子系统这类组件一个就有几十 KB：没点名要的时候只给概要，要看就用 components / props 点名
            const omitted = [];
            const bySize = view.components.map((item) => ({ item, bytes: JSON.stringify(item.props).length })).sort((a, b) => b.bytes - a.bytes);
            let total = bySize.reduce((sum, row) => sum + row.bytes, 0);
            for (const row of bySize) {
                if (total <= RESULT_BUDGET_BYTES) break;
                total -= row.bytes;
                row.item.propsOmitted = { count: Object.keys(row.item.props).length, bytes: row.bytes };
                delete row.item.props;
                omitted.push(row.item.type);
            }
            view.note = `props of ${omitted.join(", ")} omitted (large); ask for them with components or props`;
        }
        view.childNodes = list.filter((item) => item.parent === entry).slice(0, 50).map((item) => item.path.split("/").pop());
        if (insideInstance(doc, entry.node) || isInstanceRoot(doc, entry.node)) view.readOnly = "part of a nested prefab instance: edit it with the editor backend";
        return Object.assign(header(doc), view);
    }

    /** 检查一个文件：能否打开、缺失的脚本和资源、无头回存后是否与磁盘上的内容一致。 */
    function checkOne(ref, { writeResaved = false } = {}) {
        let doc;
        try {
            doc = workspace.open(ref);
        } catch (error) {
            return { url: String(ref), ok: false, error: error.message };
        }
        const out = Object.assign({ url: doc.url }, workspace.problems(doc));
        try {
            const resaved = workspace.serialize(doc);
            const disk = normalizeEol(doc.text);
            out.resave = resaved === disk ? "identical" : "different";
            if (resaved !== disk) {
                out.difference = firstDifference(disk, resaved);
                if (writeResaved) {
                    // 回存文本写到工程的 temp 下，调用方拿去和原文件做 diff
                    const dir = path.join(projectDir, "temp", "cocos-mcp", "resave");
                    fs.mkdirSync(dir, { recursive: true });
                    out.resavedFile = path.join(dir, path.basename(doc.file));
                    fs.writeFileSync(out.resavedFile, resaved);
                    out.file = doc.file;
                }
            }
        } catch (error) {
            out.resave = "error";
            out.error = error.message;
        }
        out.ok = out.resave === "identical" && !out.missingScripts.length && !out.missingAssets.length;
        return out;
    }

    function listFiles(pattern) {
        const urlPattern = pattern.startsWith("db://") ? pattern : `db://assets/${pattern.replace(/^\/+/, "")}`;
        const match = globToRegExp(urlPattern);
        const found = [];
        const walk = (dir, url) => {
            let entries;
            try {
                entries = fs.readdirSync(dir, { withFileTypes: true });
            } catch {
                return;
            }
            for (const entry of entries) {
                const childUrl = `${url}/${entry.name}`;
                if (entry.isDirectory()) walk(path.join(dir, entry.name), childUrl);
                else if (/\.(prefab|scene)$/i.test(entry.name) && match.test(childUrl)) found.push(childUrl);
            }
        };
        walk(path.join(projectDir, "assets"), "db://assets");
        return found.sort();
    }

    /** target 指向文件夹时返回它的 db:// 地址。 */
    function folderUrl(ref) {
        const file = ref.startsWith("db://") ? assets.urlToFile(ref) : path.isAbsolute(ref) ? ref : path.join(projectDir, ref);
        try {
            return file && fs.statSync(file).isDirectory() ? assets.fileToUrl(file) : null;
        } catch {
            return null;
        }
    }

    function check({ target, pattern, offset = 0, limit, resaved = false }) {
        if (target) {
            const folder = folderUrl(target);
            if (!folder) return Object.assign({ backend: "headless" }, checkOne(target, { writeResaved: resaved }));
            pattern = `${folder.replace(/\/+$/, "")}/**`;
        }
        const files = listFiles(pattern);
        const max = limit || 200;
        const page = files.slice(offset, offset + max);
        const startedAt = Date.now();
        const counts = { identical: 0, different: 0, error: 0, withMissingScripts: 0, withMissingAssets: 0 };
        const problems = [];
        let bytes = 0;
        let checked = 0;
        for (const url of page) {
            if (bytes > RESULT_BUDGET_BYTES) break;
            const result = checkOne(url);
            checked++;
            if (result.resave === "identical") counts.identical++;
            else if (result.resave === "different") counts.different++;
            else counts.error++;
            if (result.missingScripts && result.missingScripts.length) counts.withMissingScripts++;
            if (result.missingAssets && result.missingAssets.length) counts.withMissingAssets++;
            if (result.ok) continue;
            const row = { url: result.url, resave: result.resave };
            if (result.error) row.error = result.error;
            if (result.difference) row.difference = { line: result.difference.line, changedLines: result.difference.changedLines };
            if (result.missingScripts && result.missingScripts.length) row.missingScripts = result.missingScripts.length;
            if (result.missingAssets && result.missingAssets.length) row.missingAssets = result.missingAssets.length;
            bytes += JSON.stringify(row).length + 1;
            problems.push(row);
        }
        const out = { backend: "headless", pattern, total: files.length, offset, checked, counts, problems, elapsedMs: Date.now() - startedAt };
        if (offset + checked < files.length) out.nextOffset = offset + checked;
        return out;
    }

    /** 筛选条件里的值和读到的值比较：资源可以按 db:// 地址或 UUID 比，其余按 JSON 相等。 */
    function sameValue(actual, wanted) {
        if (typeof wanted === "string" && actual && typeof actual === "object" && ("uuid" in actual || "url" in actual)) return actual.url === wanted || actual.uuid === wanted;
        return JSON.stringify(actual) === JSON.stringify(wanted);
    }

    /** 跨文件找组件：target（文件或文件夹）或 pattern 里的场景和 Prefab，按类型、属性值（where）、文本片段（contains）筛选，
     * 返回每个匹配组件的文件、节点路径、类型、下标和点名的属性。按文件分页，结果写满约 8 KB 时提前结束这一页。 */
    function components({ target, pattern, types, props = [], where, contains, offset = 0, limit }) {
        let files;
        if (target) {
            const folder = folderUrl(target);
            files = folder ? listFiles(`${folder.replace(/\/+$/, "")}/**`) : [target];
        } else {
            files = listFiles(pattern);
        }
        const page = files.slice(offset, offset + (limit || 200));
        const short = (type) => String(type).replace(/^cc\./, "");
        const matches = [];
        const errors = [];
        let bytes = 0;
        let scanned = 0;
        for (const url of page) {
            if (bytes > RESULT_BUDGET_BYTES) break;
            scanned++;
            let doc;
            try {
                doc = workspace.open(url);
            } catch (error) {
                errors.push({ url, error: error.message });
                continue;
            }
            const list = workspace.nodes(doc);
            const context = { list };
            for (const entry of list) {
                entry.node.components.forEach((component, index) => {
                    const type = workspace.componentType(component);
                    if (types && !types.some((wanted) => wanted === type || short(wanted) === short(type))) return;
                    const read = (key) => {
                        try {
                            return workspace.toPlain(component[key], context);
                        } catch (error) {
                            return `[error: ${error.message}]`;
                        }
                    };
                    if (where && !Object.entries(where).every(([key, wanted]) => sameValue(read(key), wanted))) return;
                    if (contains && !Object.entries(contains).every(([key, text]) => String(read(key) === null ? "" : read(key)).toLowerCase().includes(String(text).toLowerCase()))) return;
                    const row = { url: doc.url, path: entry.path, type, index, props: {} };
                    for (const key of props) if (key in component) row.props[key] = read(key);
                    bytes += JSON.stringify(row).length + 1;
                    matches.push(row);
                });
            }
        }
        const out = { backend: "headless", total: files.length, offset, scanned, matches };
        if (errors.length) out.errors = errors;
        if (offset + scanned < files.length) out.nextOffset = offset + scanned;
        return out;
    }

    // ---- 编辑 ----

    function isInstanceRoot(doc, item) {
        return item !== doc.root && Boolean(item._prefab && item._prefab.instance);
    }

    function insideInstance(doc, item) {
        for (let parent = item.parent; parent && parent !== doc.root; parent = parent.parent) {
            if (parent._prefab && parent._prefab.instance) return true;
        }
        return false;
    }

    /** 嵌套 Prefab 实例里的改动要记成属性覆盖，无头后端不做这件事，所以直接拒绝。 */
    function assertOwn(doc, item, what, { allowRoot = false } = {}) {
        if (insideInstance(doc, item) || (!allowRoot && isInstanceRoot(doc, item))) {
            throw fail("unsupported", `${what}: ${workspace.nodeName(item)} belongs to a nested prefab instance; changes there are stored as instance overrides, which the headless backend does not write. Use the editor backend, or edit the nested prefab file itself.`);
        }
    }

    function applyOps(doc, batch) {
        const aliases = {};
        const applied = [];
        const direct = [];
        const touched = new Map();
        const touch = (item, component) => {
            if (!touched.has(item)) touched.set(item, new Set());
            if (component) touched.get(item).add(component);
        };
        const pathOf = (item) => {
            const entry = workspace.nodes(doc).find((candidate) => candidate.node === item);
            return entry ? entry.path : null;
        };
        const setProps = (item, component, props) => {
            const done = workspace.setProps(doc, item, component, props, { aliases, direct, list: workspace.nodes(doc) });
            touch(item, component ? workspace.findComponent(item, component) : null);
            return done;
        };
        const defaultParent = () => doc.root;
        for (let i = 0; i < batch.length; i++) {
            const op = batch[i];
            try {
                const resolve = (ref) => workspace.resolveNode(doc, ref, aliases);
                if (op.op === "set") {
                    const entry = resolve(op.node);
                    assertOwn(doc, entry.node, "set");
                    const done = setProps(entry.node, op.component, op.props);
                    applied.push({ op: "set", node: pathOf(entry.node), props: done.length });
                } else if (op.op === "create_node") {
                    if (op.prefab) throw fail("unsupported", "create_node with prefab needs the editor backend (the headless backend does not create prefab instances)");
                    const parent = op.parent ? resolve(op.parent).node : defaultParent();
                    assertOwn(doc, parent, "create_node under");
                    const made = workspace.createNode(parent, op.name);
                    for (const component of op.components || []) workspace.addComponent(made, component);
                    if (op.as) aliases[op.as] = made;
                    if (op.props) setProps(made, null, op.props);
                    if (op.index !== undefined) workspace.moveNode(made, parent, { index: op.index });
                    touch(made, null);
                    applied.push({ op: "create_node", node: pathOf(made) });
                } else if (op.op === "duplicate_node") {
                    const source = resolve(op.node);
                    if (source.node === doc.root) throw fail("invalid_params", `cannot duplicate the ${doc.kind} root`);
                    assertOwn(doc, source.node, "duplicate_node");
                    const parent = op.parent ? resolve(op.parent).node : source.node.parent;
                    assertOwn(doc, parent, "duplicate_node under");
                    const from = source.path;
                    const copy = workspace.duplicateNode(doc, source.node, parent);
                    if (op.as) aliases[op.as] = copy;
                    const nodeProps = Object.assign({}, op.name ? { name: op.name } : {}, op.props);
                    if (Object.keys(nodeProps).length) setProps(copy, null, nodeProps);
                    if (op.index !== undefined) workspace.moveNode(copy, parent, { index: op.index });
                    touch(copy, null);
                    applied.push({ op: "duplicate_node", node: pathOf(copy), from });
                } else if (op.op === "create_prefab") {
                    throw fail("unsupported", "create_prefab needs the editor backend (a new asset has to be imported by Creator)");
                } else if (op.op === "remove_node") {
                    const entry = resolve(op.node);
                    if (entry.node === doc.root) throw fail("invalid_params", `cannot remove the ${doc.kind} root`);
                    assertOwn(doc, entry.node, "remove_node", { allowRoot: true });
                    workspace.removeNode(entry.node);
                    touched.delete(entry.node);
                    applied.push({ op: "remove_node", node: entry.path });
                } else if (op.op === "move_node") {
                    const entry = resolve(op.node);
                    const parent = resolve(op.parent);
                    if (entry.node === doc.root) throw fail("invalid_params", `cannot move the ${doc.kind} root`);
                    if (parent.node === entry.node || parent.path.startsWith(entry.path + "/")) throw fail("invalid_params", "cannot move a node under itself");
                    assertOwn(doc, entry.node, "move_node", { allowRoot: true });
                    assertOwn(doc, parent.node, "move_node under");
                    workspace.moveNode(entry.node, parent.node, { index: op.index, keepWorldTransform: op.keepWorldTransform });
                    applied.push({ op: "move_node", node: pathOf(entry.node) });
                } else if (op.op === "add_component") {
                    const entry = resolve(op.node);
                    assertOwn(doc, entry.node, "add_component");
                    const added = workspace.addComponent(entry.node, op.component);
                    if (op.props) setProps(entry.node, op.component, op.props);
                    touch(entry.node, null);
                    applied.push({ op: "add_component", node: entry.path, added });
                } else if (op.op === "remove_component") {
                    const entry = resolve(op.node);
                    assertOwn(doc, entry.node, "remove_component");
                    const removed = workspace.removeComponent(entry.node, op.component);
                    touch(entry.node, null);
                    applied.push({ op: "remove_component", node: entry.path, removed });
                } else {
                    throw fail("invalid_params", `unknown op ${op.op}`);
                }
            } catch (error) {
                const code = error instanceof HeadlessError ? error.code : "exec_failed";
                throw fail(code, `ops[${i}] (${op.op}): ${error.message}`, { failedOp: i, applied });
            }
        }
        return { applied, aliases, touched, direct };
    }

    /** 节点结构和被改过的节点、组件的属性：内存里的文档与“写出去再读回来”的文档逐项比较用。 */
    function snapshot(doc, touchedPaths) {
        const list = workspace.nodes(doc);
        const structure = list.map((entry) => `${entry.path}|${entry.components.join(",")}|${entry.active ? 1 : 0}`);
        const details = {};
        for (const [nodePath, componentIndexes] of touchedPaths) {
            const entry = list.find((candidate) => candidate.path === nodePath);
            if (!entry) {
                details[nodePath] = null;
                continue;
            }
            const view = workspace.describeNode(doc, entry, {}, list);
            const item = { position: view.position, rotation: view.rotation, scale: view.scale, layer: view.layer, components: {} };
            for (const index of componentIndexes) {
                const component = entry.node.components[index];
                if (!component) continue;
                const props = {};
                for (const key of component.constructor.__values__ || []) {
                    if (key === "node" || key === "__prefab" || key === "_id" || key === "__editorExtras__") continue;
                    try {
                        props[key] = workspace.toPlain(component[key], { list });
                    } catch (error) {
                        props[key] = `[error: ${error.message}]`;
                    }
                }
                item.components[index] = props;
            }
            details[nodePath] = item;
        }
        return { structure, details };
    }

    /**
     * 布局派生值：Widget、Layout 算出来的位置和尺寸，Label 按文字算出来的尺寸和实际字号。
     * Creator 在编辑器里会重算它们，无头后端不跑布局，所以改到这类节点时提醒调用方。
     */
    function layoutSensitive(list, touchedNodes) {
        const is = (component, name) => Boolean(cc[name]) && component instanceof cc[name];
        const hits = [];
        for (const entry of list) {
            if (!touchedNodes.has(entry.node)) continue;
            const own = entry.node.components;
            const reasons = [];
            if (own.some((component) => is(component, "Widget"))) reasons.push("Widget");
            if (own.some((component) => is(component, "Layout"))) reasons.push("Layout");
            if (own.some((component) => is(component, "RichText"))) reasons.push("RichText");
            if (own.some((component) => is(component, "Label") && component.overflow !== cc.Label.Overflow.CLAMP)) reasons.push("Label auto size");
            const parent = entry.node.parent;
            if (parent && parent.components && parent.components.some((component) => is(component, "Layout"))) reasons.push("parent Layout");
            if (entry.node.children.some((child) => child.components.some((component) => is(component, "Widget")))) reasons.push("child Widget");
            if (reasons.length) hits.push(`${entry.path} (${reasons.join(", ")})`);
        }
        return hits;
    }

    function edit({ target, ops: batch, dryRun = false, save = true, expectedSha256 }) {
        let source;
        let sourceSha256;
        const doc = workspace.open(target, bytes => {
            source = bytes;
            if (dryRun || expectedSha256 !== undefined) sourceSha256 = createHash("sha256").update(bytes).digest("hex");
            if (expectedSha256 !== undefined && sourceSha256 !== expectedSha256.toLowerCase()) {
                throw fail("conflict", "The target file changed since the dry run. Run dryRun:true again before saving.");
            }
            if (!isUtf8(bytes)) throw fail("invalid_params", "Expected a UTF-8 scene or Prefab file.");
        });
        const outcome = applyOps(doc, batch);
        const finalList = workspace.nodes(doc);
        const touchedPaths = [];
        for (const [item, components] of outcome.touched) {
            const entry = finalList.find((candidate) => candidate.node === item);
            if (!entry) continue;
            const indexes = [...components].map((component) => item.components.indexOf(component)).filter((index) => index >= 0);
            touchedPaths.push([entry.path, indexes]);
        }
        const before = snapshot(doc, touchedPaths);
        const text = workspace.serialize(doc);
        // 写出去的内容再读回来：结构和改过的属性要和内存里一致，再存一次也不能变
        const reopened = workspace.openText({ kind: doc.kind, text, url: doc.url, uuid: doc.uuid, file: doc.file });
        const after = snapshot(reopened, touchedPaths);
        if (before.structure.join("\n") !== after.structure.join("\n")) {
            const index = before.structure.findIndex((line, i) => line !== after.structure[i]);
            throw fail("exec_failed", `the saved file would not load back with the same node structure (first difference: "${before.structure[index]}" became "${after.structure[index]}"); nothing was written`, { applied: outcome.applied });
        }
        for (const [nodePath] of touchedPaths) {
            if (!matches(before.details[nodePath], after.details[nodePath])) {
                throw fail("exec_failed", `changes on ${nodePath} would not survive saving (in memory ${JSON.stringify(before.details[nodePath]).slice(0, 300)}, after reload ${JSON.stringify(after.details[nodePath]).slice(0, 300)}); nothing was written`, { applied: outcome.applied });
            }
        }
        if (workspace.serialize(reopened) !== text) {
            throw fail("exec_failed", "the saved file would not be stable (saving it again changes it); nothing was written", { applied: outcome.applied });
        }
        const changed = text !== normalizeEol(doc.text);
        const result = Object.assign(header(doc), { applied: outcome.applied, changed, nodes: finalList.length });
        const aliasPaths = {};
        for (const [alias, item] of Object.entries(outcome.aliases)) {
            const entry = finalList.find((candidate) => candidate.node === item);
            if (entry) aliasPaths[alias] = entry.path;
        }
        if (Object.keys(aliasPaths).length) result.aliases = aliasPaths;
        if (outcome.direct.length) {
            result.setterSkipped = {
                note: "these property setters need render resources and failed headless; the stored value was written directly, without the setter's side effects",
                props: outcome.direct.slice(0, 20),
            };
        }
        const sensitive = layoutSensitive(finalList, new Set(outcome.touched.keys()));
        if (sensitive.length) {
            result.layout = {
                note: "layout is not run headless: positions and sizes derived by Widget / Layout and Label size or actual font size keep their stored values; Creator recomputes them when it next opens and saves this file",
                nodes: sensitive.slice(0, 20),
            };
        }
        if (dryRun) {
            result.dryRun = true;
            result.saved = false;
            result.sourceSha256 = sourceSha256;
            if (doc.kind === "prefab") result.review = prefabReview(doc.text, changed ? text : doc.text);
        } else if (save && changed) {
            // 写之前再确认磁盘上的文件没有被别人改过
            if (!fs.readFileSync(doc.file).equals(source)) throw fail("conflict", `${doc.url} changed on disk while it was being edited; nothing was written`);
            const tmp = `${doc.file}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, text);
            fs.renameSync(tmp, doc.file);
            result.saved = true;
        } else {
            result.saved = false;
        }
        return result;
    }

    async function exec({ code, args, returnLogs = true }) {
        const logs = [];
        const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
        if (returnLogs) {
            for (const level of Object.keys(saved)) {
                console[level] = (...items) => {
                    if (logs.length < 200) logs.push({ level: level === "info" ? "log" : level, text: items.map((item) => (typeof item === "string" ? item : safeJson(item))).join(" ").slice(0, 2000) });
                };
            }
        }
        const startedAt = Date.now();
        try {
            const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
            const fn = new AsyncFunction("cc", "EditorExtends", "workspace", "assets", "args", "require", code);
            const value = await fn(cc, engine.EditorExtends, workspace, assets, args, require);
            return { value: toTransferable(value), logs, durationMs: Date.now() - startedAt };
        } catch (error) {
            throw fail("exec_failed", String((error && error.message) || error), { stack: String((error && error.stack) || "").split(/\r?\n/).slice(0, 8).join("\n"), logs });
        } finally {
            Object.assign(console, saved);
        }
    }

    return { info, tree, node, check, components, edit, exec, clipInfo: clips.clipInfo, clipEdit: clips.clipEdit, clipBuild: clips.clipBuild, clipValueAt: clips.clipValueAt };
}

function safeJson(value) {
    try {
        const text = JSON.stringify(value);
        return text === undefined ? String(value) : text;
    } catch {
        return String(value);
    }
}

/** exec 的返回值要过 IPC：不能序列化的换成说明文字，过大的截断。 */
function toTransferable(value) {
    if (value === undefined) return null;
    let text;
    try {
        text = JSON.stringify(value);
    } catch (error) {
        return `[unserializable: ${error.message}]`;
    }
    if (text === undefined) return String(value);
    if (text.length > 512 * 1024) return { truncated: true, bytes: text.length, head: text.slice(0, 4000) };
    return JSON.parse(text);
}

async function main() {
    const projectDir = process.argv[2];
    if (!projectDir) throw new Error("usage: node host.js <projectDir>");
    const engine = await startEngine(projectDir);
    const scripts = await loadProjectScripts({ projectDir, engineLoader: engine.loader });
    const assets = new AssetIndex(projectDir, engine.engineRoot);
    const host = createHost({ projectDir, engine, scripts, assets });
    process.on("message", async (message) => {
        if (!message || typeof message.id !== "number") return;
        try {
            const handler = host[message.method];
            if (typeof handler !== "function") throw fail("not_found", `unknown headless method ${message.method}`);
            const result = await handler(message.params || {});
            process.send({ id: message.id, result });
        } catch (error) {
            const code = error instanceof HeadlessError ? error.code : "internal";
            const wire = { code, message: String((error && error.message) || error) };
            if (error && error.details !== undefined) wire.details = error.details;
            else if (code === "internal" && error && error.stack) wire.details = { stack: String(error.stack).split(/\r?\n/).slice(0, 8).join("\n") };
            process.send({ id: message.id, error: wire });
        }
    });
    process.send({ event: "ready", info: host.info() });
}

if (require.main === module) {
    process.on("disconnect", () => process.exit(0));
    main().catch((error) => {
        const message = String((error && error.message) || error);
        if (process.send) process.send({ event: "failed", message });
        process.stderr.write(`[cocos-mcp headless] ${error && error.stack ? error.stack : message}\n`);
        process.exit(1);
    });
}

module.exports = { createHost, scriptTargetInfo };
