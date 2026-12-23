"""HydroRover AI on the rover (Raspberry Pi 5): photograph a lettuce, classify it, send the result.

Needs model files exported by ml/scripts/export_onnx.py in MODEL_DIR (default ~/hydrorover/model):
    hydrorover_lettuce.onnx, model.json

Try it on any computer with a photo:
    python hydrorover_ai.py --image leaf.jpg
Classify and send to the dashboard (photo + result, kept offline if there is no signal):
    python hydrorover_ai.py --image leaf.jpg --send http://<dashboard>:5080 --plant L-A01-03 --station S03
On the rover, take the photo with the Pi camera instead:
    python hydrorover_ai.py --camera --send http://<dashboard>:5080 --plant L-A01-03 --station S03

The rover's mission code imports this file and calls classify() / report() at each stop.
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


def capture() -> Image.Image:
    """One still from the Pi Camera Module V2 (IMX219) with Picamera2."""
    from picamera2 import Picamera2
    cam = Picamera2()
    cam.configure(cam.create_still_configuration(main={"size": (1640, 1232), "format": "RGB888"}))
    cam.start(); time.sleep(1.0)                      # let exposure and white balance settle
    frame = cam.capture_array(); cam.stop(); cam.close()
    return Image.fromarray(frame[..., ::-1])          # Picamera2's RGB888 is BGR in memory


def payload(res: Result, plant: str, station: str, version: str, taken: datetime) -> dict:
    return {"plantId": plant, "station": station, "result": "Healthy" if res.healthy else "VisibleSymptoms",
            "confidence": round(res.confidence, 4), "condition": res.condition, "conditionName": res.name,
            "conditionGroup": res.group, "needsReview": res.needs_review, "modelVersion": version,
            "top": res.top, "capturedAt": taken.isoformat(),
            "notes": f"Inference {res.ms:.0f} ms on the rover"}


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
    """Uploads queued detections, oldest first; deletes each only after the dashboard accepted it."""
    import requests
    sent = 0
    for meta in sorted(QUEUE_DIR.glob("*.json"))[:limit] if QUEUE_DIR.exists() else []:
        jpg = meta.with_suffix(".jpg")
        try:
            r = requests.post(f"{dashboard.rstrip('/')}/api/detections/upload", files={"image": ("photo.jpg", jpg.read_bytes(), "image/jpeg")},
                              data={"data": meta.read_text(encoding="utf-8")}, headers={"X-Api-Key": api_key} if api_key else {}, timeout=15)
            r.raise_for_status()
        except requests.RequestException:
            break                                     # still offline: try again later
        meta.unlink(); jpg.unlink(missing_ok=True); sent += 1
    return sent


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--image", type=Path); src.add_argument("--camera", action="store_true")
    ap.add_argument("--model-dir", type=Path, default=MODEL_DIR)
    ap.add_argument("--send", metavar="DASHBOARD_URL"); ap.add_argument("--plant", default="L-TEST"); ap.add_argument("--station", default="S00")
    ap.add_argument("--api-key", default=os.environ.get("HYDROROVER_API_KEY", ""))
    a = ap.parse_args()

    clf = LettuceClassifier(a.model_dir)
    taken = datetime.now(timezone.utc)
    img = capture() if a.camera else Image.open(a.image)
    res = clf.classify(img)
    print(f"{res.name} ({res.group}) · {res.confidence:.1%}{' · NEEDS REVIEW' if res.needs_review else ''} · {res.ms:.0f} ms")
    for t in res.top: print(f"   {t['condition']:<32} {t['confidence']:.1%}")
    if a.send:
        ok = report(a.send, img, payload(res, a.plant, a.station, clf.version, taken), a.api_key)
        print("sent to the dashboard" if ok else f"no connection: saved to {QUEUE_DIR} for later")
        if ok: print(f"also sent {flush(a.send, a.api_key)} queued result(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
