# Cocos Creator MCP Kit · AI project guide · AI 协作指引

Connect Codex, Claude Code or Cursor to a trusted Creator 3.8.8 project. Paste one block into chat and add your task. For team use, merge it into the project’s existing instructions. Preserve their scope and resolve conflicts with the project owner. [Client setup](usage.md#clients) · [Task recipes](workflows.md)

把已有的 Codex、Claude Code 或 Cursor 接到可信的 Creator 3.8.8 工程。任选一段复制到对话里，末尾加上任务。团队复用时，将这段合并到目标工程已有的规则中，保留原文与适用范围。遇到冲突先和工程负责人核对。[客户端接入](usage.md#clients) · [日常任务配方](workflows.md)

| Client · 客户端 | Where to merge · 合并位置 |
| --- | --- |
| Codex | The `AGENTS.md` governing this project · 对该工程生效的 `AGENTS.md` |
| Claude Code | Project `CLAUDE.md` · 工程的 `CLAUDE.md` |
| Cursor | Project Rules under `.cursor/rules/`, e.g. `cocos.mdc` · 合并到适用的工程规则正文，保留原有文件匹配条件 |

## English

```text
Follow project rules. Call cocos_status {"live":true} and verify daemon.projectDir.
Online, check editor.sceneReady and cocos_query {"kind":"scene"} for current.url and dirty tabs.
If work is unsaved, ask how to preserve it before switching, refreshing or writing.
Use the bridge for open content. For closed projects, check headless.available before editing.

Identify the asset URL, full node path and component. Explain the intended change.
Confirm any change in scope, including unrequested deletions or overwriting someone’s edits.
After script edits, call cocos_refresh online with the changed paths and waitCompile:true.
Check compile.ran, compile.ok and cocos_logs. Treat ran:false as unverified.
Attach components only after a verified compile.
For running jobs, wait with cocos_job using the original jobId.

Preview the first edit with cocos_edit and dryRun:true. Show the diff and wait for approval.
For headless saves, repeat the ops with dryRun:false and pass sourceSha256 as expectedSha256.
On conflict, reread the file and show a fresh preview for approval.
For Prefab edits, use cocos_query with kind:node to compare saved values on the source and
each affected scene instance. Check sibling values and the Prefab link. Preserve overrides
and stop on a mismatch. For a requested headless restore, preview again, use the fresh hash
and repeat the checks.
For demos, perform the requested action in browser or gameView.
Report the launch request and observed behavior separately.
Include paths, before/after values, checks, preview source and any unverified steps.
```

## 中文

```text
遵守工程规则。先调 cocos_status {"live":true}，核对 daemon.projectDir。
在线时检查 editor.sceneReady，用 cocos_query {"kind":"scene"} 核对 current.url 和各标签页的 dirty 状态。
有未保存的改动时，先让我决定如何保留，再切换、刷新或写入。
打开的内容走编辑器桥。工程已关闭时，先核对 headless.available 再无头编辑。

定位资源 URL、完整节点路径和组件，说明预计变化。按授权范围执行。
扩大范围、删除授权外的资源或覆盖他人改动前先确认。
改脚本后在线调用 cocos_refresh，传入改过的 paths 和 waitCompile:true。
检查 compile.ran、compile.ok 和 cocos_logs。ran:false 表示本次编译待验证。
确认编译通过后再挂组件。
任务仍在运行时，用原 jobId 调 cocos_job 等待。

首次改动用 cocos_edit 的 dryRun:true 试跑，展示差异并等我确认。
无头保存时沿用原操作，设 dryRun:false，将 sourceSha256 作为 expectedSha256 传入。
遇到 conflict，重新读取文件，试跑后再让我确认。
修改 Prefab 后，用 cocos_query 的 kind:node 分别回读源文件和各受影响的场景实例。
核对改动属性、相邻节点和 Prefab 关联。保留实例覆盖，发现差异就停下报告。
我要求无头复原时，重新试跑、用新哈希保存，再回读核验。
需要演示时，在指定的浏览器预览或编辑器 gameView 里执行动作，分别记录启动请求和实际画面。
汇报改动路径、前后值、验证结果、预览来源和待验证项。
```

[Try a ticket edit and check both badges](workflows.md#verify) · [试改车票，回读两个角标](workflows.md#verify)
