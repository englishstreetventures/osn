import { Elysia, t } from "elysia";

import { resolveAccessTokenPrincipal } from "../../lib/auth-derive";
import type { AuthRouteContext } from "./context";
import { errorResponse, passkeySummary } from "./response-schemas";

export function createPasskeyManagementRoutes(ctx: AuthRouteContext) {
  const { auth, run, handleError, rateLimit, socketIpOf, sessionMetaFrom, rl } = ctx;
  return (
    new Elysia()
      // -------------------------------------------------------------------------
      // Passkey management
      //
      // GET    /passkeys       — list the caller's credentials (public shape)
      // PATCH  /passkeys/:id   — rename (label only); requires a step-up
      //                          token, checked as for delete
      // DELETE /passkeys/:id   — remove, revokes other sessions, requires a
      //                          step-up token whose AMR is in
      //                          `passkeyDeleteAllowedAmr` (passkey-only by
      //                          default) so an XSS that captured an access
      //                          token cannot drop the account's real
      //                          authenticators.
      // -------------------------------------------------------------------------
      .get(
        "/passkeys",
        async ({ headers, set, server, request }) => {
          // Per-user credential inventory — never cached or stored.
          set.headers["cache-control"] = "private, no-store";

          const rlErr = await rateLimit(
            headers,
            socketIpOf({ server, request }),
            "passkey_list",
            rl.passkeyList,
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
            return await run(auth.listPasskeys(profile.accountId));
          } catch (e) {
            const { status, body: errBody } = handleError(e);
            set.status = status;
            return errBody;
          }
        },
        {
          response: {
            200: t.Object({ passkeys: t.Array(passkeySummary) }),
            400: errorResponse,
            401: errorResponse,
            429: errorResponse,
            500: errorResponse,
          },
          detail: { operationId: "listPasskeys", security: [{ bearerAuth: [] }] },
        },
      )
      .patch(
        "/passkeys/:id",
        async ({ params, body, headers, set, server, request }) => {
          const rlErr = await rateLimit(
            headers,
            socketIpOf({ server, request }),
            "passkey_rename",
            rl.passkeyRename,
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
            // Before the step-up token is read: one minted while the session
            // was live is not spent once it has ended.
            const staleErr = await ctx.liveSessionGate(
              "passkey_rename",
              profile.accountId,
              claims,
              headers.cookie,
            );
            if (staleErr) {
              set.status = 409;
              return staleErr;
            }
            // Rename is gated by step-up too. Otherwise an XSS-captured
            // access token could swap labels to mislead the user about which
            // credential they're confirming a delete on. Same AMR set as
            // delete (defaults to passkey-only via passkeyDeleteAllowedAmr).
            const headerToken = headers["x-step-up-token"];
            const stepUpToken = body.step_up_token ?? headerToken;
            if (!stepUpToken) {
              set.status = 403;
              return { error: "step_up_required" };
            }
            // The target is passed because the cooldown compares it against
            // the credential that minted the token. Rename is gated on the same
            // comparison as delete: a credential the rule would stop deleting
            // an older one can otherwise relabel it, which is how a user is
            // talked into confirming a delete on the wrong row.
            await run(auth.verifyStepUpForPasskeyDelete(profile.accountId, stepUpToken, params.id));
            await run(auth.renamePasskey(profile.accountId, params.id, body.label));
            return { success: true };
          } catch (e) {
            const { status, body: errBody } = handleError(e);
            set.status = status;
            return errBody;
          }
        },
        {
          params: t.Object({ id: t.String({ pattern: "^pk_[a-f0-9]{12}$" }) }),
          body: t.Object({ label: t.String(), step_up_token: t.Optional(t.String()) }),
          response: {
            200: t.Object({ success: t.Boolean() }),
            400: errorResponse,
            401: errorResponse,
            // No step-up token presented at all (`step_up_required`). A token
            // that IS presented but fails verification comes back as 400.
            403: errorResponse,
            // `session_stale`: the access token's session has ended.
            409: errorResponse,
            429: errorResponse,
            500: errorResponse,
          },
          detail: { operationId: "renamePasskey", security: [{ bearerAuth: [] }] },
        },
      )
      .delete(
        "/passkeys/:id",
        async ({ params, body, headers, set, server, request }) => {
          const rlErr = await rateLimit(
            headers,
            socketIpOf({ server, request }),
            "passkey_delete",
            rl.passkeyDelete,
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
            // The caller's own live session, before the step-up token is read:
            // a session that has ended spends nothing, and the session found
            // here is the one the sweep below spares. The cookie names it when
            // it names a live, ordinary row; otherwise the access token's
            // `osn_sid` binding does (a cross-origin Bearer call, a proxy that
            // strips cookies, a native client, a stale cookie).
            const live = await ctx.liveSession(
              "passkey_delete",
              profile.accountId,
              claims,
              headers.cookie,
            );
            if (live.sessionHash === null) {
              set.status = 409;
              return live.refusal;
            }
            const headerToken = headers["x-step-up-token"];
            const stepUpToken = body?.step_up_token ?? headerToken;
            if (!stepUpToken) {
              set.status = 403;
              return { error: "step_up_required" };
            }
            // Passkey-delete uses its own AMR set (defaults to
            // passkey-only). The caller necessarily has a passkey by
            // construction (last-passkey guard), so requiring one for
            // deletion is the strongest available signal.
            await run(auth.verifyStepUpForPasskeyDelete(profile.accountId, stepUpToken, params.id));
            const result = await run(
              auth.deletePasskey(
                profile.accountId,
                params.id,
                live.sessionHash,
                sessionMetaFrom(headers, socketIpOf({ server, request })),
              ),
            );
            return { success: true, remaining: result.remaining };
          } catch (e) {
            const { status, body: errBody } = handleError(e);
            set.status = status;
            return errBody;
          }
        },
        {
          params: t.Object({ id: t.String({ pattern: "^pk_[a-f0-9]{12}$" }) }),
          body: t.Optional(t.Object({ step_up_token: t.Optional(t.String()) })),
          response: {
            // `remaining` is the account's passkey count after the delete —
            // the client needs it to know whether the last-passkey guard is
            // now one credential away.
            200: t.Object({ success: t.Boolean(), remaining: t.Number() }),
            400: errorResponse,
            401: errorResponse,
            403: errorResponse,
            // `session_stale`: the caller holds no live session.
            409: errorResponse,
            429: errorResponse,
            500: errorResponse,
          },
          detail: { operationId: "deletePasskey", security: [{ bearerAuth: [] }] },
        },
      )
  );
}
