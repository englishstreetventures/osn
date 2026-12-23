import { Data, Effect } from "effect";

import { BillingProviderError } from "../errors";
import { metricPurchaseNotify, metricRefund } from "../metrics";
import { isWaitingStatus } from "../products";
import type { ProviderEvent, ProviderPaymentSession } from "../provider/port";
import type { EventOutcome, PurchaseRecord, PurchaseStorage } from "../storage/port";
import {
  applyRefunds,
  move,
  notify,
  personRefundedAll,
  readRefunds,
  type ProviderBound,
  type RefundReading,
  type SellingContext,
} from "./purchases";

class PaymentAheadOfPurchase extends Data.TaggedError("PaymentAheadOfPurchase")<{}> {}

/** What a read-back must show to settle its purchase: paid, its own, with an intent and a total. */
export interface PaidReadBack {
  readonly session: ProviderPaymentSession;
  readonly paymentIntentId: string;
  readonly amountTotal: number;
}

/** The read-back as a {@link PaidReadBack} of `row`, or `null` when it does not show `row` paid. */
export const paidReadBack = (
  row: PurchaseRecord,
  session: ProviderPaymentSession,
): PaidReadBack | null =>
  session.status === "complete" &&
  session.paymentStatus === "paid" &&
  session.purchaseId === row.id &&
  session.paymentIntentId !== null &&
  session.amountTotal !== null
    ? { session, paymentIntentId: session.paymentIntentId, amountTotal: session.amountTotal }
    : null;

/** The webhook events a one-off purchase acts on. */
export type PurchaseEvent =
  | Extract<ProviderEvent, { kind: "refund_failed" | "charge_refunded" }>
  | (Extract<ProviderEvent, { kind: "checkout_completed" | "checkout_expired" }> & {
      readonly mode: "payment";
    });

export const isPurchaseEvent = (event: ProviderEvent): event is PurchaseEvent =>
  event.kind === "refund_failed" ||
  event.kind === "charge_refunded" ||
  ((event.kind === "checkout_completed" || event.kind === "checkout_expired") &&
    event.mode === "payment");

/** The purchase `event` acts on: by its Checkout session, else by its payment intent. One indexed read. */
export const purchaseOfEvent = (purchases: PurchaseStorage, event: PurchaseEvent) =>
  event.kind === "checkout_completed" || event.kind === "checkout_expired"
    ? purchases.findPurchaseBySession(event.sessionId)
    : purchases.findPurchaseByPaymentIntent(event.paymentIntentId);

/**
 * Settles an `open` purchase from its paid session read-back, in one
 * session-guarded write: `refunded_by_person` when people refunded it all
 * already, else `paid` with any partial person refund recorded. Lists refunds
 * only when the charge shows some. The moved row, or `null`.
 */
export const settleCheckout = (
  ctx: SellingContext,
  row: PurchaseRecord,
  paid: PaidReadBack,
  bound: ProviderBound,
) =>
  Effect.gen(function* () {
    const { session, paymentIntentId, amountTotal: total } = paid;
    const personAmount =
      session.amountRefunded > 0
        ? (yield* readRefunds(ctx, row, paymentIntentId, bound)).personAmount
        : 0;
    const full = personRefundedAll(total, personAmount);
    const moved = yield* move(ctx, row, full ? "refunded_by_person" : "paid", "webhook", {
      sessionId: session.id,
      set: {
        providerPaymentIntentId: paymentIntentId,
        amountTotal: total,
        amountTax: session.amountTax,
        amountRefundedByPerson: personAmount,
        nextCheckAt: null,
      },
    });
    if (moved !== null && full) metricRefund("person_full");
    if (moved !== null && !full && personAmount > 0) {
      metricRefund("person_partial");
      yield* Effect.logError("billing: a person refunded part of a purchase").pipe(
        Effect.annotateLogs({ purchaseId: row.id }),
      );
    }
    return moved;
  });

const targetOf = (row: PurchaseRecord, reading: RefundReading) =>
  personRefundedAll(row.amountTotal, reading.personAmount)
    ? "refunded_by_person"
    : reading.own?.status === "succeeded"
      ? "refunded"
      : null;

/**
 * Handles one claimed purchase event inside the webhook's budget, measured
 * from receipt: each Stripe call is cut to what remains, and the consumer
 * hook runs only while a whole hook timeout remains (else it is deferred to
 * the re-send). A failure releases the claim, so Stripe delivers again.
 */
export const handlePurchaseEvent = (
  ctx: SellingContext,
  event: PurchaseEvent,
  receivedAt: number,
): Effect.Effect<EventOutcome, unknown> => {
  const deadline = receivedAt + ctx.tuning.webhookBudgetMs;
  const remaining = () => deadline - ctx.now().epochMilliseconds;

  const bound: ProviderBound = (call) =>
    Effect.suspend(() => {
      const left = remaining();
      const spent = Effect.fail(new BillingProviderError({ reason: "timeout" }));
      if (left <= 0) return spent;
      return call.pipe(
        Effect.timeoutOrElse({
          duration: Math.min(ctx.provider.callTimeoutMs, left),
          orElse: () => spent,
        }),
      );
    });

  const tell = (rows: readonly PurchaseRecord[]) =>
    Effect.suspend(() => {
      const left = remaining();
      if (left < ctx.tuning.purchaseHookTimeoutMs) {
        metricPurchaseNotify("transition", "deferred");
        return Effect.void;
      }
      return notify(ctx, rows, "transition", Math.min(ctx.tuning.purchaseHookTimeoutMs, left));
    });

  const logFor = (row: PurchaseRecord, message: string) =>
    Effect.logError(message).pipe(Effect.annotateLogs({ purchaseId: row.id }));

  switch (event.kind) {
    case "checkout_completed": {
      return Effect.gen(function* () {
        const row = yield* ctx.purchases.findPurchaseBySession(event.sessionId);
        if (row === null) return "ignored";
        const session = yield* bound(ctx.provider.readPaymentSession(event.sessionId));
        const paid = paidReadBack(row, session);
        if (paid === null) {
          yield* logFor(row, "billing: a completed page does not read back as its purchase paid");
          return "ignored";
        }
        const intent = paid.paymentIntentId;
        if (row.status === "open") {
          const moved = yield* settleCheckout(ctx, row, paid, bound);
          if (moved !== null) yield* tell([moved]);
          return "processed";
        }
        if (row.status === "paid" || row.status === "completed") {
          let current = row;
          if (session.amountRefunded > row.amountRefundedByPerson) {
            const reading = yield* readRefunds(ctx, row, intent, bound);
            current = (yield* applyRefunds(ctx, row, reading, "webhook")) ?? row;
          }
          if (isWaitingStatus(current.status)) yield* tell([current]);
          return "processed";
        }
        if (row.status === "expired") {
          yield* logFor(row, "billing: a payment completed on an expired purchase");
        }
        return "ignored";
      });
    }
    case "checkout_expired": {
      return Effect.gen(function* () {
        const row = yield* ctx.purchases.findPurchaseBySession(event.sessionId);
        if (row?.status !== "open") return "ignored";
        const moved = yield* move(ctx, row, "expired", "webhook", {
          sessionId: event.sessionId,
          set: { nextCheckAt: null },
        });
        if (moved !== null) yield* tell([moved]);
        return "processed";
      });
    }
    case "charge_refunded": {
      return Effect.gen(function* () {
        const row = yield* ctx.purchases.findPurchaseByPaymentIntent(event.paymentIntentId);
        if (row === null) {
          const intent = yield* bound(ctx.provider.retrievePaymentIntent(event.paymentIntentId));
          const named =
            intent?.purchaseId == null
              ? null
              : yield* ctx.purchases.findPurchaseById(intent.purchaseId);
          if (named?.status === "open") return yield* Effect.fail(new PaymentAheadOfPurchase());
          return "ignored";
        }
        if (row.status === "refunded") {
          yield* tell([row]);
          return "processed";
        }
        const reading = yield* readRefunds(ctx, row, event.paymentIntentId, bound);
        const moved = yield* applyRefunds(ctx, row, reading, "webhook");
        if (moved !== null) yield* tell([moved]);
        else if (targetOf(row, reading) === row.status) yield* tell([row]);
        return "processed";
      });
    }
    case "refund_failed": {
      return Effect.gen(function* () {
        const row = yield* ctx.purchases.findPurchaseByPaymentIntent(event.paymentIntentId);
        if (row === null) return "ignored";
        const refund = yield* bound(ctx.provider.retrieveRefund(event.refundId));
        if (refund?.purchaseId !== row.id) {
          if (row.status === "refunded_by_person") {
            metricRefund("person_failed");
            yield* logFor(row, "billing: a person's refund failed on a purchase they refunded");
          } else {
            yield* Effect.logWarning("billing: a failed refund is not its purchase's").pipe(
              Effect.annotateLogs({ purchaseId: row.id }),
            );
          }
          return "ignored";
        }
        if (refund.status !== "failed" && refund.status !== "canceled") return "ignored";
        if (row.status === "refund_failed") {
          yield* tell([row]);
          return "processed";
        }
        if (row.status !== "refunding" && row.status !== "refunded") return "ignored";
        const moved = yield* move(ctx, row, "refund_failed", "webhook", {
          set: { providerRefundId: refund.id, nextCheckAt: null },
        });
        if (moved !== null) {
          metricRefund(row.status === "refunded" ? "returned" : "failed");
          yield* logFor(row, "billing: a refund failed at Stripe");
          yield* tell([moved]);
        }
        return "processed";
      });
    }
  }
};
