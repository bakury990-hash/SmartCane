from __future__ import annotations

import argparse
import shutil
from pathlib import Path

from ultralytics import YOLO


ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    parser = argparse.ArgumentParser(description="Export official YOLO11n weights to browser-compatible ONNX.")
    parser.add_argument("--output", type=Path, default=ROOT / "models" / "yolo11n-export.onnx")
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)

    model = YOLO("yolo11n.pt")
    exported = Path(model.export(
        format="onnx",
        imgsz=640,
        dynamic=False,
        simplify=False,
        opset=17,
        half=False,
        nms=False,
    ))
    shutil.copy2(exported, args.output)
    print(f"Exported YOLO11n ONNX to {args.output}")
    print("Run scripts/verify_model.py with this file before selecting it in the app.")


if __name__ == "__main__":
    main()
