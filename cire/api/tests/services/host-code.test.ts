import { describe, it, expect } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, families, guestEvents, guests, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import type { Db } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { claimService } from "../../src/services/claim";
import { hostCodeService, HostCodeError } from "../../src/services/host-code";
import { TestDbLayer } from "../db/test-layer";
import { beforeStatement, effWith, recordStatements } from "../test-helpers";

const withDb = effWith(TestDbLayer);

function seeded(): TestDb {
  const db = createDb(":memory:");
  seedDb(db);
  return db;
}

const press = (db: TestDb, weddingId: string = BOOTSTRAP_WEDDING_ID) =>
  Effect.runPromise(
    hostCodeService.ensureForWedding(weddingId, "w").pipe(Effect.provideService(DbService, db)),
  );

const shapes = (statements: { sql: string }[]) =>
  statements.map(
    ({ sql }) => `${sql.split(" ")[0]} ${/(?:from|into|update) "(\w+)"/.exec(sql)?.[1]}`,
  );

function addHostFamily(db: TestDb) {
  const now = Temporal.Now.instant();
  db.insert(families)
    .values({
      id: "fam_host",
      weddingId: BOOTSTRAP_WEDDING_ID,
      publicId: "HOST-SEEDED",
      familyName: "Host Preview",
      kind: "host",
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function addGuest(db: TestDb, id: string, sortOrder = 0, familyId = "fam_host") {
  const now = Temporal.Now.instant();
  db.insert(guests)
    .values({
      id,
      familyId,
      firstName: "Wedding",
      lastName: "Host",
      sortOrder,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function addWedding(db: TestDb, id: string) {
  const now = Temporal.Now.instant();
  db.insert(weddings)
    .values({ id, slug: id, displayName: id, createdAt: now, updatedAt: now })
    .run();
}

function addEvent(db: TestDb, id: string, weddingId: string = BOOTSTRAP_WEDDING_ID) {
  db.insert(events)
    .values({
      id,
      weddingId,
      slug: id,
      name: id,
      startAt: "2027-02-02T20:00:00+10:00",
      endAt: "2027-02-03T02:00:00+10:00",
      timezone: "Australia/Sydney",
      sortOrder: 99,
    })
    .run();
}

const eventIds = (db: TestDb) =>
  db
    .select({ id: events.id })
    .from(events)
    .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
    .all()
    .map(({ id }) => id)
    .toSorted();

const linksOf = (db: TestDb, guestId: string) =>
  db
    .select({ eventId: guestEvents.eventId })
    .from(guestEvents)
    .where(eq(guestEvents.guestId, guestId))
    .all()
    .map(({ eventId }) => eventId)
    .toSorted();

const hostSeats = (db: TestDb) =>
  db.select({ id: guests.id }).from(guests).where(eq(guests.familyId, "fam_host")).all();

describe("hostCodeService.ensureForWedding", () => {
  it(
    "mints a HOST-* code and links the host guest to every event",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const { publicId, slug } = yield* hostCodeService.ensureForWedding(
          BOOTSTRAP_WEDDING_ID,
          "cire-wedding",
        );
        expect(publicId).toMatch(/^HOST-[A-F0-9]{32}$/);
        expect(slug).toBe("cire-wedding");

        const allEvents = yield* claimService.listEvents(BOOTSTRAP_WEDDING_ID, "cire-wedding");
        const claimed = yield* claimService.lookup(publicId);
        expect(claimed.preview).toBe(true);
        expect(claimed.events.map((e) => e.id).toSorted()).toEqual(
          allEvents.map((e) => e.id).toSorted(),
        );

        const hostFamilies = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select()
              .from(families)
              .where(and(eq(families.weddingId, BOOTSTRAP_WEDDING_ID), eq(families.kind, "host")))
              .all(),
          ),
        );
        expect(hostFamilies).toHaveLength(1);
      }),
    ),
  );

  it(
    "is idempotent — repeated calls reuse the same code and host family",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const first = yield* hostCodeService.ensureForWedding(BOOTSTRAP_WEDDING_ID, "cire-wedding");
        const second = yield* hostCodeService.ensureForWedding(
          BOOTSTRAP_WEDDING_ID,
          "cire-wedding",
        );
        expect(second.publicId).toBe(first.publicId);

        const hostFamilies = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select()
              .from(families)
              .where(and(eq(families.weddingId, BOOTSTRAP_WEDDING_ID), eq(families.kind, "host")))
              .all(),
          ),
        );
        expect(hostFamilies).toHaveLength(1);
      }),
    ),
  );

  it(
    "re-links events added after the host family was created",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const { publicId } = yield* hostCodeService.ensureForWedding(
          BOOTSTRAP_WEDDING_ID,
          "cire-wedding",
        );

        yield* Effect.promise(() =>
          Promise.resolve(
            db
              .insert(events)
              .values({
                id: "evt_after_host",
                weddingId: BOOTSTRAP_WEDDING_ID,
                slug: "after-host",
                name: "Afterparty",
                description: "",
                startAt: "2027-02-02T20:00:00+10:00",
                endAt: "2027-02-03T02:00:00+10:00",
                timezone: "Australia/Sydney",
                sortOrder: 99,
              })
              .run(),
          ),
        );

        const before = yield* claimService.lookup(publicId);
        expect(before.events.some((e) => e.id === "evt_after_host")).toBe(false);

        yield* hostCodeService.ensureForWedding(BOOTSTRAP_WEDDING_ID, "cire-wedding");
        const after = yield* claimService.lookup(publicId);
        expect(after.events.some((e) => e.id === "evt_after_host")).toBe(true);
      }),
    ),
  );

  it("fails with HostCodeError when a DB write throws", async () => {
    const real = createDb(":memory:");
    seedDb(real);
    const failing = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === "insert") {
          return () => {
            throw new Error("simulated write failure");
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as unknown as Db;

    const error = await Effect.runPromise(
      hostCodeService
        .ensureForWedding(BOOTSTRAP_WEDDING_ID, "cire-wedding")
        .pipe(Effect.provideService(DbService, failing), Effect.flip),
    );
    expect(error).toBeInstanceOf(HostCodeError);
    expect(error.reason).toBe("insert family");
  });

  it("two first previews at once share one household and its one guest", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const now = Temporal.Now.instant();
    beforeStatement(db, /^insert into "families"/i, () => {
      db.insert(families)
        .values({
          id: "fam_first",
          weddingId: BOOTSTRAP_WEDDING_ID,
          publicId: "HOST-FIRST",
          familyName: "Host Preview",
          kind: "host",
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });
    beforeStatement(db, /^insert into "guests"/i, () => {
      db.insert(guests)
        .values({
          id: "fam_first-host",
          familyId: "fam_first",
          firstName: "Wedding",
          lastName: "Host",
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });
    const { publicId } = await Effect.runPromise(
      hostCodeService
        .ensureForWedding(BOOTSTRAP_WEDDING_ID, "cire-wedding")
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(publicId).toBe("HOST-FIRST");
    const hosts = db.select().from(families).where(eq(families.kind, "host")).all();
    expect(hosts.map(({ id }) => id)).toEqual(["fam_first"]);
    expect(db.select().from(guests).where(eq(guests.familyId, "fam_first")).all()).toHaveLength(1);
  });

  it("reads twice and writes nothing once the household is set up", async () => {
    const db = seeded();
    const first = await press(db);
    const statements = recordStatements(db);

    const again = await press(db);

    expect(again).toEqual(first);
    expect(shapes(statements)).toEqual(["select families", "select events"]);
  });

  it("keeps a host guest stored under any id, and links that guest", async () => {
    const db = seeded();
    addHostFamily(db);
    addGuest(db, "guest_elsewise");
    const statements = recordStatements(db);

    await press(db);

    expect(shapes(statements)).toEqual([
      "select families",
      "select events",
      ...eventIds(db).map(() => "insert guest_events"),
    ]);
    expect(hostSeats(db)).toEqual([{ id: "guest_elsewise" }]);
    expect(linksOf(db, "guest_elsewise")).toEqual(eventIds(db));
  });

  it("gives a host household with no guest its one guest", async () => {
    const db = seeded();
    addHostFamily(db);
    const statements = recordStatements(db);

    const { publicId } = await press(db);

    expect(publicId).toBe("HOST-SEEDED");
    expect(shapes(statements)).toEqual([
      "select families",
      "insert guests",
      "select events",
      ...eventIds(db).map(() => "insert guest_events"),
    ]);
    expect(hostSeats(db)).toEqual([{ id: "fam_host-host" }]);
    expect(linksOf(db, "fam_host-host")).toEqual(eventIds(db));
  });

  it("links one guest of several: the lowest sort order, then the lowest id", async () => {
    const db = seeded();
    addHostFamily(db);
    addGuest(db, "guest_a_later", 1);
    addGuest(db, "guest_c", 0);
    addGuest(db, "guest_b", 0);
    const statements = recordStatements(db);

    await press(db);

    expect(shapes(statements).filter((s) => s.startsWith("select"))).toEqual([
      "select families",
      "select events",
    ]);
    expect(linksOf(db, "guest_b")).toEqual(eventIds(db));
    expect(linksOf(db, "guest_c")).toEqual([]);
    expect(linksOf(db, "guest_a_later")).toEqual([]);
  });

  it("sets up a wedding with no events and links nothing", async () => {
    const db = seeded();
    addWedding(db, "wed_bare");
    const statements = recordStatements(db);

    const first = await press(db, "wed_bare");

    expect(shapes(statements)).toEqual([
      "select families",
      "insert families",
      "select families",
      "insert guests",
      "select events",
    ]);
    statements.length = 0;
    expect(await press(db, "wed_bare")).toEqual(first);
    expect(shapes(statements)).toEqual(["select families", "select events"]);
  });

  it("links only the event added since the last press, whoever else holds a link to it", async () => {
    const db = seeded();
    addHostFamily(db);
    addGuest(db, "fam_host-host");
    await press(db);

    addEvent(db, "evt_added");
    addWedding(db, "wed_other");
    addEvent(db, "evt_other", "wed_other");
    const someoneElse = db
      .select({ id: guests.id })
      .from(guests)
      .where(ne(guests.familyId, "fam_host"))
      .all()[0]!.id;
    db.insert(guestEvents).values({ guestId: someoneElse, eventId: "evt_added" }).run();
    const statements = recordStatements(db);

    await press(db);

    expect(shapes(statements)).toEqual(["select families", "select events", "insert guest_events"]);
    expect(linksOf(db, "fam_host-host")).toEqual(eventIds(db));
    expect(linksOf(db, "fam_host-host")).toContain("evt_added");
  });
});
