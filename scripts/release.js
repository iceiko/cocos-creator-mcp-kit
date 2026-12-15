// ZIP tooling is only needed by maintainers. Use the platform's Python 3.
"use strict";

const { spawnSync } = require("node:child_process");
const path = require("node:path");

function run(args) {
    const candidates = process.platform === "win32"
        ? [["py", "-3"], ["python"], ["python3"]]
        : [["python3"], ["python"]];
    for (const [command, ...options] of candidates) {
        const result = spawnSync(command, [
            ...options, "-I", "-B", "-X", "utf8", path.join(__dirname, "release.py"), ...args,
        ], { stdio: "inherit" });
        if (result.error?.code === "ENOENT") continue;
        if (result.error) throw result.error;
        return result.status ?? 1;
    }
    console.error("Install Python 3 to build or check release archives.");
    return 1;
}

process.exitCode = run(process.argv.slice(2));
