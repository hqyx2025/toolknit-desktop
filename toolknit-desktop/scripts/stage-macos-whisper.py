"""Build the pinned whisper.cpp runtime on the matching macOS runner."""

import argparse
import ctypes
import json
import os
import platform
from runpy import run_path
import shutil
import subprocess
import tarfile
from pathlib import Path


# The version is also checked by the Rust teleprompter FFI.
VERSION = "1.9.1"
COMMIT = "f049fff95a089aa9969deb009cdd4892b3e74916"
SOURCE = (9016232, "279af4ce60dbf397362868f3bacc75b56a4332ac2541cae155070093f6aaf0e3")
TARGETS = {"arm64": "aarch64-apple-darwin", "x86_64": "x86_64-apple-darwin"}
LIBRARIES = ("libggml-base.dylib", "libggml-cpu.dylib", "libggml.dylib", "libwhisper.dylib")


def run(*command):
    subprocess.run(command, check=True)


def read_output(*command):
    return subprocess.check_output(command, text=True)


def build(source, output, architecture):
    build_dir = output / "build"
    install_dir = output / "install"
    run(
        "cmake", "-S", source, "-B", build_dir,
        "-DCMAKE_BUILD_TYPE=Release",
        f"-DCMAKE_OSX_ARCHITECTURES={architecture}",
        "-DCMAKE_OSX_DEPLOYMENT_TARGET=15.0",
        "-DCMAKE_INSTALL_BINDIR=bin",
        "-DCMAKE_INSTALL_LIBDIR=lib",
        "-DCMAKE_EXE_LINKER_FLAGS=-Wl,-headerpad_max_install_names",
        "-DCMAKE_SHARED_LINKER_FLAGS=-Wl,-headerpad_max_install_names",
        "-DBUILD_SHARED_LIBS=ON",
        "-DWHISPER_BUILD_TESTS=OFF",
        "-DWHISPER_BUILD_SERVER=OFF",
        "-DWHISPER_BUILD_EXAMPLES=ON",
        "-DWHISPER_SDL2=OFF",
        "-DGGML_BACKEND_DL=OFF",
        "-DGGML_NATIVE=OFF",
        "-DGGML_METAL=OFF",
        "-DGGML_BLAS=OFF",
        "-DGGML_OPENMP=OFF",
        "-DGGML_AVX=OFF",
        "-DGGML_AVX2=OFF",
        "-DGGML_FMA=OFF",
        "-DGGML_F16C=OFF",
        "-DGGML_BMI2=OFF",
    )
    run("cmake", "--build", build_dir, "--parallel", str(os.cpu_count() or 2))
    run("cmake", "--install", build_dir, "--prefix", install_dir)
    return install_dir


def stage_binaries(install, output, architecture):
    frameworks = output / "Frameworks"
    executables = output / "MacOS"
    frameworks.mkdir(exist_ok=True)
    executables.mkdir(exist_ok=True)
    staged = []
    install_names = {}
    for name in LIBRARIES:
        library = frameworks / name
        shutil.copy2(install / "lib" / name, library)
        original_id = read_output("otool", "-D", library).splitlines()[1].strip()
        install_names[original_id] = name
        staged.append(library)

    cli = executables / f"whisper-cli-{TARGETS[architecture]}"
    shutil.copy2(install / "bin" / "whisper-cli", cli)
    for binary in (*staged, cli):
        run("lipo", binary, "-verify_arch", architecture)
        dependencies = read_output("otool", "-L", binary).splitlines()[1:]
        command = ["install_name_tool"]
        if binary != cli:
            dependencies = dependencies[1:]  # The first entry is this library's own ID.
            command += ["-id", f"@rpath/{binary.name}"]
        for line in dependencies:
            original = line.strip().split(" (", 1)[0]
            if original.startswith(("/usr/lib/", "/System/Library/")):
                continue
            if original not in install_names:
                raise SystemExit(f"Unexpected dependency in {binary.name}: {original}")
            name = install_names[original]
            location = "@loader_path/../Frameworks" if binary == cli else "@loader_path"
            command += ["-change", original, f"{location}/{name}"]
        run(*command, binary)
        run("codesign", "--force", "--sign", "-", binary)

    run(cli, "--help")
    check_library(frameworks)
    return staged, cli


def check_library(frameworks):
    backend = ctypes.CDLL(str(frameworks / "libggml.dylib"))
    load_backends = backend.ggml_backend_load_all_from_path
    load_backends.argtypes = [ctypes.c_char_p]
    load_backends.restype = None
    load_backends(os.fsencode(frameworks))
    whisper = ctypes.CDLL(str(frameworks / "libwhisper.dylib"))
    whisper.whisper_version.restype = ctypes.c_char_p
    if whisper.whisper_version() != VERSION.encode():
        raise SystemExit("Unexpected whisper.cpp ABI version.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("architecture", choices=TARGETS)
    parser.add_argument("runtime_directory", type=Path)
    parser.add_argument("--source-archive", type=Path)
    args = parser.parse_args()

    if platform.system() != "Darwin" or platform.machine() != args.architecture:
        raise SystemExit("Build whisper.cpp on the matching macOS architecture.")

    verified_archive = run_path(str(Path(__file__).with_name("stage-macos-runtimes.py")))["verified_archive"]
    runtime = args.runtime_directory.resolve()
    output = runtime / "whisper"
    output.mkdir(parents=True, exist_ok=True)
    url = f"https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/{COMMIT}"
    archive = verified_archive(url, output, args.source_archive, SOURCE)
    with tarfile.open(archive, "r:gz") as source_archive:
        source_archive.extractall(output, filter="data")
    source = output / f"whisper.cpp-{COMMIT}"
    install = build(source, output, args.architecture)
    libraries, cli = stage_binaries(install, output, args.architecture)
    whisper_license = runtime / "licenses" / "whisper" / "LICENSE"
    whisper_license.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source / "LICENSE", whisper_license)

    config_path = runtime / "tauri-runtime.conf.json"
    config = json.loads(config_path.read_text(encoding="utf-8"))
    bundle = config["bundle"]
    bundle["externalBin"].append(str(cli.with_name("whisper-cli")))
    bundle["macOS"]["frameworks"].extend(map(str, libraries))
    bundle["macOS"]["files"]["Resources/licenses/whisper/LICENSE"] = str(source / "LICENSE")
    config_path.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
