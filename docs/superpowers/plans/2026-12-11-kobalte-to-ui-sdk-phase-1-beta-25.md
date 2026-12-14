# Kobalte to UI SDK, phase 1: beta.25 and the pilot follow-ups — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `cire/host` runs on UI SDK `0.1.0-beta.25`, its colour picker works inside a modal `<dialog>` on browsers without the Popover API, its palette closes on one Escape through UI SDK's own hook, and the pilot's decision record says the project now moves off Kobalte.

**Architecture:** One pull request on `cire/host`, `bunfig.toml` and one wiki page. No `@shared/ui` change.

**Tech Stack:** Solid 2, `@ui-sdk/solid` and `@ui-sdk/core` `0.1.0-beta.25`, Vitest browser tier (real Chromium), Bun.

**Spec:** `docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md`

**Issue:** englishstreetventures/osn#2801 (epic #2800). Branch `chore/cire-host-ui-sdk-beta-25`, one pull request, `Closes #2801`, `Part of #2800`.

## Global Constraints

- `@ui-sdk/solid` and `@ui-sdk/core` pinned exact: `"0.1.0-beta.25"`, no caret.
- The owner allowed installing beta.25 inside the three-day soak (2026-12-11). Each name in `minimumReleaseAgeExcludes` carries a `# DROP AFTER <name> <YYYY-MM-DD>` marker dated no more than 30 days out; use `2026-12-14` (the soak clears 2026-12-13T10:26Z).
- `bun install --frozen-lockfile` after the lockfile is written; add or change a dependency with `bun add <pkg>@<version> --exact --cwd cire/host`, never a bare `bun install`. The lockfile diff touches only `@ui-sdk/*` entries.
- `landmines-style/no-comments` is at `error`: no new code comments except `// WARNING:` and `// DEFER:` lines.
- `cire/host/DESIGN.md` §4: the palette keeps its 150 ms fade-up and has no exit animation; menus and pickers close at once.
- Tests live under `cire/host/tests/`. Cire tests are mutation-tested: `bun run --cwd cire/host test:mutation --changed`.
- A changeset for `@cire/host`.
- Solid 2: a write shows only after `flush()`.

## Review Focus

1. The colour picker inside the event drawer on a browser without the Popover API: the panel renders inside the drawer's `<dialog>` and takes a press (Task 2's test).
2. The colour picker outside any dialog (`PaletteField`): `container` stays unset, so UI SDK's default holds (Task 2's second test).
3. The palette with a query typed: one Escape closes it, and the focus goes back to the element focused before ⌘K (Task 3's test).
4. The palette with no query: one Escape closes it (Task 3's test).
5. A picker or palette closed while its entry animation runs leaves in one frame, with or without the `[data-ending-style] *` rule (Task 4).

---

### Task 1: beta.25, with a dated release-age exclude

**Files:**
- Modify: `bunfig.toml` (`minimumReleaseAgeExcludes` and a marker paragraph above it)
- Modify: `cire/host/package.json:44-45`
- Modify: `bun.lock`
- Create: `.changeset/<name>.md` for `@cire/host`

- [ ] **Step 1:** Add `"@ui-sdk/core"` and `"@ui-sdk/solid"` to `minimumReleaseAgeExcludes`, with a paragraph above the array holding `# DROP AFTER @ui-sdk/core 2026-12-14` and `# DROP AFTER @ui-sdk/solid 2026-12-14` and one line on why: the owner's 2026-12-11 instruction to start the Kobalte move on beta.25.
- [ ] **Step 2:** Run `bun scripts/check-release-age-excludes.ts`. Expected: exit 0.
- [ ] **Step 3:** `bun add @ui-sdk/core@0.1.0-beta.25 @ui-sdk/solid@0.1.0-beta.25 --exact --cwd cire/host`. Expected: `cire/host/package.json` shows both at `"0.1.0-beta.25"`; `git diff --stat bun.lock` touches only `@ui-sdk/*` lines.
- [ ] **Step 4:** `bun install --frozen-lockfile`, then `bun run --cwd cire/host typecheck` and `bun run --cwd cire/host test:run`. Expected: both pass (the `HostsPanel.scope.browser.test.tsx:173` failure on macOS is known on `main`, #1646).
- [ ] **Step 5:** Commit.

### Task 2: the colour picker's popover renders inside its dialog

**Files:**
- Modify: `cire/host/src/components/ColorPicker.tsx` (the `<Popover>` at line 142)
- Test: `cire/host/tests/components/ColorPicker.browser.test.tsx`

**Interfaces:**
- Produces: no new export. `ColorPicker` sets `container` on UI SDK's `Popover` to its trigger's nearest `<dialog>` ancestor, or leaves it `undefined`. UI SDK's `Popover` and `PopoverContent` both read `container` (`@ui-sdk/solid` `dist/popover.js`; type `Element | DocumentFragment | null | undefined`, `dist/popup.d.ts`).

- [ ] **Step 1: Write the failing tests.** In `ColorPicker.browser.test.tsx`, a `describe("without the Popover API")` block that removes `HTMLElement.prototype.showPopover` for its tests and restores it after. `@ui-sdk/core`'s `supportsTopLayer()` (`dist/foundation/platform/platform.js`) reads `typeof HTMLElement.prototype.showPopover === "function"` on each call, so removing the method is enough.
  - `it("renders the panel inside the modal dialog that holds the trigger")`: mount `ColorPicker` inside a `<dialog>` opened with `showModal()`, open the picker, assert `panel.closest("dialog") === dialogEl`, and assert a click on a swatch changes the value.
  - `it("leaves the panel where UI SDK puts it when no dialog holds the trigger")`: mount without a dialog, open, assert the panel is in the document and `panel.closest("dialog") === null`.
- [ ] **Step 2:** Run `bun run --cwd cire/host test:browser -- ColorPicker`. Expected: the first test fails (panel under `<body>`).
- [ ] **Step 3:** In `ColorPicker.tsx`, keep a signal of the trigger element's `closest("dialog")`, set when the trigger mounts, and pass it as `container` on `<Popover>`.
- [ ] **Step 4:** Run the same command. Expected: PASS, and the file's earlier tests still pass.
- [ ] **Step 5:** Commit.

### Task 3: the palette closes on the first Escape through `onQueryChange`

**Files:**
- Modify: `cire/host/src/components/CommandPalette.tsx` (`onEscape` at line 180, the `ref` at line 204, `onQueryChange` at line 210)
- Test: `cire/host/tests/components/CommandPalette.browser.test.tsx`

- [ ] **Step 1:** Check the existing tests cover both cases; add whichever is missing:
  - `it("closes on one Escape with a query typed and returns the focus")`: open with ⌘K from a focused button, type `"gu"`, press Escape once, assert the dialog is closed and `document.activeElement` is that button.
  - `it("closes on one Escape with no query")`.
- [ ] **Step 2:** Remove `onEscape` and the capture-phase `ref`. In `onQueryChange`, when the reason is `"escape-key"` (`CommandQueryChangeReason`, `@ui-sdk/core` `dist/components/command/command.d.ts:19`), call `close()`; otherwise `setQuery(next)`. Read the callback's signature from `@ui-sdk/solid`'s `command.d.ts` for where the reason arrives.
- [ ] **Step 3:** Run `bun run --cwd cire/host test:browser -- CommandPalette` and `bun run --cwd cire/host test:run -- CommandPalette`. Expected: PASS. If Escape with no query never reaches `onQueryChange`, keep the dialog's own Escape close for that case and say so in the pull request.
- [ ] **Step 4:** Commit.

### Task 4: drop the exit-transition rule if the tests allow it

**Files:**
- Modify: `cire/host/src/styles/global.css` (`palette-rise` at about line 925, `menu-pop` at about line 1266, and the comments above each that describe the rule)

- [ ] **Step 1:** Remove `&[data-ending-style], &[data-ending-style] * { transition: none; }` from `palette-rise` and `menu-pop`, and the sentences in their block comments that explain it.
- [ ] **Step 2:** Run `bun run --cwd cire/host test:browser -- ColorPicker CommandPalette`. Expected: PASS, including the test that a palette closed during its entry leaves in one frame.
- [ ] **Step 3:** If either fails, restore that utility's rule and record in the pull request which test needs it. Commit either way.

### Task 5: the pilot record says the project moves off Kobalte

**Files:**
- Modify: `wiki/decisions/ui-sdk-pilot.md` (invoke `write-wiki` first)

- [ ] **Step 1:** Replace "The answer is to wait" and the recommendation that follows with the owner's 2026-12-11 decision ("we're moving off of kobalte anyway"), a link to the spec, and the Kobalte baseline table from the spec's §Baseline. Update the beta.24 mentions to beta.25, and the Escape and exit-rule paragraphs to what Tasks 3 and 4 left. Bump `last-reviewed`.
- [ ] **Step 2:** Commit.

### Task 6: gates

- [ ] `bun run --cwd cire/host typecheck`, `bun run lint`, `bun run fmt:check`, `bun run --cwd cire/host test:run`, `bun run --cwd cire/host test:browser`, `bun run --cwd cire/host test:mutation --changed`.
- [ ] `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd cire/host build`, then compare the total with `cire/host`'s line in `scripts/bundle-size-budgets.txt` (595498). Over it: trim first, then ask the owner before raising the line to the measured total.
- [ ] `CLAUDECODE= bun run test:e2e cire-event-details` (the flow that checks the picker in the drawer and the palette's focus).
