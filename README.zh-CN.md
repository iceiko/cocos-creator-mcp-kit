# Prefab Proof · Cocos Creator MCP

[English](README.md) · **[在线对照改稿](https://iceiko.github.io/cocos-mcp-prefab-proof/?lang=zh)** · **[下载 ZIP · 7.0 MB](https://github.com/iceiko/cocos-mcp-prefab-proof/releases/download/v0.1.0/cocos-mcp-prefab-proof-0.1.0.zip)** · [接入客户端](docs/usage.md#clients) · [工具清单](docs/usage.md#tools) · [MIT 许可](LICENSE)

**两个角标都写着 NEW，车票打折了，只改左边那个。** 两个节点都叫 `Badge`，都在场景引用的同一个 Prefab 里。AI 改完后，怎么确认它改对了？

| 改前 · 车票和礼包都在上新 | 改后 · 车票打折，礼包继续上新 |
| --- | --- |
| [![Creator 实拍，车票和礼包均为绿色 NEW](docs/media/before.png)](docs/media/before.png) | [![Creator 实拍，车票变成金色 SALE，礼包仍为绿色 NEW](docs/media/after.png)](docs/media/after.png) |

Prefab Proof 是给 **Cocos Creator 3.8.8** 用的本地 MCP 服务和命令行工具。可以查场景、按路径改节点、试跑一组修改，再核对保存结果。上图来自 Creator 游戏相机，工程随包提供。[打开 Cloud Rail 样例](examples/cloud-rail) · [观看 15 秒改稿对照](https://github.com/iceiko/cocos-mcp-prefab-proof/releases/download/v0.1.0/cloud-rail-15s.webm)

## 亲手跑一遍图里的修改

**第一次用，下载 ZIP。** 包里有两份演示、命令行工具和编辑器桥安装器。Codex、Claude Code、Cursor 都可以用这份包。已有工程，且客户端支持导入 MCPB 时，也可以[选两个目录直接接入](docs/usage.md#bundle)。[下载和校验文件](https://github.com/iceiko/cocos-mcp-prefab-proof/releases/tag/v0.1.0)

本机需要 **Node.js 22+** 和 **Creator 3.8.8**。演示自带序列化器，免装 npm 依赖，免配 AI 账号。在解压目录执行下面的命令，把示例路径换成包含 `bin/.cache/dev/editor/loader.js` 的引擎目录。

```sh
node scripts/cloud-rail.js --engine "D:/Creator/3.8.8/resources/resources/3d/engine"
```

脚本在临时副本里修改 `Board/Tickets/Badge`，重启工程守护进程，再从 `CloudRail.scene` 中的实例读回结果。最后反向修改，核对 8 个项目文件的 SHA-256。终端会输出 JSON 报告。

| 核对项 | 保存后 | 恢复后 |
| --- | --- | --- |
| `Board/Tickets/Badge` | `SALE` · `#ffbd39` | `NEW` · `#88eedb` |
| `Board/Gifts/Badge` | `NEW` · `#88eedb` | `NEW` · `#88eedb` |
| 变动文件 | `assets/Board.prefab` | 0 个 |

涉及排版时，用 Creator 打开样例副本看画面。我们实测发现，编辑器会按 `SALE` 重新测量文字宽度，无头保存则保留了 `NEW` 的原始宽度。[宽度实测和编辑器复跑步骤](docs/proof.md#layout)

**如果场景里的实例被顺手挪了一个单位，你的工具能发现吗？** 让两个工具各做一次同一份改稿，交给独立的 Node.js 脚本核对文件和实例覆盖。[从源码运行两道 Prefab 改稿题](https://github.com/iceiko/cocos-mcp-prefab-proof/tree/main/bench)

## 故意给一个错误节点

```sh
node scripts/demo.js --lang zh --engine "D:/Creator/3.8.8/resources/resources/3d/engine"
```

第二份样例通过 stdio 调用 MCP。一组操作里有一个节点写错时，9 个资源文件都应保持原值。脚本随后试跑正确修改，保存，启动新进程读回，再由独立的 Node 脚本验收。加 `--keep-edited` 可保留改后的副本，终端会给出单独校验的命令。[查看验收器源码](scripts/verify.js)

## 接入自己的工程

建议先选可信的工程副本。两份演示只需本机引擎和包内工具，开发时再接入 AI 客户端。

```sh
node tools/cocos-mcp/cli.js doctor --project "D:/Games/My Project" --engine "D:/Creator/3.8.8/resources/resources/3d/engine"
node tools/cocos-mcp/cli.js config --client claude --project "D:/Games/My Project" --engine "D:/Creator/3.8.8/resources/resources/3d/engine"
```

`--client` 可选 `claude`、`cursor` 或 `codex`。把生成的条目合并到客户端配置里。操作 Creator 打开的场景时，先用 `install-bridge` 查看安装清单，确认后加 `--apply` 安装。[接入、退出与排错](docs/usage.md)

> 查一下场景树，把两个角标的完整路径列给我。只试改车票角标。先展示改动，等我确认后再保存。

编辑器桥用于当前场景、未保存状态和截图。关闭工程后，无头后端可以直接读取已保存的文件。一个工程的多次请求可以复用同一个守护进程和引擎。`cocos_exec` 需要显式开启。加载项目组件时可能执行脚本，请使用可信工程和客户端。[安全与权限](SECURITY.md)

## 有更难改的 Prefab？

欢迎提交一个最小复现。附上目标节点、允许修改的内容，以及重开后的实际结果。维护者可据此补充回归用例。[提交工作场景](https://github.com/iceiko/cocos-mcp-prefab-proof/issues/new?template=workflow.yml) · [参与贡献](CONTRIBUTING.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [发行校验](docs/releasing.md)

代码、文档和示例工程采用 [MIT 许可](LICENSE)。Cloud Rail 底图为本示例使用 AI 生成，文字、场景和 Prefab 在 Creator 内制作。序列化器包含 `cocos/cocos-cli` 的代码，保留其 [MIT 许可及署名](tools/cocos-cli-vendor/LICENSE)。
