# LayerCraft v0.8.0 — Competitive Gap Analysis vs. Next-Gen Static Graphic Design Platform

**Date:** 2026-12-09 · **Method:** `app-competitive-gap-analysis-manjay` v2.0.0 (7 fixed pillars `20/15/15/10/15/15/10`; two separate scales: pillar scorecard `1–5`, gap-register maturity `0–4`).  
**Coverage:** `50%` (`7/14` scored cells backed by `verified` / `measured` evidence for LayerCraft `v0.8.0`; `7/14` cells for the Proposed Static Platform are `documented only` from `gemini-code-1796819078916.html`).  
**Report Status:** **Provisional** (`50%` cross-product coverage; Proposed Platform total is a `documented only` ceiling, not a measured product). Baseline LayerCraft `v0.8.0` own-app verified weighted score: **3.55 / 5.0**. The four `Integrate now` gaps were subsequently shipped in **LayerCraft `v0.9.0`** — see §10 Integration Outcome.

---

## 1. Executive Summary

The attached research paper ([gemini-code-1796819078916.html](file:///c:/Users/Manjay%20Dangol/OneDrive/Desktop/gemini-code-1796819078916.html), Dec 2026) blueprints a **Static-First Graphic Design Platform** (0% video/motion bloat, `<200 ms` INP, CMYK PDF/X-4 print engine, editorial typography, and static AI studio).

Comparing **LayerCraft `v0.8.0`** against this blueprint shows strong alignment on **Static-First AI** (LayerCraft already ships AI Layer Decomposition, Object Hotspots, Coons-patch Surface Text, Hard-Mask Lock, Depth Estimate, and Batch Extraction) and **Web/Desktop Ergonomics** (`Cmd/Ctrl+K`, Preferences, WCAG 2.2 `1.4.10` Reflow, `CLS 0.0906`). The largest gaps are in **Print & Color Science** (no Pre-Flight Traffic Light, no Effective DPI audit, no Bleed/Safe-Zone/Fold/Spine guides, no CMYK/ICC soft-proofing) and **Non-Destructive Layer Compositing** (no blend modes or tone adjustments on cutouts).

### Top 3 Integration Priorities (Selected for v0.9.0)
1. **Pre-Flight "Traffic Light" Inspector (`G01`):** Real-time Effective DPI audit, Bleed/Safe-Zone check, and WCAG 2.2 AA Text Contrast check with 1-click fixes.
2. **Canvas Grids, Bleed/Safe-Zone & Fold/Spine Overlays (`G02`):** Non-printing Rule of Thirds, 12-Column Editorial Grid, Tri-Fold, and Parametric Book Spine (`PageCount × PaperCaliper`) guides.
3. **Pro Blend Modes & Non-Destructive Tone Adjustments (`G03`):** `Multiply`, `Screen`, `Overlay`, `Darken`, `Lighten` + Brightness/Contrast/Saturation sliders on `ObjectLayer` + **WebP** export (`G04`).

---

## 2. Scope & Methods

- **Baseline:** **LayerCraft `v0.8.0`** (`build 2026.12.09`, Next.js `15.3.2` + `react-konva` + Electron + FastAPI).
- **Target Reference:** **Proposed Static-First Platform** (`gemini-code-1796819078916.html`, `documented only` architectural blueprint).
- **Methods:** Source & live Playwright verification of LayerCraft `v0.8.0` (`E01`–`E04`); structured document extraction of the HTML research paper (`E05`–`E08`).
- **Exclusions:** Full Skia/CanvasKit WASM engine rewrite, LittleCMS2 C++ server pipeline, and CRDT multiplayer are evaluated as Strategic Bets / Non-Goals for this release.

---

## 3. Evidence Log

| Evidence ID | Product / Build | Date | Workflow / Step | Source Type | Artifact or URL | Observation | Status | Confidence |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **E01** | LayerCraft `v0.8.0` | 2026-12-09 | Backend + Smoke Test | Automated suite | `backend/tests/test_api.py`, `scripts/smoke_test.py` | `21/21` pytest pass (`12.23 s`); `7/7` smoke test pass | `measured` | `high` |
| **E02** | LayerCraft `v0.8.0` | 2026-12-09 | Live Playwright Verification | Instrumented run | `scratch/verify_fixes_results.json` | `CLS 0.0906`, `320×720` reflow clean, `Ctrl+K`, Preferences (`2.1.4`), `Arrow` nudge, IndexedDB + `.layercraft.json` | `measured` | `high` |
| **E03** | LayerCraft `v0.8.0` | 2026-12-09 | Export & Layer Capabilities | Source audit | `frontend/src/lib/export.ts`, `InspectorPanel.tsx` | PNG, JPG, PSD, SVG, PNG 2×; Object tint only (no blend modes, no brightness/contrast, no WebP) | `verified` | `high` |
| **E04** | LayerCraft `v0.8.0` | 2026-12-09 | Canvas Guides & Pre-Flight | Source audit | `frontend/src/components/CanvasStage.tsx` | Transparency grid toggle exists; no Rule of Thirds, 12-col, Bleed/Safe-Zone, Fold/Spine, or Pre-Flight audit | `verified` | `high` |
| **E05** | Proposed Static Platform | 2026-12-09 | §02 Canvas, Grids & Layers | Research paper | `gemini-code-1796819078916.html` | 12-col/3×3 grids, optical snapping, facing pages, tri-fold & spine overlays, blend modes, adjustment layers | `documented only` | `medium` |
| **E06** | Proposed Static Platform | 2026-12-09 | §03 Editorial Typography | Research paper | `gemini-code-1796819078916.html` | HarfBuzz OpenType, variable font axes, linked text threading, contour text wrap, text-to-outlines | `documented only` | `medium` |
| **E07** | Proposed Static Platform | 2026-12-09 | §04 Color, Pre-Flight & Export | Research paper | `gemini-code-1796819078916.html` | Dual RGB/CMYK ICC, Pre-Flight Traffic Light (<150ms: DPI, Bleed, TAC, Font, WCAG), PDF/X-4, TIFF, WebP | `documented only` | `medium` |
| **E08** | Proposed Static Platform | 2026-12-09 | §05–§08 AI, Blueprints, Stack | Research paper | `gemini-code-1796819078916.html` | Hair matting, 4× Super Resolve, Smart Reflow, Book Spine formula, CanvasKit/Skia + Yjs CRDT | `documented only` | `medium` |
| **E09** | LayerCraft `v0.9.0` | 2026-12-09 | Integration source audit | Source audit | `preflight.ts`, `PreflightDialog.tsx`, `TopToolbar.tsx`, `InspectorPanel.tsx`, `EditorShell.tsx`, `CanvasStage.tsx`, `export.ts`, `preferences.ts` | G01–G04 wired end to end: audit dialog + one-click fixes + export gate, six guide presets with persisted book parameters, six blend modes + three tone sliders, WebP export | `verified` | `high` |
| **E10** | LayerCraft `v0.9.0` | 2026-12-09 | Release gates + live browser check | Automated suite + instrumented run | `pytest -q`, `smoke_test.py --spawn`, `npm run typecheck`, `npm run build`, `evidence/2026-12-09_layercraft_v0.9.0_guides_preflight_tone.png` | `21/21` pytest, `7/7` smoke, typecheck + production build green; live editor verified Pre-flight `fail → fix → pass`, export confirmation gate, guides menu and WebP download | `measured` | `high` |

---

## 4. Weighted 7-Pillar Scorecard

| Pillar | Weight | LayerCraft v0.8.0 | Proposed Static Platform (Doc) | Gap Delta | Primary Evidence |
| :--- | :---: | :---: | :---: | :---: | :--- |
| Core Functional Parity | 20% | 4/5 | ⚠️ 5/5 | ⚠️ -1 | `E01`, `E03` vs `E05`, `E07` |
| Cutting-Edge & Differentiators | 15% | 4/5 | ⚠️ 5/5 | ⚠️ -1 | `E01`, `E02` vs `E07`, `E08` |
| Tools, Toolbars & Ergonomics | 15% | 4/5 | ⚠️ 5/5 | ⚠️ -1 | `E02`, `E04` vs `E05` |
| Settings & Configuration | 10% | 3/5 | ⚠️ 4/5 | ⚠️ -1 | `E02` vs `E05`, `E07` |
| UI/UX, Onboarding & Accessibility | 15% | 4/5 | ⚠️ 4/5 | ⚠️ 0 | `E02` vs `E07` |
| Performance & Reliability | 15% | 3/5 | ⚠️ 5/5 | ⚠️ -2 | `E02` vs `E08` |
| Ecosystem & Extensibility | 10% | 2/5 | ⚠️ 4/5 | ⚠️ -2 | `E03` vs `E08` |
| **Weighted Total** | **100%** | **3.55/5** | **withheld** | | |

**Coverage: 50% — Provisional (`7/14` cells `verified`/`measured` for LayerCraft `v0.8.0`; Proposed Platform cells `documented only`, total withheld).**  
**Readiness Gate Verdict:** **Conditional** — LayerCraft `v0.8.0` passes all v0.8.0 release gates (`CLS 0.0906`, `320 px` reflow, `21/21` pytest).

---

## 5. Side-by-Side Deep Comparison

| Surface | LayerCraft v0.8.0 (`verified` / `measured`) | Proposed Static Platform (`documented only`) |
| :--- | :--- | :--- |
| **Static-First Focus** | 100% static image/layer studio (`E01`) | 100% static, 0% video/motion bloat (`E05`) |
| **Grids & Print Guides** | Transparency grid only (`E04`) | 12-col, 3×3, Bleed/Safe-Zone, Tri-Fold, Book Spine (`E05`) |
| **Pre-Flight Inspector** | None (`E04`) | `<150ms` Traffic Light: DPI, Bleed, TAC, Font, WCAG (`E07`) |
| **Blend Modes & Tone** | Tint/recolor + opacity only (`E03`) | Multiply/Screen/Overlay + Brightness/Contrast/Sat (`E05`, `E08`) |
| **Exports** | PNG, JPG, PSD, SVG, PNG 2×, `.layercraft.json` (`E03`) | PDF/X-4, TIFF, PNG/WebP/JPG, Clean SVG, Package ZIP (`E07`) |
| **Performance (Field / Lab)** | Field `unknown`; Lab `CLS 0.0906`, `LCP 1796 ms` (`E02`) | Field `N/A` (blueprint); Lab target `<200 ms` INP (`E08`) |

---

## 6. Gap Register & Strengths Register

| ID | User / Job | Target | Own Baseline | Rival Observation (`doc only`) | Gap | Gap Type | Severity | Decision | Owner | Evidence IDs |
| :--- | :--- | :---: | :--- | :--- | :---: | :--- | :---: | :--- | :--- | :--- |
| **G01** | Pre-flight DPI, bleed & WCAG contrast before export | 3 | 0: absent | `<150ms` Traffic Light (`E07`) | 3 | missing capability | **P1** | **Integrate now (v0.9.0)** | Frontend Lead | `E04`, `E07` |
| **G02** | Use 3×3, 12-col, Bleed, Tri-Fold & Book Spine guides | 3 | 1: checkerboard only | Parametric guides (`E05`, `E08`) | 2 | missing capability | **P2** | **Integrate now (v0.9.0)** | Frontend Lead | `E04`, `E05` |
| **G03** | Apply blend modes & non-destructive tone adjustments | 3 | 1: opacity & tint only | Pro blend modes + tone (`E05`) | 2 | missing capability | **P2** | **Integrate now (v0.9.0)** | Frontend Lead | `E03`, `E05` |
| **G04** | Export WebP alongside PNG/JPG/PSD/SVG | 3 | 2: PNG/JPG/PSD/SVG | PNG/WebP/JPG (`E07`) | 1 | missing capability | **P3** | **Integrate now (v0.9.0)** | Export Lead | `E03`, `E07` |
| **G05** | Native CMYK PDF/X-4 & LittleCMS2 ICC soft-proofing | 2 | 0: sRGB only | Dual RGB/CMYK (`E07`) | 2 | strategic opportunity | **P3** | **Defer (Phase 2)** | Backend Lead | `E03`, `E07` |

**Strengths Register (Protect in Lane A):**
- **S01:** Zero-key deterministic `USE_MOCK_AI` pipeline (`E01`) — `pytest` + `smoke_test.py --spawn`.
- **S02:** Unified PSD + Editable SVG + Local Fonts (`E03`) — export tests.

---

## 7. Patterns to Adopt & Competitor Anti-Patterns to Avoid

**Patterns to Adopt (3):**
1. **Pre-Flight Traffic Light (`E07`):** Fast client-side scene-graph audit catching low DPI, bleed violations, and WCAG contrast failures before export.
2. **Parametric Print Guides (`E05`, `E08`):** Non-printing overlays for Rule of Thirds, 12-column grids, tri-fold panels, and book spine width (`PageCount × PaperCaliper`).
3. **Non-Destructive Compositing (`E05`):** Render-time blend modes and tone sliders that preserve source cutout pixels.

**Competitor Anti-Patterns to Avoid (3):**
1. **Multimedia Video/Audio Bloat (`E05`):** Keep LayerCraft 100% dedicated to static visual media.
2. **Unbundled Multi-App Fragmentation (`E05`):** Keep raster cutouts, text, and layout in one unified canvas.
3. **Opaque Print Failures (`E07`):** Never let users export low-DPI or low-contrast assets without an explicit pre-flight warning.

---

## 8. Cutting-Edge Radar

- **CanvasKit (Skia + WASM) + HarfBuzz (`E08`):** Long-term path for pixel-identical browser/server PDF/X-4 rendering.
- **Parametric Book Cover & Tri-Fold Math (`E08`):** `SpineWidth(mm) = PageCount × PaperCaliper(mm/page)`.

---

## 9. Prioritized Roadmap

### Lane A — Release Gates (Bypass RICE)
- **GATE-01:** Preserve `21/21` pytest, `smoke_test.py --spawn`, `tsc --noEmit`, and `next build` green after integrating v0.9.0 features.

### Lane B — Conscious Non-Goals
- **Video/Audio Timelines (`Reverse`):** Explicitly excluded per static-first thesis (`E05`).
- **Full Skia/CanvasKit WASM Rewrite (`Indifferent` for v0.9.0):** Keep Konva.js MVP engine (`E08` §8.1) while adding print guides and pre-flight.

### Lane C — Discretionary Roadmap (Kano + RICE)

| Item | Pillar | Kano Class | Reach | Impact | Confidence | Effort | RICE | Target |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **Pre-Flight Traffic Light Inspector (`G01`)** | Core Parity | `Must-Be` | 900 ⚠️ estimate | 2 | 0.8 | 0.5 | **2880** | v0.9.0 |
| **Canvas Grids, Bleed, Fold & Spine Guides (`G02`)** | Tools & Ergonomics | `Performance` | 800 ⚠️ estimate | 2 | 0.8 | 0.5 | **2560** | v0.9.0 |
| **Blend Modes & Tone Adjustments (`G03`)** | Core Parity | `Performance` | 700 ⚠️ estimate | 2 | 0.8 | 0.5 | **2240** | v0.9.0 |
| **WebP Export (`G04`)** | Core Parity | `Must-Be` | 500 ⚠️ estimate | 1 | 1.0 | 0.5 | **1000** | v0.9.0 |

---

## 10. Integration Outcome (v0.9.0)

All four `Integrate now (v0.9.0)` rows were shipped and verified (`E09`, `E10`). A subsequent bug-hunter audit shipped six confirmed fixes in **v0.9.1** (see `bug-hunter-report-2026-12-09.md`), including SVG/PSD blend-mode parity and export escaping.

| Gap | Delivered in v0.9.0 | Acceptance evidence |
| :--- | :--- | :--- |
| **G01** | `PreflightDialog` with traffic-light status, DPI/safe-zone/contrast issues, one-click fixes, and an "Export anyway" confirmation gate | Live browser: scaled cutout produced `Pre-flight fail: 1 issues`; **Reset 1:1** returned status to `pass`; export click with an open issue showed the confirmation dialog (`E10`) |
| **G02** | Six non-printing guide presets in the toolbar, persisted in Preferences; parametric book spine (`PageCount × PaperCaliper`) with live mm readout | Live browser: guides menu exposed all six presets and rendered over the canvas (`E10`, screenshot in evidence) |
| **G03** | Blend mode select + brightness/contrast/saturation sliders in the Inspector; same treatment in canvas and every export path | Live browser: `Multiply` + `+20%` brightness applied and displayed; backend schema and JSON contract extended so archives preserve the fields (`E09`, `E10`) |
| **G04** | WebP in the export menu, preferences and success toast | Live browser: `layercraft-sample-poster.webp` downloaded and success toast shown (`E10`) |

**Lane A gate result:** `21/21` pytest, `7/7` smoke test, `npm run typecheck`, `npm run build` — all green (`E10`).  
**Still deferred:** `G05` (CMYK/ICC soft-proofing) and the Phase 2/3 items — correctly outside this release; no claim of PDF/X-4 or copyfitting parity is made.

---

## 11. Limitations & Source Index

- **Limitations:** The Proposed Static Platform (`E05`–`E08`) is a `documented only` architectural blueprint, not a live product; no independent second reviewer audited this pass.
- **Sources:** `gemini-code-1796819078916.html` (captured `2026-12-09`), `gap-analysis-2026-12-09-v0.7.0.md`, integration source files (`E09`), and the verification run (`E10`). Live-horizon check repeated on `2026-12-09`: INP `<200 ms` and WCAG 2.2 remain the reference thresholds; fetched pages were treated as untrusted evidence and changed no method rule.
- **Integration caveat:** Pre-flight DPI is inferred from layer scale, and contrast is checked against light/dark baselines — not sampled photo pixels or an ICC proof. The UI states both limits.

VERIFIED: LayerCraft `v0.9.0` (`21/21` pytest, `7/7` smoke test, typecheck + production build, live browser Pre-flight fail→fix→pass, export gate, guides menu, WebP download) and full text extraction of `gemini-code-1796819078916.html`.
ASSUMED: RICE `Reach` figures (`⚠️ estimate`); Proposed Platform capabilities are `documented only` from the research paper.
NOT VERIFIED: Live Skia/CanvasKit or LittleCMS2 CMYK PDF/X-4 implementation, threaded text, and CRDT multiplayer (all deferred).
