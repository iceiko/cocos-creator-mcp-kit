# Cocos Creator MCP Kit

[English](README.md) · [交互演示](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=zh) · [让 AI 帮我接入](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=zh#connect) · [下载 ZIP](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.3.0/cocos-creator-mcp-kit-0.3.0.zip) · [11 个日常开发场景](docs/workflows.md)

**用 Codex、Claude Code 或 Cursor 开发 Cocos Creator 游戏。** 让 AI 帮你找出哪些场景引用了某张图，定位界面出错的节点和组件，改动画曲线，查编译报错，再到预览里看效果。

[![Cloud Rail 游戏相机实拍与 CameraPan.anim 的三个采样位置，点击查看各项任务实测](docs/media/kit.jpg)](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=zh#tasks)

本地 MCP 服务和命令行工具，适用于 **Cocos Creator 3.8.8** 和 **Node.js 22+**。社区独立项目 · [26 秒中文演示](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.2.0/cocos-creator-mcp-kit-v0.2.0-zh.webm) · [MIT](LICENSE) · [持续集成](https://github.com/iceiko/cocos-creator-mcp-kit/actions/workflows/ci.yml)

## 换了这张图，哪些场景要测？

[打开资源引用查询](https://iceiko.github.io/cocos-creator-mcp-kit/impact.html?lang=zh)。从 `cloud-rail.png` 找到 `Board.prefab`，再定位到 `CloudRail.scene` 里的 `Canvas/Board`。选自己的 `assets` 目录也能查，文件只在浏览器内处理。实例覆盖和脚本动态加载还要单独复核。

想在编程助手里随时查，可以用 GitHub CLI 把 **Cocos Asset Impact** 技能装进当前工程。`--agent` 选 `codex`、`claude-code` 或 `cursor`。只需 Node.js 就能查已保存的文件。[技能和命令行用法](docs/workflows.md#skill)

```sh
gh skill install iceiko/cocos-creator-mcp-kit cocos-asset-impact --agent codex --scope project --pin v0.3.0
```

## 先在样例里试一次

下载并解压 [v0.3.0 ZIP](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.3.0/cocos-creator-mcp-kit-0.3.0.zip)，在解压目录执行下面的命令。把引擎路径换成自己电脑上的目录。准备好 Node.js 和本机 Creator 引擎就能跑，AI 客户端可以稍后接入。[查找引擎目录](docs/usage.md#setup) · [校验文件](https://github.com/iceiko/cocos-creator-mcp-kit/releases/tag/v0.3.0)

```sh
node scripts/project-tour.js --lang zh --engine "D:/Creator/3.8.8/resources/resources/3d/engine"
```

导览通过 stdio 调用本机 MCP 服务，在 Cloud Rail 临时副本里操作，最后核对 8 个原文件的 SHA-256。[完整验收记录](docs/proof.md#tour)

| 任务 | 你能核对的结果 |
| --- | --- |
| 读场景树 | 14 个节点，找到 `Canvas/Camera` 和关联源 Prefab 的 `Board` 实例 |
| 创建并采样 30 fps 的动画 | `CameraPan.anim` 第 0、15、30 帧的 x 分别为 0、90、120 |
| 把第 15 帧的位置写入场景 | 试跑写入 0 个文件。保存后启动新进程，读回相机 x = 90 |
| 找出 `NEW`，检查回存 | 场景和 Prefab 共命中 4 条文案路径，两个文件都通过回存检查 |

## 接入你正在用的 AI 编程助手

**让 AI 帮你配置。** 用编程助手打开可信工程副本，点下面的客户端链接，查看并复制接入指令。它会请 AI 检查引擎版本、核对发行包摘要，在配置缺失时创建文件。已有配置时只给出合并建议。[Codex](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=zh&client=codex#connect) · [Claude Code](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=zh&client=claude#connect) · [Cursor](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=zh&client=cursor#connect)

### 手动接入

**1. 选一个可信工程的副本。** 把解压后的工具放在固定位置，替换工程和引擎路径。在工具目录运行下面的命令，`--client` 可选 `codex`、`claude`、`cursor`。

```sh
node tools/cocos-mcp/cli.js config --client codex --project "D:/Games/My Project" --engine "D:/Creator/3.8.8/resources/resources/3d/engine" --apply
```

命令会在工程内创建对应配置，依次是 `.codex/config.toml`、`.mcp.json`、`.cursor/mcp.json`，服务名为 `cocos`。已有配置内容不同时会返回 `conflict` 并保留原文件。去掉 `--apply` 可以拿到配置片段，手工合并。[客户端接入](docs/usage.md#clients) · [MCPB 安装包](docs/usage.md#bundle) · [旧版升级](docs/usage.md#upgrade)

**2. 选择 Creator 的使用方式。** 工程关闭时，本机引擎可以直接处理已保存的文件。要操作编辑器里打开的场景、读取未保存的修改或启动预览，先用下面的命令查看编辑器桥安装清单。确认后加 `--apply` 再运行一次，重新打开工程，在扩展管理器中启用桥。[编辑器桥安装步骤](docs/usage.md#bridge)

```sh
node tools/cocos-mcp/cli.js install-bridge --project "D:/Games/My Project"
```

**3. 用 AI 客户端打开工程，重新加载 MCP。** Codex 在受信任工程内加载配置，可在 CLI 用 `/mcp` 查看。Claude Code 在工程目录运行 `claude mcp get cocos`。Cursor 在 MCP 设置里查找 `cocos`。把下面这段发给 AI，先查一次工程状态。

> 先调 `cocos_status`，带上 `live: true`，再调 `cocos_editor` 的 `project_info`。告诉我工程路径、Creator 版本和设计分辨率。如果编辑器在线，查当前场景、未保存的改动和相机节点路径。如果离线，列出已保存的场景。只读。

核对工程路径后再交给 AI 修改。Creator 正打开的内容走编辑器桥。`cocos_exec` 默认关闭，加载工程组件时仍可能执行工程代码。[接入排错](docs/usage.md#trouble) · [权限说明](SECURITY.md) · [可复制的 AI 协作指引](docs/agent-guide.md)

## 日常开发可以这样问

| 发给 AI 的任务 | 提问和 MCP 调用示例 |
| --- | --- |
| 哪个场景用了 `Board.prefab`？定位引用节点，再查它依赖的图片。 | [工程](docs/workflows.md#project) · [场景](docs/workflows.md#scene) · [资源](docs/workflows.md#assets) |
| 我刚改了脚本，Creator 重新编译了吗？帮我找到第一条报错和对应文件。 | [编译与日志](docs/workflows.md#compile) |
| 哪个按钮的触控区太小？这句文案还出现在哪些界面？ | [UI](docs/workflows.md#ui) · [文案](docs/workflows.md#text) |
| 动画过半时相机在哪？这个节点绑定的是哪份骨骼数据？ | [动画](docs/workflows.md#animation) · [Spine](docs/workflows.md#spine) |
| 分别检查浏览器预览和编辑器 Game 面板预览，截一张游戏相机画面。 | [预览](docs/workflows.md#preview) · [截图](docs/workflows.md#capture) |
| 只改车票角标，先把试跑结果给我看。保存后重开文件，核对车票和礼包两个角标。 | [试跑与保存](docs/workflows.md#verify) · [多人协作](docs/proof.md#concurrency) |

在样例工程里，编辑器桥定位到了 `Canvas/Board`，检查了 12 个 UI 节点，拿到一张 1200 × 800 的游戏相机截图。浏览器预览已连通，编辑器 Game 面板已验到启动日志。[编辑器实测](docs/proof.md#editor) · [工具清单](docs/usage.md#tools) · [Prefab 回归用例](https://github.com/iceiko/cocos-creator-mcp-kit/tree/main/bench)

## 告诉我们你的使用场景

你写代码时，最常切回 Creator 检查哪件事？用虚构的节点名举个例子，写下具体任务和判断做对了的办法就行。[提交工作场景](https://github.com/iceiko/cocos-creator-mcp-kit/issues/new?template=workflow.yml) · [参与贡献](CONTRIBUTING.md)

Cloud Rail 样例的背景插画由 AI 生成，场景、文字和 Prefab 在 Creator 中制作。序列化器包含来自 `cocos/cocos-cli` 的代码。[第三方声明](THIRD_PARTY_NOTICES.md) · [上游 MIT 许可](tools/cocos-cli-vendor/LICENSE) · [发布检查](docs/releasing.md)
