import { isDateOnly, splitIso } from "./event-datetime";

const fmtCache = new Map<string, { dateFmt: Intl.DateTimeFormat; timeFmt: Intl.DateTimeFormat }>();

function getFormatters(timezone: string) {
  const cached = fmtCache.get(timezone);
  if (cached) return cached;
  const entry = {
    dateFmt: new Intl.DateTimeFormat("en-AU", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: timezone,
    }),
    timeFmt: new Intl.DateTimeFormat("en-AU", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: timezone,
    }),
  };
  fmtCache.set(timezone, entry);
  return entry;
}

function dateLabel(formatter: Intl.DateTimeFormat, at: Date): string {
  const parts = new Map(formatter.formatToParts(at).map(({ type, value }) => [type, value]));
  return `${parts.get("weekday")}, ${parts.get("day")} ${parts.get("month")} ${parts.get("year")}`;
}

/** "Sun, 14 Feb 2027" for a plain `YYYY-MM-DD` day, whatever zone the reader is in. */
export const formatDay = (day: string): string =>
  dateLabel(getFormatters("UTC").dateFmt, new Date(`${day}T00:00:00Z`));

function wallClock(value: string): string {
  const { date, time } = splitIso(value);
  if (date.length === 0) return value;
  return time.length === 0 ? date : `${date} ${time}`;
}

/**
 * "Sat, 14 Nov 2026 · 3:00 pm – 4:00 pm" — an event's start (and end, when it
 * has one) as wall-clock times in its own zone. The ZONE ITSELF is not included:
 * callers show it separately, because a row that lists several events in one
 * zone shouldn't repeat it on every line.
 *
 * An `endAt` of "" is the "no stated end" sentinel and renders as just the
 * start.
 */
export function formatEventWhen(startAt: string, endAt: string, timezone: string): string {
  const raw = () =>
    endAt.trim().length === 0 ? wallClock(startAt) : `${wallClock(startAt)} – ${wallClock(endAt)}`;

  const start = new Date(startAt);
  if (isDateOnly(startAt) || Number.isNaN(start.getTime())) return raw();

  try {
    const { dateFmt, timeFmt } = getFormatters(timezone);
    const end = endAt.trim().length === 0 || isDateOnly(endAt) ? null : new Date(endAt);
    const endLabel = end === null || Number.isNaN(end.getTime()) ? "" : ` – ${timeFmt.format(end)}`;
    return `${dateLabel(dateFmt, start)} · ${timeFmt.format(start)}${endLabel}`;
  } catch {
    return raw();
  }
}
