from datetime import datetime, timezone
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)


class Outcome(StrEnum):
    HEALTHY = "healthy_looking"
    SYMPTOMS = "visible_symptoms_predicted"
    UNCERTAIN = "uncertain"
    CAPTURE_FAILURE = "capture_failure"
    INFERENCE_FAILURE = "inference_failure"


class GPSFix(Contract):
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    valid: bool = False
    observed_at: datetime | None = None

    @model_validator(mode="after")
    def coordinates(self):
        if self.valid and (self.latitude is None or self.longitude is None or self.observed_at is None):
            raise ValueError("A valid fix requires coordinates and a timestamp")
        if not self.valid:
            self.latitude = self.longitude = None
        return self


class Prediction(Contract):
    label: str = Field(min_length=1)
    confidence: float = Field(ge=0, le=1)
    xyxy: tuple[float, float, float, float] | None = None

    @model_validator(mode="after")
    def ordered_box(self):
        if self.xyxy:
            x1, y1, x2, y2 = self.xyxy
            if min(self.xyxy) < 0 or x1 >= x2 or y1 >= y2:
                raise ValueError("Invalid pixel bounding box")
        return self


class ScanRecord(Contract):
    mission_id: str
    station_id: str
    visit: int = Field(ge=1)
    plant_id: str | None = None
    camera_side: Literal["left", "right"]
    image_path: str | None = None
    image_sha256: str | None = None
    captured_at: datetime | None = Field(default_factory=utcnow)
    recorded_at: datetime = Field(default_factory=utcnow)
    outcome: Outcome
    predicted_class: str | None = None
    confidence: float | None = Field(default=None, ge=0, le=1)
    predictions: list[Prediction] = Field(default_factory=list)
    model_id: str
    model_version: str
    inference_time_ms: float | None = Field(default=None, ge=0)
    gps_latitude: float | None = None
    gps_longitude: float | None = None
    gps_fix_valid: bool = False
    simulated: bool = False
    error: str | None = None


class StationEvent(Contract):
    boot_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    mission_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    station_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    visit: int = Field(ge=1)
    state: Literal["WAITING_FOR_SCAN"]
    motors_enabled: Literal[False]


CommandName = Literal[
    "START_MISSION", "PAUSE_MISSION", "RESUME_MISSION", "STOP_MISSION",
    "CONTINUE", "CALIBRATE_LINE", "SET_SPEED", "GET_STATUS", "HEARTBEAT"
]


class Command(Contract):
    version: Literal[1] = 1
    type: Literal["command"] = "command"
    command: CommandName
    command_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    boot_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    seq: int = Field(ge=1, le=0xFFFFFFFF)
    expires_at_ms: int = Field(ge=0, le=0xFFFFFFFF)
    mission_id: str = Field(default="", max_length=64, pattern=r"^[a-zA-Z0-9_-]*$")
    station_id: str = Field(default="", max_length=64, pattern=r"^[a-zA-Z0-9_-]*$")
    visit: int = Field(default=0, ge=0, le=1000000)
    speed: float = Field(default=0.2, ge=0, le=0.5)
