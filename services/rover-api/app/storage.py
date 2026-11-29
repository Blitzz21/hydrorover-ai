import sqlite3
import threading
from pathlib import Path

from .contracts import ScanRecord


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.connection = sqlite3.connect(path, check_same_thread=False)
        self.connection.execute("PRAGMA journal_mode=WAL")
        self.connection.execute("""CREATE TABLE IF NOT EXISTS scans (
            mission TEXT, station TEXT, visit INTEGER, side TEXT, record TEXT,
            PRIMARY KEY (mission, station, visit, side))""")
        self.connection.commit()
        self._lock = threading.RLock()

    def get(self, mission, station, visit, side):
        with self._lock:
            row = self.connection.execute("SELECT record FROM scans WHERE mission=? AND station=? AND visit=? AND side=?",
                                          (mission, station, visit, side)).fetchone()
        return ScanRecord.model_validate_json(row[0]) if row else None

    def save(self, record: ScanRecord):
        with self._lock, self.connection:
            self.connection.execute("INSERT OR IGNORE INTO scans VALUES (?, ?, ?, ?, ?)", (
                record.mission_id, record.station_id, record.visit, record.camera_side, record.model_dump_json()))

    def list(self, mission: str | None = None):
        with self._lock:
            if mission:
                rows = self.connection.execute("SELECT record FROM scans WHERE mission=? ORDER BY rowid", (mission,)).fetchall()
            else:
                rows = self.connection.execute("SELECT record FROM scans ORDER BY rowid DESC LIMIT 200").fetchall()
        return [ScanRecord.model_validate_json(row[0]) for row in rows]

    def close(self):
        with self._lock:
            self.connection.close()
