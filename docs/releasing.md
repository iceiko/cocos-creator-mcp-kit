# Building a release · 制作发行包

Run these commands from a source checkout with Node.js 22 or 24 and Python 3. The packager uses the Python standard library offline. Users of the runtime ZIP only need Node.js and the Creator components required by their chosen workflow.

在源码仓库根目录使用 Node.js 22 或 24 和 Python 3。打包工具离线使用 Python 标准库。运行 ZIP 中的工具只需 Node.js 及相应工作流要求的 Creator 组件。

## Local preview · 本地试用

```sh
npm run release -- --list
npm run release -- --preview --out build/try
```

`--list` prints the reviewed input paths. A private preview carries a `-preview.zip` suffix and a `PREVIEW.txt` marker. This lets maintainers try the package while licensing is under review. Keep this build local.

`--list` 列出允许打包的路径。主许可证待定时可以用 `--preview` 本地试跑。试用包以 `-preview.zip` 结尾，内含 `PREVIEW.txt` 标记，仅供本机验证。

## Build and verify · 打包和校验

```sh
npm ci
npm test
npm run check:serializer
npm run release
```

The release build requires a nonempty root `LICENSE`. Review its terms, the third-party notices and the example assets for distribution. The default output is `build/releases/<name>-<version>.zip` and its `.zip.sha256` file. A new `--out` directory lets you rebuild a version with different inputs while retaining earlier packages.

正式打包需要根目录有非空的 `LICENSE`。发布前确认主许可证、第三方声明及示例素材的分发范围。默认生成 `build/releases/<name>-<version>.zip` 和对应的 `.zip.sha256` 文件。同版本的输入有变动时，换一个 `--out` 目录可保留旧包。

Use the actual filename from the previous command. `--check` rebuilds the expected bytes from the same checkout and compares the ZIP and its checksum. Add `--preview` when checking a local preview.

用上一步打印的实际文件名替换下例。`--check` 会在内存中从同一份源码重建 ZIP，对比整个文件和外部校验值。检查试用包时加 `--preview`。

```sh
npm run release -- --check build/releases/cocos-mcp-prefab-proof-0.1.0.zip
```

Extract the ZIP into an empty directory and run the README quick start from there. Check the sample and CLI under the conditions claimed in the release notes. Record engine-dependent skips, actual Creator editor runs and browser previews. Attach both the verified ZIP and its checksum to the release for that source revision.

将 ZIP 解压至空目录，在解压目录执行 README 的快速上手步骤。按发行说明中的环境实测示例和 CLI，记录跳过的引擎测试、实际运行的 Creator 编辑器和浏览器预览结果。在对应源码版本的 Release 附上已验证的 ZIP 和校验文件。

## Build a local MCP bundle · 制作 MCPB

Use a source checkout that includes `scripts/bundle.py`. The ZIP for `v0.1.0` comes from tag `v0.1.0`. Its MCPB packager was added on `main` after the tag. For this version, use the published ZIP or one built at that tag. Use `python3` where required.

`v0.1.0` 的完整 ZIP 对应同名标签。MCPB 打包器在发版后补入 `main`。复建首版 MCPB 时，请在含打包器的源码目录中使用首版正式 ZIP 或从该标签重建的 ZIP，按需替换下例中的文件路径和 Python 命令。

```sh
python -B scripts/bundle.py build/releases/cocos-mcp-prefab-proof-0.1.0.zip --check-registry
```

The packager checks the reviewed runtime files against the source tree. It writes `prefab-proof.mcpb` and its SHA-256 to `build/bundles/`. `--check-registry` compares the bundle to `server.json` locally. For a new release, first build without the flag, then update the version, HTTPS download URL and hash in the registry manifest and rerun the check. Verify the uploaded bundle by downloading it and checking the hash again. [MCPB package requirements](https://modelcontextprotocol.io/registry/package-types#mcpb-packages)

打包器逐项对照源码与 ZIP 中的运行文件，在 `build/bundles/` 生成 `.mcpb` 和校验文件。`--check-registry` 在本机核对 `server.json`。新版先省略该选项打包，再更新清单版本、下载地址和哈希，重新运行检查。上传后下载公开附件复验。清单供登记使用，目录发布进度以官方查询为准。[Registry 查询](https://registry.modelcontextprotocol.io/v0.1/servers?search=prefab-proof&version=latest)

## Reproducible inputs · 可复现输入

The source manifest in `scripts/release.py` names each included file. Add new runtime dependencies there. The guide pair, screenshots and Cloud Rail project are three optional groups. Every group present needs all its listed files. The packager rejects symbolic links and junctions in the input paths.

源码仓库的 `scripts/release.py` 逐个列出要打包的文件，新增运行依赖时同步更新清单。两份指南、两张截图、Cloud Rail 工程各为一组，每组可整体省略，一旦加入就要配齐。输入路径中的符号链接和目录联接会触发报错。

Each entry uses a fixed timestamp and file mode. Sorted entries use ZIP's uncompressed storage for repeatable bytes. `SHA256SUMS` lists each payload file. To check an extracted package on Linux, run `sha256sum -c SHA256SUMS` in the extracted directory. On macOS use `shasum -a 256 -c SHA256SUMS`. On Windows compare `Get-FileHash -Algorithm SHA256 <zip-path>` with the published `.zip.sha256` before extracting.

包内条目按路径排序，固定时间戳和文件权限，以 ZIP 原样存储模式写入。`SHA256SUMS` 列出每个载荷文件的摘要。Linux 在解压目录运行 `sha256sum -c SHA256SUMS`，macOS 使用 `shasum -a 256 -c SHA256SUMS`。Windows 解压前可用 `Get-FileHash -Algorithm SHA256 <zip-path>` 与发布的 `.zip.sha256` 对照。
