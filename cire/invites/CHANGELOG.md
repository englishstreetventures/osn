# @cire/invites

## 0.48.8

### Patch Changes

- Updated dependencies [54917ce]
  - @shared/ui@0.31.11
  - @cire/ui@0.21.11

## 0.48.7

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @cire/ui@0.21.10
  - @shared/rp-auth@0.3.9
  - @shared/toast@0.4.5
  - @shared/ui@0.31.10

## 0.48.6

### Patch Changes

- a1a93f8: The browser tests that check a sheet or dialog closing on Escape read it inside the page, so a slow key press no longer fails them.
- Updated dependencies [a1a93f8]
  - @cire/ui@0.21.9

## 0.48.5

### Patch Changes

- ebf7bb2: Under a contrast theme the gift page fills the circle of the fund a guest is giving to.
- Updated dependencies [ebf7bb2]
  - @cire/ui@0.21.8

## 0.48.4

### Patch Changes

- e4a2fc0: RSVPs take dietary needs only under the consent wording the invite and the portal show now. `POST /api/rsvp` answers 422 to dietary needs sent with an older `consentVersion`, or none, and with an older attestation for a plus-one; the organiser's save answers 422 `dietary_attestation_outdated`. A yes or a no with no dietary needs still needs no version. Replies already stored under an older wording keep it, and their dietary needs still show.

  - `@cire/api`: `dietary_consent_outdated` and the `consent_outdated` reason of `cire.rsvp.blocked` are gone. A member's dietary needs under an older version answer `consent_required`, and under none `plus_one_dietary_unavailable`, the code whose words on an older page ask for a reload.
  - `@cire/api`: a consent record goes with the last thing it covers. A yes or a maybe that leaves no dietary need, and no answer the record covers, clears it, as a no does, on the guest's save and the organiser's.
  - `@cire/invites`: a save refused with `consent_required` says "Your reply couldn't be saved. Please reload the page and try again."
  - `@cire/dietary`: the four dietary-only wordings are gone. What each one said is kept in the data map.
  - `@cire/db`: the dev seed's organiser reply names the current attestation.

- Updated dependencies [e4a2fc0]
  - @cire/dietary@0.3.2
  - @cire/places@0.3.0
  - @cire/ui@0.21.7

## 0.48.3

### Patch Changes

- ea2e5d3: Cire spells the sign-in account "Musubi" throughout. The organiser and vendor portals, the invitation, the hosts' privacy notice, the email stop pages and cire-api's error messages no longer say "OSN" or "musubi". The account-email notice on the invitation keeps its words.
- Updated dependencies [ea2e5d3]
  - @cire/ui@0.21.6
  - @cire/guest-email@0.1.3

## 0.48.2

### Patch Changes

- 0a38e98: The invitation's "Link your musubi account" box now tells a signed-out guest why
  a sign-in at musubi did not happen (cancelled or failed), and takes `auth_error`
  out of the address so it does not travel with a copied link.
- Updated dependencies [0a38e98]
  - @shared/rp-auth@0.3.8
  - @cire/ui@0.21.5

## 0.48.1

### Patch Changes

- Updated dependencies [803c518]
  - @shared/ui@0.31.9
  - @cire/ui@0.21.4

## 0.48.0

### Minor Changes

- 29f3a9b: A guest who saves their email address on a wedding invitation now gets an email at it, usually within minutes, and the page says that it is coming. An address that was unsubscribed gets the request to confirm instead, at most once a day. An email that Resend does not take waits and goes later, for up to 72 hours, and the operator is told through Cloudflare the first time a day that guest email fails for a reason.

  Every guest email now counts against the day's limits: 1,000 from one host, 5 to one mailbox over every wedding, and 2 from one host to one mailbox. Emails that follow a guest's own save count on the wedding and its creator instead of a host, and take at most 3 of a mailbox's 5. A mailbox is counted without its `+tag` at every domain. On a deployed tier the sample wedding sends no email of this kind, and a Resend key sends guest email alone: every other cire-api email also needs `CIRE_OTHER_EMAIL_ENABLED`.

### Patch Changes

- Updated dependencies [29f3a9b]
- Updated dependencies [29f3a9b]
  - @cire/guest-email@0.1.2
  - @cire/ui@0.21.3

## 0.47.2

### Patch Changes

- Updated dependencies [278fa4e]
  - @cire/ui@0.21.2

## 0.47.1

### Patch Changes

- Updated dependencies [b27eb5c]
- Updated dependencies [b27eb5c]
  - @cire/ui@0.21.1
  - @shared/ui@0.31.8

## 0.47.0

### Minor Changes

- b996d41: The guest site counts visits with Cloudflare Web Analytics until the guest switches it off, with a "Visit counts" switch in the privacy choices, and the privacy notices say so. It adds the script only on pages whose address holds nothing private, and only in a build that has a site token.

### Patch Changes

- Updated dependencies [b996d41]
  - @cire/ui@0.21.0

## 0.46.1

### Patch Changes

- 9badc4c: A money gift charges the amount the guest typed, in every currency. A currency's decimals come from one table in `@cire/places/amount`, not from the browser, which gave the forint, the rupiah and others none in some versions and charged a hundredth of the gift. The guest site sends the text as typed and the API reads it with the same function, sends Stripe the figure Stripe expects for the króna, the Ugandan shilling and the ariary, and records a refund in the gift's own units, never as more than the gift. The amounts on offer, the least and the most suit the size of the currency. Budgets and quotes read the same table, and a budget total goes up to 9,000,000,000,000 minor units.
- Updated dependencies [9badc4c]
  - @cire/places@0.3.0

## 0.46.0

### Minor Changes

- cbeec11: Every Cire site draws the designer's final monogram and lettering in place of the ones traced from the brand sheet: the host and vendor top bars, the landing nav, every browser tab icon and the invite site's touch icons.

  The component lab has a `cire/Brand` page with the marks, the tab icon and each site's colours.

### Patch Changes

- Updated dependencies [cbeec11]
  - @cire/ui@0.20.0

## 0.45.23

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @cire/ui@0.19.1
  - @shared/rp-auth@0.3.7
  - @shared/ui@0.31.7

## 0.45.22

### Patch Changes

- Updated dependencies [3be4a10]
  - @cire/ui@0.19.0

## 0.45.21

### Patch Changes

- Updated dependencies [5d77b91]
  - @cire/ui@0.18.3

## 0.45.20

### Patch Changes

- Updated dependencies [c209887]
  - @cire/ui@0.18.2

## 0.45.19

### Patch Changes

- 0742c8e: The guest site, the vendor portal and `@cire/ui` read time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, and neither site ships the Temporal polyfill. An event whose end time cannot be read keeps its "Add to calendar" menu, with the end on the start, and a vendor's billing screen leaves out a date it cannot read. With no end date to show, a trial or a cancelled subscription words its next step without one.
- Updated dependencies [0742c8e]
  - @cire/ui@0.18.1

## 0.45.18

### Patch Changes

- 9e00f84: The envelope a guest opens before a wedding invite is now drawn as real paper under one light, and it floats. It sails in and hangs in the air until the guest taps. Then the wax snaps, the flap springs open, and the invite comes straight out of the pocket and sticks to the screen from the top down, like a peel run backwards, while the empty envelope sinks away. The envelope is an ordinary one, wider than it is tall, on every screen. Shadows follow every part, and the wax is domed and breaks to a rough edge. The three breaks, the taps that speed the opening up and the hand-over to the invite are the same. On a device too slow to draw the float, the envelope hangs still. Replaying the envelope twice within three seconds no longer cuts the second replay short.
- Updated dependencies [9e00f84]
  - @cire/envelope@0.2.0

## 0.45.17

### Patch Changes

- 03bae99: Reply circles: Maybe, Sent and Tentative are a bronze that reads at a glance, and every filled circle has the same thin edge. The tick and the question mark sit in the middle of their circles. Sent and Opened are a closed and an open envelope. On the seating chart the Maybe, Declined and withdrawn chairs have a ring that shows on both floors, and a Tentative day on a vendor's calendar has a bronze tint.
- Updated dependencies [03bae99]
  - @cire/ui@0.18.0

## 0.45.16

### Patch Changes

- Updated dependencies [d2bee53]
  - @cire/ui@0.17.3

## 0.45.15

### Patch Changes

- Updated dependencies [e6d806f]
  - @shared/ui@0.31.7
  - @cire/ui@0.17.2

## 0.45.14

### Patch Changes

- Updated dependencies [26a64c5]
  - @shared/ui@0.31.6
  - @cire/ui@0.17.1

## 0.45.13

### Patch Changes

- c0655ac: - **`Modal`**: a dialog opened again as its last close finishes stays open, and that close calls neither `onClose` nor `afterClose`.
  - **`AvailabilityMark`**: in a box too narrow for its disc and its word side by side, the word stands under the disc, whole.
- Updated dependencies [c0655ac]
- Updated dependencies [c0655ac]
  - @cire/ui@0.17.0
  - @shared/ui@0.31.5

## 0.45.12

### Patch Changes

- 7de8190: Signing in to one of our own apps through Musubi goes straight to the app when there is no profile to choose. The passkey, the sign-up or "Keep my account" is the last thing to press. The app's name stays on screen until it opens. Other companies' apps still show "Allow". The Privacy Notice and the terms say which apps ask, what our own receive and what turning one off does. Once a person refuses an app, nothing is approved without a new press.
- Updated dependencies [7de8190]
  - @shared/rp-auth@0.3.6
  - @cire/ui@0.16.1

## 0.45.11

### Patch Changes

- Updated dependencies [951d5ec]
  - @cire/ui@0.16.0

## 0.45.10

### Patch Changes

- Updated dependencies [c9d6fcc]
  - @cire/ui@0.15.0

## 0.45.9

### Patch Changes

- Updated dependencies [5adb35c]
  - @cire/ui@0.14.4

## 0.45.8

### Patch Changes

- Updated dependencies [17bd64c]
  - @cire/ui@0.14.3

## 0.45.7

### Patch Changes

- Updated dependencies [5735858]
  - @cire/ui@0.14.2

## 0.45.6

### Patch Changes

- a50f0f8: The event sheet's browser tests hold the slide or the released swipe still while
  the next tap, drag or key press goes in, so each one lands while the panels are
  moving, however slow the machine. The sheet itself is unchanged.
- a50f0f8: Add the `unit-hydrate` test project: it renders an island with the server
  compile, starts it on that HTML with the client compile and Astro's own Solid
  client, and checks that a returning household's title turns to the welcome in
  every frame. It runs in the package's `test` script.
- a50f0f8: Move jsdom from 30.0.1 to 31.0.1. The crop tests in `@cire/invites` now compare
  the parsed ratio and percentages instead of the engine's spelling of them, so
  they read the same in jsdom and in Chrome.
- a50f0f8: The invite header's browser tests wait for two frames at the top of the page
  after each test. Chromium sends no `scroll` event when a page that emptied
  returns to the offset it was last drawn at before two frames have passed, so
  a scroll test could fail the next one. The scroll cue itself is unchanged.

## 0.45.5

### Patch Changes

- 9a59724: Every cire page takes its text size from the browser's own setting, and its layouts follow: at up to twice the default size, on a screen 320 px wide or more, buttons and fields stay on the screen and names stay readable. On a phone with enlarged text the host portal's top bar keeps the wedding's name, Preview and the account menu, and Search is in the More menu. The invite editor's save bar stands on the phone's tab bar, so its explanation is in view. The marketing page's journey tabs wrap onto a new row.
- Updated dependencies [9a59724]
  - @cire/theme@0.3.20
  - @cire/ui@0.14.1

## 0.45.4

### Patch Changes

- 4e8dda3: The invite says "Your RSVP for … has been saved." from a live region at the root of the page, once no RSVP sheet is open, in all three frames. It says it for every save, one of the same reply included, and for a guest who closes the sheet before the save lands. A save that ends after its sheet has closed shows a toast: that it was saved, or why it was not. A household that has signed out meanwhile is shown and told nothing. The toast for a landed save is silent to a screen reader, so the save is said once, and it uses the same words. The "Saved" label holds for at least 300ms. `politeness` on a toast takes `"off"`, for a message the page says aloud somewhere else; an error toast keeps its alert role.
- Updated dependencies [4e8dda3]
  - @shared/toast@0.4.4

## 0.45.3

### Patch Changes

- Updated dependencies [5d624f4]
  - @cire/ui@0.14.0

## 0.45.2

### Patch Changes

- Updated dependencies [8bdc74e]
- Updated dependencies [8bdc74e]
  - @cire/theme@0.3.19
  - @shared/design-tokens@0.14.1
  - @cire/ui@0.13.4
  - @shared/ui@0.31.4

## 0.45.1

### Patch Changes

- 898bfd8: The guest site serves `/apple-touch-icon.png` and
  `/apple-touch-icon-precomposed.png` as static files cached for a day, and answers
  a slug holding a `.` with its not-found page without calling cire-api.

## 0.45.0

### Minor Changes

- 9f482fa: What the invitation's gift band and the gift page read, and when.

  - `GET /api/invite/:slug/registry/summary` gives a signed-in household the gift list's headline, message, intro and at most four picture names, with no item rows. The invitation's gift band reads it in place of the whole list.
  - The gift page sends its list request, and the household's in a browser that has claimed, from the document head, beside the page's script download. The page takes each answer once; every later read goes to the network.
  - The gift page paints the list together with the household's reservations, address and Reserve controls. When that second read fails, it says so in its own words.
  - One live region tells a screen reader that the list is opening, locked, closed or out of reach.
  - A read that is still out when a guest signs out is dropped, on the invitation and on the gift page.
  - A gift picture that fails to load leaves no frame in the invitation's gift band, and a long headline wraps inside a phone screen.
  - The household's own reservations are read through the index on the household.
  - The gift section's intro text (`registry_body`) reaches only guests who have entered their code: it travels as `intro` in the two signed-in gift reads. The public invite payload carries the section's eyebrow and heading.

## 0.44.4

### Patch Changes

- 890fe67: Start the invitation's hero photo at opacity 0, so nothing of it shows before it has loaded.

## 0.44.3

### Patch Changes

- 3f0b660: A reply of not coming now holds no dietary requirement, whoever records it. The API names what a host's reply would delete and refuses it until the host has confirmed each kind over the reply they were shown, and refuses any reply saved over one that has changed since it was opened. Hosts' forms can read one reply at a time: the event's questions, the answers they may see and the kinds they may not. A migration clears the dietary requirements, and the consent record nothing else stands on, from replies already declined. The guest privacy notice says so, and says that answers behind a maybe show again once the reply is a yes.

  Hosts can write the couple's questions in the portal. Guests → Questions lists what each event asks, and an owner or editor of a Gold wedding adds, rewords, orders, retires and deletes the questions and their choices there. The form that records a reply asks them too: a host enters a guest's meal, answers and dietary requirements under one confirmation that the guest agreed, and is told what a no would delete before it is saved. The RSVPs table leaves out the dietary requirements of a guest who has declined, in its rows and its search.

  The warning on a guest list or schedule change now counts every household answer the change deletes, those left with nobody coming or no consent behind them included. The landing page's demo RSVP wraps its dietary pills on a phone, as the real form does, and `DietaryPresets` takes `wrap` as a yes or no.

  When a host adds dietary requirements, a meal or an answer to a reply that holds the guest's or household's own consent, both records are now kept: theirs stays as they made it, and the host's confirmation is stored beside it with its version, time and OSN profile id. The guest's or household's next tick covers everything and removes the host's. Until then their consent box opens unticked, and the couple sees the reply as entered by a host.

  A host's no, or a plus-one's maybe, is refused when something it would delete arrives while it is being saved, whether or not the save names the reply it was made over. The API sends no dietary requirement for a declined reply, and a daily run clears any still stored. The Questions page says that a choice is taken, and beside a choice it counts only the answers the couple may read.

  The buttons on Guests → Edit, and the count on Guests → Households, keep clear of the page's tabs at every window width.

- Updated dependencies [3f0b660]
  - @cire/ui@0.13.3
  - @cire/dietary@0.3.1

## 0.44.2

### Patch Changes

- Updated dependencies [e4114c0]
  - @cire/ui@0.13.2

## 0.44.1

### Patch Changes

- Updated dependencies [0b26b91]
  - @cire/ui@0.13.1

## 0.44.0

### Minor Changes

- 59e9ab9: Every Cire site shows the whole monogram, crest and all, in the browser tab, and the host and vendor portals have a favicon for the first time. `bun run --cwd cire/invites favicon` writes all four `favicon.svg` files from `@cire/ui/brand/monogram.svg`, and each portal's is cached for a day. `@cire/ui/brand/monogram-small.svg` is gone.

### Patch Changes

- Updated dependencies [59e9ab9]
  - @cire/ui@0.13.0

## 0.43.7

### Patch Changes

- Updated dependencies [ddb81e3]
  - @shared/design-tokens@0.14.0
  - @cire/ui@0.12.1
  - @cire/theme@0.3.18
  - @shared/ui@0.31.4

## 0.43.6

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @cire/dietary@0.3.0
  - @cire/ui@0.12.0

## 0.43.5

### Patch Changes

- ac4c88f: A wedding invite's hero photo fades in as soon as it has downloaded, whether or not the page's scripts are running yet. The invite fetches its later parts only once the page has loaded, in every browser. The couple's colours are worked out once per scheme in the browser, and a cache may keep the redirect from the guest site's bare address for five minutes. The panel behind the couple's title follows one shared set of limits in every frame. `toneScheme` in `@cire/theme` takes the derived tokens instead of the seeds and preset.
- Updated dependencies [ac4c88f]
  - @cire/theme@0.3.17

## 0.43.4

### Patch Changes

- 60a6e09: The claim response's RSVP summary declares its dietary presets as the same closed list the RSVP schemas use.

  The three suites that drive the dietary picker share one viewport stub.

  The invite builder's first read and crop save send the organiser to sign in when the session has ended, as its other saves do.

- Updated dependencies [60a6e09]
  - @cire/ui@0.11.8

## 0.43.3

### Patch Changes

- Updated dependencies [d5ea041]
- Updated dependencies [53e845b]
- Updated dependencies [9e04756]
  - @cire/ui@0.11.7

## 0.43.2

### Patch Changes

- Updated dependencies [9acb191]
  - @shared/rp-auth@0.3.5
  - @cire/ui@0.11.6

## 0.43.1

### Patch Changes

- Updated dependencies [341325e]
  - @shared/design-tokens@0.13.1
  - @cire/theme@0.3.16
  - @cire/ui@0.11.5
  - @shared/ui@0.31.3

## 0.43.0

### Minor Changes

- e964d7e: An invite downloads its own frame's stylesheet and no other frame's, and the Worker runs only that frame's code. The gift list links the same stylesheet as its invite.

## 0.42.3

### Patch Changes

- 9c163d5: Move to Bun 1.5.0 and bun-types 1.5.0. The shared tsconfig no longer asks for declaration output, which no package emits, and the guest site's test type check runs the Astro content mapper. The host portal writes event dates as "Sat, 14 Nov 2026" whatever locale data the browser has.
- @cire/dietary@0.2.1
  - @cire/envelope@0.1.10
  - @cire/guest-email@0.1.1
  - @cire/invite-frames@0.3.0
  - @cire/theme@0.3.15
  - @cire/ui@0.11.4
  - @shared/design-tokens@0.13.0
  - @shared/legal@0.2.3
  - @shared/rp-auth@0.3.4
  - @shared/toast@0.4.3
  - @shared/ui@0.31.3

## 0.42.2

### Patch Changes

- Updated dependencies [6a0b785]
  - @shared/ui@0.31.3
  - @cire/ui@0.11.4

## 0.42.1

### Patch Changes

- Updated dependencies [7722c87]
  - @cire/ui@0.11.3
  - @shared/ui@0.31.2

## 0.42.0

### Minor Changes

- 4795c74: Rename Cire invitation designs to frames across the catalog, database, API, guest site, host portal, landing page and E2E flows, and add the free Atelier frame alongside Classic and Gala.

### Patch Changes

- Updated dependencies [4795c74]
  - @cire/invite-frames@0.3.0
  - @cire/theme@0.3.15

## 0.41.1

### Patch Changes

- @shared/rp-auth@0.3.4
  - @shared/ui@0.31.1
  - @cire/ui@0.11.2

## 0.41.0

### Minor Changes

- a79ea92: A wedding invite paints its first screen from its first response. Each design pack's hero styles are written into the page, and the full stylesheet loads after the hero without holding it up. A guest opening an invite with no envelope downloads about 13.5 KB before the first paint, where that took about 33.7 KB, and that page leaves out the envelope's style, script and button. A new `cire-invite-first-paint` flow holds the stylesheet back in both designs and checks the hero is already painted, and does not move when it arrives. Safari paints that first screen at once too, on an invite with no photo and a short story as on any other, because each page carries a small clear picture, which is what WebKit needs before it paints.

### Patch Changes

- Updated dependencies [a79ea92]
  - @cire/theme@0.3.14
  - @cire/ui@0.11.1

## 0.40.1

### Patch Changes

- d806f5a: Vendors mark the days they are available, tentative, booked or blocked on a calendar in the vendor portal, and couples see in the directory whether each vendor is free for each of their events. Opening a listing shows the vendor's calendar with the couple's event days marked. Booked and blocked days both reach a couple as Unavailable.
- Updated dependencies [d806f5a]
  - @cire/ui@0.11.0

## 0.40.0

### Minor Changes

- 4a6eccf: Cire's new brand replaces the star and the word "Cire". The host and vendor top bars draw the monogram with the "CIRE / WEDDINGS" lettering beside it, and the monogram alone on a phone. The landing nav draws both, and its link is named "Cire Weddings". The favicons on the landing and invite sites are the monogram's C and W. The artwork is three SVG files in `cire/ui/src/brand`, traced from the brand sheet until the vector files replace them. The host and landing pages preload only the font files their first screens draw. The upgrade dialog shows its price in the portal's working face with tabular numerals.

### Patch Changes

- Updated dependencies [4a6eccf]
  - @cire/ui@0.10.0

## 0.39.11

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.
- Updated dependencies [22219bb]
  - @cire/ui@0.9.2
  - @shared/rp-auth@0.3.3

## 0.39.10

### Patch Changes

- 2135816: The host portal's module rail names the plan on each locked row and counts what needs the host on the Guests, Checklist and Vendors rows. The replies, tasks and vendors each come from one shared read, and the replies stay live while the tab is in front. cire-api's `GET …/rsvps` now has its own per-user read limit of sixty a minute, apart from the export allowance. The other cire apps, and `@cire/ui`'s test stylesheet, gain the `--dur-count` motion token.
- Updated dependencies [2135816]
  - @cire/ui@0.9.1

## 0.39.9

### Patch Changes

- Updated dependencies [03403db]
  - @cire/ui@0.9.0

## 0.39.8

### Patch Changes

- Updated dependencies [771bcbd]
- Updated dependencies [9e24c6c]
  - @cire/ui@0.8.0
  - @shared/ui@0.31.1

## 0.39.7

### Patch Changes

- Updated dependencies [8a3ddd1]
  - @shared/ui@0.31.0
  - @cire/ui@0.7.16

## 0.39.6

### Patch Changes

- Updated dependencies [7b60479]
- Updated dependencies [7b60479]
  - @cire/ui@0.7.15
  - @shared/design-tokens@0.13.0
  - @shared/ui@0.30.0

## 0.39.5

### Patch Changes

- Updated dependencies [4a7946e]
  - @cire/ui@0.7.14

## 0.39.4

### Patch Changes

- Updated dependencies [97ef377]
  - @shared/ui@0.30.0
  - @cire/ui@0.7.13

## 0.39.3

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/rp-auth@0.3.2
  - @shared/ui@0.29.2
  - @cire/ui@0.7.12

## 0.39.2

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

## 0.39.1

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @cire/ui@0.7.10
  - @shared/rp-auth@0.3.1
  - @shared/toast@0.4.3
  - @shared/ui@0.29.1

## 0.39.0

### Minor Changes

- c19c5a2: A shared invitation link unfurls as a preview card in messaging apps: the page head carries Open Graph and Twitter tags, with the couple's hero photo as the image, or a fixed wax-seal card when there is none. The tab and preview titles use a middle dot in place of the em-dash, and so does the gift page title. The `cire-invite-edges` E2E flow fetches the page as four link-preview crawlers and checks the tags, the image and that no guest data is in the head.

  The gift-list page carries the same preview tags, and every preview image has alt text. `@cire/envelope` exports the placeholder seal's wax colours from `@cire/envelope/seal-colours`, which the preview card's script draws with. The hosts' privacy notice says that a messaging app keeps its own copy of a shared link's preview card, which deleting the wedding in Cire does not remove.

### Patch Changes

- Updated dependencies [c19c5a2]
  - @cire/envelope@0.1.10

## 0.38.2

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.

## 0.38.1

### Patch Changes

- 7205ea7: `@shared/ui`'s `DropdownMenu` runs on UI SDK's menu instead of Kobalte's, and keeps both looks, every row kind and `DropdownMenuHandle`. A trigger takes `render` in place of `as`; the menu takes `anchor` (an element, a point or anything with `getBoundingClientRect()`) in place of `getAnchorRect`, and `onOpenChangeComplete`, which runs once a close has finished; `DropdownMenuContent` takes `finalFocus` in place of `onCloseAutoFocus`. `@shared/ui/ui/exit-hold` leaves the exports: UI SDK keeps a closing panel drawn through its exit. A press outside only closes the menu; the page neither locks its scroll nor goes inert, and after a close, focus goes to `finalFocus`, else back to the trigger or what had focus before, unless another control has taken it. Tab is the exception: on a menu with a trigger, focus goes to the trigger and Tab moves on from there. The arrows, Home, End and typeahead pass over disabled rows, and letters no row starts with reach the page. The panel grows from the corner facing its trigger and, where the browser has the Popover API, paints in the top layer, so a dialog does not clip it. A separator is a `div` with `role="separator"`, a label a `span` naming its group, and a link row closes after the link's own click. `@cire/ui`'s message info opens on a right-click at the pointer, loads with the thread, closes when its message is deleted and gives focus back to the message, or once it has gone to the newest message left, else the reply box, else the line standing in for the messages (no messages yet, a failed read, or loading), which hands focus on to a message that arrives; its theme cross-fade drops a press on the page while it runs, ahead of any open menu; and it drops its `@kobalte/core` dependency. Cire's portal menus, musubi's account menu and theme toggle and the lab's stories move to the new props; `cire/vendor` takes UI SDK's layer stylesheet and depends on `@ui-sdk/core`. The token and stylesheet comments describe UI SDK's exit, and the end-to-end suite finds pulse's menu trigger by `aria-haspopup="menu"`.
- Updated dependencies [7205ea7]
- Updated dependencies [2349974]
  - @shared/ui@0.29.0
  - @shared/design-tokens@0.12.7
  - @cire/ui@0.7.9

## 0.38.0

### Minor Changes

- e8692e1: The RSVP form asks the couple's questions and the meal. Each guest who is coming answers for themself, the household answers its own questions once, and nothing is required. One tick covers the dietary requirements, meal choices and answers of everyone it names, and it unticks when someone new joins them, or when something new is given over an earlier agreement. A guest can clear any answer, and a no removes that guest's answers and says so first; the guest privacy notice says the same. A save sends only what was changed on the form. When another phone changed a reply or an answer meanwhile, the form stays open and says whose and what. The dietary pills wrap into rows at every width, phones included and in the read-only form too, instead of scrolling sideways.

### Patch Changes

- Updated dependencies [e8692e1]
  - @cire/dietary@0.2.1
  - @cire/ui@0.7.8

## 0.37.1

### Patch Changes

- d9cd22e: `@shared/ui`'s `Modal` plays its exit on Escape instead of closing at once: Escape and a backdrop press ask through `onClose`, which `Modal` now calls once per close, and a busy caller that ignores the request keeps the dialog open. A closing `Modal` takes no key or press until its exit ends, and keeps the focus where it was. Under reduced motion a `Modal` still fades in and out, its backdrop with it, but does not rise or sink, and cire's host, guest site and landing leave its panel out of their reduced-motion clamp. A `Modal` opened from closed gives the focus to a descendant marked `autofocus`; More filters opens on From and the guest list on its ×, as they did under `Dialog`. `Modal` decides after every popup inside it has taken its own Escape, gains `afterClose` for a caller that mounts it only while open, and exports `useModalClose()`. A new `@shared/ui/ui/modal-parts` module, free of Kobalte, adds `ModalHeader` (sticky, with the scroll-edge fade in the panel's own fill), `ModalTitle`, `ModalClose` and `ModalFooter`. The `scroll-edge-fade` utility in `@shared/design-tokens` inherits its header's fill under a mask. pulse's guest list and More filters move from `Dialog` onto `Modal`, rising as they open and playing the exit on every close. cire's event sheet, consent preferences, event drawer and image crop dialog play the exit on Escape and on their own close controls, and the dialogs that buzz on a close buzz once. cire's guest site, landing and vendor portal leave the new module out of their CSS. The image crop dialog stays open on Escape while a save runs, and the delete-wedding and unlock-code dialogs clear their field once their exit has ended. More filters' friends-only box is `@shared/ui`'s `Checkbox`. `ModalTitle`, `ModalFooter` and `ModalHeader` share their classes with `Dialog`'s parts. Musubi's band test reads the new fill; the lab gains a `Modal` with a header; the end-to-end suite holds More filters rising and halfway out on Escape. The lab's smoke test renders each headless story in a test of its own, so a slow or failing story is named and no one test carries the time of all of them.
- Updated dependencies [be37fc2]
- Updated dependencies [be37fc2]
- Updated dependencies [d9cd22e]
  - @shared/ui@0.28.0
  - @shared/toast@0.4.2
  - @shared/design-tokens@0.12.6
  - @cire/ui@0.7.7

## 0.37.0

### Minor Changes

- 29ffbe2: Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. The log row is the claim on an email, so two sends at once mail nobody twice and a send cut off leaves nothing unlogged. Confirmation emails are limited per mailbox in each wedding and, each day, per mailbox over every wedding, per host profile, and per host profile and mailbox. A send tells the host that an address was asked to confirm, never what came of it; the log keeps that. The emails show the wedding's name only when it is a plain name.

  A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. A stop made there covers every seat of that account in the wedding, and stays with the seat when the guest unlinks. When a host takes the link off, or a linked guest is deleted and added again, the guest's own address is confirmed afresh before any other email. So is an address a linked guest had earlier, unless another guest still has it. `POST /api/account/link` links only the guest the account names, or on a confirmation (422 `other_guest_matches` or `confirmation_required`, then `confirmedGuestId`), and a new host route, `DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`, takes an account off a seat.

  Adds the `guest_comms_log`, `email_confirmations` and `email_confirmation_asks` tables, `guests.email_confirm_after`, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, an index on `owner_notice_budget.day`, and the optional `CIRE_GUEST_LINK_SECRET`. `@shared/osn-auth-client` reads `email_verified` and gives a relying party only a proven address. osn-api's session revoke to cire names the account as well as the profile. The guest and host privacy notices name Resend and say how guest email works.

  On the invitation, the musubi link box asks "Are you {guest}?" when the account's name is another guest's or nobody's, and switches the household to the guest it suggests on a yes. The "Wedding emails" box says when emails to the address are stopped, with "Start emails again", and when they go to the linked account instead. The API tells it with `member.delivery` on the claim, restore and member-choice answers, and `delivery` on a saved address and an unlink. The unsubscribe and confirm links each have their own pages, the limit included, and share a shell with the reply digest's stop page. The guest privacy notice has a section on emails about the wedding, every email document says its language, and paragraphs on the legal pages stand apart.

  A guest's email address may not start or end with a dot, or hold two together, in the part before the `@`, with or without a `+tag`. The invitation, the guest editor and a sheet refuse one; an address already stored stays as it is, and the guest editor checks only one the organiser changed.

### Patch Changes

- Updated dependencies [29ffbe2]
  - @cire/guest-email@0.1.0
  - @cire/ui@0.7.6

## 0.36.5

### Patch Changes

- 50d7fc9: The guest privacy notice names meal choices and the answers to a couple's own RSVP questions: what they are, the consent they rest on, who may be given them, how long they are kept and how to take them back. The hosts' notice and the privacy overview name them too. Paragraphs on both sites' legal pages stand apart.
- Updated dependencies [50d7fc9]
  - @cire/ui@0.7.5

## 0.36.4

### Patch Changes

- cf828a6: The API lets a couple on Gold ask guests their own questions with the RSVP, per event: a meal choice, a pick from a list, a yes or no, or free text. Guests answer through the claim and RSVP routes, for themselves, the household and a plus-one, and an organiser can record answers for them. An answer is stored only under a consent wording that names it, and shows only while its reply attends under that consent. A household sees its own answers whether or not a question is still asked, and can clear them at any tier. Co-hosts read the answers with meal counts; owners download `rsvp-answers.csv`, `catering.csv` and `catering-totals.csv`, and find them in the wedding download. `seating.csv` gains Meal, Dietary and Dietary Notes columns, and lists a plus-one straight after the guest who brought them; a line under its button on the seating chart says the file includes meals and dietary needs. Renaming a plus-one clears their answers with their dietary needs, the yearly guest-data sweep deletes answers, and `grant-tier.ts --lower` refuses a wedding that holds answers unless told `--allow-answers`. The RSVP routes read at most 256 KB of a body and the question routes 32 KB, and answer 413 past that. The database holds a reply's status and consent source to their known values. The logger redacts free-text answers. No screen asks a question yet. The invite's dietary consent wording is unchanged and comes from `@cire/dietary`; the RSVP sheet's Save draws with the shared button, so it presses as Cancel beside it does.
- Updated dependencies [cf828a6]
  - @cire/dietary@0.2.0
  - @cire/ui@0.7.4

## 0.36.3

### Patch Changes

- Updated dependencies [841861e]
- Updated dependencies [841861e]
- Updated dependencies [e45c9b2]
  - @cire/ui@0.7.3
  - @shared/ui@0.27.0

## 0.36.2

### Patch Changes

- Updated dependencies [3caca19]
  - @shared/ui@0.26.0
  - @shared/design-tokens@0.12.5
  - @cire/ui@0.7.2
  - @shared/toast@0.4.1

## 0.36.1

### Patch Changes

- Updated dependencies [973346b]
- Updated dependencies [973346b]
  - @shared/design-tokens@0.12.4
  - @shared/ui@0.25.1
  - @cire/ui@0.7.1

## 0.36.0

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
  - @cire/dietary@0.1.8
  - @cire/envelope@0.1.9
  - @cire/guest-email@0.0.4
  - @cire/invite-designs@0.2.15
  - @cire/theme@0.3.13
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3

## 0.35.35

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3
  - @shared/rp-auth@0.2.19
  - @shared/toast@0.3.20
  - @shared/ui@0.24.3
  - @cire/theme@0.3.13
  - @cire/ui@0.6.21

## 0.35.34

### Patch Changes

- 5d337e7: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [7434743]
- Updated dependencies [5d337e7]
  - @cire/dietary@0.1.8
  - @cire/envelope@0.1.9
  - @cire/guest-email@0.0.4
  - @cire/invite-designs@0.2.15
  - @cire/ui@0.6.20
  - @cire/theme@0.3.12

## 0.35.33

### Patch Changes

- Updated dependencies [be28952]
  - @cire/ui@0.6.19

## 0.35.32

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @cire/envelope@0.1.8
  - @cire/invite-designs@0.2.14
  - @cire/ui@0.6.18
  - @shared/design-tokens@0.12.2
  - @shared/legal@0.2.2
  - @shared/rp-auth@0.2.18
  - @shared/toast@0.3.19
  - @shared/ui@0.24.2
  - @cire/theme@0.3.11

## 0.35.31

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.
- Updated dependencies [7383fc6]
  - @cire/dietary@0.1.7
  - @cire/envelope@0.1.7
  - @cire/guest-email@0.0.3
  - @cire/invite-designs@0.2.13
  - @cire/theme@0.3.10
  - @cire/ui@0.6.17

## 0.35.30

### Patch Changes

- Every `Button` variant presses: while a pointer, a held Space or a held Enter holds it, it scales to 0.97 on `--dur-fast` and `--ease-out` and eases back when let go. Never while `disabled`, `aria-disabled` or `aria-busy`, and never under `prefers-reduced-motion: reduce`. Enter, which sets no `:active` in Chromium, marks the button `data-enter-press` while held and lets go on its keyup, the button's blur or the window's, so a press is never left on. A chosen `choice` or `glass` keeps its colours on `--dur-base` and presses on `--dur-fast`. The host portal's `DESIGN.md` records the press as the owner's choice, and the guest site's adds it to its motion table and its reduced-motion gates; both say whether a tap on iOS Safari shows it is unverified.

## 0.35.29

### Patch Changes

- The organiser and vendor portals give the warning toast's triangle an amber fill with a dark "!" in the light theme (`--warn-mark`, `--warn-mark-ink`), held to 3:1 on the toast and 4.5:1 for the "!". The guest site's toast contrast test measures the new SVG tone mark: its disc against the toast, and its cut-out, read from pixels, against the disc.

## 0.35.28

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

## 0.35.27

### Patch Changes

- Tests that polled a spy or a recorder now await the event itself: `claim-code` and `BudgetView`'s per-head mount await a promise their mock resolves when called, then check the call count once; the Gilded wave's deadline test awaits the frame request and moves fake time 50 ms on, as before; the cire nav flow arms `page.waitForEvent("dialog")` before the click that prompts. No shipped code changes.

## 0.35.26

### Patch Changes

- The invite claim form's Turnstile challenge draws in the invite's own scheme, light or dark from the welcome section's surface, instead of the device's. `@cire/theme` adds `toneScheme`; a theme that arrives after the challenge is drawn draws it again unless it is solved.

## 0.35.25

### Patch Changes

- The event sheet's swipe takes its rubber band and its settle spring from `@shared/ui/lib/spring`, unchanged.

## 0.35.24

### Patch Changes

- Cut 104 test cases that another test or an end-to-end flow step already proves, each seen to fail with the source line it guards broken.

## 0.35.23

### Patch Changes

- Each module's title in the host portal stands alone, without its one-line description under it; the sidebar, the phone menu and the command palette still show the descriptions. The Overview's "Attending by event" card shows each event's figure alone, on one line, and cuts a long event name short on a phone instead of pushing the card off the screen. The Budget card dates its next payment as What's next does ("25 Oct", not "2026-10-25"). On a guest's invite, an event image or closing image that fails to load no longer leaves an empty frame: the event card draws as it does with no image, and the closing section keeps the couple's note without the band.

## 0.35.22

### Patch Changes

- The four cire stylesheets stop generating `@shared/ui`'s `Dialog` classes, which no cire page draws (cire's dialogs are `Modal`), now that the shared `Dialog` carries a sticky header and a scroll-driven fade.

## 0.35.21

### Patch Changes

- Cire's legal pages say who sells the plans and how. The terms, refund policy and privacy notices name Cire as the seller, with Stripe taking the payment, and describe the Gold and Crimson plans rather than add-ons. The terms add a minimum age of 18 for organisers and vendors, a vendor section, GST-inclusive prices, an AUD 100 liability cap that never reduces a refund, and New South Wales law with its courts. The hosts' notice names Stripe for plans and for registry gifts, and says how long purchase, sale and refund records are kept. The guest notice gives a purpose and basis for the reply-change record, who sent each reply, seating and gifts. Privacy pages send requests to privacy@englishstventures.com; the terms, the refund policy, the refund email and the refund notice in the portal send everything else to hello@englishstventures.com. No notice says the pages load fonts from Google. The pricing section lists the envelope among what Crimson adds.

## 0.35.20

### Patch Changes

- Every checkbox and radio drops `align="start"`: `@shared/ui` now sits every box on its label's first line.

## 0.35.19

### Patch Changes

- Cire's dev tier gets its own Chrome origin-trial tokens: `@cire/build-tools/origin-trial` holds an `HTMLInCanvas` and a `WebMCP` token for the dev zone and its subdomains beside the production ones. The guest site sends both `HTMLInCanvas` tokens in its `Origin-Trial` header and the organiser portal's `_headers` both `WebMCP` tokens, so the envelope opening and the portal's agent tools work on the dev hosts as on production. The token test checks each token's Chrome signature and that none is third-party.

## 0.35.18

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

## 0.35.17

### Patch Changes

- Two `RsvpPanel` unit tests find each consent box, and the Save button, once and reuse them, rather than repeating a lookup by accessible name after every step. Each such lookup reads the name of every checkbox in the sheet, 34 of them for a household with a plus-one, so the refusal test spent most of its time looking up the same two boxes twelve times. Both tests keep every assertion they made; after the failed send, the refusal test looks both boxes up once more and requires the nodes it held. No runtime change.

## 0.35.16

### Patch Changes

- Each cire stylesheet maps the contract's new scrim role, `--ui-scrim`, to its deep ground at 72%, so `Modal`'s backdrop paints exactly the colour it painted before `Modal` read the role. A browser case in the host portal and the guest site holds the backdrop to that colour in each theme and palette, and the vendor portal's token test holds the four stylesheets to one line.

## 0.35.15

### Patch Changes

- The cire stack declares cire-api, the guest site, the database and both buckets on production, adopting each by its existing name, so every cire Worker deploys through the stack. A release migrates the database with Wrangler before the deploy, and production secrets stay on the Worker. `read:live` reads what the stack's adopted resources hold live, for the plan guard and for the check after a deploy. cire-api has no hand-deploy script, and the guest site's build ships through the stack on every tier.

## 0.35.14

### Patch Changes

- The event sheet's swipe settles on a CSS transition instead of the `motion` library, and `motion` leaves the guest site. At release the sheet samples the same critically damped spring — a 0.3s response, started at the finger's speed — into a `linear()` easing and runs it as the panels' and the badge's transition, so a flick still carries on and a slow release still does not jump: the first frame after release moves at the speed the finger had, and a flick fast enough to pass the panel's rest stops on it. An engine without `linear()` (Chrome before 113, Safari before 17.2) gets a `cubic-bezier()` with the same first slope that never passes the rest and, released moving away from it, runs no further the wrong way than the spring. The settle's time now follows `--motion-scale`, and the reduced-motion clamp lands it at once, so the sheet no longer checks `matchMedia` for it. A touch on a settling swipe still catches the panels where they are on screen. The event sheet's client chunk is 17910 bytes gzip smaller (37593 to 19683). The SSR stub that kept `motion` out of the Worker goes with it.

## 0.35.13

### Patch Changes

- The bloom fill on Respond, the tick drawn behind it and the hero scroll cue's entry and drift now run on the site's motion tokens and follow `--motion-scale`. The tick and the cue's fade run on `--ease-out` and the cue's drift on `--ease-in-out`, in place of the browser's keyword curves; the fill already ran on `--ease-out`. Every one of their times, and the hold that ends the tick's draw, is multiplied by `--motion-scale`, so slowing the site to judge motion frame by frame slows these with everything else. At the default scale nothing changes in length. `motionScale()` moves from the unlock reveal into `src/lib/motion-scale.ts`, which both read.

## 0.35.12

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

## 0.35.11

### Patch Changes

- Guests see the dietary section, the gift page's own amount, a gift's reserve form and the chosen member's email and musubi boxes grow open instead of dropping in between two frames, and the calendar and maps menus pop open from their trigger.

  Each block opens through `@cire/ui/reveal`: its height grows from nothing as it fades in, on the slow rung of the site's ladder (320ms on touch, 200ms at a desk), and it closes at once, because it holds fields. A block that is open when its state is restored — a reply on file, a household reopened from its session — paints open, with no motion. When the reserve form closes with focus inside it — Cancel, or Confirm once the reservation lands — focus goes to the card's Reserve or Change button, or to the gift's title when another household took the last one. A refused claim that leaves the form open puts focus back on Confirm.

  `Reveal` takes a `pace` of `"base"` (the default) or `"slow"`. It now clips at its wrapper, whose edge grows with the opening, rather than at the row inside it, which Chromium sizes against the wrapper's own height and so lags behind it; and it keeps 4px of room inside the clip, so a focus ring at the content's edge stays whole, the "Anything else" field's included. That room takes no taps, shut, opening or open, so a tap on the bottom of the control above a `Reveal` reaches it.

  The link menus scale up from 0.96 and fade in from the corner at their trigger, on `--dur-base` and `--ease-out`, and close at once.

## 0.35.10

### Patch Changes

- The guest site has a `DESIGN.md`: what the couple chooses and what the house keeps, its colour, type and corner rules in brief, and its motion rules in full — the duration and easing ladder, what moves on which rung, the choreography that keeps its own time, what must not move, and the reduced-motion clamp. No code changes.

## 0.35.9

### Patch Changes

- Chrome origin-trial tokens for `cireweddings.com`. Every server-rendered
  guest-site response carries the `HTMLInCanvas` token, so the invite envelope
  runs in stable Chrome without a flag; the organiser portal carries the `WebMCP`
  token on every path. `@cire/build-tools/origin-trial` holds the tokens and a
  decoder, and its tests fail within 14 days of a token's expiry. The notes that
  said Chrome 157 turns HTML-in-Canvas on now say the date is not confirmed.

## 0.35.8

### Patch Changes

- `Disclosure` grows open: the box rises from its summary row to its full height while the body fades in and drops 4px, all on the app's `--dur-slow` and `--ease-out`, and a nested one grows the box round it on the same frames. The body is clipped only while it grows. It still closes at once, opens at once under reduced motion, and opens at once with the fade alone in an engine without `interpolate-size` (Safari, Firefox). `createAutoSize` follows a disclosure growing inside its frame with no transition of its own, so a host module panel under 480px does not trail the growth and cut its own foot. The host's disclosure test and the guest site's reduced-motion test read the opening frame by frame, and a new host test reads it inside the module panel's frame.

## 0.35.7

### Patch Changes

- The guest invite's unlock reveal runs on CSS keyframes instead of the `motion` library. The code form now closes at once instead of fading and lifting away, so its field and button never take input in a box that is going away; the welcome rises with its heading's shimmer, and the events rise with their cards one after another, on the same times and distances as before in both design packs. Every rise now runs on the house `--ease-out` curve, gala's included, in place of gala's own curve; the two differ by less than a frame. One sequence (`components/unlock-reveal.ts`) orders the steps for both packs; each step's timing is a per-pack custom property in `global.css`. The reveal leaves no inline style on the code form, and the events section and cards keep no inline `transform` after it. `LoginSection` drops its `formRef` prop, which only the reveal used.

  `motion` stays a dependency for the event sheet's swipe spring, and is now the only import the SSR stub covers.

## 0.35.6

### Patch Changes

- Leave `@shared/ui`'s new `orb.tsx` out of each site's Tailwind scan
  (`@source not`), since no cire page draws the orb. Each stylesheet builds the
  same CSS as before.

## 0.35.5

### Patch Changes

- New rule `house/no-literal-motion`, at `error` in product `src/`: a written duration, delay or easing in a `transition` or `animation` (class strings, style objects, injected stylesheets, vendor-prefixed properties included), Tailwind's `duration-*`, `delay-*` and `ease-linear` and their arbitrary forms, Tailwind's `ease-in`, `ease-out` and `ease-in-out` wherever they read Tailwind's own curve rather than an app's theme token (everywhere but cire, and `ease-in` in cire too), and `transition-all` are reported, so a motion reads the token for its job. Its matcher, `scripts/lib/motion-literals.ts`, also runs over `.css` and `.astro` files through `scripts/check-motion-literals.ts`, which CI runs. In cire, the hero fades, the scroll cue, the closing band, the marketing site's reveal, fan and cross-fades and the envelope's prompt now scale their durations by `--motion-scale` like every other cire duration, which changes nothing on screen; the envelope's prompt fades in on cire's `--ease-out`. The RSVP fill's sweep and the envelope's cover keep their written times, each with its reason: both are timed with script. The `cire-invite-envelope` flow now checks that a phone lays out only the hero's narrow crop layer and a desk only the wide one, each fading on 0.7s.

## 0.35.4

### Patch Changes

- Once a wedding's RSVP deadline has passed, a guest cannot add or change their own email address: `PUT /api/claim/member/email` answers 403 `rsvp_closed`, except for an address the same guest removed, which they can put back. The invite shows a stored address with its Remove button alone and no form, and offers a removed address back in one read-only form. Removing an address stays open, and the hosts' own import and change routes are not affected. The guest privacy notice says so.

## 0.35.3

### Patch Changes

- Stop exporting symbols used only inside their own file, and delete declarations nothing reads. No behaviour changes.

## 0.35.2

### Patch Changes

- Drop dependencies no file imports: the direct `@vitest/browser`, which `@vitest/browser-playwright` already brings in, and `@capsizecss/metrics`, whose font metrics are copied into `global.css`. No behaviour changes.

## 0.35.1

### Patch Changes

- The FAQ tests in both design packs, and in the browser tier, load the pack's lazily imported `FaqSection` before they run. The first FAQ test no longer pays the chunk's first transform inside its one-second `waitFor`, which a loaded CI runner overran.

## 0.35.0

### Minor Changes

- A couple can list a group gift — one item several households give money towards, which the couple buy themselves. Its target is soft: gifts may pass it, and nothing caps or refunds them. Guests see its name, picture and words and that it is a group gift, never its target, its total or who gave.

  - `@cire/api`: `POST /registry/items` takes `allowPartial: true` on a cash fund with a `targetMinor`, and refuses it on a gift to reserve or with no target with `400 invalid_item_fields`; an edit cannot clear a group gift's target. Every organiser read of an item carries `raised` — what a group gift has received, in the wedding's currency, and how many gifts — from the same statement as the wedding's total, and an edit learns it in its own `RETURNING`. The guest list marks a group gift `groupGift: true` among the funds. `cire.registry.item.write` counts `kind: group_gift`. The settle, fail and refund webhook writes carry the status they read in their `WHERE`, so two deliveries for one gift cannot put a received gift back to pending, close it as failed, or lower what was refunded. A settle or expiry that finds the gift already moved while attaching its session logs a warning that says so, kept apart from the error for a session another gift holds.
  - `@cire/db`: migration `20261105014325` adds two triggers that refuse `allow_partial` on anything but a cash fund with a target. The dev seed lists a group gift.
  - `@cire/host`: the gift list adds and edits group gifts. A group gift's row shows what has come in against its target, what is left, and whether the target is reached or passed; the gifts tab lists every group gift together. After the yearly sweep only the target shows. A group gift an older API saves as a plain fund is deleted at once. The settings tab names group gifts beside cash funds where it says why they do not count towards publishing, and where it says guests are offered none.
  - `@cire/invites`: the money panel marks a group gift and says the couple buy it with what comes in. A closed one is said in its own words.
  - `@tools/e2e`: the money wedding has a group gift past its target and one at it; the money flow reads both rows, adds a third through the form, edits its target, and finds all three on the gifts tab.

## 0.34.20

### Patch Changes

- `@cire/ui` gains `SkeletonOutline` (`@cire/ui/skeleton-outline`): a loading placeholder that is the view's own row, rendered from a typed sample and drawn hollow. Each run of words is a bar the height of its letters, one per wrapped line with a 4px corner at both ends; a boxed control, a meter or a picture, or a part marked `data-skeleton="block"`, is one block, and a button marked `data-skeleton="text"` (`CardCtaButton` now carries it) draws its words; a glyph is a small block; frames, hairlines and grounds stay as they are. Everything it draws is the ink at 10% and pulses on the loaders' timing. It moves each run of words into an inline span once and lets CSS draw the rest, so nothing is measured. The guest site, the marketing site and the vendor portal leave it out of their Tailwind scan. The host's `DESIGN.md` records the look (§4, Hollow rows; §7).

## 0.34.19

### Patch Changes

- Cire's own links reach each page of its sites in one request. The marketing site's footer, privacy row and legal pages, the guest site's privacy and terms links, the portals' sign-in redirects and the claim page, and cire-api's vendor claim email and sign-in failure landings all name the page with its trailing slash (`/privacy/`, `/login/`, `/claim/?token=…`), the address the sites serve it at, rather than the slash-less address that Cloudflare's asset server redirects. A check after the build fails on any such link that drops the slash.

## 0.34.18

### Patch Changes

- The portals speak one pill language. Every bar's action is 28px and every button beside a form field 34px through `Button` itself, with no height class at a call site. A filter rests on the glass track's look, led by a magnifier, and shows its strong edge under the pointer and with focus. A scheme preset, the preview's Desktop and Phone and a crop's shape wear the strip's glass; a code-style card and a design card take the chosen answer's gold edge and ring. Every icon button that stands alone in the chrome — the reply key, the downloads, Add household's icon form, the getting-started guide's Dismiss — and ⌘K is `Button`'s `bar`: under the pointer its ground lifts to the surface at 60% in the body ink with a gold edge, and the open reply key stands on the raised surface. The module drawer's own × is borderless, as the event drawer's is, since it belongs to the frame it closes. The RSVPs page draws no "Replies at a glance" intro: a hidden heading names the view, and its download sits in the bar after the reply key. Every floating panel — every menu, popover and the command palette — sits on the raised surface, lit by the inner lip, on the floating shadow. The run sheet's days and the seating groups lead with muted eyebrows and Security's heading is light. ⌘K is a 36px pill with a 16px magnifier, the empty wedding slot a dashed tile in the grid beside the list of weddings rather than one of them, and both Preview buttons the portals' outline. The vendor directory no longer draws its closed listing dialog as an empty box over its filters. A reply's question mark sits in the middle of its circle. Every colour change names its properties. On the guest site the RSVP sheet's Cancel and Save stand at the answer pair's height, and the closed gift page says its way back once.

## 0.34.17

### Patch Changes

- A ticked dietary pill now wears the answer pair's chosen look: a gold edge, the word in readable gold and a 2px ring, with no wash, where before it carried a fill no stylesheet defined and showed only its edge. Under the pointer an unticked pill goes halfway, a hover runs on the fast step with the house curve and a tick on the base step, and its focus is the house outline 2px off its edge, with room in the phone's scrolling track so neither the ring nor the outline is cut, and that track opens at its start, its first band's label in view, rather than snapping past it. A band's label and the organiser's trigger words take the secondary ink, which they asked for under a name the contract never had, and the trigger takes `Button`'s 34px `form` size.

## 0.34.16

### Patch Changes

- A segmented strip's hover now comes and goes on the fast step with the arriving curve, while a choice being made still arrives on the base step with the in-out curve, the glass's own: one motion rule for every chosen change and every hover in the portals. The glass's look moves to its own module, `@cire/ui/lib/glass` (`GLASS_FILL`), which the invite builder's phone pill reads; the guest site and the marketing site leave it out of their stylesheets, as they leave out the strip, and a test on each holds that.

## 0.34.15

### Patch Changes

- Both portals draw an enquiry thread with `@cire/ui`'s `MessageThread`: oldest first in timed segments, a phone tap for a message's time, a right-click or Shift+F10 for its info, and a one-line reply box whose send button appears once there is something to send. The guest site and the marketing site end on `@cire/ui`'s footer — the couple's names or the Cire logotype, the legal links in sentence case, the build's version on both — and render their legal pages through `@cire/ui`'s legal layout; the marketing build receives `PUBLIC_BUILD_SHA`. Both portals' account menus end on the build's version, and their deploy builds receive `PUBLIC_BUILD_SHA` too. The portals take their auto-size, theme and haptics helpers from `@cire/ui/lib/*` with their own storage keys, and reach `web-haptics` only through `@cire/ui`.

## 0.34.14

### Patch Changes

- Both portals draw `@cire/ui`'s parts for their chrome: the top bar's wordmark and its boot-bar copy, which now land in the same place; one sign-in page, "Cire · Host portal" and "Cire · Vendor portal" over a roman heading and the opaque card, which shows "Connecting to musubi…" after the press and resumes on the page a sign-in bounced someone off; and one avatar for the faces on a task, both account triggers and the guest site's account card. A declined or failed sign-in on a portal now lands on that portal's sign-in page with its notice, and a sign-out goes to a plain sign-in page.

## 0.34.13

### Patch Changes

- The guest site's and the marketing site's stylesheets leave out the portals' sign-in page, which neither site draws, so both stylesheets stay byte for byte what they were.

## 0.34.12

### Patch Changes

- The guest site's and the marketing site's stylesheets leave out `PersonAvatar`'s classes until a page draws it, so both stylesheets stay byte for byte what they were.

## 0.34.11

### Patch Changes

- The guest site's and the marketing site's stylesheets leave out `Wordmark`'s classes, which neither site draws, so both stylesheets stay byte for byte what they were.

## 0.34.10

### Patch Changes

- Every portal menu is the shared `DropdownMenu` on its accent look — the account menus, the wedding switcher, the seat menu and the household menu — with radio theme rows, the shared switch on the haptics row and muted eyebrow labels; the guest site's link menu takes the shared touch rows. Every segmented control is `@cire/ui`'s glass `SegmentedTabs`: a module's views, the Edit modes, the RSVP page's events and the vendor portal's views. The invite builder becomes four views in the module's strip — Template, Style, Content and Codes — with Content's sections a second strip in the view bar, and on a phone one glass pill and a menu of every place; the invite message moves into Codes, which editors now open, and a move between the views keeps the draft without asking. The RSVP page's reply filter is one more glass strip of radios — All and each reply with its mark and count, a reply staying chosen until All clears it — whose replies show as their marks on a phone. The vendor portal declares the spring and no longer depends on Kobalte directly. An invite builder whose read fails says so in place of the builder, and a reload that fails after an upload keeps the builder and says so beside the save button.

## 0.34.9

### Patch Changes

- The guest site's and the marketing site's stylesheets leave out `SegmentedTabs`' classes, which neither site draws, so both stylesheets are byte for byte what they were before the strip arrived.

## 0.34.8

### Patch Changes

- The guest site's and the marketing site's stylesheets leave out the shared menu's classes, which neither site draws: the guest site skips `DropdownMenu`'s and keeps the touch rows its link menu will take, and the marketing site skips both.

## 0.34.7

### Patch Changes

- Every cire checkbox and radio but the radio cards and the gift panel's hidden choice radios is `@shared/ui`'s `Checkbox` or `RadioGroup` drawing the browser's own box: labels in body ink — consent statements included — 8px from the box, radios 16px apart in a row and 8px in a column, a consent's note under it and the privacy choices' summaries inside their labels. The run-time radios lose their brand ink, the organiser's email attestation sits in the accent `Notice`, and the gift list's visibility radios are one group named once.

  Every portal form field takes the shared `form` or `form-compact` size and every filter `sm`, so `FORM_FIELD_CLASS` and `FILTER_FIELD_CLASS` are gone; the date picker's trigger is the shared field box at `form`, with its edge and focus; the read-only date and invite link are read-only `Input`s at `form`, in full ink and named by their labels; and the dietary picker's trigger is 34px too. The guest site's and the demo's twelve text fields are the shared ink fill at the touch size: 46px with 16px type on a phone, 44px from 640px, the code in centred capitals and the gift amount centred. The four file pickers are `FileInput`, the invite picture's named and its row's buttons 34px; the guest and marketing sites leave its rules out of their CSS.

## 0.34.6

### Patch Changes

- Cire's buttons and links take `@cire/ui`'s parts. A link inside a sentence is `proseLinkClass`: underlined at rest, in the readable gold or, for a way round to another screen, the muted ink; the invite message's links to other screens are links with real addresses, and every link that opens a new tab says so in hidden words. A link that stands alone is a pill: in the organiser portal `LinkPill`, 28px, with a mark for a website, Instagram, a map or Pinterest that becomes a 28px circle in a narrow row and names itself in a title under the pointer, hidden words naming whose place it is (an event's Maps and Pinterest name the event), and a spoken "opens in a new tab"; on the guest site an `outline` pill at the 44px floor. The RSVP table's reply key and the guest sheet's close × are `Button` `round` discs. The guest sheet's Attending and Not attending, and the marketing demo's, are `Button` `choice`: the chosen answer wears a 2px gold ring, a locked pair keeps its look while a reply saves, and the pair stacks in a narrow box.

## 0.34.5

### Patch Changes

- Cire's error lines, standing notes, badges, tags and run-sheet flags are drawn by the shared parts. Every hand-written error line is an inline danger `Notice` with a circled icon and the word "Error" read before it; on the Classic invite's centred column a one-line error stays centred and a longer one runs from the form's start. An error line about one field — a refused claim code, a missing first name, an address the server refused, an unticked consent box, a missing price — is named by that field, which is marked invalid while the line is about it; in the portal that turns the price box's border red. The palette's notes, the RSVP sheet's closed and preview notes and the sign-in and demo preview notes are small `Notice` boxes, and the palette's contrast warning is a warning. Every gold note a guest sees sits on the plain surface: the preview notes, and the gift page's payment, signed-out and "You reserved" notes, now `Notice` accent notes with no fill; the plus-one, email and musubi boxes keep their gold rule and drop their fill; the account's initial, the chosen RSVP answer, the chosen gift amount and fund, and a legal page's placeholder drop theirs too. "You reserved" breaks a long name instead of running out of its card. The bordered pills — the top bar's and a co-host's role, "Connected", "New", an invite section's state, "Applies immediately", a seated guest's reply, "RSVPs closed" — are outlined `Chip` pills; the category and status tags are `Chip` tags, a gift that has ended ("No longer coming", "Refunded") outlined in red; the run sheet's flags are `Chip` tags. The role badges explain themselves on hover instead of through a `title`. The vendor portal's design notes say so. In the light theme the portals' error red is a step darker (`oklch(46% 0.15 25)`), so an error box or line reads at least 4.5:1 on every ground they set one on, a card's sunk well included; the dark theme keeps its red.

## 0.34.4

### Patch Changes

- Cire's cards, small-caps labels and disclosures now come from three `@cire/ui` parts in all four apps. Twenty-eight hand-drawn cards take a padding step, a fill and a tone from `cardClass`; the portal's filter bars and add forms share one class. Sixty hand-written labels and `CardEyebrow`'s eleven calls render `Eyebrow`, at one letter-spacing (0.16em) in the readable gold, or the secondary ink where they were the dim gold; the marketing site's own eyebrow rule goes. The seven hand-written `<details>` render `Disclosure`: change history, the import guide and its tips, the invite builder's two field disclosures and "Arrange tables" in the host portal, the guest FAQ and the marketing FAQ. The host and guest stylesheets drop their `details-in` keyframe. `CardEyebrow` is removed from `@cire/ui`.

  Changes a reader will see: labels move to the one letter-spacing and the readable gold; the getting-started guide loses its gradient for the accent rule; the import tips lose their gold tint; disclosures take the sunk fill and a turning marker; the FAQs' `+` takes the question's size; the marketing FAQ's question takes the site's focus ring. The getting-started steps now wrap inside their tiles rather than running over the next one.

## 0.34.3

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

## 0.34.2

### Patch Changes

- - `@cire/vendor`: the account avatar image is requested with no `Referer`.
  - `@cire/host`: the account avatar image in the top bar is requested with no `Referer`, as a co-host's face already is.
  - `@cire/invites`: the guest site's account avatar is drawn only from an `https:` URL; any other URL draws the initial.

## 0.34.1

### Patch Changes

- `Button`'s corner now comes from a role each app sets, ready for pill actions, and its labels are no longer uppercased. The corner leaves the shared base and is chosen once per variant and size: every action variant takes `rounded-ui-control`; `chip` takes `rounded-ui-pill`, so it stays round beside the event sheet's round close button whatever an app maps `control` to; `tile`, `field` and the `swatch` size take `rounded-ui-field`. Each class string carries exactly one corner, `base:`-prefixed, so a caller's plain `rounded-*` still wins. The boxed sizes drop `uppercase` and wide tracking for a medium weight at normal tracking, and the `sm`, `md` and `lg` side padding widens a step so the round ends sit balanced. A hover now fades only the text, background, border and underline colours, over the app's `--dur-fast` (100ms in an app that sets none), so the focus ring shows the moment focus lands rather than fading in. The exports are unchanged. Until each app maps `--ui-radius-control` to a pill, its buttons keep their current corner. Labels show as each call site spells them, with no uppercase transform; call sites that still write Title Case, such as "Event Details", keep it until their text is rewritten. In `@cire/invites`, the event card's browser test now measures the wrapped action row on a 320px phone, and the two-column desktop card at 1280px, where the labels sit side by side.

## 0.34.0

### Minor Changes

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

## 0.33.4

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

## 0.33.3

### Patch Changes

- Move `solid-js` from 1.9.15 to 1.9.18. The module shell test's stand-in for
  the organiser app now writes the module and its sub in one batch, as the app's
  single route write does. Unbatched, the shell briefly rendered the new module
  on the old sub, and with 1.9.18's `lazy()` keeping the builder loaded that
  stop mounted it synchronously.

## 0.33.2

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

## 0.33.1

### Patch Changes

- The host Checklist no longer draws a line across the top of its panel: the starter checklist's closed preview dialog lays out nothing (the fix is in `@shared/ui`'s `Modal`). The same fix stops the vendor directory's listing dialog and the invite builder's preview dialog laying out while closed, and gives the guest site's sheets back their entry transition. Browser tests pin the checklist and the sheet.

## 0.33.0

### Minor Changes

- Motion follows the input. With a mouse or trackpad the organiser and vendor portals run their durations at 90, 150 and 200ms instead of 120, 200 and 320ms, so the checklist's assign popover and `Modal` open in 200ms; touch keeps the longer timings. The profile menu, wedding switcher, date and colour pickers, seat menu and module card scale and fade in (`menu-pop`), the invite builder's narrow section menu fades in and out in CSS alone (`section-menu`, `transition-behavior: allow-discrete`), `<details>` bodies fade as they open in host and the guest site's FAQ, and every bare host `transition` reads the duration tokens. On the guest site the event sheet's swipe follows iOS: a drag past either end gives on a rubber band instead of stopping dead, a pull toward the side with no panel gives and springs back without loading the other panel, a release springs to rest at the finger's speed, and a touch on a settling swipe catches it without pressing what was under the finger.

## 0.32.10

### Patch Changes

- Guests can have an email address, each tagged with who supplied it and the consent behind it, and stored trimmed, lower-cased and in printable ASCII only, so one mailbox has one stored form. On the invite, the member a household says is answering can add, change or remove their own address after ticking a consent box, and the save button says what is missing until both are there; removing or replacing an address the hosts added puts it on the wedding's suppression list, which only that seat can clear, while removing an address the guest typed themselves withdraws it for that seat alone, and the hosts are warned before they put it back there. In the organiser portal, owners and editors add or change addresses in the guest editor or a spreadsheet's optional `Guest Email` column, and applying such a change asks them to confirm each guest agreed and to pass on the guest privacy notice; an apply whose addresses, or the guests' withdrawals among them, differ from what its preview showed is refused for a fresh preview. A host cannot change an address a guest gave themselves, only remove it; a spreadsheet or revert never touches one, and a revert never restores an address a guest withdrew. The guest list shows each address, who added it and any opt-out. Migration `20261026144244_guest_emails` adds the columns and the `email_suppressions` table, which the yearly guest-data sweep and the wedding purge delete with the rest. Both privacy notices describe the new data. No email is sent yet. cire/infra's tests rerun when `@cire/guest-email` changes, as they do for cire-api's other workspace sources.

## 0.32.9

### Patch Changes

- The cire stack stages the guest site's Astro server output before uploading it, so cire-invites on dev carries its source maps as production's Wrangler deploy does, and a staging refusal leaves no file behind. cire-invites takes one observability value on every tier, `GUEST_OBSERVABILITY`, held equal to the block `cire/invites/wrangler.jsonc` deploys to production. That file's comment now says dev runs the same block.

## 0.32.8

### Patch Changes

- - `@cire/invites`: the invitation's gift band island now holds only the gift-list read. The band and its display helpers download the first time that read answers with a list, and the client that claims, releases and gives is not part of the invitation at all. A guest of a wedding without a list (below Gold, unpublished, or none) downloads 2,329 B gzip less on each design pack's invitation; a Gold wedding's guests 656 B less, the band arriving as a second request. The read and the list's types are in `src/lib/gift-registry-read.ts`, the shared display helpers in `src/lib/gift-registry-display.ts`; `GiftRegistryTeaserIsland` is the island both packs mount, and `GiftRegistryTeaser` is the band alone. The server build leaves the band out, since it never renders it.
  - `@tools/e2e`: `cire-rsvp-after-deadline` opens the Ivory sample wedding's invitation in a second tab and checks the list read answers 404 and the tab requests none of the gift list's band, display or client modules; `cire-registry-claimed` checks the Gold wedding's invitation requests the band and its display helpers, and not the client.

## 0.32.7

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.32.6

### Patch Changes

- Guests are offered money gifts only where cire-api holds both the Stripe key and the Connect webhook secret that records each gift. With the key alone a guest could pay for a gift that stayed "Not cleared yet" in the couple's log for good.

  - `@cire/api`: the contribute route, money and cash funds on the guest list, and a fund's picture all need `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. A signing secret of only whitespace counts as unset for both Stripe webhook routes, Connect and platform. With the key and no secret, building the app logs one warning, "money gifts disabled: STRIPE_SECRET_KEY is set without STRIPE_WEBHOOK_SECRET", naming the variables and never their values. `GET /registry` gains a top-level `takesPayments` saying whether this deployment can take a money gift at all.
  - `@cire/host`: where `takesPayments` is false, the money-gifts panel says money gifts aren't available on this site yet; the switch cannot be turned on, but one saved on can still be turned off while Stripe can charge; a cash fund does not count towards publishing; and the gift list's hidden-funds notice names the site as the reason.
  - `@cire/invites`: the organiser's preview note says guests give money here only when the list offers it.
  - `@tools/e2e`: the stack's cire-api holds a placeholder Stripe key and no webhook secret, so the gift-list flows check that a key alone offers guests no money, and that cire-api logged its warning once; the preview flow checks the note leaves money out; and a new organiser flow, `cire-registry-money`, checks the portal says this site cannot take a money gift. cire-api's E2E seed adds the wedding it uses.

## 0.32.5

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.32.4

### Patch Changes

- A deploy build of the guest site, the organiser portal or the vendor portal fails when the cire-api URL it resolves is on a loopback host (`localhost`, `*.localhost`, `127.0.0.1`), over https as well as http, when its tier is neither `dev` nor `production`, and, on `production`, when the URL is not `https://api.cireweddings.com`. A deploy build is one whose environment sets `OSN_DEPLOY_TIER` at all, an empty value included; the three sites' build steps in `deploy.yml` set `dev` and those in `production-release.yml` set `production`, and turbo hashes it into every build, so a deploy build never replays a cached build made without it. Local builds and CI's test builds set no tier and still fall back to the local cire-api. Each tier-headers test suite clears the tier first, so a shell that exports it changes no result.

## 0.32.3

### Patch Changes

- Mobile Safari: the invite guest site draws its top and bottom edge colours behind the status bar and toolbar, on devices with a safe-area inset. The invite shells opt into `viewport-fit=cover`, the hero marks its root for the edge logic, and the scroll cue sits above the bottom strip.

## 0.32.2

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

## 0.32.1

### Patch Changes

- Two test suites that failed only on macOS now pass there too. The guest sheet's browser test measures the root's scrollbar gutter in the engine it runs in, which is 0px where scrollbars overlay the page, instead of assuming the gutter narrows the page; the sheet's comments now say an overlay scrollbar has no gutter. `db:generate` resolves the package directory to its real path before making paths relative to the repository root git reports, so a package reached through a link, as under macOS's default temporary directory, no longer fails; cire/db's migration-flow suite gains a case that reaches a package through a link on every platform. No runtime change.

## 0.32.0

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

## 0.31.2

### Patch Changes

- The event sheet keeps the page still behind it, and moves between its panels with a switch that follows the finger.

  - `@cire/invites`: the event sheet now locks the page behind it on the root element, so a wheel or a touch on the sheet's chrome or backdrop no longer scrolls the invite underneath. A page showing a classic scrollbar keeps its width while the sheet is open, and a page showing none (a short invite, a phone) is left as wide as it was.
  - `@cire/invites`: after a swipe or a tap between the details and the RSVP form, the arriving panel's heading no longer shows a focus ring that reads as "selected"; a key press still shows it. A drag no longer carries a text selection across the sheet.
  - `@cire/invites`: the badge beside the close button is now a two-segment switch, Details and Respond ("Your RSVP" past the deadline), with the panel on screen filled gold. Its gold pill slides with a swipe and the words change ink as it crosses them, instead of the label flashing to new text once the panels land.
  - `@cire/invites`: tapping "Add to calendar" no longer opens the menu with Google Calendar already filled gold, as if chosen. A tap or click opens it on the menu itself; an item fills gold under the pointer, while a finger presses it, or when the keyboard reaches it, and opening the menu by keyboard still lands on the first item.
  - `@cire/invites`: "Open in maps" offers Google Maps, Apple Maps and Waze. An organiser's own maps link takes the place of the app it belongs to (for Google Maps, a link from `google.com` or one of a fixed list of Google's country domains, or a `goo.gl` or `g.page` share link), or comes first as "Venue map" when it is from another site; when it is the only place to go, the row keeps its plain link.
  - `@cire/ui`: `Button` loses its `chip` variant, which nothing uses any more.
  - `@tools/e2e`: the `cire-rsvp` flow names the switch's segments, checks that the page behind the sheet had room to scroll, that a drag on the sheet's chrome or backdrop leaves it where it was, and that the switch stands part-way under a held swipe, and writes a mid-swipe screenshot. `cire-rsvp-partial-after-deadline` opens the reply from the "Your RSVP" segment.

## 0.31.1

### Patch Changes

- A cash fund that closed while the gift page was open raises a toast, "This fund is no longer available.", with a Refresh button that reads the list again; the fund then leaves the picker and the choice goes back to the couple. The toast stays until the guest presses Refresh or closes it. The gift page mounts its own toaster for it.

## 0.31.0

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

## 0.30.1

### Patch Changes

- The event sheet keeps one height

  On the guest invite, the event sheet no longer changes height when the guest
  moves between the details and the RSVP form, by the badge or by a swipe. It is
  70% of the screen on a phone, and on a larger screen 85% of the window, at
  most 640px tall. Content taller than the sheet scrolls inside it.

  The sheet also stays still while the guest answers. Choosing "Attending" adds
  the dietary and plus-one questions inside the sheet instead of making it
  taller. The Cancel and Save bar sits on the sheet's bottom edge however short
  the form is, including while a swipe is bringing the form in.

  A sparse event shows some empty space below its details. The phone height is
  chosen to keep that modest while a household of one can still answer
  "Attending" without scrolling.

## 0.30.0

### Minor Changes

- A couple can list named cash funds — a honeymoon, a house deposit — and guests choose one when they give money through Stripe Checkout. Guests see a fund's name, picture and description, never its goal or what has come in.

  - `@cire/db`: migration 0088 adds `registry_contributions.item_title`, the fund's name as the guest saw it, and copies the current title onto every gift that names a listing. The dev seed has a fund.
  - `@cire/api`: `POST /registry/items` takes `kind: "cash_fund"` and a `targetMinor` goal, and refuses a field of the other kind with `400 invalid_item_fields` on create and edit. The guest list carries funds in their own `funds` array, offered only while money can be taken, a deployment's Stripe key included; without one, `cashGiftsEnabled` is false too. A fund's picture serves only while the fund is offered. A gift whose `itemId` is not a cash fund of this wedding is refused `409 fund_unavailable` before any row is written or Stripe is asked, and a fund cannot be reserved. A gift keeps its fund's name, so the gift log and `gifts.csv` still name it after the fund is renamed or deleted. `cire.registry.item.write` gains a `kind` attribute.
  - `@cire/invites`: the money panel asks what the gift is for — the couple's choice, or one of their funds. A fund that closed while the page was open is said so and the list re-read. The teaser band's picture row includes fund pictures.
  - `@cire/host`: the gift list adds and edits cash funds, with the goal shown to the couple only. Publishing counts a fund only while money gifts are on. A fund an older API saved as a gift is deleted at once.
  - `@tools/e2e`: the gift-list wedding has a cash fund and Stripe-ready settings; the claimed flow checks that neither money nor the fund is offered on a stack that cannot take a payment.

## 0.29.0

### Minor Changes

- The event details sheet leads with its key facts

  On the guest invite, the details panel now opens on what a guest came for.
  Under the heading comes a short list: when, where and, for a household not all
  of whom are invited, who is. One hairline, then the occasion: about, dress code
  and the moodboard.

  - **When** names both days for an event that ends on a later day ("Fri 6:00 pm
    – Sun 11:00 am"), spells the timezone out ("AEDT (Sydney time)"), and adds the
    guest's own time when their clock reads differently. Add to calendar is a
    text action on that row, underlined so it reads as one on a phone. Its menu
    now answers the arrow keys, Home and End, has 44px items, opens upward when
    there is no room below, and hands focus back to "Add to calendar" when a
    calendar is chosen.
  - **Where** shows only when something can open a map. It holds the address, a
    compact map card drawn in the invite's own colours (or the Google map once
    the guest allows it), and "Open in maps".
  - **The closed notice** uses the same closed style as the rest of the invite.
    It tells the household to contact the couple directly, and it is announced
    if the deadline passes while the sheet is open.
  - **Swatches** sit in a grid, each named as the organiser wrote it, with a ring
    that stays visible on every scheme.
  - **Inspiration** is one block: "Open on Pinterest" and "Show it here". The
    block says what showing it switches on, and nothing loads from Pinterest
    before the guest says yes. Once it is on, "Stop showing moodboards" under the
    board switches it off again from the sheet, so taking it back is as quick as
    giving it.
  - **Fixes:** the consent placeholder now reads as a sentence, every control in
    the panel is at least 44px tall, the timezone text meets 4.5:1, and pressing
    "Show it here" leaves focus inside the sheet.

  `@cire/theme` now derives `--color-border-strong` (the boundary of an unfilled
  control) per scheme. It is solid, and held to 3:1 against the card, raised and
  ground surfaces. On the fog, chapel and garden presets it used to keep
  evergreen's cream, at about 1:1. A new residual warning, `border-strong-on-surface`,
  tells the organiser about any scheme where the derivation cannot reach 3:1.
  `@cire/landing` takes the same evergreen value, keeping its brand tokens equal
  to the guest site's.

## 0.28.19

### Patch Changes

- The organiser's invite preview reads the gift list and never writes to it, as it never writes an RSVP.

  - `@cire/api`: every guest gift-list write — reserving, marking bought, releasing and giving money — admits only a `guest` household and answers `403 preview_read_only` to the wedding's host preview household. Giving money is refused before Stripe is asked anything. The checks ride in the statements that already check the household against the wedding, so no D1 round trip is added. The list read stays open to the preview, and `GET …/registry/mine` carries `preview: true` for it. The local dev server keeps a client address a request sends only when the E2E stack asks it to (`CIRE_E2E_CLIENT_ADDRESS=1`); otherwise the socket peer is the address. The E2E gift-list wedding has its host preview household.
  - `@cire/db`: migration 0085 sets every live claim a host preview household holds to `released`. The rows stay.
  - `@cire/invites`: in a preview, the gift page says "Preview mode", shows each Reserve button and the payment button disabled, and offers no Change or Release. A `403 preview_read_only` gets its own "Preview mode." message, and any other 403 a generic failure.
  - `@tools/e2e`: a `cire-registry-preview` flow opens the invitation at the preview code, sees the list with every Reserve disabled, and is refused `403` on a reservation sent anyway, with no claim row written. The organiser's claim goes out from its own client address, and the claim-budget test counts `code=` links as well as presses.

## 0.28.18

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

## 0.28.17

### Patch Changes

- Move between an event's details and its RSVP form with one matching badge, or a swipe.

  - `@cire/invites`: the event sheet's way between its two panels moves into the sheet's chrome, beside the close button. It is a pill reading "Give RSVP →" on the details ("View your RSVP →" past the deadline for a household with a reply on file) and "← See details" on the form. It replaces the details' call-to-action button and the form's text link. On a touch screen the panel follows a sideways drag toward the other one: it carries on past three tenths of the width or after a flick, and springs back otherwise. Vertical scroll, a drag in a text field and a drag on the dietary chips stay theirs. A double tap on the badge neither goes straight back nor closes the sheet.
  - `@cire/ui`: `Button` gains a `chip` variant, a control in a sheet's chrome.
  - `@tools/e2e`: the `cire-rsvp` flow opens the ceremony's details on a phone and checks four things: that a vertical drag scrolls, that a short drag springs back, that swipes go to the form and back, and that the badge returns with the unsaved answer intact before it saves. It writes screenshots of both panels.

## 0.28.16

### Patch Changes

- The household member step reaches every guest household, not only those with `cire.account-linking` on. After a claim, a household of several is asked "Who are you?", `POST /api/rsvp` answers 409 `member_required` until it says, and every reply records its sender for "Answered by"; a household of one is chosen for. The musubi link box, and the `submitted_via_link` mark, stay behind the flag: with it off, `POST /api/claim/member` answers `accountLink: { enabled: false }`. A wedding listed in the new `CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS` secret (comma-separated wedding ids; unset ⇒ none) keeps the step behind the flag. A save from a page showing a member the session no longer holds (another tab chose someone else) now answers 409 `member_changed`, and the page asks "Who are you?" again. While linking is off, unlinking is refused for all but the linked account itself. The guest privacy notice now lists which member sent each reply. A new E2E flow, `cire-member-step`, proves the flag-off household's path end to end.

## 0.28.15

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.28.14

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

## 0.28.13

### Patch Changes

- The guest site serves `/robots.txt`, which allows every crawler every path, and a `/favicon.ico` drawn from the cire mark, both as static files. `bun run --cwd cire/invites favicon` writes the icon from `public/favicon.svg`.

## 0.28.12

### Patch Changes

- Move `GiftMoneyPanel.test.tsx` and the consent test helpers out of `src/` into `tests/`.

## 0.28.11

### Patch Changes

- Reformat one DetailsPanel test so the format check passes.

## 0.28.10

### Patch Changes

- Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.28.9

### Patch Changes

- Add the end-to-end suite (`bun run test:e2e`): it boots osn-api, pulse-api,
  cire-api and the Musubi, Pulse and cire invite frontends on fixed ports, seeds
  fixed data on a fixed clock, drives Chromium through three flows (Musubi passkey
  sign-in, a cire guest RSVP, a Pulse event and RSVP) and writes traces,
  screenshots and a byte-reproducible `results.json` to `e2e-artifacts/`.

  `@cire/api`: the local server keeps its database in the file `CIRE_LOCAL_DB_PATH`
  names, when set, instead of in memory, and applies its schema and its seed in
  one transaction each.

  `@cire/invites`: `astro dev` no longer exits on its first request (two SSR
  dependencies are pre-bundled), and the consent prompt appears even when the
  footer's preferences link hydrates first.

## 0.28.8

### Patch Changes

- Point config comments and the database README at the workflow that now deploys
  production. Production ships from `.github/workflows/production-release.yml` in
  approved releases; the dev tier still deploys from `deploy.yml` on every merge.
  Comments and docs only — no build, config value or runtime behaviour changes.

## 0.28.7

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.28.6

### Patch Changes

- Update Wrangler and enable native tracing on the Cire guest Worker. Production traces redact query strings; existing path-based guest links remain supported, and newly generated links use fixed routes with slugs in the query. The fixed routes look the wedding up through `POST /api/invite/resolve`, which answers the guest Worker's server-side call (no `Origin`) and treats a malformed slug as not found; they answer an API error as the path routes do, with the invitation shell. Production API tracing remains off while its path-bearing spans are reviewed.

## 0.28.5

### Patch Changes

- Refresh the eligible Effect 4.0.3, Vitest 5.0.3, and Three.js versions used by Cire.
  Enforce strict plus-one request decoding with the stable Effect Schema API.

## 0.28.4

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

## 0.28.3

### Patch Changes

- Log each organiser status-only RSVP save in the change log, naming the organiser.

  Migration 0084 adds `rsvp_changes.actor_osn_profile_id` and a partial index on
  the household's rows. A status-only save writes a `host_status_set` row in the
  same D1 batch as the status. The overview card, the "New" badges and the daily
  digest read only household rows. The RSVP CSV's "Recorded By" says
  "Guest (status by organiser)" or "Household (status by organiser)" when an
  organiser set a reply's status after the household answered.

  The organiser RSVP save gets a per-user limit of 60 a minute. Both privacy
  notices now say that the organiser who changed a guest's reply is recorded, and
  for how long.

## 0.28.2

### Patch Changes

- Type-check the packages the guest invite site imports at its browser floor.
  `@cire/dietary`, `@cire/invite-designs` and `@cire/theme` state `lib` ES2022
  in their own `tsconfig.json` and load no ambient types; `@cire/dietary` and
  `@cire/theme` move their tests to `tests/tsconfig.json` (ES2023 and
  `bun-types`), and `check` runs both. `@cire/invites` adds
  `tests/browser-floor.test.ts`, which pins the site's own `lib`, walks its
  workspace dependencies and fails when one states no `lib` of its own, type-checks
  with a library above the site's `lib` or with Bun globals, has a `check` that
  does not cover what it exports, or imports a workspace package the walk misses.
  No runtime change.

## 0.28.1

### Patch Changes

- A hero with no couple title now holds "You're Invited" and "Welcome back to your invite" in one grid cell from its first paint, with the one not shown hidden from sight and from screen readers, so turning to the welcome-back title changes only which string is painted. A first visit's title-less hero is up to one line taller. On the RSVP sheet and the landing page's demo sheet, the dietary picker's pills now wrap into rows from the `md:` breakpoint instead of scrolling sideways; the sheet keeps its 480px width and phones keep the sideways track. `DietaryPresets` takes `wrap="md"` for that.

## 0.28.0

### Minor Changes

- An event's details and its RSVP form are now two panels of one sheet. Event Details and Respond each open the sheet on their own panel, and a button on each panel moves to the other without closing it: the new panel slides in from its side, the sheet eases to its height, focus lands on the new heading, and an unsaved reply survives a look at the details. Instant under reduced motion. Past the RSVP deadline the details say replies have closed instead of offering the form.

## 0.27.0

### Minor Changes

- The first-visit privacy prompt on an invite is now a dialog the guest answers before going on, at every screen size, instead of a banner along the bottom of the screen. Once answered, nothing covers the invite's opening screen, where the gala design puts the couple's names. Escape, the back gesture and a tap outside the dialog do not close it; only an answer does. It offers "Accept all", "Reject all" and "Choose", in that order and all three alike. It opens on its heading rather than on an answer, and links to the privacy notice and the terms, which still show the prompt as a banner so a guest can read them before deciding. On those pages the banner no longer covers the end of the notice or the footer, and keyboard focus is kept clear of it.

  Consent is now asked for exactly two things, each with its own switch: Pinterest moodboards and Google Maps. Both stay off until the guest allows them; until then, and after a refusal, the map card and the link to the moodboard stand in. "Choose" opens a small sheet with just those two switches and Save. The site does no personal tracking, so the preferences and analytics switches are gone; what it stores to work at all is described in the privacy notice as necessary. Guests who answered the old prompt are asked once more. A page brought back with the browser's back button checks again for an answer given on another page. On the live site the privacy choice is read only from this site's own secure cookie: a same-named cookie set by another cireweddings.com site is ignored. The hero's scroll chevron no longer moves up for a banner, since no banner sits over an invite any more.

## 0.26.0

### Minor Changes

- Greet returning guests as returning. A household that has replied itself, fully or in part, now sees "Welcome back to your invite" with its name ("Welcome back to your invite, the Okafor Family", or "Welcome back to your invite, Anna") in place of its usual greeting once its invite opens, from a saved session or a code. While it still owes replies and RSVPs are open, a line under the greeting says "You still have replies to give", and the line goes once the last reply is in. A hero with no couple title shows "Welcome back to your invite" in place of "You're Invited". Replies the couple recorded for a household by phone or on paper do not count: the claim payload gains one flag for the household, `householdReplied`, true when any of its replies is its own, rather than a field on each reply. The organiser's own hero title and welcome message never change, and a first-time guest who replies during their visit keeps their first-visit greeting.

## 0.25.0

### Minor Changes

- Show guests that the invite scrolls. Both design packs now end their full-screen hero with a small gold chevron that fades in a beat after the title, drifts down and back twice, and then rests. The guest's first scroll fades it out, and it does not come back. It is hidden from assistive technology, and under reduced motion it shows without moving. The classic hero's bottom padding grows from 1.5rem to 2.5rem, as gala's already is, so a long title never runs into the cue.

## 0.24.5

### Patch Changes

- The Astro integration that points each build's `_headers` CSP at its own
  cire-api now lives once, in the new build-only package `@cire/build-tools`
  (`@cire/build-tools/tier-headers`). The organiser portal, the vendor portal and
  the guest site each keep only their part in `src/lib/tier-headers.ts`: the env
  chain they read and which build output must name the API. The built `_headers`
  are unchanged on every tier. The guest site's build log now tags the line with
  `cire-tier-headers`, like the portals'.

## 0.24.4

### Patch Changes

- Household member identity, behind `cire.account-linking`: after a claim the guest box asks "Who are you?", each reply and change-log row records the member who sent it ("Answered by"), and the musubi link binds to that member and shows the signed-in account's picture and handle with "Not you?". Migration 0075 adds `sessions.member_guest_id`, `rsvps.submitted_by_guest_id`, `rsvps.submitted_via_link` and `rsvp_changes.actor_guest_id`.

## 0.24.3

### Patch Changes

- Turn off Workers invocation logs for cire-api (every tier) and cire-invites. An invocation record stores the request URL, and the public image and invite routes carry the wedding slug in the path. Application logs stay on. The image `cache.put` warning now logs the error name instead of its message, which could echo the cache key.

## 0.24.2

### Patch Changes

- Correct three comments that no longer matched the code, and make turbo's `check` re-run when a workspace dependency changes.

  - `turbo.json`: `check` now depends on a script-less `transit` task chained through `^transit`, so its hash covers every workspace dependency's files (Markdown excepted) and an edit to, say, `shared/db-utils` re-runs every dependent's type-check instead of replaying a cached green. Checks still run side by side; none waits on another.
  - `cire/api/wrangler.toml`: with no `STRIPE_SECRET_KEY` the portal does not hide the Connect panel; it shows the Money-gifts section and reports the Connect button's 404 as a toast.
  - `ImageCropModal.tsx`: the image API sends `Vary: Accept, Origin`; the comment now gives the reasons the modal's `<img>` still carries no `crossOrigin`.
  - Both invite `Document.astro` files and `claim-session.ts`: the gift-list band's split from `InvitePage` is no longer required by anything; the comments say so and name what the split costs.

## 0.24.1

### Patch Changes

- Naming a plus-one now checks the inviter's permission and the wedding's guest
  cap inside the insert, so a revoke or another household's naming that lands in
  between cannot slip one past either. The organiser and vendor portals reload
  when the browser brings the dashboard back from its back/forward cache, and
  send `Cache-Control: no-store` on it, so Back after sign-out cannot show the
  signed-in page. The guest site's CSP names the cire-api of the build it ships
  with, on every tier. The organiser portal's selected module label is painted in
  `gold-ink`. The retention sweep runs two independent reads together.

## 0.24.0

### Minor Changes

- Let a guest name, rename or remove their plus-one on the cire invite. A member
  the couple lets bring a guest names them in the claim and welcome panel, in
  both design packs, until the RSVP deadline; the guest then appears in the
  Respond dialog. The household can give a plus-one's dietary requirements only
  by ticking a separate box confirming the plus-one agreed. That wording and its
  version live together in `@cire/dietary` (`PLUS_ONE_DIETARY_ATTESTATION`); the
  API stores a plus-one's dietary data only when the reply names that version,
  and stamps it on the row. A household rename clears the plus-one's dietary
  answers. A consent box now opens ticked only from a record its own writer made
  against the current words. The privacy notice gains a section for the person a
  guest brings.

## 0.23.2

### Patch Changes

- Tell a wedding's organisers when guests change their RSVPs.

  - `@cire/db`: migration 0068 adds `rsvp_changes` (one row per guest-side RSVP change: household, guest, event, kind and time; an AUTOINCREMENT `seq` as the read cursor) and `host_rsvp_notices` (each organiser's read marker, digest marker and digest switch, per wedding).
  - `@cire/api`: `POST /api/rsvp` logs each new or edited reply in the reply's own batch (dietary content is compared, never stored). `GET /rsvp-changes` and `POST /rsvp-changes/seen` serve every role that reads RSVPs; `PUT /rsvp-changes/digest` is the owner's and editors' own switch. The daily cron mails each wedding's owner and editors a count of the changes since their last digest (no guest names) and deletes change rows after 90 days. Removing a co-host deletes their notices row.
  - `@cire/host`: an "RSVP changes since your last visit" card on the Overview with the daily-email switch, and "New" badges on changed rows in the RSVP table until the organiser opens it.
  - `@cire/invites`: the privacy notice names the record of when a household's replies changed and its 90-day window.
  - `@cire/api`: `POST /api/rsvp` gets the same per-IP limiter as the other guest writes (20 a minute).

## 0.23.1

### Patch Changes

- The Pulse account-link box draws from the claim payload, so it appears with
  the welcome panel instead of a request later above the events.

  - `@cire/api`: `POST /api/claim` and `GET /api/claim/session` carry
    `accountLink` — `{ enabled: false }`, or `{ enabled: true, signedIn,
    linkedGuestIds }`. Linking is offered when `cire.account-linking` is on for
    the household and an ARC resolver is configured, never to a host preview.
    The state is read beside the invite build, the flag wait is capped at
    250 ms, and any failure reports linking as off rather than failing the
    claim. `GET /api/account/link` is removed; the guest site was its only
    caller.
  - `@cire/invites`: `PulseAccountLink` takes that state and makes no request
    to draw itself, and no longer mounts the OSN `AuthProvider`, whose session
    request held the box back. A missing or malformed `accountLink` hides the
    box and never the invite.

## 0.23.0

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

## 0.22.0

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

## 0.21.0

### Minor Changes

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

## 0.20.79

### Patch Changes

- Show dietary requirements the page build does not know yet. The vocabulary grows on the server first, and an open page keeps the build it loaded with, so a saved answer can carry a key that build lacks. `presetLabel(key)` in `@cire/dietary` labels such a key from its own words (`no_pork` reads "No pork"), and `presetLabels` and `formatDietaryCell` now list it after the known ones instead of dropping it. The organiser's RSVP table, search and picker summary show it, so a row whose only answer is such a key no longer reads "--". The guest sheet shows it as a checked pill the guest can untick.

  The privacy-choices dialog's withdrawal sentence now reads "Turning something off takes effect at once; the page may reload. Data already sent can't be recalled."

## 0.20.78

### Patch Changes

- Comments on the gift list now describe the code as it stands: the guest list read is session-gated, the gift-list band learns of a claim or a sign-out through the claim-session event, and the link preview's module doc states the rules a change to its URL guard must keep. A new test pins the band disappearing on sign-out without a reload. No behaviour changes.

## 0.20.77

### Patch Changes

- Keep a dietary preset key the page does not know through an edit, and let a claim response without the dietary fields open the invite.

  `DietaryPresets` rebuilt its selection from the vocabulary it shipped with, so ticking or unticking any pill dropped a key the server had added since the page was built, and the next save stored the shorter answer under fresh consent. It now hands such keys back after the ones it knows. Its props take a key type (`DietaryPresetsProps<K extends string = DietaryPreset>`), so a caller whose selection may hold unknown keys can say so. Existing callers are unchanged.

  The guest site's claim guard rejected any RSVP row that lacked `dietaryPresets` or `dietaryConsentCurrent`, and both callers read a rejection as "no session". It now checks each field only when present: absence reads as no presets and a consent box that opens unticked, and a present field of the wrong type still fails. `RsvpSummary` types both as optional, and the preset keys as strings.

  The RSVP sheet now checks the rows a successful save returns with the same row check, instead of casting them. A save whose rows fail it is still confirmed, and the page keeps the answers it already had.

## 0.20.76

### Patch Changes

- Keep the guest invite and gift pages out of search indexes with `X-Robots-Tag: noindex, nofollow` on every server-rendered response; the prerendered legal pages stay indexable. Switching third-party content off now reloads the page only when an embed whose code runs in the page itself (the Pinterest board) rendered, not when only the Google Maps iframe did.

## 0.20.75

### Patch Changes

- Type-check shipped source against what its runtime has, and tests against what
  they need.

  - `@cire/api`: `tsconfig.json` is now the Worker — Workers types only, without
    `bun-types` — so a `Bun.*` call or a `bun:*` import in Worker source fails
    `check`. `src/local.ts` and `src/db/setup.ts`, which only run under Bun, are
    checked with the tests by the new `tests/tsconfig.json`. `check` runs both.
  - `@cire/invites`: `tsconfig.json` covers `src/` only, at `lib` ES2022 plus DOM,
    so an ES2023 method such as `toSorted` in guest-site source fails `check`; the
    browser floor (Firefox 114 among it) lacks them. The tests keep ES2023 in the
    new `tests/tsconfig.json`, which `check` runs after `astro check`.

  No build output changes.

## 0.20.74

### Patch Changes

- A guest invite page now requests `GET /api/invite/:slug` once per render instead
  of three times. The `[slug]` route's server-side fetch is the only one: both
  design packs' islands take its payload as props and fetch nothing. Before, each
  island re-requested the payload through a `createResource`, which Solid's server
  build runs during the render and Astro awaits, so the two extra requests ran in
  the Worker ahead of the HTML and never reached the browser.

  When the route's fetch fails, each island now retries it from the browser once it
  mounts (`createInviteRetry`, `cire/invites/src/components/invite-retry.ts`, which
  replaces `invite-revalidation.ts`). The retry writes nothing on a failure, so the
  painted value keeps its identity and the root palette is not rewritten for data
  that did not change. `InvitePage` takes a new `inviteMissing` prop for this.

  The invite documents drop their anonymous (`crossorigin`) preconnect to cire-api,
  and the gift list page drops its own: every request on a normal load is
  credentialed. `@cire/invites` gains an `ssr` Vitest project that renders islands
  through Solid's server build, run by the package's `test` script. `@cire/api`
  changes comments only.

## 0.20.73

### Patch Changes

- Stub `framer-motion` out of the guest site's server build, along with `motion`, `motion-dom` and `motion-utils`. `motion`'s own entry re-exports `framer-motion/dom`, so a direct import of it would have walked past the stub and put about 21 KB gzip back into the Worker. The Vite plugin moves from `astro.config.mjs` to `src/lib/stub-motion-for-ssr.ts`, where a unit test calls it directly. The built Worker does not change.

## 0.20.72

### Patch Changes

- Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner. In
  `@tools/pr-metrics` the default repository and the test fixtures' owner login
  now use the new name, so the same-repository check matches what the GitHub API
  returns.

## 0.20.71

### Patch Changes

- Point code comments at the wiki's new layout: one folder per product and
  `shared/` for what applies to all of them. Cire's pages now live in
  `wiki/cire/`, so `wiki/systems/cire-auth.md` now reads
  `wiki/cire/cire-auth.md`, and the session-metrics page moved to
  `wiki/conventions/`. Comments only; no behaviour changes.

## 0.20.70

### Patch Changes

- Show the "View moodboard on Pinterest" link only when the board embed is not showing: hidden while it loads and once it renders, shown when the guest refused third-party content, the URL cannot be embedded, or the embed errored or timed out.

## 0.20.69

### Patch Changes

- Stop a dietary pill from sliding the RSVP sheet sideways, and open the "Anything else" field on a transition.

  Each preset pill hides a real checkbox behind `sr-only`, which is `position: absolute`. The pill itself was not positioned, so that input resolved against the nearest positioned ancestor — the `<dialog>`, outside the pill track. It therefore did not travel with the track's sideways scroll, and clicking a pill after scrolling asked the browser to bring focus to a box it believed sat hundreds of pixels outside the sheet. The browser obliged by scrolling the dialog. Measured before the fix: `dialog.scrollLeft` 0 → 1213 at 1024px and 0 → 1182 at 414px, and it never came back.

  Each pill is now `position: relative`, so the input sits where it looks like it sits. The close chip on both sheets gains an explicit `z-index`, because sixteen positioned pills otherwise paint over a chip that was relying on tree order alone.

  `@cire/ui/reveal` is new: a block that opens to its own height on a `grid-template-rows` transition and closes at once. The guest RSVP sheet and the landing demo use it for the "Anything else" field, so ticking "Other" no longer shoves the rest of the form down between two frames. A reply that already carries dietary prose opens with the field at full height and no animation.

## 0.20.68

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

## 0.20.67

### Patch Changes

- #683 — both design packs' islands ran their own copy of the on-mount no-store
  revalidation of `GET /api/invite/:slug`, four in all. They now share
  `createInviteRevalidation` (`cire/invites/src/components/invite-revalidation.ts`),
  which owns the fetch, the `no-store`, the `initialValue` wiring, the
  no-slug short-circuit and both failure paths. It is parameterised rather than
  lifted: the headers and the pages were never the same block — a header takes the
  payload unmapped and falls back to its whole `initial` prop, a page maps three
  fields out of it and falls back to a value built from three props — so each call
  site still passes its own `fallback()` and `select()`. The wire-shape types
  (`InviteCustomisationResponse`, `DetailsCopy`), previously declared privately in
  each `InvitePage`, move to the shared module; the always-redacted `footer` field
  goes, since `GET /api/invite/:slug` nulls it and nothing read it.

  #684 — gala's `InviteHeader` gains the two title-panel cases classic already had,
  plus the hero-display clamp cases neither pack covered: an over-range opacity
  pins to 100%, an over-range blur to 20px, and a non-numeric value falls to the
  default.

## 0.20.66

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

## 0.20.65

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

## 0.20.64

### Patch Changes

- First pass of the `@shadcn/lint` migration across the cire surfaces.

  Arbitrary values move onto the contract's scales; call-site classes that a
  shared component already applies are dropped. Values built from `var()`,
  `calc()` or `clamp()` are exempt by configuration and untouched — a value that
  reads a runtime custom property is the opposite of an off-token hardcode, and
  `englishstreetventures/osn#1048` scopes them out. That matters most in `cire/invites`, whose
  invite heading scale is computed at runtime from the wedding's own palette.

## 0.20.63

### Patch Changes

- Drop an inert `sm:py-2.5` from the RSVP button on the guest site's event card.

  The button is `min-h-11` unprefixed — 44px at a 16px root, 46.75px at the 17px
  root cire sets above 1024px. cire's `md` button is `px-4 py-2 text-ui-sm` plus a
  border, `--ui-text-sm` is `0.82rem`, and the contract declares no
  `--text-ui-sm--line-height`, so line-height inherits `body`'s 1.5. The content
  box comes to 37.7px with `py-2` and 41.7px with `py-2.5` at a 16px root, 39.9px
  and 44.2px at 17px. The min-height wins in all four, so the padding never
  reached the painted height.

  Everything is in `rem`, so a root-size change cannot break that inequality, and
  the claim holds for any inherited leading below about 1.68. The sibling raw
  `<button>` this was presumably matching is pinned by its own `min-h-11`, so the
  two still agree.

## 0.20.62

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

## 0.20.61

### Patch Changes

- Restore the guest site's column caps to real pixels.

  `@cire/invites` steps its root font-size 16px → 17px at 1024px, and it is the
  only app in the repo that does. The `@shadcn/lint` migration converted 22
  `max-w-[Npx]` caps onto Tailwind's spacing scale — `max-w-[640px]` →
  `max-w-160` — which is exact at a 16px root and **6.25% wider on every desktop
  viewport**, because the scale is rem. The classic pack's events column went
  640px → 680px, gala's 960px → 1020px, and so on.

  They read a named `--container-column-*` scale now, declared in the app's own
  `@theme` in px, with the reason on the block: these caps bound a column against
  the viewport, so they must not track the type step. A measure that _should_
  track it belongs on the contract's `max-w-ui-*`, which is what the gift-registry
  columns already use — the `34rem` sites were converted to those and are
  untouched here.

  Found by `EventCard.actions.browser.test.tsx`, whose wrapped case measures the
  card past the 1024px step: at 680px the row stopped wrapping and the test said
  so by name. Its harness carried the same swap, so it had been widened to match
  and no longer measured the real cap.

  `AnimatedModal` takes its 480px cap as `max-w-column-md`, like every other site.
  Reaching it needs one line of linter configuration: `shadcn/no-restyle`
  classifies a call-site class with `cn`'s grammar, which models `max-w-*` only on
  Tailwind's built-in steps, so a `max-w-*` from any custom `--container-*` entry —
  the contract's own `max-w-ui-*` included — is unclassified and the `layout`
  bucket cannot reach it. Naming the two families on the contract that covers
  `Modal` does, because the allow list is read after classification.

## 0.20.60

### Patch Changes

- The RSVP-by date carries its own weight, and says when it is running out

  The one date a guest has to act on was a quiet line above the event cards. It now reads in three states rather than two. More than a week out it invites a reply, as before. Inside the final week it says "RSVPs close soon" and draws itself as a bordered block. Once the date has passed it says so and recedes into a neutral one. Each state differs in words as well as in shape, so a guest who cannot separate the two golds still reads the difference.

  The date also appears where a guest lands, under the greeting in the claim panel, as a label rather than a second copy of the same sentence.

  Exactly one of the two copies announces. The events-section notice keeps `role="status"` and the id each closed Respond button describes itself by, which is what makes that reference resolve once the deadline has passed; the panel copy is an ordinary paragraph — silent because it is not a live region, not because it is hidden.

  Seven days is the threshold, measured against the instant the API already resolved as the end of the deadline's day in the wedding's own zone. Both design packs render through one component, so which state looks like what cannot drift between them, while each pack keeps its own placement.

## 0.20.59

### Patch Changes

- Gift registry — the scarcity counts go, and "Reserved" becomes a control

  The guest registry counted two things at a guest: how much of the couple's list was still free ("6 of 14 still available"), and how many of each gift were left ("1 of 2 left", "All reserved"). Both are gone, along with the `data-gift-remaining` and `data-gift-availability` hooks and the sentence "Another guest has this one covered." A tally of what is left turns choosing a present into a race, which is the wrong feeling for the page. The household's own line stays — "You reserved 2 gifts" is their ledger, not a scoreboard.

  A gift nobody can still reserve now says so as a disabled button reading "Reserved", with its picture dimmed. A real `disabled` rather than `aria-disabled`: the word is the whole message, so there is nothing behind the control for a keyboard user to reach, and the native attribute is what earns the WCAG 1.4.3 exemption for drawing it dimmed at all. The card's text is never dimmed, because the palette is derived per wedding and held to the contrast floors rather than above them. The control renders signed in or out — whether a gift is taken is a fact about the gift, not about the viewer's session.

  The one count that earned its place moves to where it bounds an action: a hint under the quantity box, shown when the ceiling has been pushed below what the couple asked for. A guest looking at a gift the couple wanted three of, with two left, is told so before they type rather than after. Where the ceiling is simply the couple's own number — every single-quantity gift among them — the box says it by itself and the hint stays quiet.

## 0.20.58

### Patch Changes

- Put "Event Details" before "Respond" on the invite's event cards.

  Respond was the first button in the row and so the first tab stop. The guest now
  reads "Event Details" first and answers on the right. Swapped in the DOM rather
  than with an `order-*` class, so the tab order follows the visual order instead
  of contradicting it.

  Nothing else in the row moves: Respond is still the only filled button, still
  drops to the outlined treatment rather than a dim one once RSVPs close, and
  still points `aria-describedby` at the deadline notice.

  Both design packs render the same card, and each pack's tests now assert the
  order. A browser-tier test measures the painted row at two widths — sharing one
  line, and wrapped, which on the classic pack is what a desktop card does once
  the root font-size steps up at 1024px.

## 0.20.57

### Patch Changes

- The invite's event details modal: the venue address wraps instead of being cut
  off, and the Open-in-Maps action becomes an icon.

  The address carried `truncate` — `white-space: nowrap` plus `text-overflow:
  ellipsis` — so it clipped at every width rather than only narrow ones, and a
  guest could not read where the event was. It now wraps. `wrap-anywhere` gives a
  single unbreakable token somewhere to break, so no address can push the row
  wider than the card, and `line-clamp-3` bounds an address of unlimited length,
  which is a real case because nothing between the organiser's input and the
  render constrains it.

  The footer's "Open in Maps" was the widest thing on that row and the reason the
  address had nowhere to go: 140.7px of a 236px footer at a 320px viewport,
  leaving the address 83.3px. The words move into an `sr-only` span and a glyph
  takes their place in a 44px box, which meets WCAG 2.2's target size. The
  accessible name does not change — the link still names the venue — and the words
  are clipped rather than removed, so nothing an assistive technology reads is
  lost. That returns the address column to 180px, where an ordinary address takes
  two lines and a full one down to its country takes three.

  The action stays in **both** branches. It is a real link under the Google Maps
  iframe, because it follows `resolveMapsUrl` and so goes to the organiser's own
  `mapsUrl` where they set one — not the place Google's in-frame "View larger map"
  opens. In the CSS-card fallback it stays a non-interactive `<span>` inside the
  card's own anchor: the visible sign that the card is clickable, never a second
  tab stop for one destination.

  `MapPreview.browser.test.tsx` measures all of this in a real Chromium at 320,
  768 and 1440 — the fast tier can only see that the text is in the DOM, which
  truncation never changed, and cannot tell an `sr-only` label from a hidden one.

## 0.20.56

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

## 0.20.55

### Patch Changes

- Follow the `@osn/ui` split and the `--osn-*` → `--ui-*` token rename.

  `@cire/ui` and the four cire surfaces import the primitives from `@shared/ui`
  now, and each app's contract block maps its palette onto `--ui-*` instead of
  `--osn-*`. `@cire/ui` keeps its own identity unchanged — it is cire's house
  style (gold primary, 4px corners), which is one product's chrome and belongs
  to that product.

## 0.20.54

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

## 0.20.53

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

## 0.20.52

### Patch Changes

- Move three more decision records out of cire source files into `wiki/decisions/`.

  Comments only — no executable line changes.

  | File                                            | Block         | Now lives at                                                  |
  | ----------------------------------------------- | ------------- | ------------------------------------------------------------- |
  | `cire/invites/src/lib/z-index.ts`               | 84 → 63 lines | `wiki/decisions/top-layer-over-z-index-stack.md`              |
  | `cire/invites/src/components/InviteClosing.tsx` | 72 → 64       | `wiki/decisions/closing-band-width-bound-over-height-clip.md` |
  | `cire/api/src/db/d1-session.ts`                 | 79 → 62       | `wiki/decisions/d1-session-first-primary.md`                  |

  Each file keeps the sentences that state what it guarantees now — the layers
  table and the `TOAST < CONSENT` bound, the full-width/crop-aspect rule and the
  width bound that is never a `max-height` clip, the `first-primary` guarantee and
  the inert-until-replicas note — plus a `@see` to its page by repo path.

  The D1 page is short on purpose. `wiki/systems/d1-read-replication.md` already
  carries that argument with its own measured markers, so the decision page states
  the two choices and hands off rather than becoming a second copy that drifts.

  Two corrections fall out of the move. `z-index.ts`'s Tailwind note listed
  `"z-100"` among the literals spelled out for the scanner; there is no `z-100`,
  and a class the scanner cannot see is a utility that is never emitted. And
  `Z_LAYER.TOAST`'s own comment was nine lines of history about `solid-toast`, a
  library this repo no longer uses, already recorded in `wiki/systems/toast.md`;
  the half that states what the code guarantees stays, the history moves.

## 0.20.51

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

## 0.20.50

### Patch Changes

- `cire/invites` and `cire/landing` join the token contract

  Both map their brand tokens onto the `--ui-*` roles and assert conformance from
  their own suite, so all four cire apps now read the same contract.

  **The invite's mapping aliases `--color-*`, never the literals behind them**,
  and that is load-bearing on this surface. An invite's palette is derived per
  wedding and injected as `--color-*` overrides on `<html>` by `paletteRootVars`,
  so pointing at those names carries every organiser's palette through the
  contract unchanged — the same join, for the same reason, as the existing
  `--toast-accent-*` aliases. A literal would pin the evergreen fallback into
  every invite.

  Two ramp changes came out of it.

  `--color-border-strong` is new in both, and it is a name for something that
  already existed: `border-text/55` is written out at every form control on the
  guest site — the claim-code box, the three gift-registry fields — which is a
  token by any other measure, and one the contract needs by name to hold to its
  3:1 floor.

  `cire/landing`'s `--color-text-muted` was `--color-text / 0.5`, which composites
  to **4.24:1** on `--color-surface-raised` against a 4.5:1 floor. No contrast
  check sees an alpha — `contrastOklch` ignores it by design — which is how it
  survived. `cire/invites` had already replaced the alpha form with the solid
  `oklch(69.24% 0.0186 109.31)` for exactly this reason, so taking the same value
  fixes legibility and restores brand parity at once.

  That parity is now tested rather than asserted in a comment. `cire/landing`'s
  `@theme` block says it is kept byte-identical to the guest site's; six of the
  ten shared tokens had drifted. One was the defect above; the remaining four are
  listed as known divergences, so a _new_ drift fails immediately, and a second
  test fails if a listed token is brought back into line without the exemption
  being removed. Which value each should take is a design decision, tracked as
  englishstreetventures/osn#1050.

## 0.20.49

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

## 0.20.48

### Patch Changes

- The consent preferences dialog becomes a `Modal`

  It was a `fixed inset-0` overlay with its own backdrop div, its own `Tab` cycle
  and its own Escape handler — a hand-rolled dialog, on the one surface where an
  unreachable control is worse than no control. `Modal` is the platform's
  `<dialog>`, so the focus trap, Escape and the backdrop all arrive from
  `showModal()` instead.

  It still does not reuse `AnimatedModal`, for the reason that component's own
  comment gives: `AnimatedModal` applies the invite's per-section theme variables,
  and this dialog also renders on `/privacy` and `/terms`, which have no invite
  theme at all.

  `Z_LAYER.CONSENT_DIALOG` goes with it. The top layer paints above every stacking
  context in the document by definition, so there is no longer a number to get
  wrong or for a future overlay to outbid — which is the stronger version of the
  guarantee that layer existed to make, not a gap left where it was.

## 0.20.47

### Patch Changes

- The guest site's sheet becomes a `Modal`, and the top layer rearranges what sits above it

  `AnimatedModal` was a `fixed inset-0` backdrop at `Z_CLASS.MODAL`, a hand-written
  `Tab` cycle, a document-level Escape handler, a saved `activeElement` to restore,
  and two Motion One sequences in a chunk imported on first open. All of it is the
  platform's now, and `Modal.motion` leaves the bundle with its prefetch.

  What that changes is not only inside the sheet. A `showModal()` dialog paints in
  the top layer and makes the rest of the document inert, so the two things that
  must appear over the sheet could no longer do it by out-numbering it:

  - **Add-to-Calendar** rendered in a `<Portal>` to `document.body` at `z-110`.
    Outside the dialog it is inert — visible and dead, which is the same bug report
    as #203 from the guest's side. It renders in place now and shows itself as a
    `popover`, which is what the portal was for: out of every ancestor stacking
    context, and this time out of the sheet's way too.
  - **The save toast** uses `@shared/toast`'s new `topLayer`.

  `Z_LAYER.MODAL` goes with all of it. Nothing paints at that layer any more, and
  an entry claiming to rank against a top-layer dialog is a promise the scale
  cannot keep. `MODAL_POPOVER` stays: it is what the menu falls back on when it is
  opened from an event card rather than from a sheet.

## 0.20.46

### Patch Changes

- Let a guest give money, whether or not anything is left on the list.

  The other half of cash gifts: hosted Checkout, the gift row the webhook settles
  when Stripe says the money moved, and the panel a guest actually uses.

  **`POST /api/invite/:slug/registry/contribute`** answers with a Stripe Checkout
  URL for a DIRECT charge on the couple's connected account — the money is theirs
  from the moment it is taken. Every gate runs before Stripe does: the registry
  must be visible, the household must belong to this wedding, and the couple must
  both have said yes and be able to take a charge today. A guest is turned away
  before their card is, or not at all. Its own per-IP limiter, at the claim
  route's 20/min: every call is an outbound Stripe request, but the limit is per
  IP and a wedding reception is one NAT.

  **The gift row is written FIRST, as `pending`, before the guest is handed a
  payment page** — and Stripe is told one opaque id and the money, nothing about
  the guest. A forged session settles nothing: the webhook settles the row that id
  names, and there is no row to conjure from an event. That matters because this
  endpoint also hears about sessions a connected account created for ITSELF, where
  every metadata field is whatever its owner typed. `settleContribution` checks
  the completed session is the one on the row and that the row's wedding owns the
  account the event arrived on, then answers `settled` / `duplicate` / `unknown` /
  `rejected` — at-least-once delivery makes a duplicate ordinary, and the states
  are where refunds will hang. If the row cannot be written the guest is not sent
  to pay at all: a payment with no record is the one outcome there is no way back
  from. The idempotency key is a hash of the whole request plus a five-minute
  bucket, so a double-tap is one attempt and everything else is its own.

  **The panel sits above the shelves and outside the items-exist branch**, on
  purpose. A guest who finds every gift taken has not stopped wanting to give
  something, and an option that appears only once the list runs dry reads as a
  consolation prize. It takes no card details — the button hands off to Stripe's
  own page, and only to Stripe's own origin — and says so before the guest
  presses, along with who reads the name and note they wrote: the couple, never
  the other guests. Amounts are typed in major units and converted once through
  the currency's real exponent, so a yen gift is not 100× wrong. Coming back,
  `?gift=thanks` thanks the guest without claiming money moved; it is a query
  parameter anyone can type.

  **Gifts leave with the rest of the guest data at one year, but the fact of them
  stays.** The sweep writes a summary to `registry_settings` before it deletes
  (migration 0058): counts and per-currency totals, no household, no name, no
  note. Released claims and unsettled contributions are not counted, totals are
  never converted across currencies, and a summary that cannot be written is
  logged and stepped over — the deletion is the obligation.

  **A checkout session is not over when it completes.** Four more Stripe events
  are handled, because three of them decide whether a gift exists.
  `checkout.session.async_payment_succeeded` settles a delayed bank debit — BECS
  here, SEPA in Europe — that completes the session in seconds and clears days
  later; without it a real gift sat `pending` forever and never reached the
  couple's log. `async_payment_failed` and `expired` close a gift whose money is
  never coming, and `charge.refunded` marks a settled one refunded, found by the
  payment intent the settle path wrote (migration 0059 indexes that column). A
  partial refund is left alone: a couple who returned half a gift still received
  the other half.

  Every one of those transitions is one-way and guarded in the service — only a
  `pending` row may fail, only a `succeeded` row may refund, and the row is kept
  rather than deleted. A replayed or forged `expired` cannot un-settle a gift
  somebody actually gave. A `failed` gift is hidden from the couple's log
  entirely, since money that never moved is not a gift and a guest who abandoned
  checkout never meant to tell them anything; a refunded one stays visible and out
  of the total, because a refund is a thing that happened to their record.

  The account lookup that guards all of this is one query rather than two — a
  `LEFT JOIN` on the settings row, inside a handler Stripe gives twenty seconds.

  `PublicRegistryDto.cashGiftsEnabled` is now the couple's intent ANDed with
  Stripe's capability, so the guest surface never reasons about the two
  separately. Still inert without `STRIPE_SECRET_KEY`: no client, no route, no
  button.

## 0.20.45

### Patch Changes

- Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@cire/host` and `@cire/vendor`, using the same treatment established there.

## 0.20.44

### Patch Changes

- Rewrite every private-tracker comment reference in these packages to state the durable constraint directly (englishstreetventures/osn#924's highest-priority batch).

  Same fix as the versioned-package changeset for this branch: a citation to a closed tracker finding is replaced with the fact it established — the `__Host-` cookie prefix rationale, the entitlement-check fold's actual shape, the auto-size reflow guard's width-only blind spot (that finding is still open; the comment states the constraint without implying a fix or naming the tracker). No behavior changed, every edit is comment text, every rewrite independently verified against the real diff.

## 0.20.43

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

## 0.20.42

### Patch Changes

- Fix every `house/no-stacked-doc-block` site in these packages (englishstreetventures/osn#926).

  Same defect and treatment as the versioned-package changeset for this branch: a stacked doc block only has its last block attached, so the earlier one silently documents nothing. Merged where two blocks described the same declaration; relocated to line 1 where a genuine module doc had been pushed past the rule's line-1 exemption by a leading `import`. No prose rewritten, no behavior changed, every fix spot-checked against the real diff.

  `@tools/pr-metrics/index.ts` picked up the identical defect from a rebase onto a newer `main` after this branch's original 64-site sweep landed — a shebang (`#!/usr/bin/env bun`) occupies line 1 the same way the two pragma-pinned Vitest test files' `// @vitest-environment` line did, so the module doc block starting on line 2 was never exempt. Merged into the one declaration below it, same as those two.

## 0.20.41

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

## 0.20.40

### Patch Changes

- Cut the guest site's server bundle further, from 285 KB to 163 KB gzip, and re-baseline the size guard.

  Trackers #618, #616, #617: three follow-ups from the original SSR bundle-size
  audit (tracker #287).

  Astro sessions are unused (`Astro.session` is never read or written), so
  `astro.config.mjs` now sets `session: false` instead of pinning an in-memory
  driver. Astro's session config accepts `false` as a literal, and the
  Cloudflare adapter's KV-binding auto-provisioning is gated on that same
  literal, so this drops the session runtime and `unstorage` from `dist/server`
  without introducing a `SESSION` KV binding (#618).

  The SSR build was unminified — Astro's Vite build config hard-sets
  `minify: false` for the server build after spreading the user's own `vite.build`,
  so the usual `vite: { build: { minify: true } }` config is a no-op there. A
  small inline Astro integration hooks `astro:build:setup`, which runs after that
  config is built and whose `updateConfig` wins, to force `minify: true` for the
  server and prerender builds only — the client build is unaffected (#616).
  Because minified output loses source line numbers on a production exception,
  this ships with `sourcemap: true` set through that same hook and
  `upload_source_maps: true` in `wrangler.jsonc`, so Cloudflare can symbolicate a
  crash back to a real source line. Setting `sourcemap` through the hook rather
  than as a plain Vite config value is deliberate: the plain form also reaches the
  client build, which would emit `.map` files into `dist/client` — the directory
  Cloudflare serves as public Static Assets — and publish the guest site's
  unminified source. `.map` files are excluded from the size guard (they're
  uploaded for symbolication, not part of what the Worker runs), and the guard now
  fails outright if any `.map` file appears under `dist/client`.

  `zod` was traced (#617): it comes from Astro's own actions request handler
  (`actions/handler.js` → `actions/runtime/server.js`, which imports
  `zod/v4/core`), invoked on every non-prerendered request regardless of whether
  the app defines any actions. This app doesn't, but there's no app-level
  config to skip that code path, so `zod` stays — it's a real Astro core
  dependency, not dead weight, and it is not stubbed the way `motion` was.

  `cire/invites/scripts/guard-ssr-size.sh`'s threshold moves from 310000 to
  175000: the new measured total plus about 11.7 KB of ordinary-growth headroom.
  The headroom is now deliberately smaller than the mistake the guard is for —
  `motion` costs 21261 bytes gzip in the minified build, so a library of that
  class overshoots and fails, where the old "measured plus one motion" arithmetic
  would have let it through. The guard also excludes `*.map` from the
  measurement, fails if any `.map` file appears under the publicly served
  `dist/client`, and now runs from the package's own `build` script rather than
  only from CI, so the by-hand deploy path is covered too.

## 0.20.39

### Patch Changes

- Clear six new high advisories and refresh a lockfile that had drifted behind its own ranges. The cire half of the same sweep.

  `fast-uri` 3.1.5 → 3.1.7 and `smol-toml` 1.6.1 → 1.8.0 both clear high advisories, and in both cases the version the advisory database names as fixed is not far enough: `fast-uri` 3.1.7 and `smol-toml` 1.7.1 each carry further high fixes that are not in the database yet, so no audit tool reports them. The `fast-uri` path runs through `@astrojs/check`, which every cire Astro package declares — the reachability is the type-checker's language server, not the request path.

  `astro` 7.2.9 → 7.2.10 matters most here, because `@cire/invites`, `@cire/host` and `@cire/vendor` are deployed. It fixes an SSR manifest placeholder not being replaced when the server build is minified, which caused a runtime `Invalid URL` crash at server boot. `@astrojs/cloudflare` 14.2.5 → 14.2.6 fixes React SSR failures on the first Cloudflare dev request when JSON logging is enabled. Astro is pinned at 7.2.10 rather than left to float: 7.3.x clears the three-day soak but not the fourteen-day rule for a minor.

  `cire/api/tests/index.test.ts` gains one member on its `StubSpan`: `@cloudflare/workers-types` 5.20260903.1 makes `recordException` required on `Span`. It is typed off the interface rather than restated, so the next daily types release cannot silently drift the stub away from the real signature. Nothing in the boot path records an exception.

  The gates that cover these packages all pass on the refreshed tree: type check across all 37 tasks, the full test suite, the Miniflare D1 tier, and every Worker and site build.

## 0.20.38

### Patch Changes

- Take jsdom 30.0.1 (from 29.1.1), the test-only DOM environment for these two sites' unit tests.

  Note what the root `undici` override does to this bump: jsdom 30 declares `undici ^8.9.0`, and the override pins `^7.29.0`, so jsdom runs against an HTTP stack one major older than the one it was written for. That is a floor being used as a ceiling, and it is tracked separately — it is not a property of jsdom 30 and is not fixed here. Reachability is test-only: no deployed Worker or shipped bundle contains undici from this path.

## 0.20.37

### Patch Changes

- Take motion 13.1.1 (from 12.43.0), and the bundled `framer-motion` alias with it.

  A motion major is the exact shape of the 2026-07-22 invite-reveal bug, where v10 → v12 drift left `UnlockReveal` stuck at `opacity: 0` and guests saw no events after claiming. That regression was invisible to the unit tests because they all stub the module. It is not invisible now: `tests/designs/InvitePage.browser.test.tsx` drives both `UnlockReveal` packs with the **real** library in real Chromium and asserts the post-animation end state, and it passes on 13.1.1. The SSR stub that keeps motion out of the Worker bundle still holds — the server output contains no `motion-dom` or `framer-motion`.

## 0.20.36

### Patch Changes

- Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to — effect 3.22.1, elysia 1.4.30, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, solid-js 1.9.15, @kobalte/core 0.13.13, motion 12.43.0, cropperjs 2.2.0, vite 8.2.2, vitest 4.1.11, wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0 and the rest.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

## 0.20.35

### Patch Changes

- Pin browserslist to ^4.28.8 via a root override, clearing two high-severity advisories (GHSA-c83g-rgw3-j3cx unbounded query-cache growth, GHSA-73wf-gq98-2v4g crash and prototype write on untrusted browserslist-stats.json). Both affect <= 4.28.6, and the tree resolved 4.28.2 transitively through the @babel/core that vite-plugin-solid and @astrojs/solid-js pull in. Build output is byte-identical.

## 0.20.34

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

## 0.20.33

### Patch Changes

- Cut the guest site's server bundle from 470 KB to 290 KB gzip, and stop
  deploying its tests as live routes.

  Tracker #287: `dist/server` (the SSR Cloudflare Worker) had grown to 470 KB
  gzip from two unrelated mistakes.

  `motion` was the first. Three `.motion.ts` modules — `Modal.motion.ts`, and
  each design pack's `UnlockReveal.motion.ts` — only ever call it from a
  client-side `onMount` prefetch hint or a DOM event handler, but Vite's SSR
  build still walks and bundles every module reachable via `import()`. The whole
  library shipped server-side with nothing there ever calling it. A Vite plugin
  in `astro.config.mjs` now stubs the `motion` specifier out of the SSR module
  graph only; the client build is untouched, so both design packs animate exactly
  as before.

  The three drift-guard tests were the second, and the larger one. Astro routes
  every file under `src/pages`, so `index.test.ts`, `legal-pages.test.ts` and
  `[slug]/registry.test.ts` were built and deployed: `/index.test`,
  `/legal-pages.test` and `/<slug>/registry.test` answered as real routes on the
  guest site, and the vitest they import was a 534 KB (119 KB gzip) chunk in the
  Worker — 28% of the bundle.
  Each is now `_`-prefixed, which is what excludes a file from Astro's router.
  They stay beside the `.astro` file they read and vitest still collects them.

  A guard script, `cire/invites/scripts/guard-ssr-size.sh`, measures the same
  total — the gzip size of every deployable file in `dist/server`, summed,
  because `no_bundle` ships each chunk as its own module — and fails if it passes
  310 KB. It runs on every pull request as well as on both deploy jobs, so a
  regression is refused at the merge gate rather than found in a size audit
  months later.

## 0.20.32

### Patch Changes

- Two consent-cookie fixes.

  S-L1 (osn-tracker#163): the `cire_consent` cookie now writes as
  `__Host-cire_consent` whenever the document is on a secure origin, so a
  script on a sibling `*.cireweddings.com` origin can no longer plant a
  `Domain`-scoped cookie of the same name and silently override a guest's
  stored refusal back to "allowed". Reads accept both names and prefer the
  prefixed one, so an existing guest's choice survives the change and a
  planted domain cookie can never outrank it. Falls back to the bare name on
  http dev, where `__Host-` cookies are rejected outright.

  CON-S-M1 (osn-tracker#162): withdrawing consent for a category with a
  `"gated"` vendor (currently `embeds` — Pinterest, Google Maps) now reloads
  the page, so a third party's already-executed globals, listeners and
  storage are actually torn down rather than merely stopped from loading
  further. The reload only fires on a granted → revoked transition, and only
  once a read-back of `document.cookie` confirms the refusal was actually
  persisted — a reload on a failed write would have thrown the refusal away
  on the very reload meant to enforce it.

## 0.20.31

### Patch Changes

- Drop the unused `@testing-library/jest-dom` devDependency — neither package imports a matcher.

## 0.20.30

### Patch Changes

- Give the gift list its own page at `/<slug>/registry`, and leave a band on the
  invite that links to it.

  The list used to be the last section of the invite. It is the one part of an
  invitation a guest comes _back_ to — to see what is still free, to change what
  they reserved, to open it in a shop — and none of that should mean scrolling the
  whole invitation again. It is also, now, a link a couple can send on its own.

  **The list is for the couple's guests.** `GET /api/invite/:slug/registry` used to
  be public; it now sits behind the same `cire_session` the rest of the invitation
  does. A gift list names what a couple want and what it costs, and they only ever
  showed it to the people they invited. `registryGuestService.guestView` checks the
  family against the WEDDING, not merely that it exists — a session names a
  household, not a wedding, so without that one leaked code would open every
  couple's list on the platform; a family from another wedding gets the same 404 as
  an unpublished one. The gift _image_ route stays unauthenticated: the names are
  per-save uuids reachable only from the gated list, and a session lookup per image
  is the one place on the guest surface where requests arrive in dozens.

  **The route** (`pages/[slug]/registry.astro`) reads the invite server-side, which
  is public, so the page paints as the couple's immediately. The list cannot be
  read there at all — the session cookie is host-scoped to the API origin, so the
  guest Worker never receives it — so the island makes that read and its answer
  decides the page: the list, "this gift list is for the couple's guests" with a
  way to the invitation, or "the couple have closed their gift list". The only 404
  the route answers is an unknown wedding; anything more would answer, to anyone
  holding a slug, the question the API's single 404 code exists to refuse.

  **The page** (`GiftRegistryDocument.astro` + `GiftRegistryPage.tsx`) is one shell
  for both design packs — the gift surfaces were always shared, and the couple's
  colours, faces and section tone are what make it theirs. A sticky rail carries
  the way back to the invitation; the masthead is a band, not a second hero, over
  the invite's own hero image at the same URL (already cached for a guest who came
  from it). Above the list, a ledger line: what is still available, and what this
  household has reserved. The list itself is grouped into shelves by the couple's
  own categories, in their own order, with anything ungrouped last — and no labels
  at all when they grouped nothing.

  **The band** (`GiftRegistryTeaser.tsx`) replaces the section on the invite:
  the same heading and intro, a peek at up to four gifts that have pictures, the
  link, and the availability line. It renders nothing for a wedding with no
  published list, and nothing for a visitor who has not entered their code — the
  same silence every other claim-gated section keeps, rather than advertising a
  page that would turn them away. Both it and the page listen for
  `CLAIM_SESSION_EVENT`, so a claim opens them in place with no reload.

  Behaviour that did not change: counts and never names, no optimistic updates, the
  409 race refetching and saying so with the guest's form left open, the household
  read gated on the claim hint. Two things did: a failed re-read now leaves the
  list on screen rather than blanking it (as a page, blanking is the whole page),
  and blank organiser copy counts as unset rather than beating the fallbacks.

## 0.20.29

### Patch Changes

- Add `@cire/invites` to the typecheck gate (closes #689, #690).

  `astro check` was never wired into `@cire/invites`, so 98 type errors across 20 files
  had been accumulating unseen. Added the `check` script (matching `@cire/landing`,
  `@cire/host`, `@cire/vendor`) and fixed every error to root cause, in five clusters:

  - Test fixtures missing the `nickname` field `FamilyMember` requires (guest single-greeting
    logic) — added it to every fixture, never loosened the type.
  - Bare `let ref: T` Solid refs assigned only inside JSX (`panelRef`, `backdropRef`,
    `eventsSectionRef`) — switched to the repo's existing `let ref!: T` definite-assignment
    pattern (already used in `cire/landing`'s `DemoModal`/`WaxSeal3D`/`VineCanvas`).
  - Implicit-`any` params on `vi.fn()` test hooks and a `claimWith` test helper that took
    `never[]` and cast around it — gave both real signatures matching
    `unlockRevealSequence`/`RevealHooks`, and removed pre-existing `as never`/
    `as unknown as` casts in `gala/InvitePage.test.tsx` while at it.
  - Two `.astro` syntax errors (ts1381/ts1005) in `classic/Document.astro` and
    `gala/Document.astro`: a developer comment sat between the `<InvitePage` tag and its
    attribute list, an invalid JSX-comment position. Moved the identical comment text above
    the tag — no rendered/guest-facing markup changed.
  - `lib` bumped `ES2022` → `ES2023` in `cire/invites/tsconfig.json` for `toSorted`/
    `toReversed`, matching `cire/api`/`cire/host`/`pulse/web`/`osn/social` precedent; and an
    `Omit<...> & {...}` fix for a `requestIdleCallback` intersection-type conflict with DOM lib.

  Pinned `typescript@^6.0.3` and `@astrojs/check@0.9.10` to match the three sibling Astro
  packages exactly (TypeScript 7 crashes `@astrojs/language-server`). No `as any`,
  `@ts-expect-error`, `@ts-nocheck`, or type-widening used anywhere in the fix.

## 0.20.28

### Patch Changes

- Derive contrast-corrected toast tokens from an invite's palette.

  `--color-error` and `--color-success` are walked against `card`
  (`--color-surface`), but a toast paints on `--color-surface-raised`, which is
  derived as `card ± 0.05` lightness and sits outside that walk. Re-using the page
  tokens on a toast therefore had no contrast guarantee — and on the built-in
  **jewel** preset `--color-success` measures **4.29:1** against the raised surface,
  under the 4.5 WCAG text minimum. Every jewel invite that raised an RSVP
  confirmation was rendering a sub-threshold green.

  `derivePalette` now also emits `--toast-surface`, `--toast-ink`, `--toast-border`,
  `--toast-error` and `--toast-success`, identical in hue and chroma to the page's
  pair but walked against the surface the toast actually sits on. A scheme that
  already works gets its colours back untouched. The tokens ride the existing
  allow-list, so they reach the guest document through the same injection gate as
  every other palette variable.

## 0.20.27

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

## 0.20.26

### Patch Changes

- Gate each cire legal page's draft banner on the fields that page publishes.

  The banner came from `LEGAL_DETAILS_PENDING`, which only covers the entity name,
  the postal address and the contact email. `@cire/landing`'s terms, privacy notice
  and refund policy all also publish `{{MERCHANT_OF_RECORD}}`, and the privacy
  notice publishes `{{RETENTION}}` on top — so filling in the operator's name alone
  would have removed the banner from three live pages that were still printing an
  unfilled token to the reader.

  Each page now calls `draftPending(...)` from `@shared/legal` with every field it
  names beyond the shared identity set, so the banner cannot outlive a placeholder
  the page actually renders.

  `@cire/landing`'s test asserts exactly that, in place of the one it had: that
  test said a page may ship `{{TOKEN}}` text only while a banner is present, but no
  page has held a token in its own source since the identity moved into
  `@shared/legal` — it had been passing on its empty half, and passed throughout
  the bug above.

## 0.20.25

### Patch Changes

- Run the cire devloop behind portless — `https://invite.cire.localhost`, `https://host.cire.localhost`, `https://vendor.cire.localhost`, `https://api.cire.localhost`, `https://cire.localhost` — instead of ports 4321-4326 and 8787.

  The guest site's CSP gains one source, `https://*.localhost`, in `img-src` and `connect-src`: cire-api answers on `api.cire.localhost` under portless, branch-prefixed per worktree, so the exact host cannot be written down. `.localhost` is reserved and loopback-only, so it names nothing anyone else can serve — the same reasoning that already keeps `http://localhost:8787` in the production policy. Without it the devloop breaks the day the policy stops being Report-Only.

  Each package's `dev` is now `portless`, with the real command in `dev:app` behind the `dev-env` launcher from `@shared/dev-urls`. The launcher fills in `WEB_ORIGIN`, `PUBLIC_API_URL`, `PUBLIC_OSN_ACCOUNT_URL` and the rest from the app's own portless hostname, so a worktree's surfaces always address that worktree's API rather than whichever stack happened to claim the port. The Astro ports moved into `astro.config.mjs`, which is what `PORTLESS=0` falls back to.

## 0.20.24

### Patch Changes

- Fix the flash after a guest submits their claim code. The unlock reveal wrote the events section's inline `opacity: 1` before starting its entrance animation, so the browser painted one full-brightness frame of the whole invite that the animation then dropped back to zero — the events blinked in, vanished, and faded in again. Event cards had it worse: nothing hid them, so the stagger's start delay left them at full opacity until Motion committed its first frame. Both are now hidden before the section can paint and only settle on their inline end state once the animation has finished.

  The reveal also no longer runs ahead of the cards. They come from a lazy-loaded component, so on a cold cache — a guest opening their invite for the first time on a phone — the chunk was often still in flight when the claim resolved, and the choreography animated an empty section while the cards slammed into the layout unanimated a moment later. The events step now waits for them, under the form's fade-out and with its own cap, so a slow chunk costs nothing and a chunk that never arrives still reveals the invite.

## 0.20.23

### Patch Changes

- Rewrite the guest legal pages so they describe the product that exists.

  `cire/invites`'s privacy notice and terms were written for one wedding run by two
  people: they named that couple, gave a personal email as the privacy contact, and
  claimed the Privacy Act's personal/family/household exemption. Every guest of
  every other wedding has been reading them since. The household exemption covers a
  couple running their own event; it has never covered the platform underneath them.

  Both pages are now tenant-neutral and describe the split the code actually
  implements — hosts decide what to ask and what to do with the answers, we hold the
  data for them, and we alone decide how long guest data survives the wedding, how
  the site is secured and what telemetry it emits. The last of those is a controller
  decision, so the notice says so rather than claiming a pure-processor role that
  `RETENTION_AFTER_FINAL_EVENT_MS` contradicts.

  Also: a lawful basis per purpose; the dietary field cited under both APP 3.3 and
  GDPR Art. 9(2)(a); a statement that guest data is stored in Australia, which
  replaces `cire/landing`'s claim that data may go "outside Australia" — the
  direction was backwards; and the three "Note for the site owner" blocks are gone
  from the public page, engineering file paths and all.

  `cire/landing`'s terms now state governing law at country level rather than naming
  a state.

## 0.20.22

### Patch Changes

- Stop the closing band fetching 1600w hero art on every phone (tracker #88). The crop layer now renders as two elements: narrow (`md:hidden`) uses `image-set(card 1x, hero 2x)` so a DPR-1 phone loads the 800w `card` variant instead of `hero`; wide (`hidden md:block`) keeps plain `hero`, unchanged, since the band renders near full viewport width there. `image-set()` only sees device-pixel-ratio, not viewport, so the viewport half of the split stays a breakpoint. A new `cropBackgroundImageSetDeclaration` in `image-crop.ts` returns a CSS declaration string (plain `url()` first, `image-set()` second, for the Safari < 17 fallback) rather than the style object `cropBackgroundStyle` returns — a style object can't repeat `background-image` — and is used only by `InviteClosing`; the three other crop-background call sites keep their unchanged object-returning helper.

## 0.20.21

### Patch Changes

- Self-host the invite typefaces instead of loading them from `fonts.googleapis.com`.

  Cormorant Garamond and Lato now ship via `@fontsource/cormorant-garamond` and
  `@fontsource/lato`, bundled and served from the app's own origin. This drops a
  third-party connection from the guest critical path and removes the preconnect
  - preload + `onload` swap dance from all four document shells. Metric-matched
    `@font-face` fallbacks (computed from `@capsizecss/metrics`) keep the layout
    stable while the real faces load, instead of reflowing the hero title on swap.
    The CSP `style-src`/`font-src` and the Google Fonts consent-vendor entry are
    gone with the origins they existed for; the woff2 files land under the
    content-hashed `/_astro/*` path and are cached immutably.

  Only the latin and latin-ext subsets are shipped, and each rule points at the
  `.woff2` alone. Pulling in fontsource's whole-family entrypoints instead would
  put 49 `@font-face` rules on the render-blocking critical path — every subset
  of both families, plus a legacy `.woff` per rule small enough that the bundler
  base64-inlined eight of them into the stylesheet. Names in Cyrillic or
  Vietnamese now paint in the metric-matched fallback by design.

## 0.20.20

### Patch Changes

- P-W1 (cire) — the invite page's post-claim UI is no longer in its initial chunk.
  Both design packs statically imported `RsvpModal`, `DetailsModal`, `EventCard`,
  `PulseAccountLink` and `AuthProvider`, none of which render until the guest has
  claimed a code, so Rollup collected them into the page's eager shared chunk —
  about 14 kB gzipped that every guest downloaded and parsed while still looking
  at the hero, competing with the preloaded hero image for a 4G connection.

  They are `lazy()` now, each subtree behind a `<Suspense fallback={null}>`, and
  `onMount` warms the split-out chunks at idle through the existing
  `prefetchOnIdle` idiom (via `lazy`'s own `preload()`), so the modal open does
  not pay for the smaller first paint. The invite page's eager JS drops from
  43.7 kB to 29.5 kB gzipped on the classic pack and from 43.9 kB to 29.3 kB on
  gala (measured over each island entry's static-import closure). `Toaster` stays
  eager on purpose: it mounts at the page root, and that placement is the fix for
  the toast painting behind the RSVP sheet.

## 0.20.19

### Patch Changes

- Declare the frontend build's environment inputs to turbo, and let the deploy jobs reuse the build cache.

  `turbo.json`'s `build` task listed no `env`, so a var that only reaches the build through the environment — `SITE`, and every `PUBLIC_*`/`VITE_*` var not covered by turbo's framework inference — was absent from the task hash. Two builds of the same commit that differ only in those vars hashed identically, so the dev build and the production build of a package were, to turbo, the same task.

  The Build & Test job runs a bare `bun run build` with no environment set at all. Its artifacts are therefore hashed against empty values, and once the deploy jobs restore that cache they can be handed those env-less artifacts instead of building with the tier's real values. `SITE` alone is enough to show it: it is not framework-inferred, and it is what Astro renders into `<link rel="canonical">` and `og:url`.

  `build` now declares `"env": ["PUBLIC_*", "VITE_*", "SITE"]`, which covers every var the ten frontend build steps set. Each deploy job restores the cache saved by Build & Test — keyed on the lockfile plus the commit SHA, falling back to the lockfile alone — and its build now runs as `bun run build --filter=<pkg>` so it goes through turbo at all; `bun run --cwd <pkg> build` bypassed the cache entirely.

## 0.20.18

### Patch Changes

- Comments only: repoint the cire "tracked in wiki/todo/..." references at GitHub
  Issues — findings at the private `englishstreetventures/osn-tracker`, planned work at open
  issues in `englishstreetventures/osn` under `label:product:cire`. No behaviour change.

## 0.20.17

### Patch Changes

- Gift registry — the guest surface

  Adds the gift list to the invite: `lib/gift-registry.ts` (a typed client over the three guest routes) and `components/gift-registry/`, mounted in both design packs as its own island between the invite page and the footer. It is a separate island on purpose — the public list read needs no session, while the invite page's whole body is claim-gated, so a section inside it could not render for someone who has not yet entered their code. A signed-out guest sees the gifts and a line telling them where to enter that code, not a button that can only fail.

  A guest sees counts and never names: "1 of 2 left", "All reserved", and for a taken item "Another guest has this one covered." The only name on the page is the household's own display name, read from the credentialed household route and handed back to the people who typed it. A gift note is written for the couple and is never rendered here at all.

  Nothing is optimistic. Every count a guest reads came from a read the server had just answered, which is what makes the ordinary race honest: two households tapping the last copper pan at the same moment means the second one gets a 409, and the section refetches both reads, says plainly that another guest was a moment faster and that the list below is now current, and leaves the claim form open with everything they typed still in it. Keeping that form is why the list iterates item ids rather than the item objects — Solid's `<For>` reconciles by reference, and every refetch parses new objects, so iterating the items threw away each row exactly when the 409 path re-read in order to show the new counts beside those words.

  A household may raise its own reservation up to `remaining` plus what it already holds, because the server's claim is an upsert whose availability guard skips the caller's own row; a household holding both of two copies still gets a Change control rather than a dead card. A shop link is re-parsed for `https:` at the render site and renders no link at all otherwise, and carries `rel="noopener noreferrer"` — a render site that trusts its input because of what the server promised is one API change away from being wrong. The household read only fires when the `cire_claimed` hint cookie is present: this section is public and every visitor scrolls past it, so an unconditional call would spend a guaranteed 401 per page view rather than per guest.

  Three states that look alike are kept apart: an unpublished or unentitled registry renders no section at all, a published empty one renders its heading and says the couple have not added any gifts yet, and the couple's shipping address appears only when the API actually sent it — absent covers both "they set none" and "you may not see it", so there is nothing honest to print in its place.

  Left out on purpose: contributions. `kind: "cash_fund"` renders like any other item, because a contribute flow over a backend that cannot yet take a charge would be an interface standing in for something that does not exist.

## 0.20.16

### Patch Changes

- Import the `ImageCrop` type both invite pages already use.

  The classic and gala `InvitePage.tsx` both name `ImageCrop` in the
  `footer.imageCrop` field of `InviteCustomisationResponse` but never import it, so
  neither file has type-checked since the type was introduced. Nothing failed at
  runtime — Astro strips types at build — and `@cire/invites` ships no `check`
  script, so neither the build nor CI ever looked.

  Adds the missing `import type { ImageCrop } from "../../components/image-crop"`
  to both. The module was already there, with tests.

## 0.20.15

### Patch Changes

- Add a guest sign-out control below the post-claim welcome section ("Not the
  Okafor family? Sign out"), for a shared device or a code that opened the wrong
  household's invite.

  It is a real sign-out, not a local reset: it POSTs `/api/claim/signout` to
  revoke the `cire_session` cookie server-side and drops the `cire_claimed`
  restore hint, so a reload lands on the code form instead of silently
  re-opening the household. The returned form is reset to a submittable state —
  code, error, loading flag and the spent single-use Turnstile token all cleared,
  the widget re-challenged — and focus moves to the code input.

## 0.20.14

### Patch Changes

- Close the RSVP sheet faster after Save.

  The confirmed state held for a flat `SAVED_DWELL_MS = 900`, measured from the
  moment the server's 200 landed — so a guest waited `round-trip + 900ms`, and the
  two costs stacked. `POST /api/rsvp` is six sequential D1 round-trips behind a
  Worker, so half a second of "Saving…" followed by nine tenths of a second of
  "Saved" was the ordinary case.

  The dwell is now a budget measured from the click: `savedDwellMs(requestMs)`
  returns `max(SAVED_DWELL_MIN_MS, SAVED_DWELL_MS - requestMs)`, so the request
  time comes out of the dwell rather than being added to it. `SAVED_DWELL_MS`
  drops 900 → 600 and becomes the ceiling rather than a fixed hold;
  `SAVED_DWELL_MIN_MS` (500) is the floor, so a reply slower than the whole budget
  still gets a readable "Saved" — "Saving…" is not a confirmation, and a sheet
  that vanishes on the reply is the original bug this dwell exists to prevent.

  Up to the knee (a reply of `SAVED_DWELL_MS - SAVED_DWELL_MIN_MS`) the budget is
  spent exactly and click-to-close is flat at ~600ms; past it the floor takes over
  and the total is `request + 500`. The floor is sized by the sheet's screen-reader
  `role="status"` region rather than by the visible label — the region is destroyed
  on the same tick the dwell expires, while focus returns to the Respond button —
  so the knee is small and most real saves get the floor: 900 → 500 of dwell, a
  flat ~400ms off every save. The remaining ~200ms is recoverable by hoisting the
  live region to the page root, filed as C-L1.

  Nothing downstream needed retuning: the Respond-button celebration is measured
  from the moment the sheet uncovers that button, and the toast fires immediately
  and outlives the close. The elapsed time is measured with `performance.now()`, which is monotonic —
  a duration should not be able to go backwards under an NTP correction.

  Added tests driving a controllable reply (slow reply gets the floor and nothing
  more; fast reply closes out at the budget), the knee derived from the constants,
  a two-sided assertion on the host-preview hold, and the two guards that keep the
  budget a true ceiling — a non-finite measurement returns the floor rather than
  handing `setTimeout` a NaN delay, and a backwards clock step can't lengthen the
  dwell.

## 0.20.13

### Patch Changes

- Cire guest site: make the RSVP confirmation mark permanent by construction, and fix the save toast.

  `EventCard` now holds the Respond button's bloom fill and tick in one monotone
  signal that no code path sets back to false, with a separate signal owning only
  the tick's stroke animation — a self-cancelling animation can no longer decide
  whether a permanent mark exists (which is how the tick came to unmount 900ms in
  on any path with no recorded row, host preview most visibly). A new `covered`
  prop, wired from the open sheet, holds the mark back until the sheet is off the
  button, so the sweep stays watchable even though the reply is recorded a full
  dwell earlier — and a guest who dismisses the sheet early now ends up with the
  same fully-marked button as one who watches the animation.

  The fill also takes both its `scale-x-0` and `scale-x-100` from `classList`, so
  exactly one is ever present: layering them relied on Tailwind's emitted utility
  order, which resolves conflicts by stylesheet position and could invert under a
  version bump.

  The sweep now marks the _crossing_ into a complete response rather than every
  save that happens to leave the party complete: `RsvpModal` compares the party's
  completeness before and after the save (reusing `hasHouseholdResponded` against
  the pre-save rows) and cues the celebration only when it changes. Editing an
  already-complete reply gets the toast and nothing else — re-running the sweep
  there would animate a transition into a state the button is already in. Every
  successful save still raises a toast saying a response was captured, whether it
  is partial, completing, or an edit.

  The `<Toaster>` moves from inside the events section to the page root, on a new
  `Z_LAYER.TOAST` above the modal layers. Inside the section it was unusable: the
  section is gated on non-preview mode, so host preview had no toaster mounted at
  all, and Motion One's reveal leaves an inline `transform` there that makes the
  section a containing block and stacking context for the fixed toaster — so the
  toast was positioned against the section rather than the viewport and painted
  behind the RSVP sheet it fires underneath.

  Adds a real-Chromium test tier for all of it (`EventCard.browser.test.tsx`,
  `rsvp-confirmation.browser.test.tsx`, `classic/InvitePage.browser.test.tsx`),
  measuring the painted fill seconds after every timer expires and asserting the
  toast has no fixed-position containing block between it and the document body.

## 0.20.12

### Patch Changes

- A household no longer has to answer every invited member of an event in one
  sitting to save an RSVP. `RsvpModal` used to block submit entirely unless
  everyone visible was answered ("Please respond for everyone in your
  party."); it now sends whichever members have an answer — leaving anyone
  still unanswered simply out of the batch, their existing reply (if any)
  untouched — and only blocks an entirely empty submit.

  Every successful save, partial or complete, shows a toast confirming the
  RSVP was recorded. The Respond-button sweep/tick celebration is now
  reserved for the save that leaves every invited member answered — a
  partial save gets the toast alone, and completing the party (now, or on a
  later visit) gets both.

  No backend changes: `POST /api/rsvp` already accepted a subset of a
  household's invited members.

## 0.20.11

### Patch Changes

- Two follow-ups to the RSVP confirmation's `bloom` accent (#395).

  `fog`'s bloom seed only just cleared the `bloom-on-raised` 3:1 floor
  (3.24:1) — barely legible, not comfortably so. `chapel` had the same thin
  margin (3.18:1). Both moved from 60% to 50% lightness, landing at ~4.92:1
  and ~4.83:1.

  The confirmation's fill no longer fades back out after the hold. It used to
  sweep from gold to `bg-bloom`, hold, then sweep back out, leaving only a
  bare tick behind — now the fill and tick both stay once the sweep-in has
  played, for every event the household has answered (including a fresh page
  load, not just the one just confirmed), matching the settled state a
  returning guest already saw from the tick alone. `EventCard`'s `filled`
  signal is now a one-way latch — it starts at whatever `responded` was when
  the card mounted, and is otherwise only ever set by the celebration, never
  reset — deliberately not kept in live sync with `responded` after mount, so
  the button doesn't fill silently behind the RSVP sheet before the sweep-in
  guests actually watch.

## 0.20.10

### Patch Changes

- Swap the RSVP confirmation button's sweep fill and tick from a fixed green
  (`--color-success`) to the `bloom` accent — the second chromatic colour every
  invite's palette already derives, previously unused on the guest site. Reusing
  `gold` (the button's base colour) would have made the "before" and "after"
  states the same colour family, so this gives the confirmation its own accent
  instead.

  Giving `bloom` a real render site (the fill + permanent tick, both painted on
  `--color-surface-raised`) meant closing the gap `@cire/theme`'s contrast system
  had deliberately left open for it: added a `bloom-on-raised` residual pair,
  mirroring the existing `gilt-on-raised` one, so a straddling palette warns the
  organiser instead of shipping an unreadable tick. That pair caught a real
  failure in the built-in `fog` preset (2.88:1 against the raised surface,
  requires 3:1) — `fog`'s `bloom` seed moved from 63% to 60% lightness to clear
  it; all five curated presets stay clean.

## 0.20.9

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

## 0.20.8

### Patch Changes

- RSVP confirmation: darken the success green and move the tick after the
  "Respond" label.

  `--color-success` on the dark built-in scheme moved from `oklch(72% 0.1421
  146.94)` to `oklch(64% 0.1421 146.94)` — same hue and chroma, just a deeper,
  less neon green for the RSVP button's fill sweep and the permanent tick.
  `semantic()` in `@cire/theme` gained an optional `darkStart` override (default
  unchanged at 0.72, still walked through `ensureContrast` so every scheme stays
  legible) so only success shifted, not error. `cire/invites/src/styles/global.css`'s
  static fallback was updated to match, keeping the lockstep test (T-S1) green.

  On the event card, the tick in the "Respond" button now renders after the
  label instead of before it.

## 0.20.7

### Patch Changes

- Bump the root `overrides.js-yaml` pin from `^4.3.0` to `^4.3.1`, which
  `bun audit --audit-level=high` started flagging via the astro / changesets
  dependency chain against GHSA-724g-mxrg-4qvm / CVE-2026-59870 (quadratic CPU
  consumption in `!!omap` resolution). That CVE's stated affected range is
  js-yaml 5.0.0–5.2.0, which this dependency chain was never on — but 4.3.1
  backports a real fix for the same underlying bug (linear duplicate-key scan
  in `!!omap` handling) into the 4.x line, so the bump still resolves the
  actual defect `bun audit` is matching on. Lockfile-only; no source change.

## 0.20.6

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

## 0.20.5

### Patch Changes

- Move the recorded-RSVP confirmation from the RSVP sheet's Save button onto the
  events section's Respond button.

  The gold fill sweep + drawn tick landed on Save in #380, but that button is
  gone the instant the sheet closes over it — a guest never had time to
  register the confirmation. It now plays on Respond instead: a green fill
  sweeps in with the tick drawing into it, holds, then fades back out while the
  tick stays — settling into a permanent `text-success` mark that a household
  already has an RSVP on file for this event, on this visit and every one
  after. The RSVP sheet keeps a plain "Saved" label and its dwell before
  auto-closing; the animated half moved to `EventCard` (`rsvp-responded.ts`).
  The host preview plays the same flourish (via a new `RsvpModal` `onConfirmed`
  callback, separate from the data-writing `onSubmitted`) but never leaves a
  permanent tick, since nothing is actually saved.

## 0.20.4

### Patch Changes

- Add a real-browser Vitest project to `@cire/invites`, for the bugs jsdom cannot see.

  **The gap this closes was measured, not assumed.** jsdom computes no CSS and no
  layout: it never parses the stylesheet, `getComputedStyle` returns roughly what
  was set inline, and `getBoundingClientRect` is all zeroes. A whole class of this
  app's bugs is therefore structurally invisible to the existing suite — including
  ones that have already shipped.

  `#203` put the Add-to-Calendar popover at `z-90`, below the `z-100` modal it
  opens from, so it painted behind the backdrop: invisible and unclickable. The
  guard added afterwards asserts the _numbers_ in `Z_LAYER`, which is the most a
  jsdom test can do, and it leaves three ways to reintroduce the same bug. A
  `Z_CLASS` entry could name a class Tailwind never emitted — the scanner only
  sees literal source text, so a concatenated class compiles to **no CSS at all**,
  silently, while `expect(Z_CLASS.MODAL_POPOVER).toBe("z-110")` passes either way.
  An ancestor could gain a stacking context and trap the portalled popover
  regardless of how large its z-index is. Or the paint order could simply invert.
  The same blindness covers Tailwind v4's `scale-*` setting the standalone `scale`
  property rather than `transform`, conflicting utilities resolving by stylesheet
  order rather than class-attribute order, the sticky action bar whose `bottom`
  resolves against the scrollport, and whether the global `prefers-reduced-motion`
  clamp actually applies.

  The existing answer to all of these is text-matching drift guards
  (`styles/root-type-scale.test.ts`, `components/rsvp-saved.test.ts`,
  `components/invite-theme.test.ts`), which `readFileSync` a CSS file and regex
  it. They stay — they are fast and they catch a source change. But they pin only
  that the source _says_ the right thing, never that the render _does_.

  **What was added.** `cire/invites/vitest.config.ts` becomes two projects: `unit`
  (jsdom, unchanged behaviour, excludes `*.browser.test.*`) and `browser`
  (Playwright + headless Chromium, includes only `src/**/*.browser.test.{ts,tsx}`).
  Naming decides the project, so every file lands in exactly one and neither glob
  can swallow the other's. `bun run test` still runs the fast tier only — and so
  does CI's default path and the pre-push hook. The browser tier is opt-in via
  `bun run test:browser`, with its own CI step that installs Chromium first,
  mirroring how `test:d1` is already split out.

  Three files prove the tier against pre-existing, documented gaps rather than
  against new code:

  - `z-index.browser.test.tsx` — every `Z_CLASS` entry emits real CSS; a
    modal-launched popover **hit-tests** above the modal via
    `document.elementFromPoint`; no ancestor traps it in a stacking context; the
    modal blocks the page beneath it. Verified to fail when the popover is put
    back at `z-90`, so it reproduces #203 rather than restating the constants.
  - `RsvpModal.browser.test.tsx` — the sticky action bar sits on the scrollport's
    bottom edge, stays put while content scrolls under it, runs full-bleed to the
    panel's content box, and both buttons are the topmost element at their own
    centre. `cire/CLAUDE.md` names this exact case as one to "measure the real
    thing in a browser".
  - `reduced-motion.browser.test.tsx` — the clamp applies to transitions _and_
    animations, `animate-spin` keeps its documented exemption, and a clamped
    transition still lands on its end state and fires `transitionend`.

  **Notes for anyone extending it.** `@solidjs/testing-library` works unchanged in
  browser mode, so there is no second render API and no `vitest-browser-solid`
  dependency — a browser test reads like every other component test here. Both
  projects share `tailwindcss()`, so a browser test gets the same Tailwind build
  the app ships; import `../styles/global.css` to apply it. Two provider details
  cost real time to rediscover and are now documented: `launchOptions` belongs to
  `playwright({...})`, not to an entry in `instances` where it is accepted and
  silently ignored; and `headless` must sit at `browser` level, not inside
  `instances` (vitest-dev/vitest#7661). `prefers-reduced-motion` is a property of
  the browser context, so it is flipped per-test through an `emulateMedia` browser
  command rather than by adding a second instance that would run the whole suite
  twice.

  `VITEST_BROWSER_EXECUTABLE_PATH` lets dev containers and cloud sessions point at
  their prebuilt Chromium instead of downloading a ~300MB matching build. It is
  declared in `turbo.json` under `passThroughEnv`, not `env`: it says _where_ the
  browser is, never _what_ the tests assert, so it must not enter the cache key.

  New convention page at `cire/wiki/conventions/browser-tests.md`, covering what
  belongs in the tier and — as importantly — what does not, since every test that
  could have lived in the fast tier and didn't is a tax on every run.

## 0.20.3

### Patch Changes

- Guest invite: confirm a recorded RSVP instead of just closing the sheet.

  **A successful RSVP was invisible.** On a 200, `handleSubmit` called `onSubmitted`
  and `onClose` back to back, so the sheet vanished the instant the server replied
  and the only evidence anything had happened was a sheet that was no longer
  there. To a guest that is indistinguishable from a mis-tap that dismissed it,
  and the natural response — reopen, re-answer, submit again — is exactly what the
  absent feedback provoked.

  The Save button now becomes the confirmation. A gold fill sweeps it
  left-to-right, a tick draws in behind the sweep, the label changes to "Saved",
  and the sheet holds that state for a beat before closing itself. The dwell is
  the feature: it is the window in which the guest reads the result.

  **The timings are a contract, pinned from three sides.** The sweep is a CSS
  transition and the tick a keyframe, which is what earns them reduced-motion
  handling for free — the existing global `prefers-reduced-motion` block clamps
  both to 0.01ms, so a guest who asks for less motion lands on the finished state
  instantly (measured in Chromium: fully swept and drawn within 32ms). The dwell
  cannot be CSS, because it gates an `onClose()` call, so it is a `setTimeout`.
  That splits one piece of choreography across two languages, and the halves can
  drift apart silently — shorten the dwell below the sweep and the sheet starts
  closing over a half-drawn tick, which no type check, no build and no test would
  catch, since jsdom and happy-dom compute no CSS at all. The durations are
  therefore stated once in `components/rsvp-saved.ts` and asserted from both ends:
  `rsvp-saved.test.ts` pins the dwell against the animation's end and reads the
  keyframe's own numbers back out of `global.css`, and `RsvpModal.test.tsx` pins
  the button's `duration-500`, `origin-left` and `scale-x-0` classes.

  The dwell is deliberately **not** clamped under reduced motion. Cutting it along
  with the animation would close the sheet ~0ms after it confirmed, which is the
  original bug wearing a tick. Less motion is a request for less movement, not
  less time to read.

  **Three details that are easy to get wrong, and their reasons.**

  The fill layer is mounted at `scale-x-0` from first render rather than created
  when the reply lands: a CSS transition needs a starting frame to travel from, and
  an element created already in its end state simply appears there — the sweep
  would silently degrade to a pop.

  The confirmed Save button carries `aria-disabled`, not `disabled`. It holds
  keyboard focus at the moment the reply arrives, and disabling a focused control
  drops focus to `<body>` — outside an `aria-modal` dialog with no keyboard route
  back in, which is the same failure the C-L2 fix in this component already
  documents. The resubmit is stopped by a guard in `handleSubmit` instead, since
  `aria-disabled` is advisory to the browser. For the same reason the in-flight
  40% fade is now applied explicitly on `loading()` rather than through a
  `disabled:opacity-40` variant, which would otherwise drag that fade onto the one
  state that has to look most alive.

  The tick and the sweep say nothing to a screen reader, so the sheet also carries
  an `sr-only` `role="status"` region naming the event. It is mounted empty from
  the start and has its text swapped, rather than being wrapped in a `<Show>` — a
  live region that springs into existence alongside its content is routinely
  missed, whereas a change inside one already being watched is not.

  `onSubmitted` now fires as soon as the server confirms, rather than being held
  until the sheet closes, so the events section behind the confirmation is already
  showing the new answer when the sheet lifts off it.

  Host preview plays the whole confirmation too, without a network call and
  without calling `onSubmitted`. The point of preview is that a host feels exactly
  what a guest feels, and a preview that skipped the confirmation would hide the
  one piece of feedback this change adds.

  The dwell timer is cleared on unmount, so a guest who dismisses the confirmation
  early (Escape, the close chip, a backdrop tap) can't have `onClose` fired a
  second time on a disposed component.

  **The pre-PR review round found a real bug in the above.** The confirmed state
  keeps focus on the submit button (deliberately) while also disabling Cancel for
  the dwell — and Cancel is the target of the C-L2 focus rescue. If the deadline
  flipped inside the 900ms window, `<Show when={!props.closed}>` unmounted the
  focused submit button, the rescue called `.focus()` on a disabled control (a
  no-op), and focus was stranded on `<body>` outside an `aria-modal` dialog: the
  exact failure C-L2 exists to prevent, reintroduced by the new state. Reproduced
  with a failing test first, then fixed by never disabling that button once
  `props.closed` is true — past the deadline it relabels to "Close" and is the
  sheet's only control, so it must always be reachable.

  Four hardening items from the same round, all fixed here: the resubmit guard now
  covers `loading()` as well as `saved()`, since `disabled` only stops paths that
  route through the button and a dispatched `submit` would otherwise orphan the
  first request's `AbortController` (S-L1); the dwell timer is registered before
  the rows are handed up, so a parent that unmounts on `onSubmitted` can't leave a
  timer to fire on a disposed instance (S-L2); the three success-path signal
  writes share one `batch()`, halving the attribute churn on the frame the sweep
  starts (P-I1); and the two tests that waited out the real 900ms dwell now use
  fake timers (P-I2) — the suite got _faster_ despite eight new tests, 7.8s → 6.3s.

  Coverage closed alongside: a failed submit must leave the sheet fully
  re-submittable (every existing error test asserted only the message, so a
  confirmed state leaking into a `finally` would have passed all of them); the
  parent's mid-confirmation `existingRsvps` write-back is now exercised against
  the real component rather than resting on a comment; the label's ink-flip delay
  joined the timing contract as `INK_FLIP_DELAY_MS`; and `rsvp-saved.test.ts` now
  asserts the reduced-motion block _actually clamps_ both durations, rather than
  only that the tick isn't exempted from it.

  Reviewed security-neutral otherwise — no new network call, payload field,
  dependency, DOM sink, or auth/session/consent boundary change, and the C-H2
  dietary gate is byte-identical and slightly tightened. Performance-neutral and
  compositor-correct: measured +193 B gzip CSS and ~+405 B gzip JS, absorbed into
  the existing chunk.

  Verified in a real browser as well as in the suite, since none of the visual
  half is observable to jsdom: the fill reaches 202px of the button's 204px with
  `transform-origin` at the left edge, `transition-property` resolving to
  `transform, translate, scale, rotate` (Tailwind v4's `scale-*` sets the
  standalone `scale` property, so a `transition-transform` that didn't list it
  would animate nothing), the label flipping to `--color-bg` on gold, and the tick
  path fully drawn. cire/invites 728 → 748 tests.

## 0.20.2

### Patch Changes

- Guest invite: make the claim code field legible and properly labelled, and give
  the form's visibility a single owner.

  Reported as "the claim input box is disappearing sometimes", with a screen
  recording from a phone on 4G.

  **The field was invisible.** Measured against the live invite's palette, the
  input's fill was `bg-transparent` — literally 1.00:1 against the section behind
  it — and `border-border` (the scheme's ink at 0.12 alpha) put its outline at
  1.27:1. On a pale scheme that is a cream rectangle on a cream band, and it reads
  identically to the outlined submit button below it. Fill and border now come
  from `--color-text` at 0.045 / 0.55: **1.09:1 and 3.53:1** on the live palette.
  The border alpha is set by WCAG 2.1 SC 1.4.11, which asks 3:1 of the visual
  boundary identifying a control — 0.55 is the lowest value clearing it on the
  worst preset/tone pair (garden/ground, 3.23:1), found by compositing over every
  `PALETTE_PRESETS` entry × all three section tones in a real browser.
  Ink-at-alpha rather than a surface token on purpose: the organiser picks which
  surface this section sits on (`welcome_tone`: ground / card / raised), so any
  fixed token vanishes on the tone that matches it, whereas ink steps away from
  whatever is actually behind it on every palette and in the right direction.

  The input also gains `aria-label="Invitation code"`. It had only a placeholder,
  which is not an accessible name and disappears on input — so the page's one
  control was an unnamed edit field to a screen reader or voice control.

  Both packs carry all of it; gala renders its own claim markup rather than
  reusing `LoginSection`, so both are pinned by tests against silent divergence.

  **The form's visibility now has one owner.** `unlockRevealSequence` wrote
  `loginForm.style.display = "none"` directly on an element whose `display` is
  also a reactive SolidJS binding. Solid diffs a style binding against the last
  value _it_ wrote, so that imperative write didn't duplicate the binding — it
  desynchronised it: Solid went on believing `display` was `""` and would skip
  every later attempt to show the form again, for the life of the page. Latent
  today only because nothing sets `claimResult` back to `null`; a sign-out or a
  rolled-back claim surfaces it immediately.

  The sequence now _reports_ the swap through an `onFormHidden` hook and never
  touches `display`; the island owns it through one `revealed` signal, which
  `LoginSection` reads via a new optional `revealed` prop (absent ⇒ derived from
  `result`, so callers that don't choreograph — and the greeting tests — are
  unchanged). `handleClaimed` sets it in a `finally`, so a motion chunk that fails
  to load can no longer leave the code form sitting on top of a claimed invite —
  previously that was covered only incidentally, by the binding this replaces. The
  three signal writes on the session-restore path are now wrapped in `batch`, so
  `revealed` can never be observable ahead of the result that justifies it.

  It also fixes the fade the choreography was written for: deriving `display` from
  `claimResult` meant Solid hid the form the instant the claim resolved, a beat
  _before_ the sequence ran, so step 1 was animating an already-invisible element.
  The form now stays on screen for its own fade-out.

  **Root cause of the disappearance is NOT confirmed, and nothing here claims to
  fix it.** Ruled out by reproduction against the live wedding's exact palette, on
  both the dev server and a real `wrangler dev` production build: a slow, failed or
  stalled `GET /api/invite/:slug` revalidation; a Solid `Suspense` fallback (Astro
  wraps every island in one, but the resource carries an `initialValue` and never
  suspends); hydration-key mismatch; the returning-guest session restore; and every
  Turnstile failure mode. An earlier revision of this branch also switched the
  island from `client:visible={{ rootMargin: "600px" }}` to `client:load` on the
  theory that hydration was landing under the guest's finger; that was **reverted**
  after measurement showed the claim section starts at exactly `100dvh` (the hero
  is `min-h-dvh`), so a 600px root margin already intersected at scroll 0 and the
  island was hydrating at load either way. What remains is WebKit-specific and
  needs a real device.

## 0.20.1

### Patch Changes

- Point the guest site's bare domain (`/`) at the marketing site instead of at a
  wedding, and delete the "primary wedding" concept behind it.

  `/` used to resolve the **most-recently-created** wedding via a public
  `GET /api/primary-wedding` and redirect to `/<slug>`. That was a single-tenant
  assumption held over from the bespoke era: with more than one wedding live, the
  root served one arbitrary couple's invite to every visitor, and any anonymous
  caller could learn whose invite was newest.

  The endpoint wasn't re-pointed at a better "primary" — there is no correct single
  wedding to resolve, so the concept is gone:

  - `pages/index.astro` now 302s to `PUBLIC_MARKETING_URL` (default and production
    value `https://cireweddings.com`, wired in `deploy.yml`), resolved through
    `resolveMarketingUrl`, which falls back to the apex for an empty, whitespace,
    relative or non-`http(s)` value — a plain `??` would let a present-but-empty
    env var through as `""`, and an empty `Location` resolves against the request
    URL, turning `/` into a redirect loop. It makes no API call, so the route has
    no failure mode and no neutral/error state left to render.
    Query strings are dropped — the only one that ever rode `/` was a `?code=`
    host-preview deep link, meaningless to the marketing site and not something to
    forward off-origin. 302 rather than 301, since where the root points is a
    product decision and a permanent redirect would stick in browser caches.
  - Deleted `routes/primary-wedding.ts` (and its tests),
    `weddingsService.primaryWeddingSlug()`, and the guest-side
    `fetchPrimaryWedding()` helper.
  - `weddings_created_at_idx` (migration 0053, added purely to serve that query) is
    kept — dropping it costs a migration and buys nothing at this table size — but
    is now flagged in the schema as a removal candidate.

  Guests are unaffected: they have always arrived on their own `/<slug>` invite
  link, which is unchanged.

## 0.20.0

### Minor Changes

- Open a returning guest's invite without asking for their code again, and take the
  network latency out of the moment a code is entered.

  - `@cire/api`: new `GET /api/claim/session` — a restore read gated by
    `sessionAuth()` that returns the same payload `POST /api/claim` returns, keyed
    on the `familyId` derived from the `cire_session` cookie. It accepts no claim
    code and the caller cannot name a family, so it is not a second credential
    surface. A required `?slug=` binds the restore to the wedding being rendered
    (the guest site serves every wedding from one origin, so an unscoped restore
    could paint one wedding's events into another's page — and an RSVP sent from
    that state would write to the wrong wedding's events). The response is
    `Cache-Control: no-store` + `Vary: Origin, Cookie`, since the body is selected
    entirely by the cookie and carries special-category dietary text. It re-checks
    `families.deactivated_at` as defence in depth and clears a stale cookie on
    that 401 — but never on a wrong-wedding 401, where the session is still good. Both entry points now build through a shared
    `buildClaimResponse`, so the events list and the claim-gated closing section
    cannot drift between claim and restore. Mounted as a sibling Elysia instance
    with its own 60/min limiter (`claimSessionLimiter`) rather than sharing the
    claim endpoint's 5/min brute-force budget, which a page-load-frequency read
    would otherwise exhaust. A matching native `CLAIM_SESSION_RATE_LIMITER`
    ratelimit binding is declared at top level and under `[env.production]` and
    wired in the Worker entry, so that cap is a real global edge limiter rather
    than a per-isolate in-memory fallback.
  - `@cire/invites`: both design packs restore an existing household session on mount,
    so a guest who has already opened their invite lands straight on their events.
    The restored events section skips the unlock choreography (there is no unlock
    to perform on a return visit) and never starts at `opacity-0`. Adds a
    `preconnect` to the cire-api origin — the guest site and the API are separate
    origins, so the browser otherwise paid DNS+TCP+TLS in the middle of the claim
    request — and prefetches the unlock/modal animation chunks at idle, which were
    previously fetched after the interaction that needs them. Both prefetches are
    hints: every call site keeps its own import and its existing fallback. The
    restore is gated on a non-credential `cire_claimed` marker written by a
    successful claim, so a first-time visitor never spends a request on a
    guaranteed 401, and the island hydrates with a `rootMargin` so the restore
    starts while the full-viewport hero is still on screen rather than once the
    guest has already scrolled to the code form.

## 0.19.4

### Patch Changes

- Fix the RSVP-by line failing WCAG AA contrast on a pale palette.

  Reported from a live invite: "Kindly respond by …" measured **3.35:1** against
  its section background (WCAG 1.4.3 asks 4.5:1 for 0.85rem text). Nothing was
  broken in the organiser's palette — `--color-gold` is the _metal_, and
  `derivePalette` deliberately holds it only to the 3:1 UI floor so a genuinely
  gold gold isn't bleached into a cream. Painting a sentence with it was the bug.

  `@cire/theme` now derives **`--color-gold-ink`**: the same hue walked to the
  text minimum against all three surfaces (`ground`, `card`, `raised`), since a
  section's tone is the organiser's pick and any of them can be the backdrop.
  `--color-gold` is untouched, so rules, borders, buttons and display headings
  keep the colour that was chosen. `--color-text-muted` — which paints the same
  line once RSVPs close, and every venue/description on the page — moves from the
  3:1 UI floor to the same three-surface text minimum; it is a derived grey nobody
  picks, so nothing of the scheme is spent enforcing it (the same live palette had
  it at 4.36:1).

  On the guest site the RSVP-by line (both design packs) and the event-card date
  switch to `text-gold-ink`. The date closes **C-M2**, which had the `chapel` and
  `garden` presets shipping it at 3.58:1 and 3.91:1. All five curated presets are
  unchanged on `evergreen`/`jewel`/`fog` and clear 4.5:1 everywhere.

## 0.19.3

### Patch Changes

- Sweep the rest of the invite onto the prose gold.

  The follow-up to the RSVP-by line fix: 45 utility sites across 15 components,
  plus 8 raw-CSS declarations in `SiteFooter.astro` and `LegalLayout.astro`, move
  from `text-gold` to `text-gold-ink` — section eyebrows, control labels, modal
  headings, the consent banner/gate/preferences links, the claim-code notices, the
  legal pages' links and headings. Without it, a contrast scan of a pale invite
  kept reporting the eyebrow sitting directly above the line that had been fixed.

  The rule: **the metal paints borders, fills, icons and large display text; the
  prose gold paints anything read below WCAG's large-text bar.** Sizes are measured
  against the smallest each element can actually render at — the `clamp()` minimum
  times the organiser's `small` heading scale (0.85), not the value read off the
  class. That distinction is what separates gala's claim heading (20.4px at
  `small`, so prose) from classic's (27.2px, so metal).

  Five sites keep the metal deliberately: both design packs' hero couple names,
  classic's claim heading, the 404 numeral, and the map pin — an SVG icon, which
  is a graphical object at the 3:1 bar rather than text.

  The consent dialog's "Always on" chip also loses its `/80` alpha along with the
  swap. An alpha-modified colour over a surface has no single contrast ratio for
  the derivation to enforce, so `text-gold-ink/80` would have looked fixed without
  being fixed.

  Guarded by a static source scan (`styles/gold-text-token.test.ts`) whose
  allow-list is five explicit entries with a written reason each, rather than a
  size heuristic — parsing `calc(clamp(…)*var(…))` to guess whether something
  clears 24px is how a guard like this fails open. It is verified to fail when a
  single swap is reverted.

## 0.19.2

### Patch Changes

- Close the gaps a mutation-tested review found in the contrast work.

  **A missing residual pair.** The prose walk runs `[card, raised, ground]`, so
  only the last surface is guaranteed on exit — a later step can push a colour
  back off `card`. `--color-surface` is the modal shell, and the sweep had just
  moved six RSVP-sheet sites onto `--color-gold-ink` there. A brute-force sweep
  put roughly 1 in 100 random schemes below 4.5:1 on that surface with no warning
  firing, on _coherent_ palettes, not the acknowledged straddling case. Both prose
  tokens now have an on-surface pair.

  **`global.css` had drifted from the derivation.** Widening the lockstep test
  from four spot-checked tokens to all of them found five: `--color-text-muted`
  (an alpha form composited to 4.24:1 on raised), `--color-surface-raised`,
  `--color-border`, `--color-error`, `--color-success` and `--invite-hero-grad-1`.
  This is not cosmetic — `/privacy` and `/terms` never receive a derived palette,
  so they paint these literals verbatim, which is why the sweep across
  `LegalLayout.astro` had been a no-op.

  **The guard could be bypassed three ways**, each mutation-proved: a Tailwind
  arbitrary value (`text-[var(--color-gold)]`), the JSX style-object form this
  codebase already uses (`style={{ color: "var(--color-gold)" }}`), and a class
  string in a plain `.ts` module, which the walk never opened. It now scans `.ts`
  and matches both variable spellings.

  **Comment stripping could erase real code.** A `/*` inside a string literal — a
  CSP source list, a path glob — opened a fake comment that swallowed everything
  to the next `*/`. Block stripping is anchored now; the first attempt at that
  anchoring was itself too loose and ate an entire Astro file (`interface Props {`
  followed by a JSDoc line looks like a JSX comment opener), which the count-based
  allow-list caught.

  Also restores coverage for `muted-on-ground`, whose only two assertions were
  rewritten away, via a scheme that fires every pair.

## 0.19.1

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

## 0.19.0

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

## 0.18.0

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

## 0.17.3

### Patch Changes

- Refresh dependencies across the cire stack as part of the monorepo-wide
  maintenance audit — `astro` 7.1.1 → 7.1.3, `@astrojs/cloudflare` 14.1.3 → 14.1.4
  (fixes an Actions dev-server crash and an over-ridden `cache: { enabled: false }`
  in wrangler config), `tailwindcss` 4.3.0 → 4.3.3, `wrangler` 4.100 → 4.114,
  `miniflare` → 4.20260722.0, `vitest` → 4.1.10, `solid-js` 1.9.13 → 1.9.14, and
  `effect` 3.21.2 → 3.22.0.

  All patch/minor bumps; no breaking changes or migration steps.

## 0.17.2

### Patch Changes

- RSVP sheet spacing — action bar seated on the sheet's edge, balanced guest cards.

  Three layout defects in the guest RSVP sheet (`RsvpModal` on `AnimatedModal`),
  measured in a real browser at 390×844 and 1280×900:

  **The action bar floated 41px above the sheet's bottom edge.** The Cancel/Save
  row is `sticky bottom-0` and cancelled the panel's bottom padding with
  `-mb-[max(2.5rem,env(safe-area-inset-bottom))]`. But a sticky box resolves
  `bottom: 0` against the scrollport, so the negative bottom margin doesn't
  stretch the bar down into the padding — it _hoists the bar up_ by 40px. The
  result was an empty band of surface below the bar, with guest content visible
  under it. `AnimatedModal` gained a `flushBottom` prop that drops the panel's own
  bottom padding, and the bar dropped the negative margin: the bar now owns the
  bottom edge and its safe-area padding, sitting flush at every breakpoint.

  **The bar permanently clipped the last guest's card.** Same cause: the 40px hoist
  overlapped the card above it by 20px on a short sheet, and by up to 100px on a
  scrolling one. Scrolled fully to the bottom the overlap remained ~19px, so the
  last card's bottom edge could never be seen. It now clears the bar by the form's
  own 20px gap.

  **Each guest card was top-heavy — 58px above the first control, 21px below.**
  A `<legend>` is laid out in the fieldset's top border and the block-start
  padding is added _below_ it, so `p-5` stacked the legend's line box (26px) and
  its `mb-3` on top of another 20px. The card takes `pt-0` now, keeping `px-5
  pb-5`; the first control sits ~25px under the border, level with the 20px inset
  on the other three sides.

  `AnimatedModal`'s default padding branch (no `flushBottom`) is unchanged, so
  `DetailsModal`'s spacing is untouched — but see the close-button change below,
  which does alter both modals. Regression tests pin the two padding modes, the
  bar's lack of a negative bottom margin, and the card's asymmetric padding.

  **Close button no longer scrolls out of view.** Same component, adjacent defect:
  `AnimatedModal`'s "×" was `absolute` _inside_ the panel, which was itself the
  scroll container, so on any sheet tall enough to scroll it left the viewport
  entirely and the guest was down to Escape or a backdrop tap. The panel is now a
  non-scrolling frame (`flex flex-col overflow-hidden`) holding the close button
  alongside a `min-h-0 overflow-y-auto` inner scroller that carries the padding.
  The button needs no z-index — a positioned box already paints over its
  non-positioned in-flow siblings — and gained `bg-surface` + `rounded-full`
  because content now passes underneath it as it scrolls. `DetailsModal` gets the
  fix for free. This also gives the sticky action bar a containing block that is
  the scrollport itself.

  **Keyboard scrolling, restored.** Pinning the close button outside the scrollport
  cost the sheet its keyboard: focus landed on that button, whose nearest
  scrollable ancestor is now the `overflow-hidden` frame and then a `<body>` the
  modal deliberately locks, so Arrow and Page keys moved a scrollable sheet 0px
  (measured). Focus now lands on the scroll container itself (`tabindex="0"`,
  which also puts it in the focus trap) — ArrowDown 0→40px, PageDown 40→594px,
  Home back to 0. The close button stays first in DOM, so it is still the first
  stop when tabbing round. The scroller also takes `scroll-pt-14`, reserving the
  button's 52px footprint so tabbing backwards — which scrolls a target to the top
  of the scrollport, exactly where the button sits — can never park a control
  underneath it.

## 0.17.1

### Patch Changes

- Docs-only: root `CLAUDE.md` now reaches for the Obsidian MCP first when looking
  something up in the wiki. The vault is served by the `mcp-tools-istefox` MCP
  Connector plugin, registered as the `obsidian-wiki` server, so a session can
  search by meaning (`search_vault_smart`), read many pages in one call
  (`get_vault_files`), and walk the graph (`get_backlinks`) instead of grepping
  markdown. Documents the three-rung ladder (MCP → `obsidian` CLI → grep), where
  each rung exists — the first two need a local Obsidian over `127.0.0.1`, so
  remote sessions, cloud agents and CI go straight to grep. The vault path is
  baked to the `main` worktree's `wiki/`, so it answers from `main` whatever
  branch the session is on: the MCP is read-only (its write tools would edit
  `main`), a `git diff --name-only origin/main...HEAD -- wiki/` guard catches the
  pages where the branch and `main` disagree, and a `--ff-only` pull of the `main`
  worktree keeps the index fresh. Also folds in the
  Cloudflare Workers debugging notes (tail the failing service first, JSON/JWK
  secret handling, redeploy to cycle isolates, first-deploy module-eval crashes,
  named-env routes). No code change.

## 0.17.0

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

## 0.16.9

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

## 0.16.8

### Patch Changes

- Replace the Pinterest-specific consent gate with a site-wide consent framework,
  and gate the Google Maps venue embed behind it.

  Consent used to be a property of one component: `PinterestBoard` carried its own
  `cire:pinterest-consent` localStorage key, signal, prompt and copy, and was the
  only gate on the site — while the Google Maps embed sent an equivalent IP +
  user-agent transfer to Google on every event-details open, with no gate at all.

  New `lib/consent/` provides a category model (`necessary` / `functional` /
  `embeds` / `analytics`), a vendor registry that is the single source of truth for
  every third party, a versioned consent record stored in a `cire_consent` cookie,
  and a shared Solid store. New `components/consent/` provides the banner (Accept
  all / Reject all / Choose, rendered through one component so refusal can never be
  visually demoted), the per-category preferences dialog, a `<ConsentGate>` wrapper,
  and a standing "Privacy Choices" control in the site footer.

  `<ConsentGate>` does not render its children while a category is off, so a gated
  component's effects never run — that is what makes the gate real for Pinterest's
  injected tracker rather than merely cosmetic. Google Maps falls back to the
  existing CSS map card instead of a permission notice, so refusing costs the guest
  only the interactive tiles.

  Defaults are **opt-out**: third-party content and preferences apply to a guest
  who hasn't decided, and the banner says so plainly — naming Google and Pinterest
  and offering the off switch — rather than asking a question whose answer has been
  assumed. Analytics stays opt-in, because nothing uses that category yet and a
  default can only cover what the guest was actually shown. Three grant maps are
  kept deliberately distinct: the required-only floor (what "Reject all" writes,
  and what applies before the cookie has been read), the opt-out defaults (what
  applies once we know there is no stored decision), and accept-all. Collapsing the
  first two would ignore a refusal for one tick on every page load.

  The vendor registry drives the preferences dialog and the `/privacy` third-party
  list, and a test asserts every declared origin is present in the CSP — so the
  notice, the dialog and the security headers can no longer disagree.

  Google Fonts is declared `enforcement: "always"` and disclosed as ungated in both
  the dialog and `/privacy`: the font `<link>` is in the document `<head>`, so it
  loads before any choice can apply. The fix is to self-host the fonts and remove
  the vendor rather than to put the site's typography behind a switch.

  Behaviour change: the legacy Pinterest consent key is deleted rather than
  migrated. Under the opt-out defaults this no longer changes what a returning
  guest sees — the embed loads either way — but it does mean the key is never
  promoted into a stored decision, so those guests still get the banner and a real
  chance to switch it off.

  Review follow-ups folded in before merge: `decidedAt` now fails closed on an
  unparsable or oversized value rather than being carried forward unchecked; the
  vendor registry's `privacyUrl` is asserted to be `https://` so a `javascript:`
  URL added later fails the test run instead of becoming an `href` sink; the
  registry↔CSP join is now asserted in **both** directions, since an origin the CSP
  permits with no vendor entry would be contactable but absent from the privacy
  notice; and the preferences dialog states plainly that switching a category off
  does not unload third-party code that already ran this visit.

## 0.16.7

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

## 0.16.6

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

## 0.16.5

### Patch Changes

- Gala invite design pack: editorial left-aligned hero, mobile-visible asymmetric story, bordered claim panel, 960px left-aligned events column; organiser selector gains thumbnails, live-preview links and keyboard navigation; `?design=` SSR preview override.

## 0.16.4

### Patch Changes

- Invite design selector: `design_id` on the customisation row, `PUT /invite/design` with catalog validation and a (dormant) `premium_templates` entitlement gate, a guest-site design registry with the existing layout as the `classic` pack, and an organiser Design section with lock badges.

## 0.16.3

### Patch Changes

- Tighten the invite's typography and click affordances.

  Display headings are now upright rather than italic, and the two hardcoded gold
  uppercase labels above the welcome greeting are folded into the greeting itself,
  so the page carries far fewer competing micro-labels. On each event card
  "Respond" is now the one filled button and the second button reads "Event
  Details", so the act the invite exists for is the obvious one.

  Every clickable control says so under the pointer again — Tailwind v4's preflight
  drops the browser's own `cursor: pointer` on `<button>`, which left every button
  on the invite reading as inert text. Text fields get a caret, disabled controls
  get the blocked cursor, and keyboard focus is now visible on every control from
  the base layer.

  Guests who ask their device for reduced motion get the post-claim reveal with no
  choreography: same content, no animation. Dialogs open and close the same way —
  the animation library drives the Web Animations API, which ignores the CSS
  reduced-motion overrides, so the guard has to live in the JavaScript. Delays are
  cut alongside durations now, with the loading spinner exempted so it keeps
  turning rather than freezing into a static ring.

  The hero preload asks for the one variant the page actually paints, instead of a
  set that made the browser fetch a second, sharper render at top priority and race
  the real image for the connection. The hero can also grow past the
  viewport when a couple's title is long instead of clipping it, the page can no
  longer pan sideways on a small screen, and the invite signs off in the couple's
  name above the legal links.

## 0.16.2

### Patch Changes

- Render a chosen colour scheme rather than the built-in one when the organiser
  edited no individual seed.

  Picking a preset saves the KEY with five null seeds — by design, so a later
  change to a preset's palette reaches every invite that chose it. But a null seed
  resolved to the DEFAULT preset, so every scheme rendered as the built-in
  evergreen to guests while previewing correctly in the builder. `derivePalette`
  now takes the preset and resolves each null seed against it; an unrecognised key
  still degrades to the built-in scheme. `resolveSeeds` is now the single
  definition of what a half-filled scheme means, shared by the guest render and
  the builder preview.

  Caught on the live preview tier, which is the only place the whole chain —
  organiser save → API → guest render — is visible at once.

## 0.16.1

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

## 0.16.0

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

## 0.15.3

### Patch Changes

- Fix guests seeing no events after a successful claim: the unlock reveal was written for Motion One (v10) but runs on motion v12, which ignores the removed `easing` option and reverts elements to base styles when a keyframe animation finishes — leaving the events section at its `opacity-0` base forever. Reveal steps now persist their end state as inline styles, use the v12 `ease`/`startDelay` option names, and are guarded so a throwing or stalled animation (or a failed motion-chunk import) can never hide the invite. Also escapes the code input's `pattern` hyphen (Chrome v-flag rejected the pattern) and bakes `PUBLIC_OSN_ISSUER_URL` into the guest-site deploy build so the Pulse account-link island stops dialling localhost in production.

## 0.15.2

### Patch Changes

- Domain reshuffle: guest invites → `invite.cireweddings.com`, organiser →
  `host.cireweddings.com`, marketing landing → apex `cireweddings.com`.

  Code side: `cire/invites/wrangler.jsonc` Worker route `cireweddings.com` →
  `invite.cireweddings.com` (custom_domain auto-provisions on deploy); deploy.yml
  `PUBLIC_SITE_URL`→`invite.`, `PUBLIC_CIRE_WEB_URL`→`invite.`,
  `PUBLIC_ORGANISER_URL`→`host.`, landing `SITE`→apex; cire-api `WEB_ORIGIN` gains
  `invite.`+`host.` (old apex+`app.` kept for the cutover window, pruned after).

  No apex 301 for old invite links — there are no apex-based invite links in the
  wild (guests use the full link). The remaining Cloudflare-dashboard steps (attach
  `host.` to cire-organiser Pages, move the apex custom domain to cire-landing
  Pages, confirm `invite.` on the Worker) + the osn-api manual redeploy are tracked
  in `wiki/apps/cire-landing.md` → "Apex cutover" and the production-deploy runbook.
  Passkeys are unaffected (`OSN_RP_ID` stays the registrable apex `cireweddings.com`).

## 0.15.1

### Patch Changes

- Fix the broken guest-site (cire/invites) production deploy: strip the unsupported
  `legacy_env` field from the adapter-generated Worker config before `wrangler
  deploy`.

  `@astrojs/cloudflare` writes a top-level `"legacy_env": true` into the generated
  `dist/server/wrangler.json`. Wrangler **4.111.0 removed support** for that field
  and now hard-errors (`The "legacy_env" field is no longer supported`). Because
  `cire/invites` pins no wrangler, the deploy job's `bunx wrangler` fetches the latest,
  so the guest-site deploy has failed on every merge since 4.111 shipped —
  `cireweddings.com` was frozen at the last-good build (the site stayed up; new
  `cire/invites` changes just stopped reaching prod). `cire-api` was unaffected: it
  uses a hand-written `wrangler.toml` (no `legacy_env`) and pins `wrangler ^4.96`.

  `deploy.yml`'s `deploy-cire-web` job now deletes `legacy_env` from the generated
  config between build and deploy. Removing it is behaviour-neutral — `legacy_env:
  true` was already the default (each environment deploys as its own Worker), so
  the deploy is byte-identical minus the rejected field. Verified by building
  `cire/invites` and running `wrangler@4.111.0 deploy --dry-run` against the stripped
  config: it bundles + validates cleanly (no second unsupported field behind it).

## 0.15.0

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

## 0.14.0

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

## 0.13.1

### Patch Changes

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

## 0.13.0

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

## 0.12.14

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

## 0.12.13

### Patch Changes

- Fix the guest invite's **events section vanishing** when a malformed/partial theme
  payload reaches the render boundary. `sectionThemeVars` destructured
  `theme[section]` unguarded, so a truthy-but-partial `theme` (a missing section
  sub-object — e.g. a shape mismatch on the no-store invite revalidation, or future
  payload drift) threw a `TypeError`. That call computes the inline CSS variables
  for the events ("details") section wrapper on the guest invite, so the throw
  crashed the whole `InvitePage` island and the **events list disappeared** — the
  hero/blur change that bumped the customisation row was the trigger that re-fetched
  the theme.

  `sectionThemeVars` now reads the section colours defensively (`theme[section]?` →
  fall back to the built-in tokens), mirroring the resilience the organiser-side
  preview helper (`invite-theme-preview.ts`) already had (`theme.accent[section] ??
  default`). A partial theme now renders with the global fonts and the default
  section colours instead of crashing, so the events can never be taken down by a
  theme/customisation payload issue. Adds a regression test covering the
  partial-theme case.

## 0.12.12

### Patch Changes

- Add `@cire/landing` — the marketing site for the apex `cireweddings.com`.

  A new static Astro + SolidJS + Tailwind v4 package whose brand tokens, fonts and
  footer are kept identical to `cire/invites`, so the page sells the invite product by
  being a piece of it. It opens with the signature **wax-seal "unveil"** hero (an
  envelope sealed with a gold wax disc that lifts, flap swinging open, to reveal the
  headline + CTAs — keyboard-operable and reduced-motion aware), then an editorial
  promise, alternating feature rows, how-it-works, a privacy/craft section, a FAQ
  and the final CTA. Photography is hotlinked from Unsplash and centralised in
  `lib/site.ts` so it (and the CTA targets) are one-line swaps.

  The "See it live" section embeds a real, fully interactive invitation whose RSVP
  is a deliberate **no-op** (nothing leaves the browser; test-asserted). A
  testimonials section is fully designed but hidden behind a flag until real,
  permissioned quotes exist.

  `@cire/invites`: the organiser **host-preview RSVP** — previously greyed out
  (`disabled` in preview mode) — is now the same interactive no-op. The Respond
  button stays enabled and the RSVP modal carries a `preview` flag that
  short-circuits submit (no `/api/rsvp` POST) behind a "nothing you send here is
  saved" banner, so a host can feel the exact guest flow without writing RSVP data.

  Ships to a non-apex Cloudflare Pages preview; the apex cutover (invites →
  `invite.`, organiser → `host.`, landing onto the apex) is a separate change. See
  `wiki/apps/cire-landing.md`.

## 0.12.11

### Patch Changes

- Retire the deprecated `events.date` and `events.location` columns.

  They were kept "for backwards compatibility with migration 0001" but have been
  fully superseded by the canonical timing (`start_at` / `end_at` / `timezone`) and
  the canonical venue (`address`). This PR migrates every read + write off them and
  then physically drops them via forward-only migration
  `0025_drop_deprecated_event_cols.sql`:

  - `/api/claim` + organiser `listEvents` responses (and the `EventSummary`
    schema/type) no longer emit `date` / `location`.
  - The spreadsheet-import writer stopped setting them on event create/update.
  - The retention sweep's "final event" selection now uses `MAX(end_at)` instead
    of `MAX(date)` (ISO strings are `YYYY-MM-DD`-prefixed, so the lexical
    comparison against the cutoff stays exact).
  - The guest site renders the event day from `startAt` / `timezone`
    (`formatEventDay`) and the venue from `address` (`venueLine`); the organiser
    EventTable dropped its now-redundant Location row.
  - LOCKSTEP DDL mirror in `cire/api/src/db/setup.ts` + the dev seed
    (`cire/db/seed/data/events.ts`, `generate.ts`, regenerated `dev-seed.sql`)
    were updated in lockstep.

  Deploy note: the migration drops columns the old Worker code still expected, so
  the drop is irreversible-forward — deploy the code, confirm healthy, and know
  the dropped data cannot be recovered by rolling the code back.

## 0.12.10

### Patch Changes

- Add the guest "Link my Pulse account" affordance to the invite site.

  After a guest claims their invite, an optional, additive panel
  (`PulseAccountLink.tsx`, mounted post-claim inside `InvitePage.tsx`) lets them
  link their OSN/Pulse account to their household seat. It probes
  `GET /api/account/link` first — a 503 (linking disabled on the deployment) hides
  the feature entirely. Signed-out guests get an OSN passkey sign-in (reusing
  `@osn/auth-ui`'s `SignIn`/`Register`, the same ceremony as the organiser portal — so
  `@osn/client` + `@osn/auth-ui` are now `cire/invites` deps); signed-in guests pick which
  household member they are and `POST /api/account/link` with `{ guestId }` via
  `useAuth().authFetch` (attaches the OSN bearer and silent-refreshes on 401),
  with the `cire_session` cookie riding along. A 409 already-linked is shown as
  linked (not an error); per-member linked/unlinked indicators come from the GET,
  and an unlink control issues `DELETE /api/account/link/:guestId`. Every failure
  path degrades quietly so linking can never break the core invite. The guest-site
  CSP `connect-src` now allowlists the OSN issuer origin.

## 0.12.9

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

## 0.12.8

### Patch Changes

- Docs-only: archive completed cire wiki TODO items out of the open-work shards.
  Moved the done `- [x]` feature items from `wiki/todo/web.md` into
  `wiki/changelog/completed-features.md` and the closed security findings from
  `wiki/todo/security.md` into `wiki/changelog/security-fixes.md`, verbatim
  (branch refs, finding IDs, `[[wiki links]]`, and rationale preserved — a
  relocation, not a summary). The shards now lead with their open items; the 3
  most recent done items are kept inline in `web.md` for context. Also recorded
  one new open item in `web.md`: the Pinterest moodboard live-DevTools deep-dive
  follow-up. No code change.

## 0.12.7

### Patch Changes

- Round the mobile event-details bottom-sheet's top corners more so it reads as a
  card that pops up.

  The "more details" view is rendered by `AnimatedModal` as a bottom-anchored
  sheet on mobile (`items-end`) and a centred dialog on desktop (`md:items-center`).
  Its mobile top corners were `rounded-t-xl` (12px) — bumped to `rounded-t-[1.75rem]`
  (28px) for a pronounced rounded top so the sheet reads as a card sliding up.
  Mobile-first, so the larger top-rounding is scoped to small screens; the desktop
  `md:rounded-lg` (all four corners) override is unchanged, keeping the centred
  dialog look intact.

  Maps embed note: investigated removing the Google Maps Embed iframe's built-in
  "View larger map" / "Open in Google Maps" chrome (redundant with the app's own
  "Open in Maps" button). The Maps Embed API `place` mode has no officially
  documented parameter to suppress it, and hiding it with a CSS overlay would cover
  Google's attribution and violate the Maps Platform ToS — so the embed is left as
  is. The redundancy is cosmetic since the app already provides its own button.

## 0.12.6

### Patch Changes

- Centralise the guest site's z-index stacking order into a single source of
  truth (`src/lib/z-index.ts`).

  Previously `AnimatedModal` hardcoded `z-100` and the `AddToCalendar` popover
  hardcoded `z-110` with no shared constant enforcing their relative order — the
  exact gap that let #203 ship (the popover at `z-90`, _below_ the modal it
  launches from, so it rendered behind the modal backdrop and looked broken).

  A new module exports a `Z_LAYER` scale (`BASE` 0 / `EVENT_CARD` 10 / `MODAL`
  100 / `MODAL_POPOVER` 110) and matching `Z_CLASS` Tailwind class literals
  (`z-0` / `z-10` / `z-100` / `z-110`). `AnimatedModal` and `AddToCalendar` now
  consume `Z_CLASS.MODAL` / `Z_CLASS.MODAL_POPOVER` instead of magic numbers, so
  the ordering is defined in one place. The invariant "a popover launched from
  inside a modal must sit ABOVE that modal" (`MODAL_POPOVER > MODAL`) is
  documented in the module and asserted by a unit test, so this class of bug
  can't recur unnoticed. Pure refactor — the on-screen stacking values
  (modal=100, popover=110) are unchanged.

## 0.12.5

### Patch Changes

- Dep-audit cleanup: drop two now-dead `--ignore` suppressions from the
  pre-push `bun audit` gate (`lefthook.yml`) and refresh the cire security
  backlog to match the actual `bun audit` state.

  - `GHSA-77vg-94rm-hx3p` (devalue sparse-array DoS) — the root
    `overrides.devalue = "^5.8.1"` now resolves `devalue@5.8.1` and the advisory
    no longer appears in `bun audit` at any level. The `--ignore` was a dead
    suppression; **removed**. (`bunfig.toml`'s `minimumReleaseAge` is 3 days —
    the lefthook comment that read "14 days" was stale and is gone with the entry.)
  - `GHSA-gv7w-rqvm-qjhr` (esbuild Deno-module binary-integrity RCE) — cleared by
    `esbuild@0.25.12` (resolved via `overrides.esbuild`), not the ≥0.28.1 the old
    note assumed. Absent from `bun audit` entirely; the `--ignore` was dead and is
    **removed**.

  The two surviving ignores stay (still load-bearing, both **high**, both
  dev/build-only with no Worker/production path): `GHSA-96hv-2xvq-fx4p` (ws DoS via
  miniflare/happy-dom) and `GHSA-fx2h-pf6j-xcff` (vite `server.fs.deny` Windows
  bypass, pinned below the patched line by the `overrides.vite ^7.3.2` Astro-Vite-7
  constraint). The transitive `smol-toml`/`postcss`/`esbuild` moderate advisories
  are also confirmed fully cleared via the existing overrides.

  No source change. `bun install` re-resolves with zero lockfile drift; build,
  test, typecheck, lint, fmt all green; the pre-push `bun audit --audit-level=high`
  gate still exits 0 with the two remaining ignores.

## 0.12.4

### Patch Changes

- Add a first-party CSP violation-report collector so the cire/invites Report-Only CSP
  (shipped in #205) surfaces what would break in real guests' browsers — logged to
  observability, no third-party service.

  **cire-api — `POST /api/csp-report`** (`routes/csp-report.ts`): a public,
  unauthenticated collector that normalises BOTH wire formats — legacy `report-uri`
  (`application/csp-report`, `{ "csp-report": { … } }`) and the modern Reporting API
  (`application/reports+json`, an array of `{ type: "csp-violation", body: { … } }`)
  — sniffing the shape and tolerating malformed bodies. Each violation is logged via
  `Effect.logWarning` (through `runCire`) with a SMALL, BOUNDED slice: the
  effective/violated directive, the blocked URI **reduced to its origin** (or
  truncated to 128 chars — never the full URL with its query, which could carry a
  claim code), the document **path only** (query/hash stripped), and the
  disposition. A bounded-cardinality `cire.csp.report` counter is incremented by a
  fixed `effectiveDirective` label (`bucketCspDirective` maps anything unknown to
  `other`; the blocked URI is NEVER a metric attribute). The route always answers
  **204 No Content** and reflects nothing.

  Abuse-hardened (it's public + creds-less): 16 KB body cap (declared
  `Content-Length` pre-check + post-read guard), a generous per-IP rate limit
  (`cspReportLimiter`, ~60/min, reusing `middleware/rate-limit` keying) that
  fail-OPENs to a silent drop (still 204, never 429/500 on a fire-and-forget
  endpoint), and **no D1 write** (log + metric only — no write-amplification DoS).
  No Turnstile and no Origin/auth gate (browsers POST reports automatically, with no
  creds and a cross-origin/null Origin) — the route is mounted BEFORE the CSRF origin
  guard so it isn't 403'd.

  **cire/invites** (`lib/security-headers.ts`, `public/_headers`): the guest CSP now
  carries `report-uri https://api.cireweddings.com/api/csp-report` (legacy) and
  `report-to csp-endpoint` (modern), and `securityHeaders()` (hence the SSR
  middleware) + `_headers` emit the companion `Reporting-Endpoints:
  csp-endpoint="…"` header so `report-to` resolves. The collector URL is derived
  from the same `ORIGINS.api` const `connect-src`/`img-src` already use, so it can't
  drift. This works in the current Report-Only mode (Report-Only still sends
  reports) — `CSP_ENFORCE` is unchanged.

  View reports: `wrangler tail cire-api` (Workers tail) or the Cloudflare
  observability/Workers Logs dashboard — they stay visible in DevTools too. No DB
  migration.

## 0.12.3

### Patch Changes

- Add a Content-Security-Policy (and re-assert the other security headers) to the
  guest site via Astro SSR middleware.

  `cire/invites` is an SSR Worker (`@astrojs/cloudflare`, `output: "server"`), not a
  Pages site. Cloudflare Workers Static Assets honours `public/_headers`, but only
  for the **static-asset layer** (the prerendered `/privacy` + `/terms` pages and
  `/_astro/*`) — NOT the Worker-rendered invite routes (`/<slug>`, the bare-domain
  `/` redirect). So the existing `_headers` security headers were never applied to
  the actual invite pages. New `src/middleware.ts` (`onRequest`) attaches the full
  header set to every SSR response, built from a structured directive map in
  `src/lib/security-headers.ts`; `public/_headers` is kept in sync for the static
  paths.

  The CSP allowlist is derived from an audit of the guest site's real external
  origins: Pinterest moodboard widget (`assets.pinterest.com` script,
  `widgets.pinterest.com` connect, `i.pinimg.com` img, board iframe), Google Maps
  Embed (`www.google.com` frame + `maps.gstatic.com`/`maps.googleapis.com` img),
  Google Fonts (`fonts.googleapis.com` style + `fonts.gstatic.com` font),
  Cloudflare Turnstile (`challenges.cloudflare.com` script + frame), and the
  first-party cire-api (`api.cireweddings.com` img + connect). `frame-ancestors
  'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'` are locked
  down. `script-src` stays host-restricted (no wildcard) but keeps `'unsafe-inline'`
  because Astro's island hydration emits inline `<script>` blocks and the font
  preload uses an inline `onload` handler (neither hash-eligible from a single
  response header); `style-src`/`style-src-attr` keep `'unsafe-inline'` for the
  invite's inline theme style attributes. Wants a real-browser smoke test on the
  deployed site before being fully trusted.

## 0.12.2

### Patch Changes

- Docs-only: tidy the cire backlog shards — tick already-shipped items (D1
  runtime swap, `cire-sheets` R2 provisioning, `wrangler types`, and the
  "Open in Maps" button which shipped in `MapPreview.tsx`) and mark the obsolete
  local-D1-migrate step (local dev runs on `bun:sqlite`, not a local D1). No code
  change.

## 0.12.1

### Patch Changes

- Fix the "Add to Calendar" button doing nothing.

  `AddToCalendar` is only ever opened from inside the event details modal
  (`AnimatedModal`, `z-100`), but its portalled popover menu was `z-90` — below
  the modal — so the Google Calendar / `.ics` menu rendered behind the modal
  backdrop and was invisible and unclickable. Raised the popover to `z-110` so it
  paints above the modal it's launched from. Added a regression test asserting the
  menu sits above the modal layer.

## 0.12.0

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

## 0.11.0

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

## 0.10.1

### Patch Changes

- Polish family claim codes — long codes are enterable, surnames are cleaner, and
  the middle word is wholesome.

  - `@cire/invites`: the guest claim input had `maxLength={30}`, which truncated longer
    secure codes (e.g. `THENGUYENFAMILY-BANISTER-DM65HQ`, 31 chars). Raised to 48,
    comfortably above the worst-case code length (SURNAME 16 + word 10 + grouped
    secure hash 11 + two dashes = 39). Trim + upper-case normalisation unchanged;
    the server still validates.
  - `@cire/api`: `normaliseSurname` now strips common filler tokens (THE, A, AN,
    AND, FAMILY, FAMILIES, HOUSEHOLD, OF, &) before collapsing, so
    "The Nguyen Family" → `NGUYEN`, "Smith & Jones" → `SMITHJONES`,
    "The Patels" → `PATELS`. The 16-char cap and `"" → FAMILY` fallback are kept.
  - `@cire/api`: the WORD segment now draws from a curated, wedding-appropriate
    word bank (`data/pleasant-wordlist.ts`, 369 words across flowers, trees,
    fruits, birds, gentle animals, gemstones, celestial/sky, colours, and soft
    nature words) instead of the EFF short wordlist, which contained words that
    read poorly on an invite (the owner spotted "bruise"). The EFF module is
    removed. Entropy: WORD drops from ~10.34 to ~8.53 bits; the HASH still carries
    the bulk (50 bits secure / 30 bits simple), so totals stay ≈ 58.5 bits (secure)
    / 38.5 bits (simple) — well above any guessing threshold.

  Ops note: only NEWLY minted/reminted codes change. Existing stored
  `families.public_id` values are untouched, so live codes keep working — the input
  fix makes the current long Nguyen code enterable immediately, and the owner can
  remint that family to get a clean `NGUYEN-…` code.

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

## 0.8.5

### Patch Changes

- Make Pinterest moodboards actually embed, and move the fallback link below the
  embed.

  Root cause: the guest board widget (`pinit_main.js`) can only render a full
  `pinterest.com/<user>/<board>` URL, never a `pin.it` short link — but real
  organiser data is almost always pasted as a `pin.it/...` link, so the embed
  never rendered and guests only ever got the link-out.

  - `@cire/api`: resolve `pin.it` short links to their canonical board URL ONCE,
    server-side at CSV import apply time, and persist that into `events.pinterest_url`.
    New `services/pinterest-resolve.ts` splits a pure, unit-tested
    `canonicalizePinterestBoardUrl` (resolved location → canonical
    `https://www.pinterest.com/<user>/<board>/`, all tracking params stripped, single
    pins / profiles / non-pinterest hosts rejected) from the network `resolvePinUrl`.
    SSRF-guarded: only `pin.it` / `www.pin.it` inputs are ever fetched, only a
    pinterest.com final host is accepted, redirect depth is capped (≤5) with a short
    AbortController timeout, and ANY failure/timeout/non-board result falls back to
    the original URL unchanged — resolution never blocks or throws out of the import.
  - `@cire/invites`: the desktop "View moodboard on Pinterest ↗" fallback link now
    renders BELOW the embed/consent block instead of above it. Consent gate,
    success-detection MutationObserver, and failure-timeout logic are unchanged;
    the mobile link-out card is unchanged.

  Ops: pin.it resolution happens at import time, so the LIVE wedding's existing
  events keep their original `pin.it` URLs until re-imported. Re-run the organiser
  spreadsheet import (or re-resolve the stored `pinterest_url`s) to apply canonical
  board URLs and light up the embeds for already-imported events.

## 0.8.4

### Patch Changes

- Restyle the guest invite's "Our Story" section into a two-column editorial layout
  (`InviteHeader.tsx`). On laptop/desktop (`md` and up) the story photo sits on the
  LEFT and the eyebrow / heading / body block on the RIGHT, vertically centred with
  a comfortable gap and left-aligned copy; the section grows to `max-w-[960px]` to
  give the two columns room. On mobile (below `md`) the photo is `hidden md:block`,
  so it is not even laid out — guests see only the full-width, centred text block.
  When the wedding has no story image the grid collapses to a single full-width
  centred column at every breakpoint (data-attribute-driven, so nothing leaves an
  empty half). The existing `buildSrcSet` thumb/card variant usage, the `--invite-*`
  theme vars, and the `Show when={showStory()}` emptiness gating are all unchanged.

## 0.8.3

### Patch Changes

- Re-enable the Pinterest moodboard embed on mobile. The desktop-only capability
  split in `PinterestBoard.tsx` (a `matchMedia` touch check that showed a
  no-embed link-out card and never loaded the widget on phones/tablets) is
  removed — every device now gets the same consent gate → embed → always-visible
  fallback link. The split was added because the widget "repeatedly failed on
  mobile", but the dominant cause was unembeddable `pin.it` short links stored
  verbatim, now fixed (import-time resolution incl. the api.pinterest.com hop +
  a prod backfill). The success-detection observer + connection-scaled cutoff
  make the embed self-healing on slow mobile and the fallback link is the safety
  net. Removes the dead touch-detection + `setPinterestTouchForTest` test helper;
  adds a matchMedia-mocked-touch regression suite proving the embed renders on a
  coarse-pointer device. Consent gate (ePrivacy opt-in) unchanged on every
  device.

## 0.8.2

### Patch Changes

- Bump `astro` `^6.4.2` → `^6.4.6` to clear the high-severity Host-header
  SSRF advisory (`GHSA-2pvr-wf23-7pc7`) in the prerendered error-page fetch,
  plus the bundled spread-prop XSS (`GHSA-jrpj-wcv7-9fh9`). Also force
  `undici` `^7.28.0` via a root `overrides` entry to clear the high-severity
  TLS certificate-validation bypass (`GHSA-vmh5-mc38-953g`) pulled
  transitively through `jsdom`/`miniflare`. Both were blocking every push at
  the pre-push `bun audit` gate.

## 0.8.1

### Patch Changes

- Mobile-responsiveness pass over the guest invite (no redesign — visual design and
  theme tokens preserved), audited at 320 / 375 / 390 / 414 / 768px:

  - **Hero** (`InviteHeader.tsx`): a long custom title/subtitle can no longer
    overflow horizontally on a 320px screen (`max-w-full` + `break-words`), and the
    overlay padding respects the notch via `max(1.5rem, env(safe-area-inset-*))`.
  - **Modals** (`AnimatedModal.tsx`): the mobile bottom-sheet uses `max-h-[85dvh]`
    and `pb-[max(2.5rem, env(safe-area-inset-bottom))]` so content and buttons clear
    the home indicator; the desktop centred dialog is unchanged.
  - **RSVP** (`RsvpModal.tsx`): the dietary input renders at 16px (`text-base`) on
    mobile (`sm:text-[0.9rem]` above) to stop iOS focus-zoom, and the sticky action
    footer tracks the same safe-area inset.
  - **Pinterest** (`PinterestBoard.tsx`): the fixed-pixel-width board embed now sits
    in a centred `overflow-x-auto` box (narrower `data-pin-board-width`) so a wide
    embed scrolls within its own box instead of panning the whole page; the
    always-visible fallback link is unchanged.
  - **Event cards** (`EventCard.tsx`): Respond / View Event are `min-h-11` (≥44px tap
    target), full-width on mobile, intrinsic width from `sm:` up.
  - **Add-to-calendar** (`AddToCalendar.tsx`): the portalled popover is clamped into
    the viewport so it never spills off the right edge on a narrow device.
  - **Global** (`global.css`): `overflow-x: hidden` on `body` as a guard against any
    single wide island panning the page sideways.

## 0.8.0

### Minor Changes

- Turn the per-event "More Details" modal into a holistic event view.

  The details modal is now a single, cohesive "everything about this event"
  sheet: a timezone-aware date + time range, a branded map preview of the venue
  with an "Open in Maps" action, the Add-to-Calendar control (moved here from the
  outer event card), the description, the dress code with its colour palette, and
  the Pinterest inspiration board. Each section collapses gracefully when its
  data is absent.

  The map preview is drawn entirely in CSS — a stylised cartographic card in the
  invite palette — so it needs no map API key, no stored coordinates, and never
  makes a network request. The "Open in Maps" link uses the organiser's `mapsUrl`
  when present and otherwise derives a Google Maps search URL from the venue
  address; if there is nothing to point at, the preview hides itself rather than
  rendering a dead link.

  The outer event card's button is relabelled "View Event" now that Add-to-
  Calendar lives inside the details view.

  The shared `AnimatedModal` (which hosts both this details view and the RSVP
  modal) is hardened for accessibility: focus is moved into the panel on open and
  restored to the trigger on close, Tab/Shift+Tab are trapped within the panel,
  Escape closes the dialog, the dialog now carries an accessible name via
  `aria-labelledby` (wired to each consumer's title), background scroll is locked
  with `overscroll-behavior: contain` on the panel, the open/close animation
  honours `prefers-reduced-motion` by snapping to the final visible state, and the
  close button gets a 44×44px hit area with a visible focus ring.

## 0.7.0

### Minor Changes

- Serve responsive, optimised invite images via the Cloudflare Workers Images
  binding, transformed on the fly from the R2 originals.

  `GET /api/invite/:slug/image/:slot` now resolves a bounded, allowlisted variant
  from `?variant=` (`thumb`/`card`/`hero` → 320/800/1600px; missing/unknown
  collapses to `card`) and negotiates a modern output format from the request
  `Accept` header (AVIF → WebP → JPEG). The original R2 bytes are streamed through
  `env.IMAGES.input(...).transform({ width }).output({ format })` and served with
  `Vary: Accept` plus the existing immutable long-max-age cache headers.

  Worker Cache API short-circuit: because the Images binding bills per call with
  no per-unique dedupe, the serve route now checks `caches.default` before
  invoking `env.IMAGES`. The cache key is a canonical GET `Request` keyed on
  slug + slot + resolved variant + negotiated output format + a content version
  **derived server-side from the wedding row's `updatedAt`** (S-M1) — the format
  is baked into the key because it is `Accept`-negotiated and therefore absent
  from the request URL, so AVIF/WebP/JPEG are cached as separate entries and a
  WebP-only client can never be served an AVIF.

  S-M1 (cost/abuse): the cache-key version is the server-side `updatedAt`, **not**
  the client `?v=` query param. Slugs are public, so keying on the unbounded,
  unvalidated `?v=` let an attacker loop `?v=1,2,3,…` on a valid slug to force
  unlimited cache-missing, per-call-billed transforms. The serve route now does
  the slug→wedding lookup FIRST (a cheap indexed D1 read — required on every
  request to authorise the slug and read the authoritative version; the expensive
  R2 read + binding call are still cache-skipped), 404s when the image is unset,
  then keys the cache on `updatedAt.getTime()`. The frontend may still send `?v=`
  for browser-cache busting (it equals `updatedAt`); it no longer influences the
  Worker cache key or triggers a transform, collapsing the live transform count
  per (slug, slot, variant, format) back to exactly 1. A hit serves the
  transformed bytes without re-running the binding; a miss runs the transform and
  writes the result back to the cache via
  `ctx.waitUntil` (bridged into the Elysia handler per-request, since Elysia's
  `fetch` does not forward the Workers execution context), falling back to an
  inline `await` when no execution context is bound. When `caches` is undefined
  (unit tests / non-Workers runtimes) the route still serves correctly, just
  without caching. Cache hits are observable on the bounded `cire.image.transform`
  counter via the new `result: cache_hit` value.

  Graceful fallback is the core behaviour: when the `IMAGES` binding is absent
  (local `wrangler dev` / miniflare / unit tests, or an account without the Images
  product) **or** a transform fails, the route serves the raw R2 original — the
  pre-existing behaviour — and never 500s on a transform miss. The fallback is
  logged (`Effect.logWarning`) and recorded on a bounded `cire.image.transform`
  counter (`result: cache_hit | transformed | original`, plus the `variant` +
  `format` literal unions — no slug or per-wedding value). The transform is traced
  with `Effect.withSpan("cire.invite_assets.transform")`.

  The guest site (`cire/invites`) emits a responsive `srcset`/`sizes` against the
  variant widths for the hero + story images (with the hero `<link rel=preload>`
  upgraded to `imagesrcset`/`imagesizes`), keeping a plain `src` as a progressive
  fallback.

  Deploy note: the Cloudflare **Images** product must be enabled on the account
  before deploy (transformations are billed per unique transformation). The
  `[images]` binding is declared at top-level **and** mirrored under
  `[env.production]` (named environments do not inherit top-level bindings).

## 0.6.0

### Minor Changes

- Dietary RSVP field now captures explicit Art. 9(2)(a) consent (DPIA C-H2).

  The free-text `rsvps.dietary` field is special-category data, so it now
  requires an explicit, unticked-by-default opt-in and a stored consent
  record. `rsvps` gains `dietary_consent_at` + `dietary_consent_version`
  columns (migration 0011); the RSVP API rejects (422) any non-empty
  dietary submitted without consent and stamps the consent timestamp +
  version when given; the guest RSVP modal shows a consent checkbox once
  dietary text is entered, gates submit on it, and links to the `/privacy`
  notice.

## 0.5.0

### Minor Changes

- Add draft Privacy Notice (`/privacy`) and Terms of Use (`/terms`) pages to the
  guest site, plus a site-wide footer linking to both. The privacy notice covers
  the controller, what RSVP data is collected (guest names, RSVP status, and
  free-text dietary/access needs treated as GDPR Art.9 special-category data
  collected under explicit consent), purpose, lawful bases, retention, processors
  (Cloudflare), guest rights, and a DSAR contact route. Addresses compliance
  blocker C-H4 (privacy notice required at the point of collection on the RSVP
  form). Copy is clearly marked DRAFT / not legal advice and uses
  `{{PLACEHOLDER}}` tokens for the controller legal name, DSAR contact email,
  retention window, jurisdiction, and last-updated date.

## 0.4.1

### Patch Changes

- Make the Pinterest board consent gate a one-time, page-wide opt-in. Consent now
  persists in localStorage (survives the visit, never re-prompts on return) and is
  backed by a single shared signal, so accepting on one board immediately reveals
  every other Pinterest board on the page. Adds a link to the privacy notice in the
  consent prompt.

## 0.4.0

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

## 0.3.1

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

## 0.2.0

### Minor Changes

- Consent-gate the Pinterest board embed (no third-party script until the
  guest opts in; fallback link always available) and add the framing /
  sniffing / referrer security headers to the organiser portal.

## 0.1.0

### Minor Changes

- Import cire as a sibling workspace under osn. Cire packages enter the
  monorepo with their existing surface area; auth/integration changes
  arrive in later phases.
