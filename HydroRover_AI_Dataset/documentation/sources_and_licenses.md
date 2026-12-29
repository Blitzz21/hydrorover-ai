# Dataset sources and licenses

Every image keeps its source in dataset_manifest.csv (source, source_url, source_file).
Check each license before publishing the dataset or a model trained on it. Most Roboflow Universe datasets are CC BY 4.0, which requires attribution.

| Dataset | URL | Listed | Downloaded files | Status | License | Notes |
|---|---|---:|---:|---|---|---|
| Lettuce Disease Classification | https://universe.roboflow.com/lettuce-gjt5u/lettuce-disease-uuxm6 | 4334 | 11052 | downloaded | CC BY 4.0 |  |
| Lettuce Leaf Disease | https://universe.roboflow.com/test-data-zciea/lettuce-leaf-disease-my74f | 2387 | 2387 | downloaded | CC BY 4.0 |  |
| Lettuce Disease Detection | https://universe.roboflow.com/lettuce-disease-detection-exfrs/lettuce-disease-detection-m4ngm | 2329 | 5591 | downloaded | CC BY 4.0 |  |
| Lettuce Disease Object Detection | https://universe.roboflow.com/cv-tomato-disease/lettuce-disease-auek1 | 2132 | 1536 | downloaded | CC BY 4.0 |  |
| Lettuce Diseases Object Detection | https://universe.roboflow.com/hebu-come/lettuce-diseases-qzf3a | 749 | 1498 | downloaded | CC BY 4.0 |  |
| Lettuce Disease Classification (small) | https://universe.roboflow.com/lettuce-iyoop/lettuce-disease-cge82 | 523 | 1409 | downloaded | Public Domain |  |
| Lettuce Leaf Disease Identifier | https://universe.roboflow.com/uc-c4uq2/lettuce-leaf-disease-identifier-xjj02 | 220 | 320 | downloaded | Public Domain |  |
| Lettuce Classification | https://universe.roboflow.com/2g-care-spice/lettuce-classification | 1536 | 3994 | downloaded | CC BY 4.0 |  |
| Alternate Lettuce Disease Dataset | https://universe.roboflow.com/leaf-5npig/lettuce-disease-uuxm6-2pz3s | 4334 | 4334 | downloaded | CC BY 4.0 |  |
| Lettuce Disease Image Model | https://universe.roboflow.com/lettuce-dataset-htv4e/lettuce-disease-imagemodel | 86 | 0 | failed | unknown | Not found (404): the project may be private, renamed or deleted. |
| HydroRover rover photos (sorted on the dashboard) | datasets/ |  | 0 | local | Your own photos |  |
| PlantVillage Dataset | https://github.com/spMohanty/PlantVillage-Dataset | 54306 | 0 | excluded | — | No lettuce class. Its 38 classes cover apple, blueberry, cherry, corn, grape, orange, peach, bell pepper, potato, raspberry, soybean, squash, strawberry and tomato. Training on it would teach the model other crops' diseases. ImageNet-pretrained weights already give the model general plant/leaf features, so it adds nothing for lettuce. |

## How source labels were mapped

| Source label | HydroRover class |
|---|---|
| Bacterial | bacterial_unspecified |
| Bacterial | unknown_needs_review |
| D | disease_unspecified |
| D | unknown_needs_review |
| Downy Mildew | downy_mildew |
| Downy_mildew | downy_mildew |
| Downy_mildew | unknown_needs_review |
| Downy_mildew_on_lettuce | downy_mildew |
| Downy_mildew_on_lettuce | unknown_needs_review |
| H | healthy |
| H | unknown_needs_review |
| Healthy | healthy |
| Mosaic Virus | viral_mosaic_like |
| Powdery_mildew | powdery_mildew |
| Powdery_mildew_on_lettuce | powdery_mildew |
| Powdery_mildew_on_lettuce | unknown_needs_review |
| Rhizoctonia Solani | rhizoctonia_related |
| Septoria_Blight_on_lettuce | septoria_leaf_spot |
| Septoria_Blight_on_lettuce | unknown_needs_review |
| Septoria_blight | septoria_leaf_spot |
| Septoria_blight | unknown_needs_review |
| Shepherd_purse_weeds |  |
| Viral | unknown_needs_review |
| Viral | viral_mosaic_like |
| Wilt_and_leaf_blight | wilt_leaf_blight_unspecified |
| Wilt_and_leaf_blight_on_lettuce | unknown_needs_review |
| Wilt_and_leaf_blight_on_lettuce | wilt_leaf_blight_unspecified |
| fungal | fungal_unspecified |
| fungal | unknown_needs_review |
| healthy | healthy |
| healthy | unknown_needs_review |
