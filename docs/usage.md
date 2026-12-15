# Cocos Creator MCP Kit · Setup and usage · 接入与使用

**Cocos Creator 3.8.8 · Node.js 22+**

[v0.3.0 ZIP](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.3.0/cocos-creator-mcp-kit-0.3.0.zip) · [SHA-256](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.3.0/cocos-creator-mcp-kit-0.3.0.zip.sha256) · [Project tour · 工程导览](proof.md#tour) · [Daily workflows · 日常开发](workflows.md)

[Setup · 环境](#setup) · [Clients · 客户端](#clients) · [MCPB](#bundle) · [Upgrade · 升级](#upgrade) · [Editor bridge · 编辑器桥](#bridge) · [Commands · 命令](#commands) · [Tools · 工具](#tools) · [Troubleshooting · 排错](#trouble)

<a id="setup"></a>

## Check your setup · 环境检查

Run these PowerShell 7 examples from the unpacked package. Point `$Project` at the folder containing your game's `package.json`. Use a trusted project copy for your first run. Headless operations can load compiled project scripts.

在解压后的工具目录运行以下 PowerShell 7 命令。`$Project` 指向包含游戏 `package.json` 的目录。初次试用选可信工程的副本，无头操作可能加载已编译的项目脚本。

```powershell
$Cli = (Resolve-Path './tools/cocos-mcp/cli.js').Path
$Project = 'D:/Games/My Project'
node $Cli --help
node $Cli doctor --project $Project
```

`doctor` reads local files. Check `projectDir`, `creator`, `engine.available`, `bridge.state` and `nextStep`. Exit code `0` means the project targets 3.8.8 and at least one backend is installed. `bridge.live` stays `unchecked` until you run a live check with `status`.

`doctor` 只读本地文件。核对项目路径、Creator 版本、引擎和桥安装状态，再看 `nextStep`。退出码 `0` 表示工程版本为 3.8.8，且找到了引擎或匹配本包的桥。`bridge.live` 显示 `unchecked`，在线状态用 `status` 查询。

**Headless · 无头读写**

Choose the engine folder that contains `bin/.cache/dev/editor/loader.js`. On Windows, look next to `CocosCreator.exe` under `resources/resources/3d/engine`. Use `--engine` for one invocation, or set the variable below for the current PowerShell session.

选择包含 `bin/.cache/dev/editor/loader.js` 的引擎目录。Windows 下从 `CocosCreator.exe` 所在目录进入 `resources/resources/3d/engine`。`--engine` 仅作用于本次命令，下面的环境变量可用于当前 PowerShell 会话。

```powershell
$Engine = 'D:/Creator/3.8.8/resources/resources/3d/engine'
node $Cli doctor --project $Project --engine $Engine
$env:COCOS_MCP_ENGINE_ROOT = $Engine
```

Lookup order · 引擎查找顺序

`--engine` → `COCOS_MCP_ENGINE_ROOT` → Creator custom engine profile / 自定义引擎设置 → `<project>/engine-workspaces/cocos-3.8.8` → built-in engine beside `COCOS_CREATOR_EXECUTABLE` / 可执行文件旁的内置引擎。

<a id="clients"></a>

## Connect an AI client · 接入客户端

Use the setup prompt for your client or follow the terminal steps below. The prompt pins the published ZIP and SHA-256, then asks the agent to check your environment. Keep an existing configuration and merge just the proposed `cocos` entry. [Codex](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=en&client=codex#connect) · [Claude Code](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=en&client=claude#connect) · [Cursor](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=en&client=cursor#connect)

可以把接入指令发给 AI，也可以在终端按下文操作。指令附有正式版 ZIP 和 SHA-256，要求 AI 先核对环境。若已有配置，只合并它给出的 `cocos` 条目。[Codex](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=zh&client=codex#connect) · [Claude Code](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=zh&client=claude#connect) · [Cursor](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=zh&client=cursor#connect)

Choose one client. `config --apply` requires `--project` and creates the selected file with a `cocos` entry. Omit `--apply` to print the entry for manual merging. For editor-only setup, omit `--engine` and install the bridge below.

选择一个客户端。`config --apply` 需要明确传入 `--project`，在工程内新建对应配置文件，条目名为 `cocos`。省略 `--apply` 可打印条目供手工合并。只操作在线编辑器时可省略 `--engine`，按下文安装桥。

| Client · 客户端 | Command · 命令 | Project file · 工程配置 |
| --- | --- | --- |
| Cursor | `node $Cli config --client cursor --project $Project --engine $Engine --apply` | `.cursor/mcp.json` |
| Claude Code | `node $Cli config --client claude --project $Project --engine $Engine --apply` | `.mcp.json` |
| Codex | `node $Cli config --client codex --project $Project --engine $Engine --apply` | `.codex/config.toml` in a trusted project / 受信任工程 |

`created` means the file was written. `unchanged` means an exact match. On `conflict`, check `path` and `nextStep`. For an existing regular file, run the same command without `--apply` and merge only `cocos`. A linked destination requires a regular local path.

`created` 表示已创建，`unchanged` 表示内容逐字节一致。遇到 `conflict` 先核对 `path` 和 `nextStep`。若已有普通文件，去掉 `--apply` 重跑，手工合并 `cocos` 条目。若目录或文件指向链接，请选择实际的本地路径。

The client starts `mcp` over stdio. In Claude Code, run `claude mcp get cocos` from the project folder to check the entry. In Codex, use `/mcp`. Reopen the client after editing its config. [Codex MCP guide](https://developers.openai.com/codex/mcp)

客户端通过 stdio 启动 `mcp`。修改配置后重新打开客户端。在工程目录执行 `claude mcp get cocos` 可核对 Claude Code 条目，Codex 可用 `/mcp`。在对话中试一次只读请求。

> Call `cocos_status`. Report the project path, editor state and engine availability. Only read the current state.
>
> 调用 `cocos_status`，告诉我当前工程路径、编辑器状态和引擎可用性。只查询。

<a id="bundle"></a>

## Import an MCP bundle · 导入 MCPB

If your client accepts MCPB 0.3, provides Node.js 22+ and supports directory pickers, import the bundle and choose both folders. Use a trusted copy. The server can write files and loading project components can run code. [Download cocos-creator-mcp-kit.mcpb](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.3.0/cocos-creator-mcp-kit.mcpb) · [SHA-256](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.3.0/cocos-creator-mcp-kit.mcpb.sha256)

客户端支持 MCPB 0.3、目录选择和 Node.js 22+ 时，可直接导入上面的 `.mcpb`，选好两个目录即可启动。请先选可信工程的副本。服务能写文件，加载工程组件时可能运行脚本。

| Folder · 目录 | What to select · 选择依据 |
| --- | --- |
| `project` | Creator 3.8.8 project root with `package.json` and `assets` · 包含这两项的工程根目录 |
| `engine` | The folder containing `bin/.cache/dev/editor/loader.js` · Windows 示例为 `D:/Creator/3.8.8/resources/resources/3d/engine` |

Start with the read-only `cocos_status` request above. Check `daemon.projectDir` and `headless.available`. For the sample replays, editor bridge installation or a client that uses JSON/TOML, use the ZIP. [Full ZIP and checksums](https://github.com/iceiko/cocos-creator-mcp-kit/releases/tag/v0.3.0)

先用上面的 `cocos_status` 请求核对工程目录和引擎状态。复跑样例、安装编辑器桥或使用 JSON/TOML 配置的客户端，请下载完整 ZIP。导入后可在客户端的扩展设置里停用或移除该包。

Tested with the official MCPB SDK 2.1.2 and Node.js 22.23.5 / 24.15.0 on Windows. The SDK expanded both paths and the server read a Prefab over stdio. Claude Desktop's graphical installer and bundled runtime still need a device test.

已在 Windows 用官方 MCPB SDK 2.1.2 和 Node.js 22.23.5、24.15.0 展开两个目录，通过 stdio 读回 Prefab。Claude Desktop 图形安装与内置运行时待实机验证。

<a id="upgrade"></a>

## Upgrade from v0.1.0 or v0.2.0 · 升级已有工程

1. Finish active jobs and close the client connection. Unpack the new ZIP in a fresh folder and set `$Cli` to the new CLI path. 等待运行中的任务结束并断开客户端。把新版 ZIP 解压到新目录，更新 `$Cli`。
2. The client entry is still `cocos`. Run `config` without `--apply` and update its absolute paths in the existing file. For MCPB, disable the old bundle in the client before importing `cocos-creator-mcp-kit.mcpb`. 客户端条目仍叫 `cocos`。执行不带 `--apply` 的 `config`，在已有配置中更新绝对路径。MCPB 已更名，先在客户端停用旧包再导入新版。
3. All ten v0.1.0 bridge files are compatible. Run `doctor` and keep a bridge marked `installed`. Reconnect and check `cocos_status`. 旧桥的 10 个文件均兼容。执行 `doctor`，`bridge.state` 为 `installed` 时可继续使用。重新连接后用 `cocos_status` 确认工程和连接状态。

<a id="bridge"></a>

## Editor bridge · 编辑器桥

Preview the files first. `--apply` installs `extensions/cocos-client-mcp-bridge` in the selected project. Repeating an identical installation returns `changed: false`. The installer stops on local changes or conflicting files.

先预览文件清单，核对工程路径。加 `--apply` 后安装到该工程的 `extensions/cocos-client-mcp-bridge`。重复安装相同内容返回 `changed: false`。遇到已有改动或同名冲突会停止。

```powershell
node $Cli install-bridge --project $Project
node $Cli install-bridge --project $Project --apply
```

Open or reload the project in Creator. Enable **Cocos Creator MCP Bridge** in **Extension Manager**. Check `editor.state` for `online`. Read `sceneReady` and `dirty` before editing an open scene.

打开或重新加载工程，在 Creator **扩展管理器** 中启用 **Cocos Creator MCP Bridge**。运行下列查询，确认 `editor.state` 为 `online`。编辑当前场景前查看 `sceneReady` 和 `dirty`。

```powershell
node $Cli status --project $Project
node $Cli call cocos_query '{"kind":"scene"}' --project $Project
node $Cli call cocos_query '{"kind":"tree","limit":20}' --project $Project
```

<a id="commands"></a>

## Everyday commands · 日常命令

`call` takes a tool name and one JSON object. Pass the same object as the tool arguments in an MCP client. Include `--project` when switching projects. When omitted, the CLI first checks the working directory, then the project containing the CLI.

`call` 接工具名和一个 JSON 对象。在 MCP 客户端中把同一对象作为工具参数。切换工程时建议明确写 `--project`。省略时优先使用当前工作目录的 Creator 工程，其次使用工具所在的工程。

**Inspect a saved Prefab · 读取已保存的 Prefab**

`kind: tree` and `kind: node` with `target` read the file from disk through the headless engine. Replace the example file and node paths with your own. Use the editor backend for files open in Creator.

`tree` 和 `node` 指定 `target` 后通过无头引擎读取磁盘文件。把示例路径替换成工程里的文件和节点名。Creator 正在打开的文件应通过编辑器后端修改。

```powershell
node $Cli call cocos_query '{"kind":"tree","target":"db://assets/Title.prefab"}' --project $Project
node $Cli call cocos_query '{"kind":"node","target":"db://assets/Title.prefab","node":"Title/Badge","components":["cc.Label"]}' --project $Project
node $Cli call cocos_query '{"kind":"check","target":"db://assets/Title.prefab"}' --project $Project
```

`check` reports missing scripts, missing assets and whether re-saving would change the file. For a tested edit and independent byte comparison, follow the [demo](proof.md).

`check` 检查缺失脚本、缺失资源和回存差异。修改演示与独立逐字节验收见[示例说明](proof.md)。

**Project notes · 工程笔记**

`rules` reads the project's root `AGENTS.md`. `note_write` creates or replaces `.cocos-mcp/notes/<name>.md`. Names use lowercase letters, digits and hyphens. Use `read` with the topic returned by `topics`.

`rules` 读取工程根目录的 `AGENTS.md`。`note_write` 会创建或替换 `.cocos-mcp/notes/<name>.md`。名称可用小写英文、数字和连字符。用 `topics` 查看条目，再把 `topic` 交给 `read`。

```powershell
node $Cli call cocos_knowledge '{"op":"rules"}' --project $Project
node $Cli call cocos_knowledge '{"op":"topics"}' --project $Project
node $Cli call cocos_knowledge '{"op":"search","params":{"query":"Prefab"}}' --project $Project
```

**Jobs and logs · 任务与日志**

A call returning `status: running` is still active. Poll its `jobId` before retrying a write. Log sources are `editor`, `compile`, `calls`, `daemon` and `headless`.

若返回 `status: running`，先用原 `jobId` 查结果，避免重复提交写入。可选日志源为 `editor`、`compile`、`calls`、`daemon`、`headless`。

```powershell
node $Cli call cocos_job '{"action":"list"}' --project $Project
node $Cli call cocos_job '{"action":"wait","jobId":"REPLACE_WITH_JOB_ID"}' --project $Project
node $Cli call cocos_logs '{"source":"compile","level":"error","limit":10}' --project $Project
```

**Stop and disable · 退出和停用**

Close the MCP client connection and let running jobs finish. Disable **Cocos Creator MCP Bridge** in the project's Extension Manager to disconnect Creator. Use `stop` to shut down the shared project daemon. A second `stop` can confirm `no daemon running`. `status` starts it again. To disconnect permanently, remove this project's `cocos` entry from the client configuration.

关闭客户端连接，等进行中的任务完成。在工程扩展管理器停用 **Cocos Creator MCP Bridge** 可断开编辑器。`stop` 关闭该工程共享的守护进程。稍后再次执行 `stop`，可确认 `no daemon running`。执行 `status` 会重新启动进程。长期停用时再移除客户端配置里的 `cocos` 条目。

```powershell
node $Cli stop --project $Project
```

<a id="tools"></a>

## Tool reference · 工具清单

Eight core tools and eight domain tools are available by default. Use `{"op":"help"}` on a domain tool to see parameters and backends. MCP clients with resource support can read `cocos://guide/cocos_ui` or the equivalent URI for another domain.

默认提供 8 个核心工具和 8 个领域工具。领域工具用 `{"op":"help"}` 查看操作、参数和后端。支持资源的 MCP 客户端还能读取 `cocos://guide/<工具名>`。

```powershell
node $Cli call cocos_ui '{"op":"help"}' --project $Project
node $Cli call cocos_editor '{"op":"preview_info"}' --project $Project
```

| Group · 分组 | Tool · 工具 | Purpose · 用途 |
| --- | --- | --- |
| `core` | `cocos_status`, `cocos_job` | Check state and jobs · 检查状态与任务 |
| `core` | `cocos_refresh`, `cocos_logs` | Refresh imports and inspect logs · 刷新资源与查日志 |
| `core` | `cocos_query`, `cocos_edit` | Inspect and edit nodes · 查询与批量编辑节点 |
| `core` | `cocos_asset`, `cocos_capture` | Manage assets and capture views · 管理资源与截图 |
| `editor` | `cocos_editor` | Project settings, preview, selection · 工程设置、预览和选中对象 |
| `scene` | `cocos_scene` | Scene and Prefab lifecycle, saved asset references via [asset_impact](workflows.md#skill) · 场景、预制体与资源引用 |
| `view` | `cocos_view` | Scene view and focus · 场景视图与定位 |
| `animation` | `cocos_animation` | Clips and animation mode · 动画片段与编辑模式 |
| `spine` | `cocos_spine` | Skeletons and sockets · 骨骼与挂点 |
| `text` | `cocos_text` | Find and edit text · 查找与修改文本 |
| `ui` | `cocos_ui` | Controls, layout and checks · 控件、布局与检查 |
| `knowledge` | `cocos_knowledge` | Project rules, component metadata and notes · 工程规则、组件信息和笔记 |

Set `COCOS_MCP_GROUPS=core,ui` or `COCOS_MCP_EXCLUDE_GROUPS=animation,spine` in the client entry's `env`, then reconnect. Core tools include writes. `cocos_exec` is disabled by default. Setting `COCOS_MCP_ALLOW_EXEC=1` enables direct JavaScript execution with local process privileges.

可在客户端条目的 `env` 里设置 `COCOS_MCP_GROUPS=core,ui` 或 `COCOS_MCP_EXCLUDE_GROUPS=animation,spine`，再重新连接。核心工具包含写操作。`cocos_exec` 默认关闭。设置 `COCOS_MCP_ALLOW_EXEC=1` 会允许使用本地进程权限直接执行 JavaScript。

<a id="trouble"></a>

For browser preview on the same computer, open `localUrl` from `cocos_editor` → `preview_info`. On narrow windows use Web Fullscreen in the device menu to see the complete sample. `platform` is a preference. To verify Game panel playback, check the panel and the current `[PreviewInEditor]` log entries.

同机预览时，使用 `cocos_editor` 的 `preview_info` 返回的 `localUrl`。侧边浏览器窗口窄时，打开机型菜单选择“网页全屏”可显示完整样例。`platform` 是偏好设置。确认编辑器内预览时，查看 Game 面板和本次的 `[PreviewInEditor]` 日志。

## Troubleshooting · 排错

| Symptom · 现象 | Next step · 处理 |
| --- | --- |
| `created`, but Codex cannot find `cocos` · 配置已创建，Codex 找不到服务 | Open the trusted project containing `.codex/config.toml`. Run `codex mcp list` in that directory, then check `/mcp` in a new CLI session. 在包含 `.codex/config.toml` 的受信任工程目录运行 `codex mcp list`，重开 CLI 会话后用 `/mcp` 核对服务。[Codex project configuration](https://developers.openai.com/codex/mcp#connect-codex-to-an-mcp-server) |
| `supported: false` | Check `--project` and `package.json` → `creator.version`. 核对工程根目录，确认版本为 3.8.8。 |
| `engine.available: false` | Check `loader.js`, then retry with `--engine`. Regenerate the client entry if it contains the old path. 核对加载器路径，用 `--engine` 重试，若客户端保留了旧路径则重新生成条目。 |
| `editor.state: offline` | Check `bridge.state`, enable the extension and reopen the selected project. 查看桥安装状态，启用扩展并重新打开目标工程。 |
| `bridge.state: conflict` | Review the listed file and local edits before changing the installation. 先核对提示的文件与本地改动。 |
| Missing project components · 项目组件缺失 | Open the project once in Creator, wait for compilation, then inspect compile errors. 在 Creator 打开工程，等编译完成后检查编译错误。 |
| Slow first `status` · 首次状态查询较慢 | `status` waits for the live bridge. Use `doctor` for local setup or `call cocos_status '{"live":false}'` for cached state. 在线检查会等桥重连。环境检查用 `doctor`，查询缓存状态可传 `live:false`。 |
