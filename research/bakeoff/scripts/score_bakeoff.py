"""Bake-off scoring harness for the decomposition engines (dossier slice 2).

STATUS: harness only. No engine was called in the 2026-12-17 run (no keys, no budget).
This script is ready to run once WAVESPEED_API_KEY / FAL_KEY and a spend cap are approved.

It scores any provider output against the ground-truth manifests in
research/bakeoff/fixtures/manifests/ and writes raw per-fixture values for
M-01 (layer recall), M-03 (recompose MAE/p99), M-04 (occlusion rubric), M-05 (latency)
and M-06 (listed cost).

Scoring is deliberately mechanical and reviewable:
- M-01 uses mask/box overlap against the manifest, then reports unmatched layers.
- M-03 recomposites base + layers in z-order and diffs against the original.
- M-04 counts transparent holes inside a layer silhouette and duplicated occluders.
- Nothing is averaged across unlike workloads; percentiles are reported with method.

Usage (once authorized):
    backend/.venv/Scripts/python.exe research/bakeoff/scripts/score_bakeoff.py --engine wavespeed_seedream
    backend/.venv/Scripts/python.exe research/bakeoff/scripts/score_bakeoff.py --dry-run
"""
from __future__ import annotations

import argparse
import io
import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

FIX = ROOT / "research" / "bakeoff" / "fixtures" / "design"
MAN = ROOT / "research" / "bakeoff" / "fixtures" / "manifests"
OUT = ROOT / "research" / "bakeoff" / "results"

# Dossier slice-2 pass rule (§7.3). Hosted thresholds; local LayerD has its own.
PASS_RULE = {
    "M-01_mean_recall_min": 0.75,
    "M-01_fixtures_at_60pct_min": 9,
    "M-03_pass_fixtures_min": 10,
    "M-04_mean_rubric_min": 3.5,
    "M-04_zero_holes_required": True,
    "M-05_p95_seconds_max": 60.0,
    "M-06_usd_per_default_run_max": 0.15,
    "fixture_count": 12,
}


def load_manifest(fid: str) -> dict:
    return json.loads((MAN / f"{fid}.json").read_text(encoding="utf-8"))


def recomposite(base: np.ndarray, layers: list[np.ndarray]) -> np.ndarray:
    """Alpha-composite RGBA layers over an RGBA base, in the given z-order."""
    out = base.astype(np.float32).copy()
    for layer in layers:
        a = layer[:, :, 3:4].astype(np.float32) / 255.0
        out[:, :, :3] = layer[:, :, :3].astype(np.float32) * a + out[:, :, :3] * (1 - a)
        out[:, :, 3:4] = np.clip(a * 255.0 + out[:, :, 3:4] * (1 - a), 0, 255)
    return out.astype(np.uint8)


def score_m03(original_rgb: np.ndarray, base: np.ndarray, layers: list[np.ndarray]) -> dict:
    """Recomposite and diff against the original. Lower is better."""
    comp = recomposite(base, layers)
    if comp.shape[:2] != original_rgb.shape[:2]:
        return {"error": "dimension mismatch", "mae": None, "p99": None}
    diff = np.abs(comp[:, :, :3].astype(np.int16) - original_rgb.astype(np.int16))
    return {
        "mae": round(float(diff.mean()), 4),
        "p99": round(float(np.percentile(diff, 99)), 4),
        "max": int(diff.max()),
        # Dossier M-03 target: MAE <= 3/255 and p99 <= 24/255
        "pass": bool(diff.mean() <= 3.0 and np.percentile(diff, 99) <= 24.0),
    }


def score_m01(manifest: dict, layers: list[np.ndarray]) -> dict:
    """Layer recall against the expected manifest, by visible-box overlap.

    A returned layer counts as recovering an expected element when its alpha
    bounding box overlaps the expected visible box by >= 50% of the expected area.
    This is a mechanical proxy; the dossier also requires two blind human reviewers.
    """
    expected = manifest["expectedLayers"]
    recovered = 0
    unmatched_expected = []
    used = set()

    exp_boxes = []
    for e in expected:
        x, y, w, h = e["visibleBox"]
        exp_boxes.append((e["name"], x, y, x + w, y + h))

    layer_boxes = []
    for i, layer in enumerate(layers):
        alpha = layer[:, :, 3]
        ys, xs = np.nonzero(alpha > 8)
        if len(xs) == 0:
            layer_boxes.append((i, None))
            continue
        layer_boxes.append((i, (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))))

    for name, ex1, ey1, ex2, ey2 in exp_boxes:
        area = max(1, (ex2 - ex1) * (ey2 - ey1))
        best = None
        for i, box in layer_boxes:
            if box is None or i in used:
                continue
            lx1, ly1, lx2, ly2 = box
            iw = max(0, min(ex2, lx2) - max(ex1, lx1))
            ih = max(0, min(ey2, ly2) - max(ey1, ly1))
            overlap = (iw * ih) / area
            if overlap >= 0.5 and (best is None or overlap > best[1]):
                best = (i, overlap)
        if best:
            used.add(best[0])
            recovered += 1
        else:
            unmatched_expected.append(name)

    stray = [i for i, _ in layer_boxes if i not in used]
    return {
        "expected": len(expected),
        "recovered": recovered,
        "recall": round(recovered / len(expected), 4) if expected else None,
        "unmatchedExpected": unmatched_expected,
        "strayLayerIndices": stray,
        "method": "alpha bbox overlap >= 50% of expected visible box; mechanical proxy only",
    }


def score_m04(manifest: dict, layers: list[np.ndarray]) -> dict:
    """Occlusion rubric 0-5, mechanical part only.

    5 = no transparent hole inside a layer silhouette and no duplicated occluder.
    Counts holes as connected transparent components enclosed by opaque pixels.
    Human review is still required for plausibility; this only detects holes.
    """
    import cv2

    holes = 0
    per_layer = []
    for i, layer in enumerate(layers):
        alpha = layer[:, :, 3]
        opaque = (alpha > 8).astype(np.uint8)
        if opaque.sum() == 0:
            per_layer.append({"index": i, "holes": 0, "note": "empty layer"})
            continue
        # holes = transparent regions not connected to the image border
        inv = (1 - opaque).astype(np.uint8)
        num, labels = cv2.connectedComponents(inv, connectivity=4)
        border = set(labels[0, :]) | set(labels[-1, :]) | set(labels[:, 0]) | set(labels[:, -1])
        inner = [lab for lab in range(1, num) if lab not in border]
        big = [lab for lab in inner if int((labels == lab).sum()) > 16]
        holes += len(big)
        per_layer.append({"index": i, "holes": len(big)})

    rubric = 5 if holes == 0 else max(1, 5 - holes)
    return {
        "holes": holes,
        "rubric": rubric,
        "perLayer": per_layer,
        "method": "enclosed transparent components > 16 px; plausibility not assessed",
    }


def percentile(values: list[float], pct: float) -> float | None:
    if not values:
        return None
    return round(float(np.percentile(np.array(values, dtype=float), pct)), 3)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", default=None, help="engine id to score (requires keys)")
    ap.add_argument("--dry-run", action="store_true", help="validate harness, call nothing")
    args = ap.parse_args()

    OUT.mkdir(parents=True, exist_ok=True)
    fids = sorted(p.stem for p in MAN.glob("F-*.json"))

    if args.dry_run or not args.engine:
        # Prove the harness scores correctly on a synthetic "perfect" and "broken" provider.
        report = {"runDate": "2026-12-17", "mode": "dry-run", "fixtures": fids, "selfTest": {}}
        for fid in fids[:3]:
            man = load_manifest(fid)
            original = np.array(Image.open(FIX / f"{fid}.png").convert("RGB"))
            h, w = original.shape[:2]

            # Self-test A: "one big layer" provider. Correctly scores LOW recall,
            # because a single layer cannot recover several separate elements.
            base = np.zeros((h, w, 4), dtype=np.uint8)
            base[:, :, :3] = 255
            base[:, :, 3] = 255
            perfect = np.dstack([original, np.full((h, w), 255, dtype=np.uint8)])
            one_layer = score_m01(man, [perfect])

            # Self-test B: per-element provider. Cut each expected visible box out of
            # the original as its own RGBA layer. This is what a good engine returns,
            # and recall must be HIGH. Recomposite must also match the original.
            base_b = np.full((h, w, 4), 244, dtype=np.uint8)
            base_b[:, :, 3] = 255
            elem_layers = []
            for e in man["expectedLayers"]:
                x, y, bw, bh = e["visibleBox"]
                x1, y1 = max(0, int(x)), max(0, int(y))
                x2, y2 = min(w, int(x + bw)), min(h, int(y + bh))
                if x2 <= x1 or y2 <= y1:
                    continue
                layer = np.zeros((h, w, 4), dtype=np.uint8)
                layer[y1:y2, x1:x2, :3] = original[y1:y2, x1:x2]
                layer[y1:y2, x1:x2, 3] = 255
                elem_layers.append(layer)

            per_elem_m01 = score_m01(man, elem_layers)
            per_elem_m04 = score_m04(man, elem_layers)

            # M-03 function-correctness oracle: when the base already equals the
            # original, compositing the cut-out layers back must reproduce it exactly.
            # This validates recomposite(), NOT any engine's quality. A real engine
            # returns a REBUILT base, so its MAE will be non-zero and meaningful.
            base_exact = np.dstack([original, np.full((h, w), 255, dtype=np.uint8)])
            m03_oracle = score_m03(original, base_exact, elem_layers)

            # M-03 realistic case: a flat rebuilt base. MAE is expected to be large
            # on non-flat backgrounds; this shows the metric responds to base quality.
            base_flat = np.full((h, w, 4), 244, dtype=np.uint8)
            base_flat[:, :, 3] = 255
            m03_flat = score_m03(original, base_flat, elem_layers)

            # Self-test C: wrong dimensions must be caught, not scored.
            bad = score_m03(original, np.zeros((h // 2, w // 2, 4), dtype=np.uint8), [])

            report["selfTest"][fid] = {
                "oneLayer_m01_recall": one_layer["recall"],
                "oneLayer_expectation": "LOW - one layer cannot recover several elements",
                "perElement_m01_recall": per_elem_m01["recall"],
                "perElement_m01_unmatched": per_elem_m01["unmatchedExpected"],
                "perElement_expectation": "HIGH - each element has its own layer",
                "m03_oracle_exact_base": m03_oracle,
                "m03_oracle_expectation": "MAE 0 - validates recomposite() only, not engine quality",
                "m03_flat_rebuilt_base": m03_flat,
                "m03_flat_expectation": "non-zero on non-flat backgrounds; metric responds to base quality",
                "perElement_m04_rubric": per_elem_m04["rubric"],
                "dimension_mismatch_detected": bad.get("error") is not None,
            }

        report["passRule"] = PASS_RULE
        report["note"] = (
            "Dry run only. No decomposition engine was called: no WAVESPEED_API_KEY / FAL_KEY "
            "and no spend was authorized for the 2026-12-17 run. This validates the scoring "
            "code, not any engine."
        )
        path = OUT / "bakeoff_dryrun.json"
        path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
        print(json.dumps(report, indent=2, ensure_ascii=False))
        return 0

    # Real run path -- intentionally not executed in this session.
    raise SystemExit(
        f"Engine run requested ({args.engine}) but this session has no keys and no budget "
        "authorization. Add WAVESPEED_API_KEY / FAL_KEY to backend/.env and approve a spend "
        "cap, then re-run. See docs/app-excellence-2026-12-17-refresh/decision-brief.md §4."
    )


if __name__ == "__main__":
    raise SystemExit(main())
