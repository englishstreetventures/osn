# Deletion-replay engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lift the replay call loop that osn-api and zap-api each carry into one engine in `@shared/db-utils`, and move both onto it with no change in behaviour, so cire-api's replay (phase 2) can be built on it.

**Architecture:** A product describes itself to the engine: its record kinds, subject key, budget, metric, a per-call `context` read, a per-subject `apply` that gets the budget left and may stop mid-subject, and optional `before` / `after` hooks that run where osn runs its sweep stop, holds and holds list today. The engine reads the window, groups subjects, resumes at the cursor, lists unreadable records on the first call, runs the subjects, counts, and updates the run's operator list. osn's sweep stop, holds and holds list become its `before` and `after` hooks, in today's order, so cire's phase 2 uses the same hooks instead of copying a wrapper (spec §The engine, product hooks). Routes stay per product; they share only a window-bounds check.

**Tech Stack:** TypeScript, Effect v4, Drizzle, Vitest as each package runs today, `bun:sqlite`, Miniflare D1/R2 (`bun test tests/d1/` in `osn/api`).

**Spec:** `docs/superpowers/specs/2026-12-08-cire-deletion-replay-design.md` (approved by the owner 2026-12-08). Rules: `wiki/compliance/backup-dr.md` §Deletion records outside the databases.

Branch: `refactor/deletion-replay-engine`, from `origin/main`. PR body carries `Part of englishstreetventures/osn#2541` (not `Closes`). Changesets: `@shared/db-utils`, `@osn/api`, `@zap/api` (exact names from each `package.json`), written as `.changeset/*.md` files by hand (`bun run changeset` asks questions).

stress-plan: round 1 and round 2 run 2026-12-08 on `origin/main` a58285664, 13 + 10 findings — `docs/superpowers/plans/PLAN-REVIEW-deletion-replay-engine.md`; how each closed is in §Stress-plan findings at the end.

## Global Constraints

- **No behaviour change for osn or zap.** Every existing assertion in these files passes with no edit to what it asserts (imports may change): `shared/db-utils/tests/deletion-replay.test.ts`, `osn/api/tests/routes/deletion-replay.test.ts`, `zap/api/tests/routes/deletionReplay.test.ts`, `osn/api/tests/d1/deletion-replay-entry.test.ts`, `osn/api/tests/d1/deletion-job-replay-hold.test.ts` (migration triggers only; it must still pass but guards nothing in the loop), `scripts/tests/production-operator.test.ts`.
- **RP8** (`scripts/tests/production-operator.test.ts:~2290-2350`) reads, and so these stay as they are: the literals `REPLAY_LOOKBACK_MS`, `REPLAY_MAX_AGE_MS`, `REPLAY_OUTCOMES`, `REPLAY_CURSOR_PATTERN` in `shared/db-utils/src/deletion-replay.ts`; `OSN_REPLAY_KINDS = [ … ]` and `export const REPLAY_RELEASE_MAX = 200;` in `osn/api/src/services/deletion-replay.ts`; `ZAP_REPLAY_KINDS = [ … ]` in `zap/api/src/services/deletionReplay.ts` (a top-level array literal; the product object refers to it by name, never inlines it); the `prefix:` and `.post("…")` and every `error: "…"` / `badRequest(set, "…")` token in both route files; the secret names in `osn/api/src/build-deps.ts` and zap's route; the bucket rows in `wiki/compliance/backup-dr.md`. RP8 is not edited: the routes keep their refusal tokens as literals (see `checkReplayWindow`).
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
- Test: `shared/db-utils/tests/replay-engine.test.ts` — only the cases no route test can reach (below).

**Interfaces:**
- Consumes (from `shared/db-utils/src/deletion-replay.ts`, unchanged): `readReplayWindow`, `groupSubjects`, `subjectsFrom`, `emptyReplayCounts`, `updateOperatorList`, `operatorListKey`, `ReplaySubject`, `ReadRecord`, `ReplayCursor`, `ReplayCounts`, `ReplayOutcome`, `OperatorEntry`, `ReplayWindowTooLarge`, `ReplayStoreError`, `DeletionRecordBucket`, `REPLAY_MAX_AGE_MS`.
- Produces (the builder may adjust names; the semantics below are the contract):

```ts
export interface UnreadableEntry { readonly key: string; readonly kind: string; readonly at: number }

/** One record the product evaluated. A refusal or an operator case always carries its fixed reason token (an entry without one fails the list schema on the next call, `shared/db-utils/src/deletion-replay.ts:332-343`). */
export type Evaluated<K extends string> =
  | { readonly key: string; readonly kind: K; readonly outcome: "applied" | "unchanged" }
  | { readonly key: string; readonly kind: K; readonly outcome: "refused" | "needs_operator"; readonly reason: string };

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
  /** An operator entry that is not one record's outcome (cire: a wedding a seat removal would leave ownerless); it counts as the call's progress (rule 6). Its `key` must be the key of a record of this subject: any other key kills the call (`Effect.die`, a message naming no ids) once `apply` returns, before rule 7. The engine adds that key to the evaluated list, so a later call that pushes the same entry replaces it instead of listing it twice (`updateOperatorList` drops kept entries by evaluated key, `deletion-replay.ts:399-402`); within one call it keeps one entry per key and kind, the last pushed. */
  readonly toOperator: (entry: OperatorEntry) => void;
}

export interface ReplayProduct<R extends DeletionRecord, K extends string, Ctx, B, A, E, Q> {
  readonly kinds: ReadonlyArray<K>;
  readonly isRecord: (record: DeletionRecord) => record is R;
  readonly subjectOf: (record: R) => string;
  /** The `subject` written on a record's operator entry, from the subject id (`ReplaySubject.id`, never a record key); with no hook, the subject id. cire's ids carry a family prefix it strips here. */
  readonly operatorSubject?: (subjectId: string) => string | null;
  readonly budget: number;
  /** Called per unreadable record (first call) and per recorded record. */
  readonly metric: (kind: string, outcome: ReplayOutcome | "unreadable", dryRun: boolean) => void;
  /** Runs on every call before the window is read; may fail (osn: SweepsNotStopped). osn: read the sweep stop, place holds (live calls; a dry run's first call counts them), write the holds list on a live first call. */
  readonly before?: (input: { firstCall: boolean; dryRun: boolean }) => Effect.Effect<B, E, Q>;
  /** Runs on a live call after the operator list update. osn: on the call that finished the run, write the holds list again and return its numbers; on any other call return null. */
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

/** Shared window bounds: which bound failed, or null when both pass. */
export const checkReplayWindow: (input: { since: number; restoredAt: number; nowMs: number }) =>
  null | "restore_point" | "restored_at";
```

Each route maps the answer to its own literal refusal — osn `badRequest(set, "bad_restore_point")` / `badRequest(set, "bad_restored_at")`, zap its `error: "bad_restore_point"` / `error: "bad_restored_at"` body — so RP8's token scan still reads every token in the route files and needs no edit, and each 400 body stays exactly `{ error }` (osn test `:1516-1531`, zap `:313`). Cursor decoding stays with the existing `decodeReplayCursor`, and each route keeps its own `badRequest(set, "bad_cursor")` and, in osn, `bad_hold_requests_before` — so osn refuses in today's order: `bad_restore_point`, `bad_restored_at`, `bad_hold_requests_before`, `bad_cursor` (`osn/api/src/routes/deletion-replay.ts:97-111`).

`ReplayWindowChanged` moves here from osn (nothing imports it from osn's service; the route matches the tag string, `osn/api/src/routes/deletion-replay.ts:139`, so no re-export) and replaces zap's `ZapReplayWindowChanged`; each route's `catchTag` follows the tag, and each answer body stays `{ error: "window_changed" }` (zap route `:101-102`; tests assert the body only).

Loop rules (reproduce osn's and zap's; where this list and their code differ, their code wins):
1. `before` (if any) runs first, on every call, dry or live; its failure fails the call.
2. Read the window; `annotateCurrentSpan({ records })`; split readable records of the product's kinds from unreadable ones; group by `subjectOf`; resume at the cursor (`subjectsFrom`; `null` → `ReplayWindowChanged`).
3. First call (`cursor === null`) only: each unreadable record goes on the operator list (reason `unreadable`, `subject: null`) and to `metric(kind, "unreadable")`; the answer's `unreadable` is their number, else `0`.
4. `context` gets every unreadable record, on every call.
5. Subjects run in order with `budgetLeft = budget - spent`. `record` counts, emits the metric and, for `refused` / `needs_operator`, adds an operator entry with `subject = product.operatorSubject ? product.operatorSubject(subject.id) : subject.id`; it also adds the record key to the evaluated list `updateOperatorList` takes. `toOperator` adds its entry and its key the same way, and dies after `apply` returns when the key is not one of `subject.records`' keys. The call's entries are kept one per key and kind, the last listed. After each `apply`, add `spent`; stop the call when `stoppedAt` is non-null.
6. A product that cannot afford even its first step returns `{ spent: 0, stoppedAt: <the record at fromIndex> }` having recorded nothing. **If a call ends having recorded no record, sent no `toOperator` entry and spent nothing while subjects were pending, the engine dies** (`Effect.die`, a message naming no ids), checked **before** rule 7, so a dying call writes no operator list and runs no `after`. This catches only a call that does nothing at all — a product bug that would otherwise loop the operator script to `REPLAY_MAX_CALLS` (`scripts/production-operator.ts:1519`); it does not catch a call that spends its budget redoing finished work, nor one that sends a `toOperator` entry and stops where it started, which the 7b plan's own constraint covers. osn and zap cannot reach it (osn's entry costs 12 and every entered subject records a step; zap's step costs 8; dry runs record every pending record), so no answer of theirs changes.
7. Live call: `updateOperatorList(bucket, operatorListKey(sinceMs, run), { fresh: cursor === null, evaluated, entries })`; log `deletion replay operator list not written` when not written; then `after` with `finished = stoppedAt === null`. Dry run: no list write, no `after`, `operatorList: null`.

**Failure modes, listed before the test (AGENTS.md §What to test).** Each is caught by an existing route test (osn `:850` mid-subject resume, zap `:226` unreadable once, zap `:192` / osn `:1106` dry run no list, osn `:1216` / zap `:265` window changed, osn `:680` / `:730` refused and needs_operator, osn `:1516` / zap `:313` bounds refusals, osn `:1485-1514` holds before window) or by Task 3's new two-call test (unreadable withdrawals reach `context` on a later call), except the ones neither osn nor zap can reach, which get the engine tests: a product that makes no progress; a call whose only progress is a `toOperator` entry; a `toOperator` key of another subject's record; one entry sent twice in a call and again on a later call of the run.

- [ ] **Step 1: Write the failing test** in `shared/db-utils/tests/replay-engine.test.ts`: `dies when a call records nothing and spends nothing` — a fake product whose `apply` always returns `{ spent: 0, stoppedAt: <first key> }`, over `memoryDeletionRecordBucket` with one readable record (build the record inline or copy the few lines it needs; `erased` / `withRecords` in `tests/deletion-replay.test.ts` are file-local and importing that file would run its suite). Assert the call dies (`Effect.exit` → `Exit.isFailure` with a `Die` cause).
- [ ] **Step 2:** `bun run --cwd shared/db-utils test:run` — the new file fails: module not found.
- [ ] **Step 3:** Implement `shared/db-utils/src/replay-engine.ts`; add its `exports` entry.
- [ ] **Step 4:** `bun run --cwd shared/db-utils test:run` and `bun run --cwd shared/db-utils typecheck` pass, `tests/deletion-replay.test.ts` included; `bun run test:scripts` passes.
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

osn's `before`: read the sweep stop (live call without it fails `SweepsNotStopped`); place holds on every live call and count them on a dry run's first call (`metricDeletionReplayHolds("placed", …)` when > 0); on a live first call read the holds and write the holds list (log `deletion replay holds list not written` when not). It returns `{ stop, holdsPlaced, held, holdsList }` (`held` / `holdsList` null unless it wrote the list). osn's `after`: when `finished`, read the holds and write the list again and return `{ held, holdsList }` (`holdsList` false when the write failed); otherwise return `null`. `replayOsnRecords` maps the engine's result to today's `OsnReplayResult` inside the existing `osn.deletion_replay.call` span: `holdsPlaced` and `sweepsStopped` from `before`; `held` and `holdsList` from `after` when `after` is not null (keeping `0` and `false`), else from `before`. That gives today's answers (`osn/api/src/services/deletion-replay.ts:573-586`, `:715-717`): live first call that does not finish — `held` N, `holdsList` true/false; live middle call — both null; live finishing call — the second write's values, even when it failed; dry first call — `holdsPlaced` counted, both null; dry later call — all three null. osn's `metric` maps the kind through `kindOf` (`:542-543`, `:621`), so an unreadable record of another product's kind is still labelled `unknown`.

osn's `context`: `holdBefore` from `holdRequestsBefore` and every unreadable `account_deletion_withdrawn` entry's `at` (`:602-607`), and on a dry run every pending account read in one statement. osn's `apply`, live: the subject-entry check (`state + account_deletion_requested` cost against `budgetLeft`, else stop at `steps[fromIndex]`), the per-step decide / cost / stop, holding a job, `perform`, and the `raced` re-read, all as in lines 649–702 today, calling `record` as each step is decided (where `count` is called today). On a dry run: decide every step from the context's states, spend 0.

- [ ] **Step 1: Write the new test first**, in `osn/api/tests/routes/deletion-replay.test.ts`: `an unreadable withdrawal holds back a request on a later call, and each call answers today's hold fields`. Set-up the test needs (round-2 finding 6): `world()` gives the eraser A and the bystander only (`:89-90`), so register a third account B before the snapshot as `:856-863` does, present and not pending in it; give A at least three applied profile deletions and no request before T, so the first live call stops at B's entry check (1 + 3×10 = 31, then 31 + 12 > 40, `:651-653`); set B's `account_deletion_requested` `at` explicitly through `w.record`, strictly later than A's last deletion (subjects sort by latest key, `shared/db-utils/src/deletion-replay.ts:250-252`; `account_deletion_requested` sorts before `profile_deleted` within one millisecond); put the unreadable `account_deletion_withdrawn` key at T strictly greater than B's `at` (`record.at < holdBefore`, `:463`; do not use `Date.now()+1`, which can tie). Add enough steps that the run takes three live calls. Assert: the call after A's does not schedule B's request (it answers `needs_operator`, as the single-call case `:680-712` does); the bystander is untouched; and each call's `{ holdsPlaced, held, holdsList }` — first call `held` a number and `holdsList` true, middle call both null, last call the second write's values. Run it on `origin/main`'s code first (it passes there — today's code computes `holdBefore` on every call); after the rewrite, check it is a guard by passing `[]` to `context` on a later call once, watching it fail, and reverting.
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

Round 1 (`PLAN-REVIEW-deletion-replay-engine.md`), all closed; none rejected, none escalated. Round 2 (same file, appended) closes below the round-1 list.

1. Fixed: `context` gets every unreadable record on every call (interface doc, loop rule 4, Review Focus 3); Task 3 Step 1 adds a two-call osn route test, seen to fail with `[]`.
2. Fixed: Review Focus 2 names the route tests; the D1 hold file stays in the constraint list as must-pass, marked as guarding nothing in the loop.
3. Fixed: the routes keep every refusal token as a literal (`checkReplayWindow` returns which bound failed), so RP8's scan still covers them with no edit (round 2 finding 9); RP8's full input list is in Global Constraints.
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

Round 2, all closed; none rejected, none escalated.

1. Fixed: osn's `after` returns null unless `finished`; the mapping is field by field, `after` over `before`, keeping `0` / `false`, with every call shape's answer listed; Task 3's test asserts each of three calls' hold fields.
2. Fixed: RP8 is no longer edited (see 9).
3. Fixed: rule 5 writes `operatorSubject(subject.id)`, with no `??`.
4. Fixed: a `toOperator` entry's key is a record key of the subject and joins the evaluated list.
5. Fixed: `Evaluated` is a union; refusals and operator cases require `reason`.
6. Fixed: Task 3 Step 1 lists the third account, A's step count, and the strict key order the test needs.
7. Fixed: osn's `metric` maps through `kindOf`.
8. Fixed: the no-progress check runs before rule 7.
9. Fixed: `checkReplayWindow` returns which bound failed and routes keep their literal tokens; no `ReplayWindowChanged` re-export.
10. Fixed: rule 6 says it catches only a call that does nothing, and points at the 7b constraint for the rest.
