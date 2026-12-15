/* 按类反射组件（或任意 ccclass）的属性：名字、类型、枚举、默认值、范围和 Inspector 说明。
 * reflectClass 会被序列化进 Creator 场景进程或无头后端执行，只能用参数和全局 cc（以及编辑器里的 Editor）；
 * 取代旧扩展知识库里 Creator 3.8.6 口径的组件属性表，读到的是正在运行的 3.8.8 自有引擎和本工程脚本。 */
"use strict";

/* global cc, Editor */

/**
 * @param {{name: string, includeHidden?: boolean}} opts
 * @returns {object} 找不到类时 { missing: true, similar }
 */
function reflectClass(opts) {
    const CCClass = cc.CCClass || cc.Class;
    const js = cc.js;
    const wanted = String(opts.name || "").trim();
    let ctor = js.getClassByName(wanted);
    if (!ctor && !wanted.includes(".")) ctor = js.getClassByName("cc." + wanted);
    if (!ctor) {
        const lower = wanted.toLowerCase().replace(/^cc\./, "");
        const names = Object.keys(js._registeredClassNames || {});
        const similar = names.filter((name) => name.toLowerCase().includes(lower)).sort((a, b) => a.length - b.length).slice(0, 15);
        return { missing: true, similar };
    }
    const className = js.getClassName(ctor);
    const hasEditor = typeof Editor !== "undefined" && Editor && Editor.I18n && typeof Editor.I18n.t === "function";
    const text = (value) => {
        if (typeof value !== "string" || !value) return undefined;
        if (!value.startsWith("i18n:")) return value;
        if (!hasEditor) return undefined;
        try {
            return Editor.I18n.t(value.slice(5)) || undefined;
        } catch {
            return undefined;
        }
    };
    // 默认值转成能过 IPC、读得懂的形式
    const plain = (value, depth) => {
        if (value === null || value === undefined) return value === undefined ? undefined : null;
        if (typeof value === "function") return undefined;
        if (typeof value !== "object") return value;
        if (Array.isArray(value)) return depth > 1 ? `[array ${value.length}]` : value.slice(0, 8).map((item) => plain(item, depth + 1));
        if (cc.Color && value instanceof cc.Color) return "#" + value.toHEX("#rrggbbaa");
        if (cc.Size && value instanceof cc.Size) return { width: value.width, height: value.height };
        if (cc.Rect && value instanceof cc.Rect) return { x: value.x, y: value.y, width: value.width, height: value.height };
        if ("x" in value && "y" in value && typeof value.x === "number") {
            const out = { x: value.x, y: value.y };
            if (typeof value.z === "number") out.z = value.z;
            if (typeof value.w === "number") out.w = value.w;
            return out;
        }
        const name = js.getClassName(value);
        return name ? `[${name}]` : "[object]";
    };
    const typeOf = (value) => {
        if (value === null || value === undefined) return undefined;
        if (Array.isArray(value)) return "Array";
        if (typeof value === "object") return js.getClassName(value) || "Object";
        return { number: "Number", boolean: "Boolean", string: "String" }[typeof value] || typeof value;
    };
    const defaultOf = (attrs) => {
        if (!attrs || !("default" in attrs)) return undefined;
        let value = attrs.default;
        if (typeof value === "function") {
            try {
                value = value();
            } catch {
                return undefined;
            }
        }
        return value;
    };

    const chain = [];
    for (let base = js.getSuper(ctor); base; base = js.getSuper(base)) {
        const name = js.getClassName(base);
        if (name) chain.push(name);
        if (chain.length > 12) break;
    }
    const isComponent = Boolean(cc.Component && (ctor === cc.Component || ctor.prototype instanceof cc.Component));
    const names = ctor.__props__ || [];
    const all = new Set(names);
    const properties = [];
    for (const name of names) {
        const attrs = CCClass.attr(ctor, name) || {};
        const hidden = attrs.visible === false || name.startsWith("_") || name === "node" || name === "uuid";
        if (hidden && !opts.includeHidden) continue;
        // 公开访问器常常没有类型和默认值，从同名的序列化字段 _xxx 补
        const backing = !name.startsWith("_") && all.has("_" + name) ? "_" + name : undefined;
        const backingAttrs = backing ? CCClass.attr(ctor, backing) || {} : {};
        const value = defaultOf(attrs) !== undefined ? defaultOf(attrs) : defaultOf(backingAttrs);
        const entry = { name };
        let type = attrs.type || backingAttrs.type;
        const refCtor = attrs.ctor || backingAttrs.ctor;
        if (refCtor) type = js.getClassName(refCtor) || type;
        // @property([String]) 这类的类型是 PrimitiveType 对象 { name: "String" }
        if (type && typeof type === "object") type = type.name || "Object";
        if (type === "Object" || !type) type = typeOf(value) || type;
        if (type) entry.type = type;
        const enumList = attrs.enumList || backingAttrs.enumList;
        if (enumList && enumList.length) entry.enum = enumList.map((item) => ({ name: item.name, value: item.value }));
        if (Array.isArray(value) || attrs.type === "Array") entry.array = true;
        const shown = plain(value, 0);
        if (shown !== undefined) entry.default = shown;
        const tooltip = text(attrs.tooltip);
        if (tooltip) entry.tooltip = tooltip;
        else if (typeof attrs.tooltip === "string") entry.tooltipKey = attrs.tooltip;
        const display = text(attrs.displayName);
        if (display && display !== name) entry.displayName = display;
        for (const key of ["min", "max", "step", "slide", "multiline", "readonly", "range", "unit"]) {
            if (attrs[key] !== undefined && typeof attrs[key] !== "function") entry[key] = attrs[key];
        }
        if (typeof attrs.visible === "function") entry.conditional = true;
        if (hidden) entry.hidden = true;
        if (backing) entry.serializedAs = backing;
        else if (attrs.serializable !== false && !attrs.hasGetter) entry.serialized = true;
        properties.push(entry);
    }
    // 还缺类型的（序列化字段不叫 _xxx 的访问器），建一个不挂节点的临时实例读当前值；读时出错就留空
    if (properties.some((entry) => !entry.type)) {
        let sample;
        try {
            sample = new ctor();
        } catch {
            sample = undefined;
        }
        if (sample) {
            for (const entry of properties) {
                if (entry.type) continue;
                try {
                    const value = sample[entry.name];
                    entry.type = typeOf(value);
                    const shown = plain(value, 0);
                    if (shown !== undefined && entry.default === undefined) entry.default = shown;
                } catch {
                    // 访问器依赖节点等运行状态
                }
                if (!entry.type) delete entry.type;
            }
        }
    }
    const out = { name: className, base: chain[0], chain, isComponent, properties };
    if (hasEditor) out.inspectorText = "zh";
    if (isComponent) {
        const requires = ctor._requireComponent;
        if (requires) out.requires = (Array.isArray(requires) ? requires : [requires]).map((item) => js.getClassName(item)).filter(Boolean);
        if (ctor._disallowMultiple) out.disallowMultiple = true;
        if (ctor._executeInEditMode) out.executeInEditMode = true;
    }
    return out;
}

/** 生成在场景进程或无头后端执行的代码。 */
function reflectCode(opts) {
    return `return (${reflectClass.toString()})(${JSON.stringify(opts)});`;
}

module.exports = { reflectClass, reflectCode };
