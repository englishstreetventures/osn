# @cire/landing

## 0.8.12

### Patch Changes

- Updated dependencies [54917ce]
  - @shared/ui@0.31.11
  - @cire/ui@0.21.11

## 0.8.11

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @cire/ui@0.21.10
  - @shared/ui@0.31.10

## 0.8.10

### Patch Changes

- Updated dependencies [a1a93f8]
  - @cire/ui@0.21.9

## 0.8.9

### Patch Changes

- ebf7bb2: Under a contrast theme the marketing site outlines the hero's chosen chip and underlines the journey's chosen tab and the privacy page being read. The package has a browser test tier, `test:browser`.
- Updated dependencies [ebf7bb2]
  - @cire/ui@0.21.8

## 0.8.8

### Patch Changes

- Updated dependencies [e4a2fc0]
  - @cire/dietary@0.3.2
  - @cire/ui@0.21.7

## 0.8.7

### Patch Changes

- ea2e5d3: Cire spells the sign-in account "Musubi" throughout. The organiser and vendor portals, the invitation, the hosts' privacy notice, the email stop pages and cire-api's error messages no longer say "OSN" or "musubi". The account-email notice on the invitation keeps its words.
- Updated dependencies [ea2e5d3]
  - @cire/ui@0.21.6

## 0.8.6

### Patch Changes

- @cire/ui@0.21.5

## 0.8.5

### Patch Changes

- Updated dependencies [803c518]
  - @shared/ui@0.31.9
  - @cire/ui@0.21.4

## 0.8.4

### Patch Changes

- Updated dependencies [29f3a9b]
  - @cire/ui@0.21.3

## 0.8.3

### Patch Changes

- Updated dependencies [278fa4e]
  - @cire/ui@0.21.2

## 0.8.2

### Patch Changes

- Updated dependencies [b27eb5c]
- Updated dependencies [b27eb5c]
  - @cire/ui@0.21.1
  - @shared/ui@0.31.8

## 0.8.1

### Patch Changes

- b996d41: The guest site counts visits with Cloudflare Web Analytics until the guest switches it off, with a "Visit counts" switch in the privacy choices, and the privacy notices say so. It adds the script only on pages whose address holds nothing private, and only in a build that has a site token.
- Updated dependencies [b996d41]
  - @cire/ui@0.21.0

## 0.8.0

### Minor Changes

- cbeec11: Every Cire site draws the designer's final monogram and lettering in place of the ones traced from the brand sheet: the host and vendor top bars, the landing nav, every browser tab icon and the invite site's touch icons.

  The component lab has a `cire/Brand` page with the marks, the tab icon and each site's colours.

### Patch Changes

- Updated dependencies [cbeec11]
  - @cire/ui@0.20.0

## 0.7.6

### Patch Changes

- @cire/ui@0.19.1
  - @shared/ui@0.31.7

## 0.7.5

### Patch Changes

- Updated dependencies [3be4a10]
  - @cire/ui@0.19.0

## 0.7.4

### Patch Changes

- Updated dependencies [5d77b91]
  - @cire/ui@0.18.3

## 0.7.3

### Patch Changes

- Updated dependencies [c209887]
  - @cire/ui@0.18.2

## 0.7.2

### Patch Changes

- Updated dependencies [0742c8e]
  - @cire/ui@0.18.1

## 0.7.1

### Patch Changes

- 03bae99: Reply circles: Maybe, Sent and Tentative are a bronze that reads at a glance, and every filled circle has the same thin edge. The tick and the question mark sit in the middle of their circles. Sent and Opened are a closed and an open envelope. On the seating chart the Maybe, Declined and withdrawn chairs have a ring that shows on both floors, and a Tentative day on a vendor's calendar has a bronze tint.
- Updated dependencies [03bae99]
  - @cire/ui@0.18.0

## 0.7.0

### Minor Changes

- 4374bb1: Gold costs A$99 and moving from Gold to Crimson costs A$50; Crimson stays A$149. The two changed prices take new lookup keys, `gold_v2` and `crimson_from_gold_v2`, so the plan sync has to run before a Worker with this version can sell them.

## 0.6.3

### Patch Changes

- Updated dependencies [d2bee53]
  - @cire/ui@0.17.3

## 0.6.2

### Patch Changes

- Updated dependencies [e6d806f]
  - @shared/ui@0.31.7
  - @cire/ui@0.17.2

## 0.6.1

### Patch Changes

- Updated dependencies [26a64c5]
  - @shared/ui@0.31.6
  - @cire/ui@0.17.1

## 0.6.0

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

## 0.5.13

### Patch Changes

- @cire/ui@0.16.1

## 0.5.12

### Patch Changes

- Updated dependencies [951d5ec]
  - @cire/ui@0.16.0

## 0.5.11

### Patch Changes

- c9d6fcc: Cire's privacy notice for hosts names the country, month, guest number and currency a couple tell us, and says that the country and currency setup suggests are worked out in the browser.
- c9d6fcc: The `cire-setup-checkout` flow sets a wedding up with a partner, leaves and comes back, turns back from a payment and then pays; local Stripe says where a session sends its buyer at `GET /__local/stripe/sessions/:id`.
- Updated dependencies [c9d6fcc]
  - @cire/ui@0.15.0

## 0.5.10

### Patch Changes

- Updated dependencies [5adb35c]
  - @cire/ui@0.14.4

## 0.5.9

### Patch Changes

- Updated dependencies [17bd64c]
  - @cire/ui@0.14.3

## 0.5.8

### Patch Changes

- Updated dependencies [5735858]
  - @cire/ui@0.14.2

## 0.5.7

### Patch Changes

- 9a59724: Every cire page takes its text size from the browser's own setting, and its layouts follow: at up to twice the default size, on a screen 320 px wide or more, buttons and fields stay on the screen and names stay readable. On a phone with enlarged text the host portal's top bar keeps the wedding's name, Preview and the account menu, and Search is in the More menu. The invite editor's save bar stands on the phone's tab bar, so its explanation is in view. The marketing page's journey tabs wrap onto a new row.
- Updated dependencies [9a59724]
  - @cire/ui@0.14.1

## 0.5.6

### Patch Changes

- 5d624f4: Anyone in a vendor's organisation can read a couple's enquiry, answer it and send a quote under their own name; only its admins can claim a listing or change it. An enquiry to a listing an organisation owns opens a conversation as it is sent, unless the organisation's plan sends enquiries by email. One the messaging service does not take is kept for a daily run to deliver.

  While a couple's first message waits, a line stands in place of the reply box: it says that we have emailed the message and they can write again once the vendor joins, when an email to an unclaimed listing went, and otherwise that the message has not reached the vendor yet. A vendor reads when an enquiry is still opening or goes out by email. The couple see the name of whoever writes for the vendor, and colleagues see each other's names; someone on the reader's own side with no name shows as "Your co-host" or "A colleague".

  A message sent again after a failure is kept once, and a quote replaces only the price its sender had seen. A message holds up to 8,000 characters. When the person who started a conversation deletes their account before anyone else has written in it, both sides see that it has ended.

  The claim page says what failed when a claim does not go through or the invite cannot be opened, and keeps the invite so it can be tried again. The email about a new enquiry to a listing an organisation owns links to the vendor's Enquiries page. The hosts' and vendors' privacy notices say who at a vendor sees and answers an enquiry.

- Updated dependencies [5d624f4]
  - @cire/ui@0.14.0

## 0.5.5

### Patch Changes

- @shared/design-tokens@0.14.1
  - @cire/ui@0.13.4
  - @shared/ui@0.31.4

## 0.5.4

### Patch Changes

- eb8817e: An organiser can make 120 My vendors changes a minute, 10 of them listing a vendor or sending its invite again; past either, the answer is 429. A vendor is listed in the directory once: a second `list-in-directory` for it answers 409 `vendor_has_listing`, with nothing written or sent.

  An organiser can send a vendor's invite again from My vendors, to the same address or another, for as long as nobody has claimed the listing. The new link lasts 7 days and carries the vendor's current name. A link sent to a different address stops working. While a listing holds 5 links made in the last 24 hours, `POST …/vendors/:vendorId/invite` answers 429 `invite_limit`, and My vendors says so; a link whose email did not send counts. A different address is saved all the same and stops the links sent to the old one: the answer adds `addressChanged: true`, and My vendors says the old link has stopped working. `GET …/vendors` names the address an invite can go to again as `inviteEmail`. A vendor that is already listed does not offer "List in directory", and the form asks for an address before it lists one. When an invite fails after its form has closed, a toast names the vendor and says why. When no answer comes within 30 seconds, My vendors says the invite may have gone and reads the list again.

  The claim email links the vendors' privacy notice and gives the address for questions. The notice says that a claim link stops sooner when the couple changes the address the invite goes to, and that the couple see the address the invite goes to until the listing is claimed.

  An organisation keeps one directory listing when two people save its first one at the same moment, or when a save and a claim for it land together: the later save updates the listing, or answers 409 while a claim waits, and a claim for an organisation that has just gained a listing answers 409 `org_has_listing`. A listing's details and its categories are saved together or not at all, and a category named twice in one save is stored once.

## 0.5.3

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

## 0.5.2

### Patch Changes

- e4114c0: The guest and host privacy notices name an AI assistant a host runs in their own browser: the guest notice says a host may use one, and that it can read what that host can see about the guest, any dietary requirements, meal choice, answer or email address on the page they have open included; and the hosts' notice says it can read what the portal shows and be asked for guests, replies and tasks, that the host chooses it, and that what it keeps is between the host and whoever provides it.
- Updated dependencies [e4114c0]
  - @cire/ui@0.13.2

## 0.5.1

### Patch Changes

- 0b26b91: Name Cloudflare's bot-check cookie, `cf_clearance`, on the privacy overview and in the hosts', guests' and vendors' notices. The hosts' and vendors' notices say the check runs on their portal too, and that some cookies are there to keep out automated programs.
- 0b26b91: Serve the marketing site's photograph as 4:5 files, the shape the page shows, and tell the browser the width it is drawn at. A wide 1x screen fetches a 480-pixel file of 32 kB, and phones and 2x screens fetch files of 76 kB or less. The photograph's text alternative describes the picture, and its credit reads on a solid ground.
- Updated dependencies [0b26b91]
  - @cire/ui@0.13.1

## 0.5.0

### Minor Changes

- 59e9ab9: Every Cire site shows the whole monogram, crest and all, in the browser tab, and the host and vendor portals have a favicon for the first time. `bun run --cwd cire/invites favicon` writes all four `favicon.svg` files from `@cire/ui/brand/monogram.svg`, and each portal's is cached for a day. `@cire/ui/brand/monogram-small.svg` is gone.

### Patch Changes

- Updated dependencies [59e9ab9]
  - @cire/ui@0.13.0

## 0.4.15

### Patch Changes

- Updated dependencies [ddb81e3]
  - @shared/design-tokens@0.14.0
  - @cire/ui@0.12.1
  - @shared/ui@0.31.4

## 0.4.14

### Patch Changes

- c2b3ae5: A couple can send a vendor the facts they need with an enquiry: the dates of any of their events, the events' names, the area and a guest number. Nothing is chosen for them, and the composer shows exactly what the vendor will get before Send. The vendor reads it in the inbox row, on the enquiry and in the enquiry email, as it was when it was sent; a detail left out is not mentioned. The portal never adds an event's venue, address or map link, and stops one typed as the area. A send that finds a co-host has already written to that vendor now says so. The enquiry records which wording the couple saw when they chose to send an event's name. Both privacy notices say what an enquiry sends.
- Updated dependencies [c2b3ae5]
  - @cire/dietary@0.3.0
  - @cire/ui@0.12.0

## 0.4.13

### Patch Changes

- Updated dependencies [60a6e09]
  - @cire/ui@0.11.8

## 0.4.12

### Patch Changes

- 9e04756: The hosts' privacy notice says that a note of a daily RSVP summary turned off is kept for 31 days in a separate store in Eastern North America, with the wedding, the host's profile identifier and the time, so that a restore can turn it off again. The note goes after those 31 days, even if the host removes their data before then.
- Updated dependencies [d5ea041]
- Updated dependencies [53e845b]
- Updated dependencies [9e04756]
  - @cire/ui@0.11.7

## 0.4.11

### Patch Changes

- 9acb191: An owner or editor can change a vendor's name, category, contact, email, phone, quote and notes from its row, and a checklist task's title and due date from the task's title. Only what changed is sent, so a new title leaves a starter task's date following the wedding's month and events. The form for adding a vendor takes a phone number and notes, and a vendor's notes show on its row.

  Deleting a vendor can be undone for five seconds. The toast says that any enquiry goes with the vendor, and Undo brings back both.

  Signing out sends any delete still waiting on its undo toast before the session ends, on every list that offers Undo. A page closed in the meantime signs out as it goes, and the sign-out request outlives the page. A delete the server refuses says so in a toast when the couple have moved to another screen, and a row someone else has already deleted counts as deleted. Changes to one vendor or one task reach the server one at a time, in the order they were made. The vendors' privacy notice lists the notes a couple write about a vendor.

- @cire/ui@0.11.6

## 0.4.10

### Patch Changes

- Updated dependencies [341325e]
  - @shared/design-tokens@0.13.1
  - @cire/ui@0.11.5
  - @shared/ui@0.31.3

## 0.4.9

### Patch Changes

- Updated dependencies [6a0b785]
  - @shared/ui@0.31.3
  - @cire/ui@0.11.4

## 0.4.8

### Patch Changes

- Updated dependencies [7722c87]
  - @cire/ui@0.11.3
  - @shared/ui@0.31.2

## 0.4.7

### Patch Changes

- 3d7f92b: Vendor quotes are read and shown in the wedding currency's own minor unit in the organiser and vendor portals: a quote of 50,000 yen is stored as 50,000, not 5,000,000. A vendor's quote names its currency, and cire-api refuses one the couple has since changed. Neither portal takes or prints a quote until it knows the currency. The hosts' and vendors' privacy notices say the vendor sees the wedding's currency.

## 0.4.6

### Patch Changes

- 46ac923: The phones on the cireweddings.com home page draw their invitations in Chrome with JavaScript off, whichever of the page's stylesheets arrives first.

## 0.4.5

### Patch Changes

- 4795c74: Rename Cire invitation designs to frames across the catalog, database, API, guest site, host portal, landing page and E2E flows, and add the free Atelier frame alongside Classic and Gala.

## 0.4.4

### Patch Changes

- @shared/ui@0.31.1
  - @cire/ui@0.11.2

## 0.4.3

### Patch Changes

- b86b34c: Everyone who can read a run sheet can print it and download it as a CSV file. The page and the file hold only what that person sees on screen, say when they were made and that they are a snapshot, and give every time on its own clock. The wedding archive holds the run sheet as `run-sheet.csv` too. The hosts' privacy notice says that a teammate can keep a copy.

## 0.4.2

### Patch Changes

- Updated dependencies [a79ea92]
  - @cire/ui@0.11.1

## 0.4.1

### Patch Changes

- d806f5a: Vendors mark the days they are available, tentative, booked or blocked on a calendar in the vendor portal, and couples see in the directory whether each vendor is free for each of their events. Opening a listing shows the vendor's calendar with the couple's event days marked. Booked and blocked days both reach a couple as Unavailable.
- Updated dependencies [d806f5a]
  - @cire/ui@0.11.0

## 0.4.0

### Minor Changes

- 4a6eccf: Cire's new brand replaces the star and the word "Cire". The host and vendor top bars draw the monogram with the "CIRE / WEDDINGS" lettering beside it, and the monogram alone on a phone. The landing nav draws both, and its link is named "Cire Weddings". The favicons on the landing and invite sites are the monogram's C and W. The artwork is three SVG files in `cire/ui/src/brand`, traced from the brand sheet until the vector files replace them. The host and landing pages preload only the font files their first screens draw. The upgrade dialog shows its price in the portal's working face with tabular numerals.

### Patch Changes

- Updated dependencies [4a6eccf]
  - @cire/ui@0.10.0

## 0.3.22

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.
- Updated dependencies [22219bb]
  - @cire/ui@0.9.2

## 0.3.21

### Patch Changes

- 2135816: The host portal's module rail names the plan on each locked row and counts what needs the host on the Guests, Checklist and Vendors rows. The replies, tasks and vendors each come from one shared read, and the replies stay live while the tab is in front. cire-api's `GET …/rsvps` now has its own per-user read limit of sixty a minute, apart from the export allowance. The other cire apps, and `@cire/ui`'s test stylesheet, gain the `--dur-count` motion token.
- Updated dependencies [2135816]
  - @cire/ui@0.9.1

## 0.3.20

### Patch Changes

- Updated dependencies [03403db]
  - @cire/ui@0.9.0

## 0.3.19

### Patch Changes

- Updated dependencies [771bcbd]
- Updated dependencies [9e24c6c]
  - @cire/ui@0.8.0
  - @shared/ui@0.31.1

## 0.3.18

### Patch Changes

- Updated dependencies [8a3ddd1]
  - @shared/ui@0.31.0
  - @cire/ui@0.7.16

## 0.3.17

### Patch Changes

- Updated dependencies [7b60479]
- Updated dependencies [7b60479]
  - @cire/ui@0.7.15
  - @shared/design-tokens@0.13.0
  - @shared/ui@0.30.0

## 0.3.16

### Patch Changes

- Updated dependencies [4a7946e]
  - @cire/ui@0.7.14

## 0.3.15

### Patch Changes

- Updated dependencies [97ef377]
  - @shared/ui@0.30.0
  - @cire/ui@0.7.13

## 0.3.14

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/ui@0.29.2
  - @cire/ui@0.7.12

## 0.3.13

### Patch Changes

- b7e26d6: Retire Cire's own Stripe path for wedding upgrades; the billing Worker sells and settles every one. cire-api no longer mounts `POST /api/stripe/platform-webhook` whatever it holds, and `createApp` loses the `stripePlatformWebhookSecret` and `requireDistinctStripeSecrets` options and the `platform webhook not mounted: …` log. The daily cron no longer reconciles upgrades on Cire's own Stripe account and runs 13 sweeps with or without a Stripe key. The old upgrade service, its price catalogue (`upgrade-catalogue.ts`, `PURCHASABLE_TIERS`) and the six Stripe calls only it made go; the session body takes its tiers from `PAID_TIERS`. An upgrade start that finds an open purchase on Cire's own Stripe account answers 409 `processing` and logs `upgrade start held by a purchase on Cire's own Stripe account` at error, rather than closing it; the daily `upgrade refunds waiting for a person` count also counts such a refund still `refunding`. `cire.upgrade.purchase.settled` loses the `unpaid` and `failed` outcomes.

  `@cire/db` gives both `billing_shape` columns an app-side default of `billing_worker`; the SQL default and the CHECK are unchanged, so there is no migration. `@shared/infra` drops `STRIPE_PLATFORM_WEBHOOK_SECRET` from dev cire-api's secrets (production still forbids it) and `stripe_platform_webhook_url` from `dev-hosts`. `@cire/infra` and `@tools/e2e` stop setting the secret. `@cire/host` and `@cire/landing` change comments only.

## 0.3.12

### Patch Changes

- cf13059: The guest and host privacy notices say how a wedding's emails work: no address is asked to confirm before the first one; the stop link in an email to an address deletes it from every guest of the wedding who has it and keeps a fingerprint; the stop link in an email to a linked musubi account stops emails to that address wherever it is, takes it off no guest and is told to the hosts on that guest alone; only a confirmation by email starts the emails again; and hosts cannot remove the link between a guest and their musubi account, or see its address.
- Updated dependencies [cf13059]
  - @cire/ui@0.7.11

## 0.3.11

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @cire/ui@0.7.10
  - @shared/ui@0.29.1

## 0.3.10

### Patch Changes

- c19c5a2: A shared invitation link unfurls as a preview card in messaging apps: the page head carries Open Graph and Twitter tags, with the couple's hero photo as the image, or a fixed wax-seal card when there is none. The tab and preview titles use a middle dot in place of the em-dash, and so does the gift page title. The `cire-invite-edges` E2E flow fetches the page as four link-preview crawlers and checks the tags, the image and that no guest data is in the head.

  The gift-list page carries the same preview tags, and every preview image has alt text. `@cire/envelope` exports the placeholder seal's wax colours from `@cire/envelope/seal-colours`, which the preview card's script draws with. The hosts' privacy notice says that a messaging app keeps its own copy of a shared link's preview card, which deleting the wedding in Cire does not remove.

## 0.3.9

### Patch Changes

- Updated dependencies [7205ea7]
- Updated dependencies [2349974]
  - @shared/ui@0.29.0
  - @shared/design-tokens@0.12.7
  - @cire/ui@0.7.9

## 0.3.8

### Patch Changes

- e8692e1: The RSVP form asks the couple's questions and the meal. Each guest who is coming answers for themself, the household answers its own questions once, and nothing is required. One tick covers the dietary requirements, meal choices and answers of everyone it names, and it unticks when someone new joins them, or when something new is given over an earlier agreement. A guest can clear any answer, and a no removes that guest's answers and says so first; the guest privacy notice says the same. A save sends only what was changed on the form. When another phone changed a reply or an answer meanwhile, the form stays open and says whose and what. The dietary pills wrap into rows at every width, phones included and in the read-only form too, instead of scrolling sideways.
- Updated dependencies [e8692e1]
  - @cire/dietary@0.2.1
  - @cire/ui@0.7.8

## 0.3.7

### Patch Changes

- d9cd22e: `@shared/ui`'s `Modal` plays its exit on Escape instead of closing at once: Escape and a backdrop press ask through `onClose`, which `Modal` now calls once per close, and a busy caller that ignores the request keeps the dialog open. A closing `Modal` takes no key or press until its exit ends, and keeps the focus where it was. Under reduced motion a `Modal` still fades in and out, its backdrop with it, but does not rise or sink, and cire's host, guest site and landing leave its panel out of their reduced-motion clamp. A `Modal` opened from closed gives the focus to a descendant marked `autofocus`; More filters opens on From and the guest list on its ×, as they did under `Dialog`. `Modal` decides after every popup inside it has taken its own Escape, gains `afterClose` for a caller that mounts it only while open, and exports `useModalClose()`. A new `@shared/ui/ui/modal-parts` module, free of Kobalte, adds `ModalHeader` (sticky, with the scroll-edge fade in the panel's own fill), `ModalTitle`, `ModalClose` and `ModalFooter`. The `scroll-edge-fade` utility in `@shared/design-tokens` inherits its header's fill under a mask. pulse's guest list and More filters move from `Dialog` onto `Modal`, rising as they open and playing the exit on every close. cire's event sheet, consent preferences, event drawer and image crop dialog play the exit on Escape and on their own close controls, and the dialogs that buzz on a close buzz once. cire's guest site, landing and vendor portal leave the new module out of their CSS. The image crop dialog stays open on Escape while a save runs, and the delete-wedding and unlock-code dialogs clear their field once their exit has ended. More filters' friends-only box is `@shared/ui`'s `Checkbox`. `ModalTitle`, `ModalFooter` and `ModalHeader` share their classes with `Dialog`'s parts. Musubi's band test reads the new fill; the lab gains a `Modal` with a header; the end-to-end suite holds More filters rising and halfway out on Escape. The lab's smoke test renders each headless story in a test of its own, so a slow or failing story is named and no one test carries the time of all of them.
- Updated dependencies [be37fc2]
- Updated dependencies [be37fc2]
- Updated dependencies [d9cd22e]
  - @shared/ui@0.28.0
  - @shared/design-tokens@0.12.6
  - @cire/ui@0.7.7

## 0.3.6

### Patch Changes

- 29ffbe2: Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. The log row is the claim on an email, so two sends at once mail nobody twice and a send cut off leaves nothing unlogged. Confirmation emails are limited per mailbox in each wedding and, each day, per mailbox over every wedding, per host profile, and per host profile and mailbox. A send tells the host that an address was asked to confirm, never what came of it; the log keeps that. The emails show the wedding's name only when it is a plain name.

  A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. A stop made there covers every seat of that account in the wedding, and stays with the seat when the guest unlinks. When a host takes the link off, or a linked guest is deleted and added again, the guest's own address is confirmed afresh before any other email. So is an address a linked guest had earlier, unless another guest still has it. `POST /api/account/link` links only the guest the account names, or on a confirmation (422 `other_guest_matches` or `confirmation_required`, then `confirmedGuestId`), and a new host route, `DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`, takes an account off a seat.

  Adds the `guest_comms_log`, `email_confirmations` and `email_confirmation_asks` tables, `guests.email_confirm_after`, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, an index on `owner_notice_budget.day`, and the optional `CIRE_GUEST_LINK_SECRET`. `@shared/osn-auth-client` reads `email_verified` and gives a relying party only a proven address. osn-api's session revoke to cire names the account as well as the profile. The guest and host privacy notices name Resend and say how guest email works.

  On the invitation, the musubi link box asks "Are you {guest}?" when the account's name is another guest's or nobody's, and switches the household to the guest it suggests on a yes. The "Wedding emails" box says when emails to the address are stopped, with "Start emails again", and when they go to the linked account instead. The API tells it with `member.delivery` on the claim, restore and member-choice answers, and `delivery` on a saved address and an unlink. The unsubscribe and confirm links each have their own pages, the limit included, and share a shell with the reply digest's stop page. The guest privacy notice has a section on emails about the wedding, every email document says its language, and paragraphs on the legal pages stand apart.

  A guest's email address may not start or end with a dot, or hold two together, in the part before the `@`, with or without a `+tag`. The invitation, the guest editor and a sheet refuse one; an address already stored stays as it is, and the guest editor checks only one the organiser changed.

- Updated dependencies [29ffbe2]
  - @cire/ui@0.7.6

## 0.3.5

### Patch Changes

- 50d7fc9: The guest privacy notice names meal choices and the answers to a couple's own RSVP questions: what they are, the consent they rest on, who may be given them, how long they are kept and how to take them back. The hosts' notice and the privacy overview name them too. Paragraphs on both sites' legal pages stand apart.
- Updated dependencies [50d7fc9]
  - @cire/ui@0.7.5

## 0.3.4

### Patch Changes

- Updated dependencies [cf828a6]
  - @cire/dietary@0.2.0
  - @cire/ui@0.7.4

## 0.3.3

### Patch Changes

- Updated dependencies [841861e]
- Updated dependencies [841861e]
- Updated dependencies [e45c9b2]
  - @cire/ui@0.7.3
  - @shared/ui@0.27.0

## 0.3.2

### Patch Changes

- Updated dependencies [3caca19]
  - @shared/ui@0.26.0
  - @shared/design-tokens@0.12.5
  - @cire/ui@0.7.2

## 0.3.1

### Patch Changes

- Updated dependencies [973346b]
- Updated dependencies [973346b]
  - @shared/design-tokens@0.12.4
  - @shared/ui@0.25.1
  - @cire/ui@0.7.1

## 0.3.0

### Minor Changes

- d2a9e58: On Solid 2 and Kobalte 2.1, with the same markup and behaviour. `@cire/host` draws its icons through a small Solid component over `lucide`'s icon nodes, and its long lists through its own wrapper over `@tanstack/virtual-core`, in place of `lucide-solid` and `@tanstack/solid-virtual`, which have no Solid 2 release. Its non-modal popovers move focus into the panel as they open and back as they close through `createPanelFocus`, since Kobalte 2.1 does that only for modal ones. A reply saved on the RSVP view still reaches the Overview's count, and the invite builder's narrow preview still opens on a design whose wave has not loaded: both flush Solid 2's write before they read it back. `@cire/invites` keeps Solid's unused server-component runtime out of its Worker with a Vite plugin (`stubSolidServerComponents`), and its build fails if that runtime reaches the Worker again; its islands start their browser-only reads in `onSettled`, which the server render never runs. `@cire/landing`'s Astro config keeps every `@cire/*` and `@shared/*` package in Vite's server-render pipeline (`vite.ssr.noExternal`), so its dev server renders the home page. `@cire/vendor`'s enquiry thread shows it is loading while it is read again after a quote, as it did. `@cire/host`'s date picker draws keyboard focus on a day with the portal's own focus ring, PageUp and PageDown move focus to the same day of the next or previous month, the month buttons move the day the grid offers to the keyboard, and those buttons now draw their chevrons.
- d2a9e58: Tests import `render` and the testing-library queries from `@tools/solid-testing` in place of `@solidjs/testing-library`.

### Patch Changes

- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
  - @shared/ui@0.25.0
  - @cire/ui@0.7.0
  - @cire/dietary@0.1.8
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3

## 0.2.100

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/design-tokens@0.12.3
  - @shared/legal@0.2.3
  - @shared/ui@0.24.3
  - @cire/ui@0.6.21

## 0.2.99

### Patch Changes

- 5d337e7: Delete prose comments under landmines-style/no-comments; test environments come from file names.
- Updated dependencies [7434743]
- Updated dependencies [5d337e7]
  - @cire/dietary@0.1.8
  - @cire/ui@0.6.20

## 0.2.98

### Patch Changes

- a83dff2: The hosts' privacy notice says that an enquiry to a vendor who claimed their listing without a Cire Vendor Pro subscription goes to them by email, with the email address on the sender's account and their reply going to it, and that an enquiry which waited for a vendor to claim their listing is emailed without that address. Resend is named as carrying those emails.

## 0.2.97

### Patch Changes

- be28952: The guest and hosts privacy notices say where a guest removes their link to a Musubi account and the signed-in note on their replies.
- Updated dependencies [be28952]
  - @cire/ui@0.6.19

## 0.2.96

### Patch Changes

- 8c83c61: An operator can erase a person's Cire data at their written request while they hold a wedding's payout account: `POST /internal/erase-cire-data`, behind a bearer secret (`CIRE_OPERATOR_ERASURE_SECRET`, at least 32 characters) the operator puts on the Worker for one run and deletes after; without it the route answers 503. The body names the account's profile ids; osn-api must place them all in one account (404 `unknown_account`, 409 `several_accounts`). Each live wedding the account alone owns needs a `delete` answer first (409 `open_actions`, naming each). The call records the request outside the database (kind `cire_data_erased`), then runs the account erasure in a new `all_but_payout` scope: everything an account's erasure takes, organiser sessions, guest account links, Stripe OAuth states, budget rows and every column naming the profiles, except each owner seat that holds a live wedding's payout account beside another owner, which keeps its notice row and the wedding's record of who holds the account. It answers 202 `not_finished` past three owned weddings, and once done names each wedding whose seat it kept, with its Money gifts link. It deletes only a wedding the person answered `delete` for: one the account comes to own alone during the call keeps its seats and the next call asks, and "Remove my Cire data" now does the same. Each wedding a seat went from re-reads its members and closes the person's sockets. New counter `cire.operator_erasure.requests`. The hosts' privacy notice says what an emailed request keeps.

## 0.2.95

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @cire/ui@0.6.18
  - @shared/design-tokens@0.12.2
  - @shared/legal@0.2.2
  - @shared/ui@0.24.2

## 0.2.94

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.
- Updated dependencies [7383fc6]
  - @cire/dietary@0.1.7
  - @cire/ui@0.6.17

## 0.2.93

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

## 0.2.92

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

## 0.2.91

### Patch Changes

- Cire's terms say that a change that matters is emailed, before it takes effect, to the address of the Musubi account a person uses Cire with. The hosts' privacy notice says Remove my Cire data will not run while the person who connected a wedding's Stripe account for money gifts has not handed it on or disconnected it, when the wedding has another owner. A test pins that the guests' notice promises no email.

## 0.2.90

### Patch Changes

- The hosts', guests' and vendors' privacy notices say deleted information can stay in the database provider's restore copies for up to 30 days. The terms say a change shows as a new "last updated" date.

## 0.2.89

### Patch Changes

- The four cire stylesheets stop generating `@shared/ui`'s `Dialog` classes, which no cire page draws (cire's dialogs are `Modal`), now that the shared `Dialog` carries a sticky header and a scroll-driven fade.

## 0.2.88

### Patch Changes

- A wedding with households and no events has its guest data deleted three calendar years after the wedding was created, the bound a wedding with an event the sweep cannot date already has; until then it is kept and not counted. The sweep reaches such weddings in its one cohort query, which now reads each wedding joined to its events. A run that deletes weddings with no events logs how many at info, a count only; a wedding with no events whose creation time is not epoch seconds is kept and counted in the kept warning, whose text is now "kept weddings it cannot date". The guest, host and common privacy notices state the bound, and the hosts' notice says that removing every event from a wedding three years old deletes its guest information at the next daily run.

## 0.2.87

### Patch Changes

- Cire's legal pages say who sells the plans and how. The terms, refund policy and privacy notices name Cire as the seller, with Stripe taking the payment, and describe the Gold and Crimson plans rather than add-ons. The terms add a minimum age of 18 for organisers and vendors, a vendor section, GST-inclusive prices, an AUD 100 liability cap that never reduces a refund, and New South Wales law with its courts. The hosts' notice names Stripe for plans and for registry gifts, and says how long purchase, sale and refund records are kept. The guest notice gives a purpose and basis for the reply-change record, who sent each reply, seating and gifts. Privacy pages send requests to privacy@englishstventures.com; the terms, the refund policy, the refund email and the refund notice in the portal send everything else to hello@englishstventures.com. No notice says the pages load fonts from Google. The pricing section lists the envelope among what Crimson adds.

## 0.2.86

### Patch Changes

- A wedding with an event whose date the guest-data sweep cannot read has its guest data deleted three calendar years after the wedding was created, whatever its other events' dates; a wedding whose dates all read keeps the one-year rule. Each run logs how many weddings it deleted under this bound, a count only. The parting gift email says which rule applied and the day it counted from, the host portal's gift record names no period and links the hosts' notice, and the guest, host and common privacy notices state the new bound.

## 0.2.85

### Patch Changes

- A host can remove their Cire data and keep their Musubi account: "Remove my Cire data" in the portal's account menu. The screen lists each wedding they hold a seat on and what removal does to it, offers each wedding they alone own its download and a way to add another owner, takes an answer for each, sends them to Musubi to confirm it is them, and removes everything at once. cire-api adds `POST /api/organiser/account/removal/preview`, `POST /api/organiser/account/removal/confirmation` and `DELETE /api/organiser/account`, which runs the account erasure with a new `host` scope that keeps vendor listing claims and guest account links, ends the person's organiser sessions, and emails the owners who remain. The account deletion's open action now links the wedding's download page, which offers to add another owner. New counter `cire.account_removal.requests` and owner-notice kind `owner_left`. `@cire/ui` exports the sign-in card's frame, header and title classes beside `signInCardClass`, which the removal's done page uses. The hosts' privacy notice says a host can remove their Cire data themselves from the organiser portal's account menu. The vendor portal's surface test builds the sign-in card's frame, header and title from those classes.

## 0.2.84

### Patch Changes

- The hosts' privacy notice says what deleting a Musubi account, or asking us to remove your data, does to a wedding: your place on each wedding goes and your account identifier is cleared; a wedding with another owner stays with them; one you alone own is deleted with its guest information, after you are asked to add an owner or agree; download it from its settings before you ask.

## 0.2.83

### Patch Changes

- Tests only: 20 test cases that another test in the repository already checks are gone from seven small cire packages. Each remaining cover was seen failing with the deleted case's behaviour broken. `@cire/landing`'s mutation run now completes: its Stryker-only Vitest config lets the sandbox read `@cire/ui`.

## 0.2.82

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

## 0.2.81

### Patch Changes

- Each cire stylesheet maps the contract's new scrim role, `--ui-scrim`, to its deep ground at 72%, so `Modal`'s backdrop paints exactly the colour it painted before `Modal` read the role. A browser case in the host portal and the guest site holds the backdrop to that colour in each theme and palette, and the vendor portal's token test holds the four stylesheets to one line.

## 0.2.80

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

## 0.2.79

### Patch Changes

- The cire stack's tests follow cire landing serving from its Worker: the production declaration puts the apex `cireweddings.com` on the `cire-landing` Worker, and the guard tests read that Worker at the apex. The marketing site's comments say its Worker's static assets serve it, or its Pages project until the apex moves.

## 0.2.78

### Patch Changes

- Leave `@shared/ui`'s new `orb.tsx` out of each site's Tailwind scan
  (`@source not`), since no cire page draws the orb. Each stylesheet builds the
  same CSS as before.

## 0.2.77

### Patch Changes

- New rule `house/no-literal-motion`, at `error` in product `src/`: a written duration, delay or easing in a `transition` or `animation` (class strings, style objects, injected stylesheets, vendor-prefixed properties included), Tailwind's `duration-*`, `delay-*` and `ease-linear` and their arbitrary forms, Tailwind's `ease-in`, `ease-out` and `ease-in-out` wherever they read Tailwind's own curve rather than an app's theme token (everywhere but cire, and `ease-in` in cire too), and `transition-all` are reported, so a motion reads the token for its job. Its matcher, `scripts/lib/motion-literals.ts`, also runs over `.css` and `.astro` files through `scripts/check-motion-literals.ts`, which CI runs. In cire, the hero fades, the scroll cue, the closing band, the marketing site's reveal, fan and cross-fades and the envelope's prompt now scale their durations by `--motion-scale` like every other cire duration, which changes nothing on screen; the envelope's prompt fades in on cire's `--ease-out`. The RSVP fill's sweep and the envelope's cover keep their written times, each with its reason: both are timed with script. The `cire-invite-envelope` flow now checks that a phone lays out only the hero's narrow crop layer and a desk only the wide one, each fading on 0.7s.

## 0.2.76

### Patch Changes

- The landing site's stylesheet skips `@shared/ui`'s `Button`, which no page on it draws, so its built CSS carries none of `Button`'s classes: 1,354 bytes less, 173 gzipped across `dist/_astro`. No class a built page uses is dropped.

## 0.2.75

### Patch Changes

- Stop exporting symbols used only inside their own file, and delete declarations nothing reads. No behaviour changes.

## 0.2.74

### Patch Changes

- `@cire/ui` gains `SkeletonOutline` (`@cire/ui/skeleton-outline`): a loading placeholder that is the view's own row, rendered from a typed sample and drawn hollow. Each run of words is a bar the height of its letters, one per wrapped line with a 4px corner at both ends; a boxed control, a meter or a picture, or a part marked `data-skeleton="block"`, is one block, and a button marked `data-skeleton="text"` (`CardCtaButton` now carries it) draws its words; a glyph is a small block; frames, hairlines and grounds stay as they are. Everything it draws is the ink at 10% and pulses on the loaders' timing. It moves each run of words into an inline span once and lets CSS draw the rest, so nothing is measured. The guest site, the marketing site and the vendor portal leave it out of their Tailwind scan. The host's `DESIGN.md` records the look (§4, Hollow rows; §7).

## 0.2.73

### Patch Changes

- Cire's own links reach each page of its sites in one request. The marketing site's footer, privacy row and legal pages, the guest site's privacy and terms links, the portals' sign-in redirects and the claim page, and cire-api's vendor claim email and sign-in failure landings all name the page with its trailing slash (`/privacy/`, `/login/`, `/claim/?token=…`), the address the sites serve it at, rather than the slash-less address that Cloudflare's asset server redirects. A check after the build fails on any such link that drops the slash.

## 0.2.72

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

## 0.2.71

### Patch Changes

- A segmented strip's hover now comes and goes on the fast step with the arriving curve, while a choice being made still arrives on the base step with the in-out curve, the glass's own: one motion rule for every chosen change and every hover in the portals. The glass's look moves to its own module, `@cire/ui/lib/glass` (`GLASS_FILL`), which the invite builder's phone pill reads; the guest site and the marketing site leave it out of their stylesheets, as they leave out the strip, and a test on each holds that.

## 0.2.70

### Patch Changes

- Both portals draw an enquiry thread with `@cire/ui`'s `MessageThread`: oldest first in timed segments, a phone tap for a message's time, a right-click or Shift+F10 for its info, and a one-line reply box whose send button appears once there is something to send. The guest site and the marketing site end on `@cire/ui`'s footer — the couple's names or the Cire logotype, the legal links in sentence case, the build's version on both — and render their legal pages through `@cire/ui`'s legal layout; the marketing build receives `PUBLIC_BUILD_SHA`. Both portals' account menus end on the build's version, and their deploy builds receive `PUBLIC_BUILD_SHA` too. The portals take their auto-size, theme and haptics helpers from `@cire/ui/lib/*` with their own storage keys, and reach `web-haptics` only through `@cire/ui`.

## 0.2.69

### Patch Changes

- The guest site's and the marketing site's stylesheets leave out the portals' sign-in page, which neither site draws, so both stylesheets stay byte for byte what they were.

## 0.2.68

### Patch Changes

- The guest site's and the marketing site's stylesheets leave out `PersonAvatar`'s classes until a page draws it, so both stylesheets stay byte for byte what they were.

## 0.2.67

### Patch Changes

- The guest site's and the marketing site's stylesheets leave out `Wordmark`'s classes, which neither site draws, so both stylesheets stay byte for byte what they were.

## 0.2.66

### Patch Changes

- The guest site's and the marketing site's stylesheets leave out `SegmentedTabs`' classes, which neither site draws, so both stylesheets are byte for byte what they were before the strip arrived.

## 0.2.65

### Patch Changes

- The guest site's and the marketing site's stylesheets leave out the shared menu's classes, which neither site draws: the guest site skips `DropdownMenu`'s and keeps the touch rows its link menu will take, and the marketing site skips both.

## 0.2.64

### Patch Changes

- Every cire checkbox and radio but the radio cards and the gift panel's hidden choice radios is `@shared/ui`'s `Checkbox` or `RadioGroup` drawing the browser's own box: labels in body ink — consent statements included — 8px from the box, radios 16px apart in a row and 8px in a column, a consent's note under it and the privacy choices' summaries inside their labels. The run-time radios lose their brand ink, the organiser's email attestation sits in the accent `Notice`, and the gift list's visibility radios are one group named once.

  Every portal form field takes the shared `form` or `form-compact` size and every filter `sm`, so `FORM_FIELD_CLASS` and `FILTER_FIELD_CLASS` are gone; the date picker's trigger is the shared field box at `form`, with its edge and focus; the read-only date and invite link are read-only `Input`s at `form`, in full ink and named by their labels; and the dietary picker's trigger is 34px too. The guest site's and the demo's twelve text fields are the shared ink fill at the touch size: 46px with 16px type on a phone, 44px from 640px, the code in centred capitals and the gift amount centred. The four file pickers are `FileInput`, the invite picture's named and its row's buttons 34px; the guest and marketing sites leave its rules out of their CSS.

## 0.2.63

### Patch Changes

- Cire's buttons and links take `@cire/ui`'s parts. A link inside a sentence is `proseLinkClass`: underlined at rest, in the readable gold or, for a way round to another screen, the muted ink; the invite message's links to other screens are links with real addresses, and every link that opens a new tab says so in hidden words. A link that stands alone is a pill: in the organiser portal `LinkPill`, 28px, with a mark for a website, Instagram, a map or Pinterest that becomes a 28px circle in a narrow row and names itself in a title under the pointer, hidden words naming whose place it is (an event's Maps and Pinterest name the event), and a spoken "opens in a new tab"; on the guest site an `outline` pill at the 44px floor. The RSVP table's reply key and the guest sheet's close × are `Button` `round` discs. The guest sheet's Attending and Not attending, and the marketing demo's, are `Button` `choice`: the chosen answer wears a 2px gold ring, a locked pair keeps its look while a reply saves, and the pair stacks in a narrow box.

## 0.2.62

### Patch Changes

- Cire's error lines, standing notes, badges, tags and run-sheet flags are drawn by the shared parts. Every hand-written error line is an inline danger `Notice` with a circled icon and the word "Error" read before it; on the Classic invite's centred column a one-line error stays centred and a longer one runs from the form's start. An error line about one field — a refused claim code, a missing first name, an address the server refused, an unticked consent box, a missing price — is named by that field, which is marked invalid while the line is about it; in the portal that turns the price box's border red. The palette's notes, the RSVP sheet's closed and preview notes and the sign-in and demo preview notes are small `Notice` boxes, and the palette's contrast warning is a warning. Every gold note a guest sees sits on the plain surface: the preview notes, and the gift page's payment, signed-out and "You reserved" notes, now `Notice` accent notes with no fill; the plus-one, email and musubi boxes keep their gold rule and drop their fill; the account's initial, the chosen RSVP answer, the chosen gift amount and fund, and a legal page's placeholder drop theirs too. "You reserved" breaks a long name instead of running out of its card. The bordered pills — the top bar's and a co-host's role, "Connected", "New", an invite section's state, "Applies immediately", a seated guest's reply, "RSVPs closed" — are outlined `Chip` pills; the category and status tags are `Chip` tags, a gift that has ended ("No longer coming", "Refunded") outlined in red; the run sheet's flags are `Chip` tags. The role badges explain themselves on hover instead of through a `title`. The vendor portal's design notes say so. In the light theme the portals' error red is a step darker (`oklch(46% 0.15 25)`), so an error box or line reads at least 4.5:1 on every ground they set one on, a card's sunk well included; the dark theme keeps its red.

## 0.2.61

### Patch Changes

- Cire's cards, small-caps labels and disclosures now come from three `@cire/ui` parts in all four apps. Twenty-eight hand-drawn cards take a padding step, a fill and a tone from `cardClass`; the portal's filter bars and add forms share one class. Sixty hand-written labels and `CardEyebrow`'s eleven calls render `Eyebrow`, at one letter-spacing (0.16em) in the readable gold, or the secondary ink where they were the dim gold; the marketing site's own eyebrow rule goes. The seven hand-written `<details>` render `Disclosure`: change history, the import guide and its tips, the invite builder's two field disclosures and "Arrange tables" in the host portal, the guest FAQ and the marketing FAQ. The host and guest stylesheets drop their `details-in` keyframe. `CardEyebrow` is removed from `@cire/ui`.

  Changes a reader will see: labels move to the one letter-spacing and the readable gold; the getting-started guide loses its gradient for the accent rule; the import tips lose their gold tint; disclosures take the sunk fill and a turning marker; the FAQs' `+` takes the question's size; the marketing FAQ's question takes the site's focus ring. The getting-started steps now wrap inside their tiles rather than running over the next one.

## 0.2.60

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

## 0.2.59

### Patch Changes

- Move `solid-js` from 1.9.15 to 1.9.18. The module shell test's stand-in for
  the organiser app now writes the module and its sub in one batch, as the app's
  single route write does. Unbatched, the shell briefly rendered the new module
  on the old sub, and with 1.9.18's `lazy()` keeping the builder loaded that
  stop mounted it synchronously.

## 0.2.58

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

## 0.2.57

### Patch Changes

- The host and vendor privacy pages on cire's marketing site name Cloudflare as the provider that holds rate-limit state. The privacy summary, the host, vendor and guest notices say where Cloudflare keeps the data: the databases, which hold sign-in sessions too, have their primary in Oceania, with read-only copies in other regions Cloudflare chooses; uploaded files are stored in Eastern North America (the summary, the host notice, and the guest notice for the spreadsheets hosts upload); rate limits are counted wherever a request arrives. The privacy summary and the host notice say copies of images are cached where they are viewed, for up to a year (link thumbnails 30 days), and the host notice says removing a file or deleting a wedding leaves cached copies that can still be served until they expire. The host notice adds that the portal's live updates run on a server placed near the first request for each wedding. The guest notice gives Oceania as its primary region, as the database's primary is, and names no city. A comment in cire-api and the end-to-end suite's comments and environment test name the coordination store, and the suite's sign-up retry flow waits for the refused send before it counts it.

## 0.2.56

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

## 0.2.55

### Patch Changes

- Guests can have an email address, each tagged with who supplied it and the consent behind it, and stored trimmed, lower-cased and in printable ASCII only, so one mailbox has one stored form. On the invite, the member a household says is answering can add, change or remove their own address after ticking a consent box, and the save button says what is missing until both are there; removing or replacing an address the hosts added puts it on the wedding's suppression list, which only that seat can clear, while removing an address the guest typed themselves withdraws it for that seat alone, and the hosts are warned before they put it back there. In the organiser portal, owners and editors add or change addresses in the guest editor or a spreadsheet's optional `Guest Email` column, and applying such a change asks them to confirm each guest agreed and to pass on the guest privacy notice; an apply whose addresses, or the guests' withdrawals among them, differ from what its preview showed is refused for a fresh preview. A host cannot change an address a guest gave themselves, only remove it; a spreadsheet or revert never touches one, and a revert never restores an address a guest withdrew. The guest list shows each address, who added it and any opt-out. Migration `20261026144244_guest_emails` adds the columns and the `email_suppressions` table, which the yearly guest-data sweep and the wedding purge delete with the rest. Both privacy notices describe the new data. No email is sent yet. cire/infra's tests rerun when `@cire/guest-email` changes, as they do for cire-api's other workspace sources.

## 0.2.54

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.2.53

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.2.52

### Patch Changes

- Dev dependency update: happy-dom 21.0.4, clearing a high advisory in its earlier release.

## 0.2.51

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

## 0.2.50

### Patch Changes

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

## 0.2.49

### Patch Changes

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

## 0.2.48

### Patch Changes

- The vendors' privacy notice (cireweddings.com/privacy/vendors) gains a "Your
  vendor account" section: what a supplier's vendor-portal account holds, why,
  who sees it and how long it is kept. The E2E privacy flow checks the section is
  there.

## 0.2.47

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

## 0.2.46

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.2.45

### Patch Changes

- Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.2.44

### Patch Changes

- Point config comments and the database README at the workflow that now deploys
  production. Production ships from `.github/workflows/production-release.yml` in
  approved releases; the dev tier still deploys from `deploy.yml` on every merge.
  Comments and docs only — no build, config value or runtime behaviour changes.

## 0.2.43

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.2.42

### Patch Changes

- Refresh the eligible Effect 4.0.3, Vitest 5.0.3, and Three.js versions used by Cire.
  Enforce strict plus-one request decoding with the stable Effect Schema API.

## 0.2.41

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

## 0.2.40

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

## 0.2.39

### Patch Changes

- A hero with no couple title now holds "You're Invited" and "Welcome back to your invite" in one grid cell from its first paint, with the one not shown hidden from sight and from screen readers, so turning to the welcome-back title changes only which string is painted. A first visit's title-less hero is up to one line taller. On the RSVP sheet and the landing page's demo sheet, the dietary picker's pills now wrap into rows from the `md:` breakpoint instead of scrolling sideways; the sheet keeps its 480px width and phones keep the sideways track. `DietaryPresets` takes `wrap="md"` for that.

## 0.2.38

### Patch Changes

- Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner. In
  `@tools/pr-metrics` the default repository and the test fixtures' owner login
  now use the new name, so the same-repository check matches what the GitHub API
  returns.

## 0.2.37

### Patch Changes

- Point code comments at the wiki's new layout: one folder per product and
  `shared/` for what applies to all of them. Cire's pages now live in
  `wiki/cire/`, so `wiki/systems/cire-auth.md` now reads
  `wiki/cire/cire-auth.md`, and the session-metrics page moved to
  `wiki/conventions/`. Comments only; no behaviour changes.

## 0.2.36

### Patch Changes

- Stop a dietary pill from sliding the RSVP sheet sideways, and open the "Anything else" field on a transition.

  Each preset pill hides a real checkbox behind `sr-only`, which is `position: absolute`. The pill itself was not positioned, so that input resolved against the nearest positioned ancestor — the `<dialog>`, outside the pill track. It therefore did not travel with the track's sideways scroll, and clicking a pill after scrolling asked the browser to bring focus to a box it believed sat hundreds of pixels outside the sheet. The browser obliged by scrolling the dialog. Measured before the fix: `dialog.scrollLeft` 0 → 1213 at 1024px and 0 → 1182 at 414px, and it never came back.

  Each pill is now `position: relative`, so the input sits where it looks like it sits. The close chip on both sheets gains an explicit `z-index`, because sixteen positioned pills otherwise paint over a chip that was relying on tree order alone.

  `@cire/ui/reveal` is new: a block that opens to its own height on a `grid-template-rows` transition and closes at once. The guest RSVP sheet and the landing demo use it for the "Anything else" field, so ticking "Other" no longer shoves the rest of the form down between two frames. A reply that already carries dietary prose opens with the field at full height and no animation.

## 0.2.35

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

## 0.2.34

### Patch Changes

- First pass of the `@shadcn/lint` migration across the cire surfaces.

  Arbitrary values move onto the contract's scales; call-site classes that a
  shared component already applies are dropped. Values built from `var()`,
  `calc()` or `clamp()` are exempt by configuration and untouched — a value that
  reads a runtime custom property is the opposite of an off-token hardcode, and
  `englishstreetventures/osn#1048` scopes them out. That matters most in `cire/invites`, whose
  invite heading scale is computed at runtime from the wedding's own palette.

## 0.2.33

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

## 0.2.32

### Patch Changes

- Take the guest site's values for the four brand tokens that had drifted —
  `--color-border`, `--color-error`, `--color-success` and `--color-surface-raised`.
  `cire/invites` is the source of truth because its `@theme` literals are held in
  lockstep with what `derivePalette(evergreen)` emits; the landing site's were typed
  by hand and checked against nothing. `KNOWN_DIVERGENCES` is now empty.

## 0.2.31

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

## 0.2.30

### Patch Changes

- Follow the `@osn/ui` split and the `--osn-*` → `--ui-*` token rename.

  `@cire/ui` and the four cire surfaces import the primitives from `@shared/ui`
  now, and each app's contract block maps its palette onto `--ui-*` instead of
  `--osn-*`. `@cire/ui` keeps its own identity unchanged — it is cire's house
  style (gold primary, 4px corners), which is one product's chrome and belongs
  to that product.

## 0.2.29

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

## 0.2.28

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

## 0.2.27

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

## 0.2.26

### Patch Changes

- The demo sheet becomes `@shared/ui`'s `Modal`, and `motion` leaves the bundle

  `DemoModal` was a 130-line port of `cire/invites`' `AnimatedModal`: a scrim, a
  40-line `Tab` focus trap, Escape handling, a scroll lock, focus restore and an
  enter/exit animation lazily imported from `Modal.motion`. All of it is the
  shared component's now.

  Deleting `Modal.motion.ts` removed the only module importing `motion`, and the
  library left the bundle with it: **185,383 → 164,847 bytes gzip**, a 20.5 KB
  saving. The dependency is dropped and the threshold re-baselined _down_, since
  leaving it would have banked a gap larger than the mistake the guard exists to
  catch.

  Tests move from jsdom to happy-dom, which is not a preference: jsdom has no
  `showModal`, so the sheet cannot open there at all.

  One behaviour needed writing down rather than inheriting. The sheet used to be
  mounted inside `<Show when={rsvpEvent()}>`, so each event got a fresh component
  and its state reset by construction. It stays mounted now — it has to, to
  animate its own exit — so the per-event reset is an explicit effect. Without it
  `responses` stayed empty, every guest counted as answered, and the "respond for
  everyone" guard never fired: a quiet failure that a test caught and that nothing
  about the rendered sheet would have shown.

## 0.2.25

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

## 0.2.24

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

## 0.2.23

### Patch Changes

- Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@cire/host` and `@cire/vendor`, using the same treatment established there.

## 0.2.22

### Patch Changes

- Rewrite every private-tracker comment reference in these packages to state the durable constraint directly (englishstreetventures/osn#924's highest-priority batch).

  Same fix as the versioned-package changeset for this branch: a citation to a closed tracker finding is replaced with the fact it established — the `__Host-` cookie prefix rationale, the entitlement-check fold's actual shape, the auto-size reflow guard's width-only blind spot (that finding is still open; the comment states the constraint without implying a fix or naming the tracker). No behavior changed, every edit is comment text, every rewrite independently verified against the real diff.

## 0.2.21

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

## 0.2.20

### Patch Changes

- Clear six new high advisories and refresh a lockfile that had drifted behind its own ranges. The cire half of the same sweep.

  `fast-uri` 3.1.5 → 3.1.7 and `smol-toml` 1.6.1 → 1.8.0 both clear high advisories, and in both cases the version the advisory database names as fixed is not far enough: `fast-uri` 3.1.7 and `smol-toml` 1.7.1 each carry further high fixes that are not in the database yet, so no audit tool reports them. The `fast-uri` path runs through `@astrojs/check`, which every cire Astro package declares — the reachability is the type-checker's language server, not the request path.

  `astro` 7.2.9 → 7.2.10 matters most here, because `@cire/invites`, `@cire/host` and `@cire/vendor` are deployed. It fixes an SSR manifest placeholder not being replaced when the server build is minified, which caused a runtime `Invalid URL` crash at server boot. `@astrojs/cloudflare` 14.2.5 → 14.2.6 fixes React SSR failures on the first Cloudflare dev request when JSON logging is enabled. Astro is pinned at 7.2.10 rather than left to float: 7.3.x clears the three-day soak but not the fourteen-day rule for a minor.

  `cire/api/tests/index.test.ts` gains one member on its `StubSpan`: `@cloudflare/workers-types` 5.20260903.1 makes `recordException` required on `Span`. It is typed off the interface rather than restated, so the next daily types release cannot silently drift the stub away from the real signature. Nothing in the boot path records an exception.

  The gates that cover these packages all pass on the refreshed tree: type check across all 37 tasks, the full test suite, the Miniflare D1 tier, and every Worker and site build.

## 0.2.19

### Patch Changes

- Take jsdom 30.0.1 (from 29.1.1), the test-only DOM environment for these two sites' unit tests.

  Note what the root `undici` override does to this bump: jsdom 30 declares `undici ^8.9.0`, and the override pins `^7.29.0`, so jsdom runs against an HTTP stack one major older than the one it was written for. That is a floor being used as a ceiling, and it is tracked separately — it is not a property of jsdom 30 and is not fixed here. Reachability is test-only: no deployed Worker or shipped bundle contains undici from this path.

## 0.2.18

### Patch Changes

- Take motion 13.1.1 (from 12.43.0), and the bundled `framer-motion` alias with it.

  A motion major is the exact shape of the 2026-07-22 invite-reveal bug, where v10 → v12 drift left `UnlockReveal` stuck at `opacity: 0` and guests saw no events after claiming. That regression was invisible to the unit tests because they all stub the module. It is not invisible now: `tests/designs/InvitePage.browser.test.tsx` drives both `UnlockReveal` packs with the **real** library in real Chromium and asserts the post-animation end state, and it passes on 13.1.1. The SSR stub that keeps motion out of the Worker bundle still holds — the server output contains no `motion-dom` or `framer-motion`.

## 0.2.17

### Patch Changes

- Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to — effect 3.22.1, elysia 1.4.30, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, solid-js 1.9.15, @kobalte/core 0.13.13, motion 12.43.0, cropperjs 2.2.0, vite 8.2.2, vitest 4.1.11, wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0 and the rest.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

## 0.2.16

### Patch Changes

- Pin browserslist to ^4.28.8 via a root override, clearing two high-severity advisories (GHSA-c83g-rgw3-j3cx unbounded query-cache growth, GHSA-73wf-gq98-2v4g crash and prototype write on untrusted browserslist-stats.json). Both affect <= 4.28.6, and the tree resolved 4.28.2 transitively through the @babel/core that vite-plugin-solid and @astrojs/solid-js pull in. Build output is byte-identical.

## 0.2.15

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

## 0.2.14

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

## 0.2.13

### Patch Changes

- Drop the unused `@testing-library/jest-dom` devDependency — neither package imports a matcher.

## 0.2.12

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

## 0.2.11

### Patch Changes

- Run the cire devloop behind portless — `https://invite.cire.localhost`, `https://host.cire.localhost`, `https://vendor.cire.localhost`, `https://api.cire.localhost`, `https://cire.localhost` — instead of ports 4321-4326 and 8787.

  The guest site's CSP gains one source, `https://*.localhost`, in `img-src` and `connect-src`: cire-api answers on `api.cire.localhost` under portless, branch-prefixed per worktree, so the exact host cannot be written down. `.localhost` is reserved and loopback-only, so it names nothing anyone else can serve — the same reasoning that already keeps `http://localhost:8787` in the production policy. Without it the devloop breaks the day the policy stops being Report-Only.

  Each package's `dev` is now `portless`, with the real command in `dev:app` behind the `dev-env` launcher from `@shared/dev-urls`. The launcher fills in `WEB_ORIGIN`, `PUBLIC_API_URL`, `PUBLIC_OSN_ACCOUNT_URL` and the rest from the app's own portless hostname, so a worktree's surfaces always address that worktree's API rather than whichever stack happened to claim the port. The Astro ports moved into `astro.config.mjs`, which is what `PORTLESS=0` falls back to.

## 0.2.10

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

## 0.2.9

### Patch Changes

- Name the vendor portal in the privacy notice's scope sentence. The notice already
  covered the marketing site, the invitation site and the organiser portal; the
  vendor portal is a fourth surface on the same service and was simply missed.

## 0.2.8

### Patch Changes

- Self-host Cormorant Garamond and Lato instead of linking `fonts.googleapis.com`.

  Astro's font pipeline (`fontProviders.google()` in `astro.config.mjs`) downloads
  both faces at build time, serves them from our own origin, emits the preload
  links, and generates the metric-matched fallbacks — so the swap from fallback to
  real face no longer shifts the layout. Only the latin and latin-ext subsets ship.

  This removes the last render-blocking third-party request from the marketing
  site, and with it the transmission of every visitor's IP and user-agent to
  Google LLC (US) — which no consent gate covered, because the `<link>` sat in the
  server-rendered `<head>`. `public/_headers` drops both Google origins from
  `style-src` and `font-src`, and a new test asserts they stay gone.

  The two font tokens in `styles/global.css` are no longer byte-identical with
  `cire/invites` — both self-host the same two families at the same weights, by
  different routes. The comment there says so.

## 0.2.7

### Patch Changes

- Declare the frontend build's environment inputs to turbo, and let the deploy jobs reuse the build cache.

  `turbo.json`'s `build` task listed no `env`, so a var that only reaches the build through the environment — `SITE`, and every `PUBLIC_*`/`VITE_*` var not covered by turbo's framework inference — was absent from the task hash. Two builds of the same commit that differ only in those vars hashed identically, so the dev build and the production build of a package were, to turbo, the same task.

  The Build & Test job runs a bare `bun run build` with no environment set at all. Its artifacts are therefore hashed against empty values, and once the deploy jobs restore that cache they can be handed those env-less artifacts instead of building with the tier's real values. `SITE` alone is enough to show it: it is not framework-inferred, and it is what Astro renders into `<link rel="canonical">` and `og:url`.

  `build` now declares `"env": ["PUBLIC_*", "VITE_*", "SITE"]`, which covers every var the ten frontend build steps set. Each deploy job restores the cache saved by Build & Test — keyed on the lockfile plus the commit SHA, falling back to the lockfile alone — and its build now runs as `bun run build --filter=<pkg>` so it goes through turbo at all; `bun run --cwd <pkg> build` bypassed the cache entirely.

## 0.2.6

### Patch Changes

- Add `check` scripts to the cire packages that had none, and fix what they
  caught.

  `@cire/db`, `@cire/theme` and `@cire/landing` shipped with no type-check gate,
  so nothing in CI read their types — `astro build` and the drizzle tooling both
  strip types without checking them. All three now run `tsc --noEmit` (or
  `astro check` for the Astro package) and all three pass.

  `@cire/landing` caught a real bug on the way in.
  `src/components/demo/Modal.motion.ts` passed `easing:` to all four of its
  animations. That is the Motion **v10** key; the package is on `motion@^12.42.2`,
  where it is `ease:`. Every animation had been silently running with default
  easing. All four call sites now use `ease:` with v12 value names. Same v10 → v12
  drift class as the invite-reveal fix in #296.

  Two `TS2769`s in `@cire/theme` tests fixed without assertions: one `toEqual`
  receiver flipped, one `readonly string[]` annotation added.

  `cire/api/tsconfig.json` is fixed here too — it overrode the shared base's
  `lib`/`types` with ES2022 and workers-types only, which made `bun:test` and
  `bun:sqlite` unresolvable and `toSorted` undefined, on its own about 150 errors.
  It now extends `@shared/typescript-config/node.json` and keeps `bun-types`
  alongside the workers types. The `check` script itself is not added yet: the
  package still has 608 errors behind an Elysia `.guard()` inference collapse,
  tracked in #707. `@cire/invites` is deferred the same way with 103 errors, in
  #708.

  Part of #705.

## 0.2.5

### Patch Changes

- Refresh dependencies across the cire stack as part of the monorepo-wide
  maintenance audit — `astro` 7.1.1 → 7.1.3, `@astrojs/cloudflare` 14.1.3 → 14.1.4
  (fixes an Actions dev-server crash and an over-ridden `cache: { enabled: false }`
  in wrangler config), `tailwindcss` 4.3.0 → 4.3.3, `wrangler` 4.100 → 4.114,
  `miniflare` → 4.20260722.0, `vitest` → 4.1.10, `solid-js` 1.9.13 → 1.9.14, and
  `effect` 3.21.2 → 3.22.0.

  All patch/minor bumps; no breaking changes or migration steps.

## 0.2.4

### Patch Changes

- Rebuild the hero's 3D wax seal look, motion, and fallback behaviour.

  Robustness: the poster fallback previously hid the moment the island committed
  to loading Three.js — if the deferred import, WebGL context, or first frame
  then failed, the hero showed nothing. The poster now stays visible until the
  3D scene's first frame has actually painted, and any load failure keeps it.
  Reduced-motion visitors now get the 3D seal as a still life (single frame, no
  animation) instead of the flat CSS poster — previously `prefers-reduced-motion`
  skipped 3D entirely, which left e.g. macOS "Reduce motion" desktops with only
  the poster.

  Motion: the seal no longer rotates on its own. It rests in a fixed pose and
  leans slightly toward the pointer; the only load animation is the brief settle.

  Look: the seal is rebuilt as a stamping — a flat pressed field, a shoulder
  groove, one smooth proud rim, and a near-circular silhouette with restrained
  per-mount randomness (harmonics, one or two run-out tongues), so every visitor
  gets a subtly unique seal. The die now carries a laurel wreath (vine, opposed
  leaf pairs, berries) around an italic "C" matching the poster, with a deeper
  emboss, and a roughness map that renders the pressed design burnished-glossy
  against the matte cooled-wax field. Verified visually via headless-Chrome
  screenshots at desktop and mobile sizes, including hi-DPI close-ups.

## 0.2.3

### Patch Changes

- Rebuild the cire marketing landing page as "The Unfolding Letter", with a real 3D
  wax-seal hero.

  - **3D wax seal hero.** The signature seal is now a genuine 3D object rendered
    with Three.js (`WaxSeal3D.tsx` + `waxSealScene.ts`): an embossed "C" monogram
    (canvas heightmap → bump map on a waxy `MeshPhysicalMaterial`), a warm gold key
    light against a cool forest fill, a slow idle tilt and a pointer lean. It is
    ambient (it never breaks) and settles gently on load. Three.js (~515 KB) is kept
    strictly off the critical path: a flat CSS-disc poster renders server-side, and
    the scene is `import()`ed on idle and cross-faded in. No WebGL or
    `prefers-reduced-motion` never loads it, and the poster stands in.
  - **Progressive-enhancement fix.** The hero headline, subtext and both CTAs are
    now server-rendered and always visible with a proper focus ring. The previous
    `WaxSealHero` hid all hero content behind `display:none` until JS opened the
    envelope, so a JS/WebGL failure left no value prop and no CTA.
  - **Anti-slop redesign** (via the hallmark + design-taste-frontend skills):
    display headings are roman, not italic; eyebrows rationed to two on the page;
    the em-dash removed from all visible copy; the five-identical-zigzag Features
    section recomposed into two lead splits plus a text index; the 3-column step
    grid became a vertical numbered sequence; a minimal sticky masthead and a
    sign-off footer added; the demo's imitation browser chrome replaced with an
    honest wax-mark frame.
  - Preserved: the forest-green + gold brand tokens (byte-identical to `cire/invites`),
    Cormorant + Lato, and the generative vine backdrop.

  Adds `three` + `@types/three` to `@cire/landing`. Retires `WaxSealHero.tsx` and
  `WaxSeal.motion.ts`.

## 0.2.2

### Patch Changes

- Expand the draft legal pages from site-only to full service scope.

  The Terms page becomes draft service Terms of Service (free plan + one-time
  per-wedding add-ons, purchases via a merchant of record, ACL non-excludable
  guarantees, NSW governing law); the Privacy Notice covers the whole service
  (organiser/guest role split, guest data handled on the couple's instructions,
  provider list, cross-border disclosure, OAIC + GDPR rights, the enforced
  1-year guest-data retention window); and a new draft Refund Policy page lands
  (14-day change-of-mind + ACL rights preserved, refunds executed via the
  merchant of record). All entity/provider/contact specifics are highlighted
  `{{PLACEHOLDER}}` values filled at publish time; draft banners stay until
  lawyer review. A vitest guard enforces banner-while-placeholders and the
  footer linking all three legal routes; `wiki/business/` is gitignored for
  private planning notes.

## 0.2.1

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

## 0.2.0

### Minor Changes

- Replace the static floral backdrop with a generative, scroll-grown vine system,
  and make the hero's sealed state a full-page envelope.

  - **Generative vines** (`VineCanvas.tsx` + `lib/vines/`): vines emerge from the
    left/right page edges, meander down and inward, curl into logarithmic-spiral
    tendrils, and carry golden-angle leaves + flowers. Procedurally generated from
    a seed (seedable PRNG + Catmull-Rom→Bézier smoother, unit-tested for
    determinism); the server prerenders stable roots + a fully-drawn fallback, and
    the client regenerates a unique field per load and animates each vine "growing"
    (stroke draw-on) as it scrolls into view via a single CSS custom property.
    Reduced motion / no-JS shows the vines fully drawn.
  - **Full-page envelope hero**: the whole first screen is now the front of a
    sealed envelope (full-bleed flap + body + centred wax seal) that opens to
    unveil the page, instead of a small letter card mid-screen.

## 0.1.0

### Minor Changes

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
