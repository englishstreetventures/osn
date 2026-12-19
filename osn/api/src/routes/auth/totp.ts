import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal, resolveAccountWindowPrincipal } from "../../lib/auth-derive";
import { parseOptionalJson } from "../../lib/optional-json-body";
import type { AuthRouteContext } from "./context";
import { errorResponse } from "./response-schemas";

export function createTotpRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, sessionMetaFrom, rl } = ctx;

  return new Elysia()
    .post(
      "/totp/enroll/begin",
      {
        parse: [parseOptionalJson, "application/json"],
        body: t.Optional(t.Object({ step_up_token: t.Optional(t.String()) })),
        response: {
          200: t.Object({ otpauthUri: t.String(), totpSecret: t.String() }),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "beginTotpEnrollment", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "totp_enroll_begin",
          rl.totpEnrollBegin,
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
            "totp_enroll_begin",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (live.refusal) {
            set.status = 409;
            return live.refusal;
          }
          const headerToken = headers["x-step-up-token"];
          const stepUpToken = body?.step_up_token ?? headerToken;
          if (!stepUpToken) {
            set.status = 403;
            return { error: "step_up_required" };
          }
          return await run(
            auth.beginTotpEnrollment(profile.accountId, stepUpToken, {
              email: profile.email,
              stepUpContext: {
                lastRecoveredAt: profile.lastRecoveredAt,
                knownLiveFamilyId: live.familyId,
              },
            }),
          );
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/totp/enroll/complete",
      {
        body: t.Object({
          code: t.String(),
          label: t.Optional(t.String({ maxLength: 64 })),
        }),
        response: {
          200: t.Object({ enrolled: t.Boolean() }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "completeTotpEnrollment", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "totp_enroll_complete",
          rl.totpEnrollComplete,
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
            "totp_enroll_complete",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }
          return await run(
            auth.completeTotpEnrollment(
              profile.accountId,
              body.code,
              body.label?.trim() || null,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .delete(
      "/totp",
      {
        parse: [parseOptionalJson, "application/json"],
        body: t.Optional(t.Object({ step_up_token: t.Optional(t.String()) })),
        response: {
          200: t.Object({ disabled: t.Boolean() }),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "disableTotp", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "totp_disable",
          rl.totpDisable,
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
            "totp_disable",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (live.refusal) {
            set.status = 409;
            return live.refusal;
          }
          const headerToken = headers["x-step-up-token"];
          const stepUpToken = body?.step_up_token ?? headerToken;
          if (!stepUpToken) {
            set.status = 403;
            return { error: "step_up_required" };
          }
          return await run(
            auth.disableTotp(
              profile.accountId,
              stepUpToken,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
              { lastRecoveredAt: profile.lastRecoveredAt, knownLiveFamilyId: live.familyId },
            ),
          );
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .get(
      "/totp/status",
      {
        response: {
          200: t.Object({
            enrolled: t.Boolean(),
            label: t.Union([t.String(), t.Null()]),
            lastUsedAt: t.Union([t.Number(), t.Null()]),
            createdAt: t.Union([t.Number(), t.Null()]),
          }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "getTotpStatus", security: [{ bearerAuth: [] }] },
      },
      async ({ headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "totp_status",
          rl.totpStatus,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const claims = await resolveAccountWindowPrincipal(auth, headers.authorization);
          if (!claims) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const profile = await run(
            claims.pendingDeletion
              ? auth.findProfileByIdIncludingTombstoned(claims.profileId)
              : auth.findProfileById(claims.profileId),
          );
          if (!profile || (claims.pendingDeletion && (profile.accountDeletedAt ?? null) === null)) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          return await run(auth.getTotpStatus(profile.accountId));
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    );
}
