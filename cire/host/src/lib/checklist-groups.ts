import { TIMEFRAME_BUCKETS, type TimeframeBucket } from "./checklist-buckets";
import { SOON_DAYS } from "./due-dates";
import { daysUntil } from "./event-day";
import { toLocalDateKey } from "./overview-agenda";
import type { TaskRow } from "./tasks-store";

const BAND_DAYS = {
  "12m": 365,
  "9m": 270,
  "6m": 180,
  "3m": 90,
  "1m": 30,
  "2w": 14,
  week_of: 7,
  day_of: 0,
} satisfies Record<TimeframeBucket, number>;

const BANDS = TIMEFRAME_BUCKETS.map(({ key }) => key);
const isBand = (key: string): key is TimeframeBucket => Object.hasOwn(BAND_DAYS, key);

/** The first day of a band (`YYYY-MM-DD`), counted back from the wedding as
 *  cire-api dates a starter task (`STARTER_OFFSET_DAYS`); `null` for no
 *  wedding day, or a band nobody knows. */
export function bandStart(band: string, weddingDay: string | null): string | null {
  if (weddingDay === null || !isBand(band)) return null;
  const at = new Date(`${weddingDay}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() - BAND_DAYS[band]);
  return at.toISOString().slice(0, 10);
}

/** The band a due date falls in, or `null` with no wedding day. It is never
 *  `day_of`, which would list the task on the run sheet. */
export function bandOf(due: string, weddingDay: string | null): TimeframeBucket | null {
  if (weddingDay === null) return null;
  const begun = BANDS.filter((band) => band !== "day_of" && bandStart(band, weddingDay)! <= due);
  return begun.at(-1) ?? "12m";
}

/** What of a task is held as it was, so its row stays where the reader left it. */
export type HeldSpot = Partial<Pick<TaskRow, "dueAt" | "status" | "completedAt">>;

/** One later month (`YYYY-MM`) and its tasks. */
export interface MonthGroup {
  key: string;
  tasks: TaskRow[];
}

/** A checklist as the page lists it. Every task is in one place. */
export interface ChecklistGroups {
  late: TaskRow[];
  /** Due today and in the next {@link SOON_DAYS} days. */
  soon: TaskRow[];
  /** No date, and nothing to place it by that is still ahead. */
  undated: TaskRow[];
  months: MonthGroup[];
  /** By the month a task was due, the latest first, then by when it was finished. */
  done: TaskRow[];
}

const monthOfDay = (day: string) => day.slice(0, 7);
/** `due` is a day the page can place: set, and on the calendar. */
export const isReadable = (due: string | null, nowMs: number): due is string =>
  due !== null && daysUntil(due, nowMs) !== null;
const bandOrder = (task: TaskRow) => {
  const at = BANDS.findIndex((band) => band === task.timeframeBucket);
  return at === -1 ? BANDS.length : at;
};

interface Placed {
  task: TaskRow;
  spot: TaskRow;
  dated: boolean;
  day: string | null;
}

const byDay = (a: Placed, b: Placed) =>
  (a.day ?? "").localeCompare(b.day ?? "") ||
  bandOrder(a.task) - bandOrder(b.task) ||
  a.task.sortOrder - b.task.sortOrder;

const byMonthThenFinish = (a: Placed, b: Placed) =>
  monthOfDay(b.day ?? "").localeCompare(monthOfDay(a.day ?? "")) ||
  (b.spot.completedAt ?? -Infinity) - (a.spot.completedAt ?? -Infinity) ||
  0;

function place(task: TaskRow, spot: TaskRow, weddingDay: string | null, nowMs: number): Placed {
  const dated = isReadable(spot.dueAt, nowMs);
  return {
    task,
    spot,
    dated,
    day: dated ? spot.dueAt : bandStart(task.timeframeBucket, weddingDay),
  };
}

/**
 * Sort a checklist by when each task is due. A task with no date is listed by
 * the first day of its band, or under `undated` once that has passed. Within a
 * group the order is by day, then band, then the order tasks were added.
 *
 * `held` places a task by what it was, not what it is; the row handed back is
 * always the task as it is.
 */
export function checklistGroups(
  tasks: readonly TaskRow[],
  when: { weddingDay: string | null; nowMs: number; held?: ReadonlyMap<string, HeldSpot> },
): ChecklistGroups {
  const groups: ChecklistGroups = { late: [], soon: [], undated: [], months: [], done: [] };
  const months = new Map<string, TaskRow[]>();
  const placed = tasks.map((task) =>
    place(task, { ...task, ...when.held?.get(task.id) }, when.weddingDay, when.nowMs),
  );
  for (const { task, spot, dated, day } of placed.toSorted(byDay)) {
    if (spot.status === "done") continue;
    const days = day === null ? null : daysUntil(day, when.nowMs);
    if (day === null || days === null || (days < 0 && !dated)) groups.undated.push(task);
    else if (days < 0) groups.late.push(task);
    else if (days <= SOON_DAYS) groups.soon.push(task);
    else {
      const key = monthOfDay(day);
      const month = months.get(key);
      if (month) month.push(task);
      else months.set(key, [task]);
    }
  }
  groups.months = [...months].map(([key, rows]) => ({ key, tasks: rows }));
  groups.done = placed
    .filter(({ spot }) => spot.status === "done")
    .toSorted(byMonthThenFinish)
    .map(({ task }) => task);
  return groups;
}

const GROUPS = ["late", "soon", "undated"] as const;

/** Where a task can be listed: a group above the months, a month (`YYYY-MM`), or `done`. */
export type Place = (typeof GROUPS)[number] | "done" | (string & {});

/** The place is a line of its own that opens and closes, not a group above them. */
export const isLine = (place: Place): boolean => !GROUPS.some((group) => group === place);

const holds = (tasks: readonly TaskRow[], id: string) => tasks.some((task) => task.id === id);

/** Where a task is listed, or `null` when it is not. */
export function placeOfTask(groups: ChecklistGroups, id: string): Place | null {
  return (
    [...GROUPS, "done" as const].find((group) => holds(groups[group], id)) ??
    groups.months.find((month) => holds(month.tasks, id))?.key ??
    null
  );
}

/** One month up to the wedding, as the side column counts it. */
export interface MonthAhead<Event> {
  key: string;
  /** Tasks still to do. */
  open: number;
  tasks: TaskRow[];
  events: Event[];
}

/**
 * The months from this one to the wedding's that hold a task or an event, and
 * those two whether or not they do. This month takes every open task from
 * before it. An event is in the month it falls in where it is held.
 */
export function monthsAhead<Event extends { startAt: string }>(
  tasks: readonly TaskRow[],
  events: readonly Event[],
  when: { weddingDay: string | null; nowMs: number },
): MonthAhead<Event>[] {
  const today = toLocalDateKey(when.nowMs)!;
  const thisMonth = monthOfDay(today);
  const months = new Map<string, MonthAhead<Event>>();
  const monthAt = (key: string) => {
    const month = months.get(key) ?? { key, open: 0, tasks: [], events: [] };
    months.set(key, month);
    return month;
  };
  monthAt(thisMonth);
  if (when.weddingDay !== null && when.weddingDay >= today) monthAt(monthOfDay(when.weddingDay));

  const placed = tasks
    .map((task) => place(task, task, when.weddingDay, when.nowMs))
    .toSorted(byDay);
  for (const { task, day } of placed) {
    if (day === null) continue;
    const open = task.status === "open";
    const key = monthOfDay(day);
    if (!open && key < thisMonth) continue;
    const month = monthAt(key < thisMonth ? thisMonth : key);
    month.tasks.push(task);
    if (open) month.open += 1;
  }
  const upcoming = events
    .filter(({ startAt }) => isReadable(startAt.slice(0, 10), when.nowMs))
    .filter(({ startAt }) => startAt.slice(0, 10) >= today)
    .toSorted((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  for (const event of upcoming) monthAt(monthOfDay(event.startAt)).events.push(event);
  return [...months.values()].toSorted((a, b) => a.key.localeCompare(b.key));
}

/** Where the side column's month leads in the list: its own row, or else the
 *  first group that holds one of its tasks, Done last; `null` for nowhere. */
export function placeOfMonth(
  month: { key: string; tasks: readonly TaskRow[] },
  groups: ChecklistGroups,
): Place | null {
  if (groups.months.some(({ key }) => key === month.key)) return month.key;
  const places = [...GROUPS, "done"] as const;
  return places.find((group) => month.tasks.some(({ id }) => holds(groups[group], id))) ?? null;
}

const monthName = new Intl.DateTimeFormat("en-AU", { month: "long", timeZone: "UTC" });

/** A month's name, with its year from twelve months ahead: "June", "June 2099". */
export function monthWords(key: string, nowMs: number): string {
  const [year = 0, month = 1] = key.split("-").map(Number);
  const now = new Date(nowMs);
  const ahead = (year - now.getFullYear()) * 12 + month - 1 - now.getMonth();
  const name = monthName.format(new Date(Date.UTC(year, month - 1)));
  return ahead < 12 ? name : `${name} ${year}`;
}
