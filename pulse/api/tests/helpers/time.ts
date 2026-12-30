import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";

/** The clock in epoch milliseconds, the fake one while a test fakes it. */
export const nowMs = (): number => Temporal.Now.instant().epochMilliseconds;

/** A moment from epoch milliseconds or ISO text; the current one with neither. */
export const moment = (when: number | string = nowMs()): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(
    typeof when === "string" ? isoToEpochMilliseconds(when) : when,
  );

/** The text an API answer carries for a time, `.000` included. */
export const iso = (when: number | string | Temporal.Instant = nowMs()): string =>
  epochMillisecondsToIso(
    typeof when === "object" ? when.epochMilliseconds : moment(when).epochMilliseconds,
  );
