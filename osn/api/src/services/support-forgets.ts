import { supportForgets, users } from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { commitBatch } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, eq, isNull, lte, notExists, or, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

import { WorkerDone, askWorker } from "../lib/ask-worker";
import { bound } from "../lib/bound";
import { now } from "../lib/clock";
import { metricSupportForgets, safeErrorSummary, type SupportForgetOutcome } from "../metrics";
import type { SupportBinding } from "./support-account";

/** The Worker's `forget`, as osn-api calls it over the binding. */
export type SupportForgetBinding = Pick<SupportBinding, "forget">;

/** How this tier reaches the Musubi support Worker, and whether it should. */
export interface SupportForgetConfig {
  readonly binding: SupportForgetBinding | null;
  /** {@link supportExpected}. */
  readonly expected: boolean;
}

/** No Worker, and none expected. */
export const NO_SUPPORT = { binding: null, expected: false } as const satisfies SupportForgetConfig;

/**
 * Whether this tier runs the Musubi support Worker: it is bound, or
 * `SUPPORT_EXPECTED` says it should be. A deleted profile is queued only where
 * this holds. The variable keeps the rows coming when a deploy drops the
 * binding by mistake; a tier with neither, as production is, keeps no deleted
 * person's id.
 */
export const supportExpected = (env: {
  readonly SUPPORT?: unknown;
  readonly SUPPORT_EXPECTED?: string | undefined;
}): boolean =>
  (env.SUPPORT !== undefined && env.SUPPORT !== null) || env.SUPPORT_EXPECTED === "true";

const FORGET_TIMEOUT_MS = 10_000;

const FORGETS_PER_PASS = 200;

const HOUR_MS = 3_600_000;

/**
 * The statement that queues every profile `which` selects. The deleting batch
 * runs it before the statement that deletes those profiles, on the same
 * condition, so it names exactly the profiles that go.
 */
export const queueSupportForgets = (
  db: DbService["db"],
  which: SQL | undefined,
  at: Temporal.Instant,
) =>
  db
    .insert(supportForgets)
    .select(
      db
        .select({
          profileId: sql<string>`${users.id}`.as(supportForgets.profileId.name),
          queuedAt: bound(at.epochMilliseconds, supportForgets.queuedAt),
          answeredAt: bound(null, supportForgets.answeredAt),
          failedAt: bound(null, supportForgets.failedAt),
        })
        .from(users)
        .where(which),
    )
    .onConflictDoUpdate({
      target: supportForgets.profileId,
      set: {
        // WARNING: keep this later than the row's own time, even by one; a call that is out settles only the time it read.
        queuedAt: sql`max(excluded.queued_at, ${supportForgets.queuedAt} + 1)`,
        answeredAt: null,
        failedAt: null,
      },
    });

interface Queued {
  readonly profileId: string;
  readonly queuedAt: number;
  readonly answeredAt: number | null;
}

interface Failure {
  readonly outcome: Exclude<SupportForgetOutcome, "answered">;
  readonly reason: string;
}

interface Sent {
  readonly rows: readonly Queued[];
  readonly failure: Failure | null;
}

/** What one pass did: rows it sent, rows the Worker answered `ok: true` for, and rows it left as they were due. */
export interface SupportForgetsDrained {
  readonly called: number;
  readonly answered: number;
  readonly kept: number;
}

const NOTHING: SupportForgetsDrained = { called: 0, answered: 0, kept: 0 };

const NOT_BOUND: Failure = { outcome: "unavailable", reason: "not_bound" };

const send = (support: SupportForgetBinding, rows: readonly Queued[]): Effect.Effect<Sent> =>
  askWorker(
    () => support.forget({ profiles: rows.map(({ profileId }) => profileId) }),
    WorkerDone,
    FORGET_TIMEOUT_MS,
  ).pipe(
    Effect.mapError((reason): Failure => ({ outcome: "failed", reason })),
    Effect.flatMap((answer) =>
      answer.ok
        ? Effect.succeed({ rows, failure: null })
        : Effect.fail<Failure>({
            outcome: answer.error === "unavailable" ? "unavailable" : "refused",
            reason: answer.error,
          }),
    ),
    Effect.catch((failure) => Effect.succeed({ rows, failure })),
  );

const sendAll = (
  support: SupportForgetBinding,
  rows: readonly Queued[],
): Effect.Effect<readonly Sent[]> =>
  Effect.gen(function* () {
    const whole = yield* send(support, rows);
    if (whole.failure === null || rows.length === 1) return [whole];
    const middle = Math.ceil(rows.length / 2);
    return yield* Effect.all(
      [send(support, rows.slice(0, middle)), send(support, rows.slice(middle))],
      { concurrency: 2 },
    );
  });

const logFailure = (
  { outcome, reason }: Failure,
  rows: readonly Queued[],
  waiting: number,
  at: Temporal.Instant,
): Effect.Effect<void> => {
  const oldest = Math.min(...rows.map(({ queuedAt }) => queuedAt));
  const age = Temporal.Instant.fromEpochMilliseconds(oldest).until(at).total("hours");
  return Effect.logError("Musubi support forget failed", {
    outcome,
    reason,
    waiting,
    age_hours: Math.max(0, Math.floor(age)),
  });
};

const stillQueued = (rows: readonly Queued[]): SQL =>
  sql`(${supportForgets.profileId}, ${supportForgets.queuedAt}) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(${JSON.stringify(rows.map(({ profileId, queuedAt }) => [profileId, queuedAt]))}))`;

/**
 * One pass over the queue: the rows that are due and whose profile no longer
 * exists, at most {@link FORGETS_PER_PASS} of them, the longest without an ask
 * first and those of one time in a random order. A row is due until the Worker
 * has answered it once, and again an hour after that; its second answer
 * deletes it. The second ask takes a ticket whose write was still under way at
 * the first.
 *
 * It sends them in one call. When that fails it sends the two halves once
 * each, at the same time, so one id the Worker refuses holds back half as many
 * rows each run. Then one batch writes what came of it, on each row only while
 * its `queued_at` is the one read, so a row queued again during the call waits
 * for the next pass. With no binding it sends nothing and keeps every row.
 * Never fails: a pass that keeps rows logs one error, with how many are due in
 * all and no id.
 */
export const drainSupportForgets = (
  support: SupportForgetBinding | null,
  options: { readonly now?: Temporal.Instant } = {},
): Effect.Effect<SupportForgetsDrained, never, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const at = options.now ?? now();
    const nowMs = at.epochMilliseconds;
    const q = supportForgets;
    const rows = yield* Effect.tryPromise(() =>
      db
        .select({
          profileId: q.profileId,
          queuedAt: q.queuedAt,
          answeredAt: q.answeredAt,
          waiting: sql`count(*) OVER ()`.mapWith(Number),
        })
        .from(q)
        .where(
          and(
            or(isNull(q.answeredAt), lte(q.answeredAt, nowMs - HOUR_MS)),
            notExists(
              db
                .select({ one: sql`1` })
                .from(users)
                .where(eq(users.id, q.profileId)),
            ),
          ),
        )
        .orderBy(sql`COALESCE(${q.failedAt}, ${q.answeredAt}, ${q.queuedAt})`, sql`random()`)
        .limit(FORGETS_PER_PASS),
    );
    const waiting = rows[0]?.waiting;
    if (waiting === undefined) return NOTHING;

    if (support === null) {
      metricSupportForgets(NOT_BOUND.outcome, rows.length);
      yield* logFailure(NOT_BOUND, rows, waiting, at);
      return { called: 0, answered: 0, kept: rows.length };
    }

    const sent = yield* sendAll(support, rows);
    for (const part of sent) {
      metricSupportForgets(part.failure?.outcome ?? "answered", part.rows.length);
    }
    const answered = sent.flatMap((part) => (part.failure === null ? part.rows : []));
    const kept = sent.flatMap((part) => (part.failure === null ? [] : part.rows));
    const failure = sent.find((part) => part.failure !== null)?.failure;
    if (failure) yield* logFailure(failure, kept, waiting - answered.length, at);

    const first = answered.filter(({ answeredAt }) => answeredAt === null);
    const second = answered.filter(({ answeredAt }) => answeredAt !== null);
    yield* Effect.tryPromise(() =>
      commitBatch(db, [
        ...(first.length > 0
          ? [db.update(q).set({ answeredAt: nowMs, failedAt: null }).where(stillQueued(first))]
          : []),
        ...(second.length > 0 ? [db.delete(q).where(stillQueued(second))] : []),
        ...(kept.length > 0
          ? [db.update(q).set({ failedAt: nowMs }).where(stillQueued(kept))]
          : []),
      ]),
    );
    return { called: rows.length, answered: answered.length, kept: kept.length };
  }).pipe(
    Effect.catch((cause) =>
      Effect.logError("Musubi support forget drain failed", safeErrorSummary(cause)).pipe(
        Effect.as(NOTHING),
      ),
    ),
    Effect.tap(({ called, answered, kept }) =>
      Effect.annotateCurrentSpan({ called, answered, kept }),
    ),
    Effect.withSpan("musubi_support.forgets.drain"),
  );
