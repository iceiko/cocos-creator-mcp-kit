// Local, read-only comparison of two Creator 3.8.8 Prefab object tables.
(() => {
    'use strict';

    const MAX_CHARS = 2 * 1024 * 1024;
    const MAX_CHANGES = 80;
    const components = new Set(['cc.Label', 'cc.UITransform', 'cc.Sprite', 'cc.Widget']);
    const types = new Set([...components, 'cc.Prefab', 'cc.Node', 'cc.PrefabInfo', 'cc.CompPrefabInfo',
        'cc.Size', 'cc.Color', 'cc.Vec2', 'cc.Vec3', 'cc.Quat']);
    const object = value => value !== null && typeof value === 'object';
    const reference = value => object(value) && Number.isInteger(value.__id__) && Object.keys(value).length === 1;
    const controls = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

    function fail(code) {
        throw new Error(code);
    }

    function parse(text) {
        if (typeof text !== 'string') fail('json');
        if (text.length > MAX_CHARS) fail('size');
        // Bound depth and breadth before parsing. Strings can contain escaped quotes and brackets.
        let quoted = false;
        let depth = 0;
        let tokens = 0;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (quoted && ch === '\\') i++;
            else if (ch === '"') quoted = !quoted;
            else if (!quoted) {
                if (ch === '{' || ch === '[') depth++;
                if (ch === '}' || ch === ']') depth--;
                if (ch === '{' || ch === '[' || ch === ',') tokens++;
                if (depth > 32 || tokens > 100000) fail('limit');
            }
        }
        const table = JSON.parse(text);
        if (!Array.isArray(table) || table[0]?.__type__ !== 'cc.Prefab') fail('prefab');
        if (table.length > 10000) fail('limit');
        const root = table[0].data;
        if (!reference(root) || table[root.__id__]?.__type__ !== 'cc.Node') fail('prefab');
        return table;
    }

    function color(value) {
        return value?.__type__ === 'cc.Color' && Object.keys(value).length === 5 &&
            ['r', 'g', 'b', 'a'].every(key => Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= 255);
    }

    function rgb(value) {
        return '#' + [value.r, value.g, value.b].map(n => n.toString(16).padStart(2, '0')).join('');
    }

    function inspect(table, warn) {
        const root = table[0].data.__id__;
        const paths = new Map([[0, '#0']]);
        const fileIds = new Set();
        function scan(value) {
            if (!object(value)) return;
            if ('__id__' in value && (!reference(value) || !object(table[value.__id__]))) warn('reference');
            if ('__type__' in value && !types.has(value.__type__)) warn('unknown');
            for (const member of Object.values(value)) scan(member);
        }
        scan(table);

        function claim(ref, type, path) {
            if (!reference(ref) || table[ref.__id__]?.__type__ !== type || paths.has(ref.__id__)) {
                warn('reference');
                return false;
            }
            paths.set(ref.__id__, path);
            return true;
        }

        function metadata(ref, type, path) {
            if (!claim(ref, type, path)) return;
            const info = table[ref.__id__];
            if (typeof info.fileId !== 'string' || !info.fileId || fileIds.has(info.fileId)) warn('reference');
            fileIds.add(info.fileId);
            if (type === 'cc.PrefabInfo') {
                if (info.asset?.__id__ !== 0 || info.root?.__id__ !== root) warn('reference');
                if (info.instance || info.targetOverrides || info.nestedPrefabInstanceRoots) warn('unknown');
            }
        }

        // Claim every row exactly once through the hierarchy. Never follow a reference twice.
        function visit(ref, parent, path, duplicate = false, depth = 0) {
            if (depth > 64) fail('limit');
            if (!reference(ref) || paths.has(ref.__id__)) return warn('reference');
            const id = ref.__id__;
            const node = table[id];
            const name = node?._name;
            if (typeof name !== 'string' || !name || name.includes('/') || !name.trim() || duplicate) warn('structure');
            const segment = typeof name === 'string' ? name.slice(0, 128) : '?';
            if (name?.length > 128) warn('truncated');
            const location = path + segment + (duplicate ? ` [#${id}]` : '');
            if (!claim(ref, 'cc.Node', location)) return;
            if (parent === null ? node._parent !== null : node._parent?.__id__ !== parent) warn('reference');
            metadata(node._prefab, 'cc.PrefabInfo', location);
            if (!Array.isArray(node._components) || !Array.isArray(node._children)) {
                warn('structure');
                return;
            }
            const seen = new Set();
            for (const link of node._components) {
                const component = table[link?.__id__];
                const type = component?.__type__;
                if (!components.has(type)) warn('unknown');
                if (!type || !claim(link, type, location)) continue;
                if (seen.has(type)) warn('structure');
                seen.add(type);
                if (component.node?.__id__ !== id) warn('reference');
                metadata(component.__prefab, 'cc.CompPrefabInfo', location);
                if (type === 'cc.Label' && (typeof component._string !== 'string' || !color(component._color))) warn('unknown');
            }
            const counts = new Map();
            for (const child of node._children) {
                const key = table[child?.__id__]?._name;
                counts.set(key, (counts.get(key) || 0) + 1);
            }
            for (const child of node._children) {
                visit(child, id, location + '/', counts.get(table[child?.__id__]?._name) > 1, depth + 1);
            }
        }
        visit(table[0].data, null, '');
        if (paths.size !== table.length) warn('structure');
        return paths;
    }

    function compare(beforeText, afterText) {
        const changes = [];
        const warnings = new Set();
        const labels = new Set();
        let total = 0;
        const warn = code => warnings.add(code);
        function display(value) {
            if (value === undefined) return '∅';
            const raw = typeof value === 'string' ? value : JSON.stringify(value);
            const text = raw.slice(0, 241).replace(controls, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
            if (text.length !== Math.min(raw.length, 241)) warn('unknown');
            if (text.length <= 240) return text;
            warn('truncated');
            return text.slice(0, 239) + '…';
        }
        try {
            const before = parse(beforeText);
            const after = parse(afterText);
            const oldPaths = inspect(before, warn);
            const newPaths = inspect(after, warn);
            // Round trips catch duplicate keys and lossy numeric conversions hidden by JSON.parse.
            const format = (text, table) => text === JSON.stringify(table) ? 'compact'
                : text === JSON.stringify(table, null, 2) ? 'creator' : null;
            const style = format(beforeText, before);
            if (!style || style !== format(afterText, after)) warn('format');
            if (before.length !== after.length) warn('structure');
            for (let id = 0; id < Math.max(before.length, after.length); id++) {
                const a = before[id];
                const b = after[id];
                const path = oldPaths.get(id) ?? newPaths.get(id) ?? `#${id}`;
                const type = a?.__type__ ?? b?.__type__;
                const moved = oldPaths.get(id) !== newPaths.get(id) || a?.__type__ !== b?.__type__;
                if (moved) warn('structure');
                const label = !moved && type === 'cc.Label' && a?.node?.__id__ === b?.node?.__id__;
                function add(field, left, right, kind) {
                    total++;
                    if (kind === 'text' || kind === 'color') labels.add(id);
                    else warn('other');
                    if (total > MAX_CHANGES) return warn('truncated');
                    // Distinguish numbers from lookalike text and missing fields from literal "∅".
                    function show(value) {
                        if (typeof value === 'string' && (typeof left !== typeof right || !value.trim())) {
                            return display(JSON.stringify(value));
                        }
                        return display(value);
                    }
                    changes.push({ path: display(path), component: display(type ?? `#${id}`),
                        field: display(field || `#${id}`), before: show(left), after: show(right), kind });
                }
                function diff(left, right, field = '', depth = 0) {
                    if (Object.is(left, right)) return;
                    if (label && depth === 1 && field === '_string' && typeof left === 'string' && typeof right === 'string') {
                        return add(field, left, right, 'text');
                    }
                    if (object(left) && object(right) && Array.isArray(left) === Array.isArray(right)) {
                        const keys = Object.keys(left);
                        const next = Object.keys(right);
                        if (keys.length !== next.length || keys.some(key => !Object.hasOwn(right, key))) warn('structure');
                        else if (keys.some((key, i) => key !== next[i])) warn('format');
                        if (label && depth === 1 && field === '_color' && color(left) && color(right) && left.a === right.a) {
                            if (rgb(left) !== rgb(right)) add(field, rgb(left), rgb(right), 'color');
                            return;
                        }
                        for (const key of new Set([...keys, ...next])) {
                            if (key.length > 128) fail('limit');
                            const oldValue = Object.hasOwn(left, key) ? left[key] : undefined;
                            const newValue = Object.hasOwn(right, key) ? right[key] : undefined;
                            diff(oldValue, newValue, field ? `${field}.${key}` : key, depth + 1);
                        }
                        return;
                    }
                    if (/(^|\.)(__id__|__uuid__|fileId)$/.test(field)) warn('reference');
                    if (/^(_children|_components|_parent|__type__|_name)(\.|$)/.test(field)) warn('structure');
                    add(field, left, right, type === 'cc.UITransform' ? 'layout' : 'other');
                }
                diff(a, b);
            }
            if (labels.size > 1) warn('multiple');
            const same = beforeText === afterText;
            if (!same && !total) warn('format');
            return { ok: true, same, review: warnings.size > 0, total, truncated: warnings.has('truncated'),
                changes, warnings: [...warnings], error: null };
        } catch (error) {
            const code = ['size', 'limit', 'prefab'].includes(error.message) ? error.message : 'json';
            return { ok: false, same: false, review: true, total: 0, truncated: false, changes: [], warnings: [], error: code };
        }
    }

    const api = Object.freeze({ compare, MAX_CHARS });
    if (typeof module === 'object' && module.exports) module.exports = api;
    else globalThis.PrefabDiff = api;
})();
