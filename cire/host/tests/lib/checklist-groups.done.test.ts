import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it } from "vitest";

import {
  checklistGroups,
  type HeldSpot,
  monthsAhead,
  placeOfMonth,
} from "../../src/lib/checklist-groups";
import type { TaskRow } from "../../src/lib/tasks-store";
import { taskRow } from "../test-support/checklist-server";

const NOW = isoToEpochMilliseconds("2026-12-24T15:00:00");
const WEDDING_DAY = "2027-06-19";

const open = (id: string, dueAt: string | null, over: Partial<TaskRow> = {}) =>
  taskRow({ id, title: id, dueAt, ...over });
const done = (id: string, dueAt: string | null, completedAt: number, over: Partial<TaskRow> = {}) =>
  open(id, dueAt, { status: "done", completedAt, ...over });

const group = (
  tasks: TaskRow[],
  weddingDay: string | null = WEDDING_DAY,
  held?: ReadonlyMap<string, HeldSpot>,
) => checklistGroups(tasks, { weddingDay, nowMs: NOW, held });
const doneOrder = (tasks: TaskRow[], weddingDay: string | null = WEDDING_DAY) =>
  group(tasks, weddingDay).done.map((task) => task.id);

const placeOf = (month: string, tasks: TaskRow[], held?: ReadonlyMap<string, HeldSpot>) =>
  placeOfMonth(
    monthsAhead(tasks, [], { weddingDay: WEDDING_DAY, nowMs: NOW }).find((m) => m.key === month)!,
    group(tasks, WEDDING_DAY, held),
  );

describe("the order of what is done", () => {
  it("is by the month a task was due, the latest first, then by when it was finished", () => {
    expect(
      doneOrder([
        done("march-first", "2027-03-28", 10),
        done("may", "2027-05-01", 5),
        done("march-last", "2027-03-02", 40),
        done("january", "2027-01-20", 90),
      ]),
    ).toEqual(["may", "march-last", "march-first", "january"]);
  });

  it("places a task with no date by the month its rough time begins", () => {
    const rough = done("rough", null, 1, { timeframeBucket: "3m" });
    expect(doneOrder([done("february", "2027-02-10", 9), rough])).toEqual(["rough", "february"]);
  });

  it("ends with a task there is nothing to place by", () => {
    expect(
      doneOrder(
        [done("nowhere", null, 99), done("january", "2027-01-20", 1), done("nowhere-old", null, 3)],
        null,
      ),
    ).toEqual(["january", "nowhere", "nowhere-old"]);
  });
});

describe("where a finished month leads", () => {
  it("is Done", () => {
    expect(placeOf("2027-03", [done("a", "2027-03-02", 1), open("b", "2027-04-02")])).toBe("done");
  });

  it("is its own line while one of its tasks is open", () => {
    expect(placeOf("2027-03", [done("a", "2027-03-02", 1), open("b", "2027-03-09")])).toBe(
      "2027-03",
    );
  });

  it("is the group above Later that holds one of its tasks, before Done", () => {
    expect(placeOf("2026-12", [done("a", "2026-12-02", 1), open("b", "2026-12-04")])).toBe("late");
  });

  it("is its own line while a task just ticked still stands in it", () => {
    const held = new Map<string, HeldSpot>([["a", { status: "open", completedAt: null }]]);
    expect(placeOf("2027-03", [done("a", "2027-03-02", 1)], held)).toBe("2027-03");
  });
});
