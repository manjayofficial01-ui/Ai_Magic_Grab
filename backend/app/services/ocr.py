from __future__ import annotations

import asyncio
import importlib
import logging
import math
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from app.config import Settings
from app.schemas.project import BoundingBox, PolygonPoint
from app.utils.image_ops import polygon_to_mask

logger = logging.getLogger(__name__)

# Bundled PP-OCRv4 ONNX models: detector + English and Chinese recognizers.
# Both recognizers read every detected line and the better reading wins, so
# mixed English/Chinese images work out of the box; PADDLE_OCR_LANG only sets
# which recognizer is tried first.
OCR_MODEL_DIR = Path(__file__).resolve().parent.parent / "models" / "ocr"

# Glyph-metric ratios used to turn a measured ink height into a font size (em).
# A line with both ascenders and descenders inks roughly 0.96 em, a line with
# only one of them roughly 0.74 em, and a pure x-height line roughly 0.52 em.
_DESCENDERS = set("gjpqy,;)]}@$%&|_")
_ASCENDERS = set("bdfhklt!?\"'\\/([{")
_CJK_RANGES = ((0x3400, 0x4DBF), (0x4E00, 0x9FFF), (0x3040, 0x30FF), (0xAC00, 0xD7AF))


@dataclass(slots=True)
class OCRDetection:
    text: str
    polygon: list[PolygonPoint]
    bbox: BoundingBox
    rotation: float
    font_size: float
    fill_hex: str
    confidence: float
    mask: np.ndarray  # uint8 (0 or 255), shape (H, W)


def _is_cjk(ch: str) -> bool:
    code = ord(ch)
    return any(lo <= code <= hi for lo, hi in _CJK_RANGES)


def font_size_ratio(text: str) -> float:
    """Ink-height-to-em ratio for a recognized line, derived from its characters."""
    stripped = "".join(ch for ch in text if not ch.isspace())
    if not stripped:
        return 0.9
    cjk = sum(1 for ch in stripped if _is_cjk(ch))
    if cjk >= len(stripped) * 0.5:
        return 0.88
    has_desc = any(ch in _DESCENDERS for ch in stripped)
    has_asc = any(ch in _ASCENDERS or ch.isupper() or ch.isdigit() for ch in stripped)
    if has_desc and has_asc:
        return 0.96
    if has_desc or has_asc:
        return 0.74
    return 0.52


def _measure_text_ink(
    image_bgr: np.ndarray, box: tuple[float, float, float, float]
) -> tuple[tuple[int, int, int, int] | None, str | None, np.ndarray | None]:
    """Measure the ink inside `box`: tight ink box, glyph colour, and ink mask.

    Background is sampled from a thin ring just outside the box, so tight boxes
    whose border cuts through glyphs still get a true background colour. Pixels
    that clearly differ from that background are glyph ink.

    When the box spans two text lines (an unclipped OCR box on tight leading),
    its ink rows split into separate bands. Only the dominant band — the one
    holding the most ink, i.e. the line the box was drawn around — is measured,
    so a neighbouring line is never pulled into the box or its mask.
    """
    h, w = image_bgr.shape[:2]
    x0, y0, x1, y1 = box
    bw, bh = x1 - x0, y1 - y0
    if bw < 3 or bh < 3:
        return None, None, None

    margin_x = max(2, min(6, int(round(bw * 0.04))))
    margin_y = max(2, min(6, int(round(bh * 0.25))))
    px0 = max(0, int(math.floor(x0)) - margin_x)
    py0 = max(0, int(math.floor(y0)) - margin_y)
    px1 = min(w, int(math.ceil(x1)) + margin_x)
    py1 = min(h, int(math.ceil(y1)) + margin_y)
    roi = image_bgr[py0:py1, px0:px1]
    rh, rw = roi.shape[:2]
    if rh < 3 or rw < 3:
        return None, None, None

    band = max(1, min(2, rh // 4, rw // 4))
    ring = np.concatenate(
        [
            roi[:band].reshape(-1, 3),
            roi[-band:].reshape(-1, 3),
            roi[:, :band].reshape(-1, 3),
            roi[:, -band:].reshape(-1, 3),
        ],
        axis=0,
    ).astype(np.float32)
    bg = np.median(ring, axis=0)

    diff = np.linalg.norm(roi.astype(np.float32) - bg[None, None, :], axis=2)
    ix0 = max(0, int(math.floor(x0)) - px0)
    iy0 = max(0, int(math.floor(y0)) - py0)
    ix1 = min(rw, int(math.ceil(x1)) - px0)
    iy1 = min(rh, int(math.ceil(y1)) - py0)
    inner = diff[iy0:iy1, ix0:ix1]
    ih, iw = inner.shape
    if ih < 2 or iw < 2:
        return None, None, None

    peak = float(inner.max())
    if peak < 22.0:
        return None, None, None

    cut = max(16.0, peak * 0.28)
    mask = inner >= cut
    row_min = max(1, int(round(iw * 0.012)))
    col_min = max(1, int(round(ih * 0.03)))
    rows = np.where(mask.sum(axis=1) >= row_min)[0]
    if rows.size == 0:
        return None, None, None

    # Split ink rows into bands separated by blank rows; keep the band with the
    # most ink (ties go to the band closest to the box centre).
    runs: list[tuple[int, int]] = []
    start = prev = int(rows[0])
    for row in rows[1:]:
        r = int(row)
        if r > prev + 1:
            runs.append((start, prev))
            start = r
        prev = r
    runs.append((start, prev))
    centre = (ih - 1) / 2.0

    def _band_rank(run: tuple[int, int]) -> tuple[int, float]:
        weight = int(mask[run[0] : run[1] + 1].sum())
        distance = abs((run[0] + run[1]) / 2.0 - centre)
        return weight, -distance

    r0, r1 = max(runs, key=_band_rank)
    # Grow through sparse rows connected to the band (comma tails, quote tips)
    # so the measured ink extent covers the whole line, not just its dense core.
    row_has_ink = mask.any(axis=1)
    while r0 > 0 and row_has_ink[r0 - 1]:
        r0 -= 1
    while r1 + 1 < ih and row_has_ink[r1 + 1]:
        r1 += 1
    band_mask = mask[r0 : r1 + 1]
    cols = np.where(band_mask.sum(axis=0) >= col_min)[0]
    if cols.size == 0:
        return None, None, None
    c0, c1 = int(cols[0]), int(cols[-1])
    ink_box = (px0 + ix0 + c0, py0 + iy0 + r0, px0 + ix0 + c1 + 1, py0 + iy0 + r1 + 1)

    ink_mask = band_mask[:, c0 : c1 + 1]
    ink_diff = inner[r0 : r1 + 1, c0 : c1 + 1]
    ink_pixels = roi[iy0 + r0 : iy0 + r1 + 1, ix0 + c0 : ix0 + c1 + 1]
    fill_hex: str | None = None
    if ink_mask.any():
        strong = ink_mask & (ink_diff >= float(np.percentile(ink_diff[ink_mask], 55)))
        pixels = ink_pixels[strong] if strong.any() else ink_pixels[ink_mask]
        if len(pixels) > 0:
            b, g, r = [int(np.clip(round(float(v)), 0, 255)) for v in np.median(pixels, axis=0)]
            fill_hex = f"#{r:02X}{g:02X}{b:02X}"

    full_mask = np.zeros((h, w), dtype=np.uint8)
    full_mask[ink_box[1] : ink_box[3], ink_box[0] : ink_box[2]] = np.where(ink_mask, 255, 0).astype(
        np.uint8
    )
    return ink_box, fill_hex, full_mask


def _ink_analysis(
    image_bgr: np.ndarray, box: tuple[float, float, float, float]
) -> tuple[tuple[int, int, int, int] | None, str | None]:
    ink_box, fill_hex, _ = _measure_text_ink(image_bgr, box)
    return ink_box, fill_hex


def build_text_mask(image_bgr: np.ndarray, polygon: list[PolygonPoint]) -> np.ndarray:
    """Mask covering only the glyph ink of one detected text line.

    The old mask was the full detection rectangle. Once the inpainter dilated
    it by the project radius (10 px by default), the hole reached into the
    neighbouring text lines on tight leading and their glyphs came out smeared
    in the clean plate. Starting from the actual ink pixels keeps the hole on
    the grabbed line: every glyph is covered, and nothing outside the line's own
    ink is erased. Falls back to the polygon rectangle when no clear ink is
    found (for example on a heavily textured background).
    """
    fallback = polygon_to_mask(polygon, (image_bgr.shape[0], image_bgr.shape[1]))
    if not polygon:
        return fallback
    h, w = image_bgr.shape[:2]
    xs = [p.x for p in polygon]
    ys = [p.y for p in polygon]
    box = (
        max(0.0, min(xs)),
        max(0.0, min(ys)),
        min(float(w), max(xs)),
        min(float(h), max(ys)),
    )
    _, _, ink_mask = _measure_text_ink(image_bgr, box)
    if ink_mask is None or not ink_mask.any():
        return fallback
    return ink_mask


def tighten_text_polygon(
    image_bgr: np.ndarray, polygon: list[PolygonPoint]
) -> list[PolygonPoint]:
    """Shrink a loose detection box (e.g. PP-OCR's unclipped box) to its ink.

    Falls back to the original polygon when no clear ink is found or when the
    tightened box would collapse to less than 35 % of the original extent.
    """
    xs = [p.x for p in polygon]
    ys = [p.y for p in polygon]
    x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
    ink_box, _ = _ink_analysis(image_bgr, (x0, y0, x1, y1))
    if ink_box is None:
        return polygon
    ix0 = max(x0 - 2.0, float(ink_box[0]))
    iy0 = max(y0 - 2.0, float(ink_box[1]))
    ix1 = min(x1 + 2.0, float(ink_box[2]))
    iy1 = min(y1 + 2.0, float(ink_box[3]))
    if ix1 - ix0 < 4.0 or iy1 - iy0 < 4.0:
        return polygon
    if (ix1 - ix0) < 0.35 * (x1 - x0) or (iy1 - iy0) < 0.35 * (y1 - y0):
        return polygon
    return [
        PolygonPoint(x=round(ix0, 2), y=round(iy0, 2)),
        PolygonPoint(x=round(ix1, 2), y=round(iy0, 2)),
        PolygonPoint(x=round(ix1, 2), y=round(iy1, 2)),
        PolygonPoint(x=round(ix0, 2), y=round(iy1, 2)),
    ]


def estimate_text_attributes(
    image_bgr: np.ndarray,
    polygon: list[PolygonPoint],
    *,
    text: str = "",
) -> tuple[BoundingBox, float, float, str]:
    """Estimate bounding box, rotation angle, font size (px), and foreground hex colour."""
    h, w = image_bgr.shape[:2]
    xs = [p.x for p in polygon]
    ys = [p.y for p in polygon]

    x_min = max(0.0, min(xs))
    y_min = max(0.0, min(ys))
    x_max = min(float(w), max(xs))
    y_max = min(float(h), max(ys))

    box_w = max(4.0, x_max - x_min)
    box_h = max(4.0, y_max - y_min)
    bbox = BoundingBox(x=round(x_min, 2), y=round(y_min, 2), width=round(box_w, 2), height=round(box_h, 2))

    # Compute rotation from top edge (p0 -> p1) if 4+ points exist
    rotation = 0.0
    perp_height = box_h
    if len(polygon) >= 4:
        dx = polygon[1].x - polygon[0].x
        dy = polygon[1].y - polygon[0].y
        angle = math.degrees(math.atan2(dy, dx))
        if -45.0 <= angle <= 45.0:
            rotation = round(angle, 2)
        left_h = math.hypot(polygon[3].x - polygon[0].x, polygon[3].y - polygon[0].y)
        right_h = math.hypot(polygon[2].x - polygon[1].x, polygon[2].y - polygon[1].y)
        perp_height = max(6.0, (left_h + right_h) * 0.5)

    # Font size from the measured ink height and the line's glyph classes. A
    # polygon box alone cannot tell an all-caps line from one with descenders.
    ink_box, ink_fill = _ink_analysis(image_bgr, (x_min, y_min, x_max, y_max))
    if ink_box is not None:
        ink_h = float(ink_box[3] - ink_box[1])
        ink_w = float(ink_box[2] - ink_box[0])
        # Rotated text has a taller axis-aligned ink box; use the perpendicular height.
        if abs(rotation) > 1.0:
            ink_h = min(ink_h, perp_height)
        font_size = ink_h / font_size_ratio(text)
    else:
        font_size = perp_height * 0.78 if not text else perp_height / font_size_ratio(text)
    font_size = round(max(8.0, min(320.0, font_size)), 1)

    fill_hex = ink_fill or ""
    if not fill_hex:
        # Uniform ROI fallback: contrast against mean luminance.
        ix1, iy1 = max(0, int(math.floor(x_min))), max(0, int(math.floor(y_min)))
        ix2, iy2 = min(w, int(math.ceil(x_max))), min(h, int(math.ceil(y_max)))
        roi = image_bgr[iy1:iy2, ix1:ix2]
        if roi.size:
            mean_luma = float(np.mean(cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)))
            fill_hex = "#FFFFFF" if mean_luma < 128 else "#111827"
        else:
            fill_hex = "#111827"

    return bbox, rotation, font_size, fill_hex


class OCRService(ABC):
    """Abstract OCR service returning text strings, polygons, font sizes, angles, and colors."""

    #: True when the service reads actual words. The OpenCV region detector
    #: only finds typography bands and labels them "Text region N", so it must
    #: never be used where the user expects recognized text.
    produces_text: bool = True

    @abstractmethod
    async def detect_text(self, image_bgr: np.ndarray) -> list[OCRDetection]:
        """Detect all text regions in `image_bgr`."""


class OpenCVTextRegionService(OCRService):
    """OpenCV text-band detector + colour/size sampler without a speech model.

    It locates regions that look like typography. Without an OCR engine the exact
    letters are unknown, so regions are labelled honestly for the user to replace.
    """

    produces_text = False

    def _detect_sync(self, image_bgr: np.ndarray) -> list[OCRDetection]:
        h, w = image_bgr.shape[:2]
        gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)

        # Morphological gradient highlights crisp glyph strokes
        grad_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
        grad = cv2.morphologyEx(gray, cv2.MORPH_GRADIENT, grad_kernel)
        _, bw = cv2.threshold(grad, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)

        # Connect characters horizontally into word/line bands
        horiz_w = max(13, min(35, w // 28))
        connect_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (horiz_w, 3))
        connected = cv2.morphologyEx(bw, cv2.MORPH_CLOSE, connect_kernel)

        num_labels, _, stats, _ = cv2.connectedComponentsWithStats(connected, connectivity=8)
        raw_boxes: list[tuple[int, int, int, int]] = []
        for idx in range(1, num_labels):
            x, y, bw_box, bh_box, area = [int(v) for v in stats[idx]]
            if bw_box < max(36, int(w * 0.06)) or bh_box < 12 or bh_box > int(h * 0.25):
                continue
            aspect = bw_box / max(1.0, float(bh_box))
            if aspect < 1.8:
                continue
            if area < bw_box * bh_box * 0.2:
                continue
            raw_boxes.append((x, y, bw_box, bh_box))

        raw_boxes.sort(key=lambda b: (b[1], b[0]))

        # Deduplicate overlapping bands
        filtered: list[tuple[int, int, int, int]] = []
        for x, y, bw_box, bh_box in raw_boxes:
            overlaps = False
            for fx, fy, fbw, fbh in filtered:
                ix1, iy1 = max(x, fx), max(y, fy)
                ix2, iy2 = min(x + bw_box, fx + fbw), min(y + bh_box, fy + fbh)
                if ix2 > ix1 and iy2 > iy1:
                    inter = (ix2 - ix1) * (iy2 - iy1)
                    if inter > 0.35 * min(bw_box * bh_box, fbw * fbh):
                        overlaps = True
                        break
            if not overlaps:
                filtered.append((x, y, bw_box, bh_box))
            if len(filtered) >= 6:
                break

        # Deterministic fallback boxes if image has no high-contrast text-like bands
        if not filtered:
            filtered = [
                (
                    int(w * 0.14),
                    int(h * 0.10),
                    max(80, int(w * 0.56)),
                    max(28, int(h * 0.10)),
                ),
                (
                    int(w * 0.18),
                    int(h * 0.80),
                    max(80, int(w * 0.48)),
                    max(22, int(h * 0.07)),
                ),
            ]

        detections: list[OCRDetection] = []
        for idx, (x, y, bw_box, bh_box) in enumerate(filtered):
            pad_x = 3
            pad_y = 2
            x1 = max(0, x - pad_x)
            y1 = max(0, y - pad_y)
            x2 = min(w, x + bw_box + pad_x)
            y2 = min(h, y + bh_box + pad_y)

            polygon = [
                PolygonPoint(x=float(x1), y=float(y1)),
                PolygonPoint(x=float(x2), y=float(y1)),
                PolygonPoint(x=float(x2), y=float(y2)),
                PolygonPoint(x=float(x1), y=float(y2)),
            ]
            bbox, rotation, font_size, fill_hex = estimate_text_attributes(image_bgr, polygon)
            mask = polygon_to_mask(polygon, (h, w))
            label = f"Text region {idx + 1}"
            detections.append(
                OCRDetection(
                    text=label,
                    polygon=polygon,
                    bbox=bbox,
                    rotation=rotation,
                    font_size=font_size,
                    fill_hex=fill_hex,
                    confidence=0.93,
                    mask=mask,
                )
            )
        return detections

    async def detect_text(self, image_bgr: np.ndarray) -> list[OCRDetection]:
        return await asyncio.to_thread(self._detect_sync, image_bgr)


class UnavailableOCRService(OCRService):
    """Stands in when the configured OCR engine cannot start.

    Calling it raises a clear error instead of silently returning placeholder
    labels, so Grab Text never invents words the image does not contain.
    """

    produces_text = False

    def __init__(self, detail: str) -> None:
        self.detail = detail

    async def detect_text(self, image_bgr: np.ndarray) -> list[OCRDetection]:
        raise RuntimeError(
            "Text recognition is unavailable in this backend build "
            f"({self.detail}). Install the bundled OCR models and ONNX Runtime."
        )


@dataclass(slots=True)
class _Recognizer:
    """One loaded PP-OCR recognition session plus its CTC character table."""

    session: Any
    input_name: str
    chars: list[str]
    label: str


def _pick_recognition(candidates: list[tuple[str, float]]) -> tuple[str, float]:
    """Pick the better reading when several recognizers saw the same crop.

    Only the Chinese model can emit CJK characters, so a CJK reading is the
    right answer for CJK text even when the English model is more confident
    about its Latin hallucination. On Latin text the English model is usually
    slightly sharper, so the highest confidence wins (longer text breaks ties).
    """
    best_text, best_conf = max(candidates, key=lambda item: (item[1], len(item[0])))
    for text, conf in candidates:
        if any(_is_cjk(ch) for ch in text) and conf >= 0.5 and conf >= best_conf * 0.7:
            return text, conf
    return best_text, best_conf


class PPOCROnnxService(OCRService):
    """Bundled PP-OCRv4 text pipeline running on ONNX Runtime (detection + recognition).

    Two ONNX graphs: a DBNet detector that finds text lines and CRNN/CTC
    recognizers that read each line. The English and Chinese recognizers are
    both loaded and both read every line; the better reading wins, so Chinese,
    English and mixed images all work without configuration. Runs fully
    on-device with no Python ML framework: the backend already ships ONNX
    Runtime for YOLO and LaMa.
    """

    produces_text = True

    def __init__(self, settings: Settings) -> None:
        try:
            import onnxruntime as ort
        except ImportError as exc:  # pragma: no cover - depends on install
            raise RuntimeError("onnxruntime is not installed") from exc

        self.model_dir = OCR_MODEL_DIR
        det_path = self.model_dir / "ch_PP-OCRv4_det_infer.onnx"
        lang = (settings.paddle_ocr_lang or "en").strip().lower()
        zh_rec = self.model_dir / "ch_PP-OCRv4_rec_infer.onnx"
        en_rec = self.model_dir / "en_PP-OCRv4_rec_infer.onnx"
        en_dict = self.model_dir / "en_dict.txt"
        # Try the language the user asked for first, then the other recognizer.
        ordered = [zh_rec, en_rec] if lang.startswith("zh") else [en_rec, zh_rec]
        rec_paths = [path for path in ordered if path.is_file()]
        if not rec_paths:
            rec_paths = [zh_rec]
        for path in (det_path, *rec_paths):
            if not path.is_file():
                raise RuntimeError(f"missing OCR model: {path.name}")

        options = ort.SessionOptions()
        options.intra_op_num_threads = max(1, min(4, (os_cpu_count() or 4)))
        options.inter_op_num_threads = 1
        options.log_severity_level = 3
        providers = ["CPUExecutionProvider"]
        self._det = ort.InferenceSession(str(det_path), options, providers=providers)
        self._det_input = self._det.get_inputs()[0].name

        # PP-OCR character table: blank at index 0, then the dictionary, then a
        # trailing space class. Chinese models embed the table in ONNX metadata;
        # the English model ships it as en_dict.txt.
        self._recognizers: list[_Recognizer] = []
        for rec_path in rec_paths:
            session = ort.InferenceSession(str(rec_path), options, providers=providers)
            meta = session.get_modelmeta().custom_metadata_map or {}
            if "character" in meta:
                chars = meta["character"].splitlines()
            elif rec_path == en_rec and en_dict.is_file():
                chars = en_dict.read_text(encoding="utf-8").splitlines()
            else:
                chars = []
            if not chars:
                raise RuntimeError("OCR recognizer has no character dictionary")
            self._recognizers.append(
                _Recognizer(
                    session=session,
                    input_name=session.get_inputs()[0].name,
                    chars=["<blank>"] + chars + [" "],
                    label=rec_path.stem,
                )
            )

    # ------------------------------------------------------------- detection
    def _detect_boxes(self, image_bgr: np.ndarray) -> list[tuple[float, float, float, float, float]]:
        h, w = image_bgr.shape[:2]
        if h < 8 or w < 8:
            return []
        # Cap the long side at 1280 px for speed; upscale very small inputs so
        # tiny UI text still has enough pixels to detect.
        if max(h, w) < 640:
            ratio = 640.0 / max(h, w)
        else:
            ratio = min(1.0, 1280.0 / max(h, w))
        rh = max(32, int(round(h * ratio / 32.0) * 32))
        rw = max(32, int(round(w * ratio / 32.0) * 32))
        sx, sy = rw / float(w), rh / float(h)
        resized = cv2.resize(image_bgr, (rw, rh), interpolation=cv2.INTER_LINEAR)
        blob = resized.astype(np.float32) / 255.0
        blob = (blob - 0.5) / 0.5
        blob = blob.transpose(2, 0, 1)[None].astype(np.float32)

        pred = self._det.run(None, {self._det_input: blob})[0]
        prob = pred[0, 0]
        mask = (prob > 0.3).astype(np.uint8)
        mask = cv2.dilate(mask, np.ones((2, 2), np.uint8))
        contours, _ = cv2.findContours(mask * 255, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)

        boxes: list[tuple[float, float, float, float, float]] = []
        ph, pw = prob.shape
        for contour in contours[:1000]:
            rect = cv2.minAreaRect(contour)
            (_, _), (rw_box, rh_box), _ = rect
            if min(rw_box, rh_box) < 3:
                continue
            pts = cv2.boxPoints(rect)
            bx0, bx1 = float(pts[:, 0].min()), float(pts[:, 0].max())
            by0, by1 = float(pts[:, 1].min()), float(pts[:, 1].max())
            # Box score: mean probability inside the rotated rectangle.
            cx0 = int(np.clip(math.floor(bx0), 0, pw - 1))
            cx1 = int(np.clip(math.ceil(bx1), 0, pw - 1))
            cy0 = int(np.clip(math.floor(by0), 0, ph - 1))
            cy1 = int(np.clip(math.ceil(by1), 0, ph - 1))
            sub = prob[cy0 : cy1 + 1, cx0 : cx1 + 1]
            poly = pts.copy()
            poly[:, 0] -= cx0
            poly[:, 1] -= cy0
            pmask = np.zeros(sub.shape, np.uint8)
            cv2.fillPoly(pmask, poly.astype(np.int32).reshape(1, -1, 2), 1)
            score = float(cv2.mean(sub, pmask)[0])
            if score < 0.5:
                continue
            # Unclip: expand the box by d = area * ratio / perimeter (DB postprocess).
            bw_box, bh_box = bx1 - bx0, by1 - by0
            d = bw_box * bh_box * 1.6 / max(2.0 * (bw_box + bh_box), 1e-6)
            nx0 = max(0.0, (bx0 - d) / sx)
            ny0 = max(0.0, (by0 - d) / sy)
            nx1 = min(float(w), (bx1 + d) / sx)
            ny1 = min(float(h), (by1 + d) / sy)
            if nx1 - nx0 < 4.0 or ny1 - ny0 < 4.0:
                continue
            boxes.append((nx0, ny0, nx1, ny1, score))

        return _sort_boxes(boxes)

    # ---------------------------------------------------------- recognition
    def _recognize_crop(self, crop: np.ndarray, recognizer: _Recognizer) -> tuple[str, float]:
        ch, cw = crop.shape[:2]
        if ch < 2 or cw < 2:
            return "", 0.0
        # Very tall crops are vertical text lines: rotate them to read across.
        if ch / float(cw) >= 1.5:
            crop = cv2.rotate(crop, cv2.ROTATE_90_COUNTERCLOCKWISE)
            ch, cw = crop.shape[:2]
        target_h = 48
        ratio = cw / float(ch)
        target_w = max(320, int(math.ceil(target_h * ratio)))
        target_w = min(4096, int(math.ceil(target_w / 8.0) * 8))
        resized = cv2.resize(crop, (target_w, target_h), interpolation=cv2.INTER_LINEAR)
        blob = resized.astype(np.float32) / 255.0
        blob = (blob - 0.5) / 0.5
        blob = blob.transpose(2, 0, 1)[None].astype(np.float32)
        logits = recognizer.session.run(None, {recognizer.input_name: blob})[0][0]  # (T, C) softmax
        indices = logits.argmax(axis=1).tolist()
        probs = logits.max(axis=1).tolist()

        out: list[str] = []
        kept_probs: list[float] = []
        prev = 0
        for idx, prob in zip(indices, probs):
            if idx != 0 and idx != prev:
                out.append(recognizer.chars[idx] if idx < len(recognizer.chars) else "")
                kept_probs.append(float(prob))
            prev = idx
        text = "".join(out).strip()
        confidence = float(np.mean(kept_probs)) if kept_probs else 0.0
        return text, confidence

    def _recognize_best(self, crop: np.ndarray) -> tuple[str, float]:
        """Read one crop with every loaded recognizer and keep the better text."""
        candidates: list[tuple[str, float]] = []
        for recognizer in self._recognizers:
            text, confidence = self._recognize_crop(crop, recognizer)
            if text:
                candidates.append((text, confidence))
        if not candidates:
            return "", 0.0
        return _pick_recognition(candidates)

    def _detect_sync(self, image_bgr: np.ndarray) -> list[OCRDetection]:
        h, w = image_bgr.shape[:2]
        boxes = self._detect_boxes(image_bgr)
        detections: list[OCRDetection] = []
        for x0, y0, x1, y1, _score in boxes:
            ix0, iy0 = int(math.floor(x0)), int(math.floor(y0))
            ix1, iy1 = int(math.ceil(x1)), int(math.ceil(y1))
            crop = image_bgr[max(0, iy0) : min(h, iy1), max(0, ix0) : min(w, ix1)]
            text, confidence = self._recognize_best(crop)
            if not text or confidence < 0.45:
                continue
            polygon = [
                PolygonPoint(x=float(x0), y=float(y0)),
                PolygonPoint(x=float(x1), y=float(y0)),
                PolygonPoint(x=float(x1), y=float(y1)),
                PolygonPoint(x=float(x0), y=float(y1)),
            ]
            # PP-OCR boxes carry unclip padding; shrink to the actual glyph ink so
            # the layer box and font size line up with the original words.
            polygon = tighten_text_polygon(image_bgr, polygon)
            bbox, rotation, font_size, fill_hex = estimate_text_attributes(
                image_bgr, polygon, text=text
            )
            mask = build_text_mask(image_bgr, polygon)
            detections.append(
                OCRDetection(
                    text=text,
                    polygon=polygon,
                    bbox=bbox,
                    rotation=rotation,
                    font_size=font_size,
                    fill_hex=fill_hex,
                    confidence=round(confidence, 4),
                    mask=mask,
                )
            )
        return detections

    async def detect_text(self, image_bgr: np.ndarray) -> list[OCRDetection]:
        return await asyncio.to_thread(self._detect_sync, image_bgr)


def os_cpu_count() -> int:
    try:
        import os

        return os.cpu_count() or 4
    except Exception:  # pragma: no cover
        return 4


def _sort_boxes(
    boxes: list[tuple[float, float, float, float, float]],
) -> list[tuple[float, float, float, float, float]]:
    """Order text boxes top-to-bottom, left-to-right within the same row."""
    if not boxes:
        return []
    heights = sorted(b[3] - b[1] for b in boxes)
    median_h = heights[len(heights) // 2] or 12.0
    ordered = sorted(boxes, key=lambda b: ((b[1] + b[3]) / 2.0, b[0]))
    rows: list[list[tuple[float, float, float, float, float]]] = []
    for box in ordered:
        cy = (box[1] + box[3]) / 2.0
        placed = False
        for row in rows:
            row_cy = sum((b[1] + b[3]) / 2.0 for b in row) / len(row)
            if abs(cy - row_cy) <= median_h * 0.6:
                row.append(box)
                placed = True
                break
        if not placed:
            rows.append([box])
    result: list[tuple[float, float, float, float, float]] = []
    for row in rows:
        result.extend(sorted(row, key=lambda b: b[0]))
    return result


class PaddleOCRService(OCRService):
    """Optional PaddleOCR text extractor with OpenCV color & font-size estimation.

    Kept for environments that install the Paddle extras. The paddle import is
    dynamic so PyInstaller does not pull the whole Paddle runtime into builds
    that use the bundled ONNX engine instead.
    """

    produces_text = True

    def __init__(self, settings: Settings) -> None:
        try:
            paddleocr = importlib.import_module("paddleocr")
        except Exception as exc:  # noqa: BLE001 - optional dependency
            raise RuntimeError(
                "PaddleOCR requires `paddleocr` and `paddlepaddle` installed. "
                "Use OCR_PROVIDER=onnx for the bundled offline OCR engine."
            ) from exc

        self.ocr = paddleocr.PaddleOCR(
            use_angle_cls=True,
            lang=settings.paddle_ocr_lang,
            use_gpu=settings.paddle_ocr_use_gpu,
            show_log=False,
            enable_mkldnn=False,
        )

    def _detect_sync(self, image_bgr: np.ndarray) -> list[OCRDetection]:
        h, w = image_bgr.shape[:2]
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
        raw_results = self.ocr.ocr(rgb, cls=True) or []

        detections: list[OCRDetection] = []
        for page in raw_results:
            if not page:
                continue
            for entry in page:
                pts_raw, (text_str, conf) = entry
                text = str(text_str).strip()
                if not text:
                    continue
                polygon = [PolygonPoint(x=float(pt[0]), y=float(pt[1])) for pt in pts_raw]
                bbox, rotation, font_size, fill_hex = estimate_text_attributes(
                    image_bgr, polygon, text=text
                )
                mask = build_text_mask(image_bgr, polygon)
                detections.append(
                    OCRDetection(
                        text=text,
                        polygon=polygon,
                        bbox=bbox,
                        rotation=rotation,
                        font_size=font_size,
                        fill_hex=fill_hex,
                        confidence=float(conf),
                        mask=mask,
                    )
                )
        return detections

    async def detect_text(self, image_bgr: np.ndarray) -> list[OCRDetection]:
        return await asyncio.to_thread(self._detect_sync, image_bgr)


def build_real_ocr_service(settings: Settings) -> OCRService:
    """Build a word-reading OCR engine (never the placeholder region detector).

    Used by Unflatten's local text mode, which needs real words regardless of
    the general OCR_PROVIDER default. Raises RuntimeError when no real engine
    can start.
    """
    if settings.ocr_provider == "paddle":
        try:
            return PaddleOCRService(settings)
        except Exception as exc:  # noqa: BLE001 - fall back to the bundled engine
            logger.warning("PaddleOCR unavailable (%s); using bundled ONNX OCR.", exc)
    return PPOCROnnxService(settings)


def build_ocr_service(settings: Settings) -> OCRService:
    """Resolve the configured OCR provider.

    * ``opencv``  — explicit typography-region detector (placeholder labels).
    * ``onnx``    — bundled PP-OCRv4 ONNX models on ONNX Runtime (default).
    * ``paddle``  — PaddleOCR when installed, otherwise the bundled ONNX engine.

    Local OCR runs fully on-device, so ``OFFLINE_ENGINE=true`` does not disable
    it. When a real engine is requested but cannot start, an
    :class:`UnavailableOCRService` is returned so callers fail with a clear
    message instead of silently inventing placeholder text.
    """
    if settings.ocr_provider == "opencv":
        return OpenCVTextRegionService()
    try:
        return build_real_ocr_service(settings)
    except Exception as exc:  # noqa: BLE001 - report at call time, not boot time
        logger.error("OCR engine could not start: %s", exc)
        return UnavailableOCRService(str(exc))
