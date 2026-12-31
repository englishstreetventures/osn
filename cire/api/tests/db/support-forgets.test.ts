import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
} from "bun:test";

import { organiserSessions, registryRetiredAccounts, weddingHosts, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, isNotNull } from "drizzle-orm";
import { Effect } from "effect";

import { createSessionRoutedClient } from "../../src/db/d1-session";
import { createD1Db, DbService } from "../../src/db/index";
import type { Db } from "../../src/db/index";
import { DDL } from "../../src/db/setup";
import handler from "../../src/index";
import { HOURLY_CRON } from "../../src/lib/crons";
import { NO_SUPPORT } from "../../src/lib/support-worker";
import { accountErasureService } from "../../src/services/account-erasure";
import {
  HAND_BACKS_PER_RUN,
  maintenanceSweeps,
  RETIRED_HAND_BACK_AFTER_S,
} from "../../src/services/maintenance-sweeps";
import { beginTicket } from "../../src/services/support";
import { drainSupportForgets } from "../../src/services/support-forgets";
import { captureLogs } from "../test-helpers/capture-logs";
import { countingBinding, type Tally } from "../test-helpers/counting-d1";
import { ddlStatements } from "../test-helpers/ddl-statements";
import { Miniflare } from "../test-helpers/miniflare";
import { fakeForgetWorker, forgetSizeOf } from "../test-helpers/support-worker";

setDefaultTimeout(120_000);

const HOUR_MS = 3_600_000;
const HOST = "usr_forgets_host";
const COHOST = "usr_forgets_cohost";

let mf: Miniflare;
let d1: D1Database;
let bucket: R2Bucket;
let db: Db;

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
    r2Buckets: ["DELETION_RECORDS"],
  });
  d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const statement of ddlStatements(DDL)) {
    // oxlint-disable-next-line no-await-in-loop -- DDL in foreign-key order
    await d1.prepare(statement).run();
  }
  bucket = (await mf.getR2Bucket("DELETION_RECORDS")) as unknown as R2Bucket;
  db = createD1Db(createSessionRoutedClient(d1, "fetch"));
});

afterAll(async () => {
  await mf?.dispose();
});

beforeEach(async () => {
  for (const table of ["support_forgets", "ai_endings", "organiser_sessions", "weddings"]) {
    // oxlint-disable-next-line no-await-in-loop -- one table at a time
    await d1.prepare(`DELETE FROM ${table}`).run();
  }
});

afterEach(() => {
  setSystemTime();
});

const run = <A, E>(effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

interface Row {
  readonly kind: string;
  readonly id: string;
  readonly asked_at: number;
  readonly answered_at: number | null;
  readonly failed_at: number | null;
}

const rows = async () =>
  (await d1.prepare("SELECT * FROM support_forgets ORDER BY kind, id").all<Row>()).results;

async function wedding(id: string, owner: string, deletedAt: Temporal.Instant | null = null) {
  const createdAt = Temporal.Now.instant().subtract({ hours: 24 * 60 });
  await db.insert(weddings).values({
    id,
    slug: id,
    displayName: id,
    createdAt,
    updatedAt: createdAt,
    deletedAt,
  });
  await db.insert(weddingHosts).values({
    id: `whost_${id}`,
    weddingId: id,
    osnProfileId: owner,
    addedByOsnProfileId: owner,
    role: "owner",
    createdAt,
  });
}

async function signIn(id: string) {
  await db.insert(organiserSessions).values({
    id,
    token: `tok_${id}`,
    osnProfileId: HOST,
    osnSub: "sub",
    expiresAt: Temporal.Now.instant().add({ hours: 240 }),
    createdAt: Temporal.Now.instant(),
  });
}

it("a session's check before the removal carries a time at or before the queued one, after it there is no session, and a new sign-in's check carries a later or equal time, whatever the Worker's clock says", async () => {
  for (const [round, skewHours] of [0, -3, 3].entries()) {
    setSystemTime(Temporal.Now.instant().epochMilliseconds + skewHours * HOUR_MS);
    // oxlint-disable no-await-in-loop -- each round is one order of events
    await wedding(`wed_round_${round}`, HOST);
    await signIn(`oss_before_${round}`);
    const before = await run(beginTicket({ sessionId: `oss_before_${round}` }));
    const erased = await run(
      accountErasureService.eraseWithOutcomes({
        accountId: "acc_forgets",
        profileIds: [HOST],
        scope: "host",
        aiExpected: false,
        supportExpected: true,
      }),
    );
    const after = await run(
      beginTicket({ sessionId: `oss_before_${round}` }).pipe(
        Effect.catchTag("SupportNotAllowed", ({ reason }) => Effect.succeed(reason)),
      ),
    );
    await signIn(`oss_again_${round}`);
    const again = await run(beginTicket({ sessionId: `oss_again_${round}` }));
    const [row, ...rest] = await rows();
    // oxlint-enable no-await-in-loop

    expect(rest).toEqual([]);
    expect(row).toMatchObject({ kind: "person", id: HOST, answered_at: null, failed_at: null });
    expect(erased.result.status).toBe("done");
    expect(erased.forget).toEqual([{ profile: HOST, before: row!.asked_at }]);
    expect(before.begunAt).toBeLessThanOrEqual(row!.asked_at);
    expect(after).toBe("signed_out");
    expect(again.begunAt).toBeGreaterThanOrEqual(row!.asked_at);
    setSystemTime();
  }
});

it("a removal and a purge queue on D1, and two answers an hour apart end each row, which one failure between them does not", async () => {
  await wedding("wed_past", COHOST, Temporal.Now.instant().subtract({ hours: 24 * 9 }));
  await run(
    maintenanceSweeps.purgeDeletedWeddings(
      Temporal.Now.instant(),
      {},
      {},
      { aiExpected: false, support: { ...NO_SUPPORT, expected: true } },
    ),
  );
  await run(
    accountErasureService.erase({
      accountId: "acc_forgets",
      profileIds: [HOST, COHOST],
      aiExpected: false,
      supportExpected: true,
    }),
  );
  const queued = await rows();
  expect(queued.map(({ kind, id }) => `${kind} ${id}`)).toEqual([
    `person ${COHOST}`,
    `person ${HOST}`,
    "wedding wed_past",
  ]);

  const nowMs = Temporal.Now.instant().epochMilliseconds;
  const up = fakeForgetWorker();
  await run(drainSupportForgets(up.binding, { nowMs }));
  expect(await rows()).toEqual(queued.map((row) => ({ ...row, answered_at: nowMs })));
  const people = queued
    .filter(({ kind }) => kind === "person")
    .map(({ id, asked_at }) => ({ profile: id, before: asked_at }));
  const asked = up.calls.find(({ method }) => method === "forgetPeople");
  expect(
    asked?.method === "forgetPeople" &&
      asked.input.people.toSorted((a, b) => a.profile.localeCompare(b.profile)),
  ).toEqual(people);

  const down = fakeForgetWorker(() => ({ ok: false, error: "unavailable" }));
  await captureLogs(() => run(drainSupportForgets(down.binding, { nowMs: nowMs + HOUR_MS })));
  expect((await rows()).map(({ failed_at }) => failed_at)).toEqual(
    queued.map(() => nowMs + HOUR_MS),
  );
  await run(drainSupportForgets(up.binding, { nowMs: nowMs + 2 * HOUR_MS }));
  expect(await rows()).toEqual([]);
});

it("the whole hand-back run, each of its three queues at its costliest, sends 42 of the 50 D1 statements and starts 28 of the 32 Workers", async () => {
  const now = Temporal.Now.instant();
  const longAgo = now.subtract({ seconds: RETIRED_HAND_BACK_AFTER_S + 86_400 });
  await wedding("wed_accounts", COHOST);
  const accounts = Array.from({ length: HAND_BACKS_PER_RUN }, (_, i) => `acct_costly_${i}`);
  await db.insert(registryRetiredAccounts).values(
    accounts.map((stripeAccountId, i) => ({
      id: `rra_${i}`,
      weddingId: "wed_accounts",
      stripeAccountId,
      stripeAccountType: "standard" as const,
      stripeConnectedAt: longAgo,
      retiredAt: longAgo,
      reason: "replaced" as const,
    })),
  );
  const many = (count: number) =>
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})`;
  await d1
    .prepare(
      `${many(1_010)} INSERT INTO ai_endings (wedding_id, profile_id, queued_at) SELECT 'wed_ai_' || i, '', 1 FROM n`,
    )
    .run();
  await d1
    .prepare(
      `${many(300)} INSERT INTO support_forgets (kind, id, asked_at) SELECT 'person', 'usr_' || i, 1 FROM n`,
    )
    .run();
  await d1
    .prepare(
      `${many(300)} INSERT INTO support_forgets (kind, id, asked_at, answered_at) SELECT 'wedding', 'wed_' || i, 1, 1 FROM n`,
    )
    .run();

  const everyThird = (nth: number) =>
    nth % 3 === 2 ? { ok: true } : { ok: false, error: "unavailable" };
  let endings = 0;
  const support = fakeForgetWorker((_call, nth) => everyThird(nth));
  const stripeCalls: string[] = [];
  const stripe = spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    stripeCalls.push(url.pathname);
    if (url.pathname.endsWith("/oauth/deauthorize")) {
      const account = new URLSearchParams(String(init?.body)).get("stripe_user_id");
      await d1
        .prepare(
          "INSERT INTO registry_settings (wedding_id, stripe_account_id, stripe_account_type, stripe_connected_at, created_at, updated_at) VALUES ('wed_accounts', ?1, 'standard', ?2, 1, 1) ON CONFLICT (wedding_id) DO UPDATE SET stripe_account_id = excluded.stripe_account_id, stripe_connected_at = excluded.stripe_connected_at",
        )
        .bind(account, Math.floor(Temporal.Now.instant().epochMilliseconds / 1_000) + 3_600)
        .run();
      return Response.json({ stripe_user_id: account });
    }
    return Response.json({ error: { code: "account_invalid" } }, { status: 403 });
  }) as typeof fetch);

  const tally: Tally = { statements: 0, batchRowsRead: 0 };
  const pending: Promise<unknown>[] = [];
  try {
    await captureLogs(async () => {
      await handler.scheduled!(
        {
          cron: HOURLY_CRON,
          scheduledTime: Temporal.Instant.from("2026-12-31T04:30:00Z").epochMilliseconds,
          noRetry: () => {},
        } as ScheduledController,
        {
          OSN_ENV: "production",
          WEB_ORIGIN: "https://app.example.com",
          DB: countingBinding(d1, tally),
          DELETION_RECORDS: bucket,
          STRIPE_SECRET_KEY: "sk_test_forgets",
          STRIPE_CONNECT_CLIENT_ID: "ca_forgets",
          CIRE_API_ORIGIN: "https://api.example.com",
          AI: { endAccess: async () => everyThird((endings += 1)) },
          SUPPORT: support.binding,
        } as unknown as Parameters<NonNullable<typeof handler.scheduled>>[1],
        {
          waitUntil: (work: Promise<unknown>) => void pending.push(work),
          passThroughOnException: () => {},
          props: {},
        } as unknown as ExecutionContext,
      );
      await Promise.all(pending);
    });
  } finally {
    stripe.mockRestore();
  }

  expect(pending).toHaveLength(3);
  expect(stripeCalls).toHaveLength(2 * HAND_BACKS_PER_RUN);
  expect(
    await db
      .select({ id: registryRetiredAccounts.id })
      .from(registryRetiredAccounts)
      .where(
        and(
          eq(registryRetiredAccounts.weddingId, "wed_accounts"),
          isNotNull(registryRetiredAccounts.releasedAt),
        ),
      ),
  ).toHaveLength(HAND_BACKS_PER_RUN);
  expect({ endings, forgets: support.calls.length }).toEqual({ endings: 15, forgets: 12 });
  expect(Math.max(...support.calls.map(forgetSizeOf))).toBeLessThanOrEqual(200);
  expect(1 + endings + support.calls.length).toBe(28);
  expect(tally.statements).toBe(1 + 6 * HAND_BACKS_PER_RUN + 15 + 8);
});
