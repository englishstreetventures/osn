import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { Schema } from "effect";

import type { EpochMilliseconds, UtcDay } from "./contract";

/** A day in milliseconds. */
export const DAY_MS = 86_400_000;

/** An hour in milliseconds. */
export const HOUR_MS = 3_600_000;

/** A minute in milliseconds. */
export const MINUTE_MS = 60_000;

const WRITTEN = /^\d{4}-\d{2}-\d{2}$/;

const isDay = (text: string): boolean => {
  if (!WRITTEN.test(text)) return false;
  try {
    Temporal.PlainDate.from(text, { overflow: "reject" });
    return true;
  } catch {
    return false;
  }
};

/** A day of the calendar, `YYYY-MM-DD`. */
export const Day = Schema.String.check(Schema.makeFilter(isDay));

/** The UTC day that holds `at`. */
export const dayOf = (at: EpochMilliseconds): UtcDay => epochMillisecondsToIso(at).slice(0, 10);

/** When the UTC day that holds `at` began. */
export const dayStartOf = (at: EpochMilliseconds): EpochMilliseconds => at - (at % DAY_MS);

/** Whether `day` is from 2 days before the one that holds `at` to 1 day after it, which covers every time zone and a late caller. */
export const isNear = (day: UtcDay, at: EpochMilliseconds): boolean =>
  day >= dayOf(at - 2 * DAY_MS) && day <= dayOf(at + DAY_MS);

/** Whether `begun` is from 5 minutes before `at` to 1 minute after it, which covers a slow caller and a clock that runs ahead. */
export const isRecent = (begun: EpochMilliseconds, at: EpochMilliseconds): boolean =>
  begun >= at - 5 * MINUTE_MS && begun <= at + MINUTE_MS;

/** Noon of `day` in unix seconds, as an email's date takes it. */
export const noonOf = (day: UtcDay): number =>
  Temporal.PlainDate.from(day).toZonedDateTime({ timeZone: "UTC", plainTime: "12:00" })
    .epochMilliseconds / 1000;

/** When the UTC hour that holds `at` began. */
export const hourStartOf = (at: EpochMilliseconds): EpochMilliseconds => at - (at % HOUR_MS);

/** The moment 12 months before `at`, by the UTC calendar. */
export const aYearBefore = (at: EpochMilliseconds): EpochMilliseconds =>
  Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO("UTC").subtract({ months: 12 })
    .epochMilliseconds;
