import {
  epochMillisecondsToIso,
  epochMillisecondsToLocalIso,
  isoToEpochMilliseconds,
} from "@shared/temporal/iso";

const DAY_MS = 86_400_000;

interface LocalClock {
  /** `YYYY-MM-DD`. */
  readonly day: string;
  readonly dayOfMonth: number;
  readonly hour: number;
  readonly minute: number;
}

/** What the reader's own calendar and clock show at an epoch time; null for `NaN`. */
export function localClock(ms: number): LocalClock | null {
  if (Number.isNaN(ms)) return null;
  const [day = "", time = ""] = epochMillisecondsToLocalIso(ms).split("T");
  return {
    day,
    dayOfMonth: Number(day.slice(-2)),
    hour: Number(time.slice(0, 2)),
    minute: Number(time.slice(3, 5)),
  };
}

/** The time as `7:05 PM` on the reader's clock; blank for `NaN`. */
export function clockLabel(ms: number): string {
  const at = localClock(ms);
  if (!at) return "";
  const minute = String(at.minute).padStart(2, "0");
  return `${at.hour % 12 || 12}:${minute} ${at.hour >= 12 ? "PM" : "AM"}`;
}

/**
 * An epoch time in words. Blank for `NaN`, on which `Intl.DateTimeFormat`
 * throws.
 */
export function timeLabel(
  ms: number,
  options: Intl.DateTimeFormatOptions,
  locale?: string,
): string {
  return Number.isNaN(ms) ? "" : new Intl.DateTimeFormat(locale, options).format(ms);
}

const utcMidnight = (day: string): number => isoToEpochMilliseconds(`${day}T00:00:00Z`);

/** Midnight on the reader's clock, `days` days after the day `ms` falls on. */
export function localMidnight(ms: number, days = 0): number {
  const at = localClock(ms);
  if (!at) return Number.NaN;
  const day = epochMillisecondsToIso(utcMidnight(at.day) + days * DAY_MS);
  return isoToEpochMilliseconds(day.slice(0, -1));
}

/** How many calendar days `ms` is after `from` for the reader; `NaN` if either is. */
export function localDaysBetween(ms: number, from: number): number {
  const [at, start] = [localClock(ms), localClock(from)];
  return at && start ? (utcMidnight(at.day) - utcMidnight(start.day)) / DAY_MS : Number.NaN;
}
