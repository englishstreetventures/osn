import { describe, it, expect } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, families, guests, guestEvents } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { Cause, Effect, Exit, Layer, Option } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import type { ParsedEvent, ParsedFamily } from "../../src/schemas/import";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { boundParameterCount, recordStatements } from "../test-helpers";

function freshDb(): { db: TestDb; layer: Layer.Layer<DbService> } {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  return { db, layer: Layer.succeed(DbService, db) };
}

const CEREMONY: ParsedEvent = {
  name: "Ceremony",
  startAt: "2026-11-14T15:00:00+11:00",
  endAt: "",
  timezone: "Australia/Sydney",
  address: null,
  dressCodeDescription: null,
  dressCodePalette: [],
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
};

function guest(firstName: string, lastName: string, id?: string) {
  return {
    ...(id ? { id } : {}),
    firstName,
    lastName,
    nickname: null,
    eventNames: ["Ceremony"],
  };
}

async function seedHousehold(
  layer: Layer.Layer<DbService>,
  db: TestDb,
  familyName: string,
  members: { firstName: string; lastName: string }[],
) {
  const desired: ParsedFamily[] = [
    { familyName, guests: members.map((m) => guest(m.firstName, m.lastName)) },
  ];
  await Effect.runPromise(
    Effect.gen(function* () {
      const plan = yield* diffAgainstDb([CEREMONY], desired, BOOTSTRAP_WEDDING_ID);
      yield* applyImport("seed", plan, BOOTSTRAP_WEDDING_ID);
    }).pipe(Effect.provide(layer)),
  );
  const family = db.select().from(families).all()[0]!;
  const rows = db.select().from(guests).all();
  return { family, rows };
}

describe("diffAgainstDb — a guest whose first name collides with a sibling's", () => {
  it("emits a removal for the shadowed duplicate, not for its twin", async () => {
    const { db, layer } = freshDb();
    const { family, rows } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Sam", lastName: "Sharma" },
      { firstName: "sam ", lastName: "Lee" },
    ]);
    expect(rows).toHaveLength(2);
    const shadowed = rows.find((r) => r.lastName === "Sharma")!;
    const kept = rows.find((r) => r.lastName === "Lee")!;

    const desired: ParsedFamily[] = [
      {
        id: family.id,
        publicId: family.publicId,
        familyName: "Sharma",
        guests: [guest(kept.firstName, kept.lastName, kept.id)],
      },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID, {
        removeManual: true,
        matchByName: false,
      }).pipe(Effect.provide(layer)),
    );

    expect(plan.guestRemoves.map((g) => g.id)).toEqual([shadowed.id]);
  });

  it("re-importing a duplicate-name roster is a no-op, and each twin keeps its own links", async () => {
    const { db, layer } = freshDb();
    const { family } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Sam", lastName: "Sharma" },
      { firstName: "sam", lastName: "Lee" },
    ]);

    expect(db.select().from(guestEvents).all()).toHaveLength(2);

    const desired: ParsedFamily[] = [
      {
        familyName: family.familyName,
        guests: [guest("Sam", "Sharma"), guest("sam", "Lee")],
      },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );

    expect(plan.guestRemoves).toHaveLength(0);
    expect(plan.guestCreates).toHaveLength(0);
    expect(plan.eventLinkCreates).toHaveLength(0);
    expect(plan.eventLinkRemoves).toHaveLength(0);
  });
});

describe("diffAgainstDb — matchByName: false (the editor front door)", () => {
  it("a new guest with a deleted guest's name is a remove + create, not an update", async () => {
    const { db, layer } = freshDb();
    const { family, rows } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Ada", lastName: "Sharma" },
      { firstName: "Bob", lastName: "Sharma" },
    ]);
    const ada = rows.find((r) => r.firstName === "Ada")!;
    const bob = rows.find((r) => r.firstName === "Bob")!;

    const desired: ParsedFamily[] = [
      {
        id: family.id,
        publicId: family.publicId,
        familyName: "Sharma",
        guests: [guest("Ada", "Sharma", ada.id), guest("Bob", "Newman")],
      },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID, {
        removeManual: true,
        matchByName: false,
      }).pipe(Effect.provide(layer)),
    );

    expect(plan.guestRemoves.map((g) => g.id)).toEqual([bob.id]);
    expect(plan.guestCreates.map((g) => g.lastName)).toEqual(["Newman"]);
  });

  it("a new household with a deleted household's name is a remove + create", async () => {
    const { db, layer } = freshDb();
    const { family } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Ada", lastName: "Sharma" },
    ]);

    const desired: ParsedFamily[] = [{ familyName: "Sharma", guests: [guest("Zoe", "Sharma")] }];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID, {
        removeManual: true,
        matchByName: false,
      }).pipe(Effect.provide(layer)),
    );

    expect(plan.familyRemoves.map((f) => f.id)).toEqual([family.id]);
    expect(plan.familyCreates).toHaveLength(1);
  });

  it("a CSV upload still matches by name (the flag defaults off)", async () => {
    const { db, layer } = freshDb();
    const { family } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Ada", lastName: "Sharma" },
    ]);

    const desired: ParsedFamily[] = [
      { familyName: "Sharma", guests: [guest("Ada", "Sharma-Lee")] },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );

    expect(plan.familyCreates).toHaveLength(0);
    expect(plan.familyRemoves).toHaveLength(0);
    expect(plan.guestRemoves).toHaveLength(0);
    expect(plan.guestUpdates.map((g) => g.lastName)).toEqual(["Sharma-Lee"]);
    expect(db.select().from(families).all()[0]!.id).toBe(family.id);
  });
});

describe("diffAgainstDb — an existing row is claimed by at most one desired row", () => {
  it("a second household with the same name creates rather than re-claiming", async () => {
    const { db, layer } = freshDb();
    await seedHousehold(layer, db, "Smith", [
      { firstName: "Ada", lastName: "Smith" },
      { firstName: "Bob", lastName: "Smith" },
    ]);

    const desired: ParsedFamily[] = [
      { familyName: "Smith", guests: [guest("Ada", "Smith")] },
      { familyName: "Smith", guests: [guest("Bob", "Smith")] },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID, { removeManual: true }).pipe(
        Effect.provide(layer),
      ),
    );

    expect(plan.familyCreates).toHaveLength(1);
    expect(plan.familyRemoves).toHaveLength(0);
    expect(plan.guestRemoves.map((g) => g.firstName)).toEqual(["Bob"]);
    expect(plan.guestCreates.map((g) => g.firstName)).toEqual(["Bob"]);
  });
});

describe("diffAgainstDb — events reconcile by the same identity rules", () => {
  async function seedEvents(layer: Layer.Layer<DbService>, db: TestDb, names: string[]) {
    const desired: ParsedEvent[] = names.map((name, i) => ({ ...CEREMONY, name, sortOrder: i }));
    await Effect.runPromise(
      Effect.gen(function* () {
        const plan = yield* diffAgainstDb(desired, [], BOOTSTRAP_WEDDING_ID);
        yield* applyImport("seed-events", plan, BOOTSTRAP_WEDDING_ID);
      }).pipe(Effect.provide(layer)),
    );
    return db.select().from(events).all();
  }

  it("a new event reusing a deleted event's name is a remove + create", async () => {
    const { db, layer } = freshDb();
    const rows = await seedEvents(layer, db, ["Ceremony", "Reception"]);
    const ceremony = rows.find((e) => e.name === "Ceremony")!;
    const reception = rows.find((e) => e.name === "Reception")!;

    const desired: ParsedEvent[] = [
      { ...CEREMONY, id: ceremony.id, name: "Ceremony", sortOrder: 0 },
      { ...CEREMONY, name: "Reception", sortOrder: 1 },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb(desired, [], BOOTSTRAP_WEDDING_ID, {
        removeManual: true,
        matchByName: false,
      }).pipe(Effect.provide(layer)),
    );

    expect(plan.eventRemoves.map((e) => e.id)).toEqual([reception.id]);
    expect(plan.eventCreates.map((e) => e.event.name)).toEqual(["Reception"]);
    expect(plan.eventUpdates.map((e) => e.id)).toEqual([ceremony.id]);
  });

  it("two desired events with one name claim the existing row once, and attendance follows the second", async () => {
    const { db, layer } = freshDb();
    await seedEvents(layer, db, ["Ceremony"]);

    const desired: ParsedEvent[] = [
      { ...CEREMONY, name: "Ceremony", sortOrder: 0 },
      { ...CEREMONY, name: "ceremony ", sortOrder: 1 },
    ];
    const desiredFamilies: ParsedFamily[] = [
      { familyName: "Sharma", guests: [guest("Ada", "Sharma")] },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb(desired, desiredFamilies, BOOTSTRAP_WEDDING_ID, { removeManual: true }).pipe(
        Effect.provide(layer),
      ),
    );

    expect(plan.eventUpdates).toHaveLength(1);
    expect(plan.eventCreates).toHaveLength(1);
    expect(plan.eventRemoves).toHaveLength(0);
    expect(plan.eventLinkCreates).toHaveLength(1);
    expect(plan.eventLinkCreates[0]!.eventId).toBe(plan.eventCreates[0]!.id);
  });
});

describe("diffAgainstDb — a stale id-authoritative draft is refused, not applied", () => {
  it("fails when a desired guest names an id that no longer exists", async () => {
    const { db, layer } = freshDb();
    const { family, rows } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Ada", lastName: "Sharma" },
    ]);
    const ada = rows[0]!;

    const desired: ParsedFamily[] = [
      {
        id: family.id,
        publicId: family.publicId,
        familyName: "Sharma",
        guests: [guest("Ada", "Sharma", ada.id), guest("Ghost", "Sharma", crypto.randomUUID())],
      },
    ];
    const exit = await Effect.runPromiseExit(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID, {
        removeManual: true,
        matchByName: false,
      }).pipe(Effect.provide(layer)),
    );

    expect(Exit.isFailure(exit)).toBe(true);
    const failure = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();
    expect(Option.isSome(failure)).toBe(true);
    expect(Option.getOrThrow(failure)._tag).toBe("StaleDesiredState");
  });

  it("fails when a desired household names an id that no longer exists", async () => {
    const { db, layer } = freshDb();
    await seedHousehold(layer, db, "Sharma", [{ firstName: "Ada", lastName: "Sharma" }]);

    const desired: ParsedFamily[] = [
      {
        id: crypto.randomUUID(),
        publicId: "GONE-CODE-0001",
        familyName: "Sharma",
        guests: [guest("Ada", "Sharma")],
      },
    ];
    const exit = await Effect.runPromiseExit(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID, {
        removeManual: true,
        matchByName: false,
      }).pipe(Effect.provide(layer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
  });

  it("a CSV's dangling id still falls through to name matching", async () => {
    const { db, layer } = freshDb();
    const { family } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Ada", lastName: "Sharma" },
    ]);

    const desired: ParsedFamily[] = [
      {
        id: crypto.randomUUID(),
        familyName: "Sharma",
        guests: [guest("Ada", "Sharma", crypto.randomUUID())],
      },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );
    expect(plan.familyCreates).toHaveLength(0);
    expect(plan.familyRemoves).toHaveLength(0);
    expect(plan.guestRemoves).toHaveLength(0);
    expect(db.select().from(families).all()[0]!.id).toBe(family.id);
  });
});

describe("diffAgainstDb — a carried claim code that is already taken", () => {
  it("mints a fresh code and warns, instead of colliding at apply time", async () => {
    const { db, layer } = freshDb();
    const { family } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Ada", lastName: "Sharma" },
    ]);

    const desired: ParsedFamily[] = [
      {
        id: family.id,
        publicId: family.publicId,
        familyName: "Sharma",
        guests: [guest("Ada", "Sharma")],
      },
      { publicId: family.publicId, familyName: "Lee", guests: [guest("Cy", "Lee")] },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID, { removeManual: true }).pipe(
        Effect.provide(layer),
      ),
    );

    expect(plan.familyCreates).toHaveLength(1);
    expect(plan.familyCreates[0]!.publicId).not.toBe(family.publicId);
    expect(plan.warnings.some((w) => w.includes("already in use"))).toBe(true);

    await Effect.runPromise(
      applyImport("collide", plan, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );
    expect(db.select().from(families).all()).toHaveLength(2);
  });

  it("a code freed by this same plan's removal is reusable", async () => {
    const { db, layer } = freshDb();
    const { family } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Ada", lastName: "Sharma" },
    ]);

    const desired: ParsedFamily[] = [
      { publicId: family.publicId, familyName: "Sharma-Lee", guests: [guest("Ada", "Sharma")] },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID, { removeManual: true }).pipe(
        Effect.provide(layer),
      ),
    );
    expect(plan.familyRemoves.map((f) => f.id)).toEqual([family.id]);
    expect(plan.familyCreates[0]!.publicId).toBe(family.publicId);
    expect(plan.warnings.some((w) => w.includes("already in use"))).toBe(false);
  });
});

describe("diffAgainstDb — pass ordering and the editor fixpoint", () => {
  it("an id-less row cannot steal the row a later id-carrying row owns", async () => {
    const { db, layer } = freshDb();
    const { family, rows } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Sam", lastName: "Sharma" },
      { firstName: "Sam", lastName: "Lee" },
    ]);
    const sharma = rows.find((r) => r.lastName === "Sharma")!;
    const lee = rows.find((r) => r.lastName === "Lee")!;

    const desired: ParsedFamily[] = [
      {
        id: family.id,
        familyName: "Sharma",
        guests: [guest("Sam", "Typed"), guest("Sam", "Lee", lee.id)],
      },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID, { removeManual: true }).pipe(
        Effect.provide(layer),
      ),
    );

    expect(plan.guestRemoves).toHaveLength(0);
    expect(plan.guestCreates).toHaveLength(0);
    expect(plan.guestUpdates.map((g) => g.id)).not.toContain(lee.id);
    expect(plan.guestUpdates.map((g) => ({ id: g.id, lastName: g.lastName }))).toEqual([
      { id: sharma.id, lastName: "Typed" },
    ]);
  });

  it("a full-fidelity round trip with no edits is a fixpoint under matchByName: false", async () => {
    const { db, layer } = freshDb();
    const { family } = await seedHousehold(layer, db, "Sharma", [
      { firstName: "Sam", lastName: "Sharma" },
      { firstName: "sam ", lastName: "Lee" },
      { firstName: "Ada", lastName: "Sharma" },
    ]);
    db.insert(families)
      .values({
        id: "fam_codeonly",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "CODEONLY-0001",
        familyName: "Code Only",
        createdAt: Temporal.Now.instant(),
        updatedAt: Temporal.Now.instant(),
      })
      .run();

    const eventRow = db.select().from(events).all()[0]!;
    const guestRows = db.select().from(guests).all();
    const desired: ParsedFamily[] = [
      {
        id: family.id,
        publicId: family.publicId,
        familyName: family.familyName,
        guests: guestRows.map((g) => ({
          id: g.id,
          firstName: g.firstName,
          lastName: g.lastName,
          nickname: g.nickname,
          eventNames: ["Ceremony"],
        })),
      },
      { id: "fam_codeonly", publicId: "CODEONLY-0001", familyName: "Code Only", guests: [] },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY, id: eventRow.id }], desired, BOOTSTRAP_WEDDING_ID, {
        removeManual: true,
        matchByName: false,
      }).pipe(Effect.provide(layer)),
    );

    expect(plan.eventCreates).toHaveLength(0);
    expect(plan.eventUpdates).toHaveLength(1);
    expect(plan.eventRemoves).toHaveLength(0);
    expect(plan.familyCreates).toHaveLength(0);
    expect(plan.familyRemoves).toHaveLength(0);
    expect(plan.guestCreates).toHaveLength(0);
    expect(plan.guestUpdates).toHaveLength(0);
    expect(plan.guestRemoves).toHaveLength(0);
    expect(plan.eventLinkCreates).toHaveLength(0);
    expect(plan.eventLinkRemoves).toHaveLength(0);
  });
});

describe("diffAgainstDb — a re-import carrying many claim codes", () => {
  it("checks the carried codes with one bound parameter, however many households carry one", async () => {
    const { db, layer } = freshDb();
    const codes = Array.from({ length: 150 }, (_, i) => `CARRY-${String(i).padStart(4, "0")}`);
    const desired: ParsedFamily[] = codes.map((publicId, i) => ({
      publicId,
      familyName: `Household ${i}`,
      guests: [guest(`Guest${i}`, "Carried")],
    }));

    const statements = recordStatements(db);
    const plan = await Effect.runPromise(
      diffAgainstDb([{ ...CEREMONY }], desired, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );

    expect(plan.familyCreates.map((f) => f.publicId)).toEqual(codes);
    const reads = statements.filter((s) => s.sql.includes('"families"."public_id" in ('));
    expect(reads).toHaveLength(1);
    expect(boundParameterCount(reads[0]!.sql)).toBe(1);
  });
});
