import queue
import threading
import uuid

from .contracts import Outcome, StationEvent
from .link import LinkError


class MissionCoordinator:
    def __init__(self, link, scanner, stop_on_uncertain=True):
        self.link, self.scanner = link, scanner
        self.stop_on_uncertain = stop_on_uncertain
        self.lock = threading.RLock()
        self.active = False
        self.mission_id = None
        self.epoch = 0
        self.hold_reason = None
        self.maintenance = False
        self.scan_in_progress = False
        self.seen = set()
        self.queue = queue.Queue(maxsize=16)
        self.stopping = threading.Event()
        self.threads = []

    def start_workers(self):
        for name, target in (("telemetry", self._events), ("station-scans", self._scans)):
            thread = threading.Thread(target=target, name=name, daemon=True)
            thread.start()
            self.threads.append(thread)

    def status(self):
        with self.lock:
            return {"mission_id": self.mission_id, "active": self.active,
                    "hold_reason": self.hold_reason, "rover": self.link.snapshot()}

    def start_mission(self):
        with self.lock:
            if self.active or self.maintenance or self.scan_in_progress:
                raise LinkError("A mission or manual camera operation is already active")
            snapshot = self.link.snapshot()
            if not self.link.simulated and (not snapshot.get("hardware_ready") or
               self.scanner.model.simulated or self.scanner.camera.simulated):
                raise LinkError("Real movement requires a verified board profile, camera and model")
            mission_id = uuid.uuid4().hex
            self.link.command("START_MISSION", mission_id=mission_id)
            self.mission_id, self.active = mission_id, True
            self.epoch += 1
            self.hold_reason = None
            return self.status()

    def control(self, operation):
        with self.lock:
            if self.maintenance and operation == "RESUME_MISSION":
                raise LinkError("Manual camera operation must finish before resuming")
            self.epoch += 1  # invalidate authorization held by any in-flight scan
            if operation in {"STOP_MISSION", "PAUSE_MISSION"}:
                self.active = False
            result = self.link.command(operation, mission_id=self.mission_id or "")
            if operation == "RESUME_MISSION":
                self.active = True
            return result

    def capture_test(self, side):
        with self.lock:
            snapshot = self.link.snapshot()
            if (self.active or self.maintenance or not snapshot.get("connected") or
                snapshot.get("motors_enabled") is not False or
                snapshot.get("state") not in {"IDLE", "PAUSED", "MISSION_COMPLETE"}):
                raise LinkError("Test capture requires a stopped rover and no active mission")
            self.maintenance = True
        try:
            return self.scanner.capture_test(side)
        finally:
            with self.lock:
                self.maintenance = False

    def station(self, message):
        try:
            event = StationEvent.model_validate({k: message[k] for k in StationEvent.model_fields})
        except (ValueError, KeyError):
            return
        with self.lock:
            snapshot = self.link.snapshot()
            if (not self.active or event.mission_id != self.mission_id or
                event.boot_id != snapshot.get("boot_id") or not self._waiting(event, snapshot)):
                return
            key = (event.boot_id, event.mission_id, event.station_id, event.visit)
            if key in self.seen:
                return
            self.seen.add(key)
            try:
                self.queue.put_nowait((event, self.epoch))
            except queue.Full:
                self.active = False
                self.hold_reason = "Scan queue is full"
                self.link.command("PAUSE_MISSION", mission_id=self.mission_id)

    @staticmethod
    def _waiting(event, snapshot):
        return (snapshot.get("connected") and snapshot.get("state") == "WAITING_FOR_SCAN" and
                snapshot.get("motors_enabled") is False and
                all(getattr(event, key) == snapshot.get(key) for key in ("boot_id", "mission_id", "station_id", "visit")))

    def _events(self):
        while not self.stopping.is_set():
            try:
                message = self.link.events.get(timeout=0.1)
            except queue.Empty:
                if self.active and not self.link.snapshot().get("connected"):
                    with self.lock:
                        self.active = False
                        self.epoch += 1
                        self.hold_reason = "Serial state lost; explicit restart required"
                continue
            if message.get("state") in {"FAULT", "EMERGENCY_STOP", "LINE_LOST", "OBSTACLE_STOP", "MISSION_COMPLETE"}:
                with self.lock:
                    snapshot = self.link.snapshot()
                    if message.get("mission_id") == self.mission_id and message.get("boot_id") == snapshot.get("boot_id"):
                        self.active = False
                        self.epoch += 1
                        self.hold_reason = message["state"]
            if message.get("event") == "STATION_REACHED":
                self.station(message)

    def _scans(self):
        while not self.stopping.is_set():
            try:
                event, epoch = self.queue.get(timeout=0.1)
            except queue.Empty:
                continue
            try:
                with self.lock:
                    if epoch != self.epoch or not self.active or not self._waiting(event, self.link.snapshot()):
                        continue
                    self.scan_in_progress = True
                self.scanner.scan(event)
                with self.lock:
                    if epoch == self.epoch and self.active:
                        self.continue_after_scan(accept_uncertain=not self.stop_on_uncertain)
            except Exception as exc:
                with self.lock:
                    self.hold_reason = str(exc) if isinstance(exc, LinkError) else "Station processing failed"
            finally:
                with self.lock:
                    self.scan_in_progress = False
                self.queue.task_done()

    def continue_after_scan(self, accept_uncertain=False):
        with self.lock:
            snapshot = self.link.snapshot()
            if (not self.active or not snapshot.get("connected") or snapshot.get("state") != "WAITING_FOR_SCAN"
                or snapshot.get("motors_enabled") is not False or snapshot.get("mission_id") != self.mission_id):
                raise LinkError("Rover must be safely waiting in the active mission")
            records = [self.scanner.store.get(self.mission_id, snapshot["station_id"], snapshot["visit"], side)
                       for side in ("left", "right")]
            if any(record is None or record.outcome in {Outcome.CAPTURE_FAILURE, Outcome.INFERENCE_FAILURE} for record in records):
                raise LinkError("Both camera scans must complete successfully")
            if not accept_uncertain and any(record.outcome == Outcome.UNCERTAIN for record in records):
                raise LinkError("Uncertain scan held for operator review")
            result = self.link.command("CONTINUE", mission_id=self.mission_id,
                                       station_id=snapshot["station_id"], visit=snapshot["visit"])
            self.hold_reason = None
            return result

    def close(self):
        with self.lock:
            self.active = False
            self.epoch += 1
        self.stopping.set()
        for thread in self.threads:
            thread.join(timeout=2)
