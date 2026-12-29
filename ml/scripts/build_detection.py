"""Builds the box dataset for the symptom detector (RF-DETR) from the two downloaded COCO datasets.

    python ml/scripts/build_detection.py

Output: HydroRover_AI_Dataset/detection/{train,valid,test}/ with images and _annotations.coco.json,
plus documentation/detection_dataset.md.

Leakage control (a test photo must never be a near-copy of a training photo):
- Roboflow augmented copies share the name before ".rf."; only one per original is kept, so no copy can sit in
  another split (RF-DETR makes its own augmented versions while training).
- Dataset "lettuce-disease-auek1": originals are grouped by perceptual hash (leader clustering), then whole groups
  are split 70/15/15.
- Dataset "lettuce-diseases-qzf3a" is frames from 3 videos. Each video is split by time: the last 15 % of frames are
  test, the 15 % before that validation, with a 20-frame gap dropped at each boundary.
"""
from __future__ import annotations

import json
import random
import re
import shutil
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import imagehash
from PIL import Image

ROOT = Path(__file__).resolve().parents[2] / "HydroRover_AI_Dataset"
RAW = ROOT / "raw"
OUT = ROOT / "detection"
DOC = ROOT / "documentation" / "detection_dataset.md"

CLASSES = ["healthy", "bacterial_unspecified", "downy_mildew", "powdery_mildew", "septoria_leaf_spot",
           "viral_mosaic_like", "wilt_leaf_blight_unspecified", "rhizoctonia_related"]
LABELS = {
    "healthy": "healthy", "Bacterial": "bacterial_unspecified",
    "Downy_mildew_on_lettuce": "downy_mildew", "Downy Mildew": "downy_mildew",
    "Powdery_mildew_on_lettuce": "powdery_mildew", "Septoria_Blight_on_lettuce": "septoria_leaf_spot",
    "Viral": "viral_mosaic_like", "Mosaic Virus": "viral_mosaic_like",
    "Wilt_and_leaf_blight_on_lettuce": "wilt_leaf_blight_unspecified", "Rhizoctonia Solani": "rhizoctonia_related",
}
SOURCES = {
    "lettuce-disease-auek1": RAW / "cv-tomato-disease__lettuce-disease-auek1" / "v1_coco",
    "lettuce-diseases-qzf3a": RAW / "hebu-come__lettuce-diseases-qzf3a" / "v2_coco",
}
HASH_DIST, SEED, GAP = 6, 42, 20


def load(source: str):
    """Yields (stem, image_path, width, height, [(class, [x, y, w, h])]) for every image of one source."""
    for ann in sorted(SOURCES[source].glob("*/_annotations.coco.json")):
        d = json.loads(ann.read_text(encoding="utf-8"))
        cats = {c["id"]: c["name"] for c in d["categories"]}
        boxes = defaultdict(list)
        for a in d["annotations"]:
            name = LABELS.get(cats[a["category_id"]])
            if name and a["bbox"][2] > 1 and a["bbox"][3] > 1:
                boxes[a["image_id"]].append((name, a["bbox"]))
        for im in d["images"]:
            if boxes[im["id"]]:
                yield im["file_name"].split(".rf.")[0], ann.parent / im["file_name"], im["width"], im["height"], boxes[im["id"]]


def split_by_hash(items: list) -> dict[str, str]:
    """Groups originals whose perceptual hashes are close to a group leader, then splits whole groups."""
    stems = sorted({i[0] for i in items})
    first = {}
    for i in items:
        first.setdefault(i[0], i[1])
    hashes = {s: imagehash.phash(Image.open(first[s]).convert("RGB")) for s in stems}
    leaders: list[str] = []
    group: dict[str, str] = {}
    for s in stems:
        for lead in leaders:
            if hashes[s] - hashes[lead] <= HASH_DIST:
                group[s] = lead
                break
        else:
            leaders.append(s); group[s] = s
    # Split groups per dominant class so every class appears in each split.
    cls = {}
    for i in items:
        cls.setdefault(group[i[0]], Counter()).update(b[0] for b in i[4])
    by_class = defaultdict(list)
    for g, c in cls.items():
        by_class[c.most_common(1)[0][0]].append(g)
    rng = random.Random(SEED)
    split_of_group = {}
    for groups in by_class.values():
        rng.shuffle(groups)
        n = len(groups); nt = max(1, round(n * 0.15)); nv = max(1, round(n * 0.15))
        for k, g in enumerate(groups):
            split_of_group[g] = "test" if k < nt else "valid" if k < nt + nv else "train"
    return {s: split_of_group[group[s]] for s in stems}


def split_by_time(items: list) -> dict[str, str | None]:
    """Video frames: last 15 % test, 15 % before that valid, a gap of GAP frames dropped at each boundary."""
    frames = defaultdict(list)
    for stem in {i[0] for i in items}:
        m = re.match(r"(.+?)[-_](\d+)_jpg$", stem)
        frames[m.group(1) if m else stem].append((int(m.group(2)) if m else 0, stem))
    out: dict[str, str | None] = {}
    for video, fs in frames.items():
        fs.sort()
        n = len(fs); t0 = n - round(n * 0.15); v0 = t0 - round(n * 0.15)
        for k, (_, stem) in enumerate(fs):
            if v0 - GAP <= k < v0 or t0 - GAP <= k < t0:
                out[stem] = None                      # dropped: too close to the next split
            else:
                out[stem] = "test" if k >= t0 else "valid" if k >= v0 else "train"
    return out


def main() -> None:
    if OUT.exists():
        shutil.rmtree(OUT)
    coco = {s: {"images": [], "annotations": [], "categories": [{"id": i, "name": c, "supercategory": c}
                                                                for i, c in enumerate(CLASSES)]}
            for s in ("train", "valid", "test")}
    stats = defaultdict(Counter)
    dropped = Counter()
    copies = Counter()
    next_img = next_ann = 1
    for source in SOURCES:
        items = list(load(source))
        split = split_by_hash(items) if source == "lettuce-disease-auek1" else split_by_time(items)
        seen = set()
        for stem, path, w, h, boxes in items:
            s = split[stem]
            if s is None:
                dropped[source] += 1
                continue
            if stem in seen:                          # Roboflow's pre-made augmented copy: RF-DETR augments itself
                copies[source] += 1
                continue
            seen.add(stem)
            name = f"{source}__{path.name}"
            (OUT / s).mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, OUT / s / name)
            coco[s]["images"].append({"id": next_img, "file_name": name, "width": w, "height": h})
            for c, b in boxes:
                coco[s]["annotations"].append({"id": next_ann, "image_id": next_img, "category_id": CLASSES.index(c),
                                               "bbox": b, "area": b[2] * b[3], "iscrowd": 0})
                stats[(s, c)]["boxes"] += 1
                next_ann += 1
            stats[(s, source)]["images"] += 1
            next_img += 1
    for s, d in coco.items():
        (OUT / s / "_annotations.coco.json").write_text(json.dumps(d), encoding="utf-8")

    lines = ["# Detection dataset (symptom boxes)", "",
             f"Built {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC by ml/scripts/build_detection.py.", "",
             "Sources: Roboflow Universe `lettuce-disease-auek1` (CC BY 4.0, whole-leaf boxes, 7 classes) and "
             "`lettuce-diseases-qzf3a` (CC BY 4.0, small spot boxes, 3 classes, frames from 3 videos).", "",
             "| Split | Images | Boxes |", "|---|---:|---:|"]
    for s in coco:
        lines.append(f"| {s} | {len(coco[s]['images'])} | {len(coco[s]['annotations'])} |")
    lines += ["", "| Class | Train boxes | Valid boxes | Test boxes |", "|---|---:|---:|---:|"]
    for c in CLASSES:
        lines.append(f"| {c} | " + " | ".join(str(stats[(s, c)]['boxes']) for s in coco) + " |")
    lines += ["", f"Video frames dropped at split boundaries (leakage gap): {sum(dropped.values())}.",
              f"Roboflow augmented copies skipped (one image per original; training adds its own augmentation): {sum(copies.values())}.", "",
              "**Limits:** few independent originals; the spot-box source is 3 videos, so its test frames come from "
              "the same videos as training (later in time). Treat test scores as optimistic until checked on the "
              "rover's own photos."]
    DOC.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
