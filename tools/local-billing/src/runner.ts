import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { plans, products } from "@cire/billing/plans";
import {
  createLocalStripe,
  pricesOf,
  type LocalStripe,
  type LocalStripeStore,
} from "@tools/local-stripe";
import { Miniflare, Request as MiniflareRequest, Response as MiniflareResponse } from "miniflare";

import {
  billingCompatibility,
  buildBillingBundle,
  BUNDLE_MANIFEST,
  readBundle,
  type BillingBundle,
} from "./bundle";
import type { LocalBillingConfig } from "./config";
import { createLocalRoutes, type BillingCall, type OutboxEntry } from "./local";
import { applyMigrations } from "./migrations";
import { stripeOutbound } from "./outbound";
import { BRIDGE_SCRIPT, BRIDGED_METHODS, SINK_SCRIPT } from "./workers";

export { MigrationFailed } from "./migrations";
export { readConfig, ConfigRefused, type LocalBillingConfig } from "./config";
export type { BillingCall, OutboxEntry } from "./local";

/** The id of the billing Worker's D1 database, under the state directory's `d1/`. */
export const BILLING_D1_ID = "billing-db-local";

const CRON = "*/15 * * * *";

const CRON_MS = 15 * 60_000;

const EVENTS_QUEUE = "billing-events-cire-local";
const TICK_QUEUE = "billing-tick-local";

/** Where the billing D1 is kept under a state directory. */
export const d1PersistDir = (stateDir: string): string => join(stateDir, "d1");

/** Where local Stripe's objects are kept under a state directory, beside the D1 that names them. */
export const stripeStatePath = (stateDir: string): string => join(stateDir, "stripe.json");

const fileStore = (path: string): LocalStripeStore => ({
  load: () => (existsSync(path) ? readFileSync(path, "utf8") : null),
  save: (state) => {
    writeFileSync(`${path}.next`, state);
    renameSync(`${path}.next`, path);
  },
});

/** A running local billing Worker. */
export interface LocalBilling {
  /** The bridge's origin: `POST <url>/<method>`, `POST <url>/webhook`, `<url>/__local/*`. */
  readonly url: string;
  readonly miniflare: Miniflare;
  readonly stripe: LocalStripe;
  /** The migration files this boot applied. */
  readonly applied: readonly string[];
  readonly calls: readonly BillingCall[];
  readonly events: readonly OutboxEntry[];
  stop(): Promise<void>;
}

const toMiniflare = async (answer: Response): Promise<MiniflareResponse> =>
  new MiniflareResponse(await answer.arrayBuffer(), {
    status: answer.status,
    headers: [...answer.headers],
  });

const warn = (line: string) => {
  process.stderr.write(`local-billing: ${line}\n`);
};

async function bundleFor(config: LocalBillingConfig): Promise<BillingBundle> {
  if (config.bundleDir !== null) {
    const reused = readBundle(config.bundleDir);
    if (reused === null) {
      throw new Error(
        `BILLING_LOCAL_BUNDLE_DIR holds no ${BUNDLE_MANIFEST}; unset it to build one`,
      );
    }
    return reused;
  }
  const dir = join(config.stateDir, "bundle");
  await buildBillingBundle(dir);
  const built = readBundle(dir);
  if (built === null) throw new Error(`the billing bundle in ${dir} has no manifest`);
  return built;
}

/**
 * Starts Cire's billing Worker, the bundle the cire stack deploys, in workerd
 * through Miniflare: a bridge in front, the Worker on its own D1 and queues
 * with its outbound fetch held to local Stripe, and a sink for its events
 * queue. Local Stripe's objects are kept in the state directory beside the
 * D1. The webhook signing secret is drawn at each boot and shared with local
 * Stripe alone. Applies the Worker's migrations before it answers.
 */
export async function startLocalBilling(config: LocalBillingConfig): Promise<LocalBilling> {
  mkdirSync(config.stateDir, { recursive: true });
  const bundle = await bundleFor(config);
  const compatibility = billingCompatibility();
  const secret = randomBytes(32).toString("hex");
  const webhookSecret = `whsec_${randomBytes(32).toString("hex")}`;
  const stripe = createLocalStripe({
    prices: pricesOf(plans, products),
    webhookSecret,
    idTag: Date.now().toString(36),
    store: fileStore(stripeStatePath(config.stateDir)),
    deliver: async (body, signature) => {
      const answer = await miniflare.dispatchFetch("http://localhost/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "stripe-signature": signature },
        body,
      });
      await answer.arrayBuffer();
      return answer.status;
    },
  });

  const scheduled = async (): Promise<string> => {
    stripe.sweep();
    const billing = await miniflare.getWorker("billing");
    const result = await billing.scheduled({ scheduledTime: new Date(), cron: CRON });
    return result.outcome;
  };

  let migrated = false;
  const local = createLocalRoutes({
    secret,
    ready: () => migrated,
    stripe,
    scheduled,
    eventsUrl: config.eventsUrl,
  });
  const outbound = stripeOutbound(stripe, config.secretKey);

  const miniflare = new Miniflare({
    host: config.host,
    port: config.port,
    d1Persist: d1PersistDir(config.stateDir),
    cf: false,
    workers: [
      {
        name: "bridge",
        modules: true,
        script: BRIDGE_SCRIPT,
        compatibilityDate: compatibility.date,
        bindings: { LOCAL_SECRET: secret, METHODS: [...BRIDGED_METHODS] },
        serviceBindings: {
          BILLING: { name: "billing", entrypoint: "BillingService" },
          ERASURE: { name: "billing", entrypoint: "BillingErasure" },
          WEBHOOK: "billing",
          LOCAL: async (request: MiniflareRequest) => toMiniflare(await local.handle(request)),
        },
      },
      {
        name: "billing",
        modulesRoot: bundle.root,
        modules: bundle.modules.map((path) => ({ type: "ESModule" as const, path })),
        compatibilityDate: compatibility.date,
        compatibilityFlags: compatibility.flags,
        d1Databases: { DB: BILLING_D1_ID },
        queueProducers: { BILLING_EVENTS: EVENTS_QUEUE, BILLING_TICK: TICK_QUEUE },
        queueConsumers: {
          [TICK_QUEUE]: { maxBatchSize: 10, maxRetries: 0, maxBatchTimeout: 1 },
        },
        bindings: {
          OSN_ENV: "local",
          BILLING_STRIPE_SECRET_KEY: config.secretKey,
          STRIPE_BILLING_WEBHOOK_SECRET: webhookSecret,
          BILLING_RETURN_ORIGINS: config.returnOrigins,
          BILLING_CHECKOUT_ENABLED: "true",
          BILLING_PURCHASE_ENABLED: "true",
          BILLING_PURCHASE_RETURN_ORIGINS: config.purchaseReturnOrigins,
        },
        outboundService: async (request: MiniflareRequest) => toMiniflare(await outbound(request)),
      },
      {
        name: "sink",
        modules: true,
        script: SINK_SCRIPT,
        compatibilityDate: compatibility.date,
        bindings: { LOCAL_SECRET: secret },
        serviceBindings: {
          LOCAL: async (request: MiniflareRequest) => toMiniflare(await local.handle(request)),
        },
        queueConsumers: {
          [EVENTS_QUEUE]: { maxBatchSize: 4, maxRetries: 5, retryDelay: 1, maxBatchTimeout: 1 },
        },
      },
    ],
  });

  let applied: string[];
  let url: URL;
  try {
    url = await miniflare.ready;
    applied = await applyMigrations(
      await miniflare.getD1Database("DB", "billing"),
      config.migrationsDir,
    );
    migrated = true;
  } catch (error) {
    stripe.close();
    await miniflare.dispose();
    throw error;
  }

  const timer = config.cron
    ? setInterval(() => {
        scheduled().catch((error: unknown) => {
          warn(`the cron run failed: ${error instanceof Error ? error.message : String(error)}`);
        });
      }, CRON_MS)
    : undefined;

  return {
    url: url.origin,
    miniflare,
    stripe,
    applied,
    calls: local.calls,
    events: local.events,
    async stop() {
      if (timer !== undefined) clearInterval(timer);
      stripe.close();
      await stripe.idle();
      await miniflare.dispose();
    },
  };
}
