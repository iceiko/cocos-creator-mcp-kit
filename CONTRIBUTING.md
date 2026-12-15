# Contributing · 参与贡献

English and Chinese are both welcome. A reproducible example is a useful first contribution. For a suspected security issue, use the private reporting channel. [Security policy](SECURITY.md)

中英文都欢迎。第一次贡献可以从一个能复现问题的小例子开始。疑似安全漏洞请走私密渠道。[安全报告](SECURITY.md)

## Share a small example · 提交最小复现

1. Start with a blank project or a copy of a sample. Keep just the nodes, components and references involved.

   用空工程或示例副本，只保留相关节点、组件和引用。

2. Describe the action and what you saw. For an edit, include the result after saving and reopening if you checked it.

   写出操作、预期和实际结果。涉及写入时，若已保存并重开，请附上重开后的现象。

3. Open an issue in **Issues → New issue**. Share versions and the smallest relevant excerpt. Remove credentials, names, local paths, private assets and company data from text and screenshots.

   在 **Issues → New issue** 中选表单，填写版本和最短相关片段。删去文字和截图中的凭据、个人信息、本机路径、私有资源和公司数据。

For example, two buttons share a name. Change only `Shop/Buy` to “Pay”. After reopening, check both `Shop/Buy` and `Gift/Buy`. A short description of which label changed is enough to start investigating.

例如两个按钮同名，只把 `Shop/Buy` 的文字改为“付款”。重开后分别查看 `Shop/Buy` 和 `Gift/Buy`。写清哪个按钮的文字变了，就有了排查起点。

## Check a change · 验证改动

From the repository root with Node.js 22 or 24, run the following commands.

在仓库根目录使用 Node.js 22 或 24 执行以下命令。

```sh
npm ci
npm test
npm run check:serializer
```

Tests that need a local engine may skip. To run them, set `COCOS_MCP_ENGINE_ROOT` to your Creator 3.8.8 engine directory before `npm test`. For serializer changes, edit the source under `tools/cocos-cli-vendor/` and regenerate the bundle with `node tools/cocos-cli-vendor/build.mjs`.

缺少本机引擎时，相关测试可能跳过。要跑这些测试，在 `npm test` 前把 `COCOS_MCP_ENGINE_ROOT` 指向 Creator 3.8.8 引擎目录。修改序列化器时，编辑 `tools/cocos-cli-vendor/` 下的源文件，运行 `node tools/cocos-cli-vendor/build.mjs` 重新打包。

Keep the pull request focused on one outcome. A regression test or a short before/after example helps review. Report skipped checks and any Creator UI or browser preview checks separately.

每个 PR 聚焦一个结果。回归测试或简短的前后对照有助于审阅。请分别写明跳过的测试、Creator 界面验证和浏览器预览结果。
