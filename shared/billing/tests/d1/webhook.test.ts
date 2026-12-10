import { afterAll, expect, it } from "bun:test";

import { createD1Db } from "@shared/db-utils";
import { Effect } from "effect";
import { Miniflare } from "miniflare";

import { createBilling } from "../../src";
import { createSqliteBillingStorage } from "../../src/storage/sqlite";
import { createStripeProvider } from "../../src/stripe";
import { APP_ORIGIN, PLANS, T0 } from "../support/billing";
import { withoutPurchases } from "../support/db";
import { billingDdl } from "../support/ddl";
import { chargeJson, createFakeStripe, signedEvent, WEBHOOK_SECRET } from "../support/fake-stripe";

let mf: Miniflare | undefined;

afterAll(async () => {
  await mf?.dispose();
});

it("acknowledges purchase events over the four tables a consumer selling nothing migrates", async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response(null, { status: 404 }); } };",
    d1Databases: { DB: ":memory:" },
  });
  const d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  const schema = withoutPurchases();
  for (const statement of await billingDdl(schema)) await d1.prepare(statement).run();
  const stripe = createFakeStripe();
  const billing = createBilling({
    plans: PLANS,
    storage: createSqliteBillingStorage({ db: createD1Db(d1), schema }),
    provider: createStripeProvider({
      secretKey: "sk_test_d1",
      webhookSecret: WEBHOOK_SECRET,
      fetchImpl: stripe.fetchImpl,
    }),
    now: () => T0,
    returnOrigins: [APP_ORIGIN],
  });
  const session = { id: "cs_1", object: "checkout.session", mode: "payment", status: "complete" };
  const events = [
    { id: "evt_1", type: "charge.refunded", object: chargeJson("pi_1") },
    { id: "evt_2", type: "refund.failed", object: { id: "re_1", payment_intent: "pi_1" } },
    { id: "evt_3", type: "checkout.session.completed", object: session },
    { id: "evt_4", type: "checkout.session.expired", object: { ...session, status: "expired" } },
  ];
  for (const event of events) {
    const result = await Effect.runPromise(billing.handleWebhook(await signedEvent(event, T0)));
    expect([event.type, result.status, result.body.outcome]).toEqual([event.type, 200, "ignored"]);
  }
  const claims = await d1.prepare('SELECT COUNT(*) AS n FROM "billing_webhook_events"').first();
  expect([claims, stripe.calls.length]).toEqual([{ n: 0 }, 0]);
});
