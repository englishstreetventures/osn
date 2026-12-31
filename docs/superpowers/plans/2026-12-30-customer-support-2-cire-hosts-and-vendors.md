# Customer support, phase 2: Cire hosts and vendors — Implementation Plan

> **For agentic workers:** steps use checkbox (`- [ ]`) syntax. Each part below is one pull request with one builder at a time.

**Goal:** a host or a vendor asks for help from the page they are on, reads the answer in the portal, and every deletion and export covers what they wrote.

**Spec:** `docs/superpowers/specs/2026-12-30-customer-support-design.md` (approved by the owner 2026-12-30). **How the service works:** `wiki/musubi/support.md`. **Base:** origin/main; facts read at ff5fe7545c.

## Parts

| Part | Branch | Delivers | Merges |
|---|---|---|---|
| A | `feat/customer-support-cire-api` | The binding, cire-api's routes, both deletion queues, the export | When reviewed and green |
| B | `feat/customer-support-help-components`, on A | The shared Help components | With C |
| C | `feat/customer-support-cire-pages`, on B | Help in both portals, and the E2E flow | A draft until the owner has answered two open questions and marks it ready |

B and C follow `orchestrate/references/frontend-stack.md`. **Nobody can write a ticket before C merges.** Dev's API hosts have no Cloudflare Access, so a route that worked would be enough. cire-api therefore treats support as off, on every route, until its variable `SUPPORT_OPEN` is `"true"`; A leaves it unset on every deployed tier and C sets it on `dev`. The deletion queues and the export do not look at it.

## Global Constraints

- Only the person who wrote a ticket can read it. A co-host sees nothing of it, not even that it exists.
- A guest's name, household or code is never attached to a ticket.
- Tickets are drawn as entries, never as chat bubbles. No typing marks, no presence, no promise of a reply time.
- The address field is optional, and empty: never filled in from the account.
- When a send fails, whatever the status, the text stays in the box and the support address is shown (`LEGAL_ENTITY`'s `supportEmail`, `shared/legal/src/index.ts:63`; import it, never copy it).
- Production shows nothing: it has no binding, and Help stays hidden.
- `credentials: "include"` on every browser call. `authFetch` sets it (`shared/rp-auth/src/index.ts:359`).
- Look: `cire/host/DESIGN.md` and `cire/vendor/DESIGN.md`; a `designer` owns the screens.
- No message text, address, name, reference, profile id, wedding id or listing id in a log line, span, metric or error.
- A name on a ticket comes from cire's database, never from the browser.
- One invocation makes at most 50 D1 statements on dev, and starts at most 32 Workers.

## How a deletion and a late ticket meet

Cire holds no mark that says a deletion has begun, so the outline's check is made from what does exist.

**"Remove my Cire data".** `eraseAccountRows` deletes the person's `organiser_sessions` in the same batch as their last seats (`cire/api/src/services/account-erasure.ts:900`, scope `host`, on `noSeatOf(p)`).

1. `open` runs only for a cookie session. A Bearer caller has `organiserSession: null` (`cire/api/src/middleware/osn-auth.ts`) and gets 403 `session_required`: the browser never uses Bearer.
2. Before it calls the Worker, the route makes **one D1 statement** that returns the database's own clock in milliseconds, only while that session's row still exists, with the wedding's name and the seat, or the organisation's listing, in the same statement. No row: 401, and no ticket.
3. The erasure's batch queues the person with the **same database clock**, read in the statement that writes the row.
4. D1 runs the two one after the other. So a check that passed before the removal carries a time at or before the removal's, and one that passed after it belongs to a new sign-in and carries a later time.
5. The route sends that time as `begunAt`. The Worker refuses one more than 5 minutes old or 1 minute ahead of its own clock as `bad_request`, and stores any other as the ticket's `created_at`, unchanged. Step 6 then compares two readings of cire's database clock, and the support Worker's clock takes no part. A replay after a restore is the exception: it queues the time in the deletion's record, which cire-api's own Worker read from its clock.
6. `forgetPeople` deletes the profile's Cire tickets with `created_at` at or before the queued time.
7. The Worker answers a `sendKey` it holds with the ticket that key opened, whatever `begunAt` comes with it. So the route sends a SHA-256 over the session's id and the browser's key, never the browser's key alone. A send repeated in one session gets its first ticket. One repeated after the removal and a new sign-in opens a ticket with a time of its own, which stays. A message needs none of this: the Worker holds its key to one ticket, and the message goes when that ticket does.
8. Until the queue deletes the person's row, every route but the one that opens a ticket reads that row first, by its key. Where there is one, answered or not, the route calls `forgetPeople` with the row's time before its own call. So a person who has signed in again is shown no ticket from before the removal and can write on none. Where that ask fails the route serves nothing: 503 `support_unavailable`, or `on: false`. The row is left to the queue. Opening a ticket needs none of this, by step 4.

**An account's deletion.** The sign-out sent to cire when it is requested is best effort (`osn/api/src/routes/account-erasure.ts:605`), so nothing rests on it: a session it missed can still write in the days before the deletion. What holds is the order at the end. Cire's erasure call deletes the sessions, a pending account cannot sign in again, and the hard delete queues for `forget` only once every app is done (`allAppsDone()`, `osn/api/src/services/account-erasure.ts:1578`). So every ticket there will ever be is there before the first ask.

**One profile's deletion.** `POST /profiles/delete` answers 409 until englishstreetventures/osn#2989 lands, so only a replay after a restore deletes a profile. The queue covers it. #2989 has to end cire's session for certain before it queues the profile: put that on the issue as a comment.

**Asked at once, and again.** Each deletion in cire-api asks the Worker straight after its batch commits, in the background, with the ids and the time that batch wrote (`RETURNING`). That ask reads and writes nothing in D1 and settles nothing. The queue row is then asked at the first scheduled run, and again at the first run an hour or more after that answer, and deleted. That covers an `open` whose write was still under way, and an ask that was lost. osn-api's first ask is the run that hard-deletes, which drains straight after.

**The assumption under it.** D1's clock does not step backwards between the check and the removal. Both statements run on the primary (`cire/api/src/db/d1-session.ts:24`). A step back across a move of the primary could keep one ticket begun in the same milliseconds as a removal; nothing in the repository measures it.

A person who writes a ticket while their own removal is still running loses it with the rest.

## Places this plan departs from the outline, inside its scope

- **"Refuses if a deletion has begun"** becomes "refuses unless the session's row still exists", for the reason above. An account whose cire session outlived the sign-out may write until cire erases it, and that ticket goes with the account.
- **A deleted listing.** Nothing in the repository deletes a `directory_vendors` row, so nothing calls `forgetSubjects` for one. The queue's `kind` leaves room for it.
- **The Access smoke check, and the first real email on dev,** wait for the owner's setup. They stay in the handoff.
- **`SUPPORT_ACCOUNT_ORIGIN`** is renamed with the others and still holds Musubi's front page, which has no Help page before phase 3.

---

# Part A — binding, routes, queues, export

## Files

| Path | Change |
|---|---|
| `musubi/support/src/{contract,tickets,env,outbox}.ts` | `begunAt`, `forgetPeople` with times, the renamed settings |
| `musubi/infra/src/declaration.ts`, `tools/local-support/src/{config,runner}.ts` and tests | The renamed settings; Help page addresses |
| `shared/infra/src/service-targets.ts` | `MUSUBI_SUPPORT_CIRE = { stack: "musubi", worker: "MusubiSupport", entrypoint: "CireSupport" }` |
| `cire/infra/src/declaration.ts`, `cire/infra/tests/{stack,parity,reads}.test.ts`, `tests/workerd/boot.ts` | `SUPPORT` and `SUPPORT_EXPECTED: "true"` on `dev` alone, beside `MUSUBI_AI` (`declaration.ts:165`, `:675`); new `tests/workerd/support-binding.test.ts`, as `ai-binding.test.ts` |
| `cire/api/src/lib/support-worker.ts` | cire's own type of the binding, `SupportConfig`, `NO_SUPPORT`, `supportExpected(env)`, answer schemas. Copy `lib/ai-worker.ts`; `askAi` becomes a shared `askWorker` in `lib/ask-worker.ts` that both use. `supportOpen(env)` reads `SUPPORT_OPEN` |
| `cire/api/src/lib/local-support.ts`, `src/local.ts` | `localSupportBinding`, from `SUPPORT_HTTP_URL`, as `lib/local-ai.ts`. Unset: `NO_SUPPORT` |
| `shared/infra/src/secrets/inventory.ts` | `SUPPORT_HTTP_URL` in the `forbidden` lists of cire-api and osn-api, two each |
| `shared/dev-urls/src/app-env.ts` and its test, root `package.json` | `@cire/api` and `@osn/api` get `SUPPORT_HTTP_URL`, and `@cire/api` gets `SUPPORT_OPEN`; `dev:cire` and `dev:osn` start `@tools/local-support` |
| `osn/api/src/local.ts` and its local binding | `MusubiSupport` over `SUPPORT_HTTP_URL`, as osn-api reaches the local AI Worker, so a local deletion and export cover tickets |
| `cire/api/package.json` | Each new D1 test file is named in both `test` (to skip) and `test:d1` (to run) |
| `cire/api/src/services/support.ts`, `src/routes/support.ts`, `src/schemas/support.ts` | The routes and what they call |
| `cire/api/src/{app,worker-app,index,metrics}.ts` | Mount, `Env`, the cron drain, one counter |
| `cire/db/src/schema.ts` and its migration, `cire/api/src/db/setup.ts` | `support_forgets` |
| `cire/api/src/services/support-forgets.ts` | Queue and drain |
| `cire/api/src/services/{account-erasure,maintenance-sweeps,deletion-replay}.ts`, `routes/{organiser-account,internal-account-deletion,internal-operator-erasure,internal-deletion-replay}.ts` | Queue at each deletion |
| `osn/db/src/schema/index.ts` and its migration | `support_forgets` |
| `osn/api/src/services/{support-forgets,sweeps,profile,account-erasure,account-export,deletion-replay}.ts`, `services/auth/constants.ts`, `src/{index,app,build-deps,worker-app}.ts`, `routes/{deletion-replay,account-export}.ts`, `metrics.ts` | Queue, drain, export |
| `musubi/infra/src/declaration.ts`, `tests/parity.test.ts:57` | `SUPPORT_EXPECTED: "true"` for osn-api on `dev` |
| Wiki | `wiki/musubi/support.md`, `wiki/osn/account-deletion.md`, `wiki/shared/{free-tier-limits,infrastructure-as-code}.md`, `wiki/conventions/devloop-urls.md`, `wiki/compliance/{dsar,data-map,retention,backup-dr,subprocessors}.md` (`data-map` and `subprocessors` also list each rate limiter) (a restore of the support database brings back forgotten people's tickets; phase 5 says how they go again), and cire's page on data removal |

## Config values and who reads them

| Value | Set in | Read by |
|---|---|---|
| `SUPPORT` (binding), `SUPPORT_EXPECTED` | `cire/infra/src/declaration.ts`, dev only | `cire/api/src/worker-app.ts`, `index.ts`, through `supportExpected` |
| `SUPPORT_EXPECTED` | `musubi/infra/src/declaration.ts`, dev only | `osn/api/src/{index,build-deps}.ts` |
| `SUPPORT_OPEN` | Part C: `cire/infra/src/declaration.ts`, dev only. Part A: the local dev environment and tests alone | `cire/api/src/{worker-app,local}.ts`, through `supportOpen` |
| `SUPPORT_HTTP_URL` | `shared/dev-urls/src/app-env.ts`; `tools/e2e/src/stack.ts` in part C | `cire/api/src/local.ts`, `osn/api/src/local.ts` |
| `SUPPORT_HOST_HELP_URL`, `SUPPORT_VENDOR_HELP_URL` = the portal's origin and `/#/help`; `SUPPORT_ACCOUNT_HELP_URL` = Musubi's origin and `/` | `musubi/infra/src/declaration.ts:588`, `tools/local-support/src/{config,runner}.ts` | `musubi/support/src/outbox.ts` `mailOf`, for the link in `support-answer-waiting` |

The cire and musubi dev deploys run side by side. An older support Worker ignores `begunAt` and refuses the new `forgetPeople` input, and the queue asks again, so neither order loses anything.

## A1. The Worker's contract

**Produces:** `CireSupportCalls.open(input & { begunAt: EpochMilliseconds })`, and `forgetPeople({ people: readonly { profile: string; before: EpochMilliseconds }[] })`, at most 200. `MusubiSupportCalls` does not change.

- [ ] Failing cases in `tools/local-support/tests/d1/ticket.test.ts`:
  - a ticket begun at `before` goes, one begun 1 ms later stays, and two people in one call each keep their own time;
  - a ticket opened with `begunAt` before the removal but written after the first `forgetPeople` goes at the second, and one begun later stays through both;
  - a message written later on a ticket begun before the time goes with it;
  - `begunAt` missing, 6 minutes old or 2 minutes ahead answers `bad_request`, and a repeated `sendKey` still answers the first ticket;
  - `created_at` is `begunAt`, behind the Worker's own time or ahead of it: a ticket begun 1 ms after `before` stays though both are ahead of that time. `last_message_at`, `waiting_since` and the message's time stay the Worker's own, so a send across midnight counts on the right day.
- [ ] Rename the three settings everywhere `git grep -lE 'SUPPORT_(HOST|VENDOR|ACCOUNT)_ORIGIN'` finds. The email case expects the link to end in `/#/help`. The inbox's foreign-origin case (`tools/local-support/tests/d1/inbox.test.ts:248`) reads one of them as an `Origin`: give it the host portal's bare origin, or it stops proving anything.
- [ ] Every caller of `open` sends `begunAt`: `tools/e2e/src/support.ts`, `tools/local-support/tests/d1/{limits,logs,open,ticket}.test.ts`, and the `curl` in `wiki/musubi/support.md` §Running it locally.
- [ ] No migration: `created_at` exists.

**Check:** `bun run --cwd tools/local-support test:d1` passes.

## A2. Binding cire-api

- [ ] Failing: KA1 and KB1 in `cire/infra/tests/stack.test.ts` take a second non-billing binding, `SUPPORT` with entrypoint `CireSupport`, on `dev`; production's list stays empty. Parity allows `SUPPORT` and `SUPPORT_EXPECTED` on dev alone.
- [ ] `support-binding.test.ts` boots both real bundles and proves a ticket opened through cire-api's route is in the Worker's database.
- [ ] `cire/infra/tests/reads.test.ts` lists what cire-api reads and dev does not declare: add `SUPPORT_HTTP_URL` and `SUPPORT_OPEN`. `musubi/infra/tests/reads.test.ts` gets `SUPPORT_HTTP_URL` for osn-api, and its text on 8 chunks changes with A5.
- [ ] Code: the files above.

**Check:** `bun run --cwd cire/infra test:run` for the declaration, and `bun run --cwd cire/infra test:d1` for `tests/workerd/`, which `test:run` leaves out. Its output names `support-binding.test.ts`.

## A3. The routes

All under `/api/support`, after the origin guard, with `osnAuth` and a per-profile limiter of 60 a minute declared as its neighbours are (`cire/infra/src/declaration.ts:254`, `cire/api/wrangler.toml:274`, `lib/registry-limiters.ts`).

| Route | Answers |
|---|---|
| `GET /api/support?as=host\|vendor` | `{ on: boolean, unread: number }`. `on: false` when `SUPPORT_OPEN` is not `"true"`, nothing is bound, the Worker answers `off` or fails, or the answer takes over 2 seconds in all: the read of the person's own queued removal, the deletes it asks for and the count share that limit. A failure of cire's own database still answers 500, here and on every route below, so a page reads anything but a 200 as off |
| `GET /api/support/tickets?as=` | `{ tickets }`, the newest 50 of this sender |
| `POST /api/support/tickets` | 201 `{ id, reference }` |
| `GET /api/support/tickets/:id` | `{ ticket, messages }`; marks the answer read |
| `POST /api/support/tickets/:id/messages` | `{ ok: true }` |
| `POST /api/support/tickets/:id/close` | `{ ok: true }` |

`POST /tickets` takes `{ as, sendKey, text, page, reason?, replyTo?, weddingId? , orgId? }`, bounded to 32 KiB by `readBoundedJson`, decoded with Effect Schema. `sendKey` is 1 to 256 characters. `as: "host"` may carry `weddingId`, `as: "vendor"` may carry `orgId`; the other is a 400. A browser never sends a name, a listing id, a limit or a profile.

- **Wedding:** any live seat, `helper` included, on a wedding that is not deleted, read in the statement of §How a deletion and a late ticket meet. No seat answers 403 `forbidden`, and an unknown or deleted wedding 404 `wedding_not_found`, as `weddingMember` does.
- **Listing:** `orgMembership(orgId, profile)` gives any role, as `GET /orgs/:orgId/listing` asks (`routes/vendor-portal.ts`), **before** the clock is read. No role answers 403 `not_org_member`. The statement that reads the clock also finds the listing the organisation owns. An organisation with none, or whose claim an operator has yet to confirm, sends the ticket with no subject.
- **Refusals:** `bad_request` 400; `not_found` 404; `too_many` 429; `ticket_full` 409; `off`, `SUPPORT_OPEN` not `"true"`, or nothing bound where none is expected, 404 `support_off`; nothing bound where one is expected, `unavailable`, a throw, a timeout (10 seconds) or an answer outside the contract 503 `support_unavailable`.
- Every answer is `Cache-Control: no-store`.
- A ticket's wire form leaves out nothing the person wrote and adds nothing: `about`, `status`, `reference`, dates, `unread`.

Failure list, one test each in `cire/api/tests/routes/support.test.ts`, before the code: another profile's ticket answers the same bytes as one that does not exist, on read, write and close; a co-host's list is empty; a ticket sent as a vendor is not in the host list; each refusal above; a removed session gets 401 and the Worker is never called; a Bearer caller gets 403 on `open`; a wedding name in the body is ignored; a foreign `Origin` is refused; a body over 32 KiB is 413; the limiter; `on: false` for each way the Worker can fail; with `SUPPORT_OPEN` unset `GET /api/support` answers `on: false`, every other route 404, and the Worker is never called; no log line holds the text, the address or an id.

- [ ] Observability: `cire.support.<operation>` spans; counter `cire.support.calls` with `operation` and `outcome`, both closed lists; `Effect.logError("Musubi support call failed", { operation, reason })`.

The limiter is declared on production too, since K2 holds the two tiers' names equal. That and the empty table are all production gets.

**Check:** `bun run --cwd cire/api test`, then `test:mutation --changed`.

## A4. Cire's queue

`support_forgets`: `kind` (`person` or `wedding`, with a CHECK), `id`, `asked_at`, `answered_at` null, `failed_at` null, primary key `(kind, id)`. All in Unix milliseconds.

| Writer | Expects | Writes |
|---|---|---|
| A deletion | any | `asked_at = max(new, old + 1)`, `answered_at` and `failed_at` null |
| Drain, answered `ok`, `answered_at` null | `asked_at` as read | `answered_at = now`, `failed_at` null |
| Drain, answered `ok`, `answered_at` an hour old or more | `asked_at` as read | deletes the row |
| Drain, not answered | `asked_at` as read | `failed_at = now` |

A row is due when `answered_at` is null or at least an hour old. A person's `before` is the row's `asked_at`. Production has neither the binding nor `SUPPORT_EXPECTED`, so it queues nothing.

| Deletion | Queues |
|---|---|
| "Remove my Cire data" (`eraseAccountRows`, scope `host`) | Every profile, on `noSeatOf(p)`, in the batch that ends the sessions, with the database's clock |
| Operator erasure and account deletion (other scopes) | Every profile, in the clean-up batch, which comes after the statement that ends the sessions, and only when `nothingLeftToTake` holds, so a call that leaves seats queues nothing |
| A replay after a restore, for `organiser_data_removed`, `cire_data_erased` and `account_erased` | Each record's profiles with **that record's own time**: `outcome.doneAt`, or `at` where it has none. Never the merged `beforeMs`, which can be the end of the restore. The records are the `finished` list `planAccount` builds, never `sessions` (`deletion-replay.ts:523`), which also takes an erasure that stopped part way or has no outcome. It is one statement of its own, its cost added only where support is expected, as `removeSeatsCost(aiExpected)` does, and its rows are left out of the replay's `changed` |
| `purgeOne` (`maintenance-sweeps.ts:182`) | The wedding, before its delete, on the same condition |
| Soft delete of a wedding, a seat removed, a guest link removed | Nothing: the ticket is its writer's, and the purge follows |

- [ ] In `eraseAccountRows` the statement goes after the lower seats' delete and the held-weddings count, and before the last select. The results are read by position through casts (`account-erasure.ts:939`), so a wrong place passes the type check. Keep it out of `cleanUpSteps`, which the replay shares. `supportExpected` travels in `EraseInput`, and reaches `withinOwnerSeats`.
- [ ] Drain: at most **2 passes** of 200 rows on the hand-back cron, beside `drainAiEndings` and behind the same `sweepMayRun`. A pass is 1 read, one call for its people and one for its weddings, each split in two once when it fails, and 1 batch of at most 3 statements: 4 statements and 6 calls at most.
- [ ] The ask at once, from `DELETE /account`, the two internal erasure routes and the purge, uses the caller's `waitUntil` and takes 10 seconds at most. A failure is logged and left to the queue.
- [ ] Budget, each held by a test that fails when it is passed:

  | Invocation | Statements | Workers |
  |---|---|---|
  | The hand-back run | 20 + 15 + 8 = 43 | 16 + 12 = 28 of 32 |
  | `DELETE /account` | At 50 today with three profiles. `MAX_OWNER_SEATS_PER_HOST_REMOVAL` is 5, not 6, where support is expected, so three profiles on two weddings take two calls | 1 more |
  | An erasure call | One more than today, under 50 with the owners' mail | 1 more |

  `tests/routes/organiser-account.test.ts:1024` pins the exact counts of the removal: its rows gain support expected or not. `tests/db/deletion-replay-entry.test.ts:390`, `:647` and `:819`, `tests/services/deletion-replay.test.ts` and `account-erasure-replay.test.ts:1148` pin the replay's; those without support expected do not change.
- [ ] Migration: `bun run --cwd cire/db db:generate --name support_forgets`, `setup.ts` in step, `db:push`.

Failure list, in `cire/api/tests/services/support-forgets.test.ts`: a row asked once stays and is not due for 59 minutes; the second answer deletes it; a removal queued again during a call is not cleared by it; a refused person holds back neither weddings nor the rest for good; no binding keeps the rows and logs once with no id; production queues nothing; a purge that is held queues nothing; a removal not yet finished queues nothing; a live call that leaves seats queues nothing, in each scope; a replay carries each record's own time, and queues nothing for an unfinished `cire_data_erased` or one with no outcome.

- [ ] In `cire/api/tests/db/support-forgets.test.ts` on Miniflare, named in both scripts of `cire/api/package.json`: a session check before the erasure's batch gives a time at or before the queued one, and after it finds no session.

**Check:** `bun run --cwd cire/api test`, `test:d1` (its output names `support-forgets.test.ts`), and `test:mutation --changed`.

## A5. osn-api's queue

`support_forgets`: `profile_id` primary key, `queued_at`, `answered_at` null, `failed_at` null, moved as cire's is. It takes no time, since a deleted profile never comes back.

- [ ] Queued by the hard delete's batch and by `deleteProfile`, beside `queueProfileForgets`, only where `supportExpected`. The replay passes the same option (`routes/deletion-replay.ts:113`).
- [ ] `drainSupportForgets` runs after `drainAiForgets`, on its own: 1 read and 1 batch, one pass of 200 rows, so neither queue's failure stops the other. `services/sweeps.ts` runs it too.
- [ ] Room for its 2 D1 calls: the six-hourly run on dev is at 48 of its 50, 50 with a key replaced (`wiki/shared/free-tier-limits.md:414`). `ROTATED_SESSION_SWEEP_MAX_CHUNKS` (`services/auth/constants.ts:210`) goes from 8 to 6, which only a tier that sets no `OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS` reads: dev and local. Production sets 100. What a run leaves goes at the next.
- [ ] `REPLAY_STEP_COST.profile_deleted` (`services/deletion-replay.ts:58`) goes from 14 to 15.
- [ ] `osn/api/tests/d1/cron-budget.test.ts`, the run's budget, also fills the support queue, and stays at or under 50. Its rotated rows left go from 2,000 to 3,000. `wiki/osn/sessions.md:457` says 8 too.
- [ ] Export: after `aiLines`, `supportLines` pages `exportRows` for the account's profiles, writes `musubi_support.tickets` records, and stops at **10 pages** with a `degraded` line `truncated`: the AI pages may start 20 Workers and an invocation 32. A refusal, a throw or a timeout writes a `degraded` line, as `missingFrom` does. `EXPORT_SECTIONS` gains `musubi_support.tickets` where the AI's stand. Leave the internal profile id in: it is the person's own.
- [ ] `SupportBinding` (`support-account.ts`) gains `forget` and `exportRows`. `osn/` imports nothing from `musubi/`.

Failure list, in `osn/api/tests/services/support-forgets.test.ts` and `account-export.test.ts`: asked twice, an hour apart; a profile that still exists is not sent; an AI failure does not stop the support rows, nor the reverse; no binding; production queues nothing; the export with no Worker, with a refusal on page 2, and past 10 pages.

- [ ] `musubi/infra/tests/workerd/support-binding.ts`: a real osn-api bundle deletes an account and its tickets in both products go, and its export holds them first.

**Check:** `bun run --cwd osn/api test:run`, `test:d1`, and `bun run --cwd musubi/infra test:run` and `test:d1`. The last runs `tests/workerd/`, which `test:run` leaves out.

## A6. Docs and changeset

- [ ] The wiki pages above, with the `write-wiki` skill. `wiki/musubi/support.md` §Who calls it, the contract, and the class table; the two queues; the retention rows; the budgets with their new counts.
- [ ] One changeset naming every package changed.

---

# Part B — the shared Help components

In `cire/ui/src/help/`, as the outline says: they are product views with cire's own button and copy, and `@shared/ui` holds primitives (`wiki/shared/component-library.md:63`). Phase 3 decides what Musubi draws. Props in, events out: no fetch, no route, no product name inside. A `designer` builds them and loads `design-system` first.

| Component | Props it must have |
|---|---|
| `HelpForm` | `about: { page: string; subject?: string; reason?: string }` in words; `onRemoveAbout()`; `address: "optional" \| "required"`; `supportEmail`; `onSend({ text, replyTo, withAbout }) => Promise<{ ok: true; reference } \| { ok: false; reason: "too_many" \| "bad_address" \| "signed_out" \| "off" \| "failed" }>` |
| `TicketList` | `tickets`, each with its first line of context, status, date and unread mark; `onOpen(id)`; an empty state |
| `TicketEntry` | The messages under their dates, "Answer from support" over each answer, `onWriteAgain(text) => Promise<{ ok: true } \| { ok: false; reason: "ticket_full" \| "too_many" \| "signed_out" \| "off" \| "failed" }>`, `onClose` |
| `UnreadDot` | `count`; it has words for a screen reader |

- Copy, from the spec: "Please leave out card numbers and health details." under the box. "A person reads every request. Only you can see this one." under Send. "We couldn't send this. Your message is still here." with the support address when a send fails. Statuses **Sent**, **Answered**, **Closed**. "Write again" and "That fixed it".
- The text limit is 4,000 characters, shown as it nears.
- The address field asks the person to check what they typed. It is empty.
- What the routes answer: `status` is `new`, `answered` or `closed` (**Sent**, **Answered**, **Closed**); a message's `author` is `customer` or `support`; `about.page` is a key, so each portal maps keys to words, with words for a key it does not know. The list holds no message text.
- The browser needs three rules the Worker holds: 4,000 characters counted after trimming (`musubi/support/src/answer.ts:18`), the page key's pattern (`musubi/support/src/tickets.ts:85`) and the address rule (`replyToProblem` in `@shared/email`). Share or copy each, with a test that both sides agree.

| Trigger | Expected | Test |
|---|---|---|
| Send pressed twice | One call | `HelpForm.dom.test.tsx` |
| Send fails | Text and address kept, the error announced, focus on the error | same |
| Sent | The reference shown, focus on it | same |
| About removed | `withAbout: false`, and focus moves to the box | same |
| A bad address | The words sit by the address field, and focus goes there | same |
| Closing an answered ticket | Status **Closed**, focus stays on the entry | `TicketEntry.dom.test.tsx` |

- [ ] Each component has its entry in `cire/ui/package.json` `exports`, its story in `tools/lab`, and its line in `wiki/shared/component-library.md`.
- [ ] Rendered in the component lab in light and dark, at phone and laptop width, and at 200% text.

**Check:** `cire/ui`'s own test and browser-test scripts, by the names in its `package.json`.

---

# Part C — Help in both portals, and the flow

- [ ] `SUPPORT_OPEN: "true"` for cire-api on `dev` (`cire/infra/src/declaration.ts`), allowed in parity on dev alone, and taken off the list in `cire/infra/tests/reads.test.ts`. This line is what lets people write, so it stays in the pull request the owner marks ready. KA1 in `cire/infra/tests/stack.test.ts` asserts that no stage sets it: dev becomes the exception. It waits for the owner's Art. 9(2) choice, which `wiki/compliance/data-map.md` says comes before support opens.
- [ ] Both portals always send a `page`, since the route and the Worker require one. When the person removes what the ticket is about, that is `host/help` or `vendor/help`, with no wedding, listing or reason. One test in each portal.
- [ ] A refusal is read by its `error`, not its status: 429 is `too_many` (10 messages a day) or the limiter's `Too many requests` (60 requests a minute); 404 is `support_off` or `not_found`.
- [ ] `dev:cire` starts `@cire/vendor` too, with `README.md` and `wiki/cire/cire.md`; `cire/vendor` depends on `@shared/legal` for the support address.

## Host (`cire/host`)

- [ ] `lib/support-store.ts`: `on`, `unread` and the list, account-level, over `createSharedSignal`. Read once when the app is idle, again when the window regains focus after a minute or more, and after a ticket is read. No timer.
- [ ] `ProfileMenu`: "Help" above "Security & passkeys", with `UnreadDot`, and a dot on the avatar button named in its label. The palette gets "Help" too.
- [ ] Route: views `help` and one ticket, `#/help` and `#/help/<ticket id>`, account-level as `security` is (`lib/dashboard-route.ts:92`, `:193`, `:241`).
- [ ] "Help with this page" once at the foot of the panel in `ModuleShell`, and in `RunSheetSeat` (`OrganiserApp.tsx:235`), which bypasses it. It opens the form without leaving the page.
- [ ] Page keys: `host/<module>/<sub>`, in the Worker's form `[a-z0-9-/]{1,64}`. A test walks every module and sub.
- [ ] "Our plan is full" (`reason: "plan_full"`) from the notices that say a plan's limit is reached: `HostsPanel.tsx:604` (people), `WeddingPlan.tsx:144` (over plan), and guests, through `lib/import-errors.ts` in `GuestsEditor.tsx:768` and `ImportPanel.tsx`. Not from the seating or gift-list notices, which no plan raises.
- [ ] `sendKey` is made once for each message and kept until it is sent, so pressing Send again after a lost answer is safe.
- [ ] Everything above is absent while `on` is false, or not yet known.

## Vendor (`cire/vendor`)

- [ ] The same store, menu row, dot and Help page, at `#/help` and `#/help/<ticket id>` in `VendorApp.tsx`'s hash handler. `orgId` goes with the form when an organisation is open.
- [ ] "Help with this page" at the foot of each view. Page keys `vendor/listings`, `vendor/listing`, `vendor/availability`, `vendor/billing`, `vendor/enquiries`.

The email's link goes through sign-in with its hash kept: `redirectToLogin` in both portals. One test in each.

## The flow

- [ ] Join `tools/e2e/tests/flows/cire-checklist-holders.flow.ts`, which signs a host in. Read its duration in the last CI run first: past 90 of its 120 seconds with this added, it takes `test.slow()`. `tools/e2e/src/stack.ts` gives cire-api `SUPPORT_HTTP_URL` and `SUPPORT_OPEN`, and osn-api `SUPPORT_HTTP_URL`. The host presses "Help with this page", sends, sees **Sent**; the owner answers in the inbox; the host reloads, sees the dot, reads the answer, writes again and closes. A co-host's session, written as `cire-remove-my-data.flow.ts:24` writes one, opens `#/help` and sees an empty list, and the ticket's own address shows it as not found.
- [ ] With that ticket open, an account export made in a flow that already makes one (or in this one, if none signs the same person in) holds the ticket. Nothing else proves osn-api's local binding.
- [ ] The vendor side joins `cire-vendor-every-plan.flow.ts`: send, and see it listed.
- [ ] `support-inbox.flow.ts` starts with "No ticket is waiting." and runs later, so both flows leave no ticket waiting: the owner deletes them in the inbox, in a `finally`, so that a flow that fails does not take that one with it.
- [ ] Screenshots at phone and laptop width, light and dark. `bun run test:e2e:repro` on the changed flows: ticket ids, references and dates are masked.

## Docs

- [ ] `cire/host/DESIGN.md` and `cire/vendor/DESIGN.md`, one section each. `wiki/musubi/support.md` §What people see. Cire's overview page. One changeset.
- [ ] Pages that say support is closed on dev: `wiki/musubi/support.md`, `wiki/shared/{dev-environment,rate-limiting}.md`, `wiki/compliance/{data-map,access-control,subprocessors}.md`. Find them with `grep -rn SUPPORT_OPEN wiki/`.

**Check:** `bun run --cwd cire/host test:run` and `test:browser`, the same for `cire/vendor`, and CI's E2E job.

## Decided

- The owner's answers in the spec's §Decisions, 2026-12-30.
- The plan: a ticket is only opened from a cookie session, since the browser has no other and the time order above needs its row.
- The plan: a helper may ask for help about the wedding they hold a seat on.
- The plan: three pull requests, so that the parts nobody can see yet are not held up by the owner's questions.
- The plan: osn-api's two queues drain apart, so one product's deletions never wait on the other's.
- The plan: `SUPPORT_OPEN` keeps every route shut until the owner's two questions are answered.
- The plan: ten pages of tickets in an export, 2,000 tickets, then a line that says it was cut short.
