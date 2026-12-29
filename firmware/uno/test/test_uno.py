"""Runs the Uno firmware on this computer (sim.cpp + shim/) and checks it against the Pi's serial protocol.

    python firmware/uno/test/test_uno.py          (or: pytest firmware/uno/test)

Needs a C++ compiler: g++/clang++ on PATH, or `pip install ziglang` (used as `python -m ziglang c++`).
The commands are built exactly like services/rover-api (field order, compact JSON, uuid4 hex ids, 500 ms lease).
This tests logic only; motors, sensors and timing still need the bench checks in firmware/uno/README.md.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATIONS = 3


def build() -> Path:
    exe = Path(tempfile.gettempdir()) / ("hydrorover_uno_sim" + (".exe" if sys.platform == "win32" else ""))
    cxx = next(([c] for c in ("g++", "clang++") if shutil.which(c)), [sys.executable, "-m", "ziglang", "c++"])
    subprocess.run([*cxx, "-std=c++17", "-O1", "-Wall", f"-I{HERE / 'shim'}", f"-DSTATION_COUNT={STATIONS}",
                    "-DHARDWARE_READY=1", str(HERE / "sim.cpp"), "-o", str(exe)], check=True)
    return exe


class Rover:
    """The simulated Uno plus a minimal Pi: tracks boot id, last sequence and uptime like services/rover-api."""

    def __init__(self, exe: Path):
        self.p = subprocess.Popen([str(exe)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
        self.status: dict = {}
        self.events: list[dict] = []
        self.step("RUN 60")  # the boot message is sent from the loop

    def step(self, line: str) -> list[str]:
        self.p.stdin.write(line + "\n"); self.p.stdin.flush()
        out = []
        while (r := self.p.stdout.readline().rstrip("\n")) != ".":
            if not r:
                raise RuntimeError("simulator stopped")
            out.append(r)
            if r.startswith("> "):
                msg = json.loads(r[2:])            # every message must be valid JSON
                check_message(msg)
                self.status = msg
                self.events.append(msg)
        return out

    def run(self, ms: int, heartbeat=True):
        """Advance time; like the Pi, send a heartbeat every 200 ms."""
        while ms > 0:
            if heartbeat:
                ack = self.command("HEARTBEAT")
                assert ack["ok"], ack
            self.step(f"RUN {min(ms, 200)}")
            ms -= 200

    def wire(self, op: str, **params) -> dict:
        s = self.status
        return {"version": 1, "type": "command", "command": op, "command_id": uuid.uuid4().hex,
                "boot_id": s["boot_id"], "seq": s["last_seq"] + 1, "expires_at_ms": (s["uptime_ms"] + 500) & 0xFFFFFFFF,
                "mission_id": params.get("mission_id", ""), "station_id": params.get("station_id", ""),
                "visit": params.get("visit", 0), "speed": params.get("speed", 0.2)}

    def send(self, data: str) -> dict | None:
        self.events.clear()
        self.step("SEND " + data)
        self.step("RUN 80")                         # time for the ack to drain at 115200 baud
        acks = [m for m in self.events if m["type"] == "ack"]
        return acks[-1] if acks else None

    def command(self, op: str, **params) -> dict:
        ack = self.send(json.dumps(self.wire(op, **params), separators=(",", ":")))
        assert ack is not None, f"no ack for {op}"
        return ack

    def pwm(self) -> tuple[int, int]:
        l, r = (int(x) for x in self.step("PWM")[0].split()[1:])
        return l, r

    def latest_status(self) -> dict:
        self.events.clear()
        self.step("RUN 260")
        return [m for m in self.events if m["type"] == "event"][-1]


def check_message(m: dict):
    """The same checks services/rover-api/app/link.py applies before it accepts a message."""
    assert m["version"] == 1 and m["type"] in {"event", "ack"}
    assert isinstance(m["boot_id"], str) and isinstance(m["uptime_ms"], int) and isinstance(m["last_seq"], int)
    assert isinstance(m["motors_enabled"], bool) and isinstance(m["hardware_ready"], bool)
    assert len(json.dumps(m)) < 2048


def test_all():
    exe = build()

    # ---- boot and framing ----
    r = Rover(exe)
    boot = r.status
    assert boot["state"] == "IDLE" and boot["motors_enabled"] is False and boot["last_seq"] == 0
    assert r.pwm() == (0, 0)
    r.events.clear(); r.step('SEND {"version":1,"type":"status_request"}'); r.step("RUN 60")
    assert any(m["type"] == "event" for m in r.events), "status_request gets a status"
    for bad in ['not json', '{"version":1,"type":"command"}', '{"version":1,"type":"status_request","x":1}',
                '{"version":1,"type":"status_request","n":{"a":1}}', "x" * 600]:
        assert r.send(bad) is None, f"malformed input must get no answer: {bad[:40]}"
    big = r.wire("HEARTBEAT", mission_id="m" * 64, station_id="s" * 64)
    big["command_id"] = "c" * 64
    assert r.send(json.dumps(big, separators=(",", ":")))["ok"], "longest command the schema allows fits"

    # ---- sequence, retries, deadlines ----
    hb = json.dumps(r.wire("HEARTBEAT"), separators=(",", ":"))
    first = r.send(hb); again = r.send(hb)
    assert first["ok"] and not first["duplicate"] and again["duplicate"] and again["ok"], "a retry is answered, not re-run"
    w = json.loads(hb); w["seq"] += 5
    assert r.send(json.dumps(w, separators=(",", ":")))["code"] == "COMMAND_ID_COLLISION"
    w = r.wire("HEARTBEAT"); w["seq"] = r.status["last_seq"]
    assert r.send(json.dumps(w, separators=(",", ":")))["code"] == "STALE_SEQUENCE"
    w = r.wire("HEARTBEAT"); w["expires_at_ms"] = r.status["uptime_ms"] - 10
    assert r.send(json.dumps(w, separators=(",", ":")))["code"] == "EXPIRED_OR_BAD_DEADLINE"
    w = r.wire("HEARTBEAT"); w["boot_id"] = "other"
    assert r.send(json.dumps(w, separators=(",", ":")))["code"] == "WRONG_BOOT"

    # ---- a full mission over 3 markers ----
    r.step("RUN 1200")                               # heartbeat goes stale
    assert r.command("START_MISSION", mission_id="m1")["code"] == "NOT_READY", "no start without a fresh heartbeat"
    r.run(200)
    assert r.command("START_MISSION", mission_id="m1")["ok"]
    r.run(200)
    l, rr = r.pwm()
    assert l > 0 and rr > 0 and r.status["motors_enabled"], "moving on the line"
    r.step(f"LINE {0b110}"); r.run(200)
    l, rr = r.pwm()
    assert l < rr, "line to the left: the left wheel slows"
    r.step(f"LINE {0b011}"); r.run(200)
    l, rr = r.pwm()
    assert rr < l, "line to the right: the right wheel slows"
    r.step(f"LINE {0b010}"); r.run(200)

    for n in range(1, STATIONS + 1):
        r.step(f"LINE {0b111}"); r.run(400)
        s = r.latest_status()
        assert s["state"] == "WAITING_FOR_SCAN" and s["event"] == "STATION_REACHED", s["state"]
        assert s["station_id"] == f"S{n}" and s["visit"] == n and r.pwm() == (0, 0)
        assert r.command("CONTINUE", mission_id="m1", station_id="S9", visit=n)["code"] == "WRONG_STATION"
        ack = r.command("CONTINUE", mission_id="m1", station_id=f"S{n}", visit=n)
        assert ack["ok"], ack
        if n < STATIONS:
            r.run(200)
            assert r.pwm()[0] > 0, "drives straight off the marker"
            r.step(f"LINE {0b010}"); r.run(400)
    assert r.latest_status()["state"] == "MISSION_COMPLETE" and r.pwm() == (0, 0)

    # ---- obstacle, line lost, lost Pi, E-stop ----
    r.step(f"LINE {0b010}")
    r.run(200)
    ack = r.command("START_MISSION", mission_id="m2"); assert ack["ok"], ack["code"]
    r.run(200)
    r.step("DIST 10 100 100"); r.run(200)
    assert r.latest_status()["state"] == "OBSTACLE_STOP" and r.pwm() == (0, 0)
    r.step("DIST 100 100 100"); r.run(200)
    assert r.command("RESUME_MISSION", mission_id="m2")["code"] == "NOT_READY", "must stay clear for 1 s first"
    r.run(1000)
    assert r.command("RESUME_MISSION", mission_id="m2")["ok"]
    r.run(200)
    assert r.pwm()[0] > 0

    r.step("LINE 0"); r.step("RUN 12")              # within one 10 ms control tick
    assert r.pwm() == (0, 0), "motors stop on the first lost reading"
    r.run(400)
    assert r.latest_status()["state"] == "LINE_LOST"
    assert r.command("STOP_MISSION", mission_id="m2")["ok"]

    r.step(f"LINE {0b010}"); r.run(200)
    assert r.command("START_MISSION", mission_id="m3")["ok"]
    r.run(200)
    r.step("RUN 1300")                               # the Pi goes silent
    assert r.latest_status()["state"] == "FAULT" and r.pwm() == (0, 0)
    r.run(200)
    assert r.command("STOP_MISSION", mission_id="m3")["ok"]

    r.step("DIST -1 100 100"); r.run(600)
    assert r.command("START_MISSION", mission_id="m4")["code"] == "NOT_READY", "no start without a front reading"
    r.step("DIST 100 100 100"); r.run(200)

    assert r.command("START_MISSION", mission_id="m5")["ok"]
    r.run(200)
    r.step("BATT 0"); r.step("RUN 30")
    assert r.pwm() == (0, 0)
    r.step("BATT 7.4"); r.run(200)
    s = r.latest_status()
    assert s["state"] == "EMERGENCY_STOP", "the E-stop stays latched after power returns"
    assert r.command("STOP_MISSION", mission_id="m5")["code"] == "ESTOP_LATCHED"
    assert r.command("START_MISSION", mission_id="m6")["code"] == "ESTOP_LATCHED"

    r.p.stdin.close(); r.p.wait(5)
    print("Uno firmware: all checks passed")


if __name__ == "__main__":
    test_all()
