import { isoToEpochMilliseconds } from "@shared/temporal/iso";

import { splitIso } from "./event-datetime";
import { dayOn, endDay } from "./event-times";
import type { EventRow } from "./events-store";

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("en-AU", { ...options, timeZone: "UTC" });
  return (day: string): string => formatter.format(isoToEpochMilliseconds(`${day}T00:00:00Z`));
};

/** "14 November", for a `YYYY-MM-DD` day. */
export const dayMonth = format({ day: "numeric", month: "long" });

const dayMonthYear = format({ day: "numeric", month: "long", year: "numeric" });

const weekday = format({ weekday: "long" });

/** "Saturday 14 November", for a `YYYY-MM-DD` day. */
export const dayInFull = (day: string): string => `${weekday(day)} ${dayMonth(day)}`;

/** "3 pm" or "3:30 pm", for an `HH:MM` clock time. */
export function clockWords(time: string): string {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  const past = minute === 0 ? "" : `:${String(minute).padStart(2, "0")}`;
  return `${hour % 12 || 12}${past} ${hour < 12 ? "am" : "pm"}`;
}

const clockOf = (value: string): string | null => {
  const { time } = splitIso(value);
  return time === "" ? null : clockWords(time);
};

type Times = Pick<EventRow, "startAt" | "endAt" | "timezone">;

/**
 * An event's hours as they are stored, on the clock of its own zone: "3 pm to
 * 5 pm", "6 pm to 1 am the next day", "6 pm to 10 am, 21 September". An end
 * that cannot be read is left out.
 */
export function eventHours(event: Times): string {
  const from = clockOf(event.startAt) ?? "No start time";
  const to = clockOf(event.endAt);
  const last = endDay(event);
  if (to === null || last === null) return from;
  if (last.daysAfter === 0) return `${from} to ${to}`;
  if (last.daysAfter === 1) return `${from} to ${to} the next day`;
  return `${from} to ${to}, ${dayMonth(last.date)}`;
}

/** An event's day and hours in one line, an end on another day named in full. */
export function eventWhen(event: Times): string {
  const day = dayOn(event.startAt);
  if (day === null) return "No date yet";
  const last = endDay(event);
  const to = clockOf(event.endAt);
  if (last === null || to === null || last.daysAfter === 0) {
    return `${dayInFull(day)}, ${eventHours(event)}`;
  }
  const from = clockOf(event.startAt) ?? "No start time";
  return `${dayInFull(day)}, ${from} to ${dayInFull(last.date)}, ${to}`;
}

/** One day of the events, or those with no date yet. */
export interface EventDay {
  /** `YYYY-MM-DD`; empty for the events with no real date. */
  key: string;
  title: string;
  weekday: string | null;
  events: EventRow[];
}

/**
 * The events by the day each starts on, days in order and each day's events in
 * the order given. Those whose start names no real day come last. A day carries
 * its year where the events fall in more than one.
 */
export function eventDays(events: readonly EventRow[]): EventDay[] {
  const byDay = new Map<string, EventRow[]>();
  for (const event of events) {
    const key = dayOn(event.startAt) ?? "";
    const held = byDay.get(key);
    if (held) held.push(event);
    else byDay.set(key, [event]);
  }
  const dated = [...byDay.keys()].filter((key) => key !== "").toSorted();
  const oneYear = new Set(dated.map((key) => key.slice(0, 4))).size <= 1;
  const days: EventDay[] = dated.map((key) => ({
    key,
    title: oneYear ? dayMonth(key) : dayMonthYear(key),
    weekday: weekday(key),
    events: byDay.get(key)!,
  }));
  const undated = byDay.get("");
  if (undated) days.push({ key: "", title: "No date yet", weekday: null, events: undated });
  return days;
}

/** "3 events over 2 days", "1 event on one day": what the page is headed by. */
export function eventCount(days: readonly EventDay[]): string {
  const events = days.reduce((sum, day) => sum + day.events.length, 0);
  if (events === 0) return "Events";
  const dated = days.filter((day) => day.key !== "").length;
  const counted = `${events} ${events === 1 ? "event" : "events"}`;
  if (dated === 0) return counted;
  return dated === 1 ? `${counted} on one day` : `${counted} over ${dated} days`;
}
