"""Build the npx installer from the runtime shared with the ZIP and MCP bundle."""

import argparse
import io
import json
from pathlib import Path
import struct
import sys
import tarfile
import zipfile
import zlib

from bundle import is_runtime
from release import CLI, REQUIRED, ROOT, digest, output_name, read_source, write_pair


INSTALLATION = "tools/cocos-mcp/lib/installation.json"


def runtime(source):
    names = sorted(["LICENSE", *filter(is_runtime, REQUIRED)])
    installation = json.loads(read_source(INSTALLATION))
    if not isinstance(installation, list) or not all(isinstance(name, str) for name in installation) or sorted(installation) != names:
        raise ValueError("installation.json must list each released runtime file exactly once")
    content = {}
    with zipfile.ZipFile(source) as archive:
        entries = archive.namelist()
        if len(set(entries)) != len(entries) or "PREVIEW.txt" in entries:
            raise ValueError("Expected a formal ZIP with unique file names")
        for name in names:
            data = read_source(name)
            if name not in entries or archive.getinfo(name).file_size != len(data) or archive.read(name) != data:
                raise ValueError(f"Release differs from the checked-out runtime at {name}")
            content[name] = data
    package = json.loads(content["package.json"])
    bins = package.get("bin", {})
    if bins.get(package["name"]) != CLI or any(target != CLI for target in bins.values()):
        raise ValueError("All npx bin names must point to the shipped CLI")
    if any(package.get(key) for key in ("dependencies", "optionalDependencies", "peerDependencies")):
        raise ValueError("The npx runtime must work without installing dependencies")
    return content


def gzip_stored(data):
    # Fixed gzip header (mtime 0, OS 255) and stored DEFLATE blocks give identical
    # bytes across Python versions, platforms and zlib implementations.
    output = bytearray.fromhex("1f 8b 08 00 00 00 00 00 00 ff")
    for start in range(0, len(data), 65535):
        block = data[start:start + 65535]
        last = start + len(block) == len(data)
        output.extend(struct.pack("<BHH", last, len(block), len(block) ^ 0xffff))
        output.extend(block)
    output.extend(struct.pack("<II", zlib.crc32(data), len(data)))
    return bytes(output)


def build_package(source):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        for name, data in runtime(source).items():
            entry = tarfile.TarInfo("package/" + name)
            entry.size = len(data)
            entry.mode = 0o755 if name == CLI else 0o644
            archive.addfile(entry, io.BytesIO(data))
    return gzip_stored(stream.getvalue())


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("source", type=Path, nargs="?", help="Formal ZIP, defaults to build/releases/")
    parser.add_argument("--out", type=Path, default=ROOT / "build" / "connect")
    args = parser.parse_args()
    source = args.source or ROOT / "build" / "releases" / output_name(read_source("package.json"), False)
    output = args.out / "kit.tgz"
    data = build_package(source)
    checksum = f"{digest(data)}  {output.name}\n".encode("ascii")
    output.parent.mkdir(parents=True, exist_ok=True)
    write_pair({output: data, output.with_suffix(".tgz.sha256"): checksum})
    print(f"{output} ({len(data)} bytes)")
    print(checksum.decode("ascii"), end="")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        sys.exit(f"Connect package failed: {error}")
