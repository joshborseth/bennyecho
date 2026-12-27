"""Fetch the model files and check every one against a known checksum.

    uv run python scripts/fetch_models.py [--kokoro-from FOLDER]

--kokoro-from copies the two Kokoro files from a folder that already has them. The originals are
only read. Files that are already here and correct are left alone.
"""

import argparse
import hashlib
import shutil
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HOME = Path(__file__).resolve().parent.parent / "models"
KOKORO = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
PARAKEET = "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/resolve/c71fb9dd741f3f98f5149db796c59affd29341f3/"
SILERO = "https://github.com/snakers4/silero-vad/raw/v6.2.1/src/silero_vad/data/"
P = "parakeet-tdt-0.6b-v2-int8/"

FILES = {
    "kokoro-v1.0.onnx": (KOKORO + "kokoro-v1.0.onnx", "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5"),
    "voices-v1.0.bin": (KOKORO + "voices-v1.0.bin", "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"),
    P + "encoder.int8.onnx": (PARAKEET + "encoder.int8.onnx", "928beda4b0aeebed5f577a60d7047a798228073fc3d32782ed3e7526f5760353"),
    P + "decoder.int8.onnx": (PARAKEET + "decoder.int8.onnx", "4d097bae3bac5c96018d5293ba39f1b657296102b142affda40378f38b020f41"),
    P + "joiner.int8.onnx": (PARAKEET + "joiner.int8.onnx", "77a29f3e5ac7d37074e0af465391b80f314015d5b97f0f90c6c7767f1d56f428"),
    P + "tokens.txt": (PARAKEET + "tokens.txt", "ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d"),
    "silero_vad.onnx": (SILERO + "silero_vad.onnx", "1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3"),
}


def checksum(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def fetch(name: str, kokoro_from: Path | None) -> str:
    url, expected = FILES[name]
    target = HOME / name
    if target.exists() and checksum(target) == expected:
        return f"already here  {name}"
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    local = kokoro_from / name if kokoro_from else None
    if local and local.is_file():
        shutil.copyfile(local, part)
    else:
        with urllib.request.urlopen(url, timeout=60) as source, part.open("wb") as out:
            shutil.copyfileobj(source, out, 1 << 20)
    if checksum(part) != expected:
        part.unlink()
        raise SystemExit(f"{name}: the checksum does not match, so it was thrown away")
    part.replace(target)
    return f"fetched       {name}"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--kokoro-from", type=Path)
    source = parser.parse_args().kokoro_from
    with ThreadPoolExecutor(3) as pool:
        for line in pool.map(lambda name: fetch(name, source), FILES):
            print(line, flush=True)


if __name__ == "__main__":
    sys.exit(main())
