import { isoToEpochMilliseconds } from "@shared/temporal/iso";

const dayFormat = new Intl.DateTimeFormat("en-AU", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "Sun, 14 Feb 2027" for a plain `YYYY-MM-DD` day, whatever zone the reader is in. */
export function formatDay(day: string): string {
  const parts = new Map(
    dayFormat
      .formatToParts(isoToEpochMilliseconds(`${day}T00:00:00Z`))
      .map(({ type, value }) => [type, value] as const),
  );
  return `${parts.get("weekday")}, ${parts.get("day")} ${parts.get("month")} ${parts.get("year")}`;
}
