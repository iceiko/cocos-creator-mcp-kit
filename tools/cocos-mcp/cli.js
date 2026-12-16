#!/usr/bin/env node
/* Cocos MCP CLI. Run with --help for setup and runtime commands. */
"use strict";

const path = require("node:path");
const { parseArgs } = require("node:util");
const { assertProjectDir } = require("./lib/paths");
const { help, version, selectProject, doctor, config, applyConfig, installBridge } = require("./lib/onboarding");

const options = {
    project: { type: "string" },
    local: { type: "boolean" },
    engine: { type: "string" },
    client: { type: "string" },
    apply: { type: "boolean" },
    force: { type: "boolean" },
    "idle-ms": { type: "string" },
    help: { type: "boolean", short: "h" },
    version: { type: "boolean", short: "v" },
};

async function main() {
    const { positionals: positional, values: flags } = parseArgs({ options, allowPositionals: true });
    const command = positional[0] || "mcp";
    if (flags.help || command === "help") return console.log(help);
    if (flags.version) return console.log(version);
    if (positional.length > (command === "call" ? 3 : 1)) throw new Error(`Unexpected arguments for ${command}. See --help.`);
    if (flags.local && command !== "doctor") throw new Error("Use --local only with doctor.");
    if (flags.apply && !["config", "connect", "install-bridge"].includes(command)) throw new Error("Use --apply only with config, connect or install-bridge.");
    for (const [name, value] of Object.entries(flags)) {
        if (flags.local && name !== "local" && name !== "project") throw new Error(`Use doctor --local with --project only. Omit --${name}.`);
        if (command === "connect" && !["project", "engine", "client", "apply"].includes(name)) throw new Error(`Omit --${name} for connect.`);
        if (typeof value === "string" && !value.trim()) throw new Error(`Provide a value for --${name}.`);
    }
    if (flags.engine) process.env.COCOS_MCP_ENGINE_ROOT = path.resolve(flags.engine);
    if (command === "connect") {
        const { connect } = require("./lib/connect");
        const report = connect(flags.project ?? process.cwd(), flags.client, Boolean(flags.apply));
        console.log(JSON.stringify(report, null, 2));
        process.exitCode = report.ok ? 0 : 1;
        return;
    }
    if (command === "config" && /(^|[\\/])_npx[\\/]/i.test(__dirname)) {
        throw new Error("This CLI runs from the npm cache. Replace config with connect, keeping --client, --project and --engine if set. Preview first, then add --apply to install a persistent copy. For an existing config merge only the returned cocos entry.");
    }
    if (command === "config" && flags.apply) {
        // Check the requested path before selectProject resolves links or chooses a default.
        const report = applyConfig(flags.project, flags.client);
        console.log(JSON.stringify(report, null, 2));
        process.exitCode = report.ok ? 0 : 1;
        return;
    }
    const projectDir = selectProject(flags.project);
    if (command === "doctor" || command === "install-bridge") {
        const report = command === "doctor" ? doctor(projectDir, { local: flags.local }) : installBridge(projectDir, Boolean(flags.apply));
        console.log(JSON.stringify(report, null, 2));
        process.exitCode = report.ok ? 0 : 1;
        return;
    }
    if (command === "config") return console.log(config(projectDir, flags.client));

    assertProjectDir(projectDir);
    const { runtimeHash } = require("./lib/runtime-hash");
    const codeHash = runtimeHash(projectDir);
    if (command === "mcp") {
        const { runMcpStdio } = require("./lib/mcp-stdio");
        await runMcpStdio({ projectDir, codeHash });
        return;
    }
    if (command === "daemon") {
        const { createDaemon } = require("./lib/daemon");
        const idleMs = flags["idle-ms"] ? Number(flags["idle-ms"]) : undefined;
        const daemon = createDaemon({ projectDir, codeHash, idleMs, onStop: () => setTimeout(() => process.exit(0), 300) });
        process.on("SIGINT", () => daemon.stop("SIGINT"));
        process.on("SIGTERM", () => daemon.stop("SIGTERM"));
        process.on("uncaughtException", (error) => {
            process.stderr.write(`[cocos-mcp daemon] uncaught: ${error && error.stack}\n`);
        });
        await daemon.start();
        return;
    }

    const { connectDaemon } = require("./lib/discovery");
    const { connectFront } = require("./lib/front-connection");
    if (command === "stop") {
        const connection = await connectDaemon(projectDir, { role: "front", client: "cli" });
        if (!connection) {
            console.log(JSON.stringify({ stopped: false, reason: "no daemon running" }));
            return;
        }
        const reply = await connection.peer.request("shutdown", { reason: "cli", force: flags.force === true }, 5000);
        connection.peer.close();
        console.log(JSON.stringify(reply));
        return;
    }
    if (command === "call" || command === "status") {
        const name = command === "status" ? "cocos_status" : positional[1];
        if (!name) throw new Error("Expected call <tool> [json]. See --help.");
        if (!require("./lib/surface").listedDefinitions().some((tool) => tool.name === name)) {
            console.log(JSON.stringify({ error: { code: "not_found", message: `unknown or disabled tool ${name}`, retryable: false } }));
            process.exitCode = 1;
            return;
        }
        const args = command === "status" ? {} : positional[2] ? JSON.parse(positional[2]) : {};
        const connection = await connectFront(projectDir, { role: "front", client: "cli" }, { codeHash, log: (m) => process.stderr.write(m + "\n") });
        const waitMs = Number.isInteger(args.waitMs) ? args.waitMs : 25000;
        const outcome = await connection.peer.request("tools/call", { name, arguments: args }, waitMs + 30000);
        connection.peer.close();
        console.log(JSON.stringify(outcome.ok ? outcome.result : { error: outcome.error }, null, 2));
        process.exitCode = outcome.ok ? 0 : 1;
        return;
    }
    throw new Error(`unknown command ${command}`);
}

main().catch((error) => {
    process.stderr.write(`[cocos-mcp] ${error.message || error}\n`);
    process.exit(1);
});
