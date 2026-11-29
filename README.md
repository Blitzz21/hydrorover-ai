# HydroRover AI — prototype implementation

Working local pretrained-model inference, Pi service interfaces and a tested portable navigation controller are implemented. This is **not yet a validated physical rover**. The ESP32 hardware adapter deliberately has no GPIO assignments or itinerary.

- [Model findings and conditional recommendation](docs/model-research.md)
- [Architecture and implementation order](docs/architecture.md)
- [Tray risks, hardware gates and thesis inconsistencies](docs/hardware-requirements.md)
- [Runnable setup and commands](docs/setup-guide.md)
- [Transfer to Raspberry Pi and flash ESP32](docs/device-deployment.md)
- [USB serial contract](docs/serial-protocol.md), [JSON schemas](shared/schemas), [OpenAPI](shared/openapi.json)
- [Test plan and unfinished work](docs/test-plan.md)
- [Measured results and evidence](docs/benchmark-results.md)

The downloaded research checkpoint runs locally but has five symptom classes and **no healthy class**. Candidate A's YOLO11n listing is the preferred next model experiment; its authenticated inference and local export have not been demonstrated. Do not treat missing detections as healthy or symptom labels as confirmed pathogen diagnoses.

The red annotation in the supplied image identifies the proposed route. Deployment follows a black reflectance strip. GPS supplies nullable metadata; station/visit IDs identify scan locations. Measure wheel support, turning space and deck capacity before authorizing tray movement.
