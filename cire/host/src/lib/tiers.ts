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

/**
 * A wedding's tier as the portal acts on it: the list endpoint's `tier`. A
 * missing one, or a value this build does not recognise, reads as `ivory`, the
 * tier that opens nothing paid, so neither can ever unlock a module.
 */
export function tierOf(wedding: { tier?: unknown }): Tier {
  return isTier(wedding.tier) ? wedding.tier : "ivory";
}
