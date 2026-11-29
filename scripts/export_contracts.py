"""Regenerate reviewable wire schemas and OpenAPI without hardware or secrets."""
import json
from pathlib import Path

from app.api import create_app
from app.contracts import Command, ScanRecord, StationEvent


def main():
    root = Path("shared/schemas")
    root.mkdir(parents=True, exist_ok=True)
    for name, model in (("command", Command), ("scan-record", ScanRecord), ("station-event", StationEvent)):
        schema = model.model_json_schema()
        if name == "command":
            # Serial peers transmit the complete canonical object, including defaults.
            schema["required"] = list(schema["properties"])
        (root / f"{name}.schema.json").write_text(json.dumps(schema, indent=2), encoding="utf-8")
    # Runtime factory defaults to a mock model and simulated link; lifespan is not started.
    import os
    for key in ("HYDRO_SERIAL_PORT", "HYDRO_GPS_PORT"):
        os.environ.pop(key, None)
    os.environ["HYDRO_MODEL_BACKEND"] = "mock"
    os.environ["HYDRO_CAMERA_BACKEND"] = "file"
    app = create_app(token="schema-export-only-placeholder")
    Path("shared/openapi.json").write_text(json.dumps(app.openapi(), indent=2), encoding="utf-8")
    app.state.coordinator.scanner.store.close()


if __name__ == "__main__":
    main()
