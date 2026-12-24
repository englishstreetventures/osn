import { aiEndings, weddingHosts, weddings } from "@cire/db";
import { and, asc, eq, ne, notExists, or, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

import { bound, commitBatch, type Db, DbService } from "../db";
import { AiDone, askAi, type AiBinding } from "../lib/ai-worker";
import { type AiEndingKind, type AiEndingOutcome, metricAiEnding } from "../metrics";

/** The two calls that end access, as cire-api makes them over the binding. */
export type AiEndingBinding = Pick<AiBinding, "endLoans" | "forgetGroup">;

/** Rows one pass sends: one call to the Worker each. */
export const ENDINGS_PER_PASS = 20;

const CALLS_AT_ONCE = 4;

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
  readonly row: Queued;
  readonly failure: Failure | null;
}

/** What one pass did: rows it sent, rows the Worker answered `ok: true`, and rows it left. */
export interface DrainResult {
  readonly called: number;
  readonly cleared: number;
  readonly kept: number;
}

const NOTHING: DrainResult = { called: 0, cleared: 0, kept: 0 };

const NOT_BOUND: Failure = { outcome: "unavailable", reason: "not_bound" };

const kindOf = (row: Queued): AiEndingKind => (row.profileId === WHOLE_WEDDING ? "group" : "loans");

const send = (ai: AiEndingBinding, row: Queued, timeoutMs: number): Effect.Effect<Sent> =>
  askAi(
    () =>
      kindOf(row) === "group"
        ? ai.forgetGroup({ group: row.weddingId })
        : ai.endLoans({ group: row.weddingId, profile: row.profileId }),
    AiDone,
    timeoutMs,
  ).pipe(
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
      Effect.annotateCurrentSpan({ kind: kindOf(row), outcome: failure?.outcome ?? "ended" }),
    ),
    Effect.map((failure) => ({ row, failure })),
    Effect.withSpan("cire.ai.ending"),
  );

const count = ({ row, failure }: Sent): void =>
  metricAiEnding(kindOf(row), failure?.outcome ?? "ended");

const logFailure = (
  { outcome, reason }: Failure,
  oldest: number,
  waiting: number,
  nowMs: number,
): Effect.Effect<void> =>
  Effect.logError("Musubi AI ending failed", {
    outcome,
    reason,
    waiting,
    age_hours: Math.max(0, Math.floor((nowMs - oldest) / HOUR_MS)),
  });

const stillQueued = (rows: readonly Queued[]): SQL =>
  sql`(${aiEndings.weddingId}, ${aiEndings.profileId}, ${aiEndings.queuedAt}) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(${JSON.stringify(rows.map((row) => [row.weddingId, row.profileId, row.queuedAt]))}))`;

/** How one pass runs. */
export interface DrainOptions {
  /** Unix milliseconds. */
  readonly nowMs?: number;
  /** How long each call to the Worker may take. */
  readonly timeoutMs?: number;
  /** One seat's row alone, for the request that took the seat. */
  readonly only?: { readonly weddingId: string; readonly profileId: string };
}

/**
 * One pass over the queue: at most {@link ENDINGS_PER_PASS} rows, one that
 * failed behind every one queued before it did, a whole wedding's row only
 * once the wedding is gone. A person's loans end though they sit there again:
 * they lend anew. It makes one call a row, {@link CALLS_AT_ONCE} at once.
 * Then, in one batch, it deletes the rows the Worker answered `ok: true` and
 * stamps `failed_at` on the rest, each only while its `queued_at` is the one
 * read, so a row queued again during the call waits for the next pass. With no
 * binding it sends nothing and keeps every row. Never fails: a pass that keeps
 * rows logs one error, with the oldest one's reason, how many wait in all and
 * no id.
 */
export const drainAiEndings = (
  ai: AiEndingBinding | null,
  options: DrainOptions = {},
): Effect.Effect<DrainResult, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const nowMs = options.nowMs ?? Date.now();
    const q = aiEndings;
    const { only } = options;
    const rows = yield* Effect.tryPromise(() =>
      Promise.resolve(
        db
          .select({
            weddingId: q.weddingId,
            profileId: q.profileId,
            queuedAt: q.queuedAt,
            waiting: sql`count(*) OVER ()`.mapWith(Number),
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
          .orderBy(
            sql`COALESCE(${q.failedAt}, ${q.queuedAt})`,
            asc(q.queuedAt),
            asc(q.weddingId),
            asc(q.profileId),
          )
          .limit(ENDINGS_PER_PASS)
          .all(),
      ),
    );
    const waiting = rows[0]?.waiting;
    if (waiting === undefined) return NOTHING;

    const sent: readonly Sent[] =
      ai === null
        ? rows.map((row) => ({ row, failure: NOT_BOUND }))
        : yield* Effect.forEach(
            rows,
            (row) => send(ai, row, options.timeoutMs ?? ENDING_TIMEOUT_MS),
            {
              concurrency: CALLS_AT_ONCE,
            },
          );
    sent.forEach(count);
    const cleared = sent.flatMap(({ row, failure }) => (failure === null ? [row] : []));
    const kept = sent.flatMap(({ row, failure }) => (failure === null ? [] : [{ row, failure }]));
    const [oldest] = kept.toSorted((a, b) => a.row.queuedAt - b.row.queuedAt);
    if (oldest) {
      yield* logFailure(oldest.failure, oldest.row.queuedAt, waiting - cleared.length, nowMs);
    }
    if (ai === null) return { called: 0, cleared: 0, kept: kept.length };
    yield* Effect.tryPromise(() =>
      commitBatch(db, [
        ...(cleared.length > 0 ? [db.delete(q).where(stillQueued(cleared))] : []),
        ...(kept.length > 0
          ? [
              db
                .update(q)
                .set({ failedAt: nowMs })
                .where(stillQueued(kept.map(({ row }) => row))),
            ]
          : []),
      ]),
    );
    return { called: rows.length, cleared: cleared.length, kept: kept.length };
  }).pipe(
    Effect.catch((error) =>
      Effect.logError("Musubi AI ending drain failed", { error: error._tag }).pipe(
        Effect.as(NOTHING),
      ),
    ),
    Effect.tap(({ called, cleared, kept }) =>
      Effect.annotateCurrentSpan({ called, cleared, kept }),
    ),
    Effect.withSpan("cire.ai.endings.drain"),
  );
