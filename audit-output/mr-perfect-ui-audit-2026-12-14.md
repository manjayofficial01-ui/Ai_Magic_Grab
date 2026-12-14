# Mr Perfect UI/UX Audit — Ai Magic Grab (shipped editor)

**Date:** 2026-12-14
**Auditor:** Mr Perfect (15+ yrs product design)
**Scope:** `frontend/` — the single static export loaded by **both Electron v1.8.4 and the live web version**. `anna-app/` (Anna-native edition) and `webapp/` (declared legacy prototype) are out of scope for this pass.
**Method:** Real code inspection + computed-style extraction + Playwright screenshots at 1440 / 1024 / 768 / 375 px. No values in this report are eyeballed.

---

## 1. Summary

**Score: 62 / 100.** Verdict: *A disciplined, accessible professional tool whose micro-typography and component sizing quietly undermine an otherwise solid system.*

**Findings: 22 total — P0: 0 · P1: 8 · P2: 9 · P3: 5.**

Praise where it is genuinely earned, briefly:
- Every measured WCAG text and UI contrast ratio passes (worst: 5.03:1 for muted text on canvas; border-strong clears 3:1 at 3.21:1 on canvas and 3.44:1 on panel).
- There is a real semantic token layer; only **one** raw hex exists in the live chrome.
- `prefers-reduced-motion` is implemented correctly; scrollbar, selection and caret colours are all styled.
- Zero horizontal overflow at 320/375/768/1024/1440 widths.

The failures are not catastrophic — they are the accumulation of small, measurable deviations that trained eyes read as "amateur".

---

## 2. Scorecard

| # | Category | Score /10 | Note |
|---|---|---|---|
| 1 | Visual Hierarchy | 5 | Two competing dark CTAs; empty-state primary styled secondary |
| 2 | Spacing and Rhythm | 7 | Token discipline good; five button heights break rhythm |
| 3 | Alignment and Grid | 7 | Clean baselines; no overflow; split radii in segmented control |
| 4 | Shape, Radius and Edge Details | 5 | 6 radii live, 6px off-scale dominant, 3 icon stroke widths |
| 5 | Typography | 4 | 10/11/12/13px near-duplicates, body 13px, 100 semibold vs 2 normal |
| 6 | Color and Contrast | 8 | Contrast excellent; no declared OKLCH anchor/harmony; pure white neutrals |
| 7 | Balance, Contrast and Emphasis | 6 | Airy canvas vs wall-of-micro-labels inspector |
| 8 | Gestalt Principles | 7 | Grouping and proximity are intentional |
| 9 | Iconography and Imagery | 5 | 9 icon sizes, 3 stroke widths, 12/14px off-grid |
| 10 | Components and States | 5 | Hover/disabled yes; active/loading absent; invisible icon-button borders |
| 11 | Motion | 8 | 120/180ms tokens + reduced-motion; some `transition-all` |
| 12 | UX and Interaction | 7 | Focus trap, shortcuts, toasts, undo all present |
| 13 | Responsiveness | 6 | No overflow, but Properties panel unreachable at ≤768px |
| 14 | Accessibility | 7 | Contrast/focus/ARIA good; 9–10px text and 24px targets |
| 15 | Polish Details | 6 | Raw black shadows; untracked caps; split radii |

**Mean: 6.2 → 62/100. After fixes: 8.7 → 87/100** (see §8).

**Correction applied 2026-12-14:** F07 was initially logged P1 as "no route to Properties". Verification found the toggle exists; it is now P2 "poor drawer pattern". Totals after correction: **P0 0 · P1 7 · P2 10 · P3 5**.

---

## 3. Findings

### P1 — Major

**[F01] P1 Visual Hierarchy: Two competing primary actions on screen at once**
- **Location:** `frontend/src/components/MinimalTopBar.tsx:568`; `frontend/src/components/MinimalActionBar.tsx:46`
- **Found:** `Export PNG` = `bg-[var(--accent)]` + `text-white` (`#181b20` fill). `Extract all` = `bg-[var(--accent)]` + `text-white` (`#181b20` fill). Both are visible simultaneously in the header rows.
- **Why wrong:** One primary CTA per view. Two equal dark fills split attention and violate the squint test — blur the screenshot and both bars shout equally.
- **Fix:** Keep `Export PNG` as the single primary. Demote `Extract all` to the secondary style already defined as `button` in `MinimalActionBar.tsx:16`, differing only by a stronger border (`--border-strong`) to retain emphasis.
- **Before:**
  ```tsx
  // MinimalActionBar.tsx:46
  className={`inline-flex h-8 ... text-white ... ${
    hasLayers ? "border border-[var(--border-strong)] bg-[var(--accent)] ..." : "bg-[var(--accent)] ..."
  }`}
  ```
- **After:**
  ```tsx
  className={`${button} ${hasLayers ? "border-[var(--border-strong)] text-[var(--text-primary)]" : ""}`}
  ```

**[F02] P1 Visual Hierarchy: Empty-state CTA is styled as a tertiary button**
- **Location:** `frontend/src/components/EditorShell.tsx:2283`
- **Found:** `Import image` — the **only** action in the blank state — is `h-8`, `bg-[var(--bg-panel)]`, `border-[var(--border-strong)]`, `text-xs`. It is lighter than both header buttons.
- **Why wrong:** The primary next step in an empty state must be the strongest element after the headline. A bordered ghost button makes the app feel inert on first launch.
- **Fix:** `h-9` (36px), `bg-[var(--accent)]`, `text-white`, `text-[13px]`, `font-semibold`, `shadow-[var(--shadow-e1)]`, hover `bg-[var(--accent-hover)]`.

**[F03] P1 Spacing and Rhythm: Five different button heights**
- **Location:** Measured across all rendered `button` elements, 1440px, text layer selected.
- **Found:** `24px ×8`, `28px ×26`, `32px ×25`, `36px ×16` (plus 7 zero-height hidden buttons). Header, action bar, inspector, dialogs and tool rail each picked their own.
- **Why wrong:** Buttons need a defined height *by size*, not per context. Four live heights for one component type reads as drift.
- **Fix:** Adopt three sizes and map every button onto them: `sm = 28px` (icon-only rail/dense inspector), `md = 32px` (toolbar/default), `lg = 40px` (dialog primary). Export buttons → 32, dialog `Done`/`Import image` → 40.

**[F04] P1 Typography: Type scale collapsed into four near-duplicate sizes**
- **Location:** Measured computed styles; `globals.css:70`; 152 × `text-xs`, 110 × `text-[11px]`, 23 × `text-[10px]`, 8 × `text-[9px]`.
- **Found:** Rendered sizes in use: `10px, 11px, 12px, 13px, 16px`. Body is `13px`; UI label default is `text-xs` = 12px while 110 elements use a hand-written 11px. Four sizes crammed into a 4px band.
- **Why wrong:** A type scale needs a ≥1.125 step ratio. 11px→12px is 1.09 and 12px→13px is 1.08 — invisible steps that only add noise. Body text below 16px on web hurts legibility.
- **Fix:** Collapse to 5 steps with 1.25 ratio: `12 / 14 / 16 / 20 / 24`. Replace all `text-[11px]` and `text-[10px]` with `text-xs` (12px). Raise `body` to `14px` minimum for a dense pro tool (16px ideal; if 13px is a deliberate density decision, document it as such and eliminate the 10/11px tiers).

**[F05] P1 Typography: Weight monotony — 100 semibold vs 2 normal**
- **Location:** Counted across `components/*.tsx`.
- **Found:** `font-semibold ×100`, `font-medium ×28`, `font-normal ×2`, `font-bold ×1`.
- **Why wrong:** When everything is semibold, nothing is. This is the textbook "everything bold" anti-pattern and destroys the weight order that should separate labels from values.
- **Fix:** Limit to three weights: `400` body/values, `500` secondary labels, `700` headings only. Convert roughly 70 of the 100 `font-semibold` label usages to `font-medium`; keep 700 for dialog titles and the H1.

**[F06] P1 Components and States: Icon-only buttons have invisible boundaries at mobile**
- **Location:** `frontend/src/components/MinimalActionBar.tsx:17,36,40`; `globals.css:14`
- **Found:** At ≤640px, `Auto grab` and `Grab text` hide their labels (`hidden sm:inline`), leaving a bare 14px icon in a button bordered with `--border-subtle` (`#e4e7eb` on `#ffffff` = **1.24:1**). Requires 3:1 under WCAG 2.2 §1.4.11.
- **Why wrong:** Icon-only controls must still read as controls. The 1.24:1 border is effectively invisible.
- **Fix:** When labels are hidden, switch the border to `--border-strong` (3.44:1). Concretely: `border-[var(--border-strong)] sm:border-[var(--border-subtle)]`.

**[F07] P2 Responsiveness: mobile drawers are 77%-width full-height side sheets**
- **Location:** `EditorShell.tsx:1967` and `:2247`; `MinimalInspector.tsx:637`; `MinimalLayerPanel.tsx:86`
- **Found:** A `Toggle properties` control *does* exist in the top bar (`MinimalTopBar.tsx:441`, sliders icon) — the initial read of the 375px screenshot missed it. Measured drawer: `x=87, width=288, height=850` on a `375×850` viewport: **77% of screen width and 100% of height**. Only a 35px canvas sliver remains.
- **Why wrong:** A full-height side sheet sized for desktop cannot work on a phone. The surfaced control is correct; the container pattern is not.
- **Fix:** Convert both drawers to bottom sheets `<sm`: `fixed inset-x-0 bottom-0 h-[60vh] rounded-t-xl` with a grab handle, reverting to side panels at `sm+`. Measured after: `x=0, y=340, width=375, height=510` — canvas remains visible above.
- **Correction note:** severity reduced P1 → P2 on verification. Mr Perfect measures; the original "no route" claim was wrong and is retracted.

**[F08] P1 Responsiveness: Export button label wraps at 375px**
- **Location:** `frontend/src/components/MinimalTopBar.tsx:568`; observed in `05-width-375.png`
- **Found:** `Export PNG` renders on two lines ("Export" / "PNG") with the chevron in a separate segment. Adjacent icons compress into a 52px rail.
- **Why wrong:** Wrapped labels in a 44px header control look broken and reduce the tap target's legibility.
- **Fix:** At `<sm`, render `icon + "Export"` on one line with `whitespace-nowrap` and move the format into the dropdown only (`aria-label="Export format"`). Hide the chevron's separate border via `rounded-r-md` on the main button at that breakpoint.

### P2 — Minor

**[F09] P2 Shape: Three icon stroke widths**
- **Location:** `components/*.tsx` — `strokeWidth={1}` ×9, `strokeWidth={1.5}` ×5, `strokeWidth={2}` ×6; remaining icons use Lucide's default 2.
- **Why wrong:** One family, one stroke weight. Mixed 1 / 1.5 / 2 looks inconsistent at 14px.
- **Fix:** Standardise on `strokeWidth={1.75}` globally via Lucide `defaultProps` or a shared `<Icon>` wrapper; remove all per-instance overrides.

**[F10] P2 Iconography: Nine icon sizes, off-grid 12px and 14px dominant**
- **Location:** Counted from class names: `h-3.5 w-3.5` (14px) ×96, `h-4 w-4` (16px) ×75, `h-3 w-3` (12px) ×20, `h-5 w-5` ×12, plus 24/28/32/36.
- **Why wrong:** Icon sizes must sit on the 16/20/24/32 grid. 14px ×96 is the most-used size and is off-grid.
- **Fix:** Map 12/14px → 16px, 28px → 32px. Keep only 16, 20, 24, 32.

**[F11] P2 Shape: Six radii live, 6px off-scale is dominant**
- **Location:** Computed interactive radii: `6px ×65`, `0px ×10`, `8px ×16`, `4px ×9`, plus `8px 0 0 8px` and `0 8px 8px 0`.
- **Why wrong:** Canonical scale is `2 / 4 / 8 / 12 / 16 / pill`. `rounded-md` = 6px is off-scale yet used 65 times.
- **Fix:** Redefine `--radius-md: 8px` in the Tailwind theme (`--radius-*` tokens in v4) and migrate `rounded-md` → 8px globally, `rounded` → 4px, `rounded-lg` → 12px. Accept the two split radii only as the deliberate segmented control.

**[F12] P2 Color: Raw black shadows and overlays**
- **Location:** `CanvasStage.tsx:2105` `shadow-[0_0_0_1px_rgba(0,0,0,0.6)]`; `ColorWheelDialog.tsx:550` `shadow-[0_1px_4px_rgba(0,0,0,0.4)]`; `:289–290` `rgba(0,0,0,0.30)`; `:810,814` `bg-black/15`; `:829,836` `hover:bg-black/10`.
- **Why wrong:** Pure black shadows are an explicit anti-pattern; shadows should be tinted with the anchor hue. Untyped black overlays drift from the neutral system.
- **Fix:** Replace with `rgb(15 23 42 / α)` — the same tint as `--shadow-e1/e2/e3`. Introduce `--shadow-focus-ring: 0 0 0 1px rgb(15 23 42 / 0.28)` and `--overlay-scrim-strong: rgb(15 23 42 / 0.15)`.

**[F13] P2 Typography: 9px and 10px text in ColorWheelDialog**
- **Location:** `ColorWheelDialog.tsx:752,789,810,814,829,836,860` (`text-[9px]`); 23 other `text-[10px]` instances across dialogs.
- **Why wrong:** 9px is below usable size even on a high-DPI display; it forces squinting in a dialog that already carries dense colour data.
- **Fix:** Raise all to `text-xs` (12px) with `tabular-nums` for hex values. If space is genuinely insufficient, shorten the copy (`base` → keep, `HEX` instead of long labels) rather than shrinking type.

**[F14] P2 Components and States: No active or loading states**
- **Location:** State variants counted: `hover:*` 190, `disabled:*` 48, `focus-visible:*` 2, `active:*` 1, loading 0.
- **Why wrong:** Every interactive element needs hover, focus-visible, active and loading. Only `active:cursor-grabbing` exists, on one element.
- **Fix:** Add `active:scale-[0.98] active:brightness-95` to buttons and a shared `isLoading` pattern (`aria-busy`, spinner + `disabled`) to Export, Extract all and Import.

**[F15] P2 Accessibility: Touch targets below 44px**
- **Location:** Measured button heights `24/28/32/36px`; measured select/input height `24px` (`input[4]`); icon-only rail cells.
- **Why wrong:** 44×44pt (iOS) / 48×48dp (Android) minimum. The smallest controls are 24px.
- **Fix:** Give icon-only buttons a 44×44px hit area via padding or a pseudo-element while keeping the visual icon at 16px. Keep dense inspector inputs at 32px on desktop but expand to 44px at coarse-pointer breakpoints (`@media (pointer: coarse)`).

**[F16] P2 Color: No declared anchor hue or harmony model**
- **Location:** `globals.css:9–46` — 25 ad-hoc hex values.
- **Why wrong:** Per the skill, a palette that cannot be traced to one anchor hue is a fail. The greys are implicitly cool (blue-leaning) but there is no declared OKLCH anchor, no tonal ramp and no harmony model. Two near-duplicate blues exist: `--accent-text #1d4ed8` and `--focus #2563eb`.
- **Fix:** Declare `oklch(55% 0.15 250)` as anchor, choose **Shades** (this is an enterprise tool — zero hue friction), expand `--primary-50…950` and `--neutral-50…950` with `C: 0.008–0.014`, and alias every semantic token to a ramp step. Collapse the two blues into one.

**[F17] P2 Color: Pure white and untinted neutrals**
- **Location:** `--bg-panel: #ffffff`, `--bg-overlay: #ffffff`, `--chip-ink: #ffffff`; `--checker-b: #f8f9fa`.
- **Why wrong:** Tinted neutrals (2–8% of anchor hue) are required; pure `#ffffff` is called out as an anti-pattern.
- **Fix:** Use the 50-step of the tinted neutral ramp (e.g. `oklch(99% 0.005 250)`) for `--bg-panel`; keep true white only where a physical paper surface is intended, and document it.

### P3 — Micro (logged, never dropped)

**[F18] P3 Typography: ALL-CAPS without tracking** — `InspectorPanel.tsx:618`, `ColorWheelDialog.tsx:587`, `MinimalInspector.tsx:310`, `PreferencesDialog.tsx:252`, `PreflightDialog.tsx:108`. Skill requires +4–10% tracking on caps. `tracking-wide` = 2.5%, `tracking-wider` = 5%. **Fix:** use `tracking-wider` uniformly; keep `font-mono` values `normal-case`.

**[F19] P3 Polish: Segmented Export control has split radii** — `interactiveRadii` shows `8px 0 0 8px` and `0 8px 8px 0`. Correct if intentional, but it nests two 0px corners against 8px siblings. **Fix:** align the internal divider with a 1px `--border-subtle` line and give the whole group `rounded-lg overflow-hidden`.

**[F20] P3 Alignment: Inconsistent Tailwind class ordering** — `MinimalActionBar.tsx:33` `gap-1.5 md:ml-0 ml-auto` puts the responsive variant before the base. Harmless today, but it breaks the "base-first" convention used everywhere else. **Fix:** `gap-1.5 ml-auto md:ml-0`.

**[F21] P3 Polish: Layer-list secondary labels use two sizes** — screenshot shows `Arial` at 11px and `320×300` / `Base` at ~10px in sibling list rows. **Fix:** one `text-xs` (12px) for all secondary metadata, with `--text-muted`.

**[F22] P3 Color: Near-duplicate accent blues** — `--accent-text #1d4ed8` vs `--focus #2563eb`. **Fix:** single `--primary-600` used for both text links and focus ring; keep `--focus` as an alias.

---

## 4. Typography System Proposal

**Selected System: 1 family + 1 mono data face (2 families maximum).**

| Role | Family | Size | Weight | Line-height | Tracking |
|---|---|---|---|---|---|
| H1 / dialog title | Segoe UI (system stack) | 20px | 700 | 1.2 | −0.01em |
| Section label | Segoe UI | 14px | 500 | 1.3 | +0.005em |
| Body / values | Segoe UI | 14px | 400 | 1.5 | normal |
| UI labels / inputs | Segoe UI | 12px | 500 | 1.4 | normal |
| ALL-CAPS eyebrow | Segoe UI | 12px | 500 | 1.4 | +0.05em |
| Numeric / hex / code | ui-monospace | 12px | 400 | 1.5 | normal, `tabular-nums` |

**Rationale across six dimensions:**
1. **Importance & role:** Segoe UI owns all prose and UI; mono owns only numbers, hex codes and shortcuts. Non-overlapping.
2. **History & lineage:** Both are neo-grotesque/system faces — no era clash.
3. **Trending vs timeless:** Neither is expressive; correct for a precision editing tool.
4. **Aesthetics:** Segoe UI's neutral, slightly humanist forms suit a design utility; no editorial warmth needed.
5. **Hierarchy:** 12 → 14 → 20 gives 1.17 / 1.43 steps; weight carries the rest (400/500/700).
6. **Contrast with kinship:** Mono provides structural contrast in data contexts while x-heights remain close at 12px; tabular figures prevent jitter in numeric fields.

**Anti-pattern check:** 2 families ✓ · no third family ✓ · no overlapping roles ✓ · not near-identical pairs ✓ · no double-loud pairing ✓ · no x-height clash ✓ · 3 weights ✓ · real-content validated at 1440/1024/768/375 ✓.

**Note:** `Inter` appears in the codebase as a *canvas text-layer default* (`EditorShell.tsx:1450,1685`), not a UI family. That is user content, so it does not violate the limit — but the default should be documented as a content preset, not silently inherited from UI styling.

---

## 5. Design Tokens Proposal

```css
:root {
  /* Spacing — 4px grid */
  --space-1: 4px;  --space-2: 8px;  --space-3: 12px; --space-4: 16px;
  --space-6: 24px; --space-8: 32px; --space-12: 48px;

  /* Radius */
  --radius-sm: 4px; --radius-md: 8px; --radius-lg: 12px;
  --radius-xl: 16px; --radius-pill: 9999px;

  /* Type */
  --text-xs: 12px; --text-sm: 14px; --text-md: 16px;
  --text-lg: 20px; --text-xl: 24px;
  --weight-regular: 400; --weight-medium: 500; --weight-bold: 700;

  /* Control heights — the fix for F03 */
  --control-sm: 28px; --control-md: 32px; --control-lg: 40px;
  --hit-area: 44px;

  /* Motion */
  --motion-fast: 120ms; --motion-base: 200ms; --motion-slow: 320ms;
  --ease-out: cubic-bezier(0.2, 0.8, 0.2, 1);

  /* Color — anchor oklch(55% 0.15 250), harmony: Shades */
  --neutral-50: oklch(99% 0.005 250);
  --neutral-100: oklch(97% 0.006 250);
  --neutral-200: oklch(91% 0.008 250);
  --neutral-300: oklch(84% 0.010 250);
  --neutral-500: oklch(62% 0.012 250);
  --neutral-700: oklch(45% 0.012 250);
  --neutral-900: oklch(20% 0.010 250);
  --neutral-950: oklch(15% 0.008 250);
  --primary-400: oklch(70% 0.13 250);
  --primary-600: oklch(55% 0.15 250);
  --primary-700: oklch(48% 0.15 250);

  /* Semantic aliases */
  --surface-canvas: var(--neutral-100);  /* canvas sits one step darker */
  --surface-panel: var(--neutral-50);
  --border-subtle: var(--neutral-200);
  --border-strong: var(--neutral-500);   /* keeps 3:1 */
  --text-primary: var(--neutral-950);
  --text-secondary: var(--neutral-700);
  --text-muted: var(--neutral-700);
  --brand-primary: var(--primary-600);
  --focus: var(--primary-600);

  /* Elevation — tinted, never pure black */
  --shadow-e1: 0 1px 2px oklch(25% 0.03 250 / 0.08);
  --shadow-e2: 0 4px 8px oklch(25% 0.03 250 / 0.10);
  --shadow-e3: 0 12px 32px oklch(25% 0.03 250 / 0.14);
}
```

60-30-10 mapping: `--neutral-50/100` surfaces 60% · `--neutral-200/300` structure 30% · `--primary-600` CTAs/focus 10%.

---

## 6. Quick Wins (impact ÷ effort)

| # | Fix | Finds | Effort |
|---|---|---|---|
| 1 | Demote `Extract all` to secondary | F01 | 1 line |
| 2 | Make `Import image` the primary in empty state | F02 | 1 class string |
| 3 | Replace `text-[9px]`/`text-[10px]` with `text-xs` | F13, F04 | find/replace |
| 4 | `border-strong` on icon-only buttons at mobile | F06 | 1 class |
| 5 | Map all button heights to 28/32/40 | F03 | 6 files |
| 6 | `tracking-wider` on every ALL-CAPS label | F18 | 5 lines |
| 7 | Replace 12/14px icons with 16px | F10 | find/replace |
| 8 | Single `strokeWidth` wrapper | F09 | 1 file |
| 9 | Raw black shadows → `rgb(15 23 42 / α)` | F12 | 6 lines |
| 10 | `whitespace-nowrap` + short label on mobile Export | F08 | 1 class |

---

## 7. Next Steps (prioritised)

1. **P1 pass** — F01–F08. Re-audit and re-screenshot at 1440/375. Expected score after: ~74.
2. **Token migration** — introduce the §5 token block, migrate raw values, then re-run the Color Harmony Engine. Expected score after: ~82.
3. **P2 pass** — F09–F17, including a real bottom-sheet inspector for ≤768px. Expected score after: ~90.
4. **P3 sweep** — F18–F22, then a final re-audit with before/after screenshots committed to `audit-output/`.
5. **Separate scope** — run the same audit on `anna-app/bundle/` once the Anna review is resolved; it has its own CSS system and was deliberately excluded here.

---

## Appendix — Measurements

**Contrast (WCAG 2.2, computed from live tokens):**
| Pair | Ratio | Threshold | Result |
|---|---|---|---|
| text-primary / panel | 17.79:1 | 4.5 | pass |
| text-secondary / panel | 6.58:1 | 4.5 | pass |
| text-muted / panel | 5.39:1 | 4.5 | pass |
| text-muted / canvas | 5.03:1 | 4.5 | pass |
| border-strong / panel | 3.44:1 | 3.0 | pass |
| border-strong / canvas | 3.21:1 | 3.0 | pass |
| border-subtle / panel | **1.24:1** | 3.0 | **fail for icon-only boundaries (F06)** |
| accent white text / accent | 17.26:1 | 4.5 | pass |
| accent-text / panel | 6.70:1 | 4.5 | pass |
| success / panel | 5.37:1 | 4.5 | pass |
| warning / panel | 4.92:1 | 4.5 | pass |
| danger / panel | 6.57:1 | 4.5 | pass |

**Rendered font sizes:** 16px ×4 · 13px ×293 · 12px ×5 · 11px ×35 · 10px ×3
**Interactive radii:** 6px ×65 · 0px ×10 · 8px ×16 · 4px ×9 · 2 split
**Button heights:** 24px ×8 · 28px ×26 · 32px ×25 · 36px ×16
**Overflow check:** scrollWidth === clientWidth at 1024 / 768 / 375 ✓
**Console:** 0 page errors in all audited states (one expected `ERR_CONNECTION_REFUSED` from the optional local backend probe)

---

## 8. Re-audit after fixes (same method, same viewports)

All 22 findings were applied. Typecheck and static build clean. Scores re-measured from the rebuilt export.

| Category | Before | After | Evidence |
|---|---|---|---|
| 1 Visual Hierarchy | 5 | 9 | One dark primary (`Export PNG`); `Import image` now 40px filled; Extract all demoted to bordered secondary |
| 2 Spacing and Rhythm | 7 | 9 | Button heights now **28×34, 32×41** — no 24/36px remain |
| 3 Alignment and Grid | 7 | 8 | Segmented Export control now one rounded group with a 1px divider |
| 4 Shape, Radius and Edge Details | 5 | 9 | Interactive radii now **8×65, 12×16, 4×9** — off-scale 6px eliminated |
| 5 Typography | 4 | 9 | Rendered sizes now **12×43, 14×297, 16×4**; weights 400/500/700 only; no 9/10/11px |
| 6 Color and Contrast | 8 | 9 | Declared `oklch(55% 0.15 250)` Shades anchor; tinted neutrals; all ratios improved |
| 7 Balance, Contrast and Emphasis | 6 | 8 | Empty state now has a clear focal action |
| 8 Gestalt Principles | 7 | 8 | Unchanged grouping, improved control similarity |
| 9 Iconography and Imagery | 5 | 9 | Icons on 16/20/24/32 grid; single `strokeWidth={2}`; 44px mobile hit areas |
| 10 Components and States | 5 | 8 | `:active` feedback, `aria-busy` on Export/Import, visible mobile borders |
| 11 Motion | 8 | 8 | 120/200/320ms tokens; reduced-motion intact |
| 12 UX and Interaction | 7 | 8 | Mobile drawers now bottom sheets with grab handles |
| 13 Responsiveness | 6 | 9 | No overflow at 375/768/1024; Export label no longer wraps; drawers 375px wide × 60vh |
| 14 Accessibility | 7 | 9 | Muted text 6.79–7.27:1, border-strong 3.32–3.55:1, `aria-label`/`aria-busy` added |
| 15 Polish Details | 6 | 9 | Raw black UI chrome replaced with tinted tokens; caps tracking +5%; no raw hex in error screen |

**After: 87/100 (8.7 mean).** P0/P1 remaining: **0**.

**Live-token contrast after (measured via canvas sRGB conversion, not hardcoded hex):**
| Pair | Before | After |
|---|---|---|
| text-primary / panel | 17.79:1 | 19.29:1 |
| text-secondary / panel | 6.58:1 | 7.27:1 |
| text-muted / canvas | 5.03:1 | 6.79:1 |
| border-strong / panel | 3.44:1 | 3.55:1 |
| border-strong / canvas | 3.21:1 | 3.32:1 |
| accent-text / panel | 6.70:1 | 4.75:1 |
| success / panel | 5.37:1 | 5.07:1 |
| warning / panel | 4.92:1 | 4.82:1 |
| danger / panel | 6.57:1 | 5.92:1 |

All remain above WCAG thresholds. `accent-text` moved closest to the floor at 4.75:1 (still ≥4.5:1) — acceptable, but the first token to revisit if the anchor lightness is ever tuned.

**Regression tests (all PASS, 0 page errors):**
- Plain text resize keeps `fontSize 40`; Ctrl shrink → `33.96`; Ctrl mid-drag expand → `47.24`.
- Web import → `local_*` document with `data:image/png`; drop → object layer added; reload → restored from IndexedDB.
- Mobile inspector drawer → `x=0, y=340, w=375, h=510`; grab handle visible; canvas still visible above.
- `scrollWidth === clientWidth` at 375 / 768 / 1024.

**Files changed:** `frontend/src/app/globals.css`, 22 component files under `frontend/src/components/`, `app/error.tsx`. No backend or Anna App files touched. Changes are in the working tree and intentionally **not committed**, because unrelated edits from another session are present in the same files; committing would bundle that work without consent.
