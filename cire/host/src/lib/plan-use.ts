import { isCount } from "./people-limit";
import { isTier, type Tier } from "./tiers";

/** The most guests and people a plan lets a wedding hold. */
export interface PlanLimits {
  guests: number;
  people: number;
}

/** A wedding's plan, what is used of it, and every plan's limits, as
 *  `GET …/settings?include=plan` answers them. */
export interface PlanUse {
  tier: Tier;
  guests: number;
  people: number;
  limits: Record<Tier, PlanLimits>;
}

function readLimits(value: unknown): PlanLimits | null {
  if (typeof value !== "object" || value === null) return null;
  const { guests, people } = value as { guests?: unknown; people?: unknown };
  return isCount(guests) && isCount(people) ? { guests, people } : null;
}

function readEveryLimit(value: unknown): PlanUse["limits"] | null {
  if (typeof value !== "object" || value === null) return null;
  const answered = value as { ivory?: unknown; gold?: unknown; crimson?: unknown };
  const ivory = readLimits(answered.ivory);
  const gold = readLimits(answered.gold);
  const crimson = readLimits(answered.crimson);
  return ivory && gold && crimson ? { ivory, gold, crimson } : null;
}

/**
 * The plan's use in `value`, or `null` when it carries none (an older API) or
 * any part of it is missing or malformed. A count is never guessed at: the page
 * then names the plan and leaves the numbers out.
 */
export function readPlanUse(value: unknown): PlanUse | null {
  if (typeof value !== "object" || value === null) return null;
  const { tier, guests, people, limits } = value as {
    tier?: unknown;
    guests?: unknown;
    people?: unknown;
    limits?: unknown;
  };
  const every = readEveryLimit(limits);
  if (!isTier(tier) || !isCount(guests) || !isCount(people) || !every) return null;
  return { tier, guests, people, limits: every };
}

/** A count with its thousands grouped: "1,000". */
export const grouped = (count: number): string => count.toLocaleString("en-AU");

/** What a wedding over its plan's limit reads, or `null` while it is not. It
 *  keeps everyone it has, and the API refuses the next one. */
export function overLimitMessage(
  kind: "guests" | "people",
  used: number,
  limit: number,
): string | null {
  if (used <= limit) return null;
  return `This wedding has ${grouped(used)} ${kind}, more than its plan's limit of ${grouped(limit)}. Everyone keeps their place, but you can't add more.`;
}
