import { beforeEach, describe, expect, it } from "bun:test";

import type { FeatureIdOf, PlanIdOf } from "@shared/billing";
import { createD1Db } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { createWorkerBilling } from "../../src/billing";
import { billingSubscriptions } from "../../src/db/schema";
import { customerRef } from "../../src/refs";
import { check, checkout, type ServiceDeps } from "../../src/service";
import { createWebhookApp } from "../../src/webhook";
import { TEST_CATALOGUE, TEST_PLANS } from "../support/catalogue";
import { d1Database } from "../support/d1";
import {
  eventBody,
  scriptedStripe,
  signedDelivery,
  subscriptionJson,
  WEBHOOK_SECRET,
} from "../support/stripe";

const RETURN_ORIGIN = "https://vendor.cire.example.test";
const REF = customerRef("https://id.musubi.example.test", "org_vendor");
const DAY_S = 24 * 60 * 60;

const { boot, empty } = d1Database();

beforeEach(empty);

async function worker() {
  const db = createD1Db(await boot());
  const stripe = scriptedStripe();
  const billing = createWorkerBilling(
    TEST_CATALOGUE,
    {
      db,
      secretKey: "sk_test_billing_api",
      webhookSecret: WEBHOOK_SECRET,
      returnOrigins: [RETURN_ORIGIN],
      portalConfiguration: undefined,
    },
    { fetchImpl: stripe.fetchImpl },
  );
  const deps: ServiceDeps<PlanIdOf<typeof TEST_PLANS>, FeatureIdOf<typeof TEST_PLANS>> = {
    billing,
    currencies: TEST_CATALOGUE.currencies,
    checkoutEnabled: true,
    purchases: null,
    purchaseEnabled: false,
    run: Effect.runPromise,
  };
  const app = createWebhookApp(billing, Effect.runPromise);
  return { db, stripe, deps, app };
}

async function subscribed(stripe: ReturnType<typeof scriptedStripe>, deps: ServiceDeps) {
  const opened = await checkout(deps, {
    ref: REF,
    plan: "vendor_pro_monthly",
    currency: "AUD",
    successUrl: `${RETURN_ORIGIN}/billing/done`,
    cancelUrl: `${RETURN_ORIGIN}/billing`,
  });
  expect(opened.ok).toBe(true);
  const [session] = stripe.callsTo("POST", "/v1/checkout/sessions");
  const customer = session?.form.customer ?? "";
  const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
  const periodEnd = now + 29 * DAY_S;
  stripe.subscriptions.set(
    "sub_vendor",
    subscriptionJson({ id: "sub_vendor", customer, periodStart: now - DAY_S, periodEnd }),
  );
  const body = eventBody({
    id: "evt_checkout_completed",
    type: "checkout.session.completed",
    object: {
      id: "cs_vendor",
      object: "checkout.session",
      mode: "subscription",
      status: "complete",
      customer,
      subscription: "sub_vendor",
    },
  });
  return { body, periodEnd };
}

describe("webhook on D1", () => {
  it("a signed delivery after checkout makes the subscription active, and check answers yes", async () => {
    const { stripe, deps, app } = await worker();
    expect(await check(deps, REF, "vendor_pro")).toMatchObject({ ok: true, allowed: false });

    const { body, periodEnd } = await subscribed(stripe, deps);
    const response = await app.handle(await signedDelivery(body, Temporal.Now.instant()));
    expect(response.status).toBe(200);
    expect(((await response.json()) as { outcome: string }).outcome).toBe("processed");

    expect(await check(deps, REF, "vendor_pro")).toMatchObject({
      ok: true,
      allowed: true,
      reason: "subscription",
      status: "active",
      until: (periodEnd + 48 * 3600) * 1000,
    });
  });

  it("two racing deliveries of one event apply it once", async () => {
    const { db, stripe, deps, app } = await worker();
    const { body } = await subscribed(stripe, deps);
    const deliveries = await Promise.all([
      signedDelivery(body, Temporal.Now.instant()),
      signedDelivery(body, Temporal.Now.instant()),
    ]);
    const responses = await Promise.all(deliveries.map((delivery) => app.handle(delivery)));
    const outcomes = await Promise.all(
      responses.map(async (r) => ((await r.json()) as { outcome: string }).outcome),
    );
    expect(outcomes.filter((outcome) => outcome === "processed")).toHaveLength(1);
    expect(outcomes.find((outcome) => outcome !== "processed")).toBeOneOf([
      "duplicate",
      "lease_held",
    ]);
    expect(stripe.callsTo("GET", "/v1/subscriptions/sub_vendor")).toHaveLength(1);
    expect(await db.select().from(billingSubscriptions)).toHaveLength(1);
  });
});
