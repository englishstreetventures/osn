import { Duration, Effect } from "effect";

import {
  BillingProviderError,
  ProductUnavailable,
  PurchaseNotFound,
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
  type NotifyOutcome,
  type NotifySource,
  type PurchaseOutcome,
  type PurchaseTrigger,
} from "../metrics";
import { productIdFor } from "../plans";
import type { AnyProduct, PurchaseStatus } from "../products";
import type { PurchaseColumns, PurchaseRecord, PurchaseStorage } from "../storage/port";
import { originOf, type BillingContext, type PurchaseChangesHook } from "./context";
import type {
  PurchaseError,
  PurchaseInput,
  PurchaseRef,
  PurchaseStarted,
  PurchaseView,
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

const wholeSeconds = (ms: number) => new Date(Math.floor(ms / 1000) * 1000);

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

/**
 * Hands the rows' statuses to `onPurchaseChanges` in one call. Never fails:
 * a failure or timeout is logged by purchase id and counted, and the row's
 * stamp lets the cron send a waiting status again. True when it was sent.
 */
export const notify = (
  ctx: SellingContext,
  rows: readonly PurchaseRecord[],
  source: NotifySource,
  timeoutMs: number = ctx.tuning.purchaseHookTimeoutMs,
): Effect.Effect<boolean> =>
  Effect.suspend(() => {
    if (rows.length === 0) return Effect.succeed(true);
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

const viewOf = (row: PurchaseRecord, now: Date): PurchaseView => ({
  reference: row.reference,
  productId: row.productId,
  status:
    row.status === "open" && now.getTime() >= row.expiresAt.getTime() ? "expired" : row.status,
  acknowledgedStatus: row.acknowledgedStatus,
  currency: row.currency,
  amountTotal: row.amountTotal,
  amountTax: row.amountTax,
  amountRefundedByPerson: row.amountRefundedByPerson,
  expiresAt: row.expiresAt,
});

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
    const origin = originOf(url);
    return origin !== null && product.returnOrigins.includes(origin)
      ? Effect.void
      : Effect.fail(new ReturnUrlRefused({ field }));
  };

  const priceFor = (s: SellingContext, product: AnyProduct) =>
    Effect.gen(function* () {
      const unavailable = (reason: ProductUnavailable["reason"]) =>
        Effect.fail(new ProductUnavailable({ productId: product.id, reason }));
      const prices = yield* s.provider.listPrices([product.lookupKey]);
      const price = prices.find((p) => p.active && p.lookupKey === product.lookupKey);
      if (price === undefined) return yield* unavailable("missing");
      if (
        price.planIdMetadata !== null ||
        (price.productIdMetadata ?? product.id) !== product.id ||
        price.productId !== productIdFor(product.id)
      ) {
        return yield* unavailable("mismatched");
      }
      if (price.interval !== null) return yield* unavailable("recurring");
      if (price.taxBehavior !== product.price.taxBehavior)
        return yield* unavailable("tax_behavior");
      if (
        price.currency !== product.price.currency &&
        !(product.price.currency in price.currencyOptions)
      ) {
        return yield* unavailable("currency");
      }
      return price;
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
      const now = s.now().getTime();
      if (now >= row.expiresAt.getTime()) return yield* Effect.fail(new ReferenceUsed());
      const sessionId = row.providerSessionId;
      if (sessionId !== null) {
        const session = yield* s.provider.retrieveCheckoutSession(sessionId);
        if (session.status === "complete") return yield* Effect.fail(new PurchaseUnsettled());
        if (session.status === "open") {
          if (session.url === null) {
            return yield* Effect.fail(new BillingProviderError({ reason: "unexpected_payload" }));
          }
          return { url: session.url, reused: true, expiresAt: row.expiresAt };
        }
      } else {
        if (row.returnHash !== hash) return yield* Effect.fail(new ReferenceRetryChanged());
        if (row.expiresAt.getTime() - now >= NO_SESSION_FLOOR_MS) return "create" as const;
      }
      const closed = yield* move(s, row, "expired", "purchase", { sessionId });
      if (closed === null && rereads > 0) {
        const fresh = yield* s.purchases.findPurchaseById(row.id);
        if (fresh !== null) return yield* answerExisting(s, fresh, hash, rereads - 1);
      }
      return yield* Effect.fail(new ReferenceUsed());
    });

  const closeReplaced = (s: SellingContext, consumer: string, reference: string) =>
    Effect.gen(function* () {
      let old = yield* s.purchases.findPurchase({ consumer, reference });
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
        if ((yield* move(s, old, "expired", "replace", { sessionId })) !== null) return;
        old = yield* s.purchases.findPurchaseById(old.id);
      }
      if (old !== null && old.status !== "expired") {
        return yield* Effect.fail(new PurchaseUnsettled());
      }
    });

  const createFor = (
    s: SellingContext,
    first: PurchaseRecord,
    input: PurchaseInput<string>,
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
            successUrl: input.successUrl,
            cancelUrl: input.cancelUrl,
            automaticTax: row.automaticTax,
            expiresAt: row.expiresAt,
            idempotencyKey: `billing-purchase-${row.id}`,
          }),
        );
        if (created._tag === "Success") {
          const session = created.success;
          if (yield* s.purchases.setPurchaseSession({ id: row.id, sessionId: session.id })) {
            return { url: session.url, reused: false, expiresAt: row.expiresAt };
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

  const purchase = (input: PurchaseInput<string>): Effect.Effect<PurchaseStarted, PurchaseError> =>
    Effect.gen(function* () {
      const product = ctx.productById.get(input.productId);
      if (sell === null || product === undefined || product.consumer !== input.consumer) {
        return yield* Effect.fail(new UnknownProduct({ productId: input.productId }));
      }
      yield* allowedReturn(product, "successUrl", input.successUrl);
      yield* allowedReturn(product, "cancelUrl", input.cancelUrl);
      if (input.replaces === input.reference) return yield* Effect.fail(new ReferenceUsed());
      const hash = yield* returnHashOf(input.successUrl, input.cancelUrl);
      const ref = { consumer: input.consumer, reference: input.reference };

      let row = yield* sell.purchases.findPurchase(ref);
      let ours = false;
      if (row === null) {
        const price = yield* priceFor(sell, product);
        if (input.replaces !== undefined) {
          yield* closeReplaced(sell, input.consumer, input.replaces);
        }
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
          expiresAt: wholeSeconds(now.getTime() + sell.tuning.purchaseSessionMs),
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
      return yield* createFor(sell, row, input, hash);
    }).pipe(
      Effect.tap((started) =>
        Effect.sync(() => metricPurchaseStarted(started.reused ? "reused" : "created")),
      ),
      Effect.tapError((error) => Effect.sync(() => metricPurchaseStarted(purchaseOutcome(error)))),
      Effect.withSpan("billing.purchase"),
    );

  const purchaseStatus = (input: PurchaseRef) =>
    Effect.gen(function* () {
      if (sell === null) return yield* Effect.fail(new PurchaseNotFound());
      const row = yield* sell.purchases.findPurchase({
        consumer: input.consumer,
        reference: input.reference,
      });
      if (row === null) return yield* Effect.fail(new PurchaseNotFound());
      return viewOf(row, sell.now());
    }).pipe(Effect.withSpan("billing.purchase_status"));

  return { purchase, purchaseStatus };
}
