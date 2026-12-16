// Install the actual archive in an isolated home, then reopen from Codex's config with the npm cache gone.
"use strict";

const assert = require("node:assert/strict");
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { setTimeout: delay } = require("node:timers/promises");
const { pathToFileURL } = require("node:url");
const { promisify } = require("node:util");

const run = promisify(execFile);
const root = path.resolve(__dirname, "..");
const version = require("../package.json").version;

async function firstRead(command, args, options) {
    const child = spawn(command, args, options);
    const closed = new Promise(resolve => child.once("close", resolve));
    child.stderr.pipe(process.stderr);
    const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const timer = setTimeout(() => child.kill(), 30000);
    let id = 0;
    function send(method, params, id) {
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    }
    async function request(method, params) {
        send(method, params, ++id);
        for (;;) {
            const line = await lines.next();
            assert(!line.done, `MCP closed during ${method}`);
            const reply = JSON.parse(line.value);
            if (reply.id !== id) continue;
            assert(!reply.error, reply.error?.message);
            return reply.result;
        }
    }
    async function call(name, params) {
        const reply = await request("tools/call", { name, arguments: params });
        assert(!reply.isError, reply.content[0].text);
        return JSON.parse(reply.content[0].text);
    }
    try {
        const server = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {},
            clientInfo: { name: "connect-package-test", version: "1" } });
        assert.equal(server.serverInfo.version, version);
        send("notifications/initialized", {});
        const status = await call("cocos_status", { live: false });
        assert.equal(await fs.realpath(status.daemon.projectDir), options.cwd);
        const info = await call("cocos_editor", { op: "project_info" });
        assert.equal(await fs.realpath(info.projectDir), options.cwd);
        assert.equal(info.name, "CloudRail");
        assert.equal(info.creatorVersion, "3.8.8");
        assert.equal(info.designResolution.width, 1200);
        assert.equal(info.designResolution.height, 800);
    } finally {
        child.stdin.end();
        await closed;
        clearTimeout(timer);
        await run(command, [args[0], "stop", "--project", options.cwd], { ...options, timeout: 15000 });
        const daemon = path.join(options.cwd, "temp/cocos-mcp/daemon.json");
        for (let i = 0; i < 100 && await fs.stat(daemon).catch(() => null); ++i) await delay(50);
        assert.equal(await fs.stat(daemon).catch(() => null), null, "MCP daemon did not exit");
    }
}

async function check(dir) {
    const home = path.join(dir, "home");
    const cache = path.join(dir, "npm-cache");
    const project = path.join(dir, "Cloud Rail");
    await fs.mkdir(home);
    await fs.cp(path.join(root, "examples/cloud-rail"), project, { recursive: true });
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|LANG|LC_ALL)$/i.test(key)));
    Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: dir, TMP: dir, TMPDIR: dir,
        npm_config_cache: cache, npm_config_offline: "true", npm_config_update_notifier: "false",
        npm_config_userconfig: path.join(home, "user.npmrc"), npm_config_globalconfig: path.join(home, "global.npmrc") });
    const options = { cwd: project, env, windowsHide: true };
    const archive = path.resolve(process.argv[2] || path.join(root, "build/connect/kit.tgz"));
    // A plain local path can be interpreted as a command by npx on Windows.
    const args = ["--yes", "--ignore-scripts", pathToFileURL(archive).href];
    // Windows npx.cmd needs a shell. Run the same npm-supplied entry point directly.
    const npmBin = process.env.npm_execpath ? path.dirname(process.env.npm_execpath)
        : path.join(path.dirname(process.execPath), "node_modules/npm/bin");
    const npx = process.platform === "win32" ? [process.execPath, path.join(npmBin, "npx-cli.js")] : ["npx"];
    async function invoke(...command) {
        const result = await run(npx[0], [...npx.slice(1), ...args, ...command], { ...options, timeout: 60000 });
        return JSON.parse(result.stdout);
    }
    const config = await invoke("connect", "--client", "codex", "--apply");
    assert(config.ok && config.changed && config.state === "created" && config.client === "codex");
    assert.equal(config.version, version);
    assert.equal(await fs.realpath(config.projectDir), project);
    assert.equal(path.dirname(await fs.realpath(config.runtime)), path.join(home, ".cocos-creator-mcp-kit"));
    const bridge = ["install-bridge", "--project", "."];
    const preview = await invoke(...bridge);
    assert.equal(preview.state, "preview");
    assert.equal(preview.path, path.join(project, "extensions/cocos-client-mcp-bridge"));
    await assert.rejects(fs.stat(preview.path), { code: "ENOENT" });
    const installed = await invoke(...bridge, "--apply");
    assert.ok(installed.installed && installed.changed);
    assert.equal((await invoke(...bridge, "--apply")).changed, false);
    const check = await invoke("doctor");
    assert.equal(check.bridge.state, "installed");
    assert.equal(check.bridge.live, "unchecked");
    console.log(`npx ${version} · bridge preview, install and repeat · ${installed.files.length} files`);
    await fs.rename(cache, `${cache}-offline`);
    const toml = await fs.readFile(path.join(project, ".codex/config.toml"), "utf8");
    assert.match(toml, /^\[mcp_servers\.cocos\]$/m);
    const command = JSON.parse(/^command = (.+)$/m.exec(toml)[1]);
    const launch = JSON.parse(/^args = (.+)$/m.exec(toml)[1]);
    assert.equal(await fs.realpath(command), await fs.realpath(process.execPath));
    assert.deepEqual(launch, [path.join(config.runtime, "tools/cocos-mcp/cli.js"), "mcp", "--project", project]);
    await firstRead(command, launch, options);
    console.log(`npx ${version} · Codex config · cold MCP read after cache removal · CloudRail 3.8.8 (1200 × 800)`);
}

async function main() {
    const temp = await fs.realpath(os.tmpdir());
    const dir = await fs.mkdtemp(path.join(temp, "kit-npx-"));
    try {
        await check(dir);
    } finally {
        assert.equal(await fs.realpath(dir), dir);
        assert.equal(path.dirname(dir), temp);
        await fs.rm(dir, { recursive: true, maxRetries: 3 });
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
