import {
  type BudgetItemRow,
  type BudgetSnapshot,
  lineCost,
  lineEstimate,
  type PaymentRow,
  paymentsByLine,
  paymentTotals,
} from "./budget-store";
import { daysUntil } from "./event-day";

/** Which figure a line's amount is, as its row says it. */
export type PriceWord = "final" | "agreed" | "quote" | "estimate" | "payments" | "no price yet";

/** What one line comes to. */
export interface LineFigures {
  /** The price, or the payments where they add up to more. */
  cost: number;
  paid: number;
  /** There is a final price, or a quote from a vendor who is booked. */
  agreed: boolean;
  word: PriceWord;
  /** The part of the price no payment covers yet. Below zero, the payments
   *  come to that much more than the price. */
  undated: number;
}

/** What a budget comes to. `paid`, `agreed` and `estimated` add up to `cost`. */
export interface BudgetFigures {
  paid: number;
  /** Still to pay on lines whose price is agreed. */
  agreed: number;
  /** Still to pay on every other line. */
  estimated: number;
  cost: number;
  /** The total less `cost`; `null` while no total is set. */
  left: number | null;
  lines: ReadonlyMap<string, LineFigures>;
}

function wordFor(item: BudgetItemRow, estimate: number | null, booked: boolean): PriceWord {
  if (item.actualMinor !== null) return "final";
  if (item.quotedMinor !== null) return booked ? "agreed" : "quote";
  return estimate === null ? "no price yet" : "estimate";
}

function figuresOf(
  item: BudgetItemRow,
  payments: readonly PaymentRow[],
  rsvpsClosed: boolean,
  booked: boolean,
): LineFigures {
  const estimate = lineEstimate(item, rsvpsClosed);
  const { paid, total } = paymentTotals(payments);
  const word = wordFor(item, estimate, booked);
  const price = item.actualMinor ?? item.quotedMinor ?? estimate ?? 0;
  return {
    cost: lineCost(item, rsvpsClosed, payments),
    paid,
    agreed: word === "final" || word === "agreed",
    word: word === "no price yet" && total > 0 ? "payments" : word,
    undated: price - total,
  };
}

/**
 * Paid, agreed and estimated, over the lines of a budget. Marking a payment
 * paid moves its amount into `paid` and changes neither `cost` nor `left`.
 */
export function budgetFigures(
  snapshot: BudgetSnapshot,
  isBooked: (vendorId: string) => boolean,
): BudgetFigures {
  const payments = paymentsByLine(snapshot.payments);
  const lines = new Map<string, LineFigures>();
  const sums = { paid: 0, agreed: 0, estimated: 0, cost: 0 };
  for (const item of snapshot.items) {
    const line = figuresOf(
      item,
      payments.get(item.id) ?? [],
      snapshot.rsvpsClosed ?? false,
      item.vendorId != null && isBooked(item.vendorId),
    );
    lines.set(item.id, line);
    sums.paid += line.paid;
    sums[line.agreed ? "agreed" : "estimated"] += line.cost - line.paid;
    sums.cost += line.cost;
  }
  const total = snapshot.budgetTotalMinor;
  return { ...sums, left: total === null ? null : total - sums.cost, lines };
}

const SOON_DAYS = 30;

const DUE_GROUPS = [
  { key: "overdue", label: "Overdue" },
  { key: "soon", label: `Next ${SOON_DAYS} days` },
  { key: "later", label: "Later" },
] as const;

export interface DueGroup {
  key: (typeof DUE_GROUPS)[number]["key"];
  label: string;
  payments: PaymentRow[];
  sum: number;
}

const daysTo = (dueAt: string | null, nowMs: number): number | null =>
  dueAt === null ? null : daysUntil(dueAt, nowMs);

function groupOf(days: number): DueGroup["key"] {
  if (days < 0) return "overdue";
  return days <= SOON_DAYS ? "soon" : "later";
}

/** The unpaid payments by when they fall due, soonest first, with no empty
 *  group. One with no date, or a date nobody can read, comes last. */
export function dueGroups(payments: readonly PaymentRow[], nowMs: number): DueGroup[] {
  const dated = payments
    .filter((payment) => payment.paidAt === null)
    .map((payment) => ({ payment, days: daysTo(payment.dueAt, nowMs) ?? Infinity }))
    .toSorted((a, b) => (a.days === b.days ? 0 : a.days - b.days));
  return DUE_GROUPS.map(({ key, label }) => {
    const rows = dated.filter((row) => groupOf(row.days) === key).map((row) => row.payment);
    return { key, label, payments: rows, sum: paymentTotals(rows).total };
  }).filter((group) => group.payments.length > 0);
}

export interface DueWords {
  late: boolean;
  /** `null` where there is no date to say. */
  text: string | null;
}

const DAY = { day: "numeric", month: "short", timeZone: "UTC" } as const;
const thisYear = new Intl.DateTimeFormat("en-AU", DAY);
const anotherYear = new Intl.DateTimeFormat("en-AU", { ...DAY, year: "numeric" });

/** When a payment falls due, in the fewest words: "20 days late", "today", "30 Dec". */
export function dueWords(dueAt: string | null, nowMs: number): DueWords {
  const days = daysTo(dueAt, nowMs);
  if (days === null) return { late: false, text: null };
  if (days < 0) return { late: true, text: days === -1 ? "1 day late" : `${-days} days late` };
  if (days === 0) return { late: false, text: "today" };
  if (days === 1) return { late: false, text: "tomorrow" };
  const now = new Date(nowMs);
  const date = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + days));
  const words = date.getUTCFullYear() === now.getFullYear() ? thisYear : anotherYear;
  return { late: false, text: words.format(date) };
}
