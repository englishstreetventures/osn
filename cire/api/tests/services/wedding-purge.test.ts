import { describe, expect, it } from "bun:test";

import {
  registryContributions,
  weddingReplayHolds,
  weddings,
  weddingUpgradePurchases,
} from "@cire/db";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import type { Db } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { CLAIM_TTL_MS } from "../../src/services/changes";
import {
  holdWedding,
  placeWeddingHolds,
  readWeddingHolds,
  releaseWeddingHolds,
} from "../../src/services/deletion-replay-holds";
import {
  MAX_PURGES_PER_RUN,
  maintenanceSweeps,
  PURGE_HAND_BACKS,
  PURGE_PENDING_HOLD_S,
  REPLAY_HOLD_OVERDUE_S,
} from "../../src/services/maintenance-sweeps";
import type { PurgeStripe } from "../../src/services/maintenance-sweeps";
import type { DeletableBucket } from "../../src/services/r2-cleanup";
import { StripeError, type StripeClient } from "../../src/services/stripe";
import { createUpgradeCatalogue } from "../../src/services/upgrade-catalogue";
import { createUpgradeService, reportRefundsWaiting } from "../../src/services/upgrades";
import { captureLogs } from "../test-helpers/capture-logs";
import {
  fullWeddingKeys,
  fullWeddingStatements,
  WEDDING_CHILD_TABLES,
} from "../test-helpers/full-wedding";
import { counterValue } from "../test-helpers/metrics-harness";

const NOW = new Date("2026-10-01T04:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

function makeDb(): TestDb {
  return createDb(":memory:");
}

function seedWedding(db: TestDb, id: string, deletedAt: Date | null) {
  for (const statement of fullWeddingStatements(id, { deletedAt, now: daysAgo(30) })) {
    db.run(statement);
  }
}

const countFor = (db: TestDb, table: string, weddingId: string): number => {
  const viaFamily = ["guests", "sessions", "rsvp_household_answers"];
  const viaGuest = ["guest_events", "rsvps", "seating_assignments", "rsvp_answers"];
  let query: string;
  if (table === "rsvp_question_options") {
    query = `SELECT count(*) AS n FROM rsvp_question_options WHERE question_id IN (SELECT id FROM rsvp_questions WHERE wedding_id = '${weddingId}')`;
  } else if (viaFamily.includes(table)) {
    query = `SELECT count(*) AS n FROM ${table} WHERE family_id IN (SELECT id FROM families WHERE wedding_id = '${weddingId}')`;
  } else if (viaGuest.includes(table)) {
    query = `SELECT count(*) AS n FROM ${table} WHERE guest_id IN (SELECT g.id FROM guests g JOIN families f ON f.id = g.family_id WHERE f.wedding_id = '${weddingId}')`;
  } else if (table === "payments") {
    query = `SELECT count(*) AS n FROM payments WHERE budget_item_id IN (SELECT id FROM budget_items WHERE wedding_id = '${weddingId}')`;
  } else {
    query = `SELECT count(*) AS n FROM ${table} WHERE wedding_id = '${weddingId}'`;
  }
  return db.all<{ n: number }>(sql.raw(query))[0]!.n;
};

const totalRows = (db: TestDb, table: string): number =>
  db.all<{ n: number }>(sql.raw(`SELECT count(*) AS n FROM ${table}`))[0]!.n;

function recordingBucket(): DeletableBucket & { deleted: string[] } {
  const deleted: string[] = [];
  return {
    deleted,
    delete(keys: string | string[]) {
      deleted.push(...(Array.isArray(keys) ? keys : [keys]));
    },
  };
}

const purge = (db: TestDb, buckets = {}, now = NOW) =>
  Effect.runPromise(
    maintenanceSweeps.purgeDeletedWeddings(now, buckets).pipe(Effect.provideService(DbService, db)),
  );

const exists = (db: TestDb, id: string) =>
  db.select({ id: weddings.id }).from(weddings).where(eq(weddings.id, id)).all().length === 1;

describe("maintenanceSweeps.purgeDeletedWeddings", () => {
  it("hard-deletes a wedding past its window, every child row with it, and nothing else", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(8));
    seedWedding(db, "wed_live", null);
    for (const table of WEDDING_CHILD_TABLES) {
      expect(countFor(db, table, "wed_gone")).toBeGreaterThan(0);
    }
    const before = await counterValue(CIRE_METRICS.weddingPurged, { result: "ok" });

    const sheets = recordingBucket();
    const assets = recordingBucket();
    const run = await purge(db, { sheets, assets });

    expect(run).toEqual({ purged: 1, held: 0, errors: 0, backlog: 0 });
    expect(exists(db, "wed_gone")).toBe(false);
    for (const table of WEDDING_CHILD_TABLES) {
      expect({ table, n: countFor(db, table, "wed_gone") }).toEqual({ table, n: 0 });
      expect({ table, n: countFor(db, table, "wed_live") }).toEqual({ table, n: 1 });
    }
    expect(totalRows(db, "platform_sales")).toBe(2);
    expect(totalRows(db, "unlock_codes")).toBe(2);
    expect(
      db.all<{ n: number }>(
        sql.raw("SELECT redeemed_count AS n FROM unlock_codes WHERE id = 'ulc_wed_gone'"),
      )[0]?.n,
    ).toBe(1);
    expect(totalRows(db, "directory_vendors")).toBe(2);

    const keys = fullWeddingKeys("wed_gone");
    expect(sheets.deleted.toSorted()).toEqual(keys.sheets.toSorted());
    expect(assets.deleted.toSorted()).toEqual(keys.assets.toSorted());
    expect(await counterValue(CIRE_METRICS.weddingPurged, { result: "ok" })).toBe(before + 1);
  });

  describe("holds a wedding while money can still move", () => {
    it("a pending gift or purchase under the hold, and not once it has aged out", async () => {
      const db = makeDb();
      seedWedding(db, "wed_gift", daysAgo(8));
      seedWedding(db, "wed_upg", daysAgo(8));
      const recent = new Date(NOW.getTime() - (PURGE_PENDING_HOLD_S - 3600) * 1000);
      db.update(registryContributions)
        .set({ status: "pending", createdAt: recent })
        .where(eq(registryContributions.weddingId, "wed_gift"))
        .run();
      db.update(weddingUpgradePurchases)
        .set({ status: "pending", createdAt: recent })
        .where(eq(weddingUpgradePurchases.weddingId, "wed_upg"))
        .run();
      const heldBefore = await counterValue(CIRE_METRICS.weddingPurged, { result: "held" });

      expect(await purge(db)).toEqual({ purged: 0, held: 2, errors: 0, backlog: 0 });
      expect(exists(db, "wed_gift") && exists(db, "wed_upg")).toBe(true);
      expect(await counterValue(CIRE_METRICS.weddingPurged, { result: "held" })).toBe(
        heldBefore + 2,
      );

      const later = new Date(NOW.getTime() + 2 * 3600 * 1000);
      expect((await purge(db, {}, later)).purged).toBe(2);
    });

    it("a disputed gift, however old", async () => {
      const db = makeDb();
      seedWedding(db, "wed_disputed", daysAgo(60));
      db.update(registryContributions)
        .set({ status: "disputed", createdAt: daysAgo(90) })
        .where(eq(registryContributions.weddingId, "wed_disputed"))
        .run();
      expect((await purge(db)).held).toBe(1);
      expect(exists(db, "wed_disputed")).toBe(true);
    });

    it("no refund cire owes, and the refund still completes after the purge", async () => {
      const db = makeDb();
      seedWedding(db, "wed_owed", daysAgo(60));
      const [purchase] = db
        .update(weddingUpgradePurchases)
        .set({ status: "refunding", createdAt: daysAgo(2), paymentIntentId: "pi_owed" })
        .where(eq(weddingUpgradePurchases.weddingId, "wed_owed"))
        .returning({ id: weddingUpgradePurchases.id, product: weddingUpgradePurchases.entitlement })
        .all();
      const s = Math.floor(daysAgo(2).getTime() / 1000);
      db.run(
        sql.raw(
          `INSERT INTO platform_refunds (id, purchase_id, entitlement, payment_intent_id, amount_minor, currency, reason, status, refund_id, owners_notified_at, created_at, updated_at) VALUES ('rfd_owed', '${purchase!.id}', '${purchase!.product}', 'pi_owed', 4900, 'AUD', 'wedding_not_live', 'refunding', NULL, NULL, ${s}, ${s})`,
        ),
      );

      expect((await purge(db)).purged).toBe(1);
      expect(exists(db, "wed_owed")).toBe(false);
      const records = () =>
        db.all<{ status: string; refund_id: string | null }>(
          sql.raw("SELECT status, refund_id FROM platform_refunds WHERE id = 'rfd_owed'"),
        );
      expect(records()).toEqual([{ status: "refunding", refund_id: null }]);

      const refunds: string[] = [];
      const stripe = {
        createPlatformRefund: (input: { paymentIntentId: string }) => {
          refunds.push(input.paymentIntentId);
          return Effect.succeed({ id: "re_owed" });
        },
      } as unknown as StripeClient;
      const told: unknown[] = [];
      const upgrades = createUpgradeService({
        stripe,
        catalogue: createUpgradeCatalogue({ stripe, prices: {} }),
        now: () => NOW.getTime(),
        notifyRefund: (notice) =>
          Effect.sync(() => {
            told.push(notice);
            return "sent" as const;
          }),
      });
      const result = await Effect.runPromise(
        upgrades.reconcile().pipe(Effect.provideService(DbService, db)),
      );
      expect(result).toEqual({ read: 1, failed: 0 });
      expect(refunds).toEqual(["pi_owed"]);
      expect(records()).toEqual([{ status: "auto_refunded", refund_id: "re_owed" }]);
      expect(told).toEqual([]);

      const failed = await Effect.runPromise(
        upgrades
          .refundFailed({ purchaseId: purchase!.id, refundId: "re_owed" })
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(failed).toBe("recorded");
      expect(records()).toEqual([{ status: "refund_failed", refund_id: "re_owed" }]);
      const logs = await captureLogs(() =>
        Effect.runPromise(reportRefundsWaiting.pipe(Effect.provideService(DbService, db))),
      );
      expect(logs).toContain("upgrade refunds waiting for a person");
    });

    it("no refund handed to a person, nor one Stripe accepted", async () => {
      const db = makeDb();
      for (const [weddingId, status] of [
        ["wed_failed", "refund_failed"],
        ["wed_back", "auto_refunded"],
      ] as const) {
        seedWedding(db, weddingId, daysAgo(60));
        const [purchase] = db
          .update(weddingUpgradePurchases)
          .set({ status, createdAt: daysAgo(40), paymentIntentId: `pi_${weddingId}` })
          .where(eq(weddingUpgradePurchases.weddingId, weddingId))
          .returning({
            id: weddingUpgradePurchases.id,
            product: weddingUpgradePurchases.entitlement,
          })
          .all();
        const s = Math.floor(daysAgo(40).getTime() / 1000);
        db.run(
          sql.raw(
            `INSERT INTO platform_refunds (id, purchase_id, entitlement, payment_intent_id, amount_minor, currency, reason, status, refund_id, owners_notified_at, created_at, updated_at) VALUES ('rfd_${weddingId}', '${purchase!.id}', '${purchase!.product}', 'pi_${weddingId}', 4900, 'AUD', 'wedding_not_live', '${status}', NULL, NULL, ${s}, ${s})`,
          ),
        );
      }

      expect((await purge(db)).purged).toBe(2);
      expect(exists(db, "wed_failed")).toBe(false);
      expect(exists(db, "wed_back")).toBe(false);
      expect(
        db.all<{ id: string; status: string }>(
          sql.raw("SELECT id, status FROM platform_refunds ORDER BY id"),
        ),
      ).toEqual([
        { id: "rfd_wed_back", status: "auto_refunded" },
        { id: "rfd_wed_failed", status: "refund_failed" },
      ]);
    });

    it("a change still writing", async () => {
      const db = makeDb();
      seedWedding(db, "wed_change", daysAgo(8));
      db.update(weddings)
        .set({ changeClaim: "tok", changeClaimedAt: NOW.getTime() - 1_000 })
        .where(eq(weddings.id, "wed_change"))
        .run();
      expect((await purge(db)).held).toBe(1);
      db.update(weddings)
        .set({ changeClaimedAt: NOW.getTime() - CLAIM_TTL_MS - 1_000 })
        .where(eq(weddings.id, "wed_change"))
        .run();
      expect((await purge(db)).purged).toBe(1);
    });
  });

  it("purges at most its cap a run, oldest first, and reports the backlog", async () => {
    const db = makeDb();
    const total = MAX_PURGES_PER_RUN + 2;
    for (let i = 0; i < total; i++) seedWedding(db, `wed_${i}`, daysAgo(20 - i));
    seedWedding(db, "wed_held", daysAgo(40));
    db.update(registryContributions)
      .set({ status: "disputed" })
      .where(eq(registryContributions.weddingId, "wed_held"))
      .run();

    const run = await purge(db);
    expect(run).toEqual({ purged: MAX_PURGES_PER_RUN, held: 1, errors: 0, backlog: 2 });
    for (let i = 0; i < MAX_PURGES_PER_RUN; i++) expect(exists(db, `wed_${i}`)).toBe(false);
    expect(exists(db, `wed_${MAX_PURGES_PER_RUN}`)).toBe(true);
    expect(exists(db, "wed_held")).toBe(true);

    expect((await purge(db)).purged).toBe(2);
  });

  it("still purges when a bucket refuses to delete; the objects are logged and counted", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(8));
    const failing: DeletableBucket = {
      delete: () => Promise.reject(new Error("r2 down")),
    };
    const before = await counterValue(CIRE_METRICS.r2ObjectsSwept, {
      bucket: "assets",
      result: "error",
    });
    expect((await purge(db, { sheets: failing, assets: failing })).purged).toBe(1);
    expect(exists(db, "wed_gone")).toBe(false);
    expect(
      await counterValue(CIRE_METRICS.r2ObjectsSwept, { bucket: "assets", result: "error" }),
    ).toBe(before + 5);
  });

  it("does not purge a wedding restored after the candidate read", async () => {
    const db = makeDb();
    seedWedding(db, "wed_back", daysAgo(8));
    const raced = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "delete") {
          return (table: typeof weddings) => {
            target
              .update(weddings)
              .set({ deletedAt: null, deletedByOsnProfileId: null })
              .where(eq(weddings.id, "wed_back"))
              .run();
            return target.delete(table);
          };
        }
        const value: unknown = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const run = await Effect.runPromise(
      maintenanceSweeps.purgeDeletedWeddings(NOW).pipe(Effect.provideService(DbService, raced)),
    );
    expect(run).toEqual({ purged: 0, held: 1, errors: 0, backlog: 0 });
    expect(exists(db, "wed_back")).toBe(true);
  });
});

describe("maintenanceSweeps.purgeDeletedWeddings — failures", () => {
  it("fails the run with a typed error, counted, when the candidate read fails", async () => {
    const throwingDb = {
      select: () => {
        throw new Error("boom: select");
      },
    } as unknown as Db;
    const before = await counterValue(CIRE_METRICS.weddingPurged, { result: "error" });
    const err = await Effect.runPromise(
      Effect.flip(
        maintenanceSweeps
          .purgeDeletedWeddings(NOW)
          .pipe(Effect.provideService(DbService, throwingDb)),
      ),
    );
    expect(err._tag).toBe("MaintenanceSweepError");
    expect(err.op).toBe("purge_deleted_weddings");
    expect(await counterValue(CIRE_METRICS.weddingPurged, { result: "error" })).toBe(before + 1);
  });

  it("counts one wedding's failed purge and goes on to the next", async () => {
    const db = makeDb();
    seedWedding(db, "wed_old", daysAgo(10));
    seedWedding(db, "wed_new", daysAgo(8));
    let deletes = 0;
    const failing = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "delete") {
          return (table: typeof weddings) => {
            deletes += 1;
            if (deletes === 1) throw new Error("boom: cascade");
            return target.delete(table);
          };
        }
        const value: unknown = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const before = await counterValue(CIRE_METRICS.weddingPurged, { result: "error" });

    const run = await Effect.runPromise(
      maintenanceSweeps.purgeDeletedWeddings(NOW).pipe(Effect.provideService(DbService, failing)),
    );

    expect(run).toEqual({ purged: 1, held: 0, errors: 1, backlog: 0 });
    expect(exists(db, "wed_old")).toBe(true);
    expect(exists(db, "wed_new")).toBe(false);
    expect(await counterValue(CIRE_METRICS.weddingPurged, { result: "error" })).toBe(before + 1);
  });
});

describe("handing a purged wedding's Standard account back", () => {
  const nameAccount = (
    db: TestDb,
    weddingId: string,
    accountId: string,
    type: "express" | "standard",
  ) =>
    db.run(
      sql`UPDATE registry_settings SET stripe_account_id = ${accountId}, stripe_account_type = ${type} WHERE wedding_id = ${weddingId}`,
    );

  function recordingStripe(fail = false) {
    const handedBack: string[] = [];
    return {
      handedBack,
      stripe: {
        deauthorize: (accountId: string) => {
          handedBack.push(accountId);
          return fail ? Effect.fail(new StripeError({ reason: "unreachable" })) : Effect.void;
        },
      },
    };
  }

  const purgeWith = (db: TestDb, stripe: PurgeStripe) =>
    Effect.runPromise(
      maintenanceSweeps
        .purgeDeletedWeddings(NOW, {}, stripe)
        .pipe(Effect.provideService(DbService, db)),
    );

  it("hands back a Standard account no other wedding names, once", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    nameAccount(db, "wed_gone", "acct_own", "standard");
    const { handedBack, stripe } = recordingStripe();
    await purgeWith(db, stripe);
    expect(exists(db, "wed_gone")).toBe(false);
    expect(handedBack).toEqual(["acct_own"]);
  });

  it("keeps an account another wedding still uses", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    seedWedding(db, "wed_kept", null);
    nameAccount(db, "wed_gone", "acct_shared", "standard");
    nameAccount(db, "wed_kept", "acct_shared", "standard");
    const { handedBack, stripe } = recordingStripe();
    await purgeWith(db, stripe);
    expect(handedBack).toEqual([]);
  });

  it("leaves an Express account at Stripe", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    nameAccount(db, "wed_gone", "acct_express", "express");
    const { handedBack, stripe } = recordingStripe();
    await purgeWith(db, stripe);
    expect(handedBack).toEqual([]);
  });

  const retiredOn = (
    db: TestDb,
    weddingId: string,
    accountId: string,
    over: { type?: "express" | "standard"; released?: boolean; at?: number } = {},
  ) =>
    db.run(
      sql`INSERT INTO registry_retired_accounts (id, wedding_id, stripe_account_id, stripe_account_type, retired_at, reason, released_at) VALUES (${`rra_${crypto.randomUUID()}`}, ${weddingId}, ${accountId}, ${over.type ?? "standard"}, ${over.at ?? Math.floor(NOW.getTime() / 1000) - 86_400}, 'replaced', ${over.released ? Math.floor(NOW.getTime() / 1000) : null})`,
    );

  it("keeps an account another wedding retired and still holds", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    seedWedding(db, "wed_kept", null);
    nameAccount(db, "wed_gone", "acct_shared", "standard");
    retiredOn(db, "wed_kept", "acct_shared");
    const { handedBack, stripe } = recordingStripe();
    await purgeWith(db, stripe);
    expect(exists(db, "wed_gone")).toBe(false);
    expect(handedBack).toEqual([]);
  });

  it("hands back an account the purged wedding retired, when nothing else holds it", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    seedWedding(db, "wed_kept", null);
    retiredOn(db, "wed_gone", "acct_retired");
    retiredOn(db, "wed_gone", "acct_named");
    nameAccount(db, "wed_kept", "acct_named", "standard");
    retiredOn(db, "wed_gone", "acct_held");
    retiredOn(db, "wed_kept", "acct_held");
    retiredOn(db, "wed_gone", "acct_released", { released: true });
    retiredOn(db, "wed_gone", "acct_express", { type: "express" });
    const { handedBack, stripe } = recordingStripe();
    await purgeWith(db, stripe);
    expect(handedBack).toEqual(["acct_retired"]);
  });

  it("hands back nothing for a wedding restored before its delete", async () => {
    const db = makeDb();
    seedWedding(db, "wed_back", daysAgo(9));
    nameAccount(db, "wed_back", "acct_own", "standard");
    retiredOn(db, "wed_back", "acct_retired");
    const raced = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "delete") {
          return (table: typeof weddings) => {
            target
              .update(weddings)
              .set({ deletedAt: null, deletedByOsnProfileId: null })
              .where(eq(weddings.id, "wed_back"))
              .run();
            return target.delete(table);
          };
        }
        const value: unknown = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const { handedBack, stripe } = recordingStripe();
    const run = await Effect.runPromise(
      maintenanceSweeps
        .purgeDeletedWeddings(NOW, {}, stripe)
        .pipe(Effect.provideService(DbService, raced)),
    );
    expect(run.held).toBe(1);
    expect(handedBack).toEqual([]);
  });

  it("hands back two accounts a purge, oldest retire first, and logs the rest for a hand fix", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    const day = Math.floor(NOW.getTime() / 1000) - 86_400;
    retiredOn(db, "wed_gone", "acct_first", { at: day - 300 });
    retiredOn(db, "wed_gone", "acct_second", { at: day - 200 });
    retiredOn(db, "wed_gone", "acct_second", { at: day - 150 });
    retiredOn(db, "wed_gone", "acct_third", { at: day - 100 });
    const { handedBack, stripe } = recordingStripe();
    const logs = await captureLogs(async () => {
      await purgeWith(db, stripe);
    });
    expect(handedBack).toEqual(["acct_first", "acct_second"]);
    expect(logs).toContain("stripe account not handed back after purge");
    expect(logs).toContain("acct_third");
  });

  it("logs every retired Standard account it does not hand back, however many", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    const day = Math.floor(NOW.getTime() / 1000) - 86_400;
    const ids = Array.from({ length: 12 }, (_, i) => `acct_many_${String(i).padStart(2, "0")}`);
    ids.forEach((id, i) => retiredOn(db, "wed_gone", id, { at: day - 1_000 + i }));
    const { handedBack, stripe } = recordingStripe();
    const logs = await captureLogs(async () => {
      await purgeWith(db, stripe);
    });
    expect(handedBack).toEqual(ids.slice(0, PURGE_HAND_BACKS));
    for (const id of ids.slice(PURGE_HAND_BACKS)) expect(logs).toContain(id);
  });

  it("purges a wedding that never opened its registry", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    db.run(sql`DELETE FROM registry_settings WHERE wedding_id = 'wed_gone'`);
    const { handedBack, stripe } = recordingStripe();
    const run = await purgeWith(db, stripe);
    expect(run.purged).toBe(1);
    expect(handedBack).toEqual([]);
  });

  it("purges, handing nothing back, where OAuth is not configured", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    nameAccount(db, "wed_gone", "acct_own", "standard");
    retiredOn(db, "wed_gone", "acct_retired");
    const run = await purgeWith(db, {});
    expect(run).toEqual({ purged: 1, held: 0, errors: 0, backlog: 0 });
  });

  it("hands nothing back when it cannot tell what else holds the accounts", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    nameAccount(db, "wed_gone", "acct_own", "standard");
    const failing = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "all") {
          return (query: Parameters<typeof target.all>[0]) => {
            throw new Error(`refused: ${String(query)}`);
          };
        }
        const value: unknown = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    retiredOn(db, "wed_gone", "acct_retired");
    const { handedBack, stripe } = recordingStripe();
    let run: { purged: number } | undefined;
    const logs = await captureLogs(async () => {
      run = await Effect.runPromise(
        maintenanceSweeps
          .purgeDeletedWeddings(NOW, {}, stripe)
          .pipe(Effect.provideService(DbService, failing)),
      );
    });
    expect(run?.purged).toBe(1);
    expect(handedBack).toEqual([]);
    expect(logs).toContain("stripe account not handed back after purge");
    expect(logs).toContain("acct_own");
    expect(logs).toContain("acct_retired");
  });

  it("logs the account it could not hand back, and still counts the purge", async () => {
    const db = makeDb();
    seedWedding(db, "wed_gone", daysAgo(9));
    nameAccount(db, "wed_gone", "acct_own", "standard");
    const { stripe } = recordingStripe(true);
    let result: Awaited<ReturnType<typeof purgeWith>> | undefined;
    const logs = await captureLogs(async () => {
      result = await purgeWith(db, stripe);
    });
    expect(result?.purged).toBe(1);
    expect(logs).toContain("stripe account not handed back after purge");
    expect(logs).toContain("acct_own");
  });
});

describe("maintenanceSweeps.purgeDeletedWeddings — a deleted wedding with no owner", () => {
  const ownerless = (db: TestDb, id: string) =>
    db.run(sql.raw(`DELETE FROM wedding_hosts WHERE wedding_id = '${id}' AND role = 'owner'`));

  it("purges it inside the restore window; one with an owner waits out the window", async () => {
    const db = makeDb();
    seedWedding(db, "wed_noowner", daysAgo(1));
    ownerless(db, "wed_noowner");
    seedWedding(db, "wed_owned", daysAgo(1));
    expect((await purge(db)).purged).toBe(1);
    expect(exists(db, "wed_noowner")).toBe(false);
    expect(exists(db, "wed_owned")).toBe(true);
  });

  it("still holds it while money can move", async () => {
    const db = makeDb();
    seedWedding(db, "wed_noowner", daysAgo(1));
    ownerless(db, "wed_noowner");
    db.update(registryContributions)
      .set({ status: "disputed" })
      .where(eq(registryContributions.weddingId, "wed_noowner"))
      .run();
    expect(await purge(db)).toMatchObject({ purged: 0, held: 1 });
    expect(exists(db, "wed_noowner")).toBe(true);
  });

  it("never touches a live wedding, owner or not", async () => {
    const db = makeDb();
    seedWedding(db, "wed_live", null);
    ownerless(db, "wed_live");
    expect((await purge(db)).purged).toBe(0);
    expect(exists(db, "wed_live")).toBe(true);
  });

  it("logs a wedding's deleter only while they hold a seat on it", async () => {
    const db = makeDb();
    seedWedding(db, "wed_owned", daysAgo(8));
    seedWedding(db, "wed_noowner", daysAgo(1));
    ownerless(db, "wed_noowner");
    db.run(
      sql.raw(
        "UPDATE weddings SET deleted_by_osn_profile_id = 'usr_being_erased' WHERE id = 'wed_noowner'",
      ),
    );
    seedWedding(db, "wed_coowned", daysAgo(8));
    db.run(
      sql.raw(
        "UPDATE weddings SET deleted_by_osn_profile_id = 'usr_erased_coowner' WHERE id = 'wed_coowned'",
      ),
    );
    const logs = await captureLogs(async () => {
      expect((await purge(db)).purged).toBe(3);
    });
    expect(logs).toContain("usr_owner_wed_owned");
    expect(logs).not.toContain("usr_being_erased");
    expect(logs).toContain('"weddingId":"wed_coowned"');
    expect(logs).not.toContain("usr_erased_coowner");
  });
});

describe("maintenanceSweeps.purgeDeletedWeddings — after a restore", () => {
  const SINCE_MS = daysAgo(3).getTime();
  const UNTIL_MS = daysAgo(2).getTime();
  const HELD_LINE = "wedding purge held after a restore";
  const HELD_LOG = (held: number) => new RegExp(`WARN[^\\n]*${HELD_LINE}\\s\\{"held":${held}\\}`);

  const runOn = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
    Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));
  const keyOf = (db: TestDb, id: string): string =>
    db
      .select({ key: weddingReplayHolds.key })
      .from(weddingReplayHolds)
      .where(eq(weddingReplayHolds.weddingId, id))
      .all()[0]!.key;
  const setDeletedAt = (db: TestDb, id: string, at: Date | null) =>
    db.update(weddings).set({ deletedAt: at }).where(eq(weddings.id, id)).run();
  const ownerless = (db: TestDb, id: string) =>
    db.run(sql.raw(`DELETE FROM wedding_hosts WHERE wedding_id = '${id}' AND role = 'owner'`));

  it("a held wedding past its window is not purged; a bystander past its window is", async () => {
    const db = makeDb();
    seedWedding(db, "wed_held", daysAgo(8));
    seedWedding(db, "wed_free", daysAgo(8));
    expect(await runOn(db, holdWedding("wed_held", SINCE_MS))).toBe(1);

    const logs = await captureLogs(async () => {
      expect(await purge(db)).toEqual({ purged: 1, held: 0, errors: 0, backlog: 0, replayHeld: 1 });
    });
    expect(exists(db, "wed_held")).toBe(true);
    expect(exists(db, "wed_free")).toBe(false);
    expect(logs).toMatch(HELD_LOG(1));
    expect(logs).not.toContain("wed_held");
  });

  it("logs the held count at warning while every standing hold is 7 days old or less, and at error once one is older", async () => {
    const db = makeDb();
    seedWedding(db, "wed_held", daysAgo(9));
    seedWedding(db, "wed_fresh", daysAgo(8));
    await runOn(db, holdWedding("wed_held", SINCE_MS));
    await runOn(db, holdWedding("wed_fresh", SINCE_MS));
    const placed = (id: string, at: Date) =>
      db
        .update(weddingReplayHolds)
        .set({ placedAt: at })
        .where(eq(weddingReplayHolds.weddingId, id))
        .run();
    const levelOf = async (held: number) => {
      const logs = await captureLogs(async () => {
        await purge(db);
      });
      const line = logs.split("\n").find((l) => l.includes(HELD_LINE)) ?? "";
      expect(line).toMatch(new RegExp(`\\{"held":${held}\\}$`));
      expect(line).not.toContain("wed_");
      return line.slice(0, line.indexOf(HELD_LINE)).match(/WARN|ERROR/)?.[0];
    };

    placed("wed_fresh", daysAgo(1));
    placed("wed_held", new Date(NOW.getTime() - REPLAY_HOLD_OVERDUE_S * 1_000));
    expect(await levelOf(2)).toBe("WARN");

    placed("wed_held", new Date(NOW.getTime() - (REPLAY_HOLD_OVERDUE_S + 1) * 1_000));
    expect(await levelOf(2)).toBe("ERROR");

    await runOn(db, releaseWeddingHolds([keyOf(db, "wed_held")]));
    expect(await levelOf(1)).toBe("WARN");
    expect(exists(db, "wed_held")).toBe(false);
  });

  it("a released hold is not placed again for the same since", async () => {
    const db = makeDb();
    seedWedding(db, "wed_a", daysAgo(8));
    seedWedding(db, "wed_old", daysAgo(11));
    expect(await runOn(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false))).toBe(1);
    expect(await purge(db)).toEqual({ purged: 1, held: 0, errors: 0, backlog: 0, replayHeld: 1 });
    expect(exists(db, "wed_old")).toBe(false);

    const [entry] = await runOn(db, readWeddingHolds(NOW.getTime()));
    expect(await runOn(db, releaseWeddingHolds([entry!.key]))).toBe(1);
    expect(await runOn(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false))).toBe(0);
    const logs = await captureLogs(async () => {
      expect(await purge(db)).toEqual({ purged: 1, held: 0, errors: 0, backlog: 0 });
    });
    expect(exists(db, "wed_a")).toBe(false);
    expect(logs).not.toContain(HELD_LINE);
  });

  it("a later since holds it again", async () => {
    const db = makeDb();
    seedWedding(db, "wed_a", daysAgo(8));
    seedWedding(db, "wed_old", daysAgo(11));
    await runOn(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false));
    await runOn(db, releaseWeddingHolds([keyOf(db, "wed_a")]));

    const later = daysAgo(2).getTime();
    expect(await runOn(db, placeWeddingHolds(later, daysAgo(1).getTime(), false))).toBe(1);
    expect(await purge(db)).toEqual({ purged: 1, held: 0, errors: 0, backlog: 0, replayHeld: 1 });
    expect(exists(db, "wed_a")).toBe(true);
    expect(exists(db, "wed_old")).toBe(false);
  });

  it("an ownerless deleted wedding is not held and is purged", async () => {
    const db = makeDb();
    seedWedding(db, "wed_orphan", daysAgo(4));
    ownerless(db, "wed_orphan");
    seedWedding(db, "wed_owned", daysAgo(8));
    expect(await runOn(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false))).toBe(1);

    expect(await purge(db)).toEqual({ purged: 1, held: 0, errors: 0, backlog: 0, replayHeld: 1 });
    expect(exists(db, "wed_orphan")).toBe(false);
    expect(exists(db, "wed_owned")).toBe(true);
  });

  it("a held wedding restored then deleted again is purged on the live rules", async () => {
    const db = makeDb();
    seedWedding(db, "wed_back", daysAgo(10));
    seedWedding(db, "wed_held", daysAgo(10));
    await runOn(db, holdWedding("wed_back", SINCE_MS));
    await runOn(db, holdWedding("wed_held", SINCE_MS));

    setDeletedAt(db, "wed_back", null);
    const entries = await runOn(db, readWeddingHolds(NOW.getTime()));
    expect(entries.map((entry) => entry.subject)).toEqual(["wed_held"]);

    setDeletedAt(db, "wed_back", daysAgo(1));
    expect(await purge(db)).toEqual({ purged: 0, held: 0, errors: 0, backlog: 0, replayHeld: 1 });
    setDeletedAt(db, "wed_back", daysAgo(8));
    expect(await purge(db)).toEqual({ purged: 1, held: 0, errors: 0, backlog: 0, replayHeld: 1 });
    expect(exists(db, "wed_back")).toBe(false);
    expect(exists(db, "wed_held")).toBe(true);
  });

  it("a held wedding whose last owner seat goes is purged", async () => {
    const db = makeDb();
    seedWedding(db, "wed_a", daysAgo(8));
    seedWedding(db, "wed_b", daysAgo(8));
    await runOn(db, holdWedding("wed_a", SINCE_MS));
    await runOn(db, holdWedding("wed_b", SINCE_MS));
    ownerless(db, "wed_a");

    expect(await purge(db)).toEqual({ purged: 1, held: 0, errors: 0, backlog: 0, replayHeld: 1 });
    expect(exists(db, "wed_a")).toBe(false);
    expect(exists(db, "wed_b")).toBe(true);
  });

  it("purging a wedding with a released hold succeeds", async () => {
    const db = makeDb();
    seedWedding(db, "wed_a", daysAgo(8));
    seedWedding(db, "wed_b", daysAgo(8));
    await runOn(db, holdWedding("wed_a", SINCE_MS));
    await runOn(db, holdWedding("wed_b", SINCE_MS));
    await runOn(db, releaseWeddingHolds([keyOf(db, "wed_a")]));

    expect(await purge(db)).toEqual({ purged: 1, held: 0, errors: 0, backlog: 0, replayHeld: 1 });
    expect(exists(db, "wed_a")).toBe(false);
    expect(countFor(db, "wedding_replay_holds", "wed_a")).toBe(0);
    expect(countFor(db, "wedding_replay_holds", "wed_b")).toBe(1);
  });

  it("counts a wedding held for money and after a restore once, and reports the backlog beside it", async () => {
    const db = makeDb();
    const free = MAX_PURGES_PER_RUN + 1;
    for (let i = 0; i < free; i++) seedWedding(db, `wed_${i}`, daysAgo(20 - i));
    seedWedding(db, "wed_both", daysAgo(30));
    db.update(registryContributions)
      .set({ status: "disputed" })
      .where(eq(registryContributions.weddingId, "wed_both"))
      .run();
    seedWedding(db, "wed_restored", daysAgo(30));
    await runOn(db, holdWedding("wed_both", SINCE_MS));
    await runOn(db, holdWedding("wed_restored", SINCE_MS));

    const logs = await captureLogs(async () => {
      expect(await purge(db)).toEqual({
        purged: MAX_PURGES_PER_RUN,
        held: 1,
        errors: 0,
        backlog: 1,
        replayHeld: 1,
      });
    });
    expect(exists(db, "wed_both") && exists(db, "wed_restored")).toBe(true);
    expect(logs).toMatch(HELD_LOG(2));
  });

  it("warns of a replay hold on a wedding money also holds, and counts it once, under held", async () => {
    const db = makeDb();
    seedWedding(db, "wed_both", daysAgo(30));
    db.update(registryContributions)
      .set({ status: "disputed" })
      .where(eq(registryContributions.weddingId, "wed_both"))
      .run();
    seedWedding(db, "wed_free", daysAgo(30));
    expect(await runOn(db, holdWedding("wed_both", SINCE_MS))).toBe(1);

    const logs = await captureLogs(async () => {
      expect(await purge(db)).toEqual({ purged: 1, held: 1, errors: 0, backlog: 0 });
    });
    expect(exists(db, "wed_both")).toBe(true);
    expect(exists(db, "wed_free")).toBe(false);
    expect(logs).toMatch(HELD_LOG(1));
    expect(logs).not.toContain("wed_both");
  });

  it("does not purge a wedding a replay holds after the candidate read", async () => {
    const db = makeDb();
    seedWedding(db, "wed_late", daysAgo(8));
    const raced = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "delete") {
          return (table: typeof weddings) => {
            target.run(
              sql.raw(
                `INSERT INTO wedding_replay_holds (wedding_id, since, deleted_at, placed_at, key) SELECT id, ${SINCE_MS}, deleted_at, 0, '${"a".repeat(32)}' FROM weddings WHERE id = 'wed_late'`,
              ),
            );
            return target.delete(table);
          };
        }
        const value: unknown = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const run = await Effect.runPromise(
      maintenanceSweeps.purgeDeletedWeddings(NOW).pipe(Effect.provideService(DbService, raced)),
    );
    expect(run).toEqual({ purged: 0, held: 1, errors: 0, backlog: 0 });
    expect(exists(db, "wed_late")).toBe(true);
  });
});
