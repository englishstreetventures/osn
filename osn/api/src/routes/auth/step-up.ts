import type { StepUpPurpose } from "@shared/observability/metrics";
import { Elysia, t } from "elysia";

import { resolveAccountWindowPrincipal } from "../../lib/auth-derive";
import { EMAIL_LINK_SECRET_PATTERN, emailLinkIdPattern } from "../../services/auth/email-link";
import { isAuthError, PasskeyHeldError } from "../../services/auth/errors";
import type { AuthRouteContext } from "./context";
import {
  errorResponse,
  publicKeyCredentialRequestOptions,
  stepUpTokenResponse,
} from "./response-schemas";

const passkeyHeldResponse = t.Object({
  error: t.Literal("passkey_held"),
  hold_ends_at: t.Number(),
});

const PURPOSE = t.Union([
  t.Literal("account_delete"),
  t.Literal("account_export"),
  t.Literal("account_restore"),
  t.Literal("pulse_app_delete"),
  t.Literal("zap_app_delete"),
  t.Literal("cire_app_delete"),
  t.Literal("recovery_generate"),
  t.Literal("passkey_register"),
  t.Literal("passkey_delete"),
  t.Literal("email_change"),
  t.Literal("security_event_ack"),
  t.Literal("totp_enroll"),
  t.Literal("totp_disable"),
]);

const PENDING_DELETION_PURPOSES: ReadonlySet<StepUpPurpose> = new Set<StepUpPurpose>([
  "account_export",
  "account_restore",
]);

const purposeAdmitted = (caller: { pendingDeletion: boolean }, purpose?: StepUpPurpose) =>
  !caller.pendingDeletion || (purpose !== undefined && PENDING_DELETION_PURPOSES.has(purpose));

export function createStepUpRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, rl, sessionMetaFrom } = ctx;

  const callerAccount = async (
    authorization: string | undefined,
  ): Promise<{
    accountId: string;
    profileId: string;
    sessionBinding: string | null;
    pendingDeletion: boolean;
  } | null> => {
    const claims = await resolveAccountWindowPrincipal(auth, authorization);
    if (!claims) return null;
    const profile = await run(
      claims.pendingDeletion
        ? auth.findProfileByIdIncludingTombstoned(claims.profileId)
        : auth.findProfileById(claims.profileId),
    );
    if (!profile) return null;
    if (claims.pendingDeletion && (profile.accountDeletedAt ?? null) === null) return null;
    return {
      accountId: profile.accountId,
      profileId: profile.id,
      sessionBinding: claims.sessionBinding,
      pendingDeletion: claims.pendingDeletion,
    };
  };

  return new Elysia()
    .post(
      "/step-up/passkey/begin",
      {
        response: {
          200: t.Object({ options: publicKeyCredentialRequestOptions }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "beginStepUpPasskey", security: [{ bearerAuth: [] }] },
      },
      async ({ headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "step_up_passkey_begin",
          rl.stepUpPasskeyBegin,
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
          const staleErr = await ctx.liveSessionGate(
            "step_up_passkey_begin",
            caller.accountId,
            caller,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }
          return await run(auth.beginStepUpPasskey(caller.accountId));
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/step-up/passkey/complete",
      {
        body: t.Object({
          assertion: t.Any(),
          purpose: t.Optional(
            t.Union([
              t.Literal("account_delete"),
              t.Literal("account_export"),
              t.Literal("account_restore"),
              t.Literal("pulse_app_delete"),
              t.Literal("zap_app_delete"),
              t.Literal("cire_app_delete"),
              t.Literal("recovery_generate"),
              t.Literal("passkey_register"),
              t.Literal("passkey_delete"),
              t.Literal("email_change"),
              t.Literal("security_event_ack"),
              t.Literal("totp_enroll"),
              t.Literal("totp_disable"),
            ]),
          ),
        }),
        response: {
          200: stepUpTokenResponse,
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "completeStepUpPasskey", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "step_up_passkey_complete",
          rl.stepUpPasskeyComplete,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const caller = await callerAccount(headers.authorization);
          if (!caller || !purposeAdmitted(caller, body.purpose)) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const live = await ctx.liveSession(
            "step_up_passkey_complete",
            caller.accountId,
            caller,
            headers.cookie,
          );
          if (live.sessionHash === null) {
            set.status = 409;
            return live.refusal;
          }
          const result = await run(
            auth.completeStepUpPasskey(
              { accountId: caller.accountId, familyId: live.familyId },
              body.assertion,
              body.purpose,
            ),
          );
          return {
            step_up_token: result.stepUpToken,
            expires_in: result.expiresIn,
          };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/step-up/email/begin",
      {
        body: t.Object({
          purpose: PURPOSE,
        }),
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
        detail: { operationId: "beginStepUpEmail", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "step_up_email_begin",
          rl.stepUpEmailBegin,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const caller = await callerAccount(headers.authorization);
          if (!caller || !purposeAdmitted(caller, body.purpose)) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const { accountId } = caller;
          const staleErr = await ctx.liveSessionGate(
            "step_up_email_begin",
            accountId,
            caller,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }
          return await run(
            auth.beginStepUpEmail(
              accountId,
              body.purpose,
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
    .post(
      "/step-up/email/:requestId/status",
      {
        params: t.Object({
          requestId: t.String({ pattern: emailLinkIdPattern("step_up") }),
        }),
        body: t.Object({ claimSecret: t.String({ pattern: EMAIL_LINK_SECRET_PATTERN }) }),
        response: {
          200: t.Union([
            t.Object({ status: t.Literal("pending"), pairingCode: t.Optional(t.String()) }),
            t.Object({ status: t.Literal("expired") }),
            t.Object({
              status: t.Literal("complete"),
              step_up_token: t.String(),
              expires_in: t.Number(),
            }),
          ]),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "getStepUpEmailStatus", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "step_up_email_status",
          rl.stepUpEmailStatus,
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
            "step_up_email_status",
            accountId,
            caller,
            headers.cookie,
          );
          if (live.sessionHash === null) {
            set.status = 409;
            return live.refusal;
          }
          const result = await run(
            auth.stepUpEmailStatus(
              { accountId, familyId: live.familyId },
              caller.profileId,
              params.requestId,
              body.claimSecret,
              caller.pendingDeletion ? PENDING_DELETION_PURPOSES : undefined,
            ),
          );
          if (result.status !== "complete") return result;
          return {
            status: result.status,
            step_up_token: result.stepUpToken,
            expires_in: result.expiresIn,
          };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/step-up/email/:requestId/resend",
      {
        params: t.Object({
          requestId: t.String({ pattern: emailLinkIdPattern("step_up") }),
        }),
        body: t.Object({ claimSecret: t.String({ pattern: EMAIL_LINK_SECRET_PATTERN }) }),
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
        detail: { operationId: "resendStepUpEmailLink", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set, server, request }) => {
        set.headers["cache-control"] = "no-store";
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "step_up_email_resend",
          rl.stepUpEmailResend,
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
            "step_up_email_resend",
            accountId,
            caller,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }
          return await run(
            auth.resendStepUpEmail(
              accountId,
              params.requestId,
              body.claimSecret,
              sessionMetaFrom(headers, socketIpOf({ server, request })),
              caller.pendingDeletion ? PENDING_DELETION_PURPOSES : undefined,
            ),
          );
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/step-up/totp/complete",
      {
        body: t.Object({
          code: t.String(),
          purpose: t.Optional(
            t.Union([
              t.Literal("account_delete"),
              t.Literal("account_export"),
              t.Literal("account_restore"),
              t.Literal("pulse_app_delete"),
              t.Literal("zap_app_delete"),
              t.Literal("cire_app_delete"),
              t.Literal("recovery_generate"),
              t.Literal("passkey_register"),
              t.Literal("passkey_delete"),
              t.Literal("email_change"),
              t.Literal("security_event_ack"),
              t.Literal("totp_enroll"),
              t.Literal("totp_disable"),
            ]),
          ),
        }),
        response: {
          200: stepUpTokenResponse,
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "completeStepUpTotp", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "step_up_totp_complete",
          rl.stepUpTotpComplete,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const caller = await callerAccount(headers.authorization);
          if (!caller || !purposeAdmitted(caller, body.purpose)) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const live = await ctx.liveSession(
            "step_up_totp_complete",
            caller.accountId,
            caller,
            headers.cookie,
          );
          if (live.sessionHash === null) {
            set.status = 409;
            return live.refusal;
          }
          const result = await run(
            auth.completeStepUpTotp(
              { accountId: caller.accountId, familyId: live.familyId },
              body.code,
              body.purpose,
            ),
          );
          return {
            step_up_token: result.stepUpToken,
            expires_in: result.expiresIn,
          };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .get(
      "/step-up/requests/:requestId",
      {
        params: t.Object({ requestId: t.String({ minLength: 1, maxLength: 64 }) }),
        response: {
          200: t.Object({ purpose: t.Literal("cire_app_delete"), return_host: t.String() }),
          401: errorResponse,
          404: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "readAppStepUpRequest", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "step_up_request_read",
          rl.stepUpRequestRead,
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
          if (caller.pendingDeletion) {
            set.status = 404;
            return { error: "not_found" };
          }
          const staleErr = await ctx.liveSessionGate(
            "step_up_request_read",
            caller.accountId,
            caller,
            headers.cookie,
          );
          if (staleErr) {
            set.status = 409;
            return staleErr;
          }
          const found = await run(auth.readAppStepUp(params.requestId, caller.accountId));
          if (!found) {
            set.status = 404;
            return { error: "not_found" };
          }
          return { purpose: found.purpose, return_host: found.returnHost };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .post(
      "/step-up/requests/:requestId/confirm",
      {
        params: t.Object({ requestId: t.String({ minLength: 1, maxLength: 64 }) }),
        body: t.Object({ step_up_token: t.String({ minLength: 1 }) }),
        response: {
          200: t.Object({ return_to: t.String() }),
          401: errorResponse,
          403: t.Union([passkeyHeldResponse, errorResponse]),
          404: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "confirmAppStepUpRequest", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "step_up_request_confirm",
          rl.stepUpRequestConfirm,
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
          if (caller.pendingDeletion) {
            set.status = 404;
            return { error: "not_found" };
          }
          const live = await ctx.liveSession(
            "step_up_request_confirm",
            caller.accountId,
            caller,
            headers.cookie,
          );
          if (live.sessionHash === null) {
            set.status = 409;
            return live.refusal;
          }
          const confirmed = await run(
            auth.confirmAppStepUp(
              params.requestId,
              { accountId: caller.accountId, familyId: live.familyId },
              body.step_up_token,
            ),
          );
          if (!confirmed) {
            set.status = 404;
            return { error: "not_found" };
          }
          return { return_to: confirmed.returnTo };
        } catch (e) {
          if (e instanceof PasskeyHeldError) {
            set.status = 403;
            return { error: "passkey_held" as const, hold_ends_at: e.holdEndsAt };
          }
          if (isAuthError(e)) {
            set.status = 403;
            return { error: "step_up_required" };
          }
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    );
}
