/**
 * The live-session check every Bearer route runs before it mints a credential
 * or spends, writes or revokes what the owner's own session or ceremonies
 * depend on. Built once per route module, over that module's service and
 * runner.
 */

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

/**
 * The gated routes that mint from the caller's session — another access token
 * (`POST /profiles/switch`), another device's session (a cross-device
 * approval) — and so also refuse a session whose account holds no passkey and
 * has no deletion job, as `/token` does (`ordinarySessionAllowed`). The
 * step-up routes are not among them: a first passkey on such an account is
 * enrolled behind a step-up.
 */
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

  /**
   * The caller's live, ordinary session on `accountId`. Answers the session's
   * hash, or the 409 body the route sends as it is:
   *
   * ```ts
   * const live = await liveSession("<endpoint>", profile.accountId, claims, headers.cookie);
   * if (live.sessionHash === null) {
   *   set.status = 409;
   *   return live.refusal;
   * }
   * ```
   *
   * An access token outlives the session it was minted from by up to one
   * token lifetime; this is what stops it acting once the session has ended.
   * The session is named by the HttpOnly cookie or the token's `osn_sid`
   * binding, never by request input, and must be unrestricted and unexpired
   * (`resolveLiveOrdinarySession`); for a route that mints from it, its
   * account must also hold a passkey or a deletion job (`mintsFromSession`).
   * A route that needs the session afterwards
   * (to bind a token to it, or to spare it from a sweep) uses the hash and
   * family answered here rather than reading the cookie again: the step-up
   * mint routes bind the token they mint to this family. Call it inside the
   * route's `try` and before any step that reads, spends, writes or revokes
   * anything, so a refusal changes nothing and a database failure becomes the
   * route's 500.
   *
   * What it does not close: it is a read, and the write the route makes after
   * it does not repeat it. A session that ends between the two — a logout, a
   * revoke, sign-out-everywhere, reuse detection — does not stop a request
   * already past this check. The same holds for a step-up token's binding to
   * the family that minted it (`verifyStepUpToken`): that family is read
   * before the token's single-use id is claimed in the coordination store,
   * which cannot join the database, so a family that ends after the read
   * does not stop the spend. The window runs from the read to the route's
   * last write, one to four round trips, and a caller inside it already
   * holds a live session and, for a spend, an unspent step-up token.
   */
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

  /**
   * {@link liveSession} for a route that needs only the yes or no: `null`
   * when the caller holds a live, ordinary session on `accountId`, or the 409
   * body the route sends as it is.
   */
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
