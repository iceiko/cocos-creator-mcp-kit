/* 领域工具共用的编辑器辅助：当前打开的内容、撤销记录、保存与收尾。 */
"use strict";

const { CocosMcpError, ERROR_CODES } = require("../errors");

const fail = (code, message) => new CocosMcpError(code, message);

/** 当前打开的资源和节点表；没有打开任何东西时报错。 */
async function current(env) {
    const state = await env.ops.sceneState();
    if (!state.uuid) throw fail(ERROR_CODES.CONFLICT, "no scene or prefab is open in Creator");
    const { list } = await env.ops.nodes(state);
    return { state, list };
}

/** 保存当前打开的场景或 Prefab，等 dirty 消失。 */
async function saveOpen(env, state) {
    env.job.setPhase("saving");
    await env.ops.msg("scene", "snapshot");
    await env.ops.assertOpen({ uuid: state.uuid, url: state.url, type: state.type });
    await env.ops.msg("scene", "save-scene");
    await env.ops.waitFor(async () => !(await env.ops.msg("scene", "query-dirty")) || "dirty", 15000, `${state.url} still dirty after save`);
    return state.url;
}

/** 在一条撤销记录里执行改动。实测 reset-node、reset-component、reset-property、execute-component-method 自己不登记改动，
 * 不包在记录里时场景不会变脏、也不能撤销。失败时取消记录；取消只丢掉这条记录，不还原已做的改动。 */
async function recorded(env, uuids, action) {
    const recordingId = await env.ops.msg("scene", "begin-recording", uuids);
    let result;
    try {
        result = await action();
    } catch (error) {
        await env.ops.msg("scene", "cancel-recording", recordingId).catch(() => {});
        throw error;
    }
    await env.ops.msg("scene", "end-recording", recordingId);
    return result;
}

/** 改动类 op 的收尾：按需保存，报告 dirty。 */
async function finish(env, state, save, out) {
    if (save) out.saved = await saveOpen(env, state);
    else out.dirty = await env.ops.flushDirty();
    return out;
}

const HEADLESS_MS = 5 * 60 * 1000;

/** 用无头后端改一个场景或 Prefab 文件：Creator 里正开着的不改（内存会和磁盘分叉），写完通知 Creator 重新导入。 */
async function headlessEdit(env, target, ops, { dryRun = false } = {}) {
    const warning = dryRun ? undefined : await env.checkHeadlessWrite(target);
    env.job.throwIfCancelled();
    const result = await env.headless.request("edit", { target, ops, dryRun, save: !dryRun }, HEADLESS_MS);
    if (warning) result.editorWarning = warning;
    if (result.saved && env.link.online) {
        try {
            await env.ops.msg("asset-db", "refresh-asset", result.target.url);
            result.editorRefreshed = true;
        } catch (error) {
            result.editorRefreshed = false;
            result.note = `saved, but Creator was not told to reimport it: ${error.message}`;
        }
    }
    return result;
}

module.exports = { current, saveOpen, recorded, finish, headlessEdit, HEADLESS_MS };
