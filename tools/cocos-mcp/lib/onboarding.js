/* Local setup commands. These read files only, except for install-bridge --apply. */
"use strict";

const path = require("node:path");
const { version, engines } = require("../../../package.json");
const { TOOL_ROOT, DEFAULT_PROJECT_DIR, normalizeProjectDir, assertProjectDir } = require("./paths");
const { resolveEngineRoot } = require("../headless/engine");
const { inspectBridge, installBridge } = require("./onboarding-bridge");

const SUPPORTED = "3.8.8";
const help = `Cocos Creator MCP ${version}  |  Creator ${SUPPORTED}  |  Node.js ${engines.node}

Usage  node tools/cocos-mcp/cli.js <command> [--project <dir>] [--engine <engine-dir>]

Setup
  doctor                     Check project files, engine and bridge without starting services.
  config --client <name>     Print a project-specific stdio entry. Merge it into the client file.
                             cursor  .cursor/mcp.json
                             claude  .mcp.json (Claude Code)
                             codex   .codex/config.toml (trusted projects)
  install-bridge [--apply]   Preview the project extension. Add --apply to install.

Runtime
  mcp                        Serve MCP over stdio (default command).
  status                     Start or connect to this project's daemon and query Creator.
  call <tool> [json]         Run one tool, for example call cocos_status '{"live":false}'.
  stop [--force]             Stop this project's daemon. --force can interrupt active jobs.
  daemon [--idle-ms <ms>]    Run the daemon in the foreground.
  --help, -h                 Show this help.
  --version, -v              Print the package version.

Use --project to select a Creator project. Otherwise the current project takes precedence
over the one containing the CLI. For headless use, pass --engine or set COCOS_MCP_ENGINE_ROOT.
Use the bridge for live editor operations. Run doctor to check the local setup.`;

function creatorVersion(projectDir) {
    try {
        return assertProjectDir(projectDir);
    } catch {
        return null;
    }
}

function selectProject(requested) {
    if (requested) return normalizeProjectDir(requested);
    const cwd = normalizeProjectDir(process.cwd());
    if (creatorVersion(cwd)) return cwd;
    return creatorVersion(DEFAULT_PROJECT_DIR) ? normalizeProjectDir(DEFAULT_PROJECT_DIR) : cwd;
}

function projectInfo(projectDir) {
    const creator = creatorVersion(projectDir);
    const supported = creator === SUPPORTED;
    const result = { projectDir, creator, supported, supportedCreator: SUPPORTED };
    if (!creator) result.reason = `Use --project to select a Creator ${SUPPORTED} folder with creator.version in package.json.`;
    else if (!supported) result.reason = `Found Creator ${creator}. Use a Creator ${SUPPORTED} project.`;
    return result;
}

function engineInfo(projectDir) {
    try {
        const engine = resolveEngineRoot(projectDir);
        return { available: true, source: engine.source, root: path.resolve(engine.root) };
    } catch (error) {
        return { available: false, reason: error.message };
    }
}

function doctor(projectDir) {
    const project = projectInfo(projectDir);
    const engine = engineInfo(projectDir);
    const bridge = inspectBridge(projectDir);
    const result = {
        ok: project.supported && (engine.available || bridge.installed),
        version,
        node: { version: process.version, required: engines.node, path: process.execPath },
        ...project,
        engine,
        bridge: { ...bridge, live: "unchecked" },
    };
    if (project.reason) result.nextStep = project.reason;
    else if (bridge.installed) result.nextStep = "Enable Cocos Creator MCP Bridge in Extension Manager, then run status to check the live connection.";
    else if (engine.available) result.nextStep = "Run config --client cursor, claude or codex for headless use. Preview install-bridge for live editing.";
    else result.nextStep = "Pass --engine with the local Creator engine directory for headless use, or run install-bridge to preview editor setup.";
    return result;
}

function config(projectDir, client) {
    if (!["cursor", "claude", "codex"].includes(client)) throw new Error("Choose --client cursor, --client claude or --client codex.");
    const project = projectInfo(projectDir);
    if (project.reason) throw new Error(project.reason);
    const command = process.execPath;
    const args = [path.join(TOOL_ROOT, "cli.js"), "mcp", "--project", projectDir];
    const env = {};
    if (process.env.COCOS_MCP_ENGINE_ROOT) env.COCOS_MCP_ENGINE_ROOT = path.resolve(process.env.COCOS_MCP_ENGINE_ROOT);
    else if (process.env.COCOS_CREATOR_EXECUTABLE) env.COCOS_CREATOR_EXECUTABLE = path.resolve(process.env.COCOS_CREATOR_EXECUTABLE);
    if (client === "codex") {
        // JSON strings and arrays of strings use TOML-compatible escapes for paths.
        const lines = ["[mcp_servers.cocos]", `command = ${JSON.stringify(command)}`, `args = ${JSON.stringify(args)}`];
        if (Object.keys(env).length) {
            lines.push("", "[mcp_servers.cocos.env]");
            for (const [key, value] of Object.entries(env)) lines.push(`${key} = ${JSON.stringify(value)}`);
        }
        return lines.join("\n");
    }
    const entry = { command, args };
    if (client === "claude") entry.type = "stdio";
    if (Object.keys(env).length) entry.env = env;
    return JSON.stringify({ mcpServers: { cocos: entry } }, null, 2);
}

function install(projectDir, apply) {
    const project = projectInfo(projectDir);
    if (project.reason) return { ok: false, ...project, nextStep: project.reason };
    return installBridge(projectDir, apply);
}

module.exports = { help, version, selectProject, doctor, config, installBridge: install };
