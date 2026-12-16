import { platformRefunds, platformSales, weddingUpgradePurchases, weddings } from "@cire/db";
import { and, eq, inArray, isNull, ne, not, type SQL, sql } from "drizzle-orm";
import { Effect } from "effect";

import { bound, commitBatchResults, type Db, DbService, dbQuery } from "../db";
import { metricUpgradePurchaseSettled } from "../metrics";
import type { PurchaseClient, PurchaseRefused, PurchaseView } from "./billing";
import { type PaidTier, tierService } from "./tiers";
import {
  fromTierHeld,
  grantable,
  isOpen,
  NOTICE_TIMEOUT,
  OPEN_STATUSES,
  purchaseReads,
  type RefundNotice,
  refundReason,
  type RefundReason,
  tierForProduct,
} from "./upgrades";

/** What a settle asks of whoever ran it: nothing more, or the same reference again later. */
export type SettleAnswer = "done" | "retry";

/** What {@link createPurchaseSettler} settles with. */
export interface PurchaseSettlerDeps {
  readonly purchases: PurchaseClient;
  /** Emails the wedding's owners that a payment was refunded, and says whether it sent. Absent where cire sends no owner mail. */
  readonly notifyRefund?:
    | ((refund: RefundNotice) => Effect.Effect<boolean, never, DbService>)
    | undefined;
  readonly now?: () => number;
  readonly newId?: (prefix: string) => string;
}

/** Settles upgrades whose payment the billing Worker holds. */
export interface PurchaseSettler {
  /**
   * Brings cire's records for one `upg_` reference into line with the billing
   * Worker's, and tells the Worker what cire recorded. Safe to run twice, or
   * at once from two places. Never fails: what another try may finish answers
   * `retry`.
   */
  settle(reference: string): Effect.Effect<SettleAnswer, never, DbService>;
}

const MAX_ROUNDS = 3;

const WORKER_PURCHASE = eq(weddingUpgradePurchases.paymentHolder, "billing_worker");

const WORKER_REFUND = eq(platformRefunds.paymentHolder, "billing_worker");

const SOLD: ReadonlyMap<string, { tier: PaidTier; from: "ivory" | "gold" | null }> = new Map([
  ["wedding_gold", { tier: "gold", from: null }],
  ["wedding_crimson", { tier: "crimson", from: "ivory" }],
  ["wedding_crimson_from_gold", { tier: "crimson", from: "gold" }],
]);

type PurchaseRowStatus = (typeof weddingUpgradePurchases.$inferSelect)["status"];
type RefundStatus = (typeof platformRefunds.$inferSelect)["status"];

const REFUND_LANDED_FROM = ["refunding", "refund_failed", "refunded"] as const;
const REFUND_FAILED_FROM = ["refunding", "auto_refunded"] as const;

interface PurchaseRow {
  readonly id: string;
  readonly weddingId: string;
  readonly product: string;
  readonly status: PurchaseRowStatus;
  readonly fromTier: "ivory" | "gold" | null;
  readonly held: boolean;
  readonly weddingTier: string | null;
  readonly weddingGrantedBy: string | null;
  readonly weddingLive: number | null;
}

interface Records {
  readonly row: PurchaseRow | null;
  readonly sold: boolean;
  readonly refund: {
    readonly status: RefundStatus;
    readonly held: boolean;
    readonly ownersNotified: boolean;
  } | null;
}

type Step =
  | { readonly kind: "wait" }
  | { readonly kind: "settled" }
  | { readonly kind: "unknown"; readonly line: string; readonly acknowledge: boolean }
  | { readonly kind: "not_held" }
  | { readonly kind: "expire"; readonly row: PurchaseRow }
  | { readonly kind: "grant"; readonly row: PurchaseRow; readonly tier: PaidTier }
  | {
      readonly kind: "claim";
      readonly row: PurchaseRow | null;
      readonly tier: PaidTier;
      readonly reason: RefundReason;
    }
  | {
      readonly kind: "move_refund";
      readonly from: readonly RefundStatus[];
      readonly to: RefundStatus;
    }
  | { readonly kind: "refund_by_person" }
  | { readonly kind: "complete" }
  | { readonly kind: "refund" }
  | { readonly kind: "acknowledge" };

const CANNOT_PLACE = "upgrade settle found records it cannot place";

const unplaced = (view: PurchaseView): Step => ({
  kind: "unknown",
  line: CANNOT_PLACE,
  acknowledge: view.status !== "paid" && view.status !== "expired",
});

const paidStep = (view: PurchaseView, { row, sold, refund }: Records): Step => {
  if (sold) return { kind: "complete" };
  if (refund?.status === "refunding") return { kind: "refund" };
  if (refund?.status === "refund_failed") {
    return { kind: "move_refund", from: ["refund_failed"], to: "refunding" };
  }
  const product = SOLD.get(view.productId);
  if (refund !== null || product === undefined || !view.amountTotal) return unplaced(view);
  if (row === null) {
    return { kind: "claim", row, tier: product.tier, reason: "wedding_not_live" };
  }
  const bought =
    tierForProduct(row.product) === product.tier &&
    (product.from === null || product.from === row.fromTier);
  if (!bought || !isOpen(row.status)) return unplaced(view);
  const reason = refundReason(row, product.tier);
  return reason === null
    ? { kind: "grant", row, tier: product.tier }
    : { kind: "claim", row, tier: product.tier, reason };
};

const stepFor = (view: PurchaseView, records: Records): Step => {
  const { row, sold, refund } = records;
  if (view.status === "open" || view.status === "refunding") return { kind: "wait" };
  if (view.status === "completed") {
    return sold
      ? { kind: "settled" }
      : {
          kind: "unknown",
          line: "upgrade settle for a completed purchase with no sale",
          acknowledge: false,
        };
  }
  if (row?.held === false || refund?.held === false) return unplaced(view);
  switch (view.status) {
    case "expired":
      if (row === null) return { kind: "not_held" };
      if (row.status === "expired") return { kind: "settled" };
      return isOpen(row.status) ? { kind: "expire", row } : unplaced(view);
    case "paid":
      return paidStep(view, records);
    case "refunded":
      if (refund === null) return unplaced(view);
      return refund.status === "auto_refunded"
        ? { kind: "acknowledge" }
        : { kind: "move_refund", from: REFUND_LANDED_FROM, to: "auto_refunded" };
    case "refund_failed":
      if (refund === null || refund.status === "refunded") return unplaced(view);
      return refund.status === "refund_failed"
        ? { kind: "acknowledge" }
        : { kind: "move_refund", from: REFUND_FAILED_FROM, to: "refund_failed" };
    case "refunded_by_person":
      return (row === null || row.status === "refunded") &&
        (refund === null || refund.status === "refunded")
        ? { kind: "acknowledge" }
        : { kind: "refund_by_person" };
  }
};

const wrote = (result: unknown): boolean => Array.isArray(result) && result.length > 0;

/** The settle for upgrades the billing Worker sold, by the table in `wiki/cire/cire-upgrades.md`. */
export function createPurchaseSettler(deps: PurchaseSettlerDeps): PurchaseSettler {
  const now = deps.now ?? (() => Date.now());
  const newId = deps.newId ?? ((prefix: string) => `${prefix}_${crypto.randomUUID()}`);

  const read = (db: Db, reference: string): Effect.Effect<Records> =>
    dbQuery(() =>
      db
        .select({
          id: weddingUpgradePurchases.id,
          weddingId: weddingUpgradePurchases.weddingId,
          product: weddingUpgradePurchases.entitlement,
          status: weddingUpgradePurchases.status,
          fromTier: weddingUpgradePurchases.fromTier,
          rowHolder: weddingUpgradePurchases.paymentHolder,
          weddingTier: weddings.tier,
          weddingGrantedBy: weddings.tierGrantedBy,
          weddingLive:
            sql<number>`(${weddings.id} IS NOT NULL AND ${weddings.deletedAt} IS NULL)`.mapWith(
              Number,
            ),
          saleId: platformSales.id,
          refundStatus: platformRefunds.status,
          refundHolder: platformRefunds.paymentHolder,
          ownersNotifiedAt: platformRefunds.ownersNotifiedAt,
        })
        .from(sql`(select 1)`)
        .leftJoin(weddingUpgradePurchases, eq(weddingUpgradePurchases.id, reference))
        .leftJoin(weddings, eq(weddings.id, weddingUpgradePurchases.weddingId))
        .leftJoin(platformSales, eq(platformSales.purchaseId, reference))
        .leftJoin(platformRefunds, eq(platformRefunds.purchaseId, reference))
        .all(),
    ).pipe(
      Effect.map((rows) => {
        const found = rows[0]!;
        return {
          row:
            found.id === null
              ? null
              : ({ ...found, held: found.rowHolder === "billing_worker" } as PurchaseRow),
          sold: found.saleId !== null,
          refund:
            found.refundStatus === null
              ? null
              : {
                  status: found.refundStatus,
                  held: found.refundHolder === "billing_worker",
                  ownersNotified: found.ownersNotifiedAt !== null,
                },
        };
      }),
    );

  const grant = (db: Db, view: PurchaseView, row: PurchaseRow, tier: PaidTier) => {
    const at = new Date(now());
    return [
      db
        .update(weddingUpgradePurchases)
        .set({
          status: "succeeded",
          amountMinor: view.amountTotal,
          currency: view.currency,
          updatedAt: at,
        })
        .where(
          and(
            eq(weddingUpgradePurchases.id, row.id),
            WORKER_PURCHASE,
            // oxlint-disable-next-line house/no-unbounded-in-array -- OPEN_STATUSES is a four-member constant
            inArray(weddingUpgradePurchases.status, [...OPEN_STATUSES]),
            grantable(row, tier),
          ),
        )
        .returning({ id: weddingUpgradePurchases.id }),
      tierService.tierGrantStatement(
        db,
        row.weddingId,
        tier,
        { source: "purchase", grantedBy: `stripe:${row.id}` },
        and(purchaseReads(row.id, "succeeded"), fromTierHeld(row.fromTier)),
      ),
      db
        .insert(platformSales)
        .select(
          db
            .select({
              id: bound(newId("sal"), platformSales.id),
              purchaseId: weddingUpgradePurchases.id,
              entitlement: weddingUpgradePurchases.entitlement,
              amountMinor: bound(view.amountTotal, platformSales.amountMinor),
              currency: bound(view.currency, platformSales.currency),
              settledAt: bound(at, platformSales.settledAt),
            })
            .from(weddingUpgradePurchases)
            .where(
              and(
                eq(weddingUpgradePurchases.id, row.id),
                eq(weddingUpgradePurchases.status, "succeeded"),
              ),
            ),
        )
        .onConflictDoNothing(),
    ];
  };

  const refundRecord = (
    db: Db,
    view: PurchaseView,
    tier: PaidTier,
    reason: RefundReason,
    when: SQL,
  ) => {
    const at = new Date(now());
    return db
      .insert(platformRefunds)
      .select(
        db
          .select({
            id: bound(newId("rfd"), platformRefunds.id),
            purchaseId: bound(view.reference, platformRefunds.purchaseId),
            entitlement: bound(tier, platformRefunds.entitlement),
            paymentIntentId: bound(null, platformRefunds.paymentIntentId),
            amountMinor: bound(view.amountTotal, platformRefunds.amountMinor),
            currency: bound(view.currency, platformRefunds.currency),
            reason: bound(reason, platformRefunds.reason),
            status: bound("refunding", platformRefunds.status),
            refundId: bound(null, platformRefunds.refundId),
            ownersNotifiedAt: bound(null, platformRefunds.ownersNotifiedAt),
            createdAt: bound(at, platformRefunds.createdAt),
            updatedAt: bound(at, platformRefunds.updatedAt),
            paymentHolder: bound("billing_worker", platformRefunds.paymentHolder),
          })
          .from(sql`(select 1)`)
          .where(when),
      )
      .onConflictDoNothing();
  };

  const claim = (
    db: Db,
    view: PurchaseView,
    row: PurchaseRow | null,
    tier: PaidTier,
    reason: RefundReason,
  ) => {
    if (row === null) {
      return [
        refundRecord(
          db,
          view,
          tier,
          reason,
          sql`NOT EXISTS (SELECT 1 FROM ${weddingUpgradePurchases} WHERE ${weddingUpgradePurchases.id} = ${view.reference}) AND NOT EXISTS (SELECT 1 FROM ${platformSales} WHERE ${platformSales.purchaseId} = ${view.reference})`,
        ),
      ];
    }
    return [
      db
        .update(weddingUpgradePurchases)
        .set({
          status: "refunding",
          amountMinor: view.amountTotal,
          currency: view.currency,
          updatedAt: new Date(now()),
        })
        .where(
          and(
            eq(weddingUpgradePurchases.id, row.id),
            WORKER_PURCHASE,
            // oxlint-disable-next-line house/no-unbounded-in-array -- OPEN_STATUSES is a four-member constant
            inArray(weddingUpgradePurchases.status, [...OPEN_STATUSES]),
            not(grantable(row, tier)),
          ),
        ),
      refundRecord(db, view, tier, reason, purchaseReads(row.id, "refunding")),
    ];
  };

  const moveRefund = (
    db: Db,
    reference: string,
    from: readonly RefundStatus[],
    to: RefundStatus,
  ) => {
    const set = { status: to, updatedAt: new Date(now()) };
    return [
      db
        .update(platformRefunds)
        .set(set)
        .where(
          and(
            eq(platformRefunds.purchaseId, reference),
            WORKER_REFUND,
            // oxlint-disable-next-line house/no-unbounded-in-array -- at most three values: the refund statuses one move starts from
            inArray(platformRefunds.status, [...from]),
          ),
        )
        .returning({ id: platformRefunds.id }),
      db
        .update(weddingUpgradePurchases)
        .set(set)
        .where(
          and(
            eq(weddingUpgradePurchases.id, reference),
            WORKER_PURCHASE,
            // oxlint-disable-next-line house/no-unbounded-in-array -- at most three values: the refund statuses one move starts from
            inArray(weddingUpgradePurchases.status, [...from]),
          ),
        ),
    ];
  };

  const refundByPerson = (db: Db, reference: string) => {
    const set = { status: "refunded", updatedAt: new Date(now()) } as const;
    return [
      db
        .update(weddingUpgradePurchases)
        .set(set)
        .where(
          and(
            eq(weddingUpgradePurchases.id, reference),
            WORKER_PURCHASE,
            ne(weddingUpgradePurchases.status, "refunded"),
          ),
        )
        .returning({ id: weddingUpgradePurchases.id }),
      db
        .update(platformRefunds)
        .set(set)
        .where(
          and(
            eq(platformRefunds.purchaseId, reference),
            WORKER_REFUND,
            ne(platformRefunds.status, "refunded"),
          ),
        )
        .returning({ id: platformRefunds.id }),
    ];
  };

  const notifyOwners = (db: Db, reference: string, notice: RefundNotice) =>
    Effect.gen(function* () {
      if (deps.notifyRefund === undefined) return;
      const sent = yield* deps.notifyRefund(notice).pipe(Effect.timeout(NOTICE_TIMEOUT));
      if (!sent) return;
      yield* dbQuery(() =>
        db
          .update(platformRefunds)
          .set({ ownersNotifiedAt: new Date(now()) })
          .where(
            and(
              eq(platformRefunds.purchaseId, reference),
              isNull(platformRefunds.ownersNotifiedAt),
            ),
          )
          .run(),
      );
    }).pipe(
      Effect.catchCause(() =>
        Effect.logWarning("upgrade refund notice failed", { purchaseId: reference }),
      ),
    );

  const rounds = (reference: string): Effect.Effect<SettleAnswer, PurchaseRefused, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      let view = yield* deps.purchases.purchaseStatus(reference);
      let landed = false;
      let moved = false;
      let label: PaidTier | "unmapped" = "unmapped";

      for (let round = 1; round <= MAX_ROUNDS; round += 1) {
        const records = yield* read(db, reference);
        const { row, refund } = records;
        const step = stepFor(view, records);
        label = tierForProduct(row?.product ?? "") ?? SOLD.get(view.productId)?.tier ?? "unmapped";
        const count = (outcome: Parameters<typeof metricUpgradePurchaseSettled>[1]) =>
          metricUpgradePurchaseSettled(label, outcome);
        const acknowledge = deps.purchases.acknowledgePurchase(reference, view.status);

        switch (step.kind) {
          case "wait":
            return "done";
          case "settled":
            if (!moved) count("replayed");
            return "done";
          case "not_held":
            yield* Effect.logInfo("upgrade settle for an expired purchase cire does not hold", {
              purchaseId: reference,
            });
            return "done";
          case "unknown":
            count("unknown");
            yield* Effect.logError(step.line, {
              purchaseId: reference,
              purchaseStatus: view.status,
              product: view.productId,
              rowStatus: row?.status ?? null,
              refundStatus: refund?.status ?? null,
              sold: records.sold,
            });
            if (!step.acknowledge || (yield* acknowledge).acknowledged) return "done";
            view = yield* deps.purchases.purchaseStatus(reference);
            break;
          case "complete":
            if (!moved) count("replayed");
            yield* deps.purchases.completePurchase(reference);
            return "done";
          case "refund":
            yield* deps.purchases.refundPurchase(reference);
            return "done";
          case "acknowledge": {
            const answer = yield* acknowledge;
            if (!answer.acknowledged) {
              view = yield* deps.purchases.purchaseStatus(reference);
              break;
            }
            if (!moved) count("replayed");
            if (landed && row !== null && refund?.ownersNotified === false) {
              yield* notifyOwners(db, reference, {
                weddingId: row.weddingId,
                tier: tierForProduct(row.product),
                amountMinor: view.amountTotal,
                currency: view.currency,
              });
            }
            return "done";
          }
          case "expire": {
            const results = yield* dbQuery(() =>
              commitBatchResults(db, [
                db
                  .update(weddingUpgradePurchases)
                  .set({ status: "expired", updatedAt: new Date(now()) })
                  .where(
                    and(
                      eq(weddingUpgradePurchases.id, reference),
                      WORKER_PURCHASE,
                      // oxlint-disable-next-line house/no-unbounded-in-array -- OPEN_STATUSES is a four-member constant
                      inArray(weddingUpgradePurchases.status, [...OPEN_STATUSES]),
                      ne(weddingUpgradePurchases.status, "expired"),
                    ),
                  )
                  .returning({ id: weddingUpgradePurchases.id }),
              ]),
            );
            if (wrote(results[0])) {
              moved = true;
              count("expired");
            }
            break;
          }
          case "grant": {
            const results = yield* dbQuery(() =>
              commitBatchResults(db, grant(db, view, step.row, step.tier)),
            );
            if (wrote(results[0])) {
              moved = true;
              count("granted");
            }
            break;
          }
          case "claim":
            yield* Effect.logError("upgrade settle refunding a payment it cannot grant", {
              purchaseId: reference,
              reason: step.reason,
            });
            yield* dbQuery(() =>
              commitBatchResults(db, claim(db, view, step.row, step.tier, step.reason)),
            );
            break;
          case "move_refund": {
            const results = yield* dbQuery(() =>
              commitBatchResults(db, moveRefund(db, reference, step.from, step.to)),
            );
            if (!wrote(results[0]) || step.to === "refunding") break;
            moved = true;
            landed = step.to === "auto_refunded";
            count(landed ? "auto_refunded" : "refund_failed");
            if (!landed) {
              yield* Effect.logError("upgrade refund failed; a person must return the money", {
                purchaseId: reference,
              });
            }
            break;
          }
          case "refund_by_person": {
            const results = yield* dbQuery(() =>
              commitBatchResults(db, refundByPerson(db, reference)),
            );
            if (!results.some(wrote)) break;
            moved = true;
            count("refunded");
            if (wrote(results[0]) && records.sold) {
              yield* Effect.logError(
                "upgrade refunded by a person after its grant; the wedding may still hold the tier (grant-tier --lower)",
                { purchaseId: reference },
              );
            }
            break;
          }
        }
      }

      metricUpgradePurchaseSettled(label, "unknown");
      yield* Effect.logError("upgrade settle could not decide", {
        purchaseId: reference,
        purchaseStatus: view.status,
      });
      return "retry";
    });

  const refused = (reference: string, { method, reason }: PurchaseRefused) => {
    const fields = { purchaseId: reference, method, reason };
    switch (reason) {
      case "unavailable":
      case "purchases_off":
        return Effect.logWarning("upgrade settle could not reach the billing Worker", fields).pipe(
          Effect.as<SettleAnswer>("retry"),
        );
      case "purchase_state_refused":
        return Effect.logInfo("upgrade settle overtaken at the billing Worker", fields).pipe(
          Effect.as<SettleAnswer>("done"),
        );
      default:
        return Effect.logError("upgrade settle refused by the billing Worker", fields).pipe(
          Effect.as<SettleAnswer>("done"),
        );
    }
  };

  return {
    settle: (reference) =>
      rounds(reference).pipe(
        Effect.catchTag("PurchaseRefused", (error) => refused(reference, error)),
        Effect.catchDefect((cause) =>
          Effect.logError("upgrade settle failed", {
            purchaseId: reference,
            cause: String(cause),
          }).pipe(Effect.as<SettleAnswer>("retry")),
        ),
      ),
  };
}
