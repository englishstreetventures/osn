import type { BudgetSnapshot } from "./budget-store";
import type { Module } from "./dashboard-route";
import { isModuleLocked, vendorListOpen } from "./module-nav";
import { toLocalDateKey } from "./overview-agenda";
import { type RsvpEvent, rsvpTotals } from "./rsvps-store";
import type { TaskRow } from "./tasks-store";
import type { Tier } from "./tiers";
import { servicesToBook } from "./vendor-services";
import type { VendorRow } from "./vendors-store";

/** A count on a rail row: `shown` is what the row draws ("84/120"), `spoken`
 *  what its name and the collapsed tooltip say ("84 of 120 replied"). */
export interface RailCount {
  shown: string;
  spoken: string;
}

/** The rail's counts by module. A module with no entry shows none. */
export type RailCounts = Partial<Record<Module, RailCount>>;

/** How many days ahead a task counts as due soon. */
export const DUE_SOON_DAYS = 14;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Replies and invitations, summed over every event. */
export interface RepliesCount {
  responded: number;
  invited: number;
}

/** Replies over invitations, summed over every event as the Overview's RSVP
 *  meter sums them; none while nobody is invited or the replies are unread. */
export function repliesCount(events: readonly RsvpEvent[] | null): RepliesCount | null {
  if (!events) return null;
  const { invited, responded } = rsvpTotals(events);
  return invited === 0 ? null : { responded, invited };
}

/** {@link repliesCount} in words: "84 of 120 replied", on the Guests row and
 *  on the rail's wedding card. */
export const repliesWords = ({ responded, invited }: RepliesCount): string =>
  `${responded} of ${invited} replied`;

/** The Guests row's count, from {@link repliesCount}. */
export function guestsCount(events: readonly RsvpEvent[] | null): RailCount | null {
  const count = repliesCount(events);
  return count && { shown: `${count.responded}/${count.invited}`, spoken: repliesWords(count) };
}

/** Open tasks due on or before today plus {@link DUE_SOON_DAYS}, by local
 *  day, overdue ones included; none at zero or before the tasks are read. */
export function checklistCount(
  tasks: readonly Pick<TaskRow, "status" | "dueAt">[] | null,
  now: number,
): RailCount | null {
  if (!tasks) return null;
  const today = new Date(now);
  const horizon = toLocalDateKey(
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + DUE_SOON_DAYS).getTime(),
  )!;
  let due = 0;
  for (const task of tasks) {
    if (task.status !== "open" || task.dueAt == null) continue;
    const key = toLocalDateKey(task.dueAt);
    if (key !== null && key <= horizon) due += 1;
  }
  if (due === 0) return null;
  return {
    shown: `${due} due`,
    spoken: `${due} ${plural(due, "task", "tasks")} due within ${DUE_SOON_DAYS} days`,
  };
}

/** Services still to book, as My vendors lists them. None at zero, or before
 *  the vendors and the budget are read. */
export function vendorsCount(
  vendors: readonly VendorRow[] | null,
  budget: Pick<BudgetSnapshot, "items"> | null,
): RailCount | null {
  if (!vendors || !budget) return null;
  const open = servicesToBook(vendors, budget);
  if (open === 0) return null;
  return {
    shown: `${open} to book`,
    spoken: `${open} ${plural(open, "service", "services")} to book`,
  };
}

/** Every count the rail shows for a wedding on `tier`; a locked module none, nor
 *  Vendors on a plan without the vendor list. */
export function railCounts(input: {
  tier: Tier;
  replies: readonly RsvpEvent[] | null;
  tasks: readonly Pick<TaskRow, "status" | "dueAt">[] | null;
  vendors: readonly VendorRow[] | null;
  budget: Pick<BudgetSnapshot, "items"> | null;
  now: number;
}) {
  const open = (module: Module, count: RailCount | null) =>
    count && !isModuleLocked(module, input.tier) ? count : undefined;
  return {
    guests: open("guests", guestsCount(input.replies)),
    checklist: open("checklist", checklistCount(input.tasks, input.now)),
    vendors: vendorListOpen(input.tier)
      ? open("vendors", vendorsCount(input.vendors, input.budget))
      : undefined,
  } satisfies RailCounts;
}
