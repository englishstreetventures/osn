import { Temporal } from "@shared/temporal";

import { countedDay, isCountedDay } from "./calendar-day";
import { canonicalTimeZone } from "./rsvp-deadline";

const WALL_TIME_RE =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/** The local date + time a Start/End cell names. */
interface WallTime {
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`. */
  time: string;
  /** `SS` — "00" when the cell gave no seconds. */
  seconds: string;
}

const CLOCK_RE = /^(?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d|24:00:00)$/;

const isClock = ({ time, seconds }: Omit<WallTime, "date">): boolean =>
  CLOCK_RE.test(`${time}:${seconds}`);

function wallClock({ date, time, seconds }: WallTime): Temporal.PlainDateTime | null {
  const day = countedDay(date);
  if (day === null || !isClock({ time, seconds })) return null;
  return day.toPlainDateTime().add({
    hours: Number(time.slice(0, 2)),
    minutes: Number(time.slice(3)),
    seconds: Number(seconds),
  });
}

/**
 * Split a Start/End cell into the local date + time it names, or null when it
 * isn't a timestamp at all.
 *
 * ANY OFFSET IN THE CELL IS IGNORED, including a `Z`. The Timezone column is
 * authoritative — that is the whole point of asking for a zone — so a cell that
 * says `15:00+10:00` for a Sydney event means three o'clock in Sydney, and the
 * `+10:00` (wrong for November) is dropped rather than believed. The alternative
 * — resolving the offset to an instant and re-expressing it in the zone — would
 * quietly move the ceremony to 4pm, which is exactly the class of bug the
 * wall-clock model exists to end.
 *
 * Only the zero-padded shape is read, because everything downstream (the
 * retention sweep's lexical `YYYY-MM-DD` comparison, the offset stamp below)
 * assumes it. A day past its month's end counts on into the next, and `24:00`
 * is the next midnight; both are kept as typed.
 */
export function parseWallTime(value: string): WallTime | null {
  const m = WALL_TIME_RE.exec(value.trim());
  if (!m) return null;
  const [, date, time, seconds = "00"] = m;
  const wall = { date: date!, time: time!, seconds };
  return isCountedDay(wall.date) && isClock(wall) ? wall : null;
}

const INSTANT_OFFSET_RE = /(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/;

/**
 * Whether a Start/End can be stored as it was sent, by a door that does not
 * stamp the offset itself (the editor's): a wall clock {@link parseWallTime}
 * reads, ending in a UTC offset, with nothing around it.
 *
 * Each clause serves a reader. The guest site and the run sheet read the value
 * as an instant, which needs the offset. The event order (`lib/event-order.ts`)
 * and the guest-data retention sweep compare its leading `YYYY-MM-DD` as text,
 * which needs the date first: `parseWallTime` trims, so the
 * no-surrounding-space clause is this function's own.
 *
 * It does not check that the offset is the one the event's zone is on at that
 * wall clock. The sheet door derives it ({@link stampEventOffset}); the
 * organiser portal's drawer stamps the same one before it sends.
 */
export function isEventInstant(value: string): boolean {
  return value === value.trim() && parseWallTime(value) !== null && INSTANT_OFFSET_RE.test(value);
}

function formatOffsetMinutes(minutes: number): string {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${sign}${hh}:${mm}`;
}

const STORED_RE =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/i;

/**
 * The moment a stored Start, End or task time names, or null when it names
 * none. It never throws: a row may hold any text an older door let in.
 *
 * It reads every ISO shape such a row can hold: an offset with or without its
 * colon, a space for the `T`, any number of fraction digits (three are kept),
 * `24:00`, and a day past its month's end. A time with no offset, and a date
 * alone, are read in UTC.
 */
export function storedInstant(text: string): Temporal.Instant | null {
  const m = STORED_RE.exec(text);
  if (!m) return null;
  const [, date, time = "00:00", seconds = "00", fraction = "0", offset = "Z"] = m;
  const wall = wallClock({ date: date!, time, seconds });
  return wall && Temporal.Instant.from(`${wall.toString()}.${fraction.slice(0, 3)}${offset}`);
}

const canonicalZoneCache = new Map<string, string>();

const MAX_ZONE_NAME_LENGTH = 64;

function resolveTimeZone(zone: string): string | null {
  if (zone.length > MAX_ZONE_NAME_LENGTH) return null;
  const key = zone.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const cached = canonicalZoneCache.get(key);
  if (cached) return cached;
  const canonical = canonicalTimeZone(zone);
  if (canonical !== null) canonicalZoneCache.set(key, canonical);
  return canonical;
}

/** Is `zone` a real IANA zone this runtime can resolve? The memoized twin of
 *  `lib/rsvp-deadline.ts`'s `isValidTimeZone`, for this module's hot import
 *  path — see {@link resolveTimeZone}. Also rejects the fixed-offset spellings
 *  `Intl` accepts ("+10:00", "UTC+10"), which never apply DST. */
export function isKnownTimeZone(zone: string): boolean {
  return resolveTimeZone(zone) !== null;
}

/**
 * The UTC offset (`+HH:MM` / `-HH:MM`) that `zone` is on for a given WALL-CLOCK
 * date + time — the answer to "the ceremony is at 3pm in Sydney on 14 November;
 * what offset does that timestamp carry?". Null when the date/time is malformed
 * or `zone` is not a real IANA zone (INCLUDING a fixed-offset pseudo-zone like
 * `"+10:00"`, which would answer with a DST-blind constant and reinstate the bug
 * this whole model exists to end).
 *
 * On the two nights a year the clocks change, the wall clock can name two
 * moments or none. Both answers are Temporal's `compatible`, in every zone:
 *  - an hour the clocks REPEAT is its first pass;
 *  - an hour they SKIP moves forward by the length of the gap, so the offset is
 *    the one before the change and the clock the organiser typed is kept.
 *
 * Null too where the zone was not whole minutes from UTC, as before standard
 * time: a year mistyped as 1026 has no offset this shape can write.
 */
export function zoneOffsetAt(zone: string, date: string, time: string): string | null {
  const canonical = resolveTimeZone(zone);
  if (canonical === null) return null;
  const wall = wallClock({ date, time, seconds: "00" });
  if (wall === null) return null;
  const moment = wall.toZonedDateTime(canonical, { disambiguation: "compatible" });
  const minutes =
    (wall.toZonedDateTime("UTC").epochMilliseconds - moment.epochMilliseconds) / 60_000;
  return Number.isInteger(minutes) ? formatOffsetMinutes(minutes) : null;
}

/**
 * An INSTANT read on `zone`'s clock, in the canonical stored shape
 * `YYYY-MM-DDTHH:MM:SS±HH:MM`, the offset being the one the zone is on at that
 * instant. The other direction from {@link zoneOffsetAt}: no ambiguity to
 * resolve, because an instant has exactly one reading on any clock. Null when
 * `zone` is not a real IANA zone, or was not whole minutes from UTC then.
 */
export function formatInstantInZone(at: Temporal.Instant, zone: string): string | null {
  const canonical = resolveTimeZone(zone);
  if (canonical === null) return null;
  const local = at.toZonedDateTimeISO(canonical);
  if (!Number.isInteger(local.offsetNanoseconds / 60e9)) return null;
  return `${local.toPlainDateTime().toString({ smallestUnit: "second" })}${local.offset}`;
}

/**
 * Stamp a Start/End cell with the offset its ZONE is on for that wall clock,
 * producing the canonical stored shape `YYYY-MM-DDTHH:MM:SS±HH:MM`.
 *
 * Seconds are preserved when the cell gave them (so a full-fidelity export →
 * re-import round trip is byte-stable) and default to `:00` otherwise, matching
 * what the editor's drawer emits.
 *
 * A blank value passes straight through — `endAt: ""` is the "no stated end"
 * sentinel, not a timestamp. A value that isn't a timestamp, or a zone this
 * runtime can't resolve, also passes through untouched: the callers validate
 * both first, so reaching either branch means someone bypassed the front door,
 * and mangling the value would be worse than storing it as given.
 */
export function stampEventOffset(value: string, zone: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) return "";
  const wall = parseWallTime(trimmed);
  if (wall === null) return trimmed;
  const offset = zoneOffsetAt(zone, wall.date, wall.time);
  if (offset === null) return trimmed;
  return `${wall.date}T${wall.time}:${wall.seconds}${offset}`;
}

/**
 * {@link stampEventOffset} for a Start/End read back from a before-image. Its
 * offset stands when the zone was on it at that wall clock, which is how a time
 * in an hour the clocks repeat keeps the pass it was stored with. One the zone
 * was not on, or a time stored with none, is stamped.
 */
export function restoreEventOffset(value: string, zone: string): string {
  const at = INSTANT_OFFSET_RE.test(value) ? storedInstant(value) : null;
  const stored = at && formatInstantInZone(at, zone);
  return stored && formatWallTime(stored) === formatWallTime(value)
    ? stored
    : stampEventOffset(value, zone);
}

/**
 * The organiser-facing spelling of a stored timestamp: the wall clock, with the
 * derived offset stripped back off (`2026-11-14T15:00:00+11:00` →
 * `2026-11-14T15:00`).
 *
 * This is what every CSV export writes into a `Start` / `End` cell, so an export
 * → edit → re-import round trip speaks the same wall-clock + zone language the
 * template and the editor do, and {@link stampEventOffset} puts the offset back.
 * Seconds are dropped when they're `:00` (they always are, in practice) and kept
 * otherwise, so no information is lost. A value that isn't a timestamp is
 * returned verbatim — an export must show what is actually stored.
 */
export function formatWallTime(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) return "";
  const wall = parseWallTime(trimmed);
  if (wall === null) return trimmed;
  return wall.seconds === "00"
    ? `${wall.date}T${wall.time}`
    : `${wall.date}T${wall.time}:${wall.seconds}`;
}
