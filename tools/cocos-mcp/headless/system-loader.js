/* 最小的 System.register 加载器：按 Creator 脚本编译产物的 import-map.json 解析并执行模块。
 * 语义照 SystemJS：先声明再链接，依赖的导出变化时回调 setter（活绑定），后序执行，容忍循环依赖，
 * execute 返回 Promise 时等待。只实现编译产物用到的部分（匿名 register、imports/scopes、动态 import）。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

class SystemLoader {
    /**
     * @param {object} options
     * @param {string} options.baseDir import-map.json 所在目录，映射里的相对路径以它为基准。
     * @param {{imports?: object, scopes?: object}} options.importMap
     * @param {(id: string) => boolean} options.isExternal 判断某个标识是否由外部提供（引擎模块）。
     * @param {(id: string) => Promise<object>} options.importExternal 取外部模块的命名空间。
     */
    constructor({ baseDir, importMap, isExternal, importExternal }) {
        this.baseDir = baseDir;
        this.imports = importMap.imports || {};
        this.scopes = importMap.scopes || {};
        this.isExternal = isExternal;
        this.importExternal = importExternal;
        /** @type {Map<string, object>} */
        this.records = new Map();
    }

    /** 标识 → 记录键：外部模块是 "external:<id>"，编译产物是 import map 里的相对路径（"./chunks/…"）。 */
    resolve(specifier, parentKey) {
        if (this.isExternal(specifier)) return `external:${specifier}`;
        let target = specifier;
        const scope = parentKey ? this.scopes[parentKey] : undefined;
        if (scope && hasOwn(scope, specifier)) target = scope[specifier];
        else if (hasOwn(this.imports, specifier)) target = this.imports[specifier];
        for (let hop = 0; hop < 8; hop++) {
            if (this.isExternal(target)) return `external:${target}`;
            if (target.startsWith("./") || target.startsWith("../")) {
                // 映射目标相对 import map；未经映射的相对标识相对父模块
                const from = target === specifier && parentKey ? path.posix.dirname(parentKey) : ".";
                return "./" + path.posix.normalize(path.posix.join(from, target));
            }
            if (hasOwn(this.imports, target) && this.imports[target] !== target) {
                target = this.imports[target];
                continue;
            }
            break;
        }
        throw new Error(`cannot resolve module "${specifier}"${parentKey ? ` imported from ${parentKey}` : ""}`);
    }

    record(key) {
        let record = this.records.get(key);
        if (!record) {
            record = { key, ns: Object.create(null), importerSetters: [], deps: [], setters: [], execute: null, executed: false, error: undefined };
            this.records.set(key, record);
            record.instantiated = this.instantiate(record);
            // 失败由 import() 的调用方处理，这里不留未处理的拒绝
            record.instantiated.catch(() => {});
        }
        return record;
    }

    async instantiate(record) {
        if (record.key.startsWith("external:")) {
            const namespace = await this.importExternal(record.key.slice("external:".length));
            Object.assign(record.ns, namespace);
            record.executed = true;
            record.depKeys = [];
            return;
        }
        const file = path.join(this.baseDir, record.key);
        const source = fs.readFileSync(file, "utf8");
        let registration = null;
        const system = {
            register(deps, declare) {
                registration = typeof deps === "string" ? null : [deps, declare];
            },
        };
        const url = pathToFileURL(file).href;
        // 编译产物是脚本形式的 System.register 调用，用 Function 执行并把 System 作为参数传进去
        new Function("System", `${source}\n//# sourceURL=${url}`)(system);
        if (!registration) throw new Error(`${record.key} did not call System.register`);
        const [deps, declare] = registration;
        const exportFn = (name, value) => {
            let changed = false;
            if (typeof name === "string") {
                if (!(name in record.ns) || record.ns[name] !== value) {
                    record.ns[name] = value;
                    changed = true;
                }
            } else {
                for (const key of Object.keys(name)) {
                    if (!(key in record.ns) || record.ns[key] !== name[key]) {
                        record.ns[key] = name[key];
                        changed = true;
                    }
                }
                if (name && name.__esModule) record.ns.__esModule = name.__esModule;
            }
            if (changed) for (const setter of record.importerSetters) setter(record.ns);
            return value;
        };
        const context = { import: (specifier) => this.import(specifier, record.key), meta: { url } };
        const declared = declare(exportFn, context) || {};
        record.setters = declared.setters || [];
        record.execute = declared.execute || null;
        record.depKeys = deps.map((dep) => this.resolve(dep, record.key));
    }

    /** 链接：等依赖完成声明并接好 setter（不等依赖自己的链接，循环依赖因此不会互相等待）。 */
    link(record) {
        if (!record.linked) {
            record.linked = record.instantiated.then(async () => {
                record.deps = record.depKeys.map((key) => this.record(key));
                for (let index = 0; index < record.deps.length; index++) {
                    const dep = record.deps[index];
                    await dep.instantiated;
                    const setter = record.setters[index];
                    if (setter) {
                        dep.importerSetters.push(setter);
                        setter(dep.ns);
                    }
                }
            });
            record.linked.catch(() => {});
        }
        return record.linked;
    }

    async linkAll(record, seen) {
        if (record.deepLinked || seen.has(record)) return;
        seen.add(record);
        await this.link(record);
        for (const dep of record.deps) await this.linkAll(dep, seen);
    }

    async run(record, seen) {
        if (seen.has(record)) return; // 循环依赖：正在这条调用链上执行
        seen.add(record);
        if (record.executed) {
            if (record.error) throw record.error;
            return;
        }
        if (record.running) {
            await record.running; // 另一个 import() 正在执行它
            return;
        }
        record.running = (async () => {
            try {
                for (const dep of record.deps) await this.run(dep, seen);
                if (record.execute) await record.execute.call(undefined);
            } catch (error) {
                record.error = error;
                throw error;
            } finally {
                record.executed = true;
                record.execute = null;
            }
        })();
        await record.running;
    }

    /** 导入一个模块并返回它的命名空间对象。 */
    async import(specifier, parentKey) {
        const record = this.record(this.resolve(specifier, parentKey));
        try {
            const visited = new Set();
            await this.linkAll(record, visited);
            // 整个依赖闭包都已链接，后面的 import() 不用再走一遍
            for (const linked of visited) linked.deepLinked = true;
        } catch (error) {
            if (!record.error) record.error = error;
            record.executed = true;
            throw error;
        }
        await this.run(record, new Set());
        return record.ns;
    }

    /** 加载或执行失败的模块。 */
    failures() {
        const failed = [];
        for (const record of this.records.values()) {
            if (record.error) failed.push({ key: record.key, message: String((record.error && record.error.message) || record.error).split(/\r?\n/)[0] });
        }
        return failed;
    }
}

module.exports = { SystemLoader };
