import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Option, Schema } from "effect";
import { Elysia } from "elysia";

import type { AiBinding } from "../lib/ai-worker";
import { getClientIp, isUnresolvedIp } from "../lib/client-ip";
import { type RunSecret, runSecretFor } from "../lib/run-secret";
import { runCire } from "../observability";
import { createAiClient } from "../services/ai";

/** The shortest `CIRE_AI_PROBE_SECRET` the route accepts; a shorter one leaves it off (501). */
export const MIN_AI_PROBE_SECRET_LENGTH = 32;

const PROBE_TEXT = "Say in one sentence that this test call worked.";

const ProbeBody = Schema.Struct({
  profileId: Schema.String.check(Schema.isPattern(/^usr_[A-Za-z0-9_]+$/), Schema.isMaxLength(64)),
});

const decodeBody = Schema.decodeUnknownOption(ProbeBody, { onExcessProperty: "error" });

/** Where the probe is served, and the bearer it takes. */
export interface AiProbeConfig {
  /** `OSN_ENV`. The route is there on `dev` and `local` alone. */
  readonly tier: string | undefined;
  /** `CIRE_AI_PROBE_SECRET`, as each request finds it. */
  readonly secret: RunSecret;
}

export interface AiProbeRouteOptions extends AiProbeConfig {
  /** The Musubi AI Worker; null where none is bound, which the route answers 502. */
  readonly binding: Pick<AiBinding, "run" | "whoPays"> | null;
  /** Per-IP limiter a caller with the right bearer spends (fail-closed on an unresolved IP). */
  readonly limiter: RateLimiterBackend;
}

const underLimit = async (limiter: RateLimiterBackend, ip: string): Promise<boolean> => {
  if (isUnresolvedIp(ip)) return false;
  try {
    return await limiter.check(`ai-probe:${ip}`);
  } catch {
    return false;
  }
};

/**
 * `POST /internal/ai/probe`, body `{ profileId }`: an operator makes one real
 * call to the Musubi AI Worker for that profile, with a fixed text and in a
 * random group that names no wedding. Answers `{ callId, paidBy }` and never
 * the model's text.
 *
 * Refusals, in order: 404 unless `OSN_ENV` is `dev` or `local`; 501 while the
 * secret is unset or short; 401; 429 from the per-IP limiter; 400 for the
 * body; 502 with the Worker's reason and the `callId`, which it may have
 * charged. Mounted before the CSRF origin guard:
 * the call comes from a terminal, with no browser `Origin`.
 */
export const createInternalAiProbeRoutes = ({
  tier,
  secret: runSecret,
  binding,
  limiter,
}: AiProbeRouteOptions) => {
  const here = tier === "dev" || tier === "local";
  const client = createAiClient(binding);

  return new Elysia({ prefix: "/internal/ai" }).post(
    "/probe",
    { parse: () => ({}) },
    async ({ request, set }) => {
      set.headers["cache-control"] = "no-store";
      const refuse = (status: number, error: string) => {
        set.status = status;
        return { error };
      };
      if (!here) return refuse(404, "not_found");
      const secret = runSecretFor(runSecret, request);
      if (!secret || secret.length < MIN_AI_PROBE_SECRET_LENGTH) {
        return refuse(501, "The Musubi AI probe is off on this instance");
      }
      const presented = request.headers.get("authorization");
      if (presented === null || !timingSafeEqualString(presented, `Bearer ${secret}`)) {
        return refuse(401, "Unauthorized");
      }
      if (!(await underLimit(limiter, getClientIp(request.headers)))) {
        set.headers["retry-after"] = "60";
        return refuse(429, "Too many requests");
      }
      const raw: unknown = await request.json().catch(() => null);
      const body = decodeBody(raw);
      if (Option.isNone(body)) return refuse(400, "invalid_request");

      return runCire(
        client
          .run({
            profile: body.value.profileId,
            group: `probe_${crypto.randomUUID()}`,
            feature: "probe",
            input: { text: PROBE_TEXT },
            asked: true,
          })
          .pipe(
            Effect.map(({ callId, paidBy }) => ({ callId, paidBy })),
            Effect.catch(({ reason, callId }) =>
              Effect.sync(() => ({ ...refuse(502, reason), callId })),
            ),
          ),
      );
    },
  );
};
