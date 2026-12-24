import { beforeAll, describe, expect, it } from "bun:test";

import { MAX_TABLE_CAPACITY } from "../../src/schemas/seating";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { errorOf, seatingApp, tablePath } from "../test-helpers/seating-app";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const seated = () => {
  const s = seatingApp(auth);
  s.table("stb_one", 4);
  s.sit("g_ada", "stb_one", 0);
  s.sit("g_bo", "stb_one", 1);
  return s;
};

const failingBody = () =>
  new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new Error("connection lost"));
    },
  });

describe("seating — a table delete that names who sits there fails closed", () => {
  it("refuses a delete flagged expect=1 whose body names nobody, and writes nothing", async () => {
    const s = seated();
    const before = { seats: s.seatRows(), tables: s.tableIds(), spent: s.spent() };
    for (const body of [undefined, "", "   "]) {
      const res = await s.send("DELETE", `${tablePath("stb_one")}?expect=1`, { body });
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    expect({ seats: s.seatRows(), tables: s.tableIds(), spent: s.spent() }).toEqual(before);
  });

  it("refuses a delete whose body cannot be read, and writes nothing", async () => {
    const s = seated();
    const before = { seats: s.seatRows(), tables: s.tableIds() };
    for (const query of ["", "?expect=1"]) {
      const res = await s.send("DELETE", `${tablePath("stb_one")}${query}`, {
        body: failingBody(),
        duplex: "half",
      } as RequestInit);
      expect({ query, status: res.status }).toEqual({ query, status: 400 });
    }
    expect({ seats: s.seatRows(), tables: s.tableIds() }).toEqual(before);
  });

  it("deletes with expect=1 while the body names exactly who sits there", async () => {
    const s = seated();
    const stale = await s.json("DELETE", `${tablePath("stb_one")}?expect=1`, {
      expect: [{ guestId: "g_ada", seat: 0 }],
    });
    expect(stale.status).toBe(409);
    expect(await errorOf(stale)).toBe("seating_changed");
    const res = await s.json("DELETE", `${tablePath("stb_one")}?expect=1`, {
      expect: [
        { guestId: "g_ada", seat: 0 },
        { guestId: "g_bo", seat: 1 },
      ],
    });
    expect(res.status).toBe(200);
    expect(s.tableIds()).toEqual([]);
    expect(s.seatRows()).toEqual([]);
  });

  it("refuses expect=1 beside ifEmpty=1", async () => {
    const s = seated();
    const res = await s.json("DELETE", `${tablePath("stb_one")}?expect=1&ifEmpty=1`, {
      expect: [],
    });
    expect(res.status).toBe(400);
    expect(s.tableIds()).toEqual(["stb_one"]);
  });

  it("still cascades a delete that sends no body and no flag, as an old client does", async () => {
    const s = seated();
    const res = await s.send("DELETE", tablePath("stb_one"));
    expect(res.status).toBe(200);
    expect(s.tableIds()).toEqual([]);
    expect(s.seatRows()).toEqual([]);
  });
});

describe("seating — a named delete's list is bounded", () => {
  const names = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ guestId: `g_named_${i}`, seat: null }));

  it("takes a list of the most guests a table holds, and refuses one more before the charge", async () => {
    const s = seated();
    const spent = s.spent();
    const over = await s.json("DELETE", tablePath("stb_one"), {
      expect: names(MAX_TABLE_CAPACITY + 1),
    });
    expect(over.status).toBe(400);
    expect(s.spent()).toBe(spent);
    const most = await s.json("DELETE", tablePath("stb_one"), {
      expect: names(MAX_TABLE_CAPACITY),
    });
    expect(most.status).toBe(409);
    expect(await errorOf(most)).toBe("seating_changed");
    expect(s.tableIds()).toEqual(["stb_one"]);
  });
});
