# Cocos Creator MCP Kit · Daily workflows · 日常开发手册

[Project · 工程](#project) · [Compile · 编译](#compile) · [Scene · 场景](#scene) · [Assets · 资源](#assets) · [UI](#ui) · [Text · 文案](#text) · [Animation · 动画](#animation) · [Spine](#spine) · [Preview · 预览](#preview) · [Capture · 截图](#capture) · [Verify · 保存与复原](#verify)

Connect Codex, Claude Code or Cursor to a trusted Creator 3.8.8 project. Paste either quoted prompt into the chat. The blocks show the MCP tool name and its JSON arguments. For a practice run, point the client at a copy of `examples/cloud-rail`. Use your own project for scripts, animation clips and Spine assets. [Client setup](usage.md#clients) · [Editor bridge](usage.md#bridge)

把 Codex、Claude Code 或 Cursor 接到可信的 Creator 3.8.8 工程。每节的中英文引文任选一条发给 AI，代码块列出 MCP 工具名与 JSON 参数。练习时把客户端指向 `examples/cloud-rail` 的副本。脚本、动画片段和 Spine 示例使用你工程里的实际资源。[接入客户端](usage.md#clients) · [安装编辑器桥](usage.md#bridge)

| Mode · 模式 | When to use it · 使用条件 |
| --- | --- |
| Local · 本地 | Read project files and existing logs with Creator closed or open. 从工程目录读取配置和已有日志，Creator 开关均可。 |
| Editor · 在线 | Open the project in Creator with the bridge enabled. Check the active tab and unsaved changes. 在 Creator 打开工程并启用桥，先核对当前标签页和未保存的改动。 |
| Headless · 无头 | Use the local Creator engine to read saved files. Close the project before practicing writes. 用本机 Creator 引擎读取磁盘文件，练习写入前关闭该工程。 |

If a call returns `status: running`, replace `JOB_ID` with its `jobId` and wait for that job. A second write could apply the same change twice.

遇到 `status: running`，将 `JOB_ID` 换成返回的 `jobId`，继续等待同一任务。重复提交写操作可能使改动生效两次。

```text
cocos_job {"action":"wait","jobId":"JOB_ID","waitMs":30000}
```

<a id="project"></a>

## Get to know a project · 初识工程

**Local · 本地**

> Identify the connected project, Creator version and design resolution. Check the editor bridge, headless engine and project rules. Give me a read-only summary.

> 只读检查当前接入的工程、Creator 版本和设计分辨率，列出编辑器桥、无头引擎状态和工程规则目录。

```text
cocos_status {"live":true}
cocos_editor {"op":"project_info"}
cocos_knowledge {"op":"rules"}
```

Match `daemon.projectDir` to the directory you opened. Cloud Rail reports `CloudRail`, `3.8.8` and `1200 × 800`. `headless.available` indicates engine discovery. If the path differs, correct the client's `--project` setting, reconnect and check again. These calls only read state.

核对 `daemon.projectDir` 是否指向目标工程。Cloud Rail 应显示 `CloudRail`、`3.8.8` 和 `1200 × 800`。`headless.available` 表示工具能找到引擎。目录有误时修正客户端的 `--project`，重新连接后复查。本节只读。

<a id="compile"></a>

## Trace a compilation error · 定位编译问题

**Local logs, editor refresh · 本地读日志，在线刷新**

> Find the first compiler error from the last ten minutes. Include its file, line and message, then check the editor log for related errors. Ask before refreshing the affected script.

> 找到近十分钟最早的编译错误，给出文件、行号和原文，再查同期编辑器日志。先列出准备刷新的脚本，等我确认。

```text
cocos_logs {"source":"compile","sinceMinutes":10,"limit":100}
cocos_logs {"source":"editor","level":"error","sinceMinutes":10,"limit":30}
```

After fixing the script, replace `assets/scripts/Menu.ts` with its actual path. Save your current work before refreshing. Creator can reload components during a compile.

修好脚本后，将 `assets/scripts/Menu.ts` 替换为实际路径。编译时 Creator 可能重载组件，刷新前先保存手头的工作。

```text
cocos_refresh {"paths":["assets/scripts/Menu.ts"],"waitCompile":true,"waitMs":30000}
```

Check `compile.ran`, `compile.ok`, `compile.errors` and `compile.editorErrors`. If `ran` is false, check `cocos_status` and the latest logs for a compile cycle. To undo a failed fix, revert the lines you changed and refresh that script again.

检查 `compile.ran`、`compile.ok`、`compile.errors` 和 `compile.editorErrors`。若 `ran` 为 `false`，查 `cocos_status` 和最新日志确认编译是否发生。修复引入新问题时，撤回本次修改的行，再刷新同一脚本。

<a id="scene"></a>

## Locate a node in a linked Prefab · 定位场景里的 Prefab 节点

**Headless or editor · 无头或在线**

> In Cloud Rail, find both Badge nodes in the scene and in the source Prefab. Show each full path and the text and color of the ticket badge. Keep this read-only.

> 在 Cloud Rail 的场景和源 Prefab 里分别找出两个 Badge，列出完整路径，读出车票角标的文案和颜色。只查询。

```text
cocos_query {"kind":"tree","target":"db://assets/CloudRail.scene","find":"Badge"}
cocos_query {"kind":"tree","target":"db://assets/Board.prefab","find":"Badge"}
cocos_query {"kind":"node","target":"db://assets/Board.prefab","node":"Board/Tickets/Badge","components":["cc.Label"],"props":["string","color"]}
```

The scene paths start with `Canvas/Board/`. The Prefab paths are `Board/Tickets/Badge` and `Board/Gifts/Badge`. Both begin with `NEW` in `#88eedb`. For the active editor tab, query `scene`, then `tree` or `node` with `target` omitted. These queries preserve the active tab.

场景路径以 `Canvas/Board/` 开头，源 Prefab 的路径为 `Board/Tickets/Badge` 和 `Board/Gifts/Badge`。初始文案均为 `NEW`，颜色均为 `#88eedb`。查看编辑器当前内容时，先查 `scene`，再省略 `target` 查 `tree` 或 `node`。这些查询保留当前标签页。

```text
cocos_query {"kind":"scene"}
cocos_query {"kind":"tree","find":"Badge","limit":30}
```

<a id="assets"></a>

## Trace asset dependencies and users · 查依赖和引用

<a id="skill"></a>

### Cocos Asset Impact · 查换图影响范围

> I'm replacing `assets/cloud-rail.png`. Trace it through its SpriteFrame to the UI and list the scenes and nodes I should retest. Read only.

> 我要换掉 `assets/cloud-rail.png`。从 SpriteFrame 追到 UI，给我需要回归的场景和节点。只读。

**In the browser · 浏览器**

Open **Preview a retest checklist** to see which scene and node to inspect. **Copy Markdown** puts the checklist on the clipboard, including paths and node names. Review these before sharing with your team.

点「预览回归清单」查看场景和节点。「复制 Markdown」会把清单连同路径、节点名一起复制到剪贴板，分享给同事前请先核对。

Open the explorer or double-click `docs/impact.html` in the extracted ZIP. **Copy prompt** includes the Cloud Rail example paths for a retest plan. Choose a Creator 3.8.8 project's `assets` folder to scan saved files in browser memory. For your files the prompt starts with the selected asset path and counts. You can include up to five reference paths with node names. Review the text before sending it to your AI client. [Open the explorer](https://iceiko.github.io/cocos-creator-mcp-kit/impact.html)

打开查询页或双击 ZIP 解压后的 `docs/zh/impact.html`。在 Cloud Rail 样例点「复制提问」即可把引用路径交给 AI 生成回归清单。选择 Creator 3.8.8 工程下的 `assets` 目录后，页面在浏览器内存里建立索引。自己的工程默认只带所选资源路径和引用数量，勾选后最多附上 5 条引用路径与节点名。发送前请核对提问内容。[打开查询页](https://iceiko.github.io/cocos-creator-mcp-kit/zh/impact.html)

**In an AI client · 编程助手**

From the game's Git repository, use a GitHub CLI version that supports `gh skill`. Choose your agent for the install command. It writes the skill into the current repository. Alternatively, copy the entire [skill folder](../skills/cocos-asset-impact) from the ZIP to the destination below. Check for a previous copy before installing.

在游戏的 Git 仓库内运行支持 `gh skill` 的 GitHub CLI。将安装命令里的 `codex` 换成目标客户端。也可以从 ZIP 复制整个[技能目录](../skills/cocos-asset-impact)到下方位置。安装前检查是否已有同名技能。

```sh
gh skill preview iceiko/cocos-creator-mcp-kit cocos-asset-impact@v0.5.1
gh skill install iceiko/cocos-creator-mcp-kit cocos-asset-impact --agent codex --scope project --pin v0.5.1
```

| Client | `--agent` | Project path · 工程目录 |
| --- | --- | --- |
| Codex | `codex` | `.agents/skills/cocos-asset-impact/` |
| Claude Code | `claude-code` | `.claude/skills/cocos-asset-impact/` |
| Cursor | `cursor` | `.agents/skills/cocos-asset-impact/` shared with Codex · 与 Codex 共享 |

Reload the client and ask the question above with your own image path. If the kit is connected over MCP, use the same read-only operation directly. [GitHub CLI](https://cli.github.com/manual/gh_skill_install) · [Skill instructions](../skills/cocos-asset-impact/SKILL.md)

重新打开客户端，替换提问中的图片路径后交给 AI。已接入 MCP 的工程可直接调用下方只读操作。

```text
cocos_scene {"op":"asset_impact","params":{"asset":"assets/cloud-rail.png","maxDepth":8,"limit":50}}
```

**From a terminal · 终端**

Use Node.js 22+ from the extracted ZIP directory. For a project of your own, replace `examples/cloud-rail` with its root path. The script reads saved files without starting Creator or loading game scripts.

在解压目录用 Node.js 22+ 执行。查自己的工程时，将 `examples/cloud-rail` 换成工程根目录。命令只读已保存文件，运行时无需启动 Creator 或加载游戏脚本。

```sh
node skills/cocos-asset-impact/scripts/trace.cjs --project examples/cloud-rail --list --filter rail
node skills/cocos-asset-impact/scripts/trace.cjs --project examples/cloud-rail --asset assets/cloud-rail.png --json
```

`--json` returns `ok`, `target`, `direct`, `indirect`, `stats`, `warnings` and `truncated` for a successful trace. An unresolved target returns `ok: false` and `error` with exit code 1. Check `--list` for an exact path. Usage or project errors exit with 2. The default trace limits are 50 results and 8 levels. Adjust `--limit` up to 500 and `--max-depth` up to 16.

样例直接命中 `Board.prefab` 中 `Board` 节点的 `cc.Sprite._spriteFrame`，子资源 UUID 以 `@f9941` 结尾。间接命中 `CloudRail.scene` 中的 `Canvas/Board`。该实例有覆盖属性。`--json` 中 `direct` 和 `indirect` 分别列出直接和间接引用。找不到目标时退出码为 1，先用 `--list` 核对路径。工程或参数有误时退出码为 2。默认返回 50 条结果、最多 8 层。`--limit` 上限 500，`--max-depth` 上限 16。

**Coverage · 能查到什么**

The scan follows serialized `__uuid__` references in `.scene`, `.prefab`, `.anim` and `.mtl` using `.meta` files. The browser shows up to 100 results. Files over 32 MiB, invalid files and unreadable paths can leave gaps. Inspect warnings, runtime loads, script references, overrides and unsaved changes before removing an asset.

扫描器根据 `.meta` 解析 `.scene`、`.prefab`、`.anim` 和 `.mtl` 中的 `__uuid__` 引用。网页最多展示 100 条。单文件超过 32 MiB、内容无效或读取失败会导致缺项。删除资源前请结合警告、运行时动态加载、脚本引用、实例覆盖和未保存的改动复核。

<a id="review"></a>

### Review image changes · 提交前复核换图

> Compare changed images and their metadata with HEAD. List the scenes and nodes to retest. Highlight current references to missing SpriteFrames. Keep the review local and read only.

> 只读对照 HEAD 和工作区。列出这次改图需要回归的场景和节点，把仍在引用旧 SpriteFrame 的位置放在前面。给我一份中文 Markdown 清单。

```text
cocos_scene {"op":"asset_review","params":{"base":"HEAD","lang":"zh"}}
```

The first CLI command produces a checklist for one saved asset using Node.js alone. The next two use a trusted local Git checkout. Replace the project path and choose commits available locally. Use `--lang zh` for Chinese.

第一条命令用 Node.js 生成单个资源的清单。后两条需要本地 Git 和可信的游戏工程。替换工程路径，选取本地已有的提交。省略 `--lang zh` 可输出英文。

```sh
node skills/cocos-asset-impact/scripts/trace.cjs --project examples/cloud-rail --asset assets/cloud-rail.png --checklist --lang zh
node skills/cocos-asset-impact/scripts/trace.cjs --project "D:/Games/My Project" --base HEAD --lang zh
node skills/cocos-asset-impact/scripts/trace.cjs --project "D:/Games/My Project" --base HEAD~1 --head HEAD --json
```

| Question · 要查什么 | How to read it · 怎么看 |
| --- | --- |
| What changed? · 哪些图变了 | `--base HEAD` includes the net effect of staged and unstaged edits plus untracked, non-ignored files. Add `--head` to compare two local commits. Git 比较工作区最终内容，包含暂存、未暂存和未被忽略的新文件。指定 `--head` 后仅比较两个提交。 |
| Which UUIDs? · 旧引用还在吗 | Replacing a `.meta` can give the new image zero hits. `stale` follows the old IDs through **current** files. `before` shows the previous revision. 新 UUID 查到 0 条时，看 `stale` 里当前仍使用旧 UUID 的位置。`before` 里的历史记录只代表旧版。 |
| What should I open? · 先打开哪里 | Start with the scene and node in the heading. Follow the component field back to its Prefab. Check the actual instance, overrides and dynamic loads. 按标题找到场景节点，沿组件字段核对源 Prefab，再看场景实例、属性覆盖和运行时加载。 |

Git mode selects changed PNG, JPEG, WebP, BMP, TGA, GIF and TIFF paths and their `.meta` files. A move can appear as a deletion and an addition. Git filters are disabled, so LFS may add candidates. The comparison scans up to 50 changed image paths. Markdown shows up to 8 assets, 6 routes per asset and 3 steps per route. Use `--base HEAD --asset assets/ui/banner.png --json` to focus on any one changed path. Check `flags`, `warnings` and `truncated`. MCP returns a compact `items` list with direct stale counts and `markdown`.

Git 模式选取改动的 PNG、JPEG、WebP、BMP、TGA、GIF、TIFF 和对应的 `.meta`。移动文件可能同时出现删除和新增。比较时关闭 Git 过滤器，LFS 可能多报候选路径。一次最多分析 50 个改动路径。Markdown 最多展示 8 个资源，每项 6 条路径，每条 3 层。用 `--base HEAD --asset assets/ui/banner.png --json` 单查任一改动路径，检查 `flags`、`warnings` 和 `truncated`。MCP 返回精简的 `items` 和 `markdown`，其中 `stale` 是当前文件中直接引用旧 UUID 的数量。

**Editor · 在线**

> Before we move Board.prefab, list its dependencies, the assets that use it and the nodes that reference it in the open scene. Stop after the report.

> 我想移动 Board.prefab。先列出它依赖的资源、引用它的资源和当前场景里的引用节点。给出报告后停下。

```text
cocos_query {"kind":"assets","ccType":"cc.Prefab","limit":20}
cocos_query {"kind":"asset","asset":"db://assets/Board.prefab","include":["dependencies","users"]}
cocos_scene {"op":"nodes_using_asset","params":{"asset":"db://assets/Board.prefab"}}
```

Run the last call with `CloudRail.scene` open. Cross-check `Canvas/Board` against the scene tree and the UUID in `Board.prefab.meta`. A result containing `unavailable` leaves the reference count unknown. Check script-based loads separately. This inspection is read-only.

最后一条在 `CloudRail.scene` 打开时执行。对照场景树里的 `Canvas/Board` 和 `Board.prefab.meta` 里的 UUID。若返回 `unavailable`，将引用数量标为待查。代码按路径动态加载的资源还需查脚本。本节只读。

<a id="ui"></a>

## Check layout and touch targets · 检查布局和触控区

**Editor · 在线**

> Check the Board subtree for clipped controls, invisible layers, small buttons and small text. Show the node paths and measured sizes. Give me a report before making changes.

> 检查 Board 子树里被裁切的控件、不可见图层、过小的按钮和文字。列出节点路径和实测尺寸，先给报告。

```text
cocos_query {"kind":"scene"}
cocos_ui {"op":"check","params":{"node":"Canvas/Board","minFontSize":16,"minTouchSize":44,"includeInactive":false,"limit":50}}
cocos_query {"kind":"node","node":"Canvas/Board/Tickets/Badge","components":["cc.UITransform"],"props":["contentSize","anchorPoint"]}
```

Use `Board` as the root in Prefab mode. Review `issueCount`, `counts` and `issues`. If the list is truncated, narrow the subtree. Compare the game-camera capture with the measured bounds. These checks only read data. After a manual adjustment, use Creator's Undo to reverse your own change and repeat the check. [Capture steps](#capture)

Prefab 模式下根路径用 `Board`。检查 `issueCount`、`counts` 和 `issues`，结果被截断时缩小检查范围。对照游戏相机截图与节点边界。本节检查只读。手调位置后若需复原，在 Creator 撤销刚才的操作并重新检查。[截图步骤](#capture)

<a id="text"></a>

## Find copy across scenes · 跨场景查文案

**Headless · 无头**

> Find every saved Label or RichText containing “NEW” across scenes and Prefabs. Show the file and node path, group instance hits by source and list files that failed to load. Search only.

> 只查找所有场景和 Prefab 里包含 NEW 的 Label 或 RichText。列出文件与节点路径，按来源归并实例命中，单列读取失败的文件。

```text
cocos_text {"op":"find","params":{"pattern":"db://assets/**/*.scene","components":["cc.Label","cc.RichText"],"contains":"NEW","limit":50}}
cocos_text {"op":"find","params":{"pattern":"db://assets/**/*.prefab","components":["cc.Label","cc.RichText"],"contains":"NEW","limit":50}}
cocos_text {"op":"info","params":{"target":"db://assets/Board.prefab","node":"Board/Gifts/Badge"}}
```

`contains` ignores case. For each pattern, copy `nextOffset` into `params.offset` until the last page. Check `errors` and the two source labels in `Board.prefab`. Use the scene tree to identify linked instances. The search is read-only.

`contains` 忽略大小写。每个搜索模式分别把 `nextOffset` 传回 `params.offset`，直到末页。核对 `errors` 与 `Board.prefab` 的两个源标签。通过场景树确认实例来源。查询只读。

<a id="animation"></a>

## Inspect an animation clip · 检查动画片段

**Editor for bindings, headless for saved clips · 在线查绑定，无头读已保存片段**

> Find the Animation component on the menu. Identify its default clip, list the tracks and events and tell me the curve values at frame 12. Keep the clip read-only.

> 只读检查菜单的 Animation 组件，列出默认片段、轨道和事件，求第 12 帧的曲线值。

Replace `Canvas/Menu` with the animation root. Use the returned `.anim` URL for the last two calls. 将 `Canvas/Menu` 换成动画根节点，后两条使用查到的 `.anim` 地址。

```text
cocos_query {"kind":"tree","find":"cc.Animation"}
cocos_animation {"op":"clips_of_node","params":{"node":"Canvas/Menu"}}
cocos_animation {"op":"clip_info","params":{"clip":"db://assets/animations/Menu.anim","keys":false}}
cocos_animation {"op":"value_at","params":{"clip":"db://assets/animations/Menu.anim","frame":12}}
```

Check `defaultClip`, the sample rate and the frame range. Set `keys` to `true` for keyframes. `value_at` evaluates curves independently of `wrapMode`. These reads leave the editor's animation mode alone.

核对 `defaultClip`、采样率与总帧数。查看关键帧时把 `keys` 改为 `true`。`value_at` 按曲线求值，循环播放效果需在 Creator 里复查。查询期间保留当前编辑模式。

### Create and sample a camera pan · 创建并采样相机动画

Run these calls in a fresh Cloud Rail copy with Creator closed. `clip_create` writes `assets/CameraPan.anim`. The track is relative to `Canvas`. Use the URL for the following two reads. Before import, `clip_info` returns `uuid: null`. Open Creator and refresh the clip to create its `.meta` before using `clip_edit`.

在关闭的 Cloud Rail 新副本中执行。`clip_create` 写入 `assets/CameraPan.anim`，轨道路径相对 `Canvas`。创建后即可用 URL 查询片段和曲线。导入前 `clip_info` 返回 `uuid: null`。需要继续用 `clip_edit` 编辑时，先打开 Creator 刷新该资源，生成 `.meta`。

```text
cocos_animation {"op":"clip_create","params":{"url":"db://assets/CameraPan.anim","sample":30,"duration":30,"ops":[{"op":"set_keys","node":"Camera","property":"position","keys":[{"frame":0,"value":{"x":0,"y":0,"z":1000},"easing":"quad_out"},{"frame":30,"value":{"x":120,"y":0,"z":1000}}]}]}}
cocos_animation {"op":"clip_info","params":{"clip":"db://assets/CameraPan.anim","keys":false}}
cocos_animation {"op":"value_at","params":{"clip":"db://assets/CameraPan.anim","frame":15,"node":"Camera","property":"position"}}
```

Expect one track at 30 fps and `(90, 0, 1000)` at frame 15. For automatic cleanup, the project tour runs this sequence in its own temporary copy. [Project tour](proof.md#tour)

预期为 1 条轨道、每秒 30 帧，第 15 帧的位置为 `(90, 0, 1000)`。想在练习结束时自动清理，可直接运行工程导览，脚本会在临时副本中执行这一流程。[工程导览](proof.md#tour)

<a id="spine"></a>

## Check a Spine binding · 核对 Spine 绑定

**Editor for components and binary assets, local for JSON · 在线查组件和二进制资源，本地可读 JSON**

> Find the skeleton node, check its current skin and animation against the data asset and list socket targets whose bone paths need checking. Read only.

> 找到骨骼节点，核对当前皮肤和动画是否在资源里，列出挂点目标和需要核查的骨骼路径。只读取。

Use your own node path and Spine data URL. 替换为工程实际节点和 Spine 数据资源地址。

```text
cocos_query {"kind":"tree","find":"sp.Skeleton"}
cocos_spine {"op":"info","params":{"node":"Canvas/Character","bones":true}}
cocos_spine {"op":"data_info","params":{"data":"db://assets/spine/Character.json","bones":true}}
```

Match `settings.sockets` to `bonePaths`, and inspect `dataError` if present. With Creator closed, use only `data_info` with a `db://assets/…json` URL. Open Creator for `.skel` files and runtime durations. These calls only inspect the binding.

对照 `settings.sockets` 与 `bonePaths`，有 `dataError` 时先核查数据加载。关闭 Creator 时可单独用 `data_info` 读取 `db://assets/…json`。读取 `.skel` 与运行时动画时长需要打开 Creator。本节只读。

<a id="preview"></a>

## Run both preview modes · 浏览器和编辑器预览

**Editor · 在线**

> Check the current scene and preview start scene. Run Cloud Rail in the browser, then in Creator's Game panel. For each, record when I request playback and when the two badges appear. Stop if you encounter unsaved work.

> 核对当前场景和预览启动场景。先用浏览器预览 Cloud Rail，再用 Creator 的 Game 面板预览。分别记录请求播放和两个角标出现的时间。遇到未保存内容先停下。

Record `current.url`, `dirty`, the preferred `platform` and `startScene`. Resolve any unsaved work with its author before switching tabs. 记下 `current.url`、`dirty`、原有 `platform` 和 `startScene`。切换标签页前先请改动人处理未保存内容。

```text
cocos_query {"kind":"scene"}
cocos_editor {"op":"preview_info"}
cocos_scene {"op":"open","params":{"target":"db://assets/CloudRail.scene","discardUnsaved":false}}
```

### Browser · 浏览器

```text
cocos_editor {"op":"preview_open","params":{"platform":"browser"}}
cocos_editor {"op":"preview_info"}
```

Use `localUrl` in a side browser on the same machine. `connected` counts preview pages. Check the rendered ticket and gift labels in the tab. Close the test tab when done. `preview_reload` refreshes every connected browser preview.

同机侧边浏览器可以直接打开 `localUrl`。`connected` 表示已连接的预览页面数。在页面上检查车票和礼盒文字，结束后关闭本次打开的预览页。`preview_reload` 会刷新全部已连接的浏览器预览页。

### Game panel · 编辑器 Game 面板

```text
cocos_editor {"op":"preview_open","params":{"platform":"gameView"}}
cocos_logs {"source":"editor","contains":"PreviewInEditor","sinceMinutes":5,"limit":20}
```

`playRequested` confirms the play request. Check the Game panel for the first visible frame and read the startup logs. Cloud Rail is a static screen. In an interactive project, exercise a known control to confirm input. Use the following call after inspection, restore the original toolbar platform and reopen the previous tab.

`playRequested` 表示已发出播放请求。在 Game 面板检查首帧并查看启动日志。Cloud Rail 是静态界面。测试带交互的工程时，再操作一个已知控件验证输入。检查完执行下一条停止播放，手动恢复工具栏原来的平台并回到之前的标签页。

```text
cocos_editor {"op":"preview_stop_game_view"}
```

### Why is PREVIEW false in the Game panel? · 编辑器预览为何跳过了动画？

In our Creator 3.8.8 test, `if (EDITOR) return` skipped the Game panel. `if (PREVIEW)` reached the browser only among the two previews tested. For logic shared by both previews, use the following condition. `PREVIEW` also covers the simulator. [Select a condition](preview.html) · [Engine definitions](https://github.com/cocos/cocos-engine/blob/v3.8.8/cc.config.json#L641-L671)

在 Creator 3.8.8 的样例中，`if (EDITOR) return` 会跳过 Game 面板。两个预览入口里，`if (PREVIEW)` 只在浏览器中命中。需要在两端预览执行时可用下面的条件，`PREVIEW` 也涵盖模拟器。[选择条件和复制排查提问](zh/preview.html) · [Game 面板画面](media/game-panel.jpg)

```ts
import { EDITOR, EDITOR_NOT_IN_PREVIEW, PREVIEW } from 'cc/env';

const inPreview = PREVIEW || (EDITOR && !EDITOR_NOT_IN_PREVIEW);
```

Compare the browser console with `[Scene]` and `[PreviewInEditor]` in the editor log. The `platform` preference read `browser` even during Game panel playback in this run. Verify the actual output in each mode.

对照浏览器控制台和编辑器日志里的 `[Scene]`、`[PreviewInEditor]`。本次 Game 面板播放期间，`platform` 偏好仍返回 `browser`。核对每个入口实际渲染的画面。

### Trace a slow start · 排查启动慢

For an interactive project, record a separate timeline for each mode. Use a screen recording and timestamps from the current run. Mark cold and warm starts separately.

在带交互的工程中，给两种预览各记一条时间线。结合录屏和本轮日志时间戳，注明首次导入或再次启动。

| Stage · 阶段 | Evidence · 核对内容 |
| --- | --- |
| 1. Open Creator after updating · 更新后打开 Creator | Record import and compile progress until the scene is ready. 记录资源导入、编译和场景就绪的时间。 |
| 2. Request preview · 点击预览 | Note the selected mode, scene and time of the Play request. 记录预览方式、启动场景和点击时刻。 |
| 3. Black screen · 黑屏 | Measure from the blank view to the first game frame. Check the browser console or Game panel logs. 从空白画面计到首个游戏画面，核对浏览器控制台或 Game 面板日志。 |
| 4. Preparing · 界面显示准备中 | Record the last visible progress message and time to first successful interaction. 记录最后一条进度提示和首次操作成功的时间。 |

<a id="capture"></a>

## Capture a UI issue · 截图复查界面

**Editor · 在线**

> Capture the open Cloud Rail scene with its game camera at design resolution. Also capture the scene view focused on the ticket badge. Report the PNG paths, dimensions and source of each image.

> 用当前 Cloud Rail 场景的游戏相机按设计分辨率截图，再聚焦车票角标截一张场景视图。给出两张 PNG 的路径、尺寸和画面来源。

```text
cocos_capture {"view":"game","scale":1,"frames":2,"inline":false}
cocos_capture {"view":"scene","focus":"Canvas/Board/Tickets/Badge","maxWidth":1024,"inline":false}
```

Check `image.path`, `image.width` and `image.height`. Cloud Rail's game camera should produce 1200 × 800. Both captures come from the editor and may include unsaved work. For preview evidence, capture the running browser tab or Game panel separately. PNGs go to `temp/cocos-mcp/captures/`. Omit `focus` to preserve your scene view framing, or frame the previous selection again afterward.

检查 `image.path`、`image.width` 和 `image.height`。Cloud Rail 的游戏相机应输出 1200 × 800。两张图都来自编辑器，可能包含未保存内容。要记录实际预览画面，请另外截取运行中的浏览器页或 Game 面板。PNG 存在 `temp/cocos-mcp/captures/`。希望保留场景视图取景时省略 `focus`，或在截图后重新聚焦之前查看的节点。

<a id="verify"></a>

## Review, save and read back · 试跑、保存、回读和复原

**Headless · 无头**

Close your `examples/cloud-rail` copy in Creator. Connect your assistant to that copy with the 3.8.8 engine configured. Keep the original sample for comparison. [Engine setup](usage.md#setup) · [Read-only layout check](#ui) · [Find text](#text)

在 Creator 中关闭 `examples/cloud-rail` 的副本。把编程助手接到这份副本，配置 3.8.8 引擎，保留原样例供比对。[引擎配置](usage.md#setup) · [只读检查布局](#ui) · [查找文案](#text)

### Preview the ticket change · 试改车票角标

> Use cocos_status to check daemon.projectDir against my closed Cloud Rail copy and confirm headless.available. Stop if either check fails. Read both badges in Board.prefab and CloudRail.scene. Expect NEW #88eedb at all four paths. Dry-run only Board/Tickets/Badge in Board.prefab to SALE #ffbd39 with cocos_edit. Show the diff, layout notes and sourceSha256. Wait for my approval.

> 用 cocos_status 核对 daemon.projectDir 指向已关闭的 Cloud Rail 副本，确认 headless.available。检查失败就停下。读取 Board.prefab 和 CloudRail.scene 里的车票、礼盒角标，确认四处都是 NEW #88eedb。用 cocos_edit 只试改 Board.prefab 中的 Board/Tickets/Badge 为 SALE #ffbd39。展示差异、布局提示和 sourceSha256，等我确认。

```text
cocos_edit {"backend":"headless","target":"db://assets/Board.prefab","dryRun":true,"ops":[{"op":"set","node":"Board/Tickets/Badge","component":"cc.Label","props":{"string":"SALE","color":"#ffbd39"}}]}
```

Expect `saved: false` and only `_string` and `_color` on the ticket in `review.changes`. If `review.needsReview` or `review.truncated` is true, inspect the full diff first. Check the label width in Creator when you reopen the project. [Layout measurements](proof.md#layout)

试跑应返回 `saved: false`，`review.changes` 只列出车票的 `_string` 和 `_color`。若 `review.needsReview` 或 `review.truncated` 为 `true`，先检查完整差异。重开 Creator 时核对文字自动尺寸。[排版实测](proof.md#layout)

### Approve and check four paths · 确认保存，回读四处

> I approve this preview. Repeat the same cocos_edit with dryRun false and expectedSha256 set to the reviewed sourceSha256. On conflict, show a fresh preview and wait. After saved is true, read the text and color of Tickets/Badge and Gifts/Badge in both Board.prefab and CloudRail.scene. Report all four paths, the Prefab link and the file check. Preserve overrides and stop on any mismatch.

> 我确认这次试跑。沿用原 cocos_edit 操作，把 dryRun 设为 false，expectedSha256 取刚才的 sourceSha256。遇到 conflict，重新试跑并等我确认。收到 saved 为 true 后，分别读取 Board.prefab 和 CloudRail.scene 中 Tickets/Badge 与 Gifts/Badge 的文案和颜色。列出四条路径、Prefab 关联和文件检查结果。保留实例覆盖，遇到差异就停下报告。

Run these queries before and after the edit. The hash protects the source Prefab. The scene has its own saved overrides.

修改前后各跑一次以下查询。哈希核验的是源 Prefab，场景文件还保存了实例覆盖。

```text
cocos_query {"kind":"node","target":"db://assets/Board.prefab","node":"Board/Tickets/Badge","components":["cc.Label"],"props":["string","color"]}
cocos_query {"kind":"node","target":"db://assets/Board.prefab","node":"Board/Gifts/Badge","components":["cc.Label"],"props":["string","color"]}
cocos_query {"kind":"node","target":"db://assets/CloudRail.scene","node":"Canvas/Board/Tickets/Badge","components":["cc.Label"],"props":["string","color"]}
cocos_query {"kind":"node","target":"db://assets/CloudRail.scene","node":"Canvas/Board/Gifts/Badge","components":["cc.Label"],"props":["string","color"]}
cocos_query {"kind":"tree","target":"db://assets/CloudRail.scene","node":"Canvas/Board","depth":2}
cocos_query {"kind":"check","target":"db://assets/Board.prefab"}
```

| After saving · 保存后 | Tickets/Badge · 车票 | Gifts/Badge · 礼盒 |
| --- | --- | --- |
| `Board.prefab` → `Board` | `SALE #ffbd39` | `NEW #88eedb` |
| `CloudRail.scene` → `Canvas/Board` | `SALE #ffbd39` | `NEW #88eedb` |

Check the original Prefab UUID on `Canvas/Board`, `resave: identical` and empty `missingScripts` and `missingAssets`. In a test copy with a scene override on the ticket’s `_string`, these checks all passed. Reading the ticket label revealed **gold SALE** in the source and **gold NEW** in the scene. Report the affected path and preserve the override.

核对 `Canvas/Board` 的源 Prefab UUID，确认 `resave: identical`，`missingScripts` 和 `missingAssets` 都为空。我们在测试副本里给场景车票的 `_string` 加了覆盖，这些检查全部通过。查询场景实例才发现，源文件是**金色 SALE**，场景里是**金色 NEW**。遇到这种情况，报告具体路径，保留覆盖。

### Restore on request · 按需复原

> Restore only my ticket edit. Confirm the saved values still match the approved change. Dry-run NEW #88eedb on Board/Tickets/Badge in Board.prefab. If the diff only reverses my edit, save with this new sourceSha256 as expectedSha256. Stop on conflict. Reread all four paths and compare the Prefab’s SHA-256 with the original preview hash. Report any difference.

> 只复原本次车票改动。先核对当前值与确认保存的结果一致。在 Board.prefab 的 Board/Tickets/Badge 上试改回 NEW #88eedb。确认差异只撤销本次改动后，用此次试跑的新 sourceSha256 作为 expectedSha256 保存。遇到冲突就停下。再读四处，比较复原后的 Prefab SHA-256 与首次试跑的原始哈希，报告差异。

### Compare two saved Prefabs · 复核两份 Prefab 文件

Choose two versions of the same Creator 3.8.8 Prefab in the local browser page or run the command from the package root. Each file must use UTF-8 and fit within 2 MiB. [Local review page](./review.html) · [CLI script](../scripts/review.js)

在浏览器本地复核页选择同一份 Creator 3.8.8 Prefab 的两个版本，或在工具根目录执行以下命令。每个文件使用 UTF-8 编码，最大 2 MiB。[在线打开复核页](https://iceiko.github.io/cocos-creator-mcp-kit/review.html)

```sh
node scripts/review.js before.prefab after.prefab --json
```

Comparison uses object-table indices. Reordering can add differences. The report shows up to 80 changes and shortens long values. Check the paths, layout and scene instances in Creator. Exit codes are `0` for a completed comparison with no flags, `1` for manual review and `2` for invalid input.

工具按序列化对象的索引比较，重排可能增加差异。最多显示 80 项，长值会截短。请在 Creator 核对目标路径、布局和场景实例。退出码 `0` 表示完成比较且未触发提示，`1` 表示需要人工复核，`2` 表示输入有误。
