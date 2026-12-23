import type { FrameId } from "@cire/invite-frames";

import type ClassicDocument from "./classic/Document.astro";

/** One frame's full-page Astro document: it owns fonts, preloads and which islands ship. */
interface FrameModule {
  default: typeof ClassicDocument;
}

/**
 * Frame id → a loader for its page. Loaded when asked for, so each frame is a
 * Worker chunk of its own, and a request evaluates only the frame it renders.
 * Keyed by the shared catalog's `FrameId` union, so adding a catalog entry
 * without a matching pack is a type error here. Never index this with a raw
 * string — go through `resolveFrameId` so unknown/missing ids fall back to
 * classic (a guest invite must never 500).
 * NOTE: imports `.astro`, so vitest must never import this module — pure logic
 * belongs in `resolve.ts`.
 */
export const registry = {
  classic: () => import("./classic/Document.astro"),
  gala: () => import("./gala/Document.astro"),
  atelier: () => import("./atelier/Document.astro"),
} satisfies Record<FrameId, () => Promise<FrameModule>>;
