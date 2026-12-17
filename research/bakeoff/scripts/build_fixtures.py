"""Build the decomposition bake-off fixture set (F-06..F-17) with ground-truth manifests.

Research artifact for the REFRESH run (2026-12-17). The 2026-12-16 dossier required
12 held-out designs with hand-authored expected layer manifests before any engine runs.
Those fixtures were never built; this script builds them.

All fixtures are SYNTHETIC and generated in-process. No user images, no downloads,
no network, no spend. Manifests record expected layers, z-order, visible boxes,
text lines and occlusion cases so M-01/M-03/M-04 can be scored by a later run.

Scoring is NOT performed here: hosted engines cannot be called without keys/budget.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[3]
FIX = ROOT / "research" / "bakeoff" / "fixtures" / "design"
MAN = ROOT / "research" / "bakeoff" / "fixtures" / "manifests"


def font(px: int, bold: bool = False):
    for p in (
        ["C:/Windows/Fonts/arialbd.ttf"] if bold else ["C:/Windows/Fonts/arial.ttf"]
    ) + ["C:/Windows/Fonts/segoeui.ttf"]:
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, px)
            except OSError:
                continue
    return ImageFont.load_default()


def gradient(size, top, bottom):
    w, h = size
    t = np.linspace(0, 1, h, dtype=np.float32)[:, None]
    arr = np.zeros((h, w, 3), dtype=np.float32)
    for c in range(3):
        arr[:, :, c] = top[c] * (1 - t) + bottom[c] * t
    return Image.fromarray(arr.astype(np.uint8), "RGB")


class Scene:
    """Compose a flat design while recording what the expected layers are."""

    def __init__(self, fid: str, desc: str, size, bg):
        self.fid, self.desc, self.size = fid, desc, size
        self.img = gradient(size, *bg) if isinstance(bg, tuple) and len(bg) == 2 and isinstance(bg[0], tuple) else Image.new("RGB", size, bg)
        self.draw = ImageDraw.Draw(self.img)
        self.layers: list[dict] = []
        self.texts: list[dict] = []
        self._z = 0

    def shape(self, name, kind, box, fill, occludes=None):
        x1, y1, x2, y2 = box
        if kind == "rect":
            self.draw.rectangle(box, fill=fill)
        elif kind == "ellipse":
            self.draw.ellipse(box, fill=fill)
        elif kind == "roundrect":
            self.draw.rounded_rectangle(box, radius=18, fill=fill)
        self._z += 1
        self.layers.append({
            "name": name, "kind": kind, "z": self._z,
            "visibleBox": [x1, y1, x2 - x1, y2 - y1],
            "fill": fill, "occludes": occludes or [],
        })

    def text(self, string, xy, px, fill, bold=False, editable=True):
        f = font(px, bold)
        self.draw.text(xy, string, font=f, fill=fill)
        b = self.draw.textbbox(xy, string, font=f)
        self._z += 1
        entry = {
            "text": string, "z": self._z, "editable": editable,
            "visibleBox": [b[0], b[1], b[2] - b[0], b[3] - b[1]],
            "fontPx": px, "fill": fill,
        }
        self.texts.append(entry)
        self.layers.append({"name": f"text:{string[:24]}", "kind": "text", "z": self._z,
                            "visibleBox": entry["visibleBox"], "fill": fill, "occludes": []})

    def save(self, blur: float = 0.0, noise: float = 0.0) -> dict:
        img = self.img
        if blur:
            img = img.filter(ImageFilter.GaussianBlur(blur))
        if noise:
            arr = np.array(img).astype(np.float32)
            rng = np.random.default_rng(abs(hash(self.fid)) % 2**32)
            arr = np.clip(arr + rng.normal(0, noise, arr.shape), 0, 255)
            img = Image.fromarray(arr.astype(np.uint8), "RGB")
        FIX.mkdir(parents=True, exist_ok=True)
        path = FIX / f"{self.fid}.png"
        img.save(path)
        manifest = {
            "fixture": self.fid,
            "description": self.desc,
            "file": str(path.relative_to(ROOT)).replace("\\", "/"),
            "width": self.size[0],
            "height": self.size[1],
            "expectedLayers": self.layers,
            "expectedText": self.texts,
            "expectedLayerCount": len(self.layers),
            "occlusionCases": [l for l in self.layers if l["occludes"]],
            "note": "Synthetic fixture generated in-process. Expected manifest authored "
                    "before any engine run, per dossier slice-2 rule.",
        }
        MAN.mkdir(parents=True, exist_ok=True)
        (MAN / f"{self.fid}.json").write_text(
            json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        return manifest


def build_all() -> list[dict]:
    out = []

    # F-06..F-09: flat posters, text + overlapping objects
    s = Scene("F-06", "poster: headline + badge overlapping product", (1024, 1280), (248, 246, 240))
    s.shape("product", "roundrect", (300, 520, 760, 1080), (38, 70, 140))
    s.shape("badge", "ellipse", (620, 470, 800, 650), (224, 62, 54), occludes=["product"])
    s.text("SUMMER SALE", (90, 130), 96, (22, 26, 34), bold=True)
    s.text("Everything must go", (96, 270), 44, (70, 76, 88))
    s.text("50% off", (640, 520), 42, (255, 255, 255), bold=True)
    out.append(s.save())

    s = Scene("F-07", "poster: stacked cards, heavy overlap", (1024, 1280), (20, 24, 34))
    s.shape("card-a", "roundrect", (120, 380, 760, 760), (52, 60, 84))
    s.shape("card-b", "roundrect", (260, 560, 900, 940), (88, 70, 140), occludes=["card-a"])
    s.shape("card-c", "ellipse", (420, 700, 620, 900), (240, 180, 60), occludes=["card-b"])
    s.text("Layered", (110, 120), 110, (245, 247, 250), bold=True)
    s.text("by design", (118, 260), 56, (190, 198, 212))
    out.append(s.save())

    s = Scene("F-08", "poster: thin rules + small type", (1024, 1280), (252, 252, 250))
    s.shape("rule-1", "rect", (90, 300, 934, 306), (30, 34, 42))
    s.shape("rule-2", "rect", (90, 900, 934, 906), (30, 34, 42))
    s.shape("dot", "ellipse", (820, 120, 900, 200), (224, 62, 54))
    s.text("Annual Report", (90, 140), 72, (24, 28, 36), bold=True)
    s.text("Fiscal year 2026", (92, 232), 34, (90, 96, 108))
    s.text("Page 14", (92, 930), 24, (120, 126, 138))
    out.append(s.save())

    s = Scene("F-09", "poster: gradient bg, product + price tag", (1024, 1280),
              ((250, 220, 190), (190, 210, 250)))
    s.shape("bottle", "roundrect", (420, 420, 620, 1020), (30, 110, 90))
    s.shape("cap", "rect", (470, 360, 570, 430), (240, 240, 240), occludes=["bottle"])
    s.shape("price-tag", "roundrect", (600, 620, 860, 760), (250, 250, 250), occludes=["bottle"])
    s.text("$24", (640, 650), 64, (200, 40, 40), bold=True)
    s.text("Botanical Wash", (90, 130), 70, (28, 32, 40), bold=True)
    out.append(s.save())

    # F-10..F-11: social graphics
    s = Scene("F-10", "social graphic 1080x1080", (1080, 1080), (16, 20, 28))
    s.shape("blob", "ellipse", (560, 520, 980, 940), (120, 80, 220))
    s.shape("pill", "roundrect", (90, 780, 470, 880), (240, 240, 240))
    s.text("Ship faster", (90, 140), 92, (245, 247, 250), bold=True)
    s.text("Try it today", (120, 800), 44, (20, 24, 32), bold=True)
    out.append(s.save())

    s = Scene("F-11", "social graphic with rotated block", (1080, 1080), (250, 246, 240))
    s.shape("block", "rect", (140, 560, 940, 700), (224, 62, 54))
    s.shape("circle", "ellipse", (700, 140, 940, 380), (38, 70, 140))
    s.text("New drop", (140, 200), 88, (22, 26, 34), bold=True)
    s.text("Limited run", (160, 590), 52, (255, 255, 255), bold=True)
    out.append(s.save())

    # F-12..F-13: slides / charts
    s = Scene("F-12", "slide with bar chart", (1280, 720), (252, 252, 252))
    s.shape("bar-1", "rect", (220, 460, 300, 600), (38, 70, 140))
    s.shape("bar-2", "rect", (340, 380, 420, 600), (38, 70, 140))
    s.shape("bar-3", "rect", (460, 300, 540, 600), (224, 62, 54))
    s.shape("axis", "rect", (200, 600, 700, 606), (60, 66, 76))
    s.text("Quarterly growth", (120, 90), 54, (22, 26, 34), bold=True)
    s.text("Q3 leads", (760, 300), 40, (70, 76, 88))
    out.append(s.save())

    s = Scene("F-13", "slide with table-like grid", (1280, 720), (250, 250, 248))
    for i in range(4):
        s.shape(f"row-{i}", "rect", (140, 220 + i * 70, 1140, 226 + i * 70), (200, 204, 212))
    s.shape("header", "rect", (140, 160, 1140, 210), (38, 70, 140))
    s.text("Metrics", (160, 168), 30, (255, 255, 255), bold=True)
    s.text("Revenue up 18%", (160, 240), 30, (30, 34, 42))
    out.append(s.save())

    # F-14..F-15: AI-illustration-like (flat shapes, soft)
    s = Scene("F-14", "flat illustration, soft shapes", (1024, 1024), ((250, 230, 210), (210, 230, 250)))
    s.shape("sun", "ellipse", (640, 120, 880, 360), (250, 190, 70))
    s.shape("hill-1", "ellipse", (60, 620, 700, 1200), (90, 150, 110))
    s.shape("hill-2", "ellipse", (420, 700, 1024, 1300), (60, 120, 90), occludes=["hill-1"])
    s.shape("house", "rect", (300, 520, 460, 680), (240, 240, 240), occludes=["hill-1"])
    out.append(s.save())

    s = Scene("F-15", "illustration with blur + noise (hard)", (1024, 1024), (236, 232, 226))
    s.shape("panel", "roundrect", (180, 180, 840, 840), (60, 90, 150))
    s.shape("inner", "ellipse", (360, 360, 660, 660), (240, 200, 90), occludes=["panel"])
    s.text("Soft edges", (300, 900), 44, (40, 44, 52))
    out.append(s.save(blur=1.2, noise=4.0))

    # F-16: photo-realistic-like scene (expected weak; still measured)
    s = Scene("F-16", "photo-like scene, expected weak", (1280, 800), ((200, 210, 220), (120, 140, 160)))
    s.shape("sky-band", "rect", (0, 0, 1280, 380), (190, 205, 225))
    s.shape("ground", "rect", (0, 380, 1280, 800), (110, 130, 110))
    s.shape("subject", "roundrect", (520, 250, 760, 620), (70, 60, 80), occludes=["ground", "sky-band"])
    out.append(s.save(noise=8.0))

    # F-17: 4096 px memory fixture
    s = Scene("F-17", "4096px memory fixture", (4096, 4096), (246, 244, 238))
    s.shape("big-block", "roundrect", (800, 1200, 3200, 2900), (38, 70, 140))
    s.shape("overlay", "ellipse", (2200, 900, 3400, 2100), (224, 62, 54), occludes=["big-block"])
    s.text("Large canvas", (300, 400), 220, (22, 26, 34), bold=True)
    out.append(s.save())

    return out


def main() -> int:
    manifests = build_all()
    index = {
        "runDate": "2026-12-17",
        "count": len(manifests),
        "fixtures": [
            {
                "fixture": m["fixture"],
                "description": m["description"],
                "size": [m["width"], m["height"]],
                "expectedLayerCount": m["expectedLayerCount"],
                "expectedTextLines": len(m["expectedText"]),
                "occlusionCases": len(m["occlusionCases"]),
            }
            for m in manifests
        ],
        "note": "Synthetic fixtures only. Expected manifests authored before any engine run. "
                "No engine was scored in this run (no keys, no budget).",
    }
    (MAN / "index.json").write_text(json.dumps(index, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(index, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
