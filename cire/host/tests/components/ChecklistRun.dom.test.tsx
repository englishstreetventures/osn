import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, render } from "@tools/solid-testing";
import { afterEach, expect, it } from "vitest";

import ChecklistRun from "../../src/components/ChecklistRun";
import type { TaskRow } from "../../src/lib/tasks-store";

afterEach(cleanup);

const NOW = isoToEpochMilliseconds("2026-10-15T08:00:00");

function marks(...tasks: Pick<TaskRow, "dueAt" | "status">[]): string[] {
  const rows = tasks.map((task, at): TaskRow => ({
    id: `tsk_${at}`,
    weddingId: "wed_a",
    title: `Task ${at}`,
    notes: null,
    timeframeBucket: "6m",
    sortOrder: at,
    createdAt: 0,
    completedAt: null,
    assigneeHostIds: [],
    dueAt: task.dueAt,
    status: task.status,
  }));
  const { container } = render(() => (
    <ChecklistRun
      months={[{ key: "2026-10", open: rows.length, tasks: rows, events: [] }]}
      done={0}
      total={rows.length}
      nowMs={NOW}
      leads={() => null}
      isOpen={() => false}
      onLead={() => {}}
    />
  ));
  return [...container.querySelectorAll('li span[aria-hidden="true"] > span')].map(
    (mark) => mark.className,
  );
}

it("draws a task late from the day after it was due, and never once it is done", () => {
  const [yesterday, today, tomorrow, noDay, done] = marks(
    { dueAt: "2026-10-14", status: "open" },
    { dueAt: "2026-10-15", status: "open" },
    { dueAt: "2026-10-16", status: "open" },
    { dueAt: "2026-02-30", status: "open" },
    { dueAt: "2026-10-14", status: "done" },
  );
  expect(yesterday).toContain("border-error");
  for (const mark of [today, tomorrow, noDay]) {
    expect(mark).toBe(today);
    expect(mark).toContain("border-border-strong");
  }
  expect(done).toContain("bg-gold-mark");
});
