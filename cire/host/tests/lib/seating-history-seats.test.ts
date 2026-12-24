import { describe, expect, it } from "vitest";

import { type ArrangeOp, createHistory, type HistoryEntry } from "../../src/lib/seating-history";

const spec = {
  name: "Table 4",
  capacity: 8,
  kind: "round" as const,
  xCm: 400,
  yCm: 300,
  rotation: 0,
  seatsA: null,
  sortOrder: 3,
};

const entry = (
  label: string,
  forward: ArrangeOp,
  inverse: ArrangeOp,
  key?: string,
): HistoryEntry => ({
  label,
  key,
  forward,
  inverse,
});

describe("P7 a table made again under a new id", () => {
  it("is followed by seat moves, the delete and put-back pair, a new table and an order", () => {
    const history = createHistory();
    history.push(
      entry(
        "Seated",
        {
          type: "seats",
          moves: [
            { guestId: "a", tableId: "old", seat: 1, was: { tableId: "t9", seat: null } },
            { guestId: "b", tableId: "t9", seat: 0, was: { tableId: "old", seat: 2 } },
          ],
        },
        { type: "seats", moves: [] },
      ),
    );
    history.push(
      entry(
        "Deleted Table 4",
        { type: "removeTable", ref: "old", expect: [{ guestId: "a", seat: 1 }] },
        { type: "restoreTable", ref: "old", spec, seats: [{ guestId: "a", seat: 1 }] },
      ),
    );
    history.push(
      entry(
        "Added Table 4",
        { type: "addTable", ref: "old", spec },
        { type: "deleteTable", ref: "old" },
      ),
    );
    history.push(
      entry(
        "Reordered tables",
        { type: "order", ids: ["t9", "old"], was: ["old", "t9"] },
        { type: "order", ids: ["old", "t9"], was: ["t9", "old"] },
      ),
    );
    history.remapId("old", "new");
    const ops = history.save().past.flatMap((e) => [e.forward, e.inverse]);
    expect(JSON.stringify(ops)).not.toContain('"old"');
    expect(ops[0]).toEqual({
      type: "seats",
      moves: [
        { guestId: "a", tableId: "new", seat: 1, was: { tableId: "t9", seat: null } },
        { guestId: "b", tableId: "t9", seat: 0, was: { tableId: "new", seat: 2 } },
      ],
    });
    expect(ops[6]).toEqual({ type: "order", ids: ["t9", "new"], was: ["new", "t9"] });
  });

  it("G17 an order names only the tables whose place in it changed", () => {
    const history = createHistory();
    history.push(
      entry(
        "Reordered tables",
        { type: "order", ids: ["b", "a", "c"], was: ["a", "b", "c"] },
        { type: "order", ids: ["a", "b", "c"], was: ["b", "a", "c"] },
      ),
    );
    history.dropNaming("c");
    expect(history.canUndo()).toBe(true);
    history.dropNaming("a");
    expect(history.canUndo()).toBe(false);
  });

  it("a seat move names both the table it left and the table it went to", () => {
    const history = createHistory();
    const move = {
      type: "seats" as const,
      moves: [{ guestId: "a", tableId: "t2", seat: 0, was: { tableId: "t1", seat: 3 } }],
    };
    history.push(entry("Moved", move, move));
    history.push(entry("Moved", move, move));
    history.dropNaming("t1");
    expect(history.canUndo()).toBe(false);
  });
});

describe("P8 seat changes never merge", () => {
  it("keeps two seat changes with one key, close together, as two steps", () => {
    let t = 0;
    const history = createHistory({ now: () => t });
    const op: ArrangeOp = {
      type: "seats",
      moves: [{ guestId: "a", tableId: "t1", seat: 0, was: { tableId: null, seat: null } }],
    };
    history.push(entry("Seated a", op, op, "seat"));
    t = 10;
    history.push(entry("Seated a", op, op, "seat"));
    expect(history.size()).toBe(2);
  });
});
