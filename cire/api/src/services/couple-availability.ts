import { directoryVendors, events, vendorAvailability } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery } from "../db";
import { availabilityWindow } from "../lib/availability-window";

/** What a couple is told of a day; a vendor's booked and blocked days both read as unavailable. */
export type CoupleAvailabilityStatus = "available" | "tentative" | "unavailable";

/** One of the couple's events, on the local day it starts. */
export interface EventDayDto {
  eventId: string;
  eventName: string;
  day: string;
}

/** An event whose day the vendor has marked. */
export interface EventAvailabilityDto extends EventDayDto {
  status: CoupleAvailabilityStatus;
}

export interface CoupleCalendarDto {
  first: string;
  last: string;
  days: { date: string; status: CoupleAvailabilityStatus }[];
  events: EventDayDto[];
}

const eventDay = sql<string>`substr(${events.startAt}, 1, 10)`;

const coupleStatus = sql<CoupleAvailabilityStatus>`case ${vendorAvailability.status} when 'available' then 'available' when 'tentative' then 'tentative' else 'unavailable' end`;

const upcomingEventsOf = (weddingId: string, first: string) =>
  and(eq(events.weddingId, weddingId), gte(eventDay, first), sql`date(${eventDay}) = ${eventDay}`);

/**
 * For each of `listingIds`, the wedding's coming events that fall on a day the
 * vendor has marked, by day. A listing with none is absent.
 */
export function eventAvailability(
  weddingId: string,
  listingIds: readonly string[],
): Effect.Effect<Map<string, EventAvailabilityDto[]>, never, DbService> {
  return Effect.gen(function* () {
    const byListing = new Map<string, EventAvailabilityDto[]>();
    if (listingIds.length === 0) return byListing;
    const db = yield* DbService;
    const { first } = availabilityWindow(Temporal.Now.instant());
    const rows = yield* dbQuery(() =>
      db
        .select({
          listingId: vendorAvailability.directoryVendorId,
          eventId: events.id,
          eventName: events.name,
          day: eventDay,
          status: coupleStatus,
        })
        .from(events)
        // WARNING: a cross join makes SQLite read the tables in this order; with the marks first it reads every mark of every listing.
        .crossJoin(vendorAvailability)
        .where(
          and(
            upcomingEventsOf(weddingId, first),
            // oxlint-disable-next-line house/no-unbounded-in-array -- at most 50 ids: one page, its limit clamped to 50 in routes/vendor-directory.ts
            inArray(vendorAvailability.directoryVendorId, [...listingIds]),
            eq(vendorAvailability.date, eventDay),
          ),
        )
        .orderBy(asc(eventDay), asc(events.sortOrder), asc(events.id))
        .all(),
    );
    for (const { listingId, ...answer } of rows) {
      const answers = byListing.get(listingId) ?? [];
      answers.push(answer);
      byListing.set(listingId, answers);
    }
    return byListing;
  }).pipe(Effect.withSpan("cire.coupleAvailability.eventAvailability"));
}

/**
 * A live listing's calendar as a couple sees it, with every coming event of
 * their wedding, marked or not. Null when the directory does not show the listing.
 */
export function coupleCalendar(
  weddingId: string,
  listingId: string,
): Effect.Effect<CoupleCalendarDto | null, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const { first, last } = availabilityWindow(Temporal.Now.instant());
    const [live, days, coming] = yield* Effect.all(
      [
        dbQuery(() =>
          db
            .select({ id: directoryVendors.id })
            .from(directoryVendors)
            .where(and(eq(directoryVendors.id, listingId), eq(directoryVendors.listed, "live")))
            .all(),
        ),
        dbQuery(() =>
          db
            .select({ date: vendorAvailability.date, status: coupleStatus })
            .from(vendorAvailability)
            .where(
              and(
                eq(vendorAvailability.directoryVendorId, listingId),
                gte(vendorAvailability.date, first),
              ),
            )
            .orderBy(asc(vendorAvailability.date))
            .all(),
        ),
        dbQuery(() =>
          db
            .select({ eventId: events.id, eventName: events.name, day: eventDay })
            .from(events)
            .where(upcomingEventsOf(weddingId, first))
            .orderBy(asc(eventDay), asc(events.sortOrder), asc(events.id))
            .all(),
        ),
      ],
      { concurrency: "unbounded" },
    );
    return live.length === 0 ? null : { first, last, days, events: coming };
  }).pipe(Effect.withSpan("cire.coupleAvailability.coupleCalendar"));
}
