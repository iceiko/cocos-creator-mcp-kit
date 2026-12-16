// Creator 3.8.8 source assets. Call add once per file, in any order, then trace.
// Only metadata and compact reverse edges survive the per-document scan.
(() => {
    "use strict";

    const importTypes = new Map([
        ["image", "cc.ImageAsset"], ["texture", "cc.Texture2D"], ["sprite-frame", "cc.SpriteFrame"],
        ["prefab", "cc.Prefab"], ["scene", "cc.SceneAsset"], ["material", "cc.Material"],
        ["animation-clip", "cc.AnimationClip"], ["sprite-atlas", "cc.SpriteAtlas"],
    ]);
    const documentTypes = new Map([
        [".prefab", "cc.Prefab"], [".scene", "cc.SceneAsset"], [".anim", "cc.AnimationClip"], [".mtl", "cc.Material"],
    ]);
    const text = value => typeof value === "string" && value.length ? value : null;
    const array = value => Array.isArray(value) ? value : [];
    const normalize = value => text(value)?.replace(/\\/g, "/").replace(/^(?:db:\/\/|\.\/)/, "") || "";
    const accepts = path => /\.(?:meta|prefab|scene|anim|mtl)$/i.test(normalize(path));
    const imagePath = /\.(?:png|jpe?g|webp|bmp|tga|gif|tiff?)$/i;
    const WARNING_LIMIT = 25;

    function metadata(path, meta) {
        if (!text(meta?.uuid)) throw Error("Missing asset UUID in .meta");
        const subAssets = [];
        const pending = [meta];
        const seen = new Set();
        while (pending.length) {
            const parent = pending.pop();
            if (seen.has(parent)) throw Error("Circular subMetas");
            seen.add(parent);
            for (const item of Object.values(parent.subMetas || {})) {
                if (!text(item?.uuid)) throw Error("Missing sub-asset UUID in .meta");
                subAssets.push({ uuid: item.uuid, name: text(item.name), type: importTypes.get(item.importer) || null });
                if (item.subMetas) pending.push(item);
            }
        }
        return { path, uuid: meta.uuid, type: importTypes.get(meta.importer) || null, subAssets };
    }

    // An instance root can omit _name. Only a property override targeting this
    // exact local fileId names it. Nested targets have a longer localID path.
    function nodeLocations(table, resolve) {
        const names = new Map();
        const segments = new Map();
        const paths = new Map();
        function name(node) {
            if (names.has(node)) return names.get(node);
            const info = resolve(node._prefab);
            const instance = resolve(info?.instance);
            let value = text(node._name);
            for (const reference of array(instance?.propertyOverrides)) {
                const change = resolve(reference);
                const target = array(resolve(change?.targetInfo)?.localID);
                const property = array(change?.propertyPath);
                if (target.length === 1 && text(info.fileId) && target[0] === info.fileId && property.length === 1 && property[0] === "_name") {
                    value = text(change.value);
                }
            }
            names.set(node, value);
            return value;
        }
        // Match the headless inspector's zero-based name[n] for duplicate siblings.
        for (const parent of table) {
            if (!Array.isArray(parent?._children)) continue;
            const groups = new Map();
            for (const child of parent._children) {
                const node = resolve(child);
                if (node?.__type__ !== "cc.Node") continue;
                const key = name(node);
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(node);
            }
            for (const [key, siblings] of groups) {
                if (key && siblings.length > 1) siblings.forEach((node, i) => segments.set(node, `${key}[${i}]`));
            }
        }
        return function nodePath(node, depth = 0) {
            if (node?.__type__ !== "cc.Node" || depth > 256) return null;
            if (paths.has(node)) return paths.get(node);
            paths.set(node, null); // An invalid parent cycle has no trustworthy path.
            const part = segments.get(node) || name(node);
            if (!part) return null;
            const parent = resolve(node._parent);
            const prefix = node._parent == null || parent?.__type__ === "cc.Scene" ? "" : nodePath(parent, depth + 1);
            const path = prefix === null ? null : prefix ? `${prefix}/${part}` : part;
            paths.set(node, path);
            return path;
        };
    }

    // Object tracks store the binding and keyframes in separate table entries.
    // A hierarchy path here is relative to the animation root.
    function trackLocations(clip, resolve) {
        const bindings = new Map();
        for (const ref of array(clip._tracks)) {
            const track = resolve(ref);
            if (track?.__type__ !== "cc.animation.ObjectTrack") continue;
            const channel = resolve(track._channel);
            const curve = resolve(channel?._curve);
            const segments = array(resolve(resolve(track._binding)?.path)?._paths).map(resolve);
            const nodes = segments.filter(s => s?.__type__ === "cc.animation.HierarchyPath").map(s => text(s.path));
            const component = segments.find(s => s?.__type__ === "cc.animation.ComponentPath");
            const location = { node: nodes.every(Boolean) ? nodes.join("/") || null : null, component: text(component?.component), relative: true };
            for (const item of [track, channel, curve]) {
                if (item) bindings.set(item, bindings.has(item) ? null : location);
            }
        }
        return bindings;
    }

    function scan(path, data) {
        const table = Array.isArray(data) ? data : [data];
        const kind = documentTypes.get(path.slice(path.lastIndexOf(".")).toLowerCase());
        if (table[0]?.__type__ !== kind) throw Error(`Expected a saved ${kind} object table`);
        const resolve = ref => Number.isInteger(ref?.__id__) ? table[ref.__id__] : ref;
        const nodePath = nodeLocations(table, resolve);
        const bindings = trackLocations(table[0], resolve);
        const edges = [];
        for (const [index, row] of table.entries()) {
            if (row === null || typeof row !== "object") throw Error(`Invalid object at index ${index}`);
            const component = text(row.__type__);
            const prefab = component === "cc.PrefabInfo";
            const instance = prefab && resolve(row.instance);
            const override = component === "CCPropertyOverrideInfo" || Boolean(instance && (
                instance.propertyOverrides?.length || instance.removedComponents?.length || row.targetOverrides?.length));
            const node = component === "cc.Node" ? row : resolve(prefab ? row.root : row.node);
            function visit(value, field, depth) {
                if (!value || typeof value !== "object") return;
                if (depth > 96) throw Error(`Excessive nesting at object ${index}`);
                if (Object.hasOwn(value, "__uuid__")) {
                    if (!text(value.__uuid__)) throw Error(`Invalid asset UUID at object ${index}`);
                    const edge = { path, index, uuid: value.__uuid__, type: text(value.__expectedType__), component, field, override, node: nodePath(node) };
                    if (bindings.get(row)) Object.assign(edge, bindings.get(row));
                    if (!edge.node && (prefab || row.node || component === "cc.Node")) edge.unresolved = true;
                    edges.push(edge);
                    return;
                }
                if (Array.isArray(value)) {
                    value.forEach((item, i) => visit(item, `${field}[${i}]`, depth + 1));
                } else {
                    for (const key of Object.keys(value)) {
                        if (value[key] && typeof value[key] === "object") visit(value[key], field ? `${field}.${key}` : key, depth + 1);
                    }
                }
            }
            visit(row, "", 0);
        }
        return edges;
    }

    function createIndex() {
        const assets = new Map();
        const owners = new Map(); // A null owner marks a UUID collision.
        const reverse = new Map();
        const files = new Set();
        const issues = [];
        let issueCount = 0;
        function warn(path, message) {
            issueCount++;
            if (issues.length < WARNING_LIMIT) issues.push({ code: "skipped", path, message });
        }

        function summarize(notes) {
            const count = issueCount + notes.length;
            const warnings = [...notes, ...issues];
            if (count > WARNING_LIMIT) {
                warnings.length = WARNING_LIMIT - 1;
                const omitted = count - warnings.length;
                warnings.push({ code: "omitted", path: null, omitted, message: `${omitted} additional warnings omitted.` });
            }
            return warnings;
        }

        function add(input, content) {
            const path = normalize(input);
            if (!accepts(path)) return false;
            if (!path.startsWith("assets/") || path.split("/").some(part => !part || part === ".." || part === ".")) {
                warn(path, "Expected a path under assets/");
                return false;
            }
            if (files.has(path)) {
                warn(path, "Duplicate path. The index kept the first file.");
                return false;
            }
            try {
                const data = typeof content === "string" ? JSON.parse(content.replace(/^\uFEFF/, "")) : content;
                if (/\.meta$/i.test(path)) {
                    const asset = metadata(path.slice(0, -5), data);
                    assets.set(asset.path, asset);
                    for (const item of [asset, ...asset.subAssets]) {
                        if (owners.has(item.uuid)) {
                            owners.set(item.uuid, null);
                            warn(path, `Ambiguous UUID ${item.uuid}`);
                        } else owners.set(item.uuid, asset);
                    }
                } else {
                    for (const edge of scan(path, data)) {
                        if (!reverse.has(edge.uuid)) reverse.set(edge.uuid, []);
                        reverse.get(edge.uuid).push(edge);
                    }
                }
                files.add(path);
                return true;
            } catch (error) {
                warn(path, error instanceof SyntaxError ? "Invalid JSON" : error.message);
                return false;
            }
        }

        function find(input) {
            const key = normalize(input).replace(/\.meta$/i, "");
            if (owners.has(key)) {
                const asset = owners.get(key);
                if (!asset) return { error: `Ambiguous UUID ${key}` };
                return { asset, sub: asset.subAssets.find(item => item.uuid === key) };
            }
            if (assets.has(key)) return { asset: assets.get(key) };
            if (!key.includes("/")) {
                const matches = [...assets.values()].filter(entry => entry.path.endsWith(`/${key}`));
                if (matches.length > 1) return { error: `Ambiguous file name ${key}. Use the full assets/ path.` };
                if (matches.length === 1) return { asset: matches[0] };
            }
            return { error: `Asset not found. Check its .meta file and path: ${key}` };
        }

        function trace(input, options) {
            const { asset, sub, error } = find(input);
            if (error) return { ok: false, error, warnings: summarize([]) };
            const targets = sub ? [sub] : [asset, ...asset.subAssets];
            if (targets.some(item => !owners.get(item.uuid))) return { ok: false, error: `Ambiguous UUID for ${asset.path}`, warnings: summarize([]) };
            const target = { ...asset, subAssets: asset.subAssets.map(item => ({ ...item })) };
            if (sub) target.selectedUuid = sub.uuid;
            return follow(target, targets, options);
        }

        // A replaced .meta may leave saved references without a current owner.
        // Start at those previous IDs and continue through the *current* document graph.
        function follow(asset, targets, { maxDepth = 8, limit = 200 } = {}) {
            if (!Number.isInteger(maxDepth) || maxDepth < 1 || !Number.isInteger(limit) || limit < 1) {
                return { ok: false, error: "Use positive integers for maxDepth and limit." };
            }
            const notes = [{ code: "dynamic", path: null, message: "This scan covers saved UUID references. Check dynamic loads and code before deleting assets." }];
            const seen = new Set();
            function note(code, path, message) {
                const id = `${code}:${path}`;
                if (seen.has(id)) return;
                seen.add(id);
                notes.push({ code, path, message });
            }
            const direct = [];
            const indirect = [];
            const queue = [{ targets, chain: [] }];
            let truncated = false;
            // Breadth first, with a per-chain cycle check so separate instances survive.
            search: for (const current of queue) {
                for (const target of current.targets) {
                    for (const ref of reverse.get(target.uuid) || []) {
                        if (ref.path === asset.path || current.chain.some(item => item.path === ref.path)) {
                            note("cycle", ref.path, "Stopped a circular asset reference.");
                            continue;
                        }
                        if (current.chain.length >= maxDepth || direct.length + indirect.length >= limit) {
                            truncated = true;
                            break search;
                        }
                        if (ref.override) note("overrides", ref.path, "Prefab instance overrides can change inherited values. Inspect the instance in Creator.");
                        if (ref.unresolved) note("node", ref.path, "Could not resolve a node path. Inspect the serialized object index.");
                        const edge = { ...ref, type: ref.type || target.type };
                        const chain = [...current.chain, edge];
                        if (chain.length === 1) direct.push(edge);
                        else indirect.push({ ...edge, depth: chain.length, chain });
                        const owner = assets.get(ref.path);
                        if (!owner) {
                            note("meta", ref.path, "Missing .meta. The reference chain stops here.");
                        } else if (owners.get(owner.uuid) !== owner) {
                            note("ambiguous", ref.path, "Multiple assets share this UUID. The reference chain stops here.");
                        } else {
                            queue.push({ targets: [owner], chain });
                        }
                    }
                }
            }
            const stats = { files: files.size, meta: assets.size, documents: files.size - assets.size, direct: direct.length, indirect: indirect.length };
            return { ok: true, target: asset, direct, indirect, warnings: summarize(notes), stats, truncated };
        }

        function ownerOf(uuid) {
            if (!owners.has(uuid)) return undefined;
            return owners.get(uuid)?.path ?? null; // null is a collision, undefined is an absent UUID.
        }

        return { add, warn, trace, ownerOf, tracePrevious: follow, list: () => [...assets.keys()].sort() };
    }

    const api = { createIndex, accepts, imagePath };
    if (typeof module === "object" && module.exports) module.exports = api;
    else globalThis.CocosAssetImpact = api;
})();
