# Phase 3 — UI SDK pilot in `cire/host` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `cire/host`'s `ColorPicker` and `CommandPalette` run on `@ui-sdk/solid`, look and behave as before, and the pull request records the bundle cost and a recommendation.

**Architecture:** Replace the Kobalte parts inside the two owned component files with UI SDK's ready-made `color-picker` and `command` parts, styled with Tailwind on UI SDK's `data-*` attributes and CSS variables through the existing `--ui-*` tokens. Public props stay, so callers do not change.

**Tech Stack:** `@ui-sdk/solid` and `@ui-sdk/core` 0.1.0-beta.24 (or the latest beta at build time), Solid 2, Astro 7, Tailwind v4.

**Spec:** `docs/superpowers/specs/2026-12-07-solid-2-ui-sdk-design.md` (§Phase 3, §Decisions) — issue #2714

## Global Constraints

- Depends on phase 2 merged: `cire/host` on Solid 2.
- `@import "@ui-sdk/core/layer.css";` above `@import "tailwindcss";` in `cire/host/src/styles/global.css`; never import `@ui-sdk/core/web.css`.
- `optimizeDeps: { exclude: ["@ui-sdk/core"] }` in `cire/host`'s Vite config (inside `astro.config.mjs`).
- `ColorPicker`'s default-export props (`cire/host/src/components/ColorPicker.tsx:109`) and `CommandPalette`'s (`CommandPalette.tsx:59`) are unchanged; no caller edits (`DatePicker`, `EventsEditor`, `OrganiserApp`, `PaletteField`).
- Colours only through `--ui-*` tokens; `DESIGN.md` at `cire/host/DESIGN.md` governs the look — the `design-system` skill first.
- CSP unchanged: `cire/host/public/_headers` already allows the CSS UI SDK adds.
- Bundle: `cire/host` back under the budget it had before phase 2's raise (`477404`, measured `465704` on 2026-12-07), or the decision record says why not.

## Review Focus

1. Keyboard: `CommandPalette` opens on its shortcut (`src/lib/command-shortcut.ts`), arrows move, Enter runs, Escape closes and returns focus to where it was.
2. A colour typed as hex in `ColorPicker` round-trips to the same value the old component emitted (the tests in `tests/components/ColorPicker.test.tsx` pin the format).
3. The palette and picker open above sticky headers and dialogs (top layer), and inside an existing `Modal` (native `<dialog>`), without being clipped.
4. Right-to-left and reduced motion: open/close transitions sit on `data-starting-style`/`data-ending-style` with `motion-reduce:transition-none`.
5. The readable-gold contrast check (`tests/styles/readable-gold.browser.test.tsx`) still passes on the new parts.

---

### Task 1: Setup and `ColorPicker` on UI SDK

**Files:**
- Modify: `cire/host/package.json`, `cire/host/astro.config.mjs`, `cire/host/src/styles/global.css`, `cire/host/src/components/ColorPicker.tsx`
- Test: `cire/host/tests/components/ColorPicker.test.tsx` (keep), `tools/e2e/tests/flows/cire-color-picker.flow.ts` (create)

- [ ] **Step 1:** Record baseline: `bun run --cwd cire/host build`, save each island chunk's gzip size (the chunk holding `ColorPicker`, the one holding `CommandPalette`, total) to `NEW-FEAT.md`; take screenshots of both widgets open, light and dark.
- [ ] **Step 2:** Write the E2E flow: open the picker from the palette field, set hex `#C9A54B`, close with Escape, assert the field shows `#C9A54B` and focus is on the trigger; save trace + screenshot. Run it on the Kobalte version — PASS (it pins today's behaviour).
- [ ] **Step 3:** Add packages (`bun add @ui-sdk/solid @ui-sdk/core --cwd cire/host`), layer import, `optimizeDeps`.
- [ ] **Step 4:** Rebuild `ColorPicker.tsx` on `@ui-sdk/solid/color-picker`; drop its `@kobalte/core` imports.
- [ ] **Step 5:** `test:run`, `test:browser`, the new flow, `test:mutation --changed` — all green; screenshots match Step 1's by eye, side by side in `NEW-FEAT.md`.
- [ ] **Step 6:** Commit.

### Task 2: `CommandPalette` on UI SDK

**Files:**
- Modify: `cire/host/src/components/CommandPalette.tsx`
- Test: `cire/host/tests/components/CommandPalette.test.tsx`, `CommandPalette.browser.test.tsx` (keep); `tools/e2e/tests/flows/cire-command-palette.flow.ts` (create)

- [ ] **Step 1:** Write the E2E flow for Review Focus 1 (shortcut, arrows, Enter runs the chosen command, Escape returns focus); run on the old version — PASS.
- [ ] **Step 2:** Rebuild on `@ui-sdk/solid/command`; keep the `Command` interface (`CommandPalette.tsx:24`).
- [ ] **Step 3:** Unit, browser, E2E and mutation runs green; screenshots side by side.
- [ ] **Step 4:** Commit.

### Task 3: Measure, restore budget, record the decision

**Files:**
- Modify: `scripts/bundle-size-budgets.txt` (restore `cire/host` if under)
- Create: `wiki/decisions/ui-sdk-pilot.md`

- [ ] **Step 1:** Same build command as Task 1 Step 1; table of before/after gzip per chunk and total.
- [ ] **Step 2:** If total ≤ 477404, restore the `cire/host` budget line and its comment to the pre-phase-2 values.
- [ ] **Step 3:** `write-wiki`, then the decision record: what was measured, the table, behaviour notes, and a recommendation on rolling UI SDK out to `@shared/ui` (adopt / wait for GA / drop) with the reason; link it from `wiki/index.md` and `wiki/shared/component-library.md`.
- [ ] **Step 4:** Changeset for `@cire/host`; commit.
