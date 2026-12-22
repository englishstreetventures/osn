import { describe, expect, it } from "bun:test";

import { Temporal } from "@shared/temporal";

import type { RunSheetEventItem, RunSheetItem, RunSheetTaskItem } from "../../src/lib/run-sheet";
import { RUN_SHEET_CSV_HEADER, runSheetCsvRows } from "../../src/lib/run-sheet-csv";

const SYDNEY = "Australia/Sydney";
const MADE = Temporal.Instant.from("2099-06-20T00:05:00Z");

const event = (over: Partial<RunSheetEventItem> = {}): RunSheetEventItem => ({
  kind: "event",
  id: "evt",
  name: "Ceremony",
  startAt: "2099-06-20T14:00:00+10:00",
  endAt: "2099-06-20T14:45:00+10:00",
  timezone: SYDNEY,
  venueName: "The Boathouse",
  address: "1 Ocean Street",
  runOfShow: [],
  ...over,
});
const task = (over: Partial<RunSheetTaskItem> = {}): RunSheetTaskItem => ({
  kind: "task",
  id: "tsk",
  title: "Greet the celebrant",
  notes: null,
  status: "open",
  runAt: "2099-06-20T13:30:00+10:00",
  runTimezone: SYDNEY,
  eventId: null,
  runOffsetMinutes: null,
  anchored: false,
  eventRemoved: false,
  assigneeHostIds: [],
  ...over,
});

const NAMES: Record<string, string> = { whost_ann: "Ann Lee", whost_ben: "@ben" };

function build(items: RunSheetItem[], over: Partial<Parameters<typeof runSheetCsvRows>[0]> = {}) {
  return runSheetCsvRows({
    scope: "full",
    items,
    readerName: null,
    nameOf: (hostId) => NAMES[hostId] ?? null,
    madeAt: MADE,
    maxRows: 1000,
    tasksCut: false,
    ...over,
  });
}

type Column = (typeof RUN_SHEET_CSV_HEADER)[number];
const cells = (row: string[], ...columns: Column[]) =>
  columns.map((column) => row[RUN_SHEET_CSV_HEADER.indexOf(column)]);
const rowsOf = (items: RunSheetItem[]) => build(items).rows.slice(1);
const snapshotOf = (
  items: RunSheetItem[],
  over: Partial<Parameters<typeof runSheetCsvRows>[0]> = {},
) => build(items, over).rows[0]!;

describe("run-sheet.csv: the columns", () => {
  it("names them, and fills every one of an event's, a run-of-show item's and a task's", () => {
    expect(RUN_SHEET_CSV_HEADER).toEqual([
      "Starts",
      "Ends",
      "Time Zone",
      "Kind",
      "Item",
      "Event",
      "Venue",
      "Address",
      "Held By",
      "Status",
      "Notes",
    ]);
    const linked = task({
      id: "linked",
      eventId: "evt",
      anchored: true,
      runOffsetMinutes: -30,
      notes: "Bring water",
      assigneeHostIds: ["whost_ann", "whost_ben"],
    });
    const zone = "Australia/Sydney (UTC+10:00)";
    expect(
      rowsOf([event({ runOfShow: [{ time: "14:05", label: "Processional" }] }), linked]),
    ).toEqual([
      [
        "2099-06-20 14:00",
        "2099-06-20 14:45",
        zone,
        "Event",
        "Ceremony",
        "",
        "The Boathouse",
        "1 Ocean Street",
        "",
        "",
        "",
      ],
      ["2099-06-20 14:05", "", zone, "Run of show", "Processional", "Ceremony", "", "", "", "", ""],
      [
        "2099-06-20 13:30",
        "",
        zone,
        "Task",
        "Greet the celebrant",
        "Ceremony",
        "",
        "",
        "Ann Lee, @ben",
        "Open",
        "Bring water",
      ],
    ]);
  });

  it("leaves an event's missing end, venue and address empty", () => {
    const [row] = rowsOf([event({ endAt: "", venueName: null, address: null })]);
    expect(cells(row!, "Ends", "Venue", "Address")).toEqual(["", "", ""]);
  });

  it("leaves a task's event and notes empty when it has neither", () => {
    const [row] = rowsOf([task()]);
    expect(cells(row!, "Event", "Notes")).toEqual(["", ""]);
  });

  it("says a task's state in words, and that its event was removed", () => {
    const states = rowsOf([
      task(),
      task({ status: "done" }),
      task({ eventRemoved: true }),
      task({ status: "done", eventRemoved: true }),
    ]).map((row) => cells(row, "Status")[0]);
    expect(states).toEqual(["Open", "Done", "Open (event removed)", "Done (event removed)"]);
  });

  it("counts holders with no name rather than naming them, after those with one", () => {
    const held = (...assigneeHostIds: string[]) =>
      cells(rowsOf([task({ assigneeHostIds })])[0]!, "Held By")[0];
    expect(held()).toBe("");
    expect(held("whost_x")).toBe("a co-host");
    expect(held("whost_x", "whost_ann", "whost_y")).toBe("Ann Lee, 2 co-hosts");
  });

  it("writes a mention as the person's name, never the stored token", () => {
    const [row] = rowsOf([task({ notes: "Ask @[whost_ann], then @[whost_gone]" })]);
    expect(cells(row!, "Notes")).toEqual(["Ask Ann Lee, then a co-host"]);
  });
});

describe("run-sheet.csv: times", () => {
  it("puts each row on its own zone's clock and names the zone with its offset", () => {
    const rows = rowsOf([
      event({ startAt: "2099-06-20T04:00:00Z", endAt: "2099-06-20T16:30:00+10:00" }),
      task({ runAt: "2099-06-20T12:00:00+05:30", runTimezone: "Asia/Kolkata" }),
    ]);
    expect(rows.map((row) => cells(row, "Starts", "Ends", "Time Zone"))).toEqual([
      ["2099-06-20 14:00", "2099-06-20 16:30", "Australia/Sydney (UTC+10:00)"],
      ["2099-06-20 12:00", "", "Asia/Kolkata (UTC+05:30)"],
    ]);
  });

  it("tells the two passes of a repeated hour apart", () => {
    const rows = rowsOf([
      task({ runAt: "2099-04-05T02:30:00+11:00" }),
      task({ runAt: "2099-04-05T02:30:00+10:00" }),
    ]);
    expect(rows.map((row) => cells(row, "Starts", "Time Zone"))).toEqual([
      ["2099-04-05 02:30", "Australia/Sydney (UTC+11:00)"],
      ["2099-04-05 02:30", "Australia/Sydney (UTC+10:00)"],
    ]);
  });

  it("says an untimed task is for any time on the day, with no zone", () => {
    const [row] = rowsOf([task({ runAt: null, runTimezone: null })]);
    expect(cells(row!, "Starts", "Time Zone")).toEqual(["Any time on the day", ""]);
  });

  it("prints a date alone as the date, with no time made up for it", () => {
    const [row, item] = rowsOf([
      event({
        startAt: "2099-06-20",
        endAt: "2099-06-21",
        timezone: "America/New_York",
        runOfShow: [{ time: "09:00", label: "Doors" }],
      }),
    ]);
    expect(cells(row!, "Starts", "Ends", "Time Zone")).toEqual([
      "2099-06-20",
      "2099-06-21",
      "America/New_York",
    ]);
    expect(cells(item!, "Starts")).toEqual(["2099-06-20 09:00"]);
  });

  it("names the zone and its offset on the run of show of an event with a date alone", () => {
    const rows = rowsOf([
      event({ startAt: "2099-06-20", runOfShow: [{ time: "14:05", label: "Processional" }] }),
    ]);
    expect(cells(rows[1]!, "Starts", "Time Zone")).toEqual([
      "2099-06-20 14:05",
      "Australia/Sydney (UTC+10:00)",
    ]);
  });

  it("prints a time in a zone that is not a real one as it was stored", () => {
    const [row, item] = rowsOf([
      event({
        startAt: "2026-11-14T15:00",
        endAt: "",
        timezone: "AEST",
        runOfShow: [{ time: "15:10", label: "Doors" }],
      }),
    ]);
    expect(cells(row!, "Starts", "Time Zone")).toEqual(["2026-11-14 15:00", "AEST"]);
    expect(cells(item!, "Starts", "Time Zone")).toEqual(["2026-11-14 15:10", "AEST"]);
  });

  it("prints a start it cannot read as the text it is, and its run of show by the clock alone", () => {
    const [row, second, third] = rowsOf([
      event({
        startAt: "soon",
        endAt: "",
        runOfShow: [
          { time: "16:00", label: "Second" },
          { time: "15:00", label: "First" },
        ],
      }),
    ]);
    expect(cells(row!, "Starts")).toEqual(["soon"]);
    expect(cells(second!, "Starts", "Item")).toEqual(["15:00", "First"]);
    expect(cells(third!, "Starts", "Item")).toEqual(["16:00", "Second"]);
  });

  it("prints a date that is no day as the text it is, and still makes the file", () => {
    const [row, line] = rowsOf([
      event({ startAt: "2099-13-45", endAt: "", runOfShow: [{ time: "09:00", label: "Doors" }] }),
    ]);
    expect(cells(row!, "Starts")).toEqual(["2099-13-45"]);
    expect(cells(line!, "Starts")).toEqual(["09:00"]);
  });

  it("reads an event's run of show from its start: past midnight last, on the next day's date", () => {
    const rows = rowsOf([
      event({
        startAt: "2099-12-31T18:00:00+11:00",
        runOfShow: [
          { time: "00:15", label: "Last dance" },
          { time: "18:00", label: "Doors" },
          { time: "23:59", label: "Countdown" },
          { time: "18:00", label: "Music" },
        ],
      }),
    ]).slice(1);
    expect(rows.map((row) => cells(row, "Starts", "Item"))).toEqual([
      ["2099-12-31 18:00", "Doors"],
      ["2099-12-31 18:00", "Music"],
      ["2099-12-31 23:59", "Countdown"],
      ["2100-01-01 00:15", "Last dance"],
    ]);
  });
});

describe("run-sheet.csv: a run of show across a clock change", () => {
  it("gives each line the offset of its own moment", () => {
    const rows = rowsOf([
      event({
        startAt: "2099-04-04T23:00:00+11:00",
        runOfShow: [
          { time: "23:30", label: "Last dance" },
          { time: "04:00", label: "Pack down" },
        ],
      }),
    ]).slice(1);
    expect(rows.map((row) => cells(row, "Starts", "Time Zone"))).toEqual([
      ["2099-04-04 23:30", "Australia/Sydney (UTC+11:00)"],
      ["2099-04-05 04:00", "Australia/Sydney (UTC+10:00)"],
    ]);
  });

  it.each([
    ["first", "+11:00"],
    ["second", "+10:00"],
  ])("follows an event in the %s pass of a repeated hour", (_pass, offset) => {
    const rows = rowsOf([
      event({
        startAt: `2099-04-05T02:15:00${offset}`,
        runOfShow: [
          { time: "02:45", label: "First dance" },
          { time: "04:00", label: "Pack down" },
          { time: "01:00", label: "Hand back keys" },
        ],
      }),
    ]);
    expect(rows.map((row) => cells(row, "Starts", "Time Zone"))).toEqual([
      ["2099-04-05 02:15", `Australia/Sydney (UTC${offset})`],
      ["2099-04-05 02:45", `Australia/Sydney (UTC${offset})`],
      ["2099-04-05 04:00", "Australia/Sydney (UTC+10:00)"],
      ["2099-04-06 01:00", "Australia/Sydney (UTC+10:00)"],
    ]);
  });
});

describe("run-sheet.csv: the snapshot row", () => {
  const SNAPSHOT =
    "This file is a snapshot of the run sheet, made at this time. Later changes are not in it.";

  it("comes first, says when the file was made on the day's clock, and that it will go out of date", () => {
    expect(snapshotOf([event(), task()])).toEqual([
      "2099-06-20 10:05",
      "",
      "Australia/Sydney (UTC+10:00)",
      "Snapshot",
      SNAPSHOT,
      "",
      "",
      "",
      "",
      "",
      "",
    ]);
  });

  it("is in UTC when the day is on two clocks, on none, or on one that is not a real zone", () => {
    const utc = ["2099-06-20 00:05", "UTC"];
    const at = (items: RunSheetItem[]) => cells(snapshotOf(items), "Starts", "Time Zone");
    expect(at([event(), task({ runTimezone: "Asia/Kolkata" })])).toEqual(utc);
    expect(at([])).toEqual(utc);
    expect(at([task({ runAt: null, runTimezone: null })])).toEqual(utc);
    expect(at([event({ startAt: "2026-11-14T15:00", timezone: "AEST" })])).toEqual(utc);
  });

  it("takes no zone from an untimed row", () => {
    const at = cells(
      snapshotOf([event(), task({ runAt: null, runTimezone: "Asia/Kolkata" })]),
      "Time Zone",
    );
    expect(at).toEqual(["Australia/Sydney (UTC+10:00)"]);
  });

  it("takes no zone from an event whose start is no time", () => {
    const row = snapshotOf([event({ startAt: "after lunch", timezone: "Asia/Kolkata" }), task()]);
    expect(cells(row, "Starts", "Time Zone")).toEqual([
      "2099-06-20 10:05",
      "Australia/Sydney (UTC+10:00)",
    ]);
  });

  it("says whose tasks an own-scope file holds, and that it is not the whole day", () => {
    const said = (readerName: string | null) =>
      cells(snapshotOf([task()], { scope: "own", readerName }), "Item")[0];
    expect(said("Ann Lee")).toBe(
      `${SNAPSHOT} It holds only the tasks given to Ann Lee and their events, not the whole day.`,
    );
    expect(said(null)).toBe(
      `${SNAPSHOT} It holds only the tasks given to one co-host and their events, not the whole day.`,
    );
  });
});

describe("run-sheet.csv: the ceiling", () => {
  const CUT = "It was cut at 3 rows: tasks and events from any part of the day may be missing.";
  const said = (row: string[]) => cells(row, "Item")[0];

  it("is whole at exactly the ceiling, the snapshot row not counted", () => {
    const { rows, cut } = build([task(), task(), task()], { maxRows: 3 });
    expect(rows).toHaveLength(4);
    expect(cut).toBe(false);
    expect(said(rows[0]!)).not.toContain("cut");
  });

  it("stops at the ceiling, inside an event's run of show too, and says so", () => {
    const line = { time: "14:05", label: "Processional" };
    const { rows, cut } = build([event({ runOfShow: [line, line, line] }), task()], {
      maxRows: 3,
    });
    expect(rows.map((row) => cells(row, "Kind")[0])).toEqual([
      "Snapshot",
      "Event",
      "Run of show",
      "Run of show",
    ]);
    expect(cut).toBe(true);
    expect(said(rows[0]!)).toContain(CUT);
  });

  it("says so when the read itself was cut", () => {
    const { rows, cut } = build([task()], { maxRows: 3, tasksCut: true });
    expect(cut).toBe(true);
    expect(said(rows[0]!)).toContain(CUT);
  });
});
