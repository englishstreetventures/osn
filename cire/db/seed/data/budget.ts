export type SeedPayment = {
  readonly id: string;
  readonly label: string;
  readonly amountMinor: number;
  /** ISO date (YYYY-MM-DD) the payment is due, or null for one already settled. */
  readonly dueAt: string | null;
  /** Days before seed time this was paid; null while outstanding. */
  readonly paidDaysAgo: number | null;
};

export type SeedBudgetItem = {
  readonly id: string;
  readonly category: string;
  readonly name: string;
  readonly estimateMinor: number | null;
  readonly quotedMinor: number | null;
  readonly actualMinor: number | null;
  /** Price per guest; set only on a per-head line, whose estimate is null. */
  readonly unitPriceMinor?: number;
  readonly notes: string | null;
  readonly payments: readonly SeedPayment[];
};

const item = (n: number): string => `bud_e2a1c0d4-0000-4000-8000-${String(n).padStart(12, "0")}`;
const pay = (n: number): string => `pay_e2a1c0d4-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const budgetItems = [
  {
    id: item(1),
    category: "venue",
    name: "Reception venue",
    estimateMinor: 3_200_000,
    quotedMinor: 3_450_000,
    actualMinor: null,
    notes: "Quote came in over the estimate — minimum spend on a Saturday.",
    payments: [
      { id: pay(1), label: "Deposit", amountMinor: 690_000, dueAt: null, paidDaysAgo: 120 },
      {
        id: pay(2),
        label: "Balance",
        amountMinor: 2_760_000,
        dueAt: "2026-10-25",
        paidDaysAgo: null,
      },
    ],
  },
  {
    id: item(2),
    category: "catering",
    name: "Dinner and canapés",
    estimateMinor: null,
    quotedMinor: 2_940_000,
    actualMinor: null,
    unitPriceMinor: 5_000,
    notes: "Final numbers due with the balance.",
    payments: [
      { id: pay(3), label: "Deposit", amountMinor: 588_000, dueAt: null, paidDaysAgo: 90 },
      {
        id: pay(4),
        label: "Balance",
        amountMinor: 2_352_000,
        dueAt: "2026-11-10",
        paidDaysAgo: null,
      },
    ],
  },
  {
    id: item(3),
    category: "photography",
    name: "Photographer — full day",
    estimateMinor: 650_000,
    quotedMinor: 620_000,
    actualMinor: 620_000,
    notes: null,
    payments: [
      { id: pay(5), label: "Deposit", amountMinor: 200_000, dueAt: null, paidDaysAgo: 150 },
      { id: pay(6), label: "Balance", amountMinor: 420_000, dueAt: null, paidDaysAgo: 10 },
    ],
  },
  {
    id: item(4),
    category: "videography",
    name: "Videographer — ceremony and speeches",
    estimateMinor: 450_000,
    quotedMinor: null,
    actualMinor: null,
    notes: "Two quotes outstanding.",
    payments: [],
  },
  {
    id: item(5),
    category: "decor_styling",
    name: "Styling and lighting",
    estimateMinor: 420_000,
    quotedMinor: 445_000,
    actualMinor: null,
    notes: null,
    payments: [],
  },
  {
    id: item(6),
    category: "florals",
    name: "Mandap and table florals",
    estimateMinor: 380_000,
    quotedMinor: 412_000,
    actualMinor: null,
    notes: null,
    payments: [],
  },
  {
    id: item(7),
    category: "music_entertainment",
    name: "DJ and dhol players",
    estimateMinor: 300_000,
    quotedMinor: 285_000,
    actualMinor: 285_000,
    notes: null,
    payments: [
      { id: pay(7), label: "Full fee", amountMinor: 285_000, dueAt: null, paidDaysAgo: 30 },
    ],
  },
  {
    id: item(8),
    category: "celebrant",
    name: "Celebrant",
    estimateMinor: 90_000,
    quotedMinor: 90_000,
    actualMinor: null,
    notes: null,
    payments: [
      { id: pay(8), label: "Booking fee", amountMinor: 30_000, dueAt: null, paidDaysAgo: 200 },
      { id: pay(9), label: "Balance", amountMinor: 60_000, dueAt: "2026-11-20", paidDaysAgo: null },
    ],
  },
  {
    id: item(9),
    category: "cake",
    name: "Three-tier cake",
    estimateMinor: 120_000,
    quotedMinor: null,
    actualMinor: null,
    notes: null,
    payments: [],
  },
  {
    id: item(10),
    category: "stationery",
    name: "Invitations and signage",
    estimateMinor: 95_000,
    quotedMinor: 88_000,
    actualMinor: 88_000,
    notes: null,
    payments: [],
  },
  {
    id: item(11),
    category: "hair_makeup",
    name: "Hair and makeup, both sides",
    estimateMinor: 260_000,
    quotedMinor: 275_000,
    actualMinor: null,
    notes: null,
    payments: [{ id: pay(10), label: "Trial", amountMinor: 45_000, dueAt: null, paidDaysAgo: 20 }],
  },
  {
    id: item(12),
    category: "transport",
    name: "Guest coaches and the car",
    estimateMinor: 180_000,
    quotedMinor: null,
    actualMinor: null,
    notes: null,
    payments: [],
  },
  {
    id: item(13),
    category: "attire",
    name: "Outfits and jewellery",
    estimateMinor: 700_000,
    quotedMinor: null,
    actualMinor: 760_000,
    notes: "Came in over — the second outfit was not in the estimate.",
    payments: [],
  },
  {
    id: item(14),
    category: "other",
    name: "Contingency",
    estimateMinor: 300_000,
    quotedMinor: null,
    actualMinor: null,
    notes: null,
    payments: [],
  },
] as const satisfies readonly SeedBudgetItem[];
