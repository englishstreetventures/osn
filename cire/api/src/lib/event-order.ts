import { storedInstant } from "./event-time";

/** What {@link eventsByStart} reads of an event. */
export interface EventOrderKey {
  id: string;
  startAt: string;
  sortOrder: number;
}

/**
 * The events in the order they start, for the organiser exports and the RSVP
 * view. `startAt` is ISO 8601 text with an offset, so text order is not time
 * order across zones: each start is read as a moment, once. Events that start
 * together fall back to `sortOrder` then id, and one whose start names no time
 * goes after every one that does.
 */
export function eventsByStart<E extends EventOrderKey>(events: readonly E[]): E[] {
  return events
    .map((event) => ({
      event,
      at: storedInstant(event.startAt)?.epochMilliseconds ?? Number.POSITIVE_INFINITY,
    }))
    .toSorted((a, b) => {
      if (a.at !== b.at) return a.at < b.at ? -1 : 1;
      if (a.event.sortOrder !== b.event.sortOrder) return a.event.sortOrder - b.event.sortOrder;
      return a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0;
    })
    .map(({ event }) => event);
}
