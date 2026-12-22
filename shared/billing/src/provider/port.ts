import type { Temporal } from "@shared/temporal";
import type { Effect } from "effect";

import type { BillingProviderError, WebhookSignatureError } from "../errors";

export interface ProviderPrice {
  readonly id: string;
  readonly active: boolean;
  readonly lookupKey: string | null;
  readonly productId: string;
  /** `metadata.plan_id` on the price: how a price maps back to a plan. */
  readonly planIdMetadata: string | null;
  /** `metadata.product_id` on the price: how a one-time price maps back to a product. */
  readonly productIdMetadata: string | null;
  readonly currency: string;
  readonly unitAmount: number | null;
  readonly taxBehavior: string | null;
  readonly interval: string | null;
  /** Non-default currencies, keyed upper-case. */
  readonly currencyOptions: Readonly<
    Record<string, { readonly unitAmount: number | null; readonly taxBehavior: string | null }>
  >;
}

export interface ProviderSubscription {
  readonly id: string;
  readonly customerId: string;
  readonly status: string;
  readonly currency: string;
  readonly priceId: string;
  readonly productId: string;
  readonly planIdMetadata: string | null;
  readonly interval: string | null;
  readonly currentPeriodStart: Temporal.Instant | null;
  readonly currentPeriodEnd: Temporal.Instant | null;
  readonly trialEnd: Temporal.Instant | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly latestInvoiceId: string | null;
}

/** A billing period the provider has confirmed paid. */
export interface PaidPeriod {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

export interface ProviderCheckoutSession {
  readonly id: string;
  readonly status: "open" | "complete" | "expired";
  readonly url: string | null;
}

export interface SubscriptionCheckoutInput {
  readonly customerId: string;
  readonly priceId: string;
  /** Upper-case ISO; the provider sends it in its own case. */
  readonly currency: string;
  readonly successUrl: string;
  readonly cancelUrl: string;
  readonly clientReferenceId: string;
  /** `null` when the customer is not trial-eligible. */
  readonly trialDays: number | null;
  readonly tax: TaxOptions;
  readonly idempotencyKey: string;
}

/** A one-off card payment for one purchase; every field comes from the purchase row. */
export interface PaymentCheckoutInput {
  readonly purchaseId: string;
  readonly priceId: string;
  /** Upper-case ISO; the provider sends it in its own case. */
  readonly currency: string;
  readonly successUrl: string;
  readonly cancelUrl: string;
  readonly automaticTax: boolean;
  /** Whole seconds; the page closes at this instant. */
  readonly expiresAt: Temporal.Instant;
  readonly idempotencyKey: string;
}

/** A payment-mode session as read back after the buyer finished, with its charge. */
export interface ProviderPaymentSession {
  readonly id: string;
  readonly status: "open" | "complete" | "expired";
  /** `paid`, `unpaid` or `no_payment_required`; `null` when absent. */
  readonly paymentStatus: string | null;
  /** `metadata.billing_purchase`: the purchase that opened the session. */
  readonly purchaseId: string | null;
  readonly amountTotal: number | null;
  readonly amountTax: number | null;
  /** Upper-case ISO. */
  readonly currency: string | null;
  readonly paymentIntentId: string | null;
  /** The latest charge's `amount_refunded`; 0 when there is no charge yet. */
  readonly amountRefunded: number;
}

export type RefundStatus = "pending" | "requires_action" | "succeeded" | "failed" | "canceled";

export interface ProviderRefund {
  readonly id: string;
  /** A status Stripe adds later reads as `pending`: not settled either way. */
  readonly status: RefundStatus;
  readonly amount: number;
  /** `metadata.billing_purchase`: set only on a refund the package made. */
  readonly purchaseId: string | null;
}

export interface TaxOptions {
  /** Stripe Tax computes and adds tax at checkout. */
  readonly automatic: boolean;
  /** Checkout offers a tax-id field. */
  readonly collectTaxIds: boolean;
  /** A tax id is required where collection is supported for the buyer's country. */
  readonly requireTaxId: boolean;
}

/**
 * A verified webhook event, reduced to what the core acts on. `mode` on a
 * checkout event routes a one-off purchase (`payment`) apart from a
 * subscription. A refund event whose object lacks a payment intent is `ignored`.
 */
export type ProviderEvent =
  | { readonly kind: "connect"; readonly id: string; readonly type: string }
  | { readonly kind: "ignored"; readonly id: string; readonly type: string }
  | {
      readonly kind: "subscription";
      readonly id: string;
      readonly type: string;
      readonly subscriptionId: string;
    }
  | {
      readonly kind: "checkout_completed";
      readonly id: string;
      readonly type: string;
      readonly sessionId: string;
      readonly mode: string;
      readonly customerId: string | null;
      readonly subscriptionId: string | null;
    }
  | {
      readonly kind: "checkout_expired";
      readonly id: string;
      readonly type: string;
      readonly sessionId: string;
      readonly mode: string;
      readonly customerId: string | null;
    }
  | {
      readonly kind: "refund_failed";
      readonly id: string;
      readonly type: string;
      readonly refundId: string;
      readonly paymentIntentId: string;
    }
  | {
      readonly kind: "charge_refunded";
      readonly id: string;
      readonly type: string;
      readonly paymentIntentId: string;
    }
  | {
      readonly kind: "invoice_paid";
      readonly id: string;
      readonly type: string;
      readonly subscriptionId: string;
      readonly paidPeriod: PaidPeriod | null;
    };

export interface BillingProvider {
  /** The longest one call may take before it fails as a timeout. */
  readonly callTimeoutMs: number;
  createCustomer(input: {
    readonly billingCustomerId: string;
    readonly idempotencyKey: string;
  }): Effect.Effect<{ readonly id: string }, BillingProviderError>;
  /**
   * Deletes the customer and everything the provider holds for it, ending its
   * subscriptions at once. Succeeds when the provider holds no such customer,
   * so a repeat after a success succeeds too.
   */
  deleteCustomer(id: string): Effect.Effect<void, BillingProviderError>;
  /** Active prices holding these lookup keys, with every currency option. */
  listPrices(
    lookupKeys: readonly string[],
  ): Effect.Effect<readonly ProviderPrice[], BillingProviderError>;
  createSubscriptionCheckout(
    input: SubscriptionCheckoutInput,
  ): Effect.Effect<{ readonly id: string; readonly url: string }, BillingProviderError>;
  retrieveCheckoutSession(id: string): Effect.Effect<ProviderCheckoutSession, BillingProviderError>;
  /** Fails when the session is not open any more (it may have completed). */
  expireCheckoutSession(id: string): Effect.Effect<void, BillingProviderError>;
  createPaymentCheckout(
    input: PaymentCheckoutInput,
  ): Effect.Effect<{ readonly id: string; readonly url: string }, BillingProviderError>;
  /** The session with its payment intent's latest charge expanded. */
  readPaymentSession(id: string): Effect.Effect<ProviderPaymentSession, BillingProviderError>;
  /** One page of at most 100 refunds on a payment intent, newest first. */
  listRefunds(paymentIntentId: string): Effect.Effect<
    {
      readonly refunds: readonly ProviderRefund[];
      readonly hasMore: boolean;
    },
    BillingProviderError
  >;
  /**
   * Refunds the whole payment. A payment already refunded fails with
   * `code: "charge_already_refunded"`.
   */
  createRefund(input: {
    readonly paymentIntentId: string;
    readonly purchaseId: string;
    readonly idempotencyKey: string;
  }): Effect.Effect<ProviderRefund, BillingProviderError>;
  /** `null` when the provider has no such refund. */
  retrieveRefund(id: string): Effect.Effect<ProviderRefund | null, BillingProviderError>;
  /**
   * The purchase a payment intent names in `metadata.billing_purchase`
   * (`null` when it names none), or `null` when the provider has no such
   * payment intent.
   */
  retrievePaymentIntent(
    id: string,
  ): Effect.Effect<{ readonly purchaseId: string | null } | null, BillingProviderError>;
  createPortalSession(input: {
    readonly customerId: string;
    readonly returnUrl: string;
    readonly configuration: string | undefined;
  }): Effect.Effect<{ readonly url: string }, BillingProviderError>;
  /** `null` when the provider has no such subscription. */
  retrieveSubscription(
    id: string,
  ): Effect.Effect<ProviderSubscription | null, BillingProviderError>;
  /** The paid period an invoice confirms for this subscription, if any. */
  retrieveInvoicePaidPeriod(
    invoiceId: string,
    subscriptionId: string,
  ): Effect.Effect<PaidPeriod | null, BillingProviderError>;
  verifyWebhook(input: {
    readonly payload: string;
    readonly headers: Headers;
    readonly now: Temporal.Instant;
  }): Effect.Effect<ProviderEvent, WebhookSignatureError | BillingProviderError>;
}
