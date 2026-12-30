import type { EventSeries } from "@pulse/db/schema";
import { DbLive, type Db } from "@pulse/db/service";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Elysia, t } from "elysia";

import { makeCallerResolver } from "../lib/caller";
import { toIso } from "../lib/clock";
import { creatorFor } from "../lib/creator";
import { DEFAULT_VERIFICATION, type OsnTokenVerification } from "../lib/jwks";
import { checkWriteRateLimit, createDefaultWriteRateLimiter } from "../lib/rate-limit";
import { canViewEvent } from "../services/eventAccess";
import {
  cancelSeries,
  createSeries,
  getSeries,
  listInstances,
  updateSeries,
} from "../services/series";
import { eventResponseSchema, serializeEvent } from "./events";

const visibilityEnum = t.Optional(t.Union([t.Literal("public"), t.Literal("private")]));
const guestListVisibilityEnum = t.Optional(
  t.Union([t.Literal("public"), t.Literal("connections"), t.Literal("private")]),
);
const joinPolicyEnum = t.Optional(t.Union([t.Literal("open"), t.Literal("guest_list")]));
const commsChannelsSchema = t.Optional(
  t.Array(t.Union([t.Literal("sms"), t.Literal("email")]), { minItems: 1, maxItems: 2 }),
);

const messageResponse = t.Object({ message: t.String() });
const errorResponse = t.Object({ error: t.String() });

const serializeSeries = (s: EventSeries) => ({
  ...s,
  dtstart: toIso(s.dtstart),
  until: s.until ? toIso(s.until) : null,
  materializedThrough: toIso(s.materializedThrough),
  createdAt: toIso(s.createdAt),
  updatedAt: toIso(s.updatedAt),
});

const seriesResponseSchema = t.Object({
  id: t.String(),
  title: t.String(),
  description: t.Nullable(t.String()),
  location: t.Nullable(t.String()),
  venue: t.Nullable(t.String()),
  latitude: t.Nullable(t.Number()),
  longitude: t.Nullable(t.Number()),
  category: t.Nullable(t.String()),
  imageUrl: t.Nullable(t.String()),
  durationMinutes: t.Nullable(t.Number()),
  visibility: t.Union([t.Literal("public"), t.Literal("private")]),
  guestListVisibility: t.Union([
    t.Literal("public"),
    t.Literal("connections"),
    t.Literal("private"),
  ]),
  joinPolicy: t.Union([t.Literal("open"), t.Literal("guest_list")]),
  allowInterested: t.Boolean(),
  commsChannels: t.String(),
  rrule: t.String(),
  dtstart: t.String({ format: "date-time" }),
  until: t.Nullable(t.String({ format: "date-time" })),
  materializedThrough: t.String({ format: "date-time" }),
  timezone: t.String(),
  status: t.Union([t.Literal("active"), t.Literal("ended"), t.Literal("cancelled")]),
  chatId: t.Nullable(t.String()),
  createdByProfileId: t.String(),
  createdByName: t.Nullable(t.String()),
  createdByAvatar: t.Nullable(t.String()),
  createdAt: t.String({ format: "date-time" }),
  updatedAt: t.String({ format: "date-time" }),
});

const rruleInvalidReasonEnum = t.Union([
  t.Literal("unsupported_freq"),
  t.Literal("too_many_instances"),
  t.Literal("missing_termination"),
  t.Literal("parse_error"),
]);

export const createSeriesRoutes = (
  dbLayer: Layer.Layer<Db> = DbLive,
  verification: OsnTokenVerification = DEFAULT_VERIFICATION,
  _testKey?: CryptoKey,
  writeRateLimiters: {
    seriesCreate?: RateLimiterBackend;
    seriesUpdate?: RateLimiterBackend;
    seriesDelete?: RateLimiterBackend;
  } = {},
  secureCookies: boolean = false,
) => {
  const runtime = ManagedRuntime.make(dbLayer);
  const resolveCaller = makeCallerResolver({
    runtime,
    verification,
    testKey: _testKey,
    secureCookies,
  });
  const seriesCreateLimiter =
    writeRateLimiters.seriesCreate ?? createDefaultWriteRateLimiter("series_create");
  const seriesUpdateLimiter =
    writeRateLimiters.seriesUpdate ?? createDefaultWriteRateLimiter("series_update");
  const seriesDeleteLimiter =
    writeRateLimiters.seriesDelete ?? createDefaultWriteRateLimiter("series_delete");
  return new Elysia({ prefix: "/series" })
    .model({ Event: eventResponseSchema, Series: seriesResponseSchema })
    .post(
      "/",
      {
        parse: "application/json",
        body: t.Object({
          title: t.String({ minLength: 1, maxLength: 200 }),
          description: t.Optional(t.String({ maxLength: 5000 })),
          location: t.Optional(t.String({ maxLength: 500 })),
          venue: t.Optional(t.String({ maxLength: 500 })),
          latitude: t.Optional(t.Number({ minimum: -90, maximum: 90 })),
          longitude: t.Optional(t.Number({ minimum: -180, maximum: 180 })),
          category: t.Optional(t.String({ maxLength: 100 })),
          imageUrl: t.Optional(t.String()),
          durationMinutes: t.Optional(t.Number({ minimum: 1, maximum: 60 * 24 * 14 })),
          visibility: visibilityEnum,
          guestListVisibility: guestListVisibilityEnum,
          joinPolicy: joinPolicyEnum,
          allowInterested: t.Optional(t.Boolean()),
          commsChannels: commsChannelsSchema,
          rrule: t.String({ minLength: 1, maxLength: 500 }),
          dtstart: t.String({ format: "date-time" }),
          timezone: t.Optional(t.String({ maxLength: 100 })),
        }),
        response: {
          201: t.Object({ series: t.Ref("Series"), instances: t.Array(t.Ref("Event")) }),
          401: messageResponse,
          422: t.Union([
            errorResponse,
            t.Object({ error: t.String(), reason: rruleInvalidReasonEnum }),
          ]),
          429: errorResponse,
        },
        detail: { operationId: "createSeries", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkWriteRateLimit(seriesCreateLimiter, "series_create", claims.profileId))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          creatorFor(claims).pipe(
            Effect.flatMap((creator) => createSeries(body, creator)),
            Effect.catchTag("ValidationError", (e) =>
              Effect.sync(() => {
                set.status = 422;
                return { error: String(e.cause) } as const;
              }),
            ),
            Effect.catchTag("SeriesRRuleInvalid", (e) =>
              Effect.sync(() => {
                set.status = 422;
                return { error: e.message, reason: e.reason } as const;
              }),
            ),
          ),
        );
        if ("error" in result) return result;
        set.status = 201;
        return {
          series: serializeSeries(result.series),
          instances: result.instances.map(serializeEvent),
        };
      },
    )
    .get(
      "/:id",
      {
        params: t.Object({ id: t.String() }),
        response: {
          200: t.Object({ series: t.Ref("Series") }),
          404: messageResponse,
        },
        detail: { operationId: "getSeries" },
      },
      async ({ params, headers, set }) => {
        const claims = await resolveCaller(headers);
        const viewerId = claims?.profileId ?? null;

        const series = await runtime.runPromise(
          getSeries(params.id).pipe(Effect.catchTag("SeriesNotFound", () => Effect.succeed(null))),
        );
        if (series === null) {
          set.status = 404;
          return { message: "Series not found" } as const;
        }

        if (series.visibility === "private") {
          const instances = await runtime.runPromise(
            listInstances(params.id, { scope: "all", viewerId, limit: 1 }).pipe(
              Effect.catchTag("SeriesNotFound", () => Effect.succeed([])),
            ),
          );
          if (instances.length === 0 && viewerId !== series.createdByProfileId) {
            set.status = 404;
            return { message: "Series not found" } as const;
          }
          if (instances.length > 0) {
            const canSee = await runtime.runPromise(canViewEvent(instances[0]!, viewerId));
            if (!canSee && viewerId !== series.createdByProfileId) {
              set.status = 404;
              return { message: "Series not found" } as const;
            }
          }
        }

        return { series: serializeSeries(series) };
      },
    )
    .get(
      "/:id/instances",
      {
        params: t.Object({ id: t.String() }),
        query: t.Object({
          scope: t.Optional(t.Union([t.Literal("past"), t.Literal("upcoming"), t.Literal("all")])),
          limit: t.Optional(t.String()),
        }),
        response: {
          200: t.Object({ instances: t.Array(t.Ref("Event")) }),
          404: messageResponse,
        },
        detail: { operationId: "listSeriesInstances" },
      },
      async ({ params, query, headers, set }) => {
        const claims = await resolveCaller(headers);
        const result = await runtime.runPromise(
          listInstances(params.id, {
            scope: query.scope ?? "upcoming",
            viewerId: claims?.profileId ?? null,
            limit: query.limit ? Number(query.limit) : undefined,
          }).pipe(Effect.catchTag("SeriesNotFound", () => Effect.succeed(null))),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Series not found" } as const;
        }
        return { instances: result.map(serializeEvent) };
      },
    )
    .patch(
      "/:id",
      {
        parse: "application/json",
        params: t.Object({ id: t.String() }),
        body: t.Object({
          title: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
          description: t.Optional(t.String({ maxLength: 5000 })),
          location: t.Optional(t.String({ maxLength: 500 })),
          venue: t.Optional(t.String({ maxLength: 500 })),
          latitude: t.Optional(t.Number({ minimum: -90, maximum: 90 })),
          longitude: t.Optional(t.Number({ minimum: -180, maximum: 180 })),
          category: t.Optional(t.String({ maxLength: 100 })),
          imageUrl: t.Optional(t.String()),
          durationMinutes: t.Optional(t.Number({ minimum: 1, maximum: 60 * 24 * 14 })),
          visibility: visibilityEnum,
          guestListVisibility: guestListVisibilityEnum,
          joinPolicy: joinPolicyEnum,
          allowInterested: t.Optional(t.Boolean()),
          commsChannels: commsChannelsSchema,
          scope: t.Optional(t.Union([t.Literal("this_and_following"), t.Literal("all_future")])),
          from: t.Optional(t.String()),
        }),
        response: {
          200: t.Object({ series: t.Ref("Series"), updated: t.Number() }),
          401: messageResponse,
          403: messageResponse,
          404: messageResponse,
          422: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "updateSeries", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkWriteRateLimit(seriesUpdateLimiter, "series_update", claims.profileId))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          updateSeries(params.id, body, claims.profileId).pipe(
            Effect.catchTag("SeriesNotFound", () => Effect.succeed(null)),
            Effect.catchTag("NotEventOwner", () =>
              Effect.sync(() => {
                set.status = 403;
                return { message: "Forbidden" } as const;
              }),
            ),
            Effect.catchTag("ValidationError", (e) =>
              Effect.sync(() => {
                set.status = 422;
                return { error: String(e.cause) } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Series not found" } as const;
        }
        if ("error" in result || "message" in result) return result;
        return { series: serializeSeries(result.series), updated: result.updated };
      },
    )
    .delete(
      "/:id",
      {
        params: t.Object({ id: t.String() }),
        response: {
          200: t.Object({ cancelled: t.Number() }),
          401: messageResponse,
          403: messageResponse,
          404: messageResponse,
          429: errorResponse,
        },
        detail: { operationId: "cancelSeries", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkWriteRateLimit(seriesDeleteLimiter, "series_delete", claims.profileId))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          cancelSeries(params.id, claims.profileId).pipe(
            Effect.catchTag("SeriesNotFound", () => Effect.succeed(null)),
            Effect.catchTag("NotEventOwner", () =>
              Effect.sync(() => {
                set.status = 403;
                return { message: "Forbidden" } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Series not found" } as const;
        }
        if ("message" in result) return result;
        return result;
      },
    );
};
