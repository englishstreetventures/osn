import { expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, weddingUpgradePurchases } from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { appRequest, jsonBody } from "../test-helpers";
import { fakeBillingBinding } from "../test-helpers/billing-binding";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";

const OWNER = "usr_dev_bootstrap_owner";
const SESSION = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/upgrade/session`;

async function shop() {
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
      expiresAt: Temporal.Now.instant().epochMilliseconds + 60_000,
    }),
  });
  const app = createApp(db, {
    osnTestKey: auth.key,
    organiserOrigin: "https://host.test",
    upgradeLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
    billingBinding: fake.binding,
    weddingUpgradesEnabled: true,
  });
  return {
    auth,
    db,
    sent: () => fake.calls.flatMap((c) => (c.method === "purchase" ? [c.input] : [])),
    buy: (credentials: Record<string, string>) =>
      appRequest(app, SESSION, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...credentials },
        body: JSON.stringify({ tier: "gold", module: "setup" }),
      }),
  };
}

it.each([
  [
    "a bearer token",
    async ({ auth }: Awaited<ReturnType<typeof shop>>) => ({
      Authorization: `Bearer ${await auth.sign(OWNER)}`,
    }),
  ],
  [
    "the session cookie the portal signs in with",
    async ({ db }: Awaited<ReturnType<typeof shop>>) => ({
      cookie: `cire_org_session=${await seedOrganiserSession(db, OWNER)}`,
    }),
  ],
] as const)(
  "brings an owner who bought on setup's plan page back to setup, paid or cancelled, by %s",
  async (_name, credentials) => {
    const made = await shop();
    const res = await made.buy(await credentials(made));
    expect(res.status).toBe(200);
    const { purchaseId } = (await jsonBody(res)) as { purchaseId: string };
    const [sent] = made.sent();
    expect(Object.fromEntries(new URL(sent!.successUrl).searchParams)).toEqual({
      w: BOOTSTRAP_WEDDING_ID,
      m: "setup",
      upgrade: purchaseId,
    });
    expect(Object.fromEntries(new URL(sent!.cancelUrl).searchParams)).toEqual({
      w: BOOTSTRAP_WEDDING_ID,
      m: "setup",
    });
  },
);

it("answers 401 to a dead session cookie, and begins no purchase", async () => {
  const { buy, db, sent } = await shop();
  const res = await buy({ cookie: "cire_org_session=not-a-live-session-token" });
  expect(res.status).toBe(401);
  expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
  expect(sent()).toEqual([]);
  expect(db.select().from(weddingUpgradePurchases).all()).toEqual([]);
});
