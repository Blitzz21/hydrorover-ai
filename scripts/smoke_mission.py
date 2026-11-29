"""Real local model + file camera + simulated movement through the HTTP contract."""
import hashlib
import json
import secrets
import time
import uuid
from pathlib import Path

from fastapi.testclient import TestClient

from app.ai import UltralyticsModel
from app.api import create_app
from app.camera import FileCamera
from app.gps import GPSProvider
from app.link import SimulatedLink
from app.missions import MissionCoordinator
from app.scanning import Scanner
from app.storage import Store


def main():
    source = Path("docs/820552296_1837474557426235_305959623964092689_n.jpg")
    manifest = json.loads(Path("models/manifest.json").read_text())
    model = UltralyticsModel(Path(manifest["local_path"]), manifest["id"], manifest["revision"])
    root = Path("build") / ("api-smoke-" + uuid.uuid4().hex)
    store = Store(root / "scans.sqlite3")
    scanner = Scanner(model, FileCamera(source, source), store, root / "images", GPSProvider())
    coordinator = MissionCoordinator(SimulatedLink(), scanner)
    token = secrets.token_urlsafe(32)
    try:
        with TestClient(create_app(coordinator, token)) as client:
            client.headers["Authorization"] = "Bearer " + token
            assert client.post("/missions/start").status_code == 200
            assert client.post("/simulation/station", json={"station_id": "S1", "visit": 1}).status_code == 200
            deadline = time.monotonic() + 30
            records = []
            while len(records) < 2 and time.monotonic() < deadline:
                records = client.get("/scans").json()
                time.sleep(0.05)
            assert len(records) == 2, "Station scan did not finish within 30 seconds"
            coordinator.queue.join()
            assert all(record["outcome"] == "uncertain" for record in records)
            held = client.get("/health").json()
            assert held["rover"]["state"] == "WAITING_FOR_SCAN"
            assert client.post("/scan/continue", json={}).status_code == 409
            approved = client.post("/scan/continue", json={"accept_uncertain": True})
            assert approved.status_code == 200
            assert client.post("/missions/stop").status_code == 200
            report = {
                "movement": "simulated; no hardware connected",
                "capture": "file adapter copying the supplied photo; not live cameras",
                "inference": "actual pretrained YOLOv8m checkpoint on Windows CPU",
                "model_id": model.model_id, "revision": model.version,
                "source_image_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
                "scan_count": len(records), "sides": sorted(record["camera_side"] for record in records),
                "outcomes": [record["outcome"] for record in records],
                "plant_ids": [record["plant_id"] for record in records],
                "gps_fix_valid": [record["gps_fix_valid"] for record in records],
                "inference_times_ms": [record["inference_time_ms"] for record in records],
                "uncertainty_held_movement": True, "explicit_review_continued_simulation": True,
                "validation": False
            }
            Path("docs/evidence/api-simulation.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
            print(json.dumps(report, indent=2))
    finally:
        store.close()


if __name__ == "__main__":
    main()
