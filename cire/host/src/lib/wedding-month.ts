import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";

import { localDay, realDay } from "./days";
import { daysUntil } from "./event-day";
import { toLocalDateKey } from "./overview-agenda";
import type { WeddingSettings } from "./settings-store";

let monthAndYear: Intl.DateTimeFormat | undefined;

/** A wedding month (`YYYY-MM`) as the portal prints it, "June 2027"; a value
 *  that is not a month comes back as it is. */
export function formatMonth(month: string): string {
  const first = realDay(`${month}-01`);
  if (first === null) return month;
  monthAndYear ??= new Intl.DateTimeFormat("en-AU", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return monthAndYear.format(first);
}

/** The month it is now where the reader is (`YYYY-MM`). */
export function thisMonth(): string {
  return localDay(epochMilliseconds()).slice(0, 7);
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

/**
 * The day a wedding's tasks count from (`YYYY-MM-DD`), as cire-api works it out
 * (`weddingAnchorDay` in its `services/tasks.ts`). With a month it is the first
 * event day in or after it, or else the month's 1st; with none, the first event
 * day of all; `null` with neither. An event's day is the one it falls on where
 * it is held, and a start that is no real day is passed over.
 */
export function weddingAnchorDay(
  profile: Pick<WeddingSettings, "weddingMonth" | "weddingDate">,
  events: readonly { startAt: string }[],
): string | null {
  const month = monthOf(profile);
  const from = month === null ? "" : `${month}-01`;
  const days = events
    .map(({ startAt }) => startAt.slice(0, 10))
    .filter((day) => daysUntil(day, 0) !== null && day >= from)
    .toSorted();
  return days[0] ?? (from || null);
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
    const at = isoToEpochMilliseconds(event.startAt);
    if (first === null || date < first.date || (date === first.date && at < first.at)) {
      first = { name: event.name, date, at };
    }
  }
  return first && { name: first.name, date: first.date };
}

/** What a wedding counts to: an event `days` away, its month with no number,
 *  or `none` when it is known to have neither. */
export type WeddingCountdown =
  | (UpcomingEvent & { kind: "event"; days: number })
  | { kind: "month"; month: string }
  | { kind: "none" };

/** The one rule the Overview and the rail's card count by: the first event of
 *  any kind that has not passed, or else the wedding's month. `events` is
 *  `null` while they are unread or could not be read, and counts as none;
 *  the answer is `null` while no event is known and the settings are unread. */
export function weddingCountdown(input: {
  settings: Pick<WeddingSettings, "weddingMonth" | "weddingDate"> | null;
  events: readonly { name: string; startAt: string }[] | null;
  now: number;
}): WeddingCountdown | null {
  const event = firstUpcomingEvent(input.events ?? [], input.now);
  const days = event && daysUntil(event.date, input.now);
  if (event && days !== null) return { kind: "event", days, ...event };
  if (!input.settings) return null;
  const month = monthOf(input.settings);
  return month === null ? { kind: "none" } : { kind: "month", month };
}
