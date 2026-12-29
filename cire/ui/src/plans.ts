/** What a plan is called, how many guests it holds and what it adds. */
export interface Plan {
  /** The tier id cire-api stores on the wedding. */
  readonly id: "ivory" | "gold" | "crimson";
  readonly name: string;
  /** The most guests the tier lets a wedding hold. */
  readonly guestCap: number;
  readonly description: string;
  readonly inclusions: readonly string[];
}

/**
 * The plans, lowest first, in the words the marketing site publishes. They hold
 * no price: the site adds the published offer, and the host portal reads what a
 * wedding pays from the billing Worker's catalogue.
 */
export const PLANS: readonly Plan[] = [
  {
    id: "ivory",
    name: "Ivory",
    guestCap: 100,
    description: "The invitation, and every reply to it.",
    inclusions: [
      "Classic, Gala and Atelier frames",
      "Events, guest list and replies",
      "Guest import and household codes",
      "Co-hosts to plan with you",
      "Vendor directory, and enquiries to vendors",
    ],
  },
  {
    id: "gold",
    name: "Gold",
    guestCap: 500,
    description: "For planning the day around it.",
    inclusions: [
      "Everything in Ivory",
      "Seating chart",
      "Run sheet for the day",
      "Budget and checklist",
      "Gift registry and gift log",
    ],
  },
  {
    id: "crimson",
    name: "Crimson",
    guestCap: 1000,
    description: "For the whole wedding team.",
    inclusions: [
      "Everything in Gold",
      "An envelope for your invitation",
      "Your vendors in one place",
      "Vendor quotes in your budget",
    ],
  },
];
