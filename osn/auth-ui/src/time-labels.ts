const label = (format: Intl.DateTimeFormat, unixSeconds: number): string =>
  Number.isFinite(unixSeconds) ? format.format(unixSeconds * 1000) : "Invalid Date";

/** "Nov 14, 2023", in the reader's own order ("14 Nov 2023" in en-GB). */
export function dayDate(unixSeconds: number): string {
  return label(
    new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" }),
    unixSeconds,
  );
}

/** "11/14/2023, 3:04:05 PM", in the reader's own order. */
export function dateTime(unixSeconds: number): string {
  return label(
    new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    }),
    unixSeconds,
  );
}

/** "3:04 PM", in the reader's own clock. */
export function clockTime(unixSeconds: number): string {
  return label(
    new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }),
    unixSeconds,
  );
}
