# ProfileHandleInput, phase 2: cire's add-host field on it; `@cire/ui`'s `UsernameInput` deleted — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this repository `orchestrate` dispatches the builder, which runs `new-feat` against this plan, and `prep-pr` at the end.

**Goal:** `cire/host`'s add-host "OSN handle" field renders `@shared/ui`'s `ProfileHandleInput`; `@cire/ui`'s `UsernameInput`, its tests, its lab story and every doc line that names it are gone, and the field looks and behaves as it did on b3b6ea131.

**Architecture:** One import swap in `cire/host/src/components/HostsPanel.tsx`; the props at the call site stay as they are. `cire/ui/src/username-input.tsx` is phase 1's `ProfileHandleInput` with a different TSDoc and one difference in how it places `class` (it appends `props.class` after `controlBoxClass(size, undefined, face, fill)`; the shared one passes `clsx(props.class)` into `controlBoxClass`). The call site passes no `class`, so the rendered classes match. The cire-specific browser measurements — the "@" colours on cire's two ramps, cire's `--dur-fast` fade, cire's danger edge — move to `cire/host` and run on the real call site: the real `HostsPanel` under `cire/host/src/styles/global.css`, as `soft-shapes.browser.test.tsx`'s co-host case already renders it for the 34px height and 14px corner. The few generic cases the shared suite measures only in part are added to `shared/ui/tests/profile-handle-input.browser.test.tsx` (tests only).

**stress-plan:** run 2 on the revision, 2026-12-21: 13 findings, 12 fixed, 1 escalated (keep the cire-styled lab story, retargeted — see `## Decided`). Run 1 on 5e727c06d — 14 findings: 12 fixed, 1 confirmed the premise, 1 partly rejected (a separate `@tools/lab` changeset stays: `wiki/conventions/stacked-prs.md` §What a component pull request holds says "A change to `tools/lab` takes a `@tools/lab` changeset of its own, never shared with a `@cire/*` one"), 0 escalated. Findings: `docs/superpowers/plans/2026-12-21-profile-handle-input-cire-review.md`.

**Tech Stack:** SolidJS, Tailwind v4 with the `base:` variant, Vitest (`unit-dom` `*.dom.test.tsx`, real-Chromium `browser` `*.browser.test.tsx`), the component lab (`tools/lab`).

**Spec:** `docs/superpowers/specs/2026-12-21-profile-handle-input-design.md`. Phase 1's plan: `docs/superpowers/plans/2026-12-21-profile-handle-input.md`.

**Base:** branch `feat/profile-handle-input-shared-ui` at 5e727c06d (PR #2931, draft), itself on origin/main b3b6ea131.

## Premises (checked on `feat/profile-handle-input-shared-ui` 5e727c06d)

- `cire/host/src/components/HostsPanel.tsx:4` imports `{ UsernameInput } from "@cire/ui/username-input"`; `:829` renders it inside `<Field label="OSN handle">` with `{...field}`, `size="form"`, `name="osnHandle"`, `value`, `maxlength={64}`, `placeholder="alice"`, `autocomplete="off"`, `autocapitalize="none"`, `spellcheck="false"`, `role="combobox"` (with an `oxlint-disable-next-line jsx-a11y/prefer-tag-over-role` directive above it), `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`, `aria-activedescendant`, `onInput`, `onKeyDown`, `onBlur`, `onFocus`, `disabled`. No `class`.
- `@shared/ui` exports `"./ui/profile-handle-input": "./src/ui/profile-handle-input.tsx"` (`shared/ui/package.json:42`); it exports `ProfileHandleInput` and `ProfileHandleInputProps = InputProps`. `cire/host/package.json` already depends on `@shared/ui` (`workspace:*`).
- `git grep -n 'function pressBox' -- ':!docs/'` prints two lines: `cire/ui/src/username-input.tsx:15` and `shared/ui/src/ui/profile-handle-input.tsx:17` (five without the pathspec: the plan and spec under `docs/` quote it).
- `@cire/ui`'s `UsernameInput` is used by: `HostsPanel.tsx`, `cire/ui/package.json:45` (export `"./username-input"`), `cire/ui/tests/ui.dom.test.tsx` (import `:24`, block `:710-~815`), `cire/ui/tests/username-input.browser.test.tsx` (whole file), `tools/lab/src/stories/cire-ui/username-input.story.tsx` (whole file). No other source file (`git grep -n '@cire/ui/username-input'`).
- Docs naming it: `cire/host/DESIGN.md:449`, `cire/ui/README.md:7` (the "Eighteen components" list) and `:39-46` (the paragraph on why it differs), `tools/lab/README.md:40`, `wiki/conventions/component-lab.md:114`, `wiki/shared/component-library.md:48` (`@cire/ui` row), `:188` (tree line), `:1277` (the named-exports sentence). `scripts/bundle-size-budgets.txt:171-174` is a dated comment on a past measurement: history, left as is. `CHANGELOG.md` files and `.claude/metrics/*.json` are history: left as is.
- `cire/ui/tests/ui.dom.test.tsx`'s `UsernameInput` block (`:710-837`) holds ten cases, each covered by `shared/ui/tests/ui/profile-handle-input.dom.test.tsx` (S) or `shared/ui/tests/profile-handle-input.browser.test.tsx` (B):
  1. "names the control by the label alone — the @ isn't part of it" → S "names the control by its label alone — the @ isn't part of it"
  2. "wires up Field the same as a plain Input" → S "wires Field the same as a plain Input"
  3. "puts the caller's class on the box that holds the @ and the input" → S "class and size reach the box, not the input"
  4. "the @ is hidden from assistive tech and not in the value" → S, same name
  5. "combobox attributes and handlers reach the input" → S "combobox attributes, id, name and handlers reach the input"
  6. "a caller's ref receives the input" → S, same name
  7. "pressing the @ focuses the input and fires the caller's onFocus once; not when disabled" → S, same name; real click B "a real click on the @ fires the caller's onFocus once"; forced click B "does not focus a disabled input on a forced click"
  8. "leaves a press on the input itself, and any but the main button, to the browser" (`:808`) → S `:158`, same name
  9. "placeholder defaults to one space, the caller's wins" (`:816`) → S `:124`, same name
  10. "the face's markup lands on the input" (`:833`) → B `:322-347` (compares `autocapitalize` with a plain claim `Input`'s)
  Imports used only inside the block, which go with it: `Field` (`:1`), `fireEvent` (`:4`), `createSignal` and `flush` (`:5`), `UsernameInput` (`:24`). `oxlintrc.json:24` only warns on unused vars, so no gate catches them left behind.
- `cire/ui/tests/username-input.browser.test.tsx` cases and where each goes:
  - cire-specific, **move** to Task 1's `cire/host` file, at the real call site: "is the placeholder's beside a muted alice while empty, and the text's once typed" (both ramps; ground fill only — the call site passes no `fill`); "takes cire's own secondary and text inks" (both ramps); "fades on cire's fast duration and its ease-out, and not under reduced motion"; "draws cire's danger edge when the input is invalid" (both ramps, ground).
  - already at the real call site, **drop**: "takes a plain form Input's 34px and sides at size form, and the input fills its height" and "takes cire's 14px field corner" — `cire/host/tests/components/soft-shapes.browser.test.tsx:352-381` ("the co-host form") asserts the handle box at 34px with a 14px corner (`FORM_FIELD`, `:54`, via `misfits`, `:58-73`) under `global.css` at 390px and 1280px; the sides, `fontSize` and the input filling the box at `form` are B `:253-284` "takes a plain Input's height and sides at each size, and the input fills it".
  - covered by B, **drop**: "is the text's on the first frame when the value is there before mount" (B, `it.each(FILLS)` of the same name); "rings on keyboard focus as a plain Input does…" (B `:115`); "sets the @ right against the input, centred with it" (B "…at each size"); "keeps the @ its width in a narrow field…" (B `:307`, at default `md`; cire's ran at `form` — the property is size-independent); "dims the box, not the input inside it, when disabled" (B, same name); "on the @ while the input has focus keeps that focus…" (B `:405`); "does not focus a disabled input" (B `:397`).
  - covered by B **in part**, **add the missing part to B** (Task 3): "takes a plain ink Input's edge, well and type size at fill ink" — B has no text-face case at fill ink, so the box's type floor (`TYPE_FLOOR`, `shared/ui/src/ui/control.ts:124,212`) goes unchecked; "takes a plain claim Input's sides, tracking and type size at face claim" — B `:350` checks padding and capitals, `:322` tracking, none the box's `fontSize`; "on the @ focuses the input with the caret at the start, firing onFocus once; on the far side, at the end" — B `:361-373` checks the caret, `:375-381` counts `onFocus` for the "@" press only, not the far-side press.
- `cire/host`'s browser tests import `../../src/styles/global.css` (e.g. `tests/components/ColorPicker.browser.test.tsx:6`) and reset media in `afterEach` with `commands.emulateMedia(...)`. The light ramp is `:root[data-theme="light"]` (`global.css:194`), and also `:root:not([data-theme])` under `prefers-color-scheme: light` (`:139-140`), which headless Chromium reports — so an unset theme renders **light**, and every two-ramp host test sets `document.documentElement.dataset.theme` for dark too (`ActionTip.browser.test.tsx:800-804`, `GuestsLook.browser.test.tsx:83`). `global.css` maps `--ui-ink-secondary: var(--text-muted)` (`:564`) and `--ui-radius-field: 14px` (`:605`); `--dur-fast` is `calc(120ms * var(--motion-scale))` at `:259` and `calc(90ms * var(--motion-scale))` inside `@media (pointer: fine)` at `:266`, registered by no `@property`, so `getPropertyValue("--dur-fast")` returns unevaluated `calc(...)` text. Host tests resolve it through a probe: `probe.style.transitionDuration = "var(--dur-fast)"` then `getComputedStyle(probe).transitionDuration` (`tests/styles/transition-ui-colors.browser.test.tsx:56-59`, `WeddingList.browser.test.tsx:83-91`). `global.css:699-702` gives every `:focus-visible` element a 2px outline, which neither stand-in stylesheet has.
- `soft-shapes.browser.test.tsx`'s co-host case renders `<HostsPanel weddingId="wed_1" callerRole="owner" />` with `authFetch` mocked to a hosts list and finds the field as `screen.findByRole("combobox", { name: "OSN handle" })`. `HostsPanel.dom.test.tsx:631-633` reaches the add form's error state by answering the add with `json({ error: "No OSN account with that handle" }, 404)`; `Field` then sets `aria-invalid` on the input.
- `cire/host/vitest.config.ts:35` sets `passWithNoTests: true` on the browser projects: a wrong path exits 0 having run nothing.
- `cire/host`'s browser project has no setup file and `@tools/solid-testing` auto-cleans only with a global `afterEach` (`tools/solid-testing/src/index.ts:111-112`; globals off), so each file calls `cleanup()` itself; `HostsPanel` caches hosts per wedding (`__resetHostsCache`, `HostsPanel.tsx:211,457-459`). soft-shapes' `afterEach` (`:101-109`) does both, plus `authFetch.mockReset` and the theme.
- In a real browser, focusing the handle runs `onHandleFocus` → `runSearch("")` → `authFetch` (`HostsPanel.tsx:338-344,303`) and typing schedules a search after 280ms (`:148,:335`), so ordered `mockResolvedValueOnce` answers (`HostsPanel.dom.test.tsx:632-633`, happy-dom only) get eaten by the searches. Any wrong mock still ends in an add error (`:541-544`, `:81-84,:526`), so `aria-invalid` alone does not prove the 404 branch (`:497-500`).
- The handle input is `HostsPanel`'s first tab stop (`HostsPanel.tsx:751-852`); soft-shapes asserts no focus or ring anywhere.
- `--dur-fast` is 90ms only under `pointer: fine` (`global.css:266`) and otherwise 120ms (`:259`), equal to `--ui-dur-fast`'s fallback (`shared/design-tokens/src/tokens.css:317`); cire's `--ease-out` (`global.css:450`) differs from the fallback curve (`tokens.css:326`).
- `HostsPanel` also renders in `tests/components/HostsPanel.scope.browser.test.tsx:92` and `tests/components/RegistrySettingsView.money.browser.test.tsx:191`.
- `cire/host`'s browser project is selected with `bunx --bun vitest run --project browser <path>` from `cire/host` (`package.json` `test:browser` runs `--project browser --project browser-touch`).
- `tools/lab/tests/stories.dom.test.tsx` imports every story file by glob; deleting one story removes it from that run.

## Global Constraints

- Phase 1's: the value never contains the "@"; the "@" is `aria-hidden`; `size`, `fill`, `face`, `class` reach the box and every other prop (`ref`, `role`, `aria-*`) the `<input>`.
- The add-host field looks and behaves as it does on b3b6ea131: 34px `form` height, 14px corner, the combobox ARIA on the input, the suggestion list's keyboard handling unchanged. The suggestion list's look changes to `cire/host/DESIGN.md`'s (owner, `## Decided`): the panel `menuPanelClass("accent")` (the raised surface, `p-1.5`), its group label `menuLabelClass("accent", "eyebrow")`, the active row the command palette's `bg-gold/10` at `rounded-sm`, fading only under the pointer, with the portal menus' 2px inset focus ring while the arrow keys move it or once the pointer leaves the list; the arrow keys scroll the active row into view.
- `git grep -n 'function pressBox' -- ':!docs/'` prints one line (`shared/ui/src/ui/profile-handle-input.tsx`). The plan and spec under `docs/` quote the name, so the check excludes them.
- No props at the `HostsPanel` call site change; no `@shared/ui` source changes in this phase (its browser test file gains three cases and folds two repeated ones into their siblings).
- Tests in each package's `tests/`; `landmines-style/no-comments` (the existing `oxlint-disable-next-line` directive stays).
- Changesets, written by hand (`bun run changeset` is interactive): `@cire/ui` minor (export removed) and `@cire/host` patch in one file; `@tools/lab` patch in a file of its own.
- `bun run --cwd cire/host test:mutation --changed` runs and passes (AGENTS.md §Standing rules); `cire/ui` loses code only.
- Draft pull request, `Part of #2930`, `**Do not merge until**` the owner marks phase 3's feature pull request ready; stacked on #2931 with `gh-merge-base` `feat/profile-handle-input-shared-ui` and `gh stack link`.

## Review Focus

- The add-host combobox: `role`, `aria-expanded`, `aria-activedescendant`, `onKeyDown`, `onBlur`, `onFocus` still reach the input; the existing `HostsPanel` tests pass unchanged.
- Every dropped cire test case names the shared case that covers it (PR body table).
- The suggestion list: `HostsPanel.handle.browser.test.tsx` measures the raised surface, the eyebrow, the active row's wash and corner, and the keyboard ring at 3:1 or more against the panel and the wash on both ramps; a pointer-active row carries no ring.

---

### Task 0: Plan on the branch

- [ ] Copy this plan from `/Users/ac/.work/osn.git/main/docs/superpowers/plans/2026-12-21-profile-handle-input-cire.md` (and its review file, once `stress-plan` writes it) into the worktree; commit `docs: ProfileHandleInput phase 2 plan`.

### Task 1: cire's measurements move to `cire/host`, at the call site

**Files:**
- Create: `cire/host/tests/components/HostsPanel.handle.browser.test.tsx`

- [ ] Write the file first. It renders the real `HostsPanel` as `soft-shapes.browser.test.tsx:352-381` does (its module mocks `:7-21`, `import "../../src/styles/global.css"`), with a `@shared/ui` `Input size="form" aria-label="Before"` rendered ahead of it in the wrapper. It finds the field by `findByRole("combobox", { name: "OSN handle" })`, the box as `input.parentElement`, the "@" as the box's `[aria-hidden="true"]` child. `authFetch` routes by request: a `POST` add answers `json({ error: "No OSN account with that handle" }, 404)` (give `json` a status argument), every other call the hosts list or an empty search. Every case sets `document.documentElement.dataset.theme` to `"dark"` or `"light"`. `afterEach` copies soft-shapes' (`:101-109`: `cleanup`, `authFetch.mockReset`, `__resetHostsCache`, theme removed) and resets media. Cases (ground fill, the only one the call site uses):
  1. per ramp: while empty, the "@" colour equals the input's `::placeholder` colour and `var(--ui-ink-secondary)` resolved inside the box; once a character is typed, it equals the input's colour and `var(--ui-ink)` resolved there;
  2. once: the "@" fades `color` with a duration equal to a probe's computed `transitionDuration` for `var(--dur-fast)` and an easing equal to a probe's `transitionTimingFunction` for `var(--ease-out)`, and that easing differs from the probe for tokens.css's fallback curve (so a broken `var()` chain cannot pass); `transition-property: none` under `emulateMedia({ reducedMotion: "reduce" })`;
  3. per ramp: after typing `x` and submitting, the text "No OSN account found for @x." shows (the 404 branch, `HostsPanel.tsx:497-500`), the input carries `aria-invalid="true"`, and the box draws cire's danger edge, asserted the way `cire/ui/tests/username-input.browser.test.tsx:205-216` asserts it;
  4. once: click "Before", press Tab; the handle input has focus, the box's `boxShadow` equals "Before"'s when it was keyboard-focused, and the inner input's `outlineStyle` is `none` despite `global.css:699-702`.
  Helpers `settle`, `watchTransitions` (with the `ms` it calls), `frames` and `resolved` copy from `cire/ui/tests/username-input.browser.test.tsx`; `ms` reads both sides (the "@"'s and the probe's computed durations), never `getPropertyValue`.
- [ ] Run it against the current tree, before Task 2: `cd cire/host && bunx --bun vitest run --project browser tests/components/HostsPanel.handle.browser.test.tsx` (unsandboxed for Chromium). Done when the reporter shows the file and 6 passing tests (cases 1 and 3 on two ramps; 2 and 4 once), or 6 plus any case Task 3 moves here — a zero count is a wrong path, not a pass.
- [ ] Commit `test(cire-host): measure the add-host handle field on cire's ramps`.

### Task 2: `HostsPanel` renders `ProfileHandleInput`

**Files:**
- Modify: `cire/host/src/components/HostsPanel.tsx` (`:4` import, `:829` element name)

- [ ] Replace the import with `import { ProfileHandleInput } from "@shared/ui/ui/profile-handle-input";` in the file's import order, and `<UsernameInput` with `<ProfileHandleInput`. No prop changes.
- [ ] From `cire/host`: `bunx --bun vitest run --project unit-dom tests/components/HostsPanel.dom.test.tsx`, then `bunx --bun vitest run --project browser tests/components/HostsPanel.handle.browser.test.tsx tests/components/soft-shapes.browser.test.tsx tests/components/HostsPanel.scope.browser.test.tsx tests/components/RegistrySettingsView.money.browser.test.tsx` — four files reported, the handle file at Task 1's count; then `bun run --cwd cire/host typecheck`.
- [ ] Commit `refactor(cire-host): the add-host field renders ProfileHandleInput`.

### Task 3: `@cire/ui`'s `UsernameInput` deleted

**Files:**
- Delete: `cire/ui/src/username-input.tsx`, `cire/ui/tests/username-input.browser.test.tsx`
- Move: `tools/lab/src/stories/cire-ui/username-input.story.tsx` → `tools/lab/src/stories/cire-ui/handle-field.story.tsx` (`git mv`), importing `ProfileHandleInput` from `@shared/ui/ui/profile-handle-input`, `meta.title` `"cire/ui/Handle field"`; its states (`Empty`, `Filled`, `Invalid`, `Disabled`) and `cireStyle` mapping unchanged (owner, `## Decided`)
- Modify: `cire/ui/package.json` (drop the `"./username-input"` export), `cire/ui/tests/ui.dom.test.tsx` (drop the `UsernameInput` block `:710-837` and the imports only it used: `Field`, `fireEvent`, `createSignal`, `flush`, `UsernameInput` — check each has no other use first), `shared/ui/tests/profile-handle-input.browser.test.tsx` (three cases added)

- [ ] Before deleting the browser test, confirm each "drop" case in Premises against `shared/ui/tests/profile-handle-input.browser.test.tsx`; any not covered moves into Task 1's file.
- [ ] Add to `shared/ui/tests/profile-handle-input.browser.test.tsx`, on its own stand-in palette: (a) at a 390px viewport (`page.viewport(390, 844)`; the floor `text-base sm:text-ui-base`, `control.ts:124`, tells only below 640px), `fill="ink"`, face `text`: the box's edge, well and `fontSize` equal a plain ink `Input`'s, and differ from a ground box's; (b) at `face="claim"`, the box's `fontSize` equals a plain claim `Input`'s; (c) a press on the "@" then on the far side fires `onFocus` once each, from blurred (count 1 then 2, as cire's case did). Run `cd shared/ui && bunx --bun vitest run --project browser tests/profile-handle-input.browser.test.tsx` (unsandboxed); the count rises by three.
- [ ] Delete and edit as listed. `git grep -n '@cire/ui/username-input' -- ':!docs/'` prints nothing; `git grep -n 'function pressBox' -- ':!docs/'` prints one line.
- [ ] Run `bun run --cwd cire/ui test:run` (or its `test` script, as `AGENTS.md` §Commands says), `bun run --cwd cire/ui typecheck`, `bun run --cwd tools/lab test:run` and `typecheck`.
- [ ] Commit the shared test cases as `test(shared-ui): ProfileHandleInput's ink type floor, claim size and far-side focus`, then the deletions as `refactor(cire-ui): remove UsernameInput; the add-host field uses @shared/ui's`.

### Task 4: Docs

**Files:**
- Modify: `cire/host/DESIGN.md` (~449: `UsernameInput` → `@shared/ui`'s `ProfileHandleInput`), `cire/ui/README.md` (":7" list — "Eighteen" → "Seventeen" and drop the item; ":39-46" — drop the paragraph, and "Four names here are also `@shared/ui` parts" becomes three: `Button`, `Card`, `Skeleton`), `tools/lab/README.md` (:40 row: reworded for `cire/ui/Handle field`, `@shared/ui`'s `ProfileHandleInput` in cire's mapping, not deleted), `wiki/conventions/component-lab.md` (:114 row: the same, file `handle-field.story.tsx`), `wiki/shared/component-library.md` (:48 row, :188 tree line, :1277 named-exports sentence, :1762 — add the three cases Task 3 adds to the list of what `tests/profile-handle-input.browser.test.tsx` measures — and :1764 — drop the sentence that `@cire/ui`'s `UsernameInput` is a copy and names its test; say `cire/host`'s add-host field (`HostsPanel`) renders `ProfileHandleInput` and `tests/components/HostsPanel.handle.browser.test.tsx` measures it on cire's ramps).
- [ ] Invoke `write-wiki` before the two wiki edits. Every sentence states the present; no "was" / "used to".
- [ ] `git grep -n -e 'UsernameInput' -e 'username-input' -- cire/ tools/lab wiki/ ':!**/CHANGELOG.md'` prints only lines about `@shared/ui`'s `UsernameInput`; read each, since a line can name both.
- [ ] Commit `docs: the add-host field is ProfileHandleInput`.

### Task 5: Changesets

- [ ] `.changeset/profile-handle-input-cire.md`: `"@cire/ui": minor` (the `./username-input` export is removed; use `@shared/ui/ui/profile-handle-input`), `"@cire/host": patch` (the add-host field renders `ProfileHandleInput`; no visible change).
- [ ] `.changeset/profile-handle-input-cire-lab.md`: `"@tools/lab": patch` (the `cire/ui/UsernameInput` story becomes `cire/ui/Handle field`, on `@shared/ui`'s `ProfileHandleInput`). Its own file: `wiki/conventions/stacked-prs.md` §What a component pull request holds.
- [ ] `"@shared/ui": patch` in the first file too: Task 3 changes its tests, and `wiki/conventions/contributing.md:72` asks a changeset of every versioned package a pull request touches.
- [ ] `git diff --name-only feat/profile-handle-input-shared-ui...HEAD | bash scripts/changeset-required.sh` passes.
- [ ] Commit `chore: changesets for the add-host field`.

### Gates

- `cire/host`: `test:run`; the four browser files Task 2 names (four files reported); `typecheck`; `test:mutation --changed`.
- `cire/ui`: `test:run`, `typecheck`. `shared/ui`: the browser file above, `typecheck`. `tools/lab`: `test:run`, `typecheck`.
- Root: `bun run lint`, `bun run fmt:check` (or `fmt` then commit).
- CI's bundle-size job only warns. If it warns on `cire/host`, measure with a clean `bun run --cwd cire/host build` and record the total in `scripts/bundle-size-budgets.txt` as its header says.

---

## Phase 3 (outline)

See `docs/superpowers/plans/2026-12-21-profile-handle-input.md` §Phase 3 (outline).

## Decided

- 2026-12-21, owner, on stress-plan run 2 finding 8 ("Keep it, retargeted, or delete it as approved?"): **"Keep, retarget (Recommended)"** — the cire-styled lab story stays, pointed at `ProfileHandleInput`.
- 2026-12-21, owner, on the design review's findings on the suggestion list under the field (lines this branch did not otherwise touch): **"Fix on this branch"** — https://github.com/englishstreetventures/osn/issues/2930#issuecomment-7899660276. The Global Constraint above says what changes.
