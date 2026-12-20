# ProfileHandleInput, phase 1: the `@shared/ui` primitive, with `UsernameInput` built on it — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this repository `orchestrate` dispatches the builder (`designer`, `wiki/conventions/stacked-prs.md` §Who builds it), which runs `new-feat` against this plan, and `prep-pr` at the end.

**stress-plan:** run 2026-12-21 on origin/main b3b6ea131 — 11 findings, 11 fixed, 0 rejected, 0 escalated. Findings: `docs/superpowers/plans/2026-12-21-profile-handle-input-review.md`.

**Goal:** `@shared/ui` exports `ProfileHandleInput`, a raw-props text field with its "@" inside the box, muted until typed; `@shared/ui`'s `UsernameInput` renders it and keeps its API.

**Architecture:** `ProfileHandleInput` is `cire/ui/src/username-input.tsx`'s body on `origin/main` b3b6ea131, copied into `@shared/ui` (cire's file keeps its copy until phase 2 deletes it): a wrapper `<div>` with `controlBoxClass(size, …, face, fill)` plus `group/handle base:cursor-text` and `onMouseDown={pressBox}`, an `aria-hidden` "@" `<span>` with the fade and the muted class for the fill, and a bare `<input>` with `FACE_ATTRIBUTES`, `controlInnerClass(fill, face)`, `placeholder` defaulting to `" "`, and every other prop spread last. `UsernameInput` keeps its outer column and status lines, and renders `<ProfileHandleInput>` with `value`, `onInput` mapped to `e.currentTarget.value`, `type="text"`, `autocomplete="username"` and the rest of its props.

**Tech Stack:** SolidJS, Tailwind v4 with the `base:` variant, Vitest (unit `*.dom.test.tsx`, real-Chromium `*.browser.test.tsx`), the component lab (`tools/lab`).

**Spec:** `docs/superpowers/specs/2026-12-21-profile-handle-input-design.md`.

## Premises (checked on origin/main b3b6ea131)

- `shared/ui/src/ui/username-input.tsx` holds `MUTED`, `AT` and `pressBox` and renders its own box (the #2916 version). `cire/ui/src/username-input.tsx` holds the same three, byte for byte (the #2919 review diffed them), and its `UsernameInput(props: InputProps)` is the raw-props box this plan moves.
- `controlBoxClass`, `controlInnerClass` and `ControlFill` come from `shared/ui/src/ui/control.ts`; `FACE_ATTRIBUTES` and `InputProps` from `shared/ui/src/ui/input.tsx`.
- `shared/ui/package.json` lists exports by path (`"./ui/username-input": "./src/ui/username-input.tsx"`, line 54); a new file needs its own `"./ui/profile-handle-input"` line.
- Tests on main: `shared/ui/tests/ui/username-input.dom.test.tsx`, `shared/ui/tests/username-input.browser.test.tsx` (the colours, edges, heights, corner and press measured against a plain `Input`); `cire/ui/tests/username-input.browser.test.tsx` (the same on cire's ramps, plus real-click `onFocus` once and a disabled field refusing a forced click, `:330-372`); `cire/ui/tests/ui.dom.test.tsx` (`UsernameInput` block: label-only name `:711-718`, `Field` wiring `:720-729`, the raw-props combobox cases `:754-789`, a press on the input or a non-main button left to the browser `:809-815`).
- Every case in `shared/ui/tests/username-input.browser.test.tsx` measures the box, none the status lines or `onInput`; its `Handle` reaches the input as `input.parentElement` (`:28`). The box's corner class is literally `base:rounded-ui-field` (`shared/ui/src/ui/control.ts:42`).
- `shared/ui` runs Vitest projects `unit`, `unit-dom` and `browser` (`shared/ui/vitest.config.ts:35,46,56`); a file is selected by passing its path to `bunx --bun vitest run --project <name>`, never through `bun run … -- <filter>`, which `wiki/conventions/browser-tests.md:519-521` says Vitest ignores.
- `musubi/social/tests/pages/DeleteAccountPage.browser.test.tsx` focuses the `UsernameInput` through the caller's `ref` (`:375`) and types into it (`:497`, `:526`, `:562`); `DeleteAccountPage.dom.test.tsx` renders it too.
- `tools/lab/tests/stories.dom.test.tsx:10-12` imports every story file.
- `git grep -n ProfileHandleInput origin/main` prints nothing: the name is free.
- `UsernameInput` callers: `osn/auth-ui/src/Register.tsx`, `osn/auth-ui/src/CreateProfileForm.tsx`, `musubi/social/src/pages/DeleteAccountPage.tsx`. None changes.

## Global Constraints

- The value never contains the "@"; the "@" is `aria-hidden`.
- Corner from `rounded-ui-field`; muted colour is the fill's placeholder colour, typed colour `ui-ink`; fade on `--ui-dur-fast` (cire's `--dur-fast` first) and `--ui-ease-out`, written `ease-(--ui-ease-out)`; none under `prefers-reduced-motion`.
- `size`, `fill`, `face`, `class` reach the box; every other prop, `ref` and `role` and `aria-*` included, lands on the `<input>`. `aria-invalid="true"` draws the danger edge on the box; `disabled` dims the box and a press does nothing.
- `Input`'s rendered classes do not change. `UsernameInput`'s exported props and types do not change; no caller changes in this phase.
- One copy of `MUTED`, `AT` and `pressBox` in `@shared/ui` (cire's copy goes in phase 2).
- Tests in `shared/ui/tests/`; `landmines-style/no-comments`.
- Changesets, written by hand (`bun run changeset` is interactive): `@shared/ui` minor (a new export) in one file; `@tools/lab` patch in a file of its own (`wiki/conventions/stacked-prs.md` §What a component pull request holds).
- No `UsernameInput` test case is deleted in this phase; the box's browser cases move whole to `ProfileHandleInput`.
- A component pull request: draft, `Part of #2930`, `**Do not merge until**` the owner marks phase 3's pull request ready.

## Review Focus

- A caller's `ref`, `role="combobox"` and `aria-activedescendant` reach the `<input>` (cire's add-host field and Musubi's rail need them in phases 2 and 3).
- `UsernameInput` still names its value through `onInput(value: string)` and still shows its status lines; its DOM test file passes unchanged, and every browser measurement it had still runs, now against `ProfileHandleInput`.

---

### Task 0: Spec and plan on the branch

- [ ] Copy `docs/superpowers/specs/2026-12-21-profile-handle-input-design.md`, this plan and `docs/superpowers/plans/2026-12-21-profile-handle-input-review.md` from `/Users/ac/.work/osn.git/main/` into the worktree; commit `docs: ProfileHandleInput spec and phase 1 plan`.

### Task 1: `ProfileHandleInput`

**Files:**
- Create: `shared/ui/src/ui/profile-handle-input.tsx`
- Modify: `shared/ui/package.json` (export `"./ui/profile-handle-input"`)
- Create: `shared/ui/tests/ui/profile-handle-input.dom.test.tsx`
- Move: `shared/ui/tests/username-input.browser.test.tsx` → `shared/ui/tests/profile-handle-input.browser.test.tsx` (`git mv`, then re-pointed)

**Interfaces:**
- Produces: `ProfileHandleInput` and `type ProfileHandleInputProps = InputProps`, with TSDoc. Do not carry over cire's TSDoc section "Why this is not that component" (`cire/ui/src/username-input.tsx:40-51`).

- [ ] **Step 0: List the failure modes** in `NEW-FEAT.md` (`AGENTS.md` §What to test): one line per way the field can break — each Global Constraint and each case below — naming the test that catches it.
- [ ] **Step 1: Write the failing unit tests**: the "@" is `aria-hidden` and inside the input's parent element (`input.parentElement`, which carries the literal class `base:rounded-ui-field`); the field's accessible name is its label alone, the "@" not part of it; inside `Field` it is wired the same as a plain `Input` (`id`, `aria-describedby`, `aria-invalid`); `class`, `size` (`CONTROL_HEIGHT` class) reach the box, not the input; `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete`, `aria-activedescendant`, `id`, `name` and `onKeyDown` reach the input; a caller's `ref` receives the `<input>`; the placeholder defaults to one space and the caller's wins; a mousedown on the "@" focuses the input and fires `onFocus` once, and does nothing when `disabled`; a mousedown on the input itself, or with any but the main button, is left to the browser (no `preventDefault`, no programmatic focus).
- [ ] **Step 2: Move the browser test**: `git mv shared/ui/tests/username-input.browser.test.tsx shared/ui/tests/profile-handle-input.browser.test.tsx` and point its `Handle` at `ProfileHandleInput` (a local signal for `value`); keep every case and every measurement. Then add the cases it lacks: a real click on the "@" fires `onFocus` once; a disabled field refuses a forced click; the "@" colour equals a plain `Input`'s `::placeholder` colour while empty and its text colour after typing, on `ground` and `ink`; keyboard focus rings the box; `aria-invalid="true"` gives the box the `ui-danger` edge; `fill="ink"` and `face="claim"` give the box a plain `Input`'s edge, fill, padding and tracking at those values; at `size="md"` and `size="form"` the input fills the box's height; in a 200px container a 40-character value leaves the "@" width unchanged — each only where the moved file does not already measure it.
- [ ] **Step 3: Run** `(cd shared/ui && bunx --bun vitest run --project unit-dom tests/ui/profile-handle-input.dom.test.tsx)` and `(cd shared/ui && bunx --bun vitest run --project browser tests/profile-handle-input.browser.test.tsx)` — expected: FAIL (no module).
- [ ] **Step 4: Implement** `profile-handle-input.tsx` by copying the body of `cire/ui/src/username-input.tsx` on b3b6ea131 (its `MUTED`, `AT`, `pressBox` and component), imports from `./control` and `./input`, the `class` appended after `controlBoxClass(...)` with `clsx`. Add the export line.
- [ ] **Step 5: Run** both commands — expected: PASS. Then `bun run --cwd shared/ui typecheck`.
- [ ] **Step 6: Commit** `feat(shared-ui): ProfileHandleInput draws a field with the @ inside its box`.

### Task 2: `UsernameInput` on `ProfileHandleInput`

**Files:**
- Modify: `shared/ui/src/ui/username-input.tsx`
- Unchanged: `shared/ui/tests/ui/username-input.dom.test.tsx` (its ref, native-attribute and placeholder cases, `:80-120`, test `UsernameInput`'s own forwarding and stay).

- [ ] **Step 1: Run** `(cd shared/ui && bunx --bun vitest run --project unit-dom tests/ui/username-input.dom.test.tsx)` — expected: PASS on the unchanged component (the baseline).
- [ ] **Step 2: Implement**: delete `MUTED`, `AT` and `pressBox` from `username-input.tsx`; render `<ProfileHandleInput type="text" autocomplete="username" value={props.value} onInput={(e) => props.onInput(e.currentTarget.value)} size={props.size} face={props.face} fill={props.fill} class={props.class} placeholder={props.placeholder} {...others} />` inside the existing column, with the status lines unchanged. Update its TSDoc to say it renders `ProfileHandleInput`.
- [ ] **Step 3: Run** the `username-input` DOM file and both `profile-handle-input` files, as above — expected: PASS. `git grep -n 'function pressBox' -- shared/` prints one line.
- [ ] **Step 4: Run** `bun run --cwd osn/auth-ui test:run`, `(cd musubi/social && bunx --bun vitest run --project unit-dom tests/pages/DeleteAccountPage.dom.test.tsx)`, `(cd musubi/social && bunx --bun vitest run --project browser tests/pages/DeleteAccountPage.browser.test.tsx)`, `bun run --cwd shared/ui test:run`, `bun run --cwd shared/ui test:browser`, `bun run --cwd shared/ui typecheck`, `bun run lint`, `bun run fmt:check`.
- [ ] **Step 5: Commit** `refactor(shared-ui): UsernameInput renders ProfileHandleInput`.

### Task 3: Lab, docs, changeset

**Files:**
- Modify: `tools/lab/src/stories/shared-ui/forms.story.tsx` (a `ProfileHandleInput` story: empty with a placeholder, filled, invalid, disabled, a combobox-like `role`, on `ground` and `ink`, one on a pill corner)
- Modify: `wiki/shared/component-library.md` (the "A box around a bare input" and `UsernameInput` paragraphs: `ProfileHandleInput` draws the box and the "@"; `UsernameInput` renders it), `shared/ui/README.md`, `wiki/conventions/component-lab.md` and `tools/lab/README.md` (the new story)
- Modify: `tools/lab/src/stories/shared-ui/overview.story.tsx` (a `ProfileHandleInput` entry beside `UsernameInput`, `:149`)
- Modify: `wiki/shared/component-library.md` `:95` (the `control.ts` line), `:129` (the `shared/ui/src/ui/` tree gains `profile-handle-input.tsx`), `:1759` and `:1761` (the file that measures the box is now `tests/profile-handle-input.browser.test.tsx`); `shared/ui/src/ui/control.ts:255` (`controlBoxClass`'s TSDoc names `ProfileHandleInput` as the "@" holder)
- Create: `.changeset/<name>.md` (`@shared/ui` minor) and `.changeset/<other-name>.md` (`@tools/lab` patch), written by hand

- [ ] **Step 1:** Invoke `write-wiki` before the wiki edits.
- [ ] **Step 2:** `bun run --cwd tools/lab test:run`; `bun run --cwd tools/lab typecheck`; `bash scripts/validate-changesets.sh`; `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh`.
- [ ] **Step 3: Commit** `docs(shared-ui): ProfileHandleInput in the component library and the lab`.

---

## Phase 2 (outline)

Status: outline

Plan path when written in full: `docs/superpowers/plans/2026-12-21-profile-handle-input-cire.md`. Branch stacked on phase 1's.

- **Scope:** `cire/host/src/components/HostsPanel.tsx` imports `ProfileHandleInput` from `@shared/ui/ui/profile-handle-input` in place of `@cire/ui/username-input`; its props stay as they are (`size="form"`, `placeholder="alice"`, the combobox `role` and `aria-*`, handlers, `disabled`). Delete `cire/ui/src/username-input.tsx` and its `package.json` export. Move `cire/ui/tests/username-input.browser.test.tsx`'s cases that measure the field on cire's ramps to `cire/host/tests/components/` against `ProfileHandleInput` under cire's tokens; drop `cire/ui/tests/ui.dom.test.tsx`'s `UsernameInput` block, each case listed against the `@shared/ui` test that now covers it. Delete `tools/lab/src/stories/cire-ui/username-input.story.tsx` and its rows in `tools/lab/README.md` and `wiki/conventions/component-lab.md`. Update `cire/host/DESIGN.md` (~449) and `cire/ui/README.md` (~7, ~39).
- **Global Constraints:** phase 1's; the add-host field looks and behaves as it does on b3b6ea131 (34px `form` height, 14px corner, combobox ARIA on the input); `git grep -n 'function pressBox'` prints one line repo-wide. Changeset: `@cire/ui` minor (export removed), `@cire/host` patch, `@tools/lab` patch. Mutation-test `cire/host` is not required; `cire/ui` loses code only.
- **Order:** after phase 1.

## Phase 3 (outline)

Status: outline

Plan path when written in full: `docs/superpowers/plans/2026-12-21-profile-handle-input-musubi.md`. Branch stacked on phase 2's; the feature pull request, `Closes #2930`.

- **Scope:** `musubi/social/src/components/GlobalSearch.tsx:111-134` and `musubi/social/src/pages/SearchPage.tsx:50-66` replace their `<span>@</span>` and `<Input>` with `ProfileHandleInput`, keeping `id`, `type="search"`, `autocomplete="off"`, the combobox `role` and `aria-*`, `value`, `onInput`, `onKeyDown` and `ref` on the input; both placeholders become "name or handle"; `/search`'s `h-11` and `flex-1` go on the box (`class`). Tests: `musubi/social/tests/components/GlobalSearch.dom.test.tsx` and `SearchPage.dom.test.tsx` still pass; `GlobalSearch.browser.test.tsx` gains the "@" inside the box, muted then ink, and the rail field's 36px height; a `SearchPage` browser case for its 44px. E2E: `tools/e2e/tests/support/musubi-surfaces.ts:1325` and `musubi-org-detail.flow.ts:469,1051` find the field by role and name, which do not change; CI's E2E run shoots the rail. Update `musubi/social/DESIGN.md` (§Text fields ~1300 and the fade paragraph ~526, naming `ProfileHandleInput`).
- **Open question for the owner, asked before this plan is written in full:** with `type="search"`, Chromium draws its native cancel "×" (blue) and WebKit a grey circled "×" at the box's right once text is typed; nothing in the repo styles `::-webkit-search-cancel-button`, and a plain `Input type="search"` draws the same, so the choice (keep, hide, or style it) reaches every search `Input` in `@shared/ui`. Found by phase 1's rendered design check, 2026-12-21; phase 1 changed nothing.
- **Global Constraints:** phase 1's; the searchbox and combobox names "Search people and organisations" stay; Arrow keys, Enter and Escape behave as on b3b6ea131. Changeset `@musubi/social` patch. `Closes #2930`; draft; the owner marks it ready, which approves the stack.
- **Order:** last.
