import { Temporal } from "@shared/temporal";

/**
 * Days between the dates the seed wrote before and the ones it writes now. A
 * whole number of weeks, so each event keeps its weekday.
 */
export const REDATE_DAYS = 364;

/** The hero subtitle the seed wrote before: free text, so nothing derives it. */
export const PREVIOUS_HERO_SUBTITLE = "25 November 2026 · Sydney";

/** The value the seed wrote before for a `YYYY-MM-DD` date or a time that starts with one. */
export function previousDate(value: string): string {
  const day = Temporal.PlainDate.from(value.slice(0, 10)).subtract({ days: REDATE_DAYS });
  return `${day.toString()}${value.slice(10)}`;
}
