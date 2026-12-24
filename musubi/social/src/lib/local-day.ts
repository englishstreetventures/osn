import { localTimeZone, Temporal } from "@shared/temporal";

/** A day in the reader's zone, with no clock time. */
export interface LocalDay {
  /** In the reader's locale: "Monday, 7 December 2026". */
  readonly words: string;
  /** For `<time datetime>`: "2026-12-07". */
  readonly date: string;
}

/**
 * The day a unix time falls on in the reader's zone. The day is the instant's
 * own, so it never starts after the instant, and the day before it ends
 * before the instant.
 */
export function localDay(unixSeconds: number): LocalDay {
  const milliseconds = Math.trunc(unixSeconds * 1_000);
  return {
    words: new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(milliseconds),
    date: Temporal.Instant.fromEpochMilliseconds(milliseconds)
      .toZonedDateTimeISO(localTimeZone())
      .toPlainDate()
      .toString(),
  };
}
