const open = new Map<string, number>();
const closed = new Set<string>();

/** Counts one more open scope of the wedding. Answers how many are now open:
 *  two for a moment when a seat changes, since the new seat mounts before the
 *  old one is cleaned up. */
export function openWeddingScope(weddingId: string): number {
  const count = (open.get(weddingId) ?? 0) + 1;
  open.set(weddingId, count);
  closed.delete(weddingId);
  return count;
}

/** Ends one scope of the wedding, and closes the wedding when no other is
 *  open. Answers whether it is now closed. */
export function closeWeddingScope(weddingId: string): boolean {
  const left = (open.get(weddingId) ?? 0) - 1;
  if (left > 0) {
    open.set(weddingId, left);
    return false;
  }
  open.delete(weddingId);
  closed.add(weddingId);
  return true;
}

export function isWeddingClosed(weddingId: string): boolean {
  return closed.has(weddingId);
}

/** Test-only: the counts outlive a test otherwise. */
export function __resetWeddingScope(): void {
  open.clear();
  closed.clear();
}
