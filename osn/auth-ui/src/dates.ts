/**
 * Dates as a Settings row shows them: the day, never the time, except on a
 * session's row, where the time follows a day the words name (`daysAgoAt`):
 * when a device was last used matters more than when a passkey was. Internal
 * to this package.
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
// "3:04 PM" in the reader's own clock ("15:04" in en-GB), never seconds. Built
// once: a `toLocaleTimeString` call with options builds a formatter each time.
const clockTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * How many calendar days ago `unixSeconds` was, in words: "today",
 * "yesterday", "3 days ago", then "2 weeks ago", "5 months ago", "1 year ago"
 * — never "last week", which would read "Last used last week". Counted in the
 * reader's time zone, by calendar day, so 23:59 yesterday is "yesterday". A
 * time after `now` (a clock behind the server's) is "today".
 */
export function daysAgo(unixSeconds: number, now: Date = new Date()): string {
  return dayWords(calendarDaysAgo(unixSeconds, now));
}

/** `daysAgo`'s words for a count of calendar days. */
function dayWords(days: number): string {
  if (days < 7) return relativeDays.format(-days, "day");
  if (days < 30) return relativeCount.format(-Math.floor(days / 7), "week");
  // Twelve 30-day months come before 365 days: from there it is a year.
  const months = Math.floor(days / 30);
  if (months < 12) return relativeCount.format(-months, "month");
  return relativeCount.format(-Math.max(1, Math.floor(days / 365)), "year");
}

/**
 * Calendar days from `unixSeconds` to `now` in the reader's time zone: 0 today,
 * 1 yesterday. A time after `now` is 0.
 */
function calendarDaysAgo(unixSeconds: number, now: Date): number {
  const then = new Date(unixSeconds * 1000);
  const days = Math.round(
    (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) -
      Date.UTC(then.getFullYear(), then.getMonth(), then.getDate())) /
      DAY_MS,
  );
  return Math.max(0, days);
}

/**
 * A session's when: `daysAgo`'s words, then the time while they name one day
 * ("today at 3:04 PM", "yesterday at 9:12 AM", "6 days ago at 6:30 PM"), and
 * the words alone from a week back ("2 weeks ago"), where a time would name no
 * day.
 */
export function daysAgoAt(unixSeconds: number, now: Date = new Date()): string {
  const days = calendarDaysAgo(unixSeconds, now);
  const words = dayWords(days);
  return days < 7 ? `${words} at ${clockTime.format(unixSeconds * 1000)}` : words;
}

/** A row's "last used" line: how many days ago, never a time; "Never used" for none. */
export function lastUsedLine(unixSeconds: number | null): string {
  return unixSeconds === null ? "Never used" : `Last used ${daysAgo(unixSeconds)}`;
}
