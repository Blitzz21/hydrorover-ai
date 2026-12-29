# Symptom detector evaluation

Model: RF-DETR Nano (Apache-2.0), exported ONNX as run on the rover, input 384 px.
Scored 2026-12-29 18:49 UTC by ml/scripts/evaluate_detector.py on the detection test split: **143 photos, 822 boxes**, never used for training or for picking the best round.

| Metric | Value |
|---|---:|
| mAP 50:95 | 0.113 |
| mAP 50 | 0.338 |
| mAP 75 | 0.071 |
| Recall (100 boxes) | 0.276 |

mAP 50 counts a box as right when it overlaps the true box by at least half (IoU ≥ 0.5). mAP 50:95 averages stricter overlaps up to 0.95, so it is always lower.

## Per class

| Class | Test boxes | AP 50 | AP 50:95 |
|---|---:|---:|---:|
| healthy | 12 | 0.208 | 0.058 |
| bacterial_unspecified | 7 | 0.084 | 0.018 |
| downy_mildew | 265 | 0.126 | 0.030 |
| powdery_mildew | 6 | 0.207 | 0.079 |
| septoria_leaf_spot | 4 | 0.752 | 0.295 |
| viral_mosaic_like | 190 | 0.607 | 0.204 |
| wilt_leaf_blight_unspecified | 4 | 0.110 | 0.072 |
| rhizoctonia_related | 334 | 0.613 | 0.143 |

## Read this before trusting the numbers
- The detector only shows *where* the spots are. The classifier decides the plant's result.
- Classes with fewer than about 10 test boxes give unreliable scores: one box more or less changes them a lot.
- Downy mildew, mosaic-like viral and Rhizoctonia boxes come from 3 videos. Their test frames are later frames of the same videos, so those scores are optimistic.
- Expect lower scores on the rover's own photos until they are added to training.
