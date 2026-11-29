"""Evaluate reviewed, image-level labels. Detection mAP has a separate command.

JSONL fields: source, image_sha256, group_id, split, true_label, predicted_label,
outcome, inference_time_ms. Include all splits to audit leakage, then score test.
Use one grouping unit spanning related plants/capture sessions, not random images.
"""
import argparse
import json
import math
import statistics
from collections import Counter, defaultdict
from pathlib import Path


def evaluate(rows):
    groups, hashes = defaultdict(set), defaultdict(set)
    for row in rows:
        for key in ("source", "image_sha256", "group_id", "split", "true_label", "outcome"):
            if not row.get(key):
                raise ValueError(f"Missing {key}")
        if row["split"] not in {"train", "validation", "test"}:
            raise ValueError("Unknown evaluation split")
        groups[row["group_id"]].add(row["split"])
        hashes[row["image_sha256"]].add(row["split"])
    if any(len(v) > 1 for v in groups.values()) or any(len(v) > 1 for v in hashes.values()):
        raise ValueError("Related groups or identical images leak across splits")
    reports = {}
    for source in sorted({r["source"] for r in rows}):
        test = [r for r in rows if r["source"] == source and r["split"] == "test"]
        if not test:
            continue
        if len({r["image_sha256"] for r in test}) != len(test):
            raise ValueError("Repeated test image would inflate sample counts")
        labels = sorted({r["true_label"] for r in test})
        pairs, latencies, failures = [], [], 0
        for row in test:
            failed = row["outcome"] in {"capture_failure", "inference_failure"}
            failures += failed
            predicted = "__failure__" if failed else row.get("predicted_label") or "__uncertain__"
            pairs.append((row["true_label"], predicted))
            latency = row.get("inference_time_ms")
            if latency is not None:
                if not math.isfinite(latency) or latency < 0:
                    raise ValueError("Invalid latency")
                latencies.append(latency)
        matrix = Counter(pairs)
        per_class = {}
        for label in labels:
            tp = matrix[label, label]
            fp = sum(count for (truth, pred), count in matrix.items() if pred == label and truth != label)
            fn = sum(count for (truth, pred), count in matrix.items() if truth == label and pred != label)
            precision = tp/(tp+fp) if tp+fp else 0
            recall = tp/(tp+fn) if tp+fn else 0
            per_class[label] = {"precision": precision, "recall": recall,
                "f1": 2*precision*recall/(precision+recall) if precision+recall else 0,
                "support": tp+fn}
        columns = sorted(set(labels) | {pred for _, pred in pairs})
        reports[source] = {"count": len(test), "truth_labels": labels, "prediction_columns": columns,
            "confusion_matrix": [[matrix[truth, pred] for pred in columns] for truth in labels],
            "accuracy": sum(t == p for t, p in pairs)/len(test), "per_class": per_class,
            "macro_f1": statistics.mean(r["f1"] for r in per_class.values()),
            "failure_rate": failures/len(test), "latency_median_ms": statistics.median(latencies) if latencies else None,
            "note": "Uncertainty and operational failures count against end-to-end accuracy."}
    if not reports:
        raise ValueError("No test images supplied")
    return reports


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    report = evaluate([json.loads(line) for line in args.manifest.read_text().splitlines() if line.strip()])
    text = json.dumps(report, indent=2)
    if args.output:
        args.output.write_text(text, encoding="utf-8")
    print(text)
