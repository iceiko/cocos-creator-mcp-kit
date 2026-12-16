# Cocos Creator MCP Kit · Project tour and verification · 工程导览与验收

[Project tour · 工程导览](#tour) · [Editor · 在线检查](#editor) · [Concurrent edits · 协作修改](#concurrency) · [Layout · 排版](#layout) · [Daily workflows · 日常开发](workflows.md) · [Setup · 接入](usage.md)

## What has been tested · 实测范围

| Environment · 环境 | Evidence · 检查范围 |
| --- | --- |
| Windows x64, Creator 3.8.8, Node.js 22.23.5 and 24.15.0 | Both sample replays, including paths with spaces and Chinese characters. 两份样例均完成回读和恢复，包含中文和空格路径。 |
| Windows x64, Creator 3.8.8, Node.js 24.15.0 | Project bridge, Prefab reopen, game-camera captures and rendered frames from the browser and Game panel. 工程桥、重开预制体、相机实拍，以及浏览器和 Game 面板实际渲染的画面。 |
| Claude Code, Cursor, Codex | Created each client configuration twice in a path with spaces and Chinese characters. Each returned `created` then `unchanged`. Starting the configured stdio command returned 14 scene nodes in all three cases. 三种配置在带中文和空格的路径下都完成了创建和重复执行检查。按配置启动 stdio 均读到 14 个节点。 |
| [Hosted CI](https://github.com/iceiko/cocos-creator-mcp-kit/actions/workflows/ci.yml) | OS and Node.js matrix using fixtures and a simulated editor. Engine tests run when a local engine is available. 系统和 Node.js 组合测试使用夹具与模拟编辑器，真引擎测试需要本机引擎。 |

### Client approval · 客户端批准与连接

We used isolated Windows profiles with Kit v0.5.1 and a Cloud Rail copy. Both CLIs exited with code 0 while awaiting approval. We checked their status text before and after enabling only `cocos`. These checks used zero model turns. [Check your client](usage.md#quick)

在 Windows 隔离配置中使用 Kit v0.5.1 和 Cloud Rail 副本。两个 CLI 在待批准时的退出码都是 `0`。我们对照了单独启用 `cocos` 前后的状态文字，模型调用为 0 次。[核对客户端](usage.md#quick)

| Client · 客户端 | Initial check · 首次检查 | After approval · 批准后 |
| --- | --- | --- |
| Claude Code 2.1.346 | `claude mcp get cocos` → `Pending approval` | `Connected` for one process. The next default check returned `Pending approval`. 单次进程连接成功，下一次默认检查回到待批准。 |
| Cursor CLI 2026.04.17-787b533 | `agent mcp list` → `not loaded (needs approval)` | `ready` on the next launch. `agent mcp list-tools cocos` returned 16 tools. 重新启动 CLI 读到 16 个工具。 |

### Codex and Cloud Rail · Codex 工程实测

In a separate run with the project skill installed, Codex 0.177.3 discovered `cocos-asset-impact` at repository scope. The standalone CLI and the `cocos_scene` operation `asset_impact` reported the same SpriteFrame, `Board.prefab` and scene node `Canvas/Board`. The engine host stayed stopped. The eight sample files passed a byte comparison. [Reproduce this check](workflows.md#skill)

安装工程技能后，Codex 0.177.3 在仓库作用域发现 `cocos-asset-impact`。独立 CLI 与 `cocos_scene` 的 `asset_impact` 均定位到同一 SpriteFrame、`Board.prefab` 和场景节点 `Canvas/Board`。全程引擎宿主状态为停止，样例 8 个文件逐字节核对通过。[复跑步骤](workflows.md#skill)

Codex 0.177.3 loaded the generated `.codex/config.toml` in a trusted Cloud Rail copy from the public ZIP. In an ephemeral app-server thread, Codex listed 16 tools and 8 resources. Four read-only calls verified the project, Creator 3.8.8, 1200 × 800 resolution, 14 nodes, `Canvas/Camera` and the linked Board instance. All eight sample files matched their original bytes. The test called the MCP tools directly with zero model turns. [Codex MCP setup](https://developers.openai.com/codex/mcp#connect-codex-to-an-mcp-server)

在公开 ZIP 的 Cloud Rail 可信副本里，Codex 0.177.3 加载了生成的 `.codex/config.toml`。通过 app-server 临时线程列出 16 个工具和 8 个资源，4 次只读调用核对了工程、Creator 3.8.8、1200 × 800 分辨率、14 个节点、`Canvas/Camera` 和 Board 实例关联。8 个样例文件逐字节一致。测试直接调用 MCP 工具，模型对话为 0 轮。

<a id="vscode"></a>

### VS Code Local · Cloud Rail

Windows, VS Code 1.116.0 and Node.js 24.15.0. An isolated extension test host opened `examples/cloud-rail` from the v0.5.1 ZIP. We started `cocos` from `.vscode/mcp.json` and used `vscode.lm.tools` and `vscode.lm.invokeTool` directly. The test host handled confirmations with a dedicated test profile. Model calls and Copilot chat turns totaled zero. [Reproduce the lookup](usage.md#vscode)

在 Windows 上用 VS Code 1.116.0 的独立扩展测试宿主打开 v0.5.1 样例，使用 Node.js 24.15.0。测试宿主处理确认步骤，通过 VS Code 工具接口直接调用 MCP，模型调用和 Copilot 对话均为 0 次。[样例配置](usage.md#vscode)

| Local workspace · 工作区 | Tools · 工具数 | Result · 实测 |
| --- | ---: | --- |
| `.vscode/mcp.json` with `servers` · 首开 | 16 | `cocos_status` confirmed the sample path. `project_info` returned `CloudRail`, `3.8.8`, `1200 × 800`. 核对样例路径、工程名、版本与分辨率。 |
| Same folder and profile · 重开 | 16 | Both runs traced `cloud-rail.png` → `Board.prefab` (`cc.Sprite._spriteFrame`) → `CloudRail.scene` (`Canvas/Board`). 两次都查到相同引用，样例原有的 8 个文件逐字节一致。 |
| Restricted Mode · 受限工作区 | 0 | Workspace Trust blocked startup. 工作区信任检查阻止了启动。 |
| Only `.mcp.json` in the project root · 仅有根目录配置 | 0 | The 1.116.0 Local workspace test found zero `cocos` tools with `mcpServers`. 该版本 Local 测试中工具数为 0。 |

<a id="tour"></a>

## Project tour · 工程导览

Use Node.js 22+ and a local Creator 3.8.8 engine. Run the tour from the extracted ZIP in PowerShell 7. It uses a temporary project copy and a local stdio MCP connection. [Project tour script](../scripts/project-tour.js)

准备 Node.js 22+ 和本机 Creator 3.8.8 引擎。在 ZIP 解压目录用 PowerShell 7 启动导览。脚本通过本地 stdio MCP 连接操作临时工程副本。

```powershell
$env:COCOS_MCP_ENGINE_ROOT = 'D:/Creator/3.8.8/resources/resources/3d/engine'
node scripts/project-tour.js --lang zh
```

| Check · 检查 | Cloud Rail result · 样例结果 |
| --- | --- |
| Scene · 场景 | `CloudRail.scene` · 14 nodes · 14 个节点 · `Canvas/Camera` at `(0, 0, 1000)` |
| Animation · 动画 | `CameraPan.anim` · 30 fps · frames 0, 15, 30 → x = 0, 90, 120 · 第 15 帧的 x 为 90 |
| Scene edit · 场景修改 | Dry run changed 0 files. The save changed only the camera's local x. 试跑写入 0 个文件，保存仅改变相机本地 x 坐标。 |
| Restart · 重启 | A fresh process read x = 90 and the original Board link. 新进程读回 x = 90 和原 Board 实例关联。 |
| Text · 文案 | `NEW` appeared at four paths across the Prefab and its scene instance. 两个角标分别在源 Prefab 和场景实例中命中，共 4 条路径。 |
| Round trip · 回存 | 2/2 matched with zero missing scripts or assets. 场景和 Prefab 均通过回存检查，缺失脚本和资源均为 0。 |

The tour checks the eight original files by SHA-256. It samples the animation curves directly and applies the frame 15 position to the temporary scene. [Animation calls](workflows.md#animation)

导览核对 8 个原始工程文件的 SHA-256。脚本直接求动画曲线值，把第 15 帧的位置写入临时场景。[动画调用](workflows.md#animation)

<a id="editor"></a>

## Live Creator checks · 编辑器在线实测

On Windows, we ran the v0.5.0 `connect` and `install-bridge` commands from a fresh Cloud Rail copy. The preview listed 10 files. After installation, `doctor` reported `installed` and `live: unchecked`. In Creator 3.8.8, `cocos_status {"live":true}` showed `online` before `assetDbReady` and `sceneReady` became true. Once both were ready, the CLI from the generated Codex config opened `CloudRail.scene` and read `Canvas/Board` with `dirty: false`. [Try the live check](https://iceiko.github.io/cocos-creator-mcp-kit/#online)

在 Windows 的 Cloud Rail 新副本里运行 v0.5.0 的 `connect` 和 `install-bridge`。预览列出 10 个文件。安装后 `doctor` 报告 `installed` 和 `live: unchecked`。启动 Creator 3.8.8，`cocos_status {"live":true}` 先返回 `online`，随后资源库和场景才都就绪。用 Codex 配置指向的 CLI 打开 `CloudRail.scene`，读到了 `Canvas/Board` 和 `dirty: false`。[核对当前场景](https://iceiko.github.io/cocos-creator-mcp-kit/zh/#online)

With `CloudRail.scene` open in Creator 3.8.8, the bridge returned 14 nodes and `Canvas/Camera` at `(0, 0, 1000)`. The asset database reported one dependency and one user for `Board.prefab`. `nodes_using_asset` located `Canvas/Board`. The UI check covered 12 nodes in that subtree and reported zero issues. One browser preview page was connected. The game camera produced a 1200 × 800 PNG. [Repeat the checks](workflows.md#assets)

用 Creator 3.8.8 打开 `CloudRail.scene`，桥返回 14 个节点，`Canvas/Camera` 位于 `(0, 0, 1000)`。资源库报告 `Board.prefab` 有 1 个依赖和 1 个引用方。`nodes_using_asset` 定位到 `Canvas/Board`，该子树的 UI 检查覆盖 12 个节点，报告 0 个问题。浏览器预览连接了 1 个页面，游戏相机输出 1200 × 800 的 PNG。[复跑步骤](workflows.md#assets)

With Creator connected, `clip_create` imported `CameraPan.anim` through the asset database. `clip_info` returned the same UUID. Frame 15 sampled at `(90, 0, 1000)`. A second create at the same URL returned `conflict`. The clip kept its SHA-256 and the scene stayed clean. [Animation calls](workflows.md#animation)

编辑器在线时，`clip_create` 经资源库导入了 `CameraPan.anim`，`clip_info` 返回相同的 UUID，第 15 帧的位置为 `(90, 0, 1000)`。同名创建返回 `conflict`，片段摘要与首次保存时一致，场景保持已保存状态。[动画调用](workflows.md#animation)

### Browser and Game panel · 双端预览

On the same copy we upgraded the Kit from v0.5.0 to v0.5.1. After merging the new CLI path, the next `connect` returned `unchanged`. The editor still had `CloudRail.scene` open with 14 nodes. Both previews displayed `Rail pass NEW` and `Gift box NEW`.

在同一份副本上把 Kit 从 v0.5.0 升到 v0.5.1，合并新版 CLI 路径，再次运行 `connect` 返回 `unchanged`。编辑器当前场景为 `CloudRail.scene`，共 14 个节点。浏览器和 Game 面板都显示 `Rail pass NEW` 和 `Gift box NEW`。

A temporary diagnostic script in the test copy read `game.canvas` after the third `Director.EVENT_AFTER_DRAW` with a scene present. It produced the 1200 × 798 Game panel frame below. The browser canvas measured 1920 × 1080. First visible frame timing and interaction need a separate recording. [Compare the flags](preview.html)

测试副本里的临时脚本在有场景后的第 3 次 `Director.EVENT_AFTER_DRAW` 读取 `game.canvas`，得到下方 1200 × 798 的 Game 面板画面。浏览器画布为 1920 × 1080。首个可见画面和首次交互的时间需另行录制。[对照环境变量](zh/preview.html)

![Cloud Rail · Game panel · 第 3 帧](media/game-panel.jpg)

<a id="concurrency"></a>

## Two clients editing the same Prefab · 双客户端修改同一 Prefab

Two stdio clients used the headless backend on one Cloud Rail copy. Both started with the same `sourceSha256`. Client A previewed the ticket change. Client B saved `GIFT` on the gift box first. A's save with the old `expectedSha256` returned `conflict` and wrote zero files. A repeated the dry run and saved with the new hash. A fresh daemon and engine host read back `SALE #ffbd39`, `GIFT #88eedb`, alpha 255, the original Prefab link and four instance overrides. [Conditional save](workflows.md#verify)

两个 stdio 客户端通过无头后端操作同一份 Cloud Rail 副本，首次试跑得到相同的 `sourceSha256`。A 预览车票改动，B 先将礼盒保存为 `GIFT`。A 带旧 `expectedSha256` 保存时收到 `conflict`，写入 0 个文件。A 重新试跑，用新哈希保存。重启守护进程和引擎宿主后，读回 `SALE #ffbd39`、`GIFT #88eedb`、透明度 255、原 Prefab 引用和 4 条实例覆盖。[条件保存](workflows.md#verify)

## Prefab examples · Prefab 修改样例

```powershell
node scripts/cloud-rail.js
node scripts/demo.js --lang zh
```

### Cloud Rail · 车票打折

The [Cloud Rail project](../examples/cloud-rail) has a scene with a linked `Board.prefab`. The script checks both text and color through the scene instance, compares the instance's Prefab UUID against `Board.prefab.meta` and checks the eight project files including the image, metadata and settings. It uses the CLI and the headless engine. A successful run removes its temporary copy. A failure prints its location for inspection.

[Cloud Rail 工程](../examples/cloud-rail)的场景引用了 `Board.prefab`。脚本通过 CLI 调用无头引擎，从场景实例检查两个角标的文字和颜色，比对 `Board.prefab.meta` 中的 UUID，并核对包括图片、元数据和配置在内的 8 个项目文件。成功后移除本次临时副本。失败时打印副本位置供检查。

| Stage · 阶段 | `Canvas/Board/Tickets/Badge` | `Canvas/Board/Gifts/Badge` | Changed files · 文件变化 |
| --- | --- | --- | --- |
| Before · 初始 | `NEW #88eedb` | `NEW #88eedb` | 0 |
| Fresh daemon · 新进程读回 | `SALE #ffbd39` | `NEW #88eedb` | `assets/Board.prefab` |
| Reverse edit · 反向修改 | `NEW #88eedb` | `NEW #88eedb` | 0 |

<a id="layout"></a>

### Check layout in Creator · 在编辑器核对排版

Our Creator 3.8.8 run on Windows measured `Board/Tickets/Badge` at **81.6553** units for `NEW` and **93.3447** units for `SALE`. The headless edit kept the original serialized `cc.UITransform` width. Changing that single width in the headless output reproduced the SHA-256 of the editor's saved Prefab. Text measurement depends on the font and platform. Review auto-sized labels and surrounding controls in Creator.

本次在 Windows 上用 Creator 3.8.8 实测，车票角标从 `NEW` 改成 `SALE`，编辑器把宽度从 **81.6553** 调到 **93.3447**。无头保存保留了 `cc.UITransform` 的原宽度。只将这一处宽度替换为编辑器测量值，就能复现编辑器保存的 Prefab 的 SHA-256。字体和平台都会影响测量结果。遇到自动尺寸的文字，请在 Creator 核对标签和相邻控件。

1. Copy `examples/cloud-rail` to a new directory. [Install the bridge](usage.md#bridge) in the copy. Open it in Creator 3.8.8 and open `assets/CloudRail.scene`.

   复制 `examples/cloud-rail` 至新目录，在副本中[安装编辑器桥](usage.md#bridge)，用 Creator 3.8.8 打开工程和 `assets/CloudRail.scene`。

2. From the package root, check the project and scene. Proceed with the copy when the editor is online, the scene is ready and `dirty` is `false`.

   从工具根目录执行下列命令，确认目标是工程副本，编辑器在线、场景就绪且 `dirty` 为 `false`。

   ```powershell
   $Cli = (Resolve-Path './tools/cocos-mcp/cli.js').Path
   $Project = 'D:/Games/Cloud Rail Copy'
   node $Cli status --project $Project
   node $Cli call cocos_query '{"kind":"scene"}' --project $Project
   ```

3. Run a preview, inspect `saved: false`, then apply the change. Reopen the Prefab, return to the scene, and capture the game camera. Read the output path in `image.path`.

   试跑并确认 `saved: false`，再执行保存。重新打开 Prefab，返回场景，捕获游戏相机画面。截图位置见 `image.path`。

   ```powershell
   $Edit = '{"target":"db://assets/Board.prefab","ops":[{"op":"set","node":"Board/Tickets/Badge","component":"cc.Label","props":{"string":"SALE","color":"#ffbd39"}}]}'
   $Preview = $Edit | ConvertFrom-Json -AsHashtable
   $Preview['dryRun'] = $true
   node $Cli call cocos_edit ($Preview | ConvertTo-Json -Depth 8 -Compress) --project $Project
   node $Cli call cocos_edit $Edit --project $Project
   node $Cli call cocos_scene '{"op":"open","params":{"target":"db://assets/Board.prefab"}}' --project $Project
   node $Cli call cocos_scene '{"op":"close"}' --project $Project
   node $Cli call cocos_capture '{"view":"game","inline":false}' --project $Project
   ```

4. Compare the [before](media/before.png) and [after](media/after.png) captures. Restore the two label properties with a second edit. Finish by following [Stop and disable](usage.md#commands).

   对照[改前](media/before.png)与[改后](media/after.png)的游戏相机截图。用第二次显式修改恢复角标属性。结束后按[退出和停用](usage.md#commands)的说明断开连接。

   ```powershell
   node $Cli call cocos_edit '{"target":"db://assets/Board.prefab","ops":[{"op":"set","node":"Board/Tickets/Badge","component":"cc.Label","props":{"string":"NEW","color":"#88eedb"}}]}' --project $Project
   ```

### The failing batch · 故障样例

`scripts/demo.js` starts a real MCP stdio session. A bad second operation must leave the first edit unsaved. A dry run must also leave the original files intact. After a valid save, a new process reads `Title/Badge`, `Title/Sub/Badge2` and the linked `Canvas/Linked` instance. The sample includes one deliberately missing script in `ui.scene` so the comparison can distinguish a pre-existing issue from a new one.

`scripts/demo.js` 通过 stdio 启动 MCP。第二条操作指向错误节点，测试要求第一条修改也未落盘。试跑阶段同样检查原始字节。正式保存后，另起进程读回 `Title/Badge`、`Title/Sub/Badge2` 和 `Canvas/Linked` 实例。`ui.scene` 特意预置了一个缺失脚本，便于核对已有问题与新增问题。

```powershell
node scripts/demo.js --keep-edited
node scripts/verify.js "PATH_PRINTED_BY_DEMO" edited
```

The [independent verifier](../scripts/verify.js) uses Node's standard library and the bundled baseline. It compares nine files under `assets/`. The edited state permits only `Title/Badge` changing from `new` to `SALE` and white to `#ffbd39`. The original state requires a byte-for-byte match. Try changing `Badge2` in the temporary copy and run the verifier again to see it reject the edit.

[独立验收器](../scripts/verify.js)使用 Node 标准库和包内基准文件，逐字节比对 `assets/` 下的 9 个文件。`edited` 只允许 `Title/Badge` 从 `new` 变为 `SALE`、颜色从白色变为 `#ffbd39`。`original` 要求逐字节一致。可以在临时副本里故意改错 `Badge2`，再次运行验收器观察报错。
