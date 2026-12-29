import { events } from "@cire/db";
import { asc, sql, type SQL } from "drizzle-orm";

import { isCalendarDay } from "./calendar-day";
import { eventDay, startsOnARealDay } from "./event-day";

/** What {@link eventsByStart} reads of an event. */
export interface EventOrderKey {
  id: string;
  startAt: string;
  sortOrder: number;
}

function startKey(startAt: string): string | null {
  const day = startAt.slice(0, 10);
  return isCalendarDay(day) ? day + startAt.slice(11, 16) : null;
}

/**
 * The events in date order: by the day and clock time each start is written
 * with, whatever offset follows, so a day is never split and a start stored
 * with no offset keeps its place. Events that start together fall back to
 * `sortOrder` then id, and one whose start holds no real date goes after every
 * one that does. {@link startOrder} is the same order in SQL.
 */
export function eventsByStart<E extends EventOrderKey>(unordered: readonly E[]): E[] {
  return unordered
    .map((event) => ({ event, key: startKey(event.startAt) }))
    .toSorted((a, b) => {
      if (a.key !== b.key) {
        if (a.key === null) return 1;
        if (b.key === null) return -1;
        return a.key < b.key ? -1 : 1;
      }
      if (a.event.sortOrder !== b.event.sortOrder) return a.event.sortOrder - b.event.sortOrder;
      return a.event.id < b.event.id ? -1 : 1;
    })
    .map(({ event }) => event);
}

// WARNING: keep the coalesce: `date(x) = x` is NULL for text that is no date and 0 for `now`, and the two would sort apart.
const startKeySql = sql`CASE WHEN coalesce(${startsOnARealDay}, 0) THEN ${eventDay} || substr(${events.startAt}, 12, 5) END`;

/** The order of {@link eventsByStart} as the terms of an `ORDER BY` over `events`. */
export const startOrder: readonly SQL[] = [
  sql`${startKeySql} IS NULL`,
  asc(startKeySql),
  asc(events.sortOrder),
  asc(events.id),
];
