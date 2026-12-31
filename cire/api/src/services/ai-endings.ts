import { aiEndings, weddingHosts, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, ne, notExists, or, sql, type SQL } from "drizzle-orm";
import { type Cause, Effect } from "effect";

import { bound, commitBatch, type Db, DbService } from "../db";
import type { AiBinding } from "../lib/ai-worker";
import { askWorker, WorkerDone } from "../lib/ask-worker";
import { type AiEndingOutcome, metricAiEndings } from "../metrics";

/** The Worker's `endAccess`, as cire-api calls it over the binding. */
export type AiEndingBinding = Pick<AiBinding, "endAccess">;

/** Rows one pass reads and sends in one call: as many as the Worker takes. */
export const ENDINGS_PER_PASS = 200;

/**
 * Passes one run makes at most. A pass is 3 statements and 3 calls to the
 * Worker at most, so a run is 15 and 15, in an invocation where the hand-back
 * may spend 20 of the 50 statements and the support forgets
 * (`services/support-forgets.ts`) 8, with 12 calls to their Worker, and that
 * may start 32 Workers with its own.
 * The daily run also reads the restore's stop before each pass, 5 R2 reads.
 */
export const ENDING_PASSES = 5;

const ENDING_TIMEOUT_MS = 10_000;

const HOUR_MS = 3_600_000;

const WHOLE_WEDDING = "";

const queuedAgain = {
  target: [aiEndings.weddingId, aiEndings.profileId],
  set: {
    // WARNING: keep this later than the row's own time, even by one; a call that is out clears only the time it read.
    queuedAt: sql`max(excluded.queued_at, ${aiEndings.queuedAt} + 1)`,
    failedAt: null,
  },
};

/**
 * The statement that queues the end of the loans of every seat `which`
 * selects. The deleting batch runs it before the statement that deletes those
 * seats, on the same condition, so it names exactly the seats that go.
 */
export const queueLoanEndings = (db: Db, which: SQL | undefined, atMs: number) =>
  db
    .insert(aiEndings)
    .select(
      db
        .select({
          weddingId: sql<string>`${weddingHosts.weddingId}`.as(aiEndings.weddingId.name),
          profileId: sql<string>`${weddingHosts.osnProfileId}`.as(aiEndings.profileId.name),
          queuedAt: bound(atMs, aiEndings.queuedAt),
          failedAt: bound(null, aiEndings.failedAt),
        })
        .from(weddingHosts)
        .where(which),
    )
    .onConflictDoUpdate(queuedAgain);

/** {@link queueLoanEndings} for the whole of every wedding `which` selects, before the statement that deletes it. */
export const queueGroupEnding = (db: Db, which: SQL | undefined, atMs: number) =>
  db
    .insert(aiEndings)
    .select(
      db
        .select({
          weddingId: sql<string>`${weddings.id}`.as(aiEndings.weddingId.name),
          profileId: bound(WHOLE_WEDDING, aiEndings.profileId),
          queuedAt: bound(atMs, aiEndings.queuedAt),
          failedAt: bound(null, aiEndings.failedAt),
        })
        .from(weddings)
        .where(which),
    )
    .onConflictDoUpdate(queuedAgain);

interface Queued {
  readonly weddingId: string;
  readonly profileId: string;
  readonly queuedAt: number;
}

interface Failure {
  readonly outcome: Exclude<AiEndingOutcome, "ended">;
  readonly reason: string;
}

interface Sent {
  readonly rows: readonly Queued[];
  readonly failure: Failure | null;
}

/**
 * What the passes of one run did, but for one the database failed: rows sent,
 * counted again in each pass that sent them, rows the Worker answered
 * `ok: true`, and every row still due after the last of them, sent or not.
 * All are 0 when no pass was made, so `waiting: 0` is then no empty queue.
 */
export interface DrainResult {
  readonly called: number;
  readonly cleared: number;
  readonly waiting: number;
}

interface Pass extends DrainResult {
  readonly goOn: boolean;
}

const NOTHING: DrainResult = { called: 0, cleared: 0, waiting: 0 };

const NOT_BOUND: Failure = { outcome: "unavailable", reason: "not_bound" };

const isGroup = (row: Queued): boolean => row.profileId === WHOLE_WEDDING;

const send = (
  ai: AiEndingBinding,
  rows: readonly Queued[],
  timeoutMs: number,
): Effect.Effect<Sent> => {
  const loans = rows
    .filter((row) => !isGroup(row))
    .map((row) => ({ group: row.weddingId, profile: row.profileId }));
  const groups = rows.filter(isGroup).map((row) => row.weddingId);
  return askWorker(() => ai.endAccess({ loans, groups }), WorkerDone, timeoutMs).pipe(
    Effect.map((answer): Failure | null =>
      answer.ok
        ? null
        : {
            outcome: answer.error === "unavailable" ? "unavailable" : "refused",
            reason: answer.error,
          },
    ),
    Effect.catch((reason) => Effect.succeed<Failure>({ outcome: "failed", reason })),
    Effect.tap((failure) =>
      Effect.annotateCurrentSpan({
        loans: loans.length,
        groups: groups.length,
        outcome: failure?.outcome ?? "ended",
      }),
    ),
    Effect.map((failure) => ({ rows, failure })),
    Effect.withSpan("cire.ai.ending"),
  );
};

const sendAll = (
  ai: AiEndingBinding,
  rows: readonly Queued[],
  timeoutMs: number,
): Effect.Effect<readonly Sent[]> =>
  Effect.gen(function* () {
    const whole = yield* send(ai, rows, timeoutMs);
    if (whole.failure === null || rows.length === 1) return [whole];
    const middle = Math.ceil(rows.length / 2);
    return yield* Effect.all(
      [send(ai, rows.slice(0, middle), timeoutMs), send(ai, rows.slice(middle), timeoutMs)],
      { concurrency: 2 },
    );
  });

const count = ({ rows, failure }: Sent): void => {
  const groups = rows.filter(isGroup).length;
  const outcome = failure?.outcome ?? "ended";
  if (groups > 0) metricAiEndings("group", outcome, groups);
  if (rows.length > groups) metricAiEndings("loans", outcome, rows.length - groups);
};

const logFailure = (
  { outcome, reason }: Failure,
  rows: readonly Queued[],
  waiting: number,
  nowMs: number,
): Effect.Effect<void> => {
  const oldest = Math.min(...rows.map((row) => row.queuedAt));
  return Effect.logError("Musubi AI ending failed", {
    outcome,
    reason,
    waiting,
    age_hours: Math.max(0, Math.floor((nowMs - oldest) / HOUR_MS)),
  });
};

const stillQueued = (rows: readonly Queued[]): SQL =>
  sql`(${aiEndings.weddingId}, ${aiEndings.profileId}, ${aiEndings.queuedAt}) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(${JSON.stringify(rows.map((row) => [row.weddingId, row.profileId, row.queuedAt]))}))`;

/** How a run goes. */
export interface DrainOptions {
  /** Unix milliseconds. */
  readonly nowMs?: number;
  /** How long each call to the Worker may take. */
  readonly timeoutMs?: number;
  /** One seat's row alone, for the request that took the seat. */
  readonly only?: { readonly weddingId: string; readonly profileId: string };
  /** Asked before each pass; the run ends, its rows kept, where it answers false. */
  readonly mayRun?: Effect.Effect<boolean>;
}

const drainOnce = (
  ai: AiEndingBinding | null,
  { nowMs, timeoutMs = ENDING_TIMEOUT_MS, only }: DrainOptions & { readonly nowMs: number },
): Effect.Effect<Pass, Cause.UnknownError, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const q = aiEndings;
    const rows = yield* Effect.tryPromise(() =>
      Promise.resolve(
        db
          .select({
            weddingId: q.weddingId,
            profileId: q.profileId,
            queuedAt: q.queuedAt,
            due: sql`count(*) OVER ()`.mapWith(Number),
          })
          .from(q)
          .where(
            and(
              only && and(eq(q.weddingId, only.weddingId), eq(q.profileId, only.profileId)),
              or(
                ne(q.profileId, WHOLE_WEDDING),
                notExists(
                  db
                    .select({ one: sql`1` })
                    .from(weddings)
                    .where(eq(weddings.id, q.weddingId)),
                ),
              ),
            ),
          )
          .orderBy(sql`COALESCE(${q.failedAt}, ${q.queuedAt})`, sql`random()`)
          .limit(ENDINGS_PER_PASS)
          .all(),
      ),
    );
    const due = rows[0]?.due;
    if (due === undefined) return { ...NOTHING, goOn: false };

    if (ai === null) {
      count({ rows, failure: NOT_BOUND });
      yield* logFailure(NOT_BOUND, rows, due, nowMs);
      return { called: 0, cleared: 0, waiting: due, goOn: false };
    }

    const sent = yield* sendAll(ai, rows, timeoutMs);
    sent.forEach(count);
    const cleared = sent.flatMap((part) => (part.failure === null ? part.rows : []));
    const failed = sent.flatMap((part) => (part.failure === null ? [] : part.rows));
    const failures = sent.flatMap((part) => part.failure ?? []);
    const refusal = failures.find(({ outcome }) => outcome === "refused");
    const failure = refusal ?? failures[0];
    const waiting = due - cleared.length;
    if (failure) yield* logFailure(failure, failed, waiting, nowMs);
    yield* Effect.tryPromise(() =>
      commitBatch(db, [
        ...(cleared.length > 0 ? [db.delete(q).where(stillQueued(cleared))] : []),
        ...(failed.length > 0
          ? [db.update(q).set({ failedAt: nowMs }).where(stillQueued(failed))]
          : []),
      ]),
    );
    const splitsAnew = sent.some(
      ({ rows: half, failure: why }) => why?.outcome === "refused" && half.length > 1,
    );
    return {
      called: rows.length,
      cleared: cleared.length,
      waiting,
      goOn: waiting > 0 && (cleared.length > 0 || splitsAnew),
    };
  });

/**
 * One run over the queue: at most {@link ENDING_PASSES} passes of
 * {@link ENDINGS_PER_PASS} rows, a whole wedding's row only once the wedding
 * is gone. A person's loans end though they sit there again: they lend anew.
 *
 * A pass reads the rows that failed behind every one queued before they did,
 * and those of one time in a random order. It sends them in one call. When
 * that fails it sends the two halves once each, at the same time, so one row
 * the Worker refuses holds back half as many each pass, and two of them do not
 * fall in opposite halves every time. Then, in one batch, it deletes the rows
 * the Worker answered `ok: true` and stamps `failed_at` on the rest, each only
 * while its `queued_at` is the one read, so a row queued again during the call
 * waits for a later one.
 *
 * The run stops when no row is left, and after a pass that cleared none,
 * unless the Worker refused a half of more than one row: the next pass splits
 * its rows anew. A Worker that takes no call at all ends it
 * after one pass. With no binding it sends nothing and keeps every row. Never
 * fails: a pass that keeps rows logs one error, with a refusal's reason before
 * any other, how many wait in all and no id. A pass the database fails ends
 * the run, which still answers what the passes before it did.
 */
export const drainAiEndings = (
  ai: AiEndingBinding | null,
  options: DrainOptions = {},
): Effect.Effect<DrainResult, never, DbService> =>
  Effect.gen(function* () {
    const nowMs = options.nowMs ?? Temporal.Now.instant().epochMilliseconds;
    const mayRun = options.mayRun ?? Effect.succeed(true);
    let total = NOTHING;
    for (let pass = 0; pass < ENDING_PASSES; pass += 1) {
      if (!(yield* mayRun)) break;
      const done = yield* drainOnce(ai, { ...options, nowMs }).pipe(
        Effect.catch((error) =>
          Effect.logError("Musubi AI ending drain failed", { error: error._tag }).pipe(
            Effect.as(null),
          ),
        ),
      );
      if (done === null) break;
      const { called, cleared, waiting, goOn } = done;
      total = { called: total.called + called, cleared: total.cleared + cleared, waiting };
      if (!goOn) break;
    }
    return total;
  }).pipe(
    Effect.tap(({ called, cleared, waiting }) =>
      Effect.annotateCurrentSpan({ called, cleared, waiting }),
    ),
    Effect.withSpan("cire.ai.endings.drain"),
  );
