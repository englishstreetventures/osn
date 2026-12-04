/**
 * The one `@shared/billing` instance the Worker builds per isolate: the
 * vendor plans, the Worker's D1 tables, Stripe with Stripe Tax and tax id
 * collection, and the origins Checkout and the portal may send a buyer back
 * to.
 *
 * `onAccess` is left out: the Worker pushes nothing to a product, and each
 * product asks `check` when it needs an answer.
 */

import { createBilling, type Tuning } from "@shared/billing";
import { createSqliteBillingStorage } from "@shared/billing/storage/sqlite";
import { createStripeProvider, type FetchFn } from "@shared/billing/stripe";
import type { Db } from "@shared/db-utils";

import {
  billingCustomers,
  billingGrants,
  billingSubscriptions,
  billingWebhookEvents,
} from "./db/schema";
import { plans } from "./plans";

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

export function createVendorBilling(config: BillingConfig, overrides: BillingOverrides = {}) {
  return createBilling({
    plans,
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
    // GST goes on through Stripe Tax; Checkout collects a business's tax id
    // and does not require one.
    tax: { automatic: true, collectTaxIds: true, requireTaxId: false },
    portalConfiguration: config.portalConfiguration,
    tuning: overrides.tuning,
  });
}

export type VendorBilling = ReturnType<typeof createVendorBilling>;
