import { Elysia, t } from "elysia";

import { readSessionCookie } from "../../lib/cookie-session";
import { staleRefusal } from "../../lib/live-session";
import { metricSessionStaleRefused } from "../../metrics";
import type { AuthRouteContext } from "./context";
import { errorResponse, publicKeyCredentialCreationOptions } from "./response-schemas";

export function createPasskeyEnrollRoutes(ctx: AuthRouteContext) {
  const {
    auth,
    run,
    handleError,
    rateLimit,
    socketIpOf,
    sessionMetaFrom,
    rl,
    cookieConfig,
    resolvePasskeyEnrollPrincipal,
  } = ctx;

  const classifyCaller = (
    principal: {
      readonly accountId: string;
      readonly profileId: string;
      readonly sessionBinding: string | null;
    },
    cookieHeader: string | undefined,
  ) => {
    const cookieToken = readSessionCookie(cookieHeader, cookieConfig);
    return run(
      auth.classifyCallerSession(principal.accountId, principal.profileId, {
        cookieSessionHash: cookieToken ? auth.hashSessionToken(cookieToken) : null,
        sessionBinding: principal.sessionBinding,
      }),
    );
  };

  const liftedRefusal = (set: { status?: number | string }) => {
    set.status = 401;
    return { error: "unauthorized" };
  };

  return new Elysia()
    .post(
      "/passkey/register/begin",
      {
        body: t.Object({
          profileId: t.String(),
          step_up_token: t.Optional(t.String()),
        }),
        response: {
          200: publicKeyCredentialCreationOptions,
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: {
          operationId: "beginPasskeyRegistration",
          security: [{ bearerAuth: [] }],
        },
      },
      async ({ body, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "passkey_register_begin",
          rl.passkeyRegisterBegin,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const principal = await resolvePasskeyEnrollPrincipal(headers.authorization);
          if (principal.unauthorized) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          if (!principal.restricted) {
            const staleErr = await ctx.liveSessionGate(
              "passkey_register_begin",
              principal.accountId,
              principal,
              headers.cookie,
            );
            if (staleErr) {
              set.status = 409;
              return staleErr;
            }
          }
          const headerToken = headers["x-step-up-token"];
          const stepUpToken = body.step_up_token ?? headerToken;
          const caller = principal.restricted
            ? await classifyCaller(principal, headers.cookie)
            : null;
          if (caller !== null && caller._tag !== "resolved") {
            metricSessionStaleRefused("passkey_register_begin");
            set.status = 409;
            return staleRefusal();
          }
          if (caller !== null && !caller.restricted) return liftedRefusal(set);
          const recoverySessionHash = caller?._tag === "resolved" ? caller.sessionHash : null;
          const result = await run(
            auth.beginPasskeyRegistration(
              principal.accountId,
              stepUpToken,
              recoverySessionHash === null ? undefined : { recoverySessionHash },
            ),
          );
          return result.options;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/passkey/register/complete",
      {
        body: t.Object({
          profileId: t.String(),
          attestation: t.Any(),
        }),
        response: {
          200: t.Object({ passkeyId: t.String() }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: {
          operationId: "completePasskeyRegistration",
          security: [{ bearerAuth: [] }],
        },
      },
      async ({ body, set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "passkey_register_complete",
          rl.passkeyRegisterComplete,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const principal = await resolvePasskeyEnrollPrincipal(headers.authorization);
          if (principal.unauthorized) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const caller = await classifyCaller(principal, headers.cookie);
          if (caller._tag === "stale") {
            set.status = 409;
            return { error: "session_stale", message: "Re-authenticate and try again." };
          }
          if (principal.restricted && caller._tag === "resolved" && !caller.restricted) {
            return liftedRefusal(set);
          }
          const callerSessionHash = caller._tag === "resolved" ? caller.sessionHash : null;
          const result = await run(
            auth.completePasskeyRegistration(
              principal.accountId,
              body.attestation,
              callerSessionHash,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
            ),
          );
          return result;
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    );
}
