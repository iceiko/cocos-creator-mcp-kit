"""Pack only reviewed runtime files. Keep this manifest in sync with public examples."""

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
CLI = "tools/cocos-mcp/cli.js"


def files(directory, names):
    return [directory + '/' + name for name in names.split()]


REQUIRED = [
    "package.json", "README.md", "README.zh-CN.md", "THIRD_PARTY_NOTICES.md", "SECURITY.md",
    "docs/releasing.md", "docs/prefab-diff.js", "CONTRIBUTING.md",
    *files("skills/cocos-asset-impact", """
        SKILL.md agents/openai.yaml package.json scripts/impact.js scripts/trace.cjs
        scripts/checklist.js scripts/changes.cjs scripts/git-snapshot.cjs
    """),
    *files("scripts", "demo.js verify.js mcp-client.js cloud-rail.js project-tour.js review.js"),
    CLI,
    *files("tools/cocos-mcp/lib", """
        component-reflect.js connect.js creator-process.js daemon.js discovery.js domain.js installation.json
        editor-link.js editor-ops.js errors.js front-connection.js game-capture.js headless-link.js jobs.js
        knowledge.js logs.js mcp-stdio.js message-recorder.js onboarding-bridge.js
        onboarding.js paths.js runtime-hash.js schema.js surface.js tools-scene.js tools.js ui-check.js wire.js
    """),
    *files("tools/cocos-mcp/lib/domains", """
        animation.js common.js editor.js index.js knowledge.js scene.js spine.js text.js ui.js view.js
    """),
    *files("tools/cocos-mcp/headless", """
        asset-index.js clip-presets.js clips.js documents.js engine.js host.js node-env.js
        project-scripts.js system-loader.js
    """),
    *files("tools/cocos-mcp/test/fixtures/headless-project", """
        package.json assets/Title.prefab assets/Title.prefab.meta assets/ui.scene
        assets/ui.scene.meta assets/lab.scene assets/lab.scene.meta assets/made.meta
        assets/made/Card.prefab assets/made/Card.prefab.meta
    """),
    *files("extensions/cocos-client-mcp-bridge", """
        package.json dist/bridge-client.js dist/result-serializer.js dist/scene.js
        dist/source-project-main.js
    """),
    *files("tools/cocos-cli-vendor", "LICENSE README.md dist/cocos-cli-serializer.js"),
]

OPTIONAL_GROUPS = [
    files("docs", """
        usage.md proof.md workflows.md agent-guide.md review.html
        index.html zh/index.html kit.css kit.js sitemap.xml robots.txt
        impact.html zh/impact.html impact.css impact.js impact-data.js
        preview.html zh/preview.html preview.css preview.js
    """),
    files("docs/media", "before.png after.png before-preview.jpg after-preview.jpg kit.jpg game-panel.jpg"),
    files("examples/cloud-rail", """
        package.json assets/CloudRail.scene assets/CloudRail.scene.meta
        assets/cloud-rail.png assets/cloud-rail.png.meta assets/Board.prefab
        assets/Board.prefab.meta settings/v2/packages/project.json
    """),
]


def read_source(name, optional=False):
    path = ROOT
    for part in name.split('/'):
        path = path / part
        try:
            info = path.lstat()
        except FileNotFoundError:
            if optional:
                return None
            raise ValueError(f"Missing release input: {name}") from None
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f"Linked release input: {name}")
    if not stat.S_ISREG(info.st_mode):
        raise ValueError(f"Expected a regular file: {name}")
    return path.read_bytes()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def payload(preview):
    content = {}
    license_text = read_source("LICENSE", optional=True)
    if license_text and license_text.strip():
        content["LICENSE"] = license_text
    elif not preview:
        raise ValueError("Public release requires a nonempty root LICENSE. Use --preview for local testing.")
    if preview:
        content["PREVIEW.txt"] = b"Local test build only. Keep this preview private.\n"
    for name in REQUIRED:
        content[name] = read_source(name)
    for group in OPTIONAL_GROUPS:
        available = {name: read_source(name, optional=True) for name in group}
        missing = [name for name, value in available.items() if value is None]
        if not missing:
            content.update(available)
        elif len(missing) < len(group):
            raise ValueError("Incomplete release group. Missing: " + ", ".join(missing))
    content["SHA256SUMS"] = ''.join(
        f"{digest(data)}  {name}\n" for name, data in sorted(content.items())
    ).encode('utf-8')
    return content


def build_archive(content):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w', compression=zipfile.ZIP_STORED) as archive:
        for name, data in sorted(content.items()):
            entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3  # Stable Unix file modes, including on Windows.
            mode = 0o755 if name == CLI else 0o644
            entry.external_attr = (stat.S_IFREG | mode) << 16
            archive.writestr(entry, data)
    with zipfile.ZipFile(stream) as archive:
        if archive.namelist() != sorted(content):
            raise ValueError("ZIP manifest mismatch")
        for name, data in content.items():
            if archive.read(name) != data:
                raise ValueError(f"ZIP entry mismatch: {name}")
    return stream.getvalue()


def output_name(package, preview):
    project = json.loads(package)
    name, version = project.get('name', ''), project.get('version', '')
    if not re.fullmatch(r'[a-z0-9][a-z0-9._-]*', name):
        raise ValueError("Invalid package name")
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.+-]+)?', version):
        raise ValueError("Invalid package version")
    return f"{name}-{version}{'-preview' if preview else ''}.zip"


def write_pair(outputs):
    # Stage both files first. Link into place without replacing existing releases.
    pending = {}
    try:
        for path, data in outputs.items():
            if path.is_symlink() or (path.exists() and path.read_bytes() != data):
                raise ValueError(f"Output exists with different contents. Choose another --out directory: {path}")
            if path.exists():
                continue
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
                pending[path] = Path(temp.name)
                temp.write(data)
        for path, staged in pending.items():
            try:
                os.link(staged, path)
            except FileExistsError:
                if path.is_symlink() or path.read_bytes() != outputs[path]:
                    raise
    finally:
        for staged in pending.values():
            staged.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--preview', action='store_true', help='mark a private, local test build')
    target = parser.add_mutually_exclusive_group()
    target.add_argument('--out', type=Path, default=ROOT / 'build' / 'releases', help='output directory')
    target.add_argument('--check', type=Path, nargs='?', const=Path('.'), metavar='ZIP', help='compare a ZIP and sidecar with this checkout')
    target.add_argument('--list', action='store_true', help='print the allowed source paths as JSON')
    args = parser.parse_args()
    if args.list:
        print(json.dumps({'required': REQUIRED, 'optionalGroups': OPTIONAL_GROUPS, 'license': 'LICENSE'}, indent=2))
        return

    content = payload(args.preview)
    filename = output_name(content['package.json'], args.preview)
    archive = build_archive(content)
    target = args.check if args.check and args.check != Path('.') else args.out / filename
    sidecar = target.with_suffix('.zip.sha256')
    checksum = f"{digest(archive)}  {filename}\n".encode('ascii')
    if args.check:
        if target.name != filename or target.read_bytes() != archive:
            raise ValueError(f"ZIP does not match this checkout: {target}")
        if sidecar.read_bytes() != checksum:
            raise ValueError(f"Checksum mismatch: {sidecar}")
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        write_pair({target: archive, sidecar: checksum})
    print(f"{target} ({len(content)} files, {len(archive)} bytes)")
    print(checksum.decode('ascii'), end='')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        sys.exit(f"Release failed: {error}")
