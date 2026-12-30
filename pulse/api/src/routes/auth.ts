import { DbLive, type Db } from "@pulse/db/service";
import { beginLogin, completeLogin, readReturnTo } from "@shared/osn-auth-client/oidc-rp";
import type { OidcConfig } from "@shared/osn-auth-client/oidc-rp";
import {
  createRateLimiter,
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Elysia } from "elysia";

import { currentTime, toIso } from "../lib/clock";
import {
  buildOidcTxCookies,
  buildWebSessionCookies,
  clearOidcTxCookies,
  clearWebSessionCookies,
  parseOidcTxCookie,
  parseWebSessionToken,
} from "../lib/cookie";
import { PULSE_IP_LIMITS } from "../lib/rate-limit";
import { metricOidcLogin } from "../metrics";
import { webSessionService } from "../services/webSession";

const PREFIX = "/api/auth";

interface OpenApiSchemaNode {
  readonly type: string | readonly string[];
  readonly format?: string;
  readonly properties?: { readonly [property: string]: OpenApiSchemaNode };
  readonly required?: readonly string[];
}

const docSchema = (schema: OpenApiSchemaNode) => schema as never;

const jsonResponse = (description: string, schema: OpenApiSchemaNode) => ({
  description,
  content: { "application/json": { schema: docSchema(schema) } },
});

const jsonErrorResponse = (description: string) =>
  jsonResponse(description, {
    type: "object",
    properties: { error: { type: "string" } },
    required: ["error"],
  });

const rateLimitedResponse = jsonErrorResponse("Per-IP rate limit exceeded.");

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Tight per-IP bucket for the redirect legs. Each `/oidc/start` mints a
 * transaction and each `/oidc/callback` costs an issuer token exchange plus a
 * session insert, so a low ceiling is both safe and generous: a human signs in
 * once, and a retry loop after a failure is a handful of clicks. Budget in
 * `PULSE_IP_LIMITS`.
 */
export function createDefaultAuthStartRateLimiter(): RateLimiterBackend {
  return createRateLimiter(PULSE_IP_LIMITS.authStart);
}

/**
 * Looser per-IP bucket for `GET /session` + `POST /signout`. The session probe
 * runs on every page load of the web app, and a shared NAT egress puts many
 * legitimate users behind one key, so this needs far more headroom than the
 * redirect legs. Budget in `PULSE_IP_LIMITS`.
 */
export function createDefaultAuthSessionRateLimiter(): RateLimiterBackend {
  return createRateLimiter(PULSE_IP_LIMITS.authSession);
}

const redirect = (location: string, cookies: string[]): Response => {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 302, headers });
};

const errorRedirect = (
  returnTo: string | null,
  loginFallbackUrl: string,
  reason: string,
  secure: boolean,
): Response => {
  const url = new URL(returnTo ?? loginFallbackUrl);
  url.searchParams.set("auth_error", reason);
  return redirect(url.toString(), clearOidcTxCookies({ secure }));
};

export interface AuthRouteOptions {
  /** Fully-built RP config; `null` ⇒ the tier has no OIDC credentials. */
  oidc: OidcConfig | null;
  /** Cookie `Secure` flag — set for every https tier. */
  secureCookies: boolean;
  /**
   * Absolute URL of the Pulse web login page (an allowlisted origin). Terminal
   * callback/start failures with no trusted `return_to` land here with an
   * `?auth_error` marker instead of rendering JSON to the browser.
   */
  loginFallbackUrl: string;
  /** Per-IP limiter for the redirect legs. Defaults to the in-memory backend. */
  startLimiter?: RateLimiterBackend;
  /** Per-IP limiter for the session probe + sign-out. */
  sessionLimiter?: RateLimiterBackend;
  /**
   * Client-IP trust policy, same value the events routes get. Defaults
   * to `{}` — direct mode, socket peer only, never a spoofable
   * `x-forwarded-for`.
   */
  clientIpConfig?: Omit<ClientIpOptions, "socketIp">;
}

export const createAuthRoutes = (
  dbLayer: Layer.Layer<Db> = DbLive,
  {
    oidc,
    secureCookies,
    loginFallbackUrl,
    startLimiter = createDefaultAuthStartRateLimiter(),
    sessionLimiter = createDefaultAuthSessionRateLimiter(),
    clientIpConfig = {},
  }: AuthRouteOptions,
) => {
  const runtime = ManagedRuntime.make(dbLayer);

  const resolveIp = (
    headers: Record<string, string | undefined>,
    server: { requestIP?: (req: Request) => { address?: string } | null } | null,
    request: Request,
  ): string =>
    getClientIp(headers, {
      ...clientIpConfig,
      socketIp: server?.requestIP?.(request)?.address ?? null,
    });

  const checkPerIpLimit = async (ip: string, limiter: RateLimiterBackend): Promise<boolean> => {
    if (isUnresolvedIp(ip)) return false;
    try {
      return await limiter.check(ip);
    } catch {
      return false;
    }
  };

  const redirectLegs = new Elysia({ prefix: PREFIX })
    .get(
      "/oidc/start",
      {
        detail: {
          operationId: "startOidcSignIn",
          summary: "Begin OSN OIDC sign-in",
          responses: {
            302: {
              description:
                "Redirect to the OSN authorize endpoint, carrying the transaction cookie. On a misconfigured issuer, a redirect back to the app with an `?auth_error=` marker instead.",
            },
            400: jsonErrorResponse("`return_to` is missing or not an allowlisted origin."),
            429: rateLimitedResponse,
          },
        },
      },
      async ({ query, headers, server, request }) => {
        const ip = resolveIp(headers, server, request);
        if (!(await checkPerIpLimit(ip, startLimiter))) {
          return new Response(JSON.stringify({ error: "rate_limited" }), {
            status: 429,
            headers: { "content-type": "application/json" },
          });
        }
        if (!oidc) {
          metricOidcLogin("bad_request");
          return errorRedirect(null, loginFallbackUrl, "sign_in_unavailable", secureCookies);
        }
        const returnTo = typeof query["return_to"] === "string" ? query["return_to"] : "";
        const prompt =
          query["prompt"] === "create" || query["prompt"] === "select_account"
            ? query["prompt"]
            : undefined;
        const started = await beginLogin(oidc, returnTo, prompt ? { prompt } : {});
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
      },
    )
    .get(
      "/oidc/callback",
      {
        detail: {
          operationId: "completeOidcSignIn",
          summary: "Complete OSN OIDC sign-in",
          responses: {
            302: {
              description:
                "Redirect back to `return_to`, setting the Pulse session cookie and clearing the transaction cookie. Every failure path redirects to the same place with an `?auth_error=` marker instead.",
            },
            429: rateLimitedResponse,
          },
        },
      },
      async ({ query, headers, server, request }) => {
        const ip = resolveIp(headers, server, request);
        if (!(await checkPerIpLimit(ip, startLimiter))) {
          return new Response(JSON.stringify({ error: "rate_limited" }), {
            status: 429,
            headers: { "content-type": "application/json" },
          });
        }
        if (!oidc) {
          metricOidcLogin("bad_request");
          return errorRedirect(null, loginFallbackUrl, "sign_in_unavailable", secureCookies);
        }
        const tx = parseOidcTxCookie(request.headers.get("cookie"), secureCookies);

        if (typeof query["error"] === "string") {
          metricOidcLogin("provider_error");
          return errorRedirect(
            await readReturnTo(oidc, tx),
            loginFallbackUrl,
            "sign_in_declined",
            secureCookies,
          );
        }

        const began = currentTime();
        const result = await completeLogin(oidc, {
          code: typeof query["code"] === "string" ? query["code"] : null,
          state: typeof query["state"] === "string" ? query["state"] : null,
          tx,
        });

        if (!result.ok) {
          metricOidcLogin(result.reason);
          return errorRedirect(result.returnTo, loginFallbackUrl, "sign_in_failed", secureCookies);
        }

        const session = await runtime.runPromise(
          webSessionService.create(result.identity, began, SESSION_TTL_SECONDS).pipe(
            Effect.catchTags({
              WebSessionRevoked: () => Effect.succeed(null),
              WebSessionWriteError: () => Effect.succeed(null),
            }),
          ),
        );
        if (!session) {
          metricOidcLogin("exchange_failed");
          return errorRedirect(result.returnTo, loginFallbackUrl, "sign_in_failed", secureCookies);
        }

        const priorToken = parseWebSessionToken(request.headers.get("cookie"), secureCookies);
        if (priorToken && priorToken !== session.token) {
          try {
            await runtime.runPromise(
              webSessionService
                .revoke(priorToken)
                .pipe(
                  Effect.catchCause(() =>
                    Effect.logError("OIDC callback could not revoke prior web session"),
                  ),
                ),
            );
          } catch {}
        }

        metricOidcLogin("callback_ok");
        return redirect(result.returnTo, [
          ...buildWebSessionCookies(session.token, {
            secure: secureCookies,
            maxAgeSeconds: SESSION_TTL_SECONDS,
          }),
          ...clearOidcTxCookies({ secure: secureCookies }),
        ]);
      },
    );

  const sessionRoutes = new Elysia({ prefix: PREFIX })
    .get(
      "/session",
      {
        detail: {
          operationId: "getWebSession",
          summary: "Who is signed in",
          responses: {
            200: jsonResponse(
              "The viewer's session. The identity fields are present only when `signedIn` is true.",
              {
                type: "object",
                properties: {
                  signedIn: { type: "boolean" },
                  osnProfileId: { type: "string" },
                  email: { type: ["string", "null"] },
                  handle: { type: ["string", "null"] },
                  displayName: { type: ["string", "null"] },
                  avatarUrl: { type: ["string", "null"] },
                  expiresAt: { type: "string", format: "date-time" },
                },
                required: ["signedIn"],
              },
            ),
            429: rateLimitedResponse,
          },
        },
      },
      async ({ headers, server, request, set }) => {
        const ip = resolveIp(headers, server, request);
        if (!(await checkPerIpLimit(ip, sessionLimiter))) {
          set.status = 429;
          return { error: "rate_limited" } as const;
        }
        const token = parseWebSessionToken(request.headers.get("cookie"), secureCookies);
        if (!token) return { signedIn: false as const };
        const session = await runtime.runPromise(
          webSessionService.validate(token).pipe(
            Effect.flatMap((live) => webSessionService.refreshProfile(live)),
            Effect.catchTag("WebSessionInvalid", () => Effect.succeed(null)),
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
          expiresAt: toIso(session.expiresAt),
        };
      },
    )
    .post(
      "/signout",
      {
        detail: {
          operationId: "signOutWebSession",
          summary: "Drop the Pulse session cookie",
          responses: {
            200: jsonResponse("Signed out. Always 200, with or without a live session.", {
              type: "object",
              properties: { ok: { type: "boolean" } },
              required: ["ok"],
            }),
            429: rateLimitedResponse,
          },
        },
      },
      async ({ query, headers, server, request, set }) => {
        const ip = resolveIp(headers, server, request);
        if (!(await checkPerIpLimit(ip, sessionLimiter))) {
          set.status = 429;
          return { error: "rate_limited" } as const;
        }
        const token = parseWebSessionToken(request.headers.get("cookie"), secureCookies);
        if (token) {
          await runtime.runPromise(
            Effect.gen(function* () {
              if (query["all"] === "1") {
                const session = yield* webSessionService
                  .validate(token)
                  .pipe(Effect.catchTag("WebSessionInvalid", () => Effect.succeed(null)));
                if (session) {
                  yield* webSessionService.revokeAllForProfiles([session.osnProfileId]);
                  return;
                }
              }
              yield* webSessionService.revoke(token);
            }).pipe(Effect.catchTag("WebSessionWriteError", () => Effect.void)),
          );
        }
        set.headers["set-cookie"] = clearWebSessionCookies({ secure: secureCookies });
        return { ok: true } as const;
      },
    );

  return new Elysia().use(redirectLegs).use(sessionRoutes);
};
