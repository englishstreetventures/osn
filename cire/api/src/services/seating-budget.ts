import { seatingLayoutBudget, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, exists, lt, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import type { Db } from "../db";
import { bound } from "../db";
import { utcDay } from "../lib/calendar-day";
import { metricSeatingWriteRefused } from "../metrics";
import { MAX_LAYOUT_ROWS_PER_DAY } from "../schemas/seating";

/** The wedding's room arranging has spent today's
 *  {@link MAX_LAYOUT_ROWS_PER_DAY}. 409-class. */
export class SeatingLayoutBudget extends Data.TaggedError("SeatingLayoutBudget") {}

/** What D1 bills to write or delete a table, feature or seat: the row and its
 *  three index entries. */
export const INDEXED_ROW_COST = 4;
/** What the charge's own write to `seating_layout_budget` bills. */
export const BUDGET_ROW_COST = 1;
/** A table made, or put back: the row, its three index entries, and the
 *  charge. */
export const TABLE_CREATE_COST = INDEXED_ROW_COST + BUDGET_ROW_COST;
/** What one guest in a seats batch, a table put back, or a chair-count
 *  change can bill: their seat's row and its three index entries, and the
 *  chair cleared before it is set. */
export const SEAT_ENTRY_COST = 5;
/** One seat write: the guest's row and its index entries, and the charge. */
export const SEAT_COST = INDEXED_ROW_COST + BUDGET_ROW_COST;
/** A table's rename, and the first batch of a chair-count change: the row,
 *  and the charge. A table `PATCH` with nothing to change costs
 *  {@link BUDGET_ROW_COST}. */
export const TABLE_RENAME_COST = 1 + BUDGET_ROW_COST;

/** One request's charge against its wedding's daily layout budget: the UTC
 *  day it counts on and the random token its writes run under. */
export interface LayoutCharge {
  readonly weddingId: string;
  readonly day: string;
  readonly token: string;
}

/** A fresh charge for one request of `weddingId`. */
export const layoutCharge = (weddingId: string): LayoutCharge => ({
  weddingId,
  day: utcDay(Temporal.Now.instant()),
  token: crypto.randomUUID(),
});

/** Deletes every wedding's budget rows of earlier days; first in each batch. */
export const clearEarlierDays = (db: Db, charge: LayoutCharge) =>
  db.delete(seatingLayoutBudget).where(lt(seatingLayoutBudget.day, charge.day));

/** True while `cost` more rows fit in the wedding's budget today. Bound values
 *  only, so SQLite tests it once before the statement reads anything else. */
export function budgetHolds(db: Db, charge: LayoutCharge, cost: number): SQL {
  const spent = alias(seatingLayoutBudget, "seat_budget_spent");
  return sql`coalesce((${db
    .select({ spent: spent.spent })
    .from(spent)
    .where(
      and(eq(spent.day, charge.day), eq(spent.weddingId, charge.weddingId)),
    )}), 0) + ${cost} <= ${MAX_LAYOUT_ROWS_PER_DAY}`;
}

/**
 * The charge's outcome, written as the budget row's token: the bare token when
 * `holds`, else the token and the first reason whose condition holds, else
 * the token and `otherwise`. Conditions after `holds` run only on a refusal.
 */
export function chargeOutcome(
  charge: LayoutCharge,
  holds: SQL,
  reasons: ReadonlyArray<readonly [SQL, string]>,
  otherwise: string,
): SQL {
  const whens = reasons.map(
    ([when, reason]) => sql` WHEN ${when} THEN ${`${charge.token}!${reason}`}`,
  );
  return sql`CASE WHEN ${holds} THEN ${charge.token}${sql.join(whens)} ELSE ${`${charge.token}!${otherwise}`} END`;
}

/**
 * Charges `cost` rows (plus `extra`, an SQL count read only when the row is
 * written) to the wedding's day while `cost` fits, writing `outcome` as the
 * token; `RETURNING` answers the token, or no row when the budget refused.
 */
export function chargeLayout(
  db: Db,
  charge: LayoutCharge,
  input: { cost: number; outcome: SQL; extra?: SQL },
) {
  return db
    .insert(seatingLayoutBudget)
    .select(
      db
        .select({
          weddingId: weddings.id,
          day: bound(charge.day, seatingLayoutBudget.day),
          spent: input.extra
            ? sql`${input.cost} + ${input.extra}`.as("spent")
            : bound(input.cost, seatingLayoutBudget.spent),
          writeToken: sql`${input.outcome}`.as("write_token"),
        })
        .from(weddings)
        .where(and(eq(weddings.id, charge.weddingId), budgetHolds(db, charge, input.cost))),
    )
    .onConflictDoUpdate({
      target: [seatingLayoutBudget.day, seatingLayoutBudget.weddingId],
      set: {
        spent: sql`${seatingLayoutBudget.spent} + excluded.spent`,
        writeToken: sql`excluded.write_token`,
      },
    })
    .returning({ token: seatingLayoutBudget.writeToken });
}

/** True only inside a batch whose charge landed with this request's bare
 *  token; every write after the charge carries it. */
export function chargeLanded(db: Db, charge: LayoutCharge): SQL {
  const landed = alias(seatingLayoutBudget, "seat_budget_token");
  return exists(
    db
      .select({ one: sql`1` })
      .from(landed)
      .where(
        and(
          eq(landed.day, charge.day),
          eq(landed.weddingId, charge.weddingId),
          eq(landed.writeToken, charge.token),
        ),
      ),
  );
}

/**
 * What the charge's `RETURNING` says: `"ok"` when it landed, the refusal's
 * reason when its condition failed, or a {@link SeatingLayoutBudget} failure,
 * counted, when the budget refused and nothing was written.
 */
export function chargeResult(
  charge: LayoutCharge,
  rows: ReadonlyArray<{ token: string | null }>,
): Effect.Effect<string, SeatingLayoutBudget> {
  const token = rows[0]?.token;
  if (token === charge.token) return Effect.succeed("ok");
  if (token?.startsWith(`${charge.token}!`)) {
    return Effect.succeed(token.slice(charge.token.length + 1));
  }
  metricSeatingWriteRefused("layout_budget");
  return Effect.fail(new SeatingLayoutBudget());
}
