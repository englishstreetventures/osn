import { describe, expect, it } from "bun:test";

import { organiserSessions, registrySettings, weddingHosts } from "@cire/db";
import {
  type DeletionRecord,
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { eq, sql } from "drizzle-orm";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import type { OsnRemovalBridge } from "../../src/services/osn-bridge";
import { appRequest, jsonBody } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

/**
 * An operator erases a payout account holder's Cire data, all but the held
 * seat, without the person signing in: `POST /internal/erase-cire-data`,
 * behind a bearer secret only a run puts on the Worker. Every refusal writes
 * nothing, and a bystander account on the same weddings is never touched.
 */

// A test bearer, long enough to turn the route on; repeated, so no scanner reads it as a key.
const SECRET = "operator-erasure-".repeat(3);
const WRONG = "wrong-bearer-".repeat(4);
const PATH = "/internal/erase-cire-data";
const PORTAL = "https://host.example.test";
const NOW = new Date("2026-11-16T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ACCOUNT = "acc_holder";
const P = "usr_holder";
const P2 = "usr_holder_second";
const OTHER = "usr_other";
const OTHER_ACCOUNT = "acc_other";
const BYSTANDER = "usr_bystander";

type Accounts = Readonly<Record<string, string | "fail">>;

/** osn-api's account lookup as the bridge answers it: an account, none, or a failure. */
function bridge(accounts: Accounts = { [P]: ACCOUNT, [P2]: ACCOUNT }): OsnRemovalBridge {
  return {
    begin: () => Promise.reject(new Error("not asked")),
    verify: () => Promise.reject(new Error("not asked")),
    resolveAccount: (profileId) => {
      const account = accounts[profileId];
      if (account === "fail") return Promise.reject(new Error("osn-api answered 502"));
      return Promise.resolve(
        account ? { ok: true, accountId: account } : { ok: false, reason: "profile_not_found" },
      );
    },
  };
}

/** A limiter whose bucket is already empty, counting what spends it. */
function exhaustedLimiter(): RateLimiterBackend & { readonly checks: string[] } {
  const checks: string[] = [];
  return {
    checks,
    check: (key: string) => {
      checks.push(key);
      return Promise.resolve(false);
    },
  };
}

function seat(db: TestDb, weddingId: string, profile: string, role: "owner" | "editor" | "viewer") {
  db.insert(weddingHosts)
    .values({
      id: `whost_${weddingId}_${profile}`,
      weddingId,
      osnProfileId: profile,
      addedByOsnProfileId: OTHER,
      role,
      createdAt: new Date(NOW.getTime() - 30 * DAY_MS),
    })
    .run();
}

function wedding(db: TestDb, id: string, owners: readonly string[]) {
  insertWedding(db, {
    id,
    slug: `slug-${id}`,
    displayName: `Wedding ${id}`,
    owners,
    createdAt: new Date(NOW.getTime() - 60 * DAY_MS),
  });
}

/** `weddingId`'s money gifts are paid into a Stripe account `profile` connected. */
function holds(db: TestDb, weddingId: string, profile: string) {
  db.insert(registrySettings)
    .values({
      weddingId,
      stripeAccountId: `acct_${weddingId}`,
      stripeConnectedByOsnProfileId: profile,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
}

function signedIn(db: TestDb, profile: string) {
  db.insert(organiserSessions)
    .values({
      id: `oss_${profile}`,
      token: `tok_${profile}`,
      osnProfileId: profile,
      osnSub: "sub",
      expiresAt: new Date(Date.now() + DAY_MS),
      createdAt: NOW,
    })
    .run();
}

/**
 * The holder P on `w_held` (owner, connected its account, OTHER owns it too),
 * owner beside OTHER on `w_shared`, editor on `w_edit`; a bystander sits on
 * all three, and both are signed in.
 */
function seedHolder(db: TestDb) {
  wedding(db, "w_held", [OTHER, P]);
  holds(db, "w_held", P);
  wedding(db, "w_shared", [P, OTHER]);
  wedding(db, "w_edit", [OTHER]);
  seat(db, "w_edit", P, "editor");
  for (const weddingId of ["w_held", "w_shared", "w_edit"])
    seat(db, weddingId, BYSTANDER, "viewer");
  signedIn(db, P);
  signedIn(db, BYSTANDER);
}

/** Every row of every table, so a refusal that writes anything shows. */
const everyRow = (db: TestDb) =>
  Object.fromEntries(
    db
      .all<{ name: string }>(
        sql.raw(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        ),
      )
      .map(({ name }) => [name, db.all(sql.raw(`SELECT * FROM "${name}"`))]),
  );

const seatsOf = (db: TestDb, profile: string) =>
  db
    .select({ weddingId: weddingHosts.weddingId, role: weddingHosts.role })
    .from(weddingHosts)
    .where(eq(weddingHosts.osnProfileId, profile))
    .all()
    .toSorted((a, b) => a.weddingId.localeCompare(b.weddingId));

const sessionsOf = (db: TestDb) =>
  db
    .select({ p: organiserSessions.osnProfileId })
    .from(organiserSessions)
    .all()
    .map((r) => r.p)
    .toSorted();

function setup(
  options: AppOptions & { accounts?: Accounts } = {},
  seed: (db: TestDb) => void = seedHolder,
) {
  const db = createDb(":memory:");
  seed(db);
  const store = memoryDeletionRecordStore();
  const { accounts, ...rest } = options;
  const app = createApp(db, {
    organiserOrigin: PORTAL,
    operatorErasureSecret: SECRET,
    accountRemovalBridge: bridge(accounts),
    deletionRecords: store,
    ...rest,
  });
  return { db, store, app };
}

const post = (
  app: ReturnType<typeof createApp>,
  body: unknown,
  bearer: string | null = SECRET,
): Promise<Response> =>
  appRequest(app, PATH, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify(body),
  });

const requests = (result: string) => counterValue(CIRE_METRICS.operatorErasureRequests, { result });

describe("POST /internal/erase-cire-data — who may call it", () => {
  it.each([
    ["no secret is set", null],
    ["the secret is under 32 characters", "x".repeat(31)],
  ])("answers 503 and writes nothing when %s", async (_label, secret) => {
    const h = setup({ operatorErasureSecret: secret });
    const before = everyRow(h.db);
    const disabled = await requests("disabled");
    const res = await post(h.app, { profileIds: [P] }, secret ?? SECRET);
    expect(res.status).toBe(503);
    expect(await jsonBody(res)).toEqual({ error: "unavailable" });
    expect(everyRow(h.db)).toEqual(before);
    expect(h.store.records()).toEqual([]);
    expect(await requests("disabled")).toBe(disabled + 1);
  });

  it.each([
    ["a missing bearer", null],
    ["a wrong bearer", WRONG],
  ])("refuses %s with 401 and writes nothing", async (_label, bearer) => {
    const h = setup();
    const before = everyRow(h.db);
    const unauthorised = await requests("unauthorised");
    const res = await post(h.app, { profileIds: [P] }, bearer);
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
    expect(everyRow(h.db)).toEqual(before);
    expect(h.store.records()).toEqual([]);
    expect(await requests("unauthorised")).toBe(unauthorised + 1);
  });

  it("a refused caller spends the limiter and is refused 429 once it is empty; the operator never spends it", async () => {
    const limiter = exhaustedLimiter();
    const h = setup({ operatorErasureLimiter: limiter });
    const refused = await post(h.app, { profileIds: [P] }, WRONG);
    expect(refused.status).toBe(429);
    expect(limiter.checks).toHaveLength(1);

    const operator = await post(h.app, { profileIds: [P] });
    expect(operator.status).toBe(200);
    expect(limiter.checks).toHaveLength(1);
  });
});

describe("POST /internal/erase-cire-data — what it refuses before any write", () => {
  it.each([
    ["no profile", { profileIds: [] }],
    ["an id that is not a profile's", { profileIds: ["acc_holder"] }],
    [
      "more profiles than an account holds",
      { profileIds: Array.from({ length: 21 }, (_, i) => `usr_${i}`) },
    ],
    ["an answer other than delete", { profileIds: [P], choices: { "cire:wedding:w1": "keep" } }],
    ["no body", null],
  ])("refuses %s with 400", async (_label, body) => {
    const h = setup();
    const before = everyRow(h.db);
    const res = await post(h.app, body);
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "invalid_request" });
    expect(everyRow(h.db)).toEqual(before);
  });

  it("refuses a profile osn-api does not know, 404, writing nothing and recording nothing", async () => {
    const h = setup({ accounts: { [P]: ACCOUNT } });
    const before = everyRow(h.db);
    const res = await post(h.app, { profileIds: [P, "usr_typo"] });
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "unknown_account" });
    expect(everyRow(h.db)).toEqual(before);
    expect(h.store.records()).toEqual([]);
  });

  it("refuses profiles of two accounts, 409, writing nothing", async () => {
    const h = setup({ accounts: { [P]: ACCOUNT, [OTHER]: OTHER_ACCOUNT } });
    const before = everyRow(h.db);
    const res = await post(h.app, { profileIds: [P, OTHER] });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "several_accounts" });
    expect(everyRow(h.db)).toEqual(before);
    expect(h.store.records()).toEqual([]);
  });

  it.each([
    ["osn-api fails", { accounts: { [P]: "fail" } }],
    ["the Worker cannot ask osn-api", { accountRemovalBridge: undefined }],
  ] as const)("answers 503 and writes nothing when %s", async (_label, options) => {
    const h = setup(options);
    const before = everyRow(h.db);
    const res = await post(h.app, { profileIds: [P] });
    expect(res.status).toBe(503);
    expect(await jsonBody(res)).toEqual({ error: "unavailable" });
    expect(everyRow(h.db)).toEqual(before);
    expect(h.store.records()).toEqual([]);
  });

  it("refuses while a wedding the account alone owns has no answer, naming it; answered delete, it runs", async () => {
    const h = setup({}, (db) => {
      seedHolder(db);
      wedding(db, "w_sole", [P]);
    });
    const before = everyRow(h.db);
    const refused = await post(h.app, { profileIds: [P] });
    expect(refused.status).toBe(409);
    expect(await jsonBody(refused)).toEqual({
      error: "open_actions",
      openActions: [{ id: "cire:wedding:w_sole", weddingId: "w_sole", name: "Wedding w_sole" }],
    });
    expect(everyRow(h.db)).toEqual(before);
    expect(h.store.records()).toEqual([]);

    const answered = await post(h.app, {
      profileIds: [P],
      choices: { "cire:wedding:w_sole": "delete" },
    });
    expect(answered.status).toBe(200);
    expect(seatsOf(h.db, P)).toEqual([{ weddingId: "w_held", role: "owner" }]);
  });

  it("answers 503 and erases nothing when the record cannot be written", async () => {
    const h = setup({ deletionRecords: missingDeletionRecordStore() });
    const before = everyRow(h.db);
    const res = await post(h.app, { profileIds: [P] });
    expect(res.status).toBe(503);
    expect(await jsonBody(res)).toEqual({ error: "deletion_not_recorded" });
    expect(everyRow(h.db)).toEqual(before);
  });
});

describe("POST /internal/erase-cire-data — the erasure", () => {
  it("erases all but the held seat, names the wedding it kept, records what it did, and leaves the bystander alone", async () => {
    const h = setup();
    const done = await requests("done");
    const res = await post(h.app, { profileIds: [P] });

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({
      status: "done",
      profiles: 1,
      keptSeats: [
        {
          weddingId: "w_held",
          name: "Wedding w_held",
          moneyGifts: `${PORTAL}/#/w/w_held/registry/settings`,
        },
      ],
      keptSeatsMore: false,
      kept: [],
    });
    expect(seatsOf(h.db, P)).toEqual([{ weddingId: "w_held", role: "owner" }]);
    expect(sessionsOf(h.db)).toEqual([BYSTANDER]);
    expect(seatsOf(h.db, BYSTANDER)).toEqual([
      { weddingId: "w_edit", role: "viewer" },
      { weddingId: "w_held", role: "viewer" },
      { weddingId: "w_shared", role: "viewer" },
    ]);
    expect(await requests("done")).toBe(done + 1);

    const records = h.store.records();
    expect(records).toHaveLength(1);
    const record = records[0] as Extract<DeletionRecord, { kind: "cire_data_erased" }>;
    expect(record).toMatchObject({
      kind: "cire_data_erased",
      accountId: ACCOUNT,
      profileIds: [P],
      deleteEverything: false,
      deleteActions: [],
    });
    expect(record.outcome).toEqual({
      deletedWeddings: [],
      removedSeats: [
        { weddingId: "w_shared", profileId: P },
        { weddingId: "w_edit", profileId: P },
      ],
      unsettledWeddings: [],
      cleanUp: "done",
      finished: true,
    });

    // A second call writes no seat away and names the same wedding.
    const again = await post(h.app, { profileIds: [P] });
    expect(again.status).toBe(200);
    expect(await jsonBody(again)).toMatchObject({
      status: "done",
      keptSeats: [{ weddingId: "w_held" }],
    });
    expect(seatsOf(h.db, P)).toEqual([{ weddingId: "w_held", role: "owner" }]);
  });

  it("answers 202 past three owned weddings, and the next call finishes", async () => {
    const h = setup({}, (db) => {
      for (let i = 0; i < 4; i += 1) wedding(db, `w${i}`, [P]);
    });
    const body = { profileIds: [P], deleteEverything: true };
    const first = await post(h.app, body);
    expect(first.status).toBe(202);
    expect(await jsonBody(first)).toEqual({ status: "not_finished", profiles: 1 });
    const second = await post(h.app, body);
    expect(second.status).toBe(200);
    expect(await jsonBody(second)).toMatchObject({ status: "done", keptSeats: [] });
    expect(seatsOf(h.db, P)).toEqual([]);
  });

  it("past fifty kept seats, names fifty and says there are more", async () => {
    const h = setup({}, (db) => {
      for (let i = 0; i <= 50; i += 1) {
        const id = `w${String(i).padStart(2, "0")}`;
        wedding(db, id, [P, OTHER]);
        holds(db, id, P);
      }
    });
    const res = await post(h.app, { profileIds: [P] });
    expect(res.status).toBe(200);
    const answer = (await jsonBody(res)) as { keptSeats: unknown[]; keptSeatsMore: boolean };
    expect(answer.keptSeats).toHaveLength(50);
    expect(answer.keptSeatsMore).toBe(true);
  });

  it("its own log lines name no profile, account or wedding", async () => {
    const h = setup({}, (db) => {
      seedHolder(db);
      wedding(db, "w_sole", [P, P2]);
    });
    const logs = await captureLogs(async () => {
      await post(h.app, { profileIds: [P, P2] });
      await post(h.app, { profileIds: [P, P2], deleteEverything: true });
    });
    for (const named of [P, P2, ACCOUNT, OTHER, BYSTANDER, "Wedding w_"]) {
      expect(logs).not.toContain(named);
    }
    const entries = logs.split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/);
    const own = entries.filter((entry) => /operator erasure/.test(entry));
    expect(own.length).toBeGreaterThan(0);
    for (const entry of own) expect(entry).not.toMatch(/w_(held|shared|edit|sole)/);
  });
});
