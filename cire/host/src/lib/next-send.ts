import { epochMillisecondsToLocalIso, isoToEpochMilliseconds } from "@shared/temporal/iso";

import { addDays, localDay } from "./days";
import { formatDay } from "./event-display";
import { twelveHour } from "./run-sheet-display";

const MINUTE = 60_000;

/**
 * When the next enquiry can go, in the reader's own zone: "today at 4:20 pm",
 * "tomorrow at 9:05 am", or the date on a clock that puts it later. Rounded up
 * to the whole minute, so a send at the time it names goes through. `null` for
 * an instant that cannot be read, or that the reader's clock has passed.
 */
export function nextSendWords(instant: string, now: number): string | null {
  const exact = isoToEpochMilliseconds(instant);
  if (Number.isNaN(exact) || exact < now) return null;
  const at = Math.ceil(exact / MINUTE) * MINUTE;
  const time = twelveHour(epochMillisecondsToLocalIso(at).slice(11, 16));
  const day = localDay(at);
  const today = localDay(now);
  if (day === today) return `today at ${time}`;
  if (day === addDays(today, 1)) return `tomorrow at ${time}`;
  return `on ${formatDay(day)} at ${time}`;
}
