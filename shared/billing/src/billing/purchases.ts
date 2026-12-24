import { Temporal } from "@shared/temporal";
import { Duration, Effect } from "effect";

import { after, toEpochSeconds } from "../clock";
import {
  AcknowledgementRefused,
  BillingProviderError,
  ProductUnavailable,
  PurchaseNotFound,
  PurchaseStateRefused,
  PurchaseUnsettled,
  ReferenceRetryChanged,
  ReferenceUsed,
  ReturnUrlRefused,
  UnknownProduct,
} from "../errors";
import {
  metricPurchaseNotify,
  metricPurchaseStarted,
  metricPurchaseTransition,
  metricRefund,
  type NotifyOutcome,
  type NotifySource,
  type PurchaseOutcome,
  type PurchaseTrigger,
} from "../metrics";
import { productIdFor } from "../plans";
import { isWaitingStatus, type AnyProduct, type PurchaseStatus } from "../products";
import type { ProviderPrice, ProviderRefund, RefundStatus } from "../provider/port";
import { allowedReturnUrl } from "../return-url";
import type { PurchaseColumns, PurchaseRecord, PurchaseStorage } from "../storage/port";
import type { BillingContext, PurchaseChangesHook } from "./context";
import type {
  ProductOffer,
  PurchaseCalls,
  PurchaseError,
  PurchaseInput,
  PurchaseRef,
  PurchaseStarted,
  PurchaseView,
  RefundAnswer,
} from "./types";

/** A billing context that sells products: its purchase storage and hook are set. */
export interface SellingContext extends BillingContext {
  readonly purchases: PurchaseStorage;
  readonly onPurchaseChanges: PurchaseChangesHook;
}

/** The context as a {@link SellingContext}, or `null` when it sells no products. */
export const sellingOf = (ctx: BillingContext): SellingContext | null =>
  ctx.purchases !== undefined && ctx.onPurchaseChanges !== undefined
    ? (ctx as SellingContext)
    : null;

const NO_SESSION_FLOOR_MS = 31 * 60_000;

const newPurchaseId = () => `bpur_${crypto.randomUUID().replaceAll("-", "")}`;

const wholeSeconds = (at: Temporal.Instant) =>
  Temporal.Instant.fromEpochMilliseconds(toEpochSeconds(at) * 1000);

const returnHashOf = (successUrl: string, cancelUrl: string) =>
  Effect.promise(async () => {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${successUrl}\u0000${cancelUrl}`),
    );
    return [...new Uint8Array(digest).slice(0, 8)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  });

/**
 * One compare-and-set status change from the row's current status (or the
 * listed ones), counted when it lands. The moved row, or `null`.
 */
export const move = (
  ctx: SellingContext,
  row: PurchaseRecord,
  to: PurchaseStatus,
  trigger: PurchaseTrigger,
  options: {
    readonly from?: readonly PurchaseStatus[];
    readonly sessionId?: string | null;
    readonly set?: PurchaseColumns;
  } = {},
) =>
  ctx.purchases
    .transitionPurchase({
      id: row.id,
      from: options.from ?? [row.status],
      to,
      now: ctx.now(),
      sessionId: options.sessionId,
      set: options.set,
    })
    .pipe(
      Effect.tap((moved) =>
        Effect.sync(() => {
          if (moved !== null) metricPurchaseTransition(row.status, to, trigger);
        }),
      ),
    );

const notifyConsumer = (
  ctx: SellingContext,
  rows: readonly PurchaseRecord[],
  source: NotifySource,
  timeoutMs: number,
): Effect.Effect<boolean> =>
  Effect.suspend(() => {
    const controller = new AbortController();
    const changes = rows.map((row) => ({
      consumer: row.consumer,
      reference: row.reference,
      status: row.status,
    }));
    return Effect.suspend(() => ctx.onPurchaseChanges(changes, { signal: controller.signal })).pipe(
      Effect.as<NotifyOutcome>("sent"),
      Effect.catchCause(() => Effect.succeed<NotifyOutcome>("failed")),
      Effect.timeoutOrElse({
        duration: timeoutMs,
        orElse: () =>
          Effect.sync((): NotifyOutcome => {
            controller.abort();
            return "timeout";
          }),
      }),
      Effect.tap((outcome) => {
        metricPurchaseNotify(source, outcome);
        return outcome === "sent"
          ? Effect.void
          : Effect.logError("billing: a purchase change did not reach its consumer").pipe(
              Effect.annotateLogs({
                outcome,
                purchaseIds: rows.map((row) => row.id).join(" "),
              }),
            );
      }),
      Effect.map((outcome) => outcome === "sent"),
      Effect.withSpan("billing.purchase_changes"),
    );
  });

/**
 * Hands the rows' statuses to `onPurchaseChanges`, one call per consumer, so
 * no call carries two consumers' changes. Never fails: a failure or timeout
 * is logged by purchase id and counted, and the row's stamp lets the cron
 * send a waiting status again. Answers how many rows were sent.
 */
export const notify = (
  ctx: SellingContext,
  rows: readonly PurchaseRecord[],
  source: NotifySource,
  timeoutMs: number = ctx.tuning.purchaseHookTimeoutMs,
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const byConsumer = new Map<string, PurchaseRecord[]>();
    for (const row of rows) {
      const group = byConsumer.get(row.consumer);
      if (group === undefined) byConsumer.set(row.consumer, [row]);
      else group.push(row);
    }
    let sent = 0;
    for (const group of byConsumer.values()) {
      if (yield* notifyConsumer(ctx, group, source, timeoutMs)) sent += group.length;
    }
    return sent;
  });

const viewOf = (row: PurchaseRecord, now: Temporal.Instant): PurchaseView => ({
  reference: row.reference,
  productId: row.productId,
  status:
    row.status === "open" && Temporal.Instant.compare(now, row.expiresAt) >= 0
      ? "expired"
      : row.status,
  acknowledgedStatus: row.acknowledgedStatus,
  currency: row.currency,
  amountTotal: row.amountTotal,
  amountTax: row.amountTax,
  amountRefundedByPerson: row.amountRefundedByPerson,
  expiresAt: row.expiresAt,
});

/** What a payment's refunds say about one purchase. */
export interface RefundReading {
  /** The refund billing made for this purchase, preferring a succeeded one. */
  readonly own: ProviderRefund | null;
  /** Refunds anyone else made, pending or succeeded, in minor units. */
  readonly personAmount: number;
}

/** Bounds one provider call, as the webhook bounds each by its remaining budget. */
export type ProviderBound = <A>(
  call: Effect.Effect<A, BillingProviderError>,
) => Effect.Effect<A, BillingProviderError>;

const unbounded: ProviderBound = (call) => call;

const PERSON_COUNTED: ReadonlySet<RefundStatus> = new Set(["pending", "succeeded"]);
const PERSON_FULL_FROM: ReadonlySet<PurchaseStatus> = new Set([
  "paid",
  "refunding",
  "refund_failed",
  "completed",
]);

/** Reads the first page of a payment's refunds; a longer list is logged and counted. */
export const readRefunds = (
  ctx: SellingContext,
  row: PurchaseRecord,
  paymentIntentId: string,
  bound: ProviderBound = unbounded,
): Effect.Effect<RefundReading, BillingProviderError> =>
  bound(ctx.provider.listRefunds(paymentIntentId)).pipe(
    Effect.tap((page) =>
      page.hasMore
        ? Effect.sync(() => metricRefund("listing_truncated")).pipe(
            Effect.andThen(
              Effect.logError("billing: a payment holds more refunds than one page reads").pipe(
                Effect.annotateLogs({ purchaseId: row.id }),
              ),
            ),
          )
        : Effect.void,
    ),
    Effect.map(({ refunds }) => {
      const own = refunds.filter((refund) => refund.purchaseId === row.id);
      return {
        own: own.find((refund) => refund.status === "succeeded") ?? own[0] ?? null,
        personAmount: refunds
          .filter((refund) => refund.purchaseId !== row.id && PERSON_COUNTED.has(refund.status))
          .reduce((sum, refund) => sum + refund.amount, 0),
      };
    }),
  );

/** True when people refunded some money and at least the whole recorded total. */
export const personRefundedAll = (amountTotal: number | null, personAmount: number) =>
  amountTotal !== null && personAmount > 0 && personAmount >= amountTotal;

/**
 * Settles a paid or refunding purchase from what its refunds say: a person's
 * full refund, then billing's own refund succeeded or failed, then a person's
 * partial refund (recorded, logged, status unchanged). The moved row, to
 * notify, or `null` when its status did not change.
 */
export const applyRefunds = (
  ctx: SellingContext,
  row: PurchaseRecord,
  reading: RefundReading,
  trigger: PurchaseTrigger,
) =>
  Effect.gen(function* () {
    const { own, personAmount } = reading;
    if (personRefundedAll(row.amountTotal, personAmount) && PERSON_FULL_FROM.has(row.status)) {
      const moved = yield* move(ctx, row, "refunded_by_person", trigger, {
        set: {
          amountRefundedByPerson: Math.max(personAmount, row.amountRefundedByPerson),
          nextCheckAt: null,
        },
      });
      if (moved !== null) metricRefund("person_full");
      return moved;
    }
    if (own !== null && (row.status === "refunding" || row.status === "refund_failed")) {
      if (own.status === "succeeded") {
        const moved = yield* move(ctx, row, "refunded", trigger, {
          set: { providerRefundId: own.id, nextCheckAt: null },
        });
        if (moved !== null) metricRefund("succeeded");
        return moved;
      }
      if (row.status === "refunding" && (own.status === "failed" || own.status === "canceled")) {
        const moved = yield* move(ctx, row, "refund_failed", trigger, {
          set: { providerRefundId: own.id, nextCheckAt: null },
        });
        if (moved !== null) {
          metricRefund("failed");
          yield* Effect.logError("billing: a refund failed at Stripe").pipe(
            Effect.annotateLogs({ purchaseId: row.id }),
          );
        }
        return moved;
      }
    }
    if (
      personAmount > row.amountRefundedByPerson &&
      (yield* ctx.purchases.recordPersonRefund({ id: row.id, amount: personAmount }))
    ) {
      metricRefund("person_partial");
      yield* Effect.logError("billing: a person refunded part of a purchase").pipe(
        Effect.annotateLogs({ purchaseId: row.id }),
      );
    }
    return null;
  });

/** What {@link createRefundFor} did: the moved row, or whether it recorded an attempt instead. */
export interface RefundCreated {
  /** The row it moved, to notify, or `null` when its status did not change. */
  readonly moved: PurchaseRecord | null;
  /** True when it recorded an attempt on a row still `refunding`. */
  readonly attemptRecorded: boolean;
}

/**
 * Creates billing's one refund for a `refunding` purchase, under its key,
 * and settles it from Stripe's answer. A failed create is logged and left
 * for the cron.
 */
export const createRefundFor = (
  ctx: SellingContext,
  row: PurchaseRecord,
  trigger: PurchaseTrigger,
  bound: ProviderBound = unbounded,
) =>
  Effect.gen(function* () {
    const nextCheckAt = after(ctx.now(), ctx.tuning.refundRetryMs);
    const settledBy = (moved: PurchaseRecord | null): RefundCreated => ({
      moved,
      attemptRecorded: false,
    });
    const retryLater = (reason: string) =>
      Effect.gen(function* () {
        metricRefund("retry");
        yield* Effect.logWarning("billing: a refund could not be created; it is tried again").pipe(
          Effect.annotateLogs({ purchaseId: row.id, reason }),
        );
        const attemptRecorded = yield* ctx.purchases.recordRefundAttempt({
          id: row.id,
          refundId: null,
          nextCheckAt,
        });
        return { moved: null, attemptRecorded } satisfies RefundCreated;
      });
    const intent = row.providerPaymentIntentId;
    if (intent === null) return yield* retryLater("no_payment_intent");
    const created = yield* Effect.result(
      bound(
        ctx.provider.createRefund({
          paymentIntentId: intent,
          purchaseId: row.id,
          idempotencyKey: `billing-refund-${row.id}`,
        }),
      ),
    );
    if (created._tag === "Failure") {
      if (created.failure.code !== "charge_already_refunded") {
        return yield* retryLater(created.failure.reason);
      }
      const reading = yield* Effect.result(readRefunds(ctx, row, intent, bound));
      if (reading._tag === "Failure") return yield* retryLater(reading.failure.reason);
      return settledBy(yield* applyRefunds(ctx, row, reading.success, trigger));
    }
    const refund = created.success;
    if (refund.status === "pending" || refund.status === "requires_action") {
      metricRefund("pending");
      const attemptRecorded = yield* ctx.purchases.recordRefundAttempt({
        id: row.id,
        refundId: refund.id,
        nextCheckAt,
      });
      return { moved: null, attemptRecorded } satisfies RefundCreated;
    }
    return settledBy(yield* applyRefunds(ctx, row, { own: refund, personAmount: 0 }, trigger));
  });

const REFUND_ANSWERS: ReadonlySet<string> = new Set([
  "refunding",
  "refunded",
  "refund_failed",
  "refunded_by_person",
]);
const isRefundAnswer = (status: string): status is RefundAnswer => REFUND_ANSWERS.has(status);

const MONEY_MOVING: ReadonlySet<PurchaseStatus> = new Set(["open", "refunding"]);

type PriceAnswer = ProviderPrice | ProductUnavailable["reason"];

const checkPrice = (product: AnyProduct, prices: readonly ProviderPrice[]): PriceAnswer => {
  const price = prices.find((p) => p.active && p.lookupKey === product.lookupKey);
  if (price === undefined) return "missing";
  if (
    price.planIdMetadata !== null ||
    (price.productIdMetadata ?? product.id) !== product.id ||
    price.productId !== productIdFor(product.id)
  ) {
    return "mismatched";
  }
  if (price.interval !== null) return "recurring";
  if (price.taxBehavior !== product.price.taxBehavior) return "tax_behavior";
  if (
    price.currency !== product.price.currency &&
    !(product.price.currency in price.currencyOptions)
  ) {
    return "currency";
  }
  return price;
};

const offerOf = (product: AnyProduct, answer: PriceAnswer | undefined): ProductOffer => {
  const { currency } = product.price;
  const offer = { productId: product.id, name: product.name, currency };
  if (answer === undefined || typeof answer === "string") {
    return { ...offer, unitAmount: null, available: false };
  }
  const unitAmount =
    answer.currency === currency
      ? answer.unitAmount
      : (answer.currencyOptions[currency]?.unitAmount ?? null);
  return { ...offer, unitAmount, available: unitAmount !== null };
};

const purchaseOutcome = (error: PurchaseError): PurchaseOutcome => {
  switch (error._tag) {
    case "UnknownProduct": {
      return "unknown_product";
    }
    case "ReturnUrlRefused": {
      return "return_url_refused";
    }
    case "ProductUnavailable": {
      return "product_unavailable";
    }
    case "ReferenceUsed": {
      return "reference_used";
    }
    case "ReferenceRetryChanged": {
      return "retry_changed";
    }
    case "PurchaseUnsettled": {
      return "unsettled";
    }
    default: {
      return "error";
    }
  }
};

export function createPurchases(ctx: BillingContext) {
  const sell = sellingOf(ctx);

  const allowedReturn = (product: AnyProduct, field: ReturnUrlRefused["field"], url: string) => {
    const allowed = allowedReturnUrl(url, new Set(product.returnOrigins));
    return allowed === null
      ? Effect.fail(new ReturnUrlRefused({ field }))
      : Effect.succeed(allowed);
  };

  const priceCache = new Map<string, { readonly at: number; readonly answer: PriceAnswer }>();

  const pricesFor = (s: SellingContext, products: readonly AnyProduct[]) =>
    Effect.gen(function* () {
      const nowMs = s.now().epochMilliseconds;
      const answers = new Map<string, PriceAnswer>();
      const lacking: AnyProduct[] = [];
      for (const product of products) {
        const cached = priceCache.get(product.id);
        if (cached !== undefined && nowMs - cached.at < s.tuning.catalogueTtlMs) {
          answers.set(product.id, cached.answer);
        } else {
          lacking.push(product);
        }
      }
      if (lacking.length === 0) return answers;
      const prices = yield* s.provider.listPrices(lacking.map((product) => product.lookupKey));
      for (const product of lacking) {
        const answer = checkPrice(product, prices);
        priceCache.set(product.id, { at: nowMs, answer });
        answers.set(product.id, answer);
      }
      return answers;
    });

  const priceFor = (s: SellingContext, product: AnyProduct) =>
    Effect.gen(function* () {
      const answer = (yield* pricesFor(s, [product])).get(product.id) ?? "missing";
      if (typeof answer === "string") {
        return yield* Effect.fail(
          new ProductUnavailable({ productId: product.id, reason: answer }),
        );
      }
      return answer;
    });

  const answerExisting = (
    s: SellingContext,
    row: PurchaseRecord,
    hash: string,
    rereads = 1,
  ): Effect.Effect<PurchaseStarted | "create", PurchaseError> =>
    Effect.gen(function* () {
      if (row.status === "expired") return yield* Effect.fail(new ReferenceUsed());
      if (row.status !== "open") return yield* Effect.fail(new PurchaseUnsettled());
      const left = row.expiresAt.epochMilliseconds - s.now().epochMilliseconds;
      if (left <= 0) return yield* Effect.fail(new ReferenceUsed());
      const sessionId = row.providerSessionId;
      if (sessionId !== null) {
        const session = yield* s.provider.retrieveCheckoutSession(sessionId);
        if (session.status === "complete") return yield* Effect.fail(new PurchaseUnsettled());
        if (session.status === "open") {
          if (session.url === null) {
            return yield* Effect.fail(new BillingProviderError({ reason: "unexpected_payload" }));
          }
          return { sessionId, url: session.url, reused: true, expiresAt: row.expiresAt };
        }
      } else {
        if (row.returnHash !== hash) return yield* Effect.fail(new ReferenceRetryChanged());
        if (left >= NO_SESSION_FLOOR_MS) return "create" as const;
      }
      const closed = yield* move(s, row, "expired", "purchase", {
        sessionId,
        set: { nextCheckAt: null },
      });
      if (closed === null && rereads > 0) {
        const fresh = yield* s.purchases.findPurchaseById(row.id);
        if (fresh !== null) return yield* answerExisting(s, fresh, hash, rereads - 1);
      }
      return yield* Effect.fail(new ReferenceUsed());
    });

  const closeReplaced = (s: SellingContext, replaced: PurchaseRecord) =>
    Effect.gen(function* () {
      let old: PurchaseRecord | null = replaced;
      for (let attempt = 0; old !== null && attempt < 2; attempt += 1) {
        if (old.status === "expired") return;
        if (old.status !== "open") return yield* Effect.fail(new PurchaseUnsettled());
        const sessionId = old.providerSessionId;
        if (sessionId !== null) {
          const expired = yield* Effect.result(s.provider.expireCheckoutSession(sessionId));
          if (expired._tag === "Failure") {
            const session = yield* s.provider.retrieveCheckoutSession(sessionId);
            if (session.status === "complete") return yield* Effect.fail(new PurchaseUnsettled());
            if (session.status === "open") return yield* Effect.fail(expired.failure);
          }
        }
        const moved = yield* move(s, old, "expired", "replace", {
          sessionId,
          set: { nextCheckAt: null },
        });
        if (moved !== null) return;
        old = yield* s.purchases.findPurchaseById(old.id);
      }
      if (old !== null && old.status !== "expired") {
        return yield* Effect.fail(new PurchaseUnsettled());
      }
    });

  const createFor = (
    s: SellingContext,
    first: PurchaseRecord,
    urls: { readonly successUrl: string; readonly cancelUrl: string },
    hash: string,
  ): Effect.Effect<PurchaseStarted, PurchaseError> =>
    Effect.gen(function* () {
      const deadline = performance.now() + s.tuning.checkoutWaitMs;
      let pollMs = s.tuning.checkoutPollMs;
      let row = first;
      for (;;) {
        const created = yield* Effect.result(
          s.provider.createPaymentCheckout({
            purchaseId: row.id,
            priceId: row.priceId,
            currency: row.currency,
            successUrl: urls.successUrl,
            cancelUrl: urls.cancelUrl,
            automaticTax: row.automaticTax,
            expiresAt: row.expiresAt,
            idempotencyKey: `billing-purchase-${row.id}`,
          }),
        );
        if (created._tag === "Success") {
          const session = created.success;
          if (yield* s.purchases.setPurchaseSession({ id: row.id, sessionId: session.id })) {
            return {
              sessionId: session.id,
              url: session.url,
              reused: false,
              expiresAt: row.expiresAt,
            };
          }
          yield* s.provider.expireCheckoutSession(session.id).pipe(Effect.ignore);
          const fresh = yield* s.purchases.findPurchaseById(row.id);
          const answer = fresh === null ? "create" : yield* answerExisting(s, fresh, hash);
          return answer === "create" ? yield* Effect.fail(new ReferenceUsed()) : answer;
        }
        if (created.failure.status !== 409 || performance.now() >= deadline) {
          return yield* Effect.fail(created.failure);
        }
        yield* Effect.sleep(Duration.millis(pollMs));
        pollMs = Math.min(pollMs * 2, s.tuning.checkoutPollMaxMs);
        const fresh = yield* s.purchases.findPurchaseById(row.id);
        if (fresh === null) return yield* Effect.fail(new ReferenceUsed());
        const answer = yield* answerExisting(s, fresh, hash);
        if (answer !== "create") return answer;
        row = fresh;
      }
    });

  const forConsumer = (consumer: string): PurchaseCalls => {
    const keyOf = (input: PurchaseRef) => ({ consumer, reference: input.reference });

    const purchase = (
      input: PurchaseInput<string>,
    ): Effect.Effect<PurchaseStarted, PurchaseError> =>
      Effect.gen(function* () {
        const product = ctx.productById.get(input.productId);
        if (sell === null || product === undefined || product.consumer !== consumer) {
          return yield* Effect.fail(new UnknownProduct({ productId: input.productId }));
        }
        const urls = {
          successUrl: yield* allowedReturn(product, "successUrl", input.successUrl),
          cancelUrl: yield* allowedReturn(product, "cancelUrl", input.cancelUrl),
        };
        if (input.replaces === input.reference) return yield* Effect.fail(new ReferenceUsed());
        const hash = yield* returnHashOf(urls.successUrl, urls.cancelUrl);
        const ref = keyOf(input);

        let row: PurchaseRecord | null;
        let replaced: PurchaseRecord | null = null;
        if (input.replaces === undefined) {
          row = yield* sell.purchases.findPurchase(ref);
        } else {
          const found = yield* sell.purchases.findPurchases({
            consumer,
            references: [input.reference, input.replaces],
          });
          row = found.find((r) => r.reference === input.reference) ?? null;
          replaced = found.find((r) => r.reference === input.replaces) ?? null;
        }
        let ours = false;
        if (row === null) {
          if (replaced !== null && replaced.status !== "open" && replaced.status !== "expired") {
            return yield* Effect.fail(new PurchaseUnsettled());
          }
          const price = yield* priceFor(sell, product);
          if (replaced !== null) yield* closeReplaced(sell, replaced);
          const id = newPurchaseId();
          const now = sell.now();
          row = yield* sell.purchases.insertPurchase({
            id,
            ...ref,
            productId: product.id,
            currency: product.price.currency,
            priceId: price.id,
            returnHash: hash,
            automaticTax: product.tax.automatic,
            expiresAt: wholeSeconds(after(now, sell.tuning.purchaseSessionMs)),
            now,
          });
          ours = row.id === id;
          if (ours) metricPurchaseTransition(null, "open", "purchase");
        }
        if (!ours) {
          if (row.productId !== product.id) return yield* Effect.fail(new ReferenceUsed());
          const answer = yield* answerExisting(sell, row, hash);
          if (answer !== "create") return answer;
        }
        return yield* createFor(sell, row, urls, hash);
      }).pipe(
        Effect.tap((started) =>
          Effect.sync(() => metricPurchaseStarted(started.reused ? "reused" : "created")),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => metricPurchaseStarted(purchaseOutcome(error))),
        ),
        Effect.withSpan("billing.purchase"),
      );

    const products = () =>
      Effect.gen(function* () {
        if (sell === null) return [];
        const own = [...ctx.productById.values()].filter(
          (product) => product.consumer === consumer,
        );
        const prices = yield* pricesFor(sell, own);
        return own.map((product) => offerOf(product, prices.get(product.id)));
      }).pipe(Effect.withSpan("billing.products"));

    const rowFor = (input: PurchaseRef) =>
      Effect.gen(function* () {
        const row = sell === null ? null : yield* sell.purchases.findPurchase(keyOf(input));
        if (sell === null || row === null) return yield* Effect.fail(new PurchaseNotFound());
        return { s: sell, row };
      });

    const purchaseStatus = (input: PurchaseRef) =>
      rowFor(input).pipe(
        Effect.map(({ s, row }) => viewOf(row, s.now())),
        Effect.withSpan("billing.purchase_status"),
      );

    const completePurchase = (input: PurchaseRef) =>
      Effect.gen(function* () {
        const { s, row } = yield* rowFor(input);
        const done = { status: "completed" as const };
        if (row.status === "completed") return done;
        if (row.status !== "paid") {
          return yield* Effect.fail(new PurchaseStateRefused({ status: row.status }));
        }
        const moved = yield* move(s, row, "completed", "complete", {
          set: { acknowledgedStatus: "paid" },
        });
        if (moved !== null) return done;
        const fresh = (yield* s.purchases.findPurchaseById(row.id)) ?? row;
        if (fresh.status === "completed") return done;
        return yield* Effect.fail(new PurchaseStateRefused({ status: fresh.status }));
      }).pipe(Effect.withSpan("billing.complete_purchase"));

    const refundPurchase = (input: PurchaseRef) =>
      Effect.gen(function* () {
        const { s, row } = yield* rowFor(input);
        const settledAnswer = (status: PurchaseStatus) =>
          isRefundAnswer(status) && status !== "refunded_by_person" ? { status } : null;
        const already = settledAnswer(row.status);
        if (already !== null) return already;
        if (row.status !== "paid") {
          return yield* Effect.fail(new PurchaseStateRefused({ status: row.status }));
        }
        const now = s.now();
        const refunding = yield* move(s, row, "refunding", "refund", {
          set: {
            acknowledgedStatus: "paid",
            refundRequestedAt: now,
            nextCheckAt: after(now, s.tuning.refundRetryMs),
          },
        });
        if (refunding === null) {
          const fresh = (yield* s.purchases.findPurchaseById(row.id)) ?? row;
          const answer = settledAnswer(fresh.status);
          if (answer !== null) return answer;
          return yield* Effect.fail(new PurchaseStateRefused({ status: fresh.status }));
        }
        const { moved, attemptRecorded } = yield* createRefundFor(s, refunding, "refund");
        if (moved !== null) yield* notify(s, [moved], "transition");
        const status =
          moved?.status ??
          (attemptRecorded
            ? "refunding"
            : ((yield* s.purchases.findPurchaseById(row.id))?.status ?? "refunding"));
        return { status: isRefundAnswer(status) ? status : ("refunding" as const) };
      }).pipe(Effect.withSpan("billing.refund_purchase"));

    const acknowledgePurchase = (input: PurchaseRef & { readonly status: PurchaseStatus }) =>
      Effect.gen(function* () {
        if (!isWaitingStatus(input.status)) {
          return yield* Effect.fail(new AcknowledgementRefused({ status: input.status }));
        }
        if (sell === null) return yield* Effect.fail(new PurchaseNotFound());
        const landed = yield* sell.purchases.acknowledgePurchase({
          ...keyOf(input),
          status: input.status,
        });
        if (landed) return { status: input.status, acknowledged: true };
        const { row } = yield* rowFor(input);
        return {
          status: row.status,
          acknowledged: row.status === input.status && row.acknowledgedStatus === input.status,
        };
      }).pipe(Effect.withSpan("billing.acknowledge_purchase"));

    const forgetPurchase = (input: PurchaseRef) =>
      Effect.gen(function* () {
        if (sell === null) return false;
        const key = keyOf(input);
        let refused: PurchaseStatus = "open";
        for (let attempt = 0; attempt < 2; attempt += 1) {
          if (yield* sell.purchases.forgetPurchase(key)) return true;
          const row = yield* sell.purchases.findPurchase(key);
          if (row === null) return false;
          refused = row.status;
          if (MONEY_MOVING.has(row.status)) break;
        }
        return yield* Effect.fail(new PurchaseStateRefused({ status: refused }));
      }).pipe(Effect.withSpan("billing.forget_purchase"));

    return {
      products,
      purchase,
      purchaseStatus,
      completePurchase,
      refundPurchase,
      acknowledgePurchase,
      forgetPurchase,
    };
  };

  return forConsumer;
}
