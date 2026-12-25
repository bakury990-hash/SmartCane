from __future__ import annotations

import hashlib
import os
from pathlib import Path
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / "models" / "yolo11n.onnx"
PUBLIC_MODEL = ROOT / "public" / "models" / "yolo11n.onnx"
DOWNLOAD = MODEL.with_suffix(".onnx.part")
URL = "https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.onnx"
EXPECTED_SIZE = 10_930_182
EXPECTED_SHA256 = "634279b40c07c6391472c51ad45b81ebc48706a9a1fe72dd3396322acd0c053b"


def digest(path: Path) -> str:
    result = hashlib.sha256()
    with path.open("rb") as model_file:
        for chunk in iter(lambda: model_file.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def verify(path: Path) -> None:
    if not path.is_file() or path.stat().st_size != EXPECTED_SIZE:
        raise ValueError(f"Unexpected model size for {path}.")
    actual = digest(path)
    if actual != EXPECTED_SHA256:
        raise ValueError(f"Model SHA-256 mismatch: {actual}")


def main() -> None:
    MODEL.parent.mkdir(parents=True, exist_ok=True)
    if MODEL.exists():
        verify(MODEL)
        PUBLIC_MODEL.parent.mkdir(parents=True, exist_ok=True)
        if not PUBLIC_MODEL.exists() or digest(PUBLIC_MODEL) != EXPECTED_SHA256:
            PUBLIC_MODEL.write_bytes(MODEL.read_bytes())
        print(f"Verified existing model: {MODEL}")
        return

    request = Request(URL, headers={"User-Agent": "AI-Smart-Cane-model-setup"})
    try:
        with urlopen(request, timeout=60) as response, DOWNLOAD.open("wb") as output:
            while chunk := response.read(1024 * 1024):
                output.write(chunk)
        verify(DOWNLOAD)
        os.replace(DOWNLOAD, MODEL)
        PUBLIC_MODEL.parent.mkdir(parents=True, exist_ok=True)
        PUBLIC_MODEL.write_bytes(MODEL.read_bytes())
    except Exception:
        DOWNLOAD.unlink(missing_ok=True)
        raise
    print(f"Downloaded and verified: {MODEL}")


if __name__ == "__main__":
    main()
