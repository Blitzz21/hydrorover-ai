"""Score the exported symptom detector (the ONNX file the Pi runs) on the detection test split, per class.

    python ml/scripts/evaluate_detector.py

Writes HydroRover_AI_Dataset/evaluation/detector_report.md and detector_per_class.csv.
Uses rover/ai/hydrorover_ai.py's SymptomDetector, so the numbers are for exactly what runs on the rover.
"""
from __future__ import annotations

import contextlib
import csv
import io
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image
from pycocotools.coco import COCO
from pycocotools.cocoeval import COCOeval

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "rover" / "ai"))
import hydrorover_ai  # noqa: E402

TEST = ROOT / "HydroRover_AI_Dataset" / "detection" / "test"
EXPORT = ROOT / "HydroRover_AI_Dataset" / "training" / "export"
OUT = ROOT / "HydroRover_AI_Dataset" / "evaluation"


def main() -> int:
    det = hydrorover_ai.SymptomDetector(EXPORT)
    keep_threshold = det.threshold
    det.threshold = 0.01                      # score every box; mAP sweeps the threshold itself
    with contextlib.redirect_stdout(io.StringIO()):
        gt = COCO(str(TEST / "_annotations.coco.json"))
    name_to_id = {c["name"]: c["id"] for c in gt.loadCats(gt.getCatIds())}

    results = []
    for img in gt.loadImgs(gt.getImgIds()):
        W, H = img["width"], img["height"]
        for b in det.detect(Image.open(TEST / img["file_name"])):
            results.append({"image_id": img["id"], "category_id": name_to_id[b.label], "score": b.confidence,
                            "bbox": [b.x * W, b.y * H, b.w * W, b.h * H]})
    det.threshold = keep_threshold
    if not results:
        print("The detector found nothing on the test split."); return 1

    with contextlib.redirect_stdout(io.StringIO()):
        dt = gt.loadRes(results)
        ev = COCOeval(gt, dt, "bbox"); ev.params.maxDets = [1, 10, 100]
        ev.evaluate(); ev.accumulate(); ev.summarize()
    overall = {"mAP 50:95": ev.stats[0], "mAP 50": ev.stats[1], "mAP 75": ev.stats[2], "Recall (100 boxes)": ev.stats[8]}

    # per class: AP at IoU 0.5 and 0.5:0.95, from the precision table [iou, recall, class, area, maxdets]
    prec = ev.eval["precision"]
    rows = []
    for k, cid in enumerate(ev.params.catIds):
        name = gt.cats[int(cid)]["name"]
        n = len(gt.getAnnIds(catIds=[int(cid)]))
        p50, pall = prec[0, :, k, 0, -1], prec[:, :, k, 0, -1]
        ap50 = float(p50[p50 > -1].mean()) if (p50 > -1).any() else float("nan")
        ap = float(pall[pall > -1].mean()) if (pall > -1).any() else float("nan")
        rows.append((name, n, ap50, ap))

    OUT.mkdir(parents=True, exist_ok=True)
    with open(OUT / "detector_per_class.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f); w.writerow(["class", "test_boxes", "AP50", "AP50_95"])
        for name, n, a50, a in rows: w.writerow([name, n, f"{a50:.3f}", f"{a:.3f}"])

    cfg = json.loads((EXPORT / "detector.json").read_text(encoding="utf-8"))
    fmt = lambda v: "n/a" if v != v else f"{v:.3f}"
    lines = [
        "# Symptom detector evaluation", "",
        f"Model: {cfg['architecture']} ({cfg['license']}), exported ONNX as run on the rover, input {cfg['input']['size']} px.",
        f"Scored {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC by ml/scripts/evaluate_detector.py on the detection test split: "
        f"**{len(gt.getImgIds())} photos, {len(gt.getAnnIds())} boxes**, never used for training or for picking the best round.", "",
        "| Metric | Value |", "|---|---:|", *[f"| {k} | {fmt(v)} |" for k, v in overall.items()], "",
        "mAP 50 counts a box as right when it overlaps the true box by at least half (IoU ≥ 0.5). mAP 50:95 averages "
        "stricter overlaps up to 0.95, so it is always lower.", "",
        "## Per class", "", "| Class | Test boxes | AP 50 | AP 50:95 |", "|---|---:|---:|---:|",
        *[f"| {name} | {n} | {fmt(a50)} | {fmt(a)} |" for name, n, a50, a in rows], "",
        "## Read this before trusting the numbers",
        "- The detector only shows *where* the spots are. The classifier decides the plant's result.",
        "- Classes with fewer than about 10 test boxes give unreliable scores: one box more or less changes them a lot.",
        "- Downy mildew, mosaic-like viral and Rhizoctonia boxes come from 3 videos. Their test frames are later frames "
        "of the same videos, so those scores are optimistic.",
        "- Expect lower scores on the rover's own photos until they are added to training.", "",
    ]
    (OUT / "detector_report.md").write_text("\n".join(lines), encoding="utf-8")
    sys.stdout.reconfigure(errors="replace"); print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
