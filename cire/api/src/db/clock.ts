import { sql } from "drizzle-orm";

/**
 * The database's own clock, in whole Unix milliseconds. Two statements on the
 * primary that both read it can be put in order, where a Worker's clock and the
 * database's cannot.
 */
export const databaseNowMs =
  sql<number>`CAST(round(unixepoch('now', 'subsec') * 1000) AS INTEGER)`.mapWith(Number);
