import type { BillingCatalogue } from "@shared/billing-worker";

import { CURRENCIES, plans } from "./plans";
import { weddingProducts, type WeddingProducts } from "./products";

/**
 * What Cire's billing Worker sells: the vendor plans, in AUD and INR, with
 * Stripe Tax on, and the wedding upgrades, to `cire` alone.
 */
export const CIRE_BILLING: BillingCatalogue<typeof plans, WeddingProducts> = {
  serviceName: "billing-api-cire",
  plans,
  currencies: CURRENCIES,
  tax: { automatic: true, collectTaxIds: true, requireTaxId: false },
  purchases: { consumer: "cire", products: weddingProducts },
};
