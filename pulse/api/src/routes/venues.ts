import type { Event, EventLineupSlot, Venue } from "@pulse/db/schema";
import { DbLive, type Db } from "@pulse/db/service";
import { createRateLimiter, getClientIp, type RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Layer, ManagedRuntime } from "effect";
import { Elysia, t } from "elysia";

import { validateBbox } from "../lib/bbox";
import type { OsnTokenVerification } from "../lib/jwks";
import { metricEventAccessDenied } from "../metrics";
import { loadVisibleEvent } from "../services/eventAccess";
import { getVenue, listAllVenues, listEventLineup, listVenueEvents } from "../services/venues";

const VENUES_RATE_LIMIT_MAX = 60;
const VENUES_RATE_LIMIT_WINDOW_MS = 60_000;

export function createDefaultVenuesRateLimiter(): RateLimiterBackend {
  return createRateLimiter({
    maxRequests: VENUES_RATE_LIMIT_MAX,
    windowMs: VENUES_RATE_LIMIT_WINDOW_MS,
  });
}

const toPublicVenueEvent = (e: Event) => ({
  id: e.id,
  title: e.title,
  description: e.description,
  startTime: e.startTime.toISOString(),
  endTime: e.endTime ? e.endTime.toISOString() : null,
  status: e.status,
  imageUrl: e.imageUrl,
  category: e.category,
  priceAmount: e.priceAmount,
  priceCurrency: e.priceCurrency,
  venueId: e.venueId,
  createdByName: e.createdByName,
});

const publicVenueEventSchema = t.Object({
  id: t.String(),
  title: t.String(),
  description: t.Nullable(t.String()),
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
  category: t.Nullable(t.String()),
  priceAmount: t.Nullable(t.Number()),
  priceCurrency: t.Nullable(t.String()),
  venueId: t.Nullable(t.String()),
  createdByName: t.Nullable(t.String()),
});

const serializeVenue = (v: Venue) => ({
  ...v,
  createdAt: v.createdAt.toISOString(),
  updatedAt: v.updatedAt.toISOString(),
});

const venueSchema = t.Object({
  id: t.String(),
  orgHandle: t.String(),
  handle: t.String(),
  name: t.String(),
  kind: t.String(),
  description: t.Nullable(t.String()),
  address: t.Nullable(t.String()),
  city: t.Nullable(t.String()),
  country: t.Nullable(t.String()),
  latitude: t.Nullable(t.Number()),
  longitude: t.Nullable(t.Number()),
  capacity: t.Nullable(t.Number()),
  hours: t.Nullable(t.String()),
  heroImageUrl: t.Nullable(t.String()),
  websiteUrl: t.Nullable(t.String()),
  instagramHandle: t.Nullable(t.String()),
  timezone: t.String(),
  createdAt: t.String({ format: "date-time" }),
  updatedAt: t.String({ format: "date-time" }),
});

const serializeLineupSlot = (s: EventLineupSlot) => ({
  ...s,
  slotStart: s.slotStart.toISOString(),
  slotEnd: s.slotEnd.toISOString(),
  createdAt: s.createdAt.toISOString(),
});

const lineupSlotSchema = t.Object({
  id: t.String(),
  eventId: t.String(),
  artistName: t.String(),
  role: t.Union([
    t.Literal("headliner"),
    t.Literal("support"),
    t.Literal("resident"),
    t.Literal("opener"),
    t.Literal("guest"),
  ]),
  slotStart: t.String({ format: "date-time" }),
  slotEnd: t.String({ format: "date-time" }),
  orderIndex: t.Number(),
  createdAt: t.String({ format: "date-time" }),
});

const venuePinSchema = t.Object({
  id: t.String(),
  orgHandle: t.String(),
  handle: t.String(),
  name: t.String(),
  kind: t.String(),
  capacity: t.Nullable(t.Number()),
  latitude: t.Nullable(t.Number()),
  longitude: t.Nullable(t.Number()),
});

const bboxQuery = t.Object({
  minLat: t.Optional(t.Numeric()),
  maxLat: t.Optional(t.Numeric()),
  minLng: t.Optional(t.Numeric()),
  maxLng: t.Optional(t.Numeric()),
  limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
});

const errorResponse = t.Object({ error: t.String() });
const messageResponse = t.Object({ message: t.String() });

/**
 * Venue surface routes.
 *
 * `GET /venues/:orgHandle/:venueHandle` — venue metadata (public).
 * `GET /venues/:orgHandle/:venueHandle/events` — programme list.
 * `GET /venues/:orgHandle/:venueHandle/events/:eventId/lineup` —
 *   programmed lineup for one of this venue's events.
 *
 * Sub-routing the lineup under the venue (rather than `/events/:id/lineup`)
 * keeps the venue page on a single origin; the lineup handler enforces
 * that the event actually belongs to the venue in the URL and is
 * publicly visible — see `[[event-access]]`.
 */
export const createVenuesRoutes = (
  dbLayer: Layer.Layer<Db> = DbLive,
  _verification?: OsnTokenVerification,
  _testKey?: CryptoKey,
  venuesRateLimiter: RateLimiterBackend = createDefaultVenuesRateLimiter(),
) => {
  const runtime = ManagedRuntime.make(dbLayer);
  return new Elysia({ prefix: "/venues" })
    .model({ Venue: venueSchema, VenuePin: venuePinSchema })
    .onBeforeHandle(async ({ headers, set }) => {
      const ip = getClientIp(headers);
      let allowed: boolean;
      try {
        allowed = await venuesRateLimiter.check(ip);
      } catch {
        allowed = false;
      }
      if (!allowed) {
        set.status = 429;
        return { error: "Too many requests" } as const;
      }
    })
    .get(
      "/",
      async ({ query, set }) => {
        const validation = validateBbox(query);
        if (!validation.ok) {
          set.status = 400;
          return { error: validation.error };
        }
        const rows = await runtime.runPromise(
          listAllVenues({ ...validation.bbox, limit: query.limit }),
        );
        return { venues: rows };
      },
      {
        query: bboxQuery,
        response: {
          200: t.Object({ venues: t.Array(t.Ref("VenuePin")) }),
          400: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "listVenues" },
      },
    )
    .get(
      "/:orgHandle/:venueHandle",
      async ({ params, set }) => {
        const venue = await runtime.runPromise(
          getVenue(params.orgHandle, params.venueHandle, { recordMetric: true }).pipe(
            Effect.catchTag("VenueNotFound", () => Effect.succeed(null)),
          ),
        );
        if (venue === null) {
          set.status = 404;
          return { message: "Venue not found" } as const;
        }
        return { venue: serializeVenue(venue) };
      },
      {
        params: t.Object({ orgHandle: t.String(), venueHandle: t.String() }),
        response: {
          200: t.Object({ venue: t.Ref("Venue") }),
          404: messageResponse,
          429: errorResponse,
        },
        detail: { operationId: "getVenue" },
      },
    )
    .get(
      "/:orgHandle/:venueHandle/events",
      async ({ params, query, set }) => {
        const result = await runtime.runPromise(
          listVenueEvents(params.orgHandle, params.venueHandle, {
            scope: query.scope ?? "upcoming",
            limit: query.limit,
          }).pipe(Effect.catchTag("VenueNotFound", () => Effect.succeed(null))),
        );
        if (result === null) {
          set.status = 404;
          return { message: "Venue not found" } as const;
        }
        return { events: result.map(toPublicVenueEvent) };
      },
      {
        params: t.Object({ orgHandle: t.String(), venueHandle: t.String() }),
        query: t.Object({
          scope: t.Optional(t.Union([t.Literal("upcoming"), t.Literal("past"), t.Literal("all")])),
          limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
        }),
        response: {
          200: t.Object({ events: t.Array(publicVenueEventSchema) }),
          404: messageResponse,
          429: errorResponse,
        },
        detail: { operationId: "listVenueEvents" },
      },
    )
    .get(
      "/:orgHandle/:venueHandle/events/:eventId/lineup",
      async ({ params, set }) => {
        const venue = await runtime.runPromise(
          getVenue(params.orgHandle, params.venueHandle).pipe(
            Effect.catchTag("VenueNotFound", () => Effect.succeed(null)),
          ),
        );
        if (venue === null) {
          set.status = 404;
          return { message: "Venue not found" } as const;
        }
        const event = await runtime.runPromise(loadVisibleEvent(params.eventId, null));
        if (event === null || event.venueId !== venue.id) {
          metricEventAccessDenied("lineup", event === null ? "private_anonymous" : "other");
          set.status = 404;
          return { message: "Event not found" } as const;
        }
        const slots = await runtime.runPromise(listEventLineup(params.eventId));
        return { slots: slots.map(serializeLineupSlot) };
      },
      {
        params: t.Object({
          orgHandle: t.String(),
          venueHandle: t.String(),
          eventId: t.String(),
        }),
        response: {
          200: t.Object({ slots: t.Array(lineupSlotSchema) }),
          404: messageResponse,
          429: errorResponse,
        },
        detail: { operationId: "getVenueEventLineup" },
      },
    );
};
