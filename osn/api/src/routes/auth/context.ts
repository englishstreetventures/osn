/**
 * Shared per-request plumbing for the auth route groups: the auth service
 * instance, the app runner, IP resolution + rate-limit / Turnstile gates,
 * session-meta extraction, and the prebuilt JWKS document. Built once by
 * `createAuthRoutes` and passed to every route-group factory.
 */

import type { Db } from "@osn/db/service";
import type { EmailService } from "@shared/email";
import type { AuthRateLimitedEndpoint } from "@shared/observability/metrics";
import {
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import type { TurnstileVerifier } from "@shared/turnstile";
import { type Effect, Layer } from "effect";

import { resolveAccessTokenPrincipal, resolveRecoveryTokenPrincipal } from "../../lib/auth-derive";
import { forkBackground } from "../../lib/background";
import type { CookieSessionConfig } from "../../lib/cookie-session";
import { createLiveSessionCheck } from "../../lib/live-session";
import { publicError } from "../../lib/public-error";
import { createSessionReplacer } from "../../lib/replace-session";
import { makeAppRunner, type AppRuntime } from "../../lib/route-runtime";
import { deriveUaLabel } from "../../lib/ua-label";
import {
  metricAuthRateLimited,
  metricAuthTurnstileRejected,
  type CireSessionRevokeTrigger,
} from "../../metrics";
import { createAuthService, type AuthConfig } from "../../services/auth";
import {
  revokeCireOrganiserSessions,
  type CireOrganiserRevokeConfig,
} from "../../services/cire-organiser-revoke";
import type { AuthRateLimiters } from "./limiters";

/**
 * Convert a TokenSet to wire format WITHOUT the refresh token.
 * Used for first-party flows where the refresh token is in the HttpOnly cookie.
 * Omitting it from the body prevents XSS exfiltration of the session token.
 */
export function toTokenResponseCookieOnly(ts: { accessToken: string; expiresIn: number }) {
  return {
    access_token: ts.accessToken,
    token_type: "Bearer" as const,
    expires_in: ts.expiresIn,
    scope: "openid profile",
  };
}

/** The `createAuthRoutes` parameters, bundled — see `index.ts` for per-field docs. */
export interface AuthRouteDeps {
  authConfig: AuthConfig;
  dbLayer: Layer.Layer<Db | EmailService>;
  loggerLayer: Layer.Layer<never>;
  rateLimiters: AuthRateLimiters;
  cookieConfig: CookieSessionConfig;
  clientIpConfig: Omit<ClientIpOptions, "socketIp">;
  runtime?: AppRuntime | undefined;
  turnstileVerifier: TurnstileVerifier | null;
  cireOrganiserRevoke: CireOrganiserRevokeConfig;
}

export function createAuthRouteContext(deps: AuthRouteDeps) {
  const {
    authConfig,
    dbLayer,
    loggerLayer,
    rateLimiters,
    cookieConfig,
    clientIpConfig,
    runtime,
    turnstileVerifier,
    cireOrganiserRevoke,
  } = deps;

  // Fail-fast: validate every limiter slot at construction time so a
  // partially-valid object surfaces immediately instead of on the first
  // request to a rarely-hit endpoint.
  for (const [key, backend] of Object.entries(rateLimiters)) {
    if (typeof (backend as RateLimiterBackend)?.check !== "function") {
      throw new Error(`AuthRateLimiters.${key} must have a check() method`);
    }
  }

  // Pre-build the static JWKS response once at route construction time.
  // The key does not change during the server's lifetime — no need to allocate
  // a new object (and spread-copy all JWK fields) on every request.
  // Include key_ops alongside use for RFC 7517 compliance.
  //
  // Deliberately not `as const`: that widens to a readonly tuple, which no
  // TypeBox `t.Array` accepts, and the JWKS route now declares a response
  // schema. The prebuild-once win comes from the shared object, not the
  // literal type.
  const jwksResponse = {
    keys: [
      {
        ...authConfig.jwtPublicKeyJwk,
        use: "sig",
        alg: "ES256",
        kid: authConfig.jwtKid,
        key_ops: ["verify"],
      },
    ],
  };

  const auth = createAuthService(authConfig);

  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));

  const handleError = (e: unknown) => publicError(e, loggerLayer);

  /**
   * Resolve the request's trusted keying IP under the configured policy.
   * `socketIp` is the per-request transport peer (Bun
   * `server.requestIP`); it is only consulted in direct mode. Returns the
   * `UNRESOLVED_IP` sentinel when the IP can't be trusted — callers check
   * `isUnresolvedIp` and deny rather than bucketing everyone together.
   */
  const resolveIp = (headers: Record<string, string | undefined>, socketIp: string | null) =>
    getClientIp(headers, { ...clientIpConfig, socketIp });

  /**
   * Per-request transport socket peer, read from Bun's
   * `server.requestIP(request)`. Used by direct-mode IP resolution where
   * there is no trusted proxy. `server` is absent under `app.handle(...)` in
   * tests, so this returns `null` there — tests drive per-IP buckets via an
   * `x-forwarded-for` header + `clientIpConfig.trustedProxyCount` instead.
   */
  type IpCtx = {
    server: { requestIP?: (req: Request) => { address?: string } | null } | null;
    request: Request;
  };
  const socketIpOf = (ctx: IpCtx): string | null =>
    ctx.server?.requestIP?.(ctx.request)?.address ?? null;

  /**
   * Extracts the caller's coarse UA label + client IP from incoming headers.
   * `issueTokens` stores the label on the new session row and never the IP. A
   * security event the request records keeps a peppered hash of the IP, and
   * the recovery send cap keys a peppered digest of it. Both fields are
   * best-effort — an unresolved IP just yields `null` downstream.
   */
  const sessionMetaFrom = (
    headers: Record<string, string | undefined>,
    socketIp: string | null,
  ) => ({
    uaLabel: deriveUaLabel(headers["user-agent"]),
    ip: (() => {
      const ip = resolveIp(headers, socketIp);
      return isUnresolvedIp(ip) ? null : ip;
    })(),
  });

  // ---------------------------------------------------------------------------
  // IP-based rate limiters. Injected via the `rateLimiters` parameter
  // so the composition root picks the backend (native binding or store).
  // ---------------------------------------------------------------------------

  const rl = rateLimiters;

  // A backend may answer synchronously or with a Promise; `await` takes both.
  // Fail-closed: if the backend rejects, treat it as rate-limited so a
  // store outage blocks rather than bypasses the limiter.
  async function rateLimit(
    headers: Record<string, string | undefined>,
    socketIp: string | null,
    endpoint: AuthRateLimitedEndpoint,
    limiter: RateLimiterBackend,
  ): Promise<{ error: string } | null> {
    const ip = resolveIp(headers, socketIp);
    // An unresolved IP must NOT key the limiter — a shared "unknown"
    // bucket is both a spoofing bypass and a DoS amplifier. Deny outright.
    if (isUnresolvedIp(ip)) {
      metricAuthRateLimited(endpoint);
      return { error: "rate_limited" };
    }
    let allowed: boolean;
    try {
      allowed = await limiter.check(ip);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      metricAuthRateLimited(endpoint);
      return { error: "rate_limited" };
    }
    return null;
  }

  /**
   * The same gate keyed on a value the route has already verified rather than
   * on the client's address, for a route whose callers share an address with
   * strangers (a library or an office) and must not lose their budget to them.
   * Fail-closed as {@link rateLimit} is. `key` must come from a signed token,
   * never from the request as sent.
   */
  async function rateLimitKey(
    endpoint: AuthRateLimitedEndpoint,
    limiter: RateLimiterBackend,
    key: string,
  ): Promise<{ error: string } | null> {
    let allowed: boolean;
    try {
      allowed = await limiter.check(key);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      metricAuthRateLimited(endpoint);
      return { error: "rate_limited" };
    }
    return null;
  }

  /**
   * Turnstile bot-protection gate (KEY-OPTIONAL, fail-closed). Returns `null`
   * to proceed, or an error sentinel the caller turns into a 400.
   *
   *  - `turnstileVerifier === null` (secret unset) ⇒ ALWAYS returns `null`: the
   *    gate is a no-op, the flow runs as it did before Turnstile existed.
   *  - configured ⇒ the body's `turnstileToken` is siteverified with the
   *    caller's `cf-connecting-ip` as `remoteip`. A missing/invalid/duplicate
   *    token (or an unreachable siteverify) fails CLOSED → `{ error }`. The
   *    secret is never logged; only the bounded outcome metric is emitted.
   */
  async function turnstileGate(
    endpoint: "register_begin" | "passkey_login_begin" | "recovery_email_begin",
    token: string | undefined,
    headers: Record<string, string | undefined>,
  ): Promise<{ error: string } | null> {
    if (!turnstileVerifier) return null;
    // Prefer Cloudflare's attributed client IP for siteverify's risk scoring.
    // Absent (local dev / non-CF), Cloudflare simply scores without it.
    const remoteip = headers["cf-connecting-ip"] ?? null;
    const result = await turnstileVerifier.verify(token, remoteip);
    if (!result.ok) {
      metricAuthTurnstileRejected(endpoint);
      return { error: "turnstile_failed" };
    }
    return null;
  }

  // The live-session check (`lib/live-session.ts`): `liveSession` answers
  // the caller's live, ordinary session or the 409 body; `liveSessionGate`
  // only the yes or no.
  const { liveSession, liveSessionGate } = createLiveSessionCheck({ auth, run, cookieConfig });

  // Every route that sets a new session cookie (`lib/replace-session.ts`):
  // ends the family of the session the request's cookie named, then answers
  // the cookies that carry the new one.
  const { replaceSession } = createSessionReplacer({ auth, run, cookieConfig });

  /**
   * Starts ending the account's cire organiser sessions, in the background:
   * the request answers without waiting for cire-api, and on workerd the
   * request's `waitUntil` keeps the isolate alive for it. Run it only after
   * the OSN-side revoke it follows has succeeded.
   */
  const forkCireOrganiserRevoke = (
    accountId: string,
    trigger: CireSessionRevokeTrigger,
  ): Effect.Effect<void, never, Db> =>
    forkBackground(revokeCireOrganiserSessions(cireOrganiserRevoke, accountId, trigger));

  /**
   * Resolves the authenticated principal for /passkey/register/* calls.
   *
   * Authorization is bound to the ACCESS TOKEN'S OWN `sub` — we verify the
   * Bearer token, then resolve the owning account from the token's profile id
   * (the same pattern `/step-up/passkey/*` uses). The enrolment always lands
   * on the caller's own account.
   *
   * The client-supplied `body.profileId` is NOT a trust input and is NOT
   * required to equal the token's `sub`: it cannot move the enrolment to
   * another account (we never read it to pick the account), and requiring an
   * exact echo produced a spurious 401 whenever the client's notion of the
   * active profile drifted from the token's `sub` — e.g. after a silent token
   * refresh re-issues the access token for the account's default profile while
   * the UI still holds a stale `activeProfileId` (Bug B: organiser "Add
   * passkey" returned 401 unauthorized). New users enroll their first passkey
   * using the token the completing sign-up status poll issues; existing users add more
   * with a normal session access token.
   */
  type Principal =
    | { unauthorized: true }
    | {
        unauthorized: false;
        accountId: string;
        profileId: string;
        /** `osn_sid` — lets a cookieless caller still name its own session. */
        sessionBinding: string | null;
        /**
         * True when the caller presented a restricted recovery session's token
         * (`aud: "osn-recovery"`) rather than an ordinary access token. The
         * enrolment route passes it through to `beginPasskeyRegistration`,
         * which uses it to skip the step-up gate — the only privilege the
         * recovery audience buys anywhere.
         */
        restricted: boolean;
      };
  /**
   * These two routes are the only place the `osn-recovery` audience grants
   * anything in this service; `POST /login/recovery/end` also reads it, to end
   * the token's own restricted session. A restricted session carries it: a
   * recovery's, or a sign-up's before the new account's first passkey.
   *
   * The ordinary audience is tried first, and the order is load-bearing: an
   * everyday enrolment must never come back marked `restricted`, or it would
   * skip its own step-up gate. Two verifications on the recovery path is the
   * price, and that path runs once per account recovery.
   *
   * A recovery token resolves its profile even while the account's deletion
   * is pending: recovery deletes every session of the account and ends in an
   * enrolment, so without it a person who can reach only their mailbox could
   * never sign in again to cancel. The enrolment lifts the restriction, and
   * the session's next refresh is a pending-deletion one. An ordinary token
   * resolves through `findProfileById`, which finds no profile of such an
   * account.
   */
  async function resolvePasskeyEnrollPrincipal(authHeader: string | undefined): Promise<Principal> {
    const claims = await resolveAccessTokenPrincipal(auth, authHeader);
    const recoveryClaims = claims ? null : await resolveRecoveryTokenPrincipal(auth, authHeader);
    const resolved = claims ?? recoveryClaims;
    if (!resolved) return { unauthorized: true };
    const profile = await run(
      claims
        ? auth.findProfileById(resolved.profileId)
        : auth.findProfileByIdIncludingTombstoned(resolved.profileId),
    );
    if (!profile) return { unauthorized: true };
    return {
      unauthorized: false,
      accountId: profile.accountId,
      profileId: resolved.profileId,
      sessionBinding: resolved.sessionBinding,
      restricted: claims === null,
    };
  }

  return {
    authConfig,
    cookieConfig,
    jwksResponse,
    auth,
    run,
    handleError,
    resolveIp,
    socketIpOf,
    sessionMetaFrom,
    rl,
    rateLimit,
    rateLimitKey,
    turnstileGate,
    liveSession,
    liveSessionGate,
    replaceSession,
    resolvePasskeyEnrollPrincipal,
    cireOrganiserRevoke,
    forkCireOrganiserRevoke,
  };
}

export type AuthRouteContext = ReturnType<typeof createAuthRouteContext>;
