import { describe, expect, it } from "vitest";

import type { SeatingFeature, SeatingGuest, SeatingTable } from "../../src/lib/seating-api";
import {
  autoLayout,
  bbox,
  chairPositions,
  chairsOf,
  CHAIR_CM,
  END_OVERHANG_CM,
  featureLocal,
  flagLines,
  floorBox,
  floorScale,
  footprint,
  MARGIN_CM,
  MAX_FLAG_LINES,
  MAX_LAYOUT_CANDIDATES,
  MIN_PX_PER_M,
  overlaps,
  parseRatio,
  roomSize,
  SEAT_R_CM,
  spacingFlags,
  tableBody,
  tableLocal,
  TOP_BACK_CM,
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
  xCm: 0,
  yCm: 0,
  rotation: 0,
  widthCm: 400,
  lengthCm: 400,
  ...over,
});

const guest = (id: string, seat: number | null): SeatingGuest => ({
  id,
  firstName: id,
  lastName: "Alpha",
  rsvp: "attending",
  withdrawn: false,
  tableId: "t1",
  seat,
});

const REAL = roomSize({ ratio: "3:2", widthCm: 2000, lengthCm: 1500 });
const RATIO = roomSize({ ratio: "3:2", widthCm: null, lengthCm: null });

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe("G1 a long table's sides", () => {
  it("splits a null seatsA half rounded up, and clamps one past the capacity", () => {
    const halves = chairPositions(table("t", { kind: "long", capacity: 5, seatsA: null }));
    expect(halves.map((c) => Math.sign(c.y))).toEqual([-1, -1, -1, 1, 1]);
    const clamped = chairPositions(table("t", { kind: "long", capacity: 5, seatsA: 9 }));
    expect(clamped).toHaveLength(5);
    expect(clamped.every((c) => c.y < 0)).toBe(true);
  });
});

describe("G2 side B's order", () => {
  it("numbers side B from right to left, after side A from left to right", () => {
    const chairs = chairPositions(table("t", { kind: "long", capacity: 6, seatsA: 3 }));
    const [a0, a1, a2, b0, b1, b2] = chairs.map((c) => c.x);
    expect(a0! < a1! && a1! < a2!).toBe(true);
    expect(b0! > b1! && b1! > b2!).toBe(true);
  });
});

describe("G3 a round table's chairs", () => {
  it("start at 12 o'clock and run clockwise", () => {
    const [first, second] = chairPositions(table("t", { capacity: 8 }));
    expect(near(first!.x, 0)).toBe(true);
    expect(first!.y).toBeLessThan(0);
    expect(second!.x).toBeGreaterThan(0);
    expect(second!.y).toBeLessThan(0);
  });
});

describe("G4 a top table", () => {
  it("puts every chair on one side", () => {
    const chairs = chairPositions(table("t", { kind: "top", capacity: 6 }));
    expect(chairs).toHaveLength(6);
    expect(chairs.every((c) => c.y < 0)).toBe(true);
  });
});

describe("G5 rotation", () => {
  it("turns the footprint", () => {
    const local = tableLocal(table("t", { kind: "long", capacity: 10, seatsA: 5 }));
    const flat = bbox(footprint(local, { x: 1000, y: 1000, rotation: 0 }));
    const turned = bbox(footprint(local, { x: 1000, y: 1000, rotation: 90 }));
    expect(near(flat.x1 - flat.x0, turned.y1 - turned.y0)).toBe(true);
    expect(near(flat.y1 - flat.y0, turned.x1 - turned.x0)).toBe(true);
    expect(flat.x1 - flat.x0).not.toBeCloseTo(flat.y1 - flat.y0);
  });
});

describe("G6 circle against polygon", () => {
  const square = footprint({ x0: -50, x1: 50, y0: -50, y1: 50 }, { x: 0, y: 0, rotation: 0 });
  const circle = (cx: number, cy: number, r: number) =>
    footprint({ r }, { x: cx, y: cy, rotation: 0 });
  const diagonal = (distance: number) => 50 + distance / Math.SQRT2;

  it("finds a circle over the corner alone", () => {
    expect(overlaps(circle(diagonal(37), diagonal(37), 40), square)).toBe(true);
  });

  it("clears a circle off the corner whose box overlaps the square's", () => {
    expect(overlaps(circle(diagonal(45), diagonal(45), 40), square)).toBe(false);
  });

  it("clears outlines that meet within half a centimetre", () => {
    expect(overlaps(circle(89.7, 0, 40), square)).toBe(false);
    expect(overlaps(circle(88, 0, 40), square)).toBe(true);
  });
});

describe("G7 a ratio room", () => {
  it("flags no walkway", () => {
    const flags = spacingFlags(
      RATIO,
      [table("a", { xCm: 500, yCm: 500 }), table("b", { xCm: 820, yCm: 500 })],
      [],
    );
    expect(flags.filter((f) => f.kind === "walkway")).toEqual([]);
  });
});

describe("G8 a walkway in a real room", () => {
  const pair = (gap: number) => {
    const local = tableLocal(table("a"));
    const reach = "r" in local ? local.r : 0;
    return spacingFlags(
      REAL,
      [table("a", { xCm: 500, yCm: 500 }), table("b", { xCm: 500 + 2 * reach + gap, yCm: 500 })],
      [],
    );
  };

  it("flags a 99 cm gap between chair backs and not a 100 cm one", () => {
    expect(pair(99).map((f) => f.kind)).toEqual(["walkway"]);
    expect(pair(100)).toEqual([]);
  });
});

describe("G9 doors", () => {
  it("never flag against a feature, and flag a table under 1 m in a real room", () => {
    const doors = feature("Doors", { kind: "doors", xCm: 1000, yCm: 1000, widthCm: 180 });
    const bar = feature("Bar", { kind: "bar", xCm: 1000, yCm: 1000, widthCm: 350, lengthCm: 100 });
    expect(spacingFlags(REAL, [], [doors, bar])).toEqual([]);
    const local = tableLocal(table("t"));
    const reach = "r" in local ? local.r : 0;
    const flags = spacingFlags(
      REAL,
      [table("t", { xCm: 1000, yCm: 1000 - 200 - reach - 60 })],
      [feature("Doors", { kind: "doors", xCm: 1000, yCm: 800, widthCm: 180, lengthCm: 20 })],
    );
    expect(flags.map((f) => f.kind)).toEqual(["walkway"]);
  });
});

describe("G10 the wall in a ratio room", () => {
  it("flags a table that runs past a 16:9 room's far wall", () => {
    const room = roomSize({ ratio: "16:9", widthCm: null, lengthCm: null });
    expect(room.h).toBe(1575);
    const flags = spacingFlags(room, [table("t", { xCm: 1400, yCm: 1540 })], []);
    expect(flags.map((f) => [f.kind, f.text])).toEqual([["wall", "t runs past the wall"]]);
  });
});

describe("G11 auto-layout around what is placed", () => {
  it("keeps placed tables where they are and places nothing over them or a feature", () => {
    const placed = table("p", { xCm: 300, yCm: 300, sortOrder: 0 });
    const dance = feature("d", { xCm: 1000, yCm: 600, widthCm: 500, lengthCm: 500 });
    const loose = [1, 2, 3, 4, 5].map((n) => table(`u${n}`, { sortOrder: n }));
    const layout = autoLayout(REAL, [placed, ...loose], [dance]);
    expect(layout.at.get("p")).toEqual({ x: 300, y: 300 });
    expect(layout.auto.has("p")).toBe(false);
    const fixed = [
      footprint(tableLocal(placed), { x: 300, y: 300, rotation: 0 }),
      footprint(featureLocal(dance), { x: 1000, y: 600, rotation: 0 }),
    ];
    for (const t of loose) {
      const at = layout.at.get(t.id)!;
      const outline = footprint(tableLocal(t), { ...at, rotation: 0 });
      expect(fixed.some((s) => overlaps(outline, s))).toBe(false);
    }
  });
});

describe("G12 auto-layout is deterministic", () => {
  it("gives the same places twice, whatever order the tables come in", () => {
    const tables = [0, 1, 2, 3, 4, 5].map((n) =>
      table(`t${n}`, { sortOrder: n, capacity: 6 + n, kind: n % 2 ? "long" : "round" }),
    );
    const once = autoLayout(RATIO, tables, []);
    const again = autoLayout(RATIO, tables.toReversed(), []);
    expect([...again.at.entries()].toSorted()).toEqual([...once.at.entries()].toSorted());
  });
});

describe("G13 a table with no clear spot", () => {
  it("sits in the middle and is named", () => {
    const room = roomSize({ ratio: "1:1", widthCm: 400, lengthCm: 400 });
    const layout = autoLayout(room, [table("big", { capacity: 30 })], []);
    expect(layout.at.get("big")).toEqual({ x: 200, y: 200 });
    expect(layout.noSpot).toEqual(["big"]);
  });
});

describe("G14 the worst case", () => {
  it("tries at most the candidate cap for each table", () => {
    const room = roomSize({ ratio: "1:1", widthCm: 12000, lengthCm: 12000 });
    const tables = Array.from({ length: 100 }, (_, n) =>
      table(`t${n}`, { capacity: 100, sortOrder: n }),
    );
    const layout = autoLayout(room, tables, []);
    expect(layout.at.size).toBe(100);
    expect(layout.evaluated).toBeLessThanOrEqual(MAX_LAYOUT_CANDIDATES);
  });

  it("lays out 100 tables in a ratio room where not all fit inside 200 ms", () => {
    const tables = Array.from({ length: 100 }, (_, n) =>
      table(`t${n}`, { capacity: 10, sortOrder: n }),
    );
    const start = performance.now();
    const layout = autoLayout(RATIO, tables, []);
    expect(performance.now() - start).toBeLessThan(200);
    expect(layout.noSpot.length).toBeGreaterThan(0);
  });
});

describe("G15 a malformed ratio", () => {
  it.each(["5:0", "", "x:y", "0:3", "-1:2", "3", "Infinity:1"])("%j reads as 3:2", (ratio) => {
    expect(parseRatio(ratio)).toEqual([3, 2]);
    const room = roomSize({ ratio, widthCm: null, lengthCm: null });
    expect([room.w, room.h]).toEqual([2800, 1867]);
  });
});

describe("G16 guests and chairs", () => {
  it("leaves a guest with no chair, past the last or a second holder out of the chairs", () => {
    const chairs = chairsOf(3, [
      guest("a", null),
      guest("b", 1),
      guest("c", 7),
      guest("d", 1),
      guest("e", 0),
      guest("f", 2),
      guest("g", -1),
    ]);
    expect(chairs.map((g) => g?.id ?? null)).toEqual(["e", "b", "f"]);
  });
});

describe("G17 a half-set real room", () => {
  it("is drawn by its ratio", () => {
    const room = roomSize({ ratio: "2:1", widthCm: 1200, lengthCm: null });
    expect(room).toEqual({ w: 2800, h: 1400, real: false, ratio: [2, 1] });
  });
});

describe("G18 doors on the wall", () => {
  it("never run past it", () => {
    const doors = feature("Doors", {
      kind: "doors",
      xCm: 600,
      yCm: 1500,
      widthCm: 180,
      lengthCm: 20,
    });
    expect(spacingFlags(REAL, [], [doors])).toEqual([]);
  });
});

describe("G19 auto-placement in a real room", () => {
  it("leaves a metre between chair backs", () => {
    const placed = table("p", { xCm: 500, yCm: 500 });
    const layout = autoLayout(REAL, [placed, table("u", { sortOrder: 1 })], []);
    const local = tableLocal(placed);
    const a = footprint(local, { x: 500, y: 500, rotation: 0 }, 50);
    const b = footprint(local, { ...layout.at.get("u")!, rotation: 0 }, 50);
    expect(overlaps(a, b)).toBe(false);
  });
});

describe("G20 a straight table's ends and back", () => {
  it("overhangs its chairs at both ends, and a top table has its back", () => {
    const long = table("l", { kind: "long", capacity: 8, seatsA: 4 });
    const body = tableBody(long);
    const local = tableLocal(long);
    if (body.round || "r" in local) throw new Error("a long table is straight");
    expect(local.x1 - local.x0).toBe(body.w + 2 * END_OVERHANG_CM);
    expect(local.y0).toBe(-body.h / 2 - CHAIR_CM);
    const top = tableLocal(table("t", { kind: "top", capacity: 6 }));
    const topBody = tableBody(table("t", { kind: "top", capacity: 6 }));
    if (topBody.round || "r" in top) throw new Error("a top table is straight");
    expect(top.y1).toBe(topBody.h / 2 + TOP_BACK_CM);
    expect(top.y0).toBe(-topBody.h / 2 - CHAIR_CM);
  });
});

describe("G21 a big round table", () => {
  it.each([17, 40, 100])("keeps %i chairs apart", (capacity) => {
    const chairs = chairPositions(table("t", { capacity }));
    for (let i = 0; i < chairs.length; i += 1) {
      const a = chairs[i]!;
      const b = chairs[(i + 1) % chairs.length]!;
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(2 * SEAT_R_CM);
    }
  });
});

describe("G22 an item outside the room", () => {
  it("widens the drawing", () => {
    const outline = footprint(
      { x0: -100, x1: 100, y0: -50, y1: 50 },
      { x: 3500, y: 500, rotation: 0 },
    );
    const box = floorBox(RATIO, [outline]);
    expect(box.x1).toBe(3600 + MARGIN_CM);
    expect(box.x0).toBe(-MARGIN_CM);
    expect(box.y1).toBe(1867 + MARGIN_CM);
  });
});

describe("G23 a panel with no width", () => {
  it("draws nothing", () => {
    const box = floorBox(RATIO, []);
    expect(floorScale(0, 600, box)).toBeNull();
    expect(floorScale(Number.NaN, 600, box)).toBeNull();
  });
});

describe("G24 a 3:2 room's length", () => {
  it("is whole centimetres, and a table at the far wall does not run past it", () => {
    expect(RATIO.h).toBe(1867);
    const local = tableLocal(table("t"));
    const reach = "r" in local ? local.r : 0;
    expect(spacingFlags(RATIO, [table("t", { xCm: 1400, yCm: 1867 - reach })], [])).toEqual([]);
  });
});

describe("G25 flags", () => {
  it("come from stored places only, so tables stacked in the middle raise none", () => {
    const tables = Array.from({ length: 30 }, (_, n) => table(`t${n}`, { capacity: 12 }));
    expect(
      spacingFlags(roomSize({ ratio: "1:1", widthCm: 400, lengthCm: 400 }), tables, []),
    ).toEqual([]);
  });

  it("list at most twenty lines, then how many more", () => {
    const tables = Array.from({ length: 8 }, (_, n) => table(`t${n}`, { xCm: 500, yCm: 500 }));
    const flags = spacingFlags(RATIO, tables, []);
    expect(flags).toHaveLength(28);
    const { lines, more } = flagLines(flags);
    expect(lines).toHaveLength(MAX_FLAG_LINES);
    expect(more).toBe(8);
  });
});

describe("G26 the scale", () => {
  it("keeps to the height cap", () => {
    const room = roomSize({ ratio: "1:1", widthCm: 400, lengthCm: 400 });
    const box = floorBox(room, []);
    const perCm = floorScale(2000, 340, box)!;
    expect((box.y1 - box.y0) * perCm).toBeCloseTo(340);
  });

  it("never drops below 30 px a metre on a 390 px panel", () => {
    const box = floorBox(RATIO, []);
    expect(floorScale(390, 600, box)! * 100).toBeCloseTo(MIN_PX_PER_M);
  });
});
