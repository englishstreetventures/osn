import { Elysia, t } from "elysia";

import type { AuthRouteContext } from "./context";
import { toTokenResponseCookieOnly } from "./context";
import {
  errorResponse,
  publicKeyCredentialRequestOptions,
  publicProfile,
  tokenResponse,
} from "./response-schemas";

export function createPasskeyLoginRoutes(ctx: AuthRouteContext) {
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
    .post(
      "/login/passkey/begin",
      async ({ body, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "passkey_login_begin",
          rl.passkeyLoginBegin,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        const identifierPresent =
          typeof body.identifier === "string" && body.identifier.trim() !== "";
        if (identifierPresent) {
          const tsErr = await turnstileGate("passkey_login_begin", body.turnstileToken, headers);
          if (tsErr) {
            set.status = 400;
            return tsErr;
          }
        }
        try {
          const result = await run(auth.beginPasskeyLogin(body.identifier ?? null));
          return result;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        body: t.Object({
          identifier: t.Optional(t.String()),
          turnstileToken: t.Optional(t.String()),
        }),
        response: {
          200: t.Object({
            options: publicKeyCredentialRequestOptions,
            challengeId: t.Optional(t.String()),
          }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "beginPasskeyLogin" },
      },
    )
    .post(
      "/login/passkey/complete",
      async ({ body, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "passkey_login_complete",
          rl.passkeyLoginComplete,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        const hasIdentifier = typeof body.identifier === "string" && body.identifier.length > 0;
        const hasChallengeId = typeof body.challengeId === "string" && body.challengeId.length > 0;
        if (hasIdentifier === hasChallengeId) {
          set.status = 400;
          return { error: "invalid_request" };
        }
        try {
          const result = await run(
            auth.completePasskeyLoginDirect(
              hasIdentifier
                ? { identifier: body.identifier!, assertion: body.assertion }
                : { challengeId: body.challengeId!, assertion: body.assertion },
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
          identifier: t.Optional(t.String()),
          challengeId: t.Optional(t.String()),
          assertion: t.Any(),
        }),
        response: {
          200: t.Object({ session: tokenResponse, profile: publicProfile }),
          400: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "completePasskeyLogin" },
      },
    );
}
