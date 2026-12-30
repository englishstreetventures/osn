import type { Event } from "@pulse/db/schema";
import type { Temporal } from "@shared/temporal";

import { currentTime, toIso } from "../lib/clock";

const encoder = new TextEncoder();

function fold(line: string): string {
  const limit = 75;
  let result = "";
  let octets = 0;
  for (const character of line) {
    const width = encoder.encode(character).length;
    if (octets + width > limit) {
      result += "\r\n ";
      octets = 1;
    }
    result += character;
    octets += width;
  }
  return result;
}

function escape(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\n/g, "\\n")
    .replace(/\r/g, "")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function formatDate(at: Temporal.Instant): string {
  return toIso(at).replace(/[-:]|\.\d{3}/g, "");
}

/**
 * Builds an RFC 5545 VEVENT wrapped in VCALENDAR for the given event.
 * Callers return the string as `text/calendar; charset=utf-8`.
 *
 * An event with no `endTime` gets no `DTEND`. §3.6.1 allows that, and it says
 * what the row says: the start is known and the end is not. Inventing a
 * duration would put a finish time the host never chose into a guest's
 * calendar, where it looks like fact.
 *
 * The Swift client builds the same document locally in
 * `shared/swift/OSNShared/Sources/PulseFeature/PulseCalendarInvite.swift` —
 * it already holds the event, so it needs no round-trip and works offline.
 * The two must stay in step; the UID spelling in particular, or the same
 * event saved from web and from iOS becomes two entries in one calendar.
 */
export function buildIcs(event: Event): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Pulse//Pulse Events//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:pulse-event-${event.id}`,
    `DTSTAMP:${formatDate(currentTime())}`,
    `DTSTART:${formatDate(event.startTime)}`,
  ];
  if (event.endTime) lines.push(`DTEND:${formatDate(event.endTime)}`);
  lines.push(`SUMMARY:${escape(event.title)}`);
  if (event.description) lines.push(`DESCRIPTION:${escape(event.description)}`);
  const locationParts = [event.venue, event.location].filter(Boolean).join(", ");
  if (locationParts) lines.push(`LOCATION:${escape(locationParts)}`);
  if (event.latitude != null && event.longitude != null) {
    lines.push(`GEO:${event.latitude};${event.longitude}`);
  }
  if (event.category) lines.push(`CATEGORIES:${escape(event.category)}`);
  lines.push(`STATUS:${event.status === "cancelled" ? "CANCELLED" : "CONFIRMED"}`);
  lines.push("END:VEVENT", "END:VCALENDAR");

  return lines.map(fold).join("\r\n") + "\r\n";
}
