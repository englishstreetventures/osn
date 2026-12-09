import { Effect } from "effect";

import { BillingProviderError, BillingStorageError } from "../errors";
import { metricPurchaseResend, metricPurchaseStuck, metricRefund } from "../metrics";
import { isWaitingStatus } from "../products";
import type { PurchaseRecord } from "../storage/port";
import { after, type BillingContext } from "./context";
import { paidReadBack, settleCheckout } from "./purchase-events";
import {
  applyRefunds,
  createRefundFor,
  move,
  notify,
  readRefunds,
  sellingOf,
  type SellingContext,
} from "./purchases";
import type { PurchaseReconcileReport } from "./types";

const REFUND_WATCH_MS = 30 * 24 * 60 * 60_000;
const OPEN_WATCH_MS = 7 * 24 * 60 * 60_000;

type CheckOutcome =
  | "expired"
  | "paid"
  | "refunded"
  | "refundFailed"
  | "refundedByPerson"
  | "refundRetried";

const OUTCOME_OF = {
  open: null,
  expired: "expired",
  paid: "paid",
  completed: null,
  refunding: null,
  refunded: "refunded",
  refund_failed: "refundFailed",
  refunded_by_person: "refundedByPerson",
} satisfies Record<PurchaseRecord["status"], CheckOutcome | null>;

const NONE: readonly CheckOutcome[] = [];

const settled = (ctx: SellingContext, moved: PurchaseRecord | null) =>
  Effect.gen(function* () {
    if (moved === null) return NONE;
    yield* notify(ctx, [moved], "transition");
    const outcome = OUTCOME_OF[moved.status];
    return outcome === null ? NONE : [outcome];
  });

const checkOpen = (ctx: SellingContext, row: PurchaseRecord) =>
  Effect.gen(function* () {
    const sessionId = row.providerSessionId;
    if (sessionId === null) {
      const moved = yield* move(ctx, row, "expired", "cron", {
        sessionId: null,
        set: { nextCheckAt: null },
      });
      return yield* settled(ctx, moved);
    }
    const session = yield* ctx.provider.readPaymentSession(sessionId);
    if (session.status === "expired") {
      const moved = yield* move(ctx, row, "expired", "cron", {
        sessionId,
        set: { nextCheckAt: null },
      });
      return yield* settled(ctx, moved);
    }
    if (session.status === "complete") {
      const paid = paidReadBack(row, session);
      if (paid !== null) {
        const moved = yield* settleCheckout(ctx, row, paid, (call) => call);
        return yield* settled(ctx, moved);
      }
      yield* Effect.logError("billing: a closed page does not read back as its purchase paid").pipe(
        Effect.annotateLogs({ purchaseId: row.id }),
      );
    }
    if (ctx.now().getTime() >= row.expiresAt.getTime() + OPEN_WATCH_MS) {
      const stopped = yield* ctx.purchases.stopPurchaseChecks({ id: row.id, status: "open" });
      if (stopped) {
        yield* Effect.logError(
          "billing: an open purchase is no longer checked; a person must look at it",
        ).pipe(Effect.annotateLogs({ purchaseId: row.id }));
      }
    }
    return NONE;
  });

const ownWaiting = (status: string | undefined) =>
  status === "pending" || status === "requires_action";

const checkRefunding = (ctx: SellingContext, row: PurchaseRecord, intent: string) =>
  Effect.gen(function* () {
    const now = ctx.now();
    const reading = yield* readRefunds(ctx, row, intent);
    const moved = yield* applyRefunds(ctx, row, reading, "cron");
    if (moved !== null) return yield* settled(ctx, moved);
    const own = reading.own;
    const adopting = own !== null && own.id !== row.providerRefundId;
    const askedAt = row.refundRequestedAt ?? row.statusChangedAt;
    if (now.getTime() >= askedAt.getTime() + ctx.tuning.refundGiveUpMs) {
      const watching = ownWaiting(own?.status);
      const givenUp = yield* move(ctx, row, "refund_failed", "cron", {
        set: {
          providerRefundId: own?.id ?? row.providerRefundId ?? undefined,
          nextCheckAt: watching ? after(now, ctx.tuning.refundRetryMs) : null,
        },
      });
      if (givenUp !== null) {
        if (adopting) metricRefund("adopted");
        metricRefund("gave_up");
        yield* Effect.logError("billing: a refund was given up after its retries").pipe(
          Effect.annotateLogs({ purchaseId: row.id }),
        );
      }
      return yield* settled(ctx, givenUp);
    }
    if (own !== null) {
      const adopted =
        adopting &&
        (yield* ctx.purchases.recordRefundAttempt({
          id: row.id,
          refundId: own.id,
          nextCheckAt: after(now, ctx.tuning.refundRetryMs),
        }));
      if (adopted) metricRefund("adopted");
      return NONE;
    }
    const created = yield* createRefundFor(ctx, row, "cron");
    return ["refundRetried", ...(yield* settled(ctx, created.moved))] as const;
  });

const checkRefundFailed = (ctx: SellingContext, row: PurchaseRecord, intent: string) =>
  Effect.gen(function* () {
    const reading = yield* readRefunds(ctx, row, intent);
    const moved = yield* applyRefunds(ctx, row, reading, "cron");
    if (moved !== null) return yield* settled(ctx, moved);
    const askedAt = row.refundRequestedAt ?? row.statusChangedAt;
    const pastWatch = ctx.now().getTime() >= askedAt.getTime() + REFUND_WATCH_MS;
    if (ownWaiting(reading.own?.status) && !pastWatch) return NONE;
    yield* ctx.purchases.stopPurchaseChecks({ id: row.id, status: "refund_failed" });
    if (pastWatch && ownWaiting(reading.own?.status)) {
      yield* Effect.logError("billing: a refund still pending is no longer watched").pipe(
        Effect.annotateLogs({ purchaseId: row.id }),
      );
    }
    return NONE;
  });

const check = (
  ctx: SellingContext,
  row: PurchaseRecord,
): Effect.Effect<readonly CheckOutcome[], BillingProviderError | BillingStorageError> => {
  if (row.status === "open") return checkOpen(ctx, row);
  const intent = row.providerPaymentIntentId;
  if (intent === null) return Effect.succeed(NONE);
  if (row.status === "refunding") return checkRefunding(ctx, row, intent);
  if (row.status === "refund_failed") return checkRefundFailed(ctx, row, intent);
  return Effect.succeed(NONE);
};

const failureReason = (error: BillingProviderError | BillingStorageError) =>
  error._tag === "BillingProviderError" ? error.reason : error.operation;

/**
 * Checks the due purchases, each one's next check already moved by the claim
 * so a failing purchase waits its retry time, then re-sends the changes
 * consumers have not acknowledged, selected and stamped in one statement.
 */
export const reconcilePurchases = (
  ctx: BillingContext,
  input: { readonly checkLimit: number; readonly resendLimit: number },
) =>
  Effect.gen(function* () {
    const report = {
      checked: 0,
      expired: 0,
      paid: 0,
      refunded: 0,
      refundFailed: 0,
      refundedByPerson: 0,
      refundRetried: 0,
      resent: 0,
      stuck: 0,
      failed: 0,
    };
    const sell = sellingOf(ctx);
    if (sell === null) return report satisfies PurchaseReconcileReport;
    const now = sell.now();
    const due = yield* sell.purchases.claimDuePurchases({
      now,
      limit: input.checkLimit,
      openRetryAt: after(now, sell.tuning.openCheckRetryMs),
      refundRetryAt: after(now, sell.tuning.refundRetryMs),
    });
    for (const row of due) {
      report.checked += 1;
      const outcome = yield* Effect.result(check(sell, row));
      if (outcome._tag === "Success") {
        for (const counted of outcome.success) report[counted] += 1;
        continue;
      }
      report.failed += 1;
      yield* Effect.logError("billing: the purchase cron could not check a purchase").pipe(
        Effect.annotateLogs({ purchaseId: row.id, reason: failureReason(outcome.failure) }),
      );
    }

    const resend = yield* sell.purchases.claimPurchasesToResend({
      now,
      limit: input.resendLimit,
      earlyWindowMs: sell.tuning.resendEarlyWindowMs,
      earlyGapMs: sell.tuning.resendEarlyGapMs,
      lateGapMs: sell.tuning.resendLateGapMs,
    });
    for (const row of resend) {
      if (!isWaitingStatus(row.status)) continue;
      metricPurchaseResend(row.status);
      if (now.getTime() - row.statusChangedAt.getTime() >= sell.tuning.stuckAfterMs) {
        report.stuck += 1;
        metricPurchaseStuck(row.status);
        yield* Effect.logError("billing: a purchase change is still unacknowledged").pipe(
          Effect.annotateLogs({ purchaseId: row.id }),
        );
      }
    }
    const sent = yield* notify(sell, resend, "resend");
    report.resent += sent;
    report.failed += resend.length - sent;
    return report satisfies PurchaseReconcileReport;
  }).pipe(Effect.withSpan("billing.reconcile_purchases"));
