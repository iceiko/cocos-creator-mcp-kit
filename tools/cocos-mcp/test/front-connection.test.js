"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const discovery = require("../lib/discovery");
const { connectFront } = require("../lib/front-connection");
const { CocosMcpError, ERROR_CODES } = require("../lib/errors");

const hello = { role: "front", client: "cli", allowedTools: ["cocos_status"] };
const slow = new CocosMcpError(ERROR_CODES.TIMEOUT, "hello timed out after 3000ms");

test("front retries one slow hello with the original project, scope and remaining budget", async t => {
    let now = 1000;
    t.mock.method(Date, "now", () => now);
    const server = { hello: { pid: 17 } };
    const attempt = t.mock.method(discovery, "connectOrSpawn", async () => server);
    attempt.mock.mockImplementationOnce(async () => {
        now += 3700;
        throw slow;
    });
    const settings = { codeHash: "fixture", spawnTimeoutMs: 12000 };
    const result = await connectFront("project", hello, settings);
    assert.equal(result, server);
    assert.equal(attempt.mock.callCount(), 2);
    assert.deepEqual(attempt.mock.calls[1].arguments, ["project", hello, { codeHash: "fixture", spawnTimeoutMs: 8300 }]);
    assert.equal(settings.spawnTimeoutMs, 12000);
});

test("front stops on the second timeout, a short remaining budget or another connection error", async t => {
    const attempt = t.mock.method(discovery, "connectOrSpawn", async () => { throw slow; });
    await assert.rejects(connectFront("project", hello), slow);
    assert.equal(attempt.mock.callCount(), 2);
    await assert.rejects(connectFront("project", hello, { spawnTimeoutMs: 50 }), slow);
    assert.equal(attempt.mock.callCount(), 3);
    const other = new CocosMcpError(ERROR_CODES.CONFLICT, "project changed");
    attempt.mock.mockImplementation(async () => { throw other; });
    await assert.rejects(connectFront("project", hello), other);
    assert.equal(attempt.mock.callCount(), 4);
});
