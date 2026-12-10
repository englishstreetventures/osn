import type { AnyPlan, AnyProduct, TaxOptions } from "@shared/billing";

/**
 * What one deployment of the billing Worker sells, and the service name its
 * observability config carries. A product's entry module passes its own to
 * `createBillingWorker`; this package holds none.
 */
export interface BillingCatalogue<
  Plans extends readonly AnyPlan[] = readonly AnyPlan[],
  Products extends readonly AnyProduct[] = readonly [],
> {
  /**
   * The `serviceName` of the Worker's observability config (`loadConfig`).
   * Its logger reads only the config's tier and level, and Workers Logs and
   * Cloudflare's traces name the script, so no log line or span carries it.
   */
  readonly serviceName: string;
  readonly plans: Plans;
  /** The currencies checkout accepts, upper case; any other is refused before Stripe is called. */
  readonly currencies: readonly string[];
  readonly tax: TaxOptions;
  /**
   * The one-off products the Worker sells, all to one consumer. Absent, the
   * Worker sells nothing and every purchase call answers `purchases_off`.
   */
  readonly purchases?: {
    /** The consumer every purchase call acts for; never taken from a call's input. */
    readonly consumer: Products[number]["consumer"];
    /** The products, sending buyers back to `returnOrigins` (`BILLING_PURCHASE_RETURN_ORIGINS`). */
    readonly products: (returnOrigins: readonly string[]) => Products;
  };
}
