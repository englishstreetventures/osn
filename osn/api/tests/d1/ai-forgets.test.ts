import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from "bun:test";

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
import { fromEpochSeconds, now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import { _resetOutboundKeyForTests } from "../../src/lib/outbound-arc";
import { hardDeleteAccount } from "../../src/services/account-erasure";
import { walletOf } from "../../src/services/ai-wallets";
import { createAuthService } from "../../src/services/auth";
import { createProfileService } from "../../src/services/profile";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { holdQueries } from "../helpers/held-query";

setDefaultTimeout(60_000);

const DAY = 86_400;
const D1_QUERIES_A_RUN = 50;

let mf: Miniflare | undefined;
let d1: DrizzleD1;
let hold: ReturnType<typeof holdQueries>["hold"];
let layer: Layer.Layer<Db>;
let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  auth = createAuthService(await makeTestAuthConfig());
});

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

const spies: { mockRestore: () => void }[] = [];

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

function worker(answer: unknown = { ok: true }) {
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

function supportWorker(answer: unknown = { ok: true }) {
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

describe("walletOf on D1", () => {
  it("gives two requests at once the same wallet", async () => {
    await account("pair", ["pair"], false);
    const insert = hold(/^insert into "ai_wallets"/);
    const first = run(walletOf("acc_pair"));
    await insert.reached;
    const second = await run(walletOf("acc_pair"));
    insert.release();
    expect(await first).toBe(second);
    expect(await count("ai_wallets")).toBe(1);
  });
});

describe("a deletion refused inside its batch, on D1", () => {
  it("queues the profile that went and not the one the batch kept as the last", async () => {
    await account("two", ["main", "alt"]);
    const profiles = createProfileService(auth, { aiExpected: true, supportExpected: false });
    const batch = hold(/^delete from "connections"/);
    const first = run(Effect.result(profiles.deleteProfile("acc_two", "usr_main")));
    await batch.reached;
    await run(profiles.deleteProfile("acc_two", "usr_alt"));
    batch.release();
    expect((await first)._tag).toBe("Failure");
    expect(await queued()).toEqual(["usr_alt"]);
  });

  it("queues nothing for a profile that came to own an organisation first", async () => {
    await account("owner", ["stays", "owns"]);
    const profiles = createProfileService(auth, { aiExpected: true, supportExpected: false });
    const batch = hold(/^delete from "connections"/);
    const refused = run(Effect.result(profiles.deleteProfile("acc_owner", "usr_owns")));
    await batch.reached;
    await d1
      .prepare(
        "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES ('org_new', 'neworg', 'New', 'usr_owns', 0, 0)",
      )
      .run();
    batch.release();
    expect((await refused)._tag).toBe("Failure");
    expect(await queued()).toEqual([]);
  });

  it("queues nothing for an account whose hard delete rolls back", async () => {
    await account("back", ["back"]);
    await deletion("back", false);
    const now = toEpochSeconds(clockNow());
    const outcome = await run(
      Effect.result(
        hardDeleteAccount(
          { accountId: "acc_back", purgeStartedAt: now, choices: null },
          fromEpochSeconds(now),
          { aiExpected: true, supportExpected: false },
        ),
      ),
    );
    expect(outcome._tag).toBe("Failure");
    expect(await queued()).toEqual([]);
    expect(await count("ai_wallets")).toBe(1);
  });
});

describe("the cron's Musubi AI forget, on D1", () => {
  it("forgets in the same run what its hard delete queued, and nothing of a live account", async () => {
    await account("gone", ["gone", "gone2"]);
    await deletion("gone", true);
    await account("live", ["live"]);
    const ai = worker();
    await runCron({ AI: ai.AI });
    expect(
      ai.calls.map(({ wallets, profiles }) => ({ wallets, profiles: profiles.toSorted() })),
    ).toEqual([{ wallets: ["wal_gone"], profiles: ["usr_gone", "usr_gone2"] }]);
    expect(await queued()).toEqual([]);
    expect(await count("accounts")).toBe(1);
  });

  it("with the Worker expected and no binding, keeps the rows and logs an error with no id", async () => {
    await account("gone", ["gone"]);
    await deletion("gone", true);
    const lines = capturedConsole();
    await runCron({ AI_EXPECTED: "true" });
    expect(await queued()).toEqual(["usr_gone", "wal_gone"]);
    const failed = lines.filter((line) => line.includes("Musubi AI forget failed"));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatch(/ERROR/);
    expect(lines.join("\n")).not.toMatch(/usr_gone|wal_gone/);
  });

  it("where the Worker is not expected, queues the wallet and no profile", async () => {
    await account("gone", ["gone"]);
    await deletion("gone", true);
    await account("plain", ["plain"], false);
    await deletion("plain", true);
    await runCron({});
    expect(await count("accounts")).toBe(0);
    expect(await queued()).toEqual(["wal_gone"]);
  });

  it("sends nothing while the sweep stop stands, and every row once it is gone", async () => {
    const bucket = (await mf!.getR2Bucket("DELETION_RECORDS")) as unknown as R2Bucket;
    await d1
      .prepare("INSERT INTO ai_forgets (kind, id, queued_at) VALUES ('profile', 'usr_earlier', 1)")
      .run();
    await bucket.put("sweep/stop", "restore");
    const ai = worker();
    const env = { AI: ai.AI, DELETION_RECORDS: bucket as unknown as Env["DELETION_RECORDS"] };
    await runCron(env);
    expect(ai.calls).toEqual([]);
    expect(await queued()).toEqual(["usr_earlier"]);

    await bucket.delete("sweep/stop");
    await runCron(env);
    expect(ai.calls).toEqual([{ wallets: [], profiles: ["usr_earlier"] }]);
    expect(await queued()).toEqual([]);
  });
});

describe("the cron's Musubi support forget, on D1", () => {
  it("asks in the same run for what its hard delete queued and nothing of a live account, and once more an hour or more later", async () => {
    await account("gone", ["gone", "gone2"]);
    await deletion("gone", true);
    await account("live", ["live"]);
    const support = supportWorker();
    await runCron({ SUPPORT: support.SUPPORT });
    expect(support.calls).toEqual([["usr_gone", "usr_gone2"]]);
    expect(await supportQueued()).toEqual([
      ["usr_gone", true, false],
      ["usr_gone2", true, false],
    ]);
    expect(await count("accounts")).toBe(1);

    await runCron({ SUPPORT: support.SUPPORT });
    expect(support.calls).toHaveLength(1);

    await d1.prepare("UPDATE support_forgets SET answered_at = answered_at - 3600000").run();
    await runCron({ SUPPORT: support.SUPPORT });
    expect(support.calls).toHaveLength(2);
    expect(await supportQueued()).toEqual([]);
  });

  it.each([
    ["AI", { ok: false, error: "unavailable" }, { ok: true }],
    ["support", { ok: true }, { ok: false, error: "unavailable" }],
  ])(
    "goes on beside the Musubi AI forget where the %s Worker fails",
    async (_, ofAi, ofSupport) => {
      await account("gone", ["gone"]);
      await deletion("gone", true);
      const [ai, support] = [worker(ofAi), supportWorker(ofSupport)];
      await runCron({ AI: ai.AI, SUPPORT: support.SUPPORT });
      expect(await queued()).toEqual(ofAi.ok ? [] : ["usr_gone", "wal_gone"]);
      expect(await supportQueued()).toEqual([["usr_gone", ofSupport.ok, !ofSupport.ok]]);
    },
  );

  it("goes on beside the Musubi AI forget where the database refuses the AI queue's read, and the reverse", async () => {
    await d1.batch([
      d1.prepare("INSERT INTO ai_forgets (kind, id, queued_at) VALUES ('profile', 'usr_gone', 1)"),
      d1.prepare("INSERT INTO support_forgets (profile_id, queued_at) VALUES ('usr_gone', 1)"),
    ]);
    const [ai, support] = [worker(), supportWorker()];
    const env = { AI: ai.AI, SUPPORT: support.SUPPORT };
    await d1.prepare("ALTER TABLE ai_forgets RENAME TO ai_forgets_away").run();
    await runCron(env);
    expect([ai.calls.length, support.calls.length]).toEqual([0, 1]);

    await d1.prepare("ALTER TABLE ai_forgets_away RENAME TO ai_forgets").run();
    await d1.prepare("ALTER TABLE support_forgets RENAME TO support_forgets_away").run();
    await runCron(env);
    expect([ai.calls.length, support.calls.length]).toEqual([1, 1]);
  });

  it("with the Worker expected and no binding, keeps the rows and logs an error with no id", async () => {
    await account("gone", ["gone"]);
    await deletion("gone", true);
    const lines = capturedConsole();
    await runCron({ SUPPORT_EXPECTED: "true" });
    expect(await supportQueued()).toEqual([["usr_gone", false, false]]);
    const failed = lines.filter((line) => line.includes("Musubi support forget failed"));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatch(/ERROR/);
    expect(lines.join("\n")).not.toContain("usr_gone");
  });

  it("where the Worker is not expected, as on production, queues nothing", async () => {
    await account("gone", ["gone"]);
    await deletion("gone", true);
    await runCron({ AI_EXPECTED: "true" });
    expect(await count("accounts")).toBe(0);
    expect(await supportQueued()).toEqual([]);
  });

  it("sends nothing while the sweep stop stands", async () => {
    const bucket = (await mf!.getR2Bucket("DELETION_RECORDS")) as unknown as R2Bucket;
    await d1
      .prepare("INSERT INTO support_forgets (profile_id, queued_at) VALUES ('usr_earlier', 1)")
      .run();
    await bucket.put("sweep/stop", "restore");
    const support = supportWorker();
    await runCron({
      SUPPORT: support.SUPPORT,
      DELETION_RECORDS: bucket as unknown as Env["DELETION_RECORDS"],
    });
    expect(support.calls).toEqual([]);
    expect(await supportQueued()).toEqual([["usr_earlier", false, false]]);
  });
});

describe("the whole cron, on D1", () => {
  it("stays within the queries Workers Free allows a run, with every sweep at dev's caps", async () => {
    const nowSec = toEpochSeconds(clockNow());
    await account("ok", ["ok"]);
    await deletion("ok", true, 2 * DAY);
    for (const bad of ["bad1", "bad2", "bad3"]) {
      // oxlint-disable-next-line no-await-in-loop -- one database
      await account(bad, [bad]);
      // oxlint-disable-next-line no-await-in-loop -- one database
      await deletion(bad, true);
    }
    for (const waiting of ["wait1", "wait2", "wait3", "wait4", "wait5"]) {
      // oxlint-disable-next-line no-await-in-loop -- one database
      await account(waiting, [waiting]);
      // oxlint-disable-next-line no-await-in-loop -- one database
      await deletion(waiting, false);
    }
    await account("host", ["host", "guest"]);
    const many = (rows: number, insert: string) =>
      d1.prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${rows}) ${insert}`,
      );
    await d1.batch([
      d1.prepare(
        "CREATE TRIGGER keep_bad BEFORE DELETE ON accounts WHEN OLD.id LIKE 'acc_bad%' BEGIN SELECT RAISE(ABORT, 'kept'); END",
      ),
      many(
        6_000,
        "INSERT INTO rotated_sessions (token_hash, family_id, account_id, rotated_at, expires_at) SELECT 'rot_' || i, 'f', 'acc_host', 0, 1 FROM n",
      ),
      many(
        1_500,
        "INSERT INTO security_events (id, account_id, kind, created_at) SELECT 'sev_' || i, 'acc_host', 'email_changed', 1 FROM n",
      ),
      many(
        1_500,
        "INSERT INTO email_changes (id, account_id, previous_email, new_email, completed_at) SELECT 'ech_' || i, 'acc_host', 'a@example.com', 'b@example.com', 1 FROM n",
      ),
      many(
        1_500,
        "INSERT INTO handle_holds (handle, account_id, release_at, created_at) SELECT printf('%-64s', 'hold_' || i), NULL, 1, 0 FROM n",
      ),
      many(
        20,
        "INSERT INTO organisation_billing_forgets (organisation_id, queued_at) SELECT 'org_' || i, i FROM n",
      ),
      many(
        300,
        "INSERT INTO ai_forgets (kind, id, queued_at) SELECT 'profile', 'usr_gone_' || i, i FROM n",
      ),
      many(
        300,
        "INSERT INTO support_forgets (profile_id, queued_at, answered_at) SELECT 'usr_gone_' || i, i, iif(i % 2, i, NULL) FROM n",
      ),
      d1.prepare(
        "INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES ('org_host', 'hostorg', 'Host', 'usr_host', 0, 0)",
      ),
      d1
        .prepare(
          "INSERT INTO organisation_invites (id, organisation_id, profile_id, invited_by, kind, role, created_at, expires_at) VALUES ('orgi_old', 'org_host', 'usr_guest', 'usr_host', 'member', 'member', 0, ?1)",
        )
        .bind(nowSec - 1),
    ]);

    const answered = async (url: unknown): Promise<Response> =>
      String(url instanceof Request ? url.url : url).startsWith("https://zap.")
        ? Response.json({ kept: [] })
        : new Response("down", { status: 500 });
    spies.push(spyOn(globalThis, "fetch").mockImplementation(answered as unknown as typeof fetch));
    let queries = 0;
    const originals = new WeakMap<object, object>();
    const counting = <T extends object>(target: T): T => {
      const proxy = new Proxy(target, {
        get(on, key) {
          const value = Reflect.get(on, key, on) as unknown;
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            if (["run", "all", "raw", "first", "batch", "exec"].includes(String(key))) queries += 1;
            const given =
              key === "batch"
                ? [(args[0] as object[]).map((statement) => originals.get(statement) ?? statement)]
                : args;
            const answer = (value as (...a: unknown[]) => unknown).apply(on, given);
            return key === "prepare" || key === "bind" ? counting(answer as object) : answer;
          };
        },
      });
      originals.set(proxy, target);
      return proxy;
    };

    const ai = worker({ ok: false, error: "unavailable" });
    const support = supportWorker({ ok: false, error: "unavailable" });
    await runCron({
      DB: counting(d1),
      AI: ai.AI,
      SUPPORT: support.SUPPORT,
      BILLING: {
        forget: async () => ({ ok: true, forgotten: true }),
      } as unknown as Env["BILLING"],
      OSN_ISSUER_URL: "https://id.example.test",
      ZAP_API_URL: "https://zap.example.test",
      CIRE_API_URL: "https://cire.example.test",
      OSN_DELETION_ABSENT_APPS: "pulse",
    });

    expect({
      hardDeleted: await count("accounts WHERE id = 'acc_ok'"),
      hardDeletesFailed: await count("deletion_jobs WHERE hard_delete_failed_at IS NOT NULL"),
      fanOutsFailed: await count("deletion_jobs WHERE fanout_failed_at IS NOT NULL"),
      billing: await count("organisation_billing_forgets"),
      aiFailed: await count("ai_forgets WHERE failed_at IS NOT NULL"),
      aiCalls: ai.calls.length,
      supportFailed: await count("support_forgets WHERE failed_at IS NOT NULL"),
      supportCalls: support.calls.length,
      rotated: await count("rotated_sessions"),
      securityEvents: await count("security_events WHERE id LIKE 'sev_%' AND created_at = 1"),
      emailChanges: await count("email_changes"),
      handleHolds: await count("handle_holds"),
      invites: await count("organisation_invites"),
    }).toEqual({
      hardDeleted: 0,
      hardDeletesFailed: 3,
      fanOutsFailed: 4,
      billing: 12,
      aiFailed: 200,
      aiCalls: 3,
      supportFailed: 200,
      supportCalls: 3,
      rotated: 3_000,
      securityEvents: 500,
      emailChanges: 500,
      handleHolds: 500,
      invites: 0,
    });
    expect(queries).toBeGreaterThan(47);
    expect(queries).toBeLessThanOrEqual(D1_QUERIES_A_RUN);
  });
});
