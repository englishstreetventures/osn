/**
 * The billing Worker's own metrics: the calls products make over the binding,
 * and the cron's steps. `@shared/billing` counts webhook deliveries, checkouts
 * and access checks itself (`osn.billing.*`), so nothing here repeats them.
 *
 * Every attribute is a closed string-literal union; no customer reference,
 * subscription or event id is ever one. On Workers the meter has no reader,
 * so these record nothing there, and every failure they count is also logged.
 */

import { createCounter } from "@shared/observability/metrics";

export const BILLING_API_METRICS = {
  calls: "musubi.billing_api.calls",
  cronSteps: "musubi.billing_api.cron.steps",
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
  name: BILLING_API_METRICS.calls,
  description: "Calls over the billing binding by method and outcome",
  unit: "{call}",
});

const cronSteps = createCounter<{ step: CronStep; outcome: "ok" | "error" }>({
  name: BILLING_API_METRICS.cronSteps,
  description: "Billing cron steps by step and outcome",
  unit: "{step}",
});

export const metricCall = (method: BindingMethod, outcome: "ok" | CallRefusal) =>
  calls.inc({ method, outcome });

export const metricCronStep = (step: CronStep, outcome: "ok" | "error") =>
  cronSteps.inc({ step, outcome });
