# Deep Research: `Sandflow-ai/sand3d` & `Sandflow-ai/comfyui-dust` — Core Engines & Transfer into Ai Magic Grab

**Date:** 2026-12-18  
**Methodology:** Source-grounded analysis following `/super-learning-by-manjay` (explicit scope & provenance receipts, 80/20 mechanism bottlenecks, concrete boundaries/non-examples, and verified transfer into `Ai_Magic_Grab`).  
**Upstream Repositories Inspected (shallow clones):**
- `https://github.com/Sandflow-ai/sand3d` (Apache-2.0, `pyproject.toml` / `__init__.py` `__version__ = "1.7.0"`, Python 3.11 / 3.13 over Blender `bpy` 4.5 / 5.2)
- `https://github.com/Sandflow-ai/comfyui-dust` (Code: Apache-2.0; Dust weights: CC BY-NC 4.0; ComfyUI ≥ 0.47.0 custom nodes + sandboxed executor)

---

## 1. Scope & Provenance Receipt

### Inspected directly in upstream sources
- **`sand3d`**:
  - `README.md`, `llms.txt`, `docs/api.md`, `docs/guidelines.md`
  - `src/sand3d/__init__.py` (flat `s3d.<verb>` API surface, `_verb` decorator, `fingerprint`)
  - `src/sand3d/_core.py` (unit scaling `mm`/`cm`/`m`, `world()` & `snapped()` 1e-6 float-dust snapping, `evaluated_mesh`, `triangulate`, `mm_tree`, `FACE_TAG`/`EDGE_TAG`, `tag_key`)
  - `src/sand3d/_guard.py` (consumed-object tracking, unused `at()` detection via `WeakSet` + `__del__`, distinct-argument enforcement)
  - `src/sand3d/assembly.py` (`group`, `Handle`, `assembly`, `attach`, `export` for `.glb`/`.urdf`/`.usda`/`.ifc`/`.obj`/`.stl`, `_lend_meshes`)
  - `src/sand3d/frames.py` (`Frame`, `Frames`, `_clean` float-dust snapping, `face`, `bbox`, `local`, `grid`, `ring`, `along`, `phyllotaxis`, `branches`, `jitter`, `scatter`, `snap`)
  - `src/sand3d/joints.py` (`joint`, `KINDS = ("revolute", "continuous", "prismatic", "free")`, `follows` + `ratio`, cycle checking, rest-pose invariants, `pose`)
  - `src/sand3d/materials.py` (33 calibrated PBR `PRESETS`, sRGB→linear conversion, `absorb`/`scatter`/`coat`/`sheen`/`ior`/`transmission`, inheritance resolution)
  - `src/sand3d/textures.py` & `src/sand3d/implicit.py` (seeded deterministic 32-bit `_mix`, vectorized `noise`, `waves`, tileable `pattern`, `levels`, `warp`, `texture` baking height/color/roughness maps)
  - `src/sand3d/shade.py` (`smooth(ob, angle=55)`)
  - `src/sand3d/trace.py` (`bbox`, `open_edges`, `volume`, `faces`, `edges`, `joints`, `material`)
  - `src/sand3d/urdf.py` (`Mechanism` kinematic tree ordering, glTF joint extras)
- **`comfyui-dust`**:
  - `README.md`, `nodes_execute.py` (`Sand3DExecute`), `nodes_generate.py` (`DustViews`, `DustGenerateImage`, `DustGenerateText`)
  - `execute/__init__.py` (`execute`, `clean_program`, `strip_startup_noise`, `explain_stop`, `explain_exit`)
  - `execute/policy.py` (`check`, `ALLOWED_MODULES`, `SAND3D_PUBLIC`, `DENIED_ATTRIBUTES`, `DENIED_BUILTINS`, `SAFE_DUNDER_DEFS`, `_format_fields_safe`, `_dynamic_name_reason`)
  - `execute/worker.py` (`program_builtins`, `safe_getattr`, `safe_import`, `disable_sand3d_io`, `AuditGuard`, `pin_cpus`, `apply_limits`, `warm_up`, `run`, `build`)
  - `execute/sandbox.py` & `execute/winjob.py` (`pick_cpus`, `clean_env`, `bwrap_command`, Windows `Job` object limits + UI restrictions, `/proc` tree sampling, `artifact` `O_NOFOLLOW` reading)
  - `execute/color_bounds.py` (`bound_rgb`, `bounded_function`) & `execute/material_glb.py` (`bound_colors`, neutral fallback material, glTF chunk verification)
  - `generate/views.py` (`photo_size` factor-32 smart resize capped at `512×512`, `white_background`, `processor_resize`, `tensor_to_rgba`)
  - `generate/prompt.py` & `generate/engine.py` (ChatML prompt format, `HEADER`, view order shuffling, `build_tokens`, streaming timing receipts)

### Deferred / Not Needed for Integration
- `sand3d/ifcfile.py`, `sand3d/usd.py` (BIM IFC4 and OpenUSD text writers — out of scope for browser-first 2D/3D canvas studio, though `.glb`/`.obj`/`.stl` transfer directly via Three.js exporters).
- `sand3d/edit.py` (`143 KB` Blender `bmesh` boolean/fillet/voxel-blend internals) and `sand3d/solids.py` (`114 KB` `bmesh` geometry builders) — inspected at interface level; Blender's C++ `bmesh` cannot run in the browser, so procedural equivalents are built directly on Three.js `BufferGeometry` / `LatheGeometry` / `ExtrudeGeometry`.
- `comfyui-dust/execute/env.py` (`uv` downloader for standalone 1.2 GB `bpy` venv) & `generate/compatibility.py` (ComfyUI VRAM quantization selector).

### Unavailable Outside Local ComfyUI/Blender
- Dust 2B/4B/9B model weights (hosted on Hugging Face, requires ComfyUI + Qwen3.5 CLIP loader + 8–24 GB VRAM).
- Blender `bpy` runtime inside `Ai_Magic_Grab`'s current `backend/pyproject.toml` or static Next.js frontend.

---

## 2. 80/20 Bottleneck Analysis: Which Core Engines Deliver Maximum Leverage?

### A. Bottlenecks Diagnosed in `Ai_Magic_Grab` (`frontend/src/lib/smart3d/` + `CanvasStage.tsx`)
1. **Per-frame geometry rebuild + synchronous `toDataURL("image/png")`** (`engine.ts:260-298`, `Smart3DPanel.tsx:148-166`):
   - Every Orbit, Lighting, Explode, or Part slider tick destroyed and recreated the entire `THREE.Group`, lights, and shadow catcher, rendered to WebGL, synchronously PNG-encoded the canvas (`toDataURL`), and waited for `KonvaObjectNode`'s `useCorsImage` (`new Image()`) to decode the base64 PNG asynchronously.
   - `pickSmart3DPart` (`raycast.ts:73-113`) also rebuilt the entire 3D model from scratch on every single canvas click.
2. **Brute-force $O(V \times P)$ depth lifting & dynamic allocations in `silhouette.ts`**:
   - `createObjectSilhouetteModel` (`silhouette.ts:791-808`) ran an $O(V \times P)$ nearest-contour-point search per vertex on every render; `largestComponent` pushed into dynamic JS arrays; `buildVariableRim` built dynamic JS arrays with spread pushes.
3. **Missing `sand3d` core modeling, material, texture, articulation & export capabilities**:
   - `Smart3DPanel` only exposed raw `roughness`/`metalness`/hex color — no physical material presets (`oak`, `brushed_steel`, `chrome`, `ceramic`, `fabric`, `glass`, etc.), no `clearcoat`/`sheen`, and no procedural normal/roughness/albedo textures.
   - Only linear/radial `explodeFactor` existed — no `sand3d`-style kinematic **joints** (`revolute`, `continuous`, `prismatic`, `follows` + `ratio`) or interactive **pose** controls.
   - No way to run **`sand3d` programs** (short token-efficient 3D code from users or the AI Assistant) or export Smart 3D layers to real **`.glb` / `.obj` / `.stl`** + structural **`trace.json`**.
   - `warp.ts` (`renderCache`) had an unbounded `Map` that never evicted old warped text canvases.

### B. Core Upstream Engines Ranked by Leverage

| Engine / Mechanism | Upstream Source | What Transfers into `Ai_Magic_Grab` | Boundary / Non-Example |
|---|---|---|---|
| **1. Scene Lease + Zero-Copy Live Frame Pipeline** | `sand3d/_core.py` + host WebGL engine | Keep active `THREE.Scene` leased during interaction (update camera/lights/pose/explode in-place without rebuilding geometry), draw to a synchronous `HTMLCanvasElement` cache for 60fps Konva rendering, then trailing-edge freeze PNG + dispose GPU memory to `0` on idle. | Keeping scenes permanently in GPU memory would regress VRAM baseline (`smart3d-smoke.mjs` checks `geometries` returns to baseline). |
| **2. Material Presets + Seeded Pattern/PBR Texture Engine** | `sand3d/materials.py`, `textures.py`, `implicit.py`, `color_bounds.py` | 33 calibrated `PRESETS`, finite `[0,1]` `boundRgb` channel clamping, `coat`/`sheen`, and deterministic 32-bit `_mix` tileable patterns (`perlin`, `ridged`, `cells`, `strands`, `creases`, `bubbles`, `stripes`) baked into cached normal/roughness/albedo `CanvasTexture`s. | Volumetric `scatter` / `absorb` Beer-Lambert path-tracing (Cycles-only; glTF/Three.js approximates with `transmission` + `ior` + tint). |
| **3. Kinematic Joint & Pose Engine** | `sand3d/joints.py`, `frames.py`, `urdf.py` | `Frame` float-dust snapping (`1e-6`), `Smart3DJointSpec` (`revolute`, `continuous`, `prismatic`, `follows` + `ratio`), cycle detection, rest-pose invariance, interactive pose sliders in `Smart3DPanel`, and `s3d_joints` glTF extras on export. | Physics dynamics (mass, inertia, friction, drives) — explicitly out of scope in `sand3d` itself. |
| **4. Sand3D AST Safety Policy & Program Compiler** | `comfyui-dust/execute/policy.py`, `sand3d/__init__.py` | Backend Python AST verifier (`backend/app/services/sand3d_policy.py`) enforcing `comfyui-dust` vocabulary/dunder/attribute/builtin rules + pure-TS AST-checked `sand3d` program interpreter (`sand3dProgram.ts`) compiling `sand3d` code directly to Three.js `sculptRuntime` (no `eval`, no `bpy` needed). | Arbitrary Python stdlib / `bmesh` boolean filleting on complex intersecting solids is approximated or explicitly flagged rather than silently faking `bpy` booleans. |
| **5. glTF/GLB + OBJ/STL Export, Trace & View Prep** | `sand3d/assembly.py`, `trace.py`, `material_glb.py`, `generate/views.py` | `GLTFExporter` / `OBJExporter` / `STLExporter` with `boundRgb` clamping, neutral material fallback, `s3d_joints` extras, `trace.json` structural report, and backend `prepare_dust_view` (white background + factor-32 smart resize ≤ `512×512`). | `.usda` / `.ifc` / `.urdf` multi-file exporters deferred until full scene-link workflows require them. |

---

## 3. Verification Criteria for the Integration

1. **Zero regressions on existing contracts & tests**:
   - `scripts/smart3d-validator-test.mjs`, `scripts/smart3d-silhouette-test.mjs`, `npm run typecheck`, `npm run build`, backend `pytest`, and `scripts/smart3d-smoke.mjs` + `scripts/smart3d-convert-e2e.mjs` all pass.
2. **VRAM & GC hygiene**:
   - After interactive idle flush, `renderer.info.memory.geometries` and `textures` return to baseline (`0` leaked geometries/textures).
3. **Honest provenance & safety**:
   - Unsafe Python/TS constructs are rejected statically by `sand3d_policy.py` and `sand3dProgram.ts` before execution; `silhouette.ts` retains explicit 2.5D proxy caveats.
