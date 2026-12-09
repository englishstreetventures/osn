/** 66_000_000 → "66.0M". Cards run to tens of millions of tokens and a raw
 * digit string at that size is unreadable in a table. */
export function compactTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;

  return String(value);
}

export function humanDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;

  const hours = Math.floor(seconds / 3600);

  return `${hours}h ${Math.round((seconds % 3600) / 60)}m`;
}
