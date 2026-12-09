import { EmailService } from "@shared/email";
import { Effect } from "effect";

import { metricVendorClaimReview } from "../metrics";
import type { PendingClaimsSummary } from "../services/claim-review";

/**
 * Where the reminder goes on this deployment, or null to send none. It needs
 * an address, a Resend key and a deployed tier: a local run has no remote
 * claims for the operator to list, so it sends nothing.
 */
export function claimReviewAlertTarget(env: {
  CIRE_OPS_EMAIL?: string;
  RESEND_API_KEY?: string;
  tier: "local" | "dev" | "staging" | "production";
}): { to: string; env: "dev" | "production" } | null {
  const to = env.CIRE_OPS_EMAIL?.trim();
  if (!to || !env.RESEND_API_KEY || env.tier === "local") return null;
  return { to, env: env.tier === "production" ? "production" : "dev" };
}

interface ClaimReviewAlertInput {
  /** The operator address from deployment config. */
  readonly to: string;
  /** The review script's `--env` for this deployment. */
  readonly env: "dev" | "production";
  readonly summary: PendingClaimsSummary;
}

export function sendClaimReviewAlert(
  input: ClaimReviewAlertInput,
): Effect.Effect<void, never, EmailService> {
  return Effect.gen(function* () {
    const emailSvc = yield* EmailService;
    yield* emailSvc.send({
      template: "vendor-claim-review-pending",
      to: input.to,
      data: {
        pending: input.summary.pending,
        oldestWaitingDays: input.summary.oldestWaitingDays,
        env: input.env,
      },
    });
    yield* Effect.sync(() => metricVendorClaimReview("operator_alerted"));
  }).pipe(
    Effect.catchCause(() =>
      Effect.sync(() => metricVendorClaimReview("operator_alert_error")).pipe(
        Effect.andThen(
          Effect.logWarning("[claim-review] operator reminder send failed").pipe(
            Effect.annotateLogs({
              reason: "transport_error",
              template: "vendor-claim-review-pending",
            }),
          ),
        ),
      ),
    ),
  );
}
