export type SeedRegistrySettings = {
  readonly published: boolean;
  readonly headline: string;
  readonly message: string;
  readonly cashGiftsEnabled: boolean;
  readonly shippingAddress: string;
  /** ISO date (YYYY-MM-DD) before which the address stays hidden; null ⇒ visible. */
  readonly shippingVisibleFrom: string | null;
};

export type SeedRegistryItem = {
  readonly id: string;
  /** A gift to reserve, or a cash fund guests give money to. */
  readonly kind: "product" | "cash_fund";
  readonly title: string;
  readonly description: string | null;
  readonly externalUrl: string | null;
  readonly priceMinor: number | null;
  readonly quantityWanted: number;
  readonly category: string | null;
  /** A cash fund's goal, or a group gift's target, minor units; null on every product. */
  readonly targetMinor: number | null;
  /** On a cash fund with a target: a group gift. Absent reads as false. */
  readonly allowPartial?: boolean;
  readonly sortOrder: number;
};

export type SeedRegistryClaim = {
  readonly id: string;
  readonly itemId: string;
  /** A canonical seeded household — see guests.ts. */
  readonly familyId: string;
  readonly quantity: number;
  readonly status: "reserved" | "purchased";
  readonly note: string | null;
  readonly displayName: string | null;
  /** Days before seed time the couple sent thanks; null ⇒ not thanked yet. */
  readonly thankedDaysAgo: number | null;
  /** Days before seed time the claim was made. */
  readonly daysAgo: number;
};

export const registrySettings = {
  published: true,
  headline: "Our registry",
  message:
    "Your being there is the gift — but if you'd like to mark the day with something, here is our list.",
  cashGiftsEnabled: false,
  shippingAddress: "12 Wharf Road, Birchgrove NSW 2041",
  shippingVisibleFrom: null,
} as const satisfies SeedRegistrySettings;

const item = (n: number): string => `reg_c4b8a2f1-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const registryItems = [
  {
    kind: "product",
    id: item(1),
    title: "Cast-iron casserole, 26cm",
    description: "Anything oven-to-table. Blue if there's a choice.",
    externalUrl: "https://example.com/kitchen/cast-iron-casserole",
    priceMinor: 45_000,
    quantityWanted: 1,
    category: "Kitchen",
    targetMinor: null,
    sortOrder: 0,
  },
  {
    kind: "product",
    id: item(2),
    title: "Stand mixer",
    description: null,
    externalUrl: "https://example.com/kitchen/stand-mixer",
    priceMinor: 79_900,
    quantityWanted: 1,
    category: "Kitchen",
    targetMinor: null,
    sortOrder: 1,
  },
  {
    kind: "product",
    id: item(3),
    title: "Espresso machine",
    description: "The one gift that gets used every single morning.",
    externalUrl: "https://example.com/kitchen/espresso-machine",
    priceMinor: 129_900,
    quantityWanted: 1,
    category: "Kitchen",
    targetMinor: null,
    sortOrder: 2,
  },
  {
    kind: "product",
    id: item(4),
    title: "Wine glasses, set of six",
    description: "Two sets would not go astray.",
    externalUrl: "https://example.com/table/wine-glasses",
    priceMinor: 12_000,
    quantityWanted: 2,
    category: "Table",
    targetMinor: null,
    sortOrder: 3,
  },
  {
    kind: "product",
    id: item(5),
    title: "Cutlery set, 24 piece",
    description: null,
    externalUrl: "https://example.com/table/cutlery-set",
    priceMinor: 34_900,
    quantityWanted: 1,
    category: "Table",
    targetMinor: null,
    sortOrder: 4,
  },
  {
    kind: "product",
    id: item(6),
    title: "Hand-thrown serving platter",
    description: "Made in Bowral, so no two are the same.",
    externalUrl: "https://example.com/table/serving-platter",
    priceMinor: 18_000,
    quantityWanted: 1,
    category: "Table",
    targetMinor: null,
    sortOrder: 5,
  },
  {
    kind: "product",
    id: item(7),
    title: "Linen bedding set, queen",
    description: null,
    externalUrl: "https://example.com/home/linen-bedding",
    priceMinor: 39_900,
    quantityWanted: 1,
    category: "Home",
    targetMinor: null,
    sortOrder: 6,
  },
  {
    kind: "product",
    id: item(8),
    title: "Wool throw",
    description: null,
    externalUrl: "https://example.com/home/wool-throw",
    priceMinor: 24_900,
    quantityWanted: 2,
    category: "Home",
    targetMinor: null,
    sortOrder: 7,
  },
  {
    kind: "product",
    id: item(9),
    title: "Picnic hamper",
    description: "For the drive up the coast afterwards.",
    externalUrl: "https://example.com/outdoors/picnic-hamper",
    priceMinor: 15_900,
    quantityWanted: 1,
    category: "Outdoors",
    targetMinor: null,
    sortOrder: 8,
  },
  {
    kind: "product",
    id: item(10),
    title: "A recipe you actually cook",
    description: "Written out, in your handwriting. That's the whole gift.",
    externalUrl: null,
    priceMinor: null,
    quantityWanted: 1,
    category: null,
    targetMinor: null,
    sortOrder: 9,
  },
  {
    kind: "cash_fund",
    id: item(11),
    title: "Honeymoon in Kyoto",
    description: "Trains, temples and one very good dinner.",
    externalUrl: null,
    priceMinor: null,
    quantityWanted: 1,
    category: null,
    targetMinor: 500_000,
    sortOrder: 10,
  },
  {
    kind: "cash_fund",
    id: item(12),
    title: "A record player and speakers",
    description: "For slow Sunday mornings.",
    externalUrl: null,
    priceMinor: null,
    quantityWanted: 1,
    category: null,
    targetMinor: 150_000,
    allowPartial: true,
    sortOrder: 11,
  },
] as const satisfies readonly SeedRegistryItem[];

export const registryClaims = [
  {
    id: "rgc_c4b8a2f1-0000-4000-8000-000000000001",
    itemId: item(3),
    familyId: "a0000000-0000-4000-8000-000000000001",
    quantity: 1,
    status: "purchased",
    note: "Ordered — it should land the week before.",
    displayName: "The Testfamilys",
    thankedDaysAgo: 3,
    daysAgo: 21,
  },
  {
    id: "rgc_c4b8a2f1-0000-4000-8000-000000000002",
    itemId: item(4),
    familyId: "a0000000-0000-4000-8000-000000000002",
    quantity: 1,
    status: "purchased",
    note: null,
    displayName: null,
    thankedDaysAgo: null,
    daysAgo: 14,
  },
  {
    id: "rgc_c4b8a2f1-0000-4000-8000-000000000003",
    itemId: item(8),
    familyId: "a0000000-0000-4000-8000-000000000003",
    quantity: 1,
    status: "reserved",
    note: "Hope the colour's right.",
    displayName: "Auntie Ros",
    thankedDaysAgo: null,
    daysAgo: 6,
  },
] as const satisfies readonly SeedRegistryClaim[];
