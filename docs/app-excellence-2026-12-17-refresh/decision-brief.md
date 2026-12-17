# REFRESH — Unflatten dossier vs v1.10.1

**Run date:** 2026-12-17
**Skill:** app-building-excellence-research-manjay
**Mode:** REFRESH of `docs/app-excellence-2026-12-16/` (FULL, run 2026-12-16)
**Prior scope preserved:** Unflatten — turn a flat image into an editable layered project
**Prior revision:** `8e89c7d` (v1.8.4) → **current revision:** `d259402` (v1.10.1)
**Research budget:** one session; repository inspection + in-process measurement only.
**No spend, no hosted calls, no model downloads, no product code changed.**

Companion artifacts:
- `research/baseline/results/baseline-summary.md` — completed baseline capture
- `research/bakeoff/results/m02_m05_local_text.json` — M-02/M-05 clean fixtures
- `research/bakeoff/results/m02_stress_local_text.json` — M-02 adversarial fixtures
- `research/bakeoff/results/probe_apply_drift.txt` — AC-01 drift probe (FAIL)
- `research/bakeoff/scripts/probe_apply_drift.py` — reproducible probe

---

## 0. Handoff — read this first

**Recommendation.** The 2026-12-16 dossier is **substantially invalidated, not merely dated**. Its
central premise — that the shipped OCR produces `"Text region N"` placeholders and that PaddleOCR
must be adopted to fix it — was true at `8e89c7d` and is **false at `d259402`**. Slice 1 and
slice 3 both shipped in a single commit (`844175c`) without the slice-2 bake-off that was written
as their gate. One avoidance contract (**AC-01**) is now demonstrably **FAIL** on shipped code.

Do three things, in this order:

1. **Fix AC-01 before anything else.** Unflatten Apply silently discards text layers the user
   created after staging. Reproduced: `research/bakeoff/scripts/probe_apply_drift.py`. This is
   irreversible loss of acknowledged work — the dossier's own rank-1 risk. The guard already
   exists in spirit (`baseUpdatedAt` is written into `stage.json`) but is **never read**.
   → **DONE 2026-12-17** (§2.2): Apply now refuses with HTTP 409 when the project changed after
   staging; 3 regression tests added, negative control verified.
2. **Decide the status of shipped hosted design mode.** It reached users without the evidence
   that was supposed to authorize it. It is consent-gated, cost-shown, key-gated and
   offline-blocked — but **unmeasured**. Either run the bake-off, or relabel it honestly as
   unverified in the UI and docs.
   → **DONE 2026-12-17** (§4.1): relabelled as unverified in the UI, the API note and the README.
   The bake-off is deferred pending keys and a spend cap.
3. **Re-status the stale evidence and ADRs** below so the next run does not inherit them.
   → **DONE** (§1.2, §1.3, §2).

**Strongest counterargument.** "The feature works, tests pass, users have it — leave it alone."
Answer: 196 backend tests pass, and they do not cover the drift case because no test edits the
project between stage and apply. Passing suites are not evidence for an untested invariant. The
probe fails in 5 seconds on shipped code.

**Evidence limits.** No rival product was operated. No hosted decomposition engine was called
(no keys, no budget), so M-01, M-04 and M-06 remain unmeasured and the design-mode quality claim
is unverified. Local OCR measurements use **synthetic fixtures generated in-process**, not the
dossier's F-01..F-05 set (which was never built) and not real user images. They bound the engine's
behaviour on clean and adversarial rendered text; they are not a user-evidence claim.

**Next action.** AC-01 is fixed (§2.2) and hosted design mode is relabelled as unverified (§4.1).
The only open decision is the bake-off: run it if provider keys and a USD 10 cap are authorized;
otherwise the relabel stands. Everything needed to run it is in `research/bakeoff/`.

| Gate | Prior (2026-12-16) | Now | Basis |
| --- | --- | --- | --- |
| G0 job & scope | PASS | **PASS, unchanged** | Job statement still holds; slice 1 exists |
| G1 engine model & scorecard | PASS | **PASS, metrics partly measured** | M-02/M-05 now measured locally; M-01/M-04/M-06 still UNKNOWN |
| G2 evidence, matrix, contracts | PASS (provisional) | **PASS after fix** | AC-01 FAIL→FIXED (§2.2); E30/E32 stale (re-statused §1.2); bake-off never ran |
| G3 alternatives & technology | PASS slice 1; TRIAL whole-design | **TRIAL unresolved; design mode relabelled unverified** | Gate skipped; relabel implemented (§4.1) |
| G4 executable handoff | PASS slice 1 | **DONE — AC-01 fixed, relabel shipped** | Bake-off deferred pending keys + budget |
| **Readiness** | READY_FOR_SLICE (slice 1) | **CLOSED — AC-01 fixed; relabel done; bake-off RESEARCH_ONLY pending keys/budget** | |

---

## 1. What changed since the prior run

### 1.1 Release diff

`git diff --stat 8e89c7d..HEAD` — 95 files, +7999 / −791. The material changes for this dossier:

| Change | Effect on the dossier |
| --- | --- |
| `ocr_provider` default `opencv` → `onnx` (bundled PP-OCRv4, EN + ZH) | **Invalidates E30, ADR-01, and the slice-1 prompt's step 1** |
| `onnxruntime` 1.32.0 now installed | **Invalidates E32** |
| `backend/app/services/unflatten.py` (+897) added | Slice 1 **and** slice 3 shipped |
| `frontend/src/components/UnflattenDialog.tsx` (+537) added | Proof sheet shipped |
| `backend/tests/test_unflatten.py` (+378, 8 tests) added | Contract coverage exists, but not for drift |
| `frontend/src/lib/jobProjectMerge.ts` (+88) added | Fixes a *related* stale-project bug in the job path |
| `frontend/src/lib/ocrEngine.ts` (+681) added | Browser Tesseract path; separate from backend OCR |
| `backend/app/models/ocr/*` bundled | ONNX models now ship in the installer |

### 1.2 Dated change set — evidence

| E-ID | Prior claim | Status now | Why |
| --- | --- | --- | --- |
| **E30** | "default `ocr_provider=opencv` returns placeholder labels 'Text region N' with no letters; paddle is optional" | **INVALIDATED** | Default is now `onnx`; `PPOCROnnxService` reads real words in English and Chinese. Placeholder labels now raise instead of inventing text. |
| **E32** | "backend venv importlib finds paddleocr but not onnxruntime or torch" | **INVALIDATED (partly)** | `onnxruntime` 1.32.0 is now present. `torch` still MISSING. GPU unchanged (RTX 3050 6 GB). |
| E31, E33, E35, E37 | Extract-all / job registry / storage behaviour | **RE-VERIFY** | `jobProjectMerge.ts` changed how job results merge into the editor document. Not re-audited this run. |
| E01–E29, E34, E36 | Competitor and model landscape | **STALE — not re-checked** | 1 day elapsed. Prior run's own rule is 90 days of changes; no re-search performed this run (no-spend, single session). |

### 1.3 Dated change set — decisions

| ADR | Prior | Status now | Reason |
| --- | --- | --- | --- |
| **ADR-01** | ADOPT local PaddleOCR for Unflatten text | **SUPERSEDED IN FACT** | PaddleOCR is not the engine. `build_real_ocr_service()` returns `PPOCROnnxService` unless `ocr_provider == "paddle"`. Code still *reports* `engine="local_paddle_text"` and `engineLabel="Local text (PP-OCR + LaMa)"` — **stale labels in shipped UI/provenance**. |
| **ADR-02** | TRIAL hosted Seedream/Qwen vs local LayerD | **UNRESOLVED — gate skipped** | Slice 3 shipped without it. No fixtures, no runs, no evidence. |
| ADR-03 | OCR-to-live-text with hidden raster backup | **HOLDS — verified** | Test asserts `backupImageUrl` present and asset still served (HTTP 200) after Apply. |
| ADR-04 | Local-first default, per-image consent, cost display | **HOLDS — verified in code** | Consent tick, `estimatedUsd`, `OFFLINE_ENGINE` block, `imageLeftDevice=false` for local mode. |
| ADR-05 | Text-first slice 1 first; whole-design gated on bake-off | **VIOLATED** | Whole-design shipped ungated. |
| ADR-06 | One proof sheet, reuse inspector/layers/history | **HOLDS** | `UnflattenDialog` is a single proof sheet; Apply records one `unflatten_text` / `unflatten_design` step. |

---

## 2. Contract re-status (the core of this refresh)

Prior dossier marked all eight `PLANNED`. Re-statused against shipped code at `d259402`.

| AC | Risk / severity | Prior | **Now** | Evidence |
| --- | --- | --- | --- | --- |
| **AC-01** | Silent overwrite of acknowledged layers — critical | PLANNED | **FIXED 2026-12-17** | Guard implemented and verified. See §2.1 and §2.2. |
| AC-02 | Filled pixels shown as recovered truth — high | PLANNED | **PARTIAL** | Provenance items with `kind="filled"` exist, a **"Show rebuilt areas"** mask-overlay toggle ships, and copy states "Filled areas are rebuilt, not recovered." The dossier's **"Remove fill" one-click revert to a transparent cutout is absent** (no `Remove fill`/`removeFill` anywhere in `frontend/src`). |
| AC-03 | Unconsented upload / privacy — high | PLANNED | **PASS (code)** | Consent required per image, provider named, cost shown, `OFFLINE_ENGINE` blocks, local mode sets `imageLeftDevice=false`. No network interceptor run this session. |
| AC-04 | Wrong OCR destroys text pixels — high | PLANNED | **PASS** | Backup asset per line; test asserts it survives Apply and is still served. Confidence floor 0.75 flags low lines. |
| AC-05 | Corrupt provider output committed — high | PLANNED | **PASS (tested)** | `test_design_rejects_malformed_provider_output_without_changing_project` exists and passes. |
| AC-06 | Cost surprise / double billing — high | PLANNED | **PASS (code)** | "Submit exactly once" comment + single POST; no auto-retry of submit; estimate shown pre-submit. |
| AC-07 | Licence violation — high | PLANNED | **UNKNOWN** | 23 MB of PP-OCRv4 ONNX weights (`ch_PP-OCRv4_det_infer.onnx`, `ch/en_PP-OCRv4_rec_infer.onnx`) now ship in the installer, but `docs/configuration/dependencies.md` contains no PP-OCR/Paddle licence entry. Checked 2026-12-17: the PaddleOCR repository states **Apache License 2.0** for the software; the page does **not** establish separate terms for model weights. Treat weights as Apache-2.0 only after reading the model card/LICENSE shipped with the weights — **verify and record, do not assume**. |
| AC-08 | 4096 px memory blow-up — high | PLANNED | **UNKNOWN** | `max_image_dimension=4096` exists; no peak-RSS measurement taken. |

### 2.1 AC-01 — FAIL, reproduced

**Invariant required (dossier §4.4).** "Prior document stays byte-identical to pre-run archive;
Apply changes layers in one history entry; Ctrl+Z restores." Guard: "commit only from Apply;
reuse `runWithOverwriteCheck` semantics."

**What shipped.** `apply()` (unflatten.py:812) reads `stage.json`, takes the project lock, and
executes:

```python
old_text_ids = {t.id for t in live.texts}
live.texts = [t.model_copy(deep=True) for t in preview.texts]   # replaces ALL text layers
```

`preview.texts` was computed at **stage** time. Any text layer the user created or edited between
stage and apply is discarded. `baseUpdatedAt` is written into `stage.json` at both stage sites
(lines 359 and 554) and **read nowhere** — the intended guard was scaffolded and never wired.

**Reproduction** (`research/bakeoff/scripts/probe_apply_drift.py`, 5.05 s):

1. Upload a poster; stage a text preview (fake OCR returns `HELLO SALE`).
2. `PUT` a project containing the user's own layer `MY OWN TEXT` — precondition asserted, 200 OK.
3. `POST .../unflatten/apply`.
4. Result: `texts == ['HELLO SALE']`. **`MY OWN TEXT` is gone.** Apply returned 200; no warning.

**Why no test caught it.** All 8 tests in `test_unflatten.py` stage and apply with no intervening
edit. The suite is green (196 passed) and this invariant is still broken.

**Note on a near-miss.** `jobProjectMerge.ts` was added today to fix a *different* stale-project
bug (job results snapping edited layers back). The same class of defect survives in the Unflatten
apply path.

**Severity.** Critical, per the dossier's own ranking: irreversible loss of acknowledged work,
reachable through the normal UI flow (stage → keep working → Apply), with no undo path because
the lost layer was never in history.

### 2.2 AC-01 — FIXED 2026-12-17

**Implementation** (`backend/app/services/unflatten.py`, `backend/app/api/routes.py`):

- New `StageStaleError(UnflattenError)`, mapped to **HTTP 409** in `apply_unflatten`.
- New module-level `overwrite_fingerprint(doc)` — SHA-256 over exactly the fields `apply()`
  overwrites: `texts`, `objects`, `layer_order`, and the background plate URLs + `plate_revision`.
- Both stage sites now persist `baseFingerprint` alongside the existing `baseUpdatedAt`.
- `apply()` calls `_assert_unchanged_since_stage(payload, live)` **inside the project lock** (no
  TOCTOU) and refuses with 409 before mutating anything.
- Fallback for stages written before this change: compare `baseUpdatedAt`. If neither guard is
  present, refuse — safety cannot be established.
- Also corrected the stale provenance labels: `engine` is now `local_onnx_text` /
  `"Local text (PP-OCRv4 ONNX + LaMa)"`, and reports `local_paddle_text` only when
  `PaddleOCRService` actually ran.

**Why a fingerprint rather than `updated_at` alone.** The timestamp bumps on *any* save, so it
would refuse for unrelated edits the chosen mode never touches. The fingerprint targets the actual
invariant — "do not discard work that Apply would overwrite" — so text mode does not refuse
because an object layer changed, while a plate rebuild correctly blocks both modes.

**Verification (actual results):**

| Check | Result |
| --- | --- |
| Full backend suite | **199 passed, 0 failed, 0 errors** (196 baseline + 3 new) |
| `tests/test_unflatten.py` | **11 passed** (8 original + 3 new) |
| Drift probe `probe_apply_drift.py` | **1 passed** — apply returns **409**, user layer survives |
| Negative control | Guard call removed → **2 of 3 new tests FAIL**; restored → all pass |
| No-edit apply | Still **200** — guard does not misfire |

**Known environment quirk.** A full pytest run exits non-zero because the safe-delete hook blocks
pytest's temp cleanup *after* all tests pass. The result line is replaced by the hook diagnostic;
the count was recovered from the progress characters (199 `.`, 0 `F`, 0 `E`). This is pre-existing
and unrelated to this change.

**Still open from §2.1's spirit:** the guard refuses rather than merges. A future improvement could
merge staged layers without discarding unrelated user layers; refusal was chosen as the smaller,
safer first fix.

---

## 3. Metrics — what is now measured

Prior scorecard had **every** metric `UNKNOWN`. Two are now measured locally; the rest are not.

### 3.1 M-02 — exact OCR string rate (local text mode)

Measured through the exact path Unflatten uses: `build_real_ocr_service(Settings())` →
`PPOCROnnxService.detect_text()`, engine resolved as `PPOCROnnxService`, `ocr_provider=onnx`.

**Clean fixtures** (`m02_m05_local_text.json`) — 5 fixtures, 7 ground-truth lines:

| Fixture | Description | Detections | Exact | Seconds |
| --- | --- | --- | --- | --- |
| F-01 | poster, 3 horizontal lines | 3 | 3/3 | 2.46 |
| F-02 | dark social graphic | 2 | 2/2 | 1.92 |
| F-03 | gradient + noise, **no text** (negative control) | **0** | — | 0.52 |
| F-04 | low-contrast text | 1 | 1/1 | 0.84 |
| F-05 | CJK line | 1 | 1/1 | 1.02 |

**Result: 7/7 exact (100%). Negative control produced 0 detections — no invented lines.**

**Adversarial fixtures** (`m02_stress_local_text.json`) — 7 fixtures, 8 ground-truth lines:

| Fixture | Transform | Exact | Seconds | Note |
| --- | --- | --- | --- | --- |
| S-01 | blur r=1.6 | 1/1 | 1.29 | |
| S-02 | blur r=3.0 | 1/1 | 1.04 | |
| S-03 | rotated 12° | 1/1 | 0.97 | |
| S-04 | tight leading, 9 px gap | 2/2 | 1.64 | |
| S-05 | small type, 16 px | 1/1 | 1.28 | |
| S-06 | very low contrast (Δ30) | 1/1 | 1.26 | |
| S-07 | punctuation + digits | **0/1** | 1.28 | see below |

**Result: 7/8 exact (87.5%) under strict byte-exact matching.**

**S-07 is a metric-definition artifact, not a misread.** Truth `Order #42 — ships in 3–5 days!`
was read as `Order #42 -- ships in 3-5 days!` at **confidence 0.9806**. Every letter and digit is
correct; only the em-dash and en-dash were normalized to ASCII hyphens. Whether this counts
against M-02 depends on whether the target is *byte-exact* or *typographically equivalent* — the
dossier says "Exact-match string rate (case-sensitive)" without ruling on Unicode punctuation.
**This needs a decision, not a code change.** Recommendation: treat dash/quote normalization as
equivalent, since the layer remains fully editable and the backup holds original pixels.

**Against the dossier target.** M-02 target was ≥95% exact on regular horizontal lines ≥20 px cap
height. Clean fixtures: 100% (meets). Adversarial: 87.5% strict / 100% with dash normalization.
**Caveat: synthetic rendered text on flat backgrounds, not real designs.** Real posters have
gradients, textures, overlapping artwork and web fonts. These numbers are an upper bound.

### 3.2 M-05 — local latency

Raw values above; range **0.52–2.46 s** for OCR detection alone at 1024 px, on this machine.
Dossier target was ≤60 s p95 for the full local slice-1 path. **Not comparable**: this measures
`detect_text` only, excluding LaMa plate rebuild, layer construction and asset writes. The full
`stage()` call was not timed end-to-end this run. **M-05 remains UNKNOWN for the full path.**

### 3.3 Still unmeasured

| M-ID | Why |
| --- | --- |
| M-01 layer recall | Needs a decomposition engine. No keys, no budget, no fixtures. |
| M-03 recomposite MAE/p99 | Needs a full stage→apply round trip on real fixtures. |
| M-04 occlusion rubric | Needs a decomposition engine. |
| M-06 cost per run | Needs a real billed call; prices in code are 2026-12-16 list prices, unverified. |
| M-07 zero outbound calls | Not run (no network interceptor this session); code sets `imageLeftDevice=false` for local mode. |
| M-08 no acknowledged work lost | **FAIL** — AC-01 drift. |
| M-09 no regressions | **PASS** — 196 passed, 0 failed, 259.04 s. |

---

## 4. The skipped gate — hosted design mode

The dossier was explicit: slice 3 is "**BLOCKED on slice 2**", and slice 2's pass rule required
M-01 ≥75% mean recall, M-03 pass on ≥10/12, M-04 ≥3.5/5, M-05 p95 ≤60 s, M-06 ≤USD 0.15.

**None of that was measured.** Confirmed absent from the repo:

- No bake-off report anywhere (`find` for `*bake*off*` → nothing).
- No F-01..F-17 fixtures (`find` for `F-0*`/`F-1*` → nothing; `evidence/` holds only
  screenshots and two unrelated JSON fixtures).
- No provider receipts, logs or responses for WaveSpeed or fal.
- No `backend/.env` and no root `.env` — **no keys were ever configured on this machine**.
- 0 of 59 stored projects contain an `unflatten` history step — **the feature has never been
  applied to a real project on this machine.**

**What *is* verified about design mode.** Consent tick per image; provider named; estimated cost
shown before submit; `OFFLINE_ENGINE` blocks hosted calls; single submit with no auto-retry;
malformed provider output rejected without touching the project (tested); validation of
dimensions/alpha/layer count/base. So the *safety* scaffolding is real and tested.

**What is not verified.** Whether Seedream 5.5 or Qwen-Image-Layered actually produces usable
layers, at what quality, latency and true cost. The UI says "Filled areas are AI estimates, not
recovered originals" — honest — but nothing establishes that the output is worth showing.

**Options.**
1. **Run the bake-off** — needs keys + budget. Restores the dossier's own process.
2. **Relabel as unverified** — change UI/docs copy from a capability claim to an explicit
   "unverified quality" notice. Zero cost, honest, keeps the feature.
3. **Ship the feature flag off** — most conservative; contradicts "already shipped".

**Recommendation: option 2 now, option 1 when you want to invest.** Do not claim quality that was
never measured.

### 4.1 Decision taken — 2026-12-17

**Option 2 (relabel as unverified) was implemented.** Option 1 (bake-off) is deferred: it needs
provider keys and a spend cap, and the user authorized no spend for this run. Option 3 was not
taken — the feature stays shipped.

Changes made:

| Where | Change |
| --- | --- |
| `frontend/src/components/UnflattenDialog.tsx` | Design mode option description now ends "Quality is not yet verified." A `role="note"` notice sits at the top of the design panel: output has not been measured on held-out designs; treat layers as a starting point; the safety steps (consent, cost estimate, preview before Apply) are tested, quality is not. |
| `backend/app/services/unflatten.py` | The `capabilities()` `note` string now carries the same caveat, so the API states it as well as the UI. |
| `README.md` | Added an **Unflatten — flat image to layers** feature section (it was previously documented only in release history). The hosted whole-design split is marked **Quality not yet verified**. The 1.9.0 release note carries the same marker. |

**What the relabel does not change.** Consent, cost estimate, offline blocking, single-submit,
preview-before-Apply and malformed-output rejection are unchanged — those safety steps were already
tested (AC-03, AC-05, AC-06) and remain so.

**What would reverse this decision.** A bake-off that clears the slice-2 pass rule (M-01 ≥75% mean
recall, M-03 on ≥10/12, M-04 ≥3.5/5 with zero holes, M-05 p95 ≤60 s, M-06 ≤USD 0.15). Everything
needed to run it is in `research/bakeoff/`: 12 fixtures with ground-truth manifests and a scoring
harness that refuses to call a provider without keys.

**Verification of the relabel.** `npm run typecheck` clean; `npm run build` succeeded and the new
copy is present in `frontend/out`; lint reports no issues in `UnflattenDialog.tsx` (the repo's 4840
lint problems are pre-existing and elsewhere); `tests/test_unflatten.py` 11 passed.

---

## 5. Next prompt — AC-01 fix (READY_FOR_SLICE)

```
Fix AC-01 (silent loss of post-stage edits) in Unflatten on Ai Magic Grab v1.10.1 (HEAD d259402).

Context: docs/app-excellence-2026-12-17-refresh/decision-brief.md §2.1. Unflatten Apply replaces
live.texts wholesale with the layers computed at stage time. A text layer the user created or
edited between stage and apply is silently discarded, with no warning and no undo path.
`baseUpdatedAt` is already written into stage.json at unflatten.py:359 and :554 and is never read.

First reproduce the failure with research/bakeoff/scripts/probe_apply_drift.py
(`backend/.venv/Scripts/python.exe -m pytest research/bakeoff/scripts/probe_apply_drift.py -q`).
It must FAIL before your change and PASS after. Do not weaken the probe to make it pass.

Implement:
- At apply, compare the stage's baseUpdatedAt (or an equivalent project revision/content hash)
  against the live document. If the live project changed since staging, refuse with a 409 and a
  clear message ("Your project changed since this preview. Create a new preview — nothing was
  changed."), OR merge only the staged layers without discarding unrelated user layers. Prefer
  refusal for the first fix; it is the smaller, safer change.
- Cover both modes: text replaces live.texts; design replaces live.objects and appends texts.
- Add a real regression test in backend/tests/test_unflatten.py that edits the project between
  stage and apply and asserts the user's layer survives (or that Apply refuses). Keep the
  existing 8 tests passing.

Verify: full backend suite `.venv/Scripts/python.exe -m pytest -q` must stay at 196 passed with
the new test added; the probe must pass. Report actual counts.

Also fix the stale provenance labels while you are in this file: engine="local_paddle_text" and
engineLabel="Local text (PP-OCR + LaMa)" (unflatten.py:334-335) are wrong — the engine is the
bundled PP-OCRv4 ONNX service, and PaddleOCR is only used when ocr_provider == "paddle".

Stop before: hosted provider code, whole-design decomposition quality, the bake-off, or any
change to extract_all. Rollback: revert the apply() guard and the label change; no schema change
is required.
```

---

## 6. Pre-mortem update

Prior pre-mortem assumed Unflatten might be abandoned. Revised for what actually happened:

| Plausible cause | Linked to | Status |
| --- | --- | --- |
| Feature shipped faster than its evidence — quality claims unverified | ADR-02, ADR-05, §4 | **HAPPENED** |
| Critical contract written but never wired (`baseUpdatedAt`) | AC-01 | **HAPPENED** |
| Tests pass while an invariant is untested | M-08, M-09 | **HAPPENED** |
| Stale engine labels mislead future maintainers | ADR-01 | **HAPPENED** |
| OCR quality on real designs worse than synthetic fixtures | M-02 | Open — measure on real posters |
| Hosted provider terms/price drift | M-06, AC-07 | Open — prices are 2026-12-16 list |

**Stop condition.** If AC-01 is not fixed and no regression test covers post-stage edits, do not
add any further Unflatten capability — the feature's core promise ("nothing changes until you
Apply, and Apply never loses your work") is currently false.

---

## 7. Final check

- Every ID in this document resolves: AC-01..AC-08, M-01..M-09, ADR-01..ADR-06, E30/E32 — all
  defined in the prior dossier and re-statused here.
- Observed results are distinct from proposed targets: M-02 measured values are labelled with
  fixture and raw seconds; M-05 is explicitly **not** comparable to its target.
- What remains unverified: M-01, M-03, M-04, M-06, M-07, AC-07, AC-08, all competitor evidence
  (E01–E29, E34, E36), and OCR behaviour on real (non-synthetic) designs.
- Reproduce: `research/bakeoff/scripts/*.py` with `backend/.venv/Scripts/python.exe`; raw JSON in
  `research/bakeoff/results/`.
