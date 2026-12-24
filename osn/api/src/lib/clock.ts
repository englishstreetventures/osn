import { Temporal } from "@shared/temporal";

/**
 * A length of time in clock units only. `Temporal.Instant.add` refuses days
 * and every longer unit with a `RangeError`, so a week is `{ hours: 168 }`.
 */
export interface ClockDuration {
  readonly hours?: number;
  readonly minutes?: number;
  readonly seconds?: number;
  readonly milliseconds?: number;
}

/**
 * The current moment, truncated to the whole millisecond, so every value
 * derived from it is the integer `Date.now()` gave.
 */
export const now = (): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(Temporal.Now.instant().epochMilliseconds);

/** A length of time an `Instant` can add; the only way osn-api builds one. */
export const duration = (parts: ClockDuration): Temporal.Duration => Temporal.Duration.from(parts);

/** Whole epoch seconds, floored, as `Math.floor(ms / 1000)` gives. */
export const toEpochSeconds = (at: Temporal.Instant): number =>
  Math.floor(at.epochMilliseconds / 1000);

/** The moment `seconds` after the epoch, for a value osn-api wrote itself. */
export const fromEpochSeconds = (seconds: number): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000);

/** A drizzle `mode: "timestamp"` column's value for `at`. */
export const toDbDate = (at: Temporal.Instant): Date =>
  // oxlint-disable-next-line house/no-date -- drizzle takes a Date
  new Date(at.epochMilliseconds);

/** The moment a drizzle `mode: "timestamp"` column holds. */
export const fromDbDate = (row: Pick<Date, "getTime">): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(row.getTime());

/**
 * The time left until `at`, never under a millisecond: the TTL for a store
 * entry that must live until `at`, as `Math.max(1, expiresAt - Date.now())`
 * gave it.
 */
export const ttlUntil = (at: Temporal.Instant): Temporal.Duration =>
  duration({ milliseconds: Math.max(1, at.epochMilliseconds - now().epochMilliseconds) });
