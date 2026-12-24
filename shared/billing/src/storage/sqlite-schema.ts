import { Temporal } from "@shared/temporal";
import { sql, type SQL } from "drizzle-orm";
import {
  check,
  customType,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

import { instantOrNull } from "../clock";
import { PURCHASE_STATUSES, WAITING_STATUSES } from "../products";

export interface BillingSqliteSchemaOptions {
  /** Prepended to every table and index name. Default `billing_`. */
  readonly prefix?: string;
}

const EPOCH = Temporal.Instant.fromEpochMilliseconds(0);

const instant = customType<{ data: Temporal.Instant; driverData: number }>({
  dataType: () => "integer",
  codec: "integer",
  toDriver: (at) => at.epochMilliseconds,
  fromDriver: (stored) => instantOrNull(stored) ?? EPOCH,
});

/**
 * A subscription that has not ended for good. Written with literals, never
 * bound values, so SQLite can match a query's term to the partial index's.
 */
export const LIVE_STATUS = (status: AnySQLiteColumn): SQL =>
  sql`${status} NOT IN ('canceled', 'incomplete_expired')`;

const quoted = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * A purchase waiting on its consumer: in a waiting status it has not
 * acknowledged. Literals, as {@link LIVE_STATUS}, so the re-send claim matches
 * the partial index.
 */
export const PURCHASE_WAITING = (status: AnySQLiteColumn, acknowledged: AnySQLiteColumn): SQL =>
  sql`${status} IN (${quoted(WAITING_STATUSES)}) AND (${acknowledged} IS NULL OR ${acknowledged} <> ${status})`;

/**
 * A purchase the cron checks once `next_check_at` passes: an open page past
 * its expiry, a refund being retried, or a failed refund whose own refund was
 * still pending at the give-up.
 */
export const PURCHASE_DUE = (status: AnySQLiteColumn, nextCheckAt: AnySQLiteColumn): SQL =>
  sql`(${status} IN ('open', 'refunding') OR (${status} = 'refund_failed' AND ${nextCheckAt} IS NOT NULL))`;

export function createBillingSqliteSchema(options: BillingSqliteSchemaOptions = {}) {
  const p = options.prefix ?? "billing_";

  const billingCustomers = sqliteTable(
    `${p}customers`,
    {
      id: text("id").primaryKey(),
      customerRef: text("customer_ref").notNull().unique(),
      providerCustomerId: text("provider_customer_id").unique(),
      trialUsedAt: instant("trial_used_at"),
      pendingCheckoutSessionId: text("pending_checkout_session_id"),
      pendingCheckoutPlanId: text("pending_checkout_plan_id"),
      pendingCheckoutCurrency: text("pending_checkout_currency"),
      pendingCheckoutNonce: text("pending_checkout_nonce"),
      pendingCheckoutStartedAt: instant("pending_checkout_started_at"),
      nextAccessBoundaryAt: instant("next_access_boundary_at"),
      accessLockUntil: instant("access_lock_until"),
      accessVersion: integer("access_version").notNull().default(0),
      accessAppliedVersion: integer("access_applied_version").notNull().default(0),
      createdAt: instant("created_at").notNull(),
    },
    (t) => [index(`${p}customers_boundary_idx`).on(t.nextAccessBoundaryAt)],
  );

  const billingSubscriptions = sqliteTable(
    `${p}subscriptions`,
    {
      providerSubscriptionId: text("provider_subscription_id").primaryKey(),
      customerRef: text("customer_ref").notNull(),
      planId: text("plan_id"),
      providerPriceId: text("provider_price_id").notNull(),
      interval: text("interval"),
      status: text("status").notNull(),
      currency: text("currency").notNull(),
      currentPeriodStart: instant("current_period_start"),
      currentPeriodEnd: instant("current_period_end"),
      trialEnd: instant("trial_end"),
      pastDueSince: instant("past_due_since"),
      cancelAtPeriodEnd: integer("cancel_at_period_end", { mode: "boolean" })
        .notNull()
        .default(false),
      paidPeriodStart: instant("paid_period_start"),
      paidPeriodEnd: instant("paid_period_end"),
      fetchStartedAt: instant("fetch_started_at").notNull(),
      reconciledAt: instant("reconciled_at"),
    },
    (t) => [
      index(`${p}subscriptions_customer_idx`).on(t.customerRef),
      index(`${p}subscriptions_trial_due_idx`).on(t.status, t.trialEnd),
      index(`${p}subscriptions_period_due_idx`).on(t.currentPeriodEnd).where(LIVE_STATUS(t.status)),
      index(`${p}subscriptions_unconfirmed_idx`).on(t.status, t.currentPeriodStart),
      foreignKey({
        name: `${p}subscriptions_customer_fk`,
        columns: [t.customerRef],
        foreignColumns: [billingCustomers.customerRef],
      }),
    ],
  );

  const billingWebhookEvents = sqliteTable(
    `${p}webhook_events`,
    {
      eventId: text("event_id").primaryKey(),
      type: text("type").notNull(),
      outcome: text("outcome").notNull(),
      processingUntil: instant("processing_until"),
      receivedAt: instant("received_at").notNull(),
    },
    (t) => [
      index(`${p}webhook_events_received_idx`).on(t.receivedAt),
      check(
        `${p}webhook_events_outcome_check`,
        sql`${t.outcome} IN ('processing', 'processed', 'ignored')`,
      ),
    ],
  );

  const billingGrants = sqliteTable(
    `${p}grants`,
    {
      customerRef: text("customer_ref").notNull(),
      featureId: text("feature_id").notNull(),
      source: text("source").notNull(),
      grantedBy: text("granted_by").notNull(),
      expiresAt: instant("expires_at"),
      createdAt: instant("created_at").notNull(),
    },
    (t) => [
      primaryKey({ name: `${p}grants_pk`, columns: [t.customerRef, t.featureId] }),
      check(`${p}grants_source_check`, sql`${t.source} IN ('comp')`),
      foreignKey({
        name: `${p}grants_customer_fk`,
        columns: [t.customerRef],
        foreignColumns: [billingCustomers.customerRef],
      }),
    ],
  );

  const billingPurchases = sqliteTable(
    `${p}purchases`,
    {
      id: text("id").primaryKey(),
      consumer: text("consumer").notNull(),
      reference: text("reference").notNull(),
      productId: text("product_id").notNull(),
      currency: text("currency").notNull(),
      amountTotal: integer("amount_total"),
      amountTax: integer("amount_tax"),
      amountRefundedByPerson: integer("amount_refunded_by_person").notNull().default(0),
      priceId: text("price_id").notNull(),
      returnHash: text("return_hash").notNull(),
      automaticTax: integer("automatic_tax", { mode: "boolean" }).notNull(),
      providerSessionId: text("provider_session_id"),
      providerPaymentIntentId: text("provider_payment_intent_id"),
      providerRefundId: text("provider_refund_id"),
      status: text("status", { enum: PURCHASE_STATUSES }).notNull(),
      acknowledgedStatus: text("acknowledged_status", { enum: PURCHASE_STATUSES }),
      expiresAt: instant("expires_at").notNull(),
      statusChangedAt: instant("status_changed_at").notNull(),
      lastNotifiedAt: instant("last_notified_at"),
      nextCheckAt: instant("next_check_at"),
      refundRequestedAt: instant("refund_requested_at"),
      refundAttempts: integer("refund_attempts").notNull().default(0),
      createdAt: instant("created_at").notNull(),
    },
    (t) => [
      uniqueIndex(`${p}purchases_reference_idx`).on(t.consumer, t.reference),
      uniqueIndex(`${p}purchases_session_idx`).on(t.providerSessionId),
      uniqueIndex(`${p}purchases_payment_intent_idx`).on(t.providerPaymentIntentId),
      index(`${p}purchases_waiting_idx`)
        .on(t.lastNotifiedAt)
        .where(PURCHASE_WAITING(t.status, t.acknowledgedStatus)),
      index(`${p}purchases_due_idx`).on(t.nextCheckAt).where(PURCHASE_DUE(t.status, t.nextCheckAt)),
      check(`${p}purchases_status_check`, sql`${t.status} IN (${quoted(PURCHASE_STATUSES)})`),
      check(
        `${p}purchases_acknowledged_status_check`,
        sql`${t.acknowledgedStatus} IS NULL OR ${t.acknowledgedStatus} IN (${quoted(PURCHASE_STATUSES)})`,
      ),
    ],
  );

  return {
    billingCustomers,
    billingSubscriptions,
    billingWebhookEvents,
    billingGrants,
    billingPurchases,
  };
}

export type BillingSqliteSchema = ReturnType<typeof createBillingSqliteSchema>;
