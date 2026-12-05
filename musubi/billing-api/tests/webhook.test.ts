import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { billingCustomers, billingSubscriptions } from "../src/db/schema";
import { createWebhookApp } from "../src/webhook";
import { harness } from "./support/harness";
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
        new Request("https://billing.musubi.example.test/webhook", {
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
      new Request(`https://billing.musubi.example.test${path}`, { method }),
    );
    expect(response.status).toBe(404);
  });
});
