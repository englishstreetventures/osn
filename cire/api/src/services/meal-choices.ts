import { families, guestEvents, guests, rsvpAnswers, rsvpQuestions, rsvps } from "@cire/db";
import { parsePresets, presetLabels } from "@cire/dietary";
import type { Temporal } from "@shared/temporal";
import { and, asc, eq, isNull, type SQL, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import { consentCovers } from "./rsvp-answers";

/**
 * Whether a joined `rsvps`, `families` pair is a guest the couple caters for:
 * attending, in a household whose invite stands, and not the organiser's own
 * preview household. Join `guest_events` beside it, so a reply kept after the
 * guest was taken off the event is not counted.
 */
export const attendingGuest = and(
  eq(rsvps.status, "attending"),
  eq(families.kind, "guest"),
  isNull(families.deactivatedAt),
)!;

/**
 * The order of guests within a household: the couple's, with each plus-one
 * straight after the guest who brought them. Both hold the same `sort_order`,
 * so without the inviter's id between them a file would put whichever random
 * id sorts first on top. `guest` is the joined `guests`, or a subquery's
 * columns that carry it.
 */
export const guestOrder = (
  guest: Record<"sortOrder" | "plusOneOfGuestId" | "id", AnySQLiteColumn | SQL> = guests,
): SQL[] => [
  asc(guest.sortOrder),
  asc(sql`coalesce(${guest.plusOneOfGuestId}, ${guest.id})`),
  asc(sql`${guest.plusOneOfGuestId} IS NOT NULL`),
  asc(guest.id),
];

/**
 * The join to the meal question the event `eventId` names asks now. A retired
 * one matches nothing, so its answers count in no meal column: the couple
 * asked something else in its place, or stopped asking.
 */
export const liveMealOf = (eventId: SQL): SQL =>
  and(
    eq(rsvpQuestions.eventId, eventId),
    eq(rsvpQuestions.kind, "meal"),
    isNull(rsvpQuestions.retiredAt),
  )!;

/**
 * The join from the meal question ({@link liveMealOf}) to the answer of the
 * joined reply's guest, which shows only while that reply attends, holds
 * consent that covers answers for that guest, and belongs to a household whose
 * invite stands. Join `guests` before it.
 */
export const shownMealAnswer: SQL = and(
  eq(rsvpAnswers.questionId, rsvpQuestions.id),
  eq(rsvpAnswers.guestId, rsvps.guestId),
  eq(rsvps.status, "attending"),
  consentCovers(rsvps, sql`${guests.plusOneOfGuestId} IS NOT NULL`),
  isNull(families.deactivatedAt),
)!;

const mayShowDietary = sql`${rsvps.dietaryConsentVersion} IS NOT NULL AND ${rsvps.status} <> 'declined' AND ${families.deactivatedAt} IS NULL`;

/**
 * A reply's dietary answer as a file for the caterer or the venue may carry
 * it: blank without a consent record, for a guest who declined, and for a
 * household whose invite was withdrawn. Decided in SQL, so the Worker never
 * holds a need it may not print.
 */
export const authorisedDietary = {
  dietary: sql<string>`CASE WHEN ${mayShowDietary} THEN ${rsvps.dietary} ELSE '' END`.as(
    "authorised_dietary",
  ),
  dietaryPresets:
    sql<string>`CASE WHEN ${mayShowDietary} THEN ${rsvps.dietaryPresets} ELSE '' END`.as(
      "authorised_presets",
    ),
};

const mayTellCaterer = sql`${attendingGuest} AND ${guestEvents.guestId} IS NOT NULL AND ${mayShowDietary}`;

/**
 * Whether the caterer may be told the dietary needs of a joined reply: it is an
 * {@link attendingGuest}'s, still on the event, with a consent record. It is
 * what `catering.csv` prints a need by, so a screen that lists needs for the
 * caterer and the file name the same guests. Join `guest_events` beside
 * `families`, on the reply's guest and event; a left join will do.
 */
export const toldToCaterer = sql`(${mayTellCaterer})`.mapWith(Boolean).as("told_to_caterer");

/** {@link toldToCaterer}, for the `RETURNING` of a write to `rsvps`, which can
 *  join nothing. */
export const savedToldToCaterer =
  sql`EXISTS (${sql`SELECT 1 FROM ${guests} INNER JOIN ${families} ON ${families.id} = ${guests.familyId} INNER JOIN ${guestEvents} ON ${guestEvents.guestId} = ${guests.id} WHERE ${guests.id} = ${rsvps.guestId} AND ${guestEvents.eventId} = ${rsvps.eventId} AND ${mayTellCaterer}`})`
    .mapWith(Boolean)
    .as("saved_told_to_caterer");

/** An answer's option as a file prints it: its label, marked when the couple
 *  has since taken the option off. */
export const optionCell = (label: string, retired: boolean): string =>
  retired ? `${label} (removed)` : label;

/**
 * The Meal cell of an attending guest: the dish they chose, `No choice` while
 * the event asks and they have not answered, and blank where it asks no meal.
 * Blank for anyone not attending.
 */
export function mealCell(row: {
  attending: boolean;
  mealQuestionId: string | null;
  mealLabel: string | null;
  mealRetiredAt: Temporal.Instant | null;
}): string {
  if (!row.attending || row.mealQuestionId === null) return "";
  if (row.mealLabel === null) return "No choice";
  return optionCell(row.mealLabel, row.mealRetiredAt !== null);
}

/**
 * The Dietary and Dietary Notes cells of one file's rows: the picks, then what
 * the guest typed. Make one per file: guests mostly pick from the same few
 * sets, so each set is worded once, on a Worker with 10 ms of CPU.
 */
export function dietaryCellsFor(): (row: {
  dietary: string;
  dietaryPresets: string;
}) => [string, string] {
  const worded = new Map([["", ""]]);
  return ({ dietary, dietaryPresets }) => {
    let picks = worded.get(dietaryPresets);
    if (picks === undefined) {
      picks = presetLabels(parsePresets(dietaryPresets)).join("; ");
      worded.set(dietaryPresets, picks);
    }
    return [picks, dietary.trim()];
  };
}
