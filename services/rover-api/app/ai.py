"""Framework-independent predictions. No-detection is never a healthy result."""
import hashlib
import threading
import time
from pathlib import Path
from typing import Protocol

from PIL import Image, ImageOps

from .contracts import Outcome, Prediction

SYMPTOMS = frozenset({
    "Bacterial", "Downy_mildew_on_lettuce", "Lettuce Mosaic Virus",
    "Powdery_mildew_on_lettuce", "Septoria_Blight_on_lettuce", "Viral",
    "Wilt_and_leaf_blight_on_lettuce", "Lettuce-Diseased"
})
HEALTHY = frozenset({"healthy", "normal"})


class Model(Protocol):
    model_id: str
    version: str
    simulated: bool

    def predict(self, image: Image.Image) -> list[Prediction]: ...


def read_image(path: Path) -> Image.Image:
    # Decode fully before inference; reject truncated, oversized and non-image input.
    if not path.is_file() or path.stat().st_size > 25_000_000:
        raise ValueError("Missing image or image exceeds 25 MB")
    with Image.open(path) as image:
        if image.width * image.height > 24_000_000:
            raise ValueError("Image exceeds 24 megapixels")
        image.load()
        return ImageOps.exif_transpose(image).convert("RGB")


def interpret(predictions: list[Prediction], threshold: float = 0.65):
    accepted = [p for p in predictions if p.confidence >= threshold]
    if not accepted or any(p.label not in SYMPTOMS | HEALTHY for p in accepted):
        return Outcome.UNCERTAIN, None
    symptomatic = [p for p in accepted if p.label in SYMPTOMS]
    best = max(symptomatic or accepted, key=lambda p: p.confidence)
    return (Outcome.SYMPTOMS if symptomatic else Outcome.HEALTHY), best


class MockModel:
    model_id = "simulation/no-diagnostic-model"
    version = "1"
    simulated = True

    def predict(self, image):
        return []


class UltralyticsModel:
    simulated = False

    def __init__(self, weights: Path, model_id: str, version: str, image_size=480):
        if not 32 <= image_size <= 2048:
            raise ValueError("Inference image size must be between 32 and 2048 pixels")
        if not weights.is_file():
            raise ValueError("Local weights are required; generic checkpoints are not downloaded")
        if model_id == "zakyazda/lettuce_leaf_disease":
            expected = "a4e6d9d16ca8af1c879370d1771d13970761cbf82479f6a2124c77b671e5133c"
            if hashlib.sha256(weights.read_bytes()).hexdigest() != expected:
                raise ValueError("Research checkpoint hash differs from the verified artifact")
        from ultralytics import YOLO
        self.model_id, self.version = model_id, version
        self.model = YOLO(str(weights))
        if self.model.task != "detect" or not set(self.model.names.values()) <= SYMPTOMS | HEALTHY:
            raise ValueError("Checkpoint task or labels are incompatible with lettuce symptom detection")
        self.image_size = image_size
        self._lock = threading.Lock()

    def predict(self, image):
        with self._lock:
            result = self.model.predict(image, device="cpu", imgsz=self.image_size,
                                        conf=0.1, verbose=False)[0]
        if result.boxes is None:
            return []
        return [Prediction(label=result.names[int(box.cls.item())],
                           confidence=float(box.conf.item()),
                           xyxy=tuple(box.xyxy[0].tolist())) for box in result.boxes]


class RoboflowModel:
    """Cloud-dependent. Authenticated execution has not been verified without a key."""
    simulated = False

    def __init__(self, api_key: str, model_id="lettuce-disease-auek1-0zszw/1"):
        if not api_key:
            raise ValueError("ROBOFLOW_API_KEY is required")
        from inference_sdk import InferenceHTTPClient, InferenceConfiguration
        self.model_id = model_id
        self.version = model_id.rsplit("/", 1)[-1]
        self.client = InferenceHTTPClient(api_url="https://serverless.roboflow.com", api_key=api_key)
        self.client.configure(InferenceConfiguration(api_key_transport="header"))
        self._lock = threading.Lock()

    def predict(self, image):
        with self._lock:
            result = self.client.infer(image, model_id=self.model_id)
        if not isinstance(result, dict) or not isinstance(result.get("predictions"), list):
            raise ValueError("Unexpected hosted model response")
        predictions = []
        for p in result["predictions"]:
            x, y, w, h = (float(p[k]) for k in ("x", "y", "width", "height"))
            predictions.append(Prediction(label=p["class"], confidence=p["confidence"], xyxy=(
                max(0, x-w/2), max(0, y-h/2), min(image.width, x+w/2), min(image.height, y+h/2))))
        return predictions


def timed_prediction(model: Model, image: Image.Image):
    start = time.perf_counter()
    predictions = model.predict(image)
    return predictions, (time.perf_counter() - start) * 1000
