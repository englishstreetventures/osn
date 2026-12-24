import { aiForgets, aiWallets, users } from "@osn/db/schema";
import { Db, type DbService } from "@osn/db/service";
import { commitBatch } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, asc, eq, notExists, or, sql, type SQL } from "drizzle-orm";
import { Duration, Effect, Schema } from "effect";

import { bound } from "../lib/bound";
import { now } from "../lib/clock";
import {
  metricAiForgets,
  safeErrorSummary,
  type AiForgetKind,
  type AiForgetOutcome,
} from "../metrics";
import type { AiAccountBinding } from "../worker-app";

/** The Worker's `forget`, as osn-api calls it over the binding. */
export type AiForgetBinding = Pick<AiAccountBinding, "forget">;

/** How this tier reaches the Musubi AI Worker, and whether it should. */
export interface AiForgetConfig {
  readonly binding: AiForgetBinding | null;
  /** {@link aiExpected}. */
  readonly expected: boolean;
}

/** No Worker, and none expected. */
export const NO_AI: AiForgetConfig = { binding: null, expected: false };

/**
 * Whether this tier runs the Musubi AI Worker: it is bound, or `AI_EXPECTED`
 * says it should be. A deleted profile is queued only where this holds. The
 * variable keeps the rows coming when a deploy drops the binding by mistake;
 * a tier with neither, as production is, keeps no deleted person's id.
 */
export const aiExpected = (env: {
  readonly AI?: unknown;
  readonly AI_EXPECTED?: string | undefined;
}): boolean => (env.AI !== undefined && env.AI !== null) || env.AI_EXPECTED === "true";

const FORGET_TIMEOUT_MS = 10_000;

const FORGETS_PER_PASS = 200;

const queuedAgain = {
  target: [aiForgets.kind, aiForgets.id],
  set: {
    // WARNING: keep this later than the row's own time, even by one; a call that is out clears only the time it read.
    queuedAt: sql`max(excluded.queued_at, ${aiForgets.queuedAt} + 1)`,
    failedAt: null,
  },
};

/**
 * The statement that queues the account's wallet, if it has one, on every
 * tier: the wallet's row is the proof that the Worker holds something. The
 * deleting batch runs it before the statement that deletes the account, whose
 * cascade takes that row.
 */
export const queueWalletForget = (db: DbService["db"], accountId: string, at: Temporal.Instant) =>
  db
    .insert(aiForgets)
    .select(
      db
        .select({
          kind: bound("wallet" as const, aiForgets.kind),
          id: sql<string>`${aiWallets.walletId}`.as(aiForgets.id.name),
          queuedAt: bound(at.epochMilliseconds, aiForgets.queuedAt),
          failedAt: bound(null, aiForgets.failedAt),
        })
        .from(aiWallets)
        .where(eq(aiWallets.accountId, accountId)),
    )
    .onConflictDoUpdate(queuedAgain);

/**
 * The statement that queues every profile `which` selects. The deleting batch
 * runs it before the statement that deletes those profiles, on the same
 * condition, so it names exactly the profiles that go.
 */
export const queueProfileForgets = (
  db: DbService["db"],
  which: SQL | undefined,
  at: Temporal.Instant,
) =>
  db
    .insert(aiForgets)
    .select(
      db
        .select({
          kind: bound("profile" as const, aiForgets.kind),
          id: sql<string>`${users.id}`.as(aiForgets.id.name),
          queuedAt: bound(at.epochMilliseconds, aiForgets.queuedAt),
          failedAt: bound(null, aiForgets.failedAt),
        })
        .from(users)
        .where(which),
    )
    .onConflictDoUpdate(queuedAgain);

const ForgetAnswer = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true) }),
  Schema.Struct({
    ok: Schema.Literal(false),
    error: Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/)),
  }),
]);

interface Queued {
  readonly kind: AiForgetKind;
  readonly id: string;
  readonly queuedAt: number;
}

interface Failure {
  readonly outcome: Exclude<AiForgetOutcome, "forgotten">;
  readonly reason: string;
}

interface Sent {
  readonly rows: readonly Queued[];
  readonly failure: Failure | null;
}

/** What one pass did: rows it sent, rows the Worker forgot, and rows it left. */
export interface DrainResult {
  readonly called: number;
  readonly cleared: number;
  readonly kept: number;
}

const NOTHING: DrainResult = { called: 0, cleared: 0, kept: 0 };

const NOT_BOUND: Failure = { outcome: "unavailable", reason: "not_bound" };

const failedAs = (reason: string): Failure => ({ outcome: "failed", reason });

const idsOf = (rows: readonly Queued[], kind: AiForgetKind): readonly string[] =>
  rows.filter((row) => row.kind === kind).map((row) => row.id);

const send = (
  ai: AiForgetBinding,
  rows: readonly Queued[],
  timeoutMs: number,
): Effect.Effect<Sent> =>
  Effect.tryPromise({
    try: () => ai.forget({ wallets: idsOf(rows, "wallet"), profiles: idsOf(rows, "profile") }),
    catch: () => failedAs("threw"),
  }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(timeoutMs),
      orElse: () => Effect.fail(failedAs("timed_out")),
    }),
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(ForgetAnswer)(raw).pipe(
        Effect.mapError(() => failedAs("answer_outside_contract")),
      ),
    ),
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
  ai: AiForgetBinding,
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
  for (const kind of ["wallet", "profile"] as const) {
    const many = idsOf(rows, kind).length;
    if (many > 0) metricAiForgets(kind, failure?.outcome ?? "forgotten", many);
  }
};

const logFailure = (
  rows: readonly Queued[],
  { outcome, reason }: Failure,
  at: Temporal.Instant,
): Effect.Effect<void> => {
  const oldest = Math.min(...rows.map((row) => row.queuedAt));
  const age = Temporal.Instant.fromEpochMilliseconds(oldest).until(at).total("hours");
  return Effect.logError("Musubi AI forget failed", {
    outcome,
    reason,
    waiting: rows.length,
    age_hours: Math.max(0, Math.floor(age)),
  });
};

const stillQueued = (rows: readonly Queued[]): SQL =>
  sql`(${aiForgets.kind}, ${aiForgets.id}, ${aiForgets.queuedAt}) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(${JSON.stringify(rows.map((row) => [row.kind, row.id, row.queuedAt]))}))`;

/**
 * One pass over the queue: the rows whose wallet or profile no longer exists,
 * at most {@link FORGETS_PER_PASS} of them, one that failed behind every one
 * queued before it did. It sends them in one call. When that fails it sends
 * the two halves once each, at the same time, so one id the Worker refuses
 * holds back half as many rows each run. Then, in one batch, it deletes the
 * rows the Worker forgot and stamps `failed_at` on the rest, each only while
 * its `queued_at` is the one read, so a row queued again during the call waits
 * for the next pass. With no binding it sends nothing, keeps every row and
 * logs an error. Never fails: an error is logged, with no id, and the rows
 * stay.
 */
export const drainAiForgets = (
  ai: AiForgetBinding | null,
  options: { readonly now?: Temporal.Instant; readonly timeoutMs?: number } = {},
): Effect.Effect<DrainResult, never, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const at = options.now ?? now();
    const q = aiForgets;
    const gone = or(
      and(
        eq(q.kind, "wallet"),
        notExists(
          db
            .select({ one: sql`1` })
            .from(aiWallets)
            .where(eq(aiWallets.walletId, q.id)),
        ),
      ),
      and(
        eq(q.kind, "profile"),
        notExists(
          db
            .select({ one: sql`1` })
            .from(users)
            .where(eq(users.id, q.id)),
        ),
      ),
    );
    const rows: readonly Queued[] = yield* Effect.tryPromise(() =>
      db
        .select({ kind: q.kind, id: q.id, queuedAt: q.queuedAt })
        .from(q)
        .where(gone)
        .orderBy(sql`COALESCE(${q.failedAt}, ${q.queuedAt})`, asc(q.kind), asc(q.id))
        .limit(FORGETS_PER_PASS),
    );
    if (rows.length === 0) return NOTHING;

    if (ai === null) {
      count({ rows, failure: NOT_BOUND });
      yield* logFailure(rows, NOT_BOUND, at);
      return { called: 0, cleared: 0, kept: rows.length };
    }

    const sent = yield* sendAll(ai, rows, options.timeoutMs ?? FORGET_TIMEOUT_MS);
    for (const part of sent) {
      count(part);
      if (part.failure !== null) yield* logFailure(part.rows, part.failure, at);
    }
    const cleared = sent.flatMap((part) => (part.failure === null ? part.rows : []));
    const kept = sent.flatMap((part) => (part.failure === null ? [] : part.rows));
    yield* Effect.tryPromise(() =>
      commitBatch(db, [
        ...(cleared.length > 0 ? [db.delete(q).where(stillQueued(cleared))] : []),
        ...(kept.length > 0
          ? [db.update(q).set({ failedAt: at.epochMilliseconds }).where(stillQueued(kept))]
          : []),
      ]),
    );
    return { called: rows.length, cleared: cleared.length, kept: kept.length };
  }).pipe(
    Effect.catch((cause) =>
      Effect.logError("Musubi AI forget drain failed", safeErrorSummary(cause)).pipe(
        Effect.as(NOTHING),
      ),
    ),
    Effect.tap(({ called, cleared, kept }) =>
      Effect.annotateCurrentSpan({ called, cleared, kept }),
    ),
    Effect.withSpan("musubi_ai.forgets.drain"),
  );
