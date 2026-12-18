import { Temporal } from "@shared/temporal";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** The moment `unixSeconds` names, as a wall-clock time in UTC. */
export const inUtc = (unixSeconds: number): Temporal.ZonedDateTime =>
  Temporal.Instant.fromEpochMilliseconds(Math.trunc(unixSeconds * 1_000)).toZonedDateTimeISO("UTC");

/** "23 November 2026": the date in UTC. */
export const utcDate = (unixSeconds: number): string => {
  const at = inUtc(unixSeconds);
  return `${at.day} ${MONTHS[at.month - 1]} ${at.year}`;
};

/**
 * "23 November 2026 (UTC)": a day on its own names its zone, since the same
 * day starts up to 26 hours apart across zones, and a line that offers
 * something "before" it holds only in the zone it names.
 */
export const utcDay = (unixSeconds: number): string => `${utcDate(unixSeconds)} (UTC)`;
