# Kobalte to UI SDK, phase 2: cire/host's own popovers — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No file in `cire/host/src` imports Kobalte, and `cire/host/package.json` no longer lists `@kobalte/core`.

**Architecture:** Six components move from Kobalte's `Popover`, `Tooltip` and `Popper` to `@ui-sdk/solid`'s `popover` and `tooltip`, in three stacked pull requests. The house look stays in the existing utilities (`menu-pop`, `droplet-popover`, `droplet-popover-body` in `cire/host/src/styles/global.css`); each panel moves its entry keyframes from `[data-expanded]` to `[data-open]`. Each popover takes UI SDK's `container` when it can render inside a modal `<dialog>`, as phase 1 did for the colour picker.

**Tech Stack:** Solid 2, `@ui-sdk/solid` `0.1.0-beta.25` (phase 1), Vitest unit and browser tiers, the E2E suite.

**Spec:** `docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md`

**Issue:** englishstreetventures/osn#2802 (epic #2800). Phase 1 (#2801) must have merged.

This plan names the pull requests, files and tests. The phase's session runs `stress-plan` on it against `main` as phase 1 left it, and each implementer plans its pull request's code through `new-feat`.

## Global Constraints

- `@ui-sdk/solid` and `@ui-sdk/core` stay pinned exact at the version phase 1 installed.
- `landmines-style/no-comments` is at `error`.
- `cire/host/DESIGN.md` §4 governs motion: menus and pickers open with `menu-pop` and close at once; a row's popover opens as a droplet. Enter keyframes on `[data-open]`; nothing waits on `[data-ending-style]`.
- No look a user would notice changes. Each pull request carries before and after screenshots of each popover it moves, at 1440px and 390px, both themes.
- Focus: opening a popover moves the focus where it goes today; closing returns it to the trigger. No popover drops the focus to `<body>`.
- Tests under `cire/host/tests/`; `test:mutation --changed` before calling a pull request done; class-name-only survivors are accepted (owner, 2026-12-09).
- A changeset for `@cire/host` in each pull request.
- At most three stacked pull requests; each cut from the one below, `gh-merge-base` set, all opened as drafts; the owner approves the stack by marking the top one ready.
- `createPanelFocus` and `createOpenedBy` (`cire/host/src/lib/popover-open.ts`) stay in the repository for `GuestsEditor.tsx`; this phase removes only these six files' calls. `createExitHold` stays in `@shared/ui`.

## Review Focus

1. A popover opened inside the event drawer or another `showModal()` dialog, on a browser without the Popover API: it renders inside that dialog and takes a press.
2. Escape inside a popover that sits inside a dialog closes the popover only, not the dialog.
3. A popover closed while its entry runs leaves in one frame.
4. Keyboard: each trigger opens its popover with Enter and Space, and Tab from the last control leaves as it does today.
5. The collapsed `ModuleSidebar`: its tooltips appear on hover and on focus, and do not steal the focus.

---

### PR A — `refactor/cire-host-ui-sdk-tips-dates`: `ActionTip` and `DatePicker`

**Files:**
- Modify: `cire/host/src/components/ActionTip.tsx` (`@kobalte/core/popper` at line 2; `<Popper>` at line 190)
- Modify: `cire/host/src/components/DatePicker.tsx` (`@kobalte/core/popover`; `Popover.Content` with `menu-pop` at line 216)
- Test: `cire/host/tests/components/ActionTip.browser.test.tsx`, `DatePicker.browser.test.tsx`, `DatePicker.dom.test.tsx`

- [ ] `ActionTip`: replace `Popper` with UI SDK's `tooltip` if its trigger and open rules match today's (check the tip's open conditions in the file), else `popover` with an `anchor`. The existing browser test must pass unchanged in what it asserts.
- [ ] `DatePicker`: UI SDK's `popover`. Whether `@ui-sdk/solid/date-picker` or `calendar` replaces the hand-written grid is this pull request's call: adopt it only if the screenshots match and the tests pass unchanged; otherwise keep the grid and say why.
- [ ] Add to `DatePicker.browser.test.tsx`: `it("renders the calendar inside the modal dialog that holds the trigger")`, with `showPopover` removed as in phase 1's colour picker test.
- [ ] Gates: `bun run --cwd cire/host typecheck`, `bun run lint`, `bun run --cwd cire/host test:run`, `bun run --cwd cire/host test:browser`, `bun run --cwd cire/host test:mutation --changed`.

### PR B — `refactor/cire-host-ui-sdk-task-popovers`: `RunTimeEditor` and `TaskHolders`

**Files:**
- Modify: `cire/host/src/components/RunTimeEditor.tsx` (`createExitHold` at lines 5 and 147; `Popover.Title` and `Popover.Description` at 327–328)
- Modify: `cire/host/src/components/TaskHolders.tsx` (`createExitHold` at 4 and 144; `createPanelFocus` at 10 and 146)
- Test: `RunTimeEditor.browser.test.tsx`, `RunTimeEditor.dom.test.tsx`, and a new `TaskHolders.browser.test.tsx`

- [ ] Both on UI SDK's `popover`, with `PopoverTitle` and `PopoverDescription` (or their beta.25 names) for the accessible name.
- [ ] Remove `createExitHold` and `createPanelFocus` calls; UI SDK's `initialFocus` and `finalFocus` on `PopoverContent` set where the focus goes.
- [ ] `TaskHolders.browser.test.tsx`: `it("moves the focus into the panel on open and back to the trigger on Escape")`, and the in-dialog test from Review Focus 1 if `TaskHolders` renders in a dialog.
- [ ] Gates as PR A.

### PR C — `refactor/cire-host-ui-sdk-sidebar-rsvp`: `ModuleSidebar`, `RsvpView`, and `@kobalte/core` out of `cire/host`

**Files:**
- Modify: `cire/host/src/components/ModuleSidebar.tsx` (`Tooltip` at 95–96 and 207; `Popover` at 118 and 224; `createPanelFocus` at 26 and 163)
- Modify: `cire/host/src/components/RsvpView.tsx` (`Popover` at 360–369; `createPanelFocus` at 45 and 357)
- Modify: `cire/host/package.json` (remove `@kobalte/core`), `bun.lock`
- Modify: `cire/host/src/styles/global.css` (drop the `[data-expanded]` selector and `--kb-popper-content-transform-origin` from `menu-pop` once nothing in cire/host's own files uses them; `@shared/ui`'s Kobalte menus that use `menu-pop` keep working only if they still set `data-expanded` — check `shared/ui/src/ui/dropdown-menu.tsx` before removing)
- Test: the five `ModuleSidebar.*` and five `RsvpView.*` test files

- [ ] Both on UI SDK's `popover` and `tooltip`; remove the `createPanelFocus` calls.
- [ ] `git grep -n '@kobalte' -- cire/host/src` prints nothing; then `bun remove @kobalte/core --cwd cire/host` and `bun install --frozen-lockfile`.
- [ ] `ModuleSidebar.keyboard.browser.test.tsx`: add `it("shows a collapsed item's tooltip on focus without moving the focus")` if absent.
- [ ] Gates as PR A, then `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd cire/host build` against `cire/host`'s budget line, and `CLAUDECODE= bun run test:e2e cire-event-details` (an existing flow; organiser sign-ins are at the cap).
