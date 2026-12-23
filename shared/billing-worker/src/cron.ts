import type { Billing } from "@shared/billing";
import type { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { metricCronStep, type CronStep } from "./metrics";

export const CRON_LIMITS = { reconcile: 2, sweep: 3, prune: 100 } as const;

/** Webhook event claims older than this are deleted; Stripe redelivers for at most 3 days. */
export const WEBHOOK_EVENT_RETENTION_DAYS = 30;

export type CronBilling = Pick<
  Billing<string, string>,
  "reconcile" | "sweepAccess" | "pruneWebhookEvents"
>;

/**
 * Runs one cron step: logs its report, or its failure's tag, and counts the
 * outcome. Never fails.
 */
export const step = <A, E extends { readonly _tag: string }>(
  name: CronStep,
  effect: Effect.Effect<A, E>,
): Effect.Effect<void> =>
  effect.pipe(
    Effect.tap((report) =>
      Effect.logInfo("billing_api: cron step done").pipe(
        Effect.annotateLogs({ step: name, report }),
      ),
    ),
    Effect.andThen(Effect.sync(() => metricCronStep(name, "ok"))),
    Effect.catch((failure) =>
      Effect.logError("billing_api: cron step failed").pipe(
        Effect.annotateLogs({ step: name, cause: failure._tag }),
        Effect.andThen(Effect.sync(() => metricCronStep(name, "error"))),
      ),
    ),
    Effect.catchDefect(() =>
      Effect.logError("billing_api: cron step failed unexpectedly").pipe(
        Effect.annotateLogs({ step: name }),
        Effect.andThen(Effect.sync(() => metricCronStep(name, "error"))),
      ),
    ),
    Effect.withSpan(`billing_api.cron.${name}`),
  );

/**
 * One cron run: reconcile, sweep and prune, then `tick`, which drops the
 * message that starts the purchases run, when the Worker sells.
 */
export const runCron = (
  billing: CronBilling,
  now: Temporal.Instant,
  options: { readonly tick?: Effect.Effect<void, { readonly _tag: string }> | undefined } = {},
): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* step("reconcile", billing.reconcile({ limit: CRON_LIMITS.reconcile }));
    yield* step("sweep", billing.sweepAccess({ limit: CRON_LIMITS.sweep }));
    yield* step(
      "prune",
      billing.pruneWebhookEvents({
        before: now.subtract({ hours: WEBHOOK_EVENT_RETENTION_DAYS * 24 }),
        limit: CRON_LIMITS.prune,
      }),
    );
    if (options.tick !== undefined) yield* step("tick", options.tick);
  }).pipe(Effect.withSpan("billing_api.cron"));
