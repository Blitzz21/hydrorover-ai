"""Trains the symptom detector (RF-DETR Nano, Apache 2.0) on the box dataset and exports it to ONNX for the Pi.

    python ml/scripts/build_detection.py        # first, once
    python ml/scripts/train_detector.py         # train, test, export
    python ml/scripts/train_detector.py --export-only

The detector draws boxes around sick leaves. It does not decide whether a plant is healthy: the classifier
(train.py) does that. On the rover the detector runs only when the classifier finds symptoms or is unsure.

Output: HydroRover_AI_Dataset/detection_training/ (checkpoints, logs) and
HydroRover_AI_Dataset/training/export/hydrorover_detector.onnx + detector.json (copied to the Pi with the classifier).
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "HydroRover_AI_Dataset"
DATA = ROOT / "detection"
RUN = ROOT / "detection_training"
EXPORT = ROOT / "training" / "export"


def classes() -> list[str]:
    cats = json.loads((DATA / "train" / "_annotations.coco.json").read_text(encoding="utf-8"))["categories"]
    return [c["name"] for c in sorted(cats, key=lambda c: c["id"])]


def train(args) -> None:
    from rfdetr import RFDETRNano
    model = RFDETRNano()
    model.train(dataset_dir=str(DATA), output_dir=str(RUN), epochs=args.epochs, batch_size=args.batch,
                grad_accum_steps=args.accum, lr=1e-4, num_workers=args.workers, early_stopping=True,
                early_stopping_patience=args.patience, run_test=True, tensorboard=False, progress_bar=None,
                multi_scale=False, seed=42)   # fixed 384 px: multi-scale is too slow on a 4 GB laptop GPU


def export(threshold: float) -> None:
    from rfdetr import RFDETRNano
    best = next((RUN / n for n in ("checkpoint_best_total.pth", "checkpoint_best_ema.pth", "checkpoint_best_regular.pth")
                 if (RUN / n).exists()), None)
    if best is None:
        raise SystemExit(f"No trained checkpoint in {RUN}")
    model = RFDETRNano(pretrain_weights=str(best))
    onnx = Path(model.export(output_dir=str(RUN / "onnx"), verbose=False))
    if onnx.is_dir():
        onnx = next(onnx.glob("*.onnx"))
    EXPORT.mkdir(parents=True, exist_ok=True)
    shutil.copy2(onnx, EXPORT / "hydrorover_detector.onnx")
    res = model.model_config.resolution
    (EXPORT / "detector.json").write_text(json.dumps({
        "architecture": "RF-DETR Nano", "license": "Apache-2.0", "checkpoint": best.name,
        "input": {"size": res if isinstance(res, int) else list(res), "mean": [0.485, 0.456, 0.406],
                  "std": [0.229, 0.224, 0.225], "layout": "NCHW RGB 0..1 then normalised"},
        "outputs": "dets [1,N,4] boxes as normalised cx,cy,w,h; labels [1,N,C] logits (sigmoid)",
        "classes": classes(), "threshold": threshold,
        "note": "Draws symptom boxes only. The classifier decides healthy / symptoms / review.",
    }, indent=2), encoding="utf-8")
    print(f"Exported {EXPORT / 'hydrorover_detector.onnx'} ({onnx.stat().st_size / 1e6:.1f} MB) from {best.name}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--epochs", type=int, default=15)
    ap.add_argument("--batch", type=int, default=4, help="per step; 4 fits a 4 GB GPU at Nano resolution")
    ap.add_argument("--accum", type=int, default=4, help="gradient accumulation: effective batch = batch × accum")
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--patience", type=int, default=5)
    ap.add_argument("--threshold", type=float, default=0.4, help="box confidence kept on the rover")
    ap.add_argument("--export-only", action="store_true")
    args = ap.parse_args()
    if not args.export_only:
        train(args)
    export(args.threshold)


if __name__ == "__main__":
    main()
