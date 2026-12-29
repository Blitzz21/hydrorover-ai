"""HydroRover AI on the rover (Raspberry Pi 5): photograph a lettuce, classify it, send the result.

One Pi Camera V2 sits on an SG90 pan servo. At each stop the rover turns the camera to each side it must check
(left, right or both), waits for it to settle, takes a photo and classifies it.

Needs model files exported by ml/scripts/export_onnx.py in MODEL_DIR (default ~/hydrorover/model):
    hydrorover_lettuce.onnx, model.json
Optional symptom detector from ml/scripts/train_detector.py (same folder): hydrorover_detector.onnx, detector.json.
When present, it runs only on photos the classifier finds sick or is unsure about, and adds boxes around the
sick spots. The classifier's answer stays the result for the plant.

Try it on any computer with a photo:
    python hydrorover_ai.py --image leaf.jpg
Classify and send to the dashboard (photo + result, kept offline if there is no signal):
    python hydrorover_ai.py --image leaf.jpg --send https://<your-site> --plant L-A01-03 --station S03
On the rover, take the photo with the Pi camera instead:
    python hydrorover_ai.py --camera --send https://<your-site> --plant L-A01-03 --station S03
Check both sides of a stop (servo turns left, photo, turns right, photo, back to centre):
    python hydrorover_ai.py --camera --sides both --send https://<your-site> --plant L-A01-03 --station S03
Test the servo alone (no camera, no model):
    python hydrorover_ai.py --servo-test

The rover's mission code imports this file and calls scan_stop() / report() at each stop.

Servo settings come from environment variables (defaults in brackets). The angles depend on how the servo is mounted:
check them on the real rover with --servo-test.
    HYDROROVER_PWM_CHIP      sysfs PWM chip number [first chip found]
    HYDROROVER_PWM_CHANNEL   PWM channel for GPIO18 [2]
    HYDROROVER_PAN_LEFT / _RIGHT / _CENTRE   angles in degrees [170 / 10 / 90]
    HYDROROVER_PAN_SETTLE    seconds to wait after a move before the photo [0.5]
"""
from __future__ import annotations

import argparse
import io
import json
import os
import sys
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

MODEL_DIR = Path(os.environ.get("HYDROROVER_MODEL_DIR", Path.home() / "hydrorover" / "model"))
QUEUE_DIR = Path(os.environ.get("HYDROROVER_QUEUE_DIR", Path.home() / "hydrorover" / "offline"))


@dataclass
class Result:
    condition: str          # model class, e.g. "downy_mildew"
    name: str               # display name, e.g. "Downy mildew"
    group: str              # healthy, fungal, bacterial, viral, pest_damage, ...
    confidence: float       # 0..1
    needs_review: bool      # True when the model is not sure: a person should check the photo
    top: list[dict] = field(default_factory=list)
    ms: float = 0.0         # inference time

    @property
    def healthy(self) -> bool:
        return self.condition == "healthy" and not self.needs_review


class LettuceClassifier:
    def __init__(self, model_dir: Path = MODEL_DIR, threads: int = 4):
        import onnxruntime as ort
        self.cfg = json.loads((model_dir / "model.json").read_text(encoding="utf-8"))
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads          # the Pi 5 has 4 cores
        self.session = ort.InferenceSession(str(model_dir / self.cfg["model"]), opts, providers=["CPUExecutionProvider"])
        self.classes = self.cfg["classes"]
        self.mean = np.array(self.cfg["mean"], dtype=np.float32).reshape(3, 1, 1)
        self.std = np.array(self.cfg["std"], dtype=np.float32).reshape(3, 1, 1)
        self.version = f"{self.cfg['arch']}·f1 {self.cfg.get('val_macro_f1', '?')}"

    def _prepare(self, img: Image.Image) -> np.ndarray:
        """Same as training: shorter side -> 256, centre crop 224, RGB, ImageNet normalisation."""
        img = ImageOps.exif_transpose(img).convert("RGB")
        r, c = self.cfg["resize"], self.cfg["center_crop"]
        s = r / min(img.size)
        img = img.resize((max(c, round(img.width * s)), max(c, round(img.height * s))), Image.BILINEAR)
        left, top = (img.width - c) // 2, (img.height - c) // 2
        img = img.crop((left, top, left + c, top + c))
        x = np.asarray(img, dtype=np.float32).transpose(2, 0, 1) / 255.0
        return ((x - self.mean) / self.std)[None].astype(np.float32)

    def classify(self, img: Image.Image) -> Result:
        t0 = time.perf_counter()
        logits = self.session.run(None, {"image": self._prepare(img)})[0][0]
        p = np.exp(logits - logits.max()); p /= p.sum()
        order = np.argsort(-p)
        best = self.classes[int(order[0])]
        conf = float(p[order[0]])
        return Result(condition=best["class"], name=best["name"], group=best["group"], confidence=conf,
                      needs_review=conf < float(self.cfg["review_below"]),
                      top=[{"condition": self.classes[int(i)]["class"], "confidence": round(float(p[i]), 4)} for i in order[:3]],
                      ms=(time.perf_counter() - t0) * 1000)


@dataclass
class Box:
    label: str
    confidence: float
    x: float; y: float; w: float; h: float      # top-left corner and size, as fractions of the photo

    def as_dict(self) -> dict:
        return {"label": self.label, "confidence": round(self.confidence, 4),
                "x": round(self.x, 4), "y": round(self.y, 4), "w": round(self.w, 4), "h": round(self.h, 4)}


class SymptomDetector:
    """RF-DETR Nano exported to ONNX: boxes around sick spots. Loaded only if detector.json exists."""

    def __init__(self, model_dir: Path = MODEL_DIR, threads: int = 4):
        import onnxruntime as ort
        self.cfg = json.loads((model_dir / "detector.json").read_text(encoding="utf-8"))
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        self.session = ort.InferenceSession(str(model_dir / "hydrorover_detector.onnx"), opts, providers=["CPUExecutionProvider"])
        self.input = self.session.get_inputs()[0].name
        size = self.cfg["input"]["size"]
        self.size = (size, size) if isinstance(size, int) else tuple(size)
        self.mean = np.array(self.cfg["input"]["mean"], dtype=np.float32).reshape(3, 1, 1)
        self.std = np.array(self.cfg["input"]["std"], dtype=np.float32).reshape(3, 1, 1)
        self.classes = self.cfg["classes"]
        self.threshold = float(self.cfg.get("threshold", 0.4))
        self.version = "RF-DETR Nano"

    @staticmethod
    def load(model_dir: Path) -> "SymptomDetector | None":
        return SymptomDetector(model_dir) if (model_dir / "detector.json").exists() else None

    def detect(self, img: Image.Image) -> list[Box]:
        img = ImageOps.exif_transpose(img).convert("RGB").resize((self.size[1], self.size[0]), Image.BILINEAR)
        x = (np.asarray(img, dtype=np.float32).transpose(2, 0, 1) / 255.0 - self.mean) / self.std
        out = {o.name: v for o, v in zip(self.session.get_outputs(), self.session.run(None, {self.input: x[None].astype(np.float32)}))}
        dets, logits = out.get("dets", next(iter(out.values())))[0], out.get("labels", list(out.values())[-1])[0]
        scores = 1.0 / (1.0 + np.exp(-logits))           # one sigmoid score per class
        boxes = []
        for (cx, cy, w, h), sc in zip(dets, scores):
            sc = sc[:len(self.classes)]                  # the model has one spare column past our classes
            k = int(np.argmax(sc)); conf = float(sc[k])
            if conf < self.threshold:
                continue
            x0, y0 = max(0.0, float(cx - w / 2)), max(0.0, float(cy - h / 2))
            boxes.append(Box(self.classes[k], conf, x0, y0, min(float(w), 1 - x0), min(float(h), 1 - y0)))
        boxes.sort(key=lambda b: -b.confidence)
        return boxes[:30]


class Camera:
    """The Pi Camera Module V2 (IMX219) through Picamera2. Kept open for a whole stop so each photo is quick."""
    def __init__(self):
        from picamera2 import Picamera2
        self.cam = Picamera2()
        self.cam.configure(self.cam.create_still_configuration(main={"size": (1640, 1232), "format": "RGB888"}))
        self.cam.start(); time.sleep(1.0)              # let exposure and white balance settle

    def still(self) -> Image.Image:
        return Image.fromarray(self.cam.capture_array()[..., ::-1])   # Picamera2's RGB888 is BGR in memory

    def close(self):
        self.cam.stop(); self.cam.close()

    def __enter__(self): return self
    def __exit__(self, *exc): self.close()


def capture() -> Image.Image:
    """One still from the Pi camera."""
    with Camera() as cam:
        return cam.still()


class PanServo:
    """SG90 pan servo on Pi 5 GPIO18, driven by hardware PWM through sysfs (50 Hz; software PWM makes it jitter).

    Needs the PWM overlay in /boot/firmware/config.txt, e.g.  dtoverlay=pwm-2chan,pin=18,func=2  [CONFIRM on the Pi]."""
    PERIOD_NS = 20_000_000                             # 50 Hz
    MIN_US, MAX_US = 500, 2400                         # SG90 pulse range for 0..180 degrees

    def __init__(self):
        env = os.environ.get
        self.channel = int(env("HYDROROVER_PWM_CHANNEL", "2"))
        self.angles = {"left": float(env("HYDROROVER_PAN_LEFT", "170")), "right": float(env("HYDROROVER_PAN_RIGHT", "10")),
                       "centre": float(env("HYDROROVER_PAN_CENTRE", "90"))}
        self.settle = float(env("HYDROROVER_PAN_SETTLE", "0.5"))
        root = Path(env("HYDROROVER_PWM_SYSFS", "/sys/class/pwm"))
        chip = env("HYDROROVER_PWM_CHIP")
        chips = [root / f"pwmchip{chip}"] if chip else sorted(root.glob("pwmchip*"))
        chips = [c for c in chips if c.exists() and int((c / "npwm").read_text()) > self.channel]
        if not chips:
            raise RuntimeError(f"No PWM chip with channel {self.channel} in {root}. Enable the PWM overlay for GPIO18 "
                               "and set HYDROROVER_PWM_CHIP / HYDROROVER_PWM_CHANNEL.")
        self.chip = chips[0]
        self.pwm = self.chip / f"pwm{self.channel}"
        if not self.pwm.exists():
            (self.chip / "export").write_text(str(self.channel))
            for _ in range(50):                        # udev needs a moment to create the files
                if (self.pwm / "period").exists(): break
                time.sleep(0.02)
        (self.pwm / "period").write_text(str(self.PERIOD_NS))      # period first: duty may never exceed it
        self.angle = None

    def to(self, angle: float):
        angle = max(0.0, min(180.0, angle))
        us = self.MIN_US + (self.MAX_US - self.MIN_US) * angle / 180.0
        (self.pwm / "duty_cycle").write_text(str(int(us * 1000)))
        (self.pwm / "enable").write_text("1")
        if angle != self.angle:
            time.sleep(self.settle)                    # let it stop moving: vibration blurs the photo
        self.angle = angle

    def look(self, side: str):
        self.to(self.angles[side])

    def close(self):
        """Back to centre, then stop the pulses so the servo doesn't buzz while the rover drives."""
        try:
            self.look("centre")
        finally:
            (self.pwm / "enable").write_text("0")

    def __enter__(self): return self
    def __exit__(self, *exc): self.close()


def sides_for(value: str) -> list[str]:
    v = value.strip().lower()
    return ["left", "right"] if v == "both" else [v] if v in ("left", "right") else []


def check(clf: "LettuceClassifier", det: "SymptomDetector | None", img: Image.Image) -> tuple[Result, list[Box]]:
    """Classify the photo; when it is not clearly healthy and a detector is installed, also box the sick spots."""
    res = clf.classify(img)
    boxes = det.detect(img) if det and not res.healthy else []
    # The two models disagree (classifier: healthy, detector would not have run) or boxes found nothing on a sick
    # photo: the classifier's answer stands, and an unsure result is already marked for review.
    return res, boxes


def scan_stop(clf: "LettuceClassifier", cam: Camera, pan: PanServo | None, sides: str,
              det: "SymptomDetector | None" = None) -> list[tuple[str, datetime, Image.Image, Result, list[Box]]]:
    """At one stop: for each side to check, turn the camera there, take a photo and check it.
    With pan=None (bench test without the servo) the camera does not move."""
    shots = []
    for side in sides_for(sides):
        if pan: pan.look(side)
        taken = datetime.now(timezone.utc)
        img = cam.still()
        shots.append((side, taken, img, *check(clf, det, img)))
    return shots


def payload(res: Result, plant: str, station: str, version: str, taken: datetime, side: str = "",
            boxes: list[Box] | None = None) -> dict:
    return {"plantId": plant, "station": station, "result": "Healthy" if res.healthy else "VisibleSymptoms",
            "boxes": [b.as_dict() for b in boxes or []],
            "confidence": round(res.confidence, 4), "condition": res.condition, "conditionName": res.name,
            "conditionGroup": res.group, "needsReview": res.needs_review, "modelVersion": version,
            "top": res.top, "capturedAt": taken.isoformat(), "side": side,
            "notes": (f"{side.capitalize()} side · " if side else "") + f"Inference {res.ms:.0f} ms on the rover"}


def report(dashboard: str, img: Image.Image, data: dict, api_key: str = "") -> bool:
    """Sends photo + result. With no Wi-Fi and no mobile data it queues both on the SD card; flush() sends them later."""
    import requests
    buf = io.BytesIO(); img.convert("RGB").save(buf, "JPEG", quality=90)
    try:
        r = requests.post(f"{dashboard.rstrip('/')}/api/detections/upload", files={"image": ("photo.jpg", buf.getvalue(), "image/jpeg")},
                          data={"data": json.dumps(data)}, headers={"X-Api-Key": api_key} if api_key else {}, timeout=15)
        r.raise_for_status()
        return True
    except requests.RequestException:
        QUEUE_DIR.mkdir(parents=True, exist_ok=True)
        name = f"{datetime.now(timezone.utc):%Y%m%d_%H%M%S}_{uuid.uuid4().hex[:6]}"
        (QUEUE_DIR / f"{name}.jpg").write_bytes(buf.getvalue())
        (QUEUE_DIR / f"{name}.json").write_text(json.dumps(data), encoding="utf-8")
        return False


def flush(dashboard: str, api_key: str = "", limit: int = 50) -> int:
    """Uploads queued detections, oldest first; deletes each only after the dashboard accepted it.

    One the dashboard refuses as invalid (400/413/422) moves to QUEUE_DIR/rejected, so it can't block the rest.
    """
    import requests
    sent = 0
    for meta in sorted(QUEUE_DIR.glob("*.json"))[:limit] if QUEUE_DIR.exists() else []:
        jpg = meta.with_suffix(".jpg")
        try:
            r = requests.post(f"{dashboard.rstrip('/')}/api/detections/upload", files={"image": ("photo.jpg", jpg.read_bytes(), "image/jpeg")},
                              data={"data": meta.read_text(encoding="utf-8")}, headers={"X-Api-Key": api_key} if api_key else {}, timeout=15)
            if r.status_code in (400, 413, 422):
                bad = QUEUE_DIR / "rejected"; bad.mkdir(exist_ok=True)
                meta.replace(bad / meta.name)
                if jpg.exists(): jpg.replace(bad / jpg.name)
                print(f"dashboard refused {meta.name} ({r.status_code}): moved to {bad}")
                continue
            r.raise_for_status()
        except (requests.RequestException, OSError):
            break                                     # still offline: try again later
        meta.unlink(); jpg.unlink(missing_ok=True); sent += 1
    return sent


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--image", type=Path); src.add_argument("--camera", action="store_true")
    src.add_argument("--servo-test", action="store_true", help="turn the camera left, right and back to centre, then stop")
    ap.add_argument("--sides", choices=["left", "right", "both"], help="with --camera: turn the servo to these sides and photograph each")
    ap.add_argument("--no-servo", action="store_true", help="with --sides: don't move the servo (bench test)")
    ap.add_argument("--model-dir", type=Path, default=MODEL_DIR)
    ap.add_argument("--no-detector", action="store_true", help="classify only, even if the symptom detector is installed")
    ap.add_argument("--send", metavar="DASHBOARD_URL"); ap.add_argument("--plant", default="L-TEST"); ap.add_argument("--station", default="S00")
    ap.add_argument("--api-key", default=os.environ.get("HYDROROVER_API_KEY", ""))
    a = ap.parse_args()

    if a.servo_test:
        with PanServo() as pan:
            print(f"servo on {pan.pwm}")
            for side in ("left", "right", "centre"):
                print(f"   {side}: {pan.angles[side]:.0f}°"); pan.look(side); time.sleep(1.0)
        return 0

    clf = LettuceClassifier(a.model_dir)
    det = None if a.no_detector else SymptomDetector.load(a.model_dir)
    version = clf.version + (f" + {det.version}" if det else "")
    if a.camera and a.sides:
        with Camera() as cam:
            if a.no_servo:
                shots = scan_stop(clf, cam, None, a.sides, det)
            else:
                with PanServo() as pan:
                    shots = scan_stop(clf, cam, pan, a.sides, det)
    else:
        img = capture() if a.camera else Image.open(a.image)
        shots = [("", datetime.now(timezone.utc), img, *check(clf, det, img))]

    sent_any = False
    for side, taken, img, res, boxes in shots:
        label = f"[{side}] " if side else ""
        print(f"{label}{res.name} ({res.group}) · {res.confidence:.1%}{' · NEEDS REVIEW' if res.needs_review else ''} · {res.ms:.0f} ms")
        for t in res.top: print(f"   {t['condition']:<32} {t['confidence']:.1%}")
        for b in boxes: print(f"   box: {b.label:<28} {b.confidence:.0%}  at x {b.x:.2f} y {b.y:.2f} w {b.w:.2f} h {b.h:.2f}")
        if a.send:
            ok = report(a.send, img, payload(res, a.plant, a.station, version, taken, side, boxes), a.api_key)
            sent_any |= ok
            print("   sent to the dashboard" if ok else f"   no connection: saved to {QUEUE_DIR} for later")
    if a.send and sent_any:
        print(f"also sent {flush(a.send, a.api_key)} queued result(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
