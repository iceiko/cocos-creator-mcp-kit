# Security reports · 安全报告

## Trust and permissions · 使用权限

Use a trusted project, engine installation and MCP client. The headless backend loads the project's compiled scripts to register components. Creator can run imported scripts and extensions under your local user account. Review generated changes in a disposable copy or version control.

只连接可信的工程、引擎和 MCP 客户端。无头后端注册组件时会加载工程已编译的脚本。Creator 可用当前用户权限运行导入的脚本与扩展。请在工程副本或版本控制中核对改动。

The quick command uses npx to download and run `kit.tgz` from a versioned GitHub release. `--ignore-scripts` disables npm lifecycle scripts. The selected CLI still executes with your account permissions. To verify a download before execution, compare the ZIP with its published SHA-256 and use the extracted CLI. `connect --apply` installs into `~/.cocos-creator-mcp-kit/` and creates the selected project config if absent. Check the paths locally before sharing a configuration.

快捷命令通过 npx 下载并运行 GitHub 指定版本的 `kit.tgz`。`--ignore-scripts` 关闭 npm 生命周期脚本，指定的 CLI 仍以当前账号权限执行。如需在执行前验证下载内容，可核对 ZIP 的 SHA-256 后再解压运行。`connect --apply` 安装到 `~/.cocos-creator-mcp-kit/`，按需新建所选客户端的工程配置。分享配置前请检查本机路径。

`asset_review` with `base` and the skill's `--base` run local Git commands in the selected repository. Use a trusted Git installation and checkout. A checklist can include commit IDs, project paths, node names and component fields from either revision. Review it before pasting into a chat, issue or PR.

`asset_review` 的 `base` 参数和技能的 `--base` 选项会在选定仓库运行本地 Git 命令。请使用可信的 Git 和工程副本。清单可能包含两个版本的提交号、工程路径、节点名和组件字段。粘贴到对话、工单或 PR 前请核对内容。

- `cocos_exec` accepts JavaScript directly. It is disabled by default. Set `COCOS_MCP_ALLOW_EXEC=1` only in the client that needs this ability. Restart that client after changing its settings. Check `cocos_status.execEnabled` and `cocos_status.toolGroups` in the same session.
- `cocos_exec` 直接接受 JavaScript，默认关闭。只在需要的客户端设置 `COCOS_MCP_ALLOW_EXEC=1`，重启该客户端后，在同一会话核对 `cocos_status.execEnabled` 和 `cocos_status.toolGroups`。
- Domain operations take structured parameters. `cocos_scene` can invoke an existing component method, `cocos_ui` can attach a project script, and `cocos_asset` can create or import text assets including scripts. `cocos_refresh` may trigger recompilation. These changes can run project code even with `execEnabled` set to `false`.
- 领域工具接收结构化参数。`cocos_scene` 能调用已有组件方法，`cocos_ui` 能挂载工程脚本，`cocos_asset` 能创建或导入包含脚本的文本资源。`cocos_refresh` 可能触发重新编译。即使 `execEnabled` 为 `false`，这些操作也可能运行工程代码。
- `COCOS_MCP_GROUPS` and `COCOS_MCP_EXCLUDE_GROUPS` select domain tools for one client. The core group always includes editing operations. Clients using the same project share one local daemon, project files and editor state. Tool visibility is a client preference. Use OS account or workspace isolation when you need a separate trust boundary.
- `COCOS_MCP_GROUPS` 和 `COCOS_MCP_EXCLUDE_GROUPS` 为每个客户端选择领域工具。核心组始终包含编辑操作。同一工程的客户端共享本地守护进程、工程文件和编辑器状态。工具可见性由客户端配置，独立的权限边界可通过系统账号或工作区隔离实现。

Project notes live under `.cocos-mcp/notes/`. Review notes before sharing them with teammates. The project's `AGENTS.md`, available tool results, logs, screenshots and notes may reach your chosen MCP client and its model provider. Check the client's data settings before working with sensitive projects.

项目笔记保存在 `.cocos-mcp/notes/`，提交给团队前请检查内容。工程的 `AGENTS.md`、工具返回值、日志、截图和笔记可能经 MCP 客户端传给其模型服务。处理敏感工程前请检查客户端的数据设置。

## Private reports · 私密报告

Use GitHub's **Security → Report a vulnerability** on this repository for suspected vulnerabilities. Keep sensitive details in that private report. [GitHub private reporting guide](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)

疑似漏洞请在本仓库的 **Security → Report a vulnerability** 中私密提交。漏洞细节仅填写在私密报告中。[GitHub 私密报告说明](https://docs.github.com/zh/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)

Include the affected version or commit, OS, Node.js and Creator versions, and how you used the tool. Describe the impact, expected permissions and smallest reproducible steps in a disposable sample. For example, tell us whether the editor was open and which project you intended to edit.

请写明受影响的版本或提交、系统、Node.js 和 Creator 版本、调用方式、影响和预期权限。用一次性示例说明最短复现步骤。比如编辑器是否打开，原本打算操作哪个项目。

Replace real credentials, tokens, personal paths, private URLs and project data with dummy values. Check screenshots and log excerpts for the same information. If a credential was exposed, revoke or rotate it with the provider.

把真实凭据、令牌、个人路径、内部地址和工程数据换成示例值。截图与日志片段也请脱敏。凭据如已泄露，请在对应服务撤销或更换。
