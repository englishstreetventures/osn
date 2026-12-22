import { dayHeading, offsetPhrase, type ZonedTime, zonedTime } from "./run-sheet-display";
import type { RunSheetEventItem, RunSheetItem, RunSheetTaskItem } from "./run-sheet-store";

/** One item with its times on its own clock. `when` is null for a task at any
 *  time on the day, and for an event whose start names no moment. */
export interface Row {
  item: RunSheetItem;
  when: ZonedTime | null;
  until: ZonedTime | null;
}

/** The rows under one heading: a local date, or "Any time on the day". */
export interface Day {
  key: string;
  heading: string;
  /** The short zone names its times are in; empty for untimed rows. */
  zones: string[];
  rows: Row[];
}

function rowOf(item: RunSheetItem): Row {
  if (item.kind === "event") {
    return {
      item,
      when: zonedTime(item.startAt, item.timezone),
      until: item.endAt ? zonedTime(item.endAt, item.timezone) : null,
    };
  }
  return { item, when: item.runAt ? zonedTime(item.runAt, item.runTimezone) : null, until: null };
}

/** The run sheet's items under the local date each falls on, in the order
 *  given, with untimed ones last. The screen and the printed page both group
 *  the day here. */
export function daysOf(items: readonly RunSheetItem[]): Day[] {
  const byDate = new Map<string, Row[]>();
  const anyTime: Row[] = [];
  for (const item of items) {
    const row = rowOf(item);
    if (row.when === null) {
      anyTime.push(row);
      continue;
    }
    const rows = byDate.get(row.when.date);
    if (rows) rows.push(row);
    else byDate.set(row.when.date, [row]);
  }
  const days: Day[] = [...byDate].map(([date, rows]) => ({
    key: date,
    heading: dayHeading(date),
    zones: [...new Set(rows.map((row) => row.when!.zone))],
    rows,
  }));
  if (anyTime.length > 0) {
    days.push({ key: "any", heading: "Any time on the day", zones: [], rows: anyTime });
  }
  return days;
}

/** The line that says which clock a day's times are on; null when none is. */
export function zoneLine(day: Day): string | null {
  if (day.zones.length === 0) return null;
  return day.zones.length > 1 ? "Each time on its own clock" : `Times in ${day.zones[0]}`;
}

/** The short day an end falls on, "Sun", when it is not the start's; else null. */
export function endDay(row: Row): string | null {
  if (row.until === null || row.until.date === row.when?.date) return null;
  return row.until.day.split(" ")[0]!;
}

/** An event's venue and address on one line, `""` when it has neither. */
export const placeOf = (event: RunSheetEventItem): string =>
  [event.venueName, event.address].filter((part) => part !== null).join(" · ");

/** Each event's name by its id, for the tasks linked to it. */
export const eventNamesOf = (items: readonly RunSheetItem[]): Map<string, string> =>
  new Map(
    items
      .filter((item): item is RunSheetEventItem => item.kind === "event")
      .map((event) => [event.id, event.name]),
  );

/** Where a task that follows an event sits against it, "1 hr before Ceremony";
 *  null when it follows none on the sheet. */
export function linkedPhrase(
  task: RunSheetTaskItem,
  eventNames: ReadonlyMap<string, string>,
): string | null {
  const { eventId, runOffsetMinutes } = task;
  if (!task.anchored || eventId === null || runOffsetMinutes === null) return null;
  const name = eventNames.get(eventId);
  return name === undefined ? null : offsetPhrase(runOffsetMinutes, name);
}

/** The one IANA zone every timed row is in, or null when there are several,
 *  none, or a time whose zone is not stated. Compares the zones themselves:
 *  two zones can share a short name. */
export function sharedZone(days: readonly Day[]): string | null {
  const zones = new Set(
    days
      .flatMap((day) => day.rows)
      .filter((row) => row.when !== null)
      .map(({ item }) => (item.kind === "event" ? item.timezone : item.runTimezone)),
  );
  return zones.size === 1 ? [...zones][0]! : null;
}
