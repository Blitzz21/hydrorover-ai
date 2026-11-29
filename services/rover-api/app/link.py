"""USB worker owns framing, command ordering, retransmission and heartbeats.

Inference never runs on this thread. Opening/reopening a port never resumes a mission.
"""
import json
import queue
import threading
import time
import uuid

from .contracts import Command


class LinkError(RuntimeError):
    pass


class USBLink:
    simulated = False

    def __init__(self, port: str, heartbeat_seconds=0.2):
        self.port, self.heartbeat_seconds = port, heartbeat_seconds
        self.lock = threading.RLock()
        self.status = {"state": "DISCONNECTED", "hardware_ready": False}
        self.observed = 0.0
        self.commands = queue.PriorityQueue(maxsize=32)
        self.events = queue.Queue(maxsize=64)
        self.stop_event = threading.Event()
        self.thread = None
        self.failure = None

    def start(self):
        self.thread = threading.Thread(target=self._run, name="usb-heartbeat", daemon=True)
        self.thread.start()

    def snapshot(self):
        with self.lock:
            return {**self.status, "connected": time.monotonic() - self.observed < 0.8 and self.failure is None,
                    "simulated": False}

    def command(self, command, **params):
        if not self.snapshot()["connected"]:
            raise LinkError("Serial state is unavailable or stale")
        event, result = threading.Event(), {}
        try:
            priority = 0 if command == "STOP_MISSION" else 1 if command == "PAUSE_MISSION" else 10
            self.commands.put_nowait((priority, time.monotonic_ns(), command, params, event, result))
        except queue.Full:
            raise LinkError("Serial command queue is full") from None
        if not event.wait(1.5):
            # A queued command has an enqueue deadline too; it must not run later.
            result["cancelled"] = True
            raise LinkError("Command acknowledgment timed out; inspect current rover state")
        if "error" in result:
            raise LinkError(result["error"])
        if not result["ack"]["ok"]:
            raise LinkError("ESP32 rejected command: " + result["ack"].get("code", "UNKNOWN"))
        return result["ack"]

    def _run(self):
        import serial
        pending = None
        buffer, discard = bytearray(), False
        next_heartbeat = 0.0
        try:
            with serial.Serial(self.port, 115200, timeout=0.01, write_timeout=0.1) as device:
                device.write(b'{"version":1,"type":"status_request"}\n')
                while not self.stop_event.is_set():
                    now = time.monotonic()
                    for byte in device.read(1024):
                        if byte != 10:
                            if not discard:
                                buffer.append(byte)
                                if len(buffer) > 2048:
                                    discard = True
                                    buffer.clear()
                            continue
                        raw = bytes(buffer)
                        buffer.clear()
                        was_discarded, discard = discard, False
                        if was_discarded:
                            continue
                        try:
                            message = json.loads(raw)
                            if (not isinstance(message, dict) or message.get("version") != 1 or
                                message.get("type") not in {"event", "ack"} or
                                not isinstance(message.get("boot_id"), str) or
                                not isinstance(message.get("uptime_ms"), int) or
                                not isinstance(message.get("last_seq"), int) or
                                not isinstance(message.get("motors_enabled"), bool)):
                                continue
                        except (ValueError, UnicodeError):
                            continue
                        with self.lock:
                            previous_boot = self.status.get("boot_id")
                            self.status, self.observed = message, now
                        if previous_boot and previous_boot != message["boot_id"]:
                            raise LinkError("ESP32 rebooted; reconnect and start a fresh mission")
                        if pending and message.get("type") == "ack" and message.get("command_id") == pending["wire"]["command_id"]:
                            pending["result"]["ack"] = message
                            pending["event"].set()
                            pending = None
                        if message.get("type") == "event":
                            try:
                                self.events.put_nowait(message)
                            except queue.Full:
                                # Fail closed: stopping heartbeats makes the ESP32 latch a fault.
                                raise LinkError("Telemetry consumer is stalled") from None
                    if pending:
                        if now > pending["deadline"]:
                            raise LinkError("Serial acknowledgment timeout")
                        if now - pending["sent"] > 0.15:
                            device.write(pending["bytes"])
                            pending["sent"] = now
                        continue
                    snapshot = self.snapshot()
                    if not snapshot["connected"]:
                        continue
                    if now >= next_heartbeat:
                        operation, params, event, result = "HEARTBEAT", {}, threading.Event(), {}
                        next_heartbeat = now + self.heartbeat_seconds
                    else:
                        try:
                            _, _, operation, params, event, result = self.commands.get_nowait()
                        except queue.Empty:
                            continue
                        if result.get("cancelled"):
                            continue
                    with self.lock:
                        uptime = (self.status["uptime_ms"] + int((now-self.observed)*1000)) & 0xFFFFFFFF
                        wire = Command(command=operation, command_id=uuid.uuid4().hex,
                            boot_id=self.status["boot_id"], seq=self.status["last_seq"]+1,
                            expires_at_ms=(uptime+500) & 0xFFFFFFFF, **params).model_dump()
                    data = (json.dumps(wire, separators=(",", ":")) + "\n").encode()
                    device.write(data)
                    pending = {"wire": wire, "bytes": data, "sent": now, "deadline": now+0.45,
                               "event": event, "result": result}
        except Exception as exc:
            self.failure = type(exc).__name__ + ": serial connection stopped"
        finally:
            if pending:
                pending["result"]["error"] = "Serial connection failed; command outcome is unknown"
                pending["event"].set()
            while True:
                try:
                    _, _, _, _, event, result = self.commands.get_nowait()
                    result["error"] = "Serial disconnected"
                    event.set()
                except queue.Empty:
                    break

    def close(self):
        self.stop_event.set()
        if self.thread:
            self.thread.join(timeout=2)


class SimulatedLink:
    """Integration test fixture only. It does not simulate physical steering."""
    simulated = True

    def __init__(self):
        self.events = queue.Queue()
        self.status = dict(boot_id="sim-boot", state="IDLE", motors_enabled=False,
                           mission_id="", station_id="", visit=0, connected=True,
                           hardware_ready=False, simulated=True)
        self.sent = []
        self.lock = threading.RLock()

    def start(self):
        pass

    def snapshot(self):
        with self.lock:
            return dict(self.status)

    def command(self, operation, **params):
        with self.lock:
            state = self.status["state"]
            if operation == "START_MISSION" and state in {"IDLE", "MISSION_COMPLETE"}:
                self.status.update(state="LINE_FOLLOWING", mission_id=params["mission_id"], motors_enabled=True)
            elif operation == "STOP_MISSION" and state != "EMERGENCY_STOP":
                self.status.update(state="IDLE", mission_id="", motors_enabled=False)
            elif operation == "PAUSE_MISSION" and state in {"LINE_FOLLOWING", "WAITING_FOR_SCAN"}:
                self.resume_state = state
                self.status.update(state="PAUSED", motors_enabled=False)
            elif operation == "RESUME_MISSION" and state == "PAUSED":
                self.status.update(state=self.resume_state, motors_enabled=self.resume_state == "LINE_FOLLOWING")
            elif (operation == "CONTINUE" and state == "WAITING_FOR_SCAN" and
                  all(params.get(k) == self.status[k] for k in ("mission_id", "station_id", "visit"))):
                self.status.update(state="LINE_FOLLOWING", motors_enabled=True)
            elif operation not in {"GET_STATUS", "HEARTBEAT"}:
                raise LinkError("Rejected simulated state transition")
            self.sent.append((operation, params))
            return {"ok": True, **self.status}

    def inject_station(self, station_id, visit):
        with self.lock:
            if self.status["state"] != "LINE_FOLLOWING":
                raise LinkError("Simulator must be following a line before a station")
            self.status.update(state="WAITING_FOR_SCAN", station_id=station_id, visit=visit, motors_enabled=False)
            self.events.put({"type": "event", "event": "STATION_REACHED", **self.status})

    def close(self):
        pass
