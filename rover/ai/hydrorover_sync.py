"""HydroRover sync: keeps the dashboard up to date, and catches up by itself after the rover was offline.

Runs on the Raspberry Pi 5 as a background service (hydrorover-sync.service). Every 1 s on Wi-Fi (3 s on mobile data):

1. Reads the rover's live status from the local rover API (services/rover-api: Uno state, sensors, GPS).
2. Sends it to the dashboard as telemetry (POST /api/rover/telemetry). Status always goes first, so the dashboard
   shows the right state as soon as the rover reconnects.
3. Only then uploads what was saved while offline, oldest first: GPS points and events (POST /api/rover/backlog),
   then photos + AI results that hydrorover_ai.report() queued (POST /api/detections/upload).

With no Wi-Fi and no mobile data, it saves events (path blocked, line lost, E-stop, low battery, mission complete…)
and a GPS point every 10 s to an SQLite file on the SD card. Nothing is deleted until the dashboard has accepted it.

It sends only what the rover really measured. A reading the rover doesn't have is left out, and the dashboard shows
"No data" for it.

Settings (environment variables; keep the keys in ~/hydrorover/sync.env, never in git):
    HYDROROVER_DASHBOARD   dashboard address, e.g. https://hydrorover-ai.vercel.app       (required)
    HYDROROVER_API_KEY     the farm's rover key (dashboard → Settings → Rover key)          (required)
    ROVER_API_URL          local rover API [http://127.0.0.1:8000]; "off" to send link status only
    HYDRO_API_TOKEN        the local rover API's bearer token
    HYDROROVER_OFFLINE_DB  offline store [~/hydrorover/offline/backlog.db]
    HYDROROVER_BATTERY_EMPTY_V / _FULL_V   motor-pack voltage for 0% / 100% [6.4 / 8.4, a 2S Li-ion pack]

Run by hand:  python hydrorover_sync.py            Check once and exit:  python hydrorover_sync.py --once
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
OFFLINE_DB = Path(os.environ.get("HYDROROVER_OFFLINE_DB", Path.home() / "hydrorover" / "offline" / "backlog.db"))
GPS_EVERY_S = 10          # one saved GPS point per 10 s while offline (about 8,600 a day)
BACKLOG_GPS, BACKLOG_EVENTS = 500, 100   # per request, as the protocol allows
DETECTIONS_PER_TICK = 3   # queued photos per tick, so live status keeps flowing during a long catch-up
LOW_BATTERY = 20


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


# ───────────────────────── offline store ─────────────────────────

class OfflineLog:
    """GPS points and events saved on the SD card while the rover has no signal. Safe to use from several processes."""

    def __init__(self, path: Path = OFFLINE_DB):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, timeout=10, isolation_level=None)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("CREATE TABLE IF NOT EXISTS gps (id INTEGER PRIMARY KEY, latitude REAL, longitude REAL, at TEXT)")
        self.db.execute("CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, title TEXT, message TEXT, severity TEXT, at TEXT)")

    def add_gps(self, lat: float, lon: float, at: str | None = None):
        self.db.execute("INSERT INTO gps (latitude, longitude, at) VALUES (?, ?, ?)", (lat, lon, at or now_iso()))

    def add_event(self, title: str, message: str = "", severity: str = "Info", at: str | None = None):
        self.db.execute("INSERT INTO events (title, message, severity, at) VALUES (?, ?, ?, ?)", (title, message, severity, at or now_iso()))

    def count(self) -> int:
        return sum(self.db.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("gps", "events"))

    def oldest(self):
        gps = self.db.execute("SELECT id, latitude, longitude, at FROM gps ORDER BY id LIMIT ?", (BACKLOG_GPS,)).fetchall()
        evs = self.db.execute("SELECT id, title, message, severity, at FROM events ORDER BY id LIMIT ?", (BACKLOG_EVENTS,)).fetchall()
        return gps, evs

    def remove(self, gps_ids: list[int], event_ids: list[int]):
        for table, ids in (("gps", gps_ids), ("events", event_ids)):
            if ids:
                self.db.execute(f"DELETE FROM {table} WHERE id IN ({','.join('?' * len(ids))})", ids)


def queued_detections(queue_dir: Path) -> int:
    return len(list(queue_dir.glob("*.json"))) if queue_dir.exists() else 0


# ───────────────────────── what the rover measured ─────────────────────────

class RoverStatus:
    """Live status from the local rover API (services/rover-api GET /telemetry). None when it can't be read."""

    def __init__(self, url: str, token: str):
        self.url, self.token = url.rstrip("/"), token

    def read(self) -> dict | None:
        if not self.url or self.url == "off":
            return None
        try:
            r = requests.get(f"{self.url}/telemetry", headers={"Authorization": f"Bearer {self.token}"}, timeout=0.8)
            r.raise_for_status()
            return r.json()
        except (requests.RequestException, ValueError):
            return None


MOVING = {"LINE_FOLLOWING"}
SCANNING = {"STATION_REACHED", "WAITING_FOR_SCAN"}
STATE_EVENTS = {   # Uno state entered → event for the dashboard log (Critical also raises an alert)
    "OBSTACLE_STOP": ("Rover stopped for an obstacle", "Something is in front of the rover", "Warning"),
    "LINE_LOST": ("Line lost", "The rover lost the guide line and stopped", "Warning"),
    "EMERGENCY_STOP": ("Emergency stop", "The E-stop switch was pressed; the motors are cut", "Critical"),
    "FAULT": ("Rover fault", "The controller stopped the rover", "Critical"),
    "MISSION_COMPLETE": ("Mission complete", "The rover reached its last stop", "Info"),
}


def battery_percent(volts) -> float | None:
    if not isinstance(volts, (int, float)) or volts != volts or volts <= 1:   # NaN, missing, or the E-stop cut
        return None
    empty = float(os.environ.get("HYDROROVER_BATTERY_EMPTY_V", 6.4)); full = float(os.environ.get("HYDROROVER_BATTERY_FULL_V", 8.4))
    return round(min(100.0, max(0.0, (volts - empty) * 100 / (full - empty))), 1)


def telemetry_fields(snap: dict | None) -> dict:
    """Maps the rover API's snapshot to dashboard telemetry. Leaves out everything the rover didn't report."""
    if not snap:
        return {}
    rover, gps, t = snap.get("rover") or {}, snap.get("gps") or {}, {}
    if rover.get("connected"):
        state = rover.get("state", "")
        t["status"] = "moving" if state in MOVING else "scanning" if state in SCANNING else "idle"
        t["emergencyStop"] = state == "EMERGENCY_STOP"
        if rover.get("station_id"): t["currentStop"] = rover["station_id"]
        if isinstance(rover.get("obstacle_m"), (int, float)):
            t["obstacleCm"] = round(rover["obstacle_m"] * 100); t["obstacleDetected"] = state == "OBSTACLE_STOP"
        if isinstance(rover.get("line_mask"), int): t["lineSensors"] = rover["line_mask"]
        pct = battery_percent(rover.get("battery_v"))
        if pct is not None: t["batteryPercent"] = pct
    if gps.get("valid") and gps.get("latitude") is not None and gps.get("longitude") is not None:
        t.update(latitude=gps["latitude"], longitude=gps["longitude"], gpsFix=True)
    elif "valid" in gps:
        t["gpsFix"] = False
    return t


class EventWatch:
    """Turns changes in the rover's state into dashboard events, once per change."""

    def __init__(self):
        self.state, self.low = None, False

    def check(self, snap: dict | None) -> list[dict]:
        rover = (snap or {}).get("rover") or {}
        if not rover.get("connected"):
            return []
        out, state = [], rover.get("state")
        if state != self.state:
            if self.state is not None and state in STATE_EVENTS:
                title, msg, sev = STATE_EVENTS[state]
                where = f" at {rover['station_id']}" if rover.get("station_id") else ""
                out.append({"title": title, "message": msg + where, "severity": sev, "at": now_iso()})
            self.state = state
        pct = battery_percent(rover.get("battery_v"))
        if pct is not None:
            if pct < LOW_BATTERY and not self.low:
                out.append({"title": "Battery low", "message": f"Motor battery at {pct:.0f}%", "severity": "Warning", "at": now_iso()})
            self.low = pct < LOW_BATTERY + 5 if self.low else pct < LOW_BATTERY   # 5% band so it doesn't repeat
        return out


# ───────────────────────── which link is up ─────────────────────────

def current_link() -> tuple[str, int | None]:
    """("wifi" | "cellular" | "", signal %) from the Linux default route. Empty on other systems."""
    try:
        rows = Path("/proc/net/route").read_text().splitlines()[1:]
        routes = sorted((int(c[6]), c[0]) for c in (r.split() for r in rows) if len(c) > 7 and c[1] == "00000000")
    except OSError:
        return "", None
    if not routes:
        return "", None
    iface = routes[0][1]
    if iface.startswith(("wlan", "wlp")):
        try:
            for line in Path("/proc/net/wireless").read_text().splitlines()[2:]:
                name, rest = line.split(":", 1)
                if name.strip() == iface:
                    return "wifi", min(100, max(0, round(float(rest.split()[1].rstrip(".")) * 100 / 70)))
        except (OSError, ValueError, IndexError):
            pass
        return "wifi", None
    if iface.startswith(("wwan", "ppp", "usb", "enx", "cdc")):
        return "cellular", None
    return "", None


# ───────────────────────── the sync loop ─────────────────────────

class Sync:
    def __init__(self, dashboard: str, api_key: str, status: RoverStatus, log: OfflineLog, queue_dir: Path,
                 link=current_link, session: requests.Session | None = None):
        self.base, self.status, self.log, self.queue_dir, self.link = dashboard.rstrip("/"), status, log, queue_dir, link
        self.http = session or requests.Session()
        self.http.headers["X-Api-Key"] = api_key
        self.online, self.last_gps = False, 0.0
        self.watch = EventWatch()

    def tick(self) -> bool:
        """One round. Returns True when the dashboard was reached."""
        snap = self.status.read()
        events = self.watch.check(snap)
        t = telemetry_fields(snap)
        link, signal = self.link()
        if link: t["link"] = link
        if signal is not None: t["signalPercent"] = signal
        t["backlog"] = self.log.count() + queued_detections(self.queue_dir)
        if events: t["events"] = [{k: e[k] for k in ("title", "message", "severity")} for e in events]

        try:   # 1. live status first
            r = self.http.post(f"{self.base}/api/rover/telemetry", json=t, timeout=5)
            r.raise_for_status()
        except requests.RequestException:
            if self.online: print(f"{now_iso()} offline: saving events and GPS to {self.log.path}", flush=True)
            self.online = False
            for e in events: self.log.add_event(e["title"], e["message"], e["severity"], e["at"])
            if "latitude" in t and time.monotonic() - self.last_gps >= GPS_EVERY_S:
                self.log.add_gps(t["latitude"], t["longitude"]); self.last_gps = time.monotonic()
            return False

        if not self.online: print(f"{now_iso()} dashboard reached" + (f", {t['backlog']} saved item(s) to upload" if t["backlog"] else ""), flush=True)
        self.online = True
        if self.upload_backlog():   # 2. then GPS points and events saved offline
            self.upload_detections()  # 3. then queued photos + AI results, once the older backlog is in
        return True

    def upload_backlog(self) -> bool:
        """True once every saved GPS point and event is uploaded."""
        while True:
            gps, evs = self.log.oldest()
            if not gps and not evs:
                return True
            body = {"gps": [{"latitude": la, "longitude": lo, "at": at} for _, la, lo, at in gps],
                    "events": [{"title": ti, "message": m, "severity": s, "at": at} for _, ti, m, s, at in evs]}
            try:
                r = self.http.post(f"{self.base}/api/rover/backlog", json=body, timeout=15)
                r.raise_for_status()
            except requests.RequestException:
                return False    # try again next tick; nothing was deleted
            self.log.remove([g[0] for g in gps], [e[0] for e in evs])
            print(f"{now_iso()} uploaded {len(gps)} GPS point(s) and {len(evs)} event(s) saved offline", flush=True)

    def upload_detections(self):
        if not queued_detections(self.queue_dir):
            return
        sys.path.insert(0, str(HERE))
        import hydrorover_ai
        hydrorover_ai.QUEUE_DIR = self.queue_dir
        n = hydrorover_ai.flush(self.base, self.http.headers["X-Api-Key"], limit=DETECTIONS_PER_TICK)
        if n: print(f"{now_iso()} uploaded {n} photo(s) and AI result(s) saved offline", flush=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--once", action="store_true", help="one round, then exit (exit code 0 = dashboard reached)")
    a = ap.parse_args()
    dashboard, key = os.environ.get("HYDROROVER_DASHBOARD", ""), os.environ.get("HYDROROVER_API_KEY", "")
    if not dashboard or not key:
        print("Set HYDROROVER_DASHBOARD and HYDROROVER_API_KEY (see the top of this file).", file=sys.stderr)
        return 2
    queue = Path(os.environ.get("HYDROROVER_QUEUE_DIR", Path.home() / "hydrorover" / "offline"))
    sync = Sync(dashboard, key, RoverStatus(os.environ.get("ROVER_API_URL", "http://127.0.0.1:8000"), os.environ.get("HYDRO_API_TOKEN", "")),
                OfflineLog(), queue)
    if a.once:
        return 0 if sync.tick() else 1
    print(f"{now_iso()} HydroRover sync started → {dashboard}", flush=True)
    while True:
        started = time.monotonic()
        sync.tick()
        interval = 3.0 if sync.link()[0] == "cellular" else 1.0
        time.sleep(max(0.0, interval - (time.monotonic() - started)))


if __name__ == "__main__":
    sys.exit(main())
