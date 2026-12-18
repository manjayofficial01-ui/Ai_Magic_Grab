# img2threejs 2.5.0 integration research — verification of the Gemini spec

**Date:** 2026-12-17
**Input under review:** `gemini-code-1797515271984.html` — "Embedding img2threejs 2.5.0 Procedural Models as Interactive 3D Smart Layers" (7 sections, 2 SVG diagrams, 3 code blocks, 4 tables).
**Method:** shallow clone of the upstream repo at tag `v2.5.0` (`git clone --depth 1 --branch v2.5.0 https://github.com/img2threejs/img2threejs`), then claim-by-claim reading of the emitter, validator, orchestrator, preflight and the v2.5.0 construction studies. Every verdict below cites a file and line in that checkout. The clone is not committed to this repo; re-create it with the command above.

**Upstream facts:** Apache-2.0, 23.4k stars, v2.5.0 released 2026-12-16 ("Editable procedural details"), last commit 2026-12-16.

---

## 1. Verdict summary

The document is a well-reasoned *host-side* architecture, and roughly 70% of it survives contact with the source. But its **central runtime contract is wrong in four ways that would break a real integration on day one**, and its governance rules would **reject every genuine img2threejs factory**. The app already shipped a Smart 3D feature built on this document, so those errors are already in our code.

| # | Document claim | Verdict | Impact |
|---|---|---|---|
| C1 | Factory is `create<ObjectName>Model(spec, options)` | **FALSE** | Real emitter bakes the spec into the source; signature is `create<Name>Model(options)` |
| C2 | `sculptRuntime` = `nodes, sockets, colliders` (+ optional `destructionGroups`/`rig`) | **PARTLY FALSE** | Real runtime also has `meshes`; `rig` lives on `root.userData.rig`, not in `sculptRuntime` |
| C3 | Seven passes `blockout → structure → form → material → lighting → interaction → optimization` | **FALSE** | Eight passes; `surface-pass` is missing from the list |
| C4 | "Reject any import other than `three`"; ban `document` | **FALSE** | Real factories import 5 `three/examples/jsm/*` modules **and** call `document.createElement('canvas')` |
| C5 | "Pure-code … no fetch at runtime" | **PARTLY FALSE** | Emitter can emit `new THREE.TextureLoader().load(url)` for reference PBR maps |
| C6 | Parametric hot-swap by calling `compiledFactory(nextSpec, …)` | **FALSE** | Impossible with real output — a parameter change means re-emitting the factory |
| C7 | Per-region confidence map (`verified`/`inferred`/`occluded`) per part/azimuth | **FALSE** | Confidence is numeric `[0,1]` at 5 different levels + an unknowns list + `geometrySource` |
| C8 | Duplicate plugin ID rejection | **TRUE** | `forge/preflight.py` raises on duplicate ids |
| C9 | Explicit collection override | **TRUE** (with nuance) | `--collection` exists; plugins may not *override* an existing collection |
| C10 | Standalone resumption via `.img2threejs/state.json`, no `spec-augmentation.json` | **TRUE** | v2.5.0 changelog confirms the no-augmentation standalone path |
| C11 | `forge/stage4_review/check_part_coverage.py` exists | **TRUE** | Present |
| C12 | Typical factory + JSON footprint ~20–50 KB | **OPTIMISTIC** | The repo's own blockout-pass fixture is 64,589 bytes / 824 lines |
| C13 | "Plane 3 reconstruction service" the editor dispatches jobs to | **FALSE** | There is no HTTP service; the pipeline is an agent-driven skill run locally |
| C14 | Camera matching from EXIF / vanishing lines | **SUPERSEDED** | The factory ships `reconstructionEvidence.referenceCamera` (fov, yaw/pitch/roll, positionHint) |
| C15 | Pooled single renderer, LRU freeze, deterministic disposal, tiled export, dirty-flag rendering | **TRUE / sound** | Host-side advice, no upstream dependency; we already do a variant of it |

---

## 2. Detailed findings

### C1 — The factory takes `options`, not `(spec, options)`  ❌

The document's "Code-as-Smart-Object" principle rests on a factory you can re-invoke with a patched spec:

```ts
const nextGroup = host.compiledFactory(nextSpec, { quality: 'interactive' });
```

The emitter produces something different (`forge/stage3_build/generate_threejs_factory.py:3456`):

```ts
export function createTradeItHardCaseModel(options: ProceduralModelOptions = {}): THREE.Group {
```

The ObjectSculptSpec is **serialised into the module as JSON literals** — material specs, geometry descriptors, sockets, all of it. There is no runtime spec parameter. Consequences:

- A parametric edit (stepped-rim count, cutout size, repeater count) requires **re-running the Python emitter**, or hand-editing embedded JSON in the TS source. The host cannot hot-swap a spec.
- `ProceduralModelOptions` (`generate_threejs_factory.py:2329`) is `{ wireframe?, castShadow?, receiveShadow?, textureSize?, textureAnisotropy?, qualityPriority?: 'reference-fidelity' | 'balanced' }` — **not** `{ quality: 'interactive' | 'final' }`, which is what our app invented.
- The factory also exports four sibling helpers we ignore: `create<Name>LookDevLights(mode: 'neutral'|'grazing'|'reference')`, `create<Name>Environment(renderer)`, `create<Name>PresentationComposer(...)`, `create<Name>InspectControls(...)` (lines 3907, 3954, 4000, 4030).

**Note the upstream docs are stale too.** `docs/ARCHITECTURE.md:194` still advertises `createObjectNameModel(spec, options)` and a runtime without `meshes`. The Gemini document inherited that stale text. The emitter is the ground truth.

### C2 — `sculptRuntime` shape  ⚠️

`generate_threejs_factory.py:2338` and `:3899`:

```ts
export type ProceduralModelRuntime = {
  nodes: Record<string, THREE.Object3D>;
  meshes: Record<string, THREE.Mesh>;
  sockets: Record<string, THREE.Object3D>;
  colliders: Record<string, unknown>;              // physics proxies, not necessarily meshes
  destructionGroups: Record<string, THREE.Object3D[]>;
};
root.userData.sculptRuntime = { nodes, meshes, sockets, colliders, destructionGroups };
```

Our `SculptRuntime` omits `meshes` and `destructionGroups`, and types `colliders` as `Record<string, THREE.Mesh>` — too narrow, since upstream colliders are "physics proxies" of unknown shape.

Other `userData` the host can use (lines 2014, 3459–3461, 3900–3902):

- `root.userData.rig = { bones, skeleton, boneOrder, boneIndexOf, bound }` — `bound` is *computed*, not asserted.
- `root.userData.reconstructionEvidence` — includes `referenceCamera { solved, fovDegrees, aspect, orientation {yaw,pitch,roll}, positionHint }`.
- `root.userData.materialPipeline`, `materialReferenceRegistry`, `lookDevTargets`, `actionReadiness`.

### C3 — Eight passes, not seven  ❌

`forge/stage3_build/orchestrate_passes.py:18`:

```
blockout, structural-pass, form-refinement, material-pass,
surface-pass, lighting-pass, interaction-pass, optimization-pass
```

The document drops `surface-pass`. Also relevant to any host: **factories are pass-gated**. The emitted file carries the comment *"This factory is intentionally pass-gated. Finish browser screenshot review before unlocking deeper passes."* — so a host receives **draft factories that are replaced as passes complete**, not one final bundle. Any persistence layer must version factory source.

### C4 — The import allowlist would reject every real factory  ❌

The document says: parse the TS, "reject any import other than `three`", and disallow `window`, `document`, `fetch`, `eval`, `Function`, `import()`.

A real emitted factory imports (`generate_threejs_factory.py:2321-2326`):

```ts
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass }   from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass }    from 'three/examples/jsm/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
```

and paints procedural PBR textures with `document.createElement('canvas')` (line 3116). Our shipped `validate.ts` bans `document` outright — **it would reject 100% of real img2threejs output**. The policy has to become: allow `three` and `three/examples/jsm/*`; allow `document.createElement('canvas')` (and nothing else from `document`); keep the bans on `eval`, `Function`, `fetch`, XHR, WebSocket, storage, `import()`, `require`.

The document's other sandbox advice — "execute in an isolated Web Worker pre-check" — is **incompatible with real factories**, which need `document` for canvas textures. A worker pre-check is only viable for a DOM-free subset.

### C5 — "No fetch at runtime" is not guaranteed  ⚠️

Line 3176: `const texture = new THREE.TextureLoader().load(url);`, emitted when a material carries `referencePbr.maps[channel].url|path` and `referencePbr.confidence >= targetThreshold` (default 0.7). So a factory can load external maps. A host must either forbid reference maps or constrain URLs (same-origin / data: / blob:) explicitly.

### C6 — Parametric hot-swap as written is impossible  ❌

Follows from C1. What *is* possible and is what v2.5.0 actually ships as "editable": the **construction studies** (`grimoire/build/studies/`) — `lens.mjs`, `radio.mjs`, `geometry.mjs`, plus `lens_parts.py` / `radio_parts.py` that generate `lens-parts.mjs` / `radio-parts.mjs` descriptor files via `forge/stage2_spec/detail_shapes.py`. You edit descriptor values (profiles, repeats) and rebuild; `createLensModel()` still takes no arguments. Studies do **not** emit `sculptRuntime` — only the forge emitter does.

### C7 — Confidence is numeric, not a tri-state per-azimuth map  ❌

`forge/stage2_spec/validate_sculpt_spec.py` validates `confidence` as a unit interval at:

- `viewEvidence[].confidence` (line 745)
- `component.dimensions.confidence` (1068)
- `component.actionProfile.pivot.confidence` (1246)
- `material.materialClassConfidence` (1415, **required**)
- `material.referencePbr.confidence | estimatedFidelity` vs `targetThreshold` (2274)

Plus `preSpecAssessment.unknownsToResolveBeforeImplementation` (string array, `new_sculpt_spec.py:66`) and `geometrySource = agent-inferred` for components the spec cannot justify (validator comment at line 866). There is **no per-azimuth `verified|inferred|occluded` enum anywhere**. Our app's tri-state is an invention that reads as more authoritative than the source supports — the honest mapping is numeric confidence + `geometrySource` + the unknowns list.

### C8–C11 — Confirmed  ✅

- Duplicate plugin id: `forge/preflight.py:52` raises `ValueError("invalid or duplicate plugin")` while indexing `plugins.json` / `plugins.lock.json`.
- Collection override: `--collection` on `forge/stage1_intake/search_specs.py:100` (default `core_3d`) and `forge/stage2_spec/new_pre_spec_assessment.py:294`; help text — *"Selected domain ID; it must resolve unless --collection is supplied."* Nuance: `forge/_shared/spec_search.py:579` **refuses** a plugin that tries to redefine an existing collection (`"collection {name!r} is already defined; refusing to override it"`).
- Resumption: `forge/state.py:37` defaults `--state .img2threejs/state.json`; v2.5.0 changelog — *"Standalone generic spec authoring no longer asks for a domain augmentation."*
- `forge/stage4_review/check_part_coverage.py` exists.

### C12 — Size estimate is optimistic  ⚠️

`forge/tests/fixtures/reference_target_oracle.ts` — a **blockout-pass** factory for a hard case — is **64,589 bytes / 824 lines**, already above the document's 20–50 KB band before form, material, surface and lighting passes add geometry and textures. Budget for hundreds of KB per model, plus several 1024² canvas textures per material (`textureSize` default 1024 at `reference-fidelity`, 512 at `balanced`, line 3214-3218).

### C13 — There is no reconstruction service  ❌

The document's Plane 3 is drawn as a service the editor dispatches background jobs to. Upstream ships **no HTTP API** (no FastAPI/Flask/uvicorn server anywhere in `forge/`, `bin/`, `scripts/`). It is an **agent-driven skill**: `SKILL.md` routes an agent (Claude Code, Codex, etc.) through `forge/preflight.py` → `forge/state.py init` → repeated `forge/next.py --state …`, with the agent's vision approving each pass and the host browser rendering screenshots. The only CLI is `bin/img2threejs.mjs` (install/update). So the realistic integration is: **run the skill in an agent session, then import the emitted `.ts` factory file** — not a job queue.

### C14 — Better camera matching exists  ✅ (supersedes the doc)

Instead of EXIF/vanishing-line heuristics, read `root.userData.reconstructionEvidence.referenceCamera` — `{ solved, fovDegrees, aspect, orientation: {yaw, pitch, roll}, positionHint }`. It is a review-render hint when `solved: false`, and a solved pose when `solve_camera_pose.py` ran.

### C15 — Host-side rendering advice is sound  ✅

Single pooled renderer (browsers cap contexts at 8–16), dirty-flag rendering instead of a continuous rAF loop, LRU bitmap freeze, exhaustive `disposeObjectGraph`, tiled export via `camera.setViewOffset`, context-loss rebuild from spec — all correct and independent of upstream. Our app already implements a variant (single renderer + PNG data-URL cache + dispose-after-render). The gaps are: no shadow catcher, no lighting rig, no non-destructive selection outline (we overwrite PBR emissive), no hi-res export, no VRAM telemetry, and picking/validation shipped as dead code.

---

## 3. What this means for Ai Magic Grab

The app already has `frontend/src/lib/smart3d/` (engine, models, explode, raycast, validate, camera) plus `Smart3DPanel`, built on this document. Verified defects in our own code:

1. `types.ts` — `SculptRuntime` missing `meshes` / `destructionGroups`; `colliders` typed as `THREE.Mesh`.
2. `types.ts` / `models.ts` — factory contract `(spec, options)` with `{ quality: 'interactive'|'final' }`; real options are `{ textureSize, textureAnisotropy, qualityPriority, castShadow, receiveShadow, wireframe }`.
3. `validate.ts` — bans `document` and `three/examples/*` semantics; would reject every real factory. Never called anywhere.
4. `raycast.ts` — complete but **never imported**; no canvas picking exists.
5. `explode.ts` — selection highlight mutates `emissive` on the live PBR material (the document itself warns against this), and coaxial explode moves every part by `weight × layoutScale` along ±Z with no cumulative-extent/clearance logic, so parts can interpenetrate.
6. `engine.ts` — no shadow catcher, no lighting rig, no hi-res/tiled export, no VRAM telemetry; renders synchronously on every slider tick.
7. Confidence tri-state presented as fact; no provenance, no contract version, no pass/draft marker.

## 4. Recommended upgrade (implemented in this session)

- **Contract layer** — adopt the real `ProceduralModelRuntime` / `ProceduralModelOptions`; support both factory arities through an adapter; assert the runtime and report structured diagnostics; read `referenceCamera` when present.
- **Validator** — policy-based: allow `three` + `three/examples/jsm/*`, allow `document.createElement('canvas')` only, flag `TextureLoader` URLs behind an explicit opt-in with a URL policy, keep the eval/network/storage bans.
- **Registry** — fail-loud duplicate-id preflight (mirrors `forge/preflight.py`), provenance + contract version, numeric-confidence → display mapping.
- **Models** — rebuild the lens with v2.5.0 construction methods: lathe stepped **hollow** rims, `THREE.Shape.holes` cutouts, `InstancedMesh` repeaters, oriented sockets, `meshes` + `destructionGroups`.
- **Explode** — coaxial solver using socket axis + cumulative bounding-box extents + clearance (no interpenetration); radial scaled by hierarchy depth; selection highlight as a silhouette outline, never a PBR mutation.
- **Engine** — lighting rig, shadow catcher, tiled hi-res export, `renderer.info` telemetry, rAF/debounced scheduling, context-loss rebuild.
- **Picking** — wire the two-stage raycast into canvas clicks.

Explicitly **out of scope** until an agent-side pipeline exists: importing a real `.ts` factory (needs a transpile + module-resolution strategy and an Electron CSP decision), and running `forge/next.py` from the app.

---

## 5. Extending 3D Smart Layers to arbitrary objects (follow-up research)

### The problem
The catalog has two hand-authored factories (lens, radio). Selecting an unrelated cutout — a shoe, a bottle, a plant — cannot become a 3D Smart Layer. The question is what an editor can honestly do for an arbitrary object without an agent-driven reconstruction run.

### What upstream actually offers
None of these provide a runtime "turn this cutout into 3D" call:

- img2threejs v2.5.0 is an **agent-driven skill** over one reference image; every model is sculpted pass-by-pass with human/agent vision gates (§C13). Its own README states a single image cannot establish hidden surfaces and that "this cannot reach the requested fidelity from this image" is a valid result.
- The `grimoire/build/studies/` lens/radio modules are worked examples, not a generic converter; they take no spec argument and do not emit `sculptRuntime`.
- The generated factory bakes its spec into TypeScript source (§C1), so a host cannot ask it to rebuild for a different object at runtime.

A real photo-to-mesh reconstruction would require a hosted model or multi-view evidence — both explicitly out of scope for this local-first app.

### The honest host-side path: silhouette extrusion ("2.5D relief")
Every extracted object already carries an alpha cutout (`imageUrl`, and often `maskUrl`). That cutout is *real evidence* about the object's silhouette from the photographed angle. Extruding it produces a genuine 3D mesh with correct outline and original front-face colour, which can be orbited, relit, exploded and exported like any other Smart Layer — while being labelled a **silhouette proxy, not a reconstruction**.

Construction, all local and deterministic:

1. **Sample** the cutout into a small binary alpha mask (≤192 px on the long side), threshold low alpha as background.
2. **Keep the largest 4-connected component** so a stray antialiased island cannot become the model.
3. **Trace the outer boundary** with Moore-neighbour boundary following, then simplify with Ramer–Douglas–Peucker (≈1.5 px) to keep the point count bounded.
4. **Build** a `THREE.Shape` in centred model coordinates; `ShapeGeometry` for the front/back faces and `ExtrudeGeometry` for the rim, with a small bevel so grazing light reads the edge.
5. **Split into three named parts** — `front`, `rim`, `back` — with the rim pinned (`explodeWeight = 0`). The existing coaxial explode then gives the same "camera-style" part separation for *any* object, and picking/outline/colour overrides work through the same `sculptRuntime` contract.
6. **Project the original crop** onto the front face as a `CanvasTexture` with planar UVs remapped from the silhouette bounds; sample dominant colours for the rim and back so the object reads correctly from the side.
7. **Persist** contour coordinates, colours and depth in the layer's diffable spec, not as a mesh file. The texture image is primed asynchronously into a module cache before render; a reloaded document re-primes and bumps the layer revision.

### Limits to state in the UI
- Hidden sides are a uniform extrusion of the visible outline — exactly the "unseen faces are a hypothesis" caveat upstream applies to its own output.
- Interior holes (e.g. a mug handle) are not cut in v1: only the largest outer contour is traced. Say so rather than implying a through-hole.
- Confidence is derived from mask quality (coverage, edge crispness, component dominance), not from a photo depth measurement.
- This is a **2.5D proxy**, not a full 3D reconstruction; for that, run the upstream skill in an agent session and import the emitted factory in a later release.

---

## 6. Depth-aware 2.5D conversion (v1.12.0)

### Why not call this "3D reconstruction"
The app already ships a local tonal depth preview: `backend/app/services/depth.py` derives a smooth prior from darkness and saturation, and `DepthPreviewResponse.note` explicitly says it is **"not a measured depth map"**. Web research on single-image reconstruction reaches the same boundary: one projection is ill-posed, and learned approaches substitute priors for unseen geometry. So depth evidence can improve a silhouette proxy, but it cannot turn it into a measured model.

### What was added
- **Local depth estimate as evidence.** The Properties panel calls the existing `/api/projects/{id}/depth-preview` endpoint, samples the returned grayscale image at every traced contour point using the object's `originalBbox`, and stores a 0..1 nearness `depthProfile` in the diffable spec. The depth image is primed into a shared, linear `CanvasTexture` and used as a `bumpMap` for front relief; boundary vertices are lifted by the same profile.
- **Variable-thickness rim.** The old `ExtrudeGeometry` gave a uniform slab. A `BufferGeometry` now builds flat-shaded quads between adjacent contour points with independent front/back Z values, so the rim follows the depth estimate instead of being a constant extrusion.
- **Optional side-view cutout.** A user-supplied side image is sampled row-by-row for alpha width. That width-by-height profile is mapped onto the front contour by Y position and scales rim thickness. It is a manual, deterministic stand-in for a second view — not stereo matching.
- **Persisted provenance.** `geometrySource` (`silhouette`, `silhouette+depth`, `silhouette+side`, `silhouette+depth+side`), `depthStrength`, `depthUrl`, `depthProfile`, `sideProfile` and the service's own caveat all live in `Smart3DLayerData.spec`, so a reloaded document trusts only the evidence actually recorded.
- **Confidence follows evidence.** Front evidence stays high from the cutout; rim confidence rises with depth/side evidence; the back remains low-confidence because neither source sees it. The UI still says "estimates, not measured 3D scans."

### Honest limits
- Depth values are relative nearness from a tonal prior, not metric distance.
- Hidden surfaces and interior holes are still not reconstructed.
- Side-view alignment is manual: the user must provide an image whose vertical axis matches the front cutout.
- The result remains a **2.5D depth-aware proxy**. A true multi-view/photo reconstruction still needs the agent-driven upstream pipeline or a hosted model, which remains out of scope here.
