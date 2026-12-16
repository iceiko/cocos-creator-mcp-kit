# Cocos Creator MCP Kit

[English](README.md) · **[免安装试查图片引用](https://iceiko.github.io/cocos-creator-mcp-kit/zh/impact.html)** · [复制接入命令](https://iceiko.github.io/cocos-creator-mcp-kit/zh/#connect) · [下载 ZIP](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/cocos-creator-mcp-kit-0.5.1.zip) · [11 个日常开发场景](docs/workflows.md)

**用 Codex、Claude Code 或 Cursor 开发 Cocos Creator 游戏。** 让 AI 定位界面出错的节点和组件，改动画曲线，查编译报错，再到预览里看效果。

**换一张图，要回归哪个场景？** 样例从 `cloud-rail.png` 追到 `Board.prefab`，再到 `CloudRail.scene` 的 `Canvas/Board`。打开网页就能核对，自己的文件也在浏览器内处理。[试查样例](https://iceiko.github.io/cocos-creator-mcp-kit/zh/impact.html)

**先用公开样例试一次 MCP。** 准备 **Node.js 22+** 和常用编程助手，让它在 **Creator 3.8.8** 工程 Cloud Rail 里查背景图。Creator 可以保持关闭，查完展开核对答案。[试用 Cloud Rail](https://iceiko.github.io/cocos-creator-mcp-kit/zh/?project=sample#connect) · [VS Code Local 配置](docs/usage.md#vscode)

**在工程根目录接入。** 服务支持写入，请先进入可信工程副本里含 `assets/` 和 `package.json` 的目录。[选择 Codex、Claude Code 或 Cursor](https://iceiko.github.io/cocos-creator-mcp-kit/zh/#connect) · [权限说明](SECURITY.md)

```sh
npx --yes --ignore-scripts https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/kit.tgz connect --client codex --apply
```

用 Claude Code 或 Cursor 时，把 `codex` 换成 `claude` 或 `cursor`。命令运行 GitHub 发行包，把工具安装到 `~/.cocos-creator-mcp-kit/`，缺少客户端配置时新建。去掉 `--apply` 可预览。核对返回的工程名和分辨率，重开助手，让它再查一遍。[首次提问和已有配置处理](docs/usage.md#quick) · [连接打开的编辑器](https://iceiko.github.io/cocos-creator-mcp-kit/zh/#online)

[![Cloud Rail 游戏相机实拍与 CameraPan.anim 的三个采样位置，点击查看各项任务实测](docs/media/kit.jpg)](https://iceiko.github.io/cocos-creator-mcp-kit/zh/#tasks)

社区独立项目 · [交互演示](https://iceiko.github.io/cocos-creator-mcp-kit/zh/) · [26 秒中文演示](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.2.0/cocos-creator-mcp-kit-v0.2.0-zh.webm) · [MIT](LICENSE) · [持续集成](https://github.com/iceiko/cocos-creator-mcp-kit/actions/workflows/ci.yml)

## 用一张图试试

在网页点「预览回归清单」。样例中的检查项可以直接写进测试单。

- [ ] 打开 `CloudRail.scene`，找到 `Canvas/Board`。核对 `Board.prefab` 中 `Board` 节点的 `cc.Sprite._spriteFrame`，再看场景中的实例。

选择自己的 `assets` 目录可以在本地扫描。「复制 Markdown」会带上工程路径和节点名。「复制提问」默认只把所选资源路径和引用数量写进提问，勾选后最多附上 5 条引用路径。分享前请核对全文。

下载并解压发行包，在解压目录执行下面的命令。只需 Node.js 22+，预期得到 1 处直接引用、1 条间接路径。[v0.5.1 ZIP](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/cocos-creator-mcp-kit-0.5.1.zip) · [校验文件](https://github.com/iceiko/cocos-creator-mcp-kit/releases/tag/v0.5.1)

```sh
node skills/cocos-asset-impact/scripts/trace.cjs --project examples/cloud-rail --asset assets/cloud-rail.png
```

**提交前怎么查漏？** 重新生成 `.meta` 后，按新 UUID 可能查到 0 条，Prefab 里却还引用着旧 SpriteFrame。把路径换成自己的 Git 工程，对照 `HEAD` 和工作区生成回归清单。[让 AI 查本次改图](docs/workflows.md#review)

```sh
node skills/cocos-asset-impact/scripts/trace.cjs --project "D:/Games/My Project" --base HEAD --lang zh
```

日常换图可以把 **Cocos Asset Impact** 技能装进当前工程。使用支持 `gh skill` 的 GitHub CLI，`--agent` 选 `codex`、`claude-code` 或 `cursor`。[技能和命令行用法](docs/workflows.md#skill)

```sh
gh skill install iceiko/cocos-creator-mcp-kit cocos-asset-impact --agent codex --scope project --pin v0.5.1
```

## 接入你正在用的 AI 编程助手

用编程助手打开可信工程的副本，点客户端链接，把接入指令发给它。AI 会核对 ZIP 摘要和工程信息，缺少配置时新建文件。已有配置时只给合并建议。[Codex](https://iceiko.github.io/cocos-creator-mcp-kit/zh/?client=codex#connect) · [Claude Code](https://iceiko.github.io/cocos-creator-mcp-kit/zh/?client=claude#connect) · [Cursor](https://iceiko.github.io/cocos-creator-mcp-kit/zh/?client=cursor#connect)

也可以手动接入。将解压目录放在固定位置，替换工程路径后从解压目录运行。`--client` 选 `codex`、`claude`、`cursor`。只用 Node.js 就能查工程信息和已保存的资源引用。

```sh
node tools/cocos-mcp/cli.js doctor --project "D:/Games/My Project" --local
node tools/cocos-mcp/cli.js config --client codex --project "D:/Games/My Project" --apply
```

命令会创建 `.codex/config.toml`、`.mcp.json` 或 `.cursor/mcp.json`，服务名为 `cocos`。已有不同内容时会保留原文件并返回 `conflict`。去掉 `--apply` 可预览配置片段。[客户端接入](docs/usage.md#clients) · [MCPB 安装包](docs/usage.md#bundle) · [升级](docs/usage.md#upgrade)

重开客户端。Codex 在受信任工程内用 `/mcp` 核对服务，Claude Code 用 `claude mcp get cocos`，Cursor 在 MCP 设置里查找 `cocos`。把下面这段发给 AI。

> 只读。先调 `cocos_status {"live":false}`，核对 `daemon.projectDir` 与工程目录是否一致。路径不符就停下。一致时调 `cocos_editor {"op":"project_info"}`，告诉我工程路径、名称、Creator 版本和设计分辨率。

使用 `examples/cloud-rail` 副本时，应看到 `CloudRail`、`3.8.8` 和 `1200 × 800`。接着问 AI「用 `cocos_scene` 的 `asset_impact` 查 `assets/cloud-rail.png`，告诉我要回归哪些场景和节点。」服务运行日志保存在 `temp/cocos-mcp/`。

### 处理打开的场景和已保存的文件

- **操作打开的场景、检查 UI 和预览**需要编辑器桥。在同一个工程根目录运行下面的命令预览文件清单。核对路径后，加 `--apply` 再运行一次。在 Creator 重开工程，到扩展管理器启用 **Cocos Creator MCP Bridge**，再问 AI 当前打开的是哪个场景。[复制命令和提问](https://iceiko.github.io/cocos-creator-mcp-kit/zh/#online) · [使用 ZIP 安装](docs/usage.md#bridge)

  ```sh
  npx --yes --ignore-scripts https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/kit.tgz install-bridge --project .
  ```

- **编辑已关闭工程的场景和动画**需要本机引擎。在 `connect` 命令末尾加 `--engine "引擎目录"`。已有配置时，合并 `--apply` 后返回的 `cocos` 条目。加载组件时可能执行工程脚本。`cocos_exec` 默认关闭。[引擎配置](docs/usage.md#setup) · [排错](docs/usage.md#trouble) · [AI 协作指引](docs/agent-guide.md)

## 用本机引擎复跑示例工程

从解压目录运行，换成本机引擎路径。导览自带 MCP 客户端。[查找引擎目录](docs/usage.md#setup)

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

## 日常开发可以这样问

| 发给 AI 的任务 | 提问和 MCP 调用示例 |
| --- | --- |
| 哪个场景用了 `Board.prefab`？定位引用节点，再查它依赖的图片。 | [工程](docs/workflows.md#project) · [场景](docs/workflows.md#scene) · [资源](docs/workflows.md#assets) |
| 我刚改了脚本，Creator 重新编译了吗？帮我找到第一条报错和对应文件。 | [编译与日志](docs/workflows.md#compile) |
| 哪个按钮的触控区太小？这句文案还出现在哪些界面？ | [UI](docs/workflows.md#ui) · [文案](docs/workflows.md#text) |
| 动画过半时相机在哪？这个节点绑定的是哪份骨骼数据？ | [动画](docs/workflows.md#animation) · [Spine](docs/workflows.md#spine) |
| 分别检查浏览器预览和编辑器 Game 面板预览，截一张游戏相机画面。 | [预览](docs/workflows.md#preview) · [截图](docs/workflows.md#capture) |
| 只改车票角标，先把试跑结果给我看。保存后重开文件，核对车票和礼包两个角标。 | [试跑与保存](docs/workflows.md#verify) · [多人协作](docs/proof.md#concurrency) |

**动画在浏览器能播放，Game 面板里为什么没反应？** Creator 3.8.8 实测，`PREVIEW` 在浏览器里为 true，在 Game 面板里为 false。选好运行环境，复制对应的 TypeScript 判断，也可以让 AI 找出提前返回的那一行。[对照三种环境](https://iceiko.github.io/cocos-creator-mcp-kit/zh/preview.html)

在样例工程里，编辑器桥定位到了 `Canvas/Board`，检查了 12 个 UI 节点，拿到一张 1200 × 800 的游戏相机截图。浏览器和 Game 面板都显示了车票和礼盒角标。[Game 面板画面](docs/media/game-panel.jpg) · [编辑器实测](docs/proof.md#editor) · [工具清单](docs/usage.md#tools) · [Prefab 回归用例](https://github.com/iceiko/cocos-creator-mcp-kit/tree/main/bench)

## 告诉我们你的使用场景

你写代码时，最常切回 Creator 检查哪件事？用虚构的节点名举个例子，写下具体任务和判断做对了的办法就行。[提交工作场景](https://github.com/iceiko/cocos-creator-mcp-kit/issues/new?template=workflow.yml) · [参与贡献](CONTRIBUTING.md)

Cloud Rail 样例的背景插画由 AI 生成，场景、文字和 Prefab 在 Creator 中制作。序列化器包含来自 `cocos/cocos-cli` 的代码。[第三方声明](THIRD_PARTY_NOTICES.md) · [上游 MIT 许可](tools/cocos-cli-vendor/LICENSE) · [发布检查](docs/releasing.md)
