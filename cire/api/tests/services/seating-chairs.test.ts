import { describe, expect, it } from "bun:test";

import { heldChairs, renumber, sideA } from "../../src/services/seating-chairs";

const round = (capacity: number) => ({ kind: "round", capacity, seatsA: null });
const long = (capacity: number, seatsA: number) => ({ kind: "long", capacity, seatsA });
const at = (...pairs: Array<[string, number | null]>) =>
  pairs.map(([guestId, seat]) => ({ guestId, seat }));

describe("sideA", () => {
  it("is the stored split of a long table, half rounded up when none is stored, never past the capacity", () => {
    expect(sideA("round", 8, 3)).toBeNull();
    expect(sideA("top", 8, null)).toBeNull();
    expect(sideA("long", 7, null)).toBe(4);
    expect(sideA("long", 8, null)).toBe(4);
    expect(sideA("long", 8, 2)).toBe(2);
    expect(sideA("long", 5, 9)).toBe(5);
  });
});

describe("heldChairs", () => {
  it("keeps a chair in range for its first holder only", () => {
    const held = heldChairs(
      at(["g1", 0], ["g2", 0], ["g3", -1], ["g4", 5], ["g5", null], ["g6", 2]),
      5,
    );
    expect([...held]).toEqual([
      ["g1", 0],
      ["g6", 2],
    ]);
  });
});

describe("renumber", () => {
  it("adds a round table's chairs at the end and moves no guest", () => {
    expect(renumber(round(3), at(["g1", 0], ["g2", 2]), 5)).toEqual({
      seatsA: null,
      seats: at(["g1", 0], ["g2", 2]) as Array<{ guestId: string; seat: number }>,
      unseated: [],
    });
  });

  it("takes a round table's free chairs from the top and closes the gap", () => {
    expect(renumber(round(5), at(["g1", 0], ["g2", 4]), 3)).toEqual({
      seatsA: null,
      seats: [
        { guestId: "g1", seat: 0 },
        { guestId: "g2", seat: 2 },
      ],
      unseated: [],
    });
  });

  it("unseats guests with no chair first, the last by id first, then the highest chairs", () => {
    const rows = at(["g1", 0], ["g2", 1], ["g3", 2], ["ga", null], ["gb", null]);
    expect(renumber(round(3), rows, 2).unseated).toEqual(["gb", "ga", "g3"]);
    expect(renumber(round(3), rows, 4).unseated).toEqual(["gb"]);
  });

  it("unseats every guest for a table with no chairs, the lowest chair last", () => {
    expect(renumber(round(2), at(["g1", 0], ["g2", 1]), 0)).toEqual({
      seatsA: null,
      seats: [],
      unseated: ["g2", "g1"],
    });
  });

  it("gives guests with no chair the lowest free chairs, in id order", () => {
    expect(renumber(round(4), at(["gb", null], ["g1", 0], ["ga", null]), 5).seats).toEqual([
      { guestId: "g1", seat: 0 },
      { guestId: "ga", seat: 1 },
      { guestId: "gb", seat: 2 },
    ]);
  });

  it("adds a long table's chairs to its shorter side, side A on a tie, at the end of that side", () => {
    expect(renumber(long(4, 2), at(["g1", 1], ["g2", 2]), 6)).toEqual({
      seatsA: 3,
      seats: [
        { guestId: "g1", seat: 1 },
        { guestId: "g2", seat: 3 },
      ],
      unseated: [],
    });
    expect(renumber(long(4, 3), at(["g1", 3]), 5)).toEqual({
      seatsA: 3,
      seats: [{ guestId: "g1", seat: 3 }],
      unseated: [],
    });
  });

  it("takes a long table's free chairs from its longer side, side B on a tie", () => {
    expect(renumber(long(6, 3), at(["g1", 0], ["g2", 5]), 5)).toEqual({
      seatsA: 3,
      seats: [
        { guestId: "g1", seat: 0 },
        { guestId: "g2", seat: 4 },
      ],
      unseated: [],
    });
    expect(renumber(long(6, 3), at(["g1", 0], ["g2", 5]), 4)).toEqual({
      seatsA: 2,
      seats: [
        { guestId: "g1", seat: 0 },
        { guestId: "g2", seat: 3 },
      ],
      unseated: [],
    });
    expect(renumber(long(5, 2), at(["g1", 0]), 4).seatsA).toBe(2);
  });

  it("takes the longer side's first chair when it is that side's only free one", () => {
    expect(renumber(long(4, 3), at(["g1", 1], ["g2", 2], ["g3", 3]), 3)).toEqual({
      seatsA: 2,
      seats: [
        { guestId: "g1", seat: 0 },
        { guestId: "g2", seat: 1 },
        { guestId: "g3", seat: 2 },
      ],
      unseated: [],
    });
  });

  it("takes from the other side when the longer side has no free chair", () => {
    expect(renumber(long(4, 3), at(["g1", 0], ["g2", 1], ["g3", 2]), 3)).toEqual({
      seatsA: 3,
      seats: [
        { guestId: "g1", seat: 0 },
        { guestId: "g2", seat: 1 },
        { guestId: "g3", seat: 2 },
      ],
      unseated: [],
    });
    expect(renumber(long(4, 1), at(["g1", 1], ["g2", 2], ["g3", 3]), 3)).toEqual({
      seatsA: 0,
      seats: [
        { guestId: "g1", seat: 0 },
        { guestId: "g2", seat: 1 },
        { guestId: "g3", seat: 2 },
      ],
      unseated: [],
    });
  });
});
