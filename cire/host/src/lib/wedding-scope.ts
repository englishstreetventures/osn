const closed = new Set<string>();

export function openWeddingScope(weddingId: string): void {
  closed.delete(weddingId);
}

export function closeWeddingScope(weddingId: string): void {
  closed.add(weddingId);
}

export function isWeddingClosed(weddingId: string): boolean {
  return closed.has(weddingId);
}

/** Test-only: the set outlives a test otherwise. */
export function __resetWeddingScope(): void {
  closed.clear();
}
