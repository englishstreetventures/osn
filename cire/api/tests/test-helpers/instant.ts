import { Temporal } from "@shared/temporal";

/**
 * The moment `date` names, for a test whose clock is still a `Date` and which
 * writes a column that holds an instant.
 */
export const instantOf = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
