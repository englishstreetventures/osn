---
title: Cire host portal layout system
tags: [architecture, web, organiser, cire]
related:
  - "[[cire-run-sheet]]"
  - "[[index]]"
  - "[[cire-invite-builder]]"
  - "[[cire-organiser]]"
  - "[[cire-entitlements]]"
  - "[[cire-rsvp-table]]"
  - "[[cire-rsvp-questions]]"
  - "[[browser-tests]]"
last-reviewed: 2027-01-01
---

# Host Portal Layout System

How `cire/host` decides how wide things are. One page because the answer
used to be spread across a dozen components with three different mental models,
and because getting it wrong is visible on every screen the portal is used on.

Two rules cover almost every case:

1. **A container query when the layout changes _shape_** — rail or bottom bar, one
   column or two, agenda above the stats or beside them.
2. **An intrinsic value when it only needs to _scale_** — page gutters, card
   counts, field counts.

Neither is a viewport query. There are two exceptions: the window's height,
which no container can tell, for a phone held sideways
([[#A phone held sideways]]), and a window under 20rem, for enlarged text, where
a part has no frame above it.

## The root's scrollbar gutter

`<html>` takes `scrollbar-gutter: stable` ([global.css](../../cire/host/src/styles/global.css), `@layer base`). Where scrollbars are classic (Windows, Linux, macOS set to show them always) the page keeps a scrollbar's width whether or not it scrolls, so a view shorter than the window is as wide as one that scrolls: Edit's Web editor and Spreadsheet import, or any module switch, move nothing sideways. Overlay scrollbars (phones, macOS by default) reserve nothing.

Two things follow:

- **The overlay scroll lock must not pad the root.** A lock that pads `<html>` by `innerWidth − clientWidth`, to stand in for the scrollbar it hides, pads it by the gutter, which is still there under `overflow: hidden`: the page would narrow twice and every right-aligned control would jump as the overlay opens. No overlay here pads it. `@shared/ui`'s `DropdownMenu` locks nothing (`modal="pointer"`), and UI SDK's lock, which `Dialog` and the command palette use ([[ui-sdk-pilot]]), sets `overflow: hidden` and `scrollbar-gutter: stable` on the scroller and pads it only where the browser has no `scrollbar-gutter` (Safari before 18.2, on the support floor), its only stand-in there.
- **Nothing paints in the gutter.** A fixed box, a top-layer dialog and its `::backdrop`, and the root's own background all stop at it: Chromium on macOS draws it as an empty scrollbar track. On a short view a veil or a right-edge drawer ends 15px short of the window. Accepted: on a long page the live scrollbar already stood there.
- **Setup is the one thing that gives the gutter up.** While a wedding's setup covers the window, `<html>` carries `data-setup-open`, which sets `scrollbar-gutter: auto` and `overflow: hidden` and hides the phone's tab bar, so the picture reaches the window's edge. Nothing beneath it can be seen to move ([[cire-organiser#Setup]]).

_Measured 2026-12-04 — throwaway browser test in `cire/host` under the classic-scrollbar wrapper ([[browser-tests#Width]], "Classic scrollbars on a Mac"), 600×400: a `position: fixed` box and a `showModal()` dialog laid out to 600px, a screenshot over the gutter showed neither, nor `html { background: lime }`; `::backdrop` 585px_

The browser tier pins both rules: `cire/host/tests/styles/scroll-gutter.browser.test.tsx`.

## The frame: `page-frame`

`cire/host/src/styles/global.css` defines it. The top bar, the boot bar,
`<main>` and the login card wear it.

```css
@utility page-frame {
  width: 100%;
  max-width: var(--page-max, none);
  margin-inline: auto;
  padding-inline: clamp(1.25rem, 3cqi, 1.75rem);

  @media (width < 20rem) {
    padding-inline: 0.5rem;
  }
}
```

- **It runs the window's width.** The logo and the sidebar stand on the window's
  left edge however wide the window is, and what a host reads has a measure of
  its own, below.
- **Gutters are `cqi`-based**, so they scale instead of stepping at a
  breakpoint. They resolve against `@container/frame` on the document wrapper.
- **`--page-max` is the knob.** The login page sets `[--page-max:30rem]` — a
  sign-in card has one job and shouldn't grow with the screen.
- **The portal follows the browser's text size.** `html` is `font-size: 100%`,
  16px by default, and every named container's rem steps with it, so larger text
  brings the narrow layouts sooner. Code that compares a measured width with a
  layout's rem reads the root's size from `rootFontPx()` (`src/lib/root-font.ts`),
  never 16, and a guessed row height is scaled by it (`scaledGuess`).
- **Under 20rem the frame is narrow.** A phone meets that only with its text
  enlarged: 390px from 20px text, 320px from anything above 16px. Rows wrap,
  gutters close to half a rem, the top bar keeps Preview, the account menu and
  the wedding's name and leaves Search to the More menu, and the view bar, the
  household bars and the invite builder's save bar scroll with the page.
  Classes ask with `@max-[20rem]/frame:`; what is portalled out of the frame, or
  comes from `@cire/ui`, asks the window with `max-[20rem]:`. `cire/host/DESIGN.md`
  §5 The narrow frame holds the rules. In a frame under 24rem the invite
  editor's section cards shrink to their column (`SectionCard`).
## The page beside the sidebar: `beside-rail`

`beside-rail` lays out the sidebar and the page. `ModuleShell`, a helper's
`RunSheetSeat` and `PortalOutline` wear it through `BESIDE_RAIL`, inside an
`@container/shell`, and the panel names the second column (`SHELL_PANEL`).

| Window | Sidebar | Page |
|---|---|---|
| Shell under 42rem | none; the bar at the foot | one column |
| 42rem to 72rem of shell, no choice stored | icons, `--rail-w-collapsed` | the rest |
| 72rem of shell and up (a window of about 1208px) | open, 14rem | the rest, up to 116rem |
| Frame of 115rem, 155rem | open, 15rem and 16rem | up to 116rem |
| Any shell of 42rem and up, collapsed | icons, 2.625rem; 2.6875rem and 2.75rem from 115 and 155rem of frame | the rest, up to 116rem |
| A phone held sideways | icons | the rest |

- **The page stops at 116rem and stands in the middle of the window.** The two
  outer columns take equal shares of what is left over, and the first is never
  narrower than the sidebar, so a window with nothing left over starts the page
  right beside it. `--shell-measure` is the knob: `ModuleShell` sets it to
  `100%` for Seating, whose floor uses any width it is given.
- **What stands outside the panel takes the same measure.** `page-measure` is
  116rem in the middle of `<main>`: the wedding list, Security, Remove my data,
  the sign-in gate's error page, a load error, and the guest-list banner above
  the shell.
- **The first column follows the sidebar as it slides**, since it is
  `max-content`. `--rail-w` is the sidebar's width, and `beside-rail` sets it in
  every case from attributes on the sidebar: `data-collapsed`, and
  `data-rail-auto` on the outline's copy. It does not inherit (`@property`), so a
  collapse restyles the sidebar and not everything in the page; the sidebar and
  the outline's copy take it with `--rail-w: inherit`.
- **`--rail-beside` is the sidebar and the gap after it**, `@property`-registered
  as a length. A layout that has to find the middle of the window adds half of it
  to half of its own panel, since up to 56rem of panel the page ends where the
  shell does. It has to inherit, so it is set only on the pages that read it:
  `splitsAtFold` in `shell-layout.tsx` names them (the Overview, Events, the
  Checklist, the Budget, Vendors and the RSVPs tab of Guests), and `ModuleShell` and `PortalOutline` put `data-splits-at-fold` on the row. **A page
  that takes `bench` or finds the middle of the window goes on that list**; off
  it the value is 0px, and its columns part to the right of the fold, so the left
  one crosses it. On a
  collapse the host presses for it changes once the
  slide is over (`data-sliding`), so a side column does not step while the page
  beside it is still growing.
- **A bar fixed to the window's foot starts where the rail ends and lines up with
  the page by measurement.** It is `position: fixed` in a `<Portal>`, outside every
  container, so no container unit can place its contents. `saveBarHeight`
  (`src/lib/save-bar.ts`) writes the rail's end edge (`--save-bar-edge`), where the
  bar starts (`FIXED_BAR`), and how far in from the bar's ends the rows it is about
  start and end, which `save-bar-column` pads by. It writes them again as the rail
  folds and opens; with no rail on screen the edge is `0px`. The guests editor and a WithJoy file's preview
  ask for it (`{ column: true }`). The preview's bar takes two such
  refs: one measures the report for the column, the other writes the height on
  the whole import panel, since the bar also stands over the counts, Apply and
  Change history. The invite builder's bar and an event form's foot stand in
  their own forms. The height is measured again as the bar or the window changes
  size, and is `0px` while the bar is in the page's flow.

## The bars, a size up on a wide window

The tab strips, the fields and buttons beside them, the sidebar's rows and the
top bar grow at 90, 115 and 155rem of `frame`; cards, tables and forms do not.
`.chrome-scope` carries the steps as custom properties, and `global.css` maps
them onto the shared components inside `[data-view-bar]` and the top bar alone,
because `SegmentedTabs` and `Button` belong to `@cire/ui` and the vendor portal
draws them too. The sizes are in `cire/host/DESIGN.md` §5 The bars, a size up.

| Token | Read by |
|---|---|
| `--strip-h`, `--strip-px`, `--strip-text`, `--strip-icon` | the view bar's strips, fields, buttons and skeletons, the box round the sidebar's toggle, and the top bar's small pills |
| `--strip-field-text` | the words in the view bar's search boxes and selects, whose corner is half of `--strip-h` |
| `--bar-button` | the top bar's round buttons |
| `--top-bar-h` | the top bar and the boot bar |
| `--rail-text`, `--rail-row-py`, `--rail-icon`, `--rail-open` | the sidebar and its outline |

`ViewBar.strip.browser.test.tsx` measures a strip either side of each step, and
a button outside the bars, which keeps its size.

## A phone held sideways

Five custom variants in `global.css` say how small a window is. A later one wins
over an earlier one, so a class set may name several.

| Variant | Holds when | Used for |
|---|---|---|
| `tight` | `short`, or `frame` under 42rem | the view bar's margins |
| `snug` | `short`, or `panel` under 56rem | the Overview's strip and close cards |
| `stacked` | `short`, or `panel` under 30rem | the Overview's folded "Later" list |
| `low` | landscape, under 640px high, `frame` under 64rem | less air round the sidebar, no room held for its collapsed card |
| `short` | landscape, under 448px high, `frame` from 30rem to 64rem | a phone held sideways |

Under `short` the sidebar is icons beside the page, with no toggle, card or
plan, and there is no bar at the foot, which would take a sixth of the screen.
The top bar is 3rem and scrolls away, so `--chrome-h`, how much of it stays
stuck, is `0px` there while `--top-bar-h` is its height.

The heights are in px because they describe a screen: a phone on its side is
under 448px high whatever size its text is. The widths are container queries in
rem: the lower one keeps a page zoomed to 400%, or a phone with much larger
text, on the bar at the foot, and the upper one leaves a low window on a desktop
alone.

## Intrinsic card grids: `auto-grid`

```css
@utility auto-grid {
  display: grid;
  gap: var(--auto-grid-gap, 1rem);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--auto-grid-min, 18rem)), 1fr));
}
```

Used as `class="auto-grid [--auto-grid-min:22rem]"`. It fits as many whole
columns of at least the minimum as there is room for, then shares the remainder.

Why not more container-query steps? Because a `grid-cols-2 @3xl:grid-cols-3`
ladder encodes today's widest screen and has to be extended by hand for the next
one — and it measures the _container_, which is often not the box the cards are
actually in (the invite builder's field grids were querying the builder while
sitting in the narrower form column). An intrinsic grid is right in both places
with no ladder.

Three constraints:

- `min(100%, …)` keeps the one-column case from overflowing a container narrower
  than the minimum.
- **Never `col-span-*` a child.** Under `auto-fit`, a span wider than the resolved
  column count creates an implicit column and breaks the row. When one cell must
  be wider, use an explicit container-query grid (Overview does).
- **The track minimum must stay a fixed length.** `minmax(min(100%, <length>),
  1fr)` never asks a child for its intrinsic contribution, and that is what makes
  it safe to put `container-type: inline-size` on an `auto-grid` child. Swapping the minimum for `min-content` / `max-content` / `auto`
  would ask an inline-size container for a contribution it cannot give and
  collapse every such track to zero width. Invisible from the CSS alone, so it is
  also asserted in `styles/layout-utilities.test.ts`.

Both utility names, and every `--page-max` / `--auto-grid-*` override, are
guarded by `cire/host/tests/styles/layout-utilities.test.ts`. Tailwind ignores
a class it doesn't recognise and CSS ignores a custom property nobody reads, so a
rename or a typo (`[--autogrid-min:20rem]`) produces no build error, no lint
error and no component-test failure — just every grid collapsing to one column.
That guard is the one CSS-layer risk here that _is_ mechanically checkable.

### Current minimums

| Surface | `--auto-grid-min` | Why |
|---|---|---|
| Wedding list | 20rem | Slug + display name + CTA line. |
| Directory listings | 19rem | Name + category chips + a line of meta. |
| Settings fields, import steps | 17rem | A single input or a short paragraph. |
| Builder field grids | 15rem | A labelled `<select>`. |

## A list with a side column

`Bench.tsx` lays out a page as a list with one column beside it. The Budget, the Checklist, My vendors, the Events page, the RSVPs tab of Guests and the gift list use it. The column holds what is open, and what the page rests on while nothing is: Payments due on the Budget, the months to the wedding on the Checklist, Coming up on My vendors, Still to fill in on the Events page, the replies in figures and "For the caterer" on RSVPs, the form that adds a gift on the gift list.

| Panel width | Layout |
|---|---|
| Under 48rem | One column. What is open stands under its row; what rests stands above the list, but for Coming up, which is not drawn, and the form that adds a gift, which waits for "Add a gift" in the view bar |
| 48rem to 56rem | Two. The side column starts just past the middle of the window, so on a phone unfolded like a book the fold falls in the gap |
| 56rem and up | The list takes up to 52rem and the column the rest, at least 20rem |
| 58rem and up | A viewer's guests on RSVPs stand in a table beside the column; an editor's do from 64.5rem. Narrower they are stacked rows |
| 80rem and up | The Checklist's later months and done tasks stand in a second column of the list |
| 92rem and up | The Budget's list splits into two halves inside one box; on My vendors the booked services stand beside those still to book; the Events page puts its cards two across and drops the day headings |

Gifts stand as many across as fit at 22rem each (`auto-grid`), so two from about 46rem of list.

- **The script decides, not the stylesheet.** `createPane` in `ViewBar.tsx` reads the panel's width in the reader's own rem and sets `data-pane`; the `bench` utility follows the attribute. A container query beside it would be a second reader of the same line, and the two part company for a reader with larger text.
- **The middle of the window** is half the panel and half of `--rail-beside` ([[#The page beside the sidebar: `beside-rail`]]). The Overview finds it the same way.
- **What is open is drawn once, and moves.** Details render through a `Portal` into an element that `Bench` puts under the row or in the column. Unfolding a phone or turning a tablet with a form half filled therefore loses nothing typed, ticked or chosen, and there is no second copy to keep in step. Moving an element blurs the field in hand, so `createSplit` holds its `change` back, puts focus and the cursor back after, and sends the `change` when the field is really left. `createPick` adds the open row to it; RSVPs, whose open row is its reply editor's, calls `createSplit` alone and says in `landed` where the page goes once the form has crossed.
- **A dialog stands outside what moves.** An open dialog that crosses with its form stays on screen but stops being modal: the page behind it can be pressed, and a second `showModal()` throws `InvalidStateError`. Draw a page's dialogs beside `Bench`, as `VendorsView.tsx` draws `EnquireDialog`, never in the details or in what rests.

  *Measured 2026-12-30 — Chromium 156 through Playwright, a `<dialog>` opened with `showModal()` in a `<div>` that `append` then moves: `open` stays true, `:modal` stops matching*
- **A bar at a form's foot sticks only where there is room.** An event form's foot is back in the page's flow in a frame under 20rem, and on any window under 448px high through the `shallow:` variant (`global.css`), which has no bounds on width or orientation as `short:` has.
- **A gift's form closes once it cannot be used.** Removing the open gift closes its form, and Undo brings the gift back with its form closed. Losing the right to edit closes both forms, and a toast says what was not saved. A gift someone else removed closes its form too, with a toast that names it when something in the form was not saved.
- **The column sticks** under the bars and scrolls inside the screen (`bench-pane`). It clips at its edge, so it holds a card (`SidePanel`): a bare control there would lose part of its focus ring. Safari leaves a scroll box with no control in it out of the Tab order, so the column is a tab stop itself while it scrolls and holds none.

### A page that is a form

`BenchPage`, in the same file, is for a page with no list: Settings › Profile, Co-hosts and Export. Its column is read beside the page and never holds anything opened from it, so neither part moves: both stand in one grid, the column beside the page from 48rem of panel and after it under that. After it, the column's controls take the page's own scroll margins (`lib/save-bar.ts`), so one that takes focus stops clear of the bars stuck to the window's top and foot. A phone folded over a half-filled form therefore has nothing to lose. The shell keeps the field in hand on screen across the change, on every page (`keepFieldInView`, `lib/keep-field-in-view.ts`): it waits four frames for the bars and the crossing forms, then scrolls the shortest way, and leaves alone a field that was off screen before, and a page the host scrolls meanwhile. A window that changes in height alone leaves the page where the host last scrolled it, since a phone's address bar folds away on a scroll; focusing a field or typing in it makes the page the field's again. `data-pane="even"` marks it, and from 92rem the two share the panel nearly evenly.

The three pages take their column's words from what the page already holds: `SettingsAside.tsx` reads the form's own signals for "What your guests see", and the seats (`lib/hosts-store.ts`, filled by `lib/fetch-seats.ts`) for the people, their names and roles, on opening and whenever a seat changes. The household codes' style and the plan's counts come with the form's own read, `GET …/settings?include=plan` ([[cire-entitlements#The portal]]).

## Named containers

| Container | Declared on | Queried for |
|---|---|---|
| `frame` | document wrapper (`index.astro`) | the top bar and `<main>`'s padding, the bars' sizes, the width half of `short` and `low` |
| `page` | `OrganiserApp`'s root | views outside the module shell |
| `shell` | `ModuleShell`'s root, and a helper's `RunSheetSeat` | rail vs bottom bar, shell gap, rail width, whether an unset rail is open, the shell's foot padding |
| `panel` | the module panel | per-module layout switches |
| `side` | what RSVPs rests on (`RsvpGlance`), in its column or over the guests; the cards beside the Settings form (`SettingsAside`) | the figures and the needs, or the cards, one or two across; the step of the couple's names |
| `plan` | the plan's card beside the Settings form (`WeddingPlan`) | the higher plans one above another or side by side |
| `form` | the card of the Settings form (`SettingsPanel`) | each part's heading over its fields or beside them |
| `builder` | the invite-builder card | form-only vs form + preview pane |
| `list` | a list beside a side column (`EventsView`, `BudgetView`) | on Events, the day beside its cards or above them, and a card's photo beside its words or above them |
| `enquiries` | the enquiries view | inbox-or-thread vs inbox-and-thread |
| `run-sheet` | a loaded run sheet (`RunSheetView`) | the time column's width, the holders' column |
| `brief`, `replies`, `agenda` | the Overview's briefing, its replies and its agenda | how each part of the Overview breaks its own lines |

A container cannot be queried by the element that declares it — the query always
sits on a descendant.

## Layout switches worth knowing

- **Module rail** (`ModuleSidebar`) — the rail takes the place of the phone's
  bottom bar at `@2xl/shell`, and under `short`. It is `sticky self-start` from
  there, at `top-[calc(var(--chrome-h)+var(--rail-air))]`: under the part of the
  top bar that stays stuck, plus 1.5rem of air (`--rail-air`, set on the rail,
  0.75rem under `low` and 0.5rem under `short`).
  A smaller offset slides the rail's top rows under the bar once the page
  scrolls. Without `self-start` the grid stretches it to the panel's height
  and there is nothing left to slide against. It is never taller than the
  window (`max-h-[calc(100svh-var(--chrome-h)-2*var(--rail-air))]`): on a
  short window its groups scroll inside it, with no scrollbar, its footer
  stays at its foot, and the open module's row is scrolled into view. Its width
  is `--rail-w`.
  A toggle at the rail's top, above Overview and a hairline, collapses it to
  its icons (the row's own padding around the icon, so no icon moves) and back. It stays in one place in both states, and it is first in the tab
  order because it is first on screen. The width slides over `--dur-base` on a
  press only; a step a resize brings lands at once. Collapsed, an icon is all a
  row shows, so it drops its 80% fade and the active one turns `gold-ink`, to read
  at 3:1. The browser keeps the choice in `localStorage` (`cire.host.rail`,
  `src/lib/rail-preference.ts`), `collapsed` or `expanded`.
  With none stored the rail is icons while the shell is under 72rem, and a press
  that gives what the width gives anyway clears the choice. Three hidden probes,
  one per container or media condition, tell the sidebar where it stands; it
  reads two of them before the first paint, and the outline before it asks the
  same questions in CSS, so nothing slides on load. The phone ignores the choice.
  Collapsed, a row keeps its label as its accessible name — in flow at no
  width, because `sr-only` would drop the label's line box and every row below
  would rise — and shows it, with the module's hint, in a UI SDK tooltip on
  hover after 300ms or at once on keyboard focus, Escape's return to a locked
  row included. On the expanded rail an unlocked row's tooltip shows its hint
  alone. `cire/host/DESIGN.md` §5 The
  rail, collapsed holds the design and its trade-offs.
  A row for a module the wedding's tier does not include stays on both the rail
  and the phone's module menu, its icon faded to `text-text-faint` and its name
  in `text-text-muted`, and inert. Every such module is a Gold one; Vendors
  opens on every plan, on Browse below Crimson, where My vendors shows a card
  for the list instead ([[cire-entitlements#The portal]]). On the expanded rail
  a small pill at a locked row's right names the plan that opens it ("Gold":
  `@shared/ui`'s `Chip`, outlined, neutral, small caps), and a phone's tile keeps its lock
  instead. It navigates nowhere, and
  a press — click, tap, Enter or Space — opens a card (`@shared/ui`'s `Popover`)
  naming the tier that includes it — "Included with Gold", in `gold-ink` because
  it is small text that has to be read — with an **Upgrade to Gold** button.
  The row's accessible name carries the same words, so the lock is heard while
  tabbing. A press moves focus onto **Upgrade to Gold**, and Escape puts it back
  on the row. On the expanded rail only, a pointer resting on the row for three
  seconds also opens the card, as a preview that takes no focus and closes once
  the pointer has left the row and the card; once focus goes into it, it stays.
  The menu has no dwell, because an open card stands down the menu's focus
  trap, and neither does the collapsed rail, whose tooltip already names the
  tier; there a press opens the card and a second press on the same row closes
  it, and no tooltip shows while a card is open.
  UI SDK keeps the card in the tab order wherever it renders — in the top layer
  beside the row, and inside the menu's dialog in the sheet, so it still takes
  a press in a browser with no top layer: Tab on the open row enters the card,
  Shift+Tab from its first button returns to the row, and Tab from its last
  button moves on to the next row. In a window too short below the row, the
  card lines up with the row's foot rather than its top. For an owner, the Budget, Checklist, Registry and
  Seating cards add a **Download as CSV** button under the upgrade
  (`LockedExport.tsx`) when the wedding holds rows there, saying how many ("Your
  12 budget lines are still here."). The card's content mounts only while it is
  open, so the row count is asked for on the first open and kept per wedding
  (`module-rows-store.ts`, dropped with the other caches). Settings › Profile
  lists the same downloads for an owner in one place (`LockedModuleDownloads.tsx`):
  the "Downloads" card of the column beside its form, after the style new household
  codes are made in (`HouseholdCodes.tsx`) and the plan with what is used of it
  (`WeddingPlan.tsx`), two cards every role sees ([[cire-entitlements#The portal]]).
  Settings › Export (`#/w/<weddingId>/settings/export`, `WeddingExport.tsx`)
  downloads the whole wedding as one ZIP at any plan, for an owner; every other
  role sees the page with a note and no button, and a helper, who has no
  Settings, sees that note over the run sheet at the same address. The page's
  download logic is `lib/wedding-archive.ts`, which saves nothing unless the
  archive ends with a ZIP end record; the delete-wedding dialog links to it
  through `lib/link-click.ts`. Its address is the link osn-api's account export
  gives an owner ([[cire-development#CSV exports]]), and the flows that delete
  an account or a person's Cire data link to it too, so the `export` segment
  must not change. The archive streams with no length, and the portal cannot
  read a cross-origin `Content-Disposition`; a Worker cut short leaves a short
  ZIP, which is why the end record decides. The download folds its chunks into
  a `Blob` every 8 MiB — a `Blob` built from `Blob`s refers to their bytes
  rather than copying them — so the tab holds about one copy of the archive.
  The download state is per wedding, so a second press cannot spend another of
  the owner's ten archives a day.
  Above them it names the wedding's plan and, below Crimson, offers a **Have a
  code?** link (`UnlockCodeDialog.tsx`) for an unlock code. The keyboard path
  is pinned in real Chromium by
  [`ModuleSidebar.keyboard.browser.test.tsx`](../../cire/host/tests/components/ModuleSidebar.keyboard.browser.test.tsx).
  See [[cire-entitlements]] and [[cire-upgrades]].
  The Guests, Checklist and Vendors rows carry a count at the same right
  edge, in muted text: Guests the replies over the invitations summed across
  events ("84/120", the Overview's RSVP meter, `rsvpTotals` in
  `src/lib/rsvps-store.ts`), shown once anyone is invited; Checklist the open
  tasks due within 14 days, overdue ones included ("6 due"); Vendors the services
  still to book ("3 to book"), as My vendors counts them. Those two show nothing
  at zero, a locked row shows no count, and Vendors shows none below Crimson, where the
  vendor list is never read. Collapsed, a counted row shows a dot on its icon
  and the count as its tooltip's last line. The row's name carries it
  ("Guests, 84 of 120 replied"). `ModuleShell` builds the counts
  (`src/lib/rail-counts.ts`) from the replies, tasks, vendors and budget caches,
  and asks each cache for its value as the wedding opens (`ensureReplies`,
  `ensureTasks`, `ensureVendors`, `ensureBudget`): a cache already holding a
  fresh value sends nothing, and every reader joins a read already out, so the
  rail and the Overview share one read of each. The rail never waits for them; a count
  appears when its value does. It skips the replies when the wedding opens on
  the RSVPs tab, whose own read fills the cache, and asks for them again on a
  move while it holds none. A count follows every write
  to its cache: a reply the RSVP table records, a ticked task, a vendor's new
  status. `cire/host/DESIGN.md` §5 The rail's right edge holds the look.
- **The rail's wedding card** (`ModuleSidebar`) — a card stands above the first row on
  every module. On the Overview it greets the host by name over today's date
  (`hostName`, from the session in `OrganiserApp`); elsewhere it shows the days
  to the next event and its name, or the wedding's month when no event is
  coming, and the replies bar. It sits in the rail's scrolling box and outside
  the box the sliding pill is measured in (`pill.track`): anything that changes height above the rows
  must stay out of that box, or a window too short for the rows leaves the pill
  where they were. Its room is one fixed height on every module, so neither a
  read nor a change of module moves a row, and collapsing the rail moves no icon.
  `ModuleShell` builds it (`src/lib/rail-card.ts`) from the replies above, the
  wedding's settings and its events, and hands it over once all three have
  answered or failed. The countdown is the Overview's, by the same rule
  ([[cire-organiser#Widgets]]). As the wedding opens, and on each move while a
  cache is empty, it asks for that cache's value (`ensureSettings`,
  `ensureReplies`, `ensureEvents`), so a move between modules sends nothing once
  all three are held; events a write marked stale are left to the next view that
  reads them. When another host changes the schedule, the push marks the tasks
  and the run sheet stale in an open tab (`checklistChanged` in
  `OrganiserApp.tsx`) but not the events, so the countdown on the card and the
  Overview stays as it was until the page reloads, the wedding is opened again,
  or that tab opens the Events page or the guests editor. No push marks the settings
  either, so after another owner changes the month the starter dialog can show
  the new due dates over a sentence about the old month, until the page
  reloads or the Overview or Settings › Profile reads the settings again. The
  card leaves Settings › Profile, the RSVPs tab and the guests editor to their own reads,
  which fill the caches; the Events page waits for the shell's read and draws from it. Each cache also keeps whether its last read failed,
  whichever view made it (`settingsFailedAccessor`, `rsvpsFailedAccessor`,
  `eventsFailedAccessor`), and the shell reads that to know a read is over. An
  editor whose read of the change head fails asks for no events, so it says so
  itself (`noteEventsUnread`), unless a read of the events is already out. A value clears the mark, and a read dropped
  before it failed never sets it.
  `cire/host/DESIGN.md` §5 The rail's wedding card holds the look.
- **Phone bottom bar** (`ModuleSidebar`) — below `@2xl/shell`, Overview, Guests,
  Events, Invite and More sit in a bar fixed to the foot of the screen; More
  opens every module as a grid of tiles in a sheet that rises from the bar, on
  one screen, with no scrolling. For a helper, `only` leaves one tab, Run
  sheet, on the bar and on the rail, and no More. The sheet is `@shared/ui`'s `Dialog` with
  `presentation="bottom"`, a sheet at every width, which drags down to close.
  The bar is portalled to `<body>`, since a `fixed` element inside a `container-type` box pins to that box: a 1px probe
  the shell's container query hides decides whether it mounts. While it shows,
  `<html>` carries `data-tab-bar` and `--foot-h` is the bar's height plus the
  safe-area inset (0 today: the viewport meta has no `viewport-fit=cover`);
  the guests editor's save bar, the bar of a WithJoy file's preview, an open
  event's Save under its card, the invite builder's save bar and narrow preview, and
  the toasts stand at `bottom: var(--foot-h)`, and the shell pads its foot
  by the same. `cire/host/DESIGN.md` §5 The bar at the foot, on a phone holds
  the design.
- **Module icons** — every mark for a module is an inline SVG. All but one
  come from the `lucide` package's icon nodes, imported by name in
  `src/components/icons.ts` so only the icons in use ship, and drawn by the
  portal's own Solid component (`lucideIcon` in `src/components/lucide-icon.tsx`),
  which draws the markup `lucide-solid` drew. Overview's is
  `NestedDiamondIcon`, the portal's original `◈` redrawn on lucide's 24-unit
  grid and stroke, because lucide has no nested diamond; it takes the same
  `IconProps`, so nothing downstream treats it differently. `MODULE_NAV` (`src/lib/module-nav.ts`) holds each
  module's icon, and every surface that marks a module — the rail, the phone's bar and
  menu, the command palette, Overview's agenda — draws it through
  `ModuleIcon`, which sets the size (`size-icon`, from `--size-icon: 1.125rem` in
  `global.css`), a 1.75 stroke and `aria-hidden`; the row's own text carries the
  meaning. The size is fixed in `rem` rather than `em`, since every one of those
  rows sets its label at `text-ui-sm`. The agenda reads its icon by module
  (`moduleDef(...).icon`), so an agenda row and the module it opens always
  share a mark. `ModuleSidebar.icons.browser.test.tsx` measures the rendered box
  in Chromium, because a missing token leaves each SVG at lucide's 24px default
  with every class assertion still passing.
- **Overview** (`Overview`) — `overview-body` (a utility in `global.css`) places
  four parts, which stand in one order in the document at every width: the
  briefing, the agenda, the checklist, vendors and budget cards, and a side column
  (the RSVP changes, attending by event, and guests & events). The columns each
  width gives them are in `cire/host/DESIGN.md` §5 The Overview's columns; they
  change at 30, 48, 56 and 92rem of panel, and under `short`. The module cards and
  the side column share a wrapper, `overview-rest`: `display: contents` where they
  are two parts of the grid, and one flex column from 56 to 92rem of panel, so the
  height of the briefing opens no hole between them. The briefing is one accent
  card in two halves (`2fr 3fr`, a hairline between), the countdown and the RSVP
  totals; the RSVP half is its own `replies` container, so its four figures run two
  to a row until `@md/replies` and four after. Under `snug` a strip takes its
  place: one row that wraps to two where its facts do not fit, and always one on a
  phone held sideways, except where it offers "Set the month". The agenda card is its own
  `agenda` container and splits its rows in two at `@3xl/agenda`. The areas are a
  named utility rather than arbitrary classes, which Tailwind does not extract from
  a quoted template.
- **Invite builder** (`invite/InviteBuilder`) — `@4xl/builder` puts the composed
  `PreviewPane` beside the form (sticky, `w-80`). From `@6xl/builder` the form
  stops at 46rem and the preview takes what is left, and from 680px of its own
  width it draws the desktop and the phone side by side
  ([[cire-invite-builder#Organiser UI]]).

  The builder itself shows **one section at a time** (2026-07-30) — a real tab
  switcher (`activeSection` signal + `role="tablist"`/`role="tab"`, small-caps
  tabs at the 6px step, `cire/host/DESIGN.md` §4), not
  the old vertical stack of all eight `SectionCard`s with a `scrollIntoView`
  jump nav bolted on top. Inactive cards stay MOUNTED (`SectionCard`'s `hidden`
  prop sets the native `hidden` attribute) rather than unmounting — draft
  state, dirty tracking and the inline previews are builder-wide, and
  unmounting would have thrown all of that away on every tab switch for no
  reason. Below `@4xl/builder`, where the sticky pane can't show, a "Preview"
  button in the view bar opens the same `PreviewPane` with a wave
  (`NarrowPreview.tsx`, `@cire/waves`: a frame fixed under the view bar, or
  Distortion's second view on `?preview-wave=distortion`) instead — one
  composed-preview markup source, two
  presentations, fed by five small per-slot prop helpers (`heroPreviewProps`,
  `storyPreviewProps`, …) called at each consumer's own JSX prop position, NOT
  spread from one pre-built object — see `[[cire-invite-builder]]` for why the
  spread version silently broke live updates.

  It is also the one place that **measures instead of only querying**. The two
  preview layers — five inline per-section previews, and the composed pane — used
  to both be mounted at every width with the container query hiding one, so the
  idle layer still took every token write on every keystroke and colour-drag
  frame. The builder now observes its own `@container/builder`
  element and mounts one layer or the other:

  - A `ResizeObserver`'s `contentRect` **is** the content box a container query
    evaluates, so the mount crossover cannot drift from the CSS one.
  - `WIDE_BUILDER_REM` is the threshold in JS, because container queries have no
    `matchMedia` equivalent. It is compared against the root font size, not a
    hard-coded 16px.
  - The state is tri-state, and `unknown` mounts **both**: with no
    `ResizeObserver`, before the first measurement, or while the builder sits in a
    `display: none` ancestor, we don't know which side we're on, and unmounting an
    unmeasurable layer could leave an organiser with no preview at all. The
    container-query classes stay on both layers as the visual authority, so they
    never both show in a browser — including during the first frame.
  - Cost of the trade: crossing the threshold re-creates the newly mounted layer,
    so its desktop/phone toggle returns to desktop.

  Reach for this pattern only when mounting is what's expensive. Hiding with a
  container query remains the default — it needs no JS and no threshold in two
  places.

- **Enquiries** (`EnquiriesView`) — `@3xl/enquiries` shows the inbox and the
  thread together. The inbox stays **mounted** while a thread is open and is
  hidden with `@max-3xl/enquiries:hidden`, so widening the panel mid-conversation
  reveals the list without a refetch, and `display: none` keeps its buttons out of
  the tab order when narrow. `EnquiryInbox` takes `selectedId` to mark the open
  row (`aria-current`), which only matters in the side-by-side case.

  **This one is not just CSS, and it cost three bugs.** The old inbox-or-thread
  `Show` pair was doing load-bearing work nobody had written down: it unmounted
  the thread on every navigation. Read the three notes below before touching it.

  1. The thread's `Show` is **`keyed` on the open enquiry's id**. Side by side you
     can click row B while replying to row A, which keeps an unkeyed `Show`
     truthy — Solid then reuses the same `EnquiryThread`, and the draft its reply
     box holds hands vendor A's half-typed reply to vendor B.
  2. Solid's `Show` only _calls_ a children function whose **arity is ≥ 1** (it
     tests `children.length`). A zero-argument `{() => …}` is returned as a plain
     child, so `keyed` silently does nothing — which is exactly how the first fix
     failed. The children function consumes the keyed id.
  3. `messages` is a signal `readThread` writes, read again by an effect on
     the selection, and while the next read is out it still holds the
     **previous** thread. So the value carries its own `enquiryId`, and
     `messagesFor(id)` refuses messages that aren't the named enquiry's —
     otherwise A's correspondence renders under B's name for a round-trip; a
     read that a later one overtook is dropped (`readSeq`). Re-fetching the _same_ enquiry
     (after sending) still matches, so the thread doesn't blank.
  4. `handleSend` reads the thread again only where it must: one with no
     messages held, or whose read is out as the reply lands. The reply's answer
     carries the enquiry's row as the server stored it, and
     `upsertCachedEnquiry` puts that in the list, so its date and place are the
     server's, whatever the browser's clock says. From an API whose answer has
     no `enquiry`, the row takes the sent message's own time. The answer also
     carries the message, which goes at the head of the loaded thread (the API
     lists a thread newest first). A move's answer goes over its row the same
     way. Neither adds a row the inbox does not hold, and neither replaces one
     with a later `updatedAt`: a quote that arrived while the reply was out
     stays. A row waiting on an undo toast takes the answer too, unseen.
     Recovering from a failed write is the other case: go through
     `invalidateXxx` and `ensureXxxLoaded` (here `refreshEnquiries`), never a
     bare `setCachedXxx`, because only those carry the generation guard and
     blank the rows on a refused refetch
     ([[#Organiser client caches: stale-while-revalidate]]).
     `BudgetView`, `ChecklistView`, `RegistryView` and `VendorsView` do this in
     `reload()`.

  **It reads again when the tab comes back to the front.** One read of page one
  (`refreshEnquiries`), once the last is ten seconds old (`RETURN_FRESH_MS`) and
  never while the tab is hidden, brings in a vendor's reply or quote. The pages
  already loaded, the open thread, the draft and the focus stay: `EnquiryInbox`
  keys its rows by id, and gives the focus back to a row that moves. When the
  read takes the focused control away, the focus goes to the list, or to the
  reply box where the control was in the thread.

  A row that page one lacks never closes a thread. The row of the enquiry open as
  the read lands stays, whether or not page one holds it, and its thread is then
  read once, unless a read of it is out or began during the list's. The times
  cannot say that a thread has nothing new: they are whole seconds, and a quote's
  price is stored before its message is sent. The messages stay on screen
  meanwhile, and stay if the read fails, until the next return. A 401, 403 or 404
  takes them away, and an answer that the wedding has no such enquiry closes the
  thread. A toast says so once for each enquiry, whichever of a read, a reply or
  a move finds it, and whether or not its row is still in the list. A vendor's
  message that this read brings is said once, as "New message from Rosewood
  Barn", in a visually hidden `<output>` that is there from the time the list is.

  A failed read of the list changes nothing, except a 403 or 404, which empties
  it, and a 401, which empties it and goes to sign-in. A failed next page does
  the same, and a toast says so. Whenever the list is emptied an open thread
  closes, so a phone always shows one or the other, and focus that was in the
  view goes to the list's place, where the notice is.

- **Events** (`EventsView`, `EventCard`) — a list with a side column (above). The
  day stands beside its cards from 48rem of `list`, and a card's photo beside its
  words from 36rem; the look is `cire/host/DESIGN.md` §The Events page.
- **The view bar** (`ModuleShell`, `ViewBar.tsx`) — every module with sub-tabs
  opens with one compact bar that sticks under the top bar: the
  sub-tabs (icon and label, icons alone below a 36rem panel, 50rem on Guests), then the controls
  the open view lends it with `<ViewBar slot="end">` or `slot="row2"`. Under it
  each long view's own layers stick — the whole stack, its offsets and its
  limits (220px on a laptop, 200px on a phone) are `cire/host/DESIGN.md` §The
  stuck stack. Rendered alone (a test, no shell) a `ViewBar` draws its
  controls where it stands. A view chooses its narrow layout from the panel's
  width with `createCompact`, below the narrowest panel its wide layout fits
  and back only a rem above it, and draws one variant.
- **RSVPs** (`RsvpView`) — one event at a time, from a glass strip of events the
  view lends the view bar after a divider, with the search and the reply filter
  under them; what the page does is in [[cire-rsvp-table]]. The layout half:

  - The events and the replies are glass strips (`cire/host/DESIGN.md` §Chips),
    a divider setting the events apart from the sub-tabs. Each strip scrolls
    sideways rather than wrapping, and scrolls a chosen or focused choice into
    view, never the page.
  - The table scrolls **with the page** (`Table scroll="page"`) and its head row
    sticks under the view bar; the rule underneath is in [[frontend-patterns]]
    §`position: sticky` resolves its offsets against the scrollport.
  - From 48rem of panel the page has the side column
    ([[#A list with a side column]]), and the guests take what is left: a table
    where that is 42rem or more (35.5rem for a viewer, whose table has no
    button), and otherwise rows of three columns, the reply's mark over its word,
    the name and its lines, the button. A page-scrolling table is clipped, never
    scrolled, so it is never drawn narrower than its columns. With no column a
    viewer has the table from 35.5rem and an editor always has the rows, since a
    form opens in the list there. So as a window widens a viewer goes from the
    table to rows at 48rem and back at 58rem.
  - The bar's second row holds the search, the reply filter and the key from
    45rem of panel (37rem for a viewer), with the sort select after the search
    while the guests are rows. Narrower, the filter takes a row of its own.
    Each reply in the filter has its word from 58.5rem and is a mark and a count
    below that, so the four words never push the row onto a second line, and a
    1280px window has them with or without a scrollbar's gutter.
  - The list takes the reader's place and the focus with it when it goes from
    table to rows or back (`list.where()`, and `start` for the list that
    follows), and stands at the same place as the column comes or goes
    (`list.stand()`). Either way it holds the guest under the stuck stack for a
    few frames, since the bar gives its new height a frame after the list is
    laid out and a row can be measured before it has its new width, unless an
    open reply's field has to be brought into view.
  - Only the replies near the screen are drawn (`WindowedReplies` on
    `lib/window-list.ts`), in flow between two spacer rows in the table and two
    spacer items in the stacked list. The head row is a fixed
    `--rsvp-head-h` (2.75rem, its hairline counted in), so the table's stuck
    stack is `--chrome-h + --bar-h + --rsvp-head-h`, which the rows' scroll
    margin and the list's foot both read.

- **Households** (`GuestTable`) — one group and one table per household under
  one head strip, each household's bar held while it is on screen; below a
  47rem panel the rows stack and the household's actions go behind a "⋯", and
  from 94rem (82rem while no guest may bring a plus-one) the list stands two
  across, in the order across and then down. A row of the list then holds two
  households (`pairs`), and `bench-halves` lays out both the row and the head
  strips over it. One
  menu serves the list, opened from whichever "⋯" was pressed, and the bar's
  icons and state marks share the shell's one tooltip panel (`TipLayer` in
  `ActionTip.tsx`), so 300 households mount no popup of their own. Only the
  households near the screen are drawn (`lib/window-list.ts`, `cire/host/DESIGN.md`
  §Long lists draw near the screen): a box as tall as the whole list under the
  head strip, each drawn household placed in it at its `top`, the one holding
  focus and the one whose menu is open kept drawn, every household in print.
  Narrow, Deactivate's dialog opens once the menu has given focus back to its
  "⋯", which it gives focus back to as it closes. A hidden line before the list names the households drawn and the
  total; a search says how many match. The outline drawn while the list loads
  draws its three samples whole, inside the same bordered frame
  (`data-household-list`).
- **Edit** (`EditWorkspace`, `GuestsEditor`) — Add household, a divider and the
  mode switch sit in the view bar, in that order in the document as on screen:
  `EditWorkspace` puts an empty `display: contents` mount before its divider and
  hands the editor a view-bar context whose `end` slot is that mount, so the
  editor's controls land there and leaving for the import moves nothing else;
  each card's header sticks inside its card,
  its column heads following the table's sideways scroll; a cut-short event
  head opens its whole name in the editor's one popover. Only the cards near
  the screen are drawn, as the households are (`WindowedCards` on
  `lib/window-list.ts` with `inPlace`), keyed by the household's id so a reload
  keeps each card's place: a card gaining or losing a guest grows at its foot
  with the page still, a household put back far above by Undo, Discard or a
  reload leaves the card at the stack's foot where it was, the card whose popover
  is open stays drawn, and a card drawn again keeps its sideways scroll. The
  cards' stuck stack is one variable, `--edit-stack` (the top bar and the view
  bar), which the card header sticks at, a focused field's scroll margin counts
  from, and the list reads its foot from. Add household and the save bar's
  "Fix N errors" button take focus to a card wherever it is: at once when it is
  drawn, otherwise once the list has brought it on screen and the page has come
  to rest.
- **Run sheet** (`RunSheetView`) — the view declares `@container/run-sheet`
  itself, because in a helper's seat there is no `panel` to measure. Each day's
  rows are grids on three lengths (`--rs-pad`, `--rs-time`, `--rs-gap`, in the
  `run-sheet-*` utilities of `global.css`), so every row's marker sits on the
  day's thread. At 36rem the time column widens from 4.5rem to 5.5rem and a
  task's holders move from a line under its words to a third column. At 32rem
  Print and the CSV button move from a line of their own to the end of the row
  above the day. Printing swaps the whole portal for the run sheet's paper form
  (`lib/print-sheet.ts`, [[cire-run-sheet#Print and export]]). The look
  is in `cire/host/DESIGN.md` §7, the behaviour in [[cire-run-sheet#In the portal]].
- **Checklist** (`ChecklistView`) — a list with a side column
  ([[#A list with a side column]]) for a task's details, and for the months
  ahead while none is open. From 80rem of panel the later months and the done
  tasks stand in a second column of the list; below that they follow the rest.
  See [[cire-checklist-tasks#The page]].
- **My vendors** (`VendorsView`) — a list with a side column
  ([[#A list with a side column]]) for a vendor's details, and for Coming up
  while none is open. Each service names itself beside its vendors where the list
  is 32rem or wider (`@container/list`, the `bench-group` utility the Budget's
  services use) and above them where it is not. Candidates stand side by side, as
  many to a row as fit at 11rem each. Without a side column an open vendor stays in
  the service, list and fold they were opened in until they are closed, even once
  their status belongs elsewhere: moving the element would drop what is typed in
  it. See [[cire-vendors#In the portal]].

## Organiser client caches: stale-while-revalidate

Ten `weddingId`-keyed SolidJS signal caches share this contract:
`budget-store.ts`, `enquiries-store.ts`, `events-store.ts`, `guests-store.ts`,
`hosts-store.ts`, `households-store.ts`, `registry-store.ts`,
`run-sheet-store.ts`, `tasks-store.ts`, `vendors-store.ts` (all
`cire/host/src/lib/`). The view caches added after them follow it too, built by
one factory with a one-minute age on top ([[#View caches: one factory, one minute]]). One page for the mechanism they all share, rather than
ten copies that drift — a module's own page
(e.g. [[cire-checklist-tasks]]) documents only what is genuinely that
module's. `hosts-store.ts` holds the wedding's seats for the checklist, which
names and pictures who holds each task and offers every seat in a task's
details. It has no `setCached`/`peekCached`: besides its own loads, only
`setFreshHosts` writes seats into it. The co-host panel (`HostsPanel.tsx`) calls
that with the list it reads on opening, photos included, so a checklist opened
after the panel reads none of its own, and marks the seats stale after each
add, role change and removal. `tasks-store.ts` also keeps the reader's own seat
from each `GET /tasks` answer (`readTaskList`), which the checklist puts first
among a task's holders. A helper's run-sheet scope is not in the cache, so
changing one marks nothing stale.

`tasks-store.ts` and `run-sheet-store.ts` are both built by one factory,
`createRereadCache` (`reread-cache.ts`), which adds two things to this
contract: a coalescing re-read for a push signal (`rereadXxx`; a burst costs at
most two reads) and the rule that no read lands across one of the portal's own
task writes, counted by `taskWrites` (`task-writes.ts`) for both. A read that
lands while a write is out, or that was sent before one ended, is dropped and
sent again once the last write ends. The run sheet's cache is also marked stale
each time a task write ends, since a checklist write changes the run sheet
without answering with it ([[cire-run-sheet#In the portal]]).

A cached wedding is in one of four states:

1. **Fresh** — loaded, not since invalidated. `hasCachedXxx` is `true`.
2. **Stale but shown** — `invalidateXxx` has run since the last load. The
   signal keeps its last-known rows, so a mounted view keeps rendering them —
   removing that flash on every organiser edit is the entire point of this
   design — but `hasCachedXxx` reports a stale id as a miss, which is what
   makes the next `ensureXxxLoaded` actually issue a fetch instead of
   short-circuiting on the still-present value.
3. **Refetching** — `ensureXxxLoaded` is in flight. Concurrent callers dedupe
   onto the one promise.
4. **Refused and blanked** — the refetch rejects. This is an authorisation
   control, not error handling: the refetch a stale wedding triggers is also
   the re-authorization check, so a refused or failed response blanks the
   signal to `null` and rethrows, rather than leaving a demoted organiser
   reading the last-known rows behind an error banner. Dropping this branch
   — say, by collapsing the two-argument `.then(onOk, onErr)` back into a
   single `.then` with a trailing `.catch` — would keep serving that
   organiser's stale, now-unauthorised data. One reread is an exception: after
   a write in My vendors or the inbox, `rereadBudget` keeps the budget's rows,
   still stale, on any failure but a 401, 403 or 404, which blank them as here
   ([[cire-budget#Client-Store Fetch-Lift]]).

Both the success and the failure branch are **generation-guarded**:
`invalidateXxx` bumps a per-wedding counter, and a load that settles —
success or failure — after a newer invalidate has landed touches nothing,
because a newer load already owns the entry. Without the guard on the
failure branch specifically, an abandoned load's late rejection would blank
rows a newer, still-in-flight load (or a newer success) has already claimed.

Shared export surface, and what each does under a stale mark:

| Export                         | Under a stale mark                                                                                                                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hasCachedXxx(id)`             | `false` — the refetch trigger, not a render gate, and not reactive                                                                                                                 |
| `xxxAccessor(id)`              | Unchanged: still the last-known rows. A list with undo deletes leaves out the rows being deleted                                                                                   |
| `peekCachedXxx(id)`            | Also still returns the last-known rows — deliberately does **not** consult the stale mark (see the gap below)                                                                      |
| `setCachedXxx(id, rows)`       | Writes the signal. Does **not** clear the stale mark                                                                                                                               |
| `invalidateXxx(id)`            | Marks stale, bumps the generation, drops any inflight slot. Does **not** touch the signal                                                                                          |
| `ensureXxxLoaded(id, fetcher)` | No-op if already fresh; otherwise dedupes and fetches. Success writes the rows and clears the stale mark; failure blanks the signal and rethrows. Both branches generation-guarded |
| `dropXxx(id)`                  | Not a stale mark: forgets the wedding. See "Lifetime" below                                                                                                                        |

**The enquiries cache is paged.** Beside the rows it keeps the cursor after
the last page loaded, and four exports the other caches do not have:

| Export                                          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enquiriesNextCursor(id)`                       | The cursor accessor; `null` once every page is loaded                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `loadMoreEnquiries(id, fetcher, clearsOnError)` | Fetches the next page and merges it into the rows as they are when it arrives, in the server's order; a row held with a later message than the page's copy stays. Fetches nothing for a closed wedding, with no cursor or no rows, or while the wedding is stale, since a page from the old cursor would land below a fresh page one with rows missing between them. A failed page rethrows, and blanks rows and cursor, unless its `clearsOnError` answers `false`; `EnquiriesView` has only a 401, 403 or 404 blank them. Generation-guarded        |
| `refreshEnquiries(id, fetcher, options)`        | Reads page one again over the rows loaded, and answers `"read"`, `"fresh"` when the last read is younger than `olderThanMs`, or `"dropped"`. Joins a read already out. Keeps the rows of later pages and their cursor, and drops a row page one would hold and does not, unless `keep` names it as the read lands. When page one does not reach back past the newest row of the last read, rows between may be missing, so the cursor becomes page one's. A failed read keeps the rows, unless `clearsOnError` says to blank them. Generation-guarded |
| `removeCachedEnquiry(id, enquiryId)`            | Takes out a row the server says the wedding does not have, and drops a read that may still hold it                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

`EnquiriesView` reads through `refreshEnquiries` alone, which hands an empty
cache to `ensureEnquiriesLoaded`; that one stores page one and its cursor and
keeps no later page. `upsertCachedEnquiry` keeps a held row with a later
`updatedAt` than the one given, and marks the inbox stale on a tie, since the
times are whole seconds. While the inbox is stale, Load more reads page one
again and then asks for the next page. `invalidateEnquiries` and `dropEnquiries`
drop an in-flight next page too.

**Known gap, tracked in #620:** `peekCachedXxx` and the readers built
directly on it — `spentSoFar`/`upcomingPayments` (`budget-store.ts`) — don't
consult the stale mark, so they keep returning pre-invalidate figures for the
length of the refetch. A deliberate trade for now, and not yet even
inconsistency-checked across the other six stores' own derived readers.
`vendorCount` (`vendors-store.ts`), `openTaskCount` and `taskCounts`
(`tasks-store.ts`) no longer belong in that first group: they used to read
`cache.get(id)?.xxx()`, so from a cold cache the optional chain short-circuited
before the accessor ever ran and a tracking computation reading them
registered no dependency at all — not a stale-mark gap but a missing
subscription. They now mint the wedding's cache entry and subscribe, the
same as `spentSoFar`/`upcomingPayments` already did, so they re-render once a
load resolves. They still don't consult the stale mark, so the same
pre-invalidate-figures trade this section describes applies to them too —
what changed is that they update at all, not that they update the moment a
refetch starts.

Shipped across all eight caches by PR #860 (write through the signal instead
of deleting the cache entry on invalidate) and PR #864 (this
stale-while-revalidate contract, plus the failure-branch re-authorization
check).

### View caches: one factory, one minute

Every view in the module shell sits behind a `<Show>` (`ModuleShell.tsx`), so a
module or sub-tab switch remounts it. The caches below keep what each view read
so a visit soon after draws at once and sends nothing. Each is a
`createWeddingCache` (`cire/host/src/lib/wedding-cache.ts`): the contract above —
stale but shown, generation-guarded, a refused read blanks, a closed wedding
loads and keeps nothing — plus an age. A view that reads on its own and writes
its answer in (co-hosts, the invite builder, the directory) calls `refuse` when
its read is refused or fails, so nothing draws that value again. A value read more than
`CACHE_MAX_AGE_MS` (one minute) ago counts as stale: the view draws it and reads
again behind it. Guests, co-hosts and other organisers change this data, and
only task and seat changes reach the portal as a push
([[realtime]]), so a co-host's edit shows within a minute of the next
visit. The RSVP replies are kept live instead: while a wedding is open,
`watchReplies` (`rsvps-store.ts`, started by `ModuleShell`) reads them again
every minute (`REPLIES_REFRESH_MS`) unless a view read them in the last half
of that, and when the tab comes back to the front once they are ten seconds
old (`RETURN_FRESH_MS`); never while the tab is hidden, and a read
already out is joined (`refresh` on the cache). An answer equal to the cached
replies writes nothing, so no reader wakes and the RSVP table's badged read
stays badged; a refresh that fails keeps the replies shown, unless it was
answered 401, 403 or 404, which empties them as a refused read does. So a guest's reply on the
invitation reaches the rail's Guests count within about a minute. `GET …/rsvps`
has its own per-user limit, sixty a minute, apart from the export allowance
([[cire-development#CSV exports]]). `setFresh` (a server's whole answer) restarts the age; `setCached` (a
patch) keeps it.

**A patch drops the load sent before it.** `setFresh`, `invalidate`, `refuse`
and `drop` each bump the wedding's generation, so a load already in flight
caches nothing. `setCached` does the same when a load is in flight: it bumps,
clears the in-flight slot and marks the patched value stale, since that read
went out before the write and its answer may not hold it; the next load reads
again. With no load in flight it keeps the stale mark and the age as they
were. The RSVP table, which records replies while its own read may be out,
reads the replies once more when a reply it recorded dropped that read. The
directory, which reads its pages without `ensureLoaded`, numbers each page
read, draws only the newest, caches only a read sent unfiltered at offset 0,
and marks a listing added from the view "in the wedding" on every answer.

**Settings › Profile and the invite builder read on every visit.** Each saves
whole objects with no version — the profile as one body, the builder a slice
at a time — so a form seeded from a value up to a minute old could put back a
co-host's newer save. Both open on a read taken as they mount, never on the
cache: Settings › Profile through `invalidateSettings` and
`ensureSettingsLoaded`, so a budget total patched while its read is out stays,
and the builder on its own read. Both still write every server answer they
hold into the cache, for the rail's wedding card, the Overview, the guest list
and Getting started.

| Cache                | File                                | Read                            | Readers                                                                                                                                      | Kept right by                                                                                                                                                                                          |
| -------------------- | ----------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Settings             | `settings-store.ts`                 | `GET …/settings`                | the rail's wedding card, Overview, the starter dialog, which only reads what is held (Settings › Profile reads on every visit, as `…/settings?include=plan`, and writes the profile in; the plan's counts stay in the panel) | the profile's read and save write their answers; the budget total patches it, and one refused for its currency patches the currency too; a move the starter dialog finds marks it stale                                                                           |
| RSVP replies         | `rsvps-store.ts`                    | `GET …/rsvps`                   | the rail's Guests count and wedding card, Overview tallies, the RSVP table                                                                   | `guestListChanged`; a reply the table records is written in; `watchReplies` reads again every minute and on the tab's return                                                                           |
| RSVP changes card    | `rsvps-store.ts`                    | `GET …/rsvp-changes`            | Overview card                                                                                                                                | the digest switch writes in; once the table's `seen` POST is saved, `noteRsvpChangesSeen` writes the card as nothing unseen (when the badge rows were under the API's 500-pair cap) and marks it stale |
| Invite               | `invite-store.ts`                   | `GET …/invite`                  | guest list (message), Getting started (the builder reads on every visit and writes in)                                                       | the builder writes every body it holds, read or saved, with its FAQs; any tier change marks it stale (`WeddingCacheScope`)                                                                             |
| Starter preview      | `starter-store.ts`                  | `GET …/tasks/templates/starter` | the Add task form, as it opens, and the starter list's dialog                                                                                | every change `tasks-store.ts` learns of drops it; the dialog's Add reads past it, and drops it when it has to draw the list again                                                                      |
| Co-hosts panel       | `hosts-store.ts` (beside the seats) | `GET …/hosts`                   | Settings › Co-hosts                                                                                                                          | `invalidateHosts` drops it; so does the panel's run-sheet scope write                                                                                                                                  |
| Directory first page | `directory-store.ts`                | `GET …/directory`, unfiltered   | Vendors › Browse                                                                                                                             | an add, an enquiry or its delete patches the listing; a vendor deleted drops it                                                                                                                                    |

**The RSVP table and its badges.** The table marks the guests' changes it shows
as seen, from the badge rows it reads beside the replies
([[cire-rsvp-changes]]). Replies the Overview read came without them, so the
table draws those at once and reads both again as it mounts; replies the table
itself read, still fresh, draw with nothing read, and once drawn
(`after-paint.ts`) only the badge rows are read: that read confirms the seat may
still see the replies, and a change since sends the table to read the replies
too, badged. A refused read (403 or 404) empties the table and tells the seat
to reload to see its current access. The replies hold dietary answers: like every cache here they
stay only while the dashboard is on screen ([[retention]]).

**What a minute allows.** A seat removed or narrowed loses its cached rows at
once while the wedding's socket is up: `members-changed` re-reads the wedding
list and the dashboard unmounts ([[#Noticing a lost wedding]]). With the socket
down, a view drawn from a fresh cache sends no read that would be refused, so
the rows the tab already holds can show for up to a minute after the seat
changed. The RSVP table (its badge rows) and the change editors (their head)
still read once drawn, and drop their rows on a refusal; an editor told its head is refused says the seat can no
longer edit.

**The Events page's chunk is fetched early.** `ModuleShell` warms it once the
browser is idle (`whenIdle`), so opening Events from another page waits for no
code. A fetch that fails there says nothing and is asked for again on opening.
The form is in the same chunk: splitting it would add a load that can fail in
view.

**`guestListChanged`** (`guest-list-changed.ts`, beside `schedule-changed.ts`)
drops the RSVP replies after any committed change to what they hold: an editor
save, a spreadsheet import, a revert, a re-mint (the replies carry each
household's code) and a plus-one removal.

**The change editors reuse rows under a basis.** `change-basis.ts` records, per
slice, the exact rows array and the change head it was read at. For the events
that head comes with the rows, in `/events`' `Change-Revision` header, and
`ensureEvents` records it whichever page asked. So the Events page opens cold on
one request: its editor waits for the read the shell has out, takes those rows,
and does not check rows the shell read for this visit (`justRead`). The guests
editor, which needs three slices under one head, reads the head before its rows
([[cire-guest-event-editor]] §3.2); so does the Events page where an answer
names no head, as an API older than the header sends it. A later visit whose slices are still those arrays, fresh, under one head, draws
the draft from them at once and reads `/changes/head` after the frame that drew
it (`after-paint.ts`). The check acts only on the draft it started from: if a
save or a keep-edits reload moved the draft's head while the head read was out,
or is still running, the check does nothing. A head that moved marks an edited
draft stale with the save bar's notice. An untouched draft reloads with the
head as its basis, with Save held (`busy`) until the rows land; if the
organiser edited meanwhile, the edits go back on top of the new rows as
"Reload and keep my edits" puts them, replay notes included, and the Events
page's open form stays on its event. There a typed-in form counts as edited, and
its foot carries the notice. A refused head (403 or 404) drops the
draft. Any reload or patch replaces an array, which ends the basis; so does the
wedding's drop. A photo or a crop stored on the Events page patches a row and
records the basis again, since neither moves the head.

**The Overview draws stale values at once, with one exception.** Its events and
guests decide whether the home is Getting started or the briefing, so when
either is marked stale and both are empty — an import may have just filled
them — the outline holds until their read lands. Stale rows that are not empty
draw the briefing at once.

**Left reading on every visit:** the seating chart, which its page keeps only
while on screen ([[cire-seating]]); an event's questions, whose counts guests
change by answering ([[cire-rsvp-questions#The page that writes them]]); one
guest's reply, read as its form opens; the re-mint warning's count, which guests
change by opening their invitation; the budget's per-head refetch
([[cire-budget]]); and reads a person asks for — a thread, a filtered directory
page, a later page of gifts, a download.

### A chunk that does not load

It offers another try. Every part with a chunk of its own goes through
[`lazy-part.tsx`](../../cire/host/src/components/lazy-part.tsx), never
Solid's `lazy`: `lazyPart` for a view, `lazyDialog` for a dialog. Two parts draw
their own failure and keep `lazy`: Settings' country and currency fields, and
setup. `tests/lib/lazy-parts.node.test.ts` holds the list. Three facts shape it:

- **Only the import is caught.** It becomes a value, not an error, so there is no
  `Errored` to take an error the loaded view throws for a failed load.
- **A second `import()` of the same address may not ask the network.** Chromium
  asks again. WebKit asks again for the chunk itself, but not for a chunk it
  imports or one whose `modulepreload` failed
  ([bug 327747](https://bugs.webkit.org/show_bug.cgi?id=327747)). Firefox asks
  again from 155 ([bug 2055211](https://bugzilla.mozilla.org/show_bug.cgi?id=2055211)).
  After a deploy the old file is gone for all of them. So a retry that fails
  offers a reload while the browser is online. Only the guests editor, the invite
  builder and the Events form hold a `beforeunload` that asks first; every other
  draft goes, so the failed dialog says that a reload loses anything not saved.
- **An early load (`warm`) stays quiet**, and the part asks again when it is drawn.

*Measured 2026-12-31 — a page on a local server importing one module twice, its first request aborted or answered 404, in Playwright's Chromium 156 and WebKit 27.2, counting requests; Firefox read from its bug and `ModuleLoaderBase.cpp`, not run*

The words and the focus are in `cire/host/DESIGN.md` §4. The `cire-host-lazy-retry`
flow blocks the Events page, the run sheet, the phone menu, Search and the crop tool.

### Lifetime: one wedding on screen, one wedding in memory

The caches hold guest names, vendor emails and phone numbers, budget figures
and the gift log. A wedding keeps them only while its dashboard is mounted.
This covers the ten caches above, the seats among them, the view caches, the
change editors' basis, and the upgrade catalogue (`upgrade-store.ts`), which
keeps prices and has no stale mark.

- **Open.** `WeddingCacheScope` in `OrganiserApp.tsx` wraps the module shell,
  and for a helper the run-sheet seat in its place. Its body calls
  `openWeddingCaches(id)` before any view below it runs.
- **Change of seat.** When a role moves to or from `helper` with the wedding
  open, the new seat's scope opens before the old one's cleanup runs.
  `lib/wedding-scope.ts` counts the open scopes: the second to open releases
  every row at once, and the first to end leaves the stores alone, so the new
  seat loads its own rows into stores that take them.
- **Drop.** The scope's `onCleanup` calls `dropWeddingCaches(id)`
  (`lib/wedding-caches.ts`), and the last open scope's releases the rows. One
  hook covers every way out: another wedding, back to the list, Security, a
  hash edit or Back/Forward, the wedding leaving the organiser's list, and
  sign-out.
- **What a drop does, per store** (`dropXxx`). It nulls the signal, so a view
  still holding the accessor lets go of the rows. It then deletes the entry
  and the in-flight slot, and **bumps** the generation. The generation is never
  deleted: a deleted generation reads as 0, which is the value an old load
  captured, and that load would then cache what it fetched.
- **Closed means closed.** Between the last scope's end and the next open, the
  wedding is closed (`lib/wedding-scope.ts`). `setCachedXxx`, `setCatalogue` and
  `upsertCachedVendor` ignore it, and `ensureXxxLoaded` returns `false`
  without fetching. A request a torn-down view started cannot put the rows
  back. During a change of seat the wedding stays open: the answer to a read
  the old seat sent is discarded, and the answer to a write lands in its store
  until the next change of seat or until the wedding is left.
- **One dashboard per wedding.** The dashboard's `Show` is keyed on the wedding
  id, so another wedding is a fresh mount. The dashboard takes its id from the
  key, not from the selection, and reads its summary by that id. A view that
  finishes a request after a switch still writes to its own wedding. A rename
  keeps the id, so it does not remount.
- **Never build a list from nothing.** A patch applies only to a loaded list.
  See `patchTasks` in `ChecklistView` and `patchVendors`/`patchSnap` in the
  vendors, budget and registry views. A write onto `null` would read as a
  complete, fresh list and stop the next load from asking the server. Where
  the list is not loaded, or is stale with a load in flight, the code marks it
  stale or reloads instead (`upsertCachedVendor`, and `ChecklistView`'s
  create).

Returning to a wedding re-issues its reads. That is the cost of dropping.

### Noticing a lost wedding

The API checks the caller's role on every request. What goes stale is the tab:
an organiser removed from a wedding, or narrowed to `helper`, keeps the rows
already on screen until something asks the API again. Owner, editor and
viewer read the same rows, so a change between those three only changes what
the dashboard offers.

`Dashboard` in `OrganiserApp.tsx` re-reads `GET /api/organiser/weddings` and
applies the answer. A wedding missing from the answer sends the route back to
the list. A `helper` role swaps in its seat. Either way the rows go. The re-read
runs on:

- **a push signal for the open wedding.** `Dashboard` listens on
  `cire:wedding:<id>` with `useTopic` (`@shared/realtime/solid`) while a
  wedding is open, for every role — a helper's seat included
  (`surfacesFor().canListen`). The socket's first open, a `members-changed`
  signal, a dropped socket, a reconnect and a stop each re-read the list at
  once, outside the once-a-minute limit. A socket that gives up with no open
  re-reads it at once too, and again at the end of the minute if another
  wedding's gave up meanwhile, so ten weddings opened in a row on a tier with
  no hub cost two reads. A `tasks-changed` signal does not, since no task
  changes who may open the wedding. A member removed or who left, and every
  member of a deleted wedding, gets the signal and then a 1008 close, so their
  tab re-reads and stops listening. A member narrowed to `helper` keeps the
  socket: the re-read swaps in the helper's seat, which goes on listening.
  Either kind of signal, and a reconnect, also marks the run sheet stale for
  every listening seat, a helper's included. In a helper's seat the first
  open, a stop and a give-up mark the run sheet stale too, once the list read
  has been applied. See [[realtime]].
- **a 403 from a wedding route.** `Dashboard` provides its own `AuthContext`
  whose `authFetch` is wrapped by `watchForbidden` (`lib/forbidden-watch.ts`).
  Every request below it is watched.
- **the tab coming back into view, or a move within the dashboard** (module,
  sub-view or wedding). Either one runs at most once a minute
  (`RECHECK_AFTER_MS`). A move that opens a wedding, and a return to the tab
  with one open, first wait a second for its socket (`SOCKET_WAIT_MS`): the
  read of a socket that opens in that second is then the only one, and the
  move or the return sends its own if none has opened. A move inside the
  wedding, and a return with no wedding open, read at once. A module already
  loaded answers from its cache and sends no request, so without the move
  trigger a tab in use could go from module to module and never be refused. A
  401 on the re-read signs the tab out, and that full page load discards the
  heap.
- **a change of the events' times this tab commits** — a save or a delete on the
  Events page that adds or removes an event, moves a start, an end or a zone, or
  renames an event whose times cannot be read
  (`eventTimesChanged`, `lib/event-times-changed.ts`) — at once, outside the
  once-a-minute limit. Any other save of words reads nothing, and an import or a
  revert reloads the page. The list carries
  each wedding's guest-data warning for its owners and editors (`guestDataBound`,
  drawn by `GuestDataBoundNotice`), which turns on whether every event can be
  dated, so the warning leaves on the save that dates the last event and
  appears on one that removes the last event of a wedding past its three
  years. Another tab catches up at its next re-read. The warning's look is in
  [`cire/host/DESIGN.md`](../../cire/host/DESIGN.md#a-weddings-guest-list-close-to-its-three-years);
  its rule is [[retention]]'s three years from creation.

Concurrent triggers share one request. The exceptions are a 403 on a request
sent after the shared request started, and a push signal, first open, reconnect,
stop or schedule change that arrives after it started: the answer may predate
the change they report, so a new request goes out. A dropped socket reports no
change of its own, so it joins a request in flight. A request unanswered after
30 s is abandoned, and only the newest request's answer is applied. A failed
answer, or one without a list, changes nothing. The list is also written
locally: a created wedding, a rename, or the upgrade return's own refresh. An
answer that arrives after one of those local writes is thrown away and the
list is asked for once more.

A tab hidden for two ping intervals closes its socket, and shown again it
reopens it. Every reconnect reads the list at once. So a return reads the list
once when the socket reopens within the second. A slower reopening costs a
second read where the last one is a minute old, since the return has then sent
its own. How often a real return reopens within the second is not measured.

A read sent for a first open, a `members-changed` signal, a reconnect, a stop, a
give-up, a return or a move goes again if it is not applied. It takes the
answer of any newer list read that overtakes it. If none is applied, or none
answers in 30 s, one read is owed a minute later, and again until one is
applied. One timer serves all of them, so they never owe more than one read
between them.

An owed read, a repeat or the one a give-up owes at the end of the minute, is
never sent while the tab is hidden. When the tab is shown and the minute is up,
it takes the place of the return's own read, after the same wait, and a read
sent since the tab was shown serves for it. The minute runs on the monotonic
clock. Once applied, an owed read also re-reads a helper's run sheet, which the
return's own does not.

Push stops in a tab when no hub is bound on the tier, when the socket is
blocked, after six failed attempts, or when the hub closes the socket with
1008 (access revoked, the topic or the member's socket cap, or a frame other
than `ping`). It stays stopped in that tab
until the open wedding changes or the page reloads. Until then, a tab left
untouched waits for its next request, move or return to view. Each time push
stops, the tab reports it to `POST /api/realtime/fallback`
([realtime.ts](../../cire/host/src/lib/realtime.ts)).

The views below read from the same socket, never one of their own.
`Dashboard` sorts each signal by its kind and counts it in one of two
contexts:

| Event                                                 | Caches marked stale                      | Context bumped                                                                             | Read by                                                               |
| ----------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `members-changed`                                     | the seats (`hosts-store`), the run sheet | `MembersChangedContext` ([members-changed.ts](../../cire/host/src/lib/members-changed.ts)) | the co-host panel; the checklist, for its holder faces; the run sheet |
| `tasks-changed`                                       | the tasks (`tasks-store`), the run sheet | `TasksChangedContext` ([tasks-changed.ts](../../cire/host/src/lib/tasks-changed.ts))       | the checklist; Overview's checklist card; the run sheet               |
| a reconnect                                           | all of the above                         | both                                                                                       | all of the above                                                      |
| a first open, a stop or a give-up, in a helper's seat | the run sheet, by its mounted view       | `MembersChangedContext`                                                                    | the run sheet                                                         |

Marking a cache stale sends nothing and leaves a read in flight alone: a view
that is not on screen reads again when it next mounts. A view that is on
screen reads again at once, or as soon as its read in flight and its own
writes are over.

- **The co-host panel** (`HostsPanel`) reads `GET /hosts` again, so it shows an
  added, re-roled or removed member, and a helper's new scope, within seconds.
  A failed re-read keeps the list on screen, and only the newest read's answer
  is applied. While one of the panel's own writes is out (an add, a removal, a
  role change or a scope change), a signal's re-read waits, and a read that
  lands, or was sent before a write ended, is dropped, since it may predate the
  write; once the last write ends, one read goes. A seat the re-read shows as
  the panel already does keeps its row object, so `<For>` keeps the row and the
  focus of an owner on its role or scope select. A scope write in flight is
  kept by the seat's profile id, so its select shows the scope being set and
  stays `aria-busy` until the write ends.
- **The checklist** (`ChecklistView`) reads `GET /tasks` again on
  `tasks-changed`, and `GET /hosts` on `members-changed` once it has needed the
  seats. Its own create, tick, edit, delete and holder writes are marked out
  in `tasks-store` (`beginTaskWrite`): a signal's re-read waits while one is
  out, a read that lands while one is out, or was sent before one ended, is
  dropped, and one read goes once the last write ends. So a re-read never
  undoes what the organiser just did on screen, and the read after the write
  goes whichever reaches the tab first, the write's answer or its signal.
  See [[cire-checklist-tasks#Live refresh]].
- **Overview** reads the tasks again on `tasks-changed`, unless the checklist
  is locked below Gold.
- Both task views re-read through `rereadTasks`: signals that land while a
  read is out cost one more read between them, so a burst of writes costs a
  tab at most two reads.

## Testing

happy-dom does not evaluate container queries, so both surfaces of a two-surface
component are in the DOM during tests and neither is hidden. Scope queries to the
landmark you mean (the nav tests do this for the rail vs the module menu, the
budget tests for each category `<section>`) rather than
asserting on visibility. Do not assert on class strings.

The invite builder's cards are a different case worth knowing:
`SectionCard`'s inactive-card `hidden` attribute is a REAL DOM attribute
(not a CSS class happy-dom ignores), and `@testing-library/dom`'s `getByRole`
excludes hidden elements from the accessibility tree even in happy-dom —
`getByLabelText`/`getByText` do not. So `InviteBuilder.dom.test.tsx` needs its
`openSection("Hero")` helper (moves to the card's view and, under Content,
clicks the named section) before any `getByRole` query against another card's
controls, but the many tests that only
read/type into fields via `getByLabelText` across several sections in one flow
needed no change at all.

What that leaves testable, and where it lives:

| What | Where |
|---|---|
| Utility names + custom-property wiring (the silent-collapse failure mode) | `styles/layout-utilities.test.ts` — static text, no DOM |
| The Checklist's groups, its filter, and a task's details in either place, with focus and unsaved fields kept across the change of layout | `ChecklistView.dom.test.tsx`, `ChecklistView.side.dom.test.tsx` |
| The same in a real browser: a ticked box keeping the focus in every frame, a date typed part by part, and no sideways scroll from 288 to 1600px of panel | `ChecklistView.dates.browser.test.tsx` |
| The Budget's side column: what is open in either place, focus and unsaved fields kept across the change of layout, and what a refused write leaves | `BudgetView.side.dom.test.tsx` |
| The same in a real browser: the tracks at each width with no sideways scroll, a field's text, cursor and focus kept as it moves, no half-typed amount sent, and the bar's parts at their share | `BudgetView.bench.browser.test.tsx` |
| The gift list beside its forms in a real browser: which places each width draws, what is typed kept across the change of layout, a refusal in the form it is about, a removed gift and a lost right to edit, two across, and print | `RegistryView.bench.browser.test.tsx` |
| Settings, Co-hosts and Export beside and above their column, what is typed kept across the change, a dialog left open over it, and print | `BenchPage.browser.test.tsx`, `SettingsPanel.window.browser.test.tsx` |
| The field being typed in kept on screen as a phone is unfolded and folded, and a long name whole in the narrowest column | `ModuleShell.typing.browser.test.tsx` |
| RSVPs beside its column in a real browser: which layout each width draws, no head, badge or button cut, a reply opening beside a list that holds still, what is typed kept across the change of layout with the page on the same guest, the keyboard's way in and back, print in one column, and text at 200% | `RsvpView.bench.browser.test.tsx` |
| What the caterer is told: only those attending counted, each need once a guest, every note shown, and a need the API says may not be passed on left out and counted | `RsvpGlance.dom.test.tsx` |
| Households two across: the order on screen and in the document, rows of unlike height, the range line, the head strips over their columns, the reader's place across the change of width, and one across on paper | `GuestTable.halves.browser.test.tsx` |
| Master-detail behaviour: draft-per-enquiry, no cross-thread messages, placeholder, `aria-current` cardinality, post-reply refresh | `EnquiriesView.dom.test.tsx`, `EnquiryInbox.dom.test.tsx` |
| The inbox after a reply and on the tab's return: the server's time on a skewed clock, a later row kept, one read of the list and one of the thread, the draft and focus kept, a new message said | `EnquiriesView.return.dom.test.tsx`; the merge itself in `enquiries-store.test.ts` |
| Which preview layer mounts, and that its crossover matches `@4xl/builder` | `InviteBuilder.dom.test.tsx` — a stub `ResizeObserver` reporting a fixed content-box width; a reasonable cheap choice in the unit tier, since happy-dom runs no layout, not a workaround for a missing harness |
| The RSVP view's event tabs (in the view bar beside the shell's sub-tabs, ids apart, keys, a strip of twelve), sort heads, the head row stuck under the bar, and the stacked rows on a phone | `RsvpView.events.browser.test.tsx`, real Chromium, with the real `ModuleShell` around it; screenshots in light and dark land in its gitignored `__screenshots__/` |
| Where the rail opens on its own, the choice across widths and a reload, and a phone held sideways: icons, no bar at the foot, a top bar that scrolls away, the open row in view | `ModuleSidebar.window.browser.test.tsx` |
| The Overview in a small window: three late rows before any scroll, its strip in every state, the folded "Later" list, the middle of an unfolded phone left clear, and at every width the order its parts take the Tab key in | `Overview.window.browser.test.tsx` |
| The page on every frame of the sidebar's slide, and `--rail-beside` on the pages that split at the fold alone | `ModuleSidebar.slide.browser.test.tsx` |
| The bars' sizes either side of 90, 115 and 155rem, and the room over a stuck bar | `ViewBar.strip.browser.test.tsx` |
| The collapsed rail: icons and toggle that do not move, collapsed icons at 3:1 and the tooltip's text at 4.5:1 in both themes, the tooltip's place and stacking, a label closed with a transition running inside it gone in one frame, a row's label in its tooltip only on the collapsed rail and its hint in both, Chrome's names and descriptions, labels kept off a locked row's card and no dwell, a locked row's label back on Escape and gone once the focus leaves the row, the label fade only after a press, the slide only on a press, reduced motion, and the phone's menu ignoring the choice at 390; the phone's bottom bar absent at 1280 with `--foot-h` at 0px, at 390 a fixed box at `bottom: var(--foot-h)` and a toast region standing on its top, and an open menu closed by widening past the rail breakpoint | `ModuleSidebar.collapse.browser.test.tsx`, real Chromium, real `ModuleShell`; clears `cire.host.rail` before and after each test, since the browser context is shared across files. Its frame-time measurement runs only with `VITE_RAIL_SLIDE_BENCH=1`. The toggle, the stored choice across a reload, a locked card opened and closed from the narrow rail and the rail sticking below the real top bar are in the `cire-checklist-starter` E2E flow |
| The stuck stack on Households, Edit and RSVPs under Guests at 1280 and 390, under the real `TopBar`: layers meeting to the pixel inside the height limits, the household bar on screen, the household list drawn near the screen (at most 30 of 300 drawn, the last reachable, focus and an open menu's household kept, Tab and Shift+Tab past the drawn edge, a search drawing matches edge to edge, the households drawn meeting edge to edge halfway down, across 47rem and after a print, nothing jumping as the page scrolls up or the panel narrows, every household in print, the hidden range line), the editor's cards drawn near the screen (at most 30 drawn and under 4,000 elements before and after the first key, Tab and Shift+Tab past the drawn edge, Add household and "Fix 1 error" landing focus on screen, an open popover's card kept, a card's sideways scroll kept, the cut-short heads read from a card still drawn, the page still as a card gains and loses a guest, the card at the stack's foot held through Undo, Discard and Reload and keep my edits far above, a deleted card closed over, nothing jumping as the page scrolls up three windows, every card in print, the hidden range line), searches, reply filters, sorts, event and sub-tab changes landing at the stack's foot, a first reply recorded deep under every reply order leaving the page where it was, the panel's hold letting go, `--bar-h` ahead of the bar's slide and gone with the bar, focus kept clear, an invite-message link's view on screen, no sideways scroll on a phone, each view's narrow line, the invite builder's two tiers in the bar (one row at 1280, two at 1024, the phone's pill and menu at 390), one tooltip and no per-household popup | `GuestsStack.browser.test.tsx` and its six `GuestsStack.*.browser.test.tsx` siblings (the household list, the editor's cards and the replies, split so Vitest runs them side by side), 300 households in the real `ModuleShell`; a pass or fail per check in `cire/host/.vitest/guests-stack/results-<part>.json`, one per file |
| The arriving view's fade in the module panel: the first view not fading, a sub-tab press under the stuck bar, a module change to a view with no `Suspense`, the `Suspense` hand-off, the run sheet's day replacing its own loading row at once, reduced motion, the invite builder not re-faded, and the guests editor's save bar outside the fade | `ModuleShell.view-arrive.browser.test.tsx`, real Chromium, real `ModuleShell` under the real `TopBar`; a pass or fail per check in `cire/host/.vitest/view-arrive/results.json`, and pictures of a sub-tab press at 390 and 1280 in light and dark in `e2e-artifacts/cire-host/view-arrive/` |
| The page's one tooltip: hover after its delay (none if the pointer leaves first, kept while it moves within the control), the skip window, never for a touch or a tap, keyboard focus at once, closed by Escape, activation, a press, leaving or blur, gone with its control, in `<body>` over a sticky bar, `TipNote` a tab stop described once by its text, ringed inside its edge, its keyboard tip or one in a modal keeping Escape, the scale-in on a delayed open only and from the near edge when flipped below, open while the pointer crosses to the panel and rests there, a closing panel gone in one frame, the next tip on a scripted focus move, and one Escape closing both the tip and an earlier popover | `ActionTip.browser.test.tsx`, real Chromium |
| The guests editor's unsaved-changes bar rising from the window's foot, gone at once on Discard, still under reduced motion, and a control Tab reaches behind it scrolling clear | `unsaved-bar.browser.test.tsx`, real Chromium; a toast standing clear above the bar at 1280 and 390, `unsaved-bar.toast.browser.test.tsx` |
| The bar of a WithJoy file's preview: its rise, its place over the report at 390 and 1280, the counts, Apply and Change history holding still as it comes and goes, the room at the page's end with text at 16 to 32px, and each control after the report clear of it | `ImportPanel.withjoy.browser.test.tsx`, real Chromium, real `ModuleShell`; pictures in `e2e-artifacts/cire-host/withjoy-preview/` |
| The run sheet's thread, and its `run-sheet` switch from two grid tracks to three | `RunSheetView.browser.test.tsx`, at 390 and 1280px |
| The container queries themselves | `bun run --cwd cire/host test:browser` — a real-Chromium tier documented in `wiki/conventions/browser-tests.md`. Worked example: `cire/host/tests/components/PreviewInviteButton.browser.test.tsx`, which asserts the "Preview invite" label is clipped to `sr-only` at phone width and swaps to the written label once the `frame` container passes 42rem. |
