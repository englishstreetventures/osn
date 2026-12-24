import { DISPLAY_NAME_MAX_LENGTH } from "@osn/db/display-name";
import { DbLive, type Db } from "@osn/db/service";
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
import { publicError } from "../lib/public-error";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { metricAuthRateLimited } from "../metrics";
import { createAuthService, type AuthConfig } from "../services/auth";
import { createProfileService, type ProfileServiceOptions } from "../services/profile";
import { memoryLimiter, OSN_RATE_LIMITS } from "./auth/limiters";
import { errorResponse, publicProfile } from "./auth/response-schemas";

export type ProfileRateLimiters = Readonly<{
  profileCreate: RateLimiterBackend;
  profileDelete: RateLimiterBackend;
  profileUpdate: RateLimiterBackend;
}>;

export function createDefaultProfileRateLimiters(): ProfileRateLimiters {
  return {
    profileCreate: memoryLimiter(OSN_RATE_LIMITS.profileCreate),
    profileDelete: memoryLimiter(OSN_RATE_LIMITS.profileDelete),
    profileUpdate: memoryLimiter(OSN_RATE_LIMITS.profileUpdate),
  };
}

export function createProfileRoutes(
  authConfig: AuthConfig,
  options: ProfileServiceOptions,
  dbLayer: Layer.Layer<Db> = DbLive,
  loggerLayer: Layer.Layer<never> = Layer.empty,
  rateLimiters: ProfileRateLimiters = createDefaultProfileRateLimiters(),
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = {},
  runtime?: AppRuntime,
) {
  for (const [key, backend] of Object.entries(rateLimiters)) {
    if (typeof (backend as RateLimiterBackend)?.check !== "function") {
      throw new Error(`ProfileRateLimiters.${key} must have a check() method`);
    }
  }

  const auth = createAuthService(authConfig);
  const profile = createProfileService(auth, options);

  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));

  const handleError = (e: unknown) => publicError(e, loggerLayer);

  const rl = rateLimiters;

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
      {
        body: t.Object({
          handle: t.String(),
          display_name: t.Optional(t.String({ maxLength: DISPLAY_NAME_MAX_LENGTH })),
        }),
        response: {
          201: t.Object({ profile: publicProfile }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "createProfile", security: [{ bearerAuth: [] }] },
      },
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
    )
    .post(
      "/profiles/delete",
      {
        body: t.Object({
          profile_id: t.String({ pattern: "^usr_[a-f0-9]{12}$" }),
        }),
        response: {
          200: t.Object({ deleted: t.Boolean(), default_profile_id: t.String() }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "deleteProfile", security: [{ bearerAuth: [] }] },
      },
      async ({ headers, set, server, request }) => {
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
          // DEFER: bounded until englishstreetventures/osn#2989 lands.
          set.status = 409;
          return { error: "profile_delete_unavailable" };
        } catch (e) {
          const { status, body: errBody } = handleError(e);
          set.status = status;
          return errBody;
        }
      },
    )
    .patch(
      "/profiles/:profileId",
      {
        params: t.Object({
          profileId: t.String({ pattern: "^usr_[a-f0-9]{12}$" }),
        }),
        body: t.Object({
          display_name: t.String({ maxLength: DISPLAY_NAME_MAX_LENGTH }),
        }),
        response: {
          200: t.Object({ profile: publicProfile }),
          400: errorResponse,
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "updateProfile", security: [{ bearerAuth: [] }] },
      },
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
    );
}
