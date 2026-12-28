import { type DateTimeParts, joinIso, splitIso } from "./event-datetime";
import type { DraftEvent, EventPatch } from "./guest-event-draft";
import { browserTimeZone, isKnownTimeZone, zoneOffset } from "./timezones";
import { isSameZone } from "./zone-words";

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

type Zoned = Times & Pick<DraftEvent, "id" | "timezone" | "cityZone">;

/**
 * What choosing a city, or clearing it, changes on an event. A new event takes
 * the city's zone. A zone this browser does not know is never taken, so with
 * one of those, as with no city, a zone an earlier city gave makes way for the
 * browser's own. A zone picked by hand stays. A saved event keeps its zone,
 * since guests may have been told its hour.
 */
export function placePatch(event: Zoned, picked: PickedCity | null): EventPatch {
  const place = picked && { city: picked.city, country: picked.country };
  if (event.id !== null) return { place };
  if (picked !== null && isKnownTimeZone(picked.zone)) {
    return { place, cityZone: picked.zone, ...inZone(event, picked.zone) };
  }
  if (event.cityZone === null || !isSameZone(event.timezone, event.cityZone)) return { place };
  return { place, cityZone: null, ...inZone(event, browserTimeZone()) };
}

/** An event's city, and the clock it was on beside it. */
export type PlaceAndClock = Pick<DraftEvent, "place" | "timezone" | "cityZone">;

/** What putting back a city that was cleared changes: the city and the clock
 *  return together, as `before` holds them. */
export function putBackPatch(
  event: Zoned,
  { place, timezone, cityZone }: PlaceAndClock,
): EventPatch {
  const clock = timezone === event.timezone ? {} : inZone(event, timezone);
  return { place, cityZone, ...clock };
}

/** Whether `zone` shows another hour than the event's own zone when it starts.
 *  Two zones that cannot be compared then count as different. */
export function isOnAnotherClock(
  { startAt, timezone }: Pick<DraftEvent, "startAt" | "timezone">,
  zone: string,
): boolean {
  if (isSameZone(zone, timezone)) return false;
  const { date, time } = splitIso(startAt);
  const own = zoneOffset(timezone, date, time);
  return own === null || own !== zoneOffset(zone, date, time);
}
