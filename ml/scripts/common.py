"""Shared paths and helpers for the HydroRover AI dataset pipeline."""
from __future__ import annotations

import csv
import hashlib
import json
import os
import re
from pathlib import Path

import yaml

ML_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = ML_DIR.parent
CONFIG_DIR = ML_DIR / "config"
# HYDROROVER_DATASET_DIR lets the pipeline be tested on a scratch folder without touching the real dataset.
DATASET_DIR = Path(os.environ.get("HYDROROVER_DATASET_DIR") or REPO_DIR / "HydroRover_AI_Dataset")

RAW_DIR = DATASET_DIR / "raw"                # untouched downloads, one folder per source
PROCESSED_DIR = DATASET_DIR / "processed"    # cleaned, resized JPEG copies (one per unique image)
IMAGES_DIR = DATASET_DIR / "images"          # train / val / test, one sub-folder per class
METADATA_DIR = DATASET_DIR / "metadata"
ANNOTATIONS_DIR = DATASET_DIR / "annotations"
DOCS_DIR = DATASET_DIR / "documentation"
EVAL_DIR = DATASET_DIR / "evaluation"
TRAINING_DIR = DATASET_DIR / "training"
MANIFEST = DATASET_DIR / "dataset_manifest.csv"

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}


def load_yaml(name: str) -> dict:
    with open(CONFIG_DIR / name, encoding="utf-8") as f:
        return yaml.safe_load(f)


def taxonomy() -> tuple[dict[str, str], dict[str, str]]:
    """Returns (class -> group, class -> display name)."""
    t = load_yaml("taxonomy.yaml")
    group_of, name_of = {}, {}
    for group, classes in t["groups"].items():
        for slug, display in classes.items():
            group_of[slug] = group
            name_of[slug] = display
    return group_of, name_of


def normalize_label(label: str) -> str:
    return re.sub(r"[^a-z]+", " ", label.lower()).strip()


class LabelMapper:
    """Maps a source dataset's label to a HydroRover class using config/label_map.yaml."""

    def __init__(self) -> None:
        cfg = load_yaml("label_map.yaml")
        self.rules = cfg["rules"]
        self.not_trainable = set(cfg.get("not_trainable", []))
        self.min_images = int(cfg.get("min_images_per_class", 40))
        self.group_of, self.name_of = taxonomy()
        for r in self.rules:
            if r["class"] != "DROP" and r["class"] not in self.group_of:
                raise ValueError(f"label_map.yaml maps to unknown class {r['class']!r}")

    def map(self, source_label: str) -> tuple[str, str]:
        """Returns (class or 'DROP', note). Unmatched labels go to unknown_needs_review."""
        norm = normalize_label(source_label)
        words = norm.split()
        for r in self.rules:
            if "exact" in r:                           # whole label must equal this, e.g. one-letter labels "H" / "D"
                if norm == r["exact"]:
                    return r["class"], r.get("note", "")
            elif all(any(w.startswith(term) for w in words) for term in r["match"]):
                return r["class"], r.get("note", "")
        return "unknown_needs_review", f"No rule matches source label {source_label!r}"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def write_csv(path: Path, rows: list[dict], fields: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def roboflow_original_stem(filename: str) -> str:
    """Roboflow exports name files like 'IMG_0412_jpg.rf.3f9c….jpg'; augmented copies of one photo
    share the part before '.rf.'. That part identifies the original photo, so all its copies are
    kept in the same train/val/test split."""
    stem = Path(filename).name
    return stem.split(".rf.")[0] if ".rf." in stem else Path(stem).stem
