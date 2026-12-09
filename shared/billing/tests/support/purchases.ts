import type { PurchaseRecord, PurchaseStatus } from "../../src";
import { createHarness, HOST_ORIGIN, run } from "./billing";
import type { StripeCall } from "./fake-stripe";

export type Harness = Awaited<ReturnType<typeof createHarness>>;

/** A harness that sells the test products and records each change handed to its consumer. */
export const sellingHarness = (options: Parameters<typeof createHarness>[0] = {}) =>
  createHarness({ purchases: true, ...options });

/** A `purchase` input for Cire's Gold upgrade under `upg_1`, with any field replaced. */
export const buy = (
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

export const ref = (reference = "upg_1") => ({ consumer: "cire", reference });

export const isCreate = (call: StripeCall) =>
  call.method === "POST" && call.path === "/v1/checkout/sessions";

export const find = (h: Harness, reference = "upg_1", consumer = "cire") =>
  run(h.purchases.findPurchase({ consumer, reference }));

export const sessionOf = async (h: Harness, reference = "upg_1") =>
  h.stripe.sessions.get((await find(h, reference))!.providerSessionId!)!;

/** The transitions that bring an `open` purchase to each later status. */
export const STATUS_PATHS: Record<string, readonly PurchaseStatus[]> = {
  paid: ["paid"],
  completed: ["paid", "completed"],
  refunding: ["paid", "refunding"],
  refunded: ["paid", "refunding", "refunded"],
  refund_failed: ["paid", "refunding", "refund_failed"],
  refunded_by_person: ["paid", "refunded_by_person"],
};

/** Moves a purchase through `path` in storage, as earlier events would have. */
export const moveTo = async (h: Harness, reference: string, path: readonly PurchaseStatus[]) => {
  let row = (await find(h, reference))!;
  for (const to of path) {
    row = (await run(
      h.purchases.transitionPurchase({ id: row.id, from: [row.status], to, now: h.now() }),
    ))!;
  }
  return row;
};

/**
 * Starts a purchase, has the buyer pay its page at the fake Stripe, and
 * stores it `paid` with its payment intent and amounts, as the webhook would.
 */
export const paidPurchase = async (
  h: Harness,
  reference = "upg_1",
  productId: "wedding_gold" | "wedding_crimson" = "wedding_gold",
): Promise<PurchaseRecord> => {
  await run(h.billing.purchase(buy({ reference, productId })));
  const row = (await find(h, reference))!;
  const session = h.stripe.pay(row.providerSessionId!, { amountTax: 718 });
  return (await run(
    h.purchases.transitionPurchase({
      id: row.id,
      from: ["open"],
      to: "paid",
      now: h.now(),
      sessionId: row.providerSessionId!,
      set: {
        providerPaymentIntentId: String(session.payment_intent),
        amountTotal: Number(session.amount_total),
        amountTax: 718,
      },
    }),
  ))!;
};
