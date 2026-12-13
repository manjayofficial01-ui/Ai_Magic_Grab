# Gap Analysis — LayerCraft vs Canva Magic Grab

Date: 2026-12-10
Scope: object, people and text extraction from a flat image, plus automatic background reconstruction.
Target: LayerCraft 0.7.0 (build 2026.12.09), web and Electron.
Method: app-competitive-gap-analysis v2.0.0, seven fixed pillars, two separate scales.
Status: **Provisional** — LayerCraft cells 7/7 evidence-backed, Canva cells 0/7 (no hands-on session). Weighted total covers LayerCraft only.

---

## 1. Decision and framing

**Decision this report supports:** which extraction capabilities add real user value to LayerCraft in the next release, and which rival features to refuse.

**Segment:** one designer or marketer who has a flat image (poster, product photo, screenshot) and needs separate, movable layers without a full photo editor.

**Rivals a customer could actually switch to:** Canva Magic Grab + Grab Text (paid plans), Photoshop object selection and generative fill. Canva is the chosen rival because it sells the same outcome — move the subject, keep a usable background — inside an easy editor.

**Method per question**

| Question | Method |
| :--- | :--- |
| What does Magic Grab promise? | Desk review of official help pages (E02) |
| What does it actually do? | `unknown` — no authenticated Canva session this run |
| What does LayerCraft do today? | Code read (E04) + live API run (E05) |
| Where is the gap? | Gap register with a target set from the user outcome |
| What ships next? | RICE over the surviving items |

---

## 2. Evidence log

| ID | Source | Claim it supports | Status | Confidence | Captured |
| :--- | :--- | :--- | :--- | :--- | :--- |
| E01 | Research report PDF (Canva Magic Grab, v1.0) | Four-link model: candidates, clean edges, background plate, non-destructive editing. Filled background is a reconstruction, not recovered truth. | documented only | High for the model, none for Canva internals | 2026-12-10 |
| E02 | https://www.canva.com/help/using-magic-grab/ | Click or brush to select, then Grab; subject moves "independent of the photo background"; not supported inside frames or grids | documented only | High | 2026-12-10 |
| E03 | https://www.canva.com/help/using-grab-text/ | Text in a photo becomes editable text boxes; available on eligible plans; text near the selection "might get distorted" | documented only | High | 2026-12-10 |
| E04 | `backend/app/services/pipeline.py` (read) | Before this change every grab segmented the immutable original; the plate was rebuilt but never read; an erase left no mask record | measured | High | 2026-12-10 |
| E05 | Live API run, local backend on `127.0.0.1:8000` (`_plate_check.py`, since deleted) | Grab 1 removes the object from the plate; grab 2 reads the plate; a later grab does not restore an earlier removal; an erase persists | measured | High | 2026-12-10 |
| E06 | `backend/.venv` pytest run | 27 tests pass after the pipeline change | measured | High | 2026-12-10 |
| E07 | `frontend/src/components/CanvasStage.tsx`, `frontend/src/lib/export.ts` | Canvas and every export read the plate, not the original | measured | High | 2026-12-10 |
| E08 | `frontend/src/components/InspectorPanel.tsx` | Plate revision and provenance note now shown to the user | measured | High | 2026-12-10 |
| E09 | PDF sections 05–11 | Not available: the extracted text ends inside section 04 | unknown | — | 2026-12-10 |
| E10 | Canva live product | Real edge quality, fill quality, people grouping, quotas | unknown | — | — |

No vendor claim here is treated as a measured outcome. No Canva account, tool or system was accessed.

---

## 3. Weighted scorecard (1–5 pillar scale)

| # | Pillar | Weight | LayerCraft | Evidence | Canva | Note |
| :--- | :--- | :---: | :---: | :--- | :---: | :--- |
| 1 | Core Functional Parity | 20% | 4 | E04, E05, E07 | N/A (E02) | Object, text, erase, plate, layered export all run end to end |
| 2 | Cutting-Edge & Differentiators | 15% | 3 | E04, E05 | N/A (E01) | Plate-first chaining is now real; default fill is still local Telea |
| 3 | Tools, Toolbars & Ergonomics | 15% | 3 | `TopToolbar.tsx`, toolbar measurement 2026-12-10 | N/A (E02) | 11 tools, icon-only strip, one tab stop |
| 4 | Settings & Configurations | 10% | 3 | `InspectorPanel.tsx` | N/A (E02) | Dilation, inpaint engine, hard mask lock, compare |
| 5 | UI/UX, Onboarding & Accessibility | 15% | 3 | 2026-12-09 audit, E08 | N/A (E02) | P0/P1/P2 fixes landed; dialog Tab wrap still unverified |
| 6 | Performance & Reliability | 15% | 3 | E06, E05 | N/A | No timing measured; each grab re-inpaints every mask |
| 7 | Ecosystem & Extensibility | 10% | 3 | `routes.py`, `api.ts` | N/A | REST API, batch, PSD/SVG export, no plugin SDK |

Weights: 20 + 15 + 15 + 10 + 15 + 15 + 10 = 100.

**Weighted score (LayerCraft):** 3.20 / 5 → **64 / 100**.
`(0.20×4) + (0.15×3) + (0.15×3) + (0.10×3) + (0.15×3) + (0.15×3) + (0.10×3) = 3.20`

**Gap Delta:** withheld. A delta needs both sides on the same scale, and no Canva cell is verified. Scoring Canva from help pages alone would be a guess.

**Coverage:** LayerCraft 7/7 cells cited (100%); Canva 0/7 (0%). Overall coverage 50% → the report is **Provisional** and the competitor total is withheld.

---

## 4. Side-by-side capability view

| Capability | LayerCraft | Canva Magic Grab | Evidence |
| :--- | :--- | :--- | :--- |
| Select by click, box, brush, lasso, polygon | Yes | Click and brush only (E02) | E02, `TopToolbar.tsx` |
| Separate object layer with mask | Yes | Yes | E05 |
| Fill the hole left behind | Yes, always, even with AI fill off | Yes (implied by "keeping its background") | E01, E05 |
| Fill is built from the untouched original | Yes, every rebuild | `unknown` | E04 |
| Removals survive a later grab | Yes (fixed this run) | `unknown` | E05 |
| Erase without keeping a layer | Yes, and the region stays erased | Magic Eraser is a separate tool (E02 page list) | E05 |
| Editable text from a photo | Yes, region or all | Yes, but nearby text can distort (E03) | E03 |
| Layered PSD export | Yes | PSD export exists, layered output `unknown` | `export.ts` |
| Batch across images | Yes, 20 files | No equivalent documented | `BatchDialog.tsx` |
| Desktop offline, no account | Yes | No, account and plan required | `electron/` |
| Real matte for hair and glass | No: binary mask plus soft shadow | `unknown` | `image_ops.py` |

---

## 5. Gap register (maturity 0–4)

Target maturity comes from the user outcome, not from Canva's score.

| ID | Criterion | Own | Target | Gap | Severity | Evidence |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| G-01 | A grab reads the current artwork, so an object can be removed only once | 3 | 3 | 0 | P0, closed | Was 1: grabs read the original while the plate was rebuilt (E04). Fixed (E05) |
| G-02 | A removed object cannot return after a later rebuild | 3 | 3 | 0 | P0, closed | Was 0 for erases: no mask record (E04). Fixed (E05) |
| G-03 | The user can see which image a grab will read, and that the fill is synthetic | 3 | 3 | 0 | P1, closed | Was 0. Plate revision plus note (E08) |
| G-04 | Soft alpha edges for hair, fur, glass | 1 | 3 | 2 | P1, open | Binary mask, `refine_object_mask`; shadow has soft alpha (E04) |
| G-05 | Check edges and fill at high magnification | 1 | 3 | 2 | P1, open | No zoom-to-layer or boundary warning (E04) |
| G-06 | Person grouping: one grab keeps hair, accessories, shadow | 2 | 3 | 1 | P2, open | SAM candidate per click; no group merge (E04) |
| G-07 | Text style fidelity: font, tracking, spacing | 2 | 3 | 1 | P2, open | Font candidate plus size estimate (E04) |
| G-08 | Immutable original kept for compare and reset | 3 | 3 | 0 | — | Original toggle, original never overwritten (E07) |
| G-09 | Rebuild a single region instead of every mask | 1 | 2 | 1 | P2, open | Every rebuild combines all masks (E04) |
| G-10 | Undo a completed job | 2 | 3 | 1 | P2, open | Layer fixes undo; job results are not on the undo stack `unknown` |

Strength register (do not merge into one number):

| Strength | Evidence |
| :--- | :--- |
| Batch extraction with per-file status | `BatchDialog.tsx`, `routes.py` |
| Hard-mask lock over a user PNG | `GrabObjectRequest.maskPng` |
| Local-first, no account, offline desktop build | `electron/`, `storage.py` |
| Layered PSD, SVG with live text, PNG 2× | `export.ts` |

**Readiness gates (reported separately, not scored)**

| Gate | Result | Evidence |
| :--- | :--- | :--- |
| Data-loss: the uploaded original must never be overwritten | Pass | E04, E05 |
| Destructive bulk action: Extract All replaces existing object layers without a prompt | Warn | `pipeline.py` `_run_full_extract` |
| Accessibility: dialog focus stays inside the dialog | Open | Tab wrap not re-tested after the browser tool outage |

---

## 6. Three patterns to adopt, three anti-patterns to avoid

**Adopt**

1. **One working image, rebuilt after every removal.** The plate is both what the user sees and what the next grab reads. It stops a "ghost" object from being grabbed twice (shipped, E05).
2. **Record every removal, not just the result.** A mask per layer plus a mask per erase makes the plate reproducible from the original (shipped, E05).
3. **Name the reconstruction.** The inspector says the filled area is a reconstruction. This matches the report's strongest warning (E01, E08).

**Avoid**

1. **A separate "People" scanner cloned for parity.** E01 shows people are the hardest matte case, not a separate capability. Improve edges first.
2. **Chaining inpaint passes on the previous fill.** Rebuilding from the original keeps quality stable; filling a fill compounds blur.
3. **Hiding destructive work behind one button.** Bulk replace without a prompt is the pattern the 2026-12-09 audit already flagged.

---

## 7. Cutting-edge radar

| Item | State | Action |
| :--- | :--- | :--- |
| Semantic candidate search ("select the red chair") | LayerCraft has Grounding DINO path | Keep, measure quality later |
| Generative fill (FLUX Fill) for large holes | Adapter exists, default is Telea | Offer per-project, do not default |
| Soft matte models for hair | Not present (G-04) | Highest-value open engineering item |
| Layered reconstruction from one photo | Report §09 unavailable in the extract (E09) | Re-read the full report before building |

---

## 8. Roadmap

Shipped in this turn (verified):

| Item | Change | Evidence |
| :--- | :--- | :--- |
| G-01, G-02, G-03 | Plate is the grab source for every partial grab: click, points, box, brush, lasso, polygon, scoped text, AI select, hotspot scan, auto-detect, erase. Full Extract and Grab All Text read the original on purpose, because they replace every layer of that type and rebuild the plate from scratch. Erase masks persist. Plate revision increments. Inspector shows "Grab source: plate vN" plus the reconstruction note. | E05, E06, E08 |

Planned, RICE = (Reach × Impact × Confidence) / Effort. Reach is users in 100, Impact 1–3, Confidence 0–1, Effort in engineer-weeks.

| Rank | Item | R | I | C | E | Score | Covers |
| :---: | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| 1 | Zoom-to-boundary check on the selected layer | 60 | 2 | 0.7 | 1.5 | 56.0 | G-05 |
| 2 | Re-grab one area from the original on purpose | 40 | 2 | 0.6 | 2 | 24.0 | G-01 edge case |
| 3 | Soft alpha matte on the object edge | 70 | 3 | 0.5 | 5 | 21.0 | G-04 |
| 4 | Plate revision history with undo | 50 | 2 | 0.6 | 3 | 20.0 | G-10 |
| 5 | Single-region plate rebuild | 30 | 2 | 0.6 | 3 | 12.0 | G-09 |
| 6 | Person group merge | 35 | 2 | 0.4 | 6 | 4.7 | G-06 |

Acceptance criteria for item 1: with a layer selected, a command zooms to that layer at 200% or more, and the inspector shows the edge at 1:1. Owner: frontend.

---

## 9. Limitations

- No Canva session, so every Canva cell is `documented only` or `unknown`; no Canva total is given.
- The supplied PDF extract stops inside section 04, so sections 05–11 (failure modes, privacy, reference architecture, evaluation plan, recommendations) were not available (E09).
- The live run used the local OpenCV engines (E05). SAM 2, LaMa and FLUX Fill were not exercised.
- No timing or memory measurement, so pillar 6 is a code judgement only.
- The dialog focus wrap is still unverified (readiness gate above).
- `scripts/validate-gap-report.mjs` from the skill is not in this workspace; the checks were applied by hand.

## 10. Source index

| Source | URL | Captured |
| :--- | :--- | :--- |
| Canva Help — Magic Grab | https://www.canva.com/help/using-magic-grab/ | 2026-12-10 |
| Canva Help — Grab Text | https://www.canva.com/help/using-grab-text/ | 2026-12-10 |
| Canva — AI photo editing (feature page) | https://www.canva.com/features/ai-photo-editing | 2026-12-10 |
| Research report PDF supplied with the request | local attachment | 2026-12-10 |
