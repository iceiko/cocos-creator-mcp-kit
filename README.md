# Cocos Creator MCP Kit

[简体中文](README.zh-CN.md) · [Interactive demo](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=en) · [Set up with AI](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=en#connect) · [Download ZIP](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.3.0/cocos-creator-mcp-kit-0.3.0.zip) · [11 workflows](docs/workflows.md)

**Use Codex, Claude Code or Cursor to develop your Cocos Creator game.** Ask which scene uses an asset, find the component behind a UI bug, edit animation tracks, check compilation and inspect the result in preview.

[![Cloud Rail game camera in Cocos Creator and three sampled positions from CameraPan.anim. Explore the recorded results.](docs/media/kit.jpg)](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=en#tasks)

A local MCP server and CLI for **Cocos Creator 3.8.8** and **Node.js 22+**. Independent community project · [26-second tour](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.2.0/cocos-creator-mcp-kit-v0.2.0-en.webm) · [MIT](LICENSE) · [CI](https://github.com/iceiko/cocos-creator-mcp-kit/actions/workflows/ci.yml)

## Which scenes should I retest after replacing a sprite?

[Open the asset explorer](https://iceiko.github.io/cocos-creator-mcp-kit/impact.html?lang=en). The sample follows `cloud-rail.png` to `Board.prefab` and then to `Canvas/Board` in `CloudRail.scene`. Select your own `assets` directory to search locally in your browser. Check instance overrides and dynamic loading separately.

For repeat questions, install the **Cocos Asset Impact** skill in your project with GitHub CLI. Use `codex`, `claude-code` or `cursor`. The skill reads saved files with Node.js alone. [Skill and CLI guide](docs/workflows.md#skill)

```sh
gh skill install iceiko/cocos-creator-mcp-kit cocos-asset-impact --agent codex --scope project --pin v0.3.0
```

## Try it on a sample project

Download the [v0.3.0 ZIP](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.3.0/cocos-creator-mcp-kit-0.3.0.zip) and extract it. From that folder, run the command below with your Creator engine path. The tour uses the included sample, Node.js and your local engine. You can try it before setting up an AI client. [Find the engine folder](docs/usage.md#setup) · [Checksums](https://github.com/iceiko/cocos-creator-mcp-kit/releases/tag/v0.3.0)

```sh
node scripts/project-tour.js --lang en --engine "D:/Creator/3.8.8/resources/resources/3d/engine"
```

The script talks to the MCP server over stdio. It works on a temporary copy of Cloud Rail and checks the eight original files by SHA-256. [See the full run](docs/proof.md#tour)

| Task | What you can verify |
| --- | --- |
| Inspect the scene | 14 nodes, with the camera at `Canvas/Camera` and a linked `Board` instance |
| Create and sample a 30 fps clip | `CameraPan.anim` gives x = 0, 90 and 120 at frames 0, 15 and 30 |
| Apply the middle sample to the scene | Dry run writes zero files. After saving, a fresh process reads back camera x = 90 |
| Find `NEW` and check the files | Four label paths across the scene and Prefab. Both files pass the round-trip check |

## Connect your coding assistant

**Ask your agent to set it up.** Open a trusted project copy and choose your client below. Review and copy the setup prompt. It asks the agent to check Creator, verify the release checksum and create a project config if missing. For existing configs it proposes a merge. [Codex](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=en&client=codex#connect) · [Claude Code](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=en&client=claude#connect) · [Cursor](https://iceiko.github.io/cocos-creator-mcp-kit/?lang=en&client=cursor#connect)

### Manual setup

**1. Choose a trusted project copy.** Keep the extracted kit in a stable location. Replace both paths and set `--client` to `codex`, `claude` or `cursor`. Run from the kit directory.

```sh
node tools/cocos-mcp/cli.js config --client codex --project "D:/Games/My Project" --engine "D:/Creator/3.8.8/resources/resources/3d/engine" --apply
```

The command creates a `cocos` entry in `.codex/config.toml`, `.mcp.json` or `.cursor/mcp.json` respectively. A different existing config returns `conflict`. Omit `--apply` to print the entry for manual merging. [Client setup](docs/usage.md#clients) · [MCPB bundle](docs/usage.md#bundle) · [Upgrading](docs/usage.md#upgrade)

**2. Choose how to work in Creator.** For saved files in a closed project, the local engine handles headless operations. For open scenes, unsaved changes and previews, review the bridge install plan below. Run it again with `--apply`, reopen the project and enable the extension in Creator. [Editor bridge](docs/usage.md#bridge)

```sh
node tools/cocos-mcp/cli.js install-bridge --project "D:/Games/My Project"
```

**3. Open the project in your AI client and reload MCP.** In Codex, open a trusted project and check `/mcp` in the CLI. In Claude Code, run `claude mcp get cocos`. In Cursor, look for `cocos` in MCP settings. Start with a read-only request.

> Run `cocos_status` with `live: true` and `cocos_editor` with `op: project_info`. Show the project path, Creator version and design resolution. If Creator is connected, check the current scene, unsaved changes and camera paths. Otherwise list saved scenes. Read only.

Check the project path before asking for changes. Use the bridge for content open in Creator. `cocos_exec` requires explicit opt-in. Loading project components can execute project code. [Troubleshooting](docs/usage.md#trouble) · [Security](SECURITY.md) · [Instructions for your AI client](docs/agent-guide.md)

## What to ask next

| Ask your assistant | Prompts and MCP calls |
| --- | --- |
| Which scene uses `Board.prefab`? Which node and texture does it reference? | [Project](docs/workflows.md#project) · [Scene](docs/workflows.md#scene) · [Assets](docs/workflows.md#assets) |
| I edited a script. Did Creator recompile it? Show me the first error and the file. | [Compile and logs](docs/workflows.md#compile) |
| Which button has a small touch target? Where else does this label appear? | [UI](docs/workflows.md#ui) · [Text](docs/workflows.md#text) |
| Where is the camera halfway through this clip? Which skeleton is bound to this node? | [Animation](docs/workflows.md#animation) · [Spine](docs/workflows.md#spine) |
| Check browser and Game panel preview separately. Capture what the camera sees. | [Preview](docs/workflows.md#preview) · [Capture](docs/workflows.md#capture) |
| Change only the rail pass badge. Show the dry run, then reopen the saved file to check both badges. | [Review and save](docs/workflows.md#verify) · [Concurrent edits](docs/proof.md#concurrency) |

On the sample project, the live editor located `Canvas/Board`, checked 12 UI nodes and returned a 1200 × 800 game-camera capture. The browser preview connected. Game panel verification covers startup logs. [Editor results](docs/proof.md#editor) · [Tool reference](docs/usage.md#tools) · [Prefab regression cases](https://github.com/iceiko/cocos-creator-mcp-kit/tree/main/bench)

## Share a workflow

What do you keep switching back to Creator to check? Describe one task and the result you need. An example with invented names is enough. [Suggest a workflow](https://github.com/iceiko/cocos-creator-mcp-kit/issues/new?template=workflow.yml) · [Contributing](CONTRIBUTING.md)

The Cloud Rail background was generated with AI for this sample. The scene, labels and Prefab were built in Creator. The serializer includes code from `cocos/cocos-cli`. [Third-party notices](THIRD_PARTY_NOTICES.md) · [Upstream MIT license](tools/cocos-cli-vendor/LICENSE) · [Release checks](docs/releasing.md)
