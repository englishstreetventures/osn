import { families, guestAccountLinks, guests, rsvpChanges, sessions } from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import { and, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/sqlite-core";

import type { Db } from "../db";
import type { GuestMove } from "../schemas/import";
import { clearViaLinkFor } from "./linked-account-email";

/** The statements {@link moveGuestsGroup} builds. */
export interface GuestMoveGroup {
  /** All of them, in order, for one batch. */
  readonly group: BatchItem<"sqlite">[];
  /** The last of them, which writes the guests' rows. It returns a row for each
   *  one written, plus-ones among them, with `plusOneOf`. */
  readonly placed: BatchItem<"sqlite">;
}

/**
 * The statements that move guests to another household of the wedding, with
 * their plus-ones and all that ties them to the one they leave. They must run in
 * one batch, after the households they move to exist and before any of
 * `removedGuestIds` or a household they leave is deleted.
 *
 *  1. One link stays for each account in a household: the seat that is there
 *     already, else the first of those who arrive, by guest id. A seat that
 *     leaves in the same change, moved or removed, gives way. The replies a
 *     dropped link sent lose their "signed in" mark first.
 *  2. The other links follow. SQLite checks the unique index on household and
 *     account one row at a time, so two guests of one account who swap
 *     households would collide halfway: each link's account is first made its
 *     own by putting the link's id before it, and taken off as it moves. Its
 *     `updated_at` stays: that is when the link was made.
 *  3. The sessions that chose a guest who moves end, and so do those with no
 *     member in a household somebody leaves: the next visit could make either
 *     one the guest left behind.
 *  4. The household's change log follows its guests.
 *  5. The guests' rows, last, since every statement before finds its guests in
 *     the household the plan read them in.
 *
 * Each one checks that the guest is still in that household and that both
 * households are guest households of the wedding, so a move that no longer
 * holds writes nothing. Each takes every move as one bound value, so the group
 * has the same statements for one guest or for thousands.
 */
export function moveGuestsGroup(
  db: Db,
  input: {
    readonly weddingId: string;
    readonly moves: readonly GuestMove[];
    readonly removedGuestIds: readonly string[];
  },
  now: Temporal.Instant,
): GuestMoveGroup {
  const { weddingId } = input;
  const source = alias(families, "source");
  const target = alias(families, "target");
  const planned = JSON.stringify(input.moves.map((m) => [m.id, m.fromFamilyId, m.familyId]));
  const moving = db.$with("moving").as(
    db
      .select({
        guestId: sql<string>`${guests.id}`.as("guest_id"),
        leaves: sql<string>`${source.id}`.as("leaves"),
        joins: sql<string>`${target.id}`.as("joins"),
      })
      .from(sql`json_each(${planned}) AS "planned"`)
      .innerJoin(
        guests,
        and(
          eq(guests.id, sql`json_extract("planned".value, '$[0]')`),
          eq(guests.familyId, sql`json_extract("planned".value, '$[1]')`),
          isNull(guests.plusOneOfGuestId),
        ),
      )
      .innerJoin(
        source,
        and(
          eq(source.id, guests.familyId),
          eq(source.weddingId, weddingId),
          ne(source.kind, "host"),
        ),
      )
      .innerJoin(
        target,
        and(
          eq(target.id, sql`json_extract("planned".value, '$[2]')`),
          eq(target.weddingId, weddingId),
          ne(target.kind, "host"),
        ),
      ),
  );
  const everyone = db
    .select({
      guestId: sql<string>`${guests.id}`.as("person_id"),
      leaves: sql<string>`${moving.leaves}`.as("person_leaves"),
      joins: sql<string>`${moving.joins}`.as("person_joins"),
    })
    .from(moving)
    .innerJoin(
      guests,
      or(eq(guests.id, moving.guestId), eq(guests.plusOneOfGuestId, moving.guestId)),
    );
  const people = db.$with("people").as(everyone);

  const household = sql`coalesce(${moving.joins}, ${guestAccountLinks.familyId})`;
  const priority = sql`CASE WHEN ${moving.joins} IS NOT NULL THEN 1 WHEN ${inArray(guestAccountLinks.guestId, jsonEachIn(input.removedGuestIds))} THEN 2 ELSE 0 END`;
  const claims = db
    .with(moving)
    .select({
      id: guestAccountLinks.id,
      rank: sql<number>`row_number() OVER (PARTITION BY ${household}, ${guestAccountLinks.osnAccountId} ORDER BY ${priority}, ${guestAccountLinks.guestId})`.as(
        "rank",
      ),
    })
    .from(guestAccountLinks)
    .leftJoin(moving, eq(moving.guestId, guestAccountLinks.guestId))
    .where(eq(guestAccountLinks.weddingId, weddingId))
    .as("claims");
  const dropped = inArray(
    guestAccountLinks.id,
    db.select({ id: claims.id }).from(claims).where(gt(claims.rank, 1)),
  );

  const movers = db.select({ id: moving.guestId }).from(moving);
  const placed = db
    .with(moving, people)
    .update(guests)
    .set({ familyId: sql`${people.joins}`, updatedAt: now })
    .from(people)
    .where(eq(guests.id, people.guestId))
    .returning({ id: guests.id, plusOneOf: guests.plusOneOfGuestId });

  return {
    group: [
      clearViaLinkFor(db, dropped),
      db.delete(guestAccountLinks).where(dropped),
      db
        .with(moving)
        .update(guestAccountLinks)
        .set({
          osnAccountId: sql`${guestAccountLinks.id} || ':' || ${guestAccountLinks.osnAccountId}`,
        })
        .where(inArray(guestAccountLinks.guestId, movers)),
      db
        .with(moving)
        .update(guestAccountLinks)
        .set({
          familyId: sql`${moving.joins}`,
          osnAccountId: sql`substr(${guestAccountLinks.osnAccountId}, length(${guestAccountLinks.id}) + 2)`,
        })
        .from(moving)
        .where(eq(guestAccountLinks.guestId, moving.guestId)),
      db
        .with(moving)
        .delete(sessions)
        .where(
          or(
            inArray(sessions.memberGuestId, movers),
            and(
              isNull(sessions.memberGuestId),
              inArray(sessions.familyId, db.select({ id: moving.leaves }).from(moving)),
            ),
          ),
        ),
      db
        .with(moving)
        .update(rsvpChanges)
        .set({ familyId: sql`"people"."person_joins"` })
        .from(
          sql`(WITH "everyone" AS MATERIALIZED ${everyone} SELECT * FROM "everyone") AS "people"`,
        )
        .where(
          and(
            inArray(rsvpChanges.familyId, db.select({ id: moving.leaves }).from(moving)),
            sql`+${rsvpChanges.familyId} = "people"."person_leaves"`,
            sql`${rsvpChanges.guestId} = "people"."person_id"`,
          ),
        ),
      placed,
    ],
    placed,
  };
}
