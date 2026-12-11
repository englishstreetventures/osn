---
title: "UI SDK pilot: cire/host's colour picker and command palette"
tags:
  - decision
  - frontend
  - performance
  - accessibility
  - cire
related:
  - "[[component-library]]"
  - "[[native-dialog-over-kobalte]]"
  - "[[bundle-size-guards]]"
  - "[[frontend-patterns]]"
  - "[[cire-host-portal-layout]]"
  - "[[decisions/README]]"
last-reviewed: 2026-12-11
---

# UI SDK pilot: cire/host's colour picker and command palette

`cire/host`'s `ColorPicker` and `CommandPalette` are built on UI SDK
(`@ui-sdk/solid` and `@ui-sdk/core`, pinned to `0.1.0-beta.24`), not Kobalte.
Every other overlay in the repository stays where it was: on Kobalte, or on the
platform `<dialog>` ([[native-dialog-over-kobalte]]). The pilot
(englishstreetventures/osn#2714) asked whether `@shared/ui` should move its
primitives to UI SDK. **The answer is to wait.** The two parts keep UI SDK, but
`@shared/ui` does not follow until UI SDK ships a stable release and a whole
app, measured with Kobalte gone from it, shows the bytes come back.

## The alternatives

| Option | What it is | Outcome |
|---|---|---|
| Kobalte 2.1 | `@kobalte/core`'s colour area, slider and swatch in a `Popover`; the palette's list drawn by hand in a Kobalte `Dialog` | What the two parts were. Two defects, below |
| UI SDK `0.1.0-beta.24` | `ColorPicker` inside UI SDK's `Popover`; `Command` inside UI SDK's `Dialog` | What the two parts are now |
| Move `@shared/ui` to UI SDK | Every primitive on UI SDK, Kobalte removed | Not now — see the recommendation |

Both packages are pinned to beta.24 exactly. `0.1.0-beta.25` was still inside
`bunfig.toml`'s three-day release delay, and a caret range would let the next
lockfile change take a newer beta, which may break.

## What the pilot found

### Two defects on Kobalte, gone on UI SDK

- **The colour picker could not be used inside the event drawer.** The drawer
  is a `showModal()` `<dialog>`. Kobalte portals the picker's panel to
  `<body>`, outside the dialog, so the browser makes it inert and paints it
  under the drawer: a press lands on the drawer, and a typed hex never reaches
  the swatch. UI SDK renders the panel in place, in the top layer
  (`popover="manual"`), so it sits over the drawer — the bug class
  [[top-layer-over-z-index-stack]] removes on the guest site.
- **Escape dropped the focus to `<body>`.** Kobalte's palette dialog has no
  trigger to give the focus back to, since ⌘K opens it. UI SDK's `Dialog`
  returns it to the element focused before it opened.

The E2E flow `cire-event-details` checks both, and on Kobalte both checks fail:
the picker's at its first press over the drawer, the palette's at the focus
check after Escape.

### A defect neither library caused

The event drawer's dress-code swatches were a keyed `<For>` over objects that
every edit replaces, so each keystroke in a swatch's name re-created the row:
the name field lost the focus after one letter ("Gilt" typed as "G"), and a
colour change unmounted the open picker. The rows are now `keyed={false}`. The
pilot's new E2E section found it.

### What changes with UI SDK

- **Below the Popover API, the picker is as it was.** UI SDK's popups need the
  Popover API (Chrome 114, Firefox 125, Safari 17). The support floor is lower
  (Chrome 111, Firefox 114, Safari 16.4,
  [[frontend-patterns#Supported browsers]]); there UI SDK portals to `<body>` with a `z-index`, as Kobalte
  did, so the picker inside the drawer is inert there, as it was everywhere.
- **The highlight arrives a task later.** The palette's first highlighted row
  and its "Nothing matches" line appear a task after the list renders, not in
  the same flush. The component tests wait for them.
- **Escape closes the palette whatever the field holds.** UI SDK's `Command`
  clears a held query on the first Escape. The palette listens for `keydown` on
  the dialog's content in the capture phase and closes there, the route UI
  SDK's own popup guide gives for this case.
- **Home and End move the highlight.** UI SDK leaves them to the text field; the
  palette moves the highlight to the first or last row, as it did.
- **A closing popup waits for every animation inside it.** UI SDK keeps a
  closing popup mounted while any animation or transition runs on it or inside
  it. `cire/host/DESIGN.md` §4 says menus and the palette close at once, so the
  entry keyframes sit on `[data-open]`, which closing removes, and
  `[data-ending-style]` sets `transition: none` on the panel and everything in
  it. Without that rule, a palette closed while it arrives stays a frame
  longer (`CommandPalette.browser.test.tsx`).
- **The hue track is the house's.** UI SDK's own slider background paints each
  hue at the chosen saturation and brightness, so for a grey swatch it is one
  flat band. The `hue-track` utility paints every hue at full saturation, as
  Kobalte's did.
- **`spellcheck={false}` renders nothing.** Under Solid 2 it leaves the
  attribute off, and a text field with no `spellcheck` is spell-checked. The
  palette's field takes the string `"false"`, as it did on Kobalte.

By `magick compare`, the palette's screenshots are Kobalte's at 1440px in both
themes and differ by under one pixel at 390px. The picker's panel differs only
at the saturation square's thumb, which now sits on the chosen colour's exact
point, and its thumbs take the house focus ring. The picker's trigger takes the
house control look and focus ring, the date picker's trigger's, with a focus
outline under forced colours (`tests/components/ColorPicker.browser.test.tsx`).

### The bytes

| Build | Total | First load | Opening ⌘K the first time | Opening an event's drawer |
|---|---:|---:|---:|---:|
| Kobalte | 517266 B | 280722 B | 4383 B | 31747 B |
| UI SDK | 595587 B | 279611 B | 64873 B | 78763 B |

*Measured 2026-12-11 — `rm -rf cire/host/dist && CLAUDECODE= bun run --cwd
cire/host build` on `feat/cire-host-ui-sdk-pilot`, and the same build with the
five changed sources taken from `2dff8dfe7`; method and split in
[[bundle-size-guards]] §`cire/host` raised for the UI SDK pilot. The colour
trigger then took the house control look; the final branch measures 595498 B,
the budget line.*

The first load does not move: both parts were lazy and stay lazy. What grows is
what a lazy part fetches. The first ⌘K now downloads 65 KB gzip instead of 4 KB,
because the palette used Kobalte's `Dialog`, already on the page, and now brings
UI SDK's popup code (43 KB) with it. That code is a second copy of what Kobalte
already does for every other overlay. The total does not come back under the
477404 B line set before Solid 2, and cannot while both libraries ship: the
budget is now the measured total.

### Code owned

| File | Kobalte | UI SDK |
|---|---:|---:|
| `ColorPicker.tsx` | 250 lines | 227 lines |
| `CommandPalette.tsx` | 310 lines | 279 lines |

UI SDK draws the palette's list: the `listbox` and its option ids, the
arrow keys and Enter, wrapping, scrolling the highlighted row into view and
`aria-activedescendant` all come from it. The palette keeps its matcher, Home and End, and
Escape. The picker keeps its own Hex field: UI SDK's `ColorPickerInput` reads
any CSS colour on Enter or blur and silently puts the field back otherwise,
which would lose the "Needs 6 digits — kept …" note.

## Recommendation for `@shared/ui`

**Wait for UI SDK's first stable release, then measure one whole app.**

- **The bytes only come back if Kobalte leaves.** UI SDK's popup code repeats
  Kobalte's; with both in a bundle the app pays twice. A swap is only worth
  measuring app by app, with Kobalte gone from the app's graph.
- **It is a beta.** `0.1.0-beta.24` is pinned exactly, and the release delay
  holds each new beta back three days. `@shared/ui` serves every app;
  carrying a beta there spreads every breaking change across all of them.
- **What it does well is worth having.** Rendering in place in the top layer
  fixed a defect Kobalte's portal causes, the focus goes back with no trigger,
  and the palette owns less keyboard code. These hold for any future popup in
  a `showModal()` dialog.

Revisit when UI SDK ships 1.0, or when another popup has to open inside a modal
`<dialog>` and Kobalte's portal makes it inert. Measure the swap on
`cire/vendor` first, the smallest budgeted app that ships Kobalte, against its
own budget.
