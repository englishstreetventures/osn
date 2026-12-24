import { afterEach, describe, expect, spyOn, test } from "bun:test";

import {
  createLocalStripe,
  pricesOf,
  type LocalStripeOptions,
  type StripeApiRequest,
} from "../src/index";

const SECRET = "whsec_local_stripe_test";
const NOW = Date.UTC(2026, 11, 12, 9, 0, 0);

const PRICES = pricesOf(
  [
    {
      id: "vendor_pro_monthly",
      lookupKey: "vendor_pro_monthly_v1",
      price: {
        interval: "month",
        defaultCurrency: "AUD",
        amounts: { AUD: 4900, INR: 199900 },
        taxBehavior: "exclusive",
      },
    },
  ],
  [
    {
      id: "wedding_gold",
      lookupKey: "gold_v1",
      price: { currency: "AUD", amount: 7900, taxBehavior: "inclusive" },
    },
  ],
);

interface Sent {
  readonly body: string;
  readonly signature: string;
}

const stripeWith = (overrides: Partial<LocalStripeOptions> = {}) => {
  const sent: Sent[] = [];
  const stripe = createLocalStripe({
    prices: PRICES,
    webhookSecret: SECRET,
    now: () => NOW,
    retryDelayMs: 1,
    backoffMs: [],
    deliver: async (body, signature) => {
      sent.push({ body, signature });
      return 200;
    },
    ...overrides,
  });
  return { stripe, sent };
};

const stderr = spyOn(process.stderr, "write");

afterEach(() => {
  stderr.mockClear();
});

const typeOf = (body: string) => (JSON.parse(body) as { type: string }).type;

const typesOf = (sent: readonly Sent[]) => sent.map((delivery) => typeOf(delivery.body));

const signedAt = (delivery: Sent) => Number(/^t=(\d+),/.exec(delivery.signature)?.[1]);

const nextTimerTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const eventsOf = (sent: readonly Sent[]) =>
  sent.map(
    (delivery) =>
      JSON.parse(delivery.body) as {
        id: string;
        type: string;
        data: { object: Record<string, unknown> };
      },
  );

const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString();

const post = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(`https://api.stripe.com${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: form(fields),
  });

const get = (pathAndQuery: string) => new Request(`https://api.stripe.com${pathAndQuery}`);

const del = (path: string) => new Request(`https://api.stripe.com${path}`, { method: "DELETE" });

const json = async <T>(answer: Response | Promise<Response>): Promise<T> =>
  (await (await answer).json()) as T;

const SECONDS = Math.floor(NOW / 1000);
const DAY = 24 * 60 * 60;

const paymentSession = {
  mode: "payment",
  "line_items[0][price]": "price_wedding_gold",
  "line_items[0][quantity]": "1",
  currency: "aud",
  success_url: "https://host.cire.localhost/done",
  cancel_url: "https://host.cire.localhost/back",
  "metadata[billing_purchase]": "bp_1",
  expires_at: String(Math.floor(NOW / 1000) + 3600),
};

const hmacHex = async (secret: string, payload: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Buffer.from(digest).toString("hex");
};

describe("@tools/local-stripe refuses what Stripe refuses", () => {
  test("a lookup key it does not hold lists no price", async () => {
    const { stripe } = stripeWith();
    const listed = await stripe.handle(get("/v1/prices?lookup_keys%5B0%5D=platinum_v9&limit=100"));
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({ object: "list", data: [] });
    const known = await stripe.handle(get("/v1/prices?lookup_keys%5B0%5D=gold_v1"));
    expect(((await known.json()) as { data: { id: string }[] }).data.map((p) => p.id)).toEqual([
      "price_wedding_gold",
    ]);
  });

  test("a Checkout session for a price it does not hold answers 400 resource_missing", async () => {
    const { stripe } = stripeWith();
    const answer = await stripe.handle(
      post("/v1/checkout/sessions", { ...paymentSession, "line_items[0][price]": "price_nope" }),
    );
    expect(answer.status).toBe(400);
    expect(await answer.json()).toMatchObject({ error: { code: "resource_missing" } });
  });

  test("a session it does not hold answers 404 to a read and an expire, and the admin calls refuse it", async () => {
    const { stripe, sent } = stripeWith();
    expect((await stripe.handle(get("/v1/checkout/sessions/cs_nope"))).status).toBe(404);
    expect((await stripe.handle(post("/v1/checkout/sessions/cs_nope/expire", {}))).status).toBe(
      404,
    );
    expect(await stripe.completeSession("cs_nope")).toEqual({
      ok: false,
      error: "no_such_session",
    });
    expect(await stripe.expireSession("cs_nope")).toEqual({ ok: false, error: "no_such_session" });
    expect(stripe.expireSessionQuietly("cs_nope")).toEqual({ ok: false, error: "no_such_session" });
    expect(stripe.returnsOf("cs_nope")).toBeNull();
    expect(await stripe.cancelSubscription("sub_nope")).toEqual({
      ok: false,
      error: "no_such_subscription",
    });
    expect(sent).toEqual([]);
  });

  test("a session that is no longer open cannot be paid, expired or expired again", async () => {
    const { stripe } = stripeWith();
    const created = (await (
      await stripe.handle(post("/v1/checkout/sessions", paymentSession))
    ).json()) as { id: string };
    expect(await stripe.completeSession(created.id)).toMatchObject({ ok: true });
    expect(await stripe.completeSession(created.id)).toEqual({
      ok: false,
      error: "session_not_open",
    });
    expect(await stripe.expireSession(created.id)).toEqual({
      ok: false,
      error: "session_not_open",
    });
    const expire = await stripe.handle(post(`/v1/checkout/sessions/${created.id}/expire`, {}));
    expect(expire.status).toBe(400);
  });

  test("a refund past what was paid answers 400 charge_already_refunded", async () => {
    const { stripe } = stripeWith();
    const created = (await (
      await stripe.handle(post("/v1/checkout/sessions", paymentSession))
    ).json()) as { id: string };
    await stripe.completeSession(created.id);
    const read = (await (
      await stripe.handle(
        get(`/v1/checkout/sessions/${created.id}?expand%5B0%5D=payment_intent.latest_charge`),
      )
    ).json()) as { payment_intent: { id: string } };
    const intent = read.payment_intent.id;
    expect((await stripe.handle(post("/v1/refunds", { payment_intent: intent }))).status).toBe(200);
    const again = await stripe.handle(post("/v1/refunds", { payment_intent: intent }));
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ error: { code: "charge_already_refunded" } });
  });

  test("a POST under a key it has seen answers what it answered first", async () => {
    const { stripe } = stripeWith();
    const key = { "idempotency-key": "replay-1" };
    const first = await (
      await stripe.handle(post("/v1/checkout/sessions", paymentSession, key))
    ).text();
    const second = await (
      await stripe.handle(post("/v1/checkout/sessions", paymentSession, key))
    ).text();
    expect(second).toBe(first);
    const other = await (
      await stripe.handle(
        post("/v1/checkout/sessions", paymentSession, { "idempotency-key": "k2" }),
      )
    ).text();
    expect(other).not.toBe(first);
  });

  test("a host but api.stripe.com, or a route it does not serve, answers 404", async () => {
    const { stripe } = stripeWith();
    expect((await stripe.handle(new Request("https://example.com/v1/prices"))).status).toBe(404);
    expect((await stripe.handle(get("/v1/charges"))).status).toBe(404);
  });
});

describe("@tools/local-stripe's events", () => {
  test("each event is signed t=<now in seconds>,v1=<HMAC-SHA256 of t.body> under the webhook secret", async () => {
    const { stripe, sent } = stripeWith();
    const created = (await (
      await stripe.handle(post("/v1/checkout/sessions", paymentSession))
    ).json()) as { id: string };
    await stripe.completeSession(created.id);
    expect(sent).toHaveLength(1);
    const [delivery] = sent;
    const t = Math.floor(NOW / 1000);
    expect(delivery?.signature).toBe(
      `t=${t},v1=${await hmacHex(SECRET, `${t}.${delivery?.body}`)}`,
    );
    expect(JSON.parse(delivery?.body ?? "{}")).toMatchObject({
      object: "event",
      type: "checkout.session.completed",
      data: { object: { id: created.id, mode: "payment" } },
    });
  });

  test("a delivery answered non-2xx is tried 3 more times, then reported undelivered, and with no background retries given up on stderr", async () => {
    let calls = 0;
    const { stripe } = stripeWith({
      deliver: async () => {
        calls += 1;
        return 500;
      },
    });
    const created = (await (
      await stripe.handle(post("/v1/checkout/sessions", paymentSession))
    ).json()) as { id: string };
    const answer = await stripe.completeSession(created.id);
    expect(calls).toBe(4);
    expect(answer).toEqual({
      ok: true,
      deliveries: [
        {
          type: "checkout.session.completed",
          delivered: false,
          status: 500,
          attempts: 4,
          retrying: false,
        },
      ],
    });
    expect(String(stderr.mock.calls.at(-1)?.[0])).toMatch(
      /checkout\.session\.completed evt_local_\d+ not delivered after 4 attempts \(last answer 500\)/,
    );
  });

  test("a delivery that throws counts as undelivered, never as a thrown admin call", async () => {
    const { stripe } = stripeWith({
      deliver: async () => {
        throw new Error("connection refused");
      },
    });
    const created = (await (
      await stripe.handle(post("/v1/checkout/sessions", paymentSession))
    ).json()) as { id: string };
    expect(await stripe.expireSession(created.id)).toEqual({
      ok: true,
      deliveries: [
        {
          type: "checkout.session.expired",
          delivered: false,
          status: null,
          attempts: 4,
          retrying: false,
        },
      ],
    });
  });

  test("a session says where it sends the buyer, paid or turned back", async () => {
    const { stripe } = stripeWith();
    const cancelUrl = "https://host.cire.localhost/plans";
    const created = (await (
      await stripe.handle(
        post("/v1/checkout/sessions", { ...paymentSession, cancel_url: cancelUrl }),
      )
    ).json()) as { id: string };
    expect(stripe.returnsOf(created.id)).toEqual({
      successUrl: paymentSession.success_url,
      cancelUrl,
    });
  });

  test("a quiet expire marks the session expired and sends nothing", async () => {
    const { stripe, sent } = stripeWith();
    const created = (await (
      await stripe.handle(post("/v1/checkout/sessions", paymentSession))
    ).json()) as { id: string };
    expect(stripe.expireSessionQuietly(created.id)).toEqual({ ok: true, deliveries: [] });
    const read = (await (
      await stripe.handle(get(`/v1/checkout/sessions/${created.id}`))
    ).json()) as { status: string };
    expect(read.status).toBe("expired");
    expect(sent).toEqual([]);
  });
});

const subscriptionSession = (customer: string, trialDays?: number) => ({
  mode: "subscription",
  customer,
  "line_items[0][price]": "price_vendor_pro_monthly",
  "line_items[0][quantity]": "1",
  currency: "aud",
  success_url: "https://vendor.cire.localhost/done",
  cancel_url: "https://vendor.cire.localhost/back",
  ...(trialDays === undefined ? {} : { "subscription_data[trial_period_days]": String(trialDays) }),
});

interface SubscriptionJson {
  readonly id: string;
  readonly status: string;
  readonly canceled_at: number | null;
  readonly latest_invoice: string | null;
  readonly items: {
    readonly data: readonly {
      readonly current_period_start: number;
      readonly current_period_end: number;
    }[];
  };
}

interface InvoiceJson {
  readonly status: string;
  readonly billing_reason: string;
  readonly total: number;
  readonly parent: { readonly subscription_details: { readonly subscription: string } };
  readonly lines: {
    readonly data: readonly {
      readonly amount: number;
      readonly period: { readonly start: number; readonly end: number };
      readonly parent: {
        readonly subscription_item_details: {
          readonly subscription: string;
          readonly proration: boolean;
        };
      };
    }[];
  };
}

const subscribed = async (stripe: ReturnType<typeof stripeWith>["stripe"], trialDays?: number) => {
  const customer = await json<{ id: string }>(stripe.handle(post("/v1/customers", {})));
  const session = await json<{ id: string }>(
    stripe.handle(post("/v1/checkout/sessions", subscriptionSession(customer.id, trialDays))),
  );
  const answer = await stripe.completeSession(session.id);
  const read = await json<{ subscription: string }>(
    stripe.handle(get(`/v1/checkout/sessions/${session.id}`)),
  );
  return { customer: customer.id, session: session.id, subscription: read.subscription, answer };
};

describe("@tools/local-stripe keeps time by its clock", () => {
  test("a session past expires_at reads expired, cannot be paid, and sends one checkout.session.expired", async () => {
    let clock = NOW;
    const { stripe, sent } = stripeWith({ now: () => clock });
    const created = await json<{ id: string }>(
      stripe.handle(
        post("/v1/checkout/sessions", { ...paymentSession, expires_at: String(SECONDS + 60) }),
      ),
    );
    expect(
      (await json<{ status: string }>(stripe.handle(get(`/v1/checkout/sessions/${created.id}`))))
        .status,
    ).toBe("open");
    clock = NOW + 61_000;
    const read = await json<{ status: string; url: string | null }>(
      stripe.handle(get(`/v1/checkout/sessions/${created.id}`)),
    );
    expect(read).toMatchObject({ status: "expired", url: null });
    expect(await stripe.completeSession(created.id)).toEqual({
      ok: false,
      error: "session_not_open",
    });
    expect(await stripe.expireSession(created.id)).toEqual({
      ok: false,
      error: "session_not_open",
    });
    await stripe.idle();
    expect(typesOf(sent)).toEqual(["checkout.session.expired"]);
  });

  test("sweep expires a session nobody reads", async () => {
    let clock = NOW;
    const { stripe, sent } = stripeWith({ now: () => clock });
    await stripe.handle(
      post("/v1/checkout/sessions", { ...paymentSession, expires_at: String(SECONDS + 60) }),
    );
    stripe.sweep();
    await stripe.idle();
    expect(sent).toEqual([]);
    clock = NOW + 60_000;
    stripe.sweep();
    stripe.sweep();
    await stripe.idle();
    expect(typesOf(sent)).toEqual(["checkout.session.expired"]);
  });

  test("a trial past trial_end turns active on a new period with a paid invoice, and each period after renews the same way", async () => {
    let clock = NOW;
    const { stripe, sent } = stripeWith({ now: () => clock });
    const { subscription } = await subscribed(stripe, 30);
    const trialing = await json<SubscriptionJson>(
      stripe.handle(get(`/v1/subscriptions/${subscription}`)),
    );
    expect(trialing).toMatchObject({ status: "trialing", latest_invoice: null });
    const trialEnd = SECONDS + 30 * DAY;
    expect(trialing.items.data[0]?.current_period_end).toBe(trialEnd);
    sent.length = 0;

    clock = (trialEnd + 60) * 1000;
    const active = await json<SubscriptionJson>(
      stripe.handle(get(`/v1/subscriptions/${subscription}`)),
    );
    expect(active.status).toBe("active");
    expect(active.items.data[0]).toMatchObject({
      current_period_start: trialEnd,
      current_period_end: trialEnd + 30 * DAY,
    });
    const invoice = await json<InvoiceJson>(
      stripe.handle(get(`/v1/invoices/${active.latest_invoice}`)),
    );
    expect(invoice).toMatchObject({
      status: "paid",
      billing_reason: "subscription_cycle",
      total: 4900,
      parent: { subscription_details: { subscription } },
    });
    expect(invoice.lines.data).toEqual([
      expect.objectContaining({
        amount: 4900,
        period: { start: trialEnd, end: trialEnd + 30 * DAY },
        parent: expect.objectContaining({
          subscription_item_details: { subscription, proration: false },
        }),
      }),
    ]);
    await stripe.idle();
    expect(typesOf(sent)).toEqual(["customer.subscription.updated", "invoice.paid"]);

    clock = (trialEnd + 30 * DAY + 5) * 1000;
    stripe.sweep();
    await stripe.idle();
    const renewed = await json<SubscriptionJson>(
      stripe.handle(get(`/v1/subscriptions/${subscription}`)),
    );
    expect(renewed.items.data[0]?.current_period_start).toBe(trialEnd + 30 * DAY);
    expect(renewed.latest_invoice).not.toBe(active.latest_invoice);
    expect(typesOf(sent)).toEqual([
      "customer.subscription.updated",
      "invoice.paid",
      "customer.subscription.updated",
      "invoice.paid",
    ]);
  });
});

describe("@tools/local-stripe's subscriptions", () => {
  test("one that starts paid sends invoice.paid after customer.subscription.created, for an invoice of its current period", async () => {
    const { stripe, sent } = stripeWith();
    const { subscription, answer } = await subscribed(stripe);
    expect(answer).toMatchObject({
      ok: true,
      deliveries: [
        { type: "checkout.session.completed", delivered: true },
        { type: "customer.subscription.created", delivered: true },
        { type: "invoice.paid", delivered: true },
      ],
    });
    expect(typesOf(sent)).toEqual([
      "checkout.session.completed",
      "customer.subscription.created",
      "invoice.paid",
    ]);
    const read = await json<SubscriptionJson>(
      stripe.handle(get(`/v1/subscriptions/${subscription}`)),
    );
    expect(read.status).toBe("active");
    const invoice = await json<InvoiceJson>(
      stripe.handle(get(`/v1/invoices/${read.latest_invoice}`)),
    );
    expect(invoice).toMatchObject({ status: "paid", billing_reason: "subscription_create" });
    expect(invoice.lines.data[0]?.period).toEqual({
      start: read.items.data[0]?.current_period_start,
      end: read.items.data[0]?.current_period_end,
    });
    const paid = JSON.parse(sent[2]?.body ?? "{}") as { data: { object: unknown } };
    expect(paid.data.object).toEqual(invoice);
  });

  test("one with a trial sends no invoice, and its session asks no payment", async () => {
    const { stripe, sent } = stripeWith();
    const { session } = await subscribed(stripe, 30);
    expect(typesOf(sent)).toEqual(["checkout.session.completed", "customer.subscription.created"]);
    expect(
      await json<{ payment_status: string }>(
        stripe.handle(get(`/v1/checkout/sessions/${session}`)),
      ),
    ).toMatchObject({ payment_status: "no_payment_required" });
  });

  test("a cancel ends it once: the second is refused, sends nothing and keeps canceled_at", async () => {
    let clock = NOW;
    const { stripe, sent } = stripeWith({ now: () => clock });
    const { subscription } = await subscribed(stripe);
    sent.length = 0;
    expect(await stripe.cancelSubscription(subscription)).toMatchObject({
      ok: true,
      deliveries: [{ type: "customer.subscription.deleted", delivered: true }],
    });
    clock = NOW + 5_000;
    expect(await stripe.cancelSubscription(subscription)).toEqual({
      ok: false,
      error: "subscription_canceled",
    });
    const read = await json<SubscriptionJson>(
      stripe.handle(get(`/v1/subscriptions/${subscription}`)),
    );
    expect(read).toMatchObject({ status: "canceled", canceled_at: SECONDS });
    expect(typesOf(sent)).toEqual(["customer.subscription.deleted"]);
  });

  test("deleting a customer cancels each live subscription with customer.subscription.deleted, and its open session cannot be paid", async () => {
    const { stripe, sent } = stripeWith();
    const { customer, subscription } = await subscribed(stripe);
    const open = await json<{ id: string }>(
      stripe.handle(post("/v1/checkout/sessions", subscriptionSession(customer))),
    );
    sent.length = 0;
    const deleted = await stripe.handle(del(`/v1/customers/${customer}`));
    expect(await deleted.json()).toEqual({ id: customer, object: "customer", deleted: true });
    await stripe.idle();
    expect(eventsOf(sent).map((event) => [event.type, event.data.object.id])).toEqual([
      ["customer.subscription.deleted", subscription],
    ]);
    expect(
      await json<SubscriptionJson>(stripe.handle(get(`/v1/subscriptions/${subscription}`))),
    ).toMatchObject({ status: "canceled", canceled_at: SECONDS });
    expect(await stripe.completeSession(open.id)).toEqual({
      ok: false,
      error: "customer_deleted",
    });
    expect((await stripe.handle(del(`/v1/customers/${customer}`))).status).toBe(404);
  });
});

describe("@tools/local-stripe's idempotency keys", () => {
  const gated = (request: Request, gate: Promise<void>): StripeApiRequest => ({
    url: request.url,
    method: request.method,
    headers: request.headers,
    text: async () => {
      await gate;
      return request.text();
    },
  });

  test("two requests under one key at once: one runs, the other answers 409, and a later replay answers the first", async () => {
    const { stripe } = stripeWith();
    const key = { "idempotency-key": "race-1" };
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const racing = Promise.all([
      stripe.handle(gated(post("/v1/checkout/sessions", paymentSession, key), gate)),
      stripe.handle(gated(post("/v1/checkout/sessions", paymentSession, key), gate)),
    ]);
    open();
    const [first, second] = await racing;
    expect([first.status, second.status]).toEqual([200, 409]);
    expect(await second.json()).toMatchObject({
      error: { type: "idempotency_error", code: "idempotency_key_in_use" },
    });
    const body = await first.text();
    const replay = await stripe.handle(post("/v1/checkout/sessions", paymentSession, key));
    expect(replay.status).toBe(200);
    expect(await replay.text()).toBe(body);
  });

  test("a key used again with other parameters answers 400 idempotency_error", async () => {
    const { stripe } = stripeWith();
    const key = { "idempotency-key": "reused-1" };
    expect((await stripe.handle(post("/v1/checkout/sessions", paymentSession, key))).status).toBe(
      200,
    );
    const other = await stripe.handle(
      post("/v1/checkout/sessions", { ...paymentSession, currency: "inr" }, key),
    );
    expect(other.status).toBe(400);
    expect(await other.json()).toMatchObject({ error: { type: "idempotency_error" } });
  });
});

describe("@tools/local-stripe's background retries", () => {
  test("an event its first attempts did not deliver is retried after the admin answer, and delivered once, under the same id", async () => {
    const answers = [500, 500, 500, 500, 500, 200];
    const sent: string[] = [];
    const { stripe } = stripeWith({
      backoffMs: [1, 1, 1],
      deliver: async (body) => {
        sent.push((JSON.parse(body) as { id: string }).id);
        return answers.shift() ?? 200;
      },
    });
    const created = await json<{ id: string }>(
      stripe.handle(post("/v1/checkout/sessions", paymentSession)),
    );
    expect(await stripe.completeSession(created.id)).toEqual({
      ok: true,
      deliveries: [
        {
          type: "checkout.session.completed",
          delivered: false,
          status: 500,
          attempts: 4,
          retrying: true,
        },
      ],
    });
    expect(sent).toHaveLength(4);
    await stripe.idle();
    expect(sent).toHaveLength(6);
    expect(new Set(sent).size).toBe(1);
    expect(stderr).not.toHaveBeenCalled();
  });

  test("an event every retry refuses is given up with one stderr line once the backoff is spent", async () => {
    let calls = 0;
    const { stripe } = stripeWith({
      backoffMs: [1, 1],
      deliver: async () => {
        calls += 1;
        return 500;
      },
    });
    const created = await json<{ id: string }>(
      stripe.handle(post("/v1/checkout/sessions", paymentSession)),
    );
    await stripe.expireSession(created.id);
    await stripe.idle();
    expect(calls).toBe(6);
    expect(stderr).toHaveBeenCalledTimes(1);
    expect(String(stderr.mock.calls[0]?.[0])).toMatch(
      /checkout\.session\.expired evt_local_\d+ not delivered after 6 attempts \(last answer 500\); the background retries are spent/,
    );
  });

  test("close stops the background retries at once, giving each up on stderr", async () => {
    let calls = 0;
    const { stripe } = stripeWith({
      backoffMs: [60_000],
      deliver: async () => {
        calls += 1;
        return 500;
      },
    });
    const created = await json<{ id: string }>(
      stripe.handle(post("/v1/checkout/sessions", paymentSession)),
    );
    expect(await stripe.expireSession(created.id)).toMatchObject({
      deliveries: [{ retrying: true }],
    });
    stripe.close();
    await stripe.idle();
    expect(calls).toBe(4);
    expect(String(stderr.mock.calls.at(-1)?.[0])).toMatch(/; local Stripe stopped/);
  });
});

describe("@tools/local-stripe's queued events", () => {
  const pastTrialEnd = SECONDS + 30 * DAY + 60;

  test("two queued together go out one at a time: the second is signed only once the first is answered", async () => {
    let clock = NOW;
    let holding = false;
    const sent: Sent[] = [];
    const { stripe } = stripeWith({
      now: () => clock,
      deliver: async (body, signature) => {
        if (holding && typeOf(body) === "customer.subscription.updated") {
          await nextTimerTurn();
          clock += 1000;
        }
        sent.push({ body, signature });
        return 200;
      },
    });
    const { subscription } = await subscribed(stripe, 30);
    sent.length = 0;
    holding = true;
    clock = pastTrialEnd * 1000;
    await stripe.handle(get(`/v1/subscriptions/${subscription}`));
    await stripe.idle();
    expect(typesOf(sent)).toEqual(["customer.subscription.updated", "invoice.paid"]);
    expect(sent.map(signedAt)).toEqual([pastTrialEnd, pastTrialEnd + 1]);
  });

  test("one its first attempts did not deliver holds the next back for those attempts alone", async () => {
    let clock = NOW;
    const tries: string[] = [];
    const paid = Promise.withResolvers<void>();
    const { stripe } = stripeWith({
      now: () => clock,
      backoffMs: [60_000],
      deliver: async (body) => {
        const type = typeOf(body);
        tries.push(type);
        if (type === "invoice.paid") paid.resolve();
        return type === "customer.subscription.updated" ? 500 : 200;
      },
    });
    const { subscription } = await subscribed(stripe, 30);
    tries.length = 0;
    clock = pastTrialEnd * 1000;
    await stripe.handle(get(`/v1/subscriptions/${subscription}`));
    await paid.promise;
    expect(tries).toEqual([
      "customer.subscription.updated",
      "customer.subscription.updated",
      "customer.subscription.updated",
      "customer.subscription.updated",
      "invoice.paid",
    ]);
    stripe.close();
    await stripe.idle();
  });

  test("one that cannot be sent is given up with one stderr line, and the next still goes out", async () => {
    let clock = NOW;
    let failNextSave = false;
    const { stripe, sent } = stripeWith({
      now: () => clock,
      store: {
        load: () => null,
        save: () => {
          if (!failNextSave) return;
          failNextSave = false;
          throw new Error("disk full");
        },
      },
    });
    const { subscription } = await subscribed(stripe, 30);
    sent.length = 0;
    clock = pastTrialEnd * 1000;
    await stripe.handle(get(`/v1/subscriptions/${subscription}`));
    failNextSave = true;
    await stripe.idle();
    expect(typesOf(sent)).toEqual(["invoice.paid"]);
    expect(stderr).toHaveBeenCalledTimes(1);
    expect(String(stderr.mock.calls[0]?.[0])).toMatch(
      /^local-stripe: customer\.subscription\.updated not delivered; Error: disk full\n$/,
    );
  });
});

describe("@tools/local-stripe's saved state", () => {
  test("a second instance on the same store holds every object the first made, and makes no id the first made", async () => {
    let saved: string | null = null;
    const store = {
      load: () => saved,
      save: (state: string) => {
        saved = state;
      },
    };
    const first = stripeWith({ store, idTag: "boot1" }).stripe;
    const created = await json<{ id: string }>(
      first.handle(post("/v1/checkout/sessions", paymentSession, { "idempotency-key": "k-1" })),
    );
    await first.completeSession(created.id);
    const read = await json<{ payment_intent: { id: string } }>(
      first.handle(
        get(`/v1/checkout/sessions/${created.id}?expand%5B0%5D=payment_intent.latest_charge`),
      ),
    );
    first.close();
    await first.idle();

    const second = stripeWith({ store, idTag: "boot2" }).stripe;
    expect(
      await json<{ status: string; id: string }>(
        second.handle(get(`/v1/checkout/sessions/${created.id}`)),
      ),
    ).toMatchObject({ id: created.id, status: "complete" });
    const replay = await second.handle(
      post("/v1/checkout/sessions", paymentSession, { "idempotency-key": "k-1" }),
    );
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    const refund = await second.handle(
      post("/v1/refunds", { payment_intent: read.payment_intent.id }),
    );
    expect(refund.status).toBe(200);
    const next = await json<{ id: string }>(
      second.handle(post("/v1/checkout/sessions", paymentSession)),
    );
    expect(next.id).toMatch(/^cs_local_boot1_\d+$/);
    expect(Number(next.id.split("_").at(-1))).toBeGreaterThan(
      Number(read.payment_intent.id.split("_").at(-1)),
    );
  });

  test("a saved state from another version is refused at start", () => {
    expect(() =>
      stripeWith({ store: { load: () => JSON.stringify({ version: 0 }), save: () => {} } }),
    ).toThrow(/another version/);
  });
});
