# Kobalte to UI SDK, phase 4: `@shared/ui` Dialog — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `@shared/ui`'s `Dialog` is a house wrapper on `@ui-sdk/solid/dialog`, every caller uses it, and no Kobalte popup renders inside one.

**Architecture:** Up to two stacked pull requests. PR A moves any Kobalte `DropdownMenu` that renders inside a house `Dialog` (found by the first step below). PR B rebuilds `Dialog` and updates every caller. UI SDK's modal makes everything outside an open dialog inert (`applyInert`, `inertOutside` in `@ui-sdk/core` `dist/foundation/popups/modal.js`), so a Kobalte popup portalled to `<body>` would stop working; that is why PR A goes first.

**Tech Stack:** Solid 2, `@ui-sdk/solid` (`dialog`, `menu` or `trigger-menu`), Vitest browser tier, E2E suite.

**Spec:** `docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md`

**Issue:** englishstreetventures/osn#2804 (epic #2800). Phase 3 (#2803) must have merged.

The phase's session runs `stress-plan` on this plan against `main` as phase 3 left it. Its first step is a decision for the owner, below.

## Global Constraints

- As phase 3's Global Constraints: UI SDK pinned exact; setup already in `musubi/social`, `pulse/web`, `tools/lab`, `cire/host`; no new budget lines, totals quoted per app; drafts, owner marks the top ready; changesets; no comments; tests under `tests/`; cire mutation testing.
- `@shared/ui`'s `Modal` stays on the platform `<dialog>` (`wiki/decisions/native-dialog-over-kobalte.md`).
- Closing a dialog returns the focus to the element focused before it opened.
- The `sheet-presentation` chunk (13.5 KB gzip) loads only for `presentation="sheet"` or `"auto"` on a coarse pointer; the wrapper sets `presentation` on purpose, and `musubi/social`'s `ResponsiveDialogContent.tsx` decides whether a sheet is wanted.

## Owner decision before building

Whether any `Dialog` caller moves to the native `Modal` instead. The session lists each caller with what it uses (`DialogTrigger`, `DialogPortal`, nested popups, sheet layout) and proposes, per caller, `Dialog` or `Modal`, through `AskUserQuestion`. Recommendation to start from: all stay on `Dialog`, since `Modal` was chosen for apps without Kobalte or UI SDK, and every `Dialog` caller already ships UI SDK after phase 3.

## Review Focus

1. A `DropdownMenu` (still Kobalte until phase 5) inside a UI SDK dialog: none may remain after PR A; a test opens each moved one inside its dialog.
2. `osn/auth-ui` `StepUpDialog.tsx` over another dialog: the inner one takes the focus, and closing it returns the focus to the outer one.
3. `musubi/social` `ResponsiveDialogContent.tsx` on a 390px viewport: the layout it has today.
4. Escape closes the top dialog only; a popover inside it closes first.
5. A dialog opened from a menu item returns the focus to the menu's trigger, not `<body>`, when the item's menu has closed.

---

### PR A — `refactor/shared-ui-sdk-dialog-nested-menus` (only if needed)

- [ ] List every `DropdownMenu` that renders inside a house `Dialog`: start from `git grep -l '@shared/ui/ui/dropdown-menu"'` and each file's render tree; also `cire/ui/src/message-info-menu.tsx`'s callers. Record the list in the pull request. If it is empty, skip PR A.
- [ ] Move each found menu's caller onto UI SDK's `menu` through a house wrapper, or move phase 5's `DropdownMenu` pull request here and drop it from phase 5's plan.
- [ ] Test per moved menu: it opens inside its dialog and an item press works.

### PR B — `refactor/shared-ui-sdk-dialog`: `Dialog`

**Files:**
- Modify: `shared/ui/src/ui/dialog.tsx` (789 lines; exports `Dialog`, `DialogTrigger`, `DialogClose`, `DialogPortal`, `DialogOverlay`, `DialogContent`, `DialogHeader`, `DialogFooter`, `DialogTitle`, `DialogDescription`)
- Modify (callers): `cire/host/src/components/MenuSheet.tsx`; `musubi/social/src/components/AuthDialogs.tsx`, `CreateProfileSheet.tsx`, `ProfilesSection.tsx`, `ResponsiveDialogContent.tsx`, `pages/ConnectionsPage.tsx`, `pages/OrganisationsPage.tsx`, `pages/OrgDetailPage.tsx`; `osn/auth-ui/src/AuthHeader.tsx`, `DialogActions.tsx`, `RecoveryCodesView.tsx`, `SessionsView.tsx`, `StepUpDialog.tsx`; `pulse/web/src/explore/DiscoveryFilters.tsx`, `components/ShareEventButton.tsx`, `components/RsvpModal.tsx`; `tools/lab` stories; `tools/oxlint/house/tests/no-base-variant-at-call-site.test.ts`
- Test: `shared/ui/tests/dialog*.test.tsx`, the callers' tests (`musubi/social/tests/App.browser.test.tsx`, `App.dialogs-load-failure.browser.test.tsx`, `components/*Dialog*`, `SignInFlow.browser.test.tsx`; `osn/auth-ui/tests/*.dom.test.tsx`; `pulse/web/tests/styles/token-contract.browser.test.tsx`; `cire/host/tests/styles/scroll-gutter.browser.test.tsx`)

- [ ] Tests first for Review Focus 2, 4 and 5 in `shared/ui/tests/dialog.browser.test.tsx`.
- [ ] `Dialog` on `@ui-sdk/solid/dialog`; drop `createExitHold` and the polymorphic types; the export list may shrink (for example `DialogPortal` if UI SDK needs none), with every caller updated.
- [ ] Gates: `bun run typecheck`, `bun run lint`, `bun run fmt:check`, `test:run` and `test:browser` in every package above; `CLAUDECODE= bun run test:e2e` on the flows that open a dialog (find them with `git grep -ln 'dialog' tools/e2e/tests`).
