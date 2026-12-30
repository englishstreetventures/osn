import {
  type BudgetItemRow,
  type BudgetSnapshot,
  lineEstimate,
  paymentTotals,
} from "./budget-store";
import type { AddedLine } from "./budget-writes";
import { isVendorDeleted } from "./deleted-vendors";
import { formatMinor } from "./money";

const NO_LINES: BudgetItemRow[] = [];

/** Every vendor's lines, each list with the first made first. */
export function linesByVendor(
  snapshot: BudgetSnapshot | null,
): (vendorId: string) => BudgetItemRow[] {
  const lines = new Map<string, BudgetItemRow[]>();
  for (const line of snapshot?.items ?? []) {
    if (line.vendorId == null) continue;
    const held = lines.get(line.vendorId);
    if (held) held.push(line);
    else lines.set(line.vendorId, [line]);
  }
  for (const held of lines.values())
    held.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  return (vendorId) => lines.get(vendorId) ?? NO_LINES;
}

/** The question asked of a wedding whose budget has a line in the vendor's category. */
export const OLDER_LINE_WORDS =
  "Your budget has a line this could be. Choose it, or add a new one.";

/** The lines a vendor could be linked to: those with no vendor, or one being
 *  deleted. A cost couples often miss is never one: it is on top of a vendor's price. */
export interface LinkableLines {
  /** In the vendor's own category, so perhaps the line this vendor is. */
  alike: BudgetItemRow[];
  other: BudgetItemRow[];
}

export function linkableLines(snapshot: BudgetSnapshot | null, category: string): LinkableLines {
  const free = (snapshot?.items ?? []).filter(
    (it) => it.extraKey == null && (it.vendorId == null || isVendorDeleted(it.vendorId)),
  );
  return {
    alike: free.filter((it) => it.category === category),
    other: free.filter((it) => it.category !== category),
  };
}

/** A line's figures in words, as the Budget has them: `quote $4,800 · $1,000 paid of $2,000`. */
export function lineFigures(
  line: BudgetItemRow,
  snapshot: BudgetSnapshot,
  currency: string,
): string {
  const money = (minor: number) => formatMinor(minor, currency, { wholeUnits: "exact" });
  const estimate = lineEstimate(line, snapshot.rsvpsClosed ?? false);
  const { paid, total } = paymentTotals(
    snapshot.payments.filter((p) => p.budgetItemId === line.id),
  );
  const parts = [
    line.quotedMinor != null
      ? `quote ${money(line.quotedMinor)}`
      : estimate != null && `estimate ${money(estimate)}`,
    line.actualMinor != null && `actual ${money(line.actualMinor)}`,
    total > 0 && `${money(paid)} paid of ${money(total)}`,
  ].filter((part) => part !== false);
  return parts.length === 0 ? "no figures yet" : parts.join(" · ");
}

/** The vendor's quote and what the budget has for them, where the two differ. */
export type QuotesApart =
  | { lines: 1; theirs: number; line: BudgetItemRow; ours: number | null }
  | { lines: number; theirs: number; line: null; ours: number };

/**
 * `null` when they agree, or there is nothing to compare. Only a vendor with
 * one line has a line to put right; with more, which one is the couple's to say.
 */
export function quotesApart(
  theirs: number | null,
  lines: readonly BudgetItemRow[],
): QuotesApart | null {
  const [line] = lines;
  if (theirs === null || !line) return null;
  if (lines.length === 1) {
    return line.quotedMinor === theirs ? null : { lines: 1, theirs, line, ours: line.quotedMinor };
  }
  const ours = lines.reduce((sum, it) => sum + (it.quotedMinor ?? 0), 0);
  return ours === theirs ? null : { lines: lines.length, theirs, line: null, ours };
}

/** What an add came to, in the words of its toast. */
export function saidOfAdd({ created, item }: AddedLine, currency: string | null): string {
  if (created === false) return "Already in your budget";
  return item?.quotedMinor != null && currency !== null
    ? `Added to budget at ${formatMinor(item.quotedMinor, currency, { wholeUnits: "exact" })}`
    : "Added to budget";
}

/** That a vendor is in the budget, in the enquiry's words; `null` when they are not. */
export function inBudgetText(lines: readonly BudgetItemRow[], currency: string): string | null {
  const [line] = lines;
  if (!line) return null;
  if (lines.length > 1) return `In your budget: ${lines.length} lines`;
  return line.quotedMinor === null
    ? "In your budget, with no quote yet"
    : `In your budget at ${formatMinor(line.quotedMinor, currency, { wholeUnits: "exact" })}`;
}
