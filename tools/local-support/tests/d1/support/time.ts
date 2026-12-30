import { Temporal } from "@shared/temporal";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const now = (): number => Temporal.Now.instant().epochMilliseconds;

const today = (): Temporal.PlainDate => Temporal.Now.plainDateISO("UTC");

const startOf = (day: Temporal.PlainDate): number => day.toZonedDateTime("UTC").epochMilliseconds;

/** When this UTC day began. */
export const dayStart = (): number => startOf(today());

/** The UTC day `days` after today, `YYYY-MM-DD`. */
export const dayFromNow = (days: number): string => today().add({ days }).toString();

/** The UTC day 12 months before the one `days` after today, or `earlier` days before that one, and when it began. */
export const aYearBefore = (
  days: number,
  earlier = 0,
): { readonly day: string; readonly start: number } => {
  const day = today().add({ days }).subtract({ months: 12 }).subtract({ days: earlier });
  return { day: day.toString(), start: startOf(day) };
};

/** This moment, 12 months ago. */
export const aYearAgo = (): number =>
  Temporal.Now.zonedDateTimeISO("UTC").subtract({ months: 12 }).epochMilliseconds;

/** When the next UTC hour begins. */
export const nextHour = (): number => (Math.floor(now() / HOUR) + 1) * HOUR;

/** The name of the UTC hour that holds `at`, `YYYY-MM-DDTHH`. */
export const hourName = (at: number): string =>
  Temporal.Instant.fromEpochMilliseconds(at).toString().slice(0, 13);

/** Which UTC hour this is. */
export const hourNow = (): number => Math.floor(now() / HOUR);

const MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");

/** What a customer cites for Cire's emails on `day`. */
export const codeOf = (day: string): string => {
  const [, month = "", date = ""] = day.split("-");
  return `MAIL-${date}${MONTHS[Number(month) - 1]}`;
};
