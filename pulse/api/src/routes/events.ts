import type { Event, EventRsvp } from "@pulse/db/schema";
import { DbLive, type Db } from "@pulse/db/service";
import {
  createRateLimiter,
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Elysia, t } from "elysia";

import { validateBbox } from "../lib/bbox";
import { makeCallerResolver } from "../lib/caller";
import { toIso } from "../lib/clock";
import { creatorFor } from "../lib/creator";
import { MAX_PRICE_MAJOR } from "../lib/currency";
import { DEFAULT_VERIFICATION, type OsnTokenVerification } from "../lib/jwks";
import { MAX_EVENT_GUESTS } from "../lib/limits";
import {
  checkWriteRateLimit,
  createDefaultWriteRateLimiter,
  PULSE_IP_LIMITS,
} from "../lib/rate-limit";
import { shareSourceTypeBox, type ShareSource } from "../lib/shareSource";
import {
  metricCalendarIcsGenerated,
  metricEventAccessDenied,
  metricShareExposure,
  metricShareInvoked,
} from "../metrics";
import { buildIcs } from "../services/calendar";
import { listBlasts, parseCommsChannels, sendBlast } from "../services/comms";
import { discoverEvents } from "../services/discovery";
import { canViewAttendees, checkEventVisibility, loadVisibleEvent } from "../services/eventAccess";
import {
  createEvent,
  deleteEvent,
  listEvents,
  listMyCalendarEvents,
  listTodayEvents,
  updateEvent,
} from "../services/events";
import {
  inviteGuests,
  latestRsvps,
  listRsvps,
  rsvpCounts,
  upsertRsvp,
  type RsvpWithProfile,
} from "../services/rsvps";

const visibilityEnum = t.Optional(t.Union([t.Literal("public"), t.Literal("private")]));
const guestListVisibilityEnum = t.Optional(
  t.Union([t.Literal("public"), t.Literal("connections"), t.Literal("private")]),
);
const joinPolicyEnum = t.Optional(t.Union([t.Literal("open"), t.Literal("guest_list")]));
const commsChannelsSchema = t.Optional(
  t.Array(t.Union([t.Literal("sms"), t.Literal("email")]), { minItems: 1, maxItems: 2 }),
);
const priceAmountSchema = t.Optional(
  t.Nullable(t.Number({ minimum: 0, maximum: MAX_PRICE_MAJOR })),
);
const priceCurrencySchema = t.Optional(
  t.Nullable(
    t.Union([
      t.Literal("USD"),
      t.Literal("EUR"),
      t.Literal("GBP"),
      t.Literal("CAD"),
      t.Literal("AUD"),
      t.Literal("JPY"),
    ]),
  ),
);
const rsvpStatusEnum = t.Union([t.Literal("going"), t.Literal("maybe"), t.Literal("not_going")]);
const rsvpFilterStatusEnum = t.Union([
  t.Literal("going"),
  t.Literal("maybe"),
  t.Literal("not_going"),
  t.Literal("invited"),
]);

const serializeRsvp = (row: RsvpWithProfile, isOrganiser: boolean) => ({
  id: row.id,
  eventId: row.eventId,
  profileId: row.profileId,
  status: row.status,
  invitedByProfileId: isOrganiser ? row.invitedByProfileId : null,
  isCloseFriend: row.isCloseFriend,
  createdAt: toIso(row.createdAt),
  profile: row.profile
    ? {
        id: row.profile.id,
        handle: row.profile.handle,
        displayName: row.profile.displayName,
        avatarUrl: row.profile.avatarUrl,
      }
    : null,
});

const statusEnum = t.Optional(
  t.Union([
    t.Literal("upcoming"),
    t.Literal("ongoing"),
    t.Literal("maybe_finished"),
    t.Literal("finished"),
    t.Literal("cancelled"),
  ]),
);

/**
 * Converts a raw `events` row into its wire shape. Elysia's `response:` schema
 * checks the value before serialisation, so `t.String({ format: "date-time" })`
 * needs text here, not the `Instant` the column reads as.
 * `cancelledAt`/`hardDeleteAt` are plain unix-second integers, not
 * `instant` columns, so they pass through unchanged.
 */
export const serializeEvent = (e: Event) => ({
  ...e,
  startTime: toIso(e.startTime),
  endTime: e.endTime ? toIso(e.endTime) : null,
  createdAt: toIso(e.createdAt),
  updatedAt: toIso(e.updatedAt),
});

const messageResponse = t.Object({ message: t.String() });
const errorResponse = t.Object({ error: t.String() });

export const eventResponseSchema = t.Object({
  id: t.String(),
  title: t.String(),
  description: t.Nullable(t.String()),
  location: t.Nullable(t.String()),
  venue: t.Nullable(t.String()),
  venueId: t.Nullable(t.String()),
  latitude: t.Nullable(t.Number()),
  longitude: t.Nullable(t.Number()),
  category: t.Nullable(t.String()),
  startTime: t.String({ format: "date-time" }),
  endTime: t.Nullable(t.String({ format: "date-time" })),
  status: t.Union([
    t.Literal("upcoming"),
    t.Literal("ongoing"),
    t.Literal("maybe_finished"),
    t.Literal("finished"),
    t.Literal("cancelled"),
  ]),
  imageUrl: t.Nullable(t.String()),
  priceAmount: t.Nullable(t.Number()),
  priceCurrency: t.Nullable(t.String()),
  visibility: t.Union([t.Literal("public"), t.Literal("private")]),
  guestListVisibility: t.Union([
    t.Literal("public"),
    t.Literal("connections"),
    t.Literal("private"),
  ]),
  joinPolicy: t.Union([t.Literal("open"), t.Literal("guest_list")]),
  allowInterested: t.Boolean(),
  commsChannels: t.String(),
  chatId: t.Nullable(t.String()),
  seriesId: t.Nullable(t.String()),
  instanceOverride: t.Boolean(),
  createdByProfileId: t.String(),
  createdByName: t.Nullable(t.String()),
  createdByAvatar: t.Nullable(t.String()),
  cancelledAt: t.Nullable(t.Number()),
  hardDeleteAt: t.Nullable(t.Number()),
  cancellationReason: t.Nullable(
    t.Union([t.Literal("host_left"), t.Literal("organiser"), t.Literal("admin")]),
  ),
  createdAt: t.String({ format: "date-time" }),
  updatedAt: t.String({ format: "date-time" }),
});

const calendarEntryResponseSchema = t.Object({
  event: t.Ref("Event"),
  myStatus: t.Union([t.Literal("going"), t.Literal("maybe"), t.Null()]),
  isHost: t.Boolean(),
});

const rsvpResponseSchema = t.Object({
  id: t.String(),
  eventId: t.String(),
  profileId: t.String(),
  status: t.Union([
    t.Literal("going"),
    t.Literal("maybe"),
    t.Literal("not_going"),
    t.Literal("invited"),
  ]),
  invitedByProfileId: t.Nullable(t.String()),
  isCloseFriend: t.Boolean(),
  createdAt: t.String({ format: "date-time" }),
  profile: t.Nullable(
    t.Object({
      id: t.String(),
      handle: t.String(),
      displayName: t.Nullable(t.String()),
      avatarUrl: t.Nullable(t.String()),
    }),
  ),
});

const rsvpCountsResponseSchema = t.Object({
  going: t.Number(),
  maybe: t.Number(),
  not_going: t.Number(),
  invited: t.Number(),
});

const serializeRawRsvp = (row: EventRsvp) => ({
  ...row,
  createdAt: toIso(row.createdAt),
  shareSourceFirstSeenAt: row.shareSourceFirstSeenAt ? toIso(row.shareSourceFirstSeenAt) : null,
  shareSourceLastSeenAt: row.shareSourceLastSeenAt ? toIso(row.shareSourceLastSeenAt) : null,
});

const rawRsvpResponseSchema = t.Object({
  id: t.String(),
  eventId: t.String(),
  profileId: t.String(),
  status: t.Union([
    t.Literal("going"),
    t.Literal("maybe"),
    t.Literal("not_going"),
    t.Literal("invited"),
  ]),
  invitedByProfileId: t.Nullable(t.String()),
  shareSourceFirst: t.Nullable(t.String()),
  shareSourceFirstSeenAt: t.Nullable(t.String({ format: "date-time" })),
  shareSourceLast: t.Nullable(t.String()),
  shareSourceLastSeenAt: t.Nullable(t.String({ format: "date-time" })),
  createdAt: t.String({ format: "date-time" }),
});

const discoveryCurrencyEnum = t.Optional(
  t.Union([
    t.Literal("USD"),
    t.Literal("EUR"),
    t.Literal("GBP"),
    t.Literal("CAD"),
    t.Literal("AUD"),
    t.Literal("JPY"),
  ]),
);

export function createDefaultDiscoveryRateLimiter(): RateLimiterBackend {
  return createRateLimiter(PULSE_IP_LIMITS.discovery);
}

export function createDefaultShareRateLimiter(): RateLimiterBackend {
  return createRateLimiter(PULSE_IP_LIMITS.share);
}

export function createDefaultExposureRateLimiter(): RateLimiterBackend {
  return createRateLimiter(PULSE_IP_LIMITS.exposure);
}

export const createEventsRoutes = (
  dbLayer: Layer.Layer<Db> = DbLive,
  verification: OsnTokenVerification = DEFAULT_VERIFICATION,
  _testKey?: CryptoKey,
  discoveryRateLimiter: RateLimiterBackend = createDefaultDiscoveryRateLimiter(),
  shareRateLimiter: RateLimiterBackend = createDefaultShareRateLimiter(),
  exposureRateLimiter: RateLimiterBackend = createDefaultExposureRateLimiter(),
  writeRateLimiters: {
    eventCreate?: RateLimiterBackend;
    eventUpdate?: RateLimiterBackend;
    eventDelete?: RateLimiterBackend;
    rsvpUpsert?: RateLimiterBackend;
    eventInvite?: RateLimiterBackend;
    commsBlast?: RateLimiterBackend;
  } = {},
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = {},
  secureCookies: boolean = false,
) => {
  const runtime = ManagedRuntime.make(dbLayer);
  const resolveCaller = makeCallerResolver({
    runtime,
    verification,
    testKey: _testKey,
    secureCookies,
  });
  const eventCreateLimiter =
    writeRateLimiters.eventCreate ?? createDefaultWriteRateLimiter("event_create");
  const eventUpdateLimiter =
    writeRateLimiters.eventUpdate ?? createDefaultWriteRateLimiter("event_update");
  const eventDeleteLimiter =
    writeRateLimiters.eventDelete ?? createDefaultWriteRateLimiter("event_delete");
  const rsvpUpsertLimiter =
    writeRateLimiters.rsvpUpsert ?? createDefaultWriteRateLimiter("rsvp_upsert");
  const eventInviteLimiter =
    writeRateLimiters.eventInvite ?? createDefaultWriteRateLimiter("event_invite");
  const commsBlastLimiter =
    writeRateLimiters.commsBlast ?? createDefaultWriteRateLimiter("comms_blast");

  const resolveIp = (
    headers: Record<string, string | undefined>,
    server: { requestIP?: (req: Request) => { address?: string } | null } | null,
    request: Request,
  ): string =>
    getClientIp(headers, {
      ...clientIpConfig,
      socketIp: server?.requestIP?.(request)?.address ?? null,
    });

  const checkPerIpLimit = async (ip: string, limiter: RateLimiterBackend): Promise<boolean> => {
    if (isUnresolvedIp(ip)) return false;
    try {
      return await limiter.check(ip);
    } catch {
      return false;
    }
  };

  return new Elysia({ prefix: "/events" })
    .model({ Event: eventResponseSchema, Rsvp: rsvpResponseSchema })
    .get(
      "/",
      {
        query: t.Object({
          status: statusEnum,
          category: t.Optional(t.String()),
          limit: t.Optional(t.String()),
          minLat: t.Optional(t.Numeric()),
          maxLat: t.Optional(t.Numeric()),
          minLng: t.Optional(t.Numeric()),
          maxLng: t.Optional(t.Numeric()),
        }),
        response: {
          200: t.Object({ events: t.Array(t.Ref("Event")) }),
          400: errorResponse,
        },
        detail: { operationId: "listEvents" },
      },
      async ({ query, headers, set }) => {
        const validation = validateBbox(query);
        if (!validation.ok) {
          set.status = 400;
          return { error: validation.error };
        }
        const claims = await resolveCaller(headers);
        const result = await runtime.runPromise(
          listEvents({ ...query, ...validation.bbox, viewerId: claims?.profileId ?? null }),
        );
        return { events: result.map(serializeEvent) };
      },
    )
    .get(
      "/today",
      {
        response: { 200: t.Object({ events: t.Array(t.Ref("Event")) }) },
        detail: { operationId: "listTodayEvents" },
      },
      async ({ headers }) => {
        const claims = await resolveCaller(headers);
        const result = await runtime.runPromise(listTodayEvents(claims?.profileId ?? null));
        return { events: result.map(serializeEvent) };
      },
    )
    .get(
      "/calendar",
      {
        query: t.Object({ limit: t.Optional(t.String()) }),
        response: {
          200: t.Object({ entries: t.Array(calendarEntryResponseSchema) }),
          401: messageResponse,
          500: errorResponse,
        },
        detail: { operationId: "listMyCalendarEvents", security: [{ bearerAuth: [] }] },
      },
      async ({ query, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        const parsedLimit = query.limit != null ? Number(query.limit) : NaN;
        const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(1, parsedLimit), 100) : 50;
        const result = await runtime.runPromise(
          listMyCalendarEvents(claims.profileId, { limit }).pipe(
            Effect.catch((cause) =>
              Effect.logError("pulse.calendar.list_failed", { cause }).pipe(Effect.as(null)),
            ),
          ),
        );
        if (result === null) {
          set.status = 500;
          return { error: "Failed to load calendar" } as const;
        }
        return {
          entries: result.map((entry) => ({ ...entry, event: serializeEvent(entry.event) })),
        };
      },
    )
    .get(
      "/discover",
      {
        query: t.Object({
          category: t.Optional(t.String({ maxLength: 100 })),
          from: t.Optional(t.String({ format: "date-time" })),
          to: t.Optional(t.String({ format: "date-time" })),
          lat: t.Optional(t.Numeric({ minimum: -90, maximum: 90 })),
          lng: t.Optional(t.Numeric({ minimum: -180, maximum: 180 })),
          radiusKm: t.Optional(t.Numeric({ minimum: 0.1, maximum: 500 })),
          friendsOnly: t.Optional(t.BooleanString()),
          currency: discoveryCurrencyEnum,
          priceMin: t.Optional(t.Numeric({ minimum: 0, maximum: MAX_PRICE_MAJOR })),
          priceMax: t.Optional(t.Numeric({ minimum: 0, maximum: MAX_PRICE_MAJOR })),
          cursorStartTime: t.Optional(t.String({ format: "date-time" })),
          cursorId: t.Optional(t.String()),
          limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50 })),
        }),
        response: {
          200: t.Object({
            events: t.Array(t.Ref("Event")),
            nextCursor: t.Nullable(
              t.Object({ startTime: t.String({ format: "date-time" }), id: t.String() }),
            ),
            series: t.Record(t.String(), t.Object({ id: t.String(), title: t.String() })),
          }),
          401: messageResponse,
          422: errorResponse,
          429: errorResponse,
          500: errorResponse,
          502: errorResponse,
        },
        detail: { operationId: "discoverEvents" },
      },
      async ({ query, headers, set, server, request }) => {
        const ip = resolveIp(headers, server, request);
        if (!(await checkPerIpLimit(ip, discoveryRateLimiter))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const claims = await resolveCaller(headers);
        const viewerId = claims?.profileId ?? null;
        if (query.friendsOnly === true && viewerId == null) {
          set.status = 401;
          return { message: "Authentication required for friendsOnly" } as const;
        }
        const result = await runtime.runPromise(
          discoverEvents(query, viewerId).pipe(
            Effect.catchTag("DiscoveryValidationError", (e) =>
              Effect.sync(() => {
                set.status = 422;
                return { error: String(e.cause) } as const;
              }),
            ),
            Effect.catchTag("GraphBridgeError", () =>
              Effect.sync(() => {
                set.status = 502;
                return { error: "Failed to resolve social graph" } as const;
              }),
            ),
            Effect.catchTag("DiscoveryError", () =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Discovery failed" } as const;
              }),
            ),
            Effect.catchTag("DatabaseError", () =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Discovery failed" } as const;
              }),
            ),
          ),
        );
        if ("error" in result) return result;
        return {
          events: result.events.map(serializeEvent),
          nextCursor: result.nextCursor,
          series: result.series,
        };
      },
    )
    .get(
      "/:id",
      {
        params: t.Object({
          id: t.String(),
        }),
        response: {
          200: t.Object({ event: t.Ref("Event") }),
          404: messageResponse,
        },
        detail: { operationId: "getEventById" },
      },
      async ({ params, headers, set }) => {
        const claims = await resolveCaller(headers);
        const result = await runtime.runPromise(
          loadVisibleEvent(params.id, claims?.profileId ?? null),
        );
        if (result === null) {
          metricEventAccessDenied(
            "get",
            claims?.profileId == null ? "private_anonymous" : "private_no_rsvp",
          );
          set.status = 404;
          return { message: "Event not found" };
        }
        return { event: serializeEvent(result) };
      },
    )
    .post(
      "/",
      {
        parse: "application/json",
        body: t.Object({
          title: t.String(),
          description: t.Optional(t.String()),
          location: t.Optional(t.String()),
          venue: t.Optional(t.String()),
          latitude: t.Optional(t.Number({ minimum: -90, maximum: 90 })),
          longitude: t.Optional(t.Number({ minimum: -180, maximum: 180 })),
          category: t.Optional(t.String()),
          startTime: t.String({ format: "date-time" }),
          endTime: t.Optional(t.String({ format: "date-time" })),
          status: statusEnum,
          imageUrl: t.Optional(t.String()),
          visibility: visibilityEnum,
          guestListVisibility: guestListVisibilityEnum,
          joinPolicy: joinPolicyEnum,
          allowInterested: t.Optional(t.Boolean()),
          commsChannels: commsChannelsSchema,
          priceAmount: priceAmountSchema,
          priceCurrency: priceCurrencySchema,
        }),
        response: {
          201: t.Object({ event: t.Ref("Event") }),
          401: messageResponse,
          422: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "createEvent", security: [{ bearerAuth: [] }] },
      },
      async ({ body, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkWriteRateLimit(eventCreateLimiter, "event_create", claims.profileId))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          creatorFor(claims).pipe(
            Effect.flatMap((creator) => createEvent(body, creator)),
            Effect.catchTag("ValidationError", (e) =>
              Effect.sync(() => {
                set.status = 422;
                return { error: String(e.cause) } as const;
              }),
            ),
          ),
        );
        if ("error" in result) return result;
        set.status = 201;
        return { event: serializeEvent(result) };
      },
    )
    .patch(
      "/:id",
      {
        parse: "application/json",
        params: t.Object({ id: t.String() }),
        body: t.Object({
          title: t.Optional(t.String()),
          description: t.Optional(t.String()),
          location: t.Optional(t.String()),
          venue: t.Optional(t.String()),
          latitude: t.Optional(t.Number({ minimum: -90, maximum: 90 })),
          longitude: t.Optional(t.Number({ minimum: -180, maximum: 180 })),
          category: t.Optional(t.String()),
          startTime: t.Optional(t.String({ format: "date-time" })),
          endTime: t.Optional(t.String({ format: "date-time" })),
          status: statusEnum,
          imageUrl: t.Optional(t.String()),
          visibility: visibilityEnum,
          guestListVisibility: guestListVisibilityEnum,
          joinPolicy: joinPolicyEnum,
          allowInterested: t.Optional(t.Boolean()),
          commsChannels: commsChannelsSchema,
          priceAmount: priceAmountSchema,
          priceCurrency: priceCurrencySchema,
        }),
        response: {
          200: t.Object({ event: t.Ref("Event") }),
          401: messageResponse,
          403: messageResponse,
          404: messageResponse,
          422: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "updateEvent", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        const profileId = claims.profileId;
        if (!(await checkWriteRateLimit(eventUpdateLimiter, "event_update", profileId))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          updateEvent(params.id, body, profileId).pipe(
            Effect.catchTag("EventNotFound", () => Effect.succeed(null)),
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
          return { message: "Event not found" };
        }
        if ("error" in result) return result;
        if ("message" in result) return result;
        return { event: serializeEvent(result) };
      },
    )
    .delete(
      "/:id",
      {
        params: t.Object({ id: t.String() }),
        response: {
          204: t.Void(),
          401: messageResponse,
          403: messageResponse,
          404: messageResponse,
          422: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "deleteEvent", security: [{ bearerAuth: [] }] },
      },
      async ({ params, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        const profileId = claims.profileId;
        if (!(await checkWriteRateLimit(eventDeleteLimiter, "event_delete", profileId))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          deleteEvent(params.id, profileId).pipe(
            Effect.catchTag("EventNotFound", () => Effect.succeed(null)),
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
          return { message: "Event not found" };
        }
        if (result != null) return result;
        set.status = 204;
        return;
      },
    )
    .get(
      "/:id/rsvps",
      {
        params: t.Object({ id: t.String() }),
        query: t.Object({
          status: t.Optional(rsvpFilterStatusEnum),
          limit: t.Optional(t.String()),
        }),
        response: {
          200: t.Object({
            rsvps: t.Array(t.Ref("Rsvp")),
            canViewAttendees: t.Boolean(),
          }),
          404: messageResponse,
          500: errorResponse,
        },
        detail: { operationId: "listEventRsvps" },
      },
      async ({ params, query, headers, set }) => {
        const claims = await resolveCaller(headers);
        const viewerId = claims?.profileId ?? null;
        const event = await runtime.runPromise(loadVisibleEvent(params.id, viewerId));
        if (event === null) {
          metricEventAccessDenied(
            "rsvps",
            viewerId == null ? "private_anonymous" : "private_no_rsvp",
          );
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        const isOrganiser = viewerId != null && viewerId === event.createdByProfileId;
        const result = await runtime.runPromise(
          listRsvps(params.id, viewerId, {
            status: query.status,
            limit: query.limit ? Number(query.limit) : undefined,
            event,
          }).pipe(
            Effect.catchTag("EventNotFound", () => Effect.succeed(null)),
            Effect.catch(() =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Failed to list RSVPs" } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        if (
          result != null &&
          !Array.isArray(result) &&
          typeof result === "object" &&
          "error" in result
        ) {
          return result;
        }
        return {
          rsvps: (result as RsvpWithProfile[]).map((row) => serializeRsvp(row, isOrganiser)),
          canViewAttendees: canViewAttendees(event, viewerId),
        };
      },
    )
    .get(
      "/:id/rsvps/counts",
      {
        params: t.Object({ id: t.String() }),
        response: {
          200: t.Object({ counts: rsvpCountsResponseSchema }),
          404: messageResponse,
        },
        detail: { operationId: "getEventRsvpCounts" },
      },
      async ({ params, headers, set }) => {
        const claims = await resolveCaller(headers);
        const event = await runtime.runPromise(
          loadVisibleEvent(params.id, claims?.profileId ?? null),
        );
        if (event === null) {
          metricEventAccessDenied(
            "rsvps_counts",
            claims?.profileId == null ? "private_anonymous" : "private_no_rsvp",
          );
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        const result = await runtime.runPromise(
          rsvpCounts(params.id, event).pipe(
            Effect.catchTag("EventNotFound", () => Effect.succeed(null)),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        return { counts: result };
      },
    )
    .get(
      "/:id/rsvps/latest",
      {
        params: t.Object({ id: t.String() }),
        query: t.Object({ limit: t.Optional(t.String()) }),
        response: {
          200: t.Object({
            rsvps: t.Array(t.Ref("Rsvp")),
            canViewAttendees: t.Boolean(),
          }),
          404: messageResponse,
          500: errorResponse,
        },
        detail: { operationId: "listLatestEventRsvps" },
      },
      async ({ params, query, headers, set }) => {
        const claims = await resolveCaller(headers);
        const viewerId = claims?.profileId ?? null;
        const event = await runtime.runPromise(loadVisibleEvent(params.id, viewerId));
        if (event === null) {
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        const isOrganiser = viewerId != null && viewerId === event.createdByProfileId;
        const limit = query.limit ? Math.min(Math.max(1, Number(query.limit)), 20) : 5;
        const result = await runtime.runPromise(
          latestRsvps(params.id, viewerId, limit, event).pipe(
            Effect.catchTag("EventNotFound", () => Effect.succeed(null)),
            Effect.catch(() =>
              Effect.sync(() => {
                set.status = 500;
                return { error: "Failed to list RSVPs" } as const;
              }),
            ),
          ),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        if (
          result != null &&
          !Array.isArray(result) &&
          typeof result === "object" &&
          "error" in result
        ) {
          return result;
        }
        return {
          rsvps: (result as RsvpWithProfile[]).map((row) => serializeRsvp(row, isOrganiser)),
          canViewAttendees: canViewAttendees(event, viewerId),
        };
      },
    )
    .post(
      "/:id/rsvps",
      {
        parse: "application/json",
        params: t.Object({ id: t.String() }),
        body: t.Object({
          status: rsvpStatusEnum,
          shareSource: t.Optional(shareSourceTypeBox),
        }),
        response: {
          200: t.Object({ rsvp: rawRsvpResponseSchema }),
          401: messageResponse,
          403: messageResponse,
          404: messageResponse,
          422: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "rsvpToEvent", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkWriteRateLimit(rsvpUpsertLimiter, "rsvp_upsert", claims.profileId))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          upsertRsvp(params.id, claims.profileId, body).pipe(
            Effect.catchTag("EventNotFound", () => Effect.succeed(null)),
            Effect.catchTag("NotInvited", () =>
              Effect.sync(() => {
                set.status = 403;
                return { message: "Invitation required" } as const;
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
          return { message: "Event not found" } as const;
        }
        if ("message" in result || "error" in result) return result;
        return { rsvp: serializeRawRsvp(result) };
      },
    )
    .post(
      "/:id/share",
      {
        parse: "application/json",
        params: t.Object({ id: t.String() }),
        body: t.Object({ source: shareSourceTypeBox }),
        response: {
          204: t.Void(),
          404: messageResponse,
          429: errorResponse,
        },
        detail: { operationId: "recordEventShare" },
      },
      async ({ params, body, headers, set, server, request }) => {
        const ip = resolveIp(headers, server, request);
        if (!(await checkPerIpLimit(ip, shareRateLimiter))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const claims = await resolveCaller(headers);
        const meta = await runtime.runPromise(
          checkEventVisibility(params.id, claims?.profileId ?? null),
        );
        if (meta === null) {
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        metricShareInvoked(body.source as ShareSource, "event_detail");
        set.status = 204;
        return;
      },
    )
    .post(
      "/:id/exposure",
      {
        parse: "application/json",
        params: t.Object({ id: t.String() }),
        body: t.Object({ source: shareSourceTypeBox }),
        response: {
          204: t.Void(),
          404: messageResponse,
          429: errorResponse,
        },
        detail: { operationId: "recordEventExposure" },
      },
      async ({ params, body, headers, set, server, request }) => {
        const ip = resolveIp(headers, server, request);
        if (!(await checkPerIpLimit(ip, exposureRateLimiter))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const claims = await resolveCaller(headers);
        const meta = await runtime.runPromise(
          checkEventVisibility(params.id, claims?.profileId ?? null),
        );
        if (meta === null) {
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        if (claims?.profileId && claims.profileId === meta.createdByProfileId) {
          set.status = 204;
          return;
        }
        metricShareExposure(body.source as ShareSource, "event_detail");
        set.status = 204;
        return;
      },
    )
    .post(
      "/:id/invite",
      {
        parse: "application/json",
        params: t.Object({ id: t.String() }),
        body: t.Object({
          profileIds: t.Array(t.String(), { minItems: 1, maxItems: MAX_EVENT_GUESTS }),
        }),
        response: {
          200: t.Object({ invited: t.Number() }),
          401: messageResponse,
          403: messageResponse,
          404: messageResponse,
          422: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "inviteEventGuests", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkWriteRateLimit(eventInviteLimiter, "event_invite", claims.profileId))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          inviteGuests(params.id, claims.profileId, body).pipe(
            Effect.catchTag("EventNotFound", () => Effect.succeed(null)),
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
          return { message: "Event not found" } as const;
        }
        return result;
      },
    )
    .get(
      "/:id/ics",
      {
        params: t.Object({ id: t.String() }),
        detail: {
          operationId: "getEventIcs",
          responses: {
            "200": {
              description: "iCalendar event file",
              content: {
                "text/calendar": {
                  schema: { type: "string" },
                },
              },
            },
            "304": {
              description: "Not modified — client's cached copy is current",
            },
            "404": {
              description: "Event not found",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { message: { type: "string" } },
                    required: ["message"],
                  },
                },
              },
            },
          },
        },
      },
      async ({ params, headers, set }) => {
        const claims = await resolveCaller(headers);
        const event = await runtime.runPromise(
          loadVisibleEvent(params.id, claims?.profileId ?? null),
        );
        if (event === null) {
          metricEventAccessDenied(
            "ics",
            claims?.profileId == null ? "private_anonymous" : "private_no_rsvp",
          );
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        const etag = `W/"${event.id}-${event.updatedAt.epochMilliseconds}"`;
        set.headers["cache-control"] = "private, no-cache";
        set.headers["etag"] = etag;
        const ifNoneMatch = headers["if-none-match"];
        if (
          ifNoneMatch &&
          (ifNoneMatch.trim() === "*" ||
            ifNoneMatch
              .split(",")
              .map((v) => v.trim())
              .includes(etag))
        ) {
          set.status = 304;
          return null;
        }
        const ics = buildIcs(event);
        metricCalendarIcsGenerated("ok");
        set.headers["content-type"] = "text/calendar; charset=utf-8";
        set.headers["content-disposition"] = `attachment; filename="${event.id}.ics"`;
        return ics;
      },
    )
    .get(
      "/:id/comms",
      {
        params: t.Object({ id: t.String() }),
        response: {
          200: t.Object({
            channels: t.Array(t.Union([t.Literal("sms"), t.Literal("email")])),
            blasts: t.Array(
              t.Object({
                id: t.String(),
                channel: t.Union([t.Literal("sms"), t.Literal("email")]),
                body: t.String(),
                sentByProfileId: t.String(),
                sentAt: t.Nullable(t.String({ format: "date-time" })),
                createdAt: t.String({ format: "date-time" }),
              }),
            ),
          }),
          404: messageResponse,
        },
        detail: { operationId: "getEventComms" },
      },
      async ({ params, headers, set }) => {
        const claims = await resolveCaller(headers);
        const event = await runtime.runPromise(
          loadVisibleEvent(params.id, claims?.profileId ?? null),
        );
        if (event === null) {
          metricEventAccessDenied(
            "comms",
            claims?.profileId == null ? "private_anonymous" : "private_no_rsvp",
          );
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        const blasts = await runtime.runPromise(
          listBlasts(params.id, { event }).pipe(
            Effect.catchTag("EventNotFound", () => Effect.succeed([])),
          ),
        );
        return {
          channels: parseCommsChannels(event.commsChannels),
          blasts: blasts.map((b) => ({
            id: b.id,
            channel: b.channel,
            body: b.body,
            sentByProfileId: b.sentByProfileId,
            sentAt: b.sentAt ? toIso(b.sentAt) : null,
            createdAt: toIso(b.createdAt),
          })),
        };
      },
    )
    .post(
      "/:id/comms/blasts",
      {
        parse: "application/json",
        params: t.Object({ id: t.String() }),
        body: t.Object({
          channels: t.Array(t.Union([t.Literal("sms"), t.Literal("email")]), {
            minItems: 1,
            maxItems: 2,
          }),
          body: t.String({ minLength: 1, maxLength: 1600 }),
        }),
        response: {
          201: t.Object({
            blasts: t.Array(
              t.Object({
                id: t.String(),
                channel: t.Union([t.Literal("sms"), t.Literal("email")]),
                body: t.String(),
                sentAt: t.Nullable(t.String({ format: "date-time" })),
              }),
            ),
          }),
          401: messageResponse,
          403: messageResponse,
          404: messageResponse,
          422: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "sendEventCommsBlast", security: [{ bearerAuth: [] }] },
      },
      async ({ params, body, headers, set }) => {
        const claims = await resolveCaller(headers);
        if (!claims) {
          set.status = 401;
          return { message: "Unauthorized" } as const;
        }
        if (!(await checkWriteRateLimit(commsBlastLimiter, "comms_blast", claims.profileId))) {
          set.status = 429;
          return { error: "Too many requests" } as const;
        }
        const result = await runtime.runPromise(
          sendBlast(params.id, claims.profileId, body).pipe(
            Effect.catchTag("EventNotFound", () => Effect.succeed(null)),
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
          return { message: "Event not found" } as const;
        }
        if ("message" in result || "error" in result) return result;
        set.status = 201;
        return {
          blasts: result.blasts.map((b) => ({
            id: b.id,
            channel: b.channel,
            body: b.body,
            sentAt: b.sentAt ? toIso(b.sentAt) : null,
          })),
        };
      },
    );
};
