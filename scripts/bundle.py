"""Repackage a reviewed release payload into the smaller MCP Bundle format."""

import argparse
import json
from pathlib import Path
import sys
import zipfile

from release import CLI, REQUIRED, ROOT, build_archive, digest, output_name, read_source, write_pair


def is_runtime(name):
    return (name in {CLI, "package.json", "docs/prefab-diff.js", "SECURITY.md", "THIRD_PARTY_NOTICES.md"}
            or name.startswith(("skills/cocos-asset-impact/", "tools/cocos-mcp/lib/", "tools/cocos-mcp/headless/",
                                "tools/cocos-cli-vendor/", "extensions/cocos-client-mcp-bridge/")))


def bundle(source):
    """Use only released runtime files. Docs and tests may have changed on main."""
    manifest = read_source("scripts/mcpb-manifest.json")
    metadata = json.loads(manifest)
    content = {"manifest.json": manifest}
    with zipfile.ZipFile(source) as archive:
        names = archive.namelist()
        if len(set(names)) != len(names) or "PREVIEW.txt" in names:
            raise ValueError("Expected a formal ZIP with unique file names")
        for name in ["LICENSE", *filter(is_runtime, REQUIRED)]:
            data = read_source(name)
            if name not in names or archive.getinfo(name).file_size != len(data) or archive.read(name) != data:
                raise ValueError(f"Release differs from the checked-out runtime at {name}")
            content[name] = data
    if metadata["version"] != json.loads(content["package.json"])["version"]:
        raise ValueError("Manifest and package versions differ")
    if metadata["server"]["entry_point"] != CLI:
        raise ValueError("Manifest must start the shipped CLI")
    launch = metadata["server"]["mcp_config"]
    expected_args = ["${__dirname}/" + CLI, "mcp", "--project", "${user_config.project}",
                     "--engine", "${user_config.engine}"]
    if launch["command"] != "node" or launch["args"] != expected_args or launch["env"].get("COCOS_MCP_ALLOW_EXEC") != "0":
        raise ValueError("Unexpected bundle launch configuration")
    return build_archive(content)


def check_registry(data):
    registry = json.loads(read_source("server.json"))
    manifest = json.loads(read_source("scripts/mcpb-manifest.json"))
    version = manifest["version"]
    repository = manifest["repository"]["url"]
    expected = {
        "registryType": "mcpb",
        "identifier": f"{repository}/releases/download/v{version}/cocos-creator-mcp-kit.mcpb",
        "fileSha256": digest(data),
        "transport": {"type": "stdio"},
    }
    if registry["version"] != version or registry["repository"]["url"] != repository:
        raise ValueError("Update the version and repository in server.json")
    if expected not in registry["packages"]:
        raise ValueError(f"Check MCPB URL, transport and SHA-256 in server.json. Expected {expected['fileSha256']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("source", type=Path, nargs="?", help="ZIP from the same release, defaults to build/releases/")
    parser.add_argument("--out", type=Path, default=ROOT / "build" / "bundles")
    parser.add_argument("--check-registry", action="store_true", help="compare server.json with the built bundle offline")
    args = parser.parse_args()
    output = args.out / "cocos-creator-mcp-kit.mcpb"
    source = args.source or ROOT / "build" / "releases" / output_name(read_source("package.json"), False)
    data = bundle(source)
    if args.check_registry:
        check_registry(data)
    checksum = f"{digest(data)}  {output.name}\n".encode("ascii")
    output.parent.mkdir(parents=True, exist_ok=True)
    write_pair({output: data, output.with_suffix(".mcpb.sha256"): checksum})
    print(checksum.decode("ascii"), end="")


if __name__ == "__main__":
    try:
        main()
    except (KeyError, TypeError, ValueError, OSError, zipfile.BadZipFile) as error:
        sys.exit(f"Bundle failed: {error}")
