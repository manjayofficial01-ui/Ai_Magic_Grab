# Slice 2 — decomposition bake-off: PREPARED, NOT RUN

**Run date:** 2026-12-17
**Status:** `RESEARCH_ONLY` — blocked on credentials and budget.
**Authorization this run:** user selected **no spend**. No hosted call was made.
**Product code changed:** none.

---

## 1. What blocked the bake-off

| Blocker | Verified how |
| --- | --- |
| No `WAVESPEED_API_KEY` | `backend/.env` absent; root `.env` absent; `.env.example` ships the key empty |
| No `FAL_KEY` | same |
| No budget authorized | User selected "No spend — repo + public sources" |
| No prior fixtures | `find` for `F-0*` / `F-1*` returned nothing before this run |
| No prior report | `find` for `*bake*off*` returned nothing |

The 2026-12-16 dossier made slice 3 **BLOCKED on slice 2**. Slice 3 shipped anyway in commit
`844175c`. See `docs/app-excellence-2026-12-17-refresh/decision-brief.md` §4.

---

## 2. What this run built

### 2.1 Fixture set — 12 designs with ground-truth manifests

`research/bakeoff/scripts/build_fixtures.py` → `research/bakeoff/fixtures/design/F-06..F-17.png`
plus `research/bakeoff/fixtures/manifests/F-06..F-17.json` and `index.json` (5.2 MB total).

| Fixture | Description | Size | Expected layers | Text lines | Occlusion cases |
| --- | --- | --- | --- | --- | --- |
| F-06 | poster: headline + badge overlapping product | 1024×1280 | 5 | 3 | 1 |
| F-07 | poster: stacked cards, heavy overlap | 1024×1280 | 5 | 2 | 2 |
| F-08 | poster: thin rules + small type | 1024×1280 | 6 | 3 | 0 |
| F-09 | poster: gradient bg, product + price tag | 1024×1280 | 5 | 2 | 2 |
| F-10 | social graphic | 1080×1080 | 4 | 2 | 0 |
| F-11 | social graphic with rotated block | 1080×1080 | 4 | 2 | 0 |
| F-12 | slide with bar chart | 1280×720 | 6 | 2 | 0 |
| F-13 | slide with table-like grid | 1280×720 | 7 | 2 | 0 |
| F-14 | flat illustration, soft shapes | 1024×1024 | 4 | 0 | 2 |
| F-15 | illustration with blur + noise (hard) | 1024×1024 | 3 | 1 | 1 |
| F-16 | photo-like scene, expected weak | 1280×800 | 3 | 0 | 1 |
| F-17 | 4096 px memory fixture | 4096×4096 | 3 | 1 | 1 |

Each manifest records expected layers with z-order, visible boxes, fill, and which layers
occlude which; expected text lines with boxes, font size and an `editable` flag; and an explicit
`occlusionCases` list for M-04. **Manifests were authored before any engine run**, as the dossier
required. Fixtures were visually inspected (F-06, F-15) and render as described.

**These are synthetic.** Flat vector shapes on flat or gradient backgrounds, generated in-process.
They are a controlled test bed, **not** a substitute for real client artwork, and they will not
expose failures that only appear on photographs, textures, web fonts or hand-drawn art.

### 2.2 Scoring harness — validated, not yet applied to an engine

`research/bakeoff/scripts/score_bakeoff.py` implements M-01, M-03, M-04 and the pass rule, and
refuses to run an engine without keys. Self-test results (`results/bakeoff_dryrun.json`):

| Check | Expected | Observed |
| --- | --- | --- |
| One full-frame layer, M-01 recall | LOW | **0.20** (F-06), 0.20 (F-07), 0.17 (F-08) |
| Per-element layers, M-01 recall | HIGH | **1.00** on all three, 0 unmatched |
| M-03 with base == original | MAE 0 | **MAE 0.0, p99 0.0, max 0** |
| M-03 with flat rebuilt base | non-zero, responds to base quality | F-06 MAE 2.58 (light bg, passes); F-07 MAE 144.50 (dark bg, fails) |
| M-04 enclosed-hole detection | 5 when no holes | **5** |
| Wrong-dimension provider output | detected, not scored | **detected** |

The harness discriminates correctly in both directions, which is what makes it usable as an
oracle. **The M-03 "exact base" row validates `recompose()` only — it says nothing about any
engine.** A real engine returns a rebuilt base, so its MAE will be non-zero and meaningful.

### 2.3 Measured this run (local only, no engine)

From `results/m02_m05_local_text.json` and `results/m02_stress_local_text.json` — the **local
text** path, not a decomposition engine:

- Clean synthetic fixtures: **7/7 exact strings**, negative control **0 detections**.
- Adversarial fixtures: **7/8 exact**; the single miss is em/en-dash → ASCII hyphen at 0.98
  confidence, with all letters and digits correct.
- `detect_text` latency at 1024 px: **0.52–2.46 s**. Not the full `stage()` path; **not
  comparable to the M-05 ≤60 s target**.

---

## 3. What is still required to run the bake-off

1. `WAVESPEED_API_KEY` and/or `FAL_KEY` in `backend/.env`.
2. Explicit spend authorization. Dossier cap: 20 hosted runs per provider, ≤USD 10 total,
   `max_images` ≤ 7 at 1k.
3. Then: `backend/.venv/Scripts/python.exe research/bakeoff/scripts/score_bakeoff.py --engine wavespeed_seedream`

The harness currently **stops with a clear message** rather than calling a provider without keys.

### Pass rule (unchanged from dossier §7.3)

Hosted engine must clear **all** of: M-01 ≥75% mean recall and ≥9/12 fixtures at ≥60%; M-03 pass
on ≥10/12; M-04 mean ≥3.5/5 with **zero** holes; M-05 p95 ≤60 s; M-06 ≤USD 0.15 per default run.
Local LayerD clears at M-01 ≥60%, M-03 on ≥9/12, M-05 p95 ≤180 s on this machine.

**Stop rule:** if neither engine clears, stop and record it. Do not build UI on a failing engine.

---

## 4. Recommendation for the already-shipped design mode

The feature is live but unmeasured. Three options, in the order I would take them:

1. **Relabel now (zero cost).** Change the UI and README from a capability claim to an explicit
   "quality not yet verified" notice. Honest, keeps the feature, costs an hour.
2. **Run the bake-off** when you want to invest. Everything needed is now in place except keys
   and budget.
3. **Flag it off** — most conservative, but contradicts "already shipped" and removes a working,
   consent-gated, cost-shown path.

**Do not leave it as-is.** Today the product implies a verified capability whose evidence does
not exist.

---

## 5. Files

| Path | What |
| --- | --- |
| `research/bakeoff/scripts/build_fixtures.py` | generates F-06..F-17 + manifests |
| `research/bakeoff/scripts/score_bakeoff.py` | M-01/M-03/M-04 scoring + pass rule; refuses without keys |
| `research/bakeoff/scripts/measure_local_text.py` | M-02/M-05 local text measurement |
| `research/bakeoff/scripts/stress_local_text.py` | M-02 adversarial measurement |
| `research/bakeoff/scripts/probe_apply_drift.py` | AC-01 drift probe (currently FAILS) |
| `research/bakeoff/fixtures/design/*.png` | 12 fixtures |
| `research/bakeoff/fixtures/manifests/*.json` | ground truth + `index.json` |
| `research/bakeoff/results/*.json` | raw measurements |
