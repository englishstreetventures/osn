import { TESTING_SECRET, type TurnstileVerifier } from "@shared/turnstile";
import { Effect } from "effect";

import { metricTurnstileRejected, type TurnstileEndpoint } from "../metrics";
import { runCire } from "../observability";

const BAD_SECRET_CODES = new Set(["invalid-input-secret", "missing-input-secret", TESTING_SECRET]);

/**
 * Turnstile bot-protection gate for the public surfaces (claim, rsvp, support).
 *
 * KEY-OPTIONAL + fail-closed, matching the project's other graceful-degradation
 * integrations (maps-embed key, account-link ARC). The verifier is built once
 * per isolate in `worker-app.ts` from the secret of the gate it is for and
 * passed into `createApp`:
 *
 *  - `verifier === null` (secret unset) ⇒ {@link turnstileGate} resolves to
 *    `null` immediately — the gate is a no-op and the guest flow runs exactly as
 *    it did before Turnstile existed. Safe to ship before the widget is created.
 *    The open support form is the exception: it has a secret of its own, and its
 *    route shuts it on a deployed tier before this gate where that is unset.
 *  - configured ⇒ the body's `turnstileToken` is siteverified with the caller's
 *    `cf-connecting-ip` as `remoteip`. A missing/invalid/duplicate token (or an
 *    unreachable siteverify) fails CLOSED → returns `{ status, error }` for the
 *    caller to short-circuit on. The secret is never logged or echoed. A secret
 *    Cloudflare does not know refuses everyone, as a bot is refused, so it also
 *    logs one error that names the endpoint. So does one of Cloudflare's test
 *    secrets, where the verifier is built to refuse them.
 *
 * Returns `null` to proceed, or a `{ status, error }` rejection the route turns
 * into a response.
 */
export async function turnstileGate(
  verifier: TurnstileVerifier | null,
  endpoint: TurnstileEndpoint,
  rawBody: unknown,
  headers: Headers,
): Promise<{ status: number; error: string } | null> {
  if (!verifier) return null;

  const token =
    rawBody && typeof rawBody === "object" && "turnstileToken" in rawBody
      ? (rawBody as { turnstileToken?: unknown }).turnstileToken
      : undefined;
  const tokenStr = typeof token === "string" ? token : undefined;

  const remoteip = headers.get("cf-connecting-ip");
  const result = await verifier.verify(tokenStr, remoteip);
  if (!result.ok) {
    metricTurnstileRejected(endpoint);
    if (result.errorCodes.some((code) => BAD_SECRET_CODES.has(code))) {
      await runCire(Effect.logError("Turnstile refused our secret", { endpoint }));
    }
    return { status: 403, error: "Verification failed. Please try again." };
  }
  return null;
}
