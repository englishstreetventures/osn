import type { Profile } from "@osn/db/schema";
import { DbLive, type Db } from "@osn/db/service";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Layer } from "effect";
import { Elysia, t } from "elysia";

import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { makeSafeError } from "../lib/safe-error";
import { createAuthService, type AuthConfig } from "../services/auth";
import { createGraphService } from "../services/graph";
import { memoryLimiter, OSN_RATE_LIMITS } from "./auth/limiters";
import {
  graphConnectionStatus,
  graphConnectionSummary,
  errorResponse,
  okResponse,
  graphProfileSummary,
  graphRequestSummary,
} from "./response-schemas";

/** Default in-memory graph rate limiter, single process only. */
export function createDefaultGraphRateLimiter(): RateLimiterBackend {
  return memoryLimiter(OSN_RATE_LIMITS.graphWrite);
}

function extractToken(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

const safeError = makeSafeError(["GraphError", "NotFoundError"]);

const HandleParam = t.Object({
  handle: t.String({ minLength: 1, maxLength: 30, pattern: "^[a-z0-9_]+$" }),
});

const PaginationQuery = t.Object({
  limit: t.Optional(t.String()),
  offset: t.Optional(t.String()),
});

function profileProjection(u: Profile) {
  return {
    id: u.id,
    handle: u.handle,
    displayName: u.displayName ?? null,
  };
}

function parsePagination(query: { limit?: string; offset?: string }) {
  const limit = query.limit !== undefined ? parseInt(query.limit, 10) : undefined;
  const offset = query.offset !== undefined ? parseInt(query.offset, 10) : undefined;
  return {
    limit: Number.isFinite(limit) ? limit : undefined,
    offset: Number.isFinite(offset) ? offset : undefined,
  };
}

export function createGraphRoutes(
  authConfig: AuthConfig,
  dbLayer: Layer.Layer<Db> = DbLive,
  loggerLayer: Layer.Layer<never> = Layer.empty,
  rateLimiter: RateLimiterBackend = createDefaultGraphRateLimiter(),
  runtime?: AppRuntime,
) {
  if (typeof rateLimiter?.check !== "function") {
    throw new Error("Graph rateLimiter must have a check() method");
  }

  const auth = createAuthService(authConfig);
  const graph = createGraphService();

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
    profileId: string,
    set: { status?: number | string },
  ): Promise<boolean> {
    let allowed: boolean;
    try {
      allowed = await rateLimiter.check(profileId);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      set.status = 429;
      return false;
    }
    return true;
  }

  async function resolveHandle(
    handle: string,
    set: { status?: number | string },
  ): Promise<Profile | null> {
    try {
      const profile = await run(auth.findProfileByHandle(handle));
      if (!profile) {
        set.status = 404;
        return null;
      }
      return profile;
    } catch {
      set.status = 500;
      return null;
    }
  }

  return new Elysia({ prefix: "/graph" })
    .post(
      "/connections/:handle",
      {
        params: HandleParam,
        response: {
          201: okResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "sendConnectionRequest", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const target = await resolveHandle(params.handle, set);
        if (!target) return { error: "Profile not found" };

        try {
          await run(graph.sendConnectionRequest(caller.profileId, target.id));
          set.status = 201;
          return { ok: true };
        } catch (e) {
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .patch(
      "/connections/:handle",
      {
        params: HandleParam,
        body: t.Object({ action: t.Union([t.Literal("accept"), t.Literal("reject")]) }),
        response: {
          200: okResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "respondToConnectionRequest", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const requester = await resolveHandle(params.handle, set);
        if (!requester) return { error: "Profile not found" };

        try {
          if (body.action === "accept") {
            await run(graph.acceptConnection(caller.profileId, requester.id));
          } else {
            await run(graph.rejectConnection(caller.profileId, requester.id));
          }
          return { ok: true };
        } catch (e) {
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .delete(
      "/connections/:handle",
      {
        params: HandleParam,
        response: {
          200: okResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "removeConnection", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const other = await resolveHandle(params.handle, set);
        if (!other) return { error: "Profile not found" };

        try {
          await run(graph.removeConnection(caller.profileId, other.id));
          return { ok: true };
        } catch (e) {
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/connections",
      {
        query: PaginationQuery,
        response: {
          200: t.Object({ connections: t.Array(graphConnectionSummary) }),
          401: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listConnections", security: [{ bearerAuth: [] }] },
      },
      async ({ query, headers, set }) => {
        set.headers["cache-control"] = "private, no-store";

        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        try {
          const list = await run(graph.listConnections(caller.profileId, parsePagination(query)));
          return {
            connections: list.map((c) =>
              Object.assign({}, profileProjection(c.profile), {
                connectedAt: c.connectedAt.toISOString(),
              }),
            ),
          };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/connections/pending",
      {
        query: PaginationQuery,
        response: {
          200: t.Object({ pending: t.Array(graphRequestSummary) }),
          401: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listPendingConnectionRequests", security: [{ bearerAuth: [] }] },
      },
      async ({ query, headers, set }) => {
        set.headers["cache-control"] = "private, no-store";

        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        try {
          const list = await run(
            graph.listPendingRequests(caller.profileId, parsePagination(query)),
          );
          return {
            pending: list.map((r) =>
              Object.assign({}, profileProjection(r.profile), {
                requestedAt: r.requestedAt.toISOString(),
              }),
            ),
          };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/connections/sent",
      {
        query: PaginationQuery,
        response: {
          200: t.Object({ sent: t.Array(graphRequestSummary) }),
          401: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listSentConnectionRequests", security: [{ bearerAuth: [] }] },
      },
      async ({ query, headers, set }) => {
        set.headers["cache-control"] = "private, no-store";

        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        try {
          const list = await run(
            graph.listOutgoingRequests(caller.profileId, parsePagination(query)),
          );
          return {
            sent: list.map((r) =>
              Object.assign({}, profileProjection(r.profile), {
                requestedAt: r.requestedAt.toISOString(),
              }),
            ),
          };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/connections/:handle",
      {
        params: HandleParam,
        response: {
          200: t.Object({ status: graphConnectionStatus }),
          401: errorResponse,
          404: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "getConnectionStatus", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        set.headers["cache-control"] = "private, no-store";

        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        try {
          const target = await resolveHandle(params.handle, set);
          if (!target) return { error: "Profile not found" };
          const status = await run(graph.getConnectionStatus(caller.profileId, target.id));
          return { status };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    )
    .post(
      "/blocks/:handle",
      {
        params: HandleParam,
        response: {
          201: okResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "blockProfile", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const blocked = await resolveHandle(params.handle, set);
        if (!blocked) return { error: "Profile not found" };

        try {
          await run(graph.blockProfile(caller.profileId, blocked.id));
          set.status = 201;
          return { ok: true };
        } catch (e) {
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .delete(
      "/blocks/:handle",
      {
        params: HandleParam,
        response: {
          200: okResponse,
          400: errorResponse,
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "unblockProfile", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        if (!(await requireRateLimit(caller.profileId, set))) return { error: "Too many requests" };

        const blocked = await resolveHandle(params.handle, set);
        if (!blocked) return { error: "Profile not found" };

        try {
          await run(graph.unblockProfile(caller.profileId, blocked.id));
          return { ok: true };
        } catch (e) {
          set.status = 400;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/blocks",
      {
        query: PaginationQuery,
        response: {
          200: t.Object({ blocks: t.Array(graphProfileSummary) }),
          401: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "listBlocks", security: [{ bearerAuth: [] }] },
      },
      async ({ query, headers, set }) => {
        set.headers["cache-control"] = "private, no-store";

        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        try {
          const list = await run(graph.listBlocks(caller.profileId, parsePagination(query)));
          return { blocks: list.map(profileProjection) };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    )
    .get(
      "/is-blocked/:handle",
      {
        params: HandleParam,
        response: {
          200: t.Object({ blocked: t.Boolean() }),
          401: errorResponse,
          404: errorResponse,
          500: errorResponse,
        },
        detail: { operationId: "isProfileBlocked", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        set.headers["cache-control"] = "private, no-store";

        const caller = await requireAuth(headers.authorization, set);
        if (!caller) return { error: "Unauthorized" };
        try {
          const target = await resolveHandle(params.handle, set);
          if (!target) return { error: "Profile not found" };
          const blocked = await run(graph.isBlocked(caller.profileId, target.id));
          return { blocked };
        } catch (e) {
          set.status = 500;
          return { error: safeError(e) };
        }
      },
    );
}
