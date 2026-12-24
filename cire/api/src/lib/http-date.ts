import type { Temporal } from "@shared/temporal";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A moment as an HTTP header writes it, "Thu, 24 Dec 2026 15:34:02 GMT" (RFC 9110, IMF-fixdate). */
export function httpDate(at: Temporal.Instant): string {
  const utc = at.toZonedDateTimeISO("UTC");
  const day = String(utc.day).padStart(2, "0");
  const time = utc.toPlainTime().toString({ smallestUnit: "second", roundingMode: "trunc" });
  return `${WEEKDAYS[utc.dayOfWeek - 1]}, ${day} ${MONTHS[utc.month - 1]} ${utc.year} ${time} GMT`;
}
