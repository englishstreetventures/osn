# stress-plan — phase 2 plan (`2026-12-21-profile-handle-input-cire.md`)

Attacker run 1, 2026-12-21, on `feat/profile-handle-input-shared-ui` 5e727c06d. Read-only; nothing built.

| # | Sev | Finding | Outcome |
|---|---|---|---|
| 1 | High | "Dark is the default" is false: `global.css:139-140` maps light on `:root:not([data-theme])` under `prefers-color-scheme: light`, which headless Chromium reports; host two-ramp tests set `dataset.theme` for dark too (`ActionTip.browser.test.tsx:800-804`). | Fixed: every case sets `dataset.theme`. |
| 2 | High | `ms(getPropertyValue("--dur-fast"))` reads `calc(90ms * var(--motion-scale))` text → `NaN` (`global.css:266`); host tests resolve the token through a probe's `transitionDuration` (`tests/styles/transition-ui-colors.browser.test.tsx:56-59`). | Fixed: probe, as those tests do. |
| 3 | High | No gate renders the real call site; `soft-shapes.browser.test.tsx:352-381` already measures the co-host handle box at 34px / 14px under `global.css`; `HostsPanel.scope.browser.test.tsx` never touches the handle. Task 1's isolated file passes before and after the swap. | Fixed: Task 1 renders the real `HostsPanel`; the 34px and 14px cases are not written (soft-shapes holds them) and soft-shapes joins the gates. |
| 4 | Med | `passWithNoTests: true` (`cire/host/vitest.config.ts:36`) lets a wrong path exit 0. | Fixed: done-when names the test count. |
| 5 | Med | The DOM block holds ten cases (`ui.dom.test.tsx:710-837`), not seven; case 3's name wrong. | Fixed: table of ten. |
| 6 | Med | Three browser "drop" mappings partial: ink fill's type floor at face text, claim box `fontSize`, far-side press `onFocus` count. | Fixed: those three move to `shared/ui/tests/profile-handle-input.browser.test.tsx` (tests only; no source). Narrow-field size difference noted. |
| 7 | Med | `wiki/shared/component-library.md:1764` names `@cire/ui`'s copy and its test; Task 4 missed it and its grep would not catch it. | Fixed. |
| 8 | Med | `git grep` done-whens match the committed plan and spec docs. | Fixed: scoped to `':!docs/'`. |
| 9 | Low-Med | `Field`, `fireEvent`, `createSignal`, `flush` become dead imports in `ui.dom.test.tsx`; lint only warns. | Fixed: Task 3 names them. |
| 10 | Low | README "Four names" becomes three. | Fixed. |
| 11 | Low | Class strings identical after the swap (Field passes no `class`; `joined` drops `""`). | Confirmed premise; no change. |
| 12 | Low | `global.css:699-702` adds a 2px `:focus-visible` outline nobody measures on the inner input. | Fixed: case added to Task 1. |
| 13 | Low | AGENTS.md requires `test:mutation --changed` for cire tests; plan waived it. | Fixed: run it. |
| 14 | Low | Costs: isolated file (fixed with 3); separate lab changeset; bundle record without a build. | Isolated file fixed. Lab changeset **rejected**: `wiki/conventions/stacked-prs.md` §What a component pull request holds — "A change to `tools/lab` takes a `@tools/lab` changeset of its own, never shared with a `@cire/*` one." Bundle clause fixed: on a CI warning, measure with a clean `bun run --cwd cire/host build` and record. |

Totals: 14 findings — 12 fixed, 1 confirmed (no change), 1 partly rejected (lab changeset, rule cited), 0 escalated.

## Run 2 — on the revision (Task 1 changed shape)

| # | Sev | Finding | Outcome |
|---|---|---|---|
| 1 | Med | Ordered once-mocks get eaten by the focus and typing searches in a real browser; any wrong mock still sets `aria-invalid`. | Fixed: route by `POST`, `json` takes a status, assert the 404 text first. |
| 2 | Med | Case 5's yardstick ("as soft-shapes' other fields") does not exist; no Tab start. | Fixed: a "Before" `Input` ahead of the panel; ring compared with its keyboard ring. |
| 3 | Med | `watchTransitions` calls `ms`; "minus `ms`" would not compile. | Fixed: keep `ms`, use on both sides. |
| 4 | Low-Med | `afterEach` leaks renders and the hosts cache. | Fixed: copy soft-shapes' `afterEach`. |
| 5 | Low | 34px case's sides/fontSize/fill go to B `:253-284`, not soft-shapes. | Fixed in the table. |
| 6 | Low | Ink type floor tells only below 640px; "differs from ground" half dropped. | Fixed: 390px viewport, both halves. |
| 7 | Low | Changeset for `@shared/ui` left to a script that cannot answer it. | Fixed: `@shared/ui` patch, per `contributing.md:72`. |
| 8 | Low | Deleting the cire lab story loses the only cire-styled view of the field; retargeting is an import swap. | Escalated; owner 2026-12-21: "Keep, retarget (Recommended)". Fixed in Task 3. |
| 9 | Low | `component-library.md:1762` lists what the shared test measures. | Fixed: Task 4 edits it. |
| 10 | Low | Cases 1 and 2 repeat each other. | Fixed: merged; 6 tests. |
| 11 | Low | Duration alone can pass on the fallback under a coarse pointer. | Fixed: easing checked against cire's `--ease-out` and unlike the fallback. |
| 12 | Low | Two more browser files render `HostsPanel`. | Fixed: in Task 2 and Gates. |
| 13 | Trivial | Fixed count vs moved cases; pressBox line count; `:35`. | Fixed. |

Run 2 totals: 13 — 12 fixed, 0 rejected, 1 escalated.
