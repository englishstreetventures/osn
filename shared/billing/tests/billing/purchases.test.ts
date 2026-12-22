import { inspect } from "node:util";

import { Temporal } from "@shared/temporal";
import { Effect, Logger, References } from "effect";
import { describe, expect, it } from "vitest";

import { BILLING_METRICS, DEFAULT_TUNING, type AnyProduct, type PurchaseStorage } from "../../src";
import {
  APP_ORIGIN,
  badge,
  createHarness,
  crimson,
  flip,
  gold,
  HOST_ORIGIN,
  HOUR,
  run,
  T0,
  unix,
} from "../support/billing";
import { signedEvent } from "../support/fake-stripe";
import { counterDelta } from "../support/metrics";
import {
  buy,
  find,
  isCreate,
  moveTo,
  paidPurchase,
  ref,
  sellingHarness,
  sessionOf,
  STATUS_PATHS,
  type Harness,
} from "../support/purchases";
import { recordStatements } from "../support/statements";

const creates = (h: Harness) => h.stripe.calls.filter(isCreate);
const expires = (h: Harness) =>
  h.stripe.callsTo("POST", /^\/v1\/checkout\/sessions\/[^/]+\/expire$/);

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const racingHarness = async () => {
  const createHeld = deferred();
  const released = deferred();
  const polling = deferred();
  const h = await sellingHarness({
    wrap: (inner) => {
      const purchases = inner.purchases!;
      const watched: PurchaseStorage = {
        ...purchases,
        findPurchaseById: (id) => {
          polling.resolve();
          return purchases.findPurchaseById(id);
        },
      };
      return { ...inner, purchases: watched };
    },
  });
  let held = false;
  h.stripe.setHold((call) => {
    if (!isCreate(call) || held) return undefined;
    held = true;
    createHeld.resolve();
    return released.promise;
  });
  return {
    h,
    createHeld: createHeld.promise,
    polling: polling.promise,
    release: released.resolve,
  };
};

const failFirstCreate = (h: Harness) => {
  let failed = false;
  h.stripe.setIntercept((call) => {
    if (!isCreate(call) || failed) return undefined;
    failed = true;
    throw new TypeError("network down");
  });
};

const editPrice = (h: Harness, id: string, patch: Record<string, unknown>) => {
  Object.assign(
    h.stripe.prices.find((p) => p.id === id)!,
    patch,
  );
};

describe("purchase calls on a billing that sells nothing", () => {
  it("refuse each call with its error, calling no Stripe and reading no purchase", async () => {
    let purchaseCalls = 0;
    const h = await createHarness({
      wrap: (inner) => ({
        ...inner,
        purchases: new Proxy(inner.purchases!, {
          get(target, key, receiver) {
            purchaseCalls += 1;
            return Reflect.get(target, key, receiver);
          },
        }),
      }),
    });
    const errors = [
      await flip(h.cire.purchase(buy())),
      await flip(h.cire.purchaseStatus(ref())),
      await flip(h.cire.completePurchase(ref())),
      await flip(h.cire.refundPurchase(ref())),
      await flip(h.cire.acknowledgePurchase({ ...ref(), status: "paid" })),
    ];
    expect(errors.map((error) => error._tag)).toEqual([
      "UnknownProduct",
      "PurchaseNotFound",
      "PurchaseNotFound",
      "PurchaseNotFound",
      "PurchaseNotFound",
    ]);
    expect(await run(h.cire.forgetPurchase(ref()))).toBe(false);
    expect([h.stripe.calls.length, purchaseCalls]).toEqual([0, 0]);
  });
});

describe("purchase refusals", () => {
  it("refuses a product it does not sell, writing nothing and calling no one", async () => {
    const h = await sellingHarness();
    const counted = await counterDelta(BILLING_METRICS.purchaseStarted, {
      outcome: "unknown_product",
    });
    const error = await flip(h.cire.purchase(buy({ productId: "wedding_platinum" as never })));
    expect(error).toMatchObject({ _tag: "UnknownProduct", productId: "wedding_platinum" });
    expect(await counted()).toBe(1);
    expect([await find(h), h.stripe.calls.length]).toEqual([null, 0]);
  });

  it("refuses another consumer's product as unknown, and types each consumer to its own", async () => {
    const h = await sellingHarness();
    // @ts-expect-error badge is the other consumer's product
    const error = await flip(h.cire.purchase({ ...buy(), productId: "badge" }));
    expect(error._tag).toBe("UnknownProduct");
    expect(badge.consumer).toBe("other");
    expect([await find(h), h.stripe.calls.length]).toEqual([null, 0]);
    // @ts-expect-error no configured product names this consumer
    const nobody = h.billing.forConsumer("nobody");
    expect((await flip(nobody.purchaseStatus(ref())))._tag).toBe("PurchaseNotFound");
  });

  it("refuses a return URL off the product's own origins, even one on the instance's", async () => {
    const h = await sellingHarness();
    const success = await flip(h.cire.purchase(buy({ successUrl: `${APP_ORIGIN}/billing/done` })));
    const cancel = await flip(
      h.cire.purchase(buy({ cancelUrl: "https://elsewhere.example.test/upgrade" })),
    );
    expect([success, cancel]).toMatchObject([
      { _tag: "ReturnUrlRefused", field: "successUrl" },
      { _tag: "ReturnUrlRefused", field: "cancelUrl" },
    ]);
    expect([await find(h), h.stripe.calls.length]).toEqual([null, 0]);
  });

  it.each([`blob:${HOST_ORIGIN}/upgrade/done`, "http://host.example.test/upgrade/done"])(
    "refuses the return URL %s, whose scheme is not https",
    async (successUrl) => {
      const h = await sellingHarness();
      const error = await flip(h.cire.purchase(buy({ successUrl })));
      expect(error).toMatchObject({ _tag: "ReturnUrlRefused", field: "successUrl" });
      expect([await find(h), h.stripe.calls.length]).toEqual([null, 0]);
    },
  );

  it("refuses a product with no active price under its lookup key", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", { lookup_key: null });
    const error = await flip(h.cire.purchase(buy()));
    expect(error).toMatchObject({ _tag: "ProductUnavailable", reason: "missing" });
    expect(await find(h)).toBeNull();
  });

  it("refuses a price that belongs to another product", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", { metadata: { product_id: "wedding_crimson" } });
    const error = await flip(h.cire.purchase(buy()));
    expect(error).toMatchObject({ _tag: "ProductUnavailable", reason: "mismatched" });
    expect(await find(h)).toBeNull();
  });

  it("refuses a recurring price", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", { recurring: { interval: "month" } });
    const error = await flip(h.cire.purchase(buy()));
    expect(error).toMatchObject({ _tag: "ProductUnavailable", reason: "recurring" });
    expect(await find(h)).toBeNull();
  });

  it("refuses a price whose tax behaviour is not the product's", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", { tax_behavior: "exclusive" });
    const error = await flip(h.cire.purchase(buy()));
    expect(error).toMatchObject({ _tag: "ProductUnavailable", reason: "tax_behavior" });
    expect(await find(h)).toBeNull();
  });

  it("refuses a price that is not offered in the product's currency", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", {
      currency: "usd",
      currency_options: { usd: { unit_amount: 5500, tax_behavior: "inclusive" } },
    });
    const error = await flip(h.cire.purchase(buy()));
    expect(error).toMatchObject({ _tag: "ProductUnavailable", reason: "currency" });
    expect(await find(h)).toBeNull();
  });

  it("refuses to replace the reference it is starting", async () => {
    const h = await sellingHarness();
    const error = await flip(h.cire.purchase(buy({ replaces: "upg_1" })));
    expect(error._tag).toBe("ReferenceUsed");
    expect([await find(h), h.stripe.calls.length]).toEqual([null, 0]);
  });

  it("leaves the replaced page alone when the call is refused before it would close it", async () => {
    const h = await sellingHarness();
    const old = await run(h.cire.purchase(buy()));
    await run(h.cire.purchase(buy({ reference: "upg_2", productId: "wedding_crimson" })));
    const replacing = { reference: "upg_3", replaces: "upg_1" };
    const refusals = [
      await flip(h.cire.purchase(buy({ ...replacing, productId: "nope" as never }))),
      await flip(h.cire.purchase(buy({ ...replacing, successUrl: `${APP_ORIGIN}/x` }))),
      await flip(h.cire.purchase(buy({ reference: "upg_2", replaces: "upg_1" }))),
    ];
    h.advance(DEFAULT_TUNING.catalogueTtlMs);
    editPrice(h, "price_gold", { lookup_key: null });
    refusals.push(await flip(h.cire.purchase(buy(replacing))));
    expect(refusals.map((e) => e._tag)).toEqual([
      "UnknownProduct",
      "ReturnUrlRefused",
      "ReferenceUsed",
      "ProductUnavailable",
    ]);
    const row = (await find(h))!;
    expect([row.status, (await sessionOf(h)).status, expires(h).length]).toEqual([
      "open",
      "open",
      0,
    ]);
    expect(old.url).toBe(`https://checkout.stripe.test/${row.providerSessionId}`);
  });
});

describe("purchase", () => {
  it("stores the whole second it sent Stripe as the page's end", async () => {
    const h = await sellingHarness();
    h.advance(789);
    await run(h.cire.purchase(buy()));
    const row = (await find(h))!;
    expect(String(row.expiresAt.epochMilliseconds / 1000)).toBe(creates(h)[0]!.form.expires_at);
  });

  it("opens a card-only payment page with exactly the purchase's parameters and key", async () => {
    const h = await sellingHarness();
    const counted = await counterDelta(BILLING_METRICS.purchaseStarted, { outcome: "created" });
    const opened = await counterDelta(BILLING_METRICS.purchaseTransitions, {
      from: "none",
      to: "open",
      trigger: "purchase",
    });
    const started = await run(h.cire.purchase(buy()));
    expect([await counted(), await opened()]).toEqual([1, 1]);
    const row = (await find(h))!;
    const [call] = creates(h);
    const expiresAt = unix(T0) + 23 * 3600;
    expect(row.id).toMatch(/^bpur_[0-9a-f]{32}$/);
    expect(call!.headers.get("idempotency-key")).toBe(`billing-purchase-${row.id}`);
    expect(call!.form).toEqual({
      mode: "payment",
      "line_items[0][price]": "price_gold",
      "line_items[0][quantity]": "1",
      currency: "aud",
      success_url: `${HOST_ORIGIN}/upgrade/done`,
      cancel_url: `${HOST_ORIGIN}/upgrade`,
      client_reference_id: row.id,
      "metadata[billing_purchase]": row.id,
      "payment_intent_data[metadata][billing_purchase]": row.id,
      "payment_method_types[0]": "card",
      "automatic_tax[enabled]": "true",
      expires_at: String(expiresAt),
      submit_type: "pay",
    });
    expect(started).toEqual({
      sessionId: row.providerSessionId,
      url: `https://checkout.stripe.test/${row.providerSessionId}`,
      reused: false,
      expiresAt: Temporal.Instant.fromEpochMilliseconds(expiresAt * 1000),
    });
    expect([row.status, row.expiresAt, row.nextCheckAt, row.priceId, row.automaticTax]).toEqual([
      "open",
      Temporal.Instant.fromEpochMilliseconds(expiresAt * 1000),
      Temporal.Instant.fromEpochMilliseconds(expiresAt * 1000),
      "price_gold",
      true,
    ]);
    expect(h.changes).toEqual([]);
  });

  it("answers a retry with the same page, without looking the price up again", async () => {
    const h = await sellingHarness();
    const first = await run(h.cire.purchase(buy()));
    h.advance(HOUR);
    const again = await run(h.cire.purchase(buy()));
    expect(again).toEqual({ ...first, reused: true });
    expect(creates(h)).toHaveLength(1);
    expect(h.stripe.callsTo("GET", "/v1/prices")).toHaveLength(1);
  });

  it("looks each product's price up once while it is cached, and again once the cache lapses", async () => {
    const h = await sellingHarness();
    const lookups = () => h.stripe.callsTo("GET", "/v1/prices").length;
    await run(h.cire.purchase(buy()));
    await run(h.cire.purchase(buy({ reference: "upg_2" })));
    expect(lookups()).toBe(1);
    await run(h.cire.purchase(buy({ reference: "upg_3", productId: "wedding_crimson" })));
    expect(lookups()).toBe(2);
    h.advance(DEFAULT_TUNING.catalogueTtlMs - 1);
    await run(h.cire.purchase(buy({ reference: "upg_4" })));
    expect(lookups()).toBe(2);
    h.advance(1);
    await run(h.cire.purchase(buy({ reference: "upg_5" })));
    expect(lookups()).toBe(3);
  });

  it("opens one page for two calls racing on one reference", async () => {
    const { h, polling, release } = await racingHarness();
    const racing = Promise.all([run(h.cire.purchase(buy())), run(h.cire.purchase(buy()))]);
    await polling;
    release();
    const [a, b] = await racing;
    expect(a.url).toBe(b.url);
    expect([a.reused, b.reused].toSorted()).toEqual([false, true]);
    expect(h.stripe.sessions.size).toBe(1);
    expect(creates(h).length).toBeGreaterThan(1);
  });

  it("answers no page when the reference is closed while a racing call waits", async () => {
    const { h, createHeld, polling, release } = await racingHarness();
    const first = Effect.runPromise(Effect.flip(h.cire.purchase(buy())));
    await createHeld;
    const second = Effect.runPromise(Effect.flip(h.cire.purchase(buy())));
    await polling;
    await run(h.cire.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    release();
    const [a, b] = await Promise.all([first, second]);
    expect([a._tag, b._tag]).toEqual(["ReferenceUsed", "ReferenceUsed"]);
    const old = (await find(h))!;
    expect([old.status, old.providerSessionId]).toEqual(["expired", null]);
    const upg1Sessions = [...h.stripe.sessions.values()].filter(
      (s) => (s.metadata as Record<string, string>).billing_purchase === old.id,
    );
    expect(upg1Sessions.map((s) => s.status)).toEqual(["expired"]);
  });

  it("refuses a reference already started for another product", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    const calls = h.stripe.calls.length;
    const error = await flip(h.cire.purchase(buy({ productId: "wedding_crimson" })));
    expect(error._tag).toBe("ReferenceUsed");
    expect(h.stripe.calls.length).toBe(calls);
  });

  it("refuses a reference whose purchase expired, or whose page has closed, with no call", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    await run(h.cire.purchase(buy({ reference: "upg_2" })));
    await moveTo(h, "upg_1", ["expired"]);
    h.advance(23 * HOUR);
    const calls = h.stripe.calls.length;
    const expired = await flip(h.cire.purchase(buy()));
    const closed = await flip(h.cire.purchase(buy({ reference: "upg_2" })));
    expect([expired._tag, closed._tag]).toEqual(["ReferenceUsed", "ReferenceUsed"]);
    expect(h.stripe.calls.length).toBe(calls);
    expect((await find(h, "upg_2"))!.status).toBe("open");
  });

  it("retries a failed create with the same key and body, even after the product's tax setting changes", async () => {
    const h = await sellingHarness();
    failFirstCreate(h);
    const failed = await flip(h.cire.purchase(buy()));
    expect(failed._tag).toBe("BillingProviderError");
    const stranded = (await find(h))!;
    expect([stranded.status, stranded.providerSessionId]).toEqual(["open", null]);

    const redeployed = h.rebuild([{ ...gold, tax: { automatic: false } }, crimson, badge]);
    const started = await run(redeployed.forConsumer("cire").purchase(buy()));
    const [before, after] = creates(h);
    expect(after!.form).toEqual(before!.form);
    expect(after!.headers.get("idempotency-key")).toBe(before!.headers.get("idempotency-key"));
    expect(started.reused).toBe(false);
    expect((await find(h))!.providerSessionId).not.toBeNull();
  });

  it("answers the session Stripe saved for the key when the first answer was lost", async () => {
    const h = await sellingHarness();
    let lost = false;
    h.stripe.setIntercept((call) => {
      if (!isCreate(call) || lost) return undefined;
      lost = true;
      h.stripe.answer(call);
      throw new TypeError("connection reset");
    });
    expect((await flip(h.cire.purchase(buy())))._tag).toBe("BillingProviderError");
    const started = await run(h.cire.purchase(buy()));
    expect(h.stripe.sessions.size).toBe(1);
    expect(started.url).toBe(
      `https://checkout.stripe.test/${h.stripe.sessions.keys().next().value}`,
    );
  });

  it("answers a saved Stripe error again on retry, and a new reference proceeds", async () => {
    const h = await sellingHarness();
    let key: string | null = null;
    h.stripe.setIntercept((call) => {
      if (!isCreate(call)) return undefined;
      key ??= call.headers.get("idempotency-key");
      return call.headers.get("idempotency-key") === key
        ? Response.json({ error: { type: "api_error" } }, { status: 500 })
        : undefined;
    });
    expect((await flip(h.cire.purchase(buy())))._tag).toBe("BillingProviderError");
    expect((await flip(h.cire.purchase(buy())))._tag).toBe("BillingProviderError");
    const fresh = await run(h.cire.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    expect(fresh.reused).toBe(false);
    expect((await find(h))!.status).toBe("expired");
  });

  it("refuses with no new page when its stored page has been paid", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    h.stripe.pay(String((await sessionOf(h)).id));
    const error = await flip(h.cire.purchase(buy()));
    expect(error._tag).toBe("PurchaseUnsettled");
    expect([(await find(h))!.status, h.stripe.sessions.size]).toEqual(["open", 1]);
  });

  it("closes its purchase and refuses when its stored page has expired", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    Object.assign(await sessionOf(h), { status: "expired", url: null });
    const error = await flip(h.cire.purchase(buy()));
    expect(error._tag).toBe("ReferenceUsed");
    const row = (await find(h))!;
    expect([row.status, row.nextCheckAt]).toEqual(["expired", null]);
    expect([h.stripe.sessions.size, h.changes]).toEqual([1, []]);
  });

  it("fails, closing nothing, when its stored page reads back with a status Stripe does not document", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    Object.assign(await sessionOf(h), { status: null });
    expect((await flip(h.cire.purchase(buy())))._tag).toBe("BillingProviderError");
    Object.assign(await sessionOf(h), { status: "paused" });
    expect((await flip(h.cire.purchase(buy())))._tag).toBe("BillingProviderError");
    expect((await find(h))!.status).toBe("open");
  });

  it("sends Stripe each return URL as it parsed, and a retry that parses the same reuses the key", async () => {
    const h = await sellingHarness();
    failFirstCreate(h);
    const given = {
      successUrl: `${HOST_ORIGIN}\\@evil.example/done`,
      cancelUrl: `${HOST_ORIGIN}/upgrade/./back`,
    };
    expect((await flip(h.cire.purchase(buy(given))))._tag).toBe("BillingProviderError");
    await run(
      h.cire.purchase(
        buy({
          successUrl: `${HOST_ORIGIN}/@evil.example/done`,
          cancelUrl: `${HOST_ORIGIN}/upgrade/back`,
        }),
      ),
    );
    const [first, retry] = creates(h);
    expect([first!.form.success_url, first!.form.cancel_url]).toEqual([
      `${HOST_ORIGIN}/@evil.example/done`,
      `${HOST_ORIGIN}/upgrade/back`,
    ]);
    expect(retry!.form).toEqual(first!.form);
  });

  it("answers a stored open page whatever return URLs the retry sends", async () => {
    const h = await sellingHarness();
    const first = await run(h.cire.purchase(buy()));
    const again = await run(
      h.cire.purchase(
        buy({ successUrl: `${HOST_ORIGIN}/other/done`, cancelUrl: `${HOST_ORIGIN}/other` }),
      ),
    );
    expect(again).toEqual({ ...first, reused: true });
    expect(creates(h)).toHaveLength(1);
  });

  it("refuses a retry with other return URLs while no page exists yet", async () => {
    const h = await sellingHarness();
    failFirstCreate(h);
    await flip(h.cire.purchase(buy()));
    const calls = h.stripe.calls.length;
    const error = await flip(h.cire.purchase(buy({ successUrl: `${HOST_ORIGIN}/other/done` })));
    expect(error._tag).toBe("ReferenceRetryChanged");
    expect(h.stripe.calls.length).toBe(calls);
  });

  it("closes the page it made when its purchase closed meanwhile, and answers no page", async () => {
    const h = await sellingHarness({
      wrap: (inner) => {
        const purchases = inner.purchases!;
        const closing: PurchaseStorage = {
          ...purchases,
          setPurchaseSession: (input) =>
            purchases
              .transitionPurchase({ id: input.id, from: ["open"], to: "expired", now: T0 })
              .pipe(Effect.andThen(purchases.setPurchaseSession(input))),
        };
        return { ...inner, purchases: closing };
      },
    });
    const error = await flip(h.cire.purchase(buy()));
    expect(error._tag).toBe("ReferenceUsed");
    const [made] = [...h.stripe.sessions.values()];
    expect(made!.status).toBe("expired");
    expect(expires(h)[0]!.headers.get("idempotency-key")).toBe(
      `billing-checkout-expire-${made!.id}`,
    );
  });

  it("refuses when a racing call started the reference for another product", async () => {
    const h = await sellingHarness({
      wrap: (inner) => {
        const purchases = inner.purchases!;
        const racing: PurchaseStorage = {
          ...purchases,
          insertPurchase: (row) =>
            purchases
              .insertPurchase({ ...row, id: "bpur_racer", productId: "wedding_crimson" })
              .pipe(Effect.andThen(purchases.insertPurchase(row))),
        };
        return { ...inner, purchases: racing };
      },
    });
    const error = await flip(h.cire.purchase(buy()));
    expect(error._tag).toBe("ReferenceUsed");
    expect(creates(h)).toHaveLength(0);
  });

  it("opens a page for a purchase with none and exactly 31 minutes left, and closes it a millisecond later", async () => {
    for (const [late, outcome] of [
      [0, "Success"],
      [1, "ReferenceUsed"],
    ] as const) {
      const h = await sellingHarness();
      failFirstCreate(h);
      await flip(h.cire.purchase(buy()));
      const row = (await find(h))!;
      h.setNow(row.expiresAt.add({ milliseconds: late - 31 * 60_000 }));
      const result = await run(Effect.result(h.cire.purchase(buy())));
      expect(result._tag === "Success" ? result._tag : result.failure._tag).toBe(outcome);
    }
  });

  it("closes a purchase with no page and under 31 minutes left, with no call", async () => {
    const h = await sellingHarness();
    failFirstCreate(h);
    await flip(h.cire.purchase(buy()));
    const row = (await find(h))!;
    h.setNow(row.expiresAt.subtract({ milliseconds: 30 * 60_000 }));
    const calls = h.stripe.calls.length;
    const error = await flip(h.cire.purchase(buy()));
    expect(error._tag).toBe("ReferenceUsed");
    const closed = (await find(h))!;
    expect([closed.status, closed.nextCheckAt, h.stripe.calls.length, h.changes]).toEqual([
      "expired",
      null,
      calls,
      [],
    ]);
  });
});

describe("products", () => {
  const fromGold: AnyProduct = {
    ...crimson,
    id: "wedding_crimson_from_gold",
    name: "Crimson, from Gold",
    lookupKey: "crimson_from_gold_v1",
  };
  const lookups = (h: Harness) => h.stripe.callsTo("GET", "/v1/prices");

  it("lists the consumer's products alone, from one price lookup, with one whose price is missing or another product's unavailable", async () => {
    const h = await sellingHarness();
    const cire = h.rebuild([gold, crimson, badge, fromGold]).forConsumer("cire");
    editPrice(h, "price_crimson", { metadata: { product_id: "wedding_gold" } });
    expect(await run(cire.products())).toEqual([
      {
        productId: "wedding_gold",
        name: "Gold",
        currency: "AUD",
        unitAmount: 7900,
        available: true,
      },
      {
        productId: "wedding_crimson",
        name: "Crimson",
        currency: "AUD",
        unitAmount: null,
        available: false,
      },
      {
        productId: "wedding_crimson_from_gold",
        name: "Crimson, from Gold",
        currency: "AUD",
        unitAmount: null,
        available: false,
      },
    ]);
    expect(
      lookups(h).map((call) =>
        [...call.query].flatMap(([key, value]) => (key.startsWith("lookup_keys[") ? [value] : [])),
      ),
    ).toEqual([["wedding_gold_v1", "crimson_v1", "crimson_from_gold_v1"]]);
  });

  it("shares the price cache with purchase: it looks up only what the cache lacks, and again once it lapses", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    const listed = await run(h.cire.products());
    expect(listed.map((product) => product.available)).toEqual([true, true]);
    expect(lookups(h).at(-1)?.query.get("lookup_keys[0]")).toBe("crimson_v1");
    expect(lookups(h)).toHaveLength(2);
    await run(h.cire.purchase(buy({ reference: "upg_2", productId: "wedding_crimson" })));
    expect(await run(h.cire.products())).toEqual(listed);
    expect(lookups(h)).toHaveLength(2);
    h.advance(DEFAULT_TUNING.catalogueTtlMs);
    await run(h.cire.products());
    expect(lookups(h)).toHaveLength(3);
  });

  it("answers the amount in the product's currency when the price's own currency is another", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", {
      currency: "usd",
      unit_amount: 5500,
      currency_options: {
        usd: { unit_amount: 5500, tax_behavior: "inclusive" },
        aud: { unit_amount: 7900, tax_behavior: "inclusive" },
      },
    });
    const [listed] = await run(h.cire.products());
    expect(listed).toMatchObject({ currency: "AUD", unitAmount: 7900, available: true });
  });

  it.each([
    ["its own currency", { unit_amount: null }],
    [
      "the currency it is offered in",
      {
        currency: "usd",
        unit_amount: 5500,
        currency_options: { aud: { unit_amount: null, tax_behavior: "inclusive" } },
      },
    ],
  ])("lists a product as unavailable when its price names no amount in %s", async (_, price) => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", price);
    const [listed] = await run(h.cire.products());
    expect(listed).toMatchObject({
      productId: "wedding_gold",
      unitAmount: null,
      available: false,
    });
  });

  it("fails while Stripe is down, and lists every product once it is back", async () => {
    const h = await sellingHarness();
    h.stripe.setIntercept(() => new Response("upstream down", { status: 503 }));
    expect((await flip(h.cire.products()))._tag).toBe("BillingProviderError");
    h.stripe.setIntercept(() => undefined);
    expect((await run(h.cire.products())).map((product) => product.available)).toEqual([
      true,
      true,
    ]);
  });

  it("lists nothing, calling no one, on a billing that sells nothing", async () => {
    const h = await createHarness();
    expect(await run(h.cire.products())).toEqual([]);
    expect(h.stripe.calls).toEqual([]);
  });
});

describe("purchase replacing another", () => {
  it("closes the replaced page at Stripe and its purchase, telling no one, then opens the new one", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    const oldSession = await sessionOf(h);
    const started = await run(
      h.cire.purchase(buy({ reference: "upg_2", productId: "wedding_crimson", replaces: "upg_1" })),
    );
    const old = (await find(h))!;
    expect([oldSession.status, old.status, old.nextCheckAt]).toEqual(["expired", "expired", null]);
    expect(expires(h)[0]!.headers.get("idempotency-key")).toBe(
      `billing-checkout-expire-${String(oldSession.id)}`,
    );
    expect(started.url).toBe(
      `https://checkout.stripe.test/${(await find(h, "upg_2"))!.providerSessionId}`,
    );
    const delivered = await run(
      h.billing.handleWebhook(
        await signedEvent(
          { id: "evt_expired_1", type: "checkout.session.expired", object: oldSession },
          h.now(),
        ),
      ),
    );
    expect(delivered.status).toBe(200);
    expect(h.changes).toEqual([]);
  });

  it("refuses, opening nothing, when the replaced page was already paid", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    h.stripe.pay(String((await sessionOf(h)).id));
    const error = await flip(h.cire.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    expect(error._tag).toBe("PurchaseUnsettled");
    expect([await find(h, "upg_2"), h.stripe.sessions.size]).toEqual([null, 1]);
  });

  it.each(Object.keys(STATUS_PATHS))(
    "refuses with no Stripe call, even to look the price up, when the replaced purchase is %s",
    async (status) => {
      const h = await sellingHarness();
      await run(h.cire.purchase(buy()));
      await moveTo(h, "upg_1", STATUS_PATHS[status]!);
      h.advance(DEFAULT_TUNING.catalogueTtlMs);
      const calls = h.stripe.calls.length;
      const error = await flip(h.cire.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
      expect(error._tag).toBe("PurchaseUnsettled");
      expect(h.stripe.calls.length).toBe(calls);
      expect(await find(h, "upg_2")).toBeNull();
    },
  );

  it("reads the new and the replaced reference in one statement", async () => {
    const h = await sellingHarness();
    failFirstCreate(h);
    await flip(h.cire.purchase(buy()));
    const statements = recordStatements(h.db);
    await run(h.cire.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    expect(statements).toHaveLength(4);
  });

  it("proceeds when the replaced reference is unknown", async () => {
    const h = await sellingHarness();
    const started = await run(h.cire.purchase(buy({ replaces: "upg_0" })));
    expect([started.reused, expires(h).length]).toEqual([false, 0]);
  });

  it("fails, opening nothing, when the replaced page will not close and is still open", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    h.stripe.setIntercept((call) =>
      call.path.endsWith("/expire")
        ? Response.json({ error: { type: "api_error" } }, { status: 500 })
        : undefined,
    );
    const error = await flip(h.cire.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    expect(error._tag).toBe("BillingProviderError");
    expect([await find(h, "upg_2"), (await find(h))!.status]).toEqual([null, "open"]);
  });

  it("fails, opening nothing, when the replaced page will not close and reads back with an unknown status", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    Object.assign(await sessionOf(h), { status: null });
    h.stripe.setIntercept((call) =>
      call.path.endsWith("/expire")
        ? Response.json({ error: { type: "api_error" } }, { status: 500 })
        : undefined,
    );
    const error = await flip(h.cire.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    expect(error._tag).toBe("BillingProviderError");
    expect([await find(h, "upg_2"), (await find(h))!.status]).toEqual([null, "open"]);
  });

  it("closes a replaced purchase that never got a page without calling Stripe", async () => {
    const h = await sellingHarness();
    failFirstCreate(h);
    await flip(h.cire.purchase(buy()));
    await run(h.cire.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    const old = (await find(h))!;
    expect([old.status, old.nextCheckAt, expires(h).length, h.changes]).toEqual([
      "expired",
      null,
      0,
      [],
    ]);
  });
});

describe("purchaseStatus", () => {
  it("finds no purchase under an unknown reference or another consumer", async () => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    const unknown = await flip(h.cire.purchaseStatus({ reference: "upg_9" }));
    const other = await flip(h.other.purchaseStatus({ reference: "upg_1" }));
    expect([unknown._tag, other._tag]).toEqual(["PurchaseNotFound", "PurchaseNotFound"]);
  });

  it("answers expired for an open purchase whose page has closed, writing nothing", async () => {
    const h = await sellingHarness();
    const started = await run(h.cire.purchase(buy()));
    h.setNow(started.expiresAt);
    const view = await run(h.cire.purchaseStatus({ reference: "upg_1" }));
    expect(view).toEqual({
      reference: "upg_1",
      productId: "wedding_gold",
      status: "expired",
      acknowledgedStatus: null,
      currency: "AUD",
      amountTotal: null,
      amountTax: null,
      amountRefundedByPerson: 0,
      expiresAt: started.expiresAt,
    });
    expect((await find(h))!.status).toBe("open");
  });

  it("answers open one millisecond before the page closes", async () => {
    const h = await sellingHarness();
    const started = await run(h.cire.purchase(buy()));
    h.setNow(started.expiresAt.subtract({ milliseconds: 1 }));
    const view = await run(h.cire.purchaseStatus({ reference: "upg_1" }));
    expect(view.status).toBe("open");
  });
});

const refundCreates = (h: Harness) => h.stripe.callsTo("POST", "/v1/refunds");

describe("completePurchase", () => {
  it("moves a paid purchase to completed, acknowledging paid and telling no one", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    expect(await run(h.cire.completePurchase(ref()))).toEqual({ status: "completed" });
    const row = (await find(h))!;
    expect([row.status, row.acknowledgedStatus, h.changes]).toEqual(["completed", "paid", []]);
  });

  it("changes nothing when called again", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    await run(h.cire.completePurchase(ref()));
    const completed = (await find(h))!;
    h.advance(HOUR);
    expect(await run(h.cire.completePurchase(ref()))).toEqual({ status: "completed" });
    expect(await find(h)).toEqual(completed);
  });

  it.each(["open", "expired", "refunding", "refunded", "refunded_by_person"])(
    "refuses a %s purchase with its status",
    async (status) => {
      const h = await sellingHarness();
      await run(h.cire.purchase(buy()));
      if (status === "expired") await moveTo(h, "upg_1", ["expired"]);
      else if (status !== "open") await moveTo(h, "upg_1", STATUS_PATHS[status]!);
      const error = await flip(h.cire.completePurchase(ref()));
      expect(error).toMatchObject({ _tag: "PurchaseStateRefused", status });
      expect((await find(h))!.status).toBe(status);
    },
  );

  it("refuses with the fresh status when the purchase moves between its read and its write", async () => {
    const h = await sellingHarness({
      wrap: (inner) => {
        const purchases = inner.purchases!;
        const racing: PurchaseStorage = {
          ...purchases,
          transitionPurchase: (input) =>
            input.to === "completed"
              ? purchases
                  .transitionPurchase({ ...input, to: "refunded_by_person", set: {} })
                  .pipe(Effect.andThen(purchases.transitionPurchase(input)))
              : purchases.transitionPurchase(input),
        };
        return { ...inner, purchases: racing };
      },
    });
    await paidPurchase(h);
    const error = await flip(h.cire.completePurchase(ref()));
    expect(error).toMatchObject({ _tag: "PurchaseStateRefused", status: "refunded_by_person" });
  });
});

describe("refundPurchase", () => {
  it("refunds the whole payment once, under the purchase's key, and tells the consumer", async () => {
    const h = await sellingHarness();
    const paid = await paidPurchase(h);
    expect(await run(h.cire.refundPurchase(ref()))).toEqual({ status: "refunded" });
    const [call] = refundCreates(h);
    expect(call!.headers.get("idempotency-key")).toBe(`billing-refund-${paid.id}`);
    expect(call!.form).toEqual({
      payment_intent: paid.providerPaymentIntentId,
      reason: "requested_by_customer",
      "metadata[billing_purchase]": paid.id,
    });
    const row = (await find(h))!;
    expect([row.status, row.providerRefundId, row.nextCheckAt, row.refundRequestedAt]).toEqual([
      "refunded",
      h.stripe.refunds[0]!.id,
      null,
      h.now(),
    ]);
    expect(h.changes).toEqual([{ consumer: "cire", reference: "upg_1", status: "refunded" }]);
  });

  it("makes no second Stripe call when asked again", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    await run(h.cire.refundPurchase(ref()));
    expect(await run(h.cire.refundPurchase(ref()))).toEqual({ status: "refunded" });
    expect(refundCreates(h)).toHaveLength(1);
  });

  it("makes one refund for two calls racing", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    const answers = await Promise.all([
      run(h.cire.refundPurchase(ref())),
      run(h.cire.refundPurchase(ref())),
    ]);
    expect(refundCreates(h)).toHaveLength(1);
    expect(answers.map((a) => a.status)).toContain("refunded");
  });

  it("answers refunding and checks again in an hour when the create fails", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    h.stripe.setIntercept((call) =>
      call.path === "/v1/refunds"
        ? Response.json({ error: { type: "api_error" } }, { status: 500 })
        : undefined,
    );
    expect(await run(h.cire.refundPurchase(ref()))).toEqual({ status: "refunding" });
    const row = (await find(h))!;
    expect([row.status, row.nextCheckAt, row.refundAttempts, h.changes]).toEqual([
      "refunding",
      h.now().add({ milliseconds: HOUR }),
      1,
      [],
    ]);
  });

  it("stays refunding while Stripe holds the refund pending", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    h.stripe.refundStatuses.push("pending");
    const statements = recordStatements(h.db);
    expect(await run(h.cire.refundPurchase(ref()))).toEqual({ status: "refunding" });
    expect(statements).toHaveLength(3);
    const row = (await find(h))!;
    expect([row.status, row.providerRefundId, h.changes]).toEqual([
      "refunding",
      h.stripe.refunds[0]!.id,
      [],
    ]);
  });

  it("moves to refund_failed and tells the consumer when Stripe fails the refund", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    h.stripe.refundStatuses.push("failed");
    expect(await run(h.cire.refundPurchase(ref()))).toEqual({ status: "refund_failed" });
    expect([(await find(h))!.nextCheckAt, h.changes]).toEqual([
      null,
      [{ consumer: "cire", reference: "upg_1", status: "refund_failed" }],
    ]);
  });

  it.each(["open", "completed", "expired", "refunded_by_person"])(
    "refuses a %s purchase with its status",
    async (status) => {
      const h = await sellingHarness();
      await run(h.cire.purchase(buy()));
      if (status === "expired") await moveTo(h, "upg_1", ["expired"]);
      else if (status !== "open") await moveTo(h, "upg_1", STATUS_PATHS[status]!);
      const error = await flip(h.cire.refundPurchase(ref()));
      expect(error).toMatchObject({ _tag: "PurchaseStateRefused", status });
      expect(refundCreates(h)).toHaveLength(0);
    },
  );

  it("records a person's full refund when Stripe says the payment is already refunded", async () => {
    const h = await sellingHarness();
    const paid = await paidPurchase(h);
    h.stripe.personRefund(paid.providerPaymentIntentId!);
    expect(await run(h.cire.refundPurchase(ref()))).toEqual({ status: "refunded_by_person" });
    const row = (await find(h))!;
    expect([row.status, row.amountRefundedByPerson]).toEqual(["refunded_by_person", 7900]);
    expect(h.changes).toEqual([
      { consumer: "cire", reference: "upg_1", status: "refunded_by_person" },
    ]);
  });
});

describe("acknowledgePurchase", () => {
  const resendable = (h: Harness) =>
    run(
      h.purchases.claimPurchasesToResend({
        now: h.now().add({ milliseconds: 24 * HOUR }),
        limit: 10,
        earlyWindowMs: 2 * HOUR,
        earlyGapMs: HOUR / 4,
        lateGapMs: 6 * HOUR,
      }),
    );

  it("takes a purchase out of the re-send once its current status is acknowledged", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    await run(h.cire.refundPurchase(ref()));
    const answer = await run(h.cire.acknowledgePurchase({ ...ref(), status: "refunded" }));
    expect(answer).toEqual({ status: "refunded", acknowledged: true });
    expect(await resendable(h)).toEqual([]);
  });

  it("changes nothing for a stale acknowledgement, leaving the purchase waiting", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    await run(h.cire.refundPurchase(ref()));
    const answer = await run(h.cire.acknowledgePurchase({ ...ref(), status: "paid" }));
    expect(answer).toEqual({ status: "refunded", acknowledged: false });
    expect((await resendable(h)).map((row) => row.status)).toEqual(["refunded"]);
  });

  it.each(["open", "completed", "expired", "refunding"] as const)(
    "refuses to acknowledge %s",
    async (status) => {
      const h = await sellingHarness();
      await paidPurchase(h);
      const error = await flip(h.cire.acknowledgePurchase({ ...ref(), status }));
      expect(error).toMatchObject({ _tag: "AcknowledgementRefused", status });
    },
  );

  it("finds no purchase under an unknown reference", async () => {
    const h = await sellingHarness();
    const error = await flip(h.cire.acknowledgePurchase({ ...ref("upg_9"), status: "paid" }));
    expect(error._tag).toBe("PurchaseNotFound");
  });

  it("lands in one statement, and reads the purchase only when it did not land", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    const landed = recordStatements(h.db);
    expect(await run(h.cire.acknowledgePurchase({ ...ref(), status: "paid" }))).toEqual({
      status: "paid",
      acknowledged: true,
    });
    expect(landed).toHaveLength(1);
    const missed = recordStatements(h.db);
    expect(await run(h.cire.acknowledgePurchase({ ...ref(), status: "refunded" }))).toEqual({
      status: "paid",
      acknowledged: false,
    });
    expect(missed).toHaveLength(2);
  });

  it("stops re-sending a paid purchase once paid is acknowledged, leaving it paid", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    expect((await resendable(h)).map((row) => row.status)).toEqual(["paid"]);
    const answer = await run(h.cire.acknowledgePurchase({ ...ref(), status: "paid" }));
    expect(answer).toEqual({ status: "paid", acknowledged: true });
    expect([await resendable(h), (await find(h))!.status]).toEqual([[], "paid"]);
  });
});

describe("forgetPurchase", () => {
  it("deletes a settled purchase, answering whether one was held", async () => {
    const h = await sellingHarness();
    await paidPurchase(h);
    await run(h.cire.completePurchase(ref()));
    expect(await run(h.other.forgetPurchase(ref()))).toBe(false);
    expect(await run(h.cire.forgetPurchase(ref()))).toBe(true);
    expect([await find(h), await run(h.cire.forgetPurchase(ref()))]).toEqual([null, false]);
    expect((await flip(h.cire.purchaseStatus(ref())))._tag).toBe("PurchaseNotFound");
  });

  it.each(["open", "refunding"] as const)("refuses a %s purchase and keeps it", async (status) => {
    const h = await sellingHarness();
    await run(h.cire.purchase(buy()));
    if (status === "refunding") await moveTo(h, "upg_1", STATUS_PATHS.refunding!);
    const error = await flip(h.cire.forgetPurchase(ref()));
    expect(error).toMatchObject({ _tag: "PurchaseStateRefused", status });
    expect((await find(h))!.status).toBe(status);
  });

  it("deletes a purchase that settles between its refusal and its read", async () => {
    let settled = false;
    const h = await sellingHarness({
      wrap: (inner) => {
        const purchases = inner.purchases!;
        const settling: PurchaseStorage = {
          ...purchases,
          forgetPurchase: (input) =>
            purchases.forgetPurchase(input).pipe(
              Effect.tap((deleted) =>
                deleted || settled
                  ? Effect.void
                  : Effect.gen(function* () {
                      settled = true;
                      const row = (yield* purchases.findPurchase(input))!;
                      yield* purchases.transitionPurchase({
                        id: row.id,
                        from: ["refunding"],
                        to: "refunded",
                        now: T0,
                      });
                    }),
              ),
            ),
        };
        return { ...inner, purchases: settling };
      },
    });
    await paidPurchase(h);
    await moveTo(h, "upg_1", ["refunding"]);
    expect(await run(h.cire.forgetPurchase(ref()))).toBe(true);
    expect(await find(h)).toBeNull();
  });
});

describe("purchase change logs", () => {
  it("name the purchase id and never its reference, payment intent or URL", async () => {
    const entries: string[] = [];
    const capture = Logger.layer([
      Logger.make(({ message, fiber }) => {
        entries.push(
          inspect([message, fiber.getRef(References.CurrentLogAnnotations)], { depth: 8 }),
        );
      }),
    ]);
    const h = await sellingHarness({
      hooks: {
        onAccess: () => Effect.void,
        onPurchaseChanges: (changes) =>
          Effect.fail(`queue refused ${changes.map((c) => c.reference).join()}`),
      },
    });
    const paid = await paidPurchase(h);
    const answer = await Effect.runPromise(
      h.cire.refundPurchase(ref()).pipe(Effect.provide(capture)),
    );
    expect(answer).toEqual({ status: "refunded" });
    const logged = entries.join("\n");
    expect(logged).toContain(paid.id);
    for (const secret of ["upg_1", paid.providerPaymentIntentId!, HOST_ORIGIN, "checkout.stripe"]) {
      expect(logged).not.toContain(secret);
    }
  });
});
