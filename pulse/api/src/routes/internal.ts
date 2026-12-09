import { DbLive, type Db } from "@pulse/db/service";
import type { OsnArcVerification } from "@shared/osn-auth-client/arc";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Elysia, t } from "elysia";

import { requireOsnArc } from "../lib/arc-middleware";
import { DEFAULT_VERIFICATION, type OsnTokenVerification } from "../lib/jwks";
import * as accountErasure from "../services/accountErasure";
import * as accountExport from "../services/accountExport";

const SCOPE_ACCOUNT_ERASE = "account:erase";
const SCOPE_ACCOUNT_EXPORT = "account:export";
const SCOPE_DELETION_PREVIEW = "account:deletion-preview";
const SCOPE_SESSIONS_REVOKE = "account:sessions-revoke";

/**
 * Most profile ids one erasure or export request may name. osn-api sends one
 * account's profiles, five by default, so the cap bounds what a single request
 * can make Pulse read and delete rather than shaping any real request.
 */
export const MAX_ACCOUNT_PROFILE_IDS = 50;

/**
 * Internal pulse-api endpoints, every one called by osn-api over ARC and
 * verified against the keys osn-api publishes (`lib/arc-middleware.ts`):
 * the account deletion's preview, erasure and session end, and the account
 * export.
 */
export const createInternalRoutes = (
  dbLayer: Layer.Layer<Db> = DbLive,
  verification: OsnTokenVerification = DEFAULT_VERIFICATION,
) => {
  const runtime = ManagedRuntime.make(dbLayer);
  const osnArc = (): OsnArcVerification => ({
    osnIssuer: verification.issuer,
    kidSecret: process.env.OSN_ARC_KID_SECRET,
  });
  return new Elysia({ prefix: "/internal" })
    .post(
      "/account-deletion-preview",
      async ({ body, headers, set }) => {
        if (!(await requireOsnArc(headers.authorization, set, osnArc(), SCOPE_DELETION_PREVIEW))) {
          return { error: "Unauthorized" };
        }
        try {
          const openActions = await runtime.runPromise(
            accountErasure.previewDeletion(body.profileIds, body.deletesAt),
          );
          return { openActions };
        } catch {
          set.status = 500;
          return { error: "internal_error" };
        }
      },
      {
        body: t.Object({
          profileIds: t.Array(t.String({ minLength: 1 }), { maxItems: MAX_ACCOUNT_PROFILE_IDS }),
          deletesAt: t.Integer({ minimum: 0 }),
        }),
      },
    )
    .post(
      "/account-sessions/revoke",
      async ({ body, headers, set }) => {
        if (!(await requireOsnArc(headers.authorization, set, osnArc(), SCOPE_SESSIONS_REVOKE))) {
          return { error: "Unauthorized" };
        }
        try {
          const revoked = await runtime.runPromise(
            accountErasure.revokeWebSessions(body.profileIds),
          );
          return { revoked };
        } catch {
          set.status = 500;
          return { error: "internal_error" };
        }
      },
      {
        body: t.Object({
          profileIds: t.Array(t.String({ minLength: 1 }), { maxItems: MAX_ACCOUNT_PROFILE_IDS }),
        }),
      },
    )
    .post(
      "/account-deleted",
      async ({ body, headers, set }) => {
        if (!(await requireOsnArc(headers.authorization, set, osnArc(), SCOPE_ACCOUNT_ERASE))) {
          return { error: "Unauthorized" };
        }
        try {
          const result = await runtime.runPromise(
            accountErasure.purgeAccount(body.accountId, body.profileIds, {
              answers: body.choices ?? {},
              deleteEverything: body.deleteEverything ?? false,
            }),
          );
          return { kept: result.kept };
        } catch {
          set.status = 500;
          return { error: "internal_error" };
        }
      },
      {
        body: t.Object({
          accountId: t.String({ minLength: 1 }),
          profileIds: t.Array(t.String({ minLength: 1 }), { maxItems: MAX_ACCOUNT_PROFILE_IDS }),
          choices: t.Optional(
            t.Record(
              t.String({ maxLength: 128 }),
              t.Object({ choice: t.String({ maxLength: 32 }) }),
              { maxProperties: 500 },
            ),
          ),
          deleteEverything: t.Optional(t.Boolean()),
        }),
      },
    )
    .post(
      "/account-export",
      async ({ body, headers, set }) => {
        if (!(await requireOsnArc(headers.authorization, set, osnArc(), SCOPE_ACCOUNT_EXPORT))) {
          return { error: "Unauthorized" };
        }
        try {
          const lines = await runtime.runPromise(
            accountExport.collectExport(body.account_id, body.profile_ids) as Effect.Effect<
              accountExport.ExportLine[],
              accountExport.PulseExportDbError,
              Db
            >,
          );
          const text = lines.map((line) => JSON.stringify(line)).join("\n");
          const responseBody = text.length > 0 ? text + "\n" : "";
          return new Response(responseBody, {
            headers: { "content-type": "application/x-ndjson" },
          });
        } catch {
          set.status = 500;
          return { error: "internal_error" };
        }
      },
      {
        body: t.Object({
          account_id: t.String({ minLength: 1 }),
          profile_ids: t.Array(t.String({ minLength: 1 }), { maxItems: MAX_ACCOUNT_PROFILE_IDS }),
        }),
      },
    );
};
