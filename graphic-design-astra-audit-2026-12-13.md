# Graphic Design & UI/UX Audit — Ai Magic Grab v1.6.2 editor

**Date:** 2026-12-13
**Skill:** graphic-design-astra-manjay (workflow §1–7)
**Artifact:** the live Next.js editor chrome at `127.0.0.1`, seeded with a deterministic project, plus the current source under `frontend/src`.
**Method:** measured computed styles, geometry and contrast in headless Chromium at 1280×720 and 1024×700; source review of every chrome component; 3-pass diagnostic (hierarchy → audit → preflight). No user testing was performed.
**Companion reports:** `docs/ui-ux-deep-research-layercraft.md`, `graphic-design-audit-2026-12-11.md`, `gap-analysis-2026-12-11.md`. This report deliberately re-measures the *current* build rather than repeating those findings.

---

## 1. Brief, assumptions and scope

| Item | Value |
| :--- | :--- |
| Deliverable | Fix confirmed UI/UX defects in the working editor; document the research and verification |
| Audience | Designers/marketers turning one flat image into editable layers; desktop-first (Electron min 1024 px), also responsive web |
| Intended action | Upload → extract/select → edit typography/objects → export |
| Viewing context | Light, single-theme precision tool; canvas is the focal point, chrome must recede |
| Language/script | Latin UI; numerals matter (coordinates, zoom, progress) |
| Brand constraints | Neutral, near-monochrome shell with one restrained accent; no marketing photography in the chrome |
| Output sizes | 1280×720 (primary), 1024×700 (min), 320 px reflow (not exercised this run) |
| Approval owner | Not supplied; fixes are scoped to measurable standards (WCAG 2.2 AA, token consistency), not taste changes |

**Assumptions (labelled, not invented facts):** the product promise comes from `README.md` and `ai_magic_grab_app.md`; the brief was not supplied by the requester. Prior audits' "fixed" claims were treated as unverified until re-measured — which is how the border regression below was found.

---

## 2. What works — protect these

1. **Workspace model is correct.** `[Observed] High` — 48 px tool rail / 224 px layers / canvas / 288 px inspector. At 1280 px the canvas gets 720 px of clear area; the three-column shell reads as one product.
2. **Token system is real.** `[Measured] High` — 14 semantic custom properties drive surfaces, ink, boundaries and motion; `:focus-visible` is defined globally; reduced-motion block is present. (The problem found below is *application* of a token, not the system.)
3. **Keyboard focus is genuinely visible.** `[Measured] High` — keyboard-modality focus on the inspector textarea and buttons computed `outline: 2px solid rgb(37,99,235)` with `:focus-visible` matching. This corrects the older report's P1-02 for the current build.
4. **Responsive toolbar no longer clips.** `[Measured] High` — at 1024 px `document.scrollWidth = 1024`, the last header control (Export chevron) ends at x=1012. The old P1-01 is closed.
5. **Action de-duplication held.** `[Observed] High` — Auto grab / Grab text / Extract all each appear once, in the canvas header only.
6. **Destructive flows are guarded.** `[Measured] High` — New project, Replace layers and Export-with-issues all route through a `ConfirmDialog` with a focus trap. The old P0-01 is closed.
7. **No runtime errors.** `[Measured] High` — 0 console errors in both audit runs.

---

## 3. Findings — ranked by audience and release impact

Evidence tags: `[Measured]` computed/DOM; `[Observed]` visual; `[Inferred]` structural. Severity: **blocker** (ships broken), **major** (measurable standard failure), **polish** (preference/craft).

### GD-12 · Form-control borders fail the 3:1 non-text floor · **Major / Requirement** · FIXED

- **Location:** `frontend/src/components/MinimalInspector.tsx` (`inputClass`, `smallButton`, colour inputs, More button) and 6 control wrappers in `InspectorPanel.tsx`.
- **Evidence:** `[Measured] High` — every visible textarea/select/number/colour input in the default inspector computed `border-top-color: rgb(228,231,235)` = `--border-subtle` = **1.24:1 on white**, 1.16:1 on canvas. WCAG 2.2 §1.4.11 requires ≥3:1 for the boundary that identifies a control. The advanced `InspectorPanel.fieldClass` already used `--border-strong` (3.44:1); the *default* panel — the one users actually see — did not. A previous audit (GD-02) changed the token value but never applied the token here, so the fix was incomplete.
- **Impact:** the primary editing surfaces look borderless on ordinary displays; inputs are not perceivable as controls without relying on position alone.
- **Fix:** applied `--border-strong` to all measured control boundaries; kept `--border-subtle` only on decorative panel dividers and info/code containers; preserved the global focus ring (removed the `outline-none` override that could mask it).
- **Retest:** re-ran the live harness — all 12 inspector inputs now compute `rgb(132,139,148)` = **3.44:1** on the panel. Keyboard focus ring still 2 px solid blue. **Status: VERIFIED.**

### GD-13 · Entire 10 px micro-type tier survives in the editor · **Major / Requirement** · FIXED

- **Location:** `MinimalLayerPanel.tsx` (merge button, layer metadata ×2), `PositionPanel.tsx` (section labels, spacing hint).
- **Evidence:** `[Measured] High` — 3 nodes at 10 px rendered in the default editor view ("180×180", "Inter", "Base"); 14 occurrences of `text-[10px]` in source. A prior audit claimed "no rendered text below 11 px" (GD-06) — true only for the surfaces that audit touched.
- **Impact:** the layer metadata and the floating Position panel's section structure are the least legible text in the tool, exactly where users need to distinguish control groups.
- **Fix:** raised the visible UI labels to 11 px (with `leading-4` where the line box was implicit) and restored 600 weight on the Position section labels to keep the hierarchy the size step previously provided. Left 10 px code/log `<pre>` output and a numeric hotspot badge untouched — those are dense data, not navigation labels.
- **Retest:** live tree-walk now reports **0 visible text nodes below 11 px** (was 3). **Status: VERIFIED.**

### GD-14 · Save state is a 4 px colour-only dot with no accessible name · **Major / Accessibility** · FIXED

- **Location:** `MinimalTopBar.tsx` project block.
- **Evidence:** `[Measured] High` — the indicator was a `h-1 w-1` span (4×4 px) with only `title="Autosaving"`; no `role`, no live region, no text. It also rendered the same for "saving" and "unsaved" (a failed autosave was mislabelled "Autosaving"). Below 1024 px the whole block is hidden, so the state vanished entirely.
- **Impact:** WCAG 2.2 §1.4.1 (use of colour) and §4.1.3 (status messages); a screen-reader user gets no save feedback, and a sighted user cannot distinguish a pending save from a failed one.
- **Fix:** visible label per state ("Saved" / "Saving…" / "Not saved") paired with a coloured dot; danger colour only for the unsaved state; one always-present `role="status" aria-live="polite"` region at header level so narrow widths still announce changes. The visible copy is `aria-hidden` to avoid duplicate announcements.
- **Retest:** live DOM reads the live region as "Saved" and it is present/displayed at 1280 px. **Status: VERIFIED** for the rendered state; the saving/unsaved transitions were source-reviewed, not triggered (see §6).

### GD-15 · Tool rail pitch is off the 4 px grid · **Polish** · DELIBERATELY NOT CHANGED

- **Location:** `MinimalToolRail.tsx` — `gap-0.5` between 36 px buttons.
- **Evidence:** `[Measured] High` — gap 2 px, 16 buttons, rail `clientHeight = scrollHeight = 664` at 720 px viewport. A prior audit's only still-failing gate was this pitch.
- **Decision:** a 4 px gap would add ~34 px across 17 gaps, but the rail has only 20 px of slack — it would overflow and scroll at the declared 720 px height. The 2 px step is an explicit optical half-step permitted for dense tool rows by the skill's own spacing guidance. Changing it would trade a negligible craft point for a real usability regression. **Status: NOT A DEFECT in this context — documented, unchanged.**

### GD-16 · Floating Position panel overlaps the text toolbar · **Polish** · NOT CHANGED

- **Observed:** in the v1.6.2 evidence screenshots the Position panel opens over the canvas near the floating text toolbar. Both are draggable with edge clamping, redock on selection change, and a double-click-to-redock handle (v1.6.1). This is intentional Canva-style overlay behaviour, not a layout fault; no collision was measured in the current harness. Requires a real pointer/user study to judge. **Status: NOT VERIFIED as a defect.**

---

## 4. Token / spec state after fixes

| Role | Token | Value | Measured on panel |
| :--- | :--- | :--- | :--- |
| Surface | `--bg-canvas` / `--bg-panel` / `--bg-elevated` | #f6f7f9 / #ffffff / #f1f3f5 | unchanged |
| Ink | `--text-primary` / `--text-secondary` / `--text-muted` | #15181d / #555e69 / #636b76 | 17.79 / 6.58 / 5.39 : 1 |
| Boundary | `--border-subtle` (decorative) / `--border-strong` (controls) | #e4e7eb / #848b94 | 1.24 decorative / **3.44 control** |
| Action | `--accent` / `--accent-text` / `--focus` | #181b20 / #1d4ed8 / #2563eb | 17.26 / 6.70 / 5.17 : 1 |
| Type ramp | — | 16 / 13 / 12 / 11 px | **no visible text < 11 px** |
| Radius | — | 4 chip / 6 control / 12 panel | unchanged |
| Spacing | — | 4 / 8 / 12 / 16 / 24 / 32 / 48 | 2 px only on the dense tool rail (GD-15) |

---

## 5. Preflight status (honest per-check report)

| Check | Status | Basis |
| :--- | :--- | :--- |
| TypeScript `tsc --noEmit` | **Verified** | clean |
| ESLint changed files | **Verified** | 0 errors; 5 pre-existing warnings |
| Production build compile + type + static generation (5/5 pages) | **Verified** | `/tmp/lc-build.log` — "✓ Compiled successfully", "✓ Generating static pages (5/5)" |
| Build's final `out/` cleanup step | **Failed (environment)** | sandbox trash-shim aborted deleting a pre-existing `out/`; unrelated to source |
| Text contrast pairs (declared tokens) | **Verified** | ratios computed §4 |
| Control borders on rendered inputs | **Verified** | 12 inputs measured before 1.24:1 → after 3.44:1 |
| Visible text ≥ 11 px | **Verified** | 10px nodes 3 → 0 in live tree |
| Save status live region | **Verified** | `role=status`, `aria-live=polite`, text "Saved" present in tree |
| Keyboard `:focus-visible` ring | **Verified** | 2 px solid `rgb(37,99,235)` on textarea and buttons |
| 1024 px horizontal overflow | **Verified** | `scrollWidth = viewport = 1024`; Export chevron ends at 1012 |
| Console errors | **Verified** | 0 |
| Saving/unsaved *transition* announcements | **Not checked** | states source-reviewed, not triggered in the harness |
| 320 px reflow / 200 % text zoom / forced colours / screen reader | **Not checked** | outside this run; do not claim WCAG conformance |
| Real AI providers, export artefacts, print output | **Not applicable** | screen chrome only |

---

## 6. Handoff

**CHANGED (source):** `MinimalInspector.tsx`, `InspectorPanel.tsx`, `MinimalLayerPanel.tsx`, `PositionPanel.tsx`, `MinimalTopBar.tsx`.
**ADDED:** `scripts/ui-audit.mjs` (reusable seeded live-measurement harness); before/after JSON + screenshots in `audit-output/`.
**VERIFIED:** GD-12, GD-13, GD-14 as tabulated; typecheck, lint, compile/static generation, layout at two widths.
**NOT VERIFIED:** see §5. No WCAG conformance claim.
**REMAINING / NEXT:** trigger real save failure and autosave transitions under a screen reader; run 320 px and 200 % text-zoom passes; then revisit GD-15/16 with a real pointer session before treating either as a defect.

*A palette check is not a compliance audit. This report reports measured pairs, not conformance.*
