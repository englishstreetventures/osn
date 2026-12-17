import { describe, expect, it } from "bun:test";

import { weddingUpgradePurchases } from "@cire/db";
import { Cause, Effect, Exit, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";

import { buildTierChange, tierChangeToSql } from "../../scripts/grant-tier";
import { DbService, driverErrorText } from "../../src/db";
import { createDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import type { PlatformSessionState, StripeClient } from "../../src/services/stripe";
import { StripeError } from "../../src/services/stripe";
import type { Tier } from "../../src/services/tiers";
import { createUpgradeCatalogue } from "../../src/services/upgrade-catalogue";
import {
  createUpgradeService,
  NOTICE_TIMEOUT,
  productsAbove,
  type RefundNotice,
  RECONCILE_PER_RUN,
  REFUND_GIVE_UP_MS,
  reportRefundsWaiting,
  reportTiersStillHeld,
  STALE_PENDING_MS,
  tierForProduct,
  UpgradeConflict,
  upgradeConflictReason,
} from "../../src/services/upgrades";
import { beforeStatement, boundParameterCount, failLikeD1 } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";

type Db = ReturnType<typeof createDb>;

const run = <A, E>(db: Db, eff: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)) as Effect.Effect<A, E, never>);

const runExit = <A, E>(db: Db, eff: Effect.Effect<A, E, DbService>) =>
  Effect.runPromiseExit(
    eff.pipe(Effect.provideService(DbService, db)) as Effect.Effect<A, E, never>,
  );

async function conflictOf<A, E>(db: Db, eff: Effect.Effect<A, E, DbService>) {
  const exit = await runExit(db, eff);
  if (Exit.isSuccess(exit)) return null;
  const error = Cause.findErrorOption(exit.cause);
  return error._tag === "Some" && error.value instanceof UpgradeConflict
    ? error.value.reason
    : null;
}

const BASE_MS = 1_700_000_000_000;
const secondsAt = (ms: number) => Math.floor(ms / 1000);

function seedWedding(db: Db, id = "wed_test", tier: Tier = "ivory") {
  const t = Date.now();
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

const refundRecords = (db: Db) =>
  db.$client.query("SELECT * FROM platform_refunds ORDER BY created_at, id").all() as {
    purchase_id: string;
    status: string;
    refund_id: string | null;
    payment_intent_id: string | null;
    amount_minor: number | null;
    currency: string | null;
    reason: string;
    owners_notified_at: number | null;
  }[];

const GOLD_PRICE = { id: "price_g", amountMinor: 4900, currency: "AUD" };

const purchases = (db: Db) =>
  db.$client.query("SELECT * FROM wedding_upgrade_purchases ORDER BY created_at, id").all() as {
    id: string;
    status: string;
    checkout_session_id: string | null;
    entitlement: string;
    from_tier: string | null;
    price_id: string | null;
    price_amount_minor: number | null;
    price_currency: string | null;
    amount_minor: number | null;
    currency: string | null;
    payment_intent_id: string | null;
    refund_id: string | null;
    updated_at: number;
  }[];

const sales = (db: Db) =>
  db.$client.query("SELECT * FROM platform_sales").all() as {
    purchase_id: string;
    entitlement: string;
    amount_minor: number;
    currency: string;
  }[];

const tierRow = (db: Db, id = "wed_test") =>
  db.$client
    .query("SELECT tier, tier_source, tier_granted_by FROM weddings WHERE id = ?")
    .get(id) as { tier: string; tier_source: string | null; tier_granted_by: string | null };

interface StripeStub {
  client: StripeClient;
  created: string[];
  pricedAt: string[];
  successUrls: string[];
  expired: string[];
  probed: string[];
  probedWithPayment: boolean[];
  probe: PlatformSessionState | "error";
  failCreate: boolean;
  failExpire: boolean;
  failPrice: boolean;
  onCreate?: () => void;
  onExpire?: () => void;
  refunds: { paymentIntentId: string; idempotencyKey: string; purchaseId: unknown }[];
  refund: "ok" | { status?: number; code?: string; reason?: string };
  onRefund?: () => void;
  found: string | null;
  lookups: [string, string][];
}

function stubStripe(): StripeStub {
  const stub: StripeStub = {
    created: [],
    pricedAt: [],
    successUrls: [],
    expired: [],
    probed: [],
    probedWithPayment: [],
    probe: { status: "expired" },
    failCreate: false,
    failExpire: false,
    failPrice: false,
    refunds: [],
    refund: "ok",
    found: null,
    lookups: [],
    client: undefined as unknown as StripeClient,
  };
  let minted = 0;
  stub.client = {
    retrievePrice: () =>
      stub.failPrice
        ? Effect.fail(new StripeError({ reason: "unreachable" }))
        : Effect.succeed({ unitAmountMinor: 4900, currency: "AUD" }),
    createPlatformCheckoutSession(input: {
      clientReferenceId: string;
      successUrl: string;
      priceId: string;
    }) {
      if (stub.failCreate) return Effect.fail(new StripeError({ reason: "unreachable" }));
      stub.onCreate?.();
      minted += 1;
      stub.created.push(input.clientReferenceId);
      stub.pricedAt.push(input.priceId);
      stub.successUrls.push(input.successUrl);
      const id = `cs_${minted}`;
      return Effect.succeed({ id, url: `https://pay.test/${id}` });
    },
    retrievePlatformCheckoutSession(sessionId: string, options?: { withPayment?: boolean }) {
      stub.probed.push(sessionId);
      stub.probedWithPayment.push(options?.withPayment === true);
      return stub.probe === "error"
        ? Effect.fail(new StripeError({ reason: "unreachable" }))
        : Effect.succeed(stub.probe);
    },
    expirePlatformCheckoutSession(sessionId: string) {
      stub.onExpire?.();
      if (stub.failExpire) {
        return Effect.fail(new StripeError({ reason: "rejected", status: 400 }));
      }
      stub.expired.push(sessionId);
      return Effect.void;
    },
    createPlatformRefund(input: {
      paymentIntentId: string;
      idempotencyKey: string;
      metadata: { purchaseId?: unknown };
    }) {
      stub.onRefund?.();
      stub.refunds.push({
        paymentIntentId: input.paymentIntentId,
        idempotencyKey: input.idempotencyKey,
        purchaseId: input.metadata.purchaseId,
      });
      const answer = stub.refund;
      return answer === "ok"
        ? Effect.succeed({ id: `re_${stub.refunds.length}` })
        : Effect.fail(
            new StripeError({
              reason: answer.reason ?? "rejected",
              status: answer.status,
              code: answer.code,
            }),
          );
    },
    findPlatformRefund: (paymentIntentId: string, purchaseId: string) => {
      stub.lookups.push([paymentIntentId, purchaseId]);
      return stub.found === "error"
        ? Effect.fail(new StripeError({ reason: "unreachable" }))
        : Effect.succeed(stub.found === null ? null : { id: stub.found });
    },
  } as unknown as StripeClient;
  return stub;
}

const PRICES = { gold: "price_g", crimson: "price_c", crimsonFromGold: "price_cg" };

let notices: RefundNotice[] = [];

function makeService(
  stripe: StripeClient,
  clock: { t: number },
  prices: Parameters<typeof createUpgradeCatalogue>[0]["prices"] = PRICES,
) {
  let n = 0;
  notices = [];
  return createUpgradeService({
    stripe,
    catalogue: createUpgradeCatalogue({ stripe, prices }),
    now: () => clock.t,
    newId: (prefix) => `${prefix}_${++n}`,
    notifyRefund: (notice) =>
      Effect.sync(() => {
        notices.push(notice);
        return "sent" as const;
      }),
  });
}

const START = {
  weddingId: "wed_test",
  tier: "gold" as const,
  actorProfileId: "usr_owner",
  successUrlFor: (id: string) => `https://host.test/?upgrade=${id}&w=wed_test&m=budget`,
  cancelUrl: "https://host.test/",
};
const CRIMSON = { ...START, tier: "crimson" as const };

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
      const now = new Date();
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

describe("startPurchase", () => {
  it("refuses a tier the wedding already holds, or one below it", async () => {
    for (const [held, buying] of [
      ["gold", START],
      ["crimson", START],
      ["crimson", CRIMSON],
    ] as const) {
      const db = createDb();
      seedWedding(db, "wed_test", held);
      const stripe = stubStripe();
      const svc = makeService(stripe.client, { t: BASE_MS });

      expect(await conflictOf(db, svc.startPurchase(buying))).toBe("already_held");
      expect(purchases(db)).toEqual([]);
      expect(stripe.created).toEqual([]);
    }
  });

  it("refuses a tier with no configured Price rather than selling it for nothing", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS }, {});

    const exit = await runExit(db, svc.startPurchase(START));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(stripe.created).toEqual([]);
  });

  it("does not sell a Gold wedding Crimson when the upgrade-from-Gold Price is unset", async () => {
    const db = createDb();
    seedWedding(db, "wed_test", "gold");
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS }, { gold: "price_g", crimson: "price_c" });

    const exit = await runExit(db, svc.startPurchase(CRIMSON));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(stripe.created).toEqual([]);
    expect(purchases(db)).toEqual([]);
  });

  it("mints a session at the tier's own Price, and records the tier it started from", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS });

    const res = await run(db, svc.startPurchase(START));
    expect(res.reused).toBe(false);
    expect(res.url).toBe("https://pay.test/cs_1");
    expect(stripe.pricedAt).toEqual(["price_g"]);
    expect(purchases(db)).toMatchObject([
      { status: "pending", checkout_session_id: "cs_1", entitlement: "gold", from_tier: "ivory" },
    ]);
  });

  it("records the Price it opened at, and what that Price charges", async () => {
    const db = createDb();
    seedWedding(db);
    const svc = makeService(stubStripe().client, { t: BASE_MS });

    await run(db, svc.startPurchase(START));
    expect(purchases(db)).toMatchObject([
      { price_id: "price_g", price_amount_minor: 4900, price_currency: "AUD" },
    ]);
  });

  it("opens nothing when Stripe will not read the Price", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    stripe.failPrice = true;
    const svc = makeService(stripe.client, { t: BASE_MS });

    const exit = await runExit(db, svc.startPurchase(START));
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const error = Cause.findErrorOption(exit.cause);
      expect(error._tag === "Some" && error.value._tag).toBe("UpgradeProviderError");
    }
    expect(purchases(db)).toEqual([]);
    expect(stripe.created).toEqual([]);
  });

  it("counts each start by tier and the tier it started from", async () => {
    const name = CIRE_METRICS.upgradeCheckoutStarted;
    const attrs = { tier: "crimson", from_tier: "gold", result: "ok" };
    const before = await counterValue(name, attrs);
    const db = createDb();
    seedWedding(db, "wed_test", "gold");
    await run(db, makeService(stubStripe().client, { t: BASE_MS }).startPurchase(CRIMSON));
    expect(await counterValue(name, attrs)).toBe(before + 1);
  });

  it("hands back the SAME open session on a second press", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS });

    const first = await run(db, svc.startPurchase(START));
    stripe.probe = { status: "open", id: "cs_1", url: "https://pay.test/cs_1" };
    const second = await run(db, svc.startPurchase(START));

    expect(second.reused).toBe(true);
    expect(second.purchaseId).toBe(first.purchaseId);
    expect(stripe.created).toEqual([first.purchaseId]);
    expect(stripe.expired).toEqual([]);
    expect(purchases(db)).toHaveLength(1);
  });

  it("refuses to mint a second session while a paid one is unsettled", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS });

    const first = await run(db, svc.startPurchase(START));
    stripe.probe = { status: "complete" };

    expect(await conflictOf(db, svc.startPurchase(START))).toBe("processing");
    expect(stripe.created).toEqual([first.purchaseId]);
    expect(purchases(db)).toMatchObject([{ status: "pending", checkout_session_id: "cs_1" }]);
  });

  it("waits rather than guessing when the probe itself fails", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS });

    await run(db, svc.startPurchase(START));
    stripe.probe = "error";

    expect(await conflictOf(db, svc.startPurchase(START))).toBe("processing");
    expect(stripe.created).toHaveLength(1);
  });

  it("replaces an expired session", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS });

    await run(db, svc.startPurchase(START));
    stripe.probe = { status: "expired" };
    const second = await run(db, svc.startPurchase(START));

    expect(second.reused).toBe(false);
    expect(stripe.created).toHaveLength(2);
    expect(stripe.expired).toEqual([]);
    expect(purchases(db).map((r) => r.status)).toEqual(["expired", "pending"]);
  });

  it("does not close another request's in-flight row inside the staleness window", async () => {
    const db = createDb();
    seedWedding(db);
    const clock = { t: BASE_MS };
    const stripe = stubStripe();
    const svc = makeService(stripe.client, clock);

    seedPurchase(db, { id: "upg_inflight", product: "gold" });
    clock.t = BASE_MS + STALE_PENDING_MS - 1;

    expect(await conflictOf(db, svc.startPurchase(START))).toBe("processing");
    expect(stripe.created).toEqual([]);
    expect(purchases(db)).toMatchObject([{ id: "upg_inflight", status: "pending" }]);
  });

  it("closes a session-less row once it is genuinely stale", async () => {
    const db = createDb();
    seedWedding(db);
    const clock = { t: BASE_MS };
    const stripe = stubStripe();
    const svc = makeService(stripe.client, clock);

    seedPurchase(db, { id: "upg_dead", product: "gold" });
    clock.t = BASE_MS + STALE_PENDING_MS + 1;

    const res = await run(db, svc.startPurchase(START));
    expect(res.reused).toBe(false);
    expect(purchases(db).find((r) => r.id === "upg_dead")?.status).toBe("failed");
  });

  it("refuses to hand out a URL when the attach matched nothing", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS });

    stripe.onCreate = () => {
      db.$client.exec(
        "UPDATE wedding_upgrade_purchases SET status = 'failed' WHERE status = 'pending';",
      );
    };

    expect(await conflictOf(db, svc.startPurchase(START))).toBe("processing");
    expect(stripe.created).toHaveLength(1);
    expect(purchases(db)[0]?.status).toBe("failed");
  });

  it("closes its own row when Stripe refuses, so the next press need not wait", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    stripe.failCreate = true;
    const svc = makeService(stripe.client, { t: BASE_MS });

    const exit = await runExit(db, svc.startPurchase(START));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(purchases(db)).toMatchObject([{ status: "failed", checkout_session_id: null }]);
  });
});

describe("startPurchase across products", () => {
  function pendingGold(db: Db, session: string | null = "cs_gold", createdMs = BASE_MS) {
    seedPurchase(db, {
      id: "upg_gold",
      product: "gold",
      sessionId: session,
      createdMs,
    });
  }

  it("expires another product's open page at Stripe, closes its row, and opens its own", async () => {
    const db = createDb();
    seedWedding(db);
    pendingGold(db);
    const stripe = stubStripe();
    stripe.probe = { status: "open", id: "cs_gold", url: "https://pay.test/cs_gold" };
    const svc = makeService(stripe.client, { t: BASE_MS });

    const res = await run(db, svc.startPurchase(CRIMSON));
    expect(res.reused).toBe(false);
    expect(res.url).not.toBe("https://pay.test/cs_gold");
    expect(stripe.expired).toEqual(["cs_gold"]);
    expect(stripe.pricedAt).toEqual(["price_c"]);
    expect(
      purchases(db).map(({ id, status, entitlement }) => ({ id, status, entitlement })),
    ).toEqual([
      { id: "upg_1", status: "pending", entitlement: "crimson" },
      { id: "upg_gold", status: "expired", entitlement: "gold" },
    ]);
  });

  it("waits when Stripe will not expire the other page — it may have been paid", async () => {
    const db = createDb();
    seedWedding(db);
    pendingGold(db);
    const stripe = stubStripe();
    stripe.probe = { status: "open", id: "cs_gold", url: "https://pay.test/cs_gold" };
    stripe.failExpire = true;
    const svc = makeService(stripe.client, { t: BASE_MS });

    expect(await conflictOf(db, svc.startPurchase(CRIMSON))).toBe("processing");
    expect(stripe.created).toEqual([]);
    expect(purchases(db)).toMatchObject([{ id: "upg_gold", status: "pending" }]);
  });

  it("waits, and expires nothing, while the other product's paid session is unsettled", async () => {
    const db = createDb();
    seedWedding(db);
    pendingGold(db);
    const stripe = stubStripe();
    stripe.probe = { status: "complete" };
    const svc = makeService(stripe.client, { t: BASE_MS });

    expect(await conflictOf(db, svc.startPurchase(CRIMSON))).toBe("processing");
    expect(stripe.expired).toEqual([]);
    expect(stripe.created).toEqual([]);
  });

  it("waits when the probe of the other product's session fails", async () => {
    const db = createDb();
    seedWedding(db);
    pendingGold(db);
    const stripe = stubStripe();
    stripe.probe = "error";
    const svc = makeService(stripe.client, { t: BASE_MS });

    expect(await conflictOf(db, svc.startPurchase(CRIMSON))).toBe("processing");
    expect(stripe.expired).toEqual([]);
  });

  it("replaces the other product's expired session without asking Stripe to expire it", async () => {
    const db = createDb();
    seedWedding(db);
    pendingGold(db);
    const stripe = stubStripe();
    stripe.probe = { status: "expired" };
    const svc = makeService(stripe.client, { t: BASE_MS });

    await run(db, svc.startPurchase(CRIMSON));
    expect(stripe.expired).toEqual([]);
    expect(purchases(db).find((r) => r.id === "upg_gold")?.status).toBe("expired");
  });

  it("treats another product's session-less row by the same staleness window", async () => {
    const db = createDb();
    seedWedding(db);
    pendingGold(db, null);
    const clock = { t: BASE_MS + STALE_PENDING_MS - 1 };
    const stripe = stubStripe();
    const svc = makeService(stripe.client, clock);

    expect(await conflictOf(db, svc.startPurchase(CRIMSON))).toBe("processing");
    clock.t = BASE_MS + STALE_PENDING_MS + 1;
    await run(db, svc.startPurchase(CRIMSON));
    expect(purchases(db).find((r) => r.id === "upg_gold")?.status).toBe("failed");
  });

  it("expires a legacy per-module page rather than handing it out", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_vendors", product: "vendors", fromTier: null, sessionId: "cs_v" });
    const stripe = stubStripe();
    stripe.probe = { status: "open", id: "cs_v", url: "https://pay.test/cs_v" };
    const svc = makeService(stripe.client, { t: BASE_MS });

    const res = await run(db, svc.startPurchase(CRIMSON));
    expect(res.url).not.toBe("https://pay.test/cs_v");
    expect(stripe.expired).toEqual(["cs_v"]);
  });

  it("does not reuse a page for the same tier priced from a tier the wedding has since left", async () => {
    const db = createDb();
    seedWedding(db, "wed_test", "gold");
    seedPurchase(db, {
      id: "upg_full",
      product: "crimson",
      fromTier: "ivory",
      sessionId: "cs_full",
    });
    const stripe = stubStripe();
    stripe.probe = { status: "open", id: "cs_full", url: "https://pay.test/cs_full" };
    const svc = makeService(stripe.client, { t: BASE_MS });

    const res = await run(db, svc.startPurchase(CRIMSON));
    expect(res.reused).toBe(false);
    expect(stripe.expired).toEqual(["cs_full"]);
    expect(stripe.pricedAt).toEqual(["price_cg"]);
  });

  it("answers processing, not a 500, when it loses the insert race to another press", async () => {
    const db = createDb();
    seedWedding(db);
    pendingGold(db);
    const stripe = stubStripe();
    stripe.probe = { status: "open", id: "cs_gold", url: "https://pay.test/cs_gold" };
    stripe.onExpire = () => {
      db.$client.exec(
        "UPDATE wedding_upgrade_purchases SET status = 'expired' WHERE id = 'upg_gold'",
      );
      seedPurchase(db, { id: "upg_rival", product: "crimson", sessionId: "cs_rival" });
    };
    const svc = makeService(stripe.client, { t: BASE_MS });
    const name = CIRE_METRICS.upgradeCheckoutStarted;
    const attrs = { tier: "crimson", from_tier: "ivory", result: "processing" };
    const before = await counterValue(name, attrs);

    expect(await conflictOf(db, svc.startPurchase(CRIMSON))).toBe("processing");
    expect(stripe.created).toEqual([]);
    expect(
      purchases(db)
        .filter((r) => r.status === "pending")
        .map((r) => r.id),
    ).toEqual(["upg_rival"]);
    expect(await counterValue(name, attrs)).toBe(before + 1);
  });

  it("answers a write error, not processing, when the insert fails for any other reason", async () => {
    const db = createDb();
    seedWedding(db);
    failLikeD1(db);
    db.$client.exec(
      "CREATE TRIGGER upg_fail BEFORE INSERT ON wedding_upgrade_purchases BEGIN SELECT RAISE(ABORT, 'value Annabelle not supported'); END",
    );
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS });
    const name = CIRE_METRICS.upgradeCheckoutStarted;
    const attrs = { tier: "crimson", from_tier: "ivory", result: "processing" };
    const before = await counterValue(name, attrs);

    const error = await run(db, svc.startPurchase(CRIMSON).pipe(Effect.flip));

    expect(error).toMatchObject({ _tag: "UpgradeWriteError", op: "insert-purchase" });
    const { reason } = error as { reason: string };
    expect(reason).toContain('Failed query: insert into "wedding_upgrade_purchases"');
    expect(reason).not.toContain("Annabelle");
    expect(stripe.created).toEqual([]);
    expect(await counterValue(name, attrs)).toBe(before);
  });
});

describe("startPurchase and a legacy page the migration closed only in the database", () => {
  const HOUR = 60 * 60 * 1000;
  const NOW = BASE_MS + HOUR;

  function legacyPage(
    db: Db,
    opts: { id?: string; product?: string; sessionId?: string | null; createdMs?: number } = {},
  ) {
    seedPurchase(db, {
      id: opts.id ?? "upg_vendors",
      product: opts.product ?? "vendors",
      fromTier: null,
      status: "expired",
      sessionId: opts.sessionId === undefined ? "cs_v" : opts.sessionId,
      createdMs: opts.createdMs ?? BASE_MS,
    });
  }

  it("expires it at Stripe before opening a tier's page", async () => {
    const db = createDb();
    seedWedding(db);
    legacyPage(db);
    const stripe = stubStripe();
    stripe.probe = { status: "open", id: "cs_v", url: "https://pay.test/cs_v" };
    const svc = makeService(stripe.client, { t: NOW });

    const res = await run(db, svc.startPurchase(CRIMSON));
    expect(res.url).not.toBe("https://pay.test/cs_v");
    expect(stripe.expired).toEqual(["cs_v"]);
    expect(stripe.created).toHaveLength(1);
    expect(purchases(db).find((r) => r.id === "upg_vendors")?.status).toBe("expired");
  });

  it("closes every such page on the wedding", async () => {
    const db = createDb();
    seedWedding(db);
    legacyPage(db, { id: "upg_vendors", product: "vendors", sessionId: "cs_v" });
    legacyPage(db, { id: "upg_registry", product: "registry", sessionId: "cs_r" });
    const stripe = stubStripe();
    stripe.probe = { status: "open", id: "cs_x", url: "https://pay.test/cs_x" };
    const svc = makeService(stripe.client, { t: NOW });

    await run(db, svc.startPurchase(START));
    expect(stripe.expired.toSorted()).toEqual(["cs_r", "cs_v"]);
  });

  it("waits, and opens nothing, while that page is paid and not yet settled", async () => {
    const db = createDb();
    seedWedding(db);
    legacyPage(db);
    const stripe = stubStripe();
    stripe.probe = { status: "complete" };
    const svc = makeService(stripe.client, { t: NOW });

    expect(await conflictOf(db, svc.startPurchase(CRIMSON))).toBe("processing");
    expect(stripe.created).toEqual([]);
    expect(purchases(db).map((r) => r.id)).toEqual(["upg_vendors"]);
  });

  it("waits when Stripe will not expire it, or cannot be asked", async () => {
    for (const failure of ["expire", "probe"] as const) {
      const db = createDb();
      seedWedding(db);
      legacyPage(db);
      const stripe = stubStripe();
      stripe.probe =
        failure === "probe"
          ? "error"
          : { status: "open", id: "cs_v", url: "https://pay.test/cs_v" };
      stripe.failExpire = failure === "expire";
      const svc = makeService(stripe.client, { t: NOW });

      expect(await conflictOf(db, svc.startPurchase(CRIMSON)), failure).toBe("processing");
      expect(stripe.created, failure).toEqual([]);
    }
  });

  it("asks Stripe nothing about a page older than a session can live", async () => {
    const db = createDb();
    seedWedding(db);
    legacyPage(db, { createdMs: NOW - 24 * HOUR - 1000 });
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: NOW });

    await run(db, svc.startPurchase(CRIMSON));
    expect(stripe.probed).toEqual([]);
    expect(stripe.created).toHaveLength(1);
  });

  it("asks Stripe nothing about an expired tier purchase, or a legacy row with no session", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_gold_old",
      product: "gold",
      status: "expired",
      sessionId: "cs_g",
      createdMs: BASE_MS,
    });
    legacyPage(db, { id: "upg_sessionless", sessionId: null });
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: NOW });

    await run(db, svc.startPurchase(CRIMSON));
    expect(stripe.probed).toEqual([]);
    expect(stripe.created).toHaveLength(1);
  });
});

describe("settlePurchase", () => {
  async function paidPurchase(
    db: Db,
    stripe: StripeStub,
    input: typeof START | typeof CRIMSON = START,
  ) {
    const svc = makeService(stripe.client, { t: BASE_MS });
    const started = await run(db, svc.startPurchase(input));
    return { svc, purchaseId: started.purchaseId };
  }

  const SETTLE = {
    checkoutSessionId: "cs_1",
    paid: true,
    paidAmountMinor: 4900,
    paidCurrency: "aud",
    paymentIntentId: "pi_1",
  };

  it("moves the wedding to the tier, records the sale and marks the row succeeded", async () => {
    const db = createDb();
    seedWedding(db);
    const { svc, purchaseId } = await paidPurchase(db, stubStripe());

    expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("granted");
    expect(tierRow(db)).toEqual({
      tier: "gold",
      tier_source: "purchase",
      tier_granted_by: `stripe:${purchaseId}`,
    });
    expect(purchases(db)[0]?.status).toBe("succeeded");
    expect(sales(db)).toMatchObject([
      { purchase_id: purchaseId, entitlement: "gold", amount_minor: 4900, currency: "AUD" },
    ]);
  });

  it("heals on redelivery when the flip never happened", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const { svc, purchaseId } = await paidPurchase(db, stripe);

    db.$client.exec(
      `UPDATE weddings SET tier = 'gold', tier_source = 'purchase', tier_granted_by = 'stripe:${purchaseId}' WHERE id = 'wed_test'`,
    );
    expect(purchases(db)[0]?.status).toBe("pending");

    expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("granted");
    expect(purchases(db)[0]?.status).toBe("succeeded");
    expect(sales(db)).toHaveLength(1);
    expect(stripe.refunds).toEqual([]);
  });

  it("repairs a missing tier even when the row already reads succeeded", async () => {
    const db = createDb();
    seedWedding(db);
    const { svc, purchaseId } = await paidPurchase(db, stubStripe());

    db.$client.exec(
      `UPDATE wedding_upgrade_purchases SET status = 'succeeded' WHERE id = '${purchaseId}';`,
    );
    expect(tierRow(db).tier).toBe("ivory");

    expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");
    expect(tierRow(db).tier).toBe("gold");
    expect(sales(db)).toHaveLength(1);
  });

  it("settles a paid session whose row was already expired", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_late", product: "gold", status: "expired", sessionId: "cs_1" });
    const svc = makeService(stubStripe().client, { t: BASE_MS });

    expect(await run(db, svc.settlePurchase({ purchaseId: "upg_late", ...SETTLE }))).toBe(
      "granted",
    );
    expect(purchases(db)[0]?.status).toBe("succeeded");
    expect(tierRow(db).tier).toBe("gold");
    expect(sales(db)).toHaveLength(1);
  });

  it("grants a legacy mismatch row when its own session's payment arrives again", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_mis",
      product: "gold",
      status: "mismatch",
      sessionId: "cs_1",
      price: GOLD_PRICE,
    });
    const svc = makeService(stubStripe().client, { t: BASE_MS });

    expect(
      await run(db, svc.settlePurchase({ purchaseId: "upg_mis", ...SETTLE, paidAmountMinor: 100 })),
    ).toBe("granted");
    expect(tierRow(db).tier).toBe("gold");
    expect(purchases(db)[0]).toMatchObject({ status: "succeeded", amount_minor: 100 });
  });

  it("settles a legacy per-module purchase into the tier that replaced it", async () => {
    for (const [product, tier] of [
      ["vendors", "crimson"],
      ["capacity_1000", "crimson"],
      ["registry", "gold"],
      ["capacity_500", "gold"],
    ] as const) {
      const db = createDb();
      seedWedding(db);
      seedPurchase(db, { id: "upg_legacy", product, fromTier: null, sessionId: "cs_1" });
      const svc = makeService(stubStripe().client, { t: BASE_MS });

      expect(await run(db, svc.settlePurchase({ purchaseId: "upg_legacy", ...SETTLE }))).toBe(
        "granted",
      );
      expect(tierRow(db).tier, product).toBe(tier);
      expect(sales(db)).toMatchObject([{ entitlement: product }]);
    }
  });

  it("still settles a row that recorded no Price by the session it already holds", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_old", product: "gold", status: "expired", sessionId: "cs_1" });
    const svc = makeService(stubStripe().client, { t: BASE_MS });

    expect(
      await run(
        db,
        svc.settlePurchase({
          purchaseId: "upg_old",
          ...SETTLE,
          paidAmountMinor: 1234,
          paidCurrency: null,
        }),
      ),
    ).toBe("granted");
    expect(tierRow(db).tier).toBe("gold");
    expect(sales(db)).toMatchObject([{ amount_minor: 1234, currency: "" }]);
    expect(purchases(db)[0]).toMatchObject({ currency: null });
  });

  it("grants nothing when the session completed without payment", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const { svc, purchaseId } = await paidPurchase(db, stripe);

    expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE, paid: false }))).toBe(
      "unpaid",
    );
    expect(tierRow(db).tier).toBe("ivory");
    expect(purchases(db)[0]?.status).toBe("pending");
    expect(sales(db)).toEqual([]);
    expect(stripe.refunds).toEqual([]);
  });

  it("counts each settle by the tier it bought", async () => {
    const name = CIRE_METRICS.upgradePurchaseSettled;
    const before = await counterValue(name, { tier: "crimson", outcome: "granted" });
    const db = createDb();
    seedWedding(db);
    const { svc, purchaseId } = await paidPurchase(db, stubStripe(), CRIMSON);
    await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }));
    expect(await counterValue(name, { tier: "crimson", outcome: "granted" })).toBe(before + 1);
  });

  describe("a paid checkout of ours always grants", () => {
    it("grants whatever amount and currency Checkout charged, and records what arrived", async () => {
      const db = createDb();
      seedWedding(db);
      const { svc, purchaseId } = await paidPurchase(db, stubStripe());

      expect(
        await run(
          db,
          svc.settlePurchase({ purchaseId, ...SETTLE, paidAmountMinor: 5390, paidCurrency: "usd" }),
        ),
      ).toBe("granted");
      expect(tierRow(db).tier).toBe("gold");
      expect(purchases(db)[0]).toMatchObject({
        status: "succeeded",
        amount_minor: 5390,
        currency: "USD",
        payment_intent_id: "pi_1",
      });
      expect(sales(db)).toMatchObject([{ amount_minor: 5390, currency: "USD" }]);
    });

    it("grants a purchase priced from Gold while the wedding still holds Gold, and repairs it on a replay", async () => {
      const db = createDb();
      seedWedding(db, "wed_test", "gold");
      const { svc, purchaseId } = await paidPurchase(db, stubStripe(), CRIMSON);
      expect(purchases(db)[0]?.from_tier).toBe("gold");

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("granted");
      expect(tierRow(db).tier).toBe("crimson");
      db.$client.exec("UPDATE weddings SET tier = 'gold' WHERE id = 'wed_test'");
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");
      expect(tierRow(db).tier).toBe("crimson");
      expect(sales(db)).toHaveLength(1);
    });

    it("never raises a from-Gold purchase on a replay once the wedding is below Gold", async () => {
      const db = createDb();
      seedWedding(db, "wed_test", "gold");
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe, CRIMSON);
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("granted");
      db.$client.exec("UPDATE weddings SET tier = 'ivory' WHERE id = 'wed_test'");

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");
      expect(tierRow(db).tier).toBe("ivory");
      expect(stripe.refunds).toEqual([]);
      expect(sales(db)).toHaveLength(1);
    });

    it("grants a purchase priced from Ivory when the wedding has since reached a lower paid tier", async () => {
      const db = createDb();
      seedWedding(db);
      const { svc, purchaseId } = await paidPurchase(db, stubStripe(), CRIMSON);
      db.$client.exec("UPDATE weddings SET tier = 'gold' WHERE id = 'wed_test'");

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("granted");
      expect(tierRow(db).tier).toBe("crimson");
    });
  });

  describe("a payment that is not ours", () => {
    it("grants and refunds nothing for a purchase this deployment has never heard of", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const svc = makeService(stripe.client, { t: BASE_MS });
      expect(await run(db, svc.settlePurchase({ purchaseId: "upg_nope", ...SETTLE }))).toBe(
        "unknown",
      );
      expect(sales(db)).toEqual([]);
      expect(stripe.refunds).toEqual([]);
    });

    it("grants and refunds nothing for a session the purchase does not hold", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);

      const logs = await captureLogs(async () => {
        expect(
          await run(
            db,
            svc.settlePurchase({ purchaseId, ...SETTLE, checkoutSessionId: "cs_other" }),
          ),
        ).toBe("unknown");
      });
      expect(logs).toContain("upgrade settle for a session the purchase does not hold");
      expect(tierRow(db).tier).toBe("ivory");
      expect(purchases(db)[0]).toMatchObject({ status: "pending", checkout_session_id: "cs_1" });
      expect(stripe.refunds).toEqual([]);
    });

    it("grants and refunds nothing for a session naming a row that holds none", async () => {
      const db = createDb();
      seedWedding(db);
      seedPurchase(db, { id: "upg_live", product: "gold", price: GOLD_PRICE });
      seedPurchase(db, {
        id: "upg_gone",
        product: "crimson",
        status: "failed",
        price: GOLD_PRICE,
        createdMs: BASE_MS + 1000,
      });
      const stripe = stubStripe();
      const svc = makeService(stripe.client, { t: BASE_MS });

      for (const purchaseId of ["upg_live", "upg_gone"]) {
        expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE })), purchaseId).toBe(
          "unknown",
        );
      }
      expect(tierRow(db).tier).toBe("ivory");
      expect(sales(db)).toEqual([]);
      expect(purchases(db).map((r) => [r.status, r.checkout_session_id])).toEqual([
        ["pending", null],
        ["failed", null],
      ]);
      expect(stripe.refunds).toEqual([]);
    });

    it("grants and refunds nothing for a purchase an operator refunded, however often it is redelivered", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("granted");

      db.$client.exec(tierChangeToSql(buildTierChange("wed_test", "ivory", "ops", true)));
      expect(purchases(db)[0]?.status).toBe("refunded");

      const name = CIRE_METRICS.upgradePurchaseSettled;
      const before = await counterValue(name, { tier: "gold", outcome: "refunded" });
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("refunded");
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("refunded");
      expect(tierRow(db)).toEqual({
        tier: "ivory",
        tier_source: "comp",
        tier_granted_by: "script:ops",
      });
      expect(purchases(db)[0]?.status).toBe("refunded");
      expect(sales(db)).toHaveLength(1);
      expect(stripe.refunds).toEqual([]);
      expect(await counterValue(name, { tier: "gold", outcome: "refunded" })).toBe(before + 2);
    });
  });

  describe("a payment it cannot grant is refunded", () => {
    const KEY = (purchaseId: string) => `cire-upgrade-refund-${purchaseId}`;

    it("refunds a payment for a wedding deleted while its checkout was open", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      const name = CIRE_METRICS.upgradePurchaseSettled;
      const before = await counterValue(name, { tier: "gold", outcome: "auto_refunded" });

      const logs = await captureLogs(async () => {
        expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      });

      expect(stripe.refunds).toEqual([
        { paymentIntentId: "pi_1", idempotencyKey: KEY(purchaseId), purchaseId },
      ]);
      expect(purchases(db)[0]).toMatchObject({
        status: "auto_refunded",
        refund_id: "re_1",
        payment_intent_id: "pi_1",
        amount_minor: 4900,
        currency: "AUD",
      });
      expect(tierRow(db).tier).toBe("ivory");
      expect(sales(db)).toEqual([]);
      expect(logs).toContain("upgrade settle refunding a payment it cannot grant");
      expect(logs).toContain("wedding_not_live");
      expect(await counterValue(name, { tier: "gold", outcome: "auto_refunded" })).toBe(before + 1);
      expect(refundRecords(db)).toMatchObject([
        {
          purchase_id: purchaseId,
          status: "auto_refunded",
          refund_id: "re_1",
          payment_intent_id: "pi_1",
          amount_minor: 4900,
          currency: "AUD",
          reason: "wedding_not_live",
        },
      ]);
      expect(refundRecords(db)[0]?.owners_notified_at).not.toBeNull();
      expect(notices).toEqual([
        { weddingId: "wed_test", tier: "gold", amountMinor: 4900, currency: "AUD" },
      ]);
    });

    it("refunds a payment whose product names no tier, rather than answering 500 forever", async () => {
      const db = createDb();
      seedWedding(db);
      seedPurchase(db, { id: "upg_ai", product: "ai", fromTier: null, sessionId: "cs_1" });
      const stripe = stubStripe();
      const svc = makeService(stripe.client, { t: BASE_MS });

      const logs = await captureLogs(async () => {
        expect(await run(db, svc.settlePurchase({ purchaseId: "upg_ai", ...SETTLE }))).toBe(
          "auto_refunded",
        );
      });
      expect(logs).toContain("no_tier");
      expect(stripe.refunds).toHaveLength(1);
      expect(purchases(db)[0]?.status).toBe("auto_refunded");
      expect(tierRow(db).tier).toBe("ivory");
      expect(sales(db)).toEqual([]);
      expect(refundRecords(db)).toMatchObject([{ reason: "no_tier", status: "auto_refunded" }]);
      expect(notices).toMatchObject([{ tier: null }]);
    });

    it("refunds a purchase priced from Gold paid after the wedding was lowered below Gold", async () => {
      const db = createDb();
      seedWedding(db, "wed_test", "gold");
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe, CRIMSON);
      db.$client.exec(tierChangeToSql(buildTierChange("wed_test", "ivory", "ops", true)));

      const logs = await captureLogs(async () => {
        expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      });
      expect(logs).toContain("not_from_tier");
      expect(tierRow(db).tier).toBe("ivory");
      expect(sales(db)).toEqual([]);
      expect(stripe.refunds).toHaveLength(1);
      expect(purchases(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_1" });
    });

    it("refunds a purchase priced from Gold when the lowering lands between its read and its grant", async () => {
      const db = createDb();
      seedWedding(db, "wed_test", "gold");
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe, CRIMSON);
      beforeStatement(db, /^update "wedding_upgrade_purchases" set "status" = \?/, () => {
        db.$client.exec("UPDATE weddings SET tier = 'ivory' WHERE id = 'wed_test'");
      });

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      expect(tierRow(db).tier).toBe("ivory");
      expect(sales(db)).toEqual([]);
      expect(stripe.refunds).toHaveLength(1);
    });

    it("refunds a payment for a tier the wedding reached some other way while the page was open", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec(
        "UPDATE weddings SET tier = 'crimson', tier_source = 'comp', tier_granted_by = 'script:ops' WHERE id = 'wed_test'",
      );

      const logs = await captureLogs(async () => {
        expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      });
      expect(logs).toContain("already_held");
      expect(tierRow(db)).toEqual({
        tier: "crimson",
        tier_source: "comp",
        tier_granted_by: "script:ops",
      });
      expect(purchases(db)[0]?.status).toBe("auto_refunded");
      expect(stripe.refunds).toHaveLength(1);
      expect(sales(db)).toEqual([]);
    });

    it("keeps a refused refund pending, logs and counts each refusal, and lands it on a later attempt", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      stripe.refund = { status: 400, code: "balance_insufficient" };
      const name = CIRE_METRICS.upgradePurchaseSettled;
      const before = await counterValue(name, { tier: "gold", outcome: "refund_failed" });

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const logs = await captureLogs(async () => {
          expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe(
            "refund_failed",
          );
        });
        expect(logs).toContain("upgrade refund failed");
        expect(logs).toContain("balance_insufficient");
        expect(purchases(db)[0]).toMatchObject({ status: "refunding", refund_id: null });
      }
      expect(await counterValue(name, { tier: "gold", outcome: "refund_failed" })).toBe(before + 2);

      stripe.refund = "ok";
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      expect(purchases(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_3" });
      expect(new Set(stripe.refunds.map((r) => r.idempotencyKey))).toEqual(
        new Set([KEY(purchaseId)]),
      );
      expect(tierRow(db).tier).toBe("ivory");
      expect(sales(db)).toEqual([]);
    });

    it("records a payment someone already refunded by hand as refunded, and stops asking", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      stripe.refund = { status: 400, code: "charge_already_refunded" };

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("refunded");
      expect(purchases(db)[0]).toMatchObject({ status: "refunded", refund_id: null });
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("refunded");
      expect(stripe.refunds).toHaveLength(1);
    });

    it("records cire's own earlier refund, found at Stripe, rather than a person's", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      stripe.refund = { status: 400, code: "charge_already_refunded" };
      stripe.found = "re_earlier";

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      expect(purchases(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_earlier" });
      expect(stripe.lookups).toEqual([["pi_1", purchaseId]]);
      expect(notices).toHaveLength(1);
      expect(refundRecords(db)[0]?.owners_notified_at).not.toBeNull();
    });

    it("tells nobody when another delivery records the earlier refund it found first", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      stripe.refund = { status: 400, code: "charge_already_refunded" };
      stripe.found = "re_earlier";
      beforeStatement(db, /^update "platform_refunds" set "status" = \?/, () => {
        db.$client.exec(
          `UPDATE wedding_upgrade_purchases SET status = 'auto_refunded', refund_id = 're_earlier' WHERE id = '${purchaseId}'; UPDATE platform_refunds SET status = 'auto_refunded', refund_id = 're_earlier' WHERE purchase_id = '${purchaseId}'`,
        );
      });

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");
      expect(refundRecords(db)).toMatchObject([
        { status: "auto_refunded", refund_id: "re_earlier" },
      ]);
      expect(notices).toEqual([]);
    });

    it("answers a refund another delivery is making as in progress, not a refund failure", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      stripe.refund = { status: 409, code: "idempotency_key_in_use" };
      const name = CIRE_METRICS.upgradePurchaseSettled;
      const before = await counterValue(name, { tier: "gold", outcome: "refund_failed" });

      const logs = await captureLogs(async () => {
        expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("refunding");
      });
      expect(logs).toContain("upgrade refund in progress elsewhere");
      expect(logs).not.toContain("upgrade refund failed");
      expect(await counterValue(name, { tier: "gold", outcome: "refund_failed" })).toBe(before);
      expect(purchases(db)[0]?.status).toBe("refunding");
    });

    it("counts any other conflict, and an idempotency refusal, as a refused refund", async () => {
      for (const refusal of [
        { status: 409, code: "lock_timeout" },
        { status: 400, code: "idempotency_error" },
      ]) {
        const db = createDb();
        seedWedding(db);
        const stripe = stubStripe();
        const { svc, purchaseId } = await paidPurchase(db, stripe);
        db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
        stripe.refund = refusal;

        const logs = await captureLogs(async () => {
          expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE })), refusal.code).toBe(
            "refund_failed",
          );
        });
        expect(logs, refusal.code).toContain("upgrade refund failed");
        expect(purchases(db)[0]?.status, refusal.code).toBe("refunding");
      }
    });

    it("keeps a refund pending when Stripe cannot say whose refund the charge already has", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      stripe.refund = { status: 400, code: "charge_already_refunded" };
      stripe.found = "error";

      const logs = await captureLogs(async () => {
        expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("refunding");
      });
      expect(logs).toContain("upgrade refund failed");
      expect(purchases(db)[0]).toMatchObject({ status: "refunding", refund_id: null });
    });

    it("hands a refund no retry can make to a person at once", async () => {
      for (const [label, patch] of [
        ["no payment intent", { paymentIntentId: null }],
        ["disputed", {}],
      ] as const) {
        const db = createDb();
        seedWedding(db);
        const stripe = stubStripe();
        if (label === "disputed") stripe.refund = { status: 400, code: "charge_disputed" };
        const { svc, purchaseId } = await paidPurchase(db, stripe);
        db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");

        const logs = await captureLogs(async () => {
          expect(
            await run(db, svc.settlePurchase({ purchaseId, ...SETTLE, ...patch })),
            label,
          ).toBe("refund_failed");
        });
        expect(logs, label).toContain("upgrade refund failed");
        expect(purchases(db)[0], label).toMatchObject({ status: "refund_failed", refund_id: null });
        expect(stripe.refunds, label).toHaveLength(label === "disputed" ? 1 : 0);
      }
    });

    it("refunds once, and grants nothing, however often the payment is redelivered", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      db.$client.exec("UPDATE weddings SET deleted_at = NULL WHERE id = 'wed_test'");
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");

      expect(stripe.refunds).toHaveLength(1);
      expect(tierRow(db).tier).toBe("ivory");
      expect(sales(db)).toEqual([]);
      expect(purchases(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_1" });
    });

    it("tells the owners once per refund, after Stripe accepts it", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      stripe.refund = { status: 400, code: "balance_insufficient" };

      await captureLogs(() => run(db, svc.settlePurchase({ purchaseId, ...SETTLE })));
      expect(notices).toEqual([]);

      stripe.refund = "ok";
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      expect(notices).toHaveLength(1);
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");
      await run(db, svc.reconcile());
      expect(notices).toHaveLength(1);
    });

    it("tells nobody of a refund a person made, or of a payment that is not cire's", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      expect(
        await run(db, svc.settlePurchase({ purchaseId, ...SETTLE, checkoutSessionId: "cs_x" })),
      ).toBe("unknown");
      expect(stripe.refunds).toEqual([]);
      expect(notices).toEqual([]);
      stripe.refund = { status: 400, code: "charge_already_refunded" };
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("refunded");
      expect(notices).toEqual([]);
      expect(refundRecords(db)).toMatchObject([{ status: "refunded", owners_notified_at: null }]);
    });

    it("finishes a refund it decided on, and never grants it, once the wedding is live again", async () => {
      const db = createDb();
      seedWedding(db);
      seedPurchase(db, {
        id: "upg_r",
        product: "gold",
        status: "refunding",
        sessionId: "cs_1",
        paymentIntentId: "pi_1",
        price: GOLD_PRICE,
      });
      const stripe = stubStripe();
      const svc = makeService(stripe.client, { t: BASE_MS });

      expect(await run(db, svc.settlePurchase({ purchaseId: "upg_r", ...SETTLE }))).toBe(
        "auto_refunded",
      );
      expect(stripe.refunds).toEqual([
        { paymentIntentId: "pi_1", idempotencyKey: KEY("upg_r"), purchaseId: "upg_r" },
      ]);
      expect(tierRow(db).tier).toBe("ivory");
      expect(sales(db)).toEqual([]);
    });

    it("never refunds a purchase it granted, whatever has happened to the wedding since", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("granted");

      db.$client.exec(
        "UPDATE weddings SET tier = 'crimson', tier_granted_by = 'script:ops' WHERE id = 'wed_test'",
      );
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");

      expect(stripe.refunds).toEqual([]);
      expect(purchases(db)[0]?.status).toBe("succeeded");
      expect(sales(db)).toHaveLength(1);
    });

    it("counts one refund once when another delivery records it first", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      stripe.onRefund = () => {
        db.$client.exec(
          `UPDATE wedding_upgrade_purchases SET status = 'auto_refunded', refund_id = 're_other' WHERE id = '${purchaseId}'; UPDATE platform_refunds SET status = 'auto_refunded', refund_id = 're_other' WHERE purchase_id = '${purchaseId}'`,
        );
      };
      const name = CIRE_METRICS.upgradePurchaseSettled;
      const before = await counterValue(name, { tier: "gold", outcome: "auto_refunded" });

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");
      expect(purchases(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_other" });
      expect(await counterValue(name, { tier: "gold", outcome: "auto_refunded" })).toBe(before);
      expect(notices).toEqual([]);
    });

    it("refunds the PaymentIntent the row holds when a delivery names none", async () => {
      const db = createDb();
      seedWedding(db);
      seedPurchase(db, {
        id: "upg_p",
        product: "gold",
        sessionId: "cs_1",
        paymentIntentId: "pi_1",
        price: GOLD_PRICE,
      });
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      const stripe = stubStripe();
      const svc = makeService(stripe.client, { t: BASE_MS });

      expect(
        await run(
          db,
          svc.settlePurchase({ purchaseId: "upg_p", ...SETTLE, paymentIntentId: null }),
        ),
      ).toBe("auto_refunded");
      expect(stripe.refunds.map((r) => r.paymentIntentId)).toEqual(["pi_1"]);
      expect(purchases(db)[0]).toMatchObject({
        status: "auto_refunded",
        payment_intent_id: "pi_1",
      });
    });

    it("grants, records and refunds nothing when the purchase row goes between its read and its batch", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      beforeStatement(db, /^update "wedding_upgrade_purchases" set "status" = \?/, () => {
        db.$client.exec(`DELETE FROM wedding_upgrade_purchases WHERE id = '${purchaseId}'`);
      });

      const logs = await captureLogs(async () => {
        expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("unknown");
      });
      expect(logs).toContain("upgrade settle lost its purchase");
      expect(tierRow(db).tier).toBe("ivory");
      expect(sales(db)).toEqual([]);
      expect(stripe.refunds).toEqual([]);
    });

    it("leaves the row refunding when the record names another refund", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      beforeStatement(db, /^update "platform_refunds" set "status" = \?/, () => {
        db.$client.exec(
          `UPDATE platform_refunds SET status = 'auto_refunded', refund_id = 're_other' WHERE purchase_id = '${purchaseId}'`,
        );
      });

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");
      expect(purchases(db)[0]).toMatchObject({ status: "refunding", refund_id: null });
      expect(notices).toEqual([]);
    });

    it("grants, not refunds, when the wedding is restored between its read and its refund claim", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      beforeStatement(db, /^update "wedding_upgrade_purchases" set "status" = \?/, () => {
        db.$client.exec("UPDATE weddings SET deleted_at = NULL WHERE id = 'wed_test'");
      });

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("granted");
      expect(tierRow(db).tier).toBe("gold");
      expect(stripe.refunds).toEqual([]);
      expect(refundRecords(db)).toEqual([]);
      await run(db, svc.reconcile());
      expect(stripe.refunds).toEqual([]);
    });

    it("counts a person's refund once when another delivery records it first", async () => {
      const db = createDb();
      seedWedding(db);
      seedPurchase(db, {
        id: "upg_r",
        product: "gold",
        status: "refunding",
        sessionId: "cs_1",
        paymentIntentId: "pi_1",
      });
      const stripe = stubStripe();
      stripe.refund = { status: 400, code: "charge_already_refunded" };
      const svc = makeService(stripe.client, { t: BASE_MS });
      beforeStatement(db, /^update "platform_refunds" set "status" = \?/, () => {
        db.$client.exec(
          "UPDATE wedding_upgrade_purchases SET status = 'refunded' WHERE id = 'upg_r'; UPDATE platform_refunds SET status = 'refunded' WHERE purchase_id = 'upg_r'",
        );
      });
      const name = CIRE_METRICS.upgradePurchaseSettled;
      const before = await counterValue(name, { tier: "gold", outcome: "refunded" });

      expect(await run(db, svc.settlePurchase({ purchaseId: "upg_r", ...SETTLE }))).toBe(
        "replayed",
      );
      expect(await counterValue(name, { tier: "gold", outcome: "refunded" })).toBe(before);
    });

    it("hands a disputed refund to a person only if it is still pending", async () => {
      const db = createDb();
      seedWedding(db);
      seedPurchase(db, {
        id: "upg_r",
        product: "gold",
        status: "refunding",
        sessionId: "cs_1",
        paymentIntentId: "pi_1",
      });
      const stripe = stubStripe();
      stripe.refund = { status: 400, code: "charge_disputed" };
      const svc = makeService(stripe.client, { t: BASE_MS });
      beforeStatement(db, /^update "platform_refunds" set "status" = \?/, () => {
        db.$client.exec(
          "UPDATE wedding_upgrade_purchases SET status = 'auto_refunded', refund_id = 're_other' WHERE id = 'upg_r'; UPDATE platform_refunds SET status = 'auto_refunded', refund_id = 're_other' WHERE purchase_id = 'upg_r'",
        );
      });

      const logs = await captureLogs(() =>
        run(db, svc.settlePurchase({ purchaseId: "upg_r", ...SETTLE })),
      );
      expect(logs).toContain('"handedToAPerson":false');
      expect(purchases(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_other" });
    });

    it("refunds a payment for a wedding whose tier no build knows", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET tier = 'platinum' WHERE id = 'wed_test'");

      const logs = await captureLogs(async () => {
        expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      });
      expect(logs).toContain("unknown_tier");
      expect(sales(db)).toEqual([]);
    });

    it("lets the database refuse a status cire does not write", () => {
      const db = createDb();
      seedWedding(db);
      expect(() =>
        seedPurchase(db, { id: "upg_x", product: "gold", status: "refund-failed" }),
      ).toThrow("upgrade purchase status is not one cire writes");
      seedPurchase(db, { id: "upg_y", product: "gold", status: "refund_failed" });
      expect(() =>
        db.$client.exec("UPDATE wedding_upgrade_purchases SET status = 'done' WHERE id = 'upg_y'"),
      ).toThrow("upgrade purchase status is not one cire writes");
    });

    it("keeps the one record when another delivery's claim lands first", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      beforeStatement(db, /^update "wedding_upgrade_purchases" set "status" = \?/, () => {
        db.$client.exec(
          `UPDATE wedding_upgrade_purchases SET status = 'refunding', payment_intent_id = 'pi_1' WHERE id = '${purchaseId}'`,
        );
        seedRefund(db, {
          id: purchaseId,
          product: "gold",
          status: "refunding",
          paymentIntentId: "pi_1",
        });
      });

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      expect(refundRecords(db)).toHaveLength(1);
      expect(stripe.refunds).toHaveLength(1);
    });

    it("records the refund even when the owners cannot be told", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const svc = createUpgradeService({
        stripe: stripe.client,
        catalogue: createUpgradeCatalogue({ stripe: stripe.client, prices: PRICES }),
        now: () => BASE_MS,
        notifyRefund: () => Effect.die(new Error("mail down")),
      });
      const started = await run(db, svc.startPurchase(START));
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");

      const logs = await captureLogs(async () => {
        expect(
          await run(db, svc.settlePurchase({ purchaseId: started.purchaseId, ...SETTLE })),
        ).toBe("auto_refunded");
      });
      expect(logs).toContain("upgrade refund notice failed");
      expect(refundRecords(db)).toMatchObject([{ status: "auto_refunded" }]);
    });

    it("follows a refund decided between its read and its grant", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      beforeStatement(db, /^update "wedding_upgrade_purchases" set "status" = \?/, () => {
        db.$client.exec(
          `UPDATE wedding_upgrade_purchases SET status = 'refunding', payment_intent_id = 'pi_1' WHERE id = '${purchaseId}'`,
        );
        seedRefund(db, {
          id: purchaseId,
          product: "gold",
          status: "refunding",
          paymentIntentId: "pi_1",
        });
      });

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("auto_refunded");
      expect(tierRow(db).tier).toBe("ivory");
      expect(sales(db)).toEqual([]);
      expect(stripe.refunds).toHaveLength(1);
    });

    it("refunds, not grants, when the wedding is deleted or comped between its read and its grant", async () => {
      for (const change of [
        "UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'",
        "UPDATE weddings SET tier = 'crimson', tier_granted_by = 'script:ops' WHERE id = 'wed_test'",
      ]) {
        const db = createDb();
        seedWedding(db);
        const stripe = stubStripe();
        const { svc, purchaseId } = await paidPurchase(db, stripe);
        beforeStatement(db, /^update "wedding_upgrade_purchases" set "status" = \?/, () => {
          db.$client.exec(change);
        });

        expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE })), change).toBe(
          "auto_refunded",
        );
        expect(sales(db), change).toEqual([]);
        expect(stripe.refunds, change).toHaveLength(1);
        expect(purchases(db)[0]?.status, change).toBe("auto_refunded");
      }
    });

    it("follows a grant landed between its read and its refund claim", async () => {
      const db = createDb();
      seedWedding(db);
      const stripe = stubStripe();
      const { svc, purchaseId } = await paidPurchase(db, stripe);
      db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
      beforeStatement(db, /^update "wedding_upgrade_purchases" set "status" = \?/, () => {
        db.$client.exec(
          `UPDATE wedding_upgrade_purchases SET status = 'succeeded' WHERE id = '${purchaseId}'`,
        );
      });

      expect(await run(db, svc.settlePurchase({ purchaseId, ...SETTLE }))).toBe("replayed");
      expect(stripe.refunds).toEqual([]);
      expect(purchases(db)[0]?.status).toBe("succeeded");
      expect(refundRecords(db)).toEqual([]);
      await run(db, svc.reconcile());
      expect(stripe.refunds).toEqual([]);
    });
  });
});

describe("refundFailed", () => {
  it("marks our refund failed when the bank returns it, and ignores a refund that is not ours", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_r",
      product: "gold",
      status: "auto_refunded",
      sessionId: "cs_1",
      refundId: "re_1",
    });
    const svc = makeService(stubStripe().client, { t: BASE_MS });
    const name = CIRE_METRICS.upgradePurchaseSettled;
    const before = await counterValue(name, { tier: "gold", outcome: "refund_failed" });

    const other = await captureLogs(async () => {
      expect(await run(db, svc.refundFailed({ purchaseId: "upg_r", refundId: "re_other" }))).toBe(
        "ignored",
      );
    });
    expect(other).toContain("upgrade refund failed at the bank");
    expect(await run(db, svc.refundFailed({ purchaseId: "upg_nope", refundId: "re_1" }))).toBe(
      "ignored",
    );
    expect(purchases(db)[0]?.status).toBe("auto_refunded");

    const logs = await captureLogs(async () => {
      expect(await run(db, svc.refundFailed({ purchaseId: "upg_r", refundId: "re_1" }))).toBe(
        "recorded",
      );
    });
    expect(logs).toContain("upgrade refund failed at the bank");
    expect(purchases(db)[0]).toMatchObject({ status: "refund_failed", refund_id: "re_1" });
    expect(await counterValue(name, { tier: "gold", outcome: "refund_failed" })).toBe(before + 1);

    const unmapped = await counterValue(name, { tier: "unmapped", outcome: "refund_failed" });
    const again = await captureLogs(async () => {
      expect(await run(db, svc.refundFailed({ purchaseId: "upg_r", refundId: "re_1" }))).toBe(
        "ignored",
      );
    });
    expect(again).not.toContain("upgrade refund failed at the bank");
    expect(await counterValue(name, { tier: "unmapped", outcome: "refund_failed" })).toBe(unmapped);
  });

  it("records a bank's failure of a refund cire has not recorded yet, and keeps it", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_r",
      product: "gold",
      status: "refunding",
      sessionId: "cs_1",
      paymentIntentId: "pi_1",
    });
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS + 24 * 60 * 60 * 1000 });

    await captureLogs(async () => {
      expect(await run(db, svc.refundFailed({ purchaseId: "upg_r", refundId: "re_9" }))).toBe(
        "recorded",
      );
    });
    expect(purchases(db)[0]).toMatchObject({ status: "refund_failed", refund_id: "re_9" });

    await captureLogs(() => run(db, svc.reconcile()));
    expect(purchases(db)[0]).toMatchObject({ status: "refund_failed", refund_id: "re_9" });
  });

  it("raises the alarm for a bank's failure of a refund it never recorded", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_h", product: "gold", status: "refund_failed", sessionId: "cs_1" });
    const svc = makeService(stubStripe().client, { t: BASE_MS });
    const name = CIRE_METRICS.upgradePurchaseSettled;
    const before = await counterValue(name, { tier: "unmapped", outcome: "refund_failed" });

    const logs = await captureLogs(async () => {
      expect(await run(db, svc.refundFailed({ purchaseId: "upg_h", refundId: "re_9" }))).toBe(
        "ignored",
      );
    });
    expect(logs).toContain("upgrade refund failed at the bank");
    expect(await counterValue(name, { tier: "unmapped", outcome: "refund_failed" })).toBe(
      before + 1,
    );
  });

  it("leaves the purchase row alone when the record says otherwise", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_p",
      product: "gold",
      status: "auto_refunded",
      sessionId: "cs_1",
      paymentIntentId: "pi_1",
      refundId: "re_1",
    });
    seedPurchase(db, {
      id: "upg_q",
      product: "gold",
      status: "refunding",
      sessionId: "cs_2",
      paymentIntentId: "pi_2",
    });
    db.$client.exec(
      "UPDATE platform_refunds SET status = 'refunded' WHERE purchase_id = 'upg_p';" +
        " UPDATE platform_refunds SET status = 'refund_failed', refund_id = 're_other' WHERE purchase_id = 'upg_q';",
    );
    const svc = makeService(stubStripe().client, { t: BASE_MS });

    await captureLogs(async () => {
      expect(await run(db, svc.refundFailed({ purchaseId: "upg_p", refundId: "re_1" }))).toBe(
        "ignored",
      );
      expect(await run(db, svc.refundFailed({ purchaseId: "upg_q", refundId: "re_1" }))).toBe(
        "ignored",
      );
    });
    expect(purchases(db)).toMatchObject([
      { id: "upg_p", status: "auto_refunded", refund_id: "re_1" },
      { id: "upg_q", status: "refunding", refund_id: null },
    ]);
  });

  it("logs and counts a failed refund of ours that matches no purchase it still holds", async () => {
    const db = createDb();
    seedWedding(db);
    const svc = makeService(stubStripe().client, { t: BASE_MS });
    const name = CIRE_METRICS.upgradePurchaseSettled;
    const before = await counterValue(name, { tier: "unmapped", outcome: "refund_failed" });

    const logs = await captureLogs(async () => {
      expect(await run(db, svc.refundFailed({ purchaseId: "upg_purged", refundId: "re_9" }))).toBe(
        "ignored",
      );
    });
    expect(logs).toContain("upgrade refund failed at the bank");
    expect(logs).toContain("re_9");
    expect(await counterValue(name, { tier: "unmapped", outcome: "refund_failed" })).toBe(
      before + 1,
    );
  });
});

describe("reconcile", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const paidSession = (paymentIntentId = "pi_1"): PlatformSessionState => ({
    status: "complete",
    payment: { paid: true, amountMinor: 4900, currency: "aud", paymentIntentId, refunded: false },
  });

  it("grants a paid session whose webhook never landed", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_s", product: "gold", sessionId: "cs_1", price: GOLD_PRICE });
    const stripe = stubStripe();
    stripe.probe = paidSession();
    const svc = makeService(stripe.client, { t: BASE_MS + DAY + 1000 });

    expect(await run(db, svc.reconcile())).toEqual({ read: 1, failed: 0 });
    expect(stripe.probed).toEqual(["cs_1"]);
    expect(stripe.probedWithPayment).toEqual([true]);
    expect(tierRow(db)).toMatchObject({ tier: "gold", tier_granted_by: "stripe:upg_s" });
    expect(purchases(db)[0]?.status).toBe("succeeded");
    expect(sales(db)).toHaveLength(1);
  });

  it("refunds a paid session whose webhook never landed, when it cannot grant", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_s", product: "gold", sessionId: "cs_1", price: GOLD_PRICE });
    db.$client.exec("UPDATE weddings SET deleted_at = unixepoch() WHERE id = 'wed_test'");
    const stripe = stubStripe();
    stripe.probe = paidSession();
    const svc = makeService(stripe.client, { t: BASE_MS + DAY + 1000 });

    expect(await run(db, svc.reconcile())).toEqual({ read: 1, failed: 0 });
    expect(purchases(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_1" });
    expect(stripe.refunds).toEqual([
      { paymentIntentId: "pi_1", idempotencyKey: "cire-upgrade-refund-upg_s", purchaseId: "upg_s" },
    ]);
  });

  it("closes a pending row whose session expired unpaid", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_s", product: "gold", sessionId: "cs_1", price: GOLD_PRICE });
    const stripe = stubStripe();
    stripe.probe = { status: "expired", stripeStatus: "expired" };
    const svc = makeService(stripe.client, { t: BASE_MS + DAY + 1000 });

    expect(await run(db, svc.reconcile())).toEqual({ read: 1, failed: 0 });
    expect(purchases(db)[0]?.status).toBe("expired");
    expect(tierRow(db).tier).toBe("ivory");
    expect(stripe.refunds).toEqual([]);
  });

  it("closes nothing on a session Stripe did not itself call expired, and moves it to the back", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_s", product: "gold", sessionId: "cs_1", price: GOLD_PRICE });
    const stripe = stubStripe();
    stripe.probe = { status: "expired", stripeStatus: "something_new" };
    const svc = makeService(stripe.client, { t: BASE_MS + DAY + 5000 });

    expect(await run(db, svc.reconcile())).toEqual({ read: 1, failed: 1 });
    expect(purchases(db)[0]).toMatchObject({
      status: "pending",
      updated_at: secondsAt(BASE_MS + DAY + 5000),
    });
  });

  it("moves a session that completed unpaid to the back rather than stalling on it", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_s", product: "gold", sessionId: "cs_1", price: GOLD_PRICE });
    const stripe = stubStripe();
    stripe.probe = {
      status: "complete",
      payment: {
        paid: false,
        amountMinor: null,
        currency: null,
        paymentIntentId: null,
        refunded: false,
      },
    };
    const svc = makeService(stripe.client, { t: BASE_MS + DAY + 5000 });

    expect(await run(db, svc.reconcile())).toEqual({ read: 1, failed: 1 });
    expect(purchases(db)[0]).toMatchObject({
      status: "pending",
      updated_at: secondsAt(BASE_MS + DAY + 5000),
    });
    expect(tierRow(db).tier).toBe("ivory");
  });

  it("records a payment a person already refunded, and grants nothing", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_s", product: "gold", sessionId: "cs_1", price: GOLD_PRICE });
    const stripe = stubStripe();
    stripe.probe = {
      status: "complete",
      payment: {
        paid: true,
        amountMinor: 4900,
        currency: "aud",
        paymentIntentId: "pi_1",
        refunded: true,
      },
    };
    const svc = makeService(stripe.client, { t: BASE_MS + DAY + 1000 });

    expect(await run(db, svc.reconcile())).toEqual({ read: 1, failed: 0 });
    expect(purchases(db)[0]).toMatchObject({ status: "refunded", payment_intent_id: "pi_1" });
    expect(tierRow(db).tier).toBe("ivory");
    expect(sales(db)).toEqual([]);
    expect(stripe.refunds).toEqual([]);
  });

  it("gives a refund up to a person once it has failed for too long", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_r",
      product: "gold",
      status: "refunding",
      sessionId: "cs_1",
      paymentIntentId: "pi_1",
    });
    const stripe = stubStripe();
    stripe.refund = { status: 400, code: "balance_insufficient" };
    const svc = makeService(stripe.client, { t: BASE_MS + REFUND_GIVE_UP_MS + 1000 });

    const logs = await captureLogs(async () => {
      expect(await run(db, svc.reconcile())).toEqual({ read: 1, failed: 0 });
    });
    expect(logs).toContain("upgrade refund given up");
    expect(purchases(db)[0]).toMatchObject({ status: "refund_failed", refund_id: null });
    expect(await run(db, svc.reconcile())).toEqual({ read: 0, failed: 0 });
  });

  it("never gives up a refund that may exist at Stripe", async () => {
    for (const refusal of [
      { status: 409, code: "idempotency_key_in_use" },
      { reason: "unreachable" },
      { reason: "timeout" },
    ]) {
      const db = createDb();
      seedWedding(db);
      seedPurchase(db, {
        id: "upg_r",
        product: "gold",
        status: "refunding",
        sessionId: "cs_1",
        paymentIntentId: "pi_1",
      });
      const stripe = stubStripe();
      stripe.refund = refusal;
      const svc = makeService(stripe.client, { t: BASE_MS + REFUND_GIVE_UP_MS + 1000 });

      await captureLogs(() => run(db, svc.reconcile()));
      expect(purchases(db)[0]?.status, JSON.stringify(refusal)).toBe("refunding");
    }
  });

  it("records a refund Stripe accepted after it was handed to a person", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_r",
      product: "gold",
      status: "refunding",
      sessionId: "cs_1",
      paymentIntentId: "pi_1",
    });
    const stripe = stubStripe();
    stripe.onRefund = () => {
      db.$client.exec(
        "UPDATE wedding_upgrade_purchases SET status = 'refund_failed' WHERE id = 'upg_r';" +
          " UPDATE platform_refunds SET status = 'refund_failed' WHERE purchase_id = 'upg_r';",
      );
    };
    const svc = makeService(stripe.client, { t: BASE_MS });

    expect(
      await run(
        db,
        svc.settlePurchase({
          purchaseId: "upg_r",
          checkoutSessionId: "cs_1",
          paid: true,
          paidAmountMinor: 4900,
          paidCurrency: "aud",
          paymentIntentId: "pi_1",
        }),
      ),
    ).toBe("auto_refunded");
    expect(purchases(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_1" });
    expect(refundRecords(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_1" });
    expect(notices).toHaveLength(1);
  });

  it("hands nothing to a person that another delivery refunded just before", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_r",
      product: "gold",
      status: "refunding",
      sessionId: "cs_1",
      paymentIntentId: "pi_1",
    });
    const stripe = stubStripe();
    stripe.refund = { status: 400, code: "balance_insufficient" };
    const svc = makeService(stripe.client, { t: BASE_MS + REFUND_GIVE_UP_MS + 1000 });
    beforeStatement(db, /^update "platform_refunds" set "status" = \?/, () => {
      db.$client.exec(
        "UPDATE wedding_upgrade_purchases SET status = 'auto_refunded', refund_id = 're_other' WHERE id = 'upg_r'; UPDATE platform_refunds SET status = 'auto_refunded', refund_id = 're_other' WHERE purchase_id = 'upg_r'",
      );
    });

    const logs = await captureLogs(() => run(db, svc.reconcile()));
    expect(logs).not.toContain("upgrade refund given up");
    expect(purchases(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_other" });
  });

  it("never marks refunded a purchase granted just before its write", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_s", product: "gold", sessionId: "cs_1", price: GOLD_PRICE });
    const stripe = stubStripe();
    stripe.probe = {
      status: "complete",
      payment: {
        paid: true,
        amountMinor: 4900,
        currency: "aud",
        paymentIntentId: "pi_1",
        refunded: true,
      },
    };
    const svc = makeService(stripe.client, { t: BASE_MS + DAY + 1000 });
    beforeStatement(db, /^update "wedding_upgrade_purchases" set "status" = \?/, () => {
      db.$client.exec(
        "UPDATE wedding_upgrade_purchases SET status = 'succeeded' WHERE id = 'upg_s'",
      );
    });

    await run(db, svc.reconcile());
    expect(purchases(db)[0]?.status).toBe("succeeded");
  });

  it("retries a refund Stripe refused, and lands it", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_r",
      product: "gold",
      status: "refunding",
      sessionId: "cs_1",
      paymentIntentId: "pi_1",
    });
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS + DAY });

    expect(await run(db, svc.reconcile())).toEqual({ read: 1, failed: 0 });
    expect(stripe.probed).toEqual([]);
    expect(purchases(db)[0]).toMatchObject({ status: "auto_refunded", refund_id: "re_1" });
    expect(notices).toHaveLength(1);
  });

  it("asks nothing about a checkout still inside its session's lifetime, or a row that is done", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_open", product: "gold", sessionId: "cs_1", price: GOLD_PRICE });
    seedPurchase(db, {
      id: "upg_done",
      product: "gold",
      status: "succeeded",
      sessionId: "cs_2",
      createdMs: BASE_MS - 2 * DAY,
    });
    seedPurchase(db, {
      id: "upg_bare",
      product: "gold",
      status: "failed",
      createdMs: BASE_MS - 2 * DAY,
    });
    const stripe = stubStripe();
    stripe.probe = paidSession();
    const svc = makeService(stripe.client, { t: BASE_MS + DAY - 1000 });

    expect(await run(db, svc.reconcile())).toEqual({ read: 0, failed: 0 });
    expect(stripe.probed).toEqual([]);
    expect(purchases(db).find((r) => r.id === "upg_open")?.status).toBe("pending");
  });

  it("reads at most its cap a run, and moves a row that failed to the back", async () => {
    const db = createDb();
    seedWedding(db);
    for (let i = 0; i < RECONCILE_PER_RUN + 1; i += 1) {
      seedPurchase(db, {
        id: `upg_${i}`,
        product: "gold",
        status: "refunding",
        sessionId: `cs_${i}`,
        paymentIntentId: `pi_${i}`,
        createdMs: BASE_MS + i * 1000,
      });
    }
    const stripe = stubStripe();
    stripe.refund = { status: 400, code: "balance_insufficient" };
    const clock = { t: BASE_MS + DAY };
    const svc = makeService(stripe.client, clock);

    const logs = await captureLogs(async () => {
      expect(await run(db, svc.reconcile())).toEqual({
        read: RECONCILE_PER_RUN,
        failed: RECONCILE_PER_RUN,
      });
    });
    expect(logs).toContain("balance_insufficient");
    expect(stripe.refunds.map((r) => r.purchaseId)).toEqual(
      Array.from({ length: RECONCILE_PER_RUN }, (_, i) => `upg_${i}`),
    );

    stripe.refunds.length = 0;
    clock.t += DAY;
    await captureLogs(() => run(db, svc.reconcile()));
    expect(stripe.refunds[0]?.purchaseId).toBe(`upg_${RECONCILE_PER_RUN}`);
  });

  it("counts a refund another delivery is still making as not done", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_r",
      product: "gold",
      status: "refunding",
      sessionId: "cs_1",
      paymentIntentId: "pi_1",
    });
    const stripe = stubStripe();
    stripe.refund = { status: 409, code: "idempotency_key_in_use" };
    const svc = makeService(stripe.client, { t: BASE_MS + DAY });

    await captureLogs(async () => {
      expect(await run(db, svc.reconcile())).toEqual({ read: 1, failed: 1 });
    });
    expect(purchases(db)[0]?.status).toBe("refunding");
  });

  it("goes on to the next row when one row's step dies", async () => {
    const db = createDb();
    seedWedding(db);
    for (const [i, id] of ["upg_a", "upg_b"].entries()) {
      seedPurchase(db, {
        id,
        product: "gold",
        status: "refunding",
        sessionId: `cs_${i}`,
        paymentIntentId: `pi_${i}`,
        createdMs: BASE_MS + i * 1000,
      });
    }
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS + DAY });
    beforeStatement(db, /^update "wedding_upgrade_purchases" set "status" = \?/, () => {
      throw new Error("D1_ERROR: storage unavailable");
    });

    const logs = await captureLogs(async () => {
      expect(await run(db, svc.reconcile())).toEqual({ read: 2, failed: 1 });
    });
    expect(logs).toContain("upgrade reconcile step failed");
    expect(purchases(db).map((r) => [r.id, r.status])).toEqual([
      ["upg_a", "refunding"],
      ["upg_b", "auto_refunded"],
    ]);
  });

  it("reads a pending row from the moment its session's day is over, and asks again until the give-up day", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_s", product: "gold", sessionId: "cs_1", price: GOLD_PRICE });
    seedPurchase(db, {
      id: "upg_r",
      product: "gold",
      status: "refunding",
      sessionId: "cs_2",
      paymentIntentId: "pi_2",
    });
    const stripe = stubStripe();
    stripe.probe = { status: "expired", stripeStatus: "expired" };
    stripe.refund = { status: 400, code: "balance_insufficient" };

    const atDay = makeService(stripe.client, { t: BASE_MS + DAY });
    await captureLogs(() => run(db, atDay.reconcile()));
    expect(stripe.probed).toEqual(["cs_1"]);
    expect(purchases(db).find((r) => r.id === "upg_r")?.status).toBe("refunding");

    const atGiveUp = makeService(stripe.client, { t: BASE_MS + REFUND_GIVE_UP_MS });
    const logs = await captureLogs(() => run(db, atGiveUp.reconcile()));
    expect(logs).toContain("upgrade refund given up");
    expect(purchases(db).find((r) => r.id === "upg_r")?.status).toBe("refund_failed");
  });

  it("works one queue, oldest first, across refunds and stale checkouts, never past its cap", async () => {
    const db = createDb();
    seedWedding(db);
    for (let i = 0; i < RECONCILE_PER_RUN - 1; i += 1) {
      seedPurchase(db, {
        id: `upg_r${i}`,
        product: "gold",
        status: "refunding",
        sessionId: `cs_r${i}`,
        paymentIntentId: `pi_r${i}`,
      });
    }
    seedWedding(db, "wed_b");
    seedWedding(db, "wed_c");
    for (const [i, weddingId] of (["wed_b", "wed_c"] as const).entries()) {
      seedPurchase(db, {
        id: `upg_s${i}`,
        weddingId,
        product: "gold",
        sessionId: `cs_s${i}`,
        price: GOLD_PRICE,
        createdMs: BASE_MS + i * 1000,
      });
    }
    const stripe = stubStripe();
    stripe.refund = { status: 400, code: "balance_insufficient" };
    stripe.probe = { status: "open", id: "cs", url: "https://pay.test/cs" };
    const clock = { t: BASE_MS + DAY + 5000 };
    const svc = makeService(stripe.client, clock);

    await captureLogs(() => run(db, svc.reconcile()));
    expect(stripe.refunds).toHaveLength(RECONCILE_PER_RUN - 1);
    expect(stripe.probed).toEqual(["cs_s0"]);

    clock.t += DAY;
    stripe.refund = "ok";
    await run(db, svc.reconcile());
    expect(stripe.probed).toEqual(["cs_s0", "cs_s1"]);
  });

  it("still reaches a paid stale checkout while refunds keep failing", async () => {
    const db = createDb();
    seedWedding(db);
    for (const i of [0, 1]) {
      seedPurchase(db, {
        id: `upg_r${i}`,
        product: "gold",
        status: "refunding",
        sessionId: `cs_r${i}`,
        paymentIntentId: `pi_r${i}`,
        createdMs: BASE_MS - 1000 + i,
      });
    }
    seedWedding(db, "wed_b");
    seedPurchase(db, {
      id: "upg_s",
      weddingId: "wed_b",
      product: "gold",
      sessionId: "cs_s",
      price: GOLD_PRICE,
    });
    const stripe = stubStripe();
    stripe.refund = { status: 400, code: "balance_insufficient" };
    stripe.probe = {
      status: "complete",
      payment: {
        paid: true,
        amountMinor: 4900,
        currency: "aud",
        paymentIntentId: "pi_s",
        refunded: false,
      },
    };
    const clock = { t: BASE_MS + DAY + 5000 };
    const svc = makeService(stripe.client, clock);

    await captureLogs(() => run(db, svc.reconcile()));
    expect(stripe.probed).toEqual([]);
    clock.t += DAY;
    await captureLogs(() => run(db, svc.reconcile()));
    expect(stripe.probed).toEqual(["cs_s"]);
    expect(purchases(db).find((r) => r.id === "upg_s")?.status).toBe("succeeded");
  });

  it("gives up on a notice that never answers, keeping the refund", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_r",
      product: "gold",
      status: "refunding",
      sessionId: "cs_1",
      paymentIntentId: "pi_1",
    });
    const stripe = stubStripe();
    const svc = createUpgradeService({
      stripe: stripe.client,
      catalogue: createUpgradeCatalogue({ stripe: stripe.client, prices: PRICES }),
      now: () => BASE_MS + DAY,
      notifyRefund: () => Effect.never,
    });
    const settled = await run(
      db,
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(svc.reconcile());
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        yield* TestClock.adjust(NOTICE_TIMEOUT);
        return yield* TestClock.withLive(Fiber.join(fiber).pipe(Effect.timeoutOption("1 second")));
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(Option.isSome(settled)).toBe(true);
    const record = refundRecords(db)[0];
    expect(record?.status).toBe("auto_refunded");
    expect(record?.owners_notified_at).toBeNull();
  });

  it("records the owners as told only when the notice went out", async () => {
    for (const mail of ["sent", "not_sent", "unknown"] as const) {
      const db = createDb();
      seedWedding(db);
      seedPurchase(db, {
        id: "upg_r",
        product: "gold",
        status: "refunding",
        sessionId: "cs_1",
        paymentIntentId: "pi_1",
      });
      const stripe = stubStripe();
      const svc = createUpgradeService({
        stripe: stripe.client,
        catalogue: createUpgradeCatalogue({ stripe: stripe.client, prices: PRICES }),
        now: () => BASE_MS + DAY,
        notifyRefund: () => Effect.succeed(mail),
      });
      await run(db, svc.reconcile());
      const record = refundRecords(db)[0];
      expect(record?.status, mail).toBe("auto_refunded");
      expect(record?.owners_notified_at === null, mail).toBe(mail !== "sent");
    }
  });

  it("moves a purchase row only into the state its record holds", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, {
      id: "upg_r",
      product: "gold",
      status: "refunding",
      sessionId: "cs_1",
      paymentIntentId: "pi_1",
    });
    const stripe = stubStripe();
    stripe.onRefund = () => {
      db.$client.exec(
        "UPDATE platform_refunds SET status = 'refunded' WHERE purchase_id = 'upg_r';" +
          " UPDATE wedding_upgrade_purchases SET status = 'refund_failed' WHERE id = 'upg_r';",
      );
    };
    const svc = makeService(stripe.client, { t: BASE_MS + DAY });

    await run(db, svc.reconcile());
    expect(purchases(db)[0]).toMatchObject({ status: "refund_failed", refund_id: null });
    expect(refundRecords(db)[0]?.status).toBe("refunded");
    expect(notices).toEqual([]);
  });

  it("leaves a row whose session it could not ask about, and moves it to the back", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_s", product: "gold", sessionId: "cs_1", price: GOLD_PRICE });
    const stripe = stubStripe();
    stripe.probe = "error";
    const svc = makeService(stripe.client, { t: BASE_MS + DAY + 5000 });

    const logs = await captureLogs(async () => {
      expect(await run(db, svc.reconcile())).toEqual({ read: 1, failed: 1 });
    });
    expect(logs).toContain("upgrade session probe failed");
    expect(purchases(db)[0]).toMatchObject({
      status: "pending",
      updated_at: secondsAt(BASE_MS + DAY + 5000),
    });
  });
});

describe("reportRefundsWaiting", () => {
  const HOLDERS = { upg_platform: "stripe_platform", upg_worker: "billing_worker" } as const;

  it("counts the refunds given up by either holder of the payment, and no other", async () => {
    const db = createDb();
    for (const [id, shape] of Object.entries(HOLDERS)) {
      seedRefund(db, { id, product: "gold", status: "refund_failed" });
      db.$client
        .query("UPDATE platform_refunds SET billing_shape = ? WHERE purchase_id = ?")
        .run(shape, id);
    }
    for (const status of ["refunding", "auto_refunded", "refunded"]) {
      seedRefund(db, { id: `upg_${status}`, product: "gold", status });
    }
    const logs = await captureLogs(() => run(db, reportRefundsWaiting));
    expect(logs).toContain("upgrade refunds waiting for a person");
    expect(logs).toContain('"count":2');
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

describe("a purchase the billing Worker holds", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const held = (db: Db, row: Parameters<typeof seedPurchase>[1]) => {
    seedPurchase(db, row);
    for (const [table, column] of [
      ["wedding_upgrade_purchases", "id"],
      ["platform_refunds", "purchase_id"],
    ]) {
      db.$client
        .query(`UPDATE ${table} SET billing_shape = 'billing_worker' WHERE ${column} = ?`)
        .run(row.id);
    }
  };
  const records = (db: Db) => [purchases(db), refundRecords(db), sales(db), tierRow(db)];
  const PAID = {
    checkoutSessionId: "cs_1",
    paid: true,
    paidAmountMinor: 4900,
    paidCurrency: "aud",
    paymentIntentId: "pi_1",
  };

  it("is never read, asked about at Stripe or moved by the daily reconciliation", async () => {
    const db = createDb();
    seedWedding(db);
    seedWedding(db, "wed_2");
    held(db, { id: "upg_stale", product: "gold", sessionId: "cs_1" });
    held(db, {
      id: "upg_refunding",
      product: "gold",
      status: "refunding",
      sessionId: "cs_2",
      paymentIntentId: "pi_2",
      weddingId: "wed_2",
    });
    const before = records(db);
    const stripe = stubStripe();
    stripe.probe = { status: "expired", stripeStatus: "expired" };
    const svc = makeService(stripe.client, { t: BASE_MS + REFUND_GIVE_UP_MS + DAY });

    expect(await run(db, svc.reconcile())).toEqual({ read: 0, failed: 0 });
    expect([stripe.probed, stripe.refunds]).toEqual([[], []]);
    expect(records(db)).toEqual(before);
  });

  it.each(["pending", "refunding"])(
    "is neither granted nor refunded by a payment on Cire's own account while %s",
    async (status) => {
      const db = createDb();
      seedWedding(db);
      held(db, { id: "upg_1", product: "gold", status, sessionId: "cs_1" });
      const before = records(db);
      const stripe = stubStripe();
      const svc = makeService(stripe.client, { t: BASE_MS });

      await captureLogs(async () => {
        expect(await run(db, svc.settlePurchase({ purchaseId: "upg_1", ...PAID }))).toBe("unknown");
      });
      expect(stripe.refunds).toEqual([]);
      expect(records(db)).toEqual(before);
    },
  );

  it("is not closed by Cire's webhook, nor its refund marked failed by one", async () => {
    const db = createDb();
    seedWedding(db);
    seedWedding(db, "wed_2");
    held(db, { id: "upg_1", product: "gold", sessionId: "cs_1" });
    held(db, {
      id: "upg_2",
      product: "gold",
      status: "refunding",
      sessionId: "cs_2",
      weddingId: "wed_2",
    });
    const before = records(db);
    const svc = makeService(stubStripe().client, { t: BASE_MS });

    expect(
      await run(
        db,
        svc.failPurchase({ purchaseId: "upg_1", checkoutSessionId: "cs_1", status: "expired" }),
      ),
    ).toBe("ignored");
    await captureLogs(async () => {
      expect(await run(db, svc.refundFailed({ purchaseId: "upg_2", refundId: "re_1" }))).toBe(
        "ignored",
      );
    });
    expect(records(db)).toEqual(before);
  });

  it("is not closed by a new purchase, which waits on it however old it is", async () => {
    const db = createDb();
    seedWedding(db);
    held(db, { id: "upg_1", product: "gold", sessionId: null });
    const before = records(db);
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS + STALE_PENDING_MS });

    expect(await conflictOf(db, svc.startPurchase(START))).toBe("processing");
    expect(stripe.created).toEqual([]);
    expect(records(db)).toEqual(before);
  });
});

describe("failPurchase", () => {
  it("closes a pending row and ignores anything else", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS });
    const started = await run(db, svc.startPurchase(START));

    const name = CIRE_METRICS.upgradePurchaseSettled;
    const before = await counterValue(name, { tier: "gold", outcome: "expired" });
    expect(
      await run(
        db,
        svc.failPurchase({
          purchaseId: started.purchaseId,
          checkoutSessionId: "cs_1",
          status: "expired",
        }),
      ),
    ).toBe("closed");
    expect(purchases(db)[0]?.status).toBe("expired");
    expect(await counterValue(name, { tier: "gold", outcome: "expired" })).toBe(before + 1);

    expect(
      await run(
        db,
        svc.failPurchase({
          purchaseId: started.purchaseId,
          checkoutSessionId: "cs_1",
          status: "failed",
        }),
      ),
    ).toBe("ignored");
    expect(purchases(db)[0]?.status).toBe("expired");
  });

  it("cannot un-settle a purchase somebody actually paid for", async () => {
    const db = createDb();
    seedWedding(db);
    const stripe = stubStripe();
    const svc = makeService(stripe.client, { t: BASE_MS });
    const started = await run(db, svc.startPurchase(START));
    await run(
      db,
      svc.settlePurchase({
        purchaseId: started.purchaseId,
        checkoutSessionId: "cs_1",
        paid: true,
        paidAmountMinor: 4900,
        paidCurrency: "aud",
        paymentIntentId: "pi_1",
      }),
    );

    expect(
      await run(
        db,
        svc.failPurchase({
          purchaseId: started.purchaseId,
          checkoutSessionId: "cs_1",
          status: "expired",
        }),
      ),
    ).toBe("ignored");
    expect(purchases(db)[0]?.status).toBe("succeeded");
    expect(tierRow(db).tier).toBe("gold");
  });
});

describe("purchaseStatus", () => {
  it("is scoped to the wedding, so another wedding's id is simply not found", async () => {
    const db = createDb();
    seedWedding(db);
    seedWedding(db, "wed_other");
    const svc = makeService(stubStripe().client, { t: BASE_MS });
    const started = await run(db, svc.startPurchase(START));

    expect(await run(db, svc.purchaseStatus("wed_test", started.purchaseId))).toEqual({
      status: "pending",
      tier: "gold",
    });
    expect(await run(db, svc.purchaseStatus("wed_other", started.purchaseId))).toBeNull();
  });

  it("names the tier a legacy purchase bought", async () => {
    const db = createDb();
    seedWedding(db);
    seedPurchase(db, { id: "upg_v", product: "vendors", fromTier: null, status: "succeeded" });
    const svc = makeService(stubStripe().client, { t: BASE_MS });
    expect(await run(db, svc.purchaseStatus("wed_test", "upg_v"))).toEqual({
      status: "succeeded",
      tier: "crimson",
    });
  });
});
