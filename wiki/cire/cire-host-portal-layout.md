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
last-reviewed: 2026-12-26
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

Neither is a viewport query. The portal has had container queries in its shell
since the 2026-07-22 redesign; what this page adds is the second half — the
intrinsic layer — and the removal of the fixed page cap that made most of the
wide-layout code unreachable.

## The root's scrollbar gutter

`<html>` takes `scrollbar-gutter: stable` ([global.css](../../cire/host/src/styles/global.css), `@layer base`). Where scrollbars are classic (Windows, Linux, macOS set to show them always) the page keeps a scrollbar's width whether or not it scrolls, so a view shorter than the window is as wide as one that scrolls: Edit's Web editor and Spreadsheet import, or any module switch, move nothing sideways. Overlay scrollbars (phones, macOS by default) reserve nothing.

Two things follow:

- **The overlay scroll lock must not pad the root.** A lock that pads `<html>` by `innerWidth − clientWidth`, to stand in for the scrollbar it hides, pads it by the gutter, which is still there under `overflow: hidden`: the page would narrow twice and every right-aligned control would jump as the overlay opens. No overlay here pads it. `@shared/ui`'s `DropdownMenu` locks nothing (`modal="pointer"`), and UI SDK's lock, which `Dialog` and the command palette use ([[ui-sdk-pilot]]), sets `overflow: hidden` and `scrollbar-gutter: stable` on the scroller and pads it only where the browser has no `scrollbar-gutter` (Safari before 18.2, on the support floor), its only stand-in there.
- **Nothing paints in the gutter.** A fixed box, a top-layer dialog and its `::backdrop`, and the root's own background all stop at it: Chromium on macOS draws it as an empty scrollbar track. On a short view a veil or a right-edge drawer ends 15px short of the window. Accepted: on a long page the live scrollbar already stood there.
- **Setup is the one thing that gives the gutter up.** While a wedding's setup covers the window, `<html>` carries `data-setup-open`, which sets `scrollbar-gutter: auto` and `overflow: hidden` and hides the phone's tab bar, so the picture reaches the window's edge. Nothing beneath it can be seen to move ([[cire-organiser#Setup]]).

_Measured 2026-12-04 — throwaway browser test in `cire/host` under the classic-scrollbar wrapper ([[browser-tests#Width]], "Classic scrollbars on a Mac"), 600×400: a `position: fixed` box and a `showModal()` dialog laid out to 600px, a screenshot over the gutter showed neither, nor `html { background: lime }`; `::backdrop` 585px_

The browser tier pins both rules: `cire/host/tests/styles/scroll-gutter.browser.test.tsx`.

## The frame: `page-frame`

`cire/host/src/styles/global.css` defines it. Every top-level surface wears
it: the masthead, `<main>`, the login card, and the two portalled save bars in
the guests/events editors (so a `fixed` bar's contents line up with the page
behind it).

```css
@utility page-frame {
  width: 100%;
  max-width: var(--page-max, 100rem);
  margin-inline: auto;
  padding-inline: clamp(1.25rem, 3cqi, 3.5rem);

  @media (width < 20rem) {
    padding-inline: 0.5rem;
  }
}
```

- **`max-width: 100rem`** replaced a hard `max-w-[1100px]`. On a 2560px monitor
  the old cap threw away more than half the screen _and_ — more importantly —
  kept the panel below every wide-layout threshold the components already
  declared: the invite builder's `@4xl/builder` side-by-side preview could never
  fire, because the panel physically could not reach 56rem.
- **Gutters are `cqi`-based**, so they scale continuously instead of stepping at
  a breakpoint. They resolve against `@container/frame` on the document wrapper;
  outside it (the portalled save bars) `cqi` falls back to the viewport, which is
  the right reference for a viewport-anchored element anyway.
- **`--page-max` is the knob.** The login page sets `[--page-max:30rem]` — a
  sign-in card has one job and shouldn't grow with the screen.
- **It behaves differently inside a `<Portal>`.** The guests/events editors' save
  bars are `position: fixed` inside a Portal (they must be, because an ancestor
  panel declares `container-type`, which would otherwise become their containing
  block). Appended to `document.body`, they have no query-container ancestor, so
  `3cqi` falls back to the small-viewport size. That is the right reference for a
  viewport-anchored bar, but it tracks a different box from the in-page frame —
  where scrollbars are classic they disagree by the root's scrollbar gutter. Accepted; do not assume
  `page-frame` is context-free.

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

100rem is a judgement, not a law: far enough that a widescreen gets the rail, a
wide panel and the builder's live preview at once; short enough that a guest
table row is still scannable in one sweep.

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
  it safe to put `container-type: inline-size` on an `auto-grid` child — which the
  event cards do. Swapping the minimum for `min-content` / `max-content` / `auto`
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

| Surface                       | `--auto-grid-min` | Why                                           |
| ----------------------------- | ----------------- | --------------------------------------------- |
| Overview module cards         | 15rem             | A number plus a label; small cards read fine. |
| Wedding list                  | 20rem             | Slug + display name + CTA line.               |
| Event cards                   | 26rem             | Header, details grid, palette chips, links.   |
| Directory listings            | 19rem             | Name + category chips + a line of meta.       |
| Settings fields, import steps | 17rem             | A single input or a short paragraph.          |
| Builder field grids           | 15rem             | A labelled `<select>`.                        |

## A list with a side column

`Bench.tsx` lays out a planning page as a list with one column beside it. The Budget, the Checklist and My vendors use it. The column holds what is open, and what the page rests on while nothing is: Payments due on the Budget, the months to the wedding on the Checklist, Coming up on My vendors.

| Panel width    | Layout                                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Under 48rem    | One column. What is open stands under its row; what rests stands above the list, but for Coming up, which is not drawn     |
| 48rem to 56rem | Two. The side column starts just past the middle of the page, so on a phone unfolded like a book the fold falls in the gap |
| 56rem and up   | The list takes up to 52rem and the column the rest, at least 20rem                                                         |
| 80rem and up   | The Checklist's later months and done tasks stand in a second column of the list                                           |
| 92rem and up   | The Budget's list splits into two halves inside one box; on My vendors the booked services stand beside those still to book |

- **The script decides, not the stylesheet.** `createPane` in `ViewBar.tsx` reads the panel's width in the reader's own rem and sets `data-pane`; the `bench` utility follows the attribute. A container query beside it would be a second reader of the same line, and the two part company for a reader with larger text.
- **`--shell-half`** is the middle of the page. `shell-half` sets it on the row that holds the rail and the panel, and `@property` registers it as a length, so it arrives as pixels. `ModuleShell` adds that class only for a module that uses `Bench`: the value changes with every pixel of a resize and is inherited, so it makes the browser restyle everything under it. A page that starts to use `Bench` joins that test.
- **What is open is drawn once, and moves.** Details render through a `Portal` into an element that `Bench` puts under the row or in the column. Unfolding a phone or turning a tablet with a form half filled therefore loses nothing typed, ticked or chosen, and there is no second copy to keep in step. Moving an element blurs the field in hand, so `createPick` holds its `change` back, puts focus and the cursor back after, and sends the `change` when the field is really left.
- **The column sticks** under the bars and scrolls inside the screen (`bench-pane`). It clips at its edge, so it holds a card (`SidePanel`): a bare control there would lose part of its focus ring. Safari leaves a scroll box with no control in it out of the Tab order, so the column is a tab stop itself while it scrolls and holds none.

## Named containers

| Container   | Declared on                                         | Queried for                                                         |
| ----------- | --------------------------------------------------- | ------------------------------------------------------------------- |
| `frame`     | document wrapper (`index.astro`)                    | masthead/main vertical rhythm                                       |
| `page`      | `OrganiserApp`'s root                               | views outside the module shell                                      |
| `shell`     | `ModuleShell`'s root, and a helper's `RunSheetSeat` | rail vs bottom bar, shell gap, rail width, the shell's foot padding |
| `panel`     | the module panel                                    | per-module layout switches                                          |
| `builder`   | the invite-builder card                             | form-only vs form + preview pane                                    |
| `card`      | an event card                                       | the card's own details grid                                         |
| `enquiries` | the enquiries view                                  | inbox-or-thread vs inbox-and-thread                                 |
| `run-sheet` | a loaded run sheet (`RunSheetView`)                 | the time column's width, the holders' column                        |

A container cannot be queried by the element that declares it — the query always
sits on a descendant. `card` and `enquiries` are new; both exist because a
component was previously reading a container it did not live in.

## Layout switches worth knowing

- **Module rail** (`ModuleSidebar`) — `@2xl/shell` swaps the phone's bottom bar for
  the rail, and the rail is `sticky self-start` from the same threshold, at
  `top-[calc(var(--chrome-h)+var(--rail-air))]`: under the page's sticky top
  bar, whose height is `--chrome-h`, plus 1.5rem of air (`--rail-air`, set on
  the rail).
  A smaller offset slides the rail's top rows under the bar once the page
  scrolls. Without `self-start` the flex row stretches it to the panel's height
  and there is nothing left to slide against. It is never taller than the
  window (`max-h-[calc(100svh-var(--chrome-h)-2*var(--rail-air))]`): on a
  short window its groups scroll inside it, with no scrollbar, and its footer
  stays at its foot. Widening to `w-56`
  at `@5xl/shell`.
  A toggle at the rail's top, above Overview and a hairline, collapses it to
  its icons (2.625rem, the row's own padding around the icon, so no icon moves)
  and back. It stays in one place in both states, and it is first in the tab
  order because it is first on screen. The width is two whole class sets swapped by a ternary, since a
  collapsed width beside `w-52` would lose to the `@5xl/shell:w-56` variant, and
  it slides over `--dur-base` on a press only; a step at `@5xl/shell` lands at
  once. Collapsed, an icon is all a row shows, so it drops its 80% fade and the
  active one turns `gold-ink`, to read at 3:1. The browser keeps the choice in `localStorage`
  (`cire.host.rail`, `src/lib/rail-preference.ts`), read as the sidebar is
  created so a collapsed page never slides on load; the phone ignores it.
  Collapsed, a row keeps its label as its accessible name — in flow at no
  width, because `sr-only` would drop the label's line box and every row below
  would rise — and shows it, with the module's hint, in a UI SDK tooltip on
  hover after 300ms or at once on keyboard focus, Escape's return to a locked
  row included. `cire/host/DESIGN.md` §5 The
  rail, collapsed holds the design and its trade-offs.
  A row for a module the wedding's tier does not include stays on both the rail
  and the phone's module menu, its icon faded to `text-text-faint` and its name
  in `text-text-muted`, and inert. On the expanded rail a small pill at its
  right names the plan that opens it ("Gold", "Crimson": `@shared/ui`'s
  `Chip`, outlined, neutral, small caps), and a phone's tile keeps its lock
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
  (`module-rows-store.ts`, dropped with the other caches). Settings → Profile
  lists the same downloads for an owner in one place (`LockedModuleDownloads.tsx`).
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
  at zero, and a locked row shows no count. Collapsed, a counted row shows a dot on its icon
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
  or that tab opens the Events or Guests editor. No push marks the settings
  either, so after another owner changes the month the starter dialog can show
  the new due dates over a sentence about the old month, until the page
  reloads or the Overview or Settings › Profile reads the settings again. The
  card leaves Settings › Profile, the RSVPs tab and the Events and Guests editors to their own reads,
  which fill the caches. Each cache also keeps whether its last read failed,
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
  the editors' save bars, the invite builder's save bar and narrow preview, and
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
- **Overview** (`Overview`) — three bands. The briefing, one accent card with
  the countdown and the RSVP totals, splits into two halves at `@3xl/panel`
  (`2fr 3fr`, a hairline between); the RSVP half is its own `replies`
  container, so its four figures run two to a row until `@md/replies` and four
  after. Under it, `overview-body` (a utility in `global.css`) stacks the
  agenda, a side column (the RSVP changes, attending by event, and guests &
  events) and the checklist, vendors and budget cards; from 56rem of panel
  (`@4xl/panel`) the side column runs down the right of the other two
  (`3fr 2fr`, rows `auto 1fr`), so the module cards sit right under the agenda
  however tall the side column is. The agenda card is its own `agenda`
  container and splits its rows in two only at `@3xl/agenda`, which it reaches
  only when it runs the full width. The areas are a named utility rather than
  arbitrary classes, which Tailwind does not extract from a quoted template.
- **Invite builder** (`invite/InviteBuilder`) — `@4xl/builder` puts the composed
  `PreviewPane` beside the form (sticky, `w-80`, `w-96` from `@6xl/builder`). This
  code predates this pass; it was simply unreachable under the old page cap.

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
  4. `handleSend` refreshes the list with `setCachedEnquiries` — it
     already holds the new row, so writing it straight in skips a pointless
     round trip. The thread works the same way: the reply's response carries
     the sent message, so `handleSend` puts it at the head of the loaded
     thread (the API lists a thread newest first) instead of reading the
     thread again. Only a thread still loading, or showing another enquiry,
     is read again. What _has_ changed is
     `invalidateEnquiries` itself: it no longer does `cache.delete(...)` (the
     historical bug this note used to warn about, which minted a new signal
     the always-mounted inbox never saw). It now marks the wedding `stale`,
     bumps the generation, and drops the inflight slot instead — see
     "Organiser client caches: stale-while-revalidate" below. The rule for
     the _other_ kind of reload — recovering after a failed write, rather
     than folding in a response you already have — is the mirror image of
     `handleSend`'s: go through `invalidateXxx` + `ensureXxxLoaded`, never a
     bare `setCachedXxx`, because only `ensureXxxLoaded` carries the
     generation guard and the failure branch that blanks the rows on a
     refused refetch. That is exactly what `BudgetView`, `ChecklistView`,
     `RegistryView` and `VendorsView`'s `reload()` do. The store-level fix
     is shipped — PR #860 (write through the signal instead of
     deleting the entry) and PR #864 (stale-while-revalidate).

- **Event cards** (`EventTable`) — cards flow in an `auto-grid`; each card is its
  own `@container/card` and its details grid switches at `@md/card`.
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
  - Below a 45rem panel (37rem for a viewer, whose table is narrower) each row
    becomes three columns — the reply's mark over its word, the name and its
    lines, the button — the sort a select and the reply filter a row of its
    own: a page-scrolling table is clipped, never scrolled, so it is never drawn
    narrower than its columns.
  - Only the replies near the screen are drawn (`WindowedReplies` on
    `lib/window-list.ts`), in flow between two spacer rows in the table and two
    spacer items in the stacked list. The head row is a fixed
    `--rsvp-head-h` (2.75rem, its hairline counted in), so the table's stuck
    stack is `--chrome-h + --bar-h + --rsvp-head-h`, which the rows' scroll
    margin and the list's foot both read.

- **Households** (`GuestTable`) — one group and one table per household under
  one head strip, each household's bar held while it is on screen; below a
  47rem panel the rows stack and the household's actions go behind a "⋯". One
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
  to rest. The Events module's Edit tab shares
  `EditWorkspace`, so its mode switch is in the bar too.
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
| `hasCachedXxx(id)`             | `false` — the refetch trigger, not a render gate                                                                                                                                   |
| `xxxAccessor(id)`              | Unchanged: still the last-known rows. A list with undo deletes leaves out the rows being deleted                                                                                   |
| `peekCachedXxx(id)`            | Also still returns the last-known rows — deliberately does **not** consult the stale mark (see the gap below)                                                                      |
| `setCachedXxx(id, rows)`       | Writes the signal. Does **not** clear the stale mark                                                                                                                               |
| `invalidateXxx(id)`            | Marks stale, bumps the generation, drops any inflight slot. Does **not** touch the signal                                                                                          |
| `ensureXxxLoaded(id, fetcher)` | No-op if already fresh; otherwise dedupes and fetches. Success writes the rows and clears the stale mark; failure blanks the signal and rethrows. Both branches generation-guarded |
| `dropXxx(id)`                  | Not a stale mark: forgets the wedding. See "Lifetime" below                                                                                                                        |

**The enquiries cache is paged.** Beside the rows it keeps the cursor after
the last page loaded, and two exports the other caches do not have:

| Export                           | What it does                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enquiriesNextCursor(id)`        | The cursor accessor; `null` once every page is loaded                                                                                                                                                                                                                                                                                                                                                   |
| `loadMoreEnquiries(id, fetcher)` | Fetches the next page and merges it into the rows as they are when it arrives, in the server's order. Fetches nothing for a closed wedding, with no cursor or no rows, or while the wedding is stale, since a page from the old cursor would land below a fresh page one with rows missing between them. A refused page blanks rows and cursor and rethrows, like a refused refetch. Generation-guarded |

`ensureEnquiriesLoaded` stores page one and its cursor; a refetch after an
invalidate puts the inbox back to page one. `invalidateEnquiries` and
`dropEnquiries` drop an in-flight next page too.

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
old (`REPLIES_FOCUS_FRESH_MS`); never while the tab is hidden, and a read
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
| Settings             | `settings-store.ts`                 | `GET …/settings`                | the rail's wedding card, Overview, the starter dialog, which only reads what is held (Settings › Profile reads on every visit and writes in) | the profile's read and save write their answers; the budget total patches it; a move the starter dialog finds marks it stale                                                                           |
| RSVP replies         | `rsvps-store.ts`                    | `GET …/rsvps`                   | the rail's Guests count and wedding card, Overview tallies, the RSVP table                                                                   | `guestListChanged`; a reply the table records is written in; `watchReplies` reads again every minute and on the tab's return                                                                           |
| RSVP changes card    | `rsvps-store.ts`                    | `GET …/rsvp-changes`            | Overview card                                                                                                                                | the digest switch writes in; once the table's `seen` POST is saved, `noteRsvpChangesSeen` writes the card as nothing unseen (when the badge rows were under the API's 500-pair cap) and marks it stale |
| Invite               | `invite-store.ts`                   | `GET …/invite`                  | guest list (message), Getting started (the builder reads on every visit and writes in)                                                       | the builder writes every body it holds, read or saved, with its FAQs; any tier change marks it stale (`WeddingCacheScope`)                                                                             |
| Starter preview      | `starter-store.ts`                  | `GET …/tasks/templates/starter` | the starter checklist dialog                                                                                                                 | every change `tasks-store.ts` learns of drops it; the dialog's Add reads past it, and drops it when it has to draw the list again                                                                      |
| Co-hosts panel       | `hosts-store.ts` (beside the seats) | `GET …/hosts`                   | Settings › Co-hosts                                                                                                                          | `invalidateHosts` drops it; so does the panel's run-sheet scope write                                                                                                                                  |
| Directory first page | `directory-store.ts`                | `GET …/directory`, unfiltered   | Vendors › Browse                                                                                                                             | an add patches the listing; a vendor deleted drops it                                                                                                                                                  |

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

**`guestListChanged`** (`guest-list-changed.ts`, beside `schedule-changed.ts`)
drops the RSVP replies after any committed change to what they hold: an editor
save, a spreadsheet import, a revert, a re-mint (the replies carry each
household's code) and a plus-one removal.

**The change editors reuse rows under a basis.** An editor reads the change head
before its rows ([[cire-guest-event-editor]] §3.2). `change-basis.ts` records,
per slice, the head an editor read and the exact rows array it then loaded. A
later visit whose slices are still those arrays, fresh, under one head, draws
the draft from them at once and reads `/changes/head` after the frame that drew
it (`after-paint.ts`). The check acts only on the draft it started from: if a
save or a keep-edits reload moved the draft's head while the head read was out,
or is still running, the check does nothing. A head that moved marks an edited
draft stale with the save bar's notice. An untouched draft reloads with the
head as its basis, with Save held (`busy`) until the rows land; if the
organiser edited meanwhile, the edits go back on top of the new rows as
"Reload and keep my edits" puts them, replay notes included, and the schedule
editor's open drawer stays on its event. A refused head (403 or 404) drops the
draft. Any reload or patch replaces an array, which ends the basis; so does the
wedding's drop.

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

### Lifetime: one wedding on screen, one wedding in memory

The caches hold guest names, vendor emails and phone numbers, budget figures
and the gift log. A wedding keeps them only while its dashboard is mounted.
This covers the ten caches above, the seats among them, the view caches, the
change editors' basis, and the upgrade catalogue (`upgrade-store.ts`), which
keeps prices and has no stale mark.

- **Open.** `WeddingCacheScope` in `OrganiserApp.tsx` wraps the module shell,
  and for a helper the run-sheet seat in its place. Its body calls
  `openWeddingCaches(id)` before any view below it runs.
- **Drop.** The same scope's `onCleanup` calls `dropWeddingCaches(id)`
  (`lib/wedding-caches.ts`). One hook covers every way out: another wedding,
  back to the list, Security, a hash edit or Back/Forward, a role that loses
  the dashboard, the wedding leaving the organiser's list, and sign-out.
- **What a drop does, per store** (`dropXxx`). It nulls the signal, so a view
  still holding the accessor lets go of the rows. It then deletes the entry
  and the in-flight slot, and **bumps** the generation. The generation is never
  deleted: a deleted generation reads as 0, which is the value an old load
  captured, and that load would then cache what it fetched.
- **Closed means closed.** Between a drop and the next open, the wedding is
  closed (`lib/wedding-scope.ts`). `setCachedXxx`, `setCatalogue` and
  `upsertCachedVendor` ignore it, and `ensureXxxLoaded` returns `false`
  without fetching. A request a torn-down view started cannot put the rows
  back.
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
the list. A `helper` role swaps in its seat. Either way the scope unmounts and
drops the rows. The re-read runs on:

- **a push signal for the open wedding.** `Dashboard` listens on
  `cire:wedding:<id>` with `useTopic` (`@shared/realtime/solid`) while a
  wedding is open, for every role — a helper's seat included
  (`surfacesFor().canListen`). A `members-changed` signal, a dropped socket, a
  reconnect and a stop each re-read the list at once, outside the
  once-a-minute limit, except a reconnect just after a return to the tab
  (below); a `tasks-changed` signal does not, since no task
  changes who may open the wedding. A member removed or who left, and every
  member of a deleted wedding, gets the signal and then a 1008 close, so their
  tab re-reads and stops listening. A member narrowed to `helper` keeps the
  socket: the re-read swaps in the helper's seat, which goes on listening.
  Either kind of signal, and a reconnect, also marks the run sheet stale for
  every listening seat, a helper's included. See [[realtime]].
- **a 403 from a wedding route.** `Dashboard` provides its own `AuthContext`
  whose `authFetch` is wrapped by `watchForbidden` (`lib/forbidden-watch.ts`).
  Every request below it is watched.
- **the tab coming back into view, or a move within the dashboard** (module,
  sub-view or wedding). Either one runs at most once a minute
  (`RECHECK_AFTER_MS`). A module already loaded answers from its cache and
  sends no request, so without the move trigger a tab in use could go from
  module to module and never be refused. A 401 on the re-read signs the tab
  out, and that full page load discards the heap.
- **a schedule change this tab commits** — an events save, an import or a
  revert, each of which calls `scheduleChanged` (`lib/schedule-changed.ts`)
  once it commits — at once, outside the once-a-minute limit. The list carries
  each wedding's guest-data warning for its owners and editors (`guestDataBound`,
  drawn by `GuestDataBoundNotice`), which turns on whether every event can be
  dated, so the warning leaves on the save that dates the last event and
  appears on one that removes the last event of a wedding past its three
  years. Another tab catches up at its next re-read. The warning's look is in
  [`cire/host/DESIGN.md`](../../cire/host/DESIGN.md#a-weddings-guest-list-close-to-its-three-years);
  its rule is [[retention]]'s three years from creation.

Concurrent triggers share one request. The exceptions are a 403 on a request
sent after the shared request started, and a push signal, reconnect, stop or
schedule change that arrives after it started: the answer may predate the
change they report, so a new request goes out. A dropped socket reports no change of its own, so
it joins a request in flight. A request unanswered after 30 s is
abandoned, and only the newest request's answer is applied. A failed answer,
or one without a list, changes nothing. The list is also written locally: a
created wedding, a rename, or the upgrade return's own refresh. An answer
that arrives after one of those local writes is thrown away and the list is
asked for once more.

A tab hidden for two ping intervals closes its socket, and shown again it
reopens it, so a return can bring both the tab's own re-read and a
reconnect. A reconnect within a second of the tab being shown
(`RESUME_REOPEN_MS`, timed on the monotonic clock, which a wall-clock step
cannot shorten) counts as the return's own: it sends no request while one
started after the show has been applied, waits on one in flight (and on any
newer one that overtakes it) until it is 30 s old, when any trigger
abandons it, and sends its own only if none of them is applied. What
it can miss is a change committed between that request's query and the hub
admitting the socket, under a second. A later reconnect, or one
after a return too soon to re-read, sends its own request as above. So a
return reads the list once when the socket reopens within the second; how
often a real return does is not measured.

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

| Event             | Caches marked stale       | Context bumped                                                                             | Read by                                                |
| ----------------- | ------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `members-changed` | the seats (`hosts-store`) | `MembersChangedContext` ([members-changed.ts](../../cire/host/src/lib/members-changed.ts)) | the co-host panel; the checklist, for its holder faces |
| `tasks-changed`   | the tasks (`tasks-store`) | `TasksChangedContext` ([tasks-changed.ts](../../cire/host/src/lib/tasks-changed.ts))       | the checklist; Overview's checklist card               |
| a reconnect       | both                      | both                                                                                       | all of the above                                       |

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

| What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Where                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Utility names + custom-property wiring (the silent-collapse failure mode)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `styles/layout-utilities.test.ts` — static text, no DOM                                                                                                                                                                                                                                                                                                                                                                                                |
| The Checklist's groups, its filter, and a task's details in either place, with focus and unsaved fields kept across the change of layout                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `ChecklistView.dom.test.tsx`, `ChecklistView.side.dom.test.tsx`                                                                                                                                                                                                                                                                                                                                                                                        |
| The same in a real browser: a ticked box keeping the focus in every frame, a date typed part by part, and no sideways scroll from 288 to 1600px of panel                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `ChecklistView.dates.browser.test.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                 |
| The Budget's side column: what is open in either place, focus and unsaved fields kept across the change of layout, and what a refused write leaves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `BudgetView.side.dom.test.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                         |
| The same in a real browser: the tracks at each width with no sideways scroll, a field's text, cursor and focus kept as it moves, no half-typed amount sent, and the bar's parts at their share                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `BudgetView.bench.browser.test.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Master-detail behaviour: draft-per-enquiry, no cross-thread messages, placeholder, `aria-current` cardinality, post-reply refresh                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `EnquiriesView.dom.test.tsx`, `EnquiryInbox.dom.test.tsx`                                                                                                                                                                                                                                                                                                                                                                                              |
| Which preview layer mounts, and that its crossover matches `@4xl/builder`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `InviteBuilder.dom.test.tsx` — a stub `ResizeObserver` reporting a fixed content-box width; a reasonable cheap choice in the unit tier, since happy-dom runs no layout, not a workaround for a missing harness                                                                                                                                                                                                                                         |
| The RSVP view's event tabs (in the view bar beside the shell's sub-tabs, ids apart, keys, a strip of twelve), sort heads, the head row stuck under the bar, and the stacked rows on a phone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `RsvpView.events.browser.test.tsx`, real Chromium, with the real `ModuleShell` around it; screenshots in light and dark land in its gitignored `__screenshots__/`                                                                                                                                                                                                                                                                                      |
| The collapsed rail: icons and toggle that do not move, collapsed icons at 3:1 and the tooltip's text at 4.5:1 in both themes, the tooltip's place and stacking, a label closed with a transition running inside it gone in one frame, labels only on the collapsed rail, Chrome's names and descriptions, labels kept off a locked row's card and no dwell, a locked row's label back on Escape and gone once the focus leaves the row, the label fade only after a press, the slide only on a press, reduced motion, and the phone's menu ignoring the choice at 390; the phone's bottom bar absent at 1280 with `--foot-h` at 0px, at 390 a fixed box at `bottom: var(--foot-h)` and a toast region standing on its top, and an open menu closed by widening past the rail breakpoint                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `ModuleSidebar.collapse.browser.test.tsx`, real Chromium, real `ModuleShell`; clears `cire.host.rail` before and after each test, since the browser context is shared across files. Its frame-time measurement runs only with `VITE_RAIL_SLIDE_BENCH=1`. The toggle, the stored choice across a reload, a locked card opened and closed from the narrow rail and the rail sticking below the real top bar are in the `cire-checklist-starter` E2E flow |
| The stuck stack on Households, Edit and RSVPs under Guests at 1280 and 390, under the real `TopBar`: layers meeting to the pixel inside the height limits, the household bar on screen, the household list drawn near the screen (at most 30 of 300 drawn, the last reachable, focus and an open menu's household kept, Tab and Shift+Tab past the drawn edge, a search drawing matches edge to edge, the households drawn meeting edge to edge halfway down, across 47rem and after a print, nothing jumping as the page scrolls up or the panel narrows, every household in print, the hidden range line), the editor's cards drawn near the screen (at most 30 drawn and under 4,000 elements before and after the first key, Tab and Shift+Tab past the drawn edge, Add household and "Fix 1 error" landing focus on screen, an open popover's card kept, a card's sideways scroll kept, the cut-short heads read from a card still drawn, the page still as a card gains and loses a guest, the card at the stack's foot held through Undo, Discard and Reload and keep my edits far above, a deleted card closed over, nothing jumping as the page scrolls up three windows, every card in print, the hidden range line), searches, reply filters, sorts, event and sub-tab changes landing at the stack's foot, a first reply recorded deep under every reply order leaving the page where it was, the panel's hold letting go, `--bar-h` ahead of the bar's slide and gone with the bar, focus kept clear, an invite-message link's view on screen, no sideways scroll on a phone, each view's narrow line, the invite builder's two tiers in the bar (one row at 1280, two at 1024, the phone's pill and menu at 390), one tooltip and no per-household popup | `GuestsStack.browser.test.tsx` and its six `GuestsStack.*.browser.test.tsx` siblings (the household list, the editor's cards and the replies, split so Vitest runs them side by side), 300 households in the real `ModuleShell`; a pass or fail per check in `cire/host/.vitest/guests-stack/results-<part>.json`, one per file                                                                                                                        |
| The arriving view's fade in the module panel: the first view not fading, a sub-tab press under the stuck bar, a module change to a view with no `Suspense`, the `Suspense` hand-off, the run sheet's day replacing its own loading row at once, reduced motion, the invite builder not re-faded, and the Guests and Events editors' save bars outside the fade                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `ModuleShell.view-arrive.browser.test.tsx`, real Chromium, real `ModuleShell` under the real `TopBar`; a pass or fail per check in `cire/host/.vitest/view-arrive/results.json`, and pictures of a sub-tab press at 390 and 1280 in light and dark in `e2e-artifacts/cire-host/view-arrive/`                                                                                                                                                           |
| The page's one tooltip: hover after its delay (none if the pointer leaves first, kept while it moves within the control), the skip window, never for a touch or a tap, keyboard focus at once, closed by Escape, activation, a press, leaving or blur, gone with its control, in `<body>` over a sticky bar, `TipNote` a tab stop described once by its text, ringed inside its edge, its keyboard tip or one in a modal keeping Escape, the scale-in on a delayed open only and from the near edge when flipped below, open while the pointer crosses to the panel and rests there, a closing panel gone in one frame, the next tip on a scripted focus move, and one Escape closing both the tip and an earlier popover                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `ActionTip.browser.test.tsx`, real Chromium                                                                                                                                                                                                                                                                                                                                                                                                            |
| The editors' unsaved-changes bar rising from the window's foot, gone at once on Discard, still under reduced motion, and a control Tab reaches behind it scrolling clear                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `unsaved-bar.browser.test.tsx`, real Chromium, both editors                                                                                                                                                                                                                                                                                                                                                                                            |
| The run sheet's thread, and its `run-sheet` switch from two grid tracks to three                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `RunSheetView.browser.test.tsx`, at 390 and 1280px                                                                                                                                                                                                                                                                                                                                                                                                     |
| The container queries themselves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `bun run --cwd cire/host test:browser` — a real-Chromium tier documented in `wiki/conventions/browser-tests.md`. Worked example: `cire/host/tests/components/PreviewInviteButton.browser.test.tsx`, which asserts the "Preview invite" label is clipped to `sr-only` at phone width and swaps to the written label once the `frame` container passes 42rem.                                                                                            |
