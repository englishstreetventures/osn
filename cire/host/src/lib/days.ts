import {
  epochMillisecondsToIso,
  epochMillisecondsToLocalIso,
  isoToEpochMilliseconds,
} from "@shared/temporal/iso";

export const DAY_MS = 86_400_000;

const dayPart = (iso: string): string => iso.slice(0, iso.indexOf("T"));

/** The day (`YYYY-MM-DD`) whose midnight in UTC is `start`. */
export const dayText = (start: number): string => dayPart(epochMillisecondsToIso(start));

/**
 * The midnight in UTC, in epoch milliseconds, of the day `YYYY-MM-DD` text
 * names. A day past the end of its month counts on into the next, as cire-api
 * counts it: 30 February is 2 March. Null for text of any other shape. The
 * first day of 1970 is `0`, so compare the answer with null.
 */
export function countedDay(day: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const months = Number(m[1]) * 12 + Number(m[2]) - 1;
  const year = String(Math.floor(months / 12)).padStart(4, "0");
  const month = String((((months % 12) + 12) % 12) + 1).padStart(2, "0");
  const first = isoToEpochMilliseconds(`${year}-${month}-01T00:00:00Z`);
  return Number.isNaN(first) ? null : first + (Number(m[3]) - 1) * DAY_MS;
}

/** {@link countedDay}, and null too for a day the calendar does not have. */
export function realDay(day: string): number | null {
  const start = countedDay(day);
  return start !== null && dayText(start) === day ? start : null;
}

/** The day `count` days after `day`, or before it where `count` is negative. */
export function addDays(day: string, count: number): string {
  return dayText(countedDay(day)! + count * DAY_MS);
}

/** The day (`YYYY-MM-DD`) an epoch time falls on where the reader is. */
export const localDay = (ms: number): string => dayPart(epochMillisecondsToLocalIso(ms));
