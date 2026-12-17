import { weddings, weddingUpgradePurchases } from "@cire/db";
import { and, eq, isNull, lte, sql } from "drizzle-orm";
import { Clock, Data, Duration, Effect } from "effect";

import { bound, commitBatchResults, type Db, DbService, dbQuery, driverErrorText } from "../db";
import { metricUpgradeCheckoutStarted, metricUpgradeInlineSettle } from "../metrics";
import {
  BILLING_CALL_TIMEOUT,
  type BillingBinding,
  createPurchaseClient,
  PURCHASE_CALL_TIMEOUT,
  type ProductOffer,
  type PurchaseClient,
  type PurchaseRefused,
  type PurchaseRequest,
  type PurchaseStarted,
  type WeddingProductId,
} from "./billing";
import { normaliseTier, type PaidTier, type Tier, TIERS, tierAtLeast, tierRankSql } from "./tiers";
import {
  createPurchaseSettler,
  type PurchaseSettler,
  type PurchaseSettlerDeps,
  type SettledRow,
  type SettleResult,
} from "./upgrade-settle";
import { STALE_PENDING_MS, tierForProduct, upgradeConflictReason } from "./upgrades";

/** A start that cannot hand out a page: nothing to sell, or a purchase that has not settled yet. */
export class UpgradeConflict extends Data.TaggedError("UpgradeConflict")<{
  readonly reason: "already_held" | "processing";
}> {}

/** A tier this deployment does not sell now. */
export class UpgradeUnavailable extends Data.TaggedError("UpgradeUnavailable")<{
  readonly tier: PaidTier;
}> {}

/** The billing Worker could not answer; `reason` is its refusal code. */
export class UpgradeProviderError extends Data.TaggedError("UpgradeProviderError")<{
  readonly reason: string;
  readonly purchaseId?: string | undefined;
}> {}

/** The purchase row could not be written. */
export class UpgradeWriteError extends Data.TaggedError("UpgradeWriteError")<{
  readonly op: string;
  readonly reason: string;
}> {}

/**
 * How long one start may run, every call to the billing Worker and the settle
 * included. With less left than the next call's own budget, the start answers
 * `processing` and leaves the rest to the queue, which settles whatever a
 * start leaves; the Worker's calls are safe to make again.
 */
export const START_BUDGET = "20 seconds";

/** What a tier's card in the upgrade dialog says. */
export const UPGRADE_COPY = {
  gold: {
    title: "Gold",
    blurb: "Your budget, checklist, gift registry and seating chart, for up to 500 guests.",
  },
  crimson: {
    title: "Crimson",
    blurb: "Everything in Gold, plus vendors and premium invite designs, for up to 1,000 guests.",
  },
} satisfies Record<PaidTier, { title: string; blurb: string }>;

/** One move the catalogue offers a wedding, priced as the Worker would sell it. */
export interface UpgradeOffer {
  readonly tier: PaidTier;
  readonly fromTier: Tier;
  readonly title: string;
  readonly blurb: string;
  readonly amountMinor: number;
  readonly currency: string;
}

export interface StartPurchaseInput {
  readonly weddingId: string;
  readonly tier: PaidTier;
  readonly actorProfileId: string;
  readonly successUrlFor: (purchaseId: string) => string;
  readonly cancelUrl: string;
  /** `WEDDING_UPGRADES_ENABLED`: with it off, nothing is sold. */
  readonly selling: boolean;
}

export interface StartPurchaseResult {
  readonly purchaseId: string;
  readonly url: string;
  /** True when this handed back a payment page that already existed. */
  readonly reused: boolean;
}

type StartError = UpgradeConflict | UpgradeUnavailable | UpgradeProviderError | UpgradeWriteError;

/** What {@link createUpgradeShop} sells and settles with. */
export interface UpgradeShopDeps {
  /** The calls that list and sell; `purchase` and the start's `products` take their own budget. */
  readonly purchases: PurchaseClient;
  /** The settle a start or a poll runs while a person waits. */
  readonly settler: PurchaseSettler;
  /** Runs a read that must see every commit made before it; the read after a settle goes through it. */
  readonly fromPrimary?: <A>(read: () => Promise<A>) => Promise<A>;
  readonly now?: () => number;
  readonly newId?: (prefix: string) => string;
}

const WORKER_PURCHASE = eq(weddingUpgradePurchases.paymentHolder, "billing_worker");

/** The product a wedding on `from` buys to reach `tier`, or `null` when it holds `tier` already. */
export function productFor(tier: PaidTier, from: Tier): WeddingProductId | null {
  if (tierAtLeast(from, tier)) return null;
  if (tier === "gold") return "wedding_gold";
  return from === "gold" ? "wedding_crimson_from_gold" : "wedding_crimson";
}

const MOVES: readonly PaidTier[] = ["gold", "crimson"];

interface OpenRow {
  readonly id: string;
  readonly holder: "stripe_platform" | "billing_worker";
  readonly product: string;
  readonly fromTier: "ivory" | "gold" | null;
  readonly sessionId: string | null;
  readonly createdAt: Date;
}

interface PolledRow extends SettledRow {
  readonly holder: OpenRow["holder"];
}

interface Opening {
  readonly tier: Tier;
  readonly pending: OpenRow | null;
}

interface Sale {
  readonly product: WeddingProductId;
  readonly fromTier: "ivory" | "gold";
  readonly amountMinor: number;
  readonly currency: string;
}

type CallSite = "reuse" | "replace_then_settle" | "replace" | "fresh";

type Refusal = PurchaseRefused["reason"];

type NextStep =
  | { readonly kind: "settle"; readonly refusal: "reference_used" | "purchase_unsettled" }
  | { readonly kind: "replace" };

/**
 * Wedding upgrades sold through the billing Worker: the catalogue, the start
 * and the return poll. Every purchase it opens is `billing_worker`; an
 * old-holder row only ever holds a start back.
 */
export function createUpgradeShop(deps: UpgradeShopDeps) {
  const now = deps.now ?? (() => Date.now());
  const newId = deps.newId ?? ((prefix: string) => `${prefix}_${crypto.randomUUID()}`);
  const fromPrimary = deps.fromPrimary ?? (<A>(read: () => Promise<A>) => read());

  const readOpening = (db: Db, weddingId: string, primary: boolean) =>
    dbQuery(() => {
      const read = async () =>
        db
          .select({
            tier: weddings.tier,
            id: weddingUpgradePurchases.id,
            holder: weddingUpgradePurchases.paymentHolder,
            product: weddingUpgradePurchases.entitlement,
            fromTier: weddingUpgradePurchases.fromTier,
            sessionId: weddingUpgradePurchases.checkoutSessionId,
            createdAt: weddingUpgradePurchases.createdAt,
          })
          .from(weddings)
          .leftJoin(
            weddingUpgradePurchases,
            and(
              eq(weddingUpgradePurchases.weddingId, weddings.id),
              eq(weddingUpgradePurchases.status, "pending"),
            ),
          )
          .where(eq(weddings.id, weddingId))
          .all();
      return primary ? fromPrimary(read) : read();
    }).pipe(
      Effect.map((rows): Opening => {
        const found = rows[0];
        const pending =
          found !== undefined &&
          found.id !== null &&
          found.holder !== null &&
          found.product !== null &&
          found.createdAt !== null
            ? {
                id: found.id,
                holder: found.holder,
                product: found.product,
                fromTier: found.fromTier,
                sessionId: found.sessionId,
                createdAt: found.createdAt,
              }
            : null;
        return { tier: normaliseTier(found?.tier), pending };
      }),
    );

  const settleNow = (reference: string, caller: "start" | "poll", within?: Duration.Duration) => {
    const settling = deps.settler.settle(reference);
    const bounded =
      within === undefined
        ? settling
        : settling.pipe(
            Effect.timeoutOrElse({
              duration: within,
              orElse: () => Effect.succeed<SettleResult>({ answer: "retry" }),
            }),
          );
    return bounded.pipe(
      Effect.tap(({ answer }) => Effect.sync(() => metricUpgradeInlineSettle(caller, answer))),
      Effect.withSpan(
        caller === "start" ? "cire.upgrade.start.settle" : "cire.upgrade.poll.settle",
      ),
    );
  };

  const cannotCreate = (reason: Refusal, purchaseId: string, weddingId: string) =>
    reason === "return_url_refused"
      ? Effect.logError("BILLING_PURCHASE_RETURN_ORIGINS does not hold the portal origin", {
          weddingId,
          purchaseId,
          reason,
        })
      : Effect.logError("upgrade checkout could not be created", { weddingId, purchaseId, reason });

  const closeOld = (db: Db, row: OpenRow) =>
    db
      .update(weddingUpgradePurchases)
      .set({ status: "expired", updatedAt: new Date(now()) })
      .where(
        and(
          eq(weddingUpgradePurchases.id, row.id),
          WORKER_PURCHASE,
          eq(weddingUpgradePurchases.status, "pending"),
          row.sessionId === null
            ? isNull(weddingUpgradePurchases.checkoutSessionId)
            : eq(weddingUpgradePurchases.checkoutSessionId, row.sessionId),
        ),
      );

  const closeStale = (db: Db, row: OpenRow) =>
    db
      .update(weddingUpgradePurchases)
      .set({ status: "failed", updatedAt: new Date(now()) })
      .where(
        and(
          eq(weddingUpgradePurchases.id, row.id),
          eq(weddingUpgradePurchases.paymentHolder, "stripe_platform"),
          eq(weddingUpgradePurchases.status, "pending"),
          isNull(weddingUpgradePurchases.checkoutSessionId),
          lte(weddingUpgradePurchases.createdAt, new Date(now() - STALE_PENDING_MS)),
        ),
      );

  const insertNew = (
    db: Db,
    input: StartPurchaseInput,
    from: Tier,
    sale: Sale,
    purchaseId: string,
    sessionId: string,
  ) => {
    const at = new Date(now());
    const p = weddingUpgradePurchases;
    return db
      .insert(p)
      .select(
        db
          .select({
            id: bound(purchaseId, p.id),
            weddingId: weddings.id,
            entitlement: bound(input.tier, p.entitlement),
            fromTier: bound(sale.fromTier, p.fromTier),
            status: bound("pending", p.status),
            checkoutSessionId: bound(sessionId, p.checkoutSessionId),
            paymentIntentId: bound(null, p.paymentIntentId),
            priceId: bound(null, p.priceId),
            priceAmountMinor: bound(sale.amountMinor, p.priceAmountMinor),
            priceCurrency: bound(sale.currency, p.priceCurrency),
            amountMinor: bound(null, p.amountMinor),
            currency: bound(null, p.currency),
            refundId: bound(null, p.refundId),
            createdByOsnProfileId: bound(input.actorProfileId, p.createdByOsnProfileId),
            createdAt: bound(at, p.createdAt),
            updatedAt: bound(at, p.updatedAt),
            paymentHolder: bound("billing_worker", p.paymentHolder),
          })
          .from(weddings)
          .where(
            and(
              eq(weddings.id, input.weddingId),
              isNull(weddings.deletedAt),
              sql`${tierRankSql(weddings.tier)} = ${TIERS.indexOf(from)}`,
            ),
          ),
      )
      .returning({ id: p.id });
  };

  const startPurchase = (
    input: StartPurchaseInput,
  ): Effect.Effect<StartPurchaseResult, StartError, DbService> =>
    Effect.gen(function* () {
      if (!input.selling) return yield* Effect.fail(new UpgradeUnavailable({ tier: input.tier }));
      const db = yield* DbService;
      const startedAt = yield* Clock.currentTimeMillis;
      const budgetLeft = Clock.currentTimeMillis.pipe(
        Effect.map((at) => Duration.toMillis(START_BUDGET) - (at - startedAt)),
      );
      let offers: readonly ProductOffer[] | null = null;
      let settled: { readonly rowId: string; readonly refusal: Refusal } | null = null;

      for (const pass of [1, 2] as const) {
        const opening = yield* readOpening(db, input.weddingId, pass === 2);
        const from = opening.tier;
        const started = (result: Parameters<typeof metricUpgradeCheckoutStarted>[2]) =>
          metricUpgradeCheckoutStarted(input.tier, from, result);
        const conflict = (reason: UpgradeConflict["reason"]) => {
          started(reason);
          return Effect.fail(new UpgradeConflict({ reason }));
        };
        const unconfigured = () => {
          started("unconfigured");
          return Effect.fail(new UpgradeUnavailable({ tier: input.tier }));
        };

        const product = productFor(input.tier, from);
        if (product === null) return yield* conflict("already_held");

        const row = opening.pending;
        let stale: OpenRow | null = null;
        if (row !== null && row.holder === "stripe_platform") {
          const old = row.sessionId === null && now() - row.createdAt.getTime() > STALE_PENDING_MS;
          if (!old) return yield* conflict("processing");
          stale = row;
        }
        const open = row !== null && row.holder === "billing_worker" ? row : null;

        if (offers === null) {
          const listed = yield* Effect.result(deps.purchases.products(PURCHASE_CALL_TIMEOUT));
          if (listed._tag === "Failure") {
            const { reason } = listed.failure;
            switch (reason) {
              case "unavailable":
                started("error");
                return yield* Effect.fail(new UpgradeProviderError({ reason }));
              case "purchases_off":
              case "purchase_disabled":
                return yield* unconfigured();
              default:
                yield* Effect.logError("upgrade products refused by the billing Worker", {
                  weddingId: input.weddingId,
                  reason,
                });
                return yield* unconfigured();
            }
          }
          offers = listed.success;
        }
        const offer = offers.find((o) => o.productId === product);
        if (offer === undefined || !offer.available || offer.unitAmount === null) {
          return yield* unconfigured();
        }
        const sale: Sale = {
          product,
          fromTier: from === "gold" ? "gold" : "ivory",
          amountMinor: offer.unitAmount,
          currency: offer.currency,
        };

        const failOn = (
          reason: Refusal,
          purchaseId: string,
          site: CallSite,
        ): Effect.Effect<NextStep, StartError> => {
          switch (reason) {
            case "unavailable":
              started("error");
              return Effect.fail(new UpgradeProviderError({ reason, purchaseId }));
            case "purchases_off":
            case "purchase_disabled":
              return unconfigured();
            case "unknown_product":
            case "product_unavailable":
            case "return_url_refused":
            case "invalid_reference":
            case "invalid_status":
            case "purchase_not_found":
            case "purchase_state_refused":
            case "acknowledgement_refused":
              return cannotCreate(reason, purchaseId, input.weddingId).pipe(
                Effect.andThen(unconfigured),
              );
            case "retry_changed":
              return site === "reuse"
                ? Effect.succeed({ kind: "replace" })
                : conflict("processing");
            case "reference_used":
              return site === "reuse"
                ? Effect.succeed({ kind: "settle", refusal: reason })
                : conflict("processing");
            case "purchase_unsettled":
              return site === "reuse" || site === "replace_then_settle"
                ? Effect.succeed({ kind: "settle", refusal: reason })
                : conflict("processing");
          }
        };

        const purchaseWithin = (request: PurchaseRequest) =>
          Effect.gen(function* () {
            if ((yield* budgetLeft) < Duration.toMillis(PURCHASE_CALL_TIMEOUT)) {
              return yield* conflict("processing");
            }
            return yield* Effect.result(deps.purchases.purchase(request));
          });

        const openNew = (replaces: OpenRow | null, site: CallSite) =>
          Effect.gen(function* () {
            const purchaseId = newId("upg");
            const request: PurchaseRequest = {
              reference: purchaseId,
              product: sale.product,
              successUrl: input.successUrlFor(purchaseId),
              cancelUrl: input.cancelUrl,
            };
            const answered = yield* purchaseWithin(
              replaces === null ? request : { ...request, replaces: replaces.id },
            );
            if (answered._tag === "Failure") {
              return yield* failOn(answered.failure.reason, purchaseId, site);
            }
            return yield* record(purchaseId, answered.success, replaces);
          });

        const record = (purchaseId: string, page: PurchaseStarted, replaces: OpenRow | null) =>
          Effect.gen(function* () {
            const statements = [
              ...(replaces === null ? [] : [closeOld(db, replaces)]),
              ...(stale === null ? [] : [closeStale(db, stale)]),
              insertNew(db, input, from, sale, purchaseId, page.sessionId),
            ];
            const results = yield* Effect.tryPromise({
              try: () => commitBatchResults(db, statements),
              catch: (e) =>
                upgradeConflictReason(driverErrorText(e)) === "processing"
                  ? new UpgradeConflict({ reason: "processing" })
                  : new UpgradeWriteError({ op: "insert-purchase", reason: String(e) }),
            }).pipe(
              Effect.tapError((error) =>
                Effect.sync(() =>
                  started(error._tag === "UpgradeConflict" ? "processing" : "error"),
                ),
              ),
            );
            const inserted = results.at(-1);
            if (!Array.isArray(inserted) || inserted.length === 0) {
              return yield* conflict("processing");
            }
            started("ok");
            return { purchaseId, url: page.url, reused: page.reused } satisfies StartPurchaseResult;
          });

        const reuse = (held: OpenRow) =>
          Effect.gen(function* () {
            const answered = yield* purchaseWithin({
              reference: held.id,
              product: sale.product,
              successUrl: input.successUrlFor(held.id),
              cancelUrl: input.cancelUrl,
            });
            if (answered._tag === "Failure") {
              return yield* failOn(answered.failure.reason, held.id, "reuse");
            }
            const page = answered.success;
            if (page.sessionId !== held.sessionId) {
              const moved = yield* dbQuery(() =>
                db
                  .update(weddingUpgradePurchases)
                  .set({ checkoutSessionId: page.sessionId, updatedAt: new Date(now()) })
                  .where(
                    and(
                      eq(weddingUpgradePurchases.id, held.id),
                      WORKER_PURCHASE,
                      eq(weddingUpgradePurchases.status, "pending"),
                      held.sessionId === null
                        ? isNull(weddingUpgradePurchases.checkoutSessionId)
                        : eq(weddingUpgradePurchases.checkoutSessionId, held.sessionId),
                    ),
                  )
                  .returning({ id: weddingUpgradePurchases.id })
                  .all(),
              );
              if (moved.length === 0) return yield* conflict("processing");
            }
            started("reused");
            return {
              purchaseId: held.id,
              url: page.url,
              reused: true,
            } satisfies StartPurchaseResult;
          });

        if (pass === 2 && open !== null) {
          if (settled?.rowId !== open.id || settled.refusal !== "reference_used") {
            return yield* conflict("processing");
          }
          const replaced = yield* openNew(open, "replace");
          if ("purchaseId" in replaced) return replaced;
          return yield* conflict("processing");
        }

        if (open === null) {
          const opened = yield* openNew(null, "fresh");
          if ("purchaseId" in opened) return opened;
          return yield* conflict("processing");
        }

        const sameSale = open.product === input.tier && open.fromTier === sale.fromTier;
        const step = sameSale ? yield* reuse(open) : yield* openNew(open, "replace_then_settle");
        if ("purchaseId" in step) return step;
        if (step.kind === "replace") {
          const replaced = yield* openNew(open, "replace");
          if ("purchaseId" in replaced) return replaced;
          return yield* conflict("processing");
        }
        const within = yield* budgetLeft;
        if (within < Duration.toMillis(BILLING_CALL_TIMEOUT)) return yield* conflict("processing");
        yield* settleNow(open.id, "start", Duration.millis(within));
        settled = { rowId: open.id, refusal: step.refusal };
      }
      return yield* Effect.fail(new UpgradeConflict({ reason: "processing" }));
    }).pipe(Effect.withSpan("cire.upgrade.startPurchase"));

  const catalogue = (
    tier: Tier,
    selling: boolean,
  ): Effect.Effect<readonly UpgradeOffer[], UpgradeProviderError> =>
    Effect.gen(function* () {
      const moves = MOVES.flatMap((move) => {
        const product = productFor(move, tier);
        return product === null ? [] : [{ move, product }];
      });
      if (!selling || moves.length === 0) return [];
      const listed = yield* Effect.result(deps.purchases.products(BILLING_CALL_TIMEOUT));
      if (listed._tag === "Failure") {
        const { reason } = listed.failure;
        if (reason === "unavailable") {
          return yield* Effect.fail(new UpgradeProviderError({ reason }));
        }
        yield* Effect.logWarning("upgrade catalogue refused by the billing Worker", { reason });
        return [];
      }
      return moves.flatMap(({ move, product }) => {
        const offer = listed.success.find((o) => o.productId === product);
        if (offer === undefined || !offer.available || offer.unitAmount === null) return [];
        return [
          {
            tier: move,
            fromTier: tier,
            ...UPGRADE_COPY[move],
            amountMinor: offer.unitAmount,
            currency: offer.currency,
          },
        ];
      });
    }).pipe(Effect.withSpan("cire.upgrade.catalogue"));

  const purchaseStatus = (
    weddingId: string,
    purchaseId: string,
  ): Effect.Effect<{ status: string; tier: PaidTier | null } | null, never, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const readRow = (primary: boolean) =>
        dbQuery(() => {
          const read = async () =>
            db
              .select({
                status: weddingUpgradePurchases.status,
                product: weddingUpgradePurchases.entitlement,
                holder: weddingUpgradePurchases.paymentHolder,
              })
              .from(weddingUpgradePurchases)
              .where(
                and(
                  eq(weddingUpgradePurchases.id, purchaseId),
                  eq(weddingUpgradePurchases.weddingId, weddingId),
                ),
              )
              .all();
          return primary ? fromPrimary(read) : read();
        }).pipe(Effect.map((rows): PolledRow | null => rows[0] ?? null));

      const row = yield* readRow(false);
      let seen: SettledRow | null = row;
      if (row?.holder === "billing_worker" && row.status === "pending") {
        const settled = yield* settleNow(purchaseId, "poll");
        if (settled.lastRead !== undefined) seen = settled.lastRead.row;
        else if (settled.answer === "done") seen = yield* readRow(true);
      }
      return seen === null ? null : { status: seen.status, tier: tierForProduct(seen.product) };
    }).pipe(Effect.withSpan("cire.upgrade.purchaseStatus"));

  return { catalogue, startPurchase, purchaseStatus };
}

export type UpgradeShop = ReturnType<typeof createUpgradeShop>;

/** What {@link createBillingUpgradeShop} settles with, beside the binding. */
export interface BillingUpgradeShopOptions {
  readonly notifyRefund?: PurchaseSettlerDeps["notifyRefund"];
  readonly fromPrimary?: UpgradeShopDeps["fromPrimary"];
}

/**
 * The shop over the `BILLING` binding, as cire-api mounts it: the start's and
 * the catalogue's own calls at the budgets they name, and every call of a
 * settle a person waits on, the start's and the poll's, at
 * {@link BILLING_CALL_TIMEOUT}.
 */
export function createBillingUpgradeShop(
  binding: BillingBinding,
  options: BillingUpgradeShopOptions = {},
): UpgradeShop {
  return createUpgradeShop({
    purchases: createPurchaseClient(binding),
    settler: createPurchaseSettler({
      purchases: createPurchaseClient(binding, { timeout: BILLING_CALL_TIMEOUT }),
      notifyRefund: options.notifyRefund,
      fromPrimary: options.fromPrimary,
    }),
    fromPrimary: options.fromPrimary,
  });
}
