import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal } from "../../lib/auth-derive";
import type { AuthRouteContext } from "./context";
import { errorResponse, publicProfile } from "./response-schemas";

export function createProfileSwitchRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, rl } = ctx;
  return new Elysia()
    .get(
      "/profiles/list",
      {
        response: {
          200: t.Object({
            profiles: t.Array(publicProfile),
            maxProfiles: t.Integer(),
            mainProfileId: t.Union([t.String(), t.Null()]),
          }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listAccountProfiles", security: [{ bearerAuth: [] }] },
      },
      async ({ headers, set, server, request }) => {
        set.headers["cache-control"] = "private, no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "profile_list",
          rl.profileList,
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
          return await run(auth.listAccountProfiles(profile.accountId));
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/profiles/switch",
      {
        body: t.Object({
          profile_id: t.String({ pattern: "^usr_[a-f0-9]{12}$" }),
        }),
        response: {
          200: t.Object({
            access_token: t.String(),
            expires_in: t.Number(),
            profile: publicProfile,
          }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "switchProfile", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "profile_switch",
          rl.profileSwitch,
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
            "profile_switch",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (live.sessionHash === null) {
            set.status = 409;
            return live.refusal;
          }
          const result = await run(
            auth.switchProfile(profile.accountId, body.profile_id, live.sessionHash),
          );
          return {
            access_token: result.accessToken,
            expires_in: result.expiresIn,
            profile: result.profile,
          };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    );
}
