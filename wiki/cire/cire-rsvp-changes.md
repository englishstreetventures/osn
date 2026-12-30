---
title: Cire RSVP changes — change log, daily digest, unseen feed
tags: [systems, cire, rsvp, email, organiser]
related:
  - "[[cire]]"
  - "[[cire-auth]]"
  - "[[cire-organiser]]"
  - "[[cire-rsvp-deadline]]"
  - "[[email]]"
  - "[[retention]]"
  - "[[free-tier-limits]]"
  - "[[cire-plus-ones]]"
  - "[[cire-rsvp-table]]"
  - "[[cire-rsvp-questions]]"
  - "[[backup-dr]]"
last-reviewed: 2026-12-30
---
# RSVP changes

Organisers hear when guests change their RSVPs in three ways, all fed by one table:

| Surface | Who sees it | What it shows |
|---|---|---|
| **Overview card** "RSVP changes since your last visit" | Every role that reads RSVPs: owner, editor, viewer (not helper) | How many households changed a reply since this organiser last opened the RSVP table, the latest five by name, a link to the table |
| **"New" badge** in the RSVP table, and **New** on each event's tab | Same | The rows the guest changed since this organiser last opened the table; on a tab, that its event holds one |
| **Daily digest email** | Every owner and every editor co-host (a hired planner included), unless they turned it off for that wedding | Counts per kind of change since their last digest, and a link to the RSVP page. No names |

Read state and the email switch are **per organiser, per wedding**: one co-host opening the table never clears another's badges.

The same table also keeps a record of each organiser's status-only save, naming the organiser (see Organiser status saves, below). None of the three surfaces reads those rows.

## What counts as a change

Only the household's writes. `POST /api/rsvp` compares each guest×event pair with its stored reply and writes one row per pair that is:

| Kind | Meaning |
|---|---|
| `reply_new` | The pair had no stored reply |
| `reply_edited` | Its status, dietary text or dietary picks differ (picks compared in stored, canonical order), or the save changes an answer to one of the couple's questions ([[cire-rsvp-questions]]). A household answer's change is logged on the member who sent it, else the first invited member; clearing an answer nobody had stored logs nothing. A no that deletes answers is one change, its status |
| `plus_one_added`, `plus_one_renamed`, `plus_one_removed` | Written by the household's own plus-one writes, with no event — see below |

An identical re-submit writes nothing, and a pair named twice in one body is judged once, from its last entry. `POST /api/rsvp` sits behind the same per-IP limiter as the other guest writes (20 a minute, `defaultRsvpLimiter` in `cire/api/src/app.ts`), since each submit can add up to 200 rows to the log. A submit carries at least one reply; a body with none is refused with a 400. A reply an organiser records (`PUT …/guests/:guestId/rsvps/:eventId`) is never a change: a full reply is not logged at all, and a status-only save writes only the audit row below. The log stores ids, the kind and the time; dietary content and answers are compared in the route and never stored.

The change row rides the reply's own batch, after the upserts and before the read-back (`rsvpService.submitRsvpsAndList`). Up to 49 pairs that is one atomic batch. Past that the upserts fill earlier batches of 50 and the change row rides the last, so a failure there loses the log entry but never invents one for a reply that did not land.

### Plus-ones

A plus-one is a `guests` row ([[cire-plus-ones]]). Their own replies go through `POST /api/rsvp` and are logged like anyone's. The household's plus-one writes log the three `plus_one_*` kinds through `buildRecordStatement` (`cire/api/src/services/rsvp-changes.ts`), keyed on the guest who brought the plus-one, with no event:

| Write | Kind | Logged only when |
|---|---|---|
| `PUT /api/plus-one/:guestId`, naming | `plus_one_added` | The new guest row is there — a double submit whose insert is skipped logs nothing |
| `PUT /api/plus-one/:guestId`, renaming | `plus_one_renamed` | The plus-one is still there and carries another name — a rename to the same name logs nothing |
| `DELETE /api/plus-one/:guestId` | `plus_one_removed` | There is a plus-one for the delete to take |

Each row rides the batch that makes the change, with its condition (`when`) tested inside that batch. A refused write (deadline, preview, permission, guest cap) never reaches the batch. The organiser's writes — the name correction and a permission switch that removes plus-ones — log nothing.

## Organiser status saves

An organiser's **status save** is a `PUT …/guests/:guestId/rsvps/:eventId` that gives no dietary answer. It is one of two things: a yes or a maybe with no dietary field, which the portal sends whenever that answer is left as it was, or any no, whatever its body holds. The first keeps the stored dietary answer and its `consent_source` ([[cire-plus-ones#The RSVP table]]), so that column cannot say who set the status. Every status save, on any reply, therefore writes one `rsvp_changes` row:

| Column | Holds |
|---|---|
| `kind` | `host_status_set` |
| `guest_id`, `event_id` | The reply's own guest and event — for a plus-one's reply, the plus-one, not the guest who brought them |
| `family_id` | That guest's household |
| `actor_osn_profile_id` | The organiser who saved it (migration 0084) |
| `actor_guest_id` | Null: no household member wrote it |

- The row rides the status write's own D1 batch, after the upsert (`rsvpService.recordStatus`), so the two commit together or not at all; a D1-tier test aborts the log insert and checks the status did not change. A refused save ([[cire-rsvp-questions#The save]]) writes neither.
- An organiser's yes or maybe that brings a dietary answer logs nothing: the organiser's attestation it stores ([[cire-rsvp-questions#Two records on one reply]]), or `rsvps.recorded_by_osn_profile_id`, already says an organiser wrote it.
- The organiser's `PUT` sits behind a per-user limiter, 60 a minute (`defaultOrganiserRsvpLimiter` in `cire/api/src/app.ts`), so a script cannot fill the log faster than someone saving replies by hand. The read a form opens on has a limiter of its own. The portal sends one request per save. The limiter runs after `osnAuth` and before the editor gate, so a refused request costs the session lookup alone.
- It is a record, not news. The overview card, the "New" badges and the digest read only household rows (`householdChanges` in `cire/api/src/services/rsvp-changes.ts`: `actor_osn_profile_id IS NULL`, which only the household's writes leave), so an organiser is never told about their own or a co-host's status save. An organiser's erasure request empties the id rather than nulling it, for the same reason ([[dsar]]).
- `rsvps.recorded_by_osn_profile_id` names only the latest organiser writer, and a household's next write clears it. The change log keeps every status save for the 90 days below, so who set a status outlives the next write over the row.
- No read endpoint returns `actor_osn_profile_id`; it identifies a co-host ([[dsar]]).

## Storage — migrations 0068, 0075, 0084, 20261230085219

`rsvp_changes`: `seq INTEGER PRIMARY KEY AUTOINCREMENT`, `wedding_id` and `family_id` (both cascade), `guest_id`, `event_id` (both plain text, no foreign key), `kind`, `created_at`, `actor_guest_id` (the household member, migration 0075) and `actor_osn_profile_id` (the organiser, migration 0084) — opaque ids with no foreign key, at most one of them set.

- `seq` is the cursor every reader keeps. It is **AUTOINCREMENT** so a number is never reused after the newest rows are cascaded away — a reused number would sit at or below a cursor and read as seen. The DDL lockstep test cannot see AUTOINCREMENT (it reads `PRAGMA table_info`), so `cire/api/tests/db/rsvp-changes-seq.test.ts` pins it on the migration and the test DDL.
- `guest_id` has no foreign key on purpose: a removed guest's change stays under their household until the row ages out.
- Indexes:
  - `rsvp_changes_wedding_actor_idx`, `(wedding_id, actor_osn_profile_id)` — every index entry ends in the rowid, so `wedding_id = ? AND actor_osn_profile_id IS NULL AND seq > ?` is a range over the wedding's household rows alone, in either direction. Both feed reads are pinned by an `EXPLAIN QUERY PLAN` test to touch `rsvp_changes` once, through this range, without stepping over an organiser's row. The wedding's newest household `seq` is one probe of it, and its prefix serves the wedding cascade.
  - `rsvp_changes_household_created_at_idx`, `(created_at) WHERE actor_osn_profile_id IS NULL` — the digest's look-back, over the household's rows only.
  - `(created_at)` over every row, for the 90-day purge; `(family_id)` for the cascade.
  - A household's change row writes four index entries and an organiser's three.
- The whole change set is **one** `INSERT … SELECT … FROM json_each(?)` statement with one bound parameter, so a 200-pair RSVP stays under D1's 100-parameter cap ([[d1-limits]]). It reads `family_id` from the guest's own row as it runs, so a change is logged under the household they are in then, and a guest who is gone gets no row.

`host_rsvp_notices`: primary key `(wedding_id, osn_profile_id)`; `seen_seq` (the feed cursor), `digest_seq` (the last change mailed), `digest_enabled` (default on), `updated_at`, `digest_generation` (default 0, migration 20261230085219; the number a stop link is signed with, [[#The daily digest]]). No row reads as "nothing seen, digest on, generation 0". Every write that makes a row reads the seat in the same statement, so none is made for someone whose seat has gone, and none moves `updated_at` back: a replay of a digest stop reads a later time as a digest turned on again. Removing a co-host deletes their row in the same batch as the seat.

## API

| Route | Gate | Does |
|---|---|---|
| `GET /api/organiser/weddings/:weddingId/rsvp-changes` | `weddingMember(db, { rsvpDigest: true })` | The card's summary: `households` (distinct households in the newest 5,001 unseen rows), `truncated` (more than 5,000 unseen, so the count is a floor), the five households with the newest change and their kinds, and `digest: { available, enabled }`. No rows and no marker. `no-store` |
| `GET …/rsvp-changes/rows` | `weddingMember` | The table's badges: the oldest 5,001 unseen rows grouped by guest×event, at most 500 pairs in the order each first changed, and `markSeq`, the marker that covers exactly those pairs. `no-store` |
| `POST …/rsvp-changes/seen` `{ seq }` | `weddingMember` | Moves the caller's `seen_seq` to `seq`, clamped to the wedding's newest change and never backwards |
| `PUT …/rsvp-changes/digest` `{ enabled }` | `weddingEditor` | The caller's own digest switch. Turning it back on moves `digest_seq` to the newest change, so the next email covers what happens from then, and raises `digest_generation`; saving on over on does neither. Turning off one that was on is recorded outside the database (below). Behind a per-user limiter of its own, 10 a minute (`defaultRsvpDigestLimiter` in `cire/api/src/app.ts`), after `osnAuth` and before the gate: each such stop writes a record, and a replay reads a bounded number of them |

`digest.available` is `receivesDigest(role)`, the `editor` capability — the portal shows the switch without deciding anything from a role itself. `digest.enabled` comes from the card's gate: `rsvpDigest: true` LEFT JOINs the caller's `host_rsvp_notices` row (its primary key) into the query that finds their seat, so past sign-in (the session read, when the request carries the cookie) the card costs two statements, the gate's and the unseen households'. The card's route sits in a group of its own for that gate; `/rows` and the seen POST sit behind the plain `weddingMember` in a sibling group, and neither gate runs in front of the other group's routes. The seen POST sits behind the read gate because it writes only the caller's own row. The read and write routes are sibling Elysia instances so the read and write gates never share a chain.

## The portal

The Overview card (`cire/host/src/components/RsvpChangesCard.tsx`) reads the summary on its own and renders nothing when it cannot, so a failed read never holds up the Overview. The summary is cached for a minute ([[cire-host-portal-layout#View caches: one factory, one minute]]). After the table's `seen` post, the cached summary is marked stale, so the Overview's next visit reads it again. When the API saved the post and the badge rows the table read numbered under the 500-pair cap below, the summary says nothing is unseen meanwhile; otherwise it keeps its old count until that read. Reading the card does not mark anything seen; **opening the RSVP table does**. `RsvpView` reads `…/rsvp-changes/rows` beside `/rsvps`, badges the rows, and once both have loaded posts `seen` with the `markSeq` that read returned. The badges stay for that visit. The two are always read together. A visit that finds the replies the table itself read less than a minute ago draws them at once with no badges, since that read marked what it showed, then reads the badge rows behind them, and the replies as well only when those rows hold a change, which it badges; replies only the Overview read come with no badge rows, so the table reads both again as it mounts. A change with no event (the plus-one kinds) badges every row of that guest.

The table shows one event at a time ([[cire-rsvp-table]]), but the `seen` post covers every event. So each event's tab says **New** while it holds a badged row, whatever the search, and its accessible name adds "changed since you last looked". That is how a change on an event not on screen still gets shown before it counts as seen.

**Seen means shown.** Every unseen change at or below `markSeq` belongs to a pair the page marked: its row, on the event on screen, or its event's tab otherwise. With more than 500 pairs unseen, the marker stops just below the first pair left out, and the next visit badges the rest, oldest first. Each read costs at most 5,001 rows however long the unseen range is and however many organiser status saves sit in it, since the household index holds none of them, so one household submitting the same replies over and over cannot push another household's change off the table or have it marked seen unshown. Past 500 pairs the card and the table can disagree for a visit or two: the card names the households with the newest changes, while the table badges the oldest first, and the card goes on counting what is still unshown.

## The daily digest

Runs in the 04:00 UTC cron (`scheduled` in `cire/api/src/index.ts`), only when osn-api can be asked for addresses (the ARC key) and Resend is configured for more than guest email ([[email#Configuration]]; no deployed tier is) — the same rule as the gift summary, because a log stand-in would move markers past changes nobody was told about. From `hello@cireweddings.com`, template `rsvp-change-digest` ([[email]]).

The run reads the restore's stop first, `sweep/stop` in `cire-deletion-records` ([[backup-dr#cire-api, after a restore of cire-db]]). While it stands or cannot be read the run mails no one, moves no marker and logs `rsvp digest paused by the restore stop`. The next run covers the days between, back to the 7-day look-back below; older changes leave the email and still show in the portal.

1. Weddings with a household change in the last 7 days, with each one's newest `seq` and time. A wedding with only organiser status saves is no candidate, so none of its markers move. The query groups on `+wedding_id` so SQLite ranges over `rsvp_changes_household_created_at_idx` instead of walking the whole 90-day log through the wedding index (pinned by an `EXPLAIN QUERY PLAN` test); that range holds the household's rows of the 7 days and no organiser's.
2. The seats on those weddings — owners hold seats like everyone else — and their notice rows. A recipient is anyone whose role has the `editor` capability, whose digest is on, and whose `digest_seq` is behind. Someone with no notice row yet is owed only what changed after their seat was created, so a seat removed and added again does not start over with the whole window.
3. Up to 100 recipients are chosen **one wedding at a time, round the weddings** — weddings in order of their longest-waiting recipient, each wedding's recipients oldest marker first. No wedding can fill a run while another waits. The rest are `deferred` and go first next run.
4. The changes past the chosen recipients' markers, grouped by household and kind.
5. One osn-api lookup (`POST /internal/accounts/emails`, scope `account:email-read`, through `createOrganiserEmailLookupFromEnv`). The lookup says whether osn-api **answered**: if any call failed, nobody is mailed, no marker moves, and the next run asks again. An id missing from an answer has no address, and that recipient's marker moves.
6. One Resend batch call for every email (`EmailService.sendBatch`, `POST /emails/batch`, up to 100), all or nothing. A sent batch moves each recipient's marker to the newest change it covered; a failed one moves none, so the next run includes them.
7. One upsert moves every marker (never backwards, never touching the switch), and writes a row only for someone who still owns the wedding or holds a seat on it.

**Stopping it without signing in.** When cire-api has both `CIRE_API_ORIGIN` and `CIRE_OIDC_CLIENT_SECRET`, each email links `GET /api/rsvp-digest/stop?t=<token>` and names the same URL in `List-Unsubscribe` / `List-Unsubscribe-Post` (RFC 8058), so a mail client can offer one-click unsubscribe. Without either, the email carries neither and the route answers 503.

- The token (`cire/api/src/lib/digest-stop.ts`) is a version, the wedding id, the recipient's profile id, the id of their seat (`wedding_hosts.id`) and their `digest_generation`, with an HMAC-SHA256 over them. The run signs the seat and the generation from the rows step 2 reads. Its key is derived by HKDF from `CIRE_OIDC_CLIENT_SECRET` under its own `info`: once per cron run, and only when the run has someone to mail; once per isolate on the route, on its first stop request. It does not expire. A link works until its recipient turns the digest off and on again; one that names a seat also stops working when that seat goes. Rotating the client secret voids every link already sent. The same secret, under another `info`, keys the `basis` of an organiser's reply ([[cire-rsvp-questions#The read]]).
- **The generation.** `rsvpChangeService.setDigest` raises it in the upsert that turns a digest that was off on, to that time in seconds, or to one past the last number when that is higher. Nothing else changes it, so of two switch-ons that meet, one raises it. A `v1` token holds no seat and no generation, and reads as generation 0 of whichever seat the person holds.
- `GET` shows a page asking to confirm for every valid token and reads nothing from the database, because mail scanners fetch every link. Its button, and a mail client's one-click call, `POST` to the same URL, which turns that person's digest off (`rsvpDigestService.stop`) — only while they hold a seat with the `editor` capability, so a link from before a seat was removed writes nothing. One statement decides and writes: the role (the list comes from `receivesDigest` in `rsvp-changes.ts`, which the run uses too), the seat and the generation are in its `WHERE`, so a stop that meets a switch-on leaves the digest on.
- **Answers.** A `POST` that turned a digest off gets "Done" and a 200. When there was none to turn off (it is already off, the person holds no seat that gets it, or the link is from an old email) it gets one page, "Nothing to turn off", and a 400. A write that failed gets a 500 and "was not stopped". A token that is not valid gets "This link is not recognised" and a 400 from both methods.
- **A stop outlives a restore.** Turning off a digest that was on, by the link or by the portal's switch, writes one `rsvp_digest_stopped` record to `cire-deletion-records` once the row is written, after the answer where the Worker can wait for it. One that cannot be written is logged, and the stop stands. After a restore of `cire-db` the operator's replay turns the digest off again ([[backup-dr#Deletion records outside the databases]]); both use one statement (`stopDigestStatement` in [`rsvp-changes.ts`](../../cire/api/src/services/rsvp-changes.ts)), which writes only for someone with a seat on the wedding. The replay reads and writes no generation: it leaves the digest off, and the next switch-on gives the row a number no link sent before carries, the ones sent after the restore point included.
- Mounted before the origin guard (a one-click POST has no `Origin`), behind its own per-IP limiter (30/min). Pages are fixed HTML with `no-store`, `no-referrer` and a CSP that allows no script.
- Anyone who holds the token can do exactly one thing: turn that one digest off. It sits in the email at Resend, and in Workers request logs (7 days) once used. Each use logs `rsvp digest stop` with `outcome` (`stopped`, `nothing`, `invalid`) and never the token; a `GET` logs `invalid` alone.

A run ends with one `rsvp digest run complete` log line carrying the counts — the only signal that reaches production, since cire metrics are a no-op on workerd ([[cire-workerd]]).

**Budget.** The cron is one invocation shared by every sweep, on Workers Free: 10 ms CPU, 50 external subrequests, 50 D1 queries ([[free-tier-limits]]). The digest costs six D1 queries whatever the recipient count, and two external subrequests (one lookup, one batch) for up to 100 organisers. Signing up to 100 stop links adds no query and no subrequest, only CPU. The retention sweep's gift-summary emails share the same 50.

*Unverified — the digest's CPU time on workerd, stop-link signing included, has not been measured; no deployed run exists yet.*

The portal link is the tier's organiser origin (`organiserOriginFrom` in `cire/api/src/lib/organiser-origin.ts`: the second entry of `WEB_ORIGIN`) plus `#/w/<weddingId>/guests/rsvps`, which opens the wedding's first event; the tabs' New marks lead to the rest. The top-level local config lists one origin, so a local cron run would link to production; it never mails locally, because local dev has no Resend key.

**What the email says.** Counts only — "4 households changed their RSVPs for Ama & Jonah since our last email", then "3 households replied", "1 household changed their reply" — the link, and how to turn it off. One household can make more than one kind of change, so the lead count is not the sum of the lines. No household or guest name, no attendance, no dietary data: those stay in the portal, on Cloudflare. Naming households is an open decision (englishstreetventures/osn#1259) that first needs the guest privacy notice, the guest-data DPIA and the Resend DPA to cover it.

**The cursor is one counter for every wedding.** `seq` is a single AUTOINCREMENT, so the `markSeq` and `seenSeq` a member reads rise with RSVP changes on every wedding, and an organiser could estimate how busy cire is. That is accepted: it says nothing about any other wedding, its guests or its organisers, and a per-wedding cursor would need a second counter kept in step with every insert.

## Retention

The guest privacy notice (`cire/ui/src/guest-privacy-notice.astro`, on the guest site and cireweddings.com) names the record and its window. Change rows are deleted **90 days** after they are written (`rsvpChangeService.sweepExpired`, daily cron), and go with their household or wedding before that — so the 1-year guest-data sweep reaches them. Organiser status-save rows keep the same 90 days: the record of who set a status lasts 90 days, while `rsvps.recorded_by_osn_profile_id` keeps the latest organiser writer for as long as the reply. Notice rows go with the seat or the wedding. An OSN account deletion removes the person's seats and their notice rows together, and empties `actor_osn_profile_id` on their status-save rows ([[dsar#Cire (wedding-invite) data]]). See [[retention]] and [[data-map]].

## Related

- [[cire-auth]] — the roles matrix the three routes sit in
- [[cire-rsvp-deadline]] — after the deadline guests cannot write, so no new changes are logged
- [[email]] — the template catalogue
