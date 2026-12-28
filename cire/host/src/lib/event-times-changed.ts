const listeners = new Set<(weddingId: string) => void>();

/**
 * A change this tab stored added or removed an event, moved one's start, end
 * or zone, or renamed one whose times cannot be read. Called after the change
 * commits, for a page that stays: one that reloads reads everything again
 * anyway.
 */
export function eventTimesChanged(weddingId: string): void {
  for (const listener of listeners) listener(weddingId);
}

/**
 * Hear each change of the events' times this tab commits. The dashboard reads
 * the wedding list again on one, since the guest-data warning the list carries
 * turns on whether the events can all be dated, and names those that cannot.
 * Returns the unsubscribe.
 */
export function onEventTimesChanged(listener: (weddingId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
