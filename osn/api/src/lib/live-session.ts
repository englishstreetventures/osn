import type { Db } from "@osn/db/service";
import type { Effect } from "effect";

import {
  metricSessionPasskeylessRefused,
  metricSessionStaleRefused,
  type LiveSessionGateEndpoint,
  type PasskeylessRefusedReader,
} from "../metrics";
import type { createAuthService } from "../services/auth";
import { readSessionCookie, type CookieSessionConfig } from "./cookie-session";

/** The 409 body a refused caller gets, sent as it is. */
export type SessionStaleBody = { error: "session_stale"; message: string };

/** The caller's live session (its hash and its family), or the refusal to send. */
export type LiveSession =
  | { readonly sessionHash: string; readonly familyId: string; readonly refusal: null }
  | { readonly sessionHash: null; readonly familyId: null; readonly refusal: SessionStaleBody };

const mintsFromSession = (endpoint: LiveSessionGateEndpoint): PasskeylessRefusedReader | null =>
  endpoint === "profile_switch" || endpoint === "cross_device_approve" ? endpoint : null;

export function createLiveSessionCheck(deps: {
  readonly auth: Pick<
    ReturnType<typeof createAuthService>,
    "resolveLiveOrdinarySession" | "hashSessionToken"
  >;
  readonly run: <A, E>(effect: Effect.Effect<A, E, Db>) => Promise<A>;
  readonly cookieConfig: CookieSessionConfig;
}) {
  const { auth, run, cookieConfig } = deps;

  async function liveSession(
    endpoint: LiveSessionGateEndpoint,
    accountId: string,
    claims: { readonly profileId: string; readonly sessionBinding: string | null },
    cookieHeader: string | undefined,
  ): Promise<LiveSession> {
    const cookieToken = readSessionCookie(cookieHeader, cookieConfig);
    const passkeyReader = mintsFromSession(endpoint);
    const live = await run(
      auth.resolveLiveOrdinarySession(
        accountId,
        claims.profileId,
        {
          cookieSessionHash: cookieToken ? auth.hashSessionToken(cookieToken) : null,
          sessionBinding: claims.sessionBinding,
        },
        { requirePasskey: passkeyReader !== null },
      ),
    );
    if (live !== null && passkeyReader !== null && live.passkeyless) {
      metricSessionPasskeylessRefused(passkeyReader);
      return { sessionHash: null, familyId: null, refusal: staleRefusal() };
    }
    if (live !== null) {
      return { sessionHash: live.sessionHash, familyId: live.familyId, refusal: null };
    }
    metricSessionStaleRefused(endpoint);
    return { sessionHash: null, familyId: null, refusal: staleRefusal() };
  }

  async function liveSessionGate(
    endpoint: LiveSessionGateEndpoint,
    accountId: string,
    claims: { readonly profileId: string; readonly sessionBinding: string | null },
    cookieHeader: string | undefined,
  ): Promise<SessionStaleBody | null> {
    return (await liveSession(endpoint, accountId, claims, cookieHeader)).refusal;
  }

  return { liveSession, liveSessionGate };
}

/** The `session_stale` answer, for a route that decides staleness itself. */
export const staleRefusal = (): SessionStaleBody => ({
  error: "session_stale",
  message: "Re-authenticate and try again.",
});
