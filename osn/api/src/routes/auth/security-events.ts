import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal } from "../../lib/auth-derive";
import { EmailChangeHeldError } from "../../services/auth/errors";
import type { AuthRouteContext } from "./context";
import { errorResponse, securityEventSummary } from "./response-schemas";

const emailChangeHeldResponse = t.Object({
  error: t.Literal("email_change_held"),
  holdEndsAt: t.Number(),
});

export function createSecurityEventRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, rl } = ctx;
  return new Elysia()
    .get(
      "/account/security-events",
      async ({ headers, set, server, request }) => {
        set.headers["cache-control"] = "private, no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "security_event_list",
          rl.securityEventList,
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
          return await run(auth.listUnacknowledgedSecurityEvents(profile.accountId));
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        response: {
          200: t.Object({ events: t.Array(securityEventSummary) }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listSecurityEvents", security: [{ bearerAuth: [] }] },
      },
    )
    .post(
      "/account/security-events/:id/ack",
      async ({ params, body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "security_event_ack",
          rl.securityEventAck,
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
            "security_event_ack",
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
          const result = await run(
            auth.acknowledgeSecurityEvent(profile.accountId, params.id, stepUpToken),
          );
          return { acknowledged: result.acknowledged };
        } catch (e) {
          if (e instanceof EmailChangeHeldError) {
            set.status = 403;
            return { error: "email_change_held" as const, holdEndsAt: e.holdEndsAt };
          }
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({ id: t.String({ pattern: "^sev_[a-f0-9]{12}$" }) }),
        body: t.Object({ step_up_token: t.Optional(t.String()) }),
        response: {
          200: t.Object({ acknowledged: t.Boolean() }),
          400: errorResponse,
          401: errorResponse,
          403: t.Union([emailChangeHeldResponse, errorResponse]),
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "acknowledgeSecurityEvent", security: [{ bearerAuth: [] }] },
      },
    )
    .post(
      "/account/security-events/ack-all",
      async ({ body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "security_event_ack",
          rl.securityEventAck,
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
            "security_event_ack_all",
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
          const result = await run(
            auth.acknowledgeAllSecurityEvents(profile.accountId, stepUpToken),
          );
          return { acknowledged: result.acknowledged };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        body: t.Object({ step_up_token: t.Optional(t.String()) }),
        response: {
          200: t.Object({ acknowledged: t.Number() }),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "acknowledgeAllSecurityEvents", security: [{ bearerAuth: [] }] },
      },
    );
}
