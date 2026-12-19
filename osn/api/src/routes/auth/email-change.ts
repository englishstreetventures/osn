import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal } from "../../lib/auth-derive";
import { EMAIL_LINK_SECRET_PATTERN, emailLinkIdPattern } from "../../services/auth/email-link";
import type { AuthRouteContext } from "./context";
import { errorResponse } from "./response-schemas";

const REQUEST_ID = t.Object({
  requestId: t.String({ pattern: emailLinkIdPattern("email_change") }),
});

const CLAIM = t.Object({ claimSecret: t.String({ pattern: EMAIL_LINK_SECRET_PATTERN }) });

export function createEmailChangeRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, sessionMetaFrom, rl } = ctx;
  const { forkCireOrganiserRevoke } = ctx;

  const callerAccount = async (
    authorization: string | undefined,
  ): Promise<{ accountId: string; profileId: string; sessionBinding: string | null } | null> => {
    const claims = await resolveAccessTokenPrincipal(auth, authorization);
    if (!claims) return null;
    const profile = await run(auth.findProfileById(claims.profileId));
    return profile
      ? {
          accountId: profile.accountId,
          profileId: profile.id,
          sessionBinding: claims.sessionBinding,
        }
      : null;
  };

  return new Elysia()
    .post(
      "/account/email/begin",
      {
        body: t.Object({ new_email: t.String() }),
        response: {
          200: t.Object({
            requestId: t.String(),
            claimSecret: t.String(),
            pairingCode: t.String(),
            expiresAt: t.Number(),
          }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "beginEmailChange", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "email_change_begin",
          rl.emailChangeBegin,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const caller = await callerAccount(headers.authorization);
          if (!caller) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const { accountId } = caller;
          const staleErr = await ctx.liveSessionGate(
            "email_change_begin",
            accountId,
            caller,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }
          return await run(auth.beginEmailChange(accountId, body.new_email));
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/account/email/:requestId/status",
      {
        params: REQUEST_ID,
        body: CLAIM,
        response: {
          200: t.Union([
            t.Object({ status: t.Literal("pending"), pairingCode: t.Optional(t.String()) }),
            t.Object({ status: t.Literal("confirmed") }),
            t.Object({ status: t.Literal("expired") }),
          ]),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "getEmailChangeStatus", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "email_change_status",
          rl.emailChangeStatus,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const caller = await callerAccount(headers.authorization);
          if (!caller) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const { accountId } = caller;
          return await run(auth.emailChangeStatus(accountId, params.requestId, body.claimSecret));
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/account/email/:requestId/resend",
      {
        params: REQUEST_ID,
        body: CLAIM,
        response: {
          200: t.Object({
            status: t.Union([t.Literal("sent"), t.Literal("limit"), t.Literal("expired")]),
          }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "resendEmailChangeLink", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "email_change_resend",
          rl.emailChangeResend,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const caller = await callerAccount(headers.authorization);
          if (!caller) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const { accountId } = caller;
          const staleErr = await ctx.liveSessionGate(
            "email_change_resend",
            accountId,
            caller,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }
          return await run(auth.resendEmailChange(accountId, params.requestId, body.claimSecret));
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/account/email/:requestId/complete",
      {
        params: REQUEST_ID,
        body: t.Object({
          claimSecret: t.String({ pattern: EMAIL_LINK_SECRET_PATTERN }),
          step_up_token: t.String(),
        }),
        response: {
          200: t.Object({ email: t.String() }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "completeEmailChange", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "email_change_complete",
          rl.emailChangeComplete,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const caller = await callerAccount(headers.authorization);
          if (!caller) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const { accountId } = caller;
          const live = await ctx.liveSession(
            "email_change_complete",
            accountId,
            caller,
            headers.cookie,
          );
          if (live.sessionHash === null) {
            set.status = 409;
            return live.refusal;
          }
          const result = await run(
            auth.completeEmailChange(
              accountId,
              caller.profileId,
              params.requestId,
              body.claimSecret,
              body.step_up_token,
              live.sessionHash,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
              (changedAccountId) => forkCireOrganiserRevoke(changedAccountId, "email_changed"),
            ),
          );
          return { email: result.email };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    );
}
