import { describe, expect, it, vi } from "vitest";

import {
  LAYOUT_BUDGET_WORDS,
  SeatingRequestError,
  type SeatingChart,
  type SeatingFeature,
  type SeatingTable,
} from "../../src/lib/seating-api";
import type { LayoutChange } from "../../src/lib/seating-arrange";
import { type ArrangeApi, createArrangeController } from "../../src/lib/seating-arrange-controller";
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

const bar = (over: Partial<SeatingFeature> = {}): SeatingFeature => ({
  id: "f_bar",
  kind: "bar",
  name: "Bar",
  xCm: 1000,
  yCm: 200,
  rotation: 0,
  widthCm: 350,
  lengthCm: 100,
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

function held<T = void>() {
  let open!: (value: T) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}

const turnOf = () => new Promise((resolve) => setTimeout(resolve, 0));

function harness(start: SeatingChart, over: Partial<ArrangeApi> = {}) {
  let chart = start;
  let n = 0;
  const said: string[] = [];
  const base = {
    saveLayout: vi.fn(async (_plan: string, _change: LayoutChange) => {}),
    createTable: vi.fn(async (_plan: string, spec: Partial<SeatingTable>) =>
      table(`stb_one${++n}`, { ...spec, sortOrder: 99 }),
    ),
    deleteTable: vi.fn(async (_id: string, _options: { ifEmpty: boolean }) => {}),
    createFeature: vi.fn(async (_plan: string, spec: Omit<SeatingFeature, "id">) => ({
      id: `sft_${++n}`,
      ...spec,
    })),
    deleteFeature: vi.fn(async (_id: string) => {}),
    createTables: vi.fn(async (_plan: string, specs: Array<Partial<SeatingTable>>) =>
      specs.map((spec) => table(`stb_${++n}`, { ...spec, sortOrder: 99 })),
    ),
    deleteTables: vi.fn(async (_plan: string, ids: string[]) => ({
      removed: ids,
      kept: [] as string[],
    })),
    seat: vi.fn(async (_plan: string, _guest: string, _table: string | null, seat?: number) => ({
      seat: seat ?? null,
    })),
    seats: vi.fn(async (_plan: string, moves: SeatMove[]) => moves),
    reorder: vi.fn(async (_plan: string, _ids: string[]) => {}),
    restoreTable: vi.fn(async (_plan: string, spec: Partial<SeatingTable>) => ({
      table: table(`stb_back${++n}`, spec),
      notReseated: [] as string[],
    })),
  };
  const api = { ...base, ...over } as typeof base;
  const reload = vi.fn(async () => {});
  const controller = createArrangeController({
    api: api as ArrangeApi,
    chart: () => chart,
    setChart: (next) => {
      chart = next(chart);
    },
    say: (text) => said.push(text),
    reload,
  });
  return { api, controller, said, reload, chart: () => chart };
}

const move = (id: string, from: number, to: number): LayoutChange => ({
  tables: [{ id, xCm: to, yCm: 300, rotation: 0, was: { xCm: from, yCm: 300, rotation: 0 } }],
  features: [],
});

const xOf = (h: ReturnType<typeof harness>, id: string) =>
  h.chart().tables.find((t) => t.id === id)?.xCm;

describe("bulk add sends one request each way", () => {
  it("creates every table in one request, undoes them in one, and redoes them in one", async () => {
    const h = harness(chartOf([table("a", { name: "Table 1", xCm: 300, yCm: 300 })]));
    await h.controller.addTables("round", 3, 10);
    expect(h.api.createTables).toHaveBeenCalledTimes(1);
    expect(h.api.createTable).not.toHaveBeenCalled();
    const specs = h.api.createTables.mock.calls[0]![1];
    expect(specs.map((s) => s.name)).toEqual(["Table 2", "Table 3", "Table 4"]);
    expect(h.said.at(-1)).toBe("Added 3 tables. No spacing problems.");

    await h.controller.undo();
    expect(h.api.deleteTables).toHaveBeenCalledTimes(1);
    expect(h.api.deleteTables.mock.calls[0]).toEqual(["spl", ["stb_1", "stb_2", "stb_3"]]);
    expect(h.api.deleteTable).not.toHaveBeenCalled();
    expect(h.chart().tables.map((t) => t.id)).toEqual(["a"]);
    expect(h.said.at(-1)).toBe("Undone: Added 3 tables. No spacing problems.");

    await h.controller.redo();
    expect(h.api.createTables).toHaveBeenCalledTimes(2);
    expect(h.chart().tables.map((t) => t.id)).toEqual(["a", "stb_4", "stb_5", "stb_6"]);
    await h.controller.undo();
    expect(h.api.deleteTables.mock.calls[1]).toEqual(["spl", ["stb_4", "stb_5", "stb_6"]]);
  });

  it("keeps the tables the bulk delete kept, removes the rest, and drops the step", async () => {
    const h = harness(chartOf([]), {
      deleteTables: vi.fn(async (_plan: string, ids: string[]) => ({
        removed: ids.filter((id) => id !== "stb_2"),
        kept: ["stb_2"],
      })),
    });
    await h.controller.addTables("round", 3, 10);
    await h.controller.undo();
    expect(h.chart().tables.map((t) => t.id)).toEqual(["stb_2"]);
    expect(h.said.at(-1)).toMatch(
      /^Removed 2 tables\. Table 2 has guests now, so it stays\. (No spacing problems|\d+ spacing problems?)\.$/,
    );
    expect(h.controller.canUndo()).toBe(false);
    expect(h.controller.canRedo()).toBe(false);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("adds none when the plan cannot take them all, and keeps nothing to undo", async () => {
    const h = harness(chartOf([]), {
      createTables: vi.fn(async () => {
        throw new SeatingRequestError(409, "table_limit");
      }),
    });
    await h.controller.addTables("round", 6, 10);
    expect(h.chart().tables).toEqual([]);
    expect(h.said.at(-1)).toBe("No table added: a plan holds 100 at most.");
    expect(h.controller.canUndo()).toBe(false);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("sends nothing when the plan is full already", async () => {
    const full = Array.from({ length: 100 }, (_, i) =>
      table(`t${i}`, { name: `Table ${i + 1}`, xCm: 100, yCm: 100 }),
    );
    const h = harness(chartOf(full));
    await h.controller.addTables("round", 2, 10);
    expect(h.api.createTables).not.toHaveBeenCalled();
    expect(h.api.createTable).not.toHaveBeenCalled();
    expect(h.said.at(-1)).toBe("No table added: a plan holds 100 at most.");
  });
});

describe("the daily arranging limit", () => {
  const budget = () => new SeatingRequestError(409, "layout_budget");

  it("takes a refused move back, keeps the steps before it, and reads nothing again", async () => {
    let refuse = false;
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })]), {
      saveLayout: vi.fn(async () => {
        if (refuse) throw budget();
      }),
    });
    await h.controller.commit(move("a", 400, 500), "Moved a", "move:a");
    refuse = true;
    await h.controller.commit(move("a", 500, 900), "Moved a again");
    expect(xOf(h, "a")).toBe(900);
    await turnOf();
    expect(xOf(h, "a")).toBe(500);
    expect(h.said.at(-1)).toBe(LAYOUT_BUDGET_WORDS);
    expect(h.reload).not.toHaveBeenCalled();
    expect(h.controller.history.size()).toBe(1);
    expect(h.controller.canRedo()).toBe(false);
  });

  it("puts a refused undo back on the undo side, drawn as before", async () => {
    let refuse = false;
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })]), {
      saveLayout: vi.fn(async () => {
        if (refuse) throw budget();
      }),
    });
    await h.controller.commit(move("a", 400, 500), "Moved a", "move:a");
    refuse = true;
    await h.controller.undo();
    await turnOf();
    expect(xOf(h, "a")).toBe(500);
    expect(h.controller.canUndo()).toBe(true);
    expect(h.controller.canRedo()).toBe(false);
    expect(h.said.at(-1)).toBe(LAYOUT_BUDGET_WORDS);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("takes back two moves that waited on one refused write, newest first", async () => {
    const first = held();
    let calls = 0;
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 }), table("b", { xCm: 900 })]), {
      saveLayout: vi.fn(async () => {
        calls += 1;
        if (calls === 1) return first.promise;
        throw budget();
      }),
    });
    const sent = h.controller.commit(move("b", 900, 950), "Moved b", "move:b");
    const one = h.controller.commit(move("a", 400, 500), "Moved a", "move:a");
    const two = h.controller.commit(move("a", 500, 600), "Moved a", "move:a");
    first.open();
    await Promise.all([sent, one, two]);
    await turnOf();
    expect(xOf(h, "a")).toBe(400);
    expect(xOf(h, "b")).toBe(950);
    expect(h.controller.history.size()).toBe(1);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("refuses a bulk add without reading again or forgetting the steps before it", async () => {
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })]), {
      createTables: vi.fn(async () => {
        throw budget();
      }),
    });
    await h.controller.commit(move("a", 400, 500), "Moved a", "move:a");
    await h.controller.addTables("round", 2, 10);
    await turnOf();
    expect(h.chart().tables.map((t) => t.id)).toEqual(["a"]);
    expect(h.said.at(-1)).toBe(LAYOUT_BUDGET_WORDS);
    expect(h.controller.canUndo()).toBe(true);
    expect(h.reload).not.toHaveBeenCalled();
  });
});

describe("writes that wait in the queue", () => {
  it("G-M1 sends nothing for a move and its undo that add up to nothing", async () => {
    const first = held();
    let calls = 0;
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 }), table("b", { xCm: 900 })]), {
      saveLayout: vi.fn(async () => {
        calls += 1;
        if (calls === 1) return first.promise;
      }),
    });
    const sent = h.controller.commit(move("a", 400, 500), "Moved a", "move:a");
    const waiting = h.controller.commit(move("b", 900, 950), "Moved b", "move:b");
    const undone = h.controller.undo();
    first.open();
    await Promise.all([sent, waiting, undone]);
    expect(h.api.saveLayout).toHaveBeenCalledTimes(1);
    expect(h.reload).not.toHaveBeenCalled();
    expect(xOf(h, "b")).toBe(900);
    expect(h.controller.canUndo()).toBe(true);
    expect(h.controller.canRedo()).toBe(true);
  });

  it("G-M2 reads the floor again when a kept table drops a move waiting behind it", async () => {
    const del = held();
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })]), {
      deleteTable: vi.fn(async () => del.promise),
    });
    await h.controller.addTables("round", 1, 8);
    const undone = h.controller.undo();
    const moved = h.controller.commit(move("a", 400, 500), "Moved a", "move:a");
    del.fail(new SeatingRequestError(409, "table_not_empty"));
    await Promise.all([undone, moved]);
    expect(h.api.saveLayout).not.toHaveBeenCalled();
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.controller.canUndo()).toBe(false);
    expect(h.said.at(-1)).toMatch(
      /^Couldn't undo: Table 1 has guests now, so it stays\. (No spacing problems|\d+ spacing problems?)\. The floor is up to date again\.$/,
    );
  });

  it("G-M2 reads the floor again when a full plan drops a move waiting behind it", async () => {
    const add = held<SeatingTable[]>();
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })]), {
      createTables: vi.fn(async () => add.promise),
    });
    const adding = h.controller.addTables("round", 3, 10);
    await Promise.resolve();
    const moved = h.controller.commit(move("a", 400, 500), "Moved a", "move:a");
    add.fail(new SeatingRequestError(409, "table_limit"));
    await Promise.all([adding, moved]);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.said.at(-1)).toBe(
      "No table added: a plan holds 100 at most. The floor is up to date again.",
    );
  });

  it("G-M3 moves tables made before a room change with the walls when it is sent", async () => {
    const add = held<SeatingTable[]>();
    const h = harness(chartOf([table("a", { name: "Table 1", xCm: 400, yCm: 300 })]), {
      createTables: vi.fn(async () => add.promise),
    });
    const adding = h.controller.addTables("round", 2, 10);
    await Promise.resolve();
    const resized = h.controller.changeRoom(
      { ratio: "4:3", widthCm: 1000, lengthCm: 1500 },
      "The room is 10 m × 15 m",
      "The room is 10 m × 15 m.",
    );
    expect(xOf(h, "a")).toBe(200);
    add.open([
      table("stb_n1", { name: "Table 2", xCm: 1600, yCm: 300 }),
      table("stb_n2", { name: "Table 3", xCm: 1800, yCm: 900 }),
    ]);
    await Promise.all([adding, resized]);
    const sent = h.api.saveLayout.mock.calls.at(-1)![1];
    expect(sent.tables.map((t) => [t.id, t.xCm, t.was.xCm])).toEqual([
      ["a", 200, 400],
      ["stb_n1", 800, 1600],
      ["stb_n2", 900, 1800],
    ]);
    expect(xOf(h, "stb_n1")).toBe(800);
    expect(xOf(h, "stb_n2")).toBe(900);
    await h.controller.undo();
    await h.controller.undo();
    const back = h.api.saveLayout.mock.calls.at(-1)![1];
    expect(back.room).toMatchObject({ widthCm: 2000 });
    expect(back.tables.map((t) => [t.id, t.xCm])).toEqual([["a", 400]]);
    await h.controller.redo();
    await h.controller.redo();
    const again = h.api.createTables.mock.calls.at(-1)![1];
    expect(again.map((spec) => [spec.name, spec.xCm, spec.yCm])).toEqual([
      ["Table 2", 800, 300],
      ["Table 3", 900, 900],
    ]);
  });
});

describe("failures that are not refusals", () => {
  const broken = () => new SeatingRequestError(500, "Internal error");
  const words = "That change could not be saved; the seating chart is up to date again.";

  it("T-E1 a failed move reads the floor again and forgets every step", async () => {
    let fail = false;
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })]), {
      saveLayout: vi.fn(async () => {
        if (fail) throw broken();
      }),
    });
    await h.controller.commit(move("a", 400, 500), "Moved a", "move:a");
    fail = true;
    await h.controller.commit(move("a", 500, 600), "Moved a again");
    expect(h.said.at(-1)).toBe(words);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.controller.canUndo()).toBe(false);
  });

  it("T-E3 a failed delete in an undo is not read as a table someone sits at", async () => {
    const h = harness(chartOf([]), {
      deleteTable: vi.fn(async () => {
        throw broken();
      }),
    });
    await h.controller.addTables("round", 1, 8);
    await h.controller.undo();
    expect(h.said.at(-1)).toBe(words);
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it("T-E3 a failed bulk add is not read as a full plan", async () => {
    const h = harness(chartOf([]), {
      createTables: vi.fn(async () => {
        throw broken();
      }),
    });
    await h.controller.addTables("round", 4, 8);
    expect(h.said.at(-1)).toBe(words);
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it("T-E3 a 409 that is not a known refusal still reads the floor again", async () => {
    const h = harness(chartOf([]), {
      createTables: vi.fn(async () => {
        throw new SeatingRequestError(409, "seating_changed");
      }),
    });
    await h.controller.addTables("round", 2, 8);
    expect(h.said.at(-1)).toBe(
      "Something on this floor changed elsewhere; it is up to date again.",
    );
    expect(h.reload).toHaveBeenCalledTimes(1);
  });
});

describe("features", () => {
  it("T-U1 deletes a feature, undoes it under a new id, and later steps follow it", async () => {
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })], [bar()]));
    await h.controller.deleteFeature("f_bar");
    expect(h.api.deleteFeature).toHaveBeenCalledWith("f_bar");
    expect(h.chart().features).toEqual([]);
    expect(h.said.at(-1)).toBe("Deleted Bar. No spacing problems.");
    await h.controller.undo();
    const made = h.chart().features[0]!;
    expect(made).toMatchObject({ kind: "bar", name: "Bar", widthCm: 350, xCm: 1000 });
    expect(made.id).not.toBe("f_bar");
    await h.controller.redo();
    expect(h.api.deleteFeature).toHaveBeenLastCalledWith(made.id);
  });

  it("says the spacing a new feature leaves", async () => {
    const h = harness(chartOf([table("a", { xCm: 400, yCm: 300 })]));
    await h.controller.addFeature("dance");
    expect(h.said.at(-1)).toBe("Added Dance floor. No spacing problems.");
    expect(h.api.createFeature.mock.calls[0]![1]).toMatchObject({
      kind: "dance",
      widthCm: 500,
      lengthCm: 500,
    });
  });
});
