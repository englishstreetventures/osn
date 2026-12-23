import type { Temporal } from "@shared/temporal";

import { utcDay } from "./calendar-day";

const HOURS_BEHIND_UTC_AT_THE_LAST_PLACE = 12;

/** Whether `month` (`YYYY-MM`) is over everywhere on earth at `now`: over at UTC-12, where each day ends last. */
export const hasMonthPassed = (month: string, now: Temporal.Instant): boolean =>
  month < utcDay(now.subtract({ hours: HOURS_BEHIND_UTC_AT_THE_LAST_PLACE })).slice(0, 7);
