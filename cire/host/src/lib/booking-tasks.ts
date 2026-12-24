import type { TaskRow } from "./tasks-store";

const VENUE_ITEMS = ["book-venues"];
const SUPPLIER_ITEMS = ["book-key-suppliers", "book-other-suppliers"];

/**
 * The open tasks that booking a vendor of this category may finish: the
 * starter list's booking tasks, known by their item and never by their words.
 * Whether a booking does finish one is the couple's to say.
 */
export function tasksToOffer(tasks: readonly TaskRow[], category: string): TaskRow[] {
  const items = category === "venue" ? VENUE_ITEMS : SUPPLIER_ITEMS;
  return tasks.filter(
    (task) => task.status === "open" && task.templateItem && items.includes(task.templateItem),
  );
}
