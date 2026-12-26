import { AsyncLocalStorage } from "node:async_hooks";

import { Effect } from "effect";

import { metricD1SessionMissing, type D1SessionEntry } from "../metrics";
import { runCireSync } from "../observability";
import { plainBatch, withPlainErrors } from "./plain-errors";

/**
 * The half of `D1Database` that Drizzle's D1 driver actually calls.
 * `drizzle-orm@1.0.0-rc.6`'s `d1/session.js` uses `client.prepare(sql)` and
 * `client.batch(statements)` and nothing else — no `exec`, no `dump` — which is
 * also exactly what a `D1DatabaseSession` exposes. Naming the narrow type here
 * lets a session stand in for a database without pretending it is one.
 */
export type D1QueryClient = Pick<D1Database, "prepare" | "batch">;

/**
 * Sequential consistency for every request.
 *
 * @see wiki/decisions/d1-session-first-primary.md — why this is not
 * `"first-unconstrained"`.
 */
export const D1_SESSION_CONSTRAINT = "first-primary" as const;

// WARNING: a module-scope Deferred, Semaphore, Queue, Effect.cached value or daemon fiber wakes a waiting fiber in the completing request's context, so its queries ride that request's D1 session; capture the session and re-enter it with withD1Session.
const currentSession = new AsyncLocalStorage<D1QueryClient>();

/**
 * A D1 client that sends each query to the session current on the async
 * context, falling back to `fallback` (the raw binding) when there is none.
 *
 * Stable for the life of the isolate: build the Drizzle handle over this once,
 * and every request routes itself. `entry` names the Worker entry point the
 * client serves, and labels the count of queries that fell back.
 *
 * Only `prepare` is counted. Drizzle's D1 driver prepares every statement of a
 * batch through this client before calling `batch`, so the statements are
 * already counted and counting the batch too would count N as N+1.
 *
 * Every D1 handle cire-api builds goes through here, so its statements also
 * carry the errors of {@link withPlainErrors}, and its batches those of
 * {@link plainBatch}.
 */
export function createSessionRoutedClient(
  fallback: D1QueryClient,
  entry: D1SessionEntry,
): D1QueryClient {
  let warned = false;

  const onMissingSession = (): void => {
    metricD1SessionMissing(entry);
    if (warned) return;
    warned = true;
    runCireSync(
      Effect.logWarning("D1 query ran outside a session, so it went to the primary", { entry }),
    );
  };

  return {
    prepare: (query) => {
      const session = currentSession.getStore();
      if (session) return withPlainErrors(session.prepare(query));
      try {
        onMissingSession();
      } catch {}
      return withPlainErrors(fallback.prepare(query));
    },
    batch: <T>(statements: D1PreparedStatement[]) =>
      plainBatch<T>(currentSession.getStore() ?? fallback, statements),
  };
}

/**
 * Run `body` with `session` as the client every query routes to.
 *
 * Separate from {@link runInD1Session} so a caller that needs the session
 * object itself — to read `getBookmark()`, or a test asserting the routing — can
 * create it, hand it over, and still hold a reference.
 */
export function withD1Session<T>(session: D1QueryClient, body: () => T): T {
  return currentSession.run(session, body);
}

/**
 * Open a fresh D1 session on `d1` and run `body` inside it. Called once per
 * request in `fetch`, once per sweep in `scheduled`, and in `queue` once per
 * batch and once for each read that must see every write committed before it.
 *
 * `withSession()` is local object construction — no network — so this costs
 * nothing per request beyond the allocation.
 *
 * Deliberately unguarded: a D1 binding is required to have `withSession`, and a
 * binding that does not (a stub, a wrong binding type) is a misconfiguration
 * worth a loud failure rather than a silent lifetime of primary-only reads.
 */
export function runInD1Session<T>(d1: D1Database, body: () => T): T {
  return withD1Session(d1.withSession(D1_SESSION_CONSTRAINT), body);
}
