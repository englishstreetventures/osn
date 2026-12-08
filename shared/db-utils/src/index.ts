import type { D1Database } from "@cloudflare/workers-types";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteBunDatabase } from "drizzle-orm/bun-sqlite";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import type { SQLiteAsyncDatabase } from "drizzle-orm/sqlite-core";
import { Effect, Layer, type Context } from "effect";

/**
 * The Drizzle handle threaded through every service, broadened over both SQLite
 * result kinds so the *same* query code runs against two drivers:
 *  - `bun:sqlite` — synchronous; the `local` environment: dev servers
 *    (`makeDbLive`) and the unit-test suite (`createTestLayer()`).
 *  - Cloudflare D1 — asynchronous; the `dev` / `staging` / `prod` environments,
 *    where each API runs on Workers (`makeD1DbLive` / `createD1Db`).
 *
 * Because the result kind is `"sync" | "async"`, `.all()` / `.get()` / `.run()`
 * resolve to `T | Promise<T>`, so callers MUST `await` every query (in practice
 * via `Effect.tryPromise` / `dbQuery`). Awaiting a synchronous bun:sqlite result
 * is a harmless no-op; D1 returns a real Promise. `unknown` for the run-result
 * type covers bun's `void` and D1's `D1Result`.
 *
 * It carries no schema: queries name their tables directly, and drizzle's
 * relational query API (`db.query.*`) is unused here, so a schema type
 * parameter would promise a check nothing performs.
 */
export type Db = SQLiteAsyncDatabase<"sync" | "async", unknown>;

/**
 * How long a local bun:sqlite write waits for another connection's lock before
 * it fails with `database is locked`. Local databases use the rollback journal,
 * so a reader's lock refuses a commit; without a wait the refusal is immediate.
 * Readers here hold their lock for microseconds. bun:sqlite is synchronous, so
 * the wait blocks the event loop while it lasts.
 */
export const LOCAL_SQLITE_BUSY_TIMEOUT_MS = 5000;

/**
 * Construct a bun:sqlite-backed Drizzle client. Used by the `local` environment
 * only (dev servers and seeds, through `makeDbLive`). The concrete {@link SQLiteBunDatabase} is
 * assignable to the broadened {@link Db}, so call sites stay portable to D1.
 *
 * `drizzle-orm/bun-sqlite` is imported **dynamically** so neither it nor the
 * `bun:sqlite` module it loads enters a Cloudflare Workers bundle. The Workers
 * entry only touches `createD1Db` / `makeD1DbLive` (which use
 * `drizzle-orm/d1`); `DbLive` is evaluated at module load but `makeDbLive`
 * returns a lazy Layer that doesn't reach this function until the `local`
 * layer is actually built — which never happens on Workers. wrangler/esbuild
 * cannot resolve `bun:sqlite`, so a static import here would break every
 * Worker build.
 *
 * No code in this file refers to the `bun:sqlite` module, not even as a type:
 * Worker type-checks that have no Bun types import this file for its D1
 * helpers (`cire/api`'s `tsconfig.json` is one, and this package's own is
 * another), so drizzle opens the database from the path itself. The `drizzle-orm/bun-sqlite` type import at the top is
 * safe there only because `skipLibCheck` skips that package's `.d.ts`.
 */
export async function createDrizzleClient(dbPath: string): Promise<SQLiteBunDatabase> {
  // An indirect (non-literal) specifier so esbuild/wrangler cannot statically
  // resolve it and leaves it as a runtime import instead of pulling
  // `bun:sqlite` (Bun-only, unresolvable in workerd) into the Worker bundle.
  // This code runs only on Bun (`local` dev + tests); it is never executed on
  // Workers, so the runtime import never fires there.
  const bunSqliteDriver = "drizzle-orm/bun-sqlite";
  const { drizzle } = (await import(bunSqliteDriver)) as typeof import("drizzle-orm/bun-sqlite");
  const db = drizzle(dbPath);
  // Another process reading the file (the E2E launcher, a fixture, a seed)
  // holds a shared lock, and a commit that meets it fails at once unless a
  // busy timeout is set.
  db.$client.run(`PRAGMA busy_timeout = ${LOCAL_SQLITE_BUSY_TIMEOUT_MS}`);
  // SQLite defaults `foreign_keys` to OFF, so every reference declared in the
  // schema is unenforced on Bun while D1 enforces them. That makes the cheap,
  // fast environment the permissive one: a statement that orphans a row, or
  // deletes a parent before its children, passes the whole suite and fails on
  // deploy with `FOREIGN KEY constraint failed`. Turning it on here is what
  // makes local runs and tests agree with production about what is a legal
  // write.
  db.$client.run("PRAGMA foreign_keys = ON");
  return db;
}

export function makeDbLive<A extends { readonly db: Db }>(
  tag: Context.Key<any, A>,
  // Accepts a thunk so a caller whose path derivation is Bun-only (e.g.
  // `fileURLToPath(import.meta.url)`, which throws on workerd where
  // `import.meta.url` is undefined) can defer it INTO the lazy Layer. On the
  // Workers runtime `DbLive` is imported as a value but its layer is never
  // built (the entry uses `makeD1DbLive`), so the thunk never runs there.
  dbPath: string | (() => string),
) {
  return Layer.effect(
    tag,
    Effect.promise(
      async () =>
        ({
          db: await createDrizzleClient(typeof dbPath === "function" ? dbPath() : dbPath),
        }) as A,
    ),
  );
}

/**
 * Construct a Drizzle client over a Cloudflare D1 binding. Called per isolate in
 * a Workers entry point — Workers have no long-lived process, so the binding
 * only exists on `env` inside `fetch`. Drives the `dev` / `staging` / `prod`
 * environments.
 */
export function createD1Db(d1: D1Database): Db {
  return drizzleD1(d1);
}

/**
 * Build a `Db` service Layer over a Cloudflare D1 binding, mirroring the shape
 * of {@link makeDbLive} so Workers entry points can swap drivers with a one-line
 * change (`makeDbLive(...)` → `makeD1DbLive(...)`).
 */
export function makeD1DbLive(tag: Context.Key<any, { readonly db: Db }>, d1: D1Database) {
  return Layer.succeed(tag, { db: createD1Db(d1) });
}

/**
 * Run a Drizzle query as an Effect, bridging the sync/async driver split.
 *
 * `.all()` / `.get()` / `.run()` return a plain value on bun:sqlite and a
 * Promise on D1; `Promise.resolve` normalises both. A throw surfaces as a
 * defect — for writes that need a typed error, use `Effect.tryPromise` instead
 * so the failure lands in the error channel.
 */
export const dbQuery = <A>(run: () => A | Promise<A>): Effect.Effect<A> =>
  Effect.promise(() => Promise.resolve(run()));

/**
 * Commit a write set atomically across both drivers. D1 has no interactive
 * transaction (`db.transaction(async tx => …)`), so flows that need
 * all-or-nothing semantics build their statements up front — in FK-dependency
 * order — and hand them here:
 *  - D1 (`dev`/`staging`/`prod`): a single `db.batch([...])`. A batch IS a
 *    transaction, so this is atomic and one round-trip.
 *  - bun:sqlite (`local`/tests): no `.batch()` exists; awaited sequentially in
 *    the same order. In-process, so no round-trip cost.
 *
 * `batch` exists only on the async D1 driver, so feature-detection picks the
 * path — the same call site works on both. Mirrors the in-repo idiom first used
 * by `cire/api`'s `commitWriteSet`.
 */
type Batchable = {
  /**
   * D1 answers with one driver result per statement, in order. `commitBatch`
   * wants the write committed, not the results — so the reply is typed `void`
   * (which any return type satisfies) rather than handed on as `unknown` for a
   * caller to guess at. A call site that needs the results should reach for the
   * driver's own `batch`, which types them properly.
   */
  batch: (s: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]) => Promise<void>;
};

/**
 * True when this handle is the D1 driver, which is the only one carrying
 * `.batch()`. The broadened {@link Db} type doesn't declare it (bun:sqlite has
 * no such method), so the check is a real property probe rather than a claim
 * about the type.
 */
function supportsBatch(db: Db): db is Db & Batchable {
  return "batch" in db && typeof db.batch === "function";
}

export async function commitBatch(db: Db, statements: BatchItem<"sqlite">[]): Promise<void> {
  if (statements.length === 0) return;
  if (supportsBatch(db)) {
    // Non-empty by the guard above; TS can't narrow an array's length.
    await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    return;
  }
  // Sequential FK order, in-process — bun:sqlite has no batch. Chained rather
  // than gathered with `Promise.all`: the caller built the list children-first
  // and running it together would drop a parent out from under a child.
  await statements.reduce<Promise<unknown>>(
    (chain, stmt) => chain.then(() => stmt),
    Promise.resolve<unknown>(undefined),
  );
}

/**
 * {@link commitBatch}, answering what each statement answered, in statement
 * order: a write's run result (read its change count with {@link rowsChanged}),
 * the rows of a SELECT or of a write's `.returning()`. For a caller that must
 * know what each guarded write matched, which no read after the batch can tell
 * once another request may have written. An empty list answers `[]`.
 *
 * bun:sqlite runs the statements one at a time, outside a transaction, as
 * {@link commitBatch} does.
 */
export async function commitBatchResults(
  db: Db,
  statements: BatchItem<"sqlite">[],
): Promise<unknown[]> {
  if (statements.length === 0) return [];
  if (supportsBatch(db)) {
    // D1 answers one result per statement, in order; `Batchable` types it void.
    const results: unknown = await db.batch(
      statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
    );
    return results as unknown[];
  }
  // Chained, not gathered, for the same order as commitBatch's fallback.
  const results: unknown[] = [];
  await statements.reduce<Promise<unknown>>(
    (chain, stmt) => chain.then(async () => results.push(await stmt)),
    Promise.resolve(),
  );
  return results;
}

/**
 * The text of a failed query as the database gave it: the error's message and
 * the message of every `cause` beneath it, one per line. For code that tells
 * one constraint failure from another by its wording.
 *
 * The database's reason is not always on the outer error. A failed D1
 * `batch()` throws it directly; a failed single statement, on D1 or on
 * bun:sqlite, reaches the caller as drizzle's `DrizzleQueryError`, whose
 * message names only the statement (`Failed query: …`) and whose `cause`
 * carries `UNIQUE constraint failed: …`. Reading `error.message` alone misses
 * that case.
 *
 * For matching only: never log it or put it in a response. The `cause`
 * messages are the driver's own, and a D1 bind error names the value it could
 * not bind. Log `String(error)`, which the repository's drizzle-orm patch keeps
 * free of bound values.
 */
export function driverErrorText(error: unknown, depth = 0): string {
  // Read by shape, not `instanceof Error`: an error built in another realm
  // (Miniflare's workerd) is still an error. Bounded, so a cause chain that
  // loops back on itself still ends.
  if (depth >= 8 || typeof error !== "object" || error === null) return "";
  const parts: string[] = [];
  if ("message" in error && typeof error.message === "string") parts.push(error.message);
  if ("cause" in error) parts.push(driverErrorText(error.cause, depth + 1));
  // An Effect `Cause` keeps its failures in `reasons`, each holding its error. The
  // effect drivers fail with a Cause, so its errors must be read here too.
  if ("reasons" in error && Array.isArray(error.reasons)) {
    for (const reason of error.reasons) {
      if (typeof reason === "object" && reason !== null && "error" in reason) {
        parts.push(driverErrorText(reason.error, depth + 1));
      }
    }
  }
  return parts.filter((part) => part !== "").join("\n");
}

/**
 * Rows changed by a Drizzle write, normalised across the drivers this repo
 * runs on.
 *
 * The shape differs per driver and none of them agree:
 *
 * - bun:sqlite / better-sqlite3 → `{ changes }`
 * - libsql                      → `{ rowsAffected }`
 * - Cloudflare D1               → `{ success, meta: { changes, ... } }`
 *
 * Tests run on bun:sqlite, production runs on D1. Reading only the top-level
 * fields therefore passes every test and returns 0 for every write in
 * production — which silently inverted two of `@osn/api`'s compare-and-swap
 * gates (refresh rotation, passkey rename) into always-fail. Every
 * rows-affected check must go through here.
 */
export function rowsChanged(result: unknown): number {
  if (typeof result !== "object" || result === null) return 0;
  const r = result as {
    changes?: number;
    rowsAffected?: number;
    meta?: { changes?: number } | null;
  };
  return r.meta?.changes ?? r.changes ?? r.rowsAffected ?? 0;
}

/**
 * Search primitives (query normalisation, LIKE escaping, index-friendly handle
 * prefix ranges). Re-exported so the barrel stays the one import for DB-adjacent
 * helpers; `@shared/db-utils/search` reaches the same module without the
 * drizzle/effect graph above.
 */
export {
  escapeLike,
  handlePrefixRange,
  hasScanworthyToken,
  joinTokens,
  likeContains,
  normaliseHandleQuery,
  tokenContentLength,
  tokeniseQuery,
  tokensPrefixName,
} from "./search";

/**
 * `json_each`-backed helpers that keep a variable-length `IN (...)` list or
 * a multi-row `INSERT` under D1's 100-bound-parameter cap by binding the
 * whole array as one JSON parameter instead of one parameter per element —
 * see `jsonEach.ts` for the full rationale and the real-D1 measurements.
 */
export { insertManyViaJsonEach, jsonEachIn } from "./jsonEach";
