const MS_PER_DAY = 24 * 60 * 60 * 1000;

function localDay(isoDate: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return null;
  const [, year, month, day] = m.map(Number);
  const date = new Date(year!, month! - 1, day);
  return date.getMonth() === month! - 1 && date.getDate() === day ? date : null;
}

/** Whole days from the local day `nowMs` falls on to `isoDate` (`YYYY-MM-DD`),
 *  negative once it has passed; `null` for a value that is not a real date,
 *  `2027-02-30` among them. */
export function daysUntil(isoDate: string, nowMs: number): number | null {
  const target = localDay(isoDate);
  if (!target) return null;
  const now = new Date(nowMs);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / MS_PER_DAY);
}

/** An event's day in full, "Saturday 19 June 2027", as the rail's wedding card
 *  gives it in its tooltip; a value that is not a date comes back as it is. */
export function formatEventDay(isoDate: string): string {
  const date = localDay(isoDate);
  if (!date) return isoDate;
  return new Intl.DateTimeFormat("en-AU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

/** A day in words: "Thursday 24 December", and its two parts for the collapsed
 *  rail's tile, "24" and "Dec". */
export interface TodayWords {
  full: string;
  day: string;
  month: string;
}

/** The local day `nowMs` falls on. */
export function todayWords(nowMs: number): TodayWords {
  const now = new Date(nowMs);
  const words = (parts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-AU", parts).format(now);
  return {
    full: words({ weekday: "long", day: "numeric", month: "long" }),
    day: words({ day: "numeric" }),
    month: words({ month: "long" }).slice(0, 3),
  };
}

/** The days left in words: "142" and "days to go", "1" and "day to go", or
 *  "Today" with no unit. */
export interface CountdownWords {
  figure: string;
  unit: string;
}

export function countdownWords(days: number): CountdownWords {
  if (days === 0) return { figure: "Today", unit: "" };
  return { figure: String(days), unit: days === 1 ? "day to go" : "days to go" };
}
