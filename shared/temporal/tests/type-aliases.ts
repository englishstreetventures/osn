import type { Temporal } from "@shared/temporal";
import type { Temporal as Spec } from "temporal-spec";

type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/**
 * One entry per type alias in `src/index.ts`, each compiled against the
 * temporal-spec member of the same name, so an alias that points at another
 * member fails `typecheck`. `tests/index.test.ts` checks the keys cover every
 * alias.
 */
export const ALIAS_CHECKS = {
  CalendarLike: true satisfies Same<Temporal.CalendarLike, Spec.CalendarLike>,
  DurationLike: true satisfies Same<Temporal.DurationLike, Spec.DurationLike>,
  InstantLike: true satisfies Same<Temporal.InstantLike, Spec.InstantLike>,
  PlainDateLike: true satisfies Same<Temporal.PlainDateLike, Spec.PlainDateLike>,
  PlainDateTimeLike: true satisfies Same<Temporal.PlainDateTimeLike, Spec.PlainDateTimeLike>,
  PlainMonthDayLike: true satisfies Same<Temporal.PlainMonthDayLike, Spec.PlainMonthDayLike>,
  PlainTimeLike: true satisfies Same<Temporal.PlainTimeLike, Spec.PlainTimeLike>,
  PlainYearMonthLike: true satisfies Same<Temporal.PlainYearMonthLike, Spec.PlainYearMonthLike>,
  TimeZoneLike: true satisfies Same<Temporal.TimeZoneLike, Spec.TimeZoneLike>,
  ZonedDateTimeLike: true satisfies Same<Temporal.ZonedDateTimeLike, Spec.ZonedDateTimeLike>,
  PartialTemporalLike: true satisfies Same<
    Temporal.PartialTemporalLike<Spec.DateLikeObject>,
    Spec.PartialTemporalLike<Spec.DateLikeObject>
  >,
  DateLikeObject: true satisfies Same<Temporal.DateLikeObject, Spec.DateLikeObject>,
  DateTimeLikeObject: true satisfies Same<Temporal.DateTimeLikeObject, Spec.DateTimeLikeObject>,
  DurationLikeObject: true satisfies Same<Temporal.DurationLikeObject, Spec.DurationLikeObject>,
  TimeLikeObject: true satisfies Same<Temporal.TimeLikeObject, Spec.TimeLikeObject>,
  YearMonthLikeObject: true satisfies Same<Temporal.YearMonthLikeObject, Spec.YearMonthLikeObject>,
  ZonedDateTimeLikeObject: true satisfies Same<
    Temporal.ZonedDateTimeLikeObject,
    Spec.ZonedDateTimeLikeObject
  >,
  DateUnit: true satisfies Same<Temporal.DateUnit, Spec.DateUnit>,
  TimeUnit: true satisfies Same<Temporal.TimeUnit, Spec.TimeUnit>,
  PluralizeUnit: true satisfies Same<
    Temporal.PluralizeUnit<Spec.DateUnit | Spec.TimeUnit>,
    Spec.PluralizeUnit<Spec.DateUnit | Spec.TimeUnit>
  >,
  DisambiguationOptions: true satisfies Same<
    Temporal.DisambiguationOptions,
    Spec.DisambiguationOptions
  >,
  OverflowOptions: true satisfies Same<Temporal.OverflowOptions, Spec.OverflowOptions>,
  TransitionOptions: true satisfies Same<Temporal.TransitionOptions, Spec.TransitionOptions>,
  RoundingOptions: true satisfies Same<
    Temporal.RoundingOptions<Spec.DateUnit | Spec.TimeUnit>,
    Spec.RoundingOptions<Spec.DateUnit | Spec.TimeUnit>
  >,
  RoundingOptionsWithLargestUnit: true satisfies Same<
    Temporal.RoundingOptionsWithLargestUnit<Spec.DateUnit | Spec.TimeUnit>,
    Spec.RoundingOptionsWithLargestUnit<Spec.DateUnit | Spec.TimeUnit>
  >,
  ToStringRoundingOptions: true satisfies Same<
    Temporal.ToStringRoundingOptions<Spec.DateUnit | Spec.TimeUnit>,
    Spec.ToStringRoundingOptions<Spec.DateUnit | Spec.TimeUnit>
  >,
  ToStringRoundingOptionsWithFractionalSeconds: true satisfies Same<
    Temporal.ToStringRoundingOptionsWithFractionalSeconds<Spec.DateUnit | Spec.TimeUnit>,
    Spec.ToStringRoundingOptionsWithFractionalSeconds<Spec.DateUnit | Spec.TimeUnit>
  >,
  PlainDateToStringOptions: true satisfies Same<
    Temporal.PlainDateToStringOptions,
    Spec.PlainDateToStringOptions
  >,
  PlainDateToZonedDateTimeOptions: true satisfies Same<
    Temporal.PlainDateToZonedDateTimeOptions,
    Spec.PlainDateToZonedDateTimeOptions
  >,
  PlainDate: true satisfies Same<Temporal.PlainDate, Spec.PlainDate>,
  PlainDateConstructor: true satisfies Same<
    Temporal.PlainDateConstructor,
    Spec.PlainDateConstructor
  >,
  PlainTimeToStringOptions: true satisfies Same<
    Temporal.PlainTimeToStringOptions,
    Spec.PlainTimeToStringOptions
  >,
  PlainTime: true satisfies Same<Temporal.PlainTime, Spec.PlainTime>,
  PlainTimeConstructor: true satisfies Same<
    Temporal.PlainTimeConstructor,
    Spec.PlainTimeConstructor
  >,
  PlainDateTimeToStringOptions: true satisfies Same<
    Temporal.PlainDateTimeToStringOptions,
    Spec.PlainDateTimeToStringOptions
  >,
  PlainDateTime: true satisfies Same<Temporal.PlainDateTime, Spec.PlainDateTime>,
  PlainDateTimeConstructor: true satisfies Same<
    Temporal.PlainDateTimeConstructor,
    Spec.PlainDateTimeConstructor
  >,
  ZonedDateTimeToStringOptions: true satisfies Same<
    Temporal.ZonedDateTimeToStringOptions,
    Spec.ZonedDateTimeToStringOptions
  >,
  ZonedDateTimeFromOptions: true satisfies Same<
    Temporal.ZonedDateTimeFromOptions,
    Spec.ZonedDateTimeFromOptions
  >,
  ZonedDateTime: true satisfies Same<Temporal.ZonedDateTime, Spec.ZonedDateTime>,
  ZonedDateTimeConstructor: true satisfies Same<
    Temporal.ZonedDateTimeConstructor,
    Spec.ZonedDateTimeConstructor
  >,
  DurationRelativeToOptions: true satisfies Same<
    Temporal.DurationRelativeToOptions,
    Spec.DurationRelativeToOptions
  >,
  DurationRoundingOptions: true satisfies Same<
    Temporal.DurationRoundingOptions,
    Spec.DurationRoundingOptions
  >,
  DurationToStringOptions: true satisfies Same<
    Temporal.DurationToStringOptions,
    Spec.DurationToStringOptions
  >,
  DurationTotalOptions: true satisfies Same<
    Temporal.DurationTotalOptions,
    Spec.DurationTotalOptions
  >,
  DurationFormatOptions: true satisfies Same<
    Temporal.DurationFormatOptions,
    Spec.DurationFormatOptions
  >,
  Duration: true satisfies Same<Temporal.Duration, Spec.Duration>,
  DurationConstructor: true satisfies Same<Temporal.DurationConstructor, Spec.DurationConstructor>,
  InstantToStringOptions: true satisfies Same<
    Temporal.InstantToStringOptions,
    Spec.InstantToStringOptions
  >,
  Instant: true satisfies Same<Temporal.Instant, Spec.Instant>,
  InstantConstructor: true satisfies Same<Temporal.InstantConstructor, Spec.InstantConstructor>,
  PlainYearMonthToPlainDateOptions: true satisfies Same<
    Temporal.PlainYearMonthToPlainDateOptions,
    Spec.PlainYearMonthToPlainDateOptions
  >,
  PlainYearMonth: true satisfies Same<Temporal.PlainYearMonth, Spec.PlainYearMonth>,
  PlainYearMonthConstructor: true satisfies Same<
    Temporal.PlainYearMonthConstructor,
    Spec.PlainYearMonthConstructor
  >,
  PlainMonthDayToPlainDateOptions: true satisfies Same<
    Temporal.PlainMonthDayToPlainDateOptions,
    Spec.PlainMonthDayToPlainDateOptions
  >,
  PlainMonthDay: true satisfies Same<Temporal.PlainMonthDay, Spec.PlainMonthDay>,
  PlainMonthDayConstructor: true satisfies Same<
    Temporal.PlainMonthDayConstructor,
    Spec.PlainMonthDayConstructor
  >,
} as const;
