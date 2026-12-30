import type { AuthFetch } from "./api";
import { CACHE_MAX_AGE_MS, createWeddingCache } from "./wedding-cache";
import { readWeddingJson } from "./wedding-read";
import type { CodeStyle } from "./wedding-summary";

export interface WeddingSettings {
  id: string;
  slug: string;
  displayName: string;
  /** Where the couple are based, an ISO 3166 code, or null while they have not
   *  said. An older API sends none, which reads as null. */
  country?: string | null;
  /** The month the wedding starts in (`YYYY-MM`), or null while not decided.
   *  An older API sends none, so read it with `monthOf`. */
  weddingMonth?: string | null;
  // DEFER: weddingDate, the only one an older API sends, is read until englishstreetventures/osn#2979 lands.
  weddingDate: string | null;
  guestCountEstimate: number | null;
  currency: string;
  budgetTotalMinor: number | null;
  /** The "kindly respond by" date (`YYYY-MM-DD`), or null for no deadline. */
  rsvpDeadline: string | null;
  /** IANA zone the deadline day is measured in; null ⇒ UTC. */
  rsvpDeadlineTimezone: string | null;
  /** The style the household codes are made in. An older API sends none. */
  codeStyle?: CodeStyle;
}

const cache = createWeddingCache<WeddingSettings>({ maxAgeMs: CACHE_MAX_AGE_MS });

const settingsFetcher = (weddingId: string, authFetch: AuthFetch) => async () =>
  (await readWeddingJson<{ wedding: WeddingSettings }>(authFetch, weddingId, "/settings")).wedding;

export const settingsAccessor = (weddingId: string) => cache.accessor(weddingId);
/** Whether the last read of the settings failed, whichever view made it. */
export const settingsFailedAccessor = (weddingId: string) => cache.failed(weddingId);
export const ensureSettingsLoaded = (weddingId: string, fetcher: () => Promise<WeddingSettings>) =>
  cache.ensureLoaded(weddingId, fetcher);
/** The wedding's profile, read once and shared, as {@link ensureSettingsLoaded}
 *  with the one fetcher the rail and the Overview use. */
export const ensureSettings = (weddingId: string, authFetch: AuthFetch) =>
  ensureSettingsLoaded(weddingId, settingsFetcher(weddingId, authFetch));
/** Read a held profile again once it is a minute old, for a reader a co-host's
 *  change would mislead. A failed read keeps the held one and rejects. */
export const refreshSettings = (weddingId: string, authFetch: AuthFetch) =>
  cache.refresh(weddingId, settingsFetcher(weddingId, authFetch), CACHE_MAX_AGE_MS);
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

/** The wedding's currency, and its budget total where that is known too. */
export type CurrencyAndTotal = Pick<WeddingSettings, "currency"> &
  Partial<Pick<WeddingSettings, "budgetTotalMinor">>;

/** The currency, and the total if given, onto a loaded profile. */
export function patchCurrencyAndTotal(weddingId: string, held: CurrencyAndTotal): void {
  const settings = cache.peek(weddingId);
  if (settings) cache.setCached(weddingId, { ...settings, ...held });
}

export const dropSettings = (weddingId: string) => cache.drop(weddingId);
/** Test-only. */
export const __resetSettingsCache = () => cache.reset();
