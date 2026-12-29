# HydroRover AI

An autonomous rover for a hydroponic lettuce farm. It drives along the trays, stops at each plant, photographs the lettuce and uses an AI model to flag plants that show visible problems (disease, nutrient deficiency, tipburn, pest damage and so on). People watch and control it from a web dashboard.

> **Status: prototype. No hardware is connected or verified yet.** Nothing in this repository has run on the physical rover. The dashboard starts empty and shows the rover as *Offline* until a real rover sends data.

This repository holds **two tracks of work** that were built in parallel. Both are kept so the whole team can see what exists, compare them, and decide what to keep.

| Track | What it is | Where |
|---|---|---|
| **A. Rover prototype** (first commits) | Raspberry Pi FastAPI service, ESP32 firmware (now a reference; the Uno was chosen), serial protocol, JSON schemas, model research, test evidence | `services/`, `firmware/`, `shared/`, `scripts/`, `models/`, `docs/*.md` (lower-case names) |
| **B. Dashboard, hardware plan and AI pipeline** (added later) | Next.js + Supabase online dashboard (and the earlier .NET 10 Blazor one), rover ↔ dashboard HTTP protocol, hardware assessment from the confirmed parts list, dataset/training pipeline, Pi inference script | `dashboard/`, `HydroRoverAI/`, `docs/ROVER-PROTOCOL.md`, `docs/HARDWARE-ASSESSMENT.md`, `ml/`, `rover/ai/`, `datasets/` |

The team has now chosen between the two tracks on most points: see [Team decisions](#team-decisions).

---

## Repository map

```
hydrorover-ai/
├── README.md                     ← this file
│
│   ── Track A: rover prototype ──
├── services/rover-api/           Pi mission coordinator (Python, FastAPI): cameras, AI adapter, GPS, missions, serial link
├── firmware/uno/                 Arduino Uno firmware (the chosen board): motors, line following, stops, safety
├── firmware/esp32/               ESP32 state machine (C++, PlatformIO) with native safety tests, kept as a reference
├── shared/                       JSON schemas (command, scan record, station event) + openapi.json
├── scripts/                      evaluation, contract export, smoke mission, packaging
├── models/manifest.json          pinned research model artifact (weights are not committed)
├── pyproject.toml                Python package for the Pi service
├── docs/
│   ├── architecture.md           architecture and implementation order
│   ├── hardware-requirements.md  tray risks, hardware gates, thesis inconsistencies
│   ├── model-research.md         pretrained model findings and recommendation
│   ├── setup-guide.md            how to run the Pi service and tests
│   ├── device-deployment.md      moving to the Pi, flashing the ESP32
│   ├── serial-protocol.md        USB serial NDJSON contract (Pi ↔ ESP32)
│   ├── test-plan.md              test plan and unfinished work
│   ├── benchmark-results.md      measured results
│   ├── evidence/                 raw test and benchmark output
│   └── _HydroRover AI.md         thesis document
│
│   ── Track B: dashboard, hardware plan, AI pipeline ──
├── HydroRoverAI.sln / .slnx      .NET solution
├── dashboard/                    online dashboard (Next.js + Supabase), one farm per account
├── HydroRoverAI/                 earlier dashboard (Blazor Server, SQLite), kept as a reference
├── docs/
│   ├── ROVER-PROTOCOL.md         how the rover talks to the dashboard (HTTP)
│   └── HARDWARE-ASSESSMENT.md    controllers, wiring, power and pin maps from the confirmed parts list
├── ml/                           dataset download, cleaning, training, evaluation, ONNX export
├── rover/ai/                     on-rover inference (ONNX Runtime on the Pi 5) + upload to the dashboard
└── datasets/                     the dashboard's image folders (raw / healthy / defective), empty for now
```

---

## Track A: rover prototype

Built first. It is a careful, safety-first design for the rover's own software:

- **Pi coordinator** (`services/rover-api`) runs missions, captures left/right camera images at each station, runs the model (local, hosted or mock) and stores scan records and original images in SQLite. It exposes an authenticated FastAPI API.
- **ESP32 firmware** (`firmware/esp32`) owns steering, line following, obstacle stops, heartbeat and emergency stop. It talks to the Pi over USB serial using versioned NDJSON. GPIO assignments are deliberately left empty until a reviewed board profile exists.
- **Safety rules:** an uncertain or empty model result never counts as healthy. A restart never resumes movement on its own. Emergency stop is latched.
- **Model research:** the downloaded research checkpoint has **no healthy class**. A Roboflow YOLO11n model ("candidate A") was the preferred next experiment.

How to run it: [docs/setup-guide.md](docs/setup-guide.md). For the reasoning behind it, see [docs/architecture.md](docs/architecture.md) and [docs/hardware-requirements.md](docs/hardware-requirements.md).

---

## Track B: dashboard, hardware plan and AI pipeline

### 1. Web dashboard (`HydroRoverAI/`)

.NET 10 Blazor Server with SQLite.

> **The team chose Next.js for the dashboard.** It is in [`dashboard/`](dashboard/README.md) (Next.js + Supabase, one farm per account). This Blazor version stays as a reference.

**Pages:** Overview, Control (manual drive, mission start/stop), Location & setup (farm map and route), Detections, Datasets, History, Alerts and Settings. There are also login/register pages and a cover page.

**Nothing is simulated.** There are no demo users, detections, missions or images. Every reading comes from the real rover through the HTTP API. Until then the rover shows as **Offline**.

**Farm location:**
- The owner must agree to share their location. The agreement popup keeps coming back until they agree.
- The farm pin comes only from the shared location. It can be adjusted inside a 50–300 m circle.
- There is no address search and no suggested places.
- The pin is checked against map data so it can't be placed in the sea or an empty area.

**Works on Wi-Fi, mobile data or no signal.** The rover reports how it is connected. When offline it keeps working and uploads its saved readings once it reconnects (`/api/rover/backlog`).

**AI results** show the condition, its group and the model's best guesses. Low-confidence results are marked **Needs review** so a person checks them.

To run it you need the [.NET 10 SDK](https://dotnet.microsoft.com/download).

```bash
cd HydroRoverAI
dotnet run
```

Open **http://localhost:5080** and register the first account at `/register`. The database file `hydrorover.db` is created on first run and is not committed. Delete it to start blank.

#### HTTP API

| Method | Path | What it does |
|---|---|---|
| `POST` | `/api/rover/telemetry` | Rover reports its status (position, battery, link type, signal, backlog). The reply carries waiting commands. |
| `POST` | `/api/rover/backlog` | Rover uploads GPS points and events it saved while it had no signal. |
| `GET` | `/api/rover/commands?after=` | Commands waiting for the rover (if it polls separately). |
| `POST` | `/api/detections/upload` | Photo + AI result together (multipart: `image` file + `data` JSON). The photo is saved in `datasets/raw/`. |
| `POST` | `/api/detections` | AI result only (JSON). |
| `GET` | `/api/datasets?folder=raw` | List dataset images. |
| `POST` | `/api/datasets/{raw\|healthy\|defective}` | Upload images (multipart, field `files`). |
| `GET` | `/datasets/file/{path}` | Download one image. |
| `GET` | `/api/reports/detections.csv`, `/missions.csv`, `/summary.pdf` | Exports (logged-in users). |

All fields and examples are in [docs/ROVER-PROTOCOL.md](docs/ROVER-PROTOCOL.md).

**API key.** The API is open while `Api:Key` is empty, which is for local testing only. Before the dashboard is reachable from other machines, set a key through an environment variable (`Api__Key=...`). Never put it in a committed file. Callers then send `X-Api-Key`. Logged-in users don't need it.

#### Configuration (`HydroRoverAI/appsettings.json`)

| Key | Default | Meaning |
|---|---|---|
| `ConnectionStrings:Default` | `Data Source=hydrorover.db` | SQLite database file |
| `Datasets:Path` | `../datasets` | dataset folder, relative to the project folder |
| `Rover:OfflineAfterSeconds` | `5` | seconds without telemetry before the rover shows as offline |
| `Api:Key` | *(empty)* | API key; empty means open (local testing only) |

### 2. Hardware assessment (`docs/HARDWARE-ASSESSMENT.md`)

A full design based on the parts the team **confirmed it has**:

- Arduino Uno R3 for real-time control.
- Raspberry Pi 5 for the camera, AI and network.
- 2-wheel differential-drive chassis with an L298N driver.
- 3× HC-SR04 ultrasonic sensors.
- Raspberry Pi Camera Module V2 on an SG90 pan servo.
- NEO-6M GPS, 16×2 LCD, relay and status LEDs.

It includes wiring, power budget, pin maps and the open **[CONFIRM]** items the team still has to check on the real parts.

### 3. AI pipeline (`ml/` and `rover/ai/`)

**`ml/` turns public lettuce datasets into a model the Pi can run:**
1. Download from Roboflow.
2. Map every label to one condition taxonomy (healthy, fungal, bacterial, viral, nutrient deficiency, physiological, pest, physical damage, unknown).
3. Remove duplicates and split by near-duplicate groups, so the same leaf never appears in both train and test.
4. Train an EfficientNet-B0 classifier.
5. Pick the "needs review" threshold on the validation split.
6. Export to ONNX.

PlantVillage is excluded because it has no lettuce. See [ml/README.md](ml/README.md).

**`rover/ai/` runs on the Pi 5:**
- At each stop, turns the camera (on the SG90 servo) to each side to check, waits for it to settle and takes a photo.
- Classifies each photo with ONNX Runtime.
- If the plant is not clearly healthy, the RF-DETR Nano symptom detector draws boxes around the sick spots.
- Sends photo + result + boxes to `/api/detections/upload`.
- With no signal, it queues results on the Pi. A background sync service (`hydrorover_sync.py`) sends the rover's live status to the dashboard, saves events and GPS while offline, and uploads everything once the connection is back.

See [rover/ai/README.md](rover/ai/README.md).

**Status:**
- The classifier is trained: 96.1% accuracy and 0.901 macro-F1 on 736 test photos it never saw ([report](HydroRover_AI_Dataset/evaluation/report.md)). Those photos come from public datasets, so expect lower accuracy on the rover's own camera.
- The symptom detector (RF-DETR Nano) is trained on 613 box-labelled photos: mAP50 0.338 on 143 test photos ([report](HydroRover_AI_Dataset/evaluation/detector_report.md)). Good on mosaic-like viral and Rhizoctonia spots (AP50 about 0.61), weak on the rest. Treat its boxes as hints for where to look; the classifier decides the result.
- The Roboflow key goes in the environment variable `ROBOFLOW_API_KEY`. Never commit it.
- Dataset images, model weights and the Python environment are git-ignored. They are rebuilt by the scripts.

---

## Team decisions

Chosen by the team between Track A and Track B. Neither track has been tested on hardware yet.

| Topic | Decision | Notes |
|---|---|---|
| **Dashboard** | **Next.js + Supabase** | In `dashboard/` ([setup](dashboard/README.md)). Each account gets its own farm. Hosted on Vercel. The Blazor dashboard in `HydroRoverAI/` stays as a reference. |
| **AI model** | **Classifier** (EfficientNet-B0 → ONNX, `ml/` + `rover/ai/`) | One answer per plant photo, with a healthy class and a "needs review" threshold. Replaces the YOLO detection candidates. A second model, **RF-DETR Nano** (Apache 2.0), draws boxes around the sick spots when the classifier finds a problem. |
| **Cameras** | **One Pi Camera V2 on an SG90 pan servo** | The parts list has one camera. The servo turns it left/right at each stop. Replaces the two fixed side cameras. |
| **Rover ↔ dashboard link** | **Both** | The Pi keeps its FastAPI for local control and testing, and also pushes telemetry, AI results and offline backlog to the dashboard over HTTP ([ROVER-PROTOCOL.md](docs/ROVER-PROTOCOL.md)). |
| **License** | **None** | All rights reserved: the code is visible but may not be reused without the team's permission. |
| **Microcontroller** | **Arduino Uno R3** | Firmware in [`firmware/uno/`](firmware/uno/README.md): motors, line following, stop markers, obstacle and E-stop safety. The ESP32 build stays as a reference. |
| **Pi ↔ microcontroller** | **Track A's USB serial protocol** ([serial-protocol.md](docs/serial-protocol.md)) | The Uno speaks the same protocol as the ESP32 build, so the Pi's rover API drives it unchanged. |

Still to settle:

| Topic | Track A (prototype) | Track B | Notes |
|---|---|---|---|
| **Drive** | 4WD mentioned in the thesis | 2-wheel differential drive + caster (what the chassis actually is) | The thesis should match the real chassis. |

**Shared rules both tracks agree on:**
- A missing or uncertain result is never "healthy".
- AI labels are visible symptoms, not confirmed diagnoses.
- The rover stops safely when anything goes wrong.
- Nothing is called "working" until it is tested on the real rover.

---

## What's next

1. Check the **[CONFIRM]** items on the real parts (HARDWARE-ASSESSMENT).
2. Wire the Uno and run its bench checks ([firmware/uno](firmware/uno/README.md)), then set `STATION_COUNT` and `HARDWARE_READY`.
3. Test the rover on a floor course. Only then connect it to the dashboard.
4. Copy the trained model to the Pi, give the rover its farm key (dashboard → Settings → Rover key) and point it at https://hydrorover-ai.vercel.app.
5. Test the AI on real photos from the rover's camera.

## Rules for this repo

- **No fake data.** Don't add demo or simulated readings to the dashboard. Test data is deleted after tests.
- **No secrets in git.** API keys and tokens go in environment variables. `.env` files and local settings are git-ignored.
- **No large files.** Images, model weights (`*.pt`, `*.onnx`), databases and virtual environments stay out of git.
