import type { AnyPlan, AnyProduct } from "@shared/billing";
import type { Temporal } from "@shared/temporal";

import { TEST_PLANS } from "./catalogue";

export interface StripeCall {
  readonly method: string;
  readonly path: string;
  /** The query string, where GET and DELETE parameters go. */
  readonly query: URLSearchParams;
  /** The decoded form body, keys as Stripe reads them (`a[b]`). */
  readonly form: Readonly<Record<string, string>>;
}

type Json = Record<string, unknown>;
type Intercept = (call: StripeCall) => Promise<Response | undefined> | Response | undefined;

export const WEBHOOK_SECRET = "whsec_billing_api_test";

const error = (status: number, code: string) =>
  Response.json({ error: { code, message: `scripted ${code}` } }, { status });

const priceOf = (plan: AnyPlan): Json => {
  const options = Object.fromEntries(
    Object.entries(plan.price.amounts).map(([currency, amount]) => [
      currency.toLowerCase(),
      { unit_amount: amount, tax_behavior: plan.price.taxBehavior },
    ]),
  );
  return {
    id: `price_${plan.id}`,
    object: "price",
    active: true,
    currency: plan.price.defaultCurrency.toLowerCase(),
    unit_amount: plan.price.amounts[plan.price.defaultCurrency],
    tax_behavior: plan.price.taxBehavior,
    lookup_key: plan.lookupKey,
    product: `billing_${plan.id}`,
    metadata: { plan_id: plan.id },
    recurring: { interval: plan.price.interval },
    currency_options: options,
  };
};

const productPriceOf = (product: AnyProduct): Json => {
  const currency = product.price.currency.toLowerCase();
  return {
    id: `price_${product.id}`,
    object: "price",
    active: true,
    currency,
    unit_amount: product.price.amount,
    tax_behavior: product.price.taxBehavior,
    lookup_key: product.lookupKey,
    product: `billing_${product.id}`,
    metadata: { product_id: product.id },
    recurring: null,
    currency_options: {
      [currency]: { unit_amount: product.price.amount, tax_behavior: product.price.taxBehavior },
    },
  };
};

/** A subscription on the monthly plan, as Stripe answers a retrieve. */
export const subscriptionJson = (input: {
  readonly id: string;
  readonly customer: string;
  readonly status?: string;
  readonly periodStart: number;
  readonly periodEnd: number;
  readonly latestInvoice?: string;
}): Json => ({
  id: input.id,
  object: "subscription",
  customer: input.customer,
  status: input.status ?? "active",
  currency: "aud",
  cancel_at_period_end: false,
  trial_end: null,
  latest_invoice: input.latestInvoice ?? null,
  items: {
    object: "list",
    data: [
      {
        id: `si_${input.id}`,
        current_period_start: input.periodStart,
        current_period_end: input.periodEnd,
        price: {
          id: "price_vendor_pro_monthly",
          product: "billing_vendor_pro_monthly",
          metadata: { plan_id: "vendor_pro_monthly" },
          recurring: { interval: "month" },
        },
      },
    ],
  },
});

/** A renewal invoice Stripe calls paid, for one period of one subscription. */
export const paidInvoiceJson = (input: {
  readonly id: string;
  readonly subscription: string;
  readonly periodStart: number;
  readonly periodEnd: number;
}): Json => ({
  id: input.id,
  object: "invoice",
  status: "paid",
  billing_reason: "subscription_cycle",
  total: 4900,
  parent: {
    type: "subscription_details",
    subscription_details: { subscription: input.subscription },
  },
  lines: {
    object: "list",
    data: [
      {
        amount: 4900,
        period: { start: input.periodStart, end: input.periodEnd },
        parent: {
          type: "subscription_item_details",
          subscription_item_details: { subscription: input.subscription, proration: false },
        },
      },
    ],
  },
});

export function scriptedStripe(
  plans: readonly AnyPlan[] = TEST_PLANS,
  products: readonly AnyProduct[] = [],
) {
  const calls: StripeCall[] = [];
  const customers = new Set<string>();
  const subscriptions = new Map<string, Json>();
  const invoices = new Map<string, Json>();
  const sessions = new Map<string, Json>();
  const paymentIntents = new Map<string, Json>();
  const refunds: Json[] = [];
  const prices = [...plans.map(priceOf), ...products.map(productPriceOf)];
  let seq = 0;
  let intercept: Intercept = () => undefined;

  const chargeOf = (intent: Json) => intent.latest_charge as Json;

  const route = (call: StripeCall): Response => {
    const { method, path, form } = call;
    if (method === "GET" && path === "/v1/prices") {
      return Response.json({ object: "list", data: prices, has_more: false });
    }
    if (method === "POST" && path === "/v1/customers") {
      const id = `cus_${++seq}`;
      customers.add(id);
      return Response.json({ id, object: "customer" });
    }
    const customer = /^\/v1\/customers\/([^/]+)$/.exec(path);
    if (method === "DELETE" && customer !== null) {
      const id = decodeURIComponent(customer[1] ?? "");
      if (!customers.delete(id)) return error(404, "resource_missing");
      return Response.json({ id, object: "customer", deleted: true });
    }
    if (method === "POST" && path === "/v1/checkout/sessions") {
      const id = `cs_${++seq}`;
      const price = prices.find((p) => p.id === form["line_items[0][price]"]);
      const session: Json = {
        id,
        object: "checkout.session",
        status: "open",
        url: `https://checkout.stripe.test/${id}`,
        mode: form.mode,
        customer: form.customer ?? null,
        subscription: null,
        metadata:
          form["metadata[billing_purchase]"] === undefined
            ? {}
            : { billing_purchase: form["metadata[billing_purchase]"] },
        currency: form.currency ?? null,
        payment_status: "unpaid",
        amount_total: price === undefined ? null : Number(price.unit_amount),
        total_details: { amount_tax: 0 },
        payment_intent: null,
      };
      sessions.set(id, session);
      return Response.json(session);
    }
    const expire = /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/.exec(path);
    if (method === "POST" && expire !== null) {
      const session = sessions.get(decodeURIComponent(expire[1] ?? ""));
      if (session === undefined) return error(404, "resource_missing");
      if (session.status !== "open") return error(400, "checkout_session_not_open");
      Object.assign(session, { status: "expired", url: null });
      return Response.json(session);
    }
    const checkoutSession = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(path);
    if (method === "GET" && checkoutSession !== null) {
      const session = sessions.get(decodeURIComponent(checkoutSession[1] ?? ""));
      if (session === undefined) return error(404, "resource_missing");
      const intent =
        typeof session.payment_intent === "string"
          ? paymentIntents.get(session.payment_intent)
          : undefined;
      const expanded = [...call.query.values()].includes("payment_intent.latest_charge");
      return Response.json(expanded && intent ? { ...session, payment_intent: intent } : session);
    }
    const paymentIntent = /^\/v1\/payment_intents\/([^/]+)$/.exec(path);
    if (method === "GET" && paymentIntent !== null) {
      const intent = paymentIntents.get(decodeURIComponent(paymentIntent[1] ?? ""));
      return intent === undefined ? error(404, "resource_missing") : Response.json(intent);
    }
    if (method === "GET" && path === "/v1/refunds") {
      const intent = call.query.get("payment_intent");
      return Response.json({
        object: "list",
        data: refunds.filter((refund) => intent === null || refund.payment_intent === intent),
        has_more: false,
      });
    }
    if (method === "POST" && path === "/v1/refunds") {
      const intent = paymentIntents.get(form.payment_intent ?? "");
      if (intent === undefined) return error(404, "resource_missing");
      const charge = chargeOf(intent);
      if (Number(charge.amount_refunded) >= Number(intent.amount)) {
        return error(400, "charge_already_refunded");
      }
      const refund: Json = {
        id: `re_${++seq}`,
        object: "refund",
        amount: Number(intent.amount) - Number(charge.amount_refunded),
        status: "succeeded",
        payment_intent: intent.id,
        metadata:
          form["metadata[billing_purchase]"] === undefined
            ? {}
            : { billing_purchase: form["metadata[billing_purchase]"] },
      };
      charge.amount_refunded = Number(intent.amount);
      refunds.unshift(refund);
      return Response.json(refund);
    }
    if (method === "POST" && path === "/v1/billing_portal/sessions") {
      return Response.json({ id: `bps_${++seq}`, url: `https://billing.stripe.test/p/${seq}` });
    }
    const subscription = /^\/v1\/subscriptions\/([^/]+)$/.exec(path);
    if (method === "GET" && subscription !== null) {
      const found = subscriptions.get(decodeURIComponent(subscription[1] ?? ""));
      return found === undefined ? error(404, "resource_missing") : Response.json(found);
    }
    const invoice = /^\/v1\/invoices\/([^/]+)$/.exec(path);
    if (method === "GET" && invoice !== null) {
      const found = invoices.get(decodeURIComponent(invoice[1] ?? ""));
      return found === undefined ? error(404, "resource_missing") : Response.json(found);
    }
    return error(404, "unscripted_route");
  };

  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const body = typeof init?.body === "string" ? new URLSearchParams(init.body) : undefined;
    const call: StripeCall = {
      method: init?.method ?? "GET",
      path: url.pathname,
      query: url.searchParams,
      form: Object.fromEntries(body?.entries() ?? []),
    };
    calls.push(call);
    return (await intercept(call)) ?? route(call);
  };

  return {
    fetchImpl,
    calls,
    customers,
    subscriptions,
    invoices,
    sessions,
    paymentIntents,
    refunds,
    answer: route,
    setIntercept(fn: Intercept) {
      intercept = fn;
    },
    callsTo(method: string, path: string) {
      return calls.filter((call) => call.method === method && call.path === path);
    },
    pay(sessionId: string, input: { readonly amountTax?: number } = {}): Json {
      const session = sessions.get(sessionId);
      if (session === undefined) throw new Error(`scripted stripe: no session ${sessionId}`);
      const intentId = `pi_${++seq}`;
      paymentIntents.set(intentId, {
        id: intentId,
        object: "payment_intent",
        amount: Number(session.amount_total ?? 0),
        metadata: session.metadata,
        latest_charge: { id: `ch_${intentId}`, object: "charge", amount_refunded: 0 },
      });
      Object.assign(session, {
        status: "complete",
        payment_status: "paid",
        payment_intent: intentId,
        url: null,
        total_details: { amount_tax: input.amountTax ?? 0 },
      });
      return structuredClone(session);
    },
    addPaymentIntent(id: string, purchaseId: string, amount: number) {
      paymentIntents.set(id, {
        id,
        object: "payment_intent",
        amount,
        metadata: { billing_purchase: purchaseId },
        latest_charge: { id: `ch_${id}`, object: "charge", amount_refunded: 0 },
      });
    },
    personRefund(paymentIntentId: string, amount: number) {
      const intent = paymentIntents.get(paymentIntentId);
      if (intent === undefined)
        throw new Error(`scripted stripe: no payment intent ${paymentIntentId}`);
      const charge = chargeOf(intent);
      charge.amount_refunded = Number(charge.amount_refunded) + amount;
      refunds.unshift({
        id: `re_${++seq}`,
        object: "refund",
        amount,
        status: "succeeded",
        payment_intent: paymentIntentId,
        metadata: {},
      });
    },
  };
}

export type ScriptedStripe = ReturnType<typeof scriptedStripe>;

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A delivery to the Worker's webhook with exactly this body, signed as Stripe signs it. */
export async function signedDelivery(
  body: string,
  now: Temporal.Instant,
  secret = WEBHOOK_SECRET,
): Promise<Request> {
  const t = Math.floor(now.epochMilliseconds / 1000);
  return new Request("https://billing.example.test/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": `t=${t},v1=${await hmacHex(secret, `${t}.${body}`)}`,
    },
    body,
  });
}

/** A Stripe event body: its id, type and object, and `account` for a Connect event. */
export const eventBody = (event: {
  readonly id: string;
  readonly type: string;
  readonly object: Json;
  readonly account?: string;
}): string =>
  JSON.stringify({
    id: event.id,
    object: "event",
    type: event.type,
    ...(event.account === undefined ? {} : { account: event.account }),
    data: { object: event.object },
  });
