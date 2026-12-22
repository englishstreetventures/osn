import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { after } from "../clock";
import { MAX_EVENT_BYTES, readBoundedText } from "../http/webhook-body";
import { metricTransition, metricWebhook, type WebhookOutcome } from "../metrics";
import { productIdFor } from "../plans";
import type { PaidPeriod, ProviderEvent, ProviderSubscription } from "../provider/port";
import type { EventOutcome } from "../storage/port";
import { applyAccess } from "./access";
import type { BillingContext } from "./context";
import {
  handlePurchaseEvent,
  isPurchaseEvent,
  purchaseOfEvent,
  type PurchaseEvent,
} from "./purchase-events";
import { sellingOf } from "./purchases";
import type { WebhookResult } from "./types";

const result = (
  status: WebhookResult["status"],
  outcome: WebhookOutcome,
  reason?: string,
): WebhookResult => ({
  status,
  body: { received: status === 200, outcome, reason },
});

/** The plan a provider price belongs to: its `plan_id` metadata, else its product. Never its lookup key. */
export function planIdFor(ctx: BillingContext, sub: ProviderSubscription): string | null {
  if (sub.planIdMetadata !== null)
    return ctx.planById.has(sub.planIdMetadata) ? sub.planIdMetadata : null;
  return ctx.plans.find((plan) => productIdFor(plan.id) === sub.productId)?.id ?? null;
}

const syncSubscription = (
  ctx: BillingContext,
  subscriptionId: string,
  paidPeriod: PaidPeriod | null,
) =>
  Effect.gen(function* () {
    const fetchStartedAt = ctx.now();
    const sub = yield* ctx.provider.retrieveSubscription(subscriptionId);
    if (sub === null) return "ignored" satisfies EventOutcome;
    const [customer, existing] = yield* Effect.all(
      [ctx.storage.findCustomerByProviderId(sub.customerId), ctx.storage.findSubscription(sub.id)],
      { concurrency: 2 },
    );
    if (customer === null) return "ignored" satisfies EventOutcome;
    const planId = planIdFor(ctx, sub);
    if (planId === null) {
      if (existing === null) {
        yield* Effect.logWarning("billing: subscription price maps to no plan; not stored");
        return "ignored" satisfies EventOutcome;
      }
      yield* Effect.logWarning("billing: subscription price maps to no plan; it grants nothing");
    }
    const now = ctx.now();
    yield* ctx.storage.upsertSubscription(
      {
        providerSubscriptionId: sub.id,
        customerRef: customer.customerRef,
        planId,
        providerPriceId: sub.priceId,
        interval: sub.interval,
        status: sub.status,
        currency: sub.currency,
        currentPeriodStart: sub.currentPeriodStart,
        currentPeriodEnd: sub.currentPeriodEnd,
        trialEnd: sub.trialEnd,
        cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
        fetchStartedAt,
      },
      now,
    );
    if (
      existing === null ||
      Temporal.Instant.compare(existing.fetchStartedAt, fetchStartedAt) <= 0
    ) {
      if ((existing?.status ?? null) !== sub.status)
        metricTransition(existing?.status ?? null, sub.status);
    }
    if (sub.trialEnd !== null && customer.trialUsedAt === null)
      yield* ctx.storage.markTrialUsed(customer.id, now);
    if (paidPeriod !== null) {
      yield* ctx.storage.recordPaidPeriod({
        providerSubscriptionId: sub.id,
        customerRef: customer.customerRef,
        start: paidPeriod.start,
        end: paidPeriod.end,
        now,
      });
    }
    yield* applyAccess(ctx, customer.customerRef, "webhook", "write");
    return "processed" satisfies EventOutcome;
  });

const process = (
  ctx: BillingContext,
  event: Exclude<
    ProviderEvent,
    { kind: "connect" | "ignored" | "refund_failed" | "charge_refunded" }
  >,
) =>
  Effect.gen(function* () {
    switch (event.kind) {
      case "checkout_completed": {
        if (event.subscriptionId === null) return "ignored" satisfies EventOutcome;
        const outcome = yield* syncSubscription(ctx, event.subscriptionId, null);
        const customer =
          event.customerId === null
            ? null
            : yield* ctx.storage.findCustomerByProviderId(event.customerId);
        if (customer !== null)
          yield* ctx.storage.clearCheckout({ customerId: customer.id, sessionId: event.sessionId });
        return outcome;
      }
      case "checkout_expired": {
        const customer =
          event.customerId === null
            ? null
            : yield* ctx.storage.findCustomerByProviderId(event.customerId);
        if (customer === null) return "ignored" satisfies EventOutcome;
        yield* ctx.storage.clearCheckout({ customerId: customer.id, sessionId: event.sessionId });
        return "processed" satisfies EventOutcome;
      }
      case "subscription": {
        return yield* syncSubscription(ctx, event.subscriptionId, null);
      }
      case "invoice_paid": {
        return yield* syncSubscription(ctx, event.subscriptionId, event.paidPeriod);
      }
    }
  });

const unsoldPurchaseEvent = (ctx: BillingContext, event: PurchaseEvent) =>
  Effect.gen(function* () {
    if (ctx.pausedPurchases === undefined) return result(200, "ignored");
    const found = yield* Effect.result(purchaseOfEvent(ctx.pausedPurchases, event));
    if (found._tag === "Failure") {
      yield* Effect.logError("billing: could not look up a purchase event's purchase").pipe(
        Effect.annotateLogs({ operation: found.failure.operation }),
      );
      return result(500, "error");
    }
    if (found.success === null) return result(200, "ignored");
    yield* Effect.logError(
      "billing: a purchase event arrived with no products configured; Stripe will redeliver",
    ).pipe(Effect.annotateLogs({ purchaseId: found.success.id }));
    return result(500, "selling_off");
  });

export const handleWebhook = (
  ctx: BillingContext,
  request: Request,
): Effect.Effect<WebhookResult> =>
  Effect.suspend(() => {
    let eventType = "";
    return Effect.gen(function* () {
      const receivedAt = ctx.now().epochMilliseconds;
      const declared = Number.parseInt(request.headers.get("content-length") ?? "", 10);
      if (Number.isFinite(declared) && declared > MAX_EVENT_BYTES) return result(400, "too_large");
      const payload = yield* Effect.promise(() => readBoundedText(request, MAX_EVENT_BYTES));
      if (payload === null) return result(400, "too_large");

      const verified = yield* Effect.result(
        ctx.provider
          .verifyWebhook({ payload, headers: request.headers, now: ctx.now() })
          .pipe(Effect.withSpan("billing.webhook.verify")),
      );
      if (verified._tag === "Failure") {
        const error = verified.failure;
        if (error._tag === "WebhookSignatureError")
          return result(400, "invalid_signature", error.reason);
        yield* Effect.logError("billing: a verified event could not be read").pipe(
          Effect.annotateLogs({ reason: error.reason }),
        );
        return result(500, "error");
      }
      const event = verified.success;
      eventType = event.type;
      if (event.kind === "connect") return result(200, "refused_connect");
      if (event.kind === "ignored") return result(200, "ignored");
      let apply: Effect.Effect<EventOutcome, unknown> | null;
      if (isPurchaseEvent(event)) {
        const selling = sellingOf(ctx);
        if (selling === null) return yield* unsoldPurchaseEvent(ctx, event);
        apply = handlePurchaseEvent(selling, event, receivedAt);
      } else {
        apply =
          event.kind === "checkout_completed" && event.mode !== "subscription"
            ? null
            : process(ctx, event);
      }
      if (apply === null) return result(200, "ignored");

      const now = ctx.now();
      const leaseUntil = after(now, ctx.tuning.eventLeaseMs);
      const claim = yield* Effect.result(
        ctx.storage.claimEvent({ eventId: event.id, type: event.type, now, leaseUntil }),
      );
      if (claim._tag === "Failure") {
        yield* Effect.logError("billing: could not claim a webhook event").pipe(
          Effect.annotateLogs({ operation: claim.failure.operation }),
        );
        return result(500, "error");
      }
      if (claim.success === "done") return result(200, "duplicate");
      if (claim.success === "held") return result(500, "lease_held");

      const processed = yield* Effect.exit(apply.pipe(Effect.withSpan("billing.webhook.apply")));
      if (processed._tag === "Failure") {
        yield* ctx.storage.releaseEvent(event.id, leaseUntil).pipe(Effect.ignore);
        yield* Effect.logError(
          "billing: webhook event failed; Stripe will redeliver",
          processed.cause,
        );
        return result(500, "error");
      }
      const finished = yield* Effect.result(
        ctx.storage.finishEvent(event.id, processed.value, leaseUntil),
      );
      if (finished._tag === "Failure") {
        yield* ctx.storage.releaseEvent(event.id, leaseUntil).pipe(Effect.ignore);
        yield* Effect.logError("billing: could not record a finished webhook event").pipe(
          Effect.annotateLogs({ operation: finished.failure.operation }),
        );
        return result(500, "error");
      }
      return result(200, processed.value);
    }).pipe(
      Effect.catchDefect((defect) =>
        Effect.logError("billing: webhook defect", defect).pipe(Effect.as(result(500, "error"))),
      ),
      Effect.tap((r) => Effect.sync(() => metricWebhook(eventType, r.body.outcome))),
      Effect.withSpan("billing.webhook.handle"),
    );
  });
