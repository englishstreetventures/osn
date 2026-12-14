---
title: "Browser Tests"
tags: [conventions, testing]
related:
  - "[[contributing]]"
  - "[[review-findings]]"
  - "[[testing-patterns]]"
packages:
  - "@cire/invites"
  - "@cire/host"
  - "@cire/vendor"
  - "@cire/ui"
  - "@musubi/social"
  - "@pulse/web"
  - "@shared/ui"
last-reviewed: 2026-12-14
---

# Browser Tests

A second Vitest project — in `@cire/invites`, `@cire/host`, `@cire/vendor`,
`@cire/ui`, `@shared/ui`, `@musubi/social` and `@pulse/web` — that runs a handful of tests
in a **real Chromium** instead of jsdom/happy-dom. Files are named
`*.browser.test.ts(x)`.

```bash
bun run --cwd cire/invites test                 # fast tier (jsdom) — the default
bun run --cwd cire/invites test:browser         # browser tier
bun run --cwd cire/host test:run       # fast tier (happy-dom)
bun run --cwd cire/host test:browser   # browser tier
bun run --cwd cire/vendor test:run     # fast tier (happy-dom)
bun run --cwd cire/vendor test:browser # browser tier
bun run --cwd cire/ui test:run         # fast tier (happy-dom)
bun run --cwd cire/ui test:browser     # browser tier
bun run --cwd musubi/social test:browser
bun run --cwd pulse/web test:browser
bun run test:browser                        # every package that has one (turbo)
```

> [!important] Every primitive carries `transition-colors`, so a theme flip lags
> the assertion.
> `getComputedStyle` read immediately after toggling `.dark` returns the value
> part-way through the transition — at t=0, the **old** colour. A test that
> switches themes and measures must kill transitions first
> (`*, *::before, *::after { transition: none !important }` injected in
> `beforeAll`). Without it the assertion fails while the token chain underneath
> is entirely correct, and the failure points at the wrong thing.

The organiser's tier exists for one thing the portal has and the guest site
doesn't: **two ramps and mostly translucent ink tokens**. `tokens.test.ts`
measures the tokens as authored; only a browser can measure what an organiser's
screen ends up with once `bg-gold/12` over `bg-surface/30` over the page has
been composited under the text — which is exactly how the CSV panel's mandatory
column chips came to be marked in ink at **1.8:1** (dark) and **1.3:1** (light)
with a green suite. `ImportPanel.browser.test.tsx` measures the painted result
in both ramps; see the `paintedBackdrop` / `paintedInk` helpers there, which
composite on a 1×1 canvas rather than parsing colours by hand (the canvas parses
whatever syntax `getComputedStyle` returns — Tailwind's `/12` modifier computes
to a `color-mix` result Chrome serialises as `oklab(… / .12)`).

## Why it exists

jsdom computes **no CSS and no layout**. It never parses the stylesheet,
`getComputedStyle` returns roughly what was set inline, and
`getBoundingClientRect` is all zeroes. A whole class of this app's bugs is
therefore structurally invisible to the default tier — not hypothetically, but
in ways that have already shipped:

| Failure mode                                                                                                                                                  | Why jsdom can't see it                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **#203** — the Add-to-Calendar popover shipped at `z-90`, below the `z-100` modal it opens from, so it painted behind the backdrop: invisible and unclickable | jsdom has no paint order. `z-index.test.ts` can only assert the _numbers_ in `Z_LAYER`                                                                                      |
| A `Z_CLASS` entry naming a class Tailwind never emitted                                                                                                       | The scanner only sees literal source text, so a concatenated class compiles to **no CSS at all**, silently. `expect(Z_CLASS.MODAL_POPOVER).toBe("z-110")` passes either way |
| An ancestor gaining a stacking context (`transform`, `filter`, `opacity < 1`, `contain`) and trapping a portalled overlay                                     | Requires resolving containing blocks                                                                                                                                        |
| Tailwind v4's `scale-*` setting the standalone `scale` property, not `transform` — so a `transition-transform` that didn't list `scale` animates nothing      | Requires the compiled `transition-property`                                                                                                                                 |
| Two conflicting utilities on one element resolving by **stylesheet order**, not class-attribute order                                                         | Requires the generated stylesheet                                                                                                                                           |
| A `position: sticky` action bar resolving `bottom` against the scrollport (see [[frontend-patterns]] § Rendering and animation gotchas)                       | Requires layout                                                                                                                                                             |
| The global `prefers-reduced-motion` clamp actually applying                                                                                                   | Requires the cascade plus media emulation                                                                                                                                   |
| An `sr-only` control resolving against a distant positioned ancestor, so focusing it scrolls a whole dialog sideways (see [[frontend-patterns]] § Rendering and animation gotchas) | Requires containing blocks, scroll offsets and the browser's own focus-scroll                                                                                               |
| `overflow: hidden` still being a scroll container, and `overflow-x: clip` computing to `hidden` beside an `auto` axis                                         | Requires computed values and a real scroll offset                                                                                                                           |

The pre-existing answer to all of these is **text-matching drift guards** —
`styles/root-type-scale.test.ts`, `components/rsvp-responded.test.ts` (the
tick keyframe's drift guard — moved here from `rsvp-saved.test.ts` when the
recorded-reply confirmation itself moved off the Save button onto the events
section's Respond button, `claude/rsvp-respond-button-feedback-fop0di`,
2026-08-06),
`components/invite-theme.test.ts` all `readFileSync` a CSS file and regex it.
Those are still worth having: they are fast, and they catch a source change. But
they pin only that the source _says_ the right thing, never that the render
_does_. This tier is the other half.

## What belongs here (and what doesn't)

Put a test here **only if it needs a real engine.** The browser tier is ~10x the
startup cost of jsdom and needs a downloaded Chromium; every test that could
have lived in the fast tier and didn't is a tax on every CI run.

Good reasons: computed style from a real stylesheet, real geometry
(`getBoundingClientRect`, `elementFromPoint`), paint/stacking order, sticky or
scroll behaviour, media-query emulation, focus behaviour that depends on real
layout, and what Chrome's accessibility tree exposes, which both CSS and
Chrome's own mapping of HTML change ([[#Chrome's accessibility tree]]).

Not reasons: component logic, props, ARIA attributes, event handlers, class
strings. Those all belong in the fast tier — and a class-contract assertion
there is a genuinely useful complement, because it names the mechanism while the
browser test proves the outcome. `RsvpPanel.test.tsx` and
`RsvpPanel.browser.test.tsx` are the worked example of that pairing.

## How it is wired

`cire/invites/vitest.config.ts`, `cire/host/vitest.config.ts` and
`cire/vendor/vitest.config.ts` each define a `unit` and a `browser` project, and
`cire/invites` adds a third, `ssr`:

- **`unit`** — jsdom, `exclude`s `**/*.browser.test.{ts,tsx}` (and, in
  `cire/invites`, `**/*.ssr.test.{ts,tsx}`)
- **`browser`** — `include`s only `tests/**/*.browser.test.{ts,tsx}`, Playwright
  provider, headless Chromium
- **`browser-touch`** (`cire/host`) — `include`s only
  `tests/**/*.touch.browser.test.{ts,tsx}`, which `browser` excludes. The same
  plugins, provider and commands, and a browser of its own, so touch emulation
  never reaches a `browser` page ([[#Media emulation]]). `test:browser` runs
  both projects, and Stryker's config drops both. Run one touch file with
  `--project browser-touch`: under `--project browser` Vitest finds no file
  and exits 1.
- **`ssr`** (`cire/invites`) — `include`s only `tests/**/*.ssr.test.{ts,tsx}`,
  Node, Solid's server build; see [[cire-development#Tests]]

Naming rather than directory placement decides the project, so a file lands in
exactly one and no glob can swallow another's files. Browser tests live
in the package's `tests/` tree beside their fast-tier siblings, like every other
test in the repo — #867 moved the whole cire suite there, and a browser test
left next to its component matches no glob and silently never runs.

`unit` and `browser` share `solidPlugin()` and `tailwindcss()` in `cire/host`
and `cire/invites`; `cire/vendor`'s `unit` loads `solid()` alone and only its
`browser` adds `tailwindcss()`. Either way a browser test gets the **same
Tailwind build the app ships**. Import `../styles/global.css` at the
top of the file to have it applied.

### Two provider gotchas

Both cost real time to rediscover:

- **`launchOptions` belongs to the provider**, i.e. `playwright({ launchOptions })`
  — not to an entry in `browser.instances`, where it is accepted and silently
  ignored.
- **`headless` must sit at `browser` level**, not inside `instances`
  ([vitest-dev/vitest#7661](https://github.com/vitest-dev/vitest/issues/7661)).

### Putting the page back

Each test file runs in its own frame, so the DOM does not pass from one file to
the next, but it does pass from test to test within a file. The page around
the frame is shared wider still: media emulation, the pointer, held keys,
request routes, `localStorage` and `sessionStorage` pass to every file that
runs after it on the same page. Vitest gives each worker one page and feeds the
workers files from one queue, and it starts one worker fewer than the machine
has cores. CI's four-core runner starts three, so it puts more files after a
given one on its page than a laptop does: a file that leaves something behind
can pass on a laptop and fail in CI. `--maxWorkers=1` puts every file on one
page, which shows such a leak locally.

*Measured 2026-11-26 — `bunx --bun vitest run --project browser --maxWorkers=<n>`
in `musubi/social`, macOS, ten cores, with `SignUpFlow.browser.test.tsx` not
clearing storage after its tests: `--maxWorkers=1` failed 18 tests in four
files and `--maxWorkers=3` failed 2 in one. With it clearing storage, both
passed all 316.*

`@shared/ui`'s `browser` project names
[`tests/test-support/browser-setup.ts`](../../shared/ui/tests/test-support/browser-setup.ts)
in `setupFiles`, and its one `afterEach` puts the page back after every test:

1. `cleanup()` unmounts every render, which closes every Kobalte menu, popover
   and dialog drawn from it.
2. It closes any `dialog[open]` and `:popover-open` left in the top layer, and
   removes any `[data-kb-top-layer]` node.
3. It waits a task and then a frame, twice, so the `aria-hidden` writes
   Kobalte queued as its overlays unmounted land in this test and not the next
   ([[#A slow runner's frames]]). It turns media emulation off
   (`reducedMotion: "no-preference"`, `forcedColors: "none"`) in the same wait.
4. It puts back the attributes `<html>` and `<body>` had when the file loaded,
   which clears `aria-hidden`, `inert`, a scroll lock's inline style and any
   token a test set on `document.documentElement.style`, and scrolls the window
   to the top.

Vitest runs `afterEach` hooks in reverse order of registration, so a file's own
hooks run first and the setup's last. A file there adds an `afterEach` only for
what is its own: a viewport, a held pointer or key, a request route, a stubbed
global. A file whose every test wants an emulated preference sets it in a
`beforeEach`, since the setup turns it off after each test
(`button.browser.test.tsx`). The setup leaves storage alone, so a file that
writes to it clears it in its own `afterEach`. The other packages' browser
tiers have no such file, and each of their files restores what it changes:
`@musubi/social`'s `SignUpFlow.browser.test.tsx` clears `localStorage` and
`sessionStorage` after every test, so the files after it do not open on a
sign-up it left pending.

*Measured 2026-11-26 — `bunx --bun vitest run --project browser` in `shared/ui`, macOS on Apple silicon, `chromium_headless_shell-1248`, with a throwaway setup file whose `beforeEach` watched `<html>` and `<body>` for `aria-hidden` and `inert` writes across a task, a frame, a task and a frame: on `main`, 20 tests opened on a write the test before them had queued (5 in `dropdown-menu-default`, 15 in `dropdown-menu`); with the setup, none did, and all 619 tests passed.*

*Measured 2026-11-26 — `bun run --cwd shared/ui test:browser` 50 times in a row on the same machine: every run passed all 619 tests, `dropdown-menu-default` included, in 42.3s to 44.7s (mean 42.5s; one plain run on `main` took 42.1s).*

### Rendering

`@tools/solid-testing` works unchanged in browser mode — same `render`,
same queries, same `cleanup` ([[testing-patterns#Solid component tests]]). There is no separate render API to learn and no
`vitest-browser-solid` dependency; a browser test reads like every other
component test in the package.

The shared-factory idiom `cire/host/tests/test-support/mocks.ts` documents for
the fast tier —

```ts
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});
```

— is **fast-tier only**. In the `browser` project the factory is resolved
before the imported module exists, so the dynamic `import()` inside it never
lands. A browser-tier file writes its `vi.mock` factories **literally**
instead, with `vi.hoisted` for anything the factory needs to close over. The
failure mode is a run-level error in the mocker, naming neither the test nor
the file, and its text blames top-level variables — which is not the cause:

```
Error: [vitest] There was an error when mocking a module. If you are using "vi.mock" factory, make sure there are no top level variables inside, since this call is hoisted to top of the file.
```

The same error appears whenever a factory throws, so it says only that some
factory failed.

`vi.importActual` of the module being mocked does work in this tier. A literal
factory spreads the real `lib/api` exactly as a fast-tier one does
([[testing-patterns#Shared test harnesses]]);
[`ImportPanel.browser.test.tsx`](../../cire/host/tests/components/ImportPanel.browser.test.tsx)
and
[`PreviewInviteButton.browser.test.tsx`](../../cire/host/tests/components/PreviewInviteButton.browser.test.tsx)
both do. What fails is importing a different module inside the factory.

### Media emulation

`prefers-reduced-motion`, `prefers-color-scheme` and `forced-colors` are
properties of the browser _context_, so nothing inside the page can change them.
`tests/test-support/browser-commands.ts` registers an `emulateMedia` browser
command that runs in the node process with the Playwright `page` handle:

```ts
await emulate({ reducedMotion: "reduce" });
```

Always restore it — the page is shared by every test in a file and by the
files after it, so a leaked preference silently rewrites every later assertion
about motion. Restore it in an `afterEach` when one test sets it, or set it in a
`beforeAll` and restore it in an `afterAll` when every test in the file wants
it. In `@shared/ui` the tier's setup restores both preferences after every test
([[#Putting the page back]]), so a file there that wants one throughout
sets it in a `beforeEach`. A second
`browser.instances` entry with `contextOptions.reducedMotion` would also work,
but runs the _entire_ suite twice to serve the few tests that care.

`(pointer: coarse)` comes from CDP touch emulation instead,
`cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 })`,
switched off again in a `finally`. Switching it off does not put the page back
in CI's Linux Chromium. Headless Playwright gives Chromium a fine pointer and
hover with `--blink-settings` (`primaryPointerType=4`, `primaryHoverType=2`),
and switching emulation off restores what the machine itself reports instead:
a runner with no mouse reports none, so `(pointer: fine)` and `(hover: hover)`
stay false for the rest of that page's life. A Mac reports its trackpad, which
is why it never shows locally. The page is the worker's, so every file that
runs after a touch test on it loses Tailwind's `hover:` styles, which sit
inside `@media (hover: hover)`; `TopBar.contrast.browser.test.tsx`'s ⌘K hover
checks read the resting border, ground and ink there.

So touch tests run on pages of their own. In `@cire/host`, a file named
`*.touch.browser.test.tsx` belongs to the `browser-touch` project, which Vitest
runs in a browser of its own, and the `browser` project excludes it
([[#How it is wired]]). A touch file holds only tests that turn emulation on,
and checks nothing until it has: another touch file may have run on its page
first. The fine-pointer half of the same check stays in the main file:
`tests/styles/pace.browser.test.tsx` and `pace.touch.browser.test.tsx` share
their measuring helpers through `tests/test-support/dialog-pace.tsx`, and
`ChecklistView.assign.browser.test.tsx` and its `.touch` file through
`assign-pace.tsx`. `scripts/tests/browser-touch-files.test.ts` (in
`bun run test:scripts`) fails when a file under `cire/host/tests` that turns
touch emulation on does not match the `TOUCH` glob in `cire/host/vitest.config.ts`,
when no file does, or when the two projects stop including and excluding that
glob.

*Measured 2026-12-14 — CI run 48771993508 (`ubuntu-latest`), attempt 2: `pace.browser.test.tsx` finished at 11:52:38 and `TopBar.contrast.browser.test.tsx` next, at 11:52:39, failing both ⌘K hover checks with `["oklch(0.85 0.06 145 / 0.11)", "oklab(0.206 -0.0240007 0.0144211 / 0.3)", "oklch(0.946 0.011 90 / 0.58)"]` (dark); in attempt 1 TopBar ran before pace and passed. On macOS, `chromium_headless_shell-1248`, a throwaway copy of the TopBar file that turned touch emulation on in a `beforeAll` read the same three values in dark and the light ones CI read, and failed the same two checks. A throwaway file in the `browser` project that turned emulation on and left it on, run before the TopBar file with `--maxWorkers=1` (`bunx --bun vitest run --project browser --project browser-touch <both files> --maxWorkers=1`), failed the same two checks; named `.touch`, it ran in `browser-touch`, and the TopBar file passed three runs of three, a `browser` page reading `(hover: hover)` true while the touch page held emulation on. Chromium's `DevToolsEmulator::SetTouchEventEmulationEnabled` restores `embedder_primary_hover_type_` and its three siblings, which only the embedder's settings write.*

The `@shared/ui`, `@cire/ui`, `@musubi/social` and `@pulse/web` copies also take
`forcedColors`: `"active"` emulates a Windows contrast theme, which repaints
author colours in system ones and drops `box-shadow`.

The organiser's copy of the command also takes `colorScheme` (its two ramps are
`prefers-color-scheme` plus a `data-theme` override, and the ink contract has to
hold in both) and `media` (`"print"` lays the page out as it prints, `null` puts
the screen back — the seating chart's print sheet is checked this way), and
augments Vitest's `BrowserCommands` interface so `commands` is typed at the call
site rather than cast. The `@musubi/social` and `@pulse/web` copies augment it
too. The `@cire/invites`, `@cire/ui` and `@shared/ui` copies do not, and their
callers cast. All five packages type-check their tests: pulse's `tsconfig.json`
includes `tests/`, and the other four run `tests/tsconfig.json` in `typecheck`.

### A held press

`:active` holds only while the browser holds a real mouse button or key down
on the element. A dispatched `pointerdown` or `mousedown` sets none, and
`userEvent.click` lets go before the next line runs. `@shared/ui`'s
`browser-commands.ts` registers `pressPointer({ selector })` (the real pointer
to the element's centre, button held) with `releasePointer()`, and
`holdKey(key)` with `releaseKey(key)` (`"Space"` presses a focused button
while held). Let go of both in an `afterEach`, since a button or key left down
carries into the next test. `tests/button-press.browser.test.tsx` reads a
pressed `Button` this way.

### A failed fetch

A `vi.mock` factory that throws does not make the import reject: the mocker
reports the run-level error above instead. To test what a component does when a
module, or any request, fails to arrive, fail it in the browser. Two packages'
`browser-commands.ts` register a `failRequests` command, under one name with a
different argument, undo and reach:

| Package | `failRequests` takes | Undone by | Fails requests from | Example |
|---|---|---|---|---|
| `@shared/ui` | a Playwright glob over the URL | `allowRequests(pattern)`, the same glob | the calling file's frame only, so a file running beside it fetches as usual | `tests/button-busy-failed.browser.test.tsx` (the orb's module) |
| `@musubi/social` | a path suffix (`url.pathname.endsWith`) | `restoreRequests()`, which lifts every route on the page | the whole page | `tests/App.load-failure.browser.test.tsx` (the sidebar's chunk) |

Both abort the request as a dropped network does, so a dynamic import of that
module rejects the way a missing chunk does. Either way, keep the file to the
one failure: routing outlives the test that set it, and while the route stands
every import of the module in the file fails. Chromium does not keep a failed
module; it fetches it again on the next import, so a later test that lifts the
route can load it (`button-busy-failed.browser.test.tsx`). Once a load
succeeds, the page keeps the module, so a test that loads it before the
failure leaves nothing to fail.

Set the route in a `beforeAll` and undo it in an `afterAll` when no test that
checks the failure lifts the route itself. A test that checks the failure and
then lifts the route, as `App.dialogs-load-failure.browser.test.tsx` does,
sets it in a `beforeEach` and undoes it in an `afterEach` instead. Under
`--repeats` a test's runs follow one another with `beforeAll` run once, so a
route the first run lifts is gone for the rest. In an `afterEach` that also
calls `cleanup()`, undo the route in a `finally`, so a throw from `cleanup()`
cannot leave it standing. A test moved between the two packages changes its
argument and its undo.

To check that nothing arrives after the failure, wait for an import to
settle, not for a length of time. Once the component's fetch shows in
`performance`, import the module from the test and expect it to reject. That
fetch starts after the component's ended, or joins one still in flight, so it
settles after the component's import has, as the first test in
`button-busy-failed.browser.test.tsx` does:

```ts
await expect(import("@shared/ui/ui/orb")).rejects.toThrow(
  "Failed to fetch dynamically imported module",
);
```

### Width

Unlike the media preferences above, width is **not** a property of the browser
context, so it needs no command. `page.viewport(width, height)` from
`vitest/browser` resizes the iframe the tests render into, and everything inside
it — `innerWidth`, `getBoundingClientRect`, `clientWidth`, media queries — is the
CSS pixels asked for. A `<dialog>` opened with `showModal()` follows, because its
containing block is that same viewport. The Playwright provider resizes the
page to match (`setViewportSize`), and a headless run leaves the iframe
unscaled at the page's origin, so a CDP input event's `x` and `y` are the
iframe's own CSS pixels — what `SeatingView.browser.test.tsx` and
`ImageCropModal.browser.test.tsx` pass straight from `getBoundingClientRect`.
Only Vitest's browser UI (`browser.ui`) CSS-scales the iframe to fit its panel,
and there those coordinates miss.

Three rules, all cheap to get wrong:

- **Every `it` sets its own viewport.** It persists for the rest of the file, so
  otherwise the order tests happen to run in decides what they measure.
- **Render after the resize, not before.** A component rendered at the previous
  width plays its entry transition against a box that is about to change.
- **Scroll only after a frame has drawn what you mounted, at its final size.**
  A `window.scrollTo` made before that can move the page with no `scroll`
  event, so code waiting for the first scroll never sees it and `scrollY`
  reads as if it had. `page.viewport()` resolves before the frame's `resize`
  is delivered, and one `requestAnimationFrame` is not enough: its callback
  can run in the same frame as the mount, before that frame lays anything out.
  Wait for the `resize`, mount, then await two frames, as `mountToScroll` in
  `InviteHeader.browser.test.tsx` does.

*Measured 2026-11-02 — `bunx --bun vitest run --project browser tests/designs/InviteHeader.browser.test.tsx` and `bun run --cwd cire/invites test:browser`, macOS on Apple silicon, Chromium 151 (revision 1234) and 156 (revision 1248). With the scroll straight after the mount, the gala scroll cue's first-scroll test failed in 1 of 3 full runs on 151 and 5 of 7 on 156. Probes in the failing test logged `scrollY` at 200 and no `scroll` event in 10 s, and in another run none in 3 s while `requestAnimationFrame` fired 136 times; a second `scrollTo` fired its event at once. Over 8 runs of the file each: waiting for the `resize` then one frame after the mount failed 8 of 8; two frames failed 0 of 8. With two frames, 10 full runs in a row passed, 344 of 344 each, on 156.*

And one that is not about the viewport at all but bites the same tests: **await
`document.fonts.ready` before measuring anything text-shaped.** The invite's
faces are self-hosted, and a line count taken against the fallback metrics is a
different number. A Mac hides a missing wait: the fallbacks are `local("Arial")`
and `local("Georgia")` sized to Lato's and Cormorant Garamond's metrics, so the
lines come out the same there. The CI runner draws a wider fallback, so a
height read before Lato arrives can be a line taller than the same box a few
frames later.

*Measured 2026-11-11 — CI run 42858252778 (`ubuntu-latest`), `cire/invites`
`reduced-motion.browser.test.tsx` with no wait: an FAQ answer read 185.95px on
mount and 161.95px once open. On macOS the same case reads 161.95px both times;
with `--font-body` set to `"Lato", Verdana, sans-serif` to stand in for a wider
fallback, it read 185.95 then 161.95 in 10 of 10 runs, and with
`await document.fonts.ready` first, 161.95 both times in 10 of 10.*

**This Chromium never shows a scrollbar.** Playwright launches headless
Chromium with `--hide-scrollbars`, so `innerWidth` equals
`document.documentElement.clientWidth` at every width, even on a page that
overflows or carries `overflow-y: scroll`. A test that compares widths with and
without a scrollbar passes whatever the code does. A test of code that
branches on a visible scrollbar stubs the one reading the code makes
(`vi.stubGlobal("innerWidth", clientWidth + 15)`) and measures everything else in
the engine, as `AnimatedModal.browser.test.tsx` does. A sideways shift on a
desktop with classic scrollbars stays a manual check.

*Measured 2026-10-21 — `AnimatedModal.browser.test.tsx` probes at 414×896 and 1280×800, Chromium 1194: `innerWidth` = `clientWidth` with a 4000px page; a `scrollbar-gutter: stable` root narrows a full-width block 1024 → 1009px*

**A gutter's width depends on the machine's scrollbars.** Hidden is not
overlay: `scrollbar-gutter: stable` reserves a classic scrollbar's width,
hidden or not, and nothing for an overlay scrollbar. Chromium on Linux, CI
included, uses classic scrollbars, and the root's gutter takes 15px there: the
1024 → 1009px above, measured with Chromium 1194, the Linux build cloud
sessions provide ([[#Running it locally]]). On macOS with "Show scroll bars"
left at "Automatically based on mouse or trackpad" and no mouse connected,
Chromium uses overlay scrollbars and the root's gutter takes 0px. In this tier a page rule does not change that: a
`::-webkit-scrollbar` width gives a `<div>`'s gutter 15px and leaves the root's
at 0. So a test never assumes a gutter narrows the page. It measures the root's
gutter in the engine first (set the same properties, read the width, put them
back), asserts against that, and also asserts the computed `scrollbar-gutter`,
the only evidence left where the gutter takes no width. `rootGutter` in
`AnimatedModal.browser.test.tsx` is the worked example.

**Nothing paints in the root's gutter.** A `position: fixed` box, a
`showModal()` dialog and its `::backdrop`, and the root's own background all
stop at it: Chromium draws the reserved gutter as an empty scrollbar track.
A plan that would colour the gutter, or stretch a veil or a panel across it,
is measured under the wrapper below, with an element screenshot of a box
sized `right: calc(100% - 100vw)`, before it is offered as an option.

*Measured 2026-12-04 — throwaway test in `cire/host` under the classic-scrollbar wrapper below, 600×400, `chromium_headless_shell-1248`: the fixed box and the dialog laid out to 600px and painted to 585px; with `html { background: lime }` the gutter stayed white; `::backdrop` 585px*

*Verified 2026-10-21 — CI run 39613801944 on `main` at `da153aff3` (ubuntu, `chromium_headless_shell-1234`): its Browser tests step passed while `AnimatedModal.browser.test.tsx` asserted that the open page was narrower than before*

*Measured 2026-10-22 — a throwaway test in `cire/invites`, `bunx --bun vitest run --project browser`, at 414×896, macOS 27.0.1 on Apple silicon with `AppleShowScrollBars` unset (the default), `chromium_headless_shell-1234` (HeadlessChrome 151.0.7922.34): the root given `overflow: hidden; scrollbar-gutter: stable` left `<body>` at 414px with no scrollbar rule and with each of `::-webkit-scrollbar`, `html::-webkit-scrollbar`, `body::-webkit-scrollbar` and `:root::-webkit-scrollbar` set to `{ width: 15px }`; a `<div>` 200px wide with the same two properties had a `clientWidth` of 200 with no rule and 185 under `::-webkit-scrollbar { width: 15px }`. Through the wrapper below, with no rule, `<body>` went to 399px and the `<div>` to 185*

**Classic scrollbars on a Mac.** To run the tier with the scrollbars CI has,
point `VITEST_BROWSER_EXECUTABLE_PATH` at an executable wrapper that hands
Chromium `-AppleShowScrollBars Always`. Playwright refuses that pair in
`launchOptions`, because it reads an argument without a leading dash as a page
to open. This works in fish and bash; the build number moves with Playwright
(`ls ~/Library/Caches/ms-playwright`), and an Intel Mac's folder is
`chrome-headless-shell-mac-x64`:

```sh
printf '%s\n' '#!/bin/sh' \
  'exec ~/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell "$@" -AppleShowScrollBars Always' \
  > "$TMPDIR/chromium-classic.sh"
chmod +x "$TMPDIR/chromium-classic.sh"
VITEST_BROWSER_EXECUTABLE_PATH="$TMPDIR/chromium-classic.sh" bun run --cwd cire/invites test:browser
```

### A slow runner's frames

CI's Linux runner draws frames far more slowly than a Mac, and two waits that
hold on a Mac fail there:

- **A transition can start a frame or more after the change that made it.**
  Until Chrome starts it, `animation.pending` is `true`, its `currentTime` is 0
  and the element shows its starting value. Reduced motion does not help: the
  0.01ms the house rule leaves still waits for its start, so the first
  `requestAnimationFrame` after a click can read a panel shut. A test of what
  the first frame shows records `getAnimations().some((a) => a.pending)` with
  each frame, holds its claim at the first frame not pending, and requires
  every frame before that one to show the starting value. A test that waits for
  an opening to end waits for `getAnimations()` to empty, never for a count of
  frames. One finite animation outlasts any test: the fill behind
  `CheckEmailView`'s "Resend in …s" runs as long as the wait, 30 or 120
  seconds. A settle step that waits for every animation that ends leaves it
  running by name, as `CheckEmailView.layout.browser.test.tsx`'s `settled` and
  `SecurityStepUp.browser.test.tsx`'s `settle` do. `sampleOpening` and `opened` in
  [`BudgetView.reveal.browser.test.tsx`](../../cire/host/tests/components/BudgetView.reveal.browser.test.tsx)
  are the worked example.
- **Kobalte's menu can leave `<body>` hidden into the next test.** As a
  `DropdownMenu` opens, and again as an open one unmounts, Kobalte sets
  `aria-hidden="true"` on `<body>` and clears it in a second
  `setTimeout`-then-`requestAnimationFrame` callback. When the two land on
  different frames, a test that follows one that left a menu open renders into
  a hidden `<body>`, and a `getByRole` straight after `render` finds nothing.
  The unmount runs it because `cleanup()` clears the menu's content first: the
  menu's hide effect, still live, runs again with nothing to keep visible and
  hides `<body>` itself, then its own cleanup queues the clear. Find the first
  element after `render` with `findByRole`, as `openMenu` in
  [`ProfileMenu.crossfade.browser.test.tsx`](../../cire/host/tests/components/ProfileMenu.crossfade.browser.test.tsx)
  does, or let both writes land before the next test starts, as
  `@shared/ui`'s tier setup does ([[#Putting the page back]]).

To slow a Mac's Chromium to the runner's pace, a throwaway browser command can
send `Emulation.setCPUThrottlingRate` through
`ctx.page.context().newCDPSession(ctx.page)`, or a setup file can call
`cdp().send(...)` from `vitest/browser`. At a rate of 10, both failures
came back in every run of their files.

*Measured 2026-11-12 — CI run 43164178747 (`ubuntu-latest`) failed `BudgetView.reveal.browser.test.tsx:479` ("expected 0 to be greater than 40") on attempt 1 and `ProfileMenu.crossfade.browser.test.tsx:50` on attempt 2; `main`'s runs 43163940734 and 43163863603 failed the same `BudgetView` line. On macOS on Apple silicon, `chromium_headless_shell-1248`, `bun run --cwd cire/host test:browser <file>` passed each file 15 of 15 times plain and 15 of 15 with ten `yes` processes on ten cores. With the CPU throttled tenfold, each file failed in 5 of 5 runs, the first frame after the click reading 0px with both of the panel's transitions pending; with the waits above, 5 of 5 runs of both files passed.*

The throttle does not bring the menu race back in every file. At a rate of 10,
the crossfade file without its wait failed every run, but the
`ProfileMenu.browser.test.tsx` files in `cire/host` and `cire/vendor`, with the
same read straight after `render`, passed every run. To make the race fail on
any machine at any speed, hide `<body>` before each test and clear it two frames
later, as Kobalte's second callback does, in a throwaway setup file:

```ts
beforeEach(() => {
  document.body.setAttribute("aria-hidden", "true");
  requestAnimationFrame(() =>
    requestAnimationFrame(() => document.body.removeAttribute("aria-hidden")),
  );
});
```

A `getByRole` straight after `render` then fails every run, and a `findByRole`
passes.

*Measured 2026-11-12 — a throwaway config adding a setup file to the browser project of `cire/host` and `cire/vendor`, `bunx --bun vitest run --config <scratch config> <file>`, macOS on Apple silicon, `chromium_headless_shell-1248`. A CPU probe took 5.1 ms plain and 49.3 ms at a rate of 10 set through `cdp()`. At that rate the crossfade file without its wait failed 5 of 5 runs, and each package's `ProfileMenu.browser.test.tsx` without its wait passed 5 of 5. With the setup above, those two failed at every trigger read in 5 of 5 runs at a rate of 10 and 3 of 3 unthrottled; with `findByRole` they passed every run.*

Nor does the throttle bring back every late transition start, so a passing
throttled run does not clear a one-frame read. To fail one on any machine,
hold the starting value inline from the change until two frames after the
event the test then waits one frame on, in a throwaway setup file. The
reduced-motion case of
[`ReorderControls.settle.browser.test.tsx`](../../cire/host/tests/components/ReorderControls.settle.browser.test.tsx)
is the worked example: it waits with `vi.waitFor` until the row has no
`box-shadow` transition and its shadow computes to `none`.

*Measured 2026-11-13 — the same scratch-config method, macOS on Apple silicon, `chromium_headless_shell-1248`, CPU probe 10.1× to 11.3× at a rate of 10. The reduced-motion case reading the shadow one frame after the release failed 1 of 6 runs at that rate. With a setup file holding the lifted shadow inline from the drop until two frames after the real mouse release, it failed 5 of 5 with the runner's error (`expected 'rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgb…' to be 'none'`); with the wait, 5 of 5 passed under that setup and 5 of 5 under the throttle alone.*

### A test run twice in one page

`--repeats=2` runs each test twice more, straight after itself, in the same
page: `beforeEach` and `afterEach` run around every run, `beforeAll` and
`afterAll` once. Pass it to the package script with no `--` in front:

```bash
bun run --cwd shared/ui test:browser --repeats=2
```

With `-- --repeats=2`, `bun run` hands the `--` on to Vitest, which ignores
everything after it: each test runs once and the run passes. The verbose
reporter (`--reporter=verbose`) prints `(repeat x2)` beside a repeated test.

Each run starts on the page the last one left, so a test puts back what it
changed. Emulation and request routes follow [[#Media emulation]] and
[[#A failed fetch]]. Beyond those:

- **The DOM.** Call `cleanup()` in an `afterEach`. Without it each run's tables
  stay, the next renders below them, out of the window, and `elementFromPoint`
  finds nothing there. In `@shared/ui` the tier's setup calls it, and scrolls
  the window back to the top ([[#Putting the page back]]).
- **A count.** A count of `performance` entries either starts from the run's
  own first reading, as `button-busy-failed` does, or is an absolute number
  chosen by run, as `button-busy-load` does; never an absolute number that only
  the first run can meet. A resource entry is written when its fetch ends, so
  to show a fetch did not start before some moment, take `performance.now()`
  then and compare each entry's `startTime` with it, as `button-busy-load`
  does.
- **Idle-time work.** To wait until a component's `requestIdleCallback` has
  run, queue one of your own with a later `timeout` than the component's. Idle
  callbacks run in the order they were queued, and the later deadline keeps
  yours behind it when the page is never idle. Never queue one with no
  `timeout`: a full run of the tier can starve it past the test's own timeout.
- **A module cannot be put back.** Once a fetch of it succeeds, the page keeps
  it, and nothing a test can reach unloads it; a failed one is not kept
  ([[#A failed fetch]]). A test of what shows before a lazy module arrives
  checks that on its first run only, and expects the loaded result after it,
  as `button-busy-load.browser.test.tsx` and
  `button-busy-failed.browser.test.tsx` in `@shared/ui` do. It reads the run
  from Vitest, `const first = !task.result?.repeatCount` with `task` from the
  test's context, never from a counter in the file: a retry keeps its run's
  index, so a retry of a failed first run makes the first run's checks again
  rather than the later runs' looser ones. Choose the expected value by run,
  `toBe(first ? "SPAN" : "CANVAS")`: lint refuses an `expect` inside an `if`
  (`vitest/no-conditional-expect`). On a later run such a file's fetch counts
  hold because the page keeps the module, so they check the page, not the
  component. Solid's `lazy` keeps its module the same way, so a later run
  shows no `Suspense` fallback while the chunk loads. To hold a fallback on
  screen in every run, hold a read the view makes as it mounts, as
  `ModuleShell.view-arrive.browser.test.tsx` holds the Seating view's.
- **The pointer.** Playwright's mouse stays where the last hover or click left
  it, and whatever the next render draws there reads `:hover`. A file whose
  tests hover or click moves the pointer in its `afterEach`, which runs whether
  the test passed or failed, as `RsvpView.events.browser.test.tsx` does with
  `userEvent.unhover(document.body)`. A reset at the end of the test is skipped
  when an assertion above it fails, and the next run then fails with a
  different message. `unhover` moves the pointer to the middle of the `<body>`,
  whatever element it is given.
- **State a module keeps.** A store's timers and caches live as long as the
  page, and its reset function may not reach all of them. A test that starts a
  timer stops it before the test ends, or leaves it nothing to act on. In
  `undo-delete.browser.test.tsx`, Undo hands focus back to the row's ✕ before
  the toast hides, so the toast's clock stops; a toast hidden with focus inside
  restarts a clock `resetToasts()` cannot clear, which ends the next run's
  toast (englishstreetventures/osn#2246).

*Measured 2026-11-12 — macOS on Apple silicon, `chromium_headless_shell-1248`: on `main`, `bun run --cwd shared/ui test:browser <file> --repeats=2` failed four tests across `data`, `button-busy-load` and `button-busy-failed`, and the same command with `-- --repeats=2` passed every test, each run once. With the fixes, the whole `@shared/ui` tier passed with `--repeats=2` (516 passed, 16 skipped, 72s against 25s plain). With an idle callback of no `timeout` in `button-busy-failed`, 3 of 6 plain runs of the tier timed that test out at 15s, and a probe logged the callback firing 15.0s after the failed fetch it waited behind; with a 2.5s `timeout`, 8 runs in a row passed. A probe run with `--retry=1 --repeats=1` that failed every other attempt read `repeatCount` 0, 0, 1, 1 and `retryCount` 0, 1, 1, 2 across its four attempts.*

*Measured 2026-11-12 — `bun run --cwd cire/host test:browser <file> --repeats=2`, macOS on Apple silicon, `chromium_headless_shell-1248`: before the fixes above, `ModuleShell.view-arrive`, `RsvpView.events` and `undo-delete` failed their second run as CI run 43186018641 did, and `ChecklistView.assign` passed, its fault being Linux-only; with `-- --repeats=2` instead, the same files ran each test once and passed.*

### Chrome's accessibility tree

Testing Library and the `page` locators compute accessible names in JavaScript,
from the DOM. They cannot say what Chrome itself hands a screen reader, and
three things change it. Chrome carries a `text-transform` into the text it
exposes, so text inside an `uppercase` badge reaches a screen reader in
capitals. It exposes a `title` on a plain `<span>` as that span's description,
on top of any text inside it. And it exposes the node an `aria-describedby`
names as a description too, even when that node is `aria-hidden`. Capitals
matter for a hidden sentence, not a one-word label; the badge section of
[[frontend-patterns]] says why.

*Measured 2026-10-19 — `bun run --cwd cire/host test:browser tests/components/RsvpView.badges.browser.test.tsx`, once with a badge's `normal-case` removed and once with a `title` added back*

*Measured 2026-10-20 — the same command, once with `Tooltip`'s trigger keeping Kobalte's `aria-describedby` and once with `aria-hidden` taken off its panel*

To read Chrome's own tree, `cdp()` from `vitest/browser` opens a DevTools
Protocol session. The test renders inside an iframe and the top-level frame
holds only the runner, so find the frame whose URL is the test's own
`location.href` in `Page.getFrameTree`, then pass its id to
`Accessibility.getFullAXTree`.
[`RsvpView.badges.browser.test.tsx`](../../cire/host/tests/components/RsvpView.badges.browser.test.tsx)
is the worked example. It counts descriptions on every node, ignored ones
included, so an element Chrome leaves out of the tree cannot hide one.

## Running it locally

Nothing extra on a normal machine. `playwright` is a devDependency of each
package with a browser tier, and `bunx --bun --no-install playwright install chromium`, run
inside one of them (`cire/host`, say), fetches the build that version wants,
once. At the repo root there is no local `playwright`. There `--no-install`
either stops, when `bunx` has no cached copy, or runs a stale cached one ("Using
a stale installation of playwright because --no-install was passed"), which
installs the build *that* copy wants. Without the flag `bunx` would fetch npm's
latest release, skipping the release-age soak. Run the install inside a package
that pins Playwright. On a Mac, the same variable as below runs the tier with classic
scrollbars ([[#Width]]).

Playwright records each copy of itself that runs an install, and every install
deletes the builds in the browser cache (`~/Library/Caches/ms-playwright` on a
Mac) that no recorded copy still on disk needs. A worktree whose Playwright
never ran the install itself is not recorded, so its build goes. While
worktrees sit on two Playwright versions, install with
`PLAYWRIGHT_SKIP_BROWSER_GC=1` so the other version's build stays.

Dev containers and this repo's cloud sessions ship a **prebuilt Chromium** whose
build number won't match the pinned Playwright, which otherwise makes the tier
unrunnable there short of a ~300MB download. Point it at the existing binary:

```bash
VITEST_BROWSER_EXECUTABLE_PATH=/opt/pw-browsers/chromium-1194/chrome-linux/chrome bun run test:browser
```

The path is the **binary**, not the `/opt/pw-browsers/chromium` symlink beside
it: Playwright appends its own suffix to whatever it is given, so the symlink
fails with `executable doesn't exist at /opt/pw-browsers/chromium/chrome-linux/chrome`
— a message that reads like a missing browser rather than a wrong path, and has
twice been taken for the tier being unrunnable here. It is runnable.

The build number moves. `ls /opt/pw-browsers` and use what is there; do not run
`playwright install`, which is what the prebuilt browser exists to avoid.

_Verified 2026-09-18 — `VITEST_BROWSER_EXECUTABLE_PATH=/opt/pw-browsers/chromium-1194/chrome-linux/chrome bun run --cwd cire/host test:browser`, against a pinned Playwright that wants 1234._

The variable is declared in `turbo.json` under `passThroughEnv`, not `env` — it
says _where_ Chromium is, never _what_ the tests assert, so it must not enter
the cache key.

**Two worktrees at once.** Every run serves the tests on port 63315. A second
run while another worktree's holds it binds the other address family (one on
`127.0.0.1`, the other on `::1`), and Chromium, which tries `::1` for
`localhost` first, may load the other worktree's server: the run ends with
"Failed to connect to the browser session … within the timeout" and no test
ran. Give your run its own port with a scratch config kept out of the diff
that sets the browser project's `test.api` (Vitest 5 reads the port there, not
from `test.browser.api` or `--browser.api.port`):

```ts
// vitest.scratch-port.config.ts, beside vitest.config.ts; never committed
import base from "./vitest.config";

const projects = (base.test?.projects ?? []).map((p) => {
  const project = p as { test?: { name?: string } };
  if (project.test?.name !== "browser") return p;
  return {
    ...project,
    test: { ...project.test, api: { port: 63461, strictPort: true, host: "127.0.0.1" } },
  };
});

export default { ...base, test: { ...base.test, projects } };
```

and run `bunx --bun vitest run --config vitest.scratch-port.config.ts --project browser`.

_Verified 2026-11-26 — `musubi/social`, while another worktree looped `shared/ui`'s browser tier._

A failing test leaves a screenshot of the page as it failed, at
`<package>/.vitest/attachments/failure-screenshots/<test file>/<full test name>.png`,
with every non-word character in the name turned into `-`.
Look there before re-running a failure that only Chromium shows. `.vitest/` is
gitignored.

## CI

The `browser` job in `.github/workflows/ci.yml`, beside the unit tests rather
than after them, runs the tier in three legs, each on its own runner:

| Leg | Packages |
|---|---|
| `cire-invites` | `@cire/invites` |
| `cire-host` | `@cire/host` |
| `rest` | `@musubi/social`, `@pulse/web`, `@shared/ui`, `@cire/vendor`, `@cire/ui` |

Within a leg the packages still run one at a time (`--concurrency=1`): each
starts its own Vite server and Chromium, and several at once on one runner
contend. A package that adds a `test:browser` script joins a leg in the same
pull request: `scripts/tests/deploy-workflows.test.ts` fails while any package
with the script is missing from the legs, and each leg checks before it runs
that turbo found as many packages as it names.

Each leg runs the tier once. When that run fails,
[`test-with-retry.sh`](../../scripts/test-with-retry.sh) runs the leg's turbo
command once more: turbo replays the packages that passed, and a failed
package runs again in a new page. A pass then shows as a warning naming the
first run's failed tests
([[testing-patterns#A test that fails only sometimes]]). CI never passes
`--repeats` or `--retry`, which run a test again inside the page it ran in
([[#A test run twice in one page]]).

Each leg installs Chromium's system packages and the browser as two steps,
each with a 10-minute limit. The system half is `playwright install-deps
chromium`, run by
[`install-chromium-system-libraries.sh`](../../scripts/install-chromium-system-libraries.sh).
On `ubuntu-latest` the image already holds Chromium's shared libraries, and
what `install-deps` still downloads is nine font packages from the runner's apt
mirror. The script keeps those packages in a cache that the legs restore and
that the E2E jobs and, on a push to `main`, the first leg save (below), so apt
downloads only what the cache lacks, and it runs the
install under [`retry.sh`](../../scripts/retry.sh): three attempts of 150 s,
so a stalled attempt is cut and run again, resuming the downloads it left.

*Measured 2026-11-06 — the `Browser tests (cire-invites)` log of merge-queue run 42197392019: every library "already the newest version", nine packages "Need to get 21.9 MB of archives", fetched at about 40 KB/s until the step's 10 minutes ran out*

`retry.sh` stops every process in an attempt's process group, but `apt-get`
runs dpkg in a session of its own
([`dpkgpm.cc`](https://github.com/Debian/apt/blob/main/apt-pkg/deb/dpkgpm.cc),
`SetupSlavePtyMagic` calls `setsid`). So an attempt cut while apt installs
leaves dpkg running and holding dpkg's lock, and dpkg never waits for that
lock: a second dpkg fails at once with `dpkg: error: dpkg database lock was
locked by /usr/bin/dpkg process with pid <n>`. Each attempt therefore starts
with [`configure-dpkg.sh`](../../scripts/configure-dpkg.sh), which runs `dpkg
--configure -a` and, while dpkg refuses on its lock, runs it again once a
second for up to 60 s. Nothing in the attempt reaches apt until it passes.
Playwright's `apt-get install` waits up to 60 s for the same lock
(`DPkg::Lock::Timeout "60"` in the script's apt configuration). Neither kills
a process or removes a lock file. A wait prints
`configure-dpkg: waiting up to 60 s for dpkg's lock`, then either
`configure-dpkg: dpkg's lock came free after <n> s` or, when it gives up,
`configure-dpkg: dpkg's lock was still held after 60 s`.

Both waits sit inside an attempt's 150 s. At its longest the step runs three
attempts cut at 150 s, each with `retry.sh`'s 10 s grace and its wait of up to
10 s for the attempt's processes, then the dry run described below (cut at
60 s, killed 10 s later): 580 s, inside
the 10-minute limit that the browser legs (`timeout-minutes: 10`) and
`e2e-setup` (`timeout 10m`) give the step.
[`deploy-workflows.test.ts`](../../scripts/tests/deploy-workflows.test.ts)
checks that sum and that each wait is shorter than an attempt.

*Measured 2026-11-24 — `gh run view 45335484667 --job 138246558609 --log`: attempt 1 spent 97 s and 38 s on the two index fetches from a slow mirror, took all nine packages from the cache, and was cut at 150 s with dpkg unpacking; attempts 2 and 3 failed on pid 3014's lock within 10 ms of the cut*

The install runs as root, and a restored cache comes from outside the runner,
so nothing in it reaches apt unchecked. In each attempt, after `apt-get
update`,
[`verify-cached-debs.sh`](../../scripts/verify-cached-debs.sh) moves a cached
package into apt's archive only when its name is one apt writes, it is a
regular file, and the SHA-256 of the copy it moves matches the record that
`apt-cache show <name>=<version>` holds for its architecture in the signed
index. The architecture may be a variant of the record's: on the Ubuntu 26.04
image apt names a file `_amd64v3.deb` when its record says `amd64`. It drops
any other file with a warning, and apt downloads that package instead.

Three jobs save the cache. Two of the three jobs that use
[`e2e-setup`](../../.github/actions/e2e-setup/action.yml) do, the Stripe
test-mode job (below) being the third: CI's E2E job, which runs on pull
requests only and so saves into its own pull request's scope, and the daily
E2E determinism job on `main`. On a push to `main`, where
no E2E job runs, the first browser leg saves it straight after its install. The
last two write `main`'s copy, which every branch and queue group can read. The key names the
runner image (`ImageOS`, `ImageVersion`) and the Playwright version. GitHub
runs `ubuntu-latest` on several image builds at once, each installing the same
nine packages, and evicts an entry within hours once no run reads it, since the
repository's cache sits at its size limit. So each restore, in the browser legs
and in those jobs, falls back to the newest set saved for any build of the same
OS image (`restore-keys` set to `<os>-chromium-apt-<ImageOS>-`), looking in the
run's own branch first and then in `main`'s. A set saved on another build or
Playwright version passes the same check, so it changes how much apt
downloads, never what it installs. After a fallback the saving job saves its
own build's exact key, never on a merge-queue group. The E2E Stripe test-mode
job sets the action's `cache` input to `"false"`, since it runs the installed
code holding a key: it neither restores nor saves this cache, and apt
downloads the nine packages on every run.
[`install-chromium-system-libraries.cli.test.ts`](../../scripts/tests/install-chromium-system-libraries.cli.test.ts)
holds the check, a tampered package among its cases, and the cases below, and
[`deploy-workflows.test.ts`](../../scripts/tests/deploy-workflows.test.ts)
holds the key, its fallback, which jobs save it and the Stripe job's opt-out.

*Measured 2026-11-19 — `gh run view 44516766344 --job 135534769001 --log` and `gh api repos/englishstreetventures/osn/actions/jobs/135533154511/logs`: AWS runners on image `20261111.82.6` found no entry for their key ("Cache not found"), fetched the 21.9 MB from `us-east-2.ec2.archive.ubuntu.com` at about 50 to 100 KB/s, and failed all three attempts; the retry on an Azure runner (image `20261111.196.1`) restored its entry and passed in 11 s. Eviction: `gh api repos/englishstreetventures/osn/actions/jobs/<id>/logs | grep chromium-apt` for E2E jobs on `main`: 134981987787 (2026-11-18 17:09) and 134998336608 (17:34) each logged "Cache saved with key: Linux-chromium-apt-ubuntu26-20261111.82.6-playwright-1.64.1", so the first entry was gone within 25 minutes; 135322974313 (2026-11-19 03:44) restored it; jobs from 11:36 found none. `gh api repos/englishstreetventures/osn/actions/cache/usage`: 10,744,090,862 bytes cached*

Once its attempts end, whatever their result, the script prints one line
saying how long it ran and where the packages in apt's archive came from:
`install-chromium-system-libraries: took 11 s; packages in apt's archive: 9 from the cache, 0 downloaded (0 bytes)`.
A count downloaded above zero means the cache lacked those packages and apt
fetched them from the mirror. On a failed step whose attempts were each cut at
150 s, packages downloaded mean the mirror was sending, slowly; none means
no package arrived whole.

When the mirror's names do not resolve, the install still runs from the
cache. `apt-get update` looks the mirror up about ten times in a row before it
gives up, and apt's own timeouts do not cover a lookup: each is an SRV query
and an address query, and glibc waits 10 s on each (5 s, twice). So on
2026-11-11 an update needed some 200 s, and every attempt was cut inside it.
The script turns apt's SRV query off (`Acquire::EnableSrvRecords "false"`; no
Ubuntu mirror publishes SRV records) and runs the attempt with
`RES_OPTIONS="timeout:2 attempts:1"`, so a lookup waits 2 s and both updates,
the script's and the one inside `install-deps`, give up in about 20 s (ten
lookups at 2 s). Each
warns, exits 0 and keeps the index already on disk, which apt checked when it
fetched it; `verify-cached-debs.sh` checks the cache against that index, and
apt installs from its archive without the network. The step passes with one
warning starting
`::warning::install-chromium-system-libraries: apt-get update could not fetch every index`,
the line to look for in a run during an outage.

A signature failure never ends in that warning. When an index fails its
signature check and apt holds an older copy, apt keeps that copy and carries
on, as after a fetch failure, then runs each command listed under
`APT::Update::Auth-Failure` and fails the update when one fails
([`acquire-item.cc`](https://github.com/Debian/apt/blob/main/apt-pkg/acquire-item.cc),
`CheckStopAuthentication`). The script lists `false` there, so both updates
fail, no cached package is checked against the old copy or installed, and the
step fails with the `apt reported a signature or hash failure` line in the
table below. A third-party repository whose new signing key the image does
not hold yet fails the step the same way, on any run.

Installing from the cache against the index on disk has these limits:

- It passes only when the cache holds every package the install needs at the
  version the index on disk names. A cache saved after a newer version reached
  the mirror, or no cache at all, fails the step after three attempts, with the
  `not skipped:` line the table below names.
- It bounds name lookups only. A mirror whose name resolves but which stalls
  is cut by apt's own retries and timeouts, and those are the image's: its
  `/etc/apt/apt.conf.d/zz-retries` (`Acquire::Retries "1"`, 15 s timeouts)
  sorts after every `NN-*` file, and apt keeps the last value it reads
  ([`configure-apt.sh`](https://github.com/actions/runner-images/blob/main/images/ubuntu/scripts/build/configure-apt.sh)).
- `RES_OPTIONS` reaches a lookup only while glibc's `dns` module makes it
  (`hosts: files dns` in `/etc/nsswitch.conf`). The image's build scripts
  leave that file alone, but no run has printed it. Behind another resolver
  module an update takes as long as before, and the next paragraph applies.
- A resolver slower than 2 s a query fails that lookup; apt retries once, then
  moves to the next mirror in the image's list. If it fails on every mirror,
  the update keeps the index on disk, as in an outage, and the step passes or
  fails as the first bullet says, though the mirror is up.

*Measured 2026-11-12 — `gh run view 43054765174 --log-failed`: one `Ign:` line every 20.0 s while the update waited, and each index tried twice on `azure.archive.ubuntu.com`, then once on each other mirror (the image's one retry); SRV: `dig SRV _http._tcp.<host>` and `_https._tcp.<host>` for `azure.archive.ubuntu.com`, `archive.ubuntu.com`, `security.ubuntu.com` and `packages.microsoft.com`, no answer for any*

When every attempt fails, the step passes without apt in one case only: the
last attempt did not give up waiting for dpkg's lock; no
`apt-get update` finished; apt's output names a network fault (a host it could
not resolve or connect to, a connection that timed out) and no signature or
hash failure; and `playwright install-deps --dry-run chromium`, which
simulates the install with `apt-get install -s`, says "All system dependencies
are installed.". The script then installs nothing, leaves the cache as it
found it, and prints one warning starting
`::warning::install-chromium-system-libraries: skipped apt:`. The browser tests
then run on the libraries the image already holds, and `retry.sh`'s
`::error::` for the failed attempts still shows on the step. `apt-get update`
exits 0 on a network failure when it finishes in time, keeping its old index,
so a run in which one finished never passes this way. Any other failure ends the
step with the last attempt's status, after a line starting
`install-chromium-system-libraries: not skipped:` that says why:

| The line ends | What it means |
|---|---|
| `dpkg's lock was still held when the last attempt stopped waiting for it` | Another dpkg, most likely one an earlier attempt left running, held dpkg's lock for the whole 60 s wait. Checked before every other row |
| `apt-get update could not fetch every index and kept the copies on disk, and apt could not download a package the cache lacked at the version they name` | The mirror was out of reach, and the cache did not hold every package at the version the index on disk names. A `dropped` warning above names each cached package that index does not |
| `apt-get update finished, so apt held an index` | An update finished, so the cache was checked or an install began; the failure came after |
| `apt reported a signature or hash failure` | An index or package failed its check, an index apt held an older copy of included. Never an outage, never skipped |
| `apt reported no network failure` | apt failed in some other way, or printed nothing before the attempt was cut |
| `playwright install-deps --dry-run chromium does not report every dependency installed` | Something is missing: the dry run's list is just above the line |

On the Ubuntu 26.04 image the dry run lists the nine font packages above, so
the step passes without apt only on an image that already holds them.

*Measured 2026-11-12 — the outage: `gh run view 43054765174 --log-failed`, every attempt cut at 150 s inside `apt-get update` after "Temporary failure resolving 'azure.archive.ubuntu.com'"; the fonts: `gh run view 43020427575 --job 130522151955 --log`, image `ubuntu26-20261101.186.1`, nine packages under "The following NEW packages will be installed"*

The browser download is cached on the lockfile. Both installs run from
`cire/host`, because at the repo root `bunx` fetches npm's latest Playwright
and the build it wants instead of ours ([[#Running it locally]]). Only
`chromium` is installed: the tier pins a single instance, so pulling Firefox
and WebKit too would triple the download for nothing.

On a push to `main` the first leg saves both caches, the browser and its
system packages, each straight after its install: no E2E job runs on that
push, and `main`'s copy is the one every pull request and queue group
restores. Only the first leg saves, so three legs do not race for one key, and
each save has a 5-minute limit and may fail without failing the leg, since it
only writes a cache.

The E2E and E2E determinism jobs install the same way from `tools/e2e`,
through the setup they share (`.github/actions/e2e-setup/action.yml`, where
`timeout 10m` bounds each install half, since a composite action's step takes
no `timeout-minutes`), under the same browser cache key (`<os>-playwright-<hash of bun.lock>`), so every `playwright` pin and `tools/e2e`'s `@playwright/test` stay on one
version. Two versions would want two builds, the cache would hold whichever
job saved it first, and the other job would download its build on every run.

Locally, `bun run test:browser` still runs every package, one after another.

## Current coverage

| Package          | File                                                    | Pins                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@cire/invites`  | `tests/lib/z-index.browser.test.tsx`                    | Every `Z_CLASS` entry emits real CSS; a modal-launched popover hit-tests **above** the modal (#203); no ancestor traps it in a stacking context; the modal blocks page content beneath it                                                                                                                                                                                                                                                                                                                                                                                                            |
| `@cire/invites`  | `tests/components/DietaryPresets.browser.test.tsx`      | On a phone the dietary picker's preset track overflows **inside** the sheet rather than widening it (a `<fieldset>` sizes to its content unless every box down to the scrollport may be narrower than what it holds); from `md:` (1024 and 1440px) the pills wrap into rows of several inside the same 480px sheet, every pill inside the track with nothing to scroll sideways, a stored unknown key's pill included; at 767px the sheet is still a bottom sheet with a sideways track and at 768px a centred panel with wrapped pills, so the picker's switch and the sheet's stay on one breakpoint. The picker stays inline at desktop width — a `showModal()` dialog paints above every stacking context, so a portalled popover opened from inside it would be unreachable at any z-index; and on a phone, ticking a pill after scrolling the track sideways leaves the sheet where it was, because each hidden `sr-only` checkbox resolves inside its own pill rather than against the `<dialog>` (measured without that, when the track scrolled at every width: `dialog.scrollLeft` 0 → 1213 at 1024px, 0 → 1182 at 414px). Plus a hit test on a phone that the close chip still paints over sixteen now-positioned pills |
| `@cire/invites`  | `tests/components/DietaryOther.browser.test.tsx`        | The "Anything else" field opens on a real `grid-template-rows` transition when "Other" is ticked, is simply open with no transition for a reply that already carries prose, and leaves the document at once when "Other" is unticked — so nothing focusable survives inside a collapsing box                                                                                                                                                                                                                                                                                                         |
| `@shared/ui`     | `tests/modal.browser.test.tsx`                          | Among the platform behaviours `<dialog>` is chosen for: that a `frame` panel computes `clip` on **both** axes and so is not a scroll container — a `scrollIntoView` on a descendant outside it leaves `dialog.scrollLeft` at 0, which `overflow: hidden` does not; and that a close finishes while an endless animation, such as a loading spinner, is still running inside the dialog; and that a modal kept mounted while closed lays out nothing — a `frame` panel and one carrying a caller's `flex` both compute `display: none` with no client rects, and the `frame` one opens as a flex column entering on its own `opacity` and `transform` transitions, is still drawn while `data-closing`, and lays out nothing again once its exit has finished. Its exit: every exit transition shorter than every entry one; the panel's transform heading for `translateY(--ui-distance-exit) scale(--ui-scale-exit)` as the tokens resolve, a shorter way down than the entry's rise; with `--ui-distance-enter`, `--ui-distance-exit` and `--ui-scale-exit` set to 40px, 3px and 0.7, the rise starting 40px down and the sink ending 3px down at 0.7; the `::backdrop` fading to 0 over the panel's exit time, and over 1ms under reduced motion. Its backdrop reads the contract's scrim role: with `--ui-scrim` set on `<html>` the `::backdrop` computes that colour, and with nothing mapped it computes `rgba(0, 0, 0, 0.5)` |
| `@cire/invites`  | `tests/components/RsvpPanel.browser.test.tsx`           | The RSVP form's sticky action bar, in its sheet, sits on the scrollport's bottom edge, stays put while content scrolls under it, runs full-bleed to the panel's content box, and both buttons are the topmost element at their own centre. The answer pair, as painted: only the pressed answer wears the accent edge and a 2px ring, whichever is pressed; while a reply saves (`aria-disabled`) the chosen answer stays at opacity 1; on a 320px phone the pair stacks inside its fieldset with each label on one line, and on a 360px phone it sits side by side, each answer 44px tall. Verified against the bug: with the pair's container query removed the 320px case fails, and with the chosen ring at 1px the pressed case fails |
| `@cire/invites`  | `tests/components/EventSheet.browser.test.tsx`          | The event sheet's two panels ([[cire-invite-designs#The event sheet]]): from the details to the form and back inside one `:modal` dialog, the hidden panel `display: none`, focus on each new panel's title (an `<h2>` in the bar), an answer and typed text still there on return; Escape from either panel hands focus back to the card button that opened it; the scroll goes back to the top of the new panel. The form slides in from the end and the details from the start, paused at t=0 to read the offset; mid-slide the arriving panel takes no pointer input and the scrollport has nothing to scroll sideways, and both limits lift once it settles; the panel the sheet opens on does not slide; the sheet keeps one height, read on every frame of a journey by the badge and by swipe opened on either panel, for a sparse event and a full one at 390×844, 1280×800 and 1280×720, within 1px of its height, with the details' facts 1.25rem under the bar and a screenshot of each panel under `__screenshots__/`; a full event's details and form scroll to their ends with the details' bottom padding under their last line and the last guest above the form's bar; the form's action bar sits on the scrollport's edge after a switch, and mid-drag, with the arriving panel ending on that edge and adding no scroll height, when a swipe draws the form in beside a short details panel or a scrolled long one; under emulated reduced motion the switch is instant; a spinner still turning inside the arriving panel does not hold its input off; a switch back mid-slide keeps the new slide's limits; a double tap on Give RSVP leaves the sheet on the form for a party and for a household of one, the second tap landing on the same badge, now See details; the badge on both panels and Add to Calendar are 44px targets at phone width, the badge centred level with the close button, a pill filled like it whose hairline reaches full strength under a hovering pointer, and the details' facts below the bar, which stays inside the sheet's edges, at 320px. The bar: unmoved while a full event's details scroll 200px under it at 390×844 and 320×568, the facts beneath it in `elementsFromPoint` with the bar on top, with screenshots at rest, scrolled and on the form; on every scheme a computed `backdrop-filter` blur and a fill neither clear nor opaque, the title and the badge's words at 4.5:1 and the cross at 3:1 over `#000` and `#fff` composited through every fill from the bar down, and a scrolled screenshot per scheme; at 390×844 and 320×568, for a short name and a long one, beside Give RSVP, See details and View your RSVP: the title, the badge and the cross in a row inside the bar, the badge's words whole at 44px, the cross 44px, the whole name with no horizontal or vertical overflow and no ellipsis, no closing punctuation on a line apart from the character before it (each character's `Range` box; red with the title at `text-ui-lg` on every width), and the scrollport's computed `scroll-padding-top` at the bar's height, with a screenshot of each; the title's font size a step smaller at 379px than at 390px; at 320px the long name on more than one line, the bar taller than its 3.75rem floor and the facts 1.25rem under it; Shift+Tab from Save up a ten-guest form under that bar until a control above the view is reached, no control on the way parked under the bar (red with the scroll padding removed, and with it fixed at the floor); past the deadline, the facts 1.5rem under the closed notice; neither panel's text names a panel, and the title's spoken prefix is clipped to 1px. The badge's words: mid-drag at 20px and 60px holds, each label moved by the finger's share of its own width (±5%) and faded by it (±0.05), the details' out by the start and the form's in from the end, both partly shown through the badge's window and not overlapping, and neither answering `elementsFromPoint` 1px outside the window (red without the clip), with `data-dragging` set and no transition; at a 45% hold both opacities between 0.3 and 0.7; back to 1 and 0 when the drag is cancelled, swapped after a swipe and back after the swipe home, easing on `opacity` and `transform` after a press, and with no transition when the sheet opens on the form; the badge's width the same at rest on both panels and mid-drag; and screenshots of the badge on the details, mid-swipe and on the form at 390px. Focus after a switch: the arriving title marked `data-quiet-focus` and drawn with no outline after a swipe and after a click, not after Enter on the badge, which matches `:focus-visible` and paints the ring on a title inside the bar, while the same title with the mark computes `outline-style: none`; the mark goes on blur; a drag clears a text selection and the panels are `user-select: none` until it settles, with the rail and the title at a transparent `-webkit-tap-highlight-color`. The swipe's physics: a released panel springs to rest over several frames, each nearer rest and none past it; a flick's settle is a transition on a `linear()` easing that starts where the finger let go and, read on its own clock over its first 4ms, moves within 10% of the release speed the sheet measured (red with the curve started from rest); through the same settle the badge's words run on the panels' computed duration and curve, for opacity and transform, and at 10, 40, 80 and 160ms on the held clock the form's words are as opaque as the panels' share of the width, within 0.05 (red with the badge's `[data-settling]` rule removed, and with the badge left out of the elements the settle is written on); with `CSS.supports` answering no, as an engine without `linear()` does, the settle runs a `cubic-bezier()` that starts where the finger let go, moves within 10% of the release speed over its first 4ms and lands on the form (red with the two easings swapped); a pull toward the side with no panel moves the details by less than the finger, mounts no form, clips the rail and leaves the badge at 0, stops at 0 when the finger comes back past its start, and springs back over frames; on the md sheet a drag 120px past the form's rest leaves the form past it by less than 120px with the badge inside 0–1, then springs in through intermediate offsets (`band-past-the-form.png`); a flick at over 3px/ms reaches 80% of the way at least a frame sooner than a release from rest; a tap with 2px of jitter on a button of a settling panel presses nothing and every click that reaches the window is `defaultPrevented`, and the settle goes on; a caught panel dragged past the commit share lands on the form and a tap 350ms later reaches a form control; a vertical scroll started on a committed swipe's settle still lands it on the form; a catch dragged back into a rubber band and released leaves nothing armed, so a tap within 300ms reaches its button; a flick at over 7px/ms never paints the form past its rest; Escape while a committed swipe settles closes the sheet with focus back on the card's "Event details"; a tap during a pull's spring back is not caught and its click arrives; a tap on the badge then switches nothing; on the md sheet a tap during a spring in from past the form's rest is not caught, its click not stopped |
| `@cire/invites`  | `tests/components/AnimatedModal.browser.test.tsx`       | The guest sheet in an engine: opened with `showModal()` (`:modal`, the top layer); first focus on the scrollport, not the close button nor a toolbar's action, with and without a toolbar; Escape closes it and says so; focus goes back to whatever opened it; the panel capped at 480 real pixels on both sides of the root font-size step; the panel enters on its own `opacity` and `transform` transitions, which it lost while the closed dialog was laid out. The page lock on the root element: wheels over the close button and over the dialog leave `scrollY` at 0 with the root at `overscroll-behavior: none`, closing restores the root's inline `overflow` and `overscroll-behavior` and the page scrolls again, and a page scrolled to 300px is still at 300px after the sheet closes. The scrollbar gutter: a page that shows no scrollbar (this engine shows none on the root) keeps its width and `scrollbar-gutter: auto` while the sheet is open; with `innerWidth` stubbed 15px wider than the root, as a classic scrollbar reports, the root computes `scrollbar-gutter: stable` while open and narrows by the gutter the engine measures for it (a classic scrollbar's width on Linux, none where scrollbars overlay the page), and closing gives back its full width and `auto` |
| `@cire/invites`  | `tests/styles/modal-scrim.browser.test.tsx`             | `Modal`'s `::backdrop` under the guest site's stylesheet, which maps `--ui-scrim` onto the deep ground at 72%: under the built-in palette, the jewel palette written on `<html>` by `applyPaletteToRoot`, and the jewel palette with a section's `--color-bg` on the panel, it computes the colour a probe painted the same `color-mix` computes, and not black at 50%; the jewel backdrop differs from the built-in one, and a section's ground on the panel leaves it as the jewel one. Leaves one screenshot per case in the gitignored `__screenshots__/` |
| `@cire/invites`  | `tests/styles/reduced-motion.browser.test.tsx`          | The clamp applies to transitions _and_ animations, `animate-spin` keeps its documented exemption, and a clamped transition still lands on its end state and fires `transitionend`; an FAQ answer (`@cire/ui` `Disclosure`) grows open over frames by default, and under reduced motion, which the `*` clamp cannot reach, has no transition and is at its full height on the first frame |
| `@cire/invites`  | `tests/styles/choreography-scale.browser.test.tsx`      | The choreography longer than `--dur-slow` at `--motion-scale` 1 and 2: the bloom fill's transition runs `SWEEP_DURATION_MS` times the scale, the tick's `tick-draw` animation `TICK_DURATION_MS` after `TICK_DELAY_MS`, each times the scale, and the hero scroll cue's entry and drift their 600ms after 1s and two 2s drifts after 1.6s, each times the scale; the fill and the tick on the root's `--ease-out`, the cue on `--ease-out` then `--ease-in-out`, read through the tokens rather than written out. Red against a literal time or a CSS keyword curve |
| `@cire/invites`  | `tests/components/EventCard.browser.test.tsx`           | The RSVP confirmation fill **travels** (mid-sweep scale strictly between 0 and 1, so the transition is wired to the property Tailwind actually writes), lands on the `bloom` token, and is still painted seconds past `TOTAL_DURATION_MS`; a reply already on file paints filled on the first frame; the two `scale-x-*` utilities never coexist                                                                                                                                                                                                                                                     |
| `@cire/invites`  | `tests/components/rsvp-confirmation.browser.test.tsx`   | The same fill, driven through the real `RsvpPanel` → `EventCard` seam on real timers: nothing shows while the sheet still covers the button, and a completing save's fill survives 5s+. That a partial save leaves it plain is `rsvp-confirmation.integration.test.tsx`'s, in jsdom                                                                                                                                                                                                                                                                                                                                                                               |
| `@cire/invites`  | `tests/designs/InvitePage.browser.test.tsx`             | The confirmation and the save toast inside the page they ship in, `describe.each`'d over **both** design packs — including the first-visit path, where the unlock reveal has moved the events section with a `transform`. The toast must have no fixed-position containing block between it and `<body>`, must stack above `Z_LAYER.MODAL` **and below `Z_LAYER.CONSENT`**, and must be anchored to the viewport. On that path, through the page's own form swap, the welcome carries `unlock-rise` and its heading `unlock-shimmer` before the events' step starts; verified against the bug: with the page's swap deferred to a microtask, both packs fail it (2026-11-11) |
| `@cire/invites`  | `tests/designs/UnlockReveal.browser.test.ts` | Each pack's unlock reveal with the real `global.css`, sampled on every frame: the welcome's rise, its heading's shimmer, the events section's rise and three staggered cards, every frame held to the reveal's durations, delays, curves and keyframes ([[cire-invite-designs#Corners, labels and motion]]) within one frame of time; the code form out of the layout on the first frame after the reveal starts, and never faded or moved while in it; the welcome rising only once the form is gone, the events at least the pack's beat after it and under twice the beat, every card with the section; the section at opacity 0 until its step; the end state, with no animation left. Under emulated reduced motion, the end state on every frame and no animation. Verified against the bug: a card stagger of 100ms for 120ms, an `ease-in-out` first shimmer gap, and a code form held in the layout 300ms before it closes each fail it (2026-11-11). Writes every frame and the largest distance from the model to the gitignored `e2e-artifacts/cire-invites/unlock-reveal/<pack>.json` |
| `@cire/invites`  | `tests/designs/InviteHeader.browser.test.tsx` | The hero's scroll cue in **both** packs at 390 and 1440px: its entry holds it at opacity 0 through the 1s delay, and once played it is painted, on screen, inside the hero, and centred (classic) or on the 1.5rem gutter (gala); its drift really moves `transform` 6px, twice, and the fade and drift together last under WCAG 2.2.2's five seconds, leaving the cue still and in view with no animation left in effect; the first scroll fades it out (held mid-fade it is part-way, so it is a fade and not a blink) and pauses the drift, and scrolling back to the top leaves it hidden; it sits below the title block even when a long title grows the hero past the viewport; and under emulated reduced motion it is painted, still and untransformed, and still hides on scroll. With a two-name title at 320x568, 375x667, 390x844, 844x390 and 1440x900, the consent prompt is a `:modal` dialog with no banner, no layout shift is recorded as it arrives, the cue rests on the hero's foot clear of the title, and after "Reject all" the hero's own content is what hit-tests at the on-screen part of the title and the cue. On a hero with no couple title at 320x568 and 1440x900, both strings share one grid cell as tall as the taller, the shorter centred (classic) or on the cell's foot (gala); turning to the welcome-back title records no `layout-shift` entry and moves neither the title block nor the subtitle, and only the painted title is accessible before and after (`isInaccessible`, the other `visibility: hidden`). A control case shows the observer does report a shift in this frame when a painted box moves |
| `@cire/invites`  | `tests/components/consent/ConsentBanner.browser.test.tsx` | The first-layer consent prompt against a real `<dialog>`: a `:modal` dialog at 390 and 1440px with no banner; it opens with focus on its heading, the page behind cannot take focus, and Tab walks the privacy and terms links and then "Accept all", "Reject all" and "Choose", in that order; both links are on screen and the top element at their centre; two real Escapes fire no `cancel` at all (`closedby="none"`) and leave the same dialog open; a click dispatched outside the panel leaves it open; a `close()` forced on it brings a new dialog up at once with focus on its heading; an answer closes it for good; all three answers are painted alike — same type, box and colours, same height — in that reading order, at 320, 390 and 1440px; "Choose" leaves exactly one `:modal` dialog, the preferences one, of the same width and holding focus, and its Escape brings the prompt back on its heading; an answer, direct or through "Save choices", gives focus back to the field that held it before the prompt arrived; the prompt opens above a sheet already open and leaves the sheet modal and usable once answered; and `prompt="banner"` at the end of a legal page leaves the footer's "Privacy choices" uncovered at 320 and 390px and keeps every link Tab reaches clear of it (that it draws the banner and no dialog is `ConsentBanner.test.tsx`'s) |
| `@cire/host`     | `tests/components/ImportPanel.browser.test.tsx`         | The mandatory-column chip's ink clears WCAG against the composited stack it actually sits on; the first-run `attention-glow` exists, animates `opacity` only, and honours the reduced-motion clamp                                                                                                                                                                                                                                                                                                                                                                                                   |
| `@cire/host`     | `tests/components/invite/gold-label-preview.browser.test.tsx` | The colour-scheme preview and the events-section sample paint their "Respond" chip in the invite's derived gold and `--color-on-gold` on chapel and garden, not the page colour or the portal's own `--color-on-gold`. Verified against the bug: with the chips' label set back to `--color-bg`, all four fail |
| `@musubi/social` | `tests/styles/token-contract.browser.test.tsx`          | A contract utility emits CSS **at all** (an unresolvable one emits nothing, silently); `bg-ui-accent` paints exactly what `--primary` holds; the destructive button's ink comes from `--destructive-foreground`, not a hard-coded `text-white`; the mapping follows `.dark` because it is aliases and not literals; `base:` still compiles to `:where(…)`, so a call-site `class` still wins; a text field takes the 8px field radius while the button stays a pill; in normal colours a `Button` reached from the keyboard keeps its ring and draws no outline under the app's base `:focus-visible` rule; and in a contrast theme (forced colours) the same `Button` draws a solid 2px outline under the app's own stylesheet, so no app rule beats the zero-specificity one that draws it. Verified against the bug: the normal-colours case fails with the app's focus rule moved out of `@layer base`, and the contrast case fails with `outline-none` in place of `Button`'s `outline-hidden` |
| `@musubi/social` | `tests/App.browser.test.tsx` | `Layout`, signed out, at 1440 and 390px: from the first frame, before the shell's lazy chunk can have landed, a frame of the rail (240px wide) or the top bar holds its place, so the page column's edge and the wordmark are where they are once the shell arrives. An open sign-in dialog, with an identifier typed, stays one dialog and keeps the text from 1440 to 390 and back to 1440; it is 384px wide on desktop and as wide as the window at 390. Escape hands focus back to the rail's Sign in, and after a switch to 390 to the top bar's; the dialog is named "Sign in". At 320px the signed-out top bar holds the theme toggle, Sign in and Create account, each at least 40px tall, with nothing overflowing and the wordmark clear of them. Verified against the bug: the first four fail on the code before the frames and the single dialog mount. Writes `sign-in-1440.png`, `sign-in-390.png` and `topbar-320.png` under the gitignored `e2e-artifacts/musubi-shell/` |
| `@musubi/social` | `tests/App.signed-in.browser.test.tsx` | `Layout` signed in with two profiles: the rail's account trigger is named by the name and handle alone, its avatar's initials hidden, and the top bar's by "Account menu, @alice"; the account menu lists both as `menuitemradio`, the active one `aria-checked`, at 1440 and at 390 in dark; choosing the active one switches nothing; choosing the other switches and closes the menu, every profile row is disabled while the switch runs, in the top bar's menu too after a cross to 390 mid-switch, where Enter on a row sends no second switch; a failure draws the shell's line above the page, "Couldn't switch to @handle." and the copy map's sentence, never the server's own text, and lets the rows go; the next switch clears the line as it starts, and a later choice lands and moves the check. Writes `account-menu-1440.png` and `account-menu-390-dark.png`, and the menu at both widths in light and dark into `__screenshots__/` |
| `@musubi/social` | `tests/App.load-failure.browser.test.tsx` | The rail's chunk request aborted at the network, as offline or after a deploy renames it: the rail's 240px frame stays with the alert "Musubi could not finish loading. Reload and try again.", the page beside it still renders at its usual left edge, and nothing goes unhandled. Writes `rail-failed-1440.png` there too |
| `@musubi/social` | `tests/App.dialogs-load-failure.browser.test.tsx` | The shell dialogs' chunk aborted: the rail draws on its own chunk, 240px wide, with its Sign in and Create account held `invisible` in their place, the page's signed-out note holding its Sign in back too, the page at its usual left edge with the note's message still read out, and "Musubi could not finish loading. Reload and try again." in an alert above the page. Then the network returns and the window crosses to 390: the phone shell, drawn after the failure, loads the chunk again, and its Sign in opens the dialog; the note shows one Sign in, outside its `<output>`, and the alert goes. Back at 1440 the rail's buttons show in a slot as tall as the one they held, and the note is as tall as before. Writes `dialogs-failed-1440.png`; a repeated run (`--repeats`), which finds the dialogs already loaded, writes `dialogs-loaded-1440.png` and checks the rail shows its Sign in at once |
| `@musubi/social` | `tests/App.phone-load-failure.browser.test.tsx` | The phone shell's chunk aborted, at 390 and 320px: the reload line sits inside the top bar, above its hairline, and the page starts at the bar's bottom edge. Writes `topbar-failed-390.png` and `topbar-failed-320.png` |
| `@musubi/social` | `tests/components/GlobalSearch.browser.test.tsx` | The rail's search results under a real pointer: clicking an organisation option opens its page, clicking a person option sends one connection request and leaves focus in the field, and a click outside still closes the results. happy-dom's synthetic click skips the press and the focus change, which is why its click test passed while a real click did nothing. Verified against the bug: the first two fail without the panel's `mousedown` cancel. A refused Accept for a 30-character handle keeps its line inside the 215px panel at 1440px, every line box of its words included; it fails without `SearchFailure`'s `wrap-anywhere` |
| `@musubi/social` | `tests/components/FailedActionLines.browser.test.tsx` | Where a failed action's line sits, read with `getBoundingClientRect()` at 390 and 1440px: a refused Accept on Connections' Pending tab puts its line 16px over the list, and a refused organisation Delete keeps its sheet open with the line 12px under the sheet's words and 16px over its buttons (`musubi/social/DESIGN.md` §Empty states and failed loads, A failed action) |
| `@musubi/social` | `tests/components/ResponsiveDialogContent.browser.test.tsx` | The app's dialog: as wide as the window at 390px, and 384px at 1440. Escape hands focus back to the button that opened it, leaves it to Kobalte when that button has gone, and lets a caller that prevents the default put it elsewhere. Verified against the bug: the focus case fails without the opener return |
| `@musubi/social` | `tests/components/SignUpFlow.browser.test.tsx` | Musubi's sign-up walked through `AuthDialogs` with the real `Register` and `SignIn`, against a registration client the file answers for and a held `refreshHeldSession`: no field of the details on screen while a link is pending, and the welcome toast naming the handle the server answered after the handle was edited and sent again; what was typed kept across closing the dialog and across a remount with the tab's `sessionStorage` kept (a reload's model; `musubi-register-retry` reloads for real), an under-13 date never stored and no stored value holding the pairing number; a date in the future or more than 120 years ago refused with its own line and Send disabled; after a `429` on Send, Send disabled for 60 seconds as "Try again in Ns" counts down on a faked clock, with Send's width and Cancel's place held as the label loses a digit; a remount on the passkey step reopening on it and enrolling with a token the cookie renews, publishing only the renewal that follows; the session behind it ended (refused, a `409`, a second `401`, or another account's) ending on "This sign-up ran out of time" whose action is Sign in; a refused renewal once the passkey is in ending on "Passkey added" with "Sign in with your new passkey"; a `401` renewing the held token once, a renewal with no answer keeping the step and its marker, an ordinary renewal for the account published with no ceremony, a still-restricted one never published, and a lost answer to complete published on the next press; a session appearing clearing the stored draft and marker; the two dialogs' cross-links, the second opening only once the first has gone, no frame at 390px showing both sheets with motion on or reduced, focus landing in the new one; a 30-character handle and a 254-character email at 320px with nothing scrolling sideways; and each screen at 320 and 768px, light and dark. Verified against the bug: with the countdown's shown label split into three text nodes ("Try again in ", the number, "s") and the page's font set to Arial, Send at 9s is 113.609px wide against 113.641px at 10s on macOS, the widths CI's Linux Chromium measured with the shipped font stack. Clears `localStorage` and `sessionStorage` after every test ([[#Putting the page back]]). Shots in `e2e-artifacts/musubi-signup/` |
| `@musubi/social` | `tests/components/AuthDialogs.browser.test.tsx` | Musubi's sign-in and create-account dialogs (`AuthDialogs`) with the real `@osn/auth-ui` views, clients held, at 320, 390 and 1440px, light and dark: the title alone in the header and centred in the sheet; the footer reading Cancel, then Continue or "Send verification link", on one row inside the sheet's 16px padding, 40px tall below `md` and 32px from it, Cancel painted as a `secondary` Button against a probe; "Lost your passkey?" centred under the field; the create-account body's column the sheet's width less 32px, which `CheckEmailView.layout.browser.test.tsx` copies; the recovery chooser's footer at 320px, reading Cancel, then "Email me a link"; and each dialog opening with focus on itself, Tab then reaching the first field. Shots in `e2e-artifacts/musubi-dialogs/`. On a 390×480 phone, where the create-account sheet (454px) passes its 408px cap, in light and dark: no line and no fade under the title at rest; scrolled to the end, the title row at the top of the sheet and the fade whole, painted from Musubi's `--card` (`#ffffff`, `#242424`) to clear; Shift+Tab back to Email when it sits half under the title leaves the field, its computed focus reach and its "Email" label clear of the title and the fade. Verified against the bug: all three fail on the `Dialog` before the scroll edge |
| `@musubi/social` | `tests/components/SignInFlow.browser.test.tsx` | Musubi's sign-in and recovery sign-in walked through `AuthDialogs` with the real `SignIn` and `RecoveryLoginForm`, against login, recovery and registration clients the file answers for, `@simplewebauthn/browser`'s support and registration answered by it, and passkey autofill turned off (`PublicKeyCredential.isConditionalMediationAvailable`, put back after): a refused passkey's line going as the person types and carried neither into recovery nor back; a refused recovery code emptied with the identifier kept and focus in the code field, the line going as either field is typed in; a refused authenticator code's boxes emptied with focus in box 1, the line going on the next digit; focus at every view change on the new field, the chooser's action, and the factor left after Back, never `<body>`; with a recovery session held, Cancel, Escape and a press on the scrim each asking "Leave without a passkey?" and Escape there going back, focus moving outside asking nothing, the dialog staying open, then Leave closing it with no `/logout` sent and the end sent once with the held session's renewed token; "Start again" after a failed passkey, and the dialog closing under a held session, each sending the end with the held token, and none sent after a passkey is added or on Back from a view holding no session; "Passkey added" with focus on it and sign-in opening with the identifier filled in and Continue focused; with a stand-in verification challenge that hands over, expires and fails when told to: focus held on the challenge while Continue is disabled and handed to Continue as the token arrives, left where the person moved it, kept in an empty field, moved to the challenge as the token expires under Continue and back with the next, and left on the challenge after Try again; the address for an emailed link clearing its line as it is typed in; Escape or a press on the scrim during the emailed link's wait closing the dialog and leaving no wait in `sessionStorage`; the recovery code in the code face with `autocapitalize="none"` and `spellcheck="false"`; a browser that cannot use passkeys told so with no jargon on sign-in and the chooser, focus on each view's action; and each screen at 320 and 768px, light and dark, nothing scrolling sideways and each footer pair one row. Verified against the bug: every case fails on the views before #2050. The Start again and closing-dialog end cases fail with the form's call to end the session removed. Clears `sessionStorage` and `localStorage` after every test ([[#Putting the page back]]). Shots in `e2e-artifacts/musubi-signin/` |
| `@musubi/social` | `tests/components/AuthHeader.browser.test.tsx` | `@osn/auth-ui`'s `AuthHeader` in Musubi's sheet and in `/authorize`'s column, light and dark: at 320px a long title with no space in its product name, alone in the sheet's header, wraps inside its padding with its lines centred; on the page it wraps beside "Sign in instead", 40px tall and inside the padding; both hosts' titles in the same computed type and colour, 14px at 500; the page's Cancel a `ghost` Button against a probe. Shots in `e2e-artifacts/musubi-auth-header/` |
| `@musubi/social` | `tests/pages/SettingsPage.recovery-codes.browser.test.tsx` | The recovery codes on Settings' Security tab, with the real `SettingsPage`, `SecuritySection` and `@osn/auth-ui`'s `RecoveryCodesView`, the shell's `RecoveryCodesPrompt` and an in-app link in a root layout under the in-memory router `renderAt` builds, against clients the file answers for: new codes left unsaved asked about before a link, a Settings tab, and a router move asked while the question is open, which is refused; a link pressed while Generate's request is held waiting for the codes, then asking; Cancel and Escape keeping them and the address, Leave running only the first move and only once the sheet's exit has run, and, with a stylesheet giving the closed question a 60s `transition-duration`, moving between 2.0 and 2.3s after it closes (verified against the bug: without the `flush()` before the wait is read it moves at about 430ms), the question opening on Cancel, which reads its line, and the session ending under the question leaving nothing; nothing asked once ticked or Done, and asked again once unticked; focus on the panel's heading as the codes draw and after Done; Done narrower than its column; at 320, 390 and 768px each code one line box (`Range.getClientRects()`), inside the list and touching no other, one column below `md` and two from it; Copy's live region in the page and empty before the press, "Copied" in it after, "Copied" and a no-break space after a second press, the checkbox under it unmoved at 320px, and a refused `writeText` drawing the line with no "Copied", gone after Done; the running-low and used-up notices at 3, 1 and 0 left, none at 4, the no-codes notice for no set; Generate painted as a `default` Button probe for no set and `secondary` for a set held, every code used and a count unread, and narrower than its column; the prompt quiet on every Settings tab, the tabs unmoved by a switch, standing after a set left unsaved and gone after one saved; and a cold load sending no status read until the session lands, then, with the read held, a busy region holding the placeholder and no words. A new session object and profile per case, so the page cache and the prompt's "saved" start empty. Loads the lazy Security tab in a `beforeAll`; clears `localStorage` and `sessionStorage` after every test ([[#Putting the page back]]). Back and Forward are the browser router's (the in-memory router runs no leave handler for them): `musubi-passkey` presses Back, Cancels and Leaves, then Forward, on the real app. Copy leads with the copy glyph, held by `expectCopyGlyph` ([[component-library#`CopyGlyph` — the mark every copy action leads with]]). Shots at 320 and 768px, light and dark, in `e2e-artifacts/musubi-recovery-codes/`, its button row alone as `copy-row-<width>-<theme>.png` |
| `@musubi/social` | `tests/components/SecurityStepUp.browser.test.tsx` | Settings' Security tab, Add a passkey, then `@osn/auth-ui`'s step-up sheet. At 390px it is a bottom sheet: as wide as the window, its bottom at the window's, 16px top corners and square bottom ones; focus lands on "Use passkey"; the title sits alone and centred, one line under it names the cause, and the footer reads Cancel then "Use passkey" on one 40px row (still one row at 320px while "Waiting for your passkey…" runs, and 32px at 1440px); Escape closes it and hands focus back to "Add a passkey", which the host disabled while it was open. At 390px "Email me a link" opens the emailed link's wait, with "Resend in …s" disabled, the number and "Use another method". At 320px the authenticator step's row of code boxes is 288px (at least 260px), inside the sheet's 16px padding, every box and button at least 40px and none past the padding. At 1440px it is a centred 384px card with the row inside its padding; a press on the scrim outside the card closes it and hands focus back to "Add a passkey", and the same press while "Use passkey" waits on a call that has not answered, inside the client's 15 s deadline ([[step-up#Request deadline]]), leaves it open. A sheet mounted directly at 390px and cancelled after its rise slides out, a `transform` transition as it closes, and hands `onCancel` over only once it has left the page; verified against the bug, it failed with `--ui-dur-base` at 400ms while the fallback was fixed at 300ms. A sheet whose closed state carries a 400ms `transition-delay` hands `onCancel` over only once it has left; verified against the bug, it fails with `exitWaitMs` counting durations alone. At 390px, while "Use passkey" waits, a 150px drag down the title gives between 10 and 90px, comes back to rest, and the sheet stays open; verified against the bug, it follows the finger the whole way without `dismissible={!busy()}`. A sheet mounted directly and dragged half its height down hands `onCancel` over only once it has left on the release's spring, longer than the class's 200ms exit. With a stylesheet giving the closed sheet a 60s `transition-duration`, Cancel hands `onCancel` over between 2.0 and 2.3s after the sheet closes, measured from its `data-closed`; verified against the bug, it fails with the exit's run uncapped, with the fallback fixed at 300ms, with `exitWaitMs` reading no `transition-duration`, and with the read made before the close lands (no `flush()`). A sheet mounted directly, its title naming a passkey of 64 characters with no space, scrolls nothing sideways and keeps the title inside the header's padding at 320 and 1440px; verified against the bug, both fail without the title's `wrap-anywhere`. A passkey named with 64 characters and no space wraps at 320px and keeps Rename and Remove inside the card, with nothing scrolling sideways; verified against the bug, it fails without the row's `min-w-0` and `wrap-break-word`. A passkey row reads as a nested `Card` against a `Card radius="md" padding="sm"` probe (corner, edge, fill, padding) at 390 and 1440px in both themes, its actions 40px and under its words at 390 and 32px at 1440, and, with the list read held, its placeholder as tall as the row that lands. With the step-up answering, new recovery codes sit in a well read against a `Card variant="muted"` probe, with a 16px box in a row at least 44px tall at 390px; "Generate a new set?" is a bottom sheet at 390px and a centred 384px card at 1440px, its Cancel painted as a `secondary` Button probe. It loads the lazy Security tab in a `beforeAll`, so each test waits only for the swap, renders each theme afresh rather than flipping a drawn page, reads where a sheet sits at 390px and takes each shot only once every animation on the page that ends has finished, but the emailed link's wait fill, which ends only with the wait, since below `md` a sheet starts its own height below the edge. Writes `step-up-sheet-390-<theme>.png`, `step-up-sheet-email-390.png`, `step-up-drag-390-<theme>.png` (half way down a drag), `step-up-code-320-<theme>.png`, `step-up-code-1440-<theme>.png`, `step-up-long-title-<width>.png`, `passkey-long-name-320.png`, `security-rows-<width>-<theme>.png`, `recovery-codes-390-<theme>.png` and `recovery-rotate-<width>-<theme>.png` under the gitignored `e2e-artifacts/musubi-settings/` |
| `@musubi/social` | `tests/components/PasskeysPanel.browser.test.tsx` | `@osn/auth-ui`'s passkey panel on Settings' Security tab, at 320 and 768px, light and dark: two passkeys, the last one, a rename open, a removal's step-up sheet, none, and a rename saved with its toast. Holds the line "You can't remove your last passkey." under the list and outside its busy place, 12px under the one row, whose Remove is disabled and described by it; the rename field focused on the name, selected, as wide as the words' column, with Save and Cancel where Rename and Remove sat (12px under the meta lines below `md`, 12px after the field from it) and inside the card; each "Last used" in days with no time of day; a removal's title inside its sheet; the toast inside the window and focus on the row's Rename once a rename lands; nothing scrolling sideways. Dates are fixed but the "3 days ago", so the shots read the same on any day. Shots in `e2e-artifacts/musubi-passkeys/` |
| `@musubi/social` | `tests/components/SessionsPanel.browser.test.tsx` | `@osn/auth-ui`'s session list on Settings' Security tab, at 320 and 1440px, light and dark, with the clock pinned so the rows carry the longest dates: "Signed in 6 days ago at 12:59 PM" and "Last used 6 days ago at 12:59 PM", "yesterday at …", and "Signed in 2 weeks ago" with no time. Holds each date on one line, as tall as its line height, so a row keeps its placeholder's height; nothing scrolling sideways. Shots of the list's section in `e2e-artifacts/musubi-sessions/` |
| `@musubi/social` | `tests/components/StepUpCallers.browser.test.tsx` | `@osn/auth-ui`'s step-up sheet as each of Settings' callers opens it, at 320 and 768px: a passkey added, renamed and removed, the authenticator added and removed, recovery codes, the data download, and the security banner's Acknowledge. Each sheet is described by its caller's own line, its title and line sit inside it, nothing scrolls sideways, and no `window.confirm`, `alert` or `prompt` runs. A passkey's removal goes through to the end: the warning, Use passkey, the row gone. The deletion window's Keep, the account's deletion and an app's request open the real sheet from their own browser tests for the same checks (`tests/test-support/step-up-walk.ts`). Shots in `e2e-artifacts/musubi-step-up/` |
| `@musubi/social` | `tests/components/LoadingShapes.browser.test.tsx` | Every loading placeholder on Connections, Discover, Organisations, an organisation's roster and Settings' Connected apps, at 320 and 1440px, with its read held: the page has one busy region, holding as many shown blocks as the fixture lands rows — one on each data page, the count a first load draws with nothing known (`PlaceholderRows.browser.test.tsx` holds a count above one, with its gaps) — and it is exactly as tall before the rows land as after, with no `aria-busy` left. Settings' two lazy tabs are held by a wrapper that suspends on its own read: Connected apps' card keeps its height from the tab's fallback to the section's own placeholder, whose block takes the row's 8px corner, to its one app, and the Security tab's fallback holds the passkey panel's place: its head block is as tall as the panel's head (40px at 320, where "Add a passkey" is 40px tall, 32px at 1440), its row block as tall as the panel's own placeholder, and that placeholder as tall as the one passkey that lands, with no busy region left after. Verified against the bug with the data pages' fixtures at two to four rows, before the page cache: at the old heights nine of the twelve failed, by 4 to 56px; with "Add a passkey" at 32px on a phone the Security case fails at 320px, 32 against 40. Writes `<page>-<width>.png` under the gitignored `e2e-artifacts/musubi-loading/` |
| `@musubi/social` | `tests/components/ConnectedAppsRows.browser.test.tsx` | Settings' Connected apps rows inside Settings' card, at 390 and 1440px, for Cire with its removal link and Pulse without: each a 1px border with an 8px corner and 16px of padding on every side; Pulse's 74px tall at 390 and 70px at 1440, Cire's 126px and 114px, the heights `AppRowsLoading` holds row by row; the link 40px tall at 390 and 32px at 1440, on the row's content edge, 12px under the head, narrower than the row. The link's href, `target="_blank"`, `rel="noopener noreferrer"` and its description by the app's name; no link for an app that sent none, for `http:` to a public host, for a `javascript:` address or for an app with no name (the page's own refusals, which stay); a 64-character name's link on one line inside a 320px row, 126px tall. Verified against the bug: with the hand-drawn 16px-corner box both widths failed on the corner, 16px against 8px. Writes `rows-<width>.png` and `long-name-320.png` under the gitignored `e2e-artifacts/musubi-connected-apps/` |
| `@musubi/social` | `tests/styles/ghost-danger-hover.browser.test.tsx` | A hovered `ghostDanger` Button on the page and in a card, light and dark, over Musubi's own tokens: the background stays transparent and the red ink measures at least 4.5:1 against every colour painted behind it. Verified against the bug: with the old fill all four cases failed on the transparent-background check, and the light cases also on the 4.5:1 floor, since red on `--muted` measures 4.34:1 (dark measures 4.90:1, which passes). A hovered row's own tint (`hover:bg-muted/50`) is a third ground |
| `@musubi/social` | `tests/components/ProfileOnboarding.browser.test.tsx` | `@osn/auth-ui`'s "Create a new profile" dialog, opened from the "Add another profile" card over Settings for an account with one profile, in light and dark: at 390px a bottom sheet as wide as the window with its bottom at the window's and square bottom corners, at 1440px a centred 384px card, and in both its Cancel painted as a `secondary` Button probe. Verified against the bug: with Cancel `ghost` and the dialog without `presentation="sheet"`, all four fail. Writes `create-profile-<width>-<theme>.png` under the gitignored `e2e-artifacts/musubi-settings/` |
| `@musubi/social` | `tests/components/AuthorizeLoading.browser.test.tsx` | `/authorize` signed out, with the real sign-in panel's code held, at 320, 390 and 1440px: for sign-in and for `reason=create`, the frame around the panel is as tall with the placeholder as with the panel, and no `aria-busy` is left once it lands. Verified against the bug: on the placeholder before it drew the panel's last two lines and the heading's words, all four first cases fail, by 27 to 80px. Writes `authorize-<half>-<width>-loading.png` and `-panel.png` there too |
| `@musubi/social` | `tests/components/AuthorizeDeletion.browser.test.tsx` | `/authorize` for an account whose deletion is pending, through the real `Layout`, page, island and window (clients, session and step-up stand in): the placeholder takes the screen's shape, so neither the app's name nor the card's height moves when the chunk or the longest date lands, at 390 and 1280; at 320, 390 and 1280 one `h1`, the logo drawn, the four buttons in order at the card's inner width, 44px tall below `md` and 40px from it, the app line between the keep offer and Keep, nothing scrolling sideways; a long app name cut short in Back and wrapping in the line. Writes light and dark shots of every state at 390 and 1280 |
| `@musubi/social` | `tests/pages/AuthorizeScreens.browser.test.tsx` | `/authorize` screen by screen (sign-in, account, picker, consent, and sign-in on the way to another account), each with its notice raised the way the page raises it (a failed decision, one that asks for a fresh sign-in, or "Use another account", whose guidance is the slot's one notice): the notice slot directly above the actions, its words in the danger ink for a failure and in the info tone's secondary ink for guidance, against probes resolving each token in both themes, one Cancel (none on sign-in), and the app's name an `h1` larger than every other heading. Then, at 390 and 1440px, the spacing `musubi/social/DESIGN.md` fixes, read off the rendered page: on the account screen, the picker and consent the actions 24px under what they act on, 8px apart, as wide as the column inside its padding, 44px tall below 768px and 40px from it, and the filled slot 16px above them; `ProfileChoice`'s rows padded 10px by 12px, 8px apart and 58px tall; on sign-in the slot 16px above the panel. Shoots each screen at 390 and 1440px in light and dark into `__screenshots__/` |
| `@musubi/social` | `tests/components/ProfileChoice.browser.test.tsx` | `ProfileChoice` on `/authorize`'s account screen and picker: a `radio` per profile, the app's known profile checked on the account screen and none on the picker, checked by the choice, moved by a press in a row's padding and by the arrow keys without leaving the screen; the chosen row's edge in ink, the other's the hairline, on the 8px corner. A 64-character name with no space ends in an ellipsis inside the picker's row and consent's, beside a whole Change, with nothing scrolling sideways at 390px. Shoots both at 390 and 1440px in light and dark into `__screenshots__/` |
| `@musubi/social` | `tests/components/AccountMenu.browser.test.tsx` | The account menu's profile rows at 390px: the 20px circle's initial, for "MW", "WW", "山田" and a joined emoji, on one line inside the circle; a 64-character name with no space ends in an ellipsis inside the 240px panel, with nothing scrolling sideways. Verified against the bug: with two initials, "MW" and "WW" run 22.4 and 23.6px wide and "山田" and the emoji wrap onto two lines. Shoots into `__screenshots__/` |
| `@musubi/social` | `tests/components/Avatars.browser.test.tsx` | `OrgAvatar` and `ProfileAvatar` with a picture: one that does not load drops its `img` for the initials; a `data:` or `javascript:` address never reaches an `img`, and the initials show; one that loads is what a press at the centre lands on, with no initials in the avatar. No seed has a picture, so no flow reaches this. Shoots each case at 390px into `__screenshots__/` |
| `@musubi/social` | `tests/components/LegalDocument.browser.test.tsx` | The legal pages' draft line, in light and dark: the first child of the article computes the same colour, wash, edge, corner, padding and type as a `Notice` at `tone="warn"`, `size="sm"` rendered beside it, carries the notice's mark, reads "Warning: Draft — this notice is not final.", and sets "Draft" at 500. Transitions are off for the file, so a read after the theme changes gets the settled paint |
| `@musubi/social` | `tests/components/CheckEmailView.layout.browser.test.tsx` | `@osn/auth-ui`'s `CheckEmailView` where musubi renders it: in an open `ResponsiveDialogContent`, inside `Register`'s body for `host="dialog"` (`p-4`), under `src/App.css`. At a 320px viewport with a 65-character address, the view's column is 288px and neither it nor the sheet has anything to scroll sideways, the page is no wider than 320px, and the address ends inside its sentence; "Resend in 30s" is one span with one client rect, and its three pieces of text abut with no flex gap between them; both buttons are 40px tall at 320px and 32px at 1280px; with the number `123456`, the widest the format allows, nothing scrolls sideways and the digits' own text box ends inside the column, the number's paragraph is 24px on a 30px line at weight 500 in `tabular-nums`, its "Your number:" label is a 1×1 box, and the paragraph's aria snapshot is `- paragraph: "Your number: 123456"`. Verified against the bug: without `wrap-anywhere` the column's `scrollWidth` is 306 against 288, the sheet's 322 against 320, and the address ends at 318.7 against its sentence's 304 (the page stays at 320, because the sheet scrolls on its own); with the label's outer span made a fragment, the label reads "30" and an 8px gap opens between the pieces; without `max-md:h-10` on either button, that button is 32px at 320px; with `h-10` in its place, 40px at 1280px; without `tabular-nums` the number's `font-variant-numeric` is `normal`; with `text-ui-2xl` it is 32px; without `leading-ui-tight` its line is 18px; without `sr-only` the label is 139.25×28; with `aria-hidden` on the label the aria snapshot fails. The wait's fill: inside the label (the button keeps one child), with no text, the button's whole box at `z-index: -10` in a button that is `isolation: isolate` and `overflow: clip`, a 2px solid leading edge, on a 30-second `linear` `translate` run that starts under 2% in, with its edge 29/30 of the way across a second in, mid-button halfway and 1/30 of the way a second from the end, at 320 and 1280px; on a 2-second wait, read the moment the label reads "Resend link", within a tenth of the wait of its end either side (a loaded runner may start the transition a frame late, and the label's timer may tick late), and gone from the page; after a Resend whose send takes 500ms, no transition while "Sending…" shows, then the whole 2-second run from between 20% and 40% in, within a tenth of the wait of its end as the label unlocks; painted in `--ui-surface-sunk` with an `--ui-ink-tertiary` edge in light and dark at 320 and 1280px, with a shot as each second's label lands; `display: none` with no animation under reduced motion, the label on one line; `display: none` under forced colours, the label on show. The suite's settle step waits on every animation but the fill's, which runs for the whole wait. Verified against the bug: without `starting:translate-x-0` there is no transition, and four cases fail; with `-translate-x-full` and `starting:translate-x-0` swapped (a fill that grows) the place cases fail at the off-middle points; without the negative `transition-delay` the fill after a Resend starts at 0%; without `motion-reduce:hidden` or `forced-colors:hidden` the matching case fails; without `ease-linear` the timing function is not `linear`; without `-z-10`, `isolate`, `overflow-clip` or `border-r-2` the place cases fail; without `border-ui-ink-tertiary` the four paint cases fail. Writes `long-address-320.png`, `countdown-320.png`, `pairing-code-320.png`, `desktop-1280.png`, `wait-fill-<theme>-<width>-<n>s.png` and `-unlocked.png` (each second of a 4-second wait), `wait-fill-reduced-motion-320.png` and `wait-fill-forced-colours-320.png` to the gitignored `__screenshots__/` beside the file |
| `@musubi/social` | `tests/components/ConfirmLinkPage.layout.browser.test.tsx` | `@osn/auth-ui`'s `ConfirmLinkPage` on a bare route: inside `AuthorizePage`'s `<main>` (`mx-auto … max-w-md px-6 py-10`), no app shell, under `src/App.css`, with five six-digit numbers. At a 320px viewport with a 65-character address, the card is 272px, its `scrollWidth` equals its `clientWidth`, the page is 320px wide, the address ends inside its sentence, and every number lies inside the card; at 320 and 1280px the numbers stand one under another, each as wide as the group and at least 44px tall, their digits 24px in `tabular-nums`; "I didn't ask for this" sits under the last number inside the card, 44px tall at 320px and 32px at 1280px; Try again and Continue are 44px at 320px and Try again 40px at 1280px; the group, the "You picked" line, the error notice and Try again come in that order; with `typeNumber`, at 320px the field, Confirm and the decline fit the 272px card with nothing to scroll sideways, each at least 44px tall, the field at 16px with a six-digit entry inside it and its edge at least 3:1 against the card, its label a plain one (14px at 500 in the heading's ink) 6px above it, Try again 44px after a throw, and Confirm 40px at 1280px. Verified against the bug: without `wrap-anywhere` the card's `scrollWidth` is 330 against 270 and the page's 355 against 320; with the numbers in a wrapping row and no `w-full`, a number is 123.25px against the group's 222; with `h-10` on the numbers, 40 against 44; without `tabular-nums`, `normal`; at `text-ui-lg`, 20px; without `max-md:h-11` on the decline, 32 against 44, and with `h-11` in its place, 44 against 32 at 1280px; without it on Try again, 40 against 44, and with `h-11`, 44 against 40; with the notice above the "You picked" line, that line ends at 725 against the notice's top at 662; the typed field at `size="md"`, 36 against 44; Confirm without `max-md:h-11`, 40 against 44, and with `h-11` everywhere, 44 against 40 at 1280px; the field without `fill="ink"`, an edge of 1.30 against 3; the field's label in `Field`'s default treatment, 12px against 14px. Writes `five-numbers-320.png`, `error-320.png`, `confirmed-continue-320.png`, `ready-1280.png`, `error-1280.png`, `typed-320.png`, `typed-error-320.png` and `typed-1280.png` to the gitignored `__screenshots__/` beside the file |
| `@musubi/social` | `tests/pages/VerifyEmailLinkPage.layout.browser.test.tsx` | Musubi's own `/verify/:requestId` page, under the in-memory router `renderAt` builds, at its path, and `src/App.css`, with only the link client and the captured secret mocked. A failed read's card has the computed fill and radius of `ConfirmLinkPage`'s expired card, in light and dark (in dark `rgb(36, 36, 36)` and 16px, on a `rgb(28, 28, 28)` page), is left-aligned, and holds the danger notice; its Try again is 44px tall at 320px and 40px at 1280px, as wide as the card's content box, under the notice, with nothing to scroll sideways; a link whose id names no flow and one with no secret draw the same expired card, with `ConfirmLinkPage`'s text, and read nothing; while the read runs, a busy region holding one shown `aria-hidden` 16px-radius `Skeleton` holds the card's place, so the product name moves at most 1px when the ready card arrives at 320×640, 390×844 and 1280×800, and at 390 and 1280px the placeholder is within 2px of the card's height; Try again, twice over, keeps the failed card up, reads "Checking…" busy and not disabled, keeps focus, reads nothing more on a second press, and the page's `<output>` says "Checking this link…", then `describeAuthError`'s sentence for the failure. Verified against the bug: on the page as it stood before this test, all eight fail (the hand-drawn box's fill against the card's, 36 against 44, the old dead-link text, no placeholder, no live region); with the placeholder at 130 steps below `md`, the name moves 15.36px at 390px. Writes `failed-320-light.png`, `failed-320-dark.png`, `failed-320.png`, `failed-1280.png`, `dead-unknown-320.png`, `loading-` and `ready-` at 320, 390 and 1280, and `retrying-320.png` to the gitignored `__screenshots__/` beside the file |
| `@musubi/social` | `tests/components/PlaceholderRows.browser.test.tsx` | The page cache's placeholder count, on an organisation's roster at 320 and 1440px with each read held: the first roster draws one shown block (nothing known); after it lands three members, the next organisation's roster draws three, and its busy region is as tall before its three land as after; a new session draws one again. Connections, Discover, Organisations, Connected apps (its middle row carrying a removal link, so the three rows differ in height) and Settings' Security passkey list each land three rows, fail the read behind them when shown again, and on the next show draw three blocks exactly as tall as the three rows that land, gaps included; verified against the bug, the passkey case fails at both widths with the placeholder column's gap taken out. At 320px a Pending row with a 42-character name and its Accept busy ("Accepting…") stays 60px tall, the name cut to one line and ending before the buttons, and nothing runs past the row. Verified against the bug: with the count fixed at one, the roster cases fail at the second roster; with the name not truncated, the Pending row is 96px. Writes `roster-last-count-<width>.png`, `three-after-failure-<page>-<width>.png` and `pending-row-busy-320.png` under the gitignored `e2e-artifacts/musubi-loading/` |
| `@musubi/social` | `tests/components/SecurityCacheScope.browser.test.tsx` | Settings' Security tab through the page cache and the real `AuthProvider` (a fake runtime), the tab mounted throughout: shown again, a profile's passkey, authenticator and recovery count at once; a profile switch, a sign-out then another account, the session ending then another account, and a profile reset each draw none of the rows of the session before, each step's drawn names filed per step. A delete held through a sign-out and the next account's sign-in, answering then, never writes its outcome into the next account's list, which holds a passkey under the same id: the list is forgotten and read again. Verified against the bug: with the outcome written under the current session, the delete case fails. It is behaviour, not layout, and writes no screenshot |
| `@pulse/web`     | `tests/styles/token-contract.browser.test.tsx`          | The same chain on a different ramp, plus the mapping decision that only a colour can check: `--ui-accent` paints `--primary` and **not** the coral `--pulse-accent`, so nobody can "fix" the mapping to the brand colour and repaint every shared button; the three variant and treatment pairs pulse draws `Badge` in (`secondary` eyebrow, `outline`, `outline` eyebrow) compute weight 600, since pulse maps no `--ui-weight-title`; and in a contrast theme (forced colours) a `Button` reached from the keyboard draws a solid 2px outline under the app's own stylesheet, so no app rule beats the zero-specificity one that draws it. Verified against the bug: that case fails with `outline-none` in place of `Button`'s `outline-hidden`, and the badge case with `font-medium` in place of `Badge`'s `font-ui-title` or a fallback of 500. `DialogTitle` in the share sheet computes weight 600 under the app's own stylesheet, which maps no title weight |
| `@pulse/web`     | `tests/styles/share-sheet-motion.browser.test.tsx`      | The share sheet, `ShareEventButton` at 390px under pulse's own stylesheet, held through the Web Animations API the moment its first `transform` or `opacity` transition starts as it opens: as wide as the window, its own height below the bottom edge (within 1px), its `transform` a vertical move only, at opacity 1 over a scrim at 0; let go, it settles on the edge with the scrim at 1. Under reduced motion its first frame sits on the edge with no `transform`, at opacity 0 over a scrim at 0, and it settles at opacity 1 with the scrim at 1. Its own file because `token-contract.browser.test.tsx` turns every transition off. Verified against the bug: on the code before the slide the first case fails, since no transition starts as it opens; on the code before the reduced-motion fade the second fails the same way |
| `@pulse/web`     | `tests/styles/share-sheet-edge.browser.test.tsx`        | The share sheet at 390px under pulse's stylesheet: at 390×844 it fits, its title row is `sticky` with a clear 1px edge and no fade; on a window whose 85% cap is 48px short of the sheet, scrolled to the end, the row and its × stay at the top of the sheet and the fade is whole, painted from pulse's `--card`, `oklch(1 0 0)`, to clear, so losing pulse's `--ui-surface` mapping fails it. Verified against the bug: both fail on the `Dialog` before the scroll edge, the first on the pixel Kobalte's focus-trap `span` let a sheet that fits scroll |
| `@pulse/web`     | `tests/styles/share-sheet-copy-link.browser.test.tsx`   | The share sheet at 390×844 under pulse's stylesheet, light and the `.dark` ramp: Copy link leads with the copy glyph (`expectCopyGlyph`) and no other destination draws one; a destination's transition names `color`, `background-color` and `border-color` on `--ui-dur-fast`, never `outline-color`. Verified against the bug: with Copy link's glyph removed the two glyph cases fail, and on `transition-colors` the third. Shoots the sheet in both into `__screenshots__/` |
| `@pulse/web`     | `tests/styles/rsvp-modal-scroll.browser.test.tsx`       | The guest list, `RsvpModal`, with 60 guests at 390×600 under pulse's stylesheet: the panel fits and does not scroll, the list inside it does, and scrolled to the list's end the title row draws no fade. Leaves `390x600-end.png` in the gitignored `__screenshots__/` |
| `@pulse/web`     | `tests/explore/ExploreCard.phone.browser.test.tsx`      | On the explore page with five events (one live, one featured, three more, one of them with a venue that is one unbroken word and a status too long to sit beside its category), with the clock pinned, at 320 and 390px: every non-featured card's time, title, venue, host and footer lines are no wider than their boxes and draw no text past the card's edge, the card is no wider than it draws, and the page does not scroll sideways; the time keeps its AM or PM on one line; the clock and pin sit centred on their text's first line and the avatar starts level with the host's; each separator `·` shares a line with the word before it, and still does when its line is narrowed to 2px past that word; the footer's status sits flush right; the title is at most two lines, and at 320px the live card's title is clamped and the long status drops below its category; the media column is 112px beside the body and the live tag reads "Live" inside it. At 1440px the column is 180px and the tag reads "Happening now" (`pulse/DESIGN.md` §Event Cards). Verified against the bug: on the card with one 180px column at every width, the 320 and 390px cases fail; removing either no-break space before a `·`, `whitespace-nowrap` from the time, `wrap-anywhere`, `flex-wrap`, the `h-lh` icon boxes, `ml-auto`, the host row's `items-start`, `line-clamp-2`, the 112px column or the short "Live" label each turns a case red. Writes `{320,390,1440}-{light,dark}.png` under the gitignored `e2e-artifacts/pulse-web/explore-card/`, which a later `bun run test:e2e` deletes with the rest of `e2e-artifacts/` |
| `@pulse/web`     | `tests/explore/NavPill.browser.test.tsx`                | `NavPill`'s accent tone paints the coral `--pulse-accent` (so `bg-pulse-accent` resolves through `app.css`'s `@theme inline` entry and is not transparent), its label paints `--pulse-accent-fg`, the outline tone stays on `--card` and not the coral, and both tones draw the same height |
| `@cire/host`     | `tests/components/PreviewInviteButton.browser.test.tsx` | "Preview invite" is genuinely painted at phone width with its label clipped to the 1×1 `sr-only` box rather than `display: none`, and swaps to the written label — glyph gone — once the `frame` container passes 42rem                                                                                                                                                                                                                                                                                                                                                                              |
| `@cire/host`     | `tests/components/SeatingView.browser.test.tsx`         | A guest dragged with a real pointer (CDP mouse events) onto a table is seated there, the table lights while the pointer is over it, and the dragged row — not the card under it — is what `elementFromPoint` finds mid-drag; at phone width the "Not seated" list stacks above the tables with no sideways scroll; a guest's menu opens from the keyboard with focus on the first item (on the last for ArrowUp), seats the guest, and Escape returns focus to the row; a real mouse press and a CDP tap open it, and a touch that moves 40px does not; no print sheet exists until `beforeprint`, then under print media every child of `<body>` but the sheet is `display: none` and the sheet prints black ink, and `afterprint` removes it; a plan not in use offers Use this plan and Delete plan at phone width with no sideways scroll. Writes `cire/host/.vitest/attachments/seating/{chart-desktop-dark,chart-phone-light,menu-open,print,plan-not-in-use-phone-dark}.png` |
| `@cire/invites`  | `tests/components/MapPreview.browser.test.tsx`          | The venue address in the details sheet's venue row is unclipped in **both** axes at 320 / 768 / 1440 — for an ordinary address and for a full one down to its country, three lines in the 238px column at 320px under a cap of four — `white-space` is not `nowrap` in the computed cascade, and "Open in maps" (the maps menu's trigger) sits under the address, inside the row, at a 44px target. Two more pin that the address genuinely wraps at 320px, so the rest cannot pass by happening to fit, and that an address of unlimited length is capped at four lines |
| `@cire/invites`  | `tests/components/DetailsPanel.browser.test.tsx`        | The event details panel on **every** built-in palette applied to the document root: each key fact — the day, the time with its spelt-out zone, the guest's own time, Add to calendar, the address, Open in maps — at 4.5:1 and each dress-code swatch's ring at 3:1, read back from Chromium and composited on a canvas over the sheet; the map card painted in that scheme's `--color-bg`, and differently on two schemes. At 390px: the date and the venue on the first screen, and every control in the panel 44px tall with the calendar menu open. The calendar menu: opened by Enter on its first item, filled gold under keyboard focus; opened by a click on the menu itself, marked `data-quiet-focus`, an item then focused by script left unfilled (the fill is `focus-visible:`), the arrows reaching the items from there; the menu marked `data-quiet-focus` and focused after a key press draws no ring, and unmarked draws one; the arrows (wrapping), Home and End move focus with every key's default cancelled; Escape returns focus to the trigger with the sheet open, and so does choosing a calendar; Tab closes it and moves on to Open in maps; it opens upward with no room below, downward under its trigger's left edge when there is room both ways, and inside the 8px gutter from a trigger at the right edge. Every text action is underlined before any pointer moves. "Show it here" leaves focus inside the sheet, and "Stop showing moodboards" is 44px, ignores the second tap of a double tap (the clock frozen between the two presses) and, pressed later, keeps focus in the sheet. The maps menu: Google Maps (the organiser's pin in its place), Apple Maps and Waze, opened over the sheet with `:popover-open`, Waze answering `elementFromPoint` at its own centre, each item 44px, with a screenshot at 390px; ArrowUp on its trigger opens it on Waze, and the arrows walk its three items both ways round, wrapping, with Home and End, every key (the trigger's included) left `defaultPrevented`. The consent framework's default placeholder, rendered alone, gives both its buttons 44px |
| `@cire/invites`  | `tests/components/EventCard.actions.browser.test.tsx`   | Which of the card's two actions a guest reads first, at one line and wrapped; and at the 320px Reflow floor, inside the events section's real padding, that the answer button shows the whole of "Respond" and of the longer "RSVP given" with its tick rather than a half-word, while still clipping the confirmation fill to its rounded box; and that the "RSVPs closed" badge beside a long event name stays inside the card on one line                                                                                                                                                                                                                                                                   |
| `@cire/invites`  | `tests/components/EventCard.contrast.browser.test.tsx`  | Every label the event card writes on a fill, on **every** built-in palette applied to the document root: "Respond" in the on-gold ink on gold, at rest and on hover (where the gold must stay solid); "RSVP given" and its tick on bloom; the part-answered "RSVP given" on plain gold after the deadline; the "RSVPs closed" badge on the card; and `@cire/ui`'s primary and cta-hover labels on gold — each at 4.5:1, read back from Chromium and composited on a canvas over the card, since the bloom fill is the label's sibling and no ancestor says what is behind the word. Verified against the bug: the page colour on gold fails chapel and garden, and a `gold/85` hover fails all five |
| `@cire/invites`  | `tests/components/notice-contrast.browser.test.tsx`     | The guest site's notes and gold words, on **every** built-in palette: the closed note on the page, the surface and the raised surface; the welcome's preview note and the household's boxes (plus-one, email, musubi link and its initial) on each section tone in both layouts; the RSVP sheet's preview note and its chosen answers; the gift page's payment, signed-out and preview notes, "You reserved", the chosen amount and fund on each section tone; the closed gift page's "Back to the invitation", an `outline` pill, under the pointer on each section tone, with no fill and at least 44px tall; and a legal page's placeholder. Every word drawn in the readable gold is held to 4.5:1 against the composite of every ground under it, and no element between it and its site's own box may lay a fill; each box keeps its 1px border, the chosen fund row lays no fill, and "You reserved" holds a 120-character unbroken name inside its box. Verified against the bug: at the tinted head it fails in all five palettes, the RSVP pair and the dark palettes on the fill alone; with `outline`'s gold wash on hover the link pill fails in all five, at 3.29 to 4.33:1 |
| `@cire/invites`  | `tests/components/InviteClosing.browser.test.tsx`       | Both `background-image` declarations survive parsing, with `image-set()` naming the 800w `card` at DPR 1; and the closing band's width cap — 640px in `classic`, 960px in `gala`, centred in both at 2560px and at 1536px, unchanged from the uncapped component at 1535px, applied to the cropped and uncropped paths alike, easing on `max-width` and clamped to 0.01ms under emulated reduced motion                                                                                                                                                                                              |
| `@cire/invites`  | `tests/components/edge-colors.browser.test.tsx`         | The edge loop on the real classic hero: the hero colours at rest and once scrolled past the bottom strip zone (both sides of the boundary, `scrollY` checked), the page colour when there is no hero and the hero's colour once it arrives, a cleaned-up loop stops updating, the strips take no pointer, and the scroll cue paints above the bottom strip |
| `@cire/host`     | `tests/components/RsvpView.layout.browser.test.tsx`     | The organiser RSVP table computes `table-layout: fixed` (reached through `[&>table]`, because `Table`'s `class` lands on its frame); one table is drawn, the event on screen; a column's share of the table does not move while a search narrows the list; every heading, sort-head button, status, Host-entered and Household-entered badge, plus-one marker, row button and word fits inside its column at 1280 and 768px for an editor (five columns) and a viewer (four), against a 900-row event carrying a 35-letter unbroken surname and plus-ones whose marker names it; and at 414px the narrow layout (`compact`) draws stacked blocks with every word, badge and button inside its block and nothing scrolling sideways, a reply button on every block for an editor and none for a viewer. The 900 rows come from `tests/test-support/rsvp-guests.ts`, shared with the events suite. No test times its layout — see below |
| `@cire/host`     | `tests/components/RsvpView.events.browser.test.tsx`     | The RSVP page inside the real `ModuleShell` (`tests/test-support/organiser-page.tsx`): the event strip in the view bar ("Guests controls") beside the shell's sub-tabs and outside the module's tab panel, the sub-tabs still controlling it, the search naming the event's panel in `aria-controls`; no id repeats beside the shell's `subtab-*` / `subpanel-*` and every `aria-controls` / `aria-labelledby` resolves; Chrome's accessibility tree carries both tab lists and names each event tab in sentence case with its count and, on one holding a change, "changed since you last looked"; the arrows, Home and End move focus with wrap and choose nothing, Enter and Space choose, Tab reaches the download that ends the strip's row and then the bar's search box, and the chosen tab's readable gold at medium weight follows the choice; twelve events at 390px scroll the strip, not the page, bringing a deep-linked or focused tab into the strip with `scrollY` unchanged, and at 600px a mid-strip deep link lands just inside the strip's edge, leaving the strip still for a tab already in view; the list opening sorted by Status, replies first, and Status turned round putting the guests still to answer first, Guest sorts both ways and Household ascending, with `aria-sort` on the sorted head only, the arrows drawn and the head button in capitals; scrolled 6,000px at 1280 the bar holds at the top bar's foot and every head at the bar's, each painted over what passes beneath, the table clipped and never scrolled; at 390 stacked rows, no table, nothing wider than the window, the sort a select and the reply filter a strip of five radios in the bar; the phone's sort select offering its six orders, Replied first chosen, and ordering the rows by household both ways, and a reply recorded in a block under the guest — a preset picked inline, refused without the consent box and sent with it; a keyboard-focused event tab, and the reply filter's checked radio reached by Tab from the search, wearing the focus ring, whole inside their scrolling strips; the reply key opening from Enter on every mark a meta line can carry and giving focus back on Escape, and on a phone sitting in the search row at the search box's height; every pill in the bar at 28px, the download among them; the download ending the first row at 1280, its words and its 14px glyph showing; the reply key on the search box's ground in the hairline at rest, the surface at 60% with the body ink and a gold edge under the pointer, and on the raised surface in its hairline while open; on a phone the download a 28px circle in the search row, named and tipped by its hidden words, drawn as the reply key is; no "Replies at a glance", one hidden `<h2>` "RSVPs", and every visible "RSVPs" a control in the bar; rows on a 1280×800 first screen. Leaves light and dark screenshots at 390 and 1280, first screen and scrolled, in the gitignored `__screenshots__/` beside the file |
| `@cire/host`     | `tests/components/GuestsStack.browser.test.tsx` and its six `GuestsStack.*.browser.test.tsx` siblings | The host portal's stuck stack ([[cire-host-portal-layout]], `cire/host/DESIGN.md` §The stuck stack) on 300 households, five events and 900 guests (`tests/test-support/guests-300.ts`) in the real `ModuleShell`. Seven files, so that Vitest spreads them over its workers and no one file runs for minutes: the stack, the page's one tooltip, the bar's icon buttons, the moves within the stack, the households' heads, each view's narrow line and the invite builder's tiers in `GuestsStack.browser.test.tsx`; the household list in `.households` (the cases at each width, the "⋯" menu and Deactivate) and `.households-search` (search, print, scrolling up, the narrow line, the range line); the editor's cards in `.cards`; and the replies in `.replies` (drawn, focus, the editor), `.replies-order` (a first reply under each order, the reads a save makes, a guest brought back, a search, filter, sort or event chosen deep) and `.replies-scroll` (scrolling up, marks, print, names, narrowing, a reader's guest held, numbering, the No reply saves). They share `tests/test-support/guests-stack.ts` (the mocks' `authFetch` handed to `useGuestsStack`, the page put back after each test, the helpers) and, for the replies, `guests-stack-replies.ts`. On Households, Edit and RSVPs at 1280×800 and 390×844: each layer's top meets the foot of the one above to the pixel, each painted on top, the whole inside 220px and 200px, the household bar and card header at their declared heights, `--chrome-h` equal to the top bar; household 120's bar is the one held, no earlier drawn one showing; a reply button and a plus-one switch scrolled under the stack and focused come out below it. A search made at the page's foot puts the first row at the stack's foot with focus kept; made at the top it moves nothing; a search leaving a row or two leaves it out from under the stack; a household search does the same after its debounce. The No reply filter, the Guest sort and another event, each pressed at the page's foot, put the first row at the stack's foot with focus on the control pressed. A sub-tab change made deep puts the new panel at the bar's foot while its read is held back by hand and does not move when it lands; made at the top it moves nothing. The panel's hold lets go when the data lands, when the read fails, and when the host leaves before it lands. `--bar-h` follows the bar from one row to two; with the slide running it already holds the settled height mid-slide, written at most once per settled height; an unset one falls back to 0px; a move to a module with no bar removes it. An invite-message link followed from deep in the households lands its heading below the top bar. The editor's head strip follows its table's sideways scroll, every head over its column, another card's strip untouched; a cut-short event name opens whole from a button in the editor's one popover, closes on Escape with focus back on the head, opens at another card's head as the only popover, and goes when its head does. No household control is a Kobalte trigger of its own, at 1280 and 390, at the list's top and its end; an icon-only control at 390 shows its name in the page's one tooltip on keyboard focus, the mode switch keeping its hint as its only description; a labelled sub-tab at 1280 shows none; a household's Opened mark explains itself on hover. Chrome's accessibility tree names four column heads per drawn household table. At 390 nothing on RSVPs or Households is wider than its box, Households read at the top and at the end; at 1280 the rail's first entry sits below the top bar. The households' tables draw at 47rem + 1px, every icon and the Deactivate confirmation reachable at the bar's height, stack at 47rem − 1px with the "⋯" menu reachable, stay narrow at 47rem + 1px, and widen at 48rem + 1px; the RSVP table draws at 45rem + 1px with every reply button reachable and stacks below. The invite builder's two tiers: the sections only under Content, in the view bar on the views' row at 1280 and on a row of their own at 1024, both strips 28px, held under the top bar and painted; at 390 one 28px pill in the bar in place of both strips, its menu moving to a section, and the module's strip kept while the invite loads and when its read fails. The household list draws only the households near the screen (`src/lib/window-list.ts`), one case per way that can fail, at 1280 and 390 where the width matters: at most 30 of the 300 drawn and under 3,000 nodes with the page more than 20 screens tall, and halfway down the households drawn covering the window with at most four past each edge, each starting where the one before ends (red with every other household pushed 2px down, at both widths); the last household drawn and on screen at the end; the page as long, to within 1%, before its households are measured as after a walk to the end has measured every one (red with the fitted estimate removed, at both widths); a focused switch kept, focused, four screens away; focus on the last household drawn drawing the next, and Tab landing in it, and Shift+Tab from the first drawn into the one before; at 390 an open "⋯" menu's household, opened by a click that leaves focus where it was as Safari's does, kept drawn four screens away, Escape giving focus back to its "⋯", and not held drawn once the menu has closed and focus has moved to another household; at 390 Deactivate chosen from a menu opened the same way, the page moved four screens under its dialog, and Escape giving focus back to the household's "⋯"; a search drawing only matches, the first match first, each household starting where the one before ends, and a status saying how many match; a search landing while focus is in a household it keeps but moves up the list (Okonkwo 145, from index 145 to 12) leaving that household drawn by the same element, focus kept (red with drawn rows matched to households by the library's index); the household holding focus searched out of the list with the matches drawn from the first, and not held drawn once the search is cleared; print drawing all 300 with none over another, and a screen's worth again after; after a print that left the page halfway down, the households drawn covering the window edge to edge (red with the households first drawn for print left unmeasured); a household at the stack's foot moving by exactly the window's height on each of 20 frames as the page scrolls up a window from the end, and by three windows' when it holds focus and the page scrolls up three, with and without a first-name search; household 120, put a fraction of a pixel below the stack's foot and again a fraction above, kept first under the stack, to the pixel, on every frame from the width's change until the page is still, and every household drawn meeting the one before, as the panel crosses 47rem both ways (red below with the household before it compared to the foot exactly; red on one frame with the rows queued to measure measured after the scroll, when household 120 is not drawn at all, with the page's offset not reported to the list's library, and with the list's moved top not handed to it before the scroll); and a hidden line naming the households drawn and the total, read in place, that changes as the page scrolls. The editor's cards are drawn the same way, with the list edited in place, one case per way that can fail: at most 30 cards and under 4,000 elements with the page more than 20 screens tall, at 1280 and 390, before and after the first key raises the save bar; Tab from the last card drawn and Shift+Tab from the first landing in the next and the one before, at both widths (red with the focused card's neighbours not held); Add household from the top putting focus on the new card's name, on screen between the stack's foot and the save bar (from an empty list, which needs no layout, is a unit case in `GuestsEditor.dom.test.tsx`); an event-name popover opened by a click that leaves focus where it was keeping its card drawn twenty screens away, Escape giving focus back to its head (red without the pin); a card scrolled 160px sideways, taken out of the page and drawn again, its table and strip still at 160 (red without the kept scroll); the cut-short heads read again from a card still drawn once the first card has gone and the panel has widened until every name fits; "Fix 1 error" with the error's card not drawn, at both widths, focusing household 150's invalid first name below its card's header and above the bar, and at 1280×400 the last guest's of a card taller than the room under the stack, not the card's top; "Fix 1 error" on an address alone focusing household 152's Email field, on screen, not the guest's first name, which any error on the guest marks invalid (red with the Email field not chosen); the host turning the wheel back 100px in the frame "Fix 1 error" first draws household 150's card, which leaves focus where it was and the page where the host took it (red with the host's input not cancelling the focus, with the focus not checking it was cancelled, and with the card focused the frame it is drawn rather than a frame later); at 1280×400, a card under the stack with a guest's own address gaining and losing a guest with the page, the card and the new row still on every one of 13 frames (red with the new size measured as a first measurement: the page moved 81px); Undo, Discard, and "Reload and keep my edits" after a co-host added a household sixth (the reload the first change to which households there are), each holding the card at the stack's foot within 1px on every frame (red without the hold, with the first change not held, and with cards keyed by the draft's key); Delete and Undo of the household just above the card at the stack's foot, at one width and again with the panel narrowed between them so the household put back has no size in the narrow layout, holding that card within 1px on every frame (the narrowed Undo red with the page's offset not reported to the library); a card scrolled 160px sideways drawn again unscrolled, table and strip, after "Reload and keep my edits" (red with the kept scroll not cleared, and with the reload not clearing it); a card deleted from under the stack closed over by the next (red with the hold carried to the deleted card's neighbour); print drawing all 300 cards, none over another and each 24px after the one before, and a screen's worth again after (red without the print rules); the card at the stack's foot, focus held in it, moving by exactly three windows' height on each of 20 frames as the page scrolls up three windows from the end (red with every newly drawn card marked as regrown: a 12.3px jump); the card at the stack's foot, 60px into it, held within 1px on every frame as the panel crosses 36rem both ways (red with the rows queued to measure measured after the scroll, with a first fitted estimate handed to the library only once the update is done, and with the page's offset not reported); and the hidden range line on Edit. Each per-frame case reads with `everyFrame` (`tests/test-support/guests-stack.ts`), started before the change and first among each frame's callbacks, with the change made inside a frame's callbacks, so it reads every frame as painted, before the list's own correction a frame later; a read after `await frames(1)` runs after that correction and misses the frame. Rows the list has not drawn are found with `tests/test-support/reveal.ts`, which scrolls until one is. Each file writes a pass or fail per check to `cire/host/.vitest/guests-stack/results-<part>.json` (`stack`, `households`, `households-search`, `cards`, `replies`, `replies-order`, `replies-scroll`), and how many households and nodes a list drew to `virtual-<part>.json` beside it; `GuestsStack.browser.test.tsx` writes a screenshot per tab, size and theme, and `.cards` one per width and theme of "Fix 1 error", each into the gitignored `__screenshots__/<its own file name>/`. Under the real `TopBar`, so `--chrome-h` is checked against the bar a host sees. Its measurement of layout and style time over a scroll, layers stuck and forced static, with the script time of the stuck runs beside it, is no test and runs only with `VITE_GUESTS_STACK_BENCH=1`, writing `sticky-cost.json` beside the results |
| `@cire/host`     | `tests/components/GuestsMarks.browser.test.tsx`         | The Guests views' marks as painted, in both themes: each reply's status a round filled mark with a glyph and a word in caps, no border on the mark or the word, the word at 4.5:1 on what it is painted over and the glyph at 4.5:1 on its circle, No reply an empty ring at 3:1, at 1280 and on a phone; a 35-letter surname on one line ending in an ellipsis with its meta line under it and nothing running past the row, on the RSVP list at 1280 and 390 and the household list at 320; no visible "Plus-one" anywhere on either list, "+1 · <name>" instead, the full words still hidden text; Host-entered and Household-entered icons with no visible word; the view bar's two glass strips apart, a divider between, each 28px inside a hairline, the chosen event's readable gold at 4.5:1 on its glass and an unchosen count in `--text-muted`; the reply filter, in both themes at 390, one 28px glass strip of five radios on one row inside a box that scrolls, each reply its mark and count with its word hidden and All keeping its word, an idle count at 4.5:1, a press sliding the glass under the reply, its ink readable gold at medium weight and its count at 4.5:1 on the glass, a second press keeping it and All clearing it; and at 1280 every reply's word shown |
| `@cire/host`     | `tests/components/GuestsLook.browser.test.tsx`          | A picture tool, not a test: it asserts nothing and runs only with `VITE_GUESTS_LOOK=1`. Draws each Guests tab scrolled at 1280 and 390 in both themes, and crops of the view bar, a long-name row, a plus-one row, the status column and a long household, into its gitignored `__screenshots__/`, for a person judging a design pass, before and after. The household list draws only the households near the screen, so the long household's crop scrolls to it first (`tests/test-support/reveal.ts`) |
| `@cire/host`     | `tests/components/GuestTable.compact.browser.test.tsx`  | The household list's narrow "⋯" menu, one for the whole list: a co-host's offers the plus-one choices and Copy message, and no Deactivate or Reactivate, on an active household or a deactivated one; a viewer's offers Copy message alone and writes nothing; an owner's offers Deactivate, which opens a dialog on Cancel and writes nothing until confirmed, then marks both households deactivated, and Reactivate, which writes the reactivation; "Everyone may bring a +1" sends one household write, and a +1 choice that would change nothing is `data-disabled` and writes nothing when chosen. Enter and Space open it on its first item, ArrowUp on its last, Escape gives focus back to the "⋯" that opened it, `aria-expanded` following; it opens below the pressed household's "⋯", closes when a search hides that household, and no household bar holds a Kobalte trigger; Copy message leads with the copy glyph (`expectCopyGlyph`, measured once the panel's pop settles) and no other row draws one, shot in both themes into `__screenshots__/`. In this tier because happy-dom never finishes the menu's close, leaving the page hidden |
| `@cire/host`     | `tests/components/ActionTip.browser.test.tsx`           | The page's one tooltip (`TipLayer`), one case per way it can fail: a mouse hover opens it only after its delay, not at all if the pointer leaves first, and still when the pointer moves within the control meanwhile; a second hover within the skip window at once; it stays open while the pointer crosses the gap to the panel and rests on it, closing when the pointer leaves both; a touch never, and a tap's late focus never; keyboard focus at once, a focus a pointer press gave not, and a tip the keyboard opened stays while the pointer passes over its control and off; Escape (left unconsumed for later listeners), activation, a press and leaving or blur close it, and a press before the delay cancels it; a control removed while its tip is open, by focus or by hover, leaves no panel; the panel is one, in `<body>`, `role="tooltip"` and `aria-hidden`, names no element missing from the page, takes no focus, and sits above its control, painted over a sticky `z-30` bar; `tipDisabled` shows none and a control that carries `data-tip` itself keeps its own `aria-describedby`; a `TipNote` shows its text on hover, carries it as hidden text and is no tab stop; an open after the pointer's delay runs `menu-pop-in` from the panel's bottom edge (`tip-pop` on `data-delayed`), or its top edge when the tip flips below a control with no room above, a keyboard open and the next tip in a run run nothing, and under reduced motion no frame is partway; a panel closed with a transition running inside it leaves in one frame (with the `[data-ending-style]` rule taken off `tip-pop`, it is still mounted a frame after Escape); a script moving the focus from one tipped control to the next shows the next tip, one panel; and one Escape closes both the tip and a UI SDK popover opened before the layer mounted (with the layer's Escape listener off the capture phase, UI SDK takes the key for the tip and the popover stays open). Imports jest-dom's matcher types first, since it sorts ahead of every other test file |
| `@cire/host`     | `tests/components/unsaved-bar.browser.test.tsx`         | The events and guests editors' unsaved-changes bar (`bar-rise`, `cire/host/DESIGN.md` §4), read in `requestAnimationFrame` from the first frame painted with it: drawn below its place by more than half and at most all of its height, rising over several frames and never sinking, at rest flush with the window's foot with no `translate` left; gone on the frame Discard runs; under emulated reduced motion on no frame partway, its transition under a millisecond with its delay, and at rest by the first frame after the engine ends it. Frames are read until the bar has no running transition (`getAnimations()`) and six more, never for a span of wall time. Each editor is the real component on mocked loads, its first edit a synchronous click (Add event, Add household), at `--motion-scale: 3`. At 390x844 with the page long and dirty, a control Tab reaches while it sits inside the window but behind the bar scrolls clear of the bar, by a `scroll-margin-bottom` of the bar's measured height plus 8px (`--save-bar-h`, `src/lib/save-bar.ts`); screenshots to `e2e-artifacts/cire-host/unsaved-bar/` |
| `@shared/ui`     | `tests/data.browser.test.tsx`                           | `Table` scrolls sideways itself, is focusable and named, separates its borders; `Th` scopes and aligns by prop; `Td numeric` lines figures up. Pinned cells (`pin`): in a box scrolled both ways the head row holds at the top and the first column at the start, each painted over what passes beneath, opaque on the ground, with a full hairline at the column's end edge, while a plain cell stays transparent and in flow. Verified against the bug: the three pinned-cell cases fail with `pin` absent. Page mode (`scroll="page"`): the box clips, and scrolled 1,500px the head row holds at the call site's 40px offset, not at 0, while the table's top is far above the window; it has no tab stop, no region and no label, the table carrying the name it was given |
| `@cire/host`     | `tests/components/RsvpView.badges.browser.test.tsx`     | Each RSVP-table badge's explanation (New, Host-entered, Host-updated, Household-entered, linked musubi), as hidden text, paints nothing, its box at most 1×1. Chrome's own accessibility tree, read over CDP ([[#Chrome's accessibility tree]]), carries it once as text in the case it was written, with no node giving it again as a description, both with every hover panel closed and with each one open. Hovering each badge at 1280px, light and dark, shows its explanation in a panel that is in view, at full opacity, on top at its centre and clear of the badge, on an opaque ground whose ink clears 4.5:1, and no badge is a tab stop; each hover writes a screenshot under `__screenshots__/`. Verified against the bug: the open-panel test fails with `aria-describedby` left on the trigger and with `aria-hidden` taken off the panel; the hover test fails with the trigger left a `<button>`, and on the two-line Household-entered badge with the trigger left inline; the closed-tree test fails with a `title` put back on one badge, and with `uppercase` on the trigger and `normal-case` off the hidden text; every test fails with the panel mounted while closed; the hover test fails with the panel's background class removed; and the paint test fails with `sr-only` removed |
| `@cire/host`     | `tests/components/ChecklistView.assign.browser.test.tsx` | Who holds a checklist task, painted. At 390 and 1280px in both ramps, as an editor and as a viewer: every row's stack, + and count stay inside the row beside a 70-character title, the faces overlap and each paints over the one before it (`elementFromPoint` just inside the second face, the count and the + finds that layer on top), the reader comes first, three faces then "+2", the editor's + sits over the count's edge, the count's figures (a range's box over its text) sit inside it and end at least 2px before the + and its ring begin — it fails against a count that does not pad itself clear of the + — and the same holds for the "+12" of a task held by fifteen, whose stack stays inside its row; the "+2" count is a disc with its figures centred for a viewer and a pill for an editor, a viewer sees the empty dotted circle on the open task nobody holds and nothing on a done one, a face with no photo is the empty avatar, its background opaque under the `linear-gradient` disc, and a photo loads. The assign popover with four people shows them whole with no search, two ticked; with eight it opens with the search heading the list, between four and five rows showing and the rest scrolling, and the focus on the panel; both stay inside the viewport. Five people show whole with no search and six bring one, measured. Opening the popover on a 390×844 page scrolled to a row mid-screen leaves the page where it was, with the people read before it opens and with them arriving after it opened, the focus staying on the panel when eight bring a search. It fails against a `scrollIntoView` of the highlighted person, which carries the page up to the corner where the panel mounts. The page has room below the checklist, so a row that grows shorter as the names land cannot pull the scroll up. The popover moves on `transform, opacity, border-radius` transitions on the portal's `--ease-out` (`cubic-bezier(0.23, 1, 0.32, 1)`), its transform origin is the corner at the trigger, and under reduced motion the panel runs nothing as it opens and its body's animation is under 1ms with no delay. From the keyboard, the first ArrowDown moves from the panel into the list, Space and Enter toggle two people while both writes are held, the focus stays on the list and both end ticked. In the eight-person popover the first ArrowDown moves into the search, the highlight is painted on its row alone and a fill in the ticked circles alone, one ArrowDown past the fold scrolls the list just far enough to show that person whole, moving onto a person already in view scrolls nothing, End scrolls to the last person and Home back to the first, a click on a row leaves the focus in the search — it fails without the rows' `mousedown` guard — and Tab closes the popover with the focus back on its +. In both ramps the highlighted person carries a bar of at least 2px whose colour measures 3:1 or more against the row as painted, an idle row has none, the name's ink changes and reads at 4.5:1, and the marks follow ArrowDown. The status line under the list takes no room beside a failed read, shows "Finding the people…" at the start edge and "Nobody matches" centred inside the panel, and keeps a match count to 1px for a screen reader. A re-read of the seats under an open popover keeps the ticks, the highlighted person and their option node. Photos come from `https://photos.example`, answered in the runner by the `servePhotos` command. Leaves `rows-*`, `popover-4-*`, `popover-8-*`, `popover-highlight-*`, `popover-nobody-matches`, `popover-keyboard` and `popover-reread` screenshots in the gitignored `__screenshots__/` beside the file. Its pace follows the input: with Chromium's fine pointer the popover's longest animation is 200ms or less, and under CDP touch emulation, which flips the primary pointer to coarse, it is 320ms, in `ChecklistView.assign.touch.browser.test.tsx` ([[#Media emulation]]) |
| `@cire/host`     | `tests/components/ChecklistView.popovers.browser.test.tsx` | A checklist row's two popovers as they open and close (`cire/host/DESIGN.md` §4, The droplet and A row's popover opens with the focus on its panel). Opened by mouse and from the keyboard, each focuses its `role="dialog"` panel: nothing inside matches `:focus-visible`, the panel draws no outline, and in the people popover no option is painted as highlighted or named in `aria-activedescendant` — it fails against Kobalte's default focus on the first field or list, which Chromium rings even after a click, and against a list that opens on its first person. The time popover is headed "Set task time", its task title is a description under 1px wide, nothing painted sits between the heading and the Event field, Tab lands on that field, and at 390 and 1280px in both ramps every field keeps to the form's padding. In the people popover Enter on the panel toggles nobody and moves into the list, ArrowUp from nobody lands on the last person and ArrowDown goes round to the first, End from the panel lands on the last, a bare Shift, Ctrl+A or a letter with no search leaves the focus on the panel, Space on the panel toggles the person a hover lit (one `PUT`), a hover lights the person under the pointer with the focus left on the panel, and over a search a typed letter, a capital included, goes into the search as typed and lights the first match. The droplet, at a twentieth of the speed and read frame by frame: caught growing past 65% its corners are still rounder than 10px, and closed then it never grows back past where it was caught and its corners go on from where they were; opened again while closing it never drops below where it was. At full speed, read frame by frame, it is larger every frame until full size, never past it, grows at most 62px of its width a frame (its first frame measures about 58px), and its corners are as far from round to 10px as its growth is from 40% to full size, within a tenth — it fails against the drop from 12% on the spring, which overshoots. Opened with Enter on the trigger it carries `data-instant` and is whole on its first frame, its contents not fading; a click then opens it growing again. Under reduced motion it is whole on its first frame with no transform, opacity or radius transition. A task added from the form fades in on `row-return`, opacity alone, while the rows read before it carry no animation. Leaves `open-time-*` and `open-assign-*` screenshots at 390 and 1280px in both ramps in the gitignored `__screenshots__/` beside the file |
| `@cire/host`     | `tests/components/ChecklistStarter.browser.test.tsx` | The Checklist module of a wedding with no tasks in the real `ModuleShell`, at 1280×800 and 390×844, its tasks read held back by hand: every frame from the panel's first paint until twenty frames after the starter card arrives, no box inside the panel no taller than 3px paints a border, fill or shadow, and the starter's closed preview dialog is in the panel on every frame with no client rects; screenshots of the panel while the tasks load and of the first frame with the card, whose top edge is one colour from end to end (12px clear of the corners, every channel within 4). Red on main, where the closed `frame` dialog lay across the top of the panel as a 512×2 strip (350×2 at 390), putting 17 into the border row at 1280. Writes `loading-*` and `card-*` to the gitignored `e2e-artifacts/cire-host/checklist-starter-line/` at the repository root, as its issue asked |
| `@cire/host`     | `tests/components/ProfileMenu.browser.test.tsx`         | The shared menu's accent look in host's stylesheet: `ui-enter` on open at host's own `--dur-fast`, and on Escape the menu leaves at once with focus back on its trigger — an exit animation holds focus in the closing menu and drops it to `<body>` |
| `@cire/host`     | `tests/components/CommandPalette.browser.test.tsx`      | The command palette fades up (`cire/host/DESIGN.md` §4): held at its first frame it sits below its place with no sideways offset, scaled down from its own centre, at opacity under 1; the panel and its scrim run on `--dur-base` with `--ease-out`; closed, both are gone after one frame, whether the arrival has finished or is still running (at 10× motion scale, so the close lands mid-run on a slow machine too) and with a transition running inside the panel; one Escape closes it, with a query typed or none, the parent hears one close, and the focus goes back to the element focused before it opened; under reduced motion both animations end within 1ms on the engine's clock, delay included, and once the engine has ended them (`getAnimations()` empty, never a count of frames) the panel is at rest. With End, the list scrolls the last row whole into view while the field keeps the focus, a case the DOM tier cannot see without layout; a long unbroken query wraps inside the "Nothing matches" line. Verified against the bug: with a sheet's slide in its place, the first frame has a sideways offset, the clock reads 0.2s (`--dur-slow`) against 0.15s, and the panel is still mounted a frame after closing; with an exit keyframe on `[data-closed]`, both close cases fail; with a 300ms delay on the arrival, the reduced-motion case fails on its end time; with the `[data-ending-style]` rule taken off `palette-rise`, the close with a transition running inside fails, because UI SDK ([[ui-sdk-pilot]]) holds a closing dialog while a transition inside it still runs; with the palette's `"escape-key"` close taken out of `onQueryChange`, or called twice, the Escape with a query typed fails; without `wrap-anywhere` on the empty line, a 120-character query overflows it |
| `@cire/host`     | `tests/components/ColorPicker.browser.test.tsx`         | The colour picker's trigger wears the date picker's look and focus ring, with an outline under forced colours; its panel leaves in one frame with a transition running inside it; its hue track paints every hue at full saturation. With `showPopover` removed to stand in for a browser below the Popover API, the panel renders inside the scrolled event drawer (`@shared/ui`'s `Modal` as a drawer) that holds the trigger, 8px below the trigger and on top at its centre, and a press on its colour area changes the value, and with no dialog it stays where UI SDK puts it, outside the picker's own markup. Verified against the bug: with no `container`, the panel lands under `<body>`, outside the dialog; with the `[data-ending-style]` rule taken off `menu-pop`, the panel is still mounted a frame after Escape |
| `@cire/host`     | `tests/components/DatePicker.browser.test.tsx`          | A day cell with keyboard focus draws the portal's focus ring, 3:1 or more on the popover in both themes, after an arrow key and after PageDown, and an outline under forced colours; the set day the calendar opens on wears the same ring when a mouse, Enter or Space opened it; the month buttons draw their chevrons in square buttons; a press outside closes the calendar and leaves the focus where the press put it; Tab from its last button closes it and moves the focus to the next field, and Shift+Tab from its first puts the focus back on the trigger and leaves it open; the calendar leaves in one frame with a transition running inside it. Inside the event drawer (`@shared/ui`'s `Modal` as a drawer), Escape closes the calendar and not the drawer, and puts the focus back on the trigger. With `showPopover` removed, the calendar renders inside the scrolled drawer that holds the trigger, 8px below the trigger and on top at its centre, and a press on a day sets the date. Verified against the bug: with no `container`, the focus never reaches the calendar's day; with the `[data-ending-style]` rule taken off `menu-pop`, the panel is still mounted a frame after Escape; with the day focused without `focusVisible`, a mouse open draws no ring; on the Kobalte picker it replaced, Tab from the last button leaves the calendar open |
| `@cire/host`     | `tests/styles/pace.browser.test.tsx` and `pace.touch.browser.test.tsx` | `Modal` at the portal's pace: with Chromium's fine pointer the open dialog's longest transition is 200ms; under CDP touch emulation, in the `.touch` file ([[#Media emulation]]), it is `Modal`'s own 350ms. A closing dialog's longest transition, its `::backdrop` included, is 150ms with the fine pointer and the same under touch emulation, where `Modal`'s own exit runs |
| `@cire/host`     | `tests/styles/overlay-curves.browser.test.tsx`          | The shared overlays arrive on cire's `--ease-out` and leave on their own curves (`cire/host/DESIGN.md` §4): a `Popover`'s `ui-enter` starts on `cubic-bezier(0.23, 1, 0.32, 1)` and its `ui-exit` on the contract's `--ui-ease-exit`, read in an `animationstart` listener as each begins; a `Modal`'s opacity and transform transitions run `--ease-out` as it rises (at 10× motion scale, so a slow runner still finds them running) and `ease-in` as it leaves. Verified against the bug: with the host's `--ui-ease-out: var(--ease-out)` removed, both cases fail on the entry curve; with `--ui-ease-exit` mapped too, both fail on the guard that the two curves differ |
| `@cire/host`     | `tests/styles/modal-scrim.browser.test.tsx`             | `Modal`'s `::backdrop` under the portal's stylesheet, which maps `--ui-scrim` onto the deep ground at 72%: in `data-theme` dark and light it computes the colour a probe painted `color-mix(in srgb, var(--ui-ground-deep) 72%, transparent)` computes, and not black at 50%; the dark and light backdrops differ, so a theme that stops reaching the ground fails. Leaves `dark.png` and `light.png` in the gitignored `__screenshots__/` |
| `@cire/host`     | `tests/styles/disclosure.browser.test.tsx`              | `@cire/ui`'s `Disclosure` with the host's stylesheet, read on every frame of an opening: the card between its two heights on several frames, the body's opacity within 0.05 of the card's share of its growth on each, `overflow: clip` while it grows and `visible` at rest; a nested card and the card round it grow by the same amount on each frame; under emulated reduced motion the full height on the first frame (the `*` clamp cannot reach `::details-content`); one open when it first paints runs nothing; it closes at once; the opening is timed on `--dur-slow` and `--ease-out`; each marker turns with its own disclosure; a nested one takes 6px; the marker is the readable gold; the summary row spans the box |
| `@cire/host`     | `tests/components/ModuleShell.disclosure.browser.test.tsx` | A `Disclosure` growing open inside the module panel's `createAutoSize()` frame, read on every frame until `--dur-slow` and `--dur-base` have run: in a 360px panel under the frame's 480px cap, at 3× motion scale, the card grows over several frames and the measured content never ends more than 1px below the frame; after it the frame's inline `height`, `overflow` and `contain` are empty. The frame still moves, on some frame partway with an inline height, to a view swapped in with a disclosure already open and to a change under that open disclosure. The seating screen's "Arrange tables" in the real `ModuleShell` (two tables, no guests; over the cap at both viewports) at 1280×800 and 390×844: the same per-frame and at-rest checks, with a screenshot at rest under `__screenshots__/ModuleShell.disclosure/` |
| `@cire/host`     | `tests/styles/readable-gold.browser.test.tsx`           | The words the 2026-11-04 consistency audit found drawn in an ink with no contrast contract, each measured over every ground beneath it at 4.5:1 in light and dark: the RSVP tally's "Attending" in the real `ModuleShell` on 300 households, the chosen design card's "Current", the overview's "Today!", attending, open-task and vendor figures, the getting-started guide's "0 / 4 done" and a step's number, the command palette's group label and Esc key at 1280, and a locked module's name in the rail at 1200 and the phone's sheet at 375. Verified against the bug: on the commit before the fix every case fails in light (2.4:1 for the gold words, 1.33:1 for the guide's count) and the guide, palette and locked names fail in dark too. `tests/styles/readable-ink.test.ts`, in the unit tier, keeps every other word in both portals and `@cire/ui` off those inks |
| `@cire/host`     | `tests/components/RunSheetView.browser.test.tsx` | The run sheet, painted ([[cire-run-sheet#In the portal]]). At 390 and 1280px in both ramps, an owner's two-day sheet (one day in one zone, one mixing Sydney and Kolkata, untimed tasks last) and an `own` helper's: nothing scrolls sideways, every row and its words, flags and faces stay inside their day and row, every row's marker sits on its day's thread (an event band's 1px border included — it fails without the band's inset) and level with its title's first line, the time ends before the thread and the words start after it, a task's holders sit beside its words in a third column at 1280 and under them at 390, and a row has three grid tracks wide and two narrow. Every word on the sheet — times, zones, titles, notes, the four flags on their fills and the coming-up wash — reads at 4.5:1 on what it is painted over (it fails at 2.08:1 with "Coming up" in `--gold`), and the reader's bar at 3:1. Below Gold the neutral line reads at 4.5:1 and no request is sent. The page clock is pinned to the day with fake timers, so one task is coming up. Leaves `owner-*`, `helper-*` and `below-gold-*` screenshots in the gitignored `__screenshots__/` beside the file |
| `@cire/host`     | `tests/components/RunTimeEditor.browser.test.tsx` | A task's time on its checklist row, painted. At 390 and 1280px in both ramps: each row's time control stays inside its row, the empty slot is a 28px circle whose dotted edge clears 3:1, a time's words and the removed one's warning ink read at 4.5:1, and a Kolkata task reads 10:00 am with its zone. The popover on a linked task opens on its event, "Before or after the start", 30 minutes before, with where that lands and no zone field; on an untimed task it opens on no event, with the day and zone the events bring once they land after it opened. Both stay inside the screen with every field whole, every word in them reads at 4.5:1, and the panel grows on the droplet's `transform, opacity, border-radius` transitions on the portal's `--ease-out`. From the keyboard, Tab stays inside the open popover, Escape gives the focus back to its trigger, and Enter in the time field saves a fixed time and leaves the focus on the trigger, now showing it. A viewer's rows show the time as words with nothing to press. Leaves `rows-*`, `editor-linked-*`, `editor-unlinked-*` and `rows-viewer-*` screenshots in the gitignored `__screenshots__/` beside the file |
| `@shared/ui`     | `tests/orb.browser.test.tsx` | `Orb`, read back from its canvas pixels, one case per way it can fail: one still frame under `prefers-reduced-motion: reduce`, and a change of preference followed both ways (the held frame equals a fresh still frame); motion otherwise; the still frame, and no frame request, once an orb has moved for five seconds; no painting below the fold or in a hidden tab, and painting again once shown; two orbs mounted 300ms apart in the same phase, and orbs of two states and two sizes each drawing their own frame at once; at most one frame request per frame for three orbs, counted through a spy while the test waits through the native `requestAnimationFrame`; no orb callback after the last unmounts, and the reduced-motion preference still followed after one of two unmounts; the backing store at 64, 96 and 128px for ratios 1, 1.5 and 3, 50px for a 25px box under a 20px root font, and 40 then 128px when a mounted orb goes from 20 to 64; a 20px orb inside a paragraph on one line; ink in the inherited colour (white the mirror of black within rounding, a red ink tinting the dots), and a still orb repainting when the root element's colour changes; nine distinct still frames; a state change equal to a fresh orb (the clear); `aria-hidden`, no role, no name, not focusable. Writes the nine still frames at 20 and 64px on a light and a dark ground to `e2e-artifacts/shared-ui-orb/` |
| `@shared/ui`     | `tests/tooltip.browser.test.tsx`                        | The two `Tooltip` guarantees a caller's page can hide: inside an `uppercase` run, Chrome's accessibility tree carries the hidden copy as written and never in capitals; and with `prefers-reduced-motion: reduce` emulated the open panel has no animation, against a `no-preference` control that has one. This tier's stylesheet has no `*` reduced-motion clamp, so only the shared switch in `tokens.css` (`--ui-enter-animation: none`) can pass it. Verified against the bug: the first fails with `normal-case` removed; the third failed with the switch removed |
| `@shared/ui`     | `tests/tooltip-timing.browser.test.tsx`                 | `Tooltip`'s timing, in a file of its own because Kobalte keeps tooltip warm-up state in module scope: a cold hover's panel added between 380 and 700ms after `pointerenter`, both read by the page's own clock; the panel stays while Playwright's real pointer, moved through the `movePointer` command in 1-2px steps, crosses the 4px gutter onto it (WCAG 2.1 SC 1.4.13, with no close delay), and goes once the pointer leaves it; a neighbour hovered straight after mounts with `data-instant` already on it (a `MutationObserver` sees no panel without it), runs no animation, and is the only panel; a badge hovered after the first panel has gone and Kobalte's warm-up has cooled, but inside the 300ms skip window, gets its panel within 50ms of `pointerenter`, with `data-instant` and no animation; one hovered after the skip window animates; a tooltip unmounted while open leaves the next hover cold, its panel 380 to 700ms after `pointerenter` |
| `@shared/ui`     | `tests/overlay-motion.browser.test.tsx`                 | How `Dialog`, `Popover`, both `DropdownMenu` looks and `Tooltip` move, every value read back from the stylesheet: `Dialog`, `Popover` and the default menu exit on `--ui-dur-exit`, shorter than their entry, and end nearer full size than they start; the accent menu and `Tooltip` run no exit; with `--ui-scale-enter` and `--ui-scale-exit` set to 0.5 and 0.7 every panel reads them; `Popover`, `Tooltip` and the default menu take their `transform-origin` from Kobalte's variable, not the centre; under reduced motion none of the five, nor `Dialog` as a sheet at 1440px, starts an animation or a `transform`, `translate` or `opacity` transition opening or closing, against a control that does; a tooltip's panel leaves the page within 150ms of `pointerleave` by the page's clock, with no exit; Escape from the default menu, `Popover` and `Dialog` opened by keyboard leaves focus on the trigger after the exit; with no curve token set, `Dialog`, `Popover` and the default menu exit on the curve their entry runs; with `--ui-ease-out` alone set to another curve, which their entry then runs, they exit on the computed value of `--ui-ease-exit`; with `--ui-ease-exit` set, they exit on it and their entry does not; with `--ui-scale-enter` and `--ui-scale-exit` at 1, each of the five held at its entry's first frame computes an identity `transform` at opacity 0, and the three that exit, held halfway, an identity `transform` at an opacity between 0 and 1, against a control in the same case that reads a scaled frame with no token set. `Dialog` as a sheet at 390px ("a sheet's slide"), held through the Web Animations API the moment its first `transform` or `opacity` transition starts as it opens or closes, every run on its panel and scrim paused together: at the entry's first frame it sits its own height below the bottom edge (within 1px), its `transform` a vertical move only, at opacity 1, and settles on the edge; half-way out it sits part-way down at opacity 1; closed at rest, it is seen part-way down and stays on the page until at least `--ui-dur-base` less one frame after the close; its `transform` transition runs `--ui-dur-slow` in and `--ui-dur-base` out on `--ui-ease-sheet`, its scrim's `opacity` transition the same, with no keyframes run on either, all following the three tokens set to odd values, the exit shorter than the entry; the scrim starts at 0; the scale tokens at 1 or unset slide it the same way; at 767px, the last width below `md`, its entry's first frame sits its own height below the edge; at 768 and 1440px it runs the card's `ui-enter` and no `transform` or `translate` transition, and its scrim runs `ui-enter` and `ui-exit` with no `opacity` transition; a centred `Dialog`'s scrim runs `ui-enter` and `ui-exit` at 390px; Escape after the slide in leaves focus on the trigger; closed 100ms into its rise, its exit's first frame holds the place and scrim opacity it had reached; closed a second time it still slides; reopened half-way down it rises from where it was; carried from 1440 to 390px while open it starts no `transform` or `translate` transition and sits on the edge. Under reduced motion ("under reduced motion" inside "a sheet's slide") the sheet, read on every frame drawn as it opens and as it closes, has a `transform` of `none` and its bottom on the edge on each, and both it and its scrim reach an opacity between 0 and 1 each way; held at its entry's first frame, it sits on the edge at opacity 0 over a scrim at 0 and settles at 1; Escape after the fade in leaves focus on the trigger once it has faded out; its panel and scrim run only `opacity` transitions, `--ui-dur-slow` in and `--ui-dur-base` out on `--ui-ease-sheet`, with no keyframes run on either; closed at rest, it is seen part-faded and stays on the page until at least `--ui-dur-base` less one frame after the close. With the exit hold counting no CSS transition, both stays-on-the-page cases fail, the sheet gone about 50ms after the close. Verified against the bug, for the fade: on the code before it, the three reduced-motion sheet cases that then read the fade failed; with `--ui-sheet-hidden-transform: none` removed, the every-frame case fails as the sheet closes. Verified against the bug, for the slide: on the code before the slide, 10 of the sheet cases then in the file failed and the 768/1440px, focus and `md`-crossing ones passed; with the slide on `translate` instead of `transform`, the `md`-crossing case fails; with the card's scrim classes emptied in `DIALOG_SCRIM_MOTION`, the 768px, 1440px and centred-scrim cases fail; with the sheet's motion on `max-sm:` instead of `max-md:`, the 767px case fails. Verified against the bug, before the slide: a 4px `translate` added to the `ui-enter` keyframe fails the five entry fade cases, one added to `ui-exit` fails the three exit fade cases, and every scale case passes under both. With `animate-out` reading `--ui-ease-out`, the six curve cases that set a token fail, whether `tokens.css` declares `--ui-ease-exit` or not, and the three with nothing set pass, since they hold only the two defaults equal; those three fail, with the curve check in `dialog-default.browser.test.tsx`, when `--ui-ease-exit` alone is `ease-in`; with the `--ui-ease-exit` declaration removed, the three "keeps its exit curve" cases fail. Records each animation from an `animationstart` listener, since an 80ms exit unmounts its panel before a later read. Verified against the code before the motion tokens: 19 of the cases other than the fade ones failed there, each for its stated reason, and removing the reduced-motion switch turns four red |
| `@shared/ui`     | `tests/overlay-motion.look.browser.test.tsx`            | A picture tool, not a test: it asserts nothing and runs only with `VITE_OVERLAY_MOTION_CAPTURE=1`. Pauses each overlay's opening and closing — `Dialog` as a card and as a sheet (sliding at 390px), and the card again with both scale tokens at 1 — at 0, 25, 50, 75 and 100% through the Web Animations API and screenshots it at 390 and 1440px into its gitignored `__screenshots__/`, for a person comparing motion before and after a change |
| `@shared/ui`     | `tests/dialog-default.browser.test.tsx`, `tests/dialog.browser.test.tsx` | `Dialog` as pulse draws it, which maps neither the title weight nor the motion tokens: every computed style an empty `DialogTitle` carries beyond a plain `<h2>` beside it matches the committed snapshot, written by the code before the title read `--ui-weight-title`, so a `-u` that rewrites it changes pulse and needs the owner's approval; in the sheet pulse's share dialog uses, at 390 and 1440px, the title computes weight 600, 16.8px and `--ui-ink`; the panel enters from `--ui-enter-scale` 0.96 over 120ms and leaves to 0.98 over 80ms, each on `cubic-bezier(0.22, 1, 0.36, 1)`, which passes on the code before exits had their own curve token as well as after. With `--ui-weight-title: 500` on the panel, the title computes 500, so the token is read at the title and a subtree that sets it is followed. Verified against the code before the token: the 500 case failed with 600 and the rest passed. The panel casts `--ui-elev-2` set on `<html>` and not Tailwind's `shadow-xl`, and with nothing mapped ends `rgba(0, 0, 0, 0.12) 0px 8px 24px 0px`; the overlay paints `--ui-scrim` set on `<html>`, and `rgba(0, 0, 0, 0.5)` with nothing mapped; the sheet's bottom corners compute 0px at 390, 700 and 767px and 10px from `md` at 768 and 1440px, while the centred card stays 10px on all four at 390, 700 and 1440px. Leaves `sheet-*.png` at each of those widths, `centred-*.png`, `shadow-unmapped.png`, `scrim-unmapped.png` and `title-500.png` in the gitignored `__screenshots__/` |
| `@shared/ui`     | `tests/dialog-scroll-edge.browser.test.tsx`             | A `Dialog` whose body passes the panel's cap, one case per way the scroll edge can fail: at 390×844 the sheet's header stays at the top of the panel to the middle and the end; no fade at rest; the fade part-way at 8px of scroll and whole from 16px to the end, drawn as a 16px `linear-gradient` band hung from the header's inner bottom edge; the header's 1px edge clear where scroll timelines are read; the band painted from the panel's surface to clear, under the test palette and with only `--ui-surface` set to a dark grey; a point inside the band hits the body, not the header; Shift+Tab back to a field half under the header, and to one whose top sits just under the band's, leaves the field's computed focus reach and its label clear of the header and the band; a title that wraps moves the panel's `scroll-padding-top` with it; Shift+Tab off the first field wraps onto the footer's action and the panel scrolls to show it; a title of some 1,200 characters stops sticking past a third of the panel, so the footer's button is reached and is what a point at its centre hits; a dialog whose body fits does not scroll, Kobalte's two focus-trap `span`s inside it, and draws no fade, under reduced motion too; a sheet at 1440×900 and a centred card at 1440×900 and 390×844 capped at 85% of the window, scrolling, the fade whole at the end; under reduced motion the fade still ramps, part-way at 4 and 8px and whole from 16px, with no transform and every run on it following the panel's scroll, none the clock (red against the earlier on-or-off rule); the clear edge and the fade each defined only inside `@supports (animation-timeline: scroll())`, read from the stylesheet since Chromium cannot switch the timeline off. Verified against the bug: every case fails on the `Dialog` before the scroll edge, and each of these takes its own case down: the band's `opacity: 0` (the fits case), its `pointer-events: none`, the header's height on the panel (focus and the wrapped title), the label allowance cut to 4px (the band-top focus case), the wrapped-focus scroll, the tall-title unstick, and the fade written without the `@supports` variant. Leaves `sheet-390-*.png`, `card-1440-middle.png` and `centred-*-end.png` in the gitignored `__screenshots__/` |
| `@shared/ui`     | `tests/dialog-drag.browser.test.tsx`                    | A `Dialog` sheet dragged down to close at 390×844, every touch a real one through `Input.dispatchTouchEvent` on a scripted clock, each event sent no earlier than its own timestamp (sent ahead of the page's clock, a tap fires nothing): a drag down the title row keeps the panel within 1px of the finger at 25 points and its scrim between 0.4 and 0.6 at half height; let go slowly past a quarter, a tall sheet carries on down, its exit's `transition-duration` and the scrim's both the spring's on a `linear()`, ending once 3px are left (shorter than the spring at rest, under 360ms), still mounted 240ms in, and focus goes back to the trigger; let go short it lands with none of the drag's inline properties left, Kobalte's `pointer-events` and the header's height variable kept, and Cancel after it closes on 0.2s and `--ui-ease-sheet`; a 36px flick closes, and a 10px twitch as fast does not; a pull past a quarter with a last flick up stays; the × in the title row closes on a tap with 3px of jitter; a mouse drag tracks within 1px and closes; a touch 45ms into a return that moves catches it and drags from there, and one that does not lets it land and its click through (a desktop Chromium holds that click about 300ms for a double tap); with `--ui-dur-slow` at 3s, a press on the title row of a sheet still rising stops it where it is and drags it from there; Cancel pressed during a return leaves on the class's 200ms slide with nothing of the drag's left; a 12px drag that starts on the close glyph and is let go short leaves the sheet open; a tall sheet's list scrolls by touch with the sheet still, scrolls back down with the sheet still, and its title row drags it while scrolled; at the top of a fresh tall sheet a pull in the list moves it from where the 8px slop let it go, one to one, scrolling nothing; a body press that goes down then turns up still drags it, up on the band; a drag from a text field moves nothing and keeps its focus; `dismissible={false}` gives between 10 and 90px for a 150px pull and comes back, and Escape and the scrim do nothing; one whose `dismissible` turns false in the middle of a drag goes back however far it was pulled; a host refusing in `onOpenChange` sees `false` once, the sheet lands and drags again; below `md` the title row computes `touch-action: none`, `user-select: none` and the grab cursor, the close glyph the pointer, and a mouse drag shows the grabbing hand on the panel and the row, none of which the card's row has at 1024px; pulled 150px up, the sheet gives on the band and the copy under it sits its height less its top corner down, in its own surface colour; a touch the browser cancels past a quarter never closes it; a second finger, or a mouse pressed and moved while the first finger holds it, moves nothing; Escape mid-drag leaves on 0.2s from where it is with nothing of the drag's left, still on the page and further down two frames later (with the exit hold counting no CSS transition it is gone by then); reopened as it leaves after a drag it turns round and drags again; a centred dialog at 390px and the card at 1024px never move, and neither does a right- or middle-button drag; under reduced motion the drag tracks, a short one only fades out in place and back in at rest, and a long one fades where it was let go. Verified against the bug: with the drag off, 15 of the first 19 cases fail, and each of these takes its own case down — the text-field guard, the `md` guard, the refusal check after `close()`, the click-swallow's disarm, freezing on press, the reopen and mid-drag-close watchers, ownership decided past the slop, the reduced-motion branch, `dismissible`, its Escape and outside refusals, its re-read at release, the flick, the speed's turn reset, capture before the slop, the transition hold, the body's scroll guard, the handle's classes, the glyph's pointer, the panel's grabbing cursor, the copy's offset by the corner, the 3px end of a close, the cancelled release, the flick's 24px floor, the rise half of the catch, the click-swallow, the pointer and mouse-button guards, and the handle's absence from a centred dialog. Not covered: the guard against a press on the panel's own scrollbar, since this Chromium draws none. Leaves `mid-drag-390-light.png`, `tall-scrolled-390-light.png` and `pulled-up-390-light.png` in the gitignored `__screenshots__/` |
| `@shared/ui`     | `tests/card-default.browser.test.tsx`, `tests/card.browser.test.tsx` | `CardTitle` as every app that maps no title weight draws it: every computed style an empty `CardTitle` carries beyond a plain `<h3>` beside it, less the `*-color` keys Chromium derives from `color` (which ones it lists moves with its version), both in a plain `<div>` so neither `Card`'s ink nor `CardHeader`'s sibling margin hides or adds a key, matches the committed snapshot, written by the code before the title read `--ui-weight-title` — weight 600, 16.8px, leading 1, `tracking-ui-tight` and `--ui-ink` — so a `-u` that rewrites it changes every app that draws a card title and needs the owner's approval. At 390 and 1440px a card with no token draws its title at 600 and one under a wrapper with `--ui-weight-title: 500` at 500, so the token is read at the title. Verified against the code before the token: both width cases failed at the 500 assertion, reading 600, and the snapshot case passed. `padding="section"` paints 12px on every side at 320 and 767px and 20px at 768 and 1440px, so a step one pixel off or a 12px rule that sorts after the 20px one fails; verified against the code before the step, where all four read 0px. Leaves `weights-390.png` and `weights-1440.png` in the gitignored `__screenshots__/` |
| `@cire/host`     | `tests/components/invite/InviteMessageCopy.browser.test.tsx` | The invite builder's message preview wraps a link and a household code with no space in them inside its card at the 320px Reflow floor, rather than widening the card — verified against the bug: it fails with `wrap-break-word` removed. Copy template, then Copy message once a household is chosen, leads with the copy glyph (`expectCopyGlyph`), in both themes, shot into `__screenshots__/`; with the glyph at `size-4` both cases fail |
| `@shared/ui`     | `tests/checkbox.browser.test.tsx`, `tests/radio-group.browser.test.tsx`, `tests/choice-geometry.browser.test.tsx` | Both boxes. Either: `aria-label`, `name`, `value`, `id`, `required`, `aria-invalid` and `disabled` land on the `<input>`; a click on the label reports the new value and a refused one shows as not made; a link in the label ticks nothing; a `description` is described and not named, a `note` sits outside the label under its words and comes and goes without taking focus; the box sits on a wrapped label's first line; the arrow key moves between radios. Drawn (Musubi's and pulse's): the input stays clipped to 1px, Tab outlines the painted box in `--ui-focus` 2px off and a click does not, the box and circle 16px, the dot 8px, 8px to the words and 16px between radios in a row. Native (cire's): unticked `appearance: none`, 13px, 1px hairline edge, 2px corner or 50%, transparent, secondary-ink edge under the pointer unless disabled, 40% when disabled; ticked `appearance: auto` at the same size and place; a 2px `--ui-focus` outline 2px off; only `border-color` in the transition; body-ink labels 8px from the box; radios 16px apart in a row and 8px in a column. `choice-geometry` holds the rule `Checkbox`, `RadioGroup` and `Switch` share ([[component-library#Choice controls — Checkbox, RadioGroup and Switch]]): the dot centred as painted at device pixel ratios 1 and 2 (the `paintedBox` command, through the DevTools protocol), every control on its first line beside one to three lines, 8px to the words, a column's options evenly apart, `touch` rows 44px and abutting below `md`, and the focus outline |
| `@shared/ui`     | `tests/choice-restore.browser.test.tsx` | `Checkbox` (both boxes), `Switch` and a native `RadioGroup` put the caller's value back on mount over a state set on the inputs after they were built and before mount, where a browser's restored form state sits; under Chromium's forced-colours emulation the drawn box, circle and switch track draw keyboard focus as a 2px outline, and a chosen drawn radio's dot keeps a colour apart from its circle. Verified against the bug: all three fail with the mount restore, the forced-colours outline and the dot's colour removed |
| `@shared/ui`     | `tests/control.browser.test.tsx` | The control box: `Input` and `Select` at 28, 36, 34 and 34px (`sm`, `md`, `form`, `form-compact`) under a parent with a 20px font and a 2em line; `touch` 46px at a 390px viewport and 44px at 1280px, and 46.75px under a 17px root; `fill="ink"` 16px type at 390px and 14.4px at 1280px with normal letter-spacing under a widely tracked parent, an edge that composites at 3:1 or more over chapel's, jewel's and garden's grounds with each palette's ink, and on keyboard focus a 2px `--ui-focus` outline 2px off, no box shadow, the accent edge and no `outline` in the transition; `Select`'s chevron 12px (wide box) and 10px (narrow) from the right edge, 10px wide, past the right padding, with no top or bottom padding and `appearance: none`, the caller's class sizing the box the select fills, the chevron at half opacity when disabled, and a `w-auto` select in a squeezed flex row still wide enough for its value; the `claim` face centred, in capitals and 1rem, the `amount` face centred. Verified against the bug: on the base's `control.ts`, `input.tsx`, `select.tsx` and `textarea.tsx`, 10 of the 12 fail |
| `@shared/ui`     | `tests/button.browser.test.tsx`, `tests/button-default.browser.test.tsx` | `Button` in a contrast theme, under Chromium's forced-colours emulation: every variant at every size it takes (`inline` with `link` only), focused from the keyboard, draws a solid 2px outline 2px off in a colour that is not transparent, read at once and again with its transitions finished; no button draws one at rest or after a pointer press; a link wearing `buttonVariants` draws it too, and so does an inline link wrapped across lines; and the mark has the drawn `Checkbox` box's style, width and offset (not its colour, which the theme picks differently for the two). Outside the theme, every computed style `Button` carries beyond a plain button in the same state, for each variant at the default size and each size at the default variant (`inline` at `link`), at rest and with keyboard focus, matches the committed snapshot, which holds what `Button`'s own classes compute to under the package's test stylesheet — the look every app that draws it starts from (pulse, musubi, `@osn/auth-ui`, the lab) — so a `-u` that rewrites it changes every one of them and needs the owner's approval. Verified against the bug: with `outline-none` in place of `outline-hidden`, the 29 keyboard cases, the `Checkbox` comparison and both links fail (2026-11-07); with the outline hidden at rest, the rest and pointer cases fail; with `focus:` in place of `focus-visible:`, the pointer case fails; with a transparent outline outside the media query, the snapshot's focused entries fail (10 of them when checked, before `inline`); with `forced-color-adjust: none`, the outline's colour ends transparent and every keyboard case fails. Leaves `focus-<variant>.png`, `focus-link-inline.png` and `focus-inline-wrapped.png` in the gitignored `__screenshots__/` beside the file |
| `@shared/ui`     | `tests/button-inline.browser.test.tsx` | `Button` at `variant="link" size="inline"`, a link inside a sentence: as a `Button` and as an `<a>` wearing `buttonVariants`, underlined at rest with a 2px offset while a standalone `link` is not; font size, line height and weight equal the sentence's at 18/28/400 and 13/20/600; a sentence holding one is as tall as the same sentence with a plain `<span>`; an `<a>` wraps across lines in a 120px paragraph; keyboard focus draws the ring on both, the wrapped `<a>`'s closing round each line. `inline` without `link` is a type error, checked by `typecheck`. Leaves `rest.png`, `focus-button.png` and `focus-wrapped-link.png` in the gitignored `__screenshots__/` beside the file |
| `@shared/ui`     | `tests/button-busy.browser.test.tsx`, `tests/button-busy-load.browser.test.tsx`, `tests/button-busy-preload.browser.test.tsx`, `tests/button-busy-preload-no-idle.browser.test.tsx`, `tests/button-busy-failed.browser.test.tsx` | `Button` with `busy`. Not busy (no prop, or `busy={false}`): only its `class` attribute, the classes it had, no child element; `onClick` called with the event, and a tuple `onClick` with its data first. Busy: `aria-busy` and `aria-disabled` on, both gone after (a caller's `aria-disabled` and `aria-busy` kept); keyboard focus kept when it turns busy, and once it is done the orb, the classes and the opacity are the not-busy button's again; focused from the keyboard, its ring is the not-busy button's, and flattened over the ground at the button's opacity it holds 3:1; no `onClick` from a pointer press (the pointer passes through), Enter or Space, and a `type="submit"` button with no `onClick` submits its form from none of those nor from Enter in a text field, then submits once it is done; `busy` with `disabled` keeps `disabled`, so Tab skips it and Enter in a field submits nothing; opacity and pointer events equal a disabled button's; a 20px `aria-hidden` canvas before the label, and Chrome's accessibility tree names the button by its label alone, busy (reported as `1`) and disabled. `busy` at `icon` or `inline` is a type error. One file each, so the module cache is cold: no fetch of the orb's module from a `Button` with no `busy` prop, then one from a busy one, whose 20px box holds its width until the canvas replaces it at the same width; a `busy={false}` button fetches it before it is ever busy and draws the canvas the moment it is, and does the same with `requestIdleCallback` deleted from the frame; with the module's fetch failed in the browser (`failRequests`, this frame only) the box stays, with label, width and ARIA, and no unhandled rejection, and once the fetch is allowed again the next busy button fetches the module anew and draws the orb. Verified against the bug: without `focus-visible:opacity-100` the ring case fails at 2.36:1; with the timer fallback removed the no-idle case fails; without the loader forgetting a failed fetch the second failed-fetch case fails (2026-11-07). Leaves `variants.png` (every text variant and size busy) and `focus-busy.png` in `__screenshots__/` |
| `@shared/ui`     | `tests/button-press.browser.test.tsx` | `Button`'s press, with real input (`pressPointer`, `holdKey`): under a held pointer the button is `:active`, its `scale` transition runs `--ui-dur-fast` on `--ui-ease-out` (both read back from the root), it ends at `scale` 0.97 and returns to `none` once let go; every variant at the default size, `sm`, `lg` and `icon`, and an `<a>` wearing `buttonVariants`, press; a call site's `transform` stays beside the scale; Space held on a focused button presses it. No scale and no `scale` transition while `disabled` (with `pointer-events: auto`, so the pointer reaches it), with `aria-disabled="true"`, busy under Space held (focus kept), at `size="inline"`, or under `prefers-reduced-motion: reduce`, each still `:active`. Verified against the bug: without `not-disabled:`, `not-aria-disabled:` or `motion-safe:`, without the press tokens in the transition lists, or with the press on `inline`, the matching case fails; with `transform` in place of `scale` every pressing case fails (2026-11-14). Leaves `press-<variant>.png`, `press-disabled.png` and `press-busy.png` in the gitignored `__screenshots__/` beside the file |
| `@shared/ui`     | `tests/field-default.browser.test.tsx` | `Field` and `Fieldset` as cire draws them, with the default `caps` label: the exact class strings of the wrapper (with a caller's class), the label, a hidden label, the hint, the alert group and each error, and of `Fieldset` and its legend; the wrapper's children in the order label, control, hint, alert, with two lines in the alert; and what they paint under the package's test stylesheet — the label upper case at 11.2px, 1.12px tracking, the secondary ink, weight 400; a 6px column gap, the hint at 11.2px, each error at 12.8px with 2px between them, the alert 6px under the hint; the legend as the label with 6px under it. It imports only what existed before `labelTreatment`, and passed on that code. Verified against the bug: with the default switched to the plain label, the class and paint cases fail |
| `@shared/ui`     | `tests/field-plain.browser.test.tsx` | `Field` at `labelTreatment="plain"`: the label's computed font size, weight, colour, line height, tracking, transform and family equal a `Label`'s beside it (14.4px, 500, the ink, no transform), and its size and transform differ from a default label's; the wrapper, hint, alert and error lines carry the default's classes and the same `aria-describedby` order and `aria-invalid`; with no hint, the alert sits 6px under the control and an error is 12.8px. Verified against the bug: with the plain class gone the first case fails, and with the plain look also on the hint the second does. `form.browser.test.tsx` holds a hidden label under both treatments (red with `sr-only` dropped for `plain`). Leaves `plain-beside-default.png` in the gitignored `__screenshots__/` beside the file |
| `@shared/ui`     | `tests/otp-input.browser.test.tsx` | `OtpInput`: the six boxes fit a 212px column at a 320px viewport, a 300px column at 390 and a full 320px one with no overflow, and in a 400px column are 48px squares 8px apart from the left edge; in a 318px column they stay 48px with 6px gaps, in a 260px column they are 40px wide (Musubi's touch floor) with 4px gaps, and in a 212px column 32px; every box stays 48px tall. An empty box's edge reads at 3:1 or more against its fill and the sheet around it on Musubi's light and dark grounds. Chrome's accessibility tree names a labelled group from its label and box N "<label> Digit N" whether or not it holds a digit, and gives an `error` box `invalid`, the caller's description and a `--ui-danger` border. Box 1 takes focus one task after `autofocus` or an error even when the boxes mount disabled (by `disabled` or by `verifying`) and are enabled in the same run, inside a Kobalte `Dialog` with a close button first, inside a `Modal`, and after a step switch inside an open dialog; without `autofocus` and with any status but `error`, focus stays put. Typing over a digit replaces it; Backspace, Delete and a cut remove one and shift the rest left, and Backspace on the first empty box removes the digit before it and moves there; typing the digit a box already holds, or a letter, leaves every box as the value says; arrow keys move one box and stop at the first empty box; a click past the first empty box lands on it and Tab leaves the group from there; a whole-code fill or a scripted `input` is taken whole. Focus draws the 2px `--ui-focus` ring 2px off the ground and no outline, and in a contrast theme a solid 2px outline on the focused box only |
| `@shared/ui`     | `tests/button-ghost-danger-hover.browser.test.tsx` | `Button` `ghostDanger` at `default`, `sm` and `icon` with a real pointer on it: ink is `--ui-ink-secondary` at rest and `--ui-danger` on hover, and the hovered background stays transparent. Verified against the bug: with the old hover fill the background read `rgb(236, 236, 241)` and all three failed. Transitions are finished before each read |
| `@shared/ui`     | `tests/skeleton.browser.test.tsx` | `Skeleton`: it runs the theme's `--animate-pulse` (name `pulse`, 2s, endless, the token's curve, compared against a probe styled `animation: var(--animate-pulse)`), fades to half strength at 1s, follows a host that redefines `--animate-pulse` (4s, `linear`), and with `prefers-reduced-motion: reduce` emulated computes `animation-name: none`, has no animations and stands at full opacity — this tier's stylesheet has no `*` reduced-motion switch, so only the component's `motion-safe:` prefix can pass it. Every `standsFor` value paints `--ui-surface-sunk` (not `--ui-surface`) with no edge, and under forced-colours emulation, inside a host whose own text colour is near-white, draws a solid edge in the theme's `CanvasText`, not `Canvas` and not the host's colour; each takes its own radius token, `field` and `control` their role tokens, under a host that gives all six tokens different values; a missing, unknown or `constructor` value takes `row`'s. `width={48}` `height={14}` is 192 × 56px and doubles under `--spacing: 0.5rem`; no width fills the 400px host; a width or height of 0 draws 0px; a `NaN`, negative or infinite width beside a 40px pill in a 288px flex row fills the 236px the row leaves with nothing to scroll, and such a height is 16px; a 24rem line in a 288px column is 288px with nothing to scroll; a 10 × 10 pill beside a full-width line in a crowded 288px row stays 40 × 40. Chrome's accessibility node for the block is ignored for `ariaHiddenElement`; it has no role and no children, a caller's `mt-2` reaches it, and a caller's `w-10` or `h-2` changes neither its numeric size nor its full width. Verified against the bug: with `animate-pulse` removed or pointed at an undefined keyframe the three motion cases fail; without `motion-safe:` the reduced-motion case; with the pulse written out as an arbitrary value the redefined-token case; with `--ui-surface` the six fill cases; without the forced-colours edge, with the edge but the repaint turned off (`forced-color-adjust: none`), or with that and a `currentColor` fill in the edge's place, the six contrast-theme cases; with `field` and `control` on sized steps their two corner cases; with a bare index for the corner the three unknown-value cases; with `0.25rem` written in place of `--spacing` the spacing case; with a size of 0 refused the zero case; without the size guard all six refused-size cases; with the full width as a class rather than inline the caller-class case; without `max-w-full` the column case; without `shrink-0` the pill case and the three refused-width cases; without `aria-hidden` the accessibility case |
| `@shared/ui`     | `tests/badge.browser.test.tsx`, `tests/badge-default.browser.test.tsx` | `Badge`'s weight: every variant in both treatments, drawn twice side by side, sets its label at 600 where no `--ui-weight-title` is set and at 500 inside a wrapper that sets the token to 500. With no token set, every computed style each variant in each treatment carries beyond a plain `div`, at rest, matches the committed snapshot, written by the code before the token existed; the badges carry no text, so no size in it comes from a platform font. That snapshot is how pulse draws its badges, so a `-u` that rewrites it needs the owner's approval. Verified against the bug: with `font-medium` in place of `font-ui-title`, or a fallback of 500, every case fails; with `font-semibold` back, or the alias in a plain (not `inline`) `@theme`, the wrapper case fails. Leaves `weight-unset-and-500.png` in the gitignored `__screenshots__/` beside the file |
| `@cire/host`     | `tests/components/ModuleSidebar.keyboard.browser.test.tsx` | A locked nav row's card, from the keyboard alone, on the rail at 1200px and in the sheet at 375px: Enter moves focus to a named, outlined **Upgrade to Gold**; Shift+Tab returns to the row with the card open, Tab goes back in, and Tab from the card's last button reaches the next row and closes it; an owner's **Download as CSV** follows the upgrade; Escape returns to the row and, in the sheet, leaves the sheet open; the card's last button leads to the next row in the sheet as well, past the sheet's paused focus trap; the purchase dialog opens with focus on Cancel, outside anything the closing sheet marked `aria-hidden` at that moment, and Escape or Cancel hands focus back to the row, or to the sheet's trigger; a card a resting pointer opened stays once the keyboard has gone into it, and closing a preview moves no focus — verified against the bug: the nine walking the card fail on the hover card, the `aria-hidden` check fails with the dialog mounted in place, and the preview check fails without the close-focus guard |
| `@cire/host`     | `tests/components/ImageCropModal.browser.test.tsx` | The crop editor with real pointer, wheel and touch input (CDP) on an 800×400 picture at 1280×900: dragging the crop box calls neither `getBoundingClientRect` nor `getComputedStyle`, refused moves included; after one wheel notch in, and after one out, each 200px left of the image's centre so the image moves as well as resizes, a drag past the image's right edge stops within one 4px move of the zoomed image's edge, and a 1:1 shape chosen after the zoom spans the zoomed image's height inside its edges; with the modal's entry animation paused at its starting scale, the box opens spanning the image's height and a saved crop saves back within 0.003 of itself; for a picture the page already holds (`complete` before anything yields) the box opens over the image once cropperjs has placed it, and moves; a two-finger twist zooms the image without tilting it; Chrome's accessibility tree holds no `grid` and leaves out the shade, guide grid and crosshair; every window `resize` listener added is removed on close. Writes `cire/host/.vitest/attachments/image-crop/{zoomed-in-refused,zoomed-out-refused,opened-mid-animation,held-image}.png` — verified against the bug: the held-picture case fails with the box opened from `$ready`, the two zoom cases with the `transform` listener removed or reading the matrix before cropperjs applies it, the twist case with `rotatable` back on the image, the overlay case with any one overlay's `aria-hidden` removed, and the close case with the `resize` listener left in place |
| `@cire/host`     | `tests/components/StatusMark.browser.test.tsx` | A reply's glyph sits in the middle of its circle as painted: each reply at its three sizes (16px inline, 20px stacked, 14px dot) at four sub-pixel offsets is screenshotted at 1×, and the glyph's ink centre, weighted by how far each pixel is from the circle's fill, lands within 0.3px of the circle's, weighted by how far each is from the page. Verified against the bug: with the question mark at its box's centre, every Maybe fails 0.44 to 0.71px high. Leaves `<tone>-<offset>.png` in `__screenshots__/` |
| `@cire/host`, `@cire/vendor` | `tests/styles/pill-tokens.browser.test.tsx` | Each portal's own stylesheet sets the two tokens `@cire/ui`'s `Button` reads: a small pill is 28px and a quiet one sits on the surface at 30%, in light and dark. Verified against the bug: with the two token lines gone from the stylesheet, both cases fail |
| `@cire/invites`  | `tests/styles/no-glass.browser.test.tsx` | An element wearing every `GLASS_FILL` class paints none of them under the guest site's stylesheet: no backdrop filter, no fill, no shadow. Verified against the bug: with the `@source not` line for `lib/glass.ts` gone, it fails |
| `@cire/invites`  | `tests/components/gift-rail.browser.test.tsx` | The gift page's sticky rail stands down once the closed answer (`data-gift-closed`) is on the page, leaving the closed page's own pill as its one way back |
| `@cire/host`     | `tests/components/soft-shapes.browser.test.tsx` | The portal's corners and field heights as computed, on the RSVP page, the budget, the registry's gift list and the co-host form, loaded with `src/styles/global.css`, at 390 and 1280px (light and dark, the co-host form in light) (`cire/host/DESIGN.md` §4, One form-field height): the search box, and at 390 the sort select, is a filter — 28px with a 14px corner, at least half its height, so a pill — and so are the vendor directory's Category, Keyword and Location and the seating chart's Event select, with Clear filters, Print and Download seating CSV beside them 28px; at 390px every filter and those three buttons are 28px again under a test `@font-face` that gives whichever of Arial, Helvetica, Liberation Sans or DejaVu Sans the machine has a 2em line, forced onto every field and button, after the case checks the face loaded; every form field — the reply editor's status select, the budget's total, add form, money cell, payment fields and price per head, the registry's add form, inline editor and shop link, and the co-host handle — is 34px with a 14px corner, short of a pill; the reply editor's textarea is 14px and less than half its height; the editor, nested in the list's frame, is 6px; "Save reply" has a corner of at least half its height and over 16px, a pill; Add item, Add payment, the total's Save and Cancel, Find pictures and Add host, each in a row with a field, are 34px. Verified against the bug: the four RSVP cases fail on the old 4px scale and with `--ui-radius-control` mapped to the 6px step; all fail with `--ui-radius-field` mapped to the 6px step; with the fields at `md` instead of `form`, every case fails on its first field (`status`, `total`, `gift` and `handle` 36, expected 34), and with `Button`'s `form` size off a button beside one does. With the directory's and the seating chart's filters at their old size, both filter cases fail, the directory with all four of its controls off 28px. The filters hold 28px under the tall line because `@shared/ui`'s `Select` and `Input` have fixed heights (`tests/control.browser.test.tsx` there holds them under a 2em line); before they had, the tall-line case failed with the sort select at 39px. Leaves `rsvp-bar-*`, `rsvp-editor-*`, `budget-top-*`, `budget-fields-*`, `registry-add-*`, `registry-edit-*`, `hosts-add-*`, `directory-filters-*`, `seating-filter-*` and `*-tall-line-390` screenshots in the gitignored `__screenshots__/` beside the file |
| `@cire/host`     | `tests/styles/checkboxes.browser.test.tsx` | Native checkboxes and radios under `src/styles/global.css`, light and dark (`cire/host/DESIGN.md` §4, Checkboxes and radios): an unchecked one has `appearance: none`, a transparent background and a 1px `--ui-hairline-strong` edge, a radio's corner 50%; a checked one keeps `appearance: auto`; checked and unchecked are the same size — 13px bare, 16px with `h-4 w-4` — and ticking moves the box neither in a flex row nor in a line of text. Verified against the bug: without the base-layer rule both cases fail on the first unchecked box (`appearance: auto`, no edge). Leaves `boxes-{light,dark}.png` in the gitignored `__screenshots__/` beside the file. And `@shared/ui`'s `Checkbox` and `RadioGroup` with `box="native"` beside bare inputs, light and dark: unticked, ticked, disabled and a radio each draw what the rule draws on the bare input — appearance, size, edge, corner, fill, opacity and, unticked, the fade; and a consent row's label, description and note read at 4.5:1 or more on the page and a card |
| `@cire/vendor`   | `tests/components/soft-shapes.browser.test.tsx` | The vendor dashboard's corners as computed: `VendorApp` signed in, inside `@container/frame` as `index.astro` renders it, with `src/styles/global.css`, the listing editor open, at 390×844 and 1440×900 in light and dark. "Save listing" and "← All organisations" are pills, a corner of at least half the height and over 16px; every text field and select in the listing editor is 34px at 14px, short of a pill (host §4, One form-field height), and the description textarea 14px; the editor card is 16px; the listing's status chip is a pill; every category checkbox is the browser's own box, 13px, unticked at a 2px corner with `appearance: none` and ticked with `appearance: auto`; `data-theme` is the case's theme. Verified against the bug: with `--ui-radius-field` mapped to the pill, all four fail (`expected '999px' to be '14px'`); with `--ui-radius-control` at 14px, "Save listing" fails (`expected 14 to be greater than or equal to 18.84375`); at 16px, the 31px back button fails (`expected 16 to be greater than 16`). With the fields at `md` instead of `form`, all four fail with nine fields off 34px. Writes `e2e-artifacts/cire-soft-shapes/vendor/dashboard-{390,1440}-{light,dark}.png`, which a later `bun run test:e2e` deletes with the rest of `e2e-artifacts/` |
| `@cire/ui`       | `tests/prose-link.browser.test.tsx` | `proseLinkClass` inside a sentence, against cire's two ramps (`tests/test-support/tailwind.css`): a long link in a 10rem paragraph breaks across two or more line boxes; it is underlined at rest at 2px; it takes the sentence's type size and weight; Tab gives a 2px ring 2px out in `--ui-focus` whose transition names no `outline`; accent paints `--ui-accent-ink` and muted `--ui-ink-secondary`, each at 4.5:1 or more on the ground and the surface in both ramps; muted brightens to `--ui-ink` under the pointer and accent does not change. Verified against the bug: with `buttonClass({ variant: "link" })` and `subtle` in its place, the wrap, underline and type-size cases fail in both tones |
| `@cire/ui`       | `tests/portal-pills.browser.test.tsx` | `Button` in the portals' one pill language, with the portals' two tokens set and without: a small pill is 28px with them and keeps its padded 31px without; `form` is 34px under a normal and a 2em line, with md's type (a field's own padding); every sizing table holds `form` and `icon`; an icon button is a 28px circle; every boxed pill but `primary` sits on the surface at 30% with the tokens and is clear without; a chosen `glass` pill wears the strip's glass, readable gold at 4.5:1 and medium weight while the rest are normal, keeps every width when the choice moves, is named and found as text once, rests on the hairline and the secondary ink and goes halfway under the pointer with the strip's colour, and keeps a 1px outline in a contrast theme; an open `quiet` button holds its gold edge; a `bar` icon button rests on the ground in a hairline, lifts the ground to the surface at 60% with the body ink and a gold edge under the pointer, and stands on the raised surface in the body ink and its hairline while open, the pointer on it or not, its ink at 4.5:1 in each look on both ramps; `choice` and `glass` hover on `--dur-fast`, and a chosen one (`aria-pressed` or `aria-checked`) moves each colour and its shadow on `--dur-base` with `--ease-in-out` and its `scale` on `--dur-fast` with `--ease-out`; `bar` hovers and opens on `--dur-fast` with no outline in its transition |
| `@cire/ui`       | `tests/dietary-presets.browser.test.tsx` | The dietary pills: a ticked pill's gold edge, 2px ring, no wash and readable gold word at 4.5:1 on the portals' two ramps and the marketing site's ground; an unticked one's halfway edge, word and 1px ring under the pointer; the house outline 2px off a focused pill with no ring; 4px of room in the phone's track at its top, bottom and both ends, its first band in view; a hover on the fast step and the house curve and a tick on the base step; a locked picker faded, not-allowed and deaf to the pointer; a band's label and the organiser's empty trigger words secondary, a chosen summary in the field's ink, the trigger 34px |
| `@cire/waves`    | `tests/distortion.browser.test.tsx` | The Solid wrapper round the vendored Distortion Waves controller, one test per way it can fail: once idle with WebGL 2 present (asserted), one controller canvas in the root, and on unmount the canvas gone and its context lost; `revealed` at mount starts on the second view with the first `inert` and `aria-hidden`; a flip runs to the second view and back, `onFinish` once each way; reduced motion is the crossfade with no canvas shown; every shader failing to compile at the press is caught and becomes the crossfade, then and on the next flip |
| `@cire/waves`    | `tests/gilded.browser.test.ts` | The Gilded wave over a fixed frame, one test per way it can fail: with no `startViewTransition` the frame fades on the panel-swap step (200 ms, the fallback where `--dur-slow` is not defined); a transition whose `ready` rejects (a duplicate name) still swaps and leaves no class, variable or name behind; with no WebGL 2, and with a shader that does not compile, the transition runs held with its mask and no canvas; reduced motion fades and starts no transition; another View Transition skipping it clears its class, variables and names; held at 0.45, the mask's circle sits on the source and its opaque and clear stops are the front's radius less and plus the feather, from the same function the overlay draws with. Screenshot to `__screenshots__/` |
| `@cire/ui`       | `tests/round.browser.test.tsx` | `Button variant="round"` against cire's two ramps: the fill paints `--ui-surface`, opaque, with a transparent edge; the glyph clears 4.5:1 on it; `sm`, `md`, `icon` and `lg` are 28, 32, 32 and 44px squares with a corner of at least half the side; the `lg` glyph is `--ui-text-lg`; under the pointer the fill stays and the glyph turns `--ui-ink`; Tab gives a 2px `--ui-focus` ring that is not transitioned. Verified against the bug: with no `round` in the variant map, eight of the eleven cases fail (all but the ring, the 32px `icon` box, which `icon` already draws, and the light glyph ratio) |
| `@cire/ui`       | `tests/choice.browser.test.tsx` | `Button variant="choice"` against cire's two ramps: locked with `aria-disabled`, a chosen and an unchosen answer both compute opacity 1, a click on the chosen one never reaches its handler, and hovering a locked one changes neither edge, ink nor ring; `disabled` still fades it to 0.4; the chosen answer's edge differs from the unchosen one's and only it wears a ring; while the pointer rests on an unchosen answer the chosen ring is 2px and the hovered one's 1px, for a toggle and a radio; under the pointer an unchosen answer's edge sits 30–70% of the way from rest to chosen and gains a ring fainter than the chosen one's; every word, hovered included, clears 4.5:1; a chosen radio (`aria-checked`) keeps its look under the pointer; the transition names `box-shadow` and no outline, and a hover runs on `--dur-fast`; and a caller's plain `hover:` class still wins. Verified against the bug: on the variant before this change the lock, halfway and motion cases fail, with the chosen ring at `ring-1` the width case fails (`expected 1 to be 2`), and with the hover gate written `base:` first the caller's class loses |
| `@cire/ui`       | `tests/press.browser.test.tsx` | `Button`'s press, with real input (`pressPointer`, `holdKey`): under a held pointer, a held Space and a held Enter it scales to 0.97 on `--dur-fast` and `--ease-out` and returns to `none` once let go; every variant presses, and so does an `<a>` wearing `buttonClass`; a chosen `choice` or `glass` presses on the fast clock; a caller's `scale-100` holds it at 1, and a caller's `translate-x-1` or `[transform:…]` stays while it scales. Enter lets go on its own keyup (not another key's), when its click moves focus or disables the button, when the window loses focus, and when something it sits in stops the keyup; a caller's `onKeyDown` that prevents Enter's default stops the press, and a caller's handler still runs in plain and bound form; a repeated Enter, and a button removed mid-hold, leave no `keyup` or `blur` listener on the document, the window or the button. No scale and no `scale` transition while `disabled` (with `pointer-events: auto`), `aria-disabled` or `aria-busy` under each input that reaches it, or under `prefers-reduced-motion: reduce`, each with the input shown to arrive. Verified against the bug: without the re-entry guard, without any one of the three `removeEventListener` calls, or with the document remove's capture flag off, the listener case fails; with the guards written `base:` first the caller's `scale-100` case fails; with `transform` in place of `scale` every pressing case fails (2026-12-02). Leaves `pointer-held.png`, `variant-<variant>.png`, `space-held.png`, `enter-held.png` and `unavailable-<state>-<input>.png` in the gitignored `__screenshots__/` beside the file |
| `@cire/ui`       | `tests/outline.browser.test.tsx` | `Button variant="outline"` against cire's two ramps, on the page, a card of each fill (`wash`, `well`, `opaque`) and the raised surface: its word clears 4.5:1 at rest and under the pointer; under the pointer its background does not change, and its edge paints the full `--ui-accent`. Verified against the bug: with the old `hover:bg-ui-accent-soft` wash the two no-wash cases fail and four light-ramp word cases fail — 3.90:1 on the page, 3.98 on a wash card, 3.65 on a well card, 4.25 on an opaque card |
| `@cire/ui`       | `tests/file-input.browser.test.tsx` | `FileInput` in both ramps: the button's computed paint read from `::file-selector-button` differs from the input's (so the reads are the button's); the input 34px tall, the button with 20px sides, a 1px edge, no fill, a pill corner and the input's type size; under the pointer the edge changes and the cursor is a pointer, while a disabled picker keeps its edge, shows `not-allowed` and is at 40%; keyboard focus draws a 2px outline 2px off on the input; the button's word and the file name at 4.5:1 or more on the page and the three card fills, light and dark. Verified against the bug: with `FILE_BUTTON` off the input, 3 fail; with the hover and cursor ungated by `enabled:`, the disabled case fails |
| `@cire/host`     | `tests/components/LinkPill.browser.test.tsx` | `LinkPill` with the portal's stylesheet: in a 40rem row each pill is 28px tall with a corner of at least 14px, word and mark side by side; in a 12rem row Website and Instagram are 28px circles whose word is hidden and whose names stay whole, "(opens in a new tab)" included, while the unmarked "Link" keeps its word and is named "Link to the shop page for Napkins (opens in a new tab)"; under the pointer its gold word clears 4.5:1 on the page and on a card in both themes. Verified against the bug: with `outline`'s gold wash on hover the two light cases fail, at 3.90:1 on the page and 3.98:1 on a card |
| `@cire/host`     | `tests/styles/scroll-gutter.browser.test.tsx` | The root's scrollbar gutter under `src/styles/global.css` ([[cire-host-portal-layout]] §The root's scrollbar gutter): `<html>` computes `scrollbar-gutter: stable`; every `html` rule with an important `padding-right` sits inside `@supports (scrollbar-gutter: stable)`; and with `innerWidth` stubbed 15px over the root's `clientWidth`, opening and closing a modal `DropdownMenu` and a `@shared/ui` `Dialog` leaves the body's width and an in-flow right-aligned trigger where they were, while the lock still sets `overflow: hidden` |
| `@cire/vendor`   | `tests/components/notice-link.browser.test.tsx` | The claim page's link inside its `warn` `Notice`, with the portal's stylesheet: in the readable gold (`proseLinkClass`), its words clear 4.5:1 on the warning's tint in light and dark |

Six of these were verified against the bug rather than merely written green.
The #203 test fails when the popover is put back at `z-90`. The
`PreviewInviteButton` test fails when its label is put back to
`hidden @2xl/frame:inline`, the exact class pair that left the invite preview
with no entry point on a phone — the failure is the narrow-width case, which is
the one a class-string assertion in the fast tier cannot distinguish. The
`InvitePage` toast test fails when the `<Toaster>` is put back inside the events
section: on the first-visit path it reports the section itself as the toast's
containing block, which is precisely why the toast was painting behind the RSVP
sheet. The `MapPreview` file fails with `truncate` put back on the venue
address. And the `DetailsPanel` file fails against each revert it guards: the
timezone line back at `text-text-muted/80` or the swatch ring back at
`border-border` on all five presets; `--color-border-strong` back at the static
evergreen value on fog, chapel and garden; `min-h-11` off Open in maps; the
calendar menu without its flip, or without `preventDefault` on its keys, or
opening on its first item after a click; the
menu's placement preferring above, pinned to the left gutter, or unclamped at
the right; a chosen calendar leaving focus where it was; the text actions back
on the hover-only `link` variant; no focus move after "Show it here"; the
switch-off's double-tap guard removed, or its focus move; `min-h-11` off the
placeholder's buttons.

_Measured 2026-10-20 — each revert applied to the working tree, then `VITEST_BROWSER_EXECUTABLE_PATH=/opt/pw-browsers/chromium-1194/chrome-linux/chrome bunx --bun vitest run --project browser tests/components/{MapPreview,DetailsPanel}.browser.test.tsx` in `cire/invites`: `truncate` 9 failed / 5 passed; the `/80` ink and the `border-border` ring together 10 failed / 14 passed; the static boundary 3 failed (fog, chapel, garden); `min-h-11` off and the flip removed 2 failed; `preventDefault` removed 1 failed (5 keys unclaimed)_

_Measured 2026-10-20 — the same command with `-t`, one revert at a time: `fitsBelow` forced false, `!fitsBelow || above >= MARGIN`, and `Math.min(MARGIN, maxLeft)` each 1 failed (B11, below); the right clamp removed 1 failed (B11, right edge); the items back on `dismiss` 1 failed (B9); the `link` variant 1 failed (B10); the wrapper's `focus()` removed 1 failed (B8); the guard's early return removed, or `shownAt` never set, 1 failed (B13); the wrapper's `focus()` after a withdrawal removed 1 failed (B14); `min-h-11` off the placeholder 1 failed (B12)_

_Measured 2026-10-21 — `LinkMenu`'s `toggle` forced to `show("first")`, then `VITEST_BROWSER_EXECUTABLE_PATH=/opt/pw-browsers/chromium bunx --bun vitest run --project browser tests/components/DetailsPanel.browser.test.tsx -t "opens on the menu itself"` in `cire/invites`: 1 failed. The items' `focus-visible:` fill put back to `focus:` passes it, since after a click no item holds focus; the drift guard in `gold-fill-label.test.ts` pins that class list._

The `InviteHeader` file fails when classic's hero scrim is given back its old
bottom padding, `py-[max(1.5rem,…)]`: a long title then runs to 24px above the
hero's edge, and the cue, whose top sits 30px up, overlaps it by 6px. It also fails with the
drift keyframes moved from `transform` to `translate`, which is what keeps its
reduced-motion `transform: none` assertion from passing vacuously.

_Measured 2026-10-02 — classic's scrim padding put back to
`py-[max(1.5rem,env(safe-area-inset-top))]`, then
`bunx --bun vitest run --project browser tests/designs/InviteHeader.browser.test.tsx`
from `cire/invites`: 2 failed / 14 passed, reporting `expected 1878.734375 to be
greater than or equal to 1884.734375` at 390px. Separately, the drift written
as `translate: 0 6px`: 2 failed / 14 passed, `expected +0 to be close to 6`_

Each of the three things that keep the consent prompt open has a test that
fails without it: `closedby="none"`, the refused `cancel`, and the reopen
after a forced close.

_Measured 2026-10-07 — from `cire/invites`, one change at a time.
`closedby="none"` removed: `bunx --bun vitest run --project browser
tests/components/consent/ConsentBanner.browser.test.tsx` 1 failed / 14 passed
(the Escape test counts a `cancel`). The `onCancel` refusal removed:
`bunx --bun vitest run --project unit tests/components/consent/ConsentBanner.test.tsx`
1 failed / 40 passed. `onClose` made a no-op: the browser file 1 failed / 14
passed (the forced-close test)_

The legal pages' banner tests fail against the `fixed` banner the branch
replaced, and the Tab test fails on its own when the scroll padding is
dropped.

_Measured 2026-10-07 — same browser file, `-t "legal pages"`: with the banner
`fixed` and no padding, 3 failed / 2 passed (`expected 544 to be less than or
equal to 303.171875` at 320px); `sticky` with the padding removed, 1 failed /
4 passed_

The event sheet's sideways check fails with the clip on the panels' wrapper
removed: the sliding form carries its full-bleed action bar past the
scrollport's edge, by the slide's offset. Only the details-to-form direction
can show it; the other overflows toward the start, which never scrolls.

_Measured 2026-10-08 — `"overflow-x-clip"` dropped from `EventSheet.tsx`, then
`bunx --bun vitest run --project browser tests/components/EventSheet.browser.test.tsx -t "slides the form in"`
from `cire/invites`: 1 failed, `expected 436 to be less than or equal to 412`
at 414px_

`Modal`'s endless-animation test fails against a close that waits on every
running animation: the dialog never closes.

_Measured 2026-10-08 — `closeWhenAnimationsFinish` without its endless-animation
filter, then `bun run --cwd shared/ui test:browser -- -t "endless animation"`:
1 failed / 74 skipped, `Error: dialog never closed`_

The `EventCard` pair exists because of a **two-PR miss**. The RSVP
confirmation's fill was reported as reverting twice in a row while every test in
the repo stayed green, because every assertion about it was class-presence in
happy-dom — the fill's whole job is a painted colour a second later, and nothing
measured that. Note also what the browser tier does NOT relieve you of: the
`elementFromPoint` trick used elsewhere on this page is useless against a
`@shared/toast` container, which is deliberately `pointer-events: none` and so
hit-tests as transparent even when painted perfectly. Assert the mechanism
(containing block, stacking context, computed `z-index`) in that case, not the
hit test.

No test times the RSVP table's layout. The table draws only the replies near
the screen, about 20 rows, so a timing would measure that window, not the
table. The figures below are for the table drawn whole, from an opt-in bench that
asserted nothing about the numbers, since layout time varies by machine. They
are for the component alone on Solid's development build — a ratio between the
arms, not what a keystroke costs in the portal. On a 900-row list (three events
of 300, all drawn at once, the fixture of that date) the forced layout after a
narrowing keystroke falls from **about 0.9ms to 0.2ms** with fixed layout, and
after clearing the search from **about 28.8ms to 27.1ms**.

_Measured 2026-09-25, on the table drawn whole — the opt-in bench then at the
foot of `cire/host/tests/components/RsvpView.layout.browser.test.tsx`, each arm
an injected stylesheet rule, three runs each on the component before and after
the change, medians, headless Chromium on an Apple-silicon Mac_

A third arm kept fixed layout and turned the pinned head row and Guest column
back to static. The pair times layout only: on the 900-row event pinning adds
**about 0.6ms** to the **30ms** forced layout after clearing the search, and
nothing measurable to a narrowing keystroke (0.2ms either way). What pinning
costs after layout — every scrolled frame — a layout timing cannot see; the
figures below it come from a one-off probe. The fixed arm on that event
measures the same as before the page showed one event at a time: 30.6ms after
clearing, against 30.3–31.4ms.

_Measured 2026-10-21, on the table drawn whole — the same bench, three runs,
medians (fixed 30.6 / 30.6 / 30.6ms, sticky off 30.8 / 29.9 / 30.0ms); the
before figures from the base commit's file with its payload set to one
`eventPayload("evt_ceremony", "Ceremony", guestList(900), 0)`, three runs;
headless Chromium on an Apple-silicon Mac_

Scrolling the 900-row event's box with touch gestures, pinning every Guest cell
takes **about 400ms** of main-thread task time where the unpinned table takes
**about 70ms** over the same 2.6 seconds of scrolling at 414px. At 4× and 6× CPU
throttling the pinned cells take **620–930ms** against **45–140ms**, and the
frames hold: a 95th-percentile frame gap of 10.7–12.5ms against 10.1–10.5ms,
with one frame of 34ms in eight runs. Clearing a search, which puts all 900
rows back, takes **342ms** to the next frame against **310ms** at 4×. Hence the
RSVP table pins its Guest column only while its panel is too narrow for every
column ([[cire-rsvp-table]]). At 1280px, where only the five head cells stay
pinned, the same gestures take **58–67ms** against **37–42ms** with nothing
pinned, and 120 frames of scripted scrolling take **17.5–17.9ms** against
**19–21ms**.

_Measured 2026-10-21 — a one-off probe, not kept in the repository, beside the
layout test file: the 900-row event in a `@container/panel` frame, 900 pinned against
none (`th, td { position: static !important }`); three
`Input.synthesizeScrollGesture` touch gestures (1500px down, 300px across,
1500px down) over CDP, `Performance.getMetrics` `TaskDuration` before and
after, `requestAnimationFrame` gaps throughout, `Emulation.setCPUThrottlingRate`
for the throttled runs; 120 frames of `scrollTop` and `scrollLeft` set from
script for the scripted figures; six alternating search steps timed from the
input event to the frame after it; two runs each, headless Chromium on an
Apple-silicon Mac_

**Three timing rules this tier learned the hard way**:

- **An assertion that can only fail LATE belongs in `vi.waitFor`, not behind a
  sleep.** The RSVP fill's end state is permanent, so waiting longer can never
  overshoot it, while a sleep sized to `SAVED_DWELL_MS + SWEEP_DURATION_MS` has
  only its slack to absorb one long task and otherwise samples the sweep
  mid-travel. Pass an explicit `timeout` — the 1000ms default is shorter than the
  ~1400ms choreography it has to outlast. An assertion that must hold EARLY (a
  ceiling: "the fill is still 0 while the sheet is up") gets anchored to the
  state that defines the window instead — the sheet's label flipping to "Saved" —
  because a stall would otherwise let the dwell fire first and quietly make the
  assertion vacuous.
- **To sample a transition mid-flight, drive it, don't race it.**
  `fill.getAnimations()[0]`, then `pause()` and set `currentTime`. A
  `wait(duration / 2)` is the one assertion shape here with a hard _upper_ bound,
  and it was guarding the silently-failing mechanism (Tailwind v4's `scale-*`
  writes the standalone `scale` property, so a `transition-transform` that
  stopped listing `scale` animates nothing). A flaky test protecting a silent
  failure is the worst combination — it gets skipped rather than fixed. Assert
  `transitionDuration` first, so a clamped transition fails on its cause rather
  than as a confusing `scale === 1`.
- **Bound a transition by the engine's own clock, never by a frame count or a
  span of wall time.** A loaded runner draws fewer frames, and late, so "at rest
  by the third frame" or "read for the duration plus 100ms" fails there with
  nothing wrong. Read frames until `el.getAnimations()` is empty, then a few
  more; bound what the stylesheet controls with the transition's own
  `effect.getComputedTiming().endTime`, delay included, which no runner can
  stretch. The reduced-motion case in `cire/host`'s
  `unsaved-bar.browser.test.tsx` does both.

A wait for a lazy chunk's first arrival is the exception to the first rule's
explicit `timeout`: it awaits the chunk's import inside the test or a hook,
under that test's or hook's own budget (15 or 30 seconds in this tier), rather
than under a `waitFor` timeout, since a cold transform on CI can outlast any
`waitFor` budget picked from a local run. [[testing-patterns#A `lazy()` component's first render in a test]]
gives both forms.

## Driving the whole app by hand

This tier proves a component in isolation. The other half — opening the built
app and watching it — has no automated home, and is worth writing down because
the two reveal bugs on the guest invite were both found that way while the whole
suite stayed green: **#296**, where the unlock reveal broke under motion v12 and
guests saw no events after a successful claim, and **#742**, where the reveal
flashed at full brightness before snapping back and then animated a section
whose cards had not arrived.

For a still frame, headless Chrome needs nothing installed:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
  --screenshot=out.png --window-size=1440,900 --hide-scrollbars \
  --virtual-time-budget=15000 "https://invite.cire.localhost/<slug>"
```

Point it at a wedding slug, never the bare host: `src/pages/index.astro` 302s
`/` to `MARKETING_URL`, which falls back to the **live** `cireweddings.com` when
`PUBLIC_MARKETING_URL` is unset — which is what copying `.env.example` gives
you. A screenshot of `/` is a picture of the marketing site, with no error to
say so.

`--virtual-time-budget` fast-forwards timers and `requestAnimationFrame`, so a
lazy scene or a fade-in has finished by the time the frame is taken. Vary
`--window-size` for the phone case (390×844). The same command renders WebGL
through SwiftShader, for a page that draws with it. [[cire-landing]] is screenshot
by its own end-to-end flow instead (`cire-landing-home`), at 390 and 1280 px.

**A still frame cannot see an animation bug.** #742 was a single frame, and a
one-frame flash is invisible both to jsdom and to any assertion made after the
animation has settled. Drive the page with Playwright (see
[Running it locally](#running-it-locally)) and sample `getComputedStyle` on
every `requestAnimationFrame`.

Five traps, each of which has cost an hour or more:

| Trap                                                       | What it looks like                                                                                                                       | What to do                                                                                                                                                                                                                |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `astro dev` backgrounds itself under an agent              | The URL 404s seconds after `bun run dev` reported success, while a stray daemon still holds the port                                     | Astro 7 detects the agent environment and portless deregisters the route when its child exits. Run `CLAUDECODE= bun run dev`; clear a stray with `bunx astro dev stop`                                                    |
| `astro dev` never reaches `networkidle`                    | `page.goto` hangs until it times out                                                                                                     | The HMR socket stays open by design — use `waitUntil: "load"`                                                                                                                                                             |
| Below-the-fold islands hydrate on visibility               | The component under test never mounts, and the page reads as broken rather than un-hydrated                                              | Both invite designs mount `InvitePage` and `GiftRegistryTeaserIsland` as `client:visible={{ rootMargin: "600px" }}` (`ConsentBanner` is `client:idle`) — scroll them into view, or assert against the `client:load` header only |
| The claim endpoint allows **5 attempts per minute per IP** | Back-to-back runs 429, and the invite renders "Something went wrong" with no events — identical to the reveal regression you are chasing | `defaultClaimLimiter` in `cire/api/src/app.ts`. Space the runs out before believing a result                                                                                                                              |
| A credentialed stub API echoing `*`                        | `…/registry/mine` silently reads as signed out                                                                                           | A CORS stub for a credentialed fetch must echo the exact origin                                                                                                                                                           |

Anything proved this way that can be pinned belongs back in the tier above:
`InvitePage.browser.test.tsx` covers the first-visit reveal path precisely
because that is where the reveal moves the events section with a `transform`.
