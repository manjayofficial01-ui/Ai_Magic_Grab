# CFRE Scope — LayerCraft

**Mode:** Incremental · **Reference:** LayerCraft (this repository, local build, Windows) · **Target:** same application.

There is no external reference product. "Parity" here means **behavioral fidelity to the documented/implemented contract of LayerCraft itself**, not parity with another app. Source claims are labeled source-derived; runtime observations are labeled observed.

## Baselines (retained, never overwritten)

| # | Date | Version | Checks | Result |
|---|---|---|---|---|
| 1 | 2026-12-09 | v0.9.1 | typecheck, `next build`, 22/22 pytest, 7/7 smoke | G1/G2/G3 pass; 12 settings / 25 surfaces; DEV-QUICK-01 shipped |
| 2 | 2026-12-10 | v1.4.0 | typecheck, `next build`, **44/44 pytest**, runtime browser dialog check, live `/api/health` | revalidation: 22 settings / 32 surfaces; DEV-THEME-01 + DEV-GRID-01 shipped; see `parity-report.md` |
| 3 | 2026-12-10 | v1.4.1 | typecheck, lint, `next build`, **53/53 pytest**, runtime browser grid/rulers checks, packaged CDP smoke | defect-closure: all baseline-2 follow-ups closed except Grounding DINO weights (blocked); DEV-GRID-01 superseded |
| 4 | 2026-12-11 | v1.5.0 | typecheck, lint, `next build`, **87/87 pytest**, live HTTP security probes (isolated backend), runtime browser session, **packaged-backend probes**, **packaged-app launch** | security-hardening: asset route scoped to `projects/`, credential files moved out of the served root, desktop CORS wildcard removed, stdio MCP opt-in, provider base-URL allow-list, upstream errors sanitised, image bounds checked before decode; build version now displayed in the app (BH-25); 25 settings / 39 surfaces / 52 matrix rows; DEV-MCP-STDIO-01 + DEV-CRED-DIR-01 + DEV-BASEURL-HTTPS-01 registered |
| 5 | 2026-12-11 | v1.5.1 | typecheck, lint, `next build`, **87/87 pytest**, live browser measurement of the command bar at 1280 × 720, packaged-app launch | command-bar release: the top bar's overflow menu becomes a horizontal icon-only command bar ordered by usage with hover labels; the duplicate extraction action set and the competing instruction are removed (GD-04, GD-07); the remaining overflow controls are named per region (GD-05); inspector labels move to 11 px / 600 (GD-06); no new setting; 26 settings / 41 surfaces / 56 matrix rows |
| 6 | 2026-12-11 | v1.5.2 | typecheck, lint, `next build`, **87/87 pytest**, live browser measurement of the rebuilt rail and the Style copy round trip at 1280 × 720, packaged-backend probes | tool-rail release: the rail is rebuilt into three groups — capture, main (Add text, Shape, Add image, Style copy, Position, Lasso tools) and a standalone Line; the shape and lasso families each sit behind one grouped control with a flyout; the rail's "More tools" overflow menu is deleted (GD-05 closed in full, GD-10); a new Style copy eyedropper applies one layer's look to another (GD-11); no new setting; 26 settings / 44 surfaces / 60 matrix rows |

Rollback: source edits are small and localized; known-good installers `LayerCraft-Setup-0.9.0-x64.exe` and `LayerCraft-Setup-0.9.1-x64.exe` remain in `electron/dist/`. The v1.5.2 installer is `electron/dist-v1.5.2/AiMagicGrab-Setup-1.5.2-x64.exe`; v1.5.1 is kept in `electron/dist-v1.5.1/` and v1.5.0 in `electron/dist-v1.5.0/`. No production settings or personal files were changed.

## In scope (baseline 2 revalidation)

- **Carried from baseline 1:** browser Preferences (accessibility, tool shortcuts, editor defaults, export format, canvas grid, print guides, book-spine parameters, config import/export/reset); export configuration and the pre-flight gate; project-scoped operational settings (`dilationRadius`, `inpaintMode`, object blend/tone); backend environment configuration in `backend/app/config.py` and `.env.example`; Electron and CLI runtime configuration; lifecycle (localStorage persistence, import normalization, reset).
- **Added since baseline 1 (inventoried and contracted this pass):** post-v0.9.1 Preferences surfaces (Workspace Theme, transparency grid checkbox, rulers, toolbar layouts); AI Assistant settings (`ai-settings.json`) and MCP server settings (`mcp-settings.json`); backend offline-engine flag; detection provider family (`yolo` / `none` / `groundingdino` / `groundingdino_local`) with YOLO and Grounding DINO parameters; cast-shadow preservation settings; `/api/health` provider reporting.
- **Defect scope:** every advertised control must have a real consumer (G2). Two inert controls were found and fixed this pass.

## Out of scope / blocked

- Deployed production values, real provider credentials, live third-party APIs, and non-Windows platforms: no authorized runtime access. Marked blocked or source-derived only.
- Unbounded environment variables not declared in `Settings`; not invented.
- Binary asset `frontend/src/app/icon.png`.
- Live AI provider quality/semantics; only provider selection, persistence, redaction and fallback behavior are considered.
- Real Grounding DINO / SAM 2 / OCR / FLUX model-weight validation (credentials or weights unavailable) — recorded as `unknowns` in the catalog, not as passes.
- Implementing dark/canva theme palettes (design decision, not configuration work).

## Assumption requiring confirmation

The skill was invoked as a continuation without naming a feature. Work proceeded on the highest-value confirmed configuration defects from this pass's revalidation: the two inert Preferences controls (theme, transparency grid). All other settings were inventoried and contracted; behavior was changed only where G2 required it.
