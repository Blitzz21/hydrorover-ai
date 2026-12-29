# AI on the rover

`hydrorover_ai.py` runs on the Raspberry Pi 5. At each stop it:

1. turns the camera (one Pi Camera V2 on an SG90 servo) to each side it must check: left, right or both
2. waits for the camera to stop moving, then takes a photo
3. classifies the lettuce with the exported model (healthy, a disease, or "needs review")
4. if the plant is not clearly healthy and the symptom detector is installed, draws boxes around the sick spots
5. sends the photo, the result and any boxes to the dashboard

With no signal, it keeps the photos and results on the SD card and sends them later.

How to train and export the model: [ml/README.md](../../ml/README.md). Request format: [docs/ROVER-PROTOCOL.md §3](../../docs/ROVER-PROTOCOL.md). Servo wiring and power: [docs/HARDWARE-ASSESSMENT.md §7](../../docs/HARDWARE-ASSESSMENT.md).

## Set up the Pi

```bash
sudo apt install -y python3-picamera2
python3 -m venv --system-site-packages ~/hydrorover/venv
~/hydrorover/venv/bin/pip install -r requirements-pi.txt
mkdir -p ~/hydrorover/model     # copy hydrorover_lettuce.onnx and model.json here
                                # optional: hydrorover_detector.onnx and detector.json (symptom boxes)
```

Turn on hardware PWM for the servo on GPIO18: add this line to `/boot/firmware/config.txt`, then reboot. **[CONFIRM]** the overlay values on the real Pi 5 in `/boot/firmware/overlays/README`.

```
dtoverlay=pwm-2chan,pin=18,func=2
```

## Run it

```bash
# 1. Servo only: turns left, right, back to centre. Use this to check the angles.
~/hydrorover/venv/bin/python hydrorover_ai.py --servo-test

# 2. Check both sides of one stop and send the results
~/hydrorover/venv/bin/python hydrorover_ai.py --camera --sides both \
    --send https://<your-site> --plant L-A01-03 --station S03

# 3. One photo straight ahead (no servo)
~/hydrorover/venv/bin/python hydrorover_ai.py --camera

# 4. Any computer: classify a saved photo
python hydrorover_ai.py --image leaf.jpg
```

Add `--no-servo` to example 2 to test the camera without moving the servo.

Sending needs the farm's rover key (dashboard → **Settings → Rover key**). Set it as an environment variable, never in a file in git: `export HYDROROVER_API_KEY=<key>` (or pass `--api-key`).

## Servo settings

The servo angles depend on how the servo is mounted. Check them with `--servo-test` and change them with environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `HYDROROVER_PAN_LEFT` | `170` | angle (°) that points the camera at the left lettuce |
| `HYDROROVER_PAN_RIGHT` | `10` | angle (°) that points it at the right lettuce |
| `HYDROROVER_PAN_CENTRE` | `90` | resting angle while driving |
| `HYDROROVER_PAN_SETTLE` | `0.5` | seconds to wait after turning, before the photo |
| `HYDROROVER_PWM_CHIP` | first found | sysfs PWM chip number |
| `HYDROROVER_PWM_CHANNEL` | `2` | PWM channel for GPIO18 |

Each result sent to the dashboard includes `"side": "left"` or `"right"`.
