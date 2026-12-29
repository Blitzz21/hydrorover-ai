# Detection dataset (symptom boxes)

Built 2026-12-29 15:25 UTC by ml/scripts/build_detection.py.

Sources: Roboflow Universe `lettuce-disease-auek1` (CC BY 4.0, whole-leaf boxes, 7 classes) and `lettuce-diseases-qzf3a` (CC BY 4.0, small spot boxes, 3 classes, frames from 3 videos).

| Split | Images | Boxes |
|---|---:|---:|
| train | 613 | 3873 |
| valid | 83 | 438 |
| test | 143 | 822 |

| Class | Train boxes | Valid boxes | Test boxes |
|---|---:|---:|---:|
| healthy | 30 | 2 | 12 |
| bacterial_unspecified | 35 | 6 | 7 |
| downy_mildew | 1449 | 169 | 265 |
| powdery_mildew | 24 | 5 | 6 |
| septoria_leaf_spot | 27 | 3 | 4 |
| viral_mosaic_like | 917 | 93 | 190 |
| wilt_leaf_blight_unspecified | 17 | 7 | 4 |
| rhizoctonia_related | 1374 | 153 | 334 |

Video frames dropped at split boundaries (leakage gap): 240.
Roboflow augmented copies skipped (one image per original; training adds its own augmentation): 1955.

**Limits:** few independent originals; the spot-box source is 3 videos, so its test frames come from the same videos as training (later in time). Treat test scores as optimistic until checked on the rover's own photos.
