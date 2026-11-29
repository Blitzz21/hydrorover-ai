"""Ultralytics detection evaluation on a curated YOLO dataset with real boxes.

Do not run this on the checkpoint's training data and call it independent testing.
"""
import argparse
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("dataset_yaml", type=Path)
    parser.add_argument("--weights", type=Path, default=Path("models/research/lettuce_leaf_disease/best.pt"))
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not args.weights.is_file() or not args.dataset_yaml.is_file():
        parser.error("A local trained checkpoint and reviewed dataset YAML are required")
    from ultralytics import YOLO
    metrics = YOLO(str(args.weights)).val(data=str(args.dataset_yaml.resolve()), split="test", device="cpu", imgsz=480)
    report = {"map50": float(metrics.box.map50), "map50_95": float(metrics.box.map),
              "class_results": metrics.summary(), "speed_ms": metrics.speed,
              "dataset": str(args.dataset_yaml), "weights": str(args.weights)}
    args.output.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report, indent=2, default=str))


if __name__ == "__main__":
    main()
