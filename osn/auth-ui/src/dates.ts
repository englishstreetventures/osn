/**
 * Dates as a Settings row shows them: the day, never the time. Internal to
 * this package.
 */

const DAY_MS = 86_400_000;

/** "Nov 14, 2023", in the reader's own order ("14 Nov 2023" in en-GB). */
export function dayDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// English, as the words around them are ("Last used …"): the reader's locale
// would put "vor 3 Tagen" inside an English line.
const relativeDays = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const relativeCount = new Intl.RelativeTimeFormat("en", { numeric: "always" });

/**
 * How many calendar days ago `unixSeconds` was, in words: "today",
 * "yesterday", "3 days ago", then "2 weeks ago", "5 months ago", "1 year ago"
 * — never "last week", which would read "Last used last week". Counted in the
 * reader's time zone, by calendar day, so 23:59 yesterday is "yesterday". A
 * time after `now` (a clock behind the server's) is "today".
 */
export function daysAgo(unixSeconds: number, now: Date = new Date()): string {
  const then = new Date(unixSeconds * 1000);
  const days = Math.round(
    (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) -
      Date.UTC(then.getFullYear(), then.getMonth(), then.getDate())) /
      DAY_MS,
  );
  if (days < 7) return relativeDays.format(-Math.max(0, days), "day");
  if (days < 30) return relativeCount.format(-Math.floor(days / 7), "week");
  // Twelve 30-day months come before 365 days: from there it is a year.
  const months = Math.floor(days / 30);
  if (months < 12) return relativeCount.format(-months, "month");
  return relativeCount.format(-Math.max(1, Math.floor(days / 365)), "year");
}

/** A row's "last used" line: how many days ago, never a time; "Never used" for none. */
export function lastUsedLine(unixSeconds: number | null): string {
  return unixSeconds === null ? "Never used" : `Last used ${daysAgo(unixSeconds)}`;
}
