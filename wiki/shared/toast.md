---
title: "Toasts — @shared/toast and the --toast-* contract"
tags: [systems, frontend, accessibility, design-system]
related:
  - "[[index]]"
  - "[[drag-and-drop]]"
  - "[[component-library]]"
  - "[[design-tokens]]"
  - "[[cire-invite-builder]]"
  - "[[browser-tests]]"
  - "[[component-lab]]"
  - "[[cire-registry]]"
  - "[[cire-upgrades]]"
  - "[[cire-checklist-tasks]]"
  - "[[cire-budget]]"
  - "[[rsvp-dwell-and-saved-announcement]]"
last-reviewed: 2026-12-25
---
# Toasts — `@shared/toast` and the `--toast-*` contract

Transient confirmations and errors across every frontend. An internal package
since 2026-08-21, replacing [solid-toast](https://github.com/ardeora/solid-toast)
(unmaintained since 2023).

## Why we own it

Three concrete costs, all visible in the code it replaced:

- **A hardcoded `z-index: 9999`.** solid-toast spread its own
  `defaultContainerStyle` onto the container's inline `style`, and inline style
  beats a Tailwind utility — so `containerClassName={Z_CLASS.TOAST}` was
  *silently inert* and cire's toasts sat above the consent banner, the one layer
  they must never cover. The only override that won was `containerStyle`.
- **`!important` as the only way to theme.** The cire invite carried
  `!bg-surface-raised !text-text !border-border !font-body`, which existed purely
  to out-shout the library's inline defaults.
- **No contrast story.** Four of the six mounts passed no styling at all and
  rendered a white pill in dark apps.

## The API

```ts
import { toast, Toaster } from "@shared/toast";

toast.success("Saved");
toast.error("Could not save");
toast.info(msg); toast.warning(msg); toast.loading(msg);

toast.success("Saved", {
  duration: 6000,          // ms; `Infinity` pins it
  id: "save",              // stable identity — re-raising UPDATES in place
  dismissible: true,       // adds a close button
  action: { label: "Undo", onClick: undo, ariaLabel: "Undo deleting “Venue”" },
  politeness: "polite",    // overrides the per-tone default; "off" silences it
});

toast.dismiss(id?);        // animate out; no id dismisses everything
await toast.promise(save(), {
  loading: "Saving…", success: (v) => `Saved ${v}`, error: (e) => `Failed: ${e}`,
});
```

`toast.promise` re-throws on rejection — the toast reports on the promise, it
does not handle it. Swallowing would turn a failed save into a caller that
believes it succeeded.

A toast whose action is the user's way forward pins itself
(`duration: Infinity`) and sets `dismissible: true`: one that leaves on its own
takes the action with it. Cire's gift page does this for a cash fund that closed
under the guest, whose **Refresh** re-reads the list ([[cire-registry]]). A toast
with no action pins itself the same way when its message is the user's next
step and nothing else on the page says it: the cire portal's return from Stripe
does this for a payment it is refunding automatically, and its message, a
`JSX.Element` like any toast's, carries the address to write to as a `mailto:`
link drawn with `@cire/ui`'s `proseLinkClass()`, the portal's one look for a
link inside a sentence ([[cire-upgrades]]). Because it is the only notice of
that refund, it waits until no modal dialog is open before it is raised (the
warning below).

An undo toast is the other case: its life *is* the time in which its action
means anything, so it keeps a dwell and no close button. The cire portal raises
one for each one-click delete — a checklist task, a budget line, a gift, a vendor
(`cire/host/src/lib/undo-delete.ts`) — with `duration: 5000`,
`class: "undo-toast"` and an **Undo** action whose `ariaLabel` names the row
("Undo deleting “Book the venue”"), since several can be up at once. The row
leaves the list at once, and the delete is sent only once that toast has left
the queue without Undo: the helper watches `toasts()` rather than running a
timer of its own, so the store's clock, with its hover and focus pauses, is the
undo window, and a toast beyond the `Toaster`'s `limit` still runs out on time.
A ✕ pressed with no pointer — a click whose `detail` is 0, from Enter, Space or
a screen reader — moves focus to the toast's Undo, found by its
`data-toast-id`: the container sits at the end of the page, past every row, and
focus inside pauses the clock, so a keyboard user reaches Undo and keeps it. A
page left with one up sends its delete on `pagehide`, with `keepalive`. Signing
out sends it first and waits for the answer, three seconds at the longest, since
a delete sent after the session has ended is refused (`settlePendingDeletes`,
called by `signOutToLogin`); one pressed during that wait goes at once, with no
toast. `settleDelete` does the same for one row, and takes its toast down: the
portal calls it when a vendor is added to the budget and the server answers with
a line that is being deleted, and before an enquiry or an add goes to the
listing of a vendor that is being deleted. A delete answered 404 counts as done, since a co-host sent theirs first. A refused delete says so on its own screen, or in a
toast when that screen has been left (`cire/host/src/lib/delete-refusal.ts`). Undo
puts the same row back, since nothing has left the server, hands focus to the
restored row's ✕, and raises a second toast so the restore is announced in a
live region of its own. A toast holding a live Undo leaves at once: the
portal's stylesheet makes `.undo-toast.ui-toast--leaving` `display: none`.
Where the stack grows from the bottom edge (`column-reverse`), the oldest toast
sits nearest it. See [[cire-checklist-tasks]] for what holds the task reads
back meanwhile.

Four behaviours worth knowing, all of them bugs first:

- An upsert **replaces** the toast's options rather than merging over them. A
  merge lets the previous state leak: `toast.promise` turning a `loading` (pinned
  at `Infinity`) into a `success` would carry that duration across and pin the
  result on screen for ever.
- Re-raising an id mid-exit **cancels the pending removal**. Without that, the
  revived toast dies a moment later when the stale timer fires.
- **Hover and focus cannot touch a leaving toast's clock**: once `dismiss` has
  marked it, `pause` and `scheduleDismiss` do nothing, so its removal always
  runs. The row `dismiss` replaces can still hold focus, and Chromium fires its
  `focusout` inside the store's write. Without the guard, that starts a dwell
  which outlives the toast and ends the next toast raised under the same id —
  in tests, where `resetToasts()` restarts ids at `t1`, the next test's toast.
- **The store owns the auto-dismiss clock**, and there is no per-`Toaster`
  default duration. `upsert` schedules; a mounted item only pauses on
  hover/focus and resumes what it stopped.

  That last one is a correction. The clock used to live in the item, behind a
  `createEffect` that appeared to restart on a tone change but tracked nothing —
  `props.toast` is a plain object. It worked only because an update replaces the
  toast object and `<For>` remounts the row, a mechanism nobody would know not to
  "optimise" away. Worse, an item-owned clock never starts at all for a toast
  that never mounts: a burst raised inside one Solid batch leaves everything past
  the `Toaster`'s `limit` un-rendered, un-clocked and in the queue for the life of
  the page, and a paused toast pushed out of the visible window unmounts without
  `onMouseLeave` ever firing. The queue is also capped (`MAX_QUEUED`), so a
  degraded backend pumping error toasts at a long-lived tab cannot grow it
  without bound.

## The `--toast-*` contract

The package serves two token vocabularies — shadcn names in `@musubi/social` and
`@pulse/web`, cire's own in `@cire/*` — so it hardcodes neither. It styles itself
from its own custom properties, each with a neutral fallback, and every app maps
its vocabulary onto them once:

| Variable | What it is |
|---|---|
| `--toast-surface` | The toast's background |
| `--toast-ink` | Message colour |
| `--toast-border` | Border |
| `--toast-radius`, `--toast-shadow`, `--toast-font`, `--toast-font-size` | Shape and type |
| `--toast-enter-duration`, `--toast-exit-duration` | The in/out animation, 160ms each by default |
| `--toast-enter-easing` | The arrival's curve, `ease-out` by default |
| `--toast-action-case`, `--toast-action-tracking` | The action's label: `uppercase` at `0.08em` by default |
| `--toast-action-radius`, `--toast-action-size`, `--toast-action-weight` | The action's corner (just inside the toast's), type size (`0.78rem`) and weight (the toast's) |
| `--toast-focus` | Focus ring on the action/close buttons |
| `--toast-accent-success` / `-error` / `-warn` / `-info` | The tone mark's colour |
| `--toast-mark-warn` | Warning's triangle, where it differs from `--toast-accent-warn`: a light theme whose warn ink reads brown as a fill sets an amber here. Falls back to `--toast-accent-warn` |
| `--toast-mark-warn-ink` | The "!" painted over the triangle's cut-out, for a fill too light for the surface to read on. Unset, the "!" is a hole onto the surface |

```css
/* musubi/social, pulse/web — the shadcn ramp */
--toast-surface: var(--popover);
--toast-ink: var(--popover-foreground);
--toast-accent-error: var(--destructive);

/* cire — the derived invite palette */
--toast-surface: var(--color-surface-raised);
--toast-accent-error: var(--toast-error);      /* note the alias; see below */
```

**Styled in plain CSS, not Tailwind.** Everything the toast paints reads a
`--toast-*` with a neutral fallback, so the package compiles no utilities and a
consumer needs no Tailwind config for it — one line,
`@import "@shared/toast/toast.css";`, in its global CSS (the guest site's is in
`styles/page.css`, which each frame's sheet holds and loads after the first
paint), plus the mapping.
Utilities would instead put the package's classes inside every consumer's
content scan, across two token vocabularies; that is the problem the `ui-*`
contract solves for the shared packages that do spell them, and
[[design-tokens]] is where that arrangement is written down.

Class names, for a test or a rare app-side override: the container is
`.ui-toaster` with a `.ui-toaster--<position>` modifier, and a toast is
`.ui-toast` with `.ui-toast--<tone>` plus `.ui-toast--leaving` while it animates
out. Its parts are `.ui-toast__glyph`, `.ui-toast__sr`, `.ui-toast__message`,
`.ui-toast__action` and `.ui-toast__close`. The glyph slot holds one SVG,
`.ui-toast__mark` (`.ui-toast__spinner` too for loading), whose filled shape
is `.ui-toast__mark-ground` and whose painted "!" is `.ui-toast__mark-ink`. A
toast also carries
`data-toast-id`, the id `toast()` returned, so the code that raised it can find
it.

## Contrast, and the gap this closed

`derivePalette` in `@cire/theme` enforces WCAG contrast on what it emits, but
`--color-error` and `--color-success` are walked against `card`
(`--color-surface`). **A toast paints on `--color-surface-raised`**, which is
derived as `card ± 0.05` lightness and sits outside that walk — the same gap
`RESIDUAL_PAIRS` documents for `ink` and `gilt`.

That was not theoretical. On the built-in **jewel** preset, `--color-success`
measures **4.29:1** against the raised surface — under the 4.5 text minimum.
Every jewel invite that raised an RSVP confirmation rendered a sub-threshold
green.

So `derivePalette` also emits `--toast-surface`, `--toast-ink`, `--toast-border`,
`--toast-error` and `--toast-success`: identical in hue and chroma to the page's
pair, so an organiser's red is still their red, but walked against the surface
the toast actually sits on. A scheme that already works gets its colours back
untouched (`evergreen`'s two pairs are byte-identical). Because the names are in
`DERIVED_TOKENS`, they ride the existing `ALLOWED_THEME_VAR_KEYS` allow-list, the
`styleAttr` injection gate and `applyPaletteToRoot`'s stale-key tracking — no new
CSS sink.

> [!warning]
> `derivePalette` emits `--toast-error` / `--toast-success`; the package reads
> `--toast-accent-error` / `--toast-accent-success`. `cire/invites`'s
> `global.css` aliases between them, and that alias is load-bearing: without it
> the package falls back to its built-in green, which measures **2.9:1** on
> evergreen's raised surface. The browser test below catches exactly this — it
> did, on its first run.

## Accessibility

- **Tone is never hue alone.** Each tone leads with a differently-*shaped*
  mark, an inline SVG with `aria-hidden`, and an `sr-only` word is read in its
  place — following `@shared/ui`'s `Notice`. Success, error and info are a
  disc in the tone's accent with a check, a cross or an "i" cut out of it;
  warning is a triangle with an "!" cut out; loading is a faint ring with an
  arc turning on it, about the mark's own centre. `error` and `warning` are
  exactly the pair red-green colour blindness collapses, which is why warning
  alone is a triangle. The owner chose this set and its size, 1.15em, from
  marks rendered on Musubi's and cire's themes (englishstreetventures/osn#2644).
- **The cut-out is a hole**, made with an SVG mask, not a stroke in the
  surface's colour: the mark shows whatever the toast paints behind it, in
  every app, with no second copy of `--toast-surface` to keep in step. Each
  mask takes an id from `createUniqueId()`, since several toasts can be up at
  once. Under `forced-colors` the mark keeps its own paint
  (`forced-color-adjust: none`) in `CanvasText`, so the hole still shows the
  forced surface.
- **The mark's slot is one line tall** (`height: 1lh`), so the mark sits
  centred on the message's first line however many lines it wraps to. The
  close button draws Lucide's `x` at the text size inside `0.375rem` of
  padding, so its box is `1em + 0.75rem` square: 25.6px at the default
  `--toast-font-size` (0.85rem), and at least the WCAG 2.5.8 24px minimum
  while an app keeps that size at 0.75rem or more.

  *Measured 2026-12-01 — `getBoundingClientRect()` of `.ui-toast__close` in
  the lab's `shared/toast/Marks` story, Chromium, 16px root.*
- **Errors interrupt, confirmations wait.** `role="alert"` +
  `aria-live="assertive"` for `error`; `role="status"` + `polite` otherwise. The
  thing the user just did did not happen — that is worth interrupting for; a
  confirmation is not. Override per call with `politeness`. `"off"` paints the
  toast and announces nothing, for a message the page says aloud somewhere
  else: cire's RSVP save toast ([[rsvp-dwell-and-saved-announcement]]). It is
  for any tone but `error`, which keeps `role="alert"` whatever `politeness`
  says.
- **The dwell pauses** on hover and on focus-within, so a toast can't expire
  mid-sentence.
- **Motion is opt-out at the source**, not only via an app's global clamp:
  animations collapse to ~0.01ms under `prefers-reduced-motion: reduce` (near-zero
  rather than `none`, so `animationend` listeners still fire). The loading
  arc then rests where it starts, at the top right.

## Mounting

One `<Toaster>` per page, as a sibling of your modals at the page root.

The container is `position: fixed` and **portalled to `<body>`**. That matters: a
`transform`, `filter`, `contain` or `will-change` on any ancestor makes that
ancestor the containing block for a fixed descendant — and a stacking context
with it — so a toast mounted inside an animated section is positioned against
that section and stacked inside it, below every page-level overlay, whatever
`z-index` it carries. That is exactly what put cire's RSVP toast behind the sheet
it fires under (the unlock reveal moves the events section with a `transform`).
The portal makes it robust by construction.

The centred positions (`top-center`, `bottom-center`) set both side insets and
centre the container with auto margins and `width: fit-content`. Never place
one at `left: 50%` with a translate: a shrink-to-fit box offset by half the
viewport may use only the other half, and on a phone that leaves the message of
a toast with an action a letter wide.
`cire/invites/tests/components/gift-registry/GiftRegistryPage.browser.test.tsx`
checks the message keeps its width at 375px.

The package sets **no `z-index`**. Pass the layer as a class —
`class={Z_CLASS.TOAST}` — so it participates in the consumer's own stacking
order. For cire that order is `STICKY_RAIL (20) < TOAST (150) < CONSENT (200)`;
see `cire/invites/src/lib/z-index.ts`, and
[[top-layer-over-z-index-stack]] for why that scale has no modal layer at all.

### `topLayer`, for an app with `showModal()` dialogs

A z-index is only half the ordering once an app has a `<dialog>` opened with
`showModal()` — which is every app using `@shared/ui`'s `Modal`. Such a dialog
paints in the **top layer**, above every stacking context in the document by
definition, so no number on the container reaches over it. Cire's RSVP save
toast fires while the sheet is still open for its dwell, and was raised behind
the reply it confirms.

`topLayer` makes the container a `popover` and shows it whenever there is a
toast to show, so it enters the top layer **after** any dialog that was already
open — top-layer order is entry order. It is off by default, because it changes
how the container is painted and an app with no top-layer dialogs gains nothing
from it. The `z-index` still decides everything outside the top layer, so pass
both.

> [!warning]
> **It buys paint, not reach.** A modal dialog makes every node outside it inert
> — not hit-testable, not announced by assistive technology — and the top layer
> is no exemption. While such a dialog is open the toast is *seen and nothing
> more*: its close button does not respond, and a screen reader never reads it.
> Only a descendant of the dialog escapes that, and a container mounted once at
> the page root cannot be one.
>
> So a toast raised over a modal has to be a confirmation stated somewhere else
> too, never the only place something is said. Cire's RSVP sheet flips its own
> button to "Saved", and the page says the save aloud once the sheet has closed
> ([[rsvp-dwell-and-saved-announcement]]).
>
> It also suspends the `TOAST < CONSENT` bound below, which is a statement about
> `z-index` and stops applying in the top layer. The two do not overlap in these
> apps — cire's toaster is `top-center` and its banner is fixed to the bottom —
> but the guard asserts numbers, so read it as "below consent whenever both are
> in the document's stacking order", not as an invariant of the pixels.

Current mounts:

| App | Position | Notes |
|---|---|---|
| `@cire/invites` | `top-center` | Invite page, per design pack: `Z_CLASS.TOAST` + `topLayer`, 4s dwell; the RSVP sheet's sticky bar owns the bottom edge. Gift page (`GiftRegistryPage`): `Z_CLASS.TOAST`, no `topLayer`, since its only modals are the consent dialogs, which make the page inert while open |
| `@cire/host`, `@cire/vendor` | `bottom-right` | `topLayer` — the host's dialogs are `@shared/ui` `Modal`s, and the vendor portal, which opens none yet, sets it for any it will. The host maps the five `--toast-action-*` names onto its own button look (sentence case, a pill), and gives the undo toast alone `--dur-base` and `--ease-out` for its arrival (`cire/host/DESIGN.md` §4); every other toast in both portals keeps the 160ms default |
| `@musubi/social` | responsive | `top-center` on mobile with a `top` offset clearing the 3rem bar + `env(safe-area-inset-top)`. No `topLayer`, although its dialogs are `@shared/ui`'s `Dialog` on UI SDK, which open in the top layer: a toast raised while one is open paints beneath it |
| `@pulse/web` | `bottom-right` | As musubi: dialogs on UI SDK in the top layer, no `topLayer` |

## Testing

Unit: mock `@shared/toast`. Two shared factories exist —
`cire/host/tests/test-support/mocks.ts` (`toastMock()`) and
`pulse/web/tests/helpers/toast.ts` — see `[[testing-patterns]]`. The host's
factory answers an empty `toasts()`, so an undo toast there has no life and
its delete is sent at once; the window itself is held against the real store
by `cire/host/tests/lib/undo-delete.browser.test.tsx` and, in
`cire/host/tests/components/`, the three `*.undo.browser.test.tsx` suites and,
for a vendor, `VendorsView.undo.dom.test.tsx` and `row-editor.browser.test.tsx`.
Two E2E flows hold it against the real API: `cire-checklist-starter` takes one
task back, lets one toast run out and leaves the page with a third delete up,
and `cire-registry-money` takes one vendor back and lets another go.

The same browser file holds the rule that hover and focus cannot touch a
leaving toast's clock, in one pass: with fake timers, it presses an Undo that
holds focus, counts the timers left, then raises the next delete under the
same id and checks it keeps its whole window. `shared/toast/tests/store.test.ts`
stands in for the replaced row's `focusout` with a Solid computation on the
queue, since happy-dom fires no event when it drops focus.

A host browser suite cannot import that factory and writes its own inline.
Every one includes `toasts: () => []`: `lib/undo-delete.ts` imports `toasts`,
and in the browser tier a mock missing a named export fails the whole suite
at import, not at use.

**The DOM contract, which is easy to break.**
`cire/invites/tests/designs/InvitePage.browser.test.tsx` finds a toast with
`[...document.querySelectorAll("div")].find(d => d.textContent === message)` and
then walks parents until `position: fixed`. So the message must live in an
element whose `textContent` is **exactly** the message — that is
`.ui-toast__message`, and the tone mark (`.ui-toast__glyph`) and its `sr-only`
word (`.ui-toast__sr`) are siblings *outside* it, deliberately. Fold them in and
the lookup breaks, taking the z-index regression guard with it.

The toast queue is a module singleton, so a browser suite that renders a page
per case calls `resetToasts()` after each: a toast left queued by one case
opens the next page's container before that page's sheet, and the sheet's
backdrop then sits over it.

`document.elementFromPoint` is useless against the container: it is
`pointer-events: none` and hit-testing sees straight through it. Assert computed
style, DOM position and containing-block ancestry instead.

**Contrast needs the browser tier.** jsdom parses no stylesheet, so every
`getComputedStyle` returns the empty string and a contrast assertion is
meaningless there. `InvitePage.browser.test.tsx` composites the painted toast on
a 1×1 canvas (`paintedBackdrop` / `paintedInk`) and asserts both the message and
the tone mark's disc clear 4.5:1 against the surface they land on. The
cut-out has no colour of its own to read, so the test draws the mark 240px
square, screenshots it and reads two pixels: the cut-out must be the toast's
own surface, and clear 4.5:1 against the disc. Compositing rather
than reading one node's colour is the point — `--toast-border` is an alpha
colour and Tailwind's `/12`-style modifiers compute to `color-mix` results Chrome
serialises as `oklab(… / .12)`. The canvas parses whatever `getComputedStyle`
returns, so no colour parser here has to keep up with CSS Color 4.

```bash
bun run --cwd shared/toast test:run
bun run --cwd cire/invites test:browser     # the contrast + stacking assertions
```

Each app's stylesheet test holds warning's mark: `--toast-mark-warn` at 3:1 on
the toast's surface (WCAG 1.4.11, for a mark) and its "!" at 4.5:1 on the fill
— `design-token-contract.test.ts` in `musubi/social` and `pulse/web`, and the
`--warn-mark` pair in `cire/host`'s and `cire/vendor`'s `tokens.test.ts`.
`cire/host/tests/styles/toast-warning-mark.browser.test.tsx` raises a real
warning toast in both of the portal's themes and reads the triangle and its
"!" from pixels, so a lost mapping line or selector fails there, and holds the
close button to 24px. `shared/toast/tests/Toaster.dom.test.tsx` checks that two
toasts up at once cut their marks with masks of their own.
`cire/invites` sets neither name: its warning mark is the organiser's gold ink
with a hole for its "!", and no invite raises a warning toast.

**By hand.** `bun run dev:lab` → **shared/toast** benches the half no assertion
reaches: how a toast enters and leaves, whether the tone marks are tellable
apart at a glance (`Marks` holds every tone still), how the stack behaves when five arrive at once, and what a
three-line message does to the layout. The lab borrows `@musubi/social`'s
stylesheet — the one that maps the shadcn ramp onto `--toast-*` — so its
**light · dark** toggle re-themes toasts exactly as the app does, which is where
a too-dark accent shows up. See [[component-lab]].
