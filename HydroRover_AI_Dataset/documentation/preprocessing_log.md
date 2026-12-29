# Preprocessing log

- Run 2026-12-29T08:49:00.958043+00:00 · seed 42
- Read 32135 source images/crops; 29495 opened and mapped.
- Deduplicated: 29495 -> 5350 unique (24145 duplicates; 225 with conflicting labels sent to review).
- Wrote 5350 processed JPEGs (RGB, EXIF orientation applied, shorter side <= 320 px, quality 95).

## Operations, in order
1. Read each source's own labels (folder names, or COCO boxes). Images whose boxes all share one label use that label for the whole image; images with several labels become one crop per box (15% padding).
2. Mapped source labels to HydroRover classes with ml/config/label_map.yaml. Unmatched labels go to unknown_needs_review and are never trained. Not-lettuce labels (weeds) are dropped.
3. Opened and fully decoded every file (Pillow verify + load). Unreadable files are listed as corrupted.
4. Applied EXIF orientation and converted to RGB.
5. Removed duplicates: same file bytes (SHA-256), same perceptual hash (pHash, Hamming distance <= 4), or the same original photo in a Roboflow export (augmented copies share the file-name part before '.rf.'). Look-alikes are not chained: a photo only counts as a copy if it is within that distance of the kept photo itself, so frames of one video are not collapsed into a single image. The largest copy is kept, preferring one from a source's val/test split, which Roboflow does not augment.
6. When copies of one photo had different labels, the photo was sent to unknown_needs_review instead of guessing.
7. Saved one JPEG per unique image (quality 95, shorter side reduced to 320 px, never enlarged) in processed/. Originals stay untouched in raw/.
8. Split 70 / 15 / 15 per class. Near-identical shots (pHash distance <= 7) are kept together in one split, so the test set never contains a near-copy of a training photo.
9. Only classes with at least 40 unique images and a real condition label go into images/ for training.
10. Normalisation (ImageNet mean/std) and the 224 px resize happen in train.py and on the rover, so processed/ stays a plain image set.
