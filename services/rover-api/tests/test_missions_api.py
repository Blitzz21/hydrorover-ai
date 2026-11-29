import pytest
from fastapi.testclient import TestClient

from app.ai import MockModel
from app.api import create_app
from app.contracts import Outcome
from app.link import LinkError, SimulatedLink
from app.missions import MissionCoordinator
from test_pipeline import pipeline


def queued_station(coordinator):
    coordinator.link.inject_station("S1", 1)
    message = coordinator.link.events.get_nowait()
    coordinator.station(message)
    return message


def test_station_duplicate_scans_once_and_continue_once(pipeline):
    coordinator = MissionCoordinator(SimulatedLink(), pipeline)
    coordinator.start_mission()
    message = queued_station(coordinator)
    coordinator.station(message)
    coordinator.start_workers()
    coordinator.queue.join()
    coordinator.close()
    assert pipeline.model.calls == 2
    assert len([op for op, _ in coordinator.link.sent if op == "CONTINUE"]) == 1
    assert len(pipeline.store.list()) == 2


@pytest.mark.parametrize("interruption", ["pause", "fault", "stop_then_start"])
def test_interruption_during_inference_cannot_authorize_departure(pipeline, interruption):
    coordinator = MissionCoordinator(SimulatedLink(), pipeline)
    coordinator.start_mission()
    queued_station(coordinator)
    def interrupt():
        if interruption == "pause":
            if coordinator.active:
                coordinator.control("PAUSE_MISSION")
        elif interruption == "fault":
            coordinator.link.status.update(state="EMERGENCY_STOP", motors_enabled=False)
        elif coordinator.active:
            coordinator.control("STOP_MISSION")
            with pytest.raises(LinkError):
                coordinator.start_mission()
    pipeline.model.callback = interrupt
    coordinator.start_workers()
    coordinator.queue.join()
    coordinator.close()
    assert not any(op == "CONTINUE" for op, _ in coordinator.link.sent)
    assert not coordinator.link.status["motors_enabled"]


def test_stale_station_is_not_captured_while_rover_is_moving(pipeline):
    coordinator = MissionCoordinator(SimulatedLink(), pipeline)
    coordinator.start_mission()
    message = {**coordinator.link.snapshot(), "station_id": "S1", "visit": 1,
               "state": "WAITING_FOR_SCAN", "motors_enabled": False}
    coordinator.station(message)
    assert coordinator.queue.empty() and pipeline.model.calls == 0


def test_uncertain_scan_requires_explicit_acceptance(pipeline):
    pipeline.model = MockModel()
    coordinator = MissionCoordinator(SimulatedLink(), pipeline)
    coordinator.start_mission()
    queued_station(coordinator)
    coordinator.start_workers()
    coordinator.queue.join()
    assert coordinator.link.status["state"] == "WAITING_FOR_SCAN"
    assert all(r.outcome == Outcome.UNCERTAIN for r in pipeline.store.list())
    with pytest.raises(LinkError):
        coordinator.continue_after_scan()
    coordinator.continue_after_scan(accept_uncertain=True)
    coordinator.close()
    assert coordinator.link.status["state"] == "LINE_FOLLOWING"


def test_api_authentication_and_simulated_mission(pipeline):
    token = "test-token-at-least-16-characters"
    coordinator = MissionCoordinator(SimulatedLink(), pipeline)
    app = create_app(coordinator, token)
    with TestClient(app) as client:
        assert client.get("/health").status_code == 401
        assert client.post("/missions/start").status_code == 401
        client.headers["Authorization"] = "Bearer " + token
        assert client.get("/health").json()["rover"]["simulated"]
        assert client.get("/openapi.json").status_code == 200
        assert client.get("/docs").status_code == 200
        assert client.post("/camera/test", json={}).status_code == 200
        assert client.post("/missions/start").status_code == 200
        assert client.post("/camera/test", json={}).status_code == 409
        assert client.post("/missions/start").status_code == 409
        assert client.post("/missions/pause").status_code == 200
        assert client.post("/scan/continue", json={}).status_code == 409
        assert client.post("/missions/stop").status_code == 200


def test_real_link_cannot_start_with_mock_components(pipeline):
    link = SimulatedLink()
    link.simulated = False
    link.status["hardware_ready"] = True
    coordinator = MissionCoordinator(link, pipeline)
    with pytest.raises(LinkError, match="Real movement"):
        coordinator.start_mission()


def test_file_inference_cannot_read_outside_inbox_and_image_requires_auth(pipeline, tmp_path, monkeypatch):
    inbox = tmp_path / "inbox"
    inbox.mkdir()
    import shutil
    shutil.copyfile(pipeline.camera.files["left"], inbox / "leaf.jpg")
    monkeypatch.setenv("HYDRO_IMAGE_INPUT_DIR", str(inbox))
    token = "test-token-at-least-16-characters"
    app = create_app(MissionCoordinator(SimulatedLink(), pipeline), token)
    with TestClient(app) as client:
        client.headers["Authorization"] = "Bearer " + token
        assert client.post("/inference", json={"filename": "../lettuce.jpg"}).status_code == 400
        response = client.post("/inference", json={"filename": "leaf.jpg"})
        assert response.status_code == 200
        record = response.json()
        url = f"/scans/{record['mission_id']}/manual/1/left/image"
        assert client.get(url).content == (inbox / "leaf.jpg").read_bytes()
        del client.headers["Authorization"]
        assert client.get(url).status_code == 401
