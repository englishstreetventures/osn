import { describe, expect, it, vi } from "vitest";

import {
  guestName,
  LAYOUT_BUDGET_WORDS,
  refusalMessage,
  SeatingRequestError,
  type SeatingChart,
  type SeatingGuest,
  type SeatingTable,
  TOO_MANY_WORDS,
} from "../../src/lib/seating-api";
import type { LayoutChange } from "../../src/lib/seating-arrange";
import { type ArrangeApi, createArrangeController } from "../../src/lib/seating-arrange-controller";
import type { TableSpec } from "../../src/lib/seating-history";
import type { SeatMove } from "../../src/lib/seating-seats";

const table = (id: string, over: Partial<SeatingTable> = {}): SeatingTable => ({
  id,
  name: id,
  capacity: 6,
  sortOrder: 0,
  kind: "round",
  xCm: null,
  yCm: null,
  rotation: 0,
  seatsA: null,
  ...over,
});

const guest = (id: string, over: Partial<SeatingGuest> = {}): SeatingGuest => ({
  id,
  firstName: id,
  lastName: "Alpha",
  rsvp: "attending",
  withdrawn: false,
  tableId: null,
  seat: null,
  householdId: null,
  ...over,
});

const T4 = table("t4", {
  name: "Table 4",
  xCm: 400,
  yCm: 300,
  rotation: 15,
  sortOrder: 3,
});
const T5 = table("t5", {
  name: "Table 5",
  kind: "long",
  capacity: 8,
  seatsA: 5,
  xCm: 1200,
  yCm: 300,
  rotation: 90,
  sortOrder: 4,
});

function chartOf(): SeatingChart {
  return {
    event: { id: "evt", name: "Reception" },
    plans: [
      {
        id: "spl",
        name: "Plan 1",
        selected: true,
        room: { ratio: "4:3", widthCm: 2000, lengthCm: 1500 },
      },
    ],
    planId: "spl",
    tables: [T4, T5],
    guests: [
      guest("ada", { householdId: "fam_a" }),
      guest("bo", { householdId: "fam_a", rsvp: "declined" }),
      guest("cy", { householdId: "fam_c", tableId: "t4", seat: 1 }),
      guest("di", { householdId: "fam_c", tableId: "t4", seat: null }),
      guest("ed", { householdId: "fam_e", withdrawn: true, tableId: "t4", seat: 3 }),
      guest("fa"),
    ],
    features: [],
    households: [
      { id: "fam_a", name: "Alpha" },
      { id: "fam_c", name: "Charlie" },
      { id: "fam_e", name: "Echo" },
    ],
  };
}

const echo = async (_plan: string, moves: SeatMove[]) =>
  moves.map((m) => ({
    guestId: m.guestId,
    tableId: m.tableId,
    seat: m.tableId === null ? null : m.seat,
  }));

function harness(over: Partial<ArrangeApi> = {}) {
  let chart = chartOf();
  let n = 0;
  const said: string[] = [];
  const api: ArrangeApi = {
    saveLayout: vi.fn(async () => {}),
    createTable: vi.fn(async (_plan, spec: TableSpec) =>
      table(`stb_new${++n}`, { ...spec, sortOrder: 99 }),
    ),
    deleteTable: vi.fn(async () => {}),
    createFeature: vi.fn(async (_plan, spec) => ({ id: `sft_new${++n}`, ...spec })),
    deleteFeature: vi.fn(async () => {}),
    createTables: vi.fn(async (_plan, specs: TableSpec[]) =>
      specs.map((spec) => table(`stb_new${++n}`, { ...spec, sortOrder: 99 })),
    ),
    deleteTables: vi.fn(async (_plan, ids: string[]) => ({ removed: ids, kept: [] })),
    seat: vi.fn(async (_plan, _guest, tableId: string | null, seat?: number) => ({
      seat: tableId === null ? null : (seat ?? 0),
    })),
    seats: vi.fn(echo),
    reorder: vi.fn(async () => {}),
    restoreTable: vi.fn(async (_plan, spec) => ({
      table: table(`stb_back${++n}`, spec),
      notReseated: [],
    })),
    ...over,
  };
  const reload = vi.fn(async () => {});
  const controller = createArrangeController({
    api,
    chart: () => chart,
    setChart: (next) => {
      chart = next(chart);
    },
    say: (text) => said.push(text),
    reload,
  });
  const place = (id: string) => {
    const found = chart.guests.find((g) => g.id === id);
    return found ? [found.tableId, found.seat] : "gone";
  };
  return { api, controller, said, reload, chart: () => chart, place };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const lastSeats = (api: ArrangeApi) => vi.mocked(api.seats).mock.calls.at(-1)![1];

const move = (
  guestId: string,
  to: [string | null, number | null],
  was: [string | null, number | null],
): SeatMove => ({
  guestId,
  tableId: to[0],
  seat: to[1],
  was: { tableId: was[0], seat: was[1] },
});

const moveT4: LayoutChange = {
  tables: [
    { id: "t4", xCm: 500, yCm: 300, rotation: 15, was: { xCm: 400, yCm: 300, rotation: 15 } },
  ],
  features: [],
};

describe("seat writes share Arrange's queue and history", () => {
  it("P13 a seat waits behind a floor write in flight, drawn at once", async () => {
    let release = () => {};
    const h = harness({
      saveLayout: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      ),
    });
    const committing = h.controller.commit(moveT4, "Moved Table 4", "move:t4");
    const seating = h.controller.seatOne("fa", "t5");
    await Promise.resolve();
    expect(h.api.seat).not.toHaveBeenCalled();
    expect(h.place("fa")).toEqual(["t5", 0]);
    release();
    await committing;
    await seating;
    expect(h.api.seat).toHaveBeenCalledWith("spl", "fa", "t5", undefined);
    expect(h.controller.history.size()).toBe(2);
  });

  it("P37 a single seat takes the chair the API gave, and undoes and redoes through a guarded batch", async () => {
    const h = harness({ seat: vi.fn(async () => ({ seat: 4 })) });
    expect(await h.controller.seatOne("fa", "t5")).toEqual({ ok: true });
    expect(h.place("fa")).toEqual(["t5", 4]);
    await h.controller.undo();
    expect(lastSeats(h.api)).toEqual([move("fa", [null, null], ["t5", 4])]);
    expect(h.place("fa")).toEqual([null, null]);
    await h.controller.redo();
    expect(lastSeats(h.api)).toEqual([move("fa", ["t5", 4], [null, null])]);
    expect(h.place("fa")).toEqual(["t5", 4]);
  });

  it("P36 several seats land together and undo together", async () => {
    const h = harness();
    const swap = [move("cy", ["t5", 0], ["t4", 1]), move("fa", ["t4", 1], [null, null])];
    await h.controller.seat(swap);
    expect(h.api.seats).toHaveBeenCalledWith("spl", swap);
    expect([h.place("cy"), h.place("fa")]).toEqual([
      ["t5", 0],
      ["t4", 1],
    ]);
    await h.controller.undo();
    expect([h.place("cy"), h.place("fa")]).toEqual([
      ["t4", 1],
      [null, null],
    ]);
    expect(h.controller.canUndo()).toBe(false);
    expect(h.controller.canRedo()).toBe(true);
  });
});

describe("refused seat writes", () => {
  it("P25 G5 a refused seat puts the guest back, keeps history and sends the write behind it", async () => {
    const h = harness({
      seats: vi.fn(echo).mockRejectedValueOnce(new SeatingRequestError(409, "chair_taken")),
    });
    await h.controller.seatOne("fa", "t5");
    const refused = h.controller.seat([move("ada", ["t5", 2], [null, null])]);
    const behind = h.controller.seat([move("cy", ["t5", 3], ["t4", 1])]);
    expect(await refused).toEqual({ ok: false, code: "chair_taken" });
    expect(await behind).toEqual({ ok: true });
    expect(h.place("ada")).toEqual([null, null]);
    expect(h.place("cy")).toEqual(["t5", 3]);
    expect(h.api.seats).toHaveBeenCalledTimes(2);
    expect(h.said).toContain(refusalMessage("chair_taken", guestName(guest("ada")), "Table 5"));
    expect(h.reload).not.toHaveBeenCalled();
    expect(h.controller.history.size()).toBe(2);
  });

  it("P41 G18 too many writes at once takes back a seat, seats, order, add or delete, keeps history, reloads nothing", async () => {
    const tooMany = () => Promise.reject(new SeatingRequestError(429, null));
    const h = harness({
      seat: vi.fn().mockResolvedValueOnce({ seat: 0 }).mockImplementation(tooMany),
      seats: vi.fn(tooMany),
      reorder: vi.fn(tooMany),
      createTable: vi.fn(tooMany),
      deleteTable: vi.fn(tooMany),
    });
    await h.controller.seatOne("fa", "t5");
    const before = h.chart();
    for (const write of [
      () => h.controller.seatOne("ada", "t5"),
      () => h.controller.seat([move("cy", ["t5", 1], ["t4", 1])]),
      () => h.controller.order(["t5", "t4"]),
      () => h.controller.addTable("Table 6", 10),
      () => h.controller.deleteTable("t4"),
    ]) {
      expect((await write()).ok).toBe(false);
      expect(h.said.at(-1)).toBe(TOO_MANY_WORDS);
    }
    expect(h.chart().guests).toEqual(before.guests);
    expect(h.chart().tables).toEqual(before.tables);
    expect(h.reload).not.toHaveBeenCalled();
    expect(h.controller.history.size()).toBe(1);
  });

  it("P11 P38 an undo over the daily limit is taken back, its step kept, with nothing reloaded", async () => {
    const h = harness();
    await h.controller.seat([move("ada", ["t5", 2], [null, null])]);
    vi.mocked(h.api.seats).mockRejectedValueOnce(new SeatingRequestError(409, "layout_budget"));
    await h.controller.undo();
    await settle();
    expect(h.place("ada")).toEqual(["t5", 2]);
    expect(h.controller.canUndo()).toBe(true);
    expect(h.controller.canRedo()).toBe(false);
    expect(h.said.at(-1)).toBe(LAYOUT_BUDGET_WORDS);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("P10 an undo refused as stale reloads, forgets every step, and names the step", async () => {
    const h = harness();
    await h.controller.seat([move("ada", ["t5", 2], [null, null])]);
    const label = h.controller.history.save().past.at(-1)!.label;
    vi.mocked(h.api.seats).mockRejectedValueOnce(new SeatingRequestError(409, "seating_changed"));
    await h.controller.undo();
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.controller.canUndo()).toBe(false);
    expect(h.controller.canRedo()).toBe(false);
    expect(h.said.at(-1)).toBe(
      `Couldn't undo: ${label}. Something changed elsewhere; the chart is up to date again.`,
    );
  });

  it("P48 a Worker without the seats route asks for a reload and forgets every step", async () => {
    const h = harness({ seats: vi.fn(() => Promise.reject(new SeatingRequestError(404, null))) });
    await h.controller.seatOne("fa", "t5");
    await h.controller.seat([move("ada", ["t5", 2], [null, null])]);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.controller.canUndo()).toBe(false);
    expect(h.said.at(-1)).toBe("This needs the latest version of Cire: reload the page.");
  });
});

describe("a table deleted, and put back", () => {
  it("P9 P35 deletes naming who sits there, puts it back whole under a new id, and redo deletes that id", async () => {
    const h = harness();
    expect(await h.controller.deleteTable("t4")).toEqual({ ok: true });
    expect(h.api.deleteTable).toHaveBeenCalledWith("t4", {
      ifEmpty: false,
      expect: [
        { guestId: "cy", seat: 1 },
        { guestId: "di", seat: null },
        { guestId: "ed", seat: 3 },
      ],
    });
    expect(h.chart().tables.map((t) => t.id)).toEqual(["t5"]);
    expect([h.place("cy"), h.place("di"), h.place("ed")]).toEqual([
      [null, null],
      [null, null],
      "gone",
    ]);
    expect(h.said.at(-1)).toMatch(/^Deleted Table 4\./);

    await h.controller.undo();
    expect(h.api.restoreTable).toHaveBeenCalledWith(
      "spl",
      {
        name: "Table 4",
        capacity: 6,
        kind: "round",
        xCm: 400,
        yCm: 300,
        rotation: 15,
        seatsA: null,
        sortOrder: 3,
      },
      [
        { guestId: "cy", seat: 1 },
        { guestId: "di", seat: null },
      ],
    );
    const back = h.chart().tables.find((t) => t.name === "Table 4")!;
    expect(back.id).not.toBe("t4");
    expect([h.place("cy"), h.place("di")]).toEqual([
      [back.id, 1],
      [back.id, null],
    ]);

    await h.controller.redo();
    expect(h.api.seats).not.toHaveBeenCalled();
    expect(vi.mocked(h.api.deleteTable).mock.calls.at(-1)).toEqual([
      back.id,
      {
        ifEmpty: false,
        expect: [
          { guestId: "cy", seat: 1 },
          { guestId: "di", seat: null },
        ],
      },
    ]);
    expect(h.chart().tables.map((t) => t.id)).toEqual(["t5"]);
  });

  it("P12 G11 a put-back that could not seat everyone says who stays out, and redo unseats only those it seated", async () => {
    const h = harness({
      restoreTable: vi.fn(async (_plan, spec) => ({
        table: table("stb_back", spec),
        notReseated: ["di"],
      })),
    });
    await h.controller.deleteTable("t4");
    await h.controller.undo();
    expect([h.place("cy"), h.place("di")]).toEqual([
      ["stb_back", 1],
      [null, null],
    ]);
    expect(h.said.at(-1)).toBe("Table 4 is back; di Alpha stays in Not seated.");
    await h.controller.redo();
    expect(vi.mocked(h.api.deleteTable).mock.calls.at(-1)).toEqual([
      "stb_back",
      { ifEmpty: false, expect: [{ guestId: "cy", seat: 1 }] },
    ]);
  });

  it("P40 G10 redo of a delete never cascades over guests seated since, on any Worker", async () => {
    const h = harness({
      restoreTable: vi.fn(async (_plan, spec) => ({
        table: table("stb_back", spec),
        notReseated: null,
      })),
    });
    await h.controller.deleteTable("t4");
    await h.controller.undo();
    expect(h.said.at(-1)).toBe(
      "Table 4 is back; its guests stay in Not seated (reload to update Cire).",
    );
    const seatCalls = vi.mocked(h.api.seats).mock.calls.length;
    await h.controller.redo();
    expect(vi.mocked(h.api.seats).mock.calls.length).toBe(seatCalls);
    expect(vi.mocked(h.api.deleteTable).mock.calls.at(-1)).toEqual(["stb_back", { ifEmpty: true }]);

    const kept = harness({
      restoreTable: vi.fn(async (_plan, spec) => ({
        table: table("stb_back", spec),
        notReseated: [],
      })),
    });
    await kept.controller.deleteTable("t4");
    await kept.controller.undo();
    vi.mocked(kept.api.deleteTable).mockRejectedValueOnce(
      new SeatingRequestError(409, "table_not_empty"),
    );
    await kept.controller.redo();
    expect(kept.api.seats).not.toHaveBeenCalled();
    expect(vi.mocked(kept.api.deleteTable).mock.calls.at(-1)).toEqual([
      "stb_back",
      {
        ifEmpty: false,
        expect: [
          { guestId: "cy", seat: 1 },
          { guestId: "di", seat: null },
        ],
      },
    ]);
    expect([kept.place("cy"), kept.place("di")]).toEqual([
      ["stb_back", 1],
      ["stb_back", null],
    ]);
    expect(kept.chart().tables.some((t) => t.id === "stb_back")).toBe(true);
    expect(kept.said.at(-1)).toContain("Table 4 has guests now, so it stays.");
    expect(kept.controller.canRedo()).toBe(false);
  });

  it("P39 G12 a second undo sent while the put-back is in flight names the table's new id", async () => {
    let release: (answer: { table: SeatingTable; notReseated: string[] }) => void = () => {};
    const h = harness({
      restoreTable: vi.fn(
        () =>
          new Promise<{ table: SeatingTable; notReseated: string[] }>((resolve) => {
            release = resolve;
          }),
      ),
    });
    await h.controller.seat([move("fa", ["t4", 0], [null, null])]);
    await h.controller.deleteTable("t4");
    const first = h.controller.undo();
    const second = h.controller.undo();
    await Promise.resolve();
    release({ table: table("stb_back", { ...T4, id: "stb_back" }), notReseated: [] });
    await first;
    await second;
    expect(lastSeats(h.api)).toEqual([move("fa", [null, null], ["stb_back", 0])]);
    expect(h.place("fa")).toEqual([null, null]);
  });

  it("puts back an empty table with nobody, and redo deletes it only while it is empty", async () => {
    const h = harness();
    await h.controller.deleteTable("t5");
    expect(h.api.deleteTable).toHaveBeenCalledWith("t5", { ifEmpty: false, expect: [] });
    await h.controller.undo();
    expect(vi.mocked(h.api.restoreTable).mock.calls[0]![2]).toEqual([]);
    const back = h.chart().tables.find((t) => t.name === "Table 5")!;
    expect(back).toMatchObject({ kind: "long", seatsA: 5, sortOrder: 4 });
    await h.controller.redo();
    expect(h.api.seats).not.toHaveBeenCalled();
    expect(vi.mocked(h.api.deleteTable).mock.calls.at(-1)).toEqual([back.id, { ifEmpty: true }]);
  });
});

describe("List's own writes join the history", () => {
  it("P27 G4 a table added from the list has no place, and undo and redo take it away and make it again", async () => {
    const h = harness();
    expect(await h.controller.addTable("Table 6", 10)).toEqual({ ok: true });
    expect(h.api.createTable).toHaveBeenCalledWith("spl", {
      name: "Table 6",
      capacity: 10,
      kind: "round",
      xCm: null,
      yCm: null,
      rotation: 0,
    });
    expect(h.api.saveLayout).not.toHaveBeenCalled();
    const made = h.chart().tables.at(-1)!;
    expect(made.name).toBe("Table 6");
    await h.controller.undo();
    expect(h.api.deleteTable).toHaveBeenCalledWith(made.id, { ifEmpty: true });
    expect(h.chart().tables.some((t) => t.name === "Table 6")).toBe(false);
    await h.controller.redo();
    expect(h.api.createTable).toHaveBeenCalledTimes(2);
    expect(h.chart().tables.filter((t) => t.name === "Table 6")).toHaveLength(1);
  });

  it("P28 a new table order is sent whole, and undo sends the order before it", async () => {
    const h = harness();
    const order = () =>
      h
        .chart()
        .tables.toSorted((a, b) => a.sortOrder - b.sortOrder)
        .map((t) => t.id);
    await h.controller.order(["t5", "t4"]);
    expect(h.api.reorder).toHaveBeenCalledWith("spl", ["t5", "t4"]);
    expect(order()).toEqual(["t5", "t4"]);
    await h.controller.undo();
    expect(vi.mocked(h.api.reorder).mock.calls.at(-1)).toEqual(["spl", ["t4", "t5"]]);
    expect(order()).toEqual(["t4", "t5"]);
  });

  it("P29 a table renamed or resized drops only the steps that name it", async () => {
    const h = harness();
    await h.controller.seatOne("fa", "t5");
    await h.controller.seat([move("ada", ["t4", 0], [null, null])]);
    await h.controller.seatOne("ada", null);
    h.controller.dropNaming("t5");
    expect(h.controller.history.size()).toBe(2);
    await h.controller.undo();
    await h.controller.undo();
    expect(lastSeats(h.api)).toEqual([move("ada", [null, null], ["t4", 0])]);
    expect(h.controller.canUndo()).toBe(false);
  });
});
