/* 无头文档：不经 Creator，直接用引擎打开磁盘上的 Prefab 或场景，查询、编辑，再按 Creator 的保存路径序列化。
 * 保存路径照 Creator：Prefab 走 prefabUtils.getPrefabForSerialize，场景走 gatherPrefabInstanceRoots + removeInvalidPrefabData，
 * 都由 EditorExtends.serialize 写出。被引用的资源不导入，只生成带 UUID 的替身对象。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const NODE_PROPS = ["name", "active", "position", "rotation", "scale", "layer", "mobility"];
const SKIPPED_COMPONENT_KEYS = new Set(["uuid", "name", "enabled", "node", "__scriptAsset", "enabledInHierarchy", "isValid", "hideFlags", "replicated", "objFlags"]);
const MAX_PLAIN_DEPTH = 4;

/** 带错误码的异常，码值与守护进程的 ERROR_CODES 相同。 */
class HeadlessError extends Error {
    constructor(code, message, details) {
        super(message);
        this.name = "HeadlessError";
        this.code = code;
        if (details !== undefined) this.details = details;
    }
}

const fail = (code, message, details) => new HeadlessError(code, message, details);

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

/** 两个引擎值是否相同：同一个对象、相等的原始值、equals 为真的值类型，或逐项相同的数组。 */
function sameValue(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
    return typeof a.equals === "function" && a.constructor === b.constructor && a.equals(b);
}

function parseColor(text) {
    const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text);
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: m[2] ? parseInt(m[2], 16) : 255 };
}

class Workspace {
    /**
     * @param {{projectDir: string, engine: object, assets: import("./asset-index").AssetIndex}} options engine 是 startEngine 的结果。
     */
    constructor({ projectDir, engine, assets }) {
        this.projectDir = projectDir;
        this.cc = engine.cc;
        this.EditorExtends = engine.EditorExtends;
        this.prefabUtils = engine.prefabTools.prefabUtils;
        this.assets = assets;
        /** @type {Map<string, object>} UUID → 替身资源 */
        this.standIns = new Map();
        /** @type {Map<string, object>} UUID → 本次打开期间加载的嵌套 Prefab 资源 */
        this.prefabs = new Map();
        this.loadingPrefabs = new Set();
        this.current = null;
        // Prefab 工具通过 Editor 服务取“当前编辑的根节点”
        const workspace = this;
        engine.prefabTools.register("Editor")(
            class HeadlessEditorService {
                getRootNode() {
                    return workspace.current ? workspace.current.root : null;
                }
            },
        );
    }

    className(object) {
        return this.cc.js.getClassName(object) || (object && object.constructor && object.constructor.name) || "Object";
    }

    /**
     * 被引用的资源。Prefab 真的加载（嵌套实例要靠它展开，和 Creator 打开文件时一样）；
     * 其他资源只给一个带 UUID 的替身，类取自 .meta，其次是属性声明的类型。
     */
    standIn(uuid, expectedCtor, doc) {
        const { cc } = this;
        const entry = this.assets.byUuid(uuid);
        if (!entry && doc) doc.missingAssets.add(uuid);
        const ctor = (entry && entry.type && cc.js.getClassByName(entry.type)) || expectedCtor || cc.Asset;
        if (ctor === cc.Prefab) return this.loadPrefab(uuid, entry, doc);
        let asset = this.standIns.get(uuid);
        if (asset) return asset;
        try {
            asset = new ctor();
        } catch {
            asset = new cc.Asset();
        }
        asset._uuid = uuid;
        this.standIns.set(uuid, asset);
        return asset;
    }

    /** 加载一个被引用的 Prefab 资源并展开它内部的嵌套实例。读不到时给 Creator 同款的“(Missing Node)”占位。 */
    loadPrefab(uuid, entry, doc) {
        const { cc } = this;
        const cached = this.prefabs.get(uuid);
        if (cached) return cached;
        let asset = null;
        const file = entry && !uuid.includes("@") && entry.file.toLowerCase().endsWith(".prefab") ? entry.file : null;
        if (file && !this.loadingPrefabs.has(uuid)) {
            this.loadingPrefabs.add(uuid);
            try {
                const loaded = this.deserialize(JSON.parse(fs.readFileSync(file, "utf8")), doc);
                if (loaded instanceof cc.Prefab && loaded.data) {
                    loaded._uuid = uuid;
                    loaded.onLoaded();
                    asset = loaded;
                }
            } catch (error) {
                if (doc) doc.warnings.push(`nested prefab ${entry.url} could not be loaded: ${error.message}`);
            } finally {
                this.loadingPrefabs.delete(uuid);
            }
        } else if (doc && entry) {
            // 模型里的 Prefab（gltf 子资源）和循环引用：内容不展开，实例信息原样保留
            doc.unexpanded.add(uuid);
        }
        if (!asset) {
            asset = new cc.Prefab();
            asset.initDefault(uuid);
        }
        this.prefabs.set(uuid, asset);
        return asset;
    }

    deserialize(json, doc) {
        const { cc } = this;
        const details = new cc.deserialize.Details();
        details.reset();
        const reporter = this.EditorExtends.MissingReporter.classInstance;
        const classFinder = (type, data, owner, propName) => reporter.classFinder(type, data, owner, propName) || cc.MissingScript;
        classFinder.onDereferenced = reporter.classFinder.onDereferenced;
        const asset = cc.deserialize(json, details, { classFinder });
        details.assignAssetsBy((uuid, options) => this.standIn(uuid, options && options.type, doc));
        return asset;
    }

    /** 打开 Prefab 或场景。编辑可在 UTF-8 解码和反序列化之前校验磁盘原始字节。 */
    open(ref, checkSource) {
        const entry = this.assets.resolve(ref);
        if (!entry) throw fail("not_found", `asset not found: ${ref}`);
        const extension = path.extname(entry.file).toLowerCase();
        const kind = extension === ".prefab" ? "prefab" : extension === ".scene" ? "scene" : null;
        if (!kind || entry.uuid.includes("@")) throw fail("invalid_params", `not a prefab or scene file: ${entry.url}`);
        let bytes;
        try {
            bytes = fs.readFileSync(entry.file);
        } catch (error) {
            throw fail("not_found", `cannot read ${entry.file}: ${error.message}`);
        }
        if (checkSource) checkSource(bytes);
        return this.openText({ kind, text: bytes.toString("utf8"), url: entry.url, uuid: entry.uuid, file: entry.file });
    }

    /** 从文本打开（open 的后半段，也用于保存后的自检）。 */
    openText({ kind, text, url, uuid, file }) {
        const { cc } = this;
        let json;
        try {
            json = JSON.parse(text);
        } catch (error) {
            throw fail("exec_failed", `${url || file} is not valid JSON: ${error.message}`);
        }
        const doc = { kind, url, uuid, file, text, missingAssets: new Set(), unexpanded: new Set(), warnings: [] };
        // 嵌套 Prefab 每次都从磁盘重新读，不跨调用缓存
        this.prefabs.clear();
        if (kind === "prefab" && uuid) this.loadingPrefabs.add(uuid);
        let asset;
        try {
            asset = this.deserialize(json, doc);
        } finally {
            this.loadingPrefabs.clear();
        }
        doc.asset = asset;
        // Creator 导入资源时把资源名定为文件名，这里照做；从别处复制来的文件里存的还是旧名字
        if (file) asset._name = path.basename(file, path.extname(file));
        if (kind === "prefab") {
            if (!(asset instanceof cc.Prefab) || !asset.data) throw fail("exec_failed", `${url} did not deserialize to a prefab`);
            asset._uuid = uuid;
            // 同资源加载管线：展开嵌套的 Prefab 实例并应用覆盖
            asset.onLoaded();
            const root = cc.instantiate(asset);
            // 实例化出来的根节点带一个指向自身资源的实例信息，编辑 Prefab 本体时不需要
            if (root._prefab) root._prefab.instance = undefined;
            // 这次克隆同样会丢掉缺失脚本数据里的双下划线字段，从资源本体补回来
            this.restoreMissingScriptData(asset.data, root);
            doc.root = root;
        } else {
            if (!(asset instanceof cc.SceneAsset) || !asset.scene) throw fail("exec_failed", `${url} did not deserialize to a scene`);
            // 同 director.runSceneImmediate 的前半段：建立父子关系，但不激活（不跑组件生命周期）
            asset.scene._load();
            // 运行场景时引擎把场景节点的名字设成资源名
            asset.scene.name = asset._name;
            doc.root = asset.scene;
        }
        this.applyEditorLoadEffects(doc);
        return doc;
    }

    /**
     * Creator 打开文件时会激活节点，带 executeInEditMode 的组件跑 onLoad，有些组件在 onLoad 里改了自己的序列化字段，
     * 保存时就写进文件。无头后端不激活节点（不跑组件生命周期），这里只补已知会改序列化字段的几处，结果和 Creator 打开再保存一致。
     *
     * cc.ParticleSystem：onLoad → renderer.onInit → 粒子处理器 onInit → updateMaterialParams，
     * 把当前材质第 0 个 pass 的 mainTexture 写进 ParticleSystemRenderer._mainTexture。
     * 节点不激活时（自身或祖先 active 为假）不跑 onLoad，不补。
     */
    applyEditorLoadEffects(doc) {
        const { cc } = this;
        const Particle = cc.js.getClassByName("cc.ParticleSystem");
        if (!Particle) return;
        const visit = (node) => {
            if (!node || node._active === false) return;
            for (const component of node._components || []) {
                if (component instanceof Particle) this.syncParticleMainTexture(component, doc);
            }
            for (const child of node.children || []) visit(child);
        };
        visit(doc.root);
    }

    syncParticleMainTexture(particle, doc) {
        const renderer = particle.renderer;
        if (!renderer) return;
        const where = `${particle.node ? particle.node.name : "?"}`;
        // 同 ParticleSystemRenderer.onInit：按生效模式取 CPU 或 GPU 材质（编辑器里支持 GPU 粒子）
        const active = renderer._useGPU ? renderer._gpuMaterial : renderer._cpuMaterial;
        const shared = particle._materials && particle._materials[0];
        if (!active) {
            // onInit 会按效果名把只存在共享槽位的旧材质迁到 CPU/GPU 槽位；效果名要导入 Effect 才知道，这里不模拟
            if (shared) doc.warnings.push(`ParticleSystem on "${where}": the material is only in the shared slot; Creator moves it to the ${renderer._useGPU ? "GPU" : "CPU"} slot and fills _mainTexture on open, the headless backend does not`);
            return;
        }
        const entry = active._uuid ? this.assets.byUuid(active._uuid) : null;
        let props = null;
        try {
            if (entry && entry.file) props = JSON.parse(fs.readFileSync(entry.file, "utf8"))._props;
        } catch {
            props = null;
        }
        const ref = Array.isArray(props) && props[0] ? props[0].mainTexture : undefined;
        if (ref && typeof ref === "object" && typeof ref.__uuid__ === "string") {
            const current = renderer._mainTexture;
            if (!current || current._uuid !== ref.__uuid__) renderer._mainTexture = this.standIn(ref.__uuid__, this.cc.Texture2D, doc);
        } else if (ref === null) {
            renderer._mainTexture = null;
        } else if (ref === undefined) {
            // 材质没写 mainTexture 时取 Effect 的默认贴图，无头后端不加载 Effect
            doc.warnings.push(`ParticleSystem on "${where}": its material ${entry ? entry.url : active._uuid} does not set mainTexture; Creator fills _mainTexture with the effect's default texture on open, the headless backend leaves it unchanged`);
        }
    }

    /** 按 Creator 的保存路径序列化。 */
    serialize(doc) {
        const { cc, prefabUtils } = this;
        this.current = doc;
        try {
            if (doc.kind === "prefab") {
                prefabUtils.checkMountedRootData(doc.root, true);
                const { prefab } = prefabUtils.getPrefabForSerialize(doc.root, true);
                prefab._name = doc.asset._name;
                this.restoreMissingScriptData(doc.root, prefab.data);
                return this.EditorExtends.serialize(prefab);
            }
            const asset = new cc.SceneAsset();
            prefabUtils.gatherPrefabInstanceRoots(doc.root);
            prefabUtils.removeInvalidPrefabData(doc.root);
            asset.scene = doc.root;
            asset._name = doc.asset._name;
            return this.EditorExtends.serialize(asset);
        } finally {
            this.current = null;
        }
    }

    /**
     * getPrefabForSerialize 用 instantiate 克隆节点，引擎克隆普通对象时会跳过双下划线开头的键（只留 __type__、__prefab）。
     * 缺失脚本的组件把原始数据放在一个普通对象里，克隆后其中的 __editorExtras__ 等字段就没了。
     * 这台机器没编译过项目脚本时，所有项目组件都是“缺失脚本”，不补回来的话每次保存都会给每个组件带出一行无关改动。
     */
    restoreMissingScriptData(source, clone) {
        const { cc } = this;
        const copyKeys = (from, to, depth) => {
            if (!from || !to || typeof from !== "object" || typeof to !== "object" || depth > 8) return;
            if (from instanceof cc.CCObject || from instanceof cc.ValueType) return;
            let added = false;
            for (const key of Object.keys(from)) {
                const value = from[key];
                if (key.charCodeAt(0) === 95 && key.charCodeAt(1) === 95 && key !== "__type__" && key !== "__prefab" && !(key in to)) {
                    // 只补纯数据，不补对象引用
                    if (value === null || typeof value !== "object") to[key] = value;
                    else if (!(value instanceof cc.CCObject)) to[key] = JSON.parse(JSON.stringify(value));
                    added = added || key in to;
                } else if (value && typeof value === "object") {
                    copyKeys(value, to[key], depth + 1);
                }
            }
            if (added && !Array.isArray(to)) {
                // 补回来的键排在了最后；按原数据的键顺序重排，写出的文件才和原来逐字节一致
                const entries = Object.keys(from).filter((key) => key in to).concat(Object.keys(to).filter((key) => !(key in from))).map((key) => [key, to[key]]);
                for (const key of Object.keys(to)) delete to[key];
                for (const [key, value] of entries) to[key] = value;
            }
        };
        const walk = (a, b) => {
            if (!a || !b) return;
            const ca = a.components || [];
            const cb = b.components || [];
            if (ca.length === cb.length) {
                for (let i = 0; i < ca.length; i++) {
                    if (ca[i] instanceof cc.MissingScript && cb[i] instanceof cc.MissingScript) copyKeys(ca[i]._$erialized, cb[i]._$erialized, 0);
                }
            }
            if (a.children.length !== b.children.length) return;
            for (let i = 0; i < a.children.length; i++) walk(a.children[i], b.children[i]);
        };
        walk(source, clone);
    }

    // ---- 节点 ----

    /** 嵌套 Prefab 实例的根节点在文件里不存名字，名字在属性覆盖里。 */
    nodeName(node) {
        const instance = node._prefab && node._prefab.instance;
        if (instance && Array.isArray(instance.propertyOverrides)) {
            for (const override of instance.propertyOverrides) {
                if (override && override.propertyPath && override.propertyPath.length === 1 && override.propertyPath[0] === "_name" && typeof override.value === "string") {
                    return override.value;
                }
            }
        }
        return node.name;
    }

    nodeId(doc, node) {
        if (doc.kind === "scene") return node._id || undefined;
        return (node._prefab && node._prefab.fileId) || undefined;
    }

    componentType(component) {
        const { cc } = this;
        if (component instanceof cc.MissingScript) {
            const data = component._$erialized;
            return `missing:${(data && data.__type__) || "unknown"}`;
        }
        return this.className(component);
    }

    /** 节点列表。路径不含场景根；Prefab 从根节点开始。同名兄弟用 name[n] 区分。 */
    nodes(doc) {
        const list = [];
        const add = (node, nodePath, depth, index, parent) => {
            const entry = {
                node,
                path: nodePath,
                id: this.nodeId(doc, node),
                name: this.nodeName(node),
                depth,
                index,
                parent,
                active: node.active !== false,
                components: node.components.map((component) => this.componentType(component)),
                childCount: node.children.length,
            };
            const prefab = node._prefab;
            if (prefab && prefab.instance && prefab.asset && prefab.asset._uuid) entry.prefab = prefab.asset._uuid;
            list.push(entry);
            walk(node, nodePath, depth + 1, entry);
        };
        const walk = (parentNode, parentPath, depth, parentEntry) => {
            const names = parentNode.children.map((child) => this.nodeName(child));
            const counts = new Map();
            for (const name of names) counts.set(name, (counts.get(name) || 0) + 1);
            const seen = new Map();
            parentNode.children.forEach((child, index) => {
                const name = names[index];
                const order = seen.get(name) || 0;
                seen.set(name, order + 1);
                const segment = counts.get(name) > 1 ? `${name}[${order}]` : name;
                add(child, parentPath ? `${parentPath}/${segment}` : segment, depth, index, parentEntry);
            });
        };
        if (doc.kind === "prefab") add(doc.root, this.nodeName(doc.root), 0, 0, null);
        else walk(doc.root, "", 0, null);
        return list;
    }

    /** 节点引用（$别名、路径、场景节点 UUID、Prefab 节点 fileId）→ 节点条目。 */
    resolveNode(doc, ref, aliases = {}, list = this.nodes(doc)) {
        if (typeof ref !== "string" || !ref) throw fail("invalid_params", "node reference must be a non-empty string");
        if (ref.startsWith("$")) {
            const node = aliases[ref.slice(1)];
            if (!node) throw fail("invalid_params", `unknown alias ${ref}`);
            const entry = list.find((item) => item.node === node);
            if (!entry) throw fail("not_found", `the node behind ${ref} is no longer in the document`);
            return entry;
        }
        const normalized = ref.replace(/^\/+|\/+$/g, "");
        const exact = list.filter((entry) => entry.path === normalized);
        if (exact.length === 1) return exact[0];
        const byId = list.filter((entry) => entry.id && entry.id === ref);
        if (byId.length === 1) return byId[0];
        // 路径里省略 [n] 时，只有唯一匹配才接受
        const loose = list.filter((entry) => entry.path.replace(/\[\d+\]/g, "") === normalized);
        if (loose.length === 1) return loose[0];
        if (loose.length > 1) {
            throw fail("invalid_params", `node path is ambiguous: ${ref} (${loose.map((entry) => entry.path).slice(0, 5).join(", ")})`);
        }
        const tail = list.filter((entry) => entry.name === normalized).slice(0, 5).map((entry) => entry.path);
        throw fail("not_found", `node not found: ${ref}${tail.length ? ` (nodes with that name: ${tail.join(", ")})` : ""}`);
    }

    /** 组件选择器（类型名、类型名#序号）→ 组件。 */
    findComponent(node, selector) {
        const m = /^(.*?)(?:#(\d+))?$/.exec(selector);
        const wanted = m[1];
        const order = m[2] ? Number(m[2]) : 0;
        const short = (type) => String(type).replace(/^cc\./, "");
        const hits = node.components.filter((component) => {
            const type = this.componentType(component);
            return type === wanted || short(type) === short(wanted);
        });
        if (!hits[order]) {
            const have = node.components.map((component) => this.componentType(component)).join(", ") || "none";
            throw fail("not_found", `component ${selector} not found on node ${this.nodeName(node)}; it has: ${have}`);
        }
        return hits[order];
    }

    // ---- 读属性 ----

    attr(ctor, key) {
        try {
            return this.cc.CCClass.attr(ctor, key) || {};
        } catch {
            return {};
        }
    }

    /** 把引擎里的值转成普通数据。节点写成 { node: 路径 }，组件 { node, component }，资源 { uuid, url }。 */
    toPlain(value, context, depth = 0) {
        const { cc } = this;
        if (value === null || value === undefined) return null;
        if (typeof value === "function") return null;
        if (typeof value !== "object") return value;
        if (Array.isArray(value)) return value.map((item) => this.toPlain(item, context, depth + 1));
        if (value instanceof cc.Node) {
            const entry = context.list.find((item) => item.node === value);
            return entry ? { node: entry.path } : { node: null, outside: this.nodeName(value) };
        }
        if (value instanceof cc.Component) {
            const entry = context.list.find((item) => item.node === value.node);
            return { node: entry ? entry.path : null, component: this.componentType(value) };
        }
        if (value instanceof cc.Asset) {
            const entry = this.assets.byUuid(value._uuid);
            return entry ? { uuid: value._uuid, url: entry.url } : { uuid: value._uuid };
        }
        if (ArrayBuffer.isView(value)) return `[${value.constructor.name} ${value.length}]`;
        if (depth >= MAX_PLAIN_DEPTH) return `[${this.className(value)}]`;
        const ctor = value.constructor;
        const keys = value instanceof cc.ValueType ? ctor.__values__ || Object.keys(value) : (ctor && ctor.__props__) || Object.keys(value);
        const out = {};
        for (const key of keys) {
            if (!(value instanceof cc.ValueType) && key.startsWith("_")) continue;
            try {
                out[key] = this.toPlain(value[key], context, depth + 1);
            } catch (error) {
                out[key] = `[error: ${error.message}]`;
            }
        }
        return out;
    }

    describeNode(doc, entry, { components, props } = {}, list = this.nodes(doc)) {
        const node = entry.node;
        const context = { list };
        const out = {
            path: entry.path,
            id: entry.id,
            name: entry.name,
            active: node.active !== false,
            position: this.toPlain(node.position, context),
            rotation: this.toPlain(node.eulerAngles, context),
            scale: this.toPlain(node.scale, context),
            layer: node.layer,
            parent: entry.parent ? entry.parent.path : null,
            children: entry.childCount,
        };
        if (entry.prefab) out.prefab = entry.prefab;
        const short = (type) => String(type).replace(/^cc\./, "");
        out.components = node.components
            .map((component, index) => ({ component, index, type: this.componentType(component) }))
            .filter(({ type }) => !components || components.some((wanted) => wanted === type || short(wanted) === short(type)))
            .map(({ component, index, type }) => {
                const view = { index, type, enabled: component.enabled !== false, props: {} };
                const ctor = component.constructor;
                const names = props || (ctor.__props__ || []).filter((key) => this.isVisible(component, key));
                for (const key of names) {
                    if (SKIPPED_COMPONENT_KEYS.has(key)) continue;
                    if (props && !(key in component)) continue;
                    try {
                        view.props[key] = this.toPlain(component[key], context);
                    } catch (error) {
                        view.props[key] = `[error: ${error.message}]`;
                    }
                }
                return view;
            });
        return out;
    }

    /** Inspector 里是否可见：下划线开头或 visible 为 false 的不列。 */
    isVisible(component, key) {
        if (key.startsWith("_") || SKIPPED_COMPONENT_KEYS.has(key)) return false;
        const visible = this.attr(component.constructor, key).visible;
        if (visible === false) return false;
        if (typeof visible === "function") {
            try {
                return visible.call(component) !== false;
            } catch {
                return true;
            }
        }
        return true;
    }

    // ---- 写属性 ----

    /**
     * 把调用方给的值转换成引擎里的值。
     * @param {object} spec attr 是属性声明，current 是当前值，element 表示正在处理数组元素。
     * @returns {{value: unknown, expected: unknown}} expected 是读回时用来核对的普通数据。
     */
    convert(doc, value, spec, context) {
        const { cc } = this;
        const { attr, current, label } = spec;
        const bad = (expected) => fail("invalid_params", `${label}: expected ${expected}, got ${JSON.stringify(value)}`);
        const fallback = typeof attr.default === "function" ? undefined : attr.default;
        if (!spec.element && (Array.isArray(current) || Array.isArray(fallback))) {
            if (!Array.isArray(value)) throw bad("array");
            const items = value.map((item, index) =>
                this.convert(doc, item, { attr, current: Array.isArray(current) ? current[index] : undefined, element: true, label: `${label}[${index}]` }, context),
            );
            return { value: items.map((item) => item.value), expected: items.map((item) => item.expected) };
        }
        const enumList = attr.enumList || attr.bitmaskList;
        if (enumList) {
            let numeric = value;
            if (typeof value === "string") {
                const item = enumList.find((entry) => entry.name === value || String(entry.name).toLowerCase() === value.toLowerCase());
                if (!item) throw fail("invalid_params", `${label}: unknown enum name ${value}; options: ${enumList.map((entry) => entry.name).join(", ")}`);
                numeric = item.value;
            }
            if (typeof numeric !== "number") throw bad("enum name or number");
            return { value: numeric, expected: numeric };
        }
        const ctor = attr.ctor || (current !== null && typeof current === "object" ? current.constructor : undefined);
        const isA = (base) => typeof ctor === "function" && (ctor === base || cc.js.isChildClassOf(ctor, base));
        if (ctor && isA(cc.ValueType)) {
            let patch = value;
            if (isA(cc.Color) && typeof value === "string") patch = parseColor(value);
            const fields = ctor.__values__ || [];
            if (Array.isArray(patch)) patch = Object.fromEntries(patch.map((item, index) => [fields[index], item]));
            if (!patch || typeof patch !== "object") throw bad(`${this.cc.js.getClassName(ctor)} object`);
            const next = current instanceof ctor ? current.clone() : new ctor();
            for (const [key, item] of Object.entries(patch)) {
                if (!fields.includes(key)) throw fail("invalid_params", `${label}: ${cc.js.getClassName(ctor)} has no field ${key} (fields: ${fields.join(", ")})`);
                if (typeof item !== "number") throw fail("invalid_params", `${label}.${key}: expected number`);
                next[key] = item;
            }
            return { value: next, expected: patch };
        }
        if (ctor && isA(cc.Node)) {
            if (value === null) return { value: null, expected: null };
            const entry = this.resolveNode(doc, value, context.aliases, context.list);
            return { value: entry.node, expected: { node: entry.path } };
        }
        if (ctor && isA(cc.Component)) {
            if (value === null) return { value: null, expected: null };
            const ref = typeof value === "string" ? { node: value } : value;
            if (!ref || typeof ref.node !== "string") throw bad("node reference or {node, component}");
            const entry = this.resolveNode(doc, ref.node, context.aliases, context.list);
            const component = ref.component ? this.findComponent(entry.node, ref.component) : entry.node.components.find((item) => item instanceof ctor);
            if (!component) throw fail("not_found", `${label}: node ${entry.path} has no ${cc.js.getClassName(ctor)}`);
            if (!(component instanceof ctor)) throw fail("invalid_params", `${label}: ${this.componentType(component)} is not a ${cc.js.getClassName(ctor)}`);
            return { value: component, expected: { node: entry.path, component: this.componentType(component) } };
        }
        if (ctor && isA(cc.Asset)) {
            if (value === null) return { value: null, expected: null };
            if (typeof value !== "string") throw bad("asset url, uuid or null");
            const entry = this.assets.resolve(value);
            if (!entry) throw fail("not_found", `${label}: asset not found: ${value}`);
            const actual = entry.type && cc.js.getClassByName(entry.type);
            if (actual && ctor !== cc.Asset && actual !== ctor && !cc.js.isChildClassOf(actual, ctor)) {
                throw fail("invalid_params", `${label}: asset ${entry.url} is ${entry.type}, property needs ${cc.js.getClassName(ctor)}`);
            }
            return { value: this.standIn(entry.uuid, ctor), expected: { uuid: entry.uuid } };
        }
        if (ctor && value && typeof value === "object" && !Array.isArray(value) && cc.js.getClassName(ctor)) {
            // cc.ClickEvent 这类数据对象：按字段逐个设置
            const target = current instanceof ctor ? current : new ctor();
            const known = ctor.__props__ || [];
            const expected = {};
            for (const [key, item] of Object.entries(value)) {
                if (!known.includes(key)) throw fail("invalid_params", `${label}: ${cc.js.getClassName(ctor)} has no field ${key} (fields: ${known.filter((name) => !name.startsWith("_")).join(", ")})`);
                const converted = this.convert(doc, item, { attr: this.attr(ctor, key), current: target[key], label: `${label}.${key}` }, context);
                target[key] = converted.value;
                expected[key] = converted.expected;
            }
            return { value: target, expected };
        }
        if (value === null) {
            if (current === null || current === undefined || typeof current === "object") return { value: null, expected: null };
            throw bad(typeof current);
        }
        const sample = current !== null && current !== undefined ? current : fallback;
        const wanted = { String: "string", Boolean: "boolean", Float: "number", Integer: "number", Number: "number" }[attr.type] || (sample !== null && sample !== undefined ? typeof sample : undefined);
        if (wanted === "string" || wanted === "boolean" || wanted === "number") {
            if (typeof value !== wanted || (wanted === "number" && !Number.isFinite(value))) throw bad(wanted);
            return { value, expected: value };
        }
        throw fail("unsupported", `${label}: this property type is not supported by headless cocos_edit (got ${JSON.stringify(value)}); use cocos_exec`);
    }

    /** 给 owner[key]（可带后续路径 rest）赋值；数组和对象改完后整体回写，让属性的 setter 生效。 */
    assignPath(doc, owner, key, attr, rest, value, label, context) {
        const current = owner[key];
        const write = (next) => {
            try {
                owner[key] = next;
            } catch (error) {
                // setter 里除了存值还会更新渲染状态（材质、网格等），没有渲染资源时会抛错。
                // 多数 setter 先存值再更新状态：抛错后值已经在了就接受；否则直接写同名的下划线字段
                //（Creator 存盘和读盘只认存值的字段）。两种情况都告诉调用方 setter 没有跑完。
                let stored = false;
                try {
                    stored = sameValue(owner[key], next);
                } catch {
                    stored = false;
                }
                if (!stored) {
                    const backing = `_${key}`;
                    const values = (owner.constructor && owner.constructor.__values__) || [];
                    if (!values.includes(backing)) {
                        throw fail("exec_failed", `${label}: the property setter threw in the headless engine: ${error.message}`);
                    }
                    owner[backing] = next;
                }
                if (context.direct && !context.direct.includes(label)) context.direct.push(label);
            }
        };
        if (rest.length === 0) {
            const converted = this.convert(doc, value, { attr, current, label }, context);
            write(converted.value);
            return;
        }
        const { cc } = this;
        if (current instanceof cc.ValueType) {
            if (rest.length !== 1) throw fail("invalid_params", `${label}: no such field ${rest.slice(1).join(".")}`);
            write(this.convert(doc, { [rest[0]]: value }, { attr, current, label }, context).value);
            return;
        }
        if (Array.isArray(current)) {
            const index = Number(rest[0]);
            if (!Number.isInteger(index) || index < 0 || index >= current.length) throw fail("invalid_params", `${label}: index ${rest[0]} is outside the array (length ${current.length})`);
            const copy = current.slice();
            if (rest.length === 1) {
                copy[index] = this.convert(doc, value, { attr, current: current[index], element: true, label }, context).value;
            } else {
                const element = current[index];
                if (element === null || typeof element !== "object") throw fail("invalid_params", `${label}: element ${index} is empty; set the whole element first`);
                this.assignPath(doc, element, rest[1], this.attr(element.constructor, rest[1]), rest.slice(2), value, label, context);
            }
            write(copy);
            return;
        }
        if (current !== null && typeof current === "object") {
            if (!(rest[0] in current)) throw fail("invalid_params", `${label}: no such field ${rest[0]}`);
            this.assignPath(doc, current, rest[0], this.attr(current.constructor, rest[0]), rest.slice(1), value, label, context);
            write(current);
            return;
        }
        throw fail("invalid_params", `${label}: no such field ${rest[0]}`);
    }

    readPath(owner, segments) {
        let current = owner;
        for (const segment of segments) {
            if (current === null || current === undefined) return undefined;
            current = current[segment];
        }
        return current;
    }

    /** 设置一个节点（或它的某个组件）上的若干属性，逐个读回核对。返回已设置的属性标签。 */
    setProps(doc, node, componentSelector, props, context) {
        const { cc } = this;
        const done = [];
        const component = componentSelector ? this.findComponent(node, componentSelector) : null;
        for (const [key, value] of Object.entries(props)) {
            const segments = key.split(".");
            const top = segments[0];
            const label = `${componentSelector || "node"}.${key}`;
            if (!component) {
                if (!NODE_PROPS.includes(top)) {
                    throw fail("invalid_params", `${label}: not a node property; node properties: ${NODE_PROPS.join(", ")} (pass "component" for component properties)`);
                }
                this.setNodeProp(doc, node, top, segments.slice(1), value, label);
                done.push(label);
                continue;
            }
            const ctor = component.constructor;
            if (component instanceof cc.MissingScript) throw fail("unsupported", `${label}: the script of this component is missing; its data is kept as-is and cannot be edited`);
            if (top === "enabled") {
                if (typeof value !== "boolean" || segments.length > 1) throw fail("invalid_params", `${label}: expected boolean`);
                component.enabled = value;
                done.push(label);
                continue;
            }
            const known = ctor.__props__ || [];
            if (SKIPPED_COMPONENT_KEYS.has(top) || !known.includes(top)) {
                const names = known.filter((name) => this.isVisible(component, name));
                throw fail("invalid_params", `${label}: no such property; ${this.componentType(component)} has: enabled, ${names.join(", ")}`);
            }
            const attr = this.attr(ctor, top);
            if (attr.readonly === true || (attr.hasGetter && !attr.hasSetter)) throw fail("invalid_params", `${label}: property is read-only`);
            const list = context.list || this.nodes(doc);
            const inner = Object.assign({}, context, { list });
            const expected = this.expectedFor(doc, component, top, attr, segments.slice(1), value, label, inner);
            this.assignPath(doc, component, top, attr, segments.slice(1), value, label, inner);
            const actual = this.toPlain(this.readPath(component, segments), { list: this.nodes(doc) });
            if (!matches(expected, actual)) {
                throw fail("exec_failed", `${label}: value was not applied (wanted ${JSON.stringify(expected)}, engine has ${JSON.stringify(actual)})`);
            }
            done.push(label);
        }
        return done;
    }

    /** 读回核对用的期望值：对最终落点再做一次不写入的转换。 */
    expectedFor(doc, owner, key, attr, rest, value, label, context) {
        let current = owner[key];
        let currentAttr = attr;
        let element = false;
        for (let i = 0; i < rest.length; i++) {
            if (current instanceof this.cc.ValueType) {
                return typeof value === "number" ? value : this.convert(doc, { [rest[i]]: value }, { attr: currentAttr, current, label }, context).expected[rest[i]];
            }
            if (Array.isArray(current)) {
                current = current[Number(rest[i])];
                element = true;
            } else if (current !== null && typeof current === "object") {
                currentAttr = this.attr(current.constructor, rest[i]);
                current = current[rest[i]];
                element = false;
            } else {
                return value;
            }
        }
        // 数据对象的转换会就地写字段，这里用副本避免在核对前改动原对象
        const probe = current !== null && typeof current === "object" && !Array.isArray(current) && !(current instanceof this.cc.Node) && !(current instanceof this.cc.Component) && !(current instanceof this.cc.Asset) && !(current instanceof this.cc.ValueType)
            ? Object.assign(Object.create(Object.getPrototypeOf(current)), current)
            : current;
        return this.convert(doc, value, { attr: currentAttr, current: probe, element, label }, context).expected;
    }

    setNodeProp(doc, node, name, rest, value, label) {
        const { cc } = this;
        const patchVec = (current) => {
            const input = rest.length ? { [rest[0]]: value } : value;
            return this.convert(doc, input, { attr: { ctor: cc.Vec3 }, current, label }, {}).value;
        };
        if (rest.length && !["position", "rotation", "scale"].includes(name)) throw fail("invalid_params", `${label}: no such field ${rest.join(".")}`);
        if (name === "name") {
            if (typeof value !== "string" || !value) throw fail("invalid_params", `${label}: expected non-empty string`);
            if (node._prefab && node._prefab.instance && node !== doc.root) throw fail("unsupported", `${label}: this node is a nested prefab instance; its name lives in the instance overrides, edit it with the editor backend`);
            node.name = value;
        } else if (name === "active") {
            if (typeof value !== "boolean") throw fail("invalid_params", `${label}: expected boolean`);
            node.active = value;
        } else if (name === "position") {
            node.setPosition(patchVec(node.position));
        } else if (name === "rotation") {
            const euler = patchVec(node.eulerAngles);
            node.setRotationFromEuler(euler.x, euler.y, euler.z);
        } else if (name === "scale") {
            node.setScale(patchVec(node.scale));
        } else if (name === "layer") {
            let layer = value;
            if (typeof value === "string") {
                layer = cc.Layers.Enum[value];
                if (typeof layer !== "number") throw fail("invalid_params", `${label}: unknown layer ${value}`);
            }
            if (typeof layer !== "number") throw fail("invalid_params", `${label}: expected layer name or number`);
            node.layer = layer;
        } else if (name === "mobility") {
            const mobility = typeof value === "string" ? cc.MobilityMode[value] : value;
            if (typeof mobility !== "number") throw fail("invalid_params", `${label}: expected Static, Stationary, Movable or a number`);
            node.mobility = mobility;
        }
    }

    // ---- 结构操作 ----

    findClass(name) {
        const { cc } = this;
        return cc.js.getClassByName(name) || cc.js.getClassByName(`cc.${name}`) || null;
    }

    addComponent(node, name) {
        const { cc } = this;
        const ctor = this.findClass(name);
        if (!ctor || !cc.js.isChildClassOf(ctor, cc.Component)) {
            throw fail("not_found", `component class not found: ${name} (script not compiled, or wrong class name)`);
        }
        const before = node.components.length;
        try {
            node.addComponent(ctor);
        } catch (error) {
            throw fail("exec_failed", `could not add ${name}: ${error.message}`);
        }
        if (node.components.length <= before) throw fail("exec_failed", `${name} was not added (it may conflict with an existing component)`);
        return node.components.slice(before).map((component) => this.componentType(component));
    }

    removeComponent(node, selector) {
        const { cc } = this;
        const component = this.findComponent(node, selector);
        const dependant = node._getDependComponent ? node._getDependComponent(component) : [];
        if (dependant && dependant.length) {
            throw fail("conflict", `${this.componentType(component)} is required by ${dependant.map((item) => this.componentType(item)).join(", ")}`);
        }
        const type = this.componentType(component);
        component.destroy();
        cc.CCObject._deferredDestroy();
        if (node.components.includes(component)) throw fail("exec_failed", `${type} was not removed`);
        return type;
    }

    createNode(parent, name) {
        const { cc } = this;
        const node = new cc.Node(name || "Node");
        node.layer = parent.layer;
        parent.addChild(node);
        return node;
    }

    /** 复制节点。Prefab 里复制出来的节点重新分配 fileId；含嵌套 Prefab 实例的子树不支持。 */
    duplicateNode(doc, node, parent) {
        const { cc } = this;
        let nested = false;
        const check = (item) => {
            if (item._prefab && item._prefab.instance) nested = true;
            item.children.forEach(check);
        };
        check(node);
        if (nested) throw fail("unsupported", "the subtree contains a nested prefab instance; duplicate it with the editor backend");
        const copy = cc.instantiate(node);
        const strip = (item) => {
            if (doc.kind === "prefab") {
                // 保存时按“新节点”补上 PrefabInfo 和新的 fileId
                item._prefab = null;
                for (const component of item.components) component.__prefab = null;
            } else {
                // 场景里节点和组件各有自己的 _id，副本要换新的，不能留空也不能和原件相同
                item._id = this.EditorExtends.UuidUtils.uuid();
                for (const component of item.components) component._id = this.EditorExtends.UuidUtils.uuid();
            }
            item.children.forEach(strip);
        };
        strip(copy);
        copy.name = `${node.name}-001`;
        (parent || node.parent).addChild(copy);
        return copy;
    }

    removeNode(node) {
        const { cc } = this;
        node.removeFromParent();
        node.destroy();
        cc.CCObject._deferredDestroy();
    }

    moveNode(node, parent, { index, keepWorldTransform } = {}) {
        if (node.parent !== parent) node.setParent(parent, keepWorldTransform === true);
        if (index !== undefined) node.setSiblingIndex(Math.min(index, parent.children.length - 1));
    }

    /** 检查结果：缺失的脚本和资源。 */
    problems(doc) {
        const { cc } = this;
        const list = this.nodes(doc);
        const missingScripts = [];
        for (const entry of list) {
            entry.node.components.forEach((component, index) => {
                if (component instanceof cc.MissingScript) missingScripts.push({ node: entry.path, index, type: this.componentType(component).slice("missing:".length) });
            });
        }
        const out = { nodes: list.length, missingScripts, missingAssets: [...doc.missingAssets] };
        if (doc.unexpanded.size) out.unexpandedPrefabs = [...doc.unexpanded];
        if (doc.warnings.length) out.warnings = doc.warnings.slice(0, 20);
        return out;
    }
}

module.exports = { Workspace, HeadlessError, NODE_PROPS, matches };
