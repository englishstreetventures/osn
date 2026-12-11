import { DISPLAY_NAME_MAX_LENGTH } from "@osn/db/display-name";
import { Elysia, t } from "elysia";

import { EMAIL_LINK_SECRET_PATTERN, emailLinkIdPattern } from "../../services/auth/email-link";
import { EMAIL_VERIFICATION_TOKEN_MAX } from "../../services/auth/email-verification-token";
import type { AuthRouteContext } from "./context";
import { toTokenResponseCookieOnly } from "./context";
import { errorResponse, tokenResponse } from "./response-schemas";

export function createRegistrationRoutes(ctx: AuthRouteContext) {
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
  } = ctx;
  return new Elysia()
    .get(
      "/handle/:handle",
      async ({ params, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "handle_check",
          rl.handleCheck,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const result = await run(auth.checkHandle(params.handle));
          return result;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({ handle: t.String() }),
        response: {
          200: t.Object({ available: t.Boolean() }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "checkHandleAvailability" },
      },
    )
    .post(
      "/register/email-verification-nonce",
      async ({ set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "email_verification_nonce",
          rl.emailVerificationNonce,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        const minted = auth.emailVerificationNonce();
        if (!minted) {
          set.status = 404;
          return { error: "not_found" };
        }
        set.headers["cache-control"] = "no-store";
        return minted;
      },
      {
        response: {
          200: t.Object({ nonce: t.String(), nonceSecret: t.String() }),
          404: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "emailVerificationNonce" },
      },
    )
    .post(
      "/register/begin",
      async ({ body, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "register_begin",
          rl.registerBegin,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        const tsErr = await turnstileGate("register_begin", body.turnstileToken, headers);
        if (tsErr) {
          set.status = 400;
          return tsErr;
        }
        try {
          return await run(
            auth.beginRegistration(
              body.email,
              body.handle,
              body.birthdate,
              body.displayName,
              body.previous,
              body.emailVerificationToken !== undefined && body.nonceSecret !== undefined
                ? {
                    emailVerificationToken: body.emailVerificationToken,
                    nonceSecret: body.nonceSecret,
                  }
                : undefined,
            ),
          );
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        body: t.Object({
          email: t.String(),
          handle: t.String(),
          birthdate: t.String(),
          displayName: t.Optional(t.String({ maxLength: DISPLAY_NAME_MAX_LENGTH })),
          turnstileToken: t.Optional(t.String()),
          previous: t.Optional(
            t.Object({
              requestId: t.String({ pattern: emailLinkIdPattern("registration") }),
              retireSecret: t.String({ pattern: EMAIL_LINK_SECRET_PATTERN }),
            }),
          ),
          emailVerificationToken: t.Optional(t.String({ maxLength: EMAIL_VERIFICATION_TOKEN_MAX })),
          nonceSecret: t.Optional(t.String({ maxLength: 128 })),
        }),
        response: {
          200: t.Object({
            requestId: t.String(),
            claimSecret: t.String(),
            retireSecret: t.String(),
            pairingCode: t.String(),
            expiresAt: t.Number(),
          }),
          400: errorResponse,
          422: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "beginRegistration" },
      },
    )
    .post(
      "/register/:requestId/status",
      async ({ params, body, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "register_status",
          rl.registerStatus,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const result = await run(
            auth.registrationStatus(
              params.requestId,
              body.claimSecret,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
          if (result.status !== "complete") return result;
          set.status = 201;
          set.headers["set-cookie"] = await replaceSession(headers.cookie, result.refreshToken);
          return {
            status: result.status,
            profileId: result.profileId,
            handle: result.handle,
            email: result.email,
            session: toTokenResponseCookieOnly(result),
          };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({
          requestId: t.String({ pattern: emailLinkIdPattern("registration") }),
        }),
        body: t.Object({ claimSecret: t.String({ pattern: EMAIL_LINK_SECRET_PATTERN }) }),
        response: {
          200: t.Union([
            t.Object({ status: t.Literal("pending"), pairingCode: t.Optional(t.String()) }),
            t.Object({ status: t.Literal("expired") }),
            t.Object({ status: t.Literal("conflict") }),
          ]),
          201: t.Object({
            status: t.Literal("complete"),
            profileId: t.String(),
            handle: t.String(),
            email: t.String(),
            session: tokenResponse,
          }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "getRegistrationStatus" },
      },
    )
    .post(
      "/register/:requestId/resend",
      async ({ params, body, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "register_resend",
          rl.registerResend,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          return await run(auth.resendRegistration(params.requestId, body.claimSecret));
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({
          requestId: t.String({ pattern: emailLinkIdPattern("registration") }),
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
        detail: { operationId: "resendRegistrationLink" },
      },
    );
}
