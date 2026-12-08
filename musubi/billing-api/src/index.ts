/**
 * The Worker's handlers: `fetch` serves the Stripe webhook and nothing else,
 * `scheduled` runs the cron. The calls products make go through
 * `BillingService` in `entry.ts`, and osn-api's `forget` through
 * `BillingErasure` there, each over the same per-isolate billing instance.
 *
 * Kept apart from `entry.ts`, which imports `cloudflare:workers` and so loads
 * only on workerd; tests import this file.
 *
 * A Worker missing a binding, a secret or its return origins builds nothing:
 * the webhook answers 503 (Stripe retries for days, so deliveries land once
 * the secret is set) and every call over the binding answers `unavailable`.
 */

import { createD1Db } from "@shared/db-utils";
import { installWorkersTracing } from "@shared/observability/tracing";
import { Effect } from "effect";

import { createVendorBilling, type VendorBilling } from "./billing";
import { runCron } from "./cron";
import { runBilling } from "./runtime";
import type { ServiceDeps } from "./service";
import { createWebhookApp, type WebhookApp } from "./webhook";

export interface Env {
  readonly DB?: D1Database;
  readonly BILLING_STRIPE_SECRET_KEY?: string;
  readonly STRIPE_BILLING_WEBHOOK_SECRET?: string;
  /** Comma-separated origins Checkout and the portal may return a buyer to. */
  readonly BILLING_RETURN_ORIGINS?: string;
  /**
   * `true` turns checkout on; any other value, or none, leaves it off. On
   * production a test-mode key leaves it off too (`checkoutOn`).
   */
  readonly BILLING_CHECKOUT_ENABLED?: string;
  /** The portal configuration id `syncPlans` printed; Stripe's default when unset. */
  readonly BILLING_PORTAL_CONFIGURATION?: string;
  readonly OSN_ENV?: string;
}

interface Parts {
  readonly billing: VendorBilling;
  readonly deps: ServiceDeps;
  readonly app: WebhookApp;
}

/** Each env's parts, built on first use: one billing instance, and its catalogue cache, per isolate. */
const built = new WeakMap<Env, Parts | null>();

const REQUIRED = [
  "DB",
  "BILLING_STRIPE_SECRET_KEY",
  "STRIPE_BILLING_WEBHOOK_SECRET",
  "BILLING_RETURN_ORIGINS",
] as const;

/** A Stripe live-mode key, secret or restricted. */
const LIVE_MODE_KEY = /^(?:sk|rk)_live_/;

/**
 * Whether checkout is on: `BILLING_CHECKOUT_ENABLED` is `true`, and on
 * production the key is a live-mode one. Any other key there, a test-mode
 * one included, where Stripe's test cards would buy a paid plan, is logged
 * without its value and leaves checkout off.
 */
function checkoutOn(env: Env): boolean {
  if (env.BILLING_CHECKOUT_ENABLED !== "true") return false;
  if (env.OSN_ENV === "production" && !LIVE_MODE_KEY.test(env.BILLING_STRIPE_SECRET_KEY ?? "")) {
    void runBilling(
      Effect.logError("billing_api: checkout left off: no live-mode Stripe key on production"),
    );
    return false;
  }
  return true;
}

function build(env: Env): Parts | null {
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length > 0 || !env.DB) {
    void runBilling(
      Effect.logError("billing_api: configuration missing; serving nothing").pipe(
        Effect.annotateLogs({ missing: missing.join(",") }),
      ),
    );
    return null;
  }
  try {
    const billing = createVendorBilling({
      db: createD1Db(env.DB),
      secretKey: env.BILLING_STRIPE_SECRET_KEY ?? "",
      webhookSecret: env.STRIPE_BILLING_WEBHOOK_SECRET ?? "",
      returnOrigins: (env.BILLING_RETURN_ORIGINS ?? "")
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin !== ""),
      portalConfiguration: env.BILLING_PORTAL_CONFIGURATION || undefined,
    });
    return {
      billing,
      deps: {
        billing,
        checkoutEnabled: checkoutOn(env),
        run: runBilling,
      },
      app: createWebhookApp(billing, runBilling),
    };
  } catch {
    // `createBilling` throws only on its own options: here, a return origin
    // that is not an origin.
    void runBilling(Effect.logError("billing_api: configuration refused; serving nothing"));
    return null;
  }
}

function partsFor(env: Env): Parts | null {
  if (!built.has(env)) built.set(env, build(env));
  return built.get(env) ?? null;
}

/** The deps every call over the binding runs on; `null` when the Worker is misconfigured. */
export const serviceDepsFor = (env: Env): ServiceDeps | null => partsFor(env)?.deps ?? null;

/** The handlers read only `tracing` from the invocation's `ExecutionContext`. */
interface Invocation {
  readonly tracing?: unknown;
}

const handler = {
  async fetch(request: Request, env: Env, ctx: Invocation): Promise<Response> {
    // First, before anything can open a span.
    installWorkersTracing(ctx.tracing);
    const parts = partsFor(env);
    if (parts === null) return new Response(null, { status: 503 });
    return parts.app.handle(request);
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: Invocation): Promise<void> {
    installWorkersTracing(ctx.tracing);
    const parts = partsFor(env);
    if (parts === null) return;
    await runBilling(runCron(parts.billing, new Date(controller.scheduledTime)));
  },
} satisfies ExportedHandler<Env>;

export default handler;
