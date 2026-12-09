import { isTier } from "../services/tiers";
import type { Tier } from "../services/tiers";

/** The OSN profile id `osnAuth()` resolved, or undefined if it never ran. */
export function readOsnProfileId(ctx: unknown): string | undefined {
  if (typeof ctx !== "object" || ctx === null || !("osnProfileId" in ctx)) return undefined;
  const value = ctx.osnProfileId;
  return typeof value === "string" ? value : undefined;
}

/**
 * Whether a role gate (weddingMember/weddingEditor/weddingOwner) already parked
 * an error. Only the presence matters — the gate's own onBeforeHandle owns the
 * response.
 */
export function hasWeddingGateError(ctx: unknown): boolean {
  if (typeof ctx !== "object" || ctx === null || !("weddingGateError" in ctx)) return false;
  return Boolean(ctx.weddingGateError);
}

/**
 * The wedding's plan tier, as the role gate (weddingMember/weddingEditor/
 * weddingOwner/weddingRunSheet) read it from the same row it authorised the
 * caller against. `weddingTier(db, min)` reads this instead of running a query
 * of its own. Anything that is not a known tier — the gate never ran, or it
 * refused and parked no tier — comes back `undefined`, and the tier gate then
 * reads the tier itself.
 */
export function readWeddingTier(ctx: unknown): Tier | undefined {
  if (typeof ctx !== "object" || ctx === null || !("weddingTier" in ctx)) return undefined;
  const value = ctx.weddingTier;
  return isTier(value) ? value : undefined;
}
