import { describe, expect, it } from "bun:test";

import { events, families, guestEvents, guests, rsvps } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { asc, eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, type TestDb } from "../../src/db/setup";
import type { DesiredFamily, ImportPlan } from "../../src/schemas/import";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { insertWedding } from "../test-helpers/wedding";

const W = "wed_mark";
const OTHER = "wed_other";
const now = Temporal.Now.instant();

function seedWedding(
  db: TestDb,
  weddingId: string,
  households: Readonly<Record<string, readonly string[]>>,
): void {
  insertWedding(db, {
    id: weddingId,
    slug: weddingId,
    displayName: weddingId,
    tier: "crimson",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_owner"],
  });
  db.insert(events)
    .values({
      id: `evt_${weddingId}`,
      weddingId,
      slug: "ceremony",
      name: "Ceremony",
      startAt: "2027-01-01T10:00",
      endAt: "2027-01-01T11:00",
      timezone: "UTC",
      sortOrder: 0,
    })
    .run();
  for (const [name, people] of Object.entries(households)) {
    db.insert(families)
      .values({
        id: `fam_${name}`,
        weddingId,
        publicId: `CODE-${name}`,
        familyName: name,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    people.forEach((id, sortOrder) => {
      db.insert(guests)
        .values({
          id,
          familyId: `fam_${name}`,
          firstName: id.slice(2),
          lastName: name,
          sortOrder,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(guestEvents)
        .values({ guestId: id, eventId: `evt_${weddingId}` })
        .run();
    });
  }
}

function signedInReply(db: TestDb, guestId: string, sender: string, weddingId = W): void {
  insertGuestAccountLink(db, {
    guestId: sender,
    osnAccountId: `acc_${sender}`,
    osnProfileId: `usr_${sender}`,
  });
  db.insert(rsvps)
    .values({
      id: `rsvp_${guestId}`,
      guestId,
      eventId: `evt_${weddingId}`,
      status: "attending",
      submittedByGuestId: sender,
      submittedViaLink: true,
      createdAt: now,
    })
    .run();
}

const marks = (db: TestDb) =>
  db
    .select({
      guest: rsvps.guestId,
      sender: rsvps.submittedByGuestId,
      mark: rsvps.submittedViaLink,
    })
    .from(rsvps)
    .orderBy(asc(rsvps.guestId))
    .all();

async function save(
  db: TestDb,
  change: {
    drop?: readonly string[];
    dropHouseholds?: readonly string[];
    move?: Readonly<Record<string, string>>;
  },
): Promise<ImportPlan> {
  const rows = db.select().from(guests).orderBy(asc(guests.sortOrder), asc(guests.id)).all();
  const desired: DesiredFamily[] = db
    .select()
    .from(families)
    .where(eq(families.weddingId, W))
    .all()
    .filter((f) => change.dropHouseholds?.includes(f.id) !== true)
    .map((f) => ({
      id: f.id,
      familyName: f.familyName,
      settled: true,
      guests: rows
        .filter((g) => (change.move?.[g.id] ?? g.familyId) === f.id)
        .filter((g) => change.drop?.includes(g.id) !== true)
        .map((g) =>
          Object.assign(
            {
              id: g.id,
              firstName: g.firstName,
              lastName: g.lastName,
              nickname: g.nickname,
              eventNames: [],
              eventIds: [`evt_${W}`],
              sortOrder: g.sortOrder,
            },
            change.move?.[g.id] === undefined ? {} : { moved: true },
          ),
        ),
    }));
  return Effect.runPromise(
    Effect.gen(function* () {
      const plan = yield* diffAgainstDb([], desired, W, { scope: "guests" });
      yield* applyImport("chg_mark", plan, W);
      return plan;
    }).pipe(Effect.provideService(DbService, db)),
  );
}

describe("a guest-list save that removes a guest who sent a reply", () => {
  it("clears the signed-in mark on another member's reply, and no other sender's", async () => {
    const db = createDb(":memory:");
    seedWedding(db, W, { Smith: ["g_Ana", "g_Ben", "g_Cy"] });
    signedInReply(db, "g_Ben", "g_Ana");
    signedInReply(db, "g_Cy", "g_Cy");

    await save(db, { drop: ["g_Ana"] });

    expect(marks(db)).toEqual([
      { guest: "g_Ben", sender: null, mark: false },
      { guest: "g_Cy", sender: "g_Cy", mark: true },
    ]);
  });

  it("clears it when the sender's household goes in the same save", async () => {
    const db = createDb(":memory:");
    seedWedding(db, W, { Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
    signedInReply(db, "g_Ben", "g_Ana");

    const plan = await save(db, {
      dropHouseholds: ["fam_Smith"],
      move: { g_Ben: "fam_Lee" },
    });

    expect(plan.familyRemoves.map((f) => f.id)).toEqual(["fam_Smith"]);
    expect(marks(db)).toEqual([{ guest: "g_Ben", sender: null, mark: false }]);
  });

  it("clears it on a reply for a member who moves household in the same save", async () => {
    const db = createDb(":memory:");
    seedWedding(db, W, { Smith: ["g_Ana", "g_Ben", "g_Di"], Lee: ["g_Cy"] });
    signedInReply(db, "g_Ben", "g_Ana");

    await save(db, { drop: ["g_Ana"], move: { g_Ben: "fam_Lee" } });

    expect(db.select().from(guests).where(eq(guests.id, "g_Ben")).get()?.familyId).toBe("fam_Lee");
    expect(marks(db)).toEqual([{ guest: "g_Ben", sender: null, mark: false }]);
  });

  it("clears nothing in another wedding the plan names a guest of", async () => {
    const db = createDb(":memory:");
    seedWedding(db, W, { Smith: ["g_Ana"] });
    seedWedding(db, OTHER, { Jones: ["g_Eve", "g_Fay"] });
    signedInReply(db, "g_Fay", "g_Eve", OTHER);
    const plan: ImportPlan = {
      eventCreates: [],
      eventUpdates: [],
      eventRemoves: [],
      familyCreates: [],
      familyUpdates: [],
      familyRemoves: [],
      guestCreates: [],
      guestUpdates: [],
      guestRemoves: [{ id: "g_Eve", firstName: "Eve" }],
      eventLinkCreates: [],
      eventLinkRemoves: [],
      warnings: [],
    };

    await Effect.runPromise(
      applyImport("chg_scope", plan, W).pipe(Effect.provideService(DbService, db)),
    );

    expect(marks(db)).toEqual([{ guest: "g_Fay", sender: "g_Eve", mark: true }]);
  });
});
