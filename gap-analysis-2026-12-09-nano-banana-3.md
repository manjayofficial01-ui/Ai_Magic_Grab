# LayerCraft — Competitive Gap Analysis vs Google Nano Banana 3

Date: 2026-12-09 · Method: `app-competitive-gap-analysis-manjay` v2.0.0 — 7 pillars, fixed weights `20/15/15/10/15/15/10`; two scales (pillar 1–5, gap maturity 0–4).
**Status: PROVISIONAL — blended weighted total withheld.** Coverage is 33% (7 of 21 scored cells carry `verified`/`measured`/`observed` evidence). Every rival cell is `documented only`: Nano Banana 3 was not operated in this pass. See §4 and §10.

This report extends `gap-analysis-2026-12-09.md` (Canva / Photoshop / Photoroom). It adds the new rival that the two attached launch documents describe, and it corrects the earlier coverage claim (see §10, correction C1).

## 1. Executive summary

Nano Banana 3 (Google DeepMind, launched 2026-12-08) is the first rival that competes with LayerCraft on LayerCraft's own sentence — "turn a flat image into editable layers" — rather than only on manual selection. It decomposes a flat image into 3–6 raster layers, reconstructs hidden pixels, returns editable SVG, exports native transparency at up to 8K, and accepts hard masks (E22, E23).

| Headline | Result |
| :--- | :--- |
| LayerCraft own scorecard | **2.9 / 5** (all 7 pillar cells evidenced) |
| Nano Banana 3 documented ceiling | **4.0 / 5 †** — `documented only`, no observed run |
| Blended comparison total | **withheld** — rival never observed (coverage 33%) |
| Threat level | **High for the "edit after extract" job; moderate for the "extract my own artwork" job** |

Where LayerCraft still wins on measured evidence: exact text metadata and font matching (E19, E23), layered PSD with type descriptors, cast-shadow preservation (E17), additive region text grab (E17), and a fully local / zero-key pipeline — Nano Banana 3 is cloud-only, paid, and has no free API tier (E23).

Where it now loses: **recolor/restyle/replace of an extracted object** (no control exists — object inspector exposes opacity only, E20), **editable SVG export**, **hard-mask locking**, **output above 4096 px**, and **ecosystem reach** (Gemini app, Google Pics/Workspace, Flow, API, Adobe/Figma/Comfy/Unreal partner signals, E23).

Directional read: LayerCraft's core extraction is no longer the differentiator. The differentiator that survives is *deterministic, local, metadata-rich extraction* for artwork the customer already owns. The gap that decides the next release is the **post-extract edit loop** (recolor, restyle, vectorize).

## 2. Scope & methods

- **Decision fed:** which post-extract capabilities to add in v0.3, and which Nano Banana 3 capabilities are conscious non-goals.
- **Horizon:** next two minor releases (~1 quarter). **Segment:** designers, marketers and print/prepress users who own the source artwork and must keep it pixel-faithful (product shots, posters, packaging).
- **Baseline:** LayerCraft at workspace state 2026-12-09 — FastAPI backend `USE_MOCK_AI=true`, Next.js editor, Electron desktop shell.
- **Rivals in scope:** Google Nano Banana 3 (**direct substitute** for layer extraction and precision editing, `documented only`), with Canva Magic Grab and Adobe Photoshop carried forward from the earlier pass as context only. No rival was logged in or operated.
- **Methods per question:** scripted own-app run (pytest, typecheck, build), route/schema/source audit, and document analysis of two attached research reports (capture date 2026-12-09).
- **Availability rules:** Nano Banana 3 features are annotated where the sources disagree (API vs app vs developer-gated). A beta or gated feature is never scored as parity.
- **Excluded:** pricing strategy, brand/marketing claims, real SAM 2 / PaddleOCR / FLUX provider runs (no paid keys), any login or paywall bypass.

## 3. Evidence log

| ID | Date | Subject | Source / artifact | Observation | Status | Confidence |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| E17 | 2026-12-09 | LayerCraft backend suite | `pytest -q` in `backend/` (this session) | 14 passed in 11.51 s: multi-point, stroke, eraser, scoped text grab, bg remove (white/transparent/none), shadow attach, local Grounding DINO decode | measured | high |
| E18 | 2026-12-09 | LayerCraft build health | `evidence/2026-12-09_typecheck-nb3.txt`, `evidence/2026-12-09_build-nb3.txt` | `tsc --noEmit` exit 0; `next build` exit 0 (static prerender) | measured | high |
| E19 | 2026-12-09 | LayerCraft API + schema surface | `backend/app/api/routes.py`, `backend/app/schemas/project.py` | 15 routes: upload, get/put project, grab-object, preview-detect, remove-background, auto-detect, select-by-text, merge, grab-text, extract-all, inpaint, job get/cancel, asset. No generation, SVG, upscale, depth or mask-upload route; `GrabObjectRequest` accepts point/points/box/polygon/stroke only | verified | high |
| E20 | 2026-12-09 | Object/background inspector controls | `frontend/src/components/InspectorPanel.tsx` | object and background expose opacity only; text exposes fill hex, size, family, align, opacity. No tint/recolor for object layers | verified | high |
| E21 | 2026-12-09 | Input limits | `backend/app/config.py` | 15 MB upload, 4096 px max dimension, 10 px default dilation, shadow detection on | verified | high |
| E22 | 2026-12-09 | Nano Banana 3 — long technical report (attached) | `gemini-code-1796799691144.html` | launch 2026-12-08; scene-graph claim; 3–6 raster layers with hidden-region inpainting; bounded binary mask; adaptive lighting/reflection/3D wrap; think level `minimal/medium/high`; 14 reference images; layer extraction developer-gated; Kingy.ai/PCMag reporting cited | documented only | medium |
| E23 | 2026-12-09 | Nano Banana 3 — launch research report (attached) | `nano-banana-3-research-report.html` | native alpha (`transparent`/`opaque`/`auto`); hard mask with 512² min, ~2K max area, 8:1 max ratio; 1K/2K native, 4K/8K upscale; 14 ratios; layered SVG single-turn, 300 s timeout advice; promptable segmentation/depth/normals; $0.0336 per 1K, $0.3402 per 8K; no free tier; 5,000 grounding searches/month then $14/1,000; SynthID + C2PA; model card lists slow/timeout, small-text and identity failures | documented only | medium |
| E24 | 2026-12-09 | Baseline comparison (prior pass) | `gap-analysis-2026-12-09.md` | Canva 4.20 / Photoshop 4.75 documented-only benchmark; LayerCraft 3.25 at that pass | measured / documented only | high |
| E25 | 2026-12-09 | End-to-end pipeline (prior pass) | `evidence/smoke-test-2026-12-09-pass2.txt` | 7-step mock pipeline passed; cutout + clean plate downloadable | measured | high |

Capture conditions for own-app rows: Windows 11, backend `USE_MOCK_AI=true` on 127.0.0.1:8000, mock OCR + Telea inpainting, synthetic poster fixture, 2026-12-09. No real provider call was made.

**Availability annotations from the rival sources (E22, E23):** layer extraction is described as "developer-gated" by one source, present in Flow/API by another; SVG is single-turn and cannot chain a conversation; the Gemini app editor and Google Pics differ in which controls they expose; Google Pics editing tools start English-only. These are noted, not reconciled — a hands-on run must settle them.

## 4. Weighted 7-pillar scorecard

Scale: `5` benchmark · `4` strong · `3` parity · `2` friction-heavy · `1` missing or broken · `N/A` unverified.

| # | Pillar | Weight | LayerCraft | Nano Banana 3 † | Gap Delta | Primary evidence |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| 1 | Core Functional Parity | 20% | 3 | 4 † | −1 | E17, E19, E21 vs E22, E23 |
| 2 | Cutting-Edge & Differentiators | 15% | 2 | 5 † | −3 | E19 vs E22, E23 |
| 3 | Tools, Toolbars & Ergonomics | 15% | 4 | 4 † | 0 | E17, E19, E20 vs E22, E23 |
| 4 | Settings & Configurations | 10% | 3 | 4 † | −1 | E19, E21 vs E23 |
| 5 | UI/UX, Onboarding & Accessibility | 15% | 3 | 4 † | −1 | E18, E20 vs E22, E23 |
| 6 | Performance & Reliability | 15% | 3 | 3 † | 0 | E17, E18, E25 vs E23 |
| 7 | Ecosystem & Extensibility | 10% | 2 | 4 † | −2 | E19 vs E23 |
| | **Weighted total** | **100%** | **2.9 / 5** | **withheld** | | |

- LayerCraft's 2.9 is a full-coverage own-app score: 7 of 7 pillar cells carry `measured`/`verified` evidence. Arithmetic: `3·.20 + 2·.15 + 4·.15 + 3·.10 + 3·.15 + 3·.15 + 2·.10 = 2.90`.
- Nano Banana 3's pillar cells are **cited but `documented only`** (E22, E23). Coverage across the comparison is 7/21 = **33%**, so the blended total is withheld and no ranking is claimed. `†` = documented ceiling, not a measured result.
- **Gap Delta** = LayerCraft − Nano Banana 3 (negative = we are behind). No pillar leads on measured evidence; Tools and Performance are level *on the evidence we hold*, which is not a claim that the rival is worse.
- Nano Banana 3 pillar notes: Core 4 — strong generation/edit/extract but no PSD, no font identification, and copy behaviour still fails on long text (E23 model card). Cutting-edge 5 — first shipping promptable depth/normal perception plus layered SVG in a general model. Settings 4 — resolution, 14 ratios, thinking level, background mode, mask, task switch; depth not credited beyond documents. UX 4 — redesigned app/Pics editors documented, **accessibility unverified, so not credited**. Performance 3 — Google's own card lists slowness and timeouts, SVG needs a 300 s allowance, and one launch-day forum report describes soft 8K (E23); latency is unknown, never 0. Ecosystem 4 — API plus app/Workspace/Flow plus partner signals, which are rollout signals, not delivered integrations.

## 5. Side-by-side deep comparison

| Surface | LayerCraft (verified) | Nano Banana 3 (documented only) |
| :--- | :--- | :--- |
| Core job | Extract from an image the user owns; never generate | Generate and edit, then extract the result |
| Object selection | Click, multi-point +/−, box, brush stroke, freehand lasso, polygon, auto-detect up to 20, hover preview, select-by-text (E19) | Tap, doodle, box, point, or describe; reference-image control up to 14 images (E22, E23) |
| Object edit after extract | **Opacity only** (E20) | Recolor to HEX, restyle, resize, remove, replace, move; shadow/reflection follow the scene (E22) |
| Text | OCR string, polygon, rotation, size estimate, sampled hex, font match, live retype | Crisper rendering, in-place translation, editable text inside SVG; no font identification |
| Layer model | Object cutout at original x/y + inpainted clean plate + live text layers (E17, E25) | 3–6 full-canvas raster layers with hidden-region reconstruction (E22, E23) |
| Mask contract | Internal masks only; no mask upload (E19) | Hard mask: white may change, black preserved; mask must be lossless and aligned (E23) |
| Transparency | RGBA cutouts; transparent background replacement (E17) | `transparent` / `opaque` / `auto`; RGBA PNG required for alpha (E23) |
| Vector output | **None** (E19) | Layered editable SVG + flattened PNG preview (E23) |
| Resolution | 4096 px in and out (E21) | 1K/2K native, 4K/8K upscale; 10,880 × 6,120 at 8K/16:9 (E23) |
| Depth / normals | **None** (E19) | Promptable segmentation, metric depth, camera-space normals (E23) |
| Background work | Telea / LaMa / FLUX Fill, dilation 0–64 px, re-inpaint (E19, E21) | Generated reconstruction of occluded regions (E22) |
| Export | Flattened PNG/JPEG + layered PSD with type descriptors | PNG/JPEG/SVG; no PSD |
| Availability | Local desktop + web; `USE_MOCK_AI` needs zero keys (E17, E18) | Cloud only; paid; no free Developer API tier (E23) |
| Cost | Compute only (local); optional paid providers | $0.0336 per 1K image, $0.3402 per 8K, batch half (E23) |
| Provenance | Original file preserved; no credentials emitted | SynthID + C2PA credentials on output (E23) |
| Public API | Internal service interfaces only (E19) | Interactions API + `generateContent`; `v1beta` for new tasks (E23) |

## 6. Gap register (maturity 0–4) and strengths

Maturity is set from a user outcome, not from the best rival: `0` verified absent · `1` workaround · `2` partial · `3` meets target · `4` exceeds. Gap = `max(0, target − own)`.

| ID | Criterion / user job | Own | Target | Rival observation | Gap | Severity | Decision |
| :--- | :--- | :---: | :---: | :--- | :---: | :---: | :--- |
| G01 | Recolor or restyle one grabbed object (brand HEX) without leaving the app | 1 (workaround: export and edit elsewhere; E20) | 2 | HEX recolor + font restyle documented (E22) | 1 | P2 | **Build** — canvas tint/HSL on the cutout; no model call needed |
| G02 | Replace an object with a different one | 1 (Erase, then paste an external image) | 1 | Generative replace documented (E22, E23) | 0 | P3 | Non-goal; revisit only if generation is added |
| G03 | Export grabbed text and objects as editable SVG | 0 (no vector route; E19) | 2 | Layered SVG, editable text, single-turn (E23) | 2 | P2 | **Build** — text first (metadata already exists), then object paths |
| G04 | Lock protected pixels with a supplied mask | 0 (no mask upload; E19) | 2 | Hard mask, white/black contract (E23) | 2 | P2 | **Build** — optional PNG mask on `grab-object` |
| G05 | Split a flat image into named layers with hidden regions reconstructed | 3 (cutout + clean plate + text; E17, E25) | 3 | 3–6 full-canvas layers (E22) | 0 | P3 | Keep; add full-canvas layer mode only if users ask |
| G06 | Deliver print-size output above 4096 px | 1 (4096 px ceiling; external upscale) | 2 | 8K upscale, softness reported by one developer (E23) | 1 | P2 | **Build** — 2× export path with honest "no new detail" label |
| G07 | Native transparency on cutouts | 3 (RGBA + transparent replace; E17) | 3 | Alpha documented (E23) | 0 | P3 | Keep |
| G08 | Depth / normal maps for relighting and shadow re-projection | 0 (E19) | 1 | Promptable depth + normals (E23) | 1 | P3 | Watch — feed the cutting-edge radar |
| G09 | Exact text metadata + webfont match on grabbed text | 3 (font, size, hex, rotation, match; E17, E19) | 3 | Crisper text, but no font identification (E23) | 0 | P2 | **Protect** — this is a measured lead |
| G10 | Local / offline run with no data leaving the machine | 3 (local and mock providers; E17, E21) | 3 | Cloud only, paid (E23) | 0 | P1 | **Protect** — the one structural differentiator |
| G11 | Batch processing or a public API | 1 (internal interfaces; E19) | 2 | API plus Batch (E23) | 1 | P3 | Non-goal now; revisit with demand |
| G12 | Keep subject/product identity across turns | 0 | 1 | Reference images and continuity (E22, E23) | 1 | P3 | Non-goal unless generation is added |
| G13 | Provenance and rights handling on export | 1 (original preserved, no credentials) | 1 | SynthID + C2PA (E23) | 0 | P3 | Watch; show source-file hash in export metadata if asked |

**Strengths register (protect — Lane A):**

| S-ID | Strength | Evidence | Regression test that must stay green |
| :--- | :--- | :--- | :--- |
| S01 | Zero-key, deterministic mock pipeline (whole UI + API testable offline) | E17, E25 | `scripts/smoke_test.py --spawn` |
| S02 | Layered PSD with type descriptors | E24 | export produces a PSD that opens with text layers |
| S03 | Additive, region-scoped Grab Text (no silent overwrite) | E17 | `test_grab_text_scoped_to_click_is_additive` |
| S04 | Exact text metadata + webfont matching | E17, E19 | font-match unit path + grab-text assertions |
| S05 | Cast-shadow preservation with soft alpha | E17 | `test_grab_object_attaches_soft_shadow` |
| S06 | Local/offline operation, provider-swappable | E17, E21 | health endpoint provider fields; mock mode boot |
| S07 | Selection breadth (7 prompt types + hover preview) | E19 | `test_grab_object_with_multi_point_prompts`, `test_preview_detect_returns_boxes_without_layers` |

## 7. Patterns to adopt & competitor anti-patterns to avoid

**Patterns to adopt (3):**

1. **Treat the extracted layer as a reusable asset, not a one-way export** (E22). Nano Banana 3's whole upgrade is "edit pieces after the image exists". LayerCraft already produces the pieces; it just has no edit verbs on them. Add recolor/restyle before adding anything generative.
2. **Ship a self-contained artifact plus a preview, and state the limits** (E23). Nano Banana 3 returns SVG *and* a flattened PNG for preview, and warns that some SVG layers may stay raster. Copy that contract when SVG export lands: never imply all-path vector output.
3. **Acceptance-test the protected pixels** (E23 pilot matrix). Its hard-mask pilot compares decoded pixels outside the mask. Use the same test shape for our inpainting: a fixture that asserts outside-mask pixels are unchanged within a stated tolerance.

**Anti-patterns to avoid (3):**

1. **Pixel-guarantee language on semantic prompts.** Google's own model card lists hallucinations, small/long text failures, occasional pose retention and residual doodle marks (E23). Never write "change only the cap" as a guarantee; keep a hard-mask path for that promise.
2. **Resolution sold as quality.** 8K is an upscale option; a launch-day developer reported soft 8K output, and 8K costs ~10× a 1K image (E23). We must not market pixel count as detail.
3. **Documented-parity scoring.** The earlier pass credited 100% coverage while every rival cell was `documented only`. A launch blog is a lead, not a measurement (correction C1).

## 8. Cutting-edge radar (leads only, last 6 months)

- **Promptable perception as a mask source** (E23): one model returning segmentation, metric depth and camera-space normals. Depth/normal maps are the useful part for us — relighting and shadow re-projection on an extracted layer. Benchmark caveat: aligned depth δ1 95.9% but absolute metric δ1 36.3%, and normals lose to specialists on ScanNet.
- **Layered SVG as the new export unit** (E22, E23): vector-first delivery of edited scenes. Photoshop, Figma, Comfy and Unreal integrations are named rollout signals; treat them as direction, not delivery.
- **Hard masks as the trust contract** (E23): the reliable path is a mask, not a prompt. Cheap for us to support and directly reusable by prepress and packaging users.
- **Provenance metadata** (SynthID, C2PA) is becoming default on generated output (E23). For an extraction tool the equivalent is a source hash and an edit log.
- **Cost floor** (E23): $0.0336 per 1K image, no free tier. Local extraction stays cheaper for the owned-artwork job until a customer needs generation.

## 9. Prioritized roadmap

**Lane A — release gates (ship regardless of reach):** keep S01–S07 green (E17, E18); keep the destructive-action confirmations and autosave from the earlier pass; no regression in outside-mask pixel fidelity when G04 lands.

**Lane B — conscious non-goals:** generation, object replacement, reference-image identity, public batch API. Each needs demand evidence, and each moves LayerCraft into Nano Banana 3's cost and rights model.

**Lane C — RICE** (Reach = projects/quarter, ⚠️ estimate — no telemetry exists; Confidence reflects evidence strength; Effort in person-weeks):

| Upgrade item | Pillar | Kano | Gap evidence | Reach | Impact | Conf. | Effort | RICE | Bucket | Target | Acceptance criterion | Owner |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- | :--- |
| Object recolor/tint on the cutout | Core | Performance | G01: own 1 vs 2 (E20, E22) | 800 ⚠️ | 2 | 0.8 | 0.5 | 2560 | Quick Win | v0.3.0 | object recolors to target HEX with ΔE ≤ 3 on the swatch fixture; alpha unchanged | product owner |
| Hard-mask lock on grab-object | Core | Must-Be | G04: own 0 vs 2 (E19, E23) | 500 ⚠️ | 2 | 0.6 | 1 | 600 | Quick Win | v0.3.0 | outside-mask pixels bit-identical in the cutout; mismatched-size mask rejected 400 | product owner |
| Editable SVG export (text first) | Core | Performance | G03: own 0 vs 2 (E19, E23) | 600 ⚠️ | 2 | 0.6 | 2 | 360 | Quick Win | v0.3.0 | SVG opens in Figma/Illustrator, text selectable, PNG preview matches flatten within 1 px | product owner |
| 2× high-resolution export path | Perf | Performance | G06: own 1 vs 2 (E21, E23) | 700 ⚠️ | 2 | 0.7 | 2 | 490 | Quick Win | v0.3.1 | 2048 px project exports at 4096 px with SSIM ≥ 0.90 vs native fixture | product owner |
| Depth/normal map preview | Cutting-edge | Attractive | G08: own 0 vs 1 (E19, E23) | 200 ⚠️ | 1 | 0.4 | 3 | 27 | Strategic Bet | v0.4.0 | preview renders on the fixture set; labelled "estimate, not measurement" | product owner |
| Batch folder processing | Ecosystem | Performance | G11: own 1 vs 2 (E19, E23) | 300 ⚠️ | 2 | 0.5 | 3 | 100 | Table Stakes | v0.4.0 | 10-image folder runs unattended with per-file job status | product owner |

Rollout and rollback: all items are additive — new request fields default to off, new tools are new modes, no schema migration. G01 and G06 are client-side only and can ship behind a toggle; G04 changes one request schema with a bounded optional field.

## 10. Limitations & source index

- **Coverage 33% (7/21 cells).** The whole rival column is `documented only`; Nano Banana 3 was never operated. The blended total is withheld by the coverage gate, and pillar deltas are directional only.
- **C1 — correction to the earlier pass.** `gap-analysis-2026-12-09.md` states "Coverage: 100%". Under v2.0.0 rules a `documented only` cell is not covered. Corrected coverage for that report is 33% as well (7 own cells of 21), and its 3.25 vs 4.20/4.75 totals should be read as provisional.
- **Source conflict unresolved:** layer extraction is "developer-gated" in one attachment (E22, citing PCMag) and present in Flow/API in the other (E23). Both are held as leads; neither is a measured capability.
- **No live web verification in this pass.** All rival facts come from the two attached documents (capture 2026-12-09) and the sources they cite. Nothing was fetched, so no page could be treated as a measurement.
- **Own-app evidence is mock mode.** Real SAM 2 / PaddleOCR / FLUX behaviour, GPU latency, concurrent jobs and cost stay `unknown`.
- **Accessibility unverified** for both products. Automated scans cannot certify WCAG 2.2 AA; no manual walkthrough or screen-reader pass was run, so the UX pillar credits workflow only, not conformance.
- **Reach values are ⚠️ estimates.** No telemetry, no review mining, no human usability test.
- **Timing methods differ:** our lab numbers are mock-mode CPU jobs; Google's 300 s SVG allowance is guidance, not latency, so the Performance pillar stays level rather than ranked.
- **Validator not run:** `scripts/validate-gap-report.mjs` is not present in this workspace (only `scripts/smoke_test.py`). Weight sum, pillar count, per-cell citations, scale separation, RICE arithmetic and synthetic labelling were checked by hand instead.

**Evidence plan to lift coverage above 50% (one working day, ~$1 of API spend):**

| Step | Action | Converts |
| :--- | :--- | :--- |
| 1 | Get a Developer API key; note there is no free tier | E23 pricing row |
| 2 | Run the six pilots from the launch report: catalog recolor, poster localization, campaign consistency, 8K vs 2K, perception masks, batch latency | Core, Cutting-edge, Performance |
| 3 | Log decoded pixels outside a hard mask on the catalog fixture | Mask contract trust |
| 4 | Open the SVG in Figma and Illustrator; record rasterized layers and font substitution | SVG export claim |
| 5 | Time 2K, 4K and 8K jobs, including one rejected run | Latency and yield |
| 6 | Screen-reader pass over the Gemini app editor and Google Pics | Accessibility credit |

**Sources (held as untrusted data, captured 2026-12-09):** attached `gemini-code-1796799691144.html` and `nano-banana-3-research-report.html`; the latter cites blog.google Nano Banana 3 launch and Gemini app posts · cloud.google.com announcement · Workspace Updates (Google Pics) · ai.google.dev model spec and image-generation guides · deepmind.google model card · aistudio.google.com perception guide and benchmarks · the-decoder.com · dev.to Google AI walkthrough · agentspulse.github.io · discuss.ai.google.dev 8K report. Own-app sources: `backend/app/api/routes.py` · `backend/app/schemas/project.py` · `backend/app/config.py` · `frontend/src/components/InspectorPanel.tsx` · `evidence/2026-12-09_typecheck-nb3.txt` · `evidence/2026-12-09_build-nb3.txt` · `evidence/smoke-test-2026-12-09-pass2.txt`.

```
VERIFIED: own capability surface (15 routes, 7 prompt types, no SVG/upscale/mask-upload/depth route, opacity-only object inspector); 14/14 backend tests; clean typecheck and build; prior smoke test and browser artifacts
ASSUMED: Rival pillar scores are documented ceilings from two launch reports, not observations; Reach values ⚠️ estimate; layer extraction availability differs between the two sources; UX scores credit workflow only, not accessibility conformance
NOT VERIFIED: Any Nano Banana 3 behaviour, latency, yield or price in practice (needs an API key and the six-pilot run); real SAM 2/PaddleOCR/FLUX quality and cost; WCAG 2.2 AA conformance for either product; real-photo segmentation on hair, glass and texture
```
