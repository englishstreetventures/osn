import type { FrameId } from "@cire/invite-frames";

import AtelierDocument from "./atelier/Document.astro";
import ClassicDocument from "./classic/Document.astro";
import GalaDocument from "./gala/Document.astro";

/** One renderable frame pack. */
interface FrameEntry {
  /** Full-page Astro document — owns fonts, preloads, and which islands ship. */
  Document: typeof ClassicDocument;
}

/**
 * Frame id → component tree. Keyed by the shared catalog's `FrameId` union,
 * so adding a catalog entry without a matching pack is a type error here.
 * Never index this with a raw string — go through `resolveFrameId` so
 * unknown/missing ids fall back to classic (a guest invite must never 500).
 * NOTE: imports `.astro`, so vitest must never import this module — pure logic
 * belongs in `resolve.ts`.
 */
export const registry = {
  classic: { Document: ClassicDocument },
  gala: { Document: GalaDocument },
  atelier: { Document: AtelierDocument },
} satisfies Record<FrameId, FrameEntry>;
