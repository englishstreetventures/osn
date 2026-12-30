import { describe, expect, it } from "bun:test";

import { platformRefunds } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { Effect, Exit } from "effect";

import { DbService } from "../../src/db";
import { createDb, type TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { runCire } from "../../src/observability";
import { SWEEP_CHUNK_ROWS } from "../../src/services/chunked-sweep";
import { refundRecordSweep } from "../../src/services/refund-record-sweep";
import { beforeStatement, failStatements, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";

const NOW = Temporal.Instant.from("2040-03-15T04:00:00.000Z");
const METRIC = CIRE_METRICS.refundIdsRemoved;

type Status = (typeof platformRefunds.$inferInsert)["status"];

const SEVEN_YEARS_AND_A_DAY = "2033-03-14T04:00:00Z";
const SIX_YEARS_ELEVEN_MONTHS = "2033-04-15T04:00:00Z";

function seed(
  db: TestDb,
  id: string,
  given: {
    status?: Status;
    createdAt?: string;
    paymentIntentId?: string | null;
    refundId?: string | null;
  } = {},
): void {
  const createdAt = Temporal.Instant.from(given.createdAt ?? SEVEN_YEARS_AND_A_DAY);
  db.insert(platformRefunds)
    .values({
      id: `rfd_${id}`,
      purchaseId: `upg_${id}`,
      entitlement: "gold",
      paymentIntentId:
        given.paymentIntentId === undefined ? `pi_secret_${id}` : given.paymentIntentId,
      amountMinor: 7900,
      currency: "AUD",
      reason: "already_held",
      status: given.status ?? "refunded",
      refundId: given.refundId === undefined ? `re_secret_${id}` : given.refundId,
      ownersNotifiedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      paymentHolder: "stripe_platform",
    })
    .run();
}

const ids = (db: TestDb) =>
  Object.fromEntries(
    db
      .select({
        id: platformRefunds.id,
        paymentIntentId: platformRefunds.paymentIntentId,
        refundId: platformRefunds.refundId,
      })
      .from(platformRefunds)
      .all()
      .map((row) => [row.id.slice("rfd_".length), [row.paymentIntentId, row.refundId]]),
  );

const kept = (id: string) => [`pi_secret_${id}`, `re_secret_${id}`];
const GONE = [null, null];

const sweep = (db: TestDb, now: Temporal.Instant = NOW) =>
  runCire(refundRecordSweep.removeExpiredStripeIds(now).pipe(Effect.provideService(DbService, db)));

describe("the refund record id sweep", () => {
  it.each(["refunded", "auto_refunded"] as const)(
    "removes both ids of a %s record seven years and a day old, and none six years eleven months old",
    async (status) => {
      const db = createDb();
      seed(db, "old", { status, createdAt: SEVEN_YEARS_AND_A_DAY });
      seed(db, "young", { status, createdAt: SIX_YEARS_ELEVEN_MONTHS });

      expect(await sweep(db)).toBe(1);
      expect(ids(db)).toEqual({ old: GONE, young: kept("young") });
    },
  );

  it("counts seven calendar years, and leaves a record exactly that old", async () => {
    const db = createDb();
    seed(db, "over", { createdAt: "2033-03-15T03:59:59Z" });
    seed(db, "exact", { createdAt: "2033-03-15T04:00:00Z" });
    seed(db, "under", { createdAt: "2033-03-16T04:00:00Z" });

    await sweep(db);

    expect(ids(db)).toEqual({ over: GONE, exact: kept("exact"), under: kept("under") });
  });

  it.each(["refunding", "refund_failed"] as const)(
    "never touches a %s record, however old",
    async (status) => {
      const db = createDb();
      seed(db, "owed", { status, createdAt: "1990-01-01T00:00:00Z" });

      expect(await sweep(db)).toBe(0);
      expect(ids(db)).toEqual({ owed: kept("owed") });
    },
  );

  it("removes whichever one id a record holds", async () => {
    const db = createDb();
    seed(db, "intent", { refundId: null });
    seed(db, "refund", { paymentIntentId: null });

    expect(await sweep(db)).toBe(2);
    expect(ids(db)).toEqual({ intent: GONE, refund: GONE });
  });

  it("keeps the row and every other column as it was", async () => {
    const db = createDb();
    seed(db, "old");
    const before = db.select().from(platformRefunds).all();

    await sweep(db);

    expect(db.select().from(platformRefunds).all()).toEqual(
      before.map((row) => Object.assign(row, { paymentIntentId: null, refundId: null })),
    );
  });

  it("takes at most its cap a run, the rest the next, and then changes nothing", async () => {
    const db = createDb();
    db.transaction(() => {
      for (let i = 0; i < SWEEP_CHUNK_ROWS + 1; i++) seed(db, `n${i}`);
    });
    const holding = () => Object.values(ids(db)).filter(([intent]) => intent !== null).length;

    const full = await captureLogs(async () => {
      expect(await sweep(db)).toBe(SWEEP_CHUNK_ROWS);
    });
    expect(full).toContain("scheduled sweep hit its per-run cap");
    expect(holding()).toBe(1);
    const short = await captureLogs(async () => {
      expect(await sweep(db)).toBe(1);
    });
    expect(short).not.toContain("per-run cap");
    expect(holding()).toBe(0);
    const after = db.select().from(platformRefunds).all();
    expect(await sweep(db)).toBe(0);
    expect(db.select().from(platformRefunds).all()).toEqual(after);
  });

  it("is one statement, which checks the status as it writes", async () => {
    const db = createDb();
    seed(db, "moved", { status: "auto_refunded" });
    const statements = recordStatements(db);
    beforeStatement(db, /^update "platform_refunds"/i, () => {
      db.$client.exec("UPDATE platform_refunds SET status = 'refund_failed'");
    });

    expect(await sweep(db)).toBe(0);
    expect(statements.map(({ sql }) => sql.split(" ")[0])).toEqual(["update"]);
    expect(ids(db)).toEqual({ moved: kept("moved") });
  });

  it("logs and counts how many records it cleared, and names no id", async () => {
    const db = createDb();
    seed(db, "one");
    seed(db, "two");
    const before = await counterValue(METRIC, { result: "ok" });

    const logs = await captureLogs(() => sweep(db));

    expect(logs).toContain("refund record id sweep complete");
    expect(logs).toContain('"cleared":2');
    expect(logs).not.toMatch(/secret|rfd_|upg_/);
    expect((await counterValue(METRIC, { result: "ok" })) - before).toBe(2);
  });

  it("fails, counts one error and names no id when its write fails", async () => {
    const db = createDb();
    seed(db, "one");
    const before = await counterValue(METRIC, { result: "error" });
    const broken = failStatements(db, (sql) => sql.startsWith('update "platform_refunds"'));

    let exit: Exit.Exit<number, unknown> | undefined;
    const logs = await captureLogs(async () => {
      exit = await runCire(
        Effect.exit(
          refundRecordSweep.removeExpiredStripeIds(NOW).pipe(Effect.provideService(DbService, db)),
        ),
      );
    });
    broken.restore();

    expect(Exit.isFailure(exit!)).toBe(true);
    expect(logs).not.toMatch(/secret|rfd_|upg_/);
    expect((await counterValue(METRIC, { result: "error" })) - before).toBe(1);
    expect(ids(db)).toEqual({ one: kept("one") });
  });
});
