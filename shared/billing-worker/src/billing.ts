import { createBilling, type AnyPlan, type AnyProduct, type Tuning } from "@shared/billing";
import { createSqliteBillingStorage } from "@shared/billing/storage/sqlite";
import { createStripeProvider, type FetchFn } from "@shared/billing/stripe";
import type { Db } from "@shared/db-utils";

import type { BillingCatalogue } from "./catalogue";
import {
  billingCustomers,
  billingGrants,
  billingSubscriptions,
  billingWebhookEvents,
} from "./db/schema";

export interface BillingConfig {
  readonly db: Db;
  readonly secretKey: string;
  readonly webhookSecret: string;
  /** Bare origins; any other return URL is refused before Stripe is called. */
  readonly returnOrigins: readonly string[];
  /** The portal configuration id `syncPlans` printed; Stripe's default when undefined. */
  readonly portalConfiguration: string | undefined;
}

/**
 * What a test swaps: Stripe's `fetch`, its per-call timeout (the package's
 * 10 s otherwise), and the package's timings (its defaults otherwise).
 */
export interface BillingOverrides {
  readonly fetchImpl?: FetchFn;
  readonly stripeTimeoutMs?: number;
  readonly tuning?: Partial<Tuning>;
}

/** The billing `catalogue` sells, on the Worker's database and Stripe. */
export function createWorkerBilling<
  const Plans extends readonly AnyPlan[],
  const Products extends readonly AnyProduct[] = readonly [],
>(
  catalogue: BillingCatalogue<Plans, Products>,
  config: BillingConfig,
  overrides: BillingOverrides = {},
) {
  return createBilling({
    plans: catalogue.plans,
    products: catalogue.products,
    storage: createSqliteBillingStorage({
      db: config.db,
      schema: { billingCustomers, billingSubscriptions, billingWebhookEvents, billingGrants },
    }),
    provider: createStripeProvider({
      secretKey: config.secretKey,
      webhookSecret: config.webhookSecret,
      fetchImpl: overrides.fetchImpl,
      timeoutMs: overrides.stripeTimeoutMs,
    }),
    returnOrigins: config.returnOrigins,
    tax: catalogue.tax,
    portalConfiguration: config.portalConfiguration,
    tuning: overrides.tuning,
  });
}
