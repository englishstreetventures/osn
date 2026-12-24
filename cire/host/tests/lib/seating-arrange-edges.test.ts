import { describe, expect, it } from "vitest";

import type { SeatingTable } from "../../src/lib/seating-api";
import { placeMany } from "../../src/lib/seating-arrange";
import { roomSize } from "../../src/lib/seating-floor";
import { createHistory, type HistoryEntry } from "../../src/lib/seating-history";

const moveOf = (id: string, from: number, to: number): HistoryEntry => ({
  label: `Moved ${id}`,
  key: `move:${id}`,
  forward: {
    type: "layout",
    change: {
      tables: [{ id, xCm: to, yCm: 0, rotation: 0, was: { xCm: from, yCm: 0, rotation: 0 } }],
      features: [],
    },
  },
  inverse: {
    type: "layout",
    change: {
      tables: [{ id, xCm: from, yCm: 0, rotation: 0, was: { xCm: to, yCm: 0, rotation: 0 } }],
      features: [],
    },
  },
});

describe("history pruning", () => {
  it("drops only the refused step, not an older one with the same words", () => {
    let t = 0;
    const history = createHistory({ now: () => t });
    history.push(moveOf("a", 0, 100));
    t = 5000;
    history.push(moveOf("a", 100, 200));
    const refused = history.undo()!;
    history.drop(refused);
    expect(history.size()).toBe(1);
    expect(history.canRedo()).toBe(false);
    expect(history.undo()?.forward).toMatchObject({
      change: { tables: [{ xCm: 100, was: { xCm: 0 } }] },
    });
  });

  it("keeps a redo step that names another table when one is deleted", () => {
    const history = createHistory();
    history.push(moveOf("c", 0, 100));
    history.undo();
    history.dropNaming("a");
    expect(history.canRedo()).toBe(true);
  });
});

describe("placing new tables", () => {
  it("places a new table beside one auto-layout found no spot for, without failing", () => {
    const stuck: SeatingTable = {
      id: "x",
      name: "Table 1",
      capacity: 8,
      sortOrder: 0,
      kind: "round",
      xCm: null,
      yCm: null,
      rotation: 0,
      seatsA: null,
    };
    const room = roomSize({ ratio: "3:2", widthCm: 1200, lengthCm: 800 });
    const layout = {
      at: new Map(),
      auto: new Set(["x"]),
      noSpot: ["x"],
      evaluated: 0,
      tries: new Map(),
    };
    const spots = placeMany(room, layout, [stuck], [], [{ kind: "round", capacity: 8 }]);
    expect(spots).toHaveLength(1);
    expect(spots[0]).not.toBeNull();
  });
});
