"""Offline catch-up test for hydrorover_sync.py, against a fake dashboard on this computer (no real data is sent).

    python rover/ai/test_sync.py        (or: pytest rover/ai)

Checks: live status is sent; with the dashboard unreachable, events and GPS are saved instead; when it is back,
status goes first, then the saved GPS/events (with their original times), then queued photos; nothing is deleted
until the dashboard accepts it; a photo the dashboard refuses as invalid doesn't block the rest.
"""
import json
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import hydrorover_sync as hs


class FakeDashboard:
    def __init__(self):
        self.calls, self.fail_backlog, self.refuse_detection = [], 0, False
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a): pass

            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                assert self.headers.get("X-Api-Key") == "test-key"
                path = self.path
                if path == "/api/rover/backlog" and outer.fail_backlog:
                    outer.fail_backlog -= 1; self.send_response(500); self.end_headers(); return
                if path == "/api/detections/upload" and outer.refuse_detection:
                    outer.refuse_detection = False; self.send_response(400); self.end_headers(); return
                outer.calls.append((path, json.loads(body) if path.startswith("/api/rover/") else body))
                self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
                self.wfile.write(b'{"commands":[]}')

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown(); self.server.server_close()


class FakeRover(hs.RoverStatus):
    def __init__(self):
        super().__init__("", ""); self.snap = None

    def set(self, state, station="", lat=None, battery=7.9):
        self.snap = {"rover": {"connected": True, "state": state, "station_id": station, "obstacle_m": 0.42, "line_mask": 2, "battery_v": battery},
                     "gps": {"valid": lat is not None, "latitude": lat, "longitude": 121.24 if lat is not None else None}}

    def read(self):
        return self.snap


def test_offline_catch_up():
    tmp = Path(tempfile.mkdtemp())
    queue = tmp / "queue"; queue.mkdir()
    dash = FakeDashboard()
    rover = FakeRover(); rover.set("LINE_FOLLOWING", lat=14.1694)
    log = hs.OfflineLog(tmp / "backlog.db")
    sync = hs.Sync(dash.url, "test-key", rover, log, queue, link=lambda: ("wifi", 80))

    # 1. online: real readings go out, nothing made up
    assert sync.tick()
    path, t = dash.calls[-1]
    assert path == "/api/rover/telemetry"
    assert t["status"] == "moving" and t["lineSensors"] == 2 and t["obstacleCm"] == 42 and t["link"] == "wifi"
    assert t["latitude"] == 14.1694 and t["gpsFix"] is True and t["backlog"] == 0 and 70 < t["batteryPercent"] < 80
    assert "speedMps" not in t and "headingDeg" not in t, "readings the rover doesn't have are left out"

    # 2. internet down: the rover keeps working; events and GPS are saved on the SD card
    dead = dash.url
    dash.close()
    sync.base = dead
    rover.set("OBSTACLE_STOP", "S3", lat=14.1695)
    assert not sync.tick()
    rover.set("LINE_LOST", "S3", lat=14.1696, battery=6.6); sync.last_gps = -1e9
    assert not sync.tick()
    (queue / "20261230_010000_aaaaaa.json").write_text(json.dumps({"plantId": "L-1", "station": "S3"}))
    (queue / "20261230_010000_aaaaaa.jpg").write_bytes(b"\xff\xd8photo")
    gps, evs = log.oldest()
    assert len(gps) == 2 and [e[1] for e in evs] == ["Rover stopped for an obstacle", "Line lost", "Battery low"]
    assert all(e[4].endswith("Z") for e in evs), "events keep the time they happened"

    # 3. internet back, but the dashboard fails the backlog once: nothing is deleted
    dash2 = FakeDashboard(); dash2.fail_backlog = 1
    sync.base = dash2.url
    assert sync.tick()
    assert dash2.calls[0][0] == "/api/rover/telemetry", "live status goes first"
    assert dash2.calls[0][1]["backlog"] == 6, "2 GPS + 3 events + 1 photo waiting"
    assert log.count() == 5, "kept after the failed upload"
    assert [c[0] for c in dash2.calls] == ["/api/rover/telemetry"], "photos wait until the older GPS/events are in"

    # 4. next round: status, then GPS + events, then the photo; the store empties
    dash2.calls.clear()
    assert sync.tick()
    order = [c[0] for c in dash2.calls]
    assert order == ["/api/rover/telemetry", "/api/rover/backlog", "/api/detections/upload"], order
    body = dash2.calls[1][1]
    assert len(body["gps"]) == 2 and body["gps"][0]["latitude"] == 14.1695
    assert [e["title"] for e in body["events"]] == ["Rover stopped for an obstacle", "Line lost", "Battery low"]
    assert body["events"][0]["message"].endswith("at S3")
    assert log.count() == 0 and not list(queue.glob("*.json"))

    # 5. a photo the dashboard refuses as invalid moves aside; the next one still goes through
    for n in ("b", "c"):
        (queue / f"20261230_02000{n}_x.json").write_text("{}"); (queue / f"20261230_02000{n}_x.jpg").write_bytes(b"x")
    dash2.refuse_detection = True; dash2.calls.clear()
    assert sync.tick()
    assert [c[0] for c in dash2.calls].count("/api/detections/upload") == 1
    assert len(list((queue / "rejected").glob("*.json"))) == 1 and not list(queue.glob("*.json"))
    dash2.close()


if __name__ == "__main__":
    test_offline_catch_up()
    print("sync: all checks passed")
