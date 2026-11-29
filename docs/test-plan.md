# Verification and remaining trials

Executed checks are recorded in `evidence/`. Simulator/software tests establish implemented behavior under those inputs; they are not rover trials.

## Automated checks

- Python: uncertainty policy, malformed images, no-fix/expired/checksum-invalid GPS, original-image retention, persistent station deduplication, capture/inference failure separation, station identity validation, pause/emergency-stop races during inference, explicit uncertainty review, authentication, image-path confinement and disabled real start with mocked components.
- USB byte-stream fixture: identical retransmission, independent heartbeats during slow caller work, and no automatic movement on connection. This fixture does not replace physical serial latency/fault tests.
- Native C++: disabled boot; no start without heartbeat; latched emergency stop; obstacle stop with no automatic resume; line loss; communication timeout; overdue control tick; wrong boot and expired commands; duplicate/colliding command IDs; pause/continue ordering; wrong station; bounded steering under sustained error; oversized-frame discard/recovery; calibration span; wrong marker; stale sequence; final-station completion; ambiguous black input; marker clear hysteresis; 32-bit clock rollover.
- PlatformIO: compile/link the actual Arduino/ESP32 integration shell against pinned platform/JSON dependencies. A successful build with a disabled board adapter does not establish physical motor/sensor operation.

## Independent image evaluation

Create a reviewed manifest across training, validation and test splits. Group related captures by plant and session; use a connected grouping unit if one session covers multiple plants or a plant appears in multiple sessions. Identical and near-duplicate images must not cross splits. Review symptom labels with the grower and an appropriately qualified reviewer for any pathogen-specific interpretation. Keep field observations distinct from laboratory confirmation.

`scripts/evaluate.py` consumes JSONL predictions and checks supplied grouping/hash split assignments before scoring test observations separately by `source`. Its confusion matrix includes abstentions and operational failures; macro F1 averages true-label classes. It does not discover near-duplicates or prove supplied labels/hashes are correct. The manifest must be audited independently.

```json
{"source":"farm","image_sha256":"real-content-sha256","group_id":"independent-session-group","split":"test","true_label":"healthy","predicted_label":null,"outcome":"uncertain","inference_time_ms":123.0}
```

This is a format example, not an observation or measured dataset. Use actual image hashes, timings and reviewed labels. No evaluation sample count is prescribed or invented. Select the sampling plan with the adviser before collecting the held-out set; retain class counts and confidence intervals/limitations when reporting small groups.

```powershell
.venv\Scripts\python.exe scripts\evaluate.py reviewed-predictions.jsonl --output reviewed-metrics.json
.venv\Scripts\python.exe scripts\evaluate_detection.py reviewed-yolo-dataset.yaml --output detection-metrics.json
```

Object detection requires real box annotations. Detection mAP cannot be derived from image-level accuracy. D has no healthy category, so its detection evaluation cannot establish healthy recall. For a single plant-level classification derived from detections, first validate crop selection and annotation granularity.

Collect baseline and challenged camera views for lighting, viewing angle, leaf occlusion, motion blur and background. Keep the original image and transformation parameters; distinguish synthetic perturbations from real farm captures. Threshold selection belongs to validation data, then must remain fixed for the held-out test. Public listing metrics and stored checkpoint training metrics are context, not acceptance evidence.

## Hardware progression

1. **Electrical bench, wheels unloaded:** verify supply rails, driver-enable defaults, motor direction, physical emergency stop, task-watchdog reset output behavior, USB unplug, Pi reboot, ESP32 reboot and malformed command handling. Measure rather than assume braking/coasting behavior.
2. **Sensor bench:** calibrate every line channel on actual tray/strip material under farm lighting and wet/dry conditions. Disconnect each sensor and verify safe invalid readings. Confirm distance freshness and marker encoding, hysteresis and false-marker rejection.
3. **Supported floor route:** measure speed, stopping distance, line-loss behavior and steering response at straight/curve sections. Check wheelbase/track/sensor-offset effects. Repeat faults while scanning and while the dashboard is disconnected. Log every failed attempt.
4. **Mechanical board gate:** verify load-bearing support, clear wheel corridors, swept turns, cord/mount/leaf clearance and edge/hole safeguards. Only proceed with a supported/supervised arrangement after the measured envelope fits.
5. **Station capture:** independently verify that motors disabled plus the measured settling interval yields a stationary, focused image. Check left/right labels and repeated visits. Test uncertainty, capture failure, model failure and cloud outage without unintended departure.
6. **Complete mission:** log mission/boot/station/visit/command IDs, sensor values, output/state transitions, imagery and operator interventions. Verify final station stops. Record successes over total attempts, each failure category, mission/station timing and GPS valid-fix proportion with clear denominators.

## Outstanding work inventory

| Item | Status |
| --- | --- |
| Research checkpoint inference on an actual supplied photo | Executed; insufficient for model validation |
| A/B/C authenticated inference and candidate-specific export | Pending an authorized key/access |
| Independent lettuce classification/detection evaluation | Pending reviewed images and annotations |
| Pi 5 performance, RAM, thermal and camera tests | Pending actual target device |
| Physical motor/sensor/GPIO/driver profile | Pending verified components and wiring |
| Station detector hardware and itinerary | Pending marker design and measured station positions |
| Deck/route/turn feasibility | Pending board, load and swept-envelope measurements |
| Physical emergency-stop circuit and electrical protection | Pending hardware design/build/bench validation |
| USB and GNSS receiver physical integration | Pending hardware trials |
| Supabase/cloud image upload and frontend relay | Pending storage/authentication deployment contract |
| Repeated mission laps/home marker | Not implemented; current controller completes after configured final scan |

Fail a gate when evidence is missing. A passing simulator run does not justify running an unverified rover on an elevated perforated board.
