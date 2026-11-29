# Setup and execution

Run commands from the repository/workspace root. The project began as a documents-only workspace; its source is now versioned in the private [HydroRover AI repository](https://github.com/Blitzz21/hydrorover-ai).

## Windows development

Python 3.12 was tested. `uv` is available in this environment. Keep its cache and temporary files on a disk with adequate space; the C: drive was nearly full during setup.

```powershell
$env:UV_CACHE_DIR = "$PWD\.cache\uv"
$env:TEMP = "$PWD\.cache\tmp"
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe -e '.[model,test,gps]'
.venv\Scripts\hydrorover.exe download-model
.venv\Scripts\hydrorover.exe infer docs\820552296_1837474557426235_305959623964092689_n.jpg
```

The downloaded artifact is for research and has no healthy class. Do not treat downloading it as model acceptance. `models/manifest.json` pins its revision/hash. The local adapter checks the known research checkpoint's hash before loading. Only load checkpoints whose source you trust; PyTorch model files are executable serialization artifacts.

`requirements-dev-windows.lock.txt` records the complete installed Windows environment, including compiler/firmware tools. It is a host reproduction snapshot, **not a Raspberry Pi lockfile**. To reproduce that host environment, install its packages in a fresh Windows venv, then install this project with `uv pip install --python ... --no-deps -e .`. For Pi, resolve the project dependencies on the actual ARM64 OS and record the resulting freeze alongside benchmarks.

## Simulated API

Generate a private random token; do not commit it. The default uses a mock model, file cameras, simulated movement and no GPS fix. With a mock model every successful capture is uncertain and stays at the station until explicit operator review.

```powershell
$env:HYDRO_API_TOKEN = (.venv\Scripts\python.exe -c 'import secrets; print(secrets.token_urlsafe(32))')
.venv\Scripts\python.exe -m uvicorn app.api:create_app --factory --host 127.0.0.1 --port 8000
```

To use the actual downloaded local model with simulated movement, set `HYDRO_MODEL_BACKEND=local` before launching. Open `http://127.0.0.1:8000/docs` and use Authorize with the token. Docs/schema are publicly readable; control, images, status and prediction endpoints require the token. Keep the server bound to loopback during development. For a remote dashboard use a secured relay/VPN/TLS gateway and protect the bearer token; no direct public Pi endpoint is configured.

In another PowerShell terminal, set the same token privately, then:

```powershell
$headers = @{ Authorization = "Bearer $env:HYDRO_API_TOKEN" }
Invoke-RestMethod http://127.0.0.1:8000/health -Headers $headers
Invoke-RestMethod http://127.0.0.1:8000/missions/start -Method Post -Headers $headers
Invoke-RestMethod http://127.0.0.1:8000/simulation/station -Method Post -Headers $headers -ContentType application/json -Body '{"station_id":"S1","visit":1}'
Invoke-RestMethod http://127.0.0.1:8000/scans -Headers $headers
Invoke-RestMethod http://127.0.0.1:8000/missions/stop -Method Post -Headers $headers
```

`POST /scan/continue` with `{"accept_uncertain":true}` is an explicit operator acknowledgment after reviewing an uncertain scan. It cannot bypass capture/inference failure, a fault, emergency stop, pause or station/mission mismatch. In production, consider separate authorization scopes for observation and movement; the prototype currently uses one trusted operator token.

## Existing image and test capture

Put a source image in `data/inbox/` (or configure `HYDRO_IMAGE_INPUT_DIR`). `POST /inference` with `{"filename":"leaf.jpg","camera_side":"left"}` saves an original copy and returns a scan record. Paths outside this input directory are rejected. `POST /camera/test` with `{"camera_side":"left"}` captures without inference while safely stopped and outside an active mission. Its record has no inference time or prediction. A manual camera operation blocks mission start/resume until it finishes, while stop commands remain available.

An imported file has `captured_at:null` because its true acquisition time was not established; `recorded_at` records ingestion. File-camera mission captures are marked simulated. Live camera records use the host capture time, which still requires clock verification on the actual Pi.

`GET /scans/{mission_id}/{station_id}/{visit}/{side}/image` retrieves a stored original with authentication. `GET /model` identifies the current adapter. Records and images remain local in `data/`; cloud upload/Supabase integration is pending the frontend/storage contract and credentials.

## Hosted model option

```powershell
uv pip install --python .venv\Scripts\python.exe -e '.[cloud]'
$env:HYDRO_MODEL_BACKEND = 'roboflow'
$env:HYDRO_MODEL_ID = 'lettuce-disease-auek1-0zszw/1'
# Set ROBOFLOW_API_KEY privately, then run the API or:
.venv\Scripts\hydrorover.exe infer data\inbox\leaf.jpg --backend roboflow
```

This adapter uses the advertised SDK and header authentication. An authenticated prediction has **not** been executed here because no key was provided. It is cloud-dependent. Inference failure holds the station; heartbeat processing remains independent. Candidate-specific local Roboflow deployment remains a separate access/benchmark experiment.

For a different locally obtained Ultralytics lettuce checkpoint, explicitly set model ID/version and its matching input size:

```powershell
.venv\Scripts\hydrorover.exe infer data\inbox\leaf.jpg --weights models\approved.pt --model-id approved-lettuce-model --model-version recorded-checkpoint-hash --image-size 640
```

The adapter rejects unsupported task/labels. Class order and identity still require independent artifact review. API settings for a different local model are `HYDRO_WEIGHTS`, `HYDRO_MODEL_ID` and `HYDRO_MODEL_VERSION`; its current default image size is 480, so adjust the constructor/configuration when accepting another artifact.

## Raspberry Pi OS deployment — physical validation pending

Use a supported 64-bit Raspberry Pi OS and Python 3.11–3.13. Install the OS-provided Picamera2/libcamera stack, then create a venv with system packages so Picamera2 is visible:

```bash
sudo apt install python3-venv python3-picamera2
python3 -m venv --system-site-packages .venv
.venv/bin/python -m pip install -e '.[model,gps]'
```

Confirm both cameras with the OS tools and validate a still image from each. Set `HYDRO_CAMERA_BACKEND=picamera2`, `HYDRO_LEFT_CAMERA`, `HYDRO_RIGHT_CAMERA`, and an approved model backend. `HYDRO_SERIAL_PORT` selects the ESP32 USB port; prefer a persistent `/dev/serial/by-id/...` path. Optional `HYDRO_GPS_PORT` and `HYDRO_GPS_BAUD` enable the bounded NMEA reader (default baud 9600 is provisional). Missing/stale/invalid GPS produces null coordinates and `gps_fix_valid=false`. Do not assume the GPS receiver shares the ESP32 USB channel.

The service deliberately refuses real mission start when the board reports `hardware_ready=false` or when either model/camera is mocked. Finish and review the hardware profile before enabling this. No Raspberry Pi deployment was performed in this environment.

Picamera2 behavior and installation should follow the [official Raspberry Pi camera documentation](https://www.raspberrypi.com/documentation/accessories/camera-software.html) and the [Picamera2 manual](https://datasheets.raspberrypi.com/camera/picamera2-manual.pdf). Camera framing, focus, fresh-frame capture and settling are unverified on physical hardware.

## Firmware build and native tests

The default board adapter has no GPIO outputs and no station itinerary. `esp32dev` is only the compilation target. Do not flash a guessed profile onto a moving rover.

```powershell
uv pip install --python .venv\Scripts\python.exe platformio==6.1.19 ziglang==0.15.2 pip
$env:PLATFORMIO_CORE_DIR = "$PWD\.cache\platformio"
$env:PIP_CACHE_DIR = "$PWD\.cache\pip"
.venv\Scripts\pio.exe run -d firmware\esp32
$env:ZIG_GLOBAL_CACHE_DIR = "$PWD\.cache\zig"
$env:ZIG_LOCAL_CACHE_DIR = "$PWD\.cache\zig-local"
New-Item -ItemType Directory -Force -Path build | Out-Null
.venv\Scripts\python.exe -m ziglang c++ -std=c++17 -Wall -Wextra -Werror firmware\esp32\test\native.cpp -I firmware\esp32\include -o build\controller-tests.exe
.\build\controller-tests.exe
.venv\Scripts\python.exe -m pytest -q
```

Linux may compile the same native test using `c++ -std=c++17 ...`. PlatformIO native does not automatically supply a compiler. A missing `pip` in a uv-created venv can break PlatformIO's esptool dependency installation; the command above installs it explicitly.

Set real sensor polarity/calibration, station IDs/itinerary, driver outputs and configured limits in `board_profile.hpp` only after component verification. The sensor adapter must be non-blocking, expose invalid/stale distance measurements, reset calibration on request and sample the physical stop input. A local physical stop circuit remains mandatory. Do floor tests before tray tests.

Regenerate schemas/OpenAPI using `.venv\Scripts\python.exe scripts\export_contracts.py`.

Run `.venv\Scripts\python.exe scripts\smoke_mission.py` for the actual downloaded model through the API with simulated movement and file cameras. It writes clearly labeled evidence in `docs/evidence/api-simulation.json`.
