/* Cocos MCP 统一错误模型：每个失败结果都带稳定的 code、是否可重试和建议重试间隔。 */
"use strict";

const ERROR_CODES = Object.freeze({
    INVALID_PARAMS: "invalid_params",
    NOT_FOUND: "not_found",
    EDITOR_OFFLINE: "editor_offline",
    EDITOR_RELOADING: "editor_reloading",
    EDITOR_BUSY: "editor_busy",
    DAEMON_UNAVAILABLE: "daemon_unavailable",
    CONFLICT: "conflict",
    TIMEOUT: "timeout",
    EXEC_FAILED: "exec_failed",
    UNSUPPORTED: "unsupported",
    CANCELLED: "cancelled",
    UNAUTHORIZED: "unauthorized",
    INTERNAL: "internal",
});

class CocosMcpError extends Error {
    /**
     * @param {string} code ERROR_CODES 中的值。
     * @param {string} message 面向调用方的说明。
     * @param {{retryable?: boolean, retryAfterMs?: number, details?: unknown}} [options]
     */
    constructor(code, message, options = {}) {
        super(message);
        this.name = "CocosMcpError";
        this.code = code;
        this.retryable = options.retryable === true;
        if (Number.isFinite(options.retryAfterMs)) {
            this.retryAfterMs = Math.max(0, Math.round(options.retryAfterMs));
        }
        if (options.details !== undefined) {
            this.details = options.details;
        }
    }
}

/** 把任意异常转成可跨进程传输的错误对象。 */
function toWireError(error) {
    if (error instanceof CocosMcpError || (error && typeof error.code === "string" && error.isCocosMcpWire)) {
        const wire = {
            code: error.code,
            message: String(error.message || error.code),
            retryable: error.retryable === true,
        };
        if (Number.isFinite(error.retryAfterMs)) wire.retryAfterMs = error.retryAfterMs;
        if (error.details !== undefined) wire.details = error.details;
        return wire;
    }
    const message = error && error.message ? String(error.message) : String(error);
    const wire = { code: ERROR_CODES.INTERNAL, message, retryable: false };
    if (error && error.stack) wire.details = { stack: String(error.stack).split(/\r?\n/).slice(0, 8).join("\n") };
    return wire;
}

/** 从跨进程错误对象还原异常。 */
function fromWireError(wire) {
    const source = wire && typeof wire === "object" ? wire : { code: ERROR_CODES.INTERNAL, message: String(wire) };
    const error = new CocosMcpError(source.code || ERROR_CODES.INTERNAL, source.message || "unknown error", {
        retryable: source.retryable,
        retryAfterMs: source.retryAfterMs,
        details: source.details,
    });
    error.isCocosMcpWire = true;
    return error;
}

module.exports = { ERROR_CODES, CocosMcpError, toWireError, fromWireError };
