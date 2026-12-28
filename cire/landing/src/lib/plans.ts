import { type Plan as SharedPlan, PLANS as SHARED_PLANS } from "@cire/ui/plans";

/**
 * A plan as the pricing section publishes it: what it is, from `@cire/ui/plans`,
 * and its price, the offer as the owner set it.
 *
 * What a wedding pays is the price of its product in the billing Worker
 * (`cire/billing/src/products.ts`). The amounts here are the published offer,
 * checked by hand against those prices before a release; nothing compares them
 * automatically. The guest caps and the
 * list of tiers are compared: `tests/lib/plans.test.ts` holds them to
 * `TIERS` and `TIER_GUEST_CAP` in `cire/api/src/services/tiers.ts`.
 */
export interface Plan extends SharedPlan {
  /** Australian dollars, paid once for the wedding; 0 is free. */
  readonly price: number;
}

const PRICE = { ivory: 0, gold: 79, crimson: 149 } as const satisfies Record<Plan["id"], number>;

export const PLANS: readonly Plan[] = SHARED_PLANS.map((plan) =>
  Object.assign({ price: PRICE[plan.id] }, plan),
);

/** What a wedding already on Gold pays to move to Crimson, in Australian dollars. */
export const GOLD_TO_CRIMSON_PRICE = 70;
