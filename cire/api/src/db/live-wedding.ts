import { weddings } from "@cire/db";
import type { Temporal } from "@shared/temporal";
import { isNull, sql } from "drizzle-orm";
import type { AnyColumn, SQL } from "drizzle-orm";

import { outerColumn } from "./index";

/**
 * How long an owner can restore a deleted wedding, in SECONDS — the unit of
 * `weddings.deleted_at` (an `instant` column), which every SQL comparison uses.
 * Past it the restore route refuses and the daily purge may hard-delete.
 */
export const RESTORE_WINDOW_S = 7 * 24 * 60 * 60;

/** For a query that already reads `weddings`. */
export const weddingIsLive: SQL = isNull(weddings.deletedAt);

/**
 * For a query that holds only a wedding id (`vendor_enquiries.wedding_id` and
 * the like). A correlated `EXISTS`, so the outer column renders qualified
 * through {@link outerColumn}: bare, it would bind to the subquery's own `id`.
 */
export const weddingIdIsLive = (column: AnyColumn): SQL =>
  sql`EXISTS (SELECT 1 FROM ${weddings} WHERE ${weddings.id} = ${outerColumn(column)} AND ${weddings.deletedAt} IS NULL)`;

/** When a wedding deleted at `deletedAt` stops being restorable. */
export const restoreUntil = (deletedAt: Temporal.Instant): Temporal.Instant =>
  deletedAt.add({ seconds: RESTORE_WINDOW_S });
