/**
 * A scripted Stripe behind `fetch`: the calls the billing Worker makes, in
 * the shape of API version `2025-03-31.basil`, with a log of every request
 * and the decoded form it carried.
 */

import { plans } from "../../src/plans";

export interface StripeCall {
  readonly method: string;
  readonly path: string;
  /** The decoded form body, keys as Stripe reads them (`a[b]`). */
  readonly form: Readonly<Record<string, string>>;
}

type Json = Record<string, unknown>;
type Intercept = (call: StripeCall) => Promise<Response | undefined> | Response | undefined;

export const WEBHOOK_SECRET = "whsec_billing_api_test";

const error = (status: number, code: string) =>
  Response.json({ error: { code, message: `scripted ${code}` } }, { status });

/** Each plan's price as synced: AUD the price's currency, INR a currency option. */
const priceOf = (plan: (typeof plans)[number]): Json => {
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

export function scriptedStripe() {
  const calls: StripeCall[] = [];
  /** The ids of the customers Stripe holds: created, and not yet deleted. */
  const customers = new Set<string>();
  const subscriptions = new Map<string, Json>();
  const invoices = new Map<string, Json>();
  let seq = 0;
  let intercept: Intercept = () => undefined;

  const route = (call: StripeCall): Response => {
    const { method, path, form } = call;
    if (method === "GET" && path === "/v1/prices") {
      return Response.json({ object: "list", data: plans.map(priceOf), has_more: false });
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
      return Response.json({
        id,
        object: "checkout.session",
        status: "open",
        url: `https://checkout.stripe.test/${id}`,
        mode: form.mode,
        customer: form.customer,
        subscription: null,
      });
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
    /** Answer a call yourself (a failure, a hang); `undefined` lets the script answer. */
    setIntercept(fn: Intercept) {
      intercept = fn;
    },
    callsTo(method: string, path: string) {
      return calls.filter((call) => call.method === method && call.path === path);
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
  now: Date,
  secret = WEBHOOK_SECRET,
): Promise<Request> {
  const t = Math.floor(now.getTime() / 1000);
  return new Request("https://billing.musubi.example.test/webhook", {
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
