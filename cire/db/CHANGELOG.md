# @cire/db

## 0.64.1

### Patch Changes

- cac1044: The cire database refuses a value outside the set in `weddings.tier` and `tier_source`, `wedding_hosts.role` and `run_sheet_scope`, `families.source`, `guests.source` and `email_source`, and `tasks.due_source`. A migration adds a pair of triggers for each table. A new seat in `wedding_hosts` names its role: `owner`, `editor`, `viewer` or `helper`. The migration changes no stored row, and a row that already holds another value can still be edited. `tasks.status`, which the database already guards, declares `open` and `done` in the schema.

## 0.64.0

### Minor Changes

- f3a09a5: cire-api serves support requests from hosts and vendors under `/api/support`, over a service binding to the Musubi support Worker. The routes are closed unless `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. On dev, a deleted account or profile, a removal of someone's Cire data and a purged wedding are queued in `support_forgets`, in osn-api's and cire's databases, until the Worker has twice confirmed that it forgot them. An account export holds the person's support tickets there. Production binds no support Worker, queues nothing for one and exports nothing from one. The Worker's `open` for Cire takes `begunAt`, and its `forgetPeople` a time for each person. `dev:cire` and `dev:osn` start the Worker locally.

## 0.63.7

### Patch Changes

- 1862878: A migration deletes the entitlement rows the plan tiers replaced (`vendors`, `registry`, `capacity_500`, `capacity_1000`, `ai`). The wedding list's `entitlements` names `premium_templates` alone, the guest limit's 402 drops its `entitlement` field, and the portal reads a wedding listed with no tier as Ivory.

## 0.63.6

### Patch Changes

- 588f6fe: Nothing changes on screen. Cire now sends and reads only your wedding's month,
  and no longer passes an exact date beside it.

  For developers: `@cire/db` stops declaring `weddings.wedding_date`; the column
  and its triggers stay in the database.

## 0.63.5

### Patch Changes

- e4a2fc0: RSVPs take dietary needs only under the consent wording the invite and the portal show now. `POST /api/rsvp` answers 422 to dietary needs sent with an older `consentVersion`, or none, and with an older attestation for a plus-one; the organiser's save answers 422 `dietary_attestation_outdated`. A yes or a no with no dietary needs still needs no version. Replies already stored under an older wording keep it, and their dietary needs still show.

  - `@cire/api`: `dietary_consent_outdated` and the `consent_outdated` reason of `cire.rsvp.blocked` are gone. A member's dietary needs under an older version answer `consent_required`, and under none `plus_one_dietary_unavailable`, the code whose words on an older page ask for a reload.
  - `@cire/api`: a consent record goes with the last thing it covers. A yes or a maybe that leaves no dietary need, and no answer the record covers, clears it, as a no does, on the guest's save and the organiser's.
  - `@cire/invites`: a save refused with `consent_required` says "Your reply couldn't be saved. Please reload the page and try again."
  - `@cire/dietary`: the four dietary-only wordings are gone. What each one said is kept in the data map.
  - `@cire/db`: the dev seed's organiser reply names the current attestation.

## 0.63.4

### Patch Changes

- 4790f2a: Drop the `email_confirmations` table and the `guests.email_confirm_after` column, which nothing has read or written since guest emails stopped waiting for a confirmation.
- 4790f2a: Drop `tasks.assigned_host_id` and its index, which nothing has used since a task could have several holders. The organiser portal no longer reads the old one-assignee task shape.

## 0.63.3

### Patch Changes

- da357f4: The migration history guard keeps the long-lived chain, with or without the `migrations:rewrite` label. A `.sql` file in `migrations-archive/long-lived/` is not edited, deleted or renamed, and gets in only as a move out of `migrations/` under the same name, byte for byte and mode 100644, which needs the label. A `.sql` file in `migrations/`, other than `0001_initial.sql`, is deleted or renamed only when `long-lived/` holds it under the same name.

## 0.63.2

### Patch Changes

- 82cb68f: A reply shows "linked Musubi" under "Answered by" only while the guest who sent it still has a Musubi account linked. A one-off update takes the mark off earlier replies whose sender has since unlinked or deleted their account. Removing a guest from your guest list now also clears the stored mark on the replies they sent for others; your replies list already showed none there. The replies themselves do not change.

## 0.63.1

### Patch Changes

- 1c4bf32: A household that comes back when a change is reverted keeps its invite code where one is kept, and stays deactivated if it was; otherwise it gets a new code. A change of every invite's code style is refused while another change to the wedding is being saved. The preview of an upload says how many households will use the invite codes in the file.

## 0.63.0

### Minor Changes

- 29f3a9b: A guest who saves their email address on a wedding invitation now gets an email at it, usually within minutes, and the page says that it is coming. An address that was unsubscribed gets the request to confirm instead, at most once a day. An email that Resend does not take waits and goes later, for up to 72 hours, and the operator is told through Cloudflare the first time a day that guest email fails for a reason.

  Every guest email now counts against the day's limits: 1,000 from one host, 5 to one mailbox over every wedding, and 2 from one host to one mailbox. Emails that follow a guest's own save count on the wedding and its creator instead of a host, and take at most 3 of a mailbox's 5. A mailbox is counted without its `+tag` at every domain. On a deployed tier the sample wedding sends no email of this kind, and a Resend key sends guest email alone: every other cire-api email also needs `CIRE_OTHER_EMAIL_ENABLED`.

## 0.62.5

### Patch Changes

- f5a355c: Listing a vendor and sending its invite again share four limits per UTC day, counted in the database: 3 invites to one mailbox, 2 from one organiser to one mailbox, 20 from one organiser and 20 for one wedding. Past any of them, both routes answer 429 `invite_day_limit`, and My vendors says to try again tomorrow. Both routes take only a valid email address and store it trimmed and in lower case. The claim email opens "Hi," and shows nothing an organiser typed. Both routes need `CIRE_OWNER_NOTICE_MARK_SECRET`, which every deployed tier holds.

## 0.62.4

### Patch Changes

- 7106eb0: The stop link in the daily RSVP summary email works until its recipient turns the summary off and on again. `host_rsvp_notices.digest_generation` goes up each time the summary is turned back on, and each link is signed with it and with the recipient's seat on the wedding, so it stops nothing for a seat given later. A `v1` link holds neither: it reads as generation 0 of whichever seat the person holds. A link says "Done" only when it turned a summary off; when there was none to turn off it says so, on one page. Links do not expire.

## 0.62.3

### Patch Changes

- a69a316: A gift whose dispute the couple won stays received when Stripe delivers the dispute's opening late or twice. The gift records when the newest dispute they won was opened, in `won_dispute_created_at`. A gift held by a bank's inquiry is received again once the inquiry closes, and a refund is recorded when it is made while a gift is held, or as the dispute opens or closes in the couple's favour; a lost dispute already ends the gift refunded.

## 0.62.2

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0

## 0.62.1

### Patch Changes

- f827515: Squash the cire D1 chain into a fresh baseline. The 18 migrations after the baseline of 2026-12-18 move to `migrations-archive/long-lived/` under the same names and bytes, so dev and production take no extra write. `migrations/0001_initial.sql` now builds the whole schema in 210 schema writes, one per table, index and trigger, against 245 before; the cost line stays at 250. A local database built from the old chain still migrates once it holds every moved file (`CHAIN_STARTS` gains `20261218011039_seating_floor.sql`). The tests that replay a moved migration now read the long-lived chain.

## 0.62.0

### Minor Changes

- 55103a1: cire-api is bound to the Musubi AI Worker on dev. It can run a feature through it, ends what a host lends a wedding when their seat goes, and has a purged wedding forgotten, from a queue it sends until the Worker answers: 200 rows a call and at most 1,000 a daily run. `CireAi.endAccess` ends up to 200 loans and forgets up to 200 weddings in one call, in place of `endLoans` and `forgetGroup`. An operator's route, on dev and local alone, sends one probe. A host's removal of their Cire data takes at most 6 owner seats a call, always whole weddings, and answers `not_finished` until the rest are gone. An account's erasure takes at most two owned weddings a call where the Worker is expected, and three elsewhere.

## 0.61.0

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

## 0.60.0

### Minor Changes

- 951d5ec: A Cire event can hold the city it is in and that city's country (`place` on each event, `City` and `Country` in the events sheet and the event exports), both or neither. The host finds the city by typing in the event's form, from a list the portal serves itself; a new event takes the city's time zone, and a saved one keeps its own. Guests are not sent either.

  `@cire/places` gains the country names both the API and the portal read, and a list of towns with its search. `@cire/ui`'s `Combobox` gains `chosenOnly`, which takes only a value the caller's `meantBy` names. It also tells `onChange` how the value changed, and draws no panel when it has no row and `empty` is blank.

## 0.59.1

### Patch Changes

- 30e5a16: A checklist task's `status` can only be stored as `open` or `done`: two triggers on `tasks` refuse any other value.

## 0.59.0

### Minor Changes

- c9d6fcc: A Cire wedding can hold the country its couple are based in (`country` on `PUT …/settings`, an ISO 3166 code or null), checked with the currency against the one list in the new `@cire/places`, and `PUT …/settings` refuses a new month that is already over (`wedding_month_in_past`); a new wedding starts in setup at its partner page, with a country page before the month.

## 0.58.1

### Patch Changes

- 0bb1d1e: Hold every wedding, host, household, guest, event and invite time as an exact moment (`Temporal.Instant`), and move the last `Date` calls in `cire/api` and `cire/db` to Temporal. What a row stores does not change.

## 0.58.0

### Minor Changes

- 5d624f4: Anyone in a vendor's organisation can read a couple's enquiry, answer it and send a quote under their own name; only its admins can claim a listing or change it. An enquiry to a listing an organisation owns opens a conversation as it is sent, unless the organisation's plan sends enquiries by email. One the messaging service does not take is kept for a daily run to deliver.

  While a couple's first message waits, a line stands in place of the reply box: it says that we have emailed the message and they can write again once the vendor joins, when an email to an unclaimed listing went, and otherwise that the message has not reached the vendor yet. A vendor reads when an enquiry is still opening or goes out by email. The couple see the name of whoever writes for the vendor, and colleagues see each other's names; someone on the reader's own side with no name shows as "Your co-host" or "A colleague".

  A message sent again after a failure is kept once, and a quote replaces only the price its sender had seen. A message holds up to 8,000 characters. When the person who started a conversation deletes their account before anyone else has written in it, both sides see that it has ended.

  The claim page says what failed when a claim does not go through or the invite cannot be opened, and keeps the invite so it can be tried again. The email about a new enquiry to a listing an organisation owns links to the vendor's Enquiries page. The hosts' and vendors' privacy notices say who at a vendor sees and answers an enquiry.

## 0.57.4

### Patch Changes

- 8bdc74e: The migration-flow test gives the migration generator its clock through a new `--now` flag instead of waiting a second between runs. A run without the flag names files as before.

## 0.57.3

### Patch Changes

- 3f0b660: A reply of not coming now holds no dietary requirement, whoever records it. The API names what a host's reply would delete and refuses it until the host has confirmed each kind over the reply they were shown, and refuses any reply saved over one that has changed since it was opened. Hosts' forms can read one reply at a time: the event's questions, the answers they may see and the kinds they may not. A migration clears the dietary requirements, and the consent record nothing else stands on, from replies already declined. The guest privacy notice says so, and says that answers behind a maybe show again once the reply is a yes.

  Hosts can write the couple's questions in the portal. Guests → Questions lists what each event asks, and an owner or editor of a Gold wedding adds, rewords, orders, retires and deletes the questions and their choices there. The form that records a reply asks them too: a host enters a guest's meal, answers and dietary requirements under one confirmation that the guest agreed, and is told what a no would delete before it is saved. The RSVPs table leaves out the dietary requirements of a guest who has declined, in its rows and its search.

  The warning on a guest list or schedule change now counts every household answer the change deletes, those left with nobody coming or no consent behind them included. The landing page's demo RSVP wraps its dietary pills on a phone, as the real form does, and `DietaryPresets` takes `wrap` as a yes or no.

  When a host adds dietary requirements, a meal or an answer to a reply that holds the guest's or household's own consent, both records are now kept: theirs stays as they made it, and the host's confirmation is stored beside it with its version, time and OSN profile id. The guest's or household's next tick covers everything and removes the host's. Until then their consent box opens unticked, and the couple sees the reply as entered by a host.

  A host's no, or a plus-one's maybe, is refused when something it would delete arrives while it is being saved, whether or not the save names the reply it was made over. The API sends no dietary requirement for a declined reply, and a daily run clears any still stored. The Questions page says that a choice is taken, and beside a choice it counts only the answers the couple may read.

  The buttons on Guests → Edit, and the count on Guests → Households, keep clear of the page's tabs at every window width.

## 0.57.2

### Patch Changes

- a1cdb34: The vendor, enquiry, claim, session, account link and guest email tables hold their times as `Temporal.Instant`, through the `instant` column. A stored time keeps its value, and so do the answers, links and exports made from it.

  - A household's or an organiser's session, and a vendor claim link's preview, count a stored expiry that cannot be read as expired.
  - These columns take a `Temporal.Instant` or null, and throw for anything else.
  - A slow hand-off to Zap that fails after its claim ran out leaves the next attempt's claim and chat alone.
  - An owed vendor email stays owed when the listing gains an address while the daily sweep runs.

## 0.57.1

### Patch Changes

- 96a51d7: The dev seed's sample wedding is in November 2027. The seed now also moves the dates of a database that already holds the sample wedding, and leaves any date a tester changed.

## 0.57.0

### Minor Changes

- cd7c0ab: A budget line can be linked to one of the wedding's vendors. My vendors shows each vendor's lines with the Budget's own quote, actual and payments, and the Budget names each line's vendor. A line can be linked or unlinked from either side, and My vendors or an enquiry can add one. Deleting the vendor leaves the line and its payments.

  Adding a vendor to the budget makes one line however often it is pressed, from an enquiry or from My vendors. A further line needs its own name and starts with no quote. When an unlinked line in the vendor's category is already there, the portal asks whether it is theirs before it makes another.

  When a vendor's quote and their line's differ, both are shown, and the line takes the vendor's only when the couple press the button that says so.

  Marking a vendor as Booked offers the starter checklist's booking tasks that are still open, none of them ticked.

  The owner's budget download has a Vendor column.

## 0.56.0

### Minor Changes

- c2b3ae5: A couple can send a vendor the facts they need with an enquiry: the dates of any of their events, the events' names, the area and a guest number. Nothing is chosen for them, and the composer shows exactly what the vendor will get before Send. The vendor reads it in the inbox row, on the enquiry and in the enquiry email, as it was when it was sent; a detail left out is not mentioned. The portal never adds an event's venue, address or map link, and stops one typed as the area. A send that finds a co-host has already written to that vendor now says so. The enquiry records which wording the couple saw when they chose to send an event's name. Both privacy notices say what an enquiry sends.

## 0.55.3

### Patch Changes

- 30b61f5: The seating, RSVP, guest question, task, budget and FAQ tables hold their times as `Temporal.Instant`, through the `instant` column. A stored time keeps its value, and so do the answers and exports made from it.

  - A stored time that cannot be read counts as 1970, so one bad row leaves the rest of the budget and task exports whole.
  - These columns take a `Temporal.Instant` or null, and throw for anything else.

## 0.55.2

### Patch Changes

- d5ea041: A household code an owner replaced stays replaced after a restore of the database. `families.code_changed_at` holds when a code was last replaced; a new code for one household, and a re-mint, each leave a record outside the database once written, or when the write failed. The replay after a restore gives a household whose restored code is older than its record a new code, shown as not yet sent, and moves the wedding to the re-mint's style. One profile can give households new codes 10 times a minute in each Worker instance. A sign-in, a "sent" mark, an "opened" mark and a new code each take effect only on the code they were made for, and the later of two re-mints decides every household's code and the wedding's style. Copying a household's message in the portal says so when that household has a new code, and shows the new one. Removes the unused script that re-minted legacy codes. The database refuses a code style or a household kind outside the values cire writes.

## 0.55.1

### Patch Changes

- aa7498f: The registry, gift, payout, upgrade and unlock code tables hold their times as `Temporal.Instant`, through a new `instant` column type in `@cire/db/instant`. A stored time keeps its value, and so do the answers and exports made from it.

  - A stored time that cannot be read counts as 1970, so one bad row leaves the rest of the gift export whole. So does a Stripe event's time that cannot be read.
  - An `instant` column takes a `Temporal.Instant` or null, and throws for anything else.
  - A lost Stripe dispute refunds its gift even when the notice that opened the dispute arrives at the same moment.
  - Marking a failed contribution as thanked answers 404, as hiding its note does.

## 0.55.0

### Minor Changes

- 3c45f58: A wedding has a month in place of a date. In Settings the couple choose a month and a year, or leave it "Not decided".

  The starter checklist's due dates count from the first event in or after that month, or from the month's 1st until there is one. With no month they count from the first event of any kind. Saving the month, or adding, moving or removing an event, moves the open tasks whose dates the couple have not set. When this ships, the dates already on such tasks move once to match.

  The Overview and the rail's wedding card count down to the next event of any kind and name it. With no event ahead they show the month. A wedding with neither shows "No month yet", and an owner gets a way to set it. An event's name in Arabic or Hebrew reads from its own side in both places.

  For API callers: `GET` and `PUT …/settings` carry `weddingMonth` (`YYYY-MM`, or null for not decided), and the starter preview answers `countsFrom`, the day its dates count from. `weddingDate` is still answered and accepted for now: settings answer it as the month's 1st, a save that sends it alone sets the month it falls in, and the preview answers it with the value of `countsFrom`. The settings file in a wedding's download has the row "Wedding month" in place of "Wedding date".

  New for owners: `PUT /api/organiser/weddings/:weddingId/onboarding` saves how far a couple is through setup, and `GET /api/organiser/weddings` answers `setup` for a wedding in setup. No page uses either yet.

## 0.54.0

### Minor Changes

- 4795c74: Rename Cire invitation designs to frames across the catalog, database, API, guest site, host portal, landing page and E2E flows, and add the free Atelier frame alongside Classic and Gala.

## 0.53.0

### Minor Changes

- d806f5a: Vendors mark the days they are available, tentative, booked or blocked on a calendar in the vendor portal, and couples see in the directory whether each vendor is free for each of their events. Opening a listing shows the vendor's calendar with the couple's event days marked. Booked and blocked days both reach a couple as Unavailable.

## 0.52.0

### Minor Changes

- 9855965: Seating: arrange the room on the floor. Editors switch the floor to Arrange room to drag, nudge and turn tables and features, add tables (several round tables at once), a dance floor, stage, bar or doors, resize the room, and undo or redo each layout change. Arrange room is offered on any device with a fine pointer or a screen wider than a phone's, whatever the zoom. Several tables arrive in one request and leave in one on undo. Spacing problems show as outlines on the floor and in every status line, the daily arranging limit gets its own words without a reload, and deleting a table asks first in a dialog and keeps a table someone sat at meanwhile. The API gains an all-or-nothing layout batch, feature routes, shaped and placed table creation, bulk table create and empty-table delete routes, an `ifEmpty` table delete, a per-user layout limiter, and a per-wedding daily budget of 20,000 D1 rows for room arranging, refused 409 `layout_budget`. `@cire/db` adds the `seating_layout_budget` table (migration `20261220154621_seating_layout_budget.sql`). `@cire/vendor` takes the same `--lift-ink` and `--floor-flag` tokens, so its ramps stay identical to the host portal's.

## 0.51.0

### Minor Changes

- f0ef9f2: Cire seating gives every seated guest a chair. One migration adds the room's shape and size to plans, kind, place, rotation and side split to tables, a chair to each seat and a table of room features, with triggers that hold one guest to a chair. Seating takes the lowest free chair or the one named; a capacity change renumbers the chairs and, once the host confirms, sends the guests past it back to Not seated. Both seating CSVs gain a Seat column, the portal and print sheet show "Seat N", and a copied plan keeps its chairs, layout and features.

## 0.50.4

### Patch Changes

- 4d06c65: Squash the cire D1 chain into a fresh baseline. The nine migrations after the November baseline move to `migrations-archive/long-lived/` under the same names and bytes, so dev and production take no extra write. `migrations/0001_initial.sql` now builds the whole schema in 182 schema writes, one per table, index and trigger. The cost line rises from 200 to 250 schema writes, 50 above the new baseline. A local database built from the old chain still migrates (`CHAIN_STARTS` gains `20261119132712_registry_retired_accounts.sql`). Three data-migration tests now replay the long-lived chain.

## 0.50.3

### Patch Changes

- b7e26d6: Retire Cire's own Stripe path for wedding upgrades; the billing Worker sells and settles every one. cire-api no longer mounts `POST /api/stripe/platform-webhook` whatever it holds, and `createApp` loses the `stripePlatformWebhookSecret` and `requireDistinctStripeSecrets` options and the `platform webhook not mounted: …` log. The daily cron no longer reconciles upgrades on Cire's own Stripe account and runs 13 sweeps with or without a Stripe key. The old upgrade service, its price catalogue (`upgrade-catalogue.ts`, `PURCHASABLE_TIERS`) and the six Stripe calls only it made go; the session body takes its tiers from `PAID_TIERS`. An upgrade start that finds an open purchase on Cire's own Stripe account answers 409 `processing` and logs `upgrade start held by a purchase on Cire's own Stripe account` at error, rather than closing it; the daily `upgrade refunds waiting for a person` count also counts such a refund still `refunding`. `cire.upgrade.purchase.settled` loses the `unpaid` and `failed` outcomes.

  `@cire/db` gives both `billing_shape` columns an app-side default of `billing_worker`; the SQL default and the CHECK are unchanged, so there is no migration. `@shared/infra` drops `STRIPE_PLATFORM_WEBHOOK_SECRET` from dev cire-api's secrets (production still forbids it) and `stripe_platform_webhook_url` from `dev-hosts`. `@cire/infra` and `@tools/e2e` stop setting the secret. `@cire/host` and `@cire/landing` change comments only.

## 0.50.2

### Patch Changes

- cf13059: The first guest email a wedding sends to an address is the email itself: no address is asked to confirm before it.

  An unsubscribe from an email to an address deletes the address from every guest of that wedding who has it, and keeps only its hash. At Gmail it also takes the same address spelled with dots or a `+tag`, and at Outlook.com, Hotmail, Live.com, Fastmail and Proton the same with a `+tag`; anywhere else, only that exact address. `guestMailbox` in `@cire/guest-email` folds spellings at those providers alone, for the unsubscribe and for the limits on asking. Whoever adds the address again, the next thing it gets is an email that asks it to confirm, and nothing else until someone who reads that mailbox does. The invitation tells the guest that the address was unsubscribed and has to be confirmed, and the guest list, the guest editor and the spreadsheet import tell the hosts. A linked musubi account that keeps that address stops too, and the hosts are told nothing of it: the guest reads as linked, and gets nothing while the link stands.

  An unsubscribe from an email to a linked musubi account deletes the address cire keeps from the account and stops every email about the wedding to that guest. It takes no address off the guest list, and the address the email went to gets nothing but a request to confirm, wherever it is. Signing in to cire does not start the emails again. Another address on the guest's invitation stays there and gets nothing until someone gives it again and it is confirmed; another guest who has it keeps their emails. The hosts are told that the guest stopped their emails, on the account's own guests alone, and never see the account's address: a host who finds it on a guest, or types it on one, gets no warning, and a preview and a send read for that guest as for any address. A send reads `linked_account` for a guest mailed at a linked account, whatever holds that address.

  A confirmation lifts the stop of a guest's own address, made from an email to their linked account, only when it was asked for that guest. A guest's cap on opt-outs counts no row kept for a stopped link. A send reads each guest's suppression rows once, and the host guest list returns one row per guest.

  Hosts cannot remove the link between a guest and their musubi account (`DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link` is gone). The guest still can.

  Nothing reads or writes `guests.email_confirm_after` or the `email_confirmations` table, and a later release drops them.

## 0.50.1

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.

## 0.50.0

### Minor Changes

- 99ff893: Cire settles a wedding upgrade the billing Worker holds the payment for. On dev, cire-api consumes the Worker's purchase changes and grants the tier, or claims the refund, and tells the Worker what it recorded. Each purchase and refund record says who holds its payment. A daily count logs the refunded upgrades whose wedding still holds the tier, so a person can lower it. The billing package and Worker answer the Checkout session's id when a purchase starts, and list the products on sale with their prices; one whose price names no amount is listed as not available. Nothing starts a purchase through the Worker yet.

## 0.49.2

### Patch Changes

- e8692e1: The RSVP form asks the couple's questions and the meal. Each guest who is coming answers for themself, the household answers its own questions once, and nothing is required. One tick covers the dietary requirements, meal choices and answers of everyone it names, and it unticks when someone new joins them, or when something new is given over an earlier agreement. A guest can clear any answer, and a no removes that guest's answers and says so first; the guest privacy notice says the same. A save sends only what was changed on the form. When another phone changed a reply or an answer meanwhile, the form stays open and says whose and what. The dietary pills wrap into rows at every width, phones included and in the read-only form too, instead of scrolling sideways.

## 0.49.1

### Patch Changes

- 152114f: Changing a Musubi account's email now reaches cire: osn-api asks cire-api to end the account's cire sessions and drop the old address from its guest links, and the next cire sign-in stores the new one. The change also deletes the account's OIDC authorization codes in flight, as signing out everywhere else does.

  A retry of an email change whose change is already stored is answered with the new address at every step that could refuse it, and asks cire again.

  Deleting one profile of an account ends that profile's cire sessions too, with `profile_deleted` as the `trigger` of `osn.auth.cire_session.revocations`, and so does a replay of osn-api's deletion records that deletes the profile again. The profile's guest links go to the profile the account last signed in to cire with and keep their address.

  Every request that ends cire sessions is sent up to twice more when cire fails, times out or answers 5xx, and `osn.auth.cire_session.revocations` counts each profile's last answer, with `email_changed` a new `trigger`. The tries of one request carry one random `requestId`, and cire acts on one of them alone, so a cire sign-in made in between stands. A run, its profile lookup included, stops after 25 seconds and counts one `timeout`.

  Neither a revoke nor a sign-in writes a guest link that already holds the address it would leave there.

  A cire sign-in must begin after its profile's last revoke. cire keeps the latest time it was asked, whatever order the requests arrive in, for an hour, and a sign-in that came back to cire by then makes no session and stores no address; `cire.organiser_session.created` counts it as `revoked`.

## 0.49.0

### Minor Changes

- 6437210: A replay of the deletion records after a restore can now hold a soft-deleted wedding from the daily purge, in the new `wedding_replay_holds` table.

## 0.48.0

### Minor Changes

- 29ffbe2: Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. The log row is the claim on an email, so two sends at once mail nobody twice and a send cut off leaves nothing unlogged. Confirmation emails are limited per mailbox in each wedding and, each day, per mailbox over every wedding, per host profile, and per host profile and mailbox. A send tells the host that an address was asked to confirm, never what came of it; the log keeps that. The emails show the wedding's name only when it is a plain name.

  A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. A stop made there covers every seat of that account in the wedding, and stays with the seat when the guest unlinks. When a host takes the link off, or a linked guest is deleted and added again, the guest's own address is confirmed afresh before any other email. So is an address a linked guest had earlier, unless another guest still has it. `POST /api/account/link` links only the guest the account names, or on a confirmation (422 `other_guest_matches` or `confirmation_required`, then `confirmedGuestId`), and a new host route, `DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`, takes an account off a seat.

  Adds the `guest_comms_log`, `email_confirmations` and `email_confirmation_asks` tables, `guests.email_confirm_after`, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, an index on `owner_notice_budget.day`, and the optional `CIRE_GUEST_LINK_SECRET`. `@shared/osn-auth-client` reads `email_verified` and gives a relying party only a proven address. osn-api's session revoke to cire names the account as well as the profile. The guest and host privacy notices name Resend and say how guest email works.

  On the invitation, the musubi link box asks "Are you {guest}?" when the account's name is another guest's or nobody's, and switches the household to the guest it suggests on a yes. The "Wedding emails" box says when emails to the address are stopped, with "Start emails again", and when they go to the linked account instead. The API tells it with `member.delivery` on the claim, restore and member-choice answers, and `delivery` on a saved address and an unlink. The unsubscribe and confirm links each have their own pages, the limit included, and share a shell with the reply digest's stop page. The guest privacy notice has a section on emails about the wedding, every email document says its language, and paragraphs on the legal pages stand apart.

  A guest's email address may not start or end with a dot, or hold two together, in the part before the `@`, with or without a `+tag`. The invitation, the guest editor and a sheet refuse one; an address already stored stays as it is, and the guest editor checks only one the organiser changed.

## 0.47.0

### Minor Changes

- cf828a6: The API lets a couple on Gold ask guests their own questions with the RSVP, per event: a meal choice, a pick from a list, a yes or no, or free text. Guests answer through the claim and RSVP routes, for themselves, the household and a plus-one, and an organiser can record answers for them. An answer is stored only under a consent wording that names it, and shows only while its reply attends under that consent. A household sees its own answers whether or not a question is still asked, and can clear them at any tier. Co-hosts read the answers with meal counts; owners download `rsvp-answers.csv`, `catering.csv` and `catering-totals.csv`, and find them in the wedding download. `seating.csv` gains Meal, Dietary and Dietary Notes columns, and lists a plus-one straight after the guest who brought them; a line under its button on the seating chart says the file includes meals and dietary needs. Renaming a plus-one clears their answers with their dietary needs, the yearly guest-data sweep deletes answers, and `grant-tier.ts --lower` refuses a wedding that holds answers unless told `--allow-answers`. The RSVP routes read at most 256 KB of a body and the question routes 32 KB, and answer 413 past that. The database holds a reply's status and consent source to their known values. The logger redacts free-text answers. No screen asks a question yet. The invite's dietary consent wording is unchanged and comes from `@cire/dietary`; the RSVP sheet's Save draws with the shared button, so it presses as Cancel beside it does.

## 0.46.2

### Patch Changes

- 4924f5b: Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.

## 0.46.1

### Patch Changes

- 7434743: Delete prose comments, as `landmines-style/no-comments` requires. One-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and the `@license` header stay. No code changes.

## 0.46.0

### Minor Changes

- a83dff2: cire-api asks the billing Worker about vendor organisations over the `BILLING` service binding, which the cire stack declares on dev and investigation stages only. With `VENDOR_BILLING_CHECKOUT_ENABLED` on, `GET /api/vendor/orgs/:orgId/billing` answers an organisation's billing state and plans to any member, and `POST …/billing/checkout` and `…/billing/portal` answer a Stripe URL to an admin. The currency must be exactly `AUD` or `INR`, the return URLs come from the vendor portal's origin, and a Worker refusal keeps its own code. `VENDOR_BILLING_INR_ENABLED` lists INR prices.

  With `VENDOR_BILLING_ENFORCED` on, an enquiry to a listing whose organisation does not hold `vendor_pro` is sent as an email, with the couple's address and Reply going to them, and no thread in Cire; `vendor_enquiries` gains `routing` (`thread` or `email`) for it. When billing cannot answer, after a second try inside the first call's 3 seconds, the enquiry opens as for a subscriber. Opening an email enquiry again once its organisation subscribes turns it into a thread. The daily hand-off asks the gate too, and sends a buffered enquiry to an organisation without `vendor_pro` as an email without the couple's address or a reply-to, asking the vendor to subscribe. The email path refuses with 409 `vendor_cannot_receive`, 503 `couple_email_unavailable` or 409 `couple_email_missing` before any write. Two opens of one listing at once answer the same enquiry. Dev turns the routes on and leaves the gate and INR off; production declares none of it.

  A refused email stays owed (`email_due_at`) and the daily run tries it again, up to five a run, least recently tried first; it is given up (`email_failed_at`) after five refused sends, or at once when its listing has no address. A retry carries the couple's address only for an email routed at open whose creator still holds a seat on the wedding. `vendor_enquiries` also gains `email_carries_address`, `emailed_at` (so an email is sent once), `email_attempts` and `handoff_until` (so one writer at a time hands an enquiry to Zap).

## 0.45.14

### Patch Changes

- a324a9a: Comments only. They now say that a guest may pay a gift in their own currency through Stripe's Adaptive Pricing, which cire does not turn off, and that the gift is still priced, settled and recorded in the wedding's currency, with no rate on the couple's side. No code path changes.

## 0.45.13

### Patch Changes

- 3615bbc: A guest who linked a seat with Musubi can remove every link between their account and Cire's guest seats, and keep their Musubi account. "Remove my Cire data" in the organiser portal gains a guest part, drawn above the host part when the account has links: it lists each wedding by name with the number of its seats linked, sends the person to Musubi to confirm with the same `cire_app_delete` request the host removal uses, and on their return removes the links alone. Their replies, the household's names and notes, any wedding they host and their organiser sessions stay.

  Two routes on cire-api, behind `osnAuth` and the host removal's per-user limiter: `POST /api/organiser/account/guest-removal/preview` (wedding names and seat counts: the signed-in profile's links before confirmation, every profile's after) and `DELETE /api/organiser/account/guest-links` (403 `confirmation_required`, 503 when osn-api is unreachable or the deletion record cannot be written, 200 `{ removedLinks, clearedReplies }`). A removal that finds links writes a `guest_links_removed` deletion record first, ids only, and discards it when another request removed the links first; the guest removal spends the confirmation, so the host part asks again.

  Every path that deletes a link now clears `submitted_via_link` on the replies its seat sent, in the same batch: this removal, the unlink on the invite, and an account deletion's erasure (its account batch is 22 statements). The invite's unlink removes only the link its check matched, and writes nothing for a seat it found unlinked. A new index, `guest_account_links_profile_idx` on `osn_profile_id` (migration `20261204172104_guest_account_links_profile_idx`), lets every statement that finds an account's links by account or profile read them by index. New counter `cire.guest_removal.requests{result}`; spans `cire.guest_removal.preview`, `cire.guest_removal.remove`, `cire.account_removal.guest_plan` and `cire.accountLink.removeForAccount`.

## 0.45.12

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.45.11

### Patch Changes

- cire's session probe and the invite's account-link box ask osn-api for the signed-in profile's handle, name and photo again once the organiser session's stored ones are five minutes old (`organiser_sessions.profile_checked_at`, a new nullable column). The profile-display lookup aborts its request on a timeout.

## 0.45.10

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

## 0.45.9

### Patch Changes

- Couples can keep several seating plans for an event, copy one to try an idea, and choose which one is in use

  - **Plans in the portal** (`@cire/host`): a plan picker sits under the event picker in the Seating module. An editor can duplicate the plan on screen (its tables, their order and every seat), start a blank plan, rename a plan, put another plan in use and delete a plan that is not in use; changing one plan changes no other. Each plan lists, in a "Needs review" notice, the guests seated who declined, the guests seated whose invitation was withdrawn and the guests who said yes with no seat; a reply never moves a seat. The print sheet names the plan. A copy past the wedding's daily copy ceiling says so. A chart from an API before plans, or for an event with no plan yet, is read and written through the event's own addresses.
  - **Taking seating back below Gold** (`@cire/api`, `@cire/host`): `GET …/seating.csv?plans=all` prints every plan, the same file as the whole-wedding archive's `seating-plans.csv`, up to 4,000 rows; that file now puts every event's plan in use first, so a cut drops plans not in use. The locked Seating card offers it, counts its rows (every plan's seats, and each table nobody sits at) and says when the file holds fewer. The venue download in the module still prints only each event's plan in use.
  - **E2E seed** (`@cire/api`): `CIRE_E2E_ORGANISER=1` adds `wed_e2e_seating_locked`, a wedding on Ivory that kept two seating plans.
  - **Dev seed** (`@cire/db`): the sample wedding's Reception gets a second seating plan, "Long table", with Ada, Bo and Eli at one table.

## 0.45.8

### Patch Changes

- A vendor's quote in the enquiry chat message and the `enquiry-quote` email prints with the wedding currency's own minor unit: ¥50,000 for a yen quote of 50,000 minor units, where it printed ¥500, and `KWD 1.500` for 1,500 fils, where it printed `KWD 15.000`. Two-decimal currencies print as before. In `@cire/db`, the comment on `weddings.budget_total_minor` says a minor unit is not always a hundredth.

## 0.45.7

### Patch Changes

- An owner can retire a wedding's Stripe account: `POST /api/organiser/weddings/:weddingId/registry/stripe/retire`, body `{ handTo }`. The holder hands money gifts to another owner or disconnects; any other owner may replace the account, whether or not its holder still holds an owner seat. One D1 batch records the account in the new `registry_retired_accounts` table and clears it from the settings row, each statement guarded on the account and generation the route read, on the caller owning the live wedding, and on the hand-over target being an owner named by the holder; refusals are 403 `forbidden`, 409 `stripe_account_changed` (with the settings) and 409 `handover_not_owner`. Nothing at Stripe changes, and guests cannot give money until an owner connects the next account. The route sits behind the owner gate and the per-organiser limiter, on every tier and every deployment. Every owner is mailed (`registry-payout-retired`), from a retire budget of the wedding's own; an owner the actor seated in the last day is not, unless they are the replaced holder, whose copy is sent outside the budget. Owners' settings and the refresh carry `payoutHolderAbsent` (null to editors and viewers); `GET /hosts` marks the holder's owner seat `payoutHolder: true` for owners; the gift log marks a gift paid into an earlier account. The OAuth hand-back and the purge count an unreleased retired account as held; the purge hands back its wedding's retired Standard accounts, at most two a purge; Stripe's deauthorization releases retired rows connected before it; the unmatched-refund log reads a retired row's type.

## 0.45.6

### Patch Changes

- An account's erasure now answers, as one kept item, the deleted weddings of the person's that the daily purge still holds (a gift disputed, or a purchase or gift pending under 14 days, or a change still writing): "A deleted wedding you owned, kept until a payment or gift for it settles, then erased in Cire's daily clean-up." (or "<n> deleted weddings …"), with `erasedOn` and `requestUrl` null. The soft delete names the profile whose owner seat went as the wedding's deleter; the call that finishes counts the held ones and clears the deleter with every other column that names the person, only once no owner seat of theirs is left. The purge's `wedding purged` log names a wedding's deleter only while they hold a seat on it. "Remove my Cire data" clears the deleter the same way and counts nothing. Limits: a repeat call after osn-api lost cire's done answer reports nothing kept; a wedding someone else deleted and then left to the person alone is not counted, nor is one an earlier "Remove my Cire data" deleted. `@cire/db`: the schema's comment on `deleted_by_osn_profile_id` says so. The clean-up batch of the `account` scope makes 22 D1 statements.

## 0.45.5

### Patch Changes

- Squash the cire D1 migration chain into a new baseline,
  `cire/db/migrations/0001_initial.sql`, generated by
  `scripts/cire-db-baseline.ts`. A new database builds the whole schema in one
  migration of 150 schema statements instead of replaying 200; the D1 cost line
  stays at 200.

  The 26 files the squash moved, the October baseline among them, live in
  `cire/db/migrations-archive/long-lived/` with their names and bytes unchanged.
  Dev's and production's ledgers recorded each by name and hash, so the cire
  stack hands both databases that chain as written (`CIRE_DB_LONG_LIVED_MIGRATIONS`,
  `CIRE_DB_PRODUCTION_MIGRATIONS`): the release that ships the squash writes
  nothing to either, and needs no production step first. An investigation stage
  gets the baseline. One whose database was built before the squash is refused
  before any write; delete that database in the dev account and deploy the
  stage again.

  `db:push` accepts a local database built from the October baseline that holds
  every long-lived migration, and refuses one that lags, as before.

## 0.45.4

### Patch Changes

- A money gift keeps the Stripe account it was paid into. `registry_contributions` gains `stripe_account_id` and `stripe_account_type`, back-filled from the wedding's settings row for gifts that have a Checkout session and were made after its last deauthorization and not before its current account was connected, and filled by a trigger for a gift a Worker from before the migration inserts. Gift events (settle, failure, refund, dispute) match a gift by its own recorded account, and fall back to the wedding's current account only for a gift with none; the Standard-account adoption rule reads the gift's own type. The contribute route records the account and type with the gift, hands back an open page only on the account the gate approved, and puts the account in the checkout idempotency key. `registry_settings` gains `stripe_account_generation`, raised by a trigger each time the account id is cleared; the account-create key becomes `cire-account-<weddingId>-<generation>`, and the attach writes only while the row still holds the generation the session route read, answering 409 `stripe_account_changed` otherwise.

## 0.45.3

### Patch Changes

- A wedding with households and no events has its guest data deleted three calendar years after the wedding was created, the bound a wedding with an event the sweep cannot date already has; until then it is kept and not counted. The sweep reaches such weddings in its one cohort query, which now reads each wedding joined to its events. A run that deletes weddings with no events logs how many at info, a count only; a wedding with no events whose creation time is not epoch seconds is kept and counted in the kept warning, whose text is now "kept weddings it cannot date". The guest, host and common privacy notices state the bound, and the hosts' notice says that removing every event from a wedding three years old deletes its guest information at the next daily run.

## 0.45.2

### Patch Changes

- A wedding with an event whose date the guest-data sweep cannot read has its guest data deleted three calendar years after the wedding was created, whatever its other events' dates; a wedding whose dates all read keeps the one-year rule. Each run logs how many weddings it deleted under this bound, a count only. The parting gift email says which rule applied and the day it counted from, the host portal's gift record names no period and links the hosts' notice, and the guest, host and common privacy notices state the new bound.

## 0.45.1

### Patch Changes

- Tests only: 20 test cases that another test in the repository already checks are gone from seven small cire packages. Each remaining cover was seen failing with the deleted case's behaviour broken. `@cire/landing`'s mutation run now completes: its Stryker-only Vitest config lets the sandbox read `@cire/ui`.

## 0.45.0

### Minor Changes

- Each automatic upgrade refund now has a record outside the wedding's cascade
  (`platform_refunds` in `@cire/db`: the purchase id, product, PaymentIntent,
  amount, reason, status, Stripe refund id and when the owners were mailed),
  written in the refund claim's batch. The purge no longer holds a deleted
  wedding for a refund cire owes: the daily reconciliation and `refund.failed`
  work from the record once the purchase row is gone. Once Stripe accepts a
  refund cire made, every owner of the wedding is emailed once (`upgrade-refund`),
  after the webhook has answered Stripe, on a daily refund budget of the
  wedding's own, and `owners_notified_at` is written only when the mail went out.
  The table's migration gives a record to any purchase already in a refund. The daily
  reconciliation works one queue, oldest first, across refunds and stale
  checkouts. The local cire-api resolves owners' addresses through osn-api when
  it has an ARC key and a local Resend, and the E2E stack now sells Gold: a flow
  buys it through a Stripe stand-in that serves Checkout and refunds, and a
  second checkout, on a wedding deleted while it was open, is refunded and its
  owners mailed.

## 0.44.4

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

## 0.44.3

### Patch Changes

- cire-api takes osn-api's account-deletion calls over ARC: `POST /internal/account-deletion-preview` (scope `account:deletion-preview`) and `POST /internal/account-deleted` (scope `account:erase`), each a token osn-api signed for audience `cire-api`, checked against osn-api's published keys before the body is read; cire-api holds no kid secret. The preview lists each live wedding a profile of the account alone owns as an action, `cire:wedding:<id>`, with one choice, `delete`, no default, and a link to the wedding's owners in the host portal; a wedding with another owner is not an action. The erasure removes the account's seats and their RSVP notice rows, soft-deleting in the same batch any wedding left with no owner, at most three owned weddings a call (503 `not_finished` while more remain); then it deletes the account's organiser sessions, guest account links, Stripe OAuth states and budget rows, deletes an enquiry it opened that never reached a chat, and clears every column that names a profile (`'deleted'` where the column cannot be NULL or sits beside a time that stays, `''` on the RSVP change log). It answers `kept: []`. The purge takes a deleted wedding with no owner seat at once, money holds still applying. `GET /hosts` lists no adder for a seat whose adder was erased. New counters `cire.account_deletion.previews`, `.erasures` and `.weddings`.

## 0.44.2

### Patch Changes

- The cire stack migrates the production `cire-db` with Alchemy: it declares the database with its migrations (the live chain, a refusing placeholder under each archived name production's ledger holds, and the file that freezes Wrangler's `d1_migrations`), and `migrate:production` deploys the database alone before each release's deploy. The live read counts the database's migration ledger, counts only. `cire/api/wrangler.toml`'s `[env.production]` D1 block names no `migrations_dir` and its top-level block a local-only id (`local:cire-db`), so Wrangler's migrator reaches no deployed database; local data moves to a new file, rebuilt with `bun run --cwd cire/db db:reset`. `cire/db` drops `db:migrate:prod`.

## 0.44.1

### Patch Changes

- The cire API, database package and stack run `effect` 4.1.2 (`@cire/infra`
  with `@effect/platform-bun` and `@effect/platform-node` 4.1.2), and the stack
  runs `alchemy` and `@alchemy.run/cloudflare` 2.0.0-beta.85. The cire stack's
  `plan:guard` reads beta.85's plan lines, and refuses a portal Worker giving up
  any host but its current spare host unless `unflip` names the site.

## 0.44.0

### Minor Changes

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

## 0.43.2

### Patch Changes

- `registry_contributions` refuses a `currency` that is not three characters long, and a `primary_currency` that is neither NULL nor three characters long. Migration `20261106023546_contribution_currency_check.sql` rebuilds the table to add the two CHECKs and copies every gift across unchanged; the test DDL in `cire/api/src/db/setup.ts` declares the same two.

## 0.43.1

### Patch Changes

- An owner can connect a Stripe account they already have to a wedding's gift registry, through Stripe Connect OAuth. The account question gains a third answer, "Connect a Stripe account you already have", which says that Stripe's fees come out of each gift at the account's own rates and that refunds and disputes are the couple's, in their own Stripe Dashboard. `POST …/registry/stripe/oauth` sends the owner to Stripe's authorize page with a state bound to them and the wedding. It is single-use, lasts 30 minutes and is kept only as its SHA-256 in the new `registry_stripe_oauth_states` table. `GET /api/organiser/stripe/oauth/callback` exchanges the code on the organiser session cookie, stores only the account id, and always answers a redirect to the portal with `?stripe_connect=<outcome>`.

  `registry_settings.stripe_account_type` (`express` or `standard`, NULL read as `express`) tells the two apart. A Standard account gets no onboarding link: `…/stripe/session` answers 409 `stripe_standard_account`, and the panel links its connector to their Stripe Dashboard. A completed Checkout Session on one settles only a gift that stored its id. Unmatched refunds and disputes on one are counted, not raised. An account another wedding names joins only under the reuse rules. An account cire connects and cannot use is handed back unless a wedding names it, and so is a purged wedding's. A deauthorization clears only rows that knew the account before Stripe's event.

  Off unless `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_SECRET_KEY` and `CIRE_API_ORIGIN` are all set. The E2E suite gains a Stripe stand-in and checks the connect in `cire-registry-money`.

## 0.43.0

### Minor Changes

- A couple can list a group gift — one item several households give money towards, which the couple buy themselves. Its target is soft: gifts may pass it, and nothing caps or refunds them. Guests see its name, picture and words and that it is a group gift, never its target, its total or who gave.

  - `@cire/api`: `POST /registry/items` takes `allowPartial: true` on a cash fund with a `targetMinor`, and refuses it on a gift to reserve or with no target with `400 invalid_item_fields`; an edit cannot clear a group gift's target. Every organiser read of an item carries `raised` — what a group gift has received, in the wedding's currency, and how many gifts — from the same statement as the wedding's total, and an edit learns it in its own `RETURNING`. The guest list marks a group gift `groupGift: true` among the funds. `cire.registry.item.write` counts `kind: group_gift`. The settle, fail and refund webhook writes carry the status they read in their `WHERE`, so two deliveries for one gift cannot put a received gift back to pending, close it as failed, or lower what was refunded. A settle or expiry that finds the gift already moved while attaching its session logs a warning that says so, kept apart from the error for a session another gift holds.
  - `@cire/db`: migration `20261105014325` adds two triggers that refuse `allow_partial` on anything but a cash fund with a target. The dev seed lists a group gift.
  - `@cire/host`: the gift list adds and edits group gifts. A group gift's row shows what has come in against its target, what is left, and whether the target is reached or passed; the gifts tab lists every group gift together. After the yearly sweep only the target shows. A group gift an older API saves as a plain fund is deleted at once. The settings tab names group gifts beside cash funds where it says why they do not count towards publishing, and where it says guests are offered none.
  - `@cire/invites`: the money panel marks a group gift and says the couple buy it with what comes in. A closed one is said in its own words.
  - `@tools/e2e`: the money wedding has a group gift past its target and one at it; the money flow reads both rows, adds a third through the form, edits its target, and finds all three on the gifts tab.

## 0.42.8

### Patch Changes

- An owner can give a second wedding the Stripe account they connected on another, so two weddings take their gifts through one account, and pressing "Connect an account" asks which account to use.

  - `@cire/db`: a partial index on `registry_settings.stripe_account_id` (migration `20261105010837_registry_stripe_account_idx`), for the webhook writes that update every wedding naming an account.
  - `@cire/api`: `GET …/registry/stripe/accounts` lists the accounts the caller connected on other weddings they own, by wedding name, with no account id or currency. `POST …/registry/stripe/reuse` takes a wedding id, never an account id, and gives this wedding that wedding's account in one statement, only when the caller is on record as its connector there and still owns that wedding, every owner here owns it too, and the account settles in this wedding's currency; any other source is one 404. No Stripe call. A create that loses a race to a reuse keeps the reused row's Stripe timestamp.
  - `@cire/host`: pressing "Connect an account" on a wedding with no account asks which account should take its gifts, with nothing chosen, when the owner has one on another wedding; "Use this account" stays in the portal. The delete dialog says a connected account keeps taking gifts for any other wedding that uses it.
  - `@tools/e2e`: `cire-registry-money` refuses another owner's account, shows the question on a second wedding and gives it the owner's own account.

## 0.42.7

### Patch Changes

- Marking a done checklist task done again keeps its completion time, and marking a paid budget payment paid again keeps its paid time. Vendor status is typed as its five pipeline stages, and the database refuses any other value.

## 0.42.6

### Patch Changes

- Once a wedding's Stripe account is connected, only the owner who connected it can open its onboarding links; the wedding's other owners see its status.

  - `@cire/db`: `registry_settings.stripe_connected_by_osn_profile_id`, the OSN profile of the owner who connected the account (migration `20261104040827_registry_stripe_connected_by`, an added column with no back-fill).
  - `@cire/api`: `POST …/registry/stripe/session` records the owner who connects a wedding's first account, in the write that fills `stripe_account_id`, and answers any other owner 403 `stripe_connector_only` before it calls Stripe — including an owner whose connect lost to another's, and every owner of an account with nobody on record. An account a losing connect minted is logged by id. `POST …/registry/stripe/refresh` stays open to every owner. Stripe deauthorizing the account clears the connector with the id. The registry settings carry `stripeConnectedByOsnProfileId` to owners only (`GET /registry`, `PUT /registry/settings` and its refusals); an editor or a viewer gets `null`. The guest gate does not read the column.
  - `@cire/host`: the Money gifts panel offers "Continue on Stripe" only to the owner who connected the account; another owner sees the status, worded as the account of the person who connected it, the button disabled with a note that only that person can continue it, and can still check again. A refusal from a page loaded before someone else connected the account switches the panel to that view.
  - `@tools/e2e`: `cire-registry-money` signs in as an owner of a wedding whose other owner connected its account, and checks the status-only panel, the 403 from the onboarding route and the unchanged row.

## 0.42.5

### Patch Changes

- A wedding can now store an envelope for its guests to open before the invite. `@cire/envelope` is a new package holding the envelope catalog (one envelope, the premium "Wax seal") and how its seal breaks. Migration `20261102053336_add_envelope_id` adds a nullable `envelope_id` to the invite customisation; none is every wedding's default. Organisers save it with `PUT /api/organiser/weddings/:weddingId/invite/envelope`, as owners and editors only: an id outside the catalog is refused with a 422, and a wedding without Crimson or the `premium_templates` entitlement with a 403. Choosing none always saves. Both invite reads carry `envelopeId`. Guests are served none once a wedding loses premium templates, and the organiser read keeps the stored choice and says whether it is allowed (`envelopeEntitled`). The design save and these reads share one premium rule. The E2E stack seeds a Crimson wedding whose guests open the envelope. cire/infra's tests rerun when `@cire/envelope` changes. Nothing shows the envelope to guests yet.

## 0.42.4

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

## 0.42.3

### Patch Changes

- Guests can have an email address, each tagged with who supplied it and the consent behind it, and stored trimmed, lower-cased and in printable ASCII only, so one mailbox has one stored form. On the invite, the member a household says is answering can add, change or remove their own address after ticking a consent box, and the save button says what is missing until both are there; removing or replacing an address the hosts added puts it on the wedding's suppression list, which only that seat can clear, while removing an address the guest typed themselves withdraws it for that seat alone, and the hosts are warned before they put it back there. In the organiser portal, owners and editors add or change addresses in the guest editor or a spreadsheet's optional `Guest Email` column, and applying such a change asks them to confirm each guest agreed and to pass on the guest privacy notice; an apply whose addresses, or the guests' withdrawals among them, differ from what its preview showed is refused for a fresh preview. A host cannot change an address a guest gave themselves, only remove it; a spreadsheet or revert never touches one, and a revert never restores an address a guest withdrew. The guest list shows each address, who added it and any opt-out. Migration `20261026144244_guest_emails` adds the columns and the `email_suppressions` table, which the yearly guest-data sweep and the wedding purge delete with the rest. Both privacy notices describe the new data. No email is sent yet. cire/infra's tests rerun when `@cire/guest-email` changes, as they do for cire-api's other workspace sources.

## 0.42.2

### Patch Changes

- The dev seed imports again on a database whose seating chart the seating-plans migration moved: its tables take the seed's plan when that plan exists and the event's selected plan otherwise, and each seat takes its table's plan. Before, every cire dev deploy failed at the seed with "seating table plan is not a plan of its event".

## 0.42.1

### Patch Changes

- Bump drizzle-orm to 1.0.0-rc.5. rc.5 qualifies the columns of a `UNION ALL`
  that is ordered or limited, and those queries then failed on the gift log, gift
  export and registry. The union members now alias each column by its database
  name, so the wrapper refers to names it exposes.

## 0.42.0

### Minor Changes

- Seating plans in the database and the API: an event's seating chart can hold up to five plans, one of them in use, and the portal keeps working on each event's plan in use

  - **Schema** (`@cire/db`): migration `20261026040620_seating_plans.sql` adds `seating_plans`, with a partial unique index that refuses a second plan in use at one event; `plan_id` on `seating_tables` (by `ADD COLUMN`) and on `seating_assignments` (copied and swapped by hand), whose unique index becomes one seat per guest per plan, with a `(table_id, plan_id)` foreign key keeping a seat in its table's plan. Two triggers refuse a table whose plan belongs to another event or wedding. Every event that has tables gets one plan, "Plan 1", in use. Two more triggers put a table or seat written without a plan, as the Worker before this release writes them, into the event's plan in use; englishstreetventures/osn#1658 removes them once that Worker cannot serve again. `seating_copy_budget` counts the tables and seats each wedding copies into new plans per UTC day.
  - **API** (`@cire/api`): `GET …/seating/events/:eventId` takes `?plan=` and answers the event's plans and the plan read. New routes make, copy, rename, delete and select plans, and add tables, order them and seat guests in a named plan; making and deleting plans sit behind a per-user limiter of 10 a minute, and a wedding copies at most 3,000 tables and seats a day (409 `copy_budget`). The event's own table, reorder and seat addresses stay, and act on its plan in use, read inside the same batch. The venue file, `seating.csv`, and the locked card's count read each event's plan in use. The import preview counts the seats and tables a change removes across every plan. New counter `cire.seating.plan.write`, and refusal reasons `plan_limit`, `plan_selected` and `copy_budget`.
  - **E2E seed** (`@cire/api`): `CIRE_E2E_ORGANISER=1` adds `wed_e2e_seating`, a reception with one plan seating three guests and an after party with no plan.

## 0.41.4

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.41.3

### Patch Changes

- The cire stack builds cire's dev tier in its own Cloudflare account: cire-api with its database, seeds, buckets and realtime hub (its `TopicHub` Durable Object), cire-invites from its Astro build, and the host, vendor and landing sites as static-assets Workers, each with version preview URLs off. cire-api's `[env.dev]` Wrangler block and cire/db's `db:migrate:dev`, `db:seed:dev` and `db:reset:dev` are gone with the nightly rebuild; the D1 latency probe takes its origin from the dev hosts. Production configs are unchanged.

## 0.41.2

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

## 0.41.1

### Patch Changes

- Two test suites that failed only on macOS now pass there too. The guest sheet's browser test measures the root's scrollbar gutter in the engine it runs in, which is 0px where scrollbars overlay the page, instead of assuming the gutter narrows the page; the sheet's comments now say an overlay scrollbar has no gutter. `db:generate` resolves the package directory to its real path before making paths relative to the repository root git reports, so a package reached through a link, as under macOS's default temporary directory, no longer fails; cire/db's migration-flow suite gains a case that reaches a package through a link on every platform. No runtime change.

## 0.41.0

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

## 0.40.0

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

## 0.39.2

### Patch Changes

- Move to drizzle-orm and drizzle-kit 1.0.0-rc.4, and make a database migration
  one flat timestamped file.

  `@cire/db`: `db:generate --name <snake_case>` writes the next migration as
  `migrations/<YYYYMMDDHHMMSS>_<name>.sql`, diffing the working tree's schema
  against `HEAD`'s; `migrations/meta/` is gone. `@cire/api`: the shared
  `driverErrorText` replaces its own, and the test hooks follow drizzle 1.0's
  bun:sqlite session. `@tools/e2e`: seeds through drizzle 1.0's client option.

## 0.39.1

### Patch Changes

- The R2 reconcile test that walks workerd's cursor no longer fails on a busy
  machine: it seeds its 1,005 objects in requests of 100 keys, because a single
  long request left the next request on its keep-alive connection failing with
  "The socket connection was closed unexpectedly". Four comments in the cire/db
  schema drop their review-finding tags. Neither change alters what ships.

## 0.39.0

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

## 0.38.1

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

## 0.38.0

### Minor Changes

- A couple can list named cash funds — a honeymoon, a house deposit — and guests choose one when they give money through Stripe Checkout. Guests see a fund's name, picture and description, never its goal or what has come in.

  - `@cire/db`: migration 0088 adds `registry_contributions.item_title`, the fund's name as the guest saw it, and copies the current title onto every gift that names a listing. The dev seed has a fund.
  - `@cire/api`: `POST /registry/items` takes `kind: "cash_fund"` and a `targetMinor` goal, and refuses a field of the other kind with `400 invalid_item_fields` on create and edit. The guest list carries funds in their own `funds` array, offered only while money can be taken, a deployment's Stripe key included; without one, `cashGiftsEnabled` is false too. A fund's picture serves only while the fund is offered. A gift whose `itemId` is not a cash fund of this wedding is refused `409 fund_unavailable` before any row is written or Stripe is asked, and a fund cannot be reserved. A gift keeps its fund's name, so the gift log and `gifts.csv` still name it after the fund is renamed or deleted. `cire.registry.item.write` gains a `kind` attribute.
  - `@cire/invites`: the money panel asks what the gift is for — the couple's choice, or one of their funds. A fund that closed while the page was open is said so and the list re-read. The teaser band's picture row includes fund pictures.
  - `@cire/host`: the gift list adds and edits cash funds, with the goal shown to the couple only. Publishing counts a fund only while money gifts are on. A fund an older API saved as a gift is deleted at once.
  - `@tools/e2e`: the gift-list wedding has a cash fund and Stripe-ready settings; the claimed flow checks that neither money nor the fund is offered on a stack that cannot take a payment.

## 0.37.0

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

## 0.36.0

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

## 0.35.8

### Patch Changes

- The organiser's invite preview reads the gift list and never writes to it, as it never writes an RSVP.

  - `@cire/api`: every guest gift-list write — reserving, marking bought, releasing and giving money — admits only a `guest` household and answers `403 preview_read_only` to the wedding's host preview household. Giving money is refused before Stripe is asked anything. The checks ride in the statements that already check the household against the wedding, so no D1 round trip is added. The list read stays open to the preview, and `GET …/registry/mine` carries `preview: true` for it. The local dev server keeps a client address a request sends only when the E2E stack asks it to (`CIRE_E2E_CLIENT_ADDRESS=1`); otherwise the socket peer is the address. The E2E gift-list wedding has its host preview household.
  - `@cire/db`: migration 0085 sets every live claim a host preview household holds to `released`. The rows stay.
  - `@cire/invites`: in a preview, the gift page says "Preview mode", shows each Reserve button and the payment button disabled, and offers no Change or Release. A `403 preview_read_only` gets its own "Preview mode." message, and any other 403 a generic failure.
  - `@tools/e2e`: a `cire-registry-preview` flow opens the invitation at the preview code, sees the list with every Reserve disabled, and is refused `403` on a reservation sent anyway, with no claim row written. The organiser's claim goes out from its own client address, and the claim-budget test counts `code=` links as well as presses.

## 0.35.7

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.35.6

### Patch Changes

- Point config comments and the database README at the workflow that now deploys
  production. Production ships from `.github/workflows/production-release.yml` in
  approved releases; the dev tier still deploys from `deploy.yml` on every merge.
  Comments and docs only — no build, config value or runtime behaviour changes.

## 0.35.5

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.35.4

### Patch Changes

- Refresh the eligible Effect 4.0.3, Vitest 5.0.3, and Three.js versions used by Cire.
  Enforce strict plus-one request decoding with the stable Effect Schema API.

## 0.35.3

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

## 0.35.2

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

## 0.35.1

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

## 0.35.0

### Minor Changes

- Unlock codes: the platform owner mints a code that moves a wedding to Gold or Crimson with no payment, and any owner of the wedding redeems it from Settings.

  `bun run --cwd cire/api mint-unlock-code --tier gold --by <operator> [--uses N] [--expires YYYY-MM-DD]` prints the code and the SQL row to apply; the row holds only the code's SHA-256. `POST /api/organiser/weddings/:weddingId/unlock-code` is owner-only and rate-limited per organiser. It checks the code, its expiry and its remaining uses and raises the tier in one D1 batch, so two weddings racing for a code's last use cannot both win. A code never lowers or repeats a tier, and is held back while an upgrade checkout for the wedding can still be paid. An unknown, expired or used-up code all get the same 404.

  Migration 0082 adds `unlock_codes` and `unlock_code_redemptions`; `weddings.tier_source` gains `code`.

## 0.34.3

### Patch Changes

- Squash cire D1 migrations `0058`–`0081` into the baseline,
  `cire/db/migrations/0001_initial.sql`, which now builds the whole schema in 96
  schema statements instead of the 150 the live chain had grown to. The baseline
  is generated from a replay of the archived chain, so a fresh database gets the
  same tables, columns in the same order, and index names as a database that ran
  every migration; `ddl-lockstep.test.ts` and the D1 tier both check it. The 24
  files moved to `cire/db/migrations-archive/`, which now holds `0001`–`0081`.
  New migrations start at `0082`.

  The baseline keeps its name, so every deployed database skips it. That is
  only right on a database that already applied the whole archived chain, so
  `db:push` and `db:migrate:local|dev|prod` now run `scripts/cire-db-migrate.ts`.
  It reads the target's `d1_migrations` ledger first and refuses, naming the
  missing files, a database that stopped part-way through the archive, where
  wrangler would otherwise skip the rest without a word. A ledger holding only
  the baseline's name is checked against the schema itself, so a database an
  older baseline built is refused too, and so is a ledger naming a migration
  from outside the archived chain. It reads and applies with the wrangler
  `@cire/api` installs from the lockfile, and stops when that install is
  missing rather than fetch another version.

  **Production must apply `0062`–`0081` before this merges.** Its last cire-api
  deploy ran on 2026-09-21, when the chain ended at `0061`. Until a pre-squash
  deploy run brings it level, the production cire-api deploy stops at the ledger
  check, before any migration runs or the Worker deploys.

  The D1 cost line in `scripts/d1-migration-cost-budgets.txt` moves to 5184 rows
  (192 schema statements), twice the new baseline.

## 0.34.2

### Patch Changes

- Organiser RSVPs record which host wrote them. Every organiser save stores the
  host's OSN profile id on the reply, and an organiser's dietary consent record
  names the host who attested it (migration 0080). A plus-one's attested name is
  now checked inside the write, so a household rename between loading and saving
  refuses the save. The RSVP table badges a host's status change on a guest's
  reply as "Host-updated", and a save updates its row and tallies from the
  response instead of reloading the whole list.

## 0.34.1

### Patch Changes

- A failed hand-off of a buffered vendor enquiry keeps its Zap chat in the new nullable `vendor_enquiries.handoff_chat_id` (migration 0079), so the next day's retry reuses that chat instead of provisioning another, and skips the send when the body already landed. The daily cron also emails the operator a count of vendor claims waiting for review when the `CIRE_OPS_EMAIL` secret and Resend are configured.

## 0.34.0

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

## 0.33.0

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

## 0.32.1

### Patch Changes

- Household member identity, behind `cire.account-linking`: after a claim the guest box asks "Who are you?", each reply and change-log row records the member who sent it ("Answered by"), and the musubi link binds to that member and shows the signed-in account's picture and handle with "Not you?". Migration 0075 adds `sessions.member_guest_id`, `rsvps.submitted_by_guest_id`, `rsvps.submitted_via_link` and `rsvp_changes.actor_guest_id`.

## 0.32.0

### Minor Changes

- Hold a redeemed vendor directory claim for an operator. The listing stays unowned and off the directory, and couples' enquiries stay buffered, until an operator confirms the claim with `scripts/cire-vendor-claim-review.ts`; the daily cron then hands the buffered enquiries to the vendor. The vendor portal shows the listing as awaiting confirmation.

## 0.31.7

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

## 0.31.6

### Patch Changes

- The registry link picker shows each candidate through cire-api, and the organiser portal's CSP `img-src` no longer admits any https origin.

  `POST /api/organiser/weddings/:weddingId/registry/link-preview/image` takes `{ url }`, fetches it under the link-preview SSRF guard, caps it at 5 MB, checks its magic bytes and re-encodes it to 320px through the Images binding, answering `Cache-Control: private, no-store`. It sits behind the preview's gates with its own 60-a-minute limiter (`REGISTRY_THUMB_RATE_LIMITER`). A deployed tier with no Images binding answers 503 rather than serve the shop's bytes. Transformed thumbnails are kept in the Workers Cache API for 30 days so a repeat costs no fetch and no transform, and cache misses spend from a monthly budget of 2,500 transforms across every wedding, counted in the new `link_thumb_transforms` table (migration 0072), so the picker can never use more than half the account's Images quota.

  `RegistryImageField` reads each thumbnail through `authFetch` into an object URL, so `cire/host/public/_headers` drops `https:` from `img-src` and its report-only header.

## 0.31.5

### Patch Changes

- An organiser's status change keeps every guest's dietary answer, and an organiser can record a plus-one's dietary requirements under an attestation of its own.

  - `@cire/dietary`: adds `ORGANISER_PLUS_ONE_DIETARY_ATTESTATION` (version `organiser-plus-one-2026-10-01`), the organiser's wording for a plus-one.
  - `@cire/api`: `PUT …/guests/:guestId/rsvps/:eventId` treats a body with neither `dietary` nor `dietaryPresets` as status-only for every guest, keeping the stored dietary answer, its consent record and `consent_source`. A plus-one's dietary data is stored under the new attestation version and the plus-one's current name (`dietaryAttestedName`); the guest wording on a plus-one gets 422 `plus_one_dietary_unavailable`, the plus-one wording on anyone else 422 `dietary_attestation_mismatch`, a stale name 409 `plus_one_changed`.
  - `@cire/host`: the RSVP editor opens the attestation box unticked, shows it only once the dietary answer is edited, and sends `{ status }` when it is not. A plus-one's reply offers the dietary fields under the plus-one wording.
  - `@cire/db`: the `consent_source` column comment.

## 0.31.4

### Patch Changes

- An organisation owns at most one directory listing: migration 0072 makes
  `directory_vendors.owner_org_id` unique, and a claim into an org that already
  owns a listing fails with 409 `org_has_listing` without spending the token.
  A claim binds only a listing nobody owns and spends the listing's other live
  tokens, and the claim preview is empty for a claimed listing. The claim link
  reaches the vendor by email only; the organiser sees whether the invite was
  sent, not the link.

## 0.31.3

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

## 0.31.2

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

## 0.31.1

### Patch Changes

- Close a gift's image when the gift goes, and make the guest registry's reads
  cheaper. The public gift-image route now checks that an item of the wedding
  still names the image, so deleting a gift or saving a new picture over it stops
  its old image URL at once, the Worker cache included; browsers let go within
  the hour. The guest gate reads the slug, entitlement, settings and that item in
  one D1 statement instead of three, backed by a new `(wedding_id, image_key)`
  index on `registry_items`. A gift image the browser already holds is
  revalidated with a 304 after the gate, with no cache lookup, R2 read or
  transform. The portal's gift log reads each page as one `UNION ALL`, so the
  deepest page returns 51 rows instead of up to 551 from each table.

## 0.31.0

### Minor Changes

- Tell a wedding's organisers when guests change their RSVPs.

  - `@cire/db`: migration 0068 adds `rsvp_changes` (one row per guest-side RSVP change: household, guest, event, kind and time; an AUTOINCREMENT `seq` as the read cursor) and `host_rsvp_notices` (each organiser's read marker, digest marker and digest switch, per wedding).
  - `@cire/api`: `POST /api/rsvp` logs each new or edited reply in the reply's own batch (dietary content is compared, never stored). `GET /rsvp-changes` and `POST /rsvp-changes/seen` serve every role that reads RSVPs; `PUT /rsvp-changes/digest` is the owner's and editors' own switch. The daily cron mails each wedding's owner and editors a count of the changes since their last digest (no guest names) and deletes change rows after 90 days. Removing a co-host deletes their notices row.
  - `@cire/host`: an "RSVP changes since your last visit" card on the Overview with the daily-email switch, and "New" badges on changed rows in the RSVP table until the organiser opens it.
  - `@cire/invites`: the privacy notice names the record of when a household's replies changed and its 90-day window.
  - `@cire/api`: `POST /api/rsvp` gets the same per-IP limiter as the other guest writes (20 a minute).

## 0.30.0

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

## 0.29.0

### Minor Changes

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

## 0.28.1

### Patch Changes

- Migration 0065 switches the hero, Our Story and closing section on for every
  existing invite, so a section that 0063 left switched off because it was blank
  shows as soon as the couple fills it in. Switched on, a blank section still
  renders nothing, so guests see no change; in the builder a blank section's
  badge reads "Hidden — empty" instead of "Hidden — switched off". The FAQ switch
  and every other column are left as they are, and only rows with a switch off
  are written.

## 0.28.0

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

## 0.27.0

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

## 0.26.0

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

## 0.25.7

### Patch Changes

- Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner. In
  `@tools/pr-metrics` the default repository and the test fixtures' owner login
  now use the new name, so the same-repository check matches what the GitHub API
  returns.

## 0.25.6

### Patch Changes

- Point code comments at the wiki's new layout: one folder per product and
  `shared/` for what applies to all of them. Cire's pages now live in
  `wiki/cire/`, so `wiki/systems/cire-auth.md` now reads
  `wiki/cire/cire-auth.md`, and the session-metrics page moved to
  `wiki/conventions/`. Comments only; no behaviour changes.

## 0.25.5

### Patch Changes

- **The copied invite message says what the code is.** Line 3 was the bare claim
  code, so a guest who has never used the product had nothing telling them what
  the string was for. It now reads `Your invitation code: <code>`, in the same
  words as the guest site's own field. The label is composed around the code
  rather than written into the default prose, so a host who replaces line 1 still
  sends a labelled code; the message stays three lines. The organiser-facing
  `Family Code` column keeps its name — it is read by the person managing the
  list, not by the guest.

## 0.25.4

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

## 0.25.3

### Patch Changes

- Add the `helper` co-host role, and make the wedding authorisation gates
  exhaustive over the role enum so a new role cannot fail open into them.

  A `helper` is someone handed a job on the day of the wedding. They get the day-of
  run sheet and nothing else — not the guest list, not the budget, not the
  registry, not the vendors, not the RSVPs.

  - `@cire/api`: the three role gates no longer decide for themselves which roles
    to turn away. `policyFor()` in the new `middleware/wedding-role.ts` is the
    single authorisation table, and its switch is exhaustive over `WeddingRole`
    with no `default`; `HostRole` derives from the Drizzle column
    (`Exclude<StoredHostRole, "host">`) rather than being written out beside it.
    Adding a value to `wedding_hosts.role` therefore fails the type check until
    every gate has been given a decision about it. Before this, `weddingMember()`
    excluded no role at all and `weddingEditor()` excluded `viewer` by name, so a
    new role would have inherited the whole read surface with nothing failing.
  - `@cire/api`: new `weddingRunSheet()` gate for the routes a helper is meant to
    reach. Standalone and mounted instead of `weddingMember()`, never after it. It
    derives the caller's own seat id and their run-sheet scope, and
    `runSheetVisibleTo()` narrows a response body to what that scope allows. No
    route mounts it yet — the run-sheet view is a later change.
  - `@cire/api`: an unrecognised stored role degrades to the lowest-ranked role in
    the enum, read off a rank map instead of naming one. The previous literal
    `viewer` would have outranked `helper` the moment `helper` landed, leaving a
    corrupted row with the whole read surface.
  - `@cire/db`: `wedding_hosts.role` gains `helper`, and a new
    `wedding_hosts.run_sheet_scope` (`own | full`, default `own`) holds a helper's
    visibility. Migration `0059`; every seat that predates it back-fills to `own`.

  Nothing can assign the role yet: `HostRoleSchema` stays `editor | viewer` and
  `hostsService.add()` / `setRole()` take `AssignableHostRole`, so the compiler
  refuses a route that tries.

## 0.25.2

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

## 0.25.1

### Patch Changes

- Declare `better-sqlite3` and `@types/better-sqlite3` in `devDependencies`, at
  the same ranges `osn/db`, `pulse/db` and `zap/db` already use. `db:studio`
  resolved them only because drizzle-kit found the packages hoisted into the
  shared store by those three workspaces — a phantom dependency that would
  break under an isolated linker (englishstreetventures/osn#750).

## 0.25.0

### Minor Changes

- Mail the couple their registry gift summary at the moment the retention sweep deletes the per-gift detail. The sweep asks osn-api for the address of the account that owns the wedding (cire stores none of its own) and sends one email per wedding through the new `registry-gift-summary` template. Delivery is best-effort and never blocks the deletion: no address, no mail, and the sweep runs on.

  The kept summary now has a read path as well: the organiser's registry settings show the dated record of what was given once the detail is gone. Two fixes to the gift path go with it — a refund now settles the contribution that names the payment intent rather than the first row that matches it, and the contribution row is written before the Stripe checkout session opens, so a payment can no longer arrive for a gift that was never recorded.

## 0.24.15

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

## 0.24.14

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

## 0.24.13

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

## 0.24.12

### Patch Changes

- Squash cire D1 migrations `0001`–`0057` into a single baseline,
  `cire/db/migrations/0001_initial.sql`.

  Building a database from the 57-file chain cost 8,007 D1 rows written and about
  22,630 read, against a free-tier ceiling of 100,000 written a day across every
  database on the account. Almost none of it was data: SQLite rebuilds the whole
  table for each `ALTER TABLE ... DROP COLUMN`, and D1 bills that schema churn
  even when the table is empty. The baseline creates the same shape in 68
  statements.

  Production is untouched. `wrangler d1 migrations apply` skips any file already
  named in the target's `d1_migrations` ledger, production's ledger holds
  `0001_initial.sql`, and `d1 migrations list --env production` still reports
  nothing to apply. The filename is therefore load-bearing and is pinned by a
  test.

  The originals moved to `cire/db/migrations-archive/`, outside `migrations_dir`,
  because six tests replay them to prove what they did to real rows. Those tests
  now read the archive. New migrations start at `0058`.

  englishstreetventures/osn#981.

## 0.24.11

### Patch Changes

- The cire dev deploy no longer rebuilds `cire-db-dev` from zero on every merge.
  It dropped every table, replayed all 57 migrations from `0001` and re-seeded —
  8,007 D1 rows written and about 22,630 read a time, against a free-tier ceiling
  of 100,000 written a day shared by every database on the account. Thirteen
  merges on 2026-09-09 spent 104,091 and went over it. Almost none of that was the
  seed: SQLite rebuilds the whole table for every `ALTER TABLE ... DROP COLUMN`,
  and D1 bills that schema churn even against empty tables.

  `deploy-cire-api-dev` now applies migrations forward, exactly as production
  does, and supersedes queued runs. The full reset → migrate → seed moved to
  `.github/workflows/cire-dev-db-rebuild.yml`, nightly and on demand. The chain is
  still proved from zero on every pull request by the in-memory T-S1 lockstep
  test, and once a night against real D1.

  Docs only for this package — the `db:reset:dev` and `db:seed:dev` rows in
  `cire/db/README.md` now say when they run. englishstreetventures/osn#979, #980.

## 0.24.10

### Patch Changes

- Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@cire/host` and `@cire/vendor`, using the same treatment established there.

## 0.24.9

### Patch Changes

- Move every Effect dependency to 4.0.0-rc.112 and convert the service keys.

  `DbService`, `AssetsR2Service` and `R2Service` move from `Context.Tag` to
  `Context.Service<Self, Shape>()(id)`, keeping their identifier strings. Call
  sites are untouched — a v4 service key still extends `Effect`.

  First phase of the Effect v4 migration; the tree does not type-check until the
  `Schema` work lands.

## 0.24.8

### Patch Changes

- Correct the dev-database guard's filename in `cire/db`'s README.

  The two destructive dev scripts route through `scripts/cire-dev-db-guard.ts`.
  The README still named it `cire-dev-db-guard.sh`, the name it had before the
  hand-rolled awk TOML parser was replaced, so a reader checking what guards a
  `db:reset:dev` found no such file.

## 0.24.7

### Patch Changes

- Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to — effect 3.22.1, elysia 1.4.30, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, solid-js 1.9.15, @kobalte/core 0.13.13, motion 12.43.0, cropperjs 2.2.0, vite 8.2.2, vitest 4.1.11, wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0 and the rest.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

## 0.24.6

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

## 0.24.5

### Patch Changes

- Run the dev asset seed's wrangler upload through `Bun.$` instead of a
  hand-rolled `Bun.spawn`. Same command, same failure message; the stream
  draining and exit-code plumbing go.

  Repo-wide alongside it: `bun-types` moves to 1.4.0 to match the 1.4.0 runtime
  `.bun-version` has pinned since the portless devloop, and the D1 placeholder
  guard now parses `wrangler.toml` with `Bun.TOML` rather than grepping it —
  which lets it catch a named environment with no `[[d1_databases]]` block, a
  shape no grep could see.

## 0.24.4

### Patch Changes

- Seed the dev tier's planning modules, and let the dev seed hand the sample
  wedding to a real account.

  Budget, Checklist and Registry all shipped after the seed was written, so a dev
  tier rendered every one of them empty — no budget lines, no payment schedule, no
  checklist, no gift list and a guest registry that 404s because `published` was
  never set. Nothing could be tested there without hand-typing rows that the next
  `cire_api` deploy wiped.

  - `@cire/db`: three new seed-data modules — `budget.ts` (14 lines across the
    service categories plus 10 payments, split between settled and outstanding;
    estimates land just under the wedding's budget total), `tasks.ts` (18 checklist
    tasks across all eight lead-time buckets, some already done) and `registry.ts`
    (a published settings row, 10 items and 3 claims covering
    purchased-and-thanked, purchased-not-thanked and still-reserved). Registry
    images stay NULL — an R2 key with no bytes renders broken — and item links
    point at `example.com` rather than live retailers.
  - `scripts/cire-db-seed.sh`: apply `CIRE_DEV_OWNER_PROFILE_ID` on the dev target
    too, not just locally. The seed owns the wedding as `usr_dev_bootstrap_owner`,
    an id no account holds, so the dev tier's sample wedding — guests, events and
    the comped `registry`/`vendors` entitlements — was invisible to anyone signing
    in to test it.
  - CI: the dev seed step passes `vars.CIRE_DEV_OWNER_PROFILE_ID` through. Set that
    variable on the `dev` environment; unset, the seed says so and carries on.

## 0.24.3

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

## 0.24.2

### Patch Changes

- Comments only: repoint the cire "tracked in wiki/todo/..." references at GitHub
  Issues — findings at the private `englishstreetventures/osn-tracker`, planned work at open
  issues in `englishstreetventures/osn` under `label:product:cire`. No behaviour change.

## 0.24.1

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

## 0.24.0

### Minor Changes

- Grow the dev seed to the shape and size of a real wedding: five events with
  images, co-hosts, comped entitlements, invite customisation, replies with a
  correct dietary-consent stamp, and 195 generated households on top of the four
  hand-written ones. Add `assets:seed:dev`, which uploads a placeholder image for
  every R2 key the seed points at. Drop the reset's tables children first — the
  `defer_foreign_keys` pragma does not survive wrangler's statement-per-line
  batching, so the old alphabetical order failed once a parent went first.

## 0.23.4

### Patch Changes

- Give cire an isolated dev tier, and put production behind a manual approval.

  `cireweddings.com` now serves live weddings, and every push to `main` deployed
  straight to production with no human in the loop and nowhere to try a change
  first. A merge now deploys a fully isolated **dev** tier automatically
  (`api.dev` / `invite.dev` / `host.dev` / `vendor.dev` / `dev.cireweddings.com`,
  own D1, R2, Upstash and native rate-limit namespaces), and the production jobs
  in the same run wait on someone approving the protected `production` GitHub
  Environment.

  `cire/api/wrangler.toml` gains a full `[env.dev]` block, and `[env.production]`
  becomes self-contained. Named environments inherit **nothing** from the top
  level, which had already cost us: `[env.production]` declared no `[triggers]`,
  so the daily `0 4 * * *` cron had never once run in production. Both envs now
  declare their own triggers, D1, R2, images and observability. `WEB_ORIGIN`
  ordering is load-bearing in the dev block too — `src/index.ts` maps
  `origins[0]`→guest, `[1]`→host, `[2]`→vendor positionally — and `ZAP_API_URL`
  is deliberately omitted so dev vendor-enquiry delivery fails closed.

  Second latent production bug fixed here: `process.env` was **empty on the
  deployed Worker**. `nodejs_compat_populate_process_env` only defaults for
  `compatibility_date >= 2025-04-01` and this Worker pins `2025-03-01`, so
  `loadConfig`'s `process.env.OSN_ENV` read resolved `local` in production —
  which made the fail-closed `CLAIM_RATE_LIMITER` guard inert in prod and picked
  the local log format. The flag is now listed explicitly (no compat-date bump on
  a live Worker), `OSN_ENV` is set in every env block, and the module-top-level
  reads move into request scope, because the flag populates `process.env` lazily
  on first access and never during workerd's module eval.

  `@cire/db` gains the per-env migrate scripts the other db packages already had
  (`db:migrate:local|dev|prod`, each passing `--env`; the old `db:push*` scripts
  never did, so they always targeted the top-level database), plus a dev seed and
  a `dev-reset.sql` that drops every table **including `d1_migrations`**. Each dev
  deploy therefore replays migrations from zero, which turns every dev deploy into
  a migration test. `scripts/cire-db-reset.sh` and `cire-dev-db-guard.sh` refuse
  to run against anything but `cire-db-dev`.

## 0.23.3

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

## 0.23.2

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

## 0.23.1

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

## 0.23.0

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

## 0.22.2

### Patch Changes

- Refresh dependencies across the cire stack as part of the monorepo-wide
  maintenance audit — `astro` 7.1.1 → 7.1.3, `@astrojs/cloudflare` 14.1.3 → 14.1.4
  (fixes an Actions dev-server crash and an over-ridden `cache: { enabled: false }`
  in wrangler config), `tailwindcss` 4.3.0 → 4.3.3, `wrangler` 4.100 → 4.114,
  `miniflare` → 4.20260722.0, `vitest` → 4.1.10, `solid-js` 1.9.13 → 1.9.14, and
  `effect` 3.21.2 → 3.22.0.

  All patch/minor bumps; no breaking changes or migration steps.

## 0.22.1

### Patch Changes

- Data-layer review fixes for the cire stack (schema, migrations 0051–0054, and
  the query layer).

  **Correctness**

  - The three reorder endpoints (`tasks`, `budget`, `vendors`) no longer use
    `db.transaction()` — Drizzle's D1 driver implements it as literal
    `BEGIN`/`COMMIT` (rejected by D1) and the synchronous callback never awaited
    its writes. They now commit one atomic `commitBatch`, with first-ever D1
    integration coverage of a reorder.
  - `events.slug` uniqueness descoped from GLOBAL to `(wedding_id, slug)`
    (migration 0051): two weddings importing a same-named event used to collide
    and fail the second apply. Slug minting now de-dupes within a wedding
    (`-2`, `-3`, …) and never mints an empty slug.
  - The bulk code remint no longer exceeds D1's 50-statement batch cap past ~24
    families: new `commitGroupedBatches` chunks the write set without ever
    splitting a family's [code rotate, session revoke] pair. The four
    byte-identical private `commitBatch` copies now import the shared helper.
  - Import apply/revert status flips ride in the write set's FINAL batch
    (`applyImport` `finalize`), closing the crash window that could leave data
    mutated with the change row still `preview` — which allowed a second apply to
    overwrite the before-image and destroy revertability.
  - `guest_events.event_id` + `rsvps.event_id` FKs upgraded NO ACTION → CASCADE
    (migration 0052, leaf-table rebuild) so the future wedding-delete flow can't
    trip them; the retention sweep now deletes `guest_events` explicitly per its
    own no-cascade contract.
  - `replaceCategories` (delete-then-insert) and `enquiries.quote`'s two
    quoted-minor mirror updates are each one atomic batch.

  **Housekeeping + efficiency**

  - Migration 0053: `sessions(family_id)` + `sessions(expires_at)` indexes
    (matching `organiser_sessions`; revoke sites + nightly sweep were full
    scans), `weddings(created_at)` (public primary-wedding lookup),
    `rsvps(event_id)` (in 0052); dropped the dead `families_family_name_idx` and
    the PK-redundant `directory_vendor_categories_category_idx`; directory browse
    now has a `(listed, name, id)` composite serving filter + ORDER BY.
  - New daily cron sweeps: expired `vendor_claims` tokens and abandoned
    `preview` change rows (incl. their uploaded-sheet CSVs in R2) — both
    previously accumulated indefinitely.
  - `vendors`/`budget`/`tasks` single-row writes collapsed to
    `UPDATE/DELETE … RETURNING` (1 round trip instead of 3–4); revert's legacy
    prior-import scan narrowed to a `LIMIT 1`; both enquiry inboxes sort in SQL;
    directory OFFSET clamp tightened 1e6 → 10k.
  - `events` gains nullable `created_at`/`updated_at` (migration 0054), stamped
    by the importer and event-image writes.
  - `db:generate` repaired: drizzle journal backfilled 0009–0054 with a
    regenerated snapshot, so `drizzle-kit generate` diffs cleanly again and
    numbers the next migration correctly; `cire/db/README.md` rewritten to match
    reality.

## 0.22.0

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

## 0.21.6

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

## 0.21.5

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

## 0.21.4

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

## 0.21.3

### Patch Changes

- Invite design selector: `design_id` on the customisation row, `PUT /invite/design` with catalog validation and a (dormant) `premium_templates` entitlement gate, a guest-site design registry with the existing layout as the `classic` pack, and an organiser Design section with lock badges.

## 0.21.2

### Patch Changes

- Add a disposable preview tier so a feature branch can be reviewed on real
  infrastructure: `api-preview.cireweddings.com`, `invite-preview.cireweddings.com`
  and `cire-organiser-preview.pages.dev`, deployed by
  `.github/workflows/deploy-cire-preview.yml`.

  The preview API runs `--env preview` against its own D1 (`cire-db-preview`) and
  the `-preview` R2 buckets, so a branch's migrations — including destructive ones
  — run against disposable data and production is never touched. That separation
  is the point: a schema change cannot be reviewed end-to-end until the schema has
  actually changed.

  Identity is shared with production (a reviewer signs in with their real
  passkey). `ZAP_API_URL` is deliberately unset on the preview env so
  vendor-enquiry delivery fails closed — a preview must never email a real vendor.
  `cire/db/seed/preview-seed.sql` seeds three sample invites that differ only in
  colour scheme. See `[[preview-tier]]`.

## 0.21.1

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

## 0.21.0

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

## 0.20.0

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

## 0.19.5

### Patch Changes

- Remove the separate event "location config" subsystem — the free-text event `address` is the sole location source.

  The stored coordinates + pricing region on `events` (`location_lat`, `location_lng`, `pricing_region`, added by migration 0030) were a redundant, separate config whose only consumers were unbuilt Phase 3 planning features (per-event vendor-radius search, per-region pricing estimates). Nothing guest-facing read them: the Google Maps embed is built from `address` alone (no lat/lng, no geocoding, no map API key). If Phase 3 ever needs coordinates it will geocode `address` on-demand then (YAGNI).

  Removed: the three columns (migration `0036_drop_event_location_config.sql`, a plain `ALTER TABLE … DROP COLUMN` — no index/FK/UNIQUE/CHECK on them), the `event-location` write route + service, the `settings/geocode` route + Google geocoder + the `GOOGLE_GEOCODING_API_KEY` binding, the `pricing-regions` derivation lib, the `EventLocationBody`/`GeocodeBody` schemas, the event-location + geocode metrics, and the organiser `EventLocationsPanel` (unmounted from the schedule tab).

  Payload change: the guest + organiser event payloads (the organiser events read, the events-store `EventRow`) no longer carry `locationLat` / `locationLng` / `pricingRegion`. The wedding `GET /settings` response drops `geocodingAvailable`.

## 0.19.4

### Patch Changes

- Cire guest+event editor E4: provenance + changes endpoints.

  Additive migration `0035_provenance.sql` adds `source text NOT NULL DEFAULT
  'import'` (`'import' | 'manual'`) to both `families` and `guests`, back-filling
  every legacy row as `'import'` (pure `ADD COLUMN`, no rebuild; all three DDL
  surfaces mirrored, T-S1 lockstep green 0001…0035).

  The diff (`diffAgainstDb`) becomes provenance-aware: a CSV import manages only
  `source='import'` rows by default — an unmatched manually-added household/guest
  is left intact — and a new `removeManual` toggle (which the editor's DesiredState
  front door always sets) widens it back to "the sheet is the whole truth".

  New general change API (`changes/{preview,apply,revert,list}`, factory
  `routes/organiser-changes.ts` + `services/changes.ts`): both a DesiredState JSON
  (editor) and a `{eventsCsv, guestsCsv}` upload funnel into one reconcile pipeline
  (parse → DesiredState → diff → E3 checkpoint → apply). Apply enforces optimistic
  concurrency — it 409s when the wedding's head revision (`baseRevision`, the id of
  the most-recently applied-or-reverted change) moved since preview. The same
  factory is mounted at both `/changes` (canonical) and `/import` (a one-release
  alias, deleted next release); both serve identically. Gated by
  `weddingEditor()`.

## 0.19.3

### Patch Changes

- Cire guest+event editor E3: change history + before-image revert.

  Additive migration `0034_change_history.sql` on `imports` (pure `ADD COLUMN`, no
  rebuild): `kind text NOT NULL DEFAULT 'import'` (`'import'|'editor'`; the default
  back-fills legacy rows) plus nullable `before_events_r2_key` /
  `before_guests_r2_key`. All three DDL surfaces (schema.ts, setup.ts, migration)
  mirrored — T-S1 lockstep green across 0001…0034.

  At apply time, BEFORE mutating, the wedding's current state is serialised at full
  fidelity (via `state-export.ts` — `Family Code`/`Family ID`/`Guest ID`/`Event ID`
  - provenance) and stored in R2 as the change's before-image, with its keys
    recorded on the change row (`services/checkpoint.ts`). Revert now reconciles the
    change's before-image, restoring the exact pre-change state regardless of
    interleaved changes; full fidelity means id-matched updates preserve claim codes
    and stable ids (rename-proof, no re-mint). Rows without a before-image (legacy
    imports) keep the previous "re-apply the previous import's sheets" fallback.
    After each apply, before-images beyond the most recent 10 changes per wedding are
    pruned — the stale R2 objects are reaped (shared `reapR2Objects`) and their keys
    NULLed, while the history rows all survive (only their revertability ages out).

## 0.19.2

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

## 0.19.1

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

## 0.19.0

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

## 0.18.0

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

## 0.17.0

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

## 0.16.0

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

## 0.15.2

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

## 0.15.1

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

## 0.15.0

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

## 0.14.6

### Patch Changes

- Performance: migration 0026 replaces the dead `events_sort_order_idx` and the
  single-column `events_wedding_idx` with a composite
  `events_wedding_id_sort_idx (wedding_id, sort_order)`, serving every
  wedding-scoped events read's filter + order from one B-tree and dropping a
  dead index's write cost on the import path. The cire/api test-DDL lockstep
  mirror is updated to match.

## 0.14.5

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

## 0.14.4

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

## 0.14.3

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

## 0.14.2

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

## 0.14.1

### Patch Changes

- DRY the cire dev seed: a single canonical source replaces the hand-mirrored
  JSON fixtures + hand-written SQL.

  Previously the local-D1 dev seed (`cire/db/seed/dev-seed.sql`) and the test
  fixtures (`cire/api/src/data/{events,guests}.json`) were two hand-maintained
  copies of the same sample-wedding data that could silently drift.

  - `@cire/db`: new canonical seed data under `cire/db/seed/data/` (`events.ts`,
    `guests.ts`, `wedding.ts`), re-exported as `@cire/db/seed` — the single source
    of truth. `cire/db/seed/generate.ts` (`bun run --cwd cire/db seed:generate`)
    **derives** `dev-seed.sql` from it, and `cire/db/seed/seed.test.ts`
    regenerates in memory and fails CI if the committed SQL drifts.
  - `@cire/api`: `src/db/setup.ts#seedDb` now imports the canonical data from
    `@cire/db/seed` (and re-exports `DEV_OWNER_PROFILE_ID` from there); the five
    route/service tests that read `../data/events.json` now import `@cire/db/seed`.
    The old JSON fixtures are deleted.

  Seed VALUES are byte-identical to before — the seeded test state is unchanged.

## 0.14.0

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

## 0.13.0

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

## 0.12.0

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

## 0.11.0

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

## 0.10.0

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

## 0.9.1

### Patch Changes

- Renumber the duplicate `0011` cire migration so each migration has a unique
  numeric prefix.

  `cire/db/migrations` had two files numbered `0011` — `0011_dietary_consent.sql`
  (consent columns on `rsvps`) and `0011_wedding_code_style.sql` (the `code_style`
  column on `weddings`) — authored off the same base and merged separately.
  `wrangler d1 migrations apply` orders files lexically and tracks each by full
  filename, so duplicate prefixes are a latent ordering/tooling hazard rather than
  an outright failure. The dietary one is renumbered to
  `0012_dietary_consent.sql`, keeping `0011_wedding_code_style.sql` (the one
  already mirrored in the schema DDL) at `0011`.

  Pure rename, safe pre-deploy: the prod `cire-db` D1 has never had migrations
  applied, so no environment has recorded either filename yet. The two ALTERs are
  independent (different tables, no interdependency), and a clean local apply from
  scratch runs all migrations in order `0011_wedding_code_style` →
  `0012_dietary_consent` with no conflict.

## 0.9.0

### Minor Changes

- Make the bootstrap wedding owner env-driven and fail-loud, so production
  migrations no longer bake a nonexistent placeholder profile as the owner.

  - Migration `0006_multi_tenant.sql` no longer bakes `usr_REPLACE_BEFORE_PROD`
    into the `wed_bootstrap` row. It now seeds an **inert sentinel owner**
    (`usr_unclaimed_bootstrap`) that satisfies the NOT NULL owner column + the
    families/events FK backfill while matching no real OSN profile, so the
    organiser ownership gate fails CLOSED rather than open.
  - New `cire/api/src/db/bootstrap-owner.ts` (workerd-safe — no `bun:sqlite`)
    exposes `resolveBootstrapOwnerProfileId(env)`: it returns an ergonomic dev
    default (`usr_dev_bootstrap_owner`) when `OSN_ENV` is local/unset, and in any
    deployed tier (dev/staging/prod) REQUIRES `BOOTSTRAP_OWNER_PROFILE_ID` to be a
    real `usr_*` id — a missing, placeholder, sentinel, or non-`usr_*` value
    THROWS.
  - The local/test seed (`seedBootstrapWedding` in `cire/api/src/db/setup.ts`) now
    takes its owner from that resolver.
  - `ensureBootstrapOwner` (`cire/api/src/index.ts`) runs once per isolate and, in
    a deployed environment, repoints the bootstrap wedding off the sentinel onto
    the real `BOOTSTRAP_OWNER_PROFILE_ID`. It throws on a misconfigured deploy,
    which surfaces as a 503 at the edge (fail loud) instead of serving a wedding
    owned by a nonexistent profile. `seedDb` never runs against D1, so this is the
    production owner path.

  Before the first deployed-D1 boot, set the `BOOTSTRAP_OWNER_PROFILE_ID` wrangler
  secret to the organiser's real OSN profile id (and `OSN_ENV` to the tier).

## 0.8.0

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

## 0.7.0

### Minor Changes

- Cire claim-code & guest-session hardening (W5).

  - **Tiered claim codes (C1).** Family `public_id` is now `SURNAME-WORD-HASH`:
    uppercased surname (readability only), a uniformly-random EFF-short-wordlist
    word (~10.3 bits, bundled as a frozen data module), and a Crockford base32
    hash (no I/L/O/U, case-insensitive). A new `weddings.code_style` column
    (`simple` 6-char ~40-bit | `secure` 10-char ~60-bit, **default `secure`**)
    drives the generator (`cire/api/src/services/family-code.ts`), replacing the
    old `mintFamilyPublicId`. Migration `0010_wedding_code_style.sql` adds the
    column (back-fills `secure`); an idempotent, tenant-scoped operator function
    (`scripts/remint-family-codes.ts`) re-mints the live wedding's legacy codes.
  - **Regenerate-code endpoint (C2).** `POST /api/organiser/weddings/:weddingId/
    families/:familyId/regenerate-code` — owner-gated, verifies family ∈ wedding,
    and atomically (one D1 batch) rotates the code AND revokes the family's
    sessions (wires `sessionService.revokeAllForFamily`).
  - **Native Workers rate limiting (C1/C4).** `WorkersRateLimiterBackend` over the
    `CLAIM_RATE_LIMITER` binding (fail-closed on throw); wired for claim,
    account-link, and invite limiters (closes AL-S-L1). In-memory fallback in
    dev/test.
  - **Fail-closed IP keying (C4).** Cire's `getClientIp` now delegates to the
    hardened `@shared/rate-limit` helper with `trustCloudflare: true` — keys
    strictly on `cf-connecting-ip`, denies (429) when absent/malformed instead of
    bucketing on a spoofable fallback.
  - **CSRF origin guard (C5 / S-L3).** Origin validation on every state-changing
    method (POST/PUT/PATCH/DELETE) against the `WEB_ORIGIN` allowlist; 403 on
    missing/mismatch with a bounded rejection metric.
  - **Session rotation on link (C6).** A successful `POST /api/account/link` now
    rotates the guest session (mint new + revoke old in one batch, fresh
    Set-Cookie) — session-fixation defence.

## 0.6.0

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

## 0.5.1

### Patch Changes

- Local DB dev tooling — `db:reset` for cire:

  - `cire/db` `db:seed` now runs `scripts/cire-db-seed.sh`, which seeds the local
    D1 and re-points the bootstrap wedding owner from `CIRE_DEV_OWNER_PROFILE_ID`
    (dev convenience — migration 0006 seeds the `usr_REPLACE_BEFORE_PROD`
    placeholder); `db:reset` = wipe D1 + push + seed.
  - `cire/db` drizzle.config points `db:studio` at the local miniflare D1 sqlite.
  - `cire/api` local dev server (`local.ts`) re-points the bootstrap wedding owner
    from `CIRE_DEV_OWNER_PROFILE_ID` so the signed-in account owns it (the dev
    server uses an in-memory seeded DB, not the persistent D1).

## 0.5.0

### Minor Changes

- Cire: optional guest → OSN/Pulse account linking (backend).

  An invitee can now optionally attach their seat to a real OSN/Pulse account so
  they can see the invitation in Pulse and — within a family group — see other
  invitees' RSVPs. New `guest_account_links` table (per invitee) and
  `/api/account/link` routes: `POST` is the one deliberate dual-credential route
  (guest `cire_session` cookie binds the household, OSN access token names the
  account), `GET`/`DELETE` are guest-only. The POST resolves the OSN profile to
  its account id server-to-server over ARC; account id is S2S-only and never
  returned to clients. Linking is additive and opt-in — when no ARC key is
  configured the endpoint answers 503.

  Frontend (the guest-site "link my Pulse account" affordance) is deferred.

## 0.4.0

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

## 0.3.0

### Minor Changes

- Security hardening from the merge prep-PR review: fail-closed tripwire
  on the not-yet-multi-tenant-safe spreadsheet import (S-H1), RSVP
  event-invitation authz check (S-M1), RSVP payload bounds (S-L2),
  composite (wedding_id, uploaded_at) index for import-list pagination
  (P-W1, migration 0007), and fictionalised dev/seed fixtures (S-H2).

## 0.2.0

### Minor Changes

- Scaffold multi-tenancy: new `weddings` table, FKs from `families`,
  `events`, `imports`. Bootstrap row seeded by migration 0006 with a
  placeholder owner id (substituted with the real OSN profile id before
  the remote D1 push). Single-owner today; join-table for multi-owner
  deferred.

## 0.1.0

### Minor Changes

- Import cire as a sibling workspace under osn. Cire packages enter the
  monorepo with their existing surface area; auth/integration changes
  arrive in later phases.
