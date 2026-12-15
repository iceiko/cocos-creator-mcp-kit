"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createDaemon } = require("../lib/daemon");
const { connectDaemon } = require("../lib/discovery");
const { AsyncJsonlWriter } = require("../lib/logs");
const { makeProject, until } = require("./support");

function records(dir, prefix) {
    return fs.readdirSync(dir).filter(name => name.startsWith(prefix + "-")).sort().flatMap(name =>
        fs.readFileSync(path.join(dir, name), "utf8").trim().split("\n").map(line => JSON.parse(line)));
}

test("a delayed first daemon log write allows hello and tools/call, then drains before exit", async t => {
    const projectDir = makeProject();
    const gate = Promise.withResolvers();
    const append = fs.promises.appendFile;
    const delayed = t.mock.method(fs.promises, "appendFile", async (...args) => {
        await gate.promise;
        return append(...args);
    });
    let exited = false;
    const daemon = createDaemon({ projectDir, codeHash: "test", startupGraceMs: 0, creatorProbe: async () => null, onStop: () => { exited = true; } });
    let front;
    try {
        await daemon.start();
        await until(() => delayed.mock.callCount() > 0);
        front = await connectDaemon(projectDir, { role: "front", client: "delayed-write" });
        assert.equal(front.hello.pid, process.pid);
        const status = await front.peer.request("tools/call", { name: "cocos_status", arguments: { live: false } });
        assert.equal(status.ok, true);
        assert.equal(records(daemon.paths.logDir, "calls")[0].tool, "cocos_status");
        const stopped = daemon.stop("test");
        assert.equal(exited, false);
        assert.equal(delayed.mock.callCount(), 1);
        gate.resolve();
        await stopped;
        assert.equal(exited, true);
        assert.deepEqual(records(daemon.paths.logDir, "daemon").map(row => row.message),
            ["daemon started", "front connected", "daemon stopping"]);
    } finally {
        gate.resolve();
        front?.peer.close();
        await daemon.stop("cleanup");
    }
});

test("a stalled diagnostic log keeps a bounded backlog and resumes after an append error", async t => {
    const writer = new AsyncJsonlWriter(makeProject(), "daemon");
    const gate = Promise.withResolvers();
    const written = [];
    t.mock.method(fs.promises, "appendFile", async (file, line) => {
        await gate.promise;
        const row = JSON.parse(line);
        if (row.sequence === 0) throw Error("test append failure");
        written.push(row.sequence);
    });
    for (let sequence = 0; sequence < 1000; sequence++) writer.write({ sequence });
    gate.resolve();
    await writer.flush();
    assert.ok(written.length <= 256);
    assert.equal(written.at(-1), 999);
    assert.deepEqual(written, [...written].sort((a, b) => a - b));
});
