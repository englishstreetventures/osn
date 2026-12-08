import { EmailService } from "@shared/email";
import { Effect } from "effect";

import type { R2BucketLabel } from "../services/r2-cleanup";
import type { ReconcileAlert } from "../services/r2-reconcile";

/** Everything the cron tells the operator about the reconcilers. */
export type OperatorReconcileAlert = ReconcileAlert | { readonly kind: "disabled" };

interface ReconcileAlertInput {
  /** The operator address from deployment config. */
  readonly to: string;
  readonly env: "dev" | "production";
  readonly alert: OperatorReconcileAlert;
}

const ATTEMPTS = 3;

/**
 * The bucket a binding names in each deployed tier: production's as
 * `cire/api/wrangler.toml` declares it, which
 * tests/lib/reconcile-alert-email.test.ts reads; dev's as the cire stack
 * creates them, which the stack's K1 test (`cire/infra/tests/stack.test.ts`)
 * holds this function to.
 */
export function reconcileBucketName(label: R2BucketLabel, env: "dev" | "production"): string {
  const name = label === "sheets" ? "cire-sheets" : "cire-assets";
  return env === "production" ? name : `${name}-dev`;
}

export function sendReconcileAlert(
  input: ReconcileAlertInput,
  options: { readonly retryDelayMs?: number } = {},
): Effect.Effect<void, never, EmailService> {
  const delay = options.retryDelayMs ?? 2_000;
  const { alert, env } = input;
  const data =
    alert.kind === "disabled"
      ? { kind: alert.kind, env }
      : { ...alert, env, bucket: reconcileBucketName(alert.bucket, env) };

  return Effect.gen(function* () {
    const emailSvc = yield* EmailService;
    const send = emailSvc.send({ template: "r2-reconcile-alert", to: input.to, data });
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const exit = yield* Effect.exit(send);
      if (exit._tag === "Success") return;
      if (attempt < ATTEMPTS) yield* Effect.sleep(`${delay} millis`);
    }
    yield* Effect.logError("r2 reconcile alert send failed", {
      kind: alert.kind,
      attempts: ATTEMPTS,
    });
  }).pipe(
    Effect.catchCause(() =>
      Effect.logError("r2 reconcile alert send failed", { kind: alert.kind, reason: "defect" }),
    ),
  );
}
