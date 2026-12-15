import { Effect } from "effect";
import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal } from "../../lib/auth-derive";
import { buildClearSessionCookies, readSessionCookie } from "../../lib/cookie-session";
import type { AuthRouteContext } from "./context";
import { errorResponse, sessionSummary } from "./response-schemas";

export function createSessionRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, rl, cookieConfig } = ctx;
  const { forkCireOrganiserRevoke } = ctx;
  return new Elysia()
    .get(
      "/sessions",
      {
        response: {
          200: t.Object({ sessions: t.Array(sessionSummary) }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listSessions", security: [{ bearerAuth: [] }] },
      },
      async ({ headers, set, server, request }) => {
        set.headers["cache-control"] = "private, no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "session_list",
          rl.sessionList,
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
          const cookieToken = readSessionCookie(headers.cookie, cookieConfig);
          const currentHash = cookieToken ? auth.hashSessionToken(cookieToken) : null;
          return await run(auth.listAccountSessions(profile.accountId, currentHash));
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .delete(
      "/sessions/:id",
      {
        params: t.Object({ id: t.String({ pattern: "^[0-9a-f]{16}$" }) }),
        response: {
          200: t.Object({ success: t.Boolean(), revokedSelf: t.Boolean() }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "revokeSession", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "session_revoke",
          rl.sessionRevoke,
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
            "session_revoke",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }
          const cookieToken = readSessionCookie(headers.cookie, cookieConfig);
          const currentHash = cookieToken ? auth.hashSessionToken(cookieToken) : null;
          const result = await run(
            auth.revokeAccountSession(profile.accountId, params.id, currentHash),
          );
          if (result.revokedSelf) {
            set.headers["set-cookie"] = buildClearSessionCookies(cookieConfig);
          }
          return { success: true, revokedSelf: result.revokedSelf };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/sessions/revoke-all-other",
      {
        response: {
          200: t.Object({ success: t.Boolean() }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "revokeAllOtherSessions", security: [{ bearerAuth: [] }] },
      },
      async ({ headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "session_revoke",
          rl.sessionRevoke,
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
            "session_revoke_others",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (live.sessionHash === null) {
            set.status = 409;
            return live.refusal;
          }
          const currentHash = live.sessionHash;
          await run(
            auth
              .revokeAllOtherAccountSessions(profile.accountId, currentHash)
              .pipe(
                Effect.andThen(forkCireOrganiserRevoke(profile.accountId, "sign_out_everywhere")),
              ),
          );
          return { success: true };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    );
}
