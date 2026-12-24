import { platformRefunds, platformSales, weddingUpgradePurchases, weddings } from "@cire/db";
import {
  and,
  type Column,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Effect } from "effect";

import { DbService, dbQuery } from "../db";
import {
  isTier,
  normaliseTier,
  type PaidTier,
  type Tier,
  TIERS,
  tierAtLeast,
  tierRankSql,
  tiersBelow,
} from "./tiers";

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

/**
 * Logs how many refunds wait for a person: each one handed to a person,
 * whoever holds the payment, and each refund Cire's own Stripe account still
 * holds open, which nothing in Cire can finish any more. Nothing else says so
 * once the refund's own error has scrolled away. The daily cron runs it on
 * every tier.
 */
export const reportRefundsWaiting: Effect.Effect<void, never, DbService> = Effect.gen(function* () {
  const db = yield* DbService;
  const waiting = yield* dbQuery(() =>
    db
      .select({ n: count() })
      .from(platformRefunds)
      .where(
        or(
          eq(platformRefunds.status, "refund_failed"),
          and(
            eq(platformRefunds.status, "refunding"),
            eq(platformRefunds.paymentHolder, "stripe_platform"),
          ),
        ),
      )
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
 * How long a purchase row with no payment page holds its wedding's delete
 * back. A row is written with its page, so one without a page is left from
 * Cire's own Stripe account; past this age nothing will attach one.
 */
export const STALE_PENDING_MS = 60_000;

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
