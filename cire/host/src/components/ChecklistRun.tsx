import { For, Show } from "solid-js";

import { type MonthAhead, monthWords } from "../lib/checklist-groups";
import { dayWords } from "../lib/due-dates";
import { daysUntil } from "../lib/event-day";
import type { EventRow } from "../lib/events-store";
import type { TaskRow } from "../lib/tasks-store";
import { SidePanel } from "./Bench";
import { FoldArrow } from "./Fold";

const DONE_MARK =
  "border-gold-mark bg-gold-mark forced-colors:border-[CanvasText] forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none";
const LATE_MARK = "border-error bg-error/25 forced-colors:border-4";

const LINE = "grid grid-cols-[1rem_5.5rem_minmax(0,1fr)_auto] items-start gap-2 py-3 text-left";

/**
 * The months up to the wedding: a square for each task, the events, and how
 * much is left to do. A month opens its tasks in the list beside it and closes
 * them again, with the arrow of the list's own lines, or goes to them where
 * they stand in the open.
 */
export default function ChecklistRun(props: {
  months: readonly MonthAhead<EventRow>[];
  done: number;
  total: number;
  nowMs: number;
  /** What a press does: opens and closes the month's tasks, goes to them, or
   *  nothing, where the list has none of them. */
  leads: (month: MonthAhead<EventRow>) => "toggle" | "go" | null;
  isOpen: (month: MonthAhead<EventRow>) => boolean;
  onLead: (month: MonthAhead<EventRow>) => void;
}) {
  return (
    <SidePanel
      title="Tasks by month"
      sub={props.total > 0 ? `${props.done} of ${props.total} tasks done` : undefined}
    >
      <ul>
        <For each={props.months} keyed={(month) => month.key}>
          {(month) => (
            <li class="border-border/60 border-t first:border-t-0">
              <Show
                when={props.leads(month()) !== null}
                fallback={
                  <div class={LINE}>
                    <span />
                    <Month month={month()} nowMs={props.nowMs} />
                  </div>
                }
              >
                <button
                  type="button"
                  aria-expanded={
                    props.leads(month()) === "toggle"
                      ? props.isOpen(month())
                        ? "true"
                        : "false"
                      : undefined
                  }
                  onClick={() => props.onLead(month())}
                  class={[
                    `${LINE} transition-ui-colors rounded-ui-sm -mx-2 w-[calc(100%+1rem)] cursor-pointer px-2 duration-(--dur-fast)`,
                    props.isOpen(month()) ? "bg-brand-wash" : "hover:bg-surface/60",
                  ]}
                >
                  <span class="mt-0.5">
                    <Show when={props.leads(month()) === "toggle"}>
                      <FoldArrow open={props.isOpen(month())} />
                    </Show>
                  </span>
                  <Month month={month()} nowMs={props.nowMs} />
                </button>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </SidePanel>
  );
}

function Month(props: { month: MonthAhead<EventRow>; nowMs: number }) {
  return (
    <>
      <span class="text-text text-ui-base leading-ui-snug">
        {monthWords(props.month.key, props.nowMs)}
      </span>
      <span class="flex min-w-0 flex-col gap-2">
        <Show when={props.month.tasks.length > 0}>
          <span aria-hidden="true" class="mt-0.5 flex flex-wrap gap-1">
            <For each={props.month.tasks} keyed={(task) => task.id}>
              {(task) => (
                <span class={["rounded-hair size-3.5 border", mark(task(), props.nowMs)]} />
              )}
            </For>
          </span>
        </Show>
        <For each={props.month.events} keyed={(event) => event.id}>
          {(event) => (
            <span class="text-gold-ink text-ui-sm leading-ui-snug wrap-anywhere">
              <bdi>{event().name}</bdi>, {dayWords(event().startAt.slice(0, 10))}
            </span>
          )}
        </For>
      </span>
      <span class="text-text-muted text-ui-sm leading-ui-snug tabular-nums">
        {props.month.open} to do
      </span>
    </>
  );
}

function mark(task: TaskRow, nowMs: number): string {
  if (task.status === "done") return DONE_MARK;
  const days = task.dueAt === null ? null : daysUntil(task.dueAt, nowMs);
  return days !== null && days < 0 ? LATE_MARK : "border-border-strong";
}
