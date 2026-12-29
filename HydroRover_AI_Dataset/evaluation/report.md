# Model evaluation

Model: efficientnet_b0 · trained to epoch 25 · best validation macro-F1 0.868
Test split: **736 images**, never seen during training or model selection.

| Metric | Value |
|---|---:|
| Accuracy (all test images) | 0.961 |
| Macro-F1 (classes weighted equally) | 0.901 |
| Review threshold (from validation) | 0.30 |
| Test images sent to human review | 1 (0%) |
| Accuracy of the results kept | 0.962 |

## Per class

| Class | Precision | Recall | F1 | Test images |
|---|---:|---:|---:|---:|
| Bacterial symptoms (pathogen not specified by source) | 0.967 | 0.921 | 0.943 | 126 |
| Downy mildew | 0.906 | 0.853 | 0.879 | 34 |
| Fungal symptoms (pathogen not specified by source) | 0.918 | 0.947 | 0.932 | 94 |
| Healthy lettuce | 0.993 | 0.998 | 0.995 | 404 |
| Powdery mildew | 0.714 | 0.833 | 0.769 | 18 |
| Rhizoctonia-related disease | 1.000 | 1.000 | 1.000 | 19 |
| Septoria leaf spot | 0.875 | 0.778 | 0.824 | 9 |
| Mosaic-like viral symptoms (virus not confirmed) | 0.909 | 0.909 | 0.909 | 22 |
| Wilt or leaf blight (cause not confirmed) | 0.818 | 0.900 | 0.857 | 10 |

## Confusion matrix (rows = true, columns = predicted)

| | bacterial_unspecified | downy_mildew | fungal_unspecified | healthy | powdery_mildew | rhizoctonia_related | septoria_leaf_spot | viral_mosaic_like | wilt_leaf_blight_unspecified |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| bacterial_unspecified | 116 | 0 | 3 | 1 | 2 | 0 | 1 | 2 | 1 |
| downy_mildew | 1 | 29 | 2 | 0 | 2 | 0 | 0 | 0 | 0 |
| fungal_unspecified | 2 | 1 | 89 | 0 | 1 | 0 | 0 | 0 | 1 |
| healthy | 0 | 0 | 1 | 403 | 0 | 0 | 0 | 0 | 0 |
| powdery_mildew | 0 | 2 | 0 | 1 | 15 | 0 | 0 | 0 | 0 |
| rhizoctonia_related | 0 | 0 | 0 | 0 | 0 | 19 | 0 | 0 | 0 |
| septoria_leaf_spot | 0 | 0 | 1 | 0 | 1 | 0 | 7 | 0 | 0 |
| viral_mosaic_like | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 20 | 0 |
| wilt_leaf_blight_unspecified | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 9 |

## Read this before trusting the numbers
- The test photos come from the same public datasets as the training photos (different photos, same style). Accuracy on the rover's own camera will be lower until rover photos are added to training.
- Classes such as 'viral_mosaic_like' or 'fungal_unspecified' are symptom groups; the model cannot confirm a pathogen.
