import { Temporal } from "@shared/temporal";

const COUNTED_DAY = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * The day `YYYY-MM-DD` text names, counted from the first of its month: 31
 * February reads as 3 March, as SQLite's `date()` reads it. Null for text of
 * any other shape, a month past 12 or a day past 31.
 */
export function countedDay(text: string): Temporal.PlainDate | null {
  const m = COUNTED_DAY.exec(text);
  if (!m) return null;
  return Temporal.PlainDate.from({ year: Number(m[1]), month: Number(m[2]), day: 1 }).add({
    days: Number(m[3]) - 1,
  });
}

/** Whether {@link countedDay} reads `text`, without working out the day. */
export function isCountedDay(text: string): boolean {
  return COUNTED_DAY.test(text);
}

/** Whether `text` is a day the calendar has, written `YYYY-MM-DD`. */
export function isCalendarDay(text: string): boolean {
  return countedDay(text)?.toString() === text;
}

/** The UTC day of a moment, `YYYY-MM-DD`. */
export function utcDay(at: Temporal.Instant): string {
  return at.toZonedDateTimeISO("UTC").toPlainDate().toString();
}

/**
 * The day it is at `at` where the day comes first, UTC+14, `YYYY-MM-DD`. No
 * place is on a later day, so a date on or after it has passed for nobody.
 */
export function furthestDay(at: Temporal.Instant): string {
  return utcDay(at.add({ hours: 14 }));
}
