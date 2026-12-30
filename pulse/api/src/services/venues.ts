import { events, eventLineup, venues } from "@pulse/db/schema";
import type { Event, EventLineupSlot, Venue } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { and, asc, desc, eq, gte, lt, lte, type SQL } from "drizzle-orm";
import { Data, Effect } from "effect";

import { currentTime } from "../lib/clock";
import {
  metricEventAccessDenied,
  metricVenueDetail,
  metricVenueEventsListed,
  metricVenueLineupListed,
} from "../metrics";
import { canViewEvent } from "./eventAccess";
import { applyTransitions, DatabaseError, EventNotFound } from "./events";

class VenueNotFound extends Data.TaggedError("VenueNotFound")<{
  readonly orgHandle: string;
  readonly venueHandle: string;
}> {}

/** Thin pin projection for the map — no description/hours/image/website fields. */
interface VenuePin {
  id: string;
  orgHandle: string;
  handle: string;
  name: string;
  kind: string;
  capacity: number | null;
  latitude: number | null;
  longitude: number | null;
}

interface ListAllVenuesParams {
  minLat?: number;
  maxLat?: number;
  minLng?: number;
  maxLng?: number;
  limit?: number;
}

const VENUES_MAX_LIMIT = 100;
const VENUES_DEFAULT_LIMIT = VENUES_MAX_LIMIT;

/**
 * List venues for the map. Public surface — feeds the Explore map.
 *
 * Bounded whatever the caller sends: a hard ceiling on `limit`
 * (`VENUES_MAX_LIMIT`) plus a default (`VENUES_DEFAULT_LIMIT`) applied
 * even with no bbox, so the scan can never be unbounded again. When all
 * four corners are given, rows are filtered to the box; a bbox query
 * drops NULL-lat/lng venues (`BETWEEN`/`gte`+`lte` never match NULL) —
 * the no-bbox path still returns them.
 */
export const listAllVenues = (
  params: ListAllVenuesParams = {},
): Effect.Effect<VenuePin[], DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const filters: SQL[] = [];
    if (
      params.minLat !== undefined &&
      params.maxLat !== undefined &&
      params.minLng !== undefined &&
      params.maxLng !== undefined
    ) {
      filters.push(gte(venues.latitude, params.minLat));
      filters.push(lte(venues.latitude, params.maxLat));
      filters.push(gte(venues.longitude, params.minLng));
      filters.push(lte(venues.longitude, params.maxLng));
    }
    const limit =
      params.limit === undefined
        ? VENUES_DEFAULT_LIMIT
        : Math.min(Math.max(1, params.limit), VENUES_MAX_LIMIT);

    const rows = yield* Effect.tryPromise({
      try: (): Promise<VenuePin[]> =>
        db
          .select({
            id: venues.id,
            orgHandle: venues.orgHandle,
            handle: venues.handle,
            name: venues.name,
            kind: venues.kind,
            capacity: venues.capacity,
            latitude: venues.latitude,
            longitude: venues.longitude,
          })
          .from(venues)
          .where(filters.length > 0 ? and(...filters) : undefined)
          .orderBy(asc(venues.id))
          .limit(limit) as Promise<VenuePin[]>,
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(Effect.tapError((e) => Effect.logError("venue.list_all failed", e)));
    return rows;
  }).pipe(Effect.withSpan("pulse.venue.list_all"));

/**
 * Fetch a single venue by (orgHandle, venueHandle).
 *
 * Venues are public — no viewer-scoped filtering. The metric records
 * the kind so we can spot a sudden spike in 404s on a particular venue
 * type (someone scraping handles).
 *
 * `recordMetric` defaults to false because this is also an internal
 * building block (`listVenueEvents`, the lineup gate) — only the
 * detail route passes true, so `pulse.venue.detail.*` counts page
 * views, not sub-queries. Internal callers stay observable via the
 * `pulse.venue.get` span.
 */
export const getVenue = (
  orgHandle: string,
  venueHandle: string,
  opts: { recordMetric?: boolean } = {},
): Effect.Effect<Venue, VenueNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    const start = performance.now();
    const { db } = yield* Db;
    const rows = yield* Effect.tryPromise({
      try: (): Promise<Venue[]> =>
        db
          .select()
          .from(venues)
          .where(and(eq(venues.orgHandle, orgHandle), eq(venues.handle, venueHandle)))
          .limit(1) as Promise<Venue[]>,
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(Effect.tapError((e) => Effect.logError("venue.get failed", e)));

    if (rows.length === 0) {
      if (opts.recordMetric) {
        metricVenueDetail(null, "error", (performance.now() - start) / 1000);
      }
      return yield* Effect.fail(new VenueNotFound({ orgHandle, venueHandle }));
    }
    const row = rows[0]!;
    if (opts.recordMetric) {
      metricVenueDetail(row.kind, "ok", (performance.now() - start) / 1000);
    }
    return row;
  }).pipe(Effect.withSpan("pulse.venue.get"));

/**
 * List a venue's programme. Defaults to upcoming + currently-running
 * events ordered by start time. Public events only — venue pages are
 * a discovery surface, so private events stay hidden even from a
 * signed-in viewer browsing the venue's URL.
 */
export const listVenueEvents = (
  orgHandle: string,
  venueHandle: string,
  opts: { scope?: "upcoming" | "past" | "all"; limit?: number } = {},
): Effect.Effect<Event[], VenueNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;

    const venue = yield* getVenue(orgHandle, venueHandle);

    const now = currentTime();
    const scope = opts.scope ?? "upcoming";
    const limit = opts.limit ? Math.min(Math.max(1, opts.limit), 200) : 50;

    const filters = [eq(events.venueId, venue.id), eq(events.visibility, "public")];
    if (scope === "upcoming") filters.push(gte(events.startTime, now));
    else if (scope === "past") filters.push(lt(events.startTime, now));

    const rows = yield* Effect.tryPromise({
      try: (): Promise<Event[]> =>
        db
          .select()
          .from(events)
          .where(and(...filters))
          .orderBy(scope === "past" ? desc(events.startTime) : asc(events.startTime))
          .limit(limit) as Promise<Event[]>,
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(Effect.tapError((e) => Effect.logError("venue.list_events failed", e)));

    const transitioned = yield* applyTransitions(rows);
    metricVenueEventsListed(scope, transitioned.length);
    return transitioned;
  }).pipe(Effect.withSpan("pulse.venue.list_events"));

/**
 * The programmed lineup of one of a venue's events, ordered by slot start.
 *
 * Fails `VenueNotFound` for a pair of handles no venue has, and
 * `EventNotFound` for an event an anonymous viewer may not see or one at
 * another venue. The gate and the slots are read together, and the slots are
 * dropped when the gate refuses.
 */
export const listEventLineup = (
  orgHandle: string,
  venueHandle: string,
  eventId: string,
): Effect.Effect<EventLineupSlot[], VenueNotFound | EventNotFound | DatabaseError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const [gate, slots] = yield* Effect.all(
      [
        Effect.tryPromise({
          try: () =>
            db
              .select({
                venueId: venues.id,
                event: {
                  id: events.id,
                  venueId: events.venueId,
                  visibility: events.visibility,
                  createdByProfileId: events.createdByProfileId,
                },
              })
              .from(venues)
              .leftJoin(events, eq(events.id, eventId))
              .where(and(eq(venues.orgHandle, orgHandle), eq(venues.handle, venueHandle)))
              .limit(1),
          catch: (cause) => new DatabaseError({ cause }),
        }),
        Effect.tryPromise({
          try: (): Promise<EventLineupSlot[]> =>
            db
              .select()
              .from(eventLineup)
              .where(eq(eventLineup.eventId, eventId))
              .orderBy(asc(eventLineup.slotStart), asc(eventLineup.orderIndex)) as Promise<
              EventLineupSlot[]
            >,
          catch: (cause) => new DatabaseError({ cause }),
        }),
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.tapError((e) => Effect.logError("venue.lineup.list failed", e)));

    const venue = gate[0];
    if (!venue) return yield* Effect.fail(new VenueNotFound({ orgHandle, venueHandle }));
    if (!venue.event || !(yield* canViewEvent(venue.event, null))) {
      metricEventAccessDenied("lineup", "private_anonymous");
      return yield* Effect.fail(new EventNotFound({ id: eventId }));
    }
    if (venue.event.venueId !== venue.venueId) {
      metricEventAccessDenied("lineup", "other");
      return yield* Effect.fail(new EventNotFound({ id: eventId }));
    }
    metricVenueLineupListed(slots.length);
    return slots;
  }).pipe(Effect.withSpan("pulse.venue.lineup.list"));
