const LOCALE = "en-AU";
const short = new Intl.DateTimeFormat(LOCALE, { month: "short" });
const long = new Intl.DateTimeFormat(LOCALE, { month: "long" });

/** The twelve months, as a tile prints each and as it is said. */
export const MONTHS = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1).padStart(2, "0"),
  short: short.format(new Date(2000, i, 1)).slice(0, 3),
  long: long.format(new Date(2000, i, 1)),
}));

const LAST_MONTH_OF_THIS_YEAR = 7;

/** Where a month (`YYYY-MM`) falls in its year, 0 to 11. */
export const indexOf = (month: string): number => Number(month.slice(5, 7)) - 1;

/** The year to look for a month in first: this one until July, then the next. */
export const firstYear = (now: string): string =>
  String(Number(now.slice(0, 4)) + (indexOf(now) + 1 > LAST_MONTH_OF_THIS_YEAR ? 1 : 0));

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "6 months to go" from the month it is `now`, or null once the month has passed. */
export function timeToGo(month: string, now: string): string | null {
  const years = Number(month.slice(0, 4)) - Number(now.slice(0, 4));
  const n = years * 12 + indexOf(month) - indexOf(now);
  if (n < 0) return null;
  if (n === 0) return "This month";
  if (n < 24) return `${plural(n, "month")} to go`;
  const whole = plural(Math.floor(n / 12), "year");
  return n % 12 === 0 ? `${whole} to go` : `${whole} and ${plural(n % 12, "month")} to go`;
}
