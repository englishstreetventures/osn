import { describe, expect, it } from "bun:test";

import { platformRefunds } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, type TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { runCire } from "../../src/observability";
import { SWEEP_CHUNK_ROWS } from "../../src/services/chunked-sweep";
import { refundRecordSweep } from "../../src/services/refund-record-sweep";
import { beforeStatement, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";

const NOW = Temporal.Instant.from("2040-03-15T04:00:00.000Z");
const METRIC = CIRE_METRICS.refundRecordsSwept;

type Status = (typeof platformRefunds.$inferInsert)["status"];

const SEVEN_YEARS_AND_A_DAY = "2033-03-14T04:00:00Z";
const SIX_YEARS_ELEVEN_MONTHS = "2033-04-15T04:00:00Z";

function seed(
  db: TestDb,
  id: string,
  given: {
    status?: Status;
    createdAt?: string;
    updatedAt?: string;
    paymentIntentId?: string | null;
    refundId?: string | null;
  } = {},
): void {
  const createdAt = Temporal.Instant.from(given.createdAt ?? SEVEN_YEARS_AND_A_DAY);
  const updatedAt = given.updatedAt ? Temporal.Instant.from(given.updatedAt) : createdAt;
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
      updatedAt,
      paymentHolder: "stripe_platform",
    })
    .run();
}

const left = (db: TestDb) =>
  db
    .select({ id: platformRefunds.id })
    .from(platformRefunds)
    .all()
    .map((row) => row.id.slice("rfd_".length))
    .toSorted();

const sweep = (db: TestDb, now: Temporal.Instant = NOW) =>
  runCire(
    refundRecordSweep.sweepExpiredRefundRecords(now).pipe(Effect.provideService(DbService, db)),
  );

describe("the refund record sweep", () => {
  it.each(["refunded", "auto_refunded"] as const)(
    "deletes a record that reads %s after seven years and a day, and keeps one at six years eleven months",
    async (status) => {
      const db = createDb();
      seed(db, "old", { status, createdAt: SEVEN_YEARS_AND_A_DAY });
      seed(db, "young", { status, createdAt: SIX_YEARS_ELEVEN_MONTHS });

      expect(await sweep(db)).toBe(1);
      expect(left(db)).toEqual(["young"]);
    },
  );

  it("takes the age from the record's last change, not from when it was made", async () => {
    const db = createDb();
    seed(db, "late", {
      createdAt: "2032-03-15T04:00:00Z",
      updatedAt: "2039-03-15T04:00:00Z",
    });
    seed(db, "settled", {
      createdAt: "2030-03-15T04:00:00Z",
      updatedAt: SEVEN_YEARS_AND_A_DAY,
    });

    await sweep(db);

    expect(left(db)).toEqual(["late"]);
  });

  it("counts seven calendar years, and keeps a record exactly that old", async () => {
    const db = createDb();
    seed(db, "over", { createdAt: "2033-03-15T03:59:59Z" });
    seed(db, "exact", { createdAt: "2033-03-15T04:00:00Z" });
    seed(db, "under", { createdAt: "2033-03-16T04:00:00Z" });

    await sweep(db);

    expect(left(db)).toEqual(["exact", "under"]);
  });

  it.each(["refunding", "refund_failed"] as const)(
    "never deletes a %s record, however old",
    async (status) => {
      const db = createDb();
      seed(db, "owed", { status, createdAt: "1990-01-01T00:00:00Z" });

      expect(await sweep(db)).toBe(0);
      expect(left(db)).toEqual(["owed"]);
    },
  );

  it("deletes a record whose Stripe ids are NULL", async () => {
    const db = createDb();
    seed(db, "worker", { paymentIntentId: null, refundId: null });

    expect(await sweep(db)).toBe(1);
    expect(left(db)).toEqual([]);
  });

  it("leaves the sales as they were", async () => {
    const db = createDb();
    seed(db, "old");
    db.$client.exec(
      "INSERT INTO platform_sales (id, purchase_id, entitlement, amount_minor, currency, settled_at) VALUES ('sal_old', 'upg_old', 'gold', 7900, 'AUD', 1)",
    );

    await sweep(db);

    expect(db.$client.query("SELECT id FROM platform_sales").all()).toEqual([{ id: "sal_old" }]);
  });

  it("takes at most its cap a run, the rest the next, and then nothing", async () => {
    const db = createDb();
    db.transaction(() => {
      for (let i = 0; i < SWEEP_CHUNK_ROWS + 1; i++) seed(db, `n${i}`);
    });

    const full = await captureLogs(async () => {
      expect(await sweep(db)).toBe(SWEEP_CHUNK_ROWS);
    });
    expect(full).toContain("scheduled sweep hit its per-run cap");
    expect(left(db)).toHaveLength(1);
    const short = await captureLogs(async () => {
      expect(await sweep(db)).toBe(1);
    });
    expect(short).not.toContain("per-run cap");
    expect(await sweep(db)).toBe(0);
    expect(left(db)).toEqual([]);
  });

  it("is one statement, which checks the status as it deletes", async () => {
    const db = createDb();
    seed(db, "moved", { status: "auto_refunded" });
    const statements = recordStatements(db);
    beforeStatement(db, /^delete from "platform_refunds"/i, () => {
      db.$client.exec("UPDATE platform_refunds SET status = 'refund_failed'");
    });

    expect(await sweep(db)).toBe(0);
    expect(statements.map(({ sql }) => sql.split(" ")[0])).toEqual(["delete"]);
    expect(left(db)).toEqual(["moved"]);
  });

  it("logs and counts how many records it deleted, and names no id", async () => {
    const db = createDb();
    seed(db, "one");
    seed(db, "two");
    const before = await counterValue(METRIC, { result: "ok" });

    const logs = await captureLogs(() => sweep(db));

    expect(logs).toContain("refund record sweep complete");
    expect(logs).toContain('"deleted":2');
    expect(logs).not.toMatch(/secret|rfd_|upg_/);
    expect((await counterValue(METRIC, { result: "ok" })) - before).toBe(2);
  });

  it("fails, counts one error and names no id when its write fails", async () => {
    const db = createDb();
    seed(db, "one");
    const before = await counterValue(METRIC, { result: "error" });
    db.$client.exec(
      "CREATE TRIGGER hold BEFORE DELETE ON platform_refunds BEGIN SELECT RAISE(ABORT, 'held'); END",
    );

    const failure = await runCire(
      Effect.flip(
        refundRecordSweep.sweepExpiredRefundRecords(NOW).pipe(Effect.provideService(DbService, db)),
      ),
    );

    expect(failure.reason).toContain('delete from "platform_refunds"');
    expect(failure.reason).not.toMatch(/secret|rfd_|upg_/);
    expect((await counterValue(METRIC, { result: "error" })) - before).toBe(1);
    expect(left(db)).toEqual(["one"]);
  });
});
