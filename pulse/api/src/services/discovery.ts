import { eventRsvps, eventSeries, events, pulseUsers, type Event } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { jsonEachIn } from "@shared/db-utils";
import { and, asc, eq, gt, gte, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { Data, Effect, Schema } from "effect";

import { MomentFromString, currentTime, toIso } from "../lib/clock";
import { SUPPORTED_CURRENCIES, toMinorUnits } from "../lib/currency";
import {
  metricDiscoveryFilterApplied,
  metricDiscoverySearchDuration,
  metricDiscoverySearched,
} from "../metrics";
import type { DatabaseError } from "./events";
import { buildVisibilityFilter } from "./eventVisibility";
import { type GraphBridgeError, getConnectionIds as defaultGetConnectionIds } from "./graphBridge";

export class DiscoveryValidationError extends Data.TaggedError("DiscoveryValidationError")<{
  readonly cause: unknown;
}> {}

class DiscoveryError extends Data.TaggedError("DiscoveryError")<{
  readonly cause: unknown;
}> {}

const CategoryString = Schema.String.check(Schema.isMaxLength(100));
const Latitude = Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 }));
const Longitude = Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 }));
const RadiusKm = Schema.Number.check(Schema.isBetween({ minimum: 0.1, maximum: 500 }));
const PriceMajor = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 99999.99 }));
const CurrencySchema = Schema.Literals(SUPPORTED_CURRENCIES);

const DiscoveryParamsSchema = Schema.Struct({
  category: Schema.optional(CategoryString),
  from: Schema.optional(MomentFromString),
  to: Schema.optional(MomentFromString),
  lat: Schema.optional(Latitude),
  lng: Schema.optional(Longitude),
  radiusKm: Schema.optional(RadiusKm),
  friendsOnly: Schema.optional(Schema.Boolean),
  currency: Schema.optional(CurrencySchema),
  priceMin: Schema.optional(PriceMajor),
  priceMax: Schema.optional(PriceMajor),
  cursorStartTime: Schema.optional(MomentFromString),
  cursorId: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
}).check(
  Schema.makeFilter((p) => {
    const locBits = [p.lat != null, p.lng != null, p.radiusKm != null];
    const locCount = locBits.filter(Boolean).length;
    if (locCount !== 0 && locCount !== 3) return false;
    if ((p.priceMin != null || p.priceMax != null) && p.currency == null) return false;
    if (p.priceMin != null && p.priceMax != null && p.priceMin > p.priceMax) return false;
    if ((p.cursorStartTime != null) !== (p.cursorId != null)) return false;
    return true;
  }),
);

interface DiscoverySeriesSummary {
  id: string;
  title: string;
}

interface DiscoveryResult {
  events: Event[];
  nextCursor: { startTime: string; id: string } | null;
  /**
   * Series metadata for every `seriesId` referenced by the returned page.
   * Surfaced at the response level (not inlined on each event) so the wire
   * contract stays deduplicated and the `Event` row shape is unchanged.
   * Clients look up `series[event.seriesId]` to render the "Part of …"
   * banner above the card.
   */
  series: Record<string, DiscoverySeriesSummary>;
}

export interface DiscoveryLookups {
  getConnectionIds: (profileId: string) => Effect.Effect<Set<string>, GraphBridgeError>;
}

const defaultLookups: DiscoveryLookups = { getConnectionIds: defaultGetConnectionIds };

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;

const haversineKm = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
};

const boundingBox = (lat: number, lng: number, radiusKm: number) => {
  const deltaLat = radiusKm / 111;
  const cosLat = Math.max(Math.cos(lat * DEG_TO_RAD), 0.01);
  const deltaLng = radiusKm / (111 * cosLat);
  return {
    minLat: lat - deltaLat,
    maxLat: lat + deltaLat,
    minLng: lng - deltaLng,
    maxLng: lng + deltaLng,
  };
};

const DEFAULT_LIMIT = 20;
const BBOX_OVERFETCH_FACTOR = 2;

export const discoverEvents = (
  input: unknown,
  viewerId: string | null,
  lookups: DiscoveryLookups = defaultLookups,
): Effect.Effect<
  DiscoveryResult,
  DiscoveryValidationError | DatabaseError | DiscoveryError | GraphBridgeError,
  Db
> =>
  Effect.gen(function* () {
    const startedAt = performance.now();
    const { db } = yield* Db;

    const params = yield* Schema.decodeUnknownEffect(DiscoveryParamsSchema)(input).pipe(
      Effect.mapError((cause) => new DiscoveryValidationError({ cause })),
    );

    const limit = params.limit ?? DEFAULT_LIMIT;
    const hasLocation = params.lat != null && params.lng != null && params.radiusKm != null;
    const hasPrice = params.priceMin != null || params.priceMax != null;

    const filters: SQL[] = [buildVisibilityFilter(viewerId)];

    filters.push(inArray(events.status, ["upcoming", "ongoing", "maybe_finished"] as const));

    const now = currentTime();
    const fromTime = params.from ?? now;
    filters.push(gte(events.startTime, fromTime));
    if (params.to != null) {
      filters.push(lte(events.startTime, params.to));
    }

    if (params.category != null) {
      filters.push(eq(events.category, params.category));
      metricDiscoveryFilterApplied("category");
    }

    if (params.from != null || params.to != null) {
      metricDiscoveryFilterApplied("datetime");
    }

    if (hasLocation) {
      const { minLat, maxLat, minLng, maxLng } = boundingBox(
        params.lat as number,
        params.lng as number,
        params.radiusKm as number,
      );
      filters.push(gte(events.latitude, minLat));
      filters.push(lte(events.latitude, maxLat));
      filters.push(gte(events.longitude, minLng));
      filters.push(lte(events.longitude, maxLng));
      metricDiscoveryFilterApplied("location");
    }

    if (hasPrice) {
      const currency = params.currency as (typeof SUPPORTED_CURRENCIES)[number];
      const minMinor = params.priceMin != null ? toMinorUnits(params.priceMin, currency) : null;
      const maxMinor = params.priceMax != null ? toMinorUnits(params.priceMax, currency) : null;
      const priced = and(
        eq(events.priceCurrency, currency),
        minMinor != null ? gte(events.priceAmount, minMinor) : undefined,
        maxMinor != null ? lte(events.priceAmount, maxMinor) : undefined,
      ) as SQL;
      const includeFree = minMinor == null || minMinor === 0;
      filters.push(
        includeFree
          ? (or(isNull(events.priceAmount), eq(events.priceAmount, 0), priced) as SQL)
          : priced,
      );
      metricDiscoveryFilterApplied("price");
    }

    if (params.friendsOnly === true) {
      if (viewerId == null) {
        return yield* Effect.fail(
          new DiscoveryValidationError({ cause: "friendsOnly requires authentication" }),
        );
      }
      const connections = yield* lookups.getConnectionIds(viewerId).pipe(
        Effect.withSpan("pulse.discovery.friends_lookup"),
        Effect.tapError((cause) =>
          Effect.logError("pulse.discovery.graph_lookup_failed", { cause }),
        ),
      );
      // WARNING: an empty set still queries, so latency never shows a viewer has no connections.
      const connectionIds =
        connections.size === 0 ? ["__no_connection_sentinel__"] : [...connections];
      const connectionIdsJson = jsonEachIn(connectionIds);
      const friendsPredicate = or(
        inArray(events.createdByProfileId, connectionIdsJson),
        sql`EXISTS (
          SELECT 1 FROM ${eventRsvps}
          LEFT JOIN ${pulseUsers} ON ${eventRsvps.profileId} = ${pulseUsers.profileId}
          WHERE ${eventRsvps.eventId} = ${events.id}
            AND ${eventRsvps.profileId} IN ${connectionIdsJson}
            AND ${eventRsvps.profileId} != ${viewerId}
            AND ${eventRsvps.status} IN ('going', 'maybe')
            AND COALESCE(${pulseUsers.attendanceVisibility}, 'connections') != 'no_one'
        )`,
      ) as SQL;
      filters.push(friendsPredicate);
      metricDiscoveryFilterApplied("friends");
    }

    if (params.cursorStartTime != null && params.cursorId != null) {
      filters.push(
        or(
          gt(events.startTime, params.cursorStartTime),
          and(eq(events.startTime, params.cursorStartTime), gt(events.id, params.cursorId)),
        ) as SQL,
      );
    }

    const dbLimit = hasLocation ? Math.min(limit * BBOX_OVERFETCH_FACTOR, 100) : limit;

    const rows = yield* Effect.tryPromise({
      try: (): Promise<Event[]> =>
        db
          .select()
          .from(events)
          .where(and(...filters))
          .orderBy(asc(events.startTime), asc(events.id))
          .limit(dbLimit) as Promise<Event[]>,
      catch: (cause) =>
        new DiscoveryError({ cause }) as DiscoveryError | DatabaseError | GraphBridgeError,
    });

    let filtered = rows;
    if (hasLocation) {
      const lat = params.lat as number;
      const lng = params.lng as number;
      const r = params.radiusKm as number;
      filtered = rows.filter((row) => {
        if (row.latitude == null || row.longitude == null) return false;
        return haversineKm(lat, lng, row.latitude, row.longitude) <= r;
      });
    }

    const page = filtered.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = last ? { startTime: toIso(last.startTime), id: last.id } : null;

    const seriesIds = [
      ...new Set(page.map((e) => e.seriesId).filter((id): id is string => id != null)),
    ];
    const seriesMap: Record<string, DiscoverySeriesSummary> = {};
    if (seriesIds.length > 0) {
      const seriesRows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ id: eventSeries.id, title: eventSeries.title })
            .from(eventSeries)
            // oxlint-disable-next-line house/no-unbounded-in-array -- at most 50 ids: one page, `limit` decoded to at most 50 above
            .where(inArray(eventSeries.id, seriesIds)),
        catch: (cause) => new DiscoveryError({ cause }),
      });
      for (const row of seriesRows) {
        seriesMap[row.id] = { id: row.id, title: row.title };
      }
    }

    metricDiscoverySearched({
      scope: viewerId == null ? "public" : "authenticated",
      friends_only: params.friendsOnly === true ? "true" : "false",
      has_location_filter: hasLocation ? "true" : "false",
      has_price_filter: hasPrice ? "true" : "false",
      result_empty: page.length === 0 ? "true" : "false",
    });
    metricDiscoverySearchDuration((performance.now() - startedAt) / 1000, "ok");

    return { events: page, nextCursor, series: seriesMap };
  }).pipe(Effect.withSpan("pulse.discovery.search"));
