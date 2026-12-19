"""Intelligent background reconstruction: scene context, engine routing, candidate ranking.

The evidence layer behind the clean-plate pipeline (report §14, "Intelligent
Background Reconstruction"). The pipeline's ``_rebuild_clean_plate`` fills the
hole with one user-chosen engine; this module adds the measurement side so the
pipeline can:

1. classify the scene around the hole (``analyze_context_ring``, §14.3),
2. route to the right engine automatically (``plan_reconstruction``, §14.5),
3. rank several filled candidates by image evidence (``score_reconstruction``
   / ``rank_reconstructions``, §14.9) and composite the winner safely
   (``enforce_protected_pixels``, §14.10).

Pure image analysis only: cv2 + numpy, no model runtimes, no network. Every
public function is total — degenerate inputs return neutral results instead of
raising, because this runs inside the interactive grab path.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from typing import Literal

import cv2
import numpy as np

# ---------------------------------------------------------------------------
# Report §14.5 routing thresholds.
SMALL_HOLE_PX = 900
"""Holes smaller than this many pixels are fast-filled with Telea (§14.5)."""
SMALL_HOLE_RATIO = 0.0015
"""...or smaller than ~0.15% of the image."""
SMOOTH_TELEA_MAX_RATIO = 0.02
"""Up to this hole ratio, even large smooth areas can take the instant Telea fill."""
TEXTURED_TEXTURE_ENERGY = 0.45
"""Texture energy above this (with few straight lines) means repeated texture."""
SMOOTH_TEXTURE_ENERGY = 0.22
"""Texture energy below this (with few lines) means a smooth surface."""
STRUCTURED_LINE_DENSITY = 0.08
"""Ring coverage by long straight edges above this, with coherent angles, is structure."""
TEXTURED_MAX_LINE_DENSITY = 0.08
"""'Textured' scenes must not already be explained by straight lines."""
SMOOTH_MAX_LINE_DENSITY = 0.08
"""'Smooth' scenes must be nearly line-free."""
COHERENT_HISTOGRAM_PEAK = 0.40
"""A single orientation bin holding this much line length counts as coherent."""

# Report §14.9 candidate-score weights.
WEIGHT_SEAM = 0.30
WEIGHT_GEOMETRY = 0.25
WEIGHT_TEXTURE = 0.20
WEIGHT_CONTEXT = 0.15
WEIGHT_ARTIFACTS = 0.10

_ANGLE_BINS = 8
_ANGLE_BIN_STEP = math.pi / _ANGLE_BINS
_MIN_RING_PX = 50
_EDGE_LO = 80
_EDGE_HI = 160
_GRADIENT_FLOOR = 25.0
_COHERENCE_R = 0.35


# ---------------------------------------------------------------------------
@dataclass(slots=True)
class ContextStats:
    """Evidence measured on the Context Ring around a hole (report §14.3)."""

    hole_area_ratio: float
    """hole px / image px, 0..1."""
    ring_color_std: float
    """0..1: normalized spread of ring colours (LAB std / 128)."""
    texture_energy: float
    """0..1: high-frequency energy in the ring (normalized Laplacian std)."""
    line_density: float
    """0..1: fraction of ring area covered by long straight edges (Hough)."""
    dominant_gradient_angle: float | None
    """radians of the dominant ring gradient direction, None if incoherent."""
    line_angle_histogram: list[float]
    """8 normalized bins of line orientations (sums to ~1)."""


@dataclass(slots=True)
class ReconstructionPlan:
    """Engine decision for a hole, with a one-line explanation (report §14.5)."""

    category: Literal["small_defect", "smooth", "textured", "structured", "complex"]
    recommended_engine: str
    """One of "telea" | "lama" | "auto_lama_multi" | "hosted"."""
    reason: str
    """One-line human-readable explanation for the UI."""


@dataclass(slots=True)
class ReconstructionScore:
    """Evidence-based quality scores for one filled candidate (report §14.9)."""

    engine: str
    seam: float
    """0..1 seam consistency (gradient continuity across the hole boundary)."""
    geometry: float
    """0..1 geometric continuation (long-line continuation across the hole)."""
    texture: float
    """0..1 texture continuity (ring vs filled-region statistics)."""
    context: float
    """0..1 contextual plausibility (colour-distribution match with ring)."""
    artifacts: float
    """0..1 absence-of-artifacts (no flat blocks / repeated-object ghosts)."""
    score: float
    """0.30*S + 0.25*G + 0.20*T + 0.15*C + 0.10*A (report §14.9 weights)."""
    note: str


# ---------------------------------------------------------------------------
# internal helpers
# ---------------------------------------------------------------------------
def _binary_mask(hole_mask: np.ndarray) -> np.ndarray:
    mask = np.asarray(hole_mask)
    if mask.ndim == 3:
        mask = mask[..., 0]
    return (mask > 0).astype(np.uint8)


def _context_ring(hole: np.ndarray, inner_radius: int, outer_radius: int) -> np.ndarray:
    """Context Ring = Dilate(M, outer) − Dilate(M, inner) (report §14.3)."""
    k_inner = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * inner_radius + 1,) * 2)
    k_outer = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * outer_radius + 1,) * 2)
    return cv2.subtract(cv2.dilate(hole, k_outer), cv2.dilate(hole, k_inner))


def _neutral_stats(hole_area_ratio: float) -> ContextStats:
    """Neutral evidence for degenerate rings: mild texture, no lines, no angle."""
    return ContextStats(
        hole_area_ratio=float(hole_area_ratio),
        ring_color_std=0.3,
        texture_energy=0.2,
        line_density=0.0,
        dominant_gradient_angle=None,
        line_angle_histogram=[1.0 / _ANGLE_BINS] * _ANGLE_BINS,
    )


def _neutral_score(note: str) -> ReconstructionScore:
    return ReconstructionScore(
        engine="", seam=0.5, geometry=0.5, texture=0.5, context=0.5,
        artifacts=0.5, score=0.5, note=note,
    )


def _detect_ring_lines(gray: np.ndarray, ring: np.ndarray, min_line_length: int) -> list[tuple[int, int, int, int, float]]:
    """Long straight segments whose votes lie inside the ring only."""
    edges = cv2.Canny(gray, _EDGE_LO, _EDGE_HI)
    edges_in_ring = cv2.bitwise_and(edges, edges, mask=ring)
    raw = cv2.HoughLinesP(
        edges_in_ring,
        rho=1,
        theta=np.pi / 180,
        threshold=max(10, min_line_length // 3),
        minLineLength=min_line_length,
        maxLineGap=6,
    )
    segments: list[tuple[int, int, int, int, float]] = []
    if raw is not None and len(raw) > 0:
        # HoughLinesP output is (N, 1, 4) on older OpenCV, (N, 4) on newer.
        for x1, y1, x2, y2 in np.asarray(raw).reshape(-1, 4).tolist():
            length = math.hypot(float(x2 - x1), float(y2 - y1))
            if length >= min_line_length:
                segments.append((x1, y1, x2, y2, length))
    return segments[:80]


def _angular_distance(a: float, b: float) -> float:
    """Distance between two mod-pi orientations, in [0, pi/2]."""
    d = abs(a - b) % math.pi
    return min(d, math.pi - d)


def _angle_histogram(segments: list[tuple[int, int, int, int, float]]) -> list[float]:
    """Line orientations weighted by segment length over 8 bins; uniform when no lines."""
    bins = [0.0] * _ANGLE_BINS
    total = 0.0
    for x1, y1, x2, y2, length in segments:
        orientation = math.atan2(float(y2 - y1), float(x2 - x1)) % math.pi
        idx = min(_ANGLE_BINS - 1, int(orientation / _ANGLE_BIN_STEP + 1e-9))
        bins[idx] += length
        total += length
    if total <= 0.0:
        return [1.0 / _ANGLE_BINS] * _ANGLE_BINS
    return [b / total for b in bins]


def _dominant_gradient_angle(
    gray: np.ndarray, ring: np.ndarray
) -> float | None:
    """Dominant gradient direction on the ring via double-angle circular mean."""
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, 3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, 3)
    mag = cv2.magnitude(gx, gy)
    sel = (ring > 0) & (mag > _GRADIENT_FLOOR)
    count = int(np.count_nonzero(sel))
    if count < 30:
        return None
    weights = mag[sel].astype(np.float64)
    angles = np.arctan2(gy[sel].astype(np.float64), gx[sel].astype(np.float64))
    vx = float(np.sum(weights * np.cos(2.0 * angles)))
    vy = float(np.sum(weights * np.sin(2.0 * angles)))
    resultant = math.hypot(vx, vy) / float(np.sum(weights))
    if resultant < _COHERENCE_R:
        return None
    angle = (0.5 * math.atan2(vy, vx)) % math.pi
    # A tiny negative double-angle wraps to ~pi, which is the same mod-pi
    # orientation as 0; snap it so callers see the canonical value.
    if angle >= math.pi - 1e-6:
        angle = 0.0
    return angle


def _min_line_length(h: int, w: int) -> int:
    # Must stay below the ring annulus width (~outer_radius - inner_radius),
    # otherwise no ring segment can ever extend across the hole.
    return max(11, min(h, w) // 20)


# ---------------------------------------------------------------------------
# §14.3 context analysis
# ---------------------------------------------------------------------------
def analyze_context_ring(
    image_bgr: np.ndarray,
    hole_mask: np.ndarray,
    inner_radius: int = 6,
    outer_radius: int = 28,
) -> ContextStats:
    """Measure the Context Ring = Dilate(M, outer) − Dilate(M, inner) (§14.3).

    Never raises: malformed shapes or degenerate rings (empty or < 50 px)
    return neutral stats (std=0.3, texture=0.2, line_density=0.0, angles None).
    """
    try:
        image = np.asarray(image_bgr)
        h, w = image.shape[:2]
        if image.ndim != 3 or image.shape[2] not in (1, 3, 4):
            return _neutral_stats(0.0)
        hole = _binary_mask(hole_mask)
        if hole.ndim != 2 or hole.shape != (h, w):
            return _neutral_stats(0.0)
        hole_px = int(cv2.countNonZero(hole))
        ratio = hole_px / float(h * w)
        ring = _context_ring(hole, max(0, int(inner_radius)), max(0, int(outer_radius)))
        ring_px = int(cv2.countNonZero(ring))
        if ring_px < _MIN_RING_PX:
            return _neutral_stats(ratio)

        if image.shape[2] == 1:
            gray = image[..., 0]
            lab = cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)
            lab = cv2.cvtColor(lab, cv2.COLOR_BGR2LAB)
        else:
            gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
            lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
        ring_bool = ring > 0

        # Colour spread: mean LAB std over channels, normalized by half the range.
        ring_lab = lab[ring_bool].astype(np.float32)
        ring_color_std = float(np.clip(ring_lab.std(axis=0).mean() / 128.0, 0.0, 1.0))

        # Texture: Laplacian std on the ring, normalized (§14.3).
        lap = cv2.Laplacian(gray, cv2.CV_32F, ksize=1)
        texture_energy = float(np.clip(math.sqrt(max(float(lap[ring_bool].var()), 0.0)) / 30.0, 0.0, 1.0))

        # Long straight edges (Hough) restricted to the ring, and their orientations.
        segments = _detect_ring_lines(gray, ring, _min_line_length(h, w))
        drawn = np.zeros((h, w), np.uint8)
        for x1, y1, x2, y2, _length in segments:
            cv2.line(drawn, (x1, y1), (x2, y2), 1, 1)
        covered = int(np.count_nonzero(drawn & ring))
        line_density = float(np.clip(covered / float(ring_px), 0.0, 1.0))
        histogram = _angle_histogram(segments)

        dominant = _dominant_gradient_angle(gray, ring)
        return ContextStats(
            hole_area_ratio=ratio,
            ring_color_std=ring_color_std,
            texture_energy=texture_energy,
            line_density=line_density,
            dominant_gradient_angle=dominant,
            line_angle_histogram=histogram,
        )
    except Exception:
        return _neutral_stats(0.0)


# ---------------------------------------------------------------------------
# §14.5 engine routing
# ---------------------------------------------------------------------------
def _angles_coherent(stats: ContextStats) -> bool:
    if stats.dominant_gradient_angle is not None:
        return True
    return bool(stats.line_angle_histogram) and max(stats.line_angle_histogram) >= COHERENT_HISTOGRAM_PEAK


def plan_reconstruction(stats: ContextStats, hole_px: int, image_px: int) -> ReconstructionPlan:
    """Route a hole to an engine from ring evidence (report §14.5).

    Order: fast small-defect path first, then structure (lines win over
    texture), then repeated texture, then smooth surfaces, and everything
    else — complex semantic scenes and big holes — goes to the hosted model.
    """
    ratio = (hole_px / image_px) if image_px > 0 else stats.hole_area_ratio
    texture = float(np.clip(stats.texture_energy, 0.0, 1.0))
    lines = float(np.clip(stats.line_density, 0.0, 1.0))

    if hole_px < SMALL_HOLE_PX or ratio < SMALL_HOLE_RATIO:
        return ReconstructionPlan(
            category="small_defect",
            recommended_engine="telea",
            reason="Small blemish — the instant OpenCV Telea fill will blend it in.",
        )
    if texture >= TEXTURED_TEXTURE_ENERGY and lines < TEXTURED_MAX_LINE_DENSITY:
        return ReconstructionPlan(
            category="textured",
            recommended_engine="lama",
            reason="Repeated floor texture detected around the hole; using the local LaMa repair model.",
        )
    if lines >= STRUCTURED_LINE_DENSITY and _angles_coherent(stats):
        return ReconstructionPlan(
            category="structured",
            recommended_engine="auto_lama_multi",
            reason="Straight lines run into the hole; running several LaMa passes to keep them continuous.",
        )
    if texture < SMOOTH_TEXTURE_ENERGY and lines < SMOOTH_MAX_LINE_DENSITY:
        if ratio <= SMOOTH_TELEA_MAX_RATIO:
            return ReconstructionPlan(
                category="smooth",
                recommended_engine="telea",
                reason="Smooth, low-detail background — the fast Telea fill blends cleanly.",
            )
        return ReconstructionPlan(
            category="smooth",
            recommended_engine="lama",
            reason="Large smooth hole — using the local LaMa repair model for a cleaner blend.",
        )
    return ReconstructionPlan(
        category="complex",
        recommended_engine="hosted",
        reason="Complex scene or very large hole — using the hosted model, with local LaMa as fallback.",
    )


# ---------------------------------------------------------------------------
# §14.10 protected pixels
# ---------------------------------------------------------------------------
def enforce_protected_pixels(
    original: np.ndarray, generated: np.ndarray, hole_mask: np.ndarray
) -> np.ndarray:
    """Composite H*Generated + (1−H)*Original with a 1px feather (report §14.10).

    Outside the (feathered) hole the output is bit-identical to ``original``;
    strictly inside the hole it is bit-identical to ``generated``; the 1px hole
    rim blends at 50%. Raises ValueError on mismatched shapes.
    """
    original_arr = np.asarray(original)
    generated_arr = np.asarray(generated)
    if original_arr.shape != generated_arr.shape:
        raise ValueError("original and generated shapes must match")
    if original_arr.dtype != np.uint8 or generated_arr.dtype != np.uint8:
        raise ValueError("original and generated must be uint8")
    hole = _binary_mask(hole_mask)
    if hole.ndim != 2 or hole.shape != original_arr.shape[:2]:
        raise ValueError("hole_mask must be a 2D binary mask matching the image")

    if cv2.countNonZero(hole) == 0:
        return original_arr.copy()
    if int(np.count_nonzero(hole)) == hole.size:
        return generated_arr.copy()

    # Feather: hole rim pixels (adjacent to non-hole) blend at 50%. The erode
    # replicates borders so a hole touching the image edge keeps full strength.
    eroded = cv2.erode(hole, np.ones((3, 3), np.uint8), borderType=cv2.BORDER_REPLICATE)
    boundary = (hole > 0) & (eroded == 0)
    alpha = hole.astype(np.float32)
    alpha[boundary] = 0.5

    if original_arr.ndim == 3:
        alpha = alpha[..., None]
    blended = alpha * generated_arr.astype(np.float32) + (1.0 - alpha) * original_arr.astype(np.float32)
    return np.rint(blended).astype(np.uint8)


# ---------------------------------------------------------------------------
# §14.9 candidate scoring
# ---------------------------------------------------------------------------
def _lab_histogram(values: np.ndarray) -> np.ndarray:
    """Normalized 32-bin histogram of one LAB channel."""
    bins = np.clip((values.astype(np.int32) // 8), 0, 31)
    hist = np.bincount(bins.ravel(), minlength=32).astype(np.float64)
    total = hist.sum()
    return hist / total if total > 0 else hist


def _histogram_emd(hole_values: np.ndarray, ring_values: np.ndarray) -> float:
    """1D earth-mover-style distance between two 32-bin histograms (0..1)."""
    if hole_values.size == 0 or ring_values.size == 0:
        return 0.5
    cdf_h = np.cumsum(_lab_histogram(hole_values))
    cdf_r = np.cumsum(_lab_histogram(ring_values))
    return float(np.clip(np.abs(cdf_h - cdf_r).sum() / 32.0, 0.0, 1.0))


def _largest_flat_fraction(flat_labels: np.ndarray, region: np.ndarray) -> float:
    """Largest flat connected component's area inside `region`, over region px."""
    ids, counts = np.unique(flat_labels[region > 0], return_counts=True)
    counts = counts[ids != 0]
    region_px = float(np.count_nonzero(region))
    if counts.size == 0 or region_px <= 0:
        return 0.0
    return float(np.clip(counts.max() / region_px, 0.0, 1.0))


def score_reconstruction(
    original: np.ndarray,
    candidate_bgr: np.ndarray,
    hole_mask: np.ndarray,
    stats: ContextStats,
) -> ReconstructionScore:
    """Score one filled candidate purely from image evidence (report §14.9).

    S: seam gradient discontinuity vs the ring's own gradient scale.
    G: continuation of coherent ring Hough lines across the hole.
    T: LAB-histogram (32-bin, earth-mover-style) + Laplacian-variance match
       between the filled hole and the ring.
    C: colour-mean match between filled hole and ring.
    A: artifact penalty from flat blocks and high-frequency spikes in the fill.
    Never raises: degenerate holes (empty, image-covering, or rings < 50 px)
    return neutral 0.5 scores.
    """
    try:
        original_arr = np.asarray(original)
        candidate = np.asarray(candidate_bgr)
        if original_arr.ndim != 3 or candidate.shape != original_arr.shape:
            return _neutral_score("Candidate does not match the original image — neutral score.")
        hole = _binary_mask(hole_mask)
        if hole.shape != original_arr.shape[:2]:
            return _neutral_score("Hole mask does not match the image — neutral score.")
        h, w = original_arr.shape[:2]
        hole_px = int(cv2.countNonZero(hole))
        image_px = h * w
        if hole_px == 0 or hole_px >= image_px:
            return _neutral_score("Degenerate hole — no evidence to score.")

        ring = _context_ring(hole, 6, 28)
        ring_px = int(cv2.countNonZero(ring))
        if ring_px < _MIN_RING_PX:
            return _neutral_score("Degenerate context ring — no evidence to score.")

        ring_bool = ring > 0
        gray_orig = cv2.cvtColor(original_arr, cv2.COLOR_BGR2GRAY)
        gray_cand = cv2.cvtColor(candidate, cv2.COLOR_BGR2GRAY)
        lab_orig = cv2.cvtColor(original_arr, cv2.COLOR_BGR2LAB)
        lab_cand = cv2.cvtColor(candidate, cv2.COLOR_BGR2LAB)

        hole_er = cv2.erode(hole, np.ones((5, 5), np.uint8), borderType=cv2.BORDER_REPLICATE)
        if cv2.countNonZero(hole_er) == 0:
            hole_er = hole
        hole_er_bool = hole_er > 0

        # --- S: seam continuity (inner ±3 px band vs the ring's gradient scale).
        k7 = np.ones((7, 7), np.uint8)
        band = cv2.subtract(cv2.dilate(hole, k7), cv2.erode(hole, k7, borderType=cv2.BORDER_REPLICATE))
        gx = cv2.Sobel(gray_cand, cv2.CV_32F, 1, 0, 3)
        gy = cv2.Sobel(gray_cand, cv2.CV_32F, 0, 1, 3)
        grad_cand = cv2.magnitude(gx, gy)
        gx_o = cv2.Sobel(gray_orig, cv2.CV_32F, 1, 0, 3)
        gy_o = cv2.Sobel(gray_orig, cv2.CV_32F, 0, 1, 3)
        grad_orig = cv2.magnitude(gx_o, gy_o)

        seam_grad = float(grad_cand[band > 0].mean()) if np.count_nonzero(band) else 0.0
        ring_grads = grad_orig[ring_bool]
        ref = float(ring_grads.mean() + ring_grads.std())
        seam = float(np.clip(1.0 - max(0.0, seam_grad - ref) / max(ref, 60.0), 0.0, 1.0))

        # --- G: geometric continuation of coherent ring lines across the hole.
        segments = _detect_ring_lines(gray_orig, ring, _min_line_length(h, w))
        if stats.dominant_gradient_angle is not None:
            edge_direction = (stats.dominant_gradient_angle + math.pi / 2) % math.pi
            segments = [
                s for s in segments
                if _angular_distance(math.atan2(float(s[3] - s[1]), float(s[2] - s[0])), edge_direction) <= math.pi / 6
            ]
        geometry = 0.5
        if segments:
            canvas = np.zeros((h, w), np.uint8)
            for x1, y1, x2, y2, length in segments:
                dx, dy = (x2 - x1) / length, (y2 - y1) / length
                reach = length + 2 * 28
                pa = (int(round(x1 - dx * reach)), int(round(y1 - dy * reach)))
                pb = (int(round(x2 + dx * reach)), int(round(y2 + dy * reach)))
                cv2.line(canvas, pa, pb, 1, 1)
            ext = (canvas > 0) & hole_er_bool
            ext_px = int(np.count_nonzero(ext))
            if ext_px >= 15:
                cand_edges = cv2.dilate(cv2.Canny(gray_cand, _EDGE_LO, _EDGE_HI), np.ones((3, 3), np.uint8))
                matched = int(np.count_nonzero(ext & (cand_edges > 0)))
                geometry = float(np.clip(matched / ext_px, 0.0, 1.0))

        # --- T: texture continuity (32-bin LAB histograms + Laplacian variance).
        hist_dist = float(np.mean([
            _histogram_emd(lab_cand[..., c][hole_er_bool], lab_orig[..., c][ring_bool])
            for c in range(3)
        ]))
        lap_orig = cv2.Laplacian(gray_orig, cv2.CV_32F, ksize=1)
        lap_cand = cv2.Laplacian(gray_cand, cv2.CV_32F, ksize=1)
        var_hole = float(lap_cand[hole_er_bool].var())
        var_ring = float(lap_orig[ring_bool].var())
        lap_penalty = float(np.clip(abs(math.log((var_hole + 4.0) / (var_ring + 4.0))) / math.log(16.0), 0.0, 1.0))
        texture = float(np.clip(1.0 - 0.5 * hist_dist - 0.5 * lap_penalty, 0.0, 1.0))

        # --- C: contextual colour plausibility (Lab means, clipped at 128).
        hole_mean = lab_cand[hole_er_bool].astype(np.float64).mean(axis=0)
        ring_mean = lab_orig[ring_bool].astype(np.float64).mean(axis=0)
        dist = float(np.linalg.norm(hole_mean - ring_mean))
        context = float(np.clip(1.0 - dist / 128.0, 0.0, 1.0))

        # --- A: artifact penalty (flat blocks + high-frequency anomaly spikes).
        flat_cand = (grad_cand < 3.0).astype(np.uint8)
        flat_orig = (grad_orig < 3.0).astype(np.uint8)
        _, labels_cand, _, _ = cv2.connectedComponentsWithStats(flat_cand, connectivity=4)
        _, labels_orig, _, _ = cv2.connectedComponentsWithStats(flat_orig, connectivity=4)
        flat_hole = _largest_flat_fraction(labels_cand, hole_er)
        flat_ring = _largest_flat_fraction(labels_orig, ring)
        block_penalty = float(np.clip((flat_hole - flat_ring - 0.15) / 0.5, 0.0, 1.0))

        spike_threshold = float(np.percentile(np.abs(lap_orig[ring_bool]), 98)) + 10.0
        spike_fraction = float(np.mean(np.abs(lap_cand[hole_er_bool]) > spike_threshold))
        spike_penalty = float(np.clip(spike_fraction / 0.12, 0.0, 1.0))
        artifacts = float(np.clip(1.0 - 0.6 * block_penalty - 0.4 * spike_penalty, 0.0, 1.0))

        score = float(np.clip(
            WEIGHT_SEAM * seam + WEIGHT_GEOMETRY * geometry + WEIGHT_TEXTURE * texture
            + WEIGHT_CONTEXT * context + WEIGHT_ARTIFACTS * artifacts,
            0.0, 1.0,
        ))

        components = {
            "seam": seam, "geometry": geometry, "texture": texture,
            "context": context, "artifacts": artifacts,
        }
        weakest = min(components, key=components.get)
        if components[weakest] < 0.6:
            note = f"weakest signal: {weakest} ({components[weakest]:.2f})"
        else:
            note = "fill matches its surroundings on all checks"
        return ReconstructionScore(
            engine="", seam=seam, geometry=geometry, texture=texture,
            context=context, artifacts=artifacts, score=score, note=note,
        )
    except Exception:
        return _neutral_score("Scoring failed — neutral score.")


def rank_reconstructions(
    original: np.ndarray,
    candidates: list[tuple[str, np.ndarray]],
    hole_mask: np.ndarray,
    stats: ContextStats,
) -> list[ReconstructionScore]:
    """Score every candidate and return them sorted by score, best first.

    The sort is stable: candidates with equal scores keep their input order.
    """
    scored = [
        replace(score_reconstruction(original, candidate, hole_mask, stats), engine=str(name))
        for name, candidate in candidates
    ]
    return sorted(scored, key=lambda item: -item.score)
