import type { AnyPlan, AnyProduct, FeatureIdOf, PlanIdOf } from "@shared/billing";
import { createD1Db } from "@shared/db-utils";
import { installWorkersTracing } from "@shared/observability/tracing";
import { Effect } from "effect";

import { createWorkerBilling } from "./billing";
import type { BillingCatalogue } from "./catalogue";
import { runCron, type CronBilling } from "./cron";
import { makeRunBilling } from "./runtime";
import type { ServiceDeps } from "./service";
import { createWebhookApp, type WebhookApp } from "./webhook";

export type { BillingCatalogue } from "./catalogue";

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

interface Parts<PlanId extends string, FeatureId extends string> {
  readonly billing: CronBilling;
  readonly deps: ServiceDeps<PlanId, FeatureId>;
  readonly app: WebhookApp;
}

/** The handlers read only `tracing` from the invocation's `ExecutionContext`. */
interface Invocation {
  readonly tracing?: unknown;
}

/** The Worker's default export: Stripe's webhook, and the cron. */
export interface BillingHandler {
  fetch(request: Request, env: Env, ctx: Invocation): Promise<Response>;
  scheduled(controller: ScheduledController, env: Env, ctx: Invocation): Promise<void>;
}

/** One billing Worker: its default export, and the deps every call over a binding runs on. */
export interface BillingWorker<PlanId extends string = string, FeatureId extends string = string> {
  readonly handler: BillingHandler;
  /** The deps every call over the binding runs on; `null` when the Worker is misconfigured. */
  readonly serviceDepsFor: (env: Env) => ServiceDeps<PlanId, FeatureId> | null;
}

const REQUIRED = [
  "DB",
  "BILLING_STRIPE_SECRET_KEY",
  "STRIPE_BILLING_WEBHOOK_SECRET",
  "BILLING_RETURN_ORIGINS",
] as const;

const LIVE_MODE_KEY = /^(?:sk|rk)_live_/;

/**
 * The billing Worker selling `catalogue`. Call it once, at module load of the
 * entry: it builds the Worker's one `ManagedRuntime`, and each `env` gets its
 * billing built once, on first use. Imports no `cloudflare:workers`, so tests
 * load it; `./entrypoints` makes the binding's classes from what it returns.
 */
export function createBillingWorker<
  const Plans extends readonly AnyPlan[],
  const Products extends readonly AnyProduct[] = readonly [],
>(
  catalogue: BillingCatalogue<Plans, Products>,
): BillingWorker<PlanIdOf<Plans>, FeatureIdOf<Plans>> {
  type Built = Parts<PlanIdOf<Plans>, FeatureIdOf<Plans>>;
  const runBilling = makeRunBilling(catalogue.serviceName);
  const built = new WeakMap<Env, Built | null>();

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

  function build(env: Env): Built | null {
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
      const billing = createWorkerBilling(catalogue, {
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
          currencies: catalogue.currencies,
          checkoutEnabled: checkoutOn(env),
          run: runBilling,
        },
        app: createWebhookApp(billing, runBilling),
      };
    } catch {
      void runBilling(Effect.logError("billing_api: configuration refused; serving nothing"));
      return null;
    }
  }

  function partsFor(env: Env): Built | null {
    if (!built.has(env)) built.set(env, build(env));
    return built.get(env) ?? null;
  }

  const handler = {
    async fetch(request: Request, env: Env, ctx: Invocation): Promise<Response> {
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
  } satisfies ExportedHandler<Env> & BillingHandler;

  return { handler, serviceDepsFor: (env) => partsFor(env)?.deps ?? null };
}
