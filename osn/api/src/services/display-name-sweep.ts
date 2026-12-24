import { DISPLAY_NAME_MAX_LENGTH, displayNameRefusal, trimDisplayName } from "@osn/db/display-name";
import { displayNameSweeps, users } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { rowsChanged } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import { and, asc, eq, exists, gt, isNotNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { canBatch } from "../lib/batch";
import { toDbDate } from "../lib/clock";
import { type DisplayNameSweepOutcome, metricDisplayNameSweepNames } from "../metrics";

/** The most profiles one call reads. */
export const DISPLAY_NAME_SWEEP_PAGE = 200;

/** The most names one call writes; a call stops at the profile that reaches it. */
export const DISPLAY_NAME_SWEEP_CHANGE_CAP = 25;

/**
 * The longest stored name, in UTF-8 bytes, a run reads whole. A UTF-16 code
 * unit is at most three UTF-8 bytes, so a longer name is over
 * `DISPLAY_NAME_MAX_LENGTH` however it is written, and is refused unread.
 */
export const DISPLAY_NAME_UNREAD_BYTES = DISPLAY_NAME_MAX_LENGTH * 3;

export class DisplayNameSweepDbError extends Data.TaggedError("DisplayNameSweepDbError")<{
  readonly cause: unknown;
}> {}

/** How many profiles a call decided, by what it decided, and how many names it wrote. */
export interface DisplayNameSweepCounts {
  readonly scanned: number;
  readonly kept: number;
  readonly trimmed: number;
  readonly blanked: number;
  readonly tooLong: number;
  readonly unassigned: number;
  readonly hidden: number;
  readonly marks: number;
  readonly invisible: number;
  readonly notText: number;
  /** Names this call changed; 0 in a dry run. */
  readonly written: number;
}

export type DisplayNameSweepCall =
  | {
      readonly kind: "done";
      readonly runId: string;
      readonly finished: boolean;
      readonly counts: DisplayNameSweepCounts;
    }
  | { readonly kind: "no_run" }
  | { readonly kind: "busy" };

export interface DisplayNameSweepRequest {
  readonly dryRun: boolean;
  /** The run to go on with; absent, a new run starts and ends every earlier one. */
  readonly runId?: string;
  readonly now: Temporal.Instant;
  /** A new run's id. */
  readonly newRunId: () => string;
}

const query = <A>(run: () => Promise<A>): Effect.Effect<A, DisplayNameSweepDbError> =>
  Effect.tryPromise({ try: run, catch: (cause) => new DisplayNameSweepDbError({ cause }) });

const NO_COUNTS: DisplayNameSweepCounts = {
  scanned: 0,
  kept: 0,
  trimmed: 0,
  blanked: 0,
  tooLong: 0,
  unassigned: 0,
  hidden: 0,
  marks: 0,
  invisible: 0,
  notText: 0,
  written: 0,
};

type CallCounts = { -readonly [K in keyof DisplayNameSweepCounts]: number };

const COUNT_OF = {
  kept: "kept",
  trimmed: "trimmed",
  blanked: "blanked",
  too_long: "tooLong",
  unassigned: "unassigned",
  hidden: "hidden",
  marks: "marks",
  invisible: "invisible",
  not_text: "notText",
} as const satisfies Record<DisplayNameSweepOutcome | "kept", keyof DisplayNameSweepCounts>;

const NAME = users.displayName;
const BYTES = sql`length(CAST(${NAME} AS BLOB))`;

const UNREAD = sql<"not_text" | "too_long" | "hidden" | null>`CASE
  WHEN typeof(${NAME}) <> 'text' THEN 'not_text'
  WHEN ${BYTES} > ${DISPLAY_NAME_UNREAD_BYTES} THEN 'too_long'
  WHEN instr(CAST(${NAME} AS BLOB), X'00') > 0 THEN 'hidden' END`;

const REFUSED_UNREAD = sql`(${NAME} IS NOT NULL AND (typeof(${NAME}) <> 'text' OR ${BYTES} > ${DISPLAY_NAME_UNREAD_BYTES} OR instr(CAST(${NAME} AS BLOB), X'00') > 0))`;

const READ_NAME = sql<
  string | null
>`CASE WHEN typeof(${NAME}) = 'text' AND ${BYTES} <= ${DISPLAY_NAME_UNREAD_BYTES} AND instr(CAST(${NAME} AS BLOB), X'00') = 0 THEN ${NAME} END`;

interface PageRow {
  readonly id: string;
  readonly unread: "not_text" | "too_long" | "hidden" | null;
  readonly name: string | null;
}

/** What the run does with one profile. */
type Decision =
  | { readonly outcome: "kept" }
  | {
      readonly outcome: DisplayNameSweepOutcome;
      readonly to: string | null;
      /** The name read, or null for one refused unread. */
      readonly from: string | null;
    };

/** The decision for one stored name, by the rule. */
export const decide = (row: Pick<PageRow, "unread" | "name">): Decision => {
  if (row.unread !== null) return { outcome: row.unread, to: null, from: null };
  const name = row.name ?? "";
  const refusal = displayNameRefusal(name);
  if (refusal !== undefined) return { outcome: refusal, to: null, from: name };
  const stored = trimDisplayName(name);
  if (stored === name) return { outcome: "kept" };
  return { outcome: stored === null ? "blanked" : "trimmed", to: stored, from: name };
};

const inOrder = (statements: ReadonlyArray<BatchItem<"sqlite">>): Promise<unknown[]> =>
  statements.reduce<Promise<unknown[]>>(
    async (done, statement) => [...(await done), await statement],
    Promise.resolve([]),
  );

const startRun = (dryRun: boolean, runId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const statements: [BatchItem<"sqlite">, BatchItem<"sqlite">] = [
      db.delete(displayNameSweeps),
      db.insert(displayNameSweeps).values({ runId, dryRun, cursor: "" }),
    ];
    yield* query(() => (canBatch(db) ? db.batch(statements) : inOrder(statements)));
  });

const stepRun = (
  runId: string,
  dryRun: boolean,
  now: Temporal.Instant,
): Effect.Effect<DisplayNameSweepCall, DisplayNameSweepDbError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const [run] = yield* query(() =>
      db
        .select({ cursor: displayNameSweeps.cursor })
        .from(displayNameSweeps)
        .where(and(eq(displayNameSweeps.runId, runId), eq(displayNameSweeps.dryRun, dryRun)))
        .limit(1),
    );
    if (run === undefined) return { kind: "no_run" } as const;
    const cursor = run.cursor;
    if (cursor === null) {
      return { kind: "done", runId, finished: true, counts: NO_COUNTS } as const;
    }

    const page: PageRow[] = yield* query(() =>
      db
        .select({ id: users.id, unread: UNREAD, name: READ_NAME })
        .from(users)
        .where(and(gt(users.id, cursor), isNotNull(NAME)))
        .orderBy(asc(users.id))
        .limit(DISPLAY_NAME_SWEEP_PAGE),
    );

    const counts: CallCounts = { ...NO_COUNTS };
    const changes: {
      readonly id: string;
      readonly decision: Exclude<Decision, { outcome: "kept" }>;
    }[] = [];
    let last: string | undefined;
    for (const row of page) {
      const decision = decide(row);
      counts.scanned += 1;
      counts[COUNT_OF[decision.outcome]] += 1;
      if (decision.outcome !== "kept") changes.push({ id: row.id, decision });
      last = row.id;
      if (changes.length >= DISPLAY_NAME_SWEEP_CHANGE_CAP) break;
    }
    const finished = page.length < DISPLAY_NAME_SWEEP_PAGE && counts.scanned === page.length;
    const next = finished ? null : (last ?? cursor);

    const current = exists(
      db
        .select({ one: sql`1` })
        .from(displayNameSweeps)
        .where(and(eq(displayNameSweeps.runId, runId), eq(displayNameSweeps.cursor, cursor))),
    );
    const writes: BatchItem<"sqlite">[] = dryRun
      ? []
      : changes.map(({ id, decision }) =>
          db
            .update(users)
            .set({ displayName: decision.to, updatedAt: toDbDate(now) })
            .where(
              and(
                eq(users.id, id),
                decision.from === null ? REFUSED_UNREAD : eq(NAME, decision.from),
                current,
              ),
            ),
        );
    const move = db
      .update(displayNameSweeps)
      .set({ cursor: next })
      .where(and(eq(displayNameSweeps.runId, runId), eq(displayNameSweeps.cursor, cursor)));
    const statements: BatchItem<"sqlite">[] = [...writes, move];
    const results = yield* query(() =>
      canBatch(db)
        ? db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]])
        : inOrder(statements),
    );
    if (rowsChanged(results.at(-1)) === 0) return { kind: "busy" } as const;
    counts.written = results
      .slice(0, writes.length)
      .reduce<number>((sum, result) => sum + rowsChanged(result), 0);

    const mode = dryRun ? "dry_run" : "apply";
    for (const outcome of Object.keys(COUNT_OF) as (DisplayNameSweepOutcome | "kept")[]) {
      if (outcome !== "kept") metricDisplayNameSweepNames(outcome, mode, counts[COUNT_OF[outcome]]);
    }
    return { kind: "done", runId, finished, counts } as const;
  });

/**
 * One call of the operator's display-name run: starts a run when `runId` is
 * absent, then decides the next page of profiles after its cursor and,
 * outside a dry run, writes what it decided.
 */
export const displayNameSweepCall = (
  request: DisplayNameSweepRequest,
): Effect.Effect<DisplayNameSweepCall, DisplayNameSweepDbError, Db> =>
  Effect.gen(function* () {
    let runId = request.runId;
    if (runId === undefined) {
      runId = request.newRunId();
      yield* startRun(request.dryRun, runId);
    }
    const outcome = yield* stepRun(runId, request.dryRun, request.now);
    if (outcome.kind === "done") {
      yield* Effect.logInfo("display name sweep call").pipe(
        Effect.annotateLogs({
          dry_run: request.dryRun,
          finished: outcome.finished,
          ...outcome.counts,
        }),
      );
    } else {
      yield* Effect.logWarning("display name sweep call refused").pipe(
        Effect.annotateLogs({ dry_run: request.dryRun, reason: outcome.kind }),
      );
    }
    return outcome;
  }).pipe(Effect.withSpan("display_name.sweep"));
