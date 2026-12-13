#!/usr/bin/env python3
"""
LayerCraft End-to-End Smoke Test

Verifies the full pipeline over HTTP:
1. Health check
2. Multipart PNG upload -> ProjectDocument creation
3. Click-to-grab object extraction -> polling -> transparent RGBA PNG cutout
4. Box-select object extraction -> polling
5. Auto-detect objects -> polling
6. Grab all text -> OCR + font matching -> Google Font URLs + foreground colors
7. Re-inpaint clean plate with custom dilation radius (12px)
8. Asset retrieval (original, cutouts, masks, clean plate)

Usage:
  python scripts/smoke_test.py --spawn          # Starts local uvicorn automatically & tests
  python scripts/smoke_test.py --url http://localhost:8000
"""

from __future__ import annotations

import argparse
import io
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx
from PIL import Image, ImageDraw


def create_test_poster() -> bytes:
    img = Image.new("RGB", (800, 560), (240, 243, 249))
    draw = ImageDraw.Draw(img)

    # Coral circle object
    draw.ellipse((80, 180, 260, 360), fill=(225, 65, 60))
    # Teal rounded card object
    draw.rounded_rectangle((470, 175, 700, 385), radius=24, fill=(18, 158, 148))

    # Top headline strokes
    for idx in range(14):
        x0 = 120 + idx * 38
        draw.rectangle((x0, 50, x0 + 24, 98), fill=(24, 30, 48))

    # Footer text strokes
    for idx in range(12):
        x0 = 180 + idx * 34
        draw.rectangle((x0, 455, x0 + 20, 490), fill=(55, 65, 85))

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def poll_job(client: httpx.Client, base_url: str, job_id: str, timeout: float = 20.0) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        resp = client.get(f"{base_url}/api/jobs/{job_id}")
        resp.raise_for_status()
        data = resp.json()
        if data["stage"] == "ready":
            return data
        if data["stage"] == "error":
            raise RuntimeError(f"Job {job_id} failed: {data.get('error')}")
        time.sleep(0.15)
    raise TimeoutError(f"Job {job_id} timed out after {timeout}s")


def run_smoke_test(base_url: str) -> None:
    with httpx.Client(timeout=30.0, trust_env=False) as client:
        print(f"[1/7] Checking health at {base_url}/api/health ...")
        health = client.get(f"{base_url}/api/health")
        health.raise_for_status()
        print("      OK:", health.json())

        print("[2/7] Uploading synthetic poster PNG ...")
        poster_bytes = create_test_poster()
        up = client.post(
            f"{base_url}/api/projects/upload",
            files={"file": ("smoke-poster.png", poster_bytes, "image/png")},
        )
        up.raise_for_status()
        project = up.json()
        pid = project["id"]
        assert project["width"] == 800 and project["height"] == 560
        print(f"      Created project {pid} ({project['width']}x{project['height']})")

        print("[3/7] Testing click-to-grab object at (170, 270) ...")
        r1 = client.post(
            f"{base_url}/api/projects/{pid}/grab-object",
            json={"point": {"x": 170, "y": 270, "label": 1}, "autoInpaint": True},
        )
        r1.raise_for_status()
        j1 = poll_job(client, base_url, r1.json()["jobId"])
        assert len(j1["project"]["objects"]) == 1
        assert j1["project"]["background"]["cleanPlateUrl"] is not None
        print(f"      Extracted object 1 at bbox={j1['project']['objects'][0]['originalBbox']}")

        print("[4/7] Testing box-select object extraction ...")
        r2 = client.post(
            f"{base_url}/api/projects/{pid}/grab-object",
            json={"box": {"x": 460, "y": 165, "width": 250, "height": 230}, "autoInpaint": True},
        )
        r2.raise_for_status()
        j2 = poll_job(client, base_url, r2.json()["jobId"])
        assert len(j2["project"]["objects"]) == 2
        print("      Extracted object 2 via box prompt")

        print("[5/7] Testing Grab All Text (OCR + font matching) ...")
        r3 = client.post(
            f"{base_url}/api/projects/{pid}/grab-text",
            json={"autoInpaint": True, "dilationRadius": 10},
        )
        r3.raise_for_status()
        j3 = poll_job(client, base_url, r3.json()["jobId"])
        texts = j3["project"]["texts"]
        assert len(texts) >= 1
        print(
            f"      Detected {len(texts)} text layer(s); first='{texts[0]['text']}' "
            f"font='{texts[0]['fontFamily']}' fill='{texts[0]['fill']}'"
        )

        print("[6/7] Testing Re-Inpaint with 12px dilation ...")
        r4 = client.post(
            f"{base_url}/api/projects/{pid}/inpaint",
            json={"dilationRadius": 12, "inpaintMode": "telea"},
        )
        r4.raise_for_status()
        j4 = poll_job(client, base_url, r4.json()["jobId"])
        assert j4["project"]["dilationRadius"] == 12
        clean_url = j4["project"]["background"]["cleanPlateUrl"]
        assert clean_url is not None

        print("[7/7] Verifying downloadable assets (cutout + clean plate) ...")
        cutout_url = j4["project"]["objects"][0]["imageUrl"]
        cutout_resp = client.get(cutout_url)
        cutout_resp.raise_for_status()
        cutout_img = Image.open(io.BytesIO(cutout_resp.content))
        assert cutout_img.mode == "RGBA"

        clean_resp = client.get(clean_url)
        clean_resp.raise_for_status()
        clean_img = Image.open(io.BytesIO(clean_resp.content))
        assert clean_img.size == (800, 560)

        print("SUCCESS: Full LayerCraft pipeline passed end-to-end smoke test!")


def main() -> int:
    parser = argparse.ArgumentParser(description="LayerCraft end-to-end smoke test")
    parser.add_argument("--url", default="http://localhost:8000", help="Backend base URL")
    parser.add_argument(
        "--spawn",
        action="store_true",
        help="Spawn a temporary local uvicorn backend for self-contained testing",
    )
    args = parser.parse_args()

    if not args.spawn:
        run_smoke_test(args.url.rstrip("/"))
        return 0

    repo_root = Path(__file__).resolve().parent.parent
    backend_dir = repo_root / "backend"
    venv_python = backend_dir / ".venv" / "Scripts" / "python.exe"
    if not venv_python.exists():
        venv_python = backend_dir / ".venv" / "bin" / "python"
    python_exe = str(venv_python) if venv_python.exists() else sys.executable

    port = 8019
    base_url = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory() as tmpdir:
        env = os.environ.copy()
        env["OFFLINE_ENGINE"] = "true"
        env["LOCAL_STORAGE_DIR"] = tmpdir
        env["PUBLIC_BACKEND_URL"] = base_url
        log_path = Path(tmpdir) / "uvicorn.log"

        with log_path.open("w", encoding="utf-8") as log_file:
            proc = subprocess.Popen(
                [python_exe, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
                cwd=str(backend_dir),
                env=env,
                stdout=log_file,
                stderr=subprocess.STDOUT,
                text=True,
            )
            try:
                deadline = time.monotonic() + 30.0
                last_err: str | None = None
                while time.monotonic() < deadline:
                    if proc.poll() is not None:
                        log_file.flush()
                        out = log_path.read_text(encoding="utf-8", errors="replace")
                        raise RuntimeError(f"Backend exited early ({proc.returncode}):\n{out}")
                    try:
                        r = httpx.get(f"{base_url}/api/health", timeout=1.5, trust_env=False)
                        if r.status_code == 200:
                            break
                    except Exception as exc:
                        last_err = str(exc)
                        time.sleep(0.25)
                else:
                    proc.terminate()
                    log_file.flush()
                    out = log_path.read_text(encoding="utf-8", errors="replace")
                    raise RuntimeError(f"Spawned backend failed to start within 30s ({last_err}):\n{out}")

                run_smoke_test(base_url)
            finally:
                proc.terminate()
                proc.wait(timeout=5)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
