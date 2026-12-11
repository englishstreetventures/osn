import { describe, expect, test } from "bun:test";

import { createLocalStripe, pricesOf, type LocalStripeOptions } from "../src/index";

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
    deliver: async (body, signature) => {
      sent.push({ body, signature });
      return 200;
    },
    ...overrides,
  });
  return { stripe, sent };
};

const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString();

const post = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(`https://api.stripe.com${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: form(fields),
  });

const get = (pathAndQuery: string) => new Request(`https://api.stripe.com${pathAndQuery}`);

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

  test("a delivery answered non-2xx is tried 3 more times, then reported undelivered, without hanging", async () => {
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
        { type: "checkout.session.completed", delivered: false, status: 500, attempts: 4 },
      ],
    });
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
        { type: "checkout.session.expired", delivered: false, status: null, attempts: 4 },
      ],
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
