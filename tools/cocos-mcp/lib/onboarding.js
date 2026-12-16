/* Local setup commands. Config and bridge installation write only with --apply. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { version, engines } = require("../../../package.json");
const { TOOL_ROOT, DEFAULT_PROJECT_DIR, normalizeProjectDir, readProjectPackage, readProjectSettings } = require("./paths");

const SUPPORTED = "3.8.8";
const CONFIG_FILES = new Map([
    ["cursor", ".cursor/mcp.json"],
    ["claude", ".mcp.json"],
    ["codex", ".codex/config.toml"],
]);
const help = `Cocos Creator MCP ${version}  |  Creator ${SUPPORTED}  |  Node.js ${engines.node}

Usage  node tools/cocos-mcp/cli.js <command> [--project <dir>] [--engine <engine-dir>]

Setup
  connect --client <name>    Preview a persistent install for the current project or --project.
    --apply                  Install under ~/.cocos-creator-mcp-kit/ and create a missing
                             project config for codex, claude or cursor. Keep existing files.
  doctor                     Check project files, engine and bridge without starting services.
  doctor --local             Read only the project name, Creator version and design resolution.
                             Accepts --project <dir>. Exit 0 for Creator ${SUPPORTED}, 1 otherwise.
  config --client <name>     Print a stdio entry from a permanent ZIP or checkout.
                             With npx, use connect for previews and installs.
    --project <dir> --apply  Create the selected client file only when absent.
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

function selectProject(requested) {
    if (requested) return normalizeProjectDir(requested);
    const cwd = normalizeProjectDir(process.cwd());
    if (readProjectPackage(cwd).creator?.version) return cwd;
    return readProjectPackage(DEFAULT_PROJECT_DIR).creator?.version ? normalizeProjectDir(DEFAULT_PROJECT_DIR) : cwd;
}

function projectInfo(projectDir, pkg = readProjectPackage(projectDir)) {
    const creator = pkg.creator?.version || null;
    const supported = creator === SUPPORTED;
    const result = { projectDir, creator, supported, supportedCreator: SUPPORTED };
    if (!creator) result.reason = `Use --project to select a Creator ${SUPPORTED} folder with creator.version in package.json.`;
    else if (!supported) result.reason = `Found Creator ${creator}. Use a Creator ${SUPPORTED} project.`;
    return result;
}

function engineInfo(projectDir) {
    const { resolveEngineRoot } = require("../headless/engine");
    try {
        const engine = resolveEngineRoot(projectDir);
        return { available: true, source: engine.source, root: path.resolve(engine.root) };
    } catch (error) {
        return { available: false, reason: error.message };
    }
}

function doctor(projectDir, { local = false } = {}) {
    const pkg = readProjectPackage(projectDir);
    const project = projectInfo(projectDir, pkg);
    if (local) {
        const { designResolution } = readProjectSettings(projectDir);
        const result = { ok: project.supported, version, ...project, name: pkg.name ?? null, designResolution };
        if (project.reason) result.nextStep = project.reason;
        return result;
    }
    const { inspectBridge } = require("./onboarding-bridge");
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
    else if (engine.available) result.nextStep = "Preview connect --client codex (or claude or cursor) with the same --project and --engine options. Add --apply to install. Preview install-bridge for live editing.";
    else result.nextStep = "Run doctor --local to check project files or use cocos_scene asset_impact to trace saved references with Node.js alone. Pass --engine for headless use or run install-bridge to preview editor setup.";
    return result;
}

function config(projectDir, client, cli = path.join(TOOL_ROOT, "cli.js")) {
    if (!CONFIG_FILES.has(client)) throw new Error("Choose --client cursor, --client claude or --client codex.");
    const project = projectInfo(projectDir);
    if (project.reason) throw new Error(project.reason);
    const command = process.execPath;
    const args = [cli, "mcp", "--project", projectDir];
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

function regularDirectory(dir) {
    for (let current = dir; ; current = path.dirname(current)) {
        if (!fs.lstatSync(current).isDirectory()) return false;
        if (path.dirname(current) === current) break;
    }
    return path.relative(dir, fs.realpathSync.native(dir)) === "";
}

function applyConfig(requested, client, { preview = false, cli } = {}) {
    if (!requested) throw new Error("config --apply requires an explicit --project <dir>.");
    const relative = CONFIG_FILES.get(client);
    if (!relative) throw new Error("Choose --client cursor, --client claude or --client codex.");
    const projectDir = path.resolve(requested);
    const file = path.join(projectDir, relative);
    const parent = path.dirname(file);
    const report = { ok: false, client, projectDir, path: file, changed: false };
    const conflict = reason => ({
        ...report, state: "conflict",
        nextStep: cli ? `${reason} Check the destination and rerun connect.`
            : `${reason} Check the destination, then rerun config --client ${client} with the same options except --apply and merge the cocos entry manually.`,
    });
    try {
        if (!regularDirectory(projectDir)) return conflict("Choose a regular project directory without links.");
        const pkg = fs.lstatSync(path.join(projectDir, "package.json"), { throwIfNoEntry: false });
        if (!pkg?.isFile() || pkg.nlink !== 1) return conflict("Choose a Creator project with a regular package.json.");
        const content = Buffer.from(config(projectDir, client, cli) + "\n");
        if (parent !== projectDir && !fs.lstatSync(parent, { throwIfNoEntry: false })) {
            if (preview) return { ...report, ok: true, state: "preview" };
            try {
                fs.mkdirSync(parent, { mode: 0o700 });
            } catch (error) {
                if (error.code !== "EEXIST") throw error;
            }
        }
        if (!regularDirectory(parent)) return conflict("The client configuration folder must be a regular directory.");
        const ready = { ...report, ok: true, nextStep: "Reopen the project in your client, approve the cocos entry and call cocos_status." };
        let existing = fs.lstatSync(file, { throwIfNoEntry: false });
        if (!existing) {
            if (preview) return { ...report, ok: true, state: "preview" };
            try {
                // Exclusive creation also protects a file created between inspection and open.
                fs.writeFileSync(file, content, { flag: "wx", mode: 0o600 });
                return { ...ready, state: "created", changed: true };
            } catch (error) {
                if (error.code !== "EEXIST") throw error;
                existing = fs.lstatSync(file);
            }
        }
        if (!existing.isFile() || existing.nlink !== 1) return conflict("The destination must be a regular, unlinked file.");
        if (existing.size === content.length && fs.readFileSync(file).equals(content)) return { ...ready, state: "unchanged" };
        const result = conflict("The existing client configuration differs.");
        if (cli) result.entry = content.toString().trimEnd();
        return result;
    } catch (error) {
        return { ...report, state: "error", nextStep: error.message };
    }
}

function install(projectDir, apply) {
    const project = projectInfo(projectDir);
    if (project.reason) return { ok: false, ...project, nextStep: project.reason };
    const { installBridge } = require("./onboarding-bridge");
    return installBridge(projectDir, apply);
}

module.exports = { help, version, selectProject, doctor, config, applyConfig, regularDirectory, installBridge: install };
