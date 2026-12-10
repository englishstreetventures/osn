import type { BillingCatalogue } from "@shared/billing-worker";

import { CURRENCIES, plans } from "./plans";

/** What Cire's billing Worker sells: the vendor plans, in AUD and INR, with Stripe Tax on. */
export const CIRE_BILLING: BillingCatalogue<typeof plans> = {
  serviceName: "billing-api-cire",
  plans,
  currencies: CURRENCIES,
  tax: { automatic: true, collectTaxIds: true, requireTaxId: false },
};
