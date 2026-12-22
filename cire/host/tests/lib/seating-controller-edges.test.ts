import { describe, expect, it, vi } from "vitest";

import {
  LAYOUT_BUDGET_WORDS,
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

const T4 = table("t4", { name: "Table 4", xCm: 400, yCm: 300, rotation: 15, sortOrder: 3 });
const T5 = table("t5", { name: "Table 5", capacity: 8, sortOrder: 4, xCm: 1200, yCm: 300 });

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
      guest("cy", { householdId: "fam_c", tableId: "t4", seat: 1 }),
      guest("di", { householdId: "fam_c", tableId: "t4", seat: null }),
      guest("fa"),
    ],
    features: [],
    households: [{ id: "fam_c", name: "Charlie" }],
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
      table: table("stb_back", spec),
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

async function deletedAndBack() {
  const h = harness();
  await h.controller.deleteTable("t4");
  await h.controller.undo();
  return h;
}

const named = [
  "stb_back",
  {
    ifEmpty: false,
    expect: [
      { guestId: "cy", seat: 1 },
      { guestId: "di", seat: null },
    ],
  },
];

describe("redo of a table delete is one DELETE naming its guests", () => {
  it("keeps the step and the guests when the day's limit refuses it", async () => {
    const h = await deletedAndBack();
    vi.mocked(h.api.deleteTable).mockRejectedValueOnce(
      new SeatingRequestError(409, "layout_budget"),
    );
    await h.controller.redo();
    await settle();
    expect(vi.mocked(h.api.deleteTable).mock.calls.at(-1)).toEqual(named);
    expect(h.api.seats).not.toHaveBeenCalled();
    expect([h.place("cy"), h.place("di")]).toEqual([
      ["stb_back", 1],
      ["stb_back", null],
    ]);
    expect(h.chart().tables.some((t) => t.id === "stb_back")).toBe(true);
    expect(h.controller.canRedo()).toBe(true);
    expect(h.said.at(-1)).toBe(LAYOUT_BUDGET_WORDS);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("keeps the step when too many writes refuse it", async () => {
    const h = await deletedAndBack();
    vi.mocked(h.api.deleteTable).mockRejectedValueOnce(new SeatingRequestError(429, null));
    await h.controller.redo();
    await settle();
    expect(h.api.seats).not.toHaveBeenCalled();
    expect(h.controller.canRedo()).toBe(true);
    expect(h.said.at(-1)).toBe(TOO_MANY_WORDS);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("reloads and names the step when the guests there changed", async () => {
    const h = await deletedAndBack();
    vi.mocked(h.api.deleteTable).mockRejectedValueOnce(
      new SeatingRequestError(409, "seating_changed"),
    );
    await h.controller.redo();
    expect(h.api.seats).not.toHaveBeenCalled();
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.said.at(-1)).toBe(
      "Couldn't redo: Deleted Table 4. Something changed elsewhere; the chart is up to date again.",
    );
  });

  it("reloads when it fails for any other reason, sending nothing else", async () => {
    for (const error of [new SeatingRequestError(500, null), new TypeError("Failed to fetch")]) {
      const h = await deletedAndBack();
      vi.mocked(h.api.deleteTable).mockRejectedValueOnce(error);
      await h.controller.redo();
      expect(h.api.seats).not.toHaveBeenCalled();
      expect(h.reload).toHaveBeenCalledTimes(1);
      expect(h.said.at(-1)).toBe(
        "That change could not be saved; the seating chart is up to date again.",
      );
    }
  });

  it("lets a seat queued behind it undo to no chair", async () => {
    let release: () => void = () => {};
    const h = await deletedAndBack();
    vi.mocked(h.api.deleteTable).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const redoing = h.controller.redo();
    const seating = h.controller.seatOne("cy", "t5");
    await Promise.resolve();
    release();
    await redoing;
    expect(await seating).toEqual({ ok: true });
    await h.controller.undo();
    expect(lastSeats(h.api)).toEqual([move("cy", [null, null], ["t5", 0])]);
  });

  it("unseats the guests it named once the delete lands", async () => {
    const h = await deletedAndBack();
    await h.controller.redo();
    expect(h.chart().tables.some((t) => t.id === "stb_back")).toBe(false);
    expect([h.place("cy"), h.place("di")]).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(h.said.at(-1)).toMatch(/^Redone: Deleted Table 4\./);
  });
});

describe("writes waiting while a table is put back name its new id", () => {
  it("sends a queued move of the table to the id it came back under, and keeps the history", async () => {
    let release: (answer: { table: SeatingTable; notReseated: string[] }) => void = () => {};
    const h = harness({
      restoreTable: vi.fn(
        () =>
          new Promise<{ table: SeatingTable; notReseated: string[] }>((resolve) => {
            release = resolve;
          }),
      ),
    });
    const moved: LayoutChange = {
      tables: [
        { id: "t4", xCm: 500, yCm: 300, rotation: 15, was: { xCm: 400, yCm: 300, rotation: 15 } },
      ],
      features: [],
    };
    await h.controller.commit(moved, "Moved Table 4", "move:t4");
    await h.controller.deleteTable("t4");
    const first = h.controller.undo();
    const second = h.controller.undo();
    await Promise.resolve();
    release({
      table: table("stb_back", { ...T4, id: "stb_back", xCm: 500 }),
      notReseated: [],
    });
    await first;
    await second;
    const sent = vi.mocked(h.api.saveLayout).mock.calls.at(-1)![1];
    expect(sent.tables.map((t) => [t.id, t.xCm])).toEqual([["stb_back", 400]]);
    expect(h.chart().tables.find((t) => t.id === "stb_back")?.xCm).toBe(400);
    expect(h.reload).not.toHaveBeenCalled();
    expect(h.controller.canUndo()).toBe(false);
    expect(h.controller.canRedo()).toBe(true);
    expect(h.controller.history.save().future).toHaveLength(2);
  });

  it("deletes a feature made again under a new id while its undo waited", async () => {
    let release: () => void = () => {};
    let n = 0;
    const h = harness({
      createFeature: vi.fn(async (_plan, spec) => {
        n += 1;
        if (n === 2) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return { id: `sft_made${n}`, ...spec };
      }),
    });
    await h.controller.addFeature("bar");
    await h.controller.undo();
    expect(h.api.deleteFeature).toHaveBeenLastCalledWith("sft_made1");
    const redoing = h.controller.redo();
    const undoing = h.controller.undo();
    await Promise.resolve();
    release();
    await redoing;
    await undoing;
    expect(h.api.deleteFeature).toHaveBeenLastCalledWith("sft_made2");
    expect(h.chart().features).toEqual([]);
    expect(h.reload).not.toHaveBeenCalled();
  });
});

describe("a feature move waiting while the feature is made again", () => {
  it("is sent to the feature's new id and drawn there", async () => {
    let release: () => void = () => {};
    let n = 0;
    const h = harness({
      createFeature: vi.fn(async (_plan, spec) => {
        n += 1;
        if (n === 2) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return { id: `sft_made${n}`, ...spec };
      }),
    });
    await h.controller.addFeature("bar");
    const made = h.chart().features[0]!;
    const size = { widthCm: made.widthCm, lengthCm: made.lengthCm };
    const to = { xCm: made.xCm + 100, yCm: made.yCm, rotation: made.rotation, ...size };
    const from = { xCm: made.xCm, yCm: made.yCm, rotation: made.rotation, ...size };
    await h.controller.commit(
      { tables: [], features: [{ id: made.id, ...to, was: from }] },
      "Moved Bar",
    );
    await h.controller.undo();
    await h.controller.undo();
    const making = h.controller.redo();
    const moving = h.controller.redo();
    await Promise.resolve();
    release();
    await making;
    await moving;
    const sent = vi.mocked(h.api.saveLayout).mock.calls.at(-1)![1];
    expect(sent.features.map((f) => [f.id, f.xCm])).toEqual([["sft_made2", to.xCm]]);
    expect(h.chart().features.map((f) => [f.id, f.xCm])).toEqual([["sft_made2", to.xCm]]);
    expect(h.reload).not.toHaveBeenCalled();
  });
});

describe("a single seat's undo goes where the guest was held", () => {
  it("undoes to the place the database held, not a queued seat that was refused", async () => {
    let refuse: (error: unknown) => void = () => {};
    const h = harness({
      seats: vi.fn(echo).mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            refuse = reject;
          }),
      ),
    });
    const first = h.controller.seat([move("fa", ["t4", 0], [null, null])]);
    const second = h.controller.seatOne("fa", "t5");
    await Promise.resolve();
    refuse(new SeatingRequestError(429, null));
    expect((await first).ok).toBe(false);
    expect(await second).toEqual({ ok: true });
    expect(h.place("fa")).toEqual(["t5", 0]);
    await h.controller.undo();
    expect(lastSeats(h.api)).toEqual([move("fa", [null, null], ["t5", 0])]);
    expect(h.place("fa")).toEqual([null, null]);
  });
});

describe("a single seat's undo, behind other writes for the same guest", () => {
  const held = <T>() => {
    let answer: (value: T) => void = () => {};
    const promise = new Promise<T>((resolve) => {
      answer = resolve;
    });
    return { promise, settle: (value: T) => answer(value) };
  };

  it("undoes to the chair a seat queued ahead of it landed on", async () => {
    const ahead = held<Awaited<ReturnType<typeof echo>>>();
    const h = harness({ seats: vi.fn(echo).mockImplementationOnce(() => ahead.promise) });
    const first = h.controller.seat([move("fa", ["t4", 0], [null, null])]);
    const second = h.controller.seatOne("fa", "t5");
    await Promise.resolve();
    ahead.settle([{ guestId: "fa", tableId: "t4", seat: 0 }]);
    expect(await first).toEqual({ ok: true });
    expect(await second).toEqual({ ok: true });
    await h.controller.undo();
    expect(lastSeats(h.api)).toEqual([move("fa", ["t4", 0], ["t5", 0])]);
    expect(h.place("fa")).toEqual(["t4", 0]);
  });

  it("undoes to no chair when the table it sat at was deleted ahead of it", async () => {
    const ahead = held<void>();
    const h = harness({ deleteTable: vi.fn(() => ahead.promise) });
    const deleting = h.controller.deleteTable("t4");
    const seating = h.controller.seatOne("cy", "t5");
    await Promise.resolve();
    ahead.settle();
    expect(await deleting).toEqual({ ok: true });
    expect(await seating).toEqual({ ok: true });
    await h.controller.undo();
    expect(lastSeats(h.api)).toEqual([move("cy", [null, null], ["t5", 0])]);
  });

  it("counts every write in flight: a landed one, a refused one, then the seat", async () => {
    const ahead = held<Awaited<ReturnType<typeof echo>>>();
    const h = harness({
      seats: vi
        .fn(echo)
        .mockImplementationOnce(() => ahead.promise)
        .mockRejectedValueOnce(new SeatingRequestError(409, "chair_taken")),
    });
    const first = h.controller.seat([move("fa", ["t4", 0], [null, null])]);
    const second = h.controller.seat([move("fa", ["t5", 1], ["t4", 0])]);
    const third = h.controller.seatOne("fa", "t5", 2);
    await Promise.resolve();
    ahead.settle([{ guestId: "fa", tableId: "t4", seat: 0 }]);
    await Promise.all([first, second, third]);
    await h.controller.undo();
    expect(lastSeats(h.api)).toEqual([move("fa", ["t4", 0], ["t5", 2])]);
  });
});
