"use strict";

const { readSnapshot, changedAssets } = require("./git-snapshot.cjs");
const { imagePath } = require("./impact.js");
const maxImages = 50;

function inspect(snapshot, path, options, flags, side) {
    const image = snapshot.files.has(path);
    const meta = snapshot.files.has(`${path}.meta`);
    if (!image && !meta) return;
    if (!image) flags.add(`${side}-file`);
    if (!meta) {
        flags.add(`${side}-meta`);
        return;
    }
    const trace = snapshot.index.trace(path, options);
    if (!trace.ok) flags.add(trace.error.startsWith("Ambiguous") ? "ambiguous" : `${side}-meta`);
    return trace;
}

function identifiers(asset) {
    return [asset, ...asset.subAssets].map(({ uuid, type }) => ({ uuid, type }));
}

function compare(path, base, head, options) {
    const flags = new Set();
    const before = inspect(base, path, options, flags, "base");
    const after = inspect(head, path, options, flags, "head");
    let state = "modified";
    if (!base.files.has(path) && !base.files.has(`${path}.meta`)) state = "added";
    else if (!head.files.has(path)) state = "deleted";
    else if (!base.files.has(path)) state = "added";

    let stale;
    if (before?.ok) {
        const oldIds = identifiers(before.target);
        if (after?.ok) {
            const newIds = new Set(identifiers(after.target).map(item => item.uuid));
            if (newIds.size !== oldIds.length || oldIds.some(item => !newIds.has(item.uuid))) flags.add("uuid-change");
        }
        const missing = [];
        for (const item of oldIds) {
            const owner = head.index.ownerOf(item.uuid);
            if (owner === null) flags.add("ambiguous");
            else if (!owner || !head.files.has(owner)) missing.push(item);
            else if (owner !== path) flags.add("moved");
        }
        // These links can only be confirmed against the new tree. A hit in the old
        // tree alone is historical evidence, even if the file names are unchanged.
        if (missing.length) {
            const residual = head.index.tracePrevious(before.target, missing, options);
            if (residual.direct.length || residual.truncated) stale = residual;
        }
    }
    if (!before && !after) flags.add("partial");
    return { path, state, before, after, stale, flags: [...flags] };
}

async function changedImages(project, { base: ref, head: to, asset }, options, job, readProject) {
    const base = await readSnapshot(project, ref, job);
    const head = to === undefined ? await readProject(project, { inventory: true }, job) : await readSnapshot(project, to, job);
    const changes = await changedAssets(project, base.ref, head.ref, job);
    const images = new Set(changes.map(path => path.replace(/\.meta$/i, "")).filter(path => imagePath.test(path)));
    if (asset !== undefined) {
        const path = asset.replace(/^(?:db:\/\/|\.\/)/, "").replace(/\\/g, "/").replace(/\.meta$/i, "");
        if (!images.has(path)) throw Error("Choose a changed image by its full assets/ path.");
        images.clear();
        images.add(path);
    }
    job?.setPhase("comparing-references");
    const items = [];
    for (const path of images) {
        if (items.length === maxImages) break;
        job?.throwIfCancelled();
        items.push(compare(path, base, head, options));
    }
    return { base: base.ref, head: head.ref, items, total: images.size, truncated: images.size > items.length };
}

module.exports = { changedImages };
