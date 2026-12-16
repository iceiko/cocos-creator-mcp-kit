// Shared by the local CLI and the offline asset checker. Only render saved evidence.
(() => {
    "use strict";

    const maxAssets = 8;
    const maxRoutes = 6;
    const isScene = edge => /\.scene$/i.test(edge.path);
    const hasHits = trace => Boolean(trace?.ok && (trace.direct.length || trace.indirect.length));

    // A Prefab already on a route does not need a second checkbox.
    function routes(trace) {
        if (!hasHits(trace)) return [];
        const chains = [...trace.direct.map(edge => [edge]), ...trace.indirect.map(edge => edge.chain)];
        const parents = new Set(chains.filter(chain => chain.length > 1).map(chain => JSON.stringify(chain.slice(0, -1))));
        return chains.filter(chain => isScene(chain.at(-1)) || !parents.has(JSON.stringify(chain)));
    }

    function formatChecklist(report, { lang = "en" } = {}) {
        const chinese = /^zh\b/i.test(lang);
        const t = (en, zh) => chinese ? zh : en;
        const states = {
            selected: t("Selected", "选中"), added: t("Added", "新增"),
            modified: t("Modified", "修改"), deleted: t("Deleted", "删除"),
        };
        const flags = {
            "base-meta": t("Check the previous .meta", "检查旧版 .meta"), "head-meta": t("Check the current .meta", "检查当前版 .meta"),
            "base-file": t("Check the previous file", "检查旧版文件"), "head-file": t("Check the current file", "检查当前版文件"),
            "uuid-change": t("UUID changed", "UUID 已更改"), moved: t("UUID now belongs to a different path", "UUID 现归属其他路径"),
            ambiguous: t("Ambiguous UUID", "UUID 存在歧义"), partial: t("Incomplete scan", "扫描不完整"),
        };
        const versions = { stale: t("Stale UUID", "旧 UUID 残留"), after: t("Current", "当前版"), before: t("Previous", "旧版") };
        const ordered = [...report.items].sort((a, b) => Number(hasHits(b.stale)) - Number(hasHits(a.stale)));
        const items = ordered.slice(0, maxAssets);
        let partial = Boolean(report.truncated || report.total > ordered.length);
        let shortened = items.length < ordered.length;
        let firstScene;
        let firstHit;
        const blocks = [];
        const duplicate = new Set();
        const nodeKey = edge => JSON.stringify([edge.path, edge.node]);

        // Keep user-controlled text on one line and inside one Markdown code span.
        function code(value) {
            let text = String(value).replace(/[`<>\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
                ch => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
            if (text.length > 96) {
                text = text.slice(0, 32).replace(/[\ud800-\udbff]$/, "") + "…" + text.slice(-60).replace(/^[\udc00-\udfff]/, "");
                shortened = true;
            }
            return "`" + (text || "?") + "`";
        }

        function location(edge, brief = false) {
            const parts = [code(edge.path)];
            if (edge.node) parts.push((edge.relative ? t("relative ", "相对路径 ") : "") + code(edge.node));
            if (Number.isInteger(edge.index) && (!edge.node || duplicate.has(nodeKey(edge)))) parts.push(code(`[${edge.index}]`));
            const field = [edge.component, edge.field].filter(Boolean).join(".");
            if (field && !brief) parts.push(code(field));
            return parts.join(" · ");
        }

        function route(chain) {
            const steps = [...chain].reverse();
            if (steps.length > 3) {
                shortened = true;
                return [location(steps[0]), location(steps[1]), "…", location(steps.at(-1))].join(t(" via ", " 经由 "));
            }
            return steps.map(edge => location(edge)).join(t(" via ", " 经由 "));
        }

        for (const item of items) {
            const { state, before, stale } = item;
            const notes = new Set(item.flags);
            // A leftover .meta can still resolve a deleted image. Only the stale trace describes these uses.
            const after = state === "deleted" ? undefined : item.after;
            const missing = (state !== "deleted" && !after?.ok) || (["deleted", "modified"].includes(state) && !before?.ok);
            if (missing) notes.add("partial");
            for (const trace of [before, after, stale]) {
                if (trace && (!trace.ok || trace.truncated || trace.warnings?.some(w => !["dynamic", "overrides"].includes(w.code)))) {
                    notes.add("partial");
                }
            }
            if ([...notes].some(key => !["uuid-change", "moved"].includes(key))) partial = true;
            const lines = [`**${Object.hasOwn(states, state) ? states[state] : states.selected}** ${code(item.path)}`];
            if (hasHits(stale)) lines.push(t("**Check current references to a missing asset or UUID**", "**当前版仍引用旧 UUID，请检查资源是否失效**"));
            for (const key of notes) if (Object.hasOwn(flags, key)) lines.push(flags[key]);

            const rows = [];
            const current = new Map();
            for (const [version, result] of Object.entries({ stale, after, before })) {
                const indices = new Map();
                for (const chain of routes(result)) {
                    for (const edge of chain) {
                        const node = nodeKey(edge);
                        if (indices.has(node) && indices.get(node) !== edge.index) duplicate.add(node);
                        indices.set(node, edge.index);
                    }
                    const key = JSON.stringify(chain);
                    if (version === "before" && current.has(key)) {
                        const match = current.get(key);
                        if (match.label !== versions.stale) match.label = t("Both versions", "两版均引用");
                        continue;
                    }
                    const row = { label: versions[version], chain };
                    if (version !== "before") current.set(key, row);
                    rows.push(row);
                }
            }
            rows.sort((a, b) => Number(isScene(b.chain.at(-1))) - Number(isScene(a.chain.at(-1))));
            const details = [lines.join(" · ")];
            if (rows.length > maxRoutes) shortened = true;
            for (const { label, chain } of rows.slice(0, maxRoutes)) {
                const end = chain.at(-1);
                const hit = { label, end };
                firstHit ??= hit;
                if (isScene(end)) firstScene ??= hit;
                details.push(`- [ ] ${label} · ${route(chain)}`);
            }
            if (after?.ok && !hasHits(after)) details.push(t("\nNo saved references found for the current UUIDs.", "\n当前版 UUID 未查到已保存的引用。"));
            if (state === "deleted" && before?.ok && !hasHits(before)) details.push(t("\nNo saved references found in the previous version.", "\n旧版未查到已保存的引用。"));
            blocks.push(details.join("\n"));
        }

        const first = firstScene || firstHit;
        const title = first ? `${t("Retest", "回归检查")} ${location(first.end, true)} · ${first.label}` : t("Asset review", "资源复核");
        const header = [`### ${title}`];
        if (report.base) header.push(`${code(report.base.slice(0, 8))} → ${report.head ? code(report.head.slice(0, 8)) : t("Working tree", "工作区")}`);
        if (Number.isSafeInteger(report.total) && report.total > items.length) {
            header.push(t(`Showing ${items.length} of ${report.total} assets.`, `共 ${report.total} 个资源，展示 ${items.length} 个。`));
        }
        if (partial) header.push(t("**Partial scan. Verify missing files and unresolved references.**", "**扫描不完整。请复核缺失文件和未解析的引用。**"));
        if (shortened) header.push(t("**List shortened. Inspect individual assets for details.**", "**清单已精简。请逐项查询完整引用。**"));
        if (!items.length) header.push(t("No assets to review in this report.", "本次报告没有待复核的资源。"));
        const scope = t("Saved UUID references only. Check script loads, instance overrides and unsaved edits separately.",
            "仅扫描已保存的 UUID 引用。请另查脚本动态加载、实例覆盖和未保存的改动。");
        return [header.join("\n\n"), ...blocks, scope].join("\n\n");
    }

    if (typeof module === "object" && module.exports) module.exports = { formatChecklist };
    else globalThis.CocosChecklist = { formatChecklist };
})();
