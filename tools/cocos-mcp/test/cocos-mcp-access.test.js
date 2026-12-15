"use strict";

const assert = require("node:assert/strict");
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const test = require("node:test");
const { promisify } = require("node:util");
const { connectDaemon } = require("../lib/discovery");
const { computeCodeHash } = require("../lib/paths");
const { allowedToolNames, clientScope } = require("../lib/surface");
const { makeProject, startDaemon, TOOL_ROOT, until } = require("./support");

const cli = path.join(TOOL_ROOT, "cli.js");
const execute = promisify(execFile);
const core = { COCOS_MCP_GROUPS: "core" };
const trusted = { COCOS_MCP_GROUPS: "knowledge", COCOS_MCP_ALLOW_EXEC: "1" };
const note = { op: "note_write", params: { name: "guide", title: "First project", content: "project-only-example" } };
const noteURI = "cocos://knowledge/notes/guide.md";

function childEnv(policy) {
    const env = { ...process.env };
    for (const key of ["COCOS_MCP_GROUPS", "COCOS_MCP_EXCLUDE_GROUPS", "COCOS_MCP_ALLOW_EXEC"]) delete env[key];
    return { ...env, ...policy };
}

async function cliCall(project, policy, name, args, expectedExit = 0) {
    const argv = [cli, "call", name, JSON.stringify(args), "--project", project];
    const reply = await execute(process.execPath, argv, { env: childEnv(policy), timeout: 15000 }).catch((error) => error);
    assert.equal(reply.code || 0, expectedExit, reply.stderr);
    return JSON.parse(reply.stdout);
}

function stdioClient(t, project, policy) {
    const child = spawn(process.execPath, [cli, "mcp", "--project", project], {
        stdio: ["pipe", "pipe", "inherit"], env: childEnv(policy), windowsHide: true,
    });
    t.after(() => child.stdin.end());
    const replies = new Map();
    const lines = readline.createInterface({ input: child.stdout });
    lines.on("line", (line) => {
        const reply = JSON.parse(line);
        replies.set(reply.id, reply);
    });
    let next = 0;
    const rpc = async (method, params = {}) => {
        const id = ++next;
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        await until(() => replies.has(id), 10000);
        return replies.get(id);
    };
    const call = async (name, args = {}) => {
        const reply = await rpc("tools/call", { name, arguments: args });
        return JSON.parse(reply.result.content[0].text);
    };
    return { rpc, call };
}

async function fixture(t, project, policy) {
    const server = await startDaemon(project, {
        codeHash: computeCodeHash(project),
        headless: { hostFile: path.join(__dirname, "fake-headless-host.js") },
    }, policy);
    t.after(() => {
        server.front.peer.close();
        server.daemon.stop("test");
    });
    return server;
}

test("direct code execution requires the exact opt-in and legacy peers use a restricted fallback", () => {
    for (const value of [undefined, "0", "true", "yes", "1 "]) {
        assert.ok(!allowedToolNames({ COCOS_MCP_ALLOW_EXEC: value }).includes("cocos_exec"));
    }
    assert.ok(allowedToolNames(trusted).includes("cocos_exec"));
    assert.deepEqual(allowedToolNames({ COCOS_MCP_EXCLUDE_GROUPS: "all" }), allowedToolNames(core));
    assert.deepEqual([...clientScope().allowed], allowedToolNames(core));
    assert.deepEqual([...clientScope([]).allowed], []);
});

test("CLI, stdio and daemon keep different access settings on one live daemon", async (t) => {
    const project = makeProject();
    const server = await fixture(t, project, trusted);
    const basic = await connectDaemon(project, { role: "front", client: "basic", allowedTools: allowedToolNames(core) });
    t.after(() => basic.peer.close());
    const basicCall = (name, args) => basic.peer.request("tools/call", { name, arguments: args });
    const full = stdioClient(t, project, trusted);
    const limited = stdioClient(t, project, core);
    for (const [client, peer, policy] of [[full, server.front.peer, trusted], [limited, basic.peer, core]]) {
        await client.rpc("initialize", { protocolVersion: "2025-06-18" });
        const tools = (await client.rpc("tools/list")).result.tools;
        assert.deepEqual(tools.map(({ name }) => name), allowedToolNames(policy));
        assert.deepEqual((await peer.request("tools/list", {})).tools, tools);
        const status = await client.call("cocos_status", { live: false });
        assert.equal(status.daemon.pid, server.front.hello.pid);
        assert.equal(status.execEnabled, policy === trusted);
        assert.deepEqual(status.toolGroups, policy === trusted ? ["core", "knowledge"] : ["core"]);
        const fromCli = await cliCall(project, policy, "cocos_status", { live: false });
        assert.equal(fromCli.daemon.pid, server.front.hello.pid);
        assert.equal(fromCli.execEnabled, status.execEnabled);
        assert.deepEqual(fromCli.toolGroups, status.toolGroups);
    }

    const args = { target: "headless", code: "return 7" };
    const exec = await full.call("cocos_exec", args);
    assert.equal(exec.value.echoed, args.code);
    assert.equal((await cliCall(project, trusted, "cocos_exec", args)).value.echoed, args.code);
    for (const [name, params] of [["cocos_exec", args], ["cocos_knowledge", note]]) {
        assert.equal((await limited.call(name, params)).error.code, "not_found");
        assert.equal((await basicCall(name, params)).error.code, "not_found");
        assert.equal((await cliCall(project, core, name, params, 1)).error.code, "not_found");
    }
    assert.equal((await limited.call("cocos_job", { jobId: exec.jobId })).error.code, "not_found");
    assert.equal((await basicCall("cocos_job", { action: "cancel", jobId: exec.jobId })).error.code, "not_found");
    assert.ok(!(await limited.call("cocos_job")).jobs.some(({ tool }) => tool === "cocos_exec"));
    const logs = await limited.call("cocos_logs", { source: "calls" });
    assert.ok(!logs.entries.some(({ record }) => record.tool === "cocos_exec"));

    assert.equal((await full.call("cocos_knowledge", note)).replaced, false);
    const resources = (await full.rpc("resources/list")).result;
    assert.ok(resources.resources.some(({ uri }) => uri === noteURI));
    assert.deepEqual(await server.front.peer.request("resources/list", {}), resources);
    assert.deepEqual((await limited.rpc("resources/list")).result.resources, []);
    assert.deepEqual((await basic.peer.request("resources/list", {})).resources, []);
    for (const uri of [noteURI, "cocos://guide/cocos_knowledge"]) {
        const read = (await full.rpc("resources/read", { uri })).result;
        assert.deepEqual(await server.front.peer.request("resources/read", { uri }), read);
        assert.equal((await limited.rpc("resources/read", { uri })).error.code, -32002);
        await assert.rejects(basic.peer.request("resources/read", { uri }), { code: "not_found" });
    }
});

test("two projects sharing one installation keep private notes and knowledge resources separate", async (t) => {
    const a = makeProject();
    const b = makeProject();
    const first = await fixture(t, a, trusted);
    const second = await fixture(t, b, trusted);
    const userA = stdioClient(t, a, trusted);
    const userB = stdioClient(t, b, trusted);
    await userA.rpc("initialize");
    await userB.rpc("initialize");
    assert.equal((await first.call("cocos_knowledge", note)).result.replaced, false);
    assert.match((await userA.rpc("resources/read", { uri: noteURI })).result.contents[0].text, /project-only-example/);
    assert.equal((await userB.rpc("resources/read", { uri: noteURI })).error.code, -32002);
    assert.ok(!(await userB.rpc("resources/list")).result.resources.some(({ uri }) => uri === noteURI));
    const topics = await userB.call("cocos_knowledge", { op: "topics" });
    assert.ok(!topics.docs.some(({ topic }) => topic === "notes/guide.md"));
    assert.equal((await userB.call("cocos_knowledge", { op: "read", params: { topic: "notes/guide.md" } })).error.code, "not_found");
    const search = await userB.call("cocos_knowledge", { op: "search", params: { query: "project-only-example" } });
    assert.deepEqual(search.hits, []);
    assert.equal((await second.call("cocos_knowledge", { op: "note_delete", params: { name: "guide" } })).error.code, "not_found");
    assert.equal((await userB.call("cocos_knowledge", { ...note, params: { ...note.params, content: "Second project" } })).replaced, false);
    assert.match((await userB.rpc("resources/read", { uri: noteURI })).result.contents[0].text, /Second project/);
    assert.match(fs.readFileSync(path.join(a, ".cocos-mcp", "notes", "guide.md"), "utf8"), /project-only-example/);
});

test("project notes reject redirected directories and ignore older shared notes", async (t) => {
    const project = makeProject();
    const other = makeProject();
    fs.mkdirSync(path.join(other, "notes"));
    fs.writeFileSync(path.join(other, "notes", "guide.md"), "private");
    fs.symlinkSync(other, path.join(project, ".cocos-mcp"), process.platform === "win32" ? "junction" : "dir");
    const { readResource } = require("../lib/surface");
    assert.throws(() => readResource(noteURI, { groups: ["knowledge"], projectDir: project, knowledgeDir: other }), /no knowledge file/);
    const server = await fixture(t, project, trusted);
    assert.equal((await server.call("cocos_knowledge", note)).error.code, "conflict");
    assert.equal(fs.readFileSync(path.join(other, "notes", "guide.md"), "utf8"), "private");
});
