---
name: cocos-asset-impact
license: MIT
description: Trace which saved Cocos Creator scenes, Prefabs and component fields refer to an image, SpriteFrame or other asset. Use for replacement reviews and asset dependency questions such as 哪些界面用了这张图 or 这个资源能删吗.
---

Identify the Creator project containing `assets/` and `package.json`. Resolve the requested asset to an `assets/...` path or UUID. When the same name occurs in multiple directories, give the user the candidate paths before choosing one.

## Trace saved references

Use either local route. Both read saved Creator 3.8.8 data. The bundled script works with Node.js 22+ alone. Resolve its path relative to this skill's directory, even when the project is elsewhere.

```sh
node "<skill-directory>/scripts/trace.cjs" --project "<project-root>" --asset "assets/ui/banner.png" --json
```

With Cocos Creator MCP Kit connected, check `cocos_status` for the correct project, then call `cocos_scene` if it offers `asset_impact`.

```json
{"op":"asset_impact","params":{"asset":"assets/ui/banner.png"}}
```

If a job is running, wait for its `jobId` using `cocos_job`. For a large result, review `truncated` and adjust `limit` or `maxDepth`. On the CLI use `--limit` or `--max-depth`.

## Explain the impact

- Lead with the affected scenes and what a developer should inspect there. Cite one full path through the referring file, node, component and property to each distinct scene. Keep direct uses separate from possible effects through nested Prefabs. Preserve the distinction between the source image and each subasset UUID.
- For a linked instance with overrides, check the live value when the bridge is connected and that scene is open. `cocos_query` with `kind: scene` reports the current tab and unsaved changes. Use `kind: node` with its exact node path for the live component. A `target` parameter requests a saved file instead.
- Report skipped files, ambiguous or unresolved identifiers and any result limit. A zero-match scan covers only the saved formats listed by the tool. For removal decisions, also inspect runtime resource paths, bundle loading, generated registries and references in scripts. Preserve the project during an impact review.
