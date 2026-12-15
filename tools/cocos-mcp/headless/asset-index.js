/* 资源索引：db:// 地址、路径、UUID 与 .meta 之间的互查，以及资源类名。
 * 无头后端不导入资源，被引用的资源只生成带 UUID 的替身对象；类要对，写出来的 __expectedType__ 才和 Creator 一致。
 * 地址 → UUID 直接读旁边的 .meta。UUID → 文件先查 Creator 写在 library/ 下的索引，查不到或对不上再整目录扫描一次。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

/** importer → 资源类。没列到的类型退回属性声明的类型。 */
const IMPORTER_CLASS = {
    image: "cc.ImageAsset",
    texture: "cc.Texture2D",
    "sprite-frame": "cc.SpriteFrame",
    "rt-sprite-frame": "cc.SpriteFrame",
    prefab: "cc.Prefab",
    "gltf-scene": "cc.Prefab",
    scene: "cc.SceneAsset",
    "spine-data": "sp.SkeletonData",
    material: "cc.Material",
    "gltf-material": "cc.Material",
    buffer: "cc.BufferAsset",
    "auto-atlas": "cc.SpriteAtlas",
    "sprite-atlas": "cc.SpriteAtlas",
    effect: "cc.EffectAsset",
    "animation-clip": "cc.AnimationClip",
    "audio-clip": "cc.AudioClip",
    json: "cc.JsonAsset",
    text: "cc.TextAsset",
    "video-clip": "cc.VideoClip",
    "ttf-font": "cc.TTFFont",
    "bitmap-font": "cc.BitmapFont",
    "label-atlas": "cc.LabelAtlas",
    "physics-material": "cc.PhysicsMaterial",
    particle: "cc.ParticleAsset",
    "render-texture": "cc.RenderTexture",
    "gltf-mesh": "cc.Mesh",
    "gltf-animation": "cc.AnimationClip",
    "gltf-skeleton": "cc.Skeleton",
    "erp-texture-cube": "cc.TextureCube",
    "texture-cube": "cc.TextureCube",
    terrain: "cc.TerrainAsset",
    typescript: "cc.Script",
    javascript: "cc.Script",
};

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
        return null;
    }
}

class AssetIndex {
    /**
     * @param {string} projectDir
     * @param {string} [engineRoot] 给了才认得 db://internal。
     */
    constructor(projectDir, engineRoot) {
        this.projectDir = projectDir;
        this.roots = [{ prefix: "db://assets", dir: path.join(projectDir, "assets"), library: path.join(projectDir, "library", ".assets-data.json") }];
        if (engineRoot) {
            this.roots.push({ prefix: "db://internal", dir: path.join(engineRoot, "editor", "assets"), library: path.join(projectDir, "library", ".internal-data.json") });
        }
        /** @type {Map<string, object>} UUID → 条目 */
        this.entries = new Map();
        this.libraryMaps = new Map();
        this.scanned = false;
    }

    urlToFile(url) {
        for (const root of this.roots) {
            if (url === root.prefix || url.startsWith(root.prefix + "/")) return path.join(root.dir, url.slice(root.prefix.length));
        }
        return null;
    }

    fileToUrl(file) {
        const absolute = path.resolve(file);
        for (const root of this.roots) {
            const relative = path.relative(root.dir, absolute);
            if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) return `${root.prefix}/${relative.split(path.sep).join("/")}`;
        }
        return null;
    }

    /** 读一个资源文件的 .meta，登记主资源和全部子资源，返回主资源条目。 */
    readMeta(file) {
        const meta = readJson(file + ".meta");
        const url = this.fileToUrl(file);
        if (!meta || !meta.uuid || !url) return null;
        const main = { uuid: meta.uuid, url, file, importer: meta.importer, type: IMPORTER_CLASS[meta.importer], subs: [] };
        this.entries.set(main.uuid, main);
        const addSubs = (subMetas, parent) => {
            for (const [id, sub] of Object.entries(subMetas || {})) {
                const entry = {
                    uuid: sub.uuid || `${parent.uuid}@${id}`,
                    url: `${parent.url}/${sub.name || id}`,
                    file,
                    importer: sub.importer,
                    type: IMPORTER_CLASS[sub.importer],
                    name: sub.name || id,
                    subs: [],
                };
                this.entries.set(entry.uuid, entry);
                parent.subs.push(entry);
                addSubs(sub.subMetas, entry);
            }
        };
        addSubs(meta.subMetas, main);
        return main;
    }

    /** db:// 地址（可以带子资源名，如 db://assets/a.png/spriteFrame）、工程内路径或绝对路径 → 条目。 */
    byUrl(ref) {
        let url = String(ref).replace(/\\/g, "/");
        if (!url.startsWith("db://")) {
            const absolute = path.isAbsolute(ref) ? ref : path.join(this.projectDir, ref);
            url = this.fileToUrl(absolute);
            if (!url) return null;
        }
        url = url.replace(/\/+$/, "");
        // 从完整地址往上找到实际存在的文件，剩下的部分是子资源名
        const segments = url.split("/");
        for (let cut = segments.length; cut > 3; cut--) {
            const file = this.urlToFile(segments.slice(0, cut).join("/"));
            if (!file || !fs.existsSync(file + ".meta")) continue;
            let entry = this.readMeta(file);
            for (const name of segments.slice(cut)) {
                entry = entry && entry.subs.find((sub) => sub.name === name || sub.uuid.endsWith("@" + name));
            }
            return entry || null;
        }
        return null;
    }

    libraryMap(root) {
        let stamp = 0;
        try {
            stamp = fs.statSync(root.library).mtimeMs;
        } catch {
            return null;
        }
        const cached = this.libraryMaps.get(root.library);
        if (cached && cached.stamp === stamp) return cached.map;
        const map = readJson(root.library);
        this.libraryMaps.set(root.library, { stamp, map });
        return map;
    }

    /** UUID（含 uuid@子资源）→ 条目；资源不存在时返回 null。 */
    byUuid(uuid) {
        const cached = this.entries.get(uuid);
        if (cached) return cached;
        const base = uuid.split("@")[0];
        for (const root of this.roots) {
            const map = this.libraryMap(root);
            const hit = map && map[base];
            const file = hit && typeof hit.url === "string" ? this.urlToFile(hit.url) : null;
            if (!file) continue;
            const main = this.readMeta(file);
            // library 的索引可能落后于磁盘（Creator 没开时移动过文件），以 .meta 里的 UUID 为准
            if (main && main.uuid === base) return this.entries.get(uuid) || null;
        }
        if (!this.scanned) {
            this.scanAll();
            return this.entries.get(uuid) || null;
        }
        return null;
    }

    /** 整目录扫描全部 .meta。大工程要十几秒，所以只在 library 索引帮不上忙时做一次。 */
    scanAll() {
        this.scanned = true;
        const walk = (dir) => {
            let list;
            try {
                list = fs.readdirSync(dir, { withFileTypes: true });
            } catch {
                return;
            }
            for (const entry of list) {
                const file = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(file);
                else if (entry.name.endsWith(".meta")) this.readMeta(file.slice(0, -".meta".length));
            }
        };
        for (const root of this.roots) walk(root.dir);
    }

    /** db:// 地址、路径或 UUID → 条目。 */
    resolve(ref) {
        const text = String(ref);
        const looksLikeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(@[\w@]+)?$/i.test(text);
        return looksLikeUuid ? this.byUuid(text) : this.byUrl(text);
    }
}

module.exports = { AssetIndex, IMPORTER_CLASS };
