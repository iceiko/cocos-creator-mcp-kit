/* 让 3.8.8 引擎的编辑器目标能在纯 Node 里加载的最小浏览器环境。只为不报错，不渲染、不处理输入。 */
"use strict";

function noop() {}

class StubEventTarget {
    addEventListener() {}

    removeEventListener() {}

    dispatchEvent() {
        return true;
    }
}

class StubElement extends StubEventTarget {
    constructor(tag) {
        super();
        this.tagName = String(tag || "div").toUpperCase();
        this.style = {};
        this.children = [];
        this.childNodes = [];
        this.dataset = {};
        this.width = 0;
        this.height = 0;
        this.clientWidth = 0;
        this.clientHeight = 0;
        this.classList = { add: noop, remove: noop, contains: () => false };
    }

    getContext() {
        return null;
    }

    toDataURL() {
        return "data:,";
    }

    appendChild(child) {
        this.children.push(child);
        return child;
    }

    removeChild(child) {
        return child;
    }

    insertBefore(child) {
        return child;
    }

    setAttribute() {}

    getAttribute() {
        return null;
    }

    removeAttribute() {}

    getBoundingClientRect() {
        return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0 };
    }

    focus() {}

    blur() {}
}

function createStorage() {
    const values = new Map();
    return {
        getItem: (key) => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key),
        clear: () => values.clear(),
        key: (index) => [...values.keys()][index] ?? null,
        get length() {
            return values.size;
        },
    };
}

/** 往 globalThis 上装浏览器全局对象的桩。重复调用无害。 */
function installNodeEnv() {
    const g = globalThis;
    if (g.__cocosMcpNodeEnv) return;
    g.__cocosMcpNodeEnv = true;
    g.window = g;
    g.self = g;
    Object.defineProperty(g, "navigator", {
        value: {
            userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) CocosMcpHeadless/1 Chrome/120.0",
            appVersion: "5.0 (Windows NT 10.0; Win64; x64)",
            platform: "Win32",
            language: "zh-CN",
            languages: ["zh-CN"],
            maxTouchPoints: 0,
            hardwareConcurrency: 8,
        },
        configurable: true,
        writable: true,
    });
    g.document = Object.assign(new StubEventTarget(), {
        documentElement: new StubElement("html"),
        body: new StubElement("body"),
        head: new StubElement("head"),
        readyState: "complete",
        hidden: false,
        visibilityState: "visible",
        createElement: (tag) => new StubElement(tag),
        createElementNS: (_namespace, tag) => new StubElement(tag),
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementsByTagName: () => [],
        createTextNode: () => new StubElement("#text"),
    });
    g.HTMLElement = StubElement;
    g.HTMLCanvasElement = StubElement;
    g.HTMLImageElement = StubElement;
    g.HTMLVideoElement = StubElement;
    g.HTMLAudioElement = StubElement;
    g.Image = class extends StubElement {
        constructor() {
            super("img");
        }
    };
    g.location = { href: "file:///", protocol: "file:", host: "", hostname: "", origin: "file://", search: "", hash: "" };
    g.screen = { width: 1280, height: 720, availWidth: 1280, availHeight: 720 };
    g.devicePixelRatio = 1;
    g.innerWidth = 1280;
    g.innerHeight = 720;
    if (!g.addEventListener) g.addEventListener = noop;
    if (!g.removeEventListener) g.removeEventListener = noop;
    g.requestAnimationFrame = g.requestAnimationFrame || ((callback) => setTimeout(() => callback(Date.now()), 16));
    g.cancelAnimationFrame = g.cancelAnimationFrame || ((id) => clearTimeout(id));
    g.localStorage = g.localStorage || createStorage();
    g.getComputedStyle = () => ({ getPropertyValue: () => "" });
    g.matchMedia = () => ({ matches: false, addListener: noop, removeListener: noop, addEventListener: noop, removeEventListener: noop });
}

module.exports = { installNodeEnv };
