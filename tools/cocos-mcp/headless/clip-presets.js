"use strict";

const PRESETS = Object.freeze({
    reveal: { category: "opacity", description: "Fade in a node with cc.UIOpacity." },
    conceal: { category: "opacity", description: "Fade out a node with cc.UIOpacity." },
});

function listPresets() {
    return Object.entries(PRESETS).map(([name, spec]) => ({
        name, ...spec, params: { at: "First frame (default 0)", duration: "Positive frame count (default quarter second)" },
    }));
}

function expandPreset(name, { node = "", at = 0, duration }, { sample }) {
    if (!Object.hasOwn(PRESETS, name)) throw new Error(`Unknown opacity preset: ${name}`);
    const length = duration ?? Math.max(1, Math.round(sample / 4));
    if (length <= 0) throw new Error("An opacity transition needs a positive duration.");
    const start = name === "reveal" ? 0 : 255;
    return { ops: [{
        op: "set_keys", node, component: "cc.UIOpacity", property: "opacity", kind: "real",
        keys: [{ frame: at, value: start }, { frame: at + length, value: 255 - start }],
    }] };
}

module.exports = { PRESETS, listPresets, expandPreset };
