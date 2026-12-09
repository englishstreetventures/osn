import { CACHE_MAX_AGE_MS, createWeddingCache } from "./wedding-cache";

/** One template item as the preview gives it. */
export interface StarterPreviewItem {
  key: string;
  title: string;
  timeframeBucket: string;
  /** `YYYY-MM-DD`, or null when the wedding has no date. */
  dueAt: string | null;
  /** `added`: on the checklist already. `removed`: the couple deleted it. */
  state: "new" | "added" | "removed";
}

export interface StarterPreview {
  weddingDate: string | null;
  items: StarterPreviewItem[];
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
