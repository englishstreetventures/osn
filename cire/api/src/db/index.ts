import { type AnyColumn, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import type {
  AnySQLiteColumn,
  SQLiteAsyncDatabase,
  SQLiteAsyncPreparedQuery,
  SQLiteAsyncPreparedQueryConfig,
} from "drizzle-orm/sqlite-core";
import { Context, Effect } from "effect";

import type { D1QueryClient } from "./d1-session";

/**
 * The Drizzle handle threaded through every service.
 *
 * Broadened over both SQLite result kinds so the *same* query code runs against
 * two drivers:
 *  - `bun:sqlite` — synchronous; local dev (`local.ts`) + the test suite.
 *  - Cloudflare D1 — asynchronous; production (`index.ts` → `createD1Db`).
 *
 * Because the result kind is `"sync" | "async"`, `.all()` / `.get()` / `.run()`
 * resolve to `T | Promise<T>`, so callers MUST `await` every query. Awaiting a
 * synchronous bun:sqlite result is a harmless no-op; D1 returns a real Promise.
 * `unknown` for the run-result type covers bun's `void` and D1's `D1Result`.
 */
export type Db = SQLiteAsyncDatabase<"sync" | "async", unknown>;

export class DbService extends Context.Service<DbService, Db>()("DbService") {}

/**
 * Construct a Drizzle client over a Cloudflare D1 binding, or over anything that
 * answers the two methods the D1 driver calls (see {@link D1QueryClient}) — in
 * production that is the session-routing shim from `db/d1-session.ts`, so every
 * query a request makes rides one D1 session and read replicas can serve it.
 *
 * Built once per isolate in the Workers entry point (`index.ts`), because the
 * whole Elysia app graph is built with this handle baked in.
 */
export function createD1Db(client: D1QueryClient): Db {
  return drizzleD1(client as D1Database);
}

/**
 * Run a Drizzle query as an Effect, bridging the sync/async driver split.
 *
 * `.all()` / `.get()` / `.run()` return a plain value on bun:sqlite and a
 * Promise on D1; `Promise.resolve` normalises both. `await` cannot be used
 * inside `Effect.gen` generators, so reads inside a service are written
 * `yield* dbQuery(() => db.select()…all())`. A throw surfaces as a defect —
 * for writes that need a typed error, use `Effect.tryPromise` instead so the
 * failure lands in the error channel.
 */
export const dbQuery = <A>(run: () => A | Promise<A>): Effect.Effect<A> =>
  Effect.promise(() => Promise.resolve(run()));

/** See `driverErrorText` in `@shared/db-utils`; re-exported so cire's services keep one import. */
export { driverErrorText } from "@shared/db-utils";

/**
 * A reference to `column` that always renders qualified, as `"table"."column"`,
 * for a subquery that correlates to the row of the query around it.
 *
 * Drizzle writes a column that sits directly in a selected `sql` field bare —
 * `"id"`, not `"weddings"."id"` — whenever the select reads a single table.
 * Inside `EXISTS (SELECT 1 FROM other WHERE …)` a bare name binds to the
 * subquery's own table first when that table has a column of the same name, so
 * the check compares the inner row with itself and answers wrongly without an
 * error. Wrapped one level down, as here, the column renders qualified whatever
 * shape the outer select has.
 */
export const outerColumn = (column: AnyColumn): SQL => sql`${column}`;

/**
 * `value` as a bound parameter, sent through `column`'s encoder the way
 * `.values()` sends it and named for the column — for the select list of an
 * `INSERT … SELECT`, whose column list Drizzle takes from the selected keys.
 */
export const bound = <T extends AnySQLiteColumn>(value: T["_"]["data"] | null, column: T) =>
  sql`${sql.param(value, column)}`.as(column.name);

/**
 * `column` as a named member of a `UNION ALL`. It aliases by the column's own
 * name and decodes through the column, so a timestamp or JSON value comes back
 * as it does from a plain select.
 */
export const unionColumn = <T extends AnyColumn>(column: T) =>
  sql`${column}`.mapWith(column).as(column.name) as SQL.Aliased<
    T["_"]["notNull"] extends true ? T["_"]["data"] : T["_"]["data"] | null
  >;

type BatchStatements = [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];

type BatchableDb = {
  batch?: (statements: BatchStatements) => Promise<unknown[]>;
};

type LocalStatement = BatchItem<"sqlite"> & {
  prepare(): SQLiteAsyncPreparedQuery<SQLiteAsyncPreparedQueryConfig & { type: "sync" }>;
};

function runLocalBatch(db: Db, statements: BatchItem<"sqlite">[]): unknown[] {
  const prepared = (statements as LocalStatement[]).map((stmt) => stmt.prepare());
  return (db as SQLiteAsyncDatabase<"sync", unknown>).transaction(
    () => prepared.map((stmt) => stmt.execute().sync()),
    { behavior: "immediate" },
  );
}

/**
 * Commit a list of Drizzle write statements as one atomic batch: a D1 batch in
 * production, one transaction on bun:sqlite (tests/local), where
 * {@link commitBatchResults} says how. Feature-detects `.batch()` — the
 * same path the importer, retention sweep, and code-rotation services use. An
 * empty list is a no-op. The atomicity is a correctness property for callers
 * that must apply all-or-nothing (e.g. rotating a code AND revoking its sessions
 * in the same commit).
 */
export async function commitBatch(db: Db, statements: BatchItem<"sqlite">[]): Promise<void> {
  if (statements.length === 0) return;
  const batchable = db as BatchableDb;
  if (typeof batchable.batch === "function") {
    await batchable.batch(statements as BatchStatements);
    return;
  }
  runLocalBatch(db, statements);
}

/**
 * Commit statements as ONE atomic D1 batch, as {@link commitBatch} does, and
 * return every statement's result in statement order (none for an empty
 * list, which D1 would refuse): a write's run result
 * (read its change count with `rowsChanged`), a SELECT's rows. For a caller
 * that needs to know what each write did, or that reads inside the same
 * transaction it wrote in.
 *
 * Never chunked, so keep the list small; D1 refuses a batch over
 * `MAX_STATEMENTS_PER_BATCH` outright. bun:sqlite has no `.batch()`: every
 * statement is prepared, as drizzle's D1 `batch()` does first, then all of them
 * run in order in one synchronous transaction, so no other request's write
 * lands among them and a statement that fails undoes the ones before it. Its
 * error is the failed statement's own `DrizzleQueryError`, where a D1 batch
 * throws the database's error bare; `driverErrorText` reads both. bun:sqlite
 * takes statements D1 refuses, so D1's limits show only on the Miniflare tier.
 */
export async function commitBatchResults(
  db: Db,
  statements: BatchItem<"sqlite">[],
): Promise<unknown[]> {
  if (statements.length === 0) return [];
  const batchable = db as BatchableDb;
  if (typeof batchable.batch === "function") {
    return batchable.batch(statements as BatchStatements);
  }
  return runLocalBatch(db, statements);
}

/**
 * D1 Free-tier ceiling on statements per `batch()` invocation. Callers whose
 * write set can grow with data volume must chunk beneath it — a single
 * over-limit batch fails outright. Mirrored by the importer's write-set
 * chunking (`services/import.ts`).
 */
export const MAX_STATEMENTS_PER_BATCH = 50;

/**
 * Whether a group of `size` statements starts a new chunk when the chunk being
 * filled holds `fill`: it would push a non-empty chunk past
 * `MAX_STATEMENTS_PER_BATCH`. The one packing rule {@link chunkGroups} follows,
 * exported so a caller building a write set can tell which batch each of its
 * statements will commit in.
 */
export function startsNewChunk(fill: number, size: number): boolean {
  return fill > 0 && fill + size > MAX_STATEMENTS_PER_BATCH;
}

function chunkGroups(groups: BatchItem<"sqlite">[][]): BatchItem<"sqlite">[][] {
  const chunks: BatchItem<"sqlite">[][] = [];
  let chunk: BatchItem<"sqlite">[] = [];
  for (const group of groups) {
    if (startsNewChunk(chunk.length, group.length)) {
      chunks.push(chunk);
      chunk = [];
    }
    chunk.push(...group);
  }
  chunks.push(chunk);
  return chunks;
}

/**
 * Commit GROUPS of statements in batches of at most `MAX_STATEMENTS_PER_BATCH`,
 * never splitting a group across two batches. For write sets that scale with
 * data volume (one small statement-group per row — e.g. the bulk code remint's
 * [code update, session revoke] pair per family), this keeps each group atomic
 * while staying under D1's per-batch ceiling. Whole-set atomicity is
 * deliberately given up — the same trade the importer makes — so callers must
 * be shaped to tolerate a mid-run failure (each group idempotent / re-runnable).
 * A single group larger than the ceiling still commits (as its own oversized
 * batch) rather than being silently split; D1 will reject it, which is the
 * correct loud failure for an unshaped caller.
 */
export async function commitGroupedBatches(db: Db, groups: BatchItem<"sqlite">[][]): Promise<void> {
  await chunkGroups(groups).reduce<Promise<void>>(
    (chain, chunk) => chain.then(() => commitBatch(db, chunk)),
    Promise.resolve(),
  );
}

/**
 * Commit GROUPS exactly as {@link commitGroupedBatches} does, and return every
 * statement's result in statement order across all the batches, as
 * {@link commitBatchResults} returns one batch's: for a caller that needs to
 * know what each write did (read a change count with `rowsChanged`). The same
 * trade on atomicity applies.
 */
export async function commitGroupedBatchResults(
  db: Db,
  groups: BatchItem<"sqlite">[][],
): Promise<unknown[]> {
  return chunkGroups(groups).reduce<Promise<unknown[]>>(
    (chain, chunk) => chain.then(async (out) => [...out, ...(await commitBatchResults(db, chunk))]),
    Promise.resolve<unknown[]>([]),
  );
}

/**
 * The trailing read `commitGroupedBatchesReturning` appends to the write
 * batch: a Drizzle select builder, whose awaited type names the rows it answers.
 */
export type ReturningTail<T> = BatchItem<"sqlite"> & PromiseLike<T[]>;

/**
 * Commit GROUPS of statements exactly as {@link commitGroupedBatches} does,
 * then run one trailing read and return its rows — folding a read-back into
 * the same D1 round-trip as the write that produced it, instead of a second
 * one after.
 *
 * The tail rides in the FINAL chunk when it fits under
 * `MAX_STATEMENTS_PER_BATCH`; if appending it would push that chunk over the
 * ceiling, it ships as its own trailing batch instead. Either way it ends up
 * the last statement of the last batch actually sent, so its rows are always
 * `results.at(-1)` of that batch — D1 returns one result per statement, and
 * `drizzle-orm@1.0.0-rc.6`'s `d1/session` `batch` maps a SELECT's element to
 * its rows. Correctness never depends on the tail sharing a
 * batch with the writes (every earlier batch is already committed by the
 * time the next one runs) — only the saved round-trip does.
 *
 * bun:sqlite takes the same chunks, each one transaction, as
 * {@link commitBatchResults} runs them. An empty `groups` list is legal: the
 * tail still runs and still returns rows.
 *
 * Whole-set atomicity is given up beyond the ceiling, the same trade
 * `commitGroupedBatches` makes — callers must tolerate a mid-run failure
 * (each group idempotent / re-runnable).
 */
export async function commitGroupedBatchesReturning<T>(
  db: Db,
  groups: BatchItem<"sqlite">[][],
  tail: ReturningTail<T>,
): Promise<T[]> {
  const chunks = chunkGroups(groups);
  const last = chunks.pop() ?? [];
  if (last.length + 1 <= MAX_STATEMENTS_PER_BATCH) {
    chunks.push([...last, tail]);
  } else {
    chunks.push(last, [tail]);
  }

  return await chunks.reduce<Promise<T[]>>(
    (chain, c) =>
      chain.then(async () => {
        const results = await commitBatchResults(db, c);
        return results.at(-1) as T[];
      }),
    Promise.resolve<T[]>([]),
  );
}
