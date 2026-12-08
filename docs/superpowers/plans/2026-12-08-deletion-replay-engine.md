# Deletion-replay engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lift the replay call loop that osn-api and zap-api each carry into one engine in `@shared/db-utils`, and move both onto it with no change in behaviour, so cire-api's replay (phase 2) can be built on it.

**Architecture:** A product describes itself to the engine: its record kinds, subject key, budget, metric, a per-call `context` read, a per-subject `apply` that gets the budget left and may stop mid-subject, and optional `before` / `after` hooks that run where osn runs its sweep stop, holds and holds list today. The engine reads the window, groups subjects, resumes at the cursor, lists unreadable records on the first call, runs the subjects, counts, and updates the run's operator list. osn's sweep stop, holds and holds list become its `before` and `after` hooks, in today's order, so cire's phase 2 uses the same hooks instead of copying a wrapper (spec §The engine, product hooks). Routes stay per product; they share only a window-bounds check.

**Tech Stack:** TypeScript, Effect v4, Drizzle, Vitest as each package runs today, `bun:sqlite`, Miniflare D1/R2 (`bun test tests/d1/` in `osn/api`).

**Spec:** `docs/superpowers/specs/2026-12-08-cire-deletion-replay-design.md` (approved by the owner 2026-12-08). Rules: `wiki/compliance/backup-dr.md` §Deletion records outside the databases.

Branch: `refactor/deletion-replay-engine`, from `origin/main`. PR body carries `Part of englishstreetventures/osn#2541` (not `Closes`). Changesets: `@shared/db-utils`, `@osn/api`, `@zap/api` (exact names from each `package.json`), written as `.changeset/*.md` files by hand (`bun run changeset` asks questions).

stress-plan: round 1 run 2026-12-08 on `origin/main` a58285664, 13 findings — `docs/superpowers/plans/PLAN-REVIEW-deletion-replay-engine.md`; how each closed is in §Stress-plan findings at the end.

## Global Constraints

- **No behaviour change for osn or zap.** Every existing assertion in these files passes with no edit to what it asserts (imports may change): `shared/db-utils/tests/deletion-replay.test.ts`, `osn/api/tests/routes/deletion-replay.test.ts`, `zap/api/tests/routes/deletionReplay.test.ts`, `osn/api/tests/d1/deletion-replay-entry.test.ts`, `osn/api/tests/d1/deletion-job-replay-hold.test.ts` (migration triggers only; it must still pass but guards nothing in the loop), `scripts/tests/production-operator.test.ts`.
- **RP8** (`scripts/tests/production-operator.test.ts:~2290-2350`) reads, and so these stay as they are: the literals `REPLAY_LOOKBACK_MS`, `REPLAY_MAX_AGE_MS`, `REPLAY_OUTCOMES`, `REPLAY_CURSOR_PATTERN` in `shared/db-utils/src/deletion-replay.ts`; `OSN_REPLAY_KINDS = [ … ]` and `export const REPLAY_RELEASE_MAX = 200;` in `osn/api/src/services/deletion-replay.ts`; `ZAP_REPLAY_KINDS = [ … ]` in `zap/api/src/services/deletionReplay.ts` (a top-level array literal; the product object refers to it by name, never inlines it); the `prefix:` and `.post("…")` and every `error: "…"` / `badRequest(set, "…")` token in both route files; the secret names in `osn/api/src/build-deps.ts` and zap's route; the bucket rows in `wiki/compliance/backup-dr.md`. RP8 gains one input and no assertion: `shared/db-utils/src/replay-engine.ts` joins its route-token scan (Task 1), because the window-bounds tokens move there.
- The engine imports no HTTP or schema library (no Elysia, no TypeBox); Workers-safe, no `node:*`. It opens no span of its own: `Effect.annotateCurrentSpan({ records })` lands on the product's span (`osn.deletion_replay.call`, `zap.deletion_replay.call`), which each product keeps.
- Counts only in any answer, log, span or metric; ids only in operator lists in the product's bucket.
- osn's per-call statement budget stays `REPLAY_STATEMENT_BUDGET = 40`; zap's `ZAP_REPLAY_STATEMENT_BUDGET = 40`.
- Tests live in `tests/` at the package root. No test helpers in `src/` (the existing `memoryDeletionRecordBucket` stays where it is; it also serves the Bun dev server).
- No agent runs anything against production. Never `--no-verify`; never a bare `bun install`.
- Complexity tier: full (touches a destructive, operator-gated path).

## Review Focus

1. **A cursor that lands mid-subject** (osn: a step inside an account). The engine must resume at that record, not the subject's first; osn's route tests that page a run pin it (`osn/api/tests/routes/deletion-replay.test.ts:~850`).
2. **A window too large** (`ReplayWindowTooLarge`) or a listing that fails on a live osn call must still leave holds placed and the holds list written: `before` runs before the window read. Pinned by `osn/api/tests/routes/deletion-replay.test.ts:~1485-1514` (`window_too_large`) and `:~1372-1392` (503 listing).
3. **Unreadable records on a later call** are not listed or counted again (`unreadable: 0` after the first call) — **but `context` still gets every unreadable record in the window on every call**: osn's `holdBefore` reads unreadable `account_deletion_withdrawn` entries on each call (`osn/api/src/services/deletion-replay.ts:602-607`). Pinned by the new two-call osn route test (Task 3).
4. **A dry run** writes neither the operator list nor the holds list, and answers `operatorList: null`.
5. **The budget is never passed.** A step the call cannot afford is not started; the call stops with the cursor at that step's record. osn may stop part way through an account after its earlier steps wrote (`:671-675`); zap stops before any write for an account (`zap/api/src/services/deletionReplay.ts:167-169`). Both stay as they are.
6. **A step's metric is emitted when the step is decided**, not after its subject returns, so a `perform` that fails mid-subject leaves the earlier steps' metrics out, as today (`osn/api/src/services/deletion-replay.ts:624-632`, `:682`, `:687`).

---

### Task 1: The engine

**Files:**
- Create: `shared/db-utils/src/replay-engine.ts` (exported as `@shared/db-utils/replay-engine` through the package's `exports`, beside `./deletion-replay`)
- Modify: `scripts/tests/production-operator.test.ts` RP8 — add `shared/db-utils/src/replay-engine.ts` to the files whose `error: "…"` tokens are checked against `REPLAY_ERRORS` (a second loop or list entry; no assertion changes).
- Test: `shared/db-utils/tests/replay-engine.test.ts` — only the case no route test can reach (below).

**Interfaces:**
- Consumes (from `shared/db-utils/src/deletion-replay.ts`, unchanged): `readReplayWindow`, `groupSubjects`, `subjectsFrom`, `emptyReplayCounts`, `updateOperatorList`, `operatorListKey`, `ReplaySubject`, `ReadRecord`, `ReplayCursor`, `ReplayCounts`, `ReplayOutcome`, `OperatorEntry`, `ReplayWindowTooLarge`, `ReplayStoreError`, `DeletionRecordBucket`, `REPLAY_MAX_AGE_MS`.
- Produces (the builder may adjust names; the semantics below are the contract):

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

export interface SubjectRun {
  readonly spent: number;
  /** Key of the first record not evaluated; null when the subject finished. */
  readonly stoppedAt: ReplayCursor | null;
}

export interface ApplyInput<R, K extends string, Ctx> {
  readonly subject: ReplaySubject<R>;
  readonly fromIndex: number;
  readonly dryRun: boolean;
  readonly budgetLeft: number;
  readonly ctx: Ctx;
  /** Counts the record, emits its metric, and lists it for the operator when refused or needs_operator — at once, so a later failure in the same subject keeps the metrics already emitted. */
  readonly record: (evaluated: Evaluated<K>) => void;
  /** An operator entry that is not one record's outcome (cire: a wedding a seat removal would leave ownerless). */
  readonly toOperator: (entry: OperatorEntry) => void;
}

export interface ReplayProduct<R extends DeletionRecord, K extends string, Ctx, B, A, E, Q> {
  readonly kinds: ReadonlyArray<K>;
  readonly isRecord: (record: DeletionRecord) => record is R;
  readonly subjectOf: (record: R) => string;
  /** The `subject` written on an operator entry for this subject; defaults to the subject key. cire's keys carry a family prefix it strips here. */
  readonly operatorSubject?: (subjectKey: string) => string | null;
  readonly budget: number;
  /** Called per unreadable record (first call) and per recorded record. */
  readonly metric: (kind: string, outcome: ReplayOutcome | "unreadable", dryRun: boolean) => void;
  /** Runs on every call before the window is read; may fail (osn: SweepsNotStopped). osn: read the sweep stop, place holds (live calls; a dry run's first call counts them), write the holds list on a live first call. */
  readonly before?: (input: { firstCall: boolean; dryRun: boolean }) => Effect.Effect<B, E, Q>;
  /** Runs on a live call after the operator list update. osn: on the call that finished the run, write the holds list again. */
  readonly after?: (input: { before: B; firstCall: boolean; finished: boolean }) => Effect.Effect<A, E, Q>;
  /** Built once per call, on every call, from EVERY unreadable record in the window (not only on the first call) and the subjects left. osn: holdBefore, and on a dry run every pending account in one statement. zap: on a dry run the erased set in one statement. */
  readonly context: (input: { unreadable: ReadonlyArray<UnreadableEntry>; pending: ReadonlyArray<{ subject: ReplaySubject<R>; fromIndex: number }>; dryRun: boolean }) => Effect.Effect<Ctx, E, Q>;
  readonly apply: (input: ApplyInput<R, K, Ctx>) => Effect.Effect<SubjectRun, E, Q>;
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

export interface ReplayCallResult<K extends string, B, A> {
  readonly done: boolean;
  readonly cursor: ReplayCursor | null;
  readonly records: number;
  readonly unreadable: number;
  readonly counts: ReplayCounts<K>;
  readonly operatorList: number | "not_written" | null;
  readonly before: B;            // undefined when the product has no hook
  readonly after: A | null;      // null on a dry run or with no hook
}

export const runReplayCall: <R extends DeletionRecord, K extends string, Ctx, B, A, E, Q>(
  product: ReplayProduct<R, K, Ctx, B, A, E, Q>,
  input: ReplayCallInput,
) => Effect.Effect<ReplayCallResult<K, B, A>, E | ReplayWindowTooLarge | ReplayStoreError | ReplayWindowChanged, Q>;

/** Shared window bounds; null when they pass, else the refusal token. */
export const checkReplayWindow: (input: { since: number; restoredAt: number; nowMs: number }) =>
  | null
  | { readonly error: "bad_restore_point" }
  | { readonly error: "bad_restored_at" };
```

`checkReplayWindow` writes its tokens as `error: "bad_restore_point"` / `error: "bad_restored_at"` literals so RP8's `error: "…"` scan reads them. Cursor decoding stays with the existing `decodeReplayCursor`, and each route keeps its own `badRequest(set, "bad_cursor")` and, in osn, `bad_hold_requests_before` — so osn refuses in today's order: `bad_restore_point`, `bad_restored_at`, `bad_hold_requests_before`, `bad_cursor` (`osn/api/src/routes/deletion-replay.ts:97-111`).

`ReplayWindowChanged` moves here from osn and replaces zap's `ZapReplayWindowChanged`; each route's `catchTag` follows the tag, and each answer body stays `{ error: "window_changed" }` (zap route `:101-102`; tests assert the body only).

Loop rules (reproduce osn's and zap's; where this list and their code differ, their code wins):
1. `before` (if any) runs first, on every call, dry or live; its failure fails the call.
2. Read the window; `annotateCurrentSpan({ records })`; split readable records of the product's kinds from unreadable ones; group by `subjectOf`; resume at the cursor (`subjectsFrom`; `null` → `ReplayWindowChanged`).
3. First call (`cursor === null`) only: each unreadable record goes on the operator list (reason `unreadable`, `subject: null`) and to `metric(kind, "unreadable")`; the answer's `unreadable` is their number, else `0`.
4. `context` gets every unreadable record, on every call.
5. Subjects run in order with `budgetLeft = budget - spent`. `record` counts, emits the metric and, for `refused` / `needs_operator`, adds an operator entry with `subject = operatorSubject?.(key) ?? key`; it also adds the key to the evaluated list `updateOperatorList` takes. After each `apply`, add `spent`; stop the call when `stoppedAt` is non-null.
6. A product that cannot afford even its first step returns `{ spent: 0, stoppedAt: <the record at fromIndex> }` having recorded nothing. **If a call ends having recorded no record and spent nothing while subjects were pending, the engine dies** (`Effect.die`, a message naming no ids): a product that can never make progress would otherwise loop the operator script to `REPLAY_MAX_CALLS` (`scripts/production-operator.ts:1519`). osn and zap cannot reach it (their costliest first step, 12 and 8 statements, fits 40), so no answer of theirs changes.
7. Live call: `updateOperatorList(bucket, operatorListKey(sinceMs, run), { fresh: cursor === null, evaluated, entries })`; log `deletion replay operator list not written` when not written; then `after` with `finished = stoppedAt === null`. Dry run: no list write, no `after`, `operatorList: null`.

**Failure modes, listed before the test (AGENTS.md §What to test).** Each is caught by an existing route test (osn `:850` mid-subject resume, zap `:226` unreadable once, zap `:192` / osn `:1106` dry run no list, osn `:1216` / zap `:265` window changed, osn `:680` / `:730` refused and needs_operator, osn `:1516` / zap `:313` bounds refusals, osn `:1485-1514` holds before window) or by Task 3's new two-call test (unreadable withdrawals reach `context` on a later call), except one: a product that makes no progress. That one gets the only engine test.

- [ ] **Step 1: Write the failing test** in `shared/db-utils/tests/replay-engine.test.ts`: `dies when a call records nothing and spends nothing` — a fake product whose `apply` always returns `{ spent: 0, stoppedAt: <first key> }`, over `memoryDeletionRecordBucket` with one readable record (build the record inline or copy the few lines it needs; `erased` / `withRecords` in `tests/deletion-replay.test.ts` are file-local and importing that file would run its suite). Assert the call dies (`Effect.exit` → `Exit.isFailure` with a `Die` cause).
- [ ] **Step 2:** `bun run --cwd shared/db-utils test:run` — the new file fails: module not found.
- [ ] **Step 3:** Implement `shared/db-utils/src/replay-engine.ts`; add its `exports` entry; add it to RP8's token scan.
- [ ] **Step 4:** `bun run --cwd shared/db-utils test:run` and `bun run --cwd shared/db-utils typecheck` pass, `tests/deletion-replay.test.ts` included; `bun run test:scripts` passes (RP8 with the new input).
- [ ] **Step 5:** Commit `refactor(db-utils): add the shared deletion-replay call engine`.

### Task 2: zap onto the engine

**Files:**
- Modify: `zap/api/src/services/deletionReplay.ts` (`replayZapRecords` becomes a `ReplayProduct` plus a call to `runReplayCall` inside the existing `zap.deletion_replay.call` span; `ZAP_REPLAY_KINDS` stays a top-level array literal; `ZAP_REPLAY_STATEMENT_BUDGET`, `ZAP_REPLAY_STEP_COST`, `ZapReplayDbError` stay exported)
- Modify: `zap/api/src/routes/deletionReplay.ts` (window bounds through `checkReplayWindow` — the same 400 body with its token; `catchTag("ReplayWindowChanged", …)`)
- Test: `zap/api/tests/routes/deletionReplay.test.ts` — imports only, if any

zap has no `before` / `after`. Its `context`: on a dry run, one `erasedBefore` read for every pending account; live, nothing. Its `metric` drops the kind (`metricDeletionReplayRecord(outcome, dryRun)`), as today. Its `apply`: on a dry run, `applied` = account not in the erased set; live, stop when `ZAP_REPLAY_STEP_COST.live > budgetLeft` (before any write), else `purgeAccount` and spend `erasedBefore` or `live`. The newest record of the subject records `applied` when applied, every other `unchanged`, as today (`:183-189`).

- [ ] **Step 1:** Rewrite as above.
- [ ] **Step 2:** `bun run --cwd zap/api test:run` — every existing test passes with no assertion edited; `bun run --cwd zap/api typecheck`; `bun run test:scripts` (RP8 reads zap's kinds and route).
- [ ] **Step 3:** Commit `refactor(zap-api): run the deletion replay on the shared engine`.

### Task 3: osn onto the engine

**Files:**
- Modify: `osn/api/src/services/deletion-replay.ts` (`replayOsnRecords` keeps its signature and result; the subject loop becomes a `ReplayProduct`; `OSN_REPLAY_KINDS` stays a top-level array literal; `REPLAY_STATEMENT_BUDGET`, `REPLAY_STEP_COST`, `REPLAY_RELEASE_MAX`, `REPLAY_LOG_RETENTION_MS`, `releaseOsnHolds`, `SweepsNotStopped` stay exported; `stepsOf` and `OsnReplayDbError` may stay; `ReplayWindowChanged` is re-exported from the engine if anything imports it from here)
- Modify: `osn/api/src/routes/deletion-replay.ts` (window bounds through `checkReplayWindow`; its own `bad_hold_requests_before` and `bad_cursor` after, in today's order)
- Test: `osn/api/tests/routes/deletion-replay.test.ts` — imports only for existing cases, plus one new case (below)

osn's `before`: read the sweep stop (live call without it fails `SweepsNotStopped`); place holds on every live call and count them on a dry run's first call (`metricDeletionReplayHolds("placed", …)` when > 0); on a live first call read the holds and write the holds list (log `deletion replay holds list not written` when not). It returns `{ stop, holdsPlaced, held, holdsList }`. osn's `after`: when `finished`, read the holds and write the list again; returns `{ held, holdsList }`. `replayOsnRecords` maps the engine's result to today's `OsnReplayResult` (`holdsPlaced`, `held`, `holdsList`, `sweepsStopped` from `before` and `after`, `after` winning for `held` / `holdsList` when it wrote), inside the existing `osn.deletion_replay.call` span.

osn's `context`: `holdBefore` from `holdRequestsBefore` and every unreadable `account_deletion_withdrawn` entry's `at` (`:602-607`), and on a dry run every pending account read in one statement. osn's `apply`, live: the subject-entry check (`state + account_deletion_requested` cost against `budgetLeft`, else stop at `steps[fromIndex]`), the per-step decide / cost / stop, holding a job, `perform`, and the `raced` re-read, all as in lines 649–702 today, calling `record` as each step is decided (where `count` is called today). On a dry run: decide every step from the context's states, spend 0.

- [ ] **Step 1: Write the new test first**, in `osn/api/tests/routes/deletion-replay.test.ts`: `an unreadable withdrawal holds back a request on a later call` — two accounts; a window with an unreadable record whose key says `account_deletion_withdrawn` at time T, and enough steps before account B's `account_deletion_requested` (at a time before T) that the first live call stops before B; the second call, with the first's cursor, must not schedule B's request (it is handled as today's single-call case handles it, `:680-712`), and the bystander account is untouched. Run it on `origin/main`'s code first (it passes there — today's code computes `holdBefore` on every call); after the rewrite, check it is a guard by passing `[]` to `context` on a later call once, watching it fail, and reverting.
- [ ] **Step 2:** Rewrite as above.
- [ ] **Step 3:** `bun run --cwd osn/api test:run`; `bun run --cwd osn/api test:d1` (osn's whole D1 tier, `bun test tests/d1/`; `deletion-replay-entry.test.ts` is the one that runs the replay); `bun run --cwd osn/api typecheck` — every existing assertion passes unedited.
- [ ] **Step 4:** `bun run test:scripts` — RP8 and the operator script's tests pass.
- [ ] **Step 5:** Commit `refactor(osn-api): run the deletion replay on the shared engine`.

### Task 4: Docs and changesets

**Files:**
- Modify: `wiki/compliance/backup-dr.md` §Runbook: replay the deletion records — one sentence naming `shared/db-utils/src/replay-engine.ts` as the loop both replays run (invoke `write-wiki` first; keep the bucket table rows RP8 reads).
- Modify: `wiki/shared/free-tier-limits.md` (~line 364, the "Read from the code" line under the replay paragraph) — add `shared/db-utils/src/replay-engine.ts` to the files it was read from. `wiki/osn/account-deletion.md:~287` names test files only and stays.
- Modify: `shared/db-utils/src/deletion-replay.ts` header comment — names the engine module beside it.
- Create: `.changeset/*.md` for `@shared/db-utils` (minor: new export), `@osn/api` and `@zap/api` (patch).

- [ ] **Step 1:** Edit.
- [ ] **Step 2:** `bash scripts/validate-changesets.sh` and `bunx --bun changeset status` pass; `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh` prints `required` and each changed workspace has a changeset; `bun run lint`; `bun run fmt`, then `git status --porcelain` shows nothing it rewrote uncommitted.
- [ ] **Step 3:** Commit `docs: name the shared deletion-replay engine`.

Then `prep-pr`.

---

## Stress-plan findings

Round 1 (`PLAN-REVIEW-deletion-replay-engine.md`), all closed; none rejected, none escalated.

1. Fixed: `context` gets every unreadable record on every call (interface doc, loop rule 4, Review Focus 3); Task 3 Step 1 adds a two-call osn route test, seen to fail with `[]`.
2. Fixed: Review Focus 2 names the route tests; the D1 hold file stays in the constraint list as must-pass, marked as guarding nothing in the loop.
3. Fixed: `checkReplayWindow` writes `error: "…"` literals and joins RP8's token scan (Task 1); RP8's full input list is in Global Constraints.
4. Fixed in 7a: `toOperator` for entries beyond one per record; `operatorSubject` for prefixed subject keys; a no-progress call dies (loop rule 6), with the one engine test. The rest — a cire account whose stages re-run on every call and together cost more than 40 — is a 7b design matter, written into the 7b plan's Global Constraints: each finished stage must be skippable for at most one statement, and the plan must show a worst-case account finishes in a bounded number of calls.
5. Fixed: Task 3 runs `bun run --cwd osn/api test:d1`.
6. Fixed: Task 1 runs `test:run` and `typecheck`; the test builds its own record instead of importing file-local helpers.
7. Fixed: engine tests cut to the one case no route test reaches; failure modes listed in Task 1.
8. Fixed: Task 4 Step 2 names `validate-changesets.sh` and `changeset status`; changesets written by hand; `fmt` then `git status`.
9. Fixed: `OSN_REPLAY_KINDS` added; both kinds stay top-level literals; `stepsOf`, `OsnReplayDbError`, `ZAP_REPLAY_STEP_COST` "may stay" (no outside importer).
10. Fixed: engine opens no span (constraint); both span names named; `record` emits each metric at once (Review Focus 6).
11. Fixed: `checkReplayWindow` covers only `since` / `restoredAt`; routes keep `bad_hold_requests_before` and `bad_cursor` in today's order; doc comment matches the return type.
12. Fixed: Review Focus 5 reworded to "a step it cannot afford is not started", with osn's and zap's differing stop points.
13. Fixed: holds, holds list and sweep stop become the engine's `before` / `after` hooks, as the spec says; `wiki/shared/free-tier-limits.md` added to Task 4.
