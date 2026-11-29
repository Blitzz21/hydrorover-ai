# Pretrained model research — 2026-11-16

## Decision

**Prioritize candidate A for access verification and independent evaluation; do not declare it the validated production model.** A compact detector fits the multi-leaf camera views and can preserve boxes for reviewer inspection. The application uses interchangeable adapters so this choice does not control navigation or storage.

An additional public checkpoint was downloaded, hash-verified, loaded and executed on the user's actual tray photograph. That proves a working local inference path. It does **not** satisfy the complete model requirement: the checkpoint has five symptom categories, no healthy class, weak provenance and conflicting license notices. No model has yet passed independent HydroRover validation.

The simplest deployment is one Pi inference process, two stationary camera captures per station, local records and one ESP32 steering controller. Real-time video analysis, a vision-language model and training a new network are unnecessary for the first prototype.

## Candidate evidence

| Candidate / owner | Exact public ID | Task / architecture | Published mAP@50 | Artifact/access verification | Disposition |
| --- | --- | --- | --- | --- | --- |
| A / AIALGVF | `lettuce-disease-auek1-0zszw/1` | Detection; listing tags YOLO11n | 95.3% | Trained-model listing and API example verified; unauthenticated request returned 401; no candidate-specific weights obtained | Preferred next experiment |
| B / chin-yong-chern | `lettuce-disease-auek1-vlus2/1` | Detection; RF-DETR Small | 92.9% | Same access checks; 401 without key | Multiclass comparison if access works |
| C / chin-yong-chern | `lettuce-diseases-tho0b-6ovaz/1` | Detection; RF-DETR Small | 91.3% | Same access checks; 401 without key | Binary-label alternative |
| D / zakyazda | `lettuce_leaf_disease`, revision `8df0fb2f9b43b630625070a1d28acd10b44af1c0` | Detection; checkpoint identifies YOLOv8m | Stored checkpoint metric 93.881%; unverified | Public `best.pt`, 155,684,765 bytes; downloaded and executed successfully | Research adapter demonstration only |

Primary listings: [A](https://universe.roboflow.com/aialgvf/lettuce-disease-auek1-0zszw), [B](https://universe.roboflow.com/chin-yong-chern/lettuce-disease-auek1-vlus2), [C](https://universe.roboflow.com/chin-yong-chern/lettuce-diseases-tho0b-6ovaz). D: [repository](https://huggingface.co/zakyazda/lettuce_leaf_disease), [revision metadata](https://huggingface.co/api/models/zakyazda/lettuce_leaf_disease/revision/8df0fb2f9b43b630625070a1d28acd10b44af1c0), [file metadata](https://huggingface.co/api/models/zakyazda/lettuce_leaf_disease/tree/8df0fb2f9b43b630625070a1d28acd10b44af1c0). Raw execution evidence is in `evidence/local-model-smoke.json`.

The unauthenticated probes submitted **no image**. A 401 establishes that these requests require authentication; it does not establish that an authenticated account can use or export these particular models. No Roboflow account, trial, billing change or purchase was created.

### Classes and their interpretation

A and B list `healthy`, `Bacterial`, `Downy_mildew_on_lettuce`, `Powdery_mildew_on_lettuce`, `Septoria_Blight_on_lettuce`, `Viral`, and `Wilt_and_leaf_blight_on_lettuce`. C lists `normal` and `Lettuce-Diseased`. Their public pages do not explain annotation criteria, laboratory confirmation or label-review procedures.

D contains exactly `Bacterial`, `Downy_mildew_on_lettuce`, `Lettuce Mosaic Virus`, `Powdery_mildew_on_lettuce`, and `Septoria_Blight_on_lettuce`. Its absent healthy category is a material limitation. No detections cannot be mapped to healthy. These disease-named outputs are model-assigned visual categories, not confirmed causes.

The application distinguishes healthy-looking detections, symptom predictions, uncertain observations, capture failures and inference failures. `plant_id` stays null. Detection of healthy-looking tissue does not certify every plant in a frame as healthy. The provisional 0.65 reporting threshold is a development policy, not calibrated diagnostic probability or a validated operating point.

### Data and reported evaluations

A/B list 2,132 images each; C lists 2,529. Collection conditions, reviewer expertise, plant/session independence, split composition, duplicate controls and target-site performance remain unverified. The matching A/B counts and similar identifiers warrant a duplicate/provenance audit before treating them as independent datasets.

D's card contains only a license tag. Its embedded training arguments identify a local `/content/dataset/data.yaml`, a YOLOv8m base, 480-pixel training input and 100 epochs. Embedded precision is 0.95344, recall 0.89786, mAP50 0.93881 and mAP50–95 0.82634. These are stored publisher training artifacts with unknown test conditions; none was reproduced. Do not put them into the thesis as HydroRover results.

### Deployment and missing information

| Requirement | A | B/C | D |
| --- | --- | --- | --- |
| Local pretrained weights actually obtained | No | No | Yes, pinned revision and SHA-256 |
| Hosted endpoint demonstrated with image | No, missing key | No, missing key | Not required; local inference demonstrated |
| Offline inference demonstrated | No | No | Inference uses a local checkpoint; no hosted prediction service is called. A network-isolation trial has not been run |
| Python requirements | Hosted adapter targets Python 3.11–3.13 with optional `inference-sdk==1.8.5`; authenticated execution pending | Same hosted adapter; local RF-DETR package/export requirements not verified for these checkpoints | Tested Python 3.12.14, Ultralytics 8.4.215, torch 2.15.0 on Windows CPU |
| Image size/preprocessing | Candidate-specific export configuration not obtained; hosted service owns preprocessing | Candidate-specific configuration not obtained | RGB input; adapter requests 480; Ultralytics owns resize/letterbox/normalization and coordinate rescaling |
| Model artifact size | Not obtained | Not obtained | 155.7 MB raw checkpoint; 25,859,215 model parameters |
| Runtime RAM | Not measured | Not measured | Not measured; artifact bytes are not runtime memory |
| CPU support | Supported by underlying deployment family; candidate untested locally | Candidate local execution untested | Executed on Windows CPU |
| Pi 5 latency / memory | Not measured | Not measured | Not measured |
| Licensing | Listing shows CC BY 4.0; dataset citation does not settle all code/weight rights | Same distinction | Card says MIT; embedded checkpoint says AGPL-3.0; unresolved |

[Roboflow's current export documentation](https://docs.roboflow.com/deploy/download-roboflow-model-weights) describes SDK downloads and local caching, with model/access/license restrictions. This establishes a supported route, not successful export of A/B/C. Do not assume a paid plan is required or that public access alone grants the desired export. Test using an authorized account before deciding. Hosted inference remains cloud-dependent even when the Pi can reach the endpoint.

[Ultralytics' YOLO11 documentation](https://docs.ultralytics.com/models/yolo11/) gives the generic nano architecture as approximately 2.6M parameters. That supports A as a promising lightweight candidate, not an exact measurement of A's custom artifact. [Its Pi guide](https://docs.ultralytics.com/guides/raspberry-pi/) discusses ARM deployment and NCNN. Benchmark any conversion against the same original images and preserve labels/coordinates before accepting it. Generic COCO speed/accuracy tables are not lettuce-model measurements.

Binary C reduces the labeling task, not necessarily the computation: it still uses RF-DETR Small. Do not assume fewer output categories make it a smaller or faster backbone.

## Working local experiment

Download command and adapter are implemented in `app.cli` and `app.ai`. The manifest pins both revision and SHA-256 (`a4e6d9d16ca8af1c879370d1771d13970761cbf82479f6a2124c77b671e5133c`). The research checkpoint remains local and ignored by source control.

The initial 640-pixel smoke run produced a powdery-mildew-named box at about 0.596 confidence on distant background plants. At the checkpoint's 480-pixel training size, the application produced low-confidence boxes and returned **uncertain**. This sensitivity reinforces the need for close, repeatable camera framing. There is no ground-truth label for this annotated tray photograph, so neither prediction is scored as correct or incorrect.

The five-run Windows benchmark recorded a warm median around 149 ms at 480 pixels, including adapter preprocessing/postprocessing but excluding capture/storage/model loading. It is a tiny repeated-image execution sample, not an accuracy evaluation or Pi latency estimate. See `evidence/pipeline-benchmark.json` for every measured run and `benchmark-results.md` for limits.

## Alternatives investigated

- [K4is3rrrr/lettuce-disease-detection](https://huggingface.co/K4is3rrrr/lettuce-disease-detection): its model card documents 38 PlantVillage classes and even loads a different repository in its example. Its published label description does not establish lettuce support. Reject based on documented relevance, despite the repository name.
- [belkinikita/lettuce_leaf](https://huggingface.co/belkinikita/lettuce_leaf): repository API listed only `.gitattributes`; no checkpoint or model card to run.
- [smart-grow](https://github.com/zilleazam/smart-grow): author explicitly says trained models are omitted. It is not an accessible pretrained artifact.
- [Safe Lettuce](https://github.com/xiaoxialexazhang/jetson-nano-safe-lettuce): a relevant retraining example for Jetson. It was not established as a downloadable, documented, Pi-ready disease checkpoint in this investigation.
- [MobileNetV2 lettuce project](https://sebastianlopezo.page/en/projects/lettuce-diseases): author reports strong aggregate accuracy but much weaker mean class recall. Its reported results are not independent HydroRover validation; no executable checkpoint was verified here.

## Next model acceptance gate

1. Using an existing authorized Roboflow key, run A on a real close-up lettuce image, then verify candidate-specific local caching/export. Record artifact hash, class order, export config and provenance. If access is denied, record the exact reason rather than assuming the dataset contains weights.
2. Acquire reviewed farm images from multiple independent capture sessions and plant conditions, with a genuinely held-out farm test group. Deduplicate public and farm data. The current tray photo is not this dataset.
3. Run A and an accessible comparator on identical images; include uncertainty, failures, per-class precision/recall/F1 and box metrics. Report farm and public-set results separately.
4. Benchmark the accepted format on the actual Pi 5 with both cameras, serial heartbeat, storage and cooling active. Measure memory, temperature, first-run and warm latency, and full station dwell time.
5. Resolve code, dataset and weight rights separately. Do not redistribute D on the strength of a three-line card that conflicts with its checkpoint metadata.
6. If no accessible healthy-capable model passes, justify a small transfer-learning fallback with reviewed healthy/symptom labels. A lightweight classifier on deliberately framed single-plant crops may then be simpler, but broad scene images require an independently tested crop/plant selection step. Training has not been started.
