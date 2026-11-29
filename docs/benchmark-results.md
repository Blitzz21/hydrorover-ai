# Recorded results and limits

Research/development session: 2026-11-16, Asia/Singapore. Execution host: Windows 11 x64, AMD64 Family 23 Model 113, Python 3.12.14. No Raspberry Pi, ESP32 board, motor, camera or GNSS receiver was physically tested.

## Local trained-model execution

`evidence/local-model-smoke.json` records artifact identity, embedded class names/training metadata and two direct Ultralytics calls at 640 pixels. The second call took about 226 ms wall time; the first was about 7.78 seconds including first-use overhead. These were real CPU executions on the supplied photograph, without ground truth.

`evidence/pipeline-inference.json` records the application's 480-pixel path and 0.65 reporting threshold. The result is **uncertain**. Raw predicted labels are retained for review and are not asserted as true diseases.

`evidence/pipeline-benchmark.json` records one cold inference and five repeated warm inferences at 480 pixels:

| Measurement | Observed |
| --- | --- |
| Cold first prediction after model construction | about 1,819 ms |
| Warm runs | 146.75, 148.70, 148.14, 237.28, 164.83 ms |
| Warm median | 148.70 ms |
| Prediction exceptions in these five warm calls | 0/5 |
| Accuracy / per-class recall / mAP on independent data | Not measured |
| Runtime memory / target thermal behavior | Not measured |
| Raspberry Pi latency | Not measured |

The benchmark excludes model construction, image-file reading, camera exposure/settling, serial traffic and record writes. It includes adapter preprocessing and postprocessing. Five copies of one image cannot support a reliability or accuracy estimate. The CLI supports re-running it on the target device; record image size, package versions, operating system, cooling, power and concurrent services.

## Software/build evidence

- Final checks: **19 Python tests passed, 18 native controller scenarios passed, and the ESP32 firmware shell compiled successfully**. `evidence/verification-summary.json` summarizes these and the final actual-model/API simulation. Python reported one upstream TestClient deprecation warning.
- `evidence/python-tests.txt`: Python automated test output.
- `evidence/native-tests.txt`: portable C++ controller scenarios, compiled with Zig 0.15.2 using C++17 and warnings as errors.
- `evidence/esp32-build.txt`: actual PlatformIO ESP32 build. The compiled profile disables all hardware outputs and has no physical station itinerary. Build memory/flash figures apply only to this shell.
- `evidence/api-simulation.json`: created only after the actual local-model/API station workflow is executed; distinguishes simulated movement/capture from real model inference.

Use the evidence files' actual counts; do not convert software checks into physical-navigation success rates. GPIO, driver outputs, line/marker sensing, camera freshness, stopping distance, GNSS and end-to-end farm trials remain unverified.
