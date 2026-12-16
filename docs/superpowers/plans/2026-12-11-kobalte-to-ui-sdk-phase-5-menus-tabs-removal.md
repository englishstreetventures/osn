# Kobalte to UI SDK, phase 5: menus, tabs, and Kobalte out — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No Kobalte anywhere in the monorepo, and `cire/host` measured without it against the baseline.

**Architecture:** Two stacked pull requests. PR A moves every menu: `@shared/ui` `DropdownMenu` and `@cire/ui` `message-info-menu`, together, because `message-info-menu` takes `menuPanelClass("accent")` and would lose its pop and origin if the class strings changed without it. PR B moves `@shared/ui` `Tabs`, removes `@kobalte/core` from every `package.json`, deletes the Kobalte-era leftovers, and records the measurement.

**Tech Stack:** Solid 2, `@ui-sdk/solid` (`menu`, `tabs`), Vitest, E2E suite.

**Spec:** `docs/superpowers/specs/2026-12-11-kobalte-to-ui-sdk-design.md`

**Issue:** englishstreetventures/osn#2805 (epic #2800). Phase 4 (#2804) merged on 2026-12-16 (be37fc2e6).

**Plan review:** `docs/superpowers/plans/2026-12-11-kobalte-to-ui-sdk-phase-5-PLAN-REVIEW.md` (stress-plan, 2026-12-16, against `main` 2931180f5).

## Decided

- Menu `modal`: every house menu uses UI SDK's `modal: "pointer"` — an outside press closes it; no scroll lock; the page is not inert. Owner, 2026-12-16: "Pointer (Recommended)" (#2805 comment 7758401712). So cire/vendor's live-region suppressions keep their premise, and no menu needs the `oxlintrc.json` vendor override widened.
- Phone presentation: **open** — the owner asked to see an anchored popover and a bottom sheet rendered at 390px before choosing. PR A is not dispatched until this is answered.
- Bundle budgets: until phase 5 ends, each line is set to its measured total without asking (owner, 2026-12-11). This replaces "trim first, then the owner's word for a raise".

## Global Constraints

Listed here in full; phase 3's plan is not inherited by reference (two of its lines — "`@shared/ui` keeps `@kobalte/core` until phase 5" and "keeps `data-kb-top-layer`" — are false for this phase).

- UI SDK pinned exact (`0.1.0-beta.25`); its setup (global stylesheet import, Astro/Vite `optimizeDeps.exclude`) exists in `musubi/social`, `pulse/web`, `tools/lab`, `cire/host`; `cire/vendor` gains it in PR A.
- No new budget lines for `musubi/social`, `pulse/web` or `tools/lab`; measure them in each pull request.
- Drafts; the owner marks the top one ready. Changesets for every touched workspace. No comments (house rule). Tests under `tests/`. `test:mutation --changed` in cire packages (Stryker runs the happy-dom tier only: apply survivors by hand against the browser tests and list them; class-name-only survivors are accepted).
- **Gap:** UI SDK's `sideOffset` defaults to 4, Kobalte's `gutter` to 0. The house menu defaults to 0; a caller's `gutter` maps to `sideOffset`.
- **Container:** the house menu always passes a portal target: `container` if given (`null` renders in place), else the last open `dialog:modal` (`portalMount()`), else `document.body` — as `shared/ui/src/ui/popover.tsx:200-204` does.
- **Close at once:** a menu panel carries `[&[data-ending-style]]:transition-none [&[data-ending-style]_*]:transition-none` (UI SDK keeps a closing popup mounted while any transition inside it runs; accent rows transition colour, `menu-classes.ts:62`). A "leaves in one frame" browser test proves it; `overlay-motion.browser.test.tsx:222-226` ("accent: no exit") stays green.
- **Open motion:** the accent panel keeps its own pop (`menu-classes.ts`); `menu-pop` is a cire/host utility for cire/host's own popovers and is not added to menus.
- **Grow corner** from `data-side`/`data-align`, never `--transform-origin`; the wrapper flips alignment (UI SDK never does), keeping the panel in a signal so the flip re-runs on reopen.
- **Focus rings** use `focus-visible:`, never `focus:` (UI SDK's trigger takes focus on a mouse press).
- **Live regions:** no control inside `role="alert"`, `role="status"`, `aria-live` or `<output>` (`house/no-control-in-live-region`, error).
- Menus keep their keyboard behaviour: arrow keys, Home and End, typeahead, Escape returning the focus to the trigger.

## Review Focus

1. Menu typeahead and arrow keys in `cire/host`'s `GuestTable.tsx` and `SeatingView.tsx` menus, including GuestTable's shared household menu driven by `DropdownMenuHandle`.
2. `cire/vendor`'s profile menu and message-info menu on a phone-sized viewport (390px), in the presentation the owner chooses.
3. `pulse/web` `RsvpModal.tsx`'s `Tabs` (inside `@shared/ui` `Modal`, a native `<dialog>`; tabs render in place): `onChange` becomes `onValueChange`; there is no `TabsContent`, so check the triggers' `aria-controls`; arrow keys move between tabs.
4. A menu item that opens a dialog: the focus lands in the dialog and returns to the menu trigger on close.
5. Apps whose bundle drops: each budget line comes down to its new measured total, not left with slack.

---

### PR A — `refactor/shared-ui-sdk-dropdown-menu`: every menu

**Files:**
- Modify: `shared/ui/src/ui/dropdown-menu.tsx` (501 lines) onto `@ui-sdk/solid/menu`; `shared/ui/src/ui/menu-classes.ts` (`data-[expanded]` → `data-[open]`, `--kb-popper-content-transform-origin` → the `data-side`/`data-align` corner, `menu-classes.ts:46-52`); `menu-touch-classes.ts` if it names Kobalte attributes.
- New props on the house menu: `anchor` (an element or a point `{ x, y }`, mapped to UI SDK content `anchor`, `@ui-sdk/core` `foundation/platform/position.d.ts:53-57`) replacing `getAnchorRect`; `placement` and `gutter` kept as names, mapped to `side`/`align`/`sideOffset`; `onOpenChange` passes UI SDK's `details.reason` (`components/menu/menu.d.ts:17`). `DropdownMenuHandle` (`open("first"|"last")`, `contentPresent`; `dropdown-menu.tsx:462-481`) maps onto `createMenuController`.
- Keep the link item (`as="a"` on items) with `followable` and `relFor` (`dropdown-menu.tsx:292-316`); drop the polymorphic `as` on the trigger and content only.
- Drop `data-kb-top-layer` (`dropdown-menu.tsx:175-179,207`) and its clearing line in `shared/ui/tests/test-support/browser-setup.ts:40`.
- Delete `shared/ui/src/ui/exit-hold.ts`, its `shared/ui/package.json` export (:26), and `shared/ui/tests/ui/exit-hold.browser.test.tsx` — `createExitHold`'s only user is `dropdown-menu.tsx:21,93,186`. Update the docs that describe it: `wiki/shared/component-library.md:1494-1504`, `wiki/shared/frontend-patterns.md:148,583`, `wiki/conventions/testing-patterns.md:947`, the `shared/design-tokens/src/tokens.css:376-377` comment.
- Modify: `cire/ui/src/message-info-menu.tsx` onto the house menu: controlled, `anchor` at a point, `modal="pointer"`, close reasons from `details.reason` instead of `onInteractOutside` (`message-info-menu.tsx:72-96`); separator stays `DropdownMenuSeparator` (no new `cire/ui` dependency). `cire/ui/package.json`: remove `@kobalte/core`; `bun.lock`.
- Modify (callers): `cire/host/src/components/GuestTable.tsx` (`getAnchorRect`/`placement`/`gutter` at :961-970; handle at :854-879), `invite/InviteBuilder.tsx`, `ProfileMenu.tsx`, `SeatingView.tsx`, `WeddingSwitcher.tsx`; `cire/vendor/src/components/ProfileMenu.tsx`; `musubi/social/src/components/AccountMenu.tsx`, `ThemeToggle.tsx`; `pulse/web/src/components/Header.tsx`, `explore/ExploreNav.tsx`; `tools/lab` stories (two).
- Modify (setup): `cire/vendor`'s global stylesheet and Astro config, `cire/vendor/package.json`, `bun.lock`.
- Docs this PR makes stale: `wiki/shared/component-library.md` (DropdownMenu section, :1074, :1231, :3276), `wiki/shared/frontend-patterns.md:109`, `wiki/conventions/browser-tests.md:178`, `cire/host/DESIGN.md:1011-1022,1599,1629`, `musubi/social/DESIGN.md:500`, `pulse/DESIGN.md:455` (invoke `write-wiki` for wiki pages).

**Tests changed or deleted:**

| Test | What happens |
|---|---|
| `shared/ui/tests/dropdown-menu-default.browser.test.tsx:52-74` (frozen class strings) | Updated to the new strings in the same commit as `menu-classes.ts`; still the guard that keeps musubi and pulse unmoved. |
| `dropdown-menu-default.browser.test.tsx:137`, `dropdown-menu.browser.test.tsx:447` (`data-kb-top-layer`) | Assertion removed; the "Inside a Modal" tests (`dropdown-menu.browser.test.tsx:427-503`) stay and pass. |
| `dropdown-menu.browser.test.tsx:248,264,297` (link refusals: followable address, noopener, noreferrer) | Stay unchanged. |
| `dropdown-menu.browser.test.tsx:717` (`DropdownMenuHandle`) | Stays; passes against `createMenuController`. |
| `shared/ui/tests/ui/markup-props.test.tsx:45` (`as` refusal under `@ts-expect-error`) | Rewritten to render, so it fails for the reason it names. |
| `shared/ui/tests/ui/exit-hold.browser.test.tsx:61,69,78` | Deleted with `exit-hold.ts`. Replaced by the "leaves in one frame" test (closing menus no longer wait for any animation). |
| `shared/ui/tests/overlay-motion.browser.test.tsx:394` (`--kb-popper-content-transform-origin`) | Reads the `data-side`/`data-align` corner instead. |
| `cire/host/tests/components/SeatingView.dom.test.tsx:411,425,463` (`button[data-expanded]`) | Select on `aria-expanded="true"`. |
| `cire/host/tests/styles/scroll-gutter.browser.test.tsx:70-91` (menu locks scroll) | Under `modal: "pointer"` a menu no longer locks scroll: this case becomes "opening a menu leaves the root's overflow alone". |
| `cire/ui/tests/message-thread.dom.test.tsx`, `message-thread.browser.test.tsx` | Updated to the new menu; inside/outside close behaviour kept. |

- [ ] Tests first for Review Focus 1, 2 and 4, the "leaves in one frame" test, the 0 gap and the `anchor` point, in `shared/ui/tests/dropdown-menu.browser.test.tsx`.
- [ ] `DropdownMenu` on UI SDK's `menu`; callers moved; `message-info-menu` moved.
- [ ] Gates: `bun run typecheck`, `bun run lint`, `bun run fmt:check`; `test:run` and `test:browser` in `shared/ui`, `cire/ui`, `cire/host`, `cire/vendor`, `musubi/social`, `pulse/web` (whichever of the two each package has); `tools/lab`'s `stories.dom` tests through its `test:run` (it has no `test:browser`); `test:mutation --changed` in `cire/ui`, `cire/host`, `cire/vendor`.
- [ ] Proof for `cire/vendor`'s setup: a menu opens on its dev server (`CLAUDECODE= bun run dev:cire`) at 390px, screenshot in the PR (`astro build` never reads `optimizeDeps.exclude`, so a build proves nothing about it).
- [ ] Budgets: build `cire/host` and `cire/vendor`; set each `scripts/bundle-size-budgets.txt` line to its measured total (`scripts/guard-bundle-size.sh` only warns, so the number is the record). Report `musubi/social`, `pulse/web`, `tools/lab` JavaScript totals before and after in the PR.

### PR B — `refactor/shared-ui-sdk-tabs-kobalte-out`: `Tabs`, and Kobalte removed

**Files:**
- Modify: `shared/ui/src/ui/tabs.tsx` onto `@ui-sdk/solid/tabs` (`onChange` → `onValueChange`, `tabs.d.ts:61`); callers `pulse/web/src/components/RsvpModal.tsx` (:3, :84-94) and two `tools/lab` stories; `pulse/web/tests/components/RsvpModal.dom.test.tsx:79` (selects a tab with `fireEvent.click` in happy-dom).
- Modify: `shared/ui/package.json` (remove `@kobalte/core`), `bun.lock`.
- Modify: `cire/host/src/styles/global.css:658-668` — remove the `@supports (scrollbar-gutter: stable) { html { padding-right: 0 !important } }` rule and its comment (it cancelled solid-prevent-scroll's padding; UI SDK's lock sets `scrollbar-gutter: stable` and pads only where unsupported, `@ui-sdk/core` `foundation/popups/modal.js:45-50`), and its case in `cire/host/tests/styles/scroll-gutter.browser.test.tsx:46-67`. No other `global.css` rule changes: `menu-pop` and `droplet-popover` already key on UI SDK attributes and are in use.
- Modify: guard tests that name Kobalte: `shared/ui/tests/ui/modal-imports.test.ts:47`, `cire/ui/tests/person-avatar-source.node.test.ts:14,19` — repoint at `@ui-sdk/solid/menu` (or the import each guards against today).
- Modify: `tools/oxlint/house/tests/no-base-variant-at-call-site.test.ts:61`, `scripts/tests/version-commits.ts:28,133`, `.hallmark/preflight.json:11,17` (name a package that still exists, or keep the string and say why).
- Modify: the eight vitest configs that inline `@solid-primitives` in `server.deps.inline` (`cire/vendor`, `cire/host`, `cire/ui`, `musubi/social`, `osn/auth-ui`, `pulse/web`, `shared/ui`, `tools/lab` `vitest.config.ts`).
- Modify: `scripts/bundle-size-budgets.txt` (each line to its new measured total).
- Docs: `wiki/decisions/ui-sdk-pilot.md` or a new `wiki/decisions/` page (invoke `write-wiki`) with the measurement; `wiki/shared/component-library.md` (Tabs), `wiki/conventions/bundle-size-guards.md:473`, `wiki/conventions/component-lab.md`, `README.md:221`, `shared/ui/README.md:7`, `shared/design-tokens/src/tokens.css:351-381`, `shared/ui/src/ui/modal.tsx:70-71`, any Kobalte fact PR A left.

- [ ] `Tabs` on `@ui-sdk/solid/tabs`; test Review Focus 3 in `shared/ui`'s browser tier.
- [ ] `git grep -n -i kobalte -- ':!**/CHANGELOG.md' ':!docs/superpowers/' ':!.changeset/'` prints only lines the PR body explains (history in `wiki/decisions/`); `bun install --frozen-lockfile`; `grep -cE '"(@kobalte/|@solid-primitives/|@floating-ui/|@internationalized/number)' bun.lock` prints 0 (spec Goal 1), or each survivor is named with the package that pulls it in.
- [ ] Measure, with the spec's §Baseline method (JavaScript only, gzip level 9, each output byte assigned to its source package through the sourcemap, each chunk's gzip size scaled by that share; build with `vite.build.sourcemap: true` in a scratch copy):
  - `cire/host` at PR B's head: the `@ui-sdk/*` share, against Kobalte's 51 KB of 489 KB at `e5878065a`; the same for the first load (the scripts and `modulepreload` chunks the entry HTML names), against 37 KB of 281 KB.
  - JavaScript totals of `cire/host`, `cire/vendor`, `musubi/social`, `pulse/web`, `tools/lab` at PR A's parent on `main` against PR B's head — the phase's own effect, without the unrelated changes since 2026-12-11.
  - The attribution script goes into the decisions page as a code block, so the numbers can be rerun.
- [ ] Gates: the full `bun run typecheck`, `bun run lint`, `bun run fmt:check`, `bun run test`, `bun run test:browser`, `CLAUDECODE= bun run test:e2e`.
