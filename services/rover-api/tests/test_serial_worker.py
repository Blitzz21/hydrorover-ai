import json
import queue
import threading
import time

from app.link import USBLink


class SerialFixture:
    """A byte-stream peer, not a firmware/physics substitute."""
    drop_first = True
    instances = []

    def __init__(self, *args, **kwargs):
        self.incoming = queue.Queue()
        self.received = []
        self.start = time.monotonic()
        self.last_seq = 0
        self.state = "IDLE"
        self.dropped = False
        SerialFixture.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        pass

    def message(self, **extra):
        return dict(version=1, type="event", boot_id="boot", uptime_ms=int((time.monotonic()-self.start)*1000),
                    last_seq=self.last_seq, state=self.state, motors_enabled=False, hardware_ready=False, **extra)

    def write(self, data):
        command = json.loads(data)
        if command["type"] == "status_request":
            self.incoming.put(json.dumps(self.message()).encode()+b"\n")
            return
        self.received.append(command)
        if self.drop_first and not self.dropped:
            self.dropped = True
            return
        self.last_seq = command["seq"]
        response = self.message()
        response.update(type="ack", command_id=command["command_id"], seq=command["seq"], ok=True, code="OK")
        self.incoming.put(json.dumps(response).encode()+b"\n")

    def read(self, count):
        try:
            return self.incoming.get(timeout=0.01)
        except queue.Empty:
            return b""


def test_retransmits_identical_command_and_heartbeats_during_slow_work(monkeypatch):
    import serial
    monkeypatch.setattr(serial, "Serial", SerialFixture)
    link = USBLink("fixture")
    link.start()
    deadline = time.monotonic()+2
    while not link.snapshot()["connected"] and time.monotonic() < deadline:
        time.sleep(0.01)
    assert link.snapshot()["connected"]
    ack = link.command("GET_STATUS")
    assert ack["ok"]
    # Simulate an unrelated slow scan on the calling thread.
    time.sleep(0.5)
    link.close()
    received = SerialFixture.instances[-1].received
    assert received[0] == received[1]
    assert sum(c["command"] == "HEARTBEAT" for c in received) >= 3
    assert not any(c["command"] in {"START_MISSION", "CONTINUE", "RESUME_MISSION"} for c in received)
