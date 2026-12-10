import { beforeEach, describe, expect, it } from "bun:test";

import { d1Database } from "../../support/d1";

const { boot, empty } = d1Database();

beforeEach(empty);

const insertEvent = async (outcome: string) =>
  (await boot())
    .prepare(
      "INSERT INTO billing_webhook_events (event_id, type, outcome, received_at) VALUES (?, ?, ?, ?)",
    )
    .bind(`evt_${outcome}`, "customer.subscription.updated", outcome, 1)
    .run();

const insertGrant = async (source: string) => {
  const d1 = await boot();
  await d1
    .prepare(
      "INSERT OR IGNORE INTO billing_customers (id, customer_ref, created_at) VALUES ('bcus_1', 'ref_1', 1)",
    )
    .run();
  return d1
    .prepare(
      "INSERT INTO billing_grants (customer_ref, feature_id, source, granted_by, created_at) VALUES ('ref_1', ?, ?, 'ops', 1)",
    )
    .bind(`feature_${source}`, source)
    .run();
};

describe("billing_webhook_events.outcome", () => {
  it.each(["processing", "processed", "ignored"])("holds %s", async (outcome) => {
    expect((await insertEvent(outcome)).success).toBe(true);
  });

  it("refuses an outcome outside the set", async () => {
    await expect(insertEvent("done")).rejects.toThrow(/CHECK constraint failed/);
  });
});

describe("billing_grants.source", () => {
  it("holds comp", async () => {
    expect((await insertGrant("comp")).success).toBe(true);
  });

  it("refuses a source outside the set", async () => {
    await expect(insertGrant("trial")).rejects.toThrow(/CHECK constraint failed/);
  });
});

describe("billing_subscriptions.status", () => {
  it("holds a status Stripe adds later, which the package denies access on", async () => {
    const d1 = await boot();
    await d1
      .prepare(
        "INSERT INTO billing_customers (id, customer_ref, created_at) VALUES ('bcus_1', 'ref_1', 1)",
      )
      .run();
    const inserted = await d1
      .prepare(
        "INSERT INTO billing_subscriptions (provider_subscription_id, customer_ref, provider_price_id, status, currency, fetch_started_at) VALUES ('sub_1', 'ref_1', 'price_1', 'a_status_from_tomorrow', 'AUD', 1)",
      )
      .run();
    expect(inserted.success).toBe(true);
  });
});

const insertPurchase = async (id: string, reference: string, status: string) =>
  (await boot())
    .prepare(
      "INSERT INTO billing_purchases (id, consumer, reference, product_id, currency, price_id, return_hash, automatic_tax, status, expires_at, status_changed_at, created_at) VALUES (?, 'cire', ?, 'wedding_gold', 'AUD', 'price_gold', 'hash', 1, ?, 1, 1, 1)",
    )
    .bind(id, reference, status)
    .run();

describe("billing_purchases", () => {
  it("holds a purchase in each status the package writes", async () => {
    for (const [index, status] of ["open", "paid", "refunding", "refunded_by_person"].entries()) {
      expect((await insertPurchase(`bpur_${index}`, `upg_${index}`, status)).success).toBe(true);
    }
  });

  it("refuses a status outside the set", async () => {
    await expect(insertPurchase("bpur_1", "upg_1", "shipped")).rejects.toThrow(
      /CHECK constraint failed/,
    );
  });

  it("refuses a second purchase on one consumer's reference", async () => {
    await insertPurchase("bpur_1", "upg_1", "open");
    await expect(insertPurchase("bpur_2", "upg_1", "open")).rejects.toThrow(
      /UNIQUE constraint failed/,
    );
  });
});
