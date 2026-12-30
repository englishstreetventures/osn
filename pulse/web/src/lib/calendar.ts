import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";

import { authFetch, PULSE_API_URL } from "./auth";
import { clockLabel, localClock, localDaysBetween, localMidnight, timeLabel } from "./local-time";

const BASE_URL = PULSE_API_URL;

type EventStatus = "upcoming" | "ongoing" | "maybe_finished" | "finished" | "cancelled";

export interface CalendarEvent {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  venue: string | null;
  category: string | null;
  startTime: string;
  endTime: string | null;
  status: EventStatus;
  imageUrl: string | null;
  createdByProfileId: string;
  createdByName: string | null;
  createdByAvatar: string | null;
}

export interface CalendarEntry {
  event: CalendarEvent;
  /** Viewer's own RSVP status — drives the "confirm your maybe" prompt. */
  myStatus: "going" | "maybe" | null;
  isHost: boolean;
}

export async function fetchMyCalendar(limit = 50): Promise<CalendarEntry[]> {
  const res = await authFetch(`${BASE_URL}/events/calendar?limit=${limit}`).catch(() => null);
  if (!res?.ok) return [];
  const body = (await res.json()) as { entries?: CalendarEntry[] };
  return body.entries ?? [];
}

interface DayGroup {
  /** Local YYYY-MM-DD key, stable for keying the <For>. */
  key: string;
  /** Local midnight of the day, in epoch milliseconds. */
  midnight: number;
  /** Human label: "Today", "Tomorrow", a weekday, or a full date. */
  label: string;
  entries: CalendarEntry[];
}

/** An event's day in words, by the reader's calendar: "Today" until midnight. */
export function formatDayLabel(ms: number, now: number = epochMilliseconds()): string {
  const diff = localDaysBetween(ms, now);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff > 1 && diff < 7) return timeLabel(ms, { weekday: "long" }, "en-US");
  return timeLabel(ms, { weekday: "short", month: "short", day: "numeric" }, "en-US");
}

/** The three lines of a date stamp: month, day of the month and weekday. */
export function formatStampDate(ms: number) {
  return {
    month: timeLabel(ms, { month: "short" }, "en-US").toUpperCase(),
    day: localClock(ms)?.dayOfMonth,
    weekday: timeLabel(ms, { weekday: "short" }, "en-US").toUpperCase(),
  };
}

const formatClock = (iso: string): string =>
  clockLabel(isoToEpochMilliseconds(iso)).replace(":00 ", " ");

export function formatTimeRange(startISO: string, endISO: string | null): string {
  const start = formatClock(startISO);
  return endISO ? `${start} – ${formatClock(endISO)}` : start;
}

/**
 * Group calendar entries into per-day buckets. Input is assumed to already
 * be sorted ascending by start time (the API returns it that way); the
 * grouping preserves that order both across and within buckets.
 */
export function groupEntriesByDay(
  entries: CalendarEntry[],
  now: number = epochMilliseconds(),
): DayGroup[] {
  const groups: DayGroup[] = [];
  const index = new Map<string, DayGroup>();
  for (const entry of entries) {
    const start = isoToEpochMilliseconds(entry.event.startTime);
    const key = localClock(start)?.day ?? "";
    let group = index.get(key);
    if (!group) {
      const midnight = localMidnight(start);
      group = { key, midnight, label: formatDayLabel(midnight, now), entries: [] };
      index.set(key, group);
      groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
}
