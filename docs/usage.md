# Cocos Creator MCP Kit · Setup and usage · 接入与使用

**Cocos Creator 3.8.8 · Node.js 22+**

[v0.5.1 ZIP](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/cocos-creator-mcp-kit-0.5.1.zip) · [SHA-256](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/cocos-creator-mcp-kit-0.5.1.zip.sha256) · [Project tour · 工程导览](proof.md#tour) · [Daily workflows · 日常开发](workflows.md)

[Setup · 环境](#setup) · [Clients · 客户端](#clients) · [VS Code Local](#vscode) · [MCPB](#bundle) · [Upgrade · 升级](#upgrade) · [Editor bridge · 编辑器桥](#bridge) · [Commands · 命令](#commands) · [Tools · 工具](#tools) · [Troubleshooting · 排错](#trouble)

## Try Cloud Rail first · 先用样例试一次

Use Node.js 22+ and your assistant to trace a background image in a real Creator project. This query reads the saved files with Creator closed. [Choose your assistant and copy the prompt](https://iceiko.github.io/cocos-creator-mcp-kit/?project=sample#connect)

准备 Node.js 22+ 和编程助手，让 AI 在真实工程里查游戏背景图。查询只读已保存的文件，Creator 可以保持关闭。[选择助手并复制提问](https://iceiko.github.io/cocos-creator-mcp-kit/zh/?project=sample#connect)

1. Extract the release ZIP into a new folder. Keep that folder for the duration of the trial. 把发行 ZIP 解压到新目录，试用期间保留该目录。
2. Run the command below next to `tools/` and `examples/`. Choose `codex`, `claude` or `cursor`. 在解压根目录执行下方命令，按助手替换 `--client` 后的值。命令会写入样例工程的客户端配置。
3. Open **`examples/cloud-rail`** in your assistant. Review the paths and approve `cocos` for that sample. 用编程助手打开这个子目录，核对路径，批准样例的 `cocos` 服务。

```sh
node tools/cocos-mcp/cli.js config --client codex --project examples/cloud-rail --apply
```

<a id="sample-prompt"></a>

> Read only. Use `cocos_status {"live":false}` to confirm `daemon.projectDir` matches the open sample. Stop on a mismatch. Use `cocos_editor` with `project_info`, then `cocos_scene` with `asset_impact` for `assets/cloud-rail.png`. Which scene and node should I retest? Show the component field and the source Prefab.

> 只读。先调 `cocos_status {"live":false}`，核对 `daemon.projectDir` 与打开的样例目录。路径不符就停下。用 `cocos_editor` 的 `project_info` 查工程，再用 `cocos_scene` 的 `asset_impact` 查 `assets/cloud-rail.png`。换图后回归哪个场景和节点？给出组件字段和来源预制体。

<details>
<summary>Check your result · 核对答案</summary>

`CloudRail` · Creator 3.8.8 · 1200 × 800

`cloud-rail.png` → `Board.prefab` (`cc.Sprite._spriteFrame`) → `CloudRail.scene` (`Canvas/Board`)

The MCP server records local logs under `examples/cloud-rail/temp/cocos-mcp/`. 样例的 MCP 日志保存在该目录中。

</details>

<a id="quick"></a>

## Connect from the game folder · 在游戏工程里接入

With Node.js 22+ and npx, open a terminal at the root of a trusted Creator 3.8.8 project, beside `assets/` and `package.json`. Choose one client. Replace `codex` with `claude` for Claude Code or `cursor` for Cursor. The command runs this GitHub release under your local account. For a preview of the installation paths and entry, omit `--apply`.

准备 Node.js 22+ 和 npx，在可信的 Creator 3.8.8 工程根目录打开终端，和 `assets/`、`package.json` 同级。按客户端选用 `codex`、`claude` 或 `cursor`。命令将用当前账号运行 GitHub 发行包。去掉 `--apply` 可以先查看安装路径和配置条目。

```sh
npx --yes --ignore-scripts https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/kit.tgz connect --client codex --apply
```

`connect` uses the current directory by default. Add `--project "D:/Games/My Project"` to select a different game. With `--apply` it copies the runtime to `~/.cocos-creator-mcp-kit/<version>-<digest>/`, checks the project with that copy, then creates the client file if missing. Subsequent client launches use the installed Node and Kit paths. Keep those paths local to your machine.

`connect` 默认选当前目录。可加 `--project "D:/Games/My Project"` 指定其他工程。`--apply` 把运行文件安装到 `~/.cocos-creator-mcp-kit/<版本>-<摘要>/`，用安装后的程序读取工程，再按需创建客户端配置。后续启动使用本机 Node 和工具的固定路径。含本机绝对路径的配置适合在本地使用。

| Result · 结果 | What to do · 接下来做什么 |
| --- | --- |
| `preview` | Review `projectDir`, `runtime`, `path` and `entry`. 确认工程、安装目录、配置路径与条目，按需加 `--apply` 执行。 |
| `created` / `unchanged` | Check `name`, `creator` and `designResolution`. Reopen the project in your client and approve `cocos`. 新建或匹配现有配置成功。核对工程名、版本和设计分辨率，重开客户端并确认 `cocos`。 |
| `conflict` | The project file is preserved. If `entry` is present, run with `--apply` to install the runtime, then merge just the suggested `cocos` entry. 现有配置已保留。运行时已安装时，可手工合并 `entry` 中的 `cocos` 部分。检查 `nextStep` 了解具体原因。 |
| `error` | Check `nextStep` and the reported directory. 按提示检查工程位置、支持的版本和运行文件。 |

### Can my assistant see `cocos`? · 助手能看到 `cocos` 吗？

`created` confirms that Kit wrote the configuration. From the project folder, check your client’s status and review the Node, Kit and project paths before approving `cocos`.

`created` 表示配置已写入。在工程目录里检查客户端的连接状态，批准 `cocos` 前先核对 Node、Kit 和工程路径。

| Client · 客户端 | Check · 怎样确认连接 |
| --- | --- |
| Codex | Reopen the trusted project and enter `/mcp` in the CLI. If `cocos` is missing, check the project folder and `.codex/config.toml`. 重开受信任的工程，在 CLI 输入 `/mcp`。找不到 `cocos` 时核对工程目录和配置路径。 |
| Claude Code | Run `claude mcp get cocos`. For `Pending approval`, open Claude Code, approve the reviewed entry in `.mcp.json` and check again for `Connected`. 查询显示待批准时，重开 Claude Code，确认工程里的 `cocos` 服务，再查一次连接状态。 |
| Cursor | Reopen the workspace and check `cocos` in MCP settings. In Cursor CLI, `agent mcp list` may show `needs approval`. Review `.cursor/mcp.json`, run `agent mcp enable cocos` and check for `ready`. 重开工作区，查看 MCP 设置。用 Cursor CLI 时，待批准状态下先核对配置，再启用 `cocos` 并复查。 |

Ask your assistant to confirm the project. Cloud Rail reports `CloudRail`, `3.8.8` and `1200 × 800`. A missing resolution is reported as `null`.

让助手确认实际连接的工程。样例应返回 `CloudRail`、`3.8.8`、`1200 × 800`。缺少设计分辨率时返回 `null`。

> Read only. Call `cocos_status {"live":false}`. Verify `daemon.projectDir` against the project I opened. On a match, use `cocos_editor {"op":"project_info"}` to show the project name, Creator version and design resolution.

> 只读。调用 `cocos_status {"live":false}`，核对 `daemon.projectDir` 与当前工程。匹配后调 `cocos_editor {"op":"project_info"}`，给我工程名、Creator 版本和设计分辨率。

`npx` may cache a download even in preview mode. `--ignore-scripts` disables npm lifecycle scripts. To verify an archive before running it, use the ZIP below. For offline use, run the ZIP's CLI with `connect --client codex --project "D:/Games/My Project" --apply`.

预览时 npx 也会缓存下载包。`--ignore-scripts` 关闭 npm 生命周期脚本。需要在运行前校验文件时可使用下方的 ZIP。离线时在解压目录运行 `node tools/cocos-mcp/cli.js connect --client codex --project "D:/Games/My Project" --apply`。

<a id="setup"></a>

## Check your setup · 环境检查

Keep the extracted ZIP in a stable folder and run the PowerShell 7 examples there. Point `$Project` at a trusted copy of your game containing `package.json`. To practice, use the included `examples/cloud-rail` directory.

把 ZIP 解压到固定位置，在解压目录运行以下 PowerShell 7 命令。`$Project` 指向可信工程副本中含有 `package.json` 的根目录。也可以先试自带的 `examples/cloud-rail`。

```powershell
$Cli = (Resolve-Path './tools/cocos-mcp/cli.js').Path
$Project = 'D:/Games/My Project'
node $Cli doctor --project $Project --local
```

`doctor --local` reads the saved project files with Node.js alone. Exit code `0` confirms a Creator 3.8.8 project. Check `projectDir`, `name`, `creator` and `designResolution`. Cloud Rail reports `CloudRail`, `3.8.8`, `1200 × 800`. A missing resolution shows as `null`. Continue to [client setup](#clients) for project info and saved references.

`doctor --local` 只用 Node.js 读取工程文件，退出码 `0` 表示工程声明的 Creator 版本为 3.8.8。请核对 `projectDir`、`name`、`creator` 和 `designResolution`。样例应显示 `CloudRail`、`3.8.8` 和 `1200 × 800`，分辨率缺失时返回 `null`。要查工程信息和已保存的资源引用，接下来直接[接入客户端](#clients)。

**Optional engine for closed projects · 编辑已关闭工程时配置本机引擎**

Choose the engine folder that contains `bin/.cache/dev/editor/loader.js`. On Windows, look next to `CocosCreator.exe` under `resources/resources/3d/engine`.

选择包含 `bin/.cache/dev/editor/loader.js` 的引擎目录。Windows 下从 `CocosCreator.exe` 所在目录进入 `resources/resources/3d/engine`。

With npx, append `--engine "path/to/engine"` to the `connect` command. Preview first, then add `--apply`. If you see `conflict` with `entry`, merge the suggested `cocos` entry. The PowerShell examples below use the permanent ZIP folder.

使用 npx 时，在 `connect` 命令末尾加 `--engine "引擎目录"`。先预览，再加 `--apply`。若提示 `conflict` 并给出 `entry`，把其中的 `cocos` 条目合并到现有配置。下方 PowerShell 示例适用于固定的 ZIP 解压目录。

```powershell
$Engine = 'D:/Creator/3.8.8/resources/resources/3d/engine'
node $Cli doctor --project $Project --engine $Engine
node $Cli config --client codex --project $Project --engine $Engine
```

Use the client you chose below. Review the printed `cocos` entry and merge the engine setting into that entry. Reopen the client. For one PowerShell session, set `$env:COCOS_MCP_ENGINE_ROOT = $Engine`. A generated entry can inherit that path. Headless operations can load project scripts.

替换为下方选择的客户端，核对打印出的 `cocos` 条目，将引擎设置合并到该条目，重开客户端。当前 PowerShell 会话也可设置 `$env:COCOS_MCP_ENGINE_ROOT = $Engine`，生成配置时会带上这个路径。无头读写可能加载工程脚本。

`doctor` checks installed backends. Exit code `0` requires Creator 3.8.8 in the project and a detected engine or matching bridge. For live status, use `status` after enabling the [editor bridge](#bridge).

`doctor` 检查后端安装情况。退出码 `0` 表示工程版本为 3.8.8，并且找到了引擎或匹配的桥。启用[编辑器桥](#bridge)后用 `status` 查询在线状态。

Lookup order · 引擎查找顺序

`--engine` → `COCOS_MCP_ENGINE_ROOT` → Creator custom engine profile / 自定义引擎设置 → `<project>/engine-workspaces/cocos-3.8.8` → built-in engine beside `COCOS_CREATOR_EXECUTABLE` / 可执行文件旁的内置引擎。

<a id="clients"></a>

## Connect an AI client · 接入客户端

Use the setup prompt for your client or follow the terminal steps below. The prompt pins the published ZIP and SHA-256, then asks the agent to check your environment. Keep an existing configuration and merge just the proposed `cocos` entry. [Codex](https://iceiko.github.io/cocos-creator-mcp-kit/?client=codex#connect) · [Claude Code](https://iceiko.github.io/cocos-creator-mcp-kit/?client=claude#connect) · [Cursor](https://iceiko.github.io/cocos-creator-mcp-kit/?client=cursor#connect)

可以把接入指令发给 AI，也可以在终端按下文操作。指令附有正式版 ZIP 和 SHA-256，要求 AI 先核对环境。若已有配置，只合并它给出的 `cocos` 条目。[Codex](https://iceiko.github.io/cocos-creator-mcp-kit/zh/?client=codex#connect) · [Claude Code](https://iceiko.github.io/cocos-creator-mcp-kit/zh/?client=claude#connect) · [Cursor](https://iceiko.github.io/cocos-creator-mcp-kit/zh/?client=cursor#connect)

Choose one client. `config --apply` requires `--project` and creates the selected file with a `cocos` entry. Omit `--apply` to print the entry for manual merging. The server supports writes and records logs in `temp/cocos-mcp/`.

选择一个客户端。`config --apply` 需要明确传入 `--project`，在工程内新建对应配置文件，条目名为 `cocos`。省略 `--apply` 可打印条目供手工合并。服务支持写操作，运行日志记录在 `temp/cocos-mcp/`。

| Client · 客户端 | Command · 命令 | Project file · 工程配置 |
| --- | --- | --- |
| Cursor | `node $Cli config --client cursor --project $Project --apply` | `.cursor/mcp.json` |
| Claude Code | `node $Cli config --client claude --project $Project --apply` | `.mcp.json` |
| Codex | `node $Cli config --client codex --project $Project --apply` | `.codex/config.toml` in a trusted project / 受信任工程 |

`created` means the file was written. `unchanged` means an exact match. On `conflict`, check `path` and `nextStep`. For an existing regular file, run the same command without `--apply` and merge only `cocos`. A linked destination requires a regular local path.

`created` 表示已创建，`unchanged` 表示内容逐字节一致。遇到 `conflict` 先核对 `path` 和 `nextStep`。若已有普通文件，去掉 `--apply` 重跑，手工合并 `cocos` 条目。若目录或文件指向链接，请选择实际的本地路径。

The client starts `mcp` over stdio. Reopen the client after editing its config and check the connection with a read-only request. 客户端通过 stdio 启动 `mcp`。修改配置后重新打开客户端，用只读提问核对工程。[Client checks · 客户端检查](#quick) · [Codex MCP guide](https://developers.openai.com/codex/mcp)

> Read only. Call `cocos_status {"live":false}`. Stop if `daemon.projectDir` differs from the open project. Call `cocos_editor {"op":"project_info"}`. Report the path, name, Creator version and design resolution.
>
> 只读。调 `cocos_status {"live":false}`，核对 `daemon.projectDir`，与当前工程不符就停下。一致时调 `cocos_editor {"op":"project_info"}`，列出路径、名称、Creator 版本和设计分辨率。

In a Cloud Rail copy, try the next request. For your project substitute a saved asset path. Check dynamic loads, overrides and unsaved edits separately. [Asset workflows](workflows.md#assets)

在 Cloud Rail 副本里试下面的请求。换成自己的工程时，替换成实际资源路径。另行复核动态加载、实例覆盖和未保存的改动。[资源查询示例](workflows.md#assets)

```text
cocos_scene {"op":"asset_impact","params":{"asset":"assets/cloud-rail.png"}}
```

<a id="vscode"></a>

## VS Code Local · 在 VS Code 里试用 Cloud Rail

**VS Code 1.116.0 · Local · Node.js 22+**

Extract the full ZIP to a fresh folder. Creator can stay closed. Other versions and session types may read different configuration files.

把发行 ZIP 完整解压到新目录，Creator 可以关着。使用其他版本或会话时，先核对该会话读取的配置位置。[Download ZIP · 下载](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/cocos-creator-mcp-kit-0.5.1.zip) · [SHA-256](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/cocos-creator-mcp-kit-0.5.1.zip.sha256) · [Microsoft 配置说明](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) · [Test results · 实测记录](proof.md#vscode)

**Open the sample · 打开样例**

From the extracted folder run `code -n examples/cloud-rail`, or open **`examples/cloud-rail`** via **File → Open Folder**. Look for `assets/`, `settings/` and `package.json` at the top of Explorer.

在解压根目录运行 `code -n examples/cloud-rail`，或点 **文件 → 打开文件夹**，选 **`examples/cloud-rail`**。资源管理器顶层应有 `assets/`、`settings/` 和 `package.json`。

**Create `.vscode/mcp.json` · 新建工作区配置**

Create this file inside the sample. For an existing file, review it and merge only `cocos` into `servers`. The server can edit files. Review the paths and trust only a copy you control.

在样例目录中创建这个文件。若文件已存在，核对后只把 `cocos` 合并到 `servers`。服务支持写入，核对路径后只为可信副本授权。

```json
{
  "servers": {
    "cocos": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/../../tools/cocos-mcp/cli.js", "mcp", "--project", "${workspaceFolder}"]
    }
  }
}
```

Run **MCP: List Servers** from the Command Palette. Choose **cocos → Start Server** and check **Show Output** for `Discovered 16 tools`. If `cocos` is missing, check the folder you opened, `.vscode/mcp.json` and Workspace Trust. Check `node -v` in the integrated terminal if the server fails to start. Then ask your assistant to trace the background. [Read-only prompt and answer](#sample-prompt)

在命令面板运行 **MCP: List Servers**，选 **cocos → Start Server**，在 **Show Output** 中核对 `Discovered 16 tools`。找不到 `cocos` 时，核对打开的目录、`.vscode/mcp.json` 和工作区信任状态。启动失败时，在集成终端运行 `node -v` 核对环境。接着让助手查背景图，先确认 `daemon.projectDir` 指向 `examples/cloud-rail`。[只读提问与答案](#sample-prompt)

**Your own game · 换成自己的工程**

Open a trusted Creator 3.8.8 project folder. Replace only `args[0]` with the absolute path to the extracted `tools/cocos-mcp/cli.js`, such as `D:/Tools/kit/tools/cocos-mcp/cli.js`. Keep `--project` pointing at `${workspaceFolder}`. Confirm the project before editing. [Connect the editor](#bridge)

打开可信的 Creator 3.8.8 工程，把 `args[0]` 换成本机解压目录里 `tools/cocos-mcp/cli.js` 的绝对路径，例如 `D:/Tools/kit/tools/cocos-mcp/cli.js`。`--project` 后面保留 `${workspaceFolder}`。先核对工程，再让助手修改内容。[连接编辑器](#bridge)

<a id="bundle"></a>

## Import an MCP bundle · 导入 MCPB

If your client accepts MCPB 0.3, provides Node.js 22+ and supports directory pickers, import the bundle and choose both folders. Use a trusted copy. The server can write files and loading project components can run code. [Download cocos-creator-mcp-kit.mcpb](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/cocos-creator-mcp-kit.mcpb) · [SHA-256](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/cocos-creator-mcp-kit.mcpb.sha256)

客户端支持 MCPB 0.3、目录选择和 Node.js 22+ 时，可直接导入上面的 `.mcpb`，选好两个目录即可启动。请先选可信工程的副本。服务能写文件，加载工程组件时可能运行脚本。

| Folder · 目录 | What to select · 选择依据 |
| --- | --- |
| `project` | Creator 3.8.8 project root with `package.json` and `assets` · 包含这两项的工程根目录 |
| `engine` | The folder containing `bin/.cache/dev/editor/loader.js` · Windows 示例为 `D:/Creator/3.8.8/resources/resources/3d/engine` |

Start with the read-only `cocos_status` request above. Check `daemon.projectDir` and `headless.available`. Use the ZIP for sample replays. Both npx and the ZIP support [editor bridge installation](#bridge) and JSON/TOML configurations. [Full ZIP and checksums](https://github.com/iceiko/cocos-creator-mcp-kit/releases/tag/v0.5.1)

先用上面的 `cocos_status` 请求核对工程目录和引擎状态。复跑样例请下载完整 ZIP。安装编辑器桥和生成 JSON/TOML 配置均可用 npx 或 ZIP。导入后可在客户端的扩展设置里停用或移除该包。

Tested with the official MCPB SDK 2.1.2 and Node.js 22.23.5 / 24.15.0 on Windows. The SDK expanded both paths and the server read a Prefab over stdio. Claude Desktop's graphical installer and bundled runtime still need a device test.

已在 Windows 用官方 MCPB SDK 2.1.2 和 Node.js 22.23.5、24.15.0 展开两个目录，通过 stdio 读回 Prefab。Claude Desktop 图形安装与内置运行时待实机验证。

<a id="upgrade"></a>

## Upgrade an existing installation · 升级已有工程

For an installation made with `connect`, run the new version's command in the same project. A `conflict` with `entry` means the runtime is ready for manual merging after `--apply`. Update only the `cocos` entry. Keep the previous path for rollback. Other projects may use that version. To disconnect a project, remove its `cocos` entry and reopen the client.

通过 `connect` 安装时，在原工程运行新版本的接入命令。若 `--apply` 后出现 `conflict` 并给出 `entry`，说明新版运行文件已就绪。按建议更新 `cocos` 条目，记下旧路径以便回退。其他工程可能也在使用旧版。要断开某个工程，移除其 `cocos` 条目并重开客户端。

1. Finish active jobs and close the client connection. Unpack the new ZIP in a fresh folder and set `$Cli` to the new CLI path. 等待运行中的任务结束并断开客户端。把新版 ZIP 解压到新目录，更新 `$Cli`。
2. The client entry is still `cocos`. Run `config` without `--apply` and update its absolute paths in the existing file. For MCPB, disable the old bundle in the client before importing `cocos-creator-mcp-kit.mcpb`. 客户端条目仍叫 `cocos`。执行不带 `--apply` 的 `config`，在已有配置中更新绝对路径。MCPB 已更名，先在客户端停用旧包再导入新版。
3. All ten v0.1.0 bridge files are compatible. Run `doctor` and keep a bridge marked `installed`. Reconnect and check `cocos_status`. 旧桥的 10 个文件均兼容。执行 `doctor`，`bridge.state` 为 `installed` 时可继续使用。重新连接后用 `cocos_status` 确认工程和连接状态。

<a id="bridge"></a>

## Editor bridge · 编辑器桥

**Using npx · 在工程根目录运行**

Run this from the same trusted project as `connect`. Project info and saved references already work locally. Add the bridge when you want to inspect the active scene or start previews.

在执行 `connect` 的可信工程根目录运行。查工程信息和已保存的引用只需本地服务。想看当前打开的场景或启动预览时，再安装编辑器桥。

```sh
npx --yes --ignore-scripts https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/kit.tgz install-bridge --project .
```

Preview the files first. `--apply` installs `extensions/cocos-client-mcp-bridge` in the selected project. Repeating an identical installation returns `changed: false`. The installer stops on local changes or conflicting files.

先预览文件清单，核对工程路径。加 `--apply` 后安装到该工程的 `extensions/cocos-client-mcp-bridge`。重复安装相同内容返回 `changed: false`。遇到已有改动或同名冲突会停止。

**Using the ZIP · 使用解压包**

For PowerShell, set `$Cli` and `$Project` in the extracted folder. 用 PowerShell 时，先在解压目录设置 `$Cli` 和 `$Project`。[Setup · 环境检查](#setup)

```powershell
node $Cli install-bridge --project $Project
node $Cli install-bridge --project $Project --apply
```

**Ask your assistant · 让 AI 核对当前场景**

Reopen the project in Creator. Enable **Cocos Creator MCP Bridge** in **Extension Manager** and open a scene. `doctor` checks files. The live connection can come online while the asset database or scene is still loading. Wait for both before editing.

在 Creator 重开工程，到 **扩展管理器** 启用 **Cocos Creator MCP Bridge**，打开一个场景。`doctor` 检查安装文件。首次导入期间，桥可能已经在线，资源库和场景还在加载。等两项就绪后再操作。

> Read only. Call `cocos_status {"live":true}`. Verify `daemon.projectDir` matches this project and `editor.state` is `online`. Report `assetDbReady`, `sceneReady`, the current scene and `dirty`. Mark missing fields as unknown.

> 只读。调 `cocos_status {"live":true}`，核对 `daemon.projectDir` 指向当前工程、`editor.state` 为 `online`。报告 `assetDbReady`、`sceneReady`、场景名和未保存状态 `dirty`。缺失项标为未知。

**Check with the ZIP CLI · 用解压包内的 CLI 核对**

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
| `scene` | `cocos_scene` | Scenes, Prefabs, saved references and Git image reviews · 场景、预制体、资源引用和换图回归 [asset_impact](workflows.md#skill) · [asset_review](workflows.md#review) |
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
| `doctor` exits 1 with `supported: true` · 工程版本正确，后端检查未通过 | For project info and saved asset references, run `doctor --local` and continue to [client setup](#clients). For headless edits, check `loader.js` and add `--engine`. 查询工程和已保存引用时用 `doctor --local`，然后接入客户端。无头编辑时核对加载器路径，加上 `--engine`。 |
| `editor.state: offline` | Check `bridge.state`, enable the extension and reopen the selected project. 查看桥安装状态，启用扩展并重新打开目标工程。 |
| `editor_busy` with `retryable: false` and a process check error | Before saving offline, the daemon checks whether Creator has the project open. Check the client's PATH for PowerShell 7 (`pwsh.exe`) on Windows or `ps` on macOS/Linux. After a PATH change, finish active jobs, stop the project daemon and reopen the client. 离线保存前要确认工程是否已在 Creator 中打开。请检查客户端 PATH，Windows 需能运行 PowerShell 7 的 `pwsh.exe`，macOS 和 Linux 需能运行 `ps`。修改 PATH 后先等任务结束，再停止工程守护进程，重开客户端。 |
| `_npx` in a client entry or `MODULE_NOT_FOUND` after cache removal | Run `connect --client … --apply` from the project root and merge the returned `cocos` entry. 在工程根目录按上方接入命令重新安装，把 `entry` 中的 `cocos` 合并到客户端配置。 |
| `bridge.state: conflict` | Review the listed file and local edits before changing the installation. 先核对提示的文件与本地改动。 |
| Missing project components · 项目组件缺失 | Open the project once in Creator, wait for compilation, then inspect compile errors. 在 Creator 打开工程，等编译完成后检查编译错误。 |
| Slow first `status` · 首次状态查询较慢 | `status` waits for the live bridge. Use `doctor` for local setup or `call cocos_status '{"live":false}'` for cached state. 在线检查会等桥重连。环境检查用 `doctor`，查询缓存状态可传 `live:false`。 |
