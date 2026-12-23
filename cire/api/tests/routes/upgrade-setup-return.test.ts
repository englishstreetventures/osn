import { expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { appRequest, jsonBody } from "../test-helpers";
import { fakeBillingBinding } from "../test-helpers/billing-binding";
import { makeOsnTestAuth } from "../test-helpers/osn-token";

it("brings an owner who bought on setup's plan page back to setup, paid or cancelled", async () => {
  const auth = await makeOsnTestAuth();
  const db = createDb(":memory:");
  seedDb(db);
  const fake = fakeBillingBinding({
    products: async () => ({
      ok: true,
      products: [
        {
          productId: "wedding_gold",
          name: "Gold",
          currency: "AUD",
          unitAmount: 7900,
          available: true,
        },
      ],
    }),
    purchase: async () => ({
      ok: true,
      sessionId: "cs_1",
      url: "https://checkout.stripe.com/c/pay/cs_1",
      reused: false,
      expiresAt: Date.now() + 60_000,
    }),
  });
  const app = createApp(db, {
    osnTestKey: auth.key,
    organiserOrigin: "https://host.test",
    upgradeLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
    billingBinding: fake.binding,
    weddingUpgradesEnabled: true,
  });

  const res = await appRequest(
    app,
    `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/upgrade/session`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign("usr_dev_bootstrap_owner")}`,
      },
      body: JSON.stringify({ tier: "gold", module: "setup" }),
    },
  );
  expect(res.status).toBe(200);
  const { purchaseId } = (await jsonBody(res)) as { purchaseId: string };

  const [sent] = fake.calls.flatMap((c) => (c.method === "purchase" ? [c.input] : []));
  expect(Object.fromEntries(new URL(sent!.successUrl).searchParams)).toEqual({
    w: BOOTSTRAP_WEDDING_ID,
    m: "setup",
    upgrade: purchaseId,
  });
  expect(Object.fromEntries(new URL(sent!.cancelUrl).searchParams)).toEqual({
    w: BOOTSTRAP_WEDDING_ID,
    m: "setup",
  });
});
