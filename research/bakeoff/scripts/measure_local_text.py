"""Measure M-02 (exact OCR string rate) and M-05 (local latency) for Unflatten text mode.

Research only. Generates disposable synthetic fixtures with known ground truth,
runs the shipped local OCR engine exactly as Unflatten text mode does
(build_real_ocr_service -> detect_text), and reports raw per-fixture values.

No product code is modified. No network calls. Fixtures are synthetic and
regenerated on every run; nothing here is a user image.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

from app.config import Settings  # noqa: E402
from app.services.ocr import build_real_ocr_service  # noqa: E402

OUT = ROOT / "research" / "bakeoff" / "results"
FIX = ROOT / "research" / "bakeoff" / "fixtures"

# (fixture id, description, background, [(text, font_px, bold, rgb, y)], expect_text)
# expect_text=False marks a negative control that must yield zero detections.
FIXTURES = [
    (
        "F-01",
        "poster, 3 horizontal lines",
        (250, 248, 244),
        [
            ("Layer Craft Studio", 64, True, (20, 24, 30), 90),
            ("Turn a flat image into layers", 34, False, (60, 66, 76), 200),
            ("Runs locally, offline, no account", 28, False, (90, 96, 106), 270),
        ],
        True,
    ),
    (
        "F-02",
        "dark social graphic",
        (18, 22, 28),
        [
            ("Design without fear", 56, True, (245, 247, 250), 110),
            ("Every element stays editable", 30, False, (200, 206, 216), 220),
        ],
        True,
    ),
    (
        "F-03",
        "photo-like gradient, NO text (negative control)",
        None,
        [],
        False,
    ),
    (
        "F-04",
        "low-contrast text",
        (236, 236, 236),
        [("Subtle low contrast line", 40, False, (176, 176, 176), 140)],
        True,
    ),
    (
        "F-05",
        "CJK line",
        (252, 252, 250),
        [("你好，世界", 60, True, (24, 26, 32), 120)],
        True,
    ),
]


def _font(px: int, bold: bool):
    candidates = (
        ["C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/simhei.ttf"]
        if bold
        else ["C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simsun.ttc"]
    )
    candidates += ["C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf"]
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, px)
            except OSError:
                continue
    return ImageFont.load_default()


def build(fid: str, bg, lines, size=(1024, 420)) -> tuple[Path, list[dict]]:
    w, h = size
    if bg is None:
        # smooth gradient + noise: no glyphs at all
        ramp = np.linspace(30, 200, w, dtype=np.float32)
        arr = np.stack([np.tile(ramp, (h, 1))] * 3, axis=-1)
        rng = np.random.default_rng(7)
        arr = np.clip(arr + rng.normal(0, 6, arr.shape), 0, 255).astype(np.uint8)
        img = Image.fromarray(arr, "RGB")
    else:
        img = Image.new("RGB", size, bg)
    draw = ImageDraw.Draw(img)
    truth = []
    for text, px, bold, rgb, y in lines:
        font = _font(px, bold)
        draw.text((70, y), text, font=font, fill=rgb)
        bbox = draw.textbbox((70, y), text, font=font)
        truth.append(
            {
                "text": text,
                "fontPx": px,
                "bbox": [bbox[0], bbox[1], bbox[2] - bbox[0], bbox[3] - bbox[1]],
                "capHeightPx": px,
            }
        )
    FIX.mkdir(parents=True, exist_ok=True)
    path = FIX / f"{fid}.png"
    img.save(path)
    return path, truth


def norm(s: str) -> str:
    return "".join(s.split()).lower()


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    settings = Settings()
    ocr = build_real_ocr_service(settings)
    engine = type(ocr).__name__

    rows = []
    for fid, desc, bg, lines, expect_text in FIXTURES:
        path, truth = build(fid, bg, lines)
        arr = np.array(Image.open(path).convert("RGB"))
        bgr = arr[:, :, ::-1].copy()

        t0 = time.perf_counter()
        dets = ocr.detect_text(bgr)
        if hasattr(dets, "__await__"):
            import asyncio

            dets = asyncio.run(dets)
        elapsed = time.perf_counter() - t0

        got = [{"text": d.text, "confidence": round(float(d.confidence), 4)} for d in dets]
        exact = 0
        matched = []
        for t in truth:
            hit = next((g for g in got if norm(g["text"]) == norm(t["text"])), None)
            matched.append({"truth": t["text"], "read": hit["text"] if hit else None,
                            "exact": bool(hit), "confidence": hit["confidence"] if hit else None})
            exact += 1 if hit else 0
        rows.append(
            {
                "fixture": fid,
                "description": desc,
                "expectText": expect_text,
                "truthLines": len(truth),
                "detections": len(got),
                "exactMatches": exact,
                "reads": got,
                "perLine": matched,
                "seconds": round(elapsed, 3),
            }
        )
        print(f"{fid} {desc}: {len(dets)} detections, {exact}/{len(truth)} exact, {elapsed:.2f}s")

    total_truth = sum(r["truthLines"] for r in rows)
    total_exact = sum(r["exactMatches"] for r in rows)
    neg = [r for r in rows if not r["expectText"]]
    summary = {
        "runDate": "2026-12-17",
        "engine": engine,
        "ocrProviderSetting": settings.ocr_provider,
        "head": "d259402",
        "totalTruthLines": total_truth,
        "totalExact": total_exact,
        "exactRate": round(total_exact / total_truth, 4) if total_truth else None,
        "negativeControlDetections": [r["detections"] for r in neg],
        "latencySeconds": {r["fixture"]: r["seconds"] for r in rows},
        "note": "Synthetic fixtures generated in-process. Not the dossier F-01..F-05 set. "
                "Local engine only; no hosted calls, no spend.",
    }
    (OUT / "m02_m05_local_text.json").write_text(
        json.dumps({"summary": summary, "rows": rows}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    print("\nSUMMARY", json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
