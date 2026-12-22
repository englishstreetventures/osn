import { directoryVendors, vendorAvailability, type VendorAvailabilityStatus } from "@cire/db";
import { and, asc, eq, exists, gte, lt, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
import type { Db } from "../db";
import { type AvailabilityWindow, availabilityWindow } from "../lib/availability-window";
import { metricVendorAvailabilitySave } from "../metrics";
import { ListingAwaitingConfirmation, ListingNotFound, ownedOrPending } from "./directory";

/** A change names a day after the calendar's last. 400-class. */
export class DayPastCalendar extends Data.TaggedError("DayPastCalendar") {}

/** A day to mark, or to clear with null. */
export interface AvailabilityChange {
  date: string;
  status: VendorAvailabilityStatus | null;
}

interface AvailabilityDay {
  date: string;
  status: VendorAvailabilityStatus;
}

export interface VendorCalendarDto extends AvailabilityWindow {
  /** `awaiting_confirmation` while the listing is a claim an operator has not confirmed; it then has no days to show. */
  state: "open" | "awaiting_confirmation";
  listed: string;
  days: AvailabilityDay[];
}

const listingOf = (orgId: string) =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const [found] = yield* dbQuery(() =>
      db
        .select({
          id: directoryVendors.id,
          ownerOrgId: directoryVendors.ownerOrgId,
          listed: directoryVendors.listed,
        })
        .from(directoryVendors)
        .where(ownedOrPending(orgId))
        .all(),
    );
    return found ?? null;
  });

const daysFrom = (db: Db, listingId: string, first: string) =>
  db
    .select({ date: vendorAvailability.date, status: vendorAvailability.status })
    .from(vendorAvailability)
    .where(
      and(eq(vendorAvailability.directoryVendorId, listingId), gte(vendorAvailability.date, first)),
    )
    .orderBy(asc(vendorAvailability.date));

/** An organisation's own calendar; null when it has no listing. */
export function vendorCalendar(
  orgId: string,
): Effect.Effect<VendorCalendarDto | null, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const listing = yield* listingOf(orgId);
    if (!listing) return null;
    const window = availabilityWindow(new Date());
    const { listed } = listing;
    if (listing.ownerOrgId !== orgId) {
      return { state: "awaiting_confirmation" as const, listed, ...window, days: [] };
    }
    const days = yield* dbQuery(() => daysFrom(db, listing.id, window.first).all());
    return { state: "open" as const, listed, ...window, days };
  }).pipe(Effect.withSpan("cire.vendorAvailability.forOrg"));
}

function writes(
  db: Db,
  orgId: string,
  listingId: string,
  first: string,
  changes: readonly AvailabilityChange[],
): BatchItem<"sqlite">[] {
  const owned = db
    .select({ id: directoryVendors.id })
    .from(directoryVendors)
    .where(and(eq(directoryVendors.id, listingId), eq(directoryVendors.ownerOrgId, orgId)));
  const ofListing = eq(vendorAvailability.directoryVendorId, listingId);
  const cleared = JSON.stringify(
    changes.filter((change) => change.status === null).map((change) => change.date),
  );
  const marked = JSON.stringify(changes.filter((change) => change.status !== null));
  return [
    db
      .delete(vendorAvailability)
      .where(and(ofListing, lt(vendorAvailability.date, first), exists(owned))),
    db
      .delete(vendorAvailability)
      .where(
        and(
          ofListing,
          sql`${vendorAvailability.date} in (select value from json_each(${cleared}))`,
          exists(owned),
        ),
      ),
    // WARNING: an insert builder, never db.run(sql), which bun:sqlite runs at once, outside the batch.
    db
      .insert(vendorAvailability)
      .select(
        sql`select ${listingId}, json_extract(value, '$.date'), json_extract(value, '$.status') from json_each(${marked}) where ${exists(owned)}`,
      )
      .onConflictDoUpdate({
        target: [vendorAvailability.directoryVendorId, vendorAvailability.date],
        set: { status: sql`excluded.status` },
        setWhere: sql`${vendorAvailability.status} <> excluded.status`,
      }),
    owned,
    daysFrom(db, listingId, first),
  ];
}

/**
 * Apply `changes` to the organisation's calendar in one batch, and drop its
 * days that have passed. A change to a passed day is skipped, so a page left
 * open overnight still saves; other members' changes to other days stand.
 */
export function saveVendorCalendar(
  orgId: string,
  changes: readonly AvailabilityChange[],
): Effect.Effect<
  VendorCalendarDto,
  DayPastCalendar | ListingAwaitingConfirmation | ListingNotFound,
  DbService
> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const window = availabilityWindow(new Date());
    if (changes.some((change) => change.date > window.last)) {
      return yield* Effect.fail(new DayPastCalendar());
    }
    const listing = yield* listingOf(orgId);
    if (!listing) return yield* Effect.fail(new ListingNotFound());
    if (listing.ownerOrgId !== orgId) return yield* Effect.fail(new ListingAwaitingConfirmation());
    const current = changes.filter((change) => change.date >= window.first);
    const results = yield* dbQuery(() =>
      commitBatchResults(db, writes(db, orgId, listing.id, window.first, current)),
    );
    const [stillOwned, days] = results.slice(-2) as [{ id: string }[], AvailabilityDay[]];
    if (stillOwned.length === 0) return yield* Effect.fail(new ListingNotFound());
    yield* Effect.sync(() => metricVendorAvailabilitySave("ok"));
    return { state: "open" as const, listed: listing.listed, ...window, days };
  }).pipe(
    Effect.tapErrorTag("ListingNotFound", () =>
      Effect.sync(() => metricVendorAvailabilitySave("no_listing")),
    ),
    Effect.tapErrorTag("ListingAwaitingConfirmation", () =>
      Effect.sync(() => metricVendorAvailabilitySave("awaiting_confirmation")),
    ),
    Effect.tapDefect(() => Effect.sync(() => metricVendorAvailabilitySave("error"))),
    Effect.withSpan("cire.vendorAvailability.save"),
  );
}
