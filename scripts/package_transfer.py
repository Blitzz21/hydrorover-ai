"""Build a small source transfer archive; exclude host environments and weights."""
import hashlib
import zipfile
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    files = [root / name for name in ("README.md", "pyproject.toml", "models/manifest.json")]
    for relative in ("services/rover-api/app", "services/rover-api/tests", "scripts", "shared",
                     "firmware/esp32/include", "firmware/esp32/src", "firmware/esp32/test"):
        files.extend(path for path in (root / relative).rglob("*")
                     if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc")
    files.append(root / "firmware/esp32/platformio.ini")
    files.extend((root / "docs").glob("*.md"))
    files.append(root / "docs/820552296_1837474557426235_305959623964092689_n.jpg")
    files.extend(path for path in (root / "docs/evidence").glob("*") if path.is_file())
    destination = root / "build/hydrorover-transfer.zip"
    destination.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(set(files)):
            archive.write(path, path.relative_to(root).as_posix())
    with zipfile.ZipFile(destination) as archive:
        assert archive.testzip() is None
        names = set(archive.namelist())
        assert {"pyproject.toml", "services/rover-api/app/api.py", "firmware/esp32/platformio.ini",
                "docs/device-deployment.md", "models/manifest.json"} <= names
        assert not any(part in {".venv", ".cache", ".pio", "__pycache__"}
                       for name in names for part in Path(name).parts)
        assert not any(name.endswith((".pt", ".env")) for name in names)
    digest = hashlib.sha256(destination.read_bytes()).hexdigest()
    destination.with_suffix(".zip.sha256").write_text(f"{digest}  {destination.name}\n", encoding="ascii")
    print(f"{destination}\n{len(names)} files; {destination.stat().st_size:,} bytes\nSHA-256 {digest}")


if __name__ == "__main__":
    main()
