import { type DateTimeParts, isDateOnly, joinIso, splitIso } from "./event-datetime";
import type { DraftEvent } from "./guest-event-draft";
import { isIsoTimestamp } from "./guest-validation";
import { zoneOffset } from "./timezones";

/** When an event is: its start and end as stored, and the zone both are in. */
export type EventTimes = Pick<DraftEvent, "startAt" | "endAt" | "timezone">;

const DAY_MS = 86_400_000;

function dayNumber(date: string): number | null {
  const at = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date) return null;
  return at / DAY_MS;
}

const dayOf = (days: number): string => new Date(days * DAY_MS).toISOString().slice(0, 10);

interface Read extends DateTimeParts {
  day: number;
}

function read(value: string): Read | null {
  if (!isDateOnly(value) && !isIsoTimestamp(value)) return null;
  const parts = splitIso(value);
  const day = dayNumber(parts.date);
  return day === null ? null : { ...parts, day };
}

/** The day a stored start or end names (`YYYY-MM-DD`), or null where it names no real one. */
export function dayOn(value: string): string | null {
  return read(value)?.date ?? null;
}

const workedOutDay = (start: Read, time: string): number =>
  time !== "" && time < start.time ? start.day + 1 : start.day;

/**
 * A day and clock time as they are stored, with the offset `zone` is on then.
 * A zone this browser cannot read leaves the offset the parts came with.
 */
export function stampIn(zone: string, parts: DateTimeParts): string {
  return joinIso({ ...parts, offset: zoneOffset(zone, parts.date, parts.time) ?? parts.offset });
}

/**
 * Move an event to `date` (`YYYY-MM-DD`): its start keeps its clock time, and
 * its end moves by as many days and keeps its own. An end that cannot be read
 * stays as it is. Where the old start names no day there is no distance to
 * keep, and the end's day is worked out as {@link endAtTime} does.
 */
export function moveDate(times: EventTimes, date: string): Pick<EventTimes, "startAt" | "endAt"> {
  const from = read(times.startAt);
  const startAt = stampIn(times.timezone, { ...splitIso(times.startAt), date });
  const to = read(startAt);
  const end = read(times.endAt);
  if (to === null || end === null) return { startAt, endAt: times.endAt };
  const day = from === null ? workedOutDay(to, end.time) : end.day + to.day - from.day;
  return { startAt, endAt: stampIn(times.timezone, { ...end, date: dayOf(day) }) };
}

/**
 * The end of an event whose end time is set to `time` (`HH:MM`): on the start's
 * day, or on the next when it is earlier on the clock than the start. An end
 * already on a later day than that was put there by the host, and keeps its
 * day; give an empty `endAt` to have the day worked out again.
 *
 * An empty `time` clears the end, except that one the host put on another day
 * keeps the bare day, which the draft reports as an end with no time. With no
 * day on the start there is nowhere to put the end, and it stays as it is.
 */
export function endAtTime(times: EventTimes, time: string): string {
  const start = read(times.startAt);
  if (start === null) return times.endAt;
  const end = read(times.endAt);
  const chosen = end !== null && end.day > workedOutDay(start, end.time);
  if (time === "" && !chosen) return "";
  return stampIn(times.timezone, {
    date: dayOf(chosen ? end.day : workedOutDay(start, time)),
    time,
    offset: start.offset,
  });
}

/**
 * Set the start's clock time to `time` (`HH:MM`, or `""` for none yet), and
 * work the end's day out again, unless the host put the end on another day or
 * it cannot be read. A start with no day cannot hold a time, and stays as it is.
 */
export function startAtTime(
  times: EventTimes,
  time: string,
): Pick<EventTimes, "startAt" | "endAt"> {
  const start = read(times.startAt);
  if (start === null) return { startAt: times.startAt, endAt: times.endAt };
  const startAt = stampIn(times.timezone, { ...start, time });
  const end = read(times.endAt);
  if (end === null || end.day > workedOutDay(start, end.time)) {
    return { startAt, endAt: times.endAt };
  }
  const day = workedOutDay({ ...start, time }, end.time);
  return { startAt, endAt: stampIn(times.timezone, { ...end, date: dayOf(day) }) };
}

/**
 * The day an event ends (`YYYY-MM-DD`), and how many days after its start that
 * is: 0 on the same day, 1 on the next, below 0 for an end before its start.
 * Null with no end, or where either cannot be read.
 */
export function endDay(times: EventTimes): { date: string; daysAfter: number } | null {
  const start = read(times.startAt);
  const end = read(times.endAt);
  if (start === null || end === null) return null;
  return { date: end.date, daysAfter: end.day - start.day };
}

/**
 * The end of an event the host puts on `date` (`YYYY-MM-DD`), its clock time
 * kept. With no date, the day is worked out from the clock again.
 */
export function endOnDay(times: EventTimes, date: string | null): string {
  const { time, offset } = splitIso(times.endAt);
  if (date === null) return endAtTime({ ...times, endAt: "" }, time);
  return stampIn(times.timezone, { date, time, offset });
}

/**
 * Whether the end stands on a day its clock time does not explain: a later one
 * than the clock gives, which the host chose, or one before the start.
 */
export function endsOnOwnDay(times: EventTimes): boolean {
  const start = read(times.startAt);
  const end = read(times.endAt);
  if (start === null || end === null) return false;
  return end.day < start.day || end.day > workedOutDay(start, end.time);
}

/** Whether an event's clock runs out before it starts, days counted. */
export function endsBeforeStart(times: EventTimes): boolean {
  const start = read(times.startAt);
  const end = read(times.endAt);
  if (start === null || end === null || end.time === "") return false;
  return end.day < start.day || (end.day === start.day && end.time < start.time);
}
