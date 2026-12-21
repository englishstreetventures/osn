import { describe, expect, it, vi } from "vitest";

import {
  SeatingRequestError,
  type SeatingChart,
  type SeatingFeature,
  type SeatingTable,
} from "../../src/lib/seating-api";
import { type LayoutChange, problemWords } from "../../src/lib/seating-arrange";
import { type ArrangeApi, createArrangeController } from "../../src/lib/seating-arrange-controller";
import { roomSize, spacingFlags } from "../../src/lib/seating-floor";
import type { TableSpec } from "../../src/lib/seating-history";
import type { SeatMove } from "../../src/lib/seating-seats";

const table = (id: string, over: Partial<SeatingTable> = {}): SeatingTable => ({
  id,
  name: id,
  capacity: 8,
  sortOrder: 0,
  kind: "round",
  xCm: null,
  yCm: null,
  rotation: 0,
  seatsA: null,
  ...over,
});

function chartOf(tables: SeatingTable[], features: SeatingFeature[] = []): SeatingChart {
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
    tables,
    guests: [],
    features,
    households: [],
  };
}

function harness(start: SeatingChart, over: Partial<ArrangeApi> = {}) {
  let chart = start;
  let n = 0;
  const said: string[] = [];
  const api: ArrangeApi = {
    saveLayout: vi.fn(async () => {}),
    createTable: vi.fn(async (_plan, spec) => table(`stb_new${++n}`, { ...spec, sortOrder: 99 })),
    deleteTable: vi.fn(async () => {}),
    createFeature: vi.fn(async (_plan, spec) => ({ id: `sft_new${++n}`, ...spec })),
    deleteFeature: vi.fn(async () => {}),
    createTables: vi.fn(async (_plan, specs) =>
      specs.map((spec: TableSpec) => table(`stb_new${++n}`, { ...spec, sortOrder: 99 })),
    ),
    deleteTables: vi.fn(async (_plan, ids) => ({ removed: ids, kept: [] })),
    seat: vi.fn(async (_plan, _guest, tableId, seat) => ({
      seat: tableId === null ? null : (seat ?? 0),
    })),
    seats: vi.fn(async (_plan, moves: SeatMove[]) =>
      moves.map((m) => ({ guestId: m.guestId, tableId: m.tableId, seat: m.seat })),
    ),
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
  return { api, controller, said, reload, chart: () => chart };
}

const spacingOf = (chart: SeatingChart) =>
  problemWords(spacingFlags(roomSize(chart.plans[0]!.room), chart.tables, chart.features));

const moveA: LayoutChange = {
  tables: [{ id: "a", xCm: 500, yCm: 300, rotation: 0, was: { xCm: 400, yCm: 300, rotation: 0 } }],
  features: [],
};

describe("P1 the first change pins tables auto-layout placed", () => {
  it("sends the pins with the change, in one write and one undo step", async () => {
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 }), table("b", { sortOrder: 1 })]));
    await h.controller.commit(moveA, "Moved a", "move:a");
    expect(h.api.saveLayout).toHaveBeenCalledTimes(1);
    const sent = vi.mocked(h.api.saveLayout).mock.calls[0]![1];
    expect(sent.tables.map((t) => t.id).toSorted()).toEqual(["a", "b"]);
    expect(sent.tables.find((t) => t.id === "b")!.was).toEqual({
      xCm: null,
      yCm: null,
      rotation: 0,
    });
    expect(h.chart().tables.find((t) => t.id === "b")!.xCm).not.toBeNull();
    await h.controller.undo();
    const undone = vi.mocked(h.api.saveLayout).mock.calls[1]![1];
    expect(undone.tables.find((t) => t.id === "b")).toMatchObject({ xCm: null, yCm: null });
    expect(h.chart().tables.find((t) => t.id === "b")!.xCm).toBeNull();
    expect(h.controller.canUndo()).toBe(false);
  });

  it("pins before an added table, in the same undo step", async () => {
    const h = harness(chartOf([table("b")]));
    await h.controller.addTables("round", 1, 8);
    expect(vi.mocked(h.api.saveLayout).mock.calls[0]![1].tables.map((t) => t.id)).toEqual(["b"]);
    expect(h.api.createTable).toHaveBeenCalledTimes(1);
    await h.controller.undo();
    expect(h.api.deleteTable).toHaveBeenCalledWith("stb_new1", { ifEmpty: true });
    expect(vi.mocked(h.api.saveLayout).mock.calls[1]![1].tables[0]).toMatchObject({
      id: "b",
      xCm: null,
    });
  });
});

describe("bulk add", () => {
  it("B3 B1 stops at the plan's limit, makes the rest in one request, and undoes them in one", async () => {
    const full = Array.from({ length: 97 }, (_, i) =>
      table(`old${i}`, { name: `Table ${i + 1}`, sortOrder: i }),
    );
    const h = harness(chartOf(full));
    await h.controller.addTables("round", 6, 10);
    expect(h.api.createTables).toHaveBeenCalledTimes(1);
    expect(vi.mocked(h.api.createTables).mock.calls[0]![1]).toHaveLength(3);
    expect(h.api.createTable).not.toHaveBeenCalled();
    expect(
      h
        .chart()
        .tables.slice(97)
        .map((t) => t.id),
    ).toEqual(["stb_new1", "stb_new2", "stb_new3"]);
    expect(h.said.at(-1)).toBe(
      `Added 3 of 6 tables: a plan holds 100 at most.${spacingOf(h.chart())}`,
    );
    expect(h.reload).not.toHaveBeenCalled();
    await h.controller.undo();
    expect(h.api.deleteTables).toHaveBeenCalledTimes(1);
    expect(vi.mocked(h.api.deleteTables).mock.calls[0]![1]).toEqual([
      "stb_new1",
      "stb_new2",
      "stb_new3",
    ]);
    expect(h.api.deleteTable).not.toHaveBeenCalled();
  });

  it("B6 gives each new table its own name and place", async () => {
    const h = harness(chartOf([table("x", { name: "Table 4", xCm: 300, yCm: 300 })]));
    await h.controller.addTables("round", 3, 10);
    expect(h.api.createTables).toHaveBeenCalledTimes(1);
    const specs = vi.mocked(h.api.createTables).mock.calls[0]![1];
    expect(specs.map((s) => s.name)).toEqual(["Table 5", "Table 6", "Table 7"]);
    expect(new Set(specs.map((s) => `${s.xCm},${s.yCm}`)).size).toBe(3);
  });

  it("B4 undo keeps a table someone now sits at, removes the rest, and drops the step", async () => {
    const h = harness(chartOf([]), {
      deleteTables: vi.fn(async (_plan, ids) => ({
        removed: ids.filter((id: string) => id !== "stb_new2"),
        kept: ["stb_new2"],
      })),
    });
    await h.controller.addTables("round", 3, 10);
    await h.controller.undo();
    expect(h.api.deleteTables).toHaveBeenCalledTimes(1);
    expect(h.chart().tables.map((t) => t.id)).toEqual(["stb_new2"]);
    expect(h.said.at(-1)).toBe(
      `Removed 2 tables. Table 2 has guests now, so it stays.${spacingOf(h.chart())}`,
    );
    expect(h.controller.canUndo()).toBe(false);
    expect(h.controller.canRedo()).toBe(false);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("B5 redo makes the tables again and later steps follow their new ids", async () => {
    const h = harness(chartOf([]));
    await h.controller.addTables("round", 2, 10);
    const [first] = h.chart().tables;
    await h.controller.commit(
      {
        tables: [
          {
            id: first!.id,
            xCm: 1000,
            yCm: 1000,
            rotation: 0,
            was: { xCm: first!.xCm, yCm: first!.yCm, rotation: 0 },
          },
        ],
        features: [],
      },
      "Moved",
      "move",
    );
    await h.controller.undo();
    await h.controller.undo();
    expect(h.chart().tables).toEqual([]);
    await h.controller.redo();
    await h.controller.redo();
    const ids = h.chart().tables.map((t) => t.id);
    expect(h.api.createTables).toHaveBeenCalledTimes(2);
    expect(ids).toEqual(["stb_new3", "stb_new4"]);
    const lastSave = vi.mocked(h.api.saveLayout).mock.calls.at(-1)![1];
    expect(lastSave.tables[0]!.id).toBe("stb_new3");
  });
});

describe("refusals", () => {
  it("H6 W4 a stale or failed write reloads the floor, forgets history and says so", async () => {
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })]), {
      saveLayout: vi.fn(async () => {
        throw new SeatingRequestError(409, "seating_changed");
      }),
    });
    await h.controller.commit(moveA, "Moved a", "move:a");
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.controller.canUndo()).toBe(false);
    expect(h.said.at(-1)).toBe(
      "Something on this floor changed elsewhere; it is up to date again.",
    );
  });

  it("says too many changes on a 429, and asks for a reload on a route the API lacks", async () => {
    for (const [error, words] of [
      [
        new SeatingRequestError(429, null),
        "Too many changes at once; the floor is up to date again.",
      ],
      [
        new SeatingRequestError(404, null),
        "This needs the latest version of Cire: reload the page.",
      ],
    ] as const) {
      const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })]), {
        saveLayout: vi.fn(async () => {
          throw error;
        }),
      });
      await h.controller.commit(moveA, "Moved a", "move:a");
      expect(h.said.at(-1)).toBe(words);
    }
  });

  it("H7 a refused undo is dropped and said, and the step before it is next", async () => {
    let calls = 0;
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })]), {
      deleteFeature: vi.fn(async () => {}),
      createFeature: vi.fn(async (_p, spec) => ({ id: "sft_1", ...spec })),
      deleteTable: vi.fn(async () => {
        calls += 1;
        throw new SeatingRequestError(409, "table_not_empty");
      }),
    });
    await h.controller.commit(moveA, "Moved a", "move:a");
    await h.controller.addTables("round", 1, 8);
    await h.controller.undo();
    expect(calls).toBe(1);
    expect(h.said.at(-1)).toBe(
      `Couldn't undo: Table 1 has guests now, so it stays.${spacingOf(h.chart())}`,
    );
    expect(h.controller.canRedo()).toBe(false);
    expect(h.controller.canUndo()).toBe(true);
  });

  it("H9 W3 forgets everything on a plan switch", async () => {
    const h = harness(
      chartOf([table("a", { xCm: 400, yCm: 300 }), table("c", { xCm: 900, yCm: 900 })]),
    );
    await h.controller.commit(moveA, "Moved a", "move:a");
    await h.controller.commit(
      {
        tables: [
          { id: "c", xCm: 950, yCm: 900, rotation: 0, was: { xCm: 900, yCm: 900, rotation: 0 } },
        ],
        features: [],
      },
      "Moved c",
      "move:c",
    );
    h.controller.reset();
    expect(h.controller.canUndo()).toBe(false);
  });
});
