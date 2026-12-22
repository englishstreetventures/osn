import { storedInstant } from "./event-time";
import type { DerivedRunTime } from "./run-time";

/** One item of an event's run of show: an `HH:MM` on the event's own clock
 *  and what happens then. */
export interface RunOfShowLine {
  time: string;
  label: string;
}

/** An event as the run sheet reads it. */
export interface RunSheetEventRow {
  id: string;
  name: string;
  startAt: string;
  endAt: string;
  timezone: string;
  venueName: string | null;
  address: string | null;
  sortOrder: number;
  /** The event's run of show, in the organiser's order. */
  runOfShow: readonly RunOfShowLine[];
}

/** A task as the run sheet reads it: its time already derived. */
export interface RunSheetTaskRow extends DerivedRunTime {
  id: string;
  title: string;
  notes: string | null;
  status: "open" | "done";
  sortOrder: number;
  assigneeHostIds: readonly string[];
}

export interface RunSheetEventItem {
  kind: "event";
  id: string;
  name: string;
  startAt: string;
  endAt: string;
  timezone: string;
  venueName: string | null;
  address: string | null;
  /** In the organiser's order: the portal reads it from the event's start, as
   *  the guest's sheet does. */
  runOfShow: RunOfShowLine[];
}

export interface RunSheetTaskItem extends DerivedRunTime {
  kind: "task";
  id: string;
  title: string;
  notes: string | null;
  status: "open" | "done";
  assigneeHostIds: string[];
}

export type RunSheetItem = RunSheetEventItem | RunSheetTaskItem;

function projectEvent(row: RunSheetEventRow): RunSheetEventItem {
  return {
    kind: "event",
    id: row.id,
    name: row.name,
    startAt: row.startAt,
    endAt: row.endAt,
    timezone: row.timezone,
    venueName: row.venueName,
    address: row.address,
    runOfShow: row.runOfShow.map((line) => ({ time: line.time, label: line.label })),
  };
}

function projectTask(row: RunSheetTaskRow): RunSheetTaskItem {
  return {
    kind: "task",
    id: row.id,
    title: row.title,
    notes: row.notes,
    status: row.status,
    runAt: row.runAt,
    runTimezone: row.runTimezone,
    eventId: row.eventId,
    runOffsetMinutes: row.runOffsetMinutes,
    anchored: row.anchored,
    eventRemoved: row.eventRemoved,
    assigneeHostIds: [...row.assigneeHostIds],
  };
}

interface Placed {
  band: 0 | 1 | 2;
  at: number;
  kind: 0 | 1;
  sortOrder: number;
  id: string;
  item: RunSheetItem;
}

function place(time: string | null, kind: 0 | 1, sortOrder: number, item: RunSheetItem): Placed {
  if (time === null) return { band: 2, at: 0, kind, sortOrder, id: item.id, item };
  const at = storedInstant(time)?.epochMilliseconds;
  if (at === undefined) return { band: 1, at: 0, kind, sortOrder: 0, id: item.id, item };
  return { band: 0, at, kind, sortOrder, id: item.id, item };
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function compare(a: Placed, b: Placed): number {
  if (a.band !== b.band) return a.band - b.band;
  if (a.band === 1) return byId(a.id, b.id);
  if (a.at !== b.at) return a.at - b.at;
  if (a.kind !== b.kind) return a.kind - b.kind;
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return byId(a.id, b.id);
}

/** The run sheet's events and tasks, in its order, as their answers. */
export function orderRunSheet(
  events: readonly RunSheetEventRow[],
  tasks: readonly RunSheetTaskRow[],
): RunSheetItem[] {
  return [
    ...events.map((row) => place(row.startAt, 0, row.sortOrder, projectEvent(row))),
    ...tasks.map((row) => place(row.runAt, 1, row.sortOrder, projectTask(row))),
  ]
    .toSorted(compare)
    .map((placed) => placed.item);
}
