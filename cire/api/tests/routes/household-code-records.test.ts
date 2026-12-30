import { afterEach, beforeAll, describe, expect, it, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  removedHouseholds,
  sessions,
  weddingHosts,
  weddings,
} from "@cire/db";
import {
  type DeletionRecordStore,
  memoryDeletionRecordStore,
  missingDeletionRecordStore,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { memoryDeletionRecordBucket } from "@shared/db-utils/deletion-replay";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { beforeStatement, failStatements, jsonBody, TEST_CF_IP } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const W = BOOTSTRAP_WEDDING_ID;
const ORIGIN = "http://localhost:4321";
const OWNER = "usr_dev_bootstrap_owner";
const SECOND_OWNER = "usr_codes_second_owner";
const EDITOR = "usr_codes_editor";
const FAMILY_CODE = "TESTTWO-OAK-BB22";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});
afterEach(() => {
  setSystemTime();
});

function build(deletionRecords: DeletionRecordStore = memoryDeletionRecordStore()) {
  const db = createDb(":memory:");
  seedDb(db);
  for (const [osnProfileId, role] of [
    [SECOND_OWNER, "owner"],
    [EDITOR, "editor"],
  ] as const) {
    db.insert(weddingHosts)
      .values({
        id: `whost_${osnProfileId}`,
        weddingId: W,
        osnProfileId,
        addedByOsnProfileId: OWNER,
        role,
        createdAt: Temporal.Now.instant(),
      })
      .run();
  }
  const unlimited = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });
  const app = createApp(db, {
    osnTestKey: auth.key,
    claimLimiter: unlimited(),
    remintLimiter: unlimited(),
    deletionRecords,
  });
  return { db, app };
}
type App = ReturnType<typeof build>["app"];

async function ownerRequest(path: string, profile: string | null = OWNER, body?: unknown) {
  const headers: Record<string, string> = { "cf-connecting-ip": TEST_CF_IP, origin: ORIGIN };
  if (profile !== null) headers.authorization = `Bearer ${await auth.sign(profile)}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request(`http://localhost/api/organiser/weddings/${W}${path}`, {
    method: "POST",
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const regenerate = async (app: App, familyId: string, profile: string | null = OWNER) =>
  app.fetch(await ownerRequest(`/families/${familyId}/regenerate-code`, profile));
const remint = async (app: App, codeStyle: unknown, profile: string | null = OWNER) =>
  app.fetch(await ownerRequest("/remint", profile, { codeStyle }));

const households = (db: TestDb) =>
  db
    .select()
    .from(families)
    .where(and(eq(families.weddingId, W), ne(families.kind, "host")))
    .all();
const household = (db: TestDb, id: string) =>
  db.select().from(families).where(eq(families.id, id)).get()!;
const theFamily = (db: TestDb) =>
  db.select().from(families).where(eq(families.publicId, FAMILY_CODE)).get()!;

const second = (ms: number) => Math.floor(ms / 1_000);
const changedAtS = (db: TestDb, id: string) => {
  const { codeChangedAt } = household(db, id);
  return codeChangedAt === null ? null : second(codeChangedAt.epochMilliseconds);
};

describe("the record a household's new code leaves outside the database", () => {
  it("L1: names the wedding, the household and the time on its row, and holds no code", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const { id } = theFamily(db);
    beforeStatement(db, /^update "families"/i, () => {
      setSystemTime(Temporal.Now.instant().epochMilliseconds + 5_000);
    });

    const res = await regenerate(app, id);
    setSystemTime();

    const code = household(db, id).publicId;
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: { familyId: id, publicId: code },
    });
    expect(code).not.toBe(FAMILY_CODE);
    const [record, ...more] = records.records();
    expect(more).toEqual([]);
    expect(record).toEqual({
      v: 1,
      kind: "household_code_replaced",
      at: expect.any(Number),
      weddingId: W,
      familyId: id,
    });
    expect(second(record!.at)).toBe(changedAtS(db, id)!);
  });

  it("L2: a re-mint leaves one for the wedding, with its style, its rows' time and its finish", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    let last = 0;
    beforeStatement(db, /^update "families"/i, () => {
      last = Temporal.Now.instant().epochMilliseconds + 5_000;
      setSystemTime(last);
    });

    const res = await remint(app, "simple");
    setSystemTime();

    const guests = households(db);
    expect(guests.length).toBeGreaterThan(1);
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: { codeStyle: "simple", reminted: guests.length },
    });
    const [record, ...more] = records.records();
    expect(more).toEqual([]);
    expect(record).toEqual({
      v: 1,
      kind: "household_codes_reminted",
      at: expect.any(Number),
      weddingId: W,
      codeStyle: "simple",
      doneAt: expect.any(Number),
    });
    expect(guests.map(({ id }) => changedAtS(db, id))).toEqual(
      guests.map(() => second(record!.at)),
    );
    expect((record as { doneAt: number }).doneAt).toBeGreaterThanOrEqual(last);
  });

  it("L3: a call that is refused leaves none", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    insertWedding(db, { id: "w_else", slug: "else", displayName: "Else", owners: [EDITOR] });
    const now = Temporal.Now.instant();
    db.insert(families)
      .values({
        id: "fam_else",
        weddingId: "w_else",
        publicId: "ELSE-CODE",
        familyName: "Else",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const { id } = theFamily(db);
    const before = db.select().from(families).all();
    const answers = [
      await regenerate(app, id, null),
      await regenerate(app, id, EDITOR),
      await regenerate(app, "fam_else"),
      await remint(app, "simple", null),
      await remint(app, "simple", EDITOR),
      await remint(app, "plain"),
    ];
    expect(answers.map(({ status }) => status)).toEqual([401, 403, 404, 401, 403, 400]);
    expect(records.records()).toEqual([]);
    expect(db.select().from(families).all()).toEqual(before);
  });

  it("L3: a re-mint refused while a change is being saved leaves none, and changes no code", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    db.update(weddings)
      .set({
        changeClaim: "another-change",
        changeClaimedAt: Temporal.Now.instant().epochMilliseconds,
      })
      .where(eq(weddings.id, W))
      .run();
    const before = households(db);

    const res = await remint(app, "simple");

    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 409,
      body: {
        error: "Another change is being saved — try again in a moment",
        reason: "change_in_progress",
      },
    });
    expect(records.records()).toEqual([]);
    expect(households(db)).toEqual(before);
  });

  it("a code is turned off, turned on or replaced while a change is being saved", async () => {
    const { db, app } = build();
    db.update(weddings)
      .set({
        changeClaim: "another-change",
        changeClaimedAt: Temporal.Now.instant().epochMilliseconds,
      })
      .where(eq(weddings.id, W))
      .run();
    const { id } = theFamily(db);
    for (const [action, off] of [
      ["deactivate", true],
      ["reactivate", false],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one after the other is the case
      expect((await app.fetch(await ownerRequest(`/families/${id}/${action}`))).status).toBe(200);
      expect(household(db, id).deactivatedAt !== null).toBe(off);
    }
    expect((await regenerate(app, id)).status).toBe(200);
    expect(household(db, id).publicId).not.toBe(FAMILY_CODE);
  });

  it("L3: a call that names no household, or no style, tries to write none", async () => {
    const { app } = build();
    const statuses: number[] = [];
    const logs = await captureLogs(async () => {
      statuses.push((await regenerate(app, "fam_nowhere")).status);
      statuses.push((await remint(app, "plain")).status);
    });
    expect(statuses).toEqual([404, 400]);
    expect(logs).not.toContain("deletion record");
  });

  it("L3: a new code whose write failed leaves one, since it may have landed", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const { id } = theFamily(db);
    failStatements(db, (sql) => /^update "families"/i.test(sql));

    const res = await regenerate(app, id);

    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 500,
      body: { error: "Could not regenerate code" },
    });
    expect(records.records()).toEqual([
      {
        v: 1,
        kind: "household_code_replaced",
        at: expect.any(Number),
        weddingId: W,
        familyId: id,
      },
    ]);
  });

  it("L3: a new code whose write failed leaves the older record beside its own, until one is written", async () => {
    const bucket = memoryDeletionRecordBucket();
    const { db, app } = build(r2DeletionRecordStore(bucket));
    const { id } = theFamily(db);
    const keys = async () =>
      (await bucket.list({ prefix: "records/" })).objects.map(({ key }) => key);
    const minute = Temporal.Now.instant().epochMilliseconds;

    expect((await regenerate(app, id)).status).toBe(200);
    const [first] = await keys();
    let down = true;
    failStatements(db, (sql) => down && /^update "families"/i.test(sql));
    setSystemTime(minute + 2_000);
    expect((await regenerate(app, id)).status).toBe(500);
    expect(await keys()).toEqual([first!, expect.any(String)]);

    down = false;
    setSystemTime(minute + 4_000);
    expect((await regenerate(app, id)).status).toBe(200);
    const left = await keys();
    expect(left).toHaveLength(1);
    expect(left[0]! > first!).toBe(true);
  });

  it.each(["the host's preview household", "no household"])(
    "L3: a new code asked for %s answers 404 and leaves none, though no write would land",
    async (which) => {
      const records = memoryDeletionRecordStore();
      const { db, app } = build(records);
      const now = Temporal.Now.instant();
      db.insert(families)
        .values({
          id: "fam_preview",
          weddingId: W,
          publicId: "HOST-PREVIEWCODE0000",
          familyName: "Host Preview",
          kind: "host",
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const id = which === "no household" ? "fam_nobody" : "fam_preview";
      failStatements(db, (sql) => /^(update|delete from) "removed_households"/i.test(sql));
      const res = await regenerate(app, id);
      expect({ status: res.status, body: await jsonBody(res) }).toEqual({
        status: 404,
        body: { error: "family_not_found" },
      });
      expect(records.records()).toEqual([]);
    },
  );

  it("L3: a re-mint that could not move the style is logged, and leaves none", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const before = households(db);
    failStatements(db, (sql) => /^update "weddings" set "code_style"/i.test(sql));
    let answer: unknown;
    const logs = await captureLogs(async () => {
      const res = await remint(app, "simple");
      answer = { status: res.status, body: await jsonBody(res) };
    });
    expect(answer).toEqual({ status: 500, body: { error: "Could not re-mint codes" } });
    expect(logs).toContain("wedding-code remint failed");
    expect(households(db)).toEqual(before);
    expect(records.records()).toEqual([]);
  });

  it("L3: a re-mint that failed part-way leaves one that names no style", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const now = Temporal.Now.instant();
    for (let i = 0; i < 40; i += 1) {
      db.insert(families)
        .values({
          id: `fam_many_${i}`,
          weddingId: W,
          publicId: `MANY-${i}`,
          familyName: "Many",
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    let updates = 0;
    failStatements(db, (sql) => /^update "families"/i.test(sql) && (updates += 1) > 30);

    const res = await remint(app, "simple");

    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 500,
      body: { error: "Could not re-mint codes" },
    });
    const changed = households(db).filter(({ codeChangedAt }) => codeChangedAt !== null);
    expect(changed).toHaveLength(24);
    expect(records.records()).toEqual([
      {
        v: 1,
        kind: "household_codes_reminted",
        at: expect.any(Number),
        weddingId: W,
        codeStyle: null,
        doneAt: expect.any(Number),
      },
    ]);
  });

  const FAILING: ReadonlyArray<readonly [string, DeletionRecordStore]> = [
    ["takes no record", missingDeletionRecordStore()],
    [
      "breaks",
      {
        ...memoryDeletionRecordStore(),
        write: () => Effect.die(new Error("the store broke")),
      },
    ],
  ];

  it.each(FAILING)(
    "L4: a store that %s changes neither answer, and the failure is logged and names no one",
    async (_name, store) => {
      const { db, app } = build(store);
      const { id } = theFamily(db);
      const statuses: number[] = [];
      let sent = "";
      const logs = await captureLogs(async () => {
        const one = await regenerate(app, id);
        statuses.push(one.status);
        sent = ((await jsonBody(one)) as { publicId: string }).publicId;
        expect(household(db, id).publicId).toBe(sent);
        statuses.push((await remint(app, "simple")).status);
      });

      expect(statuses).toEqual([200, 200]);
      expect(household(db, id).publicId).not.toBe(sent);
      const failures = logs
        .split("\n")
        .flatMap((line, i, lines) =>
          line.includes("deletion record write failed") ? [`${line} ${lines[i + 1] ?? ""}`] : [],
        );
      expect(failures).toHaveLength(2);
      expect(failures[0]).toContain("household_code_replaced");
      expect(failures[1]).toContain("household_codes_reminted");
      for (const line of failures) {
        for (const name of [W, id, OWNER]) expect(line).not.toContain(name);
      }
      for (const { publicId } of households(db)) expect(logs).not.toContain(publicId);
      expect(logs).not.toContain(sent);
    },
  );

  it.each([
    ["a new code", async (id: string) => ownerRequest(`/families/${id}/regenerate-code`)],
    ["a re-mint", async () => ownerRequest("/remint", OWNER, { codeStyle: "simple" })],
  ] as const)("L4: on a Worker, %s answers before the record's put lands", async (_name, make) => {
    let land: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      land = resolve;
    });
    const landed: string[] = [];
    const { db, app } = build(
      r2DeletionRecordStore({
        put: async (key) => {
          await gate;
          landed.push(key);
          return {};
        },
        delete: async () => undefined,
      }),
    );
    const request = await make(theFamily(db).id);
    const kept: Promise<unknown>[] = [];
    setExecutionCtx(request, { waitUntil: (promise) => kept.push(promise) });

    expect((await app.fetch(request)).status).toBe(200);
    expect({ kept: kept.length, landed }).toEqual({ kept: 1, landed: [] });
    land();
    await Promise.all(kept);
    expect(landed).toHaveLength(1);
  });
});

describe("a caller who hangs up while a household's code is replaced", () => {
  it.each([
    ["a new code", async (id: string) => ownerRequest(`/families/${id}/regenerate-code`)],
    ["a re-mint", async () => ownerRequest("/remint", OWNER, { codeStyle: "simple" })],
  ] as const)(
    "L8: the Worker holds %s from before its write is sent, and its record is written",
    async (_name, make) => {
      const records = memoryDeletionRecordStore();
      const { db, app } = build(records);
      const request = await make(theFamily(db).id);
      const kept: Promise<unknown>[] = [];
      setExecutionCtx(request, { waitUntil: (promise) => kept.push(promise) });
      let heldAtWrite: number | null = null;
      beforeStatement(db, /update "?families"?/i, () => {
        heldAtWrite = kept.length;
      });

      expect((await app.fetch(request)).status).toBe(200);
      expect(heldAtWrite as number | null).toBe(1);
      await kept[0];
      expect(records.records()).toHaveLength(1);
    },
  );
});

describe("an owner's browser asking for a household's new code", () => {
  it("L18: is taken by its sign-in cookie, and refused with one that names no live session", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const { id } = theFamily(db);
    const ask = async (token: string) => {
      const request = await ownerRequest(`/families/${id}/regenerate-code`, null);
      request.headers.set("cookie", `cire_org_session=${token}`);
      return (await app.fetch(request)).status;
    };

    expect(await ask("not-a-live-session-token")).toBe(401);
    expect(household(db, id).publicId).toBe(FAMILY_CODE);
    expect(records.records()).toEqual([]);

    expect(await ask(await seedOrganiserSession(db, OWNER))).toBe(200);
    expect(household(db, id).publicId).not.toBe(FAMILY_CODE);
    expect(records.records()).toHaveLength(1);
  });
});

describe("how often one person may replace a household's code", () => {
  it("L5: an editor, whom the owner gate refuses, is refused by the limit after ten", async () => {
    const { db, app } = build();
    const { id } = theFamily(db);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      statuses.push((await regenerate(app, id, EDITOR)).status);
    }
    expect(statuses).toEqual([...Array.from({ length: 10 }, () => 403), 429]);
  });

  it("L5: ten times a minute, and another owner's requests are not counted with theirs", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const { id } = theFamily(db);
    for (let i = 0; i < 10; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      expect((await regenerate(app, id)).status).toBe(200);
    }
    const code = household(db, id).publicId;
    expect((await regenerate(app, id)).status).toBe(429);
    expect(household(db, id).publicId).toBe(code);
    expect(records.records()).toHaveLength(10);
    expect((await regenerate(app, id, SECOND_OWNER)).status).toBe(200);
    expect((await remint(app, "simple")).status).toBe(200);
    const other = build();
    expect((await regenerate(other.app, theFamily(other.db).id)).status).toBe(200);
  });
});

describe("the time a household's code last changed", () => {
  it("L6: moves with neither an open, a share nor a household turned off and on", async () => {
    const { db, app } = build();
    const { id } = theFamily(db);
    const others = async (code: string) => {
      const headers = {
        "content-type": "application/json",
        "cf-connecting-ip": TEST_CF_IP,
        origin: ORIGIN,
      };
      const statuses = [
        await app.fetch(
          new Request("http://localhost/api/claim", {
            method: "POST",
            headers,
            body: JSON.stringify({ publicId: code }),
          }),
        ),
        await app.fetch(
          await ownerRequest(`/families/${id}/mark-shared`, OWNER, { publicId: code }),
        ),
        await app.fetch(await ownerRequest(`/families/${id}/deactivate`)),
        await app.fetch(await ownerRequest(`/families/${id}/reactivate`)),
      ].map(({ status }) => status);
      expect(statuses).toEqual([200, 200, 200, 200]);
      expect(household(db, id).firstOpenedAt).not.toBeNull();
      expect(household(db, id).codeSharedAt).not.toBeNull();
    };
    await others(FAMILY_CODE);
    expect(changedAtS(db, id)).toBeNull();

    expect((await regenerate(app, id)).status).toBe(200);
    const changed = changedAtS(db, id);
    expect(changed).toEqual(expect.any(Number));
    setSystemTime(Temporal.Now.instant().epochMilliseconds + 5_000);
    await others(household(db, id).publicId);
    expect(changedAtS(db, id)).toBe(changed);
    expect(db.select().from(weddings).where(eq(weddings.id, W)).get()?.codeStyle).toBe("secure");
  });
});

describe("a household's new code beside what else changes the household", () => {
  const HOST_CODE = "HOST-PREVIEWCODE0000";
  const setChanged = (db: TestDb, id: string, at: Temporal.Instant) =>
    db.update(families).set({ codeChangedAt: at }).where(eq(families.id, id)).run();

  it("L9: is neither sent nor opened, and its row is newer", async () => {
    const { db, app } = build();
    const { id } = theFamily(db);
    const old = Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds - 86_400_000,
    );
    db.update(families)
      .set({ codeSharedAt: old, firstOpenedAt: old, updatedAt: old })
      .where(eq(families.id, id))
      .run();
    expect((await regenerate(app, id)).status).toBe(200);
    const { codeSharedAt, firstOpenedAt, updatedAt } = household(db, id);
    expect({ codeSharedAt, firstOpenedAt }).toEqual({ codeSharedAt: null, firstOpenedAt: null });
    expect(updatedAt.epochMilliseconds).toBeGreaterThan(old.epochMilliseconds + 1_000);
  });

  it.each([
    [
      "409 when its code was replaced meanwhile",
      (db: TestDb, id: string) =>
        void db.update(families).set({ publicId: "LIVE-CODE" }).where(eq(families.id, id)).run(),
      { status: 409, body: { error: "code_changed" } },
      "LIVE-CODE",
    ],
    [
      "409 when the wedding's style was changed meanwhile",
      (db: TestDb) =>
        void db.update(weddings).set({ codeStyle: "simple" }).where(eq(weddings.id, W)).run(),
      { status: 409, body: { error: "code_changed" } },
      FAMILY_CODE,
    ],
    [
      "404 when the household was removed meanwhile",
      (db: TestDb, id: string) => void db.delete(families).where(eq(families.id, id)).run(),
      { status: 404, body: { error: "family_not_found" } },
      undefined,
    ],
  ])(
    "L10: answers %s, leaves no record and signs nobody out",
    async (_name, meanwhile, answer, left) => {
      const records = memoryDeletionRecordStore();
      const { db, app } = build(records);
      const { id } = theFamily(db);
      const now = Temporal.Now.instant();
      db.insert(sessions)
        .values({
          id: "ses_kept",
          familyId: id,
          token: "kept",
          expiresAt: Temporal.Instant.fromEpochMilliseconds(now.epochMilliseconds + 60_000),
          createdAt: now,
        })
        .run();
      beforeStatement(db, /^update "families"/i, () => meanwhile(db, id));
      const res = await regenerate(app, id);
      expect({ status: res.status, body: await jsonBody(res) }).toEqual(answer);
      expect(db.select().from(families).where(eq(families.id, id)).get()?.publicId).toBe(left!);
      expect(records.records()).toEqual([]);
      expect(db.select().from(sessions).all()).toHaveLength(left === undefined ? 0 : 1);
    },
  );

  it("L15: a re-mint that finds every code changed meanwhile moves the style, keeps those codes and leaves a record", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const style = () => db.select().from(weddings).where(eq(weddings.id, W)).get()!.codeStyle;
    const to = style() === "simple" ? "secure" : "simple";
    const codes = () => households(db).map((f) => f.publicId);
    const before = codes();
    beforeStatement(db, /^update "families"/i, () => {
      db.update(families)
        .set({
          codeChangedAt: Temporal.Instant.fromEpochMilliseconds(
            Temporal.Now.instant().epochMilliseconds + 60_000,
          ),
        })
        .where(eq(families.weddingId, W))
        .run();
    });
    const res = await remint(app, to);
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 200,
      body: { codeStyle: to, reminted: 0 },
    });
    expect({ style: style(), codes: codes() }).toEqual({ style: to, codes: before });
    expect(records.records()).toMatchObject([{ kind: "household_codes_reminted", codeStyle: to }]);
  });

  it("L16: a new code for a household a change has just deleted answers 404, and leaves a record when it ends a kept code", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const { id, publicId, createdAt } = theFamily(db);
    const ahead = Temporal.Instant.fromEpochMilliseconds(
      Math.floor(Temporal.Now.instant().epochMilliseconds / 1_000) * 1_000 + 60_000,
    );
    db.insert(removedHouseholds)
      .values({
        weddingId: W,
        publicId,
        householdId: id,
        nameKey: "testtwo",
        codeChangedAt: ahead,
        createdAt,
        removedAt: createdAt,
      })
      .run();
    db.delete(families).where(eq(families.id, id)).run();
    const res = await regenerate(app, id);
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 404,
      body: { error: "family_not_found" },
    });
    expect(records.records()).toMatchObject([
      {
        kind: "household_code_replaced",
        weddingId: W,
        familyId: id,
        at: ahead.epochMilliseconds + 1_000,
      },
    ]);
    expect((await regenerate(app, id)).status).toBe(404);
    expect(records.records()).toHaveLength(1);
  });

  it("L11: is refused for the host's preview household", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const now = Temporal.Now.instant();
    db.insert(families)
      .values({
        id: "fam_preview",
        weddingId: W,
        publicId: HOST_CODE,
        familyName: "Host Preview",
        kind: "host",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    expect((await regenerate(app, "fam_preview")).status).toBe(404);
    expect(household(db, "fam_preview").publicId).toBe(HOST_CODE);
    expect(records.records()).toEqual([]);
  });

  it.each([
    [
      "the code before it",
      (db: TestDb, id: string, ahead: Temporal.Instant) => void setChanged(db, id, ahead),
    ],
    [
      "the household",
      (db: TestDb, id: string, ahead: Temporal.Instant) =>
        void db.update(families).set({ createdAt: ahead }).where(eq(families.id, id)).run(),
    ],
  ])("L12: is dated after %s, whose instance's clock ran ahead", async (_name, stamp) => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const { id } = theFamily(db);
    const ahead = Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds + 5_000,
    );
    stamp(db, id, ahead);
    expect((await regenerate(app, id)).status).toBe(200);
    expect(changedAtS(db, id)).toBe(second(ahead.epochMilliseconds) + 1);
    expect(second(records.records()[0]!.at)).toBe(changedAtS(db, id)!);
  });

  it("L12: a re-mint is dated after its newest household's code, and ends no earlier", async () => {
    const records = memoryDeletionRecordStore();
    const { db, app } = build(records);
    const { id } = theFamily(db);
    const ahead = Temporal.Instant.fromEpochMilliseconds(
      Temporal.Now.instant().epochMilliseconds + 5_000,
    );
    setChanged(db, id, ahead);
    expect((await remint(app, "simple")).status).toBe(200);
    const stamps = new Set(households(db).map((row) => changedAtS(db, row.id)));
    expect([...stamps]).toEqual([second(ahead.epochMilliseconds) + 1]);
    const [record] = records.records() as Array<{ at: number; doneAt: number }>;
    expect(second(record!.at)).toBe(second(ahead.epochMilliseconds) + 1);
    expect(record!.doneAt).toBeGreaterThanOrEqual(record!.at);
  });
});

describe("a guest who signs in with a code as it is replaced", () => {
  const claim = (app: App, code: string) =>
    app.fetch(
      new Request("http://localhost/api/claim", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": TEST_CF_IP,
          origin: ORIGIN,
        },
        body: JSON.stringify({ publicId: code }),
      }),
    );

  it.each([
    [
      "replaced",
      (db: TestDb, id: string) =>
        void db.update(families).set({ publicId: "LIVE-CODE" }).where(eq(families.id, id)).run(),
    ],
    [
      "switched off",
      (db: TestDb, id: string) =>
        void db
          .update(families)
          .set({ deactivatedAt: Temporal.Now.instant() })
          .where(eq(families.id, id))
          .run(),
    ],
    [
      "removed with its wedding",
      (db: TestDb) =>
        void db
          .update(weddings)
          .set({ deletedAt: Temporal.Now.instant() })
          .where(eq(weddings.id, W))
          .run(),
    ],
  ])("L13: is not signed in once the code was %s", async (_name, meanwhile) => {
    const { db, app } = build();
    const { id } = theFamily(db);
    beforeStatement(db, /^insert into "sessions"/i, () => meanwhile(db, id));
    const res = await claim(app, FAMILY_CODE);
    expect({ status: res.status, body: await jsonBody(res) }).toEqual({
      status: 401,
      body: { error: "Invalid credentials" },
    });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(db.select().from(sessions).all()).toEqual([]);
  });

  it("L14: does not mark the new code opened", async () => {
    const { db, app } = build();
    const { id } = theFamily(db);
    beforeStatement(db, /^update "families"/i, () => {
      db.update(families).set({ publicId: "LIVE-CODE" }).where(eq(families.id, id)).run();
    });
    await claim(app, FAMILY_CODE);
    expect(household(db, id).firstOpenedAt).toBeNull();
  });
});
