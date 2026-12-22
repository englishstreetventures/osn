import type { Temporal } from "@shared/temporal";

import { hmacHex } from "./stripe";

export interface StripeCall {
  readonly method: string;
  readonly path: string;
  readonly url: string;
  readonly query: URLSearchParams;
  /** The decoded form body, keys as Stripe reads them (`a[b][0]`). */
  readonly form: Record<string, string>;
  readonly headers: Headers;
}

type Json = Record<string, unknown>;
type Intercept = (call: StripeCall) => Response | undefined | Promise<Response | undefined>;

/** `a[b][0]=x` → `{ a: { b: { 0: "x" } } }`; arrays stay index-keyed objects. */
export function unflatten(form: Record<string, string>): Json {
  const out: Json = {};
  for (const [key, value] of Object.entries(form)) {
    const parts = key.replaceAll("]", "").split("[");
    let node = out;
    for (const [i, part] of parts.entries()) {
      if (i === parts.length - 1) node[part] = value;
      else node = (node[part] ??= {}) as Json;
    }
  }
  return out;
}

const error = (status: number, code: string) =>
  Response.json({ error: { code, message: `scripted ${code}` } }, { status });

export interface FakePriceInput {
  id: string;
  lookupKey: string | null;
  product: string;
  planId?: string | null;
  /** `metadata.product_id`, as the sync sets on a one-time price. */
  productId?: string;
  currency?: string;
  unitAmount?: number;
  taxBehavior?: string;
  /** `null` makes a one-time price. */
  interval?: string | null;
  active?: boolean;
  currencyOptions?: Record<string, number>;
}

export const priceJson = (p: FakePriceInput): Json => {
  const currency = (p.currency ?? "aud").toLowerCase();
  const options: Json = {
    [currency]: { unit_amount: p.unitAmount ?? 4900, tax_behavior: p.taxBehavior ?? "exclusive" },
  };
  for (const [c, amount] of Object.entries(p.currencyOptions ?? {})) {
    options[c.toLowerCase()] = { unit_amount: amount, tax_behavior: p.taxBehavior ?? "exclusive" };
  }
  const metadata: Json = {};
  if (p.planId !== null) metadata.plan_id = p.planId ?? "";
  if (p.productId !== undefined) metadata.product_id = p.productId;
  return {
    id: p.id,
    object: "price",
    active: p.active ?? true,
    currency,
    unit_amount: p.unitAmount ?? 4900,
    tax_behavior: p.taxBehavior ?? "exclusive",
    lookup_key: p.lookupKey,
    product: p.product,
    metadata,
    recurring: p.interval === null ? null : { interval: p.interval ?? "month" },
    currency_options: options,
  };
};

/** A one-time price as the sync creates it for a product. */
export const productPriceJson = (p: {
  id: string;
  productId: string;
  lookupKey: string;
  unitAmount: number;
  currency?: string;
  taxBehavior?: string;
}): Json =>
  priceJson({
    id: p.id,
    lookupKey: p.lookupKey,
    product: `billing_${p.productId}`,
    planId: null,
    productId: p.productId,
    currency: p.currency ?? "aud",
    unitAmount: p.unitAmount,
    taxBehavior: p.taxBehavior ?? "inclusive",
    interval: null,
  });

/** A `charge.refunded` object: the charge, with its payment intent. */
export const chargeJson = (paymentIntentId: string, amountRefunded = 0): Json => ({
  id: `ch_${paymentIntentId}`,
  object: "charge",
  payment_intent: paymentIntentId,
  amount_refunded: amountRefunded,
});

const SETTLED_OR_PENDING = new Set(["pending", "requires_action", "succeeded"]);

export interface FakeSubscriptionInput {
  id: string;
  customer: string;
  status?: string;
  currency?: string;
  priceId?: string;
  product?: string;
  planId?: string | null;
  interval?: string;
  periodStart?: number;
  periodEnd?: number;
  trialEnd?: number | null;
  cancelAtPeriodEnd?: boolean;
  latestInvoice?: string | null;
}

export const subscriptionJson = (s: FakeSubscriptionInput): Json => ({
  id: s.id,
  object: "subscription",
  customer: s.customer,
  status: s.status ?? "active",
  currency: (s.currency ?? "aud").toLowerCase(),
  cancel_at_period_end: s.cancelAtPeriodEnd ?? false,
  trial_end: s.trialEnd ?? null,
  latest_invoice: s.latestInvoice ?? null,
  items: {
    object: "list",
    data: [
      {
        id: `si_${s.id}`,
        current_period_start: s.periodStart ?? 1_900_000_000,
        current_period_end: s.periodEnd ?? 1_900_000_000 + 30 * 86_400,
        price: {
          id: s.priceId ?? "price_monthly",
          product: s.product ?? "billing_monthly",
          metadata: s.planId === null ? {} : { plan_id: s.planId ?? "monthly" },
          recurring: { interval: s.interval ?? "month" },
        },
      },
    ],
  },
});

export interface FakeInvoiceLine {
  amount: number;
  start: number;
  end: number;
  subscription?: string;
  proration?: boolean;
  /** `invoice_item_details` for a one-off item. */
  kind?: "subscription_item_details" | "invoice_item_details";
}

export const invoiceJson = (i: {
  id: string;
  subscription: string;
  status?: string;
  billingReason?: string;
  total?: number;
  lines: FakeInvoiceLine[];
}): Json => ({
  id: i.id,
  object: "invoice",
  status: i.status ?? "paid",
  billing_reason: i.billingReason ?? "subscription_cycle",
  total: i.total ?? i.lines.reduce((sum, l) => sum + l.amount, 0),
  customer_address: { country: "AU", postal_code: "2000" },
  customer_email: "billing@example.test",
  parent: { type: "subscription_details", subscription_details: { subscription: i.subscription } },
  lines: {
    object: "list",
    data: i.lines.map((l) => ({
      amount: l.amount,
      period: { start: l.start, end: l.end },
      parent:
        (l.kind ?? "subscription_item_details") === "subscription_item_details"
          ? {
              type: "subscription_item_details",
              subscription_item_details: {
                subscription: l.subscription ?? i.subscription,
                subscription_item: `si_${i.subscription}`,
                proration: l.proration ?? false,
              },
            }
          : { type: "invoice_item_details", invoice_item_details: { proration: false } },
    })),
  },
});

export function createFakeStripe(options: { portalPageSize?: number } = {}) {
  const prices: Json[] = [];
  const products = new Map<string, Json>();
  const portalConfigurations: Json[] = [];
  const sessions = new Map<string, Json>();
  const customers = new Set<string>();
  const subscriptions = new Map<string, Json>();
  const invoices = new Map<string, Json>();
  const idempotent = new Map<string, { readonly params: string; readonly result: Json }>();
  const inFlight = new Set<string>();
  const paymentIntents = new Map<string, Json>();
  const refunds: Json[] = [];
  const refundStatuses: string[] = [];
  const calls: StripeCall[] = [];
  let seq = 0;
  let intercept: Intercept = () => undefined;
  let hold: (call: StripeCall) => Promise<unknown> | undefined = () => undefined;

  const params = (call: StripeCall) =>
    JSON.stringify(Object.entries(call.form).toSorted(([a], [b]) => a.localeCompare(b)));

  const keyed = (call: StripeCall, make: () => Json | Response): Response => {
    const key = call.headers.get("idempotency-key");
    if (key === null) {
      const made = make();
      return made instanceof Response ? made : Response.json(made);
    }
    const scoped = `${call.path} ${key}`;
    const seen = idempotent.get(scoped);
    if (seen) {
      return seen.params === params(call)
        ? Response.json(seen.result)
        : Response.json(
            { error: { type: "idempotency_error", message: "scripted idempotency_error" } },
            { status: 400 },
          );
    }
    const made = make();
    if (made instanceof Response) return made;
    idempotent.set(scoped, { params: params(call), result: structuredClone(made) });
    return Response.json(made);
  };

  const chargeOf = (intent: Json) => intent.latest_charge as Json;

  const addRefund = (intent: Json, input: { amount?: number; status: string; metadata: Json }) => {
    const charge = chargeOf(intent);
    const amount = input.amount ?? Number(intent.amount) - Number(charge.amount_refunded);
    const refund: Json = {
      id: `re_${++seq}`,
      object: "refund",
      amount,
      status: input.status,
      payment_intent: intent.id,
      metadata: input.metadata,
    };
    if (SETTLED_OR_PENDING.has(input.status))
      charge.amount_refunded = Number(charge.amount_refunded) + amount;
    refunds.unshift(refund);
    return refund;
  };

  const route = (call: StripeCall): Response => {
    const { method, path } = call;
    const body = unflatten(call.form);
    let m: RegExpMatchArray | null;

    if (method === "GET" && path === "/v1/prices") {
      const keys = new Set(
        [...call.query.entries()].filter(([k]) => k.startsWith("lookup_keys[")).map(([, v]) => v),
      );
      const expanded = [...call.query.entries()].some(
        ([k, v]) => k.startsWith("expand[") && v === "data.currency_options",
      );
      const active = call.query.get("active");
      const data = prices
        .filter(
          (p) => keys.has(String(p.lookup_key)) && (active === null || String(p.active) === active),
        )
        .map((p) => {
          if (expanded) return p;
          const { currency_options: _omitted, ...rest } = p;
          return rest;
        });
      return Response.json({ object: "list", data, has_more: false });
    }
    if (method === "POST" && path === "/v1/customers") {
      return keyed(call, () => {
        const customer = { id: `cus_${++seq}`, object: "customer" };
        customers.add(customer.id);
        return customer;
      });
    }
    if ((m = path.match(/^\/v1\/customers\/([^/]+)$/)) && method === "DELETE") {
      const id = decodeURIComponent(m[1]!);
      if (!customers.delete(id)) return error(404, "resource_missing");
      return Response.json({ id, object: "customer", deleted: true });
    }
    if (method === "POST" && path === "/v1/checkout/sessions") {
      return keyed(call, () => {
        const id = `cs_${++seq}`;
        const lineItem = (body.line_items as Json | undefined)?.["0"] as Json | undefined;
        const price = prices.find((p) => p.id === lineItem?.price);
        const session: Json = {
          id,
          object: "checkout.session",
          status: "open",
          url: `https://checkout.stripe.test/${id}`,
          mode: String(body.mode),
          customer: typeof body.customer === "string" ? body.customer : null,
          subscription: null,
          client_reference_id: body.client_reference_id ?? null,
          metadata: body.metadata ?? {},
          currency: body.currency ?? null,
          expires_at: body.expires_at === undefined ? null : Number(body.expires_at),
          payment_status: "unpaid",
          amount_total: price ? Number(price.unit_amount) : null,
          total_details: { amount_tax: 0 },
          payment_intent: null,
        };
        sessions.set(id, session);
        return session;
      });
    }
    if ((m = path.match(/^\/v1\/checkout\/sessions\/([^/]+)\/expire$/)) && method === "POST") {
      const session = sessions.get(decodeURIComponent(m[1]!));
      if (!session) return error(404, "resource_missing");
      if (session.status !== "open") return error(400, "checkout_session_not_open");
      session.status = "expired";
      session.url = null;
      return Response.json(session);
    }
    if ((m = path.match(/^\/v1\/checkout\/sessions\/([^/]+)$/)) && method === "GET") {
      const session = sessions.get(decodeURIComponent(m[1]!));
      if (!session) return error(404, "resource_missing");
      const expand = [...call.query.entries()].some(
        ([k, v]) => k.startsWith("expand[") && v === "payment_intent.latest_charge",
      );
      const intent =
        typeof session.payment_intent === "string"
          ? paymentIntents.get(session.payment_intent)
          : undefined;
      return Response.json(
        expand && intent ? { ...session, payment_intent: structuredClone(intent) } : session,
      );
    }
    if (method === "POST" && path === "/v1/refunds") {
      const intent = paymentIntents.get(String(body.payment_intent));
      if (!intent) return error(404, "resource_missing");
      return keyed(call, () => {
        if (Number(chargeOf(intent).amount_refunded) >= Number(intent.amount))
          return error(400, "charge_already_refunded");
        return addRefund(intent, {
          amount: body.amount === undefined ? undefined : Number(body.amount),
          status: refundStatuses.shift() ?? "succeeded",
          metadata: (body.metadata as Json | undefined) ?? {},
        });
      });
    }
    if (method === "GET" && path === "/v1/refunds") {
      const intent = call.query.get("payment_intent");
      const limit = Number(call.query.get("limit") ?? 10);
      const matching = refunds.filter((r) => intent === null || r.payment_intent === intent);
      return Response.json({
        object: "list",
        data: matching.slice(0, limit),
        has_more: matching.length > limit,
      });
    }
    if ((m = path.match(/^\/v1\/payment_intents\/([^/]+)$/)) && method === "GET") {
      const intent = paymentIntents.get(decodeURIComponent(m[1]!));
      return intent ? Response.json(intent) : error(404, "resource_missing");
    }
    if ((m = path.match(/^\/v1\/refunds\/([^/]+)$/)) && method === "GET") {
      const refund = refunds.find((r) => r.id === decodeURIComponent(m![1]!));
      return refund ? Response.json(refund) : error(404, "resource_missing");
    }
    if (method === "POST" && path === "/v1/billing_portal/sessions") {
      return Response.json({ id: `bps_${++seq}`, url: `https://billing.stripe.test/p/${seq}` });
    }
    if ((m = path.match(/^\/v1\/subscriptions\/([^/]+)$/)) && method === "GET") {
      const sub = subscriptions.get(decodeURIComponent(m[1]!));
      return sub ? Response.json(sub) : error(404, "resource_missing");
    }
    if ((m = path.match(/^\/v1\/invoices\/([^/]+)$/)) && method === "GET") {
      const invoice = invoices.get(decodeURIComponent(m[1]!));
      return invoice ? Response.json(invoice) : error(404, "resource_missing");
    }
    if ((m = path.match(/^\/v1\/products\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]!);
      const product = products.get(id);
      if (!product) return error(404, "resource_missing");
      if (method === "POST") Object.assign(product, body);
      return Response.json(product);
    }
    if (method === "POST" && path === "/v1/products") {
      const product = { object: "product", active: true, metadata: {}, tax_code: null, ...body };
      products.set(String(body.id), product);
      return Response.json(product);
    }
    if (method === "POST" && path === "/v1/prices") {
      const sentOptions = (body.currency_options ?? {}) as Record<string, Json>;
      const currencyOptions: Record<string, number> = {};
      for (const [c, o] of Object.entries(sentOptions)) currencyOptions[c] = Number(o.unit_amount);
      const lookupKey = (body.lookup_key as string | undefined) ?? null;
      if (lookupKey !== null && body.transfer_lookup_key === "true") {
        for (const p of prices) if (p.lookup_key === lookupKey) p.lookup_key = null;
      }
      const metadata = body.metadata as Json | undefined;
      const interval = (body.recurring as Json | undefined)?.interval;
      const price = priceJson({
        id: `price_${++seq}`,
        lookupKey,
        product: String(body.product),
        planId: (metadata?.plan_id as string | undefined) ?? null,
        ...(typeof metadata?.product_id === "string" ? { productId: metadata.product_id } : {}),
        currency: String(body.currency),
        unitAmount: Number(body.unit_amount),
        taxBehavior: String(body.tax_behavior),
        interval: typeof interval === "string" ? interval : null,
        currencyOptions,
      });
      prices.push(price);
      return Response.json(price);
    }
    if ((m = path.match(/^\/v1\/prices\/([^/]+)$/)) && method === "POST") {
      const price = prices.find((p) => p.id === decodeURIComponent(m![1]!));
      if (!price) return error(404, "resource_missing");
      if (body.metadata)
        price.metadata = { ...(price.metadata as Json), ...(body.metadata as Json) };
      return Response.json(price);
    }
    if (method === "GET" && path === "/v1/billing_portal/configurations") {
      const after = call.query.get("starting_after");
      const from = after === null ? 0 : portalConfigurations.findIndex((p) => p.id === after) + 1;
      const size = options.portalPageSize ?? portalConfigurations.length;
      const data = portalConfigurations.slice(from, from + size);
      return Response.json({
        object: "list",
        data,
        has_more: from + size < portalConfigurations.length,
      });
    }
    if (method === "POST" && path === "/v1/billing_portal/configurations") {
      const configuration = {
        id: `bpc_${++seq}`,
        object: "billing_portal.configuration",
        active: true,
        ...body,
      };
      portalConfigurations.push(configuration);
      return Response.json(configuration);
    }
    if ((m = path.match(/^\/v1\/billing_portal\/configurations\/([^/]+)$/)) && method === "POST") {
      const configuration = portalConfigurations.find((p) => p.id === decodeURIComponent(m![1]!));
      if (!configuration) return error(404, "resource_missing");
      Object.assign(configuration, body);
      return Response.json(configuration);
    }
    return error(404, "unscripted_route");
  };

  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const formBody =
      typeof init?.body === "string" ? new URLSearchParams(init.body) : new URLSearchParams();
    const call: StripeCall = {
      method: init?.method ?? "GET",
      path: url.pathname,
      url: String(input),
      query: url.searchParams,
      form: Object.fromEntries(formBody.entries()),
      headers: new Headers(init?.headers),
    };
    calls.push(call);
    const key = call.headers.get("idempotency-key");
    const scoped = key === null ? null : `${call.path} ${key}`;
    if (scoped !== null && inFlight.has(scoped)) return error(409, "idempotency_key_in_use");
    if (scoped !== null) inFlight.add(scoped);
    try {
      await hold(call);
      const scripted = await intercept(call);
      return scripted ?? route(call);
    } finally {
      if (scoped !== null) inFlight.delete(scoped);
    }
  };

  const sessionOf = (id: string) => {
    const session = sessions.get(id);
    if (!session) throw new Error(`fake stripe: no session ${id}`);
    return session;
  };

  const intentOf = (id: string) => {
    const intent = paymentIntents.get(id);
    if (!intent) throw new Error(`fake stripe: no payment intent ${id}`);
    return intent;
  };

  return {
    fetchImpl,
    calls,
    prices,
    products,
    portalConfigurations,
    sessions,
    customers,
    subscriptions,
    invoices,
    paymentIntents,
    refunds,
    refundStatuses,
    answer: route,
    setIntercept(fn: Intercept) {
      intercept = fn;
    },
    setHold(fn: (call: StripeCall) => Promise<unknown> | undefined) {
      hold = fn;
    },
    pay(sessionId: string, input: { amountTax?: number } = {}) {
      const session = sessionOf(sessionId);
      const intentId = `pi_${++seq}`;
      const amount = Number(session.amount_total ?? 0);
      paymentIntents.set(intentId, {
        id: intentId,
        object: "payment_intent",
        amount,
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
    personRefund(paymentIntentId: string, input: { amount?: number; status?: string } = {}) {
      return addRefund(intentOf(paymentIntentId), {
        amount: input.amount,
        status: input.status ?? "succeeded",
        metadata: {},
      });
    },
    setRefundStatus(refundId: string, status: string) {
      const refund = refunds.find((r) => r.id === refundId);
      if (!refund) throw new Error(`fake stripe: no refund ${refundId}`);
      const charge = chargeOf(intentOf(String(refund.payment_intent)));
      const counted = (s: unknown) => SETTLED_OR_PENDING.has(String(s));
      const amount = Number(refund.amount);
      if (counted(refund.status) && !counted(status))
        charge.amount_refunded = Number(charge.amount_refunded) - amount;
      if (!counted(refund.status) && counted(status))
        charge.amount_refunded = Number(charge.amount_refunded) + amount;
      refund.status = status;
      return structuredClone(refund);
    },
    callsTo(method: string, path: string | RegExp) {
      return calls.filter(
        (c) =>
          c.method === method && (typeof path === "string" ? c.path === path : path.test(c.path)),
      );
    },
  };
}

export type FakeStripe = ReturnType<typeof createFakeStripe>;

export const WEBHOOK_SECRET = "whsec_billing_test";

/** A webhook delivery Stripe would send: signed body, JSON content type. */
export async function signedEvent(
  event: { id: string; type: string; object: Json; account?: string },
  now: Temporal.Instant,
  secret = WEBHOOK_SECRET,
): Promise<Request> {
  return signedBody(
    JSON.stringify({
      id: event.id,
      object: "event",
      type: event.type,
      ...(event.account === undefined ? {} : { account: event.account }),
      data: { object: event.object },
    }),
    now,
    secret,
  );
}

/** A delivery with exactly this body, signed as Stripe would sign it. */
export async function signedBody(
  body: string,
  now: Temporal.Instant,
  secret = WEBHOOK_SECRET,
): Promise<Request> {
  const t = Math.floor(now.epochMilliseconds / 1000);
  return new Request("https://api.example.test/billing/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": `t=${t},v1=${await hmacHex(secret, `${t}.${body}`)}`,
    },
    body,
  });
}
