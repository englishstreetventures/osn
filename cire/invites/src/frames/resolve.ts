import { DEFAULT_FRAME_ID, isFrameId, type FrameId } from "@cire/invite-frames";

/**
 * Resolve a stored frame id to a renderable catalog id. Unknown, missing, or
 * malformed ids fall back to the default frame — a guest invite must never
 * 500 (or render blank) because a wedding row references a frame this deploy
 * doesn't ship. Kept free of `.astro` imports so vitest can exercise it (the
 * registry itself can't be unit-tested — vitest can't load Astro components).
 */
export function resolveFrameId(value: unknown): FrameId {
  return isFrameId(value) ? value : DEFAULT_FRAME_ID;
}
