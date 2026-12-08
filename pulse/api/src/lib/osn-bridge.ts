import type { StepUpPurpose } from "@shared/observability/metrics";
import { Data, Effect } from "effect";

import { osnFetch } from "./osn-api-url";
import { arcAuthHeader } from "./outbound-arc";

/**
 * Pulse → OSN bridge for the leave-Pulse flow.
 *
 *   1. `verifyStepUp(token, purpose, profileId)` — calls the ARC-gated
 *      `/internal/step-up/verify` endpoint to confirm a user-supplied
 *      step-up token is valid, matches the expected purpose and is of the
 *      account owning the caller's profile. Pulse
 *      doesn't verify step-up signatures locally — osn-api remains the
 *      single source of truth (centralised jti consumption + AMR policy).
 *
 *   2. `notifyAppLeft(accountId)` / `notifyAppJoined(accountId)` — call
 *      `/internal/app-enrollment/leave` or `/join`, so osn-api closes the
 *      account's Pulse enrolment (`app_enrollments.left_at`) or opens one.
 *      `services/enrollmentNotices.ts` is their only caller. An interrupted
 *      call (a timeout) aborts its request.
 */

class OsnBridgeError extends Data.TaggedError("OsnBridgeError")<{
  readonly cause: unknown;
}> {}

/**
 * Verifies a step-up token with osn-api and returns the verified
 * accountId from its `sub` claim. Pulse uses the returned accountId for
 * the rest of the leave-Pulse flow rather than trusting any client-
 * supplied value (an accountId must never be exposed to clients).
 * `profileId` is the profile Pulse verified its caller as: osn-api refuses
 * a token that is not of the account owning it.
 */
export const verifyStepUp = (
  token: string,
  purpose: StepUpPurpose,
  profileId: string,
): Effect.Effect<{ ok: true; accountId: string } | { ok: false }, OsnBridgeError> =>
  Effect.tryPromise({
    try: async () => {
      const res = await osnFetch("/internal/step-up/verify", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: await arcAuthHeader("osn-api", "step-up:verify"),
        },
        body: JSON.stringify({ token, purpose, profile_id: profileId }),
      });
      if (!res.ok) throw new Error(`step-up verify returned ${res.status}`);
      const payload = (await res.json()) as
        | { ok: true; account_id: string }
        | { ok: false; reason?: string };
      if (payload.ok === true && typeof payload.account_id === "string") {
        return { ok: true as const, accountId: payload.account_id };
      }
      return { ok: false as const };
    },
    catch: (cause) => new OsnBridgeError({ cause }),
  });

/**
 * Marks the user as having left Pulse, server-to-server. accountId is the
 * value returned by `verifyStepUp` (server-to-server, never client-
 * controlled). ARC authenticates "Pulse made this call"; the user's
 * intent was already proved by the matching verifyStepUp call earlier
 * in the request lifecycle.
 *
 * Residual risk: a compromised Pulse instance can call this with arbitrary
 * accountIds. Mitigations: each ARC token lives 5 minutes, the signing key 24
 * hours by default (`PULSE_LEAVE_ARC_KEY_TTL_HOURS`), and audit logs.
 */
export const notifyAppLeft = (
  accountId: string,
): Effect.Effect<{ closed: boolean }, OsnBridgeError> =>
  Effect.tryPromise({
    // Declaring `signal` is what makes Effect create one: it is aborted when
    // the call is interrupted, so a timed-out request stops.
    try: async (signal) => {
      const res = await osnFetch("/internal/app-enrollment/leave", {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          authorization: await arcAuthHeader("osn-api", "app-enrollment:write"),
        },
        body: JSON.stringify({
          account_id: accountId,
          app: "pulse" as const,
        }),
      });
      if (!res.ok) throw new Error(`enrollment-leave returned ${res.status}`);
      return (await res.json()) as { closed: boolean };
    },
    catch: (cause) => new OsnBridgeError({ cause }),
  });

/**
 * Opens the account's Pulse enrolment at osn-api, server-to-server. accountId
 * is resolved by Pulse (onboarding's profile-to-account lookup, or a leave
 * job's stored value), never client-supplied.
 */
export const notifyAppJoined = (
  accountId: string,
): Effect.Effect<{ enrolled: boolean }, OsnBridgeError> =>
  Effect.tryPromise({
    try: async (signal) => {
      const res = await osnFetch("/internal/app-enrollment/join", {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          authorization: await arcAuthHeader("osn-api", "app-enrollment:write"),
        },
        body: JSON.stringify({ account_id: accountId, app: "pulse" as const }),
      });
      if (!res.ok) throw new Error(`enrollment-join returned ${res.status}`);
      return (await res.json()) as { enrolled: boolean };
    },
    catch: (cause) => new OsnBridgeError({ cause }),
  });
