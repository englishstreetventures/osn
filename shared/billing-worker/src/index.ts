import type { AnyPlan, AnyProduct, Billing, FeatureIdOf, PlanIdOf } from "@shared/billing";
import { createD1Db } from "@shared/db-utils";
import { installWorkersTracing } from "@shared/observability/tracing";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { createWorkerBilling, type BillingPurchases } from "./billing";
import type { BillingCatalogue } from "./catalogue";
import { runCron, type CronBilling } from "./cron";
import {
  handleQueueBatch,
  PURCHASE_TUNING,
  sendTick,
  type PurchaseMessage,
  type PurchaseRunBilling,
  type TickMessage,
} from "./purchase-queue";
import { makeRunBilling } from "./runtime";
import type { ServiceDeps, ServicePurchases } from "./service";
import { createWebhookApp, type WebhookApp } from "./webhook";

export type { BillingCatalogue } from "./catalogue";
export type { PurchaseMessage, TickMessage } from "./purchase-queue";

export interface Env {
  readonly DB?: D1Database;
  readonly BILLING_STRIPE_SECRET_KEY?: string;
  readonly STRIPE_BILLING_WEBHOOK_SECRET?: string;
  /** Comma-separated origins Checkout and the portal may return a buyer to. */
  readonly BILLING_RETURN_ORIGINS?: string;
  /**
   * `true` turns checkout on; any other value, or none, leaves it off. A
   * test-mode key leaves it off too unless `OSN_ENV` is `dev` or `local`.
   */
  readonly BILLING_CHECKOUT_ENABLED?: string;
  /** The portal configuration id `syncPlans` printed; Stripe's default when unset. */
  readonly BILLING_PORTAL_CONFIGURATION?: string;
  /**
   * `true` turns `purchase` on; any other value, or none, leaves it off. A
   * test-mode key leaves it off too unless `OSN_ENV` is `dev` or `local`. The
   * other purchase calls answer either way.
   */
  readonly BILLING_PURCHASE_ENABLED?: string;
  /** Comma-separated origins a purchase may return a buyer to; none sells nothing. */
  readonly BILLING_PURCHASE_RETURN_ORIGINS?: string;
  /** The consumer's queue each purchase change goes to; unbound sells nothing. */
  readonly BILLING_EVENTS?: Queue<PurchaseMessage>;
  /** The queue the cron drops a tick on, which the Worker consumes to run the purchases run; unbound sells nothing. */
  readonly BILLING_TICK?: Queue<TickMessage>;
  /** The tier: only `dev` and `local` may turn checkout or purchase on with a test-mode key. */
  readonly OSN_ENV?: string;
}

interface Parts<PlanId extends string, FeatureId extends string, ProductId extends string> {
  readonly billing: CronBilling &
    PurchaseRunBilling &
    Pick<Billing<string, string>, "handleWebhook">;
  readonly deps: ServiceDeps<PlanId, FeatureId, ProductId>;
  readonly tick: Pick<Queue<TickMessage>, "send"> | null;
  app: WebhookApp | undefined;
}

/** The handlers read only `tracing` from the invocation's `ExecutionContext`. */
interface Invocation {
  readonly tracing?: unknown;
}

/** The Worker's default export: Stripe's webhook, the cron, and the tick queue's consumer. */
export interface BillingHandler {
  fetch(request: Request, env: Env, ctx: Invocation): Promise<Response>;
  scheduled(controller: ScheduledController, env: Env, ctx: Invocation): Promise<void>;
  queue(batch: MessageBatch<unknown>, env: Env, ctx: Invocation): Promise<void>;
}

/** One billing Worker: its default export, and the deps every call over a binding runs on. */
export interface BillingWorker<
  PlanId extends string = string,
  FeatureId extends string = string,
  ProductId extends string = string,
> {
  readonly handler: BillingHandler;
  /** The deps every call over the binding runs on; `null` when the Worker is misconfigured. */
  readonly serviceDepsFor: (env: Env) => ServiceDeps<PlanId, FeatureId, ProductId> | null;
}

const REQUIRED = [
  "DB",
  "BILLING_STRIPE_SECRET_KEY",
  "STRIPE_BILLING_WEBHOOK_SECRET",
  "BILLING_RETURN_ORIGINS",
] as const;

const LIVE_MODE_KEY = /^(?:sk|rk)_live_/;

const TEST_KEY_TIERS: ReadonlySet<string> = new Set(["dev", "local"]);

const productsOf = <Products extends readonly AnyProduct[]>(
  sale: NonNullable<BillingCatalogue<readonly AnyPlan[], Products>["purchases"]>,
  origins: readonly string[],
): Products | null => {
  try {
    return sale.products(origins);
  } catch {
    return null;
  }
};

const originsOf = (list: string | undefined): string[] =>
  (list ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin !== "");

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
): BillingWorker<PlanIdOf<Plans>, FeatureIdOf<Plans>, Products[number]["id"]> {
  type Built = Parts<PlanIdOf<Plans>, FeatureIdOf<Plans>, Products[number]["id"]>;
  const runBilling = makeRunBilling(catalogue.serviceName);
  const built = new WeakMap<Env, Built | null>();

  function liveOn(name: "checkout" | "purchase", flag: string | undefined, env: Env): boolean {
    if (flag !== "true") return false;
    if (
      !TEST_KEY_TIERS.has(env.OSN_ENV ?? "") &&
      !LIVE_MODE_KEY.test(env.BILLING_STRIPE_SECRET_KEY ?? "")
    ) {
      void runBilling(
        Effect.logError(
          `billing_api: ${name} left off: no live-mode Stripe key outside dev and local`,
        ),
      );
      return false;
    }
    return true;
  }

  function purchasesFor(env: Env): BillingPurchases<Products> | undefined {
    const sale = catalogue.purchases;
    if (sale === undefined) return undefined;
    const origins = originsOf(env.BILLING_PURCHASE_RETURN_ORIGINS);
    if (
      env.BILLING_EVENTS === undefined ||
      env.BILLING_TICK === undefined ||
      origins.length === 0
    ) {
      void runBilling(
        Effect.logInfo("billing_api: purchases off; selling nothing").pipe(
          Effect.annotateLogs({
            events: env.BILLING_EVENTS !== undefined,
            tick: env.BILLING_TICK !== undefined,
            returnOrigins: origins.length,
          }),
        ),
      );
      return undefined;
    }
    const products = productsOf(sale, origins);
    if (products?.every((product) => product.consumer === sale.consumer)) {
      return { products, events: env.BILLING_EVENTS };
    }
    void runBilling(Effect.logError("billing_api: products refused; selling nothing"));
    return undefined;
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
    const db = createD1Db(env.DB);
    const billingWith = (purchases: BillingPurchases<Products> | undefined) => {
      try {
        return createWorkerBilling(
          catalogue,
          {
            db,
            secretKey: env.BILLING_STRIPE_SECRET_KEY ?? "",
            webhookSecret: env.STRIPE_BILLING_WEBHOOK_SECRET ?? "",
            returnOrigins: originsOf(env.BILLING_RETURN_ORIGINS),
            portalConfiguration: env.BILLING_PORTAL_CONFIGURATION || undefined,
            purchases,
          },
          { tuning: PURCHASE_TUNING },
        );
      } catch {
        return null;
      }
    };
    const purchases = purchasesFor(env);
    let billing = billingWith(purchases);
    let selling = purchases !== undefined;
    if (billing === null && selling) {
      billing = billingWith(undefined);
      selling = false;
      if (billing !== null) {
        void runBilling(Effect.logError("billing_api: products refused; selling nothing"));
      }
    }
    if (billing === null) {
      void runBilling(Effect.logError("billing_api: configuration refused; serving nothing"));
      return null;
    }
    const consumer = catalogue.purchases?.consumer;
    return {
      billing,
      deps: {
        billing,
        currencies: catalogue.currencies,
        checkoutEnabled: liveOn("checkout", env.BILLING_CHECKOUT_ENABLED, env),
        purchases:
          selling && consumer !== undefined
            ? (billing.forConsumer(consumer) as ServicePurchases<Products[number]["id"]>)
            : null,
        purchaseEnabled: liveOn("purchase", env.BILLING_PURCHASE_ENABLED, env),
        run: runBilling,
      },
      tick: selling ? (env.BILLING_TICK ?? null) : null,
      app: undefined,
    };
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
      parts.app ??= createWebhookApp(parts.billing, runBilling);
      return parts.app.handle(request);
    },

    async scheduled(controller: ScheduledController, env: Env, ctx: Invocation): Promise<void> {
      installWorkersTracing(ctx.tracing);
      const parts = partsFor(env);
      if (parts === null) return;
      const tick = parts.tick === null ? undefined : sendTick(parts.tick, controller.scheduledTime);
      const now = Temporal.Instant.fromEpochMilliseconds(controller.scheduledTime);
      await runBilling(runCron(parts.billing, now, { tick }));
    },

    async queue(batch: MessageBatch<unknown>, env: Env, ctx: Invocation): Promise<void> {
      installWorkersTracing(ctx.tracing);
      const parts = partsFor(env);
      const selling = parts !== null && parts.tick !== null;
      await runBilling(handleQueueBatch(selling ? parts.billing : null, batch));
    },
  } satisfies ExportedHandler<Env> & BillingHandler;

  return { handler, serviceDepsFor: (env) => partsFor(env)?.deps ?? null };
}
