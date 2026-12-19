import {
  extractClaims,
  type OsnAuthOptions as SharedOsnAuthOptions,
} from "@shared/osn-auth-client";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { parseOrganiserSessionToken } from "../lib/cookie";
import { runCire } from "../observability";
import {
  organiserSessionService,
  type ValidatedOrganiserSession,
} from "../services/organiser-session";

export interface OsnAuthOptions extends SharedOsnAuthOptions {
  /**
   * Enables the organiser session cookie. Omitted ⇒ bearer only (the shape a
   * few narrow unit tests still build).
   */
  db?: Db;
  /** True on HTTPS tiers (`__Host-cire_org_session`); false on local HTTP (`cire_org_session`). */
  secureCookies?: boolean;
}

interface OsnCaller {
  readonly osnProfileId: string | undefined;
  readonly organiserSession: ValidatedOrganiserSession | null;
}

async function resolveOsnCaller(request: Request, options: OsnAuthOptions): Promise<OsnCaller> {
  const { db } = options;
  if (db) {
    const token = parseOrganiserSessionToken(
      request.headers.get("cookie"),
      options.secureCookies ?? false,
    );
    if (token) {
      const session = await runCire(
        organiserSessionService.validate(token).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTag("OrganiserSessionInvalid", () => Effect.succeed(null)),
        ),
      );
      if (session) return { osnProfileId: session.osnProfileId, organiserSession: session };
    }
  }

  const authorization = request.headers.get("authorization") ?? undefined;
  const claims = await extractClaims(authorization, options.jwksUrl, {
    testKey: options._testKey,
    audience: options.audience,
    issuer: options.issuer,
  });
  return { osnProfileId: claims?.profileId, organiserSession: null };
}

/**
 * The OSN profile behind a request, or undefined. The `cire_org_session`
 * cookie is tried first, then an `Authorization: Bearer` OSN access token —
 * see {@link osnAuth} for why each exists. For a caller outside that
 * middleware, as the realtime subscribe route is, which runs before the Elysia
 * app.
 */
export async function resolveOsnProfileId(
  request: Request,
  options: OsnAuthOptions,
): Promise<string | undefined> {
  return (await resolveOsnCaller(request, options)).osnProfileId;
}

/**
 * Names the OSN profile behind an organiser request. Two ways in, tried in
 * order:
 *
 * 1. **The `cire_org_session` cookie** — a cire session minted by the OIDC
 *    callback. This is how every browser reaches us now. Identity moved to the
 *    `musubi.social` zone, so `host.cireweddings.com` can neither run a passkey
 *    ceremony nor silent-refresh an OSN access token from OSN's HttpOnly cookie
 *    (that cookie is cross-site to us). The session row carries the real `usr_*`
 *    profile id taken from the ID token's first-party `osn_profile_id` claim, so
 *    everything downstream — `wedding_hosts`, all three ARC bridges — keys on
 *    exactly what it always did.
 *
 * 2. **`Authorization: Bearer` with an OSN access token** — for callers that
 *    are not this browser: a first-party OSN surface holding a live
 *    `aud: "osn-access"` token, and the route tests, which inject the verifying
 *    key directly. Verified by the shared client, audience enforced inside the
 *    single `jwtVerify` pass.
 *
 * A handler also reads `organiserSession`: the cookie's validated session, with
 * the address and names of the sign-in, or null for a Bearer caller.
 *
 * Neither ⇒ 401. Note the response code: `@osn/client`'s `authFetch` reads a
 * 401 as "token expired" and throws the session away, so an authenticated but
 * *forbidden* caller must get 403 from the role gates downstream, never 401.
 *
 * **CSRF.** Path 1 is a cookie, which makes organiser writes CSRF-eligible for
 * the first time. `originGuard(corsOrigins)` in `app.ts` covers every
 * state-changing method and the cookie is `SameSite=Lax`; that pair is the
 * whole defence and both have to stay.
 *
 * **Order.** The lookup is an Elysia `derive`, so it runs in the before-handle
 * phase in `.use` order, like `sessionAuth()`. A per-IP `rateLimitMiddleware`
 * mounted before this plugin answers a refused request with 429 before the
 * organiser session query or the token verify runs. Everything that reads
 * `osnProfileId` mounts after it: the role gates (`weddingMember()` and the
 * rest, derives too) and `rateLimitMiddlewareByUser`.
 *
 * Unnamed: Elysia deduplicates a named plugin, and this one carries no state
 * worth sharing.
 */
export function osnAuth(options: OsnAuthOptions) {
  return new Elysia()
    .derive("plugin", async ({ request }) => ({
      ...(await resolveOsnCaller(request, options)),
    }))
    .onBeforeHandle("plugin", ({ osnProfileId, set }) => {
      if (!osnProfileId) {
        set.status = 401;
        return { error: "unauthorised" };
      }
    });
}
