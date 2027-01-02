# @cire/ui

## 0.21.11

### Patch Changes

- Updated dependencies [54917ce]
  - @shared/ui@0.31.11

## 0.21.10

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/rp-auth@0.3.9
  - @shared/ui@0.31.10

## 0.21.9

### Patch Changes

- a1a93f8: A test helper, `readAfterEscape`, presses Escape and has the page read a closing dialog or menu, so a slow key press cannot miss it.

## 0.21.8

### Patch Changes

- ebf7bb2: Under a contrast theme a `Button` that is pressed or checked has a thin outline, whatever its variant. With keyboard focus, a chosen `Button` or `SegmentedTabs` choice shows its outline and the focus ring together.

## 0.21.7

### Patch Changes

- Updated dependencies [e4a2fc0]
  - @cire/dietary@0.3.2

## 0.21.6

### Patch Changes

- ea2e5d3: Cire spells the sign-in account "Musubi" throughout. The organiser and vendor portals, the invitation, the hosts' privacy notice, the email stop pages and cire-api's error messages no longer say "OSN" or "musubi". The account-email notice on the invitation keeps its words.

## 0.21.5

### Patch Changes

- Updated dependencies [0a38e98]
  - @shared/rp-auth@0.3.8

## 0.21.4

### Patch Changes

- Updated dependencies [803c518]
  - @shared/ui@0.31.9

## 0.21.3

### Patch Changes

- 29f3a9b: The guest privacy notice says that saving an address brings an email, how often cire asks an unsubscribed address to confirm, what it keeps while an email waits, and that it counts, by the day, the emails sent to an address and a household's saves of one.

## 0.21.2

### Patch Changes

- 278fa4e: The empty ring on the vendor portal's Clear pick is drawn in the colour of the host portal's ring for a guest with no reply.

## 0.21.1

### Patch Changes

- b27eb5c: The sliding pill takes the chosen item's key from the effect that watches it, not by reading it again while it measures, so Solid's dev build no longer reports an untracked read each time a pill is placed.
- Updated dependencies [b27eb5c]
  - @shared/ui@0.31.8

## 0.21.0

### Minor Changes

- b996d41: The guest site counts visits with Cloudflare Web Analytics until the guest switches it off, with a "Visit counts" switch in the privacy choices, and the privacy notices say so. It adds the script only on pages whose address holds nothing private, and only in a build that has a site token.

## 0.20.0

### Minor Changes

- cbeec11: Every Cire site draws the designer's final monogram and lettering in place of the ones traced from the brand sheet: the host and vendor top bars, the landing nav, every browser tab icon and the invite site's touch icons.

  The component lab has a `cire/Brand` page with the marks, the tab icon and each site's colours.

## 0.19.1

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @shared/rp-auth@0.3.7
  - @shared/ui@0.31.7

## 0.19.0

### Minor Changes

- 3be4a10: Settings, Co-hosts, Export and the gift list use the width of the window. Settings shows what guests see, the wedding's people and the plan beside the form; Co-hosts shows what each role can do; Export shows what is in the download. The gift list runs two across on a wide window, and a gift is added and edited in a column beside it. The invite's preview shows the desktop and the phone side by side where there is room. On a phone, "Add a gift" opens the form, and folding or unfolding keeps what is half typed, on screen. When someone else removes a gift you are editing, a message says your changes to it were not saved.

  A shared card takes a `snug` step, which closes up in a small panel. A sortable list can stand more than one across: `closestSlot` finds the place, and `across` adds the Left and Right keys.

## 0.18.3

### Patch Changes

- 5d77b91: `Eyebrow` can be an `h4`, for a label inside a part that already has an `h3`.

## 0.18.2

### Patch Changes

- c209887: A window resized as a view switches no longer leaves the page still for four seconds. Chromium can stop a view transition before its first frame when the window's size changes beside it. The seating views, the portals' theme fade and the invite builder's wave now skip a transition that shows no frame half a second after its change. Back, Forward and a changed address now move between Seating's List and Floor with the same motion as a press on the tab.

## 0.18.1

### Patch Changes

- 0742c8e: The guest site, the vendor portal and `@cire/ui` read time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, and neither site ships the Temporal polyfill. An event whose end time cannot be read keeps its "Add to calendar" menu, with the end on the start, and a vendor's billing screen leaves out a date it cannot read. With no end date to show, a trial or a cancelled subscription words its next step without one.

## 0.18.0

### Minor Changes

- 03bae99: Reply circles: Maybe, Sent and Tentative are a bronze that reads at a glance, and every filled circle has the same thin edge. The tick and the question mark sit in the middle of their circles. Sent and Opened are a closed and an open envelope. On the seating chart the Maybe, Declined and withdrawn chairs have a ring that shows on both floors, and a Tentative day on a vendor's calendar has a bronze tint.

## 0.17.3

### Patch Changes

- d2bee53: An enquiry's messages on their way are drawn as hollow message bubbles in both portals, unseen for the first 300ms, in place of the words "Loading messages…". A screen reader still finds the status. An empty thread read again keeps "No messages yet" on screen, and the vendor portal takes a failed read's alert down while it reads again. `@cire/ui` gains `LateIn`, `late-in.css` and `lib/one-wait`, which the host portal held.

  A vendor with no conversation to reply in reads "No messages yet" once, not twice. The quote note's guidance sits under its box, where a phone does not cut it. The host's "Pick an enquiry" panel is the shared `EmptyState`.

## 0.17.2

### Patch Changes

- Updated dependencies [e6d806f]
  - @shared/ui@0.31.7

## 0.17.1

### Patch Changes

- Updated dependencies [26a64c5]
  - @shared/ui@0.31.6

## 0.17.0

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

- c0655ac: - **`Modal`**: a dialog opened again as its last close finishes stays open, and that close calls neither `onClose` nor `afterClose`.
  - **`AvailabilityMark`**: in a box too narrow for its disc and its word side by side, the word stands under the disc, whole.
- Updated dependencies [c0655ac]
  - @shared/ui@0.31.5

## 0.16.1

### Patch Changes

- Updated dependencies [7de8190]
  - @shared/rp-auth@0.3.6

## 0.16.0

### Minor Changes

- 951d5ec: A Cire event can hold the city it is in and that city's country (`place` on each event, `City` and `Country` in the events sheet and the event exports), both or neither. The host finds the city by typing in the event's form, from a list the portal serves itself; a new event takes the city's time zone, and a saved one keeps its own. Guests are not sent either.

  `@cire/places` gains the country names both the API and the portal read, and a list of towns with its search. `@cire/ui`'s `Combobox` gains `chosenOnly`, which takes only a value the caller's `meantBy` names. It also tells `onChange` how the value changed, and draws no panel when it has no row and `empty` is blank.

## 0.15.0

### Minor Changes

- c9d6fcc: `@cire/ui/combobox` is a field that picks one row from a list that narrows as you type, with rows of 44px on a phone, and `@cire/ui/plans` holds each Cire plan's name, guest limit and what it adds, with no price.

## 0.14.4

### Patch Changes

- 5adb35c: A locked `Button` (`aria-disabled="true"`) no longer changes under the pointer. Every variant's hover is now gated on the lock, so its ground, edge, ink, ring and underline stay as they are at rest. An unlocked button looks as it did. The weekday headings of `AvailabilityCalendar` follow the same rule: a locked one stays as it is under the pointer.

## 0.14.3

### Patch Changes

- 17bd64c: A scrolling `SegmentedTabs` shows the start of a choice wider than its strip. `test:mutation` says how to mutate around a component's markup when a run on one fails.

## 0.14.2

### Patch Changes

- 5735858: `SegmentedTabs` takes `dense`, which narrows each choice so that five icons fit where four did.

## 0.14.1

### Patch Changes

- 9a59724: Every cire page takes its text size from the browser's own setting, and its layouts follow: at up to twice the default size, on a screen 320 px wide or more, buttons and fields stay on the screen and names stay readable. On a phone with enlarged text the host portal's top bar keeps the wedding's name, Preview and the account menu, and Search is in the More menu. The invite editor's save bar stands on the phone's tab bar, so its explanation is in view. The marketing page's journey tabs wrap onto a new row.

## 0.14.0

### Minor Changes

- 5d624f4: Anyone in a vendor's organisation can read a couple's enquiry, answer it and send a quote under their own name; only its admins can claim a listing or change it. An enquiry to a listing an organisation owns opens a conversation as it is sent, unless the organisation's plan sends enquiries by email. One the messaging service does not take is kept for a daily run to deliver.

  While a couple's first message waits, a line stands in place of the reply box: it says that we have emailed the message and they can write again once the vendor joins, when an email to an unclaimed listing went, and otherwise that the message has not reached the vendor yet. A vendor reads when an enquiry is still opening or goes out by email. The couple see the name of whoever writes for the vendor, and colleagues see each other's names; someone on the reader's own side with no name shows as "Your co-host" or "A colleague".

  A message sent again after a failure is kept once, and a quote replaces only the price its sender had seen. A message holds up to 8,000 characters. When the person who started a conversation deletes their account before anyone else has written in it, both sides see that it has ended.

  The claim page says what failed when a claim does not go through or the invite cannot be opened, and keeps the invite so it can be tried again. The email about a new enquiry to a listing an organisation owns links to the vendor's Enquiries page. The hosts' and vendors' privacy notices say who at a vendor sees and answers an enquiry.

## 0.13.4

### Patch Changes

- @shared/design-tokens@0.14.1
  - @shared/ui@0.31.4

## 0.13.3

### Patch Changes

- 3f0b660: A reply of not coming now holds no dietary requirement, whoever records it. The API names what a host's reply would delete and refuses it until the host has confirmed each kind over the reply they were shown, and refuses any reply saved over one that has changed since it was opened. Hosts' forms can read one reply at a time: the event's questions, the answers they may see and the kinds they may not. A migration clears the dietary requirements, and the consent record nothing else stands on, from replies already declined. The guest privacy notice says so, and says that answers behind a maybe show again once the reply is a yes.

  Hosts can write the couple's questions in the portal. Guests → Questions lists what each event asks, and an owner or editor of a Gold wedding adds, rewords, orders, retires and deletes the questions and their choices there. The form that records a reply asks them too: a host enters a guest's meal, answers and dietary requirements under one confirmation that the guest agreed, and is told what a no would delete before it is saved. The RSVPs table leaves out the dietary requirements of a guest who has declined, in its rows and its search.

  The warning on a guest list or schedule change now counts every household answer the change deletes, those left with nobody coming or no consent behind them included. The landing page's demo RSVP wraps its dietary pills on a phone, as the real form does, and `DietaryPresets` takes `wrap` as a yes or no.

  When a host adds dietary requirements, a meal or an answer to a reply that holds the guest's or household's own consent, both records are now kept: theirs stays as they made it, and the host's confirmation is stored beside it with its version, time and OSN profile id. The guest's or household's next tick covers everything and removes the host's. Until then their consent box opens unticked, and the couple sees the reply as entered by a host.

  A host's no, or a plus-one's maybe, is refused when something it would delete arrives while it is being saved, whether or not the save names the reply it was made over. The API sends no dietary requirement for a declined reply, and a daily run clears any still stored. The Questions page says that a choice is taken, and beside a choice it counts only the answers the couple may read.

  The buttons on Guests → Edit, and the count on Guests → Households, keep clear of the page's tabs at every window width.

- Updated dependencies [3f0b660]
  - @cire/dietary@0.3.1

## 0.13.2

### Patch Changes

- e4114c0: The guest and host privacy notices name an AI assistant a host runs in their own browser: the guest notice says a host may use one, and that it can read what that host can see about the guest, any dietary requirements, meal choice, answer or email address on the page they have open included; and the hosts' notice says it can read what the portal shows and be asked for guests, replies and tasks, that the host chooses it, and that what it keeps is between the host and whoever provides it.

## 0.13.1

### Patch Changes

- 0b26b91: Name Cloudflare's bot-check cookie, `cf_clearance`, on the privacy overview and in the hosts', guests' and vendors' notices. The hosts' and vendors' notices say the check runs on their portal too, and that some cookies are there to keep out automated programs.

## 0.13.0

### Minor Changes

- 59e9ab9: Every Cire site shows the whole monogram, crest and all, in the browser tab, and the host and vendor portals have a favicon for the first time. `bun run --cwd cire/invites favicon` writes all four `favicon.svg` files from `@cire/ui/brand/monogram.svg`, and each portal's is cached for a day. `@cire/ui/brand/monogram-small.svg` is gone.

## 0.12.1

### Patch Changes

- ddb81e3: The host and vendor portals' light mode takes a pale, soft gold, champagne, for filled buttons, reply marks and progress bars. Dark mode does not change.

  The token contract gains `--ui-accent-mark`: the accent drawn as an edge or a glyph that says something by itself. It owes 3:1 and falls back to `--ui-accent`. `@shared/ui`'s switch, radio, checkbox and focused field, and `@cire/ui`'s `choice` button and dietary pills, draw with it. The portals map it to a deeper gold, `--gold-mark`, which also draws the open module's icon and bar, chosen cards, today in the date picker and a drop target.

  `cssBlockBody` in `@cire/theme` reads the block a selector names when the selector carries its own brace, so both portals' dark contrast tests measure the dark palette.

- Updated dependencies [ddb81e3]
  - @shared/design-tokens@0.14.0
  - @shared/ui@0.31.4

## 0.12.0

### Minor Changes

- c2b3ae5: A couple can send a vendor the facts they need with an enquiry: the dates of any of their events, the events' names, the area and a guest number. Nothing is chosen for them, and the composer shows exactly what the vendor will get before Send. The vendor reads it in the inbox row, on the enquiry and in the enquiry email, as it was when it was sent; a detail left out is not mentioned. The portal never adds an event's venue, address or map link, and stops one typed as the area. A send that finds a co-host has already written to that vendor now says so. The enquiry records which wording the couple saw when they chose to send an event's name. Both privacy notices say what an enquiry sends.

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @cire/dietary@0.3.0

## 0.11.8

### Patch Changes

- 60a6e09: The claim response's RSVP summary declares its dietary presets as the same closed list the RSVP schemas use.

  The three suites that drive the dietary picker share one viewport stub.

  The invite builder's first read and crop save send the organiser to sign in when the session has ended, as its other saves do.

## 0.11.7

### Patch Changes

- d5ea041: The guest privacy notice says that a replaced household code leaves a note, what the note holds, and that it is kept for 31 days so that the old code can be replaced again after a restore.
- 53e845b: The guest privacy notice says that a stop link's fingerprint is also kept, with the wedding, the time and, when the email went to the guest's Musubi account, that account, in a separate store for 31 days, so that a restore of the database cannot bring the emails back.
- 9e04756: The guest privacy notice says what the note of a removed Musubi account link holds, for a link removed on the invitation and for links removed with Remove my Cire data, that it is kept for 31 days to remove the link again after a restore, and that these notes are stored in Eastern North America.

## 0.11.6

### Patch Changes

- Updated dependencies [9acb191]
  - @shared/rp-auth@0.3.5

## 0.11.5

### Patch Changes

- Updated dependencies [341325e]
  - @shared/design-tokens@0.13.1
  - @shared/ui@0.31.3

## 0.11.4

### Patch Changes

- Updated dependencies [6a0b785]
  - @shared/ui@0.31.3

## 0.11.3

### Patch Changes

- 7722c87: Cire host and vendor portals: the new brand's colours. Dark mode takes the brand sheet's near-black green and its gold. Light mode takes its ivory, with near-black green ink, and gold replaces the greens that acted as accents: attending chairs, picked households, pressed buttons, holder ticks, the run sheet's own-row bar and the focus ring.
- Updated dependencies [7722c87]
  - @shared/ui@0.31.2

## 0.11.2

### Patch Changes

- @shared/rp-auth@0.3.4
  - @shared/ui@0.31.1

## 0.11.1

### Patch Changes

- a79ea92: A wedding invite paints its first screen from its first response. Each design pack's hero styles are written into the page, and the full stylesheet loads after the hero without holding it up. A guest opening an invite with no envelope downloads about 13.5 KB before the first paint, where that took about 33.7 KB, and that page leaves out the envelope's style, script and button. A new `cire-invite-first-paint` flow holds the stylesheet back in both designs and checks the hero is already painted, and does not move when it arrives. Safari paints that first screen at once too, on an invite with no photo and a short story as on any other, because each page carries a small clear picture, which is what WebKit needs before it paints.

## 0.11.0

### Minor Changes

- d806f5a: Vendors mark the days they are available, tentative, booked or blocked on a calendar in the vendor portal, and couples see in the directory whether each vendor is free for each of their events. Opening a listing shows the vendor's calendar with the couple's event days marked. Booked and blocked days both reach a couple as Unavailable.

## 0.10.0

### Minor Changes

- 4a6eccf: Cire's new brand replaces the star and the word "Cire". The host and vendor top bars draw the monogram with the "CIRE / WEDDINGS" lettering beside it, and the monogram alone on a phone. The landing nav draws both, and its link is named "Cire Weddings". The favicons on the landing and invite sites are the monogram's C and W. The artwork is three SVG files in `cire/ui/src/brand`, traced from the brand sheet until the vector files replace them. The host and landing pages preload only the font files their first screens draw. The upgrade dialog shows its price in the portal's working face with tabular numerals.

## 0.9.2

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.
- Updated dependencies [22219bb]
  - @shared/rp-auth@0.3.3

## 0.9.1

### Patch Changes

- 2135816: The host portal's module rail names the plan on each locked row and counts what needs the host on the Guests, Checklist and Vendors rows. The replies, tasks and vendors each come from one shared read, and the replies stay live while the tab is in front. cire-api's `GET …/rsvps` now has its own per-user read limit of sixty a minute, apart from the export allowance. The other cire apps, and `@cire/ui`'s test stylesheet, gain the `--dur-count` motion token.

## 0.9.0

### Minor Changes

- 03403db: Seating: seat guests on the floor. `PUT /seating/plans/:planId/seats` moves up to 100 guests of one plan in one all-or-nothing batch, each entry naming where the guest stood, and refuses a stale batch with 409 `seating_changed`. Seat, reorder and table edits now spend the wedding's daily layout budget and the per-user layout limiter. A deleted table can be put back with its guests (`POST /seating/plans/:planId/tables` with `seats`, answering the guests it could not seat again in `notReseated`), a table delete can name who sits there (`{expect}` body; `?expect=1` says one was sent, so a body that is lost or cannot be read is refused 400 rather than read as none), and the chart sends the wedding's households and each guest's `householdId`.

  The portal's seating libraries take the new API: the chart's households, a seat at a named chair, several seats at once, a table put back with its guests, and a delete that names who sits there. Seat, seats, table delete and put-back, list adds and table order join the one undo history with the floor's changes, each refused write put back on screen with its reason, and a table put back under a new id is followed by every step and every write still waiting, table moves and feature deletes included. A redo of a table delete is one delete naming the guests at their chairs (`?expect=1` beside the body), and a single seat's undo goes to where the guest was saved. New pure helpers find a household's party, the best run of neighbouring free chairs, the tables that fit it best, and the guests to offer beside one just seated; Seating opens on Floor on a device that can arrange in a window at least 720 px wide. The daily-limit message now says "seating changes".

  On the floor, an editor now seats guests in Seat guests: the selected table's chairs are buttons (arrow keys go round, Enter opens a chair's menu to move, replace or take off its guest, or to seat someone on an empty chair; a bottom sheet on a touch phone), guests drag onto a chair or a table, and Not seated groups guests by household, each headed by the household's name as typed, with "Seat N together", which picks the household, previews the chairs it would take, tags the tables that fit it and dims those that cannot, and suggests up to three tables in a banner that floats over the floor's card, so the floor never moves. After one guest of a household is seated, a quiet "Seat Di beside Cy" offer follows the status words. One Undo and Redo pair sits at the right of the status row for List, Seat guests and Arrange room, and Ctrl/Cmd+Z works across the page. The delete dialog now says Undo brings the table back.

  `@cire/ui`'s `Button` gains a `toggle` variant for a pill that is on or off by itself: `quiet`'s rest unpressed, and pressed (`aria-pressed="true"`) a `--brand-wash` ground, a `--brand-ink` edge and the body ink. The wash is an inset shadow, so it moves with the edge and the ink on `--dur-fast`; where an app sets neither brand token the edge falls back to the accent ink and no wash is drawn. The household toggle in Seat guests uses it.

  The seating flow now opens Seating from the sidebar on Floor, seats a household on Hall's floor (a drag onto a chosen chair, the offer beside a guest just seated, "Seat 2 together" previewed from a chosen chair, a keyboard swap, undo and redo of each, a table deleted and put back with its guests), reloads and reads the chairs back from the database, and saves `cire-seating--together-preview.png` and `cire-seating--seated.png`. List's seat, move and add steps read the status words those writes now give.

## 0.8.0

### Minor Changes

- 771bcbd: `@cire/ui` drops its `UsernameInput` and the `./username-input` export; use `ProfileHandleInput` from `@shared/ui/ui/profile-handle-input`. `@cire/host`'s add-host field renders `ProfileHandleInput`, which looks as before; its suggestion list now draws the portal menu's panel and eyebrow label, and the active suggestion takes the command palette's gold wash at the 6px corner, fading only under the pointer, with a 2px inset focus ring while the arrow keys move it or once the pointer leaves the list. The arrow keys scroll the active suggestion into view. `@shared/ui`'s `ProfileHandleInput` browser tests also check the ink fill's type floor, the claim face's type size and a press on either side of the box firing `onFocus` once each.

### Patch Changes

- Updated dependencies [771bcbd]
- Updated dependencies [9e24c6c]
  - @shared/ui@0.31.1

## 0.7.16

### Patch Changes

- Updated dependencies [8a3ddd1]
  - @shared/ui@0.31.0

## 0.7.15

### Patch Changes

- 7b60479: `proseLinkClass` documents a second `<button>` it dresses: a short action that ends a line of words, as the host rail footer's Upgrade does.
- Updated dependencies [7b60479]
  - @shared/design-tokens@0.13.0
  - @shared/ui@0.30.0

## 0.7.14

### Patch Changes

- 4a7946e: UsernameInput shows its @ inside the field, muted until the person types. Its wrapper is now the field's box, so the add-host handle field reads `@flora212` as one word at the form field's 34px height and 14px corner, and the box carries the focus ring, the danger edge and the disabled look. `class`, `size`, `fill` and `face` reach the box; the combobox's `role`, `aria-*`, handlers and `ref` still land on the input. The lab gains a `cire/ui/UsernameInput` story: empty, filled, invalid and disabled on both ramps.

## 0.7.13

### Patch Changes

- Updated dependencies [97ef377]
  - @shared/ui@0.30.0

## 0.7.12

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/rp-auth@0.3.2
  - @shared/ui@0.29.2

## 0.7.11

### Patch Changes

- cf13059: The guest and host privacy notices say how a wedding's emails work: no address is asked to confirm before the first one; the stop link in an email to an address deletes it from every guest of the wedding who has it and keeps a fingerprint; the stop link in an email to a linked musubi account stops emails to that address wherever it is, takes it off no guest and is told to the hosts on that guest alone; only a confirmation by email starts the emails again; and hosts cannot remove the link between a guest and their musubi account, or see its address.

## 0.7.10

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @shared/rp-auth@0.3.1
  - @shared/ui@0.29.1

## 0.7.9

### Patch Changes

- 7205ea7: `@shared/ui`'s `DropdownMenu` runs on UI SDK's menu instead of Kobalte's, and keeps both looks, every row kind and `DropdownMenuHandle`. A trigger takes `render` in place of `as`; the menu takes `anchor` (an element, a point or anything with `getBoundingClientRect()`) in place of `getAnchorRect`, and `onOpenChangeComplete`, which runs once a close has finished; `DropdownMenuContent` takes `finalFocus` in place of `onCloseAutoFocus`. `@shared/ui/ui/exit-hold` leaves the exports: UI SDK keeps a closing panel drawn through its exit. A press outside only closes the menu; the page neither locks its scroll nor goes inert, and after a close, focus goes to `finalFocus`, else back to the trigger or what had focus before, unless another control has taken it. Tab is the exception: on a menu with a trigger, focus goes to the trigger and Tab moves on from there. The arrows, Home, End and typeahead pass over disabled rows, and letters no row starts with reach the page. The panel grows from the corner facing its trigger and, where the browser has the Popover API, paints in the top layer, so a dialog does not clip it. A separator is a `div` with `role="separator"`, a label a `span` naming its group, and a link row closes after the link's own click. `@cire/ui`'s message info opens on a right-click at the pointer, loads with the thread, closes when its message is deleted and gives focus back to the message, or once it has gone to the newest message left, else the reply box, else the line standing in for the messages (no messages yet, a failed read, or loading), which hands focus on to a message that arrives; its theme cross-fade drops a press on the page while it runs, ahead of any open menu; and it drops its `@kobalte/core` dependency. Cire's portal menus, musubi's account menu and theme toggle and the lab's stories move to the new props; `cire/vendor` takes UI SDK's layer stylesheet and depends on `@ui-sdk/core`. The token and stylesheet comments describe UI SDK's exit, and the end-to-end suite finds pulse's menu trigger by `aria-haspopup="menu"`.
- 2349974: `@shared/ui`'s `Tabs` runs on UI SDK's tabs instead of Kobalte's, and no package in the monorepo, `@shared/ui` included, depends on `@kobalte/core`. `Tabs` takes `value`, `defaultValue` and `onValueChange`, in place of `onChange`, and `TabsList` takes `aria-label` or `aria-labelledby`; the parts keep their names and looks. The arrow keys, Home and End move and choose, wrapping at the ends, and a disabled tab takes the focus but is never chosen. A tab points `aria-controls` at its panel only while that panel is on the page. In a forced-colours theme the chosen tab is underlined. A disabled tab is dimmed to half and takes no hover fill, and a tab fades only its colour and background, on the fast motion step. A panel that takes focus from the keyboard shows the browser's focus ring, as a tab does. pulse's guest list names its tab row with the modal's title, and the lab's tab stories name theirs. `cire/host` drops the `global.css` rule that cancelled a padding scroll lock, which only Kobalte's lock needed, and it and `cire/vendor` stop scanning `@shared/ui`'s `tabs.tsx` for classes, since neither draws tabs. Every package's test config drops the `@solid-primitives` inline that Kobalte needed under happy-dom, and the tests and comments that named Kobalte name UI SDK.
- Updated dependencies [7205ea7]
- Updated dependencies [2349974]
  - @shared/ui@0.29.0
  - @shared/design-tokens@0.12.7

## 0.7.8

### Patch Changes

- e8692e1: The RSVP form asks the couple's questions and the meal. Each guest who is coming answers for themself, the household answers its own questions once, and nothing is required. One tick covers the dietary requirements, meal choices and answers of everyone it names, and it unticks when someone new joins them, or when something new is given over an earlier agreement. A guest can clear any answer, and a no removes that guest's answers and says so first; the guest privacy notice says the same. A save sends only what was changed on the form. When another phone changed a reply or an answer meanwhile, the form stays open and says whose and what. The dietary pills wrap into rows at every width, phones included and in the read-only form too, instead of scrolling sideways.
- Updated dependencies [e8692e1]
  - @cire/dietary@0.2.1

## 0.7.7

### Patch Changes

- Updated dependencies [be37fc2]
- Updated dependencies [be37fc2]
- Updated dependencies [d9cd22e]
  - @shared/ui@0.28.0
  - @shared/design-tokens@0.12.6

## 0.7.6

### Patch Changes

- 29ffbe2: Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. The log row is the claim on an email, so two sends at once mail nobody twice and a send cut off leaves nothing unlogged. Confirmation emails are limited per mailbox in each wedding and, each day, per mailbox over every wedding, per host profile, and per host profile and mailbox. A send tells the host that an address was asked to confirm, never what came of it; the log keeps that. The emails show the wedding's name only when it is a plain name.

  A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. A stop made there covers every seat of that account in the wedding, and stays with the seat when the guest unlinks. When a host takes the link off, or a linked guest is deleted and added again, the guest's own address is confirmed afresh before any other email. So is an address a linked guest had earlier, unless another guest still has it. `POST /api/account/link` links only the guest the account names, or on a confirmation (422 `other_guest_matches` or `confirmation_required`, then `confirmedGuestId`), and a new host route, `DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`, takes an account off a seat.

  Adds the `guest_comms_log`, `email_confirmations` and `email_confirmation_asks` tables, `guests.email_confirm_after`, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, an index on `owner_notice_budget.day`, and the optional `CIRE_GUEST_LINK_SECRET`. `@shared/osn-auth-client` reads `email_verified` and gives a relying party only a proven address. osn-api's session revoke to cire names the account as well as the profile. The guest and host privacy notices name Resend and say how guest email works.

  On the invitation, the musubi link box asks "Are you {guest}?" when the account's name is another guest's or nobody's, and switches the household to the guest it suggests on a yes. The "Wedding emails" box says when emails to the address are stopped, with "Start emails again", and when they go to the linked account instead. The API tells it with `member.delivery` on the claim, restore and member-choice answers, and `delivery` on a saved address and an unlink. The unsubscribe and confirm links each have their own pages, the limit included, and share a shell with the reply digest's stop page. The guest privacy notice has a section on emails about the wedding, every email document says its language, and paragraphs on the legal pages stand apart.

  A guest's email address may not start or end with a dot, or hold two together, in the part before the `@`, with or without a `+tag`. The invitation, the guest editor and a sheet refuse one; an address already stored stays as it is, and the guest editor checks only one the organiser changed.

## 0.7.5

### Patch Changes

- 50d7fc9: The guest privacy notice names meal choices and the answers to a couple's own RSVP questions: what they are, the consent they rest on, who may be given them, how long they are kept and how to take them back. The hosts' notice and the privacy overview name them too. Paragraphs on both sites' legal pages stand apart.

## 0.7.4

### Patch Changes

- Updated dependencies [cf828a6]
  - @cire/dietary@0.2.0

## 0.7.3

### Patch Changes

- 841861e: The guest editor's cut-short event name and an RSVP's dietary picker draw `PopoverContent` on its accent look, so every popover the host portal draws casts `--elev-2` with the inner lip, not `shadow-md`. Both set `text-ui-sm wrap-break-word` themselves, so their text size and wrapping do not change. `@shared/ui`'s default look is unchanged, and so are Pulse and Musubi.
- Updated dependencies [841861e]
- Updated dependencies [e45c9b2]
  - @shared/ui@0.27.0

## 0.7.2

### Patch Changes

- 3caca19: `@shared/ui`'s `Popover` and `InfoPopover` run on UI SDK's popover in place of Kobalte's, with the same look. `PopoverTrigger` takes `render` in place of `as`, `PopoverContent` takes `side`, `align`, `sideOffset`, `anchor`, `initialFocus`, `finalFocus` and `container` in place of Kobalte's placement and focus props, `InfoPopover` takes `side` in place of `placement`, and `PopoverAnchor` and `PopoverClose` are gone. A popover inside a `frame` `Modal` draws in full over the frame's edge, a press on a popover opened from a Kobalte `Dialog` stays out of the dialog's `onInteractOutside`, Tab from an open popover's trigger moves into its panel, which draws the focus ring when it holds no control, and a long word with no break in it wraps inside the panel. `musubi/social` and `pulse/web` load UI SDK's layer stylesheet and keep `@ui-sdk/core` out of Vite's dependency pre-bundling, as `cire/host` and now `tools/lab` do. The guest editor's cut-short event names, the dietary picker, the share button and the sign-up form's email note move to the new props; `cire/host` drops its `createPanelFocus` helper. `Toaster`'s TSDoc names the popover beside the modal dialog in the top layer.
- Updated dependencies [3caca19]
  - @shared/ui@0.26.0
  - @shared/design-tokens@0.12.5

## 0.7.1

### Patch Changes

- Updated dependencies [973346b]
- Updated dependencies [973346b]
  - @shared/design-tokens@0.12.4
  - @shared/ui@0.25.1

## 0.7.0

### Minor Changes

- d2a9e58: On Solid 2 and Kobalte 2.1, with the same props and markup. `@shared/ui`'s `Dialog` and `Popover` are components rather than Kobalte's namespaces, and they, `DropdownMenu` and their panels keep their exit animations through the new `ui/exit-hold` module, which waits on the panels' own animations, not on one running inside them such as a countdown, and keeps a closed panel that still holds focus on the page until Kobalte gives focus back, so it never falls to `<body>`. `@osn/auth-ui`'s step-up sheet gives focus back to a button its host disabled while the sheet was open, once the host enables it again. `@shared/rp-auth`'s `session` is an accessor, not a resource: `undefined` until the probe answers, and it never suspends. `@cire/ui`'s sign-in press flushes its pending state before it starts the sign-in leg, so the button and its status line say "Connecting to musubi…" before the page leaves.
- d2a9e58: Tests import `render` and the testing-library queries from `@tools/solid-testing` in place of `@solidjs/testing-library`.

### Patch Changes

- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
  - @shared/ui@0.25.0
  - @shared/rp-auth@0.3.0
  - @cire/dietary@0.1.8
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3

## 0.6.21

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3
  - @shared/rp-auth@0.2.19
  - @shared/ui@0.24.3

## 0.6.20

### Patch Changes

- 5d337e7: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [7434743]
  - @cire/dietary@0.1.8

## 0.6.19

### Patch Changes

- be28952: The guest and hosts privacy notices say where a guest removes their link to a Musubi account and the signed-in note on their replies.

## 0.6.18

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/design-tokens@0.12.2
  - @shared/legal@0.2.2
  - @shared/rp-auth@0.2.18
  - @shared/ui@0.24.2

## 0.6.17

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.
- Updated dependencies [7383fc6]
  - @cire/dietary@0.1.7

## 0.6.16

### Patch Changes

- Every `Button` variant presses: while a pointer, a held Space or a held Enter holds it, it scales to 0.97 on `--dur-fast` and `--ease-out` and eases back when let go. Never while `disabled`, `aria-disabled` or `aria-busy`, and never under `prefers-reduced-motion: reduce`. Enter, which sets no `:active` in Chromium, marks the button `data-enter-press` while held and lets go on its keyup, the button's blur or the window's, so a press is never left on. A chosen `choice` or `glass` keeps its colours on `--dur-base` and presses on `--dur-fast`. The host portal's `DESIGN.md` records the press as the owner's choice, and the guest site's adds it to its motion table and its reduced-motion gates; both say whether a tap on iOS Safari shows it is unverified.

## 0.6.15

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

## 0.6.14

### Patch Changes

- The guest editor opens quickly however many households it holds, and "Fix N errors" takes the host to the error

  - **Edit draws near the screen**: the editor draws only the household cards near the screen, as the households list does (`lib/window-list.ts`). On 300 households it draws 4 cards and 628 elements at the top of the page, where it drew all 300 cards. A card that gains or loses a guest grows or shrinks at its foot with the page still; Undo, Discard or "Reload and keep my edits" putting a household back above leaves the card being read where it was; a deleted card is closed over by the next. As the panel crosses its narrow line the card being read stays where it was on every frame, and so does the household being read on Households, which drew no household at the reader's place for one frame. The card holding focus stays drawn with its neighbours, so Tab and Shift+Tab walk every card, and a card whose cut-short event name is open in the popover stays drawn too. A card drawn again keeps its table's sideways scroll. Print draws every card. A hidden line names the cards drawn and the total. The browser's find in page finds only the cards drawn.
  - **Add household** puts focus on the new card's name on screen, between the stack and the save bar, however far down the list it lands.
  - **"Fix N errors"** in the save bar is a button when an error sits on a card: it takes focus to the first error in list order, drawing its card and bringing the field on screen. When every error is on an event, the line stays words alone. The button wears `@cire/ui`'s `proseLinkClass`, which gains a `danger` tone (the error ink): underlined 2px off the words, regular weight, and the 2px focus ring at a 2px offset.

## 0.6.13

### Patch Changes

- The invite builder's Copy message / Copy template, the narrow household menu's Copy message and a thread's Copy text lead their words with the copy glyph, 14px at a 1.75 stroke, the shape every product's copy action draws.

## 0.6.12

### Patch Changes

- Publish no postal address on Cire's privacy pages, so the draft banners come down.

  The privacy overview and the hosts' and vendors' notices print no postal
  address. Each contact line names the operator, trading as Cire,
  and its privacy mailbox as a link; the overview's line, which held the name and
  the address alone, gains the mailbox. With the address gone from
  `@shared/legal`, every field the eight Cire legal pages publish is filled and
  none shows its draft banner. The overview's and the vendors' notice's "Last
  updated" date moves to 2026-11-27, the date the hosts' notice already carried.

  `@cire/ui`'s `legal-layout.astro` gives the back link 1.5rem below it, so a
  page's title sits the same distance under it with or without a draft banner;
  the banner keeps its own spacing.

## 0.6.11

### Patch Changes

- Cire's terms say that a change that matters is emailed, before it takes effect, to the address of the Musubi account a person uses Cire with. The hosts' privacy notice says Remove my Cire data will not run while the person who connected a wedding's Stripe account for money gifts has not handed it on or disconnected it, when the wedding has another owner. A test pins that the guests' notice promises no email.

## 0.6.10

### Patch Changes

- The hosts', guests' and vendors' privacy notices say deleted information can stay in the database provider's restore copies for up to 30 days. The terms say a change shows as a new "last updated" date.

## 0.6.9

### Patch Changes

- Cut 39 test cases that another @cire/ui test already proves, each seen to fail with the source line it guards broken, and repair ten that could not fail or waited on the clock.

## 0.6.8

### Patch Changes

- A wedding with households and no events has its guest data deleted three calendar years after the wedding was created, the bound a wedding with an event the sweep cannot date already has; until then it is kept and not counted. The sweep reaches such weddings in its one cohort query, which now reads each wedding joined to its events. A run that deletes weddings with no events logs how many at info, a count only; a wedding with no events whose creation time is not epoch seconds is kept and counted in the kept warning, whose text is now "kept weddings it cannot date". The guest, host and common privacy notices state the bound, and the hosts' notice says that removing every event from a wedding three years old deletes its guest information at the next daily run.

## 0.6.7

### Patch Changes

- Cire's legal pages say who sells the plans and how. The terms, refund policy and privacy notices name Cire as the seller, with Stripe taking the payment, and describe the Gold and Crimson plans rather than add-ons. The terms add a minimum age of 18 for organisers and vendors, a vendor section, GST-inclusive prices, an AUD 100 liability cap that never reduces a refund, and New South Wales law with its courts. The hosts' notice names Stripe for plans and for registry gifts, and says how long purchase, sale and refund records are kept. The guest notice gives a purpose and basis for the reply-change record, who sent each reply, seating and gifts. Privacy pages send requests to privacy@englishstventures.com; the terms, the refund policy, the refund email and the refund notice in the portal send everything else to hello@englishstventures.com. No notice says the pages load fonts from Google. The pricing section lists the envelope among what Crimson adds.

## 0.6.6

### Patch Changes

- A wedding with an event whose date the guest-data sweep cannot read has its guest data deleted three calendar years after the wedding was created, whatever its other events' dates; a wedding whose dates all read keeps the one-year rule. Each run logs how many weddings it deleted under this bound, a count only. The parting gift email says which rule applied and the day it counted from, the host portal's gift record names no period and links the hosts' notice, and the guest, host and common privacy notices state the new bound.

## 0.6.5

### Patch Changes

- A host can remove their Cire data and keep their Musubi account: "Remove my Cire data" in the portal's account menu. The screen lists each wedding they hold a seat on and what removal does to it, offers each wedding they alone own its download and a way to add another owner, takes an answer for each, sends them to Musubi to confirm it is them, and removes everything at once. cire-api adds `POST /api/organiser/account/removal/preview`, `POST /api/organiser/account/removal/confirmation` and `DELETE /api/organiser/account`, which runs the account erasure with a new `host` scope that keeps vendor listing claims and guest account links, ends the person's organiser sessions, and emails the owners who remain. The account deletion's open action now links the wedding's download page, which offers to add another owner. New counter `cire.account_removal.requests` and owner-notice kind `owner_left`. `@cire/ui` exports the sign-in card's frame, header and title classes beside `signInCardClass`, which the removal's done page uses. The hosts' privacy notice says a host can remove their Cire data themselves from the organiser portal's account menu. The vendor portal's surface test builds the sign-in card's frame, header and title from those classes.

## 0.6.4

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

## 0.6.3

### Patch Changes

- In the light theme the chosen glass in every segmented strip, every chosen `glass` pill, and the invite builder's place pill and its chevron on a phone, now wear a 1px ring in readable gold at 80%, so the chosen choice stands 3.6:1 apart from its track instead of about 1.3:1. The ring is a new portal token, `--glass-ring`, which `@cire/ui`'s glass reads with the old hairline as its fallback. The dark theme keeps its hairline at 0.5px and looks the same as before.

## 0.6.2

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

## 0.6.1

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

## 0.6.0

### Minor Changes

- A theme chosen in a portal's account menu cross-fades the whole page through a view transition, on the app's `--dur-slow` and `--ease-in-out`, instead of flipping in one frame. `@cire/ui`'s `setThemePreference` takes `{ fade: true }` for this, and the account menu is the only caller that passes it. The open menu fades with the page and stays open: a press made during the fade lands on the page's snapshot, so `createPreferences` drops a `pointerdown` on `<html>` until the fade ends rather than letting the menu read it as a press outside; the press has to be made again. A second choice or a resize mid-fade skips it without an unhandled rejection. Under reduced motion, and in a browser without `document.startViewTransition`, the theme changes at once. The command palette's theme row, a theme set at boot, and one set by the OS while on "system" still change at once.

## 0.5.2

### Patch Changes

- The glass in every segmented strip glides to the chosen choice instead of bouncing past it. Its place moves on `--ease-glide`, a new spring in both portals that goes 3% past and settles, against the house spring's 8%; its width and height ease out, so it never grows past the tab it lands on. Both run on `--dur-slow`, 320ms on touch and 200ms at a desk, a little slower than before so the move can be felt. A second tap mid-move starts from where the glass is, and a reader who turned motion down still sees it jump.

## 0.5.1

### Patch Changes

- Guests see the dietary section, the gift page's own amount, a gift's reserve form and the chosen member's email and musubi boxes grow open instead of dropping in between two frames, and the calendar and maps menus pop open from their trigger.

  Each block opens through `@cire/ui/reveal`: its height grows from nothing as it fades in, on the slow rung of the site's ladder (320ms on touch, 200ms at a desk), and it closes at once, because it holds fields. A block that is open when its state is restored — a reply on file, a household reopened from its session — paints open, with no motion. When the reserve form closes with focus inside it — Cancel, or Confirm once the reservation lands — focus goes to the card's Reserve or Change button, or to the gift's title when another household took the last one. A refused claim that leaves the form open puts focus back on Confirm.

  `Reveal` takes a `pace` of `"base"` (the default) or `"slow"`. It now clips at its wrapper, whose edge grows with the opening, rather than at the row inside it, which Chromium sizes against the wrapper's own height and so lags behind it; and it keeps 4px of room inside the clip, so a focus ring at the content's edge stays whole, the "Anything else" field's included. That room takes no taps, shut, opening or open, so a tap on the bottom of the control above a `Reveal` reaches it.

  The link menus scale up from 0.96 and fade in from the corner at their trigger, on `--dur-base` and `--ease-out`, and close at once.

## 0.5.0

### Minor Changes

- `Disclosure` grows open: the box rises from its summary row to its full height while the body fades in and drops 4px, all on the app's `--dur-slow` and `--ease-out`, and a nested one grows the box round it on the same frames. The body is clipped only while it grows. It still closes at once, opens at once under reduced motion, and opens at once with the fade alone in an engine without `interpolate-size` (Safari, Firefox). `createAutoSize` follows a disclosure growing inside its frame with no transition of its own, so a host module panel under 480px does not trail the growth and cut its own foot. The host's disclosure test and the guest site's reduced-motion test read the opening frame by frame, and a new host test reads it inside the module panel's frame.

## 0.4.10

### Patch Changes

- The README names the four components that share a name with a `@shared/ui` part (`Button`, `Card`, `UsernameInput`, `Skeleton`) and why each stays, including that cire's `Skeleton` paints `--ui-surface` and pulses on `--motion-scale`, where the shared one paints the sunk well.

## 0.4.9

### Patch Changes

- Once a wedding's RSVP deadline has passed, a guest cannot add or change their own email address: `PUT /api/claim/member/email` answers 403 `rsvp_closed`, except for an address the same guest removed, which they can put back. The invite shows a stored address with its Remove button alone and no form, and offers a removed address back in one read-only form. Removing an address stays open, and the hosts' own import and change routes are not affected. The guest privacy notice says so.

## 0.4.8

### Patch Changes

- Stop exporting symbols used only inside their own file, and delete declarations nothing reads. No behaviour changes.

## 0.4.7

### Patch Changes

- Drop dependencies no file imports: the direct `@vitest/browser`, which `@vitest/browser-playwright` already brings in, and `@capsizecss/metrics`, whose font metrics are copied into `global.css`. No behaviour changes.

## 0.4.6

### Patch Changes

- `@cire/ui` gains `SkeletonOutline` (`@cire/ui/skeleton-outline`): a loading placeholder that is the view's own row, rendered from a typed sample and drawn hollow. Each run of words is a bar the height of its letters, one per wrapped line with a 4px corner at both ends; a boxed control, a meter or a picture, or a part marked `data-skeleton="block"`, is one block, and a button marked `data-skeleton="text"` (`CardCtaButton` now carries it) draws its words; a glyph is a small block; frames, hairlines and grounds stay as they are. Everything it draws is the ink at 10% and pulses on the loaders' timing. It moves each run of words into an inline span once and lets CSS draw the rest, so nothing is measured. The guest site, the marketing site and the vendor portal leave it out of their Tailwind scan. The host's `DESIGN.md` records the look (§4, Hollow rows; §7).

## 0.4.5

### Patch Changes

- Cire's own links reach each page of its sites in one request. The marketing site's footer, privacy row and legal pages, the guest site's privacy and terms links, the portals' sign-in redirects and the claim page, and cire-api's vendor claim email and sign-in failure landings all name the page with its trailing slash (`/privacy/`, `/login/`, `/claim/?token=…`), the address the sites serve it at, rather than the slash-less address that Cloudflare's asset server redirects. A check after the build fails on any such link that drops the slash.

## 0.4.4

### Patch Changes

- A ticked dietary pill now wears the answer pair's chosen look: a gold edge, the word in readable gold and a 2px ring, with no wash, where before it carried a fill no stylesheet defined and showed only its edge. Under the pointer an unticked pill goes halfway, a hover runs on the fast step with the house curve and a tick on the base step, and its focus is the house outline 2px off its edge, with room in the phone's scrolling track so neither the ring nor the outline is cut, and that track opens at its start, its first band's label in view, rather than snapping past it. A band's label and the organiser's trigger words take the secondary ink, which they asked for under a name the contract never had, and the trigger takes `Button`'s 34px `form` size.

## 0.4.3

### Patch Changes

- A segmented strip's hover now comes and goes on the fast step with the arriving curve, while a choice being made still arrives on the base step with the in-out curve, the glass's own: one motion rule for every chosen change and every hover in the portals. The glass's look moves to its own module, `@cire/ui/lib/glass` (`GLASS_FILL`), which the invite builder's phone pill reads; the guest site and the marketing site leave it out of their stylesheets, as they leave out the strip, and a test on each holds that.

## 0.4.2

### Patch Changes

- `Button` draws the portals' one pill language. The host and vendor portals set two tokens the guest site and the marketing site leave unset: `--pill-ground`, the glass track's ground (the surface at 30%), which every boxed pill but `primary` now sits on, as do the account trigger and a file input's button; and `--pill-sm-height`, which makes a small pill 28px, level with the strips and filters beside it, while the guest site's small buttons keep their 31px. A new `form` size is the 34px form-field height with md's type; `icon` is a 28px circle. A new `glass` variant is the portals' one of several: the track's look at rest, a strip choice's halfway hover, and the strip's glass in readable gold at medium weight when chosen, the rest at normal weight with each word's width held, so the choice is marked by more than colour. `choice` and `glass` now hover on the fast step and choose on the base step, and an open `quiet` button holds its hover look. A new `bar` variant is the portals' bar icon button: `quiet`'s rest; under the pointer the ground lifts to the surface at 60%, in the body ink with a gold edge; while what it opens is open, the raised surface in the body ink, which the pointer does not move. The RSVP page's reply key is `bar` at `icon`, and `round` no longer changes while a popover is open, since nothing it draws opens one. A `glass` pill whose content is more than a word builds that content once. The RSVP table's loading rows follow the shorter row.

## 0.4.1

### Patch Changes

- Every word and number the portals drew in metal gold, faded gold or the faint ink now reads at 4.5:1 in both themes: the RSVP tally's "Attending", a design card's "Current" and "Locked", the overview's figures, the getting-started guide's count and step numbers, the import's step numbers, a co-host's handle, the history's "Applied", the event and diff headings, the invite builder's status and slider values, the budget's "paid", the re-mint style, "Recording for" a guest, and a wedding tile's hover take the readable gold; the command palette's group label is a muted eyebrow, its Esc key, hints and placeholder the secondary ink, as are the seating and upgrade notes and a locked module's name. A card's "go to" line keeps its readable gold under the pointer, and the vendor's required asterisk reads too.

## 0.4.0

### Minor Changes

- `@cire/ui/skeleton` adds `Skeleton`, the pulsing block a list or a panel shows in place of its rows, cards or controls while it loads: `standsFor` `card` (the default, 16px, the full surface), `row` (6px, the full surface), `field` (14px, the surface at 60%) or `pill` (the surface at 60%), no edge, `aria-hidden` with no role, and the caller's `class` last for its size and place. `Loading` and `Skeleton` pulse on one pulse that reads the app's motion tokens — 2s scaled by `--motion-scale`, on `--ease-in-out` — rather than Tailwind's fixed `animate-pulse`, so `Loading` in both portals now eases on the house in-out curve.

## 0.3.0

### Minor Changes

- `@cire/ui/lib/auto-size`, `@cire/ui/lib/theme`, `@cire/ui/lib/theme-boot` and `@cire/ui/lib/haptics` hold the helpers the host and vendor portals each copy: `createAutoSize` as it is, `createPreferences({ themeKey, hapticsKey })` and `themeBootScript(storageKey)` with each portal's storage keys passed in, and `createHaptics({ enabled, names })`, whose `haptic` takes only the names a portal uses. `web-haptics` 0.0.6 becomes a dependency.

## 0.2.0

### Minor Changes

- `@cire/ui/site-footer.astro` and `@cire/ui/legal-layout.astro` add the footer and the legal pages' document both guest-facing sites can render: one centred footer stack (a sign-off in the couple's names or the italic logotype, a gold rule, section and legal rows with each dot kept beside its link, the small print and the build's version) with its links at the 44px touch floor and a 3px focus ring at the hair corner, and a legal document with head, page, footer and after slots, the draft banner's look and the page's type in `--ui-*` names both sites map. A third test project, `astro`, renders them with Astro's container API. The guest privacy notice names the footer's "Privacy choices" control in sentence case, as the footer labels it.

## 0.1.0

### Minor Changes

- `@cire/ui/message-thread` adds `MessageThread`, an enquiry thread both portals can render: the messages oldest first in segments opened by a centred time line, a 20% gold wash for your words and a hairline-edged half surface for theirs, a phone tap that shows a message's time, a right-click or Shift+F10 that opens its info with "Copy text", one tab stop moved by the arrow keys, a quiet line for an empty thread, and a one-line 34px reply box whose round send button springs in once there is something to send; `COMPOSER_SIZE` switches every thread to a 36px pill box in one line. `@kobalte/core` becomes a dependency, for the info menu, which loads on first use.

## 0.0.48

### Patch Changes

- Both portals draw `@cire/ui`'s parts for their chrome: the top bar's wordmark and its boot-bar copy, which now land in the same place; one sign-in page, "Cire · Host portal" and "Cire · Vendor portal" over a roman heading and the opaque card, which shows "Connecting to musubi…" after the press and resumes on the page a sign-in bounced someone off; and one avatar for the faces on a task, both account triggers and the guest site's account card. A declined or failed sign-in on a portal now lands on that portal's sign-in page with its notice, and a sign-out goes to a plain sign-in page.

## 0.0.47

### Patch Changes

- Add `SignInPanel`, both portals' sign-in: the three sign-in error lines, the host's same-origin `returnTo` rule, and "Connecting to musubi…" after the press, which a second press leaves alone and a Back from musubi or ten seconds puts back. Add `SignInCard` (`sign-in-card.astro`), the page's label, roman heading and opaque card with its lit top edge at a 30rem measure, and `signInCardClass`.

## 0.0.46

### Patch Changes

- Add `PersonAvatar`, one person's photo for the portals and the guest site: drawn only from an https URL with no Referer, a failed URL kept for the page, the empty avatar for a face and the readable-gold initial on an account's circle, and the stack's ring in the page's colour. Add `avatarTriggerClass`, the bare round button an account menu opens from.

## 0.0.45

### Patch Changes

- Add `Wordmark`, the portals' "✦ Cire" way home with a readable-gold star, the house focus ring and a left-only pull, and `WordmarkPlaceholder`, its still copy for the boot bars.

## 0.0.44

### Patch Changes

- `SegmentedTabs`, the portals' segmented control: one 28px glass track whose highlight slides on the house spring to the chosen choice, in sentence case, with three meanings — a tablist, a radiogroup with one tab stop whose arrows move and choose and whose choice can be refused, or buttons marking the current page — icons, icon-only labels handed to the app's tooltip for the whole strip or for one item, counts and marks after a label, and a strip that scrolls sideways. `GLASS_FILL`, from `@cire/ui/lib/glass`, is the chosen choice's glass without its place, for a lone glass pill. `createSlidingPill` moves into `@cire/ui` with an `ease` option, contract fallbacks for its timing, and no slide for a reader who has turned motion down.

## 0.0.43

### Patch Changes

- Every cire checkbox and radio but the radio cards and the gift panel's hidden choice radios is `@shared/ui`'s `Checkbox` or `RadioGroup` drawing the browser's own box: labels in body ink — consent statements included — 8px from the box, radios 16px apart in a row and 8px in a column, a consent's note under it and the privacy choices' summaries inside their labels. The run-time radios lose their brand ink, the organiser's email attestation sits in the accent `Notice`, and the gift list's visibility radios are one group named once.

  Every portal form field takes the shared `form` or `form-compact` size and every filter `sm`, so `FORM_FIELD_CLASS` and `FILTER_FIELD_CLASS` are gone; the date picker's trigger is the shared field box at `form`, with its edge and focus; the read-only date and invite link are read-only `Input`s at `form`, in full ink and named by their labels; and the dietary picker's trigger is 34px too. The guest site's and the demo's twelve text fields are the shared ink fill at the touch size: 46px with 16px type on a phone, 44px from 640px, the code in centred capitals and the gift amount centred. The four file pickers are `FileInput`, the invite picture's named and its row's buttons 34px; the guest and marketing sites leave its rules out of their CSS.

## 0.0.42

### Patch Changes

- `@cire/ui` gains `FileInput` (`@cire/ui/file-input`): a native file input whose button is `Button`'s `quiet` pill at `md` and the 34px form-field height, the file name in body ink beside it, the house focus outline on the input and the whole picker at 40% when disabled. The button's classes are `FILE_BUTTON`, beside the component, held to `quiet` and `md` through `button.tsx`'s new `buttonLook`, so a site with no picker can leave the file out of its Tailwind sources. The host's `DESIGN.md` lists it; its four pickers move onto it with the stack's feature pull request.

## 0.0.41

### Patch Changes

- `Button variant="choice"` stays legible while locked: with `aria-disabled` it keeps its look and only stops answering the pointer, where every other variant still fades to 40% (`disabled` still fades a choice too). The chosen option wears a 2px accent ring. Under the pointer an unchosen choice goes halfway to chosen — its edge and ink a mix of rest and chosen and a 1px 30% accent ring, so chosen and hovered differ by the ring's width and not by gold alone — and its colours and ring move on `--dur-base`. The hover is gated on the option being neither chosen nor locked and keeps zero specificity, so a chosen radio keeps its ring and a caller's plain class still wins.

  `Button variant="outline"` answers the pointer with its edge alone: the edge turns full gold, nothing fills, and its gold word keeps 4.5:1 or more on the page, every card fill and the raised surface in both themes. The host's `DESIGN.md` says so.

## 0.0.40

### Patch Changes

- `Button` gains `variant="round"`: a glyph on the opaque surface disc with no edge, muted ink that brightens on hover while the fill stays, the raised surface while the popover it opens is showing (`aria-expanded`), and the pill corner at every size. Its sizes are 28px (`sm`), 32px (`md`, `icon`, `swatch`) and 44px (`lg`, the glyph on the large text step). The host's `DESIGN.md` names it. Written `variant="round"` or `size="icon"`, a `Button` must now carry `aria-label` or `aria-labelledby`: the type refuses one with neither.

## 0.0.39

### Patch Changes

- `proseLinkClass({ tone })` in `@cire/ui/button`: the classes for a link set inside a sentence. Inline, so it wraps with its sentence; underlined at rest at a 2px offset; no type size or weight of its own; `Button`'s focus ring; two inks, `accent` (readable gold, the default) and `muted` (the secondary ink, brightening on hover). `@cire/ui` gains a browser test tier (`bun run --cwd cire/ui test:browser`, Chromium), against a stand-in stylesheet that maps cire's two ramps. The host's `DESIGN.md` names it beside `Button`.

## 0.0.38

### Patch Changes

- `@cire/ui/note` is new: `Note`, cire's standing note — `@shared/ui` `Notice`'s accent tone led by a ✦ drawn in the tone's readable gold, with "Note" read in its place, at `Notice`'s sizes (`sm` unless asked). No screen uses it yet: it is placed only where the owner asks for one.

  The host portal's design system (`DESIGN.md` §7) lists the part.

## 0.0.37

### Patch Changes

- Cire's cards, small-caps labels and disclosures now come from three `@cire/ui` parts in all four apps. Twenty-eight hand-drawn cards take a padding step, a fill and a tone from `cardClass`; the portal's filter bars and add forms share one class. Sixty hand-written labels and `CardEyebrow`'s eleven calls render `Eyebrow`, at one letter-spacing (0.16em) in the readable gold, or the secondary ink where they were the dim gold; the marketing site's own eyebrow rule goes. The seven hand-written `<details>` render `Disclosure`: change history, the import guide and its tips, the invite builder's two field disclosures and "Arrange tables" in the host portal, the guest FAQ and the marketing FAQ. The host and guest stylesheets drop their `details-in` keyframe. `CardEyebrow` is removed from `@cire/ui`.

  Changes a reader will see: labels move to the one letter-spacing and the readable gold; the getting-started guide loses its gradient for the accent rule; the import tips lose their gold tint; disclosures take the sunk fill and a turning marker; the FAQs' `+` takes the question's size; the marketing FAQ's question takes the site's focus ring. The getting-started steps now wrap inside their tiles rather than running over the next one.

## 0.0.36

### Patch Changes

- `@cire/ui/eyebrow` is new: `Eyebrow` and `eyebrowClass`, the small-caps label that leads a section, a card or a group of fields, at one size and one letter-spacing (0.16em) in two tones — `accent` in readable gold, the default, and `muted` in the secondary ink. It sets no weight, so on a guest's invite it follows the couple's body weight. `as` renders it as `p`, `span`, `h2`, `h3`, `legend` or `dt`. No screen uses it yet; the apps' hand-written labels move onto it in a later change.

  The host portal's design system (`DESIGN.md` §7) lists the part.

## 0.0.35

### Patch Changes

- `@cire/ui/disclosure` is new: `Disclosure`, a native `<details>` with a summary row, a marker that turns as it opens, and the opening fade, in two tones. `card` (the default) takes Card's box with the well fill and a leading `›` that turns a quarter; `nested` gives one set inside another box the small corner. `rule` draws a hairline under the row and a trailing `+` that turns into ×, for an FAQ. The marker is the readable gold and turns only with its own disclosure. The body fades in as it opens and closes at once, and does not fade for a reader who asked for less motion. `open`, `onToggle` and `onSummaryClick` cover a disclosure that opens itself and one that counts the reader's touch. `@cire/ui/card` gains `cardBoxClass`, a card's box without its padding. No screen uses the part yet; the apps' hand-written disclosures move onto it in a later change.

  The host portal's design system (`DESIGN.md` §4 and §7) describes the part, and the host's browser tests check its fade, turns, ink and insets.

## 0.0.34

### Patch Changes

- `Card` and `cardClass` take a padding step, a fill and a `danger` tone, so a card that needs more room or no ground can ask for one instead of being drawn by hand.

  - `padding`: `sm` (16px), `md` (20px, the default), `lg` (24px) and `xl` (32px).
  - `fill`: `wash` (the surface at 30%, the default), `well` (the sunk surface), `opaque` (the surface) and `none`.
  - `tone`: `default`, `accent` and `danger`, which changes the border alone.

  Called with no options, both draw the card they drew before, so no screen changes here. `interactive` stays on `cardClass` alone and goes only with the wash fill and a tone other than `danger`; the type refuses the rest. The interactive card's fallback duration, used only where an app declares no motion ladder, is 100ms like every other part's.

  The dietary pills and `Reveal` take their durations from the app's motion ladder (`--dur-fast` for a pill's colours, `--dur-base` for a block opening) instead of a fixed 200ms, so both follow the shorter ladder under a mouse or trackpad. A pill fades only its colours.

  The host portal's design system (`DESIGN.md` §7) describes the new options.

## 0.0.33

### Patch Changes

- `Card` takes the large corner. `CARD_BASE` swaps `base:rounded-ui-sm` for `base:rounded-ui-lg`, so cire's cards draw at the 16px card role once each app maps `--ui-radius-lg` to it. Until then an app's `lg` is 6px and its cards keep a small corner. Each card class string still carries exactly one `base:`-prefixed corner, so a caller's plain `rounded-*` still wins. An interactive card and `CardCta` fade only the text, background, border and underline colours, over the app's `--dur-fast` (200ms for an interactive card and 100ms for `CardCta` in an app that sets none), so a focused card's ring shows the moment focus lands rather than fading in; `CardCta`'s arrow nudges over `--dur-base` (200ms in an app that sets none). The exports are unchanged.

## 0.0.32

### Patch Changes

- `Button`'s corner now comes from a role each app sets, ready for pill actions, and its labels are no longer uppercased. The corner leaves the shared base and is chosen once per variant and size: every action variant takes `rounded-ui-control`; `chip` takes `rounded-ui-pill`, so it stays round beside the event sheet's round close button whatever an app maps `control` to; `tile`, `field` and the `swatch` size take `rounded-ui-field`. Each class string carries exactly one corner, `base:`-prefixed, so a caller's plain `rounded-*` still wins. The boxed sizes drop `uppercase` and wide tracking for a medium weight at normal tracking, and the `sm`, `md` and `lg` side padding widens a step so the round ends sit balanced. A hover now fades only the text, background, border and underline colours, over the app's `--dur-fast` (100ms in an app that sets none), so the focus ring shows the moment focus lands rather than fading in. The exports are unchanged. Until each app maps `--ui-radius-control` to a pill, its buttons keep their current corner. Labels show as each call site spells them, with no uppercase transform; call sites that still write Title Case, such as "Event Details", keep it until their text is rewritten. In `@cire/invites`, the event card's browser test now measures the wrapped action row on a 320px phone, and the two-column desktop card at 1280px, where the labels sit side by side.

## 0.0.31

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

## 0.0.30

### Patch Changes

- Move `solid-js` from 1.9.15 to 1.9.18. The module shell test's stand-in for
  the organiser app now writes the module and its sub in one batch, as the app's
  single route write does. Unbatched, the shell briefly rendered the new module
  on the old sub, and with 1.9.18's `lazy()` keeping the builder loaded that
  stop mounted it synchronously.

## 0.0.29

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

## 0.0.28

### Patch Changes

- The host and vendor privacy pages on cire's marketing site name Cloudflare as the provider that holds rate-limit state. The privacy summary, the host, vendor and guest notices say where Cloudflare keeps the data: the databases, which hold sign-in sessions too, have their primary in Oceania, with read-only copies in other regions Cloudflare chooses; uploaded files are stored in Eastern North America (the summary, the host notice, and the guest notice for the spreadsheets hosts upload); rate limits are counted wherever a request arrives. The privacy summary and the host notice say copies of images are cached where they are viewed, for up to a year (link thumbnails 30 days), and the host notice says removing a file or deleting a wedding leaves cached copies that can still be served until they expire. The host notice adds that the portal's live updates run on a server placed near the first request for each wedding. The guest notice gives Oceania as its primary region, as the database's primary is, and names no city. A comment in cire-api and the end-to-end suite's comments and environment test name the coordination store, and the suite's sign-up retry flow waits for the refused send before it counts it.

## 0.0.27

### Patch Changes

- Guests can have an email address, each tagged with who supplied it and the consent behind it, and stored trimmed, lower-cased and in printable ASCII only, so one mailbox has one stored form. On the invite, the member a household says is answering can add, change or remove their own address after ticking a consent box, and the save button says what is missing until both are there; removing or replacing an address the hosts added puts it on the wedding's suppression list, which only that seat can clear, while removing an address the guest typed themselves withdraws it for that seat alone, and the hosts are warned before they put it back there. In the organiser portal, owners and editors add or change addresses in the guest editor or a spreadsheet's optional `Guest Email` column, and applying such a change asks them to confirm each guest agreed and to pass on the guest privacy notice; an apply whose addresses, or the guests' withdrawals among them, differ from what its preview showed is refused for a fresh preview. A host cannot change an address a guest gave themselves, only remove it; a spreadsheet or revert never touches one, and a revert never restores an address a guest withdrew. The guest list shows each address, who added it and any opt-out. Migration `20261026144244_guest_emails` adds the columns and the `email_suppressions` table, which the yearly guest-data sweep and the wedding purge delete with the rest. Both privacy notices describe the new data. No email is sent yet. cire/infra's tests rerun when `@cire/guest-email` changes, as they do for cire-api's other workspace sources.

## 0.0.26

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.0.25

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.0.24

### Patch Changes

- Dev dependency update: happy-dom 21.0.4, clearing a high advisory in its earlier release.

## 0.0.23

### Patch Changes

- The event sheet gains a frosted bar that stays put while the panel scrolls under it, keeps its "Give RSVP →" / "← See details" badge, and the guest site's footer prints its build's version.

  - `@cire/invites`: the top of the event sheet is a bar holding the event's name, the badge to the other panel and the close button. It stays at the top of the sheet while the details or the form scroll underneath it, frosted so the content shows through as it passes. The event's name is always shown whole: a long one wraps between its words onto more lines, a size smaller on a phone narrower than 380px, and the bar grows to hold it, and a control reached by Shift+Tab is never left hidden under the bar, however tall it gets.
  - `@cire/invites`: the badge reads "Give RSVP →" on the details ("View your RSVP →" past the deadline for a household that has replied) and "← See details" on the form, as before the two-segment switch, which is gone. During a swipe its words move through it with the finger like a ticker, the old ones leaving by one side as the new come in from the other, rather than changing once the panels land, and it keeps one width throughout.
  - `@cire/invites`: the panels lose their own "Details" and "Respond" headings; each panel now starts with its first content. Screen readers still hear "Details, Mehndi" or "Respond, Mehndi" as the sheet's name, and on every switch.
  - `@cire/invites`: a swipe draws the arriving panel where it will rest, under the bar, at its full height, so the RSVP form's Save bar no longer lands past the sheet's bottom edge.
  - `@cire/invites`: while the sheet is open, a drag that reaches the end of its scroll no longer rubber-bands or scrolls the invite behind it, and iOS no longer flashes grey over the sheet on a tap.
  - `@cire/invites`: the footer prints "Version" and the first seven characters of the commit the site was built from, on its own line under Privacy Notice, Terms and Privacy Choices, or "Version local" for a build with none.
  - `@cire/ui`: `Button`'s `chip` variant is back, for a control in a sheet's own chrome: a pill on the surface fill in accent ink.
  - `@tools/e2e`: the `cire-rsvp` flow starts its swipes on the panels' content, drags on the sheet's bar, checks that a sideways flick on the bar's title leaves the details on screen, that the bar stays put while the details scroll 200px under it, that the badge shows part of each of its words side by side under a held swipe, and that the footer reads "Version local", with screenshots of the scrolled bar, the mid-swipe and the footer at 390 and 320px. `cire-rsvp-partial-after-deadline` opens the reply through "View your RSVP".

## 0.0.22

### Patch Changes

- The event sheet keeps the page still behind it, and moves between its panels with a switch that follows the finger.

  - `@cire/invites`: the event sheet now locks the page behind it on the root element, so a wheel or a touch on the sheet's chrome or backdrop no longer scrolls the invite underneath. A page showing a classic scrollbar keeps its width while the sheet is open, and a page showing none (a short invite, a phone) is left as wide as it was.
  - `@cire/invites`: after a swipe or a tap between the details and the RSVP form, the arriving panel's heading no longer shows a focus ring that reads as "selected"; a key press still shows it. A drag no longer carries a text selection across the sheet.
  - `@cire/invites`: the badge beside the close button is now a two-segment switch, Details and Respond ("Your RSVP" past the deadline), with the panel on screen filled gold. Its gold pill slides with a swipe and the words change ink as it crosses them, instead of the label flashing to new text once the panels land.
  - `@cire/invites`: tapping "Add to calendar" no longer opens the menu with Google Calendar already filled gold, as if chosen. A tap or click opens it on the menu itself; an item fills gold under the pointer, while a finger presses it, or when the keyboard reaches it, and opening the menu by keyboard still lands on the first item.
  - `@cire/invites`: "Open in maps" offers Google Maps, Apple Maps and Waze. An organiser's own maps link takes the place of the app it belongs to (for Google Maps, a link from `google.com` or one of a fixed list of Google's country domains, or a `goo.gl` or `g.page` share link), or comes first as "Venue map" when it is from another site; when it is the only place to go, the row keeps its plain link.
  - `@cire/ui`: `Button` loses its `chip` variant, which nothing uses any more.
  - `@tools/e2e`: the `cire-rsvp` flow names the switch's segments, checks that the page behind the sheet had room to scroll, that a drag on the sheet's chrome or backdrop leaves it where it was, and that the switch stands part-way under a held swipe, and writes a mid-swipe screenshot. `cire-rsvp-partial-after-deadline` opens the reply from the "Your RSVP" segment.

## 0.0.21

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

## 0.0.20

### Patch Changes

- Build with vite 8.3.3 (range `^8.3.3`), which clears the advisory on vite 8.2.0
  through 8.2.3.

## 0.0.19

### Patch Changes

- cireweddings.com/privacy is a common privacy page that links to three notices,
  each its own page: `/privacy/hosts`, `/privacy/guests` and `/privacy/vendors`.
  The guests' notice is the guest site's own, from one shared source.

  `@cire/ui`: the guest privacy notice is one Astro component,
  `guest-privacy-notice.astro`, with a `level` prop for its heading levels and a
  `choices` slot for the guest site's privacy-choices button. The consent
  categories and vendor registry it is built from move here
  (`consent-categories`, `consent-vendors`), with the registry's shape tests.
  The notice now defines "the site" in its first paragraph, says a host may also
  record a plus-one's RSVP and dietary requirements with the host's confirmation
  stored, and is dated 2026-10-20. `@shared/legal` becomes a dependency.

  `@cire/landing`: `/privacy` introduces Cire's privacy stance, drawn from the
  notices, and who to contact. `/privacy/hosts` is the couples' and organisers'
  notice, `/privacy/vendors` a new notice for wedding suppliers holding the
  vendor parts of it, and `/privacy/guests` the shared guest notice. A row of
  plain links (`PrivacyNav.astro`) crosses all four pages and marks the current
  one with `aria-current="page"`; no JavaScript. Legal pages draw `h3` as the
  guest site does.

  `@cire/invites`: `/privacy` renders the shared notice with its
  privacy-choices button; the consent framework imports the registry from
  `@cire/ui`.

  `@cire/api`: comments name the notices' new paths.

  `@tools/e2e`: the stack boots cire landing on port 4323, and the
  `cire-privacy-pages` flow follows the row of links through the four pages,
  compares the guests' notice with the guest site's, and screenshots each page
  at 390 and 1280 px.

## 0.0.18

### Patch Changes

- Move between an event's details and its RSVP form with one matching badge, or a swipe.

  - `@cire/invites`: the event sheet's way between its two panels moves into the sheet's chrome, beside the close button. It is a pill reading "Give RSVP →" on the details ("View your RSVP →" past the deadline for a household with a reply on file) and "← See details" on the form. It replaces the details' call-to-action button and the form's text link. On a touch screen the panel follows a sideways drag toward the other one: it carries on past three tenths of the width or after a flick, and springs back otherwise. Vertical scroll, a drag in a text field and a drag on the dietary chips stay theirs. A double tap on the badge neither goes straight back nor closes the sheet.
  - `@cire/ui`: `Button` gains a `chip` variant, a control in a sheet's chrome.
  - `@tools/e2e`: the `cire-rsvp` flow opens the ceremony's details on a phone and checks four things: that a vertical drag scrolls, that a short drag springs back, that swipes go to the form and back, and that the badge returns with the unsaved answer intact before it saves. It writes screenshots of both panels.

## 0.0.17

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.0.16

### Patch Changes

- Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.0.15

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.0.14

### Patch Changes

- Refresh the eligible Effect 4.0.3, Vitest 5.0.3, and Three.js versions used by Cire.
  Enforce strict plus-one request decoding with the stable Effect Schema API.

## 0.0.13

### Patch Changes

- A hero with no couple title now holds "You're Invited" and "Welcome back to your invite" in one grid cell from its first paint, with the one not shown hidden from sight and from screen readers, so turning to the welcome-back title changes only which string is painted. A first visit's title-less hero is up to one line taller. On the RSVP sheet and the landing page's demo sheet, the dietary picker's pills now wrap into rows from the `md:` breakpoint instead of scrolling sideways; the sheet keeps its 480px width and phones keep the sideways track. `DietaryPresets` takes `wrap="md"` for that.

## 0.0.12

### Patch Changes

- Show dietary requirements the page build does not know yet. The vocabulary grows on the server first, and an open page keeps the build it loaded with, so a saved answer can carry a key that build lacks. `presetLabel(key)` in `@cire/dietary` labels such a key from its own words (`no_pork` reads "No pork"), and `presetLabels` and `formatDietaryCell` now list it after the known ones instead of dropping it. The organiser's RSVP table, search and picker summary show it, so a row whose only answer is such a key no longer reads "--". The guest sheet shows it as a checked pill the guest can untick.

  The privacy-choices dialog's withdrawal sentence now reads "Turning something off takes effect at once; the page may reload. Data already sent can't be recalled."

## 0.0.11

### Patch Changes

- Keep a dietary preset key the page does not know through an edit, and let a claim response without the dietary fields open the invite.

  `DietaryPresets` rebuilt its selection from the vocabulary it shipped with, so ticking or unticking any pill dropped a key the server had added since the page was built, and the next save stored the shorter answer under fresh consent. It now hands such keys back after the ones it knows. Its props take a key type (`DietaryPresetsProps<K extends string = DietaryPreset>`), so a caller whose selection may hold unknown keys can say so. Existing callers are unchanged.

  The guest site's claim guard rejected any RSVP row that lacked `dietaryPresets` or `dietaryConsentCurrent`, and both callers read a rejection as "no session". It now checks each field only when present: absence reads as no presets and a consent box that opens unticked, and a present field of the wrong type still fails. `RsvpSummary` types both as optional, and the preset keys as strings.

  The RSVP sheet now checks the rows a successful save returns with the same row check, instead of casting them. A save whose rows fail it is still confirmed, and the page keeps the answers it already had.

## 0.0.10

### Patch Changes

- Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner. In
  `@tools/pr-metrics` the default repository and the test fixtures' owner login
  now use the new name, so the same-repository check matches what the GitHub API
  returns.

## 0.0.9

### Patch Changes

- Point code comments at the wiki's new layout: one folder per product and
  `shared/` for what applies to all of them. Cire's pages now live in
  `wiki/cire/`, so `wiki/systems/cire-auth.md` now reads
  `wiki/cire/cire-auth.md`, and the session-metrics page moved to
  `wiki/conventions/`. Comments only; no behaviour changes.

## 0.0.8

### Patch Changes

- Stop a dietary pill from sliding the RSVP sheet sideways, and open the "Anything else" field on a transition.

  Each preset pill hides a real checkbox behind `sr-only`, which is `position: absolute`. The pill itself was not positioned, so that input resolved against the nearest positioned ancestor — the `<dialog>`, outside the pill track. It therefore did not travel with the track's sideways scroll, and clicking a pill after scrolling asked the browser to bring focus to a box it believed sat hundreds of pixels outside the sheet. The browser obliged by scrolling the dialog. Measured before the fix: `dialog.scrollLeft` 0 → 1213 at 1024px and 0 → 1182 at 414px, and it never came back.

  Each pill is now `position: relative`, so the input sits where it looks like it sits. The close chip on both sheets gains an explicit `z-index`, because sixteen positioned pills otherwise paint over a chip that was relying on tree order alone.

  `@cire/ui/reveal` is new: a block that opens to its own height on a `grid-template-rows` transition and closes at once. The guest RSVP sheet and the landing demo use it for the "Anything else" field, so ticking "Other" no longer shoves the rest of the form down between two frames. A reply that already carries dietary prose opens with the field at full height and no animation.

## 0.0.7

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

## 0.0.6

### Patch Changes

- `UsernameInput` stops passing a `base:` utility to `Input`, and `@tools/oxlint-house` gains the rule that found it

  `base:flex-1` on a component whose own defaults are also `base:` is a tie, not
  an override, and a tie resolves by Tailwind's stylesheet order rather than by
  anything at the call site.

  `house/no-base-variant-at-call-site` reports it at `error`. It resolves the
  component through its import and only reports what is ours (`@shared/ui`, `@osn/auth-ui`,
  `@cire/ui`, or a relative path), because a wrapper passing `base:` down to a
  Kobalte primitive is not a tie at all — Kobalte sets no `base:` defaults, so the
  wrapper is declaring the zero-specificity default its own consumer overrides.

## 0.0.5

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

## 0.0.4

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

## 0.0.3

### Patch Changes

- Follow the `@osn/ui` split and the `--osn-*` → `--ui-*` token rename.

  `@cire/ui` and the four cire surfaces import the primitives from `@shared/ui`
  now, and each app's contract block maps its palette onto `--ui-*` instead of
  `--osn-*`. `@cire/ui` keeps its own identity unchanged — it is cire's house
  style (gold primary, 4px corners), which is one product's chrome and belongs
  to that product.

## 0.0.2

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

## 0.0.1

### Patch Changes

- The guest site's call to action becomes a `@cire/ui` variant

  `Button` gains a `cta` variant and an `lg` size, and eight raw `<button>`
  elements across `cire/invites` and `cire/landing` become it — the claim-code
  submit on both invite designs, the gift-registry reserve and payment actions,
  the consent banner's accept, and the marketing demo's three.

  `cta` is outline at rest and primary on hover, which is not a second `outline`.
  An invite is restrained enough that a solid gold fill at rest would be the
  loudest thing on a page whose job is a photograph and a date, so its primary
  action is drawn as an outline and promotes on hover. A dashboard has the
  opposite problem, so in the portals `primary` is filled from the start. Both
  products need both.

  `Button` also gains a focus ring of its own, from `--ui-focus`. A library
  component cannot assume its host declares a blanket `:focus-visible` rule: the
  two portals and `cire/invites` do, `cire/landing` does not, and each converted
  call site had written one out by hand. The values match what the portals' global
  rule already draws, so nothing moves there.

  One button deliberately stays raw, with the reason in the code. `RsvpModal`'s
  submit marks its _confirmed_ state with `aria-disabled` — a control that has
  already done its job — and `Button` fades anything carrying that attribute, on
  the reading that it marks a control someone cannot press and should be told why.
  The one state that must look most alive is exactly the one the shared variant
  would grey out.

  A browser test in `cire/invites` now checks the whole four-link chain as a
  painted colour rather than a string: the component's `base:bg-ui-accent`, the
  contract's alias, this app's mapping, and the gold itself — three of which live
  in files the component never mentions. It also asserts that overriding
  `--color-gold` on `<html>` repaints the button, which is the runtime-palette
  join every wedding's invite depends on.
