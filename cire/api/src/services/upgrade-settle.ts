import { platformRefunds, platformSales, weddingUpgradePurchases, weddings } from "@cire/db";
import { and, eq, isNull, not, type SQL, sql } from "drizzle-orm";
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
  purchaseReads,
  type RefundNotice,
  type RefundNoticeResult,
  refundReason,
  type RefundReason,
  tierForProduct,
} from "./upgrades";

/** What a settle asks of whoever ran it: nothing more, or the same reference again later. */
export type SettleAnswer = "done" | "retry";

type PurchaseRowStatus = (typeof weddingUpgradePurchases.$inferSelect)["status"];

/** One purchase row as a settle read it. */
export interface SettledRow {
  readonly status: PurchaseRowStatus;
  /** The tier the row sells, as `entitlement` holds it. */
  readonly product: string;
}

/** What a settle answers, and what it last saw of the purchase row. */
export interface SettleResult {
  readonly answer: SettleAnswer;
  /**
   * The row as the settle's last read found it, `null` when it found none.
   * Present only when that read's round wrote nothing, so the row still
   * stands as read; absent after a write, or when the settle ended before it
   * could vouch for a read.
   */
  readonly lastRead?: { readonly row: SettledRow | null };
}

/** What {@link createPurchaseSettler} settles with. */
export interface PurchaseSettlerDeps {
  readonly purchases: PurchaseClient;
  /** Emails the wedding's owners that a payment was refunded, and says what became of the mail. Absent where cire sends no owner mail. */
  readonly notifyRefund?:
    | ((refund: RefundNotice) => Effect.Effect<RefundNoticeResult, never, DbService>)
    | undefined;
  /**
   * Runs a read that must see every commit made before it, which a read
   * replica may not. Absent where the database has none.
   */
  readonly fromPrimary?: <A>(read: () => Promise<A>) => Promise<A>;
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
  settle(reference: string): Effect.Effect<SettleResult, never, DbService>;
}

const MAX_ROUNDS = 3;

const WORKER_PURCHASE = eq(weddingUpgradePurchases.paymentHolder, "billing_worker");

const WORKER_REFUND = eq(platformRefunds.paymentHolder, "billing_worker");

const SOLD: ReadonlyMap<string, { tier: PaidTier; from: "ivory" | "gold" | null }> = new Map([
  ["wedding_gold", { tier: "gold", from: null }],
  ["wedding_crimson", { tier: "crimson", from: "ivory" }],
  ["wedding_crimson_from_gold", { tier: "crimson", from: "gold" }],
]);

type RefundStatus = (typeof platformRefunds.$inferSelect)["status"];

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

interface RefundRecord {
  readonly status: RefundStatus;
  readonly held: boolean;
  readonly ownersNotified: boolean;
}

interface Records {
  readonly row: PurchaseRow | null;
  readonly sold: boolean;
  readonly refund: RefundRecord | null;
}

type RefundMove = "refunding" | "auto_refunded" | "refund_failed";

const movesFrom = (status: PurchaseRowStatus, to: RefundMove): boolean => {
  switch (to) {
    case "refunding":
      return status === "refund_failed";
    case "auto_refunded":
      return status === "refunding" || status === "refund_failed" || status === "refunded";
    case "refund_failed":
      return status === "refunding" || status === "auto_refunded";
  }
};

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
  | { readonly kind: "move_refund"; readonly refund: RefundRecord; readonly to: RefundMove }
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
  if (refund?.status === "refund_failed") return { kind: "move_refund", refund, to: "refunding" };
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
        : { kind: "move_refund", refund, to: "auto_refunded" };
    case "refund_failed":
      if (refund === null || refund.status === "refunded") return unplaced(view);
      return refund.status === "refund_failed"
        ? { kind: "acknowledge" }
        : { kind: "move_refund", refund, to: "refund_failed" };
    case "refunded_by_person":
      return (row === null || row.status === "refunded") &&
        (refund === null || refund.status === "refunded")
        ? { kind: "acknowledge" }
        : { kind: "refund_by_person" };
  }
};

const hasRows = (result: unknown): boolean => Array.isArray(result) && result.length > 0;

const rowStands = (reference: string, row: PurchaseRow | null): SQL =>
  row === null
    ? sql`NOT EXISTS (SELECT 1 FROM ${weddingUpgradePurchases} WHERE ${weddingUpgradePurchases.id} = ${reference})`
    : purchaseReads(reference, row.status);

const refundStands = (reference: string, status: RefundStatus | null): SQL =>
  status === null
    ? sql`NOT EXISTS (SELECT 1 FROM ${platformRefunds} WHERE ${platformRefunds.purchaseId} = ${reference})`
    : sql`EXISTS (SELECT 1 FROM ${platformRefunds} WHERE ${platformRefunds.purchaseId} = ${reference} AND ${platformRefunds.status} = ${status})`;

/** The settle for upgrades the billing Worker sold, by the table in `wiki/cire/cire-upgrades.md`. */
export function createPurchaseSettler(deps: PurchaseSettlerDeps): PurchaseSettler {
  const now = deps.now ?? (() => Date.now());
  const newId = deps.newId ?? ((prefix: string) => `${prefix}_${crypto.randomUUID()}`);
  const fromPrimary = deps.fromPrimary ?? (<A>(read: () => Promise<A>) => read());

  const read = (db: Db, reference: string): Effect.Effect<Records> =>
    dbQuery(() =>
      fromPrimary(async () =>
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
      ),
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

  const rowAsRead = (row: PurchaseRow): SQL | undefined =>
    and(
      eq(weddingUpgradePurchases.id, row.id),
      WORKER_PURCHASE,
      eq(weddingUpgradePurchases.status, row.status),
    );

  const refundAsRead = (reference: string, refund: RefundRecord): SQL | undefined =>
    and(
      eq(platformRefunds.purchaseId, reference),
      WORKER_REFUND,
      eq(platformRefunds.status, refund.status),
    );

  const expire = (db: Db, row: PurchaseRow, refund: RefundRecord | null) => [
    db
      .update(weddingUpgradePurchases)
      .set({ status: "expired", updatedAt: new Date(now()) })
      .where(and(rowAsRead(row), refundStands(row.id, refund?.status ?? null)))
      .returning({ id: weddingUpgradePurchases.id }),
  ];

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
        .where(and(rowAsRead(row), refundStands(row.id, null), grantable(row, tier)))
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
    when: SQL | undefined,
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
      .onConflictDoNothing()
      .returning({ id: platformRefunds.id });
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
          and(
            rowStands(view.reference, null),
            sql`NOT EXISTS (SELECT 1 FROM ${platformSales} WHERE ${platformSales.purchaseId} = ${view.reference})`,
          ),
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
        .where(and(rowAsRead(row), refundStands(row.id, null), not(grantable(row, tier))))
        .returning({ id: weddingUpgradePurchases.id }),
      refundRecord(db, view, tier, reason, purchaseReads(row.id, "refunding")),
    ];
  };

  const moveRefund = (
    db: Db,
    reference: string,
    row: PurchaseRow | null,
    refund: RefundRecord,
    to: RefundMove,
  ) => {
    const set = { status: to, updatedAt: new Date(now()) };
    return [
      db
        .update(platformRefunds)
        .set(set)
        .where(and(refundAsRead(reference, refund), rowStands(reference, row)))
        .returning({ id: platformRefunds.id }),
      ...(row !== null && movesFrom(row.status, to)
        ? [
            db
              .update(weddingUpgradePurchases)
              .set(set)
              .where(and(rowAsRead(row), refundStands(reference, to))),
          ]
        : []),
    ];
  };

  const refundByPerson = (db: Db, reference: string, { row, refund }: Records) => {
    const set = { status: "refunded", updatedAt: new Date(now()) } as const;
    const moves = [
      ...(refund !== null && refund.status !== "refunded"
        ? [
            db
              .update(platformRefunds)
              .set(set)
              .where(and(refundAsRead(reference, refund), rowStands(reference, row)))
              .returning({ id: platformRefunds.id }),
          ]
        : []),
      ...(row !== null && row.status !== "refunded"
        ? [
            db
              .update(weddingUpgradePurchases)
              .set(set)
              .where(
                and(rowAsRead(row), refundStands(reference, refund === null ? null : "refunded")),
              )
              .returning({ id: weddingUpgradePurchases.id }),
          ]
        : []),
    ];
    return [
      ...moves,
      db
        .select({ id: platformSales.id })
        .from(platformSales)
        .where(eq(platformSales.purchaseId, reference)),
    ];
  };

  const notifyOwners = (
    db: Db,
    reference: string,
    notify: NonNullable<PurchaseSettlerDeps["notifyRefund"]>,
    notice: RefundNotice,
  ) =>
    Effect.gen(function* () {
      const claimed = yield* dbQuery(() =>
        db
          .update(platformRefunds)
          .set({ ownersNotifiedAt: new Date(now()) })
          .where(
            and(
              eq(platformRefunds.purchaseId, reference),
              WORKER_REFUND,
              eq(platformRefunds.status, "auto_refunded"),
              isNull(platformRefunds.ownersNotifiedAt),
            ),
          )
          .returning({ id: platformRefunds.id })
          .all(),
      );
      if (claimed.length === 0) return;
      const mail = yield* notify(notice).pipe(
        Effect.timeout(NOTICE_TIMEOUT),
        Effect.catchCause(() => Effect.succeed<RefundNoticeResult>("unknown")),
      );
      if (mail === "unknown") {
        yield* Effect.logWarning("upgrade refund notice failed", { purchaseId: reference });
      }
      if (mail !== "not_sent") return;
      yield* dbQuery(() =>
        db
          .update(platformRefunds)
          .set({ ownersNotifiedAt: null })
          .where(eq(platformRefunds.purchaseId, reference))
          .run(),
      );
    });

  const rounds = (reference: string): Effect.Effect<SettleResult, PurchaseRefused, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      let moved = false;
      let suspected = "";
      let label: PaidTier | "unmapped" = "unmapped";
      let lastStatus: PurchaseView["status"] | null = null;
      let lastRead: SettleResult["lastRead"];
      const finish = (answer: SettleAnswer): SettleResult =>
        lastRead === undefined ? { answer } : { answer, lastRead };

      for (let round = 1; round <= MAX_ROUNDS; round += 1) {
        const records = yield* read(db, reference);
        lastRead = {
          row:
            records.row === null
              ? null
              : { status: records.row.status, product: records.row.product },
        };
        const view = yield* deps.purchases.purchaseStatus(reference);
        const { row, refund } = records;
        const step = stepFor(view, records);
        lastStatus = view.status;
        label = tierForProduct(row?.product ?? "") ?? SOLD.get(view.productId)?.tier ?? "unmapped";
        const count = (outcome: Parameters<typeof metricUpgradePurchaseSettled>[1]) =>
          metricUpgradePurchaseSettled(label, outcome);
        const write = (statements: Parameters<typeof commitBatchResults>[1]) =>
          dbQuery(() => {
            lastRead = undefined;
            return commitBatchResults(db, statements);
          });
        const acknowledge = deps.purchases
          .acknowledgePurchase(reference, view.status)
          .pipe(Effect.map(({ acknowledged }) => acknowledged));
        const tellOwners = Effect.gen(function* () {
          const notify = deps.notifyRefund;
          if (view.status !== "refunded" || notify === undefined) return "done" as const;
          if (row === null || refund === null || refund.ownersNotified) return "done" as const;
          if (round === MAX_ROUNDS) {
            yield* Effect.logInfo("upgrade settle leaves the owners' mail to its next run", {
              purchaseId: reference,
            });
            return "retry" as const;
          }
          lastRead = undefined;
          yield* notifyOwners(db, reference, notify, {
            weddingId: row.weddingId,
            tier: tierForProduct(row.product),
            amountMinor: view.amountTotal,
            currency: view.currency,
          });
          return "done" as const;
        });

        switch (step.kind) {
          case "wait":
            return finish("done");
          case "settled":
            count("replayed");
            return finish("done");
          case "not_held":
            yield* Effect.logInfo("upgrade settle for an expired purchase cire does not hold", {
              purchaseId: reference,
            });
            return finish("done");
          case "unknown": {
            const found = {
              purchaseStatus: view.status,
              product: view.productId,
              rowStatus: row?.status ?? null,
              refundStatus: refund?.status ?? null,
              sold: records.sold,
            };
            const finding = JSON.stringify([step.line, found]);
            if (finding !== suspected) {
              suspected = finding;
              break;
            }
            count("unknown");
            yield* Effect.logError(step.line, { purchaseId: reference, ...found });
            if (!step.acknowledge || (yield* acknowledge)) return finish("done");
            break;
          }
          case "complete":
            count("replayed");
            yield* deps.purchases.completePurchase(reference);
            return finish("done");
          case "refund": {
            const status = yield* deps.purchases.refundPurchase(reference).pipe(
              Effect.map((answer) => answer.status),
              Effect.catchTag("PurchaseRefused", (error) =>
                error.reason === "purchase_state_refused"
                  ? Effect.succeed(null)
                  : Effect.fail(error),
              ),
            );
            if (status === "refunding" || status === "refunded") return finish("done");
            break;
          }
          case "acknowledge":
            if (!(yield* acknowledge)) break;
            if (!moved) count("replayed");
            return finish(yield* tellOwners);
          case "expire": {
            const results = yield* write(expire(db, step.row, refund));
            if (!hasRows(results[0])) break;
            count("expired");
            return finish("done");
          }
          case "grant": {
            const results = yield* write(grant(db, view, step.row, step.tier));
            if (!hasRows(results[0])) break;
            count("granted");
            yield* deps.purchases.completePurchase(reference);
            return finish("done");
          }
          case "claim": {
            const results = yield* write(claim(db, view, step.row, step.tier, step.reason));
            if (!hasRows(results[0])) break;
            yield* Effect.logError("upgrade settle refunding a payment it cannot grant", {
              purchaseId: reference,
              reason: step.reason,
            });
            break;
          }
          case "move_refund": {
            const results = yield* write(moveRefund(db, reference, row, step.refund, step.to));
            if (!hasRows(results[0]) || step.to === "refunding") break;
            moved = true;
            count(step.to);
            if (step.to === "refund_failed") {
              yield* Effect.logError("upgrade refund failed; a person must return the money", {
                purchaseId: reference,
              });
            }
            if (!(yield* acknowledge)) break;
            return finish(yield* tellOwners);
          }
          case "refund_by_person": {
            const results = yield* write(refundByPerson(db, reference, records));
            if (!hasRows(results[0])) break;
            moved = true;
            count("refunded");
            const rowMoved = row !== null && row.status !== "refunded" && hasRows(results.at(-2));
            if (rowMoved && hasRows(results.at(-1))) {
              yield* Effect.logError(
                "upgrade refunded by a person after its grant; the wedding may still hold the tier (grant-tier --lower)",
                { purchaseId: reference },
              );
            }
            if (!(yield* acknowledge)) break;
            return finish("done");
          }
        }
      }

      metricUpgradePurchaseSettled(label, "unknown");
      yield* Effect.logError("upgrade settle could not decide", {
        purchaseId: reference,
        purchaseStatus: lastStatus,
      });
      return finish("retry");
    });

  const refused = (reference: string, { method, reason }: PurchaseRefused) => {
    const fields = { purchaseId: reference, method, reason };
    switch (reason) {
      case "unavailable":
      case "purchases_off":
        return Effect.logWarning("upgrade settle could not reach the billing Worker", fields).pipe(
          Effect.as<SettleResult>({ answer: "retry" }),
        );
      case "purchase_state_refused":
        return Effect.logInfo("upgrade settle overtaken at the billing Worker", fields).pipe(
          Effect.as<SettleResult>({ answer: "done" }),
        );
      default:
        return Effect.logError("upgrade settle refused by the billing Worker", fields).pipe(
          Effect.as<SettleResult>({ answer: "done" }),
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
          }).pipe(Effect.as<SettleResult>({ answer: "retry" })),
        ),
      ),
  };
}
