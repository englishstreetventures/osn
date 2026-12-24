import { describe, expect, it } from "vitest";

import type { SeatingChart, SeatingGuest, SeatingTable } from "../../src/lib/seating-api";
import {
  asideOffer,
  bestRun,
  chairsFirst,
  chairZoneId,
  dropMoves,
  fitsWords,
  invertMoves,
  partyChairs,
  partyOf,
  rankTables,
  readChairZone,
  type SeatMove,
} from "../../src/lib/seating-seats";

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

const chartOf = (
  tables: SeatingTable[],
  guests: SeatingGuest[],
  households: Array<{ id: string; name: string }> = [],
): SeatingChart => ({
  event: { id: "evt", name: "Reception" },
  plans: [
    {
      id: "spl",
      name: "Plan 1",
      selected: true,
      room: { ratio: "3:2", widthCm: null, lengthCm: null },
    },
  ],
  planId: "spl",
  tables,
  guests,
  features: [],
  households,
});

const sitting = (tableId: string, seats: Array<number | null>, prefix = "x") =>
  seats.map((seat, i) => guest(`${prefix}${tableId}${i}`, { tableId, seat }));

describe("party chairs", () => {
  it("P1 runs clockwise from the chosen chair over free chairs only, wrapping past the last", () => {
    const t = table("t");
    const chart = chartOf([t], sitting("t", [1, 4]));
    expect(partyChairs(t, chart, 3, 3)).toEqual([3, 5, 0]);
    expect(partyChairs(t, chart, 2, 5)).toEqual([5, 0]);
  });

  it("P2 skips a chosen chair someone holds", () => {
    const t = table("t");
    const chart = chartOf([t], sitting("t", [1, 4]));
    expect(partyChairs(t, chart, 2, 1)).toEqual([2, 3]);
  });

  it("P4 gives what the table has when the party is larger, a chairless guest counted", () => {
    const t = table("t", { capacity: 4 });
    expect(partyChairs(t, chartOf([t], sitting("t", [0, 2])), 3, 0)).toEqual([1, 3]);
    expect(partyChairs(t, chartOf([t], sitting("t", [0, null])), 3, 1)).toEqual([1, 2]);
  });
});

describe("partyOf", () => {
  it("P3 holds the household's guests with no seat in the plan, not withdrawn or declined, in chart order", () => {
    const h = { householdId: "fam_c" };
    const chart = chartOf(
      [table("t")],
      [
        guest("cy", h),
        guest("bo", { ...h, rsvp: "declined" }),
        guest("ed", { ...h, withdrawn: true }),
        guest("other", { householdId: "fam_x" }),
        guest("di", h),
        guest("fa", { ...h, tableId: "t", seat: 0 }),
        guest("gi", { ...h, rsvp: "maybe" }),
        guest("hu", { ...h, rsvp: null }),
      ],
    );
    expect(partyOf(chart, "fam_c").map((g) => g.id)).toEqual(["cy", "di", "gi", "hu"]);
  });
});

describe("dropMoves", () => {
  const t1 = table("t1");
  const t2 = table("t2");

  it("P5 sorts a drop into seat, swap, replace, unseat or nothing", () => {
    const chart = chartOf(
      [t1, t2],
      [
        guest("ada"),
        guest("bo", { tableId: "t1", seat: 0 }),
        guest("cy", { tableId: "t2", seat: 1 }),
        guest("di", { tableId: "t1", seat: null }),
      ],
    );
    expect(dropMoves(chart, "ada", { tableId: "t2", seat: 2 })).toEqual({
      kind: "seat",
      moves: [{ guestId: "ada", tableId: "t2", seat: 2, was: { tableId: null, seat: null } }],
    });
    expect(dropMoves(chart, "bo", { tableId: "t2", seat: 1 })).toEqual({
      kind: "swap",
      moves: [
        { guestId: "bo", tableId: "t2", seat: 1, was: { tableId: "t1", seat: 0 } },
        { guestId: "cy", tableId: "t1", seat: 0, was: { tableId: "t2", seat: 1 } },
      ],
    });
    expect(dropMoves(chart, "di", { tableId: "t2", seat: 1 })).toEqual({
      kind: "swap",
      moves: [
        { guestId: "di", tableId: "t2", seat: 1, was: { tableId: "t1", seat: null } },
        { guestId: "cy", tableId: "t1", seat: null, was: { tableId: "t2", seat: 1 } },
      ],
    });
    expect(dropMoves(chart, "ada", { tableId: "t2", seat: 1 })).toEqual({
      kind: "replace",
      moves: [
        { guestId: "ada", tableId: "t2", seat: 1, was: { tableId: null, seat: null } },
        { guestId: "cy", tableId: null, seat: null, was: { tableId: "t2", seat: 1 } },
      ],
    });
    expect(dropMoves(chart, "bo", null)).toEqual({
      kind: "unseat",
      moves: [{ guestId: "bo", tableId: null, seat: null, was: { tableId: "t1", seat: 0 } }],
    });
    expect(dropMoves(chart, "bo", { tableId: "t1", seat: 0 })).toEqual({ kind: "none", moves: [] });
    expect(dropMoves(chart, "ada", null)).toEqual({ kind: "none", moves: [] });
  });
});

describe("invertMoves", () => {
  it("P6 sends each guest back where it was, guarded by where the move put it", () => {
    const moves: SeatMove[] = [
      { guestId: "a", tableId: "t2", seat: 1, was: { tableId: "t1", seat: 0 } },
      { guestId: "b", tableId: null, seat: null, was: { tableId: "t2", seat: 1 } },
    ];
    expect(invertMoves(moves)).toEqual([
      { guestId: "a", tableId: "t1", seat: 0, was: { tableId: "t2", seat: 1 } },
      { guestId: "b", tableId: "t2", seat: 1, was: { tableId: null, seat: null } },
    ]);
    expect(invertMoves(invertMoves(moves))).toEqual(moves);
  });

  it("P23 puts a guest back at a table with no chair when that is where it was", () => {
    expect(
      invertMoves([{ guestId: "a", tableId: "t2", seat: 3, was: { tableId: "t1", seat: null } }]),
    ).toEqual([{ guestId: "a", tableId: "t1", seat: null, was: { tableId: "t2", seat: 3 } }]);
  });
});

describe("bestRun", () => {
  it("P16 finds a run that wraps past a round table's last chair", () => {
    const t = table("t");
    expect(bestRun(t, chartOf([t], sitting("t", [1, 2, 3, 4])), 2)).toEqual({
      seats: [5, 0],
      together: true,
    });
  });

  it("P17 keeps a run on one side of a long table when one side fits, and crosses the end only when none does", () => {
    const long = table("t", { kind: "long", capacity: 6, seatsA: 3 });
    expect(bestRun(long, chartOf([long], sitting("t", [0, 1])), 2)).toEqual({
      seats: [3, 4],
      together: true,
    });
    const short = table("t", { kind: "long", capacity: 4, seatsA: 2 });
    expect(bestRun(short, chartOf([short], sitting("t", [0, 3])), 2)).toEqual({
      seats: [1, 2],
      together: true,
    });
  });

  it("P18 never answers apart while a run together exists, and answers apart only when none does", () => {
    const t = table("t", { capacity: 8 });
    expect(bestRun(t, chartOf([t], sitting("t", [1, 4])), 3)).toEqual({
      seats: [5, 6, 7],
      together: true,
    });
    const gaps = table("t");
    expect(bestRun(gaps, chartOf([gaps], sitting("t", [1, 3, 5])), 2)).toEqual({
      seats: [0, 2],
      together: false,
    });
    const top = table("t", { kind: "top", capacity: 4 });
    expect(bestRun(top, chartOf([top], sitting("t", [1, 2])), 2)).toEqual({
      seats: [0, 3],
      together: false,
    });
  });

  it("P19 never counts a chair someone holds, a withdrawn guest's included", () => {
    const t = table("t", { capacity: 4 });
    const guests = [
      ...sitting("t", [0, 1]),
      guest("w", { tableId: "t", seat: 2, withdrawn: true }),
    ];
    expect(bestRun(t, chartOf([t], guests), 2)).toBeNull();
  });

  it("P24 counts a guest at the table with no chair against its capacity", () => {
    const t = table("t", { capacity: 4 });
    const chart = chartOf([t], sitting("t", [0, null, null]));
    expect(bestRun(t, chart, 2)).toBeNull();
    expect(bestRun(t, chart, 1)).toEqual({ seats: [1], together: true });
  });
});

describe("rankTables", () => {
  const h = { householdId: "fam_c" };
  const party = [guest("cy", h), guest("di", h)];

  it("P20 P22 ranks together first, then a household member there, then the tightest fit, then the order", () => {
    const tables = [
      table("ta", { capacity: 4, sortOrder: 3 }),
      table("tb", { capacity: 8, sortOrder: 4 }),
      table("tc", { capacity: 6, sortOrder: 0 }),
      table("td", { capacity: 2, sortOrder: 5 }),
      table("te", { capacity: 4, sortOrder: 1 }),
    ];
    const chart = chartOf(tables, [
      ...party,
      guest("fa", { ...h, tableId: "tb", seat: 0 }),
      ...sitting("tb", [1], "y"),
      ...sitting("tc", [1, 3, 5]),
    ]);
    const ranked = rankTables(chart, "fam_c");
    expect(ranked.map((s) => s.table.id)).toEqual(["tb", "td", "te", "ta", "tc"]);
    expect(ranked.map((s) => s.together)).toEqual([true, true, true, true, false]);
    expect(ranked.every((s) => s.seats.length === 2)).toBe(true);
  });

  it("P21 leaves out a table with fewer free chairs than the party", () => {
    const tables = [table("small", { capacity: 1 }), table("full", { capacity: 4 }), table("ok")];
    const chart = chartOf(tables, [...party, ...sitting("full", [0, 1, 2])]);
    expect(rankTables(chart, "fam_c").map((s) => s.table.id)).toEqual(["ok"]);
  });

  it("says a run together fits the party, and one apart how many chairs are free", () => {
    expect(fitsWords({ seats: [0, 1], together: true })).toBe("fits 2");
    expect(fitsWords({ seats: [0, 2], together: false })).toBe("2 free, apart");
  });
});

describe("asideOffer", () => {
  const households = [{ id: "fam_c", name: "Charlie" }];
  const c = { householdId: "fam_c", lastName: "Charlie" };

  it("P30 counts only household members with no seat who are not declined or withdrawn", () => {
    const t = table("t");
    const chart = chartOf(
      [t],
      [
        guest("Cy", { ...c, tableId: "t", seat: 1 }),
        guest("Bo", { ...c, rsvp: "declined" }),
        guest("Ed", { ...c, withdrawn: true }),
        guest("Fa", { ...c, tableId: "t", seat: 4 }),
        guest("Di", c),
      ],
      households,
    );
    expect(asideOffer(chart, "Cy")?.moves).toEqual([
      { guestId: "Di", tableId: "t", seat: 2, was: { tableId: null, seat: null } },
    ]);
  });

  it("P31 offers nothing when nobody of the household is left, or the guest has no household or chair", () => {
    const t = table("t");
    const chart = chartOf(
      [t],
      [
        guest("Ada", { householdId: "fam_a", tableId: "t", seat: 2 }),
        guest("Bo", { householdId: "fam_a", rsvp: "declined" }),
        guest("Lone", { tableId: "t", seat: 3 }),
        guest("Cy", { ...c, tableId: "t", seat: null }),
        guest("Di", c),
      ],
      households,
    );
    expect(asideOffer(chart, "Ada")).toBeNull();
    expect(asideOffer(chart, "Lone")).toBeNull();
    expect(asideOffer(chart, "Cy")).toBeNull();
  });

  it("P32 takes the next free chairs clockwise from the guest's, skipping held ones and wrapping", () => {
    const t = table("t", { capacity: 4 });
    const chart = chartOf(
      [t],
      [
        guest("Cy", { ...c, tableId: "t", seat: 2 }),
        guest("Ka", { tableId: "t", seat: 3 }),
        guest("Di", c),
        guest("Ed", c),
      ],
      households,
    );
    expect(asideOffer(chart, "Cy")?.moves.map((m) => [m.guestId, m.seat])).toEqual([
      ["Di", 0],
      ["Ed", 1],
    ]);
  });

  it("P33 offers as many as fit, and says how many of how many", () => {
    const t = table("t", { capacity: 3 });
    const chart = chartOf(
      [t],
      [
        guest("Cy", { ...c, tableId: "t", seat: 0 }),
        guest("Ka", { tableId: "t", seat: 1 }),
        guest("Di", c),
        guest("Ed", c),
      ],
      households,
    );
    const offer = asideOffer(chart, "Cy");
    expect(offer?.moves.map((m) => [m.guestId, m.seat])).toEqual([["Di", 2]]);
    expect(offer?.words).toBe("Seat 1 of 2 more beside Cy");
  });

  it("P34 names one guest, counts several by household, and asks the same as a question", () => {
    const t = table("t");
    const one = chartOf(
      [t],
      [guest("Cy", { ...c, tableId: "t", seat: 1 }), guest("Di", c)],
      households,
    );
    expect(asideOffer(one, "Cy")).toMatchObject({
      words: "Seat Di beside Cy",
      question: "Seat Di beside Cy?",
    });
    const two = chartOf(
      [t],
      [guest("Cy", { ...c, tableId: "t", seat: 1 }), guest("Di", c), guest("Ed", c)],
      households,
    );
    expect(asideOffer(two, "Cy")?.words).toBe("Seat 2 more of the Charlie household beside Cy");
  });
});

describe("chair zones", () => {
  const rect = (left: number, top: number, size: number) =>
    ({ left, top, right: left + size, bottom: top + size, width: size, height: size }) as DOMRect;
  const node = {} as Element;
  const zones = [
    { id: "t1", node, rect: rect(0, 0, 100) },
    { id: chairZoneId("t1", 2), node, rect: rect(10, 10, 20) },
  ];
  const chip = { id: "g", node };

  it("S27 lets a chair win over the table it sits on, wherever it was registered", () => {
    expect(chairsFirst(chip, zones, { x: 15, y: 15 })?.id).toBe("chair:t1:2");
    expect(chairsFirst(chip, zones.toReversed(), { x: 15, y: 15 })?.id).toBe("chair:t1:2");
    expect(chairsFirst(chip, zones, { x: 80, y: 80 })?.id).toBe("t1");
    expect(chairsFirst(chip, zones, { x: 300, y: 300 })).toBeNull();
  });

  it("reads a chair zone's table and chair back, and nothing from a table zone", () => {
    expect(readChairZone(chairZoneId("stb_9", 4))).toEqual({ tableId: "stb_9", seat: 4 });
    expect(readChairZone("stb_9")).toBeNull();
  });
});
