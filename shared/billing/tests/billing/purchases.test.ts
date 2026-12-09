import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import type { PurchaseStatus, PurchaseStorage } from "../../src";
import {
  APP_ORIGIN,
  badge,
  crimson,
  createHarness,
  flip,
  gold,
  HOST_ORIGIN,
  HOUR,
  run,
  T0,
  unix,
} from "../support/billing";
import { signedEvent, type StripeCall } from "../support/fake-stripe";

type Harness = Awaited<ReturnType<typeof createHarness>>;

const buy = (
  over: Partial<{
    consumer: string;
    reference: string;
    productId: "wedding_gold" | "wedding_crimson" | "badge";
    successUrl: string;
    cancelUrl: string;
    replaces: string;
  }> = {},
) => ({
  consumer: "cire",
  reference: "upg_1",
  productId: "wedding_gold" as const,
  successUrl: `${HOST_ORIGIN}/upgrade/done`,
  cancelUrl: `${HOST_ORIGIN}/upgrade`,
  ...over,
});

const isCreate = (call: StripeCall) =>
  call.method === "POST" && call.path === "/v1/checkout/sessions";
const creates = (h: Harness) => h.stripe.calls.filter(isCreate);
const expires = (h: Harness) =>
  h.stripe.callsTo("POST", /^\/v1\/checkout\/sessions\/[^/]+\/expire$/);
const find = (h: Harness, reference = "upg_1", consumer = "cire") =>
  run(h.purchases.findPurchase({ consumer, reference }));
const sessionOf = async (h: Harness, reference = "upg_1") =>
  h.stripe.sessions.get((await find(h, reference))!.providerSessionId!)!;

const sellingHarness = (options: Parameters<typeof createHarness>[0] = {}) =>
  createHarness({ purchases: true, ...options });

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

const STATUS_PATHS: Record<string, readonly PurchaseStatus[]> = {
  paid: ["paid"],
  completed: ["paid", "completed"],
  refunding: ["paid", "refunding"],
  refunded: ["paid", "refunding", "refunded"],
  refund_failed: ["paid", "refunding", "refund_failed"],
  refunded_by_person: ["paid", "refunded_by_person"],
};

const moveTo = async (h: Harness, reference: string, path: readonly PurchaseStatus[]) => {
  let row = (await find(h, reference))!;
  for (const to of path) {
    row = (await run(
      h.purchases.transitionPurchase({ id: row.id, from: [row.status], to, now: h.now() }),
    ))!;
  }
  return row;
};

describe("purchase refusals", () => {
  it("refuses a product it does not sell, writing nothing and calling no one", async () => {
    const h = await sellingHarness();
    const error = await flip(h.billing.purchase(buy({ productId: "wedding_platinum" as never })));
    expect(error).toMatchObject({ _tag: "UnknownProduct", productId: "wedding_platinum" });
    expect([await find(h), h.stripe.calls.length]).toEqual([null, 0]);
  });

  it("refuses another consumer's product as unknown", async () => {
    const h = await sellingHarness();
    const error = await flip(h.billing.purchase(buy({ productId: "badge" })));
    expect(error._tag).toBe("UnknownProduct");
    expect(badge.consumer).toBe("other");
    expect([await find(h), h.stripe.calls.length]).toEqual([null, 0]);
  });

  it("refuses a return URL off the product's own origins, even one on the instance's", async () => {
    const h = await sellingHarness();
    const success = await flip(
      h.billing.purchase(buy({ successUrl: `${APP_ORIGIN}/billing/done` })),
    );
    const cancel = await flip(
      h.billing.purchase(buy({ cancelUrl: "https://elsewhere.example.test/upgrade" })),
    );
    expect([success, cancel]).toMatchObject([
      { _tag: "ReturnUrlRefused", field: "successUrl" },
      { _tag: "ReturnUrlRefused", field: "cancelUrl" },
    ]);
    expect([await find(h), h.stripe.calls.length]).toEqual([null, 0]);
  });

  it("refuses a product with no active price under its lookup key", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", { lookup_key: null });
    const error = await flip(h.billing.purchase(buy()));
    expect(error).toMatchObject({ _tag: "ProductUnavailable", reason: "missing" });
    expect(await find(h)).toBeNull();
  });

  it("refuses a price that belongs to another product", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", { metadata: { product_id: "wedding_crimson" } });
    const error = await flip(h.billing.purchase(buy()));
    expect(error).toMatchObject({ _tag: "ProductUnavailable", reason: "mismatched" });
    expect(await find(h)).toBeNull();
  });

  it("refuses a recurring price", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", { recurring: { interval: "month" } });
    const error = await flip(h.billing.purchase(buy()));
    expect(error).toMatchObject({ _tag: "ProductUnavailable", reason: "recurring" });
    expect(await find(h)).toBeNull();
  });

  it("refuses a price whose tax behaviour is not the product's", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", { tax_behavior: "exclusive" });
    const error = await flip(h.billing.purchase(buy()));
    expect(error).toMatchObject({ _tag: "ProductUnavailable", reason: "tax_behavior" });
    expect(await find(h)).toBeNull();
  });

  it("refuses a price that is not offered in the product's currency", async () => {
    const h = await sellingHarness();
    editPrice(h, "price_gold", {
      currency: "usd",
      currency_options: { usd: { unit_amount: 5500, tax_behavior: "inclusive" } },
    });
    const error = await flip(h.billing.purchase(buy()));
    expect(error).toMatchObject({ _tag: "ProductUnavailable", reason: "currency" });
    expect(await find(h)).toBeNull();
  });

  it("refuses to replace the reference it is starting", async () => {
    const h = await sellingHarness();
    const error = await flip(h.billing.purchase(buy({ replaces: "upg_1" })));
    expect(error._tag).toBe("ReferenceUsed");
    expect([await find(h), h.stripe.calls.length]).toEqual([null, 0]);
  });

  it("leaves the replaced page alone when the call is refused before it would close it", async () => {
    const h = await sellingHarness();
    const old = await run(h.billing.purchase(buy()));
    await run(h.billing.purchase(buy({ reference: "upg_2", productId: "wedding_crimson" })));
    const replacing = { reference: "upg_3", replaces: "upg_1" };
    const refusals = [
      await flip(h.billing.purchase(buy({ ...replacing, productId: "nope" as never }))),
      await flip(h.billing.purchase(buy({ ...replacing, successUrl: `${APP_ORIGIN}/x` }))),
      await flip(h.billing.purchase(buy({ reference: "upg_2", replaces: "upg_1" }))),
    ];
    editPrice(h, "price_gold", { lookup_key: null });
    refusals.push(await flip(h.billing.purchase(buy(replacing))));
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
  it("opens a card-only payment page with exactly the purchase's parameters and key", async () => {
    const h = await sellingHarness();
    const started = await run(h.billing.purchase(buy()));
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
      url: `https://checkout.stripe.test/${row.providerSessionId}`,
      reused: false,
      expiresAt: new Date(expiresAt * 1000),
    });
    expect([row.status, row.expiresAt, row.nextCheckAt, row.priceId, row.automaticTax]).toEqual([
      "open",
      new Date(expiresAt * 1000),
      new Date(expiresAt * 1000),
      "price_gold",
      true,
    ]);
    expect(h.changes).toEqual([]);
  });

  it("answers a retry with the same page, without looking the price up again", async () => {
    const h = await sellingHarness();
    const first = await run(h.billing.purchase(buy()));
    h.advance(HOUR);
    const again = await run(h.billing.purchase(buy()));
    expect(again).toEqual({ ...first, reused: true });
    expect(creates(h)).toHaveLength(1);
    expect(h.stripe.callsTo("GET", "/v1/prices")).toHaveLength(1);
  });

  it("opens one page for two calls racing on one reference", async () => {
    const { h, polling, release } = await racingHarness();
    const racing = Promise.all([run(h.billing.purchase(buy())), run(h.billing.purchase(buy()))]);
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
    const first = Effect.runPromise(Effect.flip(h.billing.purchase(buy())));
    await createHeld;
    const second = Effect.runPromise(Effect.flip(h.billing.purchase(buy())));
    await polling;
    await run(h.billing.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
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
    await run(h.billing.purchase(buy()));
    const calls = h.stripe.calls.length;
    const error = await flip(h.billing.purchase(buy({ productId: "wedding_crimson" })));
    expect(error._tag).toBe("ReferenceUsed");
    expect(h.stripe.calls.length).toBe(calls);
  });

  it("refuses a reference whose purchase expired, or whose page has closed, with no call", async () => {
    const h = await sellingHarness();
    await run(h.billing.purchase(buy()));
    await run(h.billing.purchase(buy({ reference: "upg_2" })));
    await moveTo(h, "upg_1", ["expired"]);
    h.advance(23 * HOUR);
    const calls = h.stripe.calls.length;
    const expired = await flip(h.billing.purchase(buy()));
    const closed = await flip(h.billing.purchase(buy({ reference: "upg_2" })));
    expect([expired._tag, closed._tag]).toEqual(["ReferenceUsed", "ReferenceUsed"]);
    expect(h.stripe.calls.length).toBe(calls);
    expect((await find(h, "upg_2"))!.status).toBe("open");
  });

  it("retries a failed create with the same key and body, even after the product's tax setting changes", async () => {
    const h = await sellingHarness();
    failFirstCreate(h);
    const failed = await flip(h.billing.purchase(buy()));
    expect(failed._tag).toBe("BillingProviderError");
    const stranded = (await find(h))!;
    expect([stranded.status, stranded.providerSessionId]).toEqual(["open", null]);

    const redeployed = h.rebuild([{ ...gold, tax: { automatic: false } }, crimson, badge]);
    const started = await run(redeployed.purchase(buy()));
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
    expect((await flip(h.billing.purchase(buy())))._tag).toBe("BillingProviderError");
    const started = await run(h.billing.purchase(buy()));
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
    expect((await flip(h.billing.purchase(buy())))._tag).toBe("BillingProviderError");
    expect((await flip(h.billing.purchase(buy())))._tag).toBe("BillingProviderError");
    const fresh = await run(h.billing.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    expect(fresh.reused).toBe(false);
    expect((await find(h))!.status).toBe("expired");
  });

  it("refuses with no new page when its stored page has been paid", async () => {
    const h = await sellingHarness();
    await run(h.billing.purchase(buy()));
    h.stripe.pay(String((await sessionOf(h)).id));
    const error = await flip(h.billing.purchase(buy()));
    expect(error._tag).toBe("PurchaseUnsettled");
    expect([(await find(h))!.status, h.stripe.sessions.size]).toEqual(["open", 1]);
  });

  it("closes its purchase and refuses when its stored page has expired", async () => {
    const h = await sellingHarness();
    await run(h.billing.purchase(buy()));
    Object.assign(await sessionOf(h), { status: "expired", url: null });
    const error = await flip(h.billing.purchase(buy()));
    expect(error._tag).toBe("ReferenceUsed");
    expect((await find(h))!.status).toBe("expired");
    expect([h.stripe.sessions.size, h.changes]).toEqual([1, []]);
  });

  it("answers a stored open page whatever return URLs the retry sends", async () => {
    const h = await sellingHarness();
    const first = await run(h.billing.purchase(buy()));
    const again = await run(
      h.billing.purchase(
        buy({ successUrl: `${HOST_ORIGIN}/other/done`, cancelUrl: `${HOST_ORIGIN}/other` }),
      ),
    );
    expect(again).toEqual({ ...first, reused: true });
    expect(creates(h)).toHaveLength(1);
  });

  it("refuses a retry with other return URLs while no page exists yet", async () => {
    const h = await sellingHarness();
    failFirstCreate(h);
    await flip(h.billing.purchase(buy()));
    const calls = h.stripe.calls.length;
    const error = await flip(h.billing.purchase(buy({ successUrl: `${HOST_ORIGIN}/other/done` })));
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
    const error = await flip(h.billing.purchase(buy()));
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
    const error = await flip(h.billing.purchase(buy()));
    expect(error._tag).toBe("ReferenceUsed");
    expect(creates(h)).toHaveLength(0);
  });

  it("closes a purchase with no page and under 31 minutes left, with no call", async () => {
    const h = await sellingHarness();
    failFirstCreate(h);
    await flip(h.billing.purchase(buy()));
    const row = (await find(h))!;
    h.setNow(new Date(row.expiresAt.getTime() - 30 * 60_000));
    const calls = h.stripe.calls.length;
    const error = await flip(h.billing.purchase(buy()));
    expect(error._tag).toBe("ReferenceUsed");
    expect([(await find(h))!.status, h.stripe.calls.length, h.changes]).toEqual([
      "expired",
      calls,
      [],
    ]);
  });
});

describe("purchase replacing another", () => {
  it("closes the replaced page at Stripe and its purchase, telling no one, then opens the new one", async () => {
    const h = await sellingHarness();
    await run(h.billing.purchase(buy()));
    const oldSession = await sessionOf(h);
    const started = await run(
      h.billing.purchase(
        buy({ reference: "upg_2", productId: "wedding_crimson", replaces: "upg_1" }),
      ),
    );
    expect([oldSession.status, (await find(h))!.status]).toEqual(["expired", "expired"]);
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
    await run(h.billing.purchase(buy()));
    h.stripe.pay(String((await sessionOf(h)).id));
    const error = await flip(h.billing.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    expect(error._tag).toBe("PurchaseUnsettled");
    expect([await find(h, "upg_2"), h.stripe.sessions.size]).toEqual([null, 1]);
  });

  it.each(Object.keys(STATUS_PATHS))(
    "refuses with no call but the price lookup when the replaced purchase is %s",
    async (status) => {
      const h = await sellingHarness();
      await run(h.billing.purchase(buy()));
      await moveTo(h, "upg_1", STATUS_PATHS[status]!);
      const calls = h.stripe.calls.length;
      const error = await flip(h.billing.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
      expect(error._tag).toBe("PurchaseUnsettled");
      expect(h.stripe.calls.slice(calls).map((c) => `${c.method} ${c.path}`)).toEqual([
        "GET /v1/prices",
      ]);
      expect(await find(h, "upg_2")).toBeNull();
    },
  );

  it("proceeds when the replaced reference is unknown", async () => {
    const h = await sellingHarness();
    const started = await run(h.billing.purchase(buy({ replaces: "upg_0" })));
    expect([started.reused, expires(h).length]).toEqual([false, 0]);
  });

  it("fails, opening nothing, when the replaced page will not close and is still open", async () => {
    const h = await sellingHarness();
    await run(h.billing.purchase(buy()));
    h.stripe.setIntercept((call) =>
      call.path.endsWith("/expire")
        ? Response.json({ error: { type: "api_error" } }, { status: 500 })
        : undefined,
    );
    const error = await flip(h.billing.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    expect(error._tag).toBe("BillingProviderError");
    expect([await find(h, "upg_2"), (await find(h))!.status]).toEqual([null, "open"]);
  });

  it("closes a replaced purchase that never got a page without calling Stripe", async () => {
    const h = await sellingHarness();
    failFirstCreate(h);
    await flip(h.billing.purchase(buy()));
    await run(h.billing.purchase(buy({ reference: "upg_2", replaces: "upg_1" })));
    expect([(await find(h))!.status, expires(h).length, h.changes]).toEqual(["expired", 0, []]);
  });
});

describe("purchaseStatus", () => {
  it("finds no purchase under an unknown reference or another consumer", async () => {
    const h = await sellingHarness();
    await run(h.billing.purchase(buy()));
    const unknown = await flip(h.billing.purchaseStatus({ consumer: "cire", reference: "upg_9" }));
    const other = await flip(h.billing.purchaseStatus({ consumer: "other", reference: "upg_1" }));
    expect([unknown._tag, other._tag]).toEqual(["PurchaseNotFound", "PurchaseNotFound"]);
  });

  it("answers expired for an open purchase whose page has closed, writing nothing", async () => {
    const h = await sellingHarness();
    const started = await run(h.billing.purchase(buy()));
    h.setNow(started.expiresAt);
    const view = await run(h.billing.purchaseStatus({ consumer: "cire", reference: "upg_1" }));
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
    const started = await run(h.billing.purchase(buy()));
    h.setNow(new Date(started.expiresAt.getTime() - 1));
    const view = await run(h.billing.purchaseStatus({ consumer: "cire", reference: "upg_1" }));
    expect(view.status).toBe("open");
  });
});
