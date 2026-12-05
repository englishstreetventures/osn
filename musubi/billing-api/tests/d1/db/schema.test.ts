import { beforeEach, describe, expect, it } from "bun:test";

import { d1Database } from "../../support/d1";

/**
 * The value sets D1 itself holds, on a database built from the migrations:
 * a raw write, a backfill or another storage adapter cannot store a webhook
 * outcome or a grant source the package does not know.
 */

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
