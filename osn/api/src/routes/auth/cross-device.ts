import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal } from "../../lib/auth-derive";
import type { AuthRouteContext } from "./context";
import { toTokenResponseCookieOnly } from "./context";
import { errorResponse, publicProfile, tokenResponse } from "./response-schemas";

export function createCrossDeviceRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, sessionMetaFrom, rl, replaceSession } =
    ctx;
  return new Elysia()
    .post(
      "/login/cross-device/begin",
      async ({ set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "cross_device_begin",
          rl.crossDeviceBegin,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const result = await run(
            auth.beginCrossDeviceLogin(sessionMetaFrom(headers, socketIpOf({ server, request }))),
          );
          return result;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        response: {
          200: t.Object({
            requestId: t.String(),
            cdlSecret: t.String(),
            expiresAt: t.Number(),
          }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "beginCrossDeviceLogin" },
      },
    )
    .post(
      "/login/cross-device/:requestId/status",
      async ({ params, body, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "cross_device_poll",
          rl.crossDevicePoll,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const result = await run(auth.getCrossDeviceLoginStatus(params.requestId, body.secret));
          if (result.status === "approved") {
            set.headers["set-cookie"] = await replaceSession(
              headers.cookie,
              result.session.refreshToken,
            );
            return {
              status: result.status,
              session: toTokenResponseCookieOnly(result.session),
              profile: result.profile,
            };
          }
          return result;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({ requestId: t.String({ pattern: "^cdl_[a-f0-9]{12}$" }) }),
        body: t.Object({ secret: t.String() }),
        response: {
          200: t.Union([
            t.Object({
              status: t.Literal("pending"),
              uaLabel: t.Union([t.String(), t.Null()]),
            }),
            t.Object({
              status: t.Literal("approved"),
              session: tokenResponse,
              profile: publicProfile,
            }),
            t.Object({ status: t.Literal("rejected") }),
            t.Object({ status: t.Literal("expired") }),
          ]),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "getCrossDeviceLoginStatus" },
      },
    )
    .post(
      "/login/cross-device/:requestId/approve",
      async ({ params, body, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "cross_device_approve",
          rl.crossDeviceApprove,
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
            "cross_device_approve",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (live.refusal) {
            set.status = 409;
            return live.refusal;
          }
          const stepUpToken = body.step_up_token ?? headers["x-step-up-token"];
          if (!stepUpToken) {
            set.status = 403;
            return { error: "step_up_required" };
          }
          await run(
            auth.verifyStepUpForCrossDeviceApprove(profile.accountId, stepUpToken, {
              knownLiveFamilyId: live.familyId,
            }),
          );
          await run(
            auth.approveCrossDeviceLogin(
              params.requestId,
              body.secret,
              profile.accountId,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
          return { success: true };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({ requestId: t.String({ pattern: "^cdl_[a-f0-9]{12}$" }) }),
        body: t.Object({
          secret: t.String(),
          step_up_token: t.Optional(t.String()),
        }),
        response: {
          200: t.Object({ success: t.Boolean() }),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "approveCrossDeviceLogin", security: [{ bearerAuth: [] }] },
      },
    )
    .post(
      "/login/cross-device/:requestId/reject",
      async ({ params, body, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "cross_device_reject",
          rl.crossDeviceReject,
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
          await run(auth.rejectCrossDeviceLogin(params.requestId, body.secret));
          return { success: true };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({ requestId: t.String({ pattern: "^cdl_[a-f0-9]{12}$" }) }),
        body: t.Object({ secret: t.String() }),
        response: {
          200: t.Object({ success: t.Boolean() }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "rejectCrossDeviceLogin", security: [{ bearerAuth: [] }] },
      },
    );
}
