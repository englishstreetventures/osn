import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";

import { canonicalTimeZone } from "./timezones";

function zonePart(
  locale: string,
  zone: string,
  timeZoneName: "shortGeneric" | "shortOffset",
  at: number,
): string | null {
  const canonical = canonicalTimeZone(zone);
  if (canonical === null) return null;
  return (
    new Intl.DateTimeFormat(locale, { timeZone: canonical, timeZoneName })
      .formatToParts(at)
      .find((part) => part.type === "timeZoneName")?.value ?? null
  );
}

/**
 * "India time" for `Asia/Kolkata` and "Chicago time" for `America/Chicago`: a
 * zone by the country it covers, or its city where the country has several.
 * British English has only letters for most of Europe ("CET"), and Australian
 * English for Australia ("AEDT"), so the first of the two that answers in words
 * is taken. "GMT" is what both call a zone that is always on it, and a zone
 * this browser cannot resolve is its own name.
 */
export function zoneWords(zone: string): string {
  const now = epochMilliseconds();
  const names = ["en-GB", "en-AU"].map((locale) => zonePart(locale, zone, "shortGeneric", now));
  const name = names.find((one) => one?.endsWith(" Time")) ?? names[0] ?? zone;
  return name.replace(/ Time$/, " time");
}

/**
 * Whether two names are one zone's, as `Asia/Calcutta` and `Asia/Kolkata` are.
 * Some browsers list the first and resolve both to it, and others keep each as
 * it was written, so the names cannot tell. The words can: a browser says both
 * the same way, and no two zones it has words for alike. "GMT" is not a zone's
 * own words, so under it only equal names are one zone.
 */
export function isSameZone(one: string, other: string): boolean {
  if (one === other) return true;
  const words = zoneWords(one);
  return words !== "GMT" && words === zoneWords(other);
}

/** {@link zoneWords} with the offset it is on: "India time (GMT+5:30)", or
 *  "GMT" alone. The offset is the one on the day `on` (`YYYY-MM-DD`), or
 *  today's for null. */
export function zoneWordsOn(zone: string, on: string | null): string {
  const at = on ? isoToEpochMilliseconds(`${on}T12:00:00Z`) : epochMilliseconds();
  const offset = zonePart("en-GB", zone, "shortOffset", at);
  const words = zoneWords(zone);
  return offset === null || words === "GMT" ? words : `${words} (${offset})`;
}
