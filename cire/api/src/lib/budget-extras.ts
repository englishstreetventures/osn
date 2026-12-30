import type { ServiceCategory } from "./service-categories";

interface BudgetExtraItem {
  /** Stable identity; lower-case words joined by hyphens. Never renamed. */
  readonly key: string;
  readonly category: ServiceCategory;
  readonly name: string;
  /** One plain question for the vendor who would charge it. */
  readonly ask: string;
}

/** Costs couples often miss, in display order: service by service, then the
 *  order within each. They carry no price. */
export const BUDGET_EXTRAS = [
  {
    key: "venue-overtime",
    category: "venue",
    name: "Venue overtime",
    ask: "What does it cost if we stay past the end time?",
  },
  {
    key: "corkage",
    category: "venue",
    name: "Corkage",
    ask: "Do you charge corkage if we bring our own drinks?",
  },
  {
    key: "cleaning-security",
    category: "venue",
    name: "Cleaning and security",
    ask: "Are cleaning and security included in the price?",
  },
  {
    key: "weekend-holiday-surcharge",
    category: "venue",
    name: "Weekend or public holiday surcharge",
    ask: "Do you charge more on a weekend or a public holiday?",
  },
  {
    key: "supplier-meals",
    category: "catering",
    name: "Supplier meals",
    ask: "What do meals cost for the suppliers working on the day?",
  },
  {
    key: "cake-cutting",
    category: "catering",
    name: "Cake cutting",
    ask: "Do you charge to cut and serve the cake?",
  },
  {
    key: "photographer-overtime",
    category: "photography",
    name: "Photographer overtime",
    ask: "What does each extra hour cost if the day runs late?",
  },
  {
    key: "album-prints",
    category: "photography",
    name: "Album or prints",
    ask: "Are an album or prints included in the price?",
  },
  {
    key: "delivery-pack-down",
    category: "decor_styling",
    name: "Delivery and pack-down",
    ask: "Are delivery, set-up and pack-down included in the price?",
  },
  {
    key: "music-overtime",
    category: "music_entertainment",
    name: "Music overtime",
    ask: "What does each extra hour cost if we keep going?",
  },
  {
    key: "postage",
    category: "stationery",
    name: "Postage",
    ask: "What will each invitation cost to post, here and overseas?",
  },
  {
    key: "hair-makeup-trial",
    category: "hair_makeup",
    name: "Hair and makeup trial",
    ask: "Is a trial before the day included in the price?",
  },
  {
    key: "alterations",
    category: "attire",
    name: "Alterations",
    ask: "Are fittings and alterations included in the price?",
  },
  {
    key: "supplier-travel",
    category: "other",
    name: "Supplier travel",
    ask: "Do you charge for travel, parking or a place to stay?",
  },
  {
    key: "card-booking-fees",
    category: "other",
    name: "Card and booking fees",
    ask: "Do you add a card or booking fee to what we pay?",
  },
  {
    key: "insurance",
    category: "other",
    name: "Insurance",
    ask: "What are we covered for if we have to cancel or move the date?",
  },
  {
    key: "safety-net",
    category: "other",
    name: "Safety net for surprises",
    ask: "Could anything be added to this price after we book?",
  },
] as const satisfies readonly BudgetExtraItem[];

export type BudgetExtraKey = (typeof BUDGET_EXTRAS)[number]["key"];

export const BUDGET_EXTRA_KEYS = BUDGET_EXTRAS.map((extra) => extra.key);

export function isBudgetExtraKey(value: string): value is BudgetExtraKey {
  return (BUDGET_EXTRA_KEYS as readonly string[]).includes(value);
}
