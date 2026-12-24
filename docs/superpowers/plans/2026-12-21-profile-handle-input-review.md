# stress-plan findings — profile-handle-input, phase 1

Plan: docs/superpowers/plans/2026-12-21-profile-handle-input.md · attacker, read-only, on origin/main b3b6ea131 · 2026-12-21

| # | Sev | Finding | Outcome |
|---|---|---|---|
| 1 | high | Task 2 let the builder delete `UsernameInput` cases Task 1 did not cover: every case in `shared/ui/tests/username-input.browser.test.tsx` measures the box (fade timing and reduced motion, first frame, ink outline, forced colours, `:has()` fallback, disabled, @ centring, five sizes, corner, claim face, caret on press, press never blurs); the DOM file's ref/native-attribute (`:80-103`) and placeholder (`:105-120`) cases test `UsernameInput`'s own forwarding | Fixed: Task 1 moves the browser file whole (`git mv`) to `profile-handle-input.browser.test.tsx` and re-points it; `UsernameInput`'s DOM file is kept unchanged; no deletions |
| 2 | medium | `test:run -- <name>` may not filter (`wiki/conventions/browser-tests.md:519-521`) | Fixed: commands name the vitest project and file path |
| 3 | medium | Task 1 lacked cire's DOM cases phase 2 drops: label-only accessible name (`cire/ui/tests/ui.dom.test.tsx:711-718`), `Field` wiring (`:720-729`), press on the input or a non-main button left to the browser (`:809-815`); and real-click `onFocus` once / disabled forced click (`cire/ui/tests/username-input.browser.test.tsx:330-372`) | Fixed: added to Task 1 Steps 1 and 2 |
| 4 | low | Premise named the wrong file for the combobox cases | Fixed: `cire/ui/tests/ui.dom.test.tsx:754-789` |
| 5 | low | `musubi/social` DeleteAccountPage tests (ref through two layers) never run | Fixed: added to Task 2 Step 4 |
| 6 | low | Stale "@ holder" references missing from the file lists | Fixed: added to Task 3 |
| 7 | low | Task 3 ran nothing that checks the story | Fixed: `tools/lab` `test:run` and `typecheck` |
| 8 | low | Corner class written without its `base:` prefix | Fixed |
| 9 | low | "Move" is a copy in phase 1; cire's TSDoc "Why this is not that component" must not carry over | Fixed |
| 10 | low | Process: builder skill, spec/plan not on the branch, lab changeset of its own, interactive `bun run changeset` | Fixed: Task 0 commits spec and plan; separate `@tools/lab` changeset written by hand; dispatch goes to `designer` under orchestrate (wiki `stacked-prs.md` §Who builds it) |
| 11 | low | No failure-mode list before isolated tests | Fixed: Task 1 Step 0 lists them in `NEW-FEAT.md` |

Fixed 11 · rejected 0 · escalated 0. No re-run: the fixes close findings and add no step that changes the design.
