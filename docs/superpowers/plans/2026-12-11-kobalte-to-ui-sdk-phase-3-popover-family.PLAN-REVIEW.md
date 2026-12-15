# Plan review — Kobalte to UI SDK phase 3 (popover family)

Attacker run 2026-12-14 against origin/main 905acefd8. 20 findings: 5 high, 11 medium, 4 low.

## High
1. PR A breaks InfoPopover before PR B exists. `shared/ui/src/ui/info-popover.tsx:3` imports Popover parts and passes Kobalte-only `placement` (`:31`, typed `:1`, `:18`) and `onOpenAutoFocus` (`:38`). PR A's typecheck fails unless it rewrites InfoPopover; Register.tsx and CreateEventForm.tsx change behaviour in PR A while its gates omit osn/auth-ui and musubi/social.
2. PR A turns a CI E2E flow red. `tools/e2e/tests/support/musubi-surfaces.ts:1638` finds Register's InfoPopover by `'[data-popper-positioner] [role="dialog"]'`; `:1639-1652` hold keyframes `ui-enter`/`ui-exit`, `:185-190` assert "part-faded half-way out". Run by `tools/e2e/tests/flows/musubi-passkey.flow.ts:124`.
3. Exit motion not kept. `popover.tsx:72` exits with `data-[closed]:animate-out fade-out-0 zoom-out` held by `createExitHold`; plan keeps only entry motion. Tooltip closes at once (`tooltip.tsx:48-49`) so needs `[data-ending-style] * { transition: none }` plus a "leaves in one frame" test. `@shared/ui` ships no CSS, so the rule must be Tailwind classes on the content.
4. Review Focus 4 contradicts Tooltip's tested contract (hover only, non-focusable span, no tab stop, panel aria-hidden, no aria-describedby: `tooltip.tsx:29-43`, `wiki/shared/component-library.md:389-420`, `cire/host/tests/components/RsvpView.badges.browser.test.tsx:186-202`). UI SDK `tooltip` labels/describes its trigger, opens on focus (`popup-hover-presets.js:19`), keeps content mounted while closed (breaks `RsvpView.badges.browser.test.tsx:143,181,198`), has a fixed warm window (300 ms skip at `tooltip.tsx:16` cannot be kept), and costs per-row roots (`component-library.md:441-457`). Unweighed options: UI SDK popover with `openOnHover` + `render` role=tooltip (ActionTip's way), or one controller per list.
5. Review Focus 1's premise is false: `pulse/web/src/components/ShareEventButton.tsx:170-206` renders Popover and Dialog as `<Show>` siblings. The real Popover-inside-Kobalte-Dialog case is Register's InfoPopover in `musubi/social/src/components/AuthDialogs.tsx:95-100`.

## Medium
6. `popover.tsx:75` sets `data-kb-top-layer` so Kobalte Dialog's aria-hidden walk skips the panel (`component-library.md:221-236`, `shared/ui/tests/ui/info-popover.dom.test.tsx:66-80`, `wiki/decisions/native-dialog-over-kobalte.md:73`). Without `showPopover`, UI SDK portals to body unless `container` given; a Kobalte Dialog is `div[role=dialog]`, so `closest("dialog")` gives null. Keep `data-kb-top-layer` until phase 4 and keep the dom test.
7. `portalMount()` (`shared/ui/src/ui/portal-mount.ts:27-31`) finds the open modal itself, matching only `dialog:modal` (`:20-22`); the plan pushes that onto callers and a bare `closest("dialog")` catches non-modal dialogs. Wrapper should resolve container from its trigger (`closest('dialog:modal, [role="dialog"]')`), prop as override.
8. Missed callers/tests: shared/ui `tests/overlay-motion.browser.test.tsx` (`:370` reads `--kb-popper-content-transform-origin`), `overlay-motion.look.browser.test.tsx`, `popover-in-modal.browser.test.tsx`, `ui/exit-hold.browser.test.tsx` (needs new host; Dialog/DropdownMenu still use exit-hold), `ui/markup-props.test.tsx:44` (refusal test; keep `SafeProps`), `ui/info-popover.dom.test.tsx`, `tooltip-timing.browser.test.tsx`; cire/host `GuestsStack.browser.test.tsx:725-779` (check at `:755-759` goes vacuous), `RsvpView.badges.browser.test.tsx`; pulse/web `CreateEventForm.dom.test.tsx`, `ShareEventButton.dom.test.tsx`, `tests/styles/share-sheet-*.browser.test.tsx`; musubi/social `AuthDialogs.tsx`, `AuthorizeSignIn.tsx:91`; `tools/lab/tests/stories.dom.test.tsx`; E2E `musubi-surfaces.ts`; wiki `frontend-patterns.md:150,600`, `component-library.md:1188-1210,1304-1332,3078-3079`, `native-dialog-over-kobalte.md:73`; `shared/design-tokens/src/tokens.css:376`.
9. "`git grep -n createPanelFocus` prints nothing" can never pass (CHANGELOGs, plans, spec). Scope to `'*.ts' '*.tsx'`. `createOpenedBy` already gone.
10. Moving phase-2 cire/host popovers onto shared Popover is scope creep: each has its own motion, alignment flip, container and focus rules; none is a `@shared/ui` caller (`stacked-prs.md:249-258`); RunTimeEditor/ModuleSidebar fail Stryker (#2822). RailTip (`ModuleSidebar.tsx:95-128`) is the opposite of the passive Tooltip.
11. `osn/auth-ui` and `tools/lab` have no `test:browser`. PR A gates skip `tools/lab test:run` and musubi/social. `test:mutation --changed` hits #2822; handoff workaround missing. Browser tiers one at a time (port 23315).
12. `cire-event-details` E2E touches no Tooltip. Only `musubi-passkey` touches the family. Spec line 149 wants each phase to name the E2E flow that gains a section.
13. `build` does not exercise `optimizeDeps.exclude` (dev-only) nor CSS order; reader uncited. tools/lab gets CSS via `tools/lab/src/lab.css:9` importing `musubi/social/src/App.css`. `@shared/ui` must itself declare `@ui-sdk/solid`/`@ui-sdk/core` (isolated install). `osn/auth-ui` dep buys nothing; apps need only `@ui-sdk/core` for CSS. shared/ui and cire/ui test stylesheets lack `layer.css`.
14. Grow corner: `popover.tsx:72`, `tooltip.tsx:95` use `--kb-popper-content-transform-origin`; must derive from `data-side`/`data-align` as phase 2 did.
15. `cire/ui/src/dietary-presets-popover.tsx:40` `placement="bottom-start"` relies on Kobalte's alignment flip; InfoPopover's `placement` must map to side/align.
16. `popover-in-modal.browser.test.tsx:60-68` asserts clipping inside a frame modal; `dietary-presets-popover.tsx:32` DEFERs to #1089. Top layer likely ends clipping; plan does not say what then.

## Low
17. No forced-colours focus test though `popover.tsx:70` sets `base:outline-none`.
18. Review Focus 2's file should be `SignUpFlow.browser.test.tsx:117`, not SignInFlow (`showRegister={false}` at `:102`). `shared/ui/tests/tooltip.browser.test.tsx` exists already; existing InfoPopover test is `tests/ui/info-popover.dom.test.tsx`.
19. Plan never says which PR closes #2803; never says to update `scripts/bundle-size-budgets.txt` for cire/host.
20. pulse/web and musubi/social take on UI SDK's popup engine (~49 KB gzip) while still shipping Kobalte; measure first load vs lazy chunk.

## Sound
Phase 2 merged; scripts exist except item 11; `popover-open.ts` has one importer (`GuestsEditor.tsx:69`); cire/ui popover renders only in cire/host; only cire/host has UI SDK setup; Escape inside a Kobalte Dialog safe (UI SDK prevents default first; Kobalte skips prevented events).

# Run 2 — after the shape change (plan at 7c5d7b6e2)

14 findings: 1 high, 7 medium, 6 low.

1. (high) With no portal target UI SDK renders the panel in place (`@ui-sdk/solid/dist/popup.js:33-48`; `portalTarget(undefined)` is null with a top layer, `@ui-sdk/core/dist/foundation/platform/platform.js:26-29`). Kobalte portalled to body; phase 2 passed `container={document.body}` (`cire/host/src/components/ActionTip.tsx:200`). RSVP badge tips would inherit `whitespace-nowrap` (`RsvpView.tsx:1076-1083`, `:1091-1097`; texts at `:203`, `:208`); Register's InfoPopover pointer events would reach a Kobalte sheet's drag handler (`shared/ui/src/ui/dialog.tsx:306-335`, `:541`).
2. (medium) `portal-mount.ts:27-31` takes the last `dialog:modal` in the document, not `closest`, and never `[role="dialog"]`, which every UI SDK panel carries. Without the Popover API the rule would portal into Kobalte's translated, scrolling `DialogContent` (`dialog.tsx:141`, `:659`) — #1089's clipping. GuestsEditor's popover has no trigger (`GuestsEditor.tsx:761-783`).
3. (medium) PR A needs `anchor`, `initialFocus`/`finalFocus`, an outside-press filter in `onOpenChange` (controlled popovers ignore `details.cancel()`, `foundation/kernel/details.d.ts:171`; today `GuestsEditor.tsx:776-779`), and the alignment flip (`dietary-presets-popover.tsx:40`).
4. (medium) Kobalte's non-modal popover moves no focus in (`@kobalte/core/dist/popover/DNth4B1F.js:115-120`; `component-library.md:1329`); UI SDK `initialFocus` defaults to `"auto"` (`popover.d.ts:141-144`). No default chosen.
5. (medium) `cire/ui` declares no `@ui-sdk/core`; isolated install, so its test stylesheet cannot resolve `layer.css`.
6. (medium) "ActionTip's way" misdescribed: it is one page-level `TipLayer` (`ActionTip.tsx:59-90`, `:196-215`), the per-list option the first run raised.
7. (medium) The Tooltip's new tab stop has no focus-ring requirement; an outside ring would be clipped by `RsvpView.tsx:1078`.
8. (medium) `ColorPicker.tsx:13`, `:163` is a phase-2 UI SDK popover the plan omits; ActionTip is unmentioned outside PR C.
9. (low) Wrong citations: `tokens.css:376` (stale text is `:322`, `:329`, `:349`, `:375-377`); corner lives in `global.css:1189-1202`, not `droplet.ts`; clipping test is `popover-in-modal.browser.test.tsx:66-74`.
10. (low) `overlay-motion.browser.test.tsx:362` loops over popover, tooltip and menu; DropdownMenu stays on Kobalte, so the loop splits.
11. (low) UI SDK's reason for the exclude is one shared core copy (`@ui-sdk/core/skills/ui-sdk/references/build-interface.md:106`); a dev-server open passes either way. tools/lab needs no dependency.
12. (low) Only `cire/host/vitest.config.ts` has a `browser-touch` project (`scripts/tests/browser-touch-files.test.ts:6`).
13. (low) Kobalte `gutter` defaulted to 0 (`@kobalte/core/dist/popper/DmYRMMWm.js:151`); UI SDK `sideOffset` defaults to 4 (`position.js:225`).
14. (low) PR B deleted rules it also kept; `cire-rsvp` never opens Guests (`cire-rsvp.flow.ts:48`); `cire-seating` does (`:75`, `:491`).

Sound: test and source paths exist; `createPanelFocus` only in GuestsEditor/popover-open; dev scripts exist; `test:e2e <flow>` filters (`tools/e2e/src/launcher.ts:356`); CI runs E2E on stacked PRs (`ci.yml:6`); `holdOverlay` works with UI SDK's exit wait (`overlay-frames.ts:65-78`); UI SDK's exit waits for keyframes too (`foundation/motion/presence.js:153-176`); app browser tests import app stylesheets; lab layer order holds; UI SDK `anchor` and `anchor-hidden` cover GuestsEditor.
