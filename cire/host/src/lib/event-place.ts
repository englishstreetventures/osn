import { type DateTimeParts, joinIso, splitIso } from "./event-datetime";
import type { DraftEvent, EventPatch } from "./guest-event-draft";
import { browserTimeZone, isKnownTimeZone, zoneOffset } from "./timezones";

/** A town chosen from the list, with the zone its clocks keep. */
export interface PickedCity {
  city: string;
  country: string;
  zone: string;
}

type Times = Pick<DraftEvent, "startAt" | "endAt">;

/** The offset `zone` is on for a date and time, or the one the parts already
 *  carry when the time is not whole or the zone is unknown. */
export const stamped = (parts: DateTimeParts, zone: string): DateTimeParts => ({
  ...parts,
  offset: zoneOffset(zone, parts.date, parts.time) ?? parts.offset,
});

function restamp(value: string, zone: string): string {
  const parts = splitIso(value);
  return parts.date === "" ? value : joinIso(stamped(parts, zone));
}

/** What moving an event to `zone` changes: 4 pm stays 4 pm, on the new clock. */
export const inZone = (event: Times, zone: string): EventPatch => ({
  timezone: zone,
  startAt: restamp(event.startAt, zone),
  endAt: restamp(event.endAt, zone),
});

/**
 * What choosing a city, or clearing it, changes on an event. A new event takes
 * the city's zone, and gets the browser's back when the city is cleared and the
 * zone is still the one the city gave. A saved event keeps its zone, since
 * guests may have been told its hour, and a zone this browser does not know is
 * never taken.
 */
export function placePatch(
  event: Times & Pick<DraftEvent, "id" | "timezone" | "cityZone">,
  picked: PickedCity | null,
): EventPatch {
  const place = picked && { city: picked.city, country: picked.country };
  if (event.id !== null) return { place };
  if (picked !== null) {
    if (!isKnownTimeZone(picked.zone)) return { place };
    return { place, cityZone: picked.zone, ...inZone(event, picked.zone) };
  }
  if (event.cityZone === null || event.timezone !== event.cityZone) return { place };
  return { place, cityZone: null, ...inZone(event, browserTimeZone()) };
}
