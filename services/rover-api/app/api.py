import hmac
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

from .ai import MockModel, RoboflowModel, UltralyticsModel
from .camera import FileCamera, PicameraPair
from .gps import GPSProvider, NMEAReceiver
from .link import LinkError, SimulatedLink, USBLink
from .missions import MissionCoordinator
from .scanning import Scanner
from .storage import Store


class ContinueRequest(BaseModel):
    accept_uncertain: bool = False


class StationRequest(BaseModel):
    station_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    visit: int = Field(ge=1)


class FileInferenceRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=256)
    camera_side: Literal["left", "right"] = "left"


class CameraTestRequest(BaseModel):
    camera_side: Literal["left", "right"] = "left"


def create_app(coordinator=None, token=None):
    token = token or os.getenv("HYDRO_API_TOKEN")
    if not token or len(token) < 16:
        raise ValueError("Set HYDRO_API_TOKEN to a random token of at least 16 characters")
    owned = coordinator is None
    if owned:
        root = Path(os.getenv("HYDRO_DATA_DIR", "data"))
        backend = os.getenv("HYDRO_MODEL_BACKEND", "mock")
        if backend == "local":
            model = UltralyticsModel(Path(os.getenv("HYDRO_WEIGHTS", "models/research/lettuce_leaf_disease/best.pt")),
                model_id=os.getenv("HYDRO_MODEL_ID", "zakyazda/lettuce_leaf_disease"),
                version=os.getenv("HYDRO_MODEL_VERSION", "8df0fb2f9b43b630625070a1d28acd10b44af1c0"))
        elif backend == "roboflow":
            model = RoboflowModel(os.getenv("ROBOFLOW_API_KEY", ""),
                                  os.getenv("HYDRO_MODEL_ID", "lettuce-disease-auek1-0zszw/1"))
        elif backend == "mock":
            model = MockModel()
        else:
            raise ValueError("Unknown HYDRO_MODEL_BACKEND")
        if os.getenv("HYDRO_CAMERA_BACKEND", "file") == "picamera2":
            camera = PicameraPair(int(os.getenv("HYDRO_LEFT_CAMERA", "0")), int(os.getenv("HYDRO_RIGHT_CAMERA", "1")))
        else:
            source = Path(os.getenv("HYDRO_TEST_IMAGE", "docs/820552296_1837474557426235_305959623964092689_n.jpg"))
            camera = FileCamera(source, source)
        link = USBLink(os.environ["HYDRO_SERIAL_PORT"]) if os.getenv("HYDRO_SERIAL_PORT") else SimulatedLink()
        gps = (NMEAReceiver(os.environ["HYDRO_GPS_PORT"], int(os.getenv("HYDRO_GPS_BAUD", "9600")))
               if os.getenv("HYDRO_GPS_PORT") else GPSProvider())
        scanner = Scanner(model, camera, Store(root / "scans.sqlite3"), root / "images", gps)
        coordinator = MissionCoordinator(link, scanner)

    @asynccontextmanager
    async def lifespan(app):
        coordinator.link.start()
        if owned and hasattr(coordinator.scanner.gps, "start"):
            coordinator.scanner.gps.start()
        coordinator.start_workers()
        yield
        # Stop motion before waiting for camera/model shutdown. If serial is broken,
        # removing heartbeats still invokes the independent ESP32 watchdog.
        try:
            coordinator.control("STOP_MISSION")
        except LinkError:
            pass
        coordinator.close()
        coordinator.link.close()
        if owned and hasattr(coordinator.scanner.gps, "close"):
            coordinator.scanner.gps.close()
        if owned and not any(t.is_alive() for t in coordinator.threads):
            coordinator.scanner.camera.close()
            coordinator.scanner.store.close()

    security = HTTPBearer(auto_error=False)

    def authorized(credentials: HTTPAuthorizationCredentials | None = Depends(security)):
        authorization = f"{credentials.scheme} {credentials.credentials}" if credentials else ""
        if not hmac.compare_digest(authorization, "Bearer " + token):
            raise HTTPException(401, "Invalid bearer token", headers={"WWW-Authenticate": "Bearer"})

    app = FastAPI(title="HydroRover AI", version="0.1.0", lifespan=lifespan,
                  dependencies=[Depends(authorized)], redoc_url=None)

    @app.exception_handler(LinkError)
    async def link_error(request, exc):
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=409, content={"detail": str(exc)})

    @app.get("/health")
    def health():
        return coordinator.status()

    @app.get("/model")
    def metadata():
        model = coordinator.scanner.model
        return {"model_id": model.model_id, "version": model.version, "simulated": model.simulated,
                "confidence_threshold": coordinator.scanner.threshold,
                "interpretation": "Visible symptom model prediction; pathogen unconfirmed"}

    @app.get("/telemetry")
    def telemetry():
        return {"rover": coordinator.link.snapshot(), "gps": coordinator.scanner.gps.snapshot()}

    @app.post("/missions/start")
    def start():
        return coordinator.start_mission()

    @app.post("/missions/{action}")
    def control(action: str):
        operations = {"pause": "PAUSE_MISSION", "resume": "RESUME_MISSION", "stop": "STOP_MISSION"}
        if action not in operations:
            raise HTTPException(404, "Unknown mission action")
        return coordinator.control(operations[action])

    # Register explicit continuation before the generic action route is matched.
    @app.post("/scan/continue")
    def continue_scan(request: ContinueRequest):
        return coordinator.continue_after_scan(request.accept_uncertain)

    @app.get("/scans")
    def scans(mission_id: str | None = None):
        return coordinator.scanner.store.list(mission_id)

    @app.post("/inference")
    def inference(request: FileInferenceRequest):
        inbox = Path(os.getenv("HYDRO_IMAGE_INPUT_DIR", "data/inbox")).resolve()
        source = (inbox / request.filename).resolve()
        if not source.is_relative_to(inbox) or not source.is_file():
            raise HTTPException(400, "Image must be a file within HYDRO_IMAGE_INPUT_DIR")
        return coordinator.scanner.infer_existing(source, request.camera_side)

    @app.post("/camera/test")
    def camera_test(request: CameraTestRequest):
        return coordinator.capture_test(request.camera_side)

    @app.get("/scans/{mission_id}/{station_id}/{visit}/{side}/image")
    def image(mission_id: str, station_id: str, visit: int, side: Literal["left", "right"]):
        record = coordinator.scanner.store.get(mission_id, station_id, visit, side)
        if not record or not record.image_path:
            raise HTTPException(404, "Image unavailable")
        path = Path(record.image_path).resolve()
        if not path.is_relative_to(coordinator.scanner.image_root.resolve()) or not path.is_file():
            raise HTTPException(404, "Image unavailable")
        return FileResponse(path)

    @app.post("/simulation/station")
    def simulate(request: StationRequest):
        if not coordinator.link.simulated:
            raise HTTPException(404, "Simulation endpoint unavailable on hardware")
        coordinator.link.inject_station(request.station_id, request.visit)
        return {"queued": True, "simulated": True}

    app.state.coordinator = coordinator
    return app
