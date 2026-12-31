import { describe, expect, it } from "bun:test";

import { organiserSessions, registrySettings, weddingHosts } from "@cire/db";
import {
  type DeletionRecord,
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import type { RateLimiterBackend } from "@shared/rate-limit";
import type { HubNamespace } from "@shared/realtime/server";
import { Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { CIRE_METRICS } from "../../src/metrics";
import type { OsnRemovalBridge } from "../../src/services/osn-bridge";
import {
  appRequest,
  beforeStatement,
  failStatements,
  jsonBody,
  recordStatements,
  TEST_CF_IP,
} from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { gift } from "../test-helpers/gift";
import { counterValue } from "../test-helpers/metrics-harness";
import { fakeForgetWorker } from "../test-helpers/support-worker";
import { insertWedding } from "../test-helpers/wedding";

const SECRET = "operator-erasure-".repeat(3);
const WRONG = "wrong-bearer-".repeat(4);
const PATH = "/internal/erase-cire-data";
const PORTAL = "https://host.example.test";
const NOW = Temporal.Instant.from("2026-11-16T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ACCOUNT = "acc_holder";
const P = "usr_holder";
const P2 = "usr_holder_second";
const OTHER = "usr_other";
const OTHER_ACCOUNT = "acc_other";
const BYSTANDER = "usr_bystander";

type Accounts = Readonly<Record<string, string | "fail">>;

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
      createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - 30 * DAY_MS),
    })
    .run();
}

function wedding(db: TestDb, id: string, owners: readonly string[]) {
  insertWedding(db, {
    id,
    slug: `slug-${id}`,
    displayName: `Wedding ${id}`,
    owners,
    createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - 60 * DAY_MS),
  });
}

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
      expiresAt: Temporal.Instant.fromEpochMilliseconds(
        Temporal.Now.instant().epochMilliseconds + DAY_MS,
      ),
      createdAt: NOW,
    })
    .run();
}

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
  const signalled: { topic: string; revoked: readonly string[] }[] = [];
  const realtimeHub: HubNamespace = {
    getByName: (topic) => ({
      publish: async (_signal, targets) => {
        signalled.push({ topic, revoked: [...(targets?.revoke ?? [])].toSorted() });
        return 1;
      },
      fetch: async () => new Response(null, { status: 426 }),
    }),
  };
  const { accounts, ...rest } = options;
  const app = createApp(db, {
    organiserOrigin: PORTAL,
    operatorErasureSecret: SECRET,
    accountRemovalBridge: bridge(accounts),
    deletionRecords: store,
    realtimeHub,
    ...rest,
  });
  return { db, store, app, signalled };
}

const send = (
  app: ReturnType<typeof createApp>,
  body: unknown,
  headers: Record<string, string>,
): Promise<Response> =>
  appRequest(app, PATH, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const post = (
  app: ReturnType<typeof createApp>,
  body: unknown,
  bearer: string | null = SECRET,
): Promise<Response> => send(app, body, bearer ? { authorization: `Bearer ${bearer}` } : {});

const requests = (result: string) => counterValue(CIRE_METRICS.operatorErasureRequests, { result });

async function counted(result: string, call: () => Promise<Response>) {
  const before = await requests(result);
  const res = await call();
  return { res, rose: (await requests(result)) - before };
}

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

  it("a secret of exactly 32 characters turns it on", async () => {
    const secret = "y".repeat(32);
    const h = setup({ operatorErasureSecret: secret });
    expect((await post(h.app, { profileIds: [P] }, secret)).status).toBe(200);
  });

  it.each([
    ["a missing bearer", {}],
    ["a wrong bearer", { authorization: `Bearer ${WRONG}` }],
    ["the secret under another scheme", { authorization: `Token: ${SECRET}` }],
    ["the secret with no scheme", { authorization: SECRET }],
  ])("refuses %s with 401 and writes nothing", async (_label, headers) => {
    const h = setup();
    const before = everyRow(h.db);
    const unauthorised = await requests("unauthorised");
    const res = await send(h.app, { profileIds: [P] }, headers);
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
    expect(everyRow(h.db)).toEqual(before);
    expect(h.store.records()).toEqual([]);
    expect(await requests("unauthorised")).toBe(unauthorised + 1);
  });

  it("a refused caller spends the limiter and is refused 429 once it is empty; the operator never spends it", async () => {
    const limiter = exhaustedLimiter();
    const h = setup({ operatorErasureLimiter: limiter });
    const { res: refused, rose } = await counted("unauthorised", () =>
      post(h.app, { profileIds: [P] }, WRONG),
    );
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(await jsonBody(refused)).toEqual({ error: "Too many requests" });
    expect(rose).toBe(1);
    expect(limiter.checks).toHaveLength(1);

    const operator = await post(h.app, { profileIds: [P] });
    expect(operator.status).toBe(200);
    expect(limiter.checks).toHaveLength(1);
  });

  it("refuses 429 a wrong secret from an address it cannot resolve", async () => {
    const h = setup();
    const res = await send(
      h.app,
      { profileIds: [P] },
      { authorization: `Bearer ${WRONG}`, "cf-connecting-ip": "not-an-address" },
    );
    expect(res.status).toBe(429);
  });
});

describe("POST /internal/erase-cire-data — what one call sends", () => {
  it.each([
    [false, false, 3, [200], 35],
    [false, false, 4, [202, 200], 29],
    [true, false, 2, [200], 35],
    [true, false, 3, [202, 200], 31],
    [false, true, 3, [200], 36],
    [false, true, 4, [202, 200], 30],
    [true, true, 2, [200], 36],
    [true, true, 3, [202, 200], 32],
  ])(
    "AI Worker expected %j, support Worker expected %j, %i owned weddings: answers %j, at most %i of 50 D1 statements a call",
    async (expected, supported, owned, statuses, most) => {
      const worker = fakeForgetWorker();
      const support = { binding: worker.binding, expected: supported, open: false };
      const h = setup({ ai: { binding: null, expected }, support }, (db) => {
        for (let i = 0; i < owned; i += 1) wedding(db, `w${i}`, [P, OTHER]);
        wedding(db, "w_held", [OTHER, P]);
        holds(db, "w_held", P);
      });
      const statements = recordStatements(h.db);
      const sent: number[] = [];
      for (const status of statuses) {
        const before = statements.length;
        // oxlint-disable-next-line no-await-in-loop -- the second call takes what the first left
        const res = await post(h.app, { profileIds: [P] });
        expect(res.status).toBe(status);
        sent.push(statements.length - before);
      }
      expect(Math.max(...sent)).toBe(most);
      expect(seatsOf(h.db, P)).toEqual([{ weddingId: "w_held", role: "owner" }]);
      expect(worker.calls).toEqual(
        supported
          ? [
              {
                method: "forgetPeople",
                input: { people: [{ profile: P, before: expect.any(Number) }] },
              },
            ]
          : [],
      );
    },
  );
});

describe("POST /internal/erase-cire-data — the ask to forget the person's tickets", () => {
  it("runs after the answer, which does not wait for the Worker, and is handed to the request's waitUntil", async () => {
    const later: Promise<unknown>[] = [];
    let release = () => {};
    const worker = fakeForgetWorker(
      () => new Promise((resolve) => (release = () => resolve({ ok: true }))),
    );
    const { app } = setup({ support: { binding: worker.binding, expected: true, open: false } });
    const request = new Request(`http://localhost${PATH}`, {
      method: "POST",
      headers: {
        "cf-connecting-ip": TEST_CF_IP,
        "content-type": "application/json",
        authorization: `Bearer ${SECRET}`,
      },
      body: JSON.stringify({ profileIds: [P] }),
    });
    setExecutionCtx(request, { waitUntil: (work) => void later.push(work) });
    expect((await app.fetch(request)).status).toBe(200);
    let settled = false;
    const asked = Promise.all(later).then(() => (settled = true));
    await new Promise((resolve) => setImmediate(resolve));
    expect({ calls: worker.calls.length, settled }).toEqual({ calls: 1, settled: false });
    release();
    await asked;
  });
});

describe("POST /internal/erase-cire-data — what it refuses before any write", () => {
  it.each([
    ["no profile", { profileIds: [] }],
    ["an id that is not a profile's", { profileIds: ["acc_holder"] }],
    ["text before the prefix", { profileIds: ["x_usr_holder"] }],
    ["a character past the id", { profileIds: ["usr_holder!"] }],
    ["an id over 64 characters", { profileIds: [`usr_${"a".repeat(61)}`] }],
    [
      "an answer key over 128 characters",
      { profileIds: [P], choices: { ["c".repeat(129)]: "delete" } },
    ],
    [
      "more answers than weddings it can name",
      {
        profileIds: [P],
        choices: Object.fromEntries(
          Array.from({ length: 102 }, (_, i) => [`cire:wedding:w${i}`, "delete"]),
        ),
      },
    ],
    [
      "more profiles than an account holds",
      { profileIds: Array.from({ length: 21 }, (_, i) => `usr_${i}`) },
    ],
    ["an answer other than delete", { profileIds: [P], choices: { "cire:wedding:w1": "keep" } }],
    ["no body", null],
  ])("refuses %s with 400", async (_label, body) => {
    const h = setup();
    const before = everyRow(h.db);
    const { res, rose } = await counted("invalid", () => post(h.app, body));
    expect(res.status).toBe(400);
    expect(await jsonBody(res)).toEqual({ error: "invalid_request" });
    expect(rose).toBe(1);
    expect(everyRow(h.db)).toEqual(before);
  });

  it("takes 101 answers and an action id of 128 characters", async () => {
    const h = setup();
    const choices = Object.fromEntries(
      Array.from({ length: 101 }, (_, i) => [
        i === 0 ? `cire:wedding:${"w".repeat(115)}` : `cire:wedding:w${i}`,
        "delete",
      ]),
    );
    expect(Object.keys(choices)[0]).toHaveLength(128);
    expect((await post(h.app, { profileIds: [P], choices })).status).toBe(200);
  });

  it("asks osn-api about at most four profiles at once", async () => {
    let inFlight = 0;
    let most = 0;
    const slow: OsnRemovalBridge = {
      ...bridge(),
      resolveAccount: async () => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 2));
        inFlight -= 1;
        return { ok: true, accountId: ACCOUNT };
      },
    };
    const h = setup({ accountRemovalBridge: slow });
    const twenty = Array.from({ length: 20 }, (_, i) => `usr_holder_${i}`);
    expect((await post(h.app, { profileIds: twenty })).status).toBe(200);
    expect(most).toBe(4);
  });

  it("takes twenty profiles of one account, and counts a profile named twice once", async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `usr_holder_${i}`);
    const h = setup({ accounts: Object.fromEntries([P, ...twenty].map((id) => [id, ACCOUNT])) });
    const many = await post(h.app, { profileIds: twenty });
    expect(many.status).toBe(200);
    expect(await jsonBody(many)).toMatchObject({ profiles: 20 });

    const twice = await post(h.app, { profileIds: [P, P] });
    expect(twice.status).toBe(200);
    expect(await jsonBody(twice)).toMatchObject({ profiles: 1 });
    expect(h.store.records().at(-1)).toMatchObject({ profileIds: [P] });
  });

  it("refuses a profile osn-api does not know, 404, writing nothing and recording nothing", async () => {
    const h = setup({ accounts: { [P]: ACCOUNT } });
    const before = everyRow(h.db);
    const { res, rose } = await counted("unknown_account", () =>
      post(h.app, { profileIds: [P, "usr_typo"] }),
    );
    expect(rose).toBe(1);
    expect(res.status).toBe(404);
    expect(await jsonBody(res)).toEqual({ error: "unknown_account" });
    expect(everyRow(h.db)).toEqual(before);
    expect(h.store.records()).toEqual([]);
  });

  it("refuses profiles of two accounts, 409, writing nothing", async () => {
    const h = setup({ accounts: { [P]: ACCOUNT, [OTHER]: OTHER_ACCOUNT } });
    const before = everyRow(h.db);
    const { res, rose } = await counted("several_accounts", () =>
      post(h.app, { profileIds: [P, OTHER] }),
    );
    expect(rose).toBe(1);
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
    const { res, rose } = await counted("unavailable", () => post(h.app, { profileIds: [P] }));
    expect(rose).toBe(1);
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
    const { res: refused, rose } = await counted("open_actions", () =>
      post(h.app, { profileIds: [P] }),
    );
    expect(rose).toBe(1);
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
    expect(h.store.records()).toEqual([
      expect.objectContaining({
        deleteEverything: false,
        deleteActions: ["cire:wedding:w_sole"],
      }),
    ]);
  });

  it("keeps a wedding left to the account alone since its answers were read, and asks about it on the next call", async () => {
    const h = setup({}, (db) => wedding(db, "w1", [P, OTHER]));
    beforeStatement(h.db, /^update "weddings" set "deleted_at"/i, () => {
      h.db.delete(weddingHosts).where(eq(weddingHosts.osnProfileId, OTHER)).run();
    });
    const first = await post(h.app, { profileIds: [P] });
    expect(first.status).toBe(202);
    expect(seatsOf(h.db, P)).toEqual([{ weddingId: "w1", role: "owner" }]);

    const next = await post(h.app, { profileIds: [P] });
    expect(next.status).toBe(409);
    expect(await jsonBody(next)).toEqual({
      error: "open_actions",
      openActions: [{ id: "cire:wedding:w1", weddingId: "w1", name: "Wedding w1" }],
    });
  });

  it("finishes with a wedding the account alone owned and deleted already, which needs no answer", async () => {
    const h = setup({}, (db) => {
      insertWedding(db, {
        id: "w_gone",
        slug: "slug-w_gone",
        displayName: "Wedding w_gone",
        owners: [P],
        createdAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - 60 * DAY_MS),
        deletedAt: Temporal.Instant.fromEpochMilliseconds(NOW.epochMilliseconds - DAY_MS),
      });
    });
    const res = await post(h.app, { profileIds: [P] });
    expect(res.status).toBe(200);
    expect(seatsOf(h.db, P)).toEqual([]);
  });

  it("answering one of two weddings the account alone owns still refuses, naming the other", async () => {
    const h = setup({}, (db) => {
      wedding(db, "w_sole_a", [P]);
      wedding(db, "w_sole_b", [P]);
    });
    const res = await post(h.app, {
      profileIds: [P],
      choices: { "cire:wedding:w_sole_a": "delete" },
    });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({
      error: "open_actions",
      openActions: [
        { id: "cire:wedding:w_sole_b", weddingId: "w_sole_b", name: "Wedding w_sole_b" },
      ],
    });
  });

  it("past a hundred weddings the account alone owns, one action stands for them all", async () => {
    const h = setup({}, (db) => {
      for (let i = 0; i <= 100; i += 1) wedding(db, `w_sole_${String(i).padStart(3, "0")}`, [P]);
    });
    const res = await post(h.app, { profileIds: [P] });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({
      error: "open_actions",
      openActions: [{ id: "cire:weddings:all", weddingId: null, name: null }],
    });
  });

  it("answers 503 and erases nothing when the record cannot be written", async () => {
    const h = setup({ deletionRecords: missingDeletionRecordStore() });
    const before = everyRow(h.db);
    const { res, rose } = await counted("not_recorded", () => post(h.app, { profileIds: [P] }));
    expect(rose).toBe(1);
    expect(res.status).toBe(503);
    expect(await jsonBody(res)).toEqual({ error: "deletion_not_recorded" });
    expect(everyRow(h.db)).toEqual(before);
  });
});

describe("POST /internal/erase-cire-data — the erasure", () => {
  it("answers a held wedding it deleted as a kept item linked to the hosts' privacy notice", async () => {
    const h = setup({ marketingOrigin: "https://cireweddings.com" }, (db) => {
      wedding(db, "w_mine", [P]);
      gift(db, "w_mine", "disputed");
    });
    const res = await post(h.app, { profileIds: [P], deleteEverything: true });

    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toMatchObject({
      status: "done",
      kept: [{ erasedOn: null, requestUrl: "https://cireweddings.com/privacy/hosts/" }],
    });
  });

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
    expect(h.signalled.map((s) => [s.topic.replace(/^\D*:/, ""), s.revoked]).toSorted()).toEqual([
      ["w_edit", [P]],
      ["w_shared", [P]],
    ]);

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
      doneAt: expect.any(Number),
    });

    const again = await post(h.app, { profileIds: [P] });
    expect(again.status).toBe(200);
    expect(await jsonBody(again)).toMatchObject({
      status: "done",
      keptSeats: [{ weddingId: "w_held" }],
    });
    expect(seatsOf(h.db, P)).toEqual([{ weddingId: "w_held", role: "owner" }]);
  });

  it("closes no socket on a wedding where the person still holds an owner seat", async () => {
    const h = setup({}, (db) => {
      wedding(db, "w_held", [P, OTHER]);
      holds(db, "w_held", P);
      seat(db, "w_held", P2, "editor");
    });
    expect((await post(h.app, { profileIds: [P, P2] })).status).toBe(200);
    expect(seatsOf(h.db, P2)).toEqual([]);
    expect(h.signalled.map((s) => s.revoked)).toEqual([[]]);
  });

  it("answers 202 past three owned weddings, and the next call finishes", async () => {
    const h = setup({}, (db) => {
      for (let i = 0; i < 4; i += 1) wedding(db, `w${i}`, [P]);
    });
    const body = { profileIds: [P], deleteEverything: true };
    let call: Awaited<ReturnType<typeof counted>> | undefined;
    const logs = await captureLogs(async () => {
      call = await counted("not_finished", () => post(h.app, body));
    });
    const { res: first, rose } = call!;
    expect(logs).toContain("operator erasure: not finished");
    expect(rose).toBe(1);
    expect(first.status).toBe(202);
    expect(await jsonBody(first)).toEqual({ status: "not_finished", profiles: 1 });
    const second = await post(h.app, body);
    expect(second.status).toBe(200);
    expect(await jsonBody(second)).toMatchObject({ status: "done", keptSeats: [] });
    expect(seatsOf(h.db, P)).toEqual([]);

    const [part, rest] = h.store.records() as Extract<
      DeletionRecord,
      { kind: "cire_data_erased" }
    >[];
    expect(part).toMatchObject({
      deleteEverything: true,
      deleteActions: ["cire:wedding:w0", "cire:wedding:w1", "cire:wedding:w2", "cire:wedding:w3"],
    });
    expect(part?.outcome).toMatchObject({
      deletedWeddings: ["w0", "w1", "w2"],
      cleanUp: "not_run",
      finished: false,
    });
    expect(rest?.outcome).toMatchObject({ deletedWeddings: ["w3"], finished: true });
  });

  it("keeps the record of a call that fails part way, saying what it did, and answers 500", async () => {
    const h = setup();
    const failing = failStatements(h.db, (statement) =>
      /^delete from "registry_stripe_oauth_states"/i.test(statement),
    );
    let call: Awaited<ReturnType<typeof counted>> | undefined;
    const logs = await captureLogs(async () => {
      call = await counted("error", () => post(h.app, { profileIds: [P] }));
    });
    const { res, rose } = call!;
    failing.restore();
    expect(failing.failed()).toBeGreaterThan(0);
    expect(rose).toBe(1);
    expect(logs).toContain("operator erasure failed");
    expect(logs).toContain("tag: AccountErasureError");
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "internal_error" });
    const [record, ...more] = h.store.records() as Extract<
      DeletionRecord,
      { kind: "cire_data_erased" }
    >[];
    expect(more).toEqual([]);
    expect(record?.outcome).toEqual({
      deletedWeddings: [],
      removedSeats: [{ weddingId: "w_shared", profileId: P }],
      unsettledWeddings: [],
      cleanUp: "unsettled",
      finished: false,
      doneAt: expect.any(Number),
    });
  });

  it("names fifty kept seats, and past fifty says there are more", async () => {
    const heldWedding = (db: TestDb, i: number) => {
      const id = `w${String(i).padStart(2, "0")}`;
      wedding(db, id, [P, OTHER]);
      holds(db, id, P);
    };
    const h = setup({}, (db) => {
      for (let i = 0; i < 50; i += 1) heldWedding(db, i);
    });
    type Answer = { keptSeats: unknown[]; keptSeatsMore: boolean };
    const fifty = (await jsonBody(await post(h.app, { profileIds: [P] }))) as Answer;
    expect([fifty.keptSeats.length, fifty.keptSeatsMore]).toEqual([50, false]);

    heldWedding(h.db, 50);
    const more = (await jsonBody(await post(h.app, { profileIds: [P] }))) as Answer;
    expect([more.keptSeats.length, more.keptSeatsMore]).toEqual([50, true]);
  });

  it("its own log lines name no profile, account or wedding", async () => {
    const h = setup({}, (db) => {
      seedHolder(db);
      wedding(db, "w_sole", [P, P2]);
    });
    let spans: Awaited<ReturnType<typeof captureSpans>> = [];
    const logs = await captureLogs(async () => {
      spans = await captureSpans(async () => {
        await post(h.app, { profileIds: [P, P2] });
        await post(h.app, { profileIds: [P, P2], deleteEverything: true });
      });
    });
    for (const named of [P, P2, ACCOUNT, OTHER, BYSTANDER, "Wedding w_"]) {
      expect(logs).not.toContain(named);
    }
    expect(logs).toContain("operator erasure refused: open actions");
    expect(logs).toContain("unanswered: 1");
    expect(logs).toContain("operator erasure: done");
    expect(logs).toContain("keptSeats: 1");
    const entries = logs.split(/\n(?=\[\d{2}:\d{2}:\d{2}\.\d{3}\])/);
    const own = entries.filter((entry) => /operator erasure/.test(entry));
    for (const entry of own) expect(entry).not.toMatch(/w_(held|shared|edit|sole)/);

    const route = spans.filter((span) => span.name === "cire.operator_erasure.erase");
    expect(route).toHaveLength(2);
    for (const span of route) {
      expect(JSON.stringify(span.attributes)).not.toMatch(/usr_|acc_|w_(held|shared|edit|sole)/);
    }
  });
});
