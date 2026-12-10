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
   * One-off products, handed to `createBilling` as they are. `createBilling`
   * refuses any product while no `hooks.onPurchaseChanges` is given, and the
   * factory gives none, so a catalogue with a product builds no Worker.
   */
  readonly products?: Products;
}
