import { createBilling, type AnyPlan, type AnyProduct, type Tuning } from "@shared/billing";
import { createSqliteBillingStorage } from "@shared/billing/storage/sqlite";
import { createStripeProvider, type FetchFn } from "@shared/billing/stripe";
import type { Db } from "@shared/db-utils";

import type { BillingCatalogue } from "./catalogue";
import {
  billingCustomers,
  billingGrants,
  billingPurchases,
  billingSubscriptions,
  billingWebhookEvents,
} from "./db/schema";
import { purchaseChangesHook, type PurchaseMessage } from "./purchase-queue";

export interface BillingConfig<Products extends readonly AnyProduct[] = readonly AnyProduct[]> {
  readonly db: Db;
  readonly secretKey: string;
  readonly webhookSecret: string;
  /** Bare origins; any other return URL is refused before Stripe is called. */
  readonly returnOrigins: readonly string[];
  /** The portal configuration id `syncPlans` printed; Stripe's default when undefined. */
  readonly portalConfiguration: string | undefined;
  /** The products to sell and the queue each change goes to; undefined sells nothing. */
  readonly purchases?: BillingPurchases<Products>;
}

export interface BillingPurchases<Products extends readonly AnyProduct[] = readonly AnyProduct[]> {
  readonly products: Products;
  readonly events: Pick<Queue<PurchaseMessage>, "sendBatch">;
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

/**
 * The billing `catalogue` sells, on the Worker's database and Stripe: its
 * plans, and the products in `config.purchases` when it is given.
 */
export function createWorkerBilling<
  const Plans extends readonly AnyPlan[],
  const Products extends readonly AnyProduct[] = readonly [],
>(
  catalogue: BillingCatalogue<Plans, Products>,
  config: BillingConfig<Products>,
  overrides: BillingOverrides = {},
) {
  return createBilling<Plans, Products>({
    plans: catalogue.plans,
    products: config.purchases?.products,
    hooks:
      config.purchases === undefined
        ? undefined
        : { onPurchaseChanges: purchaseChangesHook(config.purchases.events) },
    storage: createSqliteBillingStorage({
      db: config.db,
      schema: {
        billingCustomers,
        billingSubscriptions,
        billingWebhookEvents,
        billingGrants,
        billingPurchases,
      },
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
