# Kobalte to UI SDK, phase 3: `@shared/ui` Popover, InfoPopover, Tooltip — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `@shared/ui`'s `Popover`, `InfoPopover` and `Tooltip` are house wrappers on UI SDK, every caller uses them, phase 2's `cire/host` popovers use them where they fit, and `cire/host`'s `popover-open.ts` is gone.

**Architecture:** Three stacked pull requests. PR A moves `Popover` and `InfoPopover` (InfoPopover is built from Popover's parts, so the two cannot move apart), brings UI SDK setup to every app that renders them, and moves their callers. PR B moves phase 2's `cire/host` popovers onto PR A's `Popover`. PR C moves `Tooltip`, which gains keyboard focus, and `ModuleSidebar`'s `RailTip` onto it. Each wrapper owns the house classes, its entry and exit motion, the grow corner, a `container` it resolves itself, and its focus rules. The API is free to change; Kobalte's part names and polymorphic `as` props go.

**Tech Stack:** Solid 2, `@ui-sdk/solid` (`popover`, `tooltip`) 0.1.0-beta.25, Tailwind v4, Vitest browser tier, the component lab (`tools/lab`).

**Spec:** `docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md`
**Lessons from phases 1–2:** `HANDOFF-kobalte-to-ui-sdk.md` §Must-know in the `main` worktree. Every item there applies to these wrappers.
**Plan review:** `docs/superpowers/plans/2026-12-11-kobalte-to-ui-sdk-phase-3-popover-family.PLAN-REVIEW.md` (run 1: 20 findings; run 2: 14 findings; 2026-12-14; each closed at the end of this plan).

**Issue:** englishstreetventures/osn#2803 (epic #2800). Phase 2 (#2802) merged (`43273636b`). PR C, the top of the stack, carries `Closes #2803`; PRs A and B carry `Part of #2803`.

## Decided

- **Tooltip contract** (owner, 2026-12-14, https://github.com/englishstreetventures/osn/issues/2803#issuecomment-7690538702): "Add keyboard focus" — the Tooltip's trigger becomes a tab stop and the tip describes it; a behaviour change; the RsvpView badge tests are rewritten for it.
- **Phase 2's popovers** (owner, same comment): "Keep them" — DatePicker, RunTimeEditor, TaskHolders, ModuleSidebar and RsvpView move onto the shared `Popover`, and `RailTip` onto the shared `Tooltip`, each where it fits. A file that does not fit says why in its pull request, naming the wrapper behaviour it would have to give up.
- **Bundle size** (owner, 2026-12-11): never ask about the bundle guard during this migration; set each budget line in `scripts/bundle-size-budgets.txt` to the measured total.

## Global Constraints

- UI SDK pinned exact at the version on `main` (0.1.0-beta.25).
- UI SDK setup in each app that renders a UI SDK part: `@import "@ui-sdk/core/layer.css";` above `@import "tailwindcss";`, never `web.css`; `optimizeDeps.exclude: ["@ui-sdk/core"]` in the Vite or Astro `vite` config, as `cire/host/astro.config.mjs:41` has it. UI SDK's reason is "so the app and `@ui-sdk/solid` share one copy of the core" (`@ui-sdk/core/skills/ui-sdk/references/build-interface.md:106`); the spec makes it part of the setup rule, so each app gets it even where only `@shared/ui` imports UI SDK today. `build` never reads `optimizeDeps`; the PR shows a wrapper opening on each app's dev server (`bun run dev:social`, `dev:pulse`, `dev:lab`) as a smoke check, not as proof of the exclude.
- `@shared/ui` keeps `"@kobalte/core"` until phase 5 and itself declares `@ui-sdk/solid` and `@ui-sdk/core` (the install is isolated, so the package that imports them declares them). Each app that renders a wrapper and imports `layer.css` from its own stylesheet declares `@ui-sdk/core` (`musubi/social`, `pulse/web`); `cire/ui` declares it as a devDependency for its test stylesheet (isolated install: nothing hoists it). `tools/lab` declares nothing: its CSS resolves through musubi's `App.css`. `osn/auth-ui` gains nothing: it has no stylesheet and imports no UI SDK. All at the same exact version (`bun add --exact --cwd <dir>`); revert lockfile lines you did not mean to change.
- `tools/lab` takes its CSS from `musubi/social/src/App.css` (`tools/lab/src/lab.css:9`), so musubi's `layer.css` import covers the lab; the lab still needs `optimizeDeps.exclude` in its Vite config.
- The test stylesheets `shared/ui/tests/test-support/tailwind.css` and `cire/ui`'s equivalent gain `layer.css` too.
- **`container`:** UI SDK portals only when given a target (`@ui-sdk/solid/dist/popup.js:33-48`); with none, where the browser has a top layer, the panel renders beside the wrapper's JSX and inherits its text styles and event bubbling. Kobalte portalled to `<body>`, so every wrapper always passes a target: the open modal `<dialog>` that `portalMount()` finds today (`shared/ui/src/ui/portal-mount.ts:27-31`: the last `dialog:modal` in the document, never `[role="dialog"]`, which every UI SDK panel carries), else `document.body` (phase 2's `cire/host/src/components/ActionTip.tsx:200`). `container?: Element` overrides it. Read it when the panel appears. A wrapper with no trigger (GuestsEditor's anchored popover) resolves the same way. Inside a Kobalte `Dialog` the panel goes to `<body>` with `data-kb-top-layer`, as today, never into Kobalte's translated, scrolling `DialogContent`. Tests: a panel under an `overflow-hidden whitespace-nowrap` parent (the RSVP badge's `RsvpView.tsx:1076-1083`) wraps its text at its own max width; a `pointerdown` on Register's InfoPopover panel does not reach a Kobalte sheet's drag handler (`shared/ui/src/ui/dialog.tsx:306-335`).
- **Focus default:** today's shared Popover is non-modal and Kobalte moves no focus into it (`wiki/shared/component-library.md:1329`); UI SDK's `initialFocus` defaults to `"auto"`, which does. The wrappers default to today's behaviour: focus stays on the trigger on open, and returns to it on close. A caller that moves focus in (GuestsEditor) opts in with `initialFocus`.
- **Gap:** Kobalte's `gutter` defaulted to 0; UI SDK's `sideOffset` defaults to 4 (`@ui-sdk/core` `foundation/platform/position.js:225`). The wrappers default `sideOffset` to whatever each caller had (0 where it passed none), so no panel moves.
- **Kobalte Dialog until phase 4:** content keeps `data-kb-top-layer` so a Kobalte `Dialog`'s `aria-hidden` walk skips it (`wiki/shared/component-library.md:221-236`); `shared/ui/tests/ui/info-popover.dom.test.tsx:66-80` stays and passes.
- **Motion:** keep today's entry and exit motion. The exit moves from `data-[closed]:animate-out` held by `createExitHold` to UI SDK's `[data-ending-style]` (UI SDK waits for the transition). A popup that closes at once carries `[data-ending-style], [data-ending-style] *` → `transition: none` as Tailwind classes on the content (`@shared/ui` ships no CSS), with a "leaves in one frame with a transition running inside it" browser test that fails without the classes.
- **Grow corner:** `--kb-popper-content-transform-origin` goes; the corner comes from `data-side`/`data-align` keywords as phase 2 did (`cire/host/src/styles/global.css:1189-1202`), with a test that checks it. `shared/ui/tests/overlay-motion.browser.test.tsx:362-370` loops over popover, tooltip and menu; DropdownMenu stays on Kobalte until phase 5, so the loop splits: Kobalte's origin for the menu, the keyword corner for the UI SDK wrappers, each PR moving its own.
- **Placement:** Kobalte's `placement` maps to UI SDK `side`/`align`. UI SDK never flips alignment; a caller that relies on the flip (`cire/ui/src/dietary-presets-popover.tsx:40`, `bottom-start`) keeps it through the wrapper, with a test at the 8px edge.
- **Forced colours and visible focus:** every panel that takes focus has a visible `forced-colors:focus-visible:outline-*` and a test. PR C's Tooltip trigger, a new tab stop, draws a visible focus ring in both themes and in forced colours, inside its own box (an inset ring or outline offset ≤ 0), since the RSVP badges sit in an `overflow-hidden` span (`RsvpView.tsx:1078`); a test checks the ring is not clipped.
- `PopoverContent` keeps `SafeProps`: `shared/ui/tests/ui/markup-props.test.tsx:44` is a refusal test and stays.
- No look a user would notice changes, except the Tooltip's decided keyboard behaviour; lab stories show each wrapper in both themes; screenshots before and after in each pull request.
- `wiki/shared/component-library.md` updated for each wrapper's API (invoke `write-wiki` first), including `:389-420`, `:441-457`, `:1188-1210`, `:1304-1332`, `:3078-3079`; also `wiki/shared/frontend-patterns.md:150,600`, `wiki/decisions/native-dialog-over-kobalte.md:73`, and the TSDoc/comments in `shared/design-tokens/src/tokens.css:322`, `:329`, `:349`, `:375-377` that describe Popover as a Kobalte overlay using the exit hold.
- No new bundle budget lines. Each pull request quotes the JavaScript total and the first-load total before and after for `musubi/social`, `pulse/web`, `tools/lab`, `cire/host`, and says whether UI SDK's engine lands in first load or a lazy chunk; existing budget lines are set to the measured total.
- Each pull request is a component pull request under `wiki/conventions/stacked-prs.md` §Frontend; all open as drafts; the owner marks the top one ready.
- Changesets for every package touched. `landmines-style/no-comments` at `error`. Tests under each package's `tests/`.
- **Mutation testing (cire packages):** `test:mutation --changed`; where Stryker cannot instrument a Solid 2 file (#2822: `RunTimeEditor.tsx`, `ModuleSidebar.tsx`), use `--mutate` on the changed lines that it can instrument, plus mutants applied by hand against the browser tests, listed in the PR. Class-name-only survivors are accepted.
- **Browser tiers run one at a time:** Vitest's browser port is fixed (23315); wait until nothing listens on 23315–23320. Touch-emulation tests live in `*.touch.browser.test.tsx`, a project only `cire/host/vitest.config.ts` has; a wrapper test in `shared/ui` needs no touch emulation, and one that does goes in `cire/host`.
- **Done-check greps** are scoped to source: `git grep -n <name> -- '*.ts' '*.tsx'` (CHANGELOGs, plans and the spec keep old names).
- **E2E:** CI's E2E job runs on every pull request. `tools/e2e/tests/support/musubi-surfaces.ts:1638-1652` (Register's InfoPopover: `[data-popper-positioner]` selector, `ui-enter`/`ui-exit` keyframes, the half-way-out fade at `:185-190`) moves with PR A; `musubi-passkey` runs it.

## Review Focus

1. Register's `InfoPopover` inside `musubi/social`'s Kobalte sign-up `Dialog` (`musubi/social/src/components/AuthDialogs.tsx:95-100`): renders above it, takes a press, is not `aria-hidden`, and the focus returns to its trigger on close. Also on a browser without the Popover API.
2. `pulse/web` `ShareEventButton.tsx`: the desktop `Popover` and the mobile `Dialog` are `<Show>` siblings (`:170-206`), not nested; both still work.
3. A wrapper inside a native modal `<dialog>` with `showPopover` removed renders inside that dialog with no `container` prop; a non-modal `<dialog open>` does not capture it.
4. `Tooltip` on keyboard focus: the trigger is a tab stop, the tip shows on focus and describes the trigger, Escape hides it without closing an enclosing popup, and hover still shows it after the 300 ms skip where UI SDK allows (say in the PR what UI SDK's warm window does instead).
5. `GuestsEditor.tsx`'s popover after `createPanelFocus` goes: the focus moves into the panel on open, Escape returns it to the head, `aria-expanded` is right, one is open at a time, and it closes when its anchor is removed (`cire/host/tests/components/GuestsStack.browser.test.tsx:725-779`; the check at `:755-759` on `[data-closed], [data-expanded]` is rewritten so it cannot pass vacuously).
6. `popover-in-modal.browser.test.tsx:66-74` asserts the panel is clipped inside a `frame` modal (the DEFER at `dietary-presets-popover.tsx:32`, #1089). If the top layer ends the clipping, the test flips to assert it is not clipped, the DEFER line goes, and the PR closes #1089.

---

### PR A — `refactor/shared-ui-sdk-popover`: `Popover` and `InfoPopover`, and UI SDK setup

**Files:**
- Modify: `shared/ui/src/ui/popover.tsx`, `shared/ui/src/ui/info-popover.tsx` (no Kobalte type), `shared/ui/package.json`, `shared/ui/tests/test-support/tailwind.css`
- Setup: `pulse/web` and `musubi/social` stylesheets, Vite configs and `package.json`; `tools/lab/vite.config.ts`; `cire/ui`'s test stylesheet and `package.json` (devDependency)
- Wrapper options PR A's own callers need: `anchor` (GuestsEditor anchors with `anchorRef`/`getAnchorRect`, no trigger, `GuestsEditor.tsx:761-783`), `initialFocus`/`finalFocus` (GuestsEditor moves focus in and returns it to a head that is not a UI SDK trigger, `GuestsStack.browser.test.tsx:762-767`), an outside-press filter (today `onInteractOutside` stops a press on the open head from reopening it, `GuestsEditor.tsx:776-779`; UI SDK ignores `details.cancel()` on a controlled popover, so the filter moves into `onOpenChange`), `side`/`align` with the alignment flip (`dietary-presets-popover.tsx:40`), and `sideOffset`; each with a test in `shared/ui/tests/popover.browser.test.tsx`
- Callers: `cire/host/src/components/GuestsEditor.tsx`, `cire/ui/src/dietary-presets-popover.tsx`, `pulse/web/src/components/ShareEventButton.tsx`, `pulse/web/src/components/CreateEventForm.tsx`, `osn/auth-ui/src/Register.tsx` (rendered by `musubi/social` `AuthDialogs.tsx` and `AuthorizeSignIn.tsx:91`), `tools/lab/src/stories/shared-ui/overlays.story.tsx`, `tools/lab/src/stories/shared-ui/overview.story.tsx`, `cire/host/tests/styles/overlay-curves.browser.test.tsx`, `tools/e2e/tests/support/musubi-surfaces.ts`
- Delete: `cire/host/src/lib/popover-open.ts` (one importer, `GuestsEditor.tsx:69`)
- Tests to keep passing or move: `shared/ui/tests/overlay-motion.browser.test.tsx`, `overlay-motion.look.browser.test.tsx`, `popover-in-modal.browser.test.tsx`, `ui/info-popover.dom.test.tsx`, `ui/markup-props.test.tsx`, `ui/exit-hold.browser.test.tsx` (give it a host that still uses `exit-hold.ts`: Dialog or DropdownMenu); `cire/ui/tests/dietary-presets-popover.dom.test.tsx`, `cire/ui/tests/dietary-presets.browser.test.tsx`; `cire/host/tests/components/field-triggers.browser.test.tsx`, `GuestsStack.browser.test.tsx`; `pulse/web/tests/components/CreateEventForm.dom.test.tsx`, `ShareEventButton.dom.test.tsx`, `tests/styles/share-sheet-*.browser.test.tsx`; `osn/auth-ui/tests/Register.dom.test.tsx`; `tools/lab/tests/stories.dom.test.tsx`
- New tests: `shared/ui/tests/popover.browser.test.tsx`, `shared/ui/tests/info-popover.browser.test.tsx`, and Review Focus 1 in `musubi/social/tests/components/SignUpFlow.browser.test.tsx` (it opens Register at `:117`; `SignInFlow` sets `showRegister={false}`)

- [ ] Tests first in `shared/ui/tests/popover.browser.test.tsx`: opens on trigger press; Escape closes and returns the focus to the trigger; Review Focus 3; inside a Kobalte `Dialog` the panel takes a press and is not `aria-hidden`; the exit motion runs and the panel leaves; the grow corner per side/align; forced-colours focus.
- [ ] `Popover` and `InfoPopover` on `@ui-sdk/solid/popover`; drop `createExitHold` from Popover only.
- [ ] Setup in the apps; `bun run --cwd <app> build` for each, and each app's dev server opens a wrapper.
- [ ] Callers; `git grep -n createPanelFocus -- '*.ts' '*.tsx'` prints nothing; delete `popover-open.ts`.
- [ ] E2E: `musubi-surfaces.ts` selectors and keyframes follow the new markup; `CLAUDECODE= bun run test:e2e musubi-passkey` passes. Add a step to `cire-seating` (the one flow that opens `/guests/edit`, `cire-seating.flow.ts:75`) that opens GuestsEditor's head popover and closes it with Escape.
- [ ] Gates: `bun run typecheck`, `bun run lint`, `bun run fmt:check`; `test:run` in `shared/ui`, `cire/ui`, `cire/host`, `pulse/web`, `osn/auth-ui`, `musubi/social`, `tools/lab`; `test:browser` in `shared/ui`, `cire/ui`, `cire/host`, `pulse/web`, `musubi/social`, one at a time; mutation testing in `cire/ui` and `cire/host` as Global Constraints say.

### PR B — `refactor/shared-ui-sdk-host-popovers`: phase 2's `cire/host` popovers onto `Popover`

Base: PR A's branch.

**Files:**
- Modify: `cire/host/src/components/DatePicker.tsx`, `ColorPicker.tsx` (a phase 2 UI SDK popover, `:13`, `:163`), `RunTimeEditor.tsx`, `TaskHolders.tsx`, `ModuleSidebar.tsx` (its card popover, not `RailTip`), `RsvpView.tsx` (its popovers, not the badge Tooltip). `ActionTip.tsx`'s `TipLayer` is tooltip-like and is weighed in PR C, not here.
- Each caller keeps its own motion class and alignment flip (`droplet-popover`, `menu-pop`, `tip-pop` in `global.css`; `droplet.ts:34-41`; ModuleSidebar's `align()`), passed to the wrapper. A `global.css` or `droplet.ts` rule is deleted only when no caller uses it any more after the move.
- Modify: `shared/ui/src/ui/popover.tsx` only for options these callers need beyond PR A's (a caller's own motion class that turns off the house motion, `modal="trap-focus"`, a `render` for role), each with a test in `shared/ui/tests/popover.browser.test.tsx`
- Tests: every existing `cire/host` browser test of these components keeps passing unchanged in what it asserts (the motion, corner, alignment, `container`, focus and Escape tests phase 2 added), apart from selectors

- [ ] For each file, move it onto `Popover` if the wrapper can keep every behaviour its tests assert. Keep each one's own motion (`droplet-popover` with its deliberate exit; `tip-pop`/`menu-pop` with none; the `data-instant` keyboard open) and its alignment flip.
- [ ] A file that does not fit stays as it is, and the PR says which behaviour the wrapper would have to give up.
- [ ] Gates: as PR A for `shared/ui` and `cire/host`; mutation testing as Global Constraints say (#2822 covers `RunTimeEditor.tsx` and `ModuleSidebar.tsx`).

### PR C — `refactor/shared-ui-sdk-tooltip`: `Tooltip`, with keyboard focus

Base: PR B's branch. Carries `Closes #2803`.

**Files:**
- Modify: `shared/ui/src/ui/tooltip.tsx`
- Callers: `cire/host/src/components/RsvpView.tsx`, `RunSheetView.tsx`, `TopBar.tsx`; `ModuleSidebar.tsx`'s `RailTip` (`:95-128`) where it fits; `tools/lab` stories
- Tests: `shared/ui/tests/tooltip.browser.test.tsx` (exists; keep what still holds under the decided contract), `shared/ui/tests/tooltip-timing.browser.test.tsx`, `shared/ui/tests/overlay-motion*.browser.test.tsx`; `cire/host/tests/components/RsvpView.badges.browser.test.tsx` (`:143`, `:181`, `:186-202`, `:198` rewritten for the decided contract), and the callers' other tests

- [ ] Choose the base from three: UI SDK `tooltip` per trigger; UI SDK `popover` per trigger with a `render` that sets `role="tooltip"`; or one controller per list, as ActionTip's page-level `TipLayer` does (`ActionTip.tsx:59-90`, `:196-215`: delegated document listeners, one triggerless popover, `container={document.body}`), adapted so the tip describes its trigger (`aria-describedby` to a stable id) instead of being `aria-hidden`. Decide by the per-row cost (`component-library.md:441-457`, about 120 roots on the RSVP list: measure mounted nodes and render time with each), whether closed content stays in the page, and whether the 300 ms skip can be kept. Write the measured choice in the PR. If the controller wins, say whether ActionTip should share it (a follow-up, not this PR).
- [ ] Tests first: Review Focus 4; each badge row reaches its tip by keyboard; the tip describes its trigger once; it leaves in one frame with a transition running inside it.
- [ ] `RailTip` onto `Tooltip` if the wrapper keeps its `:focus-visible` open, right side, label and detail; otherwise it stays and the PR says why.
- [ ] Gates: as PR A for `shared/ui` and `cire/host`. E2E: add a keyboard step that reaches an RSVP badge tip to an existing cire flow that shows the RSVP list, and run it with `CLAUDECODE= bun run test:e2e <flow>`.

---

## Plan review — closed

Every finding in the review file, and how it closed:

1. InfoPopover breaks in PR A → fixed: InfoPopover moved into PR A.
2. E2E red in PR A → fixed: `musubi-surfaces.ts` in PR A, `musubi-passkey` in its gates.
3. Exit motion → fixed: Global Constraints §Motion.
4. Tooltip contract → escalated; owner chose keyboard focus (§Decided); PR C weighs both bases.
5. ShareEventButton not nested → fixed: Review Focus 1 now names Register in `AuthDialogs.tsx`; Focus 2 covers ShareEventButton as siblings.
6. `data-kb-top-layer` → fixed: Global Constraints §Kobalte Dialog until phase 4.
7. `container` → fixed: the wrapper resolves it, the prop overrides.
8. Missed callers and tests → fixed: listed in PR A and PR C.
9. `createPanelFocus` grep → fixed: scoped to source; `createOpenedBy` step dropped.
10. Phase 2 moves → escalated; owner chose to keep them (§Decided); now PR B, RailTip in PR C.
11. Gate commands → fixed: no `test:browser` asked of `osn/auth-ui` or `tools/lab`; musubi and lab added; #2822 workaround and port rule in Global Constraints.
12. E2E gate → fixed: `musubi-passkey` for PR A; new keyboard step for PR C; `cire-event-details` dropped.
13. Setup → fixed: reason cited from UI SDK docs and proved on the dev server; dependency list corrected; lab CSS via musubi; test stylesheets added.
14. Grow corner → fixed: Global Constraints §Grow corner.
15. Alignment flip → fixed: Global Constraints §Placement.
16. #1089 clipping → fixed: Review Focus 6.
17. Forced colours → fixed: Global Constraints §Forced colours.
18. Test paths → fixed: `SignUpFlow`, existing tooltip test, existing InfoPopover dom test.
19. Closes line and budget → fixed: PR C closes #2803; budget lines set to measured totals.
20. Engine cost in pulse and musubi → fixed: each PR reports first load vs lazy chunk; no stop point is set, by the owner's bundle decision (§Decided).

Run 2 (after the shape change), 14 findings (1H/7M/6L), all fixed:

1. Panels render in place without a portal target → fixed: §`container` always passes a target (body by default), with inherited-style and bubbling tests.
2. False `portal-mount.ts` citation and `[role="dialog"]` selector → fixed: §`container` restated; Kobalte Dialog case goes to body.
3. PR A needs `anchor`, focus options, outside-press filter, alignment flip → fixed: listed in PR A.
4. Focus default → fixed: §Focus default keeps today's (stays on trigger).
5. cire/ui cannot resolve `layer.css` → fixed: devDependency.
6. ActionTip misdescribed; per-list option dropped → fixed: PR C weighs three bases.
7. Tooltip tab stop's focus ring → fixed: §Forced colours and visible focus.
8. ColorPicker missing → fixed: in PR B; ActionTip weighed in PR C.
9. Wrong citations (`tokens.css`, `droplet.ts`, `popover-in-modal`) → fixed.
10. overlay-motion loop includes DropdownMenu → fixed: §Grow corner splits it.
11. `optimizeDeps` proof cannot fail; lab needs no dependency → fixed: reason cited, dev check is a smoke check only; lab declares nothing.
12. Touch project only in cire/host → fixed: browser-tier constraint.
13. Gap moves 4px → fixed: §Gap.
14. PR B deletes rules it keeps; `cire-rsvp` never opens Guests → fixed: PR B deletes only unused rules; `cire-seating` named.
