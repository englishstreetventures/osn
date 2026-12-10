import type { FeatureIdOf, PlanIdOf, Tuning } from "@shared/billing";
import { createDrizzleClient } from "@shared/db-utils";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import { createWorkerBilling } from "../../src/billing";
import type { ServiceDeps } from "../../src/service";
import { TEST_CATALOGUE, TEST_PLANS } from "./catalogue";
import { migrationStatements } from "./migrations";
import { scriptedStripe, WEBHOOK_SECRET } from "./stripe";

/** The one origin Checkout and the portal may send a buyer back to in these tests. */
export const RETURN_ORIGIN = "https://vendor.cire.example.test";

/** The issuer every test reference names. */
export const ISSUER = "https://id.musubi.example.test";

/**
 * The Worker's billing on a fresh in-memory bun:sqlite database built from
 * the package's migrations, talking to a scripted Stripe.
 */
export async function harness(
  options: {
    readonly checkoutEnabled?: boolean;
    readonly stripeTimeoutMs?: number;
    readonly tuning?: Partial<Tuning>;
  } = {},
) {
  const db = await createDrizzleClient(":memory:");
  for (const statement of migrationStatements()) db.run(sql.raw(statement));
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
    {
      fetchImpl: stripe.fetchImpl,
      stripeTimeoutMs: options.stripeTimeoutMs,
      tuning: options.tuning,
    },
  );
  const deps: ServiceDeps<PlanIdOf<typeof TEST_PLANS>, FeatureIdOf<typeof TEST_PLANS>> = {
    billing,
    currencies: TEST_CATALOGUE.currencies,
    checkoutEnabled: options.checkoutEnabled ?? true,
    run: Effect.runPromise,
  };
  return { db, stripe, billing, deps };
}
