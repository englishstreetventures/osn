# Stress-plan review — profile-handle-input phase 3

Plan: `docs/superpowers/plans/2026-12-21-profile-handle-input-musubi.md`. Attacker run 1, read cold against `feat/profile-handle-input-cire` (51770de8b). 18 findings: 17 fixed in the plan, 1 rejected, 0 escalated.

| # | Sev | Finding | Outcome |
|---|---|---|---|
| 1 | High | E2E `musubi-surfaces.ts:1321-1327` measures the combobox height; after the swap that is the inner input, 34px inside the bordered 36px box, so CI's E2E goes red; plan said not to run E2E | Fixed: B points the check at the box, runs `test:e2e` once, adds `@tools/e2e` changeset |
| 2 | High | `control.dom.test.tsx:157-175,245-259` and its snapshot pin exact `controlClass`/`Input` strings | Fixed: listed in A's Files; classes go in `controlClass`/`controlInnerClass`, not `composeControl` |
| 3 | Med | Chromium shows the cancel button only on enabled, writable fields under hover/focus; an author `opacity` would re-show it everywhere | Fixed: Review Focus 1; ban on `opacity`/`visibility`/`pointer-events`; hover means hover on the button |
| 4 | Med | `getComputedStyle(el, "::-webkit-search-cancel-button")` does not return the button's style; no method to measure the hit box | Fixed: CDP `DOM.getDocument({pierce})` + `CSS.getComputedStyleForNode` + `DOM.getBoxModel`, as `paintedBox` |
| 5 | Med | Native Escape clear cannot be pinned in a happy-dom test; key tests already exist (`GlobalSearch.dom.test.tsx:218-270`) | Fixed: existing tests kept; Escape checked in Chromium |
| 6 | Med | Clearing with "×" closes the panel (query too short), not "empty state shows" | Fixed: Review Focus 2 rewritten |
| 7 | Med | Cire gate missed `soft-shapes`, `chosen-blocks`, `GuestsStack.households-search`; "FilterField" matches no file | Fixed: gate command lists them |
| 8 | Med | `.prep-pr/` is not gitignored; this stack may not publish to the Artifacts tab | Fixed: screenshots under `$TMPDIR`, no Artifacts publishing |
| 9 | Med | A mask filled with `currentColor` vanishes under forced colours | Fixed: forced-colours requirement and test |
| 10 | Med-low | Ink fill's placeholder colour is a `color-mix`, not `--ui-ink-secondary`; test sheet is light only; no contrast floor | Fixed: fill per fill, inline dark palette, 3:1 floor |
| 11 | Low-med | No Firefox/WebKit test browser; Review Focus 4 uncheckable | Fixed: Review Focus 5 says report it unchecked |
| 12 | Low | On phones the "@" (14px) is smaller than the 16px input text | Fixed: B extends `App.css`'s mobile exception to the "@" |
| 13 | Low | DESIGN.md ~1715-1720, ~1821-1822 also name `UsernameInput` | Fixed: listed in B |
| 14 | Low | Tailwind: `base:` must come first; URL escaping; duration var form | Fixed: in A's design limits |
| 15 | Low | `-- control` does not run the `profile-handle-input` file | Fixed: Step 4 names both |
| 16 | Low | Flow path is `tools/e2e/tests/flows/musubi-org-detail.flow.ts` | Fixed |
| 17 | Low | Autofill / back-forward case cannot arise: `autocomplete="off"` on both fields | Rejected-as-premise: line dropped (`GlobalSearch.tsx:118`, `SearchPage.tsx:61`) |
| 18 | Low | Planned Musubi browser tests repeat phase 1's measurements and the E2E check | Fixed: no new Musubi browser tests; E2E measures the box |

Plan shape changed (E2E now in B, new CDP command in A) but no new task or dependency; no re-run.
