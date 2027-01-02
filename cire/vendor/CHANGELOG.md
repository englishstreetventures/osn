# @cire/vendor

## 0.12.14

### Patch Changes

- Updated dependencies [54917ce]
  - @shared/ui@0.31.11
  - @cire/ui@0.21.11

## 0.12.13

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @cire/ui@0.21.10
  - @shared/rp-auth@0.3.9
  - @shared/toast@0.4.5
  - @shared/ui@0.31.10

## 0.12.12

### Patch Changes

- Updated dependencies [a1a93f8]
  - @cire/ui@0.21.9

## 0.12.11

### Patch Changes

- Updated dependencies [ebf7bb2]
  - @cire/ui@0.21.8

## 0.12.10

### Patch Changes

- Updated dependencies [e4a2fc0]
  - @cire/dietary@0.3.2
  - @cire/places@0.3.0
  - @cire/ui@0.21.7

## 0.12.9

### Patch Changes

- ea2e5d3: Cire spells the sign-in account "Musubi" throughout. The organiser and vendor portals, the invitation, the hosts' privacy notice, the email stop pages and cire-api's error messages no longer say "OSN" or "musubi". The account-email notice on the invitation keeps its words.
- Updated dependencies [ea2e5d3]
  - @cire/ui@0.21.6

## 0.12.8

### Patch Changes

- Updated dependencies [0a38e98]
  - @shared/rp-auth@0.3.8
  - @cire/ui@0.21.5

## 0.12.7

### Patch Changes

- Updated dependencies [803c518]
  - @shared/ui@0.31.9
  - @cire/ui@0.21.4

## 0.12.6

### Patch Changes

- 70d420e: Mutation runs can mutate a component's markup: Stryker's switches no longer make Solid create a memo where a part reads the prop.

## 0.12.5

### Patch Changes

- Updated dependencies [29f3a9b]
  - @cire/ui@0.21.3

## 0.12.4

### Patch Changes

- 278fa4e: The empty ring on the vendor portal's Clear pick is drawn in the colour of the host portal's ring for a guest with no reply.
- Updated dependencies [278fa4e]
  - @cire/ui@0.21.2

## 0.12.3

### Patch Changes

- Updated dependencies [b27eb5c]
- Updated dependencies [b27eb5c]
  - @cire/ui@0.21.1
  - @shared/ui@0.31.8

## 0.12.2

### Patch Changes

- Updated dependencies [b996d41]
  - @cire/ui@0.21.0

## 0.12.1

### Patch Changes

- 9badc4c: A money gift charges the amount the guest typed, in every currency. A currency's decimals come from one table in `@cire/places/amount`, not from the browser, which gave the forint, the rupiah and others none in some versions and charged a hundredth of the gift. The guest site sends the text as typed and the API reads it with the same function, sends Stripe the figure Stripe expects for the króna, the Ugandan shilling and the ariary, and records a refund in the gift's own units, never as more than the gift. The amounts on offer, the least and the most suit the size of the currency. Budgets and quotes read the same table, and a budget total goes up to 9,000,000,000,000 minor units.
- Updated dependencies [9badc4c]
  - @cire/places@0.3.0

## 0.12.0

### Minor Changes

- cbeec11: Every Cire site draws the designer's final monogram and lettering in place of the ones traced from the brand sheet: the host and vendor top bars, the landing nav, every browser tab icon and the invite site's touch icons.

  The component lab has a `cire/Brand` page with the marks, the tab icon and each site's colours.

### Patch Changes

- Updated dependencies [cbeec11]
  - @cire/ui@0.20.0

## 0.11.20

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @cire/ui@0.19.1
  - @shared/rp-auth@0.3.7
  - @shared/ui@0.31.7

## 0.11.19

### Patch Changes

- Updated dependencies [3be4a10]
  - @cire/ui@0.19.0

## 0.11.18

### Patch Changes

- Updated dependencies [5d77b91]
  - @cire/ui@0.18.3

## 0.11.17

### Patch Changes

- c209887: A window resized as a view switches no longer leaves the page still for four seconds. Chromium can stop a view transition before its first frame when the window's size changes beside it. The seating views, the portals' theme fade and the invite builder's wave now skip a transition that shows no frame half a second after its change. Back, Forward and a changed address now move between Seating's List and Floor with the same motion as a press on the tab.
- Updated dependencies [c209887]
  - @cire/ui@0.18.2

## 0.11.16

### Patch Changes

- 0742c8e: The guest site, the vendor portal and `@cire/ui` read time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, and neither site ships the Temporal polyfill. An event whose end time cannot be read keeps its "Add to calendar" menu, with the end on the start, and a vendor's billing screen leaves out a date it cannot read. With no end date to show, a trial or a cancelled subscription words its next step without one.
- Updated dependencies [0742c8e]
  - @cire/ui@0.18.1

## 0.11.15

### Patch Changes

- 99f0fac: The vendor portal draws what is on its way as an outline, not as loading words: the list of organisations, a listing, its calendar, its billing, the enquiries inbox and the session check before them. A quick load draws nothing at all.

## 0.11.14

### Patch Changes

- 03bae99: Reply circles: Maybe, Sent and Tentative are a bronze that reads at a glance, and every filled circle has the same thin edge. The tick and the question mark sit in the middle of their circles. Sent and Opened are a closed and an open envelope. On the seating chart the Maybe, Declined and withdrawn chairs have a ring that shows on both floors, and a Tentative day on a vendor's calendar has a bronze tint.
- Updated dependencies [03bae99]
  - @cire/ui@0.18.0

## 0.11.13

### Patch Changes

- d2bee53: An enquiry's messages on their way are drawn as hollow message bubbles in both portals, unseen for the first 300ms, in place of the words "Loading messages…". A screen reader still finds the status. An empty thread read again keeps "No messages yet" on screen, and the vendor portal takes a failed read's alert down while it reads again. `@cire/ui` gains `LateIn`, `late-in.css` and `lib/one-wait`, which the host portal held.

  A vendor with no conversation to reply in reads "No messages yet" once, not twice. The quote note's guidance sits under its box, where a phone does not cut it. The host's "Pick an enquiry" panel is the shared `EmptyState`.

- Updated dependencies [d2bee53]
  - @cire/ui@0.17.3

## 0.11.12

### Patch Changes

- Updated dependencies [e6d806f]
  - @shared/ui@0.31.7
  - @cire/ui@0.17.2

## 0.11.11

### Patch Changes

- Updated dependencies [26a64c5]
  - @shared/ui@0.31.6
  - @cire/ui@0.17.1

## 0.11.10

### Patch Changes

- Updated dependencies [c0655ac]
- Updated dependencies [c0655ac]
  - @cire/ui@0.17.0
  - @shared/ui@0.31.5

## 0.11.9

### Patch Changes

- Updated dependencies [7de8190]
  - @shared/rp-auth@0.3.6
  - @cire/ui@0.16.1

## 0.11.8

### Patch Changes

- 1b76240: When the connection drops while a vendor claims a listing, the claim page says it couldn't tell whether the claim went through and links to their listings.

## 0.11.7

### Patch Changes

- Updated dependencies [951d5ec]
  - @cire/ui@0.16.0

## 0.11.6

### Patch Changes

- Updated dependencies [c9d6fcc]
  - @cire/ui@0.15.0

## 0.11.5

### Patch Changes

- Updated dependencies [5adb35c]
  - @cire/ui@0.14.4

## 0.11.4

### Patch Changes

- Updated dependencies [17bd64c]
  - @cire/ui@0.14.3

## 0.11.3

### Patch Changes

- Updated dependencies [5735858]
  - @cire/ui@0.14.2

## 0.11.2

### Patch Changes

- 9a59724: Every cire page takes its text size from the browser's own setting, and its layouts follow: at up to twice the default size, on a screen 320 px wide or more, buttons and fields stay on the screen and names stay readable. On a phone with enlarged text the host portal's top bar keeps the wedding's name, Preview and the account menu, and Search is in the More menu. The invite editor's save bar stands on the phone's tab bar, so its explanation is in view. The marketing page's journey tabs wrap onto a new row.
- Updated dependencies [9a59724]
  - @cire/theme@0.3.20
  - @cire/ui@0.14.1

## 0.11.1

### Patch Changes

- Updated dependencies [4e8dda3]
  - @shared/toast@0.4.4

## 0.11.0

### Minor Changes

- 5d624f4: Anyone in a vendor's organisation can read a couple's enquiry, answer it and send a quote under their own name; only its admins can claim a listing or change it. An enquiry to a listing an organisation owns opens a conversation as it is sent, unless the organisation's plan sends enquiries by email. One the messaging service does not take is kept for a daily run to deliver.

  While a couple's first message waits, a line stands in place of the reply box: it says that we have emailed the message and they can write again once the vendor joins, when an email to an unclaimed listing went, and otherwise that the message has not reached the vendor yet. A vendor reads when an enquiry is still opening or goes out by email. The couple see the name of whoever writes for the vendor, and colleagues see each other's names; someone on the reader's own side with no name shows as "Your co-host" or "A colleague".

  A message sent again after a failure is kept once, and a quote replaces only the price its sender had seen. A message holds up to 8,000 characters. When the person who started a conversation deletes their account before anyone else has written in it, both sides see that it has ended.

  The claim page says what failed when a claim does not go through or the invite cannot be opened, and keeps the invite so it can be tried again. The email about a new enquiry to a listing an organisation owns links to the vendor's Enquiries page. The hosts' and vendors' privacy notices say who at a vendor sees and answers an enquiry.

### Patch Changes

- Updated dependencies [5d624f4]
  - @cire/ui@0.14.0

## 0.10.6

### Patch Changes

- a8ad9e8: An app is on for one profile, not for a whole account. osn-api keeps one record for each profile and app, `profile_apps`, and a migration fills it from the consents and app enrolments people already have. `GET /authorize` signs a person in as the one profile that has the app on. It shows the profile picker when several have it on, and for one of our own apps when none does and the account has more than one profile; `prompt=none` then answers `account_selection_required`. `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, and the sign-in page says what the app will know for none, one, and two or more. Connected apps in Musubi lists each profile's apps, shows the profile's handle, whole and on a line of its own, on an app two profiles have on, names each Revoke by its app and profile, and revokes an app for that profile alone: `DELETE /oidc/connections/:clientId` now needs `profileId`. The data export gains `profile_apps`, and its `oidc_consents` keeps only the consents no profile has an app record for.

  A person signs in to Cire as their account's main profile, with no picker. Cire's co-host search suggests main profiles, and adding a co-host by the handle of another profile answers that no such handle exists. Where a page sent a person to another of their profiles for a seat, it now asks them to write to us, says what for, and that it comes before they remove their data. When the list of weddings a host can open fails to load, Remove my Cire data says so and offers it again. The vendor portal sends a person with no organisation to Musubi's Organisations page and says to create one as their main profile. When an operator's replay after a database restore deletes a profile again, Cire hears of that profile and no other.

## 0.10.5

### Patch Changes

- Updated dependencies [8bdc74e]
- Updated dependencies [8bdc74e]
  - @cire/theme@0.3.19
  - @shared/design-tokens@0.14.1
  - @cire/ui@0.13.4
  - @shared/ui@0.31.4

## 0.10.4

### Patch Changes

- 15a6fb5: The type check reads jest-dom's matcher types before any test file, so a browser test may sort anywhere without a reference line of its own.

## 0.10.3

### Patch Changes

- Updated dependencies [3f0b660]
  - @cire/ui@0.13.3
  - @cire/dietary@0.3.1

## 0.10.2

### Patch Changes

- Updated dependencies [e4114c0]
  - @cire/ui@0.13.2

## 0.10.1

### Patch Changes

- Updated dependencies [0b26b91]
  - @cire/ui@0.13.1

## 0.10.0

### Minor Changes

- 59e9ab9: Every Cire site shows the whole monogram, crest and all, in the browser tab, and the host and vendor portals have a favicon for the first time. `bun run --cwd cire/invites favicon` writes all four `favicon.svg` files from `@cire/ui/brand/monogram.svg`, and each portal's is cached for a day. `@cire/ui/brand/monogram-small.svg` is gone.

### Patch Changes

- Updated dependencies [59e9ab9]
  - @cire/ui@0.13.0

## 0.9.0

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

## 0.8.0

### Minor Changes

- c2b3ae5: A couple can send a vendor the facts they need with an enquiry: the dates of any of their events, the events' names, the area and a guest number. Nothing is chosen for them, and the composer shows exactly what the vendor will get before Send. The vendor reads it in the inbox row, on the enquiry and in the enquiry email, as it was when it was sent; a detail left out is not mentioned. The portal never adds an event's venue, address or map link, and stops one typed as the area. A send that finds a co-host has already written to that vendor now says so. The enquiry records which wording the couple saw when they chose to send an event's name. Both privacy notices say what an enquiry sends.

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @cire/dietary@0.3.0
  - @cire/ui@0.12.0

## 0.7.6

### Patch Changes

- Updated dependencies [ac4c88f]
  - @cire/theme@0.3.17

## 0.7.5

### Patch Changes

- Updated dependencies [60a6e09]
  - @cire/ui@0.11.8

## 0.7.4

### Patch Changes

- Updated dependencies [d5ea041]
- Updated dependencies [53e845b]
- Updated dependencies [9e04756]
  - @cire/ui@0.11.7

## 0.7.3

### Patch Changes

- Updated dependencies [9acb191]
  - @shared/rp-auth@0.3.5
  - @cire/ui@0.11.6

## 0.7.2

### Patch Changes

- Updated dependencies [341325e]
  - @shared/design-tokens@0.13.1
  - @cire/theme@0.3.16
  - @cire/ui@0.11.5
  - @shared/ui@0.31.3

## 0.7.1

### Patch Changes

- Updated dependencies [6a0b785]
  - @shared/ui@0.31.3
  - @cire/ui@0.11.4

## 0.7.0

### Minor Changes

- 7722c87: Cire host and vendor portals: the new brand's colours. Dark mode takes the brand sheet's near-black green and its gold. Light mode takes its ivory, with near-black green ink, and gold replaces the greens that acted as accents: attending chairs, picked households, pressed buttons, holder ticks, the run sheet's own-row bar and the focus ring.

### Patch Changes

- Updated dependencies [7722c87]
  - @cire/ui@0.11.3
  - @shared/ui@0.31.2

## 0.6.5

### Patch Changes

- 3d7f92b: Vendor quotes are read and shown in the wedding currency's own minor unit in the organiser and vendor portals: a quote of 50,000 yen is stored as 50,000, not 5,000,000. A vendor's quote names its currency, and cire-api refuses one the couple has since changed. Neither portal takes or prints a quote until it knows the currency. The hosts' and vendors' privacy notices say the vendor sees the wedding's currency.

## 0.6.4

### Patch Changes

- 0f4c2f2: Make StepUpDialog's pairing-code sessionStorage assertion check parsed values rather than raw JSON substrings (which collided with matching digits in `expiresAt`), and give VendorApp's cold-import `beforeAll` hook a 30s timeout on busy CI runners.

## 0.6.3

### Patch Changes

- Updated dependencies [4795c74]
  - @cire/theme@0.3.15

## 0.6.2

### Patch Changes

- @shared/rp-auth@0.3.4
  - @shared/ui@0.31.1
  - @cire/ui@0.11.2

## 0.6.1

### Patch Changes

- a79ea92: A wedding invite paints its first screen from its first response. Each design pack's hero styles are written into the page, and the full stylesheet loads after the hero without holding it up. A guest opening an invite with no envelope downloads about 13.5 KB before the first paint, where that took about 33.7 KB, and that page leaves out the envelope's style, script and button. A new `cire-invite-first-paint` flow holds the stylesheet back in both designs and checks the hero is already painted, and does not move when it arrives. Safari paints that first screen at once too, on an invite with no photo and a short story as on any other, because each page carries a small clear picture, which is what WebKit needs before it paints.
- Updated dependencies [a79ea92]
  - @cire/theme@0.3.14
  - @cire/ui@0.11.1

## 0.6.0

### Minor Changes

- d806f5a: Vendors mark the days they are available, tentative, booked or blocked on a calendar in the vendor portal, and couples see in the directory whether each vendor is free for each of their events. Opening a listing shows the vendor's calendar with the couple's event days marked. Booked and blocked days both reach a couple as Unavailable.

### Patch Changes

- Updated dependencies [d806f5a]
  - @cire/ui@0.11.0

## 0.5.0

### Minor Changes

- 4a6eccf: Cire's new brand replaces the star and the word "Cire". The host and vendor top bars draw the monogram with the "CIRE / WEDDINGS" lettering beside it, and the monogram alone on a phone. The landing nav draws both, and its link is named "Cire Weddings". The favicons on the landing and invite sites are the monogram's C and W. The artwork is three SVG files in `cire/ui/src/brand`, traced from the brand sheet until the vector files replace them. The host and landing pages preload only the font files their first screens draw. The upgrade dialog shows its price in the portal's working face with tabular numerals.

### Patch Changes

- Updated dependencies [4a6eccf]
  - @cire/ui@0.10.0

## 0.4.20

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.
- Updated dependencies [22219bb]
  - @cire/ui@0.9.2
  - @shared/rp-auth@0.3.3

## 0.4.19

### Patch Changes

- 2135816: The host portal's module rail names the plan on each locked row and counts what needs the host on the Guests, Checklist and Vendors rows. The replies, tasks and vendors each come from one shared read, and the replies stay live while the tab is in front. cire-api's `GET …/rsvps` now has its own per-user read limit of sixty a minute, apart from the export allowance. The other cire apps, and `@cire/ui`'s test stylesheet, gain the `--dur-count` motion token.
- Updated dependencies [2135816]
  - @cire/ui@0.9.1

## 0.4.18

### Patch Changes

- 9855965: Seating: arrange the room on the floor. Editors switch the floor to Arrange room to drag, nudge and turn tables and features, add tables (several round tables at once), a dance floor, stage, bar or doors, resize the room, and undo or redo each layout change. Arrange room is offered on any device with a fine pointer or a screen wider than a phone's, whatever the zoom. Several tables arrive in one request and leave in one on undo. Spacing problems show as outlines on the floor and in every status line, the daily arranging limit gets its own words without a reload, and deleting a table asks first in a dialog and keeps a table someone sat at meanwhile. The API gains an all-or-nothing layout batch, feature routes, shaped and placed table creation, bulk table create and empty-table delete routes, an `ifEmpty` table delete, a per-user layout limiter, and a per-wedding daily budget of 20,000 D1 rows for room arranging, refused 409 `layout_budget`. `@cire/db` adds the `seating_layout_budget` table (migration `20261220154621_seating_layout_budget.sql`). `@cire/vendor` takes the same `--lift-ink` and `--floor-flag` tokens, so its ramps stay identical to the host portal's.
- 03403db: The token test checks that the brand ink and wash copies used by the toggle and seating tests match `global.css`, and fails when one drifts.
- Updated dependencies [03403db]
  - @cire/ui@0.9.0

## 0.4.17

### Patch Changes

- Updated dependencies [771bcbd]
- Updated dependencies [9e24c6c]
  - @cire/ui@0.8.0
  - @shared/ui@0.31.1

## 0.4.16

### Patch Changes

- Updated dependencies [8a3ddd1]
  - @shared/ui@0.31.0
  - @cire/ui@0.7.16

## 0.4.15

### Patch Changes

- Updated dependencies [7b60479]
- Updated dependencies [7b60479]
  - @cire/ui@0.7.15
  - @shared/design-tokens@0.13.0
  - @shared/ui@0.30.0

## 0.4.14

### Patch Changes

- Updated dependencies [4a7946e]
  - @cire/ui@0.7.14

## 0.4.13

### Patch Changes

- Updated dependencies [97ef377]
  - @shared/ui@0.30.0
  - @cire/ui@0.7.13

## 0.4.12

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/rp-auth@0.3.2
  - @shared/ui@0.29.2
  - @cire/ui@0.7.12

## 0.4.11

### Patch Changes

- Updated dependencies [cf13059]
  - @cire/ui@0.7.11

## 0.4.10

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @cire/ui@0.7.10
  - @shared/rp-auth@0.3.1
  - @shared/toast@0.4.3
  - @shared/ui@0.29.1

## 0.4.9

### Patch Changes

- 7205ea7: `@shared/ui`'s `DropdownMenu` runs on UI SDK's menu instead of Kobalte's, and keeps both looks, every row kind and `DropdownMenuHandle`. A trigger takes `render` in place of `as`; the menu takes `anchor` (an element, a point or anything with `getBoundingClientRect()`) in place of `getAnchorRect`, and `onOpenChangeComplete`, which runs once a close has finished; `DropdownMenuContent` takes `finalFocus` in place of `onCloseAutoFocus`. `@shared/ui/ui/exit-hold` leaves the exports: UI SDK keeps a closing panel drawn through its exit. A press outside only closes the menu; the page neither locks its scroll nor goes inert, and after a close, focus goes to `finalFocus`, else back to the trigger or what had focus before, unless another control has taken it. Tab is the exception: on a menu with a trigger, focus goes to the trigger and Tab moves on from there. The arrows, Home, End and typeahead pass over disabled rows, and letters no row starts with reach the page. The panel grows from the corner facing its trigger and, where the browser has the Popover API, paints in the top layer, so a dialog does not clip it. A separator is a `div` with `role="separator"`, a label a `span` naming its group, and a link row closes after the link's own click. `@cire/ui`'s message info opens on a right-click at the pointer, loads with the thread, closes when its message is deleted and gives focus back to the message, or once it has gone to the newest message left, else the reply box, else the line standing in for the messages (no messages yet, a failed read, or loading), which hands focus on to a message that arrives; its theme cross-fade drops a press on the page while it runs, ahead of any open menu; and it drops its `@kobalte/core` dependency. Cire's portal menus, musubi's account menu and theme toggle and the lab's stories move to the new props; `cire/vendor` takes UI SDK's layer stylesheet and depends on `@ui-sdk/core`. The token and stylesheet comments describe UI SDK's exit, and the end-to-end suite finds pulse's menu trigger by `aria-haspopup="menu"`.
- 2349974: `@shared/ui`'s `Tabs` runs on UI SDK's tabs instead of Kobalte's, and no package in the monorepo, `@shared/ui` included, depends on `@kobalte/core`. `Tabs` takes `value`, `defaultValue` and `onValueChange`, in place of `onChange`, and `TabsList` takes `aria-label` or `aria-labelledby`; the parts keep their names and looks. The arrow keys, Home and End move and choose, wrapping at the ends, and a disabled tab takes the focus but is never chosen. A tab points `aria-controls` at its panel only while that panel is on the page. In a forced-colours theme the chosen tab is underlined. A disabled tab is dimmed to half and takes no hover fill, and a tab fades only its colour and background, on the fast motion step. A panel that takes focus from the keyboard shows the browser's focus ring, as a tab does. pulse's guest list names its tab row with the modal's title, and the lab's tab stories name theirs. `cire/host` drops the `global.css` rule that cancelled a padding scroll lock, which only Kobalte's lock needed, and it and `cire/vendor` stop scanning `@shared/ui`'s `tabs.tsx` for classes, since neither draws tabs. Every package's test config drops the `@solid-primitives` inline that Kobalte needed under happy-dom, and the tests and comments that named Kobalte name UI SDK.
- Updated dependencies [7205ea7]
- Updated dependencies [2349974]
  - @shared/ui@0.29.0
  - @shared/design-tokens@0.12.7
  - @cire/ui@0.7.9

## 0.4.8

### Patch Changes

- Updated dependencies [e8692e1]
  - @cire/ui@0.7.8

## 0.4.7

### Patch Changes

- be37fc2: A live region holds words only. `@shared/ui`'s `Notice` takes the control its line ends with as `action`, and draws it after the words and outside the live region: with `action` passed, the `alert` role sits on the words, "Error:" included, and not on the box. The action has an element of its own, there whenever `action` is passed, so a control that appears in it while a dialog is open is inert too. The new house lint rule `house/no-control-in-live-region` refuses a control written inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`, Musubi's `<EmptyNote>`): a button, link, field or frame, anything with an `onClick` or a reachable `tabindex`, a component in the same file that draws one, or a `const` that holds one. `@osn/auth-ui`'s `LoadFailed` and `SignIn`, Musubi's failed-load lines, its page error, its deletion screens (the delete page's two Try again buttons included) and its signed-out line, cire/host's save errors, guest-data notice and people limit, and cire/vendor's billing error move their controls out of the region; the toaster and cire/vendor's other billing and claim lines keep theirs, with the reason on the line. Musubi's `EmptyNote` takes the rest of a sentence that holds a link as `after`, on the words' line and outside its `<output>`, as Connections' and Discover's empty notes do. cire/vendor's lint config refuses a dialog import, since its remaining suppressions rest on it rendering none. The lab's `NoticeActions` story passes its actions the same way, and the `musubi-passkey` end-to-end flow reads each line and its control from the notice box, with the control outside the alert. Nothing changes on screen.
- d9cd22e: `@shared/ui`'s `Modal` plays its exit on Escape instead of closing at once: Escape and a backdrop press ask through `onClose`, which `Modal` now calls once per close, and a busy caller that ignores the request keeps the dialog open. A closing `Modal` takes no key or press until its exit ends, and keeps the focus where it was. Under reduced motion a `Modal` still fades in and out, its backdrop with it, but does not rise or sink, and cire's host, guest site and landing leave its panel out of their reduced-motion clamp. A `Modal` opened from closed gives the focus to a descendant marked `autofocus`; More filters opens on From and the guest list on its ×, as they did under `Dialog`. `Modal` decides after every popup inside it has taken its own Escape, gains `afterClose` for a caller that mounts it only while open, and exports `useModalClose()`. A new `@shared/ui/ui/modal-parts` module, free of Kobalte, adds `ModalHeader` (sticky, with the scroll-edge fade in the panel's own fill), `ModalTitle`, `ModalClose` and `ModalFooter`. The `scroll-edge-fade` utility in `@shared/design-tokens` inherits its header's fill under a mask. pulse's guest list and More filters move from `Dialog` onto `Modal`, rising as they open and playing the exit on every close. cire's event sheet, consent preferences, event drawer and image crop dialog play the exit on Escape and on their own close controls, and the dialogs that buzz on a close buzz once. cire's guest site, landing and vendor portal leave the new module out of their CSS. The image crop dialog stays open on Escape while a save runs, and the delete-wedding and unlock-code dialogs clear their field once their exit has ended. More filters' friends-only box is `@shared/ui`'s `Checkbox`. `ModalTitle`, `ModalFooter` and `ModalHeader` share their classes with `Dialog`'s parts. Musubi's band test reads the new fill; the lab gains a `Modal` with a header; the end-to-end suite holds More filters rising and halfway out on Escape. The lab's smoke test renders each headless story in a test of its own, so a slow or failing story is named and no one test carries the time of all of them.
- Updated dependencies [be37fc2]
- Updated dependencies [be37fc2]
- Updated dependencies [d9cd22e]
  - @shared/ui@0.28.0
  - @shared/toast@0.4.2
  - @shared/design-tokens@0.12.6
  - @cire/ui@0.7.7

## 0.4.6

### Patch Changes

- Updated dependencies [29ffbe2]
  - @cire/ui@0.7.6

## 0.4.5

### Patch Changes

- Updated dependencies [50d7fc9]
  - @cire/ui@0.7.5

## 0.4.4

### Patch Changes

- @cire/ui@0.7.4

## 0.4.3

### Patch Changes

- Updated dependencies [841861e]
- Updated dependencies [841861e]
- Updated dependencies [e45c9b2]
  - @cire/ui@0.7.3
  - @shared/ui@0.27.0

## 0.4.2

### Patch Changes

- Updated dependencies [3caca19]
  - @shared/ui@0.26.0
  - @shared/design-tokens@0.12.5
  - @cire/ui@0.7.2
  - @shared/toast@0.4.1

## 0.4.1

### Patch Changes

- Updated dependencies [973346b]
- Updated dependencies [973346b]
  - @shared/design-tokens@0.12.4
  - @shared/ui@0.25.1
  - @cire/ui@0.7.1

## 0.4.0

### Minor Changes

- d2a9e58: On Solid 2 and Kobalte 2.1, with the same markup and behaviour. `@cire/host` draws its icons through a small Solid component over `lucide`'s icon nodes, and its long lists through its own wrapper over `@tanstack/virtual-core`, in place of `lucide-solid` and `@tanstack/solid-virtual`, which have no Solid 2 release. Its non-modal popovers move focus into the panel as they open and back as they close through `createPanelFocus`, since Kobalte 2.1 does that only for modal ones. A reply saved on the RSVP view still reaches the Overview's count, and the invite builder's narrow preview still opens on a design whose wave has not loaded: both flush Solid 2's write before they read it back. `@cire/invites` keeps Solid's unused server-component runtime out of its Worker with a Vite plugin (`stubSolidServerComponents`), and its build fails if that runtime reaches the Worker again; its islands start their browser-only reads in `onSettled`, which the server render never runs. `@cire/landing`'s Astro config keeps every `@cire/*` and `@shared/*` package in Vite's server-render pipeline (`vite.ssr.noExternal`), so its dev server renders the home page. `@cire/vendor`'s enquiry thread shows it is loading while it is read again after a quote, as it did. `@cire/host`'s date picker draws keyboard focus on a day with the portal's own focus ring, PageUp and PageDown move focus to the same day of the next or previous month, the month buttons move the day the grid offers to the keyboard, and those buttons now draw their chevrons.
- d2a9e58: Tests import `render` and the testing-library queries from `@tools/solid-testing` in place of `@solidjs/testing-library`.

### Patch Changes

- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
  - @shared/ui@0.25.0
  - @shared/toast@0.4.0
  - @shared/rp-auth@0.3.0
  - @cire/ui@0.7.0
  - @cire/theme@0.3.13
  - @shared/design-tokens@0.12.3

## 0.3.0

### Minor Changes

- 6928cab: The vendor portal gains a Billing view for each organisation, beside its listing, where an admin subscribes to Cire Vendor Pro through Stripe Checkout or manages an existing subscription through the Stripe customer portal. The view says where Vendor Pro stands (free, trial, active, ending, past due, on hold, ended or given by Cire), offers the plans only where there is nothing to manage, holds a returning customer to the currency they paid in, and after Checkout reads billing again until Stripe confirms the subscription. The listing view leads with one line when a payment has failed. Back from Stripe, the view opens the organisation the vendor's tab sent there. cire-api's billing read now says whether the enquiry gate is enforced, and Checkout and the customer portal now return to the portal's root saying only how the vendor left Stripe, with no organisation in the address.

## 0.2.44

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/design-tokens@0.12.3
  - @shared/rp-auth@0.2.19
  - @shared/toast@0.3.20
  - @shared/ui@0.24.3
  - @cire/theme@0.3.13
  - @cire/ui@0.6.21

## 0.2.43

### Patch Changes

- 5d337e7: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [5d337e7]
  - @cire/ui@0.6.20
  - @cire/theme@0.3.12

## 0.2.42

### Patch Changes

- Updated dependencies [be28952]
  - @cire/ui@0.6.19

## 0.2.41

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @cire/ui@0.6.18
  - @shared/design-tokens@0.12.2
  - @shared/rp-auth@0.2.18
  - @shared/toast@0.3.19
  - @shared/ui@0.24.2
  - @cire/theme@0.3.11

## 0.2.40

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.
- Updated dependencies [7383fc6]
  - @cire/theme@0.3.10
  - @cire/ui@0.6.17

## 0.2.39

### Patch Changes

- The organiser and vendor portals give the warning toast's triangle an amber fill with a dark "!" in the light theme (`--warn-mark`, `--warn-mark-ink`), held to 3:1 on the toast and 4.5:1 for the "!". The guest site's toast contrast test measures the new SVG tone mark: its disc against the toast, and its cut-out, read from pixels, against the disc.

## 0.2.38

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

## 0.2.37

### Patch Changes

- cire's radius test holds the new `--ui-radius-menu-row` role unmapped in all four cire stylesheets, so every cire menu row takes `--ui-radius-sm`, the 6px the test already holds; a stylesheet that mapped it fails there. The host portal's `DESIGN.md` §4 names the role behind its portal menu rows. `pulse-event-rsvp` reads a row of each of pulse's avatar menus at 6px under pulse's own stylesheet.

## 0.2.36

### Patch Changes

- Cut 13 test cases that another vendor portal test already proves, each seen to fail with the source line it guards broken, and make two cases able to fail: the long run of slashes now reaches the login pattern's trailing run, and the haptics switch is pressed twice with the menu's close timer run.

## 0.2.35

### Patch Changes

- The vendor portal's tests now press the Listings and Enquiries tabs inside the whole app and check that each opens its view, keeps it in the address bar, and brings the inbox back rather than the last thread.

## 0.2.34

### Patch Changes

- The four cire stylesheets stop generating `@shared/ui`'s `Dialog` classes, which no cire page draws (cire's dialogs are `Modal`), now that the shared `Dialog` carries a sticky header and a scroll-driven fade.

## 0.2.33

### Patch Changes

- A host can remove their Cire data and keep their Musubi account: "Remove my Cire data" in the portal's account menu. The screen lists each wedding they hold a seat on and what removal does to it, offers each wedding they alone own its download and a way to add another owner, takes an answer for each, sends them to Musubi to confirm it is them, and removes everything at once. cire-api adds `POST /api/organiser/account/removal/preview`, `POST /api/organiser/account/removal/confirmation` and `DELETE /api/organiser/account`, which runs the account erasure with a new `host` scope that keeps vendor listing claims and guest account links, ends the person's organiser sessions, and emails the owners who remain. The account deletion's open action now links the wedding's download page, which offers to add another owner. New counter `cire.account_removal.requests` and owner-notice kind `owner_left`. `@cire/ui` exports the sign-in card's frame, header and title classes beside `signInCardClass`, which the removal's done page uses. The hosts' privacy notice says a host can remove their Cire data themselves from the organiser portal's account menu. The vendor portal's surface test builds the sign-in card's frame, header and title from those classes.

## 0.2.32

### Patch Changes

- In the light theme the chosen glass in every segmented strip, every chosen `glass` pill, and the invite builder's place pill and its chevron on a phone, now wear a 1px ring in readable gold at 80%, so the chosen choice stands 3.6:1 apart from its track instead of about 1.3:1. The ring is a new portal token, `--glass-ring`, which `@cire/ui`'s glass reads with the old hairline as its fallback. The dark theme keeps its hairline at 0.5px and looks the same as before.

## 0.2.31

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

## 0.2.30

### Patch Changes

- Each cire stylesheet maps the contract's new scrim role, `--ui-scrim`, to its deep ground at 72%, so `Modal`'s backdrop paints exactly the colour it painted before `Modal` read the role. A browser case in the host portal and the guest site holds the backdrop to that colour in each theme and palette, and the vendor portal's token test holds the four stylesheets to one line.

## 0.2.29

### Patch Changes

- The host and vendor account-menu browser tests wait for the menu's trigger with `findByRole` after each render instead of reading it at once, so they still find it while a Kobalte menu holds `<body>` `aria-hidden` for a frame. Test files only; nothing ships.

## 0.2.28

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

## 0.2.27

### Patch Changes

- A theme chosen in a portal's account menu cross-fades the whole page through a view transition, on the app's `--dur-slow` and `--ease-in-out`, instead of flipping in one frame. `@cire/ui`'s `setThemePreference` takes `{ fade: true }` for this, and the account menu is the only caller that passes it. The open menu fades with the page and stays open: a press made during the fade lands on the page's snapshot, so `createPreferences` drops a `pointerdown` on `<html>` until the fade ends rather than letting the menu read it as a press outside; the press has to be made again. A second choice or a resize mid-fade skips it without an unhandled rejection. Under reduced motion, and in a browser without `document.startViewTransition`, the theme changes at once. The command palette's theme row, a theme set at boot, and one set by the OS while on "system" still change at once.

## 0.2.26

### Patch Changes

- The glass in every segmented strip glides to the chosen choice instead of bouncing past it. Its place moves on `--ease-glide`, a new spring in both portals that goes 3% past and settles, against the house spring's 8%; its width and height ease out, so it never grows past the tab it lands on. Both run on `--dur-slow`, 320ms on touch and 200ms at a desk, a little slower than before so the move can be felt. A second tap mid-move starts from where the glass is, and a reader who turned motion down still sees it jump.

## 0.2.25

### Patch Changes

- State the vendor portal's motion rules in its `DESIGN.md`: it takes the host portal's ladder and rules.

## 0.2.24

### Patch Changes

- Leave `@shared/ui`'s new `orb.tsx` out of each site's Tailwind scan
  (`@source not`), since no cire page draws the orb. Each stylesheet builds the
  same CSS as before.

## 0.2.23

### Patch Changes

- Stop exporting symbols used only inside their own file, and delete declarations nothing reads. No behaviour changes.

## 0.2.22

### Patch Changes

- Drop dependencies no file imports: the direct `@vitest/browser`, which `@vitest/browser-playwright` already brings in, and `@capsizecss/metrics`, whose font metrics are copied into `global.css`. No behaviour changes.

## 0.2.21

### Patch Changes

- `@cire/ui` gains `SkeletonOutline` (`@cire/ui/skeleton-outline`): a loading placeholder that is the view's own row, rendered from a typed sample and drawn hollow. Each run of words is a bar the height of its letters, one per wrapped line with a 4px corner at both ends; a boxed control, a meter or a picture, or a part marked `data-skeleton="block"`, is one block, and a button marked `data-skeleton="text"` (`CardCtaButton` now carries it) draws its words; a glyph is a small block; frames, hairlines and grounds stay as they are. Everything it draws is the ink at 10% and pulses on the loaders' timing. It moves each run of words into an inline span once and lets CSS draw the rest, so nothing is measured. The guest site, the marketing site and the vendor portal leave it out of their Tailwind scan. The host's `DESIGN.md` records the look (§4, Hollow rows; §7).

## 0.2.20

### Patch Changes

- Cire's own links reach each page of its sites in one request. The marketing site's footer, privacy row and legal pages, the guest site's privacy and terms links, the portals' sign-in redirects and the claim page, and cire-api's vendor claim email and sign-in failure landings all name the page with its trailing slash (`/privacy/`, `/login/`, `/claim/?token=…`), the address the sites serve it at, rather than the slash-less address that Cloudflare's asset server redirects. A check after the build fails on any such link that drops the slash.

## 0.2.19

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

## 0.2.18

### Patch Changes

- The organiser and vendor portal Workers serve the portal's own page at a path no file answers, as their Pages projects do, so the enquiry emails' `/vendors/enquiries/<id>` links open the organiser portal; the marketing site still answers such a path 404. Both portals send `Cache-Control: no-store` on every page, wherever it is served, and keep the year-long cache on their hashed bundles alone.

## 0.2.17

### Patch Changes

- The portals speak one pill language. Every bar's action is 28px and every button beside a form field 34px through `Button` itself, with no height class at a call site. A filter rests on the glass track's look, led by a magnifier, and shows its strong edge under the pointer and with focus. A scheme preset, the preview's Desktop and Phone and a crop's shape wear the strip's glass; a code-style card and a design card take the chosen answer's gold edge and ring. Every icon button that stands alone in the chrome — the reply key, the downloads, Add household's icon form, the getting-started guide's Dismiss — and ⌘K is `Button`'s `bar`: under the pointer its ground lifts to the surface at 60% in the body ink with a gold edge, and the open reply key stands on the raised surface. The module drawer's own × is borderless, as the event drawer's is, since it belongs to the frame it closes. The RSVPs page draws no "Replies at a glance" intro: a hidden heading names the view, and its download sits in the bar after the reply key. Every floating panel — every menu, popover and the command palette — sits on the raised surface, lit by the inner lip, on the floating shadow. The run sheet's days and the seating groups lead with muted eyebrows and Security's heading is light. ⌘K is a 36px pill with a 16px magnifier, the empty wedding slot a dashed tile in the grid beside the list of weddings rather than one of them, and both Preview buttons the portals' outline. The vendor directory no longer draws its closed listing dialog as an empty box over its filters. A reply's question mark sits in the middle of its circle. Every colour change names its properties. On the guest site the RSVP sheet's Cancel and Save stand at the answer pair's height, and the closed gift page says its way back once.

## 0.2.16

### Patch Changes

- `Button` draws the portals' one pill language. The host and vendor portals set two tokens the guest site and the marketing site leave unset: `--pill-ground`, the glass track's ground (the surface at 30%), which every boxed pill but `primary` now sits on, as do the account trigger and a file input's button; and `--pill-sm-height`, which makes a small pill 28px, level with the strips and filters beside it, while the guest site's small buttons keep their 31px. A new `form` size is the 34px form-field height with md's type; `icon` is a 28px circle. A new `glass` variant is the portals' one of several: the track's look at rest, a strip choice's halfway hover, and the strip's glass in readable gold at medium weight when chosen, the rest at normal weight with each word's width held, so the choice is marked by more than colour. `choice` and `glass` now hover on the fast step and choose on the base step, and an open `quiet` button holds its hover look. A new `bar` variant is the portals' bar icon button: `quiet`'s rest; under the pointer the ground lifts to the surface at 60%, in the body ink with a gold edge; while what it opens is open, the raised surface in the body ink, which the pointer does not move. The RSVP page's reply key is `bar` at `icon`, and `round` no longer changes while a popover is open, since nothing it draws opens one. A `glass` pill whose content is more than a word builds that content once. The RSVP table's loading rows follow the shorter row.

## 0.2.15

### Patch Changes

- Every word and number the portals drew in metal gold, faded gold or the faint ink now reads at 4.5:1 in both themes: the RSVP tally's "Attending", a design card's "Current" and "Locked", the overview's figures, the getting-started guide's count and step numbers, the import's step numbers, a co-host's handle, the history's "Applied", the event and diff headings, the invite builder's status and slider values, the budget's "paid", the re-mint style, "Recording for" a guest, and a wedding tile's hover take the readable gold; the command palette's group label is a muted eyebrow, its Esc key, hints and placeholder the secondary ink, as are the seating and upgrade notes and a locked module's name. A card's "go to" line keeps its readable gold under the pointer, and the vendor's required asterisk reads too.

## 0.2.14

### Patch Changes

- Both portals draw an enquiry thread with `@cire/ui`'s `MessageThread`: oldest first in timed segments, a phone tap for a message's time, a right-click or Shift+F10 for its info, and a one-line reply box whose send button appears once there is something to send. The guest site and the marketing site end on `@cire/ui`'s footer — the couple's names or the Cire logotype, the legal links in sentence case, the build's version on both — and render their legal pages through `@cire/ui`'s legal layout; the marketing build receives `PUBLIC_BUILD_SHA`. Both portals' account menus end on the build's version, and their deploy builds receive `PUBLIC_BUILD_SHA` too. The portals take their auto-size, theme and haptics helpers from `@cire/ui/lib/*` with their own storage keys, and reach `web-haptics` only through `@cire/ui`.

## 0.2.13

### Patch Changes

- Both portals draw `@cire/ui`'s parts for their chrome: the top bar's wordmark and its boot-bar copy, which now land in the same place; one sign-in page, "Cire · Host portal" and "Cire · Vendor portal" over a roman heading and the opaque card, which shows "Connecting to musubi…" after the press and resumes on the page a sign-in bounced someone off; and one avatar for the faces on a task, both account triggers and the guest site's account card. A declined or failed sign-in on a portal now lands on that portal's sign-in page with its notice, and a sign-out goes to a plain sign-in page.

## 0.2.12

### Patch Changes

- Every portal menu is the shared `DropdownMenu` on its accent look — the account menus, the wedding switcher, the seat menu and the household menu — with radio theme rows, the shared switch on the haptics row and muted eyebrow labels; the guest site's link menu takes the shared touch rows. Every segmented control is `@cire/ui`'s glass `SegmentedTabs`: a module's views, the Edit modes, the RSVP page's events and the vendor portal's views. The invite builder becomes four views in the module's strip — Template, Style, Content and Codes — with Content's sections a second strip in the view bar, and on a phone one glass pill and a menu of every place; the invite message moves into Codes, which editors now open, and a move between the views keeps the draft without asking. The RSVP page's reply filter is one more glass strip of radios — All and each reply with its mark and count, a reply staying chosen until All clears it — whose replies show as their marks on a phone. The vendor portal declares the spring and no longer depends on Kobalte directly. An invite builder whose read fails says so in place of the builder, and a reload that fails after an upload keeps the builder and says so beside the save button.

## 0.2.11

### Patch Changes

- Every cire checkbox and radio but the radio cards and the gift panel's hidden choice radios is `@shared/ui`'s `Checkbox` or `RadioGroup` drawing the browser's own box: labels in body ink — consent statements included — 8px from the box, radios 16px apart in a row and 8px in a column, a consent's note under it and the privacy choices' summaries inside their labels. The run-time radios lose their brand ink, the organiser's email attestation sits in the accent `Notice`, and the gift list's visibility radios are one group named once.

  Every portal form field takes the shared `form` or `form-compact` size and every filter `sm`, so `FORM_FIELD_CLASS` and `FILTER_FIELD_CLASS` are gone; the date picker's trigger is the shared field box at `form`, with its edge and focus; the read-only date and invite link are read-only `Input`s at `form`, in full ink and named by their labels; and the dietary picker's trigger is 34px too. The guest site's and the demo's twelve text fields are the shared ink fill at the touch size: 46px with 16px type on a phone, 44px from 640px, the code in centred capitals and the gift amount centred. The four file pickers are `FileInput`, the invite picture's named and its row's buttons 34px; the guest and marketing sites leave its rules out of their CSS.

## 0.2.10

### Patch Changes

- The host's `DESIGN.md`, the form-field modules' comments and a browser test's comments say the shared `Select` has a height of its own; no screen changes.

## 0.2.9

### Patch Changes

- The host and vendor `DESIGN.md` describe `@shared/ui`'s `Checkbox` and `RadioGroup` as native parts that draw the portal's box with `box="native"`; no screen changes.

## 0.2.8

### Patch Changes

- `Button variant="choice"` stays legible while locked: with `aria-disabled` it keeps its look and only stops answering the pointer, where every other variant still fades to 40% (`disabled` still fades a choice too). The chosen option wears a 2px accent ring. Under the pointer an unchosen choice goes halfway to chosen — its edge and ink a mix of rest and chosen and a 1px 30% accent ring, so chosen and hovered differ by the ring's width and not by gold alone — and its colours and ring move on `--dur-base`. The hover is gated on the option being neither chosen nor locked and keeps zero specificity, so a chosen radio keeps its ring and a caller's plain class still wins.

  `Button variant="outline"` answers the pointer with its edge alone: the edge turns full gold, nothing fills, and its gold word keeps 4.5:1 or more on the page, every card fill and the raised surface in both themes. The host's `DESIGN.md` says so.

## 0.2.7

### Patch Changes

- Cire's buttons and links take `@cire/ui`'s parts. A link inside a sentence is `proseLinkClass`: underlined at rest, in the readable gold or, for a way round to another screen, the muted ink; the invite message's links to other screens are links with real addresses, and every link that opens a new tab says so in hidden words. A link that stands alone is a pill: in the organiser portal `LinkPill`, 28px, with a mark for a website, Instagram, a map or Pinterest that becomes a 28px circle in a narrow row and names itself in a title under the pointer, hidden words naming whose place it is (an event's Maps and Pinterest name the event), and a spoken "opens in a new tab"; on the guest site an `outline` pill at the 44px floor. The RSVP table's reply key and the guest sheet's close × are `Button` `round` discs. The guest sheet's Attending and Not attending, and the marketing demo's, are `Button` `choice`: the chosen answer wears a 2px gold ring, a locked pair keeps its look while a reply saves, and the pair stacks in a narrow box.

## 0.2.6

### Patch Changes

- Cire's error lines, standing notes, badges, tags and run-sheet flags are drawn by the shared parts. Every hand-written error line is an inline danger `Notice` with a circled icon and the word "Error" read before it; on the Classic invite's centred column a one-line error stays centred and a longer one runs from the form's start. An error line about one field — a refused claim code, a missing first name, an address the server refused, an unticked consent box, a missing price — is named by that field, which is marked invalid while the line is about it; in the portal that turns the price box's border red. The palette's notes, the RSVP sheet's closed and preview notes and the sign-in and demo preview notes are small `Notice` boxes, and the palette's contrast warning is a warning. Every gold note a guest sees sits on the plain surface: the preview notes, and the gift page's payment, signed-out and "You reserved" notes, now `Notice` accent notes with no fill; the plus-one, email and musubi boxes keep their gold rule and drop their fill; the account's initial, the chosen RSVP answer, the chosen gift amount and fund, and a legal page's placeholder drop theirs too. "You reserved" breaks a long name instead of running out of its card. The bordered pills — the top bar's and a co-host's role, "Connected", "New", an invite section's state, "Applies immediately", a seated guest's reply, "RSVPs closed" — are outlined `Chip` pills; the category and status tags are `Chip` tags, a gift that has ended ("No longer coming", "Refunded") outlined in red; the run sheet's flags are `Chip` tags. The role badges explain themselves on hover instead of through a `title`. The vendor portal's design notes say so. In the light theme the portals' error red is a step darker (`oklch(46% 0.15 25)`), so an error box or line reads at least 4.5:1 on every ground they set one on, a card's sunk well included; the dark theme keeps its red.

## 0.2.5

### Patch Changes

- Cire's cards, small-caps labels and disclosures now come from three `@cire/ui` parts in all four apps. Twenty-eight hand-drawn cards take a padding step, a fill and a tone from `cardClass`; the portal's filter bars and add forms share one class. Sixty hand-written labels and `CardEyebrow`'s eleven calls render `Eyebrow`, at one letter-spacing (0.16em) in the readable gold, or the secondary ink where they were the dim gold; the marketing site's own eyebrow rule goes. The seven hand-written `<details>` render `Disclosure`: change history, the import guide and its tips, the invite builder's two field disclosures and "Arrange tables" in the host portal, the guest FAQ and the marketing FAQ. The host and guest stylesheets drop their `details-in` keyframe. `CardEyebrow` is removed from `@cire/ui`.

  Changes a reader will see: labels move to the one letter-spacing and the readable gold; the getting-started guide loses its gradient for the accent rule; the import tips lose their gold tint; disclosures take the sunk fill and a turning marker; the FAQs' `+` takes the question's size; the marketing FAQ's question takes the site's focus ring. The getting-started steps now wrap inside their tiles rather than running over the next one.

## 0.2.4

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

## 0.2.3

### Patch Changes

- - `@cire/vendor`: the account avatar image is requested with no `Referer`.
  - `@cire/host`: the account avatar image in the top bar is requested with no `Referer`, as a co-host's face already is.
  - `@cire/invites`: the guest site's account avatar is drawn only from an `https:` URL; any other URL draws the initial.

## 0.2.2

### Patch Changes

- Move `solid-js` from 1.9.15 to 1.9.18. The module shell test's stand-in for
  the organiser app now writes the module and its sub in one batch, as the app's
  single route write does. Unbatched, the shell briefly rendered the new module
  on the old sub, and with 1.9.18's `lazy()` keeping the builder loaded that
  stop mounted it synchronously.

## 0.2.1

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

## 0.2.0

### Minor Changes

- Motion follows the input. With a mouse or trackpad the organiser and vendor portals run their durations at 90, 150 and 200ms instead of 120, 200 and 320ms, so the checklist's assign popover and `Modal` open in 200ms; touch keeps the longer timings. The profile menu, wedding switcher, date and colour pickers, seat menu and module card scale and fade in (`menu-pop`), the invite builder's narrow section menu fades in and out in CSS alone (`section-menu`, `transition-behavior: allow-discrete`), `<details>` bodies fade as they open in host and the guest site's FAQ, and every bare host `transition` reads the duration tokens. On the guest site the event sheet's swipe follows iOS: a drag past either end gives on a rubber band instead of stopping dead, a pull toward the side with no panel gives and springs back without loading the other panel, a release springs to rest at the finger's speed, and a touch on a settling swipe catches it without pressing what was under the finger.

## 0.1.13

### Patch Changes

- Host portal: one stuck stack. Every module with sub-tabs draws a compact view bar that sticks under the top bar — the sub-tabs, then the open view's controls — and on Guests each view's own layer sticks under it: the RSVP table's head row, the households' head strip and each household's bar, the editor's card header. The RSVP and household tables scroll with the page, and below the width their columns need their rows stack. A search, filter, sort or sub-tab change made deep in a list brings it back to the stack's foot. The section intro paragraphs on the Guests tabs are gone. The E2E seating flow checks the view bar holds under the top bar. On Guests, a reply's status is a filled mark and a word, a plus-one reads "+1 · Kai", names keep one line, provenance badges are icons, and the RSVP page's events and reply filters are chips that fill green when chosen and show the focus ring from the keyboard. Icon-only controls and the household marks share one tooltip panel for the page, the household list's "⋯" opens one shared menu, and the editor's cut-short event heads one shared popover, so a long guest list mounts no popup per household. A "What the reply icons mean" key in the RSVP bar explains the provenance icons to a host on a phone or at the keyboard. The owner's RSVP download on the RSVPs page is a download icon beside the title, as on the Households tab. The bundle guard moves to the new measured size. The vendor portal carries the same five reply-mark colour tokens, so its ramps stay identical to the host portal's.

## 0.1.12

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.1.11

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.1.10

### Patch Changes

- A deploy build of the guest site, the organiser portal or the vendor portal fails when the cire-api URL it resolves is on a loopback host (`localhost`, `*.localhost`, `127.0.0.1`), over https as well as http, when its tier is neither `dev` nor `production`, and, on `production`, when the URL is not `https://api.cireweddings.com`. A deploy build is one whose environment sets `OSN_DEPLOY_TIER` at all, an empty value included; the three sites' build steps in `deploy.yml` set `dev` and those in `production-release.yml` set `production`, and turbo hashes it into every build, so a deploy build never replays a cached build made without it. Local builds and CI's test builds set no tier and still fall back to the local cire-api. Each tier-headers test suite clears the tier first, so a shell that exports it changes no result.

## 0.1.9

### Patch Changes

- Dev dependency update: happy-dom 21.0.4, clearing a high advisory in its earlier release.

## 0.1.8

### Patch Changes

- Pin the module-doc shape for a file whose line 1 holds a pragma, and use it in the two haptics tests (englishstreetventures/osn#928).

  `house/no-stacked-doc-block` gains a fixture with a `// @vitest-environment` pragma on line 1, a module doc block, an `import`, then a declaration with its own doc block. The rule reports nothing for it, because it never reads the comments in front of an import. The rule itself is unchanged.

  In `@cire/host` and `@cire/vendor`, `tests/lib/haptics.test.ts` had its module doc merged into the doc block of `load()`. The module doc now sits under the pragma and above the `import`, and `load()` keeps its own one-line doc. Comments only; no test or behaviour changed.

## 0.1.7

### Patch Changes

- Build with vite 8.3.3 (range `^8.3.3`), which clears the advisory on vite 8.2.0
  through 8.2.3.

## 0.1.6

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.1.5

### Patch Changes

- Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.1.4

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.1.3

### Patch Changes

- Refresh the eligible Effect 4.0.3, Vitest 5.0.3, and Three.js versions used by Cire.
  Enforce strict plus-one request decoding with the stable Effect Schema API.

## 0.1.2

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

## 0.1.1

### Patch Changes

- The Astro integration that points each build's `_headers` CSP at its own
  cire-api now lives once, in the new build-only package `@cire/build-tools`
  (`@cire/build-tools/tier-headers`). The organiser portal, the vendor portal and
  the guest site each keep only their part in `src/lib/tier-headers.ts`: the env
  chain they read and which build output must name the API. The built `_headers`
  are unchanged on every tier. The guest site's build log now tags the line with
  `cire-tier-headers`, like the portals'.

## 0.1.0

### Minor Changes

- Hold a redeemed vendor directory claim for an operator. The listing stays unowned and off the directory, and couples' enquiries stay buffered, until an operator confirms the claim with `scripts/cire-vendor-claim-review.ts`; the daily cron then hands the buffered enquiries to the vendor. The vendor portal shows the listing as awaiting confirmation.

## 0.0.35

### Patch Changes

- An organisation owns at most one directory listing: migration 0072 makes
  `directory_vendors.owner_org_id` unique, and a claim into an org that already
  owns a listing fails with 409 `org_has_listing` without spending the token.
  A claim binds only a listing nobody owns and spends the listing's other live
  tokens, and the claim preview is empty for a claimed listing. The claim link
  reaches the vendor by email only; the organiser sees whether the invite was
  sent, not the link.

## 0.0.34

### Patch Changes

- Naming a plus-one now checks the inviter's permission and the wedding's guest
  cap inside the insert, so a revoke or another household's naming that lands in
  between cannot slip one past either. The organiser and vendor portals reload
  when the browser brings the dashboard back from its back/forward cache, and
  send `Cache-Control: no-store` on it, so Back after sign-out cannot show the
  signed-in page. The guest site's CSP names the cire-api of the build it ships
  with, on every tier. The organiser portal's selected module label is painted in
  `gold-ink`. The retention sweep runs two independent reads together.

## 0.0.33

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

## 0.0.32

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

## 0.0.31

### Patch Changes

- The claim-to-editor handoff no longer leaves a copy of the claimed listing in
  `sessionStorage` until an editor opens. The claim page still writes it just
  before its full-page redirect to the dashboard, but the dashboard now takes it
  off storage as the page loads (`drainClaimedListing`, called at the top of
  `VendorApp`) and holds it in page memory for the first editor that asks
  (`takeSeededListing`, which no longer reads storage). Before, the copy, with the
  vendor's email, phone, location and price band, stayed in the tab until the
  vendor picked an organisation, and for the tab's whole life if they never did.

  One visible difference: if the vendor lands on the dashboard signed out, the
  held copy is lost on the redirect to sign in, and the editor fetches the
  listing instead of reusing it.

## 0.0.30

### Patch Changes

- Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner. In
  `@tools/pr-metrics` the default repository and the test fixtures' owner login
  now use the new name, so the same-repository check matches what the GitHub API
  returns.

## 0.0.29

### Patch Changes

- First pass of the `@shadcn/lint` migration across the cire surfaces.

  Arbitrary values move onto the contract's scales; call-site classes that a
  shared component already applies are dropped. Values built from `var()`,
  `calc()` or `clamp()` are exempt by configuration and untouched — a value that
  reads a runtime custom property is the opposite of an off-token hardcode, and
  `englishstreetventures/osn#1048` scopes them out. That matters most in `cire/invites`, whose
  invite heading scale is computed at runtime from the wedding's own palette.

## 0.0.28

### Patch Changes

- Follow the `@osn/ui` split and the `--osn-*` → `--ui-*` token rename.

  `@cire/ui` and the four cire surfaces import the primitives from `@shared/ui`
  now, and each app's contract block maps its palette onto `--ui-*` instead of
  `--osn-*`. `@cire/ui` keeps its own identity unchanged — it is cire's house
  style (gold primary, 4px corners), which is one product's chrome and belongs
  to that product.

## 0.0.27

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

## 0.0.26

### Patch Changes

- The remaining raw buttons in `cire/vendor` and `cire/landing` are resolved or explained

  `cire/landing`'s RSVP cancel becomes `<Button variant="quiet">`, an exact match
  for the variant it was writing out.

  `cire/vendor`'s six are all deliberate and now say so at the site. Two wear
  `cardClass({ interactive: true })`, which is the form `Card` exports its classes
  _for_ — the whole rectangle is the control, and `<div role="button">` is a worse
  answer than either element. Two are chrome that must contribute no border or
  padding of its own: an avatar menu trigger and the wordmark, which is a way home
  rather than an action. Two are a tab bar — an `aria-current="page"` set with a
  travelling highlight, where button chrome would say "press me" on a control
  whose job is to say "you are here".

  The overlays in both apps are unchanged and stay hand-rolled, because
  `@shared/ui`'s `Modal` has no animation story and every overlay it is meant to
  replace animates. Tracked as englishstreetventures/osn#1056, which needs a decision before
  those conversions can be right rather than merely done.

## 0.0.25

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

## 0.0.24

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

## 0.0.23

### Patch Changes

- Take the patch-tier dependency upgrades from the 2026-09-11 review: `jose`
  6.2.10 → 6.2.12 in `@cire/api` and `@kobalte/core` 0.13.13 → 0.13.14 in the two
  Solid surfaces. Both are bug-fix and internal-refactor releases with no API
  change; the Kobalte fixes cover `aria-hidden` during modal handoff,
  interact-outside targets across shadow boundaries, and a Combobox filter reset
  on blur.

  No source change. Full findings are in `DEPS-REVIEW.md`.

## 0.0.22

### Patch Changes

- Update the comments in both portals' `src/lib/osn.ts` for the package rename:
  the identity app they redirect to is now `@musubi/social`, not `@osn/social`.
  No behaviour changes — the origin has always come from configuration, and the
  issuer is unchanged.

## 0.0.21

### Patch Changes

- Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@cire/host` and `@cire/vendor`, using the same treatment established there.

## 0.0.20

### Patch Changes

- Rewrite every private-tracker comment reference in these packages to state the durable constraint directly (englishstreetventures/osn#924's highest-priority batch).

  Same fix as the versioned-package changeset for this branch: a citation to a closed tracker finding is replaced with the fact it established — the `__Host-` cookie prefix rationale, the entitlement-check fold's actual shape, the auto-size reflow guard's width-only blind spot (that finding is still open; the comment states the constraint without implying a fix or naming the tracker). No behavior changed, every edit is comment text, every rewrite independently verified against the real diff.

## 0.0.19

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

## 0.0.18

### Patch Changes

- Clear six new high advisories and refresh a lockfile that had drifted behind its own ranges. The cire half of the same sweep.

  `fast-uri` 3.1.5 → 3.1.7 and `smol-toml` 1.6.1 → 1.8.0 both clear high advisories, and in both cases the version the advisory database names as fixed is not far enough: `fast-uri` 3.1.7 and `smol-toml` 1.7.1 each carry further high fixes that are not in the database yet, so no audit tool reports them. The `fast-uri` path runs through `@astrojs/check`, which every cire Astro package declares — the reachability is the type-checker's language server, not the request path.

  `astro` 7.2.9 → 7.2.10 matters most here, because `@cire/invites`, `@cire/host` and `@cire/vendor` are deployed. It fixes an SSR manifest placeholder not being replaced when the server build is minified, which caused a runtime `Invalid URL` crash at server boot. `@astrojs/cloudflare` 14.2.5 → 14.2.6 fixes React SSR failures on the first Cloudflare dev request when JSON logging is enabled. Astro is pinned at 7.2.10 rather than left to float: 7.3.x clears the three-day soak but not the fourteen-day rule for a minor.

  `cire/api/tests/index.test.ts` gains one member on its `StubSpan`: `@cloudflare/workers-types` 5.20260903.1 makes `recordException` required on `Span`. It is typed off the interface rather than restated, so the next daily types release cannot silently drift the stub away from the real signature. Nothing in the boot path records an exception.

  The gates that cover these packages all pass on the refreshed tree: type check across all 37 tasks, the full test suite, the Miniflare D1 tier, and every Worker and site build.

## 0.0.17

### Patch Changes

- Take oxlint and @oxlint/plugins 1.80.0 (from 1.78.0) and oxfmt 0.65.0 (from 0.62.0).

  oxlint 1.80 newly errors on five sites in this tree, all of them fair:

  - `cire/api/src/services/spreadsheet.ts` had a real, invisible U+FEFF sitting in the docblock that explains why an invisible U+FEFF breaks CSV imports. Replaced with a written-out escape sequence, which is what the comment meant to show.
  - Four indirect `(0, eval)` calls across `cire/host/tests/lib/theme.test.ts` and `cire/vendor/tests/lib/theme.test.ts`, which deliberately execute the real inlined theme boot script. 1.78 only caught the direct form; 1.80 catches `(0, eval)` too. Each now carries the same `no-eval` disable comment a sibling site in the same file already had.

  oxfmt 0.65 reformats nothing — 1435 files unchanged.

## 0.0.16

### Patch Changes

- Take @testing-library/jest-dom 7.0.1, off the deprecated 6.10.0. See the accompanying changeset for why 6.10.0 is deprecated; the short version is that its breaking changes (Node >= 22, a required `@testing-library/dom` peer) were already in force here, so 7.0.1 is the supported equivalent of what was installed.

## 0.0.15

### Patch Changes

- Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to — effect 3.22.1, elysia 1.4.30, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, solid-js 1.9.15, @kobalte/core 0.13.13, motion 12.43.0, cropperjs 2.2.0, vite 8.2.2, vitest 4.1.11, wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0 and the rest.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

## 0.0.14

### Patch Changes

- Pin browserslist to ^4.28.8 via a root override, clearing two high-severity advisories (GHSA-c83g-rgw3-j3cx unbounded query-cache growth, GHSA-73wf-gq98-2v4g crash and prototype write on untrusted browserslist-stats.json). Both affect <= 4.28.6, and the tree resolved 4.28.2 transitively through the @babel/core that vite-plugin-solid and @astrojs/solid-js pull in. Build output is byte-identical.

## 0.0.13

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

## 0.0.12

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

## 0.0.11

### Patch Changes

- Cut avoidable D1 round trips on three vendor read paths.

  `POST /api/vendor/enquiries/:id/quote` ran the vendor-name and
  wedding-currency lookups serially even though neither depends on the other;
  they now run together. `directoryService.getLiveListingById` and
  `consumeClaim` had the same shape — a row fetch followed by a category fetch
  keyed on an id already known before the row fetch returns — so both now run
  their two queries together as well.

  On the vendor portal, the claim happy path already gets the freshly-claimed
  listing back from `consumeClaim`, but the redirect to the editor is a full
  page navigation that drops it. The claim page now hands the listing forward
  through a single-use sessionStorage key; the editor seeds its resource from
  it when present and valid, and falls back to its normal fetch otherwise.

## 0.0.10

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

## 0.0.9

### Patch Changes

- Run the cire devloop behind portless — `https://invite.cire.localhost`, `https://host.cire.localhost`, `https://vendor.cire.localhost`, `https://api.cire.localhost`, `https://cire.localhost` — instead of ports 4321-4326 and 8787.

  The guest site's CSP gains one source, `https://*.localhost`, in `img-src` and `connect-src`: cire-api answers on `api.cire.localhost` under portless, branch-prefixed per worktree, so the exact host cannot be written down. `.localhost` is reserved and loopback-only, so it names nothing anyone else can serve — the same reasoning that already keeps `http://localhost:8787` in the production policy. Without it the devloop breaks the day the policy stops being Report-Only.

  Each package's `dev` is now `portless`, with the real command in `dev:app` behind the `dev-env` launcher from `@shared/dev-urls`. The launcher fills in `WEB_ORIGIN`, `PUBLIC_API_URL`, `PUBLIC_OSN_ACCOUNT_URL` and the rest from the app's own portless hostname, so a worktree's surfaces always address that worktree's API rather than whichever stack happened to claim the port. The Astro ports moved into `astro.config.mjs`, which is what `PORTLESS=0` falls back to.

## 0.0.8

### Patch Changes

- Bring the host portal's redesign across to the vendor portal.

  The vendor portal was still on the pre-redesign look: a dark-only palette, a
  Google Fonts `<link>` on all three page shells, and hand-written Tailwind class
  constants duplicated between surfaces. This ports the parts of #372–#378 that
  apply to it.

  **Foundation.** The two OKLCH ramps from the host portal, value-for-value —
  dark on bare `:root`, light via both `prefers-color-scheme` and an explicit
  `data-theme`, with a three-state (`system` / `light` / `dark`) preference and a
  zero-import boot script inlined before first paint so a chosen light theme never
  shows a frame of dark. `tokens.test.ts` asserts the contrast contract (alpha
  composited over the real ground) _and_ that both ramps stay identical to
  `@cire/host`'s, since they are duplicated rather than imported. Motion
  tokens, the radius scale, one focus ring, `tabular-nums`, and a global
  reduced-motion kill switch come with them.

  **Type.** Schibsted Grotesk and Cormorant Garamond are now self-hosted at build
  time via Astro's Fonts API. Lato is gone — it was the guest site's face. The
  `<link>` to `fonts.googleapis.com` mattered most on `/claim`, which is opened
  straight from an emailed invite and told Google about every vendor who followed
  one before rendering a word.

  **Primitives.** `components/ui/`: `Button`, `Card`, `Notice`, `EmptyState`,
  `Field` (+ `Input`, `Textarea`, `Select`, `Fieldset`, `Checkbox`), plus a `Chip`
  and a `Loading` this portal needed. `SafeProps` keeps `innerHTML` off anything
  that spreads onto an element. The `Meter`, `Stat` and `Table` primitives were
  deliberately not ported — no vendor surface has a bar, a figure or a table.

  **Chrome.** One sticky row replaces the masthead and the row of four bare text
  buttons under it. The Listings/Enquiries toggle is a real segmented control with
  a single travelling highlight (`createSlidingPill`), and sign-out moved into an
  avatar menu, so "leave" is no longer one mis-click from "switch view". The menu
  carries the theme and haptics controls; account management links out to musubi,
  because passkeys are bound to that RP ID and an in-portal panel would only be a
  hop to get past. The panel below animates between content heights
  (`createAutoSize`) so nothing in the chrome moves on a view swap.

  **Fixes found on the way**

  - The quote form's live-formatted amount sat inside the input's `<label>`, so
    the box announced itself as "Quote amount $1,200.00" and re-announced the
    whole thing on every keystroke. It is a `hint` now — a description, not a name.
  - The enquiry status chips used raw Tailwind palette values (`text-blue-400`,
    `text-green-400`) that do not move with the theme; on the light ramp they were
    smears. They are ramp tones now.
  - The "no organisations yet" empty state told vendors to create one in their OSN
    account with nothing to click. `OSN_ACCOUNT_URL` was already in `lib/osn.ts`;
    it is a link now.
  - Message bubbles distinguished sender by alignment alone; each now carries an
    `sr-only` "You wrote"/"They wrote", and timestamps are `<time>` elements.
  - Relative timestamps could render "-1m ago" when the server clock ran ahead of
    the browser's. Clamped at zero.
  - A rejected save left its message only in a toast that had since faded; the
    listing form and the enquiry thread now keep it on the surface too.

  **Hardening.** The CSP drops `fonts.googleapis.com` and `fonts.gstatic.com`
  from `style-src`/`font-src` now that nothing links them, and `headers.test.ts`
  asserts their _absence_ rather than their presence — so re-adding a `<link>`
  without re-adding the origin fails the suite instead of silently falling back to
  Georgia under enforcement.

  This branch also put `astro check` on the package and fixed the type errors it
  had been hiding — but `cire-vendor-type-check` landed the same thing on main
  first, in parallel, down to the same `apiBase` value. That work is main's, not
  this branch's; what survives here is the larger surface for the gate to cover.

  **Review fixes.** The account menu is the package's only Kobalte consumer — 87 KB
  raw / 28 KB gzip — and porting it eagerly would have put that on a `client:only`
  island's critical path for a menu most sessions never open. It is `lazy()` now,
  behind an avatar placeholder that shares the real trigger's class and contents so
  the swap moves nothing, warmed on idle and on pointer-enter/focus, with a click
  routed through `autoOpen` so a press landing before the chunk is not swallowed.
  Measured after the change: `ProfileMenu` is its own 28.0 KB gz chunk and the
  `VendorApp` entry contains no Kobalte at all. The three page shells also preload
  only the `latin` subset — `<link rel=preload as=font>` bypasses `unicode-range`,
  so the bare form was downloading `latin-ext` unconditionally to render chrome
  that is English.

## 0.0.7

### Patch Changes

- Put `@cire/vendor` behind `astro check` and fix the six type errors that had
  accumulated while it was outside the gate.

  The package had no `check` script, so `bun run check` silently skipped it — the
  portal was the only Astro app in the repo not type-checked, and `cire/host`
  is maintained as its twin, so the pair had been drifting. Adds the script (and
  the `@astrojs/check` + `typescript` devDependencies the organiser already has),
  which takes the turbo `check` task from 24 packages to 25.

  The errors it was hiding, all pre-existing:

  - `ListingEditor.test.tsx` / `OrgPicker.test.tsx` rendered `AuthProvider` with
    `config={{ issuerUrl }}` — a leftover from the pre-OIDC `@osn/client`
    provider. `@shared/rp-auth`'s config field is `apiBase`, so the tests were
    passing an object the provider never read.
  - `SignInPanel.test.tsx` declared its `resumeSession` mock zero-arity while
    spreading arguments into it; matches the organiser's `(..._args: unknown[])`
    signature now.
  - `VendorEnquiryThread.test.tsx` had the same spread-arity mismatch on
    `friendlyEnquiryError`.
  - `VendorApp.tsx` passed a function child to a non-`keyed` `<Show>`. The child
    never used the resolved value, so it becomes a plain element — which is what
    that overload wants, and what was actually intended.

## 0.0.6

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

## 0.0.5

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

## 0.0.4

### Patch Changes

- Refresh dependencies across the cire stack as part of the monorepo-wide
  maintenance audit — `astro` 7.1.1 → 7.1.3, `@astrojs/cloudflare` 14.1.3 → 14.1.4
  (fixes an Actions dev-server crash and an over-ridden `cache: { enabled: false }`
  in wrangler config), `tailwindcss` 4.3.0 → 4.3.3, `wrangler` 4.100 → 4.114,
  `miniflare` → 4.20260722.0, `vitest` → 4.1.10, `solid-js` 1.9.13 → 1.9.14, and
  `effect` 3.21.2 → 3.22.0.

  All patch/minor bumps; no breaking changes or migration steps.

## 0.0.3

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

## 0.0.2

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

## 0.0.1

### Patch Changes

- Vendors S4 PR C — enquiry frontends. Couple side: an Enquiries sub-tab in the Vendors module (inbox + thread, quote card + one-click "Add to budget", non-E2E notice) plus "Enquire" entry points on directory-browse cards and CRM rows. Vendor portal: an account-level enquiry inbox (labelled by the enquiring wedding), thread with reply box, structured quote form, and the non-E2E notice. Backend: the enquiring wedding's name is now returned on the vendor enquiry list so the inbox can identify who is enquiring.
