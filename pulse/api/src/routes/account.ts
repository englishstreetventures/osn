import { DbLive, type Db } from "@pulse/db/service";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Elysia, t } from "elysia";

import { makeCallerResolver } from "../lib/caller";
import { DEFAULT_VERIFICATION, type OsnTokenVerification } from "../lib/jwks";
import { verifyStepUp } from "../lib/osn-bridge";
import { metricPulseAccountDeletionRequested, metricPulseHostCancelled } from "../metrics";
import * as accountErasure from "../services/accountErasure";
import { sendPendingEnrollmentNotice } from "../services/enrollmentNotices";

/**
 * Flow B — leave Pulse routes.
 *
 *   DELETE /account             — soft-delete this profile's Pulse data,
 *                                 cancel hosted events for 14 days, schedule
 *                                 hard-delete at +7 days, and tell osn-api
 *                                 the account left Pulse.
 *   POST   /account/restore     — cancel a pending leave (un-cancels events
 *                                 still in their cancellation window), and
 *                                 tell osn-api the account is back.
 *   GET    /account/deletion-status
 *                                — UI banner support.
 *
 * Step-up validation is delegated to osn-api via the ARC `/internal/step-up/verify`
 * endpoint — pulse-api does NOT verify step-up signatures itself. The user
 * obtains the step-up token from osn-api's normal step-up ceremony with
 * `purpose=pulse_app_delete`.
 */
export const createAccountRoutes = (
  dbLayer: Layer.Layer<Db> = DbLive,
  verification: OsnTokenVerification = DEFAULT_VERIFICATION,
  _testKey?: CryptoKey,
) => {
  // Layer graph built once per factory (convention: see osn/api/src/lib/route-runtime.ts) — not per request.
  const runtime = ManagedRuntime.make(dbLayer);
  const resolveCaller = makeCallerResolver({ runtime, verification, testKey: _testKey });
  return new Elysia({ prefix: "/account" })
    .delete(
      "",
      async ({ body, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          metricPulseAccountDeletionRequested("error");
          return { error: "unauthorized" } as const;
        }

        const stepUpToken = body.step_up_token ?? headers["x-step-up-token"];
        if (!stepUpToken) {
          set.status = 403;
          metricPulseAccountDeletionRequested("step_up_failed");
          return { error: "step_up_required" } as const;
        }

        // pulse-api derives the accountId server-to-server from
        // osn-api's verified `sub` claim on the step-up token rather than
        // accepting one in the request body. The accountId is never
        // visible client-side (P6 invariant — no external observer can
        // correlate two profiles to the same account). osn-api refuses a
        // token that is not of the account owning the caller's profile.
        const verify = await Effect.runPromise(
          verifyStepUp(stepUpToken, "pulse_app_delete", claims.profileId).pipe(
            Effect.catch(() => Effect.succeed({ ok: false } as const)),
          ),
        );
        if (!verify.ok) {
          set.status = 403;
          metricPulseAccountDeletionRequested("step_up_failed");
          return { error: "step_up_required" } as const;
        }
        const accountId = verify.accountId;

        try {
          const result = await runtime.runPromise(
            accountErasure.requestErasure({
              profileId: claims.profileId,
              accountId,
            }) as Effect.Effect<
              accountErasure.RequestErasureOutput,
              accountErasure.PulseErasureDbError,
              Db
            >,
          );

          metricPulseAccountDeletionRequested(result.newlyScheduled ? "ok" : "already_pending");
          // Best-effort signal that the request handler cancelled hosted
          // events; counts the user-visible side-effect even when 0.
          metricPulseHostCancelled("ok");

          // Sends the account's ask (the leave, written in requestErasure's
          // batch) to osn-api without holding up the 202; the enrolment-notice
          // sweep sends it again until it settles. accountId is the
          // server-derived value from the verifyStepUp response above —
          // never client-controlled (P6 invariant).
          void runtime.runPromise(sendPendingEnrollmentNotice(accountId)).catch(() => undefined);

          set.status = 202;
          return {
            scheduled_for: result.scheduledFor,
            already_pending: !result.newlyScheduled,
          };
        } catch {
          set.status = 500;
          metricPulseAccountDeletionRequested("error");
          return { error: "internal_error" } as const;
        }
      },
      {
        parse: "application/json",
        // accountId is derived server-to-server from the step-up verify
        // response's verified `sub` claim; it is intentionally
        // absent from access tokens (P6) and from this request body.
        body: t.Object({
          step_up_token: t.Optional(t.String()),
        }),
        response: {
          202: t.Object({
            scheduled_for: t.Number(),
            already_pending: t.Boolean(),
          }),
          401: t.Object({ error: t.String() }),
          403: t.Object({ error: t.String() }),
          500: t.Object({ error: t.String() }),
        },
        detail: { operationId: "deleteAccount", security: [{ bearerAuth: [] }] },
      },
    )
    .post(
      "/restore",
      async ({ headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { error: "unauthorized" } as const;
        }
        try {
          const result = await runtime.runPromise(
            accountErasure.cancelErasure(claims.profileId) as Effect.Effect<
              { cancelled: false } | { cancelled: true; accountId: string },
              accountErasure.PulseErasureDbError,
              Db
            >,
          );
          // The restore asked osn-api to reopen the account's enrolment in
          // its batch; this sends the ask without holding up the answer. The
          // account id stays server-side: the caller learns only whether the
          // leave was cancelled.
          if (result.cancelled) {
            void runtime
              .runPromise(sendPendingEnrollmentNotice(result.accountId))
              .catch(() => undefined);
          }
          return { cancelled: result.cancelled };
        } catch {
          set.status = 500;
          return { error: "internal_error" } as const;
        }
      },
      {
        response: {
          200: t.Object({ cancelled: t.Boolean() }),
          401: t.Object({ error: t.String() }),
          500: t.Object({ error: t.String() }),
        },
        detail: { operationId: "restoreAccount", security: [{ bearerAuth: [] }] },
      },
    )
    .get(
      "/deletion-status",
      async ({ headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { error: "unauthorized" } as const;
        }
        try {
          const status = await runtime.runPromise(
            accountErasure.getDeletionStatus(claims.profileId) as Effect.Effect<
              | { scheduled: false }
              | { scheduled: true; scheduledFor: number; softDeletedAt: number },
              accountErasure.PulseErasureDbError,
              Db
            >,
          );
          return status;
        } catch {
          set.status = 500;
          return { error: "internal_error" } as const;
        }
      },
      {
        response: {
          200: t.Union([
            t.Object({ scheduled: t.Literal(false) }),
            t.Object({
              scheduled: t.Literal(true),
              scheduledFor: t.Number(),
              softDeletedAt: t.Number(),
            }),
          ]),
          401: t.Object({ error: t.String() }),
          500: t.Object({ error: t.String() }),
        },
        detail: { operationId: "getAccountDeletionStatus", security: [{ bearerAuth: [] }] },
      },
    );
};
