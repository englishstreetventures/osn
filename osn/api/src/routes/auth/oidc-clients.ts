import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal } from "../../lib/auth-derive";
import { validateClientRegistration } from "../../services/auth";
import type { AuthRouteContext } from "./context";
import { oidcErrorResponse, ownedClientSummary } from "./response-schemas";

export function createOidcClientRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, rl } = ctx;

  const resolveCaller = async (
    authHeader: string | undefined,
  ): Promise<{ accountId: string; profileId: string; sessionBinding: string | null } | null> => {
    const claims = await resolveAccessTokenPrincipal(auth, authHeader);
    if (!claims) return null;
    const profile = await run(auth.findProfileById(claims.profileId));
    return profile
      ? {
          accountId: profile.accountId,
          profileId: claims.profileId,
          sessionBinding: claims.sessionBinding,
        }
      : null;
  };

  const resolveOwner = async (authHeader: string | undefined): Promise<string | null> =>
    (await resolveCaller(authHeader))?.accountId ?? null;

  return new Elysia()
    .post(
      "/oidc/clients",
      {
        body: t.Object({
          name: t.String({ minLength: 1, maxLength: 128 }),
          redirect_uris: t.Array(t.String({ minLength: 1, maxLength: 1024 }), {
            minItems: 1,
            maxItems: 16,
          }),
          logo_url: t.Optional(t.String({ maxLength: 1024 })),
          confidential: t.Optional(t.Boolean()),
        }),
        response: {
          201: t.Object({
            client: ownedClientSummary,
            client_secret: t.Union([t.String(), t.Null()]),
          }),
          400: oidcErrorResponse,
          401: oidcErrorResponse,
          409: oidcErrorResponse,
          429: oidcErrorResponse,
          500: oidcErrorResponse,
        },
        detail: { operationId: "registerOidcClient", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "oidc_client_create",
          rl.oidcClientCreate,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const caller = await resolveCaller(headers.authorization);
          if (caller === null) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const { accountId } = caller;
          const staleErr = await ctx.liveSessionGate(
            "oidc_client_create",
            accountId,
            caller,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }

          const validated = validateClientRegistration({
            name: body.name,
            redirectUris: body.redirect_uris,
            logoUrl: body.logo_url ?? null,
          });
          if (!validated.ok) {
            set.status = 400;
            return { error: "invalid_request", message: validated.message };
          }

          const result = await run(
            auth.registerOidcClient({
              ownerAccountId: accountId,
              name: validated.name,
              redirectUris: validated.redirectUris,
              logoUrl: validated.logoUrl,
              confidential: body.confidential ?? false,
            }),
          );

          set.status = 201;
          return {
            client: result.client,
            client_secret: result.clientSecret,
          };
        } catch (e) {
          const tagged = e as { _tag?: string; code?: string; description?: string };
          if (tagged?._tag === "OidcError") {
            set.status = 400;
            return { error: tagged.code, message: tagged.description };
          }
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .get(
      "/oidc/clients",
      {
        response: {
          200: t.Object({ clients: t.Array(ownedClientSummary) }),
          400: oidcErrorResponse,
          401: oidcErrorResponse,
          429: oidcErrorResponse,
          500: oidcErrorResponse,
        },
        detail: { operationId: "listOidcClients", security: [{ bearerAuth: [] }] },
      },
      async ({ headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "oidc_client_list",
          rl.oidcClientList,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const accountId = await resolveOwner(headers.authorization);
          if (accountId === null) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const clients = await run(auth.listOwnedOidcClients(accountId));
          return { clients };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .delete(
      "/oidc/clients/:clientId",
      {
        params: t.Object({ clientId: t.String({ minLength: 1, maxLength: 128 }) }),
        response: {
          200: t.Object({ success: t.Boolean() }),
          400: oidcErrorResponse,
          401: oidcErrorResponse,
          404: oidcErrorResponse,
          429: oidcErrorResponse,
          500: oidcErrorResponse,
        },
        detail: { operationId: "disableOidcClient", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "oidc_client_disable",
          rl.oidcClientDisable,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const accountId = await resolveOwner(headers.authorization);
          if (accountId === null) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const { disabled } = await run(auth.disableOwnedOidcClient(accountId, params.clientId));
          if (!disabled) {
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
