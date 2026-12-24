import { describe, expect, it, vi } from "vitest";

import { readChart, type SeatingChartWire, seatingApi } from "../../src/lib/seating-api";

const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const sent = (authFetch: ReturnType<typeof vi.fn>, call = 0) => {
  const [url, init] = authFetch.mock.calls[call] as [string, RequestInit];
  return {
    path: url.slice(url.indexOf("/api/")),
    method: init.method,
    body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
  };
};

describe("the seat writes on the wire", () => {
  it("P42 reads a chart from an API before households as no households, each guest in none", () => {
    const wire: SeatingChartWire = {
      event: { id: "e1", name: "Reception" },
      planId: "p1",
      plans: [{ id: "p1", name: "Plan 1", selected: true }],
      tables: [],
      guests: [
        {
          id: "g1",
          firstName: "Ada",
          lastName: "Alpha",
          rsvp: null,
          withdrawn: false,
          tableId: null,
        },
      ],
    };
    const chart = readChart(wire);
    expect(chart.households).toEqual([]);
    expect(chart.guests[0]!.householdId).toBeNull();
    expect(
      readChart({
        ...wire,
        households: [{ id: "f1", name: "Alpha" }],
        guests: [{ ...wire.guests[0]!, householdId: "f1" }],
      }).guests[0]!.householdId,
    ).toBe("f1");
  });

  it("P43 names the chair a single seat asks for, and only when it asks for one", async () => {
    const authFetch = vi.fn(async () => jsonRes({ guestId: "g1", tableId: "t1", seat: 2 }));
    const where = { eventId: "e1", planId: "p1" };
    await seatingApi.seat(authFetch, "w1", where, "g1", "t1", 2);
    await seatingApi.seat(authFetch, "w1", where, "g1", "t1");
    expect(sent(authFetch, 0).body).toEqual({ tableId: "t1", seat: 2 });
    expect(sent(authFetch, 1).body).toEqual({ tableId: "t1" });
  });

  it("P44 sends several seats in one PUT to the plan, and reads each guest's place back", async () => {
    const answer = { seats: [{ guestId: "g1", tableId: "t1", seat: 0 }] };
    const authFetch = vi.fn(async () => jsonRes(answer));
    const moves = [{ guestId: "g1", tableId: "t1", seat: 0, was: { tableId: null, seat: null } }];
    expect(await seatingApi.seatMany(authFetch, "w1", "p1", moves)).toEqual(answer.seats);
    expect(sent(authFetch)).toEqual({
      path: "/api/organiser/weddings/w1/seating/plans/p1/seats",
      method: "PUT",
      body: { seats: moves },
    });
  });

  it("P45 puts a table back with its guests, and reads an answer that names nobody as an old API's", async () => {
    const table = { id: "t2", name: "Table 4", capacity: 8, sortOrder: 3 };
    const authFetch = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ table, notReseated: ["g2"] }))
      .mockResolvedValueOnce(jsonRes({ table }));
    const spec = {
      name: "Table 4",
      capacity: 8,
      kind: "long" as const,
      xCm: 400,
      yCm: 300,
      rotation: 90,
      seatsA: 5,
      sortOrder: 3,
    };
    const seats = [
      { guestId: "g1", seat: 0 },
      { guestId: "g2", seat: null },
    ];
    expect(await seatingApi.restoreTable(authFetch, "w1", "p1", spec, seats)).toMatchObject({
      table: { id: "t2" },
      notReseated: ["g2"],
    });
    expect(sent(authFetch)).toEqual({
      path: "/api/organiser/weddings/w1/seating/plans/p1/tables",
      method: "POST",
      body: { ...spec, seats },
    });
    expect(
      (await seatingApi.restoreTable(authFetch, "w1", "p1", { ...spec, xCm: null, yCm: null }, []))
        .notReseated,
    ).toBeNull();
    expect(sent(authFetch, 1).body).not.toHaveProperty("xCm");
  });

  it("P46 names who sits at a table it deletes in the body, never with ifEmpty", async () => {
    const authFetch = vi.fn(async () => jsonRes({ ok: true }));
    await seatingApi.deleteTable(authFetch, "w1", "t1", { expect: [{ guestId: "g1", seat: 2 }] });
    await seatingApi.deleteTable(authFetch, "w1", "t1", { ifEmpty: true });
    expect(sent(authFetch, 0)).toEqual({
      path: "/api/organiser/weddings/w1/seating/tables/t1?expect=1",
      method: "DELETE",
      body: { expect: [{ guestId: "g1", seat: 2 }] },
    });
    expect(sent(authFetch, 1)).toEqual({
      path: "/api/organiser/weddings/w1/seating/tables/t1?ifEmpty=1",
      method: "DELETE",
      body: undefined,
    });
  });

  it("P47 leaves out the place of a table added before it has one", async () => {
    const authFetch = vi.fn(async () =>
      jsonRes({ table: { id: "t1", name: "Table 1", capacity: 8, sortOrder: 0 } }),
    );
    await seatingApi.createTable(
      authFetch,
      "w1",
      { eventId: "e1", planId: "p1" },
      { name: "Table 1", capacity: 8, kind: "round", xCm: null, yCm: null, rotation: 0 },
    );
    expect(sent(authFetch).body).toEqual({
      name: "Table 1",
      capacity: 8,
      kind: "round",
      rotation: 0,
    });
  });
});
