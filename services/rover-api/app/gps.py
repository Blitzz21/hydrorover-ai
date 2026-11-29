"""Optional NMEA receiver adapter; stale or absent readings produce no coordinates."""
import threading
import time

from .contracts import GPSFix, utcnow


class GPSProvider:
    def __init__(self, max_age_seconds=5.0):
        self.max_age = max_age_seconds
        self.fix = GPSFix()
        self.updated = 0.0
        self.lock = threading.Lock()

    def feed(self, sentence: str):
        import pynmea2
        try:
            message = pynmea2.parse(sentence, check=True)
            # GGA provides explicit fix quality. Ignore unrelated sentences.
            if message.sentence_type != "GGA":
                return
            valid = int(message.gps_qual or 0) > 0 and bool(message.lat and message.lon)
            fix = GPSFix(latitude=message.latitude if valid else None,
                         longitude=message.longitude if valid else None,
                         valid=valid, observed_at=utcnow())
        except (ValueError, TypeError, pynmea2.ParseError):
            fix = GPSFix()
        with self.lock:
            self.fix, self.updated = fix, time.monotonic()

    def snapshot(self):
        with self.lock:
            if time.monotonic() - self.updated > self.max_age:
                return GPSFix()
            return self.fix.model_copy()


class NMEAReceiver(GPSProvider):
    def __init__(self, port, baudrate=9600, max_age_seconds=5.0):
        super().__init__(max_age_seconds)
        self.port, self.baudrate = port, baudrate
        self.stopping = threading.Event()
        self.thread = None

    def start(self):
        self.thread = threading.Thread(target=self._run, name="gps-reader", daemon=True)
        self.thread.start()

    def _run(self):
        import serial
        try:
            with serial.Serial(self.port, self.baudrate, timeout=0.2) as receiver:
                while not self.stopping.is_set():
                    line = receiver.read_until(b"\n", size=256)
                    if line.endswith(b"\n"):
                        self.feed(line.decode("ascii", errors="replace").strip())
        except (OSError, serial.SerialException):
            with self.lock:
                self.fix = GPSFix()

    def close(self):
        self.stopping.set()
        if self.thread:
            self.thread.join(timeout=1)
