# Headless serializer for Cocos Creator 3.8.8

The runtime ZIP includes the compiled serializer and Prefab helpers. The headless backend loads the bundle and resolves `cc` and `cc/*` from your local Creator engine. [Runtime bundle](dist/cocos-cli-serializer.js) · [Setup guide](https://github.com/iceiko/cocos-creator-mcp-kit/blob/main/docs/usage.md)

The source comes from `cocos/cocos-cli`. Copyright (c) 2025 SUD. [Upstream commit cde05f0](https://github.com/cocos/cocos-cli/commit/cde05f0f57db6a9df7d0ae65e03875efa21a1432) · [MIT license](LICENSE)

## What changed

In the source checkout, `tools/cocos-cli-vendor/src/` preserves 75 upstream TypeScript paths. Each file starts with a comment identifying its source. The port normalizes line endings and adapts two serialization rules for Creator 3.8.8.

- Omit fields whose value is `undefined`. This matches how Creator saves `PrefabInfo.nestedPrefabInstanceRoots` on Prefabs with no nested instances.
- Preserve `__editorExtras__` when filtering internal keys. This retains data for components whose scripts are temporarily missing.

Both changes carry a `[Creator 3.8.8]` comment in `src/core/engine/editor-extends/utils/serialize/parser.ts`. [Compare with the upstream parser](https://github.com/cocos/cocos-cli/blob/cde05f0f57db6a9df7d0ae65e03875efa21a1432/src/core/engine/editor-extends/utils/serialize/parser.ts)

`entry.ts` exports `EditorExtends` before the engine registers its classes. After startup, `loadPrefabTools()` loads the Prefab helpers that depend on `cc`. The five local adapters in `shims/` implement the subset of dependency APIs used by this bundle. `build.mjs` checks for unexpected `node_modules` inputs.

## Rebuild from the repository root

Check out the source revision matching your release. Run these commands from the folder containing `package-lock.json`.

```sh
npm ci
npm run check:serializer
```

To update the checked-in bundle after source changes, run these commands and review the diff.

```sh
node tools/cocos-cli-vendor/build.mjs
npm run check:serializer
npm test
```

Set `COCOS_MCP_ENGINE_ROOT` to the local Creator 3.8.8 engine directory to include the real-engine round-trip checks. Verify that the fixture tests ran in the test summary. When updating the upstream revision, compare every source path with the pinned tree, recheck the two parser changes, and include the upstream copyright and permission notice in every distribution. [Third-party notices](../../THIRD_PARTY_NOTICES.md)

## 中文说明

运行包已含编译好的序列化器与 Prefab 工具。适配层先注册 `EditorExtends`，再从本机 Creator 加载引擎和依赖 `cc` 的 Prefab 工具。两处 3.8.8 适配分别跳过值为 `undefined` 的字段，并保留缺失脚本需要的 `__editorExtras__`。[运行文件](dist/cocos-cli-serializer.js) · [使用说明](https://github.com/iceiko/cocos-creator-mcp-kit/blob/main/docs/usage.md)

同版本源码中的 `tools/cocos-cli-vendor/src/` 保留 75 个上游文件的路径，首行标明来源。在含 `package-lock.json` 的源码根目录执行上面的命令可核对或重建入库产物。设置 `COCOS_MCP_ENGINE_ROOT` 后，确认测试包含真实引擎的回存验证。分发源码或构建产物时请附上完整的上游版权与许可声明。[MIT 许可](LICENSE)
