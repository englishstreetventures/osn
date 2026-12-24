import { afterEach, describe, expect, it } from "vitest";

import type { SeatingFeature, SeatingGuest, SeatingTable } from "../../src/lib/seating-api";
import {
  autoLayout,
  bbox,
  chairPositions,
  chairsOf,
  CHAIR_CM,
  drawnLocal,
  END_OVERHANG_CM,
  featureLocal,
  fitName,
  flagLines,
  floorBox,
  floorScale,
  footprint,
  MARGIN_CM,
  MAX_FLAG_LINES,
  MAX_LAYOUT_CANDIDATES,
  MIN_PX_PER_M,
  nameRoom,
  NARROW_PANEL_PX,
  overlaps,
  parseRatio,
  roomSize,
  SEAT_R_CM,
  shorten,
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
  householdId: null,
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

describe("G27 a table turned by other than a right angle", () => {
  const box = { x0: -100, x1: 100, y0: -40, y1: 40 };
  const turned = footprint(box, { x: 1000, y: 1000, rotation: 15 });
  const flat = (dx: number) => footprint(box, { x: 1000 + dx, y: 1090, rotation: 0 });

  it("clears a box turned 15° from one that misses it, and flags it 20 cm closer", () => {
    expect(overlaps(turned, flat(190))).toBe(false);
    expect(overlaps(turned, flat(170))).toBe(true);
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

  const hundred = () =>
    Array.from({ length: 100 }, (_, n) => table(`t${n}`, { capacity: 10, sortOrder: n }));

  it("tries no place for a table as large as one that found none, and still searches for a smaller one", () => {
    const room = roomSize({ ratio: "1:1", widthCm: 800, lengthCm: 800 });
    const dance = feature("dance", { xCm: 400, yCm: 400, widthCm: 200, lengthCm: 200 });
    const layout = autoLayout(
      room,
      [
        table("big", { capacity: 12, sortOrder: 0 }),
        table("big2", { capacity: 12, sortOrder: 1 }),
        table("small", { capacity: 2, sortOrder: 2 }),
      ],
      [dance],
    );
    expect(layout.noSpot).toEqual(["big", "big2"]);
    expect(layout.tries.get("big")).toBeGreaterThan(0);
    expect(layout.tries.get("big2")).toBe(0);
    expect(layout.tries.get("small")).toBeGreaterThan(0);
  });

  it("finds no spot for some of 100 tables in a ratio room", () => {
    expect(autoLayout(RATIO, hundred(), []).noSpot.length).toBeGreaterThan(0);
  });

  it.skipIf(process.env.CIRE_MUTATION_RUN === "1")(
    "lays out 100 tables in a ratio room where not all fit inside 500 ms",
    () => {
      const tables = hundred();
      const start = performance.now();
      autoLayout(RATIO, tables, []);
      expect(performance.now() - start).toBeLessThan(500);
    },
  );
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
    expect(floorScale(0, 600, box, RATIO)).toBeNull();
    expect(floorScale(Number.NaN, 600, box, RATIO)).toBeNull();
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
    const perCm = floorScale(2000, 340, box, room)!;
    expect((box.y1 - box.y0) * perCm).toBeCloseTo(340);
  });

  it("never drops below 30 px a metre on a 390 px panel", () => {
    const box = floorBox(RATIO, []);
    expect(floorScale(390, 600, box, RATIO)! * 100).toBeCloseTo(MIN_PX_PER_M);
  });
});

describe("G29 a ratio room on a laptop's panel", () => {
  const box = floorBox(RATIO, []);
  const wide = (px: number) => (box.x1 - box.x0) * floorScale(px, 2000, box, RATIO)!;

  it("fits the panel's width, under 30 px a metre", () => {
    expect(wide(640)).toBeCloseTo(640);
    expect(wide(NARROW_PANEL_PX)).toBeCloseTo(NARROW_PANEL_PX);
    expect(floorScale(640, 2000, box, RATIO)! * 100).toBeLessThan(MIN_PX_PER_M);
  });

  it("keeps 30 px a metre on a phone's panel, one pixel narrower", () => {
    expect(floorScale(NARROW_PANEL_PX - 1, 2000, box, RATIO)! * 100).toBeCloseTo(MIN_PX_PER_M);
  });

  it("keeps 30 px a metre for a real room on the same panel", () => {
    const room = roomSize({ ratio: "3:2", widthCm: 4000, lengthCm: 2000 });
    const real = floorBox(room, []);
    expect(floorScale(640, 2000, real, room)! * 100).toBeCloseTo(MIN_PX_PER_M);
  });
});

describe("G30 a cut by grapheme", () => {
  const segmenter = Intl.Segmenter;
  afterEach(() => {
    Object.defineProperty(Intl, "Segmenter", {
      value: segmenter,
      configurable: true,
      writable: true,
    });
  });

  it("never splits an emoji, a joined family or a surrogate pair", () => {
    expect(shorten("👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦", 2)).toBe("👨‍👩‍👧‍👦…");
    expect(shorten("Ada 😀😀😀😀", 6)).toBe("Ada 😀…");
    expect(shorten("Family 👨‍👩‍👧‍👦", 8)).toBe("Family 👨‍👩‍👧‍👦");
  });

  it("cuts by code point where the browser has no Intl.Segmenter", () => {
    Reflect.deleteProperty(Intl, "Segmenter");
    expect(shorten("Ada 😀😀😀😀", 6)).toBe("Ada 😀…");
    expect(shorten("👨‍👩‍👧‍👦👨‍👩‍👧‍👦", 2)).toBe("👨…");
  });
});

describe("G31 the room a name has across a table's top", () => {
  const body = { round: false as const, w: 200, h: 80 };
  const band = 20;
  const inside = (turn: number, half: number) => {
    const angle = (-turn * Math.PI) / 180;
    return [
      [-half, -band / 2],
      [half, -band / 2],
      [half, band / 2],
      [-half, band / 2],
    ].every(([x, y]) => {
      const lx = x! * Math.cos(angle) - y! * Math.sin(angle);
      const ly = x! * Math.sin(angle) + y! * Math.cos(angle);
      return Math.abs(lx) <= body.w / 2 + 1e-6 && Math.abs(ly) <= body.h / 2 + 1e-6;
    });
  };

  it.each([0, 15, 30, 45, 90, 135, 200])(
    "fits a band inside a top turned %i°, and no wider",
    (turn) => {
      const half = nameRoom(body, turn, band) / 2;
      expect(half).toBeGreaterThan(0);
      expect(inside(turn, half)).toBe(true);
      expect(inside(turn, half + 1)).toBe(false);
    },
  );

  it("fits a round top's chord, and nothing in a top narrower than the band", () => {
    expect(nameRoom({ round: true, r: 60 }, 30, band)).toBeCloseTo(
      2 * Math.sqrt(60 ** 2 - 10 ** 2),
    );
    expect(nameRoom({ round: false, w: 200, h: 18 }, 0, band)).toBe(0);
    expect(nameRoom({ round: true, r: 9 }, 0, band)).toBe(0);
  });
});

describe("G32 a name fitted to its room", () => {
  const width = (text: string) => [...new Intl.Segmenter().segment(text)].length * 10;

  it("keeps a name that fits, and cuts one that does not to the most that fits with an ellipsis", () => {
    expect(fitName("Table 1", 70, width)).toBe("Table 1");
    expect(fitName("Table 1", 69, width)).toBe("Table…");
    expect(fitName("Table 1", 20, width)).toBe("T…");
    expect(fitName("👨‍👩‍👧‍👦 Family", 30, width)).toBe("👨‍👩‍👧‍👦…");
  });

  it("draws nothing when not one character and the ellipsis fit", () => {
    expect(fitName("Table 1", 19, width)).toBe("");
  });
});

describe("seating-floor, what mutation testing asked of it", () => {
  const LONG = table("long", { kind: "long", capacity: 4, seatsA: 2 });
  const TOP = table("top", { kind: "top", capacity: 3 });
  const ROUND = table("round", { capacity: 4 });

  it("sizes each kind of table from its chairs", () => {
    expect(tableBody(table("t", { kind: "long", capacity: 8, seatsA: 5 }))).toEqual({
      round: false,
      w: 325,
      h: 80,
    });
    expect(tableBody(table("t", { kind: "long", capacity: 2, seatsA: 1 }))).toEqual({
      round: false,
      w: 120,
      h: 80,
    });
    expect(tableBody(TOP)).toEqual({ round: false, w: 195, h: 80 });
    expect(tableBody(table("t", { capacity: 1 }))).toEqual({ round: true, r: 45 });
    expect(tableBody(ROUND)).toEqual({ round: true, r: 60 });
    expect(tableBody(table("t", { capacity: 20 }))).toEqual({ round: true, r: 158 });
  });

  it("seats a long table's chairs evenly along both sides, facing out", () => {
    expect(chairPositions(LONG)).toEqual([
      { x: -32.5, y: -74, nx: 0, ny: -1 },
      { x: 32.5, y: -74, nx: 0, ny: -1 },
      { x: 32.5, y: 74, nx: 0, ny: 1 },
      { x: -32.5, y: 74, nx: 0, ny: 1 },
    ]);
  });

  it("keeps a table's clear space and its drawn outline to its chairs", () => {
    expect(tableLocal(LONG)).toEqual({ x0: -75, x1: 75, y0: -85, y1: 85 });
    expect(tableLocal(TOP)).toEqual({ x0: -107.5, x1: 107.5, y0: -85, y1: 50 });
    expect(tableLocal(ROUND)).toEqual({ r: 105 });
    expect(drawnLocal(LONG)).toEqual({ x0: -75, x1: 75, y0: -104, y1: 104 });
    expect(drawnLocal(TOP)).toEqual({ x0: -107.5, x1: 107.5, y0: -104, y1: 50 });
    expect(drawnLocal(ROUND)).toEqual({ r: 124 });
  });

  it("centres a feature on its place", () => {
    expect(featureLocal({ widthCm: 400, lengthCm: 200 })).toEqual({
      x0: -200,
      x1: 200,
      y0: -100,
      y1: 100,
    });
  });

  it("pads every corner of a footprint outwards", () => {
    expect(
      footprint({ x0: -75, x1: 75, y0: -85, y1: 85 }, { x: 1000, y: 1000, rotation: 0 }, 50),
    ).toEqual({
      p: [
        [875, 865],
        [1125, 865],
        [1125, 1135],
        [875, 1135],
      ],
    });
  });

  it("turns a footprint clockwise about its place", () => {
    const local = { x0: -10, x1: 30, y0: -20, y1: 5 };
    const flat = bbox(footprint(local, { x: 1000, y: 1000, rotation: 0 }));
    expect(flat).toEqual({ x0: 990, x1: 1030, y0: 980, y1: 1005 });
    const turned = bbox(footprint(local, { x: 1000, y: 1000, rotation: 90 }));
    expect(turned.x0).toBeCloseTo(995);
    expect(turned.x1).toBeCloseTo(1020);
    expect(turned.y0).toBeCloseTo(990);
    expect(turned.y1).toBeCloseTo(1030);
  });

  it("clears two squares that meet within half a centimetre, on either side, and no further", () => {
    const square = (x: number, y = 0) =>
      footprint({ x0: -50, x1: 50, y0: -50, y1: 50 }, { x, y, rotation: 0 });
    expect(overlaps(square(0), square(99.5))).toBe(false);
    expect(overlaps(square(0), square(-99.5))).toBe(false);
    expect(overlaps(square(0), square(99.6))).toBe(false);
    expect(overlaps(square(0), square(-99.6))).toBe(false);
    expect(overlaps(square(0), square(400))).toBe(false);
    expect(overlaps(square(0), square(0, 400))).toBe(false);
    expect(overlaps(square(0), square(99))).toBe(true);
    expect(overlaps(square(0), square(-99, 30))).toBe(true);
  });

  it("clears two circles that meet within half a centimetre", () => {
    const circle = (x: number) => footprint({ r: 40 }, { x, y: 0, rotation: 0 });
    expect(overlaps(circle(0), circle(79.5))).toBe(false);
    expect(overlaps(circle(0), circle(79))).toBe(true);
  });

  it("reads a ratio with three parts, or a length with no width, as 3 : 2", () => {
    expect(parseRatio("1:2:3")).toEqual([3, 2]);
    expect(roomSize({ ratio: "3:2", widthCm: null, lengthCm: 800 })).toEqual({
      w: 2800,
      h: 1867,
      real: false,
      ratio: [3, 2],
    });
  });

  it("keeps an auto-placed table off a feature", () => {
    const dance = feature("dance", { xCm: 500, yCm: 500, widthCm: 1000, lengthCm: 1000 });
    const round = table("round");
    const layout = autoLayout(RATIO, [round], [dance]);
    const at = layout.at.get("round")!;
    expect(layout.noSpot).toEqual([]);
    expect(
      overlaps(
        footprint(tableLocal(round), { ...at, rotation: 0 }),
        footprint(featureLocal(dance), { x: 500, y: 500, rotation: 0 }),
      ),
    ).toBe(false);
  });

  it("finds no spot for a table longer than the room, flat or turned, and still places a smaller one after", () => {
    const long = { kind: "long" as const, capacity: 100, seatsA: 50 };
    const tables = [
      table("flat", { ...long, sortOrder: 0 }),
      table("turned", { ...long, sortOrder: 1, rotation: 90 }),
      table("round", { sortOrder: 2 }),
      table("top", { kind: "top", capacity: 10, sortOrder: 3 }),
    ];
    const layout = autoLayout(RATIO, tables, []);
    expect(layout.noSpot).toEqual(["flat", "turned"]);
    expect(layout.evaluated).toBeGreaterThan(0);
    for (const id of ["round", "top"]) {
      const placed = tables.find((t) => t.id === id)!;
      const box = bbox(footprint(tableLocal(placed), { ...layout.at.get(id)!, rotation: 0 }));
      expect(box.x0).toBeGreaterThanOrEqual(-0.5);
      expect(box.y0).toBeGreaterThanOrEqual(-0.5);
      expect(box.x1).toBeLessThanOrEqual(RATIO.w + 0.5);
      expect(box.y1).toBeLessThanOrEqual(RATIO.h + 0.5);
    }
  });

  it("lets an auto-placed table touch the wall", () => {
    const layout = autoLayout(RATIO, [table("t", { capacity: 13 })], []);
    expect(tableLocal(table("t", { capacity: 13 }))).toEqual({ r: 150 });
    expect(layout.at.get("t")).toEqual({ x: 150, y: 150 });
  });

  it("places tables of the same order by id", () => {
    const layout = autoLayout(RATIO, [table("b"), table("a")], []);
    const a = layout.at.get("a")!;
    const b = layout.at.get("b")!;
    expect(a.y < b.y || (a.y === b.y && a.x < b.x)).toBe(true);
  });

  it("flags each table past a wall, and none within half a centimetre of it", () => {
    const at = (id: string, xCm: number, yCm: number) => table(id, { xCm, yCm });
    const flags = spacingFlags(
      RATIO,
      [
        at("left", 50, 600),
        at("top", 700, 50),
        at("right", 2750, 600),
        at("bottom", 700, 1817),
        at("left, half a centimetre past", 124.5, 1200),
        at("top, half a centimetre past", 1400, 124.5),
        at("right, half a centimetre past", 2675.5, 1200),
        at("bottom, half a centimetre past", 1400, 1742.5),
      ],
      [],
    );
    expect(flags).toEqual(
      ["bottom", "left", "right", "top"].map((id) => ({
        ids: [id],
        kind: "wall",
        text: `${id} runs past the wall`,
      })),
    );
  });

  it("flags two features over each other, and a table over a feature, in words", () => {
    const flags = spacingFlags(
      RATIO,
      [table("Table 1", { xCm: 2000, yCm: 1000 })],
      [
        feature("Dance floor", { xCm: 1000, yCm: 1000 }),
        feature("Stage", { kind: "stage", xCm: 1200, yCm: 1000 }),
        feature("Bar", { kind: "bar", xCm: 2200, yCm: 1000 }),
      ],
    );
    expect(flags).toEqual([
      { ids: ["Table 1", "Bar"], kind: "overlap", text: "Table 1 and Bar overlap" },
      { ids: ["Dance floor", "Stage"], kind: "overlap", text: "Dance floor and Stage overlap" },
    ]);
  });

  it("names the table under a metre from the doors, and never two features", () => {
    const flags = spacingFlags(
      REAL,
      [table("Table 1", { xCm: 1000, yCm: 205 }), table("Table 2", { xCm: 1300, yCm: 205 })],
      [
        feature("Doors", { kind: "doors", xCm: 1000, yCm: 20, widthCm: 200, lengthCm: 40 }),
        feature("Dance floor", { xCm: 400, yCm: 1000 }),
        feature("Stage", { kind: "stage", xCm: 860, yCm: 1000 }),
      ],
    );
    expect(flags).toEqual([
      {
        ids: ["Table 1", "Table 2"],
        kind: "walkway",
        text: "Under 1 m to walk between Table 1 and Table 2",
      },
      {
        ids: ["Table 1", "Doors"],
        kind: "walkway",
        text: "Table 1 is under 1 m from Doors",
      },
    ]);
  });

  it("grows the drawing past anything outside the room, by the margin", () => {
    const outside = footprint({ r: 50 }, { x: 100, y: -200, rotation: 0 });
    expect(floorBox(RATIO, [outside])).toEqual({
      x0: -MARGIN_CM,
      y0: -250 - MARGIN_CM,
      x1: RATIO.w + MARGIN_CM,
      y1: RATIO.h + MARGIN_CM,
    });
  });

  it("fits the width when there is no height cap", () => {
    const box = floorBox(RATIO, []);
    expect((box.x1 - box.x0) * floorScale(1000, 0, box, RATIO)!).toBeCloseTo(1000);
  });
});
