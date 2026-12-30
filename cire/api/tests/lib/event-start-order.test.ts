import { describe, expect, it } from "bun:test";

import { events } from "@cire/db";

import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { eventsByStart, startOrder } from "../../src/lib/event-order";
import { EXPECTED_ORDER, SHUFFLED_STARTS } from "../test-helpers/event-starts";

describe("one order for events, in SQL and in JS", () => {
  for (const [i, rows] of SHUFFLED_STARTS.entries()) {
    it(`eventsByStart gives every shape of start its place, shuffle ${i + 1}`, () => {
      const given = rows.map((row) => ({ ...row, sortOrder: row.sortOrder ?? 0 }));
      expect(eventsByStart(given).map((event) => event.id)).toEqual(EXPECTED_ORDER);
    });

    it(`startOrder gives the same list from the database, shuffle ${i + 1}`, () => {
      const db = createDb(":memory:");
      seedBootstrapWedding(db);
      db.insert(events)
        .values([...rows])
        .run();
      const read = db
        .select({ id: events.id })
        .from(events)
        .orderBy(...startOrder)
        .all();
      expect(read.map((event) => event.id)).toEqual(EXPECTED_ORDER);
    });
  }
});
