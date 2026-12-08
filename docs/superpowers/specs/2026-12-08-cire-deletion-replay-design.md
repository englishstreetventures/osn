# Cire deletion-record replay, on a shared replay engine — design

Date: 2026-12-08. Issue: englishstreetventures/osn#2541 (its cire half).
Rules: `wiki/compliance/backup-dr.md` §Deletion records outside the databases and §Runbook: replay the deletion records after a restore. Where this document and the wiki differ, the wiki wins.

## Why

A D1 Time Travel restore of `cire-db` rewinds every erasure accepted since the restore point: a host's "Remove my Cire data", a guest's removal of their links or address, a wedding's delete, osn-api's account erasure. cire-api already writes a record of each to `cire-deletion-records` (PRs #2549, #2660, #2691), but nothing reads them back. Until something does, the owner may not restore `cire-db` without accepting in writing that those erasures are lost, and that the 04:00 UTC purge may hard-delete a wedding whose owner restored it after the restore point.

osn-api and zap-api gained their replays in PR #2659. Each carries its own call loop and route around helpers in `shared/db-utils/src/deletion-replay.ts`. A third copy for cire would be the largest of the three, so the owner chose (2026-12-08) to lift the common loop into a shared engine first and build cire on it.

## Goals

1. A shared replay engine in `@shared/db-utils` that runs one bounded replay call for any product, given that product's record kinds, its subject key and its per-subject apply step.
2. osn-api and zap-api moved onto it **with no change in behaviour**: their existing replay tests pass unchanged, and their routes answer byte-for-byte the same bodies.
3. cire-api's replay on the engine: `POST /internal/deletion-records/replay` behind `CIRE_DELETION_REPLAY_SECRET`, applying every cire record kind by the wiki's rules, counts only in every answer.
4. A hold on restored soft-deleted weddings, so a lost `wedding_restored` cannot let the purge take a wedding unseen (owner, 2026-12-08: "Hold, like osn's jobs").
5. A stop for cire's daily purge and guest-data sweeps while a restore is under way (`sweep/stop` in `cire-deletion-records`).
6. `scripts/production-operator.ts replay-deletions` takes `product: cire`, and `release_holds` for cire's wedding holds.
7. The restore runbook covers `cire-db`, and the "do not restore `cire-db`" warning goes.

## Non-goals

- The operator action that runs an account's erasure again on the restored rows (wiki §What the operator does, step 2). Owner, 2026-12-08: a separate pull request after this work. Until it ships, the runbook sends each open case to the owner. It gets its own issue.
- Any change to what a record holds or how records are written.
- Any change to the owner-notice marks under `owner-notices/` (the replay lists `records/` only; `handoff-osn-stripe-pickup` confirmed on 2026-12-08 that the marks need no replay).
- Replaying anything no record covers (a guest's put-back of an address, a passkey removed).

## Anti-goals

- A replay that runs a service again and decides from the restored rows. It applies what the record says was done, bounded to the ids it lists, and never infers (owner, 2026-11-27).
- A live wedding left with no owner.
- Any id in an answer, a log line, a span, a metric or CI output. Ids go only to the operator lists in the product's private bucket.
- A refactor of osn's or zap's replay that changes what it does. The engine move is mechanical; a behaviour fix found on the way is its own pull request.

## Constraints

- No agent reads a production database or runs against production (`AGENTS.md` §Production data). Tests run on `bun:sqlite`, and on Miniflare D1 and R2 for the entry test.
- cire-api runs on Workers Free: at most 50 D1 queries an invocation. A replay call spends at most 40 statements on its steps, as osn's does, and pages with the cursor.
- cire's API decodes JSON bodies with Effect Schema, not TypeBox (`wiki/shared/schema-layers.md` §Rules). The engine stays free of any HTTP or schema library; each product keeps its own thin route.
- Destructive-path tests seed two accounts and assert the bystander untouched.
- Bend law sets are not edited.
- Public text never names a tracker finding.

## Approaches

1. **Own cire service** — copy osn's shape into cire. Least risk; leaves three copies of the call loop.
2. **Shared replay engine** — lift the call loop into `@shared/db-utils`, move osn and zap onto it, build cire on it. **Chosen by the owner (2026-12-08).** Costs reopening two merged replays; their unchanged tests are the guard.
3. **Shared engine and shared route factory** — also share the Elysia route. Rejected: cire's routes decode bodies with Effect Schema and osn's and zap's with TypeBox, so a shared route would either break that rule or carry both. The engine shares the parts a route needs that are not schema: input bounds, the cursor, and the answer's shape.

## Design

### The engine (`shared/db-utils/src/deletion-replay.ts`, or a sibling module)

What osn's and zap's loops each repeat today, and the engine now owns:

- read the window (`readReplayWindow`), split readable records of the product's kinds from unreadable ones;
- group by subject (`groupSubjects`, with the product's subject key) and resume at the cursor (`subjectsFrom`; a missing subject is `window_changed`);
- on a run's first call, put each unreadable record on the operator list;
- walk the subjects, handing the product's `apply(subject, fromIndex, { dryRun, budgetLeft })` the statements left in the call. `apply` may finish the subject or stop part way and return the key of the first record it did not evaluate; the engine then stops the call with that key as the cursor. This is how osn works today: it checks "state read plus the costliest step" before each step and stops mid-account (`osn/api/src/services/deletion-replay.ts:649-701`). `apply` returns per-record outcomes (`applied`, `unchanged`, `refused`, `needs_operator`, each with an optional operator reason), the statements it spent, and operator entries;
- count by kind and outcome, record the metric, update the run's operator list (`updateOperatorList`), and answer `{ done, cursor, records, unreadable, counts, operatorList }` plus whatever the product's hooks add.

Product hooks, placed where osn runs them today, so osn's answers do not change:

- `holds` (optional), run on **every** live call and counted on a dry run's first call, **before** the window is read, so a 409 `window_too_large` still leaves the holds in place (`osn/api/src/services/deletion-replay.ts:568-577`, `wiki/compliance/backup-dr.md` §The hold);
- `holdsList` (optional): writes `operator/holds.json` on the first live call and again on the last (`:586`, `:715`);
- `prepare` (optional, dry run): one read for all pending subjects, as zap's dry run does today.

Where this list and osn's or zap's code differ, the code wins: the engine reproduces it, and goal 2's unchanged tests are the check.

Shared input bounds, used by every route before the bucket or database is read: `since` within `REPLAY_MAX_AGE_MS` and not in the future, `restoredAt` after `since` and not in the future, a cursor that decodes. Each route keeps its own secret check, its own schema and its own 501/401/409 mapping.

The builder decides the exact signatures. The test is that osn's and zap's existing replay tests, route tests and Miniflare entry tests pass with no edit to what they assert.

### cire's replay (`cire/api/src/services/deletion-replay.ts`)

Kinds: `organiser_data_removed`, `cire_data_erased`, cire's `account_erased`, `guest_links_removed`, `wedding_deleted`, `wedding_restored`, `guest_email_removed`.

Subjects: the three account erasures and `guest_links_removed` group by account id (the "records of one account" rules apply across the three erasure kinds); `wedding_deleted` and `wedding_restored` group by wedding id, in time order, so a delete then a restore end restored; `guest_email_removed` by guest id.

Per kind, exactly as the wiki's table and its "Records of one account" and "What the operator does" sections say, with the issue's comment of 2026-11-26 (`https://github.com/englishstreetventures/osn/issues/2541#issuecomment-7196135089`) as the test list. In short:

- **Account erasures**: union of `deletedWeddings` and `removedSeats`; a listed seat that would leave a live wedding with no owner on the restored rows is not taken and the wedding goes to the operator; unsettled weddings stay unsettled unless a later record lists them deleted; then the clean-up once, without its seat delete, in the `account`, `all_but_payout` or `host` scope by the wiki's order; organiser sessions deleted when any `account_erased` or `cire_data_erased` record exists or any record says `finished: true`; wedding deleters cleared when any record says `finished: true`, without the "no seat left" guard. A record with no outcome, an unsettled wedding, `cleanUp: unsettled`, a wedding a seat removal would leave ownerless, and a wedding settled by a later deletion that still holds the account's seat each go to the operator, and nothing is applied for them.
- **`guest_links_removed`**: clear `rsvps.submitted_via_link` on the replies those links' seats sent, then delete the links naming the record's account or one of its profiles. Nothing else.
- **`account_erased`'s clean-up** in the `account` scope clears `rsvps.submitted_via_link` before it deletes links, as the live erasure does.
- **`wedding_deleted` / `wedding_restored`**: delete or restore that wedding alone, with its rules checked as at the record's time; a refusal on the restored rows is counted `refused`.
- **`guest_email_removed`**: remove that guest's address and opt them out, whatever address the restored row holds.

The clean-up without its seat delete, and the scope rules, are new entry points in `cire/api/src/services/account-erasure.ts`, beside the live ones, so the replay's clean-up runs the statements the live clean-up ran. The live erasure's behaviour does not change.

**An account subject that does not fit one call** (my call, 2026-12-08). An account erased over many calls can list 30 or more deleted weddings and hundreds of seats; the live per-wedding batch (3 statements a wedding, `account-erasure.ts:684-735`) would pass 40. So the replay applies the union in bulk, bounded by the record's ids (`json_each` over the listed wedding ids and seat pairs, `jsonEachIn` from `@shared/db-utils`), in stages that are each safe to run twice: deleted weddings, then listed seats (each guarded by the no-owner rule), then the clean-up once, then sessions, then deleters. A call that runs out of budget stops between stages, with the cursor at the subject's first record; the next call reads the subject again and every finished stage changes nothing. Outcomes are counted once, on the call that finishes the subject. The builder sizes the chunks so each stage spends a known, bounded number of statements.

### The hold on restored weddings

Mirrors osn's per-job hold (owner, 2026-12-02 for osn; 2026-12-08 for cire).

A failed `wedding_restored` write logs only its kind and key, which name no one, so no log line tells the operator which wedding was restored. So the hold covers every wedding a lost restore could touch, whatever its age (owner, 2026-12-08: "Every replayed delete"):

- Every live call (as osn's hold) holds every wedding that stood soft-deleted at the restore point with its restore window still open then: its owner could have restored it after, and that restore's record may be lost.
- Every wedding the replay soft-deletes from a `wedding_deleted` record with no later `wedding_restored` record is held too. A replayed soft-delete keeps `deleted_at` at the record's time, so its window runs as it did live.
- An unreadable record whose key names `wedding_restored` goes to the operator, and changes no hold.
- There is no `lost_restores_before` input.
- The purge (`purgeDeletedWeddings` in `cire/api/src/services/maintenance-sweeps.ts`) never takes a held wedding. The replay hold is a predicate of its own beside `purgeHeld`, not inside it (my call): `purgeHeld` is also read by the account erasure to count the deleted weddings it keeps (`account-erasure.ts:851-866`), and that count reaches osn-api and the person, so folding the replay hold in would change the live erasure's answer. `purgeHeld`'s comment is reworded to say it holds for money and in-flight changes, and that the replay hold sits beside it.
- A hold carries the restore it was placed for, so a released wedding is not held again by a later call of the same restore, as osn's `replaySince` does (`osn/api/src/services/deletion-replay.ts:209-216`).
- While any held wedding is past its window, every cron run logs `wedding purge held after a restore` with the count, never an id.
- An owner can still restore a held wedding inside its window.
- Only the operator releases a hold, by the key `operator/holds.json` lists, through `replay-deletions` with `release_holds`, up to 200 a call. Keys name no one. The runbook tells the operator to settle holds before a wedding's window ends.
- Where the hold lives (a column on `weddings` or a table of its own) is the builder's call, by a cire-db migration made as `wiki/cire/cire-development.md` says.

### The sweep stop

- cire's 04:00 UTC cron reads `sweep/stop` in `cire-deletion-records` (`readSweepStop`, already shared) and, while it stands, skips the wedding purge alone. It logs `deletion sweeps stopped` with the stop's age, at error level after a day. A bucket that does not answer stops them too.
- Only the purge stops (my call, against the issue body's "purge and guest-data sweeps"): the purge is the one sweep a lost record can make wrong, by hard-deleting a wedding its owner restored. The guest-data retention sweep deletes only data past its retention, which is right whatever the restore put back, and `wiki/compliance/backup-dr.md` §Runbook: stop the R2 reconcilers already says every other cron job keeps running. The issue body is corrected to match.
- A live replay call answers 409 unless the stop is in place, as osn's does.

### The secret

`CIRE_DELETION_REPLAY_SECRET` is put on cire-api for one replay and deleted after, as `CIRE_OPERATOR_ERASURE_SECRET` is (owner, 2026-12-08: "Put per run"): the bearer can delete and restore weddings and erase seats. Its row in `shared/infra/src/secrets/inventory.ts` is forbidden at release time, so a release refuses while it is set (`wiki/shared/production-deploy.md` §3.2, the `CIRE_OPERATOR_ERASURE_SECRET` row, is the model). Unlike that secret, the replay runs through `production-operator.yml`, so the job needs the value: the owner makes a fresh one each restore (`openssl rand -hex 32`), puts it on the Worker and in the `production` Environment, runs the replay, then deletes it from the Worker (the Environment copy is then useless and may stay or go; the runbook says delete it). `production-operator.yml` hands the job the chosen product's secret. The route answers 501 while the secret is unset or under 32 characters.
- The two R2 orphan reconcilers keep their own stop (`wiki/compliance/backup-dr.md` §Runbook: stop the R2 reconcilers around a `cire-db` restore); the runbook names both.

### Operator action and runbook

- `scripts/production-operator.ts replay-deletions` gains `product: cire` (and `check-replay` with it), calling cire-api's route with `CIRE_DELETION_REPLAY_SECRET` under the `production` Environment approval, call after call until done, printing counts only. Its import graph stays install-free (test R14).
- `release_holds` works for `product: cire`.
- `wiki/compliance/backup-dr.md` §Runbook gains cire's steps: put both cire stops (the R2 reconcilers' and `sweep/stop`), restore, migrate if needed, put the replay secret, dry run, live run, delete the secret, lift the stops, read the lists, settle each operator entry by reason, settle the holds before each held wedding's window ends. The "do not restore `cire-db`" warning goes. `wiki/shared/production-deploy.md` §4.4 and the secret's owner step follow.

## Phases

One pull request each, one session each:

1. **Engine** — lift the loop into `@shared/db-utils`; move osn-api and zap-api onto it; no behaviour change. Branch `refactor/deletion-replay-engine`. `Part of englishstreetventures/osn#2541`.
2. **Cire replay** — the service, its route, the hold, the sweep stop, the operator action's `product: cire`, the runbook. Branch `feat/deletion-records-replay-cire`, cut from `main` once phase 1 merges. Carries `Closes englishstreetventures/osn#2541`, and the bare private-tracker `Closes` line the handoff file names.
3. **Operator re-erasure action** — a new issue, written in phase 2's session; built later.

## Left to the builder

- The engine's exact signatures and module split.
- The per-step statement costs for cire's kinds, measured, so a call stays within 40.
- Where the wedding hold lives.
- The order of cire's per-account statements, as long as each wiki rule holds and every batch is bounded to the record's ids.
- Operator reasons for cire beyond the wiki's (`unsettled_wedding`, `unsettled_clean_up`, `no_outcome`, `would_leave_no_owner`, `seat_after_later_delete` are the suggested tokens).
