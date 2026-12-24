import type { Temporal } from "@shared/temporal";
import type { Effect } from "effect";

import type { BillingStorageError } from "../errors";
import type { PurchaseStatus } from "../products";

type E = BillingStorageError;

export interface PendingCheckout {
  readonly sessionId: string | null;
  readonly planId: string;
  readonly currency: string;
  readonly nonce: string;
  readonly startedAt: Temporal.Instant;
}

export interface CustomerRecord {
  readonly id: string;
  readonly customerRef: string;
  readonly providerCustomerId: string | null;
  readonly trialUsedAt: Temporal.Instant | null;
  readonly pendingCheckout: PendingCheckout | null;
  readonly nextAccessBoundaryAt: Temporal.Instant | null;
  readonly accessLockUntil: Temporal.Instant | null;
  readonly accessVersion: number;
  /** The access version the last completed application was decided at. */
  readonly accessAppliedVersion: number;
}

export interface SubscriptionRecord {
  readonly providerSubscriptionId: string;
  readonly customerRef: string;
  /** `null` when its price maps to no plan; such a subscription grants nothing. */
  readonly planId: string | null;
  readonly providerPriceId: string;
  readonly interval: string | null;
  readonly status: string;
  readonly currency: string;
  readonly currentPeriodStart: Temporal.Instant | null;
  readonly currentPeriodEnd: Temporal.Instant | null;
  readonly trialEnd: Temporal.Instant | null;
  readonly pastDueSince: Temporal.Instant | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly paidPeriodStart: Temporal.Instant | null;
  readonly paidPeriodEnd: Temporal.Instant | null;
  readonly fetchStartedAt: Temporal.Instant;
  readonly reconciledAt: Temporal.Instant | null;
}

/** A subscription's status before and after one write; `from` is `null` for a new row. */
export interface StatusChange {
  readonly from: string | null;
  readonly to: string;
}

/** A fresh read from the provider. `pastDueSince` is the storage's to keep. */
export type SubscriptionWrite = Omit<
  SubscriptionRecord,
  "pastDueSince" | "paidPeriodStart" | "paidPeriodEnd" | "reconciledAt"
>;

export interface GrantRecord {
  readonly customerRef: string;
  readonly featureId: string;
  readonly source: "comp";
  readonly grantedBy: string;
  readonly expiresAt: Temporal.Instant | null;
}

/** A later due time for a row whose application failed, valid only at `version`. */
export interface AccessRetry {
  readonly until: Temporal.Instant;
  readonly version: number;
}

export type EventClaim = "claimed" | "done" | "held";
export type EventOutcome = "processed" | "ignored";

export interface ReconcileSelection {
  readonly now: Temporal.Instant;
  readonly limit: number;
  /** Rows attempted at or after this are skipped. */
  readonly attemptedBefore: Temporal.Instant;
  /** An active period that started inside [from, to) and is not yet confirmed paid is due too. */
  readonly unconfirmedFrom: Temporal.Instant;
  readonly unconfirmedTo: Temporal.Instant;
}

export interface PurchaseRecord {
  readonly id: string;
  readonly consumer: string;
  /** The consumer's own id for the purchase; unique per consumer. */
  readonly reference: string;
  readonly productId: string;
  /** Upper-case ISO 4217, fixed when the purchase is first started. */
  readonly currency: string;
  /** Minor units, tax included, as Stripe read the paid session back. */
  readonly amountTotal: number | null;
  readonly amountTax: number | null;
  /** Refunds not made by billing, pending or succeeded, in minor units. Only rises. */
  readonly amountRefundedByPerson: number;
  /** The Stripe price every Checkout create for this purchase sends. */
  readonly priceId: string;
  /** The first 16 hex of SHA-256 over the success and cancel URLs the purchase was started with. */
  readonly returnHash: string;
  /** Whether every Checkout create for this purchase turns Stripe Tax on. */
  readonly automaticTax: boolean;
  readonly providerSessionId: string | null;
  readonly providerPaymentIntentId: string | null;
  readonly providerRefundId: string | null;
  readonly status: PurchaseStatus;
  /** The last status the consumer acknowledged; cleared by every status change. */
  readonly acknowledgedStatus: PurchaseStatus | null;
  /** When the Checkout page closes, in whole seconds: exactly the `expires_at` sent to Stripe. */
  readonly expiresAt: Temporal.Instant;
  readonly statusChangedAt: Temporal.Instant;
  /** When the purchase's change was last handed to its consumer. */
  readonly lastNotifiedAt: Temporal.Instant | null;
  /** When the cron next checks it; meaningful while `open`, `refunding`, or `refund_failed` with a refund pending. */
  readonly nextCheckAt: Temporal.Instant | null;
  readonly refundRequestedAt: Temporal.Instant | null;
  readonly refundAttempts: number;
  readonly createdAt: Temporal.Instant;
}

/** A new purchase. It starts `open`, due for the cron at `expiresAt`. */
export interface PurchaseInsert {
  readonly id: string;
  readonly consumer: string;
  readonly reference: string;
  readonly productId: string;
  readonly currency: string;
  readonly priceId: string;
  readonly returnHash: string;
  readonly automaticTax: boolean;
  readonly expiresAt: Temporal.Instant;
  readonly now: Temporal.Instant;
}

/** Columns a status change writes in its own statement. An omitted one keeps its value. */
export interface PurchaseColumns {
  /** Omitted, the acknowledgement is cleared. */
  readonly acknowledgedStatus?: PurchaseStatus;
  readonly providerPaymentIntentId?: string;
  readonly providerRefundId?: string;
  readonly amountTotal?: number;
  readonly amountTax?: number | null;
  readonly amountRefundedByPerson?: number;
  readonly refundRequestedAt?: Temporal.Instant;
  readonly nextCheckAt?: Temporal.Instant | null;
}

export interface PurchaseTransition {
  readonly id: string;
  /** The statuses the purchase may move from; any other leaves it unchanged. */
  readonly from: readonly PurchaseStatus[];
  readonly to: PurchaseStatus;
  readonly now: Temporal.Instant;
  /** When given, the purchase moves only while this is its stored session; `null`, only while it has none. */
  readonly sessionId?: string | null;
  readonly set?: PurchaseColumns;
}

export interface ResendSelection {
  readonly now: Temporal.Instant;
  readonly limit: number;
  /** For this long after its status changed, a purchase is due `earlyGapMs` after its last send. */
  readonly earlyWindowMs: number;
  readonly earlyGapMs: number;
  /** Afterwards, `lateGapMs` after its last send. */
  readonly lateGapMs: number;
}

export interface DueSelection {
  readonly now: Temporal.Instant;
  readonly limit: number;
  /** Where an `open` purchase's check moves to before it is made. */
  readonly openRetryAt: Temporal.Instant;
  /** Where a refund's check moves to before it is made. */
  readonly refundRetryAt: Temporal.Instant;
}

/**
 * One-off purchases. Every status write is a compare-and-set that names the
 * prior status, and stamps `status_changed_at` and `last_notified_at`.
 */
export interface PurchaseStorage {
  /**
   * Inserts the purchase, or answers the one already holding its consumer and
   * reference, in one statement. Concurrent calls agree on one row, which may
   * be another call's: compare what comes back.
   */
  insertPurchase(row: PurchaseInsert): Effect.Effect<PurchaseRecord, E>;
  findPurchase(input: {
    readonly consumer: string;
    readonly reference: string;
  }): Effect.Effect<PurchaseRecord | null, E>;
  /** The consumer's purchases under any of these references, in one read. */
  findPurchases(input: {
    readonly consumer: string;
    readonly references: readonly string[];
  }): Effect.Effect<readonly PurchaseRecord[], E>;
  findPurchaseById(id: string): Effect.Effect<PurchaseRecord | null, E>;
  findPurchaseByPaymentIntent(paymentIntentId: string): Effect.Effect<PurchaseRecord | null, E>;
  findPurchaseBySession(sessionId: string): Effect.Effect<PurchaseRecord | null, E>;
  /** Stores the Checkout session, only while `open` and holding none or this one. */
  setPurchaseSession(input: {
    readonly id: string;
    readonly sessionId: string;
  }): Effect.Effect<boolean, E>;
  /** The moved purchase, or `null` when its status or session no longer allowed the move. */
  transitionPurchase(input: PurchaseTransition): Effect.Effect<PurchaseRecord | null, E>;
  /** Raises the amount refunded by a person; never lowers it. */
  recordPersonRefund(input: {
    readonly id: string;
    readonly amount: number;
  }): Effect.Effect<boolean, E>;
  /**
   * Records the acknowledgement on the consumer's reference, only while the
   * status equals it and it is not recorded yet.
   */
  acknowledgePurchase(input: {
    readonly consumer: string;
    readonly reference: string;
    readonly status: PurchaseStatus;
  }): Effect.Effect<boolean, E>;
  /**
   * Deletes the consumer's purchase under this reference, only while it is
   * neither `open` nor `refunding`. True when a row was deleted.
   */
  forgetPurchase(input: {
    readonly consumer: string;
    readonly reference: string;
  }): Effect.Effect<boolean, E>;
  /**
   * Counts a refund create and moves the next check, only while `refunding`;
   * stores `refundId` only while none or the same one is stored.
   */
  recordRefundAttempt(input: {
    readonly id: string;
    readonly refundId: string | null;
    readonly nextCheckAt: Temporal.Instant;
  }): Effect.Effect<boolean, E>;
  /** Ends the cron's checks of a purchase, only while it holds `status`; nothing else changes. */
  stopPurchaseChecks(input: {
    readonly id: string;
    readonly status: PurchaseStatus;
  }): Effect.Effect<boolean, E>;
  /**
   * Selects up to `limit` purchases waiting on their consumer and due by their
   * gap, oldest send first, and stamps each one's send, in one statement.
   */
  claimPurchasesToResend(selection: ResendSelection): Effect.Effect<readonly PurchaseRecord[], E>;
  /**
   * Selects up to `limit` due purchases, earliest first, and moves each one's
   * next check by its status, in one statement, before any is acted on.
   */
  claimDuePurchases(selection: DueSelection): Effect.Effect<readonly PurchaseRecord[], E>;
}

export interface BillingStorage {
  /** Present exactly when the consumer migrated the purchases table. */
  readonly purchases?: PurchaseStorage;
  /** The customer's row, created when absent. Concurrent calls agree on one row. */
  ensureCustomer(customerRef: string, now: Temporal.Instant): Effect.Effect<CustomerRecord, E>;
  findCustomer(customerRef: string): Effect.Effect<CustomerRecord | null, E>;
  findCustomerByProviderId(providerCustomerId: string): Effect.Effect<CustomerRecord | null, E>;
  /** Sets the provider customer id only while it is unset. */
  setProviderCustomerId(customerId: string, providerCustomerId: string): Effect.Effect<boolean, E>;
  /** Starts a pending checkout, only while the stored nonce is still `expectedNonce`. */
  claimCheckout(input: {
    readonly customerId: string;
    readonly expectedNonce: string | null;
    readonly nonce: string;
    readonly planId: string;
    readonly currency: string;
    readonly now: Temporal.Instant;
  }): Effect.Effect<boolean, E>;
  /** Records the session a pending checkout created, only while its nonce still holds. */
  setCheckoutSession(input: {
    readonly customerId: string;
    readonly nonce: string;
    readonly sessionId: string;
  }): Effect.Effect<boolean, E>;
  /**
   * Drops a pending checkout that never got a session, only while it is still
   * this nonce; `restore` puts back the one it replaced.
   */
  abandonCheckout(input: {
    readonly customerId: string;
    readonly nonce: string;
    readonly restore?: PendingCheckout;
  }): Effect.Effect<void, E>;
  /** Clears the pending checkout when it is this session (matched by session id only). */
  clearCheckout(input: {
    readonly customerId: string;
    readonly sessionId: string;
  }): Effect.Effect<void, E>;
  markTrialUsed(customerId: string, at: Temporal.Instant): Effect.Effect<void, E>;

  findSubscription(providerSubscriptionId: string): Effect.Effect<SubscriptionRecord | null, E>;
  listSubscriptions(customerRef: string): Effect.Effect<readonly SubscriptionRecord[], E>;
  /** Writes unless a stored fetch started later; then marks the customer dirty. */
  upsertSubscription(write: SubscriptionWrite, now: Temporal.Instant): Effect.Effect<void, E>;
  /**
   * {@link BillingStorage.upsertSubscription}, answering the status change it
   * made, or `null` when it made none. It reads the status before in the
   * write's own batch, one query more, so two deliveries of one change are not
   * both told of it.
   */
  changeSubscription(
    write: SubscriptionWrite,
    now: Temporal.Instant,
  ): Effect.Effect<StatusChange | null, E>;
  /** Moves the paid period forward only; then marks the customer dirty. */
  recordPaidPeriod(input: {
    readonly providerSubscriptionId: string;
    readonly customerRef: string;
    readonly start: Temporal.Instant;
    readonly end: Temporal.Instant;
    readonly now: Temporal.Instant;
  }): Effect.Effect<void, E>;
  markReconciled(providerSubscriptionId: string, at: Temporal.Instant): Effect.Effect<void, E>;
  listSubscriptionsToReconcile(
    selection: ReconcileSelection,
  ): Effect.Effect<readonly SubscriptionRecord[], E>;

  listGrants(customerRef: string): Effect.Effect<readonly GrantRecord[], E>;
  /** Writes or replaces the grant; then marks the customer dirty. */
  upsertGrant(grant: GrantRecord, now: Temporal.Instant): Effect.Effect<void, E>;
  /** Removes the grant; then marks the customer dirty. Answers whether one existed. */
  deleteGrant(
    customerRef: string,
    featureId: string,
    now: Temporal.Instant,
  ): Effect.Effect<boolean, E>;

  /**
   * Claims an event: `done` when already processed, `held` while another
   * claim's lease runs. A won claim's `leaseUntil` is its token.
   */
  claimEvent(input: {
    readonly eventId: string;
    readonly type: string;
    readonly now: Temporal.Instant;
    readonly leaseUntil: Temporal.Instant;
  }): Effect.Effect<EventClaim, E>;
  /** Records the outcome, only while the claim is still the one `token` names. */
  finishEvent(
    eventId: string,
    outcome: EventOutcome,
    token: Temporal.Instant,
  ): Effect.Effect<void, E>;
  /**
   * Drops an unfinished claim so the next delivery can take it at once, only
   * while it is still the one `token` names.
   */
  releaseEvent(eventId: string, token: Temporal.Instant): Effect.Effect<void, E>;
  /** Deletes up to `limit` events received before `before`, oldest first, finished or not. */
  pruneEvents(before: Temporal.Instant, limit: number): Effect.Effect<number, E>;

  /**
   * Takes the customer's access lease when free or expired, raising the access
   * version and returning the raised value from the same statement; `null`
   * while another holds it. The lease's expiry is its token. A version only
   * rises and never falls below the clock (1,000 per millisecond).
   */
  acquireAccess(input: {
    readonly customerRef: string;
    readonly now: Temporal.Instant;
    readonly until: Temporal.Instant;
  }): Effect.Effect<{ readonly version: number } | null, E>;
  /**
   * Frees the lease, writes the next boundary and records `version` as applied,
   * only if no write landed since `version` was read.
   */
  completeAccess(input: {
    readonly customerRef: string;
    readonly token: Temporal.Instant;
    readonly version: number;
    readonly boundary: Temporal.Instant | null;
  }): Effect.Effect<boolean, E>;
  /**
   * Frees the lease if still held by `token`, leaving the row due at `dueAt` or
   * earlier. With `retry`, due at `retry.until` instead, so a row the sweep
   * could not apply goes behind the rows it has not tried yet; but only while
   * the access version is still `retry.version`: after a newer write the row
   * stays due at `dueAt`, so that write is applied without waiting.
   */
  releaseAccess(input: {
    readonly customerRef: string;
    readonly token: Temporal.Instant;
    readonly dueAt: Temporal.Instant;
    readonly retry: AccessRetry | null;
  }): Effect.Effect<void, E>;
  /** Leaves the lease to expire on its own; only marks the row due, as `releaseAccess` does. */
  markAccessDue(input: {
    readonly customerRef: string;
    readonly dueAt: Temporal.Instant;
    readonly retry: AccessRetry | null;
  }): Effect.Effect<void, E>;
  /** Customer refs whose boundary is due and whose lease is free, earliest first. */
  listDueCustomers(now: Temporal.Instant, limit: number): Effect.Effect<readonly string[], E>;

  /**
   * Deletes the customer's grants, subscriptions and row together, children
   * first, only while `token` still holds its access lease and the row's
   * provider customer id is still `providerCustomerId` (`null`: none), the one
   * the caller deleted at the provider. Otherwise nothing is deleted. Answers
   * whether no row is left for the ref.
   */
  forgetCustomer(input: {
    readonly customerRef: string;
    readonly token: Temporal.Instant;
    readonly providerCustomerId: string | null;
  }): Effect.Effect<boolean, E>;
}
