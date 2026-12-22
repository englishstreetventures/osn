/**
 * The epoch milliseconds an ISO 8601 time with an offset or `Z` names, and
 * `NaN` for text that is no time. It does not check the form: other text the
 * browser can read as a date gets a number too, and a time with no offset is
 * read as local. For a browser screen that only labels or
 * compares a time an API sent as text: it loads no polyfill, where
 * `Temporal.Instant.from` in a browser bundle costs about 19 KB gzip.
 */
export function isoToEpochMilliseconds(iso: string): number {
  // oxlint-disable-next-line house/no-date -- Temporal.Instant.from would put the polyfill in the bundle
  return Date.parse(iso);
}

/**
 * The UTC ISO 8601 text of an epoch time, always with three digits of
 * milliseconds ("2026-12-17T10:00:00.000Z"). Drops a fraction of a
 * millisecond, and loads no polyfill.
 */
export function epochMillisecondsToIso(milliseconds: number): string {
  // oxlint-disable-next-line house/no-date -- Temporal.Instant would put the polyfill in the bundle
  return new Date(milliseconds).toISOString();
}
