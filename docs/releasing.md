# Cocos Creator MCP Kit · Building a release · 制作发行包

[v0.5.1 release · 发行文件](https://github.com/iceiko/cocos-creator-mcp-kit/releases/tag/v0.5.1) · [Source · 源码](https://github.com/iceiko/cocos-creator-mcp-kit/tree/v0.5.1) · [Project tour · 工程导览](proof.md#tour)

Run these commands from a source checkout with Node.js 22 or 24 and Python 3. The packager uses the Python standard library offline. Users of the runtime ZIP only need Node.js and the Creator components required by their chosen workflow.

在源码仓库根目录使用 Node.js 22 或 24 和 Python 3。打包工具离线使用 Python 标准库。运行 ZIP 中的工具只需 Node.js 及相应工作流要求的 Creator 组件。

## Local preview · 本地试用

```sh
npm run release -- --list
npm run release -- --preview --out build/try
```

`--list` prints the reviewed input paths. A private preview carries a `-preview.zip` suffix and a `PREVIEW.txt` marker. Keep this build local.

`--list` 列出允许打包的路径。使用 `--preview` 生成的试用包以 `-preview.zip` 结尾，内含 `PREVIEW.txt` 标记，仅供本机验证。

## Build and verify · 打包和校验

```sh
npm ci
npm test
node scripts/build-impact.js --check
npm run check:serializer
npm run release
```

The release build requires a nonempty root `LICENSE`. Review its terms, the third-party notices and the example assets for distribution. The default output is `build/releases/<name>-<version>.zip` and its `.zip.sha256` file. A new `--out` directory lets you rebuild a version with different inputs while retaining earlier packages.

正式打包需要根目录有非空的 `LICENSE`。发布前确认主许可证、第三方声明及示例素材的分发范围。默认生成 `build/releases/<name>-<version>.zip` 和对应的 `.zip.sha256` 文件。同版本的输入有变动时，换一个 `--out` 目录可保留旧包。

Use the actual filename from the previous command. `--check` rebuilds the expected bytes from the same checkout and compares the ZIP and its checksum. Add `--preview` when checking a local preview.

用上一步打印的实际文件名替换下例。`--check` 会在内存中从同一份源码重建 ZIP，对比整个文件和外部校验值。检查试用包时加 `--preview`。

```sh
npm run release -- --check build/releases/cocos-creator-mcp-kit-0.5.1.zip
```

Extract the ZIP into an empty directory and run the README quick start from there. Check the sample and CLI under the conditions claimed in the release notes. Record engine-dependent skips, actual Creator editor runs and browser previews. Attach both the verified ZIP and its checksum to the release for that source revision.

将 ZIP 解压至空目录，在解压目录执行 README 的快速上手步骤。按发行说明中的环境实测示例和 CLI，记录跳过的引擎测试、实际运行的 Creator 编辑器和浏览器预览结果。在对应源码版本的 Release 附上已验证的 ZIP 和校验文件。

## Build a local MCP bundle · 制作 MCPB

Use the same source revision for the ZIP and MCPB. Use `python3` where required.

使用同一个源码版本构建 ZIP 和 MCPB。按本机环境将 `python` 换成 `python3`。

```sh
python -B scripts/bundle.py build/releases/cocos-creator-mcp-kit-0.5.1.zip --check-registry
```

The packager checks the runtime files against the source tree and writes `cocos-creator-mcp-kit.mcpb` and its SHA-256 to `build/bundles/`. For a new release, first build without `--check-registry`, then update the version, HTTPS download URL and hash in `server.json` and rerun with the flag. Download the published files and verify both hashes. [MCPB package requirements](https://modelcontextprotocol.io/registry/package-types#mcpb-packages)

打包器逐项对照源码与 ZIP 中的运行文件，在 `build/bundles/` 生成 `cocos-creator-mcp-kit.mcpb` 和校验文件。制作新版时先省略 `--check-registry` 打包，更新 `server.json` 中的版本、HTTPS 下载地址和哈希，再加上该选项复验。上传后下载公开附件，重新核对两个包的哈希。

For an archival rebuild, use the `v0.1.0` tag for the original ZIP. Use the first packaging script from `c8d95fd` with that ZIP to recreate its MCPB. [Original tag](https://github.com/iceiko/cocos-creator-mcp-kit/tree/v0.1.0) · [First MCPB packager](https://github.com/iceiko/cocos-creator-mcp-kit/blob/c8d95fd/scripts/bundle.py)

复建历史版本时，首版 ZIP 的源码取自 `v0.1.0` 标签。首版 MCPB 使用该 ZIP 和后补的 `c8d95fd` 源码中的打包器。

## Build and test the npx package · 制作并验证 npx 安装包

```sh
python -B scripts/connect-package.py build/releases/cocos-creator-mcp-kit-0.5.1.zip
node scripts/check-connect-package.js build/connect/kit.tgz
```

The packager checks `tools/cocos-mcp/lib/installation.json` against the shared runtime in the ZIP and MCPB. It writes `kit.tgz` and `kit.tgz.sha256` to `build/connect/`. The check runs npx from a Cloud Rail copy, previews and installs the editor bridge, then repeats the installation. It moves the isolated npm cache aside, starts the configured MCP server and verifies `project_info`. Publish all three packages and their SHA-256 files on the same release. Test the public HTTPS command from a clean project copy.

打包时核对 `tools/cocos-mcp/lib/installation.json` 和 ZIP、MCPB 的共用运行文件，输出 `build/connect/kit.tgz` 和 `kit.tgz.sha256`。验证程序在 Cloud Rail 副本中运行 npx，验收编辑器桥预览、安装和重复安装。移走独立的 npm 缓存，再通过生成的客户端配置启动 MCP 并核对 `project_info`。将三个包和对应校验文件一起发布，用新的工程副本复验公开的 HTTPS 命令。

## Reproducible inputs · 可复现输入

`node scripts/build-impact.js` rebuilds `docs/impact-data.js` from the skill scanner and five saved Cloud Rail files. CI compares the result byte for byte. Before making the ZIP, set `archiveSha256` in `docs/kit.js` to an empty string. The setup prompt then uses the checksum sidecar. After publishing, set it to the verified ZIP digest on the website.

`node scripts/build-impact.js` 从技能扫描器和 Cloud Rail 的 5 份文件重建 `docs/impact-data.js`，CI 逐字节检查。打包时将 `docs/kit.js` 中的 `archiveSha256` 设为空字符串，提示词会给出校验文件的链接。发布后给网站补上已验证的 ZIP 摘要。

To rebuild the published v0.5.1 ZIP, check out [its tag](https://github.com/iceiko/cocos-creator-mcp-kit/tree/v0.5.1). The live site can advance independently. Its AI setup prompt pins the URL and digest of a published ZIP. Update the prompt after publishing each new ZIP so the archive never needs to include its own digest.

复建已发布的 v0.5.1 ZIP 请用[对应标签](https://github.com/iceiko/cocos-creator-mcp-kit/tree/v0.5.1)。在线演示页可以单独更新。AI 接入指令引用已发布的 ZIP 和摘要，因此每次正式发布 ZIP 后再同步网页指令，避免包内包含自身摘要。

The source manifest in `scripts/release.py` names each included file. Add new runtime dependencies there. The guides and both languages of the web pages form one group. The media and Cloud Rail project each have their own group. Every group present needs all its listed files. The packager rejects symbolic links and junctions in the input paths.

源码仓库的 `scripts/release.py` 逐个列出要打包的文件，新增运行依赖时同步更新清单。指南与中英文网页为一组，媒体文件和 Cloud Rail 工程各为一组。每组可整体省略，一旦加入就要配齐。输入路径中的符号链接和目录联接会触发报错。

Each entry uses a fixed timestamp and file mode. Sorted entries use ZIP's uncompressed storage for repeatable bytes. `SHA256SUMS` lists each payload file. To check an extracted package on Linux, run `sha256sum -c SHA256SUMS` in the extracted directory. On macOS use `shasum -a 256 -c SHA256SUMS`. On Windows compare `Get-FileHash -Algorithm SHA256 <zip-path>` with the published `.zip.sha256` before extracting.

包内条目按路径排序，固定时间戳和文件权限，以 ZIP 原样存储模式写入。`SHA256SUMS` 列出每个载荷文件的摘要。Linux 在解压目录运行 `sha256sum -c SHA256SUMS`，macOS 使用 `shasum -a 256 -c SHA256SUMS`。Windows 解压前可用 `Get-FileHash -Algorithm SHA256 <zip-path>` 与发布的 `.zip.sha256` 对照。
