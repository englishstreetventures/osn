# Cire vendor front door 2: the directory on every tier

**Goal:** a couple on any plan can browse the vendor directory, see when a vendor is free, send an enquiry, and read and answer its thread.

**Spec:** `docs/superpowers/specs/2026-12-24-cire-vendor-front-door-design.md`, section 2. Code facts below were read on `origin/main` at `df20a1197`.

## Global Constraints

- Role checks and rate limits stay as they are.
- The 20 are counted in the database, over a rolling 24 hours, and two requests at once cannot pass the limit. The refusal says when the next can be sent. The count has a record of its own, which outlives the vendor row and the enquiry, and it holds on every tier.
- One wedding causes at most one email to one listing about a new enquiry in those 24 hours.
- An enquiry sent from a wedding its sender made and still has a seat on is also held across all such weddings: 40 new enquiries in 24 hours, and one enquiry and one email to one listing in that time. Any other seat meets the wedding's own limits alone.
- An enquiry still writes the couple's vendor row, which a couple sees after they upgrade.
- What each plan says it includes changes in the same pull request as the gates.
- No price changes here. The owner is settling prices elsewhere: ask them before this merges whether the new plan wording fits. The pull request stays a draft until they say so.
- Crimson keeps the couple's own vendor list, adding a vendor by hand, and the budget links.
- No step reads a production database. Every row that exists today works, with the migration's one copy as the only backfill.

## Decided

- Owner, 2026-12-24: the spec, "Approved", and the constraints above.
- Plan: `POST /directory/:id/add` keeps its Crimson gate. It writes the couple's vendor list, which the spec keeps on Crimson.
- Plan: a new enquiry to a listing the wedding already wrote to inside 24 hours is refused, whatever became of the first one. Taking it and sending no email would leave the couple waiting for a vendor nobody told.
- Plan: an enquiry already stored is never refused and never counted. A second send to it stands or moves to a thread, as today.
- Plan: the record is one row for each wedding and listing, with no person in it, so erasing an account has nothing to do there. Opening an enquiry also deletes that wedding's rows that limit nothing any more, so a row lives until the wedding's first new enquiry 24 hours later, or as long as the wedding.
- Plan: a listing nobody owns gets one email, not one to each of two addresses: to `email`, or to `lead_forward_email` when the listing has no `email`. No code writes `lead_forward_email`.
- Plan: a chat and the email about it go together. When a listing is claimed inside 24 hours of an email about the enquiry, the hand-off waits for a later daily run, and the vendor then gets both. Opening the chat and sending no email would leave a new owner with nothing that says an enquiry is there.
- Plan: an email the mail service refused did not arrive, so it holds nothing back. The next daily run tries it again, as today. One to a listing nobody owns is not tried again until the listing is claimed, as today.
- Plan: an email the mail service did not answer for may have arrived, so nothing more is sent to that listing for 24 hours. The daily run starts at 04:00 UTC, so the next try is the first run a full 24 hours later: up to two days after the first.
- Plan, accepted: a request that loses the race for the last place may leave a vendor row with no enquiry. The directory then still offers Enquire (T4). The next enquiry to that listing uses the row.
- Plan, accepted: the record starts with this release. The migration copies what the stored enquiries say, and nothing older is known.
- Owner, 2026-12-28 and 2026-12-29: 40 new enquiries in 24 hours, and one email a day to one listing, across the weddings the sender made and still has a seat on, at any role. A wedding somebody else seated them on never counts, since helpers and planners write to the same vendors for different weddings.
- Plan: that limit adds two facts to §The rule, the 40th newest and the last write to the listing, each over the weddings the sender made, and the reasons `sender_limit` and `sender_recent`. The latest of the four names the refusal, and the answer gives its `scope`. A late email keeps to the same reach, and a daily run takes one enquiry for each pair of sender and listing.
- Plan: the plan wording in T5 is a proposal. The owner approves or changes it before this merges.

## Files

| File | Change |
|---|---|
| `cire/db/src/schema.ts`, a new migration under `cire/db/migrations/`, `cire/api/src/db/setup.ts` | the table `vendor_enquiry_sends` |
| `cire/api/src/services/enquiry-limit.ts`, new | the rule, the record's statements, the two errors. Read by `enquiries.ts`, `claim-review.ts` and the route |
| `cire/api/src/services/enquiries.ts` | the batch that opens an enquiry; the record of each email; one address for an unowned listing; what a send answers; when an email enquiry may move |
| `cire/api/src/services/claim-review.ts` | the daily run leaves an enquiry whose listing was emailed in the last 24 hours, and records each email it sets out to send |
| `cire/api/src/app.ts` (`enquirySendEmail`, line 876), `index.ts` (`sendEmail`, line 322) | the two senders say what became of an email |
| `cire/api/src/services/directory.ts` | `enquired` on a browse row |
| `cire/api/src/routes/organiser-enquiries.ts`, `vendor-directory.ts` | the gates, the check, the refusals, the TSDoc |
| `cire/api/src/services/tiers.ts`, `upgrade-shop.ts`, `metrics.ts` | the tier comment, `UPGRADE_COPY.crimson.blurb`, one counter |
| `cire/host/src/lib/module-nav.ts`, `rail-counts.ts`, `enquiries-api.ts`, `directory-store.ts` | the lock, the counts, the refusal's time, `enquired` |
| `cire/host/src/components/OrganiserApp.tsx`, `ModuleShell.tsx`, `ModuleSidebar.tsx`, `Overview.tsx`, `DirectoryBrowseView.tsx`, `EnquireDialog.tsx`, `EnquiriesView.tsx`, `EnquiryThread.tsx`, `EnquiryInbox.tsx`, and a new locked card | the portal below Crimson |
| `cire/host/DESIGN.md` | the locked rows section (line 1840 names "Crimson" on Vendors) and the card |
| `cire/landing/src/lib/plans.ts`, `pages/terms.astro`, `refunds.astro`, `privacy/vendors.astro`, `privacy/hosts.astro` | who can browse and enquire |
| `tools/e2e/tests/flows/cire-vendor-every-plan.flow.ts`, new; `cire-checklist-starter.flow.ts` | the proof |
| the wiki pages in T6 | |

`Pricing.astro` and `Faq.astro` print `plans.ts` and hold no vendor words of their own, so they do not change.

Open branches touch `module-nav.ts`'s readers, `DirectoryBrowseView.tsx`, `EnquireDialog.tsx`, `plans.ts` and `schema.ts` as well. Keep edits there small. The restack is one pass, on the merge desk's turn.

## The rule

`vendor_enquiry_sends`: `wedding_id` (foreign key to `weddings`, cascade), `directory_vendor_id` (no foreign key, as on `vendor_enquiries`), `opened_at` (instant, not null), `email_at` (instant, null). Primary key `(wedding_id, directory_vendor_id)`. Index `vendor_enquiry_sends_wedding_opened_idx (wedding_id, opened_at)`.

`email_at` is when a Worker last set out to email the listing about a new enquiry from this wedding. It is written before the email leaves. Only a refusal by the mail service sets it back to null, since that email did not arrive.

At an instant `now`, with `since` = `now` minus 24 hours, two facts, each one SQL expression used by both the check and the insert:

- `twentieth`: the 20th newest `opened_at` of the wedding that is after `since` (`ORDER BY opened_at DESC LIMIT 1 OFFSET 19`), or null
- `last`: for this listing, the later of `opened_at` and `email_at`, when it is after `since`, or null

An enquiry may open when both are null. Otherwise `nextAt` is the later of `twentieth` and `last`, plus 24 hours, and the one that is later names the refusal: `limit` for `twentieth`, `recent` for `last`, `limit` when they are equal.

Opening is one batch (`commitBatchResults`), atomic on D1:

1. delete the wedding's rows that limit nothing: `opened_at <= since AND (email_at IS NULL OR email_at <= since)`
2. `INSERT INTO vendor_enquiries … SELECT … WHERE twentieth IS NULL AND last IS NULL`, doing nothing on the `(wedding_id, directory_vendor_id)` pair, `RETURNING id`
3. `INSERT INTO vendor_enquiry_sends SELECT wedding_id, directory_vendor_id, created_at, <email_at> FROM vendor_enquiries WHERE id = <the new id>`, replacing both instants on the primary key. `<email_at>` is `created_at` when the open will email the listing whatever Zap does (an enquiry routed by email, or a listing nobody owns that has an address), and null otherwise: an enquiry that opens a chat records its email as the chat is stored

Statement 3 writes nothing when statement 2 did not, so a failed or refused open spends nothing.

**One email.** An email about a new enquiry sets out only when `email_at` is null or at or before `since`, and it writes `email_at` in the same batch as the write that lets it go. Every sender follows this, so two cannot go inside 24 hours. A sender that must wait leaves the enquiry as it is, and a later run takes it. Write the condition as `email_at IS NULL OR email_at <= since`: a wedding and listing with no row, or a null `email_at`, must pass.

**The record of an email** after the open is `INSERT … SELECT wedding_id, directory_vendor_id, created_at, <now> FROM vendor_enquiries WHERE <the rows this batch just took>`, setting `email_at` alone on the primary key. `opened_at` is the enquiry's own `created_at`, never `now`, so a late email takes none of the 20.

| Trigger | Prior state | Result | Test |
|---|---|---|---|
| open, 19 in the window | listing new | 201, 20 rows | T2 |
| open, 20 in the window | listing new | 429 `enquiry_limit`, `nextAt`; no vendor row, claim, chat, email or billing call | T2 |
| two opens at once, 19 in the window | both pass the check | one 201, one 429; 20 rows. The loser has details in one case and none in the other | T2, D1 |
| open at `nextAt` exactly | 20 in the window until then | 201 | T2 |
| open at the limit | enquiry stored | as today, 201 with `created` false or 409 `already_enquired` | T2 |
| open, `last` set | no enquiry stored | 409 `enquired_recently`, `nextAt`; no email, chat or claim | T2 |
| the same, 24 hours on | | 201, one email | T2 |
| an open deletes old rows | one with a null `email_at`, one with a recent `email_at`, both with an old `opened_at`; one of another wedding's | the first goes; the other two stay | T2 |
| the daily run emails an enquiry whose row was deleted | `opened_at` old | the row is back with the old `opened_at` and `email_at` now; the count of the last 24 hours is unchanged | T2 |
| the daily run's claim finds the enquiry gone | | no row, no email | T2 |
| a listing nobody owned is claimed three hours after its email | `email_at` recent | the next run leaves the enquiry, its `updated_at` too, and logs nothing; the first run 24 hours after the email opens the chat and sends one email | T2 |
| the same, and the owner does not subscribe | `email_at` recent | the next run leaves it; the first run 24 hours on sends the whole enquiry by email | T2 |
| Zap refuses a chat, at the open, a move or a run | | no email, `email_at` as it was; the next run delivers and emails | T2 |
| the batch that stores a chat throws | | no chat on the row, no `email_at`, no email; the next run reuses the chat and emails once | T2 with each of its two statements, D1 with its second |
| a chat opens, listing with no address, or mail not wired | | no email, `email_at` as it was | T2 |
| the mail service refuses an email | `email_at` is this send's | `email_at` null; the next run tries again; a second send may move the enquiry to a thread, which emails | T2 |
| the same, and Zap then refuses the move's chat | `email_at` null | the next run delivers and emails | T2 |
| the mail service does not answer for an email, on any of its five tries | `email_at` recent | for 24 hours no run emails and a second send changes nothing; then a run tries again while tries are left, and a second send may move the enquiry to a thread, which emails | T2 |
| two runs exactly 24 hours apart, the first with an email nobody answered for | `email_at` some seconds after the first run began | the second leaves it | T2 |
| the batch throws | | 500, no enquiry and no row; a retry is not refused | T2, D1 |
| the wedding is deleted | | its rows go with it | T1 |

## Not covered by the spec

- An API answer the open page does not know: the portal and the API deploy apart. An old portal shows its general error for both refusals. A new portal on an old API gets 402 from the directory for the minutes between them and shows "Couldn't load the vendor directory".
- A wedding refunded from Crimson: its vendor list is still stored. A listing in that list which the couple never wrote to must still offer Enquire (T4).
- Someone who can only view the wedding: they browse and read threads and get no Enquire, on every tier, as on Crimson today (T2, T4).
- An enquiry that went by email moves into a thread once its vendor subscribes, and only a second send moves it (`reopen`). The one way to send it is Enquire in My vendors, which is locked below Crimson. The thread of an email enquiry offers the move instead (T4).
- A plan that changes while a page is open, as an unlock code does with no reload: what the page left unread on the lower plan is read then (T4).
- Gold has the budget but not the budget links: the thread shows a quote and no "Add to budget" (T4).
- The owner's rail footer offers the next plan as "Opens Vendors." on Gold (`planOffer`, `ModuleSidebar.tsx:152`), built from the modules that plan unlocks. Crimson will unlock none, so the sentence must come from somewhere else (T4).
- On every plan an owner or editor can delete an enquiry; the vendor row and the record of the send stay.

## Tests this change removes or turns round

| Test | After |
|---|---|
| `organiser-enquiries.test.ts` §"Crimson tier gate": the four 402s on Gold for the two reads, `POST /enquiries` and the reply | replaced by T3's "every tier" cases on the same routes |
| the same block: `add-to-budget` 402 | stays |
| the same block: a viewer's 403 and a stranger's 403 before 402, no token 401 | stay, moved to `add-to-budget` for the order against 402, and kept on the open and read routes as plain 403 and 401 |
| the same block: "the limiter sits after the gate" | moved to `add-to-budget` |
| `organiser-enquiries.test.ts:1479`, the Gold line in "refuses below Crimson, a viewer, a stranger…" | becomes: Gold is answered; the rest stays |
| `vendor-availability.test.ts:664` "402 below Crimson" | becomes 200 on Ivory |
| `vendor-directory.test.ts:302` "GET /directory → 402" | becomes 200 on Ivory and Gold |
| `vendor-directory.test.ts:564`, `/add` 402 and the viewer's 403 | stay |
| `enquiries.test.ts:365`, `:369-388` ("emails both of its addresses at once" and the counts of two), `:1135`, `:1147` ("refuses both", "takes one of the two"), `:1208`, `:1855-1870`, `:1964-1966`, `:2715-2727`; `enquiry-details.test.ts:472` | one address: its own, or the lead address when it has none. Each keeps what else it checks |
| doubles that answer a boolean: `enquiries.test.ts:105,374,1155-1168`, `claim-review.test.ts:320,444,982,1283,1427`, `enquiry-details-sweep.test.ts:75`, `d1-integration.test.ts:7167,7255,7360` | answer `taken`, or `refused` where the test means a refusal |
| `claim-review.test.ts:1319-1333`, "writes only what the run needs" | its counts gain the records and the write after a refusal |
| tests in which a send runs out of time, dies or cannot reach the service, and a later run or a second send follows inside 24 hours (`claim-review.test.ts:1298` among them) | the later one waits 24 hours; the same test with a refusal keeps today's timing |
| `routes/organiser-enquiries.test.ts:732-752` and `index.test.ts:1651`, an owed email after a failure | also read `email_at`: kept for `api_unreachable` and a crash, null for a refusal, which gets a case of its own |
| `upgrade.test.ts:357`, the Crimson blurb | the new sentence (T5) |
| `module-nav.test.ts:41,73`, `CommandPalette.dom.test.tsx:83-103`, `ModuleShell.dom.test.tsx:1358-1401`, `ModuleSidebar.dom.test.tsx:294,428,772,798-809,872,1150-1157`, `ModuleSidebar.keyboard.browser.test.tsx:157,416-420` | Vendors opens on every tier; the list inside it is what is locked; a locked row is shown with a Gold module on Ivory; for `:1150`, a card with no download, that is Run sheet |
| `readable-gold.browser.test.tsx:276-306`, "reads a locked module's name" | reads Budget on Ivory, and first checks that the row it reads is locked. Left alone it stays green on an open row and proves nothing |
| `ModuleSidebar.collapse.browser.test.tsx:111` and its users, `cire-checklist-starter.flow.ts:165,414-566` and the phone tile after it | the locked row under test becomes a Gold module on an Ivory wedding; nothing about how a locked row behaves loses its test |

## Task 1: The record

**Produces** `vendorEnquirySends` in `@cire/db`.

- [ ] Write the failing test `cire/api/tests/db/migration-<stamp>.test.ts` in the shape of the newest one there: a database at the migration before, holding four enquiries, one with `emailed_at`, one with `unclaimed_emailed_at` and one still owed its email; after it, one row each with `opened_at` = `created_at` and `email_at` = the later of those two, `updated_at` for an email enquiry that has been tried and has no `emailed_at`, or null; the plan of the `twentieth` query uses the new index; deleting the wedding deletes its rows; deleting the vendor deletes the enquiry and leaves the row.
- [ ] Commit it, add the table to `schema.ts`, run `bun run --cwd cire/db db:generate --name vendor_enquiry_sends`, add the `INSERT … SELECT` from `vendor_enquiries` and the comment on why an older Worker still runs, as `20261224151234_unclaimed_emailed_at.sql` does.
- [ ] Add the table to `cire/api/src/db/setup.ts` (`ddl-lockstep.test.ts` compares them) and to `cire/api/tests/test-helpers/full-wedding.ts`: a row, and its name in `WEDDING_CHILD_TABLES` (line 14).

**Check:** `bun run --cwd cire/db test`, `bun run --cwd cire/api test` (it runs the new file, `ddl-lockstep.test.ts` and the purge's tests; `test:d1` runs none of them) and `bun run --cwd cire/api test:d1`, 0 failing.

## Task 2: The limit and the one email

**Consumes** T1. **Produces**

- `cire/api/src/services/enquiry-limit.ts`: `ENQUIRIES_PER_DAY = 20`; `class EnquiryRefused { reason: "limit" | "recent"; nextAt: Temporal.Instant }`; `checkEnquiryLimit(weddingId, directoryVendorId, now): Effect<void, EnquiryRefused, DbService>`, one statement; the statements of the batch; `lateEmailRecord(db, enquiries: SQL, now)`, the statement of a late email over the enquiries `enquiries` selects
- `POST /enquiries`: 429 `{ error: "enquiry_limit", limit: 20, nextAt }` with `Retry-After` in whole seconds, at least 1; 409 `{ error: "enquired_recently", nextAt }`. `nextAt` is an ISO instant
- `type EmailOutcome = "taken" | "refused" | "unknown"`, what `EnquiryServiceDeps.sendEmail`, `VendorMail.sendEmail` and `EmailOnlyDelivery.sendEmail` answer in place of a boolean. `refused` is an `EmailError` of `render_failed`, `rate_limited`, or `dispatch_failed` with a status under 500. Everything else is `unknown`: `api_unreachable`, a 5xx, no status, a defect, and a send that ran out of its 5 seconds. One function maps `EmailError` to it, for both senders. `withinEmailTime` keeps its other caller, the operator's reminder
- `POST /enquiries/:id/move`, for an owner or editor, in the group of `POST /enquiries` with its gates and `limiter`: runs `reopen` on the stored enquiry and answers as `POST /enquiries` does with `created` false; 404 when the wedding has no such enquiry. It takes no message and can open nothing
- `cire.enquiry.refused.count` with `reason: "limit" | "recent"`, beside `enquiryDisclosureRefused` in `metrics.ts`; the span gets `refused`. No log line: a refusal is an answer, not a fault

**Every email to a vendor about a new enquiry**

| Place | When it must wait | Its record |
|---|---|---|
| `openByEmail`, and `open` for a listing nobody owns | never: `last` was null | statement 3 of the open |
| `open` with a chat, `reopen`, and the daily run's hand-off | the run's read leaves out a row with no `emailed_at` whose `email_at` is after `since`; `reopen` does not start (below) | in one batch with the UPDATE of `flushBufferedEnquiry` that stores `zap_chat_id`, over the row with this id, this `zap_chat_id` and this write's own `last_message_at`, so a second attempt that took nothing records nothing. The caller says whether an email will go: the listing has an address, mail is wired and there is no `emailed_at` |
| `sendAsEmail`, buffered threads that become emails | the same read leaves them out | in one batch with the claim (`UPDATE … SET routing = 'email', email_due_at = …`), over the rows among its ids whose `email_due_at` is this claim's, which leaves out those with an `emailed_at` |
| `sendAsEmail`, owed emails | `owedEmailsQuery` leaves out a row whose `email_at` is after `since` | in one batch with the claim (`UPDATE … SET email_due_at = …`), over the rows among its ids whose `email_due_at` is this claim's |

`EMAIL_CLAIM_MS` stays 15 minutes, and `email_due_at`, `email_attempts` and `email_failed_at` mean what they mean today.

An email enquiry may move to a thread (`couldMove`) when, beside today's conditions, it has an `emailed_at` or its `email_at` is null or at or before `since`. It must also still hold its first message (`pending_body`), which is all a thread would deliver. `storedEnquiry` reads the record as one more column, so `reach` and `reopen` agree, and the flip's `WHERE` repeats both. That column is a subquery inside a select from one table, where Drizzle drops the table's name: use `outerColumn` (`db/index.ts:56-69`), and test it with a recent record of another wedding.

- [ ] Write the failing tests, one for each row of the table in §The rule, in `cire/api/tests/services/enquiry-limit.test.ts`, `services/enquiries.test.ts`, `services/claim-review.test.ts` and `routes/organiser-enquiries.test.ts`. For a refusal at the route, assert every side effect is absent: `vendors`, `vendor_claims`, `vendor_enquiries` and `vendor_enquiry_sends` unchanged, no email, no chat, no call to billing or osn-api. The row "open, `last` set" starts from the record alone, with no enquiry stored.
- [ ] `POST /enquiries/:id/move`: moves an enquiry whose vendor now subscribes; changes nothing for one that does not; 404 for an enquiry that is gone or another wedding's; 403 for a viewer and a stranger; 401 with no token; spends none of the 20.
- [ ] Three more: a viewer's open answers 403 at the limit too; `willEmail` is true for an enquiry that waits, and the daily run a day later emails it; and the partial index `vendor_enquiries_buffered_idx` still serves the run's read with the new condition.
- [ ] Name each test after the rule it checks, such as "a listing written to in the last 24 hours is refused".
- [ ] Write the race and the batch that throws in `cire/api/tests/db/d1-integration.test.ts`. That file is in the fixed list `test:d1` runs, and a new file beside it is not. 19 rows, two opens for two listings at once through the service, both past the check; one enquiry is written, and the count is 20. Take the condition out of statement 2, see it fail, and put it back.
- [ ] Run them, see them fail, commit the tests.
- [ ] Write `enquiry-limit.ts`. In the route, call `checkEnquiryLimit` as a fourth read beside the listing, the wedding and the stored enquiry, and raise its refusal only when the listing is live and no enquiry is stored, before `checkDetails` and `issueClaimForListing`.
- [ ] In `insertUnlessStored`, run the batch in place of the insert. When statement 2 wrote nothing, read the stored enquiry first. With one, go on as today: `already_enquired` for a send with details, `reopen` for one without. With none, `checkEnquiryLimit` at the row's own `created_at` gives the refusal, and if that finds nothing to refuse the wedding is gone: die, as today.
- [ ] Send one email for a listing nobody owns: `listing.email || listing.leadForwardEmail`. An empty string is no address.
- [ ] Compare each answer with `"taken"`. A word is truthy, so these pass the wrong way in silence: `enquiries.ts:1314` (`if (!sent)`) and `:1540` (`taken.includes(true)`), `claim-review.ts:300` and `:325` (`o.accepted`). `logRefusedEmail` (`:511`) keeps one error line for a refusal and gets another wording for an email nobody answered for.
- [ ] `refused` sets `email_at` to null where it is still that send's own instant: one statement for the run, over pairs of enquiry and instant (`json_each`), and one for an open or a move. `flushBufferedEnquiry` answers the chat and the instant it recorded, so its callers have the pair. An enquiry that is gone by then keeps its hold. A failure of that statement is logged and holds the next email back a day, no more.
- [ ] Add the records and the conditions of the table.

An open costs one more read, beside three others, two more statements in a trip it already makes, and one in the trip that stores the chat. The daily run adds one statement for each chat it opens and one for each of its two claims, all in trips it already makes, and one trip when an email is refused: say so in `wiki/shared/free-tier-limits.md` line 413.

**Check:** `bun run --cwd cire/api test`, `bun run --cwd cire/api test:d1` and `bun run --cwd cire/api typecheck` (`bun test` checks no types, and every test double that answers a boolean must change), 0 failing; then `bun run --cwd cire/api test:mutation --changed`, each survivor read.

## Task 3: The gates

**Produces** `GET /directory`, `GET /directory/:id/availability`, `GET /enquiries`, `GET` and `POST /enquiries/:id/messages`, `POST /directory/:id/reach`, `POST /enquiries` and `POST /enquiries/:id/move` on every tier. `POST /directory/:id/add` and `POST /enquiries/:id/add-to-budget` stay on Crimson. `BrowseListingDto.enquired: boolean`, one more `EXISTS` in the statement that answers `inWedding`, on the unique index of `vendor_enquiries`.

- [ ] Write the failing tests: on Ivory and on Gold each of the eight answers as on Crimson for an editor, and a viewer, a helper seat, a stranger and a caller with no token get what they get on Crimson; the two that stay answer 402 naming Crimson, after 403 and before 429; `enquired` is true for a listing written to, false for one only in the list. An enquiry on Ivory writes the vendor row, and `GET /vendors` lists it once the wedding is on Crimson.
- [ ] Set `tier-gate-pairing.test.ts` to `organiser-enquiries.ts: 1` and `vendor-directory.ts: 1`.
- [ ] Run them, see them fail, commit the tests. Take the gates off. `add-to-budget` gets a group of its own, `weddingEditor`, then `weddingTier(db, "crimson")`, then the same `limiter`, so its budget stays shared with the other writes.
- [ ] Correct the TSDoc on `createOrganiserEnquiriesRoutes` (who needs Crimson, and the two new answers) and the tier list in `tiers.ts`.

**Check:** `bun run --cwd cire/api test`, 0 failing.

## Task 4: The host portal below Crimson

For a `designer`, with the `design-system` skill. **Consumes** T2's two answers and T3's `enquired`.

- [ ] The Vendors module loses its `lock`. A new export in `module-nav.ts`, `vendorListOpen(tier): boolean`, is true on Crimson. These read it in place of `isModuleLocked("vendors", …)`: `ModuleShell.tsx:344` (the read of `/vendors`) and `:731` (`vendorsOpen`), `Overview.tsx:482`, `rail-counts.ts` for the vendors count. The effect of `ModuleShell.tsx:284`, `CommandPalette.tsx:86` and the rail's lock follows from the lock's removal.
- [ ] Below Crimson, the rail, the phone's menu and the palette open Vendors on Browse. All three go through `selectModule` (`OrganiserApp.tsx:513`), which takes `defaultSub(module)` today and already makes one exception, for Seating. "My vendors" stays as a tab and shows the locked card in place of the list. The address `#/w/<id>/vendors` shows that card too, so no address changes meaning when the plan does.
- [ ] The card says "Included with Crimson", "My vendors", "Keep the vendors you're considering in one list, with their quotes, and link them to your budget." and, for an owner, "Upgrade to Crimson", which opens `UpgradeDialog`. It is built from the parts of `LockedRow`'s card (`ModuleSidebar.tsx`), so the two read alike.
- [ ] Browse below Crimson: no "Add to wedding"; Enquire is the card's main action; a listing written to says "Enquired" and offers "See your enquiry", which opens Enquiries. One in the stored list but never written to still offers Enquire. The listing's own dialog (`DirectoryBrowseView.tsx:625-690`) offers the same action as its card, in the place of "Add to wedding". On Crimson nothing changes. After a send, the listing reads as enquired without a new read of the page (`directory-store.ts`).
- [ ] The move to a conversation, on every plan: the thread of an open email enquiry, for someone who can edit, reads `POST /directory/:id/reach`, once for each enquiry while the view is open, since the read shares a limit of 20 a minute with the enquiry dialog. On `can_move` it says "<Vendor> now takes enquiries in Cire." with one button, "Move to a conversation", which sends `POST /enquiries/:id/move`; the thread then shows as a conversation, or says why nothing changed: the vendor still replies by email, or whoever wrote the enquiry can read this wedding's enquiries no more. When nobody can say yet, the offer stays and a toast says to try again. On `stands`, or when the read fails, it shows nothing. A 404 reads the list again, and the thread goes. Nobody types a message that is thrown away, and a vendor a co-host has just removed is not written to again.
- [ ] `EnquireDialog` below Crimson does not read `/vendors` (`vendorIsIn`). `EnquiriesView` reads the budget only while the list is open, and a quote then shows with no "Add to budget". The read follows the plan, not the mount: with the view open, Ivory to Crimson reads it.
- [ ] Words that name what is locked: `EnquiryInbox.tsx:68` says "Ask a vendor from Browse, and the conversation lands here." below Crimson. The module's hint (`module-nav.ts:137`, in the rail's tooltip and the palette) becomes "Find vendors and talk to them".
- [ ] The two refusals keep the message in the box and say, in the dialog and not only in a toast: "This wedding has sent 20 enquiries in the last 24 hours. You can send the next one <when>." and "It's too soon to write to this vendor again. You can send your enquiry <when>." `<when>` is in the reader's own time zone: "today at 4:20 pm" or "tomorrow at 9:05 am". `EnquiryApiError` carries `nextAt`; without one, the sentence with `<when>` goes.
- [ ] The rail footer's offer on Gold (`planOffer`) says "Adds your own vendor list, linked to your budget, and an envelope for your invitation."
- [ ] Tests: the rows of §Tests this change removes, plus one for each item above in `cire/host/tests/`, written before the code. No read of `/vendors` or `/budget` goes out on Ivory from Browse, Enquiries or the dialog.
- [ ] Correct `DESIGN.md` §the locked rows, and `ModuleSidebar.story.tsx`. Show the card, Browse and the refusal rendered, light and dark, phone and desktop.

**Check:** `bun run --cwd cire/host test:run`, `bun run test:browser`.

## Task 5: What each plan says

The words, for the owner to approve on the pull request:

- [ ] `plans.ts`. Ivory gains "Vendor directory, and enquiries to vendors". Crimson becomes "Everything in Gold", "An envelope for your invitation", "Your vendors in one place", "Vendor quotes in your budget".
- [ ] `UPGRADE_COPY.crimson.blurb`: "Everything in Gold, plus your own vendor list and premium invite frames, for up to 1,000 guests."
- [ ] `terms.astro` §Plans: "The free plan, Ivory, includes the invitation, the guest list, RSVPs and guest import, for up to 100 guests. Every plan can browse the vendor directory and write to vendors, up to 20 new enquiries in 24 hours for each wedding."
- [ ] `refunds.astro` §How refunds are processed, after "which your guests stop seeing": "Your own vendor list locks too. The vendor directory and your enquiries stay open on every plan."
- [ ] `privacy/vendors.astro` §Who sees it: "couples planning a wedding on Cire, on any plan," in place of "couples on Cire's Crimson plan,".
- [ ] `privacy/hosts.astro` §Vendor enquiries: "We keep which listings your wedding wrote to and when, to hold that limit, even if you remove the vendor. We delete it when your wedding next sends an enquiry a day or more later, or with the wedding." with the limit named in the sentence before it.
- [ ] Each page's "Last updated" line. The tests that pin these words: `cire/landing/tests/lib/plans.test.ts`, `cire-landing-home.flow.ts:506`, `cire-privacy-pages.flow.ts`.

**Check:** `bun run --cwd cire/landing test:run`, `bun run --cwd cire/landing build`, `bun run --cwd cire/api test` (`upgrade.test.ts` pins the blurb).

## Task 6: End to end, docs, changesets

- [ ] New flow `cire-vendor-every-plan.flow.ts`. It holds a session (`holdOrganiserSession`) and makes an Ivory wedding of its own (`writeWedding`), so it spends no sign-in. Steps: the rail opens Vendors on Browse; "My vendors" shows the card and its Upgrade opens the Crimson dialog; the couple enquire with a listing that has an owner and a subscription; the vendor replies in the vendor portal, through `replyAsVendor` (`cire-vendor-replies.ts:89`, to be exported); the couple read the reply in the thread and answer it. The flow opens the thread its own way: `openCoupleThread` there waits for a budget read, which must not go out on Ivory. Then 19 more rows are written to `vendor_enquiry_sends`, and an enquiry with another listing is refused: cire-api answers 429 with `enquiry_limit`, the dialog gives a time, the message is still in the box, and `vendor_enquiries`, `vendors` and the outbox gain nothing. Screenshots: Browse on Ivory, the card, the refusal.
- [ ] `cire-checklist-starter.flow.ts`: its wedding is on Gold and has no locked row now. The checks of a locked row's card and of the phone's locked tile move to the new flow, on a Gold module of the Ivory wedding. The Crimson step price is read from the rail footer's Upgrade.
- [ ] `bun run test:e2e:repro` passes.
- [ ] With `write-wiki`: `wiki/cire/cire-entitlements.md` (tier table, mounts table, lines 382 and 644), `wiki/cire/cire-vendors.md` (lines 16, 40, 220, 334, 425-465, the tables, the emails, the limit), `wiki/cire/cire-vendor-billing.md:55,105,107,129`, `wiki/cire/cire.md:359,366`, `wiki/cire/cire-budget.md:198`, `wiki/cire/cire-host-portal-layout.md:255-266`, `wiki/shared/production-deploy.md:988,1883`, `wiki/cire/stripe-webhooks.md:349`, `wiki/decisions/deferred-decisions.md:113`, `wiki/shared/free-tier-limits.md:413`, `wiki/compliance/data-map.md` (line 252; line 258, whose legitimate-interest note rests on who sees a vendor's email and phone, now every couple; the `lead_forward_email` row; a row for the new table), `wiki/compliance/retention.md` (line 127, a row for the new table) and `wiki/compliance/scope-matrix.md:51`.
- [ ] Changesets for `@cire/api`, `@cire/db`, `@cire/host`, `@cire/landing` and `@tools/e2e`, by the exact `name` in each `package.json`.

**Check:** `bun run test:e2e`, then `bun run lint`, `typecheck` and `fmt:check`, 0 failing.
