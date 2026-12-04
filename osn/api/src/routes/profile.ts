import { DbLive, type Db } from "@osn/db/service";
import {
  type DeletionRecord,
  type DeletionRecordStore,
  missingDeletionRecordStore,
  withDeletionRecord,
} from "@shared/db-utils/deletion-records";
import type { AuthRateLimitedEndpoint } from "@shared/observability/metrics";
import {
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { Layer } from "effect";
import { Elysia, t } from "elysia";

import { resolveAccountId } from "../lib/auth-derive";
import { instrumentDeletionRecords } from "../lib/deletion-records";
import { publicError } from "../lib/public-error";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { metricAuthRateLimited } from "../metrics";
import { createAuthService, type AuthConfig } from "../services/auth";
import { DISPLAY_NAME_MAX_LENGTH } from "../services/display-name";
import { createProfileService } from "../services/profile";
import { memoryLimiter, OSN_RATE_LIMITS } from "./auth/limiters";
import { errorResponse, publicProfile } from "./auth/response-schemas";

// ---------------------------------------------------------------------------
// Rate limiter types — per IP. Budgets are in `OSN_RATE_LIMITS`.
// ---------------------------------------------------------------------------

export type ProfileRateLimiters = Readonly<{
  profileCreate: RateLimiterBackend;
  profileDelete: RateLimiterBackend;
  profileSetDefault: RateLimiterBackend;
  profileUpdate: RateLimiterBackend;
}>;

export function createDefaultProfileRateLimiters(): ProfileRateLimiters {
  return {
    profileCreate: memoryLimiter(OSN_RATE_LIMITS.profileCreate),
    profileDelete: memoryLimiter(OSN_RATE_LIMITS.profileDelete),
    profileSetDefault: memoryLimiter(OSN_RATE_LIMITS.profileSetDefault),
    profileUpdate: memoryLimiter(OSN_RATE_LIMITS.profileUpdate),
  };
}

// ---------------------------------------------------------------------------
// Route factory
// ---------------------------------------------------------------------------

export function createProfileRoutes(
  authConfig: AuthConfig,
  dbLayer: Layer.Layer<Db> = DbLive,
  loggerLayer: Layer.Layer<never> = Layer.empty,
  rateLimiters: ProfileRateLimiters = createDefaultProfileRateLimiters(),
  /**
   * Client-IP trust policy. See `createAuthRoutes` for the full
   * contract. Defaults to `{}` (direct mode, socket peer only). Tests that
   * key per-IP buckets off an `x-forwarded-for` header pass
   * `{ trustedProxyCount: 1 }`.
   */
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = {},
  /** Shared application runtime (see `createAuthRoutes`). */
  runtime?: AppRuntime,
  /**
   * Where each profile deletion is recorded outside the database
   * (`lib/deletion-records.ts`). None given refuses every deletion.
   */
  deletionRecords: DeletionRecordStore = missingDeletionRecordStore(),
) {
  for (const [key, backend] of Object.entries(rateLimiters)) {
    if (typeof (backend as RateLimiterBackend)?.check !== "function") {
      throw new Error(`ProfileRateLimiters.${key} must have a check() method`);
    }
  }

  const auth = createAuthService(authConfig);
  const profile = createProfileService(auth);
  const records = instrumentDeletionRecords(deletionRecords);

  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));

  const handleError = (e: unknown) => publicError(e, loggerLayer);

  const rl = rateLimiters;

  /** Per-request transport socket peer; `null` under `app.handle`. */
  type IpCtx = {
    server: { requestIP?: (req: Request) => { address?: string } | null } | null;
    request: Request;
  };
  const socketIpOf = (ctx: IpCtx): string | null =>
    ctx.server?.requestIP?.(ctx.request)?.address ?? null;

  async function rateLimit(
    headers: Record<string, string | undefined>,
    socketIp: string | null,
    endpoint: AuthRateLimitedEndpoint,
    limiter: RateLimiterBackend,
  ): Promise<{ error: string } | null> {
    const ip = getClientIp(headers, { ...clientIpConfig, socketIp });
    // Never key the limiter on an unresolved IP — deny instead of
    // sharing one bucket across all un-attributable requests.
    if (isUnresolvedIp(ip)) {
      metricAuthRateLimited(endpoint);
      return { error: "rate_limited" };
    }
    let allowed: boolean;
    try {
      allowed = await limiter.check(ip);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      metricAuthRateLimited(endpoint);
      return { error: "rate_limited" };
    }
    return null;
  }

  return new Elysia({ prefix: "" })
    .post(
      "/profiles/create",
      async ({ body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "profile_create",
          rl.profileCreate,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const principal = await resolveAccountId(auth, run, headers.authorization);
          if (!principal) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const result = await run(
            profile.createProfile(principal.accountId, body.handle, body.display_name),
          );
          set.status = 201;
          return { profile: result };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        body: t.Object({
          handle: t.String(),
          display_name: t.Optional(t.String({ maxLength: DISPLAY_NAME_MAX_LENGTH })),
        }),
        response: {
          201: t.Object({ profile: publicProfile }),
          // A malformed, reserved or taken handle arrives here as
          // `invalid_request`: `publicError` answers every `ValidationError`
          // and `AuthError` with the same 400. An account at its cap arrives
          // as `profile_limit_reached`, checked before whether the handle is
          // taken, so at the cap that is the answer for any well-formed,
          // unreserved handle and valid display name.
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "createProfile", security: [{ bearerAuth: [] }] },
      },
    )
    .post(
      "/profiles/delete",
      async ({ body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "profile_delete",
          rl.profileDelete,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const principal = await resolveAccountId(auth, run, headers.authorization);
          if (!principal) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          // Recorded outside the database once every refusal has passed; a
          // record it cannot write refuses the delete (503), and a delete
          // refused after the write keeps no record.
          const { defaultProfileId } = await run(
            withDeletionRecord(records, {
              build: (deletion: { readonly at: number }): DeletionRecord => ({
                v: 1,
                kind: "profile_deleted",
                at: deletion.at,
                accountId: principal.accountId,
                profileId: body.profile_id,
              }),
              perform: (beforeWrite) =>
                profile.deleteProfile(principal.accountId, body.profile_id, beforeWrite),
              accepted: () => true,
              // Every refusal is an AuthError; a database error may have
              // landed the deletion, and its record stays.
              refused: (error) => error._tag === "AuthError",
            }),
          );
          return { deleted: true, default_profile_id: defaultProfileId };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        body: t.Object({
          profile_id: t.String({ pattern: "^usr_[a-f0-9]{12}$" }),
        }),
        response: {
          // `default_profile_id`: the account's default profile once this one
          // is gone. A client that deleted the profile it was acting as names
          // it in its next `POST /token` grant, so that grant still names a
          // profile and is refused if the cookie belongs to another account.
          200: t.Object({ deleted: t.Boolean(), default_profile_id: t.String() }),
          // Four refusals share this status: no such profile, a profile
          // belonging to another account, the account's last profile, and a
          // profile that still owns an organisation. All are `AuthError`, so
          // all read `invalid_request` — deliberately, since telling "not
          // yours" from "does not exist" would confirm a stranger's id.
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
          // `temporarily_unavailable`: the deletion could not be recorded
          // outside the database, so nothing was deleted; try again.
          503: errorResponse,
        },
        detail: { operationId: "deleteProfile", security: [{ bearerAuth: [] }] },
      },
    )
    .post(
      "/profiles/:profileId/default",
      async ({ params, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "profile_set_default",
          rl.profileSetDefault,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const principal = await resolveAccountId(auth, run, headers.authorization);
          if (!principal) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const result = await run(
            profile.setDefaultProfile(principal.accountId, params.profileId),
          );
          return { profile: result };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({
          profileId: t.String({ pattern: "^usr_[a-f0-9]{12}$" }),
        }),
        response: {
          // Returns the profile that is now default, so a client can render
          // the switch without re-reading the list.
          200: t.Object({ profile: publicProfile }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "setDefaultProfile", security: [{ bearerAuth: [] }] },
      },
    )
    .patch(
      "/profiles/:profileId",
      async ({ params, body, headers, set, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "profile_update",
          rl.profileUpdate,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        try {
          const principal = await resolveAccountId(auth, run, headers.authorization);
          if (!principal) {
            set.status = 401;
            return { error: "unauthorized" };
          }
          const result = await run(
            profile.updateProfile(principal.accountId, params.profileId, body.display_name),
          );
          return { profile: result };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
      {
        params: t.Object({
          profileId: t.String({ pattern: "^usr_[a-f0-9]{12}$" }),
        }),
        // The display name only; a handle never changes. Trimmed by the
        // service, and an empty or all-space name clears it.
        body: t.Object({
          display_name: t.String({ maxLength: DISPLAY_NAME_MAX_LENGTH }),
        }),
        response: {
          // The profile as it now stands, so a client writes it into its list
          // without reading the list again.
          200: t.Object({ profile: publicProfile }),
          // No such profile, a profile of another account, one whose
          // account's deletion begins while the request runs, and a name the
          // service refuses (a hidden or control character) all read
          // `invalid_request`: telling "not yours" from "does not exist"
          // would confirm a stranger's id.
          400: errorResponse,
          // No token, or one of an account whose deletion is already pending.
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "updateProfile", security: [{ bearerAuth: [] }] },
      },
    );
}
