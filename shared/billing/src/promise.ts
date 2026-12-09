import { Effect } from "effect";

import { createBilling as createEffectBilling } from "./billing";
import type {
  AccessDecision,
  AccessHookContext,
  BillingOptions,
  BillingStatus,
  CatalogueEntry,
  CheckoutInput,
  GrantInput,
  PurchaseChange,
  PurchaseHookContext,
  PurchaseInput,
  PurchaseReconcileReport,
  PurchaseRef,
  PurchaseStarted,
  PurchaseView,
  ReapplyReport,
  ReconcileReport,
  RefundAnswer,
  SweepReport,
  WebhookResult,
} from "./billing/types";
import type { AnyPlan, FeatureIdOf, PlanIdOf } from "./plans";
import type { FeatureAccess } from "./policy";
import type { AnyProduct, ProductIdOf, PurchaseStatus } from "./products";

export type Runner = <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;

/** {@link import("./billing/types").Billing}, method for method, as Promises. */
export interface PromiseBilling<
  PlanId extends string,
  FeatureId extends string,
  ProductId extends string = never,
> {
  checkout(
    input: CheckoutInput<PlanId>,
  ): Promise<{ readonly url: string; readonly reused: boolean }>;
  portal(input: {
    readonly customerRef: string;
    readonly returnUrl: string;
  }): Promise<{ readonly url: string }>;
  catalogue(): Promise<readonly CatalogueEntry<PlanId>[]>;
  check(customerRef: string, featureId: FeatureId): Promise<FeatureAccess>;
  status(customerRef: string): Promise<BillingStatus<PlanId, FeatureId>>;
  handleWebhook(request: Request): Promise<WebhookResult>;
  grant(input: GrantInput<FeatureId>): Promise<void>;
  revokeGrant(input: {
    readonly customerRef: string;
    readonly featureId: FeatureId;
  }): Promise<boolean>;
  reconcile(input: { readonly limit: number }): Promise<ReconcileReport>;
  sweepAccess(input: { readonly limit: number }): Promise<SweepReport>;
  reapplyAll(input: { readonly customerRefs: readonly string[] }): Promise<ReapplyReport>;
  pruneWebhookEvents(input: { readonly before: Date; readonly limit: number }): Promise<number>;
  forgetCustomer(input: { readonly customerRef: string }): Promise<boolean>;
  purchase(input: PurchaseInput<ProductId>): Promise<PurchaseStarted>;
  purchaseStatus(input: PurchaseRef): Promise<PurchaseView<ProductId>>;
  completePurchase(input: PurchaseRef): Promise<{ readonly status: "completed" }>;
  refundPurchase(input: PurchaseRef): Promise<{ readonly status: RefundAnswer }>;
  acknowledgePurchase(
    input: PurchaseRef & { readonly status: PurchaseStatus },
  ): Promise<{ readonly status: PurchaseStatus; readonly acknowledged: boolean }>;
  reconcilePurchases(input: {
    readonly checkLimit: number;
    readonly resendLimit: number;
  }): Promise<PurchaseReconcileReport>;
}

export interface PromiseBillingOptions<
  Plans extends readonly AnyPlan[],
  Products extends readonly AnyProduct[] = readonly [],
> extends Omit<BillingOptions<Plans, Products>, "hooks"> {
  readonly run: Runner;
  readonly hooks?: {
    readonly onAccess?: (
      decision: AccessDecision<FeatureIdOf<Plans>, PlanIdOf<Plans>>,
      context: AccessHookContext,
    ) => Promise<void>;
    /** Required with products; see `BillingHooks.onPurchaseChanges`. */
    readonly onPurchaseChanges?: (
      changes: readonly PurchaseChange[],
      context: PurchaseHookContext,
    ) => Promise<void>;
  };
}

export function createBilling<
  const Plans extends readonly AnyPlan[],
  const Products extends readonly AnyProduct[] = readonly [],
>(
  options: PromiseBillingOptions<Plans, Products>,
): PromiseBilling<PlanIdOf<Plans>, FeatureIdOf<Plans>, ProductIdOf<Products>> {
  const { run, hooks, ...rest } = options;
  const onAccess = hooks?.onAccess;
  const onPurchaseChanges = hooks?.onPurchaseChanges;
  const billing = createEffectBilling<Plans, Products>({
    ...rest,
    hooks: {
      onAccess:
        onAccess &&
        ((decision, context) =>
          Effect.tryPromise({ try: () => onAccess(decision, context), catch: (cause) => cause })),
      onPurchaseChanges:
        onPurchaseChanges &&
        ((changes, context) =>
          Effect.tryPromise({
            try: () => onPurchaseChanges(changes, context),
            catch: (cause) => cause,
          })),
    },
  });
  return {
    checkout: (input) => run(billing.checkout(input)),
    portal: (input) => run(billing.portal(input)),
    catalogue: () => run(billing.catalogue()),
    check: (customerRef, featureId) => run(billing.check(customerRef, featureId)),
    status: (customerRef) => run(billing.status(customerRef)),
    handleWebhook: (request) => run(billing.handleWebhook(request)),
    grant: (input) => run(billing.grant(input)),
    revokeGrant: (input) => run(billing.revokeGrant(input)),
    reconcile: (input) => run(billing.reconcile(input)),
    sweepAccess: (input) => run(billing.sweepAccess(input)),
    reapplyAll: (input) => run(billing.reapplyAll(input)),
    pruneWebhookEvents: (input) => run(billing.pruneWebhookEvents(input)),
    forgetCustomer: (input) => run(billing.forgetCustomer(input)),
    purchase: (input) => run(billing.purchase(input)),
    purchaseStatus: (input) => run(billing.purchaseStatus(input)),
    completePurchase: (input) => run(billing.completePurchase(input)),
    refundPurchase: (input) => run(billing.refundPurchase(input)),
    acknowledgePurchase: (input) => run(billing.acknowledgePurchase(input)),
    reconcilePurchases: (input) => run(billing.reconcilePurchases(input)),
  };
}
