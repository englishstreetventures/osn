import { sql, type SQL } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

export interface BillingSqliteSchemaOptions {
  /** Prepended to every table and index name. Default `billing_`. */
  readonly prefix?: string;
}

const ms = (name: string) => integer(name, { mode: "timestamp_ms" });

/**
 * A subscription that has not ended for good. Written with literals, never
 * bound values, so SQLite can match a query's term to the partial index's.
 */
export const LIVE_STATUS = (status: AnySQLiteColumn): SQL =>
  sql`${status} NOT IN ('canceled', 'incomplete_expired')`;

export function createBillingSqliteSchema(options: BillingSqliteSchemaOptions = {}) {
  const p = options.prefix ?? "billing_";

  const billingCustomers = sqliteTable(
    `${p}customers`,
    {
      id: text("id").primaryKey(),
      customerRef: text("customer_ref").notNull().unique(),
      providerCustomerId: text("provider_customer_id").unique(),
      trialUsedAt: ms("trial_used_at"),
      pendingCheckoutSessionId: text("pending_checkout_session_id"),
      pendingCheckoutPlanId: text("pending_checkout_plan_id"),
      pendingCheckoutCurrency: text("pending_checkout_currency"),
      pendingCheckoutNonce: text("pending_checkout_nonce"),
      pendingCheckoutStartedAt: ms("pending_checkout_started_at"),
      nextAccessBoundaryAt: ms("next_access_boundary_at"),
      accessLockUntil: ms("access_lock_until"),
      accessVersion: integer("access_version").notNull().default(0),
      accessAppliedVersion: integer("access_applied_version").notNull().default(0),
      createdAt: ms("created_at").notNull(),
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
      currentPeriodStart: ms("current_period_start"),
      currentPeriodEnd: ms("current_period_end"),
      trialEnd: ms("trial_end"),
      pastDueSince: ms("past_due_since"),
      cancelAtPeriodEnd: integer("cancel_at_period_end", { mode: "boolean" })
        .notNull()
        .default(false),
      paidPeriodStart: ms("paid_period_start"),
      paidPeriodEnd: ms("paid_period_end"),
      fetchStartedAt: ms("fetch_started_at").notNull(),
      reconciledAt: ms("reconciled_at"),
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
      processingUntil: ms("processing_until"),
      receivedAt: ms("received_at").notNull(),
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
      expiresAt: ms("expires_at"),
      createdAt: ms("created_at").notNull(),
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

  return { billingCustomers, billingSubscriptions, billingWebhookEvents, billingGrants };
}

export type BillingSqliteSchema = ReturnType<typeof createBillingSqliteSchema>;
