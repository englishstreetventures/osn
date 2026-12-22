/** The days a vendor's calendar holds: yesterday in UTC, which is still today in some time zones, to three years on. */
export interface AvailabilityWindow {
  first: string;
  last: string;
}

const YEARS_AHEAD = 3;

const isoDay = (at: Date): string => at.toISOString().slice(0, 10);

export function availabilityWindow(now: Date): AvailabilityWindow {
  const first = new Date(now);
  first.setUTCDate(first.getUTCDate() - 1);
  const last = new Date(now);
  last.setUTCFullYear(last.getUTCFullYear() + YEARS_AHEAD);
  return { first: isoDay(first), last: isoDay(last) };
}
