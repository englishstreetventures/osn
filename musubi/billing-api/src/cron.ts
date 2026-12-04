/**
 * The scheduled run: reconcile, then sweep, then prune, in that order. Each
 * step runs whatever the one before it did, logs and counts its own failure,
 * and the run itself never fails.
 *
 * The limits fit one invocation's budget on the Workers Free plan, 50 D1
 * queries and 50 external subrequests (`wiki/shared/billing.md` §Cron costs):
 * reconcile at most 9 queries a row plus its selection, sweep 4 a row plus its
 * listing, prune one query: 1 + 2 × 9 + 1 + 3 × 4 + 1 = 33. A reconciled
 * customer whose lease another call holds adds at most 8 (the refused lease
 * and seven polls), so both busy make 49. Reconcile makes at most 2 Stripe
 * calls a row. `tests/cron.test.ts` counts these on a filled database.
 */

import { Effect } from "effect";

import type { VendorBilling } from "./billing";
import { metricCronStep, type CronStep } from "./metrics";

export const CRON_LIMITS = { reconcile: 2, sweep: 3, prune: 100 } as const;

/** Webhook event claims older than this are deleted; Stripe redelivers for at most 3 days. */
export const WEBHOOK_EVENT_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export type CronBilling = Pick<VendorBilling, "reconcile" | "sweepAccess" | "pruneWebhookEvents">;

const step = <A, E extends { readonly _tag: string }>(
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

export const runCron = (billing: CronBilling, now: Date): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* step("reconcile", billing.reconcile({ limit: CRON_LIMITS.reconcile }));
    yield* step("sweep", billing.sweepAccess({ limit: CRON_LIMITS.sweep }));
    yield* step(
      "prune",
      billing.pruneWebhookEvents({
        before: new Date(now.getTime() - WEBHOOK_EVENT_RETENTION_DAYS * DAY_MS),
        limit: CRON_LIMITS.prune,
      }),
    );
  }).pipe(Effect.withSpan("billing_api.cron"));
