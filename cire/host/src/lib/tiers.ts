/** The tiers, lowest first. The order is the ranking. */
export const TIERS = ["ivory", "gold", "crimson"] as const;
export type Tier = (typeof TIERS)[number];

/** A tier above the free one — what can be bought. */
export type PaidTier = Exclude<Tier, "ivory">;

/** The name an organiser sees for each tier. */
export const TIER_LABEL = {
  ivory: "Ivory",
  gold: "Gold",
  crimson: "Crimson",
} as const satisfies Record<Tier, string>;

export function isTier(value: unknown): value is Tier {
  return typeof value === "string" && (TIERS as readonly string[]).includes(value);
}

export function isPaidTier(value: unknown): value is PaidTier {
  return isTier(value) && value !== "ivory";
}

/** Whether a wedding on `held` has everything `min` includes. */
export function tierAtLeast(held: Tier, min: Tier): boolean {
  return TIERS.indexOf(held) >= TIERS.indexOf(min);
}

// DEFER: serves APIs that predate tiers until englishstreetventures/osn#1315 lands.
export function legacyTierFromEntitlements(entitlements: readonly string[]): Tier {
  if (entitlements.includes("vendors") || entitlements.includes("capacity_1000")) {
    return "crimson";
  }
  if (entitlements.includes("registry") || entitlements.includes("capacity_500")) return "gold";
  return "ivory";
}

/**
 * A wedding's tier as the portal acts on it.
 *
 * The list endpoint's `tier` when it sent one. A value this build does not
 * recognise reads as `ivory`, the tier that opens nothing paid, so an unknown
 * string can never unlock a module. With no `tier` at all the list came from
 * an API that predates tiers, and its legacy keys say what the wedding holds.
 */
export function tierOf(wedding: { tier?: unknown; entitlements?: readonly string[] }): Tier {
  if (wedding.tier === undefined) return legacyTierFromEntitlements(wedding.entitlements ?? []);
  return isTier(wedding.tier) ? wedding.tier : "ivory";
}
