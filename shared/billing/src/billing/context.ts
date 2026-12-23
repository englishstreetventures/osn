import type { Temporal } from "@shared/temporal";
import type { Effect } from "effect";

import { now } from "../clock";
import type { AnyPlan } from "../plans";
import { DEFAULT_POLICY, type AccessPolicy } from "../policy";
import type { AnyProduct } from "../products";
import type { BillingProvider, TaxOptions } from "../provider/port";
import { isReturnOrigin } from "../return-url";
import type { BillingStorage, PurchaseStorage } from "../storage/port";
import {
  DEFAULT_TUNING,
  type AccessDecision,
  type AccessHookContext,
  type BillingHooks,
  type Tuning,
} from "./types";

export type PurchaseChangesHook = NonNullable<BillingHooks<string, string>["onPurchaseChanges"]>;

const PURCHASE_SESSION_MIN_MS = 60 * 60_000;
const PURCHASE_SESSION_MAX_MS = (23 * 60 + 50) * 60_000;

/** Everything a billing instance's modules share, resolved once at `createBilling`. */
export interface BillingContext {
  readonly plans: readonly AnyPlan[];
  readonly planById: ReadonlyMap<string, AnyPlan>;
  readonly products: readonly AnyProduct[];
  readonly productById: ReadonlyMap<string, AnyProduct>;
  /** Set exactly when products are configured. */
  readonly onPurchaseChanges: PurchaseChangesHook | undefined;
  /** Set exactly when products are configured; never read otherwise. */
  readonly purchases: PurchaseStorage | undefined;
  /**
   * The purchase table when products are not configured but the storage has
   * one: read only to refuse a purchase event for a purchase it holds.
   */
  readonly pausedPurchases: PurchaseStorage | undefined;
  readonly featureIds: readonly string[];
  readonly storage: BillingStorage;
  readonly provider: BillingProvider;
  readonly policy: AccessPolicy;
  readonly tax: TaxOptions;
  readonly tuning: Tuning;
  /** Origins a return URL may point at, each as `URL.origin` gives it; `https:` but on loopback. */
  readonly returnOrigins: ReadonlySet<string>;
  readonly portalConfiguration: string | undefined;
  readonly onAccess:
    | ((decision: AccessDecision, context: AccessHookContext) => Effect.Effect<void, unknown>)
    | undefined;
  readonly now: () => Temporal.Instant;
}

export function createContext(input: {
  plans: readonly AnyPlan[];
  products: readonly AnyProduct[];
  onPurchaseChanges: PurchaseChangesHook | undefined;
  storage: BillingStorage;
  provider: BillingProvider;
  policy: Partial<AccessPolicy> | undefined;
  tax: TaxOptions | undefined;
  tuning: Partial<Tuning> | undefined;
  returnOrigins: readonly string[];
  portalConfiguration: string | undefined;
  onAccess: BillingContext["onAccess"];
  now: (() => Temporal.Instant) | undefined;
}): BillingContext {
  const tax = input.tax ?? { automatic: false, collectTaxIds: false, requireTaxId: false };
  if (tax.requireTaxId && !tax.collectTaxIds) {
    throw new Error("tax.requireTaxId needs tax.collectTaxIds");
  }
  const policy: AccessPolicy = { ...DEFAULT_POLICY, ...definedOnly(input.policy) };
  for (const key of ["graceDays", "periodLeewayHours"] as const) {
    if (!Number.isFinite(policy[key]) || policy[key] < 0) {
      throw new Error(`policy.${key} must be a finite number of at least 0`);
    }
  }
  const tuning: Tuning = { ...DEFAULT_TUNING, ...definedOnly(input.tuning) };
  for (const [key, value] of Object.entries(tuning)) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`tuning.${key} must be a finite number above 0`);
    }
  }
  const longestApply = tuning.hookTimeoutMs + tuning.accessBudgetMs;
  if (tuning.leaseMs <= longestApply) {
    throw new Error("tuning.leaseMs must exceed hookTimeoutMs + accessBudgetMs");
  }
  if (tuning.eventLeaseMs <= longestApply + input.provider.callTimeoutMs) {
    throw new Error(
      "tuning.eventLeaseMs must exceed hookTimeoutMs + accessBudgetMs + the provider's callTimeoutMs",
    );
  }
  if (
    tuning.purchaseSessionMs < PURCHASE_SESSION_MIN_MS ||
    tuning.purchaseSessionMs > PURCHASE_SESSION_MAX_MS
  ) {
    throw new Error("tuning.purchaseSessionMs must be between 60 min and 23 h 50 min");
  }
  const returnOrigins = new Set<string>();
  for (const origin of input.returnOrigins) {
    if (!isReturnOrigin(origin)) {
      throw new Error(
        `returnOrigins: ${origin} is not an https origin such as https://app.example.com`,
      );
    }
    returnOrigins.add(origin);
  }
  if (returnOrigins.size === 0) throw new Error("returnOrigins must name at least one origin");
  const selling = input.products.length > 0;
  if (selling && input.onPurchaseChanges === undefined) {
    throw new Error("products need hooks.onPurchaseChanges, or a purchase change reaches no one");
  }
  const purchases = selling ? input.storage.purchases : undefined;
  if (selling && purchases === undefined) {
    throw new Error("products need a storage with the purchases table");
  }
  if (selling && tuning.eventLeaseMs <= tuning.webhookBudgetMs) {
    throw new Error("tuning.eventLeaseMs must exceed webhookBudgetMs when products are configured");
  }
  if (selling && tuning.webhookBudgetMs <= tuning.purchaseHookTimeoutMs) {
    throw new Error(
      "tuning.webhookBudgetMs must exceed purchaseHookTimeoutMs when products are configured",
    );
  }
  const features = new Set<string>();
  for (const plan of input.plans) for (const feature of plan.features) features.add(feature.id);
  return {
    plans: input.plans,
    planById: new Map(input.plans.map((plan) => [plan.id, plan])),
    products: input.products,
    productById: new Map(input.products.map((product) => [product.id, product])),
    onPurchaseChanges: selling ? input.onPurchaseChanges : undefined,
    purchases,
    pausedPurchases: selling ? undefined : input.storage.purchases,
    featureIds: [...features],
    storage: input.storage,
    provider: input.provider,
    policy,
    tax,
    tuning,
    returnOrigins,
    portalConfiguration: input.portalConfiguration,
    onAccess: input.onAccess,
    now: input.now ?? now,
  };
}

function definedOnly<T extends object>(overrides: Partial<T> | undefined): Partial<T> {
  const out: Partial<T> = {};
  for (const key in overrides) {
    if (overrides[key] !== undefined) out[key] = overrides[key];
  }
  return out;
}
