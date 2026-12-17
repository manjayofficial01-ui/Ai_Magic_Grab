# Ai Magic Grab — next major capability (FULL)

**Run date:** 2026-12-17
**Skill:** app-building-excellence-research-manjay
**Mode:** FULL (new major capability in a mature app)
**Target:** `D:\000000 Lab\Ai_Magic_Grab`, revision `d259402` (v1.10.1), Windows desktop + static web
**Environment measured:** Windows, Git Bash, backend `.venv` Python 3.12, NVIDIA RTX 3050 Laptop
(6 GB), `onnxruntime` 1.32.0 present, `paddleocr` present, `torch` MISSING
**Research budget:** one session; repository inspection + public web sources + in-process
measurement. **No spend, no hosted calls, no model downloads, no product code changed.**
**Companion:** `evidence.csv` · `handoff.json` · `matrix.csv`

> This run was requested as the fourth item in a sequence. Items 1–3 are complete:
> baseline (`research/baseline/`), REFRESH of the Unflatten dossier
> (`docs/app-excellence-2026-12-17-refresh/`), and bake-off preparation
> (`research/bakeoff/`). **Read the REFRESH brief first** — it found a critical defect (AC-01)
> in shipped Unflatten. This dossier assumes that is fixed and does not re-litigate it.

---

## 0. Handoff — read this first

**Recommendation.** Build **Grounded Relight**: when a grabbed object is moved onto a new
background, the app generates a plausible contact shadow and ambient match from the *destination*
surface, instead of shipping the object's original shadow pixels with it.

This is not a new model. It is a **small, local, deterministic compositor** built from three
capabilities the app already has and currently wastes or half-uses:

1. **Cast-shadow detection already exists** (`detect_soft_shadow`, `shadow_detection=true`) — but it
   only *preserves* the shadow the object had in the source image. Move the object to a new
   background and the shadow is wrong: wrong direction, wrong colour, wrong surface.
2. **Depth + surface normals are already computed** (`estimate_depth_and_normals`) — and are
   **display-only**. `InspectorPanel` renders a preview and nothing consumes it. Dead capability.
3. **Surface topology classification already exists** (`estimate_topology`: flat / cylinder /
   ball / fabric, E04) — used only to bend text.

The job users actually have: *"I grabbed the product, put it on a new background, and it looks
pasted on."* Today they fix it by hand in Photoshop, or accept it.

**Why this and not something bigger.** The category's headline capability — whole-design
decomposition — is **already shipped** in this app (see REFRESH §4) and is unmeasured. Adding a
second unmeasured generative feature would repeat that mistake. Grounded Relight is
**deterministic, local, offline, testable with pixel oracles**, and needs no vendor, no key, no
budget and no new licence. It also strengthens the app's actual moat: local-first, no account.

**Strongest counterargument.** "This is a small feature, not a major capability — and shadow
generation is a commodity in photo editors." Answer: it is deliberately scoped as the *smallest
real experience worth building* (the skill's own standard), and the differentiation is not the
shadow blur — it is that the app already knows the object's silhouette, its source shadow, the
destination's tonal depth and the surface topology. Photoshop's shadow tools do not start from an
extracted layer with a known mask. But the counterargument is fair on *scope*: this is a P1
capability, not a category-defining one. If the goal is a headline feature, run the bake-off
instead (REFRESH §4).

**Evidence limits.** No rival product was operated this run. No user was observed. Competitor
claims below are vendor documentation or third-party reports, labelled as such. The technical
feasibility claims rest on **repository inspection of this app's own code**, which is strong
evidence for feasibility but says nothing about whether users want it. Depth/normals are a
**tonal estimate**, not measured geometry — every relit result must be labelled an estimate.

**Next action.** Run the slice-1 prompt in §7.4. It is local, needs no credentials, and its
acceptance is checkable with pixel diffs on disposable fixtures.

| Gate | Result | Basis |
| --- | --- | --- |
| G0 job & scope | PASS | §2 |
| G1 engine model & scorecard | PASS | §3 |
| G2 evidence, matrix, contracts | PASS, provisional on rival behaviour | §4 |
| G3 alternatives & technology | PASS | §5 |
| G4 executable handoff | PASS | §7 |
| **Readiness** | **READY_FOR_SLICE (slice 1)** | Local, deterministic, no external dependency |

---

## 1. Run record and scope

**Decision this dossier supports.** Which capability earns the next release, given that Unflatten
is shipped, and how to prove it before committing.

**Why FULL.** The user asked for a fresh capability decision for a mature app with a large existing
surface. That needs the full evidence and contract treatment even though the recommended build is
small.

**Reused prior work.** `docs/app-excellence-2026-12-16/` (Unflatten, FULL) and
`docs/app-excellence-2026-12-17-refresh/` (REFRESH, this run). What changed since 2026-12-16:
v1.10.1 shipped the OCR engine swap **and** Unflatten slices 1 and 3. This dossier therefore does
not re-score decomposition.

**Assumptions (reversible, stated to continue).**
- The user wants a decision for the existing app, not a new product.
- The 6 GB laptop GPU is representative of the lower end of target hardware.
- Local-first, offline, no-account remains the product's identity and its moat.
- AC-01 (REFRESH §2.1) will be fixed; this dossier does not depend on Unflatten.

**Explicit non-goals.** Pricing, accounts, subscriptions, marketing, mobile, collaboration,
replacing the editor, generative re-illumination of the object's own pixels (see §6).

**Out of scope this run.** No product code, no configuration change, no paid provider calls, no
model downloads, no user data touched.

---

## 2. G0 — Specify the job and why it matters

**Job statement.**
For a designer or small-business owner who has grabbed an object out of a flat image and placed it
on a new background, turn a pasted-on composite into one that sits in the scene — with a contact
shadow whose direction, softness and colour match the destination and whose darkness matches the
destination's brightness — even when the object came from a different lighting setup, without
sending the image anywhere, without a paid model, and without altering the object's own pixels.

**Acceptance scene.** Grab a product from a white studio shot. Drop it on a warm wooden table
photo. Today: the object carries its original grey shadow, floats, and reads as pasted. With
Grounded Relight: the app detects the destination surface under the object, drops a soft contact
shadow tight to the object's base in the direction implied by the destination, tints the shadow
toward the destination's ambient rather than pure black, and shows a before/after. The user drags
the light-direction handle and the shadow follows in real time. They toggle it off and the
composite returns to exactly the previous state. Export to PSD keeps the shadow as its own layer,
so it can be edited or deleted later. They know it worked because the object no longer floats, and
because they can turn the effect off and see the difference.

**Current route and pain.**
- Today's route: grab object → drag onto new background → accept the carried shadow, or erase it
  and hand-paint a new one in another tool.
- Limits **observed in code**: `detect_soft_shadow` (pipeline.py:533) preserves a source shadow as
  `extra_alpha` on the cutout. Nothing recomputes it for a new destination. `estimate_depth_and_normals`
  (depth.py:21) writes `depth_estimate.png` / `normals_estimate.png` that **only** `InspectorPanel`
  displays — no service consumes them. `estimate_topology` (surface.py:82) classifies flat /
  cylinder / ball / fabric, used only by surface text.
- Consequence: every relocation produces a visibly wrong composite. The user has already done the
  hard part (extraction) and is left with the last mile.

**Core loop (remove any part and the feature loses its point).**
`object on a new background → destination analysis → generated contact shadow → live light-direction
control → toggle/compare → export keeps shadow as a separate layer`. If the shadow is not visibly
better than none, or cannot be turned off, the feature has no point.

**Supporting requirements.** Works offline; never modifies source cutout pixels; shadow is a
separate, deletable layer in document and PSD; estimate labelling; keyboard-accessible controls;
respects `OFFLINE_ENGINE`; no regression to existing extraction or export.

**Optional extensions (not first proof).** Ambient colour bleed onto the object edge; perspective
shadow for tilted surfaces; batch relight; shadow from multiple lights.

**Explicit non-goals.** Relighting the object's own pixels (that is generative relighting — a
different, non-deterministic, non-local capability); recovering true light direction from a single
image with certainty; replacing Photoshop's 3D lighting.

**Personal advantage chosen and its cost.**
- **Advantage:** the app already holds the object mask, the source shadow, the destination image
  and a tonal depth estimate. A generic shadow tool starts from none of these.
- **Cost:** the depth estimate is tonal, not measured. Shadows derived from it are plausible, not
  correct. Every output must say so, and the user must be able to turn it off. This cost is paid
  openly in the UI, never silently.

---

## 3. G1 — Engine model and scorecard

### 3.1 Engine map

```
input (object layer with mask + optional source shadow, destination background, light direction)
  → validation (layer exists, has alpha, background present, sizes sane, offline flag)
  → destination analysis (luminance under and around the object's footprint; ambient tint;
                          tonal depth estimate for contact vs cast separation)
  → shadow synthesis (contact shadow: tight, dark, low blur at the object's base;
                      cast shadow: offset along light direction, blur grows with distance,
                      opacity falls with distance; colour = ambient-tinted, never pure black)
  → compositing preview (shadow rendered BELOW the object, ABOVE the background; object pixels
                         untouched)
  → commit (user accepts: shadow becomes its own layer in layer_order; one history entry)
  → visible result (object sits in the scene; shadow is selectable, movable, deletable)
  → recovery (toggle off = shadow layer hidden, nothing else changes; cancel = no layer created)
```

**Source of truth.** The object's cutout pixels and mask are never modified. The shadow is derived
state, always reproducible from (object mask, destination, light direction, strength).

**Ownership.** Backend computes destination analysis and shadow parameters; frontend renders and
owns the interactive light handle. No provider call anywhere.

**Cancellation point.** Before commit. After commit, undo removes the shadow layer in one step.

**Restart behaviour.** A committed shadow is a normal layer in `ProjectDocument`; it survives
reload like any other layer. An uncommitted preview is discarded.

### 3.2 Vital few (ranked by consequence × exposure × recoverability × uncertainty)

| Rank | Risk or behaviour | Why it ranks here |
| --- | --- | --- |
| 1 | Source cutout pixels are altered | Irreversible damage to the user's extracted asset; the app's whole promise is non-destructive compositing |
| 2 | Shadow cannot be removed or is baked into the object layer | User loses control; export becomes wrong; violates the app's non-destructive model |
| 3 | Shadow looks worse than no shadow | A plausible-wrong result displaces the user's own judgement; must be toggleable and must default conservative |
| 4 | Estimate presented as measured truth | Tonal depth is not geometry; must be labelled |
| 5 | Regression to extraction/export | Existing flows are the product's revenue of trust |
| 6 | Performance on large images | Real-time handle dragging must not stall |

### 3.3 Scorecard (committed before comparing outcomes)

No row below is a measured result. `UNKNOWN` means not yet measured.

| ID | User task | Metric, unit, direction, population | Control + evidence | Proposed target & rationale | Guardrail | Measurement protocol | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M-01 | Object stops looking pasted | Blind A/B preference: fraction of pairs where a reviewer prefers the relit composite; higher better; 20 fixture pairs | Current composite with carried source shadow — **UNKNOWN** | ≥70% preference; below that the feature is not worth shipping | Reviewer must be able to state *why*; ties counted as losses | 20 disposable fixture pairs, two reviewers, blind, randomised order; record raw votes and reasons | UNKNOWN |
| M-02 | Object pixels are never altered | Max absolute difference in the object's RGBA pixels before vs after relight; lower better; all fixtures | Current pipeline is non-destructive by design (README, `extract_rgba_cutout` keeps source pixels) | **0** — exact, not approximate | Any non-zero fails the slice | Pixel diff of the object layer's stored PNG before/after; assert max == 0 | UNKNOWN |
| M-03 | Shadow is fully removable | Binary: toggling off restores the pre-relight composite byte-identically; all fixtures | Existing layer visibility model | 100% | — | Render with shadow hidden, compare to pre-relight render hash | UNKNOWN |
| M-04 | Shadow is a real layer in export | PSD/SVG export contains the shadow as a separate, named, deletable layer; pass/fail | Existing PSD export via `ag-psd` | 100% of exports | Shadow must not be flattened into the object | Export PSD, reopen, assert layer count and name | UNKNOWN |
| M-05 | Interaction stays live | p95 frame time while dragging the light handle at 1024 px; lower better | No current equivalent | ≤33 ms (30 fps) on the measured machine | Degrade to lower preview resolution, never drop frames silently | `performance.now()` around handle drag; 100 samples; report p50/p95 | UNKNOWN |
| M-06 | Nothing leaves the device | Count of outbound requests during relight; lower better | Current local extraction = 0 | **0** | `OFFLINE_ENGINE` must not be required to achieve 0 | Network interceptor over the full flow; assert zero non-loopback | UNKNOWN |
| M-07 | Existing flows do not regress | Pass/fail of backend suite and existing Playwright regressions | **196 passed** at `d259402` (measured this run) | No new failures | Feature behind an explicit action | Same commands; diff failing set before/after | **PASS at baseline** |
| M-08 | Estimate is labelled, not presented as truth | Presence of an estimate notice on every relit result; pass/fail | Depth preview already carries a note (depth.py:16) | 100% | No UI path may omit it | Inspect every relight surface; assert notice present | UNKNOWN |

---

## 4. G2 — Evidence, matrix, failure patterns, contracts

### 4.1 Perspectives and short profiles

Selection basis: one representative per role in "make an extracted object sit in a new scene".
The current app is the control. **No product was operated this run** — every rival cell is vendor
documentation or third-party report, and is labelled accordingly.

| Role | Product | Version / checked | Strength (documented) | Limitation relevant here | Evidence |
| --- | --- | --- | --- | --- | --- |
| Control | **Ai Magic Grab** | v1.10.1, `d259402`, checked 2026-12-17 | Local, offline; already detects and preserves source cast shadow; already computes tonal depth + normals; already classifies surface topology | Shadow is never regenerated for a new destination; depth/normals are **display-only**; no relight path exists | E01–E06 |
| Incumbent | **Adobe Photoshop** | 2026 desktop; beta features noted Nov 2026 | Drop Shadow / Contact Shadow layer styles; 3D lighting; generative relight features | Shadow tools are manual layer styles, not derived from a destination surface; requires Creative Cloud; generative features are cloud/credit-bound | E07, E08 |
| Modern challenger | **Canva Magic Layers** | Public beta 2026-03; >9M uses reported | Turns flat images into layered editable designs; preserves layout | Cloud, account-bound; no documented destination-aware shadow synthesis; export format limits | E09, E10 |
| Engine specialist (adjacent) | **Ming-Image-0.2-Design-Layer** | 6B DiT, MIT, released 2026-11-29, checked 2026-12-17 | Bounding-box-guided decomposition with **no prompt rewriting**; character-rigging parts; RGBA output | **Requires one CUDA GPU with 80 GiB VRAM** (validated config) — infeasible on the 6 GB target; 512/1024 buckets, 12 steps, BF16; self-host via vLLM-Omni; no first-party hosted API found | E11, E12 |
| Engine specialist (adjacent) | **Qwen-Image-Layered / Seedream 5.5** | Checked 2026-12-16 (prior run) | RGBA layer stacks | Hosted, billed; already integrated in this app as **unmeasured** design mode | prior-run E15–E21 (see `docs/app-excellence-2026-12-16/evidence.csv`) |
| Adjacent outlier | **Vectorizers** (Vectorizer.ai et al.) | Checked 2026-12-17 | Raster → editable SVG paths | Different job (vectorization); crowded commodity field; not a fit for this app's local-first identity | E13 |

**Not adopted, searched and not found (E14).** I looked for an existing local, offline,
open-source, mask-aware destination-aware contact-shadow generator that could be adopted rather
than built. None surfaced. Recorded with scope and date; **not** proof of absence.

**Disconfirming evidence sought.** Is destination-aware shadow synthesis already a solved,
commodity feature? Partly: Photoshop's Contact Shadow exists and is mature. What it does *not* do
is start from an extracted layer with a known mask on an analysed destination. That is the narrow
gap this dossier claims — **and it is a narrow claim, not a category claim.** No independent
report was found confirming or refuting destination-aware synthesis in a local tool; that is an
unresolved gap, recorded rather than papered over.

**Decisive negative.** I looked for an existing local, offline, open-source destination-aware
contact-shadow generator that could be adopted rather than built. Searched 2026-12-17 across
layer-decomposition, relighting and shadow-synthesis terms. **None found that is local, offline
and mask-aware.** Recorded as searched-and-not-found, not as proof of absence.

### 4.2 Matrix — same behaviour, shared rubric

`2` meets the bar · `1` partial · `0` unsupported in checked scope · `?` unresolved · `NA` outside
the task. **Rival cells are documentation-based, not observed.**

| # | Scenario | AMG (control) | Photoshop | Canva | Ming-0.2-Layer | Vectorizers |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Object already extracted with a known mask | 2 | 2 | 1 | 2 | NA |
| 2 | Source cast shadow preserved on extraction | 2 | 2 | ? | ? | NA |
| 3 | Shadow regenerated for a **new** destination | 0 | 1 | ? | 0 | NA |
| 4 | Shadow direction adjustable interactively | 0 | 2 | ? | 0 | NA |
| 5 | Destination luminance/ambient used for shadow colour | 0 | 1 | ? | 0 | NA |
| 6 | Depth/surface estimate available locally | 1 | 2 | ? | ? | NA |
| 7 | Object pixels provably untouched | 2 | 2 | ? | ? | NA |
| 8 | Shadow removable / separate layer in export | 0 | 2 | ? | 1 | NA |
| 9 | Runs fully offline, no account | 2 | 0 | 0 | 0 | 1 |
| 10 | Works on the 6 GB target machine | 2 | 2 | 2 | **0** | 2 |
| 11 | Deterministic (same input → same output) | 2 | 2 | ? | 0 | ? |
| 12 | No per-use cost | 2 | 1 | 1 | 2 | 1 |

**Counts** (meets / partial / unsupported / unknown), computed from `matrix.csv`:

| Column | 2 | 1 | 0 | ? | NA | Applicable | Coverage |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AMG (control) | 7 | 1 | 4 | 0 | 0 | 12 | **12/12** |
| Photoshop | 8 | 3 | 1 | 0 | 0 | 12 | 12/12 |
| Canva | 1 | 2 | 1 | 8 | 0 | 12 | 4/12 |
| Ming-0.2-Layer | 2 | 1 | 6 | 3 | 0 | 12 | 9/12 |
| Vectorizers | 1 | 2 | 0 | 1 | 8 | 5 | 3/5 |

Every column sums to 12 scenarios. Coverage = known applicable cells (`2,1,0`) ÷ all applicable
cells (`2,1,0,?`).

**Reading.** The control's four `0`s (rows 3, 4, 5, 8) are exactly the proposed feature. Photoshop
scores higher overall but fails rows 9 and 12 on offline and cost — the app's moat. Canva has only
4/12 coverage (8 unknowns), so **no comparative claim is made against it.** Ming's 6 unsupported
cells are dominated by row 10 (80 GiB VRAM) and the determinism row. Low coverage proves neither
absence nor an open market.

### 4.3 Failure patterns

| Pattern | Source | Relevance |
| --- | --- | --- |
| Feature shipped before its evidence | **This repo**, REFRESH §4 | The reason this dossier recommends a deterministic, oracle-testable feature |
| Critical guard scaffolded but never wired (`baseUpdatedAt`) | **This repo**, REFRESH §2.1 | Directly shapes AC-01 below: guards must be *read*, and tested |
| Dead capability computed but never consumed (depth/normals) | **This repo**, E03 | The motivation; also a warning not to build a second dead surface |
| Estimate presented as measurement | depth.py:16 already warns | Must carry into every relit result |
| Generative output plausible but wrong | Prior run, AI row | Why relight is deterministic and toggleable, not generative |

### 4.4 Avoidance contracts

| ID | Risk / severity | Source | Preconditions & fixture | Trigger | Invariant & expected output | Guard | Recovery | Test / oracle | Slice | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **AC-01** | Object cutout pixels altered — critical | Derived from E02, vital-few rank 1 | Fixture R-01: object on new background | Relight applied, previewed, committed, undone | Object layer RGBA bytes identical before and after every operation | Shadow is written as a **separate layer**; object layer file is never opened for write | Undo removes shadow; object untouched | Byte-compare object layer PNG before/after; **negative control:** a build that writes into the object layer must fail | 1 | PLANNED |
| **AC-02** | Shadow baked into object / not removable — critical | Derived from E02, matrix row 8 | R-01, R-02 | Export to PSD/SVG after relight | Shadow is a distinct named layer in document and export; hiding it restores the pre-relight composite | Shadow layer id separate from object id; `layer_order` places it below the object | Toggle visibility; delete layer | Reopen exported PSD, assert layer count + name; render with shadow hidden, hash-compare to pre-relight | 1 | PLANNED |
| **AC-03** | Shadow worse than none / displaces user judgement — high | Derived from vital-few rank 3 | R-03 hard case: object from dark studio onto bright surface | Relight at default settings | Default strength is conservative; result is toggleable; a reviewer can reject it | Default opacity below a stated ceiling; explicit on/off; no auto-apply on drop | One-click off | M-01 blind A/B; a losing fixture must be recorded, not hidden | 1, 2 | PLANNED |
| **AC-04** | Estimate presented as measured truth — high | E03, depth.py:16 | Every relight surface | Any relit result shown | An estimate notice appears on every relit result and in export metadata | Notice is part of the component, not optional copy | — | Assert notice present on all relight surfaces | 1 | PLANNED |
| **AC-05** | Regression to extraction/export — high | E01, M-07 | Full backend suite + existing Playwright regressions | Any change | No new failures vs the 196-passed baseline | Feature behind an explicit action; no change to existing extraction paths | Revert the slice | Run documented commands; diff failing set | 1 | PLANNED |
| **AC-06** | Performance stall on large images — medium | Derived, M-05 | R-04 4096 px background | Dragging light handle | p95 frame ≤33 ms at 1024 px; degrade preview resolution, never drop silently | Preview at reduced resolution; full-res on commit | — | 100 drag samples; report p50/p95 | 2 | PLANNED |
| **AC-07** | Outbound call during a local feature — high | E01, M-06 | Default desktop, `OFFLINE_ENGINE` either value | Relight flow | Zero non-loopback requests | No provider code on this path at all | — | Network interceptor asserts zero | 1 | PLANNED |

---

## 5. G3 — Invent alternatives and choose what earns a place

### 5.1 Routes on the same input (object on a new background)

**Route A — baseline.** Do nothing. Object carries its source shadow. Cheap, wrong.

**Route B — destination-aware contact shadow (recommended).** Analyse the destination under the
object; synthesise a contact + cast shadow from the object's own mask, tinted by destination
ambient; interactive light handle; separate layer. Deterministic, local, testable.

**Route C — generative relight of the object itself.** Ask a model to relight the object's pixels
to match the destination. Highest ceiling, but non-deterministic, cloud/credit-bound, can corrupt
the user's asset, and cannot be pixel-oracle tested. **Rejected** — it violates the app's
non-destructive promise and local-first identity.

### 5.2 Storyboard — the decisive moment (Route B)

1. **Before.** Object sits on new background with its original shadow. It floats.
2. **Gesture.** User picks Relight (action bar, or context action on the object layer).
3. **Engine transition.** Destination luminance + ambient sampled under the footprint; depth
   estimate consulted; contact + cast shadow parameters computed.
4. **Feedback.** Shadow appears under the object; a light-direction handle appears at the object's
   base. Dragging it moves the shadow in real time. A/B toggle shows before/after. An "estimate"
   note is visible.
5. **Interruption.** User drags the object elsewhere — the shadow follows and re-derives.
6. **Recovery.** Toggle off → previous composite, exactly. Esc during preview → nothing created.
   After commit, Ctrl+Z removes the shadow layer in one step.
7. **Non-motion cues.** Strength, softness and angle also have numeric inputs and keyboard arrows;
   focus stays on the control; state is announced via `role="status"`.

### 5.3 Technology decisions

| ADR | Context | Options | Choice / status | Evidence | Costs | Fallback | Revisit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **ADR-01** | How to synthesise the shadow | (a) OpenCV blur/offset on the object's own alpha — mature, deterministic, local; (b) depth-based projection using existing normals; (c) generative | **ADOPT (a) as the core, with (b) only to separate contact from cast.** Deterministic, no dependency, pixel-testable | E01–E06 | Depth is tonal, so (b) must stay advisory | Pure (a) with fixed contact/cast heuristics | If depth quality improves, widen (b) |
| **ADR-02** | Where the shadow lives | (a) baked into object layer; (b) separate layer | **ADOPT (b)** — required by AC-01/AC-02 and the app's non-destructive model | E02 | One more layer in the stack | None — (a) is rejected outright | — |
| **ADR-03** | Colour of the shadow | (a) pure black with opacity; (b) ambient-tinted from destination | **ADOPT (b)**, tinted but bounded so it never becomes a colour cast | E05 | Needs destination sampling | (a) if sampling fails | — |
| **ADR-04** | Generative relight of object pixels | Include / exclude | **HOLD** — excluded. Violates non-destructive promise; non-deterministic; not oracle-testable | §5.1 Route C | — | — | Revisit only if the user explicitly asks for generative relighting |
| **ADR-05** | Adopt Ming-Image-0.2-Design-Layer for decomposition | Adopt / trial / hold | **HOLD** — 80 GiB VRAM validated requirement vs 6 GB target; no first-party hosted API found; MIT licence is attractive but irrelevant if it cannot run | E11, E12 | — | Existing hosted design mode | Revisit if a hosted endpoint appears or hardware changes |

**Rejected, with reasons.** Generative relight (ADR-04); Ming local (ADR-05, hardware);
vectorization (crowded commodity, different job); a second decomposition engine (the existing one
is already unmeasured — REFRESH §4).

---

## 6. What was rejected, and why

- **Generative relighting of object pixels** — non-deterministic, cloud-bound, can corrupt the
  user's asset, untestable by pixel oracle. Contradicts the product's core promise.
- **Ming-Image-0.2-Design-Layer locally** — 80 GiB VRAM validated requirement; the target machine
  has 6 GB. MIT licence and bbox-guided decomposition are genuinely attractive, but the hardware
  gap is decisive. *This is the most likely future revisit.*
- **Vectorization / raster-to-SVG** — crowded commodity field (Vectorizer.ai and many others),
  different job from this app's extraction identity.
- **A second decomposition engine** — the shipped one is unmeasured. Adding another repeats the
  mistake rather than fixing it.
- **Auto-applying relight on drop** — removes user judgement; AC-03 requires an explicit action.

---

## 7. G4 — Make the next decision executable

### 7.1 Prioritized backlog

**P0 — smallest usable correct path**
| # | Item | Effort | Depends | Acceptance |
| --- | --- | --- | --- | --- |
| P0-1 | Destination analysis + shadow synthesis service (local, deterministic) | 2–3 d | ADR-01, ADR-03 | Produces shadow parameters from object mask + destination; no object write (AC-01) |
| P0-2 | Shadow as a separate layer + commit/undo | 1–2 d | ADR-02, P0-1 | AC-01, AC-02 pass; one history entry |
| P0-3 | Relight UI: action, light handle, strength/softness, A/B toggle, estimate notice | 2–3 d | P0-2 | AC-03, AC-04; keyboard + `role="status"`; Esc cancels |
| P0-4 | Fixtures R-01..R-04 with known object/background pairs | 0.5 d | — | Disposable; R-03 is the hard case |

**P1 — supported improvements**
| # | Item | Effort | Acceptance |
| --- | --- | --- | --- |
| P1-1 | Export: shadow layer named and deletable in PSD/SVG | 1 d | M-04 pass |
| P1-2 | Performance: reduced-resolution preview while dragging | 1 d | M-05 p95 ≤33 ms at 1024 px |
| P1-3 | Blind A/B evaluation on 20 pairs | 1 d | M-01 ≥70%, raw votes recorded |

**P2 — optional**
Ambient colour bleed onto object edge (render-time only, still non-destructive); perspective shadow
for tilted surfaces; batch relight.

**Won't** — generative relight of object pixels; Ming local; auto-apply on drop; any cloud call.

### 7.2 Pre-mortem — assume failure in six months

| Plausible cause | Linked to | Mitigation |
| --- | --- | --- |
| Shadow looks worse than nothing, users turn it off permanently | AC-03, M-01 | Conservative defaults; run the blind A/B *before* polishing UI; a losing result is a stop signal |
| Shadow gets baked into the object in some path, damaging assets | AC-01, AC-02 | Byte-compare oracle + negative control |
| Depth estimate is too weak to help, so it becomes a second dead surface | E03, ADR-01 | Depth is advisory only; if it does not measurably help, remove it from the path rather than display it again |
| Feature ships without evidence, repeating the Unflatten mistake | REFRESH §4 | M-01 must be measured before P1 polish |
| Nobody discovers it | — | Put it in the existing action bar, not a hidden menu |
| Maintenance cost of a bespoke compositor | ADR-01 | Keep it small, pure-function, unit-tested |

**Stop condition.** If M-01 blind A/B is below 70%, or AC-01 fails, stop: do not build P1/P2, and
record the result. A shadow feature that loses to no shadow is worse than no feature.

### 7.3 Vertical slices

**Slice 1 — contact shadow on a new background (P0, READY).**
Outcome: one action gives an object on a new background a destination-aware contact shadow, as a
separate, removable layer, with the object's pixels provably untouched.
Fixtures: R-01 product on wooden table; R-02 dark object on bright surface; R-03 hard case (object
from dark studio onto bright surface, mismatched lighting); R-04 4096 px background.
Interfaces: reuse existing `/api/projects/{id}/...` style; a relight endpoint returning shadow
parameters + a shadow asset; commit writes one layer; frontend action in the existing bar.
Acceptance: AC-01, AC-02, AC-03 (default conservative + toggle), AC-04, AC-05, AC-07; M-02 exact 0;
M-03 100%; M-06 zero outbound; M-07 no new failures.
Verification: unit (shadow maths, determinism), integration (endpoint), pixel oracle (object
unchanged; shadow-hidden render equals pre-relight), negative control (a build that writes into the
object layer must fail), regression (full backend suite).
Rollback: remove the action and endpoint; shadow layers are ordinary layers and can be deleted.

**Slice 2 — interactive light handle + performance (P1).** Live dragging, reduced-res preview,
keyboard equivalents. Acceptance: M-05 p95 ≤33 ms; AC-06.

**Slice 3 — export + evaluation (P1).** PSD/SVG shadow layer; blind A/B on 20 pairs. Acceptance:
M-04, M-01.

### 7.4 Ready-to-paste prompt — slice 1

```
Build "Grounded Relight — contact shadow" on Ai Magic Grab v1.10.1 (HEAD d259402). This is slice 1
of docs/app-excellence-2026-12-17/decision-brief.md (ADR-01, ADR-02, ADR-03). Scope: LOCAL,
deterministic contact + cast shadow for an extracted object placed on a new background. No
generative relight of object pixels, no cloud calls, no new model, no change to existing
extraction or export paths.

First demonstrate the gap on disposable fixtures R-01 (product on wooden table) and R-03 (object
from dark studio onto bright surface):
1) an object moved to a new background still carries its SOURCE shadow (pipeline.py:533
   detect_soft_shadow preserves it as extra_alpha) — show the wrong direction/colour;
2) depth_estimate.png / normals_estimate.png are written but consumed by nothing except the
   InspectorPanel preview;
3) there is no way to add a shadow that belongs to the destination.
Record these before implementing.

Implement:
- A pure, deterministic shadow synthesis function: input = object alpha mask, object bbox,
  destination image, light direction, strength, softness. Output = an RGBA shadow image. Contact
  shadow tight to the object's base; cast shadow offset along the light direction with blur and
  opacity falling with distance. Shadow colour tinted toward the destination ambient, bounded so
  it never becomes a colour cast. No randomness: same inputs must give byte-identical output.
- Destination analysis: sample luminance and ambient under and around the object's footprint.
  Use the existing tonal depth estimate only to separate contact from cast; treat it as advisory.
- The shadow is written as a SEPARATE layer below the object and above the background. Never
  open the object's cutout for writing.
- Endpoint following the existing /api/projects/{id}/... style returning shadow parameters and a
  shadow asset; commit creates one history entry; undo removes the shadow layer in one step.
- Frontend: one Relight action in the existing action bar; a light-direction handle; strength and
  softness controls with numeric inputs and keyboard arrows; A/B toggle; Esc cancels and creates
  nothing; role="status" progress; an "estimate, not measured" notice on every relit result.
  Conservative defaults — no auto-apply on drop.

Verify with the repo's documented commands:
- backend `.venv/Scripts/python.exe -m pytest -q` must stay at 196 passed plus your new tests;
- frontend `npm run typecheck`, `npm run lint`, `npm run build`;
- pixel oracle: the object layer's stored PNG must be byte-identical before and after relight
  (M-02 max diff == 0);
- shadow-hidden render must hash-equal the pre-relight render (M-03);
- negative control: a variant that writes into the object layer must FAIL the oracle;
- network interceptor: zero non-loopback requests (M-06).
Report actual results against AC-01, AC-02, AC-03, AC-04, AC-05, AC-07 and M-02, M-03, M-06, M-07.
Stop before: generative relight, export changes (slice 3), the performance work (slice 2), or any
change to detect_soft_shadow's existing behaviour. Rollback: remove the action and endpoint; shadow
layers are ordinary layers.
```

### 7.5 Final check

- IDs resolve: M-01..M-08, AC-01..AC-07, ADR-01..ADR-05, **E01..E15**, fixtures R-01..R-04 — all
  defined in this document or its companion files.
- Counts reconcile: matrix has 12 scenarios; per-column tallies sum to 12 (or 12 − NA).
- Observed vs proposed: M-07 is the only **measured** row (196 passed). Every other M-ID is
  `UNKNOWN` with a stated protocol. No target is presented as a result.
- **Unverified:** all rival behaviour (documentation only); whether users want this (no user
  evidence); M-01 preference (needs the blind A/B); depth-estimate usefulness; Ming hosted
  availability (searched, not found — not proof of absence).
- Reproduce: `research/bakeoff/scripts/*` for the measurements cited from this run's earlier
  items; §7.4 for the build.
