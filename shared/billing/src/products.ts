import type { AnyPlan, TaxBehavior } from "./plans";

export interface ProductPrice {
  /** Upper-case ISO 4217. A product sells in this one currency. */
  readonly currency: string;
  /** Minor units, tax included when `taxBehavior` is `inclusive`. */
  readonly amount: number;
  /** Fixed at Stripe once set to either value, so settle it before the first live sync. */
  readonly taxBehavior: TaxBehavior;
}

/**
 * Something sold once, for one consumer. Its `price` is read ONLY by
 * `syncPlans`; at run time a purchase finds the Stripe price by `lookupKey`.
 * Its Stripe product is `billing_<id>`, the namespace plans use, so a product
 * and a plan never share an id.
 */
export interface Product<Id extends string = string, Consumer extends string = string> {
  readonly kind: "one_time";
  readonly id: Id;
  readonly name: string;
  /** The app that buys it. A purchase names its consumer, and no other consumer sees it. */
  readonly consumer: Consumer;
  /** The Stripe lookup key a purchase resolves the price by. Unique per Stripe account. */
  readonly lookupKey: string;
  /** A Stripe product tax code; omitted, Stripe Tax uses the account's preset. */
  readonly taxCode?: string;
  readonly price: ProductPrice;
  /** The bare origins a purchase's success and cancel URLs may point at. */
  readonly returnOrigins: readonly string[];
  /** Stripe Tax computes the tax at checkout. Fixed on a purchase when it is first started. */
  readonly tax: { readonly automatic: boolean };
  readonly paymentMethods: readonly ["card"];
}

export type AnyProduct = Product<string, string>;
export type ProductIdOf<P extends readonly AnyProduct[]> = P[number]["id"];

export const PURCHASE_STATUSES = [
  "open",
  "expired",
  "paid",
  "completed",
  "refunding",
  "refunded",
  "refund_failed",
  "refunded_by_person",
] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

/** The statuses a purchase waits on its consumer in, until acknowledged. */
export const WAITING_STATUSES = [
  "paid",
  "refunded",
  "refund_failed",
  "refunded_by_person",
] as const;
export type WaitingStatus = (typeof WAITING_STATUSES)[number];

const WAITING: ReadonlySet<string> = new Set(WAITING_STATUSES);
export const isWaitingStatus = (status: string): status is WaitingStatus => WAITING.has(status);

const KNOWN: ReadonlySet<string> = new Set(PURCHASE_STATUSES);
export const isPurchaseStatus = (status: string): status is PurchaseStatus => KNOWN.has(status);

const ID = /^[a-z][a-z0-9_]{0,63}$/;
const CONSUMER = /^[a-z][a-z0-9_-]{0,31}$/;
const CURRENCY = /^[A-Z]{3}$/;

const isBareOrigin = (origin: string) => {
  try {
    return new URL(origin).origin === origin;
  } catch {
    return false;
  }
};

export const defineProduct = <const Id extends string, const Consumer extends string>(
  product: Product<Id, Consumer>,
): Product<Id, Consumer> => {
  const name = `product "${product.id}"`;
  if (!ID.test(product.id)) throw new Error(`product id "${product.id}" must match ${ID}`);
  if (!CONSUMER.test(product.consumer)) {
    throw new Error(`${name} consumer "${product.consumer}" must match ${CONSUMER}`);
  }
  if (product.lookupKey.trim() === "") throw new Error(`${name} needs a lookup key`);
  const { currency, amount } = product.price;
  if (!CURRENCY.test(currency)) {
    throw new Error(`${name} currency "${currency}" must be upper-case ISO 4217`);
  }
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error(`${name} amount must be a positive whole number`);
  }
  if (product.returnOrigins.length === 0) {
    throw new Error(`${name} returnOrigins must name at least one origin`);
  }
  for (const origin of product.returnOrigins) {
    if (!isBareOrigin(origin)) {
      throw new Error(
        `${name} returnOrigins: ${origin} is not an origin such as https://app.example.com`,
      );
    }
  }
  const methods: readonly string[] = product.paymentMethods;
  if (methods.length !== 1 || methods[0] !== "card") {
    throw new Error(`${name} paymentMethods must be ["card"]`);
  }
  return Object.freeze({
    ...product,
    price: Object.freeze({ ...product.price }),
    returnOrigins: Object.freeze([...product.returnOrigins]),
    tax: Object.freeze({ ...product.tax }),
  });
};

/**
 * Plans and products share Stripe's product namespace (`billing_<id>`) and its
 * lookup keys, so no id or lookup key may appear twice across both.
 */
export function assertDistinctCatalogue(
  plans: readonly AnyPlan[],
  products: readonly AnyProduct[],
): void {
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const item of [...plans, ...products]) {
    if (ids.has(item.id)) throw new Error(`id "${item.id}" is defined twice`);
    if (keys.has(item.lookupKey)) throw new Error(`lookup key "${item.lookupKey}" is used twice`);
    ids.add(item.id);
    keys.add(item.lookupKey);
  }
}
