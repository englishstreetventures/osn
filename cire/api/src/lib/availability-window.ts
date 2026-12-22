import type { Temporal } from "@shared/temporal";

/** The days a vendor's calendar holds: yesterday in UTC, which is still today in some time zones, to three years on. */
export interface AvailabilityWindow {
  first: string;
  last: string;
}

const YEARS_AHEAD = 3;

/** The window as it stands at `now`. From 29 February it ends on 28 February. */
export function availabilityWindow(now: Temporal.Instant): AvailabilityWindow {
  const today = now.toZonedDateTimeISO("UTC").toPlainDate();
  return {
    first: today.subtract({ days: 1 }).toString(),
    last: today.add({ years: YEARS_AHEAD }).toString(),
  };
}
