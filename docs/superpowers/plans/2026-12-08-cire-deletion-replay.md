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
- At most 40 D1 statements a replay call (Workers Free: 50 an invocation).
- **Every call makes progress** (phase 1 stress-plan, finding 4). An account subject's stages re-run on each call, and a bulk `json_each` statement costs the same whether or not it changes rows, so stages that together cost more than 40 would never finish and the operator script would call up to `REPLAY_MAX_CALLS`. Each finished stage must be skippable for at most one statement (a read that shows nothing is left), and the plan must state the worst-case account (most weddings and seats a record can list) and the number of calls it takes. The engine dies on a call that records nothing, sends nothing to the operator and spends nothing; that does not catch a call that spends its budget re-running finished stages, nor one that sends a wedding to the operator and stops where it started, so this constraint does.
- The live erasure's behaviour does not change: `cire/api/tests/services/account-erasure.test.ts` and `wedding-purge.test.ts` pass unedited except where a test pins `purgeHeld`'s comment.
- `CIRE_DELETION_REPLAY_SECRET` is put per run and forbidden at release (owner, 2026-12-08), modelled on `CIRE_OPERATOR_ERASURE_SECRET`.
- The hold covers every replayed soft-delete with no later restore record, whatever its age, plus every wedding soft-deleted at the restore point with its window open (owner, 2026-12-08). No `lost_restores_before` input.
- `sweep/stop` stops the purge alone.
- The replay lists `records/` only; `owner-notices/` marks are never read or changed.
- Destructive-path tests seed two accounts and assert the bystander untouched.
- Cire tests are mutation-tested: `bun run --cwd cire/api test:mutation --changed` before calling them done.
- Migrations: `bun run --cwd cire/db db:generate --name <name>`; never a bare `wrangler d1 migrations apply` (`wiki/cire/cire-development.md` §Adding a column).
- No agent reads a production database or runs against production. Bend law sets are not edited. Public text never names a tracker finding.
- Complexity tier: full (destructive operator path, a new bearer secret).

## Review Focus

1. **A seat removal that would leave a live wedding ownerless on the restored rows** — not taken, wedding to the operator (comment test 2).
2. **An account subject spanning two calls** — the second call re-reads the subject and every finished stage changes nothing; counts are not doubled.
3. **A `wedding_deleted` then `wedding_restored` for one wedding in the window** — ends restored and unheld.
4. **A released hold** is not placed again by a later call of the same restore (`since`), but is placed by a later restore.
5. **An unreadable record whose key says `wedding_restored`** — to the operator, holds unchanged.

---

### Task 1: The wedding hold and the purge stop

**Files:**
- Modify: `cire/db/src/schema.ts` (a hold on weddings: builder's choice of a column pair on `weddings` — the restore it was placed for, unix ms, and a key — or a table `wedding_replay_holds(wedding_id, key, since, placed_at)`)
- Create: the migration from `db:generate --name wedding_replay_hold`
- Modify: `cire/api/src/services/maintenance-sweeps.ts` (`replayHeld(wedding: SQL | string): SQL`, a predicate beside `purgeHeld`; `purgeDeletedWeddings` skips it; `purgeHeld`'s comment says it holds for money and in-flight changes and that the replay hold sits beside it)
- Modify: `cire/api/src/index.ts` (the 04:00 cron reads `readSweepStop(env.DELETION_RECORDS)` before the purge; while stopped, skips the purge and logs `deletion sweeps stopped` with the age, error level after a day; logs `wedding purge held after a restore` with the count of held weddings past their window)
- Test: `cire/api/tests/services/wedding-purge.test.ts`, `cire/api/tests/index.test.ts` (or the file that tests `scheduled` today)

**Interfaces:**
- Produces: `replayHeld(wedding)`; `placeWeddingHolds(sinceMs: number, untilMs: number, dryRun: boolean): Effect<number, …, Db>` (holds every wedding with `deleted_at` before `sinceMs` whose window was open at `sinceMs`, not already held or released for this `since`); `holdWedding(weddingId, sinceMs)`; `readWeddingHolds(nowMs): Effect<OperatorEntry[]>` (`kind: "held_wedding"`); `releaseWeddingHolds(keys: string[]): Effect<number>` — in `cire/api/src/services/deletion-replay-holds.ts`.

- [ ] **Step 1: Failing tests** — `a held wedding past its window is not purged; a bystander past its window is`; `a released hold is not placed again for the same since`; `a later since holds it again`; `the cron skips the purge while sweep/stop stands and runs retention`; `an unanswering bucket stops the purge`.
- [ ] **Step 2:** Run them; they fail.
- [ ] **Step 3:** Implement; `db:generate`; `bun run --cwd cire/db db:migrate:local` per the wiki.
- [ ] **Step 4:** `bun run --cwd cire/api test:run`; account-erasure tests unedited and green.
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
  - `releaseCireHolds(input: { bucket; keys: string[]; nowMs }): Effect<{ released; notHeld; held; holdsList }>`, at most 200 keys.

Subject key: `account:<accountId>` for the three erasure kinds and `guest_links_removed`; `wedding:<weddingId>` for `wedding_deleted`/`wedding_restored`; `guest:<guestId>` for `guest_email_removed`. Account `apply`: compute the union and the operator set first (in memory, by the wiki's "Records of one account" rules 1–4), then run the stages (deleted weddings → seats → clean-up once → sessions → deleters → guest links), each checked against `budgetLeft` before it runs; a stage that does not fit stops the call with the subject's first record as `stoppedAt`. Records are counted only by the call that finishes the subject. Operator reasons: `no_outcome`, `unsettled_wedding`, `unsettled_clean_up`, `would_leave_no_owner`, `seat_after_later_delete`, `unreadable`, `raced`, plus `refused` for wedding and guest steps the restored rows refuse. A replayed soft-delete keeps `deleted_at` at the record's `at` and is held unless a later `wedding_restored` record of that wedding is in the window.

- [ ] **Step 1: Failing tests**, on `bun:sqlite` rows restored to before each record (snapshot, run the live call, restore, replay), two accounts seeded:
  - The five tests in the issue comment of 2026-11-26 (`#issuecomment-7196135089`), by its names.
  - `a second run changes nothing and counts every record unchanged`.
  - `a dry run writes nothing and answers the same counts`.
  - `guest_links_removed clears submitted_via_link then deletes only the account's links`.
  - `wedding_deleted then wedding_restored ends restored and unheld`; `a replayed delete with no restore is held`.
  - `guest_email_removed removes the address whatever the restored row holds`.
  - `an account subject over two calls finishes with counts once` (budget forced low).
  - `a wedding sent through toOperator on two calls of one run is listed once` (budget forced low, so the call that sends it first stops mid-subject and the next sends it again; the run's list holds one `would_leave_no_owner` entry for it).
  - `an operator entry's subject is the stripped id` (no `account:`, `wedding:` or `guest:` prefix), on a `record` refusal and on a `toOperator` entry: `operatorSubject` strips the first, and cire writes the second's `subject` itself.
  - `an unreadable wedding_restored goes to the operator and holds nothing more`.
- [ ] **Step 2–4:** fail, implement, pass; `test:mutation --changed`.
- [ ] **Step 5:** Commit.

### Task 4: The route, the secret and the Miniflare entry test

**Files:**
- Create: `cire/api/src/routes/internal-deletion-replay.ts` — `POST /internal/deletion-records/replay` and `POST /internal/deletion-records/release-holds`, bodies decoded with Effect Schema; refusals in osn's order: schema (422), secret (501 unset or under 32 characters, 401 wrong), no bucket (501), bounds via `checkReplayInputs` (400), then 409 for `sweeps_not_stopped`, `window_too_large` (with `records`), `window_changed`. `cache-control: no-store`. Answers counts, flags and tokens only.
- Modify: `cire/api/src/index.ts` (mount it; `CIRE_DELETION_REPLAY_SECRET` read per request)
- Modify: `shared/infra/src/secrets/inventory.ts` (cire-api production row: `CIRE_DELETION_REPLAY_SECRET` forbidden at release, as `CIRE_OPERATOR_ERASURE_SECRET`)
- Test: `cire/api/tests/routes/internal-deletion-replay.test.ts`; `cire/api/tests/db/deletion-replay-entry.test.ts` (Miniflare D1 + R2: a live call holding a wedding and replaying one erasure, in budget)

- [ ] **Step 1: Failing tests** — every refusal in order; a body never carries an id (assert no 32-hex or known id in any answer); `release-holds` over 200 keys → 400.
- [ ] **Step 2–4:** fail, implement, pass; `bun run test:d1` for the entry test.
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
