import shutil
import threading
import time
from pathlib import Path
from typing import Protocol


class Camera(Protocol):
    simulated: bool
    def capture(self, side: str, destination: Path) -> None: ...
    def close(self) -> None: ...


class FileCamera:
    simulated = True

    def __init__(self, left: Path, right: Path):
        self.files = {"left": left, "right": right}

    def capture(self, side, destination):
        shutil.copyfile(self.files[side], destination)

    def close(self):
        pass


class PicameraPair:
    """Pi OS-only adapter. Indices and settling time need physical validation."""
    simulated = False

    def __init__(self, left_index=0, right_index=1, settle_seconds=2.0):
        from picamera2 import Picamera2
        if left_index == right_index:
            raise ValueError("Two fixed cameras require distinct camera indices")
        self.cameras = {}
        self.lock = threading.Lock()
        try:
            for side, index in (("left", left_index), ("right", right_index)):
                camera = Picamera2(camera_num=index)
                self.cameras[side] = camera
                camera.configure(camera.create_still_configuration(main={"size": (1920, 1080)}))
                camera.start()
            time.sleep(settle_seconds)
        except Exception:
            self.close()
            raise

    def capture(self, side, destination):
        with self.lock:
            # Capture a fresh request; do not reuse the previous station's queued frame.
            self.cameras[side].capture_file(str(destination), flush=True)

    def close(self):
        for camera in self.cameras.values():
            camera.close()
