"""Stage pinned ONNX Runtime and qpdf releases for a macOS bundle."""

import argparse
import hashlib
import json
import shutil
import struct
import tarfile
from zipfile import ZipFile
from pathlib import Path
from urllib.request import urlopen


ONNX_VERSION = "1.22.0"
QPDF_VERSION = "12.4.3"
ARCHITECTURES = {
    "arm64": ("aarch64-apple-darwin", 0x0100000C),
    "x86_64": ("x86_64-apple-darwin", 0x01000007),
}
ONNX_ARCHIVES = {
    "arm64": (25943843, "cab6dcbd77e7ec775390e7b73a8939d45fec3379b017c7cb74f5b204c1a1cc07"),
    "x86_64": (27889590, "e4ec94a7696de74fb1b12846569aa94e499958af6ffa186022cfde16c9d617f0"),
}
QPDF_ARCHIVES = {
    "arm64": (3230004, "037bd95c5ebce1fea87ee4da7e4c03a0fa1dd3aba048965e0fd666280154f7bb"),
    "x86_64": (2978864, "0cb25c87144b084f4b964c032490c89d4af174cd6fde58204194250726f29778"),
}
QPDF_SOURCE = (19734871, "c65364f01a47bdbbe3347288fcb47974138192b780827ef815fc677429733563")

def verified_archive(url, output, cached_archive, integrity):
    size, digest = integrity
    archive = cached_archive or output / url.rsplit("/", 1)[-1]
    if cached_archive is None:
        with urlopen(url, timeout=60) as response:
            archive.write_bytes(response.read(size + 1))

    with archive.open("rb") as stream:
        if archive.stat().st_size != size or hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise SystemExit(f"{archive} does not match the pinned release archive.")
    return archive


def stage_macho(source, destination, architecture):
    magic, cpu = struct.unpack("<II", source.read(8))
    if magic != 0xFEEDFACF or cpu != ARCHITECTURES[architecture][1]:
        raise SystemExit(f"{destination.name} does not match the {architecture} Mach-O target.")
    source.seek(0)
    with destination.open("wb") as stream:
        shutil.copyfileobj(source, stream)


def stage_notices(archive, output, component, prefix, names):
    directory = output / "licenses" / component
    directory.mkdir(parents=True, exist_ok=True)
    files = {}
    with tarfile.open(archive, "r:gz") as source:
        for name in names:
            path = directory / name
            with source.extractfile(f"{prefix}/{name}") as stream:
                path.write_bytes(stream.read())
            files[f"Resources/licenses/{component}/{name}"] = str(path)
    return files


def stage_onnxruntime(architecture, output, cached_archive):
    package = f"onnxruntime-osx-{architecture}-{ONNX_VERSION}"
    library = f"libonnxruntime.{ONNX_VERSION}.dylib"
    origin = f"https://github.com/microsoft/onnxruntime/releases/download/v{ONNX_VERSION}"
    archive = verified_archive(f"{origin}/{package}.tgz", output, cached_archive, ONNX_ARCHIVES[architecture])
    path = output / library
    with tarfile.open(archive, "r:gz") as source:
        with source.extractfile(f"{package}/lib/{library}") as stream:
            stage_macho(stream, path, architecture)
    notices = stage_notices(archive, output, "onnxruntime", package, ("LICENSE", "ThirdPartyNotices.txt"))
    return str(path), notices


def stage_qpdf(architecture, output, cached_archive, cached_source):
    package = f"qpdf-{QPDF_VERSION}"
    origin = f"https://github.com/qpdf/qpdf/releases/download/v{QPDF_VERSION}"
    archive = verified_archive(f"{origin}/{package}-bin-macos-{architecture}.zip",
                               output, cached_archive, QPDF_ARCHIVES[architecture])
    source_archive = verified_archive(f"{origin}/{package}.tar.gz", output, cached_source, QPDF_SOURCE)
    target = ARCHITECTURES[architecture][0]
    binary = output / f"qpdf-{target}"
    dylib = output / "libqpdf.30.dylib"
    with ZipFile(archive) as source:
        with source.open("bin/qpdf") as stream:
            stage_macho(stream, binary, architecture)
        with source.open("lib/libqpdf.30.4.3.dylib") as stream:
            stage_macho(stream, dylib, architecture)
    binary.chmod(0o755)
    notices = stage_notices(source_archive, output, "qpdf", package, ("LICENSE.txt", "NOTICE.md"))
    return str(dylib), notices


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("architecture", choices=ARCHITECTURES)
    parser.add_argument("output", type=Path)
    parser.add_argument("--onnx-archive", type=Path)
    parser.add_argument("--qpdf-archive", type=Path)
    parser.add_argument("--qpdf-source", type=Path)
    args = parser.parse_args()

    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    onnx, onnx_notices = stage_onnxruntime(args.architecture, output, args.onnx_archive)
    qpdf, qpdf_notices = stage_qpdf(args.architecture, output, args.qpdf_archive, args.qpdf_source)
    override = {"bundle": {
        "externalBin": [str(output / "qpdf")],
        "macOS": {"frameworks": [onnx, qpdf], "files": onnx_notices | qpdf_notices},
    }}
    (output / "tauri-runtime.conf.json").write_text(json.dumps(override, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
