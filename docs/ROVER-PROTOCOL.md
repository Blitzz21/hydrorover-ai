# Rover ↔ dashboard protocol

The dashboard never makes up rover data. Everything it shows (battery, GPS, speed, sensors, mission progress) comes from the rover. When the rover stops reporting for 10 seconds, the dashboard shows it as **Offline** and blanks the readings.

The rover talks to the dashboard over plain HTTP + JSON, so any board with Wi-Fi works (Raspberry Pi, ESP32, Jetson …). It should also carry a SIM for mobile data, and it must keep working with no signal at all: see [section 4](#4-wi-fi-mobile-data-or-no-signal).

```
rover ── POST /api/rover/telemetry (about once a second) ──▶ dashboard
rover ◀── reply: commands waiting for it ───────────────────  dashboard
```

Every request needs the header `X-Api-Key: <rover key>`. Each farm makes its own key in the dashboard under **Settings → Rover key**; the key tells the dashboard which farm the rover belongs to. Without a valid key the dashboard answers 401.

Dashboard address: the online Next.js dashboard (`dashboard/`, hosted on Vercel), for example `https://<your-site>`. The older Blazor reference dashboard (`HydroRoverAI/`) uses `http://<pc>:5080` and the single `Api:Key` setting instead.

## 1. Send telemetry: `POST /api/rover/telemetry`

Send about once a second (no slower than every 3 s). Every field is optional: send only what the hardware has. A field you leave out shows "—" or "No data".

```json
{
  "batteryPercent": 87.5,
  "latitude": 14.169400, "longitude": 121.243100, "gpsFix": true,
  "speedMps": 0.18, "headingDeg": 92,
  "status": "scanning",
  "emergencyStop": false, "manualMode": false,

  "missionId": 12,
  "missionState": "running",
  "stopsCompleted": 5, "stopsTotal": 24, "currentStop": "R1-S06",
  "phase": "Checking left lettuce", "phaseSecondsLeft": 3,

  "obstacleCm": 140, "obstacleDetected": false, "blockedSecondsLeft": null,
  "lineSensors": 2,

  "lastCommandId": 1734400000123,
  "events": [ { "title": "Docked", "message": "Charging", "severity": "Info" } ],

  "link": "wifi", "signalPercent": 72, "backlog": 0
}
```

| Field | Meaning |
|---|---|
| `status` | `idle`, `moving` or `scanning` |
| `missionState` | `running`, `paused`, `blocked` (paused because the path is blocked, which raises an alert), `completed` or `stopped` |
| `lineSensors` | 3-bit mask of the 3-channel line array: left = bit 2, centre = bit 1, right = bit 0 (`0b010` = 2 = centred, `0b111` = 7 = on a stop marker) |
| `lastCommandId` | id of the newest command the rover has carried out (see below) |
| `events` | optional log lines for the dashboard. `severity`: `Info`, `Warning` or `Critical` (Critical also raises an alert). |
| `link` | how this report is travelling: `wifi` or `cellular` (mobile data). Shown on the dashboard as Wi-Fi / Data. |
| `signalPercent` | strength of that link, 0–100 |
| `backlog` | how many readings the rover saved while offline and has not uploaded yet |

**Reply:**

```json
{ "serverTime": "2026-12-17T10:30:00Z",
  "commands": [ { "id": 1734400000124, "type": "pause", "createdAt": "…", "expiresAt": null, "data": { "missionId": 12 } } ] }
```

The reply lists every command newer than the `lastCommandId` you sent. Carry them out in order, then report the newest id as `lastCommandId` in your next telemetry. If you don't send `lastCommandId`, you get every queued command again, so always send it.

You can also poll commands without sending telemetry: `GET /api/rover/commands?after=<lastCommandId>`.

## 2. Commands

| `type` | `data` | What the rover should do |
|---|---|---|
| `start-mission` | `missionId`, `name`, `route` | Start a sweep. Report the same `missionId` back in telemetry. |
| `pause` / `resume` | `missionId` | Hold position / continue. Report `missionState` `paused` / `running`. |
| `stop` | `missionId` (optional) | Stop the mission and halt. The dashboard closes the mission itself. |
| `estop` | — | **Cut the motors immediately.** Report `emergencyStop: true`. |
| `estop-reset` | — | Allow motion again (the mission stays paused). Report `emergencyStop: false`. |
| `manual-mode` | `enabled` | Switch between manual driving and autonomous control. |
| `move` | `direction` (`forward`, `backward`, `left`, `right`, `stop`), `speedMps` | Manual nudge. **Ignore it once `expiresAt` has passed**: a late drive command must not move the rover. |
| `config` | same as `route` | The owner changed the route settings. Use them from the next mission on. |

`route` (sent with `start-mission` and `config`):

```json
{ "stops": 24, "stopsPerRow": 8, "spacingCm": 30,
  "sides": "both",                // "left", "right" or "both"
  "secondsPerLettuce": 4,          // how long the camera looks at each lettuce
  "obstacleCheck": true, "obstacleStopCm": 25, "obstacleWaitSeconds": 10,
  "maxSpeedMps": 0.6,
  "farm": { "latitude": 14.1694, "longitude": 121.2431, "name": "Greenhouse 1",
            "country": "Philippines", "region": "Calabarzon", "province": "Laguna",
            "city": "Calamba", "barangay": "…" },
  "plan": {                        // null until the owner presses "Done, all stops plotted"
    "loop": [ { "latitude": 14.21237, "longitude": 121.16440 }, … ],   // 2–5 points, driving order
    "closedLoop": true,            // true with 3+ points: after the last point, drive back to the first
    "stops": [ { "n": 1, "latitude": 14.21237, "longitude": 121.16452, "side": "both", "alongM": 20.8 }, … ]
  } }
```

**The map plan.** On the *Location & setup* page the owner draws the loop the rover drives (up to 5 points) and pins each lettuce stop on it, with the side(s) to check (`left`, `right` or `both`, relative to the driving direction). When `plan` is present:

- `stops` equals the number of plan stops, and the stops are listed in driving order (`alongM` = metres from loop point 1).
- Check the sides given **per stop** instead of the route-wide `sides`.
- GPS is only accurate to a few metres, so **don't stop by GPS alone**. Stop at the floor markers in order (marker 1 = stop 1, and so on) and use the coordinates as a cross-check and for the map.
- Report `currentStop` as `S01`, `S02`, … so the dashboard shows which stop the rover is at.

Expected behaviour at each stop: stop, look at the lettuce on each requested side for `secondsPerLettuce` seconds, then drive `spacingCm` to the next stop. If `obstacleCheck` is on and something is closer than `obstacleStopCm`, stop. Wait up to `obstacleWaitSeconds` for it to clear; if it doesn't, report `missionState: "blocked"`.

## 3. AI results and photos

At each stop, the rover turns its one camera (on the SG90 servo) to each side it must check, takes a photo and runs the AI (`rover/ai/hydrorover_ai.py`, `scan_stop()`). It sends one photo and result **per side**:

`POST /api/detections/upload`, multipart/form-data with two fields:

- `image`: the JPEG photo
- `data`: the result as JSON:

```json
{ "plantId": "L-A01-03", "station": "S03", "result": "VisibleSymptoms",
  "confidence": 0.87, "condition": "downy_mildew", "conditionName": "Downy mildew", "conditionGroup": "fungal",
  "needsReview": false, "modelVersion": "efficientnet_b0·f1 0.84 + RF-DETR Nano",
  "top": [ { "condition": "downy_mildew", "confidence": 0.87 }, { "condition": "healthy", "confidence": 0.06 } ],
  "boxes": [ { "label": "downy_mildew", "confidence": 0.81, "x": 0.31, "y": 0.22, "w": 0.18, "h": 0.15 } ],
  "capturedAt": "2026-12-18T02:11:30Z", "side": "left" }
```

- `condition`, `conditionName` and `conditionGroup` come from the model's `model.json`.
- `side` is `left` or `right` (relative to the driving direction): the side the camera was turned to. The dashboard shows it on each card.
- `boxes` (optional) come from the symptom detector: where the sick spots are. `x`/`y` is the top-left corner and `w`/`h` the size, as fractions of the photo (0–1). Up to 50 are kept. The dashboard draws them on the photo; the classifier's `condition` stays the result for the plant.
- `needsReview` is true when the confidence is below the model's `review_below` threshold. The dashboard then shows a **Needs review** badge and raises an alert.
- The photo is stored in the farm's `raw/` photo folder, so the team can sort it on the Datasets page, and sorted rover photos feed the next training run.
- With no signal, `hydrorover_ai.report()` keeps the photo and result on the SD card. `flush()` uploads them when the rover is back online, each with its original `capturedAt`.

Also available:

- `POST /api/detections`: the result as JSON only, with `imageUrl` if the photo is hosted elsewhere.
- `POST /api/datasets/raw`: extra photos for datasets (multipart, field `files`).

## 4. Wi-Fi, mobile data or no signal

The rover must be useful in all three cases. It never needs the dashboard to finish a mission: the dashboard only watches and sends commands.

| Link | What the rover does | What the owner sees |
|---|---|---|
| **Wi-Fi** (first choice) | Reports every second, gets commands in the reply. | Status chip shows **Wi-Fi**. |
| **Mobile data** (when Wi-Fi is out of reach) | Same reports over its SIM. Send `"link": "cellular"`. Report every 3 s to save data (about 15–30 MB a day). | Chip shows **Data**. A log line says the rover switched. |
| **No signal** | Keeps driving the saved plan, scanning and running the AI on board. Saves every GPS point, event and detection to its SD card. Stops for obstacles as usual. | Rover shows **Offline**. If a mission was running, an alert says it is carrying on alone. |
| **Signal back** | Sends normal telemetry first (so live status is right), then uploads the backlog, oldest first. | A log line "Offline data received". Detections appear at the time they were taken. |

### Hardware for mobile data

- A 4G LTE modem with a SIM, for example a SIM7600 HAT for Raspberry Pi or a USB 4G dongle, and a data plan (prepaid is fine).
- Let Linux pick the link: give Wi-Fi a lower route metric than the modem (NetworkManager: `ipv4.route-metric 100` on Wi-Fi, `700` on the modem). Wi-Fi is used whenever it is up; the modem takes over by itself when it isn't.
- **The dashboard must have a public address** for mobile data to work. A rover on a SIM cannot reach a PC on the farm's own Wi-Fi. The Next.js dashboard is hosted online for this reason; point the rover at its HTTPS address with the farm's rover key.

### Upload what was saved offline: `POST /api/rover/backlog`

```json
{
  "gps":    [ { "latitude": 14.1694, "longitude": 121.2431, "at": "2026-12-18T02:10:04Z" } ],
  "events": [ { "title": "Path blocked", "message": "Stop 7", "severity": "Critical", "at": "2026-12-18T02:11:30Z" } ]
}
```

Reply: `{ "serverTime": "…", "storedGps": 1, "storedEvents": 1 }`. Send at most 500 GPS points and 100 events per request, and delete them from the SD card only after a `200` reply. Times must be UTC, within the last 30 days.

Detections made offline go to `POST /api/detections` as usual, with `"capturedAt": "<UTC time the photo was taken>"`, so they land at the right time.

### Alerts with no data at all

The same modem can send **SMS**, which works on a weak 2G signal with no data plan. When the rover is offline and something critical happens (path blocked, low battery, tipped over), text the owner's number with `AT+CMGS`. Keep the number in the rover's own config file. Without any signal, use a buzzer and a flashing LED on the rover.

## Safety

Dashboard commands arrive up to about one telemetry interval late (longer on mobile data). **Always fit a physical emergency stop on the rover.**

- **Manual driving** (`move` commands) needs a live link: stop at once if the dashboard can't be reached for 2 seconds.
- **An autonomous mission** carries on offline, because the rover's own obstacle sensor and the physical E-stop protect it. A `stop` or `estop` command queued while it was offline is carried out as soon as it reconnects.

## The rover's sync service

`rover/ai/hydrorover_sync.py` implements sections 1 and 4 on the Pi: it sends telemetry about once a second, saves
events and GPS points to the SD card while offline, and when the dashboard is reachable again it sends live status
first, then `POST /api/rover/backlog`, then the queued photos. Setup: [rover/ai/README.md](../rover/ai/README.md).
It does not carry out commands yet.

## Minimal rover loop (Python, for reference)

```python
import os, time, requests

DASHBOARD = "https://<your-site>"
HEADERS = {"X-Api-Key": os.environ["HYDROROVER_API_KEY"]}   # the farm's rover key
last_cmd = 0
backlog = OfflineQueue("/home/pi/hydrorover/offline.db")   # ← save to the SD card while offline

while True:
    telemetry = {
        "batteryPercent": read_battery(),          # ← your hardware functions
        "latitude": gps.lat, "longitude": gps.lon, "gpsFix": gps.fix,
        "speedMps": motors.speed, "status": rover.status,
        "obstacleCm": ultrasonic.cm(), "lineSensors": line.mask(),
        "lastCommandId": last_cmd,
        "link": net.active_link(),      # "wifi" or "cellular"
        "signalPercent": net.signal(), "backlog": backlog.count(),
        # mission fields while a mission is running …
    }
    try:
        reply = requests.post(f"{DASHBOARD}/api/rover/telemetry", json=telemetry, headers=HEADERS, timeout=5).json()
        for cmd in reply["commands"]:
            handle(cmd)                 # ← start-mission, pause, estop, move …
            last_cmd = cmd["id"]
        backlog.upload_some(DASHBOARD, HEADERS)   # back online: send what was saved, oldest first
    except requests.RequestException:
        # No Wi-Fi and no mobile data: keep the mission going, save everything for later.
        backlog.save(gps=gps.point(), events=rover.new_events())
        if rover.manual_mode: rover.stop()        # manual driving needs a live link
        if rover.critical_event(): modem.send_sms(OWNER_PHONE, rover.critical_text())
    time.sleep(1 if telemetry["link"] == "wifi" else 3)
```
