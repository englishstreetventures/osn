import { DbLive, type Db } from "@osn/db/service";
import { Effect, Layer } from "effect";
import { Elysia, t } from "elysia";

import { requireArc } from "../lib/arc-middleware";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import {
  lookupProfileEmails,
  MAX_EMAIL_LOOKUP_IDS,
  type ProfileEmail,
} from "../services/account-emails";
import * as accountErasure from "../services/account-erasure";
import { joinApp } from "../services/app-enrollments";
import { createAuthService, type AuthConfig } from "../services/auth";
import { APP_STEP_UP_ISSUER } from "../services/auth/app-step-up";
import { isAuthError } from "../services/auth/errors";

const AUDIENCE = "osn-api";
const SCOPE_STEP_UP_VERIFY = "step-up:verify";
const SCOPE_APP_ENROLLMENT_WRITE = "app-enrollment:write";
const SCOPE_ACCOUNT_EMAIL_READ = "account:email-read";

const EMAIL_READ_ISSUER = "cire-api";

const PURPOSE_ISSUER = {
  pulse_app_delete: "pulse-api",
  zap_app_delete: "zap-api",
  ...APP_STEP_UP_ISSUER,
} as const;

const HEX_SHA256 = "^[0-9a-f]{64}$";

const BASE64URL = "^[A-Za-z0-9_-]+$";

const errorTag = (err: unknown): string => {
  const tag = err && typeof err === "object" && "_tag" in err ? err._tag : undefined;
  return typeof tag === "string" ? tag : "unknown";
};

const APP_ISSUER = { pulse: "pulse-api", zap: "zap-api" } as const satisfies Record<
  "pulse" | "zap",
  string
>;

function wireEmail(e: ProfileEmail) {
  return { profile_id: e.profileId, email: e.email };
}

/**
 * Internal endpoints called by other OSN services (Pulse, Zap, cire) over ARC:
 *
 *   POST /internal/step-up/verify — verifies that a user-supplied step-up
 *   token is valid for the requested purpose and AMR, that it is of the
 *   account owning the profile the calling service verified, and that the
 *   session family that minted it still has a live session. Each purpose is
 *   spendable by its own app only. Single source of truth for step-up jti
 *   consumption across the platform. No user session reaches OSN on this
 *   hop, so the token's own binding is the session check. For cire's
 *   purpose it verifies an app step-up request instead (below), and answers
 *   every profile of the account as well.
 *
 *   POST /internal/step-up/requests — begins an app step-up request
 *   (`services/auth/app-step-up.ts`): the person confirms it on Musubi, and
 *   the app verifies it at `/step-up/verify`. For an app whose own pages
 *   cannot run a step-up: cire's organiser portal holds no OSN token.
 *
 *   POST /internal/app-enrollment/leave — flips `app_enrollments.left_at`
 *   to mark a user as having left an app. Idempotent.
 *
 *   POST /internal/accounts/emails — resolves OSN profile ids to the address
 *   of the account that owns each. The only caller is cire-api, which holds
 *   no address of its own and mails a wedding's organisers: its retention
 *   sweep reaches a couple whose gift detail it is about to delete, its
 *   daily RSVP digest reaches a wedding's owner and editor co-hosts, and its
 *   owner notices reach a wedding's owners (and an owner just removed) when
 *   ownership changes or the wedding is deleted.
 *   Minimisation rules live on the handler; the short version is a cap, an
 *   omit-list, and no oracle.
 *
 * Pulse / Zap must register their ARC public keys with osn-api in advance
 * (via /graph/internal/register-service) and request the `step-up:verify`
 * + `app-enrollment:write` scopes; cire-api requests `account:email-read`
 * and `step-up:verify`.
 */
export function createInternalAccountRoutes(
  authConfig: AuthConfig,
  dbLayer: Layer.Layer<Db> = DbLive,
  runtime?: AppRuntime,
) {
  const auth = createAuthService(authConfig);
  const { run } = makeAppRunner(runtime, dbLayer);

  return new Elysia({ prefix: "/internal" })
    .post(
      "/step-up/verify",
      {
        body: t.Object({
          token: t.Optional(t.String({ minLength: 1 })),
          request: t.Optional(
            t.Object({
              id: t.String({ minLength: 1, maxLength: 64, pattern: BASE64URL }),
              binding: t.String({ pattern: HEX_SHA256 }),
              code: t.String({ minLength: 1, maxLength: 64, pattern: BASE64URL }),
            }),
          ),
          purpose: t.Union([
            t.Literal("pulse_app_delete"),
            t.Literal("zap_app_delete"),
            t.Literal("cire_app_delete"),
          ]),
          profile_id: t.String({ minLength: 1, maxLength: 64 }),
        }),
      },
      async ({ body, headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          run,
          AUDIENCE,
          SCOPE_STEP_UP_VERIFY,
        );
        if (!caller) return { error: "Unauthorized" };
        if (caller.iss !== PURPOSE_ISSUER[body.purpose]) {
          return { ok: false as const, reason: "invalid" as const };
        }

        if (body.purpose === "cire_app_delete") {
          const request = body.request;
          if (!request || body.token !== undefined) {
            return { ok: false as const, reason: "invalid" as const };
          }
          try {
            const verified = await run(
              auth.verifyAppStepUp({
                requestId: request.id,
                purpose: body.purpose,
                profileId: body.profile_id,
                binding: request.binding,
                code: request.code,
              }),
            );
            if (!verified.ok) return { ok: false as const, reason: "invalid" as const };
            return {
              ok: true as const,
              account_id: verified.accountId,
              profile_ids: verified.profileIds,
            };
          } catch (err) {
            await run(
              Effect.logError("internal step-up request verify failed").pipe(
                Effect.annotateLogs({ tag: errorTag(err) }),
              ),
            );
            set.status = 500;
            return { error: "internal_error" };
          }
        }
        if (body.token === undefined || body.request !== undefined) {
          return { ok: false as const, reason: "invalid" as const };
        }
        const token = body.token;

        try {
          const result = await run(
            auth.verifyStepUpForExternalPurpose(token, body.purpose, body.profile_id),
          );
          return { ok: true as const, account_id: result.accountId };
        } catch (err) {
          if (!isAuthError(err)) {
            await run(
              Effect.logError("internal step-up verify failed").pipe(
                Effect.annotateLogs({ tag: errorTag(err) }),
              ),
            );
            set.status = 500;
            return { error: "internal_error" };
          }
          const reason: "consumed" | "invalid" =
            err.message === "Step-up token already used" ? "consumed" : "invalid";
          return { ok: false as const, reason };
        }
      },
    )
    .post(
      "/step-up/requests",
      {
        body: t.Object({
          purpose: t.Literal("cire_app_delete"),
          profile_id: t.String({ minLength: 1, maxLength: 64 }),
          binding: t.String({ pattern: HEX_SHA256 }),
          return_to: t.String({ minLength: 1, maxLength: 2048 }),
        }),
      },
      async ({ body, headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          run,
          AUDIENCE,
          SCOPE_STEP_UP_VERIFY,
        );
        if (!caller) return { error: "Unauthorized" };
        if (caller.iss !== APP_STEP_UP_ISSUER[body.purpose]) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          const begun = await run(
            auth.beginAppStepUp({
              profileId: body.profile_id,
              purpose: body.purpose,
              binding: body.binding,
              returnTo: body.return_to,
            }),
          );
          if (begun.ok) return { request_id: begun.requestId };
          set.status =
            begun.reason === "not_found" ? 404 : begun.reason === "unavailable" ? 503 : 400;
          return { error: begun.reason };
        } catch (err) {
          await run(
            Effect.logError("internal step-up request begin failed").pipe(
              Effect.annotateLogs({ tag: errorTag(err) }),
            ),
          );
          set.status = 500;
          return { error: "internal_error" };
        }
      },
    )
    .post(
      "/app-enrollment/leave",
      {
        body: t.Object({
          account_id: t.String({ minLength: 1 }),
          app: t.Union([t.Literal("pulse"), t.Literal("zap")]),
        }),
      },
      async ({ body, headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          run,
          AUDIENCE,
          SCOPE_APP_ENROLLMENT_WRITE,
        );
        if (!caller) return { error: "Unauthorized" };
        if (caller.iss !== APP_ISSUER[body.app]) {
          set.status = 401;
          return { error: "Unauthorized" };
        }

        try {
          const result = await run(
            accountErasure.recordAppEnrollmentLeft(body.account_id, body.app),
          );
          return { closed: result.closed };
        } catch {
          set.status = 500;
          return { error: "internal_error" };
        }
      },
    )
    .post(
      "/app-enrollment/join",
      {
        body: t.Object({
          account_id: t.String({ minLength: 1 }),
          app: t.Union([t.Literal("pulse"), t.Literal("zap")]),
        }),
      },
      async ({ body, headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          run,
          AUDIENCE,
          SCOPE_APP_ENROLLMENT_WRITE,
        );
        if (!caller) return { error: "Unauthorized" };
        if (caller.iss !== APP_ISSUER[body.app]) {
          set.status = 401;
          return { error: "Unauthorized" };
        }

        try {
          const result = await run(joinApp(body.account_id, body.app));
          return { enrolled: result.enrolled };
        } catch {
          set.status = 500;
          return { error: "internal_error" };
        }
      },
    )
    .post(
      "/accounts/emails",
      {
        body: t.Object({
          profile_ids: t.Array(t.String({ minLength: 1, maxLength: 64 }), {
            minItems: 1,
            maxItems: MAX_EMAIL_LOOKUP_IDS,
          }),
        }),
      },
      async ({ body, headers, set }) => {
        const caller = await requireArc(
          headers.authorization,
          set,
          run,
          AUDIENCE,
          SCOPE_ACCOUNT_EMAIL_READ,
        );
        if (!caller) return { error: "Unauthorized" };
        if (caller.iss !== EMAIL_READ_ISSUER) {
          set.status = 401;
          return { error: "Unauthorized" };
        }

        try {
          const found = await run(lookupProfileEmails(body.profile_ids));
          return { emails: found.map(wireEmail) };
        } catch {
          set.status = 500;
          return { error: "internal_error" };
        }
      },
    );
}
