import type { Temporal } from "@shared/temporal";
import type { Effect } from "effect";

import type {
  AccessBusy,
  AccessHookError,
  AcknowledgementRefused,
  PurchaseStateRefused,
  AlreadySubscribed,
  BillingProviderError,
  BillingStorageError,
  CheckoutInFlight,
  CurrencyNotOffered,
  NoBillingCustomer,
  PlanUnavailable,
  ProductUnavailable,
  PurchaseNotFound,
  PurchaseUnsettled,
  ReferenceRetryChanged,
  ReferenceUsed,
  ReturnUrlRefused,
  UnknownFeature,
  UnknownPlan,
  UnknownProduct,
} from "../errors";
import type { WebhookOutcome } from "../metrics";
import type { AnyPlan, FeatureIdOf, PlanIdOf } from "../plans";
import type { AccessPolicy, FeatureAccess } from "../policy";
import type { AnyProduct, PurchaseStatus } from "../products";
import type { BillingProvider, TaxOptions } from "../provider/port";
import type { BillingStorage } from "../storage/port";

/**
 * Timings, with defaults sized to fit a webhook inside Stripe's 20 s. Every
 * value is a finite number above zero, and `createBilling` throws unless
 * `leaseMs` exceeds `hookTimeoutMs + accessBudgetMs`, `eventLeaseMs` exceeds
 * that plus one provider call (`BillingProvider.callTimeoutMs`), and
 * `purchaseSessionMs` is within its bounds. With products it also throws
 * unless `eventLeaseMs` exceeds `webhookBudgetMs`, and that exceeds
 * `purchaseHookTimeoutMs`.
 */
export interface Tuning {
  /** How long an access lease lasts. Longer than the hook timeout plus the budget. */
  readonly leaseMs: number;
  /** The most `onAccess` may take. */
  readonly hookTimeoutMs: number;
  /** How long one call keeps trying to apply access (lease busy, or written under). */
  readonly accessBudgetMs: number;
  /** The first wait between polls of a busy lease; each wait doubles, up to `backoffMaxMs`. */
  readonly backoffMs: number;
  readonly backoffMaxMs: number;
  /** A customer the sweep could not apply is visited again after this. */
  readonly sweepRetryMs: number;
  /** How long a webhook claim holds an event. Longer than the slowest delivery. */
  readonly eventLeaseMs: number;
  /** How long a checkout waits for another request's session; covers a Stripe call. */
  readonly checkoutWaitMs: number;
  /** The first wait between polls for that session; each wait doubles, up to `checkoutPollMaxMs`. */
  readonly checkoutPollMs: number;
  readonly checkoutPollMaxMs: number;
  /** A pending checkout with no session after this long is abandoned. */
  readonly pendingStaleMs: number;
  /** Wait before replaying a customer create Stripe answered 409 (key in use). */
  readonly customerRetryMs: number;
  readonly catalogueTtlMs: number;
  /** A subscription reconcile attempted inside this is skipped. */
  readonly reconcileRetryMs: number;
  /** An active period not yet confirmed paid is reconciled once older than the first, until the second. */
  readonly unconfirmedMinAgeMs: number;
  readonly unconfirmedMaxAgeMs: number;
  /**
   * How long a purchase's Checkout page stays open, fixed on the purchase when
   * it is first started. Between 60 min and 23 h 50 min: Stripe allows 30 min
   * to 24 h from its own clock.
   */
  readonly purchaseSessionMs: number;
  /** A refund whose create failed or is still pending is tried again after this. */
  readonly refundRetryMs: number;
  /** A refund not succeeded this long after it was asked for is reported `refund_failed`. */
  readonly refundGiveUpMs: number;
  /** An open purchase whose page Stripe still calls open past its expiry is checked again after this. */
  readonly openCheckRetryMs: number;
  /** For this long after a purchase's status changes, it is sent again every `resendEarlyGapMs`. */
  readonly resendEarlyWindowMs: number;
  readonly resendEarlyGapMs: number;
  /** After the early window, an unacknowledged purchase is sent again every this long. */
  readonly resendLateGapMs: number;
  /** An unacknowledged purchase this long after its status changed is logged and counted as stuck. */
  readonly stuckAfterMs: number;
  /**
   * The most a purchase event's handling may take from receipt, inside
   * Stripe's 20 s. Every Stripe call and the purchase hook fit in what is left.
   */
  readonly webhookBudgetMs: number;
  /** The most `onPurchaseChanges` may take. */
  readonly purchaseHookTimeoutMs: number;
}

export const DEFAULT_TUNING: Tuning = {
  leaseMs: 30_000,
  hookTimeoutMs: 3_000,
  accessBudgetMs: 3_000,
  backoffMs: 100,
  backoffMaxMs: 800,
  sweepRetryMs: 15 * 60_000,
  eventLeaseMs: 60_000,
  checkoutWaitMs: 11_000,
  checkoutPollMs: 250,
  checkoutPollMaxMs: 2_000,
  pendingStaleMs: 60_000,
  customerRetryMs: 250,
  catalogueTtlMs: 5 * 60_000,
  reconcileRetryMs: 60 * 60_000,
  unconfirmedMinAgeMs: 2 * 60 * 60_000,
  unconfirmedMaxAgeMs: 7 * 24 * 60 * 60_000,
  purchaseSessionMs: 23 * 60 * 60_000,
  refundRetryMs: 60 * 60_000,
  refundGiveUpMs: 13 * 24 * 60 * 60_000,
  openCheckRetryMs: 60 * 60_000,
  resendEarlyWindowMs: 2 * 60 * 60_000,
  resendEarlyGapMs: 15 * 60_000,
  resendLateGapMs: 6 * 60 * 60_000,
  stuckAfterMs: 48 * 60 * 60_000,
  webhookBudgetMs: 18_000,
  purchaseHookTimeoutMs: 3_000,
};

export interface PaidPeriodStatus {
  /** `<subscription id>:<period start, unix seconds>` — stable across invoices for one period. */
  readonly id: string;
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

export interface SubscriptionStatus<PlanId extends string = string> {
  /** The provider's subscription id. */
  readonly subscriptionId: string;
  /** `null` when its price maps to no plan this instance declares: it grants no feature. */
  readonly planId: PlanId | null;
  readonly group: string | null;
  /** The provider's status string, as stored. */
  readonly status: string;
  /** The price's recurring interval as the provider reports it (`month`, `year`). */
  readonly interval: string | null;
  readonly currency: string;
  readonly currentPeriod: {
    readonly start: Temporal.Instant;
    readonly end: Temporal.Instant;
  } | null;
  readonly trialEnd: Temporal.Instant | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly pastDueSince: Temporal.Instant | null;
  /**
   * The latest period an invoice confirmed paid. Never a trial (its invoice
   * line is 0), never a renewal whose invoice has not been paid yet.
   */
  readonly paidPeriod: PaidPeriodStatus | null;
  /** `paidPeriod` is the current period. False during a trial and an unpaid renewal. */
  readonly currentPeriodPaid: boolean;
}

export interface GrantStatus<FeatureId extends string = string> {
  readonly featureId: FeatureId;
  readonly source: "comp";
  readonly grantedBy: string;
  readonly expiresAt: Temporal.Instant | null;
}

export interface BillingStatus<PlanId extends string = string, FeatureId extends string = string> {
  readonly customerRef: string;
  readonly subscriptions: readonly SubscriptionStatus<PlanId>[];
  readonly grants: readonly GrantStatus<FeatureId>[];
  readonly features: Readonly<Record<FeatureId, FeatureAccess>>;
}

/** What `onAccess` is handed: the CURRENT answer for every feature, never a delta. */
export interface AccessDecision<
  FeatureId extends string = string,
  PlanId extends string = string,
> extends BillingStatus<PlanId, FeatureId> {
  /**
   * A fencing token: every call to the hook for one customer row carries a
   * larger one than the call before it, including a call that only time
   * changed (a grant expiring, grace running out). Store it with what the hook
   * writes, and write only when it is greater than the stored one
   * (`WHERE applied_version < :version`), when the order of two calls matters.
   * It never falls below the clock (1,000 per millisecond), so a ref created
   * again after `forgetCustomer` normally starts above the erased row; delete
   * your own copy when you call `forgetCustomer` and nothing depends on that.
   */
  readonly version: number;
  readonly decidedAt: Temporal.Instant;
}

export interface AccessHookContext {
  /** Aborted when the hook runs past its timeout. */
  readonly signal: AbortSignal;
}

/** A purchase's new status, for the consumer that started it. Carries no amount, URL or Stripe id. */
export interface PurchaseChange {
  readonly consumer: string;
  readonly reference: string;
  readonly status: PurchaseStatus;
}

export interface PurchaseHookContext {
  /** Aborted when the hook runs past its timeout. */
  readonly signal: AbortSignal;
}

export interface BillingHooks<FeatureId extends string, PlanId extends string> {
  /** Idempotent: called with the current decision on every write and every sweep visit. */
  readonly onAccess?: (
    decision: AccessDecision<FeatureId, PlanId>,
    context: AccessHookContext,
  ) => Effect.Effect<void, unknown>;
  /**
   * Hands each purchase change to its consumer once the change has committed.
   * One call carries one consumer's changes, so a hook that forwards a batch
   * whole never hands one consumer another's. Required when products are
   * configured. A failure or a timeout never fails the caller: the change
   * waits for the cron's re-send, so the hook must accept a change it has
   * seen before.
   */
  readonly onPurchaseChanges?: (
    changes: readonly PurchaseChange[],
    context: PurchaseHookContext,
  ) => Effect.Effect<void, unknown>;
}

export interface BillingOptions<
  Plans extends readonly AnyPlan[],
  Products extends readonly AnyProduct[] = readonly [],
> {
  readonly plans: Plans;
  /** One-off products. With none, purchase events and the purchase cron never touch storage. */
  readonly products?: Products;
  readonly storage: BillingStorage;
  readonly provider: BillingProvider;
  readonly policy?: Partial<AccessPolicy>;
  /**
   * The origins a Checkout success or cancel URL and a portal return URL may
   * point at, such as `["https://app.example.com"]`. Any other URL is refused
   * with `ReturnUrlRefused` before Stripe is called.
   */
  readonly returnOrigins: readonly string[];
  readonly tax?: TaxOptions;
  readonly hooks?: BillingHooks<FeatureIdOf<Plans>, PlanIdOf<Plans>>;
  readonly now?: () => Temporal.Instant;
  /** The portal configuration id `syncPlans` printed; Stripe's default when omitted. */
  readonly portalConfiguration?: string;
  readonly tuning?: Partial<Tuning>;
}

export interface CatalogueEntry<PlanId extends string = string> {
  readonly planId: PlanId;
  readonly name: string;
  readonly group: string;
  readonly lookupKey: string;
  /** False when Stripe has no active price under the lookup key, or it names another plan. */
  readonly available: boolean;
  readonly priceId: string | null;
  readonly interval: string | null;
  /** Read from the Stripe price, never configured at run time. */
  readonly taxBehavior: string | null;
  readonly defaultCurrency: string | null;
  readonly prices: readonly { readonly currency: string; readonly unitAmount: number | null }[];
}

export interface WebhookResult {
  readonly status: 200 | 400 | 500;
  readonly body: {
    readonly received: boolean;
    readonly outcome: WebhookOutcome;
    readonly reason?: string;
  };
}

export interface CheckoutInput<PlanId extends string> {
  readonly customerRef: string;
  readonly planId: PlanId;
  /** ISO 4217, either case. The buyer pays in exactly this currency. */
  readonly currency: string;
  readonly successUrl: string;
  readonly cancelUrl: string;
}

export interface GrantInput<FeatureId extends string> {
  readonly customerRef: string;
  readonly featureId: FeatureId;
  readonly source: "comp";
  readonly grantedBy: string;
  /** `null` is a grant with no expiry. */
  readonly expiresAt: Temporal.Instant | null;
}

export interface SweepReport {
  readonly visited: number;
  readonly applied: number;
  readonly busy: number;
  readonly failed: number;
}
export interface ReconcileReport {
  readonly selected: number;
  readonly refreshed: number;
  readonly missing: number;
  readonly failed: number;
}
/** What one `reconcilePurchases` run did, in purchases. */
export interface PurchaseReconcileReport {
  /** Due purchases claimed and checked. */
  readonly checked: number;
  readonly expired: number;
  readonly paid: number;
  readonly refunded: number;
  readonly refundFailed: number;
  readonly refundedByPerson: number;
  /** Refund creates the cron made again. */
  readonly refundRetried: number;
  /** Purchases handed to `onPurchaseChanges` again and accepted. */
  readonly resent: number;
  /** Re-sent purchases unacknowledged past `stuckAfterMs`. */
  readonly stuck: number;
  /** Checks that failed, and re-sent purchases the hook did not accept. */
  readonly failed: number;
}
export interface ReapplyReport {
  readonly applied: number;
  /** The refs whose application failed; retry them. */
  readonly failed: readonly string[];
}

export type CheckoutError =
  | UnknownPlan
  | PlanUnavailable
  | CurrencyNotOffered
  | AlreadySubscribed
  | CheckoutInFlight
  | ReturnUrlRefused
  | BillingStorageError
  | BillingProviderError;

export type PortalError =
  | NoBillingCustomer
  | ReturnUrlRefused
  | BillingStorageError
  | BillingProviderError;

export interface PurchaseInput<ProductId extends string> {
  /** The consumer's own id for this purchase, unique per consumer. Never reused once spent. */
  readonly reference: string;
  readonly productId: ProductId;
  /** On one of the product's `returnOrigins`. */
  readonly successUrl: string;
  readonly cancelUrl: string;
  /**
   * An earlier reference whose page this purchase replaces: its open page is
   * closed first, and a paid one refuses the call with `PurchaseUnsettled`.
   */
  readonly replaces?: string;
}

export interface PurchaseRef {
  readonly reference: string;
}

export interface PurchaseStarted {
  /** The Checkout session behind `url`, at the provider. */
  readonly sessionId: string;
  /** The Checkout page; the same page for every call on one reference while it is open. */
  readonly url: string;
  readonly reused: boolean;
  /** When the page closes. */
  readonly expiresAt: Temporal.Instant;
}

/** One product a consumer buys, with the amount the provider would charge for it. */
export interface ProductOffer<ProductId extends string = string> {
  readonly productId: ProductId;
  readonly name: string;
  /** Upper-case ISO. */
  readonly currency: string;
  /** Minor units, tax included when the product's price includes it; `null` when not `available`. */
  readonly unitAmount: number | null;
  /** False when `purchase` would refuse it with `ProductUnavailable`, or when its price names no amount. */
  readonly available: boolean;
}

export interface PurchaseView<ProductId extends string = string> {
  readonly reference: string;
  readonly productId: ProductId;
  /** `expired` for an open purchase whose page has closed, before any write says so. */
  readonly status: PurchaseStatus;
  readonly acknowledgedStatus: PurchaseStatus | null;
  readonly currency: string;
  /** Minor units, tax included; `null` until paid. */
  readonly amountTotal: number | null;
  readonly amountTax: number | null;
  readonly amountRefundedByPerson: number;
  readonly expiresAt: Temporal.Instant;
}

export type RefundAnswer = "refunding" | "refunded" | "refund_failed" | "refunded_by_person";

export type PurchaseError =
  | UnknownProduct
  | ReturnUrlRefused
  | ProductUnavailable
  | ReferenceUsed
  | ReferenceRetryChanged
  | PurchaseUnsettled
  | BillingStorageError
  | BillingProviderError;

export type ApplyError = AccessBusy | AccessHookError | BillingStorageError;

export type ForgetError = ApplyError | BillingProviderError;

/**
 * One consumer's purchase calls, from `Billing.forConsumer`. Each reads and
 * writes that consumer's purchases only; another consumer's reference does
 * not exist to them.
 */
export interface PurchaseCalls<ProductId extends string = string> {
  /**
   * Every product this consumer buys, priced by the check and the cache
   * `purchase` uses, with at most one provider call. Empty when nothing is sold.
   */
  products(): Effect.Effect<readonly ProductOffer<ProductId>[], BillingProviderError>;
  /**
   * Opens, or answers again, the Checkout page for one purchase. One page per
   * reference: a retry answers the open page, and a reference whose page
   * closed is spent.
   */
  purchase(input: PurchaseInput<ProductId>): Effect.Effect<PurchaseStarted, PurchaseError>;
  /** Database only. */
  purchaseStatus(
    input: PurchaseRef,
  ): Effect.Effect<PurchaseView<ProductId>, PurchaseNotFound | BillingStorageError>;
  /**
   * The consumer has delivered what was paid for: `paid` becomes `completed`,
   * after which it can no longer be refunded through billing. A repeat
   * changes nothing. Notifies no one.
   */
  completePurchase(
    input: PurchaseRef,
  ): Effect.Effect<
    { readonly status: "completed" },
    PurchaseNotFound | PurchaseStateRefused | BillingStorageError
  >;
  /**
   * Refunds a `paid` purchase in full, once. Answers where the refund stands;
   * a Stripe failure leaves it `refunding` for the cron, never an error. A
   * repeat makes no Stripe call.
   */
  refundPurchase(
    input: PurchaseRef,
  ): Effect.Effect<
    { readonly status: RefundAnswer },
    PurchaseNotFound | PurchaseStateRefused | BillingStorageError
  >;
  /**
   * Records that the consumer has acted on a waiting status (`paid`,
   * `refunded`, `refund_failed`, `refunded_by_person`), which stops its
   * re-send. `acknowledged` is false when the purchase has moved on.
   */
  acknowledgePurchase(
    input: PurchaseRef & { readonly status: PurchaseStatus },
  ): Effect.Effect<
    { readonly status: PurchaseStatus; readonly acknowledged: boolean },
    PurchaseNotFound | AcknowledgementRefused | BillingStorageError
  >;
  /**
   * Erasure. Deletes the purchase's row: its reference, Stripe ids and
   * amounts. True when the reference held a purchase and now holds none;
   * false when it held none. Refuses an `open` or `refunding` purchase with
   * `PurchaseStateRefused`, since money may still move on it: an open page
   * closes by its expiry, and the cron settles a refund.
   */
  forgetPurchase(
    input: PurchaseRef,
  ): Effect.Effect<boolean, PurchaseStateRefused | BillingStorageError>;
}

/** The ids of the products one consumer buys. */
export type ProductIdFor<Product extends AnyProduct, Consumer extends string> = Extract<
  Product,
  { readonly consumer: Consumer }
>["id"];

export interface Billing<
  PlanId extends string,
  FeatureId extends string,
  Product extends AnyProduct = never,
> {
  checkout(
    input: CheckoutInput<PlanId>,
  ): Effect.Effect<{ readonly url: string; readonly reused: boolean }, CheckoutError>;
  portal(input: {
    readonly customerRef: string;
    readonly returnUrl: string;
  }): Effect.Effect<{ readonly url: string }, PortalError>;
  /** Every plan with its amounts, currencies and tax behaviour as Stripe has them. Cached. */
  catalogue(): Effect.Effect<readonly CatalogueEntry<PlanId>[], BillingProviderError>;
  /** Database only. */
  check(
    customerRef: string,
    featureId: FeatureId,
  ): Effect.Effect<FeatureAccess, UnknownFeature | BillingStorageError>;
  /** Database only. */
  status(customerRef: string): Effect.Effect<BillingStatus<PlanId, FeatureId>, BillingStorageError>;
  /** Never fails: every outcome is a status code Stripe acts on. */
  handleWebhook(request: Request): Effect.Effect<WebhookResult>;
  grant(input: GrantInput<FeatureId>): Effect.Effect<void, UnknownFeature | ApplyError>;
  revokeGrant(input: {
    readonly customerRef: string;
    readonly featureId: FeatureId;
  }): Effect.Effect<boolean, UnknownFeature | ApplyError>;
  /** Cron, before `sweepAccess`: re-fetch subscriptions whose stored state may be stale. */
  reconcile(input: { readonly limit: number }): Effect.Effect<ReconcileReport, BillingStorageError>;
  /**
   * Cron: checks up to `checkLimit` due purchases (open past their page's
   * expiry, refunds to retry or watch), then sends up to `resendLimit`
   * unacknowledged changes to `onPurchaseChanges` again. With no products,
   * touches nothing.
   */
  reconcilePurchases(input: {
    readonly checkLimit: number;
    readonly resendLimit: number;
  }): Effect.Effect<PurchaseReconcileReport, BillingStorageError>;
  /** Cron, after `reconcile`: re-apply access for customers whose boundary has passed. */
  sweepAccess(input: { readonly limit: number }): Effect.Effect<SweepReport, BillingStorageError>;
  /** One-shot: apply the current decision to each ref, creating rows as needed. */
  reapplyAll(input: { readonly customerRefs: readonly string[] }): Effect.Effect<ReapplyReport>;
  /**
   * Deletes up to `limit` webhook event claims received before `before`, oldest
   * first, and answers how many. A run that answers `limit` left more behind.
   */
  pruneWebhookEvents(input: {
    readonly before: Temporal.Instant;
    readonly limit: number;
  }): Effect.Effect<number, BillingStorageError>;
  /**
   * Erasure. Under the customer's access lease, hands `onAccess` a final
   * decision denying every feature, deletes the customer at Stripe, which ends
   * its subscriptions, and only then deletes its grants, subscriptions and row
   * in one batch. True when the ref held a row and now holds none; false when
   * it held none. Fails like `grant` when the lease stays busy or the hook
   * fails, and with `BillingProviderError` when Stripe refuses the delete; a
   * failure leaves every row, so calling again finishes the erasure.
   */
  forgetCustomer(input: { readonly customerRef: string }): Effect.Effect<boolean, ForgetError>;
  /**
   * The purchase calls of one consumer, typed to the consumers the configured
   * products name. The consumer is fixed here, never taken from a call's
   * input; a host serving several consumers picks it from who is calling.
   */
  forConsumer<Consumer extends Product["consumer"]>(
    consumer: Consumer,
  ): PurchaseCalls<ProductIdFor<Product, Consumer>>;
}
