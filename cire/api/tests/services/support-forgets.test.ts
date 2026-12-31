import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import {
  organiserSessions,
  registrySettings,
  weddingHosts,
  weddings,
  weddingUpgradePurchases,
} from "@cire/db";
import {
  type DeletionRecord,
  type ErasureOutcome,
  r2DeletionRecordStore,
} from "@shared/db-utils/deletion-records";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { DbService } from "../../src/db";
import { databaseNowMs } from "../../src/db/clock";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { type SupportBinding, supportExpected } from "../../src/lib/support-worker";
import { CIRE_METRICS } from "../../src/metrics";
import { runCire } from "../../src/observability";
import {
  accountErasureService,
  MAX_LOWER_SEATS_PER_CALL,
  MAX_OWNED_WEDDINGS_PER_CALL,
} from "../../src/services/account-erasure";
import { replayCireRecords } from "../../src/services/deletion-replay";
import { maintenanceSweeps } from "../../src/services/maintenance-sweeps";
import { createSupportClient } from "../../src/services/support";
import {
  drainSupportForgets,
  forgetAtOnce,
  forgetQueuedTickets,
  FORGET_PASSES,
  FORGETS_PER_PASS,
  queuePeopleForgets,
  queueWeddingForget,
  unreadAnswers,
} from "../../src/services/support-forgets";
import { beforeStatement, failStatements, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { counterValue } from "../test-helpers/metrics-harness";
import { fakeForgetWorker, type ForgetCall, forgetSizeOf } from "../test-helpers/support-worker";
import { insertWedding } from "../test-helpers/wedding";

const NOW = Temporal.Instant.from("2026-12-31T04:30:00.000Z");
const NOW_MS = NOW.epochMilliseconds;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const ACCOUNT = "acc_leaving";
const P = "usr_leaving";
const P2 = "usr_leaving_second";
const O = "usr_staying";

const SCOPES = ["host", "all_but_payout", "account"] as const;
type Scope = (typeof SCOPES)[number];
type Role = "owner" | "editor" | "viewer" | "helper";
type Kind = "person" | "wedding";

interface Row {
  readonly kind: Kind;
  readonly id: string;
  readonly askedAt: number;
  readonly answeredAt: number | null;
  readonly failedAt: number | null;
}

const daysAgo = (days: number) => NOW.subtract({ hours: 24 * days });

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

function wedding(
  db: TestDb,
  id: string,
  seats: Readonly<Record<string, Role>>,
  deletedAt: Temporal.Instant | null = null,
): void {
  insertWedding(db, {
    id,
    slug: `slug-${id}`,
    displayName: `Wedding ${id}`,
    createdAt: daysAgo(60),
    deletedAt,
  });
  for (const [osnProfileId, role] of Object.entries(seats)) seat(db, id, osnProfileId, role);
}

function seat(db: TestDb, weddingId: string, osnProfileId: string, role: Role): void {
  db.insert(weddingHosts)
    .values({
      id: `whost_${weddingId}_${osnProfileId}`,
      weddingId,
      osnProfileId,
      addedByOsnProfileId: osnProfileId,
      role,
      createdAt: daysAgo(30),
    })
    .run();
}

function holdsPayoutAccount(db: TestDb, weddingId: string, profile: string): void {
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

function signedIn(db: TestDb, profile: string): void {
  db.insert(organiserSessions)
    .values({
      id: `oss_${profile}`,
      token: `tok_${profile}`,
      osnProfileId: profile,
      osnSub: "sub",
      expiresAt: Temporal.Now.instant().add({ hours: 24 }),
      createdAt: NOW,
    })
    .run();
}

const sessionsOf = (db: TestDb, profile: string) =>
  db.select().from(organiserSessions).where(eq(organiserSessions.osnProfileId, profile)).all()
    .length;

function queue(
  db: TestDb,
  kind: Kind,
  id: string,
  { askedAt = NOW_MS - HOUR_MS, answeredAt = null, failedAt = null }: Partial<Row> = {},
): void {
  db.run(
    sql`INSERT INTO support_forgets (kind, id, asked_at, answered_at, failed_at) VALUES (${kind}, ${id}, ${askedAt}, ${answeredAt}, ${failedAt})`,
  );
}

const queueMany = (db: TestDb, kind: Kind, count: number, over: Partial<Row> = {}) => {
  for (let i = 0; i < count; i += 1) queue(db, kind, `${kind}_${i}`, over);
};

const rowsOf = (db: TestDb): Row[] =>
  db.all<Row>(
    sql`SELECT kind, id, asked_at AS askedAt, answered_at AS answeredAt, failed_at AS failedAt FROM support_forgets ORDER BY kind, id`,
  );

const queued = (db: TestDb) => rowsOf(db).map(({ id }) => id);

const clockOf = (db: TestDb): number =>
  Number(db.all<{ now: number }>(sql`SELECT ${databaseNowMs} AS now`)[0]!.now);

const erase = (
  db: TestDb,
  scope: Scope,
  { profileIds = [P], expected = true }: { profileIds?: string[]; expected?: boolean } = {},
) =>
  run(
    db,
    accountErasureService.eraseWithOutcomes({
      accountId: ACCOUNT,
      profileIds,
      scope,
      aiExpected: false,
      supportExpected: expected,
    }),
  );

const purge = (db: TestDb, support: { binding: SupportBinding | null; expected: boolean }) =>
  run(db, maintenanceSweeps.purgeDeletedWeddings(NOW, {}, {}, { aiExpected: false, support }));

const peopleOf = (calls: readonly ForgetCall[]) =>
  calls.flatMap((call) => (call.method === "forgetPeople" ? [...call.input.people] : []));

const refusing =
  (...bad: readonly string[]) =>
  (call: ForgetCall) =>
    call.method === "forgetPeople" && call.input.people.some(({ profile }) => bad.includes(profile))
      ? { ok: false, error: "bad_request" }
      : { ok: true };

afterEach(() => {
  setSystemTime();
});

describe("supportExpected", () => {
  it("is what a production tier, with neither a binding nor the variable, lacks", () => {
    expect(supportExpected({})).toBe(false);
  });
});

describe("a person's data that goes", () => {
  it.each(SCOPES)(
    "%s: queues every profile in the batch that finishes, by the database's clock whatever the Worker's says, and answers the times it wrote",
    async (scope) => {
      const db = createDb(":memory:");
      wedding(db, "w_alone", { [P]: "owner" });
      wedding(db, "w_edit", { [O]: "owner", [P2]: "editor" });
      signedIn(db, P);
      setSystemTime(Temporal.Now.instant().epochMilliseconds + 3 * HOUR_MS);
      const before = clockOf(db);
      const erased = await erase(db, scope, { profileIds: [P, P2] });
      const after = clockOf(db);

      expect(erased.result.status).toBe("done");
      expect(sessionsOf(db, P)).toBe(0);
      const rows = rowsOf(db);
      expect(rows).toEqual(
        [P, P2].map((id) => ({
          kind: "person",
          id,
          askedAt: expect.any(Number),
          answeredAt: null,
          failedAt: null,
        })),
      );
      for (const { askedAt } of rows) {
        expect(askedAt).toBeGreaterThanOrEqual(before);
        expect(askedAt).toBeLessThanOrEqual(after);
      }
      expect(erased.forget.toSorted((a, b) => a.profile.localeCompare(b.profile))).toEqual(
        rows.map(({ id, askedAt }) => ({ profile: id, before: askedAt })),
      );
    },
  );

  it.each(SCOPES)(
    "%s: where the queue refuses its row, the batch it is in takes nothing either, and the next call finishes",
    async (scope) => {
      const db = createDb(":memory:");
      wedding(db, "w_edit", { [O]: "owner", [P]: "editor" });
      signedIn(db, P);
      const seatsOf = () =>
        db.select().from(weddingHosts).where(eq(weddingHosts.osnProfileId, P)).all().length;
      const failing = failStatements(db, (statement) => statement.includes("support_forgets"));
      await captureLogs(() => expect(erase(db, scope)).rejects.toThrow());
      expect(failing.failed()).toBe(1);
      failing.restore();
      expect(seatsOf()).toBe(1);
      expect(sessionsOf(db, P)).toBe(scope === "host" ? 1 : 0);
      expect(rowsOf(db)).toEqual([]);

      expect((await erase(db, scope)).result.status).toBe("done");
      expect([seatsOf(), sessionsOf(db, P)]).toEqual([0, 0]);
      expect(queued(db)).toEqual([P]);
    },
  );

  it.each(SCOPES)(
    "%s: where no support Worker is expected, as on production, queues nothing, sends no statement for it and answers no one",
    async (scope) => {
      const db = createDb(":memory:");
      wedding(db, "w_alone", { [P]: "owner" });
      const statements = recordStatements(db);
      const erased = await erase(db, scope, { expected: false });
      expect(erased).toMatchObject({ result: { status: "done" }, forget: [] });
      expect(statements.filter((s) => s.sql.includes("support_forgets"))).toEqual([]);
      expect(rowsOf(db)).toEqual([]);
    },
  );

  it.each(SCOPES)(
    "%s: a call that leaves seats below owner queues nothing, and the one that takes the last does",
    async (scope) => {
      const db = createDb(":memory:");
      for (let i = 0; i <= MAX_LOWER_SEATS_PER_CALL; i += 1) {
        wedding(db, `w${i}`, { [O]: "owner", [P]: "viewer" });
      }
      expect(await erase(db, scope)).toMatchObject({
        result: { status: "not_finished" },
        forget: [],
      });
      expect(rowsOf(db)).toEqual([]);
      const last = await erase(db, scope);
      expect(last.result.status).toBe("done");
      expect(last.forget.map(({ profile }) => profile)).toEqual([P]);
      expect(queued(db)).toEqual([P]);
    },
  );

  it.each(SCOPES)("%s: a call that leaves an owned wedding queues nothing", async (scope) => {
    const db = createDb(":memory:");
    for (let i = 0; i <= MAX_OWNED_WEDDINGS_PER_CALL; i += 1)
      wedding(db, `w${i}`, { [P]: "owner" });
    expect(await erase(db, scope)).toMatchObject({
      result: { status: "not_finished" },
      forget: [],
    });
    expect(rowsOf(db)).toEqual([]);
    expect((await erase(db, scope)).result.status).toBe("done");
    expect(queued(db)).toEqual([P]);
  });

  it.each(SCOPES)(
    "%s: a seat given just before the last batch queues nothing until it goes too",
    async (scope) => {
      const db = createDb(":memory:");
      wedding(db, "w_late", { [O]: "owner" });
      signedIn(db, P);
      beforeStatement(db, /^delete from "host_rsvp_notices"/, () => seat(db, "w_late", P, "owner"));
      expect(await erase(db, scope)).toMatchObject({
        result: { status: "not_finished" },
        forget: [],
      });
      expect(rowsOf(db)).toEqual([]);
      expect((await erase(db, scope)).result.status).toBe("done");
      expect(queued(db)).toEqual([P]);
    },
  );

  it("a host's removal stopped by the payout account they hold queues nothing, and an operator's, which keeps that seat, queues them", async () => {
    const db = createDb(":memory:");
    wedding(db, "w_held", { [P]: "owner", [O]: "owner" });
    holdsPayoutAccount(db, "w_held", P);
    expect((await erase(db, "host")).result.status).toBe("not_finished");
    expect(rowsOf(db)).toEqual([]);
    expect((await erase(db, "all_but_payout")).result.status).toBe("done");
    expect(queued(db)).toEqual([P]);
  });

  it("queued again, a row takes the later time, always past its own, and is asked anew", async () => {
    const db = createDb(":memory:");
    const ahead = NOW_MS + 100 * 365 * DAY_MS;
    queue(db, "person", P, { askedAt: ahead, answeredAt: 5, failedAt: 6 });
    queue(db, "person", P2, { askedAt: 1, answeredAt: 5, failedAt: 6 });
    const before = clockOf(db);
    await queuePeopleForgets(db, [P, P2], sql`1`);
    const [first, second] = rowsOf(db);
    expect(first).toEqual({
      kind: "person",
      id: P,
      askedAt: ahead + 1,
      answeredAt: null,
      failedAt: null,
    });
    expect(second).toMatchObject({ id: P2, answeredAt: null, failedAt: null });
    expect(second!.askedAt).toBeGreaterThanOrEqual(before);
  });

  it("takes a person and a wedding, and no other kind", () => {
    const db = createDb(":memory:");
    queue(db, "person", "same_id");
    queue(db, "wedding", "same_id");
    expect(() => queue(db, "listing" as Kind, "dv_1")).toThrow();
    expect(rowsOf(db)).toHaveLength(2);
  });
});

describe("a purged wedding", () => {
  const seeded = () => {
    const db = createDb(":memory:");
    wedding(db, "w_past", { [P]: "owner", [O]: "editor" }, daysAgo(9));
    wedding(db, "w_older", { [O]: "owner" }, daysAgo(10));
    wedding(db, "w_recent", { [P]: "owner" }, daysAgo(1));
    wedding(db, "w_live", { [P]: "owner" });
    return db;
  };

  it("is queued with its delete, and asked at once, in one call for the run that touches no row", async () => {
    const db = seeded();
    const support = fakeForgetWorker();
    expect(await purge(db, { binding: support.binding, expected: true })).toMatchObject({
      purged: 2,
    });
    expect(support.calls).toEqual([
      { method: "forgetSubjects", input: { ids: ["w_older", "w_past"] } },
    ]);
    expect(rowsOf(db)).toEqual(
      ["w_older", "w_past"].map((id) => ({
        kind: "wedding",
        id,
        askedAt: expect.any(Number),
        answeredAt: null,
        failedAt: null,
      })),
    );
  });

  it("is still purged and queued when the Worker fails", async () => {
    const db = seeded();
    const { binding } = fakeForgetWorker(() => Promise.reject(new Error("w_past is bad")));
    const logs = await captureLogs(async () => {
      expect(await purge(db, { binding, expected: true })).toMatchObject({ purged: 2, errors: 0 });
    });
    expect(queued(db)).toEqual(["w_older", "w_past"]);
    expect(logs).toContain("Musubi support forget failed");
    expect(logs).toContain('"reason":"threw"');
    expect(logs).not.toContain("w_past is bad");
  });

  it("queues and asks nothing where no Worker is expected", async () => {
    const db = seeded();
    const support = fakeForgetWorker();
    const statements = recordStatements(db);
    expect(await purge(db, { binding: support.binding, expected: false })).toMatchObject({
      purged: 2,
    });
    expect(statements.filter((s) => s.sql.includes("support_forgets"))).toEqual([]);
    expect(support.calls).toEqual([]);
  });

  it("that a payment holds after it was read is not queued, and no one is asked", async () => {
    const db = createDb(":memory:");
    wedding(db, "w_past", { [P]: "owner" }, daysAgo(9));
    beforeStatement(db, /^select "events_r2_key"/, () => {
      db.insert(weddingUpgradePurchases)
        .values({
          id: "upg_late",
          weddingId: "w_past",
          entitlement: "gold",
          status: "pending",
          createdByOsnProfileId: P,
          createdAt: NOW,
          updatedAt: NOW,
        })
        .run();
    });
    const support = fakeForgetWorker();
    expect(await purge(db, { binding: support.binding, expected: true })).toMatchObject({
      purged: 0,
      held: 1,
    });
    expect(rowsOf(db)).toEqual([]);
    expect(support.calls).toEqual([]);
  });
});

describe("a replay after a restore", () => {
  const SINCE_MS = NOW_MS - 10 * HOUR_MS;
  const UNTIL_MS = NOW_MS - HOUR_MS;
  const at = (minutes: number) => SINCE_MS + minutes * MINUTE_MS;

  type ErasureKind = "organiser_data_removed" | "cire_data_erased" | "account_erased";

  const record = (
    kind: ErasureKind,
    atMs: number,
    accountId: string,
    profileIds: string[],
    outcome?: Partial<ErasureOutcome>,
  ): DeletionRecord =>
    ({
      v: 1,
      kind,
      at: atMs,
      accountId,
      profileIds,
      ...(kind === "account_erased" ? {} : { deleteEverything: true, deleteActions: [] }),
      ...(outcome && {
        outcome: {
          deletedWeddings: [],
          removedSeats: [],
          unsettledWeddings: [],
          cleanUp: "done",
          finished: true,
          ...outcome,
        },
      }),
    }) as DeletionRecord;

  async function replay(
    db: TestDb,
    records: readonly DeletionRecord[],
    {
      expected = true,
      dryRun = false,
      budget = 100,
    }: { expected?: boolean; dryRun?: boolean; budget?: number } = {},
  ) {
    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore");
    const store = r2DeletionRecordStore(bucket);
    for (const one of records) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await Effect.runPromise(store.write(one));
    }
    const result = await run(
      db,
      replayCireRecords({
        bucket,
        sinceMs: SINCE_MS,
        untilMs: UNTIL_MS,
        run: NOW_MS,
        dryRun,
        cursor: null,
        nowMs: NOW_MS,
        aiExpected: false,
        supportExpected: expected,
        statementBudget: budget,
      }),
    );
    expect(result.done).toBe(true);
    return result;
  }

  it("queues each finished record's profiles with that record's own time, and the later of two", async () => {
    const db = createDb(":memory:");
    await replay(db, [
      record("organiser_data_removed", at(1), "acc_1", ["usr_1a", "usr_1b"], { doneAt: at(2) }),
      record("cire_data_erased", at(3), "acc_1", ["usr_1b", "usr_1c"], { doneAt: at(4) }),
      record("cire_data_erased", at(5), "acc_2", ["usr_2"]),
    ]);
    expect(rowsOf(db).map(({ kind, id, askedAt }) => [kind, id, askedAt])).toEqual([
      ["person", "usr_1a", at(2)],
      ["person", "usr_1b", at(4)],
      ["person", "usr_1c", at(4)],
    ]);
  });

  it("takes the later end of two records, though the one that began later ended first", async () => {
    const db = createDb(":memory:");
    await replay(db, [
      record("cire_data_erased", at(1), "acc_1", [P], { doneAt: at(9) }),
      record("cire_data_erased", at(3), "acc_1", [P], { doneAt: at(4) }),
    ]);
    expect(rowsOf(db).map(({ id, askedAt }) => [id, askedAt])).toEqual([[P, at(9)]]);
  });

  it("queues again a person whose row stands, at the record's time or 1 ms after the row's own, and finishes each time it is run", async () => {
    const db = createDb(":memory:");
    queue(db, "person", "usr_later", { askedAt: at(9), answeredAt: at(10), failedAt: at(11) });
    queue(db, "person", "usr_earlier", { askedAt: at(1), answeredAt: at(10), failedAt: at(11) });
    const records = [
      record("cire_data_erased", at(3), "acc_1", ["usr_later", "usr_earlier"], { doneAt: at(4) }),
    ];
    const row = (id: string, askedAt: number) => ({
      kind: "person" as const,
      id,
      askedAt,
      answeredAt: null,
      failedAt: null,
    });
    await replay(db, records);
    expect(rowsOf(db)).toEqual([row("usr_earlier", at(4)), row("usr_later", at(9) + 1)]);
    await replay(db, records);
    expect(rowsOf(db)).toEqual([row("usr_earlier", at(4) + 1), row("usr_later", at(9) + 2)]);
  });

  it("queues an account's deletion with its own time too, and one with no time of its end with the time it began", async () => {
    const db = createDb(":memory:");
    await replay(db, [
      record("account_erased", at(6), "acc_1", ["usr_ended"], { doneAt: at(7) }),
      record("account_erased", at(8), "acc_2", ["usr_began"], {}),
    ]);
    expect(rowsOf(db).map(({ id, askedAt }) => [id, askedAt])).toEqual([
      ["usr_began", at(8)],
      ["usr_ended", at(7)],
    ]);
  });

  it.each(["organiser_data_removed", "cire_data_erased", "account_erased"] as const)(
    "queues nothing for %s that stopped part way or has no outcome, though it ends their sessions",
    async (kind) => {
      const db = createDb(":memory:");
      await replay(db, [
        record(kind, at(1), "acc_1", ["usr_part"], { finished: false, doneAt: at(2) }),
        record(kind, at(3), "acc_2", ["usr_none"]),
      ]);
      expect(rowsOf(db)).toEqual([]);
    },
  );

  it("queues nothing in a dry run, nor where no Worker is expected", async () => {
    const db = createDb(":memory:");
    const records = [record("account_erased", at(1), "acc_1", [P], { doneAt: at(2) })];
    const statements = recordStatements(db);
    await replay(db, records, { dryRun: true });
    await replay(db, records, { expected: false });
    expect(statements.filter((s) => s.sql.includes("support_forgets"))).toEqual([]);
    expect(rowsOf(db)).toEqual([]);
  });

  it("is charged and sends one statement more, and does not count the row it queues as a change", async () => {
    const records = [record("account_erased", at(1), "acc_1", [P], { doneAt: at(2) })];
    const sent: number[] = [];
    for (const expected of [false, true]) {
      const db = createDb(":memory:");
      const statements = recordStatements(db);
      // oxlint-disable-next-line no-await-in-loop -- one database at a time
      const { counts } = await replay(db, records, { expected });
      expect(counts.account_erased).toMatchObject({ applied: 0, unchanged: 1 });
      sent.push(statements.length);
    }
    expect(sent[1]).toBe(sent[0]! + 1);

    const CHARGED = 1 + 19 + 1;
    for (const [expected, budget, outcome] of [
      [false, CHARGED, "unchanged"],
      [true, CHARGED, "needs_operator"],
      [true, CHARGED + 1, "unchanged"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- as above
      const { counts } = await replay(createDb(":memory:"), records, { expected, budget });
      expect({ expected, budget, count: counts.account_erased[outcome] }).toEqual({
        expected,
        budget,
        count: 1,
      });
    }
  });
});

const drain = (
  db: TestDb,
  binding: SupportBinding | null,
  options: Parameters<typeof drainSupportForgets>[1] = {},
) =>
  runCire(
    drainSupportForgets(binding, { nowMs: NOW_MS, ...options }).pipe(
      Effect.provideService(DbService, db),
    ),
  );

const calls = (operation: "forget_people" | "forget_subjects", outcome: "ok" | "unavailable") =>
  counterValue(CIRE_METRICS.supportCalls, { operation, outcome });

describe("drainSupportForgets", () => {
  const twoRows = () => {
    const db = createDb(":memory:");
    queue(db, "person", P, { askedAt: NOW_MS - 3 * HOUR_MS - 1 });
    queue(db, "wedding", "w_gone", { askedAt: NOW_MS - 2 * HOUR_MS });
    return db;
  };

  it("sends each person with the time their data went, and the weddings in a call of their own", async () => {
    const db = twoRows();
    const support = fakeForgetWorker();
    const before = [await calls("forget_people", "ok"), await calls("forget_subjects", "ok")];
    expect(await drain(db, support.binding)).toEqual({ called: 2, answered: 2, waiting: 0 });
    expect(support.calls).toEqual([
      {
        method: "forgetPeople",
        input: { people: [{ profile: P, before: NOW_MS - 3 * HOUR_MS - 1 }] },
      },
      { method: "forgetSubjects", input: { ids: ["w_gone"] } },
    ]);
    expect([await calls("forget_people", "ok"), await calls("forget_subjects", "ok")]).toEqual(
      before.map((n) => n + 1),
    );
  });

  it("keeps a row asked once, does not ask again for 59 minutes, and deletes it on the second answer an hour after the first", async () => {
    const db = twoRows();
    const support = fakeForgetWorker();
    await drain(db, support.binding);
    const kept = [
      {
        kind: "person",
        id: P,
        askedAt: NOW_MS - 3 * HOUR_MS - 1,
        answeredAt: NOW_MS,
        failedAt: null,
      },
      {
        kind: "wedding",
        id: "w_gone",
        askedAt: NOW_MS - 2 * HOUR_MS,
        answeredAt: NOW_MS,
        failedAt: null,
      },
    ];
    expect(rowsOf(db)).toEqual(kept as Row[]);

    for (const later of [0, 59 * MINUTE_MS, HOUR_MS - 1]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      expect(await drain(db, support.binding, { nowMs: NOW_MS + later })).toEqual({
        called: 0,
        answered: 0,
        waiting: 0,
      });
    }
    expect(support.calls).toHaveLength(2);
    expect(rowsOf(db)).toEqual(kept as Row[]);

    expect(await drain(db, support.binding, { nowMs: NOW_MS + HOUR_MS })).toEqual({
      called: 2,
      answered: 2,
      waiting: 0,
    });
    expect(support.calls.slice(2)).toEqual(support.calls.slice(0, 2));
    expect(rowsOf(db)).toEqual([]);
  });

  it("a second ask that fails keeps the row, still due, and an answer after it deletes the row", async () => {
    const db = createDb(":memory:");
    queue(db, "person", P, { answeredAt: NOW_MS - DAY_MS });
    await captureLogs(() =>
      drain(db, fakeForgetWorker(() => ({ ok: false, error: "unavailable" })).binding),
    );
    expect(rowsOf(db)).toEqual([
      {
        kind: "person",
        id: P,
        askedAt: NOW_MS - HOUR_MS,
        answeredAt: NOW_MS - DAY_MS,
        failedAt: NOW_MS,
      },
    ]);
    await drain(db, fakeForgetWorker().binding, { nowMs: NOW_MS + 1 });
    expect(rowsOf(db)).toEqual([]);
  });

  it("a first answer clears the failure before it", async () => {
    const db = createDb(":memory:");
    queue(db, "person", P, { failedAt: NOW_MS - DAY_MS });
    await drain(db, fakeForgetWorker().binding);
    expect(rowsOf(db)).toMatchObject([{ answeredAt: NOW_MS, failedAt: null }]);
  });

  it.each([
    ["first ask is answered", null, { ok: true }],
    ["second ask is answered", NOW_MS - DAY_MS, { ok: true }],
    ["ask fails", null, { ok: false, error: "unavailable" }],
  ] as const)(
    "a removal queued again while its %s is untouched by the answer, and goes with its new time",
    async (_when, answeredAt, answer) => {
      const db = createDb(":memory:");
      const ahead = NOW_MS + 100 * 365 * DAY_MS;
      queue(db, "person", P, { askedAt: ahead, answeredAt });
      const support = fakeForgetWorker(async () => {
        await queuePeopleForgets(db, [P], sql`1`);
        return answer;
      });
      await captureLogs(() => drain(db, support.binding, { mayRun: once() }));
      const again = { kind: "person", id: P, askedAt: ahead + 1, answeredAt: null, failedAt: null };
      expect(rowsOf(db)).toEqual([again] as Row[]);

      const next = fakeForgetWorker();
      await drain(db, next.binding);
      expect(peopleOf(next.calls)).toEqual([{ profile: P, before: ahead + 1 }]);
    },
  );

  it("a refused person holds back no wedding, and in time no one else", async () => {
    const db = createDb(":memory:");
    queue(db, "person", "person_bad", { askedAt: 1 });
    queueMany(db, "person", 150);
    queueMany(db, "wedding", 49);
    const support = fakeForgetWorker(refusing("person_bad"));
    await captureLogs(async () => {
      await drain(db, support.binding);
      const first = rowsOf(db);
      expect(first.filter(({ kind }) => kind === "wedding")).toHaveLength(49);
      expect(
        first.every(({ kind, answeredAt }) => kind === "person" || answeredAt === NOW_MS),
      ).toBe(true);
      for (let day = 1; day <= 14 && queued(db).length > 1; day += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one run a day
        await drain(db, support.binding, { nowMs: NOW_MS + day * DAY_MS });
      }
    });
    expect(queued(db)).toEqual(["person_bad"]);
  });

  it("asks for a refused batch again as two halves that hold each of its people once", async () => {
    const db = createDb(":memory:");
    queue(db, "person", "person_bad");
    queueMany(db, "person", 4);
    const support = fakeForgetWorker(refusing("person_bad"));
    await captureLogs(() => drain(db, support.binding, { mayRun: once() }));
    const [whole, ...halves] = support.calls.map((call) =>
      peopleOf([call]).map(({ profile }) => profile),
    );
    expect(whole).toHaveLength(5);
    expect(halves).toHaveLength(2);
    expect(halves.flat().toSorted()).toEqual(whole!.toSorted());
  });

  it("two refused people, first and last by id among rows of one time, hold back no one else for good", async () => {
    const db = createDb(":memory:");
    queue(db, "person", "a_bad");
    queueMany(db, "person", 60);
    queue(db, "person", "z_bad");
    const support = fakeForgetWorker(refusing("a_bad", "z_bad"));
    await captureLogs(async () => {
      for (let day = 0; day < 100 && queued(db).length > 2; day += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one run a day
        await drain(db, support.binding, { nowMs: NOW_MS + day * DAY_MS });
      }
    });
    expect(queued(db)).toEqual(["a_bad", "z_bad"]);
  });

  it("a wedding the Worker refuses holds back no person", async () => {
    const db = twoRows();
    const { binding } = fakeForgetWorker(({ method }) =>
      method === "forgetSubjects" ? { ok: false, error: "bad_request" } : { ok: true },
    );
    const logs = await captureLogs(async () => {
      expect(await drain(db, binding, { mayRun: once() })).toEqual({
        called: 2,
        answered: 1,
        waiting: 1,
      });
    });
    expect(logs).toContain(`{"reason":"bad_request","waiting":1,"age_hours":2}`);
    expect(rowsOf(db)).toMatchObject([
      { kind: "person", answeredAt: NOW_MS, failedAt: null },
      { kind: "wedding", answeredAt: null, failedAt: NOW_MS },
    ]);
  });

  const failures: ReadonlyArray<readonly [string, () => unknown, string]> = [
    ["throws", () => Promise.reject(new Error(`${P} is bad`)), "threw"],
    ["answers nothing", () => null, "answer_outside_contract"],
    [
      "answers an error in free text",
      () => ({ ok: false, error: `No such ${P}` }),
      "answer_outside_contract",
    ],
    ["refuses", () => ({ ok: false, error: "bad_request" }), "bad_request"],
    ["is unavailable", () => ({ ok: false, error: "unavailable" }), "unavailable"],
  ];

  it.each(failures)(
    "keeps both rows when the Worker %s, logs one line with no id, and asks again next run",
    async (_label, answer, reason) => {
      const db = twoRows();
      const logs = await captureLogs(async () => {
        expect(await drain(db, fakeForgetWorker(answer).binding)).toEqual({
          called: 2,
          answered: 0,
          waiting: 2,
        });
      });
      expect(rowsOf(db).map(({ answeredAt, failedAt }) => [answeredAt, failedAt])).toEqual([
        [null, NOW_MS],
        [null, NOW_MS],
      ]);
      expect(logs.match(/ERROR/g)).toHaveLength(1);
      expect(logs).toContain("Musubi support forgets waiting");
      expect(logs).toContain(`{"reason":"${reason}","waiting":2,"age_hours":3}`);
      expect(logs).not.toContain(P);
      expect(logs).not.toContain("w_gone");

      const up = fakeForgetWorker();
      await drain(db, up.binding, { nowMs: NOW_MS + DAY_MS });
      expect(up.calls).toHaveLength(2);
    },
  );

  it("with no binding, sends nothing, keeps every row as it was, and logs once with no id", async () => {
    const db = twoRows();
    const rows = rowsOf(db);
    const logs = await captureLogs(async () => {
      expect(await drain(db, null)).toEqual({ called: 0, answered: 0, waiting: 2 });
    });
    expect(rowsOf(db)).toEqual(rows);
    expect(logs.match(/ERROR/g)).toHaveLength(1);
    expect(logs).toContain('{"reason":"not_bound","waiting":2,"age_hours":3}');
    expect(logs).not.toContain(P);
    expect(logs).not.toContain("w_gone");
  });

  it("calls nothing and logs nothing when no row is due", async () => {
    const db = createDb(":memory:");
    const support = fakeForgetWorker();
    const logs = await captureLogs(async () => {
      await drain(db, support.binding);
      await drain(db, null);
    });
    expect(support.calls).toEqual([]);
    expect(logs).toBe("");
  });

  it("gives each call 10 seconds", async () => {
    const db = createDb(":memory:");
    queue(db, "person", P);
    await givesUpAt(10_000, db, (binding) => drainSupportForgets(binding, { nowMs: NOW_MS }));
    expect(rowsOf(db)).toMatchObject([{ answeredAt: null, failedAt: NOW_MS }]);
  });

  it("asks before each pass whether it may run", async () => {
    const db = createDb(":memory:");
    queueMany(db, "person", FORGETS_PER_PASS + 1);
    const support = fakeForgetWorker();
    await drain(db, support.binding, { mayRun: Effect.succeed(false) });
    expect(support.calls).toEqual([]);
    await drain(db, support.binding, { mayRun: once() });
    expect(support.calls.map(forgetSizeOf)).toEqual([FORGETS_PER_PASS]);
  });

  it("sends the rows that failed last behind the rest", async () => {
    const db = createDb(":memory:");
    queue(db, "person", "person_failed", { askedAt: 1, failedAt: NOW_MS - 1 });
    queueMany(db, "person", FORGETS_PER_PASS, { askedAt: NOW_MS - 1_000 });
    const support = fakeForgetWorker();
    await drain(db, support.binding);
    expect(support.calls.map(forgetSizeOf)).toEqual([FORGETS_PER_PASS, 1]);
    expect(peopleOf(support.calls.slice(1))).toEqual([{ profile: "person_failed", before: 1 }]);
  });

  it("sends rows asked long ago but answered since behind rows asked in between", async () => {
    const db = createDb(":memory:");
    queueMany(db, "person", FORGETS_PER_PASS, {
      askedAt: NOW_MS - 10 * HOUR_MS,
      answeredAt: NOW_MS - 2 * HOUR_MS,
    });
    const between = ["usr_between_1", "usr_between_2", "usr_between_3"];
    for (const id of between) queue(db, "person", id, { askedAt: NOW_MS - 5 * HOUR_MS });
    const support = fakeForgetWorker();
    await drain(db, support.binding, { mayRun: once() });
    const sent = peopleOf(support.calls).map(({ profile }) => profile);
    expect(sent).toHaveLength(FORGETS_PER_PASS);
    expect(sent.slice(0, between.length).toSorted()).toEqual(between);
  });

  it("stops at 2 passes: at most 8 statements and 12 calls, whatever fails", async () => {
    const db = createDb(":memory:");
    for (const [kind, answeredAt] of [
      ["person", null],
      ["wedding", NOW_MS - HOUR_MS],
    ] as const) {
      queueMany(db, kind, 300, { answeredAt });
    }
    const support = fakeForgetWorker((_call, nth) =>
      nth % 3 === 2 ? { ok: true } : { ok: false, error: "unavailable" },
    );
    const statements = recordStatements(db);
    await captureLogs(async () => {
      expect(await drain(db, support.binding)).toMatchObject({ called: 400 });
    });
    expect({ passes: FORGET_PASSES, rows: FORGETS_PER_PASS }).toEqual({ passes: 2, rows: 200 });
    expect(support.calls).toHaveLength(12);
    expect(statements).toHaveLength(8);
  });

  it("stops after a pass the Worker could not take at all, and goes on after one it refused", async () => {
    for (const [error, passes] of [
      ["unavailable", 1],
      ["bad_request", 2],
    ] as const) {
      const db = createDb(":memory:");
      queueMany(db, "person", 2 * FORGETS_PER_PASS);
      const support = fakeForgetWorker(() => ({ ok: false, error }));
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      await captureLogs(() => drain(db, support.binding));
      expect({ error, calls: support.calls.length }).toEqual({ error, calls: 3 * passes });
    }
  });

  it("a database that fails is logged, with no statement text, and fails nothing", async () => {
    const db = twoRows();
    db.run(sql`DROP TABLE support_forgets`);
    const logs = await captureLogs(async () => {
      expect(await drain(db, fakeForgetWorker().binding)).toEqual({
        called: 0,
        answered: 0,
        waiting: 0,
      });
    });
    expect(logs).toContain("Musubi support forgets drain failed");
    expect(logs).not.toContain("asked_at");
  });

  it("opens a span a run and one a call, with no id on any", async () => {
    const db = twoRows();
    const spans = await captureSpans(() => drain(db, fakeForgetWorker().binding));
    const names = spans.map(({ name }) => name).filter((name) => name.startsWith("cire.support."));
    expect(names.toSorted()).toEqual([
      "cire.support.forget_people",
      "cire.support.forget_subjects",
      "cire.support.forgets.drain",
    ]);
    const text = JSON.stringify(spans);
    for (const id of [P, "w_gone"]) expect(text).not.toContain(id);
  });
});

describe("forgetAtOnce", () => {
  const people = [{ profile: P, before: NOW_MS }];

  it("calls the Worker with the ids and times it is given, and nothing for no one", async () => {
    const support = fakeForgetWorker();
    await runCire(forgetAtOnce(support.binding, { people }));
    await runCire(forgetAtOnce(support.binding, { weddings: ["w_gone"] }));
    await runCire(forgetAtOnce(support.binding, { people: [], weddings: [] }));
    expect(support.calls).toEqual([
      { method: "forgetPeople", input: { people } },
      { method: "forgetSubjects", input: { ids: ["w_gone"] } },
    ]);
  });

  it.each([
    ["is not bound", null, "not_bound"],
    ["throws", fakeForgetWorker(() => Promise.reject(new Error(`${P} is bad`))).binding, "threw"],
    [
      "refuses",
      fakeForgetWorker(() => ({ ok: false, error: "bad_request" })).binding,
      "bad_request",
    ],
  ])(
    "fails nothing and logs one line with no id when the Worker %s",
    async (_, binding, reason) => {
      const logs = await captureLogs(() => runCire(forgetAtOnce(binding, { people })));
      expect(logs.match(/ERROR/g)).toHaveLength(1);
      expect(logs).toContain("Musubi support forget failed");
      expect(logs).toContain(`{"operation":"forget_people","reason":"${reason}"}`);
      expect(logs).not.toContain(P);
    },
  );

  it("gives the call 10 seconds", async () => {
    await givesUpAt(10_000, createDb(":memory:"), (binding) => forgetAtOnce(binding, { people }));
  });
});

const once = () => {
  let asked = 0;
  return Effect.sync(() => {
    asked += 1;
    return asked === 1;
  });
};

const givesUpAt = (
  limitMs: number,
  db: TestDb,
  work: (binding: SupportBinding) => Effect.Effect<unknown, never, DbService>,
) =>
  captureLogs(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        const flushed = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
        const asked = yield* Deferred.make<void>();
        const { binding } = fakeForgetWorker(() => {
          Deferred.doneUnsafe(asked, Effect.void);
          return new Promise(() => {});
        });
        const working = yield* Effect.forkChild(work(binding));
        yield* Deferred.await(asked);
        yield* TestClock.adjust(`${limitMs - 1} millis`);
        yield* flushed;
        expect(working.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("1 millis");
        yield* flushed;
        expect(working.pollUnsafe()).toBeDefined();
        yield* Fiber.join(working);
      }).pipe(Effect.provide(TestClock.layer()), Effect.provideService(DbService, db)),
    ),
  );

describe("forgetQueuedTickets", () => {
  it("waits 10 seconds for the Worker, and leaves the row as it was", async () => {
    const db = createDb(":memory:");
    queue(db, "person", P);
    const before = rowsOf(db);
    let refused: unknown;
    await givesUpAt(10_000, db, (binding) =>
      forgetQueuedTickets({ binding, expected: true }, P).pipe(
        Effect.flip,
        Effect.map((error) => (refused = error.reason)),
        Effect.orDie,
      ),
    );
    expect(refused).toBe("unavailable");
    expect(rowsOf(db)).toEqual(before);
  });

  it("waits 10 seconds for its read of the queue, and then asks no Worker", async () => {
    const worker = fakeForgetWorker();
    const never = { all: () => new Promise(() => {}) };
    const db = {
      select: () => ({ from: () => ({ where: () => never }) }),
    } as unknown as TestDb;
    let refused: unknown;
    const logs = await captureLogs(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          const flushed = Effect.promise(
            () => new Promise<void>((resolve) => setImmediate(resolve)),
          );
          const working = yield* Effect.forkChild(
            Effect.flip(forgetQueuedTickets({ binding: worker.binding, expected: true }, P)),
          );
          yield* flushed;
          yield* TestClock.adjust("9999 millis");
          yield* flushed;
          expect(working.pollUnsafe()).toBeUndefined();
          yield* TestClock.adjust("1 millis");
          yield* flushed;
          expect(working.pollUnsafe()).toBeDefined();
          refused = yield* Fiber.join(working);
        }).pipe(Effect.provide(TestClock.layer()), Effect.provideService(DbService, db)),
      ),
    );
    expect(refused).toMatchObject({ reason: "unavailable" });
    expect(worker.calls).toEqual([]);
    expect(logs).toContain("Musubi support queue read timed out");
  });
});

describe("unreadAnswers", () => {
  const STAGES = [
    ["read", "Musubi support queue read timed out", null],
    ["forgetPeople", "Musubi support forget failed", "forget_people"],
    ["unread", "Musubi support call failed", "unread"],
  ] as const;

  it.each(STAGES.map((stage, index) => [...stage, index] as const))(
    "gives the queue's read, the deletes and the count 2 seconds between them, and gives up in the %s",
    async (stuck, line, operation, index) => {
      const asked: string[] = [];
      const out = {
        read: Promise.withResolvers<unknown>(),
        forgetPeople: Promise.withResolvers<unknown>(),
        unread: Promise.withResolvers<unknown>(),
      };
      const answers = { read: [{ before: 1 }], forgetPeople: { ok: true }, unread: null };
      const asks = (stage: keyof typeof out) => () => {
        asked.push(stage);
        return out[stage].promise;
      };
      const db = {
        select: () => ({ from: () => ({ where: () => ({ all: asks("read") }) }) }),
      } as unknown as TestDb;
      const binding = {
        forgetPeople: asks("forgetPeople"),
        unread: asks("unread"),
      } as unknown as SupportBinding;
      let refused: unknown;
      const logs = await captureLogs(() =>
        Effect.runPromise(
          Effect.gen(function* () {
            const flushed = Effect.promise(
              () => new Promise<void>((resolve) => setImmediate(resolve)),
            );
            const working = yield* Effect.forkChild(
              Effect.flip(
                unreadAnswers({ binding, expected: true }, createSupportClient(binding), {
                  profile: P,
                  sender: "host",
                }),
              ),
            );
            yield* flushed;
            for (const [stage] of STAGES.slice(0, index)) {
              yield* TestClock.adjust("600 millis");
              out[stage].resolve(answers[stage]);
              yield* flushed;
            }
            yield* TestClock.adjust(`${2_000 - 600 * index - 1} millis`);
            yield* flushed;
            expect(working.pollUnsafe()).toBeUndefined();
            yield* TestClock.adjust("1 millis");
            yield* flushed;
            expect(working.pollUnsafe()).toBeDefined();
            refused = yield* Fiber.join(working);
          }).pipe(Effect.provide(TestClock.layer()), Effect.provideService(DbService, db)),
        ),
      );
      expect(refused).toMatchObject({ reason: "unavailable" });
      expect(asked).toEqual(STAGES.slice(0, index + 1).map(([stage]) => stage));
      expect(asked.at(-1)).toBe(stuck);
      expect(logs.match(/ERROR/g)).toHaveLength(1);
      expect(logs).toContain(line);
      if (operation === null) expect(logs).not.toContain("operation");
      else expect(logs).toContain(`{"operation":"${operation}","reason":"timed_out"}`);
      expect(logs).not.toContain(P);
    },
  );
});

describe("queueWeddingForget", () => {
  let db: TestDb;
  beforeEach(() => {
    db = createDb(":memory:");
    wedding(db, "w1", {});
    wedding(db, "w2", {});
  });

  it("queues the weddings it selects, by the database's clock", async () => {
    const before = clockOf(db);
    await queueWeddingForget(db, eq(weddings.id, "w1"));
    const [row, ...rest] = rowsOf(db);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ kind: "wedding", id: "w1", answeredAt: null, failedAt: null });
    expect(row!.askedAt).toBeGreaterThanOrEqual(before);
    expect(row!.askedAt).toBeLessThanOrEqual(clockOf(db));
  });
});
