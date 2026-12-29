import { createHash, timingSafeEqual } from "node:crypto";

import type { OidcAuthorizeResult, OidcTokenResult } from "@shared/observability/metrics";
import { Effect, Result } from "effect";
import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal } from "../../lib/auth-derive";
import { readSessionCookie } from "../../lib/cookie-session";
import {
  buildBindingCookie,
  buildClearBindingCookie,
  readBindingCookie,
} from "../../lib/oidc-binding-cookie";
import { metricOidcAuthorize, metricOidcConsentGranted, metricOidcToken } from "../../metrics";
import { authorizeNeeds, type AuthorizeSession, type OidcErrorCode } from "../../services/auth";
import { revokeReachesCire } from "../../services/cire-organiser-revoke";
import type { AuthRouteContext } from "./context";
import {
  oidcConnectionSummary,
  oidcErrorResponse,
  oidcTokenResponse,
  publicProfile,
} from "./response-schemas";

const AUTHORIZE_RESULTS = new Set<string>([
  "login_required",
  "consent_required",
  "account_selection_required",
  "access_denied",
  "invalid_request",
  "invalid_client",
  "server_error",
]);

const authorizeResultOf = (code: OidcErrorCode): OidcAuthorizeResult =>
  AUTHORIZE_RESULTS.has(code) ? (code as OidcAuthorizeResult) : "invalid_request";

const tokenResultOf = (code: OidcErrorCode): OidcTokenResult =>
  code === "invalid_grant" || code === "invalid_client" ? code : "invalid_request";

const clientKindOf = (client: { isFirstParty: boolean }) =>
  client.isFirstParty ? "first_party" : "third_party";

const redirectHost = (redirectUri: string): string => {
  try {
    return new URL(redirectUri).host;
  } catch {
    return redirectUri;
  }
};

const AUTHORIZE_ERROR_COPY = {
  invalid_client:
    "We don't recognise the app that sent you here, so we can't continue the sign-in.",
  invalid_request:
    "This sign-in link is malformed or has expired. Return to the app and try again.",
  rate_limited: "Too many sign-in attempts. Please wait a moment and try again.",
} satisfies Record<string, string>;

const hasAuthorizeErrorCopy = (code: string): code is keyof typeof AUTHORIZE_ERROR_COPY =>
  Object.hasOwn(AUTHORIZE_ERROR_COPY, code);

const AUTHORIZE_ERROR_STYLE = `:root{color-scheme:dark;--background:#1c1c1c;--foreground:#f2f2f2;--card:#242424;--muted-foreground:#a3a3a3;--border:#333333}
@media(prefers-color-scheme:light){:root{color-scheme:light;--background:#ffffff;--foreground:#292929;--card:#ffffff;--muted-foreground:#5d5d5d;--border:#ececec}}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:var(--background);color:var(--foreground);
font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","SF Pro Display","SF Pro","Helvetica Neue",Helvetica,Arial,sans-serif;
font-size:13px;line-height:18px;letter-spacing:-0.15px;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
main{box-sizing:border-box;width:100%;max-width:28rem;padding:40px 24px}
.card{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:24px}
h1{margin:0 0 8px;font-size:14px;line-height:20px;font-weight:500}
p{margin:0;color:var(--muted-foreground)}`;

/**
 * What the error page's response carries besides the body: it loads nothing
 * and runs nothing, so its policy allows its own inline style and no more,
 * and no site may frame it.
 */
export const AUTHORIZE_ERROR_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
} as const;

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const renderAuthorizeErrorPage = (code: string, instanceName: string): string => {
  const message = hasAuthorizeErrorCopy(code)
    ? AUTHORIZE_ERROR_COPY[code]
    : AUTHORIZE_ERROR_COPY.invalid_request;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Can't complete sign-in · ${escapeHtml(instanceName)}</title>
<style>
${AUTHORIZE_ERROR_STYLE}
</style>
</head>
<body><main><div class="card">
<h1>Can't complete sign-in</h1>
<p>${message}</p>
</div></main></body>
</html>`;
};

const asOidcError = (e: unknown): { code: OidcErrorCode; description: string } | null => {
  const tagged = e as { _tag?: string; code?: OidcErrorCode; description?: string };
  if (tagged?._tag !== "OidcError" || !tagged.code) return null;
  return { code: tagged.code, description: tagged.description ?? "" };
};

const parseBasicAuth = (header: string | undefined): { id: string; secret: string } | null => {
  if (!header || !/^Basic\s/i.test(header)) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  } catch {
    return null;
  }
  const sep = decoded.indexOf(":");
  if (sep < 0) return null;
  try {
    return {
      id: decodeURIComponent(decoded.slice(0, sep)),
      secret: decodeURIComponent(decoded.slice(sep + 1)),
    };
  } catch {
    return null;
  }
};

export function createOidcRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, rl, cookieConfig, authConfig } = ctx;
  const { cireOrganiserRevoke, forkCireOrganiserRevoke } = ctx;

  const authorizeUiUrl = (() => {
    if (authConfig.authorizeUiUrl) return authConfig.authorizeUiUrl;
    const origin = Array.isArray(authConfig.origin) ? authConfig.origin[0] : authConfig.origin;
    return new URL("/authorize", origin ?? authConfig.issuerUrl).toString();
  })();

  const buildInteractionRedirect = (requestId: string, reason: string): string => {
    const url = new URL(authorizeUiUrl);
    url.searchParams.set("request", requestId);
    url.searchParams.set("reason", reason);
    return url.toString();
  };

  const bindingMatches = (
    bindingHash: string,
    cookieHeader: string | undefined,
    requestId: string,
  ): boolean => {
    const secret = readBindingCookie(cookieHeader, requestId, cookieConfig);
    if (secret === null) return false;
    const computed = createHash("sha256").update(secret).digest();
    let stored: Buffer;
    try {
      stored = Buffer.from(bindingHash, "hex");
    } catch {
      return false;
    }
    if (stored.length !== computed.length) return false;
    return timingSafeEqual(computed, stored);
  };

  const resolveSession = async (
    cookieHeader: string | undefined,
  ): Promise<AuthorizeSession | null> => {
    const token = readSessionCookie(cookieHeader, cookieConfig);
    if (!token) return null;
    const result = await run(Effect.result(auth.verifyRefreshToken(token)));
    if (!Result.isSuccess(result)) return null;
    return { accountId: result.success.accountId, authTime: result.success.authenticatedAt };
  };

  return new Elysia()
    .get(
      "/authorize",
      {
        response: {
          302: t.String(),
          400: t.Union([t.String(), oidcErrorResponse]),
          401: t.String(),
          429: t.String(),
          500: oidcErrorResponse,
        },
        detail: { operationId: "oidcAuthorize" },
      },
      async ({ query, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";
        set.headers["referrer-policy"] = "no-referrer";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "oidc_authorize",
          rl.oidcAuthorize,
        );
        if (rlErr) {
          set.status = 429;
          Object.assign(set.headers, AUTHORIZE_ERROR_HEADERS);
          return renderAuthorizeErrorPage("rate_limited", authConfig.instanceName);
        }

        const q = query as Record<string, string | undefined>;
        const params = {
          clientId: q["client_id"] ?? "",
          redirectUri: q["redirect_uri"] ?? "",
          responseType: q["response_type"] ?? "",
          scope: q["scope"] ?? null,
          state: q["state"] ?? null,
          nonce: q["nonce"] ?? null,
          codeChallenge: q["code_challenge"] ?? null,
          codeChallengeMethod: q["code_challenge_method"] ?? "",
          prompt: q["prompt"] ?? null,
          maxAge: q["max_age"] ?? null,
        };

        const validated = await run(Effect.result(auth.validateAuthorizeRequest(params)));

        if (Result.isFailure(validated)) {
          const oidc = asOidcError(validated.failure);
          if (!oidc) {
            metricOidcAuthorize({ result: "server_error", clientKind: "third_party" });
            const { status, body } = handleError(validated.failure);
            set.status = status;
            return body;
          }
          metricOidcAuthorize({
            result: authorizeResultOf(oidc.code),
            clientKind: "third_party",
          });
          set.status = oidc.code === "invalid_client" ? 401 : 400;
          Object.assign(set.headers, AUTHORIZE_ERROR_HEADERS);
          return renderAuthorizeErrorPage(oidc.code, authConfig.instanceName);
        }

        const outcome = validated.success;

        if (outcome.kind === "error") {
          metricOidcAuthorize({
            result: authorizeResultOf(outcome.code),
            clientKind: clientKindOf(outcome.client),
          });
          set.status = 302;
          set.headers["location"] = auth.buildOidcErrorRedirect(
            outcome.redirectUri,
            outcome.code,
            outcome.description,
            outcome.state,
          );
          return "";
        }

        const { request: authorizeRequest, prompts } = outcome;
        const clientKind = clientKindOf(authorizeRequest.client);
        const session = await resolveSession(headers.cookie);

        let prepared;
        try {
          prepared = await run(auth.prepareAuthorization(authorizeRequest, prompts, session));
        } catch (e) {
          metricOidcAuthorize({ result: "server_error", clientKind });
          const { status, body } = handleError(e);
          set.status = status;
          return body;
        }

        set.status = 302;
        if (prepared.kind === "code") {
          metricOidcAuthorize({ result: "redirected", clientKind });
          set.headers["location"] = auth.buildOidcCodeRedirect(
            authorizeRequest.redirectUri,
            prepared.code,
            authorizeRequest.state,
          );
          return "";
        }
        if (prepared.kind === "interaction") {
          metricOidcAuthorize({ result: "interaction", clientKind });
          set.headers["set-cookie"] = buildBindingCookie(
            prepared.requestId,
            prepared.bindingSecret,
            cookieConfig,
          );
          set.headers["location"] = buildInteractionRedirect(prepared.requestId, prepared.reason);
          return "";
        }
        metricOidcAuthorize({ result: authorizeResultOf(prepared.code), clientKind });
        set.headers["location"] = auth.buildOidcErrorRedirect(
          authorizeRequest.redirectUri,
          prepared.code,
          prepared.description,
          authorizeRequest.state,
        );
        return "";
      },
    )
    .get(
      "/authorize/context",
      {
        query: t.Object({ request: t.String({ pattern: "^oar_[a-f0-9]{12}$" }) }),
        response: {
          200: t.Object({
            client: t.Object({
              clientId: t.String(),
              name: t.String(),
              logoUrl: t.Union([t.String(), t.Null()]),
              firstParty: t.Boolean(),
              redirectDomain: t.String(),
            }),
            scopes: t.Array(t.String()),
            signedIn: t.Boolean(),
            pendingDeletion: t.Boolean(),
            profiles: t.Array(publicProfile),
            linkedProfileIds: t.Array(t.String()),
            mainProfileId: t.Union([t.String(), t.Null()]),
            chooseProfile: t.Boolean(),
            readyProfileIds: t.Array(t.String()),
          }),
          400: oidcErrorResponse,
          404: oidcErrorResponse,
          429: oidcErrorResponse,
          500: oidcErrorResponse,
        },
        detail: { operationId: "getOidcAuthorizeContext" },
      },
      async ({ query, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "oidc_authorize_context",
          rl.oidcAuthorizeContext,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }

        try {
          const parked = await run(auth.loadAuthorizeRequest(query.request));
          if (!parked || !bindingMatches(parked.bindingHash, headers.cookie, query.request)) {
            set.status = 404;
            return { error: "invalid_request", error_description: "Unknown or expired request" };
          }

          const client = await run(auth.findOidcClient(parked.clientId));
          if (!client) {
            set.status = 404;
            return {
              error: "invalid_client",
              error_description: "Client is no longer available",
            };
          }

          const session = await resolveSession(headers.cookie);
          const accountId = session?.accountId ?? null;
          const [listed, account] =
            accountId === null
              ? [null, null]
              : await Promise.all([
                  run(auth.listAccountProfiles(accountId)),
                  run(auth.findAuthorizingAccount(accountId, client)),
                ]);
          const profiles = (listed?.profiles ?? []).filter(
            ({ id }) => !auth.isMainProfileOnly(client) || id === listed?.mainProfileId,
          );
          const pendingDeletion = account?.state === "pending_deletion";
          const linked =
            account?.state === "live" ? account.profiles.filter((p) => p.enabled !== null) : [];
          const mainProfile = profiles.find(({ id }) => id === listed?.mainProfileId);
          const needs = authorizeNeeds(parked, client, account);

          return {
            client: {
              clientId: client.clientId,
              name: client.name,
              logoUrl: client.logoUrl,
              firstParty: client.isFirstParty,
              redirectDomain: redirectHost(parked.redirectUri),
            },
            scopes: parked.scope.split(" ").filter((s) => s.length > 0),
            signedIn: accountId !== null,
            pendingDeletion,
            profiles,
            linkedProfileIds: linked.map((p) => p.profileId),
            mainProfileId: mainProfile?.id ?? null,
            chooseProfile: needs.chooseProfile,
            readyProfileIds: [...needs.readyProfileIds],
          };
        } catch (e) {
          const { status, body } = handleError(e);
          set.status = status;
          return body;
        }
      },
    )
    .post(
      "/authorize/decision",
      {
        body: t.Object({
          requestId: t.String({ pattern: "^oar_[a-f0-9]{12}$" }),
          profileId: t.String(),
          approved: t.Boolean(),
          consentShown: t.Optional(t.Boolean()),
        }),
        response: {
          200: t.Object({ redirectTo: t.String() }),
          400: oidcErrorResponse,
          401: oidcErrorResponse,
          429: oidcErrorResponse,
          500: oidcErrorResponse,
        },
        detail: { operationId: "submitOidcAuthorizeDecision" },
      },
      async ({ body, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "oidc_authorize_decision",
          rl.oidcAuthorizeDecision,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }

        const session = await resolveSession(headers.cookie);
        if (session === null) {
          set.status = 401;
          return { error: "unauthorized" };
        }

        const result = await run(
          Effect.result(
            auth.completeAuthorization({
              requestId: body.requestId,
              accountId: session.accountId,
              profileId: body.profileId,
              approved: body.approved,
              consentShown: body.consentShown,
              authTime: session.authTime,
              bindingSecret: readBindingCookie(headers.cookie, body.requestId, cookieConfig),
            }),
          ),
        );

        if (Result.isFailure(result)) {
          const oidc = asOidcError(result.failure);
          if (!oidc) {
            const { status, body: errBody } = handleError(result.failure);
            set.status = status;
            return errBody;
          }
          set.status = oidc.code === "invalid_client" ? 401 : 400;
          return { error: oidc.code, error_description: oidc.description };
        }

        if (result.success.isNewLink) {
          metricOidcConsentGranted(result.success.isFirstParty ? "first_party" : "third_party");
        }

        set.headers["set-cookie"] = buildClearBindingCookie(body.requestId, cookieConfig);
        return { redirectTo: result.success.redirectTo };
      },
    )
    .post(
      "/authorize/decline",
      {
        body: t.Object({ requestId: t.String({ pattern: "^oar_[a-f0-9]{12}$" }) }),
        response: {
          200: t.Object({ redirectTo: t.String() }),
          400: oidcErrorResponse,
          429: oidcErrorResponse,
          503: oidcErrorResponse,
        },
        detail: { operationId: "declineOidcAuthorizeRequest" },
      },
      async ({ body, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "oidc_authorize_decision",
          rl.oidcAuthorizeDecision,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }

        const result = await run(
          Effect.result(
            auth.declineAuthorization({
              requestId: body.requestId,
              bindingSecret: readBindingCookie(headers.cookie, body.requestId, cookieConfig),
            }),
          ),
        );

        if (Result.isFailure(result)) {
          const oidc = asOidcError(result.failure);
          if (!oidc) {
            const { status, body: errBody } = handleError(result.failure);
            set.status = status;
            return errBody;
          }
          set.status = 400;
          return { error: oidc.code, error_description: oidc.description };
        }

        set.headers["set-cookie"] = buildClearBindingCookie(body.requestId, cookieConfig);
        return { redirectTo: result.success.redirectTo };
      },
    )
    .post(
      "/oidc/token",
      {
        body: t.Object({
          grant_type: t.String(),
          code: t.Optional(t.String()),
          redirect_uri: t.Optional(t.String()),
          code_verifier: t.Optional(t.String()),
          client_id: t.Optional(t.String()),
          client_secret: t.Optional(t.String()),
        }),
        response: {
          200: oidcTokenResponse,
          400: oidcErrorResponse,
          401: oidcErrorResponse,
          429: oidcErrorResponse,
          500: oidcErrorResponse,
        },
        detail: { operationId: "exchangeOidcAuthorizationCode" },
      },
      async ({ body, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";
        set.headers["pragma"] = "no-cache";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "oidc_token",
          rl.oidcToken,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }

        const fail = (
          status: number,
          code: OidcErrorCode,
          description: string,
          clientKind: "first_party" | "third_party" = "third_party",
        ) => {
          metricOidcToken({ result: tokenResultOf(code), clientKind });
          set.status = status;
          return { error: code, error_description: description };
        };

        if (body.grant_type !== "authorization_code") {
          return fail(
            400,
            "unsupported_grant_type",
            "Only the authorization_code grant is supported here",
          );
        }

        const basic = parseBasicAuth(headers.authorization);
        if (basic && (body.client_secret !== undefined || body.client_id !== undefined)) {
          return fail(400, "invalid_request", "Use one client authentication method, not two");
        }

        const clientId = basic?.id ?? body.client_id;
        const clientSecret = basic?.secret ?? body.client_secret ?? null;
        if (!clientId || !body.code || !body.redirect_uri || !body.code_verifier) {
          return fail(
            400,
            "invalid_request",
            "client_id, code, redirect_uri and code_verifier are all required",
          );
        }

        const result = await run(
          Effect.result(
            auth.exchangeAuthorizationCode({
              clientId,
              clientSecret,
              code: body.code,
              redirectUri: body.redirect_uri,
              codeVerifier: body.code_verifier,
            }),
          ),
        );

        if (Result.isFailure(result)) {
          const oidc = asOidcError(result.failure);
          if (!oidc) {
            metricOidcToken({ result: "invalid_request", clientKind: "third_party" });
            const { status, body: errBody } = handleError(result.failure);
            set.status = status;
            return errBody;
          }
          if (oidc.code === "invalid_client" && basic) {
            set.headers["www-authenticate"] = 'Basic realm="oidc"';
          }
          return fail(oidc.code === "invalid_client" ? 401 : 400, oidc.code, oidc.description);
        }

        metricOidcToken({
          result: "ok",
          clientKind: result.success.isFirstParty ? "first_party" : "third_party",
        });
        return result.success.response;
      },
    )
    .get(
      "/oidc/connections",
      {
        response: {
          200: t.Object({ connections: t.Array(oidcConnectionSummary) }),
          400: oidcErrorResponse,
          401: oidcErrorResponse,
          429: oidcErrorResponse,
          500: oidcErrorResponse,
        },
        detail: { operationId: "listOidcConnections", security: [{ bearerAuth: [] }] },
      },
      async ({ headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "oidc_connections_list",
          rl.oidcConnectionsList,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const claims = await resolveAccessTokenPrincipal(auth, headers.authorization);
          if (!claims) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const profile = await run(auth.findProfileById(claims.profileId));
          if (!profile) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const connections = await run(auth.listProfileApps(profile.accountId));
          return { connections };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .delete(
      "/oidc/connections/:clientId",
      {
        params: t.Object({ clientId: t.String({ minLength: 1, maxLength: 128 }) }),
        query: t.Object({
          profileId: t.String({
            minLength: 1,
            maxLength: 64,
            description:
              "The profile to turn the app off for: `profileId` of the listed connection",
          }),
        }),
        response: {
          200: t.Object({ success: t.Boolean() }),
          400: oidcErrorResponse,
          401: oidcErrorResponse,
          404: oidcErrorResponse,
          409: oidcErrorResponse,
          429: oidcErrorResponse,
          500: oidcErrorResponse,
        },
        detail: { operationId: "revokeOidcConnection", security: [{ bearerAuth: [] }] },
      },
      async ({ params, query, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "oidc_connections_revoke",
          rl.oidcConnectionsRevoke,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const claims = await resolveAccessTokenPrincipal(auth, headers.authorization);
          if (!claims) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const profile = await run(auth.findProfileById(claims.profileId));
          if (!profile) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const staleErr = await ctx.liveSessionGate(
            "oidc_connections_revoke",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }
          const { revoked } = await run(
            auth
              .disableApp(profile.accountId, params.clientId, query.profileId)
              .pipe(
                Effect.tap(({ revoked: live }) =>
                  live && revokeReachesCire(cireOrganiserRevoke, params.clientId)
                    ? forkCireOrganiserRevoke(profile.accountId, "connection_revoked")
                    : Effect.void,
                ),
              ),
          );
          if (!revoked) {
            set.status = 404;
            return { error: "not_found" };
          }
          return { success: true };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    );
}
