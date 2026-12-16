# Ai Magic Grab — App Excellence Research Dossier

**Run date:** 2026-12-16
**Skill:** app-building-excellence-research-manjay v3.0.0
**Mode:** FULL (major new capability in a mature app)
**Target:** `D:\000000 Lab\Ai_Magic_Grab`, revision `8e89c7d` (2026-12-14), web + Electron editions, v1.8.4
**Environment measured:** Windows, Git Bash, backend `.venv` (Python 3.12), NVIDIA GeForce RTX 3050 Laptop GPU (6 GB), no `torch` or `onnxruntime` importable in the venv, `paddleocr` importable, bundled models `yolo11n.onnx` (10.9 MB) and `big_lama_fp32.onnx` (208.9 MB)
**Research budget:** one session; public web sources + repository inspection; no paid API calls, no model downloads, no product code changed
**Companion files:** [evidence.csv](evidence.csv) · [matrix.csv](matrix.csv) · [handoff.json](handoff.json)

---

## 0. Handoff — read this first

**Recommendation.** Add one capability that the market now treats as the category itself: **Unflatten — turn a flat design into an editable layered project in one action.** Run it as two tracks:

1. **Ship first, now (slice 1): local text-first Unflatten.** One action turns the text in a flat image into live editable text layers, rebuilds the plate behind it with the bundled LaMa, shows a proof sheet, and commits only on Apply as one undo entry. It reuses parts that already exist (PaddleOCR adapter, font matching, LaMa, Konva text layers, PSD/SVG export with live text) and needs no cloud, no GPU, and no unresolved vendor choice. It directly answers Photoshop's Convert to Text Layers beta (Nov 2026) and LayerPSD's live-type export, while keeping this app's advantages: offline, no account, real PSD/SVG files.
2. **Research first, build second (slices 2–4): whole-design decomposition.** A flat poster becomes background + object layers + live text, with hidden parts filled. Do not pick the engine from memory or vendor pages. Run a capped bake-off on 12 held-out fixtures comparing a hosted decomposition API (Seedream V5.5 Layer Decomposition via WaveSpeed; Qwen-Image-Layered on fal as fallback) with local LayerD (Apache-2.0, CPU-capable). Only the winner gets integrated behind one provider boundary.

**Strongest counterargument.** "Local-first" is this product's stated identity; a hosted decomposition default would break it, and a local 20B diffusion model cannot run on the measured 6 GB GPU. Answer: the hosted engine is opt-in per image with explicit consent and a visible cost, the default stays local, and slice 1 alone is already a useful, fully local capability. If the bake-off fails its gates, the product still ships slice 1 and stays a text-and-object extraction specialist.

**Evidence limits.** No rival product was operated this run: Canva, Photoshop beta, Affinity, LayerGrab and LayerPSD cells rest on vendor documentation or third-party hands-on reports, not on a matched test. No decomposition API was called, so quality, latency and cost per run are listed prices and documented claims, not measurements. This dossier's own checks are limited to file consistency.

**Next action.** Execute slice 1 with the prompt in §7.4. In parallel, authorize the §7.3 bake-off (cap: 20 hosted runs per provider, USD 10 total, disposable fixtures).

| Gate | Result | Basis |
| --- | --- | --- |
| G0 job & scope | PASS | §2 |
| G1 engine model & scorecard | PASS | §3 |
| G2 evidence, matrix, contracts | PASS, provisional on rival behaviour | §4 |
| G3 alternatives & technology | PASS for slice 1; TRIAL bound for whole-design engine | §5 |
| G4 executable handoff | PASS for slice 1; slices 2–4 gated on trial | §7 |
| **Readiness** | **READY_FOR_SLICE (slice 1)** | Whole-design Unflatten is RESEARCH_ONLY until the bake-off runs |

---

## 1. Run record and scope

**Decision this dossier supports.** Which next major capability earns the next release, and how to prove it before committing to a decomposition engine.

**Why FULL.** This is a category-level addition, not a subsystem tweak. It changes what the product promises ("extract what you select" → "make a flat image editable again") and may add a cloud dependency to a local-first app. That needs the full evidence, alternatives and contract treatment.

**Reused prior work.** `audit-output/best-suggestion-2026-12-14.md` (U1–U5 shipped, hosting pending) and `gap-analysis-2026-12-11.md` (editor, export and security gaps closed in v1.5–v1.8). What changed since: a new competitor category (Magic Layers and layer splitters), new open models (Stable Layers, LayerD, BiRefNet-V2, SAM 3.1), and a new Photoshop beta (Convert to Text Layers). Prior reports scored extraction and editing; this report scores **decomposition**.

**Assumptions (reversible, stated to continue).**
- The user wants a product decision for the existing app, not a new product.
- Typical users have no discrete GPU; the measured 6 GB laptop GPU is representative of the lower end.
- Desktop/Electron and the static web export share one frontend; the web edition is editor-only until a hosted bridge exists (E33).
- Images are personal or client artwork; sending bytes off-device requires explicit consent (existing local-first promise).

**Explicit non-goals.** Pricing, accounts, subscriptions, marketing funnels, mobile apps, collaboration, a 12-element-type editor, local 20B-model distribution, and rebuilding the existing shell.

**Out of scope for this run.** No product code, no configuration change, no network calls to paid providers, no model downloads, no user data touched.

---

## 2. G0 — Specify the job and why it matters

**Job statement.**
For a designer or small-business owner who has only a flat poster, flyer, social graphic or AI-generated image (the source file is lost or never existed), turn that single image into an editable layered project — every element on its own layer, text live and editable, background rebuilt behind removed elements, hidden parts plausibly filled — even when elements overlap and the image is shared with an untrusted service, without losing the original, uploading by default, or paying for an account.

**Acceptance scene.** Start with a flattened 1080 × 1350 poster PNG. Choose Unflatten. The app shows real progress stages. A proof sheet appears: left, the original; right, the recomposed result with a layer list (background, objects, live text lines). Generated, once-hidden areas are marked. Toggle a layer off and the layer beneath is complete, not holed. Edit a headline's words; the font, colour, size and position stay close to the original. Choose Apply. The canvas now holds those layers; Ctrl+Z restores the prior state in one step. Export PSD opens in Photoshop with the same order; SVG keeps text as live text. The user knows it worked because the original and recomposition match in the proof sheet and the edited headline reads as typed.

**Current route and pain.**
- Today's route: `Extract all` (YOLO11n COCO detector + OpenCV silhouette segmenter + OCR + LaMa clean plate), `Auto grab`, `Grab text`, or manual brush/box/polygon, then edit in Konva and export (E30, E31).
- Limits observed in code: `Extract all` detects at most 6 objects by default (max 20); the detector knows 80 COCO classes, so it cannot name a price tag, a button, a logo or a decorative shape; the default `OCR_PROVIDER=opencv` returns regions labelled "Text region 1…N" and never reads the letters; there is no hidden-part completion for occluded objects — LaMa rebuilds only the background plate; there is no whole-design z-order model (E30).
- Pain: the user must already know which object to click, or accept a generic split; graphic-design elements (headline, badge, button, illustration, frame) are mostly outside COCO; text is placeholder unless the user switches provider.
- Consequence: for a lost-source poster, the core job is not done. For a product photo, today's tools remain strong.

**Core loop (remove any part and the feature loses its point).**
`one action on a flat image → real staged progress → proof sheet showing layers + marked filled areas → edit live text / toggle layers → explicit Apply as one undo → export PSD/SVG that matches`. Direct manipulation, perception and feedback timing matter here: if the proof sheet lies about the result, or Apply cannot be undone, the loop fails.

**Supporting requirements.** Provider choice and consent; cost display for paid engines; per-layer provenance ("raster", "live text", "filled"); cancellation; job persistence across backend restart; keyboard and screen-reader access; batch later; extraction-history record.

**Optional extensions (not first proof).** Prompt-guided selective split ("only the headline and the bottle"); batch Unflatten; web AI bridge; hair/glass soft matte; upscaling.

**Explicit non-goals.** Real vector reconstruction of shapes (decomposition returns raster layers); recovering original fonts with certainty (matching is "as close as possible"); replacing the editor; cloud accounts.

**Personal advantage chosen and its cost.**
- Local-first default (bundled ONNX + PaddleOCR + LaMa): cost is model size and CPU latency; benefit is privacy, offline use, no account — the app's only durable moat versus Canva and hosted splitters.
- Hosted decomposition as opt-in: cost is an upload, a vendor dependency and cents per image; benefit is quality and hidden-part filling unavailable on a 6 GB GPU. The cost is paid openly in the proof sheet consent step, never silently.

---

## 3. G1 — Engine model and scorecard

### 3.1 Engine map (plain language)

```
input (original image, existing document)
  → validation (size, decode, layer count, engine availability, user consent, cost estimate)
  → staging (engine produces N RGBA layers + base plate + optional names/boxes/z-order)
  → transformation (OCR + font match replace raster text with live text layers; keep hidden pixel backup;
                    generated-region mask marks every filled pixel; composite-order check)
  → verification (dimensions, alpha decode, recomposite fidelity, z-order, no transparent hole in moved object)
  → preview (proof sheet; NOTHING in the document changes yet)
  → commit (user clicks Apply: replace/add layers, one history entry, provenance record)
  → visible result (layers on canvas, editable live text, export PSD/SVG/PNG)
  → recovery (Cancel = nothing changed; failure = staging discarded, original intact; interruption before commit = same;
              after commit = Ctrl+Z + extraction history)
```

**Source of truth.** The original uploaded image and the saved `ProjectDocument` (asset store references). Everything from a decomposition provider is derived, untrusted input until verified. Logical completion = provider returned files. Durable success = Apply written to storage; these must not be conflated.

**Ownership.** Backend pipeline owns jobs, staging and provider calls; frontend owns preview, Apply/Cancel and history. Provider output never writes directly to the live project.

**Cancellation point.** Any time before Apply; in-flight provider jobs are abandoned (and, for billed providers, must not be resubmitted blindly).

**Restart behavior.** Existing job registry has a one-hour TTL and returns 410 Gone with a re-run message (E33). Staging assets without a committed project must expire with the job; a restart before Apply must leave the project unchanged and offer Re-run.

### 3.2 Vital few (ranked by consequence × exposure × recoverability × uncertainty)

| Rank | Risk or behaviour | Why it ranks here |
| --- | --- | --- |
| 1 | Silent overwrite or loss of acknowledged work | Irreversible loss beats frequent inconvenience; `Extract all` currently replaces all object and text layers (with a confirm prompt, E31) |
| 2 | Filled/hidden pixels presented as recovered truth | A plausible wrong reconstruction can displace trusted artwork; must be marked and discardable |
| 3 | Decomposition quality (layer recall, z-order, composite match) | The whole feature fails if elements merge, lose their background hole, or do not recompose to the source |
| 4 | Live-text fidelity (exact string, style, position) | Text is the main reason to edit a flat poster; a wrong OCR silently changes copy |
| 5 | Privacy and consent for hosted engines | A silent upload breaks the local-first promise and is impossible to undo |
| 6 | Corrupt/incomplete provider output or withdraw after billing | Partial results committed, or double-billed async submits |
| 7 | Cost surprise and latency | Paid per-image calls need visible cost; users must not wait blindly |
| 8 | Licence and maintenance of engine weights | CC-BY-NC or revenue-threshold licences can block distribution later |
| 9 | CPU feasibility and 4096 px memory on the target machine | Base install must stay usable; no regression on current hardware |

### 3.3 Scorecard (commit before comparing outcomes)

No target below is a measured result. `UNKNOWN` means not yet measured. Protocol applies to both control and each candidate on the same fixtures.

| ID | User task | Metric, unit, direction, population | Control + evidence | Proposed target and rationale | Guardrail | Measurement protocol | Result / status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M-01 | Elements become separate layers | Visible non-background elements recovered as their own movable layer with clean alpha and correct z-order; recall = recovered / expected, higher is better; 12 held-out designs | Current `Extract all`: objects only from COCO 80 + text regions, max 6; no design-element model (E30) — **UNKNOWN, not benchmarked** | ≥ 75% mean recall; ≥ 9/12 fixtures at ≥ 60%; below this the category promise is not met | Zero layers with visible transparent hole inside object silhouette; no duplicate occluder pixels | Hand-author expected manifest per fixture (label, visible mask box, z-order). Two reviewers score each output layer against manifest blind; disagreements resolved by mask overlap and visible inspection. Record raw per-fixture counts | UNKNOWN — bake-off (slice 2) |
| M-02 | Text becomes live editable type | Exact-match string rate among ground-truth text lines (case-sensitive) + position error and style error; higher / lower is better; same 12 designs | Current `Grab text` with Paddle → live TextLayers; default opencv = placeholder labels (E30). **UNKNOWN** live rate | ≥ 95% exact string on regular horizontal lines (≥ 20 px cap height); position within ±4 px, colour ΔE2000 ≤ 5; display/rotated lettering reported separately and may stay a flagged raster layer | Wrong OCR never destroys pixels: hidden raster backup for every converted line (AC-04) | Fixture manifest lists every text line + editable flag + box. Compare exported document text fields to manifest; render live layer and diff against cropped source; log font top-1/top-3 match | UNKNOWN — slice 1 |
| M-03 | Recomposed result matches the original | Mean absolute error and 99th-percentile error, 0–255, per channel, lower is better; 12 designs at 1k/1.5k output | Current output recomposes from cutouts + clean plate; **UNKNOWN, not measured** | MAE ≤ 3/255 and p99 ≤ 24/255; visible composite must not lose or shift elements | Negative control: an intentionally swapped layer must fail the z-order/edge check; filled pixels outside marked masks must not exist | Rebuild composite in layer order in the app's renderer; compare to original with AA-aware tolerance; store diff heat map | UNKNOWN — slices 1–2 |
| M-04 | Moved object has no hole or ghost | Pass fraction on 4 occlusion fixtures; rubric 0–5 (5 = complete plausible fill, 1 = transparent hole or duplicated occluder); higher is better | Current: no hidden-part completion → expected fail (E30, derived) | Mean ≥ 4/5 and no fixture contains a transparent hole; if below 3/5 do not advertise "move it like the original" | Every filled pixel flagged in provenance mask; one-click "remove fill" restores transparent cutout | Fixed rubric, two independent reviewers; also count connected transparent components inside silhouette | UNKNOWN — slice 2 |
| M-05 | Wait time is acceptable | Seconds from action to proof sheet, p95 over 12 designs; lower is better; 1024 px longest side; local runs on measured machine, hosted from submit to last file | Current `Extract all` on CPU: **UNKNOWN**, measure in bake-off | Local slice 1 ≤ 60 s p95; hosted ≤ 60 s p95 including queue, excluding user-cancel | Hard timeout + visible Cancel; no fake progress | `time.perf_counter`, cold (model already loaded, first run recorded separately) and warm; raw per-fixture values shown | UNKNOWN |
| M-06 | Cost per run is small and known | USD per default run, list price at chosen config, lower is better; default = base + 4 layers at 1k | Current local = 0 (E30) | ≤ USD 0.15 per default hosted run; show estimate before submit | No billed call without configured key and visible estimate; single submit per intent (AC-06) | Record provider price table snapshot + `max_images`/`num_layers` actually sent; convert to USD; exclude taxes/credits plans | UNKNOWN — listed prices §4.2 |
| M-07 | Image stays local by default | Count of outbound image bytes and hosted calls in default desktop mode | Current: 0 for extraction (E30) | 0; hosted calls only after explicit per-image consent that names the provider | Offline engine hard-blocks hosted calls (return 409 with reason) | Run default-mode flows with a network interceptor; assert zero requests to non-loopback hosts; inspect logs | UNKNOWN — slice 1 check |
| M-08 | No acknowledged work lost | Binary: prior document byte-identical after failure, cancel, and restart before Apply | Current `Extract all` replaces layers only after a confirm; extraction history restores baselines (E31, E33) | 100% of interruption/cancel/failure cases leave prior document identical; after Apply, one Ctrl+Z restores it | Staging writes never touch the live project; commit is one store action | Scripted fixtures: kill backend mid-job, cancel at each stage, force provider 500/truncated PNG, reopen project and compare archive hashes | UNKNOWN — slices 1, 3 |
| M-09 | Existing workflows do not regress | Pass/fail of existing backend subset and Playwright regression suites for grab, extract, export | Current suites exist; latest recorded backend log 6 failed / 145 passed / 1 skipped / 14 errors on 2026-12-14 (E35, environment-related) | No new failures in suites touching extraction, export, history, storage | New feature behind an explicit action and capability flag; document schema unchanged except optional fields | Run the same commands documented in README; diff failing set before/after | UNKNOWN — each slice |

**Cheapest probe that could change the choice.** The §7.3 bake-off (slice 2), not a UI build: 12 fixtures × 3 engines, cap USD 10. It cannot prove user demand or aesthetic preferences; it only answers whether either engine clears M-01, M-03 and M-04 well enough to build on. Slice 1 is independent of this probe because it needs no new engine.

---

## 4. G2 — Evidence, matrix, failure patterns, contracts

### 4.1 Perspectives and short profiles

Selection basis: one representative per role in the new "image → layers" category; the current app is the control. Vendor marketing is labelled and never treated as a measured outcome. Full claim ledger: [evidence.csv](evidence.csv).

| Role | Product | Version / platform / checked | Observed or documented strength | Limitation relevant to this decision | Evidence |
| --- | --- | --- | --- | --- | --- |
| Control | Ai Magic Grab `Extract all` | v1.8.4, Electron + web, checked 2026-12-16 | Local, offline, editable Konva text, PSD/SVG export, history, batch | COCO-80 objects max 6; default OCR gives placeholder labels; no design-aware layers, no hidden-part fill | E30, E31, E37 |
| Incumbent | **Canva Magic Layers** | Public beta since 2026-03-11; in Gemini/ChatGPT since 2026-06-08; REST preview since 2026-11-19 | Live editable text boxes, separate objects, background preserved, layout hierarchy kept; works inside Canva AI assistants | Best on graphic designs/illustrations; PNG/JPG single-page only, ≤ 5000 px, no PDF/vector; not all countries/languages; photo-realistic varies; file export not stated; needs account and AI allowance | E01–E07, E35 |
| Power-user favourite | **Photoshop beta — Convert to Text Layers** | Photoshop 28.2 beta (Nov 2026), desktop, Creative Cloud | Text → individual type layers named by content, font/size/colour/position matched as closely as possible; clean background; original untouched in new group | Text only, not objects; beta; requires Creative Cloud; style match is approximate ("as closely as we can") | E08–E10 |
| Modern challenger | **LayerGrab** (and **LayerPSD**) | Web + plugins, checked 2026-12-16; prices as listed 2026-11/12 | Up to 16 named layers over filled background; one-object prompt mode; plugins for Photoshop/Figma/Sketch; hidden parts completed; LayerPSD returns live Photoshop type for regular-size text (vendor test 99% of 206 lines) | Hosted uploads; LayerGrab default text is pixels (live type in beta); LayerPSD display lettering stays raster; fonts/repaint "may differ"; paid credits/account | E21–E23 |
| Engine specialist | **Qwen-Image-Layered** + **Stable Layers** + hosted **Seedream 5.5** | Qwen weights 2025-12-19, Apache-2.0; Stable Layers LoRA 2026; Seedream 5.5 via WaveSpeed, checked 2026-12-16 | RGBA layer stacks, variable layer count (Qwen 2–10; Seedream base + layers with names/boxes/z-order), prompt-guided grouping (Seedream/Qwen), recursive decomposition; hosted APIs cost cents per image | Qwen: 20B diffusion, 640 px recommended, 50 steps, CUDA and ~20–40 GB weights, unnamed layers, prompt not per-layer; Stable Layers: 80 GB class, fixed 4 layers, community licence with USD 1M threshold; Seedream: hosted only, output unnamed ambiguity, billed per max_images | E15–E21, E36 |
| Inspectable implementation / adjacent | **LayerD** (ICCV 2025) and **Affinity Decompose Layer / Scene Decomposition** | LayerD Apache-2.0, code + weights, CPU supported; Affinity Sept 2026, Canva premium, server-side | LayerD: design-specific decomposition, BiRefNet matting, text/vector/image classification, PSD/SVG export, CPU-only supported, ~1 GB matting + ~200 MB LaMa; Affinity: one click, fills hidden parts, descriptive layer names | LayerD: OCR "coming soon", no amodal completion claim, CPU speed unmeasured, Torch stack; Affinity: raster pixel layers (not live text), Canva premium, cloud-only | E11–E14, E24–E26, E28 |

**Adjacent technology to watch (not in this release).** PixelART (Sep 2026) claims > 80% fewer parameters, 98% lower latency and 85% lower memory than Qwen-Image-Layered on design benchmarks (E27); BiRefNet-V2 (Nov 2026) reports state-of-the-art DIS/HRSOD with lite 34 FPS at 2.0 GB on an RTX 5090 and BiRefNet weights are MIT (E28); SAM 3.1 (Mar 2026) adds promptable concept segmentation from short noun phrases (E29). Availability of usable weights/ONNX for PixelART is unknown; assess only.

### 4.2 Matrix — same behaviour, shared rubric

Rubric: `2` meets the bar; `1` partial (limitation in source); `0` explicitly unsupported in checked scope; `?` unresolved/not found; `NA` genuinely outside task. Columns: CTL = current app control; CAN = Canva Magic Layers; PS = Photoshop Convert to Text Layers beta; LG = LayerGrab (LayerPSD noted); LD = LayerD; GEN = hosted Qwen-Image-Layered / Seedream 5.5; AFF = Affinity Decompose Layer. Full cells with evidence IDs: [matrix.csv](matrix.csv).

| ID | Scenario | CTL | CAN | PS | LG | LD | GEN | AFF |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S01 | One action splits a flat design into element layers | 1 | 2 | 1 | 2 | 2 | 2 | 2 |
| S02 | Text becomes live editable type | 1 | 2 | 2 | 1 | 1 | 0 | 0 |
| S03 | Hidden/occluded parts completed when moved | 0 | ? | 0 | 2 | 0 | 1 | 2 |
| S04 | Background rebuilt behind removed elements | 2 | 2 | 2 | 2 | 2 | 2 | 2 |
| S05 | Extract one named element only | 2 | 1 | 0 | 2 | 1 | 1 | 0 |
| S06 | Layered PSD export | 2 | ? | 2 | 2 | 2 | 1 | ? |
| S07 | Editable SVG with live text | 2 | ? | ? | 1 | 1 | 0 | 0 |
| S08 | Offline; image never leaves machine | 2 | 0 | 0 | 0 | 2 | 0 | 0 |
| S09 | No account or credit limit | 2 | 0 | 0 | 0 | 2 | 0 | 0 |
| S10 | Runs without a high-VRAM GPU | 2 | 2 | 2 | 2 | 2 | 2 | 2 |
| S11 | Batch over multiple images | 2 | ? | ? | ? | ? | ? | ? |
| S12 | Review/non-destructive before replacing work | 2 | 1 | 1 | 1 | ? | 1 | 1 |
| S13 | Meaningful layer names or roles | 1 | ? | 2 | 2 | 1 | 1 | 1 |
| S14 | Soft alpha matte for hair/glass | 1 | ? | ? | ? | ? | 1 | ? |

**Counts (verified by script against `matrix.csv`).**

| Column | Meets | Partial | Unsupported | Unknown | Applicable known / 14 | Coverage |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| CTL (control) | 9 | 4 | 1 | 0 | 14 | 100% |
| CAN | 4 | 2 | 2 | 6 | 8 | 57% |
| PS | 5 | 2 | 4 | 3 | 11 | 79% |
| LG | 7 | 3 | 2 | 2 | 12 | 86% |
| LD | 6 | 4 | 1 | 3 | 11 | 79% |
| GEN | 3 | 6 | 4 | 1 | 13 | 93% |
| AFF | 4 | 2 | 5 | 3 | 11 | 79% |
| **All cells** | **38** | **23** | **19** | **18** | **80 / 98** | **81.6%** |

Reading: the control is strongest where rivals are weakest (local, no account, SVG live text, batch) and weakest where the new category plays (whole-design decomposition, hidden parts, edge quality). No single rival or engine covers S01 + S02 + S08 + S09 together. That intersection — **local, account-free, live-text layered editing of a flat design** — is the open position this app can occupy, with hosted decomposition used only where local cannot deliver.

### 4.3 Failure patterns from rivals and models (G2.C)

Sources are documentation, papers, vendor pages and third-party hands-on reports; none was reproduced this run. A vendor self-test is not incidence.

| Cluster | Observable failure | Where traced | Status of evidence |
| --- | --- | --- | --- |
| F1 — Raster-only text | Text "is pixels, not type"; display lettering stays raster; live type is beta or limited to regular-size horizontal text; fonts and repainted pixels may differ | LayerGrab vs LayerPSD (E22, E23); Affinity hands-on: "decomposes rasters into pixel layers" (E13) | Reported by rival/hands-on |
| F2 — Missing occlusion completion or artefacts | Default splitters leave holes or duplicate occluders; models can garble with non-recommended settings; hidden pixels are AI estimates, not recovered originals | LayerGrab blog FAQ (E22); Stable Layers card: higher resolution/lower steps "will garble" (E16); imagetolayers limit quoted in E22 | Reported / documented |
| F3 — Reach and input limits | No PDF/vector, single-page, ≤ 5000 px, unavailable regions/languages, photo-realistic results vary, monthly AI allowance caps | Canva help and AI-access pages (E02, E07) | Documented vendor |
| F4 — Account/cloud dependence | Upload + account + credits; hosted services send the image to servers; Canva REST preview requires the asset already in the user's Canva account and consumes their AI credits; public integrations using preview APIs cannot pass review | E01, E02, E06, E22 | Documented vendor / rival |
| F5 — Heavy local hardware | 20B diffusion needs CUDA, 640 px default, 50 steps, slow; fp8 weights ~20.5 GB + ~9.4 GB text encoder; Stable Layers needs an 80 GB-class GPU | E15–E17, E36 | Documented; conflicting low-VRAM report (an 8 GB RTX 4060 test with fp8mixed + offload) kept visible |
| F6 — Cost per run scales with requested images | Seedream bills `max_images` (default 30 = USD 0.58 at 1k), not returned layers; 2k costs ~1.7× at small counts | E20 | Documented price table (promo prices as listed 2026-12-16) |
| F7 — Style/font approximation | Photoshop matches "as closely as we can"; LayerPSD repaints and matches approximate fonts | E08, E23 | Documented vendor |
| F8 — Illustration/photo domain split | Design models do well on flat graphics and may split photo content unintentionally; photo models do not keep solid-colour vector art clean | LayerD paper rationale (E26); Canva help (E02) | Documented / paper |

### 4.4 Avoidance contracts (critical and high risks)

Status is `PLANNED` unless stated. "Control" is the existing download/staging/overwrite behaviour to reuse, not a new invention.

| ID | Risk / severity | Source | Preconditions & fixture | Trigger | Invariant & expected output | Guard | Recovery visible to user | Test / oracle | Slice | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AC-01 | Silent overwrite of acknowledged layers — critical | Derived from E30/E31 (Extract all replaces layers) | Project with 3 edited layers; fixture F-05 | Unflatten Apply interrupted, cancelled, fails, or backend restarts before Apply | Prior document stays byte-identical to pre-run archive; Apply changes layers in one history entry; Ctrl+Z restores | Compute into staging asset refs; commit only from Apply; reuse `runWithOverwriteCheck` semantics; never call extraction save before Apply | "No changes made" on cancel/fail with Re-run; after Apply, one undo | Hash project archive before/after each case; process-kill fixture; negative control: a build that mutates before preview must fail | 1 and 3 | PLANNED |
| AC-02 | Filled/hidden pixels shown as recovered truth — high | Derived from E02 (hidden pixels not original), E13, G1 AI row | Occluded-object fixture F-10; any hosted or local decomposition | A layer contains pixels inside the original occluder's visible silhouette | Every generated pixel lies in a stored provenance mask; proof sheet can highlight it; layer is badged "Filled"; "Remove fill" restores transparent cutout; recomposited visible pixels outside masks match original within M-03 tolerance | Provider never writes live project; provenance mask stored per layer; step record lists filled layer IDs | Badge + hatch overlay + one-click revert to cutout | Assert mask covers all filled pixels; toggle fill and diff against cutout; visible pixel diff outside masks = 0 | 3 (marking primitive prepared in 1 for inpainted text plate) | PLANNED |
| AC-03 | Unconsented upload / privacy breach — high | E22, E33, E01 | Offline engine on; no provider key configured; default desktop | User runs any unflatten action | Zero outbound image bytes and zero hosted calls unless the user explicitly consents per image, with provider named and cost shown; keys stay backend-side and outside the served tree; offline mode refuses hosted call with clear reason | Capability flag `offline_engine` blocks; consent token bound to image hash; existing credential layout unchanged | Consent sheet says what leaves the device; refusal message names the setting | Network interceptor asserts no non-loopback request; run offline flow; call hosted endpoint with offline flag → 4xx; check asset route cannot read config | 1 (local only) and 3 | PLANNED |
| AC-04 | Wrong OCR silently destroys text pixels — high | E08, E22, E23, F1/F7 | Fixture F-04 low-contrast text and F-06 rotated text; PaddleOCR wrong or font missing | Raster text layer converted to live text | Original raster pixels for each converted line survive in a hidden backup layer/asset; low-confidence lines are flagged and left raster by default; exported PSD/SVG keeps backup hidden; user can revert that line | Confidence threshold; never delete the source asset; hidden backup in same group | Flag "Check text" with confidence; revert-line action | Fixture with deliberately wrong OCR string: hidden backup restores exact pixels; low-conf line not auto-converted | 1 | PLANNED |
| AC-05 | Corrupt or incomplete provider output committed — high | Derived from E15–E20, E22 | Fixtures: truncated PNG, wrong dimensions, all-black layer, missing base, extra layer | Hosted engine returns malformed set | Reject before preview: dimensions equal project, RGBA decodes, layer count 2–cap, base present, recomposite passes M-03 tolerance; on rejection staging discarded and original intact | Validator service; bounded download size; timeouts | "The split result was incomplete — nothing was changed. Try again." | Unit fixtures per defect; negative control with valid set must pass; check no project write on failure | 3 | PLANNED |
| AC-06 | Cost surprise or double billing — high | E20 (billed on max_images), WaveSpeed submit warning | Paid provider configured; fixture F-01; network timeout after submit | Submit response lost or retried | Estimate shown before submit; `max_images`/layer count defaults small; submit attempted once per intent, retries only on polling; user can see job ID/history before another run | Idempotency key in job record; no auto-retry of submit; cost estimator uses price snapshot | Stage shows "Submitted (1 run)"; lost-response case offers "Check status", not blind resubmit | Simulate timeout after submit; assert one billed submit; assert UI shows estimate | 3 | PLANNED |
| AC-07 | Licence or distribution violation — high | E16 (Stability community licence), E28 (RMBG 3.0 CC-BY-NC), E15/E24 (Apache-2.0) | Any engine or weight added to base install | Adding model/provider | Only licences allowing redistribution in an MIT app are shipped by default: Qwen-Image-Layered Apache-2.0, LayerD Apache-2.0; no CC-BY-NC weights; Stable Layers not shipped without legal decision; provider terms allow output use | `docs` licence register entry required per engine; review before merge | Not user-visible; release note lists engine and licence | Licence file present; CI/doc check fails if an engine lacks a register row | 2 and 4 | PLANNED |
| AC-08 | Memory blow-up on 4096 px inputs — high | E30 (4096 cap), E33 (asset store/byte budget) | 4096 px fixture F-17 | Hosted/local engine runs at 1k/2k and returns layers | Output resampled once to original size; all layers stored as `asset://` refs; history adds one entry; memory stays within existing byte budget; large outputs rejected above configured pixel cap | Reuse content-addressed asset store and history byte cap; bounded decode | Clear error if over cap | Measure peak RSS and IndexedDB bytes on 4096 px fixture before/after; must not exceed existing project budget by more than staged outputs | 3 | PLANNED |

Lower risks (P2/P3: naming quality, batch quota, language coverage) are backlog items with reasons in §7.1, not release-blocking contracts.

---

## 5. G3 — Invent alternatives and choose what earns a place

### 5.1 Routes on the same input (flat poster with overlapping product, badge and headline)

**Route A — Control: keep improving interactive extraction.** User clicks "Extract all" → up to 6 COCO objects + text regions. Strong for product photos and users who know what to grab; cannot make a lost-source poster wholly editable. Rejected as the next capability, kept as the base.

**Route B — Recommended: "Unflatten" with local text first, opt-in whole-design split.**
- Text-first (slice 1): one action reads real text, builds live layers, rebuilds the plate, shows a proof sheet, applies on confirm. Intended feeling: *confidence* — "nothing changes until I say so, and I can see exactly what was invented."
- Whole-design (slice 3, if trial passes): engine returns base + element layers; text layers are replaced by live text built by our own OCR with hidden pixel backup; filled regions marked; z-order recomposed and checked; Apply = one undo. Local-first preserved because the hosted engine is per-image opt-in and the local text path always works.

**Route C — Local-only full decomposition with LayerD.**
Design-specific open implementation, Apache-2.0, CPU-supported, with a matting model and LaMa. No upload ever. Risks: extra Torch runtime, unknown CPU speed on this machine, no live text, no amodal-completion claim. Keep as the preferred offline engine *if* the trial shows acceptable speed and recall; it is not a promise yet.

**Route D — Hosted-only "best quality" mode (rejected as the product).**
Call Seedream/Canva-class service for everything, drop the local engine. Fastest to parity, but destroys the privacy/no-account position that is the app's only structural advantage (E01, E02, E22) and depends on a preview or per-image-priced third party. Rejected.

**Challenge to the premise.** "Do nothing new" stays on the table if the bake-off fails: the app already turns photos into editable cutouts and live text locally. The stop condition in §7.2 keeps that outcome honest.

### 5.2 Storyboard — the decisive moment (Route B)

| Step | Before | Action | Engine transition | Feedback | Interruption / recovery |
| --- | --- | --- | --- | --- | --- |
| Entry | Flat poster open; existing layers maybe present | Click **Unflatten…** (one action; disabled on blank canvas with reason) | Backend checks OCR/Paddle availability, engine mode, existing layers | Sheet: engine choice (Local text now; Cloud split when configured), cost estimate, "Your image stays on this device" | No backend → action explains local mode (web) or missing engine |
| Consent (hosted only) | Same sheet | Check "Send this image to {Provider} for this run" | Request bound to image hash | Plain words: provider name, files sent, estimated USD | Unchecked → only local text path available |
| Progress | Sheet live | Confirm | Real stages only: Reading layout → Separating elements → Rebuilding text → Rebuilding background; stage from backend job | `role="status"` live region; elapsed time; Cancel always enabled; no fake percentage | Cancel → staging discarded, toast "No changes made"; timeout → same |
| Proof sheet | Staging complete | Inspect | Layers list with badges: **Live text** (with confidence), **Raster**, **Filled** (hatch overlay toggle "Show filled areas"); side-by-side original vs recomposite | Keyboard: Tab through layers, Space toggles visibility, Enter Apply, Esc Cancel; focus stays trapped; non-motion cues | Validation fails → "Result incomplete — nothing was changed. Try again." with Re-run |
| Refine in preview | Proof sheet | Edit one headline text in place; toggle "Remove fill" on one object | Text edit applies to staged text layer only; fill removal restores transparent cutout | Recomposite and diff badge update; changed layer marked | Reload → staging lost, project unchanged |
| Commit | Proof sheet | **Apply** | Staged layers written; one history entry; provenance step recorded | Toast "12 layers added · Ctrl+Z to undo"; layers selected | Backend dies before write → nothing changed; after write → Ctrl+Z and extraction history restore |
| Export | Canvas | Export PSD/SVG | Existing export pipeline | File opens with same order; SVG keeps live text | Export failure keeps work; retry offered |
| Restored | After undo | Ctrl+Z | Prior document exactly as before | Toast "Undone" | — |

### 5.3 Technology decisions (ADRs)

| ADR | Context | Options including reuse | Choice / status | Evidence | Costs | Fallback / migration | Revisit trigger |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ADR-01 Text engine for Unflatten | Current default OCR is OpenCV regions with placeholder labels; PaddleOCR adapter exists and is installed in the venv | (a) Reuse `Grab text` default; (b) run PaddleOCR for this action when importable, else explain unavailability; (c) hosted OCR | **(b) ADOPT** — real text locally; no placeholder layers for this action | E24, E30, E32 | Paddle runtime already present; first-run model init latency measured in slice 1 | If Paddle import fails, action is disabled with reason; region labels never masquerade as unflattened text | PaddleOCR major version or licence change |
| ADR-02 Whole-design decomposition engine | Hosted APIs exist at cents per image; local 20B models exceed this machine; LayerD is local/Apache | (a) Hosted Seedream 5.5 via WaveSpeed; (b) hosted Qwen-Image-Layered via fal; (c) local LayerD; (d) local Qwen/Stable Layers; (e) Canva REST preview | **(a)+(b)+(c) TRIAL** behind one provider interface; (d) **HOLD** (hardware); (e) **HOLD** (preview API, account-bound, credits; E06) | E15–E25, E32 | Hosted ~USD 0.05–0.20/run; LayerD adds Torch runtime and ~1.2 GB model download | If trial fails: ship slice 1 only; keep Extract all. If provider dies: switch implementation behind same interface | New lighter open model passing trial (e.g. PixelART weights), provider price/terms change, or GPU baseline change |
| ADR-03 Live text from decomposition output | No generative engine returns live type; our app already renders live Konva text and exports live SVG/PSD | (a) Show engine text as raster; (b) map OCR lines onto text raster layers, convert to live text with hidden pixel backup + confidence flags | **(b) ADOPT** for slice 1 and 3 | E08, E22, E23, E30, E37 | OCR errors and font mismatch; mitigated by backup and preview | Keep raster layer when confidence low; user edits | OCR confidence consistently high enough to relax flags |
| ADR-04 Privacy boundary | Local-first is the moat; hosted calls leave the device | (a) Always local; (b) always hosted; (c) local default, hosted per-image opt-in with consent and cost | **(c) ADOPT**; offline mode hard-blocks hosted calls | E02, E22, E33 | Consent step adds friction; honest copy required | Local-only via preference; no stored consent reuse across images | User feedback or legal requirement |
| ADR-05 First proof scope | Many slices compete; text-first reuses shipped parts and answers Photoshop beta | (a) Full Unflatten first; (b) text-first local Unflatten; (c) wait for engine trial | **(b) ADOPT**; full Unflatten gated on bake-off | E08, E09, E30, E37 | Does not deliver object decomposition until slice 3 | Feature flag/action removal; no schema break | Bake-off completes |
| ADR-06 Editor surface | Inspector owns layer properties; floating surfaces only for what inspector cannot show | (a) New wizard dialog; (b) one proof sheet + reuse inspector/layer panel/history | **(b) ADOPT** | Prior content-panel decisions; E31 | One new dialog; no duplicated property controls | Remove dialog; action stays as plain buttons | Proof sheet proves insufficient |

---

## 6. What was rejected, and why

- **Copying Canva's surface or become a general design suite.** No 12-type editor, no three-tier drawer, no element marketplace. The proof is layer editability for one image, not breadth.
- **Local generative decomposition as a base-install requirement.** Qwen bf16 is ~40 GB and recommends 640 px/50 steps/CUDA; Stable Layers wants an 80 GB-class card; this machine has 6 GB (E15–E17, E32). Shipping a 20 GB+ download for a feature that may fail on most laptops contradicts the current 4 GB disk/CPU-default install.
- **Canva Magic Layers as a backend provider.** Preview API, asset must already be in the user's Canva account, consumes the user's credit allowance, public integrations cannot pass review with preview APIs (E06). It is a rival, not infrastructure.
- **Increasing COCO `max_objects` as a substitute.** More detections do not create design-aware layers, hidden-part completion or live text; it only deepens the false impression that `Extract all` already unflattens designs (E30).
- **Hosted decomposition without consent or cost display.** Would break the local-first promise for a few cents of convenience (ADR-04, AC-03, AC-06).

---

## 7. G4 — Make the next decision executable

### 7.1 Prioritized backlog

Effort ranges are rough engineer-days for one developer familiar with the repo; dependencies in brackets.

**P0 — smallest usable correct path (ship now)**
| # | Item | Effort | Depends | Acceptance |
| --- | --- | --- | --- | --- |
| P0-1 | **Local text-first Unflatten** endpoint + service: staged text layers from real OCR, clean plate via LaMa, confidence per line, nothing written to project | 2–4 d | ADR-01/03/05 | On F-01/F-02 produces live text layers whose strings match manifest; recomposite passes M-03; no provider calls (M-07); validation rejects unreadable OCR |
| P0-2 | **Proof sheet** for text-first result with per-line confidence, hidden raster backup, "Show filled areas" marking on the rebuilt plate, Apply/Cancel/re-run, one undo | 2–3 d | P0-1 | AC-01, AC-02 (plate mask), AC-04 pass; keyboard + screen reader walkthrough; Enter/Esc work |
| P0-3 | **Fixture set + manifest** F-01…F-05 disposable copies under `evidence/` conventions | 0.5–1 d | — | Each fixture has ground-truth text lines, boxes, editable flag; F-03 negative control has zero text and must not invent lines |
| P0-4 | **Engine bake-off harness** (slice 2, research) | 1–2 d | API key, budget approval | Runs each engine on F-06…F-17; records M-01, M-03, M-04, M-05, M-06 raw values; spend ≤ USD 10 |

**P1 — supported improvements (gated on slice 2 passing)**
| # | Item | Effort | Depends | Acceptance |
| --- | --- | --- | --- | --- |
| P1-1 | Decomposition provider interface + hosted adapter (winner of bake-off; Seedream 5.5 or Qwen-Image-Layered) with consent, estimate, single submit, idempotent job record | 3–5 d | P0-4, ADR-02/04 | AC-03, AC-05, AC-06 pass; offline mode refuses; zero writes before Apply |
| P1-2 | Whole-design Unflatten commit: base + RGBA layers → asset store; z-order; provenance masks; badges; recomposite verification; one history entry | 3–5 d | P1-1 | AC-01, AC-02, AC-08 pass; M-01, M-03 met on trial fixtures not used for tuning |
| P1-3 | Text replacement pass on decomposition output (OCR lines → live layers, hidden backup, dedupe against raster text layers) | 2–3 d | P1-2, P0-1 | M-02 target on fixtures; AC-04; converting zero lines still yields a valid raster result |
| P1-4 | Step-history entry for Unflatten (engine, params, cost, provider, provenance) | 1 d | P1-2 | Timeline shows step and restores previous state |
| P1-5 | Local LayerD adapter (only if trial inside ADR-02 thresholds) packaged as optional engine extra, ONNX/Torch decision recorded | 4–7 d | P0-4 | Same interface, same contracts; offline whole-design run on this machine within M-05 local target |

**P2 — optional refinements**
| # | Item | Effort | Depends | Acceptance |
| --- | --- | --- | --- | --- |
| P2-1 | Prompt-guided selective split ("only the headline and the bottle") via winning engine that supports it | 2–3 d | P1-1 | Prompt→subset result; empty result is explained, not charged twice |
| P2-2 | Batch Unflatten with per-file status and cost cap | 3–5 d | P1-2 | 20-file batch keeps per-file errors; total estimate shown before start |
| P2-3 | Soft matte (BiRefNet-V2 lightweight / SAM 3.1) for hair and glass | 5–10 d | — | Edge fixture improves without regressing current cutouts |
| P2-4 | Web bridge hosting (prior U3) reusing the same provider interface for editor-first web edition | 3–5 d | P1-1 | Manifest/auth/CORS unchanged; no keys in browser |

**Won't (this cycle) — with reasons**
- Local Qwen-Image-Layered or Stable Layers in base install — hardware/licence mismatch (ADR-02).
- Automatic upload or account system — breaks the local-first position (AC-03).
- Canva Magic Layers as a backend — preview API restrictions, account dependency (E06).
- Vector reconstruction of raster shapes, real-time collaboration, mobile apps — outside the job.
- Rebuilding the editor shell or inspector — no user value for this decision.

### 7.2 Pre-mortem — assume failure in six months

| Rank | Plausible failure | Linked control | Stop / change condition |
| --- | --- | --- | --- |
| 1 | Decomposition output on real user posters merges layers or has holes; rivals look better in side-by-sides | M-01, M-03, M-04, AC-05; slice 2 trial | If best engine scores < 60% layer recall or fails M-03/M-04 on > 25% of fixtures, do not ship whole-design Unflatten; ship text-first only |
| 2 | Users distrust converted text after a wrong OCR/font changes their poster | M-02, AC-04, proof sheet | If wrong-string rate on regular text > 2%, lower auto-convert threshold; display "Check text" flags more aggressively |
| 3 | Hosted provider changes price, model name, output shape or terms, or gets blocked in a region | ADR-02, AC-06, isolated adapter | If list price rises above USD 0.25 per default run or API breaks, pause hosted mode; switch engine or rely on local LayerD |
| 4 | Privacy objection to any upload on a local-first app | ADR-04, AC-03 | If any outbound call can happen without consent, treat as critical defect and revert hosted mode |
| 5 | Costs silently accumulate from retried submits or default 30-image runs | AC-06 | Any double-submit in tests blocks release; default `max_images` ≤ 7 at 1k |
| 6 | Scope creep turns the proof sheet into a second editor | ADR-06, frozen slices | Any control in the proof sheet that edits a live document property moves to inspector and is removed from the sheet |
| 7 | New lightweight open model (PixelART-class or newer) changes the local feasibility answer | ADR-02 revisit trigger | Re-run the bake-off only when usable weights + licence + CPU/6 GB path exist |

### 7.3 Vertical slices

**Slice 1 — Local text-first Unflatten (P0, READY)**
- Outcome: one action turns text in a flat image into live editable text layers with a rebuilt plate, proof sheet, hidden backup and atomic Apply.
- Fixtures: F-01 poster, 3 horizontal lines (one display, two body); F-02 social graphic with one 15° rotated line; F-03 photo with no text (negative control); F-04 low-contrast text; F-05 document with 2 existing layers (overwrite/interruption guard). All disposable copies with ground-truth manifests.
- Interfaces: `POST /api/projects/{id}/unflatten` (multipart: mode=text, staged result descriptor), no write to project; `POST /api/projects/{id}/unflatten/apply` (staged id + edits) or equivalent staging token; job status via existing job polling; frontend proof sheet dialog; reuse existing font match and text layer types. Exact route names follow existing `/api/projects/...` style (E30).
- Acceptance: AC-01, AC-02 (plate marking), AC-04, AC-07; M-02 ≥ 95% exact string on F-01/F-02 editable lines; M-03 pass on F-01/F-02; M-05 local ≤ 60 s p95 on 1024 px fixtures; M-07 zero non-loopback calls; M-09 no new test failures.
- Verification mix: unit (stage/validate/commit, confidence gating), integration (endpoint with backend), task (real PaddleOCR + LaMa on fixtures), interruption (kill before Apply, cancel, restart), regression (existing extraction/export).
- Rollback: hide action behind a preference/capability flag or remove endpoint/dialog; new text layers are standard `TextLayer` records; existing documents unchanged.

**Slice 2 — Decomposition engine bake-off (P0 research, RESEARCH_ONLY until credentials + budget)**
- Question: does any engine clear the gates on held-out design fixtures at acceptable cost and latency?
- Fixtures F-06…F-17 (12): 4 flat posters with text + overlapping objects, 2 social graphics, 2 slides/charts, 2 AI illustrations, 1 photo-realistic scene (expected weak, still measured), 1 4096 px memory fixture. Disposable copies; expected manifests hand-authored before running engines.
- Engines: Seedream V5.5 Layer Decomposition via WaveSpeed (`resolution=1k`, `max_images` 5–7, prompt off then on), Qwen-Image-Layered via fal (`num_layers` 4–6), local LayerD (CPU, `matting_process_size` 1024).
- Cap: 20 runs per hosted provider, `max_images` ≤ 7 at 1k, total ≤ USD 10. Seeds/noise fixed where supported. No fixture used for later tuning is reused for acceptance.
- Pass rule: hosted engine clears M-01 ≥ 75% mean and ≥ 9/12 fixtures ≥ 60%, M-03 pass on ≥ 10/12, M-04 mean ≥ 3.5/5 with zero holes, M-05 p95 ≤ 60 s, M-06 ≤ USD 0.15 default run. Local LayerD clears if M-01 ≥ 60%, M-03 on ≥ 9/12, M-05 p95 ≤ 180 s on this machine.
- Stop rule: if neither clears, stop at slice 1 and record the result; do not build UI on a failing engine. What it cannot prove: user demand, subjective beauty, provider's privacy practices beyond stated terms.
- Rollback: only benchmark scripts and reports; no product code.

**Slice 3 — Whole-design Unflatten, hosted winner (P1, BLOCKED on slice 2)**
- Outcome: flat design → base + RGBA layers + live text lines (from our OCR) with provenance masks and proof sheet; explicit Apply.
- Acceptance: AC-01, AC-02, AC-03, AC-05, AC-06, AC-08; M-01/M-03/M-04 on fresh fixtures not used in tuning; M-02 on converted lines; M-08 interruption; M-09 regression.
- Rollback: feature flag disables hosted engine and whole-design mode; slice 1 path remains; no schema migration needed beyond optional provenance fields (default-safe).

**Slice 4 — Local engine and reach (P1/P2, conditional)**
- Optional LayerD adapter if trial passes; step-history entry; then batch; then web bridge. Each independent flag, same contracts.

### 7.4 Ready-to-paste prompts

**Prompt — Slice 1 (build now):**

```
Build "Unflatten — text first" on Ai Magic Grab v1.8.4 (HEAD 8e89c7d). This is slice 1 of ADR-05/ADR-01/ADR-03/ADR-06 in docs/app-excellence-2026-12-16/decision-brief.md. Scope: LOCAL text-only unflatten with proof sheet. No hosted calls, no object decomposition, no engine picker, no schema-breaking changes.

First demonstrate the gap on disposable fixtures F-01 (poster, 3 horizontal text lines) and F-04 (low-contrast text):
1) with shipped defaults (OCR_PROVIDER=opencv) the existing extraction produces "Text region N" placeholders, not the real strings;
2) no single staged action exists that previews text layers + rebuilt plate without writing to the project;
3) a converted line has no hidden raster backup if OCR is wrong.
Record these failures before implementing.

Implement:
- Backend service + endpoints: stage text-only unflatten into job-scoped staging assets (real OCR via existing PaddleOCR adapter when importable; never placeholder text), build live TextLayer plan with sampled colour/size/rotation/font match, rebuild plate with existing LaMa path, compute per-line confidence and the inpaint mask. Nothing writes to the live ProjectDocument. If PaddleOCR is unavailable, return a clear 4xx reason.
- Apply endpoint that commits staged layers only after the user confirms: one history entry, hidden raster backup asset/layer for every converted line, provenance record (step tool/params, generated plate mask), prior layers replaced only per existing overwrite-check semantics.
- Frontend: one "Unflatten…" entry point in the existing action surface (inspector owns layer properties), proof sheet dialog with original vs recomposite preview, per-line confidence + "Check text" flag, toggle to highlight filled/plate pixels, inline text edit on staged lines (staged only), Enter=Apply, Esc=Cancel, focus trap, role=status progress from real job stages, Cancel that leaves the document untouched, Re-run after failure.
- Fixtures F-01..F-05 with ground-truth manifests; F-03 must produce zero invented lines; F-05 must prove cancellation/restart leaves the existing document byte-identical.

Verify with the repo's documented commands: frontend `npm run typecheck`, `npm run lint`, `npm run build`; backend `.venv/Scripts/python.exe -m pytest` on new tests plus existing extraction/export/storage tests; Playwright script for the proof-sheet flow. Report actual results against AC-01, AC-02 (plate mask), AC-04, AC-07 and M-02, M-03, M-05, M-07, M-08, M-09. Stop before touching extract_all, hosted providers, or whole-design decomposition. Rollback: flag off/remove the action; staged layers are standard TextLayers.
```

**Prompt — Slice 2 (research task; needs provider key + USD 10 approval):**

```
Research task, not a product change. Run the decomposition engine bake-off defined in docs/app-excellence-2026-12-16/decision-brief.md §7.3 slice 2. Build disposable fixtures F-06..F-17 with ground-truth layer manifests (labels, visible boxes, z-order, text lines, editable flag, occlusion cases) kept under evidence-style names; do not use real user images.

Engines: Seedream V5.5 Layer Decomposition via WaveSpeed (1k, max_images 5 then 7, prompt off then on), Qwen-Image-Layered via fal (num_layers 4 and 6), local LayerD CPU (matting_process_size 1024). Cap: 20 hosted runs per provider, total spend <= USD 10, max_images <= 7 at 1k. Never auto-retry a submit; poll only.

Score every run for M-01 layer recall, M-03 recomposite MAE/p99, M-04 occlusion rubric (observable errors: transparent hole inside silhouette, duplicated occluder), M-05 latency, M-06 list cost, plus failure cases (merged layers, stray layers, text as raster). Save raw per-fixture values, outputs, and provider responses. Apply the pass/stop rule in §7.3. Return a short dated report with the winner, or the stop decision if neither clears. Make zero changes to product code.
```

**Prompt — Slice 3 (build only after slice 2 passes):**

```
Build "Unflatten — whole design" on Ai Magic Grab using the slice 2 winner, behind one decomposition provider interface (ADR-02, ADR-04). Respect the local-first boundary: offline mode and unconsented runs make zero hosted calls and zero outbound image bytes.

First demonstrate AC-05 failures with malformed provider fixtures (truncated PNG, wrong dimensions, all-black layer, missing base) and AC-01 failure by killing the backend after submit and before Apply.

Implement: provider adapter with single-submit idempotent job record, visible cost estimate and per-image consent naming the provider; staging of base + RGBA layers into the existing content-addressed asset store; validation (size, alpha decode, layer count, base present, recomposite within M-03 tolerance, z-order check); provenance mask for every filled pixel; text pass that converts OCR lines to live text layers with hidden raster backup and confidence flags; proof sheet from slice 1 extended with badges Live text / Raster / Filled, "Show filled areas" hatch toggle, per-layer visibility and "Remove fill"; Apply commits one history entry and writes an ExtractionStepRecord with engine, params, cost and provenance. Large outputs respect the history byte cap and pixel cap.

Verify against AC-01, AC-02, AC-03, AC-05, AC-06, AC-08 and M-01, M-02, M-03, M-04, M-05, M-06, M-08, M-09 on fixtures not used for tuning. Report measurements, not claims. Stop if any contract fails; disable the engine with its flag and keep slice 1 working. Rollback: flag off; optional provenance fields are default-safe.
```

**Prompt — Slice 4 (conditional):**

```
If and only if the slice 2 report shows LayerD inside the ADR-02 local thresholds, add LayerD as an optional local whole-design engine behind the same provider interface, shipped as an optional extra (not base install). Reuse the slice 3 validation, provenance, proof-sheet, Apply and history paths unchanged. Verify on this machine (RTX 3050 6 GB, CPU fallback): M-05 local p95 <= 180 s, AC-07 licence register row (Apache-2.0), AC-01/AC-02/AC-05, and that no base-install dependency grows when the extra is absent. If LayerD misses thresholds, close ADR-02 as hosted-only and skip this slice. After that, only add batch or the web bridge as separate flags, each with an estimate/cost cap and the same contracts.
```

### 7.5 Final check and readiness

- **IDs resolve:** 36 evidence rows in evidence.csv (IDs E01–E33 and E35–E37), S01–S14, Rows CTL/CAN/PS/LG/LD/GEN/AFF, M-01–M-09, AC-01–AC-08, ADR-01–ADR-06, P0-1…P2-4, F-01…F-17. Matrix counts were recomputed by script from `matrix.csv` and match §4.2.
- **Observed vs proposed are separate:** every measured fact carries an E-ID with kind (observed/documented/reported/paper); every target (M-IDs) is labelled proposed; `tests_run` for product code is empty.
- **What remains unverified:** rival behaviour on matched fixtures; every hosted engine's real output quality, latency and total cost; LayerD CPU speed and quality on this machine; PaddleOCR accuracy on the chosen fixtures; user demand for whole-design Unflatten; provider retention/privacy terms beyond public pages; whether a lighter open model (PixelART-class) is usable; and the web edition's ability to reach any hosted engine without the prior U3 bridge work.
- **Status:** `READY_FOR_SLICE` for slice 1. Slice 2 is `RESEARCH_ONLY` (blocked by provider credentials and a USD 10 budget approval). Slices 3–4 are gated on slice 2.
