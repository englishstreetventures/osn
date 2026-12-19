import { createCounter } from "@shared/observability/metrics";

export const BILLING_WORKER_METRICS = {
  calls: "osn.billing_worker.calls",
  cronSteps: "osn.billing_worker.cron.steps",
} as const;

/** The methods `BillingService` exposes over the binding; `BillingErasure` exposes `forget` alone. */
export type BindingMethod =
  | "check"
  | "status"
  | "checkout"
  | "portal"
  | "catalogue"
  | "forget"
  | "products"
  | "purchase"
  | "purchaseStatus"
  | "completePurchase"
  | "refundPurchase"
  | "acknowledgePurchase";

/** Why a call over the binding answered `ok: false`. */
export type CallRefusal =
  | "invalid_ref"
  | "unknown_feature"
  | "unknown_plan"
  | "checkout_disabled"
  | "currency_refused"
  | "return_url_refused"
  | "already_subscribed"
  | "checkout_in_flight"
  | "plan_unavailable"
  | "no_billing_customer"
  | "unavailable";

/** Why a purchase call over the binding answered `ok: false`, beyond the {@link CallRefusal}s it shares. */
export type PurchaseRefusal =
  | "purchases_off"
  | "purchase_disabled"
  | "invalid_reference"
  | "invalid_status"
  | "unknown_product"
  | "product_unavailable"
  | "reference_used"
  | "retry_changed"
  | "purchase_unsettled"
  | "purchase_not_found"
  | "purchase_state_refused"
  | "acknowledgement_refused";

/** One cron run's steps, then the tick it drops for the purchases run, then that run. */
export type CronStep = "reconcile" | "sweep" | "prune" | "tick" | "purchases";

const calls = createCounter<{
  method: BindingMethod;
  outcome: "ok" | CallRefusal | PurchaseRefusal;
}>({
  name: BILLING_WORKER_METRICS.calls,
  description: "Calls over the billing binding by method and outcome",
  unit: "{call}",
});

const cronSteps = createCounter<{ step: CronStep; outcome: "ok" | "error" }>({
  name: BILLING_WORKER_METRICS.cronSteps,
  description: "Billing cron steps by step and outcome",
  unit: "{step}",
});

export const metricCall = (method: BindingMethod, outcome: "ok" | CallRefusal | PurchaseRefusal) =>
  calls.inc({ method, outcome });

export const metricCronStep = (step: CronStep, outcome: "ok" | "error") =>
  cronSteps.inc({ step, outcome });
