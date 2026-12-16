# Cocos Creator MCP Kit

[简体中文](README.zh-CN.md) · **[Try a sprite lookup](https://iceiko.github.io/cocos-creator-mcp-kit/impact.html)** · [Copy the setup command](https://iceiko.github.io/cocos-creator-mcp-kit/#connect) · [Download ZIP](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/cocos-creator-mcp-kit-0.5.1.zip) · [11 workflows](docs/workflows.md)

**Use Codex, Claude Code or Cursor to develop your Cocos Creator game.** Find the node behind a UI bug, edit animation tracks, check compile errors and inspect the result in preview.

**Which scene should you retest after replacing a sprite?** Follow `cloud-rail.png` through `Board.prefab` to `Canvas/Board` in `CloudRail.scene`. You can also scan your own files locally in the browser. [Open the sample](https://iceiko.github.io/cocos-creator-mcp-kit/impact.html)

**Try MCP with a sample game.** Use **Node.js 22+** and your assistant to trace the background image in Cloud Rail, a **Creator 3.8.8** project. Check your agent’s answer with Creator closed. [Try Cloud Rail](https://iceiko.github.io/cocos-creator-mcp-kit/?project=sample#connect) · [VS Code Local setup](docs/usage.md#vscode)

**Connect from your project root.** The server can write files. Start in a trusted copy, next to `assets/` and `package.json`. [Choose Codex, Claude Code or Cursor](https://iceiko.github.io/cocos-creator-mcp-kit/#connect) · [Permissions](SECURITY.md)

```sh
npx --yes --ignore-scripts https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/kit.tgz connect --client codex --apply
```

Change `codex` to `claude` or `cursor` as needed. This runs the GitHub release, installs under `~/.cocos-creator-mcp-kit/` and creates a missing project config. Omit `--apply` to preview. Check the reported project name and resolution, reopen your assistant and ask it to read the same values. [First prompt and existing configs](docs/usage.md#quick) · [Connect the open editor](https://iceiko.github.io/cocos-creator-mcp-kit/#online)

[![Cloud Rail game camera in Cocos Creator and three sampled positions from CameraPan.anim. Explore the recorded results.](docs/media/kit.jpg)](https://iceiko.github.io/cocos-creator-mcp-kit/#tasks)

Independent community project · [Interactive demo](https://iceiko.github.io/cocos-creator-mcp-kit/) · [26-second tour](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.2.0/cocos-creator-mcp-kit-v0.2.0-en.webm) · [MIT](LICENSE) · [CI](https://github.com/iceiko/cocos-creator-mcp-kit/actions/workflows/ci.yml)

## Try one sprite

Open **Preview a retest checklist** in the browser. The sample gives you a task you can paste into a pull request.

- [ ] Open `CloudRail.scene` at `Canvas/Board`. Check `cc.Sprite._spriteFrame` on `Board` in `Board.prefab`, then check the instance in the scene.

Choose your own `assets` folder for a local scan. **Copy Markdown** includes project paths and node names. **Copy prompt** gives your AI assistant the selected path and counts, with up to five optional reference paths. Review the text before sharing.

To run the same lookup locally, download and extract the ZIP. Run this command there with Node.js 22+. Expect one direct and one indirect reference. [v0.5.1 ZIP](https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/cocos-creator-mcp-kit-0.5.1.zip) · [Checksums](https://github.com/iceiko/cocos-creator-mcp-kit/releases/tag/v0.5.1)

```sh
node skills/cocos-asset-impact/scripts/trace.cjs --project examples/cloud-rail --asset assets/cloud-rail.png
```

**Checking a change before commit?** A regenerated `.meta` can leave the old SpriteFrame in a Prefab even when the new UUID has zero matches. Compare your Git working tree with `HEAD` and get a retest checklist. [Review changes with AI or Git](docs/workflows.md#review)

```sh
node skills/cocos-asset-impact/scripts/trace.cjs --project "D:/Games/My Project" --base HEAD
```

For repeat lookups, install the **Cocos Asset Impact** skill in your project with a GitHub CLI that supports `gh skill`. Choose `codex`, `claude-code` or `cursor`. [Skill and CLI guide](docs/workflows.md#skill)

```sh
gh skill install iceiko/cocos-creator-mcp-kit cocos-asset-impact --agent codex --scope project --pin v0.5.1
```

## Connect your coding assistant

Open a trusted project copy. Choose your client and paste the setup prompt into chat. It asks the assistant to verify the ZIP and project, create a missing config or suggest a merge for an existing one. [Codex](https://iceiko.github.io/cocos-creator-mcp-kit/?client=codex#connect) · [Claude Code](https://iceiko.github.io/cocos-creator-mcp-kit/?client=claude#connect) · [Cursor](https://iceiko.github.io/cocos-creator-mcp-kit/?client=cursor#connect)

To set up manually, keep the extracted kit in a stable location. Run these commands there with your project path. Set `--client` to `codex`, `claude` or `cursor`. Node.js alone lets you check project info and saved asset references.

```sh
node tools/cocos-mcp/cli.js doctor --project "D:/Games/My Project" --local
node tools/cocos-mcp/cli.js config --client codex --project "D:/Games/My Project" --apply
```

The command creates a `cocos` entry in `.codex/config.toml`, `.mcp.json` or `.cursor/mcp.json` respectively. A different existing config returns `conflict`. Omit `--apply` to preview the entry. [Client setup](docs/usage.md#clients) · [MCPB bundle](docs/usage.md#bundle) · [Upgrading](docs/usage.md#upgrade)

Reopen the project. In Codex, use `/mcp` in a trusted project. In Claude Code, run `claude mcp get cocos`. In Cursor, check MCP settings. Ask your assistant this question.

> Read only. Call `cocos_status {"live":false}`. Stop if `daemon.projectDir` differs from the open project. Call `cocos_editor {"op":"project_info"}`. Report the path, project name, Creator version and design resolution.

For a copy of `examples/cloud-rail`, expect `CloudRail`, `3.8.8` and `1200 × 800`. Then ask “Use `cocos_scene asset_impact` on `assets/cloud-rail.png`. Which scenes and nodes should I retest?” The server logs calls in `temp/cocos-mcp/`.

### Edit and preview

- **Open scenes, UI checks and previews** use the editor bridge. In the same project root, preview the extension files. After checking the path, rerun with `--apply`. Reopen the project in Creator, enable **Cocos Creator MCP Bridge** in Extension Manager and ask your assistant which scene is open. [Copy the command and prompt](https://iceiko.github.io/cocos-creator-mcp-kit/#online) · [ZIP instructions](docs/usage.md#bridge)

  ```sh
  npx --yes --ignore-scripts https://github.com/iceiko/cocos-creator-mcp-kit/releases/download/v0.5.1/kit.tgz install-bridge --project .
  ```

- **Saved scenes and animation clips in a closed project** use the local engine for editing. Add `--engine "path/to/engine"` to the `connect` command. For an existing config, merge the returned `cocos` entry after `--apply`. Loading components can run project code. `cocos_exec` requires explicit opt-in. [Engine setup](docs/usage.md#setup) · [Troubleshooting](docs/usage.md#trouble) · [Agent guide](docs/agent-guide.md)

## Run the project tour with your engine

Use your local engine path and run from the extracted ZIP folder. The tour includes its own MCP client. [Find the engine folder](docs/usage.md#setup)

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

## What to ask next

| Ask your assistant | Prompts and MCP calls |
| --- | --- |
| Which scene uses `Board.prefab`? Which node and texture does it reference? | [Project](docs/workflows.md#project) · [Scene](docs/workflows.md#scene) · [Assets](docs/workflows.md#assets) |
| I edited a script. Did Creator recompile it? Show me the first error and the file. | [Compile and logs](docs/workflows.md#compile) |
| Which button has a small touch target? Where else does this label appear? | [UI](docs/workflows.md#ui) · [Text](docs/workflows.md#text) |
| Where is the camera halfway through this clip? Which skeleton is bound to this node? | [Animation](docs/workflows.md#animation) · [Spine](docs/workflows.md#spine) |
| Check browser and Game panel preview separately. Capture what the camera sees. | [Preview](docs/workflows.md#preview) · [Capture](docs/workflows.md#capture) |
| Change only the rail pass badge. Show the dry run, then reopen the saved file to check both badges. | [Review and save](docs/workflows.md#verify) · [Concurrent edits](docs/proof.md#concurrency) |

**Why does an animation play in the browser and stall in the Game panel?** In our Creator 3.8.8 sample, `PREVIEW` was true in the browser and false inside the Game panel. Select where your code should run, copy a TypeScript check or ask your agent to locate an early return. [Compare preview modes](https://iceiko.github.io/cocos-creator-mcp-kit/preview.html)

The live editor located `Canvas/Board`, checked 12 UI nodes and returned a 1200 × 800 game-camera capture. The browser and the Game panel both rendered the ticket and gift badges. [Game panel frame](docs/media/game-panel.jpg) · [Editor results](docs/proof.md#editor) · [Tool reference](docs/usage.md#tools) · [Prefab regression cases](https://github.com/iceiko/cocos-creator-mcp-kit/tree/main/bench)

## Share a workflow

What do you keep switching back to Creator to check? Describe one task and the result you need. An example with invented names is enough. [Suggest a workflow](https://github.com/iceiko/cocos-creator-mcp-kit/issues/new?template=workflow.yml) · [Contributing](CONTRIBUTING.md)

The Cloud Rail background was generated with AI for this sample. The scene, labels and Prefab were built in Creator. The serializer includes code from `cocos/cocos-cli`. [Third-party notices](THIRD_PARTY_NOTICES.md) · [Upstream MIT license](tools/cocos-cli-vendor/LICENSE) · [Release checks](docs/releasing.md)
