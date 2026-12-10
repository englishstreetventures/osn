import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { billingCustomers, billingPurchases, billingSubscriptions } from "../src/db/schema";
import { purchase } from "../src/service";
import { createWebhookApp } from "../src/webhook";
import { PURCHASE_ORIGIN } from "./support/catalogue";
import { harness } from "./support/harness";
import { recordStatements } from "./support/statements";
import { eventBody, signedDelivery, subscriptionJson } from "./support/stripe";

const DAY_S = 24 * 60 * 60;

async function deliver(request: Request) {
  const { billing, db, stripe } = await harness();
  const app = createWebhookApp(billing, Effect.runPromise);
  const response = await app.handle(request);
  return { response, body: (await response.json()) as { outcome?: string }, db, stripe };
}

const subscriptionEvent = (subscriptionId: string, customer: string, account?: string) =>
  eventBody({
    id: `evt_${subscriptionId}`,
    type: "customer.subscription.updated",
    object: { id: subscriptionId, object: "subscription", customer },
    account,
  });

describe("POST /webhook", () => {
  it("answers 400 to a body whose signature does not match", async () => {
    const body = subscriptionEvent("sub_1", "cus_1");
    const { response, body: answer } = await deliver(
      await signedDelivery(body, new Date(), "whsec_not_the_secret"),
    );
    expect(response.status).toBe(400);
    expect(answer.outcome).toBe("invalid_signature");
  });

  it.each([
    ["signed", (body: string) => signedDelivery(body, new Date())],
    [
      "unsigned",
      async (body: string) =>
        new Request("https://billing.example.test/webhook", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        }),
    ],
  ])("answers 400 too_large to a body over 64 KB, %s", async (_name, request) => {
    const body = eventBody({
      id: "evt_large",
      type: "customer.subscription.updated",
      object: { id: "sub_1", object: "subscription", padding: "x".repeat(70_000) },
    });
    const { response, body: answer } = await deliver(await request(body));
    expect(response.status).toBe(400);
    expect(answer.outcome).toBe("too_large");
  });

  it("refuses a Connect event with a 200, so Stripe stops sending it", async () => {
    const body = subscriptionEvent("sub_1", "cus_1", "acct_connected");
    const {
      response,
      body: answer,
      stripe,
    } = await deliver(await signedDelivery(body, new Date()));
    expect(response.status).toBe(200);
    expect(answer.outcome).toBe("refused_connect");
    expect(stripe.calls).toEqual([]);
  });

  it("ignores a subscription whose Stripe customer the Worker never made, and writes no row", async () => {
    const { billing, db, stripe } = await harness();
    const now = Math.floor(Date.now() / 1000);
    stripe.subscriptions.set(
      "sub_foreign",
      subscriptionJson({
        id: "sub_foreign",
        customer: "cus_foreign",
        periodStart: now - DAY_S,
        periodEnd: now + 29 * DAY_S,
      }),
    );
    const app = createWebhookApp(billing, Effect.runPromise);
    const response = await app.handle(
      await signedDelivery(subscriptionEvent("sub_foreign", "cus_foreign"), new Date()),
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { outcome: string }).outcome).toBe("ignored");
    expect(await db.select().from(billingCustomers)).toEqual([]);
    expect(await db.select().from(billingSubscriptions)).toEqual([]);
  });
});

describe("T5: a purchase's payment", () => {
  async function paid() {
    const h = await harness({ selling: true });
    const started = await purchase(h.deps, {
      reference: "upg_1",
      product: "wedding_gold",
      successUrl: `${PURCHASE_ORIGIN}/upgrade/done`,
      cancelUrl: `${PURCHASE_ORIGIN}/upgrade`,
    });
    expect(started.ok).toBe(true);
    const [row] = await h.db.select().from(billingPurchases);
    const sessionId = row?.providerSessionId ?? "";
    h.stripe.pay(sessionId, { amountTax: 718 });
    const delivery = await signedDelivery(
      eventBody({
        id: "evt_paid",
        type: "checkout.session.completed",
        object: {
          id: sessionId,
          object: "checkout.session",
          mode: "payment",
          status: "complete",
          customer: null,
          subscription: null,
        },
      }),
      new Date(),
    );
    return { ...h, delivery, app: createWebhookApp(h.billing, Effect.runPromise) };
  }

  it("sends the consumer one batch holding the purchase's reference and new status, and nothing else", async () => {
    const { app, delivery, events, db } = await paid();
    const response = await app.handle(delivery);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { outcome: string }).outcome).toBe("processed");
    expect(events.batches).toEqual([[{ reference: "upg_1", status: "paid" }]]);
    expect(events.batches.flat().map((body) => Object.keys(body).toSorted())).toEqual([
      ["reference", "status"],
    ]);
    expect((await db.select().from(billingPurchases)).map((row) => row.status)).toEqual(["paid"]);
  });

  it("answers Stripe 200 when the send throws, and leaves the purchase waiting for the re-send", async () => {
    const { app, delivery, events, db, billing } = await paid();
    events.fail();
    const response = await app.handle(delivery);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { outcome: string }).outcome).toBe("processed");
    expect(events.batches).toEqual([]);
    const [row] = await db.select().from(billingPurchases);
    expect([row?.status, row?.acknowledgedStatus]).toEqual(["paid", null]);

    events.fail(false);
    const earlier = new Date(Date.now() - 20 * 60_000);
    await db.update(billingPurchases).set({ statusChangedAt: earlier, lastNotifiedAt: earlier });
    const report = await Effect.runPromise(
      billing.reconcilePurchases({ checkLimit: 12, resendLimit: 20 }),
    );
    expect(report.resent).toBe(1);
    expect(events.batches).toEqual([[{ reference: "upg_1", status: "paid" }]]);
  });
});

describe("T3: a Worker that sells nothing", () => {
  it("handles a charge.refunded without reading the purchase table or asking Stripe", async () => {
    const { billing, db, stripe } = await harness();
    const app = createWebhookApp(billing, Effect.runPromise);
    const statements = recordStatements(db);
    const response = await app.handle(
      await signedDelivery(
        eventBody({
          id: "evt_charge_refunded",
          type: "charge.refunded",
          object: { id: "ch_1", object: "charge", payment_intent: "pi_1", amount_refunded: 100 },
        }),
        new Date(),
      ),
    );
    expect(response.status).toBe(200);
    expect(statements.filter((statement) => statement.sql.includes("billing_purchases"))).toEqual(
      [],
    );
    expect(stripe.calls).toEqual([]);
  });
});

describe("every other route", () => {
  it.each([
    ["GET", "/webhook"],
    ["POST", "/"],
    ["GET", "/health"],
    ["POST", "/check"],
  ])("%s %s answers 404", async (method, path) => {
    const { billing } = await harness();
    const app = createWebhookApp(billing, Effect.runPromise);
    const response = await app.handle(
      new Request(`https://billing.example.test${path}`, { method }),
    );
    expect(response.status).toBe(404);
  });
});
