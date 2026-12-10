import type { AnyPlan, AnyProduct, TaxOptions } from "@shared/billing";

/**
 * What one deployment of the billing Worker sells, and the name its logs,
 * spans and metrics carry. A product's entry module passes its own to
 * `createBillingWorker`; this package holds none.
 */
export interface BillingCatalogue<
  Plans extends readonly AnyPlan[] = readonly AnyPlan[],
  Products extends readonly AnyProduct[] = readonly [],
> {
  /** `service.name` on every log line, span and metric. */
  readonly serviceName: string;
  readonly plans: Plans;
  /** The currencies checkout accepts, upper case; any other is refused before Stripe is called. */
  readonly currencies: readonly string[];
  readonly tax: TaxOptions;
  /** One-off products, handed to `createBilling` as they are. */
  readonly products?: Products;
}
