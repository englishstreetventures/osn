# Phase 5 plan review — 2026-12-16

Attacker (fresh context, read only) against `main` at 2931180f5, on `docs/superpowers/plans/2026-12-11-kobalte-to-ui-sdk-phase-5-menus-tabs-removal.md` as written on 2026-12-11. UI SDK read from the installed `@ui-sdk/*@0.1.0-beta.25`.

16 findings: 3 high, 8 medium, 5 low. 15 fixed in the plan; 1 escalated in two parts (menu `modal`, answered "Pointer"; phone presentation, answered "A: popover (Recommended)" after the owner saw both rendered). None rejected.

| # | Sev | Finding | Outcome |
|---|---|---|---|
| 1 | High | PR C's `global.css` item names rules already moved to UI SDK in phases 2–3 (`menu-pop` keys on `[data-open]`/`[data-ending-style]`, global.css:1324-1333; `droplet-popover` :1190-1233, used by ColorPicker, DatePicker, ModuleSidebar, RsvpView, RunTimeEditor, TaskHolders). The one Kobalte-era rule left is the `scrollbar-gutter` `padding-right: 0 !important` override (global.css:658-668) and its test (scroll-gutter.browser.test.tsx:46-67). | Fixed: PR C removes only that rule, its comment and its test case. |
| 2 | High | The menu's `modal` value is undecided. Kobalte's menu is modal; UI SDK's default is `"pointer"`; `true` or a sheet inerts the page but keeps live regions operable — the hazard behind cire/vendor's four suppressions (BillingPanel.tsx:375,384,401; ClaimApp.tsx:121). The scroll-gutter test :70-91 waits for the menu's scroll lock. | Escalated. Owner 2026-12-16: "Pointer (Recommended)" (#2805 comment 7758401712). Phone presentation: owner saw popover and sheet rendered at 390px, chose "A: popover (Recommended)" (#2805 comment 7758618276). |
| 3 | High | `menu-classes.ts:46-52` keys on `data-[expanded]` and `--kb-popper-content-transform-origin`; `dropdown-menu-default.browser.test.tsx:52-74` freezes those strings; `message-info-menu` (cire/ui) uses `menuPanelClass("accent")` and would lose its pop between PR A and PR B. | Fixed: PR A and PR B merged into one pull request, which moves the classes, the frozen test and `message-info-menu` together. |
| 4 | Medium | PR C's "prints nothing" grep still hits `shared/ui/tests/ui/modal-imports.test.ts:47` and `cire/ui/tests/person-avatar-source.node.test.ts:14,19`; skips `.astro`/`.css`/`.mjs`/non-package `.json` (`.hallmark/preflight.json:17`); checks only `@kobalte/` in `bun.lock`, not `@solid-primitives/*`, `@floating-ui/*`, `@internationalized/number` (spec Goal 1). | Fixed: both guard tests repointed; grep widened; lock check covers all five families. |
| 5 | Medium | `message-info-menu` is trigger-less, controlled, point-anchored (`getAnchorRect`), `modal={false}`, and tells close reasons apart (message-info-menu.tsx:72-96); GuestTable passes `getAnchorRect`/`placement`/`gutter` (GuestTable.tsx:961-970). The house wrapper exposes no anchor prop. Standalone `@ui-sdk/solid/separator` would add a cire/ui dependency; `bun.lock` unlisted. | Fixed: house menu gains `anchor` (point or element) and passes `details.reason`; separator stays `DropdownMenuSeparator`; no new cire/ui dependency. |
| 6 | Medium | Tests the change weakens or breaks are unlisted: markup-props.test.tsx:45 (`as` refusal goes vacuous), dropdown-menu.browser.test.tsx:248,264,297 (link refusals — must stay), exit-hold.browser.test.tsx:61,69,78, `data-kb-top-layer` asserts (dropdown-menu-default.browser.test.tsx:137, dropdown-menu.browser.test.tsx:447), overlay-motion.browser.test.tsx:394, SeatingView.dom.test.tsx:411,425,463 (`button[data-expanded]`), browser-setup.ts:40, `DropdownMenuHandle` (dropdown-menu.tsx:462-481, GuestTable.tsx:854-879, test :717). | Fixed: table of changed and deleted tests added to PR A. |
| 7 | Medium | "Close at once" points at `menu-pop`, a cire/host utility; the accent panel pops by itself. UI SDK keeps a closing panel mounted while a transition inside runs (accent rows transition colour, menu-classes.ts:62). overlay-motion.browser.test.tsx:222-226 would fail. | Fixed: `[data-ending-style]` → `transition: none` on panel and children, with a "leaves in one frame" test. |
| 8 | Medium | Phase 3's gap rule (UI SDK `sideOffset` 4 vs Kobalte `gutter` 0) and `container` rule not carried; phase 3 lines saying `@shared/ui` keeps Kobalte and `data-kb-top-layer` now false. | Fixed: Global Constraints list the rules explicitly instead of a blanket reference. |
| 9 | Medium | Total-to-total against `e5878065a` includes every unrelated cire/host change; no script does the attribution; "first load" undefined; three builds of `9d55da1fd` are costly and equally contaminated. | Fixed: report the same per-package attribution (Kobalte's share at `e5878065a` vs `@ui-sdk/*` share at PR C's head), and JavaScript totals of the four apps at PR A's parent on `main` vs PR C's head. First load defined as the entry HTML's script and modulepreload chunks. The attribution script goes into the decisions page as a code block so it can be rerun. |
| 10 | Medium | `bun run --cwd cire/vendor build` against its budget cannot fail (guard-bundle-size.sh:15-17 warns, exit 0); `astro build` never reads `optimizeDeps.exclude`; vendor ships both engines between A and B; "trim first, then the owner's word" is overridden by the owner's bundle rule. | Fixed: proof is a menu opening on cire/vendor's dev server; A+B merged; budget lines set to the measured total. |
| 11 | Medium | `createExitHold` is used only by dropdown-menu.tsx; its deletion condition can never hold and it lands a pull request late. | Fixed: deleted in PR A with its export, test and docs. |
| 12 | Low | Eight vitest configs inline `@solid-primitives` (a Kobalte dependency). | Fixed: PR C removes those entries. |
| 13 | Low | Stale Kobalte facts in wiki and docs pages beyond the two PR C names. | Fixed: listed, each with the pull request that changes its pattern. |
| 14 | Low | `trigger-menu` is a text-trigger suggestion list, not a dropdown. | Fixed: `menu` only. |
| 15 | Low | RsvpModal's `Tabs` now render inside `Modal` (native `<dialog>`); real risks are `onChange`→`onValueChange`, no `TabsContent`, and a happy-dom click test. | Fixed: Review Focus 3 rewritten. |
| 16 | Low | `tools/lab` has no `test:browser`. | Fixed: gate names `stories.dom` tests for the lab. |

## Round 2 — revised plan (shape changed: two pull requests), 2026-12-16

Attacker against 16fb58750. 17 findings: 3 high, 6 medium, 8 low. 16 fixed in the plan; 1 escalated and answered; none rejected.

| # | Sev | Finding | Outcome |
|---|---|---|---|
| 1 | High | `tools/e2e/tests/support/pulse-menus.ts:23` matches Kobalte's `aria-haspopup="true"`; UI SDK writes `"menu"`; PR A ran no E2E. | Fixed: E2E helpers and `@tools/e2e` changeset in PR A; PR A runs `test:e2e`. |
| 2 | High | UI SDK's window capture `pointerdown` (added at menu open) runs before `theme.ts:66-72`'s fade hold, so a press mid-fade closes the account menu; `ProfileMenu.crossfade.browser.test.tsx:115-157` breaks. | Fixed: Global Constraint "Theme cross-fade"; test kept. |
| 3 | High | "First load" as entry-HTML scripts is about 0 bytes for `cire/host` (`client:only` island); baseline script unrecorded. | Fixed: pilot page's definition; script run on `e5878065a` too. |
| 4 | Medium | `message-info-menu` is `modal={false}` today; `"pointer"` swallows the first outside click. | Escalated. Owner: "Pointer like the rest" (#2805 comment 7760340417). Test asserts the new behaviour. |
| 5 | Medium | `onCloseAutoFocus` callers (GuestTable `menuHeld`, AccountMenu) need a callback on every close; `finalFocus` misses outside presses; no `contentPresent` on UI SDK's controller. | Fixed: every-close callback; `PanelPresence` kept. |
| 6 | Medium | UI SDK arrows and `open("first")` land on disabled rows; house `landOnRow` skips them. | Fixed: wrapper filters, per the plan's keyboard constraint; tests named. |
| 7 | Medium | Default variant still animates out; "leaves in one frame" is accent-only; nothing pins UI SDK's exit cap; `base:` form unstated. | Fixed: accent-only, exit-cap test, `base:` form. |
| 8 | Medium | An explicit `"pointer"` would make a phone sheet non-modal. | Fixed by the owner's popover answer: no sheet is used. |
| 9 | Medium | Nothing replaces the trigger's `as` at eight call sites; SeatingView replays synthetic events. | Fixed: `render` prop, as `dialog.tsx:196`; replay test. |
| 10 | Low | `SeatingView.dom.test.tsx:411` would go vacuous under `aria-expanded`; two "no Kobalte trigger" tests and three more menu tests unlisted. | Fixed: table rows added. |
| 11 | Low | Review Focus 1 and 2 cannot be tested from `shared/ui`. | Fixed: tests in `cire/host` and `cire/vendor`. |
| 12 | Low | "PR A's parent vs PR B's head" drifts after a merge of `main`. | Fixed: `1af6360fe` against B's head before any merge of `main`. |
| 13 | Low | `bun run build` fails on source maps. | Fixed: `astro build` directly. |
| 14 | Low | "Whichever of the two" reads as one is enough. | Fixed: both, plus `browser-touch`. |
| 15 | Low | More docs go stale with exit-hold and the lazy message menu. | Fixed: listed. |
| 16 | Low | `shift`, `modal`, `defaultOpen` unmapped. | Fixed: mapped and kept. |
| 17 | Low | `anchor` narrower than UI SDK's. | Fixed: getter form accepted. |
