"""Stress M-02 on harder synthetic inputs: blur, rotation, tight leading, small type.

Same engine and path as Unflatten text mode. Reports raw values only.
Research only; no product code touched, no network, no spend.
"""
from __future__ import annotations

import asyncio
import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

from app.config import Settings  # noqa: E402
from app.services.ocr import build_real_ocr_service  # noqa: E402

OUT = ROOT / "research" / "bakeoff" / "results"
FIX = ROOT / "research" / "bakeoff" / "fixtures"

# fid, description, transform, lines[(text, px, bold, rgb, y)]
CASES = [
    ("S-01", "blurred body text (radius 1.6)", "blur1.6",
     [("Blurred but still readable", 36, False, (40, 44, 52), 120)]),
    ("S-02", "heavy blur (radius 3.0)", "blur3.0",
     [("Heavily blurred line", 36, False, (40, 44, 52), 120)]),
    ("S-03", "rotated 12 degrees", "rot12",
     [("Rotated headline text", 48, True, (20, 24, 30), 140)]),
    ("S-04", "tight leading, 2 lines 9px apart", "tight",
     [("First tightly set line", 32, False, (30, 34, 40), 150),
      ("Second tightly set line", 32, False, (30, 34, 40), 191)]),
    ("S-05", "small type 16px", "small",
     [("Small sixteen pixel caption text", 16, False, (50, 54, 60), 150)]),
    ("S-06", "very low contrast (delta 30)", "lowcontrast",
     [("Barely visible low contrast", 40, False, (206, 206, 206), 140)]),
    ("S-07", "mixed case + punctuation + digits", "punct",
     [("Order #42 — ships in 3–5 days!", 34, False, (28, 32, 38), 140)]),
]


def _font(px: int, bold: bool):
    for path in (
        ["C:/Windows/Fonts/arialbd.ttf"] if bold else ["C:/Windows/Fonts/arial.ttf"]
    ) + ["C:/Windows/Fonts/segoeui.ttf"]:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, px)
            except OSError:
                continue
    return ImageFont.load_default()


def render(lines, transform) -> tuple[Image.Image, list[str]]:
    size = (1024, 360)
    bg = (236, 236, 236) if transform == "lowcontrast" else (250, 249, 246)
    img = Image.new("RGB", size, bg)
    draw = ImageDraw.Draw(img)
    truth = []
    for text, px, bold, rgb, y in lines:
        draw.text((70, y), text, font=_font(px, bold), fill=rgb)
        truth.append(text)
    if transform.startswith("blur"):
        radius = float(transform[4:])
        img = img.filter(ImageFilter.GaussianBlur(radius))
    elif transform == "rot12":
        img = img.rotate(12, resample=Image.BICUBIC, expand=False, fillcolor=bg)
    return img, truth


def norm(s: str) -> str:
    return "".join(s.split()).lower()


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    FIX.mkdir(parents=True, exist_ok=True)
    settings = Settings()
    ocr = build_real_ocr_service(settings)

    rows = []
    for fid, desc, transform, lines in CASES:
        img, truth = render(lines, transform)
        path = FIX / f"{fid}.png"
        img.save(path)
        bgr = np.array(img)[:, :, ::-1].copy()

        t0 = time.perf_counter()
        dets = asyncio.run(ocr.detect_text(bgr))
        elapsed = time.perf_counter() - t0

        got = [{"text": d.text, "confidence": round(float(d.confidence), 4)} for d in dets]
        per_line = []
        exact = 0
        for t in truth:
            hit = next((g for g in got if norm(g["text"]) == norm(t)), None)
            per_line.append({"truth": t, "read": hit["text"] if hit else None,
                             "exact": bool(hit), "confidence": hit["confidence"] if hit else None})
            exact += 1 if hit else 0
        rows.append({"fixture": fid, "description": desc, "transform": transform,
                     "truthLines": len(truth), "detections": len(got), "exactMatches": exact,
                     "reads": got, "perLine": per_line, "seconds": round(elapsed, 3)})
        print(f"{fid} {desc}: {len(dets)} det, {exact}/{len(truth)} exact, {elapsed:.2f}s")
        for pl in per_line:
            if not pl["exact"]:
                print(f"    MISS truth={pl['truth']!r} read={pl['read']!r}")

    total = sum(r["truthLines"] for r in rows)
    exact = sum(r["exactMatches"] for r in rows)
    summary = {
        "runDate": "2026-12-17",
        "engine": type(ocr).__name__,
        "head": "d259402",
        "totalTruthLines": total,
        "totalExact": exact,
        "exactRate": round(exact / total, 4) if total else None,
        "latencySeconds": {r["fixture"]: r["seconds"] for r in rows},
        "note": "Adversarial synthetic fixtures. Not the dossier F-01..F-05 set. "
                "Local engine only; no hosted calls, no spend.",
    }
    (OUT / "m02_stress_local_text.json").write_text(
        json.dumps({"summary": summary, "rows": rows}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    print("\nSUMMARY", json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
