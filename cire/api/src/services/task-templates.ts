import { taskTemplateDismissals, tasks, weddings } from "@cire/db";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { Effect } from "effect";

import { bound, commitBatchResults, DbService, dbQuery } from "../db";
import {
  addDays,
  CHECKLIST_TEMPLATES,
  type ChecklistTemplateId,
  type ChecklistTemplateItem,
} from "../lib/checklist-templates";
import { metricChecklistTemplateApplied } from "../metrics";
import {
  anchoredDueAt,
  type AssigneeRow,
  type TaskDueSource,
  type TaskDto,
  tasksAndEventTimes,
  tasksWithEventTimes,
  weddingAnchorDay,
  weddingAssignees,
  withAssignees,
} from "./tasks";

/** `new`: not on the checklist. `added`: already on it. `removed`: the couple
 *  deleted it, so it comes back only if they pick it. */
type TemplateItemState = "new" | "added" | "removed";

interface TemplatePreviewItem {
  key: string;
  title: string;
  timeframeBucket: string;
  /** The item's date before the wedding (`YYYY-MM-DD`), which it is due on
   *  unless it is added undated, or null while the wedding has neither a month
   *  nor an event to count from. */
  dueAt: string | null;
  state: TemplateItemState;
}

export interface TemplatePreview {
  templateId: ChecklistTemplateId;
  /** The day the due dates count from (`YYYY-MM-DD`), or null while the
   *  wedding has neither a month nor an event with a readable day. */
  countsFrom: string | null;
  // DEFER: weddingDate is sent beside countsFrom, with its value, until englishstreetventures/osn#2979 lands.
  weddingDate: string | null;
  items: TemplatePreviewItem[];
}

interface PickedRow {
  taskId: string;
  item: string;
  title: string;
  bucket: string;
  offset: number;
  undated: boolean;
  rank: number;
}

const picked = (field: keyof PickedRow): SQL => sql`json_extract(picked.value, ${`$.${field}`})`;

const parseKeys = (json: string | null | undefined): Set<string> =>
  new Set(json ? (JSON.parse(json) as string[]) : []);

export const taskTemplatesService = {
  preview(
    weddingId: string,
    templateId: ChecklistTemplateId,
  ): Effect.Effect<TemplatePreview, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select({
            countsFrom: weddingAnchorDay(weddingId),
            added: sql<string>`(SELECT json_group_array(${tasks.templateItem}) FROM ${tasks} WHERE ${tasks.weddingId} = ${weddingId} AND ${tasks.templateId} = ${templateId})`,
            removed: sql<string>`(SELECT json_group_array(${taskTemplateDismissals.templateItem}) FROM ${taskTemplateDismissals} WHERE ${taskTemplateDismissals.weddingId} = ${weddingId} AND ${taskTemplateDismissals.templateId} = ${templateId})`,
          })
          .from(weddings)
          .where(eq(weddings.id, weddingId))
          .limit(1)
          .all(),
      );
      const countsFrom = row?.countsFrom ?? null;
      const added = parseKeys(row?.added);
      const removed = parseKeys(row?.removed);
      const items = CHECKLIST_TEMPLATES[templateId].map((item): TemplatePreviewItem => ({
        key: item.key,
        title: item.title,
        timeframeBucket: item.timeframeBucket,
        dueAt: countsFrom === null ? null : addDays(countsFrom, item.offsetDays),
        state: added.has(item.key) ? "added" : removed.has(item.key) ? "removed" : "new",
      }));
      // DEFER: weddingDate is sent beside countsFrom until englishstreetventures/osn#2979 lands.
      return { templateId, countsFrom, weddingDate: countsFrom, items };
    }).pipe(Effect.withSpan("cire.tasks.template_preview"));
  },

  /**
   * Add the template items in `keys` and `undated` (each one an item of the
   * template; the route has checked) that the checklist does not already hold,
   * and return the whole checklist after it.
   *
   * Picking an item the couple removed is their confirmation to bring it
   * back, so its removal record is cleared in the same batch. One batch, no
   * read before it: the unique index skips an item already there, and each
   * new task goes after the tasks already in its bucket. The checklist it
   * answers with carries every task's holders, read in the same batch.
   *
   * An item in `undated`, in `keys` too or not, is added with no due date, as
   * the couple's own choice, so nothing dates it later: not a new month, an
   * event or a reopen.
   */
  apply(input: {
    weddingId: string;
    templateId: ChecklistTemplateId;
    keys: readonly string[];
    undated?: readonly string[];
    now?: Temporal.Instant;
  }): Effect.Effect<{ added: number; tasks: TaskDto[] }, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, templateId } = input;
      const now = input.now ?? Temporal.Now.instant();
      const undated = new Set(input.undated);
      const wanted = new Set([...input.keys, ...undated]);
      const chosen = CHECKLIST_TEMPLATES[templateId].filter((item) => wanted.has(item.key));

      const rows = pickedRows(chosen, undated);
      const results = yield* dbQuery(() =>
        commitBatchResults(db, [
          db
            .delete(taskTemplateDismissals)
            .where(
              and(
                eq(taskTemplateDismissals.weddingId, weddingId),
                eq(taskTemplateDismissals.templateId, templateId),
                inArray(taskTemplateDismissals.templateItem, jsonEachIn(rows.map((r) => r.item))),
              ),
            ),
          db
            .insert(tasks)
            .select(
              db
                .select({
                  id: sql<string>`${picked("taskId")}`.as("id"),
                  weddingId: bound(weddingId, tasks.weddingId),
                  title: sql<string>`${picked("title")}`.as("title"),
                  notes: sql`NULL`.as("notes"),
                  timeframeBucket: sql<string>`${picked("bucket")}`.as("timeframe_bucket"),
                  dueAt:
                    sql`CASE WHEN ${picked("undated")} THEN NULL ELSE ${anchoredDueAt(weddingId, picked("offset"))} END`.as(
                      "due_at",
                    ),
                  status: bound("open", tasks.status),
                  sortOrder:
                    sql<number>`(SELECT coalesce(max(${tasks.sortOrder}), -1) FROM ${tasks} WHERE ${tasks.weddingId} = ${weddingId} AND ${tasks.timeframeBucket} = ${picked("bucket")}) + 1 + ${picked("rank")}`
                      .mapWith(Number)
                      .as("sort_order"),
                  createdAt: bound(now, tasks.createdAt),
                  completedAt: sql`NULL`.as("completed_at"),
                  templateId: bound(templateId, tasks.templateId),
                  templateItem: sql<string>`${picked("item")}`.as("template_item"),
                  dueOffsetDays: sql<number>`${picked("offset")}`
                    .mapWith(Number)
                    .as("due_offset_days"),
                  dueSource:
                    sql<TaskDueSource>`CASE WHEN ${picked("undated")} THEN 'manual' ELSE 'template' END`.as(
                      "due_source",
                    ),
                  runAt: sql`NULL`.as("run_at"),
                  runTimezone: sql`NULL`.as("run_timezone"),
                  eventId: sql`NULL`.as("event_id"),
                  runOffsetMinutes: sql`NULL`.as("run_offset_minutes"),
                  eventRemovedAt: sql`NULL`.as("event_removed_at"),
                })
                .from(sql`json_each(${JSON.stringify(rows)}) AS picked`)
                .where(sql`true`),
            )
            .onConflictDoNothing(),
          tasksWithEventTimes(db)
            .where(eq(tasks.weddingId, weddingId))
            .orderBy(asc(tasks.timeframeBucket), asc(tasks.sortOrder)),
          weddingAssignees(db, weddingId),
        ]),
      );
      const added = rowsChanged(results[1]);
      metricChecklistTemplateApplied(templateId, added);
      const checklist = tasksAndEventTimes(results[2]);
      return {
        added,
        tasks: withAssignees(checklist.rows, results[3] as AssigneeRow[], checklist.eventTimes),
      };
    }).pipe(Effect.withSpan("cire.tasks.template_apply"));
  },
};

function pickedRows(
  chosen: readonly ChecklistTemplateItem[],
  undated: ReadonlySet<string>,
): PickedRow[] {
  const perBucket = new Map<string, number>();
  return chosen.map((item) => {
    const rank = perBucket.get(item.timeframeBucket) ?? 0;
    perBucket.set(item.timeframeBucket, rank + 1);
    return {
      taskId: `tsk_${crypto.randomUUID()}`,
      item: item.key,
      title: item.title,
      bucket: item.timeframeBucket,
      offset: item.offsetDays,
      undated: undated.has(item.key),
      rank,
    };
  });
}
