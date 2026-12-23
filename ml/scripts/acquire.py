"""Step 1 — download the lettuce datasets listed in config/sources.yaml.

Roboflow Universe needs a free Roboflow account and API key for every download:
  1. Sign up at https://app.roboflow.com (free).
  2. Settings -> API Keys -> copy the "Private API Key".
  3. Set it for this terminal only (never commit it):
        PowerShell:  $env:ROBOFLOW_API_KEY = "<key>"
        bash:        export ROBOFLOW_API_KEY=<key>
  4. python ml/scripts/acquire.py

For each source it saves, under HydroRover_AI_Dataset/raw/<workspace>__<project>/:
  - the original export zip and its extracted files (never modified afterwards)
  - project.json: the project's details as Roboflow reports them (type, classes, versions, license)
It writes metadata/acquisition_log.json with what succeeded and what failed, and why.
Nothing is reported as downloaded unless the files are on disk.
"""
from __future__ import annotations

import os
import sys
import time
import zipfile
from datetime import datetime, timezone

import requests

from common import RAW_DIR, METADATA_DIR, IMAGE_EXTS, load_yaml, write_json

API = "https://api.roboflow.com"


def get(url: str, key: str, **params) -> dict:
    r = requests.get(url, params={"api_key": key, **params}, timeout=60)
    if r.status_code == 401:
        raise RuntimeError("Roboflow rejected the API key (401). Check ROBOFLOW_API_KEY.")
    if r.status_code == 404:
        raise RuntimeError("Not found (404): the project may be private, renamed or deleted.")
    r.raise_for_status()
    return r.json()


def export_link(ws: str, proj: str, version: int, fmt: str, key: str) -> str:
    """Asks Roboflow for an export; large exports are generated first, so poll until the link is ready."""
    for _ in range(60):
        j = get(f"{API}/{ws}/{proj}/{version}/{fmt}", key)
        link = (j.get("export") or {}).get("link")
        if link:
            return link
        time.sleep(5)
    raise RuntimeError(f"Export '{fmt}' was not ready after 5 minutes.")


def download(url: str, dest) -> int:
    with requests.get(url, stream=True, timeout=300) as r:
        r.raise_for_status()
        n = 0
        with open(dest, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
                n += len(chunk)
    return n


def main() -> int:
    key = os.environ.get("ROBOFLOW_API_KEY", "").strip()
    if not key:
        print(__doc__)
        print("ROBOFLOW_API_KEY is not set: nothing was downloaded.")
        return 2

    sources = load_yaml("sources.yaml")
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    log = {"started": datetime.now(timezone.utc).isoformat(), "sources": []}

    for s in sources["roboflow"]:
        ws, proj = s["workspace"], s["project"]
        folder = RAW_DIR / f"{ws}__{proj}"
        entry = {"name": s["name"], "url": s["url"], "listed_images": s["listed_images"], "folder": folder.name}
        print(f"\n== {s['name']}  ({ws}/{proj})")
        try:
            info = get(f"{API}/{ws}/{proj}", key)
            folder.mkdir(parents=True, exist_ok=True)
            write_json(folder / "project.json", info)
            p = info.get("project", {})
            versions = info.get("versions", [])
            if not versions:
                raise RuntimeError("The project has no published version, so there is nothing to export.")
            # newest version first
            versions.sort(key=lambda v: int(str(v["id"]).rsplit("/", 1)[-1]), reverse=True)
            ver = int(str(versions[0]["id"]).rsplit("/", 1)[-1])
            ptype = p.get("type", "")
            fmt = "folder" if "classification" in ptype else "coco"
            entry.update(project_type=ptype, version=ver, export_format=fmt,
                         license=p.get("license") or "not given by the API: check the dataset page",
                         classes=p.get("classes", {}))
            zpath = folder / f"v{ver}_{fmt}.zip"
            if not zpath.exists():
                link = export_link(ws, proj, ver, fmt, key)
                size = download(link, zpath)
                print(f"   downloaded {size/1e6:.1f} MB")
            out = folder / f"v{ver}_{fmt}"
            if not out.exists():
                with zipfile.ZipFile(zpath) as z:
                    z.extractall(out)
            images = [f for f in out.rglob("*") if f.suffix.lower() in IMAGE_EXTS]
            entry.update(status="downloaded", files_on_disk=len(images))
            print(f"   {len(images)} image files on disk · type {ptype} · license {entry['license']}")
        except Exception as e:  # keep going: one failed source must not stop the rest
            entry.update(status="failed", error=str(e))
            print(f"   FAILED: {e}")
        log["sources"].append(entry)

    for s in sources.get("excluded", []):
        log["sources"].append({"name": s["name"], "url": s["url"], "listed_images": s["listed_images"],
                               "status": "excluded", "reason": " ".join(s["reason"].split())})

    log["finished"] = datetime.now(timezone.utc).isoformat()
    write_json(METADATA_DIR / "acquisition_log.json", log)
    ok = [x for x in log["sources"] if x["status"] == "downloaded"]
    print(f"\n{len(ok)} sources downloaded, {sum(x.get('files_on_disk', 0) for x in ok)} image files on disk.")
    print(f"Log: {METADATA_DIR / 'acquisition_log.json'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
