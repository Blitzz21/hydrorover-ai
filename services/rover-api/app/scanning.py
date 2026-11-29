import hashlib
import shutil
import threading
import uuid
from pathlib import Path

from .ai import interpret, read_image, timed_prediction
from .contracts import Outcome, ScanRecord, StationEvent, utcnow


class Scanner:
    def __init__(self, model, camera, store, image_root: Path, gps, threshold=0.65):
        if not 0 <= threshold <= 1:
            raise ValueError("Confidence threshold must be between zero and one")
        self.model, self.camera, self.store = model, camera, store
        self.image_root, self.gps, self.threshold = image_root, gps, threshold
        self.lock = threading.Lock()

    def scan(self, event: StationEvent):
        # One scan/camera pipeline at a time; database keys survive Pi restarts.
        with self.lock:
            return [self._record(event, side, lambda path, side=side: self.camera.capture(side, path),
                                 self.camera.simulated) for side in ("left", "right")]

    def _record(self, event, side, capture, simulated, run_inference=True, capture_time_unknown=False):
        cached = self.store.get(event.mission_id, event.station_id, event.visit, side)
        if cached:
            return cached
        fix = self.gps.snapshot()
        record = ScanRecord(mission_id=event.mission_id, station_id=event.station_id,
            visit=event.visit, camera_side=side, outcome=Outcome.CAPTURE_FAILURE,
            model_id=self.model.model_id, model_version=self.model.version,
            simulated=self.model.simulated or simulated,
            gps_latitude=fix.latitude, gps_longitude=fix.longitude, gps_fix_valid=fix.valid)
        directory = self.image_root / event.mission_id / f"{event.station_id}-{event.visit}"
        directory.mkdir(parents=True, exist_ok=True)
        destination = directory / f"{side}.jpg"
        try:
            capture(destination)
            record.captured_at = None if capture_time_unknown else utcnow()
            if destination.is_file():
                record.image_path = str(destination)
                record.image_sha256 = hashlib.sha256(destination.read_bytes()).hexdigest()
            image = read_image(destination)
        except Exception as exc:
            record.error = f"capture:{type(exc).__name__}"
        else:
            record.outcome = Outcome.UNCERTAIN
            if run_inference:
                try:
                    record.predictions, record.inference_time_ms = timed_prediction(self.model, image)
                    record.outcome, best = interpret(record.predictions, self.threshold)
                    if best:
                        record.predicted_class, record.confidence = best.label, best.confidence
                except Exception as exc:
                    record.outcome = Outcome.INFERENCE_FAILURE
                    record.error = f"inference:{type(exc).__name__}"
        self.store.save(record)
        return record

    def infer_existing(self, source: Path, side="left"):
        event = StationEvent(boot_id="manual", mission_id="manual-" + uuid.uuid4().hex,
            station_id="manual", visit=1, state="WAITING_FOR_SCAN", motors_enabled=False)
        with self.lock:
            return self._record(event, side, lambda path: shutil.copyfile(source, path), simulated=False,
                                capture_time_unknown=True)

    def capture_test(self, side):
        event = StationEvent(boot_id="manual", mission_id="capture-" + uuid.uuid4().hex,
            station_id="manual", visit=1, state="WAITING_FOR_SCAN", motors_enabled=False)
        with self.lock:
            return self._record(event, side, lambda path: self.camera.capture(side, path),
                                self.camera.simulated, run_inference=False)
