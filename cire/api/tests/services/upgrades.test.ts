import { describe, expect, it } from "bun:test";

import { weddingUpgradePurchases } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService, driverErrorText } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { Tier } from "../../src/services/tiers";
import {
  productsAbove,
  reportRefundsWaiting,
  reportTiersStillHeld,
  tierForProduct,
  upgradeConflictReason,
} from "../../src/services/upgrades";
import { boundParameterCount, failLikeD1 } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";

type Db = ReturnType<typeof createDb>;

const run = <A, E>(db: Db, eff: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)) as Effect.Effect<A, E, never>);

const BASE_MS = 1_700_000_000_000;
const secondsAt = (ms: number) => Math.floor(ms / 1000);

function seedWedding(db: Db, id = "wed_test", tier: Tier = "ivory") {
  const t = Temporal.Now.instant().epochMilliseconds;
  db.$client.exec(
    `INSERT INTO weddings (id, slug, display_name, code_style, currency, tier, created_at, updated_at)
     VALUES ('${id}', '${id}-slug', 'Test', 'secure', 'AUD', '${tier}', ${t}, ${t});`,
  );
  return id;
}

function seedPurchase(
  db: Db,
  row: {
    id: string;
    product: string;
    fromTier?: "ivory" | "gold" | null;
    status?: string;
    sessionId?: string | null;
    createdMs?: number;
    updatedMs?: number;
    price?: { id: string; amountMinor: number; currency: string };
    paymentIntentId?: string | null;
    refundId?: string | null;
    weddingId?: string;
  },
) {
  const at = secondsAt(row.createdMs ?? BASE_MS);
  db.$client
    .query(
      `INSERT INTO wedding_upgrade_purchases
         (id, wedding_id, entitlement, from_tier, status, checkout_session_id,
          payment_intent_id, price_id, price_amount_minor, price_currency,
          created_by_osn_profile_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'usr_owner', ?, ?)`,
    )
    .run(
      row.id,
      row.weddingId ?? "wed_test",
      row.product,
      row.fromTier === undefined ? "ivory" : row.fromTier,
      row.status ?? "pending",
      row.sessionId ?? null,
      row.paymentIntentId ?? null,
      row.price?.id ?? null,
      row.price?.amountMinor ?? null,
      row.price?.currency ?? null,
      at,
      row.updatedMs === undefined ? at : secondsAt(row.updatedMs),
    );
  const status = row.status ?? "pending";
  if (["refunding", "auto_refunded", "refund_failed", "refunded"].includes(status)) {
    seedRefund(db, { ...row, status });
  }
  if (row.refundId !== undefined) {
    db.$client
      .query("UPDATE wedding_upgrade_purchases SET refund_id = ? WHERE id = ?")
      .run(row.refundId, row.id);
  }
}

function seedRefund(
  db: Db,
  row: {
    id: string;
    product: string;
    status: string;
    paymentIntentId?: string | null;
    refundId?: string | null;
    createdMs?: number;
    updatedMs?: number;
  },
) {
  const at = secondsAt(row.createdMs ?? BASE_MS);
  db.$client
    .query(
      `INSERT INTO platform_refunds
         (id, purchase_id, entitlement, payment_intent_id, amount_minor, currency, reason,
          status, refund_id, owners_notified_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 4900, 'AUD', 'wedding_not_live', ?, ?, NULL, ?, ?)`,
    )
    .run(
      `rfd_${row.id}`,
      row.id,
      row.product,
      row.paymentIntentId ?? null,
      row.status,
      row.refundId ?? null,
      at,
      row.updatedMs === undefined ? at : secondsAt(row.updatedMs),
    );
}

describe("upgradeConflictReason", () => {
  it("classifies what the driver actually says on the one-pending index", () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_a", product: "gold" });
    let message = "";
    try {
      seedPurchase(db, { id: "upg_b", product: "crimson" });
    } catch (e) {
      message = String(e);
    }

    expect(message).toContain("UNIQUE constraint failed");
    expect(message).toContain("wedding_upgrade_purchases.wedding_id");
    expect(message).not.toContain("one_pending");
    expect(upgradeConflictReason(message)).toBe("processing");
  });

  it("classifies a session-id conflict the driver reports", () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_a", product: "gold", status: "succeeded", sessionId: "cs_1" });
    let message = "";
    try {
      seedPurchase(db, { id: "upg_b", product: "crimson", status: "succeeded", sessionId: "cs_1" });
    } catch (e) {
      message = String(e);
    }
    expect(upgradeConflictReason(message)).toBe("session_taken");
  });

  it("classifies the one-pending conflict as D1 reports it, statement and all", () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_a", product: "gold" });
    failLikeD1(db);
    let text = "";
    try {
      const now = Temporal.Now.instant();
      db.insert(weddingUpgradePurchases)
        .values({
          id: "upg_b",
          weddingId: "wed_test",
          entitlement: "crimson",
          createdByOsnProfileId: "usr_owner",
          createdAt: now,
          updatedAt: now,
        })
        .run();
    } catch (e) {
      text = driverErrorText(e);
    }

    expect(text).toContain('"checkout_session_id"');
    expect(text).toContain("UNIQUE constraint failed: wedding_upgrade_purchases.wedding_id");
    expect(upgradeConflictReason(text)).toBe("processing");
  });

  it("returns null for anything that is not a unique violation", () => {
    expect(upgradeConflictReason("SQLITE_BUSY: database is locked")).toBeNull();
    expect(upgradeConflictReason("NOT NULL constraint failed: x.y")).toBeNull();
    expect(upgradeConflictReason("")).toBeNull();
  });

  it("returns null for a unique violation on some other table's columns", () => {
    expect(upgradeConflictReason("UNIQUE constraint failed: guests.email")).toBeNull();
    expect(upgradeConflictReason("UNIQUE constraint failed: wedding_hosts.wedding_id")).toBeNull();
  });
});

describe("productsAbove", () => {
  it("names every product that grants a tier ranked above the one given", () => {
    expect(productsAbove("ivory").toSorted()).toEqual(
      ["capacity_1000", "capacity_500", "crimson", "gold", "registry", "vendors"].toSorted(),
    );
    expect(productsAbove("gold").toSorted()).toEqual(
      ["capacity_1000", "crimson", "vendors"].toSorted(),
    );
    expect(productsAbove("crimson")).toEqual([]);
  });
});

describe("tierForProduct", () => {
  it("maps each product, legacy keys included, to the tier it buys now", () => {
    expect(tierForProduct("gold")).toBe("gold");
    expect(tierForProduct("crimson")).toBe("crimson");
    expect(tierForProduct("registry")).toBe("gold");
    expect(tierForProduct("capacity_500")).toBe("gold");
    expect(tierForProduct("vendors")).toBe("crimson");
    expect(tierForProduct("capacity_1000")).toBe("crimson");
  });

  it("maps nothing else", () => {
    for (const product of ["ai", "premium_templates", "ivory", "", "constructor"]) {
      expect(tierForProduct(product)).toBeNull();
    }
  });
});

describe("reportRefundsWaiting", () => {
  const seedHeld = (db: Db, id: string, status: string, shape: string) => {
    seedRefund(db, { id, product: "gold", status });
    db.$client
      .query("UPDATE platform_refunds SET billing_shape = ? WHERE purchase_id = ?")
      .run(shape, id);
  };

  it("counts the refunds given up by either holder of the payment, and no other", async () => {
    const db = createDb();
    seedHeld(db, "upg_platform", "refund_failed", "stripe_platform");
    seedHeld(db, "upg_worker", "refund_failed", "billing_worker");
    for (const status of ["refunding", "auto_refunded", "refunded"]) {
      seedHeld(db, `upg_${status}`, status, "billing_worker");
    }
    for (const status of ["auto_refunded", "refunded"]) {
      seedHeld(db, `upg_old_${status}`, status, "stripe_platform");
    }
    const logs = await captureLogs(() => run(db, reportRefundsWaiting));
    expect(logs).toContain("upgrade refunds waiting for a person");
    expect(logs).toContain('"count":2');
  });

  it("counts a refund Cire's own Stripe account still holds open, and not one the billing Worker holds", async () => {
    const db = createDb();
    seedHeld(db, "upg_old", "refunding", "stripe_platform");
    seedHeld(db, "upg_new", "refunding", "billing_worker");
    const logs = await captureLogs(() => run(db, reportRefundsWaiting));
    expect(logs).toContain("upgrade refunds waiting for a person");
    expect(logs).toContain('"count":1');
  });

  it("says nothing while none waits", async () => {
    const db = createDb();
    seedRefund(db, { id: "upg_1", product: "gold", status: "auto_refunded" });
    expect(await captureLogs(() => run(db, reportRefundsWaiting))).toBe("");
  });
});

describe("reportTiersStillHeld", () => {
  const REFUNDED_MS = BASE_MS + 5000;

  function refundedUpgrade(
    given: {
      tier?: Tier;
      source?: string | null;
      deleted?: boolean;
      sale?: boolean;
      product?: string;
      status?: string;
      keeps?: Omit<Parameters<typeof seedPurchase>[1], "id">;
    } = {},
  ) {
    const db = createDb();
    seedWedding(db, "wed_test", given.tier ?? "gold");
    db.$client
      .query("UPDATE weddings SET tier_source = ?, deleted_at = ?")
      .run(given.source === undefined ? "purchase" : given.source, given.deleted ? 1 : null);
    seedPurchase(db, {
      id: "upg_refunded",
      product: given.product ?? "gold",
      status: given.status ?? "refunded",
      updatedMs: REFUNDED_MS,
    });
    if (given.sale !== false) {
      db.$client.exec(
        "INSERT INTO platform_sales VALUES ('sal_1', 'upg_refunded', 'gold', 7900, 'AUD', 1)",
      );
    }
    if (given.keeps !== undefined) {
      seedPurchase(db, { status: "succeeded", ...given.keeps, id: "upg_kept" });
    }
    return db;
  }

  it.each([
    ["holds the tier it paid for", {}],
    ["holds a higher one", { tier: "crimson" }],
    ["bought a product that gave the tier under another name", { product: "registry" }],
    [
      "holds it by a later step that was priced from the refunded one",
      { tier: "crimson", keeps: { product: "crimson", fromTier: "gold" } },
    ],
    [
      "has another purchase that is open",
      {
        tier: "gold",
        keeps: { product: "gold", status: "pending", createdMs: REFUNDED_MS + 1000 },
      },
    ],
    [
      "has a purchase of a lower tier",
      { tier: "crimson", product: "crimson", keeps: { product: "gold" } },
    ],
  ] as const)("counts a refunded upgrade whose wedding %s", async (_, given) => {
    const db = refundedUpgrade(given);
    const logs = await captureLogs(() => run(db, reportTiersStillHeld));
    expect(logs).toContain("ERROR");
    expect(logs).toContain("refunded upgrades still hold their tier");
    expect(logs).toContain('"count":1');
  });

  it.each([
    ["was lowered", { tier: "ivory" }],
    ["was given the tier by a person", { source: "comp" }],
    ["has no recorded source for its tier", { source: null }],
    ["is deleted", { deleted: true }],
    ["never had the sale", { sale: false }],
    ["bought nothing that gives a tier", { product: "ai" }],
    ["has not been refunded", { status: "succeeded" }],
    ["had its refund made by cire", { status: "auto_refunded" }],
    ["paid for the tier again from ivory", { keeps: { product: "gold" } }],
    ["paid for it from no tier", { keeps: { product: "gold", fromTier: null } }],
    [
      "paid for a higher one from ivory",
      { tier: "crimson", keeps: { product: "crimson", fromTier: "ivory" } },
    ],
    [
      "paid for a higher one after the refund",
      {
        tier: "crimson",
        keeps: { product: "crimson", fromTier: "gold", createdMs: REFUNDED_MS + 1000 },
      },
    ],
  ] as const)("says nothing of an upgrade whose wedding %s", async (_, given) => {
    const db = refundedUpgrade(given);
    expect(await captureLogs(() => run(db, reportTiersStillHeld))).toBe("");
  });

  it("searches one wedding's purchases for another that gives the tier, not every sale", async () => {
    const db = refundedUpgrade();
    const client = db.$client;
    const query = client.query.bind(client);
    let text = "";
    Object.defineProperty(client, "query", {
      configurable: true,
      value: (statement: string) => {
        text = statement;
        return query(statement);
      },
    });
    await captureLogs(() => run(db, reportTiersStillHeld));
    const plan = query(`EXPLAIN QUERY PLAN ${text}`).all(
      ...Array.from({ length: boundParameterCount(text) }, () => 1),
    ) as { detail: string }[];
    const steps = plan.map(({ detail }) => detail).join("\n");
    expect(steps).toContain(
      "SEARCH kept USING INDEX wedding_upgrade_purchases_wedding_entitlement_idx (wedding_id=?)",
    );
    expect(steps).not.toContain("SCAN");
  });

  it("keeps another wedding's purchase out of it", async () => {
    const db = refundedUpgrade();
    seedWedding(db, "wed_other", "gold");
    seedPurchase(db, {
      id: "upg_other",
      product: "gold",
      status: "succeeded",
      weddingId: "wed_other",
    });
    expect(await captureLogs(() => run(db, reportTiersStillHeld))).toContain('"count":1');
  });
});
