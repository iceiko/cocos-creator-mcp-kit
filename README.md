# Prefab Proof · Cocos Creator MCP

[简体中文](README.zh-CN.md) · **[Compare the edit](https://iceiko.github.io/cocos-mcp-prefab-proof/?lang=en)** · **[Download ZIP · 7.0 MB](https://github.com/iceiko/cocos-mcp-prefab-proof/releases/download/v0.1.0/cocos-mcp-prefab-proof-0.1.0.zip)** · [Connect your client](docs/usage.md#clients) · [Tool reference](docs/usage.md#tools) · [MIT](LICENSE)

**Two badges say NEW. Put the rail pass on sale.** Both nodes are called `Badge`, and both live in a Prefab linked to a scene. Can your agent change the right one and prove it after a restart?

| Before · two new items | After · only the rail pass is on sale |
| --- | --- |
| [![Cloud Rail in Creator, with green NEW labels on both items](docs/media/before.png)](docs/media/before.png) | [![The rail pass now reads SALE in gold, and the gift box still reads NEW](docs/media/after.png)](docs/media/after.png) |

Prefab Proof is a local MCP server and CLI for **Cocos Creator 3.8.8**. Inspect scenes, edit nodes by path, dry-run a batch, and check the saved result. The two images above are Creator game-camera captures of the included [Cloud Rail project](examples/cloud-rail). [Watch the 15-second comparison](https://github.com/iceiko/cocos-mcp-prefab-proof/releases/download/v0.1.0/cloud-rail-15s.webm)

## Run the same edit

**First time here?** The ZIP includes both demos, the CLI and the editor bridge installer. Codex, Claude Code and Cursor can use the same folder. If your client imports MCP bundles and you already have a project, [choose two folders with MCPB](docs/usage.md#bundle) instead. [Downloads and checksums](https://github.com/iceiko/cocos-mcp-prefab-proof/releases/tag/v0.1.0)

Unzip and run this command from the package root with **Node.js 22+** and **Creator 3.8.8**. Replace the engine path with the folder containing `bin/.cache/dev/editor/loader.js`. Both demos run locally with the bundled serializer, without an AI account or `npm install`.

```sh
node scripts/cloud-rail.js --engine "D:/Creator/3.8.8/resources/resources/3d/engine"
```

The script makes a temporary copy, edits `Board/Tickets/Badge`, restarts the project daemon, then reads the linked instance in `CloudRail.scene`. It checks all eight project files and reverses the edit. The JSON report includes the file hashes.

| Check | Saved | Restored |
| --- | --- | --- |
| `Board/Tickets/Badge` | `SALE` · `#ffbd39` | `NEW` · `#88eedb` |
| `Board/Gifts/Badge` | `NEW` · `#88eedb` | `NEW` · `#88eedb` |
| Changed files | `assets/Board.prefab` | 0 |

For layout-sensitive changes, open a copy in Creator. In our run the editor recalculated the width of `SALE`, while the headless pass kept the serialized width of `NEW`. [See the measured difference and replay the editor steps](docs/proof.md#layout).

**Would your agent catch a one-unit shift in the scene?** Try the same task with two tools. An independent Node.js judge checks their files, including the instance overrides. [Run the two Prefab challenges from source](https://github.com/iceiko/cocos-mcp-prefab-proof/tree/main/bench)

## Try a failing edit

```sh
node scripts/demo.js --engine "D:/Creator/3.8.8/resources/resources/3d/engine"
```

This second sample talks to MCP over stdio. A batch with a bad node must leave all nine asset files intact. The script tries a valid dry run, saves, starts a new process, and checks the result with a separate Node script. Add `--keep-edited` to keep the edited copy and get the exact verification command. [Inspect the independent verifier](scripts/verify.js)

## Bring your own project

Start with a trusted project copy. Both demos run locally with the bundled tools and your engine. An AI client is optional.

```sh
node tools/cocos-mcp/cli.js doctor --project "D:/Games/My Project" --engine "D:/Creator/3.8.8/resources/resources/3d/engine"
node tools/cocos-mcp/cli.js config --client claude --project "D:/Games/My Project" --engine "D:/Creator/3.8.8/resources/resources/3d/engine"
```

Choose `claude`, `cursor` or `codex`. Merge the generated entry into the matching client file. For a scene open in Creator, preview the project extension with `install-bridge` and add `--apply` to install it. [Setup, shutdown and troubleshooting](docs/usage.md)

> Read the scene tree. Find both badges and show me their full paths. Dry-run a change to the rail pass only. Wait for me to confirm before saving.

Use the editor bridge for live state, unsaved work and captures. Use the headless backend for saved files in a closed project. A project daemon shares the engine across requests. `cocos_exec` requires explicit opt-in. Use trusted projects and clients, since loading project components can execute code. [Security and permissions](SECURITY.md)

## Have a tricky Prefab?

Share a minimal reproduction with the expected node, the permitted changes and what you saw after reopening. A failing example helps extend the checks to real workflows. [Suggest a workflow](https://github.com/iceiko/cocos-mcp-prefab-proof/issues/new?template=workflow.yml) · [Contributing](CONTRIBUTING.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Release checks](docs/releasing.md)

Prefab Proof code, documentation and sample project are available under the [MIT License](LICENSE). The Cloud Rail illustration was generated for this example. The labels, scene and Prefab were built in Creator. The serializer includes code from `cocos/cocos-cli` under its [own MIT notice](tools/cocos-cli-vendor/LICENSE).
