import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal, resolveRecoveryTokenPrincipal } from "../../lib/auth-derive";
import { buildClearSessionCookies, readSessionCookie } from "../../lib/cookie-session";
import { EMAIL_LINK_SECRET_PATTERN, emailLinkIdPattern } from "../../services/auth/email-link";
import type { AuthRouteContext } from "./context";
import { toTokenResponseCookieOnly } from "./context";
import { errorResponse, publicProfile, tokenResponse } from "./response-schemas";

export function createRecoveryRoutes(ctx: AuthRouteContext) {
  const {
    auth,
    run,
    handleError,
    rateLimit,
    turnstileGate,
    socketIpOf,
    sessionMetaFrom,
    rl,
    replaceSession,
    cookieConfig,
    rateLimitKey,
    forkCireOrganiserRevoke,
  } = ctx;

  return new Elysia()
    .post(
      "/recovery/generate",
      async ({ body, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "recovery_generate",
          rl.recoveryGenerate,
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
            "recovery_generate",
            profile.accountId,
            claims,
            headers.cookie,
          );
          if (live.refusal) {
            set.status = 409;
            return live.refusal;
          }
          const headerToken = headers["x-step-up-token"];
          const stepUpToken = body.step_up_token ?? headerToken;
          if (!stepUpToken) {
            set.status = 403;
            return { error: "step_up_required" };
          }
          await run(
            auth.verifyStepUpForRecoveryGenerate(profile.accountId, stepUpToken, {
              lastRecoveredAt: profile.lastRecoveredAt,
              knownLiveFamilyId: live.familyId,
            }),
          );
          const result = await run(
            auth.generateRecoveryCodesForAccount(
              profile.accountId,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
          return { recoveryCodes: result.recoveryCodes };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        body: t.Object({
          step_up_token: t.Optional(t.String()),
        }),
        response: {
          200: t.Object({ recoveryCodes: t.Array(t.String()) }),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "generateRecoveryCodes", security: [{ bearerAuth: [] }] },
      },
    )
    .get(
      "/recovery/status",
      async ({ headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "recovery_status",
          rl.recoveryStatus,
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
          const counts = await run(auth.countActiveRecoveryCodes(profile.accountId));
          return counts;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        response: {
          200: t.Object({
            active: t.Number(),
            total: t.Number(),
            generatedAt: t.Union([t.Number(), t.Null()]),
          }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "getRecoveryStatus", security: [{ bearerAuth: [] }] },
      },
    )
    .post(
      "/login/recovery/complete",
      async ({ body, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "recovery_complete",
          rl.recoveryComplete,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        const tsErr = await turnstileGate("recovery_complete", body.turnstileToken, headers);
        if (tsErr) {
          set.status = 400;
          return tsErr;
        }
        try {
          const result = await run(
            auth.completeRecoveryLogin(
              body.identifier,
              body.code,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
          set.headers["set-cookie"] = await replaceSession(
            headers.cookie,
            result.session.refreshToken,
          );
          return {
            session: toTokenResponseCookieOnly(result.session),
            profile: result.profile,
          };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        body: t.Object({
          identifier: t.String(),
          code: t.String(),
          turnstileToken: t.Optional(t.String()),
        }),
        response: {
          200: t.Object({ session: tokenResponse, profile: publicProfile }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "completeRecoveryLogin" },
      },
    )
    .post(
      "/login/recovery/email/begin",
      async ({ body, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "recovery_email_begin",
          rl.recoveryEmailBegin,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        const tsErr = await turnstileGate("recovery_email_begin", body.turnstileToken, headers);
        if (tsErr) {
          set.status = 400;
          return tsErr;
        }
        try {
          const result = await run(
            auth.beginEmailRecovery(
              body.identifier,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
          set.status = 202;
          return result;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        body: t.Object({
          identifier: t.String(),
          turnstileToken: t.Optional(t.String()),
        }),
        response: {
          202: t.Object({
            requestId: t.String(),
            claimSecret: t.String(),
            pairingCode: t.String(),
            expiresAt: t.Number(),
          }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "beginEmailRecovery" },
      },
    )
    .post(
      "/login/recovery/email/:requestId/status",
      async ({ params, body, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "recovery_email_status",
          rl.recoveryEmailStatus,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const result = await run(
            auth.emailRecoveryStatus(
              params.requestId,
              body.claimSecret,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
          if (result.status !== "complete") return result;
          set.status = 201;
          set.headers["set-cookie"] = await replaceSession(
            headers.cookie,
            result.session.refreshToken,
          );
          return {
            status: result.status,
            session: toTokenResponseCookieOnly(result.session),
            profile: result.profile,
          };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({
          requestId: t.String({ pattern: emailLinkIdPattern("recovery") }),
        }),
        body: t.Object({ claimSecret: t.String({ pattern: EMAIL_LINK_SECRET_PATTERN }) }),
        response: {
          200: t.Union([
            t.Object({ status: t.Literal("pending"), pairingCode: t.Optional(t.String()) }),
            t.Object({ status: t.Literal("expired") }),
          ]),
          201: t.Object({
            status: t.Literal("complete"),
            session: tokenResponse,
            profile: publicProfile,
          }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "getEmailRecoveryStatus" },
      },
    )
    .post(
      "/login/recovery/email/:requestId/resend",
      async ({ params, body, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "recovery_email_resend",
          rl.recoveryEmailResend,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          return await run(
            auth.resendEmailRecovery(
              params.requestId,
              body.claimSecret,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({
          requestId: t.String({ pattern: emailLinkIdPattern("recovery") }),
        }),
        body: t.Object({ claimSecret: t.String({ pattern: EMAIL_LINK_SECRET_PATTERN }) }),
        response: {
          200: t.Object({
            status: t.Union([t.Literal("sent"), t.Literal("limit"), t.Literal("expired")]),
          }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "resendEmailRecoveryLink" },
      },
    )
    .post(
      "/login/recovery/totp/complete",
      async ({ body, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "recovery_totp_complete",
          rl.recoveryTotpComplete,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        const tsErr = await turnstileGate("recovery_totp_complete", body.turnstileToken, headers);
        if (tsErr) {
          set.status = 400;
          return tsErr;
        }
        try {
          const result = await run(
            auth.completeTotpRecovery(
              body.identifier,
              body.code,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
          set.headers["set-cookie"] = await replaceSession(
            headers.cookie,
            result.session.refreshToken,
          );
          return {
            session: toTokenResponseCookieOnly(result.session),
            profile: result.profile,
          };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        body: t.Object({
          identifier: t.String(),
          code: t.String(),
          turnstileToken: t.Optional(t.String()),
        }),
        response: {
          200: t.Object({ session: tokenResponse, profile: publicProfile }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "completeTotpRecovery" },
      },
    )
    .post(
      "/login/recovery/end",
      async ({ set, headers, server, request }) => {
        const claims = await resolveRecoveryTokenPrincipal(auth, headers.authorization);
        const binding = claims?.sessionBinding ?? null;
        const rlErr = binding
          ? await rateLimitKey("recovery_end", rl.recoveryEnd, `sid:${binding}`)
          : await rateLimit(
              headers,
              socketIpOf({ server, request }),
              "recovery_end",
              rl.recoveryEnd,
            );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        set.status = 204;
        if (!claims || !binding) return;
        const cookieToken = readSessionCookie(headers.cookie, cookieConfig);
        try {
          const { endedCookieSession } = await run(
            auth.endRestrictedSession(
              claims.profileId,
              binding,
              cookieToken ? auth.hashSessionToken(cookieToken) : null,
            ),
          );
          if (endedCookieSession) {
            set.headers["set-cookie"] = buildClearSessionCookies(cookieConfig);
          }
        } catch {}
        return;
      },
      {
        response: {
          204: t.Void(),
          429: errorResponse,
        },
        detail: { operationId: "endRecoverySession", security: [{ bearerAuth: [] }] },
      },
    )
    .post(
      "/recovery/disown",
      async ({ body, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "recovery_disown",
          rl.recoveryDisown,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const result = await run(
            auth.disownRecovery(body.token, (accountId) =>
              forkCireOrganiserRevoke(accountId, "recovery_disowned"),
            ),
          );
          set.status = 202;
          return result;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        body: t.Object({ token: t.String() }),
        response: {
          202: t.Object({ status: t.Literal("accepted") }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "disownRecovery" },
      },
    );
}
