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
- `message-info-menu` takes `"pointer"` like every other menu, although it is `modal={false}` today: the first outside click on the message thread only closes it. Owner, 2026-12-16: "Pointer like the rest" (#2805 comment 7760340417).
- Phone presentation: every house menu uses `presentation="popover"` at every width, opening from its trigger as today. Owner, 2026-12-16, after seeing both rendered at 390px: "A: popover (Recommended)" (#2805 comment 7758618276).
- `cire/vendor`'s global stylesheet declares UI SDK's layer (`@ui-sdk/core/layer.css`, as `cire/host` imports it) as part of its setup.
- Bundle budgets: until phase 5 ends, each line is set to its measured total without asking (owner, 2026-12-11). This replaces "trim first, then the owner's word for a raise".

## Global Constraints

Listed here in full; phase 3's plan is not inherited by reference (two of its lines — "`@shared/ui` keeps `@kobalte/core` until phase 5" and "keeps `data-kb-top-layer`" — are false for this phase).

- UI SDK pinned exact (`0.1.0-beta.25`); its setup (global stylesheet import, Astro/Vite `optimizeDeps.exclude`) exists in `musubi/social`, `pulse/web`, `tools/lab`, `cire/host`; `cire/vendor` gains it in PR A.
- No new budget lines for `musubi/social`, `pulse/web` or `tools/lab`; measure them in each pull request.
- Drafts; the owner marks the top one ready. Changesets for every touched workspace. No comments (house rule). Tests under `tests/`. `test:mutation --changed` in cire packages (Stryker runs the happy-dom tier only: apply survivors by hand against the browser tests and list them; class-name-only survivors are accepted).
- **Gap:** UI SDK's `sideOffset` defaults to 4, Kobalte's `gutter` to 0. The house menu defaults to 0; a caller's `gutter` maps to `sideOffset`.
- **Container:** the house menu always passes a portal target: `container` if given (`null` renders in place), else the last open `dialog:modal` (`portalMount()`), else `document.body` — as `shared/ui/src/ui/popover.tsx:200-204` does.
- **Close at once (accent only):** the accent panel carries `[&[data-ending-style]]:transition-none [&[data-ending-style]_*]:transition-none`, written in the same `base:`-prefixed form as the other defaults in `menu-classes.ts` (UI SDK keeps a closing popup mounted while any transition inside it runs; accent rows transition colour, `menu-classes.ts:62`). A "leaves in one frame" browser test proves it for the accent variant; `overlay-motion.browser.test.tsx:222-226` ("accent: no exit") stays green. The default variant keeps its exit animation (`menu-classes.ts:47` `data-[closed]:animate-out`, `overlay-motion.browser.test.tsx:198-214`).
- **Exit cap:** UI SDK caps a closing popup's wait (`@ui-sdk/core` `foundation/popups/presence.js:155-176`: only animations that start at close, plus a timer of the longest + 50 ms). One browser test pins it: a default-variant menu with an infinite exit animation still leaves.
- **Open motion:** the accent panel keeps its own pop (`menu-classes.ts`); `menu-pop` is a cire/host utility for cire/host's own popovers and is not added to menus.
- **Grow corner** from `data-side`/`data-align`, never `--transform-origin`; the wrapper flips alignment (UI SDK never does), keeping the panel in a signal so the flip re-runs on reopen.
- **Focus rings** use `focus-visible:`, never `focus:` (UI SDK's trigger takes focus on a mouse press).
- **Live regions:** no control inside `role="alert"`, `role="status"`, `aria-live` or `<output>` (`house/no-control-in-live-region`, error).
- Menus keep their keyboard behaviour: arrow keys, Home and End, typeahead, Escape returning the focus to the trigger. Arrow keys, Home, End and `open("first"|"last")` skip `data-disabled` rows as the house `landOnRow` does today (`dropdown-menu.tsx:121-127`); UI SDK alone lands on them (`menu-api.js:703-745`), so the wrapper filters. Tests: GuestTable's disabled "Everyone may bring a +1" row and a full SeatingView table are skipped.
- **Every close notifies:** Kobalte's `onCloseAutoFocus` fires on every close; UI SDK's `finalFocus` fires only when focus was inside (`menu-api.js:165-175`). The house menu replaces `onCloseAutoFocus` with a callback that fires on every close, outside presses included (from `onOpenChangeComplete(false)`), so `GuestTable.tsx:976-984` (clears `menuHeld`, which pins the row, `:1296-1299`) and `musubi/social` `AccountMenu.tsx:79-83` keep working. The wrapper keeps `PanelPresence` for `contentPresent` (`GuestTable.tsx:871`); UI SDK's controller has none.
- **Theme cross-fade:** `cire/ui/src/lib/theme.ts:66-72` holds a press on `<html>` mid-fade with a window capture `pointerdown` listener added when the fade starts; UI SDK's own window capture listener, added when the menu opens (`foundation/platform/layers.js:233-262,410-414`), runs first and closes the menu. PR A makes `cire/host/tests/components/ProfileMenu.crossfade.browser.test.tsx:115-157` stay green: either the house menu ignores an outside press while a fade holds presses (filtered in `onOpenChange`, since a controlled UI SDK popup ignores `details.cancel()`), or `theme.ts` registers its hold ahead of UI SDK's. The implementer picks one and says why.

## Review Focus

1. Menu typeahead and arrow keys in `cire/host`'s `GuestTable.tsx` and `SeatingView.tsx` menus, including GuestTable's shared household menu driven by `DropdownMenuHandle`.
2. `cire/vendor`'s profile menu and message-info menu on a phone-sized viewport (390px), as anchored popovers.
3. `pulse/web` `RsvpModal.tsx`'s `Tabs` (inside `@shared/ui` `Modal`, a native `<dialog>`; tabs render in place): `onChange` becomes `onValueChange`; there is no `TabsContent`, so check the triggers' `aria-controls`; arrow keys move between tabs.
4. A menu item that opens a dialog: the focus lands in the dialog and returns to the menu trigger on close.
5. Apps whose bundle drops: each budget line comes down to its new measured total, not left with slack.

---

### PR A — `refactor/shared-ui-sdk-dropdown-menu`: every menu

**Files:**
- Modify: `shared/ui/src/ui/dropdown-menu.tsx` (501 lines) onto `@ui-sdk/solid/menu`; `shared/ui/src/ui/menu-classes.ts` (`data-[expanded]` → `data-[open]`, `--kb-popper-content-transform-origin` → the `data-side`/`data-align` corner, `menu-classes.ts:46-52`); `menu-touch-classes.ts` if it names Kobalte attributes.
- New props on the house menu: `anchor` (an element, a point `{ x, y }`, or any `{ getBoundingClientRect }` — UI SDK's own type, `position.d.ts:13-28`, so GuestTable keeps re-querying its button on each placement, `GuestTable.tsx:965-968`; mapped to UI SDK content `anchor`, `@ui-sdk/core` `foundation/platform/position.d.ts:53-57`) replacing `getAnchorRect`; `placement`, `gutter` and `shift` kept as names, mapped to `side`/`align`/`sideOffset`/`alignOffset` (`message-info-menu.tsx:87` passes `shift={2}`); the root keeps `modal` and `defaultOpen` (lab stories pass `defaultOpen modal={false}`, `overlays.story.tsx:318,421`); `onOpenChange` passes UI SDK's `details.reason` (`components/menu/menu.d.ts:17`). `DropdownMenuHandle` (`open("first"|"last")`, `contentPresent`; `dropdown-menu.tsx:462-481`) maps onto `createMenuController`.
- Keep the link item (`as="a"` on items) with `followable` and `relFor` (`dropdown-menu.tsx:292-316`); drop the polymorphic `as` on the trigger and content. The trigger takes UI SDK's `render` prop instead, as phase 4's `Dialog` does (`dialog.tsx:196`; `PartProps.render`, `@ui-sdk/solid` `use-primitive.d.ts:62`), at the eight call sites that pass a component: `cire/host` `ProfileMenu.tsx:76`, `SeatingView.tsx:1185`, `WeddingSwitcher.tsx:49`, `InviteBuilder.tsx:747`; `cire/vendor` `ProfileMenu.tsx:99`; `musubi/social` `ThemeToggle.tsx:88`; lab `overlays.story.tsx:289,319,422`, `overview.story.tsx:300`. SeatingView's replay sends synthetic events to the real trigger element (`SeatingView.tsx:1150-1181`): a test proves it still opens the menu.
- Drop `data-kb-top-layer` (`dropdown-menu.tsx:175-179,207`) and its clearing line in `shared/ui/tests/test-support/browser-setup.ts:40`.
- Delete `shared/ui/src/ui/exit-hold.ts`, its `shared/ui/package.json` export (:26), and `shared/ui/tests/ui/exit-hold.browser.test.tsx` — `createExitHold`'s only user is `dropdown-menu.tsx:21,93,186`. Update the docs that describe it: `wiki/shared/component-library.md:1494-1504`, `wiki/shared/frontend-patterns.md:148,583`, `wiki/conventions/testing-patterns.md:947`, `wiki/shared/design-tokens.md:319,352`, `wiki/conventions/bundle-size-guards.md:305`, the `shared/design-tokens/src/tokens.css:376-377,386` comments.
- Modify: `cire/ui/src/message-info-menu.tsx` onto the house menu: controlled, `anchor` at a point, `modal="pointer"`, close reasons from `details.reason` instead of `onInteractOutside` (`message-info-menu.tsx:72-96`); separator stays `DropdownMenuSeparator` (no new `cire/ui` dependency). The header of `message-info-menu.tsx:21-37` and the lazy-load reasoning in `message-thread.tsx` go stale (the lazy chunk now carries the house menu, which vendor and host load eagerly): rewrite or drop the lazy load, and say which in the PR. `cire/ui/package.json`: remove `@kobalte/core`; `bun.lock`.
- Modify (callers): `cire/host/src/components/GuestTable.tsx` (`getAnchorRect`/`placement`/`gutter` at :961-970; handle at :854-879), `invite/InviteBuilder.tsx`, `ProfileMenu.tsx`, `SeatingView.tsx`, `WeddingSwitcher.tsx`; `cire/vendor/src/components/ProfileMenu.tsx`; `musubi/social/src/components/AccountMenu.tsx`, `ThemeToggle.tsx`; `pulse/web/src/components/Header.tsx`, `explore/ExploreNav.tsx`; `tools/lab` stories (two).
- Modify (E2E): `tools/e2e/tests/support/pulse-menus.ts:23` finds the trigger by `aria-haspopup="true"` (Kobalte's value); UI SDK writes `"menu"` (`menu-parts.js:127,153`), so `pulse-event-rsvp.flow.ts:99` would fail. Check every menu helper: `musubi-surfaces.ts:454-516`, `cire-nav.ts:42-95`, `menu-separator.ts`. Changeset for `@tools/e2e`.
- Modify (setup): `cire/vendor`'s global stylesheet (with `@ui-sdk/core/layer.css`) and Astro config, `cire/vendor/package.json`, `bun.lock`.
- Docs this PR makes stale: `wiki/shared/component-library.md` (DropdownMenu section, :1074, :1231, :3276), `wiki/shared/frontend-patterns.md:109`, `wiki/conventions/browser-tests.md:178`, `cire/host/DESIGN.md:1011-1022,1599,1629`, `musubi/social/DESIGN.md:500`, `pulse/DESIGN.md:455` (invoke `write-wiki` for wiki pages).

**Tests changed or deleted:**

| Test | What happens |
|---|---|
| `shared/ui/tests/dropdown-menu-default.browser.test.tsx:52-74` (frozen class strings) | Updated to the new strings in the same commit as `menu-classes.ts`; still the guard that keeps musubi and pulse unmoved. |
| `dropdown-menu-default.browser.test.tsx:137`, `dropdown-menu.browser.test.tsx:447` (`data-kb-top-layer`) | Assertion removed; the "Inside a Modal" tests (`dropdown-menu.browser.test.tsx:427-503`) stay and pass. |
| `dropdown-menu.browser.test.tsx:248,264,297` (link refusals: followable address, noopener, noreferrer) | Stay unchanged. |
| `dropdown-menu.browser.test.tsx:717` (`DropdownMenuHandle`) | Stays; passes against `createMenuController`. |
| `shared/ui/tests/ui/markup-props.test.tsx:45` (`as` refusal under `@ts-expect-error`) | Rewritten to render, so it fails for the reason it names. |
| `shared/ui/tests/ui/exit-hold.browser.test.tsx:61,69,78` | Deleted with `exit-hold.ts`. Replaced by the exit-cap test (default variant, infinite exit animation, still leaves) and the accent "leaves in one frame" test. |
| `shared/ui/tests/overlay-motion.browser.test.tsx:394` (`--kb-popper-content-transform-origin`) | Reads the `data-side`/`data-align` corner instead. |
| `cire/host/tests/components/SeatingView.dom.test.tsx:411,425,463` (`button[data-expanded]`) | Select on `button[data-closed], button[data-open]` (UI SDK triggers write both states, `popup.js:137-147`), so "mounts no menu until opened" still counts closed menus. |
| `cire/host/tests/components/GuestTable.compact.browser.test.tsx:269-277`, `GuestsStack.browser.test.tsx:276-295` ("no Kobalte trigger", `[data-expanded]`/`[aria-haspopup='true']`) | Add `[data-open]`/`[data-closed]` and `[aria-haspopup='menu']`; retitle without "Kobalte". |
| `cire/host/tests/components/ProfileMenu.crossfade.browser.test.tsx:115-157` (menu survives a press mid-fade) | Stays and passes (see Theme cross-fade). |
| `shared/ui/tests/dialog.browser.test.tsx:279-307` (menu item opens a dialog) | Stays; covers Review Focus 4. |
| `shared/ui/tests/overlay-motion.look.browser.test.tsx:186-216` | Updated to the new attributes if it reads Kobalte's. |
| `cire/host/tests/styles/scroll-gutter.browser.test.tsx:70-91` (menu locks scroll) | Under `modal: "pointer"` a menu no longer locks scroll: this case becomes "opening a menu leaves the root's overflow alone". |
| `cire/ui/tests/message-thread.dom.test.tsx`, `message-thread.browser.test.tsx` | Updated to the new menu. The outside-press case (`message-thread.browser.test.tsx:178-201`) now asserts the owner's "Pointer like the rest": the press closes the menu and does not reach its target. |

- [ ] Tests first: the "leaves in one frame" and exit-cap tests, the 0 gap, the `anchor` point and getter, disabled-row skipping and the every-close callback in `shared/ui/tests/dropdown-menu.browser.test.tsx`; Review Focus 1 in `cire/host`'s browser tests (GuestTable, SeatingView); Review Focus 2 in `cire/vendor`'s browser tests at 390px.
- [ ] `DropdownMenu` on UI SDK's `menu`; callers moved; `message-info-menu` moved.
- [ ] Gates: `bun run typecheck`, `bun run lint`, `bun run fmt:check`; `test:run` and `test:browser` in `shared/ui`, `cire/ui`, `cire/host`, `cire/vendor`, `musubi/social`, `pulse/web` (both scripts in each; `cire/host`'s `test:browser` also runs its `browser-touch` project); `tools/lab`'s `stories.dom` tests through its `test:run` (it has no `test:browser`); `test:mutation --changed` in `cire/ui`, `cire/host`, `cire/vendor`; `CLAUDECODE= bun run test:e2e` (the menu helpers change).
- [ ] Proof for `cire/vendor`'s setup: a menu opens on its dev server (`CLAUDECODE= bun run dev:cire`) at 390px, screenshot in the PR (`astro build` never reads `optimizeDeps.exclude`, so a build proves nothing about it).
- [ ] Budgets: build `cire/host` and `cire/vendor`; set each `scripts/bundle-size-budgets.txt` line to its measured total (`scripts/guard-bundle-size.sh` only warns, so the number is the record). Report `musubi/social`, `pulse/web`, `tools/lab` JavaScript totals before and after in the PR.

### PR B — `refactor/shared-ui-sdk-tabs-kobalte-out`: `Tabs`, and Kobalte removed

**Files:**
- Modify: `shared/ui/src/ui/tabs.tsx` onto `@ui-sdk/solid/tabs` (`onChange` → `onValueChange`, `tabs.d.ts:61`); callers `pulse/web/src/components/RsvpModal.tsx` (:3, :84-94) and two `tools/lab` stories; `pulse/web/tests/components/RsvpModal.dom.test.tsx:79` (selects a tab with `fireEvent.click` in happy-dom).
- Modify: `shared/ui/package.json` (remove `@kobalte/core`), `bun.lock`.
- Modify: `cire/host/src/styles/global.css:658-668` — remove the `@supports (scrollbar-gutter: stable) { html { padding-right: 0 !important } }` rule and its comment (it cancelled solid-prevent-scroll's padding; UI SDK's lock sets `scrollbar-gutter: stable` and pads only where unsupported, `@ui-sdk/core` `foundation/popups/modal.js:45-50`), and its case in `cire/host/tests/styles/scroll-gutter.browser.test.tsx:46-67`. No other `global.css` rule changes: `menu-pop` and `droplet-popover` already key on UI SDK attributes and are in use.
- Modify: test titles that name Kobalte (`GuestTable.compact.browser.test.tsx`, `GuestsStack.browser.test.tsx`, if PR A left them) and guard tests that name Kobalte: `shared/ui/tests/ui/modal-imports.test.ts:47`, `cire/ui/tests/person-avatar-source.node.test.ts:14,19` — repoint at `@ui-sdk/solid/menu` (or the import each guards against today).
- Modify: `tools/oxlint/house/tests/no-base-variant-at-call-site.test.ts:61`, `scripts/tests/version-commits.ts:28,133`, `.hallmark/preflight.json:11,17` (name a package that still exists, or keep the string and say why).
- Modify: the eight vitest configs that inline `@solid-primitives` in `server.deps.inline` (`cire/vendor`, `cire/host`, `cire/ui`, `musubi/social`, `osn/auth-ui`, `pulse/web`, `shared/ui`, `tools/lab` `vitest.config.ts`).
- Modify: `scripts/bundle-size-budgets.txt` (each line to its new measured total).
- Docs: `wiki/decisions/ui-sdk-pilot.md` or a new `wiki/decisions/` page (invoke `write-wiki`) with the measurement; `wiki/shared/component-library.md` (Tabs), `wiki/conventions/bundle-size-guards.md:473`, `wiki/conventions/component-lab.md`, `README.md:221`, `shared/ui/README.md:7`, `shared/design-tokens/src/tokens.css:351-381`, `shared/ui/src/ui/modal.tsx:70-71`, any Kobalte fact PR A left.

- [ ] `Tabs` on `@ui-sdk/solid/tabs`; test Review Focus 3 in `shared/ui`'s browser tier.
- [ ] `git grep -n -i kobalte -- ':!**/CHANGELOG.md' ':!docs/superpowers/' ':!.changeset/'` prints only lines the PR body explains (history in `wiki/decisions/`); `bun install --frozen-lockfile`; `grep -cE '"(@kobalte/|@solid-primitives/|@floating-ui/|@internationalized/number)' bun.lock` prints 0 (spec Goal 1), or each survivor is named with the package that pulls it in.
- [ ] Measure, with the spec's §Baseline method (JavaScript only, gzip level 9, each output byte assigned to its source package through the sourcemap, each chunk's gzip size scaled by that share). Build with `vite.build.sourcemap: true` in a scratch copy, running `astro build` directly — `bun run build` runs `scripts/guard-bundle-size.sh`, which exits 1 on any source map under `dist`.
  - Run the attribution script on both `e5878065a` and PR B's head, so the two numbers come from one recorded method: Kobalte's share then, the `@ui-sdk/*` share now.
  - First load, as `wiki/decisions/ui-sdk-pilot.md:162-164` defines it: in `cire/host`'s `dist/index.html`, the `astro-island`'s `component-url` and `renderer-url` chunks and their static import graph (the entry HTML has no `<script src>` or `modulepreload`).
  - JavaScript totals of `cire/host`, `cire/vendor`, `musubi/social`, `pulse/web`, `tools/lab` at `1af6360fe` (PR A's base) against PR B's head as last built before any merge of `main` into it — the phase's own effect, without unrelated changes.
  - The attribution script goes into the decisions page as a code block, so the numbers can be rerun.
- [ ] Gates: the full `bun run typecheck`, `bun run lint`, `bun run fmt:check`, `bun run test`, `bun run test:browser`, `CLAUDECODE= bun run test:e2e`.
