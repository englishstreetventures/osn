import {
  createCounter,
  createHistogram,
  LATENCY_BUCKETS_SECONDS,
} from "@shared/observability/metrics";

import { isKnownStatus, type AccessReason, type KnownStatus } from "./policy";
import { isPurchaseStatus, type PurchaseStatus, type WaitingStatus } from "./products";

export const BILLING_METRICS = {
  checkoutStarted: "osn.billing.checkout.started",
  portalOpened: "osn.billing.portal.opened",
  webhookReceived: "osn.billing.webhook.received",
  subscriptionTransitions: "osn.billing.subscription.transitions",
  accessChecked: "osn.billing.access.checked",
  accessApplied: "osn.billing.access.applied",
  providerRequestDuration: "osn.billing.provider.request.duration",
  reconcileSubscriptions: "osn.billing.reconcile.subscriptions",
  purchaseStarted: "osn.billing.purchase.started",
  purchaseTransitions: "osn.billing.purchase.transitions",
  refundOutcomes: "osn.billing.refund.outcomes",
  purchaseNotify: "osn.billing.purchase.notify",
  purchaseResend: "osn.billing.purchase.resend",
  purchaseStuck: "osn.billing.purchase.stuck",
} as const;

const HANDLED_EVENT_TYPES = [
  "refund.failed",
  "charge.refunded",
  "checkout.session.completed",
  "checkout.session.expired",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.trial_will_end",
  "invoice.paid",
  "invoice.payment_failed",
] as const;
type HandledEventType = (typeof HANDLED_EVENT_TYPES)[number];
const HANDLED: ReadonlySet<string> = new Set(HANDLED_EVENT_TYPES);
const isHandledEventType = (type: string): type is HandledEventType => HANDLED.has(type);

type EventTypeAttr = HandledEventType | "other";
export const bucketEventType = (type: string): EventTypeAttr =>
  isHandledEventType(type) ? type : "other";

type StatusAttr = KnownStatus | "none" | "other";
export const bucketStatus = (status: string | null): StatusAttr =>
  status === null ? "none" : isKnownStatus(status) ? status : "other";

type PurchaseStatusAttr = PurchaseStatus | "none" | "other";
export const bucketPurchaseStatus = (status: string | null): PurchaseStatusAttr =>
  status === null ? "none" : isPurchaseStatus(status) ? status : "other";

/** Every Stripe call the package makes, runtime and sync. */
export type StripeOp =
  | "create_customer"
  | "delete_customer"
  | "list_prices"
  | "create_checkout_session"
  | "retrieve_checkout_session"
  | "expire_checkout_session"
  | "create_refund"
  | "list_refunds"
  | "retrieve_refund"
  | "retrieve_payment_intent"
  | "create_portal_session"
  | "retrieve_subscription"
  | "retrieve_invoice"
  | "retrieve_product"
  | "create_product"
  | "update_product"
  | "create_price"
  | "update_price"
  | "list_portal_configurations"
  | "create_portal_configuration"
  | "update_portal_configuration";

export type ProviderOutcome =
  | "ok"
  | "rejected"
  | "timeout"
  | "unreachable"
  | "unreadable"
  | "unexpected";

export type CheckoutOutcome =
  | "created"
  | "reused"
  | "already_subscribed"
  | "in_flight"
  | "currency_not_offered"
  | "plan_unavailable"
  | "return_url_refused"
  | "error";
type PortalOutcome = "opened" | "no_customer" | "return_url_refused" | "error";
export type WebhookOutcome =
  | "processed"
  | "ignored"
  | "duplicate"
  | "refused_connect"
  | "invalid_signature"
  | "too_large"
  | "lease_held"
  | "selling_off"
  | "error";
export type AccessSource = "webhook" | "sweep" | "reconcile" | "grant" | "reapply";
type AccessAppliedOutcome = "applied" | "busy" | "hook_failed" | "error";
type ReconcileOutcome = "refreshed" | "missing" | "error";
export type PurchaseOutcome =
  | "created"
  | "reused"
  | "unknown_product"
  | "return_url_refused"
  | "product_unavailable"
  | "reference_used"
  | "retry_changed"
  | "unsettled"
  | "error";
export type PurchaseTrigger = "purchase" | "replace" | "webhook" | "complete" | "refund" | "cron";
export type RefundOutcome =
  | "succeeded"
  | "pending"
  | "failed"
  | "retry"
  | "adopted"
  | "gave_up"
  | "returned"
  | "person_full"
  | "person_partial"
  | "person_failed"
  | "listing_truncated";
export type NotifySource = "transition" | "resend";
export type NotifyOutcome = "sent" | "failed" | "timeout" | "deferred";

const checkoutStarted = createCounter<{ outcome: CheckoutOutcome }>({
  name: BILLING_METRICS.checkoutStarted,
  description: "Subscription checkout attempts by outcome",
  unit: "{attempt}",
});
const portalOpened = createCounter<{ outcome: PortalOutcome }>({
  name: BILLING_METRICS.portalOpened,
  description: "Billing portal session requests by outcome",
  unit: "{attempt}",
});
const webhookReceived = createCounter<{ type: EventTypeAttr; outcome: WebhookOutcome }>({
  name: BILLING_METRICS.webhookReceived,
  description: "Billing webhook deliveries by event type and outcome",
  unit: "{event}",
});
const subscriptionTransitions = createCounter<{ from: StatusAttr; to: StatusAttr }>({
  name: BILLING_METRICS.subscriptionTransitions,
  description: "Stored subscription status changes",
  unit: "{transition}",
});
const accessChecked = createCounter<{ reason: AccessReason; allowed: "true" | "false" }>({
  name: BILLING_METRICS.accessChecked,
  description: "Feature access checks by deciding reason",
  unit: "{check}",
});
const accessApplied = createCounter<{ source: AccessSource; outcome: AccessAppliedOutcome }>({
  name: BILLING_METRICS.accessApplied,
  description: "onAccess applications by caller and outcome",
  unit: "{application}",
});
const providerRequestDuration = createHistogram<{ op: StripeOp; outcome: ProviderOutcome }>({
  name: BILLING_METRICS.providerRequestDuration,
  description: "Billing provider call duration by operation and outcome",
  unit: "s",
  boundaries: LATENCY_BUCKETS_SECONDS,
});
const reconcileSubscriptions = createCounter<{ outcome: ReconcileOutcome }>({
  name: BILLING_METRICS.reconcileSubscriptions,
  description: "Subscriptions re-fetched by reconcile, by outcome",
  unit: "{subscription}",
});

const purchaseStarted = createCounter<{ outcome: PurchaseOutcome }>({
  name: BILLING_METRICS.purchaseStarted,
  description: "One-off purchase starts by outcome",
  unit: "{attempt}",
});
const purchaseTransitions = createCounter<{
  from: PurchaseStatusAttr;
  to: PurchaseStatusAttr;
  trigger: PurchaseTrigger;
}>({
  name: BILLING_METRICS.purchaseTransitions,
  description: "Stored purchase status changes by trigger",
  unit: "{transition}",
});
const refundOutcomes = createCounter<{ outcome: RefundOutcome }>({
  name: BILLING_METRICS.refundOutcomes,
  description: "Purchase refunds and refunds found at the provider, by outcome",
  unit: "{refund}",
});
const purchaseNotify = createCounter<{ source: NotifySource; outcome: NotifyOutcome }>({
  name: BILLING_METRICS.purchaseNotify,
  description: "onPurchaseChanges calls by source and outcome",
  unit: "{call}",
});
const purchaseResend = createCounter<{ status: WaitingStatus }>({
  name: BILLING_METRICS.purchaseResend,
  description: "Purchase changes sent again to a consumer that has not acknowledged them",
  unit: "{purchase}",
});
const purchaseStuck = createCounter<{ status: WaitingStatus }>({
  name: BILLING_METRICS.purchaseStuck,
  description: "Purchases still unacknowledged past the stuck threshold, counted at each re-send",
  unit: "{purchase}",
});

export const metricCheckout = (outcome: CheckoutOutcome) => checkoutStarted.inc({ outcome });
export const metricPurchaseStarted = (outcome: PurchaseOutcome) => purchaseStarted.inc({ outcome });
export const metricPurchaseTransition = (
  from: PurchaseStatus | null,
  to: PurchaseStatus,
  trigger: PurchaseTrigger,
) =>
  purchaseTransitions.inc({
    from: bucketPurchaseStatus(from),
    to: bucketPurchaseStatus(to),
    trigger,
  });
export const metricRefund = (outcome: RefundOutcome) => refundOutcomes.inc({ outcome });
export const metricPurchaseNotify = (source: NotifySource, outcome: NotifyOutcome) =>
  purchaseNotify.inc({ source, outcome });
export const metricPurchaseResend = (status: WaitingStatus) => purchaseResend.inc({ status });
export const metricPurchaseStuck = (status: WaitingStatus) => purchaseStuck.inc({ status });
export const metricPortal = (outcome: PortalOutcome) => portalOpened.inc({ outcome });
export const metricWebhook = (type: string, outcome: WebhookOutcome) =>
  webhookReceived.inc({ type: bucketEventType(type), outcome });
export const metricTransition = (from: string | null, to: string) =>
  subscriptionTransitions.inc({ from: bucketStatus(from), to: bucketStatus(to) });
export const metricAccessChecked = (reason: AccessReason, allowed: boolean) =>
  accessChecked.inc({ reason, allowed: allowed ? "true" : "false" });
export const metricAccessApplied = (source: AccessSource, outcome: AccessAppliedOutcome) =>
  accessApplied.inc({ source, outcome });
export const metricProviderRequest = (op: StripeOp, outcome: ProviderOutcome, seconds: number) =>
  providerRequestDuration.record(seconds, { op, outcome });
export const metricReconcile = (outcome: ReconcileOutcome) =>
  reconcileSubscriptions.inc({ outcome });
