import type { BudgetSnapshot, PaymentRow } from "./budget-store";

/** Which figure a line's amount is, as its row says it. */
export type PriceWord = "final" | "agreed" | "quote" | "estimate" | "payments" | "no price yet";

export interface LineFigures {
  cost: number;
  paid: number;
  agreed: boolean;
  word: PriceWord;
  undated: number;
}

export interface BudgetFigures {
  paid: number;
  agreed: number;
  estimated: number;
  cost: number;
  left: number | null;
  lines: ReadonlyMap<string, LineFigures>;
}

export function budgetFigures(
  _snapshot: BudgetSnapshot,
  _isBooked: (vendorId: string) => boolean,
): BudgetFigures {
  return { paid: 0, agreed: 0, estimated: 0, cost: 0, left: 0, lines: new Map() };
}

export interface DueGroup {
  key: "overdue" | "soon" | "later";
  label: string;
  payments: PaymentRow[];
  sum: number;
}

export function dueGroups(_payments: readonly PaymentRow[], _nowMs: number): DueGroup[] {
  return [];
}

export interface DueWords {
  late: boolean;
  text: string | null;
}

export function dueWords(_dueAt: string | null, _nowMs: number): DueWords {
  return { late: false, text: "" };
}
