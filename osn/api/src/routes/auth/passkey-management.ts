import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal } from "../../lib/auth-derive";
import { parseOptionalJson } from "../../lib/optional-json-body";
import type { AuthRouteContext } from "./context";
import { errorResponse, passkeySummary } from "./response-schemas";

export function createPasskeyManagementRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, sessionMetaFrom, rl } = ctx;
  return new Elysia()
    .get(
      "/passkeys",
      {
        response: {
          200: t.Object({ passkeys: t.Array(passkeySummary) }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listPasskeys", security: [{ bearerAuth: [] }] },
      },
      async ({ headers, set, server, request }) => {
        set.headers["cache-control"] = "private, no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "passkey_list",
          rl.passkeyList,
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
          return await run(auth.listPasskeys(profile.accountId));
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .patch(
      "/passkeys/:id",
      {
        params: t.Object({ id: t.String({ pattern: "^pk_[a-f0-9]{12}$" }) }),
        body: t.Object({ label: t.String(), step_up_token: t.Optional(t.String()) }),
        response: {
          200: t.Object({ success: t.Boolean() }),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "renamePasskey", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "passkey_rename",
          rl.passkeyRename,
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
            "passkey_rename",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }
          const headerToken = headers["x-step-up-token"];
          const stepUpToken = body.step_up_token ?? headerToken;
          if (!stepUpToken) {
            set.status = 403;
            return { error: "step_up_required" };
          }
          await run(auth.verifyStepUpForPasskeyDelete(profile.accountId, stepUpToken, params.id));
          await run(auth.renamePasskey(profile.accountId, params.id, body.label));
          return { success: true };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .delete(
      "/passkeys/:id",
      {
        params: t.Object({ id: t.String({ pattern: "^pk_[a-f0-9]{12}$" }) }),
        parse: [parseOptionalJson, "application/json"],
        body: t.Optional(t.Object({ step_up_token: t.Optional(t.String()) })),
        response: {
          200: t.Object({ success: t.Boolean(), remaining: t.Number() }),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "deletePasskey", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "passkey_delete",
          rl.passkeyDelete,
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
          const live = await ctx.liveSession(
            "passkey_delete",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (live.sessionHash === null) {
            set.status = 409;
            return live.refusal;
          }
          const headerToken = headers["x-step-up-token"];
          const stepUpToken = body?.step_up_token ?? headerToken;
          if (!stepUpToken) {
            set.status = 403;
            return { error: "step_up_required" };
          }
          await run(auth.verifyStepUpForPasskeyDelete(profile.accountId, stepUpToken, params.id));
          const result = await run(
            auth.deletePasskey(
              profile.accountId,
              params.id,
              live.sessionHash,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
          return { success: true, remaining: result.remaining };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    );
}
