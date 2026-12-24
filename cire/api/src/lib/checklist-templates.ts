import { countedDay } from "./calendar-day";
import type { TimeframeBucket } from "./checklist-buckets";
import { STARTER_ITEMS, STARTER_OFFSET_DAYS } from "./checklist-starter";

export interface ChecklistTemplateItem {
  readonly key: string;
  readonly title: string;
  readonly timeframeBucket: TimeframeBucket;
  /** Days from `weddingAnchorDay` to the item's due date (negative = before). */
  readonly offsetDays: number;
}

export const CHECKLIST_TEMPLATES = {
  starter: STARTER_ITEMS.map((item): ChecklistTemplateItem => ({
    key: item.key,
    title: item.title,
    timeframeBucket: item.bucket,
    offsetDays: STARTER_OFFSET_DAYS[item.bucket],
  })),
} as const satisfies Record<string, readonly ChecklistTemplateItem[]>;

export type ChecklistTemplateId = keyof typeof CHECKLIST_TEMPLATES;

export function isChecklistTemplateId(value: string): value is ChecklistTemplateId {
  return Object.hasOwn(CHECKLIST_TEMPLATES, value);
}

/**
 * `date` (`YYYY-MM-DD`) moved by `days`, as `YYYY-MM-DD` — the same answer
 * SQLite's `date(date, '<days> days')` gives, which is what stores a seeded
 * task's due date. Null when `date` is no day.
 */
export function addDays(date: string, days: number): string | null {
  return countedDay(date)?.add({ days }).toString() ?? null;
}
