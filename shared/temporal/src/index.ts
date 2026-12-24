import type { Intl as SpecIntl, Temporal as Spec } from "temporal-spec";

import { DateTimeFormat as Format, Temporal as Implementation } from "#implementation";

/**
 * The Temporal namespace every runtime in the monorepo uses, imported from
 * here and never read off the global (wiki/shared/dates-and-times.md). A
 * Worker gets workerd's own, through the `temporal` compatibility flag. A
 * browser, Node or Bun gets its own when it has one and temporal-polyfill
 * otherwise, and Vitest follows its fake timers. Nothing here writes a
 * global or changes `Intl`.
 */
export const Temporal: typeof Spec = Implementation;

/** Every type in the Temporal namespace, as `Temporal.Instant` and the rest. */
export declare namespace Temporal {
  type CalendarLike = Spec.CalendarLike;
  type DurationLike = Spec.DurationLike;
  type InstantLike = Spec.InstantLike;
  type PlainDateLike = Spec.PlainDateLike;
  type PlainDateTimeLike = Spec.PlainDateTimeLike;
  type PlainMonthDayLike = Spec.PlainMonthDayLike;
  type PlainTimeLike = Spec.PlainTimeLike;
  type PlainYearMonthLike = Spec.PlainYearMonthLike;
  type TimeZoneLike = Spec.TimeZoneLike;
  type ZonedDateTimeLike = Spec.ZonedDateTimeLike;
  type PartialTemporalLike<T extends object> = Spec.PartialTemporalLike<T>;
  type DateLikeObject = Spec.DateLikeObject;
  type DateTimeLikeObject = Spec.DateTimeLikeObject;
  type DurationLikeObject = Spec.DurationLikeObject;
  type TimeLikeObject = Spec.TimeLikeObject;
  type YearMonthLikeObject = Spec.YearMonthLikeObject;
  type ZonedDateTimeLikeObject = Spec.ZonedDateTimeLikeObject;
  type DateUnit = Spec.DateUnit;
  type TimeUnit = Spec.TimeUnit;
  type PluralizeUnit<T extends DateUnit | TimeUnit> = Spec.PluralizeUnit<T>;
  type DisambiguationOptions = Spec.DisambiguationOptions;
  type OverflowOptions = Spec.OverflowOptions;
  type TransitionOptions = Spec.TransitionOptions;
  type RoundingOptions<Units extends DateUnit | TimeUnit> = Spec.RoundingOptions<Units>;
  type RoundingOptionsWithLargestUnit<Units extends DateUnit | TimeUnit> =
    Spec.RoundingOptionsWithLargestUnit<Units>;
  type ToStringRoundingOptions<Units extends DateUnit | TimeUnit> =
    Spec.ToStringRoundingOptions<Units>;
  type ToStringRoundingOptionsWithFractionalSeconds<Units extends DateUnit | TimeUnit> =
    Spec.ToStringRoundingOptionsWithFractionalSeconds<Units>;
  type PlainDateToStringOptions = Spec.PlainDateToStringOptions;
  type PlainDateToZonedDateTimeOptions = Spec.PlainDateToZonedDateTimeOptions;
  type PlainDate = Spec.PlainDate;
  type PlainDateConstructor = Spec.PlainDateConstructor;
  type PlainTimeToStringOptions = Spec.PlainTimeToStringOptions;
  type PlainTime = Spec.PlainTime;
  type PlainTimeConstructor = Spec.PlainTimeConstructor;
  type PlainDateTimeToStringOptions = Spec.PlainDateTimeToStringOptions;
  type PlainDateTime = Spec.PlainDateTime;
  type PlainDateTimeConstructor = Spec.PlainDateTimeConstructor;
  type ZonedDateTimeToStringOptions = Spec.ZonedDateTimeToStringOptions;
  type ZonedDateTimeFromOptions = Spec.ZonedDateTimeFromOptions;
  type ZonedDateTime = Spec.ZonedDateTime;
  type ZonedDateTimeConstructor = Spec.ZonedDateTimeConstructor;
  type DurationRelativeToOptions = Spec.DurationRelativeToOptions;
  type DurationRoundingOptions = Spec.DurationRoundingOptions;
  type DurationToStringOptions = Spec.DurationToStringOptions;
  type DurationTotalOptions = Spec.DurationTotalOptions;
  type DurationFormatOptions = Spec.DurationFormatOptions;
  type Duration = Spec.Duration;
  type DurationConstructor = Spec.DurationConstructor;
  type InstantToStringOptions = Spec.InstantToStringOptions;
  type Instant = Spec.Instant;
  type InstantConstructor = Spec.InstantConstructor;
  type PlainYearMonthToPlainDateOptions = Spec.PlainYearMonthToPlainDateOptions;
  type PlainYearMonth = Spec.PlainYearMonth;
  type PlainYearMonthConstructor = Spec.PlainYearMonthConstructor;
  type PlainMonthDayToPlainDateOptions = Spec.PlainMonthDayToPlainDateOptions;
  type PlainMonthDay = Spec.PlainMonthDay;
  type PlainMonthDayConstructor = Spec.PlainMonthDayConstructor;
}

/**
 * `Intl.DateTimeFormat` for Temporal values from {@link Temporal}: the
 * polyfill's where `Temporal` is the polyfill, since native
 * `Intl.DateTimeFormat` throws on its objects, and the runtime's own
 * otherwise. Format a Temporal value with this, never `Intl.DateTimeFormat`.
 */
export const DateTimeFormat: typeof SpecIntl.DateTimeFormat = Format;

/** A {@link DateTimeFormat} instance. */
export type DateTimeFormat = SpecIntl.DateTimeFormat;

/**
 * The reader's IANA zone, for a call that takes one. A browser that cannot
 * tell its zone names it `Etc/Unknown`, which temporal-polyfill refuses with
 * a `RangeError`; that reads as UTC here, the zone `Date` falls back to.
 */
export function localTimeZone(): string {
  const zone = Temporal.Now.timeZoneId();
  return zone === "Etc/Unknown" ? "UTC" : zone;
}
