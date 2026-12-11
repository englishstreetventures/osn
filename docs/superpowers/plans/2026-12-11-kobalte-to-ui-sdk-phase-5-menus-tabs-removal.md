# Kobalte to UI SDK, phase 5: menus, tabs, and Kobalte out — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No Kobalte anywhere in the monorepo, and `cire/host` measured without it against the baseline.

**Architecture:** Three stacked pull requests: `@shared/ui` `DropdownMenu`, `@cire/ui` `message-info-menu`, `@shared/ui` `Tabs`. The top one removes `@kobalte/core` from every `package.json`, deletes the Kobalte-era helpers and CSS, and records the measurement. If phase 4 moved `DropdownMenu` already, PR A here is dropped.

**Tech Stack:** Solid 2, `@ui-sdk/solid` (`menu` or `trigger-menu`, `separator`, `tabs`), Vitest, E2E suite.

**Spec:** `docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md`

**Issue:** englishstreetventures/osn#2805 (epic #2800). Phase 4 (#2804) must have merged.

The phase's session runs `stress-plan` on this plan against `main` as phase 4 left it.

## Global Constraints

- As phase 3's Global Constraints (UI SDK pinned exact, setup, no new budget lines, drafts, changesets, no comments, tests under `tests/`, cire mutation testing).
- `cire/vendor` gains the UI SDK setup in PR A: it renders `DropdownMenu` (`ProfileMenu.tsx`) and `message-info-menu` (through `VendorEnquiryThread.tsx` and `@cire/ui/message-thread`). It has a budget line (`scripts/bundle-size-budgets.txt`); trim first, then the owner's word for a raise.
- `cire/host/DESIGN.md` §4: menus open with `menu-pop` and close at once.
- Menus keep their keyboard behaviour: arrow keys, Home and End, typeahead, Escape returning the focus to the trigger.

## Review Focus

1. Menu typeahead and arrow keys in `cire/host`'s `GuestTable.tsx` and `SeatingView.tsx` menus.
2. `cire/vendor`'s profile menu and message-info menu on a phone-sized viewport (390px).
3. `pulse/web` `RsvpModal.tsx`'s `Tabs` inside its dialog: arrow keys move between tabs.
4. A menu item that opens a dialog: the focus lands in the dialog and returns to the menu trigger on close.
5. Apps whose bundle drops: each budget line comes down to its new measured total, not left with slack.

---

### PR A — `refactor/shared-ui-sdk-dropdown-menu`: `DropdownMenu`

**Files:**
- Modify: `shared/ui/src/ui/dropdown-menu.tsx` (501 lines), `shared/ui/src/ui/menu-classes.ts` and `menu-touch-classes.ts` if their selectors name Kobalte attributes
- Modify (callers): `cire/host/src/components/GuestTable.tsx`, `invite/InviteBuilder.tsx`, `ProfileMenu.tsx`, `SeatingView.tsx`, `WeddingSwitcher.tsx`; `cire/vendor/src/components/ProfileMenu.tsx`; `musubi/social/src/components/AccountMenu.tsx`, `ThemeToggle.tsx`; `pulse/web/src/components/Header.tsx`, `explore/ExploreNav.tsx`; `tools/lab` stories; `cire/host/tests/styles/scroll-gutter.browser.test.tsx`
- Modify (setup): `cire/vendor`'s global stylesheet and Astro config, `cire/vendor/package.json`
- Test: `shared/ui/tests/dropdown-menu.browser.test.tsx`, the callers' tests

- [ ] Tests first for Review Focus 1 and 4 in `shared/ui/tests/dropdown-menu.browser.test.tsx`.
- [ ] `DropdownMenu` on UI SDK's `menu`; drop `createExitHold` and the polymorphic types.
- [ ] Gates: `bun run typecheck`, `bun run lint`, `bun run fmt:check`, `test:run` and `test:browser` in each package above, `test:mutation --changed` in cire packages, `bun run --cwd cire/vendor build` against its budget.

### PR B — `refactor/cire-ui-sdk-message-info-menu`: `message-info-menu`

**Files:**
- Modify: `cire/ui/src/message-info-menu.tsx` (Kobalte `dropdown-menu` and `separator`); `cire/ui/package.json` (remove `@kobalte/core`)
- Test: `cire/ui/tests/message-thread.dom.test.tsx`, `message-thread.browser.test.tsx`

- [ ] Built on PR A's `DropdownMenu` and UI SDK's `separator`.
- [ ] Gates as PR A for `cire/ui`, `cire/host`, `cire/vendor`.

### PR C — `refactor/shared-ui-sdk-tabs-kobalte-out`: `Tabs`, and Kobalte removed

**Files:**
- Modify: `shared/ui/src/ui/tabs.tsx`; callers `pulse/web/src/components/RsvpModal.tsx` and `tools/lab` stories
- Modify: `shared/ui/package.json` (remove `@kobalte/core`), `bun.lock`
- Delete: `shared/ui/src/ui/exit-hold.ts` and its `package.json` export, once `git grep -n exit-hold` finds only it
- Modify: `cire/host/src/styles/global.css` (the `menu-pop` `[data-expanded]` selector, `--kb-popper-content-transform-origin`, and droplet exit rules written for Kobalte)
- Modify: `tools/oxlint/house/tests/no-base-variant-at-call-site.test.ts:61`, `scripts/tests/version-commits.ts:28,133`, `.hallmark/preflight.json:11` (name a package that still exists, or keep the string and say why)
- Modify: `scripts/bundle-size-budgets.txt` (each line to its new measured total)
- Modify: `wiki/decisions/ui-sdk-pilot.md` or a new `wiki/decisions/` page (invoke `write-wiki`), `wiki/shared/component-library.md`

- [ ] `Tabs` on `@ui-sdk/solid/tabs`; test Review Focus 3.
- [ ] `git grep -n '@kobalte' -- '*.ts' '*.tsx' '*package.json'` prints nothing; `bun install --frozen-lockfile`; `grep -c '@kobalte/' bun.lock` prints 0.
- [ ] Measure `cire/host` as the spec's §Baseline says: build with `vite.build.sourcemap: true` in a scratch copy, assign each output byte to its source package through the sourcemap, scale each chunk's gzip level 9 size by that share; JavaScript only; report total and first load. Measure `musubi/social`, `pulse/web` and `tools/lab` JavaScript totals against those on `9d55da1fd`.
- [ ] Record both in `wiki/decisions/`.
- [ ] Gates: the full `bun run typecheck`, `bun run lint`, `bun run fmt:check`, `bun run test`, `bun run test:browser`, `CLAUDECODE= bun run test:e2e`.
