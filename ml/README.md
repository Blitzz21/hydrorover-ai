# HydroRover AI: lettuce dataset and model pipeline

This folder turns public lettuce image datasets into a training set, trains a classifier, and exports it for the rover.
Nothing in it makes up images, labels or results. Every count in a report comes from files on disk.

```
ml/
├── config/
│   ├── sources.yaml      the datasets from the catalog PDF (and why PlantVillage is excluded)
│   ├── taxonomy.yaml     every target condition, grouped (healthy, fungal, bacterial, viral, …)
│   └── label_map.yaml    how each source's labels map to those conditions
└── scripts/
    ├── acquire.py        1. download (needs a Roboflow API key)
    ├── build_dataset.py  2–4. check, clean, deduplicate, organize, split, report
    ├── train.py          5. train the classifier
    ├── evaluate.py       5b. test-set metrics and the "needs review" threshold
    └── export_onnx.py    6. export for the Raspberry Pi
```

Output goes to `HydroRover_AI_Dataset/` at the repository root:

```
HydroRover_AI_Dataset/
├── raw/<source>/            original downloads, never changed
├── processed/               one cleaned JPEG per unique image
├── healthy/ fungal/ bacterial/ viral/ nutrient_deficiencies/
│   physiological_disorders/ pest_damage/ physical_damage/ unknown/
│                            browse by category: <group>/<class>/<image>
├── images/train|val|test/<class>/   the training split (trainable classes only)
├── annotations/             each source's labels as read
├── metadata/                acquisition log, summary counts
├── dataset.yaml             class list for training
├── dataset_manifest.csv     every source image: label, class, split, duplicate/corrupted/dropped and why
├── training/                best.pt, history.csv, export/ (ONNX + model.json)
├── evaluation/              report.md, per-class and confusion-matrix CSVs, threshold.json
└── documentation/           class distribution, sources & licenses, gaps, preprocessing log
```

There's no `labels/` folder: the model is a classifier, so the class is the folder name. See "Why a classifier" below.

## Run it

```powershell
# once: Python environment (the GPU build of PyTorch for an NVIDIA card)
python -m venv ml\.venv
ml\.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu126
ml\.venv\Scripts\python -m pip install -r ml\requirements.txt

# 1. download: needs a free Roboflow account
$env:ROBOFLOW_API_KEY = "<your private API key>"     # app.roboflow.com → Settings → API Keys
ml\.venv\Scripts\python ml\scripts\acquire.py

# 2–4. clean, deduplicate, organize, split
ml\.venv\Scripts\python ml\scripts\build_dataset.py
#    → read HydroRover_AI_Dataset\documentation\class_distribution.md before training

# 5. train and evaluate
ml\.venv\Scripts\python ml\scripts\train.py
ml\.venv\Scripts\python ml\scripts\evaluate.py

# 6. export for the rover
ml\.venv\Scripts\python ml\scripts\export_onnx.py

# 7. optional: symptom detector (boxes around sick spots), RF-DETR Nano, Apache 2.0
ml\.venv\Scripts\pip install "rfdetr[train]"
ml\.venv\Scripts\python ml\scripts\build_detection.py
ml\.venv\Scripts\python ml\scripts\train_detector.py
ml\.venv\Scripts\python ml\scripts\evaluate_detector.py   # per-class scores of the exported ONNX
```

First detector results (143 test photos): mAP50 0.338. Per class: `HydroRover_AI_Dataset/evaluation/detector_report.md`.

Keep the API key out of files and commits. Set it in the terminal as above.

## What the sources can and cannot give

The catalog's datasets label broad classes: healthy, bacterial, fungal, downy mildew, powdery mildew, Septoria, viral/mosaic, wilt/leaf blight and Rhizoctonia.

- **Broad labels stay broad.** A photo labelled "Fungal" becomes `fungal_unspecified`, not a specific disease. "Viral" or "mosaic" becomes `viral_mosaic_like`: the model can say "mosaic-like symptoms", not "Lettuce mosaic virus confirmed".
- **Most target conditions will have no images.** That includes most nutrient deficiencies, pests, viruses other than mosaic symptoms, root diseases and physical damage. `documentation/class_distribution.md` and `gaps_missing_categories_and_viewpoints.md` list them. They need the team's own photos.
- **Camera angle and severity are not labelled by any source.** They are counted only where a file name says so.
- **PlantVillage is excluded.** It has no lettuce at all.

## Why a classifier (EfficientNet-B0, transfer learning)

| Option | Fit for HydroRover |
|---|---|
| **Image classifier, transfer learning** ✅ | At each stop the camera points at one lettuce, so the question is "what does this plant show?". That is one label per photo, which is also how most source data is labelled. EfficientNet-B0 runs on the Pi 5's CPU with ONNX Runtime in a fraction of a second, and the rover waits several seconds per plant anyway. torchvision is BSD-licensed, so it is fine for a public release. |
| Object detection (second stage) | Locates the sick spots so a person can see *where*. Added as an optional second model: **RF-DETR Nano** (Apache 2.0) trained on the two box-labelled sources, run only when the classifier finds symptoms or is unsure. Ultralytics YOLO was not used because it is AGPL-3.0. The classifier still decides the plant's result. |
| Training a CNN from scratch | Needs far more images than exist for lettuce. Pretrained weights already know leaves, edges and colour patterns. |

Results the model is unsure about are not forced into a class. Below the review threshold, the rover marks the result **needs review** and the dashboard asks a person to look at it. `evaluate.py` picks that threshold on the validation split, so that the results kept are about 90% correct.

## Put the model on the rover (Raspberry Pi 5)

1. On the Pi, install the camera library and the runtime:
   ```bash
   sudo apt install -y python3-picamera2
   python3 -m venv --system-site-packages ~/hydrorover/venv
   ~/hydrorover/venv/bin/pip install -r rover/ai/requirements-pi.txt
   ```
2. Copy `HydroRover_AI_Dataset/training/export/hydrorover_lettuce.onnx` and `model.json` to `~/hydrorover/model/` on the Pi. For symptom boxes, also copy `hydrorover_detector.onnx` and `detector.json`.
3. Test with a photo, then with the camera:
   ```bash
   ~/hydrorover/venv/bin/python rover/ai/hydrorover_ai.py --image leaf.jpg
   ~/hydrorover/venv/bin/python rover/ai/hydrorover_ai.py --camera --send https://hydrorover-ai.vercel.app --plant L-A01-03 --station S03
   ```

## How it connects to the dashboard

At each stop the rover:

1. Takes a photo.
2. Runs `LettuceClassifier.classify()` on it.
3. Calls `report()`, which sends the photo and result to `POST /api/detections/upload`.

The dashboard then:

- Saves the photo in `datasets/raw/` and records the detection with its time, plant and stop.
- Shows the condition name, the AI's best three guesses and the confidence.
- Adds a **Needs review** badge and an alert when the model was unsure.

The rover can lose signal. In that case `report()` keeps the photo and result on the SD card, and `flush()` sends them later. Each one keeps the time it was taken.

The rover's photos sorted on the dashboard's Datasets page (healthy / defective) are the best training data you can get: they match the rover's camera, height and light. Add them to training as soon as there are enough.
