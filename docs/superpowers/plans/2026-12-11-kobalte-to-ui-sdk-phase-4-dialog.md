# Kobalte to UI SDK, phase 4: `@shared/ui` Dialog — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every `@shared/ui` `Dialog` caller that fits the native `Modal` uses it; `Dialog` is a house wrapper on `@ui-sdk/solid/dialog` for the rest; no Kobalte dialog renders anywhere, and every popover, info popover and tooltip opened inside a dialog still works.

**Architecture:** Two stacked pull requests. PR A moves the callers that fit onto `Modal`. PR B rebuilds `Dialog` on UI SDK, updates the remaining callers, teaches the shared portal target to find an open UI SDK dialog, and removes the Kobalte-dialog workarounds phase 3 added.

**Tech Stack:** Solid 2, `@ui-sdk/solid` 0.1.0-beta.25 (`dialog`, `dialog-parts`), `@ui-sdk/core` (`foundation/popups/modal.js`, `sheet-*`), Vitest browser tier, E2E suite.

**Spec:** `docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md`

**Issue:** englishstreetventures/osn#2804 (epic #2800). Phase 3 (#2803; stack #2844: #2840, #2843, #2845) must have merged. This plan was revised against #2845's head `0671bf03e`, which is `main` as phase 3 leaves it; the branches are cut from `origin/main` once it merges.

## Global Constraints

- As phase 3's Global Constraints: UI SDK pinned exact; setup already in `musubi/social`, `pulse/web`, `tools/lab`, `cire/host`; no new budget lines, totals quoted per app; drafts, owner marks the top ready; changesets; no comments; tests under `tests/`; cire mutation testing.
- `@shared/ui`'s `Modal` stays on the platform `<dialog>` (`wiki/decisions/native-dialog-over-kobalte.md`).
- Closing a dialog returns the focus to the element focused before it opened.
- UI SDK's `sheet-presentation` chunk never loads: the wrapper passes UI SDK `presentation="dialog"` always, and the house sheet (below `md`, any pointer, `dialog.tsx:145-151,163-166`) and its `sheetDrag` stay. UI SDK's own sheet switches at a different point (`"auto"`: `(max-width: 640px) and (pointer: coarse)`, `@ui-sdk/core` `foundation/popups/presentation.js:10-16`) and would change the look at 641–767px. `musubi/social`'s `ResponsiveDialogContent.tsx` still decides whether a house sheet is wanted.
- The UI SDK `Dialog` panel portals to `document.body`, as Kobalte's did (`dialog.tsx:100-102,659`). Without a container UI SDK renders it in place (`@ui-sdk/solid` `popup.js:32-35`), inheriting the caller's text styles, hover and DOM position.
- No look a user would notice changes, for either move. Screenshots before and after in each pull request, phone (390px) and desktop, both themes.
- `@shared/ui` `DropdownMenu` stays on Kobalte until phase 5 and keeps its own `data-kb-top-layer` (`shared/ui/src/ui/dropdown-menu.tsx:207`).

- Stress-plan findings: `docs/superpowers/plans/2026-12-11-kobalte-to-ui-sdk-phase-4-dialog.PLAN-REVIEW.md`.

## Decided

- **Dialog callers (owner, 2026-12-11):** "dialog can move to native modal instead if it fits". Each caller moves to `Modal` where it fits; `Dialog` is rebuilt on UI SDK only for the rest. Posted on #2804: https://github.com/englishstreetventures/osn/issues/2804#issuecomment-7612733222
- **The two pulse dialogs (owner, 2026-12-15): "Move, extend Modal".** `RsvpModal` and `DiscoveryFilters` move to `Modal`, and `Modal` gains a general sticky header with the scroll-edge fade and a width option, so both keep their look. Posted on #2804: https://github.com/englishstreetventures/osn/issues/2804#issuecomment-7722947314
- **What "fits" means:** a caller fits `Modal` when it needs none of what `Modal` cannot do (`shared/ui/src/ui/modal.tsx`): a refusable Escape (`Modal` refuses only the backdrop press, `:308`; Escape always closes, `:291`), sheet drag-to-dismiss, the `bottom` presentation, or a focus hand-over to another dialog. A look difference is closed by extending `Modal` with a general option (owner, above), never by one named for a caller.
- **Per caller** (inventory at `0671bf03e`; no caller has a `DropdownMenu` inside it, so the former "nested menus" pull request is dropped):

| Caller | Goes to | Why |
|---|---|---|
| `pulse/web/src/components/RsvpModal.tsx:64-132` | `Modal` | centred, controlled, no refusal, only `Tabs` inside |
| `pulse/web/src/explore/DiscoveryFilters.tsx:82-221` | `Modal` | centred, controlled, form inside, no refusal |
| `pulse/web/src/components/ShareEventButton.tsx:195-210` | `Dialog` | phone sheet with drag-to-dismiss (`presentation="sheet"`, `:201`) |
| `cire/host/src/components/MenuSheet.tsx:33-54` | `Dialog` | `presentation="bottom"` with drag; `onCloseAutoFocus` (`:37-41`) |
| `musubi/social` `AuthDialogs`, `CreateProfileSheet`, `ProfilesSection`, `ConnectionsPage`, `OrgDetailPage`, `OrganisationsPage` (through `ResponsiveDialogContent.tsx`) | `Dialog` | sheet with drag; `dismissible` refuses Escape (`AuthDialogs.tsx:120`, `OrgDetailPage.tsx:695,758,791`); `AuthDialogs` swaps one dialog for the other (`openAfterClose`, `:60-73`) |
| `osn/auth-ui` `RecoveryCodesView`, `SessionsView`, `StepUpDialog` | `Dialog` | sheet; `RecoveryCodesView` closes its confirm dialog and opens `StepUpDialog` in the same tick (`:282-283`), a hand-over; `StepUpDialog` refuses Escape while busy (`:539`) and hands focus back to a disabled opener later (`:285-295,456-466`). `StepUpDialog` is never opened over another open dialog: `PasskeysView`/`TotpView` are page views (`musubi/social/src/components/SecuritySection.tsx:81-114`), and musubi's `StepUpSheet` renders on pages. |
| `osn/auth-ui` `AuthHeader`, `DialogActions` | `Dialog` parts | `DialogHeader`/`DialogTitle`/`DialogFooter` inside the dialogs above |
| `tools/lab` stories | both | the Dialog stories stay; the `Modal` story (`overlays.story.tsx:581`) gains the new header and width options |

## Review Focus

1. A `Popover`, `InfoPopover` or `Tooltip` inside a UI SDK `Dialog` opens, takes a press and closes. UI SDK already keeps a popup whose trigger is in a modal layer out of that layer's inert walk (`@ui-sdk/solid` `popup.js:285-292,738-741,877-889`), so `portalMount` (`shared/ui/src/ui/portal-mount.ts:29-33`, which finds only `dialog:modal`) may need no change; the `Tooltip` has no UI SDK trigger (`tooltip.tsx:240-254`) and is the likeliest to fail. Cases: `osn/auth-ui` `Register.tsx:835`'s `InfoPopover` in the sign-up dialog; `cire/host` `ModuleSidebar.tsx:221`'s locked-row card in `MenuSheet`; a `Tooltip` in a dialog.
2. The hand-over: one `Dialog` closing while another opens in the same tick (`RecoveryCodesView.tsx:282-283`, `AuthDialogs.tsx:60-73`): the new one takes the focus and is not inert; closing it returns the focus where it does today. `StepUpDialog` with a disabled opener: the focus goes back to the opener once it is enabled (`osn/auth-ui/tests/StepUpDialog.dom.test.tsx:1201-1245`), not to a neighbour (UI SDK's fallback, `popup.js:530-570`).
3. `musubi/social` `ResponsiveDialogContent.tsx` at 390px and at 700px: the layout and drag-to-dismiss it has today (house sheet below `md`, any pointer).
4. Escape closes the top dialog only; a popover inside it closes first. Guard test: green before and after.
5. A dialog opened from a menu item returns the focus to the menu's trigger, not `<body>`, when the item's menu has closed.
6. `dismissible={false}` refuses Escape, outside press and drag. Guard test: green before and after.
7. A toast shown while a UI SDK `Dialog` is open takes a press (UI SDK keeps only elements present at open, `@ui-sdk/core` `foundation/popups/modal.js:220-229,307-321`; the toaster, `shared/toast/src/Toaster.tsx:74-80`, carries no live attribute). Case: "Link copied" from `ShareEventButton.tsx:91`.
8. `pulse/web` `RsvpModal` and `DiscoveryFilters` on `Modal`: same width, padding, height cap, sticky header with scroll-edge fade, as today; Escape and the backdrop close; focus returns to the opener; the dialog is named. Entry motion becomes `Modal`'s.

---

### PR A — `refactor/shared-ui-sdk-dialog-modal-callers`: `Modal` header and width; `RsvpModal` and `DiscoveryFilters` onto it

A `designer` task: it adds a visible option to a shared component (`design-system` skill; `wiki/shared/component-library.md`).

**Files:**
- Modify: `shared/ui/src/ui/modal.tsx` (a general sticky header part or prop with the scroll-edge fade `DialogHeader` has today, `dialog.tsx:693-719`; a width option beside the fixed `base:max-w-ui-sm`, `:320`), `pulse/web/src/components/RsvpModal.tsx`, `pulse/web/src/explore/DiscoveryFilters.tsx`, `tools/lab/src/stories/shared-ui/overlays.story.tsx`
- Test: `shared/ui/tests/modal.browser.test.tsx`; `pulse/web/tests/components/RsvpModal.dom.test.tsx`, `pulse/web/tests/explore/DiscoveryFilters.dom.test.tsx`, `pulse/web/tests/styles/rsvp-modal-scroll.browser.test.tsx` (`:54-62`: panel does not scroll, list does, header `::after` fade opacity 0 at the top), `pulse/web/tests/styles/token-contract.browser.test.tsx`; a new `pulse/web/tests/components/discovery-filters.browser.test.tsx` for Review Focus 8
- Wiki: `wiki/shared/component-library.md` (Modal API), `wiki/decisions/native-dialog-over-kobalte.md` (Modal now hosts two pulse dialogs)
- Also carries this plan and its `PLAN-REVIEW.md`.

- [ ] Before screenshots of both dialogs (390px and 1280px, light and dark), and of every `cire/*` `Modal` caller that the change could touch, from `main`.
- [ ] Tests first: `Modal`'s new header sticks and fades on scroll, width option applies; the existing cire `Modal` tests unchanged and green.
- [ ] `DiscoveryFilters` resets its draft from the applied filters each time it opens (the intent of `:84-86`, which never runs today because the parent opens it, `pulse/web/src/routes/index.tsx:182-186,198`), with a test.
- [ ] Move both callers onto `Modal`. Unchanged at rest: width 32rem (`max-w-lg`), padding, height cap `85dvh`, sticky header and its fade, surface.
- [ ] Gates: `bun run typecheck`, `bun run lint`, `bun run fmt:check`; `test:run` in `shared/ui`, `pulse/web`; `test:browser` in `shared/ui`, `pulse/web`, `cire/host` (Modal callers); `test:mutation --changed` in `cire/host` only if a cire file changes; JavaScript totals for `pulse/web`, `cire/host`, `cire/invites`, `cire/landing`.

### PR B — `refactor/shared-ui-sdk-dialog`: `Dialog` on UI SDK

**Files:**
- Modify: `shared/ui/src/ui/dialog.tsx` (796 lines; exports `Dialog`, `DialogTrigger`, `DialogClose`, `DialogPortal`, `DialogOverlay`, `DialogContent`, `DialogHeader`, `DialogFooter`, `DialogTitle`, `DialogDescription`), `shared/ui/src/ui/popover.tsx` (`data-kb-top-layer` `:220,230`; `pointer-events-auto` `:83`), `shared/ui/src/ui/tooltip.tsx` (`data-kb-top-layer` `:257`; `pointer-events-auto` `:15`); `shared/ui/src/ui/portal-mount.ts` only if Review Focus 1 goes red
- Keep: `shared/ui/tests/test-support/browser-setup.ts:40` (`DropdownMenuContent` still writes `data-kb-top-layer`, `dropdown-menu.tsx:207`, until phase 5)
- Modify (callers): `cire/host/src/components/MenuSheet.tsx`, `cire/host/src/components/ModuleSidebar.tsx:221` if the container lookup changes; `musubi/social/src/components/AuthDialogs.tsx`, `CreateProfileSheet.tsx`, `ProfilesSection.tsx`, `ResponsiveDialogContent.tsx`, `pages/ConnectionsPage.tsx`, `pages/OrganisationsPage.tsx`, `pages/OrgDetailPage.tsx`; `osn/auth-ui/src/AuthHeader.tsx`, `DialogActions.tsx`, `RecoveryCodesView.tsx`, `SessionsView.tsx`, `StepUpDialog.tsx`; `pulse/web/src/components/ShareEventButton.tsx`; `tools/lab` stories (`shared-ui/overlays.story.tsx`, `shared-ui/overview.story.tsx`, `osn-auth-ui/auth-header.story.tsx`, `osn-auth-ui/settings-bench.tsx`); `tools/oxlint/house/tests/no-base-variant-at-call-site.test.ts`; `tools/e2e/tests/support/overlay-frames.ts` (`:56` reads `data-expanded`; `:60-64` takes the scrim as `panel.previousElementSibling`)
- Test: `shared/ui/tests/dialog.browser.test.tsx`, `dialog-default.browser.test.tsx` (`:84` timings), `dialog-drag.browser.test.tsx`, `dialog-scroll-edge.browser.test.tsx`, `overlay-motion.browser.test.tsx` (`:541,887`), `overlay-motion.look.browser.test.tsx`, `otp-input.browser.test.tsx`, `popover.browser.test.tsx`, `info-popover.browser.test.tsx`, `ui/info-popover.dom.test.tsx`, `tooltip.browser.test.tsx`; `musubi/social/tests/App.browser.test.tsx`, `App.dialogs-load-failure.browser.test.tsx`, `components/ResponsiveDialogContent.browser.test.tsx`, `components/SignInFlow.browser.test.tsx`, `components/AuthHeader.browser.test.tsx`, `components/CheckEmailView.layout.browser.test.tsx`; `osn/auth-ui/tests/*.dom.test.tsx` (`StepUpDialog.dom.test.tsx:1201-1245`); `pulse/web/tests/styles/token-contract.browser.test.tsx`, `pulse/web/tests/styles/share-sheet-motion.browser.test.tsx` (`:49`); `cire/host/tests/styles/scroll-gutter.browser.test.tsx`, `cire/host/tests/components/ModuleSidebar.keyboard.browser.test.tsx`
- Wiki: `wiki/shared/component-library.md`, `wiki/shared/frontend-patterns.md`, `wiki/conventions/testing-patterns.md`, `wiki/conventions/browser-tests.md`, `wiki/conventions/component-lab.md`, `wiki/musubi/social.md`, `wiki/musubi/social-mobile-ux.md`, `wiki/decisions/native-dialog-over-kobalte.md`
- Changesets: `@shared/ui`, `@osn/auth-ui`, `@musubi/social`, `@pulse/web`, `@cire/host`, `@tools/lab`, `@tools/e2e`, `@tools/oxlint` as touched.

- [ ] Before writing code, `NEW-FEAT.md` holds a table: each Kobalte hook or context read a caller or `dialog.tsx` uses → its UI SDK replacement (`onOpenChange` details with `reason`/`cancel`, `onDismissAttempt`, `initialFocus`, `finalFocus`, `onOpenChangeComplete`; `@ui-sdk/core` `components/dialog/dialog.d.ts:120-185,226-245`) → the test that holds it. Rows at least: `dismissible`; `onEscapeKeyDown` and `onInteractOutside` (`AuthDialogs.tsx:118-124`, FocusEvent filter); `onOpenAutoFocus`/`onCloseAutoFocus` (`AuthDialogs.tsx:60-73,97-98`, `MenuSheet.tsx:37-41`, `CreateProfileSheet.tsx:55-58`, `ResponsiveDialogContent.tsx:46-74`, `SessionsView.tsx:92-97`, `StepUpDialog.tsx:456-466` with `handOver` `:285-295`; `finalFocus="none"` while the opener is disabled); `sheetDrag`'s reads of Kobalte's context (`overlayRef`, `contentRef`, `close`, `isOpen`, `dialog.tsx:222-235,439-441,562-579`); motion keyed on `data-expanded`/`data-closed` (`dialog.tsx:104-114,160-170`) → UI SDK's `data-open`/`data-closed`/`data-starting-style`/`data-ending-style` (`@ui-sdk/core` `foundation/motion/presence.js`).
- [ ] Tests first in `shared/ui/tests/dialog.browser.test.tsx`: Review Focus 2, 5 and 7 red against the Kobalte `Dialog` or a wrapper without the fix; 1 written against unchanged `portalMount` (change it only if red, picking the most recently opened dialog, never DOM order, with a test on a browser without the Popover API); 4 and 6 as guard tests.
- [ ] `Dialog` on `@ui-sdk/solid/dialog`, panel portalled to `document.body`, UI SDK `presentation="dialog"`, house `sheetDrag` kept, the toaster passed as a persistent element; drop `createExitHold`, the polymorphic `as` types and the Kobalte hooks; the export list may shrink, with every caller updated. A popup that closes at once carries `[data-ending-style]` → `transition: none` (beta.25 waits on running transitions).
- [ ] Remove the Kobalte-dialog workarounds: `data-kb-top-layer` and `pointer-events-auto` on the popover and tooltip panels, `DialogContent`'s `onInteractOutside` exemption (`dialog.tsx:643`). Each wrapper test that relied on them is rewritten, not deleted.
- [ ] `git grep -n '@kobalte/core/dialog' -- '*.ts' '*.tsx' ':!tools/oxlint'` prints nothing.
- [ ] Gates: `bun run typecheck`, `bun run lint`, `bun run fmt:check`; `test:run` in `shared/ui`, `osn/auth-ui`, `musubi/social`, `pulse/web`, `cire/host`, `tools/lab`, `tools/e2e` if it has one; `test:browser` in `shared/ui`, `musubi/social`, `pulse/web`, `cire/host` (`osn/auth-ui` and `tools/lab` have none: `osn/auth-ui/package.json:39-41`, `tools/lab/package.json:19-20`); `test:mutation --changed` in `cire/host`; `CLAUDECODE= bun run test:e2e` (sign-up, step-up and share flows open dialogs: `git grep -ln 'dialog' tools/e2e/tests`); JavaScript totals for each app.

## Coordination

- #2846 (flaky `ModuleSidebar.keyboard` test) is being fixed on `fix/flaky-cire-host-modulesidebar-sheet-tab` by another session. Its fix changes `ModuleSidebar.tsx:221`'s container to the row's parent inside a dialog and depends on Kobalte's focus trap. PR B starts from `main` after that fix merges if it has, and re-checks that test against UI SDK's focus trap.
- PR A and PR B both edit `tools/lab/src/stories/shared-ui/overlays.story.tsx` and the wiki's `component-library.md`; PR B is cut from PR A.
