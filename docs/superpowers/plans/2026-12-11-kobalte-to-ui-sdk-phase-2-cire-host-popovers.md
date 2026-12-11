# Kobalte to UI SDK, phase 2: cire/host's own popovers — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No file in `cire/host/src` imports Kobalte, and `cire/host/package.json` no longer lists `@kobalte/core`.

**Architecture:** Six components move from Kobalte's `Popover`, `Tooltip` and `Popper` to `@ui-sdk/solid`'s `popover` and `tooltip`, in three stacked pull requests. The house look stays in the existing utilities in `cire/host/src/styles/global.css`: `menu-pop` (`DatePicker`, the rail's locked-module card, the RSVP key), `droplet-popover` and `droplet-popover-body` (`RunTimeEditor`, `TaskHolders`), `rail-tip` (`ModuleSidebar`'s collapsed-rail tooltip) and `tip-pop` (`ActionTip`). Each moves its selectors off Kobalte's `[data-expanded]`, `[data-closed]` and `--kb-popper-content-transform-origin` / `--kb-popover-content-transform-origin` to UI SDK's `[data-open]` and `--transform-origin`, except `tip-pop`, which keeps `[data-delayed]` and takes its origin from `data-side` (`bottom`, or `top` when the tip flips below): UI SDK's `--transform-origin` is a point on the control, outside the panel. Each popover takes UI SDK's `container` when it can render inside a modal `<dialog>`, as phase 1 did for the colour picker.

**Tech Stack:** Solid 2, `@ui-sdk/solid` `0.1.0-beta.25` (phase 1), Vitest unit and browser tiers, the E2E suite.

**Spec:** `docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md`

**Issue:** englishstreetventures/osn#2802 (epic #2800). Phase 1 (#2801) must have merged.

This plan names the pull requests, files and tests. The phase's session runs `stress-plan` on it against `main` as phase 1 left it, and each implementer plans its pull request's code through `new-feat`.

## Global Constraints

- `@ui-sdk/solid` and `@ui-sdk/core` stay pinned exact at the version phase 1 installed.
- `landmines-style/no-comments` is at `error`.
- `cire/host/DESIGN.md` §4 governs motion: menus and pickers open with `menu-pop` and close at once; a row's popover opens as a droplet. Enter keyframes on `[data-open]`. UI SDK beta.25 keeps a closing popup mounted while any transition runs inside it, so every utility whose popup closes at once (`menu-pop`, `rail-tip`, `tip-pop`) carries `&[data-ending-style], &[data-ending-style] * { transition: none; }`, as `menu-pop` does after phase 1, and its component gets a copy of phase 1's "leaves in one frame with a transition running inside it" browser test (`ColorPicker.browser.test.tsx`), which fails without the rule. `droplet-popover` is the exception: it has a deliberate exit (it shrinks to 60% and fades, and reverses from where it is when opened or closed mid-way, `global.css` above `@utility droplet-popover`), so its own exit transition must run and UI SDK waiting on it replaces `createExitHold`; only `[data-instant]` (opened from the keyboard) goes at once.
- No look a user would notice changes. Each pull request carries before and after screenshots of each popover it moves, at 1440px and 390px, both themes.
- Focus: opening a popover moves the focus where it goes today; closing returns it to the trigger. No popover drops the focus to `<body>`.
- Tests under `cire/host/tests/`; `test:mutation --changed` before calling a pull request done; class-name-only survivors are accepted (owner, 2026-12-09).
- A changeset for `@cire/host` in each pull request.
- At most three stacked pull requests; each cut from the one below, `gh-merge-base` set, all opened as drafts; the owner approves the stack by marking the top one ready.
- `createPanelFocus` (`cire/host/src/lib/popover-open.ts`) stays for `GuestsEditor.tsx` (its only other caller, `GuestsEditor.tsx:69`); this phase removes only these six files' calls. `createOpenedBy` and `focusPanelOnOpen` have no caller outside `RunTimeEditor` and `TaskHolders` (`git grep -n 'createOpenedBy\|focusPanelOnOpen' -- cire/host`): PR B keeps the `data-instant` behaviour (a keyboard open neither grows nor fades, `cire/host/DESIGN.md` around line 935, tested at `ChecklistView.popovers.browser.test.tsx:445`), from UI SDK's own open state if it says how the popover opened, else from `createOpenedBy`, and deletes whichever helper it leaves with no caller. `createExitHold` stays in `@shared/ui`.
- `cire/host/src` still renders Kobalte after this phase through `@shared/ui`'s `Popover` (`GuestsEditor.tsx:12`) and `Tooltip` (`RsvpView.tsx:22`, `RunSheetView.tsx:7`, `TopBar.tsx:5`); those move in phase 3. The goal is about cire/host's own imports and `package.json` only.

## Premises checked

`stress-plan: skipped, complexity 3` (#2802 is `complexity:3` and touches no security area). The phase's session checked the plan against `origin/main` at `37210e288`:

- Kobalte imports in `cire/host/src`: `ActionTip.tsx:2`, `DatePicker.tsx:2`, `ModuleSidebar.tsx:4-5`, `RsvpView.tsx:12`, `RunTimeEditor.tsx:3`, `TaskHolders.tsx:3` (`git grep -n '@kobalte' -- cire/host/src`). Six files, as the goal says.
- UI SDK beta.25 exports `Popover`, `PopoverTrigger`, `PopoverContent`, `PopoverTitle`, `PopoverDescription`, `PopoverClose` (`@ui-sdk/solid/dist/popover.d.ts:54`) and `Tooltip`, `TooltipTrigger`, `TooltipContent` (`tooltip.d.ts:39`); popover content takes `initialFocus` and `finalFocus` (`@ui-sdk/core/dist/components/popover/popover.d.ts:144,149`); popups take `container` (`@ui-sdk/solid/dist/popup.d.ts`); `date-picker` and `calendar` exist.
- Popup utilities and their users: `menu-pop` (`DatePicker.tsx:216`, `ModuleSidebar.tsx:240`, `RsvpView.tsx:373`, `ColorPicker.tsx:161`), `droplet-popover` (`RunTimeEditor.tsx:319`, `TaskHolders.tsx:193`), `rail-tip` (`ModuleSidebar.tsx:99`), `tip-pop` (`ActionTip.tsx:7`). No file under `shared/` uses any of them.
- `createOpenedBy` callers: `RunTimeEditor.tsx:148`, `TaskHolders.tsx:145`; `focusPanelOnOpen`: `RunTimeEditor.tsx:16`; `createPanelFocus`: `GuestsEditor.tsx:69`, `ModuleSidebar.tsx:26`, `RsvpView.tsx:45`, `TaskHolders.tsx:10`.
- Every test file the plan names exists under `cire/host/tests/components/` except the new `TaskHolders.browser.test.tsx`.

Plan fixes from that check: the `[data-ending-style]` constraint (phase 1 showed beta.25 still needs the rule); `rail-tip` and `tip-pop` added; `droplet-popover`'s exit kept; `createOpenedBy` was wrongly said to serve `GuestsEditor`; PR B's and PR C's test lists.

## Review Focus

1. A popover opened inside the event drawer or another `showModal()` dialog, on a browser without the Popover API: it renders inside that dialog and takes a press.
2. Escape inside a popover that sits inside a dialog closes the popover only, not the dialog.
3. A `menu-pop`, `rail-tip` or `tip-pop` popup closed while its entry runs leaves in one frame. A droplet closed mid-growth shrinks from the size it reached.
4. Keyboard: each trigger opens its popover with Enter and Space, and Tab from the last control leaves as it does today.
5. The collapsed `ModuleSidebar`: its tooltips appear on hover and on focus, and do not steal the focus.

---

### PR A — `refactor/cire-host-ui-sdk-tips-dates`: `ActionTip` and `DatePicker`

**Files:**
- Modify: `cire/host/src/components/ActionTip.tsx` (`@kobalte/core/popper` at line 2; `<Popper>` at line 190)
- Modify: `cire/host/src/components/DatePicker.tsx` (`@kobalte/core/popover`; `Popover.Content` with `menu-pop` at line 216)
- Test: `cire/host/tests/components/ActionTip.browser.test.tsx`, `DatePicker.browser.test.tsx`, `DatePicker.dom.test.tsx`

- [ ] `ActionTip`'s `tip-pop` (`global.css:1299`) reads `--kb-popper-content-transform-origin` and pops only on `data-delayed`, which `ActionTip.tsx:201` sets from its own delay; keep that, with the origin from `data-side` (`bottom`, or `top` when the tip flips below), because UI SDK's `--transform-origin` is a point on the control outside the panel; whether the tip uses UI SDK's `tooltip` (whose content state has `instant`) or `popover`. PR A shipped `popover` with an anchor.
- [ ] `ActionTip`: replace `Popper` with UI SDK's `tooltip` if its trigger and open rules match today's (check the tip's open conditions in the file), else `popover` with an `anchor`. The existing browser test must pass unchanged in what it asserts.
- [ ] `DatePicker`: UI SDK's `popover`. Whether `@ui-sdk/solid/date-picker` or `calendar` replaces the hand-written grid is this pull request's call: adopt it only if the screenshots match and the tests pass unchanged; otherwise keep the grid and say why.
- [ ] Add to `DatePicker.browser.test.tsx`: `it("renders the calendar inside the modal dialog that holds the trigger")`, with `showPopover` removed as in phase 1's colour picker test.
- [ ] Gates: `bun run --cwd cire/host typecheck`, `bun run lint`, `bun run --cwd cire/host test:run`, `bun run --cwd cire/host test:browser`, `bun run --cwd cire/host test:mutation --changed`.

### PR B — `refactor/cire-host-ui-sdk-task-popovers`: `RunTimeEditor` and `TaskHolders`

**Files:**
- Modify: `cire/host/src/components/RunTimeEditor.tsx` (`createExitHold` at lines 5 and 147; `Popover.Title` and `Popover.Description` at 327–328)
- Modify: `cire/host/src/components/TaskHolders.tsx` (`createExitHold` at 4 and 144; `createPanelFocus` at 10 and 146)
- Modify: `cire/host/src/styles/global.css` (`droplet-popover`, `droplet-popover-body` selectors and the comment above them that names `createExitHold`), `cire/host/src/lib/popover-open.ts` (delete helpers left with no caller)
- Test: `RunTimeEditor.browser.test.tsx`, `RunTimeEditor.dom.test.tsx`, `ChecklistView.popovers.browser.test.tsx` and `ChecklistView.assign.browser.test.tsx` (these already cover both droplets, `data-instant` included), and a new `TaskHolders.browser.test.tsx` only for what those do not cover

- [ ] Both on UI SDK's `popover`, with `PopoverTitle` and `PopoverDescription` (or their beta.25 names) for the accessible name.
- [ ] Remove `createExitHold`, `createPanelFocus` and `focusPanelOnOpen` calls; UI SDK's `initialFocus` and `finalFocus` on `PopoverContent` set where the focus goes. Add a browser test that a droplet closed mid-growth shrinks from where it is, and that its exit still runs (UI SDK must keep it mounted until the exit transition ends).
- [ ] `TaskHolders.browser.test.tsx`: `it("moves the focus into the panel on open and back to the trigger on Escape")`, and the in-dialog test from Review Focus 1 if `TaskHolders` renders in a dialog.
- [ ] Gates as PR A.

### PR C — `refactor/cire-host-ui-sdk-sidebar-rsvp`: `ModuleSidebar`, `RsvpView`, and `@kobalte/core` out of `cire/host`

**Files:**
- Modify: `cire/host/src/components/ModuleSidebar.tsx` (`Tooltip` at 86–96, triggers at 207, 418, 480; `Popover` at 118, 192 and 224–273, with `Popover.Title` and `Popover.Description` at 243–251; `createPanelFocus` at 26 and 163)
- Modify: `cire/host/src/components/RsvpView.tsx` (`Popover` at 360–369; `createPanelFocus` at 45 and 357)
- Modify: `cire/host/package.json` (remove `@kobalte/core`), `bun.lock`
- Modify: `cire/host/src/styles/global.css` (drop the `[data-expanded]` selector and `--kb-popper-content-transform-origin` from `menu-pop` once nothing in cire/host's own files uses them; `@shared/ui`'s Kobalte menus that use `menu-pop` keep working only if they still set `data-expanded` — checked: no file under `shared/` uses `menu-pop`; `@shared/ui`'s menus take their own classes from `shared/ui/src/ui/menu-classes.ts`). Also `rail-tip` (`global.css:972`): its keyframes and its `@starting-style` move from `[data-expanded]` to `[data-open]`, and it gains the `[data-ending-style]` rule
- Test: the five `ModuleSidebar.*` and five `RsvpView.*` test files

- [ ] Both on UI SDK's `popover` and `tooltip`; remove the `createPanelFocus` calls.
- [ ] `git grep -n '@kobalte' -- cire/host/src` prints nothing; then `bun remove @kobalte/core --cwd cire/host` and `bun install --frozen-lockfile`.
- [ ] `ModuleSidebar.keyboard.browser.test.tsx`: add `it("shows a collapsed item's tooltip on focus without moving the focus")` if absent.
- [ ] Gates as PR A, then `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd cire/host build` against `cire/host`'s budget line, `CLAUDECODE= bun run test:e2e cire-event-details` and `CLAUDECODE= bun run test:e2e cire-checklist-starter` (it reads `rail-tip`; existing flows, organiser sign-ins are at the cap).
