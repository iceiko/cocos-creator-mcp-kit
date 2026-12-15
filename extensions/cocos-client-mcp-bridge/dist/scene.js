/* 场景进程脚本：在场景进程执行 cocos_exec(target: editor-scene) 的代码。 */
"use strict";

const { executeCode } = require("./result-serializer");

module.exports = {
    load() {},
    unload() {},
    methods: {
        /** @param {{code: string, timeoutMs?: number, returnLogs?: boolean, limits?: object}} request */
        async exec(request) {
            return executeCode({
                code: request.code,
                timeoutMs: request.timeoutMs,
                returnLogs: request.returnLogs,
                limits: request.limits,
                scope: { Editor: globalThis.Editor, require, cc: globalThis.cc, cce: globalThis.cce },
            });
        },
    },
};
