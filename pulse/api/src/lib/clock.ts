import { localTimeZone, Temporal } from "@shared/temporal";
import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { Schema, SchemaTransformation } from "effect";

const LAST_MILLISECOND = isoToEpochMilliseconds("9999-12-31T23:59:59.999Z");

/** The moment `ms` epoch milliseconds count to. Throws a `RangeError` for a number that is no moment. */
export const momentAt = (ms: number): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(ms);

/** The current moment, cut to the whole millisecond. */
export const currentTime = (): Temporal.Instant =>
  momentAt(Temporal.Now.instant().epochMilliseconds);

/** The moment `ms` milliseconds after `at`. */
export const after = (at: Temporal.Instant, ms: number): Temporal.Instant =>
  momentAt(at.epochMilliseconds + ms);

/**
 * The wire form of a moment: UTC ISO 8601 with three digits of milliseconds.
 * An Instant's own `toJSON` leaves out a `.000`, so none goes into a body.
 */
export const toIso = (at: Temporal.Instant): string => epochMillisecondsToIso(at.epochMilliseconds);

/**
 * The moment a client's text names, or null for text that is no time and for a
 * time after the year 9999, so date arithmetic on the answer cannot run out of
 * range. A date alone is midnight UTC, and 31 February is 3 March.
 */
export const parseMoment = (text: string): Temporal.Instant | null => {
  const ms = isoToEpochMilliseconds(text);
  return ms <= LAST_MILLISECOND ? momentAt(ms) : null;
};

/** ISO 8601 text decoded to a moment, as {@link parseMoment} reads it. */
export const MomentFromString = Schema.String.check(
  Schema.makeFilter((s) => (parseMoment(s) === null ? "not a time" : undefined)),
).pipe(
  Schema.decodeTo(
    Schema.declare((value): value is Temporal.Instant => value instanceof Temporal.Instant),
    SchemaTransformation.transform({
      decode: (s) => parseMoment(s)!,
      encode: toIso,
    }),
  ),
);

/** Midnight today in the server's own zone: UTC on Workers. */
export const startOfToday = (): Temporal.Instant => {
  const zone = localTimeZone();
  return Temporal.Now.plainDateISO(zone).toZonedDateTime(zone).toInstant();
};
