import { createCounter } from "@shared/observability/metrics";

export const BILLING_WORKER_METRICS = {
  calls: "osn.billing_worker.calls",
  cronSteps: "osn.billing_worker.cron.steps",
} as const;

/** The methods `BillingService` exposes over the binding; `BillingErasure` exposes `forget` alone. */
export type BindingMethod = "check" | "status" | "checkout" | "portal" | "catalogue" | "forget";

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

export type CronStep = "reconcile" | "sweep" | "prune";

const calls = createCounter<{ method: BindingMethod; outcome: "ok" | CallRefusal }>({
  name: BILLING_WORKER_METRICS.calls,
  description: "Calls over the billing binding by method and outcome",
  unit: "{call}",
});

const cronSteps = createCounter<{ step: CronStep; outcome: "ok" | "error" }>({
  name: BILLING_WORKER_METRICS.cronSteps,
  description: "Billing cron steps by step and outcome",
  unit: "{step}",
});

export const metricCall = (method: BindingMethod, outcome: "ok" | CallRefusal) =>
  calls.inc({ method, outcome });

export const metricCronStep = (step: CronStep, outcome: "ok" | "error") =>
  cronSteps.inc({ step, outcome });
