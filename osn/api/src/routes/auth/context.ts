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
import { Effect, Layer } from "effect";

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
  type AppSessionRevokeTrigger,
  type AuthTurnstileEndpoint,
  type CireSessionRevokeTrigger,
} from "../../metrics";
import { profileIdsOf } from "../../services/account-erasure";
import { createAuthService, type AuthConfig } from "../../services/auth";
import { jwtAlgorithmOf } from "../../services/auth/helpers";
import {
  revokeCireOrganiserSessions,
  type CireOrganiserRevokeConfig,
} from "../../services/cire-organiser-revoke";
import { endAppSessions, type DeletionAppsConfig } from "../../services/deletion-apps";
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
  deletionApps: DeletionAppsConfig;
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
    deletionApps,
  } = deps;

  for (const [key, backend] of Object.entries(rateLimiters)) {
    if (typeof (backend as RateLimiterBackend)?.check !== "function") {
      throw new Error(`AuthRateLimiters.${key} must have a check() method`);
    }
  }

  const jwksResponse = {
    keys: [
      {
        ...authConfig.jwtPublicKeyJwk,
        use: "sig",
        alg: jwtAlgorithmOf(authConfig.jwtPublicKey),
        kid: authConfig.jwtKid,
        key_ops: ["verify"],
      },
    ],
  };

  const auth = createAuthService(authConfig);

  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));

  const handleError = (e: unknown) => publicError(e, loggerLayer);

  const resolveIp = (headers: Record<string, string | undefined>, socketIp: string | null) =>
    getClientIp(headers, { ...clientIpConfig, socketIp });

  type IpCtx = {
    server: { requestIP?: (req: Request) => { address?: string } | null } | null;
    request: Request;
  };
  const socketIpOf = (ctx: IpCtx): string | null =>
    ctx.server?.requestIP?.(ctx.request)?.address ?? null;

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

  const rl = rateLimiters;

  async function rateLimit(
    headers: Record<string, string | undefined>,
    socketIp: string | null,
    endpoint: AuthRateLimitedEndpoint,
    limiter: RateLimiterBackend,
  ): Promise<{ error: string } | null> {
    const ip = resolveIp(headers, socketIp);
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

  async function turnstileGate(
    endpoint: AuthTurnstileEndpoint,
    token: string | undefined,
    headers: Record<string, string | undefined>,
  ): Promise<{ error: string } | null> {
    if (!turnstileVerifier) return null;
    const remoteip = headers["cf-connecting-ip"] ?? null;
    const result = await turnstileVerifier.verify(token, remoteip);
    if (!result.ok) {
      metricAuthTurnstileRejected(endpoint);
      return { error: "turnstile_failed" };
    }
    return null;
  }

  const { liveSession, liveSessionGate } = createLiveSessionCheck({ auth, run, cookieConfig });

  const { replaceSession } = createSessionReplacer({ auth, run, cookieConfig });

  const forkCireOrganiserRevoke = (
    accountId: string,
    trigger: CireSessionRevokeTrigger,
  ): Effect.Effect<void, never, Db> =>
    forkBackground(revokeCireOrganiserSessions(cireOrganiserRevoke, accountId, trigger));

  const forkAppSignOut = (
    accountId: string,
    trigger: Exclude<AppSessionRevokeTrigger, "account_deletion">,
  ): Effect.Effect<void, never, Db> =>
    forkBackground(
      Effect.all(
        [
          revokeCireOrganiserSessions(cireOrganiserRevoke, accountId, trigger),
          endAppSessions(deletionApps, profileIdsOf(accountId), trigger),
        ],
        { concurrency: "unbounded", discard: true },
      ),
    );

  type Principal =
    | { unauthorized: true }
    | {
        unauthorized: false;
        accountId: string;
        profileId: string;
        sessionBinding: string | null;
        restricted: boolean;
      };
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
    forkAppSignOut,
  };
}

export type AuthRouteContext = ReturnType<typeof createAuthRouteContext>;
