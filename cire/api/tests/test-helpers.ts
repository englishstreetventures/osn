import { families, weddings } from "@cire/db";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { Db } from "../src/db";
import { DbService, driverErrorText } from "../src/db";
import type { TestDb } from "../src/db/setup";
import { sessionService } from "../src/services/session";
import type { Tier } from "../src/services/tiers";

/** Default `cf-connecting-ip` injected for tests — simulates the Cloudflare edge
 *  so the fail-closed rate limiter resolves a real IP instead of denying. */
export const TEST_CF_IP = "203.0.113.7";

/** Default `Origin` injected for tests — matches `createApp`'s default
 *  `webOrigin` allowlist so the CSRF origin guard lets state-changing
 *  requests through unless a test deliberately overrides it. */
export const TEST_ORIGIN = "http://localhost:4321";

/**
 * Sends a request to an Elysia app by path (Hono's `app.request` equivalent —
 * Elysia's fetch wants an absolute URL).
 *
 * Injects, unless the caller already set them:
 *  - `cf-connecting-ip` — the fail-closed limiter denies requests with no
 *    resolvable Cloudflare IP, so tests must present one.
 *  - `Origin` — the CSRF origin guard 403s state-changing requests whose
 *    Origin isn't allowlisted; the default matches `createApp`'s default origin.
 * Centralising both here keeps individual tests clean.
 */
export function appRequest(
  app: { fetch: (request: Request) => Response | Promise<Response> },
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", TEST_CF_IP);
  if (!headers.has("origin")) headers.set("origin", TEST_ORIGIN);
  return Promise.resolve(app.fetch(new Request(`http://localhost${path}`, { ...init, headers })));
}

/**
 * A parsed JSON value. Response bodies in tests are asserted with
 * `expect(await jsonBody(res)).toEqual(...)` — `expect(x)` is overloaded, and
 * bun-types' `Response.json(): Promise<any>` resolves the first overload,
 * `(actual?: never) => Matchers<undefined>`, instead of the generic one, so
 * that assertion fails to typecheck against anything but `undefined`.
 * `JsonValue` isn't assignable to `never`, so it skips straight to the
 * generic overload.
 */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export function jsonBody(res: Response): Promise<JsonValue> {
  return res.json();
}

/**
 * Builds a `globalThis.fetch`-assignable mock. A plain async-function literal
 * isn't structurally `typeof fetch` — the real `fetch` carries a `preconnect`
 * method the literal lacks — so `Object.assign` attaches a no-op one instead
 * of casting through `unknown`.
 */
export function mockFetch(
  impl: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>,
): typeof fetch {
  return Object.assign(impl, { preconnect: () => {} });
}

/**
 * Wraps an Effect as a bun:test-compatible callback.
 * Usage: it('name', eff(Effect.gen(function*() { ... })))
 */
export function eff<A>(effect: Effect.Effect<A, unknown, never>): () => Promise<A> {
  return () => Effect.runPromise(effect);
}

/**
 * Same as eff but provides a Layer before running.
 * Usage: it('name', effWith(TestDbLayer)(Effect.gen(function*() { ... })))
 */
export function effWith<R>(layer: Layer.Layer<R>) {
  return <A>(effect: Effect.Effect<A, unknown, R>): (() => Promise<A>) =>
    () =>
      Effect.runPromise(effect.pipe(Effect.provide(layer)));
}

/**
 * Wraps a real `Db` so every call to `.select()` is counted — the entry
 * point of every read query this codebase issues (`dbQuery(() =>
 * db.select()...all())`). Nothing in the test suite mocks the driver (real
 * bun:sqlite backs every test `Db`), so this is the mechanism for proving a
 * "this many D1 round trips" claim: count `.select()` invocations rather than
 * assert on a call log no service exposes. Built via prototype delegation
 * (`Object.create(db)` plus one overridden own property) rather than a
 * `Proxy` + `Reflect.get`, so every other method (`.insert`/`.update`/
 * `.delete`/`.$client`/…) keeps its real, typed behaviour untouched.
 */
export function countingDb(db: Db) {
  let n = 0;
  const counted: Db = Object.create(db);
  Object.defineProperty(counted, "select", {
    enumerable: true,
    value: (fields?: Parameters<typeof db.select>[0]) => {
      n++;
      return fields === undefined ? db.select() : db.select(fields);
    },
  });
  return { db: counted, selectCount: () => n };
}

/** One SQL statement the driver prepared, and the rows it handed back. */
export interface RecordedStatement {
  sql: string;
  /** The values bound when it ran. */
  params: unknown[];
  /** Rows returned by each `values()`/`all()` call on it (none for a write). */
  rowCounts: number[];
}

/**
 * The database's reason for refusing `write`, read through every `cause`:
 * drizzle wraps a failed statement in `DrizzleQueryError` on bun:sqlite as on
 * D1, so the constraint text sits below the outer message. Throws when `write`
 * does not fail, so a refusal test cannot pass on a write that went through.
 */
export function refusal(write: () => unknown): string {
  try {
    write();
  } catch (error) {
    return driverErrorText(error);
  }
  throw new Error("expected the database to refuse the write, and it accepted it");
}

/**
 * Records every statement the bun:sqlite client prepares from here on, with
 * the number of rows each read returned. `countingDb` counts `.select()` calls,
 * which is not the same thing: a `unionAll` of two selects is one statement and
 * one round trip. Drizzle's bun:sqlite session gets every statement through
 * `client.query` and reads rows through the statement's `values()` or
 * `all()`, so shadowing `query` on the client instance sees all of it. The
 * shadow prepares a fresh statement each time rather than calling `query`:
 * Bun caches what `query` returns, and wrapping a cached statement's reads
 * again on every call would count each row once per earlier call.
 *
 * Takes the concrete test handle (`createDb`'s return), because the service
 * `Db` type does not surface `$client`. Install it after seeding, or the seed's
 * own inserts are recorded too.
 */
export function recordStatements(db: TestDb): RecordedStatement[] {
  const client = db.$client;
  const prepare = client.prepare.bind(client);
  const recorded: RecordedStatement[] = [];
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      const statement = prepare(sql);
      for (const read of ["values", "all"] as const) {
        const original = statement[read].bind(statement);
        Object.defineProperty(statement, read, {
          configurable: true,
          value: (...params: Parameters<typeof original>) => {
            const rows = original(...params);
            recorded.push({ sql, params, rowCounts: [rows.length] });
            return rows;
          },
        });
      }
      for (const write of ["run", "get"] as const) {
        const original = statement[write].bind(statement) as (...p: unknown[]) => unknown;
        Object.defineProperty(statement, write, {
          configurable: true,
          value: (...params: unknown[]) => {
            recorded.push({ sql, params, rowCounts: [] });
            return original(...params);
          },
        });
      }
      return statement;
    },
  });
  return recorded;
}

/** Each recorded statement as its verb and the first table it names. */
export const statementShapes = (statements: { sql: string }[]) =>
  statements.map(
    ({ sql }) => `${sql.split(" ")[0]} ${/(?:from|into|update) "(\w+)"/.exec(sql)?.[1]}`,
  );

/**
 * Makes every statement whose SQL `matches` fail from here on, as a database
 * would: the driver throws when the statement is prepared, so the query
 * rejects. Same mechanism as {@link recordStatements} — drizzle's bun:sqlite
 * session gets every statement through `client.query` — and the same rule:
 * takes the concrete test handle, and is installed after seeding. `failed()`
 * says how many statements it failed, so a test can show its failure was the
 * one hit; `restore()` puts the driver back, for a test that runs again once
 * the database has recovered.
 */
export function failStatements(
  db: TestDb,
  matches: (sql: string) => boolean,
): { failed: () => number; restore: () => void } {
  const client = db.$client;
  const own = Object.getOwnPropertyDescriptor(client, "query");
  const prepare = client.prepare.bind(client);
  let failed = 0;
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      if (matches(sql)) {
        failed += 1;
        throw new Error("injected database failure");
      }
      return prepare(sql);
    },
  });
  return {
    failed: () => failed,
    restore: () => {
      if (own) Object.defineProperty(client, "query", own);
      else Reflect.deleteProperty(client, "query");
    },
  };
}

/**
 * From here on, each statement whose SQL `matches` runs and then throws: a
 * write that committed but whose answer was lost, as a D1 batch can commit and
 * the Worker still see an error. For a statement inside a batch the throw waits
 * until the whole batch has committed. `failed()` counts the throws;
 * `restore()` puts the driver back.
 */
export function failAfterRunning(
  db: TestDb,
  matches: (sql: string) => boolean,
): { failed: () => number; restore: () => void } {
  const client = db.$client;
  const own = Object.getOwnPropertyDescriptor(client, "query");
  const prepare = client.prepare.bind(client);
  const transaction = db.transaction.bind(db);
  let failed = 0;
  let answerLost = false;
  const loseAnswer = () => {
    failed += 1;
    throw new Error("injected failure after the write ran");
  };
  Object.defineProperty(db, "transaction", {
    configurable: true,
    value: (...args: Parameters<typeof transaction>) => {
      answerLost = false;
      const results = transaction(...args);
      return answerLost ? loseAnswer() : results;
    },
  });
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      const statement = prepare(sql);
      if (!matches(sql)) return statement;
      for (const method of ["run", "all", "get", "values"] as const) {
        const original = statement[method].bind(statement) as (...params: unknown[]) => unknown;
        Object.defineProperty(statement, method, {
          configurable: true,
          value: (...params: unknown[]) => {
            const result = original(...params);
            if (!client.inTransaction) return loseAnswer();
            answerLost = true;
            return result;
          },
        });
      }
      return statement;
    },
  });
  return {
    failed: () => failed,
    restore: () => {
      Reflect.deleteProperty(db, "transaction");
      if (own) Object.defineProperty(client, "query", own);
      else Reflect.deleteProperty(client, "query");
    },
  };
}

/**
 * From here on, a statement `db` runs that fails, fails the way a single
 * statement fails on D1, as drizzle's `DrizzleQueryError`, whose message
 * names only the statement, around a `D1_ERROR: <reason>` error, around the
 * database's own error. Drizzle's bun:sqlite session already wraps a failed
 * statement in `DrizzleQueryError`, with the database's error straight on its
 * `cause`; this adds the layer D1's driver puts between them. Code that reads
 * the reason from `String(error)` misses it either way; `driverErrorText`
 * reads it from both.
 *
 * Every statement is reshaped, those `commitBatch` runs in a bun:sqlite
 * transaction included, whereas a failed D1 `batch()` throws the `D1_ERROR`
 * error bare, with no `DrizzleQueryError` around it.
 */
export function failLikeD1(db: TestDb): void {
  const client = db.$client;
  const prepare = client.prepare.bind(client);
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      const statement = prepare(sql);
      for (const method of ["run", "all", "get", "values"] as const) {
        const original = statement[method].bind(statement) as (...params: unknown[]) => unknown;
        Object.defineProperty(statement, method, {
          configurable: true,
          value: (...params: unknown[]) => {
            try {
              return original(...params);
            } catch (error) {
              const reason = error instanceof Error ? error.message : String(error);
              throw new Error(`D1_ERROR: ${reason}`, { cause: error });
            }
          },
        });
      }
      return statement;
    },
  });
}

/**
 * Runs `write` once, just before `db` next prepares a statement whose SQL
 * matches `pattern`: another request's write landing between this request's
 * read and its own write. Drizzle prepares a query when it runs it, so every
 * statement before the matching one has run by then, except in a batch: that
 * prepares all its statements before the first runs, so `write` lands before
 * the whole batch and outside its transaction, wherever in it the match is. No
 * write can land between two statements of a batch, here or on D1.
 *
 * `write` may go through `db`, even with a statement `pattern` matches: the
 * hook is spent before `write` runs. Statements go on to whatever `query` the
 * client had when this was installed, so a hook installed before it, such as
 * `failLikeD1`, still applies.
 */
export function beforeStatement(db: TestDb, pattern: RegExp, write: () => void): void {
  const client = db.$client;
  const query = client.query.bind(client);
  let spent = false;
  Object.defineProperty(client, "query", {
    configurable: true,
    value: (sql: string) => {
      if (!spent && pattern.test(sql)) {
        spent = true;
        write();
      }
      return query(sql);
    },
  });
}

/**
 * Runs `write` once, just after `db` next commits a batch: another request's
 * write landing between this request's batch and whatever it does next.
 */
export function afterBatch(db: TestDb, write: () => void): void {
  const transaction = db.transaction.bind(db);
  let spent = false;
  Object.defineProperty(db, "transaction", {
    configurable: true,
    value: (...args: Parameters<TestDb["transaction"]>) => {
      const results = transaction(...args);
      if (!spent) {
        spent = true;
        write();
      }
      return results;
    },
  });
}

/** A session for `familyId` on the code it has now, as a claim of that code mints it. */
export const mintSession = (
  familyId: string,
  ...rest: [ttlSeconds?: number, memberGuestId?: string | null]
) =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const row = yield* Effect.promise(() =>
      Promise.resolve(
        db
          .select({ publicId: families.publicId })
          .from(families)
          .where(eq(families.id, familyId))
          .get(),
      ),
    );
    return yield* sessionService.create({ familyId, publicId: row?.publicId ?? "" }, ...rest);
  });

/**
 * How many parameters a recorded statement binds. Drizzle's SQLite dialect
 * writes each one as a bare `?` and never inlines a value, so counting them is
 * exact. D1 refuses a statement over 100 and bun:sqlite does not, so a test
 * asserts this count rather than waiting for a query to fail.
 */
export function boundParameterCount(sql: string): number {
  return sql.split("?").length - 1;
}

/**
 * Put a wedding on a plan tier, outright — up or down, and with no attribution.
 * A test seeds a tier the way an operator would set it, so the module it is
 * about is reachable; the grant path's own rules are tested where they live.
 * Every wedding starts on `ivory`, where budget, checklist, registry and
 * vendors all answer 402.
 */
export function setTier(db: Db, weddingId: string, tier: Tier): void {
  void db.update(weddings).set({ tier }).where(eq(weddings.id, weddingId)).run();
}
