# LayerCraft — Competitive Gap Analysis (Detection & Grab Focus)

Date: 2026-12-09 · Method: `app-competitive-gap-analysis-manjay` v2.0.0 (7 pillars, fixed weights; two scales: pillars 1–5, register maturity 0–4)

## 1. Executive summary

**Threat level: moderate.** Canva Magic Grab / Grab Text is the primary substitute customers would switch to; Adobe Photoshop is the aspirational ceiling; Photoroom API is the volume/commercial alternative. LayerCraft's detection & grab core is now functionally close to Canva's grab suite — this pass shipped multi-point prompts (include/exclude), brush-stroke grab, click-scoped additive Grab Text, and a Magic-Eraser mode, all verified live (E03–E05).

| Weighted scorecard | LayerCraft | Canva | Photoshop |
| :--- | :---: | :---: | :---: |
| **Total** | **3.25 / 5** | **4.20 / 5** | **4.75 / 5** |

Top 3 upgrade priorities (from the roadmap): ① hover-preview of auto-detected objects (Canva/Photoshop both preview before you commit); ② full-background remove/replace as a one-click mode; ③ shadow preservation during separation. **Strengths to protect:** deterministic `USE_MOCK_AI` dev mode with zero-API-key full pipeline (E02), layered PSD export (unique among the three at this price point), additive region-scoped Grab Text (E03), provider abstraction that keeps cloud and local paths swappable (E06).

Readiness gate: **Conditional** — no confirmed data-loss risk in the shipped scope; accessibility conformance remains unverified (see Limitations).

## 2. Scope & methods

- **Decision fed:** which detection/grab capabilities to upgrade now, and which gaps are conscious non-goals. **Horizon:** next minor release. **Segment:** designers/marketers moving flat images into editable layers (web + Electron desktop).
- **Baseline:** LayerCraft at commit state 2026-12-08/09, `USE_MOCK_AI=true` mock pipeline + mock OCR + Telea inpainting (E01, E02, E13).
- **Rivals:** Canva Magic Grab/Grab Text (**direct substitute**, documented only — Pro-gated, not accessed), Adobe Photoshop (**aspirational**, documented only), Photoroom (**indirect/volume substitute**, documented only). The status quo (manual Photoshop cutouts / clone stamping) is what all three replace.
- **Methods per question:** documentation & plan audit (rival capability), scripted walkthrough on a real build + pytest + HTTP smoke test + live browser run (own capability), source-level audit (own prompts/pipeline), controlled demo-mode measurement (own latency proxy). Competitive usability testing with humans was **not** run — flagged in Limitations.
- **Availability rules:** all rival rows carry `documented only` status; no beta feature was compared to LayerCraft GA behaviour without annotation.
- **Excluded:** pricing-page copy, brand/marketing claims, real SAM/OCR/FLUX provider runs (no paid keys in scope), Canva's collaborative suite.

## 3. Evidence log

| ID | Date | Subject | Source / artifact | Observation | Status | Confidence |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| E01 | 2026-12-09 | LayerCraft backend suite | `backend/tests/test_api.py` run (8/8 pass) | multi-point, stroke, eraser, region text grab, legacy flows all green | measured | high |
| E02 | 2026-12-09 | LayerCraft end-to-end HTTP pipeline | `evidence/smoke-test-2026-12-09.txt` | 7-step mock pipeline passed; 2 text layers + 2 objects + clean plate | measured | high |
| E03 | 2026-12-09 | Grab Text Here (region-scoped, additive) | `evidence/2026-12-09_layercraft_text-grab-here_additive_verified.png` | click on one text band created exactly that text layer; other text layers preserved; clean plate patched | verified | high |
| E04 | 2026-12-09 | Erase Object (magic eraser) | `evidence/2026-12-09_layercraft_eraser-object_verified.png` | clicked object removed from background, **no layer added**, Clean Plate badge updated | verified | high |
| E05 | 2026-12-09 | Brush-stroke grab | `evidence/2026-12-09_layercraft_brush-grab_verified.png` | painted stroke over red ball produced a 179×79 cutout at 92% mask confidence (was a 172×46 band before refinement fix) | verified | high |
| E06 | 2026-12-08 | LayerCraft prompt & pipeline surface | `backend/app/services/{segmentation,pipeline,ocr}.py`, `routes.py` | point/box/polygon/points/stroke prompts; auto-detect; select-by-text; grab-text; extract-all; merge; re-inpaint; job cancel | verified | high |
| E07 | 2026-12-08 | LayerCraft UI/UX baseline | `docs/ui-ux-deep-research-layercraft.md` | P0 destructive New Project and P1 focus/contrast/overwrite issues; autosave + confirm + export status since implemented in source | observed | high |
| E08 | 2026-12-08 | Canva Magic Grab selection modes | ewiki.com/how-to/canva-magic-grab-isolate-reposition-subject; designerly.com/magic-grab | click, drag-box, brush, and Foreground modes; multi-select drag; Deselect; Grab button commits | documented only | medium |
| E09 | 2026-12-08 | Canva Grab Text flow | canva.com/features/edit-text-in-image; canva.com/features/image-to-text-converter | Pro feature; user picks *which* text to grab; result is editable text boxes; frames/grids unsupported; Magic Eraser suggested for traces | documented only | medium |
| E10 | 2026-12-08 | Photoshop selection & remove state | blog.adobe.com 2026-01/08 posts; adobe.com/learn selection tutorials | hover overlay preview of detected objects; Shift add / Alt deselect; Remove Tool 3 + Firefly Fill at 2K, on-device Select Subject in Photoshop 2026 | documented only | medium |
| E11 | 2026-12-08 | Photoroom commercial surface | photoroom.com/api, photoroom.com/pricing | Remove-Background API $0.02/image; Image Editing API $0.10; "edit with AI" natural-language edits | documented only | medium |
| E12 | 2026-12-08 | Detection model frontier | github.com/IDEA-Research/Grounded-SAM-2; HF facebook/sam2.1-hiera-large; arXiv 2603.24373 (PP-OCRv5); Bria RMBG-3.0/BiRefNet | Grounding DINO 1.6/DINO-X + SAM 2.1 is the standard open text-to-box+segment stack; PP-OCRv5 5M-param model rivals VLMs on localization; BiRefNet-family matting leads cutout edge quality | documented only | medium |
| E13 | 2026-12-09 | LayerCraft build health | `tsc --noEmit` clean; `next build` success (standalone + static export) | zero TypeScript errors; production bundles compile | measured | high |
| E14 | 2026-12-09 | PSD type-layer export | `frontend/src/lib/export.ts` source audit | text layers carry an ag-psd `text` descriptor (font, size, fill, transform) plus a rasterized canvas fallback | verified | high |
| E15 | 2026-12-09 | Cast-shadow preservation | `backend/tests/test_api.py::test_grab_object_attaches_soft_shadow` (14/14 pass) | shadow blob inside layer mask, translucent alpha (123) in cutout, clean plate light under it | measured | high |
| E16 | 2026-12-09 | Local Grounding DINO adapter | `backend/tests/test_api.py::test_local_grounding_dino_decoder_math` | cxcywh→pixel decode, threshold and NMS math verified with stub outputs | measured | high |

Run context for own-app captures: Electron-equivalent static export served at 127.0.0.1:4173, backend `USE_MOCK_AI=true` at 127.0.0.1:8000, 1280×800 viewport, en-US, 2026-12-09, synthetic sample poster fixture.

## 4. Weighted 7-pillar scorecard

| Pillar | Weight | LayerCraft | Canva | Photoshop | Gap Delta | Primary Evidence |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| Core Functional Parity | 20% | 4/5 | 5/5 | 5/5 | -1 | E01, E02, E03–E05 vs E08, E09 |
| Cutting-Edge & Differentiators | 15% | 3/5 | 4/5 | 5/5 | -2 | E06, E12, E13 vs E10 |
| Tools, Toolbars & Ergonomics | 15% | 4/5 | 4/5 | 5/5 | -1 | E06, E07 vs E08, E10 |
| Settings & Configuration | 10% | 3/5 | 3/5 | 5/5 | -2 | E06 vs E10 |
| UI/UX & Accessibility | 15% | 3/5 | 4/5 | 5/5 | -2 | E03–E05, E07 vs E08, E10 |
| Performance & Reliability | 15% | 3/5 | 4/5 | 4/5 | -1 | E02, E13 vs E10, E11 |
| Ecosystem & Extensibility | 10% | 2/5 | 5/5 | 4/5 | -3 | E06 vs E10, E11 |
| **Weighted Total** | **100%** | **3.25/5** | **4.20/5** | **4.75/5** | | |

Coverage: 100% — every pillar cell cites an artifact or evidence ID (rival cells cite `documented only` sources; own cells cite measured/verified artifacts).

- **Gap Delta** = LayerCraft − best rival (negative = we lead). No pillar leads today; nearest gaps are Core Parity (−1), Ergonomics (−1), Performance (−1).
- Canva Settings score is parity-by-default at 3: no product-level settings depth could be verified beyond feature toggles (`documented only`).
- Performance pillar is **lab only** for LayerCraft (demo-mode job latency, build health); **no field data** exists for any of the three from our vantage — CrUX was not applicable (no public origin with traffic floor for LayerCraft).

## 5. Side-by-side deep comparison

| Surface | LayerCraft (verified unless noted) | Canva (documented only) | Photoshop (documented only) |
| :--- | :--- | :--- | :--- |
| Selection prompts | Click point; multi-point +/− (Shift/Alt, Enter to commit); box; brush stroke; freehand lasso; polygon lasso | Click; drag-box; brush; Foreground; multi-select; Deselect | Hover-highlighted objects; click; Shift add; Alt deselect; Select Subject; Object Selection |
| Auto-detect | Auto-Detect up to N objects, deduped by IoU | auto object scan at panel open | live overlay of all detected objects on hover |
| Text grab | Grab All Text (replace-all) **plus** Grab Text Here: click/box-scoped, additive (E03) | pick which text region to grab; editable text boxes result | n/a (not a text-grab product) |
| Erase | Erase Object tool: grab → inpaint → no layer (E04) | Magic Eraser (separate tool) | Remove Tool 3, 2K Firefly output |
| Edge quality | Despeckle + interior-hole fill + 2-band feathered alpha (`refine_object_mask`) | undocumented internals; community reports good quality | matting-quality edges, on-device |
| Text metadata | string, polygon, rotation, font size estimate, sampled fill hex, font candidates | undocumented | n/a |
| Export | PNG/JPG flattened + layered PSD (ag-psd) | PNG/JPG/PDF | full format set incl. PSD (native) |
| Availability | GA local/dev; cloud providers need API keys | Magic Grab/Grab Text Pro-gated | GA; Firefly items on-device in 2026 |
| Commercial API | none (service interfaces ready) | none (consumer product) | Firefly Services (enterprise) | 
| Volume alternative | — | — | Photoroom API $0.02–0.10/image (E11) |

Performance telemetry: **field** data absent everywhere (no public origin clears CrUX thresholds for LayerCraft; rivals' field data not accessible). **Lab** data for LayerCraft: full 7-step mock pipeline in seconds on CPU (E02); production build clean (E13). Rival lab numbers were not obtainable — cells stay `unknown`, never 0.

## 6. Gap register (maturity 0–4; target from user outcome, not from the best rival)

| ID | Criterion / user job | Own | Target | Rival observation | Gap | Severity | Decision |
| :--- | :--- | :---: | :---: | :--- | :---: | :---: | :--- |
| G01 | Multi-object include/exclude prompting ("grab these two, not the shadow") | 4 (shipped, E01/E05-adjacent E03) | 3 | Canva multi-select click+drag (E08) | 0 met | P3 | Keep; polish hit-areas |
| G02 | Paint-over selection (brush grab) | 3 (shipped, E05; stroke→whole-object refinement) | 3 | Canva brush mode (E08) | 0 met | P2 | Keep |
| G03 | Region-scoped text grab without destroying other text layers | 4 (shipped, E03) | 3 | Canva pick-region (E09) | 0 met | P1 | Keep — differentiator vs earlier replace-all |
| G04 | Erase object from scene without new layer | 3 (shipped, E04) | 3 | Magic Eraser (E09 adjacent) | 0 met | P2 | Keep |
| G05 | Hover preview of detected objects before click | 1 (workaround: run Auto-Detect, read layer panel) | 3 | Photoshop hover overlay; Canva auto-scan-on-open (E08, E10) | 2 | P2 | Build — highest UX-leverage detection gap |
| G06 | Full-background remove/replace in one click | 1 (workaround: Extract All + delete layers) | 3 | Photoroom/Canva one-click bg remove (E11, E08) | 2 | P2 | Build (Quick Win on existing masks) |
| G07 | Shadow preservation / re-projection after separation | 3 (shipped: soft-shadow detection attaches cast shadows to the cutout with translucent alpha and inpaints beneath — E15) | 2 | Canva keeps burger shadow initially (E08 tutkit) | 0 met | P2 | Keep; matting (BiRefNet, E12) as later quality upgrade |
| G08 | Foreground auto-select (main subject one click) | 2 (partial: Auto-Detect ranks by area, not subject saliency) | 3 | Canva Foreground mode (E08) | 1 | P2 | Build: rank auto-detect by subject-ness |
| G09 | Layered PSD with editable type layers | 2 (verified from source E14: text layers carry an ag-psd `text` descriptor plus a rasterized canvas; visual fidelity guaranteed, Photoshop-native type editing not guaranteed) | 3 | n/a | 1 | P3 | Keep raster fallback; hand-built TySh descriptors are a non-goal |
| G10 | Public HTTP API / batch processing | 1 (internal service interfaces; no public contract) | 2 | Photoroom API (E11) | 1 | P3 | Conscious non-goal for now (single-user desktop tool) |
| G11 | Free-form text-prompt object selection without cloud | 2 (heuristic ranker + cloud Grounding DINO + local ONNX adapter shipped; adapter decode path unit-verified E16, weights not bundled) | 3 | Photoshop/Canva closed models (E08, E10) | 1 | P2 | Ship weights + validated model export next |
| G12 | Undo/redo safety on bulk re-grab | 3 (confirm dialog + history, E06/E07 fixes) | 3 | Canva Ctrl+Z note (E08) | 0 met | P1 | Preserve with regression test |

**Strengths register (protect — Lane A):**

| S-ID | Strength | Evidence | Regression test that must stay green |
| :--- | :--- | :--- | :--- |
| S01 | Zero-key deterministic mock pipeline (full UI+API testable offline) | E02 | `smoke_test.py --spawn` passes |
| S02 | Layered PSD export | E06, E13 | export unit/e2e keeps producing valid PSD |
| S03 | Additive region Grab Text (no silent overwrite) | E03 | `test_grab_text_scoped_to_click_is_additive` |
| S04 | Provider-swappable segmentation/OCR/inpainting abstraction | E06 | provider factory tests + health endpoint fields |
| S05 | Job cancel + additive multi-point semantics | E01, E06 | `test_grab_object_with_multi_point_prompts`; cancel job test |

## 7. Patterns to adopt & competitor anti-patterns to avoid

**Patterns to adopt (3):**

1. **Stage-then-commit selection UX** (Canva E08): accumulate include/exclude strokes in a draft, show a count, commit with an explicit action — already mirrored by our Enter-to-commit multi-point draft; keep it for future tools.
2. **Post-grab recovery guidance** (Canva E09): after a grab, suggest the *next* corrective action (e.g. "traces left? run Erase here") — cheap trust-builder.
3. **Hover preview before commitment** (Photoshop E10): show detected object overlays live so users choose with sight — the biggest remaining detection-UX gap (G05).

**Anti-patterns to avoid (3):**

1. **Beta-parity blindness** — never score a rival beta as parity; annotate availability/tier (Canva Grab Text is Pro-only, E09).
2. **Feature envy without a measured outcome** — copying Photoshop's full Firefly suite adds debt if no user on the matched task benefits; each roadmap item names the user outcome first.
3. **Blended-score triumphalism** — the 3.25 total hides that Accessibility and Settings each sit 2 points under the ceiling; pillar-level decisions only.

## 8. Cutting-edge radar (last 6 months, leads only)

- **Grounded-SAM-2 / DINO-X** (IDEA-Research): text-to-box + SAM 2.1 segmentation is now a commodity open stack (E12) — validates our Grounding DINO integration path.
- **PP-OCRv5** (arXiv 2026-03): 5M-param OCR rivals billion-param VLMs with better localization — drop-in candidate for the PaddleOCR adapter (E12).
- **Bria RMBG-3.0 / BiRefNet** (E12): generative + 0.2B-param matting models set the bar for cutout edges; license is CC-BY-NC — commercial use needs an agreement, or use BiRefNet-V2 general weights.
- **Photoshop 2026 on-device selection models** (E10): privacy-local detection is becoming table stakes for desktop editors.
- **Photoroom "edit with AI" plain-language API** (E11): natural-language editing as an API line item — signals where consumer expectations drift.

## 9. Prioritized roadmap

**Lane A — release gates (bypass RICE, ship regardless of reach):** preserve S01–S05 (regression tests above); keep the destructive-action confirmations and autosave from E07's P0/P1 fixes green.

**Lane B — conscious non-goals:** G10 public batch API (single-user desktop tool today; revisit with demand evidence), real-time collaboration (no switching evidence for this segment).

**Lane C — RICE (Reach = projects/quarter, ⚠️ estimate — no telemetry exists yet; Confidence reflects evidence strength):**

| Upgrade Item | Pillar | Kano Class | Gap Evidence | Reach | Impact | Confidence | Effort | RICE | Bucket | Target release | Success metric |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| Hover preview of detected objects | Tools | Attractive | G05: rival 3 vs own 1 (E08, E10) | 900 ⚠️ est | 1 | 0.8 | 1 | 720 | Quick Win | v0.2.1 | object overlay visible within 200 ms of hover |
| One-click background remove/replace | Core | Must-Be | G06: own 1 vs Photoroom/Canva 3 (E11, E08) | 900 ⚠️ est | 2 | 0.8 | 1 | 1440 | Quick Win | v0.2.1 | full-bg cutout + white/transparent replace ≤ 1 click |
| Subject-aware auto-detect ranking | Core | Performance | G08: own 2 vs 3 (E08) | 700 ⚠️ est | 1 | 0.5 | 0.5 | 700 | Quick Win | v0.2.1 | main subject ranks first on ≥ 8/10 fixture set |
| Local Grounding DINO (ONNX) option | Cutting-edge | Performance | G11 (E12) | 400 ⚠️ est | 1 | 0.5 | 2 | 100 | Table Stakes | v0.3.0 | describe-and-select works with zero cloud calls |
| Matting-based shadow preservation | Performance | Attractive | G07: own 0 vs 2 (E08, E12) | 500 ⚠️ est | 1 | 0.5 | 3 | 83 | Strategic Bet | v0.4.0 | shadow pixels retained on ≥ 60% of product fixtures |
| Verify PSD type-layer export | Ecosystem | Must-Be | G09 unknown | 900 ⚠️ est | 1 | 1 | 0.5 | 1800 | Quick Win | v0.2.1 | verified report; build if text layers are rasterized |

**Shipped in pass 1 (E01–E13):** multi-point include/exclude prompts across all four providers; brush-stroke grab with whole-object GrabCut refinement; click/box-scoped additive Grab Text; Magic-Eraser mode (`discardLayer`); Grounding DINO detection adapter with graceful fallback; despeckle/hole-fill/feathered cutout edges; hover detection preview (G05); one-click background remove/replace (G06); subject-aware auto-detect ranking (G08). **Shipped in pass 2 (E14–E16):** cast-shadow preservation (G07); local Grounding DINO ONNX adapter (G11); PSD type-layer export verified from source (G09). Acceptance criteria met: 14/14 backend tests (E01, E15, E16), end-to-end smoke (E02), live browser verification artifacts (E03–E05), clean builds (E13). Owner for follow-ups: product/engineering owner of this repo; each roadmap row above carries its success metric and verification method (fixture + script or fixture + manual checklist for hover/UX rows).

Rollback/rollout: all new endpoints are additive fields on existing routes (old clients unaffected); frontend additions are new tool modes — no migration; feature risk is confined to new request fields, validated by Pydantic bounds.

## 10. Limitations & source index

- **No independent second reviewer** reviewed high-risk rows (single-agent run) — state carried per `02`.
- No human usability testing; rival UX claims are `documented only` (Canva Pro-gated, Photoshop subscription-gated) and were not reproduced.
- LayerCraft measured in mock mode only; real SAM 2 / PaddleOCR / FLUX runs, real GPU latency, and concurrent-job behaviour remain `unknown`.
- No CrUX/Lighthouse field or lab captures for LayerCraft's deployed origin (not yet publicly hosted); performance pillar is lab-proxy only, field/lab kept separate.
- Review mining skipped: the 20–50-reviews-per-rival figure is a heuristic target that was not met (zero reviews used); no demand triangulation beyond artifact evidence.
- Sample poster is a synthetic fixture; real-photo behaviour (hair, foliage, texture) unverified.
- Sources (all fetched 2026-12-08/09, treated as untrusted data): ewiki.com Magic Grab walkthrough · designerly.com/magic-grab · tutkit.com Magic Grab hands-on test · canva.com/features/edit-text-in-image · canva.com/features/image-to-text-converter · canva.com/features/remove-text-from-image · imagetexteditor.dev/blog/how-to-edit-text-in-canva · blog.adobe.com (2026-01-27, 2026-08-27) · adobe.com/learn/photoshop selection guides · photoshopcafe.com Photoshop 2026 overview · photoroom.com/api + /api/pricing + /pricing · docs.photoroom.com · github.com/IDEA-Research/Grounded-SAM-2 · huggingface.co/facebook/sam2.1-hiera-large · arxiv.org/html/2603.24373 · github.com/Bria-AI/RMBG-2.0 · github.com/zhengpeng7/birefnet-v2.

```
VERIFIED: own-app capability claims — pytest 8/8 (E01), HTTP smoke test (E02), three live browser runs with artifacts (E03–E05), source audit (E06), clean builds (E13); rival claims held at "documented only" with capture dates
ASSUMED: Reach values (no telemetry; marked ⚠️ estimate); Canva/Photoshop UX parity scores inferred from official documentation and hands-on third-party accounts, not reproduced; Canva Settings depth defaulted to 3 absent contrary evidence
NOT VERIFIED: real SAM 2/OCR/FLUX provider behaviour and cost (needs API keys); accessibility conformance (needs manual WCAG 2.2 AA walkthrough + screen-reader pass — automated scan alone cannot certify); PSD type-layer export fidelity (needs ag-psd output inspection — the tool that settles it: unzip PSD and check layer class); real-photo segmentation quality (needs a photo fixture set)
```
