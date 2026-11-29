import argparse
import hashlib
import json
import platform
import statistics
import time
from pathlib import Path
from urllib.request import urlopen

from .ai import MockModel, RoboflowModel, UltralyticsModel, interpret, read_image, timed_prediction


def main():
    parser = argparse.ArgumentParser(prog="hydrorover")
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("download-model")
    for action in ("infer", "benchmark"):
        command = sub.add_parser(action)
        command.add_argument("image", type=Path)
        command.add_argument("--backend", choices=["local", "roboflow", "mock"], default="local")
        command.add_argument("--weights", type=Path, default=Path("models/research/lettuce_leaf_disease/best.pt"))
        command.add_argument("--model-id", default="zakyazda/lettuce_leaf_disease")
        command.add_argument("--model-version", default="8df0fb2f9b43b630625070a1d28acd10b44af1c0")
        command.add_argument("--image-size", type=int, default=480)
        command.add_argument("--runs", type=int, default=10)
        command.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.action == "download-model":
        manifest = json.loads(Path("models/manifest.json").read_text())
        target = Path(manifest["local_path"])
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_suffix(".download")
        digest = hashlib.sha256()
        try:
            with urlopen(manifest["url"], timeout=60) as response, temporary.open("wb") as output:
                while chunk := response.read(1024 * 1024):
                    digest.update(chunk)
                    output.write(chunk)
            if digest.hexdigest() != manifest["sha256"] or temporary.stat().st_size != manifest["bytes"]:
                raise ValueError("Checkpoint integrity verification failed")
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)
        print(json.dumps({"path": str(target), "sha256": digest.hexdigest()}))
        return
    import os
    model = (MockModel() if args.backend == "mock" else
             RoboflowModel(os.getenv("ROBOFLOW_API_KEY", ""),
                 args.model_id if args.model_id != "zakyazda/lettuce_leaf_disease" else "lettuce-disease-auek1-0zszw/1") if args.backend == "roboflow" else
             UltralyticsModel(args.weights, args.model_id, args.model_version, args.image_size))
    image = read_image(args.image)
    if not 1 <= args.runs <= 10000:
        parser.error("--runs must be between 1 and 10000")
    if args.action == "infer":
        predictions, ms = timed_prediction(model, image)
        outcome, best = interpret(predictions)
        report = {"model_id": model.model_id, "model_version": model.version, "simulated": model.simulated,
                  "outcome": outcome, "predicted_class": best.label if best else None,
                  "inference_time_ms": ms, "predictions": [p.model_dump() for p in predictions]}
    else:
        _, cold = timed_prediction(model, image)
        times, failures = [], 0
        for _ in range(args.runs):
            try:
                _, ms = timed_prediction(model, image)
                times.append(ms)
            except Exception:
                failures += 1
        report = {"host": platform.platform(), "processor": platform.processor(), "python": platform.python_version(),
                  "model_id": model.model_id, "model_version": model.version, "image": str(args.image),
                  "image_size": args.image_size, "confidence_policy": "reporting threshold 0.65; local raw detections at 0.10",
                  "image_sha256": hashlib.sha256(args.image.read_bytes()).hexdigest(), "simulated": model.simulated,
                  "cold_ms": cold, "attempted_warm_runs": args.runs, "failures": failures,
                  "failure_rate": failures/args.runs, "warm_ms": times,
                  "median_ms": statistics.median(times) if times else None,
                  "note": "Host measurements, not automatically Raspberry Pi results. Includes model preprocessing and postprocessing; excludes capture and disk I/O."}
    payload = json.dumps(report, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(payload, encoding="utf-8")
    print(payload)


if __name__ == "__main__":
    main()
