import { toLocalDateKey } from "./overview-agenda";
import type { WeddingSettings } from "./settings-store";

/** A wedding month (`YYYY-MM`) as the portal prints it, "June 2027"; a value
 *  that is not a month comes back as it is. */
export function formatMonth(month: string): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return month;
  return new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric" }).format(
    new Date(Number(m[1]), Number(m[2]) - 1, 1),
  );
}

/** The wedding's month (`YYYY-MM`), or null while it is not decided. An API
 *  from before the month answers a date alone, whose month it is. */
export function monthOf(
  profile: Pick<WeddingSettings, "weddingMonth" | "weddingDate">,
): string | null {
  // DEFER: weddingDate is read where weddingMonth is missing until englishstreetventures/osn#2979 lands.
  return profile.weddingMonth ?? profile.weddingDate?.slice(0, 7) ?? null;
}

// DEFER: legacyDate gives the weddingDate sent beside weddingMonth until englishstreetventures/osn#2979 lands.
/** The date to send beside `month`: `givenDate`, the one the API last
 *  answered, while it is in that month, or else the month's 1st. */
export function legacyDate(month: string | null, givenDate: string | null): string | null {
  if (month === null) return null;
  return givenDate?.slice(0, 7) === month ? givenDate : `${month}-01`;
}

/** The event a countdown counts to, and its day (`YYYY-MM-DD`). */
export interface UpcomingEvent {
  name: string;
  date: string;
}

/** The earliest event today or later, or null when there is none. Its day is
 *  the one it falls on where the reader is, as the agenda counts; an event
 *  whose start time cannot be read is passed over. */
export function firstUpcomingEvent(
  events: readonly { name: string; startAt: string }[],
  nowMs: number,
): UpcomingEvent | null {
  const today = toLocalDateKey(nowMs);
  if (today === null) return null;
  let first: (UpcomingEvent & { at: number }) | null = null;
  for (const event of events) {
    const date = toLocalDateKey(event.startAt);
    if (date === null || date < today) continue;
    const at = new Date(event.startAt).getTime();
    if (first === null || date < first.date || (date === first.date && at < first.at)) {
      first = { name: event.name, date, at };
    }
  }
  return first && { name: first.name, date: first.date };
}
