import { beginLogin, completeLogin, readReturnTo } from "@shared/osn-auth-client/oidc-rp";
import type { BeginLoginOptions, OidcConfig } from "@shared/osn-auth-client/oidc-rp";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import {
  buildOidcTxCookies,
  buildOrganiserSessionCookies,
  clearOidcTxCookies,
  clearOrganiserSessionCookies,
  clearRemovalCookie,
  parseOidcTxCookie,
  parseOrganiserSessionToken,
} from "../lib/cookie";
import { metricOidcLogin } from "../metrics";
import { rateLimitMiddleware } from "../middleware/rate-limit";
import { runCire } from "../observability";
import { organiserSessionService } from "../services/organiser-session";
import type { OsnProfileDisplayResolver } from "../services/osn-bridge";

const PREFIX = "/api/auth";

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const SIGN_IN_MAX_AGE_SECONDS = 12 * 60 * 60;

const redirect = (location: string, cookies: string[]): Response => {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 302, headers });
};

const isResumable = (pathname: string, page: string): boolean =>
  page !== "/" && !page.startsWith("//") && !page.includes("\\") && !/^\/login\/*$/.test(pathname);

const failureLanding = (
  returnTo: string | null,
  portalOrigins: readonly string[],
  loginFallbackUrl: string,
  reason: string,
): string => {
  if (returnTo) {
    const back = new URL(returnTo);
    if (portalOrigins.includes(back.origin)) {
      const login = new URL("/login/", back.origin);
      const page = back.pathname + back.search + back.hash;
      if (isResumable(back.pathname, page)) login.searchParams.set("returnTo", page);
      login.searchParams.set("auth_error", reason);
      return login.toString();
    }
    back.searchParams.set("auth_error", reason);
    return back.toString();
  }
  const fallback = new URL(loginFallbackUrl);
  fallback.searchParams.set("auth_error", reason);
  return fallback.toString();
};

const portalLoginFor = (
  rawReturnTo: unknown,
  portalOrigins: readonly string[],
  loginFallbackUrl: string,
): string => {
  try {
    const origin = new URL(String(rawReturnTo)).origin;
    if (portalOrigins.includes(origin)) return new URL("/login/", origin).toString();
  } catch {}
  return loginFallbackUrl;
};

const errorRedirect = (location: string, secure: boolean): Response =>
  redirect(location, clearOidcTxCookies({ secure }));

export interface AuthOidcRouteOptions {
  /** Fully-built RP config; `null` ⇒ the tier has no OIDC credentials. */
  oidc: OidcConfig | null;
  /** Cookie `Secure` flag — set for every https tier. */
  secureCookies: boolean;
  /**
   * Absolute URL of the organiser login page (an allowlisted origin). Terminal
   * callback/start failures with no trusted `return_to` land here with an
   * `?auth_error` marker instead of rendering JSON to the browser.
   */
  loginFallbackUrl: string;
  /**
   * The host and vendor portals' origins. A failed sign-in whose trusted
   * `return_to` is on one of them lands on that portal's `/login/`.
   */
  portalOrigins: readonly string[];
  /**
   * Tight per-IP limiter for the pre-auth redirect legs (`/oidc/start`,
   * `/oidc/callback`). Fail-closed on an unresolved IP (429), like every other
   * cire limited route.
   */
  startLimiter: RateLimiterBackend;
  /**
   * Looser per-IP limiter for the session probe + sign-out. `/session` is
   * polled on every organiser page load, so it needs a far more generous bucket
   * than the redirect legs.
   */
  sessionLimiter: RateLimiterBackend;
  /**
   * Asks osn-api for a profile's handle, name and photo, for the probe to
   * refresh a session's once they are five minutes old. Uncached: a cache in
   * front would add its own life to the five minutes. Absent ⇒ the stored
   * columns are served as they are.
   */
  resolveProfileDisplays?: OsnProfileDisplayResolver | undefined;
}

/**
 * Organiser sign-in, the OIDC relying-party side.
 *
 * The browser never holds an OSN token here. It bounces to the issuer, comes
 * back with a code, and leaves with a cire session cookie — host-scoped to
 * `api.cireweddings.com`, opaque, SHA-256 hashed at rest, exactly like the
 * guest session. See `@shared/osn-auth-client/oidc-rp` for why the redirect URI
 * is a constant and why a token without `osn_profile_id` is refused.
 *
 * **CSRF.** Moving organiser auth from a bearer header to a cookie makes
 * organiser writes CSRF-eligible for the first time. Two things cover that, and
 * both must stay: the app-wide `originGuard(corsOrigins)` on every
 * state-changing method, and `SameSite=Lax` on the cookie itself — the same
 * pair the guest session has always relied on. `Lax` (not `Strict`) is forced
 * by the callback, which arrives as a top-level cross-site GET navigation.
 *
 * Both OIDC legs are GETs, so the origin guard does not apply to them; the
 * `state` match is what protects the callback.
 */
export const createAuthOidcRoutes = (
  db: Db,
  {
    oidc,
    secureCookies,
    loginFallbackUrl,
    portalOrigins,
    startLimiter,
    sessionLimiter,
    resolveProfileDisplays,
  }: AuthOidcRouteOptions,
) => {
  const redirectLegs = new Elysia({ prefix: PREFIX })
    .use(rateLimitMiddleware(startLimiter))
    .get("/oidc/start", async ({ query }) => {
      if (!oidc) {
        metricOidcLogin("bad_request");
        return errorRedirect(
          failureLanding(
            null,
            portalOrigins,
            portalLoginFor(query["return_to"], portalOrigins, loginFallbackUrl),
            "sign_in_unavailable",
          ),
          secureCookies,
        );
      }
      const returnTo = typeof query["return_to"] === "string" ? query["return_to"] : "";
      const options: BeginLoginOptions = { maxAge: SIGN_IN_MAX_AGE_SECONDS };
      if (query["prompt"] === "create" || query["prompt"] === "select_account") {
        options.prompt = query["prompt"];
      }
      const started = await beginLogin(oidc, returnTo, options);
      if (!started) {
        metricOidcLogin("bad_request");
        return new Response(JSON.stringify({ error: "invalid_return_to" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      metricOidcLogin("start");
      return redirect(
        started.authorizeUrl,
        buildOidcTxCookies(started.tx, {
          secure: secureCookies,
          maxAgeSeconds: started.txMaxAgeSeconds,
        }),
      );
    })
    .get("/oidc/callback", async ({ query, request }) => {
      if (!oidc) {
        metricOidcLogin("bad_request");
        return errorRedirect(
          failureLanding(null, portalOrigins, loginFallbackUrl, "sign_in_unavailable"),
          secureCookies,
        );
      }
      const tx = parseOidcTxCookie(request.headers.get("cookie"), secureCookies);

      if (typeof query["error"] === "string") {
        metricOidcLogin("provider_error");
        return errorRedirect(
          failureLanding(
            await readReturnTo(oidc, tx),
            portalOrigins,
            loginFallbackUrl,
            "sign_in_declined",
          ),
          secureCookies,
        );
      }

      const began = Temporal.Now.instant();
      const result = await completeLogin(oidc, {
        code: typeof query["code"] === "string" ? query["code"] : null,
        state: typeof query["state"] === "string" ? query["state"] : null,
        tx,
      });

      if (!result.ok) {
        metricOidcLogin(result.reason);
        return errorRedirect(
          failureLanding(result.returnTo, portalOrigins, loginFallbackUrl, "sign_in_failed"),
          secureCookies,
        );
      }

      const session = await runCire(
        organiserSessionService.create(result.identity, began, SESSION_TTL_SECONDS).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTags({
            OrganiserSessionRevoked: () => Effect.succeed(null),
            OrganiserSessionWriteError: () => Effect.succeed(null),
          }),
        ),
      );
      if (!session) {
        metricOidcLogin("exchange_failed");
        return errorRedirect(
          failureLanding(result.returnTo, portalOrigins, loginFallbackUrl, "sign_in_failed"),
          secureCookies,
        );
      }

      const priorToken = parseOrganiserSessionToken(request.headers.get("cookie"), secureCookies);
      if (priorToken && priorToken !== session.token) {
        try {
          await runCire(
            organiserSessionService.revoke(priorToken).pipe(
              Effect.provideService(DbService, db),
              Effect.catchCause(() =>
                Effect.logError("OIDC callback could not revoke prior organiser session"),
              ),
            ),
          );
        } catch {}
      }

      metricOidcLogin("callback_ok");
      return redirect(result.returnTo, [
        ...buildOrganiserSessionCookies(session.token, {
          secure: secureCookies,
          maxAgeSeconds: SESSION_TTL_SECONDS,
        }),
        ...clearOidcTxCookies({ secure: secureCookies }),
      ]);
    });

  const sessionRoutes = new Elysia({ prefix: PREFIX })
    .use(rateLimitMiddleware(sessionLimiter))
    .get("/session", async ({ request }) => {
      const token = parseOrganiserSessionToken(request.headers.get("cookie"), secureCookies);
      if (!token) return { signedIn: false as const };
      const session = await runCire(
        organiserSessionService.validate(token).pipe(
          Effect.flatMap((live) =>
            organiserSessionService.refreshProfile(live, resolveProfileDisplays),
          ),
          Effect.provideService(DbService, db),
          Effect.catchTag("OrganiserSessionInvalid", () => Effect.succeed(null)),
        ),
      );
      if (!session) return { signedIn: false as const };
      return {
        signedIn: true as const,
        osnProfileId: session.osnProfileId,
        email: session.email,
        handle: session.handle,
        displayName: session.displayName,
        avatarUrl: session.avatarUrl,
        expiresAt: epochMillisecondsToIso(session.expiresAt.epochMilliseconds),
      };
    })
    .post("/signout", async ({ request, query, set }) => {
      const token = parseOrganiserSessionToken(request.headers.get("cookie"), secureCookies);
      if (token) {
        await runCire(
          Effect.gen(function* () {
            if (query["all"] === "1") {
              const session = yield* organiserSessionService
                .validate(token)
                .pipe(Effect.catchTag("OrganiserSessionInvalid", () => Effect.succeed(null)));
              if (session) {
                yield* organiserSessionService.revokeAllForProfile(session.osnProfileId);
                return;
              }
            }
            yield* organiserSessionService.revoke(token);
          }).pipe(
            Effect.provideService(DbService, db),
            Effect.catchTag("OrganiserSessionWriteError", () => Effect.void),
          ),
        );
      }
      set.headers["set-cookie"] = [
        ...clearOrganiserSessionCookies({ secure: secureCookies }),
        clearRemovalCookie({ secure: secureCookies }),
      ];
      return { ok: true };
    });

  return new Elysia().use(redirectLegs).use(sessionRoutes);
};
