# @cire/host

## 0.106.31

### Patch Changes

- 54917ce: Tests: the popover curve test no longer fails on a slow frame, new cases hold that an overlay plays its exit when its start time reads slightly late, and the checklist popover test no longer retries its close.
- Updated dependencies [54917ce]
  - @shared/ui@0.31.11
  - @cire/ui@0.21.11

## 0.106.30

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @cire/ui@0.21.10
  - @cire/waves@0.3.2
  - @shared/db-utils@0.16.6
  - @shared/realtime@0.4.1
  - @shared/rp-auth@0.3.9
  - @shared/sortable@0.5.1
  - @shared/toast@0.4.5
  - @shared/ui@0.31.10

## 0.106.29

### Patch Changes

- a181b16: The portal reads the wedding list when a wedding's live connection first opens, each time it reopens, and when it gives up. A helper's run sheet is read again on a first open and a give-up too. A return to the tab with a wedding open waits up to a second for the connection, whose read is then the only one, and reads the list itself if none has opened. A connection that cannot open costs at most one read a minute, however many weddings are opened. A list read that fails or is never answered goes again a minute later, whether the connection, a signal, a return or a move sent it. An owed read waits while the tab is hidden.
- a181b16: When a role moves to or from helper with the wedding open, the new screen loads its own rows. The portal counts the open screens of a wedding, empties its stores as the new one opens, and closes them when the last one goes.
- Updated dependencies [a181b16]
  - @shared/realtime@0.4.0

## 0.106.28

### Patch Changes

- ad0ec80: Steady three tests of the replies' order: two jump to a guest instead of paging down 600 rows, and one that opened five editors in a row is now a test for each guest.

## 0.106.27

### Patch Changes

- a1a93f8: Three browser tests no longer fail when the machine is busy. The realtime test ends by waiting until its page's socket has gone, and the crop dialog's and household menu's tests read the closing panel inside the page.
- Updated dependencies [a1a93f8]
  - @cire/ui@0.21.9

## 0.106.26

### Patch Changes

- ebf7bb2: Under a contrast theme the portal draws an edge, an underline or a solid dot for what is open or current: the open enquiry and gift, today in the date picker, the page in the rail and in the phone's bar and menu, and the folded rail's counts. Module icons and the date field's calendar take the colour of the text around them there.
- Updated dependencies [ebf7bb2]
  - @cire/ui@0.21.8

## 0.106.25

### Patch Changes

- 56928dd: Seven more browser tests of moving panels, rows, bars and fades read each movement at set points of its own length, not by counting the frames drawn.

  Where the checklist has one column, Later now moves down smoothly as the first task due soon is added above it, where it first jumped by the space between the two. When the last of those tasks goes, that space closes smoothly too.

  On a slow device, a row added to the budget or the checklist no longer shows at its full height for one frame before it opens.

## 0.106.24

### Patch Changes

- 0938a9b: Two browser tests of growing panels read each panel's height at set points of its animation, not by counting the frames drawn.

## 0.106.23

### Patch Changes

- 9bd8652: The date picker, colour picker and locked-module panels use the shared panel's focus look. The command palette draws the focus ring on the command Enter runs, unless the pointer picked it, and its search row takes an outline under a contrast theme.

## 0.106.22

### Patch Changes

- a473580: A page, part or menu of the host portal whose code did not load says so and offers another try, then a reload, instead of staying blank.

## 0.106.21

### Patch Changes

- 1862878: A migration deletes the entitlement rows the plan tiers replaced (`vendors`, `registry`, `capacity_500`, `capacity_1000`, `ai`). The wedding list's `entitlements` names `premium_templates` alone, the guest limit's 402 drops its `entitlement` field, and the portal reads a wedding listed with no tier as Ivory.

## 0.106.20

### Patch Changes

- @shared/realtime@0.3.16

## 0.106.19

### Patch Changes

- 193fce2: Codes counts and lists the households from one read, counts every household a re-mint gives a new code, and reads them again as the confirmation opens and after a re-mint that may have changed some. While a re-mint nobody answered may still be running, the message offers no code. The confirmation takes the keyboard's focus and gives it back. A redeemed code sets the wedding's plan with no further request. The text boxes in the gift list, a recorded reply and a vendor's notes have no resize grip, and an event card asks the browser to decode its picture asynchronously.

## 0.106.18

### Patch Changes

- 588f6fe: Nothing changes on screen. Cire now sends and reads only your wedding's month,
  and no longer passes an exact date beside it.

  For developers: `@cire/db` stops declaring `weddings.wedding_date`; the column
  and its triggers stay in the database.

## 0.106.17

### Patch Changes

- Updated dependencies [e4a2fc0]
  - @cire/dietary@0.3.2
  - @cire/places@0.3.0
  - @cire/ui@0.21.7

## 0.106.16

### Patch Changes

- 4790f2a: Drop `tasks.assigned_host_id` and its index, which nothing has used since a task could have several holders. The organiser portal no longer reads the old one-assignee task shape.

## 0.106.15

### Patch Changes

- ea2e5d3: Cire spells the sign-in account "Musubi" throughout. The organiser and vendor portals, the invitation, the hosts' privacy notice, the email stop pages and cire-api's error messages no longer say "OSN" or "musubi". The account-email notice on the invitation keeps its words.
- Updated dependencies [ea2e5d3]
  - @cire/ui@0.21.6
  - @cire/guest-email@0.1.3

## 0.106.14

### Patch Changes

- Updated dependencies [0a38e98]
  - @shared/rp-auth@0.3.8
  - @cire/ui@0.21.5

## 0.106.13

### Patch Changes

- e4550bc: An organiser can preview ten changes a minute to a wedding's guest list or schedule, apply ten and revert ten, each counted apart. Past that the route answers 429 with `Retry-After: 60` and stores nothing. The host portal keeps the edits or the chosen sheet and says to wait a minute and try again. A preview's body is at most 1 MB, an apply's 64 KB and a revert's 1 KB.

## 0.106.12

### Patch Changes

- 1c4bf32: A household that comes back when a change is reverted keeps its invite code where one is kept, and stays deactivated if it was; otherwise it gets a new code. A change of every invite's code style is refused while another change to the wedding is being saved. The preview of an upload says how many households will use the invite codes in the file.

## 0.106.11

### Patch Changes

- 352fc4f: The change history's date test passes in an `en_AU` locale, and the money tests drop the formatters they build with a swapped `Intl`, so the tests after them read their own.

## 0.106.10

### Patch Changes

- a43afbb: A household's code follows the word "Code" on its Edit card, and the preview before a guest list is saved says what deleting a household takes with it. A co-host with no handle shows as "Musubi profile id" and the id. A guest's email line wraps, so the whole of it shows. A module's hint shows on hover and on keyboard focus on the open rail as on the collapsed one, and a link pill drawn as its mark alone shows its word the same way. The face of someone who holds a task shows their name on hover, on a helper's run sheet as in the rest of the portal.

## 0.106.9

### Patch Changes

- Updated dependencies [803c518]
  - @shared/ui@0.31.9
  - @cire/ui@0.21.4

## 0.106.8

### Patch Changes

- 70d420e: Mutation runs can mutate a component's markup: Stryker's switches no longer make Solid create a memo where a part reads the prop.

## 0.106.7

### Patch Changes

- Updated dependencies [29f3a9b]
- Updated dependencies [29f3a9b]
  - @cire/guest-email@0.1.2
  - @cire/ui@0.21.3

## 0.106.6

### Patch Changes

- 278fa4e: The empty ring on the vendor portal's Clear pick is drawn in the colour of the host portal's ring for a guest with no reply.
- Updated dependencies [278fa4e]
  - @cire/ui@0.21.2

## 0.106.5

### Patch Changes

- b27eb5c: A checklist row shows a task's new time as soon as it changes, and a household's open menu follows a change to who may bring a plus-one. Both kept the first value they drew. The printed run sheet's end day is now read the same way; its rows are drawn again on every change, so it never showed an old day. Solid's dev build also reports far fewer untracked reads.
- Updated dependencies [b27eb5c]
- Updated dependencies [b27eb5c]
  - @cire/ui@0.21.1
  - @shared/ui@0.31.8

## 0.106.4

### Patch Changes

- f5a355c: Listing a vendor and sending its invite again share four limits per UTC day, counted in the database: 3 invites to one mailbox, 2 from one organiser to one mailbox, 20 from one organiser and 20 for one wedding. Past any of them, both routes answer 429 `invite_day_limit`, and My vendors says to try again tomorrow. Both routes take only a valid email address and store it trimmed and in lower case. The claim email opens "Hi," and shows nothing an organiser typed. Both routes need `CIRE_OWNER_NOTICE_MARK_SECRET`, which every deployed tier holds.

## 0.106.3

### Patch Changes

- Updated dependencies [b996d41]
  - @cire/ui@0.21.0

## 0.106.2

### Patch Changes

- e052d25: A budget total is saved only in the currency it was typed in. `PUT …/budget/total` requires the `currency` beside the number, and answers 409 `budget_currency_changed`, saving nothing, when the wedding is in another. The Budget page then shows the new currency, keeps the last total typed and says why it was not saved.

## 0.106.1

### Patch Changes

- 58eaa21: A CSV download refused by the rate limit now says to wait a minute, instead of saying it failed and to try again. The seating chart's download now sends a lapsed session to sign-in.

## 0.106.0

### Minor Changes

- 433e5a6: Settings shows a wedding's plan with how many guests and people it uses of its limits, to owners and co-hosts alike. An owner sees each higher plan there, what it adds and its limits, and can upgrade to it or use a code. A wedding over a limit is told that everyone keeps their place. Settings also says which style new household codes are made in, and links an owner to the page that changes it.

  The upgrade dialog says a price is "paid once", as setup does. When a price does not load it says so in an alert with "Try again", which reads it again in place; opened again, it shows no failure from the last time. A code that takes a wedding to Crimson from Settings puts the focus on the plan's heading.

  The warning before every code is re-minted is a `Notice`, under the heading "Change the codes' style".

  For API callers: `GET …/settings` answers `codeStyle`, and with `?include=plan` a `plan` with the tier, the counts of guests and people, and every tier's limits.

## 0.105.4

### Patch Changes

- c46adc2: The enquiry composer says that enquiries are not end-to-end encrypted and Cire can read them, that everyone at the vendor can read your message, and that we may email them a copy.
- c46adc2: An enquiry or a reply sent after your session has expired takes you to sign in.

## 0.105.3

### Patch Changes

- 4491b84: In the preview of a WithJoy guest file, the bar that counts your open questions and holds "Update preview" now slides up from the foot of the window. The counts, "Apply import" and the rest of the page stay where they are when it comes and goes. On a computer, that bar and the guests editor's "Unsaved changes" bar start at the edge of the sidebar, so every row of the sidebar stays in view.

## 0.105.2

### Patch Changes

- cc8c5d7: The couple's enquiry inbox shows a vendor's reply or quote when they come back to the tab, with the pages they loaded, the open conversation, their draft and the focus kept, and a screen reader says that the message has arrived. An enquiry open at the time stays open while the wedding has it. After a reply the enquiry takes its date and place from the server: the answer to a couple's reply carries the enquiry beside the message, and a later quote already in the inbox stays. A reply to an enquiry deleted while it was on its way answers 404 `enquiry_not_found`. Load more reads the inbox again first when its rows are out of date, and a server error on it keeps the inbox, the open conversation and the draft. Opening an enquiry redraws only the rows that change.

## 0.105.1

### Patch Changes

- 9badc4c: A money gift charges the amount the guest typed, in every currency. A currency's decimals come from one table in `@cire/places/amount`, not from the browser, which gave the forint, the rupiah and others none in some versions and charged a hundredth of the gift. The guest site sends the text as typed and the API reads it with the same function, sends Stripe the figure Stripe expects for the króna, the Ugandan shilling and the ariary, and records a refund in the gift's own units, never as more than the gift. The amounts on offer, the least and the most suit the size of the currency. Budgets and quotes read the same table, and a budget total goes up to 9,000,000,000,000 minor units.
- Updated dependencies [9badc4c]
  - @cire/places@0.3.0

## 0.105.0

### Minor Changes

- cbeec11: Every Cire site draws the designer's final monogram and lettering in place of the ones traced from the brand sheet: the host and vendor top bars, the landing nav, every browser tab icon and the invite site's touch icons.

  The component lab has a `cire/Brand` page with the marks, the tab icon and each site's colours.

### Patch Changes

- Updated dependencies [cbeec11]
  - @cire/ui@0.20.0

## 0.104.3

### Patch Changes

- 3a9d4f1: Old `#/weddings/<id>` and `#/weddings/<id>/<tab>` dashboard links now open the wedding list.

## 0.104.2

### Patch Changes

- 3f3e3eb: Steady two browser tests: the household list's helper jumps to a household instead of paging to it, and the notes field's test waits for a frame before it reads where the list of people stands.

## 0.104.1

### Patch Changes

- 278f799: The host portal reads time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, counts calendar days in one place (`src/lib/days.ts`), and ships no Temporal polyfill. An enquiry whose last message has no time and a past change with no upload time show no date, and an invite whose opened time is missing is not called opened. `@shared/temporal/iso` gains `epochMillisecondsToLocalIso`, the reader's own clock as ISO text with no offset. In the date picker, the days of the months beside the one shown and the prompt of an empty field are drawn in the full muted ink, which reads at 4.5:1 or more.
- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @cire/ui@0.19.1
  - @shared/db-utils@0.16.5
  - @shared/realtime@0.3.15
  - @shared/rp-auth@0.3.7
  - @shared/ui@0.31.7

## 0.104.0

### Minor Changes

- b6a81a3: The Checklist and the Budget are easier to read and to work in. The months beside the list are headed "Tasks by month": a press opens a month, a second closes it, and a finished month opens its done tasks. One people picker filters the list and says who has a task, with a search field from eight people up. Every date in the Checklist, the Budget and the registry is chosen in the portal's own calendar. "Start from a list" is in the Add task form, and its dialog keeps one size. Later takes the full width while nothing is due sooner. The Budget's bar is three solid parts with no notes under its amounts, and a line just added opens a gap in its list and is uncovered there.

## 0.103.0

### Minor Changes

- 3be4a10: Settings, Co-hosts, Export and the gift list use the width of the window. Settings shows what guests see, the wedding's people and the plan beside the form; Co-hosts shows what each role can do; Export shows what is in the download. The gift list runs two across on a wide window, and a gift is added and edited in a column beside it. The invite's preview shows the desktop and the phone side by side where there is room. On a phone, "Add a gift" opens the form, and folding or unfolding keeps what is half typed, on screen. When someone else removes a gift you are editing, a message says your changes to it were not saved.

  A shared card takes a `snug` step, which closes up in a small panel. A sortable list can stand more than one across: `closestSlot` finds the place, and `across` adds the Left and Right keys.

### Patch Changes

- Updated dependencies [3be4a10]
  - @cire/ui@0.19.0
  - @shared/sortable@0.5.0

## 0.102.0

### Minor Changes

- 5d77b91: RSVPs has a side column where there is room for one: the replies in figures, the dietary needs and notes the caterer may be told, with a count of any left out, and the reply you open, beside a list that stays still. On a phone the caterer's part is one folded line above the guests, and a page printed while the guests are filtered leaves it off. Households stands two across on a wide window. The replies hold still when a save changes a row above the one you are reading, and an open reply closes, and says so, when you lose the right to edit it.

### Patch Changes

- Updated dependencies [5d77b91]
  - @cire/ui@0.18.3

## 0.101.4

### Patch Changes

- c209887: A window resized as a view switches no longer leaves the page still for four seconds. Chromium can stop a view transition before its first frame when the window's size changes beside it. The seating views, the portals' theme fade and the invite builder's wave now skip a transition that shows no frame half a second after its change. Back, Forward and a changed address now move between Seating's List and Floor with the same motion as a press on the tab.
- Updated dependencies [c209887]
  - @cire/ui@0.18.2
  - @cire/waves@0.3.1

## 0.101.3

### Patch Changes

- Updated dependencies [0742c8e]
  - @cire/ui@0.18.1

## 0.101.2

### Patch Changes

- Updated dependencies [7ea04fa]
  - @shared/db-utils@0.16.4

## 0.101.1

### Patch Changes

- Updated dependencies [9e00f84]
  - @cire/envelope@0.2.0

## 0.101.0

### Minor Changes

- 03bae99: Reply circles: Maybe, Sent and Tentative are a bronze that reads at a glance, and every filled circle has the same thin edge. The tick and the question mark sit in the middle of their circles. Sent and Opened are a closed and an open envelope. On the seating chart the Maybe, Declined and withdrawn chairs have a ring that shows on both floors, and a Tentative day on a vendor's calendar has a bronze tint.

### Patch Changes

- Updated dependencies [03bae99]
  - @cire/ui@0.18.0

## 0.100.0

### Minor Changes

- 817674b: Events is one page. The events stand in date order, by day, and each opens in place, beside the list or under its card. Save stores an event at once and asks first only when something would be lost; Delete always asks and lists what goes. An event's city is chosen in the same form and shown on its card, after the address. The List and Edit tabs, the drawer and sorting events by hand are gone, and the spreadsheet import is behind a button on the page. The change history names the events a change touched, and a message stands above the unsaved-changes bar instead of over it. Leaving during a save still tells you how it ended: a refusal after that comes as a message on the page you are on. Reverting a change says how many later changes go with it and how many an earlier revert had undone come back. A change that a later revert undid says so, and the history counts households. Every delete says where the event can be brought back from. In a contrast theme the open row of the Budget, the Checklist, My vendors and Events has an edge. Leaving the guests editor with changes asks about the guest list.

## 0.99.3

### Patch Changes

- 4374bb1: The upgrade dialog says above its payment button that an upgrade is one payment and no subscription, and Gold's description names the run sheet.

## 0.99.2

### Patch Changes

- d2bee53: An enquiry's messages on their way are drawn as hollow message bubbles in both portals, unseen for the first 300ms, in place of the words "Loading messages…". A screen reader still finds the status. An empty thread read again keeps "No messages yet" on screen, and the vendor portal takes a failed read's alert down while it reads again. `@cire/ui` gains `LateIn`, `late-in.css` and `lib/one-wait`, which the host portal held.

  A vendor with no conversation to reply in reads "No messages yet" once, not twice. The quote note's guidance sits under its box, where a phone does not cut it. The host's "Pick an enquiry" panel is the shared `EmptyState`.

- Updated dependencies [d2bee53]
  - @cire/ui@0.17.3

## 0.99.1

### Patch Changes

- Updated dependencies [e6d806f]
  - @shared/ui@0.31.7
  - @cire/ui@0.17.2

## 0.99.0

### Minor Changes

- 56d021d: The guests import takes WithJoy's import template or its "Export All Guests" file as it is. The preview says what the file holds and which columns stay behind, asks which event everyone is invited to, and asks about each guest it cannot be sure of. A later export updates the same guests and undoes nothing set in Cire. Contact details, replies, tags and answers in the file are never stored.

  A guest can move to another household and keep their reply, answers, seat, address, plus-one and linked account, through such a file or a revert. A move, or a guest's removal, ends the invite sessions that chose them and those in the household they leave that chose nobody. A before-image holds each guest's ID in WithJoy. A revert finds a household by its id or invite code and a guest by their id, never by name, and a guest it brings back keeps that id.

  A Cire guests sheet with two households of one name keeps them apart. The change history counts guests who move.

## 0.98.1

### Patch Changes

- Updated dependencies [26a64c5]
  - @shared/ui@0.31.6
  - @cire/ui@0.17.1

## 0.98.0

### Minor Changes

- c0655ac: Every plan can browse the vendor directory and write to vendors. The couple's own vendor list, with its quotes and its links to the budget, stays part of Crimson.

  - **API**: the directory, a listing's calendar and the enquiry routes need no plan. `POST …/directory/:id/add`, the vendor list's own routes and `POST …/enquiries/:id/add-to-budget` still answer 402 below Crimson. A directory listing says whether the wedding has written to it (`enquired`). A directory page holds no email or phone: `GET …/directory/:id/contact` answers them for one listing. Its `total` is null after the first page.
  - **`DELETE …/enquiries/:id`** deletes an enquiry on every plan, for an owner or editor. The vendor, its budget lines and the record of the send stay. The daily run checks for a delete just before each email, chat and first message it sends.
  - **Limits**: a wedding opens at most 20 new enquiries in any 24 hours (429 `enquiry_limit`) and one to a listing in that time (409 `enquired_recently`), each with `nextAt`. A listing gets at most one email about a wedding in 24 hours, the daily run's included. What a person sends from a wedding they made and still have a seat on is also held to 40 new enquiries in 24 hours, and to one enquiry and one email to a listing in that time, across all such weddings. Each refusal says which it is in `scope`: `wedding` or `sender`. The new `vendor_enquiry_sends` table holds the times, and these limits never refuse an enquiry already stored. `POST …/directory/:id/reach` says in `mustWait` what a new enquiry would be refused with, and takes `{ "for": "thread" }` from a thread, which asks billing nothing when no answer could move its enquiry.
  - **An unclaimed listing gets one email** for an enquiry: at its address, or at its forwarding address when it has none. An enquiry's category must be one of the service categories.
  - **`POST …/enquiries/:id/move`** moves an enquiry that went by email to a conversation in Cire once its vendor takes them there. It answers `outcome`: `moved`, `by_email` or `sender_left`, or 503 `move_undecided` when nobody can say yet.
  - **A chat opens in the name of whoever sent the enquiry** only while they have a profile and a seat on the wedding that may read enquiries, so not a helper's. The vendor's `willEmail` says so too. For an enquiry whose sender has no such seat, `reach` answers `enquired: "sender_left"`, the couple's inbox carries `senderLeft`, and the thread says to delete it and send a new one.
  - **The daily run's caps** come from `ENQUIRY_HANDOFFS_PER_RUN` and `ENQUIRY_OWED_EMAILS_PER_RUN`: 20 and 10 on production, 10 and 5 where they are not set. A run that fills one logs what is left, takes up to five enquiries whose sender has no seat beside its cap, and starts at most five vendor emails a second.
  - **Host portal**: Vendors opens on every plan, on Browse below Crimson, where My vendors says what the plan adds. A listing says "Enquired" and links to the enquiry. A refused enquiry says whether the wedding's limit or the sender's holds it and when the next can go, and keeps the message. An email enquiry's thread offers the move to a conversation, and says why when nothing changed. An owner or editor deletes an enquiry from its thread, with Undo. An opened listing asks for its email and phone. The enquiry dialog says as it opens when a new enquiry must wait, announces each answer in a notice of its own, and at large text on a narrow screen an event's name wraps whole over its mark. While a delete of that vendor or its enquiry waits for Undo, Send first checks that the vendor can take a new enquiry and that the couple has read how it replies. The enquiries list and the page's panel show the focus ring.
  - **Marketing site**: the plans, the terms, the refund policy and the hosts' and vendors' notices say what each plan opens, the limits, and how long a couple's copy of a vendor's details stays.
  - **E2E**: `cire-vendor-every-plan` follows a couple on the free plan from the directory to a vendor's reply, a deleted enquiry and the day's limit, and `cire-registry-money` moves an emailed enquiry to a conversation.

### Patch Changes

- Updated dependencies [c0655ac]
- Updated dependencies [c0655ac]
  - @cire/ui@0.17.0
  - @shared/ui@0.31.5

## 0.97.1

### Patch Changes

- Updated dependencies [7de8190]
  - @shared/rp-auth@0.3.6
  - @cire/ui@0.16.1

## 0.97.0

### Minor Changes

- 951d5ec: A Cire event can hold the city it is in and that city's country (`place` on each event, `City` and `Country` in the events sheet and the event exports), both or neither. The host finds the city by typing in the event's form, from a list the portal serves itself; a new event takes the city's time zone, and a saved one keeps its own. Guests are not sent either.

  `@cire/places` gains the country names both the API and the portal read, and a list of towns with its search. `@cire/ui`'s `Combobox` gains `chosenOnly`, which takes only a value the caller's `meantBy` names. It also tells `onChange` how the value changed, and draws no panel when it has no row and `empty` is blank.

### Patch Changes

- Updated dependencies [951d5ec]
  - @cire/places@0.2.0
  - @cire/ui@0.16.0

## 0.96.0

### Minor Changes

- 30e5a16: My vendors lists the wedding's services, those still to book above the booked ones, with the vendors of each service side by side: quote, status, how far the quote is from the budget's estimate, and notes. A vendor's name opens their details, beside the lists on a wide screen and under them on a phone. Booking a vendor updates the budget, and a booked venue ticks its checklist task; one message names what changed, with one Undo for all of it. The menu counts services still to book. The other checklist tasks are the couple's to tick.

### Patch Changes

- 30e5a16: With enlarged text on a phone, a row on the Budget, the Checklist or My vendors drops its amount or button under the name, so the name is not broken into letters. A vendor's budget lines and an enquiry's quote show cents only where there are some, as the Budget does.

## 0.95.0

### Minor Changes

- 94067f2: The host portal uses the whole window. The sidebar stands on the window's edge and the page in its middle, up to 116rem wide, and Seating as wide as the window. The tab strips, the buttons beside them, the sidebar and the top bar grow a step at 90, 115 and 155rem. On windows under about 1208px the sidebar starts as icons, and the toggle still opens it. A phone held sideways gets the icon sidebar in place of the bar at the foot, and its top bar scrolls away. On a small screen the Overview opens with a one-line strip, so what is late shows before any scroll, and nothing crosses the fold of a phone unfolded like a book. The invite builder's cards, its picture field and its household picker fit a 320px window.

## 0.94.0

### Minor Changes

- c9d6fcc: In the Cire host portal, Settings, Profile shows the country the couple are based in and offers the currency from a list; a month that has passed is no longer on offer, and the co-hosts page speaks of Musubi handles and connections. Its handle search says how many people it found, and its rows are 44px tall on a phone.
- c9d6fcc: Planning a new Cire wedding now goes through setup, one question to a page, while its invitation is made on a desk beside the questions: the names, the partner, the country, the month, the size and budget, and the plan. Each page saves, "Finish later" keeps the place, a plan paid for comes back to setup, and a wave of gold ends it at the dashboard. When a wedding's plan changes while its Overview is open, the cards it opens read their data then, and no longer say that they couldn't load.

### Patch Changes

- c9d6fcc: The Cire host portal opens with two script files in place of 117, every way into setup starts reading its code early, and the dashboard is drawn beneath setup's last page only once that page has arrived.
- c9d6fcc: An owner who buys a Cire plan in setup comes back from Stripe to setup, whether they paid or cancelled: `POST …/upgrade/session` takes `"setup"` as `module`.
- c9d6fcc: Two owners can set up one Cire wedding at once: a budget is saved with the currency it was typed in, saves of the settings go one at a time, a late answer undoes nothing, and a couple whose first press got no answer goes on with the wedding only where they are its one host. Setup and Settings say what a change of country does to the currency, and a refused co-host is explained in plain words.
- Updated dependencies [c9d6fcc]
- Updated dependencies [c9d6fcc]
- Updated dependencies [c9d6fcc]
- Updated dependencies [c9d6fcc]
  - @cire/waves@0.3.0
  - @cire/ui@0.15.0
  - @cire/places@0.1.0

## 0.93.3

### Patch Changes

- 1387ec8: In the crop editor, the crop box takes the keyboard focus, by Tab or by a click on it: arrow keys move it, Shift with an arrow resizes it in the chosen shape, and plus and minus zoom the image under it. It stops on the image's edges and stays in sight over a zoomed image. Its focus ring shows over any photo, a line above the image names the keys, and a screen reader hears where the box stands after each move. In a contrast theme the photo around the box stays in sight.

## 0.93.2

### Patch Changes

- Updated dependencies [5adb35c]
  - @cire/ui@0.14.4

## 0.93.1

### Patch Changes

- Updated dependencies [17bd64c]
  - @cire/ui@0.14.3

## 0.93.0

### Minor Changes

- 5735858: Guests gets an Answers page: how many guests chose each dish, who must choose again and who has not chosen, then every other question's answers, one event at a time. An editor opens a waiting guest's reply in place, and an owner downloads the answers, the catering list and the meal totals from one menu.

### Patch Changes

- Updated dependencies [5735858]
  - @cire/ui@0.14.2

## 0.92.5

### Patch Changes

- 8809077: A starter task no longer gets a due date that has already passed when the couple choose their wedding month, add a first event or move the wedding. It is left with no date, and gets one if the wedding later moves far enough away. A task that was already overdue keeps its date until the wedding moves. Adding tasks from the starter checklist first checks that the wedding has not moved since the dialog opened, and shows the new dates to check when it has. A task somebody else removed in the meantime is not added back, and the keyboard stays on Add throughout.

## 0.92.4

### Patch Changes

- 8c0e817: An image upload in the invite builder updates the page from the upload's answer, and reloads the invite when that answer is not a customisation.

  While a picture uploads, its picker, crop and remove buttons wait, and a line says it is saving. When changes are saved at the same time, the builder reads the invite again after they have all answered, and the page can be edited and saved while it reads. If that read fails, the next change reads the invite again.

  The lines that say a picture is being saved or looked for, in the invite builder and on the gift list, are status regions that stay in place while they are silent.

## 0.92.3

### Patch Changes

- 326933b: The closing section's preview holds its box while the image loads. The crop editor's heading reads "Frame the image" and names the dialog. Its text says how to move, resize and zoom, and what the invite does with the frame: the hero keeps its middle in view, with more around it or its edges trimmed on other screens, and a shared link's preview can show the whole photo; the story and event images show the frame and may trim its top or bottom; the closing image shows all of it. It also says that anyone who opens the image itself still sees all of it. The editor shows the image whole and centred when it opens, in a short window too, and again when a phone turns or a window changes size, with the box over the same part of the image. Save stores only the part of the box that is on the image, and asks the host to move the box when none of it is.

## 0.92.2

### Patch Changes

- 9a59724: Every cire page takes its text size from the browser's own setting, and its layouts follow: at up to twice the default size, on a screen 320 px wide or more, buttons and fields stay on the screen and names stay readable. On a phone with enlarged text the host portal's top bar keeps the wedding's name, Preview and the account menu, and Search is in the More menu. The invite editor's save bar stands on the phone's tab bar, so its explanation is in view. The marketing page's journey tabs wrap onto a new row.
- Updated dependencies [9a59724]
  - @cire/theme@0.3.20
  - @cire/ui@0.14.1

## 0.92.1

### Patch Changes

- Updated dependencies [4e8dda3]
  - @shared/toast@0.4.4

## 0.92.0

### Minor Changes

- 5d624f4: Anyone in a vendor's organisation can read a couple's enquiry, answer it and send a quote under their own name; only its admins can claim a listing or change it. An enquiry to a listing an organisation owns opens a conversation as it is sent, unless the organisation's plan sends enquiries by email. One the messaging service does not take is kept for a daily run to deliver.

  While a couple's first message waits, a line stands in place of the reply box: it says that we have emailed the message and they can write again once the vendor joins, when an email to an unclaimed listing went, and otherwise that the message has not reached the vendor yet. A vendor reads when an enquiry is still opening or goes out by email. The couple see the name of whoever writes for the vendor, and colleagues see each other's names; someone on the reader's own side with no name shows as "Your co-host" or "A colleague".

  A message sent again after a failure is kept once, and a quote replaces only the price its sender had seen. A message holds up to 8,000 characters. When the person who started a conversation deletes their account before anyone else has written in it, both sides see that it has ended.

  The claim page says what failed when a claim does not go through or the invite cannot be opened, and keeps the invite so it can be tried again. The email about a new enquiry to a listing an organisation owns links to the vendor's Enquiries page. The hosts' and vendors' privacy notices say who at a vendor sees and answers an enquiry.

### Patch Changes

- Updated dependencies [5d624f4]
  - @cire/ui@0.14.0

## 0.91.2

### Patch Changes

- a8ad9e8: An app is on for one profile, not for a whole account. osn-api keeps one record for each profile and app, `profile_apps`, and a migration fills it from the consents and app enrolments people already have. `GET /authorize` signs a person in as the one profile that has the app on. It shows the profile picker when several have it on, and for one of our own apps when none does and the account has more than one profile; `prompt=none` then answers `account_selection_required`. `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, and the sign-in page says what the app will know for none, one, and two or more. Connected apps in Musubi lists each profile's apps, shows the profile's handle, whole and on a line of its own, on an app two profiles have on, names each Revoke by its app and profile, and revokes an app for that profile alone: `DELETE /oidc/connections/:clientId` now needs `profileId`. The data export gains `profile_apps`, and its `oidc_consents` keeps only the consents no profile has an app record for.

  A person signs in to Cire as their account's main profile, with no picker. Cire's co-host search suggests main profiles, and adding a co-host by the handle of another profile answers that no such handle exists. Where a page sent a person to another of their profiles for a seat, it now asks them to write to us, says what for, and that it comes before they remove their data. When the list of weddings a host can open fails to load, Remove my Cire data says so and offers it again. The vendor portal sends a person with no organisation to Musubi's Organisations page and says to create one as their main profile. When an operator's replay after a database restore deletes a profile again, Cire hears of that profile and no other.

- @shared/realtime@0.3.14

## 0.91.1

### Patch Changes

- Updated dependencies [8bdc74e]
- Updated dependencies [8bdc74e]
  - @cire/theme@0.3.19
  - @cire/waves@0.2.3
  - @shared/design-tokens@0.14.1
  - @cire/ui@0.13.4
  - @shared/ui@0.31.4

## 0.91.0

### Minor Changes

- 05708b2: The checklist sorts tasks by when they are due: overdue, the next 30 days, no date yet, then a closed line for each later month. A strip of names narrows it to one person's tasks, and two people of one name show their handles. On a wide screen the tasks per month up to the wedding stand beside the list, and a task's details open there. Ticking a task keeps the keyboard focus on it. The drag handles are gone, and so is `PATCH /tasks/reorder` in cire-api.

## 0.90.4

### Patch Changes

- 3a936ac: The spreadsheet import names the number of events and households a sheet deletes, announces it, and waits for a tick before it applies; a line beside "Apply import" says which tick it waits for. On a narrow screen the preview's counts are lines rather than a table, so every one is in view, and the invitations row counts those that go with what is deleted. Preview and "Apply import" keep the keyboard's focus while they work. A file with a header and no rows gets its own message.

## 0.90.3

### Patch Changes

- 15a6fb5: The type check reads jest-dom's matcher types before any test file, so a browser test may sort anywhere without a reference line of its own.

## 0.90.2

### Patch Changes

- eb8817e: An organiser can make 120 My vendors changes a minute, 10 of them listing a vendor or sending its invite again; past either, the answer is 429. A vendor is listed in the directory once: a second `list-in-directory` for it answers 409 `vendor_has_listing`, with nothing written or sent.

  An organiser can send a vendor's invite again from My vendors, to the same address or another, for as long as nobody has claimed the listing. The new link lasts 7 days and carries the vendor's current name. A link sent to a different address stops working. While a listing holds 5 links made in the last 24 hours, `POST …/vendors/:vendorId/invite` answers 429 `invite_limit`, and My vendors says so; a link whose email did not send counts. A different address is saved all the same and stops the links sent to the old one: the answer adds `addressChanged: true`, and My vendors says the old link has stopped working. `GET …/vendors` names the address an invite can go to again as `inviteEmail`. A vendor that is already listed does not offer "List in directory", and the form asks for an address before it lists one. When an invite fails after its form has closed, a toast names the vendor and says why. When no answer comes within 30 seconds, My vendors says the invite may have gone and reads the list again.

  The claim email links the vendors' privacy notice and gives the address for questions. The notice says that a claim link stops sooner when the couple changes the address the invite goes to, and that the couple see the address the invite goes to until the listing is claimed.

  An organisation keeps one directory listing when two people save its first one at the same moment, or when a save and a claim for it land together: the later save updates the listing, or answers 409 while a claim waits, and a claim for an organisation that has just gained a listing answers 409 `org_has_listing`. A listing's details and its categories are saved together or not at all, and a category named twice in one save is stored once.

## 0.90.1

### Patch Changes

- 75c5a55: Tests: the checks that a skeleton stays unseen for its first 300ms run on a stopped clock, so a slow machine cannot use up part of the hold.

## 0.90.0

### Minor Changes

- 0c47140: The Budget shows what is paid, agreed and estimated against your total, lists the payments due with a Mark paid button, and opens an item's details beside the list where there is room and under its row on a phone. A quote counts as estimated until its vendor is booked or a final price is set. Items keep the order they were added in, and the API's reorder route for them is gone.

## 0.89.1

### Patch Changes

- 9a5bfc0: Host portal: the sidebar's rows hold still when a host opens or leaves the Overview. The card above them stays on that page and greets the host by name over today's date.

## 0.89.0

### Minor Changes

- 3f0b660: A reply of not coming now holds no dietary requirement, whoever records it. The API names what a host's reply would delete and refuses it until the host has confirmed each kind over the reply they were shown, and refuses any reply saved over one that has changed since it was opened. Hosts' forms can read one reply at a time: the event's questions, the answers they may see and the kinds they may not. A migration clears the dietary requirements, and the consent record nothing else stands on, from replies already declined. The guest privacy notice says so, and says that answers behind a maybe show again once the reply is a yes.

  Hosts can write the couple's questions in the portal. Guests → Questions lists what each event asks, and an owner or editor of a Gold wedding adds, rewords, orders, retires and deletes the questions and their choices there. The form that records a reply asks them too: a host enters a guest's meal, answers and dietary requirements under one confirmation that the guest agreed, and is told what a no would delete before it is saved. The RSVPs table leaves out the dietary requirements of a guest who has declined, in its rows and its search.

  The warning on a guest list or schedule change now counts every household answer the change deletes, those left with nobody coming or no consent behind them included. The landing page's demo RSVP wraps its dietary pills on a phone, as the real form does, and `DietaryPresets` takes `wrap` as a yes or no.

  When a host adds dietary requirements, a meal or an answer to a reply that holds the guest's or household's own consent, both records are now kept: theirs stays as they made it, and the host's confirmation is stored beside it with its version, time and OSN profile id. The guest's or household's next tick covers everything and removes the host's. Until then their consent box opens unticked, and the couple sees the reply as entered by a host.

  A host's no, or a plus-one's maybe, is refused when something it would delete arrives while it is being saved, whether or not the save names the reply it was made over. The API sends no dietary requirement for a declined reply, and a daily run clears any still stored. The Questions page says that a choice is taken, and beside a choice it counts only the answers the couple may read.

  The buttons on Guests → Edit, and the count on Guests → Households, keep clear of the page's tabs at every window width.

### Patch Changes

- Updated dependencies [3f0b660]
  - @cire/ui@0.13.3
  - @cire/dietary@0.3.1

## 0.88.0

### Minor Changes

- e4114c0: An AI agent running in a host's own Chrome can ask the organiser portal for the open wedding's guest list, replies and tasks, through three read-only WebMCP tools. Each answer opens with the wedding's name, and each household in the guest list and the replies says whether the hosts turned its invitation off. The replies can be asked for by event, by reply or both. No tool gives a household code, an email address, a dietary answer or a task's notes, and none changes anything. A browser without WebMCP runs the portal as before.

### Patch Changes

- Updated dependencies [e4114c0]
  - @cire/ui@0.13.2

## 0.87.6

### Patch Changes

- 3bf3e53: The host portal shows a skeleton of what is coming in place of "Loading…" and lines like it. A quick load shows nothing in between; the skeleton comes when a load takes longer than a moment: a module as it opens, the Overview's cards, the change history, a vendor's calendar, a task's time, notes and people, a budget line's vendor, the upgrade price, the owners in a money gifts hand-over and the weddings in "Your Cire data".

## 0.87.5

### Patch Changes

- 185696b: The design page records that a helper's bottom bar on a phone, holding one tab, is the owner's choice.

## 0.87.4

### Patch Changes

- Updated dependencies [0b26b91]
  - @cire/ui@0.13.1

## 0.87.3

### Patch Changes

- @shared/realtime@0.3.13

## 0.87.2

### Patch Changes

- 6eb5f73: Refreshing the host portal while signed in no longer flashes "Checking session…" and "Loading weddings…". The portal asks for the session and the weddings at the same time, so it also opens sooner. A load that takes longer than a moment shows a skeleton of the page instead of words.

## 0.87.1

### Patch Changes

- aafa398: Every page of the host portal opens on its sub-tabs or its first card, about 56px higher, with no title or gold rule above it: the sidebar, and on a phone the bottom bar, show where you are. The name stays as a heading for screen readers. A helper now has the sidebar too, and the bottom bar on a phone, holding one tab: Run sheet.

## 0.87.0

### Minor Changes

- 59e9ab9: Every Cire site shows the whole monogram, crest and all, in the browser tab, and the host and vendor portals have a favicon for the first time. `bun run --cwd cire/invites favicon` writes all four `favicon.svg` files from `@cire/ui/brand/monogram.svg`, and each portal's is cached for a day. `@cire/ui/brand/monogram-small.svg` is gone.

### Patch Changes

- 04895de: Seating: a household or guest picked before the floor plan has finished loading stays picked when the plan appears. A change of plan or event still drops the pick.
- Updated dependencies [59e9ab9]
  - @cire/ui@0.13.0

## 0.86.0

### Minor Changes

- ddb81e3: The host and vendor portals' light mode takes a pale, soft gold, champagne, for filled buttons, reply marks and progress bars. Dark mode does not change.

  The token contract gains `--ui-accent-mark`: the accent drawn as an edge or a glyph that says something by itself. It owes 3:1 and falls back to `--ui-accent`. `@shared/ui`'s switch, radio, checkbox and focused field, and `@cire/ui`'s `choice` button and dietary pills, draw with it. The portals map it to a deeper gold, `--gold-mark`, which also draws the open module's icon and bar, chosen cards, today in the date picker and a drop target.

  `cssBlockBody` in `@cire/theme` reads the block a selector names when the selector carries its own brace, so both portals' dark contrast tests measure the dark palette.

### Patch Changes

- Updated dependencies [ddb81e3]
  - @shared/design-tokens@0.14.0
  - @cire/ui@0.12.1
  - @cire/theme@0.3.18
  - @shared/ui@0.31.4

## 0.85.1

### Patch Changes

- ea5c70c: An enquiry or an add from Browse to a vendor the couple has just deleted waits for the delete to finish, so the vendor and the enquiry both stay. Before, the delete could take the enquiry with it after the portal had said "Enquiry sent".

  After an enquiry, Browse shows its vendor as added, and the count of vendors to book in the side rail includes them at once. An enquiry sent while the Enquiries list is still loading is in it.

## 0.85.0

### Minor Changes

- cd7c0ab: A budget line can be linked to one of the wedding's vendors. My vendors shows each vendor's lines with the Budget's own quote, actual and payments, and the Budget names each line's vendor. A line can be linked or unlinked from either side, and My vendors or an enquiry can add one. Deleting the vendor leaves the line and its payments.

  Adding a vendor to the budget makes one line however often it is pressed, from an enquiry or from My vendors. A further line needs its own name and starts with no quote. When an unlinked line in the vendor's category is already there, the portal asks whether it is theirs before it makes another.

  When a vendor's quote and their line's differ, both are shown, and the line takes the vendor's only when the couple press the button that says so.

  Marking a vendor as Booked offers the starter checklist's booking tasks that are still open, none of them ticked.

  The owner's budget download has a Vendor column.

## 0.84.0

### Minor Changes

- c2b3ae5: A couple can send a vendor the facts they need with an enquiry: the dates of any of their events, the events' names, the area and a guest number. Nothing is chosen for them, and the composer shows exactly what the vendor will get before Send. The vendor reads it in the inbox row, on the enquiry and in the enquiry email, as it was when it was sent; a detail left out is not mentioned. The portal never adds an event's venue, address or map link, and stops one typed as the area. A send that finds a co-host has already written to that vendor now says so. The enquiry records which wording the couple saw when they chose to send an event's name. Both privacy notices say what an enquiry sends.

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @cire/dietary@0.3.0
  - @cire/ui@0.12.0
  - @shared/realtime@0.3.12

## 0.83.0

### Minor Changes

- 728fc47: Cire's starter checklist leads with the tasks a late couple may have missed.

  When a wedding is close enough that the usual date of some starter tasks has passed, the dialog lists those tasks first, under "Check these first". None is ticked. One the couple ticks is added with no due date, so it never shows as overdue, and moving the wedding later or earlier never gives it one.

  For API callers: `POST …/tasks/templates/:templateId` takes an optional `undated`, keys to add with no due date, beside `items`. A key in both is added once, with none. A body without it works as before.

## 0.82.3

### Patch Changes

- Updated dependencies [ac4c88f]
  - @cire/theme@0.3.17

## 0.82.2

### Patch Changes

- 60a6e09: The claim response's RSVP summary declares its dietary presets as the same closed list the RSVP schemas use.

  The three suites that drive the dietary picker share one viewport stub.

  The invite builder's first read and crop save send the organiser to sign in when the session has ended, as its other saves do.

- Updated dependencies [60a6e09]
  - @cire/ui@0.11.8

## 0.82.1

### Patch Changes

- 77595bc: "Email me a daily summary" on the Overview is a switch, not a checkbox: it saves as you press it, and it keeps keyboard focus while it saves. The pages behind the email's stop link say "turn on" and "turn off" to match.
- d5ea041: A household code an owner replaced stays replaced after a restore of the database. `families.code_changed_at` holds when a code was last replaced; a new code for one household, and a re-mint, each leave a record outside the database once written, or when the write failed. The replay after a restore gives a household whose restored code is older than its record a new code, shown as not yet sent, and moves the wedding to the re-mint's style. One profile can give households new codes 10 times a minute in each Worker instance. A sign-in, a "sent" mark, an "opened" mark and a new code each take effect only on the code they were made for, and the later of two re-mints decides every household's code and the wedding's style. Copying a household's message in the portal says so when that household has a new code, and shows the new one. Removes the unused script that re-minted legacy codes. The database refuses a code style or a household kind outside the values cire writes.
- Updated dependencies [d5ea041]
- Updated dependencies [53e845b]
- Updated dependencies [9e04756]
- Updated dependencies [9e04756]
- Updated dependencies [53e845b]
- Updated dependencies [d5ea041]
  - @cire/ui@0.11.7
  - @shared/db-utils@0.16.3

## 0.82.0

### Minor Changes

- 9acb191: An owner or editor can change a vendor's name, category, contact, email, phone, quote and notes from its row, and a checklist task's title and due date from the task's title. Only what changed is sent, so a new title leaves a starter task's date following the wedding's month and events. The form for adding a vendor takes a phone number and notes, and a vendor's notes show on its row.

  Deleting a vendor can be undone for five seconds. The toast says that any enquiry goes with the vendor, and Undo brings back both.

  Signing out sends any delete still waiting on its undo toast before the session ends, on every list that offers Undo. A page closed in the meantime signs out as it goes, and the sign-out request outlives the page. A delete the server refuses says so in a toast when the couple have moved to another screen, and a row someone else has already deleted counts as deleted. Changes to one vendor or one task reach the server one at a time, in the order they were made. The vendors' privacy notice lists the notes a couple write about a vendor.

### Patch Changes

- Updated dependencies [9acb191]
  - @shared/rp-auth@0.3.5
  - @cire/ui@0.11.6

## 0.81.5

### Patch Changes

- Updated dependencies [341325e]
  - @shared/db-utils@0.16.2
  - @shared/design-tokens@0.13.1
  - @cire/theme@0.3.16
  - @cire/waves@0.2.2
  - @cire/ui@0.11.5
  - @shared/ui@0.31.3
  - @shared/realtime@0.3.11

## 0.81.4

### Patch Changes

- f44f333: Cire: times on the nights the clocks change now follow one rule in every zone, in the spreadsheet import, the schedule editor and a task's clock time. An event typed at 2:30 in an hour that comes twice is the first 2:30; one typed in an hour that is skipped moves past the gap (in the Americas it was stored an hour early). An RSVP deadline in Santiago, Nuuk and Scoresbysund stays open for the whole of its last day on the night the clocks go back. Undoing a change leaves an event's stored time as it was.
- @shared/realtime@0.3.10

## 0.81.3

### Patch Changes

- 5c446be: The host portal's browser tests no longer freeze partway through a long list: their Chromium runs without low-priority background work, where a Chromium bug could stop a page for good.

## 0.81.2

### Patch Changes

- 9c163d5: Move to Bun 1.5.0 and bun-types 1.5.0. The shared tsconfig no longer asks for declaration output, which no package emits, and the guest site's test type check runs the Astro content mapper. The host portal writes event dates as "Sat, 14 Nov 2026" whatever locale data the browser has.
- @cire/dietary@0.2.1
  - @cire/envelope@0.1.10
  - @cire/guest-email@0.1.1
  - @cire/invite-frames@0.3.0
  - @cire/theme@0.3.15
  - @cire/ui@0.11.4
  - @cire/waves@0.2.1
  - @shared/db-utils@0.16.1
  - @shared/design-tokens@0.13.0
  - @shared/legal@0.2.3
  - @shared/realtime@0.3.9
  - @shared/rp-auth@0.3.4
  - @shared/sortable@0.4.2
  - @shared/toast@0.4.3
  - @shared/ui@0.31.3

## 0.81.1

### Patch Changes

- dbfbb2e: The browser test for a helper's run-sheet scope changes the dropdown by typing an option's first letter, which works on macOS as well as Linux.

## 0.81.0

### Minor Changes

- a60e4b0: The overview's What's next card groups its rows into Overdue, This week and Later. Each name has room to be read, with its date under it, and long names and amounts stay inside the card on a phone. Payments also reach the card when the budget is the last thing on the overview to load.

## 0.80.0

### Minor Changes

- 3c45f58: A wedding has a month in place of a date. In Settings the couple choose a month and a year, or leave it "Not decided".

  The starter checklist's due dates count from the first event in or after that month, or from the month's 1st until there is one. With no month they count from the first event of any kind. Saving the month, or adding, moving or removing an event, moves the open tasks whose dates the couple have not set. When this ships, the dates already on such tasks move once to match.

  The Overview and the rail's wedding card count down to the next event of any kind and name it. With no event ahead they show the month. A wedding with neither shows "No month yet", and an owner gets a way to set it. An event's name in Arabic or Hebrew reads from its own side in both places.

  For API callers: `GET` and `PUT …/settings` carry `weddingMonth` (`YYYY-MM`, or null for not decided), and the starter preview answers `countsFrom`, the day its dates count from. `weddingDate` is still answered and accepted for now: settings answer it as the month's 1st, a save that sends it alone sets the month it falls in, and the preview answers it with the value of `countsFrom`. The settings file in a wedding's download has the row "Wedding month" in place of "Wedding date".

  New for owners: `PUT /api/organiser/weddings/:weddingId/onboarding` saves how far a couple is through setup, and `GET /api/organiser/weddings` answers `setup` for a wedding in setup. No page uses either yet.

## 0.79.1

### Patch Changes

- Updated dependencies [6a0b785]
  - @shared/ui@0.31.3
  - @cire/ui@0.11.4

## 0.79.0

### Minor Changes

- 7722c87: Cire host and vendor portals: the new brand's colours. Dark mode takes the brand sheet's near-black green and its gold. Light mode takes its ivory, with near-black green ink, and gold replaces the greens that acted as accents: attending chairs, picked households, pressed buttons, holder ticks, the run sheet's own-row bar and the focus ring.

### Patch Changes

- Updated dependencies [7722c87]
  - @cire/ui@0.11.3
  - @shared/ui@0.31.2

## 0.78.0

### Minor Changes

- 5cffeed: When a gift on the list has a link and no name, the portal offers the linked page's title as a button under the name. Pressing it fills the name in, ready to edit; nothing is filled in without the press. The offer is in the add form and the edit form. A link used for both the name and the picture is read once.

## 0.77.1

### Patch Changes

- 3d7f92b: Vendor quotes are read and shown in the wedding currency's own minor unit in the organiser and vendor portals: a quote of 50,000 yen is stored as 50,000, not 5,000,000. A vendor's quote names its currency, and cire-api refuses one the couple has since changed. Neither portal takes or prints a quote until it knows the currency. The hosts' and vendors' privacy notices say the vendor sees the wedding's currency.

## 0.77.0

### Minor Changes

- c56c46c: The guest editor marks a guest who is invited to no event, in words, and counts them. Pressing the count goes to the next one, and so does a button in the row it went to. The preview of a save and of a spreadsheet import says how many guests are invited to nothing and names the first five. Nothing is ticked for the host, and saving works as before.

  A spreadsheet import that leaves a hand-added guest in place keeps their invitations, and their plus-one's.

  The guest editor's bar keeps Add household clear of the sub-tabs at every panel width.

## 0.76.0

### Minor Changes

- 4795c74: Rename Cire invitation designs to frames across the catalog, database, API, guest site, host portal, landing page and E2E flows, and add the free Atelier frame alongside Classic and Gala.

### Patch Changes

- Updated dependencies [4795c74]
  - @cire/invite-frames@0.3.0
  - @cire/theme@0.3.15

## 0.75.1

### Patch Changes

- @shared/db-utils@0.16.1
  - @shared/realtime@0.3.9
  - @shared/rp-auth@0.3.4
  - @shared/ui@0.31.1
  - @cire/ui@0.11.2

## 0.75.0

### Minor Changes

- b86b34c: Everyone who can read a run sheet can print it and download it as a CSV file. The page and the file hold only what that person sees on screen, say when they were made and that they are a snapshot, and give every time on its own clock. The wedding archive holds the run sheet as `run-sheet.csv` too. The hosts' privacy notice says that a teammate can keep a copy.
- 92ca632: Owners and editors can edit a checklist task's notes from its row, and type @ to mention someone on the wedding. The checklist and the run sheet show the mention as that person's name and mark the reader's own with "(you)". `tasks.csv` and the wedding archive print the name too. A helper who sees only their own tasks is given the names of people mentioned in those tasks' notes.

## 0.74.1

### Patch Changes

- Updated dependencies [a79ea92]
  - @cire/theme@0.3.14
  - @cire/ui@0.11.1

## 0.74.0

### Minor Changes

- d806f5a: Vendors mark the days they are available, tentative, booked or blocked on a calendar in the vendor portal, and couples see in the directory whether each vendor is free for each of their events. Opening a listing shows the vendor's calendar with the couple's event days marked. Booked and blocked days both reach a couple as Unavailable.

### Patch Changes

- Updated dependencies [d806f5a]
  - @cire/ui@0.11.0

## 0.73.0

### Minor Changes

- 4a6eccf: Cire's new brand replaces the star and the word "Cire". The host and vendor top bars draw the monogram with the "CIRE / WEDDINGS" lettering beside it, and the monogram alone on a phone. The landing nav draws both, and its link is named "Cire Weddings". The favicons on the landing and invite sites are the monogram's C and W. The artwork is three SVG files in `cire/ui/src/brand`, traced from the brand sheet until the vector files replace them. The host and landing pages preload only the font files their first screens draw. The upgrade dialog shows its price in the portal's working face with tabular numerals.

### Patch Changes

- Updated dependencies [4a6eccf]
  - @cire/ui@0.10.0

## 0.72.0

### Minor Changes

- 80a92ef: The host portal's module rail opens with a wedding card on every page but the Overview: the days to go, the wedding date, and how many invitations have a reply, as a bar and its count. A wedding with no date shows an owner "Set a date", which opens Settings, and anyone else "No date yet". Collapsed, the rail keeps the day count, with the rest in its tooltip. The phone's bar does not carry it. A host who opens the portal on a page other than the Overview now reads the wedding's settings once.

## 0.71.3

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.
- Updated dependencies [22219bb]
  - @cire/ui@0.9.2
  - @shared/rp-auth@0.3.3

## 0.71.2

### Patch Changes

- 1088c1e: The Seating view's test file loads the floor's module before its tests run, so the first test that draws the floor no longer spends its one-second wait on a cold import.

## 0.71.1

### Patch Changes

- f8568c2: Eliminate Solid strict-read untracked warnings in `StatusMark` and `RsvpView` that flooded browser test logs, relax the contended `seating-floor` timing threshold, and enforce `check-astro-fonts` on `@musubi/landing` and `@pulse/landing` builds.

## 0.71.0

### Minor Changes

- 2135816: The host portal's module rail names the plan on each locked row and counts what needs the host on the Guests, Checklist and Vendors rows. The replies, tasks and vendors each come from one shared read, and the replies stay live while the tab is in front. cire-api's `GET …/rsvps` now has its own per-user read limit of sixty a minute, apart from the export allowance. The other cire apps, and `@cire/ui`'s test stylesheet, gain the `--dur-count` motion token.

### Patch Changes

- Updated dependencies [2135816]
  - @cire/ui@0.9.1

## 0.70.0

### Minor Changes

- 9855965: Seating: arrange the room on the floor. Editors switch the floor to Arrange room to drag, nudge and turn tables and features, add tables (several round tables at once), a dance floor, stage, bar or doors, resize the room, and undo or redo each layout change. Arrange room is offered on any device with a fine pointer or a screen wider than a phone's, whatever the zoom. Several tables arrive in one request and leave in one on undo. Spacing problems show as outlines on the floor and in every status line, the daily arranging limit gets its own words without a reload, and deleting a table asks first in a dialog and keeps a table someone sat at meanwhile. The API gains an all-or-nothing layout batch, feature routes, shaped and placed table creation, bulk table create and empty-table delete routes, an `ifEmpty` table delete, a per-user layout limiter, and a per-wedding daily budget of 20,000 D1 rows for room arranging, refused 409 `layout_budget`. `@cire/db` adds the `seating_layout_budget` table (migration `20261220154621_seating_layout_budget.sql`). `@cire/vendor` takes the same `--lift-ink` and `--floor-flag` tokens, so its ramps stay identical to the host portal's.
- 03403db: Seating: seat guests on the floor. `PUT /seating/plans/:planId/seats` moves up to 100 guests of one plan in one all-or-nothing batch, each entry naming where the guest stood, and refuses a stale batch with 409 `seating_changed`. Seat, reorder and table edits now spend the wedding's daily layout budget and the per-user layout limiter. A deleted table can be put back with its guests (`POST /seating/plans/:planId/tables` with `seats`, answering the guests it could not seat again in `notReseated`), a table delete can name who sits there (`{expect}` body; `?expect=1` says one was sent, so a body that is lost or cannot be read is refused 400 rather than read as none), and the chart sends the wedding's households and each guest's `householdId`.

  The portal's seating libraries take the new API: the chart's households, a seat at a named chair, several seats at once, a table put back with its guests, and a delete that names who sits there. Seat, seats, table delete and put-back, list adds and table order join the one undo history with the floor's changes, each refused write put back on screen with its reason, and a table put back under a new id is followed by every step and every write still waiting, table moves and feature deletes included. A redo of a table delete is one delete naming the guests at their chairs (`?expect=1` beside the body), and a single seat's undo goes to where the guest was saved. New pure helpers find a household's party, the best run of neighbouring free chairs, the tables that fit it best, and the guests to offer beside one just seated; Seating opens on Floor on a device that can arrange in a window at least 720 px wide. The daily-limit message now says "seating changes".

  On the floor, an editor now seats guests in Seat guests: the selected table's chairs are buttons (arrow keys go round, Enter opens a chair's menu to move, replace or take off its guest, or to seat someone on an empty chair; a bottom sheet on a touch phone), guests drag onto a chair or a table, and Not seated groups guests by household, each headed by the household's name as typed, with "Seat N together", which picks the household, previews the chairs it would take, tags the tables that fit it and dims those that cannot, and suggests up to three tables in a banner that floats over the floor's card, so the floor never moves. After one guest of a household is seated, a quiet "Seat Di beside Cy" offer follows the status words. One Undo and Redo pair sits at the right of the status row for List, Seat guests and Arrange room, and Ctrl/Cmd+Z works across the page. The delete dialog now says Undo brings the table back.

  `@cire/ui`'s `Button` gains a `toggle` variant for a pill that is on or off by itself: `quiet`'s rest unpressed, and pressed (`aria-pressed="true"`) a `--brand-wash` ground, a `--brand-ink` edge and the body ink. The wash is an inset shadow, so it moves with the edge and the ink on `--dur-fast`; where an app sets neither brand token the edge falls back to the accent ink and no wash is drawn. The household toggle in Seat guests uses it.

  The seating flow now opens Seating from the sidebar on Floor, seats a household on Hall's floor (a drag onto a chosen chair, the offer beside a guest just seated, "Seat 2 together" previewed from a chosen chair, a keyboard swap, undo and redo of each, a table deleted and put back with its guests), reloads and reads the chairs back from the database, and saves `cire-seating--together-preview.png` and `cire-seating--seated.png`. List's seat, move and add steps read the status words those writes now give.

### Patch Changes

- Updated dependencies [03403db]
- Updated dependencies [03403db]
  - @cire/ui@0.9.0
  - @shared/sortable@0.4.2

## 0.69.2

### Patch Changes

- 9e24c6c: The guest-list and RSVP search boxes draw their clear "×" in the filter's secondary ink, turning to the body ink under the pointer.
- 771bcbd: `@cire/ui` drops its `UsernameInput` and the `./username-input` export; use `ProfileHandleInput` from `@shared/ui/ui/profile-handle-input`. `@cire/host`'s add-host field renders `ProfileHandleInput`, which looks as before; its suggestion list now draws the portal menu's panel and eyebrow label, and the active suggestion takes the command palette's gold wash at the 6px corner, fading only under the pointer, with a 2px inset focus ring while the arrow keys move it or once the pointer leaves the list. The arrow keys scroll the active suggestion into view. `@shared/ui`'s `ProfileHandleInput` browser tests also check the ink fill's type floor, the claim face's type size and a press on either side of the box firing `onFocus` once each.
- Updated dependencies [771bcbd]
- Updated dependencies [9e24c6c]
  - @cire/ui@0.8.0
  - @shared/ui@0.31.1

## 0.69.1

### Patch Changes

- Updated dependencies [8a3ddd1]
  - @shared/ui@0.31.0
  - @cire/ui@0.7.16

## 0.69.0

### Minor Changes

- 7b60479: The module rail groups its rows under Planning and People heads, which collapse to a hairline, and ends on a footer with the wedding's plan, an owner's Upgrade to the next plan (underlined, as a link that ends a line of words is), and Settings. A locked row's card offers its upgrade to an owner alone. Its rows are in sentence case. On a window shorter than the rail, its groups scroll inside it under a fade and the footer stays in view. The phone's module menu shows the same groups, four tiles to a row.

### Patch Changes

- Updated dependencies [7b60479]
- Updated dependencies [7b60479]
  - @cire/ui@0.7.15
  - @shared/design-tokens@0.13.0
  - @shared/ui@0.30.0

## 0.68.1

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.
- @shared/realtime@0.3.8

## 0.68.0

### Minor Changes

- 2e1e73e: Cire seating gains a Floor view beside List in the host portal: the plan on screen drawn as a room, read-only. Tables sit at their stored places, or where an automatic layout finds room; each chair shows its guest's reply, first names show on hover or selection, and a panel under the room lists the chosen table's chairs in words. Spacing problems (overlaps, anything past the wall and, in a room with real sizes, walkways under 1 m) are listed in words. List and Floor swap through a view transition that keeps the parts both views share in place, and every control in the view clears the stuck view bar when it takes focus. The E2E seed gains a second plan in a real-size room, and the seating flow checks the floor.

## 0.67.1

### Patch Changes

- 4a7946e: UsernameInput shows its @ inside the field, muted until the person types. Its wrapper is now the field's box, so the add-host handle field reads `@flora212` as one word at the form field's 34px height and 14px corner, and the box carries the focus ring, the danger edge and the disabled look. `class`, `size`, `fill` and `face` reach the box; the combobox's `role`, `aria-*`, handlers and `ref` still land on the input. The lab gains a `cire/ui/UsernameInput` story: empty, filled, invalid and disabled on both ramps.
- Updated dependencies [4a7946e]
  - @cire/ui@0.7.14

## 0.67.0

### Minor Changes

- f0ef9f2: Cire seating gives every seated guest a chair. One migration adds the room's shape and size to plans, kind, place, rotation and side split to tables, a chair to each seat and a table of room features, with triggers that hold one guest to a chair. Seating takes the lowest free chair or the one named; a capacity change renumbers the chairs and, once the host confirms, sends the guests past it back to Not seated. Both seating CSVs gain a Seat column, the portal and print sheet show "Seat N", and a copied plan keeps its chairs, layout and features.

## 0.66.25

### Patch Changes

- Updated dependencies [97ef377]
  - @shared/ui@0.30.0
  - @cire/ui@0.7.13

## 0.66.24

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/db-utils@0.16.0
  - @shared/rp-auth@0.3.2
  - @shared/realtime@0.3.7
  - @shared/ui@0.29.2
  - @cire/ui@0.7.12

## 0.66.23

### Patch Changes

- b7e26d6: Retire Cire's own Stripe path for wedding upgrades; the billing Worker sells and settles every one. cire-api no longer mounts `POST /api/stripe/platform-webhook` whatever it holds, and `createApp` loses the `stripePlatformWebhookSecret` and `requireDistinctStripeSecrets` options and the `platform webhook not mounted: …` log. The daily cron no longer reconciles upgrades on Cire's own Stripe account and runs 13 sweeps with or without a Stripe key. The old upgrade service, its price catalogue (`upgrade-catalogue.ts`, `PURCHASABLE_TIERS`) and the six Stripe calls only it made go; the session body takes its tiers from `PAID_TIERS`. An upgrade start that finds an open purchase on Cire's own Stripe account answers 409 `processing` and logs `upgrade start held by a purchase on Cire's own Stripe account` at error, rather than closing it; the daily `upgrade refunds waiting for a person` count also counts such a refund still `refunding`. `cire.upgrade.purchase.settled` loses the `unpaid` and `failed` outcomes.

  `@cire/db` gives both `billing_shape` columns an app-side default of `billing_worker`; the SQL default and the CHECK are unchanged, so there is no migration. `@shared/infra` drops `STRIPE_PLATFORM_WEBHOOK_SECRET` from dev cire-api's secrets (production still forbids it) and `stripe_platform_webhook_url` from `dev-hosts`. `@cire/infra` and `@tools/e2e` stop setting the secret. `@cire/host` and `@cire/landing` change comments only.

## 0.66.22

### Patch Changes

- cf13059: The first guest email a wedding sends to an address is the email itself: no address is asked to confirm before it.

  An unsubscribe from an email to an address deletes the address from every guest of that wedding who has it, and keeps only its hash. At Gmail it also takes the same address spelled with dots or a `+tag`, and at Outlook.com, Hotmail, Live.com, Fastmail and Proton the same with a `+tag`; anywhere else, only that exact address. `guestMailbox` in `@cire/guest-email` folds spellings at those providers alone, for the unsubscribe and for the limits on asking. Whoever adds the address again, the next thing it gets is an email that asks it to confirm, and nothing else until someone who reads that mailbox does. The invitation tells the guest that the address was unsubscribed and has to be confirmed, and the guest list, the guest editor and the spreadsheet import tell the hosts. A linked musubi account that keeps that address stops too, and the hosts are told nothing of it: the guest reads as linked, and gets nothing while the link stands.

  An unsubscribe from an email to a linked musubi account deletes the address cire keeps from the account and stops every email about the wedding to that guest. It takes no address off the guest list, and the address the email went to gets nothing but a request to confirm, wherever it is. Signing in to cire does not start the emails again. Another address on the guest's invitation stays there and gets nothing until someone gives it again and it is confirmed; another guest who has it keeps their emails. The hosts are told that the guest stopped their emails, on the account's own guests alone, and never see the account's address: a host who finds it on a guest, or types it on one, gets no warning, and a preview and a send read for that guest as for any address. A send reads `linked_account` for a guest mailed at a linked account, whatever holds that address.

  A confirmation lifts the stop of a guest's own address, made from an email to their linked account, only when it was asked for that guest. A guest's cap on opt-outs counts no row kept for a stopped link. A send reads each guest's suppression rows once, and the host guest list returns one row per guest.

  Hosts cannot remove the link between a guest and their musubi account (`DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link` is gone). The guest still can.

  Nothing reads or writes `guests.email_confirm_after` or the `email_confirmations` table, and a later release drops them.

- Updated dependencies [cf13059]
- Updated dependencies [cf13059]
  - @cire/ui@0.7.11
  - @cire/guest-email@0.1.1

## 0.66.21

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @cire/ui@0.7.10
  - @cire/waves@0.2.1
  - @shared/db-utils@0.15.4
  - @shared/realtime@0.3.6
  - @shared/rp-auth@0.3.1
  - @shared/sortable@0.4.1
  - @shared/toast@0.4.3
  - @shared/ui@0.29.1

## 0.66.20

### Patch Changes

- Updated dependencies [c19c5a2]
  - @cire/envelope@0.1.10

## 0.66.19

### Patch Changes

- Updated dependencies [bf774ad]
  - @shared/realtime@0.3.5

## 0.66.18

### Patch Changes

- 7205ea7: `@shared/ui`'s `DropdownMenu` runs on UI SDK's menu instead of Kobalte's, and keeps both looks, every row kind and `DropdownMenuHandle`. A trigger takes `render` in place of `as`; the menu takes `anchor` (an element, a point or anything with `getBoundingClientRect()`) in place of `getAnchorRect`, and `onOpenChangeComplete`, which runs once a close has finished; `DropdownMenuContent` takes `finalFocus` in place of `onCloseAutoFocus`. `@shared/ui/ui/exit-hold` leaves the exports: UI SDK keeps a closing panel drawn through its exit. A press outside only closes the menu; the page neither locks its scroll nor goes inert, and after a close, focus goes to `finalFocus`, else back to the trigger or what had focus before, unless another control has taken it. Tab is the exception: on a menu with a trigger, focus goes to the trigger and Tab moves on from there. The arrows, Home, End and typeahead pass over disabled rows, and letters no row starts with reach the page. The panel grows from the corner facing its trigger and, where the browser has the Popover API, paints in the top layer, so a dialog does not clip it. A separator is a `div` with `role="separator"`, a label a `span` naming its group, and a link row closes after the link's own click. `@cire/ui`'s message info opens on a right-click at the pointer, loads with the thread, closes when its message is deleted and gives focus back to the message, or once it has gone to the newest message left, else the reply box, else the line standing in for the messages (no messages yet, a failed read, or loading), which hands focus on to a message that arrives; its theme cross-fade drops a press on the page while it runs, ahead of any open menu; and it drops its `@kobalte/core` dependency. Cire's portal menus, musubi's account menu and theme toggle and the lab's stories move to the new props; `cire/vendor` takes UI SDK's layer stylesheet and depends on `@ui-sdk/core`. The token and stylesheet comments describe UI SDK's exit, and the end-to-end suite finds pulse's menu trigger by `aria-haspopup="menu"`.
- 2349974: `@shared/ui`'s `Tabs` runs on UI SDK's tabs instead of Kobalte's, and no package in the monorepo, `@shared/ui` included, depends on `@kobalte/core`. `Tabs` takes `value`, `defaultValue` and `onValueChange`, in place of `onChange`, and `TabsList` takes `aria-label` or `aria-labelledby`; the parts keep their names and looks. The arrow keys, Home and End move and choose, wrapping at the ends, and a disabled tab takes the focus but is never chosen. A tab points `aria-controls` at its panel only while that panel is on the page. In a forced-colours theme the chosen tab is underlined. A disabled tab is dimmed to half and takes no hover fill, and a tab fades only its colour and background, on the fast motion step. A panel that takes focus from the keyboard shows the browser's focus ring, as a tab does. pulse's guest list names its tab row with the modal's title, and the lab's tab stories name theirs. `cire/host` drops the `global.css` rule that cancelled a padding scroll lock, which only Kobalte's lock needed, and it and `cire/vendor` stop scanning `@shared/ui`'s `tabs.tsx` for classes, since neither draws tabs. Every package's test config drops the `@solid-primitives` inline that Kobalte needed under happy-dom, and the tests and comments that named Kobalte name UI SDK.
- Updated dependencies [7205ea7]
- Updated dependencies [2349974]
  - @shared/ui@0.29.0
  - @shared/design-tokens@0.12.7
  - @cire/ui@0.7.9

## 0.66.17

### Patch Changes

- Updated dependencies [e8692e1]
  - @cire/dietary@0.2.1
  - @cire/ui@0.7.8

## 0.66.16

### Patch Changes

- be37fc2: A live region holds words only. `@shared/ui`'s `Notice` takes the control its line ends with as `action`, and draws it after the words and outside the live region: with `action` passed, the `alert` role sits on the words, "Error:" included, and not on the box. The action has an element of its own, there whenever `action` is passed, so a control that appears in it while a dialog is open is inert too. The new house lint rule `house/no-control-in-live-region` refuses a control written inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`, Musubi's `<EmptyNote>`): a button, link, field or frame, anything with an `onClick` or a reachable `tabindex`, a component in the same file that draws one, or a `const` that holds one. `@osn/auth-ui`'s `LoadFailed` and `SignIn`, Musubi's failed-load lines, its page error, its deletion screens (the delete page's two Try again buttons included) and its signed-out line, cire/host's save errors, guest-data notice and people limit, and cire/vendor's billing error move their controls out of the region; the toaster and cire/vendor's other billing and claim lines keep theirs, with the reason on the line. Musubi's `EmptyNote` takes the rest of a sentence that holds a link as `after`, on the words' line and outside its `<output>`, as Connections' and Discover's empty notes do. cire/vendor's lint config refuses a dialog import, since its remaining suppressions rest on it rendering none. The lab's `NoticeActions` story passes its actions the same way, and the `musubi-passkey` end-to-end flow reads each line and its control from the notice box, with the control outside the alert. Nothing changes on screen.
- be37fc2: `@shared/ui`'s `Dialog` runs on UI SDK's dialog instead of Kobalte's, and looks and moves as before: the scrim, the centred card, the sheet below `md`, the bottom sheet and the drag to close. No Kobalte dialog is left in any app. `dismissible` and the new `onDismissAttempt` move to the `Dialog` root; `DialogContent` takes `initialFocus` and `finalFocus` in place of Kobalte's focus hooks; `DialogTrigger` and `DialogClose` take `render` in place of `as`; `DialogPortal` and `DialogOverlay` leave the exports. The page behind an open dialog is `inert`, except the app's toaster and the page's live regions, which stay readable, so a toast or a status line is still announced; an open toaster is raised back above a dialog as it opens. A `Popover`, `InfoPopover` or `Tooltip` opened inside a dialog draws above it and takes presses with no mark of its own, so `PopoverContent` and the tooltip panel drop `data-kb-top-layer` and `pointer-events: auto`. A press during a dialog's exit reaches nothing beneath it, a control the keyboard focuses scrolls into view inside the panel, and a sheet let go to close slides out from where the finger left it. `@osn/auth-ui`'s step-up sheet, recovery codes and sessions views hand their outcome over once the sheet has left, through the dialog's `onOpenChangeComplete`, and its internal `sheet-exit` module is gone; after a cancelled step-up for a new set of recovery codes, the focus goes back to Generate. Musubi's dialogs, pulse's share sheet and cire's phone module menu move to the new props. The token comments name UI SDK's exit; the lab's stories use `render`; the end-to-end suite reads a sheet's motion from UI SDK's attributes.
- d9cd22e: `@shared/ui`'s `Modal` plays its exit on Escape instead of closing at once: Escape and a backdrop press ask through `onClose`, which `Modal` now calls once per close, and a busy caller that ignores the request keeps the dialog open. A closing `Modal` takes no key or press until its exit ends, and keeps the focus where it was. Under reduced motion a `Modal` still fades in and out, its backdrop with it, but does not rise or sink, and cire's host, guest site and landing leave its panel out of their reduced-motion clamp. A `Modal` opened from closed gives the focus to a descendant marked `autofocus`; More filters opens on From and the guest list on its ×, as they did under `Dialog`. `Modal` decides after every popup inside it has taken its own Escape, gains `afterClose` for a caller that mounts it only while open, and exports `useModalClose()`. A new `@shared/ui/ui/modal-parts` module, free of Kobalte, adds `ModalHeader` (sticky, with the scroll-edge fade in the panel's own fill), `ModalTitle`, `ModalClose` and `ModalFooter`. The `scroll-edge-fade` utility in `@shared/design-tokens` inherits its header's fill under a mask. pulse's guest list and More filters move from `Dialog` onto `Modal`, rising as they open and playing the exit on every close. cire's event sheet, consent preferences, event drawer and image crop dialog play the exit on Escape and on their own close controls, and the dialogs that buzz on a close buzz once. cire's guest site, landing and vendor portal leave the new module out of their CSS. The image crop dialog stays open on Escape while a save runs, and the delete-wedding and unlock-code dialogs clear their field once their exit has ended. More filters' friends-only box is `@shared/ui`'s `Checkbox`. `ModalTitle`, `ModalFooter` and `ModalHeader` share their classes with `Dialog`'s parts. Musubi's band test reads the new fill; the lab gains a `Modal` with a header; the end-to-end suite holds More filters rising and halfway out on Escape. The lab's smoke test renders each headless story in a test of its own, so a slow or failing story is named and no one test carries the time of all of them.
- Updated dependencies [be37fc2]
- Updated dependencies [be37fc2]
- Updated dependencies [d9cd22e]
  - @shared/ui@0.28.0
  - @shared/toast@0.4.2
  - @shared/design-tokens@0.12.6
  - @cire/ui@0.7.7

## 0.66.15

### Patch Changes

- Updated dependencies [6437210]
  - @shared/db-utils@0.15.3

## 0.66.14

### Patch Changes

- 29ffbe2: Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. The log row is the claim on an email, so two sends at once mail nobody twice and a send cut off leaves nothing unlogged. Confirmation emails are limited per mailbox in each wedding and, each day, per mailbox over every wedding, per host profile, and per host profile and mailbox. A send tells the host that an address was asked to confirm, never what came of it; the log keeps that. The emails show the wedding's name only when it is a plain name.

  A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. A stop made there covers every seat of that account in the wedding, and stays with the seat when the guest unlinks. When a host takes the link off, or a linked guest is deleted and added again, the guest's own address is confirmed afresh before any other email. So is an address a linked guest had earlier, unless another guest still has it. `POST /api/account/link` links only the guest the account names, or on a confirmation (422 `other_guest_matches` or `confirmation_required`, then `confirmedGuestId`), and a new host route, `DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`, takes an account off a seat.

  Adds the `guest_comms_log`, `email_confirmations` and `email_confirmation_asks` tables, `guests.email_confirm_after`, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, an index on `owner_notice_budget.day`, and the optional `CIRE_GUEST_LINK_SECRET`. `@shared/osn-auth-client` reads `email_verified` and gives a relying party only a proven address. osn-api's session revoke to cire names the account as well as the profile. The guest and host privacy notices name Resend and say how guest email works.

  On the invitation, the musubi link box asks "Are you {guest}?" when the account's name is another guest's or nobody's, and switches the household to the guest it suggests on a yes. The "Wedding emails" box says when emails to the address are stopped, with "Start emails again", and when they go to the linked account instead. The API tells it with `member.delivery` on the claim, restore and member-choice answers, and `delivery` on a saved address and an unlink. The unsubscribe and confirm links each have their own pages, the limit included, and share a shell with the reply digest's stop page. The guest privacy notice has a section on emails about the wedding, every email document says its language, and paragraphs on the legal pages stand apart.

  A guest's email address may not start or end with a dot, or hold two together, in the part before the `@`, with or without a `+tag`. The invitation, the guest editor and a sheet refuse one; an address already stored stays as it is, and the guest editor checks only one the organiser changed.

- Updated dependencies [29ffbe2]
  - @cire/guest-email@0.1.0
  - @cire/ui@0.7.6

## 0.66.13

### Patch Changes

- Updated dependencies [50d7fc9]
  - @cire/ui@0.7.5

## 0.66.12

### Patch Changes

- cf828a6: The API lets a couple on Gold ask guests their own questions with the RSVP, per event: a meal choice, a pick from a list, a yes or no, or free text. Guests answer through the claim and RSVP routes, for themselves, the household and a plus-one, and an organiser can record answers for them. An answer is stored only under a consent wording that names it, and shows only while its reply attends under that consent. A household sees its own answers whether or not a question is still asked, and can clear them at any tier. Co-hosts read the answers with meal counts; owners download `rsvp-answers.csv`, `catering.csv` and `catering-totals.csv`, and find them in the wedding download. `seating.csv` gains Meal, Dietary and Dietary Notes columns, and lists a plus-one straight after the guest who brought them; a line under its button on the seating chart says the file includes meals and dietary needs. Renaming a plus-one clears their answers with their dietary needs, the yearly guest-data sweep deletes answers, and `grant-tier.ts --lower` refuses a wedding that holds answers unless told `--allow-answers`. The RSVP routes read at most 256 KB of a body and the question routes 32 KB, and answer 413 past that. The database holds a reply's status and consent source to their known values. The logger redacts free-text answers. No screen asks a question yet. The invite's dietary consent wording is unchanged and comes from `@cire/dietary`; the RSVP sheet's Save draws with the shared button, so it presses as Cancel beside it does.
- Updated dependencies [cf828a6]
  - @cire/dietary@0.2.0
  - @cire/ui@0.7.4
  - @shared/realtime@0.3.4

## 0.66.11

### Patch Changes

- @shared/realtime@0.3.3

## 0.66.10

### Patch Changes

- 841861e: The guest editor's cut-short event name and an RSVP's dietary picker draw `PopoverContent` on its accent look, so every popover the host portal draws casts `--elev-2` with the inner lip, not `shadow-md`. Both set `text-ui-sm wrap-break-word` themselves, so their text size and wrapping do not change. `@shared/ui`'s default look is unchanged, and so are Pulse and Musubi.
- 841861e: `@shared/ui`'s `Popover` takes `modal`, and `PopoverContent` takes `variant="accent"` (cire's portal look, on the app's `--elev-2`), `padding="loose"`, `motion` (a caller's own entry, exit and corner in place of the house's), `flipAlign={false}` (keep the alignment asked for), `focusRing={false}` (no focus ring or contrast-theme outline) and `container={null}` (render where it is written, as UI SDK does). `PopoverTitle` and `PopoverDescription` join it. The panel's start/end flip is worked out each time UI SDK places it, so a prop change on an open panel can flip it. `cire/host`'s date and colour pickers, the checklist row's assign and time popovers, the rail's module card and the RSVP table's reply key move onto it from UI SDK's popover, with the same look, motion, placement and focus; `lib/droplet.ts` drops its own flip. `shadcn/no-restyle` lets a call site set `gap-*` on `PopoverContent`, whose children are the caller's. The lab shows the accent panel with a title and description under cire's mapping, in both themes.
- e45c9b2: `@shared/ui`'s `Tooltip` runs on UI SDK's popover instead of Kobalte's tooltip, and its label becomes a keyboard stop: a `<button>` described by the explanation, which shows its panel at once on keyboard focus and draws the house focus ring inside the label's own edge. The panel mounts only while it is open, renders into an open modal dialog, and lets Escape go on when the pointer opened it, except inside a dialog or a popover, which keep open. cire's RSVP badges, run-sheet flag and top-bar role chip gain the tab stop, and so do cire's `TipNote` badges (a household's Opened, Sent or Deactivated mark, a co-host's role), which stay on the page's one tooltip panel and take the label's classes, now exported as `tooltipLabelClass` from `@shared/ui/ui/tooltip-classes`; the end-to-end suite Tabs onto an RSVP badge; the lab's Tooltip story says so.
- Updated dependencies [841861e]
- Updated dependencies [841861e]
- Updated dependencies [e45c9b2]
  - @cire/ui@0.7.3
  - @shared/ui@0.27.0

## 0.66.9

### Patch Changes

- 3caca19: `@shared/ui`'s `Popover` and `InfoPopover` run on UI SDK's popover in place of Kobalte's, with the same look. `PopoverTrigger` takes `render` in place of `as`, `PopoverContent` takes `side`, `align`, `sideOffset`, `anchor`, `initialFocus`, `finalFocus` and `container` in place of Kobalte's placement and focus props, `InfoPopover` takes `side` in place of `placement`, and `PopoverAnchor` and `PopoverClose` are gone. A popover inside a `frame` `Modal` draws in full over the frame's edge, a press on a popover opened from a Kobalte `Dialog` stays out of the dialog's `onInteractOutside`, Tab from an open popover's trigger moves into its panel, which draws the focus ring when it holds no control, and a long word with no break in it wraps inside the panel. `musubi/social` and `pulse/web` load UI SDK's layer stylesheet and keep `@ui-sdk/core` out of Vite's dependency pre-bundling, as `cire/host` and now `tools/lab` do. The guest editor's cut-short event names, the dietary picker, the share button and the sign-up form's email note move to the new props; `cire/host` drops its `createPanelFocus` helper. `Toaster`'s TSDoc names the popover beside the modal dialog in the top layer.
- Updated dependencies [3caca19]
  - @shared/ui@0.26.0
  - @shared/design-tokens@0.12.5
  - @cire/ui@0.7.2
  - @shared/toast@0.4.1

## 0.66.8

### Patch Changes

- e30d416: Tab from a locked module's card in the phone menu now reaches the next module instead of jumping back to the menu's close button.

## 0.66.7

### Patch Changes

- 4327363: The collapsed rail's tooltips, its locked-module card and the RSVP table's reply key run on UI SDK's tooltip and popover in place of Kobalte, with the same look, and `@cire/host` no longer depends on `@kobalte/core`. A card the mouse opens no longer rings its Upgrade button; the keyboard still does. The module card and the reply key's panel grow from the corner Kobalte grew them from, and so do the date and colour pickers' panels. In a contrast theme the reply key's panel draws a focus outline once the keyboard opens it.
- 65bdc7c: A checklist row's two popovers, the one that puts people on a task and the one that sets its time, run on UI SDK's popover in place of Kobalte, with the same look and the same droplet growth and exit. A press outside the time popover now reaches what it lands on as well as closing the popover, as the people popover's always has. In a contrast theme, either panel the keyboard opens now draws a focus outline.
- 1cb8599: The icon tooltips and the date picker run on UI SDK's popover in place of Kobalte, with the same look. A tooltip stays open while the pointer moves onto it. The date picker opens inside the event drawer and takes presses there on browsers without the Popover API, Escape inside it closes the picker and not the drawer, and Tab from its last button moves on to the next field instead of dropping the focus to the page.

## 0.66.6

### Patch Changes

- f79cd7b: Split `GuestsStack.browser.test.tsx` into seven files so Vitest runs them side by side, and run the touch-emulation tests in a `browser-touch` project of their own, so the page they leave without hover on Linux is never used by another file.

## 0.66.5

### Patch Changes

- 4657fd4: UI SDK releases wait out the three-day release-age soak again: the exception that let cire/host install 0.1.0-beta.25 early is gone now that its soak has passed.

## 0.66.4

### Patch Changes

- @shared/realtime@0.3.2

## 0.66.3

### Patch Changes

- 4c3a06e: Wait for the refreshed RSVP `Declined` tally before scrolling with `revealWhere` in `GuestsStack.browser.test.tsx`.

## 0.66.2

### Patch Changes

- Updated dependencies [4924f5b]
  - @shared/db-utils@0.15.2

## 0.66.1

### Patch Changes

- 37210e2: The colour picker and the command palette run on UI SDK `0.1.0-beta.25`. The colour picker's panel opens inside the event drawer on browsers without the Popover API, and one Escape closes the command palette through UI SDK's own query callback. A long query with no spaces now wraps inside the palette's "Nothing matches" line instead of running past the panel's edge.

## 0.66.0

### Minor Changes

- 20799f9: The colour picker and the command palette run on UI SDK (`@ui-sdk/solid`), with the same props and look. The picker now works inside the event drawer, Escape from the palette hands the focus back to where it opened, and a dress-code swatch's name keeps every letter typed.

## 0.65.2

### Patch Changes

- @shared/realtime@0.3.1

## 0.65.1

### Patch Changes

- 973346b: The checklist row's droplet popover no longer runs the `droplet-open` and `droplet-close` keyframes: its transitions already keep it drawn through `@shared/ui`'s exit hold. The palette and rail-tip comments say that Kobalte 2.1 unmounts a closing dialog or tooltip at once.
- Updated dependencies [973346b]
- Updated dependencies [973346b]
  - @shared/design-tokens@0.12.4
  - @shared/ui@0.25.1
  - @cire/ui@0.7.1

## 0.65.0

### Minor Changes

- d2a9e58: On Solid 2 and Kobalte 2.1, with the same markup and behaviour. `@cire/host` draws its icons through a small Solid component over `lucide`'s icon nodes, and its long lists through its own wrapper over `@tanstack/virtual-core`, in place of `lucide-solid` and `@tanstack/solid-virtual`, which have no Solid 2 release. Its non-modal popovers move focus into the panel as they open and back as they close through `createPanelFocus`, since Kobalte 2.1 does that only for modal ones. A reply saved on the RSVP view still reaches the Overview's count, and the invite builder's narrow preview still opens on a design whose wave has not loaded: both flush Solid 2's write before they read it back. `@cire/invites` keeps Solid's unused server-component runtime out of its Worker with a Vite plugin (`stubSolidServerComponents`), and its build fails if that runtime reaches the Worker again; its islands start their browser-only reads in `onSettled`, which the server render never runs. `@cire/landing`'s Astro config keeps every `@cire/*` and `@shared/*` package in Vite's server-render pipeline (`vite.ssr.noExternal`), so its dev server renders the home page. `@cire/vendor`'s enquiry thread shows it is loading while it is read again after a quote, as it did. `@cire/host`'s date picker draws keyboard focus on a day with the portal's own focus ring, PageUp and PageDown move focus to the same day of the next or previous month, the month buttons move the day the grid offers to the keyboard, and those buttons now draw their chevrons.
- d2a9e58: Tests import `render` and the testing-library queries from `@tools/solid-testing` in place of `@solidjs/testing-library`. New tests pin the markup `lucide-solid` draws for each set of props the portal uses, and the rows the window list draws.

### Patch Changes

- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
  - @shared/ui@0.25.0
  - @shared/toast@0.4.0
  - @shared/sortable@0.4.0
  - @shared/realtime@0.3.0
  - @shared/rp-auth@0.3.0
  - @cire/ui@0.7.0
  - @cire/waves@0.2.0
  - @cire/dietary@0.1.8
  - @cire/envelope@0.1.9
  - @cire/guest-email@0.0.4
  - @cire/invite-designs@0.2.15
  - @cire/theme@0.3.13
  - @shared/db-utils@0.15.1
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3

## 0.64.5

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/db-utils@0.15.1
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3
  - @shared/realtime@0.2.37
  - @shared/rp-auth@0.2.19
  - @shared/sortable@0.3.10
  - @shared/toast@0.3.20
  - @shared/ui@0.24.3
  - @cire/theme@0.3.13
  - @cire/waves@0.1.6
  - @cire/ui@0.6.21

## 0.64.4

### Patch Changes

- 7468186: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [7434743]
- Updated dependencies [5d337e7]
  - @cire/dietary@0.1.8
  - @cire/envelope@0.1.9
  - @cire/guest-email@0.0.4
  - @cire/invite-designs@0.2.15
  - @cire/waves@0.1.5
  - @cire/ui@0.6.20
  - @cire/theme@0.3.12

## 0.64.3

### Patch Changes

- cab8e62: Reword the `isAuthExpired` doc comments to state what the check does now.

## 0.64.2

### Patch Changes

- Updated dependencies [ff2d5cc]
  - @shared/db-utils@0.15.0

## 0.64.1

### Patch Changes

- 3c25484: Tests only: the tests that open the phone menu sheet or the narrow invite preview load the sheet's `MenuSheet` chunk or the Gilded wave module in a `beforeAll` first. A cold load of either, on a loaded CI runner, could outlast the one-second wait for the sheet or the preview, and failed `ModuleSidebar.test.tsx` and `InviteBuilder.test.tsx` now and then.

## 0.64.0

### Minor Changes

- d70c3d7: The couple is told before they send when a vendor replies by email. `POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/reach` answers `{ listing: { id, repliesByEmail, canReceive } }` from the same gate answer the open path uses, to an owner or editor of a Crimson wedding, behind a per-user limiter of its own (`enquiryReachLimiter`, 20 a minute), for live listings only. It writes nothing; it is a `POST` so the origin guard covers it, since each read may cost a billing call. The enquiry composer reads it when it opens, and aborts the read if it closes first: under the message box, above Send, it says "This vendor replies by email and will receive your email address." when that holds, and for a vendor that cannot take an enquiry it turns off the box and Send and says why. `POST …/enquiries` takes `repliesByEmailShown`, a boolean; an enquiry the gate would send by email without it answers 409 `replies_by_email` and writes, mails and posts nothing, and the composer then shows the line, announced, ending "Send again to go ahead.", with no toast, and sends again with it set. `cire.enquiry.disclosure_refused.count` counts those refusals. A new enquiry to a listing that is not live answers 404 before billing is asked.

  An email enquiry's thread shows what happened in place of a reply box: sending, sent with the sender's address (named as such to the other hosts), sent without it, or given up. The enquiry answer gains `emailed`, `emailCarriesAddress` and `emailFailed` for this, and every writer keeps `email_carries_address` true to the email that went: the sweep records an address-less retry as such, and its thread-to-email conversion keeps what an email already sent carried. `open` answers what the row holds after its send.

  The local dev server can answer the `BILLING` binding from a loopback stand-in (`BILLING_HTTP_URL`) and build the vendor chat client when `CIRE_LOCAL_VENDOR_CHAT` is `true`; both are forbidden on deployed tiers. The E2E suite runs cire-api with the vendor gate on, against billing and Zap stand-ins, and `cire-registry-money` enquires with a vendor before and after it subscribes.

## 0.63.6

### Patch Changes

- Updated dependencies [bffe977]
  - @shared/db-utils@0.14.1

## 0.63.5

### Patch Changes

- Updated dependencies [be28952]
  - @cire/ui@0.6.19

## 0.63.4

### Patch Changes

- Updated dependencies [9c34059]
  - @shared/db-utils@0.14.0

## 0.63.3

### Patch Changes

- Updated dependencies [8c83c61]
  - @shared/db-utils@0.13.0

## 0.63.2

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @cire/envelope@0.1.8
  - @cire/invite-designs@0.2.14
  - @cire/ui@0.6.18
  - @cire/waves@0.1.4
  - @shared/db-utils@0.12.1
  - @shared/design-tokens@0.12.2
  - @shared/legal@0.2.2
  - @shared/realtime@0.2.36
  - @shared/rp-auth@0.2.18
  - @shared/sortable@0.3.9
  - @shared/toast@0.3.19
  - @shared/ui@0.24.2
  - @cire/theme@0.3.11

## 0.63.1

### Patch Changes

- a324a9a: Comments only. They now say that a guest may pay a gift in their own currency through Stripe's Adaptive Pricing, which cire does not turn off, and that the gift is still priced, settled and recorded in the wedding's currency, with no rate on the couple's side. No code path changes.

## 0.63.0

### Minor Changes

- 3615bbc: A guest who linked a seat with Musubi can remove every link between their account and Cire's guest seats, and keep their Musubi account. "Remove my Cire data" in the organiser portal gains a guest part, drawn above the host part when the account has links: it lists each wedding by name with the number of its seats linked, sends the person to Musubi to confirm with the same `cire_app_delete` request the host removal uses, and on their return removes the links alone. Their replies, the household's names and notes, any wedding they host and their organiser sessions stay.

  Two routes on cire-api, behind `osnAuth` and the host removal's per-user limiter: `POST /api/organiser/account/guest-removal/preview` (wedding names and seat counts: the signed-in profile's links before confirmation, every profile's after) and `DELETE /api/organiser/account/guest-links` (403 `confirmation_required`, 503 when osn-api is unreachable or the deletion record cannot be written, 200 `{ removedLinks, clearedReplies }`). A removal that finds links writes a `guest_links_removed` deletion record first, ids only, and discards it when another request removed the links first; the guest removal spends the confirmation, so the host part asks again.

  Every path that deletes a link now clears `submitted_via_link` on the replies its seat sent, in the same batch: this removal, the unlink on the invite, and an account deletion's erasure (its account batch is 22 statements). The invite's unlink removes only the link its check matched, and writes nothing for a seat it found unlinked. A new index, `guest_account_links_profile_idx` on `osn_profile_id` (migration `20261204172104_guest_account_links_profile_idx`), lets every statement that finds an account's links by account or profile read them by index. New counter `cire.guest_removal.requests{result}`; spans `cire.guest_removal.preview`, `cire.guest_removal.remove`, `cire.account_removal.guest_plan` and `cire.accountLink.removeForAccount`.

### Patch Changes

- Updated dependencies [3615bbc]
  - @shared/db-utils@0.12.0

## 0.62.13

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.
- Updated dependencies [7383fc6]
  - @cire/dietary@0.1.7
  - @cire/envelope@0.1.7
  - @cire/guest-email@0.0.3
  - @cire/invite-designs@0.2.13
  - @cire/theme@0.3.10
  - @cire/ui@0.6.17
  - @cire/waves@0.1.3

## 0.62.12

### Patch Changes

- Recording a guest's first reply on the RSVPs page no longer moves the page: the guest keeps the row the host saw them in, and focus goes back to their reply, until the host changes the sort or leaves the view. The table's Status head now sorts like Guest and Household — replies first (the order the list opens in) or the guests still to answer first — and the phone's sort select offers "Replied first" and "Not replied first" in place of "As listed".

## 0.62.11

### Patch Changes

- Keep the portal's width steady with classic scrollbars: the root reserves the scrollbar's gutter whether or not the page scrolls, so Edit's Web editor and Spreadsheet import no longer shift sideways, and an open menu or dialog keeps the page's width instead of narrowing it by the gutter a second time.

## 0.62.10

### Patch Changes

- RSVPs draws only the replies near the screen, in the table and on a phone, so the view opens and moves faster with hundreds of guests. Cancel and Save give focus back to the guest's reply button.

## 0.62.9

### Patch Changes

- Bump `ws` to 8.23.0.

## 0.62.8

### Patch Changes

- Every `Button` variant presses: while a pointer, a held Space or a held Enter holds it, it scales to 0.97 on `--dur-fast` and `--ease-out` and eases back when let go. Never while `disabled`, `aria-disabled` or `aria-busy`, and never under `prefers-reduced-motion: reduce`. Enter, which sets no `:active` in Chromium, marks the button `data-enter-press` while held and lets go on its keyup, the button's blur or the window's, so a press is never left on. A chosen `choice` or `glass` keeps its colours on `--dur-base` and presses on `--dur-fast`. The host portal's `DESIGN.md` records the press as the owner's choice, and the guest site's adds it to its motion table and its reduced-motion gates; both say whether a tap on iOS Safari shows it is unverified.

## 0.62.7

### Patch Changes

- The organiser and vendor portals give the warning toast's triangle an amber fill with a dark "!" in the light theme (`--warn-mark`, `--warn-mark-ink`), held to 3:1 on the toast and 4.5:1 for the "!". The guest site's toast contrast test measures the new SVG tone mark: its disc against the toast, and its cut-out, read from pixels, against the disc.

## 0.62.6

### Patch Changes

- Dependency bumps past their waiting period: `effect` and the `@effect/*`
  packages 4.1.7, `astro` 7.4.12, `@astrojs/cloudflare` 14.4.9,
  `@astrojs/solid-js` 7.1.6, `vite` 8.3.8, `vitest` and the `@vitest/*` packages 5.1.0, `wrangler` 4.160.0,
  `@cloudflare/vite-plugin` 1.69.1, `@cloudflare/workers-types` 5.20261128.1,
  `oxlint` and `@oxlint/plugins` 1.94.0, `@growthbook/growthbook` 2.0.0,
  `@shadcn/lint` 0.2.5, `lefthook` 2.2.4, `turbo` 2.11.13, `lucide-solid` 1.73.0, `portless` 0.18.0 and `jose` 6.2.18.

  `vite`, `@cloudflare/vite-plugin`, `@cloudflare/workers-types`,
  `@effect/platform-node-shared` and `@effect/sql-d1` are now declared by the
  workspaces that use them, not pinned by root `overrides`. Each still resolves
  to a single copy.

  `@solidjs/start` stays on 2.1.0. 2.2 depends on `seroval ^1.8.0`, while
  `solid-js` 1.9 depends on `~1.6.11`, so the root `seroval` override still keeps
  one copy.

  `astro` stops at 7.4.12: 7.4.13's dev toolbar calls
  `performance.addEventListener` as it loads, which throws under Playwright's
  fake clock in the E2E flows. `playwright` and `@playwright/test` stay on
  1.64.1: the Chromium 159 that 1.65 drives loses the page in the `cire/host`
  profile-menu cross-fade browser test.

  `mime` stays on 4.0.7 in `@shared/infra`: the asset-upload patch must type
  files exactly as the `mime` 4.0.7 bundled into Wrangler does.

  `cire/api`'s boot test stubs the `Span`, `Tracing` and `ExecutionContext` members that the new `@cloudflare/workers-types` require.

  `cross-spawn` moves to 7.1.0 in the lockfile, which fixes a critical command
  injection advisory on Windows. It is reached only through Stryker (`execa`),
  and `execa`'s `^7.0.6` range already admits 7.1.0.

## 0.62.5

### Patch Changes

- The guest editor opens quickly however many households it holds, and "Fix N errors" takes the host to the error

  - **Edit draws near the screen**: the editor draws only the household cards near the screen, as the households list does (`lib/window-list.ts`). On 300 households it draws 4 cards and 628 elements at the top of the page, where it drew all 300 cards. A card that gains or loses a guest grows or shrinks at its foot with the page still; Undo, Discard or "Reload and keep my edits" putting a household back above leaves the card being read where it was; a deleted card is closed over by the next. As the panel crosses its narrow line the card being read stays where it was on every frame, and so does the household being read on Households, which drew no household at the reader's place for one frame. The card holding focus stays drawn with its neighbours, so Tab and Shift+Tab walk every card, and a card whose cut-short event name is open in the popover stays drawn too. A card drawn again keeps its table's sideways scroll. Print draws every card. A hidden line names the cards drawn and the total. The browser's find in page finds only the cards drawn.
  - **Add household** puts focus on the new card's name on screen, between the stack and the save bar, however far down the list it lands.
  - **"Fix N errors"** in the save bar is a button when an error sits on a card: it takes focus to the first error in list order, drawing its card and bringing the field on screen. When every error is on an event, the line stays words alone. The button wears `@cire/ui`'s `proseLinkClass`, which gains a `danger` tone (the error ink): underlined 2px off the words, regular weight, and the 2px focus ring at a 2px offset.

## 0.62.4

### Patch Changes

- The invite builder's Copy message / Copy template, the narrow household menu's Copy message and a thread's Copy text lead their words with the copy glyph, 14px at a 1.75 stroke, the shape every product's copy action draws.

## 0.62.3

### Patch Changes

- The households list opens quickly however long it is, and the Edit view bar holds still between its two modes

  - **Households draw near the screen**: the list draws only the households near the screen, in a box as tall as the whole list, through `@tanstack/solid-virtual` 3.13.55 (`lib/window-list.ts`), which adds 13,388 bytes gzip to the portal's first load. On 300 households the page holds about 900 elements in place of about 31,700, and no household jumps as the page scrolls up, as rows are measured or as the panel crosses its narrow line. The household holding focus stays drawn with its neighbours, so Tab and Shift+Tab walk the whole list, and a household whose "⋯" menu is open stays drawn too. Narrow, Deactivate's confirmation opens once the menu has given focus back to the "⋯", and closing it gives focus back to the "⋯"; it used to drop focus to the page body. Print draws every household. A hidden line names the households drawn and the total ("Showing households 1–12 of 300; scroll or Tab for more"), and a search says how many match. The browser's find in page no longer finds a household that is not drawn; the list's own search does.
  - **The Edit view bar**: Add household sits left of the divider and the mode switch, first in the document as on screen, so choosing Spreadsheet import takes it away without sliding the switch, and coming back puts it back. The Events module's Edit bar shares the same mount.

## 0.62.2

### Patch Changes

- The Overview's briefing figures are `Stat`s and every word around them is the working face, so the card reads in one face; and the phone's module menu is the shared bottom sheet, which drags down to close.

## 0.62.1

### Patch Changes

- Tests that polled a spy or a recorder now await the event itself: `claim-code` and `BudgetView`'s per-head mount await a promise their mock resolves when called, then check the call count once; the Gilded wave's deadline test awaits the frame request and moves fake time 50 ms on, as before; the cire nav flow arms `page.waitForEvent("dialog")` before the click that prompts. No shipped code changes.

## 0.62.0

### Minor Changes

- Couples can keep several seating plans for an event, copy one to try an idea, and choose which one is in use

  - **Plans in the portal** (`@cire/host`): a plan picker sits under the event picker in the Seating module. An editor can duplicate the plan on screen (its tables, their order and every seat), start a blank plan, rename a plan, put another plan in use and delete a plan that is not in use; changing one plan changes no other. Each plan lists, in a "Needs review" notice, the guests seated who declined, the guests seated whose invitation was withdrawn and the guests who said yes with no seat; a reply never moves a seat. The print sheet names the plan. A copy past the wedding's daily copy ceiling says so. A chart from an API before plans, or for an event with no plan yet, is read and written through the event's own addresses.
  - **Taking seating back below Gold** (`@cire/api`, `@cire/host`): `GET …/seating.csv?plans=all` prints every plan, the same file as the whole-wedding archive's `seating-plans.csv`, up to 4,000 rows; that file now puts every event's plan in use first, so a cut drops plans not in use. The locked Seating card offers it, counts its rows (every plan's seats, and each table nobody sits at) and says when the file holds fewer. The venue download in the module still prints only each event's plan in use.
  - **E2E seed** (`@cire/api`): `CIRE_E2E_ORGANISER=1` adds `wed_e2e_seating_locked`, a wedding on Ivory that kept two seating plans.
  - **Dev seed** (`@cire/db`): the sample wedding's Reception gets a second seating plan, "Long table", with Ada, Bo and Eli at one table.

## 0.61.8

### Patch Changes

- cire-api records each erasure request it accepts outside `cire-db` before writing it: "Remove my Cire data", a wedding's delete and restore, a guest's removal of their own email address, and osn-api's account erasure. The two erasures of an account then write their outcome over the record — the weddings deleted, each seat removed (the clean-up's included, at most 200 below owner a call), a wedding batch that failed or did not answer (left to a person), whether the clean-up ran and whether the erasure finished — also when they fail part way, so a replay after a restore applies no more than they did. A request whose record cannot be written answers 503 and erases nothing; a wedding restore goes ahead and logs the failure. The cire stack declares `cire-deletion-records`, private, each record deleted after 31 days, bound as `DELETION_RECORDS`, and production adopts it. The erasure's clean-up takes at most 200 seats below owner a call and answers not finished past them; an account's erasure ends the person's organiser sessions first, on every call, and a host's removal keeps them until no seat is left. The host portal shows a removal that could not be recorded as "Cire couldn't finish this. Try again." rather than as Musubi out of reach.

## 0.61.7

### Patch Changes

- The Guests search hint shows whole ("Name, household or code…"), each event card's picture picker sits under its label like the card's other fields instead of in a dashed box, and Seating's add-table form sits on a card bar like the Budget, Registry, Vendors and Checklist add forms.

## 0.61.6

### Patch Changes

- The Money gifts panel lets the couple change whose Stripe account takes their gifts. The owner who connected it hands money gifts to another owner or disconnects it, and any other owner replaces it with their own, each behind a dialog that says guests can't give money until the next account can take payments and that gifts already given stay with the account they were paid into. While the account is held by no current owner, owners see why money gifts are closed and "Use your own account", and the switch can be turned off but not on; editors are told nothing about whose account it is. A switch saved on can always be turned off, an editor's included. "Check again" never calls an absent holder's account ready, and the onboarding route's 409 `stripe_account_changed` says the account changed. The hosts panel marks the holder's seat: its remove and role controls, and the holder's own step-down and leave, are described by a note pointing at Money gifts. They stay usable, since the mark can be stale, and a 409 `holds_payout_account` toasts that note and marks the seat. The gift log says under a gift paid into an earlier account that any refund comes from it. "Remove my Cire data" says on each wedding whose payout account the person holds where to hand it over, sends the removal whatever the list says, and on the API's 409 shows its own words, reads the list again and marks each such wedding. The retire's body carries the `stripeAccountGeneration` of the settings the page showed, which the organiser settings now send to owners, so a page showing an account since replaced retires nothing; a hand-over from someone the row no longer names as its holder answers 409 `stripe_account_changed` with the settings. cire-api's E2E seed gains Handover Wedding and Absent Holder Wedding.

## 0.61.5

### Patch Changes

- cire's radius test holds the new `--ui-radius-menu-row` role unmapped in all four cire stylesheets, so every cire menu row takes `--ui-radius-sm`, the 6px the test already holds; a stylesheet that mapped it fails there. The host portal's `DESIGN.md` §4 names the role behind its portal menu rows. `pulse-event-rsvp` reads a row of each of pulse's avatar menus at 6px under pulse's own stylesheet.

## 0.61.4

### Patch Changes

- Each module's title in the host portal stands alone, without its one-line description under it; the sidebar, the phone menu and the command palette still show the descriptions. The Overview's "Attending by event" card shows each event's figure alone, on one line, and cuts a long event name short on a phone instead of pushing the card off the screen. The Budget card dates its next payment as What's next does ("25 Oct", not "2026-10-25"). On a guest's invite, an event image or closing image that fails to load no longer leaves an empty frame: the event card draws as it does with no image, and the closing section keeps the couple's note without the band.

## 0.61.3

### Patch Changes

- Across the host portal's modules, an optional field's label keeps to one line ("PRICE (optional)") so add forms line up, empty budgets, gift lists and checklists show a proper empty state instead of an italic line (and an empty checklist says so once rather than in all eight buckets), and the guest table's code column is wide enough for a full household code.

## 0.61.2

### Patch Changes

- On a phone, the host portal's modules move from a drawer opened by a bar at the top of the page to a bar fixed to the foot of the screen: Overview, Guests, Events, Invite and More. More opens every module as a grid of tiles that fits one screen, and names the open module when the bar does not hold it. Save bars, the invite builder's narrow preview and toasts stand on the bar.

## 0.61.1

### Patch Changes

- The host portal's Overview opens on one briefing card holding the countdown and the RSVP totals, then sets the agenda beside a column of RSVP changes, attendance by event, and guests and events, with the checklist, vendors and budget cards under the agenda. Cards keep their own height instead of stretching to the tallest in a row, and the briefing's figures use the working face, whose 0 no longer reads as the letter O.

## 0.61.0

### Minor Changes

- The organiser portal keeps what each view read, per wedding, so moving between views draws at once instead of loading again. The Overview, the RSVP table, the guest and events editors, the starter checklist dialog, Settings › Co-hosts and the vendor directory reopen with no request when their data is under a minute old, and read again behind what they show after that. Settings › Profile and the invite builder still read on every visit, since they save whole objects with no version, and write what they read into the caches the Overview, the guest list and Getting started use. The change editors reuse rows read after their change head and check the head once drawn, keeping any edit made while a moved head's rows load. The RSVP table still marks each change it shows as seen. Saves, imports, reverts, re-mints and plus-one removals drop the caches they make stale; everything is still dropped when the wedding's dashboard closes.

  The local E2E seed (`CIRE_E2E_ORGANISER=1`) adds `wed_e2e_cache`, a Gold wedding with two events, one household and one unseen reply.

## 0.60.2

### Patch Changes

- A checklist row's two popovers open with nothing picked. The task-time popover
  is headed "Set task time" with nothing between the heading and its first field,
  and no field wears the focus ring until Tab reaches it; its selects keep to the
  panel's padding. The "Assign people" popover opens with nobody highlighted, so
  the organiser, listed first, no longer looks chosen and one stray Enter does
  not put them on the task. Both popovers focus their panel as they open.

  They also open smoothly: from 40% of their size, corners round, they grow to
  full size on the portal's ease-out with no overshoot, their corners squaring
  and their contents fading in as they grow, and a close or a reopening caught
  mid-way goes on from where the panel is. Opened from the keyboard, they appear
  at once. A task added on the checklist fades in where it lands.

## 0.60.1

### Patch Changes

- The four cire stylesheets stop generating `@shared/ui`'s `Dialog` classes, which no cire page draws (cire's dialogs are `Modal`), now that the shared `Dialog` carries a sticky header and a scroll-driven fade.

## 0.60.0

### Minor Changes

- The organiser portal warns a wedding's owners and editors when Cire is within 90 days of deleting its guest list three years after the wedding was created, or past that day: the wedding has an event whose date and time Cire cannot read, or no events. `GET /api/organiser/weddings` carries `guestDataBound` (state, reason, the first instant the sweep may delete, and up to three of the events it cannot date) on such a wedding for an owner or editor seat only, worked out in the list's own statement from the sweep's date test; a third statement reads the events' names only when one is warned for an unreadable date. The dashboard shows a `warn` banner before the day and a `danger` one after, with a button to the events editor, and reads the list again after each schedule save, so the banner goes as the fix lands: it shrinks and fades away, at once under reduced motion. A sweep run on 29 February takes a wedding created on the 1 March three years before only from its anniversary.

## 0.59.0

### Minor Changes

- The invite builder's Preview, below its wide layout, opens the composed invite preview with a wave instead of a modal. The default, the Gilded wave, hands a full-height frame over to the page through a View Transition cut by a feathered circle that grows from the Preview button, with the couple's gold drawn over the front, the frame's edges and a little dust; "Back to editing" runs it out again. `?preview-wave=distortion` swaps in Jakub Antalik's Distortion Waves (MIT, vendored in `@cire/waves`, its notice shipped in the bundle), which bends the form column into the preview. Both fade under reduced motion and where the browser lacks what they need; Escape goes back, and focus moves to the preview and back to the button.

## 0.58.3

### Patch Changes

- A wedding with households and no events has its guest data deleted three calendar years after the wedding was created, the bound a wedding with an event the sweep cannot date already has; until then it is kept and not counted. The sweep reaches such weddings in its one cohort query, which now reads each wedding joined to its events. A run that deletes weddings with no events logs how many at info, a count only; a wedding with no events whose creation time is not epoch seconds is kept and counted in the kept warning, whose text is now "kept weddings it cannot date". The guest, host and common privacy notices state the bound, and the hosts' notice says that removing every event from a wedding three years old deletes its guest information at the next daily run.

## 0.58.2

### Patch Changes

- Cire's legal pages say who sells the plans and how. The terms, refund policy and privacy notices name Cire as the seller, with Stripe taking the payment, and describe the Gold and Crimson plans rather than add-ons. The terms add a minimum age of 18 for organisers and vendors, a vendor section, GST-inclusive prices, an AUD 100 liability cap that never reduces a refund, and New South Wales law with its courts. The hosts' notice names Stripe for plans and for registry gifts, and says how long purchase, sale and refund records are kept. The guest notice gives a purpose and basis for the reply-change record, who sent each reply, seating and gifts. Privacy pages send requests to privacy@englishstventures.com; the terms, the refund policy, the refund email and the refund notice in the portal send everything else to hello@englishstventures.com. No notice says the pages load fonts from Google. The pricing section lists the envelope among what Crimson adds.

## 0.58.1

### Patch Changes

- A wedding with an event whose date the guest-data sweep cannot read has its guest data deleted three calendar years after the wedding was created, whatever its other events' dates; a wedding whose dates all read keeps the one-year rule. Each run logs how many weddings it deleted under this bound, a count only. The parting gift email says which rule applied and the day it counted from, the host portal's gift record names no period and links the hosts' notice, and the guest, host and common privacy notices state the new bound.

## 0.58.0

### Minor Changes

- A host can remove their Cire data and keep their Musubi account: "Remove my Cire data" in the portal's account menu. The screen lists each wedding they hold a seat on and what removal does to it, offers each wedding they alone own its download and a way to add another owner, takes an answer for each, sends them to Musubi to confirm it is them, and removes everything at once. cire-api adds `POST /api/organiser/account/removal/preview`, `POST /api/organiser/account/removal/confirmation` and `DELETE /api/organiser/account`, which runs the account erasure with a new `host` scope that keeps vendor listing claims and guest account links, ends the person's organiser sessions, and emails the owners who remain. The account deletion's open action now links the wedding's download page, which offers to add another owner. New counter `cire.account_removal.requests` and owner-notice kind `owner_left`. `@cire/ui` exports the sign-in card's frame, header and title classes beside `signInCardClass`, which the removal's done page uses. The hosts' privacy notice says a host can remove their Cire data themselves from the organiser portal's account menu. The vendor portal's surface test builds the sign-in card's frame, header and title from those classes.

## 0.57.3

### Patch Changes

- Every checkbox and radio drops `align="start"`: `@shared/ui` now sits every box on its label's first line.

## 0.57.2

### Patch Changes

- Every page download in the host portal is now one button: the download icon
  and "Download <what> CSV", the events page's outlined 28px pill, from one
  component, `CsvExportButton.tsx`. Events, the Households tab, RSVPs and the
  gift log fetch their file through it, so each one reads "Exporting <what>…"
  and is `aria-disabled` while the file is fetched, keeping the keyboard focus
  on it, and reports through a toast; the seating chart takes the same look and
  now ignores a second press while its file is fetched.

  The Households tab offers the guest list alone; its RSVP download, an
  unlabelled icon beside an identical one, is gone, and the RSVP sheet stays on
  the RSVPs tab. There the download ends the view bar's first row, where its
  words fit, and on a phone ends the search row as the bar's icon button, named
  by its hidden words.

  `@cire/ui`: the `bar` variant's doc comment lists the controls that draw it.
  `@tools/e2e`: the `cire-seating` flow clicks the RSVP download by its new name.

## 0.57.1

### Patch Changes

- In the light theme the chosen glass in every segmented strip, every chosen `glass` pill, and the invite builder's place pill and its chevron on a phone, now wear a 1px ring in readable gold at 80%, so the chosen choice stands 3.6:1 apart from its track instead of about 1.3:1. The ring is a new portal token, `--glass-ring`, which `@cire/ui`'s glass reads with the old hairline as its fallback. The dark theme keeps its hairline at 0.5px and looks the same as before.

## 0.57.0

### Minor Changes

- An owner can download a whole wedding as one ZIP: `POST /api/organiser/weddings/:weddingId/archive`, owner only, a deleted wedding answering 404, never locked by tier, ten a day per owner before the shared export limit, which it also spends. It holds every CSV the portal offers, new ones for households, vendors, the gift list, every seating plan, the wedding's settings and the invitation's words and questions, the schedule and guest list as the import reads them, and the pictures and uploaded spreadsheets the wedding holds in R2, up to 900 files and 256 MiB of them; `manifest.json` names any file a limit kept out, any that could not be read, and any CSV its row ceiling cut. Every database read finishes before the first byte, so a failed one is a 500; entries are stored with a native CRC-32 (`fflate`, `node:zlib`). cire-api also answers osn-api's account-export call, `POST /internal/account-export` (scope `account:export`): one `cire.weddings` line per seat the account's profiles hold, with the role, who gave the seat, how many other owners the wedding has, and for an owner of a live wedding the host-portal page that downloads it. New counters `cire.wedding.archive.downloads`, `cire.wedding.archive.files` and `cire.account_export.requests`.

  The host portal gains Settings › Export (`#/w/<weddingId>/settings/export`): an owner presses "Download wedding", sees how much has arrived while the archive streams, and gets the ZIP saved as `cire-wedding-<slug>.zip` only when it ends in the ZIP's end record, so an archive cut short is reported and never saved; a refusal, the download limit included, says what to do and is never retried for them. Anyone else who opens the address is told only an owner can download it and to ask one, and the delete-wedding dialog now links the page for a copy first.

## 0.56.32

### Patch Changes

- The organiser portal's Enquiries thread shows "Messaging is temporarily unavailable" when its messages cannot be read, instead of leaving the panel on its loading line. When that read fails because the session has expired, the portal sends the organiser to sign in, as the inbox already does. The local E2E seed (`CIRE_E2E_ORGANISER=1`) adds two weddings the dev profile owns: `wed_e2e_settings`, on Gold, with two households, one code already sent, and a Gold and a Crimson unlock code; and `wed_e2e_enquiries`, on Crimson, with two live directory listings, one made in the vendor portal with no vendor profile on it and one whose enquiry carries a $4,800 quote.

## 0.56.31

### Patch Changes

- Cire's dev tier gets its own Chrome origin-trial tokens: `@cire/build-tools/origin-trial` holds an `HTMLInCanvas` and a `WebMCP` token for the dev zone and its subdomains beside the production ones. The guest site sends both `HTMLInCanvas` tokens in its `Origin-Trial` header and the organiser portal's `_headers` both `WebMCP` tokens, so the envelope opening and the portal's agent tools work on the dev hosts as on production. The token test checks each token's Chrome signature and that none is third-party.

## 0.56.30

### Patch Changes

- Dependency bumps that cleared the waiting rules on 2026-11-15: `effect` and the
  `@effect/*` packages 4.1.4 (with the root overrides for `@effect/sql-d1` and
  `@effect/platform-node-shared`), `astro` 7.4.11, `@astrojs/solid-js` 7.1.5,
  `@astrojs/cloudflare` 14.4.7, `@elysiajs/openapi` 1.4.17 (escapes OpenAPI
  values in the Swagger UI and Scalar pages), `@opentelemetry/*` 2.12.1 and
  0.223.1, `jose` 6.2.17, `turbo` 2.11.11, `portless` 0.15.13, `nitro`
  3.0.261103-rc, `@solidjs/start` 2.1.0, `wrangler` 4.156.1 (with the root override of `@cloudflare/vite-plugin` raised to 1.67.0, the release that pins that Wrangler, so the tree carries one Wrangler), `oxlint` and
  `@oxlint/plugins` 1.90.0, `lucide-solid` 1.66.0, `@shadcn/lint` 0.2.3, and
  `three` and `@types/three` 0.187.0.

  Effect's tracers now leave a successful span's status Unset rather than Ok.

  `mime` stays on 4.0.7 in `@shared/infra`: Wrangler 4.156.1 still bundles 4.0.7,
  and the asset upload types every file the way that copy does.

## 0.56.29

### Patch Changes

- The command palette's reduced-motion browser test waits for the engine to end both arrivals (`getAnimations()` empty) before it reads the panel at rest, instead of a fixed two frames, which a loaded runner can outlast. It now also bounds each arrival's end, delay included, at under 1ms on the engine's clock. Test only; the palette itself is unchanged.

## 0.56.28

### Patch Changes

- The loading-placeholder browser test pins the page's clock to a week before
  its fixture's first event. The overview's agenda drops events dated before
  today, so from 15 November 2026 the fixture's fixed dates left the band empty
  and both overview cases failed on every run. Test-only; nothing shipped changes.

## 0.56.27

### Patch Changes

- The host design doc says `Modal` casts the shared contract shadow
  (`--ui-elev-2`), which cire does not map, instead of cire's `--elev-2`.

## 0.56.26

### Patch Changes

- Each cire stylesheet maps the contract's new scrim role, `--ui-scrim`, to its deep ground at 72%, so `Modal`'s backdrop paints exactly the colour it painted before `Modal` read the role. A browser case in the host portal and the guest site holds the backdrop to that colour in each theme and palette, and the vendor portal's token test holds the four stylesheets to one line.

## 0.56.25

### Patch Changes

- Four browser tests pass when Vitest runs them twice in one page (`--repeats`). The module-panel fade test holds the Seating view on a read made at each mount, since the view's chunk stays loaded for the page's life. The checklist popover's pace runs as two tests, the touch one last in its file, and the file fails any other test that runs after it. The RSVP page's tests move the pointer to the middle of the page after each test, passed or failed. The undo test's ✕ carries `data-undo-key` as every list's ✕ does, so Undo hands focus back before the toast hides, and the test now checks that it does.

## 0.56.24

### Patch Changes

- The undo-delete browser suite now checks, in one pass, that pressing Undo while it holds focus leaves no toast clock running behind it, so the next delete keeps its whole five-second window.

## 0.56.23

### Patch Changes

- The reorder settle test's reduced-motion case waits for the dropped row's shadow to finish its transition and read `none`, up to two seconds, instead of reading it one frame after the release. On a slow runner Chrome starts that 0.01ms transition a frame or more late, and the one-frame read saw the lifted shadow. The checks made in the release's own task, that no settle started, are unchanged. No component changes.

## 0.56.22

### Patch Changes

- The host and vendor account-menu browser tests wait for the menu's trigger with `findByRole` after each render instead of reading it at once, so they still find it while a Kobalte menu holds `<body>` `aria-hidden` for a frame. Test files only; nothing ships.

## 0.56.21

### Patch Changes

- The command palette fades up through the page instead of sliding in from the
  left edge: from transparent, 10px below its place and at 98.5% of its size,
  scaled from its centre, with its scrim fading in on the same clock
  (`--dur-base`, `--ease-out`). It closes at once, and appears at once under
  reduced motion. A wedding tile's hover — the gold rule, the "Open dashboard"
  ink and the arrow — now runs on `--dur-fast`, as every hover does.

## 0.56.20

### Patch Changes

- Cire's `--ease-out` is now `cubic-bezier(0.23, 1, 0.32, 1)`, the strong ease-out
  the motion skills name, and the one curve for something arriving in all four
  apps: the host and vendor portals, the guest site and the marketing site.
  Everything that already arrived on `--ease-out` — a hover, a menu, a panel, a
  disclosure, the unlock reveal's rises — moves by at most 1.1% of the distance
  from where it was.

  Each app's stylesheet also sets Tailwind's default curve to `--ease-out`, so a
  transition that names no easing runs it in place of Tailwind's
  `cubic-bezier(0.4, 0, 0.2, 1)`: the shared `Checkbox`, `RadioGroupItem`,
  `Switch` and `Meter`, the host's code-style and design picker cards, `Card`'s
  call to action, and the guest site's hero photo fade and scroll cue exit. These start much faster than before — 68% of the way a fifth
  of the way through, where Tailwind's curve had gone 13% — and end at the same
  moment; the change shows most on the hero photo's 700ms fade and the scroll
  cue's 500ms exit.

  Each app also maps the shared contract's `--ui-ease-out` onto `--ease-out`,
  so `Modal`'s rise and the tooltips', popovers' and default menus' entries now
  arrive on cire's curve too, a touch further along from about an eighth of the
  way in. Their exits do not move: a popover or menu still leaves on the
  contract's `--ui-ease-exit`, and `Modal` and the toast on `ease-in`.
  `@cire/ui`'s test stylesheet carries the same lines, and the vendor portal's
  token test holds every copy to the host's and fails if one app drops the
  mapping or maps an exit.

## 0.56.19

### Patch Changes

- A theme chosen in a portal's account menu cross-fades the whole page through a view transition, on the app's `--dur-slow` and `--ease-in-out`, instead of flipping in one frame. `@cire/ui`'s `setThemePreference` takes `{ fade: true }` for this, and the account menu is the only caller that passes it. The open menu fades with the page and stays open: a press made during the fade lands on the page's snapshot, so `createPreferences` drops a `pointerdown` on `<html>` until the fade ends rather than letting the menu read it as a press outside; the press has to be made again. A second choice or a resize mid-fade skips it without an unhandled rejection. Under reduced motion, and in a browser without `document.startViewTransition`, the theme changes at once. The command palette's theme row, a theme set at boot, and one set by the OS while on "system" still change at once.

## 0.56.18

### Patch Changes

- A checklist task's, a budget line's and a gift's ✕ can now be taken back. The
  row leaves the list at once and a toast offers Undo for five seconds; the
  delete is sent only once that toast has gone without Undo, or as the page is
  left, so Undo puts back the very row, with its holders, payments, claims and
  picture, and a second toast says so. The row lands where it stood unless the
  list was reordered while the toast was up. Several deletes stack, and each
  Undo names the row it restores. The shared helper is `src/lib/undo-delete.ts`.

  A ✕ pressed from the keyboard or by a screen reader moves focus to its Undo,
  and the toast waits while focus stays there; Undo hands focus back to the
  restored row's ✕. A delete that meets an expired session sends the organiser
  to sign in, the row still on the server.

  The undo toast arrives on the `--dur-slow` rung and the portal's ease-out
  (provisional, until the owner picks the rung by eye), and leaves at once since
  it holds a live button; every other toast keeps the package's arrival. A
  restored row fades in where it stood; under reduced motion all of it is
  immediate. A toast's action is drawn as a portal button: its label as
  written, on a pill.

  The `cire-checklist-starter` E2E flow now ends by deleting three starter
  tasks against the real API: one taken back with Undo, which never leaves
  cire's database; one whose toast runs out, which does; and one deleted as the
  page is left, whose `DELETE`, sent on `pagehide`, still lands.

## 0.56.17

### Patch Changes

- A view a module or sub-tab change mounts now fades in over the panel's held frame, on `--dur-base` with `--ease-out`, while the panel's height moves as before; so does a view taking over from its `Suspense` fallback. Only the view fades: the states a view swaps inside itself, such as the run sheet's loading row giving way to the day, arrive at once. The page's first view never fades, the invite builder (kept mounted across its four views) is never re-faded, and under reduced motion the new view arrives at once. `cire/host/DESIGN.md` §1 and §4 say so.

## 0.56.16

### Patch Changes

- A budget line's "per head" and "payments (n)" panels grow open through `Reveal`, so the lines below move down with them instead of jumping, and close at once. "payments (n)" now reports whether its panel is open (`aria-expanded`), as "per head" does. Cancel, Save and "Use a fixed amount" put keyboard focus back on the line's "per head" toggle, and deleting a payment moves it to the next payment or the label field. A long unbroken payment label or event name wraps inside its panel.

## 0.56.15

### Patch Changes

- The glass in every segmented strip glides to the chosen choice instead of bouncing past it. Its place moves on `--ease-glide`, a new spring in both portals that goes 3% past and settles, against the house spring's 8%; its width and height ease out, so it never grows past the tab it lands on. Both run on `--dur-slow`, 320ms on touch and 200ms at a desk, a little slower than before so the move can be felt. A second tap mid-move starts from where the glass is, and a reader who turned motion down still sees it jump.

## 0.56.14

### Patch Changes

- The unsaved-changes bar's browser test no longer counts frames under reduced motion. It reads the bar until the engine ends its transition, requires that transition, delay included, to take under a millisecond, and requires rest by the first frame after it ends, so a loaded CI runner that paints the start for a third frame no longer fails it. The check that no frame shows the bar partway is unchanged.

## 0.56.13

### Patch Changes

- A row dropped in any sortable list (events, run of show, gift list, checklist,
  budget, FAQ, seating's tables) now settles into its slot instead of jumping,
  and keeps the look it was dragged in until it lands, as `DESIGN.md` §4 now
  states. A browser test drags a list with a real pointer and checks the settle's
  first frame, its timing on the app's tokens and on the shared ones, its look and
  stacking, its end, the reduced-motion and cancel paths, a drag or a press that
  catches a settling row, a drag of another row mid-settle, the real budget list,
  and that a keyboard move does not animate. The seating test checks that a
  dropped guest does not settle.

## 0.56.12

### Patch Changes

- The events and guests editors' unsaved-changes bar now rises from the window's
  foot by its own height when the first edit of a run mounts it (`bar-rise`,
  `@starting-style` and a `translate` transition on `--dur-slow`), and still
  leaves at once. An icon's tooltip (`ActionTip`) that opened after a mouse
  rested on its control scales in and fades from that control's side
  (`tip-pop`, the menus' `menu-pop-in` on `--dur-base`); a keyboard open and the
  next tip in a run still show at once. Both are cut to nothing under reduced
  motion. `cire/host/DESIGN.md` §4 states both and the rungs chosen.

  Both editors now keep a control focused behind that bar clear of it: the bar
  writes its measured height as `--save-bar-h` on the editor's list, and the
  list's controls carry it as `scroll-margin-bottom`, as the invite builder's
  save bar already did. The measuring helper moves to `src/lib/save-bar.ts`,
  shared by all three bars.

## 0.56.11

### Patch Changes

- Chrome origin-trial tokens for `cireweddings.com`. Every server-rendered
  guest-site response carries the `HTMLInCanvas` token, so the invite envelope
  runs in stable Chrome without a flag; the organiser portal carries the `WebMCP`
  token on every path. `@cire/build-tools/origin-trial` holds the tokens and a
  decoder, and its tests fail within 14 days of a token's expiry. The notes that
  said Chrome 157 turns HTML-in-Canvas on now say the date is not confirmed.

## 0.56.10

### Patch Changes

- `Disclosure` grows open: the box rises from its summary row to its full height while the body fades in and drops 4px, all on the app's `--dur-slow` and `--ease-out`, and a nested one grows the box round it on the same frames. The body is clipped only while it grows. It still closes at once, opens at once under reduced motion, and opens at once with the fade alone in an engine without `interpolate-size` (Safari, Firefox). `createAutoSize` follows a disclosure growing inside its frame with no transition of its own, so a host module panel under 480px does not trail the growth and cut its own foot. The host's disclosure test and the guest site's reduced-motion test read the opening frame by frame, and a new host test reads it inside the module panel's frame.

## 0.56.9

### Patch Changes

- The cire stack's tests follow cire host serving from its Worker: the production declaration puts `host.cireweddings.com` on the `cire-host` Worker, and the guard tests read that Worker at its production host. The organiser portal's comments say the static-asset layer serves it, its Worker or its Pages project until the host moves, and name no deploy job.

## 0.56.8

### Patch Changes

- Leave `@shared/ui`'s new `orb.tsx` out of each site's Tailwind scan
  (`@source not`), since no cire page draws the orb. Each stylesheet builds the
  same CSS as before.

## 0.56.7

### Patch Changes

- `DESIGN.md` §Motion says that on touch `Modal` exits in its own 150ms, the same as the desk, rather than on a touch `--dur-*` rung, and the portal's pace browser test holds it: a closing dialog runs 150ms with a mouse and the same on touch. No app code changes.

## 0.56.6

### Patch Changes

- A paid upgrade checkout of cire's own now upgrades the wedding or is refunded
  automatically; nobody is charged for nothing. Settle trusts the session the
  purchase row holds rather than the amount: any amount Checkout charged grants,
  and a payment for any other session grants nothing and is not refunded. When a
  paid checkout cannot grant (the product names no tier, the wedding is deleted, a
  from-tier purchase finds the wedding lowered below that tier, or the wedding
  already holds the tier), the purchase moves to `refunding` and is refunded
  through Stripe (`POST /v1/refunds`, one idempotency key per purchase), recorded
  as `auto_refunded` with the refund id. A daily reconciliation (cron job 13)
  retries refused refunds, settles paid sessions whose webhook never landed, and
  hands a refund that keeps failing to a person (`refund_failed`); the platform
  endpoint handles `refund.failed`. `@cire/db` gains `refund_id` and a
  `(status, updated_at)` index on `wedding_upgrade_purchases`. The portal's
  return poll ends on an automatic refund, with the contact address from
  `@shared/legal`, and on a refund a person made.

## 0.56.5

### Patch Changes

- An editor schedule save refuses an event name, Start, End or timezone it sets to a value the spreadsheet upload would not store: a blank name, a Start or End that is not a date and time ending in a UTC offset (`Z` or `±HH:MM`) with no space around it, or a zone the Worker does not resolve. A field the save leaves as stored passes as stored, so an event saved before these checks never keeps its wedding's editors from saving; a new event is held to every check, and a Start or End the save sets holds the zone as well. A guests save holds only the name of an event it adds. The checks run at preview and again at apply, and a refused preview stores nothing. `POST /api/rsvp` refuses a body with no reply in it. The time-zone lookup cache keys on the ASCII-lower-cased name, so every casing of a zone shares one entry. The organiser portal shows a stored value these checks refuse as a warning on the event and in its drawer, without keeping Save shut, and sends Start and End as held. The end-to-end event-details flow saves around, and fixes, an event saved before these checks.

## 0.56.4

### Patch Changes

- Invite builder: the section cards show no "Shown" or "Hidden" pill beside the "Show on the invite" switch. The switch is the one visible control; the section tabs and the reason line still say when a section is hidden and why, and a visually hidden live region reads the state out to a screen reader as an edit changes it.

## 0.56.3

### Patch Changes

- Stop exporting symbols used only inside their own file, and delete declarations nothing reads. No behaviour changes.

## 0.56.2

### Patch Changes

- An owner can connect a Stripe account they already have to a wedding's gift registry, through Stripe Connect OAuth. The account question gains a third answer, "Connect a Stripe account you already have", which says that Stripe's fees come out of each gift at the account's own rates and that refunds and disputes are the couple's, in their own Stripe Dashboard. `POST …/registry/stripe/oauth` sends the owner to Stripe's authorize page with a state bound to them and the wedding. It is single-use, lasts 30 minutes and is kept only as its SHA-256 in the new `registry_stripe_oauth_states` table. `GET /api/organiser/stripe/oauth/callback` exchanges the code on the organiser session cookie, stores only the account id, and always answers a redirect to the portal with `?stripe_connect=<outcome>`.

  `registry_settings.stripe_account_type` (`express` or `standard`, NULL read as `express`) tells the two apart. A Standard account gets no onboarding link: `…/stripe/session` answers 409 `stripe_standard_account`, and the panel links its connector to their Stripe Dashboard. A completed Checkout Session on one settles only a gift that stored its id. Unmatched refunds and disputes on one are counted, not raised. An account another wedding names joins only under the reuse rules. An account cire connects and cannot use is handed back unless a wedding names it, and so is a purged wedding's. A deauthorization clears only rows that knew the account before Stripe's event.

  Off unless `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_SECRET_KEY` and `CIRE_API_ORIGIN` are all set. The E2E suite gains a Stripe stand-in and checks the connect in `cire-registry-money`.

## 0.56.1

### Patch Changes

- Drop dependencies no file imports: the direct `@vitest/browser`, which `@vitest/browser-playwright` already brings in, and `@capsizecss/metrics`, whose font metrics are copied into `global.css`. No behaviour changes.

## 0.56.0

### Minor Changes

- A couple can list a group gift — one item several households give money towards, which the couple buy themselves. Its target is soft: gifts may pass it, and nothing caps or refunds them. Guests see its name, picture and words and that it is a group gift, never its target, its total or who gave.

  - `@cire/api`: `POST /registry/items` takes `allowPartial: true` on a cash fund with a `targetMinor`, and refuses it on a gift to reserve or with no target with `400 invalid_item_fields`; an edit cannot clear a group gift's target. Every organiser read of an item carries `raised` — what a group gift has received, in the wedding's currency, and how many gifts — from the same statement as the wedding's total, and an edit learns it in its own `RETURNING`. The guest list marks a group gift `groupGift: true` among the funds. `cire.registry.item.write` counts `kind: group_gift`. The settle, fail and refund webhook writes carry the status they read in their `WHERE`, so two deliveries for one gift cannot put a received gift back to pending, close it as failed, or lower what was refunded. A settle or expiry that finds the gift already moved while attaching its session logs a warning that says so, kept apart from the error for a session another gift holds.
  - `@cire/db`: migration `20261105014325` adds two triggers that refuse `allow_partial` on anything but a cash fund with a target. The dev seed lists a group gift.
  - `@cire/host`: the gift list adds and edits group gifts. A group gift's row shows what has come in against its target, what is left, and whether the target is reached or passed; the gifts tab lists every group gift together. After the yearly sweep only the target shows. A group gift an older API saves as a plain fund is deleted at once. The settings tab names group gifts beside cash funds where it says why they do not count towards publishing, and where it says guests are offered none.
  - `@cire/invites`: the money panel marks a group gift and says the couple buy it with what comes in. A closed one is said in its own words.
  - `@tools/e2e`: the money wedding has a group gift past its target and one at it; the money flow reads both rows, adds a third through the form, edits its target, and finds all three on the gifts tab.

## 0.55.46

### Patch Changes

- An owner can give a second wedding the Stripe account they connected on another, so two weddings take their gifts through one account, and pressing "Connect an account" asks which account to use.

  - `@cire/db`: a partial index on `registry_settings.stripe_account_id` (migration `20261105010837_registry_stripe_account_idx`), for the webhook writes that update every wedding naming an account.
  - `@cire/api`: `GET …/registry/stripe/accounts` lists the accounts the caller connected on other weddings they own, by wedding name, with no account id or currency. `POST …/registry/stripe/reuse` takes a wedding id, never an account id, and gives this wedding that wedding's account in one statement, only when the caller is on record as its connector there and still owns that wedding, every owner here owns it too, and the account settles in this wedding's currency; any other source is one 404. No Stripe call. A create that loses a race to a reuse keeps the reused row's Stripe timestamp.
  - `@cire/host`: pressing "Connect an account" on a wedding with no account asks which account should take its gifts, with nothing chosen, when the owner has one on another wedding; "Use this account" stays in the portal. The delete dialog says a connected account keeps taking gifts for any other wedding that uses it.
  - `@tools/e2e`: `cire-registry-money` refuses another owner's account, shows the question on a second wedding and gives it the owner's own account.

## 0.55.45

### Patch Changes

- The RSVP replies, the households and the overview draw their loading placeholders as their own rows drawn hollow (`SkeletonOutline`), from typed samples kept beside each view: a bar per run of text, a block per boxed control, the frame and hairlines as they are. The placeholder takes the loaded rows' layout at every width, the legend and count lines draw as bars, and the households' count line draws in the view bar at 1280px. The RSVP tallies, the households' list and the overview's agenda band and first three cards each become one function the loaded view and the outline share; the status discs and the sort heads carry the outline's hints. The browser test now holds each outline's box and first bar to 2px of what lands, at 1280px and 390px, and that nothing in a busy region can be reached.

## 0.55.44

### Patch Changes

- `@cire/ui` gains `SkeletonOutline` (`@cire/ui/skeleton-outline`): a loading placeholder that is the view's own row, rendered from a typed sample and drawn hollow. Each run of words is a bar the height of its letters, one per wrapped line with a 4px corner at both ends; a boxed control, a meter or a picture, or a part marked `data-skeleton="block"`, is one block, and a button marked `data-skeleton="text"` (`CardCtaButton` now carries it) draws its words; a glyph is a small block; frames, hairlines and grounds stay as they are. Everything it draws is the ink at 10% and pulses on the loaders' timing. It moves each run of words into an inline span once and lets CSS draw the rest, so nothing is measured. The guest site, the marketing site and the vendor portal leave it out of their Tailwind scan. The host's `DESIGN.md` records the look (§4, Hollow rows; §7).

## 0.55.43

### Patch Changes

- Cire's own links reach each page of its sites in one request. The marketing site's footer, privacy row and legal pages, the guest site's privacy and terms links, the portals' sign-in redirects and the claim page, and cire-api's vendor claim email and sign-in failure landings all name the page with its trailing slash (`/privacy/`, `/login/`, `/claim/?token=…`), the address the sites serve it at, rather than the slash-less address that Cloudflare's asset server redirects. A check after the build fails on any such link that drops the slash.

## 0.55.42

### Patch Changes

- Cire screens drop the small-caps eyebrow over a heading that the module, the
  tab, the top bar or the heading itself already names. "Settings" over
  "Wedding profile", "Guest list" over the Households tab, "Enquiries" over the
  vendor inbox, "See it live" over the marketing demo and seventeen more are gone,
  and `SectionIntro` draws no eyebrow. An eyebrow stays where it carries
  something the screen lacks: the upgrade dialog's tier, a locked module's
  "Included with Gold", the sign-in pages' portal name, the marketing hero's
  "Digital wedding invitations". A wedding tile prints its slug, the guest
  link's path, under the name rather than over it, as the wedding switcher
  does.

  The invite builder's envelope picker now draws its cards and its label as the
  design picker does: both take their cards from `pickerCardClass` (the card at
  its small step, chosen and half-chosen as a block pressed to choose), and the
  envelope group's head is a muted `Eyebrow`. An unchosen design or envelope
  card goes halfway to chosen only while the pointer is on a radio a press
  would choose, never over its padding, its preview link or a locked choice.

## 0.55.41

### Patch Changes

- The organiser and vendor portal Workers serve the portal's own page at a path no file answers, as their Pages projects do, so the enquiry emails' `/vendors/enquiries/<id>` links open the organiser portal; the marketing site still answers such a path 404. Both portals send `Cache-Control: no-store` on every page, wherever it is served, and keep the year-long cache on their hashed bundles alone.

## 0.55.40

### Patch Changes

- When the guest cap refuses a change while it is writing, the organiser portal drops the preview that can no longer apply, says some of the change may already be saved, and reads the guest list again, instead of offering the same Apply until it answers 409.

  - `@cire/host`: on an apply's 402 with `reason: "head_moved"`, the spreadsheet import drops its preview and its cached events, guests and households, and keeps the sheet chosen for Preview; the guests editor closes its preview, drops its cached guests and households, marks the draft stale and offers **Reload and keep my edits**. Both show the capacity message, now with a sentence that part of the change may be saved. The guests editor shows that message on any 402 rather than `payment_required`, and keeps the preview open when nothing was written. The spreadsheet import also drops its preview on every apply 409 but `change_in_progress`, since none of those previews can apply again, and drops its cached rows on a 409 `head_moved`.
  - `@cire/api`: a comment on the apply route's guest-cap refusal says what the portal does with the reason. No behaviour change.

## 0.55.39

### Patch Changes

- The portals speak one pill language. Every bar's action is 28px and every button beside a form field 34px through `Button` itself, with no height class at a call site. A filter rests on the glass track's look, led by a magnifier, and shows its strong edge under the pointer and with focus. A scheme preset, the preview's Desktop and Phone and a crop's shape wear the strip's glass; a code-style card and a design card take the chosen answer's gold edge and ring. Every icon button that stands alone in the chrome — the reply key, the downloads, Add household's icon form, the getting-started guide's Dismiss — and ⌘K is `Button`'s `bar`: under the pointer its ground lifts to the surface at 60% in the body ink with a gold edge, and the open reply key stands on the raised surface. The module drawer's own × is borderless, as the event drawer's is, since it belongs to the frame it closes. The RSVPs page draws no "Replies at a glance" intro: a hidden heading names the view, and its download sits in the bar after the reply key. Every floating panel — every menu, popover and the command palette — sits on the raised surface, lit by the inner lip, on the floating shadow. The run sheet's days and the seating groups lead with muted eyebrows and Security's heading is light. ⌘K is a 36px pill with a 16px magnifier, the empty wedding slot a dashed tile in the grid beside the list of weddings rather than one of them, and both Preview buttons the portals' outline. The vendor directory no longer draws its closed listing dialog as an empty box over its filters. A reply's question mark sits in the middle of its circle. Every colour change names its properties. On the guest site the RSVP sheet's Cancel and Save stand at the answer pair's height, and the closed gift page says its way back once.

## 0.55.38

### Patch Changes

- A ticked dietary pill now wears the answer pair's chosen look: a gold edge, the word in readable gold and a 2px ring, with no wash, where before it carried a fill no stylesheet defined and showed only its edge. Under the pointer an unticked pill goes halfway, a hover runs on the fast step with the house curve and a tick on the base step, and its focus is the house outline 2px off its edge, with room in the phone's scrolling track so neither the ring nor the outline is cut, and that track opens at its start, its first band's label in view, rather than snapping past it. A band's label and the organiser's trigger words take the secondary ink, which they asked for under a name the contract never had, and the trigger takes `Button`'s 34px `form` size.

## 0.55.37

### Patch Changes

- A segmented strip's hover now comes and goes on the fast step with the arriving curve, while a choice being made still arrives on the base step with the in-out curve, the glass's own: one motion rule for every chosen change and every hover in the portals. The glass's look moves to its own module, `@cire/ui/lib/glass` (`GLASS_FILL`), which the invite builder's phone pill reads; the guest site and the marketing site leave it out of their stylesheets, as they leave out the strip, and a test on each holds that.

## 0.55.36

### Patch Changes

- `Button` draws the portals' one pill language. The host and vendor portals set two tokens the guest site and the marketing site leave unset: `--pill-ground`, the glass track's ground (the surface at 30%), which every boxed pill but `primary` now sits on, as do the account trigger and a file input's button; and `--pill-sm-height`, which makes a small pill 28px, level with the strips and filters beside it, while the guest site's small buttons keep their 31px. A new `form` size is the 34px form-field height with md's type; `icon` is a 28px circle. A new `glass` variant is the portals' one of several: the track's look at rest, a strip choice's halfway hover, and the strip's glass in readable gold at medium weight when chosen, the rest at normal weight with each word's width held, so the choice is marked by more than colour. `choice` and `glass` now hover on the fast step and choose on the base step, and an open `quiet` button holds its hover look. A new `bar` variant is the portals' bar icon button: `quiet`'s rest; under the pointer the ground lifts to the surface at 60%, in the body ink with a gold edge; while what it opens is open, the raised surface in the body ink, which the pointer does not move. The RSVP page's reply key is `bar` at `icon`, and `round` no longer changes while a popover is open, since nothing it draws opens one. A `glass` pill whose content is more than a word builds that content once. The RSVP table's loading rows follow the shorter row.

## 0.55.35

### Patch Changes

- Every word and number the portals drew in metal gold, faded gold or the faint ink now reads at 4.5:1 in both themes: the RSVP tally's "Attending", a design card's "Current" and "Locked", the overview's figures, the getting-started guide's count and step numbers, the import's step numbers, a co-host's handle, the history's "Applied", the event and diff headings, the invite builder's status and slider values, the budget's "paid", the re-mint style, "Recording for" a guest, and a wedding tile's hover take the readable gold; the command palette's group label is a muted eyebrow, its Esc key, hints and placeholder the secondary ink, as are the seating and upgrade notes and a locked module's name. A card's "go to" line keeps its readable gold under the pointer, and the vendor's required asterisk reads too.

## 0.55.34

### Patch Changes

- The host portal's eleven loading placeholders are `@cire/ui`'s `Skeleton`: each in the corner and fill of what it stands in for, at the height and spacing of the content that replaces it (event cards 232px, household cards 232px 24px apart, co-host rows 68px 8px apart, the overview's band and cards, a table's head and rows a hairline apart), pulsing on the motion tokens; a count or legend line over a list is held as empty room, and so are a section intro's actions (`SectionIntro`'s `holdActions`), so the first placeholder stands where the first item lands at 1280px and on a phone. The region that holds them is `aria-busy` while it loads, never a form, a heading, a live region or a control. While the RSVP replies load, the view bar keeps its divider before the event strip's placeholder and, on a phone, a second line for the reply chips, so it is the same height before and after.

## 0.55.33

### Patch Changes

- Both portals draw an enquiry thread with `@cire/ui`'s `MessageThread`: oldest first in timed segments, a phone tap for a message's time, a right-click or Shift+F10 for its info, and a one-line reply box whose send button appears once there is something to send. The guest site and the marketing site end on `@cire/ui`'s footer — the couple's names or the Cire logotype, the legal links in sentence case, the build's version on both — and render their legal pages through `@cire/ui`'s legal layout; the marketing build receives `PUBLIC_BUILD_SHA`. Both portals' account menus end on the build's version, and their deploy builds receive `PUBLIC_BUILD_SHA` too. The portals take their auto-size, theme and haptics helpers from `@cire/ui/lib/*` with their own storage keys, and reach `web-haptics` only through `@cire/ui`.

## 0.55.32

### Patch Changes

- Both portals draw `@cire/ui`'s parts for their chrome: the top bar's wordmark and its boot-bar copy, which now land in the same place; one sign-in page, "Cire · Host portal" and "Cire · Vendor portal" over a roman heading and the opaque card, which shows "Connecting to musubi…" after the press and resumes on the page a sign-in bounced someone off; and one avatar for the faces on a task, both account triggers and the guest site's account card. A declined or failed sign-in on a portal now lands on that portal's sign-in page with its notice, and a sign-out goes to a plain sign-in page.

## 0.55.31

### Patch Changes

- Every portal menu is the shared `DropdownMenu` on its accent look — the account menus, the wedding switcher, the seat menu and the household menu — with radio theme rows, the shared switch on the haptics row and muted eyebrow labels; the guest site's link menu takes the shared touch rows. Every segmented control is `@cire/ui`'s glass `SegmentedTabs`: a module's views, the Edit modes, the RSVP page's events and the vendor portal's views. The invite builder becomes four views in the module's strip — Template, Style, Content and Codes — with Content's sections a second strip in the view bar, and on a phone one glass pill and a menu of every place; the invite message moves into Codes, which editors now open, and a move between the views keeps the draft without asking. The RSVP page's reply filter is one more glass strip of radios — All and each reply with its mark and count, a reply staying chosen until All clears it — whose replies show as their marks on a phone. The vendor portal declares the spring and no longer depends on Kobalte directly. An invite builder whose read fails says so in place of the builder, and a reload that fails after an upload keeps the builder and says so beside the save button.

## 0.55.30

### Patch Changes

- Every cire checkbox and radio but the radio cards and the gift panel's hidden choice radios is `@shared/ui`'s `Checkbox` or `RadioGroup` drawing the browser's own box: labels in body ink — consent statements included — 8px from the box, radios 16px apart in a row and 8px in a column, a consent's note under it and the privacy choices' summaries inside their labels. The run-time radios lose their brand ink, the organiser's email attestation sits in the accent `Notice`, and the gift list's visibility radios are one group named once.

  Every portal form field takes the shared `form` or `form-compact` size and every filter `sm`, so `FORM_FIELD_CLASS` and `FILTER_FIELD_CLASS` are gone; the date picker's trigger is the shared field box at `form`, with its edge and focus; the read-only date and invite link are read-only `Input`s at `form`, in full ink and named by their labels; and the dietary picker's trigger is 34px too. The guest site's and the demo's twelve text fields are the shared ink fill at the touch size: 46px with 16px type on a phone, 44px from 640px, the code in centred capitals and the gift amount centred. The four file pickers are `FileInput`, the invite picture's named and its row's buttons 34px; the guest and marketing sites leave its rules out of their CSS.

## 0.55.29

### Patch Changes

- `@cire/ui` gains `FileInput` (`@cire/ui/file-input`): a native file input whose button is `Button`'s `quiet` pill at `md` and the 34px form-field height, the file name in body ink beside it, the house focus outline on the input and the whole picker at 40% when disabled. The button's classes are `FILE_BUTTON`, beside the component, held to `quiet` and `md` through `button.tsx`'s new `buttonLook`, so a site with no picker can leave the file out of its Tailwind sources. The host's `DESIGN.md` lists it; its four pickers move onto it with the stack's feature pull request.

## 0.55.28

### Patch Changes

- The host's `DESIGN.md`, the form-field modules' comments and a browser test's comments say the shared `Select` has a height of its own; no screen changes.

## 0.55.27

### Patch Changes

- The host and vendor `DESIGN.md` describe `@shared/ui`'s `Checkbox` and `RadioGroup` as native parts that draw the portal's box with `box="native"`; no screen changes.

## 0.55.26

### Patch Changes

- `Button variant="choice"` stays legible while locked: with `aria-disabled` it keeps its look and only stops answering the pointer, where every other variant still fades to 40% (`disabled` still fades a choice too). The chosen option wears a 2px accent ring. Under the pointer an unchosen choice goes halfway to chosen — its edge and ink a mix of rest and chosen and a 1px 30% accent ring, so chosen and hovered differ by the ring's width and not by gold alone — and its colours and ring move on `--dur-base`. The hover is gated on the option being neither chosen nor locked and keeps zero specificity, so a chosen radio keeps its ring and a caller's plain class still wins.

  `Button variant="outline"` answers the pointer with its edge alone: the edge turns full gold, nothing fills, and its gold word keeps 4.5:1 or more on the page, every card fill and the raised surface in both themes. The host's `DESIGN.md` says so.

## 0.55.25

### Patch Changes

- Cire's buttons and links take `@cire/ui`'s parts. A link inside a sentence is `proseLinkClass`: underlined at rest, in the readable gold or, for a way round to another screen, the muted ink; the invite message's links to other screens are links with real addresses, and every link that opens a new tab says so in hidden words. A link that stands alone is a pill: in the organiser portal `LinkPill`, 28px, with a mark for a website, Instagram, a map or Pinterest that becomes a 28px circle in a narrow row and names itself in a title under the pointer, hidden words naming whose place it is (an event's Maps and Pinterest name the event), and a spoken "opens in a new tab"; on the guest site an `outline` pill at the 44px floor. The RSVP table's reply key and the guest sheet's close × are `Button` `round` discs. The guest sheet's Attending and Not attending, and the marketing demo's, are `Button` `choice`: the chosen answer wears a 2px gold ring, a locked pair keeps its look while a reply saves, and the pair stacks in a narrow box.

## 0.55.24

### Patch Changes

- `Button` gains `variant="round"`: a glyph on the opaque surface disc with no edge, muted ink that brightens on hover while the fill stays, the raised surface while the popover it opens is showing (`aria-expanded`), and the pill corner at every size. Its sizes are 28px (`sm`), 32px (`md`, `icon`, `swatch`) and 44px (`lg`, the glyph on the large text step). The host's `DESIGN.md` names it. Written `variant="round"` or `size="icon"`, a `Button` must now carry `aria-label` or `aria-labelledby`: the type refuses one with neither.

## 0.55.23

### Patch Changes

- `proseLinkClass({ tone })` in `@cire/ui/button`: the classes for a link set inside a sentence. Inline, so it wraps with its sentence; underlined at rest at a 2px offset; no type size or weight of its own; `Button`'s focus ring; two inks, `accent` (readable gold, the default) and `muted` (the secondary ink, brightening on hover). `@cire/ui` gains a browser test tier (`bun run --cwd cire/ui test:browser`, Chromium), against a stand-in stylesheet that maps cire's two ramps. The host's `DESIGN.md` names it beside `Button`.

## 0.55.22

### Patch Changes

- Cire's error lines, standing notes, badges, tags and run-sheet flags are drawn by the shared parts. Every hand-written error line is an inline danger `Notice` with a circled icon and the word "Error" read before it; on the Classic invite's centred column a one-line error stays centred and a longer one runs from the form's start. An error line about one field — a refused claim code, a missing first name, an address the server refused, an unticked consent box, a missing price — is named by that field, which is marked invalid while the line is about it; in the portal that turns the price box's border red. The palette's notes, the RSVP sheet's closed and preview notes and the sign-in and demo preview notes are small `Notice` boxes, and the palette's contrast warning is a warning. Every gold note a guest sees sits on the plain surface: the preview notes, and the gift page's payment, signed-out and "You reserved" notes, now `Notice` accent notes with no fill; the plus-one, email and musubi boxes keep their gold rule and drop their fill; the account's initial, the chosen RSVP answer, the chosen gift amount and fund, and a legal page's placeholder drop theirs too. "You reserved" breaks a long name instead of running out of its card. The bordered pills — the top bar's and a co-host's role, "Connected", "New", an invite section's state, "Applies immediately", a seated guest's reply, "RSVPs closed" — are outlined `Chip` pills; the category and status tags are `Chip` tags, a gift that has ended ("No longer coming", "Refunded") outlined in red; the run sheet's flags are `Chip` tags. The role badges explain themselves on hover instead of through a `title`. The vendor portal's design notes say so. In the light theme the portals' error red is a step darker (`oklch(46% 0.15 25)`), so an error box or line reads at least 4.5:1 on every ground they set one on, a card's sunk well included; the dark theme keeps its red.

## 0.55.21

### Patch Changes

- `@cire/ui/note` is new: `Note`, cire's standing note — `@shared/ui` `Notice`'s accent tone led by a ✦ drawn in the tone's readable gold, with "Note" read in its place, at `Notice`'s sizes (`sm` unless asked). No screen uses it yet: it is placed only where the owner asks for one.

  The host portal's design system (`DESIGN.md` §7) lists the part.

## 0.55.20

### Patch Changes

- A browser test holds every `Notice` tone but `danger`, and `@cire/ui`'s `Note`, to 4.5:1 at each size on the page, a card's three fills, the raised surface and the run sheet's coming-up row, in both themes.

## 0.55.19

### Patch Changes

- A browser test holds every `Chip` tone, variant and treatment to 4.5:1 on the page, a card and the run sheet's coming-up row in both themes, and `DESIGN.md` describes the chip's variants and treatments.

## 0.55.18

### Patch Changes

- `DESIGN.md` describes `Notice`'s sizes, its accent tone, its circled icons and a box with no fill.

## 0.55.17

### Patch Changes

- Cire's cards, small-caps labels and disclosures now come from three `@cire/ui` parts in all four apps. Twenty-eight hand-drawn cards take a padding step, a fill and a tone from `cardClass`; the portal's filter bars and add forms share one class. Sixty hand-written labels and `CardEyebrow`'s eleven calls render `Eyebrow`, at one letter-spacing (0.16em) in the readable gold, or the secondary ink where they were the dim gold; the marketing site's own eyebrow rule goes. The seven hand-written `<details>` render `Disclosure`: change history, the import guide and its tips, the invite builder's two field disclosures and "Arrange tables" in the host portal, the guest FAQ and the marketing FAQ. The host and guest stylesheets drop their `details-in` keyframe. `CardEyebrow` is removed from `@cire/ui`.

  Changes a reader will see: labels move to the one letter-spacing and the readable gold; the getting-started guide loses its gradient for the accent rule; the import tips lose their gold tint; disclosures take the sunk fill and a turning marker; the FAQs' `+` takes the question's size; the marketing FAQ's question takes the site's focus ring. The getting-started steps now wrap inside their tiles rather than running over the next one.

## 0.55.16

### Patch Changes

- `@cire/ui/eyebrow` is new: `Eyebrow` and `eyebrowClass`, the small-caps label that leads a section, a card or a group of fields, at one size and one letter-spacing (0.16em) in two tones — `accent` in readable gold, the default, and `muted` in the secondary ink. It sets no weight, so on a guest's invite it follows the couple's body weight. `as` renders it as `p`, `span`, `h2`, `h3`, `legend` or `dt`. No screen uses it yet; the apps' hand-written labels move onto it in a later change.

  The host portal's design system (`DESIGN.md` §7) lists the part.

## 0.55.15

### Patch Changes

- `@cire/ui/disclosure` is new: `Disclosure`, a native `<details>` with a summary row, a marker that turns as it opens, and the opening fade, in two tones. `card` (the default) takes Card's box with the well fill and a leading `›` that turns a quarter; `nested` gives one set inside another box the small corner. `rule` draws a hairline under the row and a trailing `+` that turns into ×, for an FAQ. The marker is the readable gold and turns only with its own disclosure. The body fades in as it opens and closes at once, and does not fade for a reader who asked for less motion. `open`, `onToggle` and `onSummaryClick` cover a disclosure that opens itself and one that counts the reader's touch. `@cire/ui/card` gains `cardBoxClass`, a card's box without its padding. No screen uses the part yet; the apps' hand-written disclosures move onto it in a later change.

  The host portal's design system (`DESIGN.md` §4 and §7) describes the part, and the host's browser tests check its fade, turns, ink and insets.

## 0.55.14

### Patch Changes

- `Card` and `cardClass` take a padding step, a fill and a `danger` tone, so a card that needs more room or no ground can ask for one instead of being drawn by hand.

  - `padding`: `sm` (16px), `md` (20px, the default), `lg` (24px) and `xl` (32px).
  - `fill`: `wash` (the surface at 30%, the default), `well` (the sunk surface), `opaque` (the surface) and `none`.
  - `tone`: `default`, `accent` and `danger`, which changes the border alone.

  Called with no options, both draw the card they drew before, so no screen changes here. `interactive` stays on `cardClass` alone and goes only with the wash fill and a tone other than `danger`; the type refuses the rest. The interactive card's fallback duration, used only where an app declares no motion ladder, is 100ms like every other part's.

  The dietary pills and `Reveal` take their durations from the app's motion ladder (`--dur-fast` for a pill's colours, `--dur-base` for a block opening) instead of a fixed 200ms, so both follow the shorter ladder under a mouse or trackpad. A pill fades only its colours.

  The host portal's design system (`DESIGN.md` §7) describes the new options.

## 0.55.13

### Patch Changes

- Every cire surface takes the softer shapes: action buttons are pills with sentence-case labels, text fields and tiles have 14px corners, cards and centred dialogs 16px, popovers, menus, tooltips and toasts 10px, and small marks 6px or 2px. The four app stylesheets map one radius scale and one motion ladder, and a test holds them equal.

  - `@cire/host`, `@cire/vendor`, `@cire/invites`, `@cire/landing`: each stylesheet maps the `control`, `field` and `lg` radius roles (pill, 14px, 16px) and raises `sm` to 6px and `md` to 10px. The guest site and the marketing site gain the host's `--dur-*` ladder, its `pointer: fine` block and its easings. Hand-written corners move onto the roles, raw buttons that match a `Button` variant become one, uppercase button and link labels become sentence case, and literal UI durations move onto `--dur-*`. Invitation designs' frames soften with the rest; their type, ornament and colour are unchanged.
  - `@cire/invites`: "Event details", "Open invitation" and "Enter your code" are sentence case in the source, and the tests and flows that find them by name moved with them.
  - `@cire/vendor`: a browser test project, a dashboard screenshot test, and a test that the four cire stylesheets carry the same radius scale, motion ladder and unchecked-checkbox rule; `turbo.json` re-runs it when another app's stylesheet changes. `DESIGN.md` names where `Chip`, `Checkbox` and `Loading` live now.
  - `@cire/host`, `@cire/vendor`, `@cire/invites`, `@cire/landing`: a control that takes focus fades only its text, background, border and underline colours on hover, so its focus ring shows the moment focus lands rather than fading in.
  - `@cire/host`: `DESIGN.md` §4 states the radius roles, every small step that remains, and that a colour hover on a focusable control names its properties rather than `transition-colors`; §7 names `Button`'s sixteen variants by group and their corner rule.
  - `@cire/host`: every form field is 34px, whatever its size — the forms and modals, the event drawer, the guest editor's cells, the budget, the registry, the co-host form and the vendor list — so its 14px corner leaves a straight side, and a boxed button in a row with one is 34px too: Add item, Add payment, Add guest, Delete household, Add host and the like. A filter — the guest-list and RSVP search boxes, the RSVP sort select, and now the vendor directory's Category, Keyword and Location and the seating chart's Event select — is 28px with round ends, and so are the buttons beside one: Add household, Clear filters, Print and Download seating CSV.
  - `@cire/vendor`: every form field in the listing editor and the enquiry thread's quote form is 34px, the host portal's one form-field height, and the dashboard's browser test measures each.
  - `@cire/host`, `@cire/vendor`, `@cire/invites`, `@cire/landing`: an unchecked checkbox or radio sits on its surface — no fill, a strong hairline edge, the native box's size — and a checked one keeps the browser's own fill and tick. In the host portal and on the guest site no box carries an accent colour any more, so every ticked one is the browser's blue, and a test in each fails on one that does.
  - `@cire/landing`: the hero and closing calls to action are pills with sentence-case labels.
  - `@cire/invites`, `@cire/landing`: the favicon fills the page background colour, and a test holds it to `--color-bg`.
  - `@cire/api`: the daily RSVP summary's stop page draws its button as a pill.
  - `@cire/host`, `@cire/vendor`, `@cire/invites`, `@cire/landing`: markup that duplicated a shared part uses it — `Loading`, `Notice`, `Select`, `Textarea`, `cardClass` and `Chip` in the host portal — and values that bypassed the tokens read them: line heights, type sizes, focus rings, durations and the display face. Display lines take `leading-ui-none`, so descenders draw whole.
  - `@tools/e2e`: a `cire-soft-shapes` flow measures the corners on the host guest list, guest editor and RSVP table and on both invitation designs and their RSVP sheet, at phone and desktop widths in light and dark, and keeps the screenshots. It checks the search boxes and the RSVP sort select are 28px filters with round ends, the guest editor's fields, Delete household and Add guest 34px, and Add household 28px. The organiser sign-in cap rises from six to seven.

## 0.55.12

### Patch Changes

- - `@cire/vendor`: the account avatar image is requested with no `Referer`.
  - `@cire/host`: the account avatar image in the top bar is requested with no `Referer`, as a co-host's face already is.
  - `@cire/invites`: the guest site's account avatar is drawn only from an `https:` URL; any other URL draws the initial.

## 0.55.11

### Patch Changes

- Once a wedding's Stripe account is connected, only the owner who connected it can open its onboarding links; the wedding's other owners see its status.

  - `@cire/db`: `registry_settings.stripe_connected_by_osn_profile_id`, the OSN profile of the owner who connected the account (migration `20261104040827_registry_stripe_connected_by`, an added column with no back-fill).
  - `@cire/api`: `POST …/registry/stripe/session` records the owner who connects a wedding's first account, in the write that fills `stripe_account_id`, and answers any other owner 403 `stripe_connector_only` before it calls Stripe — including an owner whose connect lost to another's, and every owner of an account with nobody on record. An account a losing connect minted is logged by id. `POST …/registry/stripe/refresh` stays open to every owner. Stripe deauthorizing the account clears the connector with the id. The registry settings carry `stripeConnectedByOsnProfileId` to owners only (`GET /registry`, `PUT /registry/settings` and its refusals); an editor or a viewer gets `null`. The guest gate does not read the column.
  - `@cire/host`: the Money gifts panel offers "Continue on Stripe" only to the owner who connected the account; another owner sees the status, worded as the account of the person who connected it, the button disabled with a note that only that person can continue it, and can still check again. A refusal from a page loaded before someone else connected the account switches the panel to that view.
  - `@tools/e2e`: `cire-registry-money` signs in as an owner of a wedding whose other owner connected its account, and checks the status-only panel, the 403 from the onboarding route and the unchanged row.

## 0.55.10

### Patch Changes

- cire-api sells a plan tier only where the platform webhook can grant it: the upgrade routes mount only with both `STRIPE_SECRET_KEY` and a non-blank `STRIPE_PLATFORM_WEBHOOK_SECRET`, and with the key and a Price id but no platform secret the Worker logs `upgrades disabled: STRIPE_SECRET_KEY is set without STRIPE_PLATFORM_WEBHOOK_SECRET` once when it builds the app. On a deployed tier, a platform secret equal to `STRIPE_WEBHOOK_SECRET` mounts no upgrade route either, and logs `upgrades disabled: STRIPE_PLATFORM_WEBHOOK_SECRET is the same value as STRIPE_WEBHOOK_SECRET`. The portal already reads the missing routes as nothing for sale; its comments now say so. The E2E stack carries a placeholder Gold Price, and the checklist flow presses a locked module's Upgrade to find nothing for sale.

## 0.55.9

### Patch Changes

- The organiser portal says guests can give money, and counts a cash fund towards publishing, only where the guest list really offers money — including when the couple's Stripe account pays out in a currency other than the wedding's, or has not said which.

  - `@cire/api`: the registry settings carry `moneyGiftsBlockedBy`, `null` when the guest list offers money and cash funds, otherwise the first reason it does not: `payments_unavailable`, `stripe_not_ready`, `stripe_currency_unknown`, `currency_mismatch` or `cash_gifts_off`. One function decides it for the guest list, a fund's picture and the contribute route alike. `GET /registry`, `PUT /registry/settings` (its answer, an empty save, the `settings_changed` refusal and the three money refusals, which now carry the settings too) and `POST …/registry/stripe/refresh` send it; the refresh answers from the row its write returned. A member who cannot edit is sent `cash_gifts_off` or `not_offered` in place of the two currency reasons, and the settlement currency itself is in no response.
  - `@cire/host`: the gift list's hidden-funds notice and the publish notice name that reason, the currency included; the Money gifts panel says when the payout currency keeps guests from giving; "Check again" calls an account ready only when its currency lets guests give; an owner whose Stripe has not named its payout currency gets the one live Stripe read on load; a refused money save shows the reason its refusal carries; and saving the wedding in a new currency re-reads the gift list.
  - `@tools/e2e`: `cire-registry-money` checks the registry read names `payments_unavailable` on the stack's site, which takes no money gifts.

## 0.55.8

### Patch Changes

- A guest whose couple chose an envelope opens the invite from it. On a first
  visit in a browser with HTML-in-Canvas (Chrome, on production through an
  origin trial), the page waits
  behind a Three.js envelope sealed with wax; a tap fires a haptic, breaks the
  seal one of three ways (split, peel, crumble), and the card, drawn live from the
  invite's own hero, slides out and grows until it is the hero, where the page
  takes over. Further taps speed it up. A second visit goes straight to the hero,
  and "Open the envelope again" above the footer plays it again. Other browsers,
  reduced motion, a `?code=` link and any failure show the invite as it is.

  - `@cire/envelope` gains `./boot` (the head boot script and stylesheet, the seen
    flag, the server's key), `./hero` (the card's inputs, readied while the scene
    downloads: the hero image as a `blob:` copy and the display font) and
    `./scene` (the scene, the card texture, the tap timeline and a placeholder
    wax seal behind `buildSeal`), with `three` and `web-haptics`. While the page
    is covered, everything under it is inert to the keyboard; when the cover
    goes, focus moves to the hero.
  - `@cire/invites` renders the key and boot script in both design packs, loads
    the scene and the consent store only for a sealed page, waits for the
    consent answer, bounds readiness (3 s), the hero's backdrop (1.5 s) and the
    opening (6 s), and fails the build if the scene reaches `dist/server`. On a
    page with an envelope the hero image loads in anonymous CORS mode, crop
    layers included, so it is downloaded once. On every invite, a hero image
    that fails before the page hydrates now drops to the gradient instead of
    leaving a hidden image over it.
  - `@cire/ui` lists the seen flag in the guest notice as strictly necessary
    storage ("Your opened envelope"), and the notice's date moves to
    2 November 2026.
  - `@cire/host`: the envelope picker's note says who sees the envelope.
  - `@cire/api`: the E2E seed gives the envelope wedding a hero image with both
    crops, and adds a plain-hero envelope wedding in the gala pack and a wedding
    with none.
  - `@tools/e2e`: the `cire-invite-envelope` flow, and an `envelope` fixture
    option, off by default, that takes HTML-in-Canvas away from every other flow.

## 0.55.7

### Patch Changes

- Move `playwright` from 1.62.1 to 1.64.1 in `@cire/host` and `@cire/invites`,
  and `@playwright/test` from 1.62.1 to 1.64.1 in `@tools/e2e`. The browser-test
  tier and the E2E suite both drive Chromium 156.0.8078.4 (revision 1248).

  Chromium 156 serialises a one-value `background-size` with its implied `auto`
  height, so the `InviteClosing` crop-layer browser test accepts `200%` or
  `200% auto`, and still fails on a second length.

  The `InviteHeader` scroll-cue browser tests scroll only after the resize has
  landed and two frames have drawn the mounted hero. Scrolled straight after the
  mount, the page moved with no `scroll` event, and the gala first-scroll test
  failed in most full runs of the tier on Chromium 156.

  `bun run check:playwright-pins` runs in CI and fails on a `playwright`,
  `@playwright/test`, `vitest` or `@vitest/*` specifier that is not an exact
  version or differs from the rest of its group.

## 0.55.6

### Patch Changes

- Invite builder: the design picker's locked, preview and note text use readable ink, the picker stays reachable by keyboard when the saved design is not in this build, and a control focused near the foot of the page scrolls clear of the sticky save bar.

## 0.55.5

### Patch Changes

- Organisers can choose their wedding's envelope in the invite builder. An envelope picker sits under the design cards: "None" by default, or the Wax seal, saved at once. Every envelope is premium, so a wedding without Crimson or the `premium_templates` entitlement sees the Wax seal locked, and a stored envelope the wedding may not use shows as switched off. The picker stays hidden on an API older than envelopes. While an envelope is chosen, a note says when the hero is switched off or empty, since the envelope opens onto it. Guests do not see envelopes yet. "Preview invite" now adds `envelope=1` to the preview address. The E2E stack gives the holders wedding a comped `premium_templates` row, and the `cire-checklist-holders` flow picks the Wax seal, reloads to see it held, and sets None again.

## 0.55.4

### Patch Changes

- Move `solid-js` from 1.9.15 to 1.9.18. The module shell test's stand-in for
  the organiser app now writes the module and its sub in one batch, as the app's
  single route write does. Unbatched, the shell briefly rendered the new module
  on the old sub, and with 1.9.18's `lazy()` keeping the builder loaded that
  stop mounted it synchronously.

## 0.55.3

### Patch Changes

- Dependency bumps within the caution window: `astro` 7.4.4, `@astrojs/solid-js`
  7.1.0, `@astrojs/cloudflare` 14.4.3, `motion` 13.5.1, `cropperjs` 2.3.1,
  `lucide-solid` 1.59.0, `effect` 4.0.7, `jose` 6.2.14, `oxlint` and
  `@oxlint/plugins` 1.88.0, `oxfmt` 0.73.0,
  `lefthook` 2.2.2, `turbo` 2.11.9, `bun-types` 1.4.4, `portless` 0.15.12,
  `@opentelemetry/*` 0.223.0 and 2.12.0, `vitest` and the `@vitest/*` packages
  5.0.5. `@shadcn/lint` stays on 0.1.0: 0.2.3 flags the `AccountMenu` trigger
  classes in `musubi/social`.

  `cropperjs` 2.3.1 adds a named `Cropper` export beside the default, so
  `ImageCropModal` imports the named one.

  `bun-types` 1.4.4 widens `Subprocess.signalCode` to `number | Signals | null`.
  The dev-urls test now normalises the signal to a string before comparing.

  `solid-js` stays on 1.9.15: 1.9.18 changes effect timing that two component
  suites assume (the URL fragment write and a list count).

## 0.55.2

### Patch Changes

- The host Checklist no longer draws a line across the top of its panel: the starter checklist's closed preview dialog lays out nothing (the fix is in `@shared/ui`'s `Modal`). The same fix stops the vendor directory's listing dialog and the invite builder's preview dialog laying out while closed, and gives the guest site's sheets back their entry transition. Browser tests pin the checklist and the sheet.

## 0.55.1

### Patch Changes

- The cireweddings.com home page leads with the invitation itself. The first
  screen is a fan of five phones: the middle one is a finished invitation for a
  sample wedding, and four chips switch it between sealed, opened, the RSVP and
  the day itself. Below it come the no-op RSVP demo and a five-tab journey that
  shows each step from the guest's phone and the couple's dashboard. Then the
  three plans: Ivory free for 100 guests, Gold A$79 for 500, Crimson A$149 for
  1,000, and A$70 from Gold to Crimson. The page closes on the message a guest
  receives and a "Your names" field that previews the couple's link.

  `@cire/landing`: the chips and tabs are radios switched by CSS, so they work
  without JavaScript. The product is drawn in the site's tokens with synthetic
  data, with no screenshots. The Three.js seal, `three` and `@types/three` are
  gone, and the bundle threshold drops to 52,425 bytes. The published plans and
  the slug preview are held to cire-api by tests that run as a new `repo` vitest
  project (`test:repo`). The FAQ's cost answer is built from the same plans, so
  it gives each plan's price and guest cap as the cards do; the footer links
  `#journey` and `#pricing`. The craft photograph is self-hosted under
  `public/images/` (cached for a day) instead of loading from Unsplash's CDN, and
  the CSP's `img-src` allows this origin and `data:` only.

  `@cire/host`: arriving at `/?name=<names>` opens the create form with the
  names in its field, for any organiser, and drops the parameter from the
  address. The value is stripped of control, direction and invisible characters
  (the zero-width joiner and non-joiner stay), has each run of whitespace made
  one space, is trimmed, and is cut to the 120 UTF-16 units cire-api accepts; it
  never submits on its own.

  `@cire/api`: `slugifyDisplayName` and `MAX_DISPLAY_NAME` move to
  `src/lib/slug.ts`, which imports nothing. Comments now say cire-api holds no
  money amount and that the marketing site's published offer is checked against
  the Stripe Prices by hand.

  `@tools/e2e`: a `cire-landing-home` flow. `cire-checklist-starter` now signs
  in from the claim link's address, `/?name=…`, and checks the create form opens
  with the names; `signInToCireHost` takes that starting address.

## 0.55.0

### Minor Changes

- Motion follows the input. With a mouse or trackpad the organiser and vendor portals run their durations at 90, 150 and 200ms instead of 120, 200 and 320ms, so the checklist's assign popover and `Modal` open in 200ms; touch keeps the longer timings. The profile menu, wedding switcher, date and colour pickers, seat menu and module card scale and fade in (`menu-pop`), the invite builder's narrow section menu fades in and out in CSS alone (`section-menu`, `transition-behavior: allow-discrete`), `<details>` bodies fade as they open in host and the guest site's FAQ, and every bare host `transition` reads the duration tokens. On the guest site the event sheet's swipe follows iOS: a drag past either end gives on a rubber band instead of stopping dead, a pull toward the side with no panel gives and springs back without loading the other panel, a release springs to rest at the finger's speed, and a touch on a settling swipe catches it without pressing what was under the finger.

## 0.54.3

### Patch Changes

- Host portal: one stuck stack. Every module with sub-tabs draws a compact view bar that sticks under the top bar — the sub-tabs, then the open view's controls — and on Guests each view's own layer sticks under it: the RSVP table's head row, the households' head strip and each household's bar, the editor's card header. The RSVP and household tables scroll with the page, and below the width their columns need their rows stack. A search, filter, sort or sub-tab change made deep in a list brings it back to the stack's foot. The section intro paragraphs on the Guests tabs are gone. The E2E seating flow checks the view bar holds under the top bar. On Guests, a reply's status is a filled mark and a word, a plus-one reads "+1 · Kai", names keep one line, provenance badges are icons, and the RSVP page's events and reply filters are chips that fill green when chosen and show the focus ring from the keyboard. Icon-only controls and the household marks share one tooltip panel for the page, the household list's "⋯" opens one shared menu, and the editor's cut-short event heads one shared popover, so a long guest list mounts no popup per household. A "What the reply icons mean" key in the RSVP bar explains the provenance icons to a host on a phone or at the keyboard. The owner's RSVP download on the RSVPs page is a download icon beside the title, as on the Households tab. The bundle guard moves to the new measured size. The vendor portal carries the same five reply-mark colour tokens, so its ramps stay identical to the host portal's.

## 0.54.2

### Patch Changes

- An owner downloads the RSVP sheet from the RSVPs page as well as the Guests tab. Editors and viewers get no button, and the viewer's intro no longer points to a download they cannot use. The cire-seating E2E flow downloads the sheet from the RSVPs page and checks its name and every row.

## 0.54.1

### Patch Changes

- An old-style `#/weddings/<id>/<tab>` dashboard link resolves its tab name only
  to one of the seven legacy tabs; any other name opens the wedding's default
  module.

  Returning to a hidden organiser tab reads the wedding list once. When the
  socket the hidden tab closed reopens within a second of the tab being shown,
  its reconnect relies on the list read the return started: it sends none once
  that read has landed, waits on it while it is in flight, and reads only if no
  read started since the show lands. A slower reopening still reads again.

  The `cire-checklist-starter` E2E flow ends by hiding its page until the
  socket closes and showing it again, and checks the return reads the list once.

## 0.54.0

### Minor Changes

- Organisers can collapse the module rail to its icons and back, from a toggle at its top, and the browser remembers the choice.

  - `@cire/host`: collapsed, the rail is 2.625rem and the panel takes the width it gives up; no icon or row moves, and each icon reads at 3:1 or more. The rail slides on a press only; a container width step lands at once. Each row keeps its label as its accessible name and shows it, with the module's hint, in a tooltip on hover after 300ms or at once on keyboard focus. A locked row's tooltip names the tier; its card opens on a press and closes on a second press of the same row, and the collapsed rail has no three-second dwell. The toggle sits first in the tab order, as it is first on screen. The choice lives in `localStorage` under `cire.host.rail`, read before the first paint, so a collapsed page never slides on load. The phone's sheet ignores it. The sticky rail sticks below the sticky top bar, so its first rows stay in view however far the page scrolls.
  - `@tools/e2e`: `cire-checklist-starter` collapses the rail, reads a row's label from the keyboard, reloads to find the rail still collapsed with no slide on load, opens and closes the locked Vendors card from the narrow rail, expands it again and scrolls to check it sticks below the top bar. A focused row on the expanded rail shows no label.

## 0.53.11

### Patch Changes

- Three checklist assignment tests now build their expected "Held by" line with the same `Intl.ListFormat("en-AU")` call as `TaskHolders`, so they pass on any ICU build.

## 0.53.10

### Patch Changes

- The crop editor's drag check reads image bounds the editor already holds, worked out from the image's natural size and transform and refreshed whenever the image pans or zooms and when the window resizes. The crop box opens, and a saved crop reopens, over the image once cropperjs has sized and centred it, including while the modal is still animating open and for a picture the page has already loaded. A two-finger pinch zooms the image without tilting it. The crop overlay's shade, guide grid and crosshair are hidden from screen readers, and the grid carries no grid role.

## 0.53.9

### Patch Changes

- A change preview now expires. `POST …/changes/apply` answers 409 `{ reason: "preview_expired" }` for a preview at least `PREVIEW_EXPIRES_AFTER_MS` old — the `cire-sheets` reconciler's 7-day grace window less an hour — before it reads or stores anything in R2, and again just before it stores the change's before-image, so a retried apply stores a change's before-image again only while the first store is inside that window. A preview both old and behind the head still answers `head_moved`. The organiser portal drops an expired preview: the spreadsheet import asks the organiser to press Preview, which uploads the chosen sheet again, and the events and guests editors close the preview and ask for Save again, with no reload offered.

## 0.53.8

### Patch Changes

- Guests can have an email address, each tagged with who supplied it and the consent behind it, and stored trimmed, lower-cased and in printable ASCII only, so one mailbox has one stored form. On the invite, the member a household says is answering can add, change or remove their own address after ticking a consent box, and the save button says what is missing until both are there; removing or replacing an address the hosts added puts it on the wedding's suppression list, which only that seat can clear, while removing an address the guest typed themselves withdraws it for that seat alone, and the hosts are warned before they put it back there. In the organiser portal, owners and editors add or change addresses in the guest editor or a spreadsheet's optional `Guest Email` column, and applying such a change asks them to confirm each guest agreed and to pass on the guest privacy notice; an apply whose addresses, or the guests' withdrawals among them, differ from what its preview showed is refused for a fresh preview. A host cannot change an address a guest gave themselves, only remove it; a spreadsheet or revert never touches one, and a revert never restores an address a guest withdrew. The guest list shows each address, who added it and any opt-out. Migration `20261026144244_guest_emails` adds the columns and the `email_suppressions` table, which the yearly guest-data sweep and the wedding purge delete with the rest. Both privacy notices describe the new data. No email is sent yet. cire/infra's tests rerun when `@cire/guest-email` changes, as they do for cire-api's other workspace sources.

## 0.53.7

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.53.6

### Patch Changes

- Guests are offered money gifts only where cire-api holds both the Stripe key and the Connect webhook secret that records each gift. With the key alone a guest could pay for a gift that stayed "Not cleared yet" in the couple's log for good.

  - `@cire/api`: the contribute route, money and cash funds on the guest list, and a fund's picture all need `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. A signing secret of only whitespace counts as unset for both Stripe webhook routes, Connect and platform. With the key and no secret, building the app logs one warning, "money gifts disabled: STRIPE_SECRET_KEY is set without STRIPE_WEBHOOK_SECRET", naming the variables and never their values. `GET /registry` gains a top-level `takesPayments` saying whether this deployment can take a money gift at all.
  - `@cire/host`: where `takesPayments` is false, the money-gifts panel says money gifts aren't available on this site yet; the switch cannot be turned on, but one saved on can still be turned off while Stripe can charge; a cash fund does not count towards publishing; and the gift list's hidden-funds notice names the site as the reason.
  - `@cire/invites`: the organiser's preview note says guests give money here only when the list offers it.
  - `@tools/e2e`: the stack's cire-api holds a placeholder Stripe key and no webhook secret, so the gift-list flows check that a key alone offers guests no money, and that cire-api logged its warning once; the preview flow checks the note leaves money out; and a new organiser flow, `cire-registry-money`, checks the portal says this site cannot take a money gift. cire-api's E2E seed adds the wedding it uses.

## 0.53.5

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.53.4

### Patch Changes

- A deploy build of the guest site, the organiser portal or the vendor portal fails when the cire-api URL it resolves is on a loopback host (`localhost`, `*.localhost`, `127.0.0.1`), over https as well as http, when its tier is neither `dev` nor `production`, and, on `production`, when the URL is not `https://api.cireweddings.com`. A deploy build is one whose environment sets `OSN_DEPLOY_TIER` at all, an empty value included; the three sites' build steps in `deploy.yml` set `dev` and those in `production-release.yml` set `production`, and turbo hashes it into every build, so a deploy build never replays a cached build made without it. Local builds and CI's test builds set no tier and still fall back to the local cire-api. Each tier-headers test suite clears the tier first, so a shell that exports it changes no result.

## 0.53.3

### Patch Changes

- Dev dependency update: happy-dom 21.0.4, clearing a high advisory in its earlier release.

## 0.53.2

### Patch Changes

- Pin the module-doc shape for a file whose line 1 holds a pragma, and use it in the two haptics tests (englishstreetventures/osn#928).

  `house/no-stacked-doc-block` gains a fixture with a `// @vitest-environment` pragma on line 1, a module doc block, an `import`, then a declaration with its own doc block. The rule reports nothing for it, because it never reads the comments in front of an import. The rule itself is unchanged.

  In `@cire/host` and `@cire/vendor`, `tests/lib/haptics.test.ts` had its module doc merged into the doc block of `load()`. The module doc now sits under the pragma and above the `import`, and `load()` keeps its own one-line doc. Comments only; no test or behaviour changed.

## 0.53.1

### Patch Changes

- The day-of run sheet. A checklist task can be given a time on the day: a fixed
  time in a zone, or a link to an event counted in minutes from its start, which
  follows the event wherever it moves (migration `20261021153838_task_run_time`,
  `PATCH …/tasks/:taskId` `runTime`; every task answer carries the derived time).
  `GET …/run-sheet` lists the wedding's events, each with its run of show, with
  every timed or day-of task, by instant, narrowed on the server to a helper's
  scope, Gold and 120 a minute per organiser; a person on it is their seat and
  the name and photo OSN gives them, looked up at most once in five minutes per
  Worker isolate. A schedule change lists the tasks
  linked to an event it removes, removes the ones the organiser chose and keeps
  the rest unlinked at their time; an apply or revert that touches events, a
  change to a run of show alone included, tells the open tabs. In the portal: a
  Gold "Run sheet" module, loaded on demand, showing each event's run of show
  inside its band in the order guests read it, a helper's seat that opens onto the run sheet in its own
  cache scope, "Helper (needs Gold)" below Gold, the change preview's choice, and
  the checklist's and the run sheet's caches built on one shared re-read factory.
  The end-to-end suite reads the run sheet as an owner and as a helper scoped to
  their own tasks, and moves and removes its events.

## 0.53.0

### Minor Changes

- Push seat and checklist changes to every open organiser tab, a helper's
  included. cire-api binds the `@shared/realtime` hub as `REALTIME_HUB` (the
  `TopicHub` class is exported from the new Worker entry `src/entry.ts`), answers
  `GET /realtime/:topic` before the Elysia app for every seat that reads the run
  sheet, and publishes on `cire:wedding:<id>`: `members-changed` after a seat is
  added, re-roled, removed or left, after a helper's run-sheet scope moves, and
  after the wedding is deleted; `tasks-changed` after every checklist write that
  changed something — create, edit, tick, untick, delete, a reorder that moved a
  task, a starter apply that added a task, a holder put on or taken off, and a
  settings save that re-dated a seeded task. The checklist's writes are limited to
  120 a minute per organiser. A member who was removed or left, and every member of a
  deleted wedding, is revoked: their sockets close with 1008 and their tab stops
  listening; a member narrowed to helper keeps listening. The subscribe route
  limits each client address (from the portal's origin) and each organiser per
  minute, and each organiser to 300 subscribes a UTC day, counted in the new
  `realtime_subscribe_budget` table (migration
  `20261021141814_realtime_subscribe_budget.sql`), which the daily cron also
  clears of earlier days. The host portal listens on the open wedding for every
  role: `members-changed` re-reads the wedding list, so a removed or narrowed
  member's idle tab drops the wedding's rows within seconds, and has an open
  co-host panel read the seats again; `tasks-changed` has the checklist and
  Overview read the tasks again, one read for however many signals land while a
  read is out. A re-read never undoes the tab's own write, and a re-read a signal
  asks for during that write goes once it ends. The portal's CSP allows
  the `wss:` API origin, which the shared build integration retargets per tier.
  The portal reports a push fallback, and why, to a new rate-limited
  `POST /api/realtime/fallback` beacon. The beacon and the CSP report collector
  read their bodies bounded as they arrive. With no hub bound, `/realtime/*`
  answers 503, publishes send nothing, and every other route behaves as before.

## 0.52.0

### Minor Changes

- Organisers can give each event a run of show, getting-there notes and a guest policy, and guests see them

  - **The organiser's event drawer** gains a **Run of show**: a list of items,
    each a time and a name, added, removed and reordered by drag or from the
    keyboard (the grip's Arrow keys, or the move buttons a screen reader
    reaches). Add item focuses the new item's name; Remove moves focus to the
    next item, else the previous one, else Add item (a dress-code swatch's
    Remove now does the same). An item's error is said under it once it is
    left ("Item 4 needs a name."). An item earlier on the clock than the
    event's start is marked as reading after midnight. The drawer also gains
    **Getting there** notes and a **Guest policy**: Children (not stated, Adults
    only, Children welcome), Plus-ones (not stated, By invitation, Welcome) and
    an optional note. The Events list shows all three, the run of show in the
    order guests read it. Against an API that does not send them yet, the
    drawer leaves the three out.
  - **The events spreadsheet** gains five optional columns: **Run of Show** (one
    item per line, a 24-hour time then the name, `16:00 Tea is poured`),
    **Getting There**, **Children**, **Plus-Ones** and **Guest Policy Note**. A
    sheet without one of them leaves what each event already has; a blank cell
    clears it, and the preview warns, per event, before a save clears any of
    them. A line without a time or without a name, or with a 12-hour time
    (`4:00 pm`), is refused with its row named. Both re-importable downloads
    carry the columns, so do the restore points a revert reads, and the
    reporting `events.csv` gains them before Invited Guests.
  - **Storage.** Migration `20261021132850_event_run_of_show.sql` adds a
    `run_of_show_items` table (event, wedding, sort order, time, label; deleted
    with its event) and four nullable `events` columns: `getting_there`,
    `children_policy`, `plus_one_policy` and `guest_policy_note`. A run of show
    holds at most 40 items of at most 200 characters; the notes are capped at
    10,000 characters, as every other value. A save rewrites only the lists
    that changed, and the editor door trims labels and reads blank notes, venue
    names and descriptions as a sheet does, so a download of an editor save
    re-imports unchanged.
  - **The guest invite's details sheet** shows the guest policy last among the
    key facts, then the run of show in time order from the event's start, then
    About, Dress Code and Inspiration, then Getting there; each is hidden when
    empty. The policy is wording only: the claim sends "welcome" only to a
    household with a member invited to the event who may bring a plus-one, and
    the sheet says "Plus-ones welcome" only to such a household; who may bring
    a plus-one is still each guest's own permission.
  - The claim response and the organiser's `GET /events` carry the five fields,
    read with the events in one statement; the claim's events are held to the
    household's wedding; the public invite read carries none of them. The guest
    site and the portal treat them as optional, so either can deploy before the
    API. An older API drops them from a save: deploy `cire-api` first.
  - The end-to-end flow `cire-event-details` now also builds a run of show
    (moving an item from the keyboard), sets the notes and the policy, clears
    two of them in a later save and reverts it, round-trips the events sheet,
    reads the event back in the Events list, and checks the guest sheet and the
    claim for two households: the organiser's preview, which may bring no
    plus-one, and one that may.

## 0.51.0

### Minor Changes

- The RSVP page shows one event at a time

  The host portal's RSVPs page now shows one event at a time, picked from a row
  of tabs that scrolls sideways when a wedding has many events. The page address
  names the event (`#/w/<wedding>/guests/rsvps/<event>`), so a reload or a shared
  link opens the same one; without an event, or with one that no longer exists,
  the page opens on the first.

  - **The event's panel** holds its tally, the search box, the reply chips and
    the table, and names the event it shows ("Showing 3 of 120 guests for
    Reception."). Each tab counts the guests its list would show under the
    current search and reply chip, and says "New" while it holds a reply changed
    since the host last looked — opening the page marks every event's changes
    seen.
  - **Sorting.** The Guest and Household heads sort the list: Guest by surname,
    then first name, with a guest who has no surname last either way; Household
    by household name, keeping each household's rows in the order they came in —
    replies first, then the guests still to answer. Click again to reverse.
  - **The table keeps its heads in view.** It scrolls in its own box, sized to
    fit on screen under the top bar, and holds its head row in place while the
    rows scroll, and its Guest column while a narrow screen scrolls sideways.
    Keyboard focus is kept clear of both.

  The CSV export still covers every event, and the Overview card is unchanged.

## 0.50.1

### Patch Changes

- An owner can set how much of the day's run sheet a helper sees: their own
  tasks, or the whole run sheet and who holds each task.
  `PUT /api/organiser/weddings/:weddingId/hosts/:osnProfileId/run-sheet-scope`
  takes `{scope: "own" | "full"}`, owner only; a seat that is not a helper's is
  409 `not_a_helper`. Any role change resets the scope to `own` unless a helper
  stays a helper, and new helpers start at `own`. `GET /hosts` and the role
  change's answer carry `runSheetScope` on helper seats. The co-host panel shows
  an owner a "Sees:" dropdown on each helper's row, asking before it opens the
  whole run sheet, and shows editors and viewers the same as text.

## 0.50.0

### Minor Changes

- Organisers can give an event a description and a venue name, and guests see both

  - **The organiser's event drawer** gains **Venue name** and **Description**
    fields. The events table shows both, and each is capped at 10,000
    characters, as the server caps it.
  - **The events spreadsheet** gains a **Description** column. Its **Location**
    column is now the venue's name and fills the new `events.venue_name` column
    (migration `0090_event_venue_name.sql`). It no longer stands in for a blank
    Address, which stays blank. A sheet without a Location or Description column
    leaves what each event already has; a blank cell in one clears it, and the
    preview warns, per event, before a save clears a venue name or a
    description. Both re-importable downloads carry the two columns, so do the
    restore points a revert reads, and the reporting `events.csv` gains a Venue
    column.
  - **The 10,000-character cap** applies to a sheet's cell once the download's
    formula guard is off, so a dash-list description at the cap re-imports from
    its own download, and the editor door now applies it to every value it
    stores, as a sheet does. The portal checks the Pinterest and maps links and
    swatch names against it too.
  - **The guest invite** shows the venue's name above its address in the
    details sheet (the address alone when it already starts with the name),
    puts it before the address in calendar entries (the `.ics` file and the
    Google Calendar link), and names the venue on the event card.
    The map searches for the address, or for the name when there is no address.
    About shows the organiser's description with its line breaks, and the card
    shows its first three lines. A link or one long word in the organiser's text
    breaks rather than widening the card or the sheet.
  - The claim response and the organiser's `GET /events` carry `venueName`. The
    guest site and the portal treat it as optional, so either can deploy before
    the API. The portal still sends `location: null` for an older API, which
    then drops the two new fields: deploy `cire-api` first. The API keeps that
    key in the change a preview stores, so the change still applies after a
    rollback. The guests editor's save leaves both fields out.
  - The bun dev server (`src/local.ts`) now builds the organiser sign-in client
    from `OSN_ISSUER_URL`, `CIRE_API_ORIGIN`, `CIRE_OIDC_CLIENT_ID` and
    `CIRE_OIDC_CLIENT_SECRET` when all four are set.
  - The end-to-end suite boots the organiser portal and signs an organiser in
    through osn-api's dev sign-in and a first-party cire client. A new flow,
    `cire-event-details`, sets a venue name and a description in the drawer,
    checks them in the preview's sheet, its claim response and its `.ics` file,
    and proves a later save of another field keeps both.

## 0.49.1

### Patch Changes

- Seating chart: tables per event and which guest sits at which, with one seat
  per guest per event enforced by the database (migration 0089). A Gold module
  in the host portal: seat a guest by dragging them onto a table or by choosing
  the table from their menu, see who declined, said maybe, has not replied or
  was withdrawn, print the chart, and download `seating.csv` (owner). The
  import and editor preview warns when a change clears seats or tables, and the
  apply and revert of a change no longer repeat the preview's warning reads, and
  their summaries no longer carry a warnings list. The
  guest and host privacy notices name seat assignments among the data held.

## 0.49.0

### Minor Changes

- A couple can list named cash funds — a honeymoon, a house deposit — and guests choose one when they give money through Stripe Checkout. Guests see a fund's name, picture and description, never its goal or what has come in.

  - `@cire/db`: migration 0088 adds `registry_contributions.item_title`, the fund's name as the guest saw it, and copies the current title onto every gift that names a listing. The dev seed has a fund.
  - `@cire/api`: `POST /registry/items` takes `kind: "cash_fund"` and a `targetMinor` goal, and refuses a field of the other kind with `400 invalid_item_fields` on create and edit. The guest list carries funds in their own `funds` array, offered only while money can be taken, a deployment's Stripe key included; without one, `cashGiftsEnabled` is false too. A fund's picture serves only while the fund is offered. A gift whose `itemId` is not a cash fund of this wedding is refused `409 fund_unavailable` before any row is written or Stripe is asked, and a fund cannot be reserved. A gift keeps its fund's name, so the gift log and `gifts.csv` still name it after the fund is renamed or deleted. `cire.registry.item.write` gains a `kind` attribute.
  - `@cire/invites`: the money panel asks what the gift is for — the couple's choice, or one of their funds. A fund that closed while the page was open is said so and the list re-read. The teaser band's picture row includes fund pictures.
  - `@cire/host`: the gift list adds and edits cash funds, with the goal shown to the couple only. Publishing counts a fund only while money gifts are on. A fund an older API saved as a gift is deleted at once.
  - `@tools/e2e`: the gift-list wedding has a cash fund and Stripe-ready settings; the claimed flow checks that neither money nor the fund is offered on a stack that cannot take a payment.

## 0.48.1

### Patch Changes

- Build with vite 8.3.3 (range `^8.3.3`), which clears the advisory on vite 8.2.0
  through 8.2.3.

## 0.48.0

### Minor Changes

- A checklist task can be held by any number of people seated on the wedding —
  owners, editors, viewers or helpers — or by nobody. An owner or editor puts a
  seat on a task, or takes one off, one seat at a time, so two people changing
  different seats at once never undo each other.

  `PUT` and `DELETE /api/organiser/weddings/:weddingId/tasks/:taskId/assignees/:hostId`
  sit behind the checklist's editor and Gold gates and answer `{ task }`. Both are
  idempotent: a seat already on the task, or not on it, answers 200 with the task
  as it is. A seat of another wedding, a guest id or an id that names nothing is
  422 `assignee_not_in_wedding` on `PUT`, checked inside the write; a task of
  another wedding is 404 `task_not_found`. Every task the API returns carries
  `assigneeHostIds`, the holders' seat ids in the order they were added, and
  `GET /tasks` also answers `viewerHostId`, the caller's own seat. `GET /hosts`
  names each seat by its id (`hostId`) and gives its OSN profile photo as
  `avatarUrl`, only ever an https URL on musubi's identity host (the origin of
  `OSN_ISSUER_URL`) with no user name or password, at most 2,048 characters; any
  other photo URL osn-api sends is dropped. Removing a co-host or leaving the wedding
  takes them off their tasks and keeps the tasks with their other holders.

  In the organiser portal each checklist row shows who holds the task as an
  overlapping stack of faces — the reader first, then the order they were added,
  three faces and a "+N" count — with each person's OSN photo, or a default empty
  avatar when they have none or it will not load. An owner or editor gets a dotted
  - on top of the stack, over the count's edge as over a face's; before the + the
    count is always a pill, its figures 7px clear of the +'s ring, so "+2" or "+12"
    always reads whole. A viewer's count is a disc until its figures need more room. The + opens a popover of everyone on the wedding: clicking
    a person puts them on the task or takes them off at once, and the popover stays
    open until a click outside it, Escape or Tab. Above five people it opens on a
    search over names and handles. The person Enter will toggle is marked by a bar
    in the focus ring's colour and gold ink on their name, and a polite status line
    under the list says it is finding the people, how many a search matches, or
    that it matches nobody. Photos load with no `Referer`. A viewer sees the faces, and an empty dotted
    circle on an open task nobody holds. The task drawer, its Edit button and the
    "Needs an owner" mark are gone.

  Migration `0091_task_assignees.sql` adds the `task_assignees` table — one row
  per task and seat, with `assigned_at` — whose two foreign keys,
  `(task_id, wedding_id)` to `tasks` and `(host_id, wedding_id)` to
  `wedding_hosts`, both cascade on delete and refuse a task paired with another
  wedding's seat. It adds the unique indexes on `tasks(id, wedding_id)` and
  `wedding_hosts(id, wedding_id)` those keys reference, and indexes
  `task_assignees` on `(wedding_id, task_id, assigned_at)` and
  `(host_id, wedding_id)`, so a task's holders and both cascades find their rows
  without walking the wedding's. It then copies each task's single assignee from
  `0087_task_assigned_host.sql` onto the table, when that seat is of the task's
  own wedding. `tasks.assigned_host_id` stays in the database, unread, so the API
  version before this one keeps working while a deploy migrates and if it rolls
  back, though holders changed while that version serves are lost when this one
  returns, so roll forward rather than leave it serving. The Drizzle schema no
  longer declares the column, and the first cire-api release after this one
  reaches production drops it (englishstreetventures/osn#1636).

  Release order: the organiser portal reads both task shapes — `assigneeHostIds`,
  or the single `assignedHostId` the API before this one sends, shown as the
  task's one holder — so `@cire/host` can ship first, and should: the portal
  before this one reads no holders from this API, and its assign drawer writes a
  route this API no longer has.

  The hosts' privacy notice on the marketing site now says that everyone on a
  wedding sees the others' musubi name, handle and profile photo, and which
  checklist tasks each holds.

## 0.47.0

### Minor Changes

- Couples on Gold can seed their checklist from a starter checklist: about twenty
  neutral planning tasks, each due a set time before the wedding date.

  An owner or editor previews the starter from the checklist and picks what to
  add; applying it again adds nothing twice. Seeded tasks record the template,
  the item and their offset from the wedding date, and while open they follow the
  wedding date when it changes in Settings. A completed task, or one whose date
  the couple set, stays where it is. A seeded task the couple deletes is not
  brought back by a later apply unless they pick it. Without a wedding date the
  tasks are added without due dates, and the preview asks for the date.

  Migration `0086_task_templates.sql` adds the provenance columns and a unique
  index to `tasks`, and the `task_template_dismissals` table.

## 0.46.12

### Patch Changes

- The RSVP table's badges (New, Host-entered, Host-updated, Household-entered and
  linked musubi) show their explanation again when a mouse rests on them. A
  screen reader still hears each explanation once, never a second time as the
  badge's description.

## 0.46.11

### Patch Changes

- The RSVP editor shows a line under a plus-one's dietary attestation asking the organiser to share the privacy notice with them, linked to cireweddings.com/privacy in a new tab. The marketing site's origin comes from `PUBLIC_MARKETING_URL`.

## 0.46.10

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.46.9

### Patch Changes

- An answered event's button reads "RSVP given" and stays usable after the RSVP
  deadline, opening the reply read-only; an event nobody answered loses its
  button, and every card carries an "RSVPs closed" badge.

  `@cire/invites`: the card shows "RSVP given" (bloom fill and tick once every
  invited member has answered; plain gold for a part reply after the deadline)
  and no answer button once closed with no reply. The details panel offers "View
  your RSVP" to a household with a reply after the deadline. The read-only sheet
  is titled "Your RSVP", writes each member's answer on file as words
  ("Attending", "Not attending", "Not decided", "No reply") in place of the
  answer buttons, shows the dietary choices on file for every reply but a
  decline, and replaces the consent boxes with one line saying dietary
  requirements on file are shared with the caterers. It reads the replies on
  file alone, so edits left unsaved when the deadline passes are dropped. Focus moves to Event
  Details when the answer button unmounts under it. Every gold button's label
  uses the new `--color-on-gold` ink, and the RSVP button's hover underlines
  rather than easing the gold.

  `@cire/theme`: `derivePalette` emits `--color-on-gold`, held to 4.5:1 on the
  gold by walking toward whichever of black or white contrasts more, and kept
  inside sRGB; bloom is held to 4.5:1 against the page; garden's bloom seed is
  `oklch(50% 0.068 128)`; `RESIDUAL_PAIRS` gains `label-on-bloom` and
  `label-on-gold`.

  `@cire/host`: the palette and invite previews paint their sample gold button's
  label in `--color-on-gold`.

  `@cire/api`: the local server sets the sample wedding's RSVP deadline from
  `CIRE_E2E_RSVP_DEADLINE` (`applyE2eRsvpDeadline`), refusing a malformed date.

  `@tools/e2e`: the stack sets that deadline to 2099-01-01, and two new flows,
  `cire-rsvp-after-deadline` and `cire-rsvp-partial-after-deadline`, move the
  browser past it.

## 0.46.8

### Patch Changes

- The RSVP table's badges (New, Host-entered, Host-updated, Household-entered and
  linked musubi) give screen readers their explanation as hidden text inside the
  badge, in sentence case. They carry no hover tooltip: beside the text, Chrome
  would hand a screen reader the tooltip's words a second time, as the badge's
  description.

## 0.46.7

### Patch Changes

- Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.46.6

### Patch Changes

- Point config comments and the database README at the workflow that now deploys
  production. Production ships from `.github/workflows/production-release.yml` in
  approved releases; the dev tier still deploys from `deploy.yml` on every merge.
  Comments and docs only — no build, config value or runtime behaviour changes.

## 0.46.5

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.46.4

### Patch Changes

- Update Wrangler and enable native tracing on the Cire guest Worker. Production traces redact query strings; existing path-based guest links remain supported, and newly generated links use fixed routes with slugs in the query. The fixed routes look the wedding up through `POST /api/invite/resolve`, which answers the guest Worker's server-side call (no `Origin`) and treats a malformed slug as not found; they answer an API error as the path routes do, with the invitation shell. Production API tracing remains off while its path-bearing spans are reviewed.

## 0.46.3

### Patch Changes

- Refresh the eligible Effect 4.0.3, Vitest 5.0.3, and Three.js versions used by Cire.
  Enforce strict plus-one request decoding with the stable Effect Schema API.

## 0.46.2

### Patch Changes

- Gift record and currency guard:

  - The retention sweep's parting summary keeps the amount, currency and day of
    each money gift (no household, name or note), at most 200 a wedding, and
    each currency's total carries the number of gifts it adds. One run lists at
    most 1,000 gifts; a wedding past that waits for the next run unless it is
    past the 30-day hold-back or has no money gift. Summaries are stored in
    statements of at most 60,000 characters, all in the delete's batch.
  - The parting email puts each currency's count beside its own total, lists
    every money gift by its day, and marks one given in another currency as
    outside the couple's total. The portal's record band shows the same.
  - Money gifts and the wedding's currency stay in step: switching money gifts
    on answers 409 `stripe_currency_unknown` until Stripe names the settlement
    currency; changing the wedding's currency while money gifts are on answers
    409 `currency_locked_by_cash_gifts`; the guest gate hides the money form
    unless the account settles in the wedding's currency. The portal explains
    each refusal.
  - A wedding past the 30-day hold-back is never deferred, but lists only as
    many new gifts as the run's budget has room for; a returning wedding with
    nothing new spends none of it.
  - A guest's reused payment page must be in the currency the gate approved on
    that request, and every gift payment page expires an hour after it opens.
  - Switching money gifts on reads the account and the wedding's currency in one
    statement.
  - The live cash-gift total is no longer labelled approximate.
  - The guest and couple privacy notices name the gift record kept after the
    year.

## 0.46.1

### Patch Changes

- Page both enquiry inboxes.

  - `GET /api/organiser/weddings/:weddingId/enquiries` and `GET /api/vendor/enquiries`
    answer `{ enquiries, nextCursor }`: at most 50 a page, newest message first
    with the id breaking a tie, and `?cursor=` for the next page. A cursor the API
    did not write is a 400 `invalid_cursor`.
  - The vendor inbox reads each listing the caller's organisations own as one arm
    of a `UNION ALL`, five arms to a statement, so each listing is read in index
    order and stops at a page and one row. Up to five organisations is one
    statement; above five a lookup comes first and reads at most 100 listings.
  - Migration `0083_enquiry_inbox_keyset` widens `vendor_enquiries_wedding_last_msg_idx`
    to `(wedding_id, last_message_at, id)` and replaces `vendor_enquiries_directory_idx`
    with `vendor_enquiries_directory_last_msg_idx` on
    `(directory_vendor_id, last_message_at, id)`.
  - The organiser and vendor portals load the inbox a page at a time behind a
    "Load more enquiries" button that keeps focus while loading, moves it to the
    first new row and announces the count. A failed next page clears the inbox.
    The vendor portal reads its loaded pages again on each return from a thread.

## 0.46.0

### Minor Changes

- People limit per tier: a wedding may hold 6 people besides the couple on Ivory, 15 on Gold and 40 on Crimson. Every seat below owner counts, and so does every owner beyond the first two.

  The API checks the limit inside the statement that writes — the seat INSERT, and the role UPDATE when one owner moves another below owner — so two requests racing for the last place cannot both win. An owner stepping down from their own seat is always allowed, and lowering a tier removes no one: a wedding over its limit keeps everyone and adds no one until it is under. A refused write answers 409 `people_limit_reached` with `{ used, limit, tier }`, and `GET`, `POST`, `PUT` and `DELETE` on `/hosts` carry `peopleLimit`. Re-adding a seated profile now answers 409 `already_host` on D1 rather than 500.

  The co-host panel shows "4 of 6 people" to every member. At the limit an owner sees why and an upgrade button in place of the add form; a wedding with one owner keeps an "Add as owner" form, behind a confirmation, for the partner.

## 0.45.0

### Minor Changes

- Unlock codes: the platform owner mints a code that moves a wedding to Gold or Crimson with no payment, and any owner of the wedding redeems it from Settings.

  `bun run --cwd cire/api mint-unlock-code --tier gold --by <operator> [--uses N] [--expires YYYY-MM-DD]` prints the code and the SQL row to apply; the row holds only the code's SHA-256. `POST /api/organiser/weddings/:weddingId/unlock-code` is owner-only and rate-limited per organiser. It checks the code, its expiry and its remaining uses and raises the tier in one D1 batch, so two weddings racing for a code's last use cannot both win. A code never lowers or repeats a tier, and is held back while an upgrade checkout for the wedding can still be paid. An unknown, expired or used-up code all get the same 404.

  Migration 0082 adds `unlock_codes` and `unlock_code_redemptions`; `weddings.tier_source` gains `code`.

## 0.44.6

### Patch Changes

- Test the organiser portal's restore handlers and the local dev owner-seat
  repoint.

  `@cire/host`: the `OrganiserApp` suite now drives `onRestored` and
  `onRestoreExpired`. It checks that a restore opens the wedding, empties the
  restorable list and says so; that a stale read after a restore is shown as
  answered; that a session lapsing during the refetch sends the organiser to
  sign-in; that a refused or failed refetch changes nothing; and that a wedding
  past its restore window leaves the list on its own. The suite's `afterEach` now
  lets Kobalte's queued `aria-hidden` writes run, so no test depends on its
  position in the file. No app code changes.

  `@cire/api`: the local dev server's owner-seat repoint moves out of `local.ts`
  into `repointDevOwnerSeat` in `src/db/setup.ts`, with the same two statements,
  and gains tests for a profile with no seat, one already holding a co-host seat,
  seats on other weddings, the dev id itself and a demoted owner seat, plus a
  check that the seed script's SQL copy leaves the same table. Only the local dev
  server calls it; the deployed Worker is unchanged.

## 0.44.5

### Patch Changes

- A wedding below Gold can take back the budget lines and tasks it entered.

  The budget and the checklist are Gold modules, reads included, so a wedding on
  Ivory could no longer read rows it had entered. Owners can now download them
  at any tier:

  - `GET /api/organiser/weddings/:weddingId/budget.csv`: one row per budget line,
    each followed by its payments, with per-head estimates computed as the portal
    computes them.
  - `GET /api/organiser/weddings/:weddingId/tasks.csv`: one row per task, in the
    checklist's lead-time order.
  - `GET /api/organiser/weddings/:weddingId/module-rows`: how many rows
    `budget.csv`, `tasks.csv` and the existing `gifts.csv` would carry.

  All three sit in the owner-only export group behind the per-user limiter, with
  no tier gate. Every cell goes through the existing CSV guard, which puts a `'`
  before a cell starting with `=`, `+`, `-` or `@`. Each file stops at 1,000 rows
  with a logged warning, and the database stops each read one row past that.

  In the portal, an owner's locked Budget, Checklist and Registry cards offer
  "Download as CSV" when the wedding has rows there, or when the count cannot be
  read. The Registry card matters only for a wedding an operator has moved back
  below Gold, since only a Gold wedding can receive gifts. Settings lists the same
  downloads for an owner, where a keyboard can reach them.

## 0.44.4

### Patch Changes

- The Astro integration that points each build's `_headers` CSP at its own
  cire-api now lives once, in the new build-only package `@cire/build-tools`
  (`@cire/build-tools/tier-headers`). The organiser portal, the vendor portal and
  the guest site each keep only their part in `src/lib/tier-headers.ts`: the env
  chain they read and which build output must name the API. The built `_headers`
  are unchanged on every tier. The guest site's build log now tags the line with
  `cire-tier-headers`, like the portals'.

## 0.44.3

### Patch Changes

- The organiser portal can see and crop the invite's closing image without a guest session. A new route, `GET /api/organiser/weddings/:weddingId/invite/image/:slot`, serves invite images to the wedding's owners, editors and viewers, and the organiser read links the closing image there. The guest route still answers 404 to anyone who has not claimed a code at that wedding. Both routes now let a browser keep the closing image for an hour rather than a year, then ask the gate again. The builder's thumbnail, crop editor and previews load each image from one URL, so the browser fetches it once.

## 0.44.2

### Patch Changes

- Organiser RSVPs record which host wrote them. Every organiser save stores the
  host's OSN profile id on the reply, and an organiser's dietary consent record
  names the host who attested it (migration 0080). A plus-one's attested name is
  now checked inside the write, so a household rename between loading and saving
  refuses the save. The RSVP table badges a host's status change on a guest's
  reply as "Host-updated", and a save updates its row and tallies from the
  response instead of reloading the whole list.

## 0.44.1

### Patch Changes

- The organiser portal's RSVP list shows "Answered by {first name}" under each reply sent by a household member, with a small "linked musubi" mark when the reply came through a linked account. No handle or account detail reaches the portal.

## 0.44.0

### Minor Changes

- An owner can delete a wedding, and any owner can restore it for 7 days.

  `DELETE /api/organiser/weddings/:weddingId` with `{ "confirmSlug": "<slug>" }`
  soft-deletes the wedding: migration `0077_wedding_soft_delete` adds
  `weddings.deleted_at` and `deleted_by_osn_profile_id`, and from that moment the
  wedding is answered as unknown on every guest, vendor and co-host path — its
  invite, images, claim codes, guest sessions (refused, not revoked), registry,
  vendor enquiries, digest and gift-summary mail. The delete is refused while an
  upgrade or gift payment can still land (409 `purchase_in_flight`,
  `gift_in_flight`) or a change is mid-apply (409 `change_in_progress`). A gift
  holds the delete only while it has a Checkout session that can still be paid
  (under a day old) or a completed checkout whose bank debit is still settling
  (under a week); a pending gift that never got a session does not.
  `POST /api/organiser/weddings/:weddingId/restore` undoes it inside the window
  (409 `not_deleted`, `restore_window_passed`). The wedding list returns an
  owner's restorable weddings in a separate `deleted` array. Stripe's webhooks
  still settle into a deleted wedding, and an unmatched refund or dispute is now
  logged and counted.

  The daily cron purges a deleted wedding once its 7 days have passed — every
  row by cascade and the sheet and image objects those rows name — at most three
  a run, holding back any wedding with money still settling or a gift in
  dispute. Migration `0078_child_key_indexes` indexes the four child columns
  that cascade searches (`registry_claims.family_id`,
  `registry_contributions.family_id`, `vendor_enquiries.vendor_id`,
  `guest_account_links.wedding_id`), so a purge or a retention sweep reads
  only its own wedding's rows instead of scanning each table.

  The organiser portal adds a danger zone to Settings (typed-slug
  confirmation), a "Recently deleted" section with Restore on the wedding list,
  and drops a wedding another owner deleted from an open tab.

## 0.43.0

### Minor Changes

- A wedding can have more than one owner, and every owner is equal.

  Ownership moves from `weddings.owner_osn_profile_id` to `wedding_hosts`
  seats with the role `owner`; migration `0076_wedding_owners` seats every
  current owner and drops the column. Any owner holds every owner power —
  claim codes, settings, billing, the registry's payout account, the CSV
  exports, and who helps, the wedding's creator included. A wedding keeps at
  least one owner (409 `last_owner`), and an owner may leave through
  `DELETE /hosts/me` only while another owner remains. `GET /hosts` lists
  owners as seats and no longer returns a separate `owner` field. The RSVP
  digest and the retention gift summary go to every owner.

  Host management is owner-only: `POST /hosts` moves from `weddingEditor()` to
  `weddingOwner()`, so an editor gets 403 `forbidden` at every role, and an
  owner may seat anyone at any role, `owner` included. Owners count towards
  the 50-seat cap (409 `host_cap_reached`). The module CSV exports
  (`rsvps.csv`, `guests.csv`, `events.csv`, `gifts.csv`, `export/events.csv`,
  `export/guests.csv`) move from `weddingMember()` to `weddingOwner()`, and
  `mark-shared` moves from `weddingOwner()` to `weddingEditor()`.

  The organiser portal lists owners in the co-host panel, lets an owner make
  another owner (after a confirmation) or step down from their own seat, shows
  the add form and the CSV download buttons to owners only, marks a household
  sent when an editor copies its message, and explains each refusal.

## 0.42.16

### Patch Changes

- Replace cire's per-module entitlement packs with three plan tiers per wedding
  (englishstreetventures/osn#1300). **Ivory** is free: the invite, events, guests,
  RSVPs and import, up to 100 guests. **Gold** adds the budget, the checklist and
  the gift registry, up to 500. **Crimson** adds vendors (the CRM, the directory
  and enquiries) and every premium invite design, up to 1,000.

  - **Schema (migration 0073).** `weddings.tier` (default `ivory`) with
    `tier_source` and `tier_granted_by`, and on `wedding_upgrade_purchases`
    `from_tier` plus the Price a purchase opened at (`price_id`,
    `price_amount_minor`, `price_currency`).
    The one-pending purchase index narrows to one per wedding; pending legacy
    purchases are expired between the index drop and create, and weddings are
    lifted from their legacy rows (`vendors`/`capacity_1000` to Crimson,
    `registry`/`capacity_500` to Gold). No entitlement row is deleted.
  - **API.** Every role gate reads the tier from the row it already selects, and
    `weddingTier(db, "gold" | "crimson")` answers 402
    `{ error: "payment_required", tier }` behind it with no query of its own.
    Gold now gates all of `/budget/*` and `/tasks/*`, reads included, as well as
    the registry; Crimson gates vendors, the directory and enquiries. Guest caps
    come from the tier, and the capacity 402 names the tier that would hold the
    change. Premium designs need Crimson or the one-off `premium_templates`
    entitlement. The wedding list returns `tier` plus the legacy keys the tier
    stands for. `grant-tier.ts` replaces `grant-entitlement.ts`.
  - **Selling tiers.** The catalogue offers only tiers above the wedding's own;
    `POST …/upgrade/session` takes `{ tier, module? }`, decoded whole at the
    boundary (anything else is 404 `not_purchasable`). A pending purchase for a
    different product, or a legacy per-module page 0073 expired only in D1, is
    expired at Stripe before a new page opens. Settle maps the stored product to
    a tier (legacy keys included), only ever raises it, and answers 500 on a paid
    purchase that names no tier so Stripe retries. It grants only for a payment
    of the recorded Price's amount and currency, adopts a session only onto a
    pending row, grants nothing for a purchase an operator refunded, and grants a
    purchase priced from Gold only while the wedding still holds Gold; each of
    those answers 200 (`mismatch` or `refunded`) and is logged and counted.
    `grant-tier.ts --lower` marks the purchases above the new tier `refunded`
    before it lowers the tier.
  - **Portal.** Locks by tier: Checklist, Budget and Registry need Gold, Vendors
    Crimson. A locked row says which tier includes it; Overview neither reads nor
    shows a locked module, so an Ivory wedding's counts no longer blank on a 402.
    The dialog sells the lock's tier and reads "Upgrade from Gold" for the
    from-Gold price. A list with no `tier` (an older API) falls back to its
    legacy keys.

  **New vars** on `cire-api` (ordinary vars, commented out in every environment
  until the Stripe Prices exist; unset means not for sale):
  `STRIPE_UPGRADE_PRICE_GOLD`, `STRIPE_UPGRADE_PRICE_CRIMSON` and
  `STRIPE_UPGRADE_PRICE_CRIMSON_FROM_GOLD`. `STRIPE_UPGRADE_PRICE_VENDORS` and
  `STRIPE_UPGRADE_PRICE_REGISTRY` are no longer read.

  **Deploy order.** Approve `deploy-cire-host` before `deploy-cire-api`, in
  separate reviews: the old portal on the new API would request `/tasks` for an
  Ivory wedding and blank its Overview. Run the pre-flight queries in
  `wiki/shared/production-deploy.md` §5.6 first, and expire at Stripe any legacy
  session they show still pending.

  **Follow-up.** englishstreetventures/osn#1315 deletes the legacy entitlement rows
  (in a later migration), narrows the enums, and drops the list's legacy keys, the
  capacity 402's `entitlement` field and the portal's fallback, once this release
  is live.

## 0.42.15

### Patch Changes

- The registry link picker shows each candidate through cire-api, and the organiser portal's CSP `img-src` no longer admits any https origin.

  `POST /api/organiser/weddings/:weddingId/registry/link-preview/image` takes `{ url }`, fetches it under the link-preview SSRF guard, caps it at 5 MB, checks its magic bytes and re-encodes it to 320px through the Images binding, answering `Cache-Control: private, no-store`. It sits behind the preview's gates with its own 60-a-minute limiter (`REGISTRY_THUMB_RATE_LIMITER`). A deployed tier with no Images binding answers 503 rather than serve the shop's bytes. Transformed thumbnails are kept in the Workers Cache API for 30 days so a repeat costs no fetch and no transform, and cache misses spend from a monthly budget of 2,500 transforms across every wedding, counted in the new `link_thumb_transforms` table (migration 0072), so the picker can never use more than half the account's Images quota.

  `RegistryImageField` reads each thumbnail through `authFetch` into an object URL, so `cire/host/public/_headers` drops `https:` from `img-src` and its report-only header.

## 0.42.14

### Patch Changes

- Let a helper leave a wedding too.

  `DELETE /api/organiser/weddings/:weddingId/hosts/me` moves from `weddingMember()`
  to a new `weddingSeat()` gate that admits anyone holding a seat, whatever its
  role; the owner is still refused with 409 `owner_cannot_leave`. The portal's
  "Leave this wedding" control becomes its own component, `LeaveWedding`, and also
  appears on the helper's run-sheet screen, since a helper never sees the co-host
  panel.

## 0.42.13

### Patch Changes

- Let a co-host leave a wedding.

  `DELETE /api/organiser/weddings/:weddingId/hosts/me`, behind `weddingMember()`,
  deletes the caller's own `wedding_hosts` and `host_rsvp_notices` rows in one
  batch. The owner has no seat and gets 409 `owner_cannot_leave`. The
  `cire.host.removed` counter gains an `actor` attribute (`owner` or `self`) and an
  `owner_refused` result.

  The organiser portal's co-host panel offers editors and viewers a "Leave this
  wedding" control with a confirm step. On success the wedding leaves the list,
  which returns to the list and drops the wedding's cached rows.

## 0.42.12

### Patch Changes

- An organiser's status change keeps every guest's dietary answer, and an organiser can record a plus-one's dietary requirements under an attestation of its own.

  - `@cire/dietary`: adds `ORGANISER_PLUS_ONE_DIETARY_ATTESTATION` (version `organiser-plus-one-2026-10-01`), the organiser's wording for a plus-one.
  - `@cire/api`: `PUT …/guests/:guestId/rsvps/:eventId` treats a body with neither `dietary` nor `dietaryPresets` as status-only for every guest, keeping the stored dietary answer, its consent record and `consent_source`. A plus-one's dietary data is stored under the new attestation version and the plus-one's current name (`dietaryAttestedName`); the guest wording on a plus-one gets 422 `plus_one_dietary_unavailable`, the plus-one wording on anyone else 422 `dietary_attestation_mismatch`, a stale name 409 `plus_one_changed`.
  - `@cire/host`: the RSVP editor opens the attestation box unticked, shows it only once the dietary answer is edited, and sends `{ status }` when it is not. A plus-one's reply offers the dietary fields under the plus-one wording.
  - `@cire/db`: the `consent_source` column comment.

## 0.42.11

### Patch Changes

- An organisation owns at most one directory listing: migration 0072 makes
  `directory_vendors.owner_org_id` unique, and a claim into an org that already
  owns a listing fails with 409 `org_has_listing` without spending the token.
  A claim binds only a listing nobody owns and spends the listing's other live
  tokens, and the claim preview is empty for a claimed listing. The claim link
  reaches the vendor by email only; the organiser sees whether the invite was
  sent, not the link.

## 0.42.10

### Patch Changes

- Round typed money amounts to the currency's minor unit by decimal rules, so 1.005 AUD is 101 cents rather than 100. A positive amount that rounds to zero minor units (¥0.4, 0.0004 KWD) is now refused with "Amounts between 0 and ¥1 are not allowed." in the Budget tab, the per-head price and the gift list's price inputs. A typed 0 is still allowed.

## 0.42.9

### Patch Changes

- Organiser portal: sortable rows that survive a reorder, drag styling that stops waking every row, and one encoded path for every wedding API call.

  - The gift list, checklist and budget key their rows by id. A delete leaves a gap in the stored order, so the next move stored a new order for every row past the gap and rebuilt each of them — up to 500 on a full gift list, and an open inline editor past the gap lost its caret. A row now keeps its DOM when only its stored order changed, and is rebuilt, as before, when anything else about it did.
  - The five sortable row templates read the drag state's new `dragging()` rather than `active()`, so their transition class is recomputed when a drag starts and ends rather than on every slot crossed.
  - Every `/api/organiser/weddings/<id>` path goes through `weddingPath`, which percent-encodes the id, so an id holding `/`, `?` or `#` can no longer form a different path. Item, task, payment, vendor, household, guest, event and listing ids later in the path are encoded too. A wedding id of `.` or `..` read from the dashboard hash or the upgrade return query is refused, since the URL parser resolves dot segments whatever the encoding. This is hardening: the dashboard already mounts only a wedding from the server's own list.

## 0.42.8

### Patch Changes

- An organiser's status change keeps a plus-one's household-given dietary answer.

  - `@cire/api`: `PUT …/guests/:guestId/rsvps/:eventId` treats a body with
    neither `dietary` nor `dietaryPresets` as status-only. For a plus-one it sets
    the status and keeps the dietary answer, its consent record and
    `consent_source = 'inviter_attested'`, and answers with the stored row. A
    body naming either field still replaces the whole reply.
  - `@cire/host`: the RSVP table records a plus-one's reply as `{ status }` and
    says the household's dietary requirements stay, instead of warning that
    saving clears them.
  - `@cire/db`: the `consent_source` column comment names the one case where it
    states the dietary data's basis rather than who wrote the status.

## 0.42.7

### Patch Changes

- The RSVP change log records plus-ones, and the organiser feed reads it in two
  bounded parts.

  - `@cire/api`: a household naming, renaming or removing its plus-one logs
    `plus_one_added`, `plus_one_renamed` or `plus_one_removed` in the batch that
    makes the change, keyed on the inviter, and only when the change happens.
    `GET …/rsvp-changes` now answers the card's summary only (no `rows`, no
    `markSeq`); the new `GET …/rsvp-changes/rows` answers the table's badges and
    a marker that covers exactly the rows it returns. Each read takes at most
    5,001 change rows.
  - `@cire/host`: the Overview card reads the summary; the RSVP table reads the
    rows and posts back only their marker.

## 0.42.6

### Patch Changes

- Correct three comments that no longer matched the code, and make turbo's `check` re-run when a workspace dependency changes.

  - `turbo.json`: `check` now depends on a script-less `transit` task chained through `^transit`, so its hash covers every workspace dependency's files (Markdown excepted) and an edit to, say, `shared/db-utils` re-runs every dependent's type-check instead of replaying a cached green. Checks still run side by side; none waits on another.
  - `cire/api/wrangler.toml`: with no `STRIPE_SECRET_KEY` the portal does not hide the Connect panel; it shows the Money-gifts section and reports the Connect button's 404 as a toast.
  - `ImageCropModal.tsx`: the image API sends `Vary: Accept, Origin`; the comment now gives the reasons the modal's `<img>` still carries no `crossOrigin`.
  - Both invite `Document.astro` files and `claim-session.ts`: the gift-list band's split from `InvitePage` is no longer required by anything; the comments say so and name what the split costs.

## 0.42.5

### Patch Changes

- Naming a plus-one now checks the inviter's permission and the wedding's guest
  cap inside the insert, so a revoke or another household's naming that lands in
  between cannot slip one past either. The organiser and vendor portals reload
  when the browser brings the dashboard back from its back/forward cache, and
  send `Cache-Control: no-store` on it, so Back after sign-out cannot show the
  signed-in page. The guest site's CSP names the cire-api of the build it ships
  with, on every tier. The organiser portal's selected module label is painted in
  `gold-ink`. The retention sweep runs two independent reads together.

## 0.42.4

### Patch Changes

- A revert puts back what was stored, editor rows keep their provenance, and a
  stale editor draft can be reloaded with its edits kept.

  - `@cire/api`: a checkpoint before-image is written without the spreadsheet
    formula guard, with Start/End as stored and with `Family Source` /
    `Guest Source` columns, and the revert reads it with snapshot readers that
    skip the upload caps and checks. Households and guests the editor creates are
    stored `source = 'manual'`; a before-image restore manages manual rows. Apply's
    head-moved 409s carry `reason: "head_moved"`.
  - `@cire/host`: both editors offer "Reload and keep my edits" when a save is
    refused because someone else's change landed, replaying the unsaved edits on
    the fresh rows and listing any that could not be kept.

## 0.42.3

### Patch Changes

- The organiser change pipeline lets one change write a wedding at a time, and
  bounds what a change can carry.

  - `@cire/db`: migration `0070_change_rev_and_claim.sql` adds `change_rev`,
    `change_claim` and `change_claimed_at` to `weddings`.
  - `@cire/api`: the change head is the `change_rev` counter (a primary-key
    read); apply and revert take the wedding's change claim at the head they were
    prepared against before their first write, and 409 with
    `reason: "change_in_progress"` while another change holds it. Apply returns
    the head after its own commit. A guests-scoped revert reads the schedule once.
    Dress-code palette colours must pass the theme colour allow-list at both
    front doors and on read. A schedule holds at most 200 events and an editor
    draft at most 5,000 households.
  - `@cire/host`: the editors seed their reloaded draft from the revision the
    apply returns, the guests editor names an in-progress refusal, and the import
    panel explains the new `too many events` error.

## 0.42.2

### Patch Changes

- The invite builder's Message section can now copy a household's invite
  message, so an organiser can send it without leaving the Invite module. It
  offers a household picker, a preview of the whole message and a copy button.
  With no household chosen the copy carries `[household code]` in place of the
  code and marks nothing sent. The copy sends the saved first line and waits
  while the typed one differs. An owner's copy marks the household sent, as the
  copy in Guests → Households does.

  A co-host's copy in Guests → Households no longer sends the owner-only
  mark-sent request or shows the household as sent. A copied household stays
  "Sent" when Households is left and opened again. A re-mint drops the cached
  guest and household lists, which otherwise kept offering the old codes.

## 0.42.1

### Patch Changes

- The Budget tab reads and writes every amount in the wedding currency's own
  minor unit. The add-item estimate, the Est, Quote and Actual cells, the payment
  amount and the budget total parse with `parseMinor` and open at their stored
  figure with `minorToInput`, where they multiplied and divided by a fixed 100: a
  JPY wedding stored ¥50,000 as 5,000,000 minor units, and a KWD one was ten times
  too small. Every money input takes `step="any"`, so a three-decimal amount no
  longer stops the add-item and payment forms submitting. The Overview's budget
  card and its agenda's payment rows format through `formatMinor` for the same
  reason.

  A payment with no amount is refused instead of being saved as zero, and the
  payment form keeps what was typed when it is refused.

## 0.42.0

### Minor Changes

- Tell a wedding's organisers when guests change their RSVPs.

  - `@cire/db`: migration 0068 adds `rsvp_changes` (one row per guest-side RSVP change: household, guest, event, kind and time; an AUTOINCREMENT `seq` as the read cursor) and `host_rsvp_notices` (each organiser's read marker, digest marker and digest switch, per wedding).
  - `@cire/api`: `POST /api/rsvp` logs each new or edited reply in the reply's own batch (dietary content is compared, never stored). `GET /rsvp-changes` and `POST /rsvp-changes/seen` serve every role that reads RSVPs; `PUT /rsvp-changes/digest` is the owner's and editors' own switch. The daily cron mails each wedding's owner and editors a count of the changes since their last digest (no guest names) and deletes change rows after 90 days. Removing a co-host deletes their notices row.
  - `@cire/host`: an "RSVP changes since your last visit" card on the Overview with the daily-email switch, and "New" badges on changed rows in the RSVP table until the organiser opens it.
  - `@cire/invites`: the privacy notice names the record of when a household's replies changed and its 90-day window.
  - `@cire/api`: `POST /api/rsvp` gets the same per-IP limiter as the other guest writes (20 a minute).

## 0.41.0

### Minor Changes

- Price a budget line per head. A couple enters a price per guest and can limit
  the line to some of the wedding's events; the line's estimate is that price
  times the guests at those events, counted from the RSVPs on every read. While
  RSVPs are open it prices the guests expected to come (invited and not
  declined) and shows the confirmed figure beside it; once the RSVP deadline has
  passed it prices the confirmed guests. A guest at several of the line's events
  counts once, and the host preview household and withdrawn invites are left
  out.

  - `@cire/db`: migration 0067 adds `budget_items.unit_price_minor` and
    `budget_items.per_head_event_ids`. The sample wedding's catering line is
    seeded per head.
  - `@cire/api`: the budget create and update bodies take
    `perHead: { unitPriceMinor, eventIds? } | null`; a picked event from another
    wedding is a 400 `unknown_event`. The budget snapshot adds each item's
    `unitPriceMinor`, `eventIds` and `headcount`, plus the wedding's `events` and
    `rsvpsClosed`.
  - `@cire/host`: the Budget tab shows a per-head line's price, headcounts and
    amounts, edits them from a panel on the row, and refetches a budget holding a
    per-head line each time it opens.

## 0.40.0

### Minor Changes

- Mark plus-ones in the organiser RSVP table and the guest exports. `GET /rsvps`
  entries carry the inviter's name (`plusOneOfName`); `rsvps.csv` and
  `guests.csv` gain a last "Plus-one Of" column and list each plus-one after the
  guest who brought them; the RSVP report's Recorded By says "Household" for a
  reply the household gave for its plus-one. The RSVP table marks a plus-one's
  row "Plus-one of <inviter>", badges a household-given reply Household-entered,
  finds plus-ones by search, and records a plus-one's reply without the dietary
  fields the organiser route refuses, warning before a save clears ones the
  household gave.

## 0.39.1

### Patch Changes

- Store plus-ones and serve them through the cire API. A plus-one is an
  ordinary `guests` row that points at the guest who brought them
  (`plus_one_of_guest_id`, migration 0066), and `plus_one_allowed` holds an
  editor's permission. Editors set it per guest or per household; the household
  names, renames and removes its plus-one on the invite until the RSVP deadline,
  behind a per-IP limiter, and an editor can correct a plus-one's name at any time.
  A plus-one's reply is stamped `consent_source = 'inviter_attested'`, and the API
  refuses dietary data on it, on the organiser's recording route as well, until
  the invite carries wording for that attestation. The change pipeline never matches a plus-one: they follow their
  inviter, and the organiser's guest editor leaves them out of its draft.

## 0.39.0

### Minor Changes

- Let editors choose who may bring a plus-one from the Households tab: a
  switch per guest, and "Allow everyone" / "Allow no one" per household.
  A plus-one's row sits after the guest who brought them and is named as
  theirs. Turning permission off over a named plus-one asks first, naming
  them, and sends the plus-ones it showed as the confirmed list, so the API
  refuses if the household has changed them and the portal asks again.
  Viewer co-hosts see the switches read-only.

## 0.38.1

### Patch Changes

- The invite builder's section nav drops its visibility dots. A section that
  guests will not see — switched on but empty, or switched off — has its label
  faded and marked with an eye-off icon instead, on the tabs and on the
  narrow-layout menu trigger, and each accessible name still says which reason.
  A selected tab keeps its gold wash, and its ink moves from `text-gold` to
  `text-gold-ink`; a selected, hidden tab fades that ink to 80%.

## 0.38.0

### Minor Changes

- The guest invite gains an optional FAQ section under the events: questions the
  couple answers for their guests, each answer opening from its question.

  Migration 0064 adds the `wedding_faqs` table (question, answer, `sort_order`,
  indexed on `(wedding_id, sort_order, id)`) and the section's switch,
  `faq_visible` on `wedding_invite_customisations` (NOT NULL, default on, no
  backfill). A wedding holds at most 30 entries; a question is at most 200
  characters and an answer at most 1000, both required. The organiser writes them
  through `POST /invite/faqs`, `PUT /invite/faqs/:faqId`,
  `PUT /invite/faqs/order` and `DELETE /invite/faqs/:faqId` (owner and editors),
  and reads them with `GET /invite?include=faqs`. `PUT /invite/visibility` takes
  `faq`. The claim response carries `faq: { visible, entries }`, with no entries
  while the section is switched off; the public invite read never carries them.
  `VISIBILITY_SECTIONS` in `@cire/theme` gains `faq`.

  The builder gets a FAQ tab between Events and Closing with add, edit, delete and
  drag-to-reorder; entries apply at once, and the switch saves with the others.
  Both design packs render the section on the events section's surface. The dev
  seed carries three entries.

## 0.37.1

### Patch Changes

- Link the three places that shape a household's invite message.

  The message's first line is written in the invite builder's Message section,
  the code on its last line takes the style chosen at creation and changed in
  Invite → Codes, and the message is copied from Guests → Households. Each of the
  three now carries a line naming the other two. A place the reader's role cannot
  open is named without a link, with the role that can.

  A link that crosses modules lands on its sub-tab in one move rather than
  stopping at the module's default view first — these links and the Overview
  cards alike. A link that leads to the message editor opens the builder on its
  Message section. Focus moves to the new view's heading.

  On Guests → Households, "Copy message" now waits until the host's own first line
  has loaded. Before, a copy made the moment the cached list appeared could send
  the default line instead.

## 0.37.0

### Minor Changes

- The invite's hero, Our Story and closing section each get a visibility switch,
  so an organiser can hide a filled-in section and bring it back with its content
  intact. A section renders on the guest invite only when it is switched on and
  has content; switched on but empty still renders nothing, and the builder says
  why.

  Migration 0063 adds `hero_visible`, `story_visible` and `footer_visible` to
  `wedding_invite_customisations` (NOT NULL, default on) and sets each existing
  row's switches to what the emptiness check gave before it: content ⇒ on, no
  content ⇒ off. `PUT /api/organiser/weddings/:weddingId/invite/visibility` takes
  a partial `{ hero?, story?, footer? }` of booleans (owner and editors). The
  organiser read returns `visibility` for all three; the public read returns the
  hero and story switches and leaves out a switched-off story's content, a
  switched-off hero's subtitle and the organiser-only `inviteMessage`; the claim response's `closing` gains `visible`
  and carries no content when it is off. `@cire/theme` exports
  `VISIBILITY_SECTIONS`, `SectionState` and `sectionState`. The builder shows a
  "Show on the invite" switch, a three-state badge and a reason line on each of
  the three sections, and saves the switches with the rest of the draft.

## 0.36.4

### Patch Changes

- The claim and welcome panel is one component in every invite design, and it
  holds the household's controls.

  - `@cire/invites`: `LoginSection` takes a `layout` (`band` for classic, `panel`
    for gala) and draws the panel for both packs; gala no longer keeps its own
    copy. The Pulse account link moves from the bottom of the events section into
    the welcome panel, above "Not {name}? Sign out", and stays lazy: its chunks
    start downloading when a claim or session restore begins, never at idle for
    every visitor. The panel now sends the sign-out revoke (and, outside host
    preview, ends the account link's OSN sign-in) and records the restore hint
    itself.
    Classic's claim headings follow the organiser's heading typography, as gala's
    already did.
  - `@cire/theme`: the typography fallback guard also scans
    `cire/invites/src/components`, where the claim headings now live.
  - `@cire/host`: comment only — `design-layout.ts` names the shared panel.

## 0.36.3

### Patch Changes

- Enforce the Content-Security-Policy on both cire portals.

  Each portal's full policy moves from `Content-Security-Policy-Report-Only` to
  `Content-Security-Policy`, so the browser now blocks scripts, connections,
  frames and form targets the policy does not allow, instead of only reporting
  them. The three-directive enforced line it replaces is gone; its directives
  are part of the full policy.

  The organiser portal's enforced `img-src` adds `https:`, because the registry's
  shop link picker shows candidate images from each shop's own host. A second,
  report-only header keeps the tight `img-src` (without `https:`), so every image
  that loads only because of `https:` still files a report. The vendor portal
  enforces its policy unchanged and ships no report-only header.

  The organiser portal's events list paints dress-code swatches with
  `background-color` instead of the `background` shorthand, so a stored colour
  can no longer load an image.

## 0.36.2

### Patch Changes

- Reverting a change now restores only the half of the wedding it saved. An
  events change puts the schedule back and invites again the guests who were
  invited to an event it re-creates and still exist. A guests change puts back
  households, guests and invitations against today's schedule: attendance follows
  a renamed event by its Event ID, invitations to an event deleted since are
  dropped, and invitations to one created since are kept. Before-images now record
  households with no guests, so a revert no longer deletes them. `/changes/list`
  rows carry `scope`, the revert confirm names only the halves it restores, and a
  revert that would pass the guest cap answers 402.

## 0.36.1

### Patch Changes

- Show dietary requirements the page build does not know yet. The vocabulary grows on the server first, and an open page keeps the build it loaded with, so a saved answer can carry a key that build lacks. `presetLabel(key)` in `@cire/dietary` labels such a key from its own words (`no_pork` reads "No pork"), and `presetLabels` and `formatDietaryCell` now list it after the known ones instead of dropping it. The organiser's RSVP table, search and picker summary show it, so a row whose only answer is such a key no longer reads "--". The guest sheet shows it as a checked pill the guest can untick.

  The privacy-choices dialog's withdrawal sentence now reads "Turning something off takes effect at once; the page may reload. Data already sent can't be recalled."

## 0.36.0

### Minor Changes

- An owner or editor can now hide a guest's gift note from the couple's gift log,
  and show it again. Migration 0062 adds `note_hidden_at` and
  `note_hidden_by_osn_profile_id` to `registry_claims` and
  `registry_contributions`. `POST /api/organiser/weddings/:weddingId/registry/gifts/:kind/:giftId/note-hidden`
  takes `{ hidden }` (owner and editors) and answers `{ ok, note, noteHidden }`.
  The gift log sends a hidden note as `note: null` with `noteHidden: true`, and
  `gifts.csv` prints `Note hidden` in its Note cell. The words stay in the row, so
  the guest's own view and a data-subject request still return them, and the
  retention sweep deletes them with the gift as before. The portal shows "Hide
  note" under a note and "Note hidden" with "Unhide" once hidden; a viewer sees
  "Note hidden" and no control.

## 0.35.32

### Patch Changes

- Page the gift log on its own route, and lay the RSVP tables out fixed.

  "Load more gifts" now calls `GET /api/organiser/weddings/:weddingId/registry/gifts?offset=`,
  which answers `{ gifts, giftsHasMore }` from the gift log's own two reads, run
  together. It used to call the whole registry snapshot again with
  `?giftsOffset=`, re-reading settings, items, claim counts, currency and totals
  for every page and then discarding them. `GET /registry` now always carries
  page one and takes no offset. The offset must be plain digits or it reads as
  page one, so `1e9` no longer means offset 1. Past the offset cap the log answers
  an empty page, and the page whose successor would pass the cap reports no more,
  so the portal stops instead of appending the last page again on every click.

  The organiser RSVP tables use `table-layout: fixed` with set column widths
  (Guest 12rem, Household 9rem, Status 9rem, Actions 8rem, Dietary the rest), so a
  search keystroke no longer makes the browser measure every remaining cell to
  size the columns. The columns hold still while the list narrows, the text cells
  break a word too long for their column, and a phone scrolls the table sideways
  from a 45rem floor (37rem for a viewer, who has no actions column).

## 0.35.31

### Patch Changes

- Point each portal build's Content-Security-Policy at its own cire-api.

  `public/_headers` is the production policy, and it shipped unchanged to the
  dev tier, whose portals call `api.dev.cireweddings.com` — an origin the policy
  did not allow — and sent their violation reports to the production collector.
  The build now rewrites `dist/_headers` so `connect-src`, `img-src`,
  `report-uri` and `Reporting-Endpoints` name the origin of the
  `PUBLIC_CIRE_API_URL` the bundle was built with, and fails if no client script
  names that origin. A production build leaves the file exactly as committed,
  which no longer lists `http://localhost:8787`. Both policies stay report-only.

  The account avatar falls back to the initial when its image fails to load,
  including when the CSP blocks its host.

## 0.35.30

### Patch Changes

- Every test mock of `lib/api` now spreads the real module. Tests only; no
  runtime change.

  Eleven suites mocked `lib/api` with an object that listed a few exports, so
  any export they left out was missing from the mock. A component that began
  calling one would throw inside its own `try`/`catch` and render "Could not
  load", which reads as a fetch failure rather than a mock gap. Each suite now
  spreads `vi.importActual` and keeps its overrides as they were;
  `ChangeHistory.test.tsx` uses the shared `organiserApiMock()`. The two
  browser-tier suites use the same form.

## 0.35.29

### Patch Changes

- Check every in-app guest and schedule save against the state the editor loaded.

  - The change head is a digest over every committed change. It now moves on each apply and each revert, whatever order they commit in. Before, it was the id of the newest change, which a revert of that same change left in place.
  - New `GET /api/organiser/weddings/:weddingId/changes/head`. Each editor reads it before loading its rows, then reloads those rows fresh.
  - The editor draft body must now carry `baseRevision` and `removeManual: true`. Preview answers 409 `stale_draft` when the head has moved since the load. This stops a household that a co-host saved in the meantime from being planned away as a removal.
  - `/events` is now `no-store`, like `/guests` and `/households`.
  - The guests editor saves with `scope: "guests"`. On that scope, a stale event or an attendance name that no longer resolves is refused, instead of dropping the invitation.
  - An editor save that empties every event or every household must echo the preview's `clears` counts back as `confirmClears`. The preview names that loss in its own warning.
  - If the reload after a successful save fails, the editor drops its draft instead of leaving it saveable.
  - Revert refuses a change that is not `applied` (409).

  Deploy `@cire/api` to production before `@cire/host`.

## 0.35.28

### Patch Changes

- Two organisers editing the gift registry settings at once no longer undo each
  other. The settings tab now saves only the fields the couple changed, each with
  the value they saw before changing it. A tab left open can no longer re-publish a
  list or restore an address a co-host withdrew. When someone else has saved the
  same field in the meantime, the API refuses with 409 `settings_changed` and
  returns the current row, and the tab shows their change while keeping what was
  typed.

  The registry snapshot and the settings save no longer send the Stripe account id
  or the payouts flag to every co-host. They send `stripeConnected` in place of the
  id. "Check again" now also notices an account Stripe no longer knows.

  The gift list, the checklist and the budget reorder the same way the schedule
  does: drag a grip, or use the arrow keys or the screen-reader move buttons.
  Focus stays on the moved row, each move is announced, and a failed save
  withdraws the announcement.

## 0.35.27

### Patch Changes

- The host portal now holds a wedding's cached rows only while that wedding's
  dashboard is open. Guest names, vendor contact details, budget figures and the
  gift log are dropped the moment the organiser moves to another wedding, back to
  the list, to Security, or signs out. A request that was still in flight when
  they left cannot bring the rows back.

  The dashboard is now keyed on the wedding id, so switching weddings mounts a
  fresh dashboard. Before, the Overview kept showing the previous wedding's date
  and replies after a switch.

  When the API refuses a wedding request with 403, or the tab comes back into
  view after a minute, the portal reads the wedding list again. A wedding the
  organiser was removed from closes and its rows are dropped. So does a wedding
  where their role no longer includes the dashboard.

  Two requests are gone. Replying to a vendor enquiry no longer reads the whole
  thread again, and adding a vendor from the directory puts the returned row
  straight into the vendors list.

## 0.35.26

### Patch Changes

- Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner. In
  `@tools/pr-metrics` the default repository and the test fixtures' owner login
  now use the new name, so the same-repository check matches what the GitHub API
  returns.

## 0.35.25

### Patch Changes

- Point code comments at the wiki's new layout: one folder per product and
  `shared/` for what applies to all of them. Cire's pages now live in
  `wiki/cire/`, so `wiki/systems/cire-auth.md` now reads
  `wiki/cire/cire-auth.md`, and the session-metrics page moved to
  `wiki/conventions/`. Comments only; no behaviour changes.

## 0.35.24

### Patch Changes

- The organiser portal's module icons are now drawn icons at one size, and each
  one says what its module is.

  They were single Unicode characters (`◈ ◇ ✓ $ ⬡ ⊞ ✎ ✦ ✧`) sized three different
  ways. Unicode has no shopfront, gift box or plain gear at a matching weight, so
  they are now `lucide-solid` icons, imported one at a time: a calendar for
  Events, a checklist, a piggy bank for Budget, a shopfront for Vendors, a gift box for Registry, people for Guests, an open envelope for
  Invite and a gear for Settings. Overview keeps its `◈`, redrawn as an SVG in
  the same stroke so it matches the set.

  Every surface that marks a module — the rail, the narrow sheet and its trigger,
  the command palette and Overview's agenda — draws the icon through one
  `ModuleIcon` component at one size token, `--size-icon: 1.125rem`, a little
  larger than before. The command palette's other rows (weddings, theme,
  security, sign out) moved to the same set so the list reads as one system.
  Every icon stays `aria-hidden`; the row's text carries the meaning.

  The bundle grows by 3007 bytes gzip, and the `cire/host` size budget is
  re-baselined to 252653 bytes.

## 0.35.23

### Patch Changes

- Cover `rsvps.dietary_presets` end to end, and fix the two defects the coverage
  found. Special-category data under GDPR Art. 9 behind an Art. 9(2)(a) consent
  gate, and its failure mode is silent: `parsePresets` is total, so a broken round
  trip returns `[]` rather than throwing, and a reopened gate stores the data with
  no consent record while every existing test stays green.

  **Two source changes, not tests alone.**

  - `@cire/api`: a reply with `status: "declined"` no longer bumps the
    `cire.rsvp.dietary_preset.selected` counter. The counter answers "how many
    plates need this", and a guest who is not coming needs none. Only the metric
    moves — a declined reply still stores its presets, and the 422 consent gate
    still applies to it. `maybe` keeps counting, and the counter's description
    says so.
  - `@cire/invites`: `isValidClaimResponse` now checks the `dietaryPresets` and
    `dietaryConsentCurrent` its return type already asserted. Preset keys are
    checked as strings rather than against the closed vocabulary on purpose: both
    callers read an invalid response as "no session", so a key added server-side
    would otherwise strand a guest on a site that had not redeployed yet.

  **A metrics test harness for `@cire/api`.** Cire's counters resolve through
  OpenTelemetry's global provider, and with none installed that is the NoOp meter
  — so before this a metric test passed with the metric call deleted. `bun test`
  now preloads `tests/test-helpers/metrics-harness.ts`, which installs an
  in-memory `MeterProvider` before the first instrument is built and exposes
  `counterValue(name, attrs)`. Adds `@opentelemetry/sdk-metrics` and
  `@opentelemetry/api` as devDependencies of `@cire/api`.

  **Coverage**, each case verified by reverting the behaviour it describes:
  the organiser route's 422 gate for a preset-only reply; the `cire/host`
  record-a-reply editor's consent-visibility rule (with a viewport helper, since
  the picker collapses behind a popover above 48rem); `dietaryConsentCurrent` in
  both the claim and RSVP services; presets through both export paths (the caterer
  CSV and the dashboard view); the `schemas/rsvp.ts` preset union and its length
  cap; the preset counters and the `dietary_consent` blocked reason; and the
  `cire/landing` demo's picker and free-text reveals.

## 0.35.22

### Patch Changes

- Three fixes to the guest invite, two of them geometry measured in the browser
  tier rather than asserted in jsdom.

  **The Respond label no longer clips at 320px** (#1107). The answer button
  carried `overflow-hidden` for the confirmation fill that sweeps across it, which
  also made it a scroll container — and a scroll container's automatic minimum
  size is zero. As a `flex-1` item beside an "Event Details" button carrying
  `whitespace-nowrap`, it absorbed the whole shortfall: at 320px inside the events
  section's own `px-6` it rendered 60px wide, of which 42px was padding and border,
  leaving an 18px box for a word needing 46px. `overflow-clip` clips the fill to
  the same rounded box without making the button a scroll container, so it keeps
  the minimum width of its own label; the row now wraps and each button takes the
  full 222px. Both labels are measured, and the harder one is not the one it looks
  like: "RSVPs closed" is the longer line but holds a space and so breaks, while
  "Respond" is one unbreakable word and therefore the larger minimum.

  **The closing band stops growing above 1536px** (#1077) and settles onto its
  design pack's events-column token — `column-xl` (640px) in `classic`,
  `column-2xl` (960px) in `gala`, centred in both. On a 2560px display the sign-off
  rendered 2560×765 against event cards in a 640px column; capped it is 640×320 and
  960×480. Below 1536px nothing changes. One custom property carries the width and
  it resolves the pack's own token, so the band, the column and the section's
  `contain-intrinsic-size` reserve cannot disagree. `sizes` restates the cap in
  pixels — an `img` attribute cannot read a custom property — and a drift guard
  reads the token block in `global.css` to keep the two in step.
  The band eases across the boundary on `max-width`, clamped by the global
  reduced-motion rule. This reverses the band's original full-bleed intent, so the
  component's doc comment, the host builder's miniature and both wiki pages say the
  new rule.

  **The RSVP deadline notice stays a `<p role="status">`** (#1113), with the reason
  on the `role` line: the sentence rewrites itself under a guest who is only
  reading, and `<output>` is form-associated. No markup change.

## 0.35.21

### Patch Changes

- **The copied invite message says what the code is.** Line 3 was the bare claim
  code, so a guest who has never used the product had nothing telling them what
  the string was for. It now reads `Your invitation code: <code>`, in the same
  words as the guest site's own field. The label is composed around the code
  rather than written into the default prose, so a host who replaces line 1 still
  sends a labelled code; the message stays three lines. The organiser-facing
  `Family Code` column keeps its name — it is read by the person managing the
  list, not by the guest.

## 0.35.20

### Patch Changes

- Give the guest sheet its width cap back as a class, and put a real target size
  under every borderless icon button.

  **The cap.** `AnimatedModal` carried its 480px cap as an inline `max-width`
  because `shadcn/no-restyle` rejected `max-w-column-md` on a `<Modal>`. The
  diagnosis that led to the inline style was wrong in a way worth recording: the
  allow list _is_ consulted for a class the grammar cannot classify — what failed
  was naming the family on the rule's top-level `allow`, which a `contracts`
  entry's own `allow` **replaces** rather than extends, and `Modal` is inside one.
  Named on that contract, the class lints clean. The rejected set is also wider
  than it looked: every `max-w-*` built from a custom `--container-*` entry is
  unclassified, the contract's own `max-w-ui-*` included, so both families are
  named there. A browser test now asserts the panel resolves to 480px, which is
  the thing an inline style and a rem step cannot be told apart by.

  **The target size.** `size="icon"` on a borderless variant set no height and no
  vertical padding, so the box was the glyph's line box and nothing more —
  measured at **22.3 × 18.8 px**, under WCAG 2.2 SC 2.5.8's 24px minimum in both
  axes. The events drag grip, which is a row's only pointer affordance for
  re-ordering, carried a comment asserting a `py-2` that was not there. The floor
  is now `@cire/ui`'s (`min-h-6 min-w-6`), so every borderless icon button gets it
  at once; a floor rather than a fixed size, so the call sites that already ask for
  a larger target still win. `EventsEditor.grip.browser.test.tsx` measures it, and
  fails at 22.3px without the fix.

## 0.35.19

### Patch Changes

- First pass of the `@shadcn/lint` migration across the cire surfaces.

  Arbitrary values move onto the contract's scales; call-site classes that a
  shared component already applies are dropped. Values built from `var()`,
  `calc()` or `clamp()` are exempt by configuration and untouched — a value that
  reads a runtime custom property is the opposite of an off-token hardcode, and
  `englishstreetventures/osn#1048` scopes them out. That matters most in `cire/invites`, whose
  invite heading scale is computed at runtime from the wedding's own palette.

## 0.35.18

### Patch Changes

- 36 more `@shadcn/lint` sites in the organiser portal, including a call site that
  was reinstating a fixed contrast defect.

  **`ChangePreview`'s confirm button carried `hover:bg-gold-dim`.**
  `cire/host/tests/styles/tokens.test.ts` names that exact pairing as one of three
  defects its conformance sweep found — _"the same button's hover, `bg-gold-dim`
  composited over the page, at **1.80:1** in dark"_ — and records `--gold-hi` as
  the token that fixed it. `primary`'s hover is
  `base:hover:bg-ui-accent-strong`, which is `--gold-hi`. The call site was
  overriding the fix back out, on "Apply changes" and "Confirm & save". It was the
  last surviving instance in the package.

  **Two changes are visible and worth knowing about.** Eight glyph buttons
  hand-drew a disabled state over Button's `base:disabled:opacity-40` — six as
  `disabled:opacity-30`, two as an unconditional `opacity-60` on permanently
  disabled buttons, three numbers for one state. They take the component's 0.40
  now. Three sites weakened `quiet`'s `base:hover:border-ui-accent` to `gold/40`,
  `/50` and `/60`; those go to full-strength gold.

  The rest are restatements of a default (`gap-2` against `base:gap-2`;
  `border-border` against `base:border-ui-hairline`, which `global.css` maps to
  the same `var(--border)`; nine bare `transition` classes against
  `base:transition-colors`, each checked for a non-colour hover first), and three
  provable no-ops: two `text-[1em]` (an `em` font-size _is_ the inherited size)
  and a `font-normal` on a `<Td>`, which no user-agent bolds.

## 0.35.17

### Patch Changes

- The four cire surfaces stop restyling shared components from outside

  63 `shadcn/no-restyle` reports and 8 `shadcn/no-arbitrary-values` reports across
  `@cire/host`, `@cire/invites` and `@cire/landing`, resolved by naming the design
  rather than by suppressing the rule. Both are zero for `cire/`.

  `@cire/ui`'s `Button` gains five variants and a size, each a treatment that
  call sites were spelling by hand and disagreeing about:

  - `choice` — one option among several, marked through `aria-pressed` **or**
    `aria-checked` so a toggle group and a radio group look the same. Four call
    sites had four different marks and two hand-rolled gold focus rings, which
    the shared base already draws from `--ui-focus`.
  - `tile` — the control that _is_ a block: a wedding card, a setup step, a
    collapsed section menu, the palette chip. Past a certain size a hairline
    stops describing a target. Four sites had picked `surface/30`, `surface/40`
    and `bg/30` between them.
  - `quietDanger` — `bareDanger`'s reasoning for a worded action that needs a
    box. A column of red-outlined buttons down a table reads as an error state.
  - `dashed` — the empty slot. A dashed box promises that something appears; a
    solid one promises that something happens.
  - `touchLink` — `subtle` with the underline at rest rather than on hover, for
    `@cire/invites`, which is read on a phone where a hover-revealed underline
    never appears.
  - `size="swatch"` — one hairline of padding for a control whose content is the
    picture, so the border frames it rather than boxing a label.

  Three `Modal` call sites take `presentation` instead of a class list: the guest
  sheet, the demo sheet and the events drawer. The consent dialog takes
  `presentation="sheet" surface="ground"`, because its own category rows are
  raised surfaces and a panel painted the same colour stops them reading as rows.
  `@cire/invites` and `@cire/landing` map `--ui-radius-sheet` to the 28px grip
  their sheets were writing as `rounded-t-[1.75rem]`.

  The remaining arbitrary values become named theme entries — `--blur-scrim` and
  `--text-glyph` in `@cire/host`, `--drop-shadow-pin` and `--blur-ground-shadow`
  in `@cire/invites`. The two `before:content-['•']` warning lists become real
  `<ul class="list-disc">` lists: a flex item is blockified and loses its
  `::marker`, which is why the bullet was generated content in the first place,
  and generated content is read out as content by some screen readers.

## 0.35.16

### Patch Changes

- Co-hosts are added as viewers and their role is set from a dropdown on their
  row, which also carries `helper` — the run-sheet-only seat the API has had
  since the role gates landed and nothing could assign.

  The portal's role checks are now one exhaustive decision in
  `cire/host/src/lib/wedding-roles.ts` rather than four comparisons spread
  across the components. The one it replaces was `role !== "viewer"` meaning
  "may edit", which handed every write surface to any role it had not been
  written against — a helper, and anything the API might send next.

  Promoting a seat to `editor` asks first; a demotion does not. A helper opens
  onto what their seat covers instead of a dashboard whose every panel would
  answer 403, and is offered neither the invite preview nor the palette's
  module rows.

  On the API, which stored values a route may write is now a map with one
  answer per value the column holds, so a role added to `wedding_hosts.role`
  cannot become assignable by silence. A roleless add lands on `viewer`
  instead of `editor`.

## 0.35.15

### Patch Changes

- Self-serve upgrade checkout: a cire host can buy a locked module (`vendors`,
  `registry`) instead of waiting for an operator to run `grant-entitlement.ts`.
  Pressing Upgrade on the faded nav row opens a dialog that prices the module
  from Stripe, starts a platform Checkout, and the entitlement is granted by a
  signature-verified webhook.

  Two Stripe relationships now exist and are deliberately kept apart. Gifts stay
  Connect — the couple are the merchant of record and the charge is direct on
  their own account. An upgrade is the opposite: cire is the merchant, so it has
  its own endpoint (`/api/stripe/platform-webhook`) with its own signing secret.
  A Stripe endpoint is scoped either to the platform or to connected accounts and
  each carries a different secret, so an upgrade branch inside the Connect route
  would have been a branch no event could reach.

  New tables (migration 0060): `wedding_upgrade_purchases`, because
  `wedding_entitlements` is keyed (wedding, entitlement) with
  `onConflictDoNothing` and a second purchase of a held key would vanish with no
  record that money moved; and `platform_sales`, deliberately outside the wedding
  cascade, since the record of money cire took must not die with the wedding row.

  No money amount is stored in the repository — a catalogue entry names a Stripe
  Price id supplied per deployment and the amount is read back from Stripe. Both
  halves are key-optional and fail-closed: no `STRIPE_SECRET_KEY` and the routes
  are not mounted; no Price for a key and it is not purchasable. Absent
  configuration never means free.

  `cire/api/src/routes/payment-webhook.ts` is retired — a provider-neutral 501
  skeleton nothing enabled, and two webhook landing spots is the ambiguity that
  gets the wrong one wired in a year.

  Deployments need `STRIPE_PLATFORM_WEBHOOK_SECRET` (a second dashboard endpoint,
  not the Connect one's secret) and `STRIPE_UPGRADE_PRICE_*` vars before anything
  is for sale. See `wiki/systems/cire-upgrades.md` and the new §3.9 in
  `wiki/runbooks/production-deploy.md`.

## 0.35.14

### Patch Changes

- Overview stops printing its own name and description under the shell's.

  The host Overview read "Overview / Your wedding at a glance / OVERVIEW / Your
  wedding at a glance" before any content, at every width. `ModuleShell` renders a
  panel header for every module — an `<h2>` of the module's label and a `<p>` of
  its `hint` — and Overview then led with a `SectionIntro` carrying the same two
  strings word for word. The `SectionIntro` goes; the shell header stays, which is
  what every other module already shows.

  The sentence under the old title goes with it ("The headline numbers — how long
  to go, who's replied, and what's next. Dig into any module from the sidebar."):
  it was a third line of preamble above the numbers it described.

  `module-nav.ts` is untouched. Its `hint` is one string with four readers — the
  rail's tooltip, the narrow sheet, the command palette and this panel header — so
  rewording it to dodge a collision with one page's own title would have changed
  the other three for no reason.

  `Overview.header.test.tsx` renders the real shell around the real Overview,
  which is the only place the duplicate existed: the phrase now appears exactly
  once, the module is named once above the content, and every module's header is
  checked against `MODULE_NAV` so the shared header still names all of them.

## 0.35.13

### Patch Changes

- Drop the "Modules" caption from the narrow-viewport nav trigger
  (englishstreetventures/osn#1068). The hamburger glyph already says the button opens a
  navigation menu, so pairing it with a trailing "Modules" caption read as a
  second, sibling destination next to the current module's name. The caption
  is gone; the trigger now carries an explicit `aria-label` ("Open wedding
  navigation, currently " plus the module name) so its accessible name still
  says what it does instead of just naming the page you're already on.

## 0.35.12

### Patch Changes

- Store dietary requirements as structured presets alongside the free text.

  A new `@cire/dietary` package holds the closed vocabulary — sixteen keys in two
  bands, diet and allergies — and the serialise/parse helpers every surface shares.
  Migration `0059` adds `rsvps.dietary_presets`, a canonically-ordered comma-separated
  key list; `rsvps.dietary` now carries only what a guest typed under "Other".

  The Art. 9(2)(a) consent gate widens to cover presets, because a preset is no less
  special-category than the sentence it replaces: `halal` and `kosher` reveal
  religious belief, `nuts` and `shellfish` reveal health. Both the guest and the
  organiser-attested paths reject (422) a reply carrying either kind of dietary data
  without consent, and `DIETARY_CONSENT_VERSION` moves to `2026-09-17` for the new
  copy. The caterer CSV keeps its existing per-event column — presets and the "Other"
  text render into it as one list — so saved spreadsheet formulas still work.

## 0.35.11

### Patch Changes

- Rename the change-apply response's `summary.importId` to `changeId`. Every request body and the
  preview response on `/api/organiser/weddings/:weddingId/changes/*` already called it `changeId`,
  so a caller had to read one name out of the apply response and post the other back. Service-layer
  `importId` names are unchanged — they name a row in the `imports` table, which keeps its name.

## 0.35.10

### Patch Changes

- Follow the `@osn/ui` split and the `--osn-*` → `--ui-*` token rename.

  `@cire/ui` and the four cire surfaces import the primitives from `@shared/ui`
  now, and each app's contract block maps its palette onto `--ui-*` instead of
  `--osn-*`. `@cire/ui` keeps its own identity unchanged — it is cire's house
  style (gold primary, 4px corners), which is one product's chrome and belongs
  to that product.

## 0.35.9

### Patch Changes

- cire's arbitrary type values move onto the contract's scales

  `scripts/codemod-scale.ts` applies `SCALE_MIGRATION` from
  `@shared/design-tokens` to `text-[…]`, `tracking-[…]` and `leading-[…]`. Run
  across the four cire apps it rewrote **957** values in 97 files, and it is
  idempotent — a second run produces no diff.

  It skipped 37 computed values and named every one of them. Those are the
  per-wedding heading scales —
  `text-[calc(clamp(2rem,5vw,3rem)*var(--invite-heading-scale,1))]` and relatives —
  where the bracket body reads a custom property an organiser sets, so there is no
  single size to snap to. Snapping one would delete a feature people are paying
  for, which is why the skip report is printed rather than the difference between
  the totals being something a reviewer has to notice.

  Four values are left because the table has no entry for them, all `em` units.
  `em` is relative to the parent's size, so it is a genuinely different thing from
  the `rem` steps the scale is written in; an unmapped value is a gap in the table
  and therefore a decision, not something a script should round.

  Two drift guards named the old strings and now name the new ones. Neither
  behaviour changed: `RsvpModal`'s dietary input still steps up to 16px on mobile
  to stop iOS zooming on focus, and `FilterRail`'s category glyphs are still
  there.

## 0.35.8

### Patch Changes

- Nine `Modal` call sites were being silently overruled by the component's own defaults

  `Modal`'s defaults are `base:`-prefixed — `:where(…)`, zero specificity — so
  that a caller's utility wins. That only holds when the caller's utility is
  _plain_. A `base:` one ties, and a tie is resolved by Tailwind's stylesheet
  order, which is neither the class-attribute order nor anything the call site can
  see: `.base\:max-w-ui-sm` is emitted after `.base\:max-w-lg`, so the component
  beat its own caller with every string assertion still passing.

  The consent preferences dialog was the worst of the nine — 480px instead of
  512px, and painted on `--ui-surface-raised` instead of the page ground, which
  put the panel on the same colour as the category rows inside it and stopped them
  reading as rows. On the one surface whose whole job is being legible.

  Also affected: `ImageCropModal` (30rem instead of 42rem), the events side drawer
  (30rem instead of 28rem, and it kept the square corners it asked to remove), and
  four more in `cire/host`. `DemoModal` in `cire/landing` was saved by coincidence
  — its `max-w-[480px]` lost to a default of exactly the same width.

## 0.35.7

### Patch Changes

- Stop `ModuleSidebar.story.tsx` re-theming the whole component lab.

  It imported `../styles/global.css` for the portal's shapes and spacing. That
  stylesheet declares a global `:root` mapping the `--ui-*` contract onto cire's
  ramp, and the lab builds its sidebar by importing **every** story module — so
  the block landed on the page whatever story was open, and being loaded after the
  lab's own stylesheet, it won.

  The effect: every `@shared/ui` component in every lab story rendered in cire's
  light palette, and `--ui-ink` did not follow the light·dark toggle at all,
  because cire's dark ramp keys off `data-theme` rather than the `.dark` class the
  lab sets. The story's comment already noted it "re-themes the chrome around the
  story"; the reach is the whole lab, permanently.

  The import is removed and the rule stated in the file: a story must not import a
  stylesheet that declares a global `:root`. What this bench gives up is the
  portal's shapes and spacing; what it exists for — layout, placement, timing and
  interaction — is unaffected.

## 0.35.6

### Patch Changes

- `@cire/ui` replaces the component sets `cire/host` and `cire/vendor` each kept a copy of

  Both portals deleted their `src/components/ui/` directory. Eight of the nine
  components were never cire-specific, only cire-_located_, and are `@shared/ui`'s
  now: `Field`, `Fieldset`, `Input`, `Textarea`, `Select`, `Notice`, `EmptyState`,
  `Chip`, `Stat`, `Meter`, `Table` and `SafeProps`. Three stayed, because the
  house style is genuinely the product's — `Button` (four gold variants,
  uppercase, tracked), `Card` and `Loading` — plus `UsernameInput`, whose raw-prop
  API a combobox needs and whose controlled `@shared/ui` twin cannot provide.

  **`@cire/ui` writes `ui-*` like any library.** That is what makes it
  renderable in all four cire apps rather than the two that happen to declare
  `--gold`: `cire/host`'s Button used `duration-(--dur-fast)`, and `--dur-fast`
  exists in neither `cire/invites` nor `cire/landing`. Transitions here are plain
  Tailwind durations now, so they no longer follow `--motion-scale` — a fixtures
  -page affordance nothing in any app writes, not a user-facing one.

  103 import sites across 35 files moved. Four props were renamed with them, all
  from a domain word to a contract role: `Notice`'s `error` tone is `danger`,
  `Meter`'s `gold` is `accent`, and `Chip`'s `live`/`active`/`quoted` are
  `success`/`pending`/`accent`.

  The 840 lines of component tests the two portals duplicated moved with the
  components rather than being deleted — 14 to `@cire/ui`'s new suite, the rest
  into `@shared/ui`'s unit tier, which goes from 224 tests to 261. They were written
  class-agnostic, so they ported almost verbatim.

  `@cire/ui/package.json` deliberately has no `version` field, so it stays an
  ignored package alongside its `@cire/*` siblings.

## 0.35.5

### Patch Changes

- cire adopts the new table-cell props, and 11 more invite buttons become `<Button>`

  21 class overrides on `Th` and `Td` in `cire/host` move to `@shared/ui`'s new
  `align`, `tone` and `valign` props, and three `<Table class="font-body">` drop a
  class the component now sets itself.

  11 more raw buttons in `cire/invites` are `<Button>`. The conversion codemod now
  refuses to touch a `<button>` carrying a "Deliberately not `@cire/ui`'s
  `Button`" comment — it had already converted the RSVP modal's submit back,
  undoing a documented decision about why that control uses `aria-disabled` for a
  _confirmed_ state, which must look most alive rather than faded.

## 0.35.4

### Patch Changes

- cire's two portals join the token contract, and it finds three contrast defects

  `cire/host` and `cire/vendor` now import `@shared/design-tokens` and map their
  ramp onto the `--ui-*` roles. The accent is **gold, not the brand green**:
  counted across both portals' components, gold appears in 422 colour utilities
  and the green in 8, so gold is what a shared component means by "accent".

  The eighteen shadcn semantic aliases each portal carried are gone. They were
  mapped against the day a shared component layer arrived; it arrived reading
  `--ui-*` instead, so they had become aliases nothing read — and a misleading
  set, sending `primary` to the green and `accent` to a neutral surface.

  **The conformance harness found three defects the hand-written pair table
  could not**, because it checks every ink against every ground rather than the
  subset somebody thought to list:

  - the primary button's label — `text-bg` on a gold fill — at **2.42:1** in
    light, against a 4.5:1 floor;
  - that button's hover, `bg-gold-dim` composited over the page, at **1.80:1** in
    dark, which is the most-pressed control in the portal going illegible the
    moment a pointer touches it;
  - `success` and `warn` on `bg-deep` and `surface-sunk`, two grounds the old
    table never paired them with, at 4.20–4.39:1.

  Two new ramp tokens fix the first two. `--on-gold` is the ink for a gold fill —
  dark in both themes, because gold is mid-lightness in both. `--gold-hi` is the
  emphatic step, and it goes _lighter_ in both themes where `--brand-hi` goes
  lighter in dark and darker in light: a brand fill carries a near-white so
  darkening adds contrast, and a gold fill carries `on-gold` so lightening does.
  Light `--success` and `--warn` drop 3% lightness.

  Both `tests/styles/tokens.test.ts` copies lose their pair tables and their
  alpha-compositing machinery to one `checkContractConformance` call. What is left
  is what the contract has no name for — the brand green's own pairs — and the
  ramp's shape. The stylesheet-parsing helpers they had each copied, and already
  diverged on, move to `@cire/theme` as `cssRamp`/`cssBlockBody`.

## 0.35.3

### Patch Changes

- All seven of `cire/host`'s hand-rolled overlays become `<Modal>`

  `PreviewModal`, `EnquireDialog`, `ImageCropModal`, the `ChangePreview` sheets in
  `GuestsEditor` and `EventsEditor`, `DirectoryBrowseView`'s detail dialog and
  `EventsEditor`'s event drawer. Each deletes a `fixed inset-0` scrim, a
  `z-index`, a `<Portal>` and hand-written dialog ARIA; `DirectoryBrowseView` also
  loses a `tabIndex={-1}` with a focusing `ref` and a keydown handler whose only
  job was Escape.

  Every one of them was portalled for the same stated reason — the dashboard shell
  sets `container-type` on its layout boxes, which brings `contain: layout` and
  makes them the containing block for `position: fixed` descendants. A top-layer
  dialog is outside every stacking context, so there is nothing left to escape.

  Five of the seven gain a focus trap and Escape they never had.

  `ImageCropModal` keeps its caller's `<Show>`: all three call sites `lazy()` it
  because it drags `cropperjs` in, and mounting it to preserve an exit animation
  would defeat that. It is the one shape where unmounting the dialog is right.

## 0.35.2

### Patch Changes

- The Preview button, the RSVP save and three card CTAs stop being hand-written

  `PreviewInviteButton` is the file this whole exercise started from: it and
  `InviteBuilder`'s Preview control are the same outline-at-rest, gold-on-hover
  button in the same portal, and only one of them was a `<Button>`. They had
  drifted — this one rested on `border-gold-dim` and `text-gold`, where the `cta`
  variant uses the accent and its contrast-checked ink.

  The RSVP editor's Save was hand-written at `px-3 py-1.5` beside a Cancel that
  was already a `<Button>` at the default size, so the two controls in one row
  were different heights.

  `@cire/ui` gains `CardCtaButton`, which is the `<button type="button"
  class="self-start"><CardCta>…</CardCta></button>` wrapper that Overview was
  writing out three times. `self-start` belongs on the button rather than the
  span: a flex child stretches to the column's width, so without it the hit area
  runs the full width of the card.

## 0.35.1

### Patch Changes

- Fade out and no-op the nav rows of locked modules instead of giving them upsell pages.

  A module the wedding is not entitled to no longer has a page. `isModuleLocked` derives the lock from the wedding's own entitlement set, `ModuleShell` coerces a locked module back to Overview, and the row stays in the rail and the sheet — faded, `aria-disabled`, navigating nowhere. Resting a pointer on it for three seconds, holding keyboard focus on it for the same delay, or clicking it opens a popover naming the module and offering an Upgrade button that is inert until checkout exists. The click path matters: the hover card ignores touch pointers, so a hover-only row would be dead on a phone.

  The command palette and the Overview vendors card drop a locked module rather than offering a route that lands somewhere else, and Overview no longer fetches vendors for a wedding that cannot open them. `UpsellPanel` and its two dedicated pages are gone. Server enforcement is unchanged: the 402 `payment_required` gate stays where it was.

  The vendors module's three panels join the registry in arriving as their own chunks rather than in the first load. That split was already argued for the registry on the grounds that an organiser without the entitlement never reaches the module; making the coercion real is what makes the same argument true of vendors.

## 0.35.0

### Minor Changes

- Mail the couple their registry gift summary at the moment the retention sweep deletes the per-gift detail. The sweep asks osn-api for the address of the account that owns the wedding (cire stores none of its own) and sends one email per wedding through the new `registry-gift-summary` template. Delivery is best-effort and never blocks the deletion: no address, no mail, and the sweep runs on.

  The kept summary now has a read path as well: the organiser's registry settings show the dated record of what was given once the detail is gone. Two fixes to the gift path go with it — a refund now settles the contribution that names the payment intent rather than the first row that matches it, and the contribution row is written before the Stripe checkout session opens, so a payment can no longer arrive for a gift that was never recorded.

## 0.34.62

### Patch Changes

- Handle the two Stripe events that cost money when nobody listens.

  `account.application.deauthorized` — a couple can revoke cire's access from
  their own Stripe dashboard, and until now nothing here noticed. The cached
  `stripe_charges_enabled` stayed true, so the contribute button stayed armed
  against an account that would refuse every charge: the guest reached a Stripe
  error and the couple received nothing. The webhook now clears
  `stripe_account_id` and both capability booleans, which shuts the guest gate and
  is also what lets the couple reconnect — the attach path only ever fills a NULL
  id, so a stale one would have wedged them on a dead account for good. Two new
  columns, `stripe_deauthorized_at` and `stripe_deauthorized_account_id`, keep the
  record of which account the earlier gifts settled into. `cash_gifts_enabled` is
  untouched, on the same rule `account.updated` follows: that column is the
  couple's intent, not Stripe's capability.

  `charge.dispute.created` / `.closed` — a gift whose money the guest's bank has
  pulled back was left reading as Received in the couple's own log. It now holds
  at a new `disputed` status, out of the received total and still in the log, and
  the close moves it where the verdict says: back to `succeeded` if the couple won,
  `refunded` if they lost. A lost dispute may act on a `succeeded` row too, since
  `closed` arriving when `created` did not is ordinary. `warning_closed` ends an
  enquiry where no money moved and is ignored. Disputes are the one gift event
  that reaches the platform's own balance — Express leaves cire liable for a
  connected account that goes negative — so a silent one was the expensive kind.

  Migration 0061.

## 0.34.61

### Patch Changes

- Give the registry its settings, so a couple can actually open their gift list.

  Four decisions the guest surface has been reading all along had nowhere to be
  made: whether the list is published, what it says at the top, where parcels go,
  and whether guests may give money instead. They are now a third sub-tab in the
  registry module, beside the gift list and the gifts received — deep-linkable at
  `#/w/<id>/registry/settings`, and reading the same cached snapshot the list
  does, so switching costs no fetch and a save patches the settings row in place.

  **Publishing is blocked while the list is empty**, and the notice says why:
  guests reach the list — and the money-gift option with it — only once it is
  published. An already-published list keeps the toggle live, or deleting the last
  gift would freeze a couple on "Published" with no way back.

  **Stripe onboarding is owner-only, and an editor sees that.** Everything else on
  the tab is `weddingEditor`, because a co-host helping with the list may write it;
  naming the bank account gifts are paid into is not ordinary help. The panel is
  visible to an editor, disabled, with the reason — a co-host who wonders why money
  gifts are off gets an answer rather than a missing section.

  **Intent and capability stay two things.** "Let guests give money" is disabled
  until Stripe can take a charge, and the API's own `stripe_not_ready` 409 is
  answered by saying so, rather than "check the fields". One live Stripe read
  happens on mount for a couple mid-onboarding — they have just come back from
  Stripe and the webhook can be seconds behind them — and for nobody else.

  **The gift log stopped printing enum values.** A claim now reads Promised /
  Bought / No longer coming and a contribution reads Not cleared yet / Received /
  Refunded — the two tables behind that log share the column and share none of its
  values, and a couple should not meet the word "succeeded" about a wedding
  present. A refunded gift keeps its row and gets a sentence: it went back to the
  guest, and it is not in the total above.

  **Reasons stay reachable.** The Connect button an editor cannot press is
  `aria-disabled` rather than `disabled`, so it keeps its place in the tab order
  and its `aria-describedby` reason with it — a `disabled` button is skipped by the
  keyboard and by a screen reader in forms mode, which hides the explanation from
  the one person asking for it. The empty-list publish block hangs its notice off
  the Visibility fieldset for the same reason, since the blocked radio itself is
  `disabled` and unreachable. And the Connect URL is parsed before the browser is
  sent to it: `https://connect.stripe.com` or nothing.

## 0.34.60

### Patch Changes

- C-L1 (cire) — the gift log had no read path off the platform. The portal shows
  it a page at a time and the retention sweep folds it into totals after a year,
  so a couple who wanted their own copy of who gave what had no way to take one.

  Adds `GET /api/organiser/weddings/:weddingId/gifts.csv` alongside the existing
  rsvps/guests/events exports, and a "Download gifts (CSV)" button on the host's
  gift log. The export reads the same two tables as the portal's log, with the
  same `failed`-contribution exclusion and no host-family exclusion, so the file
  contains exactly what the organiser can already see and nothing more.

  Amounts print as bare major-unit decimals with the currency in its own column —
  a spreadsheet can sum a number, not "$12.50" — and the FX columns carry the
  primary-currency equivalent snapshotted at charge time. That needed a
  minor-to-major conversion on the API side, which had none, so
  `cire/api/src/lib/money.ts` reads the exponent off `Intl` rather than dividing
  by 100: JPY has no minor unit and KWD has three, and a fixed 100 mis-states
  both by 100x.

  One export is capped at 5,000 rows. An export cannot page, so the cap is set
  well above any real wedding, and a read that reaches it logs a warning rather
  than silently dropping rows.

## 0.34.59

### Patch Changes

- Correctness pass over the cash-gift path before it ships.

  `ContributionPatch` admitted only four fields, which left the four FX columns
  on `registry_contributions` unwritable by any code path; it now carries the
  settlement fields as well.

  The contributions total summed every succeeded row regardless of currency and
  rendered the result as money, so a wedding taking gifts in two currencies saw
  yen added to dollars. It now groups on `coalesce(primary_currency, currency)`
  and returns a per-currency total with a residual count, and the host portal
  renders that instead of one number.

  Nothing read the connected account's settlement currency. `StripeAccount` now
  carries `default_currency`, `applyStripeAccountState` records it, and
  `PUT /registry/settings` refuses a currency the connected account cannot settle
  with a `currency_mismatch` 409 rather than letting the mismatch surface as a
  Checkout failure the couple cannot explain.

  A partial refund did nothing at all: the webhook returned an outcome string
  nobody read and the row stayed `succeeded` at its full amount. `charge.refunded`
  now records the refunded amount on the row. The write is monotonic, because
  `amount_refunded` is cumulative and deliveries can arrive out of order, and a
  partial refund that carries no usable amount logs at warning rather than
  guessing — the column stays NULL, which honestly means "not recorded". That
  column lands on all four schema surfaces: the migration, `schema.ts`, the `DDL`
  mirror the `bun:sqlite` tests run on, and the Drizzle snapshot.

  The organiser Stripe panel had a test file sitting beside its source, which the
  vitest config's `include` glob never matched — so none of it had ever run. It
  moves to `tests/components/` and gains cover for the three account states and
  their button labels, the failed hand-check, the re-read after a refused save,
  and the one-shot live read surviving a remount.

  Three webhook comments named migrations 0059 and 0060, neither of which exists
  since the squash. They name `0058_gift_summary_and_stripe_state.sql` now.

## 0.34.58

### Patch Changes

- Take the patch-tier dependency upgrades from the 2026-09-11 review: `jose`
  6.2.10 → 6.2.12 in `@cire/api` and `@kobalte/core` 0.13.13 → 0.13.14 in the two
  Solid surfaces. Both are bug-fix and internal-refactor releases with no API
  change; the Kobalte fixes cover `aria-hidden` during modal handoff,
  interact-outside targets across shadow boundaries, and a Combobox filter reset
  on blur.

  No source change. Full findings are in `DEPS-REVIEW.md`.

## 0.34.57

### Patch Changes

- Update the comments in both portals' `src/lib/osn.ts` for the package rename:
  the identity app they redirect to is now `@musubi/social`, not `@osn/social`.
  No behaviour changes — the origin has always come from configuration, and the
  issuer is unchanged.

## 0.34.56

### Patch Changes

- Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@cire/host` and `@cire/vendor`, using the same treatment established there.

## 0.34.55

### Patch Changes

- Rewrite every private-tracker comment reference in these packages to state the durable constraint directly (englishstreetventures/osn#924's highest-priority batch).

  Same fix as the versioned-package changeset for this branch: a citation to a closed tracker finding is replaced with the fact it established — the `__Host-` cookie prefix rationale, the entitlement-check fold's actual shape, the auto-size reflow guard's width-only blind spot (that finding is still open; the comment states the constraint without implying a fix or naming the tracker). No behavior changed, every edit is comment text, every rewrite independently verified against the real diff.

## 0.34.54

### Patch Changes

- State four comment constraints directly instead of citing a tracker finding.

  `rsvp-saved.ts` keeps every load-bearing sentence about the RSVP dwell — the
  knee/floor arithmetic, the VoiceOver and WCAG 2.2 SC 4.1.3 reasoning, and "the
  way to get it back is NOT to lower it" — while losing the `C-L1` citation to
  the private tracker and three blocks of before/after narration. It also fixes
  an internal contradiction: one block said "five sequential D1 round-trips"
  where another twelve lines down says six serialised.

  `registry-store.ts` keeps the seven-file sibling-cache list intact, and the
  consent registry's rule about `<head>` resources is now stated as a rule rather
  than as the history of one vendor.

  No behavior changes; every edit is comment text.

## 0.34.53

### Patch Changes

- Fix every `house/no-stacked-doc-block` site in these packages (englishstreetventures/osn#926).

  Same defect and treatment as the versioned-package changeset for this branch: a stacked doc block only has its last block attached, so the earlier one silently documents nothing. Merged where two blocks described the same declaration; relocated to line 1 where a genuine module doc had been pushed past the rule's line-1 exemption by a leading `import`. No prose rewritten, no behavior changed, every fix spot-checked against the real diff.

  `@tools/pr-metrics/index.ts` picked up the identical defect from a rebase onto a newer `main` after this branch's original 64-site sweep landed — a shebang (`#!/usr/bin/env bun`) occupies line 1 the same way the two pragma-pinned Vitest test files' `// @vitest-environment` line did, so the module doc block starting on line 2 was never exempt. Merged into the one declaration below it, same as those two.

## 0.34.52

### Patch Changes

- Every Astro app now has a bundle-size guard. Only cire/invites had one, and
  its assumption that the other five apps build the same way was wrong: they are
  all `output: "static"` (Cloudflare Pages), with no Worker and no
  `dist/server`/`dist/client` split.

  `scripts/guard-bundle-size.sh` replaces `cire/invites/scripts/guard-ssr-size.sh`
  with one script that takes a `worker` or `static` mode. Worker mode measures
  cire/invites' `dist/server`. Static mode measures the other five apps'
  `dist/_astro/*.js` and `*.css` only, because Google Fonts binaries and per-page
  HTML in `dist` move for reasons that have nothing to do with a regression. The
  new path is covered by CODEOWNERS. Each app's `build` script now chains its own
  invocation, and `ci.yml` and `deploy.yml` each carry an explicit step per app,
  since a Turborepo cache replay of `build` never runs the chained script.

  `scripts/tests/guard-bundle-size.cli.test.ts` runs the script as a real
  subprocess against fixture directories, covering both modes' exclusion and
  allowlist logic and the threshold comparison.

  A new `scripts/check-astro-test-routes.ts`, wired into the fast `lint` job in
  `ci.yml`, checks that none of the six apps can route an un-prefixed
  `*.test.*` or `*.spec.*` file, as cire/invites once did.

## 0.34.51

### Patch Changes

- Stop the guest and event editors seeding a DesiredState draft from a slice
  whose load resolved without filling the cache. `ensureXxxLoaded` fulfils
  without writing rows when its generation guard discards an in-flight fetch —
  an invalidate landing mid-load — and the editors fell through `?? []` on that
  outcome. Since the draft is posted back as the DesiredState the server acts on,
  that empty slice reads as a deletion: every household in `GuestsEditor` (taking
  its live claim code with it, since `families.public_id` is the claim code and
  the delete cascades guests, RSVPs and sessions), and every event in
  `EventsEditor`, whose `scope: "events"` save is precisely what makes its events
  slice authoritative. All four reads now check the loader's `fresh` result and
  show the existing load error instead.

  Adds `allAuthFirst` beside `isAuthExpired` in `cire/host/src/lib/api.ts`, and
  routes `GuestsEditor`'s three parallel loads through it. `Promise.all` adopts
  whichever rejection settles first, so once a slice could reject for an ordinary
  reason it could beat the `AuthExpiredError` that `authFetch` throws — and the
  catch's `isAuthExpired` check, the only thing that reaches `redirectToLogin()`,
  would not see it. An organiser whose session expired mid-load would get a
  "couldn't load" banner and a dead page rather than a sign-in prompt. The helper
  settles all of them and rethrows an expired session in preference to anything
  else.

## 0.34.50

### Patch Changes

- The eight organiser caches (budget, enquiries, events, guests, households,
  registry, tasks, vendors) used to null their signal the instant a mutation
  invalidated them, so every edit flashed the panel empty for the length of the
  background refetch. Each store now marks the wedding `stale` instead and
  leaves the last-known rows on screen — a mounted view keeps rendering them
  across the invalidate, and `hasCachedXxx` still reports the miss so callers
  that check it behave the same as before.

  The refetch a stale wedding triggers is also the re-authorization check, so a
  failed or refused refetch blanks the signal and rethrows rather than leaving a
  demoted organiser looking at stale rows behind an error banner. Budget's
  `spentSoFar`/`upcomingPayments`, vendors' `vendorCount`, and every
  `peekCachedXxx` reader are unchanged — reserved for the separate reactivity
  fix tracked in #620. The four views that called their own reload helper
  (Budget, Checklist, Vendors, Registry) now route `reload()` through
  `ensureXxxLoaded` so they pick up the same generation-guarded success/failure
  handling instead of writing the cache directly.

## 0.34.49

### Patch Changes

- Fix the organiser stores' reactive readers so they actually are reactive.
  `vendorCount`, `openTaskCount` and `taskCounts` read `cache.get(weddingId)?.xxx()`,
  so from a cold cache the optional chain short-circuited before the signal's
  accessor was ever called, and a tracking computation built on any of them
  registered zero dependencies and never re-ran once the load resolved. The
  Overview's vendor-count widget stuck on `Loading your vendors…` for the life of
  the page: `Overview.tsx` memoises `vendorCount` at setup, before any fetch has
  resolved, so the memo captured `null` with no dependencies and nothing could
  make it recompute. The other two carried the identical defect without being
  reachable — `taskCounts` is only read inside a `<Show>` nested under the
  dashboard's own `!data.loading` gate, and `ensureTasksLoaded` is awaited in the
  same `Promise.all` that gate waits on, so the entry always exists by the time
  that read first happens; `openTaskCount` has no caller at all. They are fixed
  because a non-subscribing reader is one call site away from being the vendors
  bug again, not because they are currently broken on screen.

  All three now mint the wedding's cache entry on read, exactly as
  `spentSoFar`/`upcomingPayments` already do, so they subscribe from a cold
  cache too. `peekCachedXxx` and `hasCachedXxx` are unchanged behaviourally, but
  now carry an accurate docblock instead of the false "non-reactive" or "without
  subscribing" claims some of them shipped with.

  `ensureXxxLoaded` now resolves `Promise<boolean>` instead of `Promise<void>`
  in all eight stores, so a caller can tell a generation-discarded load (which
  still fulfils, since nothing failed) apart from one that actually left the
  cache fresh. This is additive — no existing call site reads the resolved
  value yet.

  `upsertCachedEnquiry` is now a no-op against a `null` (not-loaded) cache
  instead of treating it as an empty list. The reachable path predates
  invalidation entirely: `EnquireDialog` (mounted from `DirectoryBrowseView` and
  `VendorsView`, neither of which ever loads the enquiries cache) upserts
  against a stone-cold cache, and writing `[next]` there used to collapse an
  organiser's whole inbox to the one just-sent enquiry and permanently suppress
  the refetch that would have restored the rest.

  Finally, every `invalidateXxx`'s comment now explains why dropping the
  in-flight slot is the right trade (one extra request, rather than joining a
  fetch whose result the generation guard is about to discard), and
  `invalidateRegistry`'s docblock drops its reference to the now-deleted
  `cire/wiki/todo/perf` page.

## 0.34.48

### Patch Changes

- Fix `invalidateXxx` across eight organiser-portal caches (events, guests,
  households, enquiries, vendors, budget, tasks, registry) so a mounted view
  actually notices. Seven of them used to `cache.delete(weddingId)`, which drops
  the map entry but leaves any signal a component already captured on mount
  pointing at a spot nothing writes to again — the view keeps showing stale rows
  forever, and the next `ensureXxxLoaded` call quietly builds a _new_ signal that
  only a fresh mount would read. `invalidateXxx` now writes `null` through the
  existing signal instead, so every mounted consumer observes the transition and
  `hasCachedXxx` reports false.

  A stale fetch that was still in flight at invalidate time can no longer land its
  result afterwards either: five stores (enquiries, vendors, budget, tasks and
  `registry-store.ts`, which already notified but had no such guard) gain the
  per-wedding generation counter the other three already carried.

  Also corrects two stale doc claims: the sibling-store list in
  `registry-store.ts`'s file docblock, and `EnquiriesView.tsx`'s comment claiming
  invalidation could not refresh the inbox.

## 0.34.47

### Patch Changes

- Give the events editor its own change scope, so it stops loading guests and households just to keep the diff safe.

  `EventsEditor.loadInto` fetched `/events`, `/guests`, and `/households` in parallel, even though this tab only edits events. It had to: the editor's save always sent `scope: "both"`, and under that scope an omitted household reads as "delete this household." Loading the other two lists just to keep their rows present in the draft was the only way to avoid data loss.

  `DesiredStateChangeBody` now carries an optional `scope`, and `decodeChangeBody` uses it when present (falling back to `"both"` for callers that still send the whole draft, such as `GuestsEditor`). `EventsEditor` now loads only events, seeds guests/households as empty, and posts `scope: "events"` on preview — so the diff skips guest and household removal entirely, and the two unrelated reads are gone. Apply is unchanged: it still posts only `{ changeId }`. `handleApply` still invalidates the events and guests caches — removing an event cascades into `guest_events` and `rsvps` — but no longer invalidates households, since no path through this editor can touch one.

  Two review findings on that mechanism are fixed alongside it.

  The first is the front door. `ChangeBody` is a union of an editor body and a
  spreadsheet body, and before this branch the editor arm had no field that could
  fail to decode, so a body carrying `desiredState` always won. The new `scope`
  can fail, which for the first time made the spreadsheet arm reachable from a
  malformed editor body — a request with `desiredState`, an invalid `scope` and an
  `eventsCsv` field would silently decode as a CSV import, swapping the whole
  write contract (`removeManual: false`, `matchByName: true`, a server-derived
  scope) instead of returning 400. `ExclusiveFrontDoor` now refuses any body that
  carries both `desiredState` and a sheet, so a malformed editor body always 400s.

  The second is the apply-time fallback. Apply reads the scope back out of the
  stored summary, and defaulting an unreadable one to `"both"` used to be the
  conservative choice. It is not any more: an events-scoped draft legitimately
  carries `families: []`, so re-diffing it at `"both"` reads every household as
  absent and removes it. An editor row whose scope cannot be read is now refused
  with a 409 that says so, and `EventsEditor` shows the server's own sentence
  rather than its co-host wording, which would send the organiser looking for an
  edit nobody made. A spreadsheet row keeps the `"both"` fallback: uploading a
  sheet is itself the statement of which sheets it manages, so rows previewed
  before this shipped still apply.

## 0.34.46

### Patch Changes

- Clear six new high advisories and refresh a lockfile that had drifted behind its own ranges. The cire half of the same sweep.

  `fast-uri` 3.1.5 → 3.1.7 and `smol-toml` 1.6.1 → 1.8.0 both clear high advisories, and in both cases the version the advisory database names as fixed is not far enough: `fast-uri` 3.1.7 and `smol-toml` 1.7.1 each carry further high fixes that are not in the database yet, so no audit tool reports them. The `fast-uri` path runs through `@astrojs/check`, which every cire Astro package declares — the reachability is the type-checker's language server, not the request path.

  `astro` 7.2.9 → 7.2.10 matters most here, because `@cire/invites`, `@cire/host` and `@cire/vendor` are deployed. It fixes an SSR manifest placeholder not being replaced when the server build is minified, which caused a runtime `Invalid URL` crash at server boot. `@astrojs/cloudflare` 14.2.5 → 14.2.6 fixes React SSR failures on the first Cloudflare dev request when JSON logging is enabled. Astro is pinned at 7.2.10 rather than left to float: 7.3.x clears the three-day soak but not the fourteen-day rule for a minor.

  `cire/api/tests/index.test.ts` gains one member on its `StubSpan`: `@cloudflare/workers-types` 5.20260903.1 makes `recordException` required on `Span`. It is typed off the interface rather than restated, so the next daily types release cannot silently drift the stub away from the real signature. Nothing in the boot path records an exception.

  The gates that cover these packages all pass on the refreshed tree: type check across all 37 tasks, the full test suite, the Miniflare D1 tier, and every Worker and site build.

## 0.34.45

### Patch Changes

- Take oxlint and @oxlint/plugins 1.80.0 (from 1.78.0) and oxfmt 0.65.0 (from 0.62.0).

  oxlint 1.80 newly errors on five sites in this tree, all of them fair:

  - `cire/api/src/services/spreadsheet.ts` had a real, invisible U+FEFF sitting in the docblock that explains why an invisible U+FEFF breaks CSV imports. Replaced with a written-out escape sequence, which is what the comment meant to show.
  - Four indirect `(0, eval)` calls across `cire/host/tests/lib/theme.test.ts` and `cire/vendor/tests/lib/theme.test.ts`, which deliberately execute the real inlined theme boot script. 1.78 only caught the direct form; 1.80 catches `(0, eval)` too. Each now carries the same `no-eval` disable comment a sibling site in the same file already had.

  oxfmt 0.65 reformats nothing — 1435 files unchanged.

## 0.34.44

### Patch Changes

- Take @testing-library/jest-dom 7.0.1, off the deprecated 6.10.0. See the accompanying changeset for why 6.10.0 is deprecated; the short version is that its breaking changes (Node >= 22, a required `@testing-library/dom` peer) were already in force here, so 7.0.1 is the supported equivalent of what was installed.

## 0.34.43

### Patch Changes

- Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to — effect 3.22.1, elysia 1.4.30, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, solid-js 1.9.15, @kobalte/core 0.13.13, motion 12.43.0, cropperjs 2.2.0, vite 8.2.2, vitest 4.1.11, wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0 and the rest.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

## 0.34.42

### Patch Changes

- Pin browserslist to ^4.28.8 via a root override, clearing two high-severity advisories (GHSA-c83g-rgw3-j3cx unbounded query-cache growth, GHSA-73wf-gq98-2v4g crash and prototype write on untrusted browserslist-stats.json). Both affect <= 4.28.6, and the tree resolved 4.28.2 transitively through the @babel/core that vite-plugin-solid and @astrojs/solid-js pull in. Build output is byte-identical.

## 0.34.41

### Patch Changes

- Move cire's tests out of `src/` and into each package's `tests/` tree, mirroring
  the `src/` layout — the convention `wiki/conventions/testing-patterns.md` already
  described and cire alone had never followed.

  Test-only support code moves with them: `cire/host/src/test-support/` and
  `cire/invites/src/test-support/` become `tests/test-support/`, and
  `cire/api/src/test-helpers{.ts,/}` becomes `cire/api/tests/test-helpers{.ts,/}`,
  so nothing test-shaped is left in the shipped source tree. `cire/db`'s seed test
  moves from `seed/` to `tests/seed/`, and `cire/api`'s D1 suite from
  `src/db/d1-integration.test.ts` to `tests/db/d1-integration.test.ts`.

  The vitest `include`/`exclude` globs in `cire/host`, `cire/invites`,
  `cire/vendor` and `cire/invite-designs` follow the move, as does the
  `test-support/browser-commands.ts` import in the two browser-tier configs. Each
  package's `tsconfig.json` gains `tests/**/*` so the suites stay type-checked.

  No test bodies changed; only their location and the relative paths inside them.

## 0.34.40

### Patch Changes

- Five fixes from a self-hosted-fonts follow-up:

  - `bun run build` now fails loudly instead of shipping a fontless site when
    Astro's build-time Google Fonts fetch silently drops every font
    (`scripts/check-astro-fonts.ts`, run after `astro build` in all three
    packages). CI also caches Astro's font-metadata directory
    (`node_modules/.astro`) so most runs never call `fonts.google.com` at all.
  - `<Font preload>` on `@cire/host`'s two page shells and `@cire/landing`'s two
    layouts now names `subset: "latin"`, matching `@cire/vendor` — a bare
    `preload` bypasses `unicode-range` and fetches every subset unconditionally.
  - `/_astro/*` gets `Cache-Control: public, max-age=31536000, immutable` in
    `@cire/vendor` and `@cire/host`'s `_headers` (content-hashed paths, so a
    year-long cache is safe; `@cire/landing` already had it).
  - `Textarea` (`@cire/host` and `@cire/vendor` `components/ui/Field.tsx`) takes
    a `resize` prop, defaulting to the existing `resize-y` behaviour. Set to
    `"none"` at the call sites inside an auto-sized `ModuleShell`/vendor-portal
    frame (`ListingEditor`, `EnquiryThread`, `EventsEditor`, the invite
    builder's `TextAreaField`) — dragging a `resize-y` grip at a fixed width
    was tripping `createAutoSize()`'s reflow guard on every delivery.
    `RegistryView.tsx` has the same bug and is deliberately left unfixed here
    (locked against a separate open PR).
  - A stale comment on `ListingEditor.tsx`'s category-checked signal is
    corrected: toggling one category recomputes all 14 rows, not just the
    toggled one — cheap enough that it isn't worth a per-key signal split.

## 0.34.39

### Patch Changes

- Drop the one-release `/import/*` alias for the change API. The canonical
  `/changes/*` routes are now the only front door, and the apply/revert body
  field is renamed from `importId` to `changeId` (it names a change, not an
  import). The host portal's Import, Guests, Events and Change History panels
  send `changeId` only.

## 0.34.38

### Patch Changes

- Overview: stack the home top-down — the agenda band first, the module cards
  beneath it.

  The home was split down the middle at wide panel widths: "What's next" held a
  fixed 20–26rem left column and the six module snapshots filled the rest. It
  read lopsided — one list down one side, a block of cards down the other — and
  the two halves ran to different depths, so the page ended in a ragged step.

  The agenda now runs full width as a band across the top and the cards sit under
  it in the same intrinsic `auto-grid` they already used. That gives the home one
  reading order — what needs attention, then how each module is tracking — and
  leaves a slot at the top of the band for the written summary that will lead it.

  Full width was the reason the agenda was put in a column in the first place: six
  dated rows across 1300px is a date on the left, a figure on the right, and a
  hole in the middle. So the rows themselves now wrap into columns — two at a
  panel width of 48rem, three at 72rem — which fills the band and halves its
  depth. Order stays chronological, read left-to-right along each row.

  The rules between rows moved from `divide-y` on the list to `border-t` on each
  row. `divide-y` follows DOM order, which in a wrapped grid draws its lines down
  the middle of the layout rather than between the rows you can see.

## 0.34.37

### Patch Changes

- Move `EventsEditor` onto `@shared/sortable` and drop `@thisbeyond/solid-dnd`.

  The drag behaviour is unchanged — all 18 reorder tests pass — but the keyboard,
  screen-reader and announcement layer now comes from `createSortableList` instead
  of being hand-written in the component, which is 89 lines lighter for it. Haptics
  stay here: the package reports drag phases and the portal decides what they feel
  like.

  That also unblocks `ChecklistView`, `BudgetView` and `RegistryView`, which stayed
  on arrow buttons precisely because adopting drag meant re-supplying the whole
  keyboard path by hand. Each is now a UX decision rather than an accessibility project, and
  each is its own follow-up.

  Two fixes fell out of the swap: the grip's `aria-describedby` target id is
  generated per list rather than the hardcoded `"reorder-hint"` (which would collide
  the moment a second sortable list appeared on the page), and the row's drag offset
  is applied from a called accessor — passing it uncalled painted
  `translate3d(undefinedpx, …)`, so the row never moved under the pointer while
  every drop-semantics test stayed green.

  With this, `@thisbeyond/solid-dnd` is gone from every `package.json` and from the
  lockfile.

## 0.34.36

### Patch Changes

- Adopt `@shared/toast` across the cire apps, and drop two workarounds with it.

  The invite's toast no longer needs `!bg-surface-raised !text-text !border-border`
  — a row of `!important` utilities that existed only to out-shout `solid-toast`'s
  inline defaults. Colours come from the `--toast-*` custom properties
  `derivePalette` emits, so an invite's toast is the organiser's palette with
  contrast already enforced against the surface it sits on.

  The layer also goes on as `class={Z_CLASS.TOAST}` again. It could not before:
  `solid-toast` spread a hardcoded `z-index: 9999` onto the container's inline
  style, which beat any class and parked the toast above the consent banner — so
  the layer had to be passed as `containerStyle`. The new package sets no
  `z-index` at all.

  A browser test now composites the painted toast on a 1×1 canvas and asserts both
  the message and the tone glyph clear 4.5:1 against the surface they land on. It
  earned its keep immediately, catching a missing token alias that would have
  shipped a 2.9:1 glyph on the built-in evergreen scheme.

  `solid-toast` stays installed for now — `@osn/*` and `@pulse/web` still use it,
  and it comes out in one place when they migrate.

## 0.34.35

### Patch Changes

- Run the cire devloop behind portless — `https://invite.cire.localhost`, `https://host.cire.localhost`, `https://vendor.cire.localhost`, `https://api.cire.localhost`, `https://cire.localhost` — instead of ports 4321-4326 and 8787.

  The guest site's CSP gains one source, `https://*.localhost`, in `img-src` and `connect-src`: cire-api answers on `api.cire.localhost` under portless, branch-prefixed per worktree, so the exact host cannot be written down. `.localhost` is reserved and loopback-only, so it names nothing anyone else can serve — the same reasoning that already keeps `http://localhost:8787` in the production policy. Without it the devloop breaks the day the policy stops being Report-Only.

  Each package's `dev` is now `portless`, with the real command in `dev:app` behind the `dev-env` launcher from `@shared/dev-urls`. The launcher fills in `WEB_ORIGIN`, `PUBLIC_API_URL`, `PUBLIC_OSN_ACCOUNT_URL` and the rest from the app's own portless hostname, so a worktree's surfaces always address that worktree's API rather than whichever stack happened to claim the port. The Astro ports moved into `astro.config.mjs`, which is what `PORTLESS=0` falls back to.

## 0.34.34

### Patch Changes

- Reconcile the RSVP list on reload instead of replacing it.

  `RsvpView`'s `load()` re-fetched `/rsvps` after every save and swapped the
  whole events array, so saving one guest's reply threw away every event and
  row object in the wedding and forced `<For>` to rebuild the entire table —
  the exact rebuild the row memos existed to avoid, paid on every save.

  The events list now lives in a `createStore`, reconciled by `id` on reload
  so an untouched event keeps its object identity. That alone isn't enough:
  a whole-list memo still re-merges every event's rows on any nested change.
  Row merging and filtering are now scoped per event via `createMemo(mapArray(...))`,
  so only the event whose own guests changed re-runs its row/visibility memos —
  the rest keep their row array identity and `<For>` patches in place rather
  than remounting.

  Reactivity-only change: no behaviour, markup, ARIA, or copy moved. Adds a
  test asserting a row in an untouched event is the same DOM node across a
  save-and-reload, while the changed event's row updates.

## 0.34.33

### Patch Changes

- Lazy-load the spreadsheet import panel out of the portal's first-load bundle.

  `ImportPanel` (~900 lines, pulling in `ChangeHistory`, `ChangePreview` and
  `import-templates`) now splits into its own chunk, loaded via
  `lazy(() => import("./ImportPanel"))` inside `EditWorkspace` and warmed on
  pointer/focus intent over the "Spreadsheet import" radio, matching the
  `warmPanel` pattern already used in `ModuleShell`. `PanelLoading` — the shared
  in-flight fallback — moved out of `ModuleShell.tsx` into its own
  `PanelLoading.tsx` so both consumers can import it without a cycle.

## 0.34.32

### Patch Changes

- Declare the frontend build's environment inputs to turbo, and let the deploy jobs reuse the build cache.

  `turbo.json`'s `build` task listed no `env`, so a var that only reaches the build through the environment — `SITE`, and every `PUBLIC_*`/`VITE_*` var not covered by turbo's framework inference — was absent from the task hash. Two builds of the same commit that differ only in those vars hashed identically, so the dev build and the production build of a package were, to turbo, the same task.

  The Build & Test job runs a bare `bun run build` with no environment set at all. Its artifacts are therefore hashed against empty values, and once the deploy jobs restore that cache they can be handed those env-less artifacts instead of building with the tier's real values. `SITE` alone is enough to show it: it is not framework-inferred, and it is what Astro renders into `<link rel="canonical">` and `og:url`.

  `build` now declares `"env": ["PUBLIC_*", "VITE_*", "SITE"]`, which covers every var the ten frontend build steps set. Each deploy job restores the cache saved by Build & Test — keyed on the lockfile plus the commit SHA, falling back to the lockfile alone — and its build now runs as `bun run build --filter=<pkg>` so it goes through turbo at all; `bun run --cwd <pkg> build` bypassed the cache entirely.

## 0.34.31

### Patch Changes

- Comments only: repoint the cire "tracked in wiki/todo/..." references at GitHub
  Issues — findings at the private `englishstreetventures/osn-tracker`, planned work at open
  issues in `englishstreetventures/osn` under `label:product:cire`. No behaviour change.

## 0.34.30

### Patch Changes

- Registry item pictures — link preview, an R2 copy at pick time, and the organiser field that drives both (PR 3 of 5).

  An organiser building a gift list pastes a shop URL and wants the item's title
  and picture without saving both by hand. `POST
  /api/organiser/weddings/:weddingId/registry/link-preview` takes `{ url }` and
  answers `{ title, siteName, images }` — up to six candidate image URLs, ranked
  `og:image`/`twitter:image` first, then `<link rel="image_src">`, then `<img>` in
  document order with anything declaring itself under 100px dropped.

  **This is the first route in the API that fetches a URL a caller typed**, and
  that makes it a server-side request forgery sink. Every other outbound call we
  make goes to a host we chose, so the existing precedent — `pinterest-resolve.ts`
  — defends itself with a host allowlist, which is exactly the tool that does not
  exist when the destination is any shop on the internet. `services/link-preview.ts`
  takes a different shape: `https:` only; a named host resolved over
  DNS-over-HTTPS, with every A and AAAA answer range-checked against loopback,
  RFC 1918, CGNAT, link-local (the cloud metadata address in particular), `0.0.0.0/8` and multicast,
  with IPv4-mapped and NAT64 addresses **unwrapped and re-checked** so the v4 rules
  cannot be sidestepped by spelling them in v6; `redirect: "manual"` with the whole
  scheme-and-address check re-run on every hop's `Location`, because a benign first
  host that 302s to `http://169.254.169.254/` is the interesting attack and the
  platform's own redirect follower would go there happily; and one `AbortSignal`
  budget across all hops, a 512 KB cap read off the stream rather than trusted from
  `Content-Length`, and a `text/html` content-type requirement.

  Blocked URLs come back as a 400 with a stable `blocked_url` code and **no
  reason** — telling a caller which rule fired turns the endpoint into a network
  scanner with a clean oracle. The reason goes to the log instead. Ports are an
  allowlist of one, default or `443`: every shop link an organiser pastes is on
  443, and without the rule the address checks pass any _public_ host on any port,
  which hands back the port scanner the opaque error code was meant to deny. The
  route sits behind the same gates as the registry writes (`osnAuth` →
  `weddingEditor` → the `registry` entitlement) with its own limiter appended at 10
  requests a minute, since one authenticated call costs a full page fetch to a host
  the caller named. That limiter and the image one run on **native Workers
  rate-limit bindings** (`REGISTRY_PREVIEW_RATE_LIMITER`,
  `REGISTRY_IMAGE_RATE_LIMITER`, separate namespaces so previewing several pages
  per picture kept doesn't 429 the honest path) rather than the in-memory default,
  which counts per isolate and so is not a bound a busy caller can't widen.

  The HTML scan is the other half of the untrusted input, and it is regex over
  bytes a stranger wrote. Every tag-scanning pattern excludes `<` **and** `>`
  rather than the usual `[^>]*`: with `>` alone, an unterminated `<meta` lets the
  engine backtrack across the whole document per candidate start, and a page built
  to do that spent 21–25 seconds of CPU against a 10 ms budget — one request, one
  dead isolate. Excluding both makes each match linear and self-terminating.
  Candidate collection stops at 32 raw matches before ranking, entity decoding
  happens once per emitted candidate instead of per match, and the hosts behind the
  candidates are DoH-resolved in parallel (deduped, capped at 8) rather than one
  after another.

  **The picked URL is never stored.** Preview hands back candidates; the moment an
  organiser chooses one, `POST /registry/image/from-url` downloads it and writes
  our own copy to R2, and the item holds an R2 key. Hotlinking would have meant a
  picture that rots when the retailer re-slugs its CDN, a guest's IP and our
  referrer disclosed to a shop on every page load, and — worst — bytes the shop can
  swap after the organiser approved them. The URL in that request body is treated
  as fully untrusted even though we emitted it, because the body is
  client-controlled: the same guard runs again on it, hop by hop. The bytes must
  then pass a `Content-Length` pre-check, the real read length, and a magic-byte
  sniff (`detectImageType`) — a `Content-Type: image/png` over an HTML page is the
  ordinary case here, so the header decides nothing. `POST /registry/image` takes a
  direct upload through the same checks and the same `assets/<weddingId>/…` key
  space as invite hero images, and `GET /registry/image/:name` serves our copy
  through the Images transform binding with the key rebuilt server-side and the
  response marked `private`.

  Registry names must start `registry-`, and that prefix is now a matter of
  correctness rather than tidiness: the key space is shared with invite hero
  images, so without it an item could be pointed at the hero image's key and
  deleting the item would take the hero image with it. The pattern lives once, in
  `services/invite-assets.ts`, and both the request schema and the ownership check
  read it from there. Deleting an item reaps its object through `waitUntil` — but
  only after a wedding-scoped count proves no other item still holds that key,
  since two items may legitimately share one picture. The R2 reconciler counts
  registry keys as live references, so an abandoned add form leaves nothing behind
  past the grace window.

  On the portal, `RegistryImageField` gives an item its picture either way: upload
  a file, or paste a shop link and **choose** among what that page offers. The
  candidates are a real radio group — roving tabindex, arrows, Home/End, and an
  accessible name built from the page's own title rather than "image 1" — because
  silently taking the first candidate picks the wrong picture on most shop pages.
  Candidates are re-filtered to `https:` in the browser before any of them becomes
  an `<img src>`; a page with no usable picture is a note offering the upload path,
  not an error. The thumbnail is fetched with the organiser's token into an object
  URL, since unlike the invite image route this one is gated.

  Both limiters are declared on the **dev** environment too (namespace ids 1103 /
  1104, the 11xx dev range). Named environments inherit no bindings, so leaving
  them out would have silently dropped dev back to the per-isolate in-memory
  counter on the one tier where these routes actually run — the registry is comped
  to the dev sample wedding and locked everywhere else.

## 0.34.29

### Patch Changes

- Gift registry — the organiser module, shipping locked

  Adds the Registry module to the portal: a rail entry, two sub-tabs (`list`, `gifts`), a `registry-store` snapshot cache mirroring the vendors one, and `RegistryView`. Every registry route sits behind the `registry` entitlement, which no wedding holds, so what an organiser actually sees today is the upsell panel — the module is built and reachable, not sellable.

  The gift list edits items in place: add, edit, remove, and reorder with ↑/↓ buttons plus an optimistic splice before the `PATCH .../items/reorder`. Buttons rather than drag: solid-dnd ships no keyboard sensor, and a list an organiser can only reorder with a mouse is not a list everyone can reorder. Prices are typed in the wedding's own currency and parsed to minor units by `parseMinor`, and both price inputs carry `step="any"` — how many decimals a price may hold is a property of the currency (KWD has three, JPY none), and a fixed hundredths step rejects a valid Kuwaiti price before the handler ever sees it. `minorToInput` is new alongside it, so seeding the edit form no longer needs a hardcoded `/ 100`.

  The gift log is paged, not whole: 50 a page over `?giftsOffset=`, with "Load more gifts" appearing only while the API says there is more. A gift given in another currency prints the amount **as given** as the headline with the snapshotted primary-currency equivalent underneath, and the running total is labelled approximate — it is a sum of rates on the days money arrived, and a number that looks exact but drifts is worse than one that admits it.

  Three fields in that log are written by guests — the note, the display name, and the household's family name. All three render as Solid text interpolation and nothing else: no `innerHTML`, no markdown pass, no rich-text anywhere on the path. A test renders a `<script>`-shaped note and asserts it appears as literal text with no element created, so the guarantee fails the suite rather than the review.

  Left out on purpose: no Overview card (every registry read 402s today, so a card would fire a guaranteed-failing request on the busiest page), no settings surface, and no image field in the editor — the picker and its serve path are the next PR, and a dead input is worse than an absent one.

## 0.34.28

### Patch Changes

- Gift registry — schema, entitlement gate and organiser API (PR 1 of 5).

  The registry is the couple's gift list, the households that claim from it, and
  the gift log they write thank-yous from. It ships **built but locked**: a new
  `registry` entitlement key gates every route and is granted to no wedding, so
  each organiser endpoint answers 402 `payment_required` today and nothing changes
  for any existing wedding. Unlocking it for one wedding is a single comp-grant
  row, not a deploy.

  Migration 0057 adds `registry_settings` (one row per wedding — published state,
  the couple's note, shipping address, and the Stripe Connect account fields the
  Connect PR will populate), `registry_items`, `registry_claims`, and
  `registry_contributions`, plus the four `registry_*` copy columns on
  `wedding_invite_customisations` for the guest-facing section. All nullable or
  defaulted, so every pre-0057 row reads exactly as it does today.

  Two things worth calling out in the service:

  **Claiming is one statement.** Two guests clicking the last item at the same
  moment is the ordinary case for a registry, not an edge case, and SQLite has no
  row lock a read-then-write can rely on. The remaining-quantity check lives in the
  INSERT's `WHERE`, so an over-subscribing claim writes zero rows and fails
  `ItemFullyClaimed` instead. Success is decided by `RETURNING`, not by re-reading
  the (item, household) pair — a household that had released the item still has a
  row there, so the re-read would report success for a claim the guard refused.

  **Money is dual-sided.** The wedding has one primary currency and everything the
  organiser authors is denominated in it (`registry_items` has no currency column
  on purpose). A contribution stores the amount as given _and_ its
  primary-currency equivalent, each snapshotted once, so the host reads the
  as-given figure with the primary underneath and the gift log never re-values
  itself as rates move. Totals sum only the primary side and are labelled
  approximate.

  Also fixes a latent bug in `@cire/host`'s shared money formatter: it divided
  every amount by 100, which is right for AUD and wrong by 100× for JPY (no minor
  unit) and 10× for the three-decimal currencies. It now reads each currency's real
  minor-unit exponent off the formatter it already builds, so no extra
  `Intl.NumberFormat` is constructed. `BudgetView` and `VendorsView` each carried
  their own copy of that `/ 100` formatter, built fresh per `<For>` row; both now
  delegate to the shared memoised one.

  **Unlocked in dev, locked in prod.** The dev tier gets a comp grant of the
  `registry` entitlement for the bootstrap wedding, emitted into `dev-seed.sql` by
  `cire/db/seed/generate.ts`. It lives in the generated-SQL path only, never in
  the in-memory fixture `seedDb` builds, because a grant there would entitle every
  route test and the 402 assertions that prove the gate works would pass for the
  wrong reason. Dev is where it takes effect by construction: `cire-db-dev` is
  reset and re-seeded on every dev deploy, and production is never seeded at all,
  so a live wedding holds an entitlement only if someone bought or comped it.

  The same regeneration picked up drift the reset generator (added in the dev-tier
  PR) had already found in principle: `dev-seed.sql`'s sibling `dev-reset.sql`
  reads its table list off the Drizzle schema, so migration 0057's four registry
  tables now appear in the DROP list. Without that the dev reset would leave them
  behind and the next migration replay would die on `CREATE TABLE`.

## 0.34.27

### Patch Changes

- Apply the review gate to the host RSVP search and filter. Each row now carries the lower-cased text it matches on, built once at merge time instead of per keystroke; the merge and the filter each run once per render rather than four times per event; the status tallies count the merged rows the list already holds. Each row's Edit or Record button names the guest it belongs to, the match count is announced to screen readers on a short delay instead of on every keystroke, and an open editor closes when a filter hides its row.

## 0.34.26

### Patch Changes

- Search and status filtering on the organiser RSVP list, over one merged list per
  event.

  The list used to show only the guests who had replied, with everyone still
  silent tucked into an editor-only `<details>` disclosure below the table. Both
  now render as rows in the same table: a guest who has not answered carries a
  muted "No reply" badge, and — for an editor — a `Record` button in the same
  column that `Edit` sits in. The disclosure is gone. A viewer now sees who owes a
  reply too, read-only.

  Above the events sits one control bar, not one per event: a search box and a set
  of status chips (All / Attending / Declined / Maybe / No reply), each with a
  count summed across every event. Search matches a name, the household name, the
  household code and the dietary note, and every typed word must match, so "jones
  cleo" and "sharma gluten" both work. Filtering never hides an event section — the
  header and its tallies stay as the unfiltered truth, and a section with nothing
  left says "No guests match this filter". A live region reports how many of the
  total are showing.

  The merge and the predicate live in a new pure `src/lib/rsvp-filter.ts`
  (`mergeRows` / `filterRows` / `statusCounts`) with its own unit tests. No API
  change: the RSVP payload already carried both lists.

## 0.34.25

### Patch Changes

- Force `nanoid` `^3.3.17` via a root `overrides` entry to clear the
  high-severity advisory (`GHSA-2v37-7h3g-55p8`, custom generators looping
  indefinitely when size is zero) pulled transitively through
  `@cire/host`'s `vite` → `postcss` → `nanoid@3.3.16`. `postcss@8.5.26`
  carries the same fix upstream but was too recently published to pass this
  environment's minimum-release-age install policy, so the narrowest
  override — directly on `nanoid`, the vulnerable leaf — clears the
  advisory without waiting on it. Was blocking every push at the pre-push
  `bun audit` gate; build-tooling-only, never on a deployed Worker path.

## 0.34.24

### Patch Changes

- Rename `@cire/web` → `@cire/invites` and `@cire/organiser` → `@cire/host` (directories `cire/web` → `cire/invites`, `cire/organiser` → `cire/host`), so the four cire apps read consistently as landing, invites, host, vendor.

  Mechanical rename: package `name` fields, the root `dev:cire` turbo filter,
  `.github/workflows/deploy.yml` (job ids, `--cwd`/`working-directory`, build
  step names), all 140+ `.changeset/*.md` frontmatter references, `CLAUDE.md`/
  `README.md` (root and `cire/`), the affected `wiki/` and `cire/wiki/` pages
  (historical changelog entries left untouched, since they describe package
  names as they were at the time), and in-source doc comments referencing the
  old paths. `cire/invites/wrangler.jsonc` already named its Worker
  `cire-invites`, so no change there.

  The `cire/host` Pages project is a separate, real production cutover this
  changeset does not perform: `deploy.yml` now targets a new `cire-host`
  Pages project (`--project-name cire-host`), which must be created and have
  `host.cireweddings.com` re-attached to it before the next deploy — see the
  comment above the `deploy-cire-host` job.

## 0.34.23

### Patch Changes

- Add a search bar to the host portal's guest list. Filters the already-loaded
  roster client-side by household name, guest name (word-prefix match via
  `@shared/db-utils/search`'s shared tokeniser), or family code — no server
  round-trip, since the list is fully loaded for the wedding already. Shows a
  "No guests match" message when the search text matches nothing.

## 0.34.22

### Patch Changes

- Fix: a wedding's owner never appeared in the organiser portal's co-hosts list —
  the owner is intentionally never a row in `wedding_hosts` (see `services/hosts.ts`),
  so the co-host panel had no way to say who owned the wedding at all, not even to
  the owner themselves.

  - `@cire/api`: `GET /api/organiser/weddings/:weddingId/hosts` now also returns an
    `owner: { osnProfileId, handle?, displayName? }` field, resolved the same
    fail-soft way as co-host handles. `weddingMember()` derives
    `weddingOwnerOsnProfileId` for every admitted caller (owner or co-host), not
    just the write gates.
  - `@cire/host`: `HostsPanel` renders the owner in its own row above the
    co-host list — an "Owner" badge, no role-change or remove control (those
    actions don't apply to an owner).

## 0.34.21

### Patch Changes

- Let the recorded-RSVP confirmation actually be seen, and keep the invite
  preview reachable on a phone.

  **The confirmation played behind the sheet that was covering it.** #388 moved
  the flourish onto the events section's Respond button precisely because that
  control survives the sheet closing — but it cued the animation from
  `setSaved`, the moment the reply is recorded, while the sheet still sits over
  that button for its full `SAVED_DWELL_MS` dwell. The choreography runs
  `TOTAL_DURATION_MS`, which is longer: the sweep-in, the tick draw and the
  entire hold all elapsed under the open sheet, and the guest was uncovered onto
  the closing fade alone — green draining off a button they never saw fill,
  which reads as nothing having happened at all. `onConfirmed` now fires paired
  with `onClose`, so the celebration starts on the frame the button becomes
  visible and plays in full. A guest who dismisses the sheet early skips it and
  keeps the permanent tick, which was always driven by the recorded data rather
  than by this cue.

  The seam slipped through because each side was tested alone: the invite-page
  tests stub `RsvpModal` and invoke `onConfirmed` by hand, so nothing pinned it
  against the dwell. `RsvpModal`'s own test now does, and a new
  `rsvp-confirmation.integration.test.tsx` composes the real sheet with the real
  card to assert the joint property neither side can state — _when the fill turns
  on, the sheet is no longer over the button_ — which also catches a subtler
  re-arm: `RsvpModal` self-closes by calling `onClose()` directly rather than
  through `AnimatedModal`'s awaited 200ms exit, and "polishing" that would put the
  sweep back under a fading panel with every other test still green.

  **The invite preview had no entry point on mobile.** The top bar wrapped
  "Preview invite" in `hidden @2xl/frame:inline`, and the command palette
  carries modules, weddings and account but no preview command — so below that
  width the control did not exist anywhere in the portal. The button is now
  mounted at every width and collapses to its glyph on a narrow bar, keeping its
  label as `sr-only` (never `hidden`) so the accessible name survives the width
  where only the glyph is drawn. A browser-tier test measures the painted result
  at both widths, since a class string cannot tell whether Tailwind emitted any
  CSS for it; `layout-utilities.test.ts` now also guards the `@container/frame`
  declaration every `@2xl/frame:*` class in the portal depends on, which lived in
  a single file no test rendered.

  Also corrects two comments that described `/preview-code` as owner-gated when it
  is `weddingMember`-gated — any wedding role, including a read-only `viewer`, may
  mint a host preview code, which is what the route itself documents.

## 0.34.20

### Patch Changes

- Host portal: the CSV import moves into each module's Edit mode, and `Schedule`
  is renamed `Events`.

  Both sheets used to be uploaded from one panel sitting above the guest list on
  **Guests → Households** — so importing a schedule meant going to a tab about
  people, on a read view, through a control that also offered to overwrite the
  guest list. `ImportPanel` is now scoped to one sheet (`kind: "events" |
  "guests"`): one file input, one template, one export, one guide, and it posts
  only its own CSV key, so a module's import cannot express "reconcile the other
  half" at all.

  Edit is now a choice rather than a surface. The new `EditWorkspace` offers **Web
  editor | Spreadsheet import** and mounts exactly one of them — the editor by
  default, the import not mounted (and not fetching change history) until it is
  picked — with a mode switch routed through `confirmNavigation()` so an unsaved
  draft is never dropped silently.

  Two fixes ride along:

  - The CSV format guide opens itself **once**. A first-time organiser gets it
    expanded with a slow gold glow around it; every visit after that starts
    collapsed and quiet (one `localStorage` bit, shared by both sheets). The glow
    clears on the summary's click rather than the disclosure's `toggle` event —
    setting `open` fires `toggle` too, which would kill the glow in the same tick
    it appeared.
  - Mandatory column chips were `text-gold-dim`: `--gold` at ~30% alpha, a rule
    colour, and as ink the least readable text in the panel while marking the one
    thing an organiser must not misread. Measured as painted, they were **1.8:1**
    in the dark ramp and **1.3:1** in the light one. They now read in `--gold-ink`
    — the variant the token contract actually holds to 4.5:1 — on a gold-tinted,
    gold-bordered ground: **9.6:1** and **4.8:1**. They also carry a `*` plus an
    `sr-only` "(mandatory)", so the distinction survives greyscale, a
    colour-vision deficiency and a screen reader alike. The panel's other
    `gold-dim` ink (diff heading, tips summary, matrix header, IANA link) moved to
    `gold-ink` with them.

  `@cire/host` also gains a **real-Chromium test tier**, the same second
  Vitest project `@cire/invites` has run since 2026-08-06, because those numbers were
  unmeasurable without one: happy-dom parses no stylesheet, so nothing in the fast
  tier could see that a chip's ink was 1.3:1 against what was actually painted
  under it. `ImportPanel.browser.test.tsx` measures the composited result in both
  ramps (compositing on a 1×1 canvas, which parses whatever syntax
  `getComputedStyle` returns), and pins the first-run glow: that the hand-written
  `attention-glow` utility emits a real, finite animation, that it is a shadow
  rather than a border, and that the global reduced-motion clamp silences it. Run
  with `bun run --cwd cire/host test:browser`; CI already runs the tier for
  every package that has one.

  Pre-PR review fixed five things in the above, and the first is a real bug:

  - **A standing diff preview survived picking a different file.** Preview sheet A,
    then re-pick sheet B on the same input, and the diff plus its "Apply import"
    button stayed on screen holding A's `importId` — which is what Apply posts. The
    plan behind it can reconcile away a whole half of the wedding, so re-picking
    after a mis-pick was a way to write the wrong sheet under a plausible diff. The
    panel's own `clearFile()` documented that invariant and held it for Remove
    only. Every change of selection now drops the preview.
  - **The glow animated `box-shadow`**, the one property Chromium won't composite,
    on the open guide — the tallest box on screen — for 7.8s while the organiser is
    scrolling it. The ring is now static on an `::after` and only its `opacity`
    animates: rastered once, composited on the GPU, visually identical.
  - The panel now refuses an oversized file before reading it (the 1 MB cap was
    only discovered server-side, after the tab had materialised the file twice),
    and the pre-Apply reassurance is read off the server's echoed scope rather than
    the client's assumption, which is what its comment already claimed.
  - The edit-mode hints moved out of `title` (unreachable on touch and by
    keyboard) into real text wired with `aria-describedby`.
  - `PANEL_LOADERS` is typed `Partial<Record<\`${Module}:${string}\`, …>>`, so the
    next module rename can't silently kill the hover prefetch — the lookup swallows
    a miss, so the only symptom would be every Edit click paying a full round trip.

  The `schedule` module id becomes `events` everywhere (routes, nav, sub-tab
  labels, chunk-prefetch keys, Overview's jump targets), with its read sub-tab
  relabelled `List`. No legacy alias — nothing links to the old hash.

## 0.34.19

### Patch Changes

- Drop the UTC offset from event editing — an event's time is a wall clock plus a timezone.

  The host portal still showed a timezone _and_ a UTC offset when editing events:
  the schedule editor's summary rows printed the raw stored
  `2026-11-14T15:00:00+11:00`, the drawer's zone hint appended "— UTC+11:00 on
  this date", the events table's can't-format fallback printed the stored string,
  and the CSV template, parser and format guidance all asked for an
  ISO-8601-with-offset `Start` right beside a `Timezone` column. Two ways to say
  one thing, and on the sheet path they could disagree: `+10:00` is right for
  Sydney in July and wrong for Sydney in November, and nothing caught it.

  An event's time is now stated one way everywhere — a **local wall clock plus an
  IANA zone**:

  - The CSV template emits `2026-11-14T15:00`, and the guidance and error copy
    match. New `cire/api/src/lib/event-time.ts` reads the local clock out of a
    Start/End cell (**discarding any offset or `Z` — the Timezone column is
    authoritative**) and stamps the offset that zone is on for the event's own
    date, DST included. A stale offset in a cell is corrected rather than
    believed.
  - The events parser now requires a **resolvable IANA `Timezone`**. It needs one
    to derive the offset, and an unresolvable zone was already a broken event —
    the guest site formats every event time with `timeZone: event.timezone`, which
    throws on an unknown identifier.
  - Both re-importable CSV exports write the wall clock, so export → edit →
    re-import speaks the same language as the template and the editor. The
    existing export → parse → diff fixpoint test proves nothing is lost.
  - New `cire/host/src/lib/event-display.ts` gives the events table and the
    editor's rows one formatter, whose degraded paths print the wall clock rather
    than the raw value — including for a half-filled draft, which `Date` reads as
    UTC midnight and which used to render as an invented "11:00 am" on a row whose
    save was blocked for having no time.

  The stored column is deliberately unchanged: `events.start_at` keeps its derived
  offset, because the guest site reads it as an instant (day/time render, `.ics`,
  Google Calendar link) and event ordering sorts on it. The offset is now strictly
  internal — derived, never typed, never displayed.

## 0.34.18

### Patch Changes

- Three host-portal fixes, all in the event/invite editors.

  **The events date picker did nothing.** The drawer reads each date back out of
  the ISO timestamp it just wrote, and `joinIso` collapsed to `""` whenever either
  half was missing — so on an event with no time yet (i.e. every newly-added one)
  picking a day emitted `""`, the picker re-read `""`, and the trigger went
  straight back to "Pick a date…". A date with no time now round-trips as the bare
  `YYYY-MM-DD`. It is deliberately still not a valid timestamp: `validateDraft`
  reports "Start time is required" and Save stays disabled, so the half-entered
  state is visible and blocking rather than invisible and silent, and the editor
  never invents a midnight for a time nobody typed. (That guard is client-side —
  the DesiredState front door does not enforce `isIsoTimestamp` on `startAt` at
  all, which is pre-existing and tracked as S-M1, now promoted since this client
  mirror became the only thing holding the invariant.)

  **The UTC-offset picker is gone; events carry a timezone.** An offset is a fact
  _about_ a zone on a particular date, not a property of the event, so asking for
  it alongside a free-text IANA name gave two ways to say one thing and no way to
  catch them disagreeing ("+10:00" on a Sydney wedding in November was simply
  wrong and nothing noticed). The drawer now has one grouped timezone dropdown,
  seeded on a new event with the organiser's own zone, and derives the offset for
  each timestamp from that zone on that event's own date — DST included. Changing
  the zone re-stamps Start and End together in one patch, keeping the wall-clock
  times put. New `lib/timezones.ts` holds the helpers (shared with the settings
  panel's deadline zone), including a client-side `canonicalTimeZone` so a
  fixed-offset pseudo-zone can't answer with a DST-blind constant and so the
  formatter caches key on a finite set. A blank stored zone renders as an
  explicit empty option: a `<select>` whose value matches no option displays the
  FIRST one, so a legacy row with `timezone: ""` otherwise read as
  "Africa/Abidjan" while the draft still held "".

  **The invite builder's live preview ignored the design pack.** Colours, fonts
  and copy were exact while the layout — the one thing a design pack actually is —
  was a fiction, so switching Classic → Gala changed the radio card and nothing
  else. The preview (sticky pane, mobile modal and the inline per-section cards)
  now follows the pack: hero centred vs anchored bottom-left, copy centred vs
  left-aligned, the code-entry section as a full band vs an inset panel, and
  gala's hairline under the events header. `design-layout.ts` holds the per-pack
  shapes with a drift guard asserting every catalog design has its own entry, so
  a new pack fails a test rather than silently previewing as Classic.

## 0.34.17

### Patch Changes

- Collapse the portal login pages to a single "Continue with musubi" button.

  Both portals offered a second door — "Create account with musubi", which added
  `prompt=create` so the issuer opened on its sign-up half. Both buttons left for
  the same issuer and ended in the same place, and only the issuer knows whether
  this person already has an account; asking on the cire side just made cire
  guess, and a wrong guess sent an existing organiser to a sign-up form. The
  issuer's sign-in screen carries its own "No account yet? Create one", so nobody
  is stranded — the account gets made one screen later, on the surface that owns
  account creation. The button is followed by a line saying so.

  `startCreateAccount()` in `@shared/rp-auth` and cire-api's `prompt=create`
  allowlist are unchanged and still supported; nothing in cire calls them now.

## 0.34.16

### Patch Changes

- Rebuild the host portal's write surfaces on a shared set of form controls.

  Counted across the portal, the text input had drifted into four shapes and three of the four had no focus treatment, so typing into a guest row and typing into the wedding name looked like two different products. A new `Field` primitive holds the label, the control, the hint and the errors, in two sizes — `md` for a form, `sm` for a control inside a table row — and every write surface now composes it: the settings and co-host forms, the guests and events editors, the spreadsheet import, the invite builder, the image crop modal, and the four planning modules.

  The larger part of this is accessibility. Every one of those forms used to wrap its control in a `<label>` with the hint inside the label too, which quietly makes the hint part of the input's accessible _name_ — a date box announcing as "RSVP by, the day replies are due, measured in Australia/Sydney". `Field` mints an id, splits the hint into `aria-describedby` and puts errors in a live region ahead of it, so a rejected save is announced even though focus has long left the box. Six inputs that had no label at all — three in the budget module's payment panel, three more elsewhere — now have one. Every write handler in the four planning modules also gained the portal's commit and reject haptics, matching the settings and co-host panels.

## 0.34.15

### Patch Changes

- Housekeeping behind the host-portal redesign: dependency overrides, a type-check
  gate for `@cire/host`, and a Content-Security-Policy for both portals.

  **Dependency overrides.** `bun audit` reported 7 vulnerabilities (2 high, 5
  moderate) against transitive `undici`, `fast-uri` and `postcss`. All three are
  pinned by root `overrides`; bumping them within their current majors
  (`undici ^7.28.0 → ^7.29.0`, `fast-uri ^3.1.4 → ^3.1.5`,
  `postcss ^8.5.18 → ^8.5.25`) clears the report to `No vulnerabilities found`.

  **`astro check` for `@cire/host`.** The portal had no type-check script, so
  its 167 files sat outside CI's `bun run check` — and had accumulated 163 errors.
  All fixed, none by loosening a type:

  - 135 of them were the jest-dom matchers. Vitest 4 ships `toBeInTheDocument`
    and friends at runtime but not their types, so every assertion using one was
    an error. A six-line types-only `.d.ts` pulls in
    `@testing-library/jest-dom/vitest`; no test behaviour changes.
  - 15 more were `Array.prototype.toSorted` under `lib: ES2022` (plus the
    implicit-any cascade onto the comparators). Bumped to `ES2023`.
  - The rest were real: `vi.fn()` mocks needing an explicit `Mock` annotation,
    two `WeddingList` fixtures carrying an invalid `role: "host"` and missing
    `entitlements`/`guestCap`, and a `resolveSeeds` signature in `@cire/theme`
    that declared `Partial<PaletteSeeds>` while its own `??` chain had always
    accepted a per-role `null` — widened at the definition instead of cast at the
    one real caller.

  **CSP on the organiser and vendor portals** (CHR-S-L3 / VP-S-L3). Both shipped
  `frame-ancestors 'none'` and nothing else. They now carry an enforced line with
  only the directives that cannot break a working page (`frame-ancestors`,
  `object-src 'none'`, `base-uri 'self'`) plus the real lock-down in
  `Content-Security-Policy-Report-Only`, reporting to cire-api's existing
  first-party collector — the same staging `cire/invites` used. Source lists were
  audited from the code rather than guessed: cire-api is the only `connect-src`
  origin (sign-in is a top-level redirect, which no `connect-src` governs), the
  organiser needs `data:`/`blob:` images for the crop editor and CSV export, and
  it needs no Google Font origins because the redesign self-hosts its faces. A
  `_headers` unit test in each package pins the directive set against drift.

## 0.34.14

### Patch Changes

- Rebuild the host portal's read surfaces on the shared primitives, and take the three big write panels out of the first load.

  The Overview, the module read views and the tables were each drawing their own box, alert, empty message and progress bar. They now compose `Card`, `Notice`, `EmptyState`, `Table`, `Meter` and `Stat` instead. The Overview moves to `Card` with `CardEyebrow` and `CardCta`, and reads its figures through `Meter` and `Stat`; nine files drop bespoke alert markup for `Notice`; three take `EmptyState`; three take `Table`. Getting Started's progress rail becomes the shared `Meter` too, so it animates on a transform like the Overview's rather than on a width. Same information on screen, one visual language behind it, and one place to change any of it.

  The second half is weight. The portal mounts as a single `client:only` island, so nothing paints until the whole island arrives — including the invite builder with every design in `@cire/invite-designs`, and the events editor with solid-dnd. Neither is on the path to the page an organiser lands on, and a viewer cannot open either at all. Those two and the guests editor are now `lazy()` behind a `Suspense` fallback, which takes initial-load JS from 569,541 to 399,999 bytes raw and from 159,060 to 115,098 gzipped. Pointing at one of those sub-tabs — a hover, or a keyboard focus — starts its fetch, so the click that follows usually mounts a module that is already in. The read views stay eager on purpose: they are small, and a rail click that pauses is the worse trade.

## 0.34.13

### Patch Changes

- Give the host portal a set of shared primitives, and two motion utilities to move with.

  The portal's modules had grown by copy-paste, and the copies had drifted. Thirteen hand-written error blocks carried three different paddings. The guest table and the RSVP table disagreed on the size and padding of a column head. All seven "nothing here yet" boxes set `items-start` and `text-center` at once — two rules fighting, and the fight visible on screen. `src/components/ui/` now holds one answer for each of those shapes: `Button`, `Card`, `Notice`, `EmptyState`, `Table`, `Meter` and `Stat`.

  They are deliberately small. There is no `clsx` or `tailwind-merge` in this package, so a passed `class` appends rather than overrides — anything that wants a different colour or padding wants a new variant, not a longer class string at the call site. None of them carry a focus ring, because `global.css` already gives every element a `:focus-visible` outline. `Button` does not fire a haptic either: the portal's haptic vocabulary answers the moment a change _takes_, and a press that opens a dialog or starts a request that later fails has nothing yet to confirm.

  Alongside them, two utilities the shell already needed. `createAutoSize` animates a panel between its own heights and holds nothing at rest, so a resized window or a changed font never leaves a stale pixel height behind. `createSlidingPill` moves a single highlight between tabs instead of cross-fading one per tab, which is what makes the module rail read as one control rather than a row of them.

## 0.34.12

### Patch Changes

- Load the command palette on demand, and move its ⌘K binding out of it

  The palette is the one piece of portal chrome nobody sees until they ask for it,
  so it no longer ships in the chunk that paints the page. It is fetched on first
  summon, warmed while the browser is idle, and kept mounted afterwards.

  The shortcut had to move out first: it was registered in the palette's own
  `onMount`, so a lazy palette would have hidden the keystroke that fetches it
  inside the thing being fetched. It now lives in `lib/command-shortcut`, bound
  from first paint, and its tests moved with it.

## 0.34.11

### Patch Changes

- Collapse the host portal's chrome into one row, and give it a command palette and haptics.

  The portal used to stack four bands before the first piece of content: an Astro masthead, a portal nav row, a per-wedding header, and the sub-tab strip. They are now one sticky `TopBar` that answers whose product, which wedding, and what can I do from anywhere — reading left to right. The wedding switcher is a menu on the wedding's own name rather than a separate band, and the role chip sits beside it.

  Everything the removed rows used to reach is now also reachable from a ⌘K / Ctrl+K command palette: every module of the open wedding, every other wedding, the theme toggle, security and sign-out. It is a combobox over a listbox — focus stays in the field, `aria-activedescendant` moves the highlight — and it filters on each command's hint and keywords, not just its label, so "rsvp" finds Guests.

  The module rail's sub-tabs now follow the APG tabs pattern with manual activation: arrows move focus, Enter or Space selects. That is deliberate rather than stylistic — each panel mounts a view that fetches, so selection-follows-focus would fire a request per keypress on the way past.

  Touch feedback arrives through `web-haptics`, wired at choke points rather than per call site: copy-to-clipboard, dialog dismissals, drag pickup and step, and commit/reject on the surfaces that already had a success or failure path. Silence is equally deliberate where a gesture is navigation rather than an outcome.

## 0.34.10

### Patch Changes

- Rebuild the host portal's colour, type and theme foundation.

  Both ramps are re-cut in OKLCH around a deep evergreen ground with `#2F4B26` as the brand fill and gold as metal. The light ramp is a warm cream a shade below white, tuned so an unintended light mode at night is not a flashbang. Colours are declared as custom properties and aliased through a non-inline `@theme`, so the invite preview's scoped `var(--color-*)` overrides keep working. Every pair with a contrast contract is asserted by `styles/tokens.test.ts`, which parses the stylesheet and composites translucent tokens over their real ground rather than measuring a duplicated table.

  Fonts are now self-hosted through Astro's Fonts API — Schibsted Grotesk for the interface and Cormorant Garamond for the wordmark, wedding names and the invite preview. That removes the render-blocking `fonts.googleapis.com` round trip from every page of a signed-in dashboard.

  Theme preference gains a third state. `system`, `dark` and `light` are stored separately, so opening the menu no longer silently pins a host who was following their OS. A zero-import boot script runs before first paint on both pages, and resolves to a theme even where `localStorage` throws or `matchMedia` is missing.

  `cire/host/DESIGN.md` records the token contracts, the typeface decision and the motion scale.

## 0.34.9

### Patch Changes

- Update the stale references to the live wedding's couple ordering, which was
  renamed from "Samantha & Alex" to "Alexander & Samantha" (slug `samantha-alex-a1b2c3`
  → `alexander-samantha-a1b2c3`) in the production database.

  The rename itself is pure data — the codebase is multi-tenant and holds no
  per-couple defaults — so this is comment and test-fixture upkeep only:

  - `PreviewInviteButton` tests seeded the real live slug; retargeted to the new one.
  - `ModuleShell` / `GettingStarted` fixtures use the `R & V` monogram, matching the
    hero title already stored for that wedding.
  - The comp-entitlement notes in `grant-entitlement.ts` and the
    `wedding_entitlements` schema name the couple whose comp they describe.

  Historical records (changelogs, prior changesets, and the comments explaining the
  _removed_ bespoke `V & R` hero default) are deliberately left untouched.

## 0.34.8

### Patch Changes

- Fix: a household rename in the guests editor never saved. The reconcile plan
  had create and remove ops for families but no UPDATE op at all, so an
  id-matched household with a changed name consumed the existing row (keeping
  the row and its claim code, correctly) and then wrote nothing — the editor's
  save applied "successfully" and the old name was back on reload. The same gap
  meant a before-image revert could not restore a renamed household's old name.

  - `@cire/api`: new `FamilyUpdate` (`{id, familyName}`) op in `ImportPlan`,
    emitted by `diffAgainstDb` only on the id-matched path — mirroring
    `GuestUpdate.firstName`'s rule, so the no-id CSV plan stays byte-identical —
    and applied as its own step in `applyImport`'s write set. `ImportSummary`
    gains `familiesUpdated`; the change row's persisted summary and the preview
    response carry `familyUpdates`.
  - `@cire/host`: `ChangePreview`'s households "update" cell was hard-coded
    0, so a rename-only save previewed as an all-zero plan — it now counts
    `plan.familyUpdates`. `ImportPanel`'s applied summary line shows the new
    families-updated count.

## 0.34.7

### Patch Changes

- Share the organiser component-test mocks and the OSN test-token signer

  `cire/host/src/test-support/mocks.ts` (new) holds the
  `@shared/rp-auth/solid` + `solid-toast` + `lib/api` mock factories and their
  spies, which 17 component suites were each re-declaring. `vi.mock` is hoisted
  per module so registration stays in the test file; only the factory bodies move,
  using the dynamic-import form that pulse/web already uses. Suites needing a
  different shape (an extra `useAuth` field, an `importOriginal` spread) keep
  their local mock.

  `cire/api/src/test-helpers/osn-token.ts`'s `makeOsnTestAuth()` is now a thin
  adapter over `@shared/crypto/testing`'s `makeAccessTokenSigner()`, so cire,
  pulse and zap mint test access tokens from one implementation. Its `{ key, sign }`
  shape is unchanged — all 16 cire call sites are untouched.

## 0.34.6

### Patch Changes

- Co-host add: autocomplete from the organiser's OSN connections.

  - `@cire/api`: new `OsnConnectionSearchResolver` ARC bridge
    (`createArcConnectionSearchResolver` / `createConnectionSearchResolverFromEnv`,
    `graph:read`, key-optional + FAIL-SOFT), wired through
    `createApp`/`AppOptions`/`index.ts` like its sibling resolvers.
    `GET /api/organiser/handle-search?q=` now merges two sources — the caller's own
    connections first (flagged `connected: true`), the global handle prefix search
    second — deduped, with the caller filtered out, capped at 8. The viewer id is
    the caller's own token `sub`, so an organiser can only search their own graph.
    An empty query is now meaningful: it returns the organiser's connections
    (nothing from the global search), which is what backs the portal's on-focus
    dropdown. Each source is caught independently, so one failing lookup degrades
    only itself instead of emptying the list.
  - `@cire/api`: `directory.ts` drops its private `escapeLike` for the shared
    `likeContains` from `@shared/db-utils/search` — same behaviour, one fewer copy
    of the LIKE-escaping rule to keep in sync.
  - `@cire/host`: `HostsPanel` opens its suggestion dropdown on focus with a
    "From your OSN connections" caption (fetched once per cycle), badges
    connections in a mixed result list, and drops its client-side 2-character
    floor — connections match from the first character. Manual type-and-submit is
    unchanged, and a search outage still just means no dropdown.

## 0.34.5

### Patch Changes

- Fix guest deletion in the organiser's guest editor: deleted guests could come
  back on reload.

  The editor has no delete verb — it posts the whole draft as a DesiredState and a
  deletion is the row's absence — so anything that keeps an existing row
  reachable-but-unmatched, or lets a surviving desired row adopt it, is a delete
  that applies successfully and silently does nothing.

  - `@cire/api` (`diffAgainstDb`): the per-household collection the removal scan
    reads was keyed by normalised first name, so a household holding two guests
    whose first names collide (`Sam` and `sam `, two `Guest`s) kept only one of
    them in it — the other could never be deleted, and because the event-link pass
    keyed resolved ids the same way, both twins resolved to one id and one of them
    lost its event invitations on every save. The scan now reads the household's
    full guest list, name matching is a per-name queue each desired row consumes
    from (so a duplicate roster re-imports idempotently), and the link pass keys by
    parsed position.
  - `@cire/api`: name matching is now a property of the front door (`matchByName`).
    A spreadsheet still matches id-less rows by name; the editor does not, because
    its draft carries an id for every row that exists — so deleting a guest and
    adding a different guest with the same first name in one save is a real remove
    plus create, instead of resolving the new row to the deleted one and handing it
    the deleted guest's RSVPs. The flag is persisted on the change row and re-read
    by the apply-time re-diff.
  - `@cire/api`: an existing household/event is claimed by at most one desired row.
    Two desired households resolving to one existing row used to reconcile against
    its guest list twice, the second pass removing what the first had matched.
  - `@cire/api`: a stale editor draft is refused rather than applied. `baseRevision`
    guards preview→apply, but the draft is built at load, and with name matching off
    a row whose id a co-host deleted in between would reconcile as a remove plus a
    create — dropping that row's RSVPs and returning a household under the claim
    code the draft still carried. An id that resolves to nothing now fails the diff
    and both verbs answer 409 `stale_draft`. A spreadsheet is unaffected: a dangling
    id there means the sheet carries no ids, and name matching is the design.
  - `@cire/api`: a carried claim code that is already taken is replaced with a
    freshly minted one (with a preview warning) instead of failing the INSERT
    mid-apply — `applyImport` commits in chunks and stamps the before-image last, so
    that failure left a half-written wedding with nothing to revert to.
  - `@cire/api`: new `GET /api/organiser/weddings/:weddingId/households`
    (`weddingMember()`) — the household-shaped roster read. `/guests` is
    guest-shaped, so a household holding no guests produces no rows there. It counts
    guests in SQL rather than returning one row per guest, and both roster reads are
    now `Cache-Control: no-store` (they carry claim codes) and log their failures.
  - `@cire/host`: the guest + schedule editors load that read, so a household
    with no guests (added but not yet filled, or emptied by an earlier save) is
    carried in the draft as an empty card instead of being absent from it — absence
    meant the next save deleted the household and its live claim code, having never
    shown it.
  - `@cire/host`: "Discard changes" restores the state the editor loaded
    rather than the oldest surviving undo snapshot; past the 100-entry undo cap
    (every keystroke checkpoints) that snapshot is a mid-edit state, so discarding
    kept edits while reporting the draft clean.
  - `@cire/host`: both editors register the unsaved-changes guard while
    mounted and a `beforeunload` listener while dirty, so switching module/tab no
    longer throws an unsaved draft away without asking. An apply error now also
    renders inside the preview modal (the sticky bar it used to render in sits
    behind the modal overlay), and a 409 dismisses the stale preview.
  - `@cire/host`: every roster cache carries a per-wedding generation that an
    invalidation bumps, so a fetch already in flight discards its rows instead of
    caching them — dropping the cache entry alone left the fetch's own callback free
    to write pre-mutation rows into a fresh entry, which is the deleted row coming
    back. The import-apply and revert paths invalidate households alongside events
    and guests; the three are one consistency unit.

## 0.34.4

### Patch Changes

- Let an `editor` co-host add more co-hosts.

  `POST /api/organiser/weddings/:weddingId/hosts` moves from `weddingOwner()` to
  `weddingEditor()`. `DELETE /hosts/:osnProfileId` and `PUT /hosts/:osnProfileId/role`
  stay owner-only.

  The split is additive-versus-subtractive rather than read-versus-write, and that
  is what keeps it from being a privilege ladder. `editor` is the ceiling of what
  anyone can grant — `role` is `editor | viewer` and the owner is never rowed into
  `wedding_hosts` — so an editor adds a peer, never a superior. And because
  demotion and removal stay with the owner, an editor cannot evict the owner's
  other co-hosts, cannot demote a rival, and cannot entrench themselves: every
  seat they create is reversible by the one person who cannot be removed.

  The gate swap alone would have shipped a bug. The handler passed the caller's
  own `osnProfileId` as both `addedByOsnProfileId` and `ownerOsnProfileId`, which
  was harmless only because `weddingOwner()` made them the same person. With an
  editor calling, the `owner_is_host` check would have compared the owner's id
  against the editor's, missed, and rowed the owner in as a co-host of their own
  wedding. `weddingEditor()` now derives `weddingOwnerOsnProfileId` from the query
  it already runs, and the two ids are passed separately — so `added_by` credits
  the actual adder.

  In the portal, `HostsPanel` splits `canManage` into `canManage` (owner: role
  flip and remove) and `canAdd` (owner or editor: the add form), so the UI never
  offers a button the API would refuse.

## 0.34.3

### Patch Changes

- Cap co-host seats, and show the owner who created each one.

  A pre-merge security review broke the claim the editor-can-add design rests on.
  `POST /hosts` had no cap while the list endpoint truncates at 200 rows, so an
  editor could add 211 seats, have 200 listed, and leave 11 live co-hosts the
  owner could neither see nor name in a `DELETE`. "Every addition an editor makes
  is reversible by the one person who can't be removed" silently ran out.

  `MAX_HOSTS_PER_WEDDING = 50` is now enforced in `hostsService.add` (409
  `host_cap_reached`), sitting well below the now-named `LIST_CEILING = 200` so
  "the list shows every seat" is a structural invariant rather than a coincidence.
  `list()` also returns the true `total`, and the panel raises an alert when it
  exceeds the rows shown — a wedding seeded above the ceiling before the cap
  existed can no longer look complete.

  Each row's `added_by_osn_profile_id` is surfaced to the owner (with the adder's
  handle resolved alongside the co-host's), so a seat the owner did not create is
  visible as such. Every seat reads the household claim codes and the dietary
  export, so who created one matters.

  The add and remove routes also move from per-IP to per-user rate limiting: with
  the principal set widened from one owner to the owner plus every editor, an IP
  bucket both under-protects and is shared unfairly between co-hosts behind one
  NAT.

## 0.34.2

### Patch Changes

- Centre the RSVP-by line, lift desktop type, warn about the contrast the palette
  can't fix, and stop the hex field completing colours by itself.

  The RSVP-by line shipped left-aligned so it sat with the cards it labels. One
  line governs every card, though, and running it along their left edge makes it
  read as a note on the first one — it is now centred in both design packs, on the
  section's own axis.

  Desktop type steps up one notch: the guest site's root goes 16px → 17px at
  `min-width: 1024px`. The invite's whole scale is written in rem — every
  `text-[0.82rem]` and every heading `clamp()` curve — so the root size is the one
  lever that lifts all of it at once, and the rem-based spacing riding along is
  what keeps the lift from crowding the text. Breakpoints are unaffected: `rem`
  inside a media query resolves against the root's initial size, not the declared
  one.

  A contrast warning is back in the scheme editor, as the complement to
  enforcement rather than a return of the old advisory. `derivePalette` holds each
  token to WCAG against ONE backdrop, because a token nudged to clear every
  surface it might ever touch gets dragged to an extreme by the hardest pair and
  stops looking like the organiser's colour. The surface it never walks is
  `raised`, derived as `card` ± 0.05 lightness — so a pair can clear against the
  card and miss against `raised` by a hair. New `paletteContrastWarnings(tokens)`
  in `@cire/theme` measures the residue on the derived token map, never on the
  seeds, so the ratio it quotes is the one a guest gets; `PaletteField` lists each
  with its measured ratio and the bar it missed.

  Every pair names the surface it measures, which is the easy thing to get wrong:
  `EventCard` is `bg-surface-raised` while the modal shell is `bg-surface`, and
  everything on the modal shell is already enforced. So the pairs are event
  titles, venue and description text, and the date line — all on `raised` — plus
  muted text on the page. Secondary text is held to 4.5:1 rather than the
  derivation's 3:1 UI floor, since every muted site on the invite is 0.74–0.92rem
  text; all five presets clear that anyway. `--color-bloom` gets no pair at all,
  because it currently has no render site on the guest site.

  All five curated presets are clean, which is what makes a non-empty list worth
  reading, and it warns rather than blocks — the fix, usually moving `card` back
  toward `ground`, is a design decision the builder cannot make for anyone. The
  two notices answer different questions and both can be true at once: a white
  page with a white card has its `ink` rescued and still leaves four pairs short.

  Finally, the colour picker's hex field no longer completes a half-typed code.
  Guarding our own commit path was never enough. Kobalte's `ColorField` runs its
  own blur handler that parses whatever is in the field and writes the expansion
  back, and Kobalte composes handlers with `composeEventHandlers`, which calls
  every one unconditionally and ignores `preventDefault` — so that handler could
  not be pre-empted from outside. Three digits into `#d4af37`, the partial `#d4a`
  is valid shorthand: it became `#DD44AA` and committed the moment focus left the
  field, which is any click on the colour area, the next picker, or outside the
  popover. The field is now a plain `<input>` we own. Leaving it re-prints a
  committed hex in canonical form and restores the last committed colour for
  anything incomplete, so an abandoned edit never invents a colour, and a
  keystroke that can't belong to a hex code is refused outright. Three-digit
  shorthand no longer expands on blur — the deliberate trade, since every full hex
  passes through its own three-digit prefix on the way in. A discard now says so
  (`aria-invalid` plus a described-by "Needs 6 digits — kept #D4AF37"), since
  snapping the field back is visible to anyone watching it and invisible to
  everyone else.

## 0.34.1

### Patch Changes

- Let an `editor` co-host set the wedding's RSVP-by date.

  The deadline lives in Settings, which is owner-only — but it is the one field
  on that panel that _runs_ the wedding rather than describing it. The co-host
  chasing replies is exactly the person who needs to move the date.

  `PUT /api/organiser/weddings/:weddingId/settings` moves from `weddingOwner()`
  to `weddingEditor()` plus a field-level owner check, because a middleware can't
  say "this field, not that one": the gate decides who reaches the handler (a
  `viewer` still gets 403 `read_only_role`), and the handler rejects a non-owner
  patch that touches anything beyond `rsvpDeadline`/`rsvpDeadlineTimezone` with
  403 `owner_only_fields`, naming the keys. Shape is decoded first, so a co-host
  who typos a date is told the date is wrong rather than that they lack
  permission for a field they may write. The refusal is whole — a patch mixing
  the deadline with an owner-only field writes neither — and it is a refusal
  rather than a silent filter, since a save that reports success while discarding
  half the form is the worse failure.

  The allow-list is derived from the request schema's own field list and reads
  each key the way the writer does, so the gate and the write path cannot
  disagree about what a patch contains, and a setting added later is owner-only
  from the moment it exists. Both deadline keys travel together: admitting the
  date without its zone would leave a co-host able to set a deadline they can't
  say the zone of, and the zone is what makes "the end of that day" mean
  anything.

  Two consequences of the profile no longer having a single writer:

  - The settings UPDATE now names only the columns the patch carries. The old
    full-row read-modify-write meant a co-host's deadline save rewrote
    `displayName` and `currency` from a value read moments earlier, able to
    revert an owner's concurrent edit to a field the gate exists to protect.
  - Migration `0056` adds `weddings.updated_by_osn_profile_id`, so a change to a
    guest-facing lock has an author. An owner who finds RSVPs closed can now
    establish whether they did it themselves. NULL on existing rows reads as
    "unknown", never as "the owner".

  An RSVP-by date can no longer be set in the **past** by anyone, owner included:
  a backdated deadline locks the invite for every guest the instant it lands, and
  a guest turned away is told only that RSVPs closed, never that the date moved
  under them (400 `rsvp_deadline_in_past`). Today stays available — the deadline
  closes at the _end_ of its day — as does leaving a naturally lapsed deadline
  alone, or clearing it to reopen replies. The check runs on the resulting
  date+zone pair through the same `isRsvpClosed` the guest write gate uses, so
  the two can't disagree about when a day ends.

  In the portal, a co-host sees the profile fields still disabled with the
  RSVP-by picker live, under a button labelled "Save RSVP-by date" — "Save
  settings" beside five disabled fields reads as a button about to overwrite
  them. That save sends the deadline pair alone, not the untouched values sitting
  in the disabled inputs, which would earn the 403. A refused save now blames the
  permission instead of telling the organiser to check fields that are fine.

## 0.34.0

### Minor Changes

- The cire invite's closing image is now a **full-bleed band**, spanning the guest
  page edge to edge, instead of the 200px centred square it shipped as.

  The slot was sized for a monogram or a signature; a photograph is what couples
  reach for, and at 200px the sign-off read like a stray avatar rather than the
  invite's closing image. It now spans the viewport, with the note (when there is
  one) reading below it on the section surface.

  - `@cire/invites`: `InviteClosing.tsx` renders the image at `w-full` with square
    corners, and **the crop decides the height** — the box takes the crop's true
    pixel aspect and renders the framed region exactly (`cropBackgroundStyle`, the
    technique it already used), so an organiser who crops a 3∶1 panorama publishes
    a 3∶1 panorama and one who crops a 4∶3 scene publishes a 4∶3 scene.

    This is deliberately not the hero backdrop's treatment, which pins a
    viewport-shaped box and demotes the crop to a focal point: the hero's box is
    dictated by the screen it fills, while this band has no shape of its own to
    defend, so the crop editor can be honest. With no crop saved the image keeps
    its natural proportions (`h-auto`) — nothing was chosen, so nothing is cut.

    `85dvh` is the single bound, for the one bad case (a 4∶5 portrait at 1440px
    wide would otherwise want 1800px of band and bury the note) — and on the
    cropped path it bounds the box's **width**, not its height: `width: 100%` plus
    `max-width: 85dvh × aspect`. A `max-height` clip would show a top-anchored
    crop's top strip only, since the background layer sits at the crop's own
    offset and can't tell the box got shorter. So an extreme portrait crop stops
    being edge-to-edge (a centred column at the widest size that fits a screen)
    rather than being cut; wide crops are untouched — a 2∶1 band is still
    1440×720 on a laptop, 390×195 on a phone.

    Two properties keep the band from moving the page under the guest, neither of
    which a 200px square needed: `aspect-ratio: auto 16/9` on the `<img>` (the
    fallback form — a box is reserved before a lazy, `content-visibility`-deferred
    image decodes, and the source's own ratio still wins afterwards, so the note
    and the site footer no longer jump down by up to a screen height), and a
    `contain-intrinsic-size` computed from the band's real geometry
    (`auto calc(100vw / aspect + 24rem)`) instead of a flat guess.

    Variants followed the box: `thumb`/`card` at `sizes="200px"` became
    `card`/`hero` at `sizes="100vw"`, and the crop layer's tightness-based variant
    pick collapsed to plain `hero` (1600w — a background can't carry a `srcset`,
    and at viewport width the 320w thumb was far too soft). Still `loading="lazy"`
    and `decoding="async"`: the section sits below every event card.

    One layout knock-on: the section's horizontal padding moved off the
    `<section>` onto the note's own block, since the band has to reach past it.

  - `@cire/host`: the builder's section preview (`SectionSample`, the markup
    behind both the inline per-section card and the composed `PreviewPane`) now
    renders the band **edge to edge and crop-aware** — same exact-region render,
    same crop-driven aspect as the invite — so "what will my closing image look
    like" has a truthful answer before saving. `imageCrop` is threaded through
    `PreviewPaneProps["closing"]` and the inline preview to reach it.
    `CROP_ASPECT.footer` went 1∶1 → 16∶9, so the crop editor opens on the shape
    most couples want here rather than a square, and the Closing Section
    description says the image spans the page edge to edge like the hero.
  - Both `cropAspectRatio` mirrors now clamp the crop's pixel aspect to
    `[0.05, 20]`. `natW`/`natH` are validated only as positive and finite, so an
    extreme pair yields a ratio that stringifies to exponential notation — which
    CSS rejects outright, dropping the `aspect-ratio` declaration and rendering
    the band as a zero-height box for every guest of that wedding.

  No API, schema or wire change — same `footer_image_key` / `footer_image_crop`
  storage, same claim gate, same endpoints. Existing closing images keep the
  region their crop already framed; only the size it publishes at changes.

## 0.33.0

### Minor Changes

- Cire host dashboard: upload the events CSV or the guests CSV on its own — both
  sheets are no longer required on every import.

  Previously the spreadsheet front door demanded `eventsCsv` AND `guestsCsv` on
  every request, so an organiser who only moved a ceremony time had to re-export
  and re-upload the whole guest list alongside it (and vice versa). Omitting a
  sheet was not merely unsupported but dangerous by construction: the desired
  state is the whole truth, so an empty guests sheet reconciles by deleting every
  household.

  - `@cire/api`: new `ChangeScope` (`both` | `events` | `guests`) threaded from
    the request body through the diff, the change row and revert.
    `CsvChangeBody` now takes each sheet as optional with a refinement requiring
    at least one (neither ⇒ the shared 400). `diffAgainstDb` gains
    `options.scope`, which SUPPRESSES ops for the unmanaged half rather than
    diffing it against an empty desired state — an events-only change emits no
    household/guest/link op at all, a guests-only change emits no event op, not
    even a no-op update that would bump `updated_at` and re-resolve every
    Pinterest link at apply time. A guests-only upload matches its attendance
    columns against the events that already exist, read once and mapped straight
    from DB rows, and re-read from LIVE state at apply so a concurrently-added
    event isn't a stale snapshot. `scope` is persisted on the change row's
    summary and decoded back at apply, so the TOCTOU re-diff manages exactly the
    halves the preview did; a row written before this change has no `scope` and
    defaults to `both`. `revert` treats a blank snapshot half as "not captured"
    instead of "empty", and only replays a `kind='import'` predecessor, so the
    legacy prior-import path can never turn a partial upload — or an editor
    save's JSON blob — into a mass delete. The preview response echoes `scope`.

    D1 read counts, precisely: an events-only preview saves four reads (three
    guest-table reads plus the now-conditional `weddings.codeStyle`); a
    guests-only upload is at parity with a two-sheet one. The events-only saving
    is preview-only — `captureBeforeImage` correctly re-reads the guest tables at
    apply, because an events-only change that removes an event cascades
    `guest_events` and `rsvps`, so that snapshot is load-bearing for revert.

  - `@cire/host`: both file inputs are optional — Preview stays disabled
    until at least one sheet is chosen, and the panel posts only the keys it has
    (an omitted key, never `""`). A live hint names what each selection will and
    won't touch ("Guests only — your schedule won't be touched"), echoed back
    from the server's decoded scope on the diff preview. Each chosen sheet gets a
    Remove control that also drops any preview computed from it, so Apply can't
    commit a plan for a file that is no longer selected. The chosen-file chip
    moved out of the `<label>` — nested there it inherited the label's text as
    its accessible name and a click would have re-opened the file picker. Copy
    and the three-step format guide reworked around one-or-both.

## 0.32.0

### Minor Changes

- Cire spreadsheet import: say what's actually wrong with the CSV.

  A failed import rendered as the bare words "Malformed spreadsheet" — the same
  message for fourteen genuinely different problems, with no hint of which of two
  files to open, which row, or what to change. The API had already worked all of
  that out; the portal was discarding it.

  - `@cire/host`: new `lib/import-errors.ts` turns the structured 422 into a
    sentence that locates the problem and says how to fix it — e.g. "In your
    events sheet, row 4, column 2 — Start must look like 2026-11-14T15:00+11:00 …
    opening the file in Excel, Numbers or Sheets can silently rewrite that cell as
    something like 14/11/2026 15:00." Covers every `MalformedSpreadsheetReason`,
    missing/unmatched columns, the formula guard, 409 re-preview, 413 size and 402
    capacity, and falls back to the server's own text (then the status) for
    anything unrecognised, so a future server-side failure is never a blank box.
    `ImportPanel` uses it for both preview and apply, which previously threw away
    `reason`, `row`, `column` and `sheet` entirely.
  - `@cire/api`: parse errors now carry `sheet` (`events` | `guests`), stamped by
    the parser that raised them, because "Malformed spreadsheet" with two files in
    flight doesn't say which one to fix. Preview and apply share one 422 body
    builder — previously preview omitted `column` and apply returned nothing but
    `error`, so the same bad upload reported differently depending on which verb
    hit it. `snippet` stays unreflected (untrusted cell content).
  - `@cire/api`: a leading UTF-8 BOM is stripped before parsing. Excel, Numbers and
    Google Sheets all write one; left in, it became part of the first header cell,
    so a sheet plainly headed `Event Name` was rejected with "Missing required
    column: Event Name" — an error the organiser had no way to falsify, since the
    character is invisible in every editor they'd check with.

## 0.31.0

### Minor Changes

- RSVP deadline for cire invites: an organiser sets a "kindly respond by" date and
  the invite locks after it. Guests see the date on their invite and can reply — and
  change their reply — up to the end of that day; past it the guest RSVP write is
  refused and the invite renders read-only. A wedding with no deadline set behaves
  exactly as before, which is what every existing wedding reads as.

  - `@cire/db`: migration `0055_rsvp_deadline.sql` adds `weddings.rsvp_deadline`
    (date-only ISO `YYYY-MM-DD`, inclusive of its whole day) and
    `weddings.rsvp_deadline_timezone` (the IANA zone that day is measured in;
    `NULL` ⇒ UTC). Both nullable, so every pre-0055 row means "no deadline". They
    live on `weddings` rather than `wedding_invite_customisations` because that
    table is strictly presentational and this pair gates a write; the wall-time +
    zone pairing mirrors `events.start_at`/`timezone`.
  - `@cire/api`: `lib/rsvp-deadline.ts` is the single place a date becomes an
    instant — the last millisecond of the day in its stored zone, via a two-pass
    `Intl` offset so a DST-transition day resolves on the offset the day _ends_ on.
    It fails OPEN on a malformed date (no deadline) or an unresolvable zone (UTC),
    since a data problem must never lock guests out. `POST /api/rsvp` returns
    403 `{"error":"rsvp_closed"}` once the deadline has passed, reading the columns
    in the join it already makes for the family's kind (no extra round-trip), and
    counts refusals on `cire.rsvp.blocked{reason}`. The organiser-recorded RSVP
    endpoint is deliberately NOT gated — a phone or paper reply arriving after the
    date is exactly the case the deadline creates. The claim payload gains
    `rsvpDeadline: {date, timezone, closesAt, closed} | null`, and the Settings
    body accepts `rsvpDeadline` + `rsvpDeadlineTimezone` (zone validated against
    the runtime's own ICU data; clearing the date clears the zone in the same write,
    so a zone can never outlive its date).
  - `@cire/invites`: one verdict drives three surfaces in both design packs — a line
    under the events heading ("Kindly respond by …" / "RSVPs closed on …"), each
    card's Respond button (disabled and relabelled "RSVPs closed"; Event Details
    stays reachable), and the RSVP sheet (read-only, no submit button, dismiss says
    "Close"). Dates render in the wedding's zone, not the reader's. A single timer
    scheduled at `closesAt` — nothing polls — locks an invite left open across the
    deadline instead of letting it lead to a server 403, and an `rsvp_closed` 403
    gets its own copy, distinct from the authorisation 403.
  - `@cire/host`: an "RSVP by" date picker in wedding Settings (owner-only,
    like the rest of that panel), which stamps the organiser's own time zone when
    the date is picked or changed and names that zone in its hint.

## 0.30.8

### Patch Changes

- Three cire/host findings, plus a bug found while closing them.

  **A third hand-inlined `isAuthExpired`, and a narrower one.** `EnquiriesView`
  open-coded the predicate on its initial-load failure path while every other
  view imported the shared helper. The inline copy read `_tag` first and returned
  false for _any_ other tag, never falling through to the printout check that
  catches an Effect-wrapped failure — so a session expiry during the enquiries
  load left the organiser staring at an empty inbox instead of being sent to
  sign-in. Now uses `isAuthExpired`.

  **ENQ-P-W3** — the enquiry inbox and thread each built a fresh
  `Intl.NumberFormat` per call inside a `<For>` row. Both now use a memoised
  `lib/money.ts`, keyed on (currency, precision) since the two call sites want
  different precision. The failure path is memoised too, and that is the half
  that mattered: `Intl.NumberFormat` throws on an unknown currency code, so the
  old `try`/`catch` cost a construction _and_ a throw per row.

  **ENQ-P-I1** — replying refetched the entire inbox to learn one row's new
  timestamp. The server's reply path sets only `lastMessageAt` + `updatedAt` on
  that row (status moves on quote, not on message), so the post-reply row is
  derived locally and upserted through the live signal. No error fallback: the
  selected row comes from the same cached list, so a miss means the thread was
  never on screen and the handler could not have run.

  **T-M2 (cire)** — `lib/invite-emptiness.ts` is a hand-maintained mirror of the
  guest site's copy with nothing checking they agree. A drift there doesn't break
  anything visibly, it just makes the builder's "Shown / Hidden — empty" badges
  lie about what a guest will see. The packages share no code, so the test
  asserts the contract both copies claim rather than importing across them.

  The `EnquiriesView` reply test previously asserted a status flip using a
  refetch mock the API cannot produce; it now asserts the row's timestamp
  updating through the live signal, with a second test pinning that no
  list-sized read is issued.

## 0.30.7

### Patch Changes

- T-M2 (cire) — `cire/host/src/lib/api.ts` shipped untested. `isAuthExpired`
  decides between "bounce the organiser to sign-in" and "show an error", so both
  misclassifications are user-visible: a false negative leaves a dead dashboard
  behind an expired cookie, a false positive throws someone out of a task
  mid-edit. Its string-match arm is fragile, and it now has tests pinning the
  shapes it must and must not accept.

  Writing them found a real defect: `String(x)` throws on a null-prototype
  object, so the predicate could throw from inside a `catch` block rather than
  returning `false` — swapping a recoverable expiry for an unhandled rejection.
  Guarded. Also covers `redirectToLogin`'s `returnTo` handling (same-origin path
  only, never an absolute URL; `/login` is not remembered).

## 0.30.6

### Patch Changes

- Refresh dependencies across the cire stack as part of the monorepo-wide
  maintenance audit — `astro` 7.1.1 → 7.1.3, `@astrojs/cloudflare` 14.1.3 → 14.1.4
  (fixes an Actions dev-server crash and an over-ridden `cache: { enabled: false }`
  in wrangler config), `tailwindcss` 4.3.0 → 4.3.3, `wrangler` 4.100 → 4.114,
  `miniflare` → 4.20260722.0, `vitest` → 4.1.10, `solid-js` 1.9.13 → 1.9.14, and
  `effect` 3.21.2 → 3.22.0.

  All patch/minor bumps; no breaking changes or migration steps.

## 0.30.5

### Patch Changes

- Collapse the invite builder's section tabs into a menu on phones.

  The builder's eight section tabs can't share a line below `@3xl/builder`
  (48rem), and the row was `overflow-x-auto` — so on a phone Closing and Message
  sat off the right edge with nothing to say so, the same failure the module strip
  had before it became a sheet.

  Below that threshold the tabs now collapse behind a trigger naming the current
  section — its label, its `n/8` position and its Shown/Hidden dot, so the menu
  only has to be opened to move, never to orient — which opens them as a
  two-column grid: all eight on screen at once (≈206px tall on a 390px phone, so
  nothing scrolls), 44px touch targets, positioned against the sticky bar so
  opening it overlays the form rather than shoving it down. From `@3xl/builder` up
  the trigger is `display: none` and the tabs are the same static row as before.

  It re-lays-out the SAME `role="tablist"` rather than rendering a second copy of
  the tabs: each section panel's `aria-labelledby` points at `${id}-tab`, so a
  duplicate would give every panel two candidate labels and assistive tech two
  tabs widgets.

  Four things dismiss the menu: a selection (which hands focus back to the
  trigger, since collapsing takes the focused tab to `display: none` and focus
  with it), `Escape`, an outside press, and **focus leaving the nav** — that last
  one because the menu is an opaque overlay across the top of the active section,
  so tabbing forward instead of selecting used to land focus in a form control the
  organiser could no longer see, with no keyboard way to uncover it. The observer
  that already picks the preview layer also collapses the menu when the container
  grows past the threshold, so a menu opened on a phone can't survive a rotate and
  start dropping focus on wide tab clicks.

  `ArrowDown`/`ArrowUp` work only while the menu is open — on the wide single-line
  row they belong to the browser, and handling them there swallowed page scroll —
  and they step by the grid's column count, so "down" is the item below rather
  than the one to the right. The trigger's accessible name carries the
  Shown/Hidden state as a clause, since its dot is `aria-hidden` and an
  `aria-label` would override any `sr-only` text.

  Twelve tests cover the trigger's live naming and state, the collapse, all four
  dismiss paths, the crossover collapse, both arrow contracts, and the
  single-tablist invariant.

## 0.30.4

### Patch Changes

- Show the invite builder one section at a time.

  The invite builder's eight section cards used to stack in one long vertical
  page with a sticky pill row that scrolled to each one. The pill row is now a
  real tab switcher — one section shown at a time — and a "Preview" button next
  to it opens the composed live preview in a modal on mobile, where there's no
  room for the sticky side pane. Also fixed the mobile preview's hero title
  being disproportionately large: it scaled off the real browser viewport
  (`vw`) instead of the small preview box it actually renders into.

## 0.30.3

### Patch Changes

- Re-order the schedule by dragging, not by clicking arrows.

  The host dashboard's Schedule → Edit list had a ▲/▼ button pair on every event
  row. Those are replaced by a grip handle you drag, built on
  [solid-dnd](https://github.com/thisbeyond/solid-dnd) — `DragDropProvider` +
  `DragDropSensors` + `SortableProvider` + `createSortable`, with `closestCenter`
  for a single-column list. It's a native SolidJS library, so there's no adapter
  layer.

  The row registers via `sortable.ref` and applies
  `maybeTransformStyle(sortable.transform)` itself, with `sortable.dragActivators`
  spread onto the grip — deliberately not the `use:sortable` directive, which would
  make the whole row the drag affordance and swallow text selection along with the
  row's own Edit/Delete buttons. The draft store follows suit:
  `moveEvent(key, ±1)` becomes `reorderEvents(from, to)`.

  **solid-dnd ships a pointer sensor only — no keyboard sensor, no
  announcements.** Dragging alone would therefore have made this an accessibility
  regression on the arrows it replaces, so the list supplies that path itself: the
  grip is a real `<button>` handling Arrow Up/Down, focus is restored explicitly
  after a move (a keyed `<For>` moves the row's node, but a DOM move is
  remove-then-insert and focus doesn't reliably survive it), every move is
  announced through a polite `role="status"` live region, each grip's `aria-label`
  carries its current position, and an `aria-describedby` hint states the
  arrow-key affordance. `touch-action: none` on the handle keeps touch drags from
  being eaten by scrolling.

  Measured cost on the organiser's main chunk: **+13.1 KiB raw / +4.3 KiB gzip**
  (474,925 → 488,348 B raw). No code-splitting is needed — the chunk stays under
  Vite's 500 KiB warning, with ~23 KiB of headroom.

  Frontend-only: no API, schema or `sortOrder` semantics change.

## 0.30.2

### Patch Changes

- Make the host portal fluid: a `page-frame` measure that scales with the screen,
  intrinsic `auto-grid` card grids, and the wide layouts the shell already
  declared but could never reach.

  The shell has queried **containers** rather than the viewport since the
  2026-07-22 redesign, but `index.astro` capped the page at a fixed
  `max-w-[1100px]`. On a widescreen that left the portal as a narrow column
  between two empty margins — and, less visibly, held the panel below every wide
  threshold the components declared: the invite builder's `@4xl/builder`
  side-by-side `PreviewPane` was unreachable code on exactly the screens it was
  written for.

  Two utilities in `global.css` now carry the intrinsic half of the system:

  - **`page-frame`** — `cqi`-based gutters and `max-width: var(--page-max, 100rem)`.
    Worn by the masthead, `<main>`, the login card (`[--page-max:30rem]`) and the
    two portalled editor save bars, so a `fixed` bar lines up with the page behind
    it.
  - **`auto-grid`** — `repeat(auto-fit, minmax(min(100%, var(--auto-grid-min)), 1fr))`.
    Card and field counts follow the available width with no `grid-cols` ladder to
    extend: Overview's stat cards, the wedding list, checklist buckets, budget
    categories, event cards, directory listings, settings fields, the CSV import
    steps and the builder's field grids.

  New shape switches (container queries, because these change the layout rather
  than scale it): Overview gives the agenda a fixed-measure left column beside the
  stat cards at `@4xl/panel`; `EnquiriesView` becomes real master-detail at
  `@3xl/enquiries`, keeping the inbox mounted and hiding it with
  `@max-3xl/enquiries:hidden` on narrow layouts (`EnquiryInbox` gained
  `selectedId` + `aria-current` so the open thread is marked); the module rail is
  `sticky top-6 self-start` from `@2xl/shell` up, so the modules no longer scroll
  away on a long panel.

  Also fixes two components that were querying a container they didn't live in —
  the event card's details grid (now its own `@container/card`) and the builder's
  field grids (now intrinsic, since they sit in the form column, not the builder).

  No data, route, hash or copy changes. Contract documented in
  `cire/wiki/architecture/host-portal-layout.md`.

  Also mounts only the preview layer that is actually visible. The invite builder's
  five inline per-section previews and its composed pane used to both be mounted at
  every width with a container query hiding one, so the idle layer still took every
  token write on every keystroke and colour-drag frame — cheap while the pane was
  unreachable, wasteful now that it is the wide default. The builder observes its
  own `@container/builder` element (a `ResizeObserver`'s `contentRect` is the same
  content box a container query evaluates, so the crossover cannot drift from
  `@4xl/builder`) and mounts one layer or the other, taking `previewTokens()`
  consumers at a given width from 11 to 6. An unmeasurable width — no
  `ResizeObserver`, or a 0-width report from a `display: none` ancestor — still
  mounts both, since unmounting a layer we cannot measure could leave an organiser
  with no preview at all.

## 0.30.1

### Patch Changes

- Fix: the host dashboard's live previews now reflect the typography settings.

  The invite builder's "Look" card holds the five typography options (heading
  size / weight / style, body weight / style) and, directly above them, the
  colour-scheme **Live preview**. That preview already received the shared token
  map — typography variables included — but its sample heading pinned
  `font-light italic` at a literal `1.5rem` in Tailwind classes, so it rendered
  identically whatever the organiser picked, an inch below the controls. It now
  follows `--invite-heading-scale` / `-weight` / `-style` with the guest packs'
  literals as fallbacks (`300` / `normal` / ×1), exactly as `HeroSample` and
  `SectionSample` do, so a "Default" scheme still renders unchanged.

  The body pair moved up a level at the same time. `--invite-body-weight` /
  `-style` were declared on the one muted body line in each section sample, so a
  "Body weight: Bold" pick moved that single span and left the eyebrow and the
  mini event card behind. They now ride the section wrapper — beside the body
  face, and inheriting to every line under it — which is how `global.css` applies
  them to the guest invite's `<body>`. Headings keep pinning their own weight and
  style, so an italic body still never drags them along. The pair is written as
  Tailwind arbitrary properties, matching the guest packs' existing
  `[font-weight:var(--invite-heading-weight,300)]` idiom.

  No wire, schema or storage change: the same closed enum keys resolve through
  the same `typographyVars` map in `@cire/theme`.

  Also closes the drift underneath it. `@cire/theme` has always been the single
  source of truth for what a SET option resolves to, but the UN-set state — the
  pack's base look, written as the `var()` fallback — was a literal repeated at
  every call site, ~30 references with nothing checking they agreed. A pack that
  changed its base heading weight would have left every organiser preview quietly
  misrepresenting "Default": this same bug, one level down.

  `TYPOGRAPHY_FALLBACKS`, `typographyVar()` and `headingSizeCss()` now name those
  values once. The organiser's preview samples call them and hold no literal at
  all. The guest packs cannot — their declarations are Tailwind arbitrary-property
  classes, and Tailwind generates CSS by scanning source text, so an interpolated
  class name emits no rule — so those stay literal and are held to the canonical
  values by a lockstep test that scans both packages, failing on a value that
  disagrees or a reference that omits its fallback.

## 0.30.0

### Minor Changes

- Invite builder UX + structure pass — reactive unsaved-changes protection, a
  persistent composed preview, per-section error placement, and the split of the
  1,650-line `InviteBuilder.tsx` into a `components/invite/` directory
  (orchestrator + `model.ts` + `fields.tsx` + `previews.tsx` + `ImageField` +
  `DesignPicker` + `PreviewPane`; the old import path survives as a re-export).

  - **Unsaved changes are visible and guarded.** The form state moved from ~20
    signals + non-reactive snapshots to one `createStore` draft with memoised
    per-half dirty state: the save button disables when clean, the sticky bar
    shows live "Unsaved changes" / "All changes saved", `beforeunload` warns on
    tab close, and the new `lib/unsaved-guard` lets `OrganiserApp.setRoute`
    confirm before in-app navigation discards a dirty draft.
  - **Persistent preview pane.** At wide widths a sticky pane composes the whole
    guest page (hero → story → welcome → events → closing) on its tone surfaces
    with a desktop/phone toggle; inline per-section previews remain the narrow
    layout fallback. Hero previews are now crop-aware (saved rectangles render
    with the guest's background-fraction technique) and the phone frame uses the
    hero's phone rectangle.
  - **Mixed persistence models are marked.** Instant-apply controls (image
    upload/crop/remove, design selection) carry an "applies immediately" badge;
    image removal is confirm-gated; upload/remove failures surface inside their
    own section card instead of the distant save bar.
  - **Navigation + disclosure.** A sticky section jump list mirrors the
    Shown/Hidden badges as dots; the hero display sliders and fine typography
    options fold into disclosures; the hero preview moved above its controls;
    per-section "Reset section" reverts a card's draft fields.
  - **Validation + accessibility.** Copy fields enforce the server caps
    client-side (`maxlength` + live counters mirroring `InviteTextBody`);
    Shown/Hidden badges announce via `role="status"`; locked premium designs use
    `aria-disabled` (perceivable, keyboard-reachable, unselectable) instead of
    `disabled`; sliders carry `aria-valuetext`; the builder is a real
    `<form onSubmit>` so Enter saves; tone pickers render as surface swatches;
    field labels drop the micro-caps treatment for a readable size.

## 0.29.0

### Minor Changes

- Closing section on the cire guest invite: the couple can now end the invite in
  their own words. A new LAST SECTION carries an optional image — a monogram,
  motif or signature — over an optional closing line ("Looking forward to
  celebrating with you", "No boxed gifts please").

  Like the hero and Our Story it is a conditional segment with **no built-in
  defaults**: set neither and the whole section renders nothing, so every existing
  wedding is unchanged. The two pieces are independent — either alone is valid.

  It is delivered **only after the guest claims their code**, like the events
  list: the note is addressed to the invited household, not to anyone holding the
  URL. That gate is enforced at the API — the unauthenticated
  `GET /api/invite/:slug` redacts the closing section, the content rides the claim
  response, and the motif's bytes require a session bound to that wedding. And it
  is **not** part of `SiteFooter`, which stays site-wide chrome (the couple's
  title over the legal links + privacy control) rendered on every document
  including `/privacy`, `/terms` and 404.

  It carries **no new theme setting** — it paints whatever surface the organiser
  chose for "Code Entry & Welcome", so the couple's two direct addresses to their
  guests match and the builder gains no extra knob.

  - `@cire/db`: two forward-only D1 migrations on `wedding_invite_customisations`
    — `footer_message` (`0049_invite_footer_message.sql`) and `footer_image_key` /
    `footer_image_crop` (`0050_invite_footer_image.sql`), plus the lockstep DDL
    mirror in `cire/api/src/db/setup.ts`.
  - `@cire/api`: `footerMessage` on the total `PUT /invite/text` body
    (`copyField(300)`, over-cap ⇒ 400, trimmed and collapsed to `null` when
    empty), and `footer` joining `INVITE_IMAGE_SLOTS` so the existing upload /
    remove / crop routes serve it with no new endpoints. Both surfaced as a
    `footer` object on the organiser and public invite reads. The theme body is
    untouched.

    Adding a third image slot meant replacing the service's five
    `slot === "hero" ? … : …` branches with one `SLOT_COLUMNS` map — each of those
    would otherwise have written the new slot's image into the story's columns.
    `asset-reconcile`'s `loadReferencedKeys` also learned the new column: that
    query decides which R2 objects are live, so an unlisted slot's images would
    have been swept as orphans past the grace window. Both are pinned by tests
    (slot isolation on upload/remove/crop; a reconcile case seeding every slot).

  - `@cire/api`: the closing section is withheld from the public read.
    `inviteService.getForSlug` redacts `footer`; `claimService.lookup` returns it
    as `closing` beside the events; `GET /api/invite/:slug/image/footer` requires a
    `cire_session` whose family belongs to that wedding (a bare session only proves
    the holder claimed _some_ household's code) and answers `Cache-Control:
    private`, 404ing rather than 401/403 so an unclaimed visitor cannot learn
    whether a closing image exists. `hero` and `story` are untouched — still
    public, still publicly cacheable.
  - `@cire/invites`: new `InviteClosing.tsx` rendered by both design packs'
    `InvitePage` from `claimResult().closing`, below the events — so the render
    gate and the data gate are the same gate. Hidden entirely via the shared
    `isFooterEmpty` predicate; the image uses the same crop-fraction CSS technique
    as the story photo, capped at `min(200px, 45vw)`, square by default, `lazy` +
    `content-visibility: auto` since it is guaranteed off-screen at mount.
    Deliberately not `opacity-0` — a section that needs the unlock motion chunk to
    become visible is one that can stay invisible when that chunk fails to load.
  - `@cire/host`: a "Closing Section" card in the invite builder with the
    image field, the note field and a live preview on the welcome surface, plus
    the **"Shown" / "Hidden — empty"** badge driven by `isFooterEmpty` (note OR
    image). Storage and the wire stay `footer_*` while the organiser-facing label
    is "Closing Section": a documented mapping, so "footer" never appears next to
    a page that also has a legal footer.

## 0.28.11

### Patch Changes

- Global invite typography options: heading size / weight / style + body
  weight / style, with italics.

  Five new **closed-enum** theme fields (migration `0048_invite_typography.sql`,
  nullable columns on `wedding_invite_customisations`): `headingSize`
  (`small | large`, a multiplier on each design pack's existing `clamp(...)`
  curves), `headingWeight` + `bodyWeight` (`light | regular | bold` →
  300/400/700 — the faces Cormorant Garamond and Lato actually ship, so no
  faux-bold), and `headingStyle` + `bodyStyle` (`normal | italic`). `null` ⇒ the
  pack's built-in look, so an un-configured invite renders pixel-identical.

  The vocabulary and value maps live in `@cire/theme` (`typography.ts` —
  `HEADING_SIZE_CHOICES` / `FONT_WEIGHT_CHOICES` / `FONT_STYLE_CHOICES` +
  `typographyVars`), the single copy the API's `Schema.Literal` enums, the guest
  root variables and the organiser preview all import. Only the KEY crosses the
  wire; each resolves to a fixed CSS value, so nothing new crosses the
  CSS-injection gate (an unknown key emits nothing and degrades to the default
  look).

  Guest render: `paletteRootVars` emits `--invite-heading-scale/-weight/-style`
  - `--invite-body-weight/-style`; the classic + gala packs' hero-title and
    section-heading elements consume the heading vars with their former literals
    as fallbacks, and `global.css`'s `body` rule applies the body pair by
    inheritance (headings pin their own weight/style, so an italic body never
    drags headings along). Font links now load the true 700s + italics for both
    faces.

  Organiser: five new selects in the Look fieldset (Default/…, `normal | italic`
  style selects), riding the existing single-save dirty check and total theme
  PUT; the section previews and the hero WYSIWYG title follow the same variables
  so a pick is visible before saving. Copy/typography saves never bump
  `images_updated_at` (guest image caches stay warm).

## 0.28.10

### Patch Changes

- Host-dashboard UI polish: de-duplicate the masthead, consolidate on "host"
  terminology, and move account actions under a profile menu.

  - The masthead stacked two near-identical lines ("Organiser Portal" over
    "Organiser Dashboard"); it now reads Cire (eyebrow) over "Host Dashboard",
    and the tab titles follow ("Host Dashboard — Cire", "Sign in — Host
    Dashboard — Cire").
  - User-facing copy says **host** instead of **organiser** everywhere: the RSVP
    provenance badge ("Host-entered" + its tooltip), the RSVP section intro, and
    the co-hosts panel's viewer description. API routes, component names, and
    code comments are unchanged.
  - The top-level "Security" tab is gone from the section nav — account-scoped
    actions (Security & passkeys, Sign out) now live under a new avatar
    `ProfileMenu` (Kobalte dropdown) that names the signed-in account. The
    `#/security` deep link still works, and the view gains an "All weddings"
    back affordance.

## 0.28.9

### Patch Changes

- Remove the preview tier and give the login page two doors.

  Identity moved to `musubi.social` on 2026-07-27, so the cireweddings.com origins
  can no longer run a passkey ceremony: sign-in is a top-level redirect to
  cire-api's OIDC start leg. `SignInPanel` therefore stops running the ceremony
  itself and offers two buttons — _Continue with musubi_ and _Create account with
  musubi_. Both leave for the same issuer and end in the same place, a signed-in
  organiser on the dashboard; the second only adds `prompt=create`, which asks the
  consent screen to open on its sign-up half. It earns a button of its own because
  someone here for the first time has no passkey to offer, and a screen demanding
  one is a dead end rather than an invitation. The panel still explains a bounced
  sign-in (`?auth_error=…`) and strips the marker. The 401 handler still sends
  people to `/login`.

  One thing does happen unbidden: behind the rendered page, both panels call
  `resumeSession` from `@shared/rp-auth`, which asks `GET /api/auth/session` and
  sends someone who still holds a cire session to the dashboard. Nobody should be
  asked to sign in twice. It runs after the panel renders, so the usual visitor —
  signed out — waits for nothing, and it only ever sees cire's own cookie: a
  session at the issuer cannot be probed from this origin, which is the same
  reason `prompt=none` stays off the start leg's allowlist.

  `GET /api/auth/oidc/start` gained an optional `prompt`, **allowlisted to
  `create`**. Every other value is dropped rather than rejected: the query string
  is attacker-reachable, and forwarding it blind would let anyone turn a sign-in
  link into `prompt=none` and ask for a grant with no screen at all.

  The preview tier goes with it. A preview host could neither run the ceremony nor
  replay a session cookie cross-site, and rebuilding it behind OIDC would need a
  second client, a second consent record, and a second redirect URI. Deleted:
  `[env.preview]` in `cire/api/wrangler.toml` (and the four `preview_bucket_name`
  fields, which had no remote bucket left to bind),
  `.github/workflows/deploy-cire-preview.yml`,
  `.github/workflows/deploy-landing-preview.yml` — which pushed a feature branch
  onto the production `cire-landing` project — and the `cire/db/seed/preview-seed`
  pair. The Cloudflare resources (two Pages projects, two Workers, one D1, two R2
  buckets) are deleted out of band.

  Six open security and compliance findings close with the tier; they are archived
  in the cire wiki's `security-fixes` changelog.

## 0.28.8

### Patch Changes

- Sign cire people in through the OSN OIDC redirect instead of a local passkey call.

  Identity moved to `musubi.social` on 2026-07-27, so a `cireweddings.com` origin
  can no longer run a passkey ceremony — the RP ID no longer matches. cire now
  redirects to the issuer and never touches WebAuthn itself.

  - `@cire/api`: new `/api/auth/oidc/*` — `start` builds the authorize URL with
    PKCE S256, `callback` exchanges the code server-side, and `session` / `signout`
    serve the cire session. The exchange mints an opaque 256-bit `cire_org_session`
    cookie (SHA-256 at rest in the new `organiser_sessions` table, `HttpOnly`,
    `SameSite=Lax`, 7 days), so the browser holds no OSN token. `osnAuth()` reads
    the cookie first and falls back to a bearer token for ARC and API callers. A
    token without `osn_profile_id` is refused (`token_invalid`) rather than falling
    back to the pairwise `sub`. All four of `OSN_ISSUER_URL`, `CIRE_API_ORIGIN`,
    `CIRE_OIDC_CLIENT_ID` and `CIRE_OIDC_CLIENT_SECRET` must be set, else the
    routes answer 503 `sign_in_unavailable` and the rest of cire works as normal.
  - `@cire/db`: migration `0047_organiser_sessions`.
  - `@cire/host`, `@cire/vendor`, `@cire/invites`: sign-in and sign-out go
    through `@shared/rp-auth`; the passkey forms and `@osn/client` calls are gone.
    Passkey and recovery-code management deep-links to `musubi.social/settings`.

## 0.28.7

### Patch Changes

- Add a recovery-codes section to Security → Devices, below the passkey list. Passkey-only step-up, matching the rest of the panel.

## 0.28.6

### Patch Changes

- Hero phone crop — per-device framing for the full-bleed hero backdrop.

  With the subjects framed to one side of the hero photo, the mobile auto-crop
  (centre `object-cover` on a tall viewport) cut them out entirely. The hero now
  carries two crop rectangles: the existing desktop crop governs the guest packs'
  `md:` breakpoint and up, and a new hero-only `hero_image_crop_mobile` column
  (migration `0046`, same JSON shape) governs narrower viewports — falling back
  to the desktop rectangle when unset, so every existing invite renders
  unchanged. The crop route gains an optional `screen: "desktop" | "mobile"`
  body field (`mobile` outside the hero slot is a 400); uploading or removing the
  hero image resets both rectangles. Both guest design packs render one focal
  cover layer per breakpoint, and the organiser's hero image field gains a
  "Phone crop" button opening the crop editor on a tall 9:16 default aspect,
  plus a phone-shaped WYSIWYG thumbnail.

## 0.28.5

### Patch Changes

- Gala invite design pack: editorial left-aligned hero, mobile-visible asymmetric story, bordered claim panel, 960px left-aligned events column; organiser selector gains thumbnails, live-preview links and keyboard navigation; `?design=` SSR preview override.

## 0.28.4

### Patch Changes

- Invite design selector: `design_id` on the customisation row, `PUT /invite/design` with catalog validation and a (dormant) `premium_templates` entitlement gate, a guest-site design registry with the existing layout as the `classic` pack, and an organiser Design section with lock badges.

## 0.28.3

### Patch Changes

- Name the five colour seeds in the invite builder — Ground, Card, Ink, Gilt and Bloom — instead of Page, Cards, Text, Accent and Highlight. Each keeps its one-line description of where the colour lands, so the builder now uses the same words as the theme package and the design notes.

## 0.28.2

### Patch Changes

- Rebuild the host dashboard's visual and interaction layer. Navigation now switches on container width rather than viewport width: a persistent module rail on wide panels, and on narrow ones a single trigger row that opens a Kobalte dialog sheet listing every module with its hint. That replaces the horizontally-scrolling tab strip on phones.

  Layout throughout the dashboard moves from media queries to container queries, so each panel responds to the space it actually has. Adds spacing, radius, duration, easing and focus-ring tokens to the theme, one card family across the overview, upright display headings, and a global focus-visible ring that respects `prefers-reduced-motion`. Information architecture, routes, hash scheme and copy are unchanged.

## 0.28.1

### Patch Changes

- Fixes and coverage from the pre-merge review gate.

  - **Fonts were silently dropped from the server-rendered palette** (S-L1). The
    raw-attribute filter in `styleAttr` rejected `"`, and every stack in
    `FONT_STACKS` contains a quoted family name — so a themed invite
    server-rendered its colours but not its typography and only picked the fonts
    up on hydration. The filter now rejects only what can open a second
    declaration.
  - **A cleared font left a stale value on the document root forever** (P-W2).
    `applyPaletteToRoot` only ever added properties; it now removes what the
    previous apply set and the new theme omits.
  - **Migration 0044 flattened section backgrounds it should have preserved.**
    The back-fill kept the story band's surface as a tone but not the events or
    welcome sections', so the one live customised invite would have had two
    sections visibly change. Each section's tone is now conditional on whether it
    actually painted a surface.
  - **The preview tier reported itself as `local`** (S-M2), skipping the
    fail-closed boot guard for a missing `CLAIM_RATE_LIMITER` binding on a
    publicly reachable Worker.
  - **Every theme-var style sink now filters** (S-L2), not just `AnimatedModal`.
  - **The builder derived its palette up to six times per pointer frame** (P-W1)
    during a colour drag; the derivations are memoised.

  New coverage for the gaps the test review found: the wire-shape lockstep the
  deleted mirror test used to provide (T-S1), the migration's conditional
  back-fills including multi-row and the intended data loss (T-S2/T-S10–12), the
  preview seed (T-M1), the picker's oklch conversion and fallback (T-U1), the
  third surface's contrast pairs (T-U4), the font-choice lockstep a comment
  already promised (T-S9), 400s for out-of-enum tones and presets (T-R1), and
  builder↔guest agreement on a preset-only scheme (T-S3).

## 0.28.0

### Minor Changes

- Replace the invite's eight per-section theme colours with a five-colour scheme.

  The builder used to ask an organiser for an accent and a surface for each of
  hero / story / welcome / events. That is eight independent colours to make hang
  together, and they still only reached five of the guest site's thirteen design
  tokens — the page background, borders, text, muted text and the hero gradient
  were locked, hero and story applied the raw `--invite-*` variables instead of
  the token bridge (so their `text-gold` / `border-border` utilities ignored the
  chosen accent), and the footer sat outside every themed wrapper.

  **Now:** the organiser names five colours by their role — `ground` (the page),
  `card` (raised paper), `ink` (everything written), `gilt` (the metal) and
  `bloom` (the festive counter-colour) — or picks one of five curated schemes.
  `derivePalette` in `@cire/theme` turns those seeds into the whole token set and
  the guest site applies it at the **document root**, so the scheme reaches every
  section, both modals, the footer and the hero gradient. Per-section colour
  pickers became a single per-section `tone` (`ground` | `card` | `raised`).

  - **Contrast is enforced, not advised.** Derived text and accent tokens are
    nudged until they clear WCAG (4.5:1 text, 3:1 UI/focus) against the surfaces
    they sit on; a well-chosen seed is returned untouched, and the builder reports
    what it had to move. The old advisory warned and shipped an unreadable invite
    anyway.
  - **One copy of the colour maths.** The organiser preview now imports the guest
    site's own derivation, so `invite-theme-preview.ts` and `lib/contrast.ts` are
    deleted along with the font-stack + default-token triplication they carried.
    The picker also reads `oklch()` now (via the shared parser), which is what
    every preset and derived token uses.
  - **Same security boundary.** Seeds pass the same `isSafeCssColor` allow-list on
    write and are re-validated before derivation on render; a rejected seed
    degrades to the default preset instead of breaking the page. Derived values
    are emitted as `oklch(...)`, so they clear the same gate. Tones and preset
    keys are closed enums.

  Migration `0044_invite_palette.sql` adds the seed / preset / tone columns,
  back-fills the hero accent and surface onto `gilt` and `card`, preserves the
  story band as `story_tone = 'card'`, and drops the eight old colour columns. A
  wedding that set a divergent story/details/welcome accent loses that
  divergence — the intended product change.

## 0.27.1

### Patch Changes

- Vendors S4 PR C — enquiry frontends. Couple side: an Enquiries sub-tab in the Vendors module (inbox + thread, quote card + one-click "Add to budget", non-E2E notice) plus "Enquire" entry points on directory-browse cards and CRM rows. Vendor portal: an account-level enquiry inbox (labelled by the enquiring wedding), thread with reply box, structured quote form, and the non-E2E notice. Backend: the enquiring wedding's name is now returned on the vendor enquiry list so the inbox can identify who is enquiring.

## 0.27.0

### Minor Changes

- Organiser-recorded RSVPs (phone/paper, Art. 9 consent-attested).

  An organiser (owner or editor co-host) can now record a guest's RSVP on their
  behalf — for replies phoned or posted in — via
  `PUT /api/organiser/weddings/:weddingId/guests/:guestId/rsvps/:eventId`
  (`weddingEditor()`-gated; viewers get 403 `read_only_role`). The write lands in
  the SAME `rsvps` table the guest invite writes to, upserting on the existing
  `(guest_id, event_id)` unique key, so last-writer-wins: an organiser reply
  visibly overwrites a prior guest answer and vice-versa.

  **DB (`@cire/db`)** — additive migration `0037_rsvp_consent_source.sql` adds
  `rsvps.consent_source` (`'guest' | 'organiser_attested'`, NOT NULL DEFAULT
  `'guest'`), back-filling every legacy row as `'guest'` (the guest form was the
  only writer before this endpoint). Pure `ADD COLUMN` — no table rebuild
  (`rsvps`' FKs are on `guest_id`/`event_id`, the new column touches no
  index/constraint). Mirrored across all three DDL surfaces (migration, `setup.ts`
  test DDL, Drizzle `schema.ts`); T-S1 lockstep green at 0037.

  **Writer-attribution design** — ONE column (`consent_source`) carries BOTH the
  writer attribution AND the Art. 9 consent basis. In this domain the writer and
  the consent-attester are always the same principal (a guest attests their own
  consent; an organiser attests the guest's consent on their behalf), so a
  separate `recorded_by` column would be 1:1 redundant with `consent_source`.

  **API (`@cire/api`)** — new `organiser-rsvp` route + service. The service
  re-validates, in wedding scope, that the guest belongs to a `kind='guest'`
  family under the wedding, the event belongs to the wedding, and the
  `(guest, event)` pair is a real invitation (`guest_events`), so a cross-tenant
  write is impossible and an organiser can't RSVP a guest to an event they aren't
  invited to (409). Dietary free-text keeps its Art. 9(2)(a) story: the same
  500-char cap + consent gate as the guest path — the organiser's attestation is
  the consent, the API 422s a non-empty dietary without it, and the same
  `dietary_consent_at`/`dietary_consent_version` record is stamped, alongside
  `consent_source='organiser_attested'`. The RSVP CSV report gained a "Recorded
  By" column and the in-dashboard RSVP view now carries `consentSource` per reply
  plus an `unresponded` list of invited-but-unreplied guests. The
  `cire.rsvp.upserted` metric gained a bounded `source` (`guest`/`organiser`)
  attribute.

  **Organiser portal (`@cire/host`)** — the RSVP view (`RsvpView`) lets an
  editor record/update a guest's RSVP per event: status + optional dietary gated
  by an explicit "I confirm the guest consented…" attestation checkbox (mirroring
  the guest consent UX). Organiser-entered replies are badged distinctly from
  guest-submitted ones; viewers stay read-only.

  Compliance: the DPIA, data-map, and retention pages were updated for the
  organiser-attested consent variant and the new `consent_source` field (no new
  subprocessor, no new personal-data class — a bounded consent/writer
  discriminator).

## 0.26.7

### Patch Changes

- Remove the separate event "location config" subsystem — the free-text event `address` is the sole location source.

  The stored coordinates + pricing region on `events` (`location_lat`, `location_lng`, `pricing_region`, added by migration 0030) were a redundant, separate config whose only consumers were unbuilt Phase 3 planning features (per-event vendor-radius search, per-region pricing estimates). Nothing guest-facing read them: the Google Maps embed is built from `address` alone (no lat/lng, no geocoding, no map API key). If Phase 3 ever needs coordinates it will geocode `address` on-demand then (YAGNI).

  Removed: the three columns (migration `0036_drop_event_location_config.sql`, a plain `ALTER TABLE … DROP COLUMN` — no index/FK/UNIQUE/CHECK on them), the `event-location` write route + service, the `settings/geocode` route + Google geocoder + the `GOOGLE_GEOCODING_API_KEY` binding, the `pricing-regions` derivation lib, the `EventLocationBody`/`GeocodeBody` schemas, the event-location + geocode metrics, and the organiser `EventLocationsPanel` (unmounted from the schedule tab).

  Payload change: the guest + organiser event payloads (the organiser events read, the events-store `EventRow`) no longer carry `locationLat` / `locationLng` / `pricingRegion`. The wedding `GET /settings` response drops `geocodingAvailable`.

## 0.26.6

### Patch Changes

- Cire editor E6: interactive events editor UI + change history (guest+event
  editor §8) — the FINAL slice, completing the E1–E6 editor chain.

  - **Schedule → Edit tab** (`components/EventsEditor.tsx`, an editor-gated
    `schedule/edit` sub in `ModuleShell`/`dashboard-route`): a re-orderable event
    list on top of the SHARED E5 **draft store** (`lib/guest-event-draft.ts`),
    which E5 built to carry events through untouched — E6 now mutates its `events`
    slice. Add/edit an event via a **drawer form** (name, start/end + timezone,
    address, dress-code description, palette editor reusing **`ColorPicker`**,
    Pinterest/Maps URLs; date via the themed **`DatePicker`** + a time + UTC-offset
    composer, `lib/event-datetime.ts`); **delete with an impact confirm** (RSVPs +
    uploaded image dropped — surfaced as a confirm plus the server's confirm-gated
    preview warnings); **re-order** with up/down controls that rewrite `sortOrder`.
    Existing events keep their `id` (rename ⇒ diff UPDATE, never remove+create);
    new events omit it (the reconcile mints one). Guests ride along unchanged.
  - **Save flow**: the same sticky unsaved-changes bar → Save posts the whole draft
    as **DesiredState JSON** to E4 `changes/preview` → the SHARED `ChangePreview`
    modal (reused, not forked) → `changes/apply` on confirm (409 surfaced as a
    re-preview prompt) → refetch + toast. Field-invalid drafts can't be submitted:
    `lib/guest-validation.ts` gains the **event field mirror** (required Event
    Name/Start/Timezone, ISO-8601-with-offset start/end, http(s)-only URLs, palette
    colours against the shared `@cire/theme` allow-list, length bounds, duplicate
    event-name rejection) — the server stays authoritative. End-before-Start is a
    non-blocking warning (sheet leniency), mirrored via a new `draftWarnings`.
  - **`ImportHistory` → `ChangeHistory`** (`components/ChangeHistory.tsx`): the
    history list is rebranded and now labels each entry by `kind` — "Spreadsheet
    import" / "In-app edit" — reads `changes/list`, and offers **Revert** only on
    applied entries that still have a usable before-image (`revertable`); an entry
    whose restore point aged out (E3 prune-beyond-10) shows a non-revertable note.
    Revert posts to `changes/revert`. `ImportPanel`'s explainer copy disambiguates
    the re-importable guest list from the (read-only) RSVP report.
  - Frontend-only: no api/db/schema change (the E4 `changes/*` pipeline is
    complete). Adds `@cire/theme` as an organiser dependency for the shared
    CSS-colour allow-list. Tests: event drawer editing, reorder, inline validation
    - warnings, the datetime composer round-trip, preview→modal→apply→toast + 409,
      delete-confirm, and ChangeHistory kind labels + revertable/aged-out revert
      (happy-dom).

## 0.26.5

### Patch Changes

- Cire editor E5: interactive guests editor UI (guest+event editor §8).

  - `@cire/host`: a new **Guests → Edit** tab — a household-grouped, inline-
    editable list on top of a shared **draft store** (`lib/guest-event-draft.ts`):
    loads current server state into an id-stable SolidJS store, tracks dirtiness
    against the loaded baseline, and gives in-session **undo + discard** for free
    (pure client state, no server round-trips while editing). Edit surfaces: add
    household, add/rename guest (**id-preserving** so a rename is an UPDATE, not
    remove+create — no code re-mint / RSVP drop), nickname, delete guest/household,
    and a per-guest × per-event **attendance checkbox matrix**. New rows carry no
    id (the reconcile mints one + auto-mints the household claim code, exactly like
    the import — households are always coded); existing rows keep theirs.
  - **Save flow**: a sticky unsaved-changes bar → Save posts the whole draft as
    **DesiredState JSON** to the merged E4 `changes/preview` (editor front door,
    `removeManual` implicit-true — the draft is the whole truth), a shared preview
    modal renders the diff + confirm-gated impact warnings, confirm hits
    `changes/apply` (409 surfaced as a re-preview prompt), then refetch + toast.
    Field-invalid drafts can't be submitted; validation errors render inline via a
    client mirror of the server's guest field rules (`lib/guest-validation.ts`,
    pointing at `cire/api/src/services/guest-event-validation.ts` as source of
    truth — the server stays authoritative). Events are carried through the draft
    UNCHANGED so a guests-only save preserves the schedule (id-matched ⇒ no-op).
  - **Shared component**: `ImportPanel`'s plan/warnings rendering is extracted into
    `components/ChangePreview.tsx` (`PlanCounts` + the confirm-gated preview block),
    so the spreadsheet import and the editor save-flow render the same preview.
  - `@cire/api`: additive, read-only — `getAllGuests` + `OrganiserGuestRow` now
    expose each guest's `nickname` (nullable) so the editor can display AND preserve
    it through a DesiredState round-trip (without it, an untouched nickname would be
    blanked on save). No schema/migration change; the `changes/*` pipeline is E4's.

## 0.26.4

### Patch Changes

- Revert "households ≠ claim codes" (#254) — every household carries a claim code
  again (product-owner decision, 2026-07-15). There is NO code-less household:
  `families.public_id` is required and globally unique again. This undoes PR 4's
  decoupling of a household's existence from its invite credential.

  - `@cire/db`: `families.public_id` restored to `text NOT NULL` + a full
    column-level `UNIQUE` (the partial `families_public_id_uniq` index 0032 added is
    dropped). 0032 (`0032_households_nullable_code.sql`) is KEPT in history — it
    already ran on the production D1 and is tracked in `d1_migrations`, so removing
    it would desync a fresh D1 from prod. Instead, forward-only reversing migration
    `0033_households_require_code.sql` rebuilds `families` via the same `__keep_*`
    snapshot/restore idiom: the whole cascade subtree (guests, sessions,
    guest_events, rsvps, guest_account_links) is snapshotted before the `DROP TABLE`
    (which fires `ON DELETE CASCADE` under D1's enforced FKs) and restored after,
    with every `families.id` copied VERBATIM so no child is orphaned. 0033 FAILS
    LOUD if any code-less household (`public_id IS NULL`) still exists — the NOT
    NULL rebuild rejects a NULL row rather than coercing a placeholder, so a human
    must mint that household a real code first. All three DDL surfaces mirrored back
    (schema.ts / migration / setup.ts); T-S1 lockstep green for the 0001…0033 chain.
  - `@cire/api`: deleted the code-less-household create (`POST …/households`) and
    "issue invite" (`POST …/families/:id/issue-invite`, `POST …/issue-invites`)
    routes + their `households`/`issue-invite` services and `household` schema, plus
    the `cire.household.created` / `cire.invite.issued` metrics. The deactivate
    service no longer special-cases code-less households (any guest family can be
    deactivated). Import STILL auto-mints a code per family (unchanged) and the
    guest claim path is unchanged.
  - `@cire/host`: the Guests table is back to grouping households by
    `publicId` with no "No code yet" row, per-row "Issue invite" button, or bulk
    "Issue N codes" action; `OrganiserGuestRow.publicId` + the guests-store type are
    non-nullable again.

  A human must confirm ZERO production `families` rows have a NULL `public_id`
  before this merges (0033 will abort loudly on such a row).

## 0.26.3

### Patch Changes

- Two organiser-portal UI-polish tweaks from the product-owner IA review.

  - **Overview countdown de-dupe** — the wedding-date countdown printed the day
    count twice (a big number and, redundantly, a "N days to go" line). It now
    shows the count once: the big number with "days to go" / "days ago" as its
    label beneath it. The "No date yet" empty-state, singular/plural handling, and
    the "Today!" / "Tomorrow!" / past-date edge cases are preserved.
  - **Themed calendar date picker in Settings** — the wedding date is now edited
    with a custom `DatePicker` (a month-grid calendar built on the existing
    Kobalte `Popover` primitive — Kobalte 0.13 ships no DatePicker, so this adds
    **no new dependency**) styled to the portal's gold/bordered aesthetic instead
    of a plain native date input. It keeps the `YYYY-MM-DD | null` contract the
    settings API already uses (no payload change), is keyboard-navigable with grid
    ARIA roles and focus management, and renders read-only for co-hosts.

## 0.26.2

### Patch Changes

- Cire platform Phase 0 PR 4: households ≠ claim codes. A household (a `families`
  row) can now exist with NO claim code — a manually-created guest-list record that
  holds guests and can be edited, but has no claimable invite until an organiser
  "issues" one. This decouples a household's existence from its invite credential.

  - `@cire/db`: `families.public_id` made NULLABLE, and the column-level UNIQUE
    swapped for a PARTIAL unique index `families_public_id_uniq … WHERE public_id
    IS NOT NULL` (codes stay globally unique; many code-less households coexist
    because NULL is exempt). SQLite can't ALTER a column that way, so forward-only
    migration `0032_households_nullable_code.sql` does a full `families` REBUILD via
    the `__keep_*` snapshot/restore idiom: the whole cascade subtree (guests,
    sessions, guest_events, rsvps, guest_account_links) is snapshotted before the
    `DROP TABLE` (which fires `ON DELETE CASCADE` under D1's enforced FKs) and
    restored after, with every `families.id` copied VERBATIM so no child is
    orphaned. All three DDL surfaces mirrored (schema.ts / migration / setup.ts).
  - `@cire/api`: `POST /api/organiser/weddings/:weddingId/households` creates a
    code-less household (`weddingEditor()` — a code-less household is guest-list
    data, a module write). `POST …/families/:familyId/issue-invite` (single) and
    `POST …/issue-invites` (bulk, one atomic batch) mint a `SURNAME-WORD-HASH` code
    onto code-less households — `weddingOwner()`-gated (code management), reusing
    the existing `generateFamilyCode`. Import KEEPS auto-minting a code per family
    (unchanged). Deactivation stays invite-only: the deactivate service now also
    refuses code-less households (nothing to cut off). The guest claim path
    naturally excludes NULLs, so a code-less household is never claimable until an
    invite is issued.
  - `@cire/host`: the Guests table groups households by id (not code, so NULL
    codes don't collapse), shows "No code yet" for a code-less household plus a
    per-row "Issue invite" (owner) and a bulk "Issue N codes" header action.

## 0.26.1

### Patch Changes

- Portal IA shell (platform Phase 0, PR 3): replace the flat dashboard tab bar
  with a module sidebar + a new Overview home.

  - **Module shell**: a left `ModuleSidebar` rail (Overview / Schedule / Guests /
    Invite / Settings) plus per-module sub-tabs (Guests: Households/RSVPs; Invite:
    Design/Codes; Settings: Profile/Co-hosts). Keyboard-accessible, `aria-current`
    on the active module, collapses to a horizontal strip on mobile. Existing
    surfaces (import, invite builder, guest table, RSVP view, settings, hosts,
    event locations) rehomed into modules with no loss of behaviour.
  - **Routing**: hash scheme is now `#/w/:weddingId/:module/:sub`, parsed +
    serialised with back/forward + deep-link support and a sensible default
    module. Pre-IA `#/weddings/:id/:tab` bookmarks are aliased forward for one
    release (they migrate to the canonical `#/w/…` on first navigation).
  - **Overview home**: live countdown to the wedding date, RSVP totals rolled up
    across events, household/event counts, and honest "coming soon" snapshot cards
    for the Phase-1 Checklist + Budget modules (no fabricated data). Getting-started
    becomes the Overview empty-state for a brand-new wedding.
  - **P-I3 fetch-lift**: a new weddingId-keyed guests cache (sibling of the events
    cache) dedupes the guest-list fetch across module switches, and the guest table
    reads its event-name map from the shared events cache instead of a second
    `/events` fetch.
  - Roles respected throughout: viewers are read-only (import, invite design, and
    event-location write surfaces hidden) and the owner-only invite/codes sub is
    not reachable via a stale deep link.

## 0.26.0

### Minor Changes

- Co-host roles for cire weddings (platform Phase 0 PR 2): a co-host seat is now
  an `editor` (full module writes — a partner or hired planner) or a `viewer`
  (read-only), enforced by a new `weddingEditor()` authz gate that sits between
  `weddingMember()` and `weddingOwner()`.

  - `@cire/db`: `wedding_hosts.role` enum widened to `editor`/`viewer` (the
    legacy `host` value stays in the type only because the column's DDL DEFAULT
    can't change without a rebuild). Data-only D1 migration
    `0031_wedding_host_roles.sql` rewrites every existing `'host'` row to
    `'editor'`; readers normalise any stray `'host'` to `editor`.
  - `@cire/api`: new `weddingEditor()` middleware (viewers get 403
    `read_only_role`, a distinct error string). Routes re-gated to the roles
    matrix (platform-plan §3.5): spreadsheet import, invite-builder writes
    (text/theme/images/crops), and event-location + geocode move to the editor
    gate; family `deactivate`/`reactivate` move up to owner-only (claim codes
    are the guest credential); `preview-code` moves down to `weddingMember()` so
    every co-host — including viewers — can preview the invite (previously
    owner-only, a gap since the Preview button renders for all members).
    `POST /hosts` accepts `role` (default `editor`, so older portal builds keep
    working); new owner-gated `PUT /hosts/:osnProfileId/role` flips a seat
    between editor and viewer (404 `host_not_found` for non-seats, incl. the
    owner) with a new `cire.host.role_changed` counter. `GET /api/organiser/weddings`
    tags each row `role: owner | editor | viewer`.
  - `@cire/host`: the wedding header badge shows Owner/Editor/Viewer;
    viewers get a read-only dashboard (import panel hidden, invite tab shows a
    view-only notice pointing at Preview invite, event-location editor hidden,
    household deactivate/reactivate now owner-only in the guest table). The
    Hosts tab gains an Editor/Viewer access picker on add, a role badge per
    host, and an owner-only "Make editor"/"Make viewer" control.

## 0.25.2

### Patch Changes

- Round-trip CSV export (guest-event-editor E1): `GET
  /api/organiser/weddings/:weddingId/export/{events,guests}.csv` serialise the
  wedding's current events + guests in the import template schema, so a
  download can be edited in any spreadsheet tool and re-uploaded through the
  import (export → import is a tested fixpoint). Canonical header labels move
  to `cire/api/src/lib/sheet-headers.ts`, shared by the parser and the new
  `services/state-export.ts` serialiser. `?fidelity=full` appends the snapshot
  ID/code columns the upcoming checkpoint writer needs; the parser now
  accepts-and-ignores those columns. ImportPanel gains "Download current
  events/guests" buttons.

## 0.25.1

### Patch Changes

- Docs-only: add the guest + event editor build plan
  (`cire/wiki/architecture/guest-event-editor.md`) — interactive events/guests
  editing alongside the CSV schema via a shared desired-state reconcile
  pipeline, ID-aware diffing, round-trip CSV export, before-image
  checkpoints/revert, shared pre-save validation, and E1–E6 PR slicing. Links
  it from the wiki index and the platform/spreadsheet-import TODO shards. No
  code change.

## 0.25.0

### Minor Changes

- Wedding profile + per-event locations (platform Phase 0, PR 1): organisers
  record the planning facts — date, expected guests, main currency, total
  budget, and where each event happens — that the upcoming planning modules
  (checklist lead times, pricing estimates, vendor radius search) build on.
  Nothing here is guest-facing.

  **Money is wedding-scoped, location is event-scoped**: a wedding can span
  countries (a Sydney reception + Jaipur ceremonies is one wedding in two
  places), so each event carries its own geocoded point + pricing region while
  the wedding keeps one MAIN currency the couple thinks in.

  - `@cire/db`: migration `0030_wedding_profile.sql` adds `wedding_date`,
    `guest_count_estimate`, `currency` (`NOT NULL DEFAULT 'AUD'`), and
    `budget_total_minor` (integer minor units) to `weddings`, plus
    `location_lat`/`location_lng` and `pricing_region` to `events` (the venue
    free-text stays in the existing `events.address`). All nullable /
    defaulted — additive + self-backfilling, mirrored across the three DDL
    surfaces under the T-S1 lockstep test.
  - `@cire/api`: `GET /api/organiser/weddings/:weddingId/settings` (owner or
    co-host) + `PUT …/settings` (owner-only; PATCH semantics — omitted fields
    keep their value, explicit `null` clears; the slug is deliberately
    read-only — renaming would free the old slug for takeover while printed
    invite links still point at it). `PUT …/events/:eventId/location`
    (member-level, like the import
    that writes the schedule; lat/lng both-or-neither enforced at the schema
    boundary, tenant-scoped 404 for another wedding's event). `POST
    …/settings/geocode` (member-level, per-IP rate-limited): **key-optional +
    fail-soft** — with no `GOOGLE_GEOCODING_API_KEY` secret (or on any upstream
    failure) it answers `unavailable`, the editor degrades to manual lat/lng
    entry, and nothing is sent to Google. `pricing_region` is a closed,
    state-granular enum in `lib/pricing-regions.ts` (single source of truth for
    the Phase 3 pricing dataset), derived server-side from the geocoded
    state/country. New metrics `cire.wedding.settings.saved`,
    `cire.event.location.saved`, `cire.geocode.requests`.
  - `@cire/host`: a "Settings" tab on each wedding's dashboard — name,
    invite link (shown read-only), date, guest count, main currency, and
    budget; co-hosts see it read-only, and a saved rename updates the header +
    wedding list without a refetch. A per-event location
    editor on the Events tab (`EventLocationsPanel`) — server-side "Look up"
    from each event's sheet address (or manual coordinates when geocoding is
    off) + a region select, member-editable, writing through the shared events
    cache. The events cache gains `ensureEventsLoaded` so the two Events-tab
    panels share one fetch.

## 0.24.0

### Minor Changes

- Three follow-ups to the invite-customisation work:

  - **Neutral built-in defaults** — the guest invite's fallback copy no longer
    belongs to one couple: the hero's "V & R" monogram fallback is now a neutral
    "You're Invited" title, and the bespoke story text is a neutral greeting.
    The builder placeholders mirror the new defaults. (A deployed wedding that
    relied on the old defaults must save its own copy via the builder.)
  - **Image cache version decoupled from copy/theme saves (WT-P-I1)** —
    migration `0029` adds `wedding_invite_customisations.images_updated_at`
    (backfilled from `updated_at`), bumped only by image upload/remove/crop and
    a hero-blur change. The guest image URLs' `?v=` and the server-side
    transform cache key now derive from it, so copy/colour saves leave the
    per-call-billed Cloudflare Images transform cache warm.
  - **Live WCAG contrast advisory (WT-C-L1)** — the builder warns (never
    blocks) when a section's accent-on-background pair drops below the 4.5:1 AA
    text minimum, computed live from the pickers via a new
    hex/rgb/hsl/oklch-aware `lib/contrast.ts`; the built-in defaults sit at
    7.5:1 so an un-themed invite never warns.

## 0.23.0

### Minor Changes

- Close the invite-customisation gaps organisers reported: every guest-facing
  part of the invite now follows the saved theme, and the remaining hardcoded
  copy is editable.

  - `@cire/invites`: new `sectionTokenBridge` (invite-theme.ts) re-points the global
    design tokens (`--color-gold`, `--color-gold-dim`, `--color-surface`,
    `--font-display`, `--font-body`) at the validated `--invite-*` variables on a
    section wrapper. Fixes the bug where the "Event Details" accent/surface/font
    theme only changed the section header while the event cards, their
    Respond/View buttons, hover states and date lines stayed on the built-in
    gold. The RSVP and event-details modals (which render outside the themed
    section) now receive the same bridge via a new `AnimatedModal.themeVars`
    prop, so they follow the details theme too. The guest page `<title>` follows
    the couple's hero title when set.
  - `@cire/db`: migration `0028` adds `details_eyebrow`, `details_heading` and
    `welcome_message` to `wedding_invite_customisations` (all nullable — NULL ⇒
    built-in copy, existing invites render unchanged).
  - `@cire/api`: `InviteTextBody` accepts the three new fields (caps 80/160/300,
    trimmed, whitespace ⇒ null) and the invite payload carries
    `details: {eyebrow, heading}` + `welcome: {message}`.
  - `@cire/host`: the invite builder gains "Code Entry & Welcome" (welcome
    greeting) and "Events Section" (eyebrow + heading) fields, saved with the
    existing Save copy action.

## 0.22.0

### Minor Changes

- Restructure the invite builder so the customisation options map onto the guest
  invite instead of onto the API:

  - One card per guest-page section, in the order guests scroll them (Typography
    → Hero → Our Story → Code Entry & Welcome → Events Section → the copyable
    invite message, flagged as not part of the guest page). Each card owns
    everything about its section — image, copy, accent/background colours, and a
    live preview — so a section's colours no longer live in a separate "Theme"
    block five fieldsets away.
  - Section previews are driven by the live copy buffers as well as the pickers,
    so typing a new heading updates the preview instantly; the hero's WYSIWYG
    preview now also reflects the picked accent colour, heading font, and
    Background-tinted title panel alongside the image + sliders.
  - One "Save invite" action in a sticky bottom bar replaces the separate "Save
    copy" / "Save theme" buttons (whose split left the hero sliders saving from a
    button five fieldsets below them). It PUTs the text body then the theme body;
    errors surface next to the button, and a text-half failure stops before the
    theme PUT.

## 0.21.1

### Patch Changes

- Docs only: phased build plan for growing the cire organiser portal into a full
  wedding **management platform**. New `cire/wiki/architecture/platform-plan.md`
  (current-state analysis of the invite-first domain, target module map, schema
  sketches, and phasing: Phase 0 invite decoupling — households ≠ claim codes,
  wedding planning profile, direct guest/event CRUD, module routers + portal
  sidebar IA, editor/viewer roles; Phase 1 checklist + budget; Phase 2 vendor
  CRM → shared directory with availability + D1 location search; Phase 3
  context-aware pricing estimates; Phase 4 seating, guest comms, registry) plus a
  new `cire/wiki/todo/platform.md` checklist shard. Deferred-decision rows added
  (vendor identity, geocoding, external discovery, pricing data, guest emails);
  "Platformise Cire" resolved. Root wiki (`wiki/apps/cire.md`, `wiki/TODO.md`)
  cross-links updated. No code changes.

## 0.21.0

### Minor Changes

- Make **End** and **Location** optional in the events CSV spec
  (`REQUIRED_EVENT_COLUMNS` is now Event Name / Start / Timezone), and stop
  silently discarding the Location value.

  **End**: a blank or absent End cell stores the `""` no-stated-end sentinel in
  `events.end_at` (column stays NOT NULL — no rebuild). Consumers all handle it:
  the guest invite's time range already degraded to start-only; the organiser
  `EventTable` now drops the dangling "– end" instead of falling into the
  Invalid-Date path; Google/ICS calendar links fall back to a zero-duration entry
  (`effectiveEnd`) instead of emitting `NaN` timestamps; and the retention sweep
  now selects on `max(max(end_at, start_at))` — without that, a wedding whose
  events were all open-ended would aggregate to `max("") < cutoff` and have its
  guest data swept immediately.

  **Location**: the parser required it per-row, then `applyImport` threw it away —
  there is no `events.location` column (dropped in migration 0025) and the
  invite's "Where" + Open-in-Maps derive from Address, so it was never displayed.
  It's now optional (`ParsedEvent.location: string | null`) and, when provided
  with a blank Address, is written into `events.address` at import-apply time so
  the venue name actually reaches the invite.

  **Timestamp validation (S-M1)**: Start (always) and End (when non-blank) must
  now be ISO-8601 (`isIsoTimestamp`: zero-padded `YYYY-MM-DDTHH:MM` prefix +
  parseable `Date`). The retention sweep compares these strings lexically against
  a `YYYY-MM-DD` cutoff, and nothing upstream enforced the shape — a free-text
  `Start` like "1st Nov 2026" would have made an upcoming wedding aggregate as
  expired and had its guest PII swept, while "TBD" would never expire. The import
  explainer's documented example (`…T15:00:+11:00`) was itself an Invalid-Date
  shape and is corrected to `…T15:00+11:00`.

  `"End is required"` / `"Location is required"` are removed from the closed
  `MalformedSpreadsheetReason` union; `"Start must be an ISO-8601 timestamp"` /
  `"End must be an ISO-8601 timestamp"` are added (static literals). The organiser template
  (`EVENT_REQUIRED_HEADERS`/`EVENT_OPTIONAL_HEADERS`), starter CSV (second row
  shows a blank End), and the import explainer's Timestamps/Venue tips are kept
  in lockstep; new tests cover the parser optionality, the address fallback
  (create + update paths), the retention open-ended cases, the EventTable
  rendering, and the calendar zero-duration fallback.

## 0.20.0

### Minor Changes

- The guest site's invite-code entry form and post-claim welcome banner join the
  invite theme as a fourth named section, `welcome` — they were previously pinned
  to the built-in green/gold tokens with no organiser control.

  - `@cire/db`: nullable `welcome_accent_color` + `welcome_surface_color` columns
    on `wedding_invite_customisations` (forward-only D1 migration
    `0027_welcome_theme.sql`; NULL ⇒ built-in token, so existing weddings render
    unchanged).
  - `@cire/api`: `welcomeAccentColor` / `welcomeSurfaceColor` in the total
    `PUT /invite/theme` body (same strict colour allow-list) and a
    `theme.welcome` section on the invite reads.
  - `@cire/host`: a "Code Entry & Welcome" accent/background picker row in
    the Invite Builder's Theme fieldset, plus a matching live-preview card.
  - `@cire/invites`: `LoginSection` applies the validated `--invite-*` variables for
    the `welcome` section. Its hover/focus states live in Tailwind pseudo-class
    utilities, so the section wrapper re-points the scoped `--color-gold` /
    `--font-*` tokens at those variables (with the built-in literals as
    fallbacks) — accent, background, and fonts follow the organiser's picks in
    every state, and a payload without `welcome` (pre-migration API) renders
    exactly as before.

## 0.19.1

### Patch Changes

- Fix the crop editor opening dead in production: drop `crossOrigin="anonymous"`
  from the `ImageCropModal` image.

  The dashboard thumbnail loads the same cache-busted invite-image URL as a plain
  no-cors `<img>` first, and the API serves it with `Cache-Control: immutable`
  and no `Vary: Origin` — so the browser HTTP-caches the response **without**
  CORS headers. The modal's crossorigin load of the identical URL was then
  answered from that cache entry and hard-failed the CORS check without ever
  reaching the network; cropperjs's `$ready` rejected, the selection never
  seeded, and the editor appeared broken regardless of the earlier geometry
  fixes (verified in headless Chromium against cropperjs 2.1.1, including the
  fixed flow end-to-end). The editor only reads element geometry and
  `naturalWidth`/`naturalHeight` — never canvas pixels — so it needs no
  CORS-mode image at all.

## 0.19.0

### Minor Changes

- Guest-roster and event-list CSV exports for the cire organiser dashboard —
  companions to the existing RSVP export, so an organiser (or co-host) can
  download each dashboard table.

  - `@cire/api`: new `GET /api/organiser/weddings/:weddingId/guests.csv` and
    `…/events.csv` routes, gated by `weddingMember()` (owner OR co-host) with the
    same download contract as `rsvps.csv` (`Content-Disposition: attachment`,
    `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`). New
    `tableExportService` builds the CSVs: guests.csv is one row per guest (family
    code/name, guest name, invited event names in chronological order, invite
    Sent/Opened timestamps, Active/Deactivated code status; host families
    excluded, sorted by family code); events.csv is one row per event
    (chronological) with the dashboard's details, the dress-code palette as
    `Name (color)` pairs, http(s)-guarded URLs, and an invited-guest count. The
    CSV serialiser + formula-injection guard moved from `rsvp-export.ts` into a
    shared `lib/csv.ts`, and the event start-time comparator into
    `lib/event-order.ts` (both reused by the RSVP export).
  - `@cire/host`: a "Download guests (CSV)" button beside the existing RSVPs
    export on the Guests tab, and a "Download events (CSV)" button on the Events
    tab (EventTable now receives the wedding slug for the filename). Both stream
    the server-built CSV through the shared blob-download helper with the usual
    auth-expiry redirect + success/error toasts.

## 0.18.8

### Patch Changes

- Fix two invite-builder bugs: the eager hex colour commit and the broken crop
  editor.

  **ColorPicker** committed 3/4-digit shorthand hex on every keystroke —
  `parseColor` accepts `#d4a` as valid shorthand, so an organiser typing
  "#d4af37" saw the swatch, trigger and live preview yank to `#DD44AA` after the
  third digit. The hex field now only commits a complete 6-digit value while
  typing; shorthand still works on blur, where Kobalte's ColorField normalises it
  to the full hex before it re-enters the commit path.

  **ImageCropModal** regressed in the cropperjs v1→v2 migration: v2's
  `initial-coverage` covers the whole canvas (not the displayed image, unlike
  v1's `autoCropArea: 1`), and v2 dropped v1's built-in containment of the crop
  box within the image. On any letterboxed photo the box opened overflowing onto
  the background and could be dragged there freely; saving clamped the
  out-of-image area away — an untouched box degenerated to the full-frame rect,
  which renders as "no crop", so saves appeared to do nothing. The modal now fits
  the opening selection to the displayed image (honouring the active aspect
  preset), vetoes out-of-image drags/resizes via the selection's cancellable
  `change` event, refits within the image on preset switches, and restores saved
  crops to their exact stored rectangle. Geometry helper (`fitAspectBox`) is unit
  tested; the interactive behaviour was verified against real cropperjs v2 in
  headless Chromium.

## 0.18.7

### Patch Changes

- Code-quality sweep (cire side).

  - IB-S-L1 (#152): the CSS-colour allow-list (CSS-injection gate) now has a
    single source of truth in the new zero-dependency `@cire/theme` package;
    `@cire/api` (write-time validation) and `@cire/invites` (render-time check)
    both import it, so the two sides can no longer drift.
  - Organiser a11y: import-summary table gains an accessible header for the
    row-label column; sheet-picker tablist made programmatically focusable.
  - Dead exports removed: `VARIANT_NAMES`, `isFontChoice` (@cire/api).
  - `TurnstileWidget` script-load flow restructured to async/await (guest web).
  - Retention sweep: documented-deliberate sequential fallback annotated for
    the linter instead of tripping `no-await-in-loop`.

## 0.18.6

### Patch Changes

- Two organiser-admin features for cire weddings: deactivate / reactivate a family
  (cut off a withdrawn invite without losing data), and a read-only in-dashboard
  RSVP view.

  - `@cire/db`: new nullable `families.deactivated_at` (timestamp) + forward-only
    D1 migration `0024_family_deactivated.sql`. NULL = active (self-backfilling),
    so every existing family stays active until an organiser deactivates one.
  - `@cire/api`: deactivating a family now rejects its claim code on the guest path
    (`claimService.lookup`) with the SAME generic invalid-credentials failure an
    unknown code returns, so a withdrawn code stops working without revealing it
    ever existed. New owner-OR-co-host (`weddingMember`) routes
    `POST /api/organiser/weddings/:weddingId/families/:familyId/{deactivate,reactivate}`
    → `familyDeactivateService` (scope-checks family ∈ wedding AND `kind='guest'` —
    a host-preview family can't be deactivated; on deactivate it atomically revokes
    the family's live sessions). The family/guests/RSVPs are never deleted, so
    reactivating restores the code with all its data. New owner-OR-co-host
    `GET /api/organiser/weddings/:weddingId/rsvps` (JSON, no-store) → a read-only
    RSVP view grouped by event (each event with its responded guests + a status
    tally), reusing the CSV export's wedding-scoped, host-excluded reads. The
    existing `rsvps.csv` export is unchanged.
  - `@cire/host`: the Guests table mutes a deactivated household + labels it
    "Deactivated — code disabled" with a confirm-gated Deactivate / direct
    Reactivate toggle. A new read-only "RSVPs" dashboard tab shows, per event, the
    guests and their status (attending / declined / maybe) with counts + dietary
    notes. The CSV export stays on the Guests tab.

## 0.18.5

### Patch Changes

- Add an import history + one-click revert UI to the organiser portal. `ImportPanel` now renders an `ImportHistory` disclosure that lazy-loads past CSV imports (date, a human diff summary, and status), with a confirm-gated Revert on applied entries that calls the existing `import/revert` endpoint and refreshes events + guests. Co-host accessible, matching the `weddingMember()`-gated backend routes.

## 0.18.4

### Patch Changes

- Host-customisable invite copy message (per wedding): a host can OPTIONALLY
  override the first line of the message an organiser copies from the Guests tab to
  send a household. The copied message now uses a consistent THREE-LINE shape
  (cleaner pasted into WhatsApp/SMS) for both the default and the override:

  ```
  {message}
  {guestSiteUrl}
  {familyCode}
  ```

  Line 1 is the host's custom message if set, else the built-in default prose; line
  2 is the path-routed guest-site URL (always carrying the wedding slug); line 3 is
  the family's claim code.

  - `@cire/db`: new nullable `wedding_invite_customisations.invite_message` text
    column + forward-only D1 migration `0023_invite_message.sql`
    (`ALTER TABLE … ADD invite_message text`). NULL ⇒ the default message;
    additive + self-backfilling. LOCKSTEP mirror updated in
    `cire/api/src/db/setup.ts` (the `db/schema.test.ts` mini-mirror doesn't include
    this table, so it's unchanged).
  - `@cire/api`: `inviteMessage` threaded through the invite-customisation GET
    (organiser read only — never exposed on the guest public read) and the
    `PUT …/invite/text` save. Validated in `schemas/invite.ts` as an optional,
    nullable free-text string capped at 600 chars; trimmed and empty/whitespace
    collapsed to NULL by the service. Copied as plain text, never rendered as HTML.
  - `@cire/host`: an optional multi-line "Invite message" field in the Invite
    builder (saved via the existing text PUT), and `buildInviteMessage` now emits
    the 3-line shape, with `GuestTable` reading the wedding's override to seed
    line 1.

## 0.18.3

### Patch Changes

- Personalise the invite greeting by claim-code size. A code covering exactly one
  guest is now greeted as an individual ("Dear {name}") instead of "The
  {familyName} Family"; multi-guest codes keep the family greeting + member list.
  Adds an optional "Guest Nickname" column to the organiser Guests CSV → a nullable
  `guests.nickname` column (migration `0022_guest_nickname.sql`); the individual
  greeting uses the nickname when set, else the first name (blank/whitespace ⇒
  first name). Threaded CSV parse → import diff/apply → `/api/claim` members →
  `FamilyMember.nickname` → `LoginSection` greeting. Organiser template + CSV
  explainer surface the optional column. Additive and self-backfilling — existing
  guests greet exactly as before until a nickname is set.

## 0.18.2

### Patch Changes

- Migrate the image crop editor from **Cropper.js v1 → v2**.

  Cropper.js v2 is a ground-up rewrite. v1 was a single imperative class
  (`new Cropper(img, options)` exposing `getData` / `setData` /
  `getImageData` / `setAspectRatio` / `getCroppedCanvas` / a `ready` event /
  `destroy`); v2 ships a set of native **Web Components**
  (`<cropper-canvas>`, `<cropper-image>`, `<cropper-selection>`,
  `<cropper-handle>`, `<cropper-shade>`, `<cropper-grid>`,
  `<cropper-crosshair>`) driven by a thin `Cropper` wrapper that hides the
  source `<img>` and injects a `<cropper-canvas>` template beside it.

  What changed in `ImageCropModal.tsx`:

  - **No more `cropper.css`.** v2 styles each component inside its own Shadow
    DOM, so the `import "cropperjs/dist/cropper.css"` line is removed (the file
    no longer exists in the package — it was a hard build/import failure).
  - **Construction.** Still `new Cropper(imgEl, { template })`, but with an
    explicit template wiring the canvas, image, shade, selection and resize
    handles (mirroring v1's `viewMode`/`autoCropArea: 1`/`dragMode: "move"`
    feel). The live elements are read back via `getCropperImage()` /
    `getCropperSelection()` / `getCropperCanvas()`.
  - **`ready` event → `cropperImage.$ready(cb)`** — the promise/callback that
    fires once the image has loaded; used to seed the saved box.
  - **`setData` (seed saved crop) → `selection.$change(x, y, w, h)`** in
    canvas-pixel coordinates, projected from the stored 0..1 source fractions
    through the displayed `<cropper-image>` bounding box.
  - **`setAspectRatio(r)` → `selection.aspectRatio = r`** (`NaN` = free /
    unlocked) plus a `$change` + `$render` to re-snap the box.
  - **`getData(true)` + `getImageData()` (extract crop) → live geometry.** The
    final crop is derived from the `<cropper-selection>` bounding box over the
    `<cropper-image>` bounding box — those ratios are resolution-independent and
    equal the same 0..1 source fractions v1 reported — and
    `cropperImage.$image.naturalWidth/Height` supply `natW`/`natH`.
  - **`destroy()`** is unchanged in spirit (removes the canvas, restores the
    `<img>`); still called from `onCleanup`.

  **Preserved, unchanged:** the component's external props/contract; the aspect
  presets (Original / 16:9 / 3:2 / 4:3 / 1:1 / 4:5 / Free); the no-stretch
  uniform-scaling render (the crop JSON still carries `natW`/`natH` so
  `image-crop.ts` renders the true pixel aspect); the crop JSON output shape; and
  legacy `{x,y,w,h}` (dims-absent) crop tolerance on re-open.

  The actual crop interaction cannot be exercised headlessly (the web components
  need a real browser layout engine), so the drag/zoom/aspect UX wants a human
  eyeball before relying on it in production.

## 0.18.1

### Patch Changes

- Stop the organiser dashboard re-fetching events on every tab switch.

  The dashboard tabs render each panel behind a `<Show>`, so flipping Guests ↔
  Events unmounted and remounted `EventTable` — and its `onMount` fetch re-fired
  `GET /api/organiser/weddings/:weddingId/events` on every flip back to Events.

  - New `cire/host/src/lib/events-store.ts` — a small module-scoped,
    `weddingId`-keyed cache (plain Solid signals, no Effect, no state library).
    Each wedding's events are fetched at most once and reused across `EventTable`
    remounts; reads are reactive so an in-place image/crop patch updates every live
    mount and survives a tab switch without a refetch.
  - `EventTable.tsx` now reads/writes through the cache: a cache hit on mount skips
    the network round-trip entirely (and paints rows immediately, no skeleton);
    image upload/remove/crop patches go through `patchCachedEvent`. Loading/error
    UI and the 401 / auth-expiry redirect behaviour are unchanged.
  - **Invalidation rules:** a different `weddingId` is a different cache key, so
    switching weddings refetches; an import apply calls `invalidateEvents(weddingId)`
    (in `ImportPanel`) so newly imported events show on the Events tab's next mount.

  Tests: new EventTable coverage proving the events fetch is NOT re-issued on a tab
  switch back (single queued response, `authFetch` call count stays at 1), and that
  it DOES refetch on a wedding change and after an import-apply invalidation. 147
  organiser tests green.

## 0.18.0

### Minor Changes

- Fix the cropped-invite-image **distortion** bug and add **aspect-ratio presets**
  to the crop editor.

  **The distortion bug.** The guest-side CSS render scaled the cropped region with
  a TWO-value `background-size` (`Wx% Wy%`), which scales width and height
  INDEPENDENTLY — so whenever the crop rectangle's aspect ratio differed from the
  display box's, the image came out stretched/squashed. The render now uses a
  SINGLE-value `background-size` (`W%`, height auto), which scales the image
  UNIFORMLY (one factor on both axes, preserving its proportions), and the display
  box adopts the crop's **true pixel aspect** so the uniformly-scaled region fills
  it exactly — no stretch, no letterbox. The hero stays a full-bleed `cover` focal
  point (uniform scale centred on the crop region), so it too never distorts.

  **Dimension capture — no DB migration.** Computing the crop's true pixel aspect
  needs the source image's natural dimensions, captured in the browser at crop time
  and stored in the crop JSON as `natW`/`natH`. These are **optional** and the crop
  columns are plain JSON `TEXT`, so the JSON shape was simply widened — **no schema
  migration**. A legacy `{x,y,w,h}` crop (saved before this field existed) still
  decodes and renders; it falls back to the slot's default display aspect (its
  prior fixed shape), now minus the stretch.

  **Aspect-ratio presets.** The crop editor exposes a small segmented control —
  Original / 16:9 / 3:2 / 4:3 / 1:1 / 4:5 / Free — wired to Cropper.js `aspectRatio`.
  `Original` resolves to the slot's sensible default (hero 16:9, story 3:2, event
  4:3); `Free` unlocks the box. The chosen shape re-opens when the editor is
  re-launched (best-effort, from the captured dims). The guest containers (Our
  Story, event cards) honour whatever aspect the organiser picked via
  `aspect-ratio` CSS, with no stretch and no empty bars.

  - `@cire/api`: `ImageCrop` gains optional `natW`/`natH`; `isValidCrop` /
    `ImageCropBody` / `decodeCrop` accept + validate them when present (reject a
    present-but-bad dim) and tolerate their absence (legacy-tolerant). New
    `cropAspect` helper. The dims round-trip through save + the public invite /
    claim payloads. No migration.
  - `@cire/invites`: `image-crop.ts` switches to the uniform single-value render +
    `cropAspectRatio`; hero/Our Story/`EventCard` give the crop box the crop's true
    pixel aspect (falling back to the slot default on a legacy crop).
  - `@cire/host`: the crop modal gains the aspect-preset segmented control and
    captures `natW`/`natH` on save; the editor + thumbnails mirror the uniform
    guest render and per-slot default shapes.

## 0.17.0

### Minor Changes

- Condense the CSV import explainer's step 2 with progressive disclosure.

  The product owner flagged step 2 ("Fill in your details") as far too long: it
  stacked **both** the Events and Guests guidance fully expanded, each with its own
  "Good to know!" panel **and** its own mandatory/optional key — a wall of text.
  Refactored to reveal the guidance progressively, without dropping any of it:

  - The mandatory-vs-optional **Key renders once** now (shared, above the toggle)
    instead of once per sheet.
  - An accessible **Events / Guests tab toggle** (ARIA `tablist`/`tab`/`tabpanel`,
    ←/→/Home/End keyboard navigation, `aria-selected`, `focus-visible` ring, gold
    underline) shows **one sheet's guidance at a time** — Events first.
  - The deep per-field rules moved out of the always-open "Good to know!" into a
    collapsible **"Formatting tips"** `<details>` aside, so the default sheet view
    is just the column chips + a one-line summary and the nitty-gritty is one click
    away.

  Every fact is preserved verbatim: the Events `YYYY-MM-DDTHH:MM:+GMT` timestamp
  format and `2026-11-14T15:00:+11:00` example, the **IANA** timezone link, the
  full-URL note, the `DisplayName:#RGB` dress-code palette; the Guests rules
  (one row per guest, group a household by repeating Family Name, mark attendance
  with `yes`/`true`/`1`/`x`). The 3-step spine and the download-template buttons
  are unchanged.

## 0.16.0

### Minor Changes

- Give the organiser **crop + zoom control** over the three customisable invite
  images (hero backdrop, "Our Story" photo, and each per-event image), replacing
  the fixed `object-cover` centre-crop. The organiser drags/resizes/zooms a crop
  box over each uploaded image and the chosen region is exactly what guests see.

  Data model: a normalised crop rectangle `{x,y,w,h}` in SOURCE FRACTIONS (0..1)
  is JSON-encoded into three nullable TEXT columns (migration `0021_image_crop.sql`,
  additive ADD COLUMNs): `wedding_invite_customisations.hero_image_crop` /
  `story_image_crop` and `events.event_image_crop`. ONE rectangle captures both pan
  and zoom (a zoom is just a smaller `{w,h}` box panned by `{x,y}`). NULL ⇒ the
  current default centre `object-cover`, so every existing image renders exactly as
  before until re-cropped. `schema.ts`, the `setup.ts` test DDL, and migration 0021
  are mutually consistent (a fresh local D1 applies 0001..0021 cleanly).

  Render path — **CSS, not server-side region crop** (the documented fallback):
  the crop is applied on the guest site via the classic background-image fraction
  technique (`background-size`/`background-position` computed from the rectangle),
  which is WYSIWYG-identical to what Cropper.js showed the organiser, dims-free
  (no source-dimension capture needed), and zero extra Cloudflare cost. The
  organiser's editor LOCKS each slot's crop aspect ratio to the guest display box,
  so the fraction render is exact regardless of source pixel dimensions. Server-side
  region crop was deferred because it would have to compose with the existing
  hero blur + fixed-variant pipeline and needs dimension capture for the pixel
  mapping; the CSS path keeps the served image **bytes** unchanged, so the crop
  rides in the always-fresh `no-store` invite/claim JSON and there is no
  image-bytes cache to bust.

  - `@cire/db`: migration `0021_image_crop.sql` + the three `*_image_crop` columns.
  - `@cire/api`: `ImageCrop` + an `isValidCrop` bounds gate (each value 0..1, w/h
    > 0, x+w ≤ 1, y+h ≤ 1) + an `ImageCropBody` schema + a defensive `decodeCrop`
    > read helper, all in `schemas/invite.ts`. New `inviteService.setCrop` /
    > `eventImageService.setCrop` (the event variant re-checks event∈wedding
    > ownership). New organiser routes `PUT
    > /api/organiser/weddings/:weddingId/invite/image/:slot/crop` and `PUT
    > .../events/:eventId/image/crop` — an out-of-range rectangle is a 400, never
    > persisted (it's interpolated into a guest-facing inline style). A fresh image
    > upload (or a remove) RESETS the slot's crop to full-frame. The crop is surfaced
    > on `getForSlug`/`getForWeddingId` (hero/story), the claim `EventSummary`, and
    > the organiser events list so the builder can re-open the saved crop.
  - `@cire/invites`: hero, "Our Story", and `EventCard` render the cropped region via
    the shared `image-crop.ts` helper (a background div), falling back to the
    existing responsive `<img srcset>` + `object-cover` when no crop is set — so the
    alternating/two-column/emptiness behaviour is unchanged.
  - `@cire/host`: a "Crop" affordance on each image opens an `ImageCropModal`
    built on the battle-tested **Cropper.js** (`cropperjs`) with drag/resize/zoom,
    Save, and Reset-to-full; the saved crop re-opens as the initial box and the
    field thumbnail previews the cropped region WYSIWYG.

  Ops note: additive and pre-launch — every existing image defaults to the full /
  centre crop until an organiser re-crops it through the portal.

## 0.15.0

### Minor Changes

- Deep-linkable organiser dashboard routes + refresh persistence, and a
  dismissable Getting-started checklist.

  - **Hash-route scheme** (new `cire/host/src/lib/dashboard-route.ts`) — the
    full navigable state is encoded in the URL hash so a hard refresh restores it
    and a shared link reopens it:
    - `#/weddings` → the wedding list
    - `#/weddings/<weddingId>` → that wedding, default tab (events)
    - `#/weddings/<weddingId>/<tab>` → that wedding + a specific tab
      (`events`/`guests`/`invite`/`codes`/`hosts`)
    - `#/security` → the account-security view

    `parseRoute`/`serializeRoute` are small, dependency-free, total + defensive:
    unknown shapes fall back to the list, an unknown tab falls back to the default
    tab (keeping the wedding), and ids are percent-encoded so they round-trip. The
    default tab is left implicit so a wedding link stays short and canonical.

  - **`OrganiserApp.tsx`** now owns a single `route` signal that is the source of
    truth for render and is mirrored into the hash. Opening a wedding / going back
    to the list / switching the top-level view `pushState`s (so Back/Forward walks
    them); switching tabs `replaceState`s (so they don't pile up history). A
    `hashchange` listener re-syncs on browser Back/Forward and manual edits, and a
    legacy/shorthand hash (`#security`, `#guests`, "") is normalised to the
    canonical `#/…` form on mount. **Not-authorised fallback:** once the wedding
    list loads, a hash naming a wedding the organiser can't load (not owner/host,
    or gone) drops back to the list rather than hanging.
  - **`DashboardTabs.tsx`** is now a controlled component: it takes the active
    `tab` + an `onTab` callback from the parent instead of self-managing the hash.
    Owner-only `codes` stays gated — a co-host deep-linking `#/weddings/<id>/codes`
    resolves to a visible tab.
  - **`GettingStarted.tsx`** gains an accessible **X / dismiss** button (label
    "Dismiss getting started"); dismissal is persisted per wedding in
    `localStorage` (`cire:getting-started-dismissed:<weddingId>`) so it stays
    hidden across reloads, with a small "Show getting started" affordance to bring
    it back. The data-derived done-state logic is unchanged.

  Deeper sub-state (open modals, a selected guest row) is intentionally not
  deep-linked yet — view + wedding + tab is the requirement. Tests: new
  `dashboard-route.test.ts` (parse/serialize + round-trip + fallbacks), updated
  `DashboardTabs.test.tsx` for the controlled component, and new `OrganiserApp`
  coverage for restoring a wedding+tab from a hash on load, the not-authorised
  fallback, hash updates on navigation, and `hashchange` re-sync; plus
  GettingStarted dismiss/restore + per-wedding persistence. 130 organiser tests
  green. ⚠️ Wants a real-browser eyeball on Back/Forward + a hard refresh on a
  wedding tab (happy-dom can't fully exercise the history stack).

## 0.14.0

### Minor Changes

- Overhaul the CSV import explainer in `ImportPanel.tsx` so a non-technical couple
  can fill the Events and Guests sheets without guessing.

  **Step reorder** — the three-step guide now follows the natural flow:

  - **Step 1 — New here?** Download a starter template (the download prompt that
    used to be buried at the bottom of step 3).
  - **Step 2 — Fill in your details** — the Events + Guests guidance, each with a
    labelled mandatory-vs-optional key and a "Good to know!" panel of format rules.
  - **Step 3 — Upload & preview** — upload events first, preview the diff, apply.

  (Product-owner note: "the third part where it says 'New here?' is strange for
  step 3, should be step 1 if anything.")

  **New "Good to know!" guidance.** Each sheet gets a gold-accented aside with:

  - a **Key** legend tying the gold/muted column chips to "mandatory" vs
    "optional" fields;
  - (Events) **Timestamps** in `YYYY-MM-DDTHH:MM:+GMT` for Start/End, an **IANA**
    Timezone (the word _IANA_ links to the tz-database list, new tab,
    `rel="noreferrer"`), full http(s) Pinterest/Maps **URLs**, and the
    `DisplayName:#RGB` dress-code **palette** format (swatches separated by `|`);
  - (Guests) one row per guest, group a household by repeating the same Family
    Name, and mark an event column with `yes`/`true`/`1`/`x` (blank ⇒ not invited).

  The required/optional key and every format rule mirror the cire-api parser
  (`cire/api/src/services/spreadsheet.ts`) — `REQUIRED_EVENT_COLUMNS` /
  `REQUIRED_GUEST_COLUMNS`, the truthy-cell set, the `|`-delimited palette. The
  download-template buttons and the native `<details>`/`<summary>` (keyboard +
  screen-reader accessible, no JS) are unchanged.

## 0.13.0

### Minor Changes

- Replace the bare native `<input type="color">` in the invite builder's theme
  section with an accessible popover colour picker that makes hex entry obvious.

  A product-owner note ("nice, but I didn't realise at first how to input hex
  codes") flagged that the native swatch hid hex entry. The new `ColorPicker`
  (`cire/host/src/components/ColorPicker.tsx`, built on Kobalte 0.13.x colour
  primitives) is a swatch trigger button — showing the current colour + its
  `#RRGGBB` value, or "Default" — that opens a popover containing:

  - a 2D saturation/brightness `ColorArea` and a `hue` `ColorSlider` for visual
    picking, and
  - a clearly-labelled "Hex" `ColorField` front-and-centre so typing/pasting a hex
    code is the obvious path.

  The visual picker and the hex field share one HSB `Color` value, so they stay in
  sync; partial/invalid hex is never emitted upstream. The "Use default" reset is
  preserved. The `onChange(string | null)` hex contract is unchanged — it still
  emits a `#rrggbb` string (or `null`), so the live `ThemePreview` and the
  `cire/api` colour allow-list keep working untouched. Styled with the existing
  organiser theme tokens; keyboard-navigable via Kobalte's popover focus handling.

  Adds `@kobalte/core` as a direct `@cire/host` dependency (already a
  transitive dep via `@shared/ui`); `@internationalized/color` is not needed —
  Kobalte bundles `parseColor`/`Color` under `@kobalte/core/colors`.

## 0.12.0

### Minor Changes

- Add a reliable **"Opened"** status for each guest household, driven by an ACTUAL
  family-code claim, to replace reliance on the false-positive-prone **"Sent"**
  status (which only means the organiser clicked "Copy message"). The organiser
  sees an "Opened" badge in the Guests tab the next time they look — a persisted
  dashboard status, not a push/email alert.

  Data model: a single nullable `families.first_opened_at` column (migration
  `0020_family_first_opened.sql`, an additive ADD COLUMN), sibling to
  `code_shared_at`. NULL = no guest has opened the invite on the family's CURRENT
  code. `schema.ts`, the `setup.ts` + `schema.test.ts` test DDL mirrors, and
  migration 0020 are mutually consistent (a fresh local D1 applies 0001..0020
  cleanly).

  - `@cire/db`: migration `0020_family_first_opened.sql` + the `firstOpenedAt`
    column on `families`.
  - `@cire/api`: `claimService.lookup` records the first open on a successful
    guest claim. The write is **idempotent** — a guarded `UPDATE ... WHERE id = ?
    AND first_opened_at IS NULL` records only the FIRST open and never overwrites,
    so it reflects first contact and avoids a write on every re-claim / page load
    (also safe under concurrent claims of the same code). It is **best-effort** —
    a write failure is logged (`Effect.logError`, familyId only, no
    publicId/code/PII) and swallowed, so the guest still gets their invite.
    **Host-preview claims (`kind === "host"`, the organiser's own preview) are
    excluded** so opening the preview never counts. A new bounded-cardinality
    `cire.invite.opened` counter (`metricInviteOpened("ok" | "error")`) mirrors
    `metricFamilyCodeShared`. `getAllGuests` (+ the `OrganiserGuestRow` schema)
    now returns `firstOpenedAt` as epoch-ms or null, mapped like `codeSharedAt`.
    Remint coherence: the bulk re-mint clears `first_opened_at` back to NULL
    alongside `code_shared_at` (the rotated code has never been opened).
  - `@cire/host`: the Guests table renders an **"Opened"** badge (gold/success
    accent) that takes **precedence** over "Sent" — `firstOpenedAt != null` ⇒
    "Opened" (with an honest tooltip naming the open date); else if shared ⇒ the
    soft secondary "Sent" badge (kept, with a clarified "you copied the message"
    tooltip); else nothing. "Opened" comes only from server data (no optimistic
    flip); the optimistic `sharedNow` behaviour for "Sent" is unchanged. The remint
    "already sent out" warning now treats an OPENED family as out-there too —
    counting a family when `codeSharedAt != null` OR `firstOpenedAt != null`.

  Ops note: this is additive and pre-launch — every existing family row defaults to
  NULL, so no household shows "Opened" until a real guest claims its code.

## 0.11.0

### Minor Changes

- Organiser dashboard UX + structure pass — make it intuitive, well-explained, and
  fun to use, without regressing the live previews or status indicators.

  - **Getting-started checklist** (new `GettingStarted.tsx`): a four-step progress
    guide — Add events → Add guests → Customise invite → Share codes — whose
    done-state is derived from the wedding's real data (event/household counts, the
    invite emptiness predicates, codes-sent count). It shows a progress rail + the
    single next action for a first-timer, collapses to a calm "all set" summary
    once complete, and each step jumps straight to the matching tab.
  - **Clearer wedding context header**: the selected wedding's name is now the page
    `<h1>` with its slug eyebrow and an Owner/Co-host badge (was a small italic
    line). Preview stays top-right.
  - **Workflow-ordered tabs with icons**: reordered to Events → Guests → Invite →
    Codes → Hosts (was Guests-first), each with a small leading glyph and a
    hover-tooltip describing it. Hash-routing is preserved and now also reacts to
    external `hashchange` (the checklist jumps + browser back/forward).
  - **Per-tab intros + empty states** via a new shared `SectionIntro` (eyebrow +
    serif heading + description + optional actions slot), adopted by Guests,
    Events, Codes, and Hosts so every panel reads as one family. Guests and Events
    gained guided empty states; the Codes copy now explains what a guest code is;
    the Hosts copy explains owner vs co-host.
  - **Spreadsheet Import is now collapsible** so it leads a new wedding but doesn't
    crowd an established one. The 3-step CSV format guide is unchanged.

  No API calls or flows changed: the theme/hero WYSIWYG previews, per-event image
  upload, RSVP CSV download, host-by-handle autocomplete, re-mint codes, and the
  security/passkey panel all behave exactly as before.

## 0.10.0

### Minor Changes

- Add **one optional image per event**, render it in an alternating two-column
  guest layout, and let the organiser upload/replace it per event.

  Data model: a single nullable `events.event_image_key` column (migration
  `0019_event_image.sql`, an additive ADD COLUMN) stores the R2 object **key** (not
  a URL), mirroring `wedding_invite_customisations.hero_image_key`. NULL ⇒ the
  event renders text-only at every breakpoint. Events have no `updated_at`, so the
  served image's cache version is derived SERVER-SIDE from the key (a deterministic
  FNV-1a digest): a re-upload mints a fresh uuid-suffixed key ⇒ a fresh version ⇒
  the new image is never served stale, and the client `?v=` is never trusted for
  cache keying (S-M1). `schema.ts`, the `setup.ts` test DDL, and migration 0019 are
  mutually consistent (a fresh local D1 applies 0001..0019 cleanly).

  - `@cire/db`: migration `0019_event_image.sql` + the `eventImageKey` column on
    `events`.
  - `@cire/api`: a new `eventImageService` (set/remove/`imageKeyForEvent`,
    `versionFromKey`, `eventImagePath`) reusing the shared R2 + Cloudflare Images
    pipeline. New public serve route `GET /api/invite/:slug/event/:eventId/image`
    (same bounded `IMAGE_VARIANTS` + Accept negotiation + Cache-API short-circuit
    as the wedding-slot serve route, factored into a shared `serveTransformedImage`
    helper) and organiser routes `POST`/`DELETE
    /api/organiser/weddings/:weddingId/events/:eventId/image` (osnAuth +
    weddingMember, per-IP rate limit, 5 MB cap, magic-byte JPEG/PNG/WebP sniff,
    event∈wedding ownership check). `POST /api/claim`'s `EventSummary` and the
    organiser `GET .../events` response now carry `imageUrl` (the first-party path
    with the key-derived `?v=`, or null).
  - `@cire/invites`: `EventCard` takes an `orientation` (`norm`/`alt`) and the event's
    image. On desktop (md+) with an image it's two columns — `norm` = text-left /
    image-right, `alt` = image-left / text-right (CSS `order`, DOM order stays
    text-first for accessibility), vertically centred. On mobile it's a single
    column with the image stacked BELOW the text (image IS shown for events). With
    no image it collapses to a single text-only column at every breakpoint (no
    empty half). `InvitePage` alternates the orientation by event index. The two
    buttons keep their order (Respond, then View Event).
  - `@cire/host`: `EventTable` gains a per-event image field (file input +
    preview thumbnail + Remove), reusing the InviteBuilder image-upload look +
    toast pattern. One image per event — uploading replaces the current one; event
    details stay read-only (sourced from the spreadsheet import).

  Ops note: this is additive and pre-launch — every existing event row defaults to
  NULL, so live events have no images until one is uploaded through the organiser
  portal.

## 0.9.0

### Minor Changes

- Replace the coarse hero display toggles (Blurred/Regular image + None/Solid
  title backdrop, PR #188 / migration 0017) with fine-grained SLIDERS, and give
  the organiser a full WYSIWYG live preview.

  Three controls, each a bounded integer:

  - **Hero image blur** (0–40, default 28) — the server-side Gaussian blur on the
    hero backdrop. 0 = the sharp full-bleed photo; 28 = the current soft look. The
    blur is now PER-WEDDING (it overrides the former fixed
    `VARIANT_BLUR["hero-bg"]` constant).
  - **Title backdrop opacity** (0–100, default 0) — opacity of the dark legibility
    panel behind the hero title text. 0 = no panel (today's look).
  - **Title backdrop blur** (0–20px, default 0) — a frosted-glass `backdrop-filter`
    behind the title.

  - `@cire/db`: migration `0018_hero_display_sliders.sql` DROPs the two 0017 enum
    columns (`hero_image_style`, `hero_title_backdrop`) and ADDs three NOT-NULL
    integer columns (`hero_blur` default 28, `hero_title_backdrop_opacity` default
    0, `hero_title_backdrop_blur` default 0). Pre-launch data is all defaults, so
    the clean drop needs no value migration. `schema.ts`, the `setup.ts` test DDL
    mirror, and the migrated D1 shape are mutually consistent (this also closes the
    pre-existing 0017 lockstep gap).
  - `@cire/api`: the theme PUT body validates the three ints, **clamping**
    out-of-range values into bounds (a stale client can't 400 the whole save) and
    rejecting non-integers with 400. `heroDisplay` on the public read is now
    `{ blur, titleBackdrop: { opacity, blur } }`. Saving bumps `updatedAt` — which
    the served hero image cache version derives from — so a blur change busts the
    cache. The serve route resolves the per-wedding `hero_blur` alongside the image
    key and applies it ONLY to the `hero-bg` variant of the `hero` slot; the blur
    is folded into the Cache API key too (defensively, on top of the `updatedAt`
    bump). The blur is always server-derived — NEVER a client query param — so the
    no-arbitrary-cache-minting invariant (S-M1) is preserved.
  - `@cire/invites`: the guest hero always requests the `hero-bg` variant (the server
    applies the stored blur, 0 ⇒ sharp), and renders a title legibility panel
    behind the title text driven by the two backdrop sliders — background opacity
    (via `color-mix`) + `backdrop-filter: blur()` (+ `-webkit-` twin). Opacity 0 ⇒
    no panel. The on-mount image-complete / re-arm logic is unchanged.
  - `@cire/host`: the Blurred/Regular + None/Solid toggles are replaced by a
    reusable `SliderField` (label + range input + live value readout) for the three
    sliders, plus a **WYSIWYG `HeroPreview`** that composites the uploaded hero
    image (client-side CSS `filter: blur()` on a non-blurred `card` variant — no
    Cloudflare Images call per drag), the title backdrop panel, and the title text
    styled to evoke the real hero. With no image it falls back to the same dark
    gradient the real hero uses. The three values ride on the existing theme PUT.

## 0.8.2

### Patch Changes

- Co-host add: autocomplete OSN handles as the organiser types.

  - `@cire/api`: new `OsnHandleSearchResolver` ARC bridge
    (`createArcHandleSearchResolver` / `createHandleSearchResolverFromEnv`,
    `graph:read`, key-optional + FAIL-SOFT → empty list on any failure), wired
    through `createApp`/`AppOptions`/`index.ts` like the #177 display resolver.
    New `GET /api/organiser/handle-search?q=` route, gated by `osnAuth()` only
    (any signed-in organiser; NOT wedding-scoped), with a light per-IP rate limit
    (60/min). Returns `{ profiles: [...] }`; empty on a missing/short query or an
    unavailable ARC bridge — the manual type-and-submit add path is unaffected.
  - `@cire/host`: the add-co-host input in `HostsPanel` is now an accessible
    combobox — debounced (~280ms) handle search, a keyboard-navigable suggestion
    dropdown (`@handle — displayName`, arrow keys + Enter + Escape,
    `aria-activedescendant`), and pick-to-fill. Fails soft (no dropdown) when the
    search is unavailable; manual typing still works.

## 0.8.1

### Patch Changes

- Bump `astro` `^6.4.2` → `^6.4.6` to clear the high-severity Host-header
  SSRF advisory (`GHSA-2pvr-wf23-7pc7`) in the prerendered error-page fetch,
  plus the bundled spread-prop XSS (`GHSA-jrpj-wcv7-9fh9`). Also force
  `undici` `^7.28.0` via a root `overrides` entry to clear the high-severity
  TLS certificate-validation bypass (`GHSA-vmh5-mc38-953g`) pulled
  transitively through `jsdom`/`miniflare`. Both were blocking every push at
  the pre-push `bun audit` gate.

## 0.8.0

### Minor Changes

- Organiser portal: a **Security** section for managing devices / passkeys.

  Signed-in organisers can now reach a top-level "Security" nav item (`#security`)
  that renders the shared `@osn/auth-ui` `<PasskeysView>`: list passkeys, rename, remove
  (the last-passkey removal is refused server-side), and **Add passkey** to enrol a
  new device. It also explains how to get onto a brand-new device (synced passkey,
  password-manager cross-device QR, or recovery code).

  Step-up for the sensitive actions runs the **passkey** ceremony, never OTP —
  `passkeyOnly` is forced on because cire's osn-api runs with
  `OSN_EMAIL_OPTIONAL=true` (Cloudflare email degraded), so an emailed code would
  never arrive. The WebAuthn ceremonies are wired with `@simplewebauthn/browser`;
  `accessToken` + `activeProfileId` come from the existing `useAuth()` context.

## 0.7.0

### Minor Changes

- Co-hosts for cire weddings: an organiser (the owner) can add another person as a
  host of a specific wedding by their OSN handle, see the host list, and remove a
  host. A co-host gets access to that wedding's organiser dashboard.

  - `@cire/db`: new `wedding_hosts` join table (`wedding_id` FK→weddings CASCADE,
    `osn_profile_id`, `added_by_osn_profile_id`, `role`, `created_at`; unique on
    `(wedding_id, osn_profile_id)`) + forward-only D1 migration `0013_wedding_hosts.sql`.
    The wedding owner stays the single `weddings.owner_osn_profile_id`; co-hosts
    are additive and never rowed in as the owner.
  - `@cire/api`: `POST/GET/DELETE /api/organiser/weddings/:weddingId/hosts[/:osnProfileId]`.
    Add + remove are owner-only (`weddingOwner`); the new `weddingMember` gate
    (owner OR co-host) admits co-hosts to the dashboard reads (`/guests`, `/events`,
    host listing) while destructive actions stay owner-only. The owner-typed handle
    is resolved to a profile id server-to-server over ARC (`graph:read`) via a new
    `resolveHandle` bridge; when the ARC key is absent the add-host POST fails closed
    with 503. `GET /api/organiser/weddings` now lists owned AND co-hosted weddings,
    each tagged `role: owner | host`.
  - `@cire/host`: a "Hosts" tab on each wedding's dashboard — add by handle,
    list, remove (owner only); co-hosts see the dashboard read-only with a Co-host
    badge, and owner-only surfaces (spreadsheet import) are hidden for them.

## 0.6.0

### Minor Changes

- Let organisers host **multiple** weddings. The organiser portal now lands on a
  wedding list/selector with an inline create form instead of hardcoding the
  first owned wedding; selecting one opens the existing tabbed guests/events/invite
  dashboard scoped to that `weddingId`.

  Backend: a new `POST /api/organiser/weddings` (gated by `osnAuth()` alone; owner
  taken from the verified token, never the body) creates a wedding via
  `weddingsService.createForOwner` — server-generated `wed_<uuid-hex>` id, a unique
  slug derived from the display name plus a random suffix, default `secure` code
  style — and emits the `cire.wedding.created` metric. The single-owned-wedding
  `ownedWedding()` middleware (which 400'd once a caller owned more than one) is
  removed; the import routes moved from `/api/organiser/import/*` to
  `/api/organiser/weddings/:weddingId/import/{preview,apply,revert,list}` under
  `weddingOwner()`, so an organiser who owns several weddings picks the target
  explicitly in the URL. The bootstrap wedding simply appears in the list and opens
  its dashboard as before.

## 0.5.0

### Minor Changes

- Add a "Preview invite" button to the cire organiser dashboard that opens the
  guest invite pre-filled with a per-wedding host code, so the host can see every
  event and detail exactly as a guest would.

  - `@cire/db`: new `families.kind` column (`'guest' | 'host'`, default
    `'guest'`) plus a partial unique index `families_one_host_per_wedding`
    (`wedding_id WHERE kind = 'host'`) enforcing at most one host family per
    wedding. Migration `0010_family_kind.sql` — additive and self-backfilling
    (existing rows default to `guest`).
  - `@cire/api`: new `hostCodeService.ensureForWedding` (Effect) that
    idempotently find-or-creates the synthetic host family + its single guest and
    (re-)links that guest to every event in the wedding — so the preview always
    reflects the current event list, including events added by a later import.
    New owner-gated `POST /api/organiser/weddings/:weddingId/preview-code`
    (behind `osnAuth` + `weddingOwner`; 403 not 401 on ownership mismatch, 404 on
    unknown wedding) returns the `HOST-*` claim code. Host families are excluded
    from the spreadsheet-import diff (a CSV re-import never removes or churns
    them) and are barred from submitting RSVPs (`POST /api/rsvp` → 403,
    preview-only). The claim response carries a new `preview` boolean. New
    `cire.host_code.ensured` counter + `cire.host_code.ensure` span.
  - `@cire/host`: new `PreviewInviteButton` in the dashboard header — POSTs
    the preview-code endpoint, then opens the guest site at
    `?code=<host code>` in a new tab. New `PUBLIC_CIRE_WEB_URL` env var points at
    the guest invite origin.
  - `@cire/invites`: the guest invite auto-claims from a `?code=` deep-link (no
    retyping), shows a "Preview mode" banner, and disables the RSVP button when
    the claim is a host preview session.

## 0.4.2

### Patch Changes

- Audit + align cross-workspace dependency ranges and adopt TypeScript 6.0
  (cire/host): `@osn/landing` and the cire Astro apps now share the same
  caret ranges, and `typescript` is bumped `^5.9.3` → `^6.0.3` across the repo.

## 0.4.1

### Patch Changes

- Bring cire under the OSN oxlint + oxfmt conventions cleanly — cire was the
  source of 34 of the repo's 40 oxlint warnings; it is now warning-free under
  the shared `oxlintrc.json`.

  Lint fixes (behaviour-preserving):

  - `unicorn/no-array-sort` — replaced mutating `Array#sort()` with
    non-mutating `Array#toSorted()` in test assertions across `cire/api`
    (`claim`, `rsvp`, `spreadsheet` service + route tests).
  - `unicorn/prefer-add-event-listener` — `FileReader`/`script` `on*`
    assignments converted to `addEventListener(...)` in
    `cire/host` `ImportPanel`, `cire/invites` `PinterestBoard`, and the
    `cire/invites` calendar test.
  - `unicorn/consistent-function-scoping` — hoisted scope-independent
    helpers (`pad` in `cire/invites/calendar`, `tooManyRows` / `cellTooLarge`
    in `cire/api/spreadsheet`) to module scope.
  - `no-console` — annotated the `cire/api` local-dev server banner
    (`local.ts`, a Bun shim, not the deployed Worker) with the repo's
    standard `eslint-disable-next-line no-console -- …` justification.

  Tooling parity:

  - The root `fmt` / `fmt:check` scripts now include `cire` (the `lint`
    script already covered it via `.`), so CI's format check enforces cire
    too. The two cire `astro.config.mjs` files were import-sorted to match.

## 0.4.0

### Minor Changes

- Organisers can now create a new OSN account directly from the cire login
  page, not just sign in. `SignInPanel` toggles between the `SignIn` and
  `Register` flows from `@osn/auth-ui`; a freshly-created account is signed
  in immediately and lands on the dashboard.

## 0.3.0

### Minor Changes

- Add a basic invite builder to the cire organiser dashboard. Organisers can
  swap a couple of images and rewrite the hero / "Our Story" copy on top of the
  existing animated invite; the event + guest source of truth still comes from
  the CSV import and is untouched.

  - `@cire/db`: new `wedding_invite_customisations` table (1:1 per wedding, PK =
    `wedding_id`, cascade FK). Nullable text slots (`hero_title`,
    `hero_subtitle`, `story_eyebrow`, `story_heading`, `story_body`) and R2
    image keys (`hero_image_key`, `story_image_key`); a null column means "use
    the built-in default". Migration `0009_invite_customisations.sql`.
  - `@cire/api`: new `inviteService` (Effect) + sibling route instances. Public
    reads — `GET /api/invite/:slug` (text + image URLs for the guest site) and
    `GET /api/invite/:slug/image/:slot` (image bytes from R2) — are kept off the
    `osnAuth` gate. Organiser writes under
    `/api/organiser/weddings/:weddingId/invite` (`GET`, `PUT /text`,
    `POST /image/:slot`, `DELETE /image/:slot`) sit behind `osnAuth` +
    `weddingOwner` (403, never 401, on ownership mismatch). Images live in a new
    `cire-assets` R2 bucket via a binary `AssetsR2Service` (the CSV-import R2
    service is text-only); uploads are size-capped (5MB) and magic-byte sniffed
    (JPEG/PNG/WebP), not trusted by declared Content-Type. The fixed slot set
    (`hero`, `story`) is a closed union driving the route param, R2 key
    namespace, and bounded observability attributes. Service ops are wrapped in
    `cire.invite.*` spans with `Effect.log*` on every path.
  - `@cire/host`: new "Invite" dashboard tab + `InviteBuilder` panel for
    editing copy and uploading/removing slot images via `authFetch`.
  - `@cire/invites`: the static `Hero.astro` / `OurStory.astro` are replaced by a
    client-hydrated `InviteHeader` island that fetches the public invite endpoint
    and applies overrides on top of the original copy (uncustomised weddings
    render exactly as before). New `PUBLIC_WEDDING_SLUG` env var selects which
    wedding's customisation the guest site renders.

  Note: the `cire-assets` R2 bucket (+ `cire-assets-preview`) must be created
  before first deploy (`bunx wrangler r2 bucket create cire-assets`).

## 0.2.2

### Patch Changes

- Consent-gate the Pinterest board embed (no third-party script until the
  guest opts in; fallback link always available) and add the framing /
  sniffing / referrer security headers to the organiser portal.

## 0.2.1

### Patch Changes

- Remove the interim X-Organiser-Token shared secret and the flat
  /api/organiser/{guests,events} alias routes. Organiser auth is OSN
  passkey JWT only; import flow now scopes to the caller's owned wedding
  instead of the bootstrap hardcode.

## 0.2.0

### Minor Changes

- Organiser portal sign-in switched from the X-Organiser-Token shared
  secret to OSN passkey login (@osn/client + @osn/auth-ui SignIn). All cire
  API calls now carry the OSN access JWT via authFetch; guest/event
  views moved to the wedding-scoped endpoints.

## 0.1.0

### Minor Changes

- Import cire as a sibling workspace under osn. Cire packages enter the
  monorepo with their existing surface area; auth/integration changes
  arrive in later phases.
