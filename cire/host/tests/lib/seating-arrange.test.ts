import { describe, expect, it } from "vitest";

import type { SeatingFeature, SeatingTable } from "../../src/lib/seating-api";
import {
  applyChange,
  bulkCount,
  dragTo,
  FEATURE_DEFAULTS,
  invert,
  layoutDiff,
  mergeChanges,
  MIN_FEATURE_CM,
  nextTableNames,
  nudge,
  pinAuto,
  placeMany,
  roomChange,
  snap,
  turn,
  undoKey,
  type LayoutChange,
  type Snapshot,
} from "../../src/lib/seating-arrange";
import {
  autoLayout,
  bbox,
  featureLocal,
  footprint,
  overlaps,
  roomSize,
  spacingFlags,
  tableLocal,
  WALKWAY_HALF_CM,
} from "../../src/lib/seating-floor";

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

const feature = (id: string, over: Partial<SeatingFeature> = {}): SeatingFeature => ({
  id,
  kind: "dance",
  name: id,
  xCm: 500,
  yCm: 500,
  rotation: 0,
  widthCm: 400,
  lengthCm: 400,
  ...over,
});

const REAL = roomSize({ ratio: "3:2", widthCm: 1200, lengthCm: 800 });
const RATIO = roomSize({ ratio: "3:2", widthCm: null, lengthCm: null });

const hall = (): Snapshot => ({
  room: { ratio: "3:2", widthCm: 1200, lengthCm: 800 },
  tables: [
    table("long", { name: "Long table", kind: "long", capacity: 8, seatsA: 4, xCm: 400, yCm: 300 }),
    table("t3", { name: "Table 3", capacity: 6, xCm: 400, yCm: 560, sortOrder: 1 }),
    table("top", { name: "Top table", kind: "top", capacity: 4, xCm: 900, yCm: 120, sortOrder: 2 }),
  ],
  features: [
    feature("dance", { name: "Dance floor", xCm: 900, yCm: 560, widthCm: 400, lengthCm: 300 }),
    feature("doors", {
      kind: "doors",
      name: "Doors",
      xCm: 600,
      yCm: 775,
      widthCm: 120,
      lengthCm: 50,
    }),
  ],
});

describe("the E2E move on the Hall seed", () => {
  it("clears the one walkway problem by moving the Long table a metre up, and adds none", () => {
    const before = hall();
    expect(spacingFlags(REAL, before.tables, before.features).map((f) => f.kind)).toEqual([
      "walkway",
    ]);
    const moved = before.tables.map((t) => (t.id === "long" ? { ...t, yCm: 200 } : t));
    expect(spacingFlags(REAL, moved, before.features)).toEqual([]);
  });
});

describe("A1 a drag or nudge stays inside the room, on the grid", () => {
  it("snaps to 25 cm and holds the centre inside the room", () => {
    expect(snap(412)).toBe(400);
    expect(snap(413)).toBe(425);
    expect(dragTo({ x: -80, y: 913 }, REAL)).toEqual({ x: 0, y: 800 });
    expect(dragTo({ x: 611, y: 288 }, REAL)).toEqual({ x: 600, y: 300 });
    const wide = roomSize({ ratio: "1:1", widthCm: 12_000, lengthCm: 12_000 });
    expect(dragTo({ x: 99_999, y: 99_999 }, wide)).toEqual({ x: 12_000, y: 12_000 });
    for (const p of [
      { x: 1200, y: 800 },
      { x: 0, y: 0 },
      { x: 1199, y: 1 },
    ]) {
      const n = nudge(p, 100, -100, REAL);
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.x).toBeLessThanOrEqual(1200);
      expect(n.y).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeLessThanOrEqual(800);
      expect(Number.isInteger(n.x) && Number.isInteger(n.y)).toBe(true);
    }
    expect(nudge({ x: 400, y: 300 }, 25, 0, REAL)).toEqual({ x: 425, y: 300 });
  });
});

describe("A2 a turn wraps", () => {
  it("goes past 359 to 0 and below 0 to 345", () => {
    expect(turn(345, 15)).toBe(0);
    expect(turn(0, -15)).toBe(345);
    expect(turn(350, 15)).toBe(5);
    expect(turn(10, 360)).toBe(10);
  });
});

describe("A3 P2 a room change pins and scales", () => {
  it("scales placed and pinned tables and every feature to whole centimetres, room included", () => {
    const snapshot: Snapshot = {
      room: { ratio: "3:2", widthCm: 1200, lengthCm: 800 },
      tables: [table("a", { xCm: 400, yCm: 300 }), table("b", { sortOrder: 1 })],
      features: [feature("f", { xCm: 600, yCm: 700 })],
    };
    const layout = autoLayout(REAL, snapshot.tables, snapshot.features);
    expect(layout.auto.has("b")).toBe(true);
    const change = roomChange(snapshot, layout, { ratio: "3:2", widthCm: 1400, lengthCm: 800 });
    expect(change.room).toEqual({
      ratio: "3:2",
      widthCm: 1400,
      lengthCm: 800,
      was: snapshot.room,
    });
    const a = change.tables.find((t) => t.id === "a")!;
    expect(a).toMatchObject({ xCm: 467, yCm: 300, was: { xCm: 400, yCm: 300, rotation: 0 } });
    const b = change.tables.find((t) => t.id === "b")!;
    const at = layout.at.get("b")!;
    expect(b.was).toEqual({ xCm: null, yCm: null, rotation: 0 });
    expect(b.xCm).toBe(Math.round((at.x * 1400) / 1200));
    expect(b.yCm).toBe(at.y);
    expect(change.features[0]).toMatchObject({ xCm: 700, yCm: 700 });
    for (const row of [...change.tables, ...change.features]) {
      expect(Number.isInteger(row.xCm) && Number.isInteger(row.yCm)).toBe(true);
    }
  });

  it("A9 keeps positions when real size is turned on at the nominal width", () => {
    const snapshot: Snapshot = {
      room: { ratio: "3:2", widthCm: null, lengthCm: null },
      tables: [table("a", { xCm: 900, yCm: 700 })],
      features: [],
    };
    const layout = autoLayout(RATIO, snapshot.tables, snapshot.features);
    const change = roomChange(snapshot, layout, {
      ratio: "3:2",
      widthCm: RATIO.w,
      lengthCm: RATIO.h,
    });
    expect(change.tables).toEqual([]);
  });

  it("leaves a table auto-layout found no spot for unplaced", () => {
    const tiny = roomSize({ ratio: "1:1", widthCm: 400, lengthCm: 400 });
    const snapshot: Snapshot = {
      room: { ratio: "1:1", widthCm: 400, lengthCm: 400 },
      tables: [table("a", { capacity: 100 })],
      features: [],
    };
    const layout = autoLayout(tiny, snapshot.tables, snapshot.features);
    expect(layout.noSpot).toEqual(["a"]);
    const change = roomChange(snapshot, layout, { ratio: "1:1", widthCm: 800, lengthCm: 800 });
    expect(change.tables).toEqual([]);
  });
});

describe("A4 an undone room change goes back exactly", () => {
  it("inverts to the old positions, not a scale back", () => {
    const snapshot: Snapshot = {
      room: { ratio: "3:2", widthCm: 1200, lengthCm: 800 },
      tables: [table("a", { xCm: 401, yCm: 300 })],
      features: [],
    };
    const layout = autoLayout(REAL, snapshot.tables, snapshot.features);
    const change = roomChange(snapshot, layout, { ratio: "3:2", widthCm: 700, lengthCm: 800 });
    const back = applyChange(applyChange(snapshot, change), invert(change));
    expect(back).toEqual(snapshot);
  });
});

describe("A5 P1 pins", () => {
  it("names only tables auto-layout placed with a spot", () => {
    const tables = [
      table("placed", { xCm: 300, yCm: 300 }),
      table("auto", { sortOrder: 1 }),
      table("huge", { sortOrder: 2, capacity: 100 }),
    ];
    const tiny = roomSize({ ratio: "1:1", widthCm: 1000, lengthCm: 1000 });
    const layout = autoLayout(tiny, tables, []);
    const pins = pinAuto(layout, tables);
    expect(pins.map((p) => p.id)).toEqual(["auto"]);
    expect(layout.noSpot).toContain("huge");
    for (const pin of pins) {
      expect(pin.was).toEqual({ xCm: null, yCm: null, rotation: 0 });
      expect(pin.xCm).toBe(layout.at.get(pin.id)!.x);
    }
  });

  it("merges a pin with a move of the same table into one row", () => {
    const pin: LayoutChange = {
      tables: [
        { id: "a", xCm: 300, yCm: 300, rotation: 0, was: { xCm: null, yCm: null, rotation: 0 } },
      ],
      features: [],
    };
    const move: LayoutChange = {
      tables: [
        { id: "a", xCm: 500, yCm: 300, rotation: 0, was: { xCm: 300, yCm: 300, rotation: 0 } },
      ],
      features: [],
    };
    expect(mergeChanges(pin, move)).toEqual({
      tables: [
        { id: "a", xCm: 500, yCm: 300, rotation: 0, was: { xCm: null, yCm: null, rotation: 0 } },
      ],
      features: [],
    });
  });
});

describe("A6 B6 new tables find clear spots and their own names", () => {
  it("places each new table clear of the others and of a walkway in a real room", () => {
    const snapshot = hall();
    const big = roomSize({ ratio: "4:3", widthCm: 2000, lengthCm: 1500 });
    const layout = autoLayout(big, snapshot.tables, snapshot.features);
    const specs = Array.from({ length: 3 }, () => ({ kind: "round" as const, capacity: 4 }));
    const spots = placeMany(big, layout, snapshot.tables, snapshot.features, specs);
    const outlines = [
      ...snapshot.tables.map((t) =>
        footprint(tableLocal(t), { x: t.xCm!, y: t.yCm!, rotation: t.rotation }, WALKWAY_HALF_CM),
      ),
      ...snapshot.features.map((f) =>
        footprint(featureLocal(f), { x: f.xCm, y: f.yCm, rotation: f.rotation }, WALKWAY_HALF_CM),
      ),
    ];
    for (const spot of spots) {
      expect(spot).not.toBeNull();
      const mine = footprint(
        tableLocal({ kind: "round", capacity: 4, seatsA: null }),
        { x: spot!.x, y: spot!.y, rotation: 0 },
        WALKWAY_HALF_CM,
      );
      expect(outlines.some((o) => overlaps(o, mine))).toBe(false);
      const box = bbox(mine);
      expect(box.x0).toBeGreaterThanOrEqual(-WALKWAY_HALF_CM);
      outlines.push(mine);
    }
  });

  it("names new tables after the highest Table number, never reusing one", () => {
    const tables = [
      table("a", { name: "Table 2" }),
      table("b", { name: "Head" }),
      table("c", { name: "table 7" }),
    ];
    expect(nextTableNames(tables, 3)).toEqual(["Table 8", "Table 9", "Table 10"]);
    expect(nextTableNames([], 1)).toEqual(["Table 1"]);
  });
});

describe("A7 a layout diff", () => {
  it("sends only what moved, and nothing when nothing did", () => {
    const before = hall();
    expect(layoutDiff(before, before)).toBeNull();
    const after: Snapshot = {
      ...before,
      tables: before.tables.map((t) => (t.id === "t3" ? { ...t, xCm: 425, rotation: 15 } : t)),
    };
    expect(layoutDiff(before, after)).toEqual({
      tables: [
        { id: "t3", xCm: 425, yCm: 560, rotation: 15, was: { xCm: 400, yCm: 560, rotation: 0 } },
      ],
      features: [],
    });
  });
});

describe("A8 feature defaults", () => {
  it("are never under the database's smallest side", () => {
    for (const d of Object.values(FEATURE_DEFAULTS)) {
      expect(d.widthCm).toBeGreaterThanOrEqual(MIN_FEATURE_CM);
      expect(d.lengthCm).toBeGreaterThanOrEqual(MIN_FEATURE_CM);
    }
  });
});

describe("B2 bulk add asks for no more than the plan has room for", () => {
  it("clamps to the tables left under the plan's limit and to the form's most", () => {
    expect(bulkCount(6, 97)).toBe(3);
    expect(bulkCount(6, 100)).toBe(0);
    expect(bulkCount(50, 0)).toBe(30);
    expect(bulkCount(0, 0)).toBe(0);
  });
});

describe("K1 undo keys", () => {
  const key = (over: Partial<KeyboardEvent>) =>
    ({
      key: "z",
      metaKey: false,
      ctrlKey: true,
      shiftKey: false,
      repeat: false,
      target: null,
      ...over,
    }) as KeyboardEvent;

  it("reads Ctrl or Cmd Z as undo, with Shift or Y as redo, and ignores a held key", () => {
    expect(undoKey(key({}))).toBe("undo");
    expect(undoKey(key({ ctrlKey: false, metaKey: true }))).toBe("undo");
    expect(undoKey(key({ shiftKey: true, key: "Z" }))).toBe("redo");
    expect(undoKey(key({ key: "y" }))).toBe("redo");
    expect(undoKey(key({ repeat: true }))).toBeNull();
    expect(undoKey(key({ ctrlKey: false }))).toBeNull();
  });

  it("leaves a text field's own undo alone", () => {
    const input = document.createElement("input");
    expect(undoKey(key({ target: input }))).toBeNull();
    const area = document.createElement("textarea");
    expect(undoKey(key({ target: area }))).toBeNull();
  });
});

describe("M1 every field of a table, feature and room counts as a change", () => {
  const base = (): Snapshot => ({
    room: { ratio: "3:2", widthCm: 1200, lengthCm: 800 },
    tables: [table("a", { xCm: 300, yCm: 300 })],
    features: [feature("f")],
  });

  it("sees a table's y or turn alone, each feature field alone, and the room's sides", () => {
    const before = base();
    const withTable = (over: Partial<SeatingTable>) => ({
      ...before,
      tables: [{ ...before.tables[0]!, ...over }],
    });
    const withFeature = (over: Partial<SeatingFeature>) => ({
      ...before,
      features: [{ ...before.features[0]!, ...over }],
    });
    expect(layoutDiff(before, withTable({ yCm: 325 }))?.tables).toHaveLength(1);
    expect(layoutDiff(before, withTable({ rotation: 15 }))?.tables).toHaveLength(1);
    for (const over of [
      { xCm: 525 },
      { yCm: 525 },
      { rotation: 15 },
      { widthCm: 450 },
      { lengthCm: 450 },
    ]) {
      const diff = layoutDiff(before, withFeature(over));
      expect({ over, diff: diff?.features }).toEqual({
        over,
        diff: [
          {
            id: "f",
            ...featureOf({ ...before.features[0]!, ...over }),
            was: featureOf(before.features[0]!),
          },
        ],
      });
      expect(diff?.tables).toEqual([]);
    }
    for (const room of [
      { ratio: "3:2" as const, widthCm: 1300, lengthCm: 800 },
      { ratio: "3:2" as const, widthCm: 1200, lengthCm: 900 },
    ]) {
      expect(layoutDiff(before, { ...before, room })).toEqual({
        room: { ...room, was: before.room },
        tables: [],
        features: [],
      });
    }
    expect(layoutDiff(before, base())).toBeNull();
  });

  it("inverts, merges and applies a room and a feature", () => {
    const before = base();
    const after: Snapshot = {
      room: { ratio: "3:2", widthCm: 1400, lengthCm: 800 },
      tables: before.tables,
      features: [{ ...before.features[0]!, xCm: 600, widthCm: 450 }],
    };
    const change = layoutDiff(before, after)!;
    expect(applyChange(before, change)).toEqual(after);
    expect(applyChange(after, invert(change))).toEqual(before);
    expect(invert(invert(change))).toEqual(change);

    const further: Snapshot = {
      ...after,
      room: { ratio: "3:2", widthCm: 1500, lengthCm: 800 },
      features: [{ ...after.features[0]!, xCm: 700 }],
    };
    const merged = mergeChanges(change, layoutDiff(after, further)!);
    expect(merged.room).toEqual({ ...further.room, was: before.room });
    expect(merged.features).toEqual([
      { id: "f", ...featureOf(further.features[0]!), was: featureOf(before.features[0]!) },
    ]);
    const home = mergeChanges(change, invert(change));
    expect(home).toEqual({ tables: [], features: [] });
    expect(mergeChanges(change, { tables: [], features: [] }).room).toEqual(change.room);
  });
});

const featureOf = (f: SeatingFeature) => ({
  xCm: f.xCm,
  yCm: f.yCm,
  rotation: f.rotation,
  widthCm: f.widthCm,
  lengthCm: f.lengthCm,
});

describe("M2 moves, room scaling and new places in both directions", () => {
  it("nudges down as well as across", () => {
    expect(nudge({ x: 300, y: 300 }, 0, 25, REAL)).toEqual({ x: 300, y: 325 });
    expect(nudge({ x: 300, y: 300 }, 0, -100, REAL)).toEqual({ x: 300, y: 200 });
  });

  it("scales the length on its own and moves features with the walls", () => {
    const snapshot: Snapshot = {
      room: { ratio: "3:2", widthCm: 1200, lengthCm: 800 },
      tables: [table("a", { xCm: 600, yCm: 400 })],
      features: [feature("f", { xCm: 300, yCm: 400 })],
    };
    const room = roomSize(snapshot.room);
    const change = roomChange(snapshot, autoLayout(room, snapshot.tables, snapshot.features), {
      ratio: "3:2",
      widthCm: 1200,
      lengthCm: 1600,
    });
    expect(change.tables).toEqual([
      { id: "a", xCm: 600, yCm: 800, rotation: 0, was: { xCm: 600, yCm: 400, rotation: 0 } },
    ]);
    expect(change.features).toEqual([
      {
        id: "f",
        ...featureOf(snapshot.features[0]!),
        yCm: 800,
        was: featureOf(snapshot.features[0]!),
      },
    ]);
  });

  it("keeps a new table off a feature, and says when no spot is left", () => {
    const big = feature("stage", { xCm: 400, yCm: 400, widthCm: 600, lengthCm: 400 });
    const layout = autoLayout(REAL, [], [big]);
    const [spot] = placeMany(REAL, layout, [], [big], [{ kind: "round", capacity: 4 }]);
    const outline = footprint(tableLocal({ kind: "round", capacity: 4, seatsA: null }), {
      x: spot!.x,
      y: spot!.y,
      rotation: 0,
    });
    expect(
      overlaps(
        outline,
        footprint(featureLocal(big), { x: 400, y: 400, rotation: 0 }, WALKWAY_HALF_CM),
      ),
    ).toBe(false);
    const wall = feature("all", { xCm: 600, yCm: 400, widthCm: 1200, lengthCm: 800 });
    expect(
      placeMany(REAL, autoLayout(REAL, [], [wall]), [], [wall], [{ kind: "round", capacity: 4 }]),
    ).toEqual([null]);
  });
});

describe("M3 table names and keys", () => {
  it("counts only names that are Table and a whole number", () => {
    const named = (...names: string[]) => names.map((name, i) => table(`t${i}`, { name }));
    expect(nextTableNames(named("Table 12"), 1)).toEqual(["Table 13"]);
    expect(nextTableNames(named(" table  4 "), 1)).toEqual(["Table 5"]);
    expect(nextTableNames(named("Table 30b", "My table 40", "Table"), 1)).toEqual(["Table 1"]);
    expect(nextTableNames(named("Table 2", "Table 9", "Table 3"), 2)).toEqual([
      "Table 10",
      "Table 11",
    ]);
  });

  it("names each feature kind", () => {
    expect(Object.values(FEATURE_DEFAULTS).map((d) => d.name)).toEqual([
      "Dance floor",
      "Stage",
      "Bar",
      "Doors",
    ]);
  });

  it("reads undo from a button, Ctrl+Y only without Cmd, and nothing for other letters", () => {
    const key = (over: Partial<KeyboardEvent>) =>
      ({
        key: "z",
        metaKey: false,
        ctrlKey: true,
        shiftKey: false,
        repeat: false,
        target: null,
        ...over,
      }) as KeyboardEvent;
    expect(undoKey(key({ target: document.createElement("button") }))).toBe("undo");
    expect(undoKey(key({ key: "y", ctrlKey: false, metaKey: true }))).toBeNull();
    expect(undoKey(key({ key: "x" }))).toBeNull();
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(undoKey(key({ target: editable }))).toBeNull();
  });
});
