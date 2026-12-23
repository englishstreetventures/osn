import { Temporal } from "@shared/temporal";
import { customType } from "drizzle-orm/sqlite-core";

const LAST_EPOCH_MILLISECOND = 8.64e15;

const momentOrEpoch = (milliseconds: number): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(
    Math.abs(milliseconds) <= LAST_EPOCH_MILLISECOND ? Math.trunc(milliseconds) : 0,
  );

/**
 * The whole second `at` falls in, as an `instant` column stores it. For a raw
 * `sql` fragment that binds a time, which bypasses the column's own encoder.
 */
export const toEpochSeconds = (at: Temporal.Instant): number =>
  Math.floor(at.epochMilliseconds / 1000);

/**
 * The moment `seconds` counts to, to the millisecond. A number no moment has,
 * `NaN` included, is the epoch, so a time from another system never throws.
 */
export const epochSecondsToInstant = (seconds: number): Temporal.Instant =>
  momentOrEpoch(seconds * 1000);

/**
 * A moment in an `integer` column, stored as whole seconds since 1970, as
 * `integer({ mode: "timestamp" })` stores one: moving a column from that to
 * this changes no stored value and no migration. A stored value that is no
 * moment reads as the epoch, never as null.
 */
export const instant = customType<{
  data: Temporal.Instant;
  driverData: number;
  driverOutput: Date;
}>({
  dataType: () => "integer",
  codec: "integer:timestamp",
  toDriver: toEpochSeconds,
  fromDriver: (stored) => momentOrEpoch(stored.getTime()),
});
