"use strict";

const discovery = require("./discovery");
const { ERROR_CODES } = require("./errors");

// A busy project can accept the socket before its event loop answers hello.
// Retry the front-end handshake only. A tool call starts after this returns.
async function connectFront(projectDir, hello, options = {}) {
    const deadline = Date.now() + (options.spawnTimeoutMs ?? 15000);
    try {
        return await discovery.connectOrSpawn(projectDir, hello, options);
    } catch (error) {
        const remaining = deadline - Date.now();
        if (error.code !== ERROR_CODES.TIMEOUT || remaining < 3000) throw error;
        options.log?.("The project service is slow to answer. Retrying the initial connection once.");
        return discovery.connectOrSpawn(projectDir, hello, { ...options, spawnTimeoutMs: remaining });
    }
}

module.exports = { connectFront };
