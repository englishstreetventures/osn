import { formatDay } from "./event-display";
import { toLocalDateKey } from "./overview-agenda";
import { twelveHour } from "./run-sheet-display";

const MINUTE = 60_000;

/**
 * When the next enquiry can go, in the reader's own zone: "today at 4:20 pm",
 * "tomorrow at 9:05 am", or the date on a clock that puts it later. Rounded up
 * to the whole minute, so a send at the time it names goes through. `null` for
 * an instant that cannot be read, or that the reader's clock has passed.
 */
export function nextSendWords(instant: string, now: number): string | null {
  const exact = Date.parse(instant);
  if (Number.isNaN(exact) || exact < now) return null;
  const at = new Date(Math.ceil(exact / MINUTE) * MINUTE);
  const time = twelveHour(`${at.getHours()}:${at.getMinutes()}`);
  const day = toLocalDateKey(at.getTime());
  const today = new Date(now);
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (day === toLocalDateKey(now)) return `today at ${time}`;
  if (day === toLocalDateKey(tomorrow.getTime())) return `tomorrow at ${time}`;
  return `on ${formatDay(day!)} at ${time}`;
}
