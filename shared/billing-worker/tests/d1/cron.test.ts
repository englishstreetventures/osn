import { describe, expect, it } from "bun:test";

import { createD1Db } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";

import { billingWebhookEvents } from "../../src/db/schema";
import { createBillingWorker, type Env } from "../../src/index";
import { TEST_CATALOGUE } from "../support/catalogue";
import { d1Database } from "../support/d1";

const worker = createBillingWorker(TEST_CATALOGUE).handler;

const DAY_MS = 24 * 60 * 60 * 1000;
const SCHEDULED = Temporal.Instant.from("2025-06-01T04:00:00.000Z").epochMilliseconds;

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
        receivedAt: Temporal.Instant.fromEpochMilliseconds(SCHEDULED - 31 * DAY_MS),
      },
      {
        eventId: "evt_29_days",
        type: "invoice.paid",
        outcome: "processed",
        receivedAt: Temporal.Instant.fromEpochMilliseconds(SCHEDULED - 29 * DAY_MS),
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
