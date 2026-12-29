---
title: Cire RSVP table — the host portal's replies page
tags: [systems, cire, rsvp, organiser, web]
related:
  - "[[cire]]"
  - "[[cire-host-portal-layout]]"
  - "[[cire-rsvp-changes]]"
  - "[[cire-plus-ones]]"
  - "[[component-library]]"
  - "[[cire-rsvp-questions]]"
last-reviewed: 2026-12-29
---
# The RSVP table

Guests → RSVPs in the host portal (`cire/host/src/components/RsvpView.tsx`)
shows who replied to each event and who still owes a reply. It reads
`GET /api/organiser/weddings/:weddingId/rsvps`, the same read the Overview card
uses, and an owner or editor records a phone or paper reply from a row. This
page covers what the host sees and what each control does; how the page sizes
and scrolls is in [[cire-host-portal-layout]], and the "New" badges and the
change log behind them in [[cire-rsvp-changes]].

The list shows no meal and no answer to the couple's own questions; the
API serves both. The form a reply opens in shows the one guest's, and records them
([[cire-rsvp-questions#The form a host records in]]).

An owner downloads the RSVP sheet here, and only here: the Households tab
offers the guest list alone. The button is the portal's download button
(`CsvExportButton`), the download icon and "Download RSVPs CSV", at the end
of the view bar's first row, after the event strip; on a phone it ends the
search row as a circle, its words hidden text and its tooltip. It fetches
`rsvps.csv` and covers every event, whichever one this page shows. Editors
and viewers get no button, since the API gates the file with `weddingOwner()`
([[cire-auth]]), and none shows while no event invites a guest. The page has
no intro text, so nothing points a viewer at a download they cannot use.

## One event at a time

A glass strip of events (`SegmentedTabs`) in the module's view bar, after a
divider beside the sub-tabs and outside the module's tab panel, picks the event
(`role="tablist"`, named "Events"). Each event's count sits muted after its
name; the chosen one wears the strip's glass, its word and count in the
readable gold at medium weight, and the divider sets the strip apart from the
sub-tabs'. The arrows, Home and End move focus and Enter or Space chooses, as
on the module sub-tabs: a 900-row event is not drawn in an instant, and every
choice writes the address. Each tab's
accessible name is an `aria-label` in sentence case — "Reception, 300
guests". Its ids carry a per-view prefix (`rsvp-<id>-tab-<n>`,
`rsvp-<id>-panel`) and never meet the module shell's `subtab-*` and
`subpanel-*`; each tab's `aria-controls` names the event's panel.

**The address names the event**: `#/w/<weddingId>/guests/rsvps/<eventId>`
(`cire/host/src/lib/dashboard-route.ts`), so a reload or a shared link opens
the same event. This page and the Questions and Answers tabs of Guests are the three whose address goes
past its sub (`isEventPage`); any other page ignores a fifth segment, and
`parseRoute` drops a dot segment as it does for a wedding id. A tab click writes the address with `replaceState`, as a
sub-tab switch does. With no event named, or one the API no longer returns, the
page opens on the first event and leaves the address alone until the host picks
a tab. The event id only ever picks among the events the API returned; a save
goes to the shown event's own id. Moving between RSVPs, Questions and Answers keeps the event. Leaving them through the
rail or the sub-tabs and coming back opens the first event; Back returns to the one that
was open, because the switch replaced the history entry rather than adding one.

## The event's controls and panel

The search box and the reply filter sit in the view bar's second row, under the
event strip, so they stay to hand however far down the list the host is. They
filter every event; the table shows the event on screen, and each tab counts
what they leave in its own event, so a search run on one event still says
where else it finds guests. The search's name ("Search Reception guests") and
placeholder, the filter's name ("Filter Reception by reply") and the status
line name the event the table shows, and the search names the event's panel
through `aria-controls`. The filter counts that event's rows whatever the
search. The search, the filter and the sort stay when the event changes. The
filter is one more glass strip, of radios (the owner's choice, 2026-11-04):
All, then each reply with its mark before its word and its count after it, so
the strip is filter, legend and counter at once; each choice's name says its
count ("No reply, 4 guests"). The chosen one wears the glass; a reply stays
chosen until All or another reply is, so a second press changes nothing. One
tab stop, the arrows moving and choosing. The strip never wraps; it scrolls
sideways. Where the guests are stacked rows the sort is a select beside the
search, since there is no column head to press. Below a 45rem panel (37rem for a
viewer) the filter takes a row of its own, each reply shown as its mark
and count, its word its name and tip, and All keeping its word.

A search, a reply, a sort or another event made deep in the list brings the
list's first row back to the foot of the stuck chrome (in the table, the foot
of its head row), and leaves focus where it was; made with the list in view, it
moves nothing (`scrollDelta` in `cire/host/src/lib/scroll-to-results.ts`, the
move made through the list's `reveal`).

**Only the replies near the screen are drawn** (`WindowedReplies` in
`RsvpView.tsx`, on `lib/window-list.ts`; `cire/host/DESIGN.md` §Long lists draw
near the screen), in the table and in the stacked replies alike: the rows sit in
flow between a spacer as tall as the rows above not drawn and one as tall as
those below, since a table row cannot be placed out of its columns. Rows are
keyed by event and guest, so one event's sizes are never another's. The guest
whose reply is open stays drawn wherever the page goes, with what was typed; the
guest holding focus and one either side stay drawn too.
A hidden line before the list names the guests drawn and the total
("Showing guests 31–55 of 600; scroll or Tab for more"); the table
carries `aria-rowcount` and each row `aria-rowindex` (the head row counted), and
each stacked reply `aria-posinset` and
`aria-setsize`. Print draws every reply. The browser's find in page finds only
the replies drawn; the search finds the rest (the owner's choice on
englishstreetventures/osn#2602).

Opening, moving or closing an editor, a save, and a read of the replies that
adds or drops a guest each leave the guest at the stack's foot where it was. A save
can change the height of a row above the reader; the list measures its rows again
(`remeasure`) before the page is held, so the two never correct for the same
change. Only the
search, the filter, the sort and the event strip move the page. A read that
hands back the same reply keeps its row, the same element: the view draws its
own copy of each row, and redraws only those whose fields changed. Cancel and
Save give focus back to the guest's reply button, at once when the guest is on
screen and otherwise after one move that puts the guest at the stack's foot; a
guest the reply filter hides once saved hands it to the guest now in its place,
or to the search box when none is left. Scrolling, touching or typing before
then cancels it.

The panel is the list with a column beside it from 48rem of panel, and the list
alone below that ([[cire-host-portal-layout#A list with a side column]]). The
column holds, while no reply is open (`RsvpGlance.tsx`):

- **Replies**: Attending, Declined, Maybe, No reply and how many are invited, the
  API's own numbers for the event. They are not the filter's counts: `invited`
  comes from the event's guest list, and a guest taken off the event after
  replying keeps a reply row.
- **For the caterer**: how many of those attending have each dietary need, most
  first, and every note in the guest's own words under their name. A need this
  build has no name for is counted too, in the words of its key. It holds the
  needs `catering.csv` prints and no others: each reply carries `toldToCaterer`,
  which the API reads with the same SQL (`meal-choices.ts`), true for a guest who
  is attending, still on the event, with a consent record, in a household whose
  invitation stands. Where a guest who is coming has a need the caterer may not be
  told, a line says how many are left out and to ask them first. A save returns
  the flag too, so the list is right before the next read.

With no column the numbers are one line above the list, left out on a phone held
sideways, and the caterer's part is folded to its name under them. Printed, the
column stands over the list; the caterer's part is left off the paper while a
search or a reply filter is on.

**A reply opens in the column**, headed by the guest's name and the event, and
the list does not move. With no column it opens inside its guest's block. The form
is drawn once and moves between the two, so a phone unfolded or a window resized
half way through a reply keeps what is typed, the cursor and the focus, and the
page comes to rest on the same guest with the field on screen.

The list, top to bottom:

1. **The status line** ("Showing 3 of 120 guests for Reception.") while a
   search or chip is on; kept out of the stuck bar so the bar is one height
   whatever is typed.
2. **The guests**, one row each. In the table the page scrolls, and the head
   row is stuck under the view bar. A guest's name holds one line and ends in
   an ellipsis; a muted meta line under it says whose plus-one they are ("+1 ·
   Kai"), what changed ("New"), who answered, and how the reply was given,
   each provenance an icon with its name and explanation in a tooltip, and
   each a tab stop that shows its tooltip on keyboard focus
   ([[component-library]] §`Tooltip`). One button at the end of the view bar's
   controls, "What the reply icons mean", opens a key naming every mark with
   what it says — the path a host on a phone has to the same words, and a
   keyboard user's one stop for all of them. The Status column is a status
   mark: a filled circle with a glyph and the reply in tiny caps
   (`cire/host/DESIGN.md` §Status marks). Where the table does not fit, each
   guest is a row of three instead: the mark over its word in a fixed column,
   the name, household, meta line and dietary answer, the button. An open form
   stays with its own event across a switch, typed text and all, and shows
   again on return; a filter that hides its row still closes it.

A declined guest's Dietary cell is empty, and the search does not match their
dietary needs (`rsvp-filter.ts`). The API sends none for a no, whatever is
stored ([[cire-rsvp-questions#A no removes the answers]]).

The list is not grouped under status headings: the host sorts it by guest or
household, a heading per reply would split a household and fight the sort, and
the reply filter already shows who still owes a reply in one tap.

**A tab says "New"** while its event holds a reply changed since the host last
looked, whatever the search, and its accessible name adds "changed since you
last looked". Opening the page marks every event's changes seen
([[cire-rsvp-changes#The portal]]), so the tab is how a change on an event not
on screen gets shown.

## Sorting

The Guest, Household and Status heads each hold a button; a click on a head
not sorted sorts ascending, a click on the sorted head reverses it, and the
`th` carries `aria-sort` while its column is the one sorted (`sortRows` and
`nextSort` in `cire/host/src/lib/rsvp-filter.ts`). The list opens sorted by
Status, replies first (`DEFAULT_RSVP_SORT`), so the Status head shows its
arrow from the start and its first click puts the guests still to answer
first.
Where the guests are stacked rows the sort select offers the same six orders: Replied first, Not
replied first, Guest A–Z and Z–A, Household A–Z and Z–A. The sort is the
view's, not the address's.

| Head | Order | Ties and blanks |
|---|---|---|
| Status | Ascending: the replies, then the guests still to answer. Descending: the guests still to answer first | Each group keeps the API's order (household code, then the household's own order) in both directions: descending swaps the groups, it does not reverse them |
| Guest | Surname, then first name, in the host's locale with case and accents ignored ("de Vries" beside "De Vries", "Ó Súilleabháin" among the Os) | A blank surname (`guests.last_name` defaults to `''`) comes after every surname, in both directions; ties keep their order |
| Household | Household name, then household code, so two households with one name never interleave | Inside a household the rows keep the order they came in: replies, then the guests still to answer, each in the API's order. A blank household name comes last |

Sorted by Guest, a plus-one files under their own surname, and the line under
their name still says who brought them ([[cire-plus-ones#The RSVP table]]).
Rows are sorted when the rows or the sort change and filtered on each
keystroke, so typing never sorts.

**A saved reply keeps its row.** A first reply files a guest with the replies,
which under Replied first or Not replied first can be thousands of pixels from
where the host was, and a step up their household under Household. So a save
leaves every guest where the host saw them (`holdPlaces`): the page holds, and
focus goes back to the guest's reply button. The order is drawn afresh when the
sort changes, when a read of the replies lands that is not a save's own (the
reads made as the view opens: the first one, or the one a change a guest made
since the host last looked sends), and when the host leaves the view. A save whose answer the view cannot fold in reads the replies
again, and that read keeps the rows where they were too.

## Tests

`cire/host/tests/lib/rsvp-filter.test.ts` and
`cire/host/tests/lib/dashboard-route.test.ts` hold the sort and the address
rules; `RsvpView.dom.test.tsx` and `RsvpView.changes.dom.test.tsx` the panel, the
counts and the New marks in happy-dom; `RsvpView.events.browser.test.tsx` the
tab list, keys, sorting and stuck head row in real Chromium inside the real
`ModuleShell` ([[browser-tests]]); `RsvpView.bench.browser.test.tsx` the column
beside the guests at each width and what crosses with a resize, and
`RsvpGlance.dom.test.tsx` what the caterer is told; `GuestsStack.browser.test.tsx` the stuck
stack, the search moves and the narrow line, and
`GuestsStack.replies-order.browser.test.tsx` a first reply recorded deep in
the list under each reply order and Household, at 1280 and 390, with the page
held on every frame and the guest filed by their reply once the sort changes.
