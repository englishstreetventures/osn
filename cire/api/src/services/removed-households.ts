import { families, removedHouseholds } from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { jsonEachIn } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Db } from "../db";
import { normaliseName } from "./guest-event-validation";

const excluded = (column: { readonly name: string }) => sql.raw(`excluded."${column.name}"`);

/**
 * Keep the code of each household of `weddingId` among `removed`, as its row
 * stands when this runs. It goes in one batch with their delete, just before
 * it, so a code turned off or replaced up to then is kept as that left it.
 */
export function recordRemovedStatement(
  db: Db,
  weddingId: string,
  removed: readonly { readonly id: string; readonly familyName: string }[],
  now: Temporal.Instant,
): BatchItem<"sqlite"> {
  const rows = JSON.stringify(removed.map((f) => [f.id, normaliseName(f.familyName)]));
  return db
    .insert(removedHouseholds)
    .select(
      db
        .select({
          weddingId: families.weddingId,
          publicId: families.publicId,
          householdId: sql<string>`${families.id}`.as("household_id"),
          nameKey: sql<string>`json_extract("gone".value, '$[1]')`.as("name_key"),
          codeChangedAt: families.codeChangedAt,
          createdAt: families.createdAt,
          deactivatedAt: families.deactivatedAt,
          removedAt: sql<Temporal.Instant>`${toEpochSeconds(now)}`.as("removed_at"),
        })
        .from(families)
        .innerJoin(
          sql`json_each(${rows}) AS "gone"`,
          eq(families.id, sql`json_extract("gone".value, '$[0]')`),
        )
        // WARNING: the + keeps the wedding's index out of the plan; with it, D1 reads the whole list once a household.
        .where(sql`+${families.weddingId} = ${weddingId}`),
    )
    .onConflictDoUpdate({
      target: [removedHouseholds.weddingId, removedHouseholds.publicId],
      set: {
        householdId: excluded(removedHouseholds.householdId),
        nameKey: excluded(removedHouseholds.nameKey),
        codeChangedAt: excluded(removedHouseholds.codeChangedAt),
        createdAt: excluded(removedHouseholds.createdAt),
        deactivatedAt: excluded(removedHouseholds.deactivatedAt),
        removedAt: excluded(removedHouseholds.removedAt),
      },
    });
}

/** Forget every code kept for `weddingId`: a re-mint ends them all. */
export function forgetRemovedStatement(db: Db, weddingId: string): BatchItem<"sqlite"> {
  return db.delete(removedHouseholds).where(eq(removedHouseholds.weddingId, weddingId));
}

/** Forget the codes kept for `weddingId` that no change deleted since `before`. */
export function forgetRemovedBeforeStatement(db: Db, weddingId: string, before: Temporal.Instant) {
  return db
    .delete(removedHouseholds)
    .where(
      and(eq(removedHouseholds.weddingId, weddingId), lt(removedHouseholds.removedAt, before)),
    );
}

/** A household whose code ends: the code, and the name it goes by. */
export interface EndedCode {
  readonly publicId: string;
  readonly familyName: string;
}

const offNow = (db: Db, weddingId: string, now: Temporal.Instant, which: SQL | undefined) =>
  db
    .update(removedHouseholds)
    .set({ deactivatedAt: now })
    .where(
      and(
        eq(removedHouseholds.weddingId, weddingId),
        isNull(removedHouseholds.deactivatedAt),
        which,
      ),
    );

const named = (ended: readonly EndedCode[]) =>
  inArray(
    removedHouseholds.nameKey,
    jsonEachIn(ended.map(({ familyName }) => normaliseName(familyName))),
  );

/**
 * Turn off the codes kept for a household whose invite is turned off: its own,
 * and those of deleted households of its name, since a host may have deleted
 * the family and added it again.
 */
export function turnOffRemovedStatement(
  db: Db,
  weddingId: string,
  household: EndedCode & { readonly id: string },
  now: Temporal.Instant,
): BatchItem<"sqlite"> {
  return offNow(
    db,
    weddingId,
    now,
    or(
      eq(removedHouseholds.publicId, household.publicId),
      eq(removedHouseholds.householdId, household.id),
      named([household]),
    ),
  );
}

/**
 * Turn off the code kept for `householdId`, which a change has just deleted,
 * and those of deleted households of its name.
 */
export function turnOffDeletedStatement(
  db: Db,
  weddingId: string,
  householdId: string,
  now: Temporal.Instant,
): BatchItem<"sqlite"> {
  return offNow(
    db,
    weddingId,
    now,
    inArray(
      removedHouseholds.nameKey,
      db
        .select({ nameKey: removedHouseholds.nameKey })
        .from(removedHouseholds)
        .where(
          and(
            eq(removedHouseholds.weddingId, weddingId),
            eq(removedHouseholds.householdId, householdId),
          ),
        ),
    ),
  );
}

/**
 * End the code kept for `householdId`, which a change has just deleted, as a
 * new code would have: it goes, and those of deleted households of its name
 * are turned off. A household that is still there has none, so nothing is
 * written for it. The last statement returns the times of the code that went.
 */
export function endDeletedStatements(
  db: Db,
  weddingId: string,
  householdId: string,
  now: Temporal.Instant,
): BatchItem<"sqlite">[] {
  return [
    turnOffDeletedStatement(db, weddingId, householdId, now),
    db
      .delete(removedHouseholds)
      .where(
        and(
          eq(removedHouseholds.weddingId, weddingId),
          eq(removedHouseholds.householdId, householdId),
        ),
      )
      .returning({
        codeChangedAt: removedHouseholds.codeChangedAt,
        createdAt: removedHouseholds.createdAt,
      }),
  ];
}

/**
 * End the codes that households have been given new ones for: those kept under
 * the old codes go, and those of deleted households of the same names are
 * turned off. Both write only where `done` holds, so a refused new code ends
 * nothing.
 */
export function endReplacedStatements(
  db: Db,
  weddingId: string,
  replaced: readonly EndedCode[],
  now: Temporal.Instant,
  done?: SQL,
): BatchItem<"sqlite">[] {
  return [
    db
      .delete(removedHouseholds)
      .where(
        and(
          eq(removedHouseholds.weddingId, weddingId),
          inArray(removedHouseholds.publicId, jsonEachIn(replaced.map((r) => r.publicId))),
          done,
        ),
      ),
    offNow(db, weddingId, now, and(named(replaced), done)),
  ];
}
