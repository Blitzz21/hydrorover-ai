import importlib.util
from pathlib import Path

import pytest

path = Path(__file__).resolve().parents[3] / "scripts" / "evaluate.py"
spec = importlib.util.spec_from_file_location("evaluation", path)
evaluation = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evaluation)


def rows():
    return [dict(source="farm", image_sha256=str(i), group_id=f"session-{i}", split="test", true_label=truth,
                 predicted_label=pred, outcome="uncertain" if pred is None else "healthy_looking", inference_time_ms=20)
            for i, (truth, pred) in enumerate([("healthy", "healthy"), ("symptoms", None)])]


def test_abstention_counts_against_recall():
    report = evaluation.evaluate(rows())["farm"]
    assert report["accuracy"] == 0.5 and report["macro_f1"] == 0.5
    assert report["per_class"]["symptoms"]["recall"] == 0


def test_rejects_group_leakage():
    data = rows()
    data.append({**data[0], "split": "train", "image_sha256": "different-image"})
    with pytest.raises(ValueError, match="leak"):
        evaluation.evaluate(data)
