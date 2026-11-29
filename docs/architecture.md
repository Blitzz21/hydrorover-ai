# HydroRover implementation boundary

Context reviewed: the supplied development handoff, `_HydroRover AI.md` (including METHOD), and the annotated tray photograph. Research date: 2026-11-16, Asia/Singapore. No hardware is connected or verified.

The thesis defines visible-symptom monitoring, supplementary GPS, a marked path, two side-facing cameras and prototype evaluation. The handoff requests pretrained-model reuse and makes hardware provisional. Use the thesis's dual-camera arrangement as the preferred deployment, while keeping camera and driver adapters interchangeable. The document's 4WD/L298N/NEO-6M references are planned components, not evidence of a completed assembly.

```mermaid
flowchart LR
    UI[Existing Next.js dashboard] -->|Authenticated local API or secured relay| PI[Pi mission coordinator]
    PI --> CAM[Left/right camera adapters]
    CAM --> AI[Model adapter: local or cloud]
    AI --> DB[SQLite records and original images]
    GNSS[GNSS: valid fix or unavailable] --> PI
    PI <-->|USB serial: versioned NDJSON| ESP[ESP32 state machine]
    ESP --> PID[Local line feedback and speed limiting]
    SENS[Reflectance, obstacle, station, emergency stop] --> ESP
    PID --> DRIVER[Hardware driver adapter]
    ESTOP[Physical emergency-stop circuit] --> DRIVER
```

Pi captures only after ESP32 reports a stopped scan state. A scan is keyed by mission, station, visit number and camera side; visit numbers distinguish intentional later laps from retransmitted events. Both sides must be recorded successfully before automatic continuation. Unknown model classes and no detections are uncertain. An empty detector result never means healthy. `plant_id` remains null.

Steering, sensor timing, obstacle stops and heartbeat enforcement belong to ESP32. Pi runs heartbeat/serial I/O independently of inference. A boot nonce, increasing command sequence and ESP32-clock deadline reject stale commands. A repeated command returns its previous acknowledgment without executing again. An acknowledgment also reports current state; a cached successful acknowledgment is not proof of current motion.

Pi restart and serial reconnect never automatically resume movement. Operator intervention and fresh state synchronization are required. Emergency stop is latched and requires physical release plus a local reset/reboot. A cloud outage or model failure leaves the rover stopped at the station. Safety faults never automatically resume when a sensor clears.

## Implementation order

1. Verify actual pretrained artifacts and execute an image through an accessible checkpoint. Preserve evidence and deployment limits.
2. Build model-independent records, local/hosted/mock adapters, original-image storage and evaluation tools.
3. Define protocol and build a portable C++ controller with sensor/driver interfaces and native safety tests.
4. Connect the Pi coordinator, independent serial worker and authenticated FastAPI contract; exercise station deduplication and pause/fault races using simulation.
5. Compile the ESP32 integration shell with outputs disabled until a reviewed board profile is supplied. Wire and tune on a supported floor course.
6. Validate camera framing, route geometry, stopping distance and independent farm-image performance on actual hardware before claiming a functioning farm rover.

## Decisions that do not need chassis measurements

Record schemas; model adapters; confidence handling; USB serial framing; boot/sequence/deadline rules; mission/station/visit identifiers; stop-on-fault policy; image retention; API authentication; evaluation procedures; configurable PID and driver interfaces.

## Decisions blocked by measurements

GPIO map, sensor polarity/range, motor-driver selection, motor stall current, wheelbase/track width, braking/coasting behavior, power rails, station-marker encoding, speed/PID tuning, line-loss timeout, edge/hole protection, turning envelope and stopping distance. Default timing and speed values in software are simulator values, not safety certification.
