"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { computeCodeHash } = require("./paths");

// paths.js is also installed into existing Creator projects. Keep new dependencies
// of the headless process out of that bridge's installation manifest.
function runtimeHash(projectDir, env) {
    const hash = createHash("sha256")
        .update(computeCodeHash(projectDir, env))
        .update(fs.readFileSync(require.resolve("../../../docs/prefab-diff.js")));
    for (const file of ["impact.js", "trace.cjs", "changes.cjs", "checklist.js", "git-snapshot.cjs"]) {
        hash.update(fs.readFileSync(require.resolve(`../../../skills/cocos-asset-impact/scripts/${file}`)));
    }
    return hash.digest("hex").slice(0, 12);
}

module.exports = { runtimeHash };
