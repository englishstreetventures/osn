import { afterAll, beforeEach, describe, expect, it, setDefaultTimeout, spyOn } from "bun:test";

import type {
  D1Database as DrizzleD1,
  ExecutionContext,
  R2Bucket,
  ScheduledController,
} from "@cloudflare/workers-types";
import { createSchemaSql } from "@osn/db/testing";
import { Miniflare } from "miniflare";

import { handler, type Env } from "../../src/index";
import { _resetOutboundKeyForTests } from "../../src/lib/outbound-arc";

/**
 * The 6-hourly cron's deletion sweeps on real D1, through the Worker's own
 * `scheduled` handler: each run erases at most `OSN_DELETION_FANOUT_MAX_JOBS`
 * accounts, 4 when the setting is unset or not a whole number from 1 to 200 —
 * the number the Workers Free query budget rests on — and deletion app
 * settings that cannot be right skip the fan-out alone, never the hard delete.
 */

const MF_TIMEOUT_MS = 30_000;
setDefaultTimeout(MF_TIMEOUT_MS);

let mf: Miniflare | undefined;
let d1: DrizzleD1;

beforeEach(async () => {
  // The outbound key is module state; each run starts as a fresh isolate does.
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
});

afterAll(async () => {
  await mf?.dispose();
});

const DAY = 86_400;

/**
 * An account whose deletion window passed a day ago, its job marked done by
 * every app (`ready`) or still pending at every app.
 */
async function dueAccount(name: string, ready: boolean): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const mark = ready ? now - DAY : null;
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, 0, 0, ?4)`,
      )
      .bind(`acc_${name}`, `${name}@example.com`, `pku_${name}`, now - 8 * DAY),
    d1
      .prepare(
        `INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, pulse_done_at, zap_done_at, cire_done_at)
         VALUES (?1, ?2, ?3, ?4, ?4, ?4)`,
      )
      .bind(`acc_${name}`, now - 8 * DAY, now - DAY, mark),
  ]);
}

const accountsLeft = async (): Promise<number> =>
  (await d1.prepare("SELECT count(*) AS n FROM accounts").first<{ n: number }>())?.n ?? -1;

const marksOf = async (name: string) =>
  d1
    .prepare(
      "SELECT pulse_done_at AS pulse, zap_done_at AS zap, cire_done_at AS cire FROM deletion_jobs WHERE account_id = ?",
    )
    .bind(`acc_${name}`)
    .first<{ pulse: number | null; zap: number | null; cire: number | null }>();

/** What one cron run logged, each line as the console got it. */
async function logsOf(env: Partial<Env>): Promise<string> {
  const lines: string[] = [];
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
    spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(
        args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "),
      );
    }),
  );
  try {
    await runCron(env);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return lines.join("\n");
}

async function runCron(env: Partial<Env>): Promise<void> {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => pending.push(p),
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
  const event = { scheduledTime: Date.now(), cron: "0 */6 * * *", noRetry: () => {} };
  await handler.scheduled(
    event as unknown as ScheduledController,
    { DB: d1, OSN_ENV: "local", ...env } as Env,
    ctx,
  );
  await Promise.all(pending);
}

describe("the cron's deletion sweeps on D1", () => {
  it.each([
    ["unset", undefined, 4],
    ["not a whole number", "abc", 4],
    ["zero", "0", 4],
    ["2", "2", 2],
  ])(
    "with OSN_DELETION_FANOUT_MAX_JOBS %s, erases at most that many accounts a run",
    async (_label, setting, erased) => {
      for (const n of [1, 2, 3, 4, 5]) await dueAccount(`cap${n}`, true);
      await runCron({ OSN_DELETION_FANOUT_MAX_JOBS: setting });
      expect(await accountsLeft()).toBe(5 - erased);
    },
  );

  it("skips the fan-out, and still runs the hard delete, when the deletion app settings are wrong", async () => {
    await dueAccount("done", true);
    await dueAccount("waiting", false);
    await runCron({ OSN_DELETION_ABSENT_APPS: "nope" });
    // The hard delete ran: the account every app was done with is gone.
    expect(await accountsLeft()).toBe(1);
    // The fan-out did not: on a local run it would have marked both apps skipped.
    expect(await marksOf("waiting")).toEqual({ pulse: null, zap: null, cire: null });

    await runCron({});
    const marked = await marksOf("waiting");
    expect(marked?.pulse).toBeGreaterThan(0);
    expect(marked?.zap).toBeGreaterThan(0);
    expect(marked?.cire).toBeGreaterThan(0);
  });

  // The operator stops the deletion sweeps before a database restore, so no
  // job the restore brought back is purged before the recorded withdrawals
  // are applied again (wiki/compliance/backup-dr.md).
  it("runs neither deletion sweep while the stop object is in the bucket, and both once it is gone", async () => {
    const bucket = (await mf!.getR2Bucket("DELETION_RECORDS")) as unknown as R2Bucket;
    await dueAccount("held", true);
    await dueAccount("pending", false);
    await bucket.put("sweep/stop", "restore");
    const fresh = await logsOf({ DELETION_RECORDS: bucket as unknown as Env["DELETION_RECORDS"] });
    expect(fresh).toMatch(/WARN[^\n]*deletion sweeps stopped/);
    expect(fresh).not.toMatch(/ERROR[^\n]*deletion sweeps stopped/);
    expect(await accountsLeft()).toBe(2);
    expect(await marksOf("pending")).toEqual({ pulse: null, zap: null, cire: null });
    // The other jobs of the run still ran: the outbound key was published.
    const keys = await d1
      .prepare("SELECT count(*) AS n FROM arc_outbound_keys")
      .first<{ n: number }>();
    expect(keys?.n).toBe(1);

    await bucket.delete("sweep/stop");
    await runCron({ DELETION_RECORDS: bucket as unknown as Env["DELETION_RECORDS"] });
    expect(await accountsLeft()).toBe(1);
    expect((await marksOf("pending"))?.zap).toBeGreaterThan(0);
  });

  it("runs neither deletion sweep when the bucket fails or never answers whether the stop is there, and still runs the others", async () => {
    await dueAccount("held", true);
    const failing = {
      head: () => Promise.reject(new Error("r2 down")),
    } as unknown as Env["DELETION_RECORDS"];
    expect(await logsOf({ DELETION_RECORDS: failing })).toMatch(
      /ERROR[^\n]*deletion sweep stop unreadable/,
    );
    expect(await accountsLeft()).toBe(1);
    // A stop a day old or more logs at error level: the runbook's limit.
    const dayOld = {
      head: async () => ({ uploaded: new Date(Date.now() - 2 * 86_400_000) }),
    } as unknown as Env["DELETION_RECORDS"];
    expect(await logsOf({ DELETION_RECORDS: dayOld })).toMatch(
      /ERROR[^\n]*deletion sweeps stopped/,
    );
    // A head that never answers: the deletion sweeps give up waiting after
    // the stop's timeout, and the outbound key was published meanwhile.
    const hanging = { head: () => new Promise(() => {}) } as unknown as Env["DELETION_RECORDS"];
    await runCron({ DELETION_RECORDS: hanging });
    expect(await accountsLeft()).toBe(1);
    const keys = await d1
      .prepare("SELECT count(*) AS n FROM arc_outbound_keys")
      .first<{ n: number }>();
    expect(keys?.n).toBe(1);
  });

  it("runs neither deletion sweep on a deployed tier whose bucket binding is missing", async () => {
    await dueAccount("unbound", true);
    expect(await logsOf({ OSN_ENV: "dev" })).toMatch(/ERROR[^\n]*deletion sweep stop unreadable/);
    expect(await accountsLeft()).toBe(1);
  });

  // A replay after a database restore holds every job that stood at the
  // restore point until the operator releases it (services/deletion-replay.ts).
  it("neither fans out nor erases a held job, and takes the unheld jobs beside it", async () => {
    await dueAccount("heldready", true);
    await dueAccount("heldwaiting", false);
    await dueAccount("freeready", true);
    await dueAccount("freewaiting", false);
    await d1
      .prepare(
        "UPDATE deletion_jobs SET replay_hold = lower(hex(randomblob(16))), replay_since = 1 WHERE account_id IN ('acc_heldready', 'acc_heldwaiting')",
      )
      .run();
    const said = await logsOf({});
    // Every run says how many due jobs are held, and leaves them out of the
    // overdue age the fan-out reports.
    expect(said).toMatch(/account\.deletion jobs held after a restore[\s\S]*held[^0-9]*2/);
    const left = await d1.prepare("SELECT id FROM accounts ORDER BY id").all<{ id: string }>();
    expect(left.results.map((r) => r.id)).toEqual([
      "acc_freewaiting",
      "acc_heldready",
      "acc_heldwaiting",
    ]);
    expect(await marksOf("heldwaiting")).toEqual({ pulse: null, zap: null, cire: null });
    expect((await marksOf("freewaiting"))?.zap).toBeGreaterThan(0);
    const claimed = await d1
      .prepare(
        "SELECT count(*) AS n FROM deletion_jobs WHERE purge_started_at IS NOT NULL AND replay_hold IS NOT NULL",
      )
      .first<{ n: number }>();
    expect(claimed?.n).toBe(0);

    // Released, the next run takes it.
    await d1
      .prepare("UPDATE deletion_jobs SET replay_hold = NULL WHERE account_id = 'acc_heldready'")
      .run();
    await runCron({});
    expect(
      await d1.prepare("SELECT 1 FROM accounts WHERE id = 'acc_heldready'").first(),
    ).toBeNull();
  });

  it("publishes the isolate's outbound ARC key on a run with nothing to sweep", async () => {
    await runCron({});
    const keys = await d1
      .prepare("SELECT count(*) AS n FROM arc_outbound_keys")
      .first<{ n: number }>();
    expect(keys?.n).toBe(1);
  });
});

/**
 * After the hard delete, the cron sends the billing Worker a forget for each
 * organisation a deletion queued, the hard delete's own among them, and
 * deletes a row once the Worker answers `ok: true`. It waits on the
 * operator's stop object as the deletion sweeps do.
 */
describe("the cron's billing forget, on D1", () => {
  /** A billing Worker binding that holds `held` and records each forget. */
  function billingWorker(held: string[]) {
    const holding = new Set(held);
    const calls: string[] = [];
    const binding = {
      forget: async (ref: string) => {
        calls.push(ref);
        return { ok: true, forgotten: holding.delete(ref) };
      },
    };
    return { calls, holding, binding: binding as unknown as Env["BILLING"] };
  }

  /** `acc_<name>`'s profile, `usr_<name>`, owns `org_<name>`, with no other member. */
  async function ownsOrganisation(name: string): Promise<void> {
    await d1.batch([
      d1
        .prepare(
          `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?1, ?2, ?3, 1, 0, 0)`,
        )
        .bind(`usr_${name}`, `acc_${name}`, `deleted_${name}`),
      d1
        .prepare(
          `INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 0, 0)`,
        )
        .bind(`org_${name}`, `${name}org`, `Org ${name}`, `usr_${name}`),
      d1
        .prepare(
          `INSERT INTO organisation_members (id, organisation_id, profile_id, role, created_at) VALUES (?1, ?2, ?3, 'admin', 1)`,
        )
        .bind(`orgm_${name}`, `org_${name}`, `usr_${name}`),
    ]);
  }

  const queuedNow = async (): Promise<string[]> =>
    (
      await d1
        .prepare("SELECT organisation_id AS id FROM organisation_billing_forgets ORDER BY id")
        .all<{ id: string }>()
    ).results.map((row) => row.id);

  const ISSUER = "https://id.musubi.social/";
  const ref = (orgId: string) => `https://id.musubi.social:${orgId}`;

  it("forgets the billing of the organisation the hard delete removed, and of no live one", async () => {
    await dueAccount("gone", true);
    await ownsOrganisation("gone");
    // An account with no deletion pending, whose organisation stays.
    await d1
      .prepare(
        "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at) VALUES ('acc_live', 'live@example.com', 'pku_live', 0, 0)",
      )
      .run();
    await ownsOrganisation("live");
    const billing = billingWorker([ref("org_gone"), ref("org_live")]);

    await runCron({ BILLING: billing.binding, OSN_ISSUER_URL: ISSUER });

    expect(billing.calls).toEqual([ref("org_gone")]);
    expect(await queuedNow()).toEqual([]);
    expect([...billing.holding]).toEqual([ref("org_live")]);
  });

  it.each([
    [undefined, 8],
    ["3", 20],
    ["9", 8],
  ] as const)(
    "with OSN_BILLING_FORGET_MAX_PASSES %s, sends %i of 20 queued forgets a run",
    async (setting, sent) => {
      const insert = d1.prepare(
        "INSERT INTO organisation_billing_forgets (organisation_id, queued_at) VALUES (?1, ?2)",
      );
      await d1.batch(
        Array.from({ length: 20 }, (_, i) => insert.bind(`org_q${String(i).padStart(2, "0")}`, i)),
      );
      const billing = billingWorker([]);

      await runCron({
        BILLING: billing.binding,
        OSN_ISSUER_URL: ISSUER,
        ...(setting === undefined ? {} : { OSN_BILLING_FORGET_MAX_PASSES: setting }),
      });

      expect(billing.calls).toHaveLength(sent);
      expect(new Set(billing.calls).size).toBe(sent);
      expect(await queuedNow()).toHaveLength(20 - sent);
    },
  );

  it("sends nothing while the stop object is in the bucket, and every queued forget once it is gone", async () => {
    const bucket = (await mf!.getR2Bucket("DELETION_RECORDS")) as unknown as R2Bucket;
    await dueAccount("stopped", true);
    await ownsOrganisation("stopped");
    // An organisation its owner deleted earlier, its forget still queued.
    await d1
      .prepare(
        "INSERT INTO organisation_billing_forgets (organisation_id, queued_at) VALUES ('org_earlier', 1)",
      )
      .run();
    const billing = billingWorker([ref("org_stopped"), ref("org_earlier")]);
    const env = {
      BILLING: billing.binding,
      OSN_ISSUER_URL: ISSUER,
      DELETION_RECORDS: bucket as unknown as Env["DELETION_RECORDS"],
    };
    await bucket.put("sweep/stop", "restore");

    await runCron(env);
    expect(billing.calls).toEqual([]);
    expect(await queuedNow()).toEqual(["org_earlier"]);

    await bucket.delete("sweep/stop");
    await runCron(env);
    expect(billing.calls.toSorted()).toEqual([ref("org_earlier"), ref("org_stopped")]);
    expect(await queuedNow()).toEqual([]);
    expect(billing.holding.size).toBe(0);
  });
});

/**
 * The cron hands the hard delete its email transport and where its links
 * point: the account-deleted email reaches the provider, and an
 * organisation's heir is mailed a link on the app's first `OSN_ORIGIN`. A
 * transport that cannot be built never holds up an erasure.
 */
describe("the cron's hard delete mails, on D1", () => {
  /** A stand-in for Resend's `/emails` and `/emails/batch`, keeping what it was sent. */
  function mailStandIn() {
    const sent: Array<{ to: string[]; subject: string; text: string }> = [];
    const keep = (payload: { to?: string | string[]; subject?: string; text?: string }) =>
      sent.push({
        to: typeof payload.to === "string" ? [payload.to] : [...(payload.to ?? [])],
        subject: payload.subject ?? "",
        text: payload.text ?? "",
      });
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/emails") {
          keep((await request.json()) as Parameters<typeof keep>[0]);
          return Response.json({ id: `mail-${sent.length}` });
        }
        if (path === "/emails/batch") {
          const batch = (await request.json()) as Array<Parameters<typeof keep>[0]>;
          return Response.json({
            data: batch.map((m) => (keep(m), { id: `mail-${sent.length}` })),
          });
        }
        return new Response("not found", { status: 404 });
      },
    });
    return { sent, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
  }

  /** `acc_<name>`'s profile owns `org_<name>`, whose other member, from `acc_<name>_heir`, is an admin. */
  async function ownsOrganisationWithHeir(name: string): Promise<void> {
    await d1.batch([
      d1
        .prepare(
          `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?1, ?2, ?3, 1, 0, 0)`,
        )
        .bind(`usr_${name}`, `acc_${name}`, `deleted_${name}`),
      d1
        .prepare(
          `INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at) VALUES (?1, ?2, ?3, 0, 0)`,
        )
        .bind(`acc_${name}_heir`, `${name}.heir@example.com`, `pku_${name}_heir`),
      d1
        .prepare(
          `INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?1, ?2, ?3, 1, 0, 0)`,
        )
        .bind(`usr_${name}_heir`, `acc_${name}_heir`, `${name}_heir`),
      d1
        .prepare(
          `INSERT INTO organisations (id, handle, name, owner_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 0, 0)`,
        )
        .bind(`org_${name}`, `${name}org`, `Org ${name}`, `usr_${name}`),
      d1
        .prepare(
          `INSERT INTO organisation_members (id, organisation_id, profile_id, role, created_at) VALUES (?1, ?2, ?3, 'admin', 1)`,
        )
        .bind(`orgm_${name}_heir`, `org_${name}`, `usr_${name}_heir`),
    ]);
  }

  it("mails the account's old address and the heir, with the heir's link on the app's origin", async () => {
    const mail = mailStandIn();
    try {
      await dueAccount("mailed", true);
      await ownsOrganisationWithHeir("mailed");
      await runCron({
        RESEND_API_KEY: "re_test",
        RESEND_API_URL: mail.url,
        OSN_EMAIL_FROM: "Acme <no-reply@example.test>",
        OSN_ORIGIN: "https://app.example.test,https://other.example.test",
      });
      expect(await accountsLeft()).toBe(1);
      const deleted = mail.sent.filter((m) => m.to.includes("mailed@example.com"));
      expect(deleted.map((m) => m.subject)).toEqual(["Your Musubi account has been deleted"]);
      const heir = mail.sent.filter((m) => m.to.includes("mailed.heir@example.com"));
      expect(heir).toHaveLength(1);
      expect(heir[0]!.text).toContain("https://app.example.test/organisations/mailedorg?decline=1");
    } finally {
      mail.stop();
    }
  });

  it("erases the account when the email transport cannot be built", async () => {
    await dueAccount("nomail", true);
    // Not a loopback origin: building the transport refuses it.
    await runCron({ RESEND_API_KEY: "re_test", RESEND_API_URL: "https://mail.example.test" });
    expect(await accountsLeft()).toBe(0);
  });
});
