import hashlib
from pathlib import Path

import pytest
from PIL import Image

from app.ai import MockModel, interpret, read_image
from app.camera import FileCamera
from app.contracts import GPSFix, Outcome, Prediction, StationEvent
from app.gps import GPSProvider
from app.scanning import Scanner
from app.storage import Store


class HealthyModel:
    model_id = "test-fixture"
    version = "1"
    simulated = True
    calls = 0
    callback = None

    def predict(self, image):
        self.calls += 1
        if self.callback:
            self.callback()
        return [Prediction(label="healthy", confidence=0.9)]


@pytest.fixture
def pipeline(tmp_path):
    source = tmp_path / "lettuce.jpg"
    Image.new("RGB", (32, 32), "green").save(source)
    store = Store(tmp_path / "scans.db")
    scanner = Scanner(HealthyModel(), FileCamera(source, source), store, tmp_path / "images", GPSProvider())
    yield scanner
    store.close()


def event():
    return StationEvent(boot_id="sim-boot", mission_id="M1", station_id="S1", visit=1,
                        state="WAITING_FOR_SCAN", motors_enabled=False)


def test_no_box_low_confidence_and_unknown_label_are_uncertain():
    for predictions in ([], [Prediction(label="healthy", confidence=0.4)], [Prediction(label="tomato", confidence=0.99)]):
        assert interpret(predictions)[0] == Outcome.UNCERTAIN
    outcome, best = interpret([Prediction(label="healthy", confidence=0.99), Prediction(label="Bacterial", confidence=0.8)])
    assert outcome == Outcome.SYMPTOMS and best.label == "Bacterial"


def test_preserves_original_and_deduplicates_across_store_reopen(pipeline):
    records = pipeline.scan(event())
    assert len(records) == 2 and pipeline.model.calls == 2
    for record in records:
        assert record.plant_id is None and record.simulated
        assert hashlib.sha256(Path(record.image_path).read_bytes()).hexdigest() == record.image_sha256
    database = pipeline.store.connection.execute("PRAGMA database_list").fetchone()[2]
    pipeline.store.close()
    pipeline.store = Store(Path(database))
    assert pipeline.scan(event()) == records
    assert pipeline.model.calls == 2
    pipeline.store.close()
    # Fixture teardown may close sqlite connections repeatedly.


def test_capture_and_inference_failures_are_distinct(pipeline):
    pipeline.camera.files["left"] = Path("missing-test-image.jpg")
    def fail():
        raise RuntimeError("secret should not be stored")
    pipeline.model.callback = fail
    records = pipeline.scan(event())
    assert [r.outcome for r in records] == [Outcome.CAPTURE_FAILURE, Outcome.INFERENCE_FAILURE]
    assert "secret" not in records[1].model_dump_json()
    assert records[1].image_path and records[1].plant_id is None


def test_image_and_gps_validation(tmp_path):
    file = tmp_path / "invalid.jpg"
    file.write_text("not an image")
    with pytest.raises(Exception):
        read_image(file)
    with pytest.raises(ValueError):
        GPSFix(valid=True, latitude=7, longitude=125)
    assert GPSProvider().snapshot().latitude is None


def test_gps_checksum_fix_and_expiry():
    gps = GPSProvider(max_age_seconds=1)
    gps.feed("$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47")
    assert gps.snapshot().valid
    gps.updated -= 2
    assert not gps.snapshot().valid and gps.snapshot().latitude is None
    gps.feed("$GPGGA,broken*00")
    assert not gps.snapshot().valid


def test_path_and_stopped_state_validation():
    data = event().model_dump()
    data["station_id"] = "../escape"
    with pytest.raises(ValueError):
        StationEvent(**data)


def test_existing_file_records_once_without_faking_second_camera(pipeline):
    record = pipeline.infer_existing(pipeline.camera.files["left"], "right")
    assert record.camera_side == "right" and record.outcome == Outcome.HEALTHY
    assert record.captured_at is None and record.recorded_at is not None
    assert len(pipeline.store.list()) == 1 and pipeline.model.calls == 1
    data = event().model_dump()
    data["motors_enabled"] = True
    with pytest.raises(ValueError):
        StationEvent(**data)
