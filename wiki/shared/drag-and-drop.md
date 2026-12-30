---
title: "Drag and drop — @shared/sortable, and the keyboard path it owns"
tags: [architecture, organiser, frontend, accessibility]
related:
  - "[[index]]"
  - "[[cire-guest-event-editor]]"
  - "[[cire-registry]]"
  - "[[cire-budget]]"
  - "[[cire-checklist-tasks]]"
  - "[[cire-invite-builder]]"
  - "[[monorepo-structure]]"
  - "[[toast]]"
  - "[[component-lab]]"
  - "[[cire-seating]]"
  - "[[cire-rsvp-questions]]"
last-reviewed: 2026-12-30
---

# Drag and drop — `@shared/sortable`, and the keyboard path it owns

Drag-to-reorder, and dragging an item into one of several containers, use
**`@shared/sortable`**, an internal package. It replaced
[solid-dnd](https://github.com/thisbeyond/solid-dnd) (`@thisbeyond/solid-dnd`)
on 2026-08-21.

## Why we own it now

This page used to say the opposite — that solid-dnd was used directly, with no
adapter layer, and that the blast radius was one component. That was a
defensible call, and the reasoning is kept below because it is still the reason
the swap was cheap. Two things changed it.

**The library was three years unmaintained.** Its last release was 0.7.5 in
November 2023. It was adopted anyway because it is small, has zero runtime
dependencies, and is pure DOM plus geometry — but that argument only ever
deferred the question.

**The accessibility cost was blocking adoption.** solid-dnd ships a pointer
sensor and nothing else: no keyboard sensor, no announcements. Grepping its
bundle for `keydown`/`keyboard`/`ArrowUp` returns zero hits. So every list that
wanted dragging had to hand-write the whole keyboard and screen-reader story —
about 120 lines of subtle, silent-when-wrong logic. One list did. Three
others did not, and said so in code: `RegistryView.tsx` carried the comment
_"solid-dnd ships no keyboard sensor and no announcements, so adopting it here
would mean re-supplying the whole keyboard path by hand."_

That is the real argument for owning it. A package can carry those obligations
once, with tests; a convention cannot.

### What was weighed originally (2026-07-30)

| Library                                         | Verdict                                                                                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **solid-dnd**                                   | Chosen at the time. Native Solid, sortable-list primitives + collision detection. Measured main-chunk cost **+13.1 KiB raw / +4.3 KiB gzip**.                             |
| [neodrag](https://github.com/PuruVJ/neodrag)    | Can't do the job. A free-positioning _draggable_ — no droppables, no collision detection, no reorder logic.                                                               |
| [dnd-kit](https://github.com/clauderic/dnd-kit) | Works (shipped briefly), but React-only adapters meant maintaining our own Solid adapter, and at ~105 kB it pushed the organiser's main chunk past Vite's 500 kB warning. |

`@shared/sortable` is smaller than all three: it implements exactly the surface
this monorepo uses and nothing else. Measured at the swap (2026-08-21), the
organiser's main chunk went **234,520 → 228,119 B raw** (−6,401; −2,164 gzip)
and `cire/invites` total JS **243,303 → 229,580 B** (−13,723), so the change
roughly recovers what solid-dnd cost. Note the older figures this page used to
quote (474,925 → 488,348 B) described a chunk layout that no longer exists.

## The primitives

The API deliberately mirrors what it replaced, so the migration was an import
swap and the existing 18 reorder tests stayed a true regression net.

```tsx
<DragDropProvider {...list.dragHandlers} collisionDetector={closestCenter}>
  <DragDropSensors />
  <ul>
    <SortableProvider ids={keys()}>
      <For each={rows}>{(row, i) => <Row … />}</For>
    </SortableProvider>
  </ul>
</DragDropProvider>
```

The detector says which place a dragged row is over. `closestSlot` takes the one
nearest the middle of the dragged row, its own place among them, so a row dragged
and put back stays where it was. It is the one for a list that can stand more
than one across ([[#A list more than one across]]), and works as well for a
single column: the vendor portal's photos and packages use it. `closestCenter`
is for a single column alone and never answers with the row's own place: the
nearest neighbour gives way as soon as the drag begins, and letting go there
moves the row. Inside a row:

```tsx
const sortable = createSortable(props.row.key);
<li ref={sortable.ref} style={maybeTransformStyle(sortable.transform())}>
  <button {...sortable.dragActivators} {...item.gripProps()}>
    ⠿
  </button>
</li>;
```

### One difference from solid-dnd: accessors, not store properties

`transform`, `isActiveDraggable` and the provider's `active` and `dragging` are
**accessors** — call them. solid-dnd exposed store properties, so code carried over from it needs
the call added. Getting this wrong is silent: passing
`sortable.transform` uncalled hands `maybeTransformStyle` a truthy function and
paints `translate3d(undefinedpx, undefinedpx, 0)`, so the row simply never moves
under the pointer while every drop-semantics test stays green. `tsc` catches it;
a package test pins the painted offset as well.

A row that styles itself by whether a drag is live reads `dragging()`, not
`!!active().draggable`. `active` changes on pick-up, on every slot the pointer
crosses and on drop; `dragging` only on the first and last, so a long list runs
each row's effect twice per gesture rather than once per slot. For the same
reason `isActiveDraggable` is a memo over two selectors, the dragged id and the
settling one, which wakes only the row whose answer flips; the provider keeps each row's shift per key in a
store, so a slot change re-runs only the rows whose shift changed; and
`transform` compares by value, so a row that stays put does not repaint. A package test counts those runs.

### `ref` + `dragActivators`, not a whole-row directive

Registering the node **and** attaching the activators **and** applying the
transform to the same element makes the whole row the drag affordance, which
swallows text selection and the row's own buttons.

For a **handle**, put `sortable.ref` on the row and spread
`sortable.dragActivators` onto the handle. The catch: `ref` registers the node
_without_ applying the transform, so the row must apply
`maybeTransformStyle(sortable.transform())` itself. `maybeTransformStyle` returns
`{}` when there is no transform rather than an identity one — writing
`translate(0,0)` anyway would make every row a containing block and a stacking
context for its own descendants, permanently, for a no-op.

Spread `dragActivators` **before** `gripProps()` — later props win in Solid's
spread, and `gripProps` is what carries the keyboard handler, the label and the
ref.

### A list more than one across

A list laid out as a grid needs two things, and one still works when it falls
back to one column:

- **`closestSlot` as the detector.** It takes the slot nearest the middle of the
  dragged card, where `closestCenter` measures from the pointer: a wide card held
  by one end has its pointer over a neighbour before it has moved. A detector's
  fourth argument, `origin`, is where the pointer would stand with the card in
  its place.
- **`createSortableList({ across: true })`.** Left and Right move a card as Up and
  Down do, one place in reading order, and the instructions say "the arrow keys".

The gap needs nothing. Where the rows' left edges differ by more than a pixel at
the start of the drag, each card between the two places moves to its neighbour's
slot, across the end of a line included; otherwise each moves by one stride, down
or up. The gift list is the one adopter.

### Multi-container

Every item registers with the `SortableProvider` it sits under, identified by a
`symbol`. Collision detection only ever considers items sharing the dragged
item's group, so N lists on a page are N independent sortables and one
`DragDropProvider` can wrap them all.

A **list** is deliberately not cross-container: `QuestionsView` reorders _within_ an
event and sends that event's ids. Dragging a question from the ceremony to the dinner
would ask other guests — a semantic change — not a re-order. A package test
pins that an item can never land in a sibling list. Moving an item between
containers on purpose is the other primitive, below.

## Drop zones

Dropping an item **into** one of several containers — a guest onto a table —
is a different gesture from re-ordering, and has its own two primitives:

```tsx
const zone = createDroppable(table.id); // on the container
<section ref={zone.ref} data-over={zone.isOver()}>
  …
</section>;

const item = createDraggable(guest.id); // on the thing dragged
<li ref={item.ref} style={maybeTransformStyle(item.transform())}>
  <button {...item.dragActivators}>⠿</button>
</li>;
```

A free item (`createDraggable`) needs no `SortableProvider`. When one is picked
up, the provider measures the **zones** instead of a list and reports the zone
whose rectangle holds the pointer (`pointerWithin`), or `null` between zones,
so a release over a gap drops nowhere. Nothing is pushed aside. A zone's
`isOver()` is true only for the zone under the pointer while a free item is
dragged, and false again on drop or cancel.

- **Lists and zones ignore each other.** A sortable row's drag never reports a
  zone, a free item's never reports a row, and zones live in a map of their own,
  so a zone may share its id with a row.
- **A window scroll mid-drag is followed.** Zones are spread over a page, so
  reaching one can take a wheel scroll: the pointer is carried back into the
  start-of-drag geometry and the item's offset carries the scroll, so it stays
  under the pointer. A scroller other than the window is not followed — keep
  zones and the items dragged into them out of their own scroll containers.
- **The item paints above what it crosses** only if the consumer lifts it while
  dragged (`relative z-30` on `isActiveDraggable()`) and no ancestor clips its
  overflow.
- **The keyboard path is the consumer's.** Choosing a container is a choice
  from a list, which a menu or a native `<select>` already does completely; the
  seating chart uses a house `DropdownMenu` per guest. A touch drag cannot scroll the
  page mid-gesture either, so that menu is also the phone path.

`shared/sortable/tests/droppable.dom.test.tsx` holds one test per way the zone path
can fail; the lab's **DropZones** story is where the feel is checked.

## Accessibility — this is the part to not break

`createSortableList` (`@shared/sortable/list`) owns the whole keyboard and
screen-reader path. Five obligations, none
optional, each with a failure mode that is silent rather than obvious — which is
exactly why they belong in a package:

1. **The grip is a real `<button>`** — tabbable, owning an `onKeyDown` that moves
   the row on **Arrow Up / Arrow Down** (Left and Right too in a list `across`), with `preventDefault()` _before_ the
   bounds check, so a focused grip owns the arrows unconditionally rather than
   sometimes moving the row and sometimes scrolling the page out from under it.
2. **Arrow keys alone are NOT enough, and this is the subtle one.** NVDA and JAWS
   run in browse mode by default and consume unmodified arrow keys for their own
   virtual cursor, forwarding them to a plain `<button>` only in focus mode,
   which buttons don't trigger. A screen-reader user would read the hint, press
   the arrows, and get nothing. So each row also renders **`sr-only` "Move X up"
   / "Move X down" buttons**, activated by Enter/Space — the one keystroke class
   browse mode reliably forwards, and precisely what the removed ▲/▼ pair used.
   They are `focus:not-sr-only` so a sighted keyboard user never lands on an
   invisible control (WCAG 2.4.7), and `disabled` at the list ends so AT reports
   the boundary instead of the user pressing into nothing.
3. **Focus is restored explicitly** after a keyboard move. `<For>` is keyed, so
   the row's node is _moved_ rather than re-created — but a DOM move is a
   remove-then-insert and focus does not reliably survive it. Without the
   explicit `.focus()`, one keypress moves the row and then focus is on `<body>`,
   so the row can't be walked further.
4. **Every move is announced** through a polite `role="status"` live region
   ("Ceremony moved to position 2 of 3"), and each grip's `aria-label` carries its
   current position with an `aria-describedby` hint pointing at the shared
   instructions. An item is announced by its label, read in its new place; a list
   whose labels are places gives `movedName`, which also gets the index the item
   left. The announcement **clears before it sets** — a live region only
   speaks when its text changes, and walking one row down the list repeatedly
   produces the same sentence every time, so setting it straight would make the
   second press silent. `clearAnnouncement()` is for undo/discard, which rewind
   the order without going through a move: cleared rather than re-announced,
   since an undo may have reverted a field edit instead.
5. **Auto-repeat is ignored** (`if (event.repeat) return`). One press, one move.
   Repeat fires ~30×/s and a consumer's `onMove` is typically a draft checkpoint
   plus a full revalidation, so a held key would both stall the list and burn an
   undo stack in seconds.

**The hint id is generated** with `createUniqueId()`, not hardcoded. It used to
be `id="reorder-hint"`, which was fine while exactly one list had dragging and
collides the moment a second one appears.

Also required, and the consumer's job because they are styling: `touch-none`
(CSS `touch-action: none`) on the handle, or the browser scrolls instead of
handing the gesture over.

**The 24 px minimum target is not automatic and is not the consumer's padding.**
WCAG 2.2 SC 2.5.8 puts a 24×24 CSS-pixel floor under the grip, and a glyph in a
borderless button does not reach it on its own: with `leading-none` the box is
the glyph's line box and nothing more, measured at **22.3 × 18.8 px** on a grip
in cire's portal. `@cire/ui`'s `size="icon"` carries the floor for its own borderless
variants (`min-h-6 min-w-6`), and `cire/host/tests/components/RunOfShowField.grip.browser.test.tsx`
holds it — a floor rather than a fixed size, so a call site that wants a larger
target still wins. A consumer on a different button layer owes the same floor,
and owes a measurement of it: the number comes from font metrics and the border,
which no jsdom-tier assertion can see.

### What stays with the consumer

Haptics. The package reports drag **phases** (`pickup`, `step`, `commit`) through
`onPhase`; what they feel like is each portal's vocabulary
(`src/lib/touch-feedback.ts` in `cire/host` and `cire/vendor`, over
`@cire/ui/lib/haptics`), not the package's. `onDragOver` reports only a
_change_ of slot, and the place a row starts in is not one, so a consumer
ticking per phase buzzes once per row crossed rather than continuously, and
nothing cuts the pick-up short: a phone drops a buzz that is still playing when
the next begins.

### Geometry is measured once, at drag start

`startDrag` snapshots every row's rect and the stride, and the whole gesture
runs against that snapshot. Layout cannot change during a drag except for the
transforms this package writes — and those are exactly what must be excluded.

Measuring live got it wrong twice over, and both were found by review rather
than by any test:

- **The stride was polluted.** It is read from the first adjacent pair, and a
  live `getBoundingClientRect()` includes the dragged row's own transform. Drag
  row 0 down by exactly one row height in one motion and the stride computes to
  **zero** — at which point `computeDisplacement` bails and shift-aside silently
  stops. Dragging gradually was merely wrong rather than dead: a 68 px stride
  measured as 62 px.
- **The detector chased its own output**, seeing displaced rows in the slots
  they were moving _to_ rather than the ones they belonged to.

It is also what keeps the cost flat. `RegistryView` is a documented adopter at
up to 500 rows; measuring per pointer event there is ~30–60k
`getBoundingClientRect()` per second, each behind a forced style flush because
the package writes a transform immediately before reading. The snapshot makes
that O(1) arithmetic. dnd-kit and solid-dnd both measure at drag start too.

### The gesture owns its listeners

`startDrag` attaches `pointermove`/`pointerup`/`pointercancel` to `document`,
and three things make sure they come off again:

- **Pointer capture.** Without it a drag released outside the window never gets
  its `pointerup`: the row stays stuck to a button-up pointer, and the user's
  next click anywhere commits a reorder they never made.
- **A `pointerId` guard**, so a second touch cannot drive or end the first
  finger's gesture.
- **`onCleanup` in `DragDropProvider`**, so an unmount mid-drag tears the
  listeners down rather than leaving them firing into a disposed scope.

A cancelled gesture (`pointercancel`: the OS taking over, a context menu) is not a drop, so it never calls `onDragEnd`; the row eases back to its slot.

Two registrations depend on the node, not only the item:

- **Unregistering checks the node as well as the id** ([context.tsx](../../shared/sortable/src/context.tsx)). An item moving between containers can mount its new node before the old one cleans up; unregistering by id alone would drop the live node, and the item would stop dragging.
- **Grip nodes are pruned on each move, not through an `onCleanup` in `item()`** ([list.tsx](../../shared/sortable/src/list.tsx)). `item()` runs from a prop getter, so an `onCleanup` there would dispose with whichever scope read the prop and delete grips still in use.

### A dropped row settles into its slot

A list row let go by a pointer eases from where it was released into the slot
the drop gave it, instead of jumping there. It covers the distance between the
two boxes, on both axes: usually under a row, and more when the pointer went
past the end of the list. The owner chose this on 2026-11-10
(englishstreetventures/osn#2164). The rows that shifted aside need nothing: at
the drop they lose their offset, and the reorder puts them where they were
already shown.

`startDrag`'s `onUp` and `onCancel` do it in one task, through three functions
in `shared/sortable/src/context.tsx`:

1. `released` reads the row's box and marks the row settling, before `reset()`
   clears the drag. `onUp` then calls `onDragEnd`, and `land` finds the node
   registered for the id now.
2. `settle` reads that node's slot, writes the difference inline as a
   `translate3d` with `transition: none`, reads the computed style so that
   offset is the starting point, then clears the transform on
   `transform var(--dur-base, var(--ui-dur-base)) var(--ease-out, var(--ui-ease-out))`:
   the app's `--dur-base` and `--ease-out` where it defines them (cire, so the
   desk ladder applies, [[frontend-patterns#Motion follows the input]]), the
   shared contract's otherwise ([[design-tokens#Motion]]).
3. When that transition ends or is cancelled, or at once when none started (a
   page with neither token), `settle` takes the inline transition off and the
   row stops settling.

**The row keeps its lifted look until it lands.** `isActiveDraggable()` stays
true from pick-up until the settle ends, so a row that draws its lift from it
crosses its neighbour as the card it was dragged as, not in its see-through
resting fill. Every portal list draws its lift from it; the budget's is
`border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)` over a `bg-surface/10`
row. The lift's `z-index` is also what keeps the row above a later neighbour
that is positioned (a budget row is `relative`). The package writes no
stacking of its own, so a consumer whose lift sets no `z-index` sees its
settling row pass under such a neighbour. A `z-index` needs a flex or grid item
or a positioned row; every portal list is a flex column.

The rest of the contract:

- **`onDragEnd` puts the row in its new slot before it returns.** Every
  portal list patches its store before any request, so the second box is the
  new slot. A consumer that moved the row later would see it settle into its
  old slot and then jump.
- **A cancelled drag eases back** to the slot it left, the same way.
- **Reduced motion lands at once.** The package checks
  `matchMedia("(prefers-reduced-motion: reduce)")` itself rather than rely on
  an app's global clamp, which the lab, for one, does not carry.
- **A keyboard move writes no transform.** It goes through
  `createSortableList`'s `move`, which never reaches the provider.
- **A free item (`createDraggable`) does not settle.** It leaves for another
  container, where its node may be a new one.
- **A new drag ends any settle first**, before it measures the list, so the
  snapshot sees every row in its slot ([[#Geometry is measured once, at drag start]]).
  A drag that catches the settling row itself picks it up where it is: the
  row's offset from its slot is held inline until the pointer moves, then
  carried in the drag's transform, so it jumps neither to its slot nor away
  from the finger. A press on it that ends without a move eases it back to
  its slot from where it was caught.

`cire/host/tests/components/ReorderControls.settle.browser.test.tsx` holds, in
Chromium with a real pointer: the first frame at the release offset with
sideways drift; the app's timing tokens, the shared tokens' fallback and a page
with neither; the lift and its stacking until the row lands; the clean-up;
reduced motion; a cancel; a drag that catches the settling row and a press on
it that ends unmoved; a drag of another row while one settles; and the
keyboard path. Its last case drags the real budget list, which holds
`onDragEnd`'s contract for that list. No test holds it for the other portal
lists; each was checked by reading. `SeatingView.browser.test.tsx` holds that a
dropped guest, a free item, does not settle.

## Testing drag in happy-dom

happy-dom does no layout — every `getBoundingClientRect()` is zeroes, so
`closestCenter` sees every row's centre at (0,0) and picks a collision
arbitrarily. **The stub must also add each row's own `translate3d` offset**, the
way a real browser's rect does: the first cut ignored transforms, which made the
whole stride-pollution class above structurally invisible to the fast tier. The package's own tests work
around this by stubbing `Element.prototype.getBoundingClientRect` to return
stacked rects derived from each row's _current_ DOM position (so they stay
correct after a reorder), then dispatching `pointerdown` → `pointermove` × 2 →
`pointerup`. The first move gets past the sensor's activation threshold.

Two behaviours that threshold pins, and that the package tests directly: a press
with no movement leaves the order untouched (a handle is usually also a button —
without a threshold every click on it would start and end a drag), and a movement
below `ACTIVATION_DISTANCE` does not activate.

Keyboard tests need none of that and are fully deterministic — the cheaper
regression net of the two. One trap: Solid delegates `onKeyDown` to the document
root, so a hand-constructed `KeyboardEvent` needs `bubbles: true` or it never
reaches the handler.

happy-dom cannot see the settle at all: it runs no transition and lays out
nothing. The settle's offsets, timing, look and clean-up are held in
`@cire/host`'s browser tier ([[#A dropped row settles into its slot]]). What no
test covers is
drag _feel_, the shift and settle as motion, and the grip's hover/focus
styling. Those need a pair of eyes — `bun run dev:lab` → **shared/sortable**,
which benches exactly those three plus the multi-container isolation. See
[[component-lab]].

The shift-aside is why that bench exists. It shipped broken: `transform` returned
`null` for every non-dragged row, so the rows between the dragged one and its
target never opened a gap and a list's "animate the OTHER rows shifting
aside" styling animated nothing — with every drop-semantics test green. The
displacement is now computed from the `SortableProvider`'s `ids` and a stride
**measured** from the first adjacent pair of rows (the gap lives in the
consumer's CSS, so a package that assumed it would open a hole of the wrong
size), and three tests pin it. A bench would have caught it in a second.

## Scope + open follow-ups

Current adopters, in `@cire/host` but for the last two, which are in `@cire/vendor`:

- **Seating** (`SeatingView`) — guests dragged onto tables (drop zones), and the
  plan's tables re-ordered in a uniform "Arrange tables" list, via
  `seating/plans/:planId/tables/reorder` (the event's own
  `seating/events/:eventId/tables/reorder` for a chart that names no plan).
  See [[cire-seating]].
- **An event's run of show** (`RunOfShowField`) — the items of one event, in its
  form on the Events page. The events themselves are not sorted by hand
  ([[cire-guest-event-editor#8.1 One order everywhere]]).
- **Gift list** (`RegistryView`) — one list of up to 500 gifts, as many across as fit, via `registry/items/reorder`.
- **Invite FAQ** (`invite/FaqEditor`) — one list of up to 30 questions, via
  `PUT invite/faqs/order`. It saves moves together: a move shows at once, and one
  request with the whole order follows a short pause after the last move, since
  a keyboard walk would otherwise send one write per key press into the invite
  builder's per-IP rate limit. See [[cire-invite-builder]].
- **Guests → Questions** (`QuestionsView`) — one list per event of the couple's
  questions, at most six, via `PUT rsvp-questions/order`. Moves made while one
  is being saved go out together in the next request. See [[cire-rsvp-questions]].
- **A listing's packages** (`ListingPackages`) — one list of up to six, in the
  listing's form. A move changes the form alone, and Save listing sends it.
- **A listing's photos** (`ListingPhotos`) — one list of up to 12, via `PUT listing/photos`.
  The first is the cover. See [[cire-vendors#Photos and packages]].

Seating's "Arrange tables", the gift list, the invite FAQ, the Questions tab of
Guests, and the vendor portal's packages and photos draw their grip and
screen-reader move buttons through `@cire/ui/reorder-controls`, and all but Seating their
rows' look with its `reorderRowClass`: at rest, lifted while dragged, and gliding
aside while another row is
([[component-library#cire's `ReorderControls` — the start of a row that can be moved]]).
`cire/ui/tests/reorder-controls.browser.test.tsx` mounts the controls in a narrow
flex row beside a greedy sibling and measures the 24 px floor.

Two rules every consumer follows, both found converting those three:

- **The `createSortableList` must outlive its rows.** It holds the grips focus
  returns to and the announcement signal the live region reads. Create it once per
  list — per bucket inside a `<For>` over the fixed bucket array, never inside a
  `<For>` over a memo that rebuilds its group objects on every write, which
  re-creates the section, the list and the live region on every move.
- **Rows are keyed by id, and an order-only change does not rebuild one.** A
  move rewrites the stored `sortOrder` of every row whose position changed —
  after a gap in the stored order (a delete, or a task moved to another bucket;
  nothing renumbers the rest) that is every row past the gap, until the reorder
  stores a dense order again. `<For>` keys by object identity, so iterating the
  row objects would rebuild all of them and lose whatever is open in them — an
  inline editor's caret, a half-typed payment. The gift list, budget
  and the seating chart's tables therefore iterate ids and look each row up through a memo whose
  `equals` is `sameButOrder` (`cire/host/src/lib/sortable-rows.ts`), inside a
  `<Show keyed>`: an order-only change keeps the old object and `<For>` moves the
  node; any other change is a new object and rebuilds the row. The gift list's
  `<Show>` is not keyed, so its row stays through any change and reads the new
  words. The checklist's
  memo compares the id alone and its rows read the live task, so no change to a
  task rebuilds its row or closes a popover open on it. Focus survives a keyboard move because the moved row keeps its grip, and
  `move` writes the cache synchronously before the list focuses it.

A failed save calls `clearAnnouncement()` before reloading the old order, so the
live region does not go on asserting a move that was undone.
