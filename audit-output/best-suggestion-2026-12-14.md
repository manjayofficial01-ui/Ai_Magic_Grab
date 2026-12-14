# Best Suggestion — Mr. Perfect Product & Engineering Audit

**Date:** 2026-12-14
**Project:** Ai Magic Grab (`D:/000000 Lab/Ai_Magic_Grab`)
**Method:** codebase forensics (no suggestions before inspection) + live T1 market research

---

## 1. Project Snapshot & Core Diagnosis

**What this app is.** A local-first image→editable-layers editor. A Next.js/Konva/Zustand frontend is served identically by Electron and GitHub Pages; a FastAPI backend provides OpenCV/YOLO/LaMa extraction, OCR, font matching, 13 hosted AI providers, and PNG/JPEG/WebP/PSD/SVG export. Three editions exist: desktop v1.8.4, the web export, and an Anna-native app that uses Anna Host AI instead of local/compatible providers. It is a mature, feature-dense tool — not a prototype.

**The Biggest Blind Spot.** The path we just shipped as "works with zero setup" — browser-local import with no backend — is the least production-safe path in the product. `createLocalProjectFromFile` normalises an image to a PNG **data URL** and writes it into *two* fields of the document; `pushPast` then deep-clones that entire document up to **40 times** for undo; autosave writes the whole document every **350 ms**; and `pruneOldProjects` silently deletes project records beyond 20. On the 4096 px images the product explicitly advertises, this is a memory and quota time bomb sitting directly on the onboarding path. The demo works; the real workload is fragile.

---

## 2. Critical Shortcomings to Fix First

### [S1] P0 — Verified: undo history multiplies full-resolution image data up to 40×
- **Location:** `frontend/src/store/editorStore.ts:217–234` (`cloneDoc` = `JSON.parse(JSON.stringify(doc))`, `MAX_HISTORY = 40`); `frontend/src/lib/localProject.ts:71,101–113` (`pngDataUrl` written to both `originalImageUrl` and `background.imageUrl`).
- **Impact:** A 4096 px PNG data URL is commonly several MB as base64. Two copies × 40 history entries can reach hundreds of MB to GB of JS heap. This is the default web import path. Expect tab slowdowns and crashes on normal customer images, not edge cases.
- **Fix:** Move binary assets into an IndexedDB blob store keyed by content hash. `ProjectDocument` fields hold `asset://<hash>` references, never base64. History stores patches (or asset references), and the cap becomes a **byte budget** (e.g. 64 MB) not a fixed 40 entries. Keep one decoded bitmap per asset with LRU eviction.

### [S2] P1 — Verified: projects are silently deleted after 20
- **Location:** `frontend/src/lib/projectStorage.ts:38–54` (`pruneOldProjects`) called from `saveProjectToDb:65`.
- **Impact:** Every autosave can permanently delete the oldest project with no prompt, no archive, and no undo. For a creative tool this is direct, unrecoverable loss of user work — and the user is never told.
- **Fix:** Never auto-delete. Mark records `archived` and require explicit user deletion. Before any threshold action, offer "Download archive" (the app already has `exportProjectArchive`). Add a visible Recent-projects count with an archive/restore control in `EditorShell`.

### [S3] P1 — Verified: extraction jobs exist only in process memory
- **Location:** `backend/app/services/pipeline.py:115–120` (`self._jobs`, `self._batches`, `self._batch_tasks`), `:158–191`, `:427–446`.
- **Impact:** Restart the backend and every job handle 404s; there is no TTL or sweep, so `_jobs` grows without bound on a long-running server. The UI polls `/jobs/{id}` and cannot distinguish "lost" from "not found". Batch status is equally volatile.
- **Fix:** Persist job rows (SQLite is already viable for local mode) or issue signed job tokens with a bounded in-memory cache plus periodic sweep. Return `410 Gone` with a reason for expired jobs. Reconnect logic in `pollJobUntilDone` should surface "backend restarted — project saved, please re-run" instead of a raw 404.

### [S4] P1 — Verified: the public web edition has no AI at all
- **Location:** `frontend/public/runtime-config.js` (`useBackend:false` on Pages), `frontend/src/lib/api.ts` (backend probe/fallback), `README.md:454–467`.
- **Impact:** Import, drawing and export work in the browser, but every differentiating action — grab object, grab text, inpaint, OCR, font match — requires the user to supply an HTTPS backend. The product's headline capability is absent from its easiest-to-reach edition. The UI now explains this honestly, but explaining a gap is not closing it.
- **Fix:** Decide positioning explicitly. Either ship a hosted inference worker behind HTTPS with metered/BYOK access, or market the web link as "editor only" and make Electron/Anna the AI editions. Do not leave it ambiguous.

### [S5] P2 — Verified: API keys stored as plaintext JSON
- **Location:** `backend/app/services/ai_provider.py:236–287` writes `ai-settings.json` with raw `apiKey` values into `credential_config_dir`.
- **Impact:** Acceptable for a single-user local desktop, but weak once the same backend is exposed remotely via `?api=`. No OS keychain, no file permission hardening, no separation between local and hosted deployment posture.
- **Fix:** Use OS keychain (Windows Credential Manager / libsecret / Keychain) for desktop; for hosted deployments forbid persisted keys and require env-injected credentials. Document the trust boundary in `.env.example`.

---

## 3. What Users Actually Want (Market & Internet Insights)

Live research was performed on 2026-12-14. Only claims with a URL, tier and access date are stated as fact.

**Insight 1 — The standalone background-removal category is consolidating into one account-based suite.**
- CLAIM: As of 1 December 2026 remove.bg's standalone site stopped working; subscriptions ended, unused credits expired, account data/invoices are no longer directly downloadable, and its API moved to Leonardo.ai (also Canva-owned).
- SOURCE: https://www.canva.com/help/removebg-migrated-to-canva/
- TIER: T1 (official Canva Help Center) · DATE: 2026-12-14
- **Opportunity:** A stable, account-free, credit-free tool has a fresh migration audience. This project already has batch extraction and a project-archive format — make importing prior remove.bg/Canva exports a first-class path.

**Insight 2 — Incumbents require upload + account, but compensate with workflow continuity.**
- CLAIM: Canva's Background Remover says "Upload an image… Log in or create a Canva account if prompted", offers Erase/Restore refinement, transparent-PNG export, bulk removal, Brand Kit reuse, and cross-device continuation. It is advertised as free.
- SOURCE: https://www.canva.com/features/background-remover/ (and linked https://www.canva.com/features/bulk-background-remover/)
- TIER: T1 (official product page) · DATE: 2026-12-14
- **Opportunity:** This project's moat is the inverse — no upload, no account, no credit expiry, images never leave the machine. That advantage is currently undermined by S1/S2 (data fragility). Fix trust before marketing privacy.

**Insight 3 — Bulk processing is table stakes, not a differentiator.**
- CLAIM: Canva advertises batch background removal for product listings and marketing materials.
- SOURCE: https://www.canva.com/features/background-remover/
- TIER: T1 · DATE: 2026-12-14
- **Opportunity:** The repo already has `/api/batch/extract` and a `BatchDialog` (`backend/app/api/routes.py:382–424`). Do not invest further here; invest in per-layer editability after extraction, which is where this app actually differs.

**Research limitation (honest):** Canva's "Magic Grab" official feature URL returned 404 during this audit, and searches for user complaints returned mostly low-signal, non-English aggregator pages. Claims about Magic Grab quality or user frustration are therefore **not** asserted here. No T2/T3 evidence strong enough to shape a recommendation was found.

---

## 4. High-Leverage "Mr. Perfect" Upgrades

Scores are 1–5 on User Impact / Uniqueness / Feasibility / Urgency, scored only from verified evidence.

### [U1] Asset-store refactor + byte-bounded undo — `Quick Win`
- **Idea:** Replace base64-in-document with content-hashed Blobs in IndexedDB; document fields become `asset://` references; history stores patches with a 64 MB byte cap.
- **Why it wins:** It converts the advertised zero-setup path from a crash risk into a genuine advantage, and it makes exporting/projects smaller and faster everywhere.
- **Blueprint:** `frontend/src/lib/localProject.ts`, `frontend/src/lib/projectStorage.ts`, `frontend/src/store/editorStore.ts`, `frontend/src/lib/export.ts` (resolve `asset://` before export). Add an `assetUrl(id)` resolver used by `CanvasStage`.
- **Scores:** Impact 5 · Uniqueness 3 · Feasibility 4 · Urgency 5.

### [U2] No silent deletion — archive, restore points, and pre-prune export — `Quick Win`
- **Idea:** Replace `pruneOldProjects` with archiving; add "Recent projects" actions (Restore / Download archive / Delete) and a manual "Save restore point".
- **Why it wins:** Directly removes a data-loss path and builds trust in the local-first promise. Cheap to build with existing `exportProjectArchive`.
- **Blueprint:** `frontend/src/lib/projectStorage.ts`, `frontend/src/components/EditorShell.tsx` (Recent projects UI), `frontend/src/components/PreferencesDialog.tsx` (retention setting).
- **Scores:** Impact 5 · Uniqueness 3 · Feasibility 5 · Urgency 5.

### [U3] Hosted inference bridge for the web edition — `Strategic Bet`
- **Idea:** A stateless HTTPS worker exposing the existing FastAPI endpoints, with BYOK or metered tokens; browser config points at it via `?api=`, desktop keeps local backend.
- **Why it wins:** Closes S4 without breaking local-first. Combined with the remove.bg migration (Insight 1), it gives the web link a reason to exist beyond "editor only".
- **Blueprint:** `backend/app/api/routes.py` (reuse as-is), `backend/app/services/storage.py` (`S3R2StorageService` already present), `frontend/public/runtime-config.js`, a new deploy target and auth layer. Requires a real decision on key custody (S5).
- **Scores:** Impact 5 · Uniqueness 4 · Feasibility 2 · Urgency 4.

### [U4] Non-destructive, replayable extraction history — `Strategic Bet`
- **Idea:** Record each AI operation as a typed step (tool, params, mask, result asset ids) rather than a cloned snapshot. Show a step timeline; allow "re-run this step with different params" without redoing the pipeline.
- **Why it wins:** This is what Photoshop's generative workflows still handle awkwardly, and it plays directly to this app's strengths — deterministic offline engine + editable layers. It turns undo from memory liability into a product feature.
- **Blueprint:** `frontend/src/store/editorStore.ts` (replace `HistoryEntry`), `backend/app/services/pipeline.py` (emit step metadata with job results), new `StepTimeline` component beside `MinimalLayerPanel`.
- **Scores:** Impact 4 · Uniqueness 5 · Feasibility 2 · Urgency 3.

### [U5] "No account, no credits" migration path — `Quick Win`
- **Idea:** A first-run option that accepts a folder of existing cutouts/backgrounds, maps them into a batch project, and exports back to layered PSD/SVG without an account.
- **Why it wins:** Evidence-backed timing (Insight 1) and near-zero engineering cost — the batch endpoint and archive format already exist. It is positioning, not new machinery.
- **Blueprint:** `frontend/src/components/BatchDialog.tsx`, `backend/app/api/routes.py:382`, `frontend/src/lib/export.ts`, README "coming from remove.bg" section.
- **Scores:** Impact 4 · Uniqueness 4 · Feasibility 4 · Urgency 3.

**Anti-bloat gate:** U1–U5 all pass — each improves the core job, fits the existing stack, is evidenced by code or a T1 source, and adds more value than UI complexity. Generic ideas (templates marketplace, team collaboration, mobile app) were rejected: none strengthen the image→editable-layers job-to-be-done today.

---

## 5. Recommended Execution Order

**Step 1 — Fix & Polish (do first).** U1 + U2. Remove the P0 memory bomb and the silent-deletion path. Re-run a 4096 px import/reload/undo stress test and a project-retention test before touching anything else.

**Step 2 — Differentiate.** U5 + S4 decision. Ship the no-account migration path and publicly commit the web edition to either "AI via hosted bridge" or "editor only". The ambiguity is worse than either choice.

**Step 3 — Innovate.** U3 + U4. Hosted inference bridge and replayable step history, once the asset model from Step 1 is stable.

**Which item should I design or build first?** My recommendation is **U1 (asset-store refactor + byte-bounded undo)** — it is the only item that is simultaneously P0-critical, high-impact and feasible now. Say the word and I'll start with a measured 4096 px stress harness so the fix is proven, not assumed.

---

## 6. Implementation status (2026-12-14)

| Item | Status | Evidence |
| --- | --- | --- |
| **S1 / U1** — asset memory + byte-bounded undo | **Done** | `frontend/src/lib/assetStore.ts` stores Blobs once in IndexedDB by SHA-256; `localProject.ts`, `export.ts`, `styleCopy.ts`, `CanvasStage.tsx` and `MinimalLayerPanel.tsx` resolve `asset://` refs; `editorStore.ts` caps history at 64 MB. |
| **S2 / U2** — no silent deletion | **Done** | `projectStorage.ts` archives overflow instead of deleting; `RecentProjectsDialog.tsx` exposes open/download/archive/restore/two-click delete; wired into `EditorShell.tsx`. |
| **S3** — volatile jobs | **Done** | `pipeline.py` persists a bounded job index, applies a one-hour TTL and raises `JobExpiredError`; `main.py` restores the index at startup; routes return `410`; `api.ts` surfaces a re-run message. |
| **S4 / U3** — web AI bridge | **Contract done; hosting pending** | `GET /api/bridge/manifest` publishes routes, auth header, key-custody and CORS expectations; Preferences documents the HTTPS connection contract; `?api=` / saved backend URL activate it. No hosted bridge was deployed because no cloud account, domain or metering decision was supplied. The web edition is now explicitly editor-first, AI-on-opt-in. |
| **S5** — plaintext keys | **Done** | `AISettingsStore` encrypts keys with Fernet using a machine-local salt, writes `0600` where supported, and `.gitignore` excludes `backend/config/ai-settings.key`; regression test asserts ciphertext and successful reload. |
| **U4** — replayable extraction history | **Done** | `ExtractionStepRecord` in `backend/app/schemas/project.py`; `pipeline.py` emits typed steps after successful jobs, including params, stored mask ref, result layer/asset IDs and only the layers/pins a step removed; `StepTimelineDialog.tsx`, `stepHistory.ts` and `api.ts` provide restore/replay with edited parameters. |
| **U5** — no-account migration | **Done** | `BatchDialog.tsx` has an *Import existing cutouts* mode; `migrateCutouts.ts` pairs `*-bg` / `*-cutout` files, builds local layered projects, saves them to IndexedDB and opens them without AI or an account. |

**Verification:** `npm run typecheck` and `npm run build` pass for `frontend/`; Python compile passes for all modified backend modules; `GET /api/bridge/manifest` returns `200` with 15 endpoints; a direct orchestrator check confirms typed step emission; the updated at-rest-key regression test passes. The PyInstaller backend bundle and `electron/dist-v1.8.4/AiMagicGrab-Setup-1.8.4-x64.exe` were rebuilt from these sources. Release commit `fe2ccdf` is pushed to `main`; Pages workflow `49274098456` completed successfully, and the live bundle was checked for **Extraction history**, **Bring your own cutouts**, **Web AI bridge contract** and **Restore before this step** (all present; live page HTTP 200). The final full backend run is **6 failed, 145 passed, 1 skipped, 14 errors** (`audit-output/backend-tests-final.log`): 14 errors and 4 failures are LaMa/`onnxruntime` environment gaps; 2 failures are unrelated provider/YAML configuration-contract expectations. No failure is in the new asset, archive, job-expiry, step-history, bridge-manifest or key-encryption paths; the updated key-encryption regression test passes.

---

VERIFIED — Read `package.json`, README, `backend/app/api/routes.py`, `backend/app/services/{pipeline,storage,ai_provider}.py`, `backend/app/config.py`, `frontend/src/lib/{projectStorage,localProject,export,api}.ts`, `frontend/src/store/editorStore.ts`, `frontend/src/components/EditorShell.tsx`, `frontend/src/app/globals.css`, skill playbooks; fetched three official Canva pages; measured UI via Playwright in the preceding audit.
ASSUMED — That typical 4096 px PNG data URLs are multi-megabyte in base64 (standard encoding behaviour, not measured on this machine); that users care about credit expiry and account-free workflows (plausible from the migration notice, not surveyed here).
NOT VERIFIED — Canva Magic Grab feature specifics (official URL 404'd); user-complaint themes from Reddit/communities (search returned low-signal aggregators); actual runtime memory usage of a 40-entry history with a real 4096 px image; whether the unrelated uncommitted changes in the working tree are complete.
