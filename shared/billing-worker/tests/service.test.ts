import {
  AcknowledgementRefused,
  BillingProviderError,
  BillingStorageError,
  ProductUnavailable,
  PurchaseNotFound,
  PurchaseStateRefused,
  PurchaseUnsettled,
  ReferenceRetryChanged,
  ReferenceUsed,
  ReturnUrlRefused,
  UnknownProduct,
} from "@shared/billing";
import { Temporal } from "@shared/temporal";
import { Effect, Logger, References } from "effect";
import { describe, expect, it } from "vitest";

import { billingCustomers, billingPurchases, billingSubscriptions } from "../src/db/schema";
import { customerRef } from "../src/refs";
import {
  acknowledgePurchase,
  catalogue,
  check,
  checkout,
  completePurchase,
  forget,
  portal,
  products,
  purchase,
  purchaseStatus,
  refundPurchase,
  status,
} from "../src/service";
import { PURCHASE_ORIGIN } from "./support/catalogue";
import { harness, ISSUER, RETURN_ORIGIN } from "./support/harness";
import { recordStatements } from "./support/statements";

const REF = customerRef(ISSUER, "org_vendor");
const DAY_MS = 24 * 60 * 60 * 1000;

const checkoutInput = (overrides: Partial<Parameters<typeof checkout>[1]> = {}) => ({
  ref: REF,
  plan: "vendor_pro_monthly" as const,
  currency: "AUD",
  successUrl: `${RETURN_ORIGIN}/billing/done`,
  cancelUrl: `${RETURN_ORIGIN}/billing`,
  ...overrides,
});

describe("check", () => {
  it("answers not allowed, without failing, for a reference with no billing row", async () => {
    const { deps } = await harness();
    expect(await check(deps, REF, "vendor_pro")).toEqual({
      ok: true,
      allowed: false,
      reason: "none",
      status: null,
      until: null,
    });
  });

  it("refuses a feature the plans do not declare", async () => {
    const { deps } = await harness();
    expect(await check(deps, REF, "vendor_free" as "vendor_pro")).toEqual({
      ok: false,
      error: "unknown_feature",
    });
  });

  it("answers unavailable, never a rejection, when the package dies mid-call", async () => {
    const { deps } = await harness();
    const dying = {
      ...deps,
      billing: { ...deps.billing, check: () => Effect.die(new Error("scripted defect")) },
    };
    await expect(check(dying, REF, "vendor_pro")).resolves.toEqual({
      ok: false,
      error: "unavailable",
    });
  });
});

describe("status", () => {
  it("answers the organisation's subscriptions and what they open", async () => {
    const { db, deps } = await harness();
    const now = Temporal.Now.instant();
    await db.insert(billingCustomers).values({
      id: "bcus_status",
      customerRef: REF,
      providerCustomerId: "cus_status",
      createdAt: now.subtract({ milliseconds: DAY_MS }),
    });
    await db.insert(billingSubscriptions).values({
      providerSubscriptionId: "sub_status",
      customerRef: REF,
      planId: "vendor_pro_monthly",
      providerPriceId: "price_vendor_pro_monthly",
      interval: "month",
      status: "active",
      currency: "AUD",
      currentPeriodStart: now.subtract({ milliseconds: DAY_MS }),
      currentPeriodEnd: now.add({ milliseconds: 29 * DAY_MS }),
      fetchStartedAt: now.subtract({ milliseconds: DAY_MS }),
    });
    expect(await status(deps, REF)).toMatchObject({
      ok: true,
      customerRef: REF,
      subscriptions: [
        { subscriptionId: "sub_status", planId: "vendor_pro_monthly", status: "active" },
      ],
      grants: [],
      features: { vendor_pro: { allowed: true, reason: "subscription" } },
    });
  });
});

describe("portal", () => {
  it("refuses an organisation that has never been to Checkout", async () => {
    const { deps, stripe } = await harness();
    expect(await portal(deps, { ref: REF, returnUrl: `${RETURN_ORIGIN}/billing` })).toEqual({
      ok: false,
      error: "no_billing_customer",
    });
    expect(stripe.calls).toEqual([]);
  });

  it("answers Stripe's portal URL once the organisation has a Stripe customer", async () => {
    const { deps, stripe } = await harness();
    expect((await checkout(deps, checkoutInput())).ok).toBe(true);
    const answer = await portal(deps, { ref: REF, returnUrl: `${RETURN_ORIGIN}/billing` });
    expect(answer).toEqual({
      ok: true,
      url: expect.stringMatching(/^https:\/\/billing\.stripe\.test\//),
    });
    expect(stripe.callsTo("POST", "/v1/billing_portal/sessions")).toHaveLength(1);
  });
});

describe("catalogue", () => {
  it("answers both vendor plans with their AUD and INR amounts", async () => {
    const { deps } = await harness();
    const answer = await catalogue(deps);
    expect(answer).toMatchObject({
      ok: true,
      plans: [
        {
          planId: "vendor_pro_monthly",
          available: true,
          prices: expect.arrayContaining([
            { currency: "AUD", unitAmount: 4900 },
            { currency: "INR", unitAmount: 199900 },
          ]),
        },
        {
          planId: "vendor_pro_annual",
          available: true,
          prices: expect.arrayContaining([
            { currency: "AUD", unitAmount: 49000 },
            { currency: "INR", unitAmount: 1999000 },
          ]),
        },
      ],
    });
  });

  it("answers unavailable when Stripe is down", async () => {
    const { deps, stripe } = await harness();
    stripe.setIntercept(() => new Response("upstream down", { status: 503 }));
    expect(await catalogue(deps)).toEqual({ ok: false, error: "unavailable" });
  });
});

describe("checkout", () => {
  it("refuses a currency other than AUD or INR before Stripe is called", async () => {
    const { deps, stripe } = await harness();
    expect(await checkout(deps, checkoutInput({ currency: "USD" }))).toEqual({
      ok: false,
      error: "currency_refused",
    });
    expect(stripe.calls).toEqual([]);
  });

  it("refuses while BILLING_CHECKOUT_ENABLED is not true, before Stripe is called", async () => {
    const { deps, stripe } = await harness({ checkoutEnabled: false });
    expect(await checkout(deps, checkoutInput())).toEqual({
      ok: false,
      error: "checkout_disabled",
    });
    expect(stripe.calls).toEqual([]);
  });

  it("refuses a return URL off the allowed origins before Stripe is called", async () => {
    const { deps, stripe } = await harness();
    expect(
      await checkout(deps, checkoutInput({ successUrl: "https://evil.example.test/done" })),
    ).toEqual({ ok: false, error: "return_url_refused" });
    expect(stripe.calls).toEqual([]);
  });

  it("answers unavailable when Stripe is down", async () => {
    const { deps, stripe } = await harness();
    stripe.setIntercept(() => new Response("upstream down", { status: 503 }));
    expect(await checkout(deps, checkoutInput())).toEqual({ ok: false, error: "unavailable" });
  });

  it("answers unavailable when Stripe does not answer within the call timeout", async () => {
    const { deps, stripe } = await harness({ stripeTimeoutMs: 50 });
    stripe.setIntercept(
      (call) =>
        new Promise<Response | undefined>((resolve) => {
          if (call.path !== "/v1/prices") resolve(undefined);
        }),
    );
    expect(await checkout(deps, checkoutInput())).toEqual({ ok: false, error: "unavailable" });
  });

  it("opens a subscription Checkout in AUD with Stripe Tax and tax id collection", async () => {
    const { deps, stripe } = await harness();
    const answer = await checkout(deps, checkoutInput());
    expect(answer).toMatchObject({ ok: true, reused: false });
    const [session] = stripe.callsTo("POST", "/v1/checkout/sessions");
    expect(session?.form).toMatchObject({
      mode: "subscription",
      currency: "aud",
      "automatic_tax[enabled]": "true",
      "tax_id_collection[enabled]": "true",
    });
  });

  it.each([
    ["inr", "inr"],
    ["INR", "inr"],
    ["aud", "aud"],
  ])("opens Checkout for the currency %s, in either case", async (currency, sent) => {
    const { deps, stripe } = await harness();
    expect(await checkout(deps, checkoutInput({ currency }))).toMatchObject({ ok: true });
    expect(stripe.callsTo("POST", "/v1/checkout/sessions")[0]?.form.currency).toBe(sent);
  });
});

describe("forget", () => {
  it("deletes the organisation's Stripe customer and its rows, and answers that it did", async () => {
    const { db, deps, stripe } = await harness();
    expect((await checkout(deps, checkoutInput())).ok).toBe(true);
    const stripeId = stripe.callsTo("POST", "/v1/checkout/sessions")[0]?.form.customer ?? "";

    expect(await forget(deps, REF)).toEqual({ ok: true, forgotten: true });
    expect(stripe.callsTo("DELETE", `/v1/customers/${stripeId}`)).toHaveLength(1);
    expect(stripe.customers.has(stripeId)).toBe(false);
    expect(await db.select().from(billingCustomers)).toEqual([]);

    expect(await forget(deps, REF)).toEqual({ ok: true, forgotten: false });
  });

  it("answers unavailable and keeps the rows when Stripe fails the delete, so a retry finishes", async () => {
    const { db, deps, stripe } = await harness();
    expect((await checkout(deps, checkoutInput())).ok).toBe(true);
    stripe.setIntercept((call) =>
      call.method === "DELETE" ? new Response("upstream down", { status: 503 }) : undefined,
    );
    expect(await forget(deps, REF)).toEqual({ ok: false, error: "unavailable" });
    expect(await db.select().from(billingCustomers)).toHaveLength(1);

    stripe.setIntercept(() => undefined);
    expect(await forget(deps, REF)).toEqual({ ok: true, forgotten: true });
    expect(stripe.customers.size).toBe(0);
    expect(await db.select().from(billingCustomers)).toEqual([]);
  });
});

describe("every call naming a customer", () => {
  it.each([
    ["check", (deps: ServiceDepsOf) => check(deps, "not-a-ref", "vendor_pro")],
    ["status", (deps: ServiceDepsOf) => status(deps, "not-a-ref")],
    ["checkout", (deps: ServiceDepsOf) => checkout(deps, checkoutInput({ ref: "not-a-ref" }))],
    [
      "portal",
      (deps: ServiceDepsOf) => portal(deps, { ref: "not-a-ref", returnUrl: RETURN_ORIGIN }),
    ],
    ["forget", (deps: ServiceDepsOf) => forget(deps, "not-a-ref")],
  ])("%s refuses a malformed reference before any read or call", async (_name, call) => {
    const { deps, stripe } = await harness();
    expect(await call(deps)).toEqual({ ok: false, error: "invalid_ref" });
    expect(stripe.calls).toEqual([]);
  });
});

type ServiceDepsOf = Awaited<ReturnType<typeof harness>>["deps"];

const purchaseInput = (overrides: Record<string, unknown> = {}) => ({
  reference: "upg_1",
  product: "wedding_gold" as const,
  successUrl: `${PURCHASE_ORIGIN}/upgrade/done`,
  cancelUrl: `${PURCHASE_ORIGIN}/upgrade`,
  ...overrides,
});

const seedPurchase = (
  db: Awaited<ReturnType<typeof harness>>["db"],
  row: { readonly consumer: string; readonly reference: string; readonly status?: "open" | "paid" },
) => {
  const now = Temporal.Now.instant();
  return db.insert(billingPurchases).values({
    id: `bpur_${row.consumer}_${row.reference}`,
    consumer: row.consumer,
    reference: row.reference,
    productId: "wedding_gold",
    currency: "AUD",
    priceId: "price_wedding_gold",
    returnHash: "0000000000000000",
    automaticTax: true,
    status: row.status ?? "paid",
    expiresAt: now.add({ milliseconds: DAY_MS }),
    statusChangedAt: now,
    createdAt: now,
  });
};

describe("purchase", () => {
  it("T1: refuses while BILLING_PURCHASE_ENABLED is off, before Stripe or storage", async () => {
    const { db, deps, stripe } = await harness({ selling: true, purchaseEnabled: false });
    const statements = recordStatements(db);
    expect(await purchase(deps, purchaseInput())).toEqual({
      ok: false,
      error: "purchase_disabled",
    });
    expect(stripe.calls).toEqual([]);
    expect(statements).toEqual([]);
    expect(await db.select().from(billingPurchases)).toEqual([]);
  });

  it("opens Checkout for the product and the return URLs the input names", async () => {
    const { deps, stripe } = await harness({ selling: true });
    expect(
      await purchase(
        deps,
        purchaseInput({
          product: "wedding_crimson",
          successUrl: `${PURCHASE_ORIGIN}/crimson/done`,
          cancelUrl: `${PURCHASE_ORIGIN}/crimson`,
        }),
      ),
    ).toMatchObject({
      ok: true,
      url: expect.stringMatching(/^https:\/\/checkout\.stripe\.test\//),
      reused: false,
    });
    const [session] = stripe.callsTo("POST", "/v1/checkout/sessions");
    expect(session?.form).toMatchObject({
      "line_items[0][price]": "price_wedding_crimson",
      success_url: `${PURCHASE_ORIGIN}/crimson/done`,
      cancel_url: `${PURCHASE_ORIGIN}/crimson`,
    });
  });

  it("closes the purchase it replaces: its Checkout page expired at Stripe and its row expired", async () => {
    const { db, deps, stripe } = await harness({ selling: true });
    expect(await purchase(deps, purchaseInput())).toMatchObject({ ok: true });
    const [first] = await db.select().from(billingPurchases);
    const firstSession = first?.providerSessionId ?? "";
    expect(
      await purchase(
        deps,
        purchaseInput({ reference: "upg_2", product: "wedding_crimson", replaces: "upg_1" }),
      ),
    ).toMatchObject({ ok: true, reused: false });
    expect(stripe.callsTo("POST", `/v1/checkout/sessions/${firstSession}/expire`)).toHaveLength(1);
    expect(
      (await db.select().from(billingPurchases))
        .map((row) => [row.reference, row.status])
        .toSorted(),
    ).toEqual([
      ["upg_1", "expired"],
      ["upg_2", "open"],
    ]);
  });

  it("T4: starts the purchase under the catalogue's consumer, whatever the input names", async () => {
    const { db, deps } = await harness({ selling: true });
    const input = { ...purchaseInput(), consumer: "other" };
    expect(await purchase(deps, input)).toMatchObject({ ok: true });
    expect(
      (await db.select().from(billingPurchases)).map((row) => [row.consumer, row.reference]),
    ).toEqual([["cire", "upg_1"]]);
  });
});

describe("products", () => {
  it("answers each product the consumer buys with the amount Stripe holds", async () => {
    const { deps } = await harness({ selling: true });
    expect(await products(deps)).toEqual({
      ok: true,
      products: [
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
          unitAmount: 14_900,
          available: true,
        },
      ],
    });
  });

  it("refuses while BILLING_PURCHASE_ENABLED is off, before Stripe is called", async () => {
    const { deps, stripe } = await harness({ selling: true, purchaseEnabled: false });
    expect(await products(deps)).toEqual({ ok: false, error: "purchase_disabled" });
    expect(stripe.calls).toEqual([]);
  });

  it("answers unavailable when Stripe is down", async () => {
    const { deps, stripe } = await harness({ selling: true });
    stripe.setIntercept(() => new Response("upstream down", { status: 503 }));
    expect(await products(deps)).toEqual({ ok: false, error: "unavailable" });
  });
});

describe("the Checkout session a purchase answers", () => {
  it("is the one Stripe opened, on the first call and on a retry", async () => {
    const { db, deps } = await harness({ selling: true });
    const started = await purchase(deps, purchaseInput());
    const again = await purchase(deps, purchaseInput());
    const [row] = await db.select().from(billingPurchases);
    expect(row?.providerSessionId).toEqual(expect.stringMatching(/^cs_/));
    expect([started, again]).toMatchObject([
      { ok: true, sessionId: row?.providerSessionId, reused: false },
      { ok: true, sessionId: row?.providerSessionId, reused: true },
    ]);
  });
});

describe("T12: the purchase answers", () => {
  it("carry their dates as epoch milliseconds, which survive a structured clone unchanged", async () => {
    const { db, deps } = await harness({ selling: true });
    const started = await purchase(deps, purchaseInput());
    const viewed = await purchaseStatus(deps, { reference: "upg_1" });
    const [row] = await db.select().from(billingPurchases);
    for (const answer of [started, viewed]) {
      if (!answer.ok) throw new Error(`refused: ${answer.error}`);
      expect(answer.expiresAt).toBe(row!.expiresAt.epochMilliseconds);
      expect(structuredClone(answer)).toEqual(answer);
    }
    expect(viewed).toEqual({
      ok: true,
      reference: "upg_1",
      productId: "wedding_gold",
      status: "open",
      acknowledgedStatus: null,
      currency: "AUD",
      amountTotal: null,
      amountTax: null,
      amountRefundedByPerson: 0,
      expiresAt: started.ok ? started.expiresAt : 0,
    });
  });
});

describe("T4: a reference another consumer started", () => {
  it.each([
    ["purchaseStatus", (deps: ServiceDepsOf) => purchaseStatus(deps, { reference: "upg_other" })],
    [
      "completePurchase",
      (deps: ServiceDepsOf) => completePurchase(deps, { reference: "upg_other" }),
    ],
    ["refundPurchase", (deps: ServiceDepsOf) => refundPurchase(deps, { reference: "upg_other" })],
    [
      "acknowledgePurchase",
      (deps: ServiceDepsOf) =>
        acknowledgePurchase(deps, { reference: "upg_other", status: "paid" }),
    ],
  ])("is not found by %s", async (_name, call) => {
    const { db, deps, stripe } = await harness({ selling: true });
    await seedPurchase(db, { consumer: "other", reference: "upg_other" });
    expect(await call(deps)).toEqual({ ok: false, error: "purchase_not_found" });
    expect(stripe.calls).toEqual([]);
  });
});

describe("the calls that settle a purchase", () => {
  it("complete, refund and acknowledge a paid one, and leave purchase disabled alone", async () => {
    const { db, deps } = await harness({ selling: true, purchaseEnabled: false });
    await seedPurchase(db, { consumer: "cire", reference: "upg_paid" });
    await seedPurchase(db, { consumer: "cire", reference: "upg_open", status: "open" });
    expect(await acknowledgePurchase(deps, { reference: "upg_paid", status: "paid" })).toEqual({
      ok: true,
      status: "paid",
      acknowledged: true,
    });
    expect(await completePurchase(deps, { reference: "upg_paid" })).toEqual({
      ok: true,
      status: "completed",
    });
    expect(await refundPurchase(deps, { reference: "upg_open" })).toEqual({
      ok: false,
      error: "purchase_state_refused",
    });
  });
});

describe("T3: every purchase call on a Worker that sells nothing", () => {
  it.each([
    ["products", (deps: ServiceDepsOf) => products(deps)],
    ["purchase", (deps: ServiceDepsOf) => purchase(deps, purchaseInput())],
    ["purchaseStatus", (deps: ServiceDepsOf) => purchaseStatus(deps, { reference: "upg_1" })],
    ["completePurchase", (deps: ServiceDepsOf) => completePurchase(deps, { reference: "upg_1" })],
    ["refundPurchase", (deps: ServiceDepsOf) => refundPurchase(deps, { reference: "upg_1" })],
    [
      "acknowledgePurchase",
      (deps: ServiceDepsOf) => acknowledgePurchase(deps, { reference: "upg_1", status: "paid" }),
    ],
  ])("%s answers purchases_off, and reads and calls nothing", async (_name, call) => {
    const { db, deps, stripe } = await harness();
    const statements = recordStatements(db);
    expect(await call(deps)).toEqual({ ok: false, error: "purchases_off" });
    expect(statements).toEqual([]);
    expect(stripe.calls).toEqual([]);
  });
});

describe("T9: a purchase call with a malformed reference or status", () => {
  const BAD_REFERENCES: readonly (readonly [string, unknown])[] = [
    ["a number", 42],
    ["empty", ""],
    ["129 characters", "u".repeat(129)],
    ["a colon", "upg:1"],
    ["a space", "upg 1"],
  ];

  it.each(
    BAD_REFERENCES.flatMap(
      ([label, reference]) =>
        [
          [
            `purchase, reference ${label}`,
            (deps: ServiceDepsOf) => purchase(deps, purchaseInput({ reference })),
          ],
          [
            `purchase, replaces ${label}`,
            (deps: ServiceDepsOf) => purchase(deps, purchaseInput({ replaces: reference })),
          ],
          [
            `purchaseStatus, ${label}`,
            (deps: ServiceDepsOf) => purchaseStatus(deps, { reference } as never),
          ],
          [
            `completePurchase, ${label}`,
            (deps: ServiceDepsOf) => completePurchase(deps, { reference } as never),
          ],
          [
            `refundPurchase, ${label}`,
            (deps: ServiceDepsOf) => refundPurchase(deps, { reference } as never),
          ],
          [
            `acknowledgePurchase, ${label}`,
            (deps: ServiceDepsOf) =>
              acknowledgePurchase(deps, { reference, status: "paid" } as never),
          ],
        ] as const,
    ),
  )("%s is refused invalid_reference before any read or call", async (_name, call) => {
    const { db, deps, stripe } = await harness({ selling: true });
    const statements = recordStatements(db);
    expect(await call(deps)).toEqual({ ok: false, error: "invalid_reference" });
    expect(statements).toEqual([]);
    expect(stripe.calls).toEqual([]);
  });

  it("accepts a reference of 128 letters, digits, underscores and hyphens", async () => {
    const { deps } = await harness({ selling: true });
    const reference = `upg_-${"A9".repeat(61)}z`;
    expect(reference).toHaveLength(128);
    expect(await purchaseStatus(deps, { reference })).toEqual({
      ok: false,
      error: "purchase_not_found",
    });
  });

  it.each([["shipped"], [""], [7], [null]])(
    "acknowledgePurchase refuses the status %j invalid_status before any read",
    async (unknownStatus) => {
      const { db, deps } = await harness({ selling: true });
      const statements = recordStatements(db);
      expect(
        await acknowledgePurchase(deps, { reference: "upg_1", status: unknownStatus } as never),
      ).toEqual({
        ok: false,
        error: "invalid_status",
      });
      expect(statements).toEqual([]);
    },
  );

  it("refuses an input that is not an object invalid_reference", async () => {
    const { deps } = await harness({ selling: true });
    expect(await purchaseStatus(deps, null as never)).toEqual({
      ok: false,
      error: "invalid_reference",
    });
  });
});

describe("T10: each refusal a purchase call can answer", () => {
  type Entry = {
    readonly level: string;
    readonly message: string;
    readonly annotations: Readonly<Record<string, unknown>>;
  };

  const logged = () => {
    const entries: Entry[] = [];
    const layer = Logger.layer([
      Logger.make(({ logLevel, message, fiber }) => {
        entries.push({
          level: logLevel,
          message: String(Array.isArray(message) ? message[0] : message),
          annotations: { ...fiber.getRef(References.CurrentLogAnnotations) },
        });
      }),
    ]);
    const run = <A>(effect: Effect.Effect<A>) =>
      Effect.runPromise(effect.pipe(Effect.provide(layer)));
    return { entries, run };
  };

  const failing = (error: unknown) => () => Effect.fail(error as never);

  const CASES: readonly (readonly [
    string,
    PurchaseMethod,
    string,
    "Info" | "Error",
    { readonly _tag: string },
  ])[] = [
    [
      "UnknownProduct",
      "purchase",
      "unknown_product",
      "Error",
      new UnknownProduct({ productId: "x" }),
    ],
    [
      "ReturnUrlRefused",
      "purchase",
      "return_url_refused",
      "Error",
      new ReturnUrlRefused({ field: "successUrl" }),
    ],
    [
      "ProductUnavailable",
      "purchase",
      "product_unavailable",
      "Error",
      new ProductUnavailable({ productId: "x", reason: "missing" }),
    ],
    ["ReferenceUsed", "purchase", "reference_used", "Info", new ReferenceUsed()],
    ["ReferenceRetryChanged", "purchase", "retry_changed", "Error", new ReferenceRetryChanged()],
    ["PurchaseUnsettled", "purchase", "purchase_unsettled", "Info", new PurchaseUnsettled()],
    [
      "BillingProviderError",
      "purchase",
      "unavailable",
      "Error",
      new BillingProviderError({ reason: "timeout" }),
    ],
    ["PurchaseNotFound", "purchaseStatus", "purchase_not_found", "Error", new PurchaseNotFound()],
    [
      "BillingStorageError",
      "purchaseStatus",
      "unavailable",
      "Error",
      new BillingStorageError({ operation: "find_purchase", message: "scripted" }),
    ],
    [
      "PurchaseStateRefused",
      "completePurchase",
      "purchase_state_refused",
      "Info",
      new PurchaseStateRefused({ status: "open" }),
    ],
    [
      "PurchaseStateRefused",
      "refundPurchase",
      "purchase_state_refused",
      "Info",
      new PurchaseStateRefused({ status: "open" }),
    ],
    [
      "AcknowledgementRefused",
      "acknowledgePurchase",
      "acknowledgement_refused",
      "Info",
      new AcknowledgementRefused({ status: "open" }),
    ],
  ];

  type PurchaseMethod =
    | "purchase"
    | "purchaseStatus"
    | "completePurchase"
    | "refundPurchase"
    | "acknowledgePurchase";

  const callOf = (method: PurchaseMethod, deps: ServiceDepsOf) => {
    switch (method) {
      case "purchase":
        return purchase(deps, purchaseInput());
      case "purchaseStatus":
        return purchaseStatus(deps, { reference: "upg_1" });
      case "completePurchase":
        return completePurchase(deps, { reference: "upg_1" });
      case "refundPurchase":
        return refundPurchase(deps, { reference: "upg_1" });
      case "acknowledgePurchase":
        return acknowledgePurchase(deps, { reference: "upg_1", status: "paid" });
    }
  };

  it.each(CASES)(
    "%s from %s answers %s, logged at %s with no reference",
    async (_tag, method, refusal, level, error) => {
      const { deps } = await harness({ selling: true });
      const { entries, run } = logged();
      const purchases = {
        products: failing(error),
        purchase: failing(error),
        purchaseStatus: failing(error),
        completePurchase: failing(error),
        refundPurchase: failing(error),
        acknowledgePurchase: failing(error),
      };
      const answer = await callOf(method, { ...deps, purchases, run } as ServiceDepsOf);
      expect(answer).toEqual({ ok: false, error: refusal });
      expect(entries).toEqual([
        {
          level,
          message: "billing_api: call refused",
          annotations: { method, reason: refusal, cause: error._tag },
        },
      ]);
    },
  );

  it.each([
    ["purchases_off", "Error", { purchases: null }],
    ["purchase_disabled", "Info", { purchaseEnabled: false }],
  ] as const)("%s is logged at %s", async (refusal, level, overrides) => {
    const { deps } = await harness({ selling: true });
    const { entries, run } = logged();
    expect(await purchase({ ...deps, ...overrides, run }, purchaseInput())).toEqual({
      ok: false,
      error: refusal,
    });
    expect(entries.map((entry) => [entry.level, entry.annotations.reason])).toEqual([
      [level, refusal],
    ]);
  });
});
