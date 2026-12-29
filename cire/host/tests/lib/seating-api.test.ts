import { describe, expect, it, vi } from "vitest";

import {
  byChair,
  chairLabel,
  lowerQuestion,
  nameList,
  refusalMessage,
  unseatedMessage,
  readChart,
  type SeatingChartWire,
  type SeatingGuest,
  SeatingRequestError,
  seatingApi,
} from "../../src/lib/seating-api";

const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const guest = (id: string, over: Partial<SeatingGuest> = {}): SeatingGuest => ({
  id,
  firstName: id,
  lastName: "Alpha",
  rsvp: "attending",
  withdrawn: false,
  tableId: "t1",
  seat: null,
  householdId: null,
  ...over,
});

const OLD_CHART: SeatingChartWire = {
  event: { id: "e1", name: "Reception" },
  plans: [{ id: "p1", name: "Plan 1", selected: true }],
  planId: "p1",
  tables: [{ id: "t1", name: "Table 1", capacity: 8, sortOrder: 0 }],
  guests: [
    {
      id: "g1",
      firstName: "Ada",
      lastName: "Alpha",
      rsvp: "attending",
      withdrawn: false,
      tableId: "t1",
    },
  ],
};

describe("readChart", () => {
  it("reads a chart from an API before chairs as round tables not placed, in a 3:2 room, with no chair or feature", () => {
    expect(readChart(OLD_CHART)).toEqual({
      ...OLD_CHART,
      plans: [
        {
          id: "p1",
          name: "Plan 1",
          selected: true,
          room: { ratio: "3:2", widthCm: null, lengthCm: null },
        },
      ],
      tables: [
        {
          id: "t1",
          name: "Table 1",
          capacity: 8,
          sortOrder: 0,
          kind: "round",
          xCm: null,
          yCm: null,
          rotation: 0,
          seatsA: null,
        },
      ],
      guests: [{ ...OLD_CHART.guests[0], seat: null, householdId: null }],
      features: [],
      households: [],
    });
  });

  it("keeps what an API with chairs sends", () => {
    const room = { ratio: "16:9", widthCm: 1600, lengthCm: 900 };
    const table = {
      id: "t1",
      name: "Top",
      capacity: 9,
      sortOrder: 0,
      kind: "long" as const,
      xCm: 400,
      yCm: 200,
      rotation: 90,
      seatsA: 4,
    };
    const feature = {
      id: "f1",
      kind: "dance" as const,
      name: "Dance floor",
      xCm: 800,
      yCm: 450,
      rotation: 0,
      widthCm: 500,
      lengthCm: 500,
    };
    const chart = readChart({
      ...OLD_CHART,
      plans: [{ id: "p1", name: "Plan 1", selected: true, room }],
      tables: [table],
      guests: [{ ...OLD_CHART.guests[0]!, seat: 3 }],
      features: [feature],
    });
    expect(chart.plans[0]!.room).toEqual(room);
    expect(chart.tables).toEqual([table]);
    expect(chart.guests[0]!.seat).toBe(3);
    expect(chart.features).toEqual([feature]);
  });
});

describe("seatingApi chairs", () => {
  it("seats with the table alone, and reads the chair or its absence from the answer", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ guestId: "g1", tableId: "t1", seat: 2 }))
      .mockResolvedValueOnce(jsonRes({ guestId: "g1", tableId: "t1" }));
    const where = { eventId: "e1", planId: "p1" };
    expect(await seatingApi.seat(authFetch, "w1", where, "g1", "t1")).toEqual({
      guestId: "g1",
      tableId: "t1",
      seat: 2,
    });
    expect(await seatingApi.seat(authFetch, "w1", where, "g1", "t1")).toEqual({
      guestId: "g1",
      tableId: "t1",
      seat: null,
    });
    expect(JSON.parse(authFetch.mock.calls[0]![1].body)).toEqual({ tableId: "t1" });
  });

  it("sends the guests to unseat, and reads a table answer with or without chairs", async () => {
    const table = { id: "t1", name: "Table 1", capacity: 2, sortOrder: 0 };
    const authFetch = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRes({ table, seats: [{ guestId: "g1", seat: 0 }], unseated: ["g2"] }),
      )
      .mockResolvedValueOnce(jsonRes({ table }));
    const moved = await seatingApi.updateTable(authFetch, "w1", "t1", {
      capacity: 2,
      unseat: ["g2"],
    });
    expect(moved.seats).toEqual([{ guestId: "g1", seat: 0 }]);
    expect(moved.unseated).toEqual(["g2"]);
    expect(moved.table.kind).toBe("round");
    expect(JSON.parse(authFetch.mock.calls[0]![1].body)).toEqual({ capacity: 2, unseat: ["g2"] });
    const renamed = await seatingApi.updateTable(authFetch, "w1", "t1", { name: "Table 1" });
    expect(renamed).toEqual({
      table: readChart({ ...OLD_CHART, tables: [table] }).tables[0],
      seats: null,
      unseated: [],
    });
  });

  it("gives a plan from an API before chairs the default room", async () => {
    const plan = { id: "p2", name: "Plan 2", selected: false };
    const authFetch = vi.fn().mockImplementation(async () => jsonRes({ plan }));
    const room = { ratio: "3:2", widthCm: null, lengthCm: null };
    expect(
      (await seatingApi.createPlan(authFetch, "w1", "e1", { name: "Plan 2" })).plan.room,
    ).toEqual(room);
    expect((await seatingApi.renamePlan(authFetch, "w1", "p2", "Plan 2")).plan.room).toEqual(room);
  });

  it("carries who a lower capacity would unseat, keeping only ids, and nothing from an API that names none", async () => {
    const refusal = (body: unknown): Promise<SeatingRequestError> =>
      seatingApi
        .updateTable(vi.fn().mockResolvedValue(jsonRes(body, 409)), "w1", "t1", { capacity: 1 })
        .then(
          () => {
            throw new Error("not refused");
          },
          (err: unknown) => err as SeatingRequestError,
        );
    const named = await refusal({ error: "capacity_below_seated", wouldUnseat: ["g2", 7, "g3"] });
    expect([named.status, named.code, named.wouldUnseat]).toEqual([
      409,
      "capacity_below_seated",
      ["g2", "g3"],
    ]);
    const old = await refusal({ error: "capacity_below_seated" });
    expect([old.code, old.wouldUnseat]).toEqual(["capacity_below_seated", null]);
    const bare = await refusal({ error: 5, wouldUnseat: "g2" });
    expect([bare.code, bare.wouldUnseat]).toEqual([null, null]);
    const empty = await refusal(null);
    expect([empty.code, empty.wouldUnseat]).toEqual([null, null]);
  });
});

describe("chairs as the portal words them", () => {
  it("lists one, two and three names as a sentence does", () => {
    expect(nameList(["Ada"])).toBe("Ada");
    expect(nameList(["Ada", "Bo"])).toBe("Ada and Bo");
    expect(nameList(["Ada", "Bo", "Cy"])).toBe("Ada, Bo and Cy");
  });

  it("names six guests in full and, past six, five and how many more", () => {
    const names = ["A", "B", "C", "D", "E", "F", "G"];
    expect(nameList(names.slice(0, 6))).toBe("A, B, C, D, E and F");
    expect(nameList(names)).toBe("A, B, C, D, E and 2 others");
  });

  it("asks about guests going back and withdrawn guests leaving in their own sentences", () => {
    const going = [guest("Ada"), guest("Bo"), guest("Gwen", { withdrawn: true })];
    expect(lowerQuestion("Table 1", 2, going)).toBe(
      "Lower Table 1 to 2? Ada Alpha and Bo Alpha go back to Not seated. Gwen Alpha will no longer be seated: invite withdrawn.",
    );
    expect(lowerQuestion("Table 1", 1, [guest("Ada")])).toBe(
      "Lower Table 1 to 1? Ada Alpha goes back to Not seated.",
    );
    const long = "a".repeat(200);
    expect(
      lowerQuestion(`Top\ntable ${long}`, 1, [
        guest(`Ada\u202E ${long}`),
        guest(`Bo\n${long}`, { withdrawn: true }),
      ]),
    ).toBe(
      `Lower Top table ${"a".repeat(69)}… to 1? Ada ${"a".repeat(75)}… goes back to Not seated. Bo ${"a".repeat(76)}… will no longer be seated: invite withdrawn.`,
    );
    expect(unseatedMessage([guest(long)])).toBe(`${long} Alpha went back to Not seated.`);
    expect(unseatedMessage([...going, guest("Hal", { withdrawn: true })])).toBe(
      "Ada Alpha and Bo Alpha went back to Not seated. Gwen Alpha and Hal Alpha are no longer seated: invites withdrawn.",
    );
  });

  it("labels a chair from 1, and nothing for a guest with no chair or no table", () => {
    expect(chairLabel(guest("a", { seat: 2 }))).toBe("Seat 3");
    expect(chairLabel(guest("a", { seat: 0 }))).toBe("Seat 1");
    expect(chairLabel(guest("a"))).toBeNull();
    expect(chairLabel(guest("a", { tableId: null, seat: 0 }))).toBeNull();
  });

  it("orders guests by chair, those with none last in the order given", () => {
    const order = byChair([
      guest("n1"),
      guest("c2", { seat: 2 }),
      guest("c0", { seat: 0 }),
      guest("n2"),
      guest("c1", { seat: 1 }),
    ]).map((g) => g.id);
    expect(order).toEqual(["c0", "c1", "c2", "n1", "n2"]);
  });
});

describe("the owner's words for the daily limit", () => {
  it("says the wedding made as many seating changes as it can today", () => {
    expect(refusalMessage("layout_budget", "Ada Alpha", "Table 1")).toBe(
      "This wedding has made as many seating changes as it can today, so that one was not saved. Try again tomorrow.",
    );
  });
});
