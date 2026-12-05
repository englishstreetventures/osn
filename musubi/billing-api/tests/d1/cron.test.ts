import { describe, expect, it } from "bun:test";

import { createD1Db } from "@shared/db-utils";

import { billingWebhookEvents } from "../../src/db/schema";
import worker, { type Env } from "../../src/index";
import { d1Database } from "../support/d1";

/**
 * The Worker's `scheduled` handler on real D1 semantics: the run takes "now"
 * from the controller's `scheduledTime`, and prunes the webhook claims older
 * than 30 days before it.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Far from the clock, so a run that read the clock in its place would prune both claims. */
const SCHEDULED = Date.parse("2025-06-01T04:00:00.000Z");

const { boot } = d1Database();

describe("scheduled on D1", () => {
  it("prunes the webhook claims received more than 30 days before the scheduled time", async () => {
    const d1 = await boot();
    const db = createD1Db(d1);
    await db.insert(billingWebhookEvents).values([
      {
        eventId: "evt_31_days",
        type: "invoice.paid",
        outcome: "processed",
        receivedAt: new Date(SCHEDULED - 31 * DAY_MS),
      },
      {
        eventId: "evt_29_days",
        type: "invoice.paid",
        outcome: "processed",
        receivedAt: new Date(SCHEDULED - 29 * DAY_MS),
      },
    ]);
    const env: Env = {
      DB: d1,
      BILLING_STRIPE_SECRET_KEY: "sk_test_billing_api",
      STRIPE_BILLING_WEBHOOK_SECRET: "whsec_billing_api_test",
      BILLING_RETURN_ORIGINS: "https://vendor.cire.example.test",
      BILLING_CHECKOUT_ENABLED: "false",
    };

    await worker.scheduled({ scheduledTime: SCHEDULED } as ScheduledController, env, {});

    const left = await db
      .select({ eventId: billingWebhookEvents.eventId })
      .from(billingWebhookEvents);
    expect(left).toEqual([{ eventId: "evt_29_days" }]);
  });
});
