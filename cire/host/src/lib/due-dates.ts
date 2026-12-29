import { isoToEpochMilliseconds } from "@shared/temporal/iso";

import { addDays, countedDay, localDay } from "./days";
import { daysUntil } from "./event-day";

/** How far ahead a list of things due counts as soon. */
export const SOON_DAYS = 30;

/** When something falls due, in the fewest words. */
export interface DueWords {
  late: boolean;
  /** `null` where there is no date to say. */
  text: string | null;
}

const DAY = { day: "numeric", month: "short", timeZone: "UTC" } as const;
const thisYear = new Intl.DateTimeFormat("en-AU", DAY);
const anotherYear = new Intl.DateTimeFormat("en-AU", { ...DAY, year: "numeric" });

/** "20 days late", "today", "30 Dec", with the year when it is not this one. */
export function dueWords(dueAt: string | null, nowMs: number): DueWords {
  const days = dueAt === null ? null : daysUntil(dueAt, nowMs);
  if (days === null) return { late: false, text: null };
  if (days < 0) return { late: true, text: days === -1 ? "1 day late" : `${-days} days late` };
  if (days === 0) return { late: false, text: "today" };
  if (days === 1) return { late: false, text: "tomorrow" };
  const today = localDay(nowMs);
  const day = addDays(today, days);
  const words = day.slice(0, 4) === today.slice(0, 4) ? thisYear : anotherYear;
  return { late: false, text: words.format(countedDay(day)!) };
}

const threeLetters = new Intl.DateTimeFormat("en-GB", DAY);

/** A day (`YYYY-MM-DD`) in a narrow column, beside a heading that names its
 *  month and year: "19 Jun". */
export const dayWords = (day: string): string =>
  threeLetters.format(isoToEpochMilliseconds(`${day}T00:00:00Z`));

const YEARS = { from: 2000, to: 2199 } as const;

/** A date as its field holds it, or why it cannot be sent. */
export type TypedDate = { ok: true; day: string | null } | { ok: false; refused: string };

/** Read a date field. One with some of its parts empty reads as `""`, as an
 *  empty one does, and only `badInput` tells them apart. */
export function readDate(field: HTMLInputElement): TypedDate {
  if (field.validity.badInput) return { ok: false, refused: "Finish the date, or clear it." };
  if (!field.value) return { ok: true, day: null };
  const year = Number(field.value.split("-")[0]);
  if (year < YEARS.from || year > YEARS.to) return { ok: false, refused: "Check the year." };
  return { ok: true, day: field.value };
}
