import { events } from "@cire/db";
import { sql } from "drizzle-orm";

/**
 * The calendar day an event starts, as SQL: the first ten characters of
 * `start_at`, which are the local day whatever offset follows. `date(start_at)`
 * would give the UTC day, a day early for a morning in Australia.
 */
export const eventDay = sql<string>`substr(${events.startAt}, 1, 10)`;

/** Whether {@link eventDay} is a day the calendar holds. */
export const startsOnARealDay = sql<boolean>`date(${eventDay}) = ${eventDay}`;
