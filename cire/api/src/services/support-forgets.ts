import { supportForgets, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { type Cause, Duration, Effect } from "effect";

import { bound, commitBatch, type Db, dbQuery, DbService } from "../db";
import { databaseNowMs } from "../db/clock";
import {
  type SupportAsker,
  type SupportBinding,
  type SupportConfig,
  SupportDoneAnswer,
  type SupportForgetPeopleInput,
} from "../lib/support-worker";
import type { SupportOperation } from "../metrics";
import {
  askSupport,
  countdown,
  type createSupportClient,
  type SupportFailure,
  SupportRefused,
  UNREAD_TIMEOUT_MS,
} from "./support";

/** The Worker's two calls that forget, as cire-api makes them over the binding. */
export type SupportForgetBinding = Pick<SupportBinding, "forgetPeople" | "forgetSubjects">;

/** What a deletion needs of this tier's support Worker: how to reach it, and whether to queue for it (`supportExpected`). */
export interface SupportForgetting {
  readonly binding: SupportForgetBinding | null;
  readonly expected: boolean;
}

/** A person whose tickets go: those begun at `before`, the `asked_at` of their row, or earlier. */
export type ForgottenPerson = SupportForgetPeopleInput["people"][number];

/** Rows one pass reads: as many people, or weddings, as one call to the Worker takes. */
export const FORGETS_PER_PASS = 200;

/**
 * Passes one run makes at most. A pass is 4 statements and 6 calls to the
 * Worker at most, so a run is 8 and 12, beside the hand-back's 20 statements
 * and the Musubi AI endings' 15 statements and 15 calls. That bounds the
 * invocation at 43 of the 50 statements it may send, and 28 of the 32 Workers
 * it may start with its own; the costliest run its test builds sends 42.
 */
export const FORGET_PASSES = 2;

const FORGET_TIMEOUT_MS = 10_000;

const HOUR_MS = 3_600_000;

const queuedAgain = {
  target: [supportForgets.kind, supportForgets.id],
  set: {
    // WARNING: keep this later than the row's own time, even by one; a call that is out settles only the time it read.
    askedAt: sql`max(excluded.asked_at, ${supportForgets.askedAt} + 1)`,
    answeredAt: null,
    failedAt: null,
  },
};

const unasked = {
  answeredAt: bound(null, supportForgets.answeredAt),
  failedAt: bound(null, supportForgets.failedAt),
};

/**
 * The statement that queues each of `profileIds`, by the database's own clock,
 * where `which` holds. The batch that ends their data runs it, and it returns
 * what it wrote, for {@link forgetAtOnce}.
 */
export const queuePeopleForgets = (db: Db, profileIds: readonly string[], which: SQL) =>
  db
    .insert(supportForgets)
    .select(
      db
        .select({
          kind: bound("person", supportForgets.kind),
          id: sql<string>`person.value`.as(supportForgets.id.name),
          askedAt: databaseNowMs.as(supportForgets.askedAt.name),
          ...unasked,
        })
        .from(sql`json_each(${JSON.stringify([...new Set(profileIds)])}) AS person`)
        .where(which),
    )
    .onConflictDoUpdate(queuedAgain)
    .returning({ profile: supportForgets.id, before: supportForgets.askedAt });

/**
 * {@link queuePeopleForgets} for a replay, which has each person's own time
 * from the record of what ended their data. A person given twice takes the
 * later one.
 */
export const queueReplayedForgets = (db: Db, people: readonly ForgottenPerson[]) => {
  const latest = new Map<string, number>();
  for (const { profile, before } of people) {
    latest.set(profile, Math.max(before, latest.get(profile) ?? before));
  }
  return db
    .insert(supportForgets)
    .select(
      db
        .select({
          kind: bound("person", supportForgets.kind),
          id: sql<string>`json_extract(person.value, '$[0]')`.as(supportForgets.id.name),
          askedAt: sql<number>`json_extract(person.value, '$[1]')`.as(supportForgets.askedAt.name),
          ...unasked,
        })
        .from(sql`json_each(${JSON.stringify([...latest])}) AS person`)
        .where(sql`true`),
    )
    .onConflictDoUpdate(queuedAgain);
};

/** The statement that queues every wedding `which` selects, before the one that deletes it, by the database's own clock. */
export const queueWeddingForget = (db: Db, which: SQL | undefined) =>
  db
    .insert(supportForgets)
    .select(
      db
        .select({
          kind: bound("wedding", supportForgets.kind),
          id: sql<string>`${weddings.id}`.as(supportForgets.id.name),
          askedAt: databaseNowMs.as(supportForgets.askedAt.name),
          ...unasked,
        })
        .from(weddings)
        .where(which),
    )
    .onConflictDoUpdate(queuedAgain);

interface Outcome {
  readonly failure: SupportFailure | null;
  readonly refused: boolean;
}

const ask = (
  operation: Extract<SupportOperation, `forget_${string}`>,
  call: (() => ReturnType<SupportForgetBinding["forgetPeople"]>) | null,
  timeoutMs: number,
): Effect.Effect<Outcome> =>
  askSupport(operation, call, SupportDoneAnswer, timeoutMs).pipe(
    Effect.map(({ answered, failure }) => ({
      failure,
      refused: !answered.ok && answered.error !== "unavailable",
    })),
    Effect.withSpan(`cire.support.${operation}`),
  );

const askPeople = (
  support: SupportForgetBinding | null,
  people: readonly ForgottenPerson[],
  timeoutMs: number,
) => ask("forget_people", support && (() => support.forgetPeople({ people })), timeoutMs);

const askWeddings = (
  support: SupportForgetBinding | null,
  ids: readonly string[],
  timeoutMs: number,
) => ask("forget_subjects", support && (() => support.forgetSubjects({ ids })), timeoutMs);

const logForget =
  (operation: SupportOperation) =>
  ({ failure }: Outcome): Effect.Effect<void> =>
    failure === null
      ? Effect.void
      : Effect.logError("Musubi support forget failed", { operation, reason: failure });

/**
 * Asks the Worker once to forget what a deletion has just queued, for the
 * caller to run after its answer. It reads and writes nothing in the database
 * and settles nothing, so the queue asks again whatever comes of it. Never
 * fails: a call that came to nothing logs one error, with no id.
 */
export const forgetAtOnce = (
  support: SupportForgetBinding | null,
  {
    people = [],
    weddings: gone = [],
  }: { readonly people?: readonly ForgottenPerson[]; readonly weddings?: readonly string[] },
): Effect.Effect<void> =>
  Effect.all(
    [
      ...(people.length > 0
        ? [
            askPeople(support, people, FORGET_TIMEOUT_MS).pipe(
              Effect.flatMap(logForget("forget_people")),
            ),
          ]
        : []),
      ...(gone.length > 0
        ? [
            askWeddings(support, gone, FORGET_TIMEOUT_MS).pipe(
              Effect.flatMap(logForget("forget_subjects")),
            ),
          ]
        : []),
    ],
    { concurrency: 2, discard: true },
  );

/**
 * What runs before a route serves someone their tickets: where the queue holds
 * a removal of theirs, answered or not, the Worker is asked again to delete the
 * tickets it took. So a person who has signed in again is shown none of those,
 * and can write on none. The row is left to the queue. Fails `unavailable`
 * where the read of the queue runs out of time or that ask comes to nothing, so
 * nothing is served, and logs one error with no id, a line of its own for each.
 * A read that errors is a defect. Each of the two may take `timeLeft`, read as
 * it starts: 10 seconds, or what a caller's own limit has left. Reads nothing
 * where no support Worker is expected.
 */
export const forgetQueuedTickets = (
  { binding, expected }: SupportForgetting,
  profile: string,
  timeLeft: Effect.Effect<number> = Effect.succeed(FORGET_TIMEOUT_MS),
): Effect.Effect<void, SupportRefused, DbService> =>
  Effect.gen(function* () {
    if (!expected) return;
    const db = yield* DbService;
    const unavailable = new SupportRefused({ reason: "unavailable" });
    const [row] = yield* dbQuery(() =>
      db
        .select({ before: supportForgets.askedAt })
        .from(supportForgets)
        .where(and(eq(supportForgets.kind, "person"), eq(supportForgets.id, profile)))
        .all(),
    ).pipe(
      Effect.timeoutOrElse({
        duration: Duration.millis(yield* timeLeft),
        orElse: () =>
          Effect.logError("Musubi support queue read timed out").pipe(
            Effect.andThen(Effect.fail(unavailable)),
          ),
      }),
    );
    if (row === undefined) return;
    const people = [{ profile, before: row.before }];
    const { failure } = yield* askPeople(binding, people, yield* timeLeft).pipe(
      Effect.tap(logForget("forget_people")),
    );
    if (failure !== null) return yield* unavailable;
  });

/**
 * How many answers wait unread for a person, for the summary a page is drawn
 * on. {@link forgetQueuedTickets} and the count share {@link UNREAD_TIMEOUT_MS}
 * between them, however many calls they come to.
 */
export const unreadAnswers = (
  support: Pick<SupportConfig, "binding" | "expected">,
  client: Pick<ReturnType<typeof createSupportClient>, "unread">,
  asker: SupportAsker,
) =>
  Effect.gen(function* () {
    const timeLeft = yield* countdown(UNREAD_TIMEOUT_MS);
    yield* forgetQueuedTickets(support, asker.profile, timeLeft);
    return yield* client.unread(asker, yield* timeLeft);
  });

interface Queued {
  readonly kind: "person" | "wedding";
  readonly id: string;
  readonly askedAt: number;
  readonly answeredAt: number | null;
}

interface Asked extends Outcome {
  readonly rows: readonly Queued[];
}

/**
 * What the passes of one run did, but for one the database failed: rows asked
 * for, counted again in each pass that asked, rows the Worker answered
 * `ok: true`, and every row the last of them found due and got no answer for.
 * A row queued again while the Worker was asked counts as answered and not as
 * waiting, though it is due again. All are 0 when no pass was made, so
 * `waiting: 0` is then no empty queue.
 */
export interface ForgetsDrained {
  readonly called: number;
  readonly answered: number;
  readonly waiting: number;
}

interface Pass extends ForgetsDrained {
  readonly goOn: boolean;
}

const NOTHING: ForgetsDrained = { called: 0, answered: 0, waiting: 0 };

const askFor = (
  support: SupportForgetBinding,
  rows: readonly Queued[],
  timeoutMs: number,
): Effect.Effect<Asked> =>
  (rows[0]?.kind === "wedding"
    ? askWeddings(
        support,
        rows.map(({ id }) => id),
        timeoutMs,
      )
    : askPeople(
        support,
        rows.map(({ id, askedAt }) => ({ profile: id, before: askedAt })),
        timeoutMs,
      )
  ).pipe(Effect.map((outcome) => ({ rows, ...outcome })));

const askForAll = (
  support: SupportForgetBinding,
  rows: readonly Queued[],
  timeoutMs: number,
): Effect.Effect<readonly Asked[]> =>
  Effect.gen(function* () {
    if (rows.length === 0) return [];
    const whole = yield* askFor(support, rows, timeoutMs);
    if (whole.failure === null || rows.length === 1) return [whole];
    const middle = Math.ceil(rows.length / 2);
    return yield* Effect.all(
      [
        askFor(support, rows.slice(0, middle), timeoutMs),
        askFor(support, rows.slice(middle), timeoutMs),
      ],
      { concurrency: 2 },
    );
  });

const logWaiting = (
  reason: SupportFailure,
  rows: readonly Queued[],
  waiting: number,
  nowMs: number,
): Effect.Effect<void> =>
  Effect.logError("Musubi support forgets waiting", {
    reason,
    waiting,
    age_hours: Math.max(
      0,
      Math.floor((nowMs - Math.min(...rows.map(({ askedAt }) => askedAt))) / HOUR_MS),
    ),
  });

const stillQueued = (rows: readonly Queued[]): SQL =>
  sql`(${supportForgets.kind}, ${supportForgets.id}, ${supportForgets.askedAt}) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(${JSON.stringify(rows.map(({ kind, id, askedAt }) => [kind, id, askedAt]))}))`;

/** How a run goes. */
export interface ForgetsDrainOptions {
  /** Unix milliseconds. */
  readonly nowMs?: number;
  /** Asked before each pass; the run ends, its rows kept, where it answers false. */
  readonly mayRun?: Effect.Effect<boolean>;
}

const drainOnce = (
  support: SupportForgetBinding | null,
  nowMs: number,
): Effect.Effect<Pass, Cause.UnknownError, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const q = supportForgets;
    const rows = yield* Effect.tryPromise(() =>
      Promise.resolve(
        db
          .select({
            kind: q.kind,
            id: q.id,
            askedAt: q.askedAt,
            answeredAt: q.answeredAt,
            due: sql`count(*) OVER ()`.mapWith(Number),
          })
          .from(q)
          .where(or(isNull(q.answeredAt), lte(q.answeredAt, nowMs - HOUR_MS)))
          .orderBy(sql`COALESCE(${q.failedAt}, ${q.answeredAt}, ${q.askedAt})`, sql`random()`)
          .limit(FORGETS_PER_PASS)
          .all(),
      ),
    );
    const due = rows[0]?.due;
    if (due === undefined) return { ...NOTHING, goOn: false };
    if (support === null) {
      yield* logWaiting("not_bound", rows, due, nowMs);
      return { called: 0, answered: 0, waiting: due, goOn: false };
    }

    const asked = (yield* Effect.all(
      (["person", "wedding"] as const).map((kind) =>
        askForAll(
          support,
          rows.filter((row) => row.kind === kind),
          FORGET_TIMEOUT_MS,
        ),
      ),
      { concurrency: 2 },
    )).flat();
    const answered = asked.flatMap(({ rows: part, failure }) => (failure === null ? part : []));
    const failed = asked.flatMap(({ rows: part, failure }) => (failure === null ? [] : part));
    const waiting = due - answered.length;
    const reason = (
      asked.find(({ refused }) => refused) ?? asked.find(({ failure }) => failure !== null)
    )?.failure;
    if (reason) yield* logWaiting(reason, failed, waiting, nowMs);

    const first = answered.filter(({ answeredAt }) => answeredAt === null);
    const second = answered.filter(({ answeredAt }) => answeredAt !== null);
    yield* Effect.tryPromise(() =>
      commitBatch(db, [
        ...(first.length > 0
          ? [db.update(q).set({ answeredAt: nowMs, failedAt: null }).where(stillQueued(first))]
          : []),
        ...(second.length > 0 ? [db.delete(q).where(stillQueued(second))] : []),
        ...(failed.length > 0
          ? [db.update(q).set({ failedAt: nowMs }).where(stillQueued(failed))]
          : []),
      ]),
    );
    const splitsAnew = asked.some(({ rows: part, refused }) => refused && part.length > 1);
    return {
      called: rows.length,
      answered: answered.length,
      waiting,
      goOn: waiting > 0 && (answered.length > 0 || splitsAnew),
    };
  });

/**
 * One run over the queue: at most {@link FORGET_PASSES} passes of
 * {@link FORGETS_PER_PASS} rows. A row is due until the Worker has answered it
 * once, and again an hour after that: its second answer deletes it. The second
 * ask takes a ticket whose write was still under way at the first.
 *
 * A pass sends its people in one call, each with the time their data went, and
 * its weddings in another, at the same time. A call that fails is sent again as
 * two halves, once each, so a row the Worker refuses holds back half as many
 * each pass, and no row of the other kind. A row that failed comes behind every
 * one that has waited longer, and rows of one time in a random order. Then one
 * batch writes what came of it, on each row only while its `asked_at` is the
 * one read, so one queued again during the call waits for a later run.
 *
 * The run stops when no row is due, and after a pass the Worker answered
 * nothing in, unless it refused a half of more than one row. With no binding it
 * sends nothing and keeps every row. Never fails: a pass with rows the Worker
 * did not answer logs one error, with a refusal's reason before any other, how
 * many wait and no id, and a pass the database fails ends the run.
 */
export const drainSupportForgets = (
  support: SupportForgetBinding | null,
  options: ForgetsDrainOptions = {},
): Effect.Effect<ForgetsDrained, never, DbService> =>
  Effect.gen(function* () {
    const nowMs = options.nowMs ?? Temporal.Now.instant().epochMilliseconds;
    const mayRun = options.mayRun ?? Effect.succeed(true);
    let total = NOTHING;
    for (let pass = 0; pass < FORGET_PASSES; pass += 1) {
      if (!(yield* mayRun)) break;
      const done = yield* drainOnce(support, nowMs).pipe(
        Effect.catch((error) =>
          Effect.logError("Musubi support forgets drain failed", { error: error._tag }).pipe(
            Effect.as(null),
          ),
        ),
      );
      if (done === null) break;
      const { called, answered, waiting, goOn } = done;
      total = { called: total.called + called, answered: total.answered + answered, waiting };
      if (!goOn) break;
    }
    return total;
  }).pipe(
    Effect.tap(({ called, answered, waiting }) =>
      Effect.annotateCurrentSpan({ called, answered, waiting }),
    ),
    Effect.withSpan("cire.support.forgets.drain"),
  );
