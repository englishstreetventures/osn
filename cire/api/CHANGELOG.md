# @cire/api

## 0.106.1

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/crypto@0.20.13
  - @shared/db-utils@0.16.6
  - @shared/observability@0.30.11
  - @shared/osn-auth-client@0.10.15
  - @shared/realtime@0.4.1
  - @shared/email@0.30.1

## 0.106.0

### Minor Changes

- 8f1d75f: `/api/support/open` takes a request for help from the invite and from cireweddings.com, which may call no other route of cire-api from a browser. Its read says whether the form may be offered, and its send opens a ticket with no profile on it, after a Turnstile check and at most 5 times a minute from one address. Without `SUPPORT_TURNSTILE_SECRET_KEY` the form stays shut on a deployed tier, and no tier opens it yet.

### Patch Changes

- 8f1d75f: A Turnstile secret Cloudflare does not know is now told apart from a bot: `verify` keeps Cloudflare's own codes when it answers outside 2xx, and cire-api logs `Turnstile refused our secret` with the gate's name.

  `createTurnstileVerifier` takes `refuseTestingSecret`, off by default, which refuses what Cloudflare answers under one of its published test secrets. cire-api sets it for the open support form wherever `OSN_ENV` is not `local`, and logs such a refusal the same way. A dev deploy refuses those secrets as `SUPPORT_TURNSTILE_SECRET_KEY`.

- Updated dependencies [8f1d75f]
  - @shared/turnstile@0.3.0

## 0.105.2

### Patch Changes

- Updated dependencies [a181b16]
  - @shared/realtime@0.4.0

## 0.105.1

### Patch Changes

- cac1044: The cire database refuses a value outside the set in `weddings.tier` and `tier_source`, `wedding_hosts.role` and `run_sheet_scope`, `families.source`, `guests.source` and `email_source`, and `tasks.due_source`. A migration adds a pair of triggers for each table. A new seat in `wedding_hosts` names its role: `owner`, `editor`, `viewer` or `helper`. The migration changes no stored row, and a row that already holds another value can still be edited. `tasks.status`, which the database already guards, declares `open` and `done` in the schema.
- Updated dependencies [cac1044]
  - @cire/db@0.64.1

## 0.105.0

### Minor Changes

- f3a09a5: cire-api serves support requests from hosts and vendors under `/api/support`, over a service binding to the Musubi support Worker. The routes are closed unless `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. On dev, a deleted account or profile, a removal of someone's Cire data and a purged wedding are queued in `support_forgets`, in osn-api's and cire's databases, until the Worker has twice confirmed that it forgot them. An account export holds the person's support tickets there. Production binds no support Worker, queues nothing for one and exports nothing from one. The Worker's `open` for Cire takes `begunAt`, and its `forgetPeople` a time for each person. `dev:cire` and `dev:osn` start the Worker locally.

### Patch Changes

- Updated dependencies [f3a09a5]
  - @cire/db@0.64.0
  - @shared/crypto@0.20.12
  - @shared/osn-auth-client@0.10.14

## 0.104.14

### Patch Changes

- fa7d111: The `cire-soft-shapes`, `cire-window-sizes` and `guests-speed` flows wait for a recorded reply to land, by the focus it gives back, before they go on. `cire-soft-shapes` records its reply on a seeded event and reads the badge in that guest's own row. `guests-speed` times a reply that no question stops. The local API servers and the suite's stand-ins hold an idle connection for 255 seconds, up from Bun's ten, so a request that reuses one after a short pause no longer meets `ECONNRESET`.

## 0.104.13

### Patch Changes

- 1862878: A migration deletes the entitlement rows the plan tiers replaced (`vendors`, `registry`, `capacity_500`, `capacity_1000`, `ai`). The wedding list's `entitlements` names `premium_templates` alone, the guest limit's 402 drops its `entitlement` field, and the portal reads a wedding listed with no tier as Ivory.
- Updated dependencies [1862878]
  - @cire/db@0.63.7

## 0.104.12

### Patch Changes

- Updated dependencies [2abc668]
- Updated dependencies [2abc668]
  - @shared/email@0.30.0
  - @shared/observability@0.30.10
  - @shared/crypto@0.20.11
  - @shared/realtime@0.3.16
  - @shared/osn-auth-client@0.10.13

## 0.104.11

### Patch Changes

- 588f6fe: Nothing changes on screen. Cire now sends and reads only your wedding's month,
  and no longer passes an exact date beside it.

  For developers: `@cire/db` stops declaring `weddings.wedding_date`; the column
  and its triggers stay in the database.

- Updated dependencies [588f6fe]
  - @cire/db@0.63.6

## 0.104.10

### Patch Changes

- e4a2fc0: RSVPs take dietary needs only under the consent wording the invite and the portal show now. `POST /api/rsvp` answers 422 to dietary needs sent with an older `consentVersion`, or none, and with an older attestation for a plus-one; the organiser's save answers 422 `dietary_attestation_outdated`. A yes or a no with no dietary needs still needs no version. Replies already stored under an older wording keep it, and their dietary needs still show.

  - `@cire/api`: `dietary_consent_outdated` and the `consent_outdated` reason of `cire.rsvp.blocked` are gone. A member's dietary needs under an older version answer `consent_required`, and under none `plus_one_dietary_unavailable`, the code whose words on an older page ask for a reload.
  - `@cire/api`: a consent record goes with the last thing it covers. A yes or a maybe that leaves no dietary need, and no answer the record covers, clears it, as a no does, on the guest's save and the organiser's.
  - `@cire/invites`: a save refused with `consent_required` says "Your reply couldn't be saved. Please reload the page and try again."
  - `@cire/dietary`: the four dietary-only wordings are gone. What each one said is kept in the data map.
  - `@cire/db`: the dev seed's organiser reply names the current attestation.

- Updated dependencies [e4a2fc0]
  - @cire/dietary@0.3.2
  - @cire/db@0.63.5
  - @cire/places@0.3.0

## 0.104.9

### Patch Changes

- 4790f2a: Drop the `email_confirmations` table and the `guests.email_confirm_after` column, which nothing has read or written since guest emails stopped waiting for a confirmation.
- 4790f2a: Drop `tasks.assigned_host_id` and its index, which nothing has used since a task could have several holders. The organiser portal no longer reads the old one-assignee task shape.
- Updated dependencies [4790f2a]
- Updated dependencies [4790f2a]
  - @cire/db@0.63.4

## 0.104.8

### Patch Changes

- Updated dependencies [da357f4]
  - @cire/db@0.63.3

## 0.104.7

### Patch Changes

- 82cb68f: A reply shows "linked Musubi" under "Answered by" only while the guest who sent it still has a Musubi account linked. A one-off update takes the mark off earlier replies whose sender has since unlinked or deleted their account. Removing a guest from your guest list now also clears the stored mark on the replies they sent for others; your replies list already showed none there. The replies themselves do not change.
- Updated dependencies [82cb68f]
  - @cire/db@0.63.2

## 0.104.6

### Patch Changes

- ea2e5d3: Cire spells the sign-in account "Musubi" throughout. The organiser and vendor portals, the invitation, the hosts' privacy notice, the email stop pages and cire-api's error messages no longer say "OSN" or "musubi". The account-email notice on the invitation keeps its words.
- Updated dependencies [ea2e5d3]
  - @cire/guest-email@0.1.3

## 0.104.5

### Patch Changes

- 2af6a19: Every sign-in to Cire, from the host portal, the vendor portal or an invitation, asks for a musubi sign-in made in the last 12 hours. Someone whose sign-in is older signs in to musubi again. `beginLogin` takes a `maxAge`, and `completeLogin` checks the ID token's `auth_time` against it.
- Updated dependencies [2af6a19]
  - @shared/osn-auth-client@0.10.12

## 0.104.4

### Patch Changes

- 1ebd7a9: The kept item an account erasure answers now links the hosts' privacy notice. The cire stack gives cire-api the marketing site's origin as `MARKETING_ORIGIN`.

## 0.104.3

### Patch Changes

- e4550bc: An organiser can preview ten changes a minute to a wedding's guest list or schedule, apply ten and revert ten, each counted apart. Past that the route answers 429 with `Retry-After: 60` and stores nothing. The host portal keeps the edits or the chosen sheet and says to wait a minute and try again. A preview's body is at most 1 MB, an apply's 64 KB and a revert's 1 KB.

## 0.104.2

### Patch Changes

- 1c4bf32: A household that comes back when a change is reverted keeps its invite code where one is kept, and stays deactivated if it was; otherwise it gets a new code. A change of every invite's code style is refused while another change to the wedding is being saved. The preview of an upload says how many households will use the invite codes in the file.
- Updated dependencies [1c4bf32]
  - @cire/db@0.63.1

## 0.104.1

### Patch Changes

- 352fc4f: The change history's date test passes in an `en_AU` locale, and the money tests drop the formatters they build with a swapped `Intl`, so the tests after them read their own.

## 0.104.0

### Minor Changes

- 29f3a9b: A guest who saves their email address on a wedding invitation now gets an email at it, usually within minutes, and the page says that it is coming. An address that was unsubscribed gets the request to confirm instead, at most once a day. An email that Resend does not take waits and goes later, for up to 72 hours, and the operator is told through Cloudflare the first time a day that guest email fails for a reason.

  Every guest email now counts against the day's limits: 1,000 from one host, 5 to one mailbox over every wedding, and 2 from one host to one mailbox. Emails that follow a guest's own save count on the wedding and its creator instead of a host, and take at most 3 of a mailbox's 5. A mailbox is counted without its `+tag` at every domain. On a deployed tier the sample wedding sends no email of this kind, and a Resend key sends guest email alone: every other cire-api email also needs `CIRE_OTHER_EMAIL_ENABLED`.

### Patch Changes

- Updated dependencies [29f3a9b]
  - @cire/db@0.63.0
  - @cire/guest-email@0.1.2
  - @shared/email@0.29.0

## 0.103.3

### Patch Changes

- f5a355c: Listing a vendor and sending its invite again share four limits per UTC day, counted in the database: 3 invites to one mailbox, 2 from one organiser to one mailbox, 20 from one organiser and 20 for one wedding. Past any of them, both routes answer 429 `invite_day_limit`, and My vendors says to try again tomorrow. Both routes take only a valid email address and store it trimmed and in lower case. The claim email opens "Hi," and shows nothing an organiser typed. Both routes need `CIRE_OWNER_NOTICE_MARK_SECRET`, which every deployed tier holds.
- Updated dependencies [f5a355c]
  - @cire/db@0.62.5
  - @shared/email@0.28.6

## 0.103.2

### Patch Changes

- e052d25: A budget total is saved only in the currency it was typed in. `PUT …/budget/total` requires the `currency` beside the number, and answers 409 `budget_currency_changed`, saving nothing, when the wedding is in another. The Budget page then shows the new currency, keeps the last total typed and says why it was not saved.

## 0.103.1

### Patch Changes

- 71f074f: Marking a household's code as sent is one database write, with a read only to name a
  refusal. Once the host preview household is set up, "Preview invite" reads it
  and the wedding's events in two queries.

## 0.103.0

### Minor Changes

- 433e5a6: Settings shows a wedding's plan with how many guests and people it uses of its limits, to owners and co-hosts alike. An owner sees each higher plan there, what it adds and its limits, and can upgrade to it or use a code. A wedding over a limit is told that everyone keeps their place. Settings also says which style new household codes are made in, and links an owner to the page that changes it.

  The upgrade dialog says a price is "paid once", as setup does. When a price does not load it says so in an alert with "Try again", which reads it again in place; opened again, it shows no failure from the last time. A code that takes a wedding to Crimson from Settings puts the focus on the plan's heading.

  The warning before every code is re-minted is a `Notice`, under the heading "Change the codes' style".

  For API callers: `GET …/settings` answers `codeStyle`, and with `?include=plan` a `plan` with the tier, the counts of guests and people, and every tier's limits.

## 0.102.8

### Patch Changes

- 1d75af0: A daily sweep deletes a finished upgrade refund record seven years after its last change. A refund still being made, or one that failed, keeps its record.

## 0.102.7

### Patch Changes

- 7106eb0: The stop link in the daily RSVP summary email works until its recipient turns the summary off and on again. `host_rsvp_notices.digest_generation` goes up each time the summary is turned back on, and each link is signed with it and with the recipient's seat on the wedding, so it stops nothing for a seat given later. A `v1` link holds neither: it reads as generation 0 of whichever seat the person holds. A link says "Done" only when it turned a summary off; when there was none to turn off it says so, on one page. Links do not expire.
- Updated dependencies [7106eb0]
  - @cire/db@0.62.4

## 0.102.6

### Patch Changes

- cc8c5d7: The couple's enquiry inbox shows a vendor's reply or quote when they come back to the tab, with the pages they loaded, the open conversation, their draft and the focus kept, and a screen reader says that the message has arrived. An enquiry open at the time stays open while the wedding has it. After a reply the enquiry takes its date and place from the server: the answer to a couple's reply carries the enquiry beside the message, and a later quote already in the inbox stays. A reply to an enquiry deleted while it was on its way answers 404 `enquiry_not_found`. Load more reads the inbox again first when its rows are out of date, and a server error on it keeps the inbox, the open conversation and the draft. Opening an enquiry redraws only the rows that change.

## 0.102.5

### Patch Changes

- 9badc4c: A money gift charges the amount the guest typed, in every currency. A currency's decimals come from one table in `@cire/places/amount`, not from the browser, which gave the forint, the rupiah and others none in some versions and charged a hundredth of the gift. The guest site sends the text as typed and the API reads it with the same function, sends Stripe the figure Stripe expects for the króna, the Ugandan shilling and the ariary, and records a refund in the gift's own units, never as more than the gift. The amounts on offer, the least and the most suit the size of the currency. Budgets and quotes read the same table, and a budget total goes up to 9,000,000,000,000 minor units.
- Updated dependencies [9badc4c]
  - @cire/places@0.3.0

## 0.102.4

### Patch Changes

- a69a316: A gift whose dispute the couple won stays received when Stripe delivers the dispute's opening late or twice. The gift records when the newest dispute they won was opened, in `won_dispute_created_at`. A gift held by a bank's inquiry is received again once the inquiry closes, and a refund is recorded when it is made while a gift is held, or as the dispute opens or closes in the couple's favour; a lost dispute already ends the gift refunded.
- Updated dependencies [a69a316]
  - @cire/db@0.62.3

## 0.102.3

### Patch Changes

- eb204bd: One cause of the API's Miniflare tests failing together on a busy machine is fixed. Miniflare could wake one D1 call with the signal meant for the call before it, and every later call in the file then failed. The tests now take Miniflare from one shared helper that waits for the right reply. Two time budgets grow as well: every case in the main D1 file gets the file's 30 seconds, where newer ones had 5, and the deletion replay file goes from 30 seconds to 120. Nothing that ships changes.

## 0.102.2

### Patch Changes

- 359eb4e: A starter task keeps a date when the wedding moves later. An overdue one stays overdue on the new date, both when the settings or schedule change and when a done task is reopened. A date is cleared only when the wedding moves nearer and the new date has already passed, or when it has no month or event left to count from.

## 0.102.1

### Patch Changes

- Updated dependencies [278f799]
  - @shared/temporal@0.4.0
  - @cire/db@0.62.2
  - @shared/crypto@0.20.10
  - @shared/db-utils@0.16.5
  - @shared/email@0.28.5
  - @shared/feature-flags@0.3.24
  - @shared/observability@0.30.9
  - @shared/osn-auth-client@0.10.11
  - @shared/rate-limit@0.4.8
  - @shared/realtime@0.3.15

## 0.102.0

### Minor Changes

- 5d77b91: The RSVPs read and a host's save say, for each reply, whether its dietary needs may be passed to the caterer (`toldToCaterer`): the guest is attending and still on the event, a consent record is on file, and the household's invitation stands. It is the rule `catering.csv` already follows.

## 0.101.4

### Patch Changes

- f827515: Squash the cire D1 chain into a fresh baseline. The 18 migrations after the baseline of 2026-12-18 move to `migrations-archive/long-lived/` under the same names and bytes, so dev and production take no extra write. `migrations/0001_initial.sql` now builds the whole schema in 210 schema writes, one per table, index and trigger, against 245 before; the cost line stays at 250. A local database built from the old chain still migrates once it holds every moved file (`CHAIN_STARTS` gains `20261218011039_seating_floor.sql`). The tests that replay a moved migration now read the long-lived chain.
- Updated dependencies [f827515]
  - @cire/db@0.62.1

## 0.101.3

### Patch Changes

- Updated dependencies [7ea04fa]
  - @shared/db-utils@0.16.4
  - @shared/crypto@0.20.9
  - @shared/osn-auth-client@0.10.10

## 0.101.2

### Patch Changes

- 93e8191: The local dev server adds two weddings, one per code style, with claim codes from the real generator when `CIRE_LOCAL_MINTED_CODES=1`, and logs each household's code and guest page as it starts. It also starts again on a `CIRE_LOCAL_DB_PATH` file it has already seeded.

## 0.101.1

### Patch Changes

- Updated dependencies [9e00f84]
  - @cire/envelope@0.2.0

## 0.101.0

### Minor Changes

- 817674b: Every list of a wedding's events, the guest invite and the exports included, is in date order: by the day and clock time each start is written with. `changes/preview` also answers `loses`, `eventsChanged`, `replyRemoves` and `budgetLinesLost`, and `changes/apply` answers `createdEventIds`. A change that clears an event's address, dress code, palette, links or end time warns about it. A row of the change history names the events it touched when there are at most three. A wedding keeps the last 10 restore points for changes to its events and the last 10 for all others, and a reverted change takes none of those places. A revert whose restore point is gone answers 409 with the reason `restore_point_gone` and changes nothing, and one for a change the wedding does not have answers 404. `GET /events` answers the change revision in a `Change-Revision` header, and `GET /guests` lists each guest's events in date order. The guest site can read `Retry-After` on a refused request, so it says how long to wait.

## 0.100.0

### Minor Changes

- 55103a1: cire-api is bound to the Musubi AI Worker on dev. It can run a feature through it, ends what a host lends a wedding when their seat goes, and has a purged wedding forgotten, from a queue it sends until the Worker answers: 200 rows a call and at most 1,000 a daily run. `CireAi.endAccess` ends up to 200 loans and forgets up to 200 weddings in one call, in place of `endLoans` and `forgetGroup`. An operator's route, on dev and local alone, sends one probe. A host's removal of their Cire data takes at most 6 owner seats a call, always whole weddings, and answers `not_finished` until the rest are gone. An account's erasure takes at most two owned weddings a call where the Worker is expected, and three elsewhere.

### Patch Changes

- Updated dependencies [55103a1]
  - @cire/db@0.62.0
  - @shared/crypto@0.20.8
  - @shared/osn-auth-client@0.10.9

## 0.99.1

### Patch Changes

- 4374bb1: The Crimson upgrade describes one place to plan with everyone involved and message vendors, and the envelope for the invitation. It no longer lists premium invite frames, since every frame is free.
- 4374bb1: The upgrade dialog says above its payment button that an upgrade is one payment and no subscription, and Gold's description names the run sheet.

## 0.99.0

### Minor Changes

- 56d021d: The guests import takes WithJoy's import template or its "Export All Guests" file as it is. The preview says what the file holds and which columns stay behind, asks which event everyone is invited to, and asks about each guest it cannot be sure of. A later export updates the same guests and undoes nothing set in Cire. Contact details, replies, tags and answers in the file are never stored.

  A guest can move to another household and keep their reply, answers, seat, address, plus-one and linked account, through such a file or a revert. A move, or a guest's removal, ends the invite sessions that chose them and those in the household they leave that chose nobody. A before-image holds each guest's ID in WithJoy. A revert finds a household by its id or invite code and a guest by their id, never by name, and a guest it brings back keeps that id.

  A Cire guests sheet with two households of one name keeps them apart. The change history counts guests who move.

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
  - @cire/db@0.61.0

## 0.97.1

### Patch Changes

- Updated dependencies [7de8190]
  - @shared/osn-auth-client@0.10.8

## 0.97.0

### Minor Changes

- 951d5ec: A Cire event can hold the city it is in and that city's country (`place` on each event, `City` and `Country` in the events sheet and the event exports), both or neither. The host finds the city by typing in the event's form, from a list the portal serves itself; a new event takes the city's time zone, and a saved one keeps its own. Guests are not sent either.

  `@cire/places` gains the country names both the API and the portal read, and a list of towns with its search. `@cire/ui`'s `Combobox` gains `chosenOnly`, which takes only a value the caller's `meantBy` names. It also tells `onChange` how the value changed, and draws no panel when it has no row and `empty` is blank.

### Patch Changes

- Updated dependencies [951d5ec]
  - @cire/places@0.2.0
  - @cire/db@0.60.0

## 0.96.0

### Minor Changes

- 30e5a16: `POST /vendors/:vendorId/book` books a vendor, writes their budget line and ticks the checklist's venue task in one batch, all or none, and answers a receipt. `POST /vendors/:vendorId/unbook` takes that receipt and puts all three back, leaving alone any part changed since, and the task while another vendor of the service is booked. Either answers 409 `booking_changed`, with nothing written, when what the page showed has changed.

### Patch Changes

- Updated dependencies [30e5a16]
  - @cire/db@0.59.1

## 0.95.0

### Minor Changes

- c9d6fcc: `PUT …/settings` on the Cire API takes `startingCurrency: { from, to }`, which moves a wedding's currency only while it still holds `from` and has no budget. It holds every rule about the country, currency, month and reply-by date to the row as it is written, takes a body of at most 4 KB, and 60 saves a minute from one person.
- c9d6fcc: An owner who buys a Cire plan in setup comes back from Stripe to setup, whether they paid or cancelled: `POST …/upgrade/session` takes `"setup"` as `module`.
- c9d6fcc: A Cire wedding can hold the country its couple are based in (`country` on `PUT …/settings`, an ISO 3166 code or null), checked with the currency against the one list in the new `@cire/places`, and `PUT …/settings` refuses a new month that is already over (`wedding_month_in_past`); a new wedding starts in setup at its partner page, with a country page before the month.

### Patch Changes

- c9d6fcc: The cached D1 and Worker tests run again when `@cire/places` changes, and a change to that package alone deploys the Cire API.
- Updated dependencies [c9d6fcc]
  - @cire/db@0.59.0
  - @cire/places@0.1.0

## 0.94.6

### Patch Changes

- e6fa56d: The daily sweeps of guest sessions, organiser sessions, vendor claims, stale import previews, RSVP changes and the realtime subscribe budget delete 500 rows a statement, with a cap a night for each tier and a warning when a sweep reaches it. The error line of a scheduled job that fails names the job. A D1 bind error names the types bound and no value, and an answer from D1 that is not JSON is left out of its error.

## 0.94.5

### Patch Changes

- 8809077: A starter task no longer gets a due date that has already passed when the couple choose their wedding month, add a first event or move the wedding. It is left with no date, and gets one if the wedding later moves far enough away. A task that was already overdue keeps its date until the wedding moves. Adding tasks from the starter checklist first checks that the wedding has not moved since the dialog opened, and shows the new dates to check when it has. A task somebody else removed in the meantime is not added back, and the keyboard stays on Add throughout.

## 0.94.4

### Patch Changes

- 8c0e817: A crop save writes the crop and `updatedAt` only. An invite image upload answers the whole customisation, as the other invite writes do.

## 0.94.3

### Patch Changes

- 2bcbc84: On bun:sqlite (the local server and the fast tests) a batch now runs as one transaction, as it does on D1: no other request's write lands between its statements, and a statement that fails undoes the ones before it. D1 batches are unchanged.

## 0.94.2

### Patch Changes

- 0bb1d1e: Hold every wedding, host, household, guest, event and invite time as an exact moment (`Temporal.Instant`), and move the last `Date` calls in `cire/api` and `cire/db` to Temporal. What a row stores does not change.
- 0bb1d1e: Writes that decide from an earlier read now check again as they write: withdrawing an invite, an event's picture, a guest's address, wedding settings, creating a wedding, and the daily guest-data sweep.
- Updated dependencies [0bb1d1e]
  - @cire/db@0.58.1

## 0.94.1

### Patch Changes

- Updated dependencies [9a59724]
  - @cire/theme@0.3.20

## 0.94.0

### Minor Changes

- 5d624f4: Anyone in a vendor's organisation can read a couple's enquiry, answer it and send a quote under their own name; only its admins can claim a listing or change it. An enquiry to a listing an organisation owns opens a conversation as it is sent, unless the organisation's plan sends enquiries by email. One the messaging service does not take is kept for a daily run to deliver.

  While a couple's first message waits, a line stands in place of the reply box: it says that we have emailed the message and they can write again once the vendor joins, when an email to an unclaimed listing went, and otherwise that the message has not reached the vendor yet. A vendor reads when an enquiry is still opening or goes out by email. The couple see the name of whoever writes for the vendor, and colleagues see each other's names; someone on the reader's own side with no name shows as "Your co-host" or "A colleague".

  A message sent again after a failure is kept once, and a quote replaces only the price its sender had seen. A message holds up to 8,000 characters. When the person who started a conversation deletes their account before anyone else has written in it, both sides see that it has ended.

  The claim page says what failed when a claim does not go through or the invite cannot be opened, and keeps the invite so it can be tried again. The email about a new enquiry to a listing an organisation owns links to the vendor's Enquiries page. The hosts' and vendors' privacy notices say who at a vendor sees and answers an enquiry.

### Patch Changes

- Updated dependencies [5d624f4]
  - @cire/db@0.58.0

## 0.93.0

### Minor Changes

- a8ad9e8: An app is on for one profile, not for a whole account. osn-api keeps one record for each profile and app, `profile_apps`, and a migration fills it from the consents and app enrolments people already have. `GET /authorize` signs a person in as the one profile that has the app on. It shows the profile picker when several have it on, and for one of our own apps when none does and the account has more than one profile; `prompt=none` then answers `account_selection_required`. `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, and the sign-in page says what the app will know for none, one, and two or more. Connected apps in Musubi lists each profile's apps, shows the profile's handle, whole and on a line of its own, on an app two profiles have on, names each Revoke by its app and profile, and revokes an app for that profile alone: `DELETE /oidc/connections/:clientId` now needs `profileId`. The data export gains `profile_apps`, and its `oidc_consents` keeps only the consents no profile has an app record for.

  A person signs in to Cire as their account's main profile, with no picker. Cire's co-host search suggests main profiles, and adding a co-host by the handle of another profile answers that no such handle exists. Where a page sent a person to another of their profiles for a seat, it now asks them to write to us, says what for, and that it comes before they remove their data. When the list of weddings a host can open fails to load, Remove my Cire data says so and offers it again. The vendor portal sends a person with no organisation to Musubi's Organisations page and says to create one as their main profile. When an operator's replay after a database restore deletes a profile again, Cire hears of that profile and no other.

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @shared/observability@0.30.9
  - @shared/crypto@0.20.7
  - @shared/email@0.28.4
  - @shared/realtime@0.3.14
  - @shared/osn-auth-client@0.10.7

## 0.92.4

### Patch Changes

- Updated dependencies [8bdc74e]
- Updated dependencies [8bdc74e]
- Updated dependencies [8bdc74e]
  - @cire/db@0.57.4
  - @cire/theme@0.3.19

## 0.92.3

### Patch Changes

- 05708b2: The checklist sorts tasks by when they are due: overdue, the next 30 days, no date yet, then a closed line for each later month. A strip of names narrows it to one person's tasks, and two people of one name show their handles. On a wide screen the tasks per month up to the wedding stand beside the list, and a task's details open there. Ticking a task keeps the keyboard focus on it. The drag handles are gone, and so is `PATCH /tasks/reorder` in cire-api.

## 0.92.2

### Patch Changes

- 3a936ac: An event's Pinterest and map links are checked when the events editor saves: each is blank or an http(s) link, trimmed, and a save with any other is refused and says which link to mend.
- 3a936ac: Amounts, quantities and exchange rates in the CSV downloads print as numbers when they are below zero, so a spreadsheet can add them up.
- 3a936ac: A spreadsheet upload with a header and no rows is refused, and an upload that deletes an event or a household applies only when the request sends back the counts its preview showed. The preview says how many invitations go with what a change deletes. An apply or a revert commits only while its own change is still there and in the state it was read in.
- 3a936ac: A wedding's name is stored on one line, and every email's subject is one line: line breaks and control characters become a space, and the characters that reorder text or take up no room are removed. The joiners that emoji and some scripts need stay. A new name must show at least one character; a name already stored never stops another setting from saving.
- Updated dependencies [3a936ac]
  - @shared/email@0.28.3

## 0.92.1

### Patch Changes

- eb8817e: An organiser can make 120 My vendors changes a minute, 10 of them listing a vendor or sending its invite again; past either, the answer is 429. A vendor is listed in the directory once: a second `list-in-directory` for it answers 409 `vendor_has_listing`, with nothing written or sent.

  An organiser can send a vendor's invite again from My vendors, to the same address or another, for as long as nobody has claimed the listing. The new link lasts 7 days and carries the vendor's current name. A link sent to a different address stops working. While a listing holds 5 links made in the last 24 hours, `POST …/vendors/:vendorId/invite` answers 429 `invite_limit`, and My vendors says so; a link whose email did not send counts. A different address is saved all the same and stops the links sent to the old one: the answer adds `addressChanged: true`, and My vendors says the old link has stopped working. `GET …/vendors` names the address an invite can go to again as `inviteEmail`. A vendor that is already listed does not offer "List in directory", and the form asks for an address before it lists one. When an invite fails after its form has closed, a toast names the vendor and says why. When no answer comes within 30 seconds, My vendors says the invite may have gone and reads the list again.

  The claim email links the vendors' privacy notice and gives the address for questions. The notice says that a claim link stops sooner when the couple changes the address the invite goes to, and that the couple see the address the invite goes to until the listing is claimed.

  An organisation keeps one directory listing when two people save its first one at the same moment, or when a save and a claim for it land together: the later save updates the listing, or answers 409 while a claim waits, and a claim for an organisation that has just gained a listing answers 409 `org_has_listing`. A listing's details and its categories are saved together or not at all, and a category named twice in one save is stored once.

- Updated dependencies [eb8817e]
  - @shared/email@0.28.2

## 0.92.0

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

## 0.91.2

### Patch Changes

- e5dd910: A cron trigger this version does not know now runs nothing and logs an error, instead of running the daily job. The retired-account hand-back also runs at 04:30 UTC on an hourly trigger, ready for a later release to declare one.

## 0.91.1

### Patch Changes

- 0c47140: The Budget shows what is paid, agreed and estimated against your total, lists the payments due with a Mark paid button, and opens an item's details beside the list where there is room and under its row on a phone. A quote counts as estimated until its vendor is booked or a final price is set. Items keep the order they were added in, and the API's reorder route for them is gone.

## 0.91.0

### Minor Changes

- 3f0b660: A reply of not coming now holds no dietary requirement, whoever records it. The API names what a host's reply would delete and refuses it until the host has confirmed each kind over the reply they were shown, and refuses any reply saved over one that has changed since it was opened. Hosts' forms can read one reply at a time: the event's questions, the answers they may see and the kinds they may not. A migration clears the dietary requirements, and the consent record nothing else stands on, from replies already declined. The guest privacy notice says so, and says that answers behind a maybe show again once the reply is a yes.

  Hosts can write the couple's questions in the portal. Guests → Questions lists what each event asks, and an owner or editor of a Gold wedding adds, rewords, orders, retires and deletes the questions and their choices there. The form that records a reply asks them too: a host enters a guest's meal, answers and dietary requirements under one confirmation that the guest agreed, and is told what a no would delete before it is saved. The RSVPs table leaves out the dietary requirements of a guest who has declined, in its rows and its search.

  The warning on a guest list or schedule change now counts every household answer the change deletes, those left with nobody coming or no consent behind them included. The landing page's demo RSVP wraps its dietary pills on a phone, as the real form does, and `DietaryPresets` takes `wrap` as a yes or no.

  When a host adds dietary requirements, a meal or an answer to a reply that holds the guest's or household's own consent, both records are now kept: theirs stays as they made it, and the host's confirmation is stored beside it with its version, time and OSN profile id. The guest's or household's next tick covers everything and removes the host's. Until then their consent box opens unticked, and the couple sees the reply as entered by a host.

  A host's no, or a plus-one's maybe, is refused when something it would delete arrives while it is being saved, whether or not the save names the reply it was made over. The API sends no dietary requirement for a declined reply, and a daily run clears any still stored. The Questions page says that a choice is taken, and beside a choice it counts only the answers the couple may read.

  The buttons on Guests → Edit, and the count on Guests → Households, keep clear of the page's tabs at every window width.

### Patch Changes

- Updated dependencies [3f0b660]
  - @cire/db@0.57.3
  - @cire/dietary@0.3.1

## 0.90.4

### Patch Changes

- a1cdb34: The vendor, enquiry, claim, session, account link and guest email tables hold their times as `Temporal.Instant`, through the `instant` column. A stored time keeps its value, and so do the answers, links and exports made from it.

  - A household's or an organiser's session, and a vendor claim link's preview, count a stored expiry that cannot be read as expired.
  - These columns take a `Temporal.Instant` or null, and throw for anything else.
  - A slow hand-off to Zap that fails after its claim ran out leaves the next attempt's claim and chat alone.
  - An owed vendor email stays owed when the listing gains an address while the daily sweep runs.

- Updated dependencies [a1cdb34]
  - @cire/db@0.57.2

## 0.90.3

### Patch Changes

- Updated dependencies [96a51d7]
  - @cire/db@0.57.1

## 0.90.2

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/observability@0.30.8
  - @shared/crypto@0.20.6
  - @shared/email@0.28.1
  - @shared/realtime@0.3.13
  - @shared/osn-auth-client@0.10.6

## 0.90.1

### Patch Changes

- 14f7643: Mutation runs and end-to-end runs on a Mac wait for one turn shared by every worktree. A mutation run starts four test runners, three for `@cire/api`, and gives each mutant at least 30 seconds beyond its expected time, so a busy machine does not report mutants as killed by timing them out. A second stop signal within 15 seconds does not cut short the end-to-end suite's shutdown.
- Updated dependencies [ddb81e3]
  - @cire/theme@0.3.18

## 0.90.0

### Minor Changes

- cd7c0ab: A budget line can be linked to one of the wedding's vendors. My vendors shows each vendor's lines with the Budget's own quote, actual and payments, and the Budget names each line's vendor. A line can be linked or unlinked from either side, and My vendors or an enquiry can add one. Deleting the vendor leaves the line and its payments.

  Adding a vendor to the budget makes one line however often it is pressed, from an enquiry or from My vendors. A further line needs its own name and starts with no quote. When an unlinked line in the vendor's category is already there, the portal asks whether it is theirs before it makes another.

  When a vendor's quote and their line's differ, both are shown, and the line takes the vendor's only when the couple press the button that says so.

  Marking a vendor as Booked offers the starter checklist's booking tasks that are still open, none of them ticked.

  The owner's budget download has a Vendor column.

### Patch Changes

- Updated dependencies [cd7c0ab]
  - @cire/db@0.57.0

## 0.89.0

### Minor Changes

- c2b3ae5: A couple can send a vendor the facts they need with an enquiry: the dates of any of their events, the events' names, the area and a guest number. Nothing is chosen for them, and the composer shows exactly what the vendor will get before Send. The vendor reads it in the inbox row, on the enquiry and in the enquiry email, as it was when it was sent; a detail left out is not mentioned. The portal never adds an event's venue, address or map link, and stops one typed as the area. A send that finds a co-host has already written to that vendor now says so. The enquiry records which wording the couple saw when they chose to send an event's name. Both privacy notices say what an enquiry sends.

### Patch Changes

- Updated dependencies [c2b3ae5]
  - @cire/db@0.56.0
  - @cire/dietary@0.3.0
  - @shared/email@0.28.0
  - @shared/observability@0.30.7
  - @shared/crypto@0.20.5
  - @shared/realtime@0.3.12
  - @shared/osn-auth-client@0.10.5

## 0.88.0

### Minor Changes

- 728fc47: Cire's starter checklist leads with the tasks a late couple may have missed.

  When a wedding is close enough that the usual date of some starter tasks has passed, the dialog lists those tasks first, under "Check these first". None is ticked. One the couple ticks is added with no due date, so it never shows as overdue, and moving the wedding later or earlier never gives it one.

  For API callers: `POST …/tasks/templates/:templateId` takes an optional `undated`, keys to add with no due date, beside `items`. A key in both is added once, with none. A body without it works as before.

## 0.87.6

### Patch Changes

- Updated dependencies [ac4c88f]
  - @cire/theme@0.3.17

## 0.87.5

### Patch Changes

- 60a6e09: The claim response's RSVP summary declares its dietary presets as the same closed list the RSVP schemas use.

  The three suites that drive the dietary picker share one viewport stub.

  The invite builder's first read and crop save send the organiser to sign in when the session has ended, as its other saves do.

## 0.87.4

### Patch Changes

- 30b61f5: The seating, RSVP, guest question, task, budget and FAQ tables hold their times as `Temporal.Instant`, through the `instant` column. A stored time keeps its value, and so do the answers and exports made from it.

  - A stored time that cannot be read counts as 1970, so one bad row leaves the rest of the budget and task exports whole.
  - These columns take a `Temporal.Instant` or null, and throw for anything else.

- Updated dependencies [30b61f5]
  - @cire/db@0.55.3

## 0.87.3

### Patch Changes

- 77595bc: "Email me a daily summary" on the Overview is a switch, not a checkbox: it saves as you press it, and it keeps keyboard focus while it saves. The pages behind the email's stop link say "turn on" and "turn off" to match.
- 9e04756: Every write of a host's RSVP notice row reads their seat in the same statement and never moves the row's time back, so no row is made for a host whose seat has gone and a replay of a digest stop can trust the time. A reply carries the "signed in" mark only while the member's Musubi link stands as the reply is written.
- 9e04756: A host's stopped RSVP digest and a guest's unlink of their Musubi account outlive a restore of the database. Each one that changed something writes a record outside it, after the answer where the Worker can wait for it, and the replay after a restore applies it again. A record that cannot be written is logged and the change stands. The replay of an account's erasure, or of its removed guest links, now leaves a row made once that request had finished, a new link, seat or session mark among them. While the restore's stop stands, the daily RSVP digest sends nothing, and the next run covers the days between, up to seven. A person can change their digest switch 10 times a minute.
- d5ea041: A household code an owner replaced stays replaced after a restore of the database. `families.code_changed_at` holds when a code was last replaced; a new code for one household, and a re-mint, each leave a record outside the database once written, or when the write failed. The replay after a restore gives a household whose restored code is older than its record a new code, shown as not yet sent, and moves the wedding to the re-mint's style. One profile can give households new codes 10 times a minute in each Worker instance. A sign-in, a "sent" mark, an "opened" mark and a new code each take effect only on the code they were made for, and the later of two re-mints decides every household's code and the wedding's style. Copying a household's message in the portal says so when that household has a new code, and shows the new one. Removes the unused script that re-minted legacy codes. The database refuses a code style or a household kind outside the values cire writes.
- d5ea041: A repeated unsubscribe, unlink, address removal, removal of an account's links, digest stop or new household code leaves one record outside the database for each Worker instance that served it, the newest, and the replay after a restore counts repeats as one read. The Worker carries an address removal, an unsubscribe, an unlink, a digest stop and a new household code through to its record even when the browser hangs up.
- 53e845b: A guest's unsubscribe that changes something is recorded outside the database, and the deletion replay applies it after a restore. A live replay run ends every organiser and household session and clears every link's account address, and guest emails wait while the restore's stop stands: a send reads it before it starts and again before each later batch. A household session renewed by an account link is minted only while the session it replaces still stands and has not expired.
- Updated dependencies [d5ea041]
- Updated dependencies [9e04756]
- Updated dependencies [53e845b]
- Updated dependencies [d5ea041]
  - @cire/db@0.55.2
  - @shared/db-utils@0.16.3
  - @shared/crypto@0.20.4
  - @shared/osn-auth-client@0.10.4

## 0.87.2

### Patch Changes

- aa7498f: The registry, gift, payout, upgrade and unlock code tables hold their times as `Temporal.Instant`, through a new `instant` column type in `@cire/db/instant`. A stored time keeps its value, and so do the answers and exports made from it.

  - A stored time that cannot be read counts as 1970, so one bad row leaves the rest of the gift export whole. So does a Stripe event's time that cannot be read.
  - An `instant` column takes a `Temporal.Instant` or null, and throws for anything else.
  - A lost Stripe dispute refunds its gift even when the notice that opened the dispute arrives at the same moment.
  - Marking a failed contribution as thanked answers 404, as hiding its note does.

- Updated dependencies [aa7498f]
  - @cire/db@0.55.1

## 0.87.1

### Patch Changes

- Updated dependencies [341325e]
  - @shared/db-utils@0.16.2
  - @shared/feature-flags@0.3.23
  - @shared/observability@0.30.6
  - @shared/osn-auth-client@0.10.3
  - @shared/rate-limit@0.4.7
  - @shared/turnstile@0.2.47
  - @shared/crypto@0.20.3
  - @cire/theme@0.3.16
  - @shared/email@0.27.7
  - @shared/realtime@0.3.11

## 0.87.0

### Minor Changes

- 2c307d0: An account's oldest profile is its main profile, for good. Musubi marks it "Main profile" in Settings and in the account menu, and lists it first. No one can change which profile is main, and no one can delete a single profile for now: the Delete button is gone, `POST /profiles/:profileId/default` is removed, and `POST /profiles/delete` answers 409 `profile_delete_unavailable`. `GET /profiles/list` names the main profile as `mainProfileId`, and `@osn/client` exposes it. When an operator's replay after a database restore deletes a profile again, the profile's app consents and authorization codes go with it, and Cire deletes the guest links it made. If the account's consent to Cire named that profile, Cire also signs out the account's other profiles. A new profile is always younger than every other on its account, and creates sent together never take an account past its profile cap. When a profile is deleted while an app signs in as it, `GET /authorize` answers as for the account's current consent, or for none, and `POST /authorize/decision` answers 400 `invalid_request`. Cire refuses a revoke that names both an account and what becomes of a profile's guest links with 400 `invalid_request`.

### Patch Changes

- f44f333: Cire: times on the nights the clocks change now follow one rule in every zone, in the spreadsheet import, the schedule editor and a task's clock time. An event typed at 2:30 in an hour that comes twice is the first 2:30; one typed in an hour that is skipped moves past the gap (in the Americas it was stored an hour early). An RSVP deadline in Santiago, Nuuk and Scoresbysund stays open for the whole of its last day on the night the clocks go back. Undoing a change leaves an event's stored time as it was.
- Updated dependencies [2c307d0]
  - @shared/observability@0.30.5
  - @shared/crypto@0.20.2
  - @shared/email@0.27.6
  - @shared/realtime@0.3.10
  - @shared/osn-auth-client@0.10.2

## 0.86.1

### Patch Changes

- 9c163d5: Move to Bun 1.5.0 and bun-types 1.5.0. The shared tsconfig no longer asks for declaration output, which no package emits, and the guest site's test type check runs the Astro content mapper. The host portal writes event dates as "Sat, 14 Nov 2026" whatever locale data the browser has.
- @cire/db@0.55.0
  - @cire/dietary@0.2.1
  - @cire/envelope@0.1.10
  - @cire/guest-email@0.1.1
  - @cire/invite-frames@0.3.0
  - @cire/theme@0.3.15
  - @shared/crypto@0.20.1
  - @shared/db-utils@0.16.1
  - @shared/email@0.27.5
  - @shared/feature-flags@0.3.22
  - @shared/legal@0.2.3
  - @shared/observability@0.30.4
  - @shared/osn-auth-client@0.10.1
  - @shared/rate-limit@0.4.6
  - @shared/realtime@0.3.9
  - @shared/turnstile@0.2.46

## 0.86.0

### Minor Changes

- 3c45f58: A wedding has a month in place of a date. In Settings the couple choose a month and a year, or leave it "Not decided".

  The starter checklist's due dates count from the first event in or after that month, or from the month's 1st until there is one. With no month they count from the first event of any kind. Saving the month, or adding, moving or removing an event, moves the open tasks whose dates the couple have not set. When this ships, the dates already on such tasks move once to match.

  The Overview and the rail's wedding card count down to the next event of any kind and name it. With no event ahead they show the month. A wedding with neither shows "No month yet", and an owner gets a way to set it. An event's name in Arabic or Hebrew reads from its own side in both places.

  For API callers: `GET` and `PUT …/settings` carry `weddingMonth` (`YYYY-MM`, or null for not decided), and the starter preview answers `countsFrom`, the day its dates count from. `weddingDate` is still answered and accepted for now: settings answer it as the month's 1st, a save that sends it alone sets the month it falls in, and the preview answers it with the value of `countsFrom`. The settings file in a wedding's download has the row "Wedding month" in place of "Wedding date".

  New for owners: `PUT /api/organiser/weddings/:weddingId/onboarding` saves how far a couple is through setup, and `GET /api/organiser/weddings` answers `setup` for a wedding in setup. No page uses either yet.

### Patch Changes

- Updated dependencies [3c45f58]
  - @cire/db@0.55.0

## 0.85.1

### Patch Changes

- 3d7f92b: Vendor quotes are read and shown in the wedding currency's own minor unit in the organiser and vendor portals: a quote of 50,000 yen is stored as 50,000, not 5,000,000. A vendor's quote names its currency, and cire-api refuses one the couple has since changed. Neither portal takes or prints a quote until it knows the currency. The hosts' and vendors' privacy notices say the vendor sees the wedding's currency.

## 0.85.0

### Minor Changes

- c56c46c: The guest editor marks a guest who is invited to no event, in words, and counts them. Pressing the count goes to the next one, and so does a button in the row it went to. The preview of a save and of a spreadsheet import says how many guests are invited to nothing and names the first five. Nothing is ticked for the host, and saving works as before.

  A spreadsheet import that leaves a hand-added guest in place keeps their invitations, and their plus-one's.

  The guest editor's bar keeps Add household clear of the sub-tabs at every panel width.

## 0.84.0

### Minor Changes

- 4795c74: Rename Cire invitation designs to frames across the catalog, database, API, guest site, host portal, landing page and E2E flows, and add the free Atelier frame alongside Classic and Gala.

### Patch Changes

- Updated dependencies [4795c74]
  - @cire/db@0.54.0
  - @cire/invite-frames@0.3.0
  - @cire/theme@0.3.15

## 0.83.1

### Patch Changes

- @shared/crypto@0.20.1
  - @shared/db-utils@0.16.1
  - @shared/email@0.27.5
  - @shared/feature-flags@0.3.22
  - @shared/observability@0.30.4
  - @shared/osn-auth-client@0.10.1
  - @shared/rate-limit@0.4.6
  - @shared/realtime@0.3.9

## 0.83.0

### Minor Changes

- b86b34c: Everyone who can read a run sheet can print it and download it as a CSV file. The page and the file hold only what that person sees on screen, say when they were made and that they are a snapshot, and give every time on its own clock. The wedding archive holds the run sheet as `run-sheet.csv` too. The hosts' privacy notice says that a teammate can keep a copy.
- 92ca632: Owners and editors can edit a checklist task's notes from its row, and type @ to mention someone on the wedding. The checklist and the run sheet show the mention as that person's name and mark the reader's own with "(you)". `tasks.csv` and the wedding archive print the name too. A helper who sees only their own tasks is given the names of people mentioned in those tasks' notes.

## 0.82.1

### Patch Changes

- Updated dependencies [a79ea92]
  - @cire/theme@0.3.14

## 0.82.0

### Minor Changes

- d806f5a: Vendors mark the days they are available, tentative, booked or blocked on a calendar in the vendor portal, and couples see in the directory whether each vendor is free for each of their events. Opening a listing shows the vendor's calendar with the couple's event days marked. Booked and blocked days both reach a couple as Unavailable.

### Patch Changes

- Updated dependencies [d806f5a]
  - @cire/db@0.53.0

## 0.81.1

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.

## 0.81.0

### Minor Changes

- 2135816: The host portal's module rail names the plan on each locked row and counts what needs the host on the Guests, Checklist and Vendors rows. The replies, tasks and vendors each come from one shared read, and the replies stay live while the tab is in front. cire-api's `GET …/rsvps` now has its own per-user read limit of sixty a minute, apart from the export allowance. The other cire apps, and `@cire/ui`'s test stylesheet, gain the `--dur-count` motion token.

## 0.80.0

### Minor Changes

- 9855965: Seating: arrange the room on the floor. Editors switch the floor to Arrange room to drag, nudge and turn tables and features, add tables (several round tables at once), a dance floor, stage, bar or doors, resize the room, and undo or redo each layout change. Arrange room is offered on any device with a fine pointer or a screen wider than a phone's, whatever the zoom. Several tables arrive in one request and leave in one on undo. Spacing problems show as outlines on the floor and in every status line, the daily arranging limit gets its own words without a reload, and deleting a table asks first in a dialog and keeps a table someone sat at meanwhile. The API gains an all-or-nothing layout batch, feature routes, shaped and placed table creation, bulk table create and empty-table delete routes, an `ifEmpty` table delete, a per-user layout limiter, and a per-wedding daily budget of 20,000 D1 rows for room arranging, refused 409 `layout_budget`. `@cire/db` adds the `seating_layout_budget` table (migration `20261220154621_seating_layout_budget.sql`). `@cire/vendor` takes the same `--lift-ink` and `--floor-flag` tokens, so its ramps stay identical to the host portal's.
- 03403db: Seating: seat guests on the floor. `PUT /seating/plans/:planId/seats` moves up to 100 guests of one plan in one all-or-nothing batch, each entry naming where the guest stood, and refuses a stale batch with 409 `seating_changed`. Seat, reorder and table edits now spend the wedding's daily layout budget and the per-user layout limiter. A deleted table can be put back with its guests (`POST /seating/plans/:planId/tables` with `seats`, answering the guests it could not seat again in `notReseated`), a table delete can name who sits there (`{expect}` body; `?expect=1` says one was sent, so a body that is lost or cannot be read is refused 400 rather than read as none), and the chart sends the wedding's households and each guest's `householdId`.

  The portal's seating libraries take the new API: the chart's households, a seat at a named chair, several seats at once, a table put back with its guests, and a delete that names who sits there. Seat, seats, table delete and put-back, list adds and table order join the one undo history with the floor's changes, each refused write put back on screen with its reason, and a table put back under a new id is followed by every step and every write still waiting, table moves and feature deletes included. A redo of a table delete is one delete naming the guests at their chairs (`?expect=1` beside the body), and a single seat's undo goes to where the guest was saved. New pure helpers find a household's party, the best run of neighbouring free chairs, the tables that fit it best, and the guests to offer beside one just seated; Seating opens on Floor on a device that can arrange in a window at least 720 px wide. The daily-limit message now says "seating changes".

  On the floor, an editor now seats guests in Seat guests: the selected table's chairs are buttons (arrow keys go round, Enter opens a chair's menu to move, replace or take off its guest, or to seat someone on an empty chair; a bottom sheet on a touch phone), guests drag onto a chair or a table, and Not seated groups guests by household, each headed by the household's name as typed, with "Seat N together", which picks the household, previews the chairs it would take, tags the tables that fit it and dims those that cannot, and suggests up to three tables in a banner that floats over the floor's card, so the floor never moves. After one guest of a household is seated, a quiet "Seat Di beside Cy" offer follows the status words. One Undo and Redo pair sits at the right of the status row for List, Seat guests and Arrange room, and Ctrl/Cmd+Z works across the page. The delete dialog now says Undo brings the table back.

  `@cire/ui`'s `Button` gains a `toggle` variant for a pill that is on or off by itself: `quiet`'s rest unpressed, and pressed (`aria-pressed="true"`) a `--brand-wash` ground, a `--brand-ink` edge and the body ink. The wash is an inset shadow, so it moves with the edge and the ink on `--dur-fast`; where an app sets neither brand token the edge falls back to the accent ink and no wash is drawn. The household toggle in Seat guests uses it.

  The seating flow now opens Seating from the sidebar on Floor, seats a household on Hall's floor (a drag onto a chosen chair, the offer beside a guest just seated, "Seat 2 together" previewed from a chosen chair, a keyboard swap, undo and redo of each, a table deleted and put back with its guests), reloads and reads the chairs back from the database, and saves `cire-seating--together-preview.png` and `cire-seating--seated.png`. List's seat, move and add steps read the status words those writes now give.

### Patch Changes

- Updated dependencies [9855965]
  - @cire/db@0.52.0

## 0.79.5

### Patch Changes

- Updated dependencies [d5258a4]
  - @shared/crypto@0.20.0
  - @shared/osn-auth-client@0.10.0

## 0.79.4

### Patch Changes

- 7b60479: An owner who starts an upgrade from the run sheet or the seating plan comes back from Stripe to that module, not to Overview.

## 0.79.3

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.
- Updated dependencies [c231d41]
  - @shared/crypto@0.19.2
  - @shared/observability@0.30.4
  - @shared/osn-auth-client@0.9.5
  - @shared/email@0.27.4
  - @shared/realtime@0.3.8

## 0.79.2

### Patch Changes

- 2e1e73e: Cire seating gains a Floor view beside List in the host portal: the plan on screen drawn as a room, read-only. Tables sit at their stored places, or where an automatic layout finds room; each chair shows its guest's reply, first names show on hover or selection, and a panel under the room lists the chosen table's chairs in words. Spacing problems (overlaps, anything past the wall and, in a room with real sizes, walkways under 1 m) are listed in words. List and Floor swap through a view transition that keeps the parts both views share in place, and every control in the view clears the stuck view bar when it takes focus. The E2E seed gains a second plan in a real-size room, and the seating flow checks the floor.

## 0.79.1

### Patch Changes

- @shared/crypto@0.19.1
  - @shared/osn-auth-client@0.9.4

## 0.79.0

### Minor Changes

- f0ef9f2: Cire seating gives every seated guest a chair. One migration adds the room's shape and size to plans, kind, place, rotation and side split to tables, a chair to each seat and a table of room features, with triggers that hold one guest to a chair. Seating takes the lowest free chair or the one named; a capacity change renumbers the chairs and, once the host confirms, sends the guests past it back to Not seated. Both seating CSVs gain a Seat column, the portal and print sheet show "Seat N", and a copied plan keeps its chairs, layout and features.

### Patch Changes

- Updated dependencies [f0ef9f2]
  - @cire/db@0.51.0

## 0.78.2

### Patch Changes

- 4d06c65: Squash the cire D1 chain into a fresh baseline. The nine migrations after the November baseline move to `migrations-archive/long-lived/` under the same names and bytes, so dev and production take no extra write. `migrations/0001_initial.sql` now builds the whole schema in 182 schema writes, one per table, index and trigger. The cost line rises from 200 to 250 schema writes, 50 above the new baseline. A local database built from the old chain still migrates (`CHAIN_STARTS` gains `20261119132712_registry_retired_accounts.sql`). Three data-migration tests now replay the long-lived chain.
- Updated dependencies [4d06c65]
  - @cire/db@0.50.4

## 0.78.1

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- Updated dependencies [76d47c6]
  - @shared/crypto@0.19.0
  - @shared/db-utils@0.16.0
  - @shared/email@0.27.3
  - @shared/osn-auth-client@0.9.3
  - @shared/rate-limit@0.4.5
  - @shared/realtime@0.3.7
  - @shared/feature-flags@0.3.21
  - @shared/observability@0.30.3

## 0.78.0

### Minor Changes

- b7e26d6: Retire Cire's own Stripe path for wedding upgrades; the billing Worker sells and settles every one. cire-api no longer mounts `POST /api/stripe/platform-webhook` whatever it holds, and `createApp` loses the `stripePlatformWebhookSecret` and `requireDistinctStripeSecrets` options and the `platform webhook not mounted: …` log. The daily cron no longer reconciles upgrades on Cire's own Stripe account and runs 13 sweeps with or without a Stripe key. The old upgrade service, its price catalogue (`upgrade-catalogue.ts`, `PURCHASABLE_TIERS`) and the six Stripe calls only it made go; the session body takes its tiers from `PAID_TIERS`. An upgrade start that finds an open purchase on Cire's own Stripe account answers 409 `processing` and logs `upgrade start held by a purchase on Cire's own Stripe account` at error, rather than closing it; the daily `upgrade refunds waiting for a person` count also counts such a refund still `refunding`. `cire.upgrade.purchase.settled` loses the `unpaid` and `failed` outcomes.

  `@cire/db` gives both `billing_shape` columns an app-side default of `billing_worker`; the SQL default and the CHECK are unchanged, so there is no migration. `@shared/infra` drops `STRIPE_PLATFORM_WEBHOOK_SECRET` from dev cire-api's secrets (production still forbids it) and `stripe_platform_webhook_url` from `dev-hosts`. `@cire/infra` and `@tools/e2e` stop setting the secret. `@cire/host` and `@cire/landing` change comments only.

### Patch Changes

- Updated dependencies [b7e26d6]
  - @cire/db@0.50.3

## 0.77.2

### Patch Changes

- cf13059: The first guest email a wedding sends to an address is the email itself: no address is asked to confirm before it.

  An unsubscribe from an email to an address deletes the address from every guest of that wedding who has it, and keeps only its hash. At Gmail it also takes the same address spelled with dots or a `+tag`, and at Outlook.com, Hotmail, Live.com, Fastmail and Proton the same with a `+tag`; anywhere else, only that exact address. `guestMailbox` in `@cire/guest-email` folds spellings at those providers alone, for the unsubscribe and for the limits on asking. Whoever adds the address again, the next thing it gets is an email that asks it to confirm, and nothing else until someone who reads that mailbox does. The invitation tells the guest that the address was unsubscribed and has to be confirmed, and the guest list, the guest editor and the spreadsheet import tell the hosts. A linked musubi account that keeps that address stops too, and the hosts are told nothing of it: the guest reads as linked, and gets nothing while the link stands.

  An unsubscribe from an email to a linked musubi account deletes the address cire keeps from the account and stops every email about the wedding to that guest. It takes no address off the guest list, and the address the email went to gets nothing but a request to confirm, wherever it is. Signing in to cire does not start the emails again. Another address on the guest's invitation stays there and gets nothing until someone gives it again and it is confirmed; another guest who has it keeps their emails. The hosts are told that the guest stopped their emails, on the account's own guests alone, and never see the account's address: a host who finds it on a guest, or types it on one, gets no warning, and a preview and a send read for that guest as for any address. A send reads `linked_account` for a guest mailed at a linked account, whatever holds that address.

  A confirmation lifts the stop of a guest's own address, made from an email to their linked account, only when it was asked for that guest. A guest's cap on opt-outs counts no row kept for a stopped link. A send reads each guest's suppression rows once, and the host guest list returns one row per guest.

  Hosts cannot remove the link between a guest and their musubi account (`DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link` is gone). The guest still can.

  Nothing reads or writes `guests.email_confirm_after` or the `email_confirmations` table, and a later release drops them.

- Updated dependencies [cf13059]
  - @cire/db@0.50.2
  - @cire/guest-email@0.1.1
  - @shared/email@0.27.2

## 0.77.1

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @cire/db@0.50.1
  - @shared/db-utils@0.15.4
  - @shared/observability@0.30.2
  - @shared/osn-auth-client@0.9.2
  - @shared/realtime@0.3.6
  - @shared/crypto@0.18.12
  - @shared/email@0.27.1

## 0.77.0

### Minor Changes

- ca45152: Sell wedding upgrades through Cire's billing Worker. cire-api's upgrade routes mount wherever the `BILLING` binding is and sell only while `WEDDING_UPGRADES_ENABLED` is `"true"`: the catalogue lists the Worker's products (Gold 79.00, Crimson 149.00, Crimson from Gold 70.00), and the start opens, reuses or replaces a page through the Worker's `purchase`, settling the wedding's open purchase first when the Worker says its page cannot go out, all within one 20-second budget. The return poll settles a pending purchase before it answers and has its own limiter, 30 a minute per organiser. The `upgradePrices` option and the `STRIPE_UPGRADE_PRICE_*` vars are gone; the platform webhook mounts on its own condition and only settles purchases sold before, logging `platform webhook not mounted: …` when its secret equals the Connect one on a deployed tier. On the Bun server, `POST /` takes the local billing Worker's purchase changes as JSON from a loopback peer, under a `Host` that names the server.

  `@cire/infra` turns `BILLING_PURCHASE_ENABLED` and `WEDDING_UPGRADES_ENABLED` on for dev (off for an investigation stage). `@shared/infra` forbids `STRIPE_PLATFORM_WEBHOOK_SECRET` on production cire-api. `@shared/dev-urls` gives the local billing Worker `BILLING_EVENTS_URL` and cire-api the flag under portless with TLS. `@tools/local-billing` takes an `https://*.localhost` `BILLING_EVENTS_URL`. `@tools/e2e` buys and refunds Gold through the local billing Worker, opening each page where the portal spends none of the organiser's shared export allowance, and drops the Stripe stand-in's platform checkout.

## 0.76.2

### Patch Changes

- Updated dependencies [c19c5a2]
  - @cire/envelope@0.1.10

## 0.76.1

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.
- Updated dependencies [bf774ad]
  - @shared/realtime@0.3.5

## 0.76.0

### Minor Changes

- 99ff893: Cire settles a wedding upgrade the billing Worker holds the payment for. On dev, cire-api consumes the Worker's purchase changes and grants the tier, or claims the refund, and tells the Worker what it recorded. Each purchase and refund record says who holds its payment. A daily count logs the refunded upgrades whose wedding still holds the tier, so a person can lower it. The billing package and Worker answer the Checkout session's id when a purchase starts, and list the products on sale with their prices; one whose price names no amount is listed as not available. Nothing starts a purchase through the Worker yet.

### Patch Changes

- Updated dependencies [99ff893]
  - @cire/db@0.50.0

## 0.75.5

### Patch Changes

- e8692e1: The RSVP form asks the couple's questions and the meal. Each guest who is coming answers for themself, the household answers its own questions once, and nothing is required. One tick covers the dietary requirements, meal choices and answers of everyone it names, and it unticks when someone new joins them, or when something new is given over an earlier agreement. A guest can clear any answer, and a no removes that guest's answers and says so first; the guest privacy notice says the same. A save sends only what was changed on the form. When another phone changed a reply or an answer meanwhile, the form stays open and says whose and what. The dietary pills wrap into rows at every width, phones included and in the read-only form too, instead of scrolling sideways.
- Updated dependencies [e8692e1]
  - @cire/db@0.49.2
  - @cire/dietary@0.2.1

## 0.75.4

### Patch Changes

- deaf98f: The E2E suite and `bun run dev:cire` run Cire's real billing Worker against a local Stripe in place of a hand-written stand-in. The local cire-api and osn-api take a `*.localhost` origin for `BILLING_HTTP_URL`.

## 0.75.3

### Patch Changes

- 4aadff4: Turn `declaration` off in cire-api's type-check config, so `bun check` prints no exported route factory's inferred Elysia type. With it on, that printing ran Bun's checker out of stack in some task orders and failed the check.

## 0.75.2

### Patch Changes

- 152114f: Changing a Musubi account's email now reaches cire: osn-api asks cire-api to end the account's cire sessions and drop the old address from its guest links, and the next cire sign-in stores the new one. The change also deletes the account's OIDC authorization codes in flight, as signing out everywhere else does.

  A retry of an email change whose change is already stored is answered with the new address at every step that could refuse it, and asks cire again.

  Deleting one profile of an account ends that profile's cire sessions too, with `profile_deleted` as the `trigger` of `osn.auth.cire_session.revocations`, and so does a replay of osn-api's deletion records that deletes the profile again. The profile's guest links go to the profile the account last signed in to cire with and keep their address.

  Every request that ends cire sessions is sent up to twice more when cire fails, times out or answers 5xx, and `osn.auth.cire_session.revocations` counts each profile's last answer, with `email_changed` a new `trigger`. The tries of one request carry one random `requestId`, and cire acts on one of them alone, so a cire sign-in made in between stands. A run, its profile lookup included, stops after 25 seconds and counts one `timeout`.

  Neither a revoke nor a sign-in writes a guest link that already holds the address it would leave there.

  A cire sign-in must begin after its profile's last revoke. cire keeps the latest time it was asked, whatever order the requests arrive in, for an hour, and a sign-in that came back to cire by then makes no session and stores no address; `cire.organiser_session.created` counts it as `revoked`.

- Updated dependencies [152114f]
  - @cire/db@0.49.1

## 0.75.1

### Patch Changes

- 0219166: Move the billing Worker into the cire stack. `@shared/billing-worker` holds the Worker for any product, built from a catalogue the product supplies, and names its metrics `osn.billing_worker.*`. `@cire/billing` holds Cire's vendor plans and the entry the cire stack deploys as `billing-api-cire-<stage>`, at `billing.cireweddings.com` on production and `billing.cire.<DEV_DOMAIN>` on dev, with `billing-db-dev` and `billing-db-prod` adopted by the cire stack. cire-api binds it inside the stack. The musubi stack declares neither the Worker nor its database, and osn-api's `BILLING` binding waits for englishstreetventures/osn#2773. The musubi, zap and pulse stacks' tests skip billing Worker changes.

## 0.75.0

### Minor Changes

- 6437210: After a restore of `cire-db`, an operator replays cire-api's deletion records: `POST /internal/deletion-records/replay`, behind a bearer secret (`CIRE_DELETION_REPLAY_SECRET`, at least 32 characters) the operator puts on the Worker for one run and deletes after; without it the route answers 501. A replay call (`since`, `restoredAt`, `run`, `dryRun` and, after the first, `cursor`) applies again each account erasure, guest-link removal, wedding delete or restore and guest address removal the records hold, bounded to the ids they list and to 40 D1 statements a call; it holds from the purge each wedding left soft-deleted with an owner seat, lists in the run's operator list what the records cannot settle, and answers counts, flags and the cursor to go on from. A release call (`release`, up to 200 hold keys, and `dryRun`) frees held weddings for the purge. It refuses, in order: a body neither shape takes (422), the secret off (501), a bearer missing or wrong (401, or 429 once its address has spent ten a minute), no bucket (501 `no_bucket`), a window out of bounds, a cursor that is not one or a repeated key (400), then a live call without `sweep/stop` (409 `sweeps_not_stopped`), a window past 700 records (409 `window_too_large`) and a cursor outside the window (409 `window_changed`). New counters `cire.deletion.replay.records` and `cire.deletion.replay.holds`. The daily wedding purge now skips a wedding a replay holds, and waits while `sweep/stop` stands in the deletion-record bucket or the bucket cannot answer; the hold's helpers are in `services/deletion-replay-holds.ts`.

### Patch Changes

- 6437210: The deletion replay after a restore of `cire-db` now:

  - sends a live account's stages to D1 as one batch, and a wedding's guarded write with its hold as another, so each subject's writes land together or not at all; one statement deletes every wedding an account's records list, so an account costs at most 33 statements;
  - carries a restored guest account link's email stop to its seat before it deletes the link, as the live removal does, and clears the confirmation-ask counts that name an erased account's profiles;
  - charges a dry call the reads it sends (`CIRE_REPLAY_DRY_COST`), while still sending an account too big for a live call to the operator;
  - ends a `too_large` account's organiser sessions, one statement, and leaves the rest to the operator;
  - keeps a guest's address the guest gave themselves at or after the restore's end, sending the guest to the operator `refused`, and clears and suppresses an organiser's newer address;
  - takes only the seats and guest account links created before the restore's end, and in an account's clean-up and its clearing of wedding deleters touches only rows written before then, so what a person who erased their Cire data does after the restore stays;
  - counts the route's refused bearers on `cire.deletion.replay.bearer_refusals` by `result`;
  - reads its bearer from each request's `env`, and so does the operator's erasure, so each follows its secret as it is put and deleted.

  The daily wedding purge logs `wedding purge held after a restore` at error level once a standing hold among the due weddings is more than 7 days old (`REPLAY_HOLD_OVERDUE_S`).

- Updated dependencies [6437210]
- Updated dependencies [6437210]
  - @cire/db@0.49.0
  - @shared/db-utils@0.15.3
  - @shared/crypto@0.18.11
  - @shared/osn-auth-client@0.9.1

## 0.74.0

### Minor Changes

- 29ffbe2: Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. The log row is the claim on an email, so two sends at once mail nobody twice and a send cut off leaves nothing unlogged. Confirmation emails are limited per mailbox in each wedding and, each day, per mailbox over every wedding, per host profile, and per host profile and mailbox. A send tells the host that an address was asked to confirm, never what came of it; the log keeps that. The emails show the wedding's name only when it is a plain name.

  A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. A stop made there covers every seat of that account in the wedding, and stays with the seat when the guest unlinks. When a host takes the link off, or a linked guest is deleted and added again, the guest's own address is confirmed afresh before any other email. So is an address a linked guest had earlier, unless another guest still has it. `POST /api/account/link` links only the guest the account names, or on a confirmation (422 `other_guest_matches` or `confirmation_required`, then `confirmedGuestId`), and a new host route, `DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`, takes an account off a seat.

  Adds the `guest_comms_log`, `email_confirmations` and `email_confirmation_asks` tables, `guests.email_confirm_after`, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, an index on `owner_notice_budget.day`, and the optional `CIRE_GUEST_LINK_SECRET`. `@shared/osn-auth-client` reads `email_verified` and gives a relying party only a proven address. osn-api's session revoke to cire names the account as well as the profile. The guest and host privacy notices name Resend and say how guest email works.

  On the invitation, the musubi link box asks "Are you {guest}?" when the account's name is another guest's or nobody's, and switches the household to the guest it suggests on a yes. The "Wedding emails" box says when emails to the address are stopped, with "Start emails again", and when they go to the linked account instead. The API tells it with `member.delivery` on the claim, restore and member-choice answers, and `delivery` on a saved address and an unlink. The unsubscribe and confirm links each have their own pages, the limit included, and share a shell with the reply digest's stop page. The guest privacy notice has a section on emails about the wedding, every email document says its language, and paragraphs on the legal pages stand apart.

  A guest's email address may not start or end with a dot, or hold two together, in the part before the `@`, with or without a `+tag`. The invitation, the guest editor and a sheet refuse one; an address already stored stays as it is, and the guest editor checks only one the organiser changed.

### Patch Changes

- Updated dependencies [29ffbe2]
  - @cire/db@0.48.0
  - @shared/email@0.27.0
  - @shared/osn-auth-client@0.9.0
  - @cire/guest-email@0.1.0

## 0.73.0

### Minor Changes

- cf828a6: The API lets a couple on Gold ask guests their own questions with the RSVP, per event: a meal choice, a pick from a list, a yes or no, or free text. Guests answer through the claim and RSVP routes, for themselves, the household and a plus-one, and an organiser can record answers for them. An answer is stored only under a consent wording that names it, and shows only while its reply attends under that consent. A household sees its own answers whether or not a question is still asked, and can clear them at any tier. Co-hosts read the answers with meal counts; owners download `rsvp-answers.csv`, `catering.csv` and `catering-totals.csv`, and find them in the wedding download. `seating.csv` gains Meal, Dietary and Dietary Notes columns, and lists a plus-one straight after the guest who brought them; a line under its button on the seating chart says the file includes meals and dietary needs. Renaming a plus-one clears their answers with their dietary needs, the yearly guest-data sweep deletes answers, and `grant-tier.ts --lower` refuses a wedding that holds answers unless told `--allow-answers`. The RSVP routes read at most 256 KB of a body and the question routes 32 KB, and answer 413 past that. The database holds a reply's status and consent source to their known values. The logger redacts free-text answers. No screen asks a question yet. The invite's dietary consent wording is unchanged and comes from `@cire/dietary`; the RSVP sheet's Save draws with the shared button, so it presses as Cancel beside it does.

### Patch Changes

- Updated dependencies [cf828a6]
  - @cire/db@0.47.0
  - @cire/dietary@0.2.0
  - @shared/observability@0.30.1
  - @shared/crypto@0.18.10
  - @shared/email@0.26.3
  - @shared/realtime@0.3.4
  - @shared/osn-auth-client@0.8.28

## 0.72.0

### Minor Changes

- 8890164: Move every Elysia app to Elysia 2 (`elysia` 2.0.0-rc.7, `@elysia/cors`, `@elysia/openapi`, `@elysia/eden`, pinned exactly) and ship each API Worker with its routes compiled at build time by Elysia's AOT plugin, since Elysia 2's runtime compiler uses `new Function`, which workerd refuses. `@shared/infra` adds the plugin to every API Worker that declares an `aot` entry, refuses a Worker whose source imports `elysia` without one, refuses `ELYSIA_AOT_BUILD` as a var or secret name before it checks the secrets inventory, and gains the `bundle-worker.ts` helper the workerd tests and each API's `build` run. Each API Worker gains the `enable_weak_ref` compatibility flag, and builds its app, which claims the AOT manifest once per isolate, after every other step of its first build that can fail, so a failed build is retried by the next request. Unknown request properties are now dropped instead of answered with 422, and Elysia's own 404, 400 and 422 bodies are `problem+json`. pulse-api normalises responses with TypeBox; osn-api keeps the default normaliser, and its deletion-replay body is one object whose mixed or incomplete forms answer 422 from the handler. cire-api's error log `code` is now Elysia's lowercase error code or `unknown`. The `dev:wrangler` and pulse-api `deploy:*` scripts are removed: Wrangler's own build cannot serve these Workers.

### Patch Changes

- Updated dependencies [8890164]
  - @shared/observability@0.30.0
  - @shared/crypto@0.18.9
  - @shared/email@0.26.2
  - @shared/realtime@0.3.3
  - @shared/osn-auth-client@0.8.27

## 0.71.4

### Patch Changes

- Updated dependencies [cb2ff53]
  - @shared/crypto@0.18.8
  - @shared/osn-auth-client@0.8.26
  - @shared/observability@0.29.1
  - @shared/email@0.26.1
  - @shared/realtime@0.3.2

## 0.71.3

### Patch Changes

- 4924f5b: Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.
- Updated dependencies [4924f5b]
  - @cire/db@0.46.2
  - @shared/crypto@0.18.7
  - @shared/db-utils@0.15.2
  - @shared/osn-auth-client@0.8.25

## 0.71.2

### Patch Changes

- Updated dependencies [914df0d]
- Updated dependencies [914df0d]
  - @shared/email@0.26.0
  - @shared/observability@0.29.0
  - @shared/crypto@0.18.6
  - @shared/realtime@0.3.1
  - @shared/osn-auth-client@0.8.24

## 0.71.1

### Patch Changes

- Updated dependencies [d2a9e58]
  - @shared/realtime@0.3.0
  - @cire/db@0.46.1
  - @cire/dietary@0.1.8
  - @cire/envelope@0.1.9
  - @cire/guest-email@0.0.4
  - @cire/invite-designs@0.2.15
  - @cire/theme@0.3.13
  - @shared/crypto@0.18.5
  - @shared/db-utils@0.15.1
  - @shared/email@0.25.1
  - @shared/feature-flags@0.3.20
  - @shared/legal@0.2.3
  - @shared/observability@0.28.4
  - @shared/osn-auth-client@0.8.23
  - @shared/rate-limit@0.4.4
  - @shared/turnstile@0.2.46

## 0.71.0

### Minor Changes

- 6928cab: The vendor portal gains a Billing view for each organisation, beside its listing, where an admin subscribes to Cire Vendor Pro through Stripe Checkout or manages an existing subscription through the Stripe customer portal. The view says where Vendor Pro stands (free, trial, active, ending, past due, on hold, ended or given by Cire), offers the plans only where there is nothing to manage, holds a returning customer to the currency they paid in, and after Checkout reads billing again until Stripe confirms the subscription. The listing view leads with one line when a payment has failed. Back from Stripe, the view opens the organisation the vendor's tab sent there. cire-api's billing read now says whether the enquiry gate is enforced, and Checkout and the customer portal now return to the portal's root saying only how the vendor left Stripe, with no organisation in the address.

## 0.70.5

### Patch Changes

- @shared/crypto@0.18.5
  - @shared/osn-auth-client@0.8.23

## 0.70.4

### Patch Changes

- @shared/crypto@0.18.4
  - @shared/osn-auth-client@0.8.22

## 0.70.3

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/crypto@0.18.3
  - @shared/db-utils@0.15.1
  - @shared/email@0.25.1
  - @shared/feature-flags@0.3.20
  - @shared/legal@0.2.3
  - @shared/observability@0.28.4
  - @shared/osn-auth-client@0.8.21
  - @shared/rate-limit@0.4.4
  - @shared/realtime@0.2.37
  - @shared/turnstile@0.2.46
  - @cire/theme@0.3.13

## 0.70.2

### Patch Changes

- 7434743: Delete prose comments, as `landmines-style/no-comments` requires. One-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and the `@license` header stay. No code changes.
- Updated dependencies [7434743]
- Updated dependencies [5d337e7]
  - @cire/db@0.46.1
  - @cire/dietary@0.1.8
  - @cire/envelope@0.1.9
  - @cire/guest-email@0.0.4
  - @cire/invite-designs@0.2.15
  - @cire/theme@0.3.12
  - @shared/crypto@0.18.2
  - @shared/osn-auth-client@0.8.20

## 0.70.1

### Patch Changes

- Updated dependencies [ff2d5cc]
  - @shared/db-utils@0.15.0
  - @shared/crypto@0.18.1
  - @shared/osn-auth-client@0.8.19

## 0.70.0

### Minor Changes

- a83dff2: cire-api asks the billing Worker about vendor organisations over the `BILLING` service binding, which the cire stack declares on dev and investigation stages only. With `VENDOR_BILLING_CHECKOUT_ENABLED` on, `GET /api/vendor/orgs/:orgId/billing` answers an organisation's billing state and plans to any member, and `POST …/billing/checkout` and `…/billing/portal` answer a Stripe URL to an admin. The currency must be exactly `AUD` or `INR`, the return URLs come from the vendor portal's origin, and a Worker refusal keeps its own code. `VENDOR_BILLING_INR_ENABLED` lists INR prices.

  With `VENDOR_BILLING_ENFORCED` on, an enquiry to a listing whose organisation does not hold `vendor_pro` is sent as an email, with the couple's address and Reply going to them, and no thread in Cire; `vendor_enquiries` gains `routing` (`thread` or `email`) for it. When billing cannot answer, after a second try inside the first call's 3 seconds, the enquiry opens as for a subscriber. Opening an email enquiry again once its organisation subscribes turns it into a thread. The daily hand-off asks the gate too, and sends a buffered enquiry to an organisation without `vendor_pro` as an email without the couple's address or a reply-to, asking the vendor to subscribe. The email path refuses with 409 `vendor_cannot_receive`, 503 `couple_email_unavailable` or 409 `couple_email_missing` before any write. Two opens of one listing at once answer the same enquiry. Dev turns the routes on and leaves the gate and INR off; production declares none of it.

  A refused email stays owed (`email_due_at`) and the daily run tries it again, up to five a run, least recently tried first; it is given up (`email_failed_at`) after five refused sends, or at once when its listing has no address. A retry carries the couple's address only for an email routed at open whose creator still holds a seat on the wedding. `vendor_enquiries` also gains `email_carries_address`, `emailed_at` (so an email is sent once), `email_attempts` and `handoff_until` (so one writer at a time hands an enquiry to Zap).

- d70c3d7: The couple is told before they send when a vendor replies by email. `POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/reach` answers `{ listing: { id, repliesByEmail, canReceive } }` from the same gate answer the open path uses, to an owner or editor of a Crimson wedding, behind a per-user limiter of its own (`enquiryReachLimiter`, 20 a minute), for live listings only. It writes nothing; it is a `POST` so the origin guard covers it, since each read may cost a billing call. The enquiry composer reads it when it opens, and aborts the read if it closes first: under the message box, above Send, it says "This vendor replies by email and will receive your email address." when that holds, and for a vendor that cannot take an enquiry it turns off the box and Send and says why. `POST …/enquiries` takes `repliesByEmailShown`, a boolean; an enquiry the gate would send by email without it answers 409 `replies_by_email` and writes, mails and posts nothing, and the composer then shows the line, announced, ending "Send again to go ahead.", with no toast, and sends again with it set. `cire.enquiry.disclosure_refused.count` counts those refusals. A new enquiry to a listing that is not live answers 404 before billing is asked.

  An email enquiry's thread shows what happened in place of a reply box: sending, sent with the sender's address (named as such to the other hosts), sent without it, or given up. The enquiry answer gains `emailed`, `emailCarriesAddress` and `emailFailed` for this, and every writer keeps `email_carries_address` true to the email that went: the sweep records an address-less retry as such, and its thread-to-email conversion keeps what an email already sent carried. `open` answers what the row holds after its send.

  The local dev server can answer the `BILLING` binding from a loopback stand-in (`BILLING_HTTP_URL`) and build the vendor chat client when `CIRE_LOCAL_VENDOR_CHAT` is `true`; both are forbidden on deployed tiers. The E2E suite runs cire-api with the vendor gate on, against billing and Zap stand-ins, and `cire-registry-money` enquires with a vendor before and after it subscribes.

### Patch Changes

- Updated dependencies [a83dff2]
- Updated dependencies [a83dff2]
  - @cire/db@0.46.0
  - @shared/email@0.25.0

## 0.69.3

### Patch Changes

- b8fc677: osn-api's ARC key ids carry one MAC, keyed from `OSN_ARC_KID_SECRET` alone; `INTERNAL_SERVICE_SECRET` keys none. `ArcKidSecrets` holds only `kidSecret`. A deployed osn-api refuses to boot while the kid secret is unset or shorter than 32 characters, and every osn-api while it equals `INTERNAL_SERVICE_SECRET`. The secret inventory requires it on osn-api, zap-api and cire-api on both tiers. Apps still take a 4-part key id when either MAC part verifies. zap-api logs once per app build when its kid secret is too short to check a key id.
- Updated dependencies [b8fc677]
  - @shared/crypto@0.18.0
  - @shared/osn-auth-client@0.8.18

## 0.69.2

### Patch Changes

- Updated dependencies [bffe977]
  - @shared/db-utils@0.14.1
  - @shared/crypto@0.17.17
  - @shared/osn-auth-client@0.8.17

## 0.69.1

### Patch Changes

- Updated dependencies [9c34059]
  - @shared/db-utils@0.14.0
  - @shared/crypto@0.17.16
  - @shared/osn-auth-client@0.8.16

## 0.69.0

### Minor Changes

- 8c83c61: An operator can erase a person's Cire data at their written request while they hold a wedding's payout account: `POST /internal/erase-cire-data`, behind a bearer secret (`CIRE_OPERATOR_ERASURE_SECRET`, at least 32 characters) the operator puts on the Worker for one run and deletes after; without it the route answers 503. The body names the account's profile ids; osn-api must place them all in one account (404 `unknown_account`, 409 `several_accounts`). Each live wedding the account alone owns needs a `delete` answer first (409 `open_actions`, naming each). The call records the request outside the database (kind `cire_data_erased`), then runs the account erasure in a new `all_but_payout` scope: everything an account's erasure takes, organiser sessions, guest account links, Stripe OAuth states, budget rows and every column naming the profiles, except each owner seat that holds a live wedding's payout account beside another owner, which keeps its notice row and the wedding's record of who holds the account. It answers 202 `not_finished` past three owned weddings, and once done names each wedding whose seat it kept, with its Money gifts link. It deletes only a wedding the person answered `delete` for: one the account comes to own alone during the call keeps its seats and the next call asks, and "Remove my Cire data" now does the same. Each wedding a seat went from re-reads its members and closes the person's sockets. New counter `cire.operator_erasure.requests`. The hosts' privacy notice says what an emailed request keeps.

### Patch Changes

- Updated dependencies [8c83c61]
  - @shared/db-utils@0.13.0
  - @shared/crypto@0.17.15
  - @shared/osn-auth-client@0.8.15

## 0.68.4

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @cire/envelope@0.1.8
  - @cire/invite-designs@0.2.14
  - @shared/crypto@0.17.14
  - @shared/db-utils@0.12.1
  - @shared/email@0.24.6
  - @shared/feature-flags@0.3.19
  - @shared/legal@0.2.2
  - @shared/observability@0.28.3
  - @shared/osn-auth-client@0.8.14
  - @shared/rate-limit@0.4.3
  - @shared/realtime@0.2.36
  - @shared/turnstile@0.2.45
  - @cire/theme@0.3.11

## 0.68.3

### Patch Changes

- bca6b44: cire-api sends `Stripe-Version: 2026-08-26.dahlia` on every Stripe call, in place of `2025-03-31.basil`. No response field, request parameter or refusal code cire-api uses changes between the two versions, so no request, schema or handler changes with it. Webhook events do not follow this header: each arrives in its endpoint's version, or the account's default for an endpoint created without one, and the handlers read the same fields in basil, clover and dahlia.

## 0.68.2

### Patch Changes

- a324a9a: Comments only. They now say that a guest may pay a gift in their own currency through Stripe's Adaptive Pricing, which cire does not turn off, and that the gift is still priced, settled and recorded in the wedding's currency, with no rate on the couple's side. No code path changes.
- Updated dependencies [a324a9a]
  - @cire/db@0.45.14

## 0.68.1

### Patch Changes

- Updated dependencies [c621f31]
  - @shared/crypto@0.17.13
  - @shared/osn-auth-client@0.8.13

## 0.68.0

### Minor Changes

- 3615bbc: A guest who linked a seat with Musubi can remove every link between their account and Cire's guest seats, and keep their Musubi account. "Remove my Cire data" in the organiser portal gains a guest part, drawn above the host part when the account has links: it lists each wedding by name with the number of its seats linked, sends the person to Musubi to confirm with the same `cire_app_delete` request the host removal uses, and on their return removes the links alone. Their replies, the household's names and notes, any wedding they host and their organiser sessions stay.

  Two routes on cire-api, behind `osnAuth` and the host removal's per-user limiter: `POST /api/organiser/account/guest-removal/preview` (wedding names and seat counts: the signed-in profile's links before confirmation, every profile's after) and `DELETE /api/organiser/account/guest-links` (403 `confirmation_required`, 503 when osn-api is unreachable or the deletion record cannot be written, 200 `{ removedLinks, clearedReplies }`). A removal that finds links writes a `guest_links_removed` deletion record first, ids only, and discards it when another request removed the links first; the guest removal spends the confirmation, so the host part asks again.

  Every path that deletes a link now clears `submitted_via_link` on the replies its seat sent, in the same batch: this removal, the unlink on the invite, and an account deletion's erasure (its account batch is 22 statements). The invite's unlink removes only the link its check matched, and writes nothing for a seat it found unlinked. A new index, `guest_account_links_profile_idx` on `osn_profile_id` (migration `20261204172104_guest_account_links_profile_idx`), lets every statement that finds an account's links by account or profile read them by index. New counter `cire.guest_removal.requests{result}`; spans `cire.guest_removal.preview`, `cire.guest_removal.remove`, `cire.account_removal.guest_plan` and `cire.accountLink.removeForAccount`.

### Patch Changes

- Updated dependencies [3615bbc]
- Updated dependencies [3615bbc]
  - @cire/db@0.45.13
  - @shared/db-utils@0.12.0
  - @shared/crypto@0.17.12
  - @shared/osn-auth-client@0.8.12

## 0.67.18

### Patch Changes

- 89a664e: The email that tells a wedding's remaining owners an account erasure took their payout account's holder now reaches each owner once per wedding and account, even after a D1 restore puts the holder's seat back, for the 31 days its mark lasts. Before sending, cire-api reads a mark in its deletion-record bucket (`owner-notices/payout-holder-erased/<SHA-256 of the wedding and account ids>.json`) and mails only the owners it does not hold; after the send it writes the mark with the two ids, the time, a fixed kind and an HMAC-SHA-256 of `<wedding id>:<profile id>` for each owner a copy went to, under the new cire-api secret `CIRE_OWNER_NOTICE_MARK_SECRET`, which the stacks now require on every deployed tier. Without the key, no mark is read or written and every owner is mailed. So an owner a restore seats again, whom the first email never reached, is told by the next call. A mark that cannot be read lets the email go; one that cannot be written costs at most one more email each after a restore; neither changes the erasure, its record or its answer. No log line or span of the notice or its mark names an id, the wedding's included. The bucket's existing rule deletes each mark 31 days after its last write. The cire stack's tests check that the rule covers the marks' prefix as well as the records'.

## 0.67.17

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.
- Updated dependencies [7383fc6]
  - @cire/db@0.45.12
  - @cire/dietary@0.1.7
  - @cire/envelope@0.1.7
  - @cire/guest-email@0.0.3
  - @cire/invite-designs@0.2.13
  - @cire/theme@0.3.10

## 0.67.16

### Patch Changes

- The E2E launcher counts pulse-api as ready once both of its boot keys are in osn-api's database, and a wait that runs out says how many arrived. cire-api's local database waits for another process's read lock as the other APIs' do. `musubi-account-deletion` waits for the window screen's buttons, not only its heading, and `cire-checklist-holders` waits the earlier toasts out before it clicks Restore.

## 0.67.15

### Patch Changes

- cire's session probe and the invite's account-link box ask osn-api for the signed-in profile's handle, name and photo again once the organiser session's stored ones are five minutes old (`organiser_sessions.profile_checked_at`, a new nullable column). The profile-display lookup aborts its request on a timeout.

## 0.67.14

### Patch Changes

- The daily purge still hard-deletes at most 3 deleted weddings a run, now on a measured basis: one purge of the dev sample wedding (495 guests) writes 2,096 D1 rows, and D1 counts each purge's batch as one query, so 3 purges spend at most 7 of the daily cron's 50 queries on Workers Free. The comment on the hand-back call now says it makes at most `PURGE_HAND_BACKS` × `MAX_PURGES_PER_RUN` Stripe subrequests. No behaviour changes.

## 0.67.13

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

## 0.67.12

### Patch Changes

- Couples can keep several seating plans for an event, copy one to try an idea, and choose which one is in use

  - **Plans in the portal** (`@cire/host`): a plan picker sits under the event picker in the Seating module. An editor can duplicate the plan on screen (its tables, their order and every seat), start a blank plan, rename a plan, put another plan in use and delete a plan that is not in use; changing one plan changes no other. Each plan lists, in a "Needs review" notice, the guests seated who declined, the guests seated whose invitation was withdrawn and the guests who said yes with no seat; a reply never moves a seat. The print sheet names the plan. A copy past the wedding's daily copy ceiling says so. A chart from an API before plans, or for an event with no plan yet, is read and written through the event's own addresses.
  - **Taking seating back below Gold** (`@cire/api`, `@cire/host`): `GET …/seating.csv?plans=all` prints every plan, the same file as the whole-wedding archive's `seating-plans.csv`, up to 4,000 rows; that file now puts every event's plan in use first, so a cut drops plans not in use. The locked Seating card offers it, counts its rows (every plan's seats, and each table nobody sits at) and says when the file holds fewer. The venue download in the module still prints only each event's plan in use.
  - **E2E seed** (`@cire/api`): `CIRE_E2E_ORGANISER=1` adds `wed_e2e_seating_locked`, a wedding on Ivory that kept two seating plans.
  - **Dev seed** (`@cire/db`): the sample wedding's Reception gets a second seating plan, "Long table", with Ada, Bo and Eli at one table.

## 0.67.11

### Patch Changes

- Turning a wedding's money gifts on now re-checks, inside the write itself, that the wedding still names a payout account, that its holder still holds an owner seat and that Stripe can still take a charge on it. An erasure of the holder, a Stripe deauthorization or a charges change landing between the save's read and its write leaves the switch off and answers `payout_holder_absent` or `stripe_not_ready`. A settings row that records charges but names no account reads as `stripe_not_ready` everywhere, the guest gate included.

## 0.67.10

### Patch Changes

- cire-api records each erasure request it accepts outside `cire-db` before writing it: "Remove my Cire data", a wedding's delete and restore, a guest's removal of their own email address, and osn-api's account erasure. The two erasures of an account then write their outcome over the record — the weddings deleted, each seat removed (the clean-up's included, at most 200 below owner a call), a wedding batch that failed or did not answer (left to a person), whether the clean-up ran and whether the erasure finished — also when they fail part way, so a replay after a restore applies no more than they did. A request whose record cannot be written answers 503 and erases nothing; a wedding restore goes ahead and logs the failure. The cire stack declares `cire-deletion-records`, private, each record deleted after 31 days, bound as `DELETION_RECORDS`, and production adopts it. The erasure's clean-up takes at most 200 seats below owner a call and answers not finished past them; an account's erasure ends the person's organiser sessions first, on every call, and a host's removal keeps them until no seat is left. The host portal shows a removal that could not be recorded as "Cire couldn't finish this. Try again." rather than as Musubi out of reach.

## 0.67.9

### Patch Changes

- When a payout account's holder deletes their Musubi account, the deletion preview warns them on each wedding with another owner, without blocking, and the erasure emails each remaining owner once that money gifts need a new Stripe account. A daily sweep on a second cron trigger (04:30 UTC) hands back retired Standard Stripe accounts 120 days after their last retire, at most three a run.

## 0.67.8

### Patch Changes

- The Worker treats only an `OSN_ENV` of exactly `local` as a local run. Any other value, an absent one included, applies every deployed-tier check, and a Worker whose `OSN_ENV` names no tier logs an error saying so. A deployed-tier Worker with no Resend transport sends its mail nowhere and logs the template alone, never the recipient.

## 0.67.7

### Patch Changes

- An agreement test, `tests/laws/gift-payout.test.ts`, runs one wedding's payout events — connects with and without a generation, retires, detaches, `account.updated`, the money-gifts switch, seat changes, deletes and restores, and account erasures — through the Bend model in `laws/gift-payout` and through cire-api's services, and fails when they disagree. The helpers the agreement tests share move to `tests/laws/bend.ts`. No production code changes.

## 0.67.6

### Patch Changes

- The Money gifts panel lets the couple change whose Stripe account takes their gifts. The owner who connected it hands money gifts to another owner or disconnects it, and any other owner replaces it with their own, each behind a dialog that says guests can't give money until the next account can take payments and that gifts already given stay with the account they were paid into. While the account is held by no current owner, owners see why money gifts are closed and "Use your own account", and the switch can be turned off but not on; editors are told nothing about whose account it is. A switch saved on can always be turned off, an editor's included. "Check again" never calls an absent holder's account ready, and the onboarding route's 409 `stripe_account_changed` says the account changed. The hosts panel marks the holder's seat: its remove and role controls, and the holder's own step-down and leave, are described by a note pointing at Money gifts. They stay usable, since the mark can be stale, and a 409 `holds_payout_account` toasts that note and marks the seat. The gift log says under a gift paid into an earlier account that any refund comes from it. "Remove my Cire data" says on each wedding whose payout account the person holds where to hand it over, sends the removal whatever the list says, and on the API's 409 shows its own words, reads the list again and marks each such wedding. The retire's body carries the `stripeAccountGeneration` of the settings the page showed, which the organiser settings now send to owners, so a page showing an account since replaced retires nothing; a hand-over from someone the row no longer names as its holder answers 409 `stripe_account_changed` with the settings. cire-api's E2E seed gains Handover Wedding and Absent Holder Wedding.

## 0.67.5

### Patch Changes

- Money gifts close while the wedding's Stripe account is held by someone who holds no owner seat on the wedding, or by nobody on record: guests are offered no money gift and no cash fund, and `POST /api/invite/:slug/registry/contribute` answers 409 `cash_gifts_unavailable`. Owners read the reason `payout_holder_absent`, ahead of `stripe_not_ready`; editors and viewers read the account as one Stripe has not finished with (`stripeChargesEnabled: false`, `stripe_not_ready`). `PUT /registry/settings` refuses to turn money gifts on meanwhile, 409 `payout_holder_absent` to an owner and `stripe_not_ready` to anyone else; turning them off is never refused, and the switch survives a change of account. The account's holder cannot leave, be removed or be moved below owner while they hold it: `DELETE /hosts/:osnProfileId`, `DELETE /hosts/me` and `PUT /hosts/:osnProfileId/role` answer 409 `holds_payout_account`, after `last_owner` and before `people_limit_reached`, from a guard inside each write's own statements, and a refused removal keeps the person's RSVP notice row. `cire.host.removed` and `cire.host.role_changed` count the refusal as `result: holds_payout_account`. "Remove my Cire data" refuses the same person: `DELETE /api/organiser/account` answers 409 `holds_payout_account` with `{ message, weddings: [{ weddingId, name }] }` — the way on (hand money gifts to another owner or disconnect the account, then remove) and the weddings, which the person sees as one of their owners — after the confirmation and before `open_actions`, while a profile of the account holds a live wedding's payout account as one of its owners beside another owner; the erasure's `host` scope keeps that seat in its own writes and stops before the account's clean-up, and the removal preview marks such a wedding `payoutHolder: true`. `cire.account_removal.requests` counts it as `result: holds_payout_account`. An account's erasure still takes the seat. The E2E gift-list seed records its account's holder as the wedding's owner.

## 0.67.4

### Patch Changes

- cire-api's wedding laws and the model they are proved about move into `laws/account-deletion/`, beside the code; the agreement test in `tests/laws/` imports the model from there and runs in the ordinary `test`. No production code changes.

## 0.67.3

### Patch Changes

- An agreement test, `tests/laws/deletion-weddings.test.ts`, runs one wedding's seat changes, erasures, deletes and restores through the Bend model in `laws/account-deletion/` and through cire-api's services, and fails when they disagree. It runs in the package's `test`. No production code changes.

## 0.67.2

### Patch Changes

- cire-api asks osn-api for the one ARC key a token names (through `@shared/osn-auth-client`), as the kid came when it holds no `OSN_ARC_KID_SECRET`; osn-api checks that kid itself. Its test stand-in for osn-api answers by kid.

## 0.67.1

### Patch Changes

- A vendor's quote in the enquiry chat message and the `enquiry-quote` email prints with the wedding currency's own minor unit: ¥50,000 for a yen quote of 50,000 minor units, where it printed ¥500, and `KWD 1.500` for 1,500 fils, where it printed `KWD 15.000`. Two-decimal currencies print as before. In `@cire/db`, the comment on `weddings.budget_total_minor` says a minor unit is not always a hundredth.

## 0.67.0

### Minor Changes

- cire-api checks osn-api's ARC key ids with `OSN_ARC_KID_SECRET` when it holds it: the account deletion's preview and erasure and the account export refuse, before any fetch of osn-api's keys, a token whose key id carries no MAC that verifies under it, and look a key up only by the part of the key id that MAC covers. Unset, no key id is checked, as before; set but under 32 characters, it is treated as unset and logged once per app build, never with the value. cire-api never holds `INTERNAL_SERVICE_SECRET`.

## 0.66.6

### Patch Changes

- The comment on cire-api's check of osn-api's ARC tokens, and the wiki, say plainly that cire-api holds no kid secret and does not check the kid's MAC; one test is retitled to say what it checks.

## 0.66.5

### Patch Changes

- The organiser auth middleware imports `OsnAuthOptions` from the root of `@shared/osn-auth-client`. No behaviour changes.

## 0.66.4

### Patch Changes

- An owner can retire a wedding's Stripe account: `POST /api/organiser/weddings/:weddingId/registry/stripe/retire`, body `{ handTo }`. The holder hands money gifts to another owner or disconnects; any other owner may replace the account, whether or not its holder still holds an owner seat. One D1 batch records the account in the new `registry_retired_accounts` table and clears it from the settings row, each statement guarded on the account and generation the route read, on the caller owning the live wedding, and on the hand-over target being an owner named by the holder; refusals are 403 `forbidden`, 409 `stripe_account_changed` (with the settings) and 409 `handover_not_owner`. Nothing at Stripe changes, and guests cannot give money until an owner connects the next account. The route sits behind the owner gate and the per-organiser limiter, on every tier and every deployment. Every owner is mailed (`registry-payout-retired`), from a retire budget of the wedding's own; an owner the actor seated in the last day is not, unless they are the replaced holder, whose copy is sent outside the budget. Owners' settings and the refresh carry `payoutHolderAbsent` (null to editors and viewers); `GET /hosts` marks the holder's owner seat `payoutHolder: true` for owners; the gift log marks a gift paid into an earlier account. The OAuth hand-back and the purge count an unreleased retired account as held; the purge hands back its wedding's retired Standard accounts, at most two a purge; Stripe's deauthorization releases retired rows connected before it; the unmatched-refund log reads a retired row's type.

## 0.66.3

### Patch Changes

- The organiser portal keeps what each view read, per wedding, so moving between views draws at once instead of loading again. The Overview, the RSVP table, the guest and events editors, the starter checklist dialog, Settings › Co-hosts and the vendor directory reopen with no request when their data is under a minute old, and read again behind what they show after that. Settings › Profile and the invite builder still read on every visit, since they save whole objects with no version, and write what they read into the caches the Overview, the guest list and Getting started use. The change editors reuse rows read after their change head and check the head once drawn, keeping any edit made while a moved head's rows load. The RSVP table still marks each change it shows as seen. Saves, imports, reverts, re-mints and plus-one removals drop the caches they make stale; everything is still dropped when the wedding's dashboard closes.

  The local E2E seed (`CIRE_E2E_ORGANISER=1`) adds `wed_e2e_cache`, a Gold wedding with two events, one household and one unseen reply.

## 0.66.2

### Patch Changes

- An account's erasure now answers, as one kept item, the deleted weddings of the person's that the daily purge still holds (a gift disputed, or a purchase or gift pending under 14 days, or a change still writing): "A deleted wedding you owned, kept until a payment or gift for it settles, then erased in Cire's daily clean-up." (or "<n> deleted weddings …"), with `erasedOn` and `requestUrl` null. The soft delete names the profile whose owner seat went as the wedding's deleter; the call that finishes counts the held ones and clears the deleter with every other column that names the person, only once no owner seat of theirs is left. The purge's `wedding purged` log names a wedding's deleter only while they hold a seat on it. "Remove my Cire data" clears the deleter the same way and counts nothing. Limits: a repeat call after osn-api lost cire's done answer reports nothing kept; a wedding someone else deleted and then left to the person alone is not counted, nor is one an earlier "Remove my Cire data" deleted. `@cire/db`: the schema's comment on `deleted_by_osn_profile_id` says so. The clean-up batch of the `account` scope makes 22 D1 statements.

## 0.66.1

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

## 0.66.0

### Minor Changes

- The organiser portal warns a wedding's owners and editors when Cire is within 90 days of deleting its guest list three years after the wedding was created, or past that day: the wedding has an event whose date and time Cire cannot read, or no events. `GET /api/organiser/weddings` carries `guestDataBound` (state, reason, the first instant the sweep may delete, and up to three of the events it cannot date) on such a wedding for an owner or editor seat only, worked out in the list's own statement from the sweep's date test; a third statement reads the events' names only when one is warned for an unreadable date. The dashboard shows a `warn` banner before the day and a `danger` one after, with a button to the events editor, and reads the list again after each schedule save, so the banner goes as the fix lands: it shrinks and fades away, at once under reduced motion. A sweep run on 29 February takes a wedding created on the 1 March three years before only from its anniversary.

## 0.65.4

### Patch Changes

- A money gift keeps the Stripe account it was paid into. `registry_contributions` gains `stripe_account_id` and `stripe_account_type`, back-filled from the wedding's settings row for gifts that have a Checkout session and were made after its last deauthorization and not before its current account was connected, and filled by a trigger for a gift a Worker from before the migration inserts. Gift events (settle, failure, refund, dispute) match a gift by its own recorded account, and fall back to the wedding's current account only for a gift with none; the Standard-account adoption rule reads the gift's own type. The contribute route records the account and type with the gift, hands back an open page only on the account the gate approved, and puts the account in the checkout idempotency key. `registry_settings` gains `stripe_account_generation`, raised by a trigger each time the account id is cleared; the account-create key becomes `cire-account-<weddingId>-<generation>`, and the attach writes only while the row still holds the generation the session route read, answering 409 `stripe_account_changed` otherwise.

## 0.65.3

### Patch Changes

- A wedding with households and no events has its guest data deleted three calendar years after the wedding was created, the bound a wedding with an event the sweep cannot date already has; until then it is kept and not counted. The sweep reaches such weddings in its one cohort query, which now reads each wedding joined to its events. A run that deletes weddings with no events logs how many at info, a count only; a wedding with no events whose creation time is not epoch seconds is kept and counted in the kept warning, whose text is now "kept weddings it cannot date". The guest, host and common privacy notices state the bound, and the hosts' notice says that removing every event from a wedding three years old deletes its guest information at the next daily run.

## 0.65.2

### Patch Changes

- Cire's legal pages say who sells the plans and how. The terms, refund policy and privacy notices name Cire as the seller, with Stripe taking the payment, and describe the Gold and Crimson plans rather than add-ons. The terms add a minimum age of 18 for organisers and vendors, a vendor section, GST-inclusive prices, an AUD 100 liability cap that never reduces a refund, and New South Wales law with its courts. The hosts' notice names Stripe for plans and for registry gifts, and says how long purchase, sale and refund records are kept. The guest notice gives a purpose and basis for the reply-change record, who sent each reply, seating and gifts. Privacy pages send requests to privacy@englishstventures.com; the terms, the refund policy, the refund email and the refund notice in the portal send everything else to hello@englishstventures.com. No notice says the pages load fonts from Google. The pricing section lists the envelope among what Crimson adds.

## 0.65.1

### Patch Changes

- A wedding with an event whose date the guest-data sweep cannot read has its guest data deleted three calendar years after the wedding was created, whatever its other events' dates; a wedding whose dates all read keeps the one-year rule. Each run logs how many weddings it deleted under this bound, a count only. The parting gift email says which rule applied and the day it counted from, the host portal's gift record names no period and links the hosts' notice, and the guest, host and common privacy notices state the new bound.

## 0.65.0

### Minor Changes

- A host can remove their Cire data and keep their Musubi account: "Remove my Cire data" in the portal's account menu. The screen lists each wedding they hold a seat on and what removal does to it, offers each wedding they alone own its download and a way to add another owner, takes an answer for each, sends them to Musubi to confirm it is them, and removes everything at once. cire-api adds `POST /api/organiser/account/removal/preview`, `POST /api/organiser/account/removal/confirmation` and `DELETE /api/organiser/account`, which runs the account erasure with a new `host` scope that keeps vendor listing claims and guest account links, ends the person's organiser sessions, and emails the owners who remain. The account deletion's open action now links the wedding's download page, which offers to add another owner. New counter `cire.account_removal.requests` and owner-notice kind `owner_left`. `@cire/ui` exports the sign-in card's frame, header and title classes beside `signInCardClass`, which the removal's done page uses. The hosts' privacy notice says a host can remove their Cire data themselves from the organiser portal's account menu. The vendor portal's surface test builds the sign-in card's frame, header and title from those classes.

## 0.64.4

### Patch Changes

- Tests only: 187 `@cire/api` test cases go (184 that another test already checks, each cover seen failing with the deleted case's line broken, and 3 that could not fail), and one `@cire/infra` case that KP3 already checks. `bun run --cwd cire/api test` skips the Miniflare D1 suite, which `test:d1` runs. Six cases stop waiting on the real clock, and about 30 checks that could not fail now can.

## 0.64.3

### Patch Changes

- The E2E organiser seed adds Fund Wedding (`wed_e2e_fund`): on Gold, a published gift list with nothing on it, money gifts on, an Express account its second owner connected, and one household of one guest, for the suite's guest gift through the Stripe stand-in. Local and E2E only; no deployed tier runs this seed. The local server listens on the address `CIRE_LOCAL_HOSTNAME` names, which the E2E stack sets to `127.0.0.1`; unset, it listens on every interface as before. `@cire/infra`'s check of what cire-api reads on dev lists `CIRE_LOCAL_HOSTNAME` among the names the dev stack leaves unset.

## 0.64.2

### Patch Changes

- The E2E organiser seed adds `wed_e2e_leaver`, a wedding whose only owner is the profile the account-deletion flow deletes.

## 0.64.1

### Patch Changes

- The guest-data retention sweep deletes a wedding's guest data only when every event's Start, and every End that is set, begins with its date (`YYYY-MM-DDT…`). A wedding with any other value keeps its guest data until a host fixes the event. Each run logs at warning how many such weddings hold guest data with every dated event a year past: a count, with no wedding id and no stored value. The count rides on the sweep's one read of `events`.

## 0.64.0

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

## 0.63.0

### Minor Changes

- An owner can download a whole wedding as one ZIP: `POST /api/organiser/weddings/:weddingId/archive`, owner only, a deleted wedding answering 404, never locked by tier, ten a day per owner before the shared export limit, which it also spends. It holds every CSV the portal offers, new ones for households, vendors, the gift list, every seating plan, the wedding's settings and the invitation's words and questions, the schedule and guest list as the import reads them, and the pictures and uploaded spreadsheets the wedding holds in R2, up to 900 files and 256 MiB of them; `manifest.json` names any file a limit kept out, any that could not be read, and any CSV its row ceiling cut. Every database read finishes before the first byte, so a failed one is a 500; entries are stored with a native CRC-32 (`fflate`, `node:zlib`). cire-api also answers osn-api's account-export call, `POST /internal/account-export` (scope `account:export`): one `cire.weddings` line per seat the account's profiles hold, with the role, who gave the seat, how many other owners the wedding has, and for an owner of a live wedding the host-portal page that downloads it. New counters `cire.wedding.archive.downloads`, `cire.wedding.archive.files` and `cire.account_export.requests`.

  The host portal gains Settings › Export (`#/w/<weddingId>/settings/export`): an owner presses "Download wedding", sees how much has arrived while the archive streams, and gets the ZIP saved as `cire-wedding-<slug>.zip` only when it ends in the ZIP's end record, so an archive cut short is reported and never saved; a refusal, the download limit included, says what to do and is never retried for them. Anyone else who opens the address is told only an owner can download it and to ask one, and the delete-wedding dialog now links the page for a copy first.

## 0.62.2

### Patch Changes

- The organiser portal's Enquiries thread shows "Messaging is temporarily unavailable" when its messages cannot be read, instead of leaving the panel on its loading line. When that read fails because the session has expired, the portal sends the organiser to sign in, as the inbox already does. The local E2E seed (`CIRE_E2E_ORGANISER=1`) adds two weddings the dev profile owns: `wed_e2e_settings`, on Gold, with two households, one code already sent, and a Gold and a Crimson unlock code; and `wed_e2e_enquiries`, on Crimson, with two live directory listings, one made in the vendor portal with no vendor profile on it and one whose enquiry carries a $4,800 quote.

## 0.62.1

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

## 0.62.0

### Minor Changes

- cire-api takes osn-api's account-deletion calls over ARC: `POST /internal/account-deletion-preview` (scope `account:deletion-preview`) and `POST /internal/account-deleted` (scope `account:erase`), each a token osn-api signed for audience `cire-api`, checked against osn-api's published keys before the body is read; cire-api holds no kid secret. The preview lists each live wedding a profile of the account alone owns as an action, `cire:wedding:<id>`, with one choice, `delete`, no default, and a link to the wedding's owners in the host portal; a wedding with another owner is not an action. The erasure removes the account's seats and their RSVP notice rows, soft-deleting in the same batch any wedding left with no owner, at most three owned weddings a call (503 `not_finished` while more remain); then it deletes the account's organiser sessions, guest account links, Stripe OAuth states and budget rows, deletes an enquiry it opened that never reached a chat, and clears every column that names a profile (`'deleted'` where the column cannot be NULL or sits beside a time that stays, `''` on the RSVP change log). It answers `kept: []`. The purge takes a deleted wedding with no owner seat at once, money holds still applying. `GET /hosts` lists no adder for a seat whose adder was erased. New counters `cire.account_deletion.previews`, `.erasures` and `.weddings`.

## 0.61.5

### Patch Changes

- The cire stack migrates the production `cire-db` with Alchemy: it declares the database with its migrations (the live chain, a refusing placeholder under each archived name production's ledger holds, and the file that freezes Wrangler's `d1_migrations`), and `migrate:production` deploys the database alone before each release's deploy. The live read counts the database's migration ledger, counts only. `cire/api/wrangler.toml`'s `[env.production]` D1 block names no `migrations_dir` and its top-level block a local-only id (`local:cire-db`), so Wrangler's migrator reaches no deployed database; local data moves to a new file, rebuilt with `bun run --cwd cire/db db:reset`. `cire/db` drops `db:migrate:prod`.

## 0.61.4

### Patch Changes

- The cire stack declares cire-api, the guest site, the database and both buckets on production, adopting each by its existing name, so every cire Worker deploys through the stack. A release migrates the database with Wrangler before the deploy, and production secrets stay on the Worker. `read:live` reads what the stack's adopted resources hold live, for the plan guard and for the check after a deploy. cire-api has no hand-deploy script, and the guest site's build ships through the stack on every tier.

## 0.61.3

### Patch Changes

- The cire stack declares a site whose production host `PRODUCTION_HOST_HOLDS` holds with no custom domain, keeping its Worker and build. `PRODUCTION_SITE_DOMAINS` is the host the production declaration gives each cire site's Worker, which `plan:guard` hands the guard in place of the site logical ids. A site is `off` or `worker`; the `staged` mode and its spare hosts are gone. `scripts/d1-latency-probe.ts` names what `scripts/smoke-check.ts` now imports. The `musubi-passkey` E2E flow expects Musubi's served policy to hash one inline script, the theme script.

## 0.61.2

### Patch Changes

- The cire API, database package and stack run `effect` 4.1.2 (`@cire/infra`
  with `@effect/platform-bun` and `@effect/platform-node` 4.1.2), and the stack
  runs `alchemy` and `@alchemy.run/cloudflare` 2.0.0-beta.85. The cire stack's
  `plan:guard` reads beta.85's plan lines, and refuses a portal Worker giving up
  any host but its current spare host unless `unflip` names the site.

## 0.61.1

### Patch Changes

- Once a wedding's RSVP deadline has passed, a guest cannot add or change their own email address: `PUT /api/claim/member/email` answers 403 `rsvp_closed`, except for an address the same guest removed, which they can put back. The invite shows a stored address with its Remove button alone and no form, and offers a removed address back in one read-only form. Removing an address stays open, and the hosts' own import and change routes are not affected. The guest privacy notice says so.

## 0.61.0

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

## 0.60.4

### Patch Changes

- An editor schedule save refuses an event name, Start, End or timezone it sets to a value the spreadsheet upload would not store: a blank name, a Start or End that is not a date and time ending in a UTC offset (`Z` or `±HH:MM`) with no space around it, or a zone the Worker does not resolve. A field the save leaves as stored passes as stored, so an event saved before these checks never keeps its wedding's editors from saving; a new event is held to every check, and a Start or End the save sets holds the zone as well. A guests save holds only the name of an event it adds. The checks run at preview and again at apply, and a refused preview stores nothing. `POST /api/rsvp` refuses a body with no reply in it. The time-zone lookup cache keys on the ASCII-lower-cased name, so every casing of a zone shares one entry. The organiser portal shows a stored value these checks refuse as a warning on the event and in its drawer, without keeping Save shut, and sends Start and End as held. The end-to-end event-details flow saves around, and fixes, an event saved before these checks.

## 0.60.3

### Patch Changes

- `registry_contributions` refuses a `currency` that is not three characters long, and a `primary_currency` that is neither NULL nor three characters long. Migration `20261106023546_contribution_currency_check.sql` rebuilds the table to add the two CHECKs and copies every gift across unchanged; the test DDL in `cire/api/src/db/setup.ts` declares the same two.

## 0.60.2

### Patch Changes

- Stop exporting symbols used only inside their own file, and delete declarations nothing reads. No behaviour changes.

## 0.60.1

### Patch Changes

- An owner can connect a Stripe account they already have to a wedding's gift registry, through Stripe Connect OAuth. The account question gains a third answer, "Connect a Stripe account you already have", which says that Stripe's fees come out of each gift at the account's own rates and that refunds and disputes are the couple's, in their own Stripe Dashboard. `POST …/registry/stripe/oauth` sends the owner to Stripe's authorize page with a state bound to them and the wedding. It is single-use, lasts 30 minutes and is kept only as its SHA-256 in the new `registry_stripe_oauth_states` table. `GET /api/organiser/stripe/oauth/callback` exchanges the code on the organiser session cookie, stores only the account id, and always answers a redirect to the portal with `?stripe_connect=<outcome>`.

  `registry_settings.stripe_account_type` (`express` or `standard`, NULL read as `express`) tells the two apart. A Standard account gets no onboarding link: `…/stripe/session` answers 409 `stripe_standard_account`, and the panel links its connector to their Stripe Dashboard. A completed Checkout Session on one settles only a gift that stored its id. Unmatched refunds and disputes on one are counted, not raised. An account another wedding names joins only under the reuse rules. An account cire connects and cannot use is handed back unless a wedding names it, and so is a purged wedding's. A deauthorization clears only rows that knew the account before Stripe's event.

  Off unless `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_SECRET_KEY` and `CIRE_API_ORIGIN` are all set. The E2E suite gains a Stripe stand-in and checks the connect in `cire-registry-money`.

## 0.60.0

### Minor Changes

- A couple can list a group gift — one item several households give money towards, which the couple buy themselves. Its target is soft: gifts may pass it, and nothing caps or refunds them. Guests see its name, picture and words and that it is a group gift, never its target, its total or who gave.

  - `@cire/api`: `POST /registry/items` takes `allowPartial: true` on a cash fund with a `targetMinor`, and refuses it on a gift to reserve or with no target with `400 invalid_item_fields`; an edit cannot clear a group gift's target. Every organiser read of an item carries `raised` — what a group gift has received, in the wedding's currency, and how many gifts — from the same statement as the wedding's total, and an edit learns it in its own `RETURNING`. The guest list marks a group gift `groupGift: true` among the funds. `cire.registry.item.write` counts `kind: group_gift`. The settle, fail and refund webhook writes carry the status they read in their `WHERE`, so two deliveries for one gift cannot put a received gift back to pending, close it as failed, or lower what was refunded. A settle or expiry that finds the gift already moved while attaching its session logs a warning that says so, kept apart from the error for a session another gift holds.
  - `@cire/db`: migration `20261105014325` adds two triggers that refuse `allow_partial` on anything but a cash fund with a target. The dev seed lists a group gift.
  - `@cire/host`: the gift list adds and edits group gifts. A group gift's row shows what has come in against its target, what is left, and whether the target is reached or passed; the gifts tab lists every group gift together. After the yearly sweep only the target shows. A group gift an older API saves as a plain fund is deleted at once. The settings tab names group gifts beside cash funds where it says why they do not count towards publishing, and where it says guests are offered none.
  - `@cire/invites`: the money panel marks a group gift and says the couple buy it with what comes in. A closed one is said in its own words.
  - `@tools/e2e`: the money wedding has a group gift past its target and one at it; the money flow reads both rows, adds a third through the form, edits its target, and finds all three on the gifts tab.

## 0.59.38

### Patch Changes

- cire-api's Effect spans join its Cloudflare Workers trace: `fetch` and `scheduled` install `ctx.tracing` first, and `cireLoggerLayer` carries `WorkersTracingLive` in place of the OTLP exporter, so there is no per-request flush. Every cron sweep runs through `runCire`, so cron spans are mirrored and cron log lines take the redacting logger. The calls to osn-api and zap-api are plain `fetch` and carry no trace context.

## 0.59.37

### Patch Changes

- An owner can give a second wedding the Stripe account they connected on another, so two weddings take their gifts through one account, and pressing "Connect an account" asks which account to use.

  - `@cire/db`: a partial index on `registry_settings.stripe_account_id` (migration `20261105010837_registry_stripe_account_idx`), for the webhook writes that update every wedding naming an account.
  - `@cire/api`: `GET …/registry/stripe/accounts` lists the accounts the caller connected on other weddings they own, by wedding name, with no account id or currency. `POST …/registry/stripe/reuse` takes a wedding id, never an account id, and gives this wedding that wedding's account in one statement, only when the caller is on record as its connector there and still owns that wedding, every owner here owns it too, and the account settles in this wedding's currency; any other source is one 404. No Stripe call. A create that loses a race to a reuse keeps the reused row's Stripe timestamp.
  - `@cire/host`: pressing "Connect an account" on a wedding with no account asks which account should take its gifts, with nothing chosen, when the owner has one on another wedding; "Use this account" stays in the portal. The delete dialog says a connected account keeps taking gifts for any other wedding that uses it.
  - `@tools/e2e`: `cire-registry-money` refuses another owner's account, shows the question on a second wedding and gives it the owner's own account.

## 0.59.36

### Patch Changes

- Cire's own links reach each page of its sites in one request. The marketing site's footer, privacy row and legal pages, the guest site's privacy and terms links, the portals' sign-in redirects and the claim page, and cire-api's vendor claim email and sign-in failure landings all name the page with its trailing slash (`/privacy/`, `/login/`, `/claim/?token=…`), the address the sites serve it at, rather than the slash-less address that Cloudflare's asset server redirects. A check after the build fails on any such link that drops the slash.

## 0.59.35

### Patch Changes

- When the guest cap refuses a change while it is writing, the organiser portal drops the preview that can no longer apply, says some of the change may already be saved, and reads the guest list again, instead of offering the same Apply until it answers 409.

  - `@cire/host`: on an apply's 402 with `reason: "head_moved"`, the spreadsheet import drops its preview and its cached events, guests and households, and keeps the sheet chosen for Preview; the guests editor closes its preview, drops its cached guests and households, marks the draft stale and offers **Reload and keep my edits**. Both show the capacity message, now with a sentence that part of the change may be saved. The guests editor shows that message on any 402 rather than `payment_required`, and keeps the preview open when nothing was written. The spreadsheet import also drops its preview on every apply 409 but `change_in_progress`, since none of those previews can apply again, and drops its cached rows on a 409 `head_moved`.
  - `@cire/api`: a comment on the apply route's guest-cap refusal says what the portal does with the reason. No behaviour change.

## 0.59.34

### Patch Changes

- The comments on cire-api's calls to osn-api and zap-api say what those calls carry: `instrumentedFetch` writes its `traceparent` through the global OpenTelemetry registry, which nothing in cire-api fills, so the calls carry none, and the osn-api Worker reads none. Comment-only; no behaviour changes.

## 0.59.33

### Patch Changes

- Both portals draw `@cire/ui`'s parts for their chrome: the top bar's wordmark and its boot-bar copy, which now land in the same place; one sign-in page, "Cire · Host portal" and "Cire · Vendor portal" over a roman heading and the opaque card, which shows "Connecting to musubi…" after the press and resumes on the page a sign-in bounced someone off; and one avatar for the faces on a task, both account triggers and the guest site's account card. A declined or failed sign-in on a portal now lands on that portal's sign-in page with its notice, and a sign-out goes to a plain sign-in page.

## 0.59.32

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

## 0.59.31

### Patch Changes

- Marking a done checklist task done again keeps its completion time, and marking a paid budget payment paid again keeps its paid time. Vendor status is typed as its five pipeline stages, and the database refuses any other value.

## 0.59.30

### Patch Changes

- The registry contribute route checks the guest's session before its per-IP
  limiter, the one route that does. A request with no live guest session gets
  401 and spends none of the address's 20 a minute; only requests carrying a
  session, of any wedding's household, use up the room's budget. Every other
  per-IP limiter still answers first.

## 0.59.29

### Patch Changes

- Once a wedding's Stripe account is connected, only the owner who connected it can open its onboarding links; the wedding's other owners see its status.

  - `@cire/db`: `registry_settings.stripe_connected_by_osn_profile_id`, the OSN profile of the owner who connected the account (migration `20261104040827_registry_stripe_connected_by`, an added column with no back-fill).
  - `@cire/api`: `POST …/registry/stripe/session` records the owner who connects a wedding's first account, in the write that fills `stripe_account_id`, and answers any other owner 403 `stripe_connector_only` before it calls Stripe — including an owner whose connect lost to another's, and every owner of an account with nobody on record. An account a losing connect minted is logged by id. `POST …/registry/stripe/refresh` stays open to every owner. Stripe deauthorizing the account clears the connector with the id. The registry settings carry `stripeConnectedByOsnProfileId` to owners only (`GET /registry`, `PUT /registry/settings` and its refusals); an editor or a viewer gets `null`. The guest gate does not read the column.
  - `@cire/host`: the Money gifts panel offers "Continue on Stripe" only to the owner who connected the account; another owner sees the status, worded as the account of the person who connected it, the button disabled with a note that only that person can continue it, and can still check again. A refusal from a page loaded before someone else connected the account switches the panel to that view.
  - `@tools/e2e`: `cire-registry-money` signs in as an owner of a wedding whose other owner connected its account, and checks the status-only panel, the 403 from the onboarding route and the unchanged row.

## 0.59.28

### Patch Changes

- cire-api sells a plan tier only where the platform webhook can grant it: the upgrade routes mount only with both `STRIPE_SECRET_KEY` and a non-blank `STRIPE_PLATFORM_WEBHOOK_SECRET`, and with the key and a Price id but no platform secret the Worker logs `upgrades disabled: STRIPE_SECRET_KEY is set without STRIPE_PLATFORM_WEBHOOK_SECRET` once when it builds the app. On a deployed tier, a platform secret equal to `STRIPE_WEBHOOK_SECRET` mounts no upgrade route either, and logs `upgrades disabled: STRIPE_PLATFORM_WEBHOOK_SECRET is the same value as STRIPE_WEBHOOK_SECRET`. The portal already reads the missing routes as nothing for sale; its comments now say so. The E2E stack carries a placeholder Gold Price, and the checklist flow presses a locked module's Upgrade to find nothing for sale.

## 0.59.27

### Patch Changes

- The organiser portal says guests can give money, and counts a cash fund towards publishing, only where the guest list really offers money — including when the couple's Stripe account pays out in a currency other than the wedding's, or has not said which.

  - `@cire/api`: the registry settings carry `moneyGiftsBlockedBy`, `null` when the guest list offers money and cash funds, otherwise the first reason it does not: `payments_unavailable`, `stripe_not_ready`, `stripe_currency_unknown`, `currency_mismatch` or `cash_gifts_off`. One function decides it for the guest list, a fund's picture and the contribute route alike. `GET /registry`, `PUT /registry/settings` (its answer, an empty save, the `settings_changed` refusal and the three money refusals, which now carry the settings too) and `POST …/registry/stripe/refresh` send it; the refresh answers from the row its write returned. A member who cannot edit is sent `cash_gifts_off` or `not_offered` in place of the two currency reasons, and the settlement currency itself is in no response.
  - `@cire/host`: the gift list's hidden-funds notice and the publish notice name that reason, the currency included; the Money gifts panel says when the payout currency keeps guests from giving; "Check again" calls an account ready only when its currency lets guests give; an owner whose Stripe has not named its payout currency gets the one live Stripe read on load; a refused money save shows the reason its refusal carries; and saving the wedding in a new currency re-reads the gift list.
  - `@tools/e2e`: `cire-registry-money` checks the registry read names `payments_unavailable` on the stack's site, which takes no money gifts.

## 0.59.26

### Patch Changes

- The kept gift summary now groups money gifts by upper-cased currency, so gifts stored as `aud` and `AUD` give one line instead of two. Its listed gifts carry the same upper-case code, and a summary merged with one an earlier sweep kept keys every currency upper-case.

## 0.59.25

### Patch Changes

- The Stripe tests now pin the onboarding link request (address, method, form content type, account and return URLs, and no idempotency key) and refuse a link response missing its URL or expiry. They also assert that an `account.updated` or `account.application.deauthorized` delivery changes only the wedding that owns the account.

## 0.59.24

### Patch Changes

- The Stripe call timeout now covers reading the response body as well as the request, so a stalled body fails as a timeout, and a call that times out aborts its outbound request.

## 0.59.23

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

## 0.59.22

### Patch Changes

- Organisers can choose their wedding's envelope in the invite builder. An envelope picker sits under the design cards: "None" by default, or the Wax seal, saved at once. Every envelope is premium, so a wedding without Crimson or the `premium_templates` entitlement sees the Wax seal locked, and a stored envelope the wedding may not use shows as switched off. The picker stays hidden on an API older than envelopes. While an envelope is chosen, a note says when the hero is switched off or empty, since the envelope opens onto it. Guests do not see envelopes yet. "Preview invite" now adds `envelope=1` to the preview address. The E2E stack gives the holders wedding a comped `premium_templates` row, and the `cire-checklist-holders` flow picks the Wax seal, reloads to see it held, and sets None again.

## 0.59.21

### Patch Changes

- A wedding can now store an envelope for its guests to open before the invite. `@cire/envelope` is a new package holding the envelope catalog (one envelope, the premium "Wax seal") and how its seal breaks. Migration `20261102053336_add_envelope_id` adds a nullable `envelope_id` to the invite customisation; none is every wedding's default. Organisers save it with `PUT /api/organiser/weddings/:weddingId/invite/envelope`, as owners and editors only: an id outside the catalog is refused with a 422, and a wedding without Crimson or the `premium_templates` entitlement with a 403. Choosing none always saves. Both invite reads carry `envelopeId`. Guests are served none once a wedding loses premium templates, and the organiser read keeps the stored choice and says whether it is allowed (`envelopeEntitled`). The design save and these reads share one premium rule. The E2E stack seeds a Crimson wedding whose guests open the envelope. cire/infra's tests rerun when `@cire/envelope` changes. Nothing shows the envelope to guests yet.

## 0.59.20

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

## 0.59.19

### Patch Changes

- The host and vendor privacy pages on cire's marketing site name Cloudflare as the provider that holds rate-limit state. The privacy summary, the host, vendor and guest notices say where Cloudflare keeps the data: the databases, which hold sign-in sessions too, have their primary in Oceania, with read-only copies in other regions Cloudflare chooses; uploaded files are stored in Eastern North America (the summary, the host notice, and the guest notice for the spreadsheets hosts upload); rate limits are counted wherever a request arrives. The privacy summary and the host notice say copies of images are cached where they are viewed, for up to a year (link thumbnails 30 days), and the host notice says removing a file or deleting a wedding leaves cached copies that can still be served until they expire. The host notice adds that the portal's live updates run on a server placed near the first request for each wedding. The guest notice gives Oceania as its primary region, as the database's primary is, and names no city. A comment in cire-api and the end-to-end suite's comments and environment test name the coordination store, and the suite's sign-up retry flow waits for the refused send before it counts it.

## 0.59.18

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

## 0.59.17

### Patch Changes

- The D1 latency probe sends the smoke check's user agent (`CI_USER_AGENT` in `scripts/smoke-check.ts`) on both of its requests, since Cloudflare's Bot Fight Mode challenges Bun's own user agent from a GitHub runner.

## 0.59.16

### Patch Changes

- Tests only. The retention sweep's tests hold three more of its promises: a parting summary that a failed batch did not store is never mailed, a notifier that hangs is cut off after 30 seconds and the sweep still returns what it deleted, and a wedding with only claims or only money gifts is dated by those gifts alone. The scheduled handler's tests hold that the sweep gets a notifier only when it has both a Resend transport and osn-api's ARC settings.

## 0.59.15

### Patch Changes

- The invite image slot map is checked against the `wedding_invite_customisations` table at compile time: each slot may name only its own key, crop and phone-crop columns, and only ones the table has, so a wrong name fails `typecheck`. The slot writes are built by assignment so the compiler checks each column. The `cire-assets` orphan reconciler and the wedding purge read every slot's key column from that map, and the reconciler reads only columns that hold an R2 key, by slot name, so a new slot's images are kept live and reaped with no edit to either. The public invite read (`GET /api/invite/:slug` and `POST /api/invite/resolve`) answers in one D1 statement.

## 0.59.14

### Patch Changes

- The gift-log download (`GET /api/organiser/weddings/:weddingId/gifts.csv`) has a per-user limit of its own, 3 a minute, checked before the 10 a minute every export shares. A gift download it refuses spends nothing from the shared allowance, and an owner's exports stay at 10 a minute in all. It keeps its gates: signed in, then owner only.

  Every response the API's Elysia app builds carries `X-Content-Type-Options: nosniff`, set once in `createApp`: handler answers, refusals, the not-found and error answers, CORS preflights, and Responses a handler builds. The Worker's own misconfiguration 503 sets it too. The realtime route answers before the app, and its refusals have no body.

## 0.59.13

### Patch Changes

- Every statement in the import write set now carries its own wedding scope. Updates and deletes name the wedding in their `WHERE` (through the household for guests, and through both the guest and the event for invitations), so another wedding's row matches nothing. A guest insert whose household is not the wedding's, and an invitation insert whose guest or event is not, fail as an insert naming a missing parent does. No statement is added.

## 0.59.12

### Patch Changes

- Adding a co-host asks osn-api whether the person and the owner adding them have blocked each other, either way round, and refuses such a person with the same 404 as an unknown handle (409 `already_host` when they already hold a seat). The add answers 503 when no block check is configured and 502 when osn-api cannot answer. The co-host autocomplete asks osn-api's handle search as the signed-in organiser, so it suggests no one with a block against them. Every osn-api call the add and the autocomplete make gives up after 5 seconds.

## 0.59.11

### Patch Changes

- A change preview now expires. `POST …/changes/apply` answers 409 `{ reason: "preview_expired" }` for a preview at least `PREVIEW_EXPIRES_AFTER_MS` old — the `cire-sheets` reconciler's 7-day grace window less an hour — before it reads or stores anything in R2, and again just before it stores the change's before-image, so a retried apply stores a change's before-image again only while the first store is inside that window. A preview both old and behind the head still answers `head_moved`. The organiser portal drops an expired preview: the spreadsheet import asks the organiser to press Preview, which uploads the chosen sheet again, and the events and guests editors close the preview and ask for Save again, with no reload offered.

## 0.59.10

### Patch Changes

- Mount the six non-Stripe routes that sat after `createApp`'s typed route chain
  (seating, the invite-image read, wedding delete and restore, unlock codes and
  the realtime fallback beacon) inside it, in the same order, and type
  `createApp`'s return as `AnyElysia`. No route, method, hook or registration
  order changes. The comments that said the chain was at TypeScript's
  instantiation-depth limit now state the two limits measured on TypeScript 7.1:
  `tsc` reports TS2589 once the chain reaches 99 calls (it makes 64), and a
  conditional between two of the chain's types fails the type-check, which is
  why the app is widened to `AnyElysia` before the conditional Stripe mounts.
  The Stripe webhooks and upgrade routes still mount after the chain.

## 0.59.9

### Patch Changes

- Guests can have an email address, each tagged with who supplied it and the consent behind it, and stored trimmed, lower-cased and in printable ASCII only, so one mailbox has one stored form. On the invite, the member a household says is answering can add, change or remove their own address after ticking a consent box, and the save button says what is missing until both are there; removing or replacing an address the hosts added puts it on the wedding's suppression list, which only that seat can clear, while removing an address the guest typed themselves withdraws it for that seat alone, and the hosts are warned before they put it back there. In the organiser portal, owners and editors add or change addresses in the guest editor or a spreadsheet's optional `Guest Email` column, and applying such a change asks them to confirm each guest agreed and to pass on the guest privacy notice; an apply whose addresses, or the guests' withdrawals among them, differ from what its preview showed is refused for a fresh preview. A host cannot change an address a guest gave themselves, only remove it; a spreadsheet or revert never touches one, and a revert never restores an address a guest withdrew. The guest list shows each address, who added it and any opt-out. Migration `20261026144244_guest_emails` adds the columns and the `email_suppressions` table, which the yearly guest-data sweep and the wedding purge delete with the rest. Both privacy notices describe the new data. No email is sent yet. cire/infra's tests rerun when `@cire/guest-email` changes, as they do for cire-api's other workspace sources.

## 0.59.8

### Patch Changes

- Link preview, the registry image copy and the picker thumbnails refuse these destinations as well as the private, loopback, link-local and multicast ranges. IPv4: `192.0.0.0/24`, `192.0.2.0/24`, `192.88.99.0/24`, `198.18.0.0/15`, `198.51.100.0/24` and `203.0.113.0/24`. IPv6: an address in `::ffff:0:0/96`, `::/96` or the well-known NAT64 prefix `64:ff9b::/96` is checked against the IPv4 rules; any other address outside global unicast `2000::/3` is refused, and so are `2001::/23` (Teredo included), `2002::/16` (6to4), `2001:db8::/32` and `3fff::/20` inside it.

## 0.59.7

### Patch Changes

- cire's organiser sessions now end when the OSN account signs out everywhere else or revokes cire's connection: osn-api calls cire-api's `POST /internal/revoke-organiser-sessions` with the `CIRE_INTERNAL_REVOKE_SECRET` both hold. The route checks the secret before its per-IP limiter, which only refused callers spend, so osn-api is never limited; it answers 503 while the secret is unset or shorter than 32 characters, and decodes its body with Effect Schema (`osnProfileId`, a `usr_` id of at most 64 characters). cire-api's Bun dev server now reads the secret as the Worker does, so the route works locally. The cire stack declares the secret as optional, and a cross-stack test holds osn-api's cire client id and URL equal to cire-api's own. The E2E suite gives both APIs the secret, and the `cire-registry-money` flow now ends by signing the account out everywhere else and checking cire-api holds none of the organiser's sessions and refuses the old cookie.

## 0.59.6

### Patch Changes

- The guest and event CSV exports and the dashboard RSVP view now read through the Effect database handle. A failed read answers the same 500 as before, and the RSVP view now logs the failure by name like the exports do.

## 0.59.5

### Patch Changes

- The seating CSV export now reads through the Effect database handle. A failed read answers the same 500 as before.

## 0.59.4

### Patch Changes

- The RSVP CSV export now reads through the Effect database handle. A failed read answers the same 500 as before.

## 0.59.3

### Patch Changes

- The gift CSV export now reads through the Effect database handle. A failed read answers the same 500 as before.

## 0.59.2

### Patch Changes

- Add the D1 Effect database handle as a module in `cire/api`. Nothing in the API uses it yet; the request path is unchanged.

## 0.59.1

### Patch Changes

- Bump drizzle-orm to 1.0.0-rc.5. rc.5 qualifies the columns of a `UNION ALL`
  that is ordered or limited, and those queries then failed on the gift log, gift
  export and registry. The union members now alias each column by its database
  name, so the wrapper refers to names it exposes.

## 0.59.0

### Minor Changes

- Seating plans in the database and the API: an event's seating chart can hold up to five plans, one of them in use, and the portal keeps working on each event's plan in use

  - **Schema** (`@cire/db`): migration `20261026040620_seating_plans.sql` adds `seating_plans`, with a partial unique index that refuses a second plan in use at one event; `plan_id` on `seating_tables` (by `ADD COLUMN`) and on `seating_assignments` (copied and swapped by hand), whose unique index becomes one seat per guest per plan, with a `(table_id, plan_id)` foreign key keeping a seat in its table's plan. Two triggers refuse a table whose plan belongs to another event or wedding. Every event that has tables gets one plan, "Plan 1", in use. Two more triggers put a table or seat written without a plan, as the Worker before this release writes them, into the event's plan in use; englishstreetventures/osn#1658 removes them once that Worker cannot serve again. `seating_copy_budget` counts the tables and seats each wedding copies into new plans per UTC day.
  - **API** (`@cire/api`): `GET …/seating/events/:eventId` takes `?plan=` and answers the event's plans and the plan read. New routes make, copy, rename, delete and select plans, and add tables, order them and seat guests in a named plan; making and deleting plans sit behind a per-user limiter of 10 a minute, and a wedding copies at most 3,000 tables and seats a day (409 `copy_budget`). The event's own table, reorder and seat addresses stay, and act on its plan in use, read inside the same batch. The venue file, `seating.csv`, and the locked card's count read each event's plan in use. The import preview counts the seats and tables a change removes across every plan. New counter `cire.seating.plan.write`, and refusal reasons `plan_limit`, `plan_selected` and `copy_budget`.
  - **E2E seed** (`@cire/api`): `CIRE_E2E_ORGANISER=1` adds `wed_e2e_seating`, a reception with one plan seating three guests and an after party with no plan.

## 0.58.8

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.58.7

### Patch Changes

- Guests are offered money gifts only where cire-api holds both the Stripe key and the Connect webhook secret that records each gift. With the key alone a guest could pay for a gift that stayed "Not cleared yet" in the couple's log for good.

  - `@cire/api`: the contribute route, money and cash funds on the guest list, and a fund's picture all need `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. A signing secret of only whitespace counts as unset for both Stripe webhook routes, Connect and platform. With the key and no secret, building the app logs one warning, "money gifts disabled: STRIPE_SECRET_KEY is set without STRIPE_WEBHOOK_SECRET", naming the variables and never their values. `GET /registry` gains a top-level `takesPayments` saying whether this deployment can take a money gift at all.
  - `@cire/host`: where `takesPayments` is false, the money-gifts panel says money gifts aren't available on this site yet; the switch cannot be turned on, but one saved on can still be turned off while Stripe can charge; a cash fund does not count towards publishing; and the gift list's hidden-funds notice names the site as the reason.
  - `@cire/invites`: the organiser's preview note says guests give money here only when the list offers it.
  - `@tools/e2e`: the stack's cire-api holds a placeholder Stripe key and no webhook secret, so the gift-list flows check that a key alone offers guests no money, and that cire-api logged its warning once; the preview flow checks the note leaves money out; and a new organiser flow, `cire-registry-money`, checks the portal says this site cannot take a money gift. cire-api's E2E seed adds the wedding it uses.

## 0.58.6

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.58.5

### Patch Changes

- The cire stack builds cire's dev tier in its own Cloudflare account: cire-api with its database, seeds, buckets and realtime hub (its `TopicHub` Durable Object), cire-invites from its Astro build, and the host, vendor and landing sites as static-assets Workers, each with version preview URLs off. cire-api's `[env.dev]` Wrangler block and cire/db's `db:migrate:dev`, `db:seed:dev` and `db:reset:dev` are gone with the nightly rebuild; the D1 latency probe takes its origin from the dev hosts. Production configs are unchanged.

## 0.58.4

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

## 0.58.3

### Patch Changes

- The shared `failLikeD1` test helper gives a failed statement D1's own error
  chain, `DrizzleQueryError` around a `D1_ERROR: <reason>` error around the
  database's, instead of a second `DrizzleQueryError`; and `beforeStatement`
  keeps a `failLikeD1` installed before it, so the two race tests that combine
  them meet the D1 shape they name. Tests only; nothing that ships changes.

## 0.58.2

### Patch Changes

- Test only: the `waitUntil` timing test for co-host writes allows 1.8 s instead of
  0.5 s before its response counts as late. The handler took 1.07 s on a loaded CI
  runner. Nothing in the Worker changes.

## 0.58.1

### Patch Changes

- The realtime subscribe route's failed-lookup tests can fail again. Their stub
  now throws a driver error that names the bound values and lets drizzle wrap it,
  as it does on D1, so a change that logged the error's text would put a profile
  id or a session token hash in the log and fail the test. The budget test fails
  the insert, the statement that binds the profile id. Tests only; nothing that
  ships changes.

## 0.58.0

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

## 0.57.0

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

## 0.56.5

### Patch Changes

- An import, editor save or revert checks the wedding's guest cap inside every
  D1 batch that adds guests: the batch's last guest insert is written only while
  the wedding has room, so a batch that would end past the cap is rolled back,
  whatever another writer committed after the check before the write. The apply
  and revert routes answer that refusal with the usual 402; the apply's body adds
  `reason: "head_moved"`, because the change may have written part of its data
  and its preview is spent. The check before the write now runs for every change
  that adds a guest, so a wedding already over its cap is refused a change that
  would leave it over.

## 0.56.4

### Patch Changes

- Move to drizzle-orm and drizzle-kit 1.0.0-rc.4, and make a database migration
  one flat timestamped file.

  `@cire/db`: `db:generate --name <snake_case>` writes the next migration as
  `migrations/<YYYYMMDDHHMMSS>_<name>.sql`, diffing the working tree's schema
  against `HEAD`'s; `migrations/meta/` is gone. `@cire/api`: the shared
  `driverErrorText` replaces its own, and the test hooks follow drizzle 1.0's
  bun:sqlite session. `@tools/e2e`: seeds through drizzle 1.0's client option.

## 0.56.3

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

## 0.56.2

### Patch Changes

- Organiser sign-in is configured by one function in the Worker and the local Bun server: `oidcConfigFromEnv` (`lib/oidc.ts`) builds it from `OSN_ISSUER_URL`, `OSN_JWKS_URL`, `CIRE_API_ORIGIN`, `CIRE_OIDC_CLIENT_ID` and `CIRE_OIDC_CLIENT_SECRET`, all five or none. The Bun server still takes the issuer's own JWKS path when `OSN_JWKS_URL` is unset. With none, `/api/auth/oidc/*` sends the browser back to the organiser login page with `sign_in_unavailable`, as before. The local server adds three Gold organiser weddings owned by the dev profile when the E2E stack sets `CIRE_E2E_ORGANISER=1`, and nothing otherwise.

## 0.56.1

### Patch Changes

- The R2 reconcile test that walks workerd's cursor no longer fails on a busy
  machine: it seeds its 1,005 objects in requests of 100 keys, because a single
  long request left the next request on its keep-alive connection failing with
  "The socket connection was closed unexpectedly". Four comments in the cire/db
  schema drop their review-finding tags. Neither change alters what ships.

## 0.56.0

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

## 0.55.1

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

## 0.55.0

### Minor Changes

- A couple can list named cash funds — a honeymoon, a house deposit — and guests choose one when they give money through Stripe Checkout. Guests see a fund's name, picture and description, never its goal or what has come in.

  - `@cire/db`: migration 0088 adds `registry_contributions.item_title`, the fund's name as the guest saw it, and copies the current title onto every gift that names a listing. The dev seed has a fund.
  - `@cire/api`: `POST /registry/items` takes `kind: "cash_fund"` and a `targetMinor` goal, and refuses a field of the other kind with `400 invalid_item_fields` on create and edit. The guest list carries funds in their own `funds` array, offered only while money can be taken, a deployment's Stripe key included; without one, `cashGiftsEnabled` is false too. A fund's picture serves only while the fund is offered. A gift whose `itemId` is not a cash fund of this wedding is refused `409 fund_unavailable` before any row is written or Stripe is asked, and a fund cannot be reserved. A gift keeps its fund's name, so the gift log and `gifts.csv` still name it after the fund is renamed or deleted. `cire.registry.item.write` gains a `kind` attribute.
  - `@cire/invites`: the money panel asks what the gift is for — the couple's choice, or one of their funds. A fund that closed while the page was open is said so and the list re-read. The teaser band's picture row includes fund pictures.
  - `@cire/host`: the gift list adds and edits cash funds, with the goal shown to the couple only. Publishing counts a fund only while money gifts are on. A fund an older API saved as a gift is deleted at once.
  - `@tools/e2e`: the gift-list wedding has a cash fund and Stripe-ready settings; the claimed flow checks that neither money nor the fund is offered on a stack that cannot take a payment.

## 0.54.0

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

## 0.53.0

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

## 0.52.20

### Patch Changes

- The organiser's invite preview reads the gift list and never writes to it, as it never writes an RSVP.

  - `@cire/api`: every guest gift-list write — reserving, marking bought, releasing and giving money — admits only a `guest` household and answers `403 preview_read_only` to the wedding's host preview household. Giving money is refused before Stripe is asked anything. The checks ride in the statements that already check the household against the wedding, so no D1 round trip is added. The list read stays open to the preview, and `GET …/registry/mine` carries `preview: true` for it. The local dev server keeps a client address a request sends only when the E2E stack asks it to (`CIRE_E2E_CLIENT_ADDRESS=1`); otherwise the socket peer is the address. The E2E gift-list wedding has its host preview household.
  - `@cire/db`: migration 0085 sets every live claim a host preview household holds to `released`. The rows stay.
  - `@cire/invites`: in a preview, the gift page says "Preview mode", shows each Reserve button and the payment button disabled, and offers no Change or Release. A `403 preview_read_only` gets its own "Preview mode." message, and any other 403 a generic failure.
  - `@tools/e2e`: a `cire-registry-preview` flow opens the invitation at the preview code, sees the list with every Reserve disabled, and is refused `403` on a reservation sent anyway, with no claim row written. The organiser's claim goes out from its own client address, and the claim-budget test counts `code=` links as well as presses.

## 0.52.19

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

## 0.52.18

### Patch Changes

- Prove end to end that a couple's gift list stays behind the household's claim code.

  - `@tools/e2e`: two flows. `cire-registry-locked` opens the gift list with no code, on both page addresses, asks the API directly, reads the public invite payload, opens the invitation, and comes back with a stale `cire_claimed` hint beside a session the API never issued: every list read answers 401 and none of the gifts, the couple's headline or their message reaches the visitor. `cire-registry-claimed` follows the locked page to the invitation, enters the household's code, sees the band and then the whole list, and signs out to find it locked again. A source test fails when the flows claim more codes than cire-api's claim limiter allows in a minute.
  - `@cire/api`: the local server adds a second wedding, on Gold with a published list, when it boots with `CIRE_E2E_REGISTRY=1`, which only the E2E stack sets. The comment on the invite payload's gift-section copy now says that copy is public.

## 0.52.17

### Patch Changes

- The household member step reaches every guest household, not only those with `cire.account-linking` on. After a claim, a household of several is asked "Who are you?", `POST /api/rsvp` answers 409 `member_required` until it says, and every reply records its sender for "Answered by"; a household of one is chosen for. The musubi link box, and the `submitted_via_link` mark, stay behind the flag: with it off, `POST /api/claim/member` answers `accountLink: { enabled: false }`. A wedding listed in the new `CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS` secret (comma-separated wedding ids; unset ⇒ none) keeps the step behind the flag. A save from a page showing a member the session no longer holds (another tab chose someone else) now answers 409 `member_changed`, and the page asks "Who are you?" again. While linking is off, unlinking is refused for all but the linked account itself. The guest privacy notice now lists which member sent each reply. A new E2E flow, `cire-member-step`, proves the flag-off household's path end to end.

## 0.52.16

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.52.15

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

## 0.52.14

### Patch Changes

- Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.52.13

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

## 0.52.12

### Patch Changes

- Point config comments and the database README at the workflow that now deploys
  production. Production ships from `.github/workflows/production-release.yml` in
  approved releases; the dev tier still deploys from `deploy.yml` on every merge.
  Comments and docs only — no build, config value or runtime behaviour changes.

## 0.52.11

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.52.10

### Patch Changes

- Update Wrangler and enable native tracing on the Cire guest Worker. Production traces redact query strings; existing path-based guest links remain supported, and newly generated links use fixed routes with slugs in the query. The fixed routes look the wedding up through `POST /api/invite/resolve`, which answers the guest Worker's server-side call (no `Origin`) and treats a malformed slug as not found; they answer an API error as the path routes do, with the invitation shell. Production API tracing remains off while its path-bearing spans are reviewed.

## 0.52.9

### Patch Changes

- Refresh the eligible Effect 4.0.3, Vitest 5.0.3, and Three.js versions used by Cire.
  Enforce strict plus-one request decoding with the stable Effect Schema API.

## 0.52.8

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

## 0.52.7

### Patch Changes

- Every per-IP limiter answers before any sign-in work. `osnAuth` and the wedding
  role gates are Elysia resolves that run in `.use` order, and `osnAuthResolve` is
  gone. Handle search, wedding create, preview-code, remint, mark-shared and the
  registry contribute route mount their limiter first, so a refused request costs
  no session lookup, token verify or role-gate query, and a caller who fails
  sign-in spends the same per-IP budget as one who passes.

## 0.52.6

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

## 0.52.5

### Patch Changes

- The daily cron's two R2 orphan reconcilers (`cire-sheets` and `cire-assets`) gain stops, a hold and operator email.

  - An object at `reconcile/stop` in a bucket stops that bucket's reconciler before it reads anything; no deploy touches it, and while it is there the operator is emailed each run with how many days it has been in place. `CIRE_R2_RECONCILE_DISABLED`, declared `"false"` or `"true"` in every `wrangler.toml` tier, keeps both reconcilers out of the cron for a whole tier and emails the operator each run.
  - The lookup that names live keys also counts the rows that name them, in the same scan. A run whose count is less than half of the stored one deletes nothing, emails the operator, and keeps the earlier count, so later runs hold too until the rows recover, an operator deletes the bucket's position object (`reconcile/imports-position.json` or `reconcile/assets-position.json`), or 7 runs have held; the next run then accepts the lower count, deletes, and says so.
  - Every delete batch logs `r2 reconcile deleting orphan objects` at warning level and records its size on `cire.r2.reconcile.batch.size`.
  - Alerts go to `CIRE_OPS_EMAIL` through Resend, as the vendor-claim reminder does, with two retries a few seconds apart.

## 0.52.4

### Patch Changes

- Three unique conflicts answer their documented 409 on D1 rather than 500: a second account link for a seat (`already_linked`), a second upgrade press while one purchase is pending (`processing`), and a directory listing added twice to one wedding (`already_in_wedding`). Each reads the failed write through `driverErrorText` and matches the database's `table.column` wording, since on D1 the reason sits on the error's cause under a statement that names every column. An upgrade press that loses the insert to another now counts as `processing` in `cire.upgrade.checkout.started`. The co-host add matches the same way: only a failure on `wedding_hosts.osn_profile_id` reads as `already_host`, and a primary-key clash on a seat is a write error.

## 0.52.3

### Patch Changes

- Retention sweep and parting gift summary:

  - The gift-summary email prints its total with the currency's own minor unit
    (`formatMinor` in `lib/money.ts`): none for yen, three decimals for the
    Kuwaiti, Bahraini and Jordanian dinars.
  - The sweep counts the gift summaries before it reads anything to delete and
    writes them in the same D1 batch as the delete, so a summary and the deletion
    of what it counts commit together or not at all. If the gifts cannot be
    counted or the batch does not commit, nothing is deleted that run and an error
    is logged, for at most 30 days past a wedding's retention date; past that it
    is deleted without its summary and the loss is logged; a summary written but not mailed because the owners could not be
    read logs its own line. Both are counted in `cire.gift_summary.written` and
    `cire.gift_summary.unmailed`.
  - The email sender takes the organiser address lookup that keeps osn-api's
    answer status, so an osn-api that fails, rejects or hangs is logged with
    counts only; the status-dropping resolver is removed. Where the transport
    takes batches, the cohort's emails go in one batch call.
  - The cohort selects only weddings that still hold a household or an import,
    and a wedding that comes back with new gifts has them added to its stored
    summary.

## 0.52.2

### Patch Changes

- Tell CSP reports apart by site and by disposition.

  - Each `csp violation report` log line carries the reporting document's origin
    (`documentOrigin`, never its query or fragment) and a `site` label: `invites`,
    `host` or `vendor` when the origin is that entry of `WEB_ORIGIN`, otherwise
    `other`.
  - `disposition` is `enforce`, `report` or `unknown`. A report with no
    disposition is `unknown`, no longer `report`.
  - The `cire.csp.report` counter carries `site` and `disposition` beside
    `effectiveDirective`.
  - One request logs and counts at most 20 reports, then one
    `csp report batch truncated` line with the number dropped. An entry that
    names no directive is skipped.
  - Local dev reads the vendor portal origin from `WEB_ORIGIN` entry 3, so local
    vendor claim links point at the local vendor portal.

## 0.52.1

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

## 0.52.0

### Minor Changes

- People limit per tier: a wedding may hold 6 people besides the couple on Ivory, 15 on Gold and 40 on Crimson. Every seat below owner counts, and so does every owner beyond the first two.

  The API checks the limit inside the statement that writes — the seat INSERT, and the role UPDATE when one owner moves another below owner — so two requests racing for the last place cannot both win. An owner stepping down from their own seat is always allowed, and lowering a tier removes no one: a wedding over its limit keeps everyone and adds no one until it is under. A refused write answers 409 `people_limit_reached` with `{ used, limit, tier }`, and `GET`, `POST`, `PUT` and `DELETE` on `/hosts` carry `peopleLimit`. Re-adding a seated profile now answers 409 `already_host` on D1 rather than 500.

  The co-host panel shows "4 of 6 people" to every member. At the limit an owner sees why and an upgrade button in place of the add form; a wedding with one owner keeps an "Add as owner" form, behind a confirmation, for the partner.

## 0.51.4

### Patch Changes

- cire-api reads `RESEND_API_URL` to send mail to a local Resend emulator, under the same loopback-only rule as osn-api. A deployed tier refuses the variable: the Worker keeps serving, sends no Resend mail, and logs `email disabled: Resend misconfigured` with the reason. In `fetch` that happens once per isolate build, and in the cron after the last sweep. The Bun dev server sends to the emulator only when `RESEND_API_KEY` and `RESEND_API_URL` are both set, and refuses to start with a bad override (`localResendConfig`). The production deploy refuses to run while `RESEND_API_URL` exists as a secret, and a test fails if `wrangler.toml` sets it in any tier. The four Resend call sites share one config helper, `lib/resend-email.ts`.

## 0.51.3

### Patch Changes

- `@tools/oxlint-house`: new `no-unbounded-in-array` rule, on at `error`. It reports drizzle's `inArray` or `notInArray` when the list's length is not fixed by the source: each element is one bound parameter, D1 refuses a statement over 100, and `bun:sqlite` allows 999, so the overflow shows only in production. `jsonEachIn(list)`, a subquery, an array literal and same-file `as const` tuples pass; a list that an enforced cap keeps under 100 is suppressed on its line with a reason that names the cap.

  `@cire/api`: the organiser's premium-template read, a household's events on the invite, the carried-code check on an import preview, the vendor inbox's org filter and the before-image prune bind their id lists as one JSON parameter.

## 0.51.2

### Patch Changes

- The account-link POST checks the OSN sign-in after its per-IP limiter, so a refused request costs no organiser session lookup or token verify. `osnAuthResolve` is that check as an Elysia resolve, for routes with no role gate behind it.

  A plus-one's dietary reply on the invite is written only while the plus-one still carries the name the household attested it for, tested inside the RSVP write. A rename from another device that lands while the save is in flight refuses the save with `409 plus_one_changed`, as a stale page already was; the first D1 batch tests every attested name, so a refused save stores nothing unless the rename lands between two batches of one long save.

## 0.51.1

### Patch Changes

- Pin the rate limit on claiming a directory listing. `POST /api/vendor/claims/:token/consume` already sits behind the vendor portal's per-IP limiter (20 requests a minute); two tests now prove a limited request answers 429 before the org check, the token burn or any claim statement runs, and that a cookie-signed request pays only its session read.

## 0.51.0

### Minor Changes

- Unlock codes: the platform owner mints a code that moves a wedding to Gold or Crimson with no payment, and any owner of the wedding redeems it from Settings.

  `bun run --cwd cire/api mint-unlock-code --tier gold --by <operator> [--uses N] [--expires YYYY-MM-DD]` prints the code and the SQL row to apply; the row holds only the code's SHA-256. `POST /api/organiser/weddings/:weddingId/unlock-code` is owner-only and rate-limited per organiser. It checks the code, its expiry and its remaining uses and raises the tier in one D1 batch, so two weddings racing for a code's last use cannot both win. A code never lowers or repeats a tier, and is held back while an upgrade checkout for the wedding can still be paid. An unknown, expired or used-up code all get the same 404.

  Migration 0082 adds `unlock_codes` and `unlock_code_redemptions`; `weddings.tier_source` gains `code`.

## 0.50.4

### Patch Changes

- Five small fixes to the organiser API.

  Every CSV download now puts a `'` before a `=`, `+`, `-` or `@` that starts a cell or any `;`, tab or line-break segment inside one, after any invisible leading characters, so a spreadsheet set to split on `;` cannot run a planted formula. The guard sits immediately before the marker, header cells included. Uploading a round-trip `export/*.csv` takes exactly that guard back off after the formula scan, so values such as `-12 Smith Street` or a dash-list dress code come back as stored.

  The organiser registry image is kept by the browser for an hour (`private, max-age=3600` with a weak `ETag`) instead of a year, and each revalidation passes the sign-in, member and Gold gates before it can get a 304.

  Claiming a directory listing burns the token in one UPDATE that carries every check, so a claim costs four statements over two round trips and a refusal still never spends the token. The RSVP-changes card reads the caller's digest setting in its gate's statement, so it costs two statements. Two tests pin the organiser wedding list at one statement in the service and two in the route.

## 0.50.3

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

## 0.50.2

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

## 0.50.1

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

## 0.50.0

### Minor Changes

- Greet returning guests as returning. A household that has replied itself, fully or in part, now sees "Welcome back to your invite" with its name ("Welcome back to your invite, the Okafor Family", or "Welcome back to your invite, Anna") in place of its usual greeting once its invite opens, from a saved session or a code. While it still owes replies and RSVPs are open, a line under the greeting says "You still have replies to give", and the line goes once the last reply is in. A hero with no couple title shows "Welcome back to your invite" in place of "You're Invited". Replies the couple recorded for a household by phone or on paper do not count: the claim payload gains one flag for the household, `householdReplied`, true when any of its replies is its own, rather than a field on each reply. The organiser's own hero title and welcome message never change, and a first-time guest who replies during their visit keeps their first-visit greeting.

## 0.49.8

### Patch Changes

- Keep a cold CI test run from hanging. The R2 walk test now drives workerd's R2
  through a small Worker script, one request per call with plain JSON back,
  instead of Miniflare's proxy, whose every property read on a listed object is a
  blocking round trip. The cron tests in `tests/index.test.ts` and the three
  oxlint-house tests that lint with the root config get a 30 s budget instead of
  bun's 5 s default. Tests only.

## 0.49.7

### Patch Changes

- The daily cron deletes `cire-sheets` objects that no `imports` row names once they are seven days old, up to 500 a run, counting deletes on `cire.r2.objects.swept` with `bucket=sheets`. It lists at most 1,000 objects a run and resumes where the last run stopped, keeping its place in `reconcile/imports-position.json` in the same bucket, and asks D1 only about the keys it listed. Before deleting anything it checks that a key it knows is live is an object in the bucket and comes back from that lookup.

  The `cire-assets` reconciler shares that walk: it too lists at most 1,000 objects a run and resumes from `reconcile/assets-position.json`, and reads its live keys in one statement instead of three.

  The guest-data retention sweep also deletes each expired change's before-image, which it previously left behind, and sends its wedding and household id lists to D1 as one parameter each, so a cohort of more than 100 weddings or households no longer fails on D1's bound-parameter limit.

## 0.49.6

### Patch Changes

- The organiser portal can see and crop the invite's closing image without a guest session. A new route, `GET /api/organiser/weddings/:weddingId/invite/image/:slot`, serves invite images to the wedding's owners, editors and viewers, and the organiser read links the closing image there. The guest route still answers 404 to anyone who has not claimed a code at that wedding. Both routes now let a browser keep the closing image for an hour rather than a year, then ask the gate again. The builder's thumbnail, crop editor and previews load each image from one URL, so the browser fetches it once.

## 0.49.5

### Patch Changes

- The link preview, image save and picker thumbnail routes answer 503 in a deployed tier when their rate-limit binding is missing, instead of counting per isolate. The picker thumbnail route stops fetching for an organiser for a minute after three failed Images transforms inside a minute, then lets one trial request through; a transform the binding fails on its own no longer spends the monthly budget.

## 0.49.4

### Patch Changes

- Organiser RSVPs record which host wrote them. Every organiser save stores the
  host's OSN profile id on the reply, and an organiser's dietary consent record
  names the host who attested it (migration 0080). A plus-one's attested name is
  now checked inside the write, so a household rename between loading and saving
  refuses the save. The RSVP table badges a host's status change on a guest's
  reply as "Host-updated", and a save updates its row and tallies from the
  response instead of reloading the whole list.

## 0.49.3

### Patch Changes

- Test the last-owner guard under concurrent requests on D1: two owners demoting
  each other, two owners leaving, and a step-down crossing a removal each leave
  exactly one owner. Test that a wedding insert whose owner-seat insert fails in
  the same D1 batch leaves no wedding behind. The dev seed script's profile-id
  check now matches the whole value.

## 0.49.2

### Patch Changes

- A failed hand-off of a buffered vendor enquiry keeps its Zap chat in the new nullable `vendor_enquiries.handoff_chat_id` (migration 0079), so the next day's retry reuses that chat instead of provisioning another, and skips the send when the body already landed. The daily cron also emails the operator a count of vendor claims waiting for review when the `CIRE_OPS_EMAIL` secret and Resend are configured.

## 0.49.1

### Patch Changes

- The organiser portal's RSVP list shows "Answered by {first name}" under each reply sent by a household member, with a small "linked musubi" mark when the reply came through a linked account. No handle or account detail reaches the portal.

## 0.49.0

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

## 0.48.0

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

## 0.47.1

### Patch Changes

- Household member identity, behind `cire.account-linking`: after a claim the guest box asks "Who are you?", each reply and change-log row records the member who sent it ("Answered by"), and the musubi link binds to that member and shows the signed-in account's picture and handle with "Not you?". Migration 0075 adds `sessions.member_guest_id`, `rsvps.submitted_by_guest_id`, `rsvps.submitted_via_link` and `rsvp_changes.actor_guest_id`.

## 0.47.0

### Minor Changes

- Hold a redeemed vendor directory claim for an operator. The listing stays unowned and off the directory, and couples' enquiries stay buffered, until an operator confirms the claim with `scripts/cire-vendor-claim-review.ts`; the daily cron then hands the buffered enquiries to the vendor. The vendor portal shows the listing as awaiting confirmation.

## 0.46.20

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

## 0.46.19

### Patch Changes

- The registry link picker shows each candidate through cire-api, and the organiser portal's CSP `img-src` no longer admits any https origin.

  `POST /api/organiser/weddings/:weddingId/registry/link-preview/image` takes `{ url }`, fetches it under the link-preview SSRF guard, caps it at 5 MB, checks its magic bytes and re-encodes it to 320px through the Images binding, answering `Cache-Control: private, no-store`. It sits behind the preview's gates with its own 60-a-minute limiter (`REGISTRY_THUMB_RATE_LIMITER`). A deployed tier with no Images binding answers 503 rather than serve the shop's bytes. Transformed thumbnails are kept in the Workers Cache API for 30 days so a repeat costs no fetch and no transform, and cache misses spend from a monthly budget of 2,500 transforms across every wedding, counted in the new `link_thumb_transforms` table (migration 0072), so the picker can never use more than half the account's Images quota.

  `RegistryImageField` reads each thumbnail through `authFetch` into an object URL, so `cire/host/public/_headers` drops `https:` from `img-src` and its report-only header.

## 0.46.18

### Patch Changes

- Let a helper leave a wedding too.

  `DELETE /api/organiser/weddings/:weddingId/hosts/me` moves from `weddingMember()`
  to a new `weddingSeat()` gate that admits anyone holding a seat, whatever its
  role; the owner is still refused with 409 `owner_cannot_leave`. The portal's
  "Leave this wedding" control becomes its own component, `LeaveWedding`, and also
  appears on the helper's run-sheet screen, since a helper never sees the co-host
  panel.

## 0.46.17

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

## 0.46.16

### Patch Changes

- Turn off Workers invocation logs for cire-api (every tier) and cire-invites. An invocation record stores the request URL, and the public image and invite routes carry the wedding slug in the path. Application logs stay on. The image `cache.put` warning now logs the error name instead of its message, which could echo the cache key.

## 0.46.15

### Patch Changes

- An organiser's status change keeps every guest's dietary answer, and an organiser can record a plus-one's dietary requirements under an attestation of its own.

  - `@cire/dietary`: adds `ORGANISER_PLUS_ONE_DIETARY_ATTESTATION` (version `organiser-plus-one-2026-10-01`), the organiser's wording for a plus-one.
  - `@cire/api`: `PUT …/guests/:guestId/rsvps/:eventId` treats a body with neither `dietary` nor `dietaryPresets` as status-only for every guest, keeping the stored dietary answer, its consent record and `consent_source`. A plus-one's dietary data is stored under the new attestation version and the plus-one's current name (`dietaryAttestedName`); the guest wording on a plus-one gets 422 `plus_one_dietary_unavailable`, the plus-one wording on anyone else 422 `dietary_attestation_mismatch`, a stale name 409 `plus_one_changed`.
  - `@cire/host`: the RSVP editor opens the attestation box unticked, shows it only once the dietary answer is edited, and sends `{ status }` when it is not. A plus-one's reply offers the dietary fields under the plus-one wording.
  - `@cire/db`: the `consent_source` column comment.

## 0.46.14

### Patch Changes

- An organisation owns at most one directory listing: migration 0072 makes
  `directory_vendors.owner_org_id` unique, and a claim into an org that already
  owns a listing fails with 409 `org_has_listing` without spending the token.
  A claim binds only a listing nobody owns and spends the listing's other live
  tokens, and the claim preview is empty for a claimed listing. The claim link
  reaches the vendor by email only; the organiser sees whether the invite was
  sent, not the link.

## 0.46.13

### Patch Changes

- Fold the cash-gift household and item checks into the registry gate's single statement, and run the gift-summary grouped reads concurrently.

## 0.46.12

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

## 0.46.11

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

## 0.46.10

### Patch Changes

- Correct three comments that no longer matched the code, and make turbo's `check` re-run when a workspace dependency changes.

  - `turbo.json`: `check` now depends on a script-less `transit` task chained through `^transit`, so its hash covers every workspace dependency's files (Markdown excepted) and an edit to, say, `shared/db-utils` re-runs every dependent's type-check instead of replaying a cached green. Checks still run side by side; none waits on another.
  - `cire/api/wrangler.toml`: with no `STRIPE_SECRET_KEY` the portal does not hide the Connect panel; it shows the Money-gifts section and reports the Connect button's 404 as a toast.
  - `ImageCropModal.tsx`: the image API sends `Vary: Accept, Origin`; the comment now gives the reasons the modal's `<img>` still carries no `crossOrigin`.
  - Both invite `Document.astro` files and `claim-session.ts`: the gift-list band's split from `InvitePage` is no longer required by anything; the comments say so and name what the split costs.

## 0.46.9

### Patch Changes

- Guest routes answer a rate-limited request with 429 before the session lookup,
  so a refused request costs no D1 read. The claim and restore responses read the
  account-linking flag without waiting on a GrowthBook refresh while a recent
  payload is cached.

## 0.46.8

### Patch Changes

- `@cire/api`: every `WEB_ORIGIN` entry must now be an exact origin over
  `https://`; `http://localhost` is accepted only outside a deployed tier, the 503
  names a bad entry by position, and the cron digest skips itself on the same
  failure. The image serve warnings log the slot kind instead of the cache slot,
  which carried the wedding slug.

  `@tools/oxlint-house`: new `no-module-scope-process-env` rule, on for
  `cire/api/src/**`, reporting a `process.env` read that runs while a Worker
  module loads.

## 0.46.7

### Patch Changes

- Naming a plus-one now checks the inviter's permission and the wedding's guest
  cap inside the insert, so a revoke or another household's naming that lands in
  between cannot slip one past either. The organiser and vendor portals reload
  when the browser brings the dashboard back from its back/forward cache, and
  send `Cache-Control: no-store` on it, so Back after sign-out cannot show the
  signed-in page. The guest site's CSP names the cire-api of the build it ships
  with, on every tier. The organiser portal's selected module label is painted in
  `gold-ink`. The retention sweep runs two independent reads together.

## 0.46.6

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

## 0.46.5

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

## 0.46.4

### Patch Changes

- Answer the cire invite writes from the row they wrote, and take the wedding slug for image uploads from the editor gate, so each save and upload reads the wedding row once.

## 0.46.3

### Patch Changes

- Stop reading back rows the vendor directory has just written.

  - `directoryService.consumeClaim` takes the bound listing from the bind's
    `RETURNING` row, read beside the categories, instead of selecting it again. A
    claim costs 4 statements, not 5. The token is still burned before the bind
    starts, and a claim whose listing has gone now fails as an invalid claim
    instead of a 500.
  - `directoryService.upsertListingForOrg` takes an updated listing from the
    UPDATE's `RETURNING` row and answers with the categories it wrote, sorted,
    instead of reading both back.
  - `directoryService.getLiveListingById` now takes the wedding id and reports
    `inWedding` from the same statement, so adding a listing from the directory
    no longer runs a separate duplicate check. `vendorsService.existsForDirectory`
    is removed.
  - `vendorsService.create` reads only the top `sort_order` of the vendor's
    status group, not every row in it.

## 0.46.2

### Patch Changes

- Read the RSVP change list once when building the change-log statement, so the rows-affected guard passes.

## 0.46.1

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

## 0.46.0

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

## 0.45.0

### Minor Changes

- Tell a wedding's organisers when guests change their RSVPs.

  - `@cire/db`: migration 0068 adds `rsvp_changes` (one row per guest-side RSVP change: household, guest, event, kind and time; an AUTOINCREMENT `seq` as the read cursor) and `host_rsvp_notices` (each organiser's read marker, digest marker and digest switch, per wedding).
  - `@cire/api`: `POST /api/rsvp` logs each new or edited reply in the reply's own batch (dietary content is compared, never stored). `GET /rsvp-changes` and `POST /rsvp-changes/seen` serve every role that reads RSVPs; `PUT /rsvp-changes/digest` is the owner's and editors' own switch. The daily cron mails each wedding's owner and editors a count of the changes since their last digest (no guest names) and deletes change rows after 90 days. Removing a co-host deletes their notices row.
  - `@cire/host`: an "RSVP changes since your last visit" card on the Overview with the daily-email switch, and "New" badges on changed rows in the RSVP table until the organiser opens it.
  - `@cire/invites`: the privacy notice names the record of when a household's replies changed and its 90-day window.
  - `@cire/api`: `POST /api/rsvp` gets the same per-IP limiter as the other guest writes (20 a minute).

## 0.44.0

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

## 0.43.0

### Minor Changes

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

## 0.42.0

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

## 0.41.0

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

## 0.40.2

### Patch Changes

- Refuse an organiser's plus-one removal that reaches someone they were not shown.
  Both permission routes now take `removePlusOnes`, the plus-ones the organiser
  confirmed, by id and name as `GET …/guests` served them, in place of the boolean
  remove flag. Turning permission off goes through only when every plus-one in
  scope is on that list, and the check runs inside the write batch, so a plus-one
  named or renamed meanwhile makes the route answer `409 plus_one_named` instead of
  being deleted. A plain turn-off is checked the same way, so it can no longer
  commit over a plus-one named just before it. Unknown body keys are now a `400`.

## 0.40.1

### Patch Changes

- Allow `PATCH` in the API's CORS preflight. The organiser portal calls the API
  cross-origin with credentials, so the browser preflights every `PATCH` it
  sends, and the preflight answered `GET, POST, PUT, DELETE, OPTIONS` whatever
  was asked. Every checklist, budget, gift-list and vendor edit or reorder was
  refused before it left the browser. The allowed methods are now exactly the
  ones the routes answer, and a test fails when a mounted route uses a method
  the list leaves out.

  CORS now matches the request's `Origin` by exact membership in the allowlist,
  the rule the CSRF origin guard already applies, instead of the plugin's own
  matcher.

## 0.40.0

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

## 0.39.0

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

## 0.38.2

### Patch Changes

- Add `scripts/d1-latency-probe.ts`, which times what the first D1 query of a
  request costs on the dev tier: `GET /api/claim/session` with no cookie against
  the same request with an unknown `cire_session` cookie, which adds one `SELECT`.
  It reads the dev origin and the limiter budget from `wrangler.toml` and reports
  p10/p50/p90, the Cloudflare colo and the runner's region. The
  `cire-d1-latency-probe.yml` workflow runs it on demand from a GitHub-hosted
  runner. No Worker code changes; the session constraint stays `first-primary`.

## 0.38.1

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

## 0.38.0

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

## 0.37.25

### Patch Changes

- Cap the DNS lookups one registry link preview can make at 12. Each lookup is
  two DNS-over-HTTPS requests, so a preview now makes at most 28 outbound
  requests of its own however many image hosts the page lists. Before this, a
  page naming hundreds of hosts made the preview resolve each one in turn. A host
  past the budget is refused without a query and never offered as an image, and
  the preview logs one warning when that happens.

  The page scan also stops collecting at 32 candidates per band (social-card
  images and `image_src` links, as `<img>` tags already did), skips any candidate
  URL over 2,048 characters, and decodes only as much of a title as it keeps, so
  a hostile page no longer costs more CPU than a Workers Free invocation gets.

## 0.37.24

### Patch Changes

- Guest gift images now tell browsers and proxies to keep them for an hour, not a
  year. `GET /api/invite/:slug/registry/image/:name` has no auth, and its bytes
  went out as `public, max-age=31536000, immutable`, so unpublishing the gift
  list could not reach a copy a browser or proxy already held. The route now
  answers `public, max-age=3600` with no `immutable`, on a fresh transform and on
  a Worker-cache hit alike.

  `serveTransformedImage` takes a `lifetime` (`"immutable"`, the default, or
  `"revocable"`), and `imageCacheControl` builds the header for both serve paths.
  Every other image route keeps a year, and so does the Worker's own cached copy,
  since every lookup in it runs after the publish gate. A cache hit now goes to
  the client with no `Age` and a `Date` of now, so an entry stored more than an
  hour ago does not arrive already stale.

## 0.37.23

### Patch Changes

- Comments on the gift list now describe the code as it stands: the guest list read is session-gated, the gift-list band learns of a claim or a sign-out through the claim-session event, and the link preview's module doc states the rules a change to its URL guard must keep. A new test pins the band disappearing on sign-out without a reload. No behaviour changes.

## 0.37.22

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

## 0.37.21

### Patch Changes

- Fold two pairs of D1 reads into one.

  `directoryService.getLiveListingById` now reads the listing and its
  categories in one statement, a LEFT JOIN, instead of two queries run side by
  side. An id that is missing or not live costs one statement rather than two,
  and a hit costs one as well.

  The guest-data retention sweep now selects each wedding's final-event date in
  the query that picks the cohort, and hands it to the gift summary step, which
  no longer groups the `events` table a second time to find it. The sweep reads
  `events` once.

## 0.37.20

### Patch Changes

- Normalise each guest RSVP reply's dietary presets once per submit, and count a repeated preset once.

  `POST /api/rsvp` added `other` to each reply's preset list (when free text is present) twice: once
  to build the write and once again in the `cire.rsvp.dietary_preset.selected` counter loop. The route
  now builds the normalised replies once, after every gate has passed, and both the write and the
  counter read them. The shared upsert builder in `services/rsvp.ts` likewise serialised each reply's
  presets twice, once for the insert and once for the conflict update; it now serialises them once.

  The counter also counted a preset once per repeat within a reply. The schema accepts
  `["nuts", "nuts"]` and the row stores `nuts` once, but the counter went up by two. It now counts
  each distinct preset once per submitted reply, matching the row. Stored rows are unchanged.

## 0.37.19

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

## 0.37.18

### Patch Changes

- Read the gift export in one capped query, and take every export's filename
  from the member gate's own read.

  - **The gift export is one query.** Claims and cash gifts come back from a
    single `UNION ALL`, ordered newest first and limited in SQLite to the
    2,000-row ceiling plus one. Each table no longer reads up to the ceiling on
    its own for the Worker to merge, sort and cut.
  - **The truncation warning no longer logs a row count.** The read stops one row
    past the ceiling, so the count was always that. The warning now carries
    `truncated: true` and the ceiling.
  - **The slug comes from the gate.** `hostsService.authorize()` reads the
    wedding's slug with its owner, and `weddingMember()` exposes it as
    `weddingSlug`. The six organiser CSV exports (for the filename), `GET
    /events` (for event-image paths) and `POST /preview-code` (for the preview
    link) use it instead of reading the wedding row again.
    `weddingsService.slugOf` is gone; `claimService.listEvents` and
    `hostCodeService.ensureForWedding` now take the slug as an argument.
  - **The ceiling comment says what binds.** Streaming the response would spend
    the same CPU, so it would not raise the ceiling; the comment no longer says
    it would.
  - **New tests** hold the export to the portal's gift log column by column, pin
    which rows survive the ceiling, count the statements the export and the
    export routes issue, and run the union on real D1.

## 0.37.17

### Patch Changes

- Close the entitlement gaps on the organiser API and make the gate wiring
  something CI checks.

  - **Enquiries need `vendors`.** The couple's enquiry routes
    (`/api/organiser/weddings/:weddingId/enquiries/*`) now answer 402
    `payment_required` for a wedding without the `vendors` entitlement, like the
    vendor CRM and directory routes beside them. The gate sits after the role
    gate and before the write limiter, so an unentitled wedding cannot send a
    vendor email, open a chat or spend limiter budget. The portal already hid
    these routes from such a wedding; this is the answer to a direct API call.
  - **The owner gate folds the entitlement check too.** `weddingOwner(db, key)`
    takes the same optional key as `weddingMember` and `weddingEditor`, adding the
    presence check to its own query. The Stripe onboarding routes pass `registry`,
    so the owner's request costs one query instead of two. A fault confined to
    `wedding_entitlements` falls back to the plain owner query and a scoped 402,
    never a 500. The `EXISTS` column both folds use is now one function,
    `entitlementPresent()`.
  - **A test holds the pairing.** `tests/routes/entitlement-gate-pairing.test.ts`
    parses every file under `src/` and fails when a `weddingEntitlement(db, key)`
    mount is not directly behind a folding role gate with the same key, or when a
    role gate passes a key nothing reads. It also pins which files mount the gate.
  - **The gift-log export stays ungated, on purpose.** `gifts.csv` is the couple's
    own record and must stay exportable whether or not the wedding holds
    `registry`. The route now says so, and a named test fails if a plain gate is
    added.

## 0.37.16

### Patch Changes

- Count D1 queries that miss the per-request session. Each query prepared on the
  raw binding, because no session was on the async context, now increments
  `cire.d1.session_missing` (labelled `fetch` or `scheduled`). The first such
  query per client also logs a warning. Such a query still gives the right
  answer, since it goes to the primary, so without these signals nothing would
  show that read replication had stopped applying to it.

## 0.37.15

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

## 0.37.14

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

## 0.37.13

### Patch Changes

- Test the organiser routes with the credentials a real caller sends. Tests
  only; no runtime change.

  - `makeOsnTestAuth().sign` now takes the same optional claims as the shared
    signer, so a cire test can mint an expired, foreign-issuer or wrong-audience
    bearer token. `GET /api/organiser/weddings` gains expired-bearer and
    wrong-audience 401 cases, and the one-purpose `signAsOtherIssuer` is gone.
  - `POST /changes/preview` and `/apply` are now tested with the
    `cire_org_session` cookie and no bearer: a live session writes; a cookie
    naming no session, or an expired one, gets 401; a non-member's cookie gets
    403 from the wedding gate; and a live cookie from a foreign `Origin` gets 403
    from the origin guard with nothing staged. Two more cases send a cookie and a
    bearer together: a live cookie wins over the bearer, and a cookie naming no
    session falls through to it.
  - New `tests/test-helpers/organiser-session.ts` → `seedOrganiserSession()`
    mints a session the way the OIDC callback does. `internal-revoke.test.ts`
    now uses it in place of its own copy.

## 0.37.12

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

## 0.37.11

### Patch Changes

- Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner. In
  `@tools/pr-metrics` the default repository and the test fixtures' owner login
  now use the new name, so the same-repository check matches what the GitHub API
  returns.

## 0.37.10

### Patch Changes

- Point code comments at the wiki's new layout: one folder per product and
  `shared/` for what applies to all of them. Cire's pages now live in
  `wiki/cire/`, so `wiki/systems/cire-auth.md` now reads
  `wiki/cire/cire-auth.md`, and the session-metrics page moved to
  `wiki/conventions/`. Comments only; no behaviour changes.

## 0.37.9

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

## 0.37.8

### Patch Changes

- **The copied invite message says what the code is.** Line 3 was the bare claim
  code, so a guest who has never used the product had nothing telling them what
  the string was for. It now reads `Your invitation code: <code>`, in the same
  words as the guest site's own field. The label is composed around the code
  rather than written into the default prose, so a host who replaces line 1 still
  sends a labelled code; the message stays three lines. The organiser-facing
  `Family Code` column keeps its name — it is read by the person managing the
  list, not by the guest.

## 0.37.7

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

## 0.37.6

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

## 0.37.5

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

## 0.37.4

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

## 0.37.3

### Patch Changes

- Rename the change-apply response's `summary.importId` to `changeId`. Every request body and the
  preview response on `/api/organiser/weddings/:weddingId/changes/*` already called it `changeId`,
  so a caller had to read one name out of the apply response and post the other back. Service-layer
  `importId` names are unchanged — they name a row in the `imports` table, which keeps its name.

## 0.37.2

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

## 0.37.1

### Patch Changes

- Fade out and no-op the nav rows of locked modules instead of giving them upsell pages.

  A module the wedding is not entitled to no longer has a page. `isModuleLocked` derives the lock from the wedding's own entitlement set, `ModuleShell` coerces a locked module back to Overview, and the row stays in the rail and the sheet — faded, `aria-disabled`, navigating nowhere. Resting a pointer on it for three seconds, holding keyboard focus on it for the same delay, or clicking it opens a popover naming the module and offering an Upgrade button that is inert until checkout exists. The click path matters: the hover card ignores touch pointers, so a hover-only row would be dead on a phone.

  The command palette and the Overview vendors card drop a locked module rather than offering a route that lands somewhere else, and Overview no longer fetches vendors for a wedding that cannot open them. `UpsellPanel` and its two dedicated pages are gone. Server enforcement is unchanged: the 402 `payment_required` gate stays where it was.

  The vendors module's three panels join the registry in arriving as their own chunks rather than in the first load. That split was already argued for the registry on the grounds that an organiser without the entitlement never reaches the module; making the coercion real is what makes the same argument true of vendors.

## 0.37.0

### Minor Changes

- Mail the couple their registry gift summary at the moment the retention sweep deletes the per-gift detail. The sweep asks osn-api for the address of the account that owns the wedding (cire stores none of its own) and sends one email per wedding through the new `registry-gift-summary` template. Delivery is best-effort and never blocks the deletion: no address, no mail, and the sweep runs on.

  The kept summary now has a read path as well: the organiser's registry settings show the dated record of what was given once the detail is gone. Two fixes to the gift path go with it — a refund now settles the contribution that names the payment intent rather than the first row that matches it, and the contribution row is written before the Stripe checkout session opens, so a payment can no longer arrive for a gift that was never recorded.

## 0.36.56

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

## 0.36.55

### Patch Changes

- Connect a couple's Stripe account, so gifts of money can land in their bank
  rather than ours.

  This is the first half of cash gifts: onboarding and the account webhook. The
  guest-facing "give money" surface and hosted Checkout follow on top of it.

  **The couple are the merchant of record.** Gifts will be direct charges on their
  own connected account, so the money goes from the guest's card to their bank and
  cire never holds it. Holding gift funds, even in transit, is money transmission —
  that is the whole reason the integration is Connect rather than a platform
  checkout.

  **No `stripe` package.** Three REST calls and a signature check over `fetch`
  (`services/stripe.ts`). The official SDK is built around Node's http stack, and
  cire-api ships inside a 1MB compressed Worker budget it already shares with
  Elysia, Drizzle and Effect. A trade worth re-running if this file grows past the
  handful of calls the gift flow needs — not a principle.

  **Routes.** `POST …/registry/stripe/session` creates the connected account
  (Express; `card_payments` + `transfers`) if there is not one, then mints a hosted
  onboarding link; `POST …/registry/stripe/refresh` does one live account read and
  caches it, for the moment a couple come back from onboarding ahead of the
  webhook. Both are **owner-only**: every other registry write is `weddingEditor`,
  because adding a gift is ordinary help, but this names the bank account the money
  lands in.

  **Create-or-resume, never create-again.** Onboarding is a form people abandon.
  The route reuses any account already on the settings row, `stripe_account_id` is
  written through a `coalesce` so a second create can only ever fill a null, and
  Stripe's idempotency key is the second belt against a double-tapped button. A
  second connected account for one couple is the failure that needs a human at
  Stripe to unpick.

  **`POST /api/stripe/webhook`** verifies every delivery and handles
  `account.updated`, caching the two capability booleans. The check takes the raw
  request text (a parsed-and-reserialised body has already lost the property being
  checked), compares without a length- or value-dependent early exit, accepts any
  of several `v1` digests so a secret can be rotated, and refuses anything outside
  a 300-second window — a valid signature is valid forever, and without a window a
  captured delivery can be replayed at any time against the handler that records
  money. An event this product does not act on is acknowledged, not refused: the
  endpoint belongs to the platform account, and a non-2xx buys days of retries.

  **Intent and capability stay different columns.** `cash_gifts_enabled` is the
  couple's decision, `stripe_charges_enabled` is Stripe's. The webhook never
  touches the first, and `PUT /registry/settings` still refuses to enable cash
  gifts while Stripe cannot take a charge.

  **Both halves are key-optional, independently.** No `STRIPE_SECRET_KEY` ⇒ the
  onboarding routes are not mounted, so a deployment without a Stripe account has
  no payment surface rather than a broken one. No `STRIPE_WEBHOOK_SECRET` ⇒ the
  webhook route does not exist, because nothing else authenticates it. Ships inert
  until both secrets are set — see `wrangler.toml`.

## 0.36.54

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

## 0.36.53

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

## 0.36.52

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

## 0.36.51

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

## 0.36.50

### Patch Changes

- Take the patch-tier dependency upgrades from the 2026-09-11 review: `jose`
  6.2.10 → 6.2.12 in `@cire/api` and `@kobalte/core` 0.13.13 → 0.13.14 in the two
  Solid surfaces. Both are bug-fix and internal-refactor releases with no API
  change; the Kobalte fixes cover `aria-hidden` during modal handoff,
  interact-outside targets across shadow boundaries, and a Combobox filter reset
  on blur.

  No source change. Full findings are in `DEPS-REVIEW.md`.

## 0.36.49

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

## 0.36.48

### Patch Changes

- Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@cire/host` and `@cire/vendor`, using the same treatment established there.

## 0.36.47

### Patch Changes

- Rewrite every private-tracker comment reference in these packages to state the durable constraint directly (englishstreetventures/osn#924's highest-priority batch).

  Same fix as the versioned-package changeset for this branch: a citation to a closed tracker finding is replaced with the fact it established — the `__Host-` cookie prefix rationale, the entitlement-check fold's actual shape, the auto-size reflow guard's width-only blind spot (that finding is still open; the comment states the constraint without implying a fix or naming the tracker). No behavior changed, every edit is comment text, every rewrite independently verified against the real diff.

## 0.36.46

### Patch Changes

- Fix every `house/no-stacked-doc-block` site in these packages (englishstreetventures/osn#926).

  Same defect and treatment as the versioned-package changeset for this branch: a stacked doc block only has its last block attached, so the earlier one silently documents nothing. Merged where two blocks described the same declaration; relocated to line 1 where a genuine module doc had been pushed past the rule's line-1 exemption by a leading `import`. No prose rewritten, no behavior changed, every fix spot-checked against the real diff.

  `@tools/pr-metrics/index.ts` picked up the identical defect from a rebase onto a newer `main` after this branch's original 64-site sweep landed — a shebang (`#!/usr/bin/env bun`) occupies line 1 the same way the two pragma-pinned Vitest test files' `// @vitest-environment` line did, so the module doc block starting on line 2 was never exempt. Merged into the one declaration below it, same as those two.

## 0.36.45

### Patch Changes

- OTLP trace export on the deployed `api.cireweddings.com` Worker. `cireLoggerLayer`
  now merges `makeOtlpTracing(config).layer` alongside the redacting logger, so the
  `Effect.withSpan` call sites on the ~244 `runCire()` roots finally reach a
  collector instead of Effect's in-memory default tracer. `cireRuntime` is
  unchanged — it was already the single long-lived runtime every route runs on,
  which is exactly where the tracer needs to be.

  The Worker `fetch` now awaits the dispatch and schedules
  `ctx.waitUntil(flushCireTelemetry())` afterwards. That explicit drain is the only
  sound one on workerd: no fiber survives between requests, so the exporter's
  background interval either never fires or fires with no live context, and a
  failed background export disables the exporter — dropping spans — for 60 seconds.
  The flush never rejects and never blocks a guest's response.

  Inert unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set (see `wrangler.toml`): no
  layer, no flush, nothing POSTed, behaviour identical to before. Traces only —
  metric export stays deferred, because `@shared/observability` builds its
  instruments from the raw `@opentelemetry/api` meter, which Effect's `OtlpMetrics`
  cannot see.

## 0.36.44

### Patch Changes

- Migrate `@cire/api`'s Effect Schema surface to v4 — the last package on v3.
  **The whole monorepo now type-checks and passes its tests under Effect v4.**

  Everything phase 4 established applies here too (checks via `.check(...)`,
  `makeFilter` carrying its own message, `Literals([…])`, `decodeUnknownEffect`),
  plus four things cire hit first:

  - **`Schema.Union` takes one array**, not variadic members. Silent when it slips
    through — a two-member union read as a single member, and the inference
    degrades to `{}` rather than erroring at the call.
  - **`Schema.optionalWith(S, { default: () => v })` becomes
    `S.pipe(Schema.withDecodingDefaultType(Effect.succeed(v)))`** — 22 sites, all
    the same shape.
  - **A decode failure is tagged `SchemaError`, not `ParseError`.** Upstream's
    generated reference leaves `ParseResult.ParseError` as "TODO: needs
    guidance"; the compiler answers it. 41 `catchTag`/`catchTags` sites and one
    type annotation in `services/changes.ts`.
  - **`Cause` is a list of reasons**, so `cause._tag === "Fail" && cause.error
    instanceof X` becomes `Option.getOrUndefined(Cause.findErrorOption(cause))
    instanceof X`. That still refuses a defect, exactly as the `Fail` check did.

  `Schema.transform` → `Schema.decodeTo(target, SchemaTransformation.transform(…))`
  was needed only twice (the time-zone canonicaliser and the URL normaliser) and
  once for a clamp. Three "trim, then bound the length" pairs collapse to
  `Schema.Trim.check(isMinLength(1), isMaxLength(n))` — verified to trim before
  checking, so `"   "` is still rejected as blank. v4 short-circuits a `.check(…)`
  list on the first failure, so `TimeZone`'s length cap still runs before the ICU
  lookup it exists to protect.

  Two test fixes are consequences of phase 3's logger rework rather than of
  Schema. `cire/api`'s unhandled-error log test isolated its line by
  `startsWith('{"')`; the local renderer is indented now, so that filter caught a
  fragment. `Logger.layer` also replaces the whole active set, so there is no
  default logger left emitting the stack dump the filter existed to exclude — the
  whole capture is that one entry, which makes the "no raw SQLite message" check
  strictly stronger. Also drops five `Logger` imports left dead by phase 3.

## 0.36.43

### Patch Changes

- Apply the Effect v4 combinator renames.

  `catchAllDefect` → `catchDefect`, `catchAll` → `catch`, `either` → `result`,
  `zipRight` → `andThen`, `dieMessage` → `die(new Error(…))`, `Layer.scoped` →
  `Layer.effect`. Schema-decode tests that assert on a `Result` tag move from
  `"Right"`/`"Left"` to `"Success"`/`"Failure"`; the one test file decoding
  through `Schema.decodeUnknownEither` is left for the Schema phase, since that
  becomes an `Exit` rather than a `Result`.

  Second phase of the Effect v4 migration; the tree does not type-check until the
  `Schema` work lands.

## 0.36.42

### Patch Changes

- Move every Effect dependency to 4.0.0-rc.112 and convert the service keys.

  `DbService`, `AssetsR2Service` and `R2Service` move from `Context.Tag` to
  `Context.Service<Self, Shape>()(id)`, keeping their identifier strings. Call
  sites are untouched — a v4 service key still extends `Effect`.

  First phase of the Effect v4 migration; the tree does not type-check until the
  `Schema` work lands.

## 0.36.41

### Patch Changes

- Route every request's D1 queries through one D1 session, so read replicas can serve them.

  Without a session, each `prepare()` is an independent query and D1 sends all of
  them to the primary database. cire's primary is in Oceania, so a request served
  from a European or North American colo pays the full round trip to Sydney _per
  query_ — measured at ~36 ms each from a Sydney client against the OC primary,
  and far worse from further away. With replication on, a session pins the first
  query to the primary and lets every later query be served by any replica caught
  up to the bookmark the first one returned: N × distance collapses to one round
  trip plus N-1 local reads.

  - New `db/d1-session.ts`. The Elysia app graph is built once per isolate with
    the Drizzle handle baked in and ~50 route factories closing over it, so a
    per-request handle cannot be threaded explicitly. Instead the handle is built
    over a stable client shim whose `prepare`/`batch` delegate to whichever
    session is current on an `AsyncLocalStorage`, established per request in
    `fetch` (and once around the six `scheduled` sweeps). Outside a session the
    shim falls through to the raw binding — exactly today's behaviour — so losing
    the context costs latency, never correctness.
  - `createD1Db` now takes the two-method `D1QueryClient` rather than a full
    `D1Database`: those two methods (`prepare`, `batch`) are all Drizzle's D1
    driver ever calls, and are exactly what a `D1DatabaseSession` exposes.
  - The constraint is `first-primary`, never `first-unconstrained`, so a request
    always observes every write committed before it started. `routes/invite.ts`
    serves a `no-store`, edit-sensitive payload precisely so organiser edits show
    up on the guest invite's revalidation; one constraint Worker-wide keeps that
    from depending on which route was reached.

  Safe to ship before replication is enabled: with no replicas a session behaves
  exactly as today. Tests cover the routing (including two interleaved requests
  kept apart across Effect's fiber scheduler, which is what every service query
  runs on) and a real workerd-backed D1 via Miniflare.

## 0.36.40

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

## 0.36.39

### Patch Changes

- Clear six new high advisories and refresh a lockfile that had drifted behind its own ranges. The cire half of the same sweep.

  `fast-uri` 3.1.5 → 3.1.7 and `smol-toml` 1.6.1 → 1.8.0 both clear high advisories, and in both cases the version the advisory database names as fixed is not far enough: `fast-uri` 3.1.7 and `smol-toml` 1.7.1 each carry further high fixes that are not in the database yet, so no audit tool reports them. The `fast-uri` path runs through `@astrojs/check`, which every cire Astro package declares — the reachability is the type-checker's language server, not the request path.

  `astro` 7.2.9 → 7.2.10 matters most here, because `@cire/invites`, `@cire/host` and `@cire/vendor` are deployed. It fixes an SSR manifest placeholder not being replaced when the server build is minified, which caused a runtime `Invalid URL` crash at server boot. `@astrojs/cloudflare` 14.2.5 → 14.2.6 fixes React SSR failures on the first Cloudflare dev request when JSON logging is enabled. Astro is pinned at 7.2.10 rather than left to float: 7.3.x clears the three-day soak but not the fourteen-day rule for a minor.

  `cire/api/tests/index.test.ts` gains one member on its `StubSpan`: `@cloudflare/workers-types` 5.20260903.1 makes `recordException` required on `Span`. It is typed off the interface rather than restated, so the next daily types release cannot silently drift the stub away from the real signature. Nothing in the boot path records an exception.

  The gates that cover these packages all pass on the refreshed tree: type check across all 37 tasks, the full test suite, the Miniflare D1 tier, and every Worker and site build.

## 0.36.38

### Patch Changes

- Take oxlint and @oxlint/plugins 1.80.0 (from 1.78.0) and oxfmt 0.65.0 (from 0.62.0).

  oxlint 1.80 newly errors on five sites in this tree, all of them fair:

  - `cire/api/src/services/spreadsheet.ts` had a real, invisible U+FEFF sitting in the docblock that explains why an invisible U+FEFF breaks CSV imports. Replaced with a written-out escape sequence, which is what the comment meant to show.
  - Four indirect `(0, eval)` calls across `cire/host/tests/lib/theme.test.ts` and `cire/vendor/tests/lib/theme.test.ts`, which deliberately execute the real inlined theme boot script. 1.78 only caught the direct form; 1.80 catches `(0, eval)` too. Each now carries the same `no-eval` disable comment a sibling site in the same file already had.

  oxfmt 0.65 reformats nothing — 1435 files unchanged.

## 0.36.37

### Patch Changes

- Take @cloudflare/workers-types 5.20260830.1 (from 4.20260702.1), and update `tests/index.test.ts` to the tightened v5 shapes: `Span.setAttribute` now returns `this` with a required value, `Span` gained `setAttributes`, `Tracing` gained `startSpan`, and `ExecutionContext` gained the required members `exports` and `abort`. Test-only; no runtime change.

## 0.36.36

### Patch Changes

- Take the latest in-range release of 28 dependencies, raising each declared floor to what the lockfile already resolves to — effect 3.22.1, elysia 1.4.30, astro 7.2.9, @astrojs/solid-js 7.0.2, @astrojs/cloudflare 14.2.5, solid-js 1.9.15, @kobalte/core 0.13.13, motion 12.43.0, cropperjs 2.2.0, vite 8.2.2, vitest 4.1.11, wrangler 4.127.1, miniflare 4.20260730.0, happy-dom 20.12.0 and the rest.

  No source change. Every gate passes unchanged, including the Miniflare D1 tier and the real-Chromium browser tier.

## 0.36.35

### Patch Changes

- Take jose 6.2.10 (from 6.2.4). Releases 6.2.5 through 6.2.10 are all JOSE and JWT input-validation hardening, covering the access JWTs the organiser routes verify. No API change; the tightening only narrows what parses.

## 0.36.34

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

## 0.36.33

### Patch Changes

- Cut D1 round trips on cire's entitlement paths (osn-tracker#116, #117, #119, #120).

  - **Gated organiser routes** (`vendor-directory.ts`, `vendors.ts`, `registry.ts`):
    `weddingMember(db, key)` / `weddingEditor(db, key)` now fold the entitlement
    presence check into their own `authorize()` query (an `EXISTS` column, same
    idiom as `directory.ts`'s `inWedding`) instead of `weddingEntitlement`
    running a separate one after — a co-host drops from 3 selects to 2, an owner
    from 2 to 1. Every route that mounts a role gate WITHOUT an entitlement gate
    is unaffected: the key is optional and only the three gated route files pass
    one.
  - **CSV/editor import** (`services/import.ts`): `diffAgainstDb`'s capacity
    preview warning skips its entitlement query entirely once
    `existingGuests + guestCreates` can't possibly clear the 100-guest floor, and
    when it does run, `applyImport` reuses the derived cap (threaded through
    `ImportPlan.derivedCap`) instead of re-deriving it from a second query in the
    same request. Absent a cap on the plan, `applyImport` still enforces via its
    own query — never a way to skip the check.
  - **Capacity queries narrowed**: `assertGuestCapacity` and the preview warning
    above now read `WHERE entitlement IN ('capacity_500', 'capacity_1000')`
    instead of every entitlement row on the wedding. `setsForWeddings` (feature
    display + `organiser-weddings.ts`'s cap derivation) is untouched.

  No route contract changes; query-count claims proven by new tests
  (`wedding-entitlement-fold.test.ts`, `import-capacity-query-count.test.ts`)
  that count `db.select()` calls via a new `countingDb` test helper.

## 0.36.32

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

## 0.36.31

### Patch Changes

- Stop suppressing `no-await-in-loop` where the awaits do not actually need to be sequential.

  `commitBatch`, `commitGroupedBatches` and `commitGroupedBatchesReturning` in `cire/api/src/db/index.ts`, and `commitWriteSet` in `cire/api/src/services/import.ts`, each ran their statements in a `for`/`await` loop under a disable comment. The ordering those loops rely on is real — the statement lists are built children-first so a foreign key never dangles — so `Promise.all` is not available, but a promise chain expresses the same ordering without silencing the rule. The chunking logic the two grouped-batch helpers had each written for themselves is now one `chunkGroups` function, so they cannot drift apart.

  The R2 cleanup fallback in `cire/api/src/services/r2-cleanup.ts` deleted keys one round trip at a time; those deletes are independent and the chunk is already bounded, so they now go out together.

  No behaviour change. The disables that remain in cire sit on loops that are sequential by nature — redirect hops that each follow the last one's Location header, a clock-bounded poll, and an image picker with a deliberate cap that must not resolve candidates it will never reach — and each one now says so.

## 0.36.30

### Patch Changes

- Issue the two independent R2 puts in `storeBeforeImage` and `storeUpload` together instead of one after the other. Both write a fixed key with no dependency on the other, so awaiting them in sequence spent two round trips where one would do. They now go through `Promise.allSettled` and the first rejection is rethrown, which keeps the existing `R2Error` behaviour while making sure a second rejection is never left unhandled in a request context.

  Narrow the multi-key delete fallback in `reapR2Objects` to a synchronous throw. The array form of `delete` is a Cloudflare R2 feature that a single-key binding may not have, and the probe existed to detect that. It caught an asynchronous rejection too, so one failed multi-delete of a full chunk fanned out into up to 1000 single-key deletes against a bucket that had already refused the work. A binding that lacks the feature throws when called; a rejection means the delete itself failed, and is now counted as failed rather than retried per key.

  Cover the paths none of this had tests for: a bucket rejecting a delete, a put rejecting for one key of a pair, an asynchronous array-delete rejection not falling back to per-key deletes, and the dedupe, chunking and no-op behaviour of `reapR2Objects` itself.

## 0.36.29

### Patch Changes

- Fix every type error in `cire/api`'s test suite and wire up `bun run check` as
  the gate. `tsc -p cire/api/tsconfig.json --noEmit` now reports 0 errors across
  the package, tests included, and the package finally has a `check` script so
  `bun run check` stops skipping it.

  The fixes fall into a few classes:

  - Drizzle's `BaseSQLiteDatabase<"sync" | "async", ...>` resolves
    `.select().all()` and `.get()` to `T[] | Promise<T[]>`, which breaks indexing
    and iteration. Test helpers holding a concrete in-memory sync database now
    annotate with the exported `TestDb` rather than the general `Db` union, and
    stay structurally assignable back to `Db` for any caller.
  - Helpers that declared `Promise<Response>` while returning `app.fetch(...)`
    directly (typed `MaybePromise<Response>`) now wrap the call in
    `Promise.resolve(...)`.
  - `@cloudflare/workers-types`' ambient `Headers` does not expose
    `getSetCookie()` under this package's lib and types combination, so cookie
    reads use `res.headers.getAll("set-cookie")`.
  - New `test-helpers.ts#jsonBody` returns a real `JsonValue` instead of
    bun-types' `Response.json(): Promise<any>`, so `expect(await jsonBody(res))`
    picks the right `expect()` overload instead of the `(actual?: never)` one
    that `any` accidentally matches.
  - New `test-helpers.ts#mockFetch` builds a mock assignable to `typeof fetch`
    (the real `fetch` carries a `preconnect` method a bare async function lacks).

  No `as any`, `as unknown as`, `@ts-expect-error`, `@ts-nocheck` or lint-disable
  comments were introduced, and no assertion was weakened.

## 0.36.28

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

## 0.36.27

### Patch Changes

- Fix every type error in `cire/api`'s own source. The package was never
  type-checked — it has no `check` script, so `bun run check` skipped it and
  about a hundred errors accumulated behind the gap.

  Most were narrow: enum tuples typed as `[string, ...string[]]` instead of the
  union they carry, missing fields on a declared return shape, an error union
  that omitted a failure the code could actually raise, `Bun.Server` named
  without its type argument. Three are worth naming:

  - Session rotation had a hand-rolled `.batch()` feature-detect. It now calls
    `commitBatch`, the shared helper the importer and directory writes already
    use, with the same insert-before-delete ordering.
  - The organiser write routes drop a `.guard()` wrapper in favour of a second
    `.group()` on the same prefix — the form `organiser-hosts.ts` already uses,
    and the only way to run two gates over one path. The editor and owner gates
    still cover exactly the routes they covered before; `budget.test.ts` pins
    both directions (an editor creates items, an editor gets 403 on the cap).
  - The importer's RSVP warning filtered on `status !== "pending"`, but the
    column's enum is `attending | declined | maybe` and it is `NOT NULL` — "no
    answer yet" is the absence of a row. The check was always true, so it is
    gone.

## 0.36.26

### Patch Changes

- Type the R2 bucket `put`/`delete` interfaces after the real backend's return type (`R2Object` for a write, `void` for a delete, from the ambient Cloudflare `R2Bucket`) instead of bare `void`, so a dropped write can no longer typecheck as fine. The old `void` return let a real async delete or put be discarded silently — on the asset-erasure path, a dropped delete meant data that should be gone stayed. Callers that wrapped calls in `Promise.resolve(...)` only to satisfy the old lying type now just `await` them directly.

  This does not turn on floating-promise detection — nothing in the repo checks for that today, and lint is not type-aware. It makes the type honest, so a future type-aware lint rule could see the problem.

## 0.36.25

### Patch Changes

- Drop the one-release `/import/*` alias for the change API. The canonical
  `/changes/*` routes are now the only front door, and the apply/revert body
  field is renamed from `importId` to `changeId` (it names a change, not an
  import). The host portal's Import, Guests, Events and Change History panels
  send `changeId` only.

## 0.36.24

### Patch Changes

- Run the cire devloop behind portless — `https://invite.cire.localhost`, `https://host.cire.localhost`, `https://vendor.cire.localhost`, `https://api.cire.localhost`, `https://cire.localhost` — instead of ports 4321-4326 and 8787.

  The guest site's CSP gains one source, `https://*.localhost`, in `img-src` and `connect-src`: cire-api answers on `api.cire.localhost` under portless, branch-prefixed per worktree, so the exact host cannot be written down. `.localhost` is reserved and loopback-only, so it names nothing anyone else can serve — the same reasoning that already keeps `http://localhost:8787` in the production policy. Without it the devloop breaks the day the policy stops being Report-Only.

  Each package's `dev` is now `portless`, with the real command in `dev:app` behind the `dev-env` launcher from `@shared/dev-urls`. The launcher fills in `WEB_ORIGIN`, `PUBLIC_API_URL`, `PUBLIC_OSN_ACCOUNT_URL` and the rest from the app's own portless hostname, so a worktree's surfaces always address that worktree's API rather than whichever stack happened to claim the port. The Astro ports moved into `astro.config.mjs`, which is what `PORTLESS=0` falls back to.

## 0.36.23

### Patch Changes

- Fold the `POST /api/rsvp` read-back into the write batch.

  The endpoint committed its upserts and then read the household's rows back in a
  second round-trip. New `commitGroupedBatchesReturning` helper carries a trailing
  select through the same chunked `db.batch()` call — riding in the final chunk
  where it fits, and shipping as its own trailing batch at the statement ceiling —
  so the write and its read-back cost one round-trip instead of two. The read-back
  is still keyed only on the authenticated `familyId`. `submitRsvps` and
  `getRsvpsForFamily` keep their existing behaviour; both paths now build their
  statements through shared helpers so they cannot drift apart. Proven over real
  D1 in `test:d1`, the only environment where a batch can order or map results
  wrongly. P-W1.

## 0.36.22

### Patch Changes

- Give each invite image slot its own cache-key version.

  The `?v=` version for the hero, story and footer slots came from one
  per-wedding `images_updated_at` column, so re-uploading a single slot moved
  every slot's URL — guests re-fetched images whose bytes had not changed, and
  the whole wedding's transform cache was orphaned at once. Each slot's version
  is now an FNV-1a digest of its own R2 key, which moves exactly when the bytes
  move. The hero digest also folds in the backdrop blur radius, because that blur
  is applied server-side to the `hero-bg` variant and the response is cached
  `immutable` for a year.

## 0.36.21

### Patch Changes

- Build the Effect runtime once per isolate instead of once per call.

  `runCire` / `runCireSync` each constructed a fresh `FiberRuntime` and rebuilt
  the logger layer through `Effect.provide` on every invocation. Both now delegate
  to a single module-scope `ManagedRuntime`. `Layer.suspend` stays on
  `cireLoggerLayer`, so config loading is still deferred to first call — on
  workerd `process.env` is unpopulated at module-eval time.

## 0.36.20

### Patch Changes

- Give the D1 integration tests the same cold-start budget their hooks already had.

  The hooks in `cire/api/src/db/d1-integration.test.ts` carry a 30s timeout because booting workerd on a fresh CI runner takes seconds. The test bodies were left on bun's 5s default, and they are not cheap either — every statement is a real round-trip over workerd's loopback socket, so the test that seeds 51 events one at a time runs ~6-9s on CI against ~0.4s locally. It timed out, and the next test failed 16ms later on the now-disposed stub, taking `@cire/api#test` red on unrelated pull requests. One constant now covers hooks and tests alike.

## 0.36.19

### Patch Changes

- Collapse the duplicate `directory_vendors` reads in enquiry creation.

  `POST /enquiries` read the same listing row three times — in the route, in
  `enquiryService.open`, and in `issueClaimForListing`. It is now read once in the
  route as the union projection all three need and passed down.
  `issueClaimForListing` keeps its own `ownerOrgId` gate on that row, so the
  decision still lives where it did. `enquiries.quote()` builds its response from
  the values it just wrote instead of re-reading after the `UPDATE`.

## 0.36.18

### Patch Changes

- Cut two D1 round-trips off `POST /api/rsvp`.

  The guest-ownership check and the invitation lookup were two sequential reads
  over the same rows; they are now one LEFT JOIN, still keyed only on the
  authenticated `familyId` so the endpoint's ownership guarantee is unchanged.
  That join and the family/deadline join no longer wait on each other — they run
  under `Effect.all({ concurrency: "unbounded" })`. Six round-trips down to four
  per submit. P-W1.

## 0.36.17

### Patch Changes

- Chunk the RSVP write set under D1's per-batch statement ceiling.

  `submitRsvps` built one write set and committed it unchunked, but the endpoint
  accepts up to 200 RSVPs and D1 rejects a batch over 50 statements — so a large
  household submit answered 500. It now commits through `commitGroupedBatches`
  with one singleton group per upsert: each upsert is independent and idempotent
  on `(guestId, eventId)`, so giving up whole-set atomicity beyond the ceiling
  costs nothing a retry can't fix. The 200 cap is unchanged. Covered by a
  Miniflare (`test:d1`) case submitting 51 pairs — one over the ceiling — since
  the bun:sqlite fallback commits sequentially and cannot fail this way. P-W2.

## 0.36.16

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

## 0.36.15

### Patch Changes

- Comments only: repoint the cire "tracked in wiki/todo/..." references at GitHub
  Issues — findings at the private `englishstreetventures/osn-tracker`, planned work at open
  issues in `englishstreetventures/osn` under `label:product:cire`. No behaviour change.

## 0.36.14

### Patch Changes

- Guest-facing registry surface. A published registry is now readable from the
  invite site, and a household can reserve, mark purchased and release a gift
  against its claim-code cookie.

  `GET /api/invite/:slug/registry` returns the couple's copy and the item list;
  `GET .../registry/image/:name` serves a gift photo through the same transform
  pipeline as the rest of the invite; `GET .../registry/mine` returns the calling
  household's own claims, plus the shipping address once it has earned it;
  `POST`/`DELETE .../items/:itemId/claim` delegate to the existing
  `registryService.claim` / `releaseClaim`, so the guest-side business logic has
  one home.

  Three things worth knowing:

  - **Every failure on the public routes is one 404 with one body.** Unknown
    slug, wedding without the `registry` entitlement, and registry not yet
    published are three different facts, and a guest URL is public, so all three
    answer identically. Organisers still get a 402 on their own routes; guests
    must not be able to tell a drafted list from a wedding that does not exist.
  - **The slug decides the wedding, never the cookie.** Every write resolves the
    wedding from the URL and hands that id to the service, so a session minted
    for one wedding does nothing on another.
  - **The shipping address is earned.** It ships only to a household holding a
    live claim, only when the couple has set one, and only once
    `shippingVisibleFrom` has passed.

  Also adds the registry section copy (`registryEyebrow` / `registryHeading` /
  `registryBody` / `registryTone`, columns that existed but were never read) to
  the public invite payload, alongside the other section copy.

  Everything here stays behind the `registry` entitlement, which no wedding
  holds.

## 0.36.13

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

## 0.36.12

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

## 0.36.11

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

## 0.36.10

### Patch Changes

- Read the OIDC relying-party flow from `@shared/osn-auth-client` instead of
  keeping a private copy.

  `lib/opaque-token.ts` and `services/oidc-login.ts` are deleted; `lib/cookie.ts`
  is now nine thin wrappers naming cire's three cookies over the shared codec.
  The fake issuer in `test-helpers/oidc-issuer.ts` re-exports the shared one with
  cire's return origin bound in.

  One new constant, `lib/oidc.ts`'s `CIRE_OIDC_TX_HMAC_INFO` — the HKDF `info`
  cire derives its transaction-cookie MAC key under, imported by both the runtime
  config and the test helper so the two cannot drift. Changing it invalidates
  only in-flight transactions, which live ten minutes, so a bump costs at most
  one retried sign-in.

  `OrganiserIdentity` is now an alias of the shared `OsnIdentity`. Pure refactor:
  no route, cookie or wire format changed.

## 0.36.9

### Patch Changes

- Add `POST /api/claim/signout` — the guest counterpart to the organiser's
  `/api/auth/signout`. Revokes the `cire_session` the caller presents and clears
  the cookie.

  Until now there was no way for a guest to end a household session:
  `sessionService.revoke` had no guest-facing caller, so a 30-day credential that
  auto-exercises on every page load could only be ended by expiry or an organiser
  action. Mounted as its own sibling instance and deliberately without
  `sessionAuth`, so it is idempotent: the case that most needs to succeed is a
  stale cookie still sitting in a browser, and a 401 there would leave it in
  place. Always answers 204 and always clears the cookie; the revoke is
  best-effort. Closes the guest half of security backlog S-M2.

## 0.36.8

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

## 0.36.7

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

## 0.36.6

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

## 0.36.5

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

## 0.36.4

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

## 0.36.3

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

## 0.36.2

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

## 0.36.1

### Patch Changes

- Add the missing `test:d1` script so the D1 integration lane runs in CI

  `@cire/api` was the only API package without a `test:d1` script, so its
  `src/db/d1-integration.test.ts` had no entry point at all. It now matches osn,
  pulse and zap, and all four are invoked by a new root `bun run test:d1` from
  both `ci.yml` and `deploy.yml`.

  That lane is the only coverage of the asynchronous D1 driver used by
  dev/staging/prod — every other suite runs on synchronous `bun:sqlite` — and it
  had never run in CI, which let zap's test rot into a stale fixture that was
  failing silently. It is pinned to `--concurrency=1`: concurrent Miniflare
  workerd instances contend and fail spuriously.

## 0.36.0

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

## 0.35.6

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

## 0.35.5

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

## 0.35.4

### Patch Changes

- Export dietary requirements per event in the RSVP CSV.

  Reported from the live wedding: a guest was marked "fish only" for the mehendi
  and the download showed no dietary note for them at all.

  `rsvps.dietary` is stored per (guest, event) — one reply per event, each with its
  own field — but the CSV emitted a single aggregate `Dietary Requirements` column,
  filled by scanning the guest's replies in event order and taking the first
  non-empty one. Any guest with notes on two events silently lost all but one, and
  which one survived depended on the events' start times.

  There is no correct winner to pick. A guest who eats fish at the mehendi and is
  vegetarian at the reception has two true answers, and each event's caterer needs
  their own. So the column follows the data: `RsvpExportRow.dietary` is now a
  `string[]` index-aligned with the status cells, and the CSV interleaves the pair
  — `<Event>`, `<Event> Dietary` — so whoever is catering one event reads its
  status and its note side by side. The aggregate column is gone rather than kept
  alongside; keeping it would have kept the lossy value on the sheet.

  A dietary cell blanks on exactly the condition the status cell blanks on (the
  guest isn't invited to that event), so a reply that outlived its invitation can't
  show a requirement beside an empty status.

  The in-dashboard RSVP view was already per-event and is unchanged — which is why
  the note was visible in the portal but not in the download.

## 0.35.3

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

## 0.35.2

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

## 0.35.1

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

## 0.35.0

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

## 0.34.1

### Patch Changes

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

## 0.34.0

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

## 0.33.2

### Patch Changes

- Refresh dependencies across the cire stack as part of the monorepo-wide
  maintenance audit — `astro` 7.1.1 → 7.1.3, `@astrojs/cloudflare` 14.1.3 → 14.1.4
  (fixes an Actions dev-server crash and an over-ridden `cache: { enabled: false }`
  in wrangler config), `tailwindcss` 4.3.0 → 4.3.3, `wrangler` 4.100 → 4.114,
  `miniflare` → 4.20260722.0, `vitest` → 4.1.10, `solid-js` 1.9.13 → 1.9.14, and
  `effect` 3.21.2 → 3.22.0.

  All patch/minor bumps; no breaking changes or migration steps.

## 0.33.1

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

## 0.33.0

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

## 0.32.8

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

## 0.32.7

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

## 0.32.6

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

## 0.32.5

### Patch Changes

- Drop the three local copies of the rows-affected helper and read
  `rowsChanged` from `@shared/db-utils` instead.

  `session.ts`, `retention.ts` and `directory.ts` each carried their own version
  of the same function — one of them declared inside an `Effect.gen` body. They
  all guard compare-and-swap writes, where the wrong read inverts the gate: a
  successful write reads as "nothing changed". `@osn/api` had exactly that bug in
  production. One shared helper means the next package to write a CAS has
  somewhere to reach for, and a driver shape added later is added once.

  No behaviour change — the shared helper reads the same three shapes the copies
  did.

## 0.32.4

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

## 0.32.3

### Patch Changes

- Invite design selector: `design_id` on the customisation row, `PUT /invite/design` with catalog validation and a (dormant) `premium_templates` entitlement gate, a guest-site design registry with the existing layout as the `classic` pack, and an organiser Design section with lock badges.

## 0.32.2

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

## 0.32.1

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

## 0.32.0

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

## 0.31.5

### Patch Changes

- Wire feature flags into `@cire/api` and gate OSN account linking behind
  `cire.account-linking` (default OFF).

  The flag provider is built once per isolate from `GROWTHBOOK_CLIENT_KEY` /
  `GROWTHBOOK_API_HOST` / optional `KV_GB_PAYLOAD` and injected into the
  account-link route factories (and decorated onto the Elysia context as `flags`).
  `wrangler.toml` carries the `GROWTHBOOK_API_HOST` var and commented
  `GROWTHBOOK_CLIENT_KEY` + `KV_GB_PAYLOAD` setup (top-level + `env.production`).

  **Gate — OSN account linking.** `cire.account-linking` (default off) hides the
  guest "Link your Pulse account" surface: `GET`/`POST /api/account/link` answer
  503 ("disabled") when the flag is off, and the guest UI (`PulseAccountLink`)
  already hides the section on a 503 probe — so linking stays hidden with no
  frontend change, independent of whether the ARC linking keys exist. The POST
  guard is defense in depth. Turn the flag on in the GrowthBook dashboard to
  reveal it — no deploy needed.

## 0.31.4

### Patch Changes

- Vendors S4 PR C — enquiry frontends. Couple side: an Enquiries sub-tab in the Vendors module (inbox + thread, quote card + one-click "Add to budget", non-E2E notice) plus "Enquire" entry points on directory-browse cards and CRM rows. Vendor portal: an account-level enquiry inbox (labelled by the enquiring wedding), thread with reply box, structured quote form, and the non-E2E notice. Backend: the enquiring wedding's name is now returned on the vendor enquiry list so the inbox can identify who is enquiring.

## 0.31.3

### Patch Changes

- Add vendor-side enquiry routes + claim-flush wiring (Vendors S4 PR B).

  New `/api/vendor/enquiries` surface (osnAuth-gated) for the vendor operator:
  list enquiries across their claimed listings, read a thread, reply, and attach a
  structured quote (`{ amountMinor, note? }` → mirrors `vendors.quoted_minor` +
  `vendor_enquiries.quoted_minor`, status `quoted`, Zap message + couple email).
  The per-enquiry org gate resolves the owning org from the enquiry's listing and
  404s on a cross-tenant id (no enumeration); reply/quote run behind the per-user
  enquiry limiter.

  Central fix: `directoryService.consumeClaim(token, orgId, claimingProfileId)`
  now records `directory_vendors.claimed_by_profile_id` in the same UPDATE that
  binds `owner_org_id`, so a production-claimed listing reads as CLAIMED by the
  enquiry service. After a successful claim, the vendor-portal consume handler
  flushes any enquiries buffered against the listing via
  `enquiryService.onVendorClaimed` (best-effort).

  Perf/security fix pass (prep-pr): scope the `/api/vendor/enquiries` list to the
  caller's own org(s) before the scan (reuses the `profile-orgs` ARC resolver,
  indexed `owner_org_id IN (...)` predicate — removes the cross-tenant full-table
  scan + unbounded ARC fan-out; fail-closed to an empty list when the caller has
  no orgs), cap `getMessages` at `{ limit: 50 }` (Workers 6MB wall), and flush
  buffered enquiries on claim with bounded concurrency (`Effect.all({ concurrency:
  5 })`) instead of a serial loop.

## 0.31.2

### Patch Changes

- Vendors S4: couple-side enquiry routes under
  `/api/organiser/weddings/:weddingId/enquiries`. `GET /enquiries` (list) and
  `GET /enquiries/:id/messages` are `weddingMember`-gated reads; `POST /enquiries`
  (open), `POST /enquiries/:id/messages` (reply), and
  `POST /enquiries/:id/add-to-budget` are `weddingEditor`-gated writes behind a
  per-user rate limiter (viewer co-hosts get 403 `read_only_role`). Every
  id-bearing handler re-loads the enquiry scoped to the gated wedding and answers
  404 on a cross-tenant mismatch. Service tagged errors map to HTTP:
  `EnquiryNotFound`→404, `EnquiryAwaitingVendor`→409 `awaiting_vendor`,
  `ZapUnavailable`→503. The enquiry service (zap c2b client + email sender) is
  built once in `createApp` from injected deps and wired from env in `index.ts`
  (`createZapChatClientFromEnv` over `ZAP_API_URL` + the existing cire ARC key);
  a null zap client keeps the routes mounted with open/reply degrading to 503.

## 0.31.1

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

## 0.31.0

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

## 0.30.8

### Patch Changes

- Remove the separate event "location config" subsystem — the free-text event `address` is the sole location source.

  The stored coordinates + pricing region on `events` (`location_lat`, `location_lng`, `pricing_region`, added by migration 0030) were a redundant, separate config whose only consumers were unbuilt Phase 3 planning features (per-event vendor-radius search, per-region pricing estimates). Nothing guest-facing read them: the Google Maps embed is built from `address` alone (no lat/lng, no geocoding, no map API key). If Phase 3 ever needs coordinates it will geocode `address` on-demand then (YAGNI).

  Removed: the three columns (migration `0036_drop_event_location_config.sql`, a plain `ALTER TABLE … DROP COLUMN` — no index/FK/UNIQUE/CHECK on them), the `event-location` write route + service, the `settings/geocode` route + Google geocoder + the `GOOGLE_GEOCODING_API_KEY` binding, the `pricing-regions` derivation lib, the `EventLocationBody`/`GeocodeBody` schemas, the event-location + geocode metrics, and the organiser `EventLocationsPanel` (unmounted from the schedule tab).

  Payload change: the guest + organiser event payloads (the organiser events read, the events-store `EventRow`) no longer carry `locationLat` / `locationLng` / `pricingRegion`. The wedding `GET /settings` response drops `geocodingAvailable`.

## 0.30.7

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

## 0.30.6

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

## 0.30.5

### Patch Changes

- Fail-closed when the `CLAIM_RATE_LIMITER` native binding is missing in a deployed tier.

  The Worker entry (`cire/api/src/index.ts`) read the native Workers rate-limit
  binding for the pre-auth guest claim endpoint and, when absent, **silently fell
  back to a per-isolate in-memory limiter**. Because that limiter is per-isolate it
  gives almost no real cross-request protection, so a misconfigured/missing binding
  silently downgraded the claim-code brute-force defence (small keyspace) with no
  signal — the wrangler foot-gun where named envs don't inherit the top-level
  `[[unsafe.bindings]]`.

  Now the binding is REQUIRED in any deployed tier: when it's absent and the tier
  (from `OSN_ENV`, via `@shared/observability` `loadConfig` — the same signal that
  drives the log level) is `dev`/`staging`/`production`, the edge handler
  `Effect.logError`s and refuses with a 503 on every cold isolate, mirroring the
  Turnstile / `weddingMember` fail-closed convention. The `local` tier keeps the
  in-memory fallback so `bun run dev` and bun:sqlite tests boot without the binding.
  The prod Worker declares the binding under `[env.production.unsafe.bindings]` in
  `wrangler.toml`, so the guard only trips on a genuine misconfiguration. Regression
  tests cover local→fallback, deployed→503, and binding-present→native.

## 0.30.4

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

## 0.30.3

### Patch Changes

- Cire guest+event editor E2: shared validation module + ID-aware diff.

  Extracts the parser's semantic rules into `services/guest-event-validation.ts` (pure, Effect-free) so both front doors of the reconcile pipeline — the CSV import today and the editor draft-save later — accept/reject identically (parser parity). Adds the canonical `DesiredState` Effect Schema (`{ events, families }`, optional stable ids, a `publicId` per household). The parser now **honours** the fidelity columns the E1 exporter emits (`Event ID`, `Guest ID`, `Family Code`, and the internal `Family ID` under full fidelity) instead of ignoring them, while preserving E1's header-collision contract exactly. `diffAgainstDb` becomes ID-aware: when a stable id is present a rename is an update (not remove+create), and the no-id path stays byte-identical to today's plans. No DB migration.

## 0.30.2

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

## 0.30.1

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

## 0.30.0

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

## 0.29.1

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

## 0.29.0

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

## 0.28.0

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

## 0.27.0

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

## 0.26.2

### Patch Changes

- T-S1 (platform PR 0): mechanical enforcement of the three-way DDL lockstep
  contract. New `src/db/ddl-lockstep.test.ts` replays the full
  `cire/db/migrations/*.sql` chain (filename order, exactly as
  `wrangler d1 migrations apply` runs it) into one in-memory DB, the `setup.ts`
  test DDL into another, and diffs a normalised structural snapshot of each
  (columns, foreign keys, indexes, checks — ignoring cosmetic differences like
  column order, index names, and drizzle-kit's `PRIMARY KEY NOT NULL` spelling);
  the Drizzle schema (`@cire/db`) is introspected via `getTableConfig` and
  diffed against the migrated shape too. A schema change to any one surface now
  fails the suite until all three agree.

  The test immediately surfaced and fixes four real drifts in the `setup.ts`
  mirror (tests were passing against a shape production D1 does not have):
  fabricated `DEFAULT ''` on `events.start_at`/`end_at`/`timezone`, a missing
  `guest_events_event_id_idx`, the stale single-column `guests_family_id_idx`
  (prod has composite `guests_family_id_sort_idx` since migration 0004), and an
  invented CHECK constraint on `rsvps.status` (no migration ever created one —
  status validity is app-layer). Also deletes the fourth mirror: the mini-DDL in
  `schema.test.ts` is gone; its constraint-behaviour tests now run on
  `createDb()`'s primary mirror. Unblocks the Phase 0 `families` rebuild
  (households ≠ claim codes) — see `cire/wiki/todo/platform.md`.

## 0.26.1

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

## 0.26.0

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

## 0.25.0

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

## 0.24.1

### Patch Changes

- Account-link bridge now mints its `GET /graph/internal/profile-account` ARC token with the dedicated `graph:resolve-account` scope (S-M1 pulse-onboarding least-privilege change on osn-api). Requires the cire-api service registration to carry `allowedScopes: "graph:read,graph:resolve-account"` — see the production-deploy runbook §6.

## 0.24.0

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

## 0.23.15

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

## 0.23.14

### Patch Changes

- Performance: migration 0026 replaces the dead `events_sort_order_idx` and the
  single-column `events_wedding_idx` with a composite
  `events_wedding_id_sort_idx (wedding_id, sort_order)`, serving every
  wedding-scoped events read's filter + order from one B-tree and dropping a
  dead index's write cost on the import path. The cire/api test-DDL lockstep
  mirror is updated to match.

## 0.23.13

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

## 0.23.12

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

## 0.23.11

### Patch Changes

- Docs-only: correct a stale cire perf backlog line. cire never shipped PBKDF2 claim-code hashing — the guest claim code is a plaintext unique `families.public_id` matched by equality, defended by per-IP rate limiting + Turnstile + code entropy. Closed the aspirational "lower PBKDF2 iterations" item with the accurate design note. No code change.

## 0.23.10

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

## 0.23.9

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

## 0.23.8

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

## 0.23.7

### Patch Changes

- Chunk `applyImport`'s D1 write set so a large guest list can't exceed D1's
  per-Worker-invocation query cap.

  - `applyImport` previously committed its entire FK-ordered write set as a
    single `db.batch([...])`. Every statement in a batch counts as one query
    against D1's per-invocation cap (50 on the Free tier cire runs on, 1000 on
    Paid), so a few-hundred-row diff would blow past it. `commitWriteSet` now
    splits the ordered statement list into sequential chunks of
    ≤`MAX_STATEMENTS_PER_BATCH` (50) and awaits each `batch()` in order.
  - Dependency ordering is preserved: the statement list is built in strict
    FK order (removes → event/family/guest creates → updates → link removes →
    link creates) and chunks are awaited serially, so a chunk boundary can
    never run a child insert before its parent. The bun:sqlite path (no
    `.batch()`) is unchanged — sequential awaited statements.
  - Atomicity is now per-chunk, not whole-import: D1 has no multi-batch
    transaction, so a mid-import failure can leave a partial apply. This is the
    accepted tradeoff — `services/revert.ts` already reconciles a partial apply
    by re-diffing the prior import's CSVs and re-applying. No cross-batch
    transaction machinery was added.
  - New `src/db/d1-integration.test.ts` case builds a 120-statement diff
    (40 families × family + guest + link) against a real Miniflare D1, asserts
    the batch is dispatched as ceil(120/50) = 3 chunks (50/50/20), and that
    every row — including guest_events links whose parent guest insert lands in
    an earlier chunk — is applied correctly.

## 0.23.6

### Patch Changes

- Fix `pin.it` Pinterest board resolution failing on every short link. Pinterest
  changed `pin.it` to redirect through its first-party URL shortener
  (`pin.it/<id>` → 308 `api.pinterest.com/url_shortener/<id>/redirect/` → 302
  `www.pinterest.<tld>/<user>/<board>/`), but `resolvePinUrl`'s redirect-follow
  allowlist was `pin.it`-only, so the chain was abandoned at the middle hop and
  the short link fell back unresolved — guests only ever saw the fallback link,
  never the embedded board. Broadened the SSRF-safe redirect-follow allowlist to
  include `api.pinterest.com` + the Pinterest board hosts (still a strict
  first-party allowlist; off-allowlist redirects still stop the chain). Adds a
  regression test for the real two-hop chain.

## 0.23.5

### Patch Changes

- `cire-assets` orphan reconciliation — closes the open `cire-assets` half of
  IB-S-L2 (R2 data-erasure). Invite images live in the `cire-assets` bucket
  (binding `ASSETS`), keyed `assets/<weddingId>/...` and referenced by
  `wedding_invite_customisations.hero_image_key`/`story_image_key` and
  `events.event_image_key`. When a re-upload's (or remove's) best-effort delete of
  the SUPERSEDED object fails, that object is orphaned forever (no R2 lifecycle).
  The retention sweep deliberately never touches this bucket (it keeps the live
  invite), so a separate reconciliation was needed.

  New `services/asset-reconcile.ts` (`assetReconcileService.reconcileOrphans`),
  wired into the daily cron `scheduled` handler alongside the session + retention
  sweeps (passed `env.ASSETS`). It cursor-paginates the `assets/`-prefixed objects
  and best-effort deletes those referenced by NO live DB row (reusing the
  bucket-agnostic `reapR2Objects`, `cire.r2.objects.swept` with `bucket=assets`).

  Because this deletes real wedding photos, it is fenced by mandatory fail-safe
  guards:

  - **Abort-on-uncertainty** — the live (referenced-key) set is read from D1
    first. If that read FAILS, or returns an EMPTY set while the bucket holds
    `assets/` objects (a strong signal the DB read is wrong), the run ABORTS and
    deletes NOTHING. We never delete unless we can positively confirm what's live.
  - **Grace period** — an object is a candidate only if its R2 `uploaded` time is
    older than a 7-day window, so a freshly uploaded image whose DB-row write is
    momentarily lagging is never reaped.
  - **Prefix scoping** — only keys under `assets/` are ever considered or deleted.
  - **Per-run cap + chunking** — capped at 500 deletions/run (logged if capped;
    the next run continues). Deletes are best-effort (logged, no PII, bounded
    metric); a delete failure never aborts the run. Runs off the hot path (cron).

  Tests (`asset-reconcile.test.ts`): referenced keys never deleted; unreferenced +
  old IS deleted; unreferenced but too-new is NOT (grace); empty referenced-set
  against a non-empty bucket deletes nothing (abort guard); `list()` throwing
  aborts; non-`assets/` keys ignored; per-run cap respected across cursor pages;
  absent binding is a no-op.

  Also in this PR (docs/audit only, no behaviour change):

  - **AL-C-L1 (compliance)** — added `guest_account_links` rows to the data-map +
    retention compliance pages (purpose: optional invitation surfacing in Pulse;
    lawful basis: Art. 6(1)(a) consent/opt-in; cascade-delete covers
    guest/family/wedding erasure; documented the OSN-side-account-deletion orphan
    behaviour — cire holds `osn_account_id` with no FK, so OSN deletion won't fan
    out; resolution: orphan-tolerant).
  - **Session-cookie `Domain=` audit** — confirmed the `cire_session` cookie is
    same-origin to cire-api end to end (set by + sent only back to
    `api.cireweddings.com`), so host-scoping is correct and more secure than a
    broad `Domain=.cireweddings.com`. Resolved: no `Domain=` needed. Stale comment
    in `lib/cookie.ts` updated with the rationale.
  - **`GET /api/events` audit** — assessed as OBSOLETE: events already reach guests
    via the `POST /api/claim` response and the public invite carries
    hero/story/theme; a standalone public event-list endpoint has no caller and
    would leak event details pre-claim. Not implemented by design.

  No DB migration (reconciliation/purge logic only).

## 0.23.4

### Patch Changes

- Security-hardening pass on cire/api (six open items from `cire/wiki/todo/security.md`).

  **OBS-S-L2 — stop logging the raw error message.** The root `onError` boundary in
  `src/app.ts` logged `error.message`, but the redacting logger scrubs by object KEY,
  not by substring inside a string value — so a rare unhandled message echoing guest
  input or a D1 internal (e.g. `no such table: families`) landed verbatim in operator
  logs. It now logs only non-sensitive identifiers: the Elysia `code`, the error
  `name`, and (for `Data.TaggedError` defects) the tagged `_tag` — never the
  free-form `.message`. The response body stays the generic `{ error: "Internal
  error" }`. A new `app.test.ts` test asserts the structured line carries the error
  name but not the raw SQLite message.

  **AL-S-L2 — collapse the account-link 409 oracle.** `POST /api/account/link`
  distinguished a `409 already_linked` from a `409 account_already_in_family`, the
  latter revealing that some OSN account is already seated elsewhere in the caller's
  own household (a membership oracle). Both conflicting UNIQUE indexes (`guest_id`
  and `(family_id, osn_account_id)`) now map to a single opaque
  `AccountLinkConflict.reason = "already_linked"` in `services/account-link.ts`, so
  the two cases are indistinguishable end-to-end (tag → status → body). Service +
  route tests updated.

  **MalformedSpreadsheet reason lockdown.** `MalformedSpreadsheet.reason` is now the
  closed union `MalformedSpreadsheetReason` (the exact static literals) in
  `services/spreadsheet.ts`, with a doc comment stating the constraint: `reason` must
  only ever carry static literals, never interpolated cell contents (which would
  reflect attacker-controlled spreadsheet data into the 422 body). `CsvParseResult`
  narrowed to match. A future contributor passing an interpolated string is now a
  compile error. Audited every construction site — all static today (the row/column
  NUMBERS are fine; no cell CONTENTS interpolated).

  **No-raw-SQL audit (confirm-only, clean).** Confirmed all D1 access goes through
  Drizzle's query builder. The sole `` sql` `` use is a parameterised
  `` sql`max(${events.date})` `` (column placeholder, no user data); `.run()`/`.all()`
  are query-builder terminals; the only `.exec(...)` is the static test-DB DDL. No
  raw or interpolated SQL.

  **Invite-token-in-URL audit (confirm-only, clean).** Confirmed no internal DB id
  reaches a URL on guest surfaces — claims use the family `publicId` code and host
  preview uses the `HOST-*` code; `slug` is the public identifier. Internal ids
  (`:weddingId`/`:eventId`/`:familyId`) appear only on auth-gated `/api/organiser/*`
  routes; `:guestId` on the account-link DELETE is scoped to the caller's own
  session+household and never shared.

  **CI guard — placeholder D1 `database_id`.** Added `scripts/check-d1-database-id.sh`
  (grep-only) which fails if `cire/api/wrangler.toml` carries the placeholder
  sentinel, an empty id, or any `placeholder`-flavoured id, with an actionable
  message. Wired as the first step of the `deploy-cire-api` job in
  `.github/workflows/deploy.yml`, before the D1 migrate + Worker deploy.

## 0.23.3

### Patch Changes

- Cut round-trips on the cire guest hot paths (RSVP submit + invite claim) and
  stop buffering served original images in Worker memory.

  - **P-W1 — batch the RSVP upserts.** `rsvpService.submitRsvp` issued one
    awaited `INSERT … ON CONFLICT` per guest×event pair, so a family RSVPing to N
    pairs cost N sequential D1 round-trips. New `rsvpService.submitRsvps([...])`
    builds one upsert statement per pair and commits them as a single
    `db.batch([...])` via `commitBatch` — atomic, one Workers↔D1 round-trip on
    D1; sequential in-process on bun:sqlite (no `.batch()`), mirroring
    `applyImport`. `submitRsvp` is now a thin single-element wrapper, so the
    per-pair upsert + Art. 9(2)(a) dietary-consent stamping + per-pair
    `metricRsvpUpserted` are unchanged. `POST /api/rsvp`'s submit loop is one
    `submitRsvps` call.

  - **P-W2 — pipeline `claim.lookup`'s independent reads.** After the required
    family-by-publicId read, the three reads keyed only off `family` (wedding
    slug, guests + event-memberships, this family's rsvps) now issue together via
    `Effect.all({...}, { concurrency: "unbounded" })` instead of serially — ~1
    fewer serial round-trip on the hot path (no-op concurrency on bun:sqlite).
    The events read stays sequential after — it depends on the event ids derived
    from the guest rows. Response shape is byte-identical.

  - **IB-P-I2 — stream the served original image.** The no-transform serve path
    (no Images binding, or an account without the product) now uses
    `fetchAssetStream` to pipe R2's `obj.body` `ReadableStream` straight into the
    `Response` instead of holding the whole (≤5 MB) image via
    `obj.arrayBuffer()`. `response.clone()` tees the stream so the Cache-API
    `put` and the returned body each get a copy. The Images transform path is
    unchanged — the binding needs the bytes buffered, and its failure fallback
    serves those same buffered bytes.

  Hot-path correctness rests on the sync/async DB bridge: every batch/read works
  on both bun:sqlite (tests/local, sync) and D1 (prod, async). Covered by the
  existing claim + invite serve suites plus new batch-upsert and
  `fetchAssetStream` tests.

## 0.23.2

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

## 0.23.1

### Patch Changes

- Retention sweep now reclaims the R2 objects it orphans (IB-S-L2 / C-H1, data
  erasure). The daily 1-year guest-data retention sweep deleted expired weddings'
  `imports` DB rows but never the uploaded guest/event spreadsheets they
  referenced in the `cire-sheets` bucket — D1's `ON DELETE cascade` fans out
  within D1 but never reaches R2, so those CSVs (which carry guest PII) were
  orphaned forever.

  - `retentionService.sweepExpiredGuestData(now, { sheets })` now **collects each
    expired wedding's `events_r2_key`/`guests_r2_key` BEFORE the D1 deletes**
    (once the rows are gone the keys are unrecoverable), runs the existing
    all-or-nothing D1 delete batch, **then** best-effort deletes those objects
    from the `SHEETS` binding. The cron `scheduled` handler passes `env.SHEETS`.
  - New reusable, bucket-agnostic `services/r2-cleanup.ts` `reapR2Objects(bucket,
    label, keys)`: dedupes + chunks (≤1000 keys/request), tries the R2 multi-key
    `delete([...])` first and falls back to per-key deletes, is **best-effort**
    (a failed chunk is `Effect.logError`'d with chunk index + count only — never
    keys or guest data — and swallowed so the sweep never aborts), and emits the
    bounded-cardinality `cire.r2.objects.swept` counter (`bucket` ∈ sheets|assets,
    `result` ∈ ok|error).
  - The `cire-assets` invite images (hero/story/event) are deliberately **not**
    reaped: the retention sweep keeps the wedding/events shell and the live
    invite, so those rows survive and keep pointing at their objects (deleting
    them would 404 the live invite). That orphan path (re-upload-failure orphans +
    a future wedding-DELETE fan-out, which would reuse `reapR2Objects` for the
    `ASSETS` bucket too) stays an open IB-S-L2 / C-H1 follow-up. No organiser
    wedding-delete flow exists today, so the retention sweep was the only orphan
    source to hook.

  No DB migration (purge logic only).

## 0.23.0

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

## 0.22.0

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

## 0.21.1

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

## 0.21.0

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

## 0.20.0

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

## 0.19.1

### Patch Changes

- Harden the `pin.it` resolver against an SSRF allowlist-bypass on redirect.

  The import-time `resolvePinUrl` loop checked the SSRF allowlist only on the
  INITIAL url. Once a `pin.it` short link issued a 3xx, the loop assigned the
  redirect target to `current` and re-fetched it on the next iteration WITHOUT
  re-validating the host — so a first-party `pin.it` link that redirected
  off-allowlist (to a private IP, cloud-metadata endpoint, or attacker host)
  would be fetched by the Worker.

  Fix: re-validate every hop. After resolving a redirect's `Location`, we first
  try to canonicalise it (a real pinterest board ends the chain successfully);
  otherwise we only continue following while the next URL is STILL an `https://`
  `pin.it` / `www.pin.it` host. The moment the chain leaves the allowlist and
  isn't a board, we stop and fall back to the original url — the off-allowlist
  host is never fetched. The initial guard now also requires `https:` (plain-http
  `pin.it` inputs pass through without a fetch). Added tests asserting
  off-allowlist and private/metadata redirect targets are never fetched.

## 0.19.0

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

## 0.18.5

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

## 0.18.4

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

## 0.18.3

### Patch Changes

- Refactor: import `createWorkersRateLimiter` / `WorkersRateLimitBinding` from the shared `@shared/rate-limit` package instead of the cire-local `lib/workers-rate-limiter.ts` (now removed). No behaviour change — the implementation was promoted into `@shared/rate-limit` so osn-api and cire-api share one fail-closed wrapper.

## 0.18.2

### Patch Changes

- Enable Cloudflare Workers observability on cire-api: add `[observability]`
  (`enabled = true`, `head_sampling_rate = 1`) and mirror it into
  `[env.production.observability]` (named environments do not inherit the
  top-level block), so Workers Logs + invocation records persist for 7 days and
  show in the Cloudflare dashboard. No app-code change. Validated with
  `wrangler deploy --env production --dry-run`.
  </content>
  </invoke>

## 0.18.1

### Patch Changes

- Wire the `cireweddings.com` custom domain into the cire production config,
  replacing the `example.com` / `pages.dev` placeholders.

  - `cire/api/wrangler.toml` `[env.production]`:
    - `WEB_ORIGIN = "https://cireweddings.com,https://app.cireweddings.com"` (guest
      apex + organiser portal; each entry is `https://…` so the edge Origin guard
      admits both).
    - `OSN_JWKS_URL = "https://id.cireweddings.com/.well-known/jwks.json"` and
      `OSN_ISSUER_URL = "https://id.cireweddings.com"` (must equal osn-api's own
      `OSN_ISSUER_URL`); `OSN_AUDIENCE` stays `osn-access`.
    - custom-domain route `[[env.production.routes]]` (`pattern =
      "api.cireweddings.com"`, `custom_domain = true`) serving cire-api on
      `api.cireweddings.com`.
  - Build-time `PUBLIC_*` for the static Astro Pages sites are set in the production
    build env (`.github/workflows/deploy.yml`), with localhost dev fallbacks kept in
    source: cire/invites → `PUBLIC_API_URL=https://api.cireweddings.com`,
    `PUBLIC_SITE_URL=https://cireweddings.com`; cire/host →
    `PUBLIC_CIRE_API_URL=https://api.cireweddings.com`,
    `PUBLIC_OSN_ISSUER_URL=https://id.cireweddings.com`,
    `PUBLIC_CIRE_WEB_URL=https://cireweddings.com`. Adds a `deploy-cire-organiser`
    Pages job (the portal previously had no deploy job) and updates the
    `.env.example` files.

  Config + CI only; no app logic changed. dev/staging keep their current config.
  Validated with `wrangler deploy --env production --dry-run` and prod builds of both
  sites (URLs confirmed baked into `dist`).

## 0.18.0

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

## 0.17.0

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

## 0.16.0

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

## 0.15.2

### Patch Changes

- Fix local dev 429s on every rate-limited route (preview-code, claim, account-link,
  invite writes).

  The `Bun.serve` local entry (`src/local.ts`) has no Cloudflare edge in front of
  it, so requests arrive without a `cf-connecting-ip` header. After the W5
  fail-closed IP-keying hardening, `rateLimitMiddleware` treats an unresolved IP as
  `UNRESOLVED_IP` and returns 429 before the counter is consulted — so every gated
  route 429'd on the first request locally.

  The local entry now injects the socket peer (`server.requestIP(...)`, falling back
  to `127.0.0.1`) as `cf-connecting-ip` so per-IP limiting resolves a real key.
  Production (`src/index.ts`, behind Cloudflare) is unaffected and keeps the
  fail-closed posture — Cloudflare sets the real header at the edge.

  Also corrects the stale `cire/CLAUDE.md` note that called the local dev server
  `wrangler dev` (it's the `Bun.serve` entry; wrangler is `dev:wrangler`).

## 0.15.1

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

## 0.15.0

### Minor Changes

- Enforce the 1-year guest-data retention promise with a scheduled sweep.

  cire's privacy notice promises guest data is deleted 1 year after the final
  wedding event. A new `retentionService.sweepExpiredGuestData(now)` Effect
  deletes the personal data — `rsvps` (incl. special-category dietary text +
  `dietary_consent_at`/`dietary_consent_version`), `guests`, and `families`
  rows, plus the wedding's `imports` bookkeeping rows — for every wedding whose
  latest event date is more than `RETENTION_AFTER_FINAL_EVENT_MS` (365 days)
  before now. The wedding + events shell is kept; weddings with no events are
  kept (the window cannot be proven to have lapsed). It runs alongside the
  existing session sweep on the same daily cron, with a `cire.guest_data.swept`
  metric counting reclaimed guest rows.

  The uploaded-sheet R2 objects behind expired `imports` rows are not yet
  reaped (the sweep has no R2 binding) — tracked as a TODO for a separate
  R2-aware pass / lifecycle rule.

## 0.14.0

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

## 0.13.0

### Minor Changes

- Add a scheduled sweeper that prunes expired guest sessions (C-M2/C-M15).

  Every guest login writes a `sessions` row with a 30-day TTL, but the read
  path only _reports_ expiry (`validate` returns `expired`) — it never deletes
  the dead row, so the table grew unbounded.

  - New `sessionService.sweepExpired(now)` deletes every session whose
    `expiresAt <= now` (inclusive boundary) and returns the deleted row count,
    emitting the new `cire.session.swept` counter (sum tracks reclaimed rows).
  - The Worker default export gains a `scheduled(event, env, ctx)` handler that
    runs the sweep against a per-isolate D1 Drizzle client and keeps the isolate
    alive via `ctx.waitUntil`. The existing `fetch` handler is unchanged.
  - `wrangler.toml` adds a `[triggers] crons = ["0 4 * * *"]` daily 04:00 UTC
    trigger. No separate retention knob — `expiresAt` already encodes when a row
    becomes dead.

## 0.12.0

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

## 0.11.1

### Patch Changes

- Wire cire-api wrangler config for production: set the real prod D1 `database_id`, add the organiser portal origin to the prod `WEB_ORIGIN` allowlist (placeholder pending real domain), flag the OSN issuer/JWKS URLs as required-before-prod, and redeclare D1 + R2 bindings under `[env.production]` (named envs do not inherit top-level bindings).

## 0.11.0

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

## 0.10.0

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

## 0.9.2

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

## 0.9.1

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

## 0.9.0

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

## 0.8.0

### Minor Changes

- Bring cire/api up to the OSN observability standard for logs, traces, and
  metrics — adapted to its Cloudflare Workers (workerd) runtime.

  - **Redacting logger**: adopt `@shared/observability/logger` via a new
    `cireLoggerLayer` + `runCire` / `runCireSync` helpers (`src/observability.ts`),
    provided at every Effect run. Guest PII annotated onto a log line
    (`firstName`, `dietary`, `publicId`/claim code, `cire_session`,
    `osnAccountId`, …) is now scrubbed by the shared deny-list — previously cire
    used Effect's default, non-redacting logger.
  - **No `console.*`**: the two local dev-server banners now use
    `Effect.logInfo`.
  - **Traces**: `Effect.withSpan("cire.<domain>.<op>")` added to the claim,
    rsvp, session, import, revert, and weddings services (invite + account-link
    already had spans; account-link span names renamed under the `cire.`
    namespace). The one outbound S2S call (osn-bridge → osn-api) now goes through
    `instrumentedFetch`, propagating a W3C `traceparent`.
  - **Metrics**: new `src/metrics.ts` — typed counters/histograms under the
    `cire.*` namespace with bounded string-literal attribute unions (claim,
    session, rsvp, import apply/revert/parse-rejection, invite save/upload, and
    account-link request/unlink/resolve-duration).

  Workerd-safe: only the `effect`- and `@opentelemetry/api`-only subpaths are
  imported, so the Worker bundle still builds (verified via `wrangler` dry-run).
  Metric/trace **export** on workerd remains deferred — the spans and counters
  are no-ops until an exporter (otel-cf-workers / Analytics Engine) is wired, but
  the recording call-sites are correct and type-checked today.

## 0.7.0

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

## 0.6.1

### Patch Changes

- Scope `diffAgainstDb` to a single `weddingId` so spreadsheet imports are
  tenant-isolated. `events` / `families` filter on their `wedding_id`
  column; `guests` / `guest_events` (which carry no `wedding_id`) are
  reached by an inner join through `families` — the link-table join is
  load-bearing, since a per-table `WHERE wedding_id = ?` couldn't scope
  `guest_events` and would read another wedding's links as removals. The
  interim `MultiWeddingImportUnsupported` fail-closed tripwire (and its 409
  route mapping) is removed; preview / apply / revert now run safely with
  more than one wedding present.

## 0.6.0

### Minor Changes

- Migrate cire/api from Hono to Elysia to match the platform convention.
  Route factories (createClaimRoutes, createRsvpRoutes,
  createOrganiserWeddingsRoutes, createOrganiserImportRoutes) composed by
  createApp; middleware rewritten as Elysia plugins (scoped derive +
  onBeforeHandle); organiser auth now uses the shared Elysia adapter from
  @shared/osn-auth-client/middleware/elysia. Runs with aot: false
  (Cloudflare Workers forbids dynamic code evaluation) and a sentinel
  parse hook on POST routes so handlers keep the lenient manual
  request.json() semantics. All route paths, status codes, response
  bodies, and headers are preserved, with two deliberate exceptions:
  unhandled errors now return a generic JSON 500 ({ "error": "Internal
  error" }) instead of Hono's plain-text default, and the Worker entry
  now fails closed (503) on a schemeless WEB_ORIGIN entry instead of
  serving with a scheme-stripped CORS allowlist. The Worker also builds
  the app once per isolate instead of per request.

## 0.5.0

### Minor Changes

- Wire the cire/api runtime to a real Drizzle D1 client so the Worker can
  build and deploy (previously a 503 stub that only ran locally via
  `bun run dev:local`).

  - `cire/api/src/index.ts` is now a real Workers `fetch` handler that
    constructs a per-request Drizzle D1 client from `env.DB` and serves the
    Hono app. Missing `DB` binding → 503.
  - The `Db` type is broadened over both SQLite result kinds
    (`BaseSQLiteDatabase<"sync" | "async", …>`) so the same service code runs
    on `bun:sqlite` (synchronous — local dev + tests, unchanged) and D1
    (asynchronous — production). A small `dbQuery` helper bridges the
    sync/async split inside `Effect.gen`; the import-apply block now awaits
    each statement in FK order.
  - `applyImport` commits its write set as a single atomic `db.batch([...])`
    on D1 (one round-trip, all-or-nothing) rather than N sequential
    statements; bun:sqlite keeps the sequential path (no `.batch()`). This
    also closes the partial-apply atomicity gap.
  - The Workers entry fails closed (503) when any required binding/var
    (`DB`, `WEB_ORIGIN`, `OSN_JWKS_URL`, `OSN_AUDIENCE`) is missing, instead
    of falling back to localhost dev defaults for the OSN issuer.
  - New D1 integration tests (`src/db/d1-integration.test.ts`) exercise the
    async driver path and the atomic batch apply against a real workerd D1
    via Miniflare (added as a devDependency).

  Local dev and the existing test suite still use `bun:sqlite` in-memory — no
  change to that workflow.

## 0.4.0

### Minor Changes

- Security hardening from the merge prep-PR review: fail-closed tripwire
  on the not-yet-multi-tenant-safe spreadsheet import (S-H1), RSVP
  event-invitation authz check (S-M1), RSVP payload bounds (S-L2),
  composite (wedding_id, uploaded_at) index for import-list pagination
  (P-W1, migration 0007), and fictionalised dev/seed fixtures (S-H2).

## 0.3.0

### Minor Changes

- Remove the interim X-Organiser-Token shared secret and the flat
  /api/organiser/{guests,events} alias routes. Organiser auth is OSN
  passkey JWT only; import flow now scopes to the caller's owned wedding
  instead of the bootstrap hardcode.

## 0.2.0

### Minor Changes

- Organiser endpoints now require an OSN access JWT (validated against
  the OSN JWKS via @shared/osn-auth-client). New
  /api/organiser/weddings[/:weddingId/{guests,events}] routes scoped by
  wedding ownership. X-Organiser-Token remains as belt-and-braces on the
  import group until Phase 6 removes it.

## 0.1.1

### Patch Changes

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
