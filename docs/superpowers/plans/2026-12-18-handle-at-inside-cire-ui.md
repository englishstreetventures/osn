# Handle fields, phase 2: `@cire/ui` `UsernameInput` with the "@" inside the box — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this repository the builder runs `new-feat` against this plan, and `prep-pr` at the end.

**Goal:** `@cire/ui`'s `UsernameInput` draws its "@" inside the field box, right against the typed text: muted while the field is empty, text colour once it holds a character — the same look phase 1 gave `@shared/ui`'s.

**Architecture:** As phase 1. The wrapper `<div>` is the control box (`controlBoxClass` from `@shared/ui/ui/control`); inside it an `aria-hidden` "@" `<span>` and a bare `<input>` (`controlInnerClass`) with no gap. The "@" colour switches in CSS on the input's `:placeholder-shown`. The API stays raw input props (`UsernameInputProps = InputProps`), so every prop but `class`, `size`, `fill` and `face` lands on the `<input>`.

**Tech Stack:** SolidJS, Tailwind v4 with the `base:` variant, Vitest (unit `*.dom.test.tsx`, real-Chromium `*.browser.test.tsx`), Stryker (`test:mutation`), the component lab (`tools/lab`).

**Spec:** `docs/superpowers/specs/2026-12-18-handle-at-inside-design.md` (approved by the owner 2026-12-18). Phase 1: `docs/superpowers/plans/2026-12-18-handle-at-inside-shared-ui.md`, PR #2916.

stress-plan: skipped, complexity 3 (no security area). The orchestrator checked the premises below on phase 1's head bb2fb4a5f instead.

## Premises (checked on feat/handle-at-inside-username-input bb2fb4a5f)

- `controlBoxClass(size, extra, face?, fill?)` and `controlInnerClass(fill?, face?)` are exported from `shared/ui/src/ui/control.ts`, reachable as `@shared/ui/ui/control` (`shared/ui/package.json` exports `./ui/control`); `@cire/ui` already depends on `@shared/ui` (`cire/ui/package.json:60`).
- `FACE_ATTRIBUTES` is exported from `shared/ui/src/ui/input.tsx` (`@shared/ui/ui/input`), next to `InputProps`.
- `@shared/ui`'s `MUTED`, `AT` and `pressBox` (`shared/ui/src/ui/username-input.tsx`) are module-private. Phase 2 copies them into the cire component rather than widen `@shared/ui`'s exports, so `@shared/ui` does not change in this phase (the handoff's instruction; the cire docblock already accepts two shapes for one idea).
- The one call site, `cire/host/src/components/HostsPanel.tsx:829-852`, passes `{...field}`, `size="form"`, `name`, `value`, `maxlength`, `placeholder="alice"`, `autocomplete="off"`, `autocapitalize`, `spellcheck`, `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete`, `aria-activedescendant`, `onInput`, `onKeyDown`, `onBlur`, `onFocus`, `disabled`, and no `class`, `fill` or `face`. Its parent is `relative min-w-48 flex-1`, and the suggestion list positions against that parent, not the component, so the wrapper's change of role does not move the list.
- The current cire component puts `class` on an outer row and renders `Input` (which carries its own box) beside the "@"; the test `"puts the caller's class on the row of @ and box, not on the box"` (`cire/ui/tests/ui.dom.test.tsx:730`) holds that. With the box as the wrapper there is no separate row: `class` goes on the box, as phase 1 did, and that test is rewritten, not kept.
- No E2E test or `cire/host` test reads the handle field's DOM shape (`git grep -ln 'UsernameInput\|osnHandle' -- 'cire/*tests*' tools/e2e` finds only `cire/ui/tests/ui.dom.test.tsx`).
- `cire/ui` has `test:run` (unit + astro), `test:browser` (real Chromium) and `test:mutation` (`cire/ui/package.json:51-53`). Phase 1's browser test is `shared/ui/tests/username-input.browser.test.tsx` (352 lines); its setup is the model.
- No `tools/lab/src/stories/cire-ui/` story shows `UsernameInput` today; `cire-mapping.ts` there maps the cire theme onto the lab frame.

## Global Constraints

- The value never contains the "@"; the "@" is `aria-hidden`.
- The box's corner is the `rounded-ui-field` token (via `controlBoxClass`), never a hard-coded radius.
- Muted colour is the control's placeholder colour on each fill; typed colour is `ui-ink`.
- The colour fade uses `--ui-dur-fast` and `--ui-ease-out` (written `ease-(--ui-ease-out)`), and none under `prefers-reduced-motion`.
- `Input`'s own classes do not change; `@shared/ui` does not change in this phase.
- `size`, `fill` and `face` reach the box; `aria-invalid="true"` draws the danger edge on the box; `disabled` dims the box.
- `UsernameInputProps = InputProps` stays; `HostsPanel.tsx` does not change; `role`, `aria-*` and `aria-activedescendant` land on the `<input>`; the caller's `placeholder="alice"` shows beside the muted "@"; the caller's `ref` receives the `<input>`.
- Tests in `cire/ui/tests/`; no comments beyond TSDoc on exports and single-line `// WARNING:` / `// DEFER:` (`landmines-style/no-comments`).
- Changeset for `@cire/ui` (patch: `private` package, visible change to one component). Mutation-test: `bun run --cwd cire/ui test:mutation --changed`.

## Review Focus

- The combobox: `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete`, a changing `aria-activedescendant`, and `onKeyDown`/`onFocus`/`onBlur` all reach the `<input>`, not the box.
- A press on the "@" or the box padding focuses the input and fires the caller's `onFocus` once (HostsPanel opens suggestions on focus); a press on the input itself is left to the browser.
- `disabled` (HostsPanel sets it while adding): the box dims and a press on the box does not focus the input.
- `placeholder="alice"`: the "@" is muted and "alice" shows in the placeholder colour; the cire theme's tokens, not the shared defaults, decide both colours.

---

### Task 1: `UsernameInput` draws the "@" inside the box

**Files:**
- Modify: `cire/ui/src/username-input.tsx`
- Modify: `cire/ui/tests/ui.dom.test.tsx` (the `UsernameInput` describe block)
- Create: `cire/ui/tests/username-input.browser.test.tsx`

**Interfaces:**
- Consumes: `controlBoxClass`, `controlInnerClass`, `type ControlFill` from `@shared/ui/ui/control`; `FACE_ATTRIBUTES`, `type InputProps` from `@shared/ui/ui/input`.
- Produces: `UsernameInputProps = InputProps` and `UsernameInput`, unchanged in shape.

- [ ] **Step 1: Write the failing unit tests** in `ui.dom.test.tsx`, keeping the two label/Field cases:
  - replace `"puts the caller's class on the row…"` with `"puts the caller's class on the box that holds the @ and the input"`: the element with `w-40` carries `rounded-ui-field` and contains both the span and the textbox; the textbox does not carry `w-40`.
  - `"the @ is hidden from assistive tech and not in the value"`: span `aria-hidden="true"`; typing `alice` leaves `input.value === "alice"`.
  - `"combobox attributes and handlers reach the input"`: pass `role="combobox"`, `aria-expanded="true"`, `aria-controls="l"`, `aria-autocomplete="list"`, `aria-activedescendant="o1"`, `onKeyDown`; `getByRole("combobox")` is the `<input>` and holds each attribute; a key press calls the handler.
  - `"a caller's ref receives the input"`.
  - `"pressing the @ focuses the input; not when disabled"`: mousedown on the span focuses the textbox and calls `onFocus` once; with `disabled` it does not.
  - `"placeholder defaults to one space, the caller's wins"`.
  - `"size reaches the box"`: `size="form"` puts `CONTROL_HEIGHT.form`'s class on the box, not the input.
- [ ] **Step 2: Write the failing browser test** `username-input.browser.test.tsx`, copying the setup of `shared/ui/tests/username-input.browser.test.tsx` and the cire theme setup of an existing `cire/ui/tests/*.browser.test.tsx`:
  - empty with `placeholder="alice"`: the "@" `color` equals the input's `::placeholder` colour;
  - after typing "f": the "@" `color` equals the input's `color`;
  - first render with `value="alice"`: "@" is text colour on the first read;
  - `fill="ink"`: both states hold against that fill's colours;
  - keyboard `Tab` shows the focus ring on the box; a mouse press does not;
  - `aria-invalid="true"`: the box's `border-color` is `ui-danger`;
  - `size="form"`: the input's height equals the box's content height;
  - in a 200px container, 40 typed characters leave the "@" width unchanged.
- [ ] **Step 3: Run** `bun run --cwd cire/ui test:run -- ui.dom` and `bun run --cwd cire/ui test:browser -- username-input` — expected: the new cases FAIL.
- [ ] **Step 4: Implement** in `username-input.tsx`: copy phase 1's `MUTED`, `AT` and `pressBox`; the wrapper is `group/handle base:cursor-text ${controlBoxClass(props.size, props.class, props.face, props.fill)}` with `onMouseDown={pressBox}`; the "@" span as phase 1; a bare `<input>` with `FACE_ATTRIBUTES[props.face ?? "text"]`, `class={controlInnerClass(props.fill, props.face)}`, `placeholder={props.placeholder || " "}`, and `{...omit(props, "class", "size", "face", "fill", "placeholder")}` spread last. Rewrite the docblock: the "@" sits inside the box, muted until typed; the reason this is not `@shared/ui`'s component (raw props for the combobox) stays.
- [ ] **Step 5: Run** both commands from Step 3, `bun run --cwd cire/ui typecheck`, `bun run --cwd cire/host typecheck` and `bun run lint` — expected: PASS.
- [ ] **Step 6: Mutation-test** `bun run --cwd cire/ui test:mutation --changed`; add a test for any surviving mutant a user could see.
- [ ] **Step 7: Commit** `feat(cire-ui): UsernameInput draws the @ inside the box, muted until typed`.

### Task 2: Lab story, docs, changeset

**Files:**
- Create: `tools/lab/src/stories/cire-ui/username-input.story.tsx` (empty with `placeholder="alice"`, filled, invalid, disabled; on the cire theme)
- Modify: `cire/host/DESIGN.md` (~line 449: "`UsernameInput` hands its `size` to its inner `Input`" — now: to its box, which holds the "@" and the input)
- Modify: `cire/ui/README.md` (~line 39) and the paragraph after it, where it describes `UsernameInput`
- Create: `.changeset/<name>.md` for `@cire/ui` (patch)

- [ ] **Step 1:** Write the story following an existing `cire-ui` story's shape; check it renders in the lab (`CLAUDECODE= bun run dev:lab`), and screenshot empty and filled.
- [ ] **Step 2:** Edit the two docs.
- [ ] **Step 3:** `bun run changeset`, `@cire/ui` patch: "UsernameInput shows its @ inside the field, muted until the person types."
- [ ] **Step 4:** `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh` — expected: no missing package (phase 1's `@shared/ui` changeset is on the base branch).
- [ ] **Step 5: Commit** `docs(cire-ui): the @ sits inside UsernameInput's box`.
