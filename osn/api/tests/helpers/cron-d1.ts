import { afterAll, afterEach, beforeEach, spyOn } from "bun:test";

import type {
  D1Database as DrizzleD1,
  ExecutionContext,
  R2Bucket,
  ScheduledController,
} from "@cloudflare/workers-types";
import { Db } from "@osn/db/service";
import { createSchemaSql } from "@osn/db/testing";
import { createD1Db } from "@shared/db-utils";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import { handler, type Env } from "../../src/index";
import { now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import { _resetOutboundKeyForTests } from "../../src/lib/outbound-arc";
import { holdQueries } from "./held-query";

const DAY = 86_400;

/** A Musubi AI Worker that keeps what it was asked to forget, and gives every ask `answer`. */
export function aiWorker(answer: unknown = { ok: true }) {
  const calls: { wallets: readonly string[]; profiles: readonly string[] }[] = [];
  const AI = {
    tidy: async () => ({ ok: true }),
    forget: async (asked: (typeof calls)[number]) => {
      calls.push(asked);
      return answer;
    },
  } as unknown as Env["AI"];
  return { AI, calls };
}

/** The Musubi support Worker, the same. */
export function supportWorker(answer: unknown = { ok: true }) {
  const calls: (readonly string[])[] = [];
  const SUPPORT = {
    tidy: async () => ({ ok: true }),
    forget: async ({ profiles }: { readonly profiles: readonly string[] }) => {
      calls.push(profiles.toSorted());
      return answer;
    },
  } as unknown as Env["SUPPORT"];
  return { SUPPORT, calls };
}

/**
 * osn-api's cron over a Miniflare D1 that each test gets anew, in the file that
 * calls this at its top. For the D1 tier alone: it registers `bun:test` hooks.
 */
export function cronOnD1() {
  let mf: Miniflare | undefined;
  let d1: DrizzleD1;
  let hold: ReturnType<typeof holdQueries>["hold"];
  let layer: Layer.Layer<Db>;
  const spies: { mockRestore: () => void }[] = [];

  beforeEach(async () => {
    _resetOutboundKeyForTests();
    await mf?.dispose();
    mf = new Miniflare({
      modules: true,
      script: "export default { fetch() { return new Response('ok'); } };",
      d1Databases: { DB: ":memory:" },
      r2Buckets: ["DELETION_RECORDS"],
    });
    d1 = (await mf.getD1Database("DB")) as unknown as DrizzleD1;
    for (const stmt of createSchemaSql()) {
      await d1.prepare(stmt).run();
    }
    const held = holdQueries(createD1Db(d1));
    hold = held.hold;
    layer = Layer.succeed(Db, { db: held.db });
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  afterAll(async () => {
    await mf?.dispose();
  });

  const run = <A, E>(eff: Effect.Effect<A, E, Db>): Promise<A> =>
    Effect.runPromise(eff.pipe(Effect.provide(layer)));

  async function account(name: string, profiles: readonly string[], wallet = true): Promise<void> {
    await d1.batch([
      d1
        .prepare(
          "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at) VALUES (?1, ?2, ?3, 0, 0)",
        )
        .bind(`acc_${name}`, `${name}@example.com`, `pku_${name}`),
      ...profiles.map((profile, i) =>
        d1
          .prepare(
            "INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
          )
          .bind(`usr_${profile}`, `acc_${name}`, profile, i === 0 ? 1 : 0, i + 1),
      ),
      ...(wallet
        ? [
            d1
              .prepare(
                "INSERT INTO ai_wallets (account_id, wallet_id, created_at) VALUES (?1, ?2, 0)",
              )
              .bind(`acc_${name}`, `wal_${name}`),
          ]
        : []),
    ]);
  }

  async function deletion(name: string, done: boolean, dueAt = DAY): Promise<void> {
    const now = toEpochSeconds(clockNow());
    await d1.batch([
      d1
        .prepare("UPDATE accounts SET deleted_at = ?1 WHERE id = ?2")
        .bind(now - 8 * DAY, `acc_${name}`),
      d1
        .prepare(
          "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, pulse_done_at, zap_done_at, cire_done_at) VALUES (?1, ?2, ?3, ?4, ?4, ?4)",
        )
        .bind(`acc_${name}`, now - 8 * DAY, now - dueAt, done ? now - DAY : null),
    ]);
  }

  const queued = async (): Promise<string[]> =>
    (await d1.prepare("SELECT id FROM ai_forgets ORDER BY id").all<{ id: string }>()).results.map(
      ({ id }) => id,
    );

  const supportQueued = async () =>
    (
      await d1
        .prepare(
          "SELECT profile_id AS id, answered_at IS NOT NULL AS answered, failed_at IS NOT NULL AS failed FROM support_forgets ORDER BY profile_id",
        )
        .all<{ id: string; answered: number; failed: number }>()
    ).results.map(({ id, answered, failed }) => [id, answered === 1, failed === 1]);

  const count = async (from: string): Promise<number> =>
    (await d1.prepare(`SELECT count(*) AS n FROM ${from}`).first<{ n: number }>())?.n ?? -1;

  function capturedConsole(): string[] {
    const lines: string[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      spies.push(
        spyOn(console, method).mockImplementation((...args: unknown[]) => {
          lines.push(
            args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "),
          );
        }),
      );
    }
    return lines;
  }

  async function runCron(env: Partial<Env>): Promise<void> {
    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      passThroughOnException: () => {},
      props: {},
    } as unknown as ExecutionContext;
    const event = {
      scheduledTime: clockNow().epochMilliseconds,
      cron: "0 */6 * * *",
      noRetry: () => {},
    };
    await handler.scheduled(
      event as unknown as ScheduledController,
      { DB: d1, OSN_ENV: "local", ...env } as Env,
      ctx,
    );
    await Promise.all(pending);
  }

  const answerFetch = (answer: (url: string) => Response): void => {
    const answered = async (url: unknown) => answer(String(url instanceof Request ? url.url : url));
    spies.push(spyOn(globalThis, "fetch").mockImplementation(answered as unknown as typeof fetch));
  };

  return {
    get d1() {
      return d1;
    },
    hold: (pattern: RegExp) => hold(pattern),
    bucket: async () => (await mf!.getR2Bucket("DELETION_RECORDS")) as unknown as R2Bucket,
    run,
    account,
    deletion,
    queued,
    supportQueued,
    count,
    capturedConsole,
    answerFetch,
    runCron,
  };
}
