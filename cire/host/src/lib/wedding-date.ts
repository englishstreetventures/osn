const MS_PER_DAY = 24 * 60 * 60 * 1000;

function localDay(isoDate: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** Whole days from the local day `nowMs` falls on to `isoDate` (`YYYY-MM-DD`),
 *  negative once it has passed; `null` for a value that is not a date. */
export function daysUntil(isoDate: string, nowMs: number): number | null {
  const target = localDay(isoDate);
  if (!target) return null;
  const now = new Date(nowMs);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / MS_PER_DAY);
}

/** An event's day in full, "Saturday 19 June 2027", as the rail's wedding card
 *  gives it in its tooltip; a value that is not a date comes back as it is. */
export function formatWeddingDate(isoDate: string): string {
  const date = localDay(isoDate);
  if (!date) return isoDate;
  return new Intl.DateTimeFormat("en-AU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

/** A day count in words: "142" and "days to go", "1" and "day ago", or
 *  "Today" with no unit. */
export interface CountdownWords {
  figure: string;
  unit: string;
}

export function countdownWords(days: number): CountdownWords {
  if (days === 0) return { figure: "Today", unit: "" };
  const count = Math.abs(days);
  return {
    figure: String(count),
    unit: `${count === 1 ? "day" : "days"} ${days > 0 ? "to go" : "ago"}`,
  };
}
