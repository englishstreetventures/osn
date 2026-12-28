const listeners = new Set<(weddingId: string) => void>();

/**
 * A change this tab stored added or removed an event, or moved one's start,
 * end or zone. Called after the change commits, for a page that stays: one
 * that reloads reads everything again anyway.
 */
export function eventTimesChanged(weddingId: string): void {
  for (const listener of listeners) listener(weddingId);
}

/**
 * Hear each change of the events' times this tab commits. The dashboard reads
 * the wedding list again on one, since whether the events can all be dated
 * decides the guest-data warning the list carries. Returns the unsubscribe.
 */
export function onEventTimesChanged(listener: (weddingId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
