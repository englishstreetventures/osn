import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { describe, expect, it } from "vitest";

import {
  bandOf,
  bandStart,
  type ChecklistGroups,
  checklistGroups,
  type HeldSpot,
  monthsAhead,
  monthWords,
  placeOfMonth,
  placeOfTask,
} from "../../src/lib/checklist-groups";
import type { TaskRow } from "../../src/lib/tasks-store";
import { weddingAnchorDay } from "../../src/lib/wedding-month";

const NOW = isoToEpochMilliseconds("2026-12-24T15:00:00");
const WEDDING_DAY = "2027-06-19";

const task = (id: string, over: Partial<TaskRow> = {}): TaskRow => ({
  id,
  weddingId: "wed_1",
  title: id,
  notes: null,
  timeframeBucket: "12m",
  dueAt: null,
  status: "open",
  sortOrder: 0,
  createdAt: 1,
  completedAt: null,
  assigneeHostIds: [],
  ...over,
});

const group = (
  tasks: TaskRow[],
  over: { weddingDay?: string | null; held?: ReadonlyMap<string, HeldSpot> } = {},
) =>
  checklistGroups(tasks, {
    weddingDay: over.weddingDay === undefined ? WEDDING_DAY : over.weddingDay,
    nowMs: NOW,
    held: over.held,
  });

const ids = (groups: ChecklistGroups) => ({
  late: groups.late.map((t) => t.id),
  soon: groups.soon.map((t) => t.id),
  undated: groups.undated.map((t) => t.id),
  months: groups.months.map((m) => [m.key, ...m.tasks.map((t) => t.id)]),
  done: groups.done.map((t) => t.id),
});

const NONE = { late: [], soon: [], undated: [], months: [], done: [] };

describe("a task's group", () => {
  it.each([
    ["2026-12-23", { ...NONE, late: ["t"] }],
    ["2026-12-24", { ...NONE, soon: ["t"] }],
    ["2027-01-23", { ...NONE, soon: ["t"] }],
    ["2027-01-24", { ...NONE, months: [["2027-01", "t"]] }],
    ["2027-09-02", { ...NONE, months: [["2027-09", "t"]] }],
  ])("is by its due date: %s", (dueAt, expected) => {
    expect(ids(group([task("t", { dueAt })]))).toEqual(expected);
  });

  it("is by the first day of its band when it has no date and the band is ahead", () => {
    const undated = [
      task("in-soon", { timeframeBucket: "6m" }),
      task("in-march", { timeframeBucket: "3m" }),
      task("on-the-day", { timeframeBucket: "day_of" }),
    ];
    expect(ids(group(undated, { weddingDay: "2027-06-22" }))).toEqual({
      ...NONE,
      soon: ["in-soon"],
      months: [
        ["2027-03", "in-march"],
        ["2027-06", "on-the-day"],
      ],
    });
  });

  it("is No date once its band has begun, and with no wedding day to count from", () => {
    expect(ids(group([task("t", { timeframeBucket: "6m" })]))).toEqual({
      ...NONE,
      undated: ["t"],
    });
    expect(ids(group([task("t", { timeframeBucket: "1m" })], { weddingDay: null }))).toEqual({
      ...NONE,
      undated: ["t"],
    });
  });

  it("reads a date nobody can read as no date", () => {
    expect(ids(group([task("t", { dueAt: "next spring" })]))).toEqual({ ...NONE, undated: ["t"] });
  });

  it("is Done alone for a done task, whatever its date", () => {
    const done = { status: "done" } as const;
    expect(
      ids(group([task("late", { ...done, dueAt: "2026-12-01" }), task("plain", { ...done })])),
    ).toEqual({ ...NONE, done: ["late", "plain"] });
  });
});

describe("the order inside a group", () => {
  it("is by date, then band, then the order they were added to it", () => {
    const tasks = [
      task("c", { dueAt: "2026-12-20", timeframeBucket: "6m", sortOrder: 1 }),
      task("d", { dueAt: "2026-12-20", timeframeBucket: "3m", sortOrder: 0 }),
      task("b", { dueAt: "2026-12-20", timeframeBucket: "6m", sortOrder: 0 }),
      task("a", { dueAt: "2026-12-02", timeframeBucket: "day_of", sortOrder: 9 }),
    ];
    expect(ids(group(tasks)).late).toEqual(["a", "b", "c", "d"]);
  });

  it("puts undated tasks furthest band first, with a wedding day and with none", () => {
    const tasks = [
      task("nine", { timeframeBucket: "9m" }),
      task("twelve", { timeframeBucket: "12m" }),
    ];
    expect(ids(group(tasks)).undated).toEqual(["twelve", "nine"]);
    expect(ids(group(tasks, { weddingDay: null })).undated).toEqual(["twelve", "nine"]);
  });

  it("puts the task done last first", () => {
    const done = { status: "done" } as const;
    const tasks = [
      task("first", { ...done, completedAt: 10 }),
      task("last", { ...done, completedAt: 30 }),
      task("unknown", { ...done, completedAt: null }),
      task("second", { ...done, completedAt: 20 }),
    ];
    expect(ids(group(tasks)).done).toEqual(["last", "second", "first", "unknown"]);
  });

  it("puts months in order across a year's end", () => {
    const tasks = [task("feb", { dueAt: "2028-02-01" }), task("nov", { dueAt: "2027-11-01" })];
    expect(ids(group(tasks)).months).toEqual([
      ["2027-11", "nov"],
      ["2028-02", "feb"],
    ]);
  });
});

describe("a task held in its place", () => {
  it("stays in its group once ticked", () => {
    const tasks = [
      task("ticked", { dueAt: "2026-12-20", status: "done", completedAt: 50 }),
      task("next", { dueAt: "2026-12-21" }),
    ];
    const held = new Map<string, HeldSpot>([["ticked", { status: "open", completedAt: null }]]);
    expect(ids(group(tasks, { held }))).toEqual({ ...NONE, late: ["ticked", "next"] });
  });

  it("stays where it was in Done once unticked", () => {
    const tasks = [
      task("unticked", { dueAt: "2026-12-20" }),
      task("second", { status: "done", completedAt: 20 }),
      task("first", { status: "done", completedAt: 10 }),
    ];
    const held = new Map<string, HeldSpot>([["unticked", { status: "done", completedAt: 30 }]]);
    expect(ids(group(tasks, { held }))).toEqual({
      ...NONE,
      done: ["unticked", "second", "first"],
    });
  });

  it("stays by the date it was held at while its own moves", () => {
    const tasks = [task("t", { dueAt: "2027-08-01" }), task("next", { dueAt: "2026-12-20" })];
    const held = new Map<string, HeldSpot>([["t", { dueAt: "2026-12-10" }]]);
    expect(ids(group(tasks, { held }))).toEqual({ ...NONE, late: ["t", "next"] });
  });

  it("is handed back as it is now, not as it was held", () => {
    const moved = task("t", { dueAt: "2027-08-01" });
    const held = new Map<string, HeldSpot>([["t", { dueAt: "2026-12-10" }]]);
    expect(group([moved], { held }).late[0]).toBe(moved);
  });
});

describe("bands", () => {
  it("begin by the wedding day, and nowhere without one", () => {
    expect(bandStart("12m", WEDDING_DAY)).toBe("2026-06-19");
    expect(bandStart("week_of", WEDDING_DAY)).toBe("2027-06-12");
    expect(bandStart("day_of", WEDDING_DAY)).toBe(WEDDING_DAY);
    expect(bandStart("6m", null)).toBeNull();
    expect(bandStart("someday", WEDDING_DAY)).toBeNull();
  });

  it.each([
    ["2025-01-01", "12m"],
    ["2026-09-21", "12m"],
    ["2026-09-22", "9m"],
    ["2027-06-11", "2w"],
    ["2027-06-12", "week_of"],
    ["2027-06-19", "week_of"],
    ["2027-07-30", "week_of"],
  ])("hold a date: %s is %s", (due, band) => {
    expect(bandOf(due, WEDDING_DAY)).toBe(band);
  });

  it("hold no date without a wedding day", () => {
    expect(bandOf("2027-01-01", null)).toBeNull();
  });
});

describe("the months ahead", () => {
  const event = (id: string, startAt: string) => ({ id, name: id, startAt });
  const ahead = (
    tasks: TaskRow[],
    events: { id: string; name: string; startAt: string }[] = [],
    weddingDay: string | null = WEDDING_DAY,
  ) =>
    monthsAhead(tasks, events, { weddingDay, nowMs: NOW }).map((m) => [
      m.key,
      m.open,
      m.tasks.map((t) => t.id).join(" "),
      m.events.map((e) => e.name).join(" "),
    ]);

  it("count what is open, with everything overdue or begun in this month", () => {
    expect(
      ahead([
        task("late", { dueAt: "2026-10-01" }),
        task("late-done", { dueAt: "2026-10-02", status: "done" }),
        task("done-now", { dueAt: "2026-12-02", status: "done" }),
        task("begun", { timeframeBucket: "9m" }),
        task("march", { dueAt: "2027-03-01" }),
        task("march-done", { dueAt: "2027-03-02", status: "done" }),
      ]),
    ).toEqual([
      ["2026-12", 2, "begun late done-now", ""],
      ["2027-03", 1, "march march-done", ""],
      ["2027-06", 0, "", ""],
    ]);
  });

  it("leave out an empty month, and keep this one and the wedding's", () => {
    expect(ahead([])).toEqual([
      ["2026-12", 0, "", ""],
      ["2027-06", 0, "", ""],
    ]);
    expect(ahead([], [], null)).toEqual([["2026-12", 0, "", ""]]);
    expect(ahead([], [], "2026-05-01")).toEqual([["2026-12", 0, "", ""]]);
  });

  it("name the events still to come in their month, in the order the API gives them", () => {
    expect(
      ahead(
        [],
        [
          event("Engagement", "2026-03-02T14:00:00+10:00"),
          event("Mehndi", "2027-05-30T22:00:00-04:00"),
          event("Haldi", "2027-05-31T09:00:00+10:00"),
          event("Ceremony", "2027-06-19T14:00:00+10:00"),
          event("Reception", "2027-06-19T17:00:00+10:00"),
          event("Unreadable", "soon"),
          event("No such day", "2027-02-30T14:00:00+10:00"),
        ],
      ),
    ).toEqual([
      ["2026-12", 0, "", ""],
      ["2027-05", 0, "", "Mehndi Haldi"],
      ["2027-06", 0, "", "Ceremony Reception"],
    ]);
  });

  it("leave out a task with no date and no wedding day to place it by", () => {
    expect(ahead([task("t", { timeframeBucket: "3m" })], [], null)).toEqual([
      ["2026-12", 0, "", ""],
    ]);
  });
});

describe("where a month in the side column leads", () => {
  const lead = (month: string, tasks: TaskRow[]) =>
    placeOfMonth(
      monthsAhead(tasks, [], { weddingDay: WEDDING_DAY, nowMs: NOW }).find((m) => m.key === month)!,
      group(tasks),
    );

  it("is its own row, where the list has one", () => {
    const tasks = [task("a", { dueAt: "2027-01-10" }), task("b", { dueAt: "2027-01-28" })];
    expect(lead("2027-01", tasks)).toBe("2027-01");
  });

  it("is the first group that holds one of its tasks, where it has none", () => {
    const late = task("late", { dueAt: "2026-12-02" });
    const soon = task("soon", { dueAt: "2026-12-28" });
    const begun = task("begun", { timeframeBucket: "12m" });
    expect(lead("2026-12", [begun, soon, late])).toBe("late");
    expect(lead("2026-12", [begun, soon])).toBe("soon");
    expect(lead("2026-12", [begun])).toBe("undated");
    expect(lead("2027-01", [task("a", { dueAt: "2027-01-10" })])).toBe("soon");
  });

  it("is nowhere with nothing listed for it", () => {
    expect(lead("2027-06", [])).toBeNull();
    expect(lead("2026-12", [task("done", { dueAt: "2026-12-02", status: "done" })])).toBeNull();
  });
});

describe("where a task is listed", () => {
  it("is its group, its month, or Done", () => {
    const groups = group([
      task("late", { dueAt: "2026-12-02" }),
      task("may", { dueAt: "2027-05-02" }),
      task("done", { status: "done" }),
    ]);
    expect(["late", "may", "done", "gone"].map((id) => placeOfTask(groups, id))).toEqual([
      "late",
      "2027-05",
      "done",
      null,
    ]);
  });
});

describe("the day a wedding counts from", () => {
  const day = (weddingMonth: string | null, ...starts: string[]) =>
    weddingAnchorDay(
      { weddingMonth, weddingDate: null },
      starts.map((startAt) => ({ startAt })),
    );

  it("is the first event in or after its month", () => {
    expect(
      day("2027-06", "2027-05-31T10:00:00+10:00", "2027-06-20T10:00:00Z", "2027-06-19T10:00:00Z"),
    ).toBe("2027-06-19");
    expect(day("2027-06", "2027-06-01T00:00:00+10:00")).toBe("2027-06-01");
    expect(day("2027-06", "2027-08-02T10:00:00+10:00")).toBe("2027-08-02");
  });

  it("is the month's first until there is one", () => {
    expect(day("2027-06")).toBe("2027-06-01");
    expect(day("2027-06", "2027-05-31T10:00:00+10:00")).toBe("2027-06-01");
  });

  it("is the first event of all with no month, and unknown with neither", () => {
    expect(day(null, "2027-08-02T10:00:00+10:00", "2027-05-31T10:00:00+10:00")).toBe("2027-05-31");
    expect(day(null)).toBeNull();
  });

  it("is the event's own day, not the reader's", () => {
    expect(day(null, "2027-05-31T20:00:00-04:00")).toBe("2027-05-31");
  });

  it("passes over a start that is no day", () => {
    expect(day(null, "soon", "2027-02-30T10:00:00Z", "2027-08-02T10:00:00Z")).toBe("2027-08-02");
  });
});

describe("a month in words", () => {
  it("says its year once its name alone could be this year's or next's", () => {
    expect(monthWords("2027-01", NOW)).toBe("January");
    expect(monthWords("2027-11", NOW)).toBe("November");
    expect(monthWords("2027-12", NOW)).toBe("December 2027");
    expect(monthWords("2099-06", NOW)).toBe("June 2099");
  });
});
