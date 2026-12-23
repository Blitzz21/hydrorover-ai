"""Step 6a — export the trained model for the Raspberry Pi (ONNX Runtime on the CPU).

    python ml/scripts/export_onnx.py

Writes HydroRover_AI_Dataset/training/export/:
  hydrorover_lettuce.onnx   the model (input: 1x3x224x224 float, ImageNet-normalized RGB)
  model.json                class list, groups, display names, preprocessing and review threshold
Checks that ONNX Runtime gives the same answers as PyTorch before finishing.
Copy both files to the rover's  ~/hydrorover/model/  folder (see rover/ai/README.md).
"""
from __future__ import annotations

import json
import sys

import numpy as np
import onnxruntime as ort
import torch

from common import EVAL_DIR, TRAINING_DIR, taxonomy
from train import build_model


def main() -> int:
    ck = torch.load(TRAINING_DIR / "best.pt", map_location="cpu", weights_only=False)
    classes = ck["classes"]
    model = build_model(ck["arch"], len(classes)); model.load_state_dict(ck["state_dict"]); model.eval()
    out_dir = TRAINING_DIR / "export"; out_dir.mkdir(parents=True, exist_ok=True)
    onnx_path = out_dir / "hydrorover_lettuce.onnx"
    x = torch.randn(2, 3, ck["size"], ck["size"])
    torch.onnx.export(model, x, onnx_path, input_names=["image"], output_names=["logits"],
                      dynamic_axes={"image": {0: "batch"}, "logits": {0: "batch"}}, opset_version=17, dynamo=False)

    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    with torch.no_grad():
        ref = model(x).numpy()
    got = sess.run(None, {"image": x.numpy()})[0]
    diff = float(np.abs(ref - got).max())
    if diff > 1e-3:
        raise SystemExit(f"ONNX output differs from PyTorch by {diff:.4f}; export not trusted.")

    thr_file = EVAL_DIR / "threshold.json"
    thr = json.loads(thr_file.read_text())["review_below"] if thr_file.exists() else 0.6
    group_of, name_of = taxonomy()
    (out_dir / "model.json").write_text(json.dumps({
        "model": onnx_path.name, "arch": ck["arch"], "input_size": ck["size"], "mean": ck["mean"], "std": ck["std"],
        "resize": 256, "center_crop": ck["size"], "color": "RGB",
        "review_below": thr, "val_macro_f1": round(float(ck["val_macro_f1"]), 4),
        "classes": [{"index": i, "class": c, "group": group_of.get(c, "unknown"), "name": name_of.get(c, c)} for i, c in enumerate(classes)],
    }, indent=2), encoding="utf-8")
    print(f"Exported {onnx_path} ({onnx_path.stat().st_size / 1e6:.1f} MB), max difference vs PyTorch {diff:.2e}, review below {thr}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
