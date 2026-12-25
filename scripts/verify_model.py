from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from PIL import Image


def make_input(image_path: Path | None, size: int = 640) -> np.ndarray:
    if image_path is None:
        return np.zeros((1, 3, size, size), dtype=np.float32)

    with Image.open(image_path) as source:
        source = source.convert("RGB")
        scale = min(size / source.width, size / source.height)
        width = round(source.width * scale)
        height = round(source.height * scale)
        resized = source.resize((width, height), Image.Resampling.BILINEAR)
        canvas = Image.new("RGB", (size, size), (114, 114, 114))
        canvas.paste(resized, ((size - width) // 2, (size - height) // 2))
        pixels = np.asarray(canvas, dtype=np.float32) / 255.0
        return pixels.transpose(2, 0, 1)[None, ...]


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate a YOLO11n ONNX detection model.")
    parser.add_argument("model", nargs="?", type=Path, default=Path("models/yolo11n.onnx"))
    parser.add_argument("--image", type=Path, help="Optional local image for an actual detection test.")
    args = parser.parse_args()

    graph = onnx.load(str(args.model))
    onnx.checker.check_model(graph)
    runtime = ort.InferenceSession(str(args.model), providers=["CPUExecutionProvider"])
    if len(runtime.get_inputs()) != 1:
        raise ValueError("Expected exactly one image input.")
    input_meta = runtime.get_inputs()[0]
    tensor = make_input(args.image)
    outputs = runtime.run(None, {input_meta.name: tensor})
    if not outputs or len(outputs[0].shape) != 3 or outputs[0].shape[1] != 84:
        raise ValueError(f"Unexpected YOLO11n detection output shape: {outputs[0].shape if outputs else None}")
    print(f"ONNX graph valid; input={input_meta.name} {input_meta.shape}; output={outputs[0].shape}")

    if args.image:
        scores = outputs[0][0, 4:, :].max(axis=0)
        detections = int(np.count_nonzero(scores >= 0.25))
        if detections == 0:
            raise ValueError("No detections exceeded 0.25 confidence on the supplied image.")
        print(f"Actual inference passed: {detections} candidates at confidence >= 0.25.")


if __name__ == "__main__":
    main()
