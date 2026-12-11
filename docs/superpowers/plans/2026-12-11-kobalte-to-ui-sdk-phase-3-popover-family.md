# Kobalte to UI SDK, phase 3: `@shared/ui` Popover, InfoPopover, Tooltip — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `@shared/ui`'s `Popover`, `InfoPopover` and `Tooltip` are house wrappers on UI SDK, every caller uses them, and `cire/host`'s `popover-open.ts` is gone.

**Architecture:** Three stacked pull requests, one per component, each changing the component, its tests, its lab stories and every caller. The first also brings UI SDK setup to every app that will render one. Each wrapper owns the house classes, the entry motion on `[data-open]`, a `container` prop passed to UI SDK, and the focus rules. The API is free to change; Kobalte's part names and polymorphic `as` props go.

**Tech Stack:** Solid 2, `@ui-sdk/solid` (`popover`, `tooltip`), Tailwind v4, Vitest browser tier, the component lab (`tools/lab`).

**Spec:** `docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md`

**Issue:** englishstreetventures/osn#2803 (epic #2800). Phase 2 (#2802) must have merged.

This plan names the pull requests, files and tests. The phase's session runs `stress-plan` on it against `main` as phase 2 left it; each implementer designs its wrapper's API through `new-feat` (a `designer` hand-off if the look changes).

## Global Constraints

- UI SDK pinned exact at the version on `main`.
- UI SDK setup in each app that renders a UI SDK part: `@import "@ui-sdk/core/layer.css";` above `@import "tailwindcss";`, never `web.css`; `optimizeDeps.exclude: ["@ui-sdk/core"]` in the Vite or Astro `vite` config.
- `@shared/ui` keeps `"@kobalte/core"` in its `package.json` until phase 5; `osn/auth-ui` and each app that renders a wrapper gains `@ui-sdk/solid` and `@ui-sdk/core` at the same exact version (`bun add --exact --cwd <dir>`).
- Each wrapper exposes `container?: Element` and passes it to UI SDK; a caller inside a modal `<dialog>` passes its dialog.
- No look a user would notice changes; lab stories show each wrapper in both themes; screenshots before and after in each pull request.
- `wiki/shared/component-library.md` is updated for each wrapper's API (invoke `write-wiki` first).
- No new bundle budget lines (owner, 2026-12-11). Each pull request quotes the JavaScript total before and after for every app it changes: `musubi/social`, `pulse/web`, `tools/lab`, `cire/host`, and any with a budget line.
- Each pull request is its own component pull request under `wiki/conventions/stacked-prs.md` §Frontend; all open as drafts; the owner marks the top one ready.
- Changesets for every package touched. `landmines-style/no-comments` at `error`. Tests under each package's `tests/`. Cire packages: `test:mutation --changed`.

## Review Focus

1. A wrapper inside a `@shared/ui` `Dialog` that is still on Kobalte (until phase 4): it renders in place in the top layer and can be used (`pulse/web` `ShareEventButton.tsx` holds a `Popover` inside a `Dialog`).
2. `osn/auth-ui` `Register.tsx`'s `InfoPopover` inside `musubi/social`'s sign-up dialog: opens, reads, closes, and the focus returns to its trigger.
3. On a browser without the Popover API, a wrapper given `container` renders inside it.
4. `Tooltip` on keyboard focus: it shows without moving the focus, and Escape hides it without closing an enclosing popup.
5. `GuestsEditor.tsx`'s popover after `createPanelFocus` goes: the focus moves into the panel on open as it does today.

---

### PR A — `refactor/shared-ui-sdk-popover`: `Popover`, and UI SDK setup in every app

**Files:**
- Modify: `shared/ui/src/ui/popover.tsx`, `shared/ui/package.json`
- Modify (setup): `pulse/web`, `musubi/social`, `tools/lab` — each app's global stylesheet and Vite or Astro config; `osn/auth-ui/package.json`
- Modify (callers): `cire/host/src/components/GuestsEditor.tsx`, `cire/ui/src/dietary-presets-popover.tsx`, `pulse/web/src/components/ShareEventButton.tsx`, `tools/lab/src/stories/shared-ui/overlays.story.tsx`, `tools/lab/src/stories/shared-ui/overview.story.tsx`, `cire/host/tests/styles/overlay-curves.browser.test.tsx`
- Delete: `cire/host/src/lib/popover-open.ts` once nothing imports it
- Modify: phase 2's `cire/host` popovers (`DatePicker`, `RunTimeEditor`, `TaskHolders`, `ModuleSidebar`, `RsvpView`) onto `Popover` wherever its API fits; a file that does not fit says why in the pull request
- Test: `shared/ui/tests/popover.browser.test.tsx` (create if absent), `cire/ui/tests/dietary-presets-popover.dom.test.tsx`, `cire/ui/tests/dietary-presets.browser.test.tsx`, `cire/host/tests/components/field-triggers.browser.test.tsx`

- [ ] Tests first in `shared/ui/tests/popover.browser.test.tsx`: opens on trigger press; Escape closes and returns the focus to the trigger; with `container` and `showPopover` removed, the panel renders inside the container; inside a Kobalte `Dialog`, the panel takes a press.
- [ ] `Popover` on `@ui-sdk/solid/popover`; drop `createExitHold`.
- [ ] Setup in the three apps; `bun run --cwd <app> build` for each.
- [ ] Callers; `git grep -n createPanelFocus` prints nothing; delete `popover-open.ts` (check `createOpenedBy`'s callers first).
- [ ] Gates: `bun run typecheck`, `bun run lint`, `bun run fmt:check`, `test:run` and `test:browser` in `shared/ui`, `cire/ui`, `cire/host`, `pulse/web`; `test:mutation --changed` in `cire/ui` and `cire/host`.

### PR B — `refactor/shared-ui-sdk-info-popover`: `InfoPopover`

**Files:**
- Modify: `shared/ui/src/ui/info-popover.tsx` (imports Kobalte's `PopoverRootOptions` type today)
- Modify (callers): `osn/auth-ui/src/Register.tsx`, `pulse/web/src/components/CreateEventForm.tsx`, `tools/lab/src/stories/shared-ui/overlays.story.tsx`
- Test: `shared/ui/tests/info-popover.browser.test.tsx` (create if absent), `osn/auth-ui/tests/Register.dom.test.tsx`, `musubi/social/tests/components/SignInFlow.browser.test.tsx`

- [ ] Test: Review Focus 2, in `musubi/social`'s browser tier.
- [ ] `InfoPopover` built on PR A's `Popover`, with no Kobalte type.
- [ ] Gates as PR A, plus `osn/auth-ui` and `musubi/social`.

### PR C — `refactor/shared-ui-sdk-tooltip`: `Tooltip`

**Files:**
- Modify: `shared/ui/src/ui/tooltip.tsx`
- Modify (callers): `cire/host/src/components/RsvpView.tsx`, `RunSheetView.tsx`, `TopBar.tsx`; `tools/lab` stories
- Test: `shared/ui/tests/tooltip.browser.test.tsx` (create if absent), the callers' existing tests

- [ ] Test: Review Focus 4.
- [ ] `Tooltip` on `@ui-sdk/solid/tooltip`; `ModuleSidebar` from phase 2 moves onto it if it fits.
- [ ] Gates as PR A; `CLAUDECODE= bun run test:e2e cire-event-details`.
