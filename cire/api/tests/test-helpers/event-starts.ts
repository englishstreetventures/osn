import { BOOTSTRAP_WEDDING_ID, type events } from "@cire/db";

type EventValues = typeof events.$inferInsert;

const start = (id: string, startAt: string, sortOrder = 0): EventValues => ({
  id,
  weddingId: BOOTSTRAP_WEDDING_ID,
  slug: id,
  name: id,
  startAt,
  endAt: "",
  timezone: "Australia/Sydney",
  sortOrder,
});

/**
 * Every shape of start a row may hold, in the one order the page, the invite
 * and every export must give: by the day and clock time as written, then
 * `sort_order`, then id, and the starts with no real date last. The starts with
 * no real date hold text SQLite's `date()` reads (`2026`, `now`, `15:00`, 30
 * February) and text it does not, in turn, so an order that tells them apart
 * gives another list.
 */
export const STARTS_IN_ORDER: readonly EventValues[] = [
  start("day-before-late-moment", "2026-11-13T23:00:00-11:00", 9),
  start("date-alone", "2026-11-14", 8),
  start("offset-behind", "2026-11-14T09:00:00-13:00", 7),
  start("space-for-t", "2026-11-14 10:00", 6),
  start("zulu", "2026-11-14T11:00:00Z", 5),
  start("offset-no-colon", "2026-11-14T12:00:00+1100", 4),
  start("no-offset", "2026-11-14T15:00", 3),
  start("tie-first-by-sort", "2026-11-14T16:00:00Z", 1),
  start("tie-later-by-sort", "2026-11-14T16:00:00+11:00", 2),
  start("tie-a", "2026-11-14T17:00:00+11:00", 2),
  start("tie-b", "2026-11-14T17:00:59+11:00", 2),
  start("offset-ahead", "2026-11-14T18:00:00+11:00", 0),
  start("day-after", "2026-11-15T00:00:00+14:00", 0),
  start("undated-clock", "15:00", 0),
  start("undated-leading-space", " 2026-11-14T08:00", 1),
  start("undated-now", "now", 2),
  start("undated-empty", "", 3),
  start("undated-thirtieth-of-february", "2026-02-30T10:00:00+11:00", 4),
  start("undated-words", "zz to be decided", 5),
  start("undated-year", "2026", 5),
];

/** {@link STARTS_IN_ORDER} in three other orders, so a passing sort had work to do. */
export const SHUFFLED_STARTS: readonly (readonly EventValues[])[] = [
  STARTS_IN_ORDER.toReversed(),
  STARTS_IN_ORDER.toSorted((a, b) => (a.id < b.id ? -1 : 1)),
  STARTS_IN_ORDER.map((_, i) => STARTS_IN_ORDER[(i * 7) % STARTS_IN_ORDER.length]!),
];

export const EXPECTED_ORDER = STARTS_IN_ORDER.map((event) => event.id);
