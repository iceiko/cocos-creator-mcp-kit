# Reproduce the two badge edits · 复跑两份角标样例

[English home](../README.md) · [中文首页](../README.zh-CN.md) · [CLI and editor setup · 命令与接入](usage.md)

## What has been tested · 实测范围

| Environment · 环境 | Evidence · 检查范围 |
| --- | --- |
| Windows x64, Creator 3.8.8, Node.js 22.23.5 and 24.15.0 | Both sample replays, including paths with spaces and Chinese characters. 两份样例均完成回读和恢复，包含中文和空格路径。 |
| Windows x64, Creator 3.8.8, Node.js 24.15.0 | Project bridge, Prefab reopen, game-camera captures and browser preview. The Game panel emitted initialization logs. 工程桥、重开预制体、相机实拍与浏览器预览。编辑器内预览已验证启动日志。 |
| Claude Code, Cursor, Codex | Launched the generated stdio commands and read a Prefab. Also checked Claude Code 2.1.346 project configuration with `claude mcp get cocos`. 三种配置均启动 stdio 并读回 Prefab。另用 Claude Code 核对项目级配置。 |
| [Hosted CI](https://github.com/iceiko/cocos-mcp-prefab-proof/actions/workflows/ci.yml) | OS and Node.js matrix using fixtures and a simulated editor. Engine tests run when a local engine is available. 系统和 Node.js 组合测试使用夹具与模拟编辑器，真引擎测试需要本机引擎。 |

Use Node.js 22+ and a local Creator 3.8.8 engine. Both demos work on temporary copies. In PowerShell 7, set the engine path for the current session, then run either command from the package root.

本机需要 Node.js 22+ 和 Creator 3.8.8 引擎。两个脚本都会创建临时副本。下面用 PowerShell 7 在工具根目录设置引擎路径，再任选一个脚本运行。

```powershell
$env:COCOS_MCP_ENGINE_ROOT = 'D:/Creator/3.8.8/resources/resources/3d/engine'
node scripts/cloud-rail.js
node scripts/demo.js --lang zh
```

## Cloud Rail · 车票打折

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

## The failing batch · 故障样例

`scripts/demo.js` starts a real MCP stdio session. A bad second operation must leave the first edit unsaved. A dry run must also leave the original files intact. After a valid save, a new process reads `Title/Badge`, `Title/Sub/Badge2` and the linked `Canvas/Linked` instance. The sample includes one deliberately missing script in `ui.scene` so the comparison can distinguish a pre-existing issue from a new one.

`scripts/demo.js` 通过 stdio 启动 MCP。第二条操作指向错误节点，测试要求第一条修改也未落盘。试跑阶段同样检查原始字节。正式保存后，另起进程读回 `Title/Badge`、`Title/Sub/Badge2` 和 `Canvas/Linked` 实例。`ui.scene` 特意预置了一个缺失脚本，便于核对已有问题与新增问题。

```powershell
node scripts/demo.js --keep-edited
node scripts/verify.js "PATH_PRINTED_BY_DEMO" edited
```

The [independent verifier](../scripts/verify.js) uses Node's standard library and the bundled baseline. It compares nine files under `assets/`. The edited state permits only `Title/Badge` changing from `new` to `SALE` and white to `#ffbd39`. The original state requires a byte-for-byte match. Try changing `Badge2` in the temporary copy and run the verifier again to see it reject the edit.

[独立验收器](../scripts/verify.js)使用 Node 标准库和包内基准文件，逐字节比对 `assets/` 下的 9 个文件。`edited` 只允许 `Title/Badge` 从 `new` 变为 `SALE`、颜色从白色变为 `#ffbd39`。`original` 要求逐字节一致。可以在临时副本里故意改错 `Badge2`，再次运行验收器观察报错。
