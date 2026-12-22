import type { AuthFetch } from "./api";
import { CACHE_MAX_AGE_MS, createWeddingCache } from "./wedding-cache";
import { readWeddingJson } from "./wedding-read";

export interface WeddingSettings {
  id: string;
  slug: string;
  displayName: string;
  weddingDate: string | null;
  guestCountEstimate: number | null;
  currency: string;
  budgetTotalMinor: number | null;
  /** The "kindly respond by" date (`YYYY-MM-DD`), or null for no deadline. */
  rsvpDeadline: string | null;
  /** IANA zone the deadline day is measured in; null ⇒ UTC. */
  rsvpDeadlineTimezone: string | null;
}

const cache = createWeddingCache<WeddingSettings>({ maxAgeMs: CACHE_MAX_AGE_MS });

export const settingsAccessor = (weddingId: string) => cache.accessor(weddingId);
export const ensureSettingsLoaded = (weddingId: string, fetcher: () => Promise<WeddingSettings>) =>
  cache.ensureLoaded(weddingId, fetcher);
/** The wedding's profile, read once and shared, as {@link ensureSettingsLoaded}
 *  with the one fetcher the rail and the Overview use. */
export const ensureSettings = (weddingId: string, authFetch: AuthFetch) =>
  ensureSettingsLoaded(
    weddingId,
    async () =>
      (await readWeddingJson<{ wedding: WeddingSettings }>(authFetch, weddingId, "/settings"))
        .wedding,
  );
/** Settings › Profile opened: the next load reads, whatever the cache holds. */
export const invalidateSettings = (weddingId: string) => cache.invalidate(weddingId);
/** The profile the save answered with: the newest there is. */
export const setFreshSettings = (weddingId: string, settings: WeddingSettings) =>
  cache.setFresh(weddingId, settings);

/** The budget total, saved from the Budget view, onto a loaded profile. */
export function patchBudgetTotal(weddingId: string, budgetTotalMinor: number | null): void {
  const settings = cache.peek(weddingId);
  if (settings) cache.setCached(weddingId, { ...settings, budgetTotalMinor });
}

export const dropSettings = (weddingId: string) => cache.drop(weddingId);
/** Test-only. */
export const __resetSettingsCache = () => cache.reset();
