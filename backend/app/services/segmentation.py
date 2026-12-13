from __future__ import annotations

import asyncio
import base64
import io
import json
import math
from abc import ABC, abstractmethod
from dataclasses import dataclass

import cv2
import httpx
import numpy as np
from PIL import Image

from app.config import Settings
from app.schemas.project import BoxPrompt, PointPrompt, PolygonPoint, PolygonPrompt, StrokePrompt
from app.services.detector import Detection, build_object_detector
from app.services.object_refine import detect_region_candidates, snap_to_whole_object
from app.utils.image_ops import encode_png, polygon_to_mask, refine_object_mask


@dataclass(slots=True)
class SegmentationResult:
    mask: np.ndarray  # uint8 binary mask (0 or 255), shape (H, W)
    confidence: float
    prompt_summary: str
    label: str = "Object"


class SegmentationService(ABC):
    """Abstract segmentation service (SAM 2 family or deterministic OpenCV engine)."""

    detector_name: str = ""

    @abstractmethod
    async def segment_prompt(
        self,
        image_bgr: np.ndarray,
        point: PointPrompt | None = None,
        box: BoxPrompt | None = None,
    ) -> SegmentationResult:
        """Segment a single object given a point or bounding-box prompt."""

    @abstractmethod
    async def auto_detect_objects(
        self,
        image_bgr: np.ndarray,
        max_objects: int = 6,
        allow_fallback: bool = True,
    ) -> list[SegmentationResult]:
        """Automatically detect prominent foreground objects.

        `allow_fallback` is retained for API compatibility; the production engine
        never invents placeholder objects.
        """

    @abstractmethod
    async def segment_points(
        self,
        image_bgr: np.ndarray,
        points: list[PointPrompt],
    ) -> SegmentationResult:
        """Segment one object from multiple clicked points (positive and negative prompts)."""

    @abstractmethod
    async def segment_stroke(
        self,
        image_bgr: np.ndarray,
        stroke: StrokePrompt,
    ) -> SegmentationResult:
        """Segment the object indicated by a painted brush stroke."""

    @staticmethod
    def _stroke_mask(stroke: StrokePrompt, shape: tuple[int, int]) -> np.ndarray:
        """Rasterize a brush stroke polyline into a binary mask of the given (h, w)."""
        h, w = shape
        mask = np.zeros((h, w), dtype=np.uint8)
        half = max(2.0, stroke.width / 2.0)
        for i in range(len(stroke.points) - 1):
            p0 = (int(round(stroke.points[i].x)), int(round(stroke.points[i].y)))
            p1 = (int(round(stroke.points[i + 1].x)), int(round(stroke.points[i + 1].y)))
            cv2.line(mask, p0, p1, 255, max(2, int(round(stroke.width))), cv2.LINE_AA)
        # Round end caps
        for point in (stroke.points[0], stroke.points[-1]):
            cv2.circle(mask, (int(round(point.x)), int(round(point.y))), int(round(half)), 255, -1)
        return mask

    async def segment_polygon(
        self,
        image_bgr: np.ndarray,
        polygon: PolygonPrompt,
    ) -> SegmentationResult:
        """Segment inside a freehand or polygonal lasso.

        Providers without a native mask-prompt API fall back to a box prompt clipped
        by the user-drawn polygon, so the lasso always defines the outer boundary.
        """
        h, w = image_bgr.shape[:2]
        lasso_mask = polygon_to_mask(polygon.points, (h, w))
        xs = [point.x for point in polygon.points]
        ys = [point.y for point in polygon.points]
        x1 = max(0.0, min(xs))
        y1 = max(0.0, min(ys))
        x2 = min(float(w), max(xs))
        y2 = min(float(h), max(ys))
        box = BoxPrompt(
            x=x1,
            y=y1,
            width=max(1.0, x2 - x1),
            height=max(1.0, y2 - y1),
        )
        base = await self.segment_prompt(image_bgr, box=box)
        refined = cv2.bitwise_and(base.mask, lasso_mask)
        if int(np.count_nonzero(refined)) < 25:
            refined = lasso_mask
        return SegmentationResult(
            mask=refined,
            confidence=base.confidence,
            prompt_summary=f"polygon({len(polygon.points)}pts)",
            label=base.label,
        )

    async def select_by_text(
        self,
        image_bgr: np.ndarray,
        prompt: str,
        max_candidates: int = 6,
    ) -> list[SegmentationResult]:
        """Return auto-detected candidates ranked by dominance and prompt relevance."""
        # Imported lazily to avoid a module-level cycle with selection.py.
        from app.services.selection import rank_candidates

        candidates = await self.auto_detect_objects(image_bgr, max_candidates)
        return [item.result for item in rank_candidates(image_bgr, candidates, prompt)]


def seed_radius_for(width: int, height: int) -> int:
    return max(8, min(28, int(min(width, height) * 0.02)))


def _bbox_iou(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> float:
    ax1, ay1, aw, ah = a
    bx1, by1, bw, bh = b
    ax2, ay2 = ax1 + aw, ay1 + ah
    bx2, by2 = bx1 + bw, by1 + bh

    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0, ix2 - ix1), max(0, iy2 - iy1)
    inter = iw * ih
    if inter == 0:
        return 0.0
    union = aw * ah + bw * bh - inter
    return inter / max(1, union)


class OpenCVSegmentationService(SegmentationService):
    """Deterministic whole-object segmentation using OpenCV, available without a GPU.

    When a local detector model is available it names objects and supplies a tight box
    per object. The colour segmenter then cuts the object inside that box, so the edge
    stays exact. Without the model every step still works from silhouettes.
    """

    def __init__(self, settings: Settings | None = None) -> None:
        self.detector = None
        self.detector_name = ""
        self._cache_key: tuple[int, int, bytes] | None = None
        self._cache_value: list[Detection] = []
        if settings is None or settings.detection_provider != "yolo":
            return
        detector = build_object_detector(
            settings.yolo_model_path, settings.yolo_confidence, settings.yolo_iou
        )
        if detector is not None:
            self.detector = detector
            self.detector_name = detector.model_name

    def detections(self, image_bgr: np.ndarray, limit: int = 20) -> list[Detection]:
        """Detected object boxes, cached for repeat prompts on the same image."""
        if self.detector is None:
            return []
        h, w = image_bgr.shape[:2]
        thumb = cv2.resize(image_bgr, (32, 32), interpolation=cv2.INTER_AREA)
        key = (w, h, thumb.tobytes())
        if self._cache_key == key:
            return self._cache_value[:limit]
        found = self.detector.detect(image_bgr, limit)
        self._cache_key = key
        self._cache_value = found
        return found[:limit]

    def _detection_at(
        self, image_bgr: np.ndarray, px: int, py: int
    ) -> Detection | None:
        """Smallest detected object that contains the click point."""
        best: Detection | None = None
        for det in self.detections(image_bgr):
            if (
                det.x <= px <= det.x + det.width
                and det.y <= py <= det.y + det.height
            ):
                if best is None or det.width * det.height < best.width * best.height:
                    best = det
        return best

    @staticmethod
    def _mask_from_detection(image_bgr: np.ndarray, det: Detection) -> np.ndarray:
        """Cut the object inside a detected box with GrabCut on a padded crop."""
        h, w = image_bgr.shape[:2]
        pad = int(max(4, 0.05 * max(det.width, det.height)))
        x1 = max(0, int(det.x) - pad)
        y1 = max(0, int(det.y) - pad)
        x2 = min(w, int(det.x + det.width) + pad + 1)
        y2 = min(h, int(det.y + det.height) + pad + 1)
        mask = np.zeros((h, w), dtype=np.uint8)
        if x2 - x1 < 12 or y2 - y1 < 12:
            cv2.rectangle(mask, (x1, y1), (max(x1, x2 - 1), max(y1, y2 - 1)), 255, -1)
            return mask

        crop = image_bgr[y1:y2, x1:x2]
        ch, cw = crop.shape[:2]
        fg = np.zeros((ch, cw), dtype=np.uint8)
        try:
            if float(np.std(crop)) > 3.0:
                gc = np.zeros((ch, cw), dtype=np.uint8)
                cv2.grabCut(
                    crop,
                    gc,
                    (1, 1, cw - 2, ch - 2),
                    np.zeros((1, 65), np.float64),
                    np.zeros((1, 65), np.float64),
                    3,
                    cv2.GC_INIT_WITH_RECT,
                )
                fg = np.where(
                    (gc == cv2.GC_FGD) | (gc == cv2.GC_PR_FGD), 255, 0
                ).astype(np.uint8)
        except cv2.error:
            fg = np.zeros((ch, cw), dtype=np.uint8)

        area = int(np.count_nonzero(fg))
        if area < max(36, int(0.08 * cw * ch)) or area > int(0.92 * cw * ch):
            # GrabCut found nothing usable (an object that touches the crop edge does
            # this). Keep the detected box itself: it is tight, and the matte trims the
            # background inside it at cutout time.
            cv2.rectangle(
                mask,
                (int(det.x), int(det.y)),
                (max(int(det.x), int(det.x + det.width) - 1), max(int(det.y), int(det.y + det.height) - 1)),
                255,
                -1,
            )
            return mask

        fg = refine_object_mask(fg)
        mask[y1:y2, x1:x2] = fg
        return mask

    def _segment_points_sync(
        self, image_bgr: np.ndarray, points: list[PointPrompt]
    ) -> SegmentationResult:
        h, w = image_bgr.shape[:2]
        positives = [p for p in points if p.label == 1]
        negatives = [p for p in points if p.label == 0]
        if not positives:
            raise ValueError("At least one positive point is required.")

        anchor = positives[0]
        px = max(0, min(w - 1, int(round(anchor.x))))
        py = max(0, min(h - 1, int(round(anchor.y))))

        # Flood fill supplies the seed; snapping promotes it to the complete object
        # instead of leaving a small colour patch selected.
        ff_mask = np.zeros((h + 2, w + 2), dtype=np.uint8)
        work = image_bgr.copy()
        flags = 4 | (255 << 8) | cv2.FLOODFILL_MASK_ONLY | cv2.FLOODFILL_FIXED_RANGE
        cv2.floodFill(work, ff_mask, (px, py), 255, (16, 16, 16), (16, 16, 16), flags)
        flood_region = ff_mask[1:-1, 1:-1]
        flood_area = int(np.count_nonzero(flood_region))
        negative_violations = sum(int(flood_region[max(0, min(h - 1, int(round(n.y)))), max(0, min(w - 1, int(round(n.x))))]) for n in negatives)

        if 80 <= flood_area <= int(0.45 * h * w) and negative_violations == 0:
            refined, confidence, provenance = snap_to_whole_object(
                image_bgr, flood_region, (px, py)
            )
            for negative in negatives:
                nx = max(0, min(w - 1, int(round(negative.x))))
                ny = max(0, min(h - 1, int(round(negative.y))))
                cv2.circle(refined, (nx, ny), max(6, seed_radius_for(w, h)), 0, -1)
            summary = f"points({len(positives)}pos,{len(negatives)}neg):{provenance}"
            return SegmentationResult(mask=refined, confidence=confidence, prompt_summary=summary, label="Object")

        # GrabCut seeded by every clicked point: positives as sure-foreground, negatives as
        # sure-background, with a modest provisional region around them.
        gc_mask = np.full((h, w), cv2.GC_PR_BGD, dtype=np.uint8)
        seed_r = max(8, min(28, int(min(w, h) * 0.02)))
        for i, point in enumerate(positives):
            cx = max(0, min(w - 1, int(round(point.x))))
            cy = max(0, min(h - 1, int(round(point.y))))
            radius0 = seed_r if i == 0 else max(6, seed_r // 2)
            cv2.circle(gc_mask, (cx, cy), radius0 * 2, cv2.GC_PR_FGD, -1)
            cv2.circle(gc_mask, (cx, cy), radius0, cv2.GC_FGD, -1)
        for point in negatives:
            bx = max(0, min(w - 1, int(round(point.x))))
            by = max(0, min(h - 1, int(round(point.y))))
            cv2.circle(gc_mask, (bx, by), seed_r * 3, cv2.GC_BGD, -1)

        bgd_model = np.zeros((1, 65), dtype=np.float64)
        fgd_model = np.zeros((1, 65), dtype=np.float64)
        try:
            cv2.grabCut(image_bgr, gc_mask, None, bgd_model, fgd_model, 5, cv2.GC_INIT_WITH_MASK)
            fg = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
            # Keep components that contain at least one positive click.
            num_labels, labels = cv2.connectedComponents(fg)
            keep = np.zeros((h, w), dtype=np.uint8)
            for point in positives:
                lb = int(labels[max(0, min(h - 1, int(round(point.y)))), max(0, min(w - 1, int(round(point.x))))])
                if lb > 0:
                    keep[labels == lb] = 255
            fg = cv2.bitwise_and(fg, keep)
            if int(np.count_nonzero(fg)) >= 80:
                refined, confidence, provenance = snap_to_whole_object(
                    image_bgr, fg, (float(anchor.x), float(anchor.y))
                )
                for negative in negatives:
                    nx = max(0, min(w - 1, int(round(negative.x))))
                    ny = max(0, min(h - 1, int(round(negative.y))))
                    cv2.circle(refined, (nx, ny), seed_radius_for(w, h) * 3, 0, -1)
                summary = f"points({len(positives)}pos,{len(negatives)}neg):{provenance}"
                return SegmentationResult(mask=refined, confidence=confidence, prompt_summary=summary, label="Object")
        except cv2.error:
            pass

        # Deterministic fallback: ellipse around the union of positive clicks.
        xs = np.array([max(0, min(w - 1, int(round(p.x)))) for p in positives], dtype=np.int32)
        ys = np.array([max(0, min(h - 1, int(round(p.y)))) for p in positives], dtype=np.int32)
        cx, cy = int(np.mean(xs)), int(np.mean(ys))
        radius_x = max(24, int(np.max(np.abs(xs - cx))) + 24)
        radius_y = max(24, int(np.max(np.abs(ys - cy))) + 24)
        fallback = np.zeros((h, w), dtype=np.uint8)
        cv2.ellipse(fallback, (cx, cy), (radius_x, radius_y), 0, 0, 360, 255, -1)
        summary = f"points({len(positives)}pos,{len(negatives)}neg)"
        return SegmentationResult(mask=fallback, confidence=0.82, prompt_summary=summary, label="Object")

    def _segment_stroke_sync(
        self, image_bgr: np.ndarray, stroke: StrokePrompt
    ) -> SegmentationResult:
        h, w = image_bgr.shape[:2]
        painted = self._stroke_mask(stroke, (h, w))
        if int(np.count_nonzero(painted)) < 25:
            return SegmentationResult(
                mask=painted, confidence=0.78, prompt_summary="stroke()", label="Object"
            )

        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        gc_mask = np.full((h, w), cv2.GC_BGD, dtype=np.uint8)
        gc_mask[painted > 0] = cv2.GC_PR_FGD
        gc_mask[cv2.erode(painted, kernel) > 0] = cv2.GC_FGD
        # Allow GrabCut to reclaim a generous band around the stroke so a brush stroke across
        # an object grows to the object's full extent, while everything far away stays
        # background so the stroke alone defines which object is meant.
        band = cv2.dilate(painted, kernel, iterations=10) - painted
        gc_mask[band > 0] = cv2.GC_PR_BGD

        bgd_model = np.zeros((1, 65), dtype=np.float64)
        fgd_model = np.zeros((1, 65), dtype=np.float64)
        mask = painted
        try:
            cv2.grabCut(image_bgr, gc_mask, None, bgd_model, fgd_model, 4, cv2.GC_INIT_WITH_MASK)
            fg = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
            # Keep only the connected components that overlap the painted stroke.
            num_labels, labels = cv2.connectedComponents(fg)
            stroke_labels = set(int(v) for v in np.unique(labels[painted > 0])) - {0}
            keep = np.zeros((h, w), dtype=np.uint8)
            for lb in stroke_labels:
                keep[labels == lb] = 255
            refined = keep
            area = int(np.count_nonzero(refined))
            painted_area = int(np.count_nonzero(painted))
            if 0.6 * painted_area <= area <= int(0.85 * h * w):
                refined = cv2.morphologyEx(refined, cv2.MORPH_CLOSE, kernel)
                mask = refined
        except cv2.error:
            pass

        return SegmentationResult(
            mask=mask, confidence=0.92, prompt_summary="stroke()", label="Object"
        )

    def _segment_box_sync(self, image_bgr: np.ndarray, box: BoxPrompt) -> SegmentationResult:
        h, w = image_bgr.shape[:2]
        x1 = max(0, min(w - 2, int(round(box.x))))
        y1 = max(0, min(h - 2, int(round(box.y))))
        bw = max(2, min(w - x1, int(round(box.width))))
        bh = max(2, min(h - y1, int(round(box.height))))

        mask = np.zeros((h, w), dtype=np.uint8)
        roi = image_bgr[y1 : y1 + bh, x1 : x1 + bw]

        # A learned detector match inside the drawn box gives the whole object and its
        # name. The box must overlap the found object well, or the user meant a part.
        best = None
        best_iou = 0.0
        for det in self.detections(image_bgr):
            iou = _bbox_iou(
                (x1, y1, bw, bh),
                (int(det.x), int(det.y), int(det.width), int(det.height)),
            )
            if iou > best_iou:
                best, best_iou = det, iou
        if best is not None and best_iou >= 0.45:
            detected_mask = self._mask_from_detection(image_bgr, best)
            if int(np.count_nonzero(detected_mask)) >= 25:
                return SegmentationResult(
                    mask=detected_mask,
                    confidence=round(float(best.confidence), 3),
                    prompt_summary=f"detector_box({best.label})",
                    label=best.label.title(),
                )

        # Attempt GrabCut if ROI is large enough and has visual variance
        if bw >= 16 and bh >= 16 and float(np.std(roi)) > 4.0 and x1 + bw < w and y1 + bh < h:
            gc_mask = np.zeros((h, w), dtype=np.uint8)
            bgd_model = np.zeros((1, 65), dtype=np.float64)
            fgd_model = np.zeros((1, 65), dtype=np.float64)
            try:
                cv2.grabCut(
                    image_bgr,
                    gc_mask,
                    (x1, y1, bw, bh),
                    bgd_model,
                    fgd_model,
                    4,
                    cv2.GC_INIT_WITH_RECT,
                )
                fg = np.where(
                    (gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD),
                    255,
                    0,
                ).astype(np.uint8)
                area = int(np.count_nonzero(fg))
                if area >= max(36, int(0.08 * bw * bh)):
                    mask, _, _ = snap_to_whole_object(
                        image_bgr, fg, (x1 + bw / 2.0, y1 + bh / 2.0)
                    )
            except cv2.error:
                pass

        if int(np.count_nonzero(mask)) < 25:
            cv2.rectangle(mask, (x1, y1), (x1 + bw - 1, y1 + bh - 1), 255, -1)

        return SegmentationResult(
            mask=mask,
            confidence=0.92,
            prompt_summary=f"box({x1},{y1},{bw},{bh})",
            label="Object",
        )

    def _segment_point_sync(self, image_bgr: np.ndarray, point: PointPrompt) -> SegmentationResult:
        h, w = image_bgr.shape[:2]
        px = max(0, min(w - 1, int(round(point.x))))
        py = max(0, min(h - 1, int(round(point.y))))

        # 0. A learned detector knows which object lies under the click. Use its box so
        # the cutout starts from the whole object instead of a colour patch.
        detected = self._detection_at(image_bgr, px, py)
        if detected is not None:
            mask = self._mask_from_detection(image_bgr, detected)
            if int(mask[py, px]) > 0 and int(np.count_nonzero(mask)) >= 25:
                return SegmentationResult(
                    mask=mask,
                    confidence=round(float(detected.confidence), 3),
                    prompt_summary=f"detector_point({detected.label})",
                    label=detected.label.title(),
                )

        # 1. Try color flood-fill around the clicked point (excels on graphics, logos, flat objects)
        ff_mask = np.zeros((h + 2, w + 2), dtype=np.uint8)
        work = image_bgr.copy()
        flags = 4 | (255 << 8) | cv2.FLOODFILL_MASK_ONLY | cv2.FLOODFILL_FIXED_RANGE
        cv2.floodFill(work, ff_mask, (px, py), 255, (18, 18, 18), (18, 18, 18), flags)
        flood_region = ff_mask[1:-1, 1:-1]
        flood_area = int(np.count_nonzero(flood_region))

        total_area = h * w
        if 80 <= flood_area <= int(0.45 * total_area):
            refined, confidence, provenance = snap_to_whole_object(
                image_bgr, flood_region, (float(px), float(py))
            )
            return SegmentationResult(
                mask=refined,
                confidence=confidence,
                prompt_summary=f"point({px},{py}):{provenance}",
                label="Object",
            )

        # 2. Try local GrabCut around a patch centered on (px, py)
        patch_r = max(48, min(180, int(min(w, h) * 0.22)))
        rx1 = max(1, px - patch_r)
        ry1 = max(1, py - patch_r)
        rx2 = min(w - 2, px + patch_r)
        ry2 = min(h - 2, py + patch_r)
        rw = max(16, rx2 - rx1)
        rh = max(16, ry2 - ry1)

        gc_mask = np.full((h, w), cv2.GC_BGD, dtype=np.uint8)
        gc_mask[ry1:ry2, rx1:rx2] = cv2.GC_PR_BGD
        seed_r = max(8, min(28, patch_r // 4))
        cv2.circle(gc_mask, (px, py), seed_r * 2, cv2.GC_PR_FGD, -1)
        cv2.circle(gc_mask, (px, py), seed_r, cv2.GC_FGD, -1)

        bgd_model = np.zeros((1, 65), dtype=np.float64)
        fgd_model = np.zeros((1, 65), dtype=np.float64)
        try:
            cv2.grabCut(
                image_bgr,
                gc_mask,
                None,
                bgd_model,
                fgd_model,
                4,
                cv2.GC_INIT_WITH_MASK,
            )
            fg = np.where(
                (gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD),
                255,
                0,
            ).astype(np.uint8)
            # Keep only the connected component containing (px, py)
            num_labels, labels = cv2.connectedComponents(fg)
            clicked_label = int(labels[py, px])
            if clicked_label > 0:
                comp = np.where(labels == clicked_label, 255, 0).astype(np.uint8)
                comp_area = int(np.count_nonzero(comp))
                if 80 <= comp_area <= int(0.65 * total_area):
                    refined, confidence, provenance = snap_to_whole_object(
                        image_bgr, comp, (float(px), float(py))
                    )
                    return SegmentationResult(
                        mask=refined,
                        confidence=confidence,
                        prompt_summary=f"point({px},{py}):{provenance}",
                        label="Object",
                    )
        except cv2.error:
            pass

        # 3. Deterministic elliptical fallback centered on the click point
        fallback = np.zeros((h, w), dtype=np.uint8)
        axes = (max(24, min(w // 6, 90)), max(24, min(h // 6, 90)))
        cv2.ellipse(fallback, (px, py), axes, 0, 0, 360, 255, -1)
        return SegmentationResult(
            mask=fallback,
            confidence=0.82,
            prompt_summary=f"point({px},{py})",
            label="Object",
        )

    def _segment_polygon_sync(
        self, image_bgr: np.ndarray, polygon: PolygonPrompt
    ) -> SegmentationResult:
        h, w = image_bgr.shape[:2]
        lasso = polygon_to_mask(polygon.points, (h, w))
        if int(np.count_nonzero(lasso)) < 25:
            return SegmentationResult(
                mask=lasso,
                confidence=0.78,
                prompt_summary=f"polygon({len(polygon.points)}pts)",
                label="Object",
            )

        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
        gc_mask = np.full((h, w), cv2.GC_BGD, dtype=np.uint8)
        gc_mask[lasso > 0] = cv2.GC_PR_FGD
        gc_mask[cv2.erode(lasso, kernel) > 0] = cv2.GC_FGD
        border = cv2.dilate(lasso, kernel) - lasso
        gc_mask[border > 0] = cv2.GC_PR_BGD

        bgd_model = np.zeros((1, 65), dtype=np.float64)
        fgd_model = np.zeros((1, 65), dtype=np.float64)
        mask = lasso.copy()
        try:
            cv2.grabCut(
                image_bgr,
                gc_mask,
                None,
                bgd_model,
                fgd_model,
                4,
                cv2.GC_INIT_WITH_MASK,
            )
            fg = np.where(
                (gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD),
                255,
                0,
            ).astype(np.uint8)
            refined = cv2.bitwise_and(fg, lasso)
            if int(np.count_nonzero(refined)) >= 25:
                mask = refined
        except cv2.error:
            pass

        return SegmentationResult(
            mask=mask,
            confidence=0.93,
            prompt_summary=f"polygon({len(polygon.points)}pts)",
            label="Object",
        )

    def _auto_detect_sync(
        self, image_bgr: np.ndarray, max_objects: int, allow_fallback: bool = True
    ) -> list[SegmentationResult]:
        h, w = image_bgr.shape[:2]
        img_area = h * w

        # 1. Learned detector first: real object boxes with class names, largest first.
        detected_results: list[SegmentationResult] = []
        used_boxes: list[tuple[int, int, int, int]] = []
        for det in self.detections(image_bgr):
            box = (int(det.x), int(det.y), int(det.width), int(det.height))
            if any(_bbox_iou(box, prev) > 0.6 for prev in used_boxes):
                continue
            mask = self._mask_from_detection(image_bgr, det)
            area = int(np.count_nonzero(mask))
            if area < 25 or area > 0.92 * img_area:
                continue
            used_boxes.append(box)
            detected_results.append(
                SegmentationResult(
                    mask=mask,
                    confidence=round(float(det.confidence), 3),
                    prompt_summary=f"detector({det.label})",
                    label=det.label.title(),
                )
            )
            if len(detected_results) >= max_objects:
                break

        # Estimate border median background color to separate foreground silhouettes
        border_pixels = np.concatenate(
            [
                image_bgr[0, :, :],
                image_bgr[-1, :, :],
                image_bgr[:, 0, :],
                image_bgr[:, -1, :],
            ],
            axis=0,
        )
        bg_median = np.median(border_pixels, axis=0).astype(np.float32)
        diff = np.linalg.norm(image_bgr.astype(np.float32) - bg_median[None, None, :], axis=2)

        gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
        blurred = cv2.GaussianBlur(gray, (5, 5), 0)
        edges = cv2.Canny(blurred, 40, 130)

        fg_thresh = (diff > 26.0).astype(np.uint8) * 255
        combined = cv2.bitwise_or(fg_thresh, edges)
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
        closed = cv2.morphologyEx(combined, cv2.MORPH_CLOSE, kernel, iterations=2)

        contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        candidates: list[tuple[float, tuple[int, int, int, int], np.ndarray]] = []

        for cnt in contours:
            x, y, bw, bh = cv2.boundingRect(cnt)
            box_area = bw * bh
            cnt_area = cv2.contourArea(cnt)
            if cnt_area < max(400.0, img_area * 0.012):
                continue
            if box_area > img_area * 0.78:
                continue
            aspect = bw / max(1.0, float(bh))
            # Skip ultra-thin horizontal/vertical lines
            if aspect > 8.0 or aspect < 0.125:
                continue

            mask = np.zeros((h, w), dtype=np.uint8)
            cv2.drawContours(mask, [cnt], -1, 255, -1)
            candidates.append((cnt_area, (x, y, bw, bh), mask))

        # Subject-aware ranking: a compact, central, high-contrast region outranks a large
        # diffuse one (same dominance model as AI text-select), instead of raw area order.
        from app.services.selection import _dominance_score

        scored: list[tuple[float, float, tuple[int, int, int, int], np.ndarray]] = []
        for cnt_area, bbox, mask in candidates:
            dominance = _dominance_score(mask, image_bgr, 0.9)
            scored.append((dominance, cnt_area, bbox, mask))
        scored.sort(key=lambda item: item[0], reverse=True)
        candidates = [(area, bbox, mask) for _, area, bbox, mask in scored]

        selected: list[SegmentationResult] = []
        selected_boxes: list[tuple[int, int, int, int]] = []
        for idx, (area, bbox, mask) in enumerate(candidates):
            if any(_bbox_iou(bbox, prev) > 0.45 for prev in selected_boxes):
                continue
            selected_boxes.append(bbox)
            conf = round(min(0.97, 0.84 + 0.13 * min(1.0, area / (img_area * 0.25))), 3)
            selected.append(
                SegmentationResult(
                    mask=mask,
                    confidence=conf,
                    prompt_summary=f"auto_contour_{idx + 1}",
                    label=f"Object {len(selected) + 1}",
                )
            )
            if len(selected) >= max_objects:
                break

        # Combine both engines: named detector objects first, then silhouettes that the
        # detector did not find (flat graphics, logos, objects outside the COCO classes).
        combined = list(detected_results)
        for seg in selected:
            if len(combined) >= max_objects:
                break
            ys, xs = np.where(seg.mask > 0)
            if len(xs) == 0:
                continue
            box = (int(xs.min()), int(ys.min()), int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1))
            if any(_bbox_iou(box, prev) > 0.4 for prev in used_boxes):
                continue
            used_boxes.append(box)
            combined.append(seg)

        # Most certain candidates first, so the hover preview and layer order show what
        # the engine trusts most instead of a weak guess on top.
        combined.sort(key=lambda item: item.confidence, reverse=True)

        # No fabricated objects: if the image contains no detectable silhouette,
        # return an empty list and let the UI explain that a manual prompt is needed.
        return combined

    async def segment_prompt(
        self,
        image_bgr: np.ndarray,
        point: PointPrompt | None = None,
        box: BoxPrompt | None = None,
    ) -> SegmentationResult:
        if box is not None:
            return await asyncio.to_thread(self._segment_box_sync, image_bgr, box)
        if point is not None:
            return await asyncio.to_thread(self._segment_point_sync, image_bgr, point)
        raise ValueError("Either `point` or `box` prompt must be provided.")

    async def segment_points(
        self,
        image_bgr: np.ndarray,
        points: list[PointPrompt],
    ) -> SegmentationResult:
        return await asyncio.to_thread(self._segment_points_sync, image_bgr, points)

    async def segment_stroke(
        self,
        image_bgr: np.ndarray,
        stroke: StrokePrompt,
    ) -> SegmentationResult:
        return await asyncio.to_thread(self._segment_stroke_sync, image_bgr, stroke)

    async def segment_polygon(
        self,
        image_bgr: np.ndarray,
        polygon: PolygonPrompt,
    ) -> SegmentationResult:
        return await asyncio.to_thread(self._segment_polygon_sync, image_bgr, polygon)

    async def auto_detect_objects(
        self,
        image_bgr: np.ndarray,
        max_objects: int = 6,
        allow_fallback: bool = True,
    ) -> list[SegmentationResult]:
        return await asyncio.to_thread(
            self._auto_detect_sync, image_bgr, max_objects, allow_fallback
        )


class ReplicateSAM2Service(SegmentationService):
    """SAM 2 via Replicate HTTP Predictions API."""

    def __init__(self, settings: Settings) -> None:
        self.api_token = settings.replicate_api_token
        self.version = settings.replicate_sam2_version
        if not self.api_token:
            raise ValueError("REPLICATE_API_TOKEN is required for SAM2_PROVIDER=replicate.")

    @staticmethod
    def _to_data_uri(image_bgr: np.ndarray) -> str:
        png_bytes = encode_png(image_bgr)
        b64 = base64.b64encode(png_bytes).decode("ascii")
        return f"data:image/png;base64,{b64}"

    async def _run_prediction(self, inputs: dict[str, object]) -> dict[str, object]:
        headers = {
            "Authorization": f"Bearer {self.api_token}",
            "Content-Type": "application/json",
        }
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                "https://api.replicate.com/v1/predictions",
                headers=headers,
                json={"version": self.version, "input": inputs},
            )
            resp.raise_for_status()
            prediction = resp.json()
            poll_url = prediction["urls"]["get"]

            for _ in range(90):
                status = prediction.get("status")
                if status == "succeeded":
                    return prediction
                if status in ("failed", "canceled"):
                    raise RuntimeError(f"Replicate SAM 2 prediction {status}: {prediction.get('error')}")
                await asyncio.sleep(1.5)
                poll_resp = await client.get(poll_url, headers=headers)
                poll_resp.raise_for_status()
                prediction = poll_resp.json()

        raise TimeoutError("Timed out waiting for Replicate SAM 2 prediction.")

    @staticmethod
    async def _download_mask(url: str, shape: tuple[int, int]) -> np.ndarray:
        h, w = shape
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            with Image.open(io.BytesIO(resp.content)) as img:
                gray = img.convert("L").resize((w, h), Image.Resampling.NEAREST)
                arr = np.array(gray, dtype=np.uint8)
                return np.where(arr > 127, 255, 0).astype(np.uint8)

    async def segment_prompt(
        self,
        image_bgr: np.ndarray,
        point: PointPrompt | None = None,
        box: BoxPrompt | None = None,
    ) -> SegmentationResult:
        h, w = image_bgr.shape[:2]
        inputs: dict[str, object] = {
            "image": self._to_data_uri(image_bgr),
            "multimask_output": False,
        }
        if point is not None:
            inputs["point_coords"] = f"{int(round(point.x))},{int(round(point.y))}"
            inputs["point_labels"] = str(point.label)
            summary = f"replicate_point({int(point.x)},{int(point.y)})"
        elif box is not None:
            x2 = int(round(box.x + box.width))
            y2 = int(round(box.y + box.height))
            inputs["box"] = f"{int(round(box.x))},{int(round(box.y))},{x2},{y2}"
            summary = f"replicate_box({int(box.x)},{int(box.y)},{int(box.width)},{int(box.height)})"
        else:
            raise ValueError("Either `point` or `box` prompt must be provided.")

        pred = await self._run_prediction(inputs)
        output = pred.get("output")
        mask_url = output[0] if isinstance(output, list) else output
        if not isinstance(mask_url, str):
            raise RuntimeError(f"Unexpected Replicate SAM 2 output format: {output}")

        mask = await self._download_mask(mask_url, (h, w))
        return SegmentationResult(mask=mask, confidence=0.95, prompt_summary=summary, label="Object")

    async def segment_points(
        self,
        image_bgr: np.ndarray,
        points: list[PointPrompt],
    ) -> SegmentationResult:
        h, w = image_bgr.shape[:2]
        if not points:
            raise ValueError("At least one point prompt is required.")
        coords = [[int(round(p.x)), int(round(p.y))] for p in points]
        labels = [int(p.label) for p in points]
        pred = await self._run_prediction(
            {
                "image": self._to_data_uri(image_bgr),
                "multimask_output": False,
                "point_coords": json.dumps(coords),
                "point_labels": json.dumps(labels),
            }
        )
        output = pred.get("output")
        mask_url = output[0] if isinstance(output, list) else output
        if not isinstance(mask_url, str):
            raise RuntimeError(f"Unexpected Replicate SAM 2 output format: {output}")
        mask = await self._download_mask(mask_url, (h, w))
        pos = sum(1 for p in points if p.label == 1)
        neg = len(points) - pos
        return SegmentationResult(
            mask=mask,
            confidence=0.95,
            prompt_summary=f"replicate_points({pos}pos,{neg}neg)",
            label="Object",
        )

    async def segment_stroke(
        self,
        image_bgr: np.ndarray,
        stroke: StrokePrompt,
    ) -> SegmentationResult:
        """Replicate SAM 2 has no native stroke prompt: send brush samples as positive points."""
        points = _sample_stroke_as_points(stroke)
        result = await self.segment_points(image_bgr, points)
        result.prompt_summary = "replicate_stroke()"
        return result

    async def auto_detect_objects(
        self,
        image_bgr: np.ndarray,
        max_objects: int = 6,
        allow_fallback: bool = True,
    ) -> list[SegmentationResult]:
        h, w = image_bgr.shape[:2]
        pred = await self._run_prediction(
            {
                "image": self._to_data_uri(image_bgr),
                "points_per_side": 16,
                "pred_iou_thresh": 0.86,
                "stability_score_thresh": 0.92,
            }
        )
        output = pred.get("output")
        urls: list[str] = []
        if isinstance(output, dict) and isinstance(output.get("individual_masks"), list):
            urls = [u for u in output["individual_masks"] if isinstance(u, str)]
        elif isinstance(output, list):
            urls = [u for u in output if isinstance(u, str)]
        elif isinstance(output, str):
            urls = [output]

        results: list[SegmentationResult] = []
        for idx, url in enumerate(urls[:max_objects]):
            mask = await self._download_mask(url, (h, w))
            area = int(np.count_nonzero(mask))
            if area < 100 or area > int(0.85 * h * w):
                continue
            results.append(
                SegmentationResult(
                    mask=mask,
                    confidence=0.94,
                    prompt_summary=f"replicate_auto_{idx + 1}",
                    label=f"Object {len(results) + 1}",
                )
            )
        return results


class HuggingFaceSAM2Service(SegmentationService):
    """SAM 2 via HuggingFace Inference API."""

    def __init__(self, settings: Settings) -> None:
        self.token = settings.huggingface_api_token
        self.model = settings.huggingface_sam2_model
        if not self.token:
            raise ValueError("HUGGINGFACE_API_TOKEN is required for SAM2_PROVIDER=huggingface.")

    async def _query(self, image_bgr: np.ndarray, parameters: dict[str, object]) -> list[dict[str, object]]:
        png_bytes = encode_png(image_bgr)
        b64 = base64.b64encode(png_bytes).decode("ascii")
        headers = {"Authorization": f"Bearer {self.token}"}
        url = f"https://api-inference.huggingface.co/models/{self.model}"
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                url,
                headers=headers,
                json={"inputs": b64, "parameters": parameters},
            )
            resp.raise_for_status()
            data = resp.json()
            if isinstance(data, dict) and "error" in data:
                raise RuntimeError(f"HuggingFace SAM 2 error: {data['error']}")
            return data if isinstance(data, list) else [data]

    @staticmethod
    def _decode_hf_mask(mask_b64: str, shape: tuple[int, int]) -> np.ndarray:
        h, w = shape
        raw = base64.b64decode(mask_b64)
        with Image.open(io.BytesIO(raw)) as img:
            gray = img.convert("L").resize((w, h), Image.Resampling.NEAREST)
            arr = np.array(gray, dtype=np.uint8)
            return np.where(arr > 127, 255, 0).astype(np.uint8)

    async def segment_prompt(
        self,
        image_bgr: np.ndarray,
        point: PointPrompt | None = None,
        box: BoxPrompt | None = None,
    ) -> SegmentationResult:
        h, w = image_bgr.shape[:2]
        params: dict[str, object] = {}
        if point is not None:
            params["points"] = [[[int(round(point.x)), int(round(point.y))]]]
            params["labels"] = [[point.label]]
            summary = f"hf_point({int(point.x)},{int(point.y)})"
        elif box is not None:
            params["boxes"] = [[
                int(round(box.x)),
                int(round(box.y)),
                int(round(box.x + box.width)),
                int(round(box.y + box.height)),
            ]]
            summary = f"hf_box({int(box.x)},{int(box.y)})"
        else:
            raise ValueError("Either `point` or `box` prompt must be provided.")

        items = await self._query(image_bgr, params)
        best = max(items, key=lambda it: float(it.get("score", 0.0)))
        mask = self._decode_hf_mask(str(best["mask"]), (h, w))
        return SegmentationResult(
            mask=mask,
            confidence=float(best.get("score", 0.9)),
            prompt_summary=summary,
            label="Object",
        )

    async def segment_points(
        self,
        image_bgr: np.ndarray,
        points: list[PointPrompt],
    ) -> SegmentationResult:
        h, w = image_bgr.shape[:2]
        if not points:
            raise ValueError("At least one point prompt is required.")
        params: dict[str, object] = {
            "points": [[[int(round(p.x)), int(round(p.y))] for p in points]],
            "labels": [[int(p.label) for p in points]],
        }
        items = await self._query(image_bgr, params)
        best = max(items, key=lambda it: float(it.get("score", 0.0)))
        mask = self._decode_hf_mask(str(best["mask"]), (h, w))
        pos = sum(1 for p in points if p.label == 1)
        neg = len(points) - pos
        return SegmentationResult(
            mask=mask,
            confidence=float(best.get("score", 0.9)),
            prompt_summary=f"hf_points({pos}pos,{neg}neg)",
            label="Object",
        )

    async def segment_stroke(
        self,
        image_bgr: np.ndarray,
        stroke: StrokePrompt,
    ) -> SegmentationResult:
        """HuggingFace SAM 2 has no native stroke prompt: send brush samples as points."""
        points = _sample_stroke_as_points(stroke)
        result = await self.segment_points(image_bgr, points)
        result.prompt_summary = "hf_stroke()"
        return result

    async def auto_detect_objects(
        self,
        image_bgr: np.ndarray,
        max_objects: int = 6,
        allow_fallback: bool = True,
    ) -> list[SegmentationResult]:
        h, w = image_bgr.shape[:2]
        items = await self._query(image_bgr, {"points_per_batch": 32})
        results: list[SegmentationResult] = []
        for idx, item in enumerate(items[:max_objects]):
            if "mask" not in item:
                continue
            mask = self._decode_hf_mask(str(item["mask"]), (h, w))
            results.append(
                SegmentationResult(
                    mask=mask,
                    confidence=float(item.get("score", 0.9)),
                    prompt_summary=f"hf_auto_{idx + 1}",
                    label=f"Object {len(results) + 1}",
                )
            )
        return results


class LocalSAM2Service(SegmentationService):
    """Local PyTorch SAM 2 predictor when `sam2` and model checkpoints are installed."""

    def __init__(self, settings: Settings) -> None:
        self.checkpoint = settings.local_sam2_checkpoint
        self.config = settings.local_sam2_config
        try:
            import torch  # noqa: F401
            from sam2.build_sam import build_sam2  # noqa: F401
            from sam2.sam2_image_predictor import SAM2ImagePredictor  # noqa: F401
        except ImportError as exc:
            raise RuntimeError(
                "Local SAM 2 requires `torch` and `sam2` packages installed. "
                "Use OFFLINE_ENGINE=true or SAM2_PROVIDER=replicate/huggingface."
            ) from exc

        if not self.checkpoint:
            raise ValueError("LOCAL_SAM2_CHECKPOINT is required when SAM2_PROVIDER=local.")

        import torch
        from sam2.automatic_mask_generator import SAM2AutomaticMaskGenerator
        from sam2.build_sam import build_sam2
        from sam2.sam2_image_predictor import SAM2ImagePredictor

        device = "cuda" if torch.cuda.is_available() else "cpu"
        model = build_sam2(self.config, self.checkpoint, device=device)
        self.predictor = SAM2ImagePredictor(model)
        self.mask_generator = SAM2AutomaticMaskGenerator(model)

    def _predict_sync(
        self,
        image_bgr: np.ndarray,
        point: PointPrompt | None,
        box: BoxPrompt | None,
    ) -> SegmentationResult:
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
        self.predictor.set_image(rgb)
        if point is not None:
            masks, scores, _ = self.predictor.predict(
                point_coords=np.array([[point.x, point.y]]),
                point_labels=np.array([point.label]),
                multimask_output=True,
            )
            summary = f"local_sam2_point({int(point.x)},{int(point.y)})"
        elif box is not None:
            box_arr = np.array([box.x, box.y, box.x + box.width, box.y + box.height])
            masks, scores, _ = self.predictor.predict(
                box=box_arr[None, :],
                multimask_output=False,
            )
            summary = f"local_sam2_box({int(box.x)},{int(box.y)})"
        else:
            raise ValueError("Either `point` or `box` prompt must be provided.")

        best_idx = int(np.argmax(scores))
        mask = np.where(masks[best_idx] > 0, 255, 0).astype(np.uint8)
        return SegmentationResult(
            mask=mask,
            confidence=float(scores[best_idx]),
            prompt_summary=summary,
            label="Object",
        )

    def _auto_sync(self, image_bgr: np.ndarray, max_objects: int) -> list[SegmentationResult]:
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
        raw_masks = self.mask_generator.generate(rgb)
        h, w = image_bgr.shape[:2]
        raw_masks.sort(key=lambda m: m["area"], reverse=True)
        results: list[SegmentationResult] = []
        for idx, item in enumerate(raw_masks):
            area = int(item["area"])
            if area < 0.01 * h * w or area > 0.8 * h * w:
                continue
            seg = np.where(item["segmentation"], 255, 0).astype(np.uint8)
            results.append(
                SegmentationResult(
                    mask=seg,
                    confidence=float(item.get("predicted_iou", 0.9)),
                    prompt_summary=f"local_sam2_auto_{idx + 1}",
                    label=f"Object {len(results) + 1}",
                )
            )
            if len(results) >= max_objects:
                break
        return results

    async def segment_prompt(
        self,
        image_bgr: np.ndarray,
        point: PointPrompt | None = None,
        box: BoxPrompt | None = None,
    ) -> SegmentationResult:
        return await asyncio.to_thread(self._predict_sync, image_bgr, point, box)

    async def segment_points(
        self,
        image_bgr: np.ndarray,
        points: list[PointPrompt],
    ) -> SegmentationResult:
        if not points:
            raise ValueError("At least one point prompt is required.")
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
        self.predictor.set_image(rgb)
        coords = np.array([[p.x, p.y] for p in points], dtype=np.float32)
        labels = np.array([p.label for p in points], dtype=np.int32)
        masks, scores, _ = self.predictor.predict(
            point_coords=coords,
            point_labels=labels,
            multimask_output=True,
        )
        best_idx = int(np.argmax(scores))
        mask = np.where(masks[best_idx] > 0, 255, 0).astype(np.uint8)
        pos = sum(1 for p in points if p.label == 1)
        neg = len(points) - pos
        return SegmentationResult(
            mask=mask,
            confidence=float(scores[best_idx]),
            prompt_summary=f"local_sam2_points({pos}pos,{neg}neg)",
            label="Object",
        )

    async def segment_stroke(
        self,
        image_bgr: np.ndarray,
        stroke: StrokePrompt,
    ) -> SegmentationResult:
        """SAM 2 has no native brush input: send dense stroke samples as positive points."""
        points = _sample_stroke_as_points(stroke)
        return await self.segment_points(image_bgr, points)

    async def auto_detect_objects(
        self,
        image_bgr: np.ndarray,
        max_objects: int = 6,
        allow_fallback: bool = True,
    ) -> list[SegmentationResult]:
        return await asyncio.to_thread(self._auto_sync, image_bgr, max_objects)


def _sample_stroke_as_points(stroke: StrokePrompt, spacing: float = 24.0) -> list[PointPrompt]:
    """Sample a brush stroke polyline at even spacing so remote models receive usable prompts."""
    sampled: list[PointPrompt] = []
    accumulated = 0.0
    prev: PolygonPoint | None = None
    segments = [*stroke.points, stroke.points[-1]]
    for point in segments:
        if prev is None:
            prev = point
            sampled.append(PointPrompt(x=point.x, y=point.y, label=1))
            continue
        dx, dy = point.x - prev.x, point.y - prev.y
        seg_len = math.hypot(dx, dy)
        if seg_len == 0:
            continue
        accumulated += seg_len
        while accumulated >= spacing:
            t = 1.0 - (accumulated - spacing) / seg_len
            sampled.append(PointPrompt(x=prev.x + dx * t, y=prev.y + dy * t, label=1))
            accumulated -= spacing
        prev = point
    if not sampled:
        sampled.append(PointPrompt(x=stroke.points[0].x, y=stroke.points[0].y, label=1))
    return sampled[:64]


def build_segmentation_service(settings: Settings) -> SegmentationService:
    if settings.use_offline_engine or settings.sam2_provider == "opencv":
        return OpenCVSegmentationService(settings)
    if settings.sam2_provider == "replicate":
        return ReplicateSAM2Service(settings)
    if settings.sam2_provider == "huggingface":
        return HuggingFaceSAM2Service(settings)
    if settings.sam2_provider == "local":
        return LocalSAM2Service(settings)
    return OpenCVSegmentationService(settings)
