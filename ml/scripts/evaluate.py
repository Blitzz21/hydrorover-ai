"""Step 5b — evaluate the trained model on the held-out test split, and choose the review threshold.

    python ml/scripts/evaluate.py

Writes HydroRover_AI_Dataset/evaluation/:
  report.md              accuracy, macro-F1, per-class precision / recall / F1, confusion matrix
  per_class.csv, confusion_matrix.csv, predictions.csv (every test image with its prediction)
  threshold.json         confidence below which the rover marks a result "needs human review"

The threshold is chosen on the VALIDATION split (never the test split): the lowest confidence at which
the predictions kept are at least --target-precision correct. The test report then shows how many
test photos would go to review at that threshold and how accurate the rest are.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys

import numpy as np
import torch
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, precision_recall_fscore_support

from common import EVAL_DIR, TRAINING_DIR, taxonomy
from train import build_model, loaders


@torch.no_grad()
def predict(model, dl, device):
    model.eval()
    probs, ys = [], []
    for x, y in dl:
        with torch.autocast(device.type, enabled=device.type == "cuda"):
            p = torch.softmax(model(x.to(device)).float(), 1)
        probs.append(p.cpu().numpy()); ys += y.tolist()
    return np.concatenate(probs), np.array(ys)


def pick_threshold(probs, ys, target: float) -> float:
    conf, pred = probs.max(1), probs.argmax(1)
    for t in np.arange(0.30, 0.991, 0.01):
        keep = conf >= t
        if keep.sum() >= max(5, 0.1 * len(ys)) and (pred[keep] == ys[keep]).mean() >= target:
            return round(float(t), 2)
    return 0.99


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--target-precision", type=float, default=0.90)
    ap.add_argument("--workers", type=int, default=2)
    args = ap.parse_args()

    ck = torch.load(TRAINING_DIR / "best.pt", map_location="cpu", weights_only=False)
    classes = ck["classes"]
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = build_model(ck["arch"], len(classes)); model.load_state_dict(ck["state_dict"]); model.to(device)
    ds, dl = loaders(classes, 64, args.workers)

    vp, vy = predict(model, dl["val"], device)
    thr = pick_threshold(vp, vy, args.target_precision)
    tp, ty = predict(model, dl["test"], device)
    pred, conf = tp.argmax(1), tp.max(1)
    labels = list(range(len(classes)))
    acc = accuracy_score(ty, pred)
    mf1 = f1_score(ty, pred, labels=labels, average="macro", zero_division=0)
    p, r, f, s = precision_recall_fscore_support(ty, pred, labels=labels, zero_division=0)
    cm = confusion_matrix(ty, pred, labels=labels)
    keep = conf >= thr
    kept_acc = float((pred[keep] == ty[keep]).mean()) if keep.any() else 0.0
    _, name_of = taxonomy()

    EVAL_DIR.mkdir(parents=True, exist_ok=True)
    with open(EVAL_DIR / "per_class.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh); w.writerow(["class", "precision", "recall", "f1", "test_images"])
        for i, c in enumerate(classes): w.writerow([c, f"{p[i]:.3f}", f"{r[i]:.3f}", f"{f[i]:.3f}", int(s[i])])
    with open(EVAL_DIR / "confusion_matrix.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh); w.writerow(["true \\ predicted", *classes])
        for i, c in enumerate(classes): w.writerow([c, *cm[i].tolist()])
    with open(EVAL_DIR / "predictions.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh); w.writerow(["file", "true", "predicted", "confidence", "needs_review"])
        for (path, _), t, pr, c in zip(ds["test"].samples, ty, pred, conf):
            w.writerow([path, classes[t], classes[pr], f"{c:.3f}", c < thr])
    (EVAL_DIR / "threshold.json").write_text(json.dumps({"review_below": thr, "chosen_on": "validation split",
        "target_precision": args.target_precision}, indent=2), encoding="utf-8")

    lines = [
        "# Model evaluation", "",
        f"Model: {ck['arch']} · trained to epoch {ck['epoch']} · best validation macro-F1 {ck['val_macro_f1']:.3f}",
        f"Test split: **{len(ty)} images**, never seen during training or model selection.", "",
        "| Metric | Value |", "|---|---:|",
        f"| Accuracy (all test images) | {acc:.3f} |",
        f"| Macro-F1 (classes weighted equally) | {mf1:.3f} |",
        f"| Review threshold (from validation) | {thr:.2f} |",
        f"| Test images sent to human review | {int((~keep).sum())} ({(~keep).mean():.0%}) |",
        f"| Accuracy of the results kept | {kept_acc:.3f} |", "",
        "## Per class", "", "| Class | Precision | Recall | F1 | Test images |", "|---|---:|---:|---:|---:|",
        *[f"| {name_of.get(c, c)} | {p[i]:.3f} | {r[i]:.3f} | {f[i]:.3f} | {int(s[i])} |" for i, c in enumerate(classes)], "",
        "## Confusion matrix (rows = true, columns = predicted)", "",
        "| | " + " | ".join(classes) + " |", "|---|" + "---:|" * len(classes),
        *[f"| {c} | " + " | ".join(str(v) for v in cm[i]) + " |" for i, c in enumerate(classes)], "",
        "## Read this before trusting the numbers",
        "- The test photos come from the same public datasets as the training photos (different photos, same style). "
        "Accuracy on the rover's own camera will be lower until rover photos are added to training.",
        "- Classes such as 'viral_mosaic_like' or 'fungal_unspecified' are symptom groups; the model cannot confirm a pathogen.",
    ]
    (EVAL_DIR / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[:12]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
