import { Effect, Option, Schema } from "effect";

import { fromEpochSeconds, toEpochSeconds } from "../clock";
import { BillingProviderError, WebhookSignatureError } from "../errors";
import type {
  BillingProvider,
  PaymentCheckoutInput,
  ProviderCheckoutSession,
  ProviderEvent,
  ProviderPaymentSession,
  ProviderPrice,
  ProviderRefund,
  ProviderSubscription,
  RefundStatus,
  SubscriptionCheckoutInput,
} from "../provider/port";
import {
  createStripeRequest,
  STRIPE_CALL_TIMEOUT_MS,
  type StripeFormParams,
  type StripeRequestConfig,
} from "./http";
import { decodeStripe, stripeCall } from "./instrument";
import { invoiceSubscriptionId, paidPeriodOf } from "./paid-period";
import {
  StripeCheckoutSession,
  StripeDeleted,
  StripeEventEnvelope,
  StripeIdOnly,
  StripeInvoice,
  StripePaymentIntent,
  StripePaymentSession,
  StripePortalSession,
  StripePriceList,
  StripeRefund,
  StripeRefundEventObject,
  StripeRefundList,
  StripeSubscription,
  type StripePrice,
} from "./schemas";
import { verifyStripeWebhook } from "./verify";

/** Stripe allows at most this many `lookup_keys` in one price list call. */
export const LOOKUP_KEYS_PER_CALL = 10;

export interface StripeProviderConfig extends StripeRequestConfig {
  /** This endpoint's signing secret. `null` refuses every delivery. */
  readonly webhookSecret: string | null;
}

const moment = (seconds: number | null | undefined) =>
  typeof seconds === "number" ? fromEpochSeconds(seconds) : null;

const str = (value: string | null | undefined) =>
  typeof value === "string" && value !== "" ? value : null;

export function toProviderPrice(price: StripePrice): ProviderPrice {
  const options: Record<string, { unitAmount: number | null; taxBehavior: string | null }> = {};
  for (const [currency, option] of Object.entries(price.currency_options ?? {})) {
    if (currency === price.currency) continue;
    options[currency.toUpperCase()] = {
      unitAmount: option.unit_amount ?? null,
      taxBehavior: option.tax_behavior ?? null,
    };
  }
  return {
    id: price.id,
    active: price.active,
    lookupKey: str(price.lookup_key),
    productId: price.product,
    planIdMetadata: str(price.metadata?.plan_id),
    productIdMetadata: str(price.metadata?.product_id),
    currency: price.currency.toUpperCase(),
    unitAmount: price.unit_amount ?? null,
    taxBehavior: str(price.tax_behavior),
    interval: str(price.recurring?.interval),
    currencyOptions: options,
  };
}

const chunk = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

function checkoutForm(input: SubscriptionCheckoutInput): StripeFormParams {
  const { tax } = input;
  return {
    mode: "subscription",
    customer: input.customerId,
    client_reference_id: input.clientReferenceId,
    line_items: [{ price: input.priceId, quantity: 1 }],
    currency: input.currency.toLowerCase(),
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    subscription_data:
      input.trialDays === null ? undefined : { trial_period_days: input.trialDays },
    automatic_tax: tax.automatic ? { enabled: true } : undefined,
    tax_id_collection: tax.collectTaxIds
      ? { enabled: true, required: tax.requireTaxId ? "if_supported" : undefined }
      : undefined,
    customer_update:
      tax.automatic || tax.collectTaxIds
        ? {
            address: tax.automatic ? "auto" : undefined,
            name: tax.collectTaxIds ? "auto" : undefined,
          }
        : undefined,
  };
}

function paymentCheckoutForm(input: PaymentCheckoutInput): StripeFormParams {
  return {
    mode: "payment",
    line_items: [{ price: input.priceId, quantity: 1 }],
    currency: input.currency.toLowerCase(),
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: input.purchaseId,
    metadata: { billing_purchase: input.purchaseId },
    payment_intent_data: { metadata: { billing_purchase: input.purchaseId } },
    payment_method_types: ["card"],
    automatic_tax: input.automaticTax ? { enabled: true } : undefined,
    expires_at: toEpochSeconds(input.expiresAt),
    submit_type: "pay",
  };
}

const SESSION_STATUSES: ReadonlySet<string> = new Set(["open", "complete", "expired"]);

const sessionStatus = (
  status: string | null | undefined,
): Effect.Effect<ProviderCheckoutSession["status"], BillingProviderError> =>
  typeof status === "string" && SESSION_STATUSES.has(status)
    ? Effect.succeed(status as ProviderCheckoutSession["status"])
    : Effect.fail(new BillingProviderError({ reason: "unexpected_payload" }));

const REFUND_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "requires_action",
  "succeeded",
  "failed",
  "canceled",
]);

const toProviderRefund = (refund: StripeRefund): ProviderRefund => ({
  id: refund.id,
  status:
    typeof refund.status === "string" && REFUND_STATUSES.has(refund.status)
      ? (refund.status as RefundStatus)
      : "pending",
  amount: refund.amount ?? 0,
  purchaseId: str(refund.metadata?.billing_purchase),
});

const toPaymentSession = (
  session: typeof StripePaymentSession.Type,
  status: ProviderPaymentSession["status"],
): ProviderPaymentSession => {
  const intent = session.payment_intent;
  const charge = typeof intent === "object" && intent !== null ? intent.latest_charge : null;
  return {
    id: session.id,
    status,
    paymentStatus: str(session.payment_status),
    purchaseId: str(session.metadata?.billing_purchase),
    amountTotal: session.amount_total ?? null,
    amountTax: session.total_details?.amount_tax ?? null,
    currency: typeof session.currency === "string" ? session.currency.toUpperCase() : null,
    paymentIntentId: typeof intent === "string" ? str(intent) : (intent?.id ?? null),
    amountRefunded:
      typeof charge === "object" && charge !== null ? (charge.amount_refunded ?? 0) : 0,
  };
};

const decodeRefundObject = Schema.decodeUnknownOption(StripeRefundEventObject);

export function createStripeProvider(config: StripeProviderConfig): BillingProvider {
  const request = createStripeRequest(config);

  const toSubscription = (raw: typeof StripeSubscription.Type): ProviderSubscription | null => {
    const item = raw.items.data[0];
    if (!item) return null;
    return {
      id: raw.id,
      customerId: raw.customer,
      status: raw.status,
      currency: raw.currency.toUpperCase(),
      priceId: item.price.id,
      productId: item.price.product,
      planIdMetadata: str(item.price.metadata?.plan_id),
      interval: str(item.price.recurring?.interval),
      currentPeriodStart: moment(item.current_period_start),
      currentPeriodEnd: moment(item.current_period_end),
      trialEnd: moment(raw.trial_end),
      cancelAtPeriodEnd: raw.cancel_at_period_end === true,
      latestInvoiceId: str(raw.latest_invoice),
    };
  };

  const decodeEvent = (
    raw: unknown,
  ): Effect.Effect<ProviderEvent, WebhookSignatureError | BillingProviderError> =>
    Effect.gen(function* () {
      const envelope = yield* decodeStripe(StripeEventEnvelope)(raw).pipe(
        Effect.mapError(() => new WebhookSignatureError({ reason: "malformed" })),
      );
      const base = { id: envelope.id, type: envelope.type };
      if (str(envelope.account) !== null) return { kind: "connect", ...base } as const;
      const object = envelope.data.object;
      switch (envelope.type) {
        case "checkout.session.completed": {
          const session = yield* decodeStripe(StripeCheckoutSession)(object);
          return {
            kind: "checkout_completed",
            ...base,
            sessionId: session.id,
            mode: session.mode ?? "",
            customerId: str(session.customer),
            subscriptionId: str(session.subscription),
          } as const;
        }
        case "checkout.session.expired": {
          const session = yield* decodeStripe(StripeCheckoutSession)(object);
          return {
            kind: "checkout_expired",
            ...base,
            sessionId: session.id,
            mode: session.mode ?? "",
            customerId: str(session.customer),
          } as const;
        }
        case "refund.failed": {
          const refund = decodeRefundObject(object);
          if (Option.isNone(refund)) return { kind: "ignored", ...base } as const;
          return {
            kind: "refund_failed",
            ...base,
            refundId: refund.value.id,
            paymentIntentId: refund.value.payment_intent,
          } as const;
        }
        case "charge.refunded": {
          const charge = decodeRefundObject(object);
          if (Option.isNone(charge)) return { kind: "ignored", ...base } as const;
          return {
            kind: "charge_refunded",
            ...base,
            paymentIntentId: charge.value.payment_intent,
          } as const;
        }
        case "customer.subscription.created":
        case "customer.subscription.updated":
        case "customer.subscription.deleted":
        case "customer.subscription.paused":
        case "customer.subscription.resumed":
        case "customer.subscription.trial_will_end": {
          const sub = yield* decodeStripe(StripeIdOnly)(object);
          return { kind: "subscription", ...base, subscriptionId: sub.id } as const;
        }
        case "invoice.paid":
        case "invoice.payment_failed": {
          const invoice = yield* decodeStripe(StripeInvoice)(object);
          const subscriptionId = invoiceSubscriptionId(invoice);
          if (subscriptionId === null) return { kind: "ignored", ...base } as const;
          if (envelope.type === "invoice.payment_failed") {
            return { kind: "subscription", ...base, subscriptionId } as const;
          }
          return {
            kind: "invoice_paid",
            ...base,
            subscriptionId,
            paidPeriod: paidPeriodOf(invoice, subscriptionId),
          } as const;
        }
        default: {
          return { kind: "ignored", ...base } as const;
        }
      }
    });

  return {
    callTimeoutMs: config.timeoutMs ?? STRIPE_CALL_TIMEOUT_MS,
    createCustomer: (input) =>
      stripeCall(
        "create_customer",
        request(
          "POST",
          "/v1/customers",
          { metadata: { billing_customer: input.billingCustomerId } },
          { idempotencyKey: input.idempotencyKey },
        ).pipe(
          Effect.flatMap(decodeStripe(StripeIdOnly)),
          Effect.map((customer) => ({ id: customer.id })),
        ),
      ),

    deleteCustomer: (id) =>
      stripeCall(
        "delete_customer",
        request("DELETE", `/v1/customers/${encodeURIComponent(id)}`).pipe(
          Effect.flatMap(decodeStripe(StripeDeleted)),
          Effect.flatMap((deleted) =>
            deleted.deleted === true
              ? Effect.void
              : Effect.fail(new BillingProviderError({ reason: "not_deleted" })),
          ),
          Effect.catchTag("StripeError", (error) =>
            error.status === 404 ? Effect.void : Effect.fail(error),
          ),
        ),
      ),

    listPrices: (lookupKeys) =>
      stripeCall(
        "list_prices",
        Effect.forEach(
          chunk(lookupKeys, LOOKUP_KEYS_PER_CALL),
          (keys) =>
            request("GET", "/v1/prices", {
              lookup_keys: keys,
              active: true,
              expand: ["data.currency_options"],
              limit: 100,
            }).pipe(Effect.flatMap(decodeStripe(StripePriceList))),
          { concurrency: 4 },
        ).pipe(Effect.map((pages) => pages.flatMap((page) => page.data.map(toProviderPrice)))),
      ),

    createSubscriptionCheckout: (input) =>
      stripeCall(
        "create_checkout_session",
        request("POST", "/v1/checkout/sessions", checkoutForm(input), {
          idempotencyKey: input.idempotencyKey,
        }).pipe(
          Effect.flatMap(decodeStripe(StripeCheckoutSession)),
          Effect.flatMap((session) =>
            session.url
              ? Effect.succeed({ id: session.id, url: session.url })
              : Effect.fail(new BillingProviderError({ reason: "unexpected_payload" })),
          ),
        ),
      ),

    retrieveCheckoutSession: (id) =>
      stripeCall(
        "retrieve_checkout_session",
        request("GET", `/v1/checkout/sessions/${encodeURIComponent(id)}`).pipe(
          Effect.flatMap(decodeStripe(StripeCheckoutSession)),
          Effect.flatMap((session) =>
            sessionStatus(session.status).pipe(
              Effect.map((status) => ({ id: session.id, status, url: str(session.url) })),
            ),
          ),
        ),
      ),

    expireCheckoutSession: (id) =>
      stripeCall(
        "expire_checkout_session",
        request(
          "POST",
          `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`,
          {},
          { idempotencyKey: `billing-checkout-expire-${id}` },
        ).pipe(
          Effect.flatMap(decodeStripe(StripeCheckoutSession)),
          Effect.flatMap((session) =>
            session.status === "expired"
              ? Effect.void
              : Effect.fail(new BillingProviderError({ reason: "not_expired" })),
          ),
        ),
      ),

    createPaymentCheckout: (input) =>
      stripeCall(
        "create_checkout_session",
        request("POST", "/v1/checkout/sessions", paymentCheckoutForm(input), {
          idempotencyKey: input.idempotencyKey,
        }).pipe(
          Effect.flatMap(decodeStripe(StripeCheckoutSession)),
          Effect.flatMap((session) =>
            session.url
              ? Effect.succeed({ id: session.id, url: session.url })
              : Effect.fail(new BillingProviderError({ reason: "unexpected_payload" })),
          ),
        ),
      ),

    readPaymentSession: (id) =>
      stripeCall(
        "retrieve_checkout_session",
        request("GET", `/v1/checkout/sessions/${encodeURIComponent(id)}`, {
          expand: ["payment_intent.latest_charge"],
        }).pipe(
          Effect.flatMap(decodeStripe(StripePaymentSession)),
          Effect.flatMap((session) =>
            sessionStatus(session.status).pipe(
              Effect.map((status) => toPaymentSession(session, status)),
            ),
          ),
        ),
      ),

    listRefunds: (paymentIntentId) =>
      stripeCall(
        "list_refunds",
        request("GET", "/v1/refunds", { payment_intent: paymentIntentId, limit: 100 }).pipe(
          Effect.flatMap(decodeStripe(StripeRefundList)),
          Effect.map((page) => ({
            refunds: page.data.map(toProviderRefund),
            hasMore: page.has_more === true,
          })),
        ),
      ),

    createRefund: (input) =>
      stripeCall(
        "create_refund",
        request(
          "POST",
          "/v1/refunds",
          {
            payment_intent: input.paymentIntentId,
            reason: "requested_by_customer",
            metadata: { billing_purchase: input.purchaseId },
          },
          { idempotencyKey: input.idempotencyKey },
        ).pipe(Effect.flatMap(decodeStripe(StripeRefund)), Effect.map(toProviderRefund)),
      ),

    retrieveRefund: (id) =>
      stripeCall(
        "retrieve_refund",
        request("GET", `/v1/refunds/${encodeURIComponent(id)}`).pipe(
          Effect.flatMap(decodeStripe(StripeRefund)),
          Effect.map(toProviderRefund),
          Effect.catchTag("StripeError", (error) =>
            error.status === 404 ? Effect.succeed(null) : Effect.fail(error),
          ),
        ),
      ),

    retrievePaymentIntent: (id) =>
      stripeCall(
        "retrieve_payment_intent",
        request("GET", `/v1/payment_intents/${encodeURIComponent(id)}`).pipe(
          Effect.flatMap(decodeStripe(StripePaymentIntent)),
          Effect.map((intent) => ({ purchaseId: str(intent.metadata?.billing_purchase) })),
          Effect.catchTag("StripeError", (error) =>
            error.status === 404 ? Effect.succeed(null) : Effect.fail(error),
          ),
        ),
      ),

    createPortalSession: (input) =>
      stripeCall(
        "create_portal_session",
        request("POST", "/v1/billing_portal/sessions", {
          customer: input.customerId,
          return_url: input.returnUrl,
          configuration: input.configuration,
        }).pipe(
          Effect.flatMap(decodeStripe(StripePortalSession)),
          Effect.flatMap((session) =>
            session.url
              ? Effect.succeed({ url: session.url })
              : Effect.fail(new BillingProviderError({ reason: "unexpected_payload" })),
          ),
        ),
      ),

    retrieveSubscription: (id) =>
      stripeCall(
        "retrieve_subscription",
        request("GET", `/v1/subscriptions/${encodeURIComponent(id)}`).pipe(
          Effect.flatMap(decodeStripe(StripeSubscription)),
          Effect.map(toSubscription),
          Effect.catchTag("StripeError", (error) =>
            error.status === 404 ? Effect.succeed(null) : Effect.fail(error),
          ),
        ),
      ),

    retrieveInvoicePaidPeriod: (invoiceId, subscriptionId) =>
      stripeCall(
        "retrieve_invoice",
        request("GET", `/v1/invoices/${encodeURIComponent(invoiceId)}`).pipe(
          Effect.flatMap(decodeStripe(StripeInvoice)),
          Effect.map((invoice) => paidPeriodOf(invoice, subscriptionId)),
        ),
      ),

    verifyWebhook: (input) =>
      verifyStripeWebhook({
        payload: input.payload,
        signatureHeader: input.headers.get("stripe-signature"),
        secret: config.webhookSecret,
        now: toEpochSeconds(input.now),
      }).pipe(
        Effect.mapError((error) => new WebhookSignatureError({ reason: error.reason })),
        Effect.flatMap(decodeEvent),
      ),
  };
}
