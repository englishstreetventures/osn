# Handle fields, phase 1: `@shared/ui` `UsernameInput` with the "@" inside the box — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. In this repository the builder runs `new-feat` against this plan, and `prep-pr` at the end.

**Goal:** `@shared/ui`'s `UsernameInput` draws its "@" inside the field box, right against the typed text: muted while the field is empty, text colour once it holds a character.

**Architecture:** The wrapper `<div>` becomes the control box: it takes the control classes from `control.ts` (size, fill, edge, `rounded-ui-field` corner, focus, invalid and disabled looks, read off the inner input with `has-[…]` variants). Inside it, an `aria-hidden` "@" `<span>` and a borderless, transparent `<input>` sit with no gap. The "@" colour switches in CSS on the input's `:placeholder-shown` state.

**Tech Stack:** SolidJS, Tailwind v4 with the `base:` variant, Vitest (unit `*.dom.test.tsx` and real-Chromium `*.browser.test.tsx`), the component lab (`tools/lab`).

**Spec:** `docs/superpowers/specs/2026-12-18-handle-at-inside-design.md` (approved by the owner 2026-12-18)

stress-plan: skipped, complexity 3 (no security area). The orchestrator checked the premises below on `origin/main` a7bf19ac6 instead, and fixed six plan errors they showed (§Premises).

## Premises (checked on origin/main a7bf19ac6)

- `controlClass` and `composeControl` carry no height: `Input` adds `CONTROL_HEIGHT[size]` itself (`shared/ui/src/ui/input.tsx`, the `class=` line; `CONTROL_HEIGHT` exported from `control.ts`). So `controlBoxClass` adds `CONTROL_HEIGHT[size]` and `base:flex` explicitly.
- The fill's placeholder colour lives in the fill's *head* (`GROUND_HEAD`: `base:placeholder:text-ui-ink-secondary`; `INK_HEAD`: the `color-mix` placeholder). On a wrapper `<div>` it does nothing, and the inner `<input>`'s `::placeholder` falls back to Tailwind preflight's 50% `currentcolor`. So the inner input's classes depend on the fill (and the face, whose `claim` face carries `placeholder:` and text classes): `controlInnerClass(fill, face)`, not a constant.
- The `ink` fill's focus is two rules (`INK_TAIL`): `base:focus:border-ui-accent` on any focus and the outline on `focus-visible`. The box needs both: `base:has-[input:focus]:border-ui-accent` and `base:has-[input:focus-visible]:outline-…`. The `ground` fill's ring is `focus-visible` only (`GROUND_TAIL`).
- The size's vertical padding (`CONTROL_PAD`: `md` is `base:px-3 base:py-2`) inside a fixed height leaves an 18px-tall inner input at `md`. The box takes the size's horizontal padding only (`composeControl`'s `pad` argument), centres its children, and the input takes `h-full`.
- Callers spread `Field`'s props and pass a `ref` and native attributes to `UsernameInput` (`osn/auth-ui/src/Register.tsx:878-884` `{...field} ref={handleField} required spellcheck`; `musubi/social/src/pages/DeleteAccountPage.tsx:522-533` `{...field} ref=… autocomplete autocapitalize spellcheck enterkeyhint`; `osn/auth-ui/src/CreateProfileForm.tsx:135-141` `id required spellcheck`). Every one of them, `ref` included, must land on the inner `<input>`; the component's own ref for click-to-focus must not replace the caller's.
- No call site passes `class` (`git grep -n -A12 '<UsernameInput' origin/main`), so moving `class` from the row to the box changes no caller.
- The existing control unit test is `shared/ui/tests/ui/control.dom.test.tsx`; a real-Chromium control test exists at `shared/ui/tests/control.browser.test.tsx` (copy its setup).
- The `base:` variant is `:where(&)` (`shared/design-tokens/src/tokens.css:66`); `has-[…]` with `base:` already ships (`shared/ui/src/ui/tooltip-classes.ts:12`). The corner token is `--radius-ui-field: var(--ui-radius-field, …)` (`shared/design-tokens/src/tokens.css:180`).

## Global Constraints

- The value callers receive never contains the "@"; the "@" is `aria-hidden`.
- The box's corner is the `rounded-ui-field` token, never a hard-coded radius: rounded rectangle or pill is the surface's choice.
- Muted colour is the control's placeholder colour (`ui-ink-secondary` on `ground`; the `color-mix(in oklab, var(--ui-ink-secondary), var(--ui-ink) 15%)` mix on `ink`). Typed colour is the control's text colour (`ui-ink`).
- The colour fade uses `--ui-dur-fast` and `--ui-ease-out`, and none under `prefers-reduced-motion`.
- `Input`'s own rendered classes do not change: every other `Input` in the monorepo renders as before.
- `size`, `fill` and `face` reach the box; `aria-invalid="true"` on the input draws the danger edge on the box; `disabled` dims the box.
- No call site changes in this phase (Register, CreateProfileForm, DeleteAccountPage).
- Tests live in `shared/ui/tests/`; no comments beyond TSDoc on exports and single-line `// WARNING:` or `// DEFER:` (`landmines-style/no-comments`).
- Changeset for `@shared/ui` (minor: a visible change to an exported component).

## Review Focus

- A caller that passes its own `placeholder` (cire passes `"alice"`): the "@" must still be muted while empty and the placeholder must still show. Test in Task 2.
- Browser autofill or a value set before mount (`value="alice"` on first render): the "@" must render in text colour with no flash of muted. Test in Task 2.
- Keyboard focus: the focus ring shows on the box, and only on visible focus, as `Input` does today. Test in Task 2.
- `aria-invalid="true"` from `Field`: the danger edge shows on the box, not on the now-borderless input. Test in Task 2.
- A narrow field (a 200px container): the "@" never wraps or shrinks, and the input text scrolls inside. Test in Task 2.

---

### Task 1: A box-only class helper in `control.ts`

**Files:**
- Modify: `shared/ui/src/ui/control.ts`
- Test: `shared/ui/tests/ui/control.dom.test.tsx` (exists; extend it)

**Interfaces:**
- Produces: `controlBoxClass(size: ControlSize | undefined, extra: string | undefined, face?: ControlFace, fill?: ControlFill): string`, the box classes for a wrapper that holds an input: the same fill, edge, corner, padding, height and type as `controlClass`, plus `base:flex base:items-center` and `CONTROL_HEIGHT[size]`, the size's horizontal padding only (no `py-*`), with focus, invalid and disabled moved to `base:has-[input:focus-visible]:…` (and, on `ink`, `base:has-[input:focus]:border-ui-accent`), `base:has-[input[aria-invalid=true]]:…` and `base:has-[input:disabled]:…`, and no `placeholder:` class. Plus `controlInnerClass(fill?: ControlFill, face?: ControlFace): string`: the classes for the bare inner `<input>` (`base:min-w-0 base:flex-1 base:h-full base:bg-transparent base:border-0 base:p-0 base:outline-none`, `font` and `color` inherited explicitly, the fill's own `placeholder:` colour, and the face's classes).

- [ ] **Step 1: Write the failing tests**
  - `controlBoxClass("md", undefined)` contains `base:rounded-ui-field`, `base:h-9`, `base:px-3` and `base:has-[input:focus-visible]:ring-2`, and contains no bare `base:focus-visible:` class, no `base:py-` class and no `placeholder:` class.
  - `controlBoxClass("md", undefined, undefined, "ink")` contains `base:has-[input:focus]:border-ui-accent`.
  - `controlInnerClass()` contains `base:placeholder:text-ui-ink-secondary`; `controlInnerClass("ink")` contains the `color-mix` placeholder class.
  - `controlBoxClass("md", undefined, undefined, "ink")` contains `base:has-[input[aria-invalid=true]]:border-ui-danger` and the `ink` edge `base:border-ui-ink/55`.
  - `controlClass("md", undefined)` returns exactly what it returned before (snapshot the string before the change, in this step).
- [ ] **Step 2: Run** `bun run --cwd shared/ui test:run -- control` — expected: the new cases FAIL, the snapshot passes.
- [ ] **Step 3: Implement** `controlBoxClass` and `controlInnerClass` in `control.ts`, building the box from the same parts `composeControl` uses so the two cannot drift. Export both with TSDoc.
- [ ] **Step 4: Run** the same command — expected: PASS.
- [ ] **Step 5: Commit** `feat(shared-ui): control box classes for a wrapper that holds an input`.

### Task 2: `UsernameInput` draws the "@" inside the box

**Files:**
- Modify: `shared/ui/src/ui/username-input.tsx`
- Modify: `shared/ui/tests/ui/username-input.dom.test.tsx`
- Create: `shared/ui/tests/username-input.browser.test.tsx`
- Modify: `tools/lab/src/stories/shared-ui/forms.story.tsx` (the `Username` story)

**Interfaces:**
- Consumes: `controlBoxClass`, `controlInnerClass` from Task 1.
- Produces: the same `UsernameInputProps` and `UsernameInputStatus` exports, unchanged in shape.

- [ ] **Step 1: Write the failing unit tests** in `username-input.dom.test.tsx`, keeping every existing case:
  - `"the @ sits inside the box"`: the element carrying `rounded-ui-field` contains both the "@" span and the textbox.
  - `"the @ is hidden from assistive tech and not in the value"`: the span has `aria-hidden="true"`; typing `alice` calls `onInput("alice")`.
  - `"clicking the @ focuses the input"`: click the span; `document.activeElement` is the textbox.
  - `"a caller's ref and native attributes reach the input"`: pass `ref`, `id`, `required`, `aria-describedby`; the ref receives the `<input>` and each attribute is on it.
  - `"a placeholder of one space is supplied when the caller gives none, and the caller's wins"`: no prop → `placeholder=" "`; `placeholder="alice"` → `"alice"`.
- [ ] **Step 2: Write the failing browser test** `username-input.browser.test.tsx` (copy the setup of `badge-default.browser.test.tsx`):
  - empty field: the "@" computed `color` equals the input's `::placeholder` computed colour (read from a sibling plain `Input` with a placeholder, under the same fill);
  - after `userEvent.type(textbox, "f")`: the "@" `color` equals the input's own computed `color`;
  - first render with `value="alice"`: the "@" is text colour on the first frame read;
  - `fill="ink"`: both states hold against that fill's placeholder and text colours;
  - keyboard `Tab` into the field: the box's computed `box-shadow` (ground) or `outline` (ink) shows the focus ring; a mouse click does not;
  - `aria-invalid="true"`: the box's `border-color` equals the `ui-danger` colour;
  - `fill="ink"`, focused by mouse: the box's `border-color` equals the `ui-accent` colour;
  - with `placeholder="alice"`: the input's `::placeholder` computed colour equals a plain `Input`'s under the same fill;
  - the inner input's height equals the box's content height (no clipped 18px input);
  - the box's `border-radius` equals the computed `--ui-radius-field` value under a theme where that token is `9999px`, and under the default token: one pill, one rounded rectangle;
  - in a 200px container, typing 40 characters keeps the "@" `getBoundingClientRect().width` unchanged.
- [ ] **Step 3: Run** `bun run --cwd shared/ui test:run -- username-input` and `bun run --cwd shared/ui test:browser -- username-input` — expected: the new cases FAIL.
- [ ] **Step 4: Implement** in `username-input.tsx`: the wrapper takes `controlBoxClass(props.size, props.class, props.face, props.fill)` plus `base:flex base:items-center base:cursor-text`; the "@" span takes the placeholder colour, then the text colour via `base:has-[input:not(:placeholder-shown)]:` on the wrapper (a `group` on the box and `group-has-[…]` on the span), `base:shrink-0`, and `base:transition-colors` with the fast duration and ease-out tokens and `base:motion-reduce:transition-none`. A `<input>` (not `Input`) with `controlInnerClass(props.fill, props.face)`, the face attributes `Input` applies (`FACE_ATTRIBUTES` in `input.tsx`: export it rather than copy it), `placeholder` defaulting to `" "`, and every other prop the caller passes — `ref`, `id`, `aria-*`, `required`, `spellcheck`, `enterkeyhint` — spread onto it; the caller's `ref` still receives the element. A click on the wrapper outside the input focuses the input; a click on the input itself is left to the browser so the caret lands where clicked. Keep the status lines and the outer column as they are. Update the docblock to say the "@" sits inside the box.
- [ ] **Step 5: Update the lab story** `Username` in `forms.story.tsx`: show empty and filled side by side, on `ground` and `ink`, and one with a pill corner (`--ui-radius-field: 9999px` on its frame).
- [ ] **Step 6: Run** both commands from Step 3, then `bun run --cwd shared/ui typecheck` and `bun run lint` — expected: PASS.
- [ ] **Step 7: Commit** `feat(shared-ui): UsernameInput draws the @ inside the box, muted until typed`.

### Task 3: Docs and changeset

**Files:**
- Modify: `musubi/social/DESIGN.md:1712-1715` (the paragraph "A field that asks for a handle…": now the "@" sits inside `Input`'s box at its left padding, in the placeholder ink while empty and the text ink once typed)
- Modify: `wiki/shared/component-library.md:129` (`UsernameInput ("@" inside the box + availability status)`)
- Modify: `shared/ui/README.md` where it describes `UsernameInput`
- Check: `osn/auth-ui/DESIGN.md` lines that name `UsernameInput` (107, 505, 519) say nothing about where the "@" sits; change them only if they do.
- Create: `.changeset/<name>.md` for `@shared/ui` (minor)

- [ ] **Step 1:** Invoke `write-wiki` before editing the wiki page; edit with Edit in the worktree.
- [ ] **Step 2:** `bun run changeset`, `@shared/ui` minor, summary: "UsernameInput shows its @ inside the field, muted until the person types."
- [ ] **Step 3:** `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh` — expected: no missing package.
- [ ] **Step 4: Commit** `docs: the @ sits inside UsernameInput's box`.

---

## Phase 2 (outline)

Status: outline

Plan path when written in full: `docs/superpowers/plans/2026-12-18-handle-at-inside-cire-ui.md`.

- **Scope:** `cire/ui/src/username-input.tsx` takes phase 1's `controlBoxClass` and `controlInnerClass` and draws the "@" inside the box with the same muted-then-ink rule, keeping its raw-input-props API, so `HostsPanel.tsx`'s combobox `role`, `aria-*` and `aria-activedescendant` still land on the `<input>`. Its caller's `placeholder="alice"` shows beside the muted "@".
- **Files:** `cire/ui/src/username-input.tsx`, `cire/ui/tests/ui.dom.test.tsx` (its `UsernameInput` cases), a `cire/ui/tests/*.browser.test.tsx`, a `tools/lab/src/stories/cire-ui/` story, `cire/host/DESIGN.md:449`, `cire/ui/README.md:39`, a changeset for `@cire/ui`. Mutation-test with `bun run --cwd cire/ui test:mutation --changed`.
- **Global Constraints:** as phase 1's, plus: the cire component keeps `UsernameInputProps = InputProps`; no change to `HostsPanel.tsx`.
- **Order:** stacked on phase 1's branch; it imports phase 1's helpers.
