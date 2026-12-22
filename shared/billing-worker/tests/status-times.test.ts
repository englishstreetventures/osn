import { Temporal } from "@shared/temporal";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { customerRef } from "../src/refs";
import { status } from "../src/service";
import { harness, ISSUER } from "./support/harness";

const TRIAL = customerRef(ISSUER, "org_trial");
const GRANTED = customerRef(ISSUER, "org_granted");
const ms = (iso: string) => Temporal.Instant.from(iso).epochMilliseconds;

describe("status over the service binding", () => {
  it("sends every time as ISO text with milliseconds, in an answer that clones", async () => {
    const { db, deps } = await harness();
    for (const [id, ref] of [
      ["bcus_trial", TRIAL],
      ["bcus_granted", GRANTED],
    ]) {
      await db.run(
        sql`INSERT INTO billing_customers (id, customer_ref, created_at) VALUES (${id}, ${ref}, 0)`,
      );
    }
    await db.run(sql`INSERT INTO billing_subscriptions
      (provider_subscription_id, customer_ref, plan_id, provider_price_id, interval, status, currency,
       current_period_start, current_period_end, trial_end, past_due_since,
       paid_period_start, paid_period_end, fetch_started_at)
      VALUES ('sub_1', ${TRIAL}, 'vendor_pro_monthly', 'price_1', 'month', 'trialing', 'AUD',
       ${ms("2100-01-01T00:00:00.000Z")}, ${ms("2100-02-01T00:00:00.120Z")},
       ${ms("2100-02-01T06:07:08.009Z")}, ${ms("2100-01-20T10:00:00.500Z")},
       ${ms("2099-12-01T00:00:00.000Z")}, ${ms("2100-01-01T00:00:00.001Z")}, 0)`);
    await db.run(sql`INSERT INTO billing_grants
      (customer_ref, feature_id, source, granted_by, expires_at, created_at)
      VALUES (${GRANTED}, 'vendor_pro', 'comp', 'ops', ${ms("2101-03-04T00:00:00.000Z")}, 0)`);

    expect(structuredClone(await status(deps, TRIAL))).toEqual({
      ok: true,
      customerRef: TRIAL,
      subscriptions: [
        {
          subscriptionId: "sub_1",
          planId: "vendor_pro_monthly",
          group: "vendor",
          status: "trialing",
          interval: "month",
          currency: "AUD",
          currentPeriod: { start: "2100-01-01T00:00:00.000Z", end: "2100-02-01T00:00:00.120Z" },
          trialEnd: "2100-02-01T06:07:08.009Z",
          cancelAtPeriodEnd: false,
          pastDueSince: "2100-01-20T10:00:00.500Z",
          paidPeriod: {
            id: "sub_1:4099766400",
            start: "2099-12-01T00:00:00.000Z",
            end: "2100-01-01T00:00:00.001Z",
          },
          currentPeriodPaid: false,
        },
      ],
      grants: [],
      features: {
        vendor_pro: {
          allowed: true,
          reason: "trial",
          status: "trialing",
          until: "2100-02-03T06:07:08.009Z",
        },
      },
    });
    expect(structuredClone(await status(deps, GRANTED))).toEqual({
      ok: true,
      customerRef: GRANTED,
      subscriptions: [],
      grants: [
        {
          featureId: "vendor_pro",
          source: "comp",
          grantedBy: "ops",
          expiresAt: "2101-03-04T00:00:00.000Z",
        },
      ],
      features: {
        vendor_pro: {
          allowed: true,
          reason: "grant",
          status: null,
          until: "2101-03-04T00:00:00.000Z",
        },
      },
    });
  });
});
