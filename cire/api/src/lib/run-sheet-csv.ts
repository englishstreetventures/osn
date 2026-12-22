import type { Temporal } from "@shared/temporal";

import { countedDay } from "./calendar-day";
import {
  formatInstantInZone,
  isEventInstant,
  parseWallTime,
  storedInstant,
  zoneOffsetAt,
} from "./event-time";
import { renderMentions, UNNAMED_MENTION } from "./mentions";
import type { RunOfShowLine, RunSheetEventItem, RunSheetItem, RunSheetTaskItem } from "./run-sheet";

/** The columns of `run-sheet.csv`. */
export const RUN_SHEET_CSV_HEADER = [
  "Starts",
  "Ends",
  "Time Zone",
  "Kind",
  "Item",
  "Event",
  "Venue",
  "Address",
  "Held By",
  "Status",
  "Notes",
] as const;

type Column = (typeof RUN_SHEET_CSV_HEADER)[number];

const rowOf = (cells: Partial<Record<Column, string>>): string[] =>
  RUN_SHEET_CSV_HEADER.map((column) => cells[column] ?? "");

interface Stamp {
  at: string;
  zone: string;
  date: string | null;
  time: string | null;
  offset: string | null;
}

const OFFSET = /[+-]\d{2}:\d{2}$/;

const zoneLabel = (zone: string, offset: string | null): string =>
  offset ? `${zone} (UTC${offset})` : zone;

function stampOf(text: string, zone: string): Stamp {
  const wall = parseWallTime(text);
  if (wall === null) {
    return { at: text, zone, date: countedDay(text) && text, time: null, offset: null };
  }
  const offset = OFFSET.exec(text)?.[0] ?? null;
  return {
    at: `${wall.date} ${wall.time}`,
    zone: zoneLabel(zone, offset),
    date: wall.date,
    time: wall.time,
    offset,
  };
}

function eventStamp(text: string, zone: string): Stamp {
  const at = isEventInstant(text) ? storedInstant(text) : null;
  return stampOf((at && formatInstantInZone(at, zone)) ?? text, zone);
}

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

const DAY_MINUTES = 1440;

const nextDay = (date: string): string | null =>
  countedDay(date)?.add({ days: 1 }).toString() ?? null;

function runOfShowRows(event: RunSheetEventItem, start: Stamp): string[][] {
  if (event.runOfShow.length === 0) return [];
  const zone = event.timezone;
  const from = start.time === null ? 0 : minutesOf(start.time);
  const after = (line: RunOfShowLine) => (minutesOf(line.time) - from + DAY_MINUTES) % DAY_MINUTES;
  const tomorrow = start.date === null ? null : nextDay(start.date);
  const clock = start.time ?? "00:00";
  const firstPass = start.date === null ? null : zoneOffsetAt(zone, start.date, clock);
  const dayOffset = firstPass && (start.offset ?? firstPass);
  const clocksChange = tomorrow !== null && zoneOffsetAt(zone, tomorrow, clock) !== dayOffset;
  return event.runOfShow
    .toSorted((a, b) => after(a) - after(b))
    .map((line) => {
      const date = minutesOf(line.time) < from ? tomorrow : start.date;
      const offset =
        clocksChange && date !== null ? zoneOffsetAt(zone, date, line.time) : dayOffset;
      return rowOf({
        Starts: date === null ? line.time : `${date} ${line.time}`,
        "Time Zone": zoneLabel(zone, offset),
        Kind: "Run of show",
        Item: line.label,
        Event: event.name,
      });
    });
}

function heldBy(hostIds: readonly string[], nameOf: (hostId: string) => string | null): string {
  const names = hostIds.flatMap((hostId) => nameOf(hostId) ?? []);
  const nameless = hostIds.length - names.length;
  if (nameless > 0) names.push(nameless === 1 ? UNNAMED_MENTION : `${nameless} co-hosts`);
  return names.join(", ");
}

function statusOf(task: RunSheetTaskItem): string {
  const status = task.status === "done" ? "Done" : "Open";
  return task.eventRemoved ? `${status} (event removed)` : status;
}

export interface RunSheetCsvInput {
  scope: "own" | "full";
  /** The run sheet's items, already narrowed to the reader and in its order. */
  items: readonly RunSheetItem[];
  /** The reader's own name, which an `own` file says it was made for. */
  readerName: string | null;
  /** The name of the person in a seat, or null when there is none to print. */
  nameOf: (hostId: string) => string | null;
  /** When the run sheet was read. */
  madeAt: Temporal.Instant;
  /** The most rows the file holds, its snapshot row not counted. */
  maxRows: number;
  /** The read stopped at its own limit, so tasks are missing already. */
  tasksCut: boolean;
}

function madeStamp(madeAt: Temporal.Instant, zones: ReadonlySet<string>): Stamp {
  const [shared] = zones;
  const local =
    zones.size === 1 && shared !== undefined ? formatInstantInZone(madeAt, shared) : null;
  if (local !== null && shared !== undefined) return stampOf(local, shared);
  return stampOf(madeAt.toString(), "UTC");
}

/** The file's rows, its snapshot row first, and whether it was cut. */
export interface RunSheetCsv {
  rows: string[][];
  cut: boolean;
}

/**
 * The run sheet as rows: a snapshot row saying when the file was made and what
 * it leaves out, then every event with its run of show after it, and every
 * task, in the live view's order. The snapshot row's clock is the one every
 * timed row shares, or UTC. Building stops one row past `maxRows`.
 *
 * Each row's times are on its own zone's clock, and the zone is named with its
 * offset, so a row still reads alone once a spreadsheet has sorted it. The
 * editor may store an event with another zone's offset, so its time is read on
 * the event's clock first, as the screen reads it. Text with no offset, or in a
 * zone that is not a real one, prints as the clock the organiser typed; a date
 * alone prints as the date, and text that is no time as itself. A run-of-show
 * item earlier on the clock than its event's start is the next day's, and one
 * in an hour the clocks repeat is in its event's own pass of it.
 */
export function runSheetCsvRows(input: RunSheetCsvInput): RunSheetCsv {
  const { scope, items, readerName, nameOf, madeAt, maxRows, tasksCut } = input;
  const eventNames = new Map(
    items.flatMap((item) => (item.kind === "event" ? [[item.id, item.name] as const] : [])),
  );
  const zones = new Set<string>();
  const rows: string[][] = [];
  for (const item of items) {
    if (rows.length > maxRows) break;
    if (item.kind === "event") {
      const start = eventStamp(item.startAt, item.timezone);
      if (start.time !== null) zones.add(item.timezone);
      rows.push(
        rowOf({
          Starts: start.at,
          Ends: eventStamp(item.endAt, item.timezone).at,
          "Time Zone": start.zone,
          Kind: "Event",
          Item: item.name,
          Venue: item.venueName ?? "",
          Address: item.address ?? "",
        }),
        ...runOfShowRows(item, start),
      );
      continue;
    }
    const start = item.runAt === null ? null : stampOf(item.runAt, item.runTimezone ?? "");
    if (start !== null && item.runTimezone !== null) zones.add(item.runTimezone);
    rows.push(
      rowOf({
        Starts: start?.at ?? "Any time on the day",
        "Time Zone": start?.zone,
        Kind: "Task",
        Item: item.title,
        Event: item.eventId === null ? "" : eventNames.get(item.eventId),
        "Held By": heldBy(item.assigneeHostIds, nameOf),
        Status: statusOf(item),
        Notes: renderMentions(item.notes ?? "", (hostId) => nameOf(hostId) ?? UNNAMED_MENTION),
      }),
    );
  }

  const cut = tasksCut || rows.length > maxRows;
  const made = madeStamp(madeAt, zones);
  const said = [
    "This file is a snapshot of the run sheet, made at this time. Later changes are not in it.",
    scope === "own" &&
      `It holds only the tasks given to ${readerName ?? "one co-host"} and their events, not the whole day.`,
    cut &&
      `It was cut at ${maxRows.toLocaleString("en-AU")} rows: tasks and events from any part of the day may be missing.`,
  ].filter((sentence) => sentence !== false);
  const snapshot = rowOf({
    Starts: made.at,
    "Time Zone": made.zone,
    Kind: "Snapshot",
    Item: said.join(" "),
  });
  return { rows: [snapshot, ...rows.slice(0, maxRows)], cut };
}
