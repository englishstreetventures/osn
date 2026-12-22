import { beforeAll, describe, expect, it } from "bun:test";

import { seatingAssignments } from "@cire/db";
import { and, eq } from "drizzle-orm";

import { captureSpans } from "../test-helpers/capture-spans";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { errorOf, PLAN, planPath, seatingApp, tablePath } from "../test-helpers/seating-app";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

type At = readonly [string | null, number | null];
const shift = (guestId: string, to: At, was: At) => ({
  guestId,
  tableId: to[0],
  seat: to[1],
  was: { tableId: was[0], seat: was[1] },
});

describe("seating — a stale seats batch names the change, not its symptom", () => {
  it("answers seating_changed when a guest it moves is no longer where it read them, though the move would also overfill a table", async () => {
    const s = seatingApp(auth);
    s.table("stb_t", 1);
    s.table("stb_u", 2);
    s.sit("g_ada", "stb_t", 0);
    s.sit("g_cy", "stb_u", 0);
    s.db
      .update(seatingAssignments)
      .set({ tableId: "stb_u", seat: 1 })
      .where(and(eq(seatingAssignments.planId, PLAN), eq(seatingAssignments.guestId, "g_ada")))
      .run();
    s.sit("g_bo", "stb_t", 0);
    const before = s.seatRows();
    const res = await s.json("PUT", `${planPath()}/seats`, {
      seats: [
        shift("g_ada", ["stb_u", 0], ["stb_t", 0]),
        shift("g_cy", ["stb_t", 0], ["stb_u", 0]),
      ],
    });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("seating_changed");
    expect(s.seatRows()).toEqual(before);
  });
});

describe("seating — a chair-count change clears earlier days once", () => {
  it("deletes earlier days' budget rows in its first batch only", async () => {
    const s = seatingApp(auth);
    s.table("stb_t", 4);
    s.sit("g_ada", "stb_t", 0);
    s.sit("g_bo", "stb_t", 3);
    const client = s.db.$client;
    const sent: string[] = [];
    const prepare = client.prepare.bind(client);
    const query = client.query.bind(client);
    client.prepare = ((text: string, ...rest: unknown[]) => {
      sent.push(text);
      return (prepare as (...args: unknown[]) => unknown)(text, ...rest);
    }) as typeof client.prepare;
    client.query = ((text: string) => {
      sent.push(text);
      return query(text);
    }) as typeof client.query;
    const res = await s.json("PATCH", tablePath("stb_t"), { capacity: 3, unseat: [] });
    client.prepare = prepare;
    client.query = query;
    expect(res.status).toBe(200);
    expect(s.seatRows()).toEqual(["g_ada@stb_t#0", "g_bo@stb_t#2"]);
    const clears = sent.filter((text) =>
      /^delete from "seating_layout_budget" where "seating_layout_budget"\."day" </i.test(text),
    );
    expect(clears).toHaveLength(1);
  });
});

describe("seating — a table put back traces as its own operation", () => {
  it("opens cire.seating.restoreTable, not createTable, with the count of its guests", async () => {
    const s = seatingApp(auth);
    const spans = await captureSpans(async () => {
      const res = await s.json("POST", `${planPath()}/tables`, {
        name: "Table 4",
        capacity: 4,
        seats: [{ guestId: "g_ada", seat: 0 }],
      });
      expect(res.status).toBe(200);
    });
    const names = spans.map((span) => span.name).filter((name) => name.includes("Table"));
    expect(names).toEqual(["cire.seating.restoreTable"]);
    expect(
      spans.find((span) => span.name === "cire.seating.restoreTable")?.attributes,
    ).toMatchObject({ seats: 1 });
  });
});
