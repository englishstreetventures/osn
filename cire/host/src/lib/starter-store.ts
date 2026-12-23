import { CACHE_MAX_AGE_MS, createWeddingCache } from "./wedding-cache";

/** One template item as the preview gives it. */
export interface StarterPreviewItem {
  key: string;
  title: string;
  timeframeBucket: string;
  /** `YYYY-MM-DD`, or null when there is nothing to count from. */
  dueAt: string | null;
  /** `added`: on the checklist already. `removed`: the couple deleted it. */
  state: "new" | "added" | "removed";
}

export interface StarterPreview {
  /** The day the due dates count from (`YYYY-MM-DD`), or null for a wedding
   *  with neither a month nor an event. */
  countsFrom: string | null;
  items: StarterPreviewItem[];
}

/** The preview as an API answers it: an older one sends only `weddingDate`. */
export interface StarterPreviewWire extends Omit<StarterPreview, "countsFrom"> {
  countsFrom?: string | null;
  weddingDate?: string | null;
}

/** The preview from either shape of answer. */
export function starterPreviewFrom(wire: StarterPreviewWire): StarterPreview {
  // DEFER: weddingDate is read where countsFrom is missing until englishstreetventures/osn#2979 lands.
  return { countsFrom: wire.countsFrom ?? wire.weddingDate ?? null, items: wire.items };
}

const cache = createWeddingCache<StarterPreview>({ maxAgeMs: CACHE_MAX_AGE_MS });

export const starterPreviewAccessor = (weddingId: string) => cache.accessor(weddingId);
export const hasStarterPreview = (weddingId: string) => cache.has(weddingId);
export const ensureStarterPreviewLoaded = (
  weddingId: string,
  fetcher: () => Promise<StarterPreview>,
) => cache.ensureLoaded(weddingId, fetcher);
export const invalidateStarterPreview = (weddingId: string) => cache.invalidate(weddingId);
export const dropStarterPreview = (weddingId: string) => cache.drop(weddingId);
/** Test-only. */
export const __resetStarterPreview = () => cache.reset();
