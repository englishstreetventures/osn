import type { FeatureIdOf, PlanIdOf, Tuning } from "@shared/billing";
import { createDrizzleClient } from "@shared/db-utils";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import { createWorkerBilling } from "../../src/billing";
import type { PurchaseMessage } from "../../src/purchase-queue";
import type { ServiceDeps } from "../../src/service";
import {
  CONSUMER,
  PURCHASE_ORIGIN,
  SELLING_CATALOGUE,
  TEST_PLANS,
  testProducts,
  type TestProducts,
} from "./catalogue";
import { migrationStatements } from "./migrations";
import { fakeQueue } from "./queues";
import { scriptedStripe, WEBHOOK_SECRET } from "./stripe";

/** The one origin Checkout and the portal may send a buyer back to in these tests. */
export const RETURN_ORIGIN = "https://vendor.cire.example.test";

/** The issuer every test reference names. */
export const ISSUER = "https://id.musubi.example.test";

type HarnessDeps = ServiceDeps<
  PlanIdOf<typeof TEST_PLANS>,
  FeatureIdOf<typeof TEST_PLANS>,
  TestProducts[number]["id"]
>;

/**
 * The Worker's billing on a fresh in-memory bun:sqlite database built from
 * the package's migrations, talking to a scripted Stripe. With `selling`, it
 * sells the test products to `cire` and sends each change to `events`.
 */
export async function harness(
  options: {
    readonly checkoutEnabled?: boolean;
    readonly stripeTimeoutMs?: number;
    readonly tuning?: Partial<Tuning>;
    readonly selling?: boolean;
    readonly purchaseEnabled?: boolean;
  } = {},
) {
  const db = await createDrizzleClient(":memory:");
  for (const statement of migrationStatements()) db.run(sql.raw(statement));
  const products = testProducts([PURCHASE_ORIGIN]);
  const stripe = scriptedStripe(TEST_PLANS, options.selling ? products : []);
  const events = fakeQueue<PurchaseMessage>();
  const billing = createWorkerBilling(
    SELLING_CATALOGUE,
    {
      db,
      secretKey: "sk_test_billing_api",
      webhookSecret: WEBHOOK_SECRET,
      returnOrigins: [RETURN_ORIGIN],
      portalConfiguration: undefined,
      purchases: options.selling ? { products, events: events.binding } : undefined,
    },
    {
      fetchImpl: stripe.fetchImpl,
      stripeTimeoutMs: options.stripeTimeoutMs,
      tuning: options.tuning,
    },
  );
  const deps: HarnessDeps = {
    billing,
    currencies: SELLING_CATALOGUE.currencies,
    checkoutEnabled: options.checkoutEnabled ?? true,
    purchases: options.selling ? billing.forConsumer(CONSUMER) : null,
    purchaseEnabled: options.purchaseEnabled ?? true,
    run: Effect.runPromise,
  };
  return { db, stripe, billing, deps, events };
}
