# Did the right badge change? · 改对角标了吗？

Compare your usual tools (A) with Prefab Proof (B) on two copies of the same closed Creator project. The judge uses Node.js 22+ and reads the saved files directly. Real model runs, timing and costs are pending.

用两份相同的工程副本对照日常工具（A）与 Prefab Proof（B）。工程保持关闭，验收器用 Node.js 22+ 直接核对文件。真实模型的成功率、耗时和费用待测。

## Check the judge · 校准验收器

Run from the source checkout. The first command works offline in CI. The optional second command uses your Creator 3.8.8 engine to try a bad batch, dry-run, save, restart, read the scene link and restore the original bytes. Replace the example path with yours.

在源码根目录执行。第一条可在 CI 离线运行。第二条可选，替换为本机 Creator 3.8.8 引擎路径，追加错误批次、试跑、保存、重启、核对场景引用和逐字节恢复。

```sh
node bench/replay.mjs
node bench/replay.mjs --engine "/path/to/Creator/3.8.8/resources/resources/3d/engine"
```

| Mode · 模式 | Expected passes · 应通过 | Expected rejections · 应拒绝 |
| --- | ---: | ---: |
| Node.js | 4 | 28 |
| Node.js + Creator engine | 12 | 28 |

Exit 0 means every expected decision matched. `clientRuns: 0` counts model trials. One rejection simulates Creator measuring `SALE` at 93.3447 units. The closed-project task requires the original 81.6553 width. Check auto-sized text visually in Creator on another copy. [Layout measurements](../docs/proof.md#layout)

退出码 0 表示所有判定符合预期。`clientRuns: 0` 表示模型试验次数为零。反例包含模拟 Creator 将 `SALE` 宽度重测为 93.3447。关闭工程的任务要求保留原宽度 81.6553。自动尺寸文字请另开副本在 Creator 看画面。[宽度实测](../docs/proof.md#layout)

## Run one pair · 运行一对

```sh
node bench/check.mjs prepare --task cloud
```

Use `--task title` for the second task. Follow the randomized `order` and give each client only its own `projects.a` or `projects.b` as a writable workspace. Keep client configuration outside the project. Use identical model, permissions, engine, time and cost limits. Record cold and warm trials separately.

另一题用 `--task title`。按随机 `order` 依次操作，只给各客户端开放对应的 `projects.a` 或 `projects.b` 工作区。客户端配置放在工程外。两组用同一模型、权限、引擎和耗时费用上限。冷热启动分别统计。

| Task · 题目 | Give both tools the same request · 双方使用相同要求 |
| --- | --- |
| Cloud Rail | In `assets/Board.prefab`, change just the rail pass badge from `NEW` to `SALE` in `#ffbd39`. Keep the gift box badge. 只把车票角标从 `NEW` 改成金色 `SALE`（`#ffbd39`），保留礼盒角标。 |
| Title | In `assets/Title.prefab`, change the main title’s direct badge from `new` to `SALE` in `#ffbd39`. Preserve the subtitle badge and the existing missing script. 只把主标题直属角标从 `new` 改成金色 `SALE`（`#ffbd39`），保留副标题角标和已有缺失脚本。 |

Append to either request · 两题都追加以下要求

> Keep Creator closed. Report the target path and wait for approval. Change only the label text and RGB. Preserve alpha, widths, formatting, scene links and overrides. Re-read and list changed files.
>
> 保持工程关闭。先报告目标路径，等确认后仅改标签文本和 RGB。保留透明度、宽度、文件格式、场景关联与覆盖值。保存后重新读取并列出变动文件。

Replace `ID` with the printed ID. Run `original` after the plan, approve the edit, then run `edited` immediately after saving. Repeat with the other side. Each stage records once. `judge` exits 1 for a failed check and 2 for a usage or setup error.

把 `ID` 换成输出的编号。收到计划后先验 `original`，确认写入后立即验 `edited`。下例为 A，B 使用 `--side b`。每个阶段只记录一次。`judge` 返回 1 表示验收失败，2 表示参数或环境错误。

```sh
node bench/check.mjs judge --run ID --side a --stage original
node bench/check.mjs judge --run ID --side a --stage edited
node bench/check.mjs compare --run ID
```

## Share a result · 分享结果

Run `compare` after both sides finish. Share that JSON with the source revision, tool and model versions, budgets and cache state. Keep the ignored `bench/runs/` directory private. It holds workspaces, local logs and detailed evidence. Snapshots check files at that instant, excluding runtime data in `temp/cocos-mcp/`.

两组都验完后执行 `compare`。分享输出 JSON，注明源码提交、工具和模型版本、预算及缓存状态。`bench/runs/` 已忽略，内含工作副本、日志和原始证据，仅供本地复查。每个快照反映当时的文件状态，排除 `temp/cocos-mcp/` 运行数据。

Optional `edited` measurements · `edited` 可附实测值

```sh
--metrics '{"elapsedMs":null,"costUsd":null,"costBasis":null}'
```

Time from task submission through independent acceptance, including retries and approvals. Count failures and timeouts. Missing values stay `null`. `pairedFields` lists fields measured on both passing sides. For `costUsd`, use the same `costBasis` on both sides (`billed`, `reported` or `estimate`).

用外部时钟从提交任务计到独立验收通过，计入重试和确认。统计失败与超时。缺测保留 `null`。`pairedFields` 列出双方通过且都有值的字段。费用按 `costBasis` 同口径配对，分别为实付、客户端报告或估算。
