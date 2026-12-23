import { Temporal } from "@shared/temporal";

/** The current moment, cut to the whole millisecond, so it equals itself read back from storage. */
export const now = (): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(Temporal.Now.instant().epochMilliseconds);

const LAST_EPOCH_MS = 8.64e15;

/** The moment `ms` after the epoch, cut to the whole millisecond; `null` when that is no moment. */
export const instantOrNull = (ms: number): Temporal.Instant | null =>
  Math.abs(ms) <= LAST_EPOCH_MS ? Temporal.Instant.fromEpochMilliseconds(Math.trunc(ms)) : null;

/** The moment `ms` after `at`, cut to the whole millisecond. */
export const after = (at: Temporal.Instant, ms: number): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(Math.trunc(at.epochMilliseconds + ms));

/** Whole epoch seconds, floored. */
export const toEpochSeconds = (at: Temporal.Instant): number =>
  Math.floor(at.epochMilliseconds / 1000);

/** The moment `seconds` after the epoch, as Stripe gives it; `null` when that is no moment. */
export const fromEpochSeconds = (seconds: number): Temporal.Instant | null =>
  instantOrNull(seconds * 1000);

/** Milliseconds from `from` to `at`; negative when `at` is the earlier. */
export const msSince = (at: Temporal.Instant, from: Temporal.Instant): number =>
  at.epochMilliseconds - from.epochMilliseconds;
