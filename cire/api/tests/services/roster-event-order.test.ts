import { describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, families, guestEvents, guests } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { claimService } from "../../src/services/claim";

const W = BOOTSTRAP_WEDDING_ID;
const now = Temporal.Instant.from("2026-08-01T00:00:00Z");

const EVENTS = [
  ["a-undated", "to be decided", 0],
  ["b-late", "2026-09-20T18:00:00+10:00", 0],
  ["c-second", "2026-09-18T16:00:00+10:00", 2],
  ["d-first", "2026-09-18T16:00:00-07:00", 1],
  ["e-morning", "2026-09-18T09:00:00", 9],
] as const;
const IN_DATE_ORDER = ["e-morning", "d-first", "c-second", "b-late", "a-undated"];

describe("the organiser's guest list", () => {
  it("names each guest's events in the order the schedule lists them", async () => {
    const db = createDb(":memory:");
    seedBootstrapWedding(db);
    db.insert(families)
      .values({
        id: "fam",
        weddingId: W,
        familyName: "Testfamily",
        publicId: "TESTONE-IVY-AA11",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    for (const [sortOrder, id] of ["every", "some", "none"].entries()) {
      db.insert(guests)
        .values({
          id,
          familyId: "fam",
          firstName: id,
          lastName: "Testfamily",
          sortOrder,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    db.insert(families)
      .values({
        id: "hosts",
        weddingId: W,
        familyName: "Preview",
        publicId: "TESTTWO-IVY-AA22",
        kind: "host",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guests)
      .values({
        id: "preview",
        familyId: "hosts",
        firstName: "Preview",
        lastName: "Guest",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    for (const [id, startAt, sortOrder] of EVENTS) {
      db.insert(events)
        .values({
          id,
          weddingId: W,
          slug: id,
          name: id,
          startAt,
          endAt: "",
          timezone: "Australia/Sydney",
          sortOrder,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(guestEvents).values({ guestId: "every", eventId: id }).run();
    }
    for (const eventId of ["b-late", "e-morning"]) {
      db.insert(guestEvents).values({ guestId: "some", eventId }).run();
    }

    const [roster, schedule] = await Effect.runPromise(
      Effect.all([claimService.getAllGuests(W), claimService.listEvents(W, "wedding")]).pipe(
        Effect.provideService(DbService, db),
      ),
    );
    expect(schedule.map(({ id }) => id)).toEqual(IN_DATE_ORDER);
    expect(Object.fromEntries(roster.map((guest) => [guest.guestId, guest.events]))).toEqual({
      every: IN_DATE_ORDER,
      some: ["e-morning", "b-late"],
      none: [],
    });
  });
});
