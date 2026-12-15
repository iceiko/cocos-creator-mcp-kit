/* 工具参数的严格校验：只支持工具面用到的 JSON Schema 子集，未知字段报错。 */
"use strict";

const { CocosMcpError, ERROR_CODES } = require("./errors");

function typeOf(value) {
    if (value === null) return "null";
    if (Array.isArray(value)) return "array";
    if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
    return typeof value;
}

/** 编辑距离。 */
function distance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i += 1) {
        let previous = row[0];
        row[0] = i;
        for (let j = 1; j <= b.length; j += 1) {
            const saved = row[j];
            row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
            previous = saved;
        }
    }
    return row[b.length];
}

/** 枚举里和 value 最接近的几个（包含关系优先，其次按编辑距离）。 */
function closest(value, options, count = 3) {
    const lower = value.toLowerCase();
    return options
        .filter((option) => typeof option === "string")
        .map((option) => ({ option, score: option.includes(lower) || lower.includes(option) ? 0 : distance(lower, option) }))
        .sort((x, y) => x.score - y.score)
        .slice(0, count)
        .map((item) => item.option);
}

function matchesType(expected, value) {
    if (Array.isArray(expected)) return expected.some((item) => matchesType(item, value));
    const actual = typeOf(value);
    if (expected === "number") return actual === "number" || actual === "integer";
    return expected === actual;
}

function check(schema, value, path, problems) {
    if (schema.type && !matchesType(schema.type, value)) {
        problems.push(`${path}: expected ${[].concat(schema.type).join(" or ")}, got ${typeOf(value)}`);
        return;
    }
    if (schema.enum && !schema.enum.includes(value)) {
        const near = typeof value === "string" && schema.enum.length > 8 ? closest(value, schema.enum) : [];
        problems.push(`${path}: must be one of ${schema.enum.map((v) => JSON.stringify(v)).join(", ")}${near.length ? `; closest: ${near.join(", ")}` : ""}`);
    }
    if (typeof value === "string") {
        if (schema.minLength !== undefined && value.length < schema.minLength) problems.push(`${path}: shorter than ${schema.minLength}`);
        if (schema.maxLength !== undefined && value.length > schema.maxLength) problems.push(`${path}: longer than ${schema.maxLength}`);
        if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) problems.push(`${path}: does not match ${schema.pattern}`);
    }
    if (typeof value === "number") {
        if (schema.minimum !== undefined && value < schema.minimum) problems.push(`${path}: below minimum ${schema.minimum}`);
        if (schema.maximum !== undefined && value > schema.maximum) problems.push(`${path}: above maximum ${schema.maximum}`);
        if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) problems.push(`${path}: must be greater than ${schema.exclusiveMinimum}`);
    }
    if (Array.isArray(value)) {
        if (schema.minItems !== undefined && value.length < schema.minItems) problems.push(`${path}: fewer than ${schema.minItems} items`);
        if (schema.maxItems !== undefined && value.length > schema.maxItems) problems.push(`${path}: more than ${schema.maxItems} items`);
        if (schema.items) value.forEach((item, i) => check(schema.items, item, `${path}[${i}]`, problems));
    }
    if (typeOf(value) === "object") {
        const properties = schema.properties || {};
        for (const key of schema.required || []) {
            if (value[key] === undefined) problems.push(`${path}.${key}: required`);
        }
        for (const [key, item] of Object.entries(value)) {
            if (properties[key]) check(properties[key], item, `${path}.${key}`, problems);
            else if (schema.additionalProperties === false) problems.push(`${path}.${key}: unknown field`);
        }
    }
}

/**
 * 校验并返回补上默认值的参数副本。
 * @throws {CocosMcpError} invalid_params
 */
function validateArguments(schema, args) {
    const value = args === undefined || args === null ? {} : args;
    const problems = [];
    check(schema, value, "arguments", problems);
    if (problems.length > 0) {
        throw new CocosMcpError(ERROR_CODES.INVALID_PARAMS, problems.slice(0, 10).join("; "));
    }
    const result = Object.assign({}, value);
    for (const [key, item] of Object.entries(schema.properties || {})) {
        if (result[key] === undefined && item.default !== undefined) result[key] = item.default;
    }
    return result;
}

module.exports = { validateArguments, closest };
