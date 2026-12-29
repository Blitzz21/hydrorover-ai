"""Steps 2-4 — audit, clean, deduplicate, organize and split the downloaded images.

Reads only HydroRover_AI_Dataset/raw/ (left untouched) and writes:
  processed/<uid>.jpg              one cleaned copy per unique image (RGB JPEG, shorter side 320 px)
  <group>/<class>/<uid>.jpg        browse by category (healthy/, fungal/, bacterial/, ... unknown/)
  images/{train,val,test}/<class>/ the training split (trainable classes only)
  dataset_manifest.csv             one row per source image or crop, with its fate and why
  dataset.yaml                     class list and split folders for train.py
  annotations/<source>.json        labels as read from each source
  metadata/*.json                  counts used by the reports
  documentation/*.md               class distribution, sources & licenses, gaps, preprocessing log

Folders in the category views and the split are hard links to processed/ (no extra disk space).
Run again any time: generated folders are rebuilt; raw/ is never changed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import shutil
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import imagehash
from PIL import Image, ImageOps

from common import (ANNOTATIONS_DIR, DATASET_DIR, DOCS_DIR, IMAGES_DIR, IMAGE_EXTS, MANIFEST, METADATA_DIR,
                    PROCESSED_DIR, RAW_DIR, REPO_DIR, LabelMapper, load_yaml, roboflow_original_stem, sha256_file,
                    taxonomy, write_csv, write_json)

Image.MAX_IMAGE_PIXELS = 80_000_000
SHORT_SIDE = 320            # processed copies; train.py crops 224 px from these
DUP_HAMMING = 4             # pHash distance at or below which two images are the same photo
GROUP_HAMMING = 10          # looser: near-identical shots are kept in the same split
MIN_CROP = 48               # bounding-box crops smaller than this (px) are skipped
SPLITS = (("train", .70), ("val", .15), ("test", .15))
VIEW_WORDS = {"top": "top", "side": "side_angled", "angle": "side_angled", "under": "underside", "back": "underside",
              "macro": "macro", "close": "macro", "whole": "whole_plant", "plant": "whole_plant",
              "stem": "stem_crown", "crown": "stem_crown", "root": "root"}
SEVERITY_WORDS = {"early": "early", "mild": "early", "moderate": "moderate", "medium": "moderate", "severe": "severe", "late": "severe"}


# ───────────────────────── reading the sources ─────────────────────────

def source_info() -> dict[str, dict]:
    """Source folder -> catalog entry + what acquire.py recorded."""
    cat = {f"{s['workspace']}__{s['project']}": s for s in load_yaml("sources.yaml")["roboflow"]}
    log = {}
    p = METADATA_DIR / "acquisition_log.json"
    if p.exists():
        for e in json.loads(p.read_text(encoding="utf-8"))["sources"]:
            if e.get("folder"):
                log[e["folder"]] = e
    return {k: {**v, **log.get(k, {})} for k, v in cat.items()} | {k: v for k, v in log.items() if k not in cat}


def read_folder_export(root: Path):
    """Roboflow 'folder' export: <split>/<class>/<image>."""
    for f in sorted(root.rglob("*")):
        if f.suffix.lower() in IMAGE_EXTS and f.parent != root:
            rel = f.relative_to(root).parts
            split = rel[0] if len(rel) >= 3 else ""
            yield {"file": f, "label": f.parent.name, "source_split": split, "bbox": None}


def read_coco_export(root: Path):
    """Roboflow 'coco' export: <split>/_annotations.coco.json next to the images.
    An image whose boxes all share one label gets that label as a whole image;
    an image with several labels is used as one crop per box."""
    for ann_file in sorted(root.rglob("_annotations.coco.json")):
        data = json.loads(ann_file.read_text(encoding="utf-8"))
        cats = {c["id"]: c["name"] for c in data.get("categories", [])}
        by_image = defaultdict(list)
        for a in data.get("annotations", []):
            by_image[a["image_id"]].append(a)
        split = ann_file.parent.name
        for im in data.get("images", []):
            f = ann_file.parent / im["file_name"]
            anns = by_image.get(im["id"], [])
            labels = {cats.get(a["category_id"], "?") for a in anns}
            if not anns:
                yield {"file": f, "label": "unlabeled", "source_split": split, "bbox": None}
            elif len(labels) == 1:
                yield {"file": f, "label": labels.pop(), "source_split": split, "bbox": None, "boxes": len(anns)}
            else:
                for a in anns:
                    yield {"file": f, "label": cats.get(a["category_id"], "?"), "source_split": split, "bbox": [round(v) for v in a["bbox"]]}


def read_rover_folders(root: Path):
    """The dashboard's own dataset folder: healthy/<image> and defective[/<disease>]/<image>. raw/ is unsorted, so skipped."""
    for f in sorted((root / "healthy").rglob("*")):
        if f.suffix.lower() in IMAGE_EXTS:
            yield {"file": f, "label": "healthy", "source_split": "", "bbox": None}
    for f in sorted((root / "defective").rglob("*")):
        if f.suffix.lower() in IMAGE_EXTS:
            label = f.parent.name if f.parent != root / "defective" else "defective (type not given)"
            yield {"file": f, "label": label, "source_split": "", "bbox": None}


def words_to(table: dict, text: str) -> str:
    t = text.lower()
    for w, v in table.items():
        if w in t:
            return v
    return "unknown"


# ───────────────────────── hashing / clustering ─────────────────────────

class UnionFind:
    def __init__(self, n): self.p = list(range(n))
    def find(self, a):
        while self.p[a] != a:
            self.p[a] = self.p[self.p[a]]; a = self.p[a]
        return a
    def union(self, a, b):
        a, b = self.find(a), self.find(b)
        if a != b: self.p[max(a, b)] = min(a, b)


def near_pairs(hashes: list[int], max_dist: int):
    """Pairs of 64-bit hashes within max_dist bits. Multi-index hashing: with 8 chunks of 8 bits,
    two hashes that differ in at most 7 bits share at least one identical chunk (pigeonhole)."""
    assert max_dist <= 7
    buckets = defaultdict(list)
    for i, h in enumerate(hashes):
        for c in range(8):
            buckets[(c, (h >> (8 * c)) & 0xFF)].append(i)
    seen = set()
    for idxs in buckets.values():
        if len(idxs) < 2: continue
        for x in range(len(idxs)):
            for y in range(x + 1, len(idxs)):
                i, j = idxs[x], idxs[y]
                if (i, j) in seen: continue
                seen.add((i, j))
                if bin(hashes[i] ^ hashes[j]).count("1") <= max_dist:
                    yield i, j


def load_rgb(f: Path, bbox) -> Image.Image:
    """Opens an image (EXIF orientation applied, RGB) and, for a box label, crops the box with 15% padding."""
    with Image.open(f) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
    if bbox:
        x, y, w, h = bbox
        px, py = int(w * .15), int(h * .15)
        im = im.crop((max(0, x - px), max(0, y - py), min(im.width, x + w + px), min(im.height, y + h + py)))
    return im


def link(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(src, dst)
    except OSError:
        shutil.copy2(src, dst)


# ───────────────────────── main ─────────────────────────

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    mapper = LabelMapper()
    group_of, name_of = taxonomy()
    sources = source_info()
    RAW_DIR.mkdir(parents=True, exist_ok=True)

    # generated folders are rebuilt from raw/ every run
    for d in [PROCESSED_DIR, IMAGES_DIR, *[DATASET_DIR / g for g in set(group_of.values())]]:
        shutil.rmtree(d, ignore_errors=True)
    PROCESSED_DIR.mkdir(parents=True)

    log = [f"Run {datetime.now(timezone.utc).isoformat()} · seed {args.seed}"]
    rows: list[dict] = []
    items: list[dict] = []          # usable images/crops (kept or duplicate)
    annotations = defaultdict(list)

    # 1. read every source, verify, map labels, hash
    exports = []
    for src_dir in sorted(p for p in RAW_DIR.iterdir() if p.is_dir()):
        for export in sorted(p for p in src_dir.iterdir() if p.is_dir()):
            exports.append((src_dir, export, read_coco_export if export.name.endswith("_coco") else read_folder_export))
    # The rover's own photos, sorted on the dashboard's Datasets page: datasets/healthy/ and datasets/defective/<disease>/
    rover = REPO_DIR / "datasets"
    if os.environ.get("HYDROROVER_SKIP_ROVER_PHOTOS") != "1" and rover.exists():
        sources["rover_photos"] = {"name": "HydroRover rover photos (sorted on the dashboard)", "url": "datasets/", "status": "local",
                                   "license": "Your own photos", "files_on_disk": 0}
        exports.append((rover, rover, read_rover_folders))
    for src_dir, export, reader in exports:
        key = "rover_photos" if reader is read_rover_folders else src_dir.name
        info = sources.get(key, {"name": key, "url": ""})
        if True:
            for it in reader(export):
                f = it["file"]
                row = {"source": info.get("name", src_dir.name), "source_url": info.get("url", ""),
                       "source_file": str(f.relative_to(RAW_DIR if reader is not read_rover_folders else REPO_DIR)).replace("\\", "/"), "source_label": it["label"],
                       "source_split": it["source_split"], "derived_from": "bbox_crop" if it["bbox"] else "image",
                       "bbox": json.dumps(it["bbox"]) if it["bbox"] else ""}
                annotations[key].append({k: row[k] for k in ("source_file", "source_label", "source_split", "bbox")})
                cls, note = mapper.map(it["label"])
                row.update(label_note=note)
                if cls == "DROP":
                    rows.append({**row, "status": "dropped", "class": "", "reason": note or "Not a lettuce condition"}); continue
                try:
                    with Image.open(f) as im:
                        im.verify()
                    im = load_rgb(f, it["bbox"])
                    if it["bbox"] and min(im.size) < MIN_CROP:
                        rows.append({**row, "status": "skipped", "class": cls, "reason": f"Crop smaller than {MIN_CROP} px"}); continue
                    ph = int(str(imagehash.phash(im)), 16)
                    size = im.size
                    im.close()
                except Exception as e:
                    rows.append({**row, "status": "corrupted", "class": cls, "reason": f"Cannot open: {e}"}); continue
                ctx = f"{f.name} {f.parent.name}"
                row.update({"class": cls, "group": group_of[cls], "class_name": name_of[cls], "width": size[0], "height": size[1],
                            "sha256": sha256_file(f) if not it["bbox"] else "", "phash": f"{ph:016x}",
                            "viewpoint": words_to(VIEW_WORDS, ctx), "severity": words_to(SEVERITY_WORDS, ctx)})
                items.append({"row": row, "phash": ph, "file": f, "src": key,
                              "stem": roboflow_original_stem(f.name), "bbox": it["bbox"]})
        print(f"read {key}")
    log.append(f"Read {len(rows) + len(items)} source images/crops; {len(items)} opened and mapped.")

    # 2. duplicates: identical file, same perceptual hash, or the same original photo (Roboflow stem)
    uf = UnionFind(len(items))
    by_sha, by_stem = defaultdict(list), defaultdict(list)
    for i, it in enumerate(items):
        if it["row"]["sha256"]: by_sha[it["row"]["sha256"]].append(i)
        # only Roboflow's own augmented copies share a stem; other same-named files may be different photos
        if not it["bbox"] and ".rf." in it["file"].name and len(it["stem"]) >= 6: by_stem[(it["src"], it["stem"])].append(i)
    for group in [*by_sha.values(), *by_stem.values()]:
        for j in group[1:]: uf.union(group[0], j)
    exact = defaultdict(list)
    for i in range(len(items)): exact[uf.find(i)].append(i)

    # Look-alikes: NOT chained (A~B and B~C must not merge A and C, or whole video sequences collapse into one photo).
    # Each kept photo absorbs only the copies within DUP_HAMMING of itself.
    def pref(i):
        r = items[i]["row"]
        return (r["source_split"] in ("valid", "test"), r["width"] * r["height"])
    reps = sorted(exact, key=lambda root: max(pref(i) for i in exact[root]), reverse=True)
    rep_hash = [items[max(exact[root], key=pref)]["phash"] for root in reps]
    rep_box = [bool(items[exact[root][0]]["bbox"]) for root in reps]
    neighbours = defaultdict(list)
    for a, b in near_pairs(rep_hash, DUP_HAMMING):
        if rep_box[a] == rep_box[b]:
            neighbours[a].append(b); neighbours[b].append(a)
    leader_of = {}
    for a in range(len(reps)):                         # best copies first, so they become the leaders
        if a in leader_of: continue
        leader_of[a] = a
        for b in neighbours[a]:
            leader_of.setdefault(b, a)
    clusters = defaultdict(list)
    for a, root in enumerate(reps):
        clusters[leader_of[a]].extend(exact[root])

    uniques: list[dict] = []
    conflicts = 0
    for members in clusters.values():
        classes = {items[i]["row"]["class"] for i in members}
        # keep the largest copy; prefer one from val/test (Roboflow augments only the train split)
        keep = max(members, key=pref)
        k = items[keep]
        if len(classes) > 1:
            conflicts += 1
            k["row"]["label_note"] = f"Copies of this photo carry different labels: {', '.join(sorted(classes))}. Sent to review."
            k["row"]["class"] = "unknown_needs_review"; k["row"]["group"] = "unknown"; k["row"]["class_name"] = name_of["unknown_needs_review"]
        k["row"]["duplicates"] = len(members) - 1
        k["row"]["status"] = "kept"
        uniques.append(k)
        for i in members:
            if i != keep:
                rows.append({**items[i]["row"], "status": "duplicate", "reason": f"Same photo as {k['row']['source_file']}"})
    log.append(f"Deduplicated: {len(items)} -> {len(uniques)} unique ({len(items) - len(uniques)} duplicates; {conflicts} with conflicting labels sent to review).")

    # 3. which classes can be trained
    counts = Counter(u["row"]["class"] for u in uniques)
    trainable = sorted(c for c, n in counts.items() if c not in mapper.not_trainable and n >= mapper.min_images)

    # 4. split by groups of near-identical shots, stratified per class
    rnd = random.Random(args.seed)
    uf2 = UnionFind(len(uniques))
    for i, j in near_pairs([u["phash"] for u in uniques], min(GROUP_HAMMING, 7)):
        uf2.union(i, j)
    by_class_groups = defaultdict(lambda: defaultdict(list))
    for i, u in enumerate(uniques):
        by_class_groups[u["row"]["class"]][uf2.find(i)].append(i)
    for cls, groups in by_class_groups.items():
        gl = list(groups.values()); rnd.shuffle(gl)
        total, acc = sum(len(g) for g in gl), 0
        for g in gl:
            frac = acc / max(1, total)
            split = "train" if frac < SPLITS[0][1] else "val" if frac < SPLITS[0][1] + SPLITS[1][1] else "test"
            for i in g: uniques[i]["row"]["split"] = split if cls in trainable else ""
            acc += len(g)

    # 5. write processed copies, category views, split folders
    for u in uniques:
        r = u["row"]
        uid = (r["sha256"] or hashlib.sha256((r["source_file"] + r["bbox"]).encode()).hexdigest())[:16]
        r["uid"] = uid
        im = load_rgb(u["file"], u["bbox"])
        s = SHORT_SIDE / min(im.size)
        if s < 1: im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
        out = PROCESSED_DIR / f"{uid}.jpg"
        im.save(out, "JPEG", quality=95)
        r["processed_file"] = f"processed/{uid}.jpg"
        r["trainable"] = "yes" if r["class"] in trainable else "no"
        link(out, DATASET_DIR / r["group"] / r["class"] / out.name)
        if r["split"]:
            link(out, IMAGES_DIR / r["split"] / r["class"] / out.name)
        rows.append(r)
    log.append(f"Wrote {len(uniques)} processed JPEGs (RGB, EXIF orientation applied, shorter side <= {SHORT_SIDE} px, quality 95).")

    # 6. manifest, annotations, dataset.yaml, metadata
    fields = ["uid", "status", "class", "class_name", "group", "trainable", "split", "source", "source_url", "source_file",
              "source_label", "source_split", "derived_from", "bbox", "width", "height", "viewpoint", "severity",
              "sha256", "phash", "duplicates", "processed_file", "label_note", "reason"]
    write_csv(MANIFEST, sorted(rows, key=lambda r: (r["status"] != "kept", r.get("class", ""), r["source_file"])), fields)
    for name, anns in annotations.items():
        write_json(ANNOTATIONS_DIR / f"{name}.json", anns)
    split_counts = {c: Counter(u["row"]["split"] for u in uniques if u["row"]["class"] == c) for c in trainable}
    (DATASET_DIR / "dataset.yaml").write_text(
        "# Image classification dataset for train.py (folder per class). Generated by build_dataset.py.\n"
        f"path: {DATASET_DIR.as_posix()}\ntrain: images/train\nval: images/val\ntest: images/test\n"
        f"nc: {len(trainable)}\nnames:\n" + "".join(f"  {i}: {c}\n" for i, c in enumerate(trainable)), encoding="utf-8")
    status = Counter(r["status"] for r in rows)
    meta = {"generated": datetime.now(timezone.utc).isoformat(), "status_counts": status, "unique_images": len(uniques),
            "class_counts": counts, "trainable": trainable, "split_counts": split_counts,
            "viewpoints": Counter(u["row"]["viewpoint"] for u in uniques), "severities": Counter(u["row"]["severity"] for u in uniques),
            "dropped_labels": Counter(r["source_label"] for r in rows if r["status"] == "dropped"),
            "review_labels": Counter(r["source_label"] for r in rows if r.get("class") == "unknown_needs_review"),
            "label_mapping": sorted({(r["source_label"], r.get("class", "DROP")) for r in rows})}
    write_json(METADATA_DIR / "dataset_summary.json", meta)

    write_reports(meta, rows, sources, group_of, name_of, mapper, log)
    print("\n".join(log))
    print(f"\nUnique images: {len(uniques)} · trainable classes: {len(trainable)} -> {', '.join(trainable) or 'none'}")
    return 0


def write_reports(meta, rows, sources, group_of, name_of, mapper, log):
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    counts, trainable, splits = meta["class_counts"], meta["trainable"], meta["split_counts"]
    st = meta["status_counts"]

    # class distribution
    lines = ["# Class distribution", "", f"Generated {meta['generated']}. Counts are **unique** images after deduplication.", "",
             f"- Source images and crops read: **{sum(st.values())}**",
             f"- Unique images kept: **{meta['unique_images']}**",
             f"- Duplicates removed: {st.get('duplicate', 0)} · corrupted: {st.get('corrupted', 0)} · dropped (not lettuce): {st.get('dropped', 0)} · skipped tiny crops: {st.get('skipped', 0)}", "",
             "| Group | Class | Unique images | Train | Val | Test | Status |", "|---|---|---:|---:|---:|---:|---|"]
    csv_rows = []
    for cls, grp in group_of.items():
        n = counts.get(cls, 0)
        sp = splits.get(cls, {})
        status = ("trained" if cls in trainable else "not trainable (label names no condition)" if cls in mapper.not_trainable
                  else f"insufficient data (< {mapper.min_images})" if n else "NO DATA")
        lines.append(f"| {grp} | {name_of[cls]} | {n} | {sp.get('train', '')} | {sp.get('val', '')} | {sp.get('test', '')} | {status} |")
        csv_rows.append({"group": grp, "class": cls, "name": name_of[cls], "unique_images": n, "train": sp.get("train", 0),
                         "val": sp.get("val", 0), "test": sp.get("test", 0), "status": status})
    (DOCS_DIR / "class_distribution.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    write_csv(DOCS_DIR / "class_distribution.csv", csv_rows, list(csv_rows[0].keys()))

    # missing categories and viewpoints
    missing = [f"- {g}: {name_of[c]}" for c, g in group_of.items() if counts.get(c, 0) == 0]
    thin = [f"- {g}: {name_of[c]} ({counts[c]})" for c, g in group_of.items() if 0 < counts.get(c, 0) < mapper.min_images and c not in mapper.not_trainable]
    vp, sv = meta["viewpoints"], meta["severities"]
    (DOCS_DIR / "gaps_missing_categories_and_viewpoints.md").write_text("\n".join([
        "# Gaps: missing categories, viewpoints and severity stages", "",
        "## Categories with no images", *(missing or ["- none"]), "",
        f"## Categories with too few images to train (< {mapper.min_images})", *(thin or ["- none"]), "",
        "## Viewpoints", "The sources do not label camera angle. A viewpoint is only counted when a file or folder name says it.", "",
        "| Viewpoint | Images |", "|---|---:|", *[f"| {k} | {v} |" for k, v in sorted(vp.items())], "",
        "## Severity stages", "No source labels severity. Counted only when a name says early / moderate / severe.", "",
        "| Severity | Images |", "|---|---:|", *[f"| {k} | {v} |" for k, v in sorted(sv.items())], "",
        "## What to collect next", "",
        "Use the rover's own camera (Pi Camera Module V2, mast height, 45° tilt, greenhouse lighting) so training images look like what the rover sees.",
        "For every class above with no or too few images, and for each class that is trained, capture:",
        "- top view of the head, side/angled view, and the underside of an affected leaf (downy mildew, aphids and whiteflies show there);",
        "- a macro close-up of the lesion, and the whole plant;",
        "- stem/crown and roots for rot and root diseases (hydroponics makes roots visible);",
        "- early, moderate and severe stages, and healthy plants of the same variety under the same light.",
        "Label a photo with a specific disease only when it is confirmed (extension service, lab test or expert); otherwise use the broad class.",
    ]) + "\n", encoding="utf-8")

    # sources and licenses
    s_lines = ["# Dataset sources and licenses", "", "Every image keeps its source in dataset_manifest.csv (source, source_url, source_file).",
               "Check each license before publishing the dataset or a model trained on it. Most Roboflow Universe datasets are CC BY 4.0, which requires attribution.", "",
               "| Dataset | URL | Listed | Downloaded files | Status | License | Notes |", "|---|---|---:|---:|---|---|---|"]
    for key, s in sources.items():
        s_lines.append(f"| {s.get('name', key)} | {s.get('url', '')} | {s.get('listed_images', '')} | {s.get('files_on_disk', 0)} | "
                       f"{s.get('status', 'not downloaded')} | {s.get('license', 'unknown')} | {s.get('error', s.get('reason', ''))} |")
    for s in load_yaml("sources.yaml").get("excluded", []):
        s_lines.append(f"| {s['name']} | {s['url']} | {s['listed_images']} | 0 | excluded | — | {' '.join(s['reason'].split())} |")
    s_lines += ["", "## How source labels were mapped", "", "| Source label | HydroRover class |", "|---|---|",
                *[f"| {a} | {b} |" for a, b in meta["label_mapping"]]]
    (DOCS_DIR / "sources_and_licenses.md").write_text("\n".join(s_lines) + "\n", encoding="utf-8")

    # preprocessing log
    (DOCS_DIR / "preprocessing_log.md").write_text("\n".join([
        "# Preprocessing log", "", *[f"- {l}" for l in log], "",
        "## Operations, in order",
        "1. Read each source's own labels (folder names, or COCO boxes). Images whose boxes all share one label use that label for the whole image; images with several labels become one crop per box (15% padding).",
        f"2. Mapped source labels to HydroRover classes with ml/config/label_map.yaml. Unmatched labels go to unknown_needs_review and are never trained. Not-lettuce labels (weeds) are dropped.",
        "3. Opened and fully decoded every file (Pillow verify + load). Unreadable files are listed as corrupted.",
        "4. Applied EXIF orientation and converted to RGB.",
        f"5. Removed duplicates: same file bytes (SHA-256), same perceptual hash (pHash, Hamming distance <= {DUP_HAMMING}), or the same original photo in a Roboflow export (augmented copies share the file-name part before '.rf.'). Look-alikes are not chained: a photo only counts as a copy if it is within that distance of the kept photo itself, so frames of one video are not collapsed into a single image. The largest copy is kept, preferring one from a source's val/test split, which Roboflow does not augment.",
        "6. When copies of one photo had different labels, the photo was sent to unknown_needs_review instead of guessing.",
        f"7. Saved one JPEG per unique image (quality 95, shorter side reduced to {SHORT_SIDE} px, never enlarged) in processed/. Originals stay untouched in raw/.",
        f"8. Split 70 / 15 / 15 per class. Near-identical shots (pHash distance <= 7) are kept together in one split, so the test set never contains a near-copy of a training photo.",
        f"9. Only classes with at least {mapper.min_images} unique images and a real condition label go into images/ for training.",
        "10. Normalisation (ImageNet mean/std) and the 224 px resize happen in train.py and on the rover, so processed/ stays a plain image set.",
    ]) + "\n", encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
