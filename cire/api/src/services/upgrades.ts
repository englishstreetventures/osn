import { platformRefunds, platformSales, weddingUpgradePurchases, weddings } from "@cire/db";
import {
  and,
  asc,
  type Column,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  not,
  notExists,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { bound, commitBatchResults, type Db, DbService, dbQuery, driverErrorText } from "../db";
import { metricUpgradeCheckoutStarted, metricUpgradePurchaseSettled } from "../metrics";
import type { StripeClient, StripeError } from "./stripe";
import {
  isTier,
  normaliseTier,
  PAID_TIERS,
  type PaidTier,
  type Tier,
  TIERS,
  tierAtLeast,
  tierRankSql,
  tierService,
  tiersBelow,
} from "./tiers";
import type { UpgradeCatalogue } from "./upgrade-catalogue";

/** A purchase attempt that cannot proceed, and why. */
export class UpgradeConflict extends Data.TaggedError("UpgradeConflict")<{
  /**
   * `already_held` — nothing to sell. `processing` — an attempt is live or paid
   * but not yet settled, so the answer is "wait and poll", never "pay again".
   */
  readonly reason: "already_held" | "processing";
}> {}

class UpgradeUnavailable extends Data.TaggedError("UpgradeUnavailable")<{
  readonly tier: PaidTier;
}> {}

class UpgradeWriteError extends Data.TaggedError("UpgradeWriteError")<{
  readonly op: string;
  readonly reason: string;
}> {}

class UpgradeProviderError extends Data.TaggedError("UpgradeProviderError")<{
  readonly reason: string;
}> {}

/** The purchase statuses a payment can still settle. */
export const OPEN_STATUSES = ["pending", "expired", "failed", "mismatch"] as const;

/** Whether a payment can still settle a purchase in this status. */
export const isOpen = (status: string): boolean =>
  (OPEN_STATUSES as readonly string[]).includes(status);

/** Why a payment cannot raise its wedding's tier, as the refund record stores it. */
export type RefundReason =
  | "no_tier"
  | "wedding_not_live"
  | "unknown_tier"
  | "not_from_tier"
  | "already_held";

/** Why this purchase cannot grant `tier` as its wedding stands, or `null` when it can. */
export function refundReason(
  row: {
    id: string;
    fromTier: "ivory" | "gold" | null;
    weddingLive: number | null;
    weddingTier: string | null;
    weddingGrantedBy: string | null;
  },
  tier: PaidTier | null,
): RefundReason | null {
  if (tier === null) return "no_tier";
  if (!row.weddingLive) return "wedding_not_live";
  if (!isTier(row.weddingTier)) return "unknown_tier";
  if (row.weddingGrantedBy === `stripe:${row.id}`) return null;
  const held = normaliseTier(row.weddingTier);
  if (row.fromTier !== null && !tierAtLeast(held, row.fromTier)) return "not_from_tier";
  if (tierAtLeast(held, tier)) return "already_held";
  return null;
}

/** The wedding still holds at least the tier a purchase was priced from; no condition when it names none. */
export function fromTierHeld(fromTier: "ivory" | "gold" | null): SQL | undefined {
  if (fromTier === null) return undefined;
  const held = TIERS.filter((t) => tierAtLeast(t, fromTier));
  // oxlint-disable-next-line house/no-unbounded-in-array -- at most three values: drawn from TIERS
  return inArray(weddings.tier, held);
}

/** A condition: the purchase row reads `status` now. */
export const purchaseReads = (purchaseId: string, status: string): SQL =>
  sql`EXISTS (SELECT 1 FROM ${weddingUpgradePurchases} WHERE ${weddingUpgradePurchases.id} = ${purchaseId} AND ${weddingUpgradePurchases.status} = ${status})`;

/**
 * A condition: the purchase's wedding is live and either below `tier` while
 * still at or above the tier the purchase was priced from, or already raised
 * by this purchase. {@link refundReason} decides the same from rows read.
 */
export const grantable = (
  purchase: { id: string; weddingId: string; fromTier: "ivory" | "gold" | null },
  tier: PaidTier,
): SQL => {
  // oxlint-disable-next-line house/no-unbounded-in-array -- at most two values: drawn from TIERS, below `tier`
  const below = and(inArray(weddings.tier, tiersBelow(tier)), fromTierHeld(purchase.fromTier));
  return sql`EXISTS (SELECT 1 FROM ${weddings} WHERE ${weddings.id} = ${purchase.weddingId} AND ${weddings.deletedAt} IS NULL AND (${below} OR ${weddings.tierGrantedBy} = ${`stripe:${purchase.id}`}))`;
};

const PLATFORM_PURCHASE = eq(weddingUpgradePurchases.paymentHolder, "stripe_platform");

const PLATFORM_REFUND = eq(platformRefunds.paymentHolder, "stripe_platform");

/**
 * Logs how many refunds were handed to a person and still wait for one,
 * whoever holds the payment: nothing else says so once the refund's own error
 * has scrolled away. The daily cron runs it on every tier.
 */
export const reportRefundsWaiting: Effect.Effect<void, never, DbService> = Effect.gen(function* () {
  const db = yield* DbService;
  const waiting = yield* dbQuery(() =>
    db
      .select({ n: count() })
      .from(platformRefunds)
      .where(eq(platformRefunds.status, "refund_failed"))
      .all(),
  );
  const owed = waiting[0]?.n ?? 0;
  if (owed > 0) {
    yield* Effect.logError("upgrade refunds waiting for a person", { count: owed });
  }
}).pipe(Effect.withSpan("cire.upgrade.reportRefundsWaiting"));

/**
 * Logs how many purchases returned by a person, whoever held the payment,
 * still lend their wedding its tier. Nothing lowers a tier on its own, and
 * the settle that learns of such a refund says so once. A wedding is left out
 * once a person sets its tier, or while another purchase of that tier or a
 * higher one stands by itself: priced from ivory, or made after the refund.
 * The unary plus keeps SQLite off the status index there, so it searches one
 * wedding's purchases and not every sale. The daily cron runs it on every tier.
 */
export const reportTiersStillHeld: Effect.Effect<void, never, DbService> = Effect.gen(function* () {
  const db = yield* DbService;
  const kept = alias(weddingUpgradePurchases, "kept");
  const paidFor = productRankSql(weddingUpgradePurchases.entitlement);
  const held = yield* dbQuery(() =>
    db
      .select({ n: count() })
      .from(weddingUpgradePurchases)
      .innerJoin(
        weddings,
        and(
          eq(weddings.id, weddingUpgradePurchases.weddingId),
          isNull(weddings.deletedAt),
          eq(weddings.tierSource, "purchase"),
        ),
      )
      .innerJoin(platformSales, eq(platformSales.purchaseId, weddingUpgradePurchases.id))
      .where(
        and(
          eq(weddingUpgradePurchases.status, "refunded"),
          gte(tierRankSql(weddings.tier), paidFor),
          notExists(
            db
              .select({ id: kept.id })
              .from(kept)
              .where(
                and(
                  eq(kept.weddingId, weddingUpgradePurchases.weddingId),
                  sql`+${kept.status} = 'succeeded'`,
                  gte(productRankSql(kept.entitlement), paidFor),
                  or(
                    isNull(kept.fromTier),
                    eq(kept.fromTier, "ivory"),
                    gt(kept.createdAt, weddingUpgradePurchases.updatedAt),
                  ),
                ),
              ),
          ),
        ),
      )
      .all(),
  );
  const waiting = held[0]?.n ?? 0;
  if (waiting > 0) {
    yield* Effect.logError("refunded upgrades still hold their tier", { count: waiting });
  }
}).pipe(Effect.withSpan("cire.upgrade.reportTiersStillHeld"));

function readBack(result: unknown): string | undefined {
  return Array.isArray(result) ? (result[0] as { status?: string } | undefined)?.status : undefined;
}

/**
 * How many rows one daily reconciliation works: it reads up to this many
 * refund records and this many stale checkouts, and works the oldest of them.
 * Each costs at most three Stripe calls and four D1 calls (six when a delete
 * or a comp races its grant), and a refund it lands four more D1 calls and two
 * subrequests for the owners' mail, inside the cron's shared invocation
 * (`wiki/shared/free-tier-limits.md`). The set is empty on any day every
 * webhook landed.
 */
export const RECONCILE_PER_RUN = 2;

/**
 * How long, from when cire decided to refund (the record's creation), the
 * daily reconciliation keeps asking Stripe for a refund it refuses before it
 * stops and hands the refund to a person (`refund_failed`). The refund holds
 * nothing from the purge: its record is outside the wedding's cascade.
 */
export const REFUND_GIVE_UP_MS = 13 * 24 * 60 * 60 * 1000;

/** How long the owners' refund notice may take, osn-api's lookup and Resend's send together. */
export const NOTICE_TIMEOUT = "20 seconds";

/**
 * Tell a unique-constraint violation from any other write failure, in the text
 * `driverErrorText` reads from the failed write.
 *
 * A violation only ever reaches the error channel as text — on bun:sqlite as
 * the error's message, on D1 as the message of its `cause` — so the sniff is
 * the only way to distinguish it, and it must be narrow: a conflict on
 * `checkout_session_id` is a different situation from one on the partial
 * one-pending index, and anything that is not a conflict at all must surface as
 * a write error rather than a cheerful 409.
 *
 * MATCHED ON COLUMNS, NOT THE INDEX NAME. SQLite names the columns a conflict
 * was on and never the index that enforced it — a violation of the partial
 * one-pending index, which is on the wedding alone, reports `UNIQUE constraint
 * failed: wedding_upgrade_purchases.wedding_id`. Matching on the index name
 * instead looks right, is what the index is called in every other file, and
 * can never fire: the caller then gets a 500 where the contract says 409, and
 * the organiser is told to try again on the one path whose whole purpose is
 * telling them to wait.
 *
 * AND ON `table.column`, NEVER A BARE COLUMN. On D1 the text also holds
 * drizzle's `Failed query: <statement>`, and the purchase INSERT names every
 * column, `checkout_session_id` included, whatever the conflict was on. Drizzle
 * quotes each name, so the unquoted `table.column` appears only in the
 * database's reason.
 */
export function upgradeConflictReason(message: string): "processing" | "session_taken" | null {
  if (!message.includes("UNIQUE constraint failed")) return null;
  if (message.includes("wedding_upgrade_purchases.checkout_session_id")) return "session_taken";
  return message.includes("wedding_upgrade_purchases.wedding_id") ? "processing" : null;
}

/**
 * The tier a purchase row's product grants, or `null` when it names none.
 *
 * `gold` and `crimson` are the products sold today. The legacy entitlement keys
 * are rows written before tiers, and each grants the tier that replaced it — a
 * paid `vendors` session is Crimson, a paid `registry` one Gold — so a session
 * opened before the switch still settles into what its money now buys.
 */
export function tierForProduct(product: string): PaidTier | null {
  switch (product) {
    case "gold":
    case "registry":
    case "capacity_500":
      return "gold";
    case "crimson":
    case "vendors":
    case "capacity_1000":
      return "crimson";
    default:
      return null;
  }
}

const TIER_PRODUCTS = ["gold", "registry", "capacity_500", "crimson", "vendors", "capacity_1000"];

const productRankSql = (product: Column): SQL<number> => {
  const ranks = TIER_PRODUCTS.map(
    (name) => sql`WHEN ${name} THEN ${TIERS.indexOf(tierForProduct(name) ?? "ivory")}`,
  );
  return sql<number>`(CASE ${product} ${sql.join(ranks, sql` `)} END)`;
};

/**
 * The products whose purchase granted a tier ranked above `tier` — what a
 * wedding lowered to `tier` no longer holds. Lowering a wedding marks its paid
 * purchases of these `refunded`.
 */
export function productsAbove(tier: Tier): string[] {
  return TIER_PRODUCTS.filter((product) => {
    const granted = tierForProduct(product);
    return granted !== null && !tierAtLeast(tier, granted);
  });
}

/**
 * How long a purchase row may sit with no Stripe session before another request
 * is allowed to close it.
 *
 * The window exists because a row is session-less for one Stripe round trip —
 * up to `STRIPE_CALL_TIMEOUT`, ten seconds — and closing another request's
 * in-flight row inside that window is a race: the first request then writes its
 * session id onto a closed row and hands the organiser a payment page whose
 * payment settles into a `failed` purchase. Nothing else in this repository
 * closes a row it does not own, and this is the condition under which it is
 * safe to.
 */
export const STALE_PENDING_MS = 60_000;

const CHECKOUT_SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000;

interface StartPurchaseInput {
  weddingId: string;
  tier: PaidTier;
  actorProfileId: string;
  successUrlFor: (purchaseId: string) => string;
  cancelUrl: string;
}

export interface StartPurchaseResult {
  purchaseId: string;
  url: string;
  /** True when this handed back a payment page that already existed. */
  reused: boolean;
}

type StartError = UpgradeConflict | UpgradeUnavailable | UpgradeWriteError | UpgradeProviderError;

interface SettleInput {
  purchaseId: string;
  checkoutSessionId: string;
  paid: boolean;
  paidAmountMinor: number | null;
  paidCurrency: string | null;
  paymentIntentId: string | null;
  deferNotice?:
    | ((notice: Effect.Effect<void, never, DbService>) => Effect.Effect<void>)
    | undefined;
}

type SettleOutcome =
  | "granted"
  | "replayed"
  | "unpaid"
  | "unknown"
  | "refunded"
  | "auto_refunded"
  | "refund_failed"
  | "refunding";

interface PurchaseRef {
  id: string;
  weddingId: string;
  tier: PaidTier | null;
  label: PaidTier | "unmapped";
  paymentIntentId: string | null;
  fromTier: "ivory" | "gold" | null;
}

interface UpgradeServiceDeps {
  stripe: StripeClient;
  catalogue: UpgradeCatalogue;
  /** Injected so the staleness window is testable without waiting. */
  now?: () => number;
  newId?: (prefix: string) => string;
  /**
   * Emails the wedding's owners that a payment was refunded, once Stripe has
   * accepted the refund, and says what became of the mail. Absent where cire
   * cannot send owner mail.
   */
  notifyRefund?:
    | ((refund: RefundNotice) => Effect.Effect<RefundNoticeResult, never, DbService>)
    | undefined;
}

/**
 * What became of a refund notice: it went, nobody was mailed, or a send was
 * asked for and nothing says whether it went.
 */
export type RefundNoticeResult = "sent" | "not_sent" | "unknown";

/** What the owners are told about a refund cire made. */
export interface RefundNotice {
  weddingId: string;
  /** The tier the payment was for; `null` for a legacy product. */
  tier: PaidTier | null;
  amountMinor: number | null;
  currency: string | null;
}

export function createUpgradeService(deps: UpgradeServiceDeps) {
  const now = deps.now ?? (() => Date.now());
  const newId = deps.newId ?? ((prefix: string) => `${prefix}_${crypto.randomUUID()}`);

  // DEFER: the opening read includes legacy per-module pages until englishstreetventures/osn#1315 lands.
  const openingRead = (db: Db, weddingId: string) =>
    dbQuery(() =>
      db
        .select({
          tier: weddings.tier,
          id: weddingUpgradePurchases.id,
          status: weddingUpgradePurchases.status,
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
            or(
              eq(weddingUpgradePurchases.status, "pending"),
              and(
                eq(weddingUpgradePurchases.status, "expired"),
                // oxlint-disable-next-line house/no-unbounded-in-array -- PAID_TIERS is a two-member tuple in ./tiers
                notInArray(weddingUpgradePurchases.entitlement, [...PAID_TIERS]),
                isNotNull(weddingUpgradePurchases.checkoutSessionId),
                gt(
                  weddingUpgradePurchases.createdAt,
                  new Date(now() - CHECKOUT_SESSION_LIFETIME_MS),
                ),
              ),
            ),
          ),
        )
        .where(eq(weddings.id, weddingId))
        .all(),
    ).pipe(
      Effect.map((rows) => {
        const pendingRow = rows.find((r) => r.status === "pending");
        return {
          tier: normaliseTier(rows[0]?.tier),
          pending:
            pendingRow &&
            pendingRow.id !== null &&
            pendingRow.product !== null &&
            pendingRow.createdAt !== null
              ? {
                  id: pendingRow.id,
                  product: pendingRow.product,
                  fromTier: pendingRow.fromTier,
                  sessionId: pendingRow.sessionId,
                  createdAt: pendingRow.createdAt,
                }
              : null,
          legacyPages: rows.flatMap((r) =>
            r.status === "expired" && r.id !== null && r.sessionId !== null
              ? [{ id: r.id, sessionId: r.sessionId }]
              : [],
          ),
        };
      }),
    );

  const probeSession = (
    purchaseId: string,
    sessionId: string,
    options: { withPayment?: boolean } = {},
  ) =>
    deps.stripe.retrievePlatformCheckoutSession(sessionId, options).pipe(
      Effect.catch((e: StripeError) =>
        Effect.logError("upgrade session probe failed", {
          purchaseId,
          reason: e.reason,
          status: e.status,
          code: e.code,
        }).pipe(Effect.as({ status: "unknown" as const })),
      ),
    );

  const expireAtStripe = (purchaseId: string, sessionId: string) =>
    deps.stripe.expirePlatformCheckoutSession(sessionId).pipe(
      Effect.as(true),
      Effect.catch((e: StripeError) =>
        Effect.logError("upgrade session expire failed", {
          purchaseId,
          reason: e.reason,
          status: e.status,
          code: e.code,
        }).pipe(Effect.as(false)),
      ),
    );

  const closePending = (
    db: Db,
    purchaseId: string,
    expect: { sessionId: string } | { sessionId: null },
    status: "expired" | "failed",
  ) =>
    dbQuery(() =>
      db
        .update(weddingUpgradePurchases)
        .set({ status, updatedAt: new Date(now()) })
        .where(
          and(
            eq(weddingUpgradePurchases.id, purchaseId),
            PLATFORM_PURCHASE,
            eq(weddingUpgradePurchases.status, "pending"),
            expect.sessionId === null
              ? isNull(weddingUpgradePurchases.checkoutSessionId)
              : eq(weddingUpgradePurchases.checkoutSessionId, expect.sessionId),
          ),
        )
        .run(),
    );

  const paymentIntentOr = (paymentIntentId: string | null): SQL =>
    sql`coalesce(${paymentIntentId}, ${weddingUpgradePurchases.paymentIntentId})`;

  const arrived = (input: SettleInput) => ({
    amountMinor: input.paidAmountMinor,
    currency: input.paidCurrency?.toUpperCase() ?? null,
    paymentIntentId: paymentIntentOr(input.paymentIntentId),
  });

  const statusReadBack = (db: Db, purchaseId: string) =>
    db
      .select({ status: weddingUpgradePurchases.status })
      .from(weddingUpgradePurchases)
      .where(eq(weddingUpgradePurchases.id, purchaseId));

  const leaveRefunding = (
    db: Db,
    purchaseId: string,
    set: { status: "auto_refunded" | "refunded" | "refund_failed"; refundId?: string },
  ) =>
    Effect.gen(function* () {
      const at = new Date(now());
      const accepted = set.status === "auto_refunded";
      const results = yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .update(platformRefunds)
            .set({ ...set, updatedAt: at })
            .where(
              and(
                eq(platformRefunds.purchaseId, purchaseId),
                PLATFORM_REFUND,
                accepted
                  ? or(
                      eq(platformRefunds.status, "refunding"),
                      and(
                        eq(platformRefunds.status, "refund_failed"),
                        isNull(platformRefunds.refundId),
                      ),
                    )
                  : eq(platformRefunds.status, "refunding"),
              ),
            )
            .returning({ id: platformRefunds.id }),
          db
            .update(weddingUpgradePurchases)
            .set({ ...set, updatedAt: at })
            .where(
              and(
                eq(weddingUpgradePurchases.id, purchaseId),
                PLATFORM_PURCHASE,
                accepted
                  ? or(
                      eq(weddingUpgradePurchases.status, "refunding"),
                      and(
                        eq(weddingUpgradePurchases.status, "refund_failed"),
                        isNull(weddingUpgradePurchases.refundId),
                      ),
                    )
                  : eq(weddingUpgradePurchases.status, "refunding"),
                recordHolds(purchaseId, set.status, set.refundId),
              ),
            ),
        ]),
      );
      return !changedNone(results[0]);
    });

  const recordHolds = (purchaseId: string, status: string, refundId?: string): SQL =>
    refundId === undefined
      ? sql`EXISTS (SELECT 1 FROM ${platformRefunds} WHERE ${platformRefunds.purchaseId} = ${purchaseId} AND ${platformRefunds.status} = ${status})`
      : sql`EXISTS (SELECT 1 FROM ${platformRefunds} WHERE ${platformRefunds.purchaseId} = ${purchaseId} AND ${platformRefunds.status} = ${status} AND ${platformRefunds.refundId} = ${refundId})`;

  const notifyOwners = (db: Db, purchaseId: string) =>
    Effect.gen(function* () {
      if (deps.notifyRefund === undefined) return;
      const rows = yield* dbQuery(() =>
        db
          .select({
            weddingId: weddingUpgradePurchases.weddingId,
            product: platformRefunds.entitlement,
            amountMinor: platformRefunds.amountMinor,
            currency: platformRefunds.currency,
          })
          .from(platformRefunds)
          .innerJoin(
            weddingUpgradePurchases,
            eq(weddingUpgradePurchases.id, platformRefunds.purchaseId),
          )
          .where(eq(platformRefunds.purchaseId, purchaseId))
          .all(),
      );
      const row = rows[0];
      if (row === undefined) return;
      const sent = yield* deps
        .notifyRefund({
          weddingId: row.weddingId,
          tier: tierForProduct(row.product),
          amountMinor: row.amountMinor,
          currency: row.currency,
        })
        .pipe(Effect.timeout(NOTICE_TIMEOUT));
      if (sent !== "sent") return;
      yield* dbQuery(() =>
        db
          .update(platformRefunds)
          .set({ ownersNotifiedAt: new Date(now()) })
          .where(
            and(
              eq(platformRefunds.purchaseId, purchaseId),
              isNull(platformRefunds.ownersNotifiedAt),
            ),
          )
          .run(),
      );
    }).pipe(
      Effect.catchCause(() => Effect.logWarning("upgrade refund notice failed", { purchaseId })),
    );

  const refundPurchase = (
    db: Db,
    purchase: { id: string; label: PaidTier | "unmapped"; paymentIntentId: string | null },
    deferNotice?: SettleInput["deferNotice"],
  ): Effect.Effect<SettleOutcome, never, DbService> =>
    Effect.gen(function* () {
      const tell = (): Effect.Effect<void, never, DbService> =>
        deferNotice === undefined
          ? notifyOwners(db, purchase.id)
          : deferNotice(notifyOwners(db, purchase.id));
      const refused = (
        reason: string,
        fields: { status?: number | undefined; code?: string | undefined },
        final: boolean,
      ) =>
        Effect.gen(function* () {
          metricUpgradePurchaseSettled(purchase.label, "refund_failed");
          const handed = final
            ? yield* leaveRefunding(db, purchase.id, { status: "refund_failed" })
            : false;
          yield* Effect.logError("upgrade refund failed", {
            purchaseId: purchase.id,
            reason,
            ...fields,
            handedToAPerson: handed,
          });
          return "refund_failed" as const;
        });

      const unanswered = (reason: string) =>
        Effect.gen(function* () {
          metricUpgradePurchaseSettled(purchase.label, "refund_failed");
          yield* Effect.logError("upgrade refund failed", {
            purchaseId: purchase.id,
            reason,
            handedToAPerson: false,
          });
          return "refunding" as const;
        });

      if (purchase.paymentIntentId === null) return yield* refused("no payment intent", {}, true);
      const paymentIntentId = purchase.paymentIntentId;

      const attempt = yield* Effect.result(
        deps.stripe.createPlatformRefund({
          paymentIntentId,
          metadata: { purchaseId: purchase.id },
          idempotencyKey: `cire-upgrade-refund-${purchase.id}`,
        }),
      );

      if (attempt._tag === "Success") {
        const moved = yield* leaveRefunding(db, purchase.id, {
          status: "auto_refunded",
          refundId: attempt.success.id,
        });
        metricUpgradePurchaseSettled(purchase.label, moved ? "auto_refunded" : "replayed");
        if (!moved) return "replayed" as const;
        yield* tell();
        return "auto_refunded" as const;
      }

      const error = attempt.failure;
      const fields = { status: error.status, code: error.code };
      if (error.code === "charge_already_refunded") {
        const own = yield* Effect.result(
          deps.stripe.findPlatformRefund(paymentIntentId, purchase.id),
        );
        if (own._tag === "Failure") return yield* unanswered(own.failure.reason);
        const moved =
          own.success !== null
            ? yield* leaveRefunding(db, purchase.id, {
                status: "auto_refunded",
                refundId: own.success.id,
              })
            : yield* leaveRefunding(db, purchase.id, { status: "refunded" });
        const outcome = !moved ? "replayed" : own.success !== null ? "auto_refunded" : "refunded";
        metricUpgradePurchaseSettled(purchase.label, outcome);
        if (outcome === "auto_refunded") yield* tell();
        return outcome;
      }
      if (error.status === 409 && error.code?.startsWith("idempotency") === true) {
        yield* Effect.logWarning("upgrade refund in progress elsewhere", {
          purchaseId: purchase.id,
        });
        return "refunding" as const;
      }
      if (error.reason !== "rejected" && error.reason !== "unexpected refund payload") {
        return yield* unanswered(error.reason);
      }
      return yield* refused(error.reason, fields, error.code === "charge_disputed");
    }).pipe(Effect.withSpan("cire.upgrade.refund"));

  const settle = (input: SettleInput, depth = 0): Effect.Effect<SettleOutcome, never, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* dbQuery(() =>
        db
          .select({
            id: weddingUpgradePurchases.id,
            weddingId: weddingUpgradePurchases.weddingId,
            product: weddingUpgradePurchases.entitlement,
            status: weddingUpgradePurchases.status,
            sessionId: weddingUpgradePurchases.checkoutSessionId,
            paymentIntentId: weddingUpgradePurchases.paymentIntentId,
            fromTier: weddingUpgradePurchases.fromTier,
            weddingTier: weddings.tier,
            weddingGrantedBy: weddings.tierGrantedBy,
            weddingLive:
              sql<number>`(${weddings.id} IS NOT NULL AND ${weddings.deletedAt} IS NULL)`.mapWith(
                Number,
              ),
          })
          .from(weddingUpgradePurchases)
          .leftJoin(weddings, eq(weddings.id, weddingUpgradePurchases.weddingId))
          .where(and(eq(weddingUpgradePurchases.id, input.purchaseId), PLATFORM_PURCHASE))
          .all(),
      );
      const row = rows[0];
      if (row === undefined) {
        yield* Effect.logWarning("upgrade settle for an unknown purchase", {
          purchaseId: input.purchaseId,
        });
        return "unknown" as const;
      }

      if (row.sessionId !== input.checkoutSessionId) {
        yield* Effect.logError("upgrade settle for a session the purchase does not hold", {
          purchaseId: row.id,
          heldSessionId: row.sessionId,
          checkoutSessionId: input.checkoutSessionId,
        });
        return "unknown" as const;
      }

      const tier = tierForProduct(row.product);
      const purchase = {
        id: row.id,
        weddingId: row.weddingId,
        tier,
        label: tier ?? ("unmapped" as const),
        paymentIntentId: input.paymentIntentId ?? row.paymentIntentId,
        fromTier: row.fromTier,
      };

      if (!isOpen(row.status)) return yield* after(db, purchase, row.status, input, depth);

      if (!input.paid) {
        metricUpgradePurchaseSettled(purchase.label, "unpaid");
        return "unpaid" as const;
      }

      const reason = refundReason(row, tier);
      if (reason === null && tier !== null) return yield* grant(db, purchase, tier, input, depth);

      yield* Effect.logError("upgrade settle refunding a payment it cannot grant", {
        purchaseId: row.id,
        reason,
      });
      const claimed = yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .update(weddingUpgradePurchases)
            .set({ status: "refunding", ...arrived(input), updatedAt: new Date(now()) })
            .where(
              and(
                eq(weddingUpgradePurchases.id, row.id),
                PLATFORM_PURCHASE,
                // oxlint-disable-next-line house/no-unbounded-in-array -- OPEN_STATUSES is a four-member constant
                inArray(weddingUpgradePurchases.status, [...OPEN_STATUSES]),
                eq(weddingUpgradePurchases.checkoutSessionId, input.checkoutSessionId),
                tier === null ? undefined : not(grantable(purchase, tier)),
              ),
            ),
          db
            .insert(platformRefunds)
            .select(
              db
                .select({
                  id: bound(newId("rfd"), platformRefunds.id),
                  purchaseId: weddingUpgradePurchases.id,
                  entitlement: weddingUpgradePurchases.entitlement,
                  paymentIntentId: weddingUpgradePurchases.paymentIntentId,
                  amountMinor: weddingUpgradePurchases.amountMinor,
                  currency: weddingUpgradePurchases.currency,
                  reason: bound(reason ?? "no_tier", platformRefunds.reason),
                  status: bound("refunding", platformRefunds.status),
                  refundId: bound(null, platformRefunds.refundId),
                  ownersNotifiedAt: bound(null, platformRefunds.ownersNotifiedAt),
                  createdAt: bound(new Date(now()), platformRefunds.createdAt),
                  updatedAt: bound(new Date(now()), platformRefunds.updatedAt),
                  paymentHolder: weddingUpgradePurchases.paymentHolder,
                })
                .from(weddingUpgradePurchases)
                .where(
                  and(
                    eq(weddingUpgradePurchases.id, row.id),
                    eq(weddingUpgradePurchases.status, "refunding"),
                  ),
                ),
            )
            .onConflictDoNothing(),
          statusReadBack(db, row.id),
        ]),
      );
      return yield* after(db, purchase, readBack(claimed[2]), input, depth);
    });

  const grant = (
    db: Db,
    purchase: PurchaseRef,
    tier: PaidTier,
    input: SettleInput,
    depth: number,
  ): Effect.Effect<SettleOutcome, never, DbService> =>
    Effect.gen(function* () {
      const currency = input.paidCurrency?.toUpperCase() ?? null;
      const results = yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .update(weddingUpgradePurchases)
            .set({ status: "succeeded", ...arrived(input), updatedAt: new Date(now()) })
            .where(
              and(
                eq(weddingUpgradePurchases.id, purchase.id),
                PLATFORM_PURCHASE,
                // oxlint-disable-next-line house/no-unbounded-in-array -- OPEN_STATUSES is a four-member constant
                inArray(weddingUpgradePurchases.status, [...OPEN_STATUSES]),
                eq(weddingUpgradePurchases.checkoutSessionId, input.checkoutSessionId),
                grantable(purchase, tier),
              ),
            )
            .returning({ id: weddingUpgradePurchases.id }),
          tierService.tierGrantStatement(
            db,
            purchase.weddingId,
            tier,
            {
              source: "purchase",
              grantedBy: `stripe:${purchase.id}`,
            },
            and(purchaseReads(purchase.id, "succeeded"), fromTierHeld(purchase.fromTier)),
          ),
          db
            .insert(platformSales)
            .select(
              db
                .select({
                  id: bound(newId("sal"), platformSales.id),
                  purchaseId: weddingUpgradePurchases.id,
                  entitlement: weddingUpgradePurchases.entitlement,
                  amountMinor: bound(input.paidAmountMinor ?? 0, platformSales.amountMinor),
                  currency: bound(currency ?? "", platformSales.currency),
                  settledAt: bound(new Date(now()), platformSales.settledAt),
                })
                .from(weddingUpgradePurchases)
                .where(
                  and(
                    eq(weddingUpgradePurchases.id, purchase.id),
                    eq(weddingUpgradePurchases.status, "succeeded"),
                  ),
                ),
            )
            .onConflictDoNothing(),
          statusReadBack(db, purchase.id),
        ]),
      );
      const status = readBack(results[3]);
      if (status === "succeeded") {
        const outcome = changedNone(results[0]) ? "replayed" : "granted";
        metricUpgradePurchaseSettled(tier, outcome);
        return outcome;
      }
      return yield* after(db, purchase, status, input, depth);
    });

  const after = (
    db: Db,
    purchase: PurchaseRef,
    status: string | undefined,
    input: SettleInput,
    depth: number,
  ): Effect.Effect<SettleOutcome, never, DbService> =>
    Effect.gen(function* () {
      if (status !== undefined && isOpen(status)) {
        if (depth === 0) return yield* settle(input, 1);
        yield* Effect.logError("upgrade settle could not decide", {
          purchaseId: purchase.id,
          status,
        });
        return "unknown" as const;
      }
      switch (status) {
        case "succeeded":
          if (purchase.tier === null) return "replayed" as const;
          return yield* grant(db, purchase, purchase.tier, input, depth);
        case "refunding":
          return yield* refundPurchase(db, purchase, input.deferNotice);
        case "auto_refunded":
        case "refund_failed":
          metricUpgradePurchaseSettled(purchase.label, "replayed");
          return "replayed" as const;
        case "refunded":
          metricUpgradePurchaseSettled(purchase.label, "refunded");
          yield* Effect.logWarning("upgrade settle for a refunded purchase", {
            purchaseId: purchase.id,
          });
          return "refunded" as const;
        default:
          yield* Effect.logError("upgrade settle lost its purchase", {
            purchaseId: purchase.id,
            status: status ?? null,
          });
          return "unknown" as const;
      }
    });

  const failPurchase = (input: {
    purchaseId: string;
    checkoutSessionId: string;
    status: "failed" | "expired";
  }): Effect.Effect<"closed" | "ignored", never, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const changed = yield* dbQuery(() =>
        db
          .update(weddingUpgradePurchases)
          .set({ status: input.status, updatedAt: new Date(now()) })
          .where(
            and(
              eq(weddingUpgradePurchases.id, input.purchaseId),
              PLATFORM_PURCHASE,
              eq(weddingUpgradePurchases.status, "pending"),
              eq(weddingUpgradePurchases.checkoutSessionId, input.checkoutSessionId),
            ),
          )
          .returning({ product: weddingUpgradePurchases.entitlement })
          .all(),
      );
      if (changedNone(changed)) return "ignored" as const;
      const product = (changed as { product: string }[])[0]?.product;
      if (product !== undefined) {
        metricUpgradePurchaseSettled(
          tierForProduct(product) ?? "unmapped",
          input.status === "failed" ? "failed" : "expired",
        );
      }
      return "closed" as const;
    }).pipe(Effect.withSpan("cire.upgrade.failPurchase"));

  const reconcileRefund = (
    db: Db,
    refund: {
      purchaseId: string;
      product: string;
      paymentIntentId: string | null;
      createdAt: Date;
    },
  ): Effect.Effect<boolean, never, DbService> =>
    Effect.gen(function* () {
      const outcome = yield* refundPurchase(db, {
        id: refund.purchaseId,
        label: tierForProduct(refund.product) ?? "unmapped",
        paymentIntentId: refund.paymentIntentId,
      });
      if (outcome === "refunding") return false;
      if (outcome !== "refund_failed") return true;
      if (now() - refund.createdAt.getTime() < REFUND_GIVE_UP_MS) return false;
      const handed = yield* leaveRefunding(db, refund.purchaseId, { status: "refund_failed" });
      if (handed) {
        yield* Effect.logError("upgrade refund given up; a person must return the money", {
          purchaseId: refund.purchaseId,
        });
      }
      return true;
    });

  const reconcilePending = (
    db: Db,
    row: { id: string; sessionId: string | null },
  ): Effect.Effect<boolean, never, DbService> =>
    Effect.gen(function* () {
      if (row.sessionId === null) return false;
      const sessionId = row.sessionId;
      const probe = yield* probeSession(row.id, sessionId, { withPayment: true });
      if (probe.status === "expired") {
        if (probe.stripeStatus !== "expired") return false;
        yield* failPurchase({
          purchaseId: row.id,
          checkoutSessionId: sessionId,
          status: "expired",
        });
        return true;
      }
      if (probe.status !== "complete" || probe.payment === undefined) return false;
      const payment = probe.payment;
      if (payment.paid && payment.refunded) {
        yield* dbQuery(() =>
          db
            .update(weddingUpgradePurchases)
            .set({
              status: "refunded",
              paymentIntentId: paymentIntentOr(payment.paymentIntentId),
              updatedAt: new Date(now()),
            })
            .where(
              and(
                eq(weddingUpgradePurchases.id, row.id),
                PLATFORM_PURCHASE,
                eq(weddingUpgradePurchases.status, "pending"),
                eq(weddingUpgradePurchases.checkoutSessionId, sessionId),
              ),
            )
            .run(),
        );
        return true;
      }
      const outcome = yield* settle({
        purchaseId: row.id,
        checkoutSessionId: sessionId,
        paid: payment.paid,
        paidAmountMinor: payment.amountMinor,
        paidCurrency: payment.currency,
        paymentIntentId: payment.paymentIntentId,
      });
      return outcome !== "unpaid" && outcome !== "unknown";
    });

  return {
    startPurchase(
      input: StartPurchaseInput,
    ): Effect.Effect<StartPurchaseResult, StartError, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;

        const opening = yield* openingRead(db, input.weddingId);
        const from = opening.tier;
        const started = (result: Parameters<typeof metricUpgradeCheckoutStarted>[2]) =>
          metricUpgradeCheckoutStarted(input.tier, from, result);

        if (tierAtLeast(from, input.tier)) {
          started("already_held");
          return yield* Effect.fail(new UpgradeConflict({ reason: "already_held" }));
        }

        const quote = yield* deps.catalogue.quote(input.tier, from).pipe(
          Effect.tapError(() => Effect.sync(() => started("error"))),
          Effect.mapError((e) => new UpgradeProviderError({ reason: String(e) })),
        );
        if (quote === null) {
          started("unconfigured");
          return yield* Effect.fail(new UpgradeUnavailable({ tier: input.tier }));
        }

        // DEFER: legacy per-module pages are closed here first until englishstreetventures/osn#1315 lands.
        for (const legacy of opening.legacyPages) {
          const probe = yield* probeSession(legacy.id, legacy.sessionId);
          const closed =
            probe.status === "expired" ||
            (probe.status === "open" && (yield* expireAtStripe(legacy.id, legacy.sessionId)));
          if (!closed) {
            started("processing");
            return yield* Effect.fail(new UpgradeConflict({ reason: "processing" }));
          }
        }

        const existing = opening.pending;
        if (existing !== null) {
          const samePurchase = existing.product === input.tier && existing.fromTier === from;

          if (existing.sessionId !== null) {
            const probe = yield* probeSession(existing.id, existing.sessionId);

            if (probe.status === "complete" || probe.status === "unknown") {
              started("processing");
              return yield* Effect.fail(new UpgradeConflict({ reason: "processing" }));
            }
            if (probe.status === "open") {
              if (samePurchase) {
                started("reused");
                return { purchaseId: existing.id, url: probe.url, reused: true };
              }
              const expired = yield* expireAtStripe(existing.id, existing.sessionId);
              if (!expired) {
                started("processing");
                return yield* Effect.fail(new UpgradeConflict({ reason: "processing" }));
              }
            }
            yield* closePending(db, existing.id, { sessionId: existing.sessionId }, "expired");
          } else {
            const age = now() - existing.createdAt.getTime();
            if (age < STALE_PENDING_MS) {
              started("processing");
              return yield* Effect.fail(new UpgradeConflict({ reason: "processing" }));
            }
            yield* closePending(db, existing.id, { sessionId: null }, "failed");
          }
        }

        const fromTier = from === "gold" ? "gold" : "ivory";
        const purchaseId = newId("upg");
        const createdAt = new Date(now());
        yield* Effect.tryPromise({
          try: () =>
            Promise.resolve(
              db
                .insert(weddingUpgradePurchases)
                .values({
                  id: purchaseId,
                  weddingId: input.weddingId,
                  entitlement: input.tier,
                  fromTier,
                  priceId: quote.priceId,
                  priceAmountMinor: quote.amountMinor,
                  priceCurrency: quote.currency,
                  status: "pending",
                  createdByOsnProfileId: input.actorProfileId,
                  createdAt,
                  updatedAt: createdAt,
                })
                .run(),
            ),
          catch: (e) =>
            upgradeConflictReason(driverErrorText(e)) === "processing"
              ? new UpgradeConflict({ reason: "processing" })
              : new UpgradeWriteError({ op: "insert-purchase", reason: String(e) }),
        }).pipe(
          Effect.tapError((err) =>
            err._tag === "UpgradeConflict" ? Effect.sync(() => started("processing")) : Effect.void,
          ),
        );

        const session = yield* deps.stripe
          .createPlatformCheckoutSession({
            priceId: quote.priceId,
            successUrl: input.successUrlFor(purchaseId),
            cancelUrl: input.cancelUrl,
            clientReferenceId: purchaseId,
            metadata: { purchaseId },
            idempotencyKey: `cire-upgrade-${purchaseId}`,
          })
          .pipe(
            Effect.tapError(() =>
              closePending(db, purchaseId, { sessionId: null }, "failed").pipe(
                Effect.tap(() => Effect.sync(() => started("error"))),
              ),
            ),
            Effect.mapError((e) => new UpgradeProviderError({ reason: String(e) })),
          );

        const attached = yield* dbQuery(() =>
          db
            .update(weddingUpgradePurchases)
            .set({ checkoutSessionId: session.id, updatedAt: new Date(now()) })
            .where(
              and(
                eq(weddingUpgradePurchases.id, purchaseId),
                eq(weddingUpgradePurchases.status, "pending"),
                isNull(weddingUpgradePurchases.checkoutSessionId),
              ),
            )
            .returning({ id: weddingUpgradePurchases.id })
            .all(),
        );
        if (changedNone(attached)) {
          started("processing");
          return yield* Effect.fail(new UpgradeConflict({ reason: "processing" }));
        }

        started("ok");
        return { purchaseId, url: session.url, reused: false };
      }).pipe(Effect.withSpan("cire.upgrade.startPurchase"));
    },

    settlePurchase(input: SettleInput): Effect.Effect<SettleOutcome, never, DbService> {
      return settle(input).pipe(Effect.withSpan("cire.upgrade.settlePurchase"));
    },

    failPurchase,

    refundFailed(input: {
      purchaseId: string;
      refundId: string;
      paymentIntentId?: string | null;
    }): Effect.Effect<"recorded" | "ignored", never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const at = new Date(now());
        const results = yield* dbQuery(() =>
          commitBatchResults(db, [
            db
              .update(platformRefunds)
              .set({ status: "refund_failed", refundId: input.refundId, updatedAt: at })
              .where(
                and(
                  eq(platformRefunds.purchaseId, input.purchaseId),
                  PLATFORM_REFUND,
                  or(
                    and(
                      eq(platformRefunds.status, "auto_refunded"),
                      eq(platformRefunds.refundId, input.refundId),
                    ),
                    and(eq(platformRefunds.status, "refunding"), isNull(platformRefunds.refundId)),
                  ),
                ),
              )
              .returning({ product: platformRefunds.entitlement }),
            db
              .update(weddingUpgradePurchases)
              .set({ status: "refund_failed", refundId: input.refundId, updatedAt: at })
              .where(
                and(
                  eq(weddingUpgradePurchases.id, input.purchaseId),
                  PLATFORM_PURCHASE,
                  or(
                    and(
                      eq(weddingUpgradePurchases.status, "auto_refunded"),
                      eq(weddingUpgradePurchases.refundId, input.refundId),
                    ),
                    and(
                      eq(weddingUpgradePurchases.status, "refunding"),
                      isNull(weddingUpgradePurchases.refundId),
                    ),
                  ),
                  recordHolds(input.purchaseId, "refund_failed", input.refundId),
                ),
              ),
            db
              .select({ status: platformRefunds.status, refundId: platformRefunds.refundId })
              .from(platformRefunds)
              .where(eq(platformRefunds.purchaseId, input.purchaseId)),
          ]),
        );
        const product = (results[0] as { product: string }[])[0]?.product;
        if (product === undefined) {
          const record = (results[2] as { status: string; refundId: string | null }[])[0];
          if (record?.status !== "refund_failed" || record.refundId !== input.refundId) {
            metricUpgradePurchaseSettled("unmapped", "refund_failed");
            yield* Effect.logError("upgrade refund failed at the bank", {
              purchaseId: input.purchaseId,
              refundId: input.refundId,
              paymentIntentId: input.paymentIntentId ?? null,
              recordFound: record !== undefined,
            });
          }
          return "ignored" as const;
        }
        metricUpgradePurchaseSettled(tierForProduct(product) ?? "unmapped", "refund_failed");
        yield* Effect.logError("upgrade refund failed at the bank", {
          purchaseId: input.purchaseId,
          refundId: input.refundId,
          paymentIntentId: input.paymentIntentId ?? null,
        });
        return "recorded" as const;
      }).pipe(Effect.withSpan("cire.upgrade.refundFailed"));
    },

    reconcile(): Effect.Effect<{ read: number; failed: number }, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const refunds = yield* dbQuery(() =>
          db
            .select({
              purchaseId: platformRefunds.purchaseId,
              product: platformRefunds.entitlement,
              paymentIntentId: platformRefunds.paymentIntentId,
              createdAt: platformRefunds.createdAt,
              updatedAt: platformRefunds.updatedAt,
            })
            .from(platformRefunds)
            .where(and(eq(platformRefunds.status, "refunding"), PLATFORM_REFUND))
            .orderBy(asc(platformRefunds.updatedAt), asc(platformRefunds.purchaseId))
            .limit(RECONCILE_PER_RUN)
            .all(),
        );
        const stale = yield* dbQuery(() =>
          db
            .select({
              id: weddingUpgradePurchases.id,
              sessionId: weddingUpgradePurchases.checkoutSessionId,
              updatedAt: weddingUpgradePurchases.updatedAt,
            })
            .from(weddingUpgradePurchases)
            .where(
              and(
                eq(weddingUpgradePurchases.status, "pending"),
                PLATFORM_PURCHASE,
                isNotNull(weddingUpgradePurchases.checkoutSessionId),
                lte(
                  weddingUpgradePurchases.createdAt,
                  new Date(now() - CHECKOUT_SESSION_LIFETIME_MS),
                ),
              ),
            )
            .orderBy(asc(weddingUpgradePurchases.updatedAt), asc(weddingUpgradePurchases.id))
            .limit(RECONCILE_PER_RUN)
            .all(),
        );
        const queue = [
          ...refunds.map((refund) => ({ kind: "refund" as const, id: refund.purchaseId, refund })),
          ...stale.map((row) => ({ kind: "pending" as const, id: row.id, row })),
        ]
          .toSorted(
            (x, y) =>
              (x.kind === "refund" ? x.refund.updatedAt : x.row.updatedAt).getTime() -
                (y.kind === "refund" ? y.refund.updatedAt : y.row.updatedAt).getTime() ||
              x.id.localeCompare(y.id),
          )
          .slice(0, RECONCILE_PER_RUN);

        const step = (purchaseId: string, work: Effect.Effect<boolean, never, DbService>) =>
          work.pipe(
            Effect.catchDefect((cause) =>
              Effect.logError("upgrade reconcile step failed", {
                purchaseId,
                cause: String(cause),
              }).pipe(Effect.as(false)),
            ),
          );

        let failed = 0;
        for (const item of queue) {
          const done = yield* step(
            item.id,
            item.kind === "refund"
              ? reconcileRefund(db, item.refund)
              : reconcilePending(db, item.row),
          );
          if (done) continue;
          failed += 1;
          yield* dbQuery(() =>
            item.kind === "refund"
              ? db
                  .update(platformRefunds)
                  .set({ updatedAt: new Date(now()) })
                  .where(
                    and(
                      eq(platformRefunds.purchaseId, item.id),
                      PLATFORM_REFUND,
                      eq(platformRefunds.status, "refunding"),
                    ),
                  )
                  .run()
              : db
                  .update(weddingUpgradePurchases)
                  .set({ updatedAt: new Date(now()) })
                  .where(
                    and(
                      eq(weddingUpgradePurchases.id, item.id),
                      PLATFORM_PURCHASE,
                      eq(weddingUpgradePurchases.status, "pending"),
                    ),
                  )
                  .run(),
          );
        }
        return { read: queue.length, failed };
      }).pipe(Effect.withSpan("cire.upgrade.reconcile"));
    },

    purchaseStatus(
      weddingId: string,
      purchaseId: string,
    ): Effect.Effect<{ status: string; tier: PaidTier | null } | null, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const rows = yield* dbQuery(() =>
          db
            .select({
              status: weddingUpgradePurchases.status,
              product: weddingUpgradePurchases.entitlement,
            })
            .from(weddingUpgradePurchases)
            .where(
              and(
                eq(weddingUpgradePurchases.id, purchaseId),
                eq(weddingUpgradePurchases.weddingId, weddingId),
              ),
            )
            .all(),
        );
        const row = rows[0];
        return row ? { status: row.status, tier: tierForProduct(row.product) } : null;
      }).pipe(Effect.withSpan("cire.upgrade.purchaseStatus"));
    },
  };
}

function changedNone(result: unknown): boolean {
  return !Array.isArray(result) || result.length === 0;
}

export type UpgradeService = ReturnType<typeof createUpgradeService>;
