import {
  commitBatch,
  commitBatchResults,
  jsonEachIn,
  rowsChanged,
  type Db,
} from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { Effect } from "effect";

import { after } from "../clock";
import { BillingStorageError } from "../errors";
import type {
  AccessRetry,
  BillingStorage,
  CustomerRecord,
  EventClaim,
  GrantRecord,
  PurchaseRecord,
  PurchaseStorage,
  SubscriptionRecord,
  SubscriptionWrite,
} from "./port";
import {
  LIVE_STATUS,
  PURCHASE_DUE,
  PURCHASE_WAITING,
  type BillingSqliteSchema,
} from "./sqlite-schema";

export interface SqliteBillingStorageConfig {
  readonly db: Db;
  /** Without `billingPurchases`, `purchases` is undefined and no product may be configured. */
  readonly schema: Omit<BillingSqliteSchema, "billingPurchases"> & {
    readonly billingPurchases?: BillingSqliteSchema["billingPurchases"];
  };
}

type Query = <A>(
  operation: string,
  run: () => A | Promise<A>,
) => Effect.Effect<A, BillingStorageError>;

function createPurchaseStorage(
  db: Db,
  t: BillingSqliteSchema["billingPurchases"],
  q: Query,
): PurchaseStorage {
  const first = (rows: readonly PurchaseRecord[]) => rows[0] ?? null;
  const findWhere = (operation: string, where: SQL | undefined) =>
    q(operation, () => db.select().from(t).where(where).limit(1).all()).pipe(Effect.map(first));

  return {
    insertPurchase: (row) =>
      q("insert_purchase", () =>
        db
          .insert(t)
          .values({
            id: row.id,
            consumer: row.consumer,
            reference: row.reference,
            productId: row.productId,
            currency: row.currency,
            priceId: row.priceId,
            returnHash: row.returnHash,
            automaticTax: row.automaticTax,
            status: "open",
            expiresAt: row.expiresAt,
            statusChangedAt: row.now,
            nextCheckAt: row.expiresAt,
            createdAt: row.now,
          })
          .onConflictDoUpdate({
            target: [t.consumer, t.reference],
            set: { consumer: sql`${t.consumer}` },
          })
          .returning()
          .all(),
      ).pipe(
        Effect.flatMap((rows) =>
          rows[0]
            ? Effect.succeed(rows[0])
            : Effect.fail(
                new BillingStorageError({
                  operation: "insert_purchase",
                  message: "row missing after insert",
                }),
              ),
        ),
      ),

    findPurchase: (input) =>
      findWhere(
        "find_purchase",
        and(eq(t.consumer, input.consumer), eq(t.reference, input.reference)),
      ),
    findPurchases: (input) =>
      q("find_purchases", () =>
        db
          .select()
          .from(t)
          .where(
            and(eq(t.consumer, input.consumer), inArray(t.reference, jsonEachIn(input.references))),
          )
          .all(),
      ),
    findPurchaseById: (id) => findWhere("find_purchase_by_id", eq(t.id, id)),
    findPurchaseByPaymentIntent: (paymentIntentId) =>
      findWhere("find_purchase_by_payment_intent", eq(t.providerPaymentIntentId, paymentIntentId)),
    findPurchaseBySession: (sessionId) =>
      findWhere("find_purchase_by_session", eq(t.providerSessionId, sessionId)),

    setPurchaseSession: (input) =>
      q("set_purchase_session", () =>
        db
          .update(t)
          .set({ providerSessionId: input.sessionId })
          .where(
            and(
              eq(t.id, input.id),
              eq(t.status, "open"),
              or(isNull(t.providerSessionId), eq(t.providerSessionId, input.sessionId)),
            ),
          )
          .run(),
      ).pipe(Effect.map((result) => rowsChanged(result) > 0)),

    transitionPurchase: (input) =>
      q("transition_purchase", () =>
        db
          .update(t)
          .set({
            ...input.set,
            status: input.to,
            statusChangedAt: input.now,
            lastNotifiedAt: input.now,
            acknowledgedStatus: input.set?.acknowledgedStatus ?? null,
          })
          .where(
            and(
              eq(t.id, input.id),
              inArray(t.status, jsonEachIn(input.from)),
              input.sessionId === undefined
                ? undefined
                : input.sessionId === null
                  ? isNull(t.providerSessionId)
                  : eq(t.providerSessionId, input.sessionId),
            ),
          )
          .returning()
          .all(),
      ).pipe(Effect.map(first)),

    recordPersonRefund: (input) =>
      q("record_person_refund", () =>
        db
          .update(t)
          .set({ amountRefundedByPerson: input.amount })
          .where(and(eq(t.id, input.id), lt(t.amountRefundedByPerson, input.amount)))
          .run(),
      ).pipe(Effect.map((result) => rowsChanged(result) > 0)),

    acknowledgePurchase: (input) =>
      q("acknowledge_purchase", () =>
        db
          .update(t)
          .set({ acknowledgedStatus: input.status })
          .where(
            and(
              eq(t.consumer, input.consumer),
              eq(t.reference, input.reference),
              eq(t.status, input.status),
              sql`${t.acknowledgedStatus} IS NOT ${input.status}`,
            ),
          )
          .run(),
      ).pipe(Effect.map((result) => rowsChanged(result) > 0)),

    forgetPurchase: (input) =>
      q("forget_purchase", () =>
        db
          .delete(t)
          .where(
            and(
              eq(t.consumer, input.consumer),
              eq(t.reference, input.reference),
              notInArray(t.status, ["open", "refunding"]),
            ),
          )
          .run(),
      ).pipe(Effect.map((result) => rowsChanged(result) > 0)),

    recordRefundAttempt: (input) =>
      q("record_refund_attempt", () =>
        db
          .update(t)
          .set({
            refundAttempts: sql`${t.refundAttempts} + 1`,
            nextCheckAt: input.nextCheckAt,
            providerRefundId: sql`COALESCE(${input.refundId}, ${t.providerRefundId})`,
          })
          .where(
            and(
              eq(t.id, input.id),
              eq(t.status, "refunding"),
              input.refundId === null
                ? undefined
                : or(isNull(t.providerRefundId), eq(t.providerRefundId, input.refundId)),
            ),
          )
          .run(),
      ).pipe(Effect.map((result) => rowsChanged(result) > 0)),

    stopPurchaseChecks: (input) =>
      q("stop_purchase_checks", () =>
        db
          .update(t)
          .set({ nextCheckAt: null })
          .where(and(eq(t.id, input.id), eq(t.status, input.status)))
          .run(),
      ).pipe(Effect.map((result) => rowsChanged(result) > 0)),

    claimPurchasesToResend: (sel) => {
      const now = sel.now.epochMilliseconds;
      const earlyCutoff = after(sel.now, -sel.earlyGapMs);
      return q("claim_purchases_to_resend", () =>
        db
          .update(t)
          .set({ lastNotifiedAt: sel.now })
          .where(
            inArray(
              t.id,
              db
                .select({ id: t.id })
                .from(t)
                .where(
                  and(
                    PURCHASE_WAITING(t.status, t.acknowledgedStatus),
                    lte(t.lastNotifiedAt, earlyCutoff),
                    sql`${t.lastNotifiedAt} <= CASE WHEN ${t.statusChangedAt} > ${now - sel.earlyWindowMs} THEN ${earlyCutoff.epochMilliseconds} ELSE ${now - sel.lateGapMs} END`,
                  ),
                )
                .orderBy(asc(t.lastNotifiedAt))
                .limit(sel.limit),
            ),
          )
          .returning()
          .all(),
      );
    },

    claimDuePurchases: (sel) =>
      q("claim_due_purchases", () =>
        db
          .update(t)
          .set({
            nextCheckAt: sql`CASE ${t.status} WHEN 'open' THEN ${sel.openRetryAt.epochMilliseconds} ELSE ${sel.refundRetryAt.epochMilliseconds} END`,
          })
          .where(
            inArray(
              t.id,
              db
                .select({ id: t.id })
                .from(t)
                .where(and(PURCHASE_DUE(t.status, t.nextCheckAt), lte(t.nextCheckAt, sel.now)))
                .orderBy(asc(t.nextCheckAt))
                .limit(sel.limit),
            ),
          )
          .returning()
          .all(),
      ),
  };
}

const newCustomerId = () => `bcus_${crypto.randomUUID().replaceAll("-", "")}`;

const SQLITE_CODE = /^SQLITE_[A-Z_]+$/;

function errorCode(cause: unknown): string {
  let error: unknown = cause;
  for (let depth = 0; depth < 4 && error instanceof Error; depth += 1) {
    const code = "code" in error ? String(error.code) : "";
    if (SQLITE_CODE.test(code)) return code;
    error = error.cause;
  }
  return cause instanceof Error ? cause.name : "unknown";
}

export function createSqliteBillingStorage(config: SqliteBillingStorageConfig): BillingStorage {
  const { db } = config;
  const {
    billingCustomers: c,
    billingSubscriptions: s,
    billingWebhookEvents: ev,
    billingGrants: g,
  } = config.schema;

  const q: Query = (operation, run) =>
    Effect.tryPromise({
      try: () => Promise.resolve(run()),
      catch: (cause) =>
        new BillingStorageError({
          operation,
          message: "billing storage call failed",
          code: errorCode(cause),
        }),
    }).pipe(Effect.withSpan(`billing.storage.${operation}`));

  const dueBy = (at: Temporal.Instant): SQL =>
    sql`CASE WHEN ${c.nextAccessBoundaryAt} IS NULL OR ${c.nextAccessBoundaryAt} > ${at.epochMilliseconds} THEN ${at.epochMilliseconds} ELSE ${c.nextAccessBoundaryAt} END`;

  const nextVersion = (now: Temporal.Instant): SQL =>
    sql`MAX(${c.accessVersion} + 1, ${now.epochMilliseconds * 1000})`;

  const dueAfterFailure = (dueAt: Temporal.Instant, retry: AccessRetry | null): SQL =>
    retry === null
      ? dueBy(dueAt)
      : sql`CASE WHEN ${c.accessVersion} = ${retry.version} THEN ${retry.until.epochMilliseconds} ELSE ${dueBy(dueAt)} END`;

  const markDirty = (customerRef: string, now: Temporal.Instant) =>
    db
      .update(c)
      .set({ accessVersion: nextVersion(now), nextAccessBoundaryAt: dueBy(now) })
      .where(eq(c.customerRef, customerRef));

  const toCustomer = (row: typeof c.$inferSelect): CustomerRecord => ({
    id: row.id,
    customerRef: row.customerRef,
    providerCustomerId: row.providerCustomerId,
    trialUsedAt: row.trialUsedAt,
    pendingCheckout:
      row.pendingCheckoutNonce !== null &&
      row.pendingCheckoutPlanId !== null &&
      row.pendingCheckoutCurrency !== null &&
      row.pendingCheckoutStartedAt !== null
        ? {
            sessionId: row.pendingCheckoutSessionId,
            planId: row.pendingCheckoutPlanId,
            currency: row.pendingCheckoutCurrency,
            nonce: row.pendingCheckoutNonce,
            startedAt: row.pendingCheckoutStartedAt,
          }
        : null,
    nextAccessBoundaryAt: row.nextAccessBoundaryAt,
    accessLockUntil: row.accessLockUntil,
    accessVersion: row.accessVersion,
    accessAppliedVersion: row.accessAppliedVersion,
  });

  const toSubscription = (row: typeof s.$inferSelect): SubscriptionRecord => ({ ...row });

  const findCustomerWhere = (operation: string, where: SQL | undefined) =>
    q(operation, () => db.select().from(c).where(where).limit(1).all()).pipe(
      Effect.map((rows) => (rows[0] ? toCustomer(rows[0]) : null)),
    );

  const noPending = {
    pendingCheckoutSessionId: null,
    pendingCheckoutPlanId: null,
    pendingCheckoutCurrency: null,
    pendingCheckoutNonce: null,
    pendingCheckoutStartedAt: null,
  } as const;

  const subscriptionWrites = (write: SubscriptionWrite, now: Temporal.Instant) => [
    db
      .insert(s)
      .values({ ...write, pastDueSince: write.status === "past_due" ? now : null })
      .onConflictDoUpdate({
        target: s.providerSubscriptionId,
        set: {
          customerRef: sql`excluded.customer_ref`,
          planId: sql`excluded.plan_id`,
          providerPriceId: sql`excluded.provider_price_id`,
          interval: sql`excluded.interval`,
          status: sql`excluded.status`,
          currency: sql`excluded.currency`,
          currentPeriodStart: sql`excluded.current_period_start`,
          currentPeriodEnd: sql`excluded.current_period_end`,
          trialEnd: sql`excluded.trial_end`,
          cancelAtPeriodEnd: sql`excluded.cancel_at_period_end`,
          fetchStartedAt: sql`excluded.fetch_started_at`,
          pastDueSince: sql`CASE WHEN excluded.status = 'past_due' THEN COALESCE(${s.pastDueSince}, excluded.past_due_since) ELSE NULL END`,
        },
        setWhere: sql`excluded.fetch_started_at >= ${s.fetchStartedAt}`,
      }),
    markDirty(write.customerRef, now),
  ];

  const storage: BillingStorage = {
    ensureCustomer: (customerRef, now) =>
      q("ensure_customer", () =>
        db
          .insert(c)
          .values({ id: newCustomerId(), customerRef, createdAt: now })
          .onConflictDoNothing({ target: c.customerRef })
          .run(),
      ).pipe(
        Effect.andThen(findCustomerWhere("find_customer", eq(c.customerRef, customerRef))),
        Effect.flatMap((row) =>
          row
            ? Effect.succeed(row)
            : Effect.fail(
                new BillingStorageError({
                  operation: "ensure_customer",
                  message: "row missing after insert",
                }),
              ),
        ),
      ),

    findCustomer: (customerRef) =>
      findCustomerWhere("find_customer", eq(c.customerRef, customerRef)),

    findCustomerByProviderId: (providerCustomerId) =>
      findCustomerWhere(
        "find_customer_by_provider_id",
        eq(c.providerCustomerId, providerCustomerId),
      ),

    setProviderCustomerId: (customerId, providerCustomerId) =>
      q("set_provider_customer_id", () =>
        db
          .update(c)
          .set({ providerCustomerId })
          .where(and(eq(c.id, customerId), isNull(c.providerCustomerId)))
          .run(),
      ).pipe(Effect.map((result) => rowsChanged(result) > 0)),

    claimCheckout: (input) =>
      q("claim_checkout", () =>
        db
          .update(c)
          .set({
            pendingCheckoutSessionId: null,
            pendingCheckoutPlanId: input.planId,
            pendingCheckoutCurrency: input.currency,
            pendingCheckoutNonce: input.nonce,
            pendingCheckoutStartedAt: input.now,
          })
          .where(
            and(
              eq(c.id, input.customerId),
              input.expectedNonce === null
                ? isNull(c.pendingCheckoutNonce)
                : eq(c.pendingCheckoutNonce, input.expectedNonce),
            ),
          )
          .run(),
      ).pipe(Effect.map((result) => rowsChanged(result) > 0)),

    setCheckoutSession: (input) =>
      q("set_checkout_session", () =>
        db
          .update(c)
          .set({ pendingCheckoutSessionId: input.sessionId })
          .where(and(eq(c.id, input.customerId), eq(c.pendingCheckoutNonce, input.nonce)))
          .run(),
      ).pipe(Effect.map((result) => rowsChanged(result) > 0)),

    abandonCheckout: (input) =>
      q("abandon_checkout", () =>
        db
          .update(c)
          .set(
            input.restore
              ? {
                  pendingCheckoutSessionId: input.restore.sessionId,
                  pendingCheckoutPlanId: input.restore.planId,
                  pendingCheckoutCurrency: input.restore.currency,
                  pendingCheckoutNonce: input.restore.nonce,
                  pendingCheckoutStartedAt: input.restore.startedAt,
                }
              : noPending,
          )
          .where(
            and(
              eq(c.id, input.customerId),
              eq(c.pendingCheckoutNonce, input.nonce),
              isNull(c.pendingCheckoutSessionId),
            ),
          )
          .run(),
      ).pipe(Effect.asVoid),

    clearCheckout: (input) =>
      q("clear_checkout", () =>
        db
          .update(c)
          .set(noPending)
          .where(and(eq(c.id, input.customerId), eq(c.pendingCheckoutSessionId, input.sessionId)))
          .run(),
      ).pipe(Effect.asVoid),

    markTrialUsed: (customerId, at) =>
      q("mark_trial_used", () =>
        db
          .update(c)
          .set({ trialUsedAt: at })
          .where(and(eq(c.id, customerId), isNull(c.trialUsedAt)))
          .run(),
      ).pipe(Effect.asVoid),

    findSubscription: (id) =>
      q("find_subscription", () =>
        db.select().from(s).where(eq(s.providerSubscriptionId, id)).limit(1).all(),
      ).pipe(Effect.map((rows) => (rows[0] ? toSubscription(rows[0]) : null))),

    listSubscriptions: (customerRef) =>
      q("list_subscriptions", () =>
        db.select().from(s).where(eq(s.customerRef, customerRef)).all(),
      ).pipe(Effect.map((rows) => rows.map(toSubscription))),

    upsertSubscription: (write, now) =>
      q("upsert_subscription", () => commitBatch(db, subscriptionWrites(write, now))),

    changeSubscription: (write, now) =>
      q("change_subscription", () =>
        commitBatchResults(db, [
          db
            .select({ status: s.status, fetchStartedAt: s.fetchStartedAt })
            .from(s)
            .where(eq(s.providerSubscriptionId, write.providerSubscriptionId)),
          ...subscriptionWrites(write, now),
        ]),
      ).pipe(
        Effect.map(([rows]) => {
          const [held] = rows as Pick<SubscriptionRecord, "status" | "fetchStartedAt">[];
          if (held === undefined) return { from: null, to: write.status };
          const refused = Temporal.Instant.compare(held.fetchStartedAt, write.fetchStartedAt) > 0;
          return refused || held.status === write.status
            ? null
            : { from: held.status, to: write.status };
        }),
      ),

    recordPaidPeriod: (input) =>
      q("record_paid_period", () =>
        commitBatch(db, [
          db
            .update(s)
            .set({ paidPeriodStart: input.start, paidPeriodEnd: input.end })
            .where(
              and(
                eq(s.providerSubscriptionId, input.providerSubscriptionId),
                or(isNull(s.paidPeriodEnd), lt(s.paidPeriodEnd, input.end)),
              ),
            ),
          markDirty(input.customerRef, input.now),
        ]),
      ),

    markReconciled: (id, at) =>
      q("mark_reconciled", () =>
        db.update(s).set({ reconciledAt: at }).where(eq(s.providerSubscriptionId, id)).run(),
      ).pipe(Effect.asVoid),

    listSubscriptionsToReconcile: (sel) =>
      q("list_subscriptions_to_reconcile", () =>
        db
          .select()
          .from(s)
          .where(
            and(
              or(isNull(s.reconciledAt), lt(s.reconciledAt, sel.attemptedBefore)),
              or(
                and(eq(s.status, "trialing"), lt(s.trialEnd, sel.now)),
                and(
                  LIVE_STATUS(s.status),
                  ne(s.status, "trialing"),
                  lt(s.currentPeriodEnd, sel.now),
                ),
                and(
                  eq(s.status, "active"),
                  gte(s.currentPeriodStart, sel.unconfirmedFrom),
                  lt(s.currentPeriodStart, sel.unconfirmedTo),
                  or(isNull(s.paidPeriodStart), lt(s.paidPeriodStart, s.currentPeriodStart)),
                ),
              ),
            ),
          )
          .orderBy(asc(s.reconciledAt))
          .limit(sel.limit)
          .all(),
      ).pipe(Effect.map((rows) => rows.map(toSubscription))),

    listGrants: (customerRef) =>
      q("list_grants", () =>
        db
          .select({
            customerRef: g.customerRef,
            featureId: g.featureId,
            source: g.source,
            grantedBy: g.grantedBy,
            expiresAt: g.expiresAt,
          })
          .from(g)
          .where(eq(g.customerRef, customerRef))
          .all(),
      ).pipe(Effect.map((rows) => rows.map((row): GrantRecord => ({ ...row, source: "comp" })))),

    upsertGrant: (grant, now) =>
      q("upsert_grant", () =>
        commitBatch(db, [
          db
            .insert(g)
            .values({ ...grant, createdAt: now })
            .onConflictDoUpdate({
              target: [g.customerRef, g.featureId],
              set: { source: grant.source, grantedBy: grant.grantedBy, expiresAt: grant.expiresAt },
            }),
          markDirty(grant.customerRef, now),
        ]),
      ),

    deleteGrant: (customerRef, featureId, now) => {
      const grant = and(eq(g.customerRef, customerRef), eq(g.featureId, featureId));
      return Effect.gen(function* () {
        const found = yield* q("find_grant", () =>
          db.select({ featureId: g.featureId }).from(g).where(grant).limit(1).all(),
        );
        yield* q("delete_grant", () =>
          commitBatch(db, [db.delete(g).where(grant), markDirty(customerRef, now)]),
        );
        return found.length > 0;
      });
    },

    claimEvent: (input) =>
      Effect.gen(function* () {
        const result = yield* q("claim_event", () =>
          db
            .insert(ev)
            .values({
              eventId: input.eventId,
              type: input.type,
              outcome: "processing",
              processingUntil: input.leaseUntil,
              receivedAt: input.now,
            })
            .onConflictDoUpdate({
              target: ev.eventId,
              set: { processingUntil: input.leaseUntil },
              setWhere: and(
                eq(ev.outcome, "processing"),
                or(isNull(ev.processingUntil), lte(ev.processingUntil, input.now)),
              ),
            })
            .run(),
        );
        if (rowsChanged(result) > 0) return "claimed" satisfies EventClaim;
        const rows = yield* q("find_event", () =>
          db
            .select({ outcome: ev.outcome })
            .from(ev)
            .where(eq(ev.eventId, input.eventId))
            .limit(1)
            .all(),
        );
        return rows[0]?.outcome === "processing" ? "held" : "done";
      }),

    finishEvent: (eventId, outcome, token) =>
      q("finish_event", () =>
        db
          .update(ev)
          .set({ outcome, processingUntil: null })
          .where(and(eq(ev.eventId, eventId), eq(ev.processingUntil, token)))
          .run(),
      ).pipe(Effect.asVoid),

    releaseEvent: (eventId, token) =>
      q("release_event", () =>
        db
          .update(ev)
          .set({ processingUntil: null })
          .where(
            and(
              eq(ev.eventId, eventId),
              eq(ev.outcome, "processing"),
              eq(ev.processingUntil, token),
            ),
          )
          .run(),
      ).pipe(Effect.asVoid),

    pruneEvents: (before, limit) =>
      q("prune_events", () =>
        db
          .delete(ev)
          .where(
            inArray(
              ev.eventId,
              db
                .select({ eventId: ev.eventId })
                .from(ev)
                .where(lt(ev.receivedAt, before))
                .orderBy(asc(ev.receivedAt))
                .limit(limit),
            ),
          )
          .run(),
      ).pipe(Effect.map(rowsChanged)),

    acquireAccess: (input) =>
      q("acquire_access", () =>
        db
          .update(c)
          .set({ accessLockUntil: input.until, accessVersion: nextVersion(input.now) })
          .where(
            and(
              eq(c.customerRef, input.customerRef),
              or(isNull(c.accessLockUntil), lte(c.accessLockUntil, input.now)),
            ),
          )
          .returning({ version: c.accessVersion })
          .all(),
      ).pipe(Effect.map((rows) => rows[0] ?? null)),

    completeAccess: (input) =>
      q("complete_access", () =>
        db
          .update(c)
          .set({
            accessLockUntil: null,
            nextAccessBoundaryAt: input.boundary,
            accessAppliedVersion: input.version,
          })
          .where(
            and(
              eq(c.customerRef, input.customerRef),
              eq(c.accessLockUntil, input.token),
              eq(c.accessVersion, input.version),
            ),
          )
          .run(),
      ).pipe(Effect.map((result) => rowsChanged(result) > 0)),

    releaseAccess: (input) =>
      q("release_access", () =>
        db
          .update(c)
          .set({
            accessLockUntil: null,
            nextAccessBoundaryAt: dueAfterFailure(input.dueAt, input.retry),
          })
          .where(and(eq(c.customerRef, input.customerRef), eq(c.accessLockUntil, input.token)))
          .run(),
      ).pipe(Effect.asVoid),

    markAccessDue: (input) =>
      q("mark_access_due", () =>
        db
          .update(c)
          .set({ nextAccessBoundaryAt: dueAfterFailure(input.dueAt, input.retry) })
          .where(eq(c.customerRef, input.customerRef))
          .run(),
      ).pipe(Effect.asVoid),

    listDueCustomers: (now, limit) =>
      q("list_due_customers", () =>
        db
          .select({ customerRef: c.customerRef })
          .from(c)
          .where(
            and(
              lte(c.nextAccessBoundaryAt, now),
              or(isNull(c.accessLockUntil), lte(c.accessLockUntil, now)),
            ),
          )
          .orderBy(asc(c.nextAccessBoundaryAt))
          .limit(limit)
          .all(),
      ).pipe(Effect.map((rows) => rows.map((row) => row.customerRef))),

    forgetCustomer: (input) =>
      Effect.gen(function* () {
        const held = and(
          eq(c.customerRef, input.customerRef),
          eq(c.accessLockUntil, input.token),
          input.providerCustomerId === null
            ? isNull(c.providerCustomerId)
            : eq(c.providerCustomerId, input.providerCustomerId),
        );
        const stillHeld = sql`EXISTS (SELECT 1 FROM ${c} WHERE ${held})`;
        yield* q("forget_customer", () =>
          commitBatch(db, [
            db.delete(g).where(and(eq(g.customerRef, input.customerRef), stillHeld)),
            db.delete(s).where(and(eq(s.customerRef, input.customerRef), stillHeld)),
            db.delete(c).where(held),
          ]),
        );
        const left = yield* findCustomerWhere(
          "find_customer",
          eq(c.customerRef, input.customerRef),
        );
        return left === null;
      }),
  };
  const { billingPurchases } = config.schema;
  return billingPurchases === undefined
    ? storage
    : { ...storage, purchases: createPurchaseStorage(db, billingPurchases, q) };
}
