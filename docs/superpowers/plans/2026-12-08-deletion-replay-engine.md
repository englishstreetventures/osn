# Deletion-replay engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lift the replay call loop that osn-api and zap-api each carry into one engine in `@shared/db-utils`, and move both onto it with no change in behaviour, so cire-api's replay (phase 2) can be built on it.

**Architecture:** A product describes itself to the engine (its record kinds, subject key, metric, optional dry-run read, and a per-subject `apply` that gets the budget left and may stop mid-subject). The engine reads the window, groups subjects, resumes at the cursor, lists unreadable records on the first call, runs the subjects, counts, and updates the run's operator list. osn keeps its sweep stop, holds and holds list as a wrapper around the engine call, in today's order. Routes stay per product; they share only an input-bounds check.

**Tech Stack:** TypeScript, Effect v4, Drizzle, Bun test / Vitest as each package runs today, `bun:sqlite`, Miniflare D1/R2 (`test:d1`).

**Spec:** `docs/superpowers/specs/2026-12-08-cire-deletion-replay-design.md` (approved by the owner 2026-12-08). Rules: `wiki/compliance/backup-dr.md` §Deletion records outside the databases.

Branch: `refactor/deletion-replay-engine`, from `origin/main`. PR body carries `Part of englishstreetventures/osn#2541` (not `Closes`). Changesets: `@shared/db-utils`, `@osn/api`, `@zap/api` (exact names from each `package.json`).

## Global Constraints

- **No behaviour change for osn or zap.** Every existing assertion in these files passes with no edit to what it asserts (imports may change): `shared/db-utils/tests/deletion-replay.test.ts`, `osn/api/tests/routes/deletion-replay.test.ts`, `zap/api/tests/routes/deletionReplay.test.ts`, `osn/api/tests/d1/deletion-replay-entry.test.ts`, `osn/api/tests/d1/deletion-job-replay-hold.test.ts`, `scripts/tests/production-operator.test.ts` (RP8 pins literals in `shared/db-utils/src/deletion-replay.ts` and `osn/api/src/services/deletion-replay.ts`; keep those exports where RP8 reads them).
- The engine imports no HTTP or schema library (no Elysia, no TypeBox); Workers-safe, no `node:*`.
- Counts only in any answer, log, span or metric; ids only in operator lists in the product's bucket.
- osn's per-call statement budget stays `REPLAY_STATEMENT_BUDGET = 40`; zap's `ZAP_REPLAY_STATEMENT_BUDGET = 40`.
- Tests live in `tests/` at the package root. No test helpers in `src/` (the existing `memoryDeletionRecordBucket` stays where it is; it also serves the Bun dev server).
- No agent runs anything against production. Never `--no-verify`; never a bare `bun install`.
- Complexity tier: full (touches a destructive, operator-gated path).

## Review Focus

1. **A cursor that lands mid-subject** (osn: a step inside an account). The engine must resume at that record, not the subject's first; osn's route tests that page a run pin it.
2. **A window too large** (`ReplayWindowTooLarge`) on a live osn call must still leave holds placed: the hold runs before the window read. `deletion-job-replay-hold.test.ts` pins it; keep the wrapper order.
3. **Unreadable records on a later call** are not listed or counted again (`unreadable: 0` after the first call).
4. **A dry run** writes neither the operator list nor the holds list, and answers `operatorList: null`.
5. **A subject that costs more than the budget left** must stop the call before any write for that subject, never pass 40.

---

### Task 1: The engine

**Files:**
- Create: `shared/db-utils/src/replay-engine.ts` (exported as `@shared/db-utils/replay-engine` through the package's `exports`, as `deletion-replay` is)
- Test: `shared/db-utils/tests/replay-engine.test.ts`

**Interfaces:**
- Consumes (from `shared/db-utils/src/deletion-replay.ts`, unchanged): `readReplayWindow`, `groupSubjects`, `subjectsFrom`, `emptyReplayCounts`, `updateOperatorList`, `operatorListKey`, `ReplaySubject`, `ReadRecord`, `ReplayCursor`, `ReplayCounts`, `ReplayOutcome`, `OperatorEntry`, `ReplayWindowTooLarge`, `ReplayStoreError`, `DeletionRecordBucket`.
- Produces:

```ts
export interface UnreadableEntry { readonly key: string; readonly kind: string; readonly at: number }

/** One record the product evaluated. */
export interface Evaluated<K extends string> {
  readonly key: string;
  readonly kind: K;
  readonly outcome: ReplayOutcome;
  /** Fixed token; required for refused and needs_operator. */
  readonly reason?: string;
}

export interface SubjectRun<K extends string> {
  readonly evaluated: ReadonlyArray<Evaluated<K>>;
  readonly spent: number;
  /** Key of the first record not evaluated; null when the subject finished. */
  readonly stoppedAt: ReplayCursor | null;
}

export interface ReplayProduct<R extends DeletionRecord, K extends string, Ctx, E, Q> {
  readonly kinds: ReadonlyArray<K>;
  readonly isRecord: (record: DeletionRecord) => record is R;
  readonly subjectOf: (record: R) => string;
  readonly budget: number;
  /** Called per unreadable record (first call) and per evaluated record. */
  readonly metric: (kind: string, outcome: ReplayOutcome | "unreadable", dryRun: boolean) => void;
  /** Built once per call from the unreadable records and the subjects left (osn: holdBefore and, on a dry run, every account read in one statement). */
  readonly context: (input: { unreadable: ReadonlyArray<UnreadableEntry>; pending: ReadonlyArray<{ subject: ReplaySubject<R>; fromIndex: number }>; dryRun: boolean }) => Effect.Effect<Ctx, E, Q>;
  readonly apply: (input: { subject: ReplaySubject<R>; fromIndex: number; dryRun: boolean; budgetLeft: number; ctx: Ctx }) => Effect.Effect<SubjectRun<K>, E, Q>;
}

export class ReplayWindowChanged extends Data.TaggedError("ReplayWindowChanged")<{}> {}

export interface ReplayCallInput {
  readonly bucket: DeletionRecordBucket;
  readonly sinceMs: number;
  readonly untilMs: number;
  readonly run: number;
  readonly dryRun: boolean;
  readonly cursor: ReplayCursor | null;
}

export interface ReplayCallResult<K extends string> {
  readonly done: boolean;
  readonly cursor: ReplayCursor | null;
  readonly records: number;
  readonly unreadable: number;
  readonly counts: ReplayCounts<K>;
  readonly operatorList: number | "not_written" | null;
}

export const runReplayCall: <R extends DeletionRecord, K extends string, Ctx, E, Q>(
  product: ReplayProduct<R, K, Ctx, E, Q>,
  input: ReplayCallInput,
) => Effect.Effect<ReplayCallResult<K>, E | ReplayWindowTooLarge | ReplayStoreError | ReplayWindowChanged, Q>;

/** Shared route bounds; null when the inputs pass. */
export const checkReplayInputs: (input: { since: number; restoredAt: number; cursor: string | undefined; nowMs: number }) =>
  | { readonly ok: true; readonly cursor: ReplayCursor | null }
  | { readonly ok: false; readonly error: "bad_restore_point" | "bad_restored_at" | "bad_cursor" };
```

`ReplayWindowChanged` moves here from osn (osn's `ReplayWindowChanged`) and replaces zap's `ZapReplayWindowChanged`; each route's `catchTag` follows the tag. If a route maps the tag to its answer body, the body stays `{ error: "window_changed" }`.

Loop rules (reproduce osn's and zap's; where this list and their code differ, their code wins): the engine evaluates subjects in order, passing `budget - spent` as `budgetLeft`; after each `apply`, adds `spent`, records each evaluated record (count, metric, operator entry when `refused` or `needs_operator`, with `subject` = the subject id); stops the call when `stoppedAt` is non-null. A product that cannot afford even its first step returns `{ evaluated: [], spent: 0, stoppedAt: <the record at fromIndex> }`. Unreadable records go on the operator list (reason `unreadable`, `subject: null`) and to `metric(kind, "unreadable")` on the first call only. On a live call the engine updates the run's list (`fresh: cursor === null`) and logs `deletion replay operator list not written` when it was not; on a dry run it writes nothing and answers `operatorList: null`.

- [ ] **Step 1: Write the failing tests** in `shared/db-utils/tests/replay-engine.test.ts`, with a fake product over `memoryDeletionRecordBucket` and records built with the existing helpers in `tests/deletion-replay.test.ts`:
  - `stops mid-subject at the key apply returns and resumes there` — product with budget 3, cost 1 a record; subject A has 5 records; first call answers `done: false`, `cursor` = A's 4th key, counts 3 applied; second call with that cursor applies 2 and answers `done: true`.
  - `lists unreadable records on the first call only` — one body not JSON; first call `unreadable: 1` and its key on the operator list with reason `unreadable`; second call `unreadable: 0`, list unchanged for that key.
  - `a dry run writes no list` — `operatorList: null`; the bucket holds no `operator/` key.
  - `a cursor no subject holds fails ReplayWindowChanged`.
  - `refused and needs_operator outcomes reach the operator list with their reason and subject`.
  - `checkReplayInputs` — `since > now` → `bad_restore_point`; `since < now - REPLAY_MAX_AGE_MS` → `bad_restore_point`; `restoredAt <= since` → `bad_restored_at`; `restoredAt > now` → `bad_restored_at`; a cursor `"x"` → `bad_cursor`; valid → `{ ok: true, cursor: null }`.
- [ ] **Step 2:** `bun run --cwd shared/db-utils test` (or `test:run` where defined) — the new file fails: module not found.
- [ ] **Step 3:** Implement `shared/db-utils/src/replay-engine.ts` with the interfaces above; add its `exports` entry.
- [ ] **Step 4:** Same command; all pass, and `tests/deletion-replay.test.ts` still passes.
- [ ] **Step 5:** Commit `refactor(db-utils): add the shared deletion-replay call engine`.

### Task 2: zap onto the engine

**Files:**
- Modify: `zap/api/src/services/deletionReplay.ts` (`replayZapRecords` becomes a `ReplayProduct` plus a call to `runReplayCall`; `ZAP_REPLAY_KINDS`, `ZAP_REPLAY_STATEMENT_BUDGET`, `ZAP_REPLAY_STEP_COST`, `ZapReplayDbError` stay exported)
- Modify: `zap/api/src/routes/deletionReplay.ts` (bounds through `checkReplayInputs`; `catchTag("ReplayWindowChanged", …)`)
- Test: `zap/api/tests/routes/deletionReplay.test.ts` — imports only, if any

**Interfaces:**
- Consumes: Task 1's `runReplayCall`, `ReplayProduct`, `checkReplayInputs`, `ReplayWindowChanged`.
- Produces: `replayZapRecords(input: ZapReplayInput): Effect<ZapReplayResult, ReplayWindowTooLarge | ReplayStoreError | ReplayWindowChanged | ZapReplayDbError, Db>` — same result shape as today.

zap's `apply`: on a dry run, `applied` = account not in the `context`'s erased set (one `erasedBefore` read for all pending accounts); live, stop when `ZAP_REPLAY_STEP_COST.live > budgetLeft`, else `purgeAccount` and spend `erasedBefore` or `live`. The newest record of the subject counts `applied` when applied, every other `unchanged`, as today.

- [ ] **Step 1:** Rewrite as above.
- [ ] **Step 2:** `bun run --cwd zap/api test:run` (or `test`) — every existing test passes with no assertion edited; `bun run --cwd zap/api typecheck`.
- [ ] **Step 3:** Commit `refactor(zap-api): run the deletion replay on the shared engine`.

### Task 3: osn onto the engine

**Files:**
- Modify: `osn/api/src/services/deletion-replay.ts` (`replayOsnRecords` keeps its signature and result; the subject loop becomes a `ReplayProduct`; `REPLAY_STATEMENT_BUDGET`, `REPLAY_STEP_COST`, `REPLAY_RELEASE_MAX`, `REPLAY_LOG_RETENTION_MS`, `stepsOf`, `releaseOsnHolds`, `SweepsNotStopped`, `OsnReplayDbError` stay exported where RP8 and tests read them; `ReplayWindowChanged` is re-exported from the engine if tests import it from here)
- Modify: `osn/api/src/routes/deletion-replay.ts` (bounds through `checkReplayInputs`, keeping its own extra inputs and refusals in today's order)
- Test: the five files named in Global Constraints — imports only, if any

**Interfaces:**
- Consumes: Task 1.
- Produces: `replayOsnRecords(input: OsnReplayInput)` — unchanged type and result.

The wrapper keeps today's order: read the sweep stop (live call without it fails `SweepsNotStopped`); place holds (every live call; a dry run's first call counts them); write the holds list on a live first call; `runReplayCall`; on a live call that finished, write the holds list again; answer `holdsPlaced`, `held`, `holdsList`, `sweepsStopped` beside the engine's fields; span `osn.deletion_replay.call` with `dry_run`.

osn's `context`: `holdBefore` from `holdRequestsBefore` and the unreadable `account_deletion_withdrawn` entries' `at`, and on a dry run every pending account read in one statement. osn's `apply`, live: the subject-entry check (`state + account_deletion_requested` cost against `budgetLeft`, else stop at `steps[fromIndex]`), the per-step decide/cost/stop, holding a job, `perform`, and the `raced` re-read, all as in lines 649–702 today. On a dry run: decide every step from the context's states, spend 0.

- [ ] **Step 1:** Rewrite as above.
- [ ] **Step 2:** `bun run --cwd osn/api test:run`; `bun run test:d1` filtered to osn's two replay D1 files if the runner allows, else the whole tier; `bun run --cwd osn/api typecheck` — every existing assertion passes unedited.
- [ ] **Step 3:** `bun run test:scripts` — RP8 and the operator script's tests pass.
- [ ] **Step 4:** Commit `refactor(osn-api): run the deletion replay on the shared engine`.

### Task 4: Docs and changesets

**Files:**
- Modify: `wiki/compliance/backup-dr.md` §Runbook: replay the deletion records — one sentence naming `shared/db-utils/src/replay-engine.ts` as the loop both replays run (invoke `write-wiki` first).
- Modify: `shared/db-utils/src/deletion-replay.ts` header comment — names the engine module beside it.
- Create: changesets for `@shared/db-utils` (minor: new export), `@osn/api` and `@zap/api` (patch).

- [ ] **Step 1:** Edit; `bun run changeset` for each.
- [ ] **Step 2:** `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh` passes; `bun run lint`; `bun run fmt` clean.
- [ ] **Step 3:** Commit `docs: name the shared deletion-replay engine`.

Then `prep-pr`.
