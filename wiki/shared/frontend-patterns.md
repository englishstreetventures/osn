---
title: Frontend Patterns
aliases:
  - UI tokens
  - shared UI
  - Tailwind patterns
  - component patterns
tags:
  - architecture
  - frontend
  - solidjs
  - tailwind
status: current
related:
  - "[[component-library]]"
  - "[[pulse-close-friends]]"
  - "[[pulse]]"
  - "[[testing-patterns]]"
  - "[[browser-tests]]"
  - "[[cire-development]]"
  - "[[cire-invite-designs]]"
  - "[[house-lint-rules]]"
  - "[[dates-and-times]]"
packages:
  - "@cire/host"
  - "@pulse/web"
  - "@shared/ui"
  - "@musubi/social"
  - "@osn/auth-ui"
last-reviewed: 2026-12-31
---

# Frontend Patterns

**The frontends do not use Effect.** Effect is the backend's (every API, the shared packages and `@osn/client`). The Solid apps run on Solid 2 ([[#Solid 2]]); whether they adopt Effect is not yet decided.

## Component Library

UI primitives (Button, Input, Card, Dialog, etc.) live in `@shared/ui` as Zaidan-style components — copy-pasted source backed by UI SDK headless primitives and styled with Tailwind + CVA. See [[component-library]] for the full guide on adding, using, and testing components.

## Shared UI Tokens

Visual treatments that appear in more than one component live in `pulse/web/src/lib/ui.ts` as exported constants. Changing a colour or ring style should be a **single-file edit**.

### Current Tokens

```typescript
CLOSE_FRIEND_RING_CLASS  // green outline on attendees who are close friends
```

### How They Flow

The `RsvpAvatar` component reads the `CLOSE_FRIEND_RING_CLASS` constant and applies it with `clsx()` to the `Avatar` wrapper. Both `RsvpSection` and `RsvpModal` use `RsvpAvatar` — so the entire event-detail page's close-friend affordance updates from one file.

```
lib/ui.ts (CLOSE_FRIEND_RING_CLASS)
  └─ RsvpAvatar (reads constant, applies with clsx() to Avatar wrapper)
       ├─ RsvpSection (uses RsvpAvatar for inline attendee list)
       └─ RsvpModal (uses RsvpAvatar for full attendee grid)
```

### The Rule

When you copy the same Tailwind class list into a second component, do one of these:
1. **Use a Zaidan component** if the pattern is a standard UI primitive (button, card, input) — see [[component-library]]
2. **Lift a token into `lib/ui.ts`** if the pattern is app-specific visual treatment (close-friend ring, status colours)

### Testing

The `RsvpAvatar` test asserts that the constant reaches the DOM, so you can check the link stays intact. A broken import or a renamed constant would drop the visual treatment with no runtime error.

## Shared Auth Components

Sign-in and registration UI lives in `@osn/auth-ui/*` (not in individual apps). These components use Zaidan primitives (Button, Input, Label) internally and receive an injected client prop to stay app-agnostic:

- `<Register />` — registration: email, handle and display name, an emailed link confirmed on the address's device, then a **mandatory** passkey
- `<SignIn />` — passkey-only login (identifier-bound or discoverable). Routes to `<RecoveryLoginForm>` via the "Lost your passkey?" link
- `<RecoveryLoginForm />` — the lost-passkey chooser: a recovery code, an emailed link or an authenticator code ([[passkey-primary]])
- `<StepUpDialog />` — sudo ceremony for sensitive actions (recovery generate, email change, passkey delete)
- `<SessionsView />` — per-device session list + "sign out everywhere else"
- `<PasskeysView />` — passkey rename / remove (step-up gated; a removal asks in the step-up sheet)
- `<RecoveryCodesView />`, `<SecurityEventsBanner />`, `<ChangeEmailForm />`, `<CreateProfileForm />`, `<ProfileOnboarding />`
- `<CheckEmailView />` — the "Check your email" wait after a flow emails a link: the address, the number the page the link opens asks for (when the host passes one), a Resend that unlocks after a wait, "Use a different email". Presentational; the parent sends and polls ([[component-library]])
- `<ConfirmLinkPage />` — the page an emailed link opens: "Confirm this email", the numbers to pick from (the person taps the one the waiting screen shows, which is the confirm), or, for recovery, one field to type it in, and "I didn't ask for this"; then confirmed, cancelled, expired, or an error with Try again. Presentational; the host route reads the link and the numbers and makes the call ([[component-library]])

An app imports these from `@osn/auth-ui/*` and injects clients from `@osn/client`. `@musubi/social` is the one app that does today; its `DESIGN.md` §Auth surfaces lists where each view mounts, and `osn/auth-ui/DESIGN.md` holds the views' design rules.

## Lazy Loading

Route-level components are `lazy()`-loaded in the route table to reduce the initial bundle: `@musubi/social`'s `App.tsx` and `@pulse/web`'s `app.tsx` wrap each page in its own `<Loading>` (`routePage`), so while a page's chunk loads only the page's area is blank. The wrapper carries the lazy page's `preload` (`Object.assign(wrapper, { preload: Page.preload })`): Router 2's intent preloading calls `component.preload()` on hover and focus, and a wrapper without it starts the page's download only after the click. `musubi/social/tests/App.route-preload.dom.test.tsx` focuses a link to each route and waits for its page module. Without a boundary, a lazy component in Solid 2 holds the whole root until its chunk lands, and the shell draws nothing ([[#A read that must not suspend sets `loadingValue`]]). Components with heavy dependencies (like `MapPreview` with Leaflet at ~150KB) dynamic-import their dependencies inside `onSettled` so pages that don't need them never load the chunk.

**A lazy shell needs a frame of its own.** `@musubi/social` draws a frame of the shell's box while the rail's chunk loads (`Reserved` in its `App.tsx`), so a page beside the rail does not paint first and then jump sideways: it calls the lazy component's `preload()` and the shell dialogs' `load()`, shows the frame until both resolve (so no Sign in shows before its dialog can open), and only then renders the component, which by then holds the module and renders at once, so it never suspends. A rejection from either is handled in the same place — the frame stays and says to reload — so a missing chunk never reaches an error boundary or blanks the app. `lazy` keeps no failed load, so the next `preload()` (the other shell's, after a crossing) fetches the chunk again. `musubi/social/DESIGN.md` §Layout has the frame's look.

On a cold desktop load of `/discover` with the rail's chunk held back 400ms, the page's layout shift goes from 0.167 to 0 (phone: 0.058 to 0).

*Measured 2026-11-09 — `vite build` and `vite preview` of `@musubi/social`, Playwright Chromium at 1440×900 and 390×844, the shell chunk's request delayed 400ms by `page.route`, summing buffered `layout-shift` entries.*

**A view that may sit under someone else's `<Loading>` holds its read in signals.** An async read that is still out, read in a render-phase tracking scope (a `Show`'s `when`, a memo, JSX), suspends to the nearest `<Loading>` above it, which may be the host page's: Musubi's Settings puts its lazy Security section under one, so a list read there that suspended would swap the whole tab for Settings' fallback, and the view's own placeholder would never show. `@osn/auth-ui`'s settings panels take their read as a `SettingsRead`, or make their own with `ownRead` (`osn/auth-ui/src/settings-read.ts`), whose value, state and error are plain signals, so nothing they read suspends and a failed read never throws (`osn/auth-ui/DESIGN.md` §6). Musubi's page reads hold their rows in signals too ([[#Page data: one cache, keyed by the session]]); an async memo that must not suspend sets `loadingValue` ([[#A read that must not suspend sets `loadingValue`]]).

**A read keeps its last value when its source goes falsy.** Turning the source off stops the next fetch but does not take back the answer already in hand: `createRead` (`musubi/social/src/lib/read.ts`) returns its last answer while the source is `null`, `undefined` or `false`. `musubi/social`'s `RecoveryCodesPrompt` checks `dismissed()` where it renders as well as in the source, or a dismissed prompt would stay drawn.

**Group dialogs that load together into one dynamic import.** In `@musubi/social`, two `lazy()` dialogs imported from two modules made the bundler split the entry chunk in two and keep client code it otherwise drops. With the shell frames and the dialogs' provider added, the entry closure grew 2.0 KB gzipped that way, and 1.0 KB with both dialogs behind one module (`ShellDialogSet.tsx`).

*Measured 2026-11-09 — `vite build` of `@musubi/social` with and without the split, gzip -9 of every chunk the entry imports statically.*

**Import a lazy module's types with a whole `import type` statement.** Under `verbatimModuleSyntax` an inline specifier (`import { type X } from "./Panel"`) leaves a bare import of the module behind, which pulls the lazy chunk into the eager bundle. In `cire/host`, `ModuleShell.tsx` warms a panel's chunk on hover from `PANEL_LOADERS`, keyed by `module:sub`. A key naming a module or sub that no longer exists raises no error and only loses the warming, so `ModuleShell.test.tsx` checks the sub half, which types cannot reach.

## Solid 2

Every Solid package runs on `solid-js` 2 and `@solidjs/web` 2, with `@solidjs/router` 2, UI SDK (`@ui-sdk/solid`) for `@shared/ui`'s overlays, menus and tabs. `documentation/solid-2.0/MIGRATION.md` in `solidjs/solid` maps each removed API to its replacement (`createResource` to an async memo, `<Suspense>` to `<Loading>`, `<ErrorBoundary>` to `<Errored>`, `onMount` to `onSettled`, `classList` to a `class` object, `splitProps` to `omit`, `batch` gone, `solid-js/web` to `@solidjs/web`). What follows is what that guide leaves out.

### A write shows after the flush

Solid 2 applies a signal or store write on the next microtask flush, not at once. A handler that writes and then reads the same state, measures what the write draws, or focuses it, gets the old value. Call `flush()` from `solid-js` between the two. `cire/host`'s `RsvpView` patches its store with a saved reply, calls `flush()`, and only then reads the event back for the Overview's cache; read before the flush, the event still lacked the reply and the Overview counted one guest attending fewer. `flush()` belongs in an event handler or an async continuation: inside an effect's callback or `onSettled` the flush is already running, and the dev build throws.

Module state written from anywhere and read straight back, such as a theme preference or a busy flag, keeps its value in a plain variable behind a version signal, so a read returns the last write while every computation still tracks the signal: `createSharedSignal` (`musubi/social/src/lib/shared-signal.ts`, with copies in `cire/host` and `cire/invites`; `cire/host`'s also returns an untracked read of the last write).

### A value read at the top of a callback stays at its first value

The body of a `<Show>`, `<Match>` or `<For>` callback, like a component's body, runs once and tracks nothing. A value read there never changes on screen, and the dev build reports `[STRICT_READ_UNTRACKED]`. Read it in JSX, a memo or an effect's compute. Wrapping it in `untrack` hides the report and keeps the old value. Four forms read right and are not:

- **A callback that returns a string.** ``{(words) => ` · ${words()}`}`` is not JSX, so it is read once. Write `{(words) => <> · {words()}</>}`.
- **A helper handed the value.** `{(family) => menuItems(family())}` reads the family once, and so does every `const` the helper works out from it. Hand over the accessor.
- **A handler built from the value.** `onClick={followInApp(link())}` reads the link as the handler is bound. Write `onClick={(e) => followInApp(link())(e)}`.
- **An id a component needs once**, such as a drop zone's. Pass it as a prop of its own from something that does not change, not through a record that does: `cire/host`'s `FloorTable` takes `id` beside `table`. A list whose rows are known by their place takes `<For keyed={false}>`, whose index is a plain number.

An effect's apply gets its values from the compute. A load that asks once whether to read again is not a view: the `hasCached*` checks of `cire/host`'s stale-while-revalidate stores read the last write through `createSharedSignal`'s third function, which tracks nothing. Never draw from it.

To find where a report comes from, run the browser test file with `--reporter=verbose --printConsoleTrace`: the first `src/` line of the trace is the read, and the report's own `at` line is only the nearest component or control-flow tag above it.

### A prop read inside `onSettled` goes through a memo

The compiler turns a conditional prop into a getter, and gives it a memo when the test and a branch are both dynamic, each holding a call or a property read: `checked={open() && mine()}` gets one, `checked={open() && mine}` none. The getter makes that memo each time the prop is read, wherever the reader has an owner. `onSettled` has one and forbids new memos, so in Solid's development build, which the dev server and the tests run, the read throws `[PRIMITIVE_IN_FORBIDDEN_SCOPE]` and the page stops updating. The production build has no such check. A component cannot tell how a caller wrote a prop. So a component makes one `createMemo` of each value prop its `onSettled` needs, in its body, and reads that memo there: `@shared/ui`'s `Checkbox` does. A ref callback refuses a new memo too (`[PRIMITIVE_IN_EFFECT_CALLBACK]`), again in the development build. An effect's apply, and a handler that a person's click sets off, have no owner, so a read there makes no memo and is safe. A handler that `onSettled` itself sets off with `focus()`, `click()` or `dispatchEvent` runs under that owner, and a read there throws too. [value-prop-conditions.browser.test.tsx](../../shared/ui/tests/value-prop-conditions.browser.test.tsx) renders each `@shared/ui` part that does this with such a condition.

### A press that shows a pending state flushes before it hands off

A handler that sets a pending label and then starts something that takes the page away draws nothing unless it flushes first: the page leaves before the next flush. `@cire/ui`'s `createSignInPress` sets "Connecting to Musubi…" on the button and its status line, calls `flush()`, and only then calls `start()`, which sends the page to the sign-in leg (`cire/ui/src/sign-in-press.ts`).

### `refresh()` holds the writes made in its frame

Writes made in the same frame as a `refresh` are held until the refresh lands, so a "Sending…" cleared beside it stays on screen until the read comes back. Start the read again in `onFlush`, in a flush of its own: `createRead`'s `reread` (`musubi/social/src/lib/read.ts`) and `cire/vendor`'s `VendorEnquiryThread` do, and `@cire/ui`'s `SessionOutage` starts its session check the same way.

### A read that must not suspend sets `loadingValue`

An async memo read while its first answer is out suspends to the nearest `<Loading>`; with none above it, it holds the whole root, and so does a `lazy()` component whose chunk has not landed. A memo given `loadingValue: undefined` reads as that value until the first answer, and nothing suspends. `createRead` (`musubi/social/src/lib/read.ts`, copied to `pulse/web/src/lib/read.ts`) is built on one: it never suspends, keeps a failure as a value rather than throwing it, and keeps the last answer while it reads again, so each page draws its own placeholder, error line and pending cue. Its source goes through a memo first, so a source that re-runs to the same value (`===`) reads nothing; an object source built afresh on each run still reads again. A failure keeps the last value only when that value answered the same source (the same value, or a plain object with the same fields); a failed read for a new source returns no value, so a page never draws one key's rows under another.

**A page draws one state from its read.** Each `@pulse/web` page that reads through `createRead` works out one answer in a single function and draws one line for it: the loading line only while there is no value for the page yet, the failure line when the read failed and is not out, otherwise the list or the page. Explore and Calendar keep their list on screen through a reread, with `aria-busy="true"` on its wrapper. Write the condition as that function, not as a `Show` whose `when` is `a() && b()`: such a `Show` did not switch while a read was pending, in a test where the same condition written as one function did.

**Compare an answer with the newest address through `latest()`.** While a read is pending, the writes that started it are held, so `params.id` still reads the old id and the old answer looks like the current page. Pulse's event, series and venue pages draw their value only when its id (the venue's handles) equals `latest(() => params.id)`, so moving to another record draws the loading line, not the last one. A `Show` that leaves that way can find a child reading its accessor after it switched; the series and venue pages draw their article in a `<Show keyed>`, whose children get the value itself. The session providers in `@osn/client` and `@shared/rp-auth` work the same way: `session()` is `undefined` until the first probe answers, so a header outside any `<Loading>` draws its signed-out state meanwhile rather than nothing.

### `<Errored>`'s reset reruns only what threw

The `reset` an `<Errored>` fallback receives reruns the computation that threw, not the component around it. A read that stored its failure throws the same failure again with no new request, so a "Try again" built on `reset()` alone shows the error again. A Try again that must read again remounts its children: `musubi/social`'s `PageErrorBoundary` draws them under a `<Show keyed>` on an attempt counter, which Try again bumps before it calls `reset()`.

### Under the components

- **`Portal` inserts its children bare**, with no wrapper `div` of its own, and takes no `ref`. A mount that flattened that wrapper with `[&>div]:contents` flattens the view's own top-level `div` instead: `cire/host`'s `ViewBar` puts its controls in one wrapper `div` inside its `Portal`.
- **The reconciler moves nodes with `moveBefore`** where the parent has it. Chromium keeps focus on a moved element and scrolls it into view, so a list that keeps a focused row drawn off screen moves the page to it ([[#A long list drawn near the screen keeps rows by key, and moves the page itself]]).
- **A plain `ref` is set after a spread.** The compiler sets it after `spread()`, whose effect reads its attributes at once, so an attribute in the spread that reads the element sees it unset and tracks nothing. Pass such attributes as props, as `cire/host`'s `ClippedHead` does.
- **A spread writes `value` again each time any prop in it changes**, the same value included, so what the reader has typed since is lost. `checked` and the other properties that hold state go the same way. `Field` hands its control its attributes as a spread, so a field whose `value` is a stored one loses its text when, say, its error arrives. Keep what is typed in a signal and give that as the `value`, as `cire/host`'s `BudgetLine` does for notes. A number field reads as empty while its text is half a number, so there leave `value` out and write the stored text from an effect on it, as the same file does for amounts.
- **`true` is written as an empty attribute, and `false` removes it.** A bare `data-x` is `data-x=""`, where Solid 1 wrote `"true"`, and `aria-pressed={true}` is `aria-pressed=""`. Write ARIA states as the strings `"true"` and `"false"`.
- **A write inside a computation, a component body or a cleanup throws** in the dev build (`REACTIVE_WRITE_IN_OWNED_SCOPE`); a signal written there on purpose takes `ownedWrite: true`, and module state written from anywhere uses `createSharedSignal`. `onCleanup` inside `onSettled` throws (`CLEANUP_IN_FORBIDDEN_SCOPE`): `onSettled` returns its cleanup instead.
- **An effect is two functions**, `createEffect(compute, apply)`: the compute tracks, the apply acts and returns a cleanup or nothing. An arrow apply that returns the value of a call it makes (`(h) => props.onHoldChange?.(h)`) fails in the dev build with "effect callback returned an invalid cleanup value"; give it a block body.

### UI SDK's menu

`@shared/ui`'s `DropdownMenu` wraps it ([[component-library#`DropdownMenu` — two looks, and rows that are checked, chosen or followed]]).

- **An open from the `open` prop moves no focus.** The panel opens with focus left where it was, so the arrow keys never reach a row. A menu that opens with no press on its trigger and should take focus opens through `DropdownMenuHandle`'s `open(true)`: `@cire/ui`'s message info, and `cire/vendor`'s account menu when a press on its stand-in opens it.
- **Enter and Space open the trigger only through its button's click.** A dispatched `keydown` Enter opens nothing; the arrows open from their `keydown`. Code that hands a key to the real trigger sends Enter and Space as `trigger.click()`, as `cire/host`'s `SeatingView` does.
- **A mouse press opens on pointer-down and claims the click that ends it.** If that click never comes — Chromium sends none after a press that began on an element since removed — the next click on the trigger, Enter's included, is swallowed. `SeatingView`'s hand-over ends the press with `trigger.click()` and swallows the browser's own click in the same task; whether Safari or Firefox send that click is unverified.
- **After a press outside it moves no focus.** Under `modal="pointer"` it dismisses a mouse press at pointer-down and swallows it, and a touch only at its click, after the touch has focused what it hit. The house menu gives focus back once the close has finished, unless the press focused something itself.
- **A close an open cuts short reports nothing.** `onOpenChangeComplete(false)` never runs for it, so work keyed to the close is reset when the menu opens.
- **It adds its window `pointerdown` listener when its first popup opens.** A capture listener that must hear a press before any popup does is added before then, as `@cire/ui`'s theme cross-fade adds its hold ([[#A view transition takes every press until it ends]]).

### The toolchain

- **`@solidjs/vite-plugin` 3 compiles Solid**, through `@solidjs/compiler`; no package uses `vite-plugin-solid` or Babel 7. In a Vitest project whose `environment` is `node` it compiles for the server, where effects never run again ([[testing-patterns#Solid component tests]]).
- **No app compiles through `solid-optimizer`**, a build-time wrapper round that plugin that inlines components (the owner's decision, englishstreetventures/osn#2858). Version 1.1.2 saves at most 1.3% of an app's JavaScript, and it calls itself experimental. Each change below is against the plain plugin, in bytes of gzipped JavaScript:

  | App | Plain plugin | Default options | `alwaysInline: true` |
  |---|---|---|---|
  | `cire/landing` | 51,172 | −571, and the RSVP demo stops responding | −641 |
  | `cire/host` | 602,118 | −1,811 | +37,499 |
  | `cire/vendor` | 172,813 | −690 | +2,802 |
  | `cire/invites`, `dist/client/_astro` | 309,900 | −1,082, with 10 modules compiled differently on the server and the client | +5,595 |
  | `musubi/landing` | 30,447 | +54 | +54 |
  | `pulse/landing` | 32,879 | +86 | +86 |
  | `musubi/social` | 332,159 | from −2,252 to +50, varying between builds of the same source | +13,255 |
  | `pulse/web` | 257,840 | does not build; −475 with `mode: "module"` | +2,959 with `mode: "module"` |

  *Measured 2026-12-22 on 8c158cfbc — each app built with its own config, then with its Solid plugin swapped for `solid-optimizer/vite` 1.1.2, `dist` deleted first, at least twice each; `gzip -nc <file> | wc -c` summed over the built scripts.*

  **Its default options break an Astro page that hydrates.** It inlines a component by how many modules use it, counted from each build's entries. Astro's server build starts from the pages and its client build from the islands, so the counts differ, the two builds inline different components, and the island does not match its markup. `alwaysInline: true` skips the count.
- **Production Solid prints nothing when an island fails to hydrate.** The page looks right, the console is empty and the buttons do nothing. To see Solid's warnings, build with `bunx --bun astro build --devOutput`, which ships its development runtime, and open the page.
- **Its dev server render keeps workspace TypeScript out of Vite.** It treats a workspace package that peers on `solid-js` (`@cire/ui`) as a Solid package and puts that package's own dependencies on Vite's server-render external list. Node then imports one of them, `@cire/dietary`, from its TypeScript source, fails on an extensionless import, and `astro dev` answers 500. `cire/landing`'s `astro.config.mjs` keeps every `@cire/*` and `@shared/*` package in Vite's pipeline with `vite: { ssr: { noExternal: [/^@(?:cire|shared)\//] } }`. The build never externalised them, and the other Astro apps have not failed this way; the same line fixes one that does.
- **Astro hydrates islands one at a time.** Typing into an island that hydrates after another keeps its text and focus. The queue hands each island to the next on a `setTimeout`, which an end-to-end flow on a paused clock has to step ([[testing-patterns#The end-to-end suite]]).
- **Astro links a lazy chunk's stylesheet in the page.** Every stylesheet an island can reach, lazy imports included, goes in the `<head>` and holds up the first paint, and no script fetches it. A lazy view with a large sheet of its own imports it with `?url` and links it before it renders, as `cire/host/src/components/setup/load-setup.ts` does. `cire/host/scripts/check-setup-sheets.ts` fails the portal's build when a page links or inlines setup's sheet.
- **`seroval` is held by a root `overrides` entry.** `solid-js` and `@solidjs/web` serialise server data for hydration with it. The entry (`~1.8.6`, the version `solid-js` 2.0.6 resolves) keeps the advisory patch englishstreetventures/osn#1416 brought in, and keeps one resolved version: `bun pm ls seroval` lists one.

## Supported browsers

The root `.browserslistrc` states the floor: Chrome and Edge 111, Firefox 114,
Safari and iOS Safari 16.4. It is the target Vite 8 compiles plain-Vite apps to
by default (`build.target: "baseline-widely-available"`), and
`musubi/social/tests/browser-floor.test.ts` fails when the two differ. So a Vite
major that moves its default fails a test instead of quietly moving the floor.
The test resolves `musubi/social`'s Vite config; the other plain-Vite apps set no
`build.target` and resolve to the same default (`pulse/web` checked by hand with
Vite's `resolveConfig`, 2026-09-25).
When it fails, edit `.browserslistrc` (and review the `lib` of `cire/invites`,
which `cire/invites/tests/browser-floor.node.test.ts` carries to every package the
guest site imports, see [[cire-development#The guest site's packages]]), or pin
`build.target` in the app's Vite config.

What holds each kind of app to the floor:

| Apps | Syntax | Library methods (`toSorted`, …) |
|---|---|---|
| Plain Vite: `musubi/social`, `pulse/web`, `tools/lab`, `tools/metrics` | Lowered to the floor by Vite's build target | Not checked: these apps type-check at `lib` ES2023 |
| Astro: `cire/host`, `cire/invites`, `cire/landing`, `cire/vendor`, `musubi/landing`, `pulse/landing` | Not lowered: Astro builds the client bundle at `esnext` | `cire/invites` and every workspace package it imports type-check at `lib` ES2022; the rest at their own `lib` |

Nothing polyfills from this file. Babel core finds it when it resolves `targets`
for the Solid transform, but no plugin in the build acts on them, so the file
changes no build output. It is in `turbo.json`'s `globalDependencies` and in the
deploy workflow's list of root build files, so an edit to it rebuilds and
redeploys everything.

Temporal is polyfilled by import, not by target: code that imports
`@shared/temporal`'s main entry ships temporal-polyfill to every browser, and
uses the browser's own `Temporal` where it has one ([[dates-and-times]]). Code
that only reads the current time imports `epochMilliseconds` from
`@shared/temporal/now`, which ships no polyfill
([[dates-and-times#Reading the clock in browser code]]).

## Type-checking .astro files

The six Astro sites type-check with `bun check` and
`@astrojs/ts-content-mapper`, registered in each site's `tsconfig.json`:

```jsonc
"contentMappers": [{ "package": "@astrojs/ts-content-mapper", "extensions": [".astro"] }]
```

Each site's `typecheck` is `scripts/astro-typecheck.ts`, which runs `bun check
--no-script -p <site> --runExternalCode --listFiles` once. The mapper turns every
`.astro` file into TypeScript for the checker, frontmatter, template
expressions and processed `<script>` blocks included, and errors point at the
`.astro` line. `is:inline` scripts are not checked. The program also loads the
source of every workspace package the site imports, so that source is checked at
the site's `lib`. Without the `contentMappers` entry `bun check` still exits 0, having
checked no `.astro` file, so the script also fails when an `.astro` file under
`src/` is missing from the files `bun check` listed.
`scripts/tests/astro-typecheck.e2e.ts` (`bun run test:scripts:astro-typecheck`)
plants an error in the frontmatter, in the template and in a `<script>` block and
checks the reported lines; CI's Type Check job runs it.

| Rule | Why |
|---|---|
| Run `bun run typecheck`, never `bunx --bun turbo typecheck` | The mapper starts as `node dist/server.js`, with the first `node` on `PATH`. `--bun` puts Bun there as `node`; the mapper works under it, but CI pins Node 24 for it in the Type Check job |
| `contentMappers` is code execution | With `--runExternalCode`, `tsc` or `bun check` starts the named package's `typescript.contentMapper.exec`. Review a tsconfig change that adds or changes one like a script change |
| A package that ships an `.astro` file declares `astro` | The mapper's output imports `astro` types from the `.astro` file's own location. The isolated linker resolves only declared dependencies, so `@cire/ui` lists `astro` in `devDependencies` |
| An `astro` bump can fail all six checks | Astro's own shipped `.astro` components are checked too, and `skipLibCheck` covers only `.d.ts` files. An upstream type error in one fails every site's `typecheck` in CI before it merges |
| A `bun check` under a config with `contentMappers` passes `--runExternalCode` | Without the flag it stops with TS18068 before checking a file. `@cire/invites` checks its tests this way, since `tests/tsconfig.json` inherits the site's mapper |

In VS Code, `.astro` checking needs the TypeScript 7 extension and
a trusted workspace. TypeScript 7 ships no `tsserver`, so editors and the agents'
`LSP` tool use `tsc --lsp --stdio` ([[agent-tooling#Code search]]).

## Rendering and animation gotchas

Every one of these cost a real bug. Most were found in cire, but none of them
is cire-specific — they are properties of Tailwind's scanner, Solid's reactivity,
how an animation ends and the CSS spec, so they apply to `@pulse/web` and
`@musubi/social` the same way. What unites them is that **the fast test tier cannot
fully see any of them**: jsdom and happy-dom compute no styles and no layout, so a
green unit suite proves nothing here. Pin the class contract in the fast tier and
measure the real thing in the browser tier ([[browser-tests]]).

### Tailwind class names must be literal source text

The scanner reads source as text. A computed class — `` `grid-cols-${n}` ``, or any
concatenation — emits **no CSS at all**, silently, because an unknown class is
simply ignored. Where a layout constant must exist in JS too (a key handler
stepping by a grid's column count, say), keep the literal at the usage site,
export the constant, and add a static drift guard in the tests asserting the two
agree. The `auto-grid` / `page-frame` utilities use this pattern.

### A component prop is a getter, so a call written in the JSX runs on every read

Solid compiles `<Inbox store={createStore()} />` to a prop *getter*: each
`props.store` inside the component calls `createStore()` again, so `onSettled`
fills one store and the render reads another, empty one. Nothing errors; the
view just never leaves its loading state. Build the value first and pass the
variable — `const store = createStore(); return <Inbox store={store} />;` — as
`VendorApp` does with its enquiry inbox holder (`cire/vendor`).

### A `<select>` over a list that can refresh marks each option `selected`

Solid sets a `<select>`'s `value` prop when the value changes, not when its
options do. A `<For>` over rows that can be replaced (the cached event list,
refreshed by another view) rebuilds every `<option>`, and the browser then
shows the first one while the signal still holds another: the picker says
Reception over the Ceremony's chart. Put `selected={row.id === chosen()}` on
each option instead of `value` on the select, as `SeatingView`'s event picker
does (`cire/host`). A fixed list of options is unaffected.

### `createMemo` runs eagerly, so declare memos below their dependencies

Unlike a plain accessor, a memo's computation runs at creation. A memo declared
above the `const` it reads throws a TDZ error at component-init — not on first
read, which is where you would look for it.

### A `transform` on any ancestor breaks `position: fixed`

It makes `fixed` resolve against that ancestor rather than the viewport, **and**
makes the ancestor a stacking context that no `z-index` can escape. An animated
`transform` does the same while it runs, and a library that commits its last
keyframe inline (`motion` does) keeps doing it after, so anything `fixed`
mounted inside an animated section is doubly trapped: mispositioned
(measured 723–814px down the page instead of at the viewport edge — off-screen on
a phone) and painted below page-level overlays. This is what left cire's RSVP save
toast behind the `z-100` sheet it fires underneath.

**Fix:** mount page-level overlays at the component root, as siblings of the
modals, never inside an animated section.

**Testing it:** do NOT reach for `document.elementFromPoint`. `@shared/toast`'s
container is deliberately `pointer-events: none`, so it hit-tests as transparent
even when painted perfectly. Assert the mechanism instead — no fixed-position
containing block between the element and `<body>`, and a computed `z-index` above
`Z_LAYER.MODAL`.

### A reveal's inline end state outlives it, and Solid will not clean it up

A fade-out that settles on an inline `opacity: 0` leaves it on the element
forever. Harmless while the element never returns — and a blank-screen bug the moment
something brings it back, because Solid's style binding on that node typically
owns only `display`. It happily restores `display` onto a fully transparent box.

Whenever you add a path that **re-shows** what an animation hid, clear what that
animation wrote (`el.style.opacity = ""`, `el.style.transform = ""`). Writing those
two is safe where writing `display` is not, precisely because Solid does not
manage them — there is no binding to desynchronise.

The unit tier cannot see this: jsdom computes no styles, and those tests mock the
animation away, so the cause never runs. Assert it in the browser tier with
`checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })` — `display`
alone was never the failure. (Found on cire's guest sign-out control: the restored
claim form sat at `opacity: 0` in both design packs, with 800 unit tests green.)

### Write an animation's inline end state when it finishes, never before it starts

A CSS animation holds its last frame only while its rule still matches, so a
reveal that takes its marks off afterwards keeps an inline end state; cire's
unlock reveal (`components/unlock-reveal.ts`) does. Write it once the step has
ended. A script animation that starts a frame after it is called, as `motion`'s
does, paints whatever is inline in between: an `opacity: 1` written up front is
one full-brightness frame that the first keyframe then drops back to zero — the
viewer sees content blink in, vanish, and fade in again.

A staggered child is worse: nothing hides it (only its container carries
`opacity-0`), so a delay that does not hold the first keyframe — a script's, or
a CSS animation without a `backwards` or `both` fill — leaves it at full opacity
from the moment the container appears until its own first frame. Hide the
children inline first,
run the animations, and settle the inline end state in a `finally`, so a
stalled or throwing step can never leave them invisible.

One frame is invisible to jsdom **and** to the browser tier's assertions-after-the-
fact — catch it by sampling `getComputedStyle` per `requestAnimationFrame` in a
real browser, as `cire/invites` `tests/frames/UnlockReveal.browser.test.ts`
does for every pack's reveal.

### Anything a choreography animates must be in the DOM before it runs

Cire's post-claim components are `lazy`, so on a cold cache their chunk is still in
flight when the claim resolves, `<Loading fallback={null}>` renders no cards, and
the reveal animates an empty section with nothing to stagger. The cards then slam
into the layout at full opacity when the chunk lands. `awaitEventCards`
(`cire/invites` `components/await-event-cards.ts`) is the fix: the sequence awaits
it through the `waitForEvents` hook, **alongside** the welcome's rise and the
layout beat rather than after them, and both halves of the wait are capped so a
chunk that never arrives still reveals the page.

### A closed dialog with a display class is still drawn

The browser hides a closed `<dialog>` with one user-agent rule,
`dialog:not([open]) { display: none }`. An author rule beats a user-agent
rule whatever their specificity, so a `flex` or `block` on the element —
`:where()`-wrapped or not — lays the closed dialog out. With the user-agent
`position: absolute; inset-inline: 0; margin: auto` it sits centred in the
nearest positioned box, at the top of its parent's column, painting its border,
fill and shadow around no content. A closed `Modal` 512px wide shows as a 512×2
strip across the top of its panel, on the first card's top edge, so the card
seems to grow out of a line.

A dialog laid out while closed also loses its entry. Cire's guest sheet reads
the page's width before `Modal` opens it, which gives the closed dialog a
style of its own, so `@starting-style` had nothing to apply and the sheet
appeared at rest.

`@shared/ui`'s `Modal` puts the rule back for every `.ui-modal` in its injected,
unlayered stylesheet, which outranks every Tailwind utility
([[component-library]] §`frame`). A `<dialog>`
of your own that takes a display class needs the same rule, or the display
class only while open (`open:flex`).

The fast tier cannot see it: happy-dom computes no user-agent styles. Read
`getComputedStyle(dialog).display` and `getClientRects()` of a closed dialog in
the browser tier (`shared/ui` `tests/modal.browser.test.tsx`).

### `position: sticky` resolves its offsets against the scrollport

Not against its parent's content box — so the usual "cancel the container's padding
with a negative margin" trick inverts on a sticky element: a negative bottom margin
*hoists it up* over the content instead of stretching it down into the padding.

A full-bleed sticky action bar must instead have the scroll container drop its own
bottom padding and let the bar own the edge, plus its `env(safe-area-inset-bottom)`
— the `flushBottom` prop on `AnimatedModal`. A sticky box keeps inside its
scrollport's padding, so the padding has to be gone whenever the bar is drawn,
not only while its panel is the one on screen: cire's `EventSheet` sets
`flushBottom` for both of its panels, because a swipe draws the RSVP form
(`RsvpPanel`) in beside the details, and the details carry their bottom padding
on their own wrapper instead.

In a sheet of fixed height a short form would leave the bar under its last field,
since `sticky` only ever moves a box to keep it in view. The bar needs a column
that fills the scrollport and `mt-auto` to reach its foot: the scrollport, the
wrapper around the panel and the form are each a flex column that grows.

For that to work the panel around the scrollport must not itself scroll, which is
`Modal`'s `frame` — see [[component-library]] §Overlays, which
also covers the `<dialog>` user-agent padding that put this exact bar 16px above
the edge it seats on.

A bar that stays at the **top** while the content scrolls under it is the same
box from the other end: the scrollport's first child, `sticky top-0`, with no
top padding on the scrollport to hold it off the edge. Three things go with it.
`scroll-padding-top` equal to its height, so focus scrolling never parks a
control under it — and when its height can change (a title that wraps), read
from the bar itself, a `ResizeObserver` writing it to a custom property the
padding uses, since a fixed length only matches one line. Chromium centres a
control that is wholly out of view whatever the padding; the one the padding
saves is partly under the bar, still inside the scrollport, which nothing
else scrolls. `shrink-0` when the scrollport is a flex column, which
otherwise shrinks it to its content once the rest overflows. And anything that
lays a box out "level with the top of the content" — a swipe drawing a panel in
beside the one on screen — measures where the content starts (`offsetTop`,
which the scroll does not move), not the scrollport's padding. Cire's
`AnimatedModal` draws its `toolbar` bar this way, and `EventSheet` draws its
swiped-in panel from it ([[cire-invite-designs#The event sheet]]).
`@shared/ui`'s `DialogHeader` is the same bar in every `Dialog`, and
`ModalHeader` in a `Modal`: each writes its height on the panel as `--ui-dialog-header-height`, and the panel's
`scroll-padding-top` adds the 16px fade under the header and 1.5rem for a
field's label and focus mark, so the label arrives clear too; a header taller
than a third of the panel stops sticking ([[component-library]] §Overlay
components, §`ModalHeader`, `ModalTitle`, `ModalClose`, `ModalFooter`).

**The scrollport is the nearest box that scrolls on either axis.** A box with
`overflow-x: auto` computes its `overflow-y` to `auto` as well (CSS Overflow 3
§3.1), so it scrolls both ways, and a sticky cell inside it sticks to that box —
never to the page beyond. `overflow-x: clip` is the way out: it scrolls
nothing, so a sticky cell inside it sticks to the page. `@shared/ui`'s `Table`
wraps every table in a scrolling box by default; `scroll="page"` clips instead,
for a head row that sticks to the page under the app's own stuck chrome
([[component-library]] §Table and its pinned cells, `cire/host/DESIGN.md`
§The stuck stack).

**A sticky row is held by its whole `<table>`, not by its `<tbody>`.** A row's
containing block for sticking is the table, so a household's bar inside one
`<tbody>` of a shared table would stay stuck past its household's last row.
A layer that must let go at the end of its group lives in a box of its own —
one table, or one wrapper, per group — and a heading shared by every group
lives above them all.

A box-scrolling table whose head row stays put needs the box to scroll down
too: give it a height to scroll within. Three costs come with that, each
measured on cire's RSVP table when it scrolled in its own box
([[cire-rsvp-table]]):

- **Focus can land under a sticky cell.** The browser scrolls a focused control
  into the scrollport, which still includes the area an opaque sticky cell
  covers. Scroll padding the size of the sticky head row and column
  (`scroll-pt-*`, `scroll-ps-*`) keeps focus clear of them.
- **Every sticky cell costs every scrolled frame.** A column pinned on each of
  900 rows multiplies the main-thread time a scroll takes; pin it only where
  the box can actually scroll that way. A sticky layer per group is cheaper
  than it sounds: the host portal's Households tab, a view bar, a head strip
  and 300 household bars stuck to the page, spends no more layout and style
  time over a scroll through all 300 than with the layers forced static.

  *Measured 2026-10-28 — `GuestsStack.browser.test.tsx` "records layout and style time over a scroll", Chrome `Performance.getMetrics` (`LayoutDuration` + `RecalcStyleDuration`), 203 steps of 400px at 1280×800, median of three: 65.7ms stuck, 65.3ms unstuck (an earlier run: 57.1ms, 58.2ms).*
- **A wheel over the box moves its rows first**, and the page only once the box
  reaches its end — one reason cire's long tables scroll with the page.

### A box resized in its own observer's callback reports a loop

A `ResizeObserver` callback that changes the size of a box the same observer
watches can leave a delivery undone. The browser then fires a window `error`
event, "ResizeObserver loop completed with undelivered notifications.", once a
frame for as long as something slides. Nothing looks wrong on screen, so a test
that reads only positions passes. Make that change in the next
`requestAnimationFrame`, where the box is measured afresh and still painted in
that frame, and cancel the frame when the observer stops. `saveBarHeight` in
`cire/host` ([save-bar.ts](../../cire/host/src/lib/save-bar.ts)) does this for a
bar that follows the sidebar. Its test listens for `error` on the window while the
sidebar folds.

### The top layer is above every `z-index`, and outside it everything is `inert`

A `<dialog>` opened with `showModal()` paints above every stacking context in the
document by definition, so nothing outside the top layer can be raised over it at
any number — and a modal dialog additionally makes every node outside itself
inert, so a popover or toast shown out there is *visible and dead*. Both halves
matter the moment an app adopts `@shared/ui`'s `Modal`, and the second one is the
half a `z-index` guard cannot see. The mechanism, the two doors into the top
layer, and what it means for a menu opened from inside a sheet are in
[[component-library]] §What has to sit above a modal.

### A width-only reflow guard cannot see a drag that only changes height

`createAutoSize()` (`cire/ui/src/lib/auto-size.ts`, which both portals import
as `@cire/ui/lib/auto-size`) animates a frame's height on a `ResizeObserver` delivery, and
guards against animating a plain text reflow (a narrower window rewrapping
the content) by comparing the observed width to the last one: unchanged width
means real content changed, not layout. That guard has one blind spot —
anything that changes height at a **fixed** width reads as a content change
on every delivery, because the one signal the guard checks did not move.

A `resize-y` `<textarea>` is exactly that case. Dragging its resize grip
changes height continuously at a fixed width, so every delivery inside the
frame's animation cap sets `overflow: hidden`, `contain: layout paint` and a
fresh transition it never finishes, forcing a synchronous
`getBoundingClientRect()` per frame — the reflow the guard exists to prevent,
arriving through the one axis it does not watch. `Textarea`'s `resize` prop
(`@shared/ui`, [textarea.tsx](../../shared/ui/src/ui/textarea.tsx), default
`"y"`) is the fix: pass `resize="none"` to a textarea that sits inside an
auto-sized frame.

The observed width is the one in the observer's `borderBoxSize`, which is the
layout size. `getBoundingClientRect()` gives the painted one, and a `Modal`
panel scales as it opens: a frame inside it would hold a width a few pixels
short, read the next change of content as a reflow, and jump to it.

### `sr-only` is `position: absolute`, so a pill in a scroller needs a positioned parent

Tailwind's `sr-only` hides a control by taking it out of flow — 1x1px,
`clip-path: inset(50%)`, and **`position: absolute`**. An absolutely positioned
box resolves against the nearest *positioned* ancestor, so a visually hidden
`<input>` inside a static `<label>` inside a scrolling track does not belong to
the track at all: it belongs to whatever box is positioned further up, and it
does not travel when the track scrolls.

Clicking the label focuses that input, and the browser then scrolls every
scrollable ancestor to reveal it — toward a position that is correct for the
distant containing block and wrong by the track's whole scroll offset. On cire's
guest RSVP sheet that scrolled the `<dialog>` itself: `dialog.scrollLeft` went
0 → 1213 at 1024px and 0 → 1182 at 414px, sliding the entire sheet sideways with
no way back.

**Fix:** make the label a containing block (`relative`). Then the input is where
it looks, and the scroll the browser performs is zero.

**Second-order cost, and it is not optional.** Positioning the label promotes it
past every *non*-positioned box, so anything relying on being an
earlier-in-tree positioned sibling — a close chip pinned over a scroller, say —
now paints underneath. Give that element an explicit `z-index` in the same
change, and hit-test it: `document.elementFromPoint` at the chip's own centre
answers the chip when it is right and the pill when it is not.

**Testing it:** assert the containing block directly — `input.offsetParent`
is the label — rather than only the symptom. A scroll-offset assertion passes as
soon as *any* fix is in place, including a `clip` on an ancestor, so it cannot
tell you the cause came back.

### Chrome exposes a `title` as a description, and carries `text-transform` into the text

Three facts decide how a short badge explains itself:

- A `title` shows on mouse hover only; keyboard and touch users never see it.
  A table cell's accessible name comes from the text inside the cell, so a
  `title` on a badge that has a word of its own is not part of it: Chrome
  exposes the `title` as the badge's description instead. A `title` that
  repeats text inside the element hands a screen reader the same words twice,
  once as text and once as the description. So put the explanation in `sr-only`
  text beside the badge's word and drop the `title`.
- `aria-describedby` does the same, and Chrome exposes a node referenced that
  way as a description even when the node is `hidden` or `aria-hidden`. So the
  explanation is read once when exactly one copy reaches the tree: either
  `sr-only` text beside the word, or a `hidden` copy the badge's
  `aria-describedby` names, with any visible panel that repeats it
  `aria-hidden` and unreferenced. `@shared/ui`'s `Tooltip` takes the second
  way: its badge is a button, so it has a name to describe and is a tab stop,
  and it builds the hidden copy and the panel from one string
  ([[component-library]] §`Tooltip`). It shows the panel on hover and on
  keyboard focus; touch users still see only the badge's word, so an
  explanation they need has to be visible text.
- Chrome carries `text-transform` into the text it exposes, so `sr-only` text
  inside an `uppercase` badge, and a name a button takes from such text, reach a
  screen reader in capitals. A `hidden` copy has no layout and stays as written. Some screen
  readers can be set to announce capitals, or read a word in capitals letter by
  letter, and a sentence is meant to be read as written. A one-word label can
  stay `uppercase`, as the badges' own words do; give a hidden sentence
  `normal-case`. A control whose name is a phrase takes an `aria-label` in
  sentence case instead of building its name from its text: the RSVP page's
  event tabs ("Reception, 300 guests") name themselves that way, because a name
  read from their text also gains a space before each comma between flex items
  (`cire/host/tests/components/RsvpView.events.browser.test.tsx`).

  *Unverified — no screen reader was run; what was measured is the text in
  Chrome's accessibility tree.*

`sr-only` text is not focusable, so the focus scroll in the section above
cannot fire, and the badge needs no `relative`. `Tooltip`'s badge is focusable,
but its hidden copy is `display: none` and its button is the badge's own box.

The fast tier sees the `title` half: a unit test can assert no `[title]` and
find the badge by its name and description
(`cire/host/tests/components/RsvpView.dom.test.tsx`). Only the browser tier sees the
description Chrome builds and the case it exposes.

The RSVP table's badges in `cire/host/src/components/RsvpView.tsx` follow all
three, through `Tooltip`.
How to check what Chrome exposes, and the measurement behind these facts,
is in [[browser-tests#Chrome's accessibility tree]].

### `overflow: hidden` is still a scroll container; `overflow: clip` is not

`hidden` refuses the user a scrollbar and grants everything else: `scrollIntoView`,
`element.scrollLeft = n`, and the scroll the platform performs when focus lands
on a descendant it believes sits outside the box. A `hidden` box that gets
scrolled has no affordance to scroll back. `clip` is not a scroll container at
all and has no scroll offset to move — which is why `@shared/ui`'s `Modal`
frame panel clips.

Both axes have to say `clip`. Beside an `auto` or `scroll` axis, a `clip`
computes to `hidden` (CSS Overflow 3 §3.1), so `overflow-x-clip` next to
`overflow-y-auto` buys nothing at all — verified in Chromium: the pair computes
to `hidden` / `auto`. If a box must scroll on one axis, it is a scroll container,
and the fix belongs at the cause rather than here.

### Safari's Tab key passes over a scroll box that holds no control

Chromium makes a box that scrolls a Tab stop when nothing inside it takes focus. Safari does not, so there a keyboard cannot reach the end of a long list of plain text. Give such a box `tabindex="0"` while it scrolls and holds no control, as the side column of `cire/host`'s `Bench` does; the lint exception and its reason sit on the line above it. The Chromium tier cannot see this fault.

*Checked 2026-12-24 — Tab through a page with one plain scroll box, in Playwright's WebKit and Chromium*

### A panel that holds its own exit loses the focus hand-back

A popover or menu that keeps itself on the page for its exit, outside UI SDK,
keeps focus inside the closing panel for that time, and when it unmounts the
hand-back to the trigger can fall to `<body>`: Escape from a menu leaves the
organiser nowhere, and a dialog opened from the panel may not close. No panel
here does it: the guest site's `LinkMenu`, the one menu drawn by hand, has no
exit. UI SDK holds a closing panel while the exit it starts runs, and gives
focus back by its own rule; the house menu gives back focus the panel left
behind once the close has finished
([[component-library#`DropdownMenu` — two looks, and rows that are checked, chosen or followed]]).
jsdom and happy-dom run no animation, so only the browser
tier sees a failure. Animate a hand-built panel's opening only, unless its exit
goes through UI SDK's: `@shared/ui`'s `Popover`, default
`DropdownMenu` and `Dialog` keep their exits, and `overlay-motion.browser.test.tsx` holds focus
on the trigger after Escape closes each one opened from the keyboard, so the
rule is to run a panel's keyboard test in the browser tier before giving it
an exit, not to forbid one.

### A dialog focuses its first field as it opens, and Chromium rings it

A dialog's focus trap focuses the first
tabbable element in the panel shortly after it opens. Chromium matches `:focus-visible` on that focus even
when a mouse click opened the panel, so a select or a list wears the focus ring
the reader never aimed at, and a listbox that also starts with its first option
active reads that option as chosen. Where nothing should look picked on
opening, focus the panel itself: `DialogContent` takes `initialFocus="content"`
(`musubi/social`'s `AuthDialogs`). UI SDK's popover, and
`@shared/ui`'s `Popover` over it, focuses the panel with
`initialFocus="content"` on `PopoverContent` (`cire/host`'s task time popover,
`GuestsEditor`'s cut-short heads). Then
route Tab and the list's keys from the panel into the list, or a non-modal
panel that closes on Tab has no way in. The unit tier parses no stylesheet,
so only the browser tier sees the ring
(`cire/host`'s `ChecklistView.popovers.browser.test.tsx`).

### UI SDK's focus hand-back on close, and the tooltip it does not open

Four things in `@ui-sdk/core` beta.26 that `cire/host`'s `ModuleSidebar` works
around:

- **A close gives the focus back from `<body>` too.** A popover counts focus
  on `<body>` as focus it held (`hadFocus` in `foundation/popups/popup.js`),
  so a panel that took no focus (`initialFocus="none"`) still puts the focus
  on its trigger as it closes. The rail's pointer preview passes
  `finalFocus="none"` for the close its pointer's leaving makes.
- **No tooltip opens on focus a closing popup gives back.** UI SDK's tooltip
  opens on keyboard focus only, and skips focus a popup restores
  (`restoreFocus` in `foundation/kernel/modality.js`). The collapsed rail's
  locked row shows its label again after Escape by listening on the row for
  `:focus-visible` focus itself (`RailTip`'s `trigger`); UI SDK's own
  `focusout` on the trigger still closes it.
- **A tooltip's content stays in the page while closed.** A query by text
  finds a closed tooltip's words beside the card's; `RailTip` renders its
  words only while it shows.
- **A popup inside a dialog renders where the dialog does unless told
  otherwise.** With no `container` of its own it takes the dialog's,
  `<body>`, so the card would sit after the whole sheet in reading order. The
  sheet's locked tile passes its own `<li>` as `container`, which keeps the
  card's controls right after their row, as the rail's do, and Tab from the
  card's last control goes on to the next tile.

`ModuleSidebar.keyboard.browser.test.tsx` holds the first and the fourth,
`ModuleSidebar.collapse.browser.test.tsx` the second, and
`ModuleSidebar.dom.test.tsx` the third: it finds each card's "Included with"
line by text.

### A controlled `Dialog` calls no `onOpenChange` when its `open` prop flips

When the host flips a controlled `Dialog`'s `open` prop itself, UI SDK calls no `onOpenChange`, so any state that callback would reset stays set. `musubi/social`'s `AuthDialogs` resets its open flag on every session that arrives, whatever its source; without that, the sign-in dialog opens again after a sign-out. A dialog that links to a second one opens it only once the first has left the page, from the root's `onOpenChangeComplete(false)` (`AuthDialogs`' `openAfterClose`), or both sheets would show at once. The same dialogs put focus on the dialog, not its first control (`initialFocus="content"`): the sign-in view's first control is a text field, which would raise a phone's keyboard over the sheet as it opens.

### A listbox option that cannot take focus loses its click to the field's blur

In a combobox the field keeps focus and an option is only marked active
(`aria-activedescendant`), so the option has no `tabindex`. A pointer press on
it blurs the field with `relatedTarget` null; a `focusout` handler that closes
the panel when focus leaves the combobox then unmounts the option, and the
`click` that follows lands on nothing. Cancel `mousedown` on the results panel
(`event.preventDefault()`): focus stays in the field, the panel stays, the
click lands, and a press outside the panel still closes it. happy-dom's
`fireEvent.click` sends no press and moves no focus, so a unit test of the
click passes on the broken code; test it in the browser tier with
`userEvent.click` (`@musubi/social`'s `GlobalSearch.browser.test.tsx`).

### A reveal needs a wrapper that outlives the content it reveals

Animating a box open needs two states on **one** element, and an element that
Solid's `<Show>` has just inserted has only the state it was inserted with. Two
consequences, both of which bit:

- Declaring the transition on the content means reaching for `@starting-style`
  to invent a from-state — which then also fires on the very first paint, so a
  field that was already open before the sheet opened animates in behind the
  sheet's own entry.
- An *exit* transition means holding the content in the document while the box
  collapses. For a form that is a focusable input inside a box of zero height:
  reachable by keyboard, invisible to the eye.

`@cire/ui/reveal` is the shape that avoids both. The grid wrapper is
unconditional and moves `grid-template-rows: 0fr → 1fr` — an ordinary transition
on an element that was already there, and one that mounts open simply is open.
Only the content is inside the `<Show>`, so the close is instant and nothing
focusable survives it. `1fr` resolves to the content's own height, so nothing is
measured and no JavaScript runs; `interpolate-size: allow-keywords` with
`height: auto` says the same thing more directly but is not yet in every engine
these apps are opened in.

Two things about the box that clips:

- **The wrapper clips, not the row.** Partway through, Chromium sizes the row
  against the wrapper's own height, which has already grown by the same
  fraction, so the row is the square of it: at 40% of the way the wrapper is
  137px of a 340px block and the row 55px. A clip on the row shows the content
  lagging the box, over an empty band.
- **It keeps 4px of room.** The wrapper carries `p-1` inside a matching `-m-1`,
  so a focus outline 2px wide and 2px out at the content's edge is not cut and
  nothing moves. The row's box takes `min-w-0` as well as `min-h-0`, or a
  scrolling track inside widens the column instead of scrolling. The room
  overlaps 4px of each neighbour, and while the wrapper is shut or fading in it
  paints above them, so the wrapper never takes pointer events and the row
  takes them back (`pointer-events-auto`): a tap on the bottom of the control
  above lands on that control.

*Measured 2026-11-11 — Chromium, `cire/invites`' RSVP sheet at 1280px, the
dietary section's transitions paused at a tenth of their duration*

The room reaches 4px past the content sideways as well, shut or open. A
`Reveal` flush with the inline end of a scroll box that has no inline padding
makes that box scroll 4px sideways: a "me" message's "Sent" line in a
`MessageThread` placed straight in such a box does. Put at least 4px of inline
padding between them. Every thread today has more: the portal's `page-frame`
gives 20px or more, and the vendor's `Card` 20px.

*Measured 2026-11-11 — Chromium, a `MessageThread` of two messages in a 360px
`overflow-y: auto` box with no padding: `scrollWidth` 364 against `clientWidth`
360, the "me" row's shut `Reveal` wrapper ending at 364. Open, the wrapper
keeps the same `-m-1 p-1`, so its edges do not move*

`Reveal` opens on the app's `--dur-base` unless the caller passes
`pace="slow"`, which the guest site does ([[cire-invite-designs#Corners, labels and motion]]).

### A computed timing function is a list, and `cubic-bezier()` has commas of its own

Reading an animation's timing back from `getComputedStyle` — to run a Web
Animations API tween in step with a CSS animation — gives a comma-separated
list, one entry per animation. Split on `,`, the value
`cubic-bezier(0.22, 1, 0.36, 1)` becomes `cubic-bezier(0.22`, and
`element.animate()` throws on it. Take the first entry at top level only. A
duration list has no parentheses, so a plain split is exact there.

Read the duration back rather than writing it twice. The reduced-motion clamp
in a stylesheet does not reach a WAAPI animation or a script's timer, but a
duration read from the clamped CSS carries the clamp's 0.01ms with it. A
script animation with no CSS twin — a spring — has nothing to read back: check
`matchMedia("(prefers-reduced-motion: reduce)")` and land it at once, as cire's
`EventSheet` does for its swipe's settle.

The fast tier cannot see either: jsdom computes no animation, so the value is
empty and no tween runs.

### An `<hr>` keeps preflight's border, which paints over its fill

Tailwind's preflight gives every `<hr>` `height: 0`, `color: inherit` and
`border-top-width: 1px`, and its `*` rule sets `border: 0 solid`, so the
border's colour is `currentColor`. With `box-sizing: border-box`, an `<hr>`
drawn as a 1px fill (`h-px` and a background) is all border. In an app whose
base styles leave `border-color` alone, as pulse's do, the line paints in its
parent's full ink, not the fill's colour. An app whose base layer sets
`border-color` on `*`, as Musubi's `App.css` does, hides the fault, because the
border then paints the hairline too.

Put `border-0` on any `<hr>` drawn as a fill. A contrast theme (forced
colours) replaces a fill with the page colour, so a fill-only line does not
show there; add `forced-colors:border-t` where the line must stay, as both
of the menu's separators do ([[component-library]] §`DropdownMenu`).

The fast tier cannot see it: read `getComputedStyle(hr).borderTopWidth` in the
browser tier, with and without `emulateMedia({ forcedColors: "active" })`
(`shared/ui/tests/dropdown-menu-default.browser.test.tsx`).

### An `<svg>` with its own colour keeps it in a contrast theme

Chromium gives an `<svg>` `forced-color-adjust: preserve-parent-color`, so one
with its own colour class is not repainted in a forced-colours theme. A glyph in
a dark page's ink then stays pale on a light system field. Let it inherit its
colour, or name a system colour under `forced-colors:`, as the chevron of
`Select` does ([[component-library]]).

The fast tier cannot see it: compare the computed colour with the text's beside
it in the browser tier, under `emulateMedia({ forcedColors: "active" })`
(`shared/ui/tests/control.browser.test.tsx`).

### A long list drawn near the screen keeps rows by key, and moves the page itself

A list of hundreds of rows — the households, the guest editor's cards and the
RSVP replies in `cire/host` — draws only the rows near the screen, through
[`createWindowList`](../../cire/host/src/lib/window-list.ts) on
`@tanstack/virtual-core` with the window as the scroller, through the
portal's own Solid wrapper
[`createWindowVirtualizer`](../../cire/host/src/lib/window-virtualizer.ts),
which applies changed options before the items are read, so a change of count
or key lays the rows out in the pass that draws them. The library hands
back items by index and leaves the rest to the caller; each of these went
wrong once on the way to the households, and the helper handles it:

- **Key the rows by the list's objects.** The library hands its items back by
  index, so a `<For>` over them keeps row 4 when a search puts another household
  at index 4, and the row goes on drawing the old one. Map each item back to the
  list's object by its key and `<For>` over those; map by the family key, not the
  whole size key, or a row whose size key just changed drops out for a moment
  and is drawn afresh, losing focus.
- **Cache a row's size under what decides it.** The size key is the item's key
  and how many parts it draws (`${key}:${parts}`): a search that shows two of a
  household's five guests makes it shorter, and under the bare key the stale
  size would make the rows after it jump as they are scrolled past.
- **Freeze the estimate, and apply it to every row at once.** An estimate that
  changes moves every row laid out with the old one, at whatever later
  measurement next lays them out, with nothing to move the page with them. Fit
  it once per layout from the first rows measured, then lay the whole list out
  again (a new `getItemKey` function).
- **Correct the page against the stack's foot, not the window's top.** The row
  across the foot of the stuck stack is where the reader is. A first
  measurement above that line, any measurement while scrolling up, and a row
  above it re-wrapped by a narrower panel each move the page by their
  difference, through `shouldAdjustScrollPositionOnItemSizeChange`.
- **Count a row's edge within two pixels of the foot as at it.** The page
  scrolls to whole pixels and rows have fractional heights, so a row put at
  the foot sits a fraction of a pixel to one side of it, and each correction
  rounds again. Compared exactly, the row before it can end a sixteenth of a
  pixel below the line and pass for the reader's row: a narrower panel wraps
  it taller with no correction, the reader's row is pushed down, and the
  change of layout then keeps the wrong row's top. Which side the fraction
  falls on depends on the fonts, so a test that places a row at the foot
  passes on one machine and fails on another; place it a fraction to each
  side on purpose (`Math.floor` and `Math.ceil` of the scroll). A row at the
  foot before a change of layout goes back to the foot, not to its fraction
  of a pixel.
- **Measure the rows drawn this turn yourself.** The library skips the
  measurement while the page scrolls and waits for its `ResizeObserver`, which
  reports after the frame's first layout; a row drawn mid-scroll then sits at
  its estimate for one read. Measuring in a microtask after the rows mount puts
  them in place before `requestAnimationFrame` runs.
- **Move the page through the list.** The library learns of a scroll it did not
  make only at the next scroll event; a row measured before then is corrected
  from the old position, and the correction undoes the move. A search that
  brings the list back to the stack's foot calls the list's `scrollBy`, which
  issues the scroll as the library's own.
- **Aim a scroll from what the frame will paint, and tell the library where
  the page went.** `reveal` (a change of layout, an edit held, a card brought
  to focus) runs inside a Solid update, and a scroll aimed there can be
  painted one frame out of place. Three things do it, each red on its own in
  the per-frame tests:
  - rows queued to measure in a microtask were measured after the write, and
    the library applies no correction while its own write is unread, so their
    errors moved the rows but not the page;
  - the options the library lays rows out from — a layout's first fitted
    estimate (a new `getItemKey`) and a list top the layout moved — reach it
    only once the update is done, after the write;
  - the library reads the page's offset from the next scroll event, so until
    then it draws the rows its old offset points at in the new layout (on a
    narrower panel, rows far above the reader, and none where the reader is),
    measures them with its write unread, and their errors move the reader's
    row.

  So `reveal` measures the queued rows first, hands `scrollMargin`,
  `getItemKey` and `scrollPaddingStart` over with `setOptions` at once, writes,
  and then reports the page's offset through the `observeElementOffset`
  callback the list wraps round `observeWindowOffset`, which the library reads
  as its own write read back. It reports only when the page is where the
  write aimed it: on iOS the library can hold a write back during a fling,
  and then the scroll event must say where the page went. A test sees the
  frame out of place only with a reader that runs first in every frame,
  started before the change, and the change made inside a frame's callbacks
  (`everyFrame` in `cire/host/tests/test-support/guests-stack.ts`): a read after
  `await frames(1)` runs after the library's own correction.
- **Place rows with `top`, in list order.** A `transform` makes each row a
  containing block for the bar that sticks inside it; list order keeps Tab in
  screen order. The row holding focus and its neighbours stay drawn, and print
  draws every row with the box at `height: auto` and the rows static.
  [`WindowedRows`](../../cire/host/src/lib/windowed-rows.tsx) draws the box and
  the screen reader's range line for both lists, so they say and print the
  same; each row draws its own element, placed by `WINDOW_ROW`.
- **A table's rows flow between spacers.** A `<tr>` placed `absolute` leaves
  the table's column layout, so the RSVP table draws its rows in flow inside
  the `<tbody>`, the list's box, with a spacer row before each drawn row as tall
  as the rows not drawn above it and one after the last
  ([`flowSpacing`](../../cire/host/src/lib/windowed-rows.tsx); `place` returns
  each row's `end` for it). A spacer under half a pixel is not drawn: the
  browser lays boxes out in 1/64px steps. Pass the spacer's height as an
  accessor: a `<Show>` child that reads it once draws its first height for
  good. The stacked list uses the same flow, so both work alike, and the box's
  border is read through `clientTop`, so rows start inside it.
- **An editor opened in the list is no typical row.** It takes its own guess
  (`guessItem`), never fits the shared estimate, and neither does any pinned
  row; first measured below the stack's foot, a pinned row grows at its foot
  and never moves the page, whichever way the page was going.
- **Draw copies of store rows.** A store written by `reconcile` keyed by a field
  the rows lack writes them in place by position; a row object kept to draw
  would then show another row's arrays. Copy each row, compare the copies'
  text, and keep the old object (and its element) when nothing changed.
- **A view whose own controls move the page holds the reader itself.** Without
  `inPlace`, a change that is not a search, filter, sort or switch of list — an
  editor opening, closing or moving, a save, a read that drops a row — reads
  the row across the stack's foot before the rows redraw and moves the page by
  however far it went (`WindowedReplies` in `RsvpView.tsx`). A second change in
  the same flush (the read, then the editor it closes) keeps the first place.
  Make the writes that open an editor in one turn, with no `flush()` between
  them, so Solid applies them together and the old editor never redraws with
  the new fields before it closes.
- **Measure nothing for print.** Print reads no place from the library, and
  each row measured makes the library place every row after it again: 300 rows
  measured one at a time is 300 passes over the list before the print dialog
  opens. A row drawn for print and still drawn once it is over is measured
  then; left unmeasured, it would sit at its estimate, over or apart from its
  neighbours.
- **Read the stack's foot when what sits above the list changes, not the
  page.** The page's height follows the rows inside the list, which move
  neither the stuck stack's foot nor the list's top. Watch the elements above
  the list and the page's width, and leave a change of the page's height alone:
  reading the foot with a probe costs two forced layouts, and the page grows
  with every row first measured. The foot is read again on each change of
  layout too, and `reveal` aims from the value held, not a probe of its own.
- **Keep a menu's row without counting on focus.** A click on a button need not
  focus it (Safari's does not), so the row whose menu is open stays drawn by
  the menu, until focus is back on its trigger, not by focus alone.
- **Move rows with `insertBefore`, and put focus back after.** Solid 2's
  reconciler moves a node with `moveBefore` where its parent has it, and
  Chromium keeps focus on a node moved that way and scrolls it into view, so
  a focused row kept drawn off screen pulled the page to it when it moved one
  place. The list's box sets an own `moveBefore` of `undefined`, so its rows
  move with `insertBefore`, which takes a row out of the document and puts it
  back; the control inside it is blurred, with focus left on `<body>`. A
  `MutationObserver` on the box hands focus back, without a scroll, when focus
  went nowhere and the control's row was among the rows moved.

The household list does not pass `inPlace`: its search moves the page itself,
after any hold would, so a hold there would change where no search lands. A
list edited where it is read — the guest editor's cards — passes it, and four
more things hold:

- **Key by an identity that survives a reload.** The draft gives every row a
  fresh key on each load, so the cards key by the household's server id and fall
  back to the draft key only for one not saved yet. Under the draft key a reload
  would make every row new, and nothing could be held. The list compares items
  by identity as well as by key, so a reload that hands back new objects under
  the same keys draws the new objects.
- **Hold the reader's row through an edit.** Undo, Discard or a reload can put a
  row back far above the reader. One effect does it: its compute, which runs
  before the DOM is written, reads the row across the stack's foot from the
  box's children, still the old list's; its apply, after, `reveal`s that row
  back to the same offset if it is still in the list and moved. A row that left
  the list holds nothing, so a deleted row is closed over. The compute takes
  the list before the change from its own `prev` argument, so the first edit
  finds a list before it.
- **A row on screen that gains a part grows at its foot.** Its size key changes
  with its part count, so the library sees a row never measured and, its top
  above the stack's foot, moves the page by its whole estimate error. The list
  records such a key as `regrown` and the adjust rule treats it as measured
  again; the page stays still and the new part appears where the reader was
  looking. The key goes when its row does. One left across a change of layout
  makes the row's first measurement in the new layout a measured-again one, and
  the layout change puts the reader's row back with `reveal` either way. A row
  drawn for the first time is never marked: its first measurement must still
  move the page when it lands above the reader, or the list jumps as the page
  scrolls up.
- **Focus a row once the page has come to rest.** `reveal(index, offset, {
  settle: true, signal })` returns a promise that settles when the row is
  drawn and a frame finds it, and the page, where the frame before did. The
  wait reads the page every frame, so only a caller that acts on it asks for
  it; a plain `reveal` scrolls and returns nothing. The caller focuses then,
  and the browser's own scroll places the field by its scroll margins; the
  library takes that scroll as the reader's and stops moving the page for the
  reveal. While the promise is pending, a wheel, touch, press or key from the
  reader cancels the focus, so a reader who scrolls away as the row arrives is
  not pulled back to it, and however the focus ends the editor aborts
  `signal`, which ends the wait on the next frame. A row drawn already is
  focused at once. `onRowAdded` hands each row to the caller
  as it enters the box, to restore what the browser dropped when it left, such
  as a table's sideways scroll.

The `GuestsStack.*.browser.test.tsx` files in `cire/host/tests/components/`
hold one case for each, on 300 households ([[browser-tests]]); `cire/host/DESIGN.md` §Long lists
draw near the screen says what a host sees. The browser's find in page cannot
find a row that is not drawn: on Households the list's own search does, and on
Edit "Fix N errors" goes to an error wherever its card is; the cost the owner
accepted on englishstreetventures/osn#2602.

## Motion follows the input

How long a motion takes depends on what the reader is holding, not on how wide
the screen is.

| Input | Setting | Rule |
|---|---|---|
| Fine pointer — a mouse or a trackpad (`@media (pointer: fine)`) | A desk; the reader is working and waits on each motion before the next click | Shorter. Every cire app runs 90 / 150 / 200ms here against 120 / 200 / 320ms on touch ([[cire-host-portal-layout]], `cire/host/DESIGN.md` §4) |
| Touch | A phone in the hand; the reader is reading, not working | The longer ladder, and gestures that behave like the platform's own (below) |

`pointer: fine` reads the *primary* pointer, so a touch laptop driven by its
trackpad gets the desk pace. Switch the duration tokens under the query rather
than writing a second set of utilities: every motion that already reads a
`--dur-*` token follows the input for free, and one written as a literal or as
Tailwind's bare `transition` (150ms) does not. A written literal fails
`house/no-literal-motion` in `bun run lint`, and
`scripts/check-motion-literals.ts` in CI for stylesheets and Astro files; the
bare `transition` passes both ([[house-lint-rules]] §Literal motion). All four cire apps — the two
portals, the guest site and the marketing site — carry the same ladder and the
same `pointer: fine` block, and `cire/vendor/tests/styles/tokens.test.ts` fails
if any copy differs.

`Modal`'s exit runs the same on both. Cire sets `--ui-modal-exit` to its desk
`--dur-base` (150ms) under the query, and on touch `Modal` falls back to its
own 150ms, so a dialog closes alike at a desk and in the hand
([[component-library]] §Overlays: `Modal`). `Dialog`, `Popover`, `Tooltip` and
the default `DropdownMenu` read `--ui-dur-*` ([[design-tokens]] §Motion), not
cire's ladder, so they keep one pace on every input. The accent
`DropdownMenu`, cire's own menus, pops on the app's `--dur-fast` and so follows
it ([[component-library]] §DropdownMenu).

### A gesture follows the finger, and the finger's speed outlives it

What iOS does, measured from UIKit (`blog.justinbuilds.mov/ios`) and what a
hand-built gesture here copies:

- **Past an edge, damp; never stop.** Content dragged past its end moves
  `c·x·d / (d + c·x)` for a finger `x` past the edge on a view `d` long, with
  `c = 0.55` for touch: 55% of the finger's travel at first, then less, never
  more than `d`. A hard clamp reads as the gesture breaking.
- **Release into a spring that starts at the finger's speed.** A fixed-length
  ease starts at its curve's own speed, so a fast flick brakes on release and a
  slow drag jumps forward. A spring given the release velocity carries on
  smoothly. Critically damped for a page — a page should not bounce.
- **Let a moving thing be caught.** A touch on content that is still settling
  stops it where it is and hands it back to the finger; an ease restarted from
  zero speed stalls for a frame instead.

A CSS transition takes no velocity, but its easing can carry one: at release,
sample the spring from the release speed into a `linear()` easing and set it,
with the spring's settle time, as the transition. Put a stop a millisecond in
on the spring's tangent, so the first frame moves at the finger's speed
exactly, and end the curve where a fast release would pass its target.
`settleCurve` in [`spring.ts`](../../shared/ui/src/lib/spring.ts) does this, with `rubberBand`
and `bandSlope` beside it; the cire guest site's event sheet settles its swipe
on it ([[cire-invite-designs#The event sheet]]), and `@shared/ui`'s `Dialog`
sheet its drag down ([[component-library#Overlay components (Dialog, Popover, Tooltip, Tabs)]]).
Because it is a transition, the
stylesheet's reduced-motion clamp reaches it with no `matchMedia` check, and a
catch reads the moving thing's place off its computed `transform`. `linear()`
needs Chrome 113, Firefox 112 or Safari 17.2; below that, a `cubic-bezier()`
whose first handle has the same slope (`y1 / x1`) leaves at the same speed.
A release moving away from the target makes that slope negative, and the
fitted handle can then dip further the wrong way than the spring does; shorten
`x1` until the curve's lowest point is the spring's.

Check each stretch between two stops at more than its midpoint. A stretch
over a dip, or over the bend where the spring stops speeding up, can sit on
its chord at the midpoint while straying tens of pixels elsewhere, and a
check that only halves on a miss must also stop at some shortest gap: near
the start of a very fast release the tangent stop alone strays past the
tolerance, and halving forever overflows the stack.

### A toggled box can fade out of `display: none` in CSS alone — outside the top layer

`display` is discrete, so a transition on a box that goes to `display: none`
normally has nothing left to paint. `transition-behavior: allow-discrete` on
`display` holds the old value until the other transitions have run, and
`@starting-style` gives the opening a from-state. The times come from a motion
token ([[design-tokens]] §Motion; cire's `--dur-*` in a cire app):

```css
.menu {
  display: none;
  opacity: 0;
  transition:
    opacity var(--ui-dur-fast),
    display var(--ui-dur-fast) allow-discrete;
}
.menu[data-open] {
  display: grid;
  opacity: 1;
  @starting-style { opacity: 0; }
}
```

Chrome 117, Safari 17.5 and Firefox 129 run it; an older engine drops the
`transition` declaration and toggles at once, which degrades rather than
breaks. Give the closed state `pointer-events: none`, or the fading box still
takes a tap.

This does **not** extend to a `<dialog>` or a `popover`. Leaving the top layer
also needs `overlay` in the transition, and `overlay` is Chrome and Edge only —
which is why `Modal` defers `close()` in script (its overlays section in
[[component-library]]).

### A pseudo-element escapes a `*` reduced-motion clamp

Each app's reduced-motion block selects `*, *::before, *::after`, and no other
pseudo-element matches it. An animation on `::details-content`, `::backdrop`,
`::marker` or a `::view-transition-*` keeps running for a reader who asked for
none. Declare such an animation inside
`@media (prefers-reduced-motion: no-preference)` instead of relying on the clamp
to undo it. A view transition needs the script to check too: outside that block
its pseudo-elements fall back to the browser's own 0.25s fade, so the script
that would start one checks `matchMedia("(prefers-reduced-motion: reduce)")`
and applies the change at once instead (`@cire/ui`'s `lib/theme`).

### A view transition takes every press until it ends

While `document.startViewTransition` runs, the browser draws the page as
snapshots and hit-tests those, not the page: every press lands on `<html>`,
whatever is under it, and `elementFromPoint` returns `<html>`. A menu or popover
left open under the transition reads that press as one outside it and closes.
`pointer-events: none` on `::view-transition` does not help when the root is
captured, as it is by default: the live page under the overlay takes no press
either.

So keep the transition short, end every animation in it on the same token —
time `::view-transition-group(root)` with the snapshots, or it runs the
browser's 0.25s and holds the pointer that long — and drop a press on `<html>`
while it runs: a capturing `pointerdown` listener on `window` that calls
`preventDefault()` and `stopImmediatePropagation()` until `finished`
settles. The press is not replayed; the person makes it again after the fade.
No `pointerdown` listener added after that one sees it, so a dismiss handler
that listens for `pointerdown`, as UI SDK's does for a mouse press, does not
fire, and focus stays where it was. UI SDK adds its listener when its first
popup opens, so the hold has to be in place first: `@cire/ui`'s
`createPreferences` adds it once, for the page's life, before a portal can
open a popup, and it acts only while a fade runs (`cire/ui/src/lib/theme.ts`). The `click` that follows still reaches `<html>`, so a popover
that closes on a `click` outside it still closes.

A second `startViewTransition`, or a change of viewport size once the
transition's first frame is on screen, skips a running transition. The skipped
one still runs its update, and its `ready` rejects (`AbortError` or
`InvalidStateError`). Give `ready` a handler, or each skip surfaces as an
unhandled rejection, which fails a Vitest run; `endIfStalled`
([[#A resize can stop a view transition before its first frame]]) gives it one.

`@cire/ui`'s `lib/theme` does all of this for the portals' theme cross-fade
(`cire/host/DESIGN.md` §4). In `cire/host`,
`tests/components/ProfileMenu.crossfade.browser.test.tsx` checks that the press
lands on `<html>` with `pointer-events: none` on `::view-transition`, that the
open menu survives a press mid-fade and the `click` still reaches `<html>`, that
the listener goes when the fade ends, and that two quick choices or a resize
mid-fade raise no rejection.

### A resize can stop a view transition before its first frame

Between a view transition's update and its first frame, the browser draws
nothing. A change of viewport size that lands just before the transition, or in
that gap, can leave Chromium there until it gives up, four seconds later
(`TimeoutError: Transition was aborted because of timeout in DOM update`). The
page has changed and does not show it: no frame is drawn, no `ResizeObserver`
fires and no press lands. Timers still run, so script can end it.

*Measured 2026-12-29 — a bare page at 3440px, Chromium headless shell 1248 on macOS with its GPU process at background priority: 3 of 44 transitions stopped with a resize just before, 5 of 40 with one just after, 0 of 52 with none*

Pass every same-document transition to `endIfStalled`
(`@cire/ui/lib/view-transition`). It skips one that shows no frame half a second
after its update, and counts from the update, so a slow update is never cut
short. It handles `ready`, and leaves an update that throws to be reported.
`@cire/waves` does not depend on `@cire/ui`, so its Gilded wave keeps the same
bound itself (`STALL_MS` in `cire/waves/src/gilded/gilded.ts`).

To stop a page the same way in a test, hold the update callback: return a
promise that stays pending. The page is then stopped by the browser itself, and
draws again on `skipTransition()`
(`cire/ui/tests/lib/view-transition.browser.test.ts`).

### Read a `popstate` in the handler that changes the route

Chromium runs the listeners on `window` in the order they were added, whatever
their `capture` setting, and Solid's update runs between two of them. A
component's own `popstate` listener therefore hears the event after the router's
handler has changed the page. Read what the event says, such as
`hasUAVisualTransition` for a swipe the browser has already animated, at the top
of the handler that changes the route: `cire/host`'s `OrganiserApp` calls
`noteBrowserSwipe` first (`cire/host/src/lib/browser-swipe.ts`).

A `popstate` the test dispatches itself does not show a mistake here. Go Back or
Forward for real, as `cire-window-sizes` does.

### A named part paints over the page's bars while a view transition runs

Each element with a `view-transition-name` becomes a group of its own, painted
above the root picture, and no ancestor's clip or sibling's `z-index` reaches
it. A part that sits under a sticky or fixed bar — a long column scrolled under
the view bar, a list running under a phone's tab bar — paints over the bar
until the transition ends. Name the bars too, and lift their groups above the
others (`::view-transition-group(<bar>) { z-index: 1 }`). To keep a bar live,
so a glide under way in it carries on, drop its old picture
(`::view-transition-old(<bar>) { display: none }`) and leave the new one
unanimated: the old picture is a still, and cross-fading it against the live
one shows two copies of whatever moves. Give a name only while the transition
runs, under a class on `<html>`, so another transition on the page never
captures the part on its own. `cire/host`'s seating switch does all three
(`cire/host/src/components/seating/seating-swap.css`, `cire/host/DESIGN.md`
§4).

A part a lazy chunk draws must be loaded before `startViewTransition` is
called: the new picture is taken as soon as the update returns, so a chunk
still in flight leaves its loading row in the picture. Load it first, then
start the transition, and apply whichever state is asked for when the update
runs rather than the one asked for when it was scheduled.

### A box grown to `auto` holds its clip only while it grows

`interpolate-size: allow-keywords` lets `height` transition from `0` to
`auto`, so a `<details>` body can grow open with no measuring. Three things go
wrong if it is written the obvious way:

- **The clip stays.** The growing box needs `overflow: clip`, or its content
  spills past it until the height catches up. Left on at rest, it cuts a focus
  ring at the box's edge and a row lifted by a drag. Let it go when the growth
  ends: list `overflow` in the transition with a duration of `0s`, a delay
  equal to the growth, and `transition-behavior: allow-discrete`, so the
  closed state's `clip` holds through the delay and steps to `visible` at its
  end.
- **The fallback steps.** Only Chrome and Edge have `interpolate-size`. With
  `allow-discrete` on the transition, an engine without it treats `0` to `auto`
  as a discrete change and swaps it partway through. Put the height, the clip
  and `interpolate-size` itself inside `@supports (interpolate-size:
  allow-keywords)`, so elsewhere the height never changes and the box opens at
  once.
- **A frame round it chases it.** A box that animates its own height to its
  content, such as `createAutoSize()`'s frame, sees each frame of the growth
  as a change of content and starts a fresh transition from the last height:
  it trails the growth, its clip cuts the content's foot, by 50px on one
  short panel, and it catches up a transition later. `createAutoSize()`
  follows with no transition of its own while a `<details>` inside it grows
  (its `::details-content` is shorter than the body it holds) and for the
  change straight after. A disclosure that opens at once is an ordinary
  change to it.

*Measured 2026-11-11 — a throwaway browser-tier probe in `cire/host`: a `createAutoSize()` frame round "Arrange tables" with a line above and below, 360px wide, motion scale 1, before the follow. The committed `tests/components/ModuleShell.disclosure.browser.test.tsx` holds the growth at set points and fails without the follow.*

Chromium does not list a transition on `::details-content` in
`getAnimations()`, so a test holds the opening through DevTools' `Animation`
domain and reads it at set points ([[browser-tests]], which also lists its
tests). `@cire/ui`'s `Disclosure` is the reference (`cire/host/DESIGN.md` §4).

## Server-rendered islands

An Astro island hydrated with `client:load`, `client:visible` or `client:idle` is
rendered once in the Worker before it reaches the browser. Solid's server build
runs that render, and some primitives behave differently there than the unit tier
shows. A `client:only` island (the `@cire/host` and `@cire/vendor` apps) never
renders on the server, so none of this applies to it.

### An async read fetches in the Worker, and the browser never does

Solid's server build runs an async memo during the render, and Astro's Solid
renderer (`@astrojs/solid-js-renderer`, through `renderToStream`) waits for
every pending read before it sends the island. The HTML waits on that request,
and hydration adopts the server's value, so the "fetch on mount" the code reads
as never reaches the browser.

For a request that belongs in the browser, start it in `onSettled` (a no-op in
the server build) and write the result to a signal. Not an async memo read
again after hydration either: the renderer adds no boundary of its own, so a
read going back to pending holds the island's nearest `<Loading>`. Better
still, pass data the page's route already fetched down as props and fetch
nothing. `cire/invites/src/components/invite-retry.ts` is the worked example
([[cire-invite-builder#Guest rendering (SSR)]]).

The unit tier cannot see any of this: its happy-dom and jsdom projects compile
Solid for the browser. `@cire/invites` has an `ssr` Vitest project for it
(`*.ssr.test.tsx`, see [[testing-patterns]] and [[cire-development#Tests]]),
which renders an island through Astro's own Solid renderer and can assert that
no fetch ran.

### Sharing state between islands

Two islands on one page share no Solid root, but they do share modules: the
client bundle loads each module once per page, so a signal created at the top
of a module both islands import reaches both, whichever hydrates first. Two
rules make that safe.

- **Never write it in the Worker.** On the server, a module-scope signal is a
  plain closure that lives as long as the isolate and is shared by every
  request it serves, so one request's value would reach the next one's HTML.
  The setter returns early when `typeof window === "undefined"`.
- **Hold it back until the reader has mounted.** Hydration keeps the server's
  text node for a string an island renders, rather than writing it, and keeps
  the server's attributes too: `@solidjs/web`'s `setAttribute`, `className`
  and `style` return early while hydrating. So an island whose
  first client render reads a value the server did not have keeps the
  server's words, or its `class`, `style` and `aria-*`, with nothing to change
  them later. Gate the read on a `mounted` signal set in `onSettled`.

The other way across is a payload-less window event that tells listeners to
re-read the server (`CLAIM_SESSION_EVENT` in `cire/invites`). Use the event
when the listener needs fresh server data anyway; use a shared signal when the
writer already has the answer and a re-read would only cost a request.
`cire/invites/src/components/returning-household.ts` is the worked example
([[cire-invite-designs#Returning households]]). Its `.ssr` test proves the first
rule. `tests/frames/InviteHeader.hydrate.test.tsx` proves the second: it
starts each pack's hero on the server's own HTML with the household already
known, in the `unit-hydrate` project ([[testing-patterns#Test environments]]).

## Client caches of server rows

A client cache of server rows that re-reads them — on mount, after a thread, on
"load more" — replaces its rows with the answer rather than merging the answer
into them. A merge keeps every held row the server has stopped returning, and
those are exactly the rows the caller has lost access to: an organisation left,
a wedding deleted. Keep the place by re-reading as many pages as are held, not
by keeping old ones, and clear the rows on a failed read rather than leaving
them behind an error. `cire/vendor/src/lib/enquiry-inbox.ts`, the organiser
caches ([[cire-host-portal-layout#Organiser client caches: stale-while-revalidate]])
and Musubi's page cache ([[#Page data: one cache, keyed by the session]])
follow it.

## Page data: one cache, keyed by the session

`@musubi/social` reads its data pages' rows — Connections' tabs, Discover,
Organisations, an organisation and its roster, Settings' Connected apps and
Security — through one module-level cache (search, the shell's prompts and
the bare routes read on their own), `src/lib/page-cache.ts`, with the queries
in `src/lib/page-data.ts` and Security's in `src/lib/security-data.ts`. A page shown again draws its last rows at once and
reads them again behind them; a first load draws as many placeholders as that
page last landed, one when nothing is known. A page whose rows differ in height
passes `pageQuery` a `rowKinds` reader too, and its placeholder draws each row's
kind in order (`placeholderKinds`): Settings' Connected apps, whose row with an
app's removal link is taller. For an account with several profiles that
placeholder draws each profile's heading over one block instead, since the
profiles are known before their apps.

- **Scope.** Entries belong to the session object `AuthProvider` holds. One
  session object stands for one account and one active profile: signing in,
  switching profile, a profile reset, signing out and the session ending each
  replace it or take it away, and a silent token renewal does neither. Any
  change clears every entry, every row count and every read still out, and
  keys carry the scope too. A mutation takes `scopeMark()` before its request
  and passes it to `update`, which writes nothing once the scope has moved.
  The shell mounts `PageCacheScope` (inside `ShellNotices`, which it keeps
  across navigation and the breakpoint switch), so the cache follows the
  session with no page mounted and is cleared when the shell goes (a bare
  route). Not
  `activeProfileId`: it lags the session it belongs to and is `null` for a
  moment after every sign-in.
- **Plain fields and version signals, not an async memo.** The cache keeps
  its rows in plain fields behind version signals written with `ownedWrite`,
  so a read never suspends to a `<Loading>` (see
  [[#Lazy Loading]] on reads under someone else's `<Loading>`), and a cached
  page paints with the navigation's own commit. An answer that repeats rows
  already held keeps those row objects (`keepSame`), so `<For>` keeps their
  elements and focus. A read behind rows on screen sets no `aria-busy`; a
  first load and a `refresh` do.
- **When it reads.** A show — the page mounts, its arguments change, or the
  scope changes — joins a read already out, or sends one: a first read with a
  placeholder when nothing has landed, a read behind the rows otherwise. A
  change of the entry's state is never a show, so a failed read is not sent
  again by itself. Each visit costs one read, as a read made on mount would.
  A route's `preload` (hover at rest 20 ms, focus or touch of a link, and
  navigation, through `@solidjs/router`'s anchor listeners) sends a read only
  for rows never read: landed rows are read again when shown, and a failed
  read is tried again when shown, not on every hover. The preload lives in
  the page's own module and `App.tsx` imports it through the same
  `import()` as the page: a new dynamic-import site from the entry splits the
  entry chunk, as [[#Lazy Loading]] records for the dialogs.
- **After a mutation.** `update` writes the known outcome (a row gone, a
  rename) and drops any read that may predate it; `invalidate` reads again
  now for a page on screen, `refresh` does so with the rows marked
  `refreshing`, and `drop` forgets a deleted organisation so its stale link is
  a first load. A row action (`src/lib/row-actions.ts`) is busy from its
  press, waits for a read in flight (`settled()`) and acts only on a row still
  there.
- **Why not the router's `query()`.** `@solidjs/router` 2's `query()`
  reuses an entry for five seconds outside back and forward, then waits on
  the network again; it has no notion of a session and sweeps entries after
  three minutes (`PRELOAD_TIMEOUT` and `CACHE_TIMEOUT` in its
  `dist/data/query.js`). The router still drives preloading.

- **A view from another package.** `@osn/auth-ui`'s Security views take
  their read as a `SettingsRead` (`osn/auth-ui/src/settings-read.ts`); without
  one they read for themselves. Each write tells the read how it ended: an
  exact outcome is written, `"unchanged"` keeps the rows on the screen that
  wrote until they are read again (forgotten if that screen has gone),
  `"unknown"` forgets them, so no screen shows a row a write may have changed;
  a write that settles under a newer session is `"unknown"`. `useSettingsRead`
  (`src/lib/security-data.ts`) builds one from a page query.

`tests/lib/page-cache.dom.test.tsx` holds each way the cache can fail, the
scope refusals first; `tests/components/PageCacheScope.dom.test.tsx` holds them
through the real `AuthProvider`, and `tests/components/SecurityCache.dom.test.tsx`
and `SecurityCacheScope.browser.test.tsx` hold them for Settings' Security;
[[social]] §Page data lists the queries and what each mutation writes.

## Source Files

- [shared/ui/src/ui/](../../shared/ui/src/ui/) — Zaidan component primitives
- [shared/ui/src/lib/utils.ts](../../shared/ui/src/lib/utils.ts) — the `clsx()` re-export
- [pulse/web/src/lib/ui.ts](../../pulse/web/src/lib/ui.ts) — shared UI tokens
- [osn/auth-ui/src/Register.tsx](../../osn/auth-ui/src/Register.tsx) — shared registration component
- [osn/auth-ui/src/SignIn.tsx](../../osn/auth-ui/src/SignIn.tsx) — shared sign-in component
