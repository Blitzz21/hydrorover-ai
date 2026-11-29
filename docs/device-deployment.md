# Transfer HydroRover to Raspberry Pi and ESP32

The Raspberry Pi runs the Python application. The ESP32 runs compiled firmware uploaded over USB. The two communicate through a USB data cable after installation.

**Current limit:** the compiled ESP32 firmware has a placeholder board adapter. It reports `hardware_ready:false`, never enables motors and has no station itinerary. Loading it is useful for communication tests. Actual movement requires implementing the motor/sensor adapter for verified components; changing the readiness flag alone does not implement those functions.

## 1. Prepare the Raspberry Pi

If the Pi already boots a suitable OS, keep that installation. For a new microSD card, use Raspberry Pi Imager to install Raspberry Pi OS **64-bit**, configure your username/password, hostname and Wi-Fi, and enable SSH. The project's supported Python range is 3.11–3.13; check `python3 --version` on the Pi before installing. Do not reimage a card that contains files you need.

Example commands below use username `rover` and hostname `hydrorover.local`. Replace them with your actual username and hostname or IP address. Put the Windows PC and Pi on the same reachable network. [Official Raspberry Pi setup documentation](https://www.raspberrypi.com/documentation/computers/getting-started.html).

## 2. Copy the transfer ZIP from Windows

`build/hydrorover-transfer.zip` contains source code, firmware, documentation, schemas, the model manifest and the sample tray photograph. It omits Windows environments, caches, generated firmware, local records and model weights.

In Windows PowerShell:

```powershell
Set-Location 'D:\IMPORTANT\Thesis'
scp .\build\hydrorover-transfer.zip rover@hydrorover.local:
ssh rover@hydrorover.local
```

If `.local` does not resolve, use the Pi's IP address shown by `hostname -I` on the Pi or your router's device list. Verify the device when accepting its SSH host key. [Official SCP instructions](https://www.raspberrypi.com/documentation/computers/remote-access.html#share-files-with-scp).

## 3. Install and test the Python application on the Pi

The commands below run **inside the Pi's SSH terminal**, in a fresh project directory:

```bash
sudo apt update
sudo apt install -y unzip python3-venv python3-pip python3-picamera2
mkdir -p ~/hydrorover-ai
unzip ~/hydrorover-transfer.zip -d ~/hydrorover-ai
cd ~/hydrorover-ai
python3 --version
python3 -m venv --system-site-packages .venv
.venv/bin/python -m pip install -e '.[model,gps]'
.venv/bin/hydrorover download-model
.venv/bin/hydrorover infer docs/820552296_1837474557426235_305959623964092689_n.jpg
```

Create a fresh Linux virtual environment. The Windows `.venv` and Windows dependency lockfile are not deployment environments for the Pi. `--system-site-packages` makes the OS-provided Picamera2/libcamera modules available. Internet access is needed for package/model downloads. The pinned dependencies and inference pipeline were tested on Windows; ARM installation, latency and memory remain to be tested on your Pi. Save any installation error rather than substituting unrelated models or arbitrarily changing package versions.

The downloaded checkpoint is the research model with five symptom classes and **no healthy class**. This command tests execution; it does not validate the final disease detector. If the Pi lacks internet, copy the already downloaded `models/research/lettuce_leaf_disease/best.pt` into the identical relative location after creating its parent directories. The adapter checks the pinned file hash.

Start with the file-camera/simulated-rover configuration:

```bash
cd ~/hydrorover-ai
export HYDRO_API_TOKEN="$(.venv/bin/python -c 'import secrets; print(secrets.token_urlsafe(32))')"
export HYDRO_MODEL_BACKEND=local
unset HYDRO_SERIAL_PORT
unset HYDRO_CAMERA_BACKEND
.venv/bin/python -m uvicorn app.api:create_app --factory --host 127.0.0.1 --port 8000
```

The server stays attached to this terminal. Ctrl+C stops it. Before starting the server, you can run `printenv HYDRO_API_TOKEN` in that Pi shell and privately copy the value for Swagger's Authorize dialog. Do not share or commit it. The first start intentionally uses file cameras and simulated movement.

To view the Pi API from your Windows browser, open another PowerShell terminal and keep this SSH tunnel running:

```powershell
ssh -L 8000:127.0.0.1:8000 rover@hydrorover.local
```

Open `http://localhost:8000/docs`. Use Authorize with the Pi's token. If port 8000 is already occupied on Windows, use `-L 8001:127.0.0.1:8000` and browse `http://localhost:8001/docs`.

## 4. Flash the ESP32 from Windows

Confirm the actual board model first. The included `esp32dev` target is for a classic ESP32 development board; it is not a confirmed setting for every ESP32, ESP32-S3 or custom module. Adjust `platformio.ini` to the actual board before upload. A firmware upload replaces the existing application on the selected board.

Connect the ESP32 to the PC using a USB **data** cable. Keep motor power disconnected during this first communication test. In Windows PowerShell:

```powershell
Set-Location 'D:\IMPORTANT\Thesis'
$env:PLATFORMIO_CORE_DIR = "$PWD\.cache\platformio"
.venv\Scripts\pio.exe device list
.venv\Scripts\pio.exe run -d firmware\esp32 --target upload --upload-port COM5
.venv\Scripts\pio.exe device monitor --port COM5 --baud 115200
```

Replace `COM5` with the port identified by `device list`. PlatformIO is already installed in this workspace's Windows `.venv`; a new development PC needs the installation steps in `setup-guide.md`. If the device does not appear, check the data cable and identify its USB-to-serial chip before installing the manufacturer's driver.

The monitor should show newline-separated JSON status with `state:"IDLE"` and `hardware_ready:false`. Exit the monitor before another program uses the port. [PlatformIO upload options](https://docs.platformio.org/en/latest/core/userguide/cmd_run.html) and [port discovery](https://docs.platformio.org/en/latest/core/userguide/device/cmd_list.html).

No hardware has been flashed or detected by this guide's authoring process. The upload commands are instructions for the actual board you select.

## 5. Connect ESP32 to Pi and verify communication

Stop the Pi API with Ctrl+C. Disconnect the ESP32 USB cable from the PC and connect it to a USB port on the Pi. On the Pi:

```bash
ls -l /dev/serial/by-id/
```

Select the entry corresponding to the ESP32. Then, from the project directory, in the shell holding your API token:

```bash
export HYDRO_SERIAL_PORT='/dev/serial/by-id/REPLACE_WITH_THE_ESP32_DEVICE'
.venv/bin/python -m uvicorn app.api:create_app --factory --host 127.0.0.1 --port 8000
```

Use `GET /health` or `GET /telemetry` in Swagger. After startup, expected evidence is `connected:true`, a boot ID and `state:"IDLE"`. `hardware_ready:false` is correct for the placeholder firmware. A start request should be rejected.

If `/dev/serial/by-id/` is absent, inspect the actual detected serial devices and choose the matching port rather than inventing a device name. If opening the correct port reports permission denied, inspect `ls -l` and `groups`; for a device owned by group `dialout`, add your user with `sudo usermod -aG dialout "$(whoami)"`, then log out and reconnect. Avoid running the application as root to bypass a permission problem.

The Pi's USB data connection is the initial communications interface. It does not establish a motor power design. Keep the motor supply and driver wiring subject to the verified hardware plan.

## 6. Enable real cameras, then finish movement hardware

Before connecting camera ribbon cables, power down the Pi. Verify cable type/orientation for the actual camera and Pi. After boot, use the OS camera tools to list and test both cameras. Then configure:

```bash
export HYDRO_CAMERA_BACKEND=picamera2
export HYDRO_LEFT_CAMERA=0
export HYDRO_RIGHT_CAMERA=1
```

These indices must match the cameras you actually tested. Restart the API after changing settings. Camera configuration does not make the motor adapter operational.

Finish `firmware/esp32/include/board_profile.hpp` with verified motor-driver enable/direction/PWM wiring, reflectance readings and polarity, calibration, fresh obstacle readings, station IDs/itinerary and physical emergency-stop input. Confirm current/voltage requirements, disabled boot behavior and the separate physical stop circuit. Only then should the profile report readiness. Compile, upload and validate on a supported floor course before tray tests.

Hardware information needed to implement that adapter: exact ESP32 board, motor driver, motors and their voltage/current specifications, reflectance sensor model, obstacle sensor, station-marker detector, and a complete wiring/pin map. The current repository does not establish those facts.

## Expected progression

1. Pi runs inference on the supplied file.
2. ESP32 reports disabled/idle telemetry.
3. Pi reports an active USB serial connection.
4. Both real cameras produce usable still images.
5. Completed hardware adapter passes electrical and floor-navigation tests.
6. Measured tray wheel support, load capacity and turn geometry permit a supervised trial.

Autostart at boot should follow manual verification; the current instructions deliberately start services visibly in a terminal so setup failures remain observable.
