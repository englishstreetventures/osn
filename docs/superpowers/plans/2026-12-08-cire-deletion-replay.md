# Cire deletion-record replay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** cire-api replays its deletion records after a `cire-db` restore, by the wiki's rules, with a purge hold on restored soft-deleted weddings, a sweep stop for the purge, and the operator action's `product: cire`.

**Architecture:** A `ReplayProduct` for cire on the phase 1 engine (`@shared/db-utils/replay-engine`), with three subject families (account, wedding, guest). Account subjects apply the union of their records in bulk, in idempotent stages. The engine's `before` / `after` hooks read `sweep/stop`, place wedding holds and write `operator/holds.json`, as osn's do (phase 1 moved osn's onto those hooks). A wedding sent to the operator goes through the engine's `toOperator`; `operatorSubject` strips the `account:` / `wedding:` / `guest:` prefix from the subject key. The route decodes its body with Effect Schema (cire's rule).

**Tech Stack:** TypeScript, Effect v4, Drizzle, Elysia, `bun:sqlite`, Miniflare D1/R2 (`tests/db/`), Stryker (`test:mutation --changed`).

**Spec:** `docs/superpowers/specs/2026-12-08-cire-deletion-replay-design.md` (approved 2026-12-08). Rules: `wiki/compliance/backup-dr.md` §Deletion records outside the databases — where the plan and the wiki differ, the wiki wins. Test list: `https://github.com/englishstreetventures/osn/issues/2541#issuecomment-7196135089`.

**Precondition:** phase 1 (`refactor/deletion-replay-engine`) is merged. Before starting, read the engine's actual exports on `origin/main` (`shared/db-utils/src/replay-engine.ts`); where its names differ from this plan's, the code wins and this plan's names follow.

Branch: `feat/deletion-records-replay-cire`, from `origin/main`. PR body: `Closes englishstreetventures/osn#2541`, and the bare private-tracker `Closes` line the handoff file names (no detail). Changesets: `@cire/api`, `@cire/db`, and the scripts' workspace if `scripts/` is one.

## Global Constraints

- A replay applies what the record says was done, bounded to the ids it lists, and never infers. Uncertain goes to the operator (owner, 2026-11-27).
- No live wedding is left with no owner.
- Counts only in every answer, log, span, metric and CI output; ids only in `operator/*.json` in `cire-deletion-records`.
- At most 40 D1 statements for the subjects of a replay call (`CIRE_REPLAY_STATEMENT_BUDGET`), plus the `before` / `after` hooks' own statements (sweep-stop read, hold placement, hold read: at most 3), so at most 43 a call (Workers Free: 50 an invocation). The Miniflare entry test asserts the 43.
- **Every call makes progress; no subject spans two calls** (owner, 2026-12-08, "Fits or goes to operator"). Each subject's cost is computed in memory from its records before it runs (`REPLAY_ERASURE_COST` per stage, seat and wedding chunks counted). A subject starts only when `budgetLeft` covers its whole cost; otherwise the call stops with that subject's first record as `stoppedAt` and the next call starts it fresh. A subject whose cost exceeds the whole budget of a fresh call goes to the operator with reason `too_large` — each of its records is `record()`ed `needs_operator` / `too_large` with the account id as `subject`; the operator reads the ids from the record objects under `records/` — and it is never partly applied. `too_large` is judged against the full `product.budget`, never `budgetLeft`, so the first subject of a call always starts or goes to the operator (the engine's no-progress death cannot fire). The cost uses fixed per-stage counts, reads included (the `seat_after_later_delete` read, the deleter guard's read; `would_leave_no_owner` comes from the guarded delete's `RETURNING`, no extra statement): `jsonEachIn` binds one JSON parameter, so no stage needs chunks. Worst case: a subject costs at most 40, so a call finishes at least one subject or sends one to the operator — the number of calls is at most the number of subjects in the window (≤ 700, the window cap). There are no skip reads and no stage resumes, so counts are never doubled.
- The live erasure's behaviour does not change: `cire/api/tests/services/account-erasure.test.ts` and `wedding-purge.test.ts` keep every existing test and assertion unedited; new tests may be added to those files. `PurgeRunResult` keeps its fields; the replay-held count rides as an optional `replayHeld` that is `undefined` when zero, so the strict `toEqual` assertions (`wedding-purge.test.ts:107,148,305,355,405,601`) still pass.
- `CIRE_DELETION_REPLAY_SECRET` is put per run and forbidden at release (owner, 2026-12-08), modelled on `CIRE_OPERATOR_ERASURE_SECRET`.
- The hold (owner, 2026-12-08; narrowed and restated the same day after stress-plan, "Skip ownerless ones" and "Hold if still deleted"): a wedding is held when, after its replay, it is soft-deleted **and** still has an owner seat on the rows — whatever its age, whether or not a later `wedding_restored` record exists (a refused restore also goes to the operator as `refused`). The `before` hook also holds every wedding soft-deleted before `ceil(untilMs / 1000)` (the time the restore finished, as osn's jobs hook does) with its window open at `since` and an owner seat left. Ownerless weddings are never held, and a hold stops holding once the wedding has no owner seat (an account erasure normally leaves its weddings ownerless): the purge takes them as the live erasure meant. No `lost_restores_before` input.
- A hold names the `deleted_at` it was placed for; `replayHeld` holds only while the wedding's `deleted_at` still equals it, so a restore (live or replayed) ends the hold and a later delete is purged on the live rules. `operator/holds.json` lists only holds that still apply.
- `sweep/stop` stops the purge alone.
- The replay lists `records/` only; `owner-notices/` marks are never read or changed.
- Destructive-path tests seed two accounts and assert the bystander untouched.
- Cire tests are mutation-tested: `bun run --cwd cire/api test:mutation --changed` before calling them done.
- Migrations: `bun run --cwd cire/db db:generate --name <name>`; never a bare `wrangler d1 migrations apply` (`wiki/cire/cire-development.md` §Adding a column).
- No agent reads a production database or runs against production. Bend law sets are not edited. Public text never names a tracker finding.
- Complexity tier: full (destructive operator path, a new bearer secret).

## Review Focus

1. **A seat removal that would leave a live wedding ownerless on the restored rows** — not taken, wedding to the operator (comment test 2).
2. **An account subject that does not fit the call's remaining budget** — not started; the next call starts it whole. One that cannot fit a fresh call goes to the operator `too_large`, nothing applied but the end of its sessions (§Decided, 2026-12-10).
3. **A `wedding_deleted` then `wedding_restored` for one wedding in the window** — ends restored and unheld; with the restore refused on the rows, ends deleted, held (owner seat left) and on the operator list.
4. **A released hold** is not placed again by a later call of the same restore (`since`), but is placed by a later restore.
5. **An unreadable record whose key says `wedding_restored`** — to the operator, holds unchanged.

---

### Task 1: The wedding hold and the purge stop

**Files:**
- Modify: `cire/db/src/schema.ts` (a table `wedding_replay_holds(wedding_id, since, deleted_at, placed_at, released_at)`, primary key (`wedding_id`, `since`) — §Plan review outcomes 19), and `cire/api/src/db/setup.ts` (the third DDL surface)
- Create: the migration from `db:generate --name wedding_replay_hold`
- Modify: `cire/api/src/services/maintenance-sweeps.ts` (`replayHeld(wedding: SQL | string): SQL`, a predicate beside `purgeHeld`; `purgeDeletedWeddings` skips it; `purgeHeld`'s comment says it holds for money and in-flight changes and that the replay hold sits beside it)
- Modify: `cire/api/src/index.ts` (the 04:00 cron reads `readSweepStop(env.DELETION_RECORDS)` before the purge; while stopped, skips the purge and logs `deletion sweeps stopped` with the age, error level after a day; logs `wedding purge held after a restore` with the count of held weddings past their window)
- Test: `cire/api/tests/services/wedding-purge.test.ts`, `cire/api/tests/index.test.ts` (or the file that tests `scheduled` today)

**Interfaces:**
- Produces: `replayHeld(wedding)`; `placeWeddingHolds(sinceMs: number, untilMs: number, dryRun: boolean): Effect<number, …, Db>` (holds every wedding with `deleted_at` before `sinceMs` whose window was open at `sinceMs`, not already held or released for this `since`); `holdWedding(weddingId, sinceMs)`; `readWeddingHolds(nowMs): Effect<OperatorEntry[]>` (`kind: "held_wedding"`); `releaseWeddingHolds(keys: string[]): Effect<number>` — in `cire/api/src/services/deletion-replay-holds.ts`.

- [ ] **Step 1: Failing tests** — `a held wedding past its window is not purged; a bystander past its window is`; `a released hold is not placed again for the same since`; `a later since holds it again`; `the cron skips the purge while sweep/stop stands and runs retention`; `an unanswering bucket stops the purge`.
- [ ] **Step 2:** Run them; they fail.
- [ ] **Step 3:** Implement; `db:generate`; `bun run --cwd cire/db db:migrate:local` per the wiki.
- [ ] **Step 4:** `bun run --cwd cire/api test`; account-erasure tests unedited and green.
- [ ] **Step 5:** Commit.

### Task 2: Replay entry points in the erasure service

**Files:**
- Modify: `cire/api/src/services/account-erasure.ts` — new exports beside the live ones; the live paths unchanged.
- Test: `cire/api/tests/services/account-erasure-replay.test.ts`

**Interfaces:**
- Produces (in `account-erasure.ts`):
  - `replayDeleteWeddings(weddingIds: ReadonlyArray<string>): Effect<string[], …, Db>` — soft-deletes as the live per-wedding delete does, bounded by `jsonEachIn`; returns ids it changed.
  - `replayRemoveSeats(seats: ReadonlyArray<{ weddingId: string; profileId: string }>): Effect<{ removed: number; wouldLeaveNoOwner: string[] }, …, Db>` — one guarded statement per chunk: a seat is not taken when it would leave a live wedding with no owner (`noOwnerLeft`/`otherOwnerOn`); returns those wedding ids.
  - `replayCleanUp(input: { accountId: string; profileIds: string[]; scope: "account" | "all_but_payout" | "host" }): Effect<void, …, Db>` — the live clean-up's statements without its seat delete; the `account` scope clears `rsvps.submitted_via_link` on the replies the links' seats sent before it deletes links.
  - `replayEndSessions(accountId: string)` and `replayClearDeleters(profileIds: string[])` (no "no seat left" guard).
  - `replayRemoveGuestLinks(accountId: string, profileIds: string[])` — clears `submitted_via_link` on those links' seats' replies, then deletes links naming the account or a profile; nothing else.
  - A statement count per function, exported as `REPLAY_ERASURE_COST` for the budget.
- [ ] **Step 1: Failing tests**, each on two seeded accounts with the bystander asserted untouched: deleting listed weddings only; seat removal refused when it would leave no owner; the three clean-up scopes (guest links kept in `host`; payout-holder record kept in `all_but_payout`); `submitted_via_link` cleared before links go; deleters cleared without the guard.
- [ ] **Step 2–4:** fail, implement, pass; `bun run --cwd cire/api test:mutation --changed`.
- [ ] **Step 5:** Commit.

### Task 3: The cire replay service

**Files:**
- Create: `cire/api/src/services/deletion-replay.ts`
- Test: `cire/api/tests/services/deletion-replay.test.ts`

**Interfaces:**
- Consumes: phase 1 engine; Task 1 holds; Task 2 entry points; the live wedding delete/restore rules in `cire/api/src/services/wedding-lifecycle.ts` (`weddingLifecycleService`) and the guest email removal in `cire/api/src/services/guest-email.ts` (`guestEmailService`), checked as at the record's time.
- Produces:
  - `CIRE_REPLAY_KINDS` (the seven kinds), `CIRE_REPLAY_STATEMENT_BUDGET = 40`.
  - `replayCireRecords(input: CireReplayInput): Effect<CireReplayResult, …, Db>` with `CireReplayInput = ReplayCallInput & { nowMs: number }` and `CireReplayResult = ReplayCallResult<CireReplayKind> & { holdsPlaced: number | null; held: number | null; holdsList: boolean | null; sweepsStopped: boolean }`; fails `SweepsNotStopped` on a live call without `sweep/stop`.
  - `releaseCireHolds(input: { bucket; keys: string[]; nowMs; dryRun: boolean }): Effect<{ released; notHeld; held; holdsList }>`, at most 200 keys.

Subject key: `account:<accountId>` for the three erasure kinds and `guest_links_removed`; `wedding:<weddingId>` for `wedding_deleted`/`wedding_restored`; `guest:<guestId>` for `guest_email_removed`. Account `apply`: compute the union and the operator set first (in memory, by the wiki's "Records of one account" rules 1–4), then run the stages (deleted weddings → seats → clean-up once → sessions → deleters → guest links), each checked against `budgetLeft` before it runs; a stage that does not fit stops the call with the subject's first record as `stoppedAt`. Records are counted only by the call that finishes the subject. Operator reasons: `no_outcome`, `unsettled_wedding`, `unsettled_clean_up`, `would_leave_no_owner`, `seat_after_later_delete`, `unreadable`, `raced`, `too_large`, plus `refused` for wedding and guest steps the restored rows refuse. A replayed soft-delete keeps `deleted_at` at the record's `at` and is held unless a later `wedding_restored` record of that wedding is in the window.

- [ ] **Step 1: Failing tests**, on `bun:sqlite` rows restored to before each record (snapshot, run the live call, restore, replay), two accounts seeded:
  - The five tests in the issue comment of 2026-11-26 (`#issuecomment-7196135089`), by its names.
  - `a second run changes nothing and counts every record unchanged`.
  - `a dry run writes nothing and answers the same counts`.
  - `guest_links_removed clears submitted_via_link then deletes only the account's links`.
  - `wedding_deleted then wedding_restored ends restored and unheld`; `a replayed delete with no restore is held`.
  - `guest_email_removed removes the address whatever the restored row holds`.
  - `an account subject over two calls finishes with counts once` (budget forced low).
  - `a wedding sent to the operator is listed once when a later call of the run evaluates its record again` (two calls, the second re-reading the window; one `would_leave_no_owner` entry, subject the wedding id).
  - `an operator entry's subject is the stripped id` (no `account:`, `wedding:` or `guest:` prefix), on a `record` refusal and on a `toOperator` entry: `operatorSubject` strips the first, and cire writes the second's `subject` itself.
  - `an unreadable wedding_restored goes to the operator and holds nothing more`.
- [ ] **Step 2–4:** fail, implement, pass; `test:mutation --changed`.
- [ ] **Step 5:** Commit.

### Task 4: The route, the secret and the Miniflare entry test

**Files:**
- Create: `cire/api/src/routes/internal-deletion-replay.ts` — `POST /internal/deletion-records/replay` only, taking a replay body or osn's release body (`{ release: string[], dryRun }`, as `scripts/production-operator.ts` `releaseHolds` posts it), bodies decoded with Effect Schema; refusals in osn's order: schema (422), secret (501 unset or under 32 characters, 401 wrong), no bucket (501), bounds via `checkReplayWindow` (400), then 409 for `sweeps_not_stopped`, `window_too_large` (with `records`), `window_changed`. `cache-control: no-store`. Answers counts, flags and tokens only.
- Modify: `cire/api/src/index.ts` (mount it; `CIRE_DELETION_REPLAY_SECRET` read per request)
- Modify: `shared/infra/src/secrets/inventory.ts` (cire-api production row: `CIRE_DELETION_REPLAY_SECRET` forbidden at release, as `CIRE_OPERATOR_ERASURE_SECRET`)
- Test: `cire/api/tests/routes/internal-deletion-replay.test.ts`; `cire/api/tests/db/deletion-replay-entry.test.ts` (Miniflare D1 + R2: a live call holding a wedding and replaying one erasure, in budget)

- [ ] **Step 1: Failing tests** — every refusal in order; no answer carries a seeded account, wedding, guest or profile id (the cursor's own token is allowed); a release over 200 keys → 422 (schema `maxItems`, as osn).
- [ ] **Step 2–4:** fail, implement, pass; `bun run --cwd cire/api test:d1` for the entry test (added to that script's file list and ignored in `test`).
- [ ] **Step 5:** Commit.

### Task 5: Operator action, runbook, issue body

**Files:**
- Modify: `scripts/production-operator.ts` (`replay-deletions` and `check-replay` take `product: cire`; `release_holds` works for cire; counts only; install-free import graph)
- Modify: `.github/workflows/production-operator.yml` (hands the job `CIRE_DELETION_REPLAY_SECRET` from the `production` Environment for `product: cire`)
- Modify: `scripts/tests/production-operator.test.ts` (RP8 pins cire's literals; R14 still passes)
- Modify (invoke `write-wiki` first): `wiki/compliance/backup-dr.md` (cire's runbook steps, the purge stop, the hold, the per-run secret; remove "do not restore `cire-db`" and "cire-api's in englishstreetventures/osn#2541's second half"); `wiki/shared/production-deploy.md` (§3.2 secret row, §4.4); `wiki/cire/` page that lists cire's crons, if it names the purge
- Edit the issue body of englishstreetventures/osn#2541 (`gh api -X PATCH`): "A stop for cire's daily purge and guest-data sweeps" → "A stop for cire's daily wedding purge" — the owner approved the design that says so (2026-12-08).
- File the follow-up issue for the operator re-erasure action with `write-issue` (product `cire`, Feature, rated with `rate-complexity`), naming the spec's non-goal.

- [ ] **Step 1:** Failing script tests for `product: cire` (inputs, the secret, counts-only output).
- [ ] **Step 2–4:** fail, implement, pass: `bun run test:scripts`.
- [ ] **Step 5:** Docs, changesets, `bun run lint`, `bun run fmt`, `bun run typecheck`; commit.

Then `prep-pr`. The PR opens as a draft with `**Do not merge until** the owner has read the replay route and the runbook` — the owner's call on a destructive operator path.

## Decided

- 2026-12-08, after stress-plan round 1 (owner, via AskUserQuestion):
  - "Fits or goes to operator (Recommended)": an account subject starts only when the call's remaining budget covers its whole cost; one too big for a fresh call goes to the operator as `too_large`, nothing applied. No subject spans two calls.
  - "Skip ownerless ones (Recommended)": hold only weddings that still have an owner seat after the replay; ownerless and erasure-deleted weddings stay purgeable.
  - "Hold if still deleted (Recommended)": a wedding is held when it ends soft-deleted after its replay, whether or not a later restore record exists; a refused restore also goes to the operator as `refused`.
- 2026-12-10, after the branch's review (owner, via AskUserQuestion; [answer](https://github.com/englishstreetventures/osn/issues/2541#issuecomment-7558240607)):
  - "End sessions anyway": an account too big for a fresh call still has its organiser sessions ended, one `replayEndSessions` statement charged to the call that reaches it; everything else of it goes to the operator `too_large`, untouched. This narrows the 2026-12-08 "nothing applied" answer for sessions alone. The test is `an account too big for a fresh call has its sessions ended, goes to the operator too_large, and nothing else changes`.
  - "Error log after 7 days": the purge's `wedding purge held after a restore` line rises from warning to error once any standing hold among the due weddings was placed more than 7 days before the run (`REPLAY_HOLD_OVERDUE_S`). The lawful basis for keeping a held wedding is Art. 6(1)(f), confirmed (data map and retention updated), and step 12's third choice, keeping the hold, is settled rather than proposed.

## Plan review outcomes

stress-plan round 1: 20 findings (`PLAN-REVIEW-cire-deletion-replay.md`). 17 fixed in this plan, 3 escalated and answered (§Decided), 0 rejected. **Where a task above differs from this section, this section wins.**

1. Worst case and call count — escalated; Global Constraints now state it (no subject spans two calls; calls ≤ subjects ≤ 700). Task 3's `apply` computes the cost first; the test `an account subject over two calls finishes with counts once` becomes `an account subject that does not fit the remaining budget waits for the next call and is applied once`, plus `an account too big for a fresh call goes to the operator too_large and nothing changes` (budget forced low in both).
2. Engine collapses entries per (key, kind) — fixed: **Task 0** (new, first): in `shared/db-utils/src/replay-engine.ts`, key the in-call operator map on (key, kind, subject) (`replay-engine.ts:254-257`) and reword the doc comments at `:95` and `:208`; `updateOperatorList`'s kept-entry merge (`deletion-replay.ts:400-403`) is **not** changed — it already drops every kept entry of a re-evaluated key, which is what clears a resolved case; osn's, zap's and `shared/db-utils/tests/deletion-replay.test.ts` pass unedited; a `shared/db-utils` test proves two entries of one key and kind with different subjects both survive, and that the same triple sent on two calls is listed once. Changeset `@shared/db-utils`. Task 3 adds `one record with two unsettled weddings lists both`.
3. Hold on a refused restore — escalated; Global Constraints restated (hold on end state). Task 3 adds `wedding_deleted then a refused wedding_restored ends deleted, held and on the operator list`.
4. Commands — fixed inline (`test`, not `test:run`; `test:d1` file list). Task 4 modifies `cire/api/package.json`: the entry test joins `test:d1`'s list and `test`'s ignore list.
5. Hook cut-off — fixed in Global Constraints: `deleted_at < ceil(untilMs / 1000)` seconds, as `osn/api/src/services/deletion-replay.ts:203-212`.
6. Cross-family order — fixed: a `wedding_deleted` / `wedding_restored` / `guest_email_removed` whose target already stands as the record left it counts `unchanged`, never `refused`; `refused` is only for a state the record did not leave. The hold is decided from the wedding's end state (finding 3), so it needs no view across subjects. Task 3 adds `an account erasure replayed before an earlier wedding_deleted of the same wedding gives no refused entry`.
7. Holds on ownerless weddings — escalated; Global Constraints restated. Task 1's `placeWeddingHolds` and Task 3's hold both require an owner seat (a `wedding_hosts` row with role `owner` on that wedding, `cire/db/src/schema.ts:20,160`); Task 1 adds `an ownerless deleted wedding is not held and is purged`.
8. Restore ends a hold — fixed in Global Constraints (`deleted_at` match). Task 1 adds `a held wedding restored then deleted again is purged on the live rules` and `holds.json lists no live wedding`.
9. Missing files — fixed: Task 4 also modifies `cire/api/src/app.ts` (mount before `originGuard`, `app.ts:1292-1316`; options for the raw `DELETION_RECORDS` R2 bucket and the secret, beside the store wrapper at `index.ts:605-607`), `cire/api/src/local.ts` (dev wiring, `:190`), `cire/infra/tests/reads.test.ts` (declare `CIRE_DELETION_REPLAY_SECRET` in `UNSET_ON_DEV` with its reason). Task 1 also modifies `cire/api/src/db/setup.ts` (third DDL surface; `wiki/cire/cire-development.md` §lockstep). Changesets add `@shared/infra` and `@shared/db-utils`.
10. Route shape — fixed inline: one path, osn's release body with `dryRun`, 422 over 200 keys. Task 5 needs no path change in the script; it adds `product: cire` only.
11. Live services not reused — fixed: Task 3 does **not** call `weddingLifecycleService` or `guestEmailService`. It writes its own guarded statements in `deletion-replay.ts` that apply the same rules (owner seat, window) to the record's ids, with no slug, stamping the record's `at`, logging counts only, and bumping no live product metric.
12. Notice rows — fixed: `replayRemoveSeats` also deletes the removed seats' `host_rsvp_notices`, as `account-erasure.ts:693-704`; Task 2 adds `seat removal deletes those seats' notices and no bystander's`.
13. CPU — fixed: the entry test seeds a 700-record window (the cap) and records the call's wall time in its artifact; the runbook tells the operator to keep cire windows narrow, as for osn (`backup-dr.md:189`).
14. Outcomes and dry run — fixed: with no subject spanning calls, every record of a finished subject gets the subject's outcome: `applied` if any stage changed a row, else `unchanged`; `needs_operator` records as listed. A dry run runs each stage's guarded statement as a `SELECT count(*)` of the same predicate (same statement count, so the same budget); the clean-up stage has no skip read.
15. Stop read — fixed: Task 1's cron uses `sweepStopState` (5 s timeout); a missing `DELETION_RECORDS` binding on a deployed tier counts as stopped, as `osn/api/src/index.ts:419-424`.
16. Names — fixed: `checkReplayWindow`; `ReplayCallResult` with its three type parameters; `DbService`; seat pairs through their own `json_each` statement (`jsonEachIn` takes plain values); `replayEndSessions(profileIds)` by profile, as `account-erasure.ts:1205-1206`.
17. Id assertion — fixed inline (seeded ids, cursor allowed).
18. Budget and purge counts — fixed: Global Constraints count the hooks (≤ 43); `replayHeld` joins the purge's totals read, candidate read and `purgeOne`'s guarded delete (`maintenance-sweeps.ts:244,524-533`); the "held after a restore" count rides the totals read, no extra cron query.
19. Where the hold lives — fixed: a table `wedding_replay_holds(wedding_id, since, deleted_at, placed_at, released_at)`, primary key (`wedding_id`, `since`); release sets `released_at`, never deletes, so a released hold is not placed again for the same `since`. No column on `weddings`.
20. Empty exception and secret cost — fixed: the "unedited except `purgeHeld`'s comment" exception is removed (no test pins it). The runbook states that each `release_holds` dispatch needs the per-run secret put and deleted around it, and that a release refuses while it is set (owner's per-run choice stands).

### Round 2

stress-plan round 2 (`attacker`, same base): 15 findings, appended to `PLAN-REVIEW-cire-deletion-replay.md`. All 15 fixed here, none rejected, none escalated (each falls inside the owner's 2026-12-08 answers). Where a task or a round-1 outcome differs from this list, this list wins.

1. Task 0 merge — fixed inline: only the in-call map key changes; the kept-entry merge stays.
2. Entry subjects — fixed: an operator entry about one wedding (`would_leave_no_owner`, `unsettled_wedding`, `refused`, a held wedding) carries the **wedding id** as `subject`; an entry about the account as a whole (`no_outcome`, `unsettled_clean_up`, `too_large`, `raced`, `unreadable` on an account key) carries the account id. Task 3's test `an operator entry's subject is the stripped id` checks both shapes.
3. Hold key — fixed: `wedding_replay_holds` gains `key text not null unique`, a random 32-hex key (`lower(hex(randomblob(16)))`, as `osn/api/src/services/deletion-replay.ts:236`), never derived from a wedding id; `readWeddingHolds` returns it, `releaseWeddingHolds(keys)` releases the rows with those keys (one key frees one (wedding, since) row). Task 5 extends `releaseHolds` in `scripts/production-operator.ts` past its osn-only branches (`:1540`, `:1773`, `:1777`, `:1790`) and adds a test that a cire release prints no wedding id.
4. Hold outliving the owner seat — fixed: `replayHeld` holds only while `deleted_at` matches **and** a `wedding_hosts` row with role `owner` exists for the wedding; the totals read and `holds.json` use the same predicate. Task 1 adds `a held wedding whose last owner seat goes is purged`.
5. Delete, restore, delete — fixed: after a wedding subject runs, its end-state hold upserts the (wedding, `since`) row, setting `deleted_at` to the wedding's current `deleted_at`, unless that row has `released_at` set. Task 3 adds `delete, restore, delete in one window ends held on the last delete`.
6. Dry-run counts — fixed by narrowing the promise: a dry run answers what each step would do on the rows as they stand, without the earlier steps of the same subject having run; it writes nothing and spends the same statements. The test becomes `a dry run writes nothing and matches a live run on records with no dependent steps`, plus `a dry run of delete-then-restore reports the restore against the rows as they stand`. The runbook says a dry run's counts can differ from the live run's for a subject with several records.
7. Cost model — fixed inline (reads counted; `RETURNING` costs nothing more).
8. Purge tests — fixed inline (optional `replayHeld`).
9. Foreign key — fixed: `wedding_replay_holds.wedding_id` references `weddings.id` with `onDelete: cascade`, so `purgeOne`'s delete takes the hold rows with the wedding; Task 1 adds `purging a wedding with a released hold succeeds`. Task 5 adds the table to cire's data map / retention page in `wiki/` (find it with `grep -rln 'host_rsvp_notices' wiki/`).
10. Operator remedy and docs — fixed: `too_large` is in Task 3's reasons (inline). Task 5 adds cire's reasons to the runbook table at `wiki/compliance/backup-dr.md:175-183`, each with what the operator does by hand under `wiki/compliance/dsar.md` until the 7c re-erasure action lands, and points `backup-dr.md:145` and the comment at `cire/api/src/services/account-erasure.ts:50-52` at the 7c issue filed in Task 5 instead of #2541.
11. Stale test — fixed inline.
12. Erasure-deleted wedding with another owner — fixed by finding 4's rule: the hold turns on an owner seat, not on which kind deleted it. A wedding with an owner left is held; "erasure-deleted never held" in the Global Constraints means "ownerless, as an erasure normally leaves it".
13. Cross-family false refusals — fixed: a replayed `wedding_deleted` or `wedding_restored` does **not** re-check the actor's seat or the restore window; the record proves the live call passed them at its time. It applies when the wedding row stands in the state before the record (live for a delete, soft-deleted for a restore), counts `unchanged` when it already stands as the record left it, and goes to the operator `refused` only when the row is gone. If the wiki's rules (`backup-dr.md` §Deletion records outside the databases) demand a re-check, the wiki wins and the builder says so in its report.
14. Drift from the live rules — fixed: with finding 13 the replay needs no owner or window rule. For `guest_email_removed` it reuses the live opt-out write (`suppressCurrentStatement`, `cire/api/src/services/email-suppression.ts:111`) if the live removal calls it. Every Task 3 kind test runs the live call, restores, replays, and asserts the touched tables' rows equal the live call's rows (timestamps aside), so a change to a live rule fails a replay test.
15. Statement count and CPU — fixed: the Miniflare entry test wraps its D1 binding in a counting proxy (each `prepare().run/all/first` and each statement inside `batch` counts one) and asserts ≤ 43; the wall-time claim is dropped — CPU is not measurable locally, and the runbook's narrow-window rule stands.

### Branch review (2026-12-10)

The branch's review changed these points; where an item above differs, this list wins.

- A dry call charges each subject the reads it sends (`CIRE_REPLAY_DRY_COST`: a wedding 1, a guest 1, an account 1 a stage), not the live statement count (round 1, item 14). An account too big for a live call still goes to the operator `too_large` on a dry one.
- One `replayDeleteWeddings` statement deletes every wedding an account's records list, each at its own record's time and by its own record's profiles, so an account costs at most 29 statements.
- A live account's stages reach D1 as one batch, and a wedding's guarded write with its hold as another; the statement count is unchanged. A failed account batch fails the call with step `account`.
- The guest step clears an address the restore wrote, and keeps one the guest gave themselves at or after the restore's end (`email_source = 'guest'` and `email_consent_at` at or after the rounded-up end), sending the guest to the operator `refused`; an organiser's newer address is cleared and suppressed.
- The seat and guest-link removals take only rows created (`created_at`) or linked (`linked_at`) before the restore's end, rounded up to the second.
- The route counts refused bearers on `cire.deletion.replay.bearer_refusals` by `result`.
