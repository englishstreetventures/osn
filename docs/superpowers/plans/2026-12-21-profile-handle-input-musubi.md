# Profile handle input — phase 3: search clear button and Musubi search

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Musubi's rail search and `/search` page use `ProfileHandleInput`, with the "@" inside the box and the placeholder "name or handle", and every search field built on `@shared/ui`'s control draws its clear "×" in the design's own colours instead of the browser's.

**Architecture:** Two pull requests stacked on phase 2's (#2935). Task A styles the Blink/WebKit search cancel pseudo-element in an opt-in `@shared/ui` helper, `controlSearchClearClass(fill)`, which `Input` and `ProfileHandleInput` add when their `type` is `search` and cire's `FilterSearch` adds at its call site when its `type` is `search`. Task B swaps Musubi's hand-built "@" span plus `Input` for `ProfileHandleInput` in `GlobalSearch` and `SearchPage`.

**Tech Stack:** SolidJS 2, Tailwind v4 (`base:` variant layer in `@shared/ui`), Vitest browser mode (Chromium), Playwright E2E, Bun.

**Spec:** `docs/superpowers/specs/2026-12-21-profile-handle-input-design.md` (on the phase 1 and phase 2 branches). Outline this replaces: `## Phase 3 (outline)` of `docs/superpowers/plans/2026-12-21-profile-handle-input.md`.

stress-plan: run 1 — 18 findings, 17 fixed in the plan, 1 rejected (below), 0 escalated. Review: `docs/superpowers/plans/2026-12-21-profile-handle-input-musubi-review.md`.

## Decided

- The native search cancel "×": **"Style it"** (asked: keep, hide or style).
- Where it goes: **"Own PR, same session"** — its own `@shared/ui` pull request under the Musubi feature pull request, both built in this session.
- Both recorded: https://github.com/englishstreetventures/osn/issues/2930#issuecomment-7900963576
- Earlier decisions stand: https://github.com/englishstreetventures/osn/issues/2930#issuecomment-7889063322 and the phase 2 comments linked from it.
- Rejected finding 17 (Review Focus's autofill / back-forward case): both fields set `autocomplete="off"` (`GlobalSearch.tsx:114`, `SearchPage.tsx:58`), so the case cannot arise; the line is dropped.

## Branches

| Task | Branch | Cut from | Issue line | PR |
|---|---|---|---|---|
| A | `feat/profile-handle-input-search-clear` | `feat/profile-handle-input-cire` at 51770de8b | `Part of #2930` | draft, `**Do not merge until**` the owner marks B's PR ready |
| B | `feat/profile-handle-input` | A's branch once it has commits | `Closes #2930` | draft; the owner marking it ready approves the stack |

Each sets `git config branch.<name>.gh-merge-base <parent>`. Stack: `gh stack link 2931 2935 <A> <B>` — four deep, the limit.

## Global Constraints

- Phase 1's: the value never holds the "@"; the "@" is `aria-hidden`; `size`/`fill`/`face`/`class` reach the box, every other prop the input.
- The searchbox and combobox accessible names "Search people and organisations" stay.
- Arrow keys, Enter and Escape behave as on b3b6ea131 (`origin/main`).
- Tests in each package's `tests/`, never beside `src/`. `landmines-style/no-comments`.
- Changesets: A — `@shared/ui` patch (plus `@cire/host` patch if `FilterField.tsx` changes; a `@tools/lab` patch in its own file if a story changes). B — `@musubi/social` patch and `@tools/e2e` patch.
- Both pull requests open as drafts; only the owner marks B ready, which approves heads 5e727c06d, 51770de8b, A's and B's.
- Screenshots go under `$TMPDIR`, never in the tree (`.prep-pr/` is not gitignored). This stack publishes nothing to a PR's Artifacts tab (`prep-pr` §Artifacts, the stacked-under rule); show the orchestrator the files instead.
- Review findings on lines of a touched file that the task does not change: fixed on the branch when small and in the file's own concern; otherwise left as they are and listed in the PR's `## Decisions`, never filed (AGENTS.md §Issues). Say which in the report.

## Review Focus

1. Chromium shows the cancel button only on an enabled, writable field under hover or focus (its UA sheet: `opacity: 0; pointer-events: none` otherwise); WebKit shows it whenever the field holds a value. Task A keeps both rules: it never sets `opacity`, `visibility` or `pointer-events` on the pseudo-element, so a disabled, read-only or idle field shows no "×".
2. Clicking the "×" in `GlobalSearch` clears the query and fires `input`; the query is then too short (`musubi/social/src/lib/search.ts` `normaliseQuery`), so `showPanel()` is false and the panel closes — as on b3b6ea131.
3. Escape in `GlobalSearch` with text: `close()` runs with no `preventDefault` (`GlobalSearch.tsx:63-66`) and Chromium's default action clears the value and fires `input`. Only a trusted key in Chromium shows this.
4. Forced colours: the "×" stays visible (system colour), as `control.ts:71-73` requires of the control.
5. Firefox (floor 114) draws no cancel button; nothing in Task A adds one there. No test browser runs Firefox or WebKit; the report says so rather than claiming it was checked.

---

### Task 0: Commit this plan

- [x] On A's branch, `git add docs/superpowers/plans/2026-12-21-profile-handle-input-musubi.md docs/superpowers/plans/2026-12-21-profile-handle-input-musubi-review.md` and commit `docs: phase 3 plan for profile-handle-input`.

### Task A: `@shared/ui` — a search clear button in the design's colours

**Files:**
- Modify: `shared/ui/src/ui/control.ts` — export the classes as `controlSearchClearClass(fill)`; `controlClass`, `controlInnerClass` and `composeControl` (which `Textarea`, `Select` and `cire/ui/src/message-composer.tsx:25` also read) return what they did on 51770de8b. `input.tsx` and `profile-handle-input.tsx` add the helper when `type` is `search`.
- Unchanged (pinned strings): `shared/ui/tests/ui/control.dom.test.tsx` and its snapshot keep their 51770de8b values; any change to them is a bug.
- Test: `shared/ui/tests/control.browser.test.tsx` and `shared/ui/tests/profile-handle-input.browser.test.tsx`
- Modify: `cire/host/src/components/FilterField.tsx` — `FilterSearch` adds the helper when its `type` is `search` (the vendor directory's Keyword and Location pass no `type`). Test: `cire/host/tests/components/chosen-blocks.browser.test.tsx`, with `cancelButton` registered in `cire/host/vitest.config.ts`.
- Modify: `wiki/shared/component-library.md` (the `Input` and `ProfileHandleInput` entries, ~1759 pin note; `write-wiki` skill first)

**Interfaces:**
- Produces: `controlSearchClearClass(fill?: ControlFill): string` from `@shared/ui/ui/control`. `Input type="search"`, `ProfileHandleInput type="search"` and `FilterSearch type="search"` get the styled cancel button. Task B relies on `ProfileHandleInput`'s inner input getting it.

**Design (the designer's call, inside these limits):**
- `base:` first, then the pseudo-element variant (`base:[&::-webkit-search-cancel-button]:…`, as `base:placeholder:` in `control.ts:56,80` does); reversed, it matches nothing.
- `appearance: none`, with the "×" drawn by a mask (two `linear-gradient`s, or a data-URI SVG with `%20`/`%23` escapes) filled by `background-color`. At rest the fill matches the field's placeholder colour: `--ui-ink-secondary` on `ground`, the `color-mix` on `ink` (`control.ts:80`). On hover of the button itself (`::-webkit-search-cancel-button:hover`), `--ui-ink`. The "×" is a graphic: 3:1 against the field in both fills and both ramps, measured.
- Forced colours: under `forced-colors: active` the fill is a system colour (`ButtonText` or `CanvasText`) and `forced-color-adjust: none` on the pseudo-element, or whatever keeps it visible — checked with `page.emulateMedia({ forcedColors: "active" })` or the CDP equivalent.
- Never set `opacity`, `visibility` or `pointer-events` on it (Review Focus 1).
- Size: the glyph matches the control's text size; the hit box is no smaller than Chromium's native one. Measure both with the DevTools protocol, through a CDP session as `paintedBox` opens one (`shared/ui/tests/test-support/browser-commands.ts:115-121`; it shoots with `Emulation.setDeviceMetricsOverride` and `Page.captureScreenshot`): `DOM.getDocument({ pierce: true })`, then `CSS.getComputedStyleForNode` and `DOM.getBoxModel` on the button node. `getComputedStyle(el, "::-webkit-search-cancel-button")` does not return the button's style; do not use it.
- Fade, if any: `var(--dur-fast,var(--ui-dur-fast))` on `--ui-ease-out`, none under reduced motion — or no transition; say which in the PR.
- No markup change to `Input` or `ProfileHandleInput`; no JavaScript. Keyboard clearing stays Escape.
- Cire's `FilterSearch` (`cire/host/src/components/FilterField.tsx:22-36`) adds the helper on a search box, so its fields in `GuestTable.tsx:1083-1090` and `RsvpView.tsx:1002-1011` change too, and so does the lab story at `tools/lab/src/stories/shared-ui/forms.story.tsx:213-226`.

- [x] **Step 1: Write the failing browser test** in `control.browser.test.tsx`, through a new CDP command in `tests/test-support/browser-commands.ts` that returns the cancel button's computed `appearance`, `background-color` and box: an `Input type="search"` with a value, focused, in each fill and in light and dark (an inline dark palette, as `choice-geometry.browser.test.tsx:22` does; `tests/test-support/tailwind.css` is light only), has `appearance: none`, the at-rest fill above, a 3:1 contrast and a box no smaller than the native one (measure the native size first, on the unstyled input, and pin that number). Plus: disabled and read-only fields show no button (Chromium's own `opacity: 0` still applies); forced colours keep it visible.
- [x] **Step 2: Run** `bun run --cwd shared/ui test:browser -- control` — expect FAIL on `appearance`.
- [x] **Step 3: Implement** the helper in `control.ts` and its three call sites (`input.tsx`, `profile-handle-input.tsx`, `FilterField.tsx`); the pinned strings and snapshot in `control.dom.test.tsx` stay as they are.
- [x] **Step 4: Run** `bun run --cwd shared/ui test:browser -- control` and `-- profile-handle-input` (one case there: the inner input of a `ProfileHandleInput type="search"` gets the same `appearance` and fill), and `bun run --cwd shared/ui test:run` — expect PASS.
- [x] **Step 5: Render and look**: the lab's `shared-ui/forms` search story and cire's guest list filter, light and dark, focused with text, Chromium; screenshots under `$TMPDIR`.
- [x] **Step 6: Gates** — `bun run --cwd cire/host test:browser -- soft-shapes chosen-blocks GuestTable RsvpView GuestsStack.households-search`, `bun run --cwd tools/lab test:run` if a story changed, `bun run typecheck`, `bun run lint`, `bun run fmt:check`.
- [x] **Step 7: Commit** on A's branch with the changeset(s).

### Task B: Musubi search fields on `ProfileHandleInput`

**Files:**
- Modify: `musubi/social/src/components/GlobalSearch.tsx` (the `<span>@</span>` and `<Input>` in the `flex items-center gap-2` row, ~111-134)
- Modify: `musubi/social/src/pages/SearchPage.tsx` (same pattern, ~50-66)
- Modify: `musubi/social/src/App.css` (~435-441, the mobile input exception) — the "@" of a `ProfileHandleInput` steps to 16px below 768px with its input, so the "@" and the typed text stay one size on phones
- Test: `musubi/social/tests/components/GlobalSearch.dom.test.tsx`, `SearchPage.dom.test.tsx`; `tools/e2e/tests/support/musubi-surfaces.ts` (~1303-1327)
- Modify: `musubi/social/DESIGN.md` — §Text fields (~1300), the fade paragraph (~526, names `UsernameInput`), ~1715-1720 (`UsernameInput` draws every handle field) and ~1821-1822 (every text field is `Input` or `UsernameInput`): name `ProfileHandleInput` and say both search fields use it; §Form fields also names the clear "×" `@shared/ui` draws in a search field (`controlSearchClearClass`): the placeholder ink at rest, the text ink under the pointer, at the field's type size (the owner's choice, #2930).

**Interfaces:**
- Consumes: `ProfileHandleInput` from `@shared/ui/ui/profile-handle-input` (phase 1) with Task A's clear button.

- [x] **Step 1: Write the failing tests.** Dom (`GlobalSearch.dom.test.tsx`, `SearchPage.dom.test.tsx`): the placeholder is exactly `name or handle`; the input's accessible name is `Search people and organisations`; the "@" is an `aria-hidden` sibling of the input inside one box; typing `ali` gives the value `ali`. The existing key tests (`GlobalSearch.dom.test.tsx` ~218-270: arrows, Enter, ArrowUp wrap, Escape closes) stay unchanged and must pass after Step 3. E2E (`musubi-surfaces.ts`): the rail check measures the box (the input's parent) at 36px, not the input (which is 34px inside the bordered box); add a check that `/search`'s box is 44px if the flow visits `/search`, otherwise leave `/search` to the dom test's `h-11` class and say so. No new Musubi browser test: phase 1's tests already measure the "@" colours.
- [x] **Step 2: Run** `bun run --cwd musubi/social test:run` — expect FAIL on the placeholder.
- [x] **Step 3: Implement.** Replace the span and `Input` with `ProfileHandleInput`, keeping `id`, `type="search"`, `autocomplete="off"`, `role`, every `aria-*`, `value`, `onInput`, `onKeyDown` and `ref` on it. `GlobalSearch` passes no `class` (the box is `w-full`); `SearchPage` passes `class="h-11"`. Drop the `flex items-center gap-2` wrapper when nothing else sits in it. The App.css change above.
- [x] **Step 4: Run** `bun run --cwd musubi/social test:run` and `test:browser` — expect PASS. Then Escape once in Chromium by hand or in the E2E run: with text typed, Escape empties the field and the panel closes (Review Focus 3).
- [x] **Step 5: E2E** — the task changes a check, so run `bun run test:e2e` once locally (check `lsof -nP -iTCP:4000 -sTCP:LISTEN` first; one run on the machine at a time). Selectors: `musubi-surfaces.ts` ~1325 and `tools/e2e/tests/flows/musubi-org-detail.flow.ts` ~469, ~1051 find the field by role and name, which do not change.
- [x] **Step 6: Render and look**: the rail and `/search`, light and dark, empty and typed, 390px and 1280px; screenshots under `$TMPDIR`.
- [x] **Step 7: Gates** — `bun run typecheck`, `bun run lint`, `bun run fmt:check`; commit on B's branch with both changesets.
