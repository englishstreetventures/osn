/** One entry in the invite frame catalog. */
export interface FrameMeta {
  readonly id: string;
  /** Display name shown in the organiser selector. */
  readonly name: string;
  /** `premium` requires a wedding on Crimson, or one holding the one-off
   *  `premium_templates` entitlement. */
  readonly tier: "free" | "premium";
}

/**
 * The invite frame catalog — single source of truth for frame ids, names and
 * whether each is free or premium. `@cire/api` validates writes against it, the
 * organiser renders the selector from it, and `@cire/invites` keys its frame
 * registry off the derived `FrameId` union (a catalog entry without a matching
 * component pack is a type error there). Catalog: `classic`, `gala`, and
 * `atelier`, all free; the gate for `premium` tiers is built and tested but
 * dormant.
 */
export const FRAMES = [
  { id: "classic", name: "Classic", tier: "free" },
  { id: "gala", name: "Gala", tier: "free" },
  { id: "atelier", name: "Atelier", tier: "free" },
] as const satisfies readonly FrameMeta[];

/** Union of catalog frame ids (`"classic" | "gala" | "atelier"`). */
export type FrameId = (typeof FRAMES)[number]["id"];

/** The frame every wedding starts on and every unknown id falls back to. */
export const DEFAULT_FRAME_ID = "classic" satisfies FrameId;

/** Whether `value` is a catalog frame id. */
export function isFrameId(value: unknown): value is FrameId {
  return typeof value === "string" && FRAMES.some((f) => f.id === value);
}
