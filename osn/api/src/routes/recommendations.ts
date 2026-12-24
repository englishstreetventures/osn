import { DbLive, type Db } from "@osn/db/service";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Layer } from "effect";
import { Elysia, t } from "elysia";

import { now } from "../lib/clock";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { createAuthService, type AuthConfig } from "../services/auth";
import { createRecommendationService } from "../services/recommendations";
import { memoryLimiter, OSN_RATE_LIMITS } from "./auth/limiters";
import {
  errorResponse,
  organisationSearchResult,
  profileSearchResult,
  suggestionSummary,
} from "./response-schemas";

export type RecommendationRateLimiters = Readonly<{
  /** Guards `GET /recommendations/connections` (the FOF fan-out). */
  suggest: RateLimiterBackend;
  /** Guards `GET /recommendations/search` (typeahead). */
  search: RateLimiterBackend;
}>;

/** Default in-memory recommendations rate limiters, single process only. */
export function createDefaultRecommendationRateLimiters(): RecommendationRateLimiters {
  return {
    suggest: memoryLimiter(OSN_RATE_LIMITS.recommendationSuggest),
    search: memoryLimiter(OSN_RATE_LIMITS.recommendationSearch),
  };
}

function extractToken(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

export function createRecommendationRoutes(
  authConfig: AuthConfig,
  dbLayer: Layer.Layer<Db> = DbLive,
  loggerLayer: Layer.Layer<never> = Layer.empty,
  rateLimiters: RecommendationRateLimiters = createDefaultRecommendationRateLimiters(),
  runtime?: AppRuntime,
) {
  for (const key of ["suggest", "search"] as const) {
    if (typeof rateLimiters?.[key]?.check !== "function") {
      throw new Error(`RecommendationRateLimiters.${key} must have a check() method`);
    }
  }

  const auth = createAuthService(authConfig);
  const recommendations = createRecommendationService();

  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));

  async function requireAuth(
    authorization: string | undefined,
    set: { status?: number | string },
  ): Promise<{ profileId: string; handle: string } | null> {
    const token = extractToken(authorization);
    if (!token) {
      set.status = 401;
      return null;
    }
    try {
      return await Effect.runPromise(Effect.orDie(auth.verifyAccessToken(token)));
    } catch {
      set.status = 401;
      return null;
    }
  }

  async function requireRateLimit(
    limiter: RateLimiterBackend,
    profileId: string,
    set: { status?: number | string },
  ): Promise<boolean> {
    let allowed: boolean;
    try {
      allowed = await limiter.check(profileId);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      set.status = 429;
      return false;
    }
    return true;
  }

  return new Elysia({ prefix: "/recommendations" })
    .get(
      "/connections",
      {
        query: t.Object({
          limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50 })),
        }),
        response: {
          200: t.Object({
            suggestions: t.Array(suggestionSummary),
            generatedAt: t.String({ format: "date-time" }),
          }),
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "suggestConnections", security: [{ bearerAuth: [] }] },
      },
      async ({ query, headers, set }) => {
        set.headers["cache-control"] = "private, no-store";

        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(rateLimiters.suggest, caller.profileId, set))) {
          return { error: "Rate limit exceeded" };
        }
        try {
          const limit = query.limit ?? 10;
          const suggestions = await run(
            recommendations.suggestConnections(caller.profileId, limit),
          );
          return {
            suggestions,
            generatedAt: now().toString({ smallestUnit: "millisecond" }),
          };
        } catch {
          set.status = 500;
          return { error: "Request failed" };
        }
      },
    )
    .get(
      "/search",
      {
        query: t.Object({
          q: t.String({ maxLength: 64 }),
          limit: t.Optional(t.Numeric({ minimum: 1, maximum: 20 })),
          orgLimit: t.Optional(t.Numeric({ minimum: 1, maximum: 20 })),
        }),
        response: {
          200: t.Object({
            people: t.Array(profileSearchResult),
            organisations: t.Array(organisationSearchResult),
          }),
          401: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "searchProfilesAndOrganisations", security: [{ bearerAuth: [] }] },
      },
      async ({ query, headers, set }) => {
        set.headers["cache-control"] = "private, no-store";

        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(rateLimiters.search, caller.profileId, set))) {
          return { error: "Rate limit exceeded" };
        }
        try {
          const limit = query.limit ?? 8;
          const orgLimit = query.orgLimit ?? Math.max(1, Math.ceil(limit / 2));
          const [people, organisations] = await Promise.all([
            run(recommendations.searchProfiles(caller.profileId, query.q, limit)),
            run(recommendations.searchOrganisations(caller.profileId, query.q, orgLimit)),
          ]);
          return { people, organisations };
        } catch {
          set.status = 500;
          return { error: "Request failed" };
        }
      },
    );
}
