"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { computeCodeHash } = require("./paths");

// paths.js is also installed into existing Creator projects. Keep new dependencies
// of the headless process out of that bridge's installation manifest.
function runtimeHash(projectDir, env) {
    return createHash("sha256")
        .update(computeCodeHash(projectDir, env))
        .update(fs.readFileSync(require.resolve("../../../docs/prefab-diff.js")))
        .update(fs.readFileSync(require.resolve("../../../skills/cocos-asset-impact/scripts/impact.js")))
        .update(fs.readFileSync(require.resolve("../../../skills/cocos-asset-impact/scripts/trace.cjs")))
        .digest("hex").slice(0, 12);
}

module.exports = { runtimeHash };
