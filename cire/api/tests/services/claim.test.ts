import { describe, it, expect } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events as eventsTable,
  families,
  guestAccountLinks,
  guestEvents,
  guests,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps,
  runOfShowItems,
  weddingFaqs,
  weddings,
} from "@cire/db";
import { events as eventsData } from "@cire/db/seed";
import {
  GUEST_DIETARY_CONSENT,
  GUEST_RSVP_CONSENT,
  ORGANISER_RSVP_ATTESTATION,
  PLUS_ONE_DIETARY_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
} from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { and, eq, sql } from "drizzle-orm";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import type { Db } from "../../src/db";
import { DbService } from "../../src/db";
import type { TestDb } from "../../src/db/setup";
import { createDb, seedDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import {
  type AccountLinkGate,
  claimService,
  decodePalette,
  InvalidCredentials,
  withPlusOnesAfterInviters,
} from "../../src/services/claim";
import { hostCodeService } from "../../src/services/host-code";
import { type RsvpInput, rsvpService } from "../../src/services/rsvp";
import { TestDbLayer } from "../db/test-layer";
import {
  beforeStatement,
  boundParameterCount,
  effWith,
  failStatements,
  recordStatements,
  setTier,
} from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { allowPlusOne, eventIdsOf, guestNamed, seedPlusOne } from "../test-helpers/plus-one";
import { insertWedding } from "../test-helpers/wedding";

function firstOpenedAt(db: Db, publicId: string): Effect.Effect<number | null> {
  return Effect.gen(function* () {
    const rows = yield* Effect.promise(() =>
      Promise.resolve(
        db
          .select({ firstOpenedAt: families.firstOpenedAt })
          .from(families)
          .where(eq(families.publicId, publicId))
          .all(),
      ),
    );
    const row = rows[0];
    if (!row) throw new Error(`no family ${publicId}`);
    return row.firstOpenedAt === null ? null : row.firstOpenedAt.epochMilliseconds;
  });
}

const withDb = effWith(TestDbLayer);

const CATHOLIC_ID = eventsData.catholic.id;
const KITCHEN_TEA_ID = eventsData["kitchen-tea"].id;
const HINDU_ID = eventsData.hindu.id;
const RECEPTION_ID = eventsData.reception.id;

describe("claimService.lookup", () => {
  it(
    "exposes guestId on every member",
    withDb(
      Effect.gen(function* () {
        const result = yield* claimService.lookup("TESTTWO-OAK-BB22");
        for (const m of result.members) {
          expect(typeof m.guestId).toBe("string");
          expect(m.guestId.length).toBeGreaterThan(0);
        }
        const ids = new Set(result.members.map((m) => m.guestId));
        expect(ids.size).toBe(result.members.length);
      }),
    ),
  );

  it(
    "surfaces extended event metadata (startAt, endAt, timezone, address, palette, urls)",
    withDb(
      Effect.gen(function* () {
        const result = yield* claimService.lookup("TESTONE-IVY-AA11");
        const catholic = result.events.find((e) => e.id === CATHOLIC_ID)!;
        expect(catholic.startAt).toBe(eventsData.catholic.startAt);
        expect(catholic.endAt).toBe(eventsData.catholic.endAt);
        expect(catholic.timezone).toBe("Australia/Sydney");
        expect(catholic.address).toBe(eventsData.catholic.address);
        expect(catholic.dressCodeDescription).toBe(eventsData.catholic.dressCodeDescription);
        expect(catholic.dressCodePalette).toEqual(eventsData.catholic.dressCodePalette);
        expect(catholic.pinterestUrl).toBe(eventsData.catholic.pinterestUrl);
        expect(catholic.mapsUrl).toBe(eventsData.catholic.mapsUrl);
        expect(catholic.sortOrder).toBe(0);
      }),
    ),
  );

  it(
    "orders events by sortOrder",
    withDb(
      Effect.gen(function* () {
        const result = yield* claimService.lookup("TESTONE-IVY-AA11");
        const orders = result.events.map((e) => e.sortOrder);
        expect(orders).toEqual([...orders].toSorted((a, b) => a - b));
      }),
    ),
  );

  it(
    "returns each member's own eventIds — Sampleton kid is hindu-only",
    withDb(
      Effect.gen(function* () {
        const result = yield* claimService.lookup("TESTTWO-OAK-BB22");
        expect(result.familyName).toBe("Sampleton");
        const byName = new Map(result.members.map((m) => [m.firstName, m]));
        expect([...(byName.get("Bo")?.eventIds ?? [])].toSorted()).toEqual(
          [RECEPTION_ID, HINDU_ID].toSorted(),
        );
        expect([...(byName.get("Cleo")?.eventIds ?? [])].toSorted()).toEqual(
          [RECEPTION_ID, HINDU_ID].toSorted(),
        );
        expect(byName.get("Dot")?.eventIds).toEqual([HINDU_ID]);
        expect(result.events.map((e) => e.id).toSorted()).toEqual(
          [RECEPTION_ID, HINDU_ID].toSorted(),
        );
      }),
    ),
  );

  it(
    "fails with InvalidCredentials for an unknown publicId",
    withDb(
      Effect.gen(function* () {
        const error = yield* Effect.flip(claimService.lookup("FAKE-XYZ-9999"));
        expect(error._tag).toBe("InvalidCredentials");
        expect(error).toBeInstanceOf(InvalidCredentials);
      }),
    ),
  );

  it(
    "reports consentCurrent per row, false for a record of the wording that named dietary needs alone",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        const adaRows = yield* Effect.promise(() =>
          Promise.resolve(
            db.select({ id: guests.id }).from(guests).where(eq(guests.firstName, "Ada")).all(),
          ),
        );
        const ada = adaRows[0];
        if (!ada) throw new Error("no guest Ada");

        const insertRsvp = (eventId: string, version: string) =>
          Effect.promise(() =>
            Promise.resolve(
              db
                .insert(rsvps)
                .values({
                  id: crypto.randomUUID(),
                  guestId: ada.id,
                  eventId,
                  status: "attending",
                  dietary: "",
                  dietaryPresets: "halal",
                  consentSource: "guest",
                  dietaryConsentAt: now,
                  dietaryConsentVersion: version,
                  createdAt: now,
                })
                .run(),
            ),
          );

        yield* insertRsvp(HINDU_ID, GUEST_RSVP_CONSENT.version);
        yield* insertRsvp(RECEPTION_ID, GUEST_DIETARY_CONSENT.version);

        const result = yield* claimService.lookup("TESTONE-IVY-AA11");
        const current = result.rsvps.find((r) => r.eventId === HINDU_ID);
        const stale = result.rsvps.find((r) => r.eventId === RECEPTION_ID);
        expect(current?.consentCurrent).toBe(true);
        expect(stale?.consentCurrent).toBe(false);
        expect(current?.dietaryPresets).toEqual(["halal"]);
        expect(stale?.dietaryPresets).toEqual(["halal"]);
      }),
    ),
  );
});

describe("an event's run of show, notes and policy in the claim and the events read", () => {
  const seedDetails = (db: Db) => {
    db.update(eventsTable)
      .set({
        gettingThere: "Park on Sample Lane.",
        childrenPolicy: "adults_only",
        plusOnePolicy: "by_invitation",
        guestPolicyNote: "Hats encouraged.",
      })
      .where(eq(eventsTable.id, CATHOLIC_ID))
      .run();
    db.insert(runOfShowItems)
      .values([
        {
          eventId: CATHOLIC_ID,
          weddingId: BOOTSTRAP_WEDDING_ID,
          sortOrder: 1,
          time: "15:30",
          label: "Vows",
        },
        {
          eventId: CATHOLIC_ID,
          weddingId: BOOTSTRAP_WEDDING_ID,
          sortOrder: 0,
          time: "15:00",
          label: "Processional",
        },
      ])
      .run();
  };
  const DETAILS = {
    runOfShow: [
      { time: "15:00", label: "Processional" },
      { time: "15:30", label: "Vows" },
    ],
    gettingThere: "Park on Sample Lane.",
    childrenPolicy: "adults_only",
    plusOnePolicy: "by_invitation",
    guestPolicyNote: "Hats encouraged.",
  };
  const NONE = {
    runOfShow: [],
    gettingThere: null,
    childrenPolicy: null,
    plusOnePolicy: null,
    guestPolicyNote: null,
  };

  it(
    "the claim carries them for each invited event",
    withDb(
      Effect.gen(function* () {
        seedDetails(yield* DbService);
        const result = yield* claimService.lookup("TESTONE-IVY-AA11");
        expect(result.events.find((e) => e.id === CATHOLIC_ID)).toMatchObject(DETAILS);
        expect(result.events.find((e) => e.id === RECEPTION_ID)).toMatchObject(NONE);
      }),
    ),
  );

  it(
    "the organiser's events read carries them for every event",
    withDb(
      Effect.gen(function* () {
        seedDetails(yield* DbService);
        const listed = yield* claimService.listEvents(BOOTSTRAP_WEDDING_ID, "cire-wedding");
        expect(listed.find((e) => e.id === CATHOLIC_ID)).toMatchObject(DETAILS);
        expect(listed.find((e) => e.id === KITCHEN_TEA_ID)).toMatchObject(NONE);
      }),
    ),
  );

  it(
    "holds the claim's events to the household's own wedding",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        insertWedding(db, {
          id: "wed_other",
          slug: "other-wedding",
          displayName: "Other Wedding",
          createdAt: now,
          updatedAt: now,
          owners: ["usr_someone_else"],
        });
        db.insert(eventsTable)
          .values({
            id: "evt_other",
            weddingId: "wed_other",
            slug: "other-party",
            name: "Other Party",
            description: "",
            startAt: "2027-02-02T10:00:00+11:00",
            endAt: "2027-02-02T12:00:00+11:00",
            timezone: "Australia/Sydney",
            sortOrder: 0,
          })
          .run();
        const [ada] = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select({ id: guests.id })
              .from(guests)
              .innerJoin(families, eq(families.id, guests.familyId))
              .where(eq(families.publicId, "TESTONE-IVY-AA11"))
              .all(),
          ),
        );
        db.insert(guestEvents).values({ guestId: ada!.id, eventId: "evt_other" }).run();
        const result = yield* claimService.lookup("TESTONE-IVY-AA11");
        expect(result.events.map((e) => e.id)).not.toContain("evt_other");
        expect(result.events.map((e) => e.id)).toContain(CATHOLIC_ID);
      }),
    ),
  );

  it(
    "sends the welcome preset only to a household with a member who may bring a plus-one",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        db.update(eventsTable)
          .set({ plusOnePolicy: "welcome" })
          .where(eq(eventsTable.id, CATHOLIC_ID))
          .run();
        db.update(eventsTable)
          .set({ plusOnePolicy: "by_invitation" })
          .where(eq(eventsTable.id, RECEPTION_ID))
          .run();
        const policyOf = (result: {
          readonly events: readonly {
            readonly id: string;
            readonly plusOnePolicy: string | null;
          }[];
        }) =>
          [CATHOLIC_ID, RECEPTION_ID].map(
            (id) => result.events.find((e) => e.id === id)?.plusOnePolicy,
          );
        expect(policyOf(yield* claimService.lookup("TESTONE-IVY-AA11"))).toEqual([
          null,
          "by_invitation",
        ]);
        const [ada] = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select({ id: guests.id })
              .from(guests)
              .innerJoin(families, eq(families.id, guests.familyId))
              .where(eq(families.publicId, "TESTONE-IVY-AA11"))
              .all(),
          ),
        );
        db.update(guests).set({ plusOneAllowed: true }).where(eq(guests.id, ada!.id)).run();
        expect(policyOf(yield* claimService.lookup("TESTONE-IVY-AA11"))).toEqual([
          "welcome",
          "by_invitation",
        ]);
        const listed = yield* claimService.listEvents(BOOTSTRAP_WEDDING_ID, "cire-wedding");
        expect(listed.find((e) => e.id === CATHOLIC_ID)?.plusOnePolicy).toBe("welcome");
      }),
    ),
  );

  it(
    "a household invited to no events claims with none",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        seedDetails(db);
        const [ada] = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select({ id: guests.id })
              .from(guests)
              .innerJoin(families, eq(families.id, guests.familyId))
              .where(eq(families.publicId, "TESTONE-IVY-AA11"))
              .all(),
          ),
        );
        db.delete(guestEvents).where(eq(guestEvents.guestId, ada!.id)).run();
        const result = yield* claimService.lookup("TESTONE-IVY-AA11");
        expect(result.events).toEqual([]);
      }),
    ),
  );
});

describe("claimService.getAllGuests", () => {
  it(
    "each row carries the family publicId so the organiser can share it",
    withDb(
      Effect.gen(function* () {
        const rows = yield* claimService.getAllGuests(BOOTSTRAP_WEDDING_ID);
        for (const row of rows) {
          expect(row.publicId).toMatch(/^[A-Z]+-[A-Z]+-[A-Z0-9]+$/);
        }
      }),
    ),
  );

  it(
    "each row exposes its guestId",
    withDb(
      Effect.gen(function* () {
        const rows = yield* claimService.getAllGuests(BOOTSTRAP_WEDDING_ID);
        const db = yield* DbService;
        expect(rows.length).toBeGreaterThan(0);
        for (const row of rows) {
          const guest = yield* Effect.promise(() =>
            Promise.resolve(db.select().from(guests).where(eq(guests.id, row.guestId)).get()),
          );
          expect(guest?.familyId).toBe(row.familyId);
        }
      }),
    ),
  );

  it(
    "each row exposes a nickname field (null when unset) so the editor can preserve it",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const [named] = yield* Effect.promise(() =>
          Promise.resolve(db.select({ id: guests.id }).from(guests).limit(1).all()),
        );
        yield* Effect.promise(() =>
          Promise.resolve(
            db.update(guests).set({ nickname: "Bea" }).where(eq(guests.id, named!.id)).run(),
          ),
        );
        const rows = yield* claimService.getAllGuests(BOOTSTRAP_WEDDING_ID);
        expect(rows.some((row) => row.guestId === named!.id)).toBe(true);
        for (const row of rows) {
          expect(row.nickname).toBe(row.guestId === named!.id ? "Bea" : null);
        }
      }),
    ),
  );

  it(
    "each row exposes its familyId and a null codeSharedAt by default",
    withDb(
      Effect.gen(function* () {
        const rows = yield* claimService.getAllGuests(BOOTSTRAP_WEDDING_ID);
        const db = yield* DbService;
        expect(rows.length).toBeGreaterThan(0);
        for (const row of rows) {
          const family = yield* Effect.promise(() =>
            Promise.resolve(db.select().from(families).where(eq(families.id, row.familyId)).get()),
          );
          expect(family?.weddingId).toBe(BOOTSTRAP_WEDDING_ID);
          expect(row.codeSharedAt).toBeNull();
        }
      }),
    ),
  );

  it(
    "each guest has at least one event",
    withDb(
      Effect.gen(function* () {
        const rows = yield* claimService.getAllGuests(BOOTSTRAP_WEDDING_ID);
        expect(rows.every((r) => r.events.length > 0)).toBe(true);
      }),
    ),
  );

  it(
    "skips guest rows whose family is missing from the families table",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        db.run(sql`PRAGMA foreign_keys = OFF`);
        db.insert(guests)
          .values({
            id: crypto.randomUUID(),
            familyId: "non-existent-family-id",
            firstName: "Orphan",
            lastName: "Guest",
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        db.run(sql`PRAGMA foreign_keys = ON`);

        const rows = yield* claimService.getAllGuests(BOOTSTRAP_WEDDING_ID);
        expect(rows).toHaveLength(6);
        expect(rows.find((r) => r.firstName === "Orphan")).toBeUndefined();
      }),
    ),
  );
});

describe("claimService.lookup — first-open recording", () => {
  it(
    "records first_opened_at on the FIRST guest claim",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        expect(yield* firstOpenedAt(db, "TESTONE-IVY-AA11")).toBeNull();

        yield* claimService.lookup("TESTONE-IVY-AA11");

        const opened = yield* firstOpenedAt(db, "TESTONE-IVY-AA11");
        expect(opened).not.toBeNull();
        expect(opened).toBeGreaterThan(0);
      }),
    ),
  );

  it(
    "is idempotent — a SECOND claim never overwrites the first open",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        yield* claimService.lookup("TESTONE-IVY-AA11");
        const first = yield* firstOpenedAt(db, "TESTONE-IVY-AA11");
        expect(first).not.toBeNull();

        yield* claimService.lookup("TESTONE-IVY-AA11");
        const second = yield* firstOpenedAt(db, "TESTONE-IVY-AA11");
        expect(second).toBe(first);
      }),
    ),
  );

  const opensCounted = Effect.promise(() =>
    counterValue(CIRE_METRICS.inviteOpened, { result: "ok" }),
  );

  it(
    "counts the first open once, and a second claim not at all",
    withDb(
      Effect.gen(function* () {
        const counted = yield* opensCounted;
        yield* claimService.lookup("TESTONE-IVY-AA11");
        yield* claimService.lookup("TESTONE-IVY-AA11");
        expect(yield* opensCounted).toBe(counted + 1);
      }),
    ),
  );

  it(
    "keeps an open recorded between the read and the write, and does not count its own",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const earlier = Temporal.Instant.from("2026-02-03T04:05:06Z");
        const counted = yield* opensCounted;
        beforeStatement(db as TestDb, /^update "families"/i, () => {
          db.update(families)
            .set({ firstOpenedAt: earlier })
            .where(eq(families.publicId, "TESTONE-IVY-AA11"))
            .run();
        });

        yield* claimService.lookup("TESTONE-IVY-AA11");

        const [row] = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select({ firstOpenedAt: families.firstOpenedAt })
              .from(families)
              .where(eq(families.publicId, "TESTONE-IVY-AA11"))
              .all(),
          ),
        );
        expect(row).toEqual({ firstOpenedAt: earlier });
        expect(yield* opensCounted).toBe(counted);
      }),
    ),
  );

  it(
    "does NOT record an open for a host-preview claim (kind === 'host')",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        db.insert(families)
          .values({
            id: "fam_host",
            weddingId: BOOTSTRAP_WEDDING_ID,
            publicId: "HOST-PREVIEWCODE0000",
            familyName: "Wedding Host",
            kind: "host",
            createdAt: now,
            updatedAt: now,
          })
          .run();

        const result = yield* claimService.lookup("HOST-PREVIEWCODE0000");
        expect(result.preview).toBe(true);
        expect(yield* firstOpenedAt(db, "HOST-PREVIEWCODE0000")).toBeNull();
      }),
    ),
  );

  it(
    "reports a past deadline as closed",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        db.update(weddings)
          .set({
            rsvpDeadline: "2020-01-01",
            rsvpDeadlineTimezone: "UTC",
            updatedAt: Temporal.Now.instant(),
          })
          .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
          .run();

        const result = yield* claimService.lookup("TESTONE-IVY-AA11");
        expect(result.rsvpDeadline?.closed).toBe(true);
        expect(result.rsvpDeadline?.closesAt).toBe("2020-01-01T23:59:59.999Z");
      }),
    ),
  );

  it(
    "defaults a zone-less deadline to UTC",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        db.update(weddings)
          .set({
            rsvpDeadline: "2999-09-01",
            rsvpDeadlineTimezone: null,
            updatedAt: Temporal.Now.instant(),
          })
          .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
          .run();

        const result = yield* claimService.lookup("TESTONE-IVY-AA11");
        expect(result.rsvpDeadline?.timezone).toBe("UTC");
        expect(result.rsvpDeadline?.closesAt).toBe("2999-09-01T23:59:59.999Z");
      }),
    ),
  );

  it("best-effort: a first-open write failure does NOT fail the claim", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const realUpdate = db.update.bind(db);
    let updateCalls = 0;
    (db as unknown as { update: typeof db.update }).update = ((
      table: Parameters<typeof db.update>[0],
    ) => {
      updateCalls += 1;
      throw new Error("simulated D1 write failure");
      // eslint-disable-next-line no-unreachable
      return realUpdate(table);
    }) as typeof db.update;

    const result = await Effect.runPromise(
      claimService.lookup("TESTONE-IVY-AA11").pipe(Effect.provideService(DbService, db)),
    );

    expect(updateCalls).toBeGreaterThan(0);
    expect(result.familyName).toBe("Testfamily");
    expect(result.publicId).toBe("TESTONE-IVY-AA11");
  });
});

describe("claimService.restore", () => {
  function familyIdFor(db: Db, publicId: string): Effect.Effect<string> {
    return Effect.gen(function* () {
      const rows = yield* Effect.promise(() =>
        Promise.resolve(
          db
            .select({ id: families.id })
            .from(families)
            .where(eq(families.publicId, publicId))
            .all(),
        ),
      );
      const row = rows[0];
      if (!row) throw new Error(`no family ${publicId}`);
      return row.id;
    });
  }

  it(
    "returns the SAME payload lookup does, field for field",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        yield* Effect.promise(() =>
          Promise.resolve(
            db
              .insert(weddingFaqs)
              .values({
                id: "faq_service_parity",
                weddingId: BOOTSTRAP_WEDDING_ID,
                question: "Is there parking?",
                answer: "Yes.",
                sortOrder: 0,
                createdAt: Temporal.Now.instant(),
                updatedAt: Temporal.Now.instant(),
              })
              .run(),
          ),
        );
        const claimed = yield* claimService.lookup("TESTONE-IVY-AA11");
        expect(claimed.faq.entries).toEqual([{ question: "Is there parking?", answer: "Yes." }]);
        const restored = yield* claimService.restore(yield* familyIdFor(db, "TESTONE-IVY-AA11"));
        expect(restored).toEqual(claimed);
      }),
    ),
  );

  it(
    "does NOT record a first open — a restore is not first contact",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        expect(yield* firstOpenedAt(db, "TESTONE-IVY-AA11")).toBeNull();

        yield* claimService.restore(yield* familyIdFor(db, "TESTONE-IVY-AA11"));

        expect(yield* firstOpenedAt(db, "TESTONE-IVY-AA11")).toBeNull();
      }),
    ),
  );

  it(
    "leaves an ALREADY-recorded first open untouched",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        yield* claimService.lookup("TESTONE-IVY-AA11");
        const first = yield* firstOpenedAt(db, "TESTONE-IVY-AA11");
        expect(first).not.toBeNull();

        yield* claimService.restore(yield* familyIdFor(db, "TESTONE-IVY-AA11"));

        expect(yield* firstOpenedAt(db, "TESTONE-IVY-AA11")).toBe(first);
      }),
    ),
  );

  it(
    "carries the host-preview flag — an organiser restoring a preview is still previewing",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        db.insert(families)
          .values({
            id: "fam_host_restore",
            weddingId: BOOTSTRAP_WEDDING_ID,
            publicId: "HOST-RESTORECODE0000",
            familyName: "Host Preview",
            kind: "host",
            createdAt: now,
            updatedAt: now,
          })
          .run();

        const restored = yield* claimService.restore("fam_host_restore");

        expect(restored.preview).toBe(true);
      }),
    ),
  );

  it(
    "fails InvalidCredentials for a family id that no longer exists",
    withDb(
      Effect.gen(function* () {
        const err = yield* Effect.flip(claimService.restore("fam_does_not_exist"));
        expect(err).toBeInstanceOf(InvalidCredentials);
      }),
    ),
  );

  it(
    "fails InvalidCredentials once the family is deactivated",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const id = yield* familyIdFor(db, "TESTFOR-JOY-DD44");
        db.update(families)
          .set({ deactivatedAt: Temporal.Now.instant() })
          .where(eq(families.id, id))
          .run();

        const err = yield* Effect.flip(claimService.restore(id));
        expect(err).toBeInstanceOf(InvalidCredentials);
      }),
    ),
  );
});

describe("claim payload account-link state", () => {
  function gate(on: boolean | (() => Promise<boolean>), osnSessionToken: string | null = null) {
    const calls: string[] = [];
    const g: AccountLinkGate = {
      enabledFor: (familyId) => {
        calls.push(familyId);
        return typeof on === "function" ? on() : Promise.resolve(on);
      },
      osnSessionToken,
    };
    return { gate: g, calls };
  }

  function linkBo(db: Db): Effect.Effect<string> {
    return Effect.promise(async () => {
      const [family] = await db
        .select()
        .from(families)
        .where(eq(families.publicId, "TESTTWO-OAK-BB22"))
        .all();
      const [bo] = await db
        .select()
        .from(guests)
        .where(and(eq(guests.familyId, family!.id), eq(guests.firstName, "Bo")))
        .all();
      const now = Temporal.Now.instant();
      await db
        .insert(guestAccountLinks)
        .values({
          id: "gal_test",
          guestId: bo!.id,
          familyId: family!.id,
          weddingId: family!.weddingId,
          osnAccountId: "acc_secret",
          osnProfileId: "usr_bo",
          linkedAt: now,
          updatedAt: now,
        })
        .run();
      return bo!.id;
    });
  }

  it(
    "reports linking off when the caller supplies no gate",
    withDb(
      Effect.gen(function* () {
        const result = yield* claimService.lookup("TESTONE-IVY-AA11");
        expect(result.accountLink).toEqual({ enabled: false });
      }),
    ),
  );

  it(
    "reports linking off when the flag is off for the household",
    withDb(
      Effect.gen(function* () {
        const { gate: g, calls } = gate(false);
        const result = yield* claimService.lookup("TESTONE-IVY-AA11", g);
        expect(result.accountLink).toEqual({ enabled: false });
        expect(calls).toEqual([result.familyId]);
      }),
    ),
  );

  it(
    "carries the linked seats and the OSN sign-in when linking is on",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const boId = yield* linkBo(db);
        const token = yield* Effect.promise(() => seedOrganiserSession(db, "usr_bo"));

        const signedOut = yield* claimService.lookup("TESTTWO-OAK-BB22", gate(true).gate);
        expect(signedOut.accountLink).toEqual({
          enabled: true,
          signedIn: false,
          linkedGuestIds: [boId],
        });

        const signedIn = yield* claimService.lookup("TESTTWO-OAK-BB22", gate(true, token).gate);
        expect(signedIn.accountLink).toEqual({
          enabled: true,
          signedIn: true,
          linkedGuestIds: [boId],
        });
        expect(JSON.stringify(signedIn)).not.toContain("acc_secret");

        const restored = yield* claimService.restore(signedIn.familyId, gate(true, token).gate);
        expect(restored.accountLink).toEqual(signedIn.accountLink);
      }),
    ),
  );

  it(
    "never offers linking to the host preview, and never reads the organiser's sign-in for it",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const { publicId } = yield* hostCodeService.ensureForWedding(
          BOOTSTRAP_WEDDING_ID,
          "cire-wedding",
        );
        const token = yield* Effect.promise(() => seedOrganiserSession(db, "usr_owner"));
        const { gate: g, calls } = gate(true, token);

        const result = yield* claimService.lookup(publicId, g);
        expect(result.preview).toBe(true);
        expect(result.accountLink).toEqual({ enabled: false });
        expect(calls).toEqual([]);
      }),
    ),
  );

  it(
    "still opens the invite, with linking off, when the link state cannot be read",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const failing = failStatements(db as TestDb, (q) => /from "guest_account_links"/i.test(q));
        const result = yield* claimService.lookup("TESTTWO-OAK-BB22", gate(true).gate);
        expect(failing.failed()).toBeGreaterThan(0);
        failing.restore();
        expect(result.accountLink).toEqual({ enabled: false });
        expect(result.members).toHaveLength(3);
      }),
    ),
  );

  it(
    "still opens the invite, with linking off, when the flag provider throws",
    withDb(
      Effect.gen(function* () {
        const { gate: g } = gate(() => Promise.reject(new Error("flag outage")));
        const result = yield* claimService.lookup("TESTONE-IVY-AA11", g);
        expect(result.accountLink).toEqual({ enabled: false });
      }),
    ),
  );

  it(
    "does not hold the invite for a flag that never answers",
    withDb(
      Effect.gen(function* () {
        const { gate: g } = gate(() => new Promise<boolean>(() => {}));
        const { familyId } = yield* claimService.lookup("TESTONE-IVY-AA11");
        const restoring = yield* Effect.forkChild(claimService.restore(familyId, g));
        yield* TestClock.withLive(Effect.sleep("20 millis"));
        yield* TestClock.adjust("249 millis");
        expect(restoring.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("1 millis");
        const result = yield* TestClock.withLive(
          Fiber.join(restoring).pipe(Effect.timeout("1 second")),
        );
        expect(result.accountLink).toEqual({ enabled: false });
        expect(result.events.length).toBeGreaterThan(0);
      }).pipe(Effect.provide(TestClock.layer())),
    ),
  );
});

describe("plus-ones in the claim payload and the organiser guest read", () => {
  const setUp = () => {
    const db = createDb(":memory:");
    seedDb(db);
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Guest" });
    const run = <A, E>(eff: Effect.Effect<A, E, DbService>) =>
      Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));
    return { db, bo, samId, run };
  };

  it("lists the plus-one straight after the member who brought them", async () => {
    const { db, bo, samId, run } = setUp();
    db.update(guests).set({ sortOrder: 9 }).where(eq(guests.id, bo.id)).run();

    const claim = await run(claimService.lookup("TESTTWO-OAK-BB22"));
    const order = claim.members.map((m) => m.firstName);
    expect(order).toEqual(["Cleo", "Dot", "Bo", "Sam"]);

    const sam = claim.members.find((m) => m.guestId === samId)!;
    expect(sam).toMatchObject({ plusOneOf: bo.id, plusOneAllowed: false, lastName: "Guest" });
    expect(sam.eventIds.toSorted()).toEqual(eventIdsOf(db, bo.id));
    expect(claim.members.find((m) => m.guestId === bo.id)).toMatchObject({
      plusOneAllowed: true,
      plusOneOf: null,
    });
  });

  it("counts a reply's consent as current only against the copy its box shows", async () => {
    const { db, bo, samId, run } = setUp();
    const events = eventIdsOf(db, bo.id);
    expect(events.length).toBeGreaterThanOrEqual(2);
    const [first, second] = events as [string, string];
    const reply = (
      guestId: string,
      eventId: string,
      consentSource: "guest" | "organiser_attested" | "inviter_attested",
      version: string,
    ) =>
      db
        .insert(rsvps)
        .values({
          id: crypto.randomUUID(),
          guestId,
          eventId,
          status: "attending",
          dietary: "",
          dietaryPresets: "nuts",
          consentSource,
          dietaryConsentAt: Temporal.Now.instant(),
          dietaryConsentVersion: version,
          createdAt: Temporal.Now.instant(),
        })
        .run();
    const cleo = guestNamed(db, "Cleo");
    reply(bo.id, first, "guest", GUEST_RSVP_CONSENT.version);
    reply(bo.id, second, "organiser_attested", ORGANISER_RSVP_ATTESTATION.version);
    reply(cleo.id, first, "guest", GUEST_DIETARY_CONSENT.version);
    reply(cleo.id, second, "guest", PLUS_ONE_RSVP_ATTESTATION.version);
    reply(samId, first, "inviter_attested", PLUS_ONE_RSVP_ATTESTATION.version);
    reply(samId, second, "inviter_attested", PLUS_ONE_DIETARY_ATTESTATION.version);

    const claim = await run(claimService.lookup("TESTTWO-OAK-BB22"));
    const current = (guestId: string, eventId: string) =>
      claim.rsvps.find((r) => r.guestId === guestId && r.eventId === eventId)?.consentCurrent;
    expect(current(bo.id, first)).toBe(true);
    expect(current(bo.id, second)).toBe(false);
    expect(current(cleo.id, first)).toBe(false);
    expect(current(cleo.id, second)).toBe(false);
    expect(current(samId, first)).toBe(true);
    expect(current(samId, second)).toBe(false);

    db.update(rsvps).set({ hostAttestedVersion: ORGANISER_RSVP_ATTESTATION.version }).run();
    const beside = await run(claimService.lookup("TESTTWO-OAK-BB22"));
    expect(beside.rsvps.filter((r) => r.consentCurrent)).toEqual([]);
  });

  it("carries both fields on every organiser guest row", async () => {
    const { bo, samId, run } = setUp();
    const rows = await run(claimService.getAllGuests(BOOTSTRAP_WEDDING_ID));
    expect(rows.find((r) => r.guestId === samId)).toMatchObject({
      plusOneOf: bo.id,
      plusOneAllowed: false,
    });
    expect(rows.find((r) => r.guestId === bo.id)).toMatchObject({
      plusOneOf: null,
      plusOneAllowed: true,
    });
    const ada = rows.find((r) => r.firstName === "Ada")!;
    expect(ada).toMatchObject({ plusOneOf: null, plusOneAllowed: false });
  });
});

describe("householdReplied in the claim payload", () => {
  const setUp = () => {
    const db = createDb(":memory:");
    seedDb(db);
    const bo = guestNamed(db, "Bo");
    const [first, second] = eventIdsOf(db, bo.id) as [string, string];
    const run = <A, E>(eff: Effect.Effect<A, E, DbService>) =>
      Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));
    const lookup = () => run(claimService.lookup("TESTTWO-OAK-BB22"));
    const reply = (guestId: string, eventId: string, extra: Partial<RsvpInput> = {}) =>
      run(
        rsvpService.recordReply({
          guestId,
          eventId,
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          dietaryConsent: false,
          ...extra,
        }),
      );
    const organiserReply = (guestId: string, eventId: string) =>
      reply(guestId, eventId, {
        consentSource: "organiser_attested",
        recordedByOsnProfileId: "osn-profile-host",
      });
    const statusOnly = (
      guestId: string,
      eventId: string,
      status: RsvpInput["status"] = "declined",
    ) =>
      run(
        rsvpService.recordStatus({
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: bo.familyId,
          guestId,
          eventId,
          status,
          recordedByOsnProfileId: "osn-profile-host",
          plusOne: false,
        }),
      );
    return { db, bo, first, second, run, lookup, reply, organiserReply, statusOnly };
  };

  it("is false for a household with no replies", async () => {
    const { lookup } = setUp();
    expect((await lookup()).householdReplied).toBe(false);
  });

  it("is true once the household has sent a reply itself", async () => {
    const { bo, first, lookup, reply } = setUp();
    await reply(bo.id, first);
    expect((await lookup()).householdReplied).toBe(true);
  });

  it("is false when every reply on file is one an organiser recorded", async () => {
    const { bo, first, second, lookup, organiserReply, statusOnly } = setUp();
    await organiserReply(bo.id, first);
    await statusOnly(bo.id, second);
    expect((await lookup()).householdReplied).toBe(false);
  });

  it("counts a household reply beside an organiser's", async () => {
    const { bo, first, second, lookup, reply, organiserReply } = setUp();
    await organiserReply(bo.id, first);
    await reply(bo.id, second);
    expect((await lookup()).householdReplied).toBe(true);
  });

  it("keeps counting a household reply whose status a host changed, while it holds the household's dietary answer", async () => {
    const { bo, first, lookup, reply, statusOnly } = setUp();
    await reply(bo.id, first, { dietaryPresets: ["nuts"], dietaryConsent: true });
    await statusOnly(bo.id, first, "maybe");
    expect((await lookup()).householdReplied).toBe(true);
  });

  it("loses a household reply that a host saved over with nothing of the household's left", async () => {
    const { bo, first, lookup, reply, statusOnly } = setUp();
    await reply(bo.id, first);
    await statusOnly(bo.id, first);
    expect((await lookup()).householdReplied).toBe(false);
  });

  it("counts a reply the household recorded for its plus-one", async () => {
    const { db, bo, first, lookup, reply } = setUp();
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Guest" });
    await reply(samId, first, { consentSource: "inviter_attested", plusOne: true });
    expect((await lookup()).householdReplied).toBe(true);
  });

  it("adds no field to the reply rows, and no organiser id anywhere", async () => {
    const { bo, first, second, lookup, reply, organiserReply } = setUp();
    await reply(bo.id, first);
    await organiserReply(bo.id, second);
    const claim = await lookup();
    expect(claim.rsvps).toHaveLength(2);
    for (const row of claim.rsvps) {
      expect(Object.keys(row).toSorted()).toEqual(
        [
          "dietary",
          "consentCurrent",
          "dietaryPresets",
          "eventId",
          "guestId",
          "status",
          "submittedBy",
        ].toSorted(),
      );
    }
    expect(JSON.stringify(claim)).not.toContain("osn-profile-host");
  });

  it("is carried by the session restore as well as the code entry", async () => {
    const { bo, first, run, reply } = setUp();
    await reply(bo.id, first);
    const restored = await run(claimService.restore(bo.familyId));
    expect(restored.householdReplied).toBe(true);
  });
});

describe("what the claim payload hides of the couple's questions and the answers", () => {
  const setUp = (tier: "ivory" | "gold" | "crimson" = "gold") => {
    const db = createDb(":memory:");
    seedDb(db);
    setTier(db, BOOTSTRAP_WEDDING_ID, tier);
    const bo = guestNamed(db, "Bo");
    const ada = guestNamed(db, "Ada");
    const now = Temporal.Now.instant();
    const question = {
      weddingId: BOOTSTRAP_WEDDING_ID,
      createdAt: now,
      updatedAt: now,
    };
    const meal = { ...question, kind: "meal", scope: "person", prompt: "Dinner?" } as const;
    db.insert(rsvpQuestions)
      .values([
        { ...meal, id: "rq_meal", eventId: RECEPTION_ID, sortOrder: 1, rev: 7 },
        {
          ...question,
          id: "rq_bus",
          eventId: RECEPTION_ID,
          kind: "yes_no",
          scope: "household",
          prompt: "Bus?",
          sortOrder: 0,
          rev: 3,
        },
        { ...meal, id: "rq_other_event", eventId: KITCHEN_TEA_ID },
      ])
      .run();
    const option = { questionId: "rq_meal", createdAt: now };
    db.insert(rsvpQuestionOptions)
      .values([
        { ...option, id: "rqo_fish", label: "Fish", sortOrder: 1 },
        { ...option, id: "rqo_beef", label: "Beef", sortOrder: 0 },
        { ...option, id: "rqo_lamb", label: "Lamb", sortOrder: 2, retiredAt: now },
      ])
      .run();
    const reply = {
      eventId: RECEPTION_ID,
      status: "attending",
      dietary: "",
      dietaryPresets: "",
      dietaryConsentAt: now,
      dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
      createdAt: now,
    } as const;
    const answer = { eventId: RECEPTION_ID, updatedAt: now } as const;
    for (const guest of [bo, ada]) {
      db.insert(rsvps)
        .values({ ...reply, id: `rsvp_${guest.id}`, guestId: guest.id })
        .run();
      db.insert(rsvpAnswers)
        .values({
          ...answer,
          questionId: "rq_meal",
          guestId: guest.id,
          optionId: "rqo_beef",
          answeredBy: "guest",
        })
        .run();
      db.insert(rsvpHouseholdAnswers)
        .values({
          ...answer,
          questionId: "rq_bus",
          familyId: guest.familyId,
          boolValue: true,
          answeredBy: "household",
        })
        .run();
    }
    const claim = () =>
      Effect.runPromise(
        claimService.lookup("TESTTWO-OAK-BB22").pipe(Effect.provideService(DbService, db)),
      );
    const seen = async () => (await claim()).answers?.map((a) => [a.questionId, a.guestId]);
    const boReply = (set: Partial<typeof rsvps.$inferInsert>) =>
      db.update(rsvps).set(set).where(eq(rsvps.guestId, bo.id)).run();
    return { db, bo, claim, seen, boReply };
  };

  it("shows live questions of the household's events only, in order, and its own answers only", async () => {
    const { bo, claim, seen } = setUp();
    const payload = await claim();
    expect(payload.events.map((e) => [e.id, e.questions])).toEqual([
      [HINDU_ID, []],
      [
        RECEPTION_ID,
        [
          {
            id: "rq_bus",
            kind: "yes_no",
            scope: "household",
            prompt: "Bus?",
            rev: 3,
            options: [],
          },
          {
            id: "rq_meal",
            kind: "meal",
            scope: "person",
            prompt: "Dinner?",
            rev: 7,
            options: [
              { id: "rqo_beef", label: "Beef" },
              { id: "rqo_fish", label: "Fish" },
            ],
          },
        ],
      ],
    ]);
    expect(await seen()).toEqual([
      ["rq_meal", bo.id],
      ["rq_bus", null],
    ]);
  });

  it("shows no question below gold, and the answers already given with what they answered", async () => {
    const { db, bo, claim } = setUp("ivory");
    const payload = await claim();
    for (const event of payload.events) expect(event).not.toHaveProperty("questions");
    expect(payload.answers).toEqual([
      {
        questionId: "rq_meal",
        eventId: RECEPTION_ID,
        guestId: bo.id,
        optionId: "rqo_beef",
        textValue: null,
        boolValue: null,
        optionRetired: false,
        retiredLabel: "Beef",
        asked: false,
        prompt: "Dinner?",
      },
      {
        questionId: "rq_bus",
        eventId: RECEPTION_ID,
        guestId: null,
        optionId: null,
        textValue: null,
        boolValue: true,
        optionRetired: false,
        asked: false,
        prompt: "Bus?",
      },
    ]);

    db.delete(rsvpAnswers).where(eq(rsvpAnswers.guestId, bo.id)).run();
    db.delete(rsvpHouseholdAnswers).where(eq(rsvpHouseholdAnswers.familyId, bo.familyId)).run();
    expect(await claim()).not.toHaveProperty("answers");

    setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
    const again = await claim();
    expect(again.answers).toEqual([]);
    expect(again.events.flatMap((e) => e.questions ?? [])).toHaveLength(2);
  });

  it("hides every answer while no reply holds consent to the copy that names answers", async () => {
    const { seen, boReply } = setUp();
    boReply({ dietaryConsentVersion: GUEST_DIETARY_CONSENT.version });
    expect(await seen()).toEqual([]);
    boReply({ dietaryConsentVersion: null, dietaryConsentAt: null });
    expect(await seen()).toEqual([]);
  });

  it("does not show the household's answer on a plus-one's consent alone", async () => {
    const { db, bo, seen, boReply } = setUp();
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    db.insert(rsvps)
      .values({
        id: "rsvp_sam",
        guestId: samId,
        eventId: RECEPTION_ID,
        status: "attending",
        dietaryConsentAt: Temporal.Now.instant(),
        dietaryConsentVersion: "inviter-2026-12-15",
        consentSource: "inviter_attested",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    boReply({ dietaryConsentVersion: null, dietaryConsentAt: null });
    expect(await seen()).toEqual([]);
  });

  it("marks a retired choice with its own label, and names no other retired option", async () => {
    const { db, claim } = setUp();
    db.update(rsvpQuestionOptions)
      .set({ retiredAt: Temporal.Now.instant() })
      .where(eq(rsvpQuestionOptions.id, "rqo_beef"))
      .run();
    const payload = await claim();
    expect(payload.answers?.[0]).toMatchObject({ optionRetired: true, retiredLabel: "Beef" });
    expect(payload.answers?.[1]).not.toHaveProperty("retiredLabel");
    expect(JSON.stringify(payload)).not.toContain("Lamb");
  });

  it("asks no retired question, and shows the answers to it with what they answered", async () => {
    const { db, claim } = setUp();
    db.update(rsvpQuestions)
      .set({ retiredAt: Temporal.Now.instant() })
      .where(eq(rsvpQuestions.id, "rq_bus"))
      .run();
    const payload = await claim();
    const reception = payload.events.find((e) => e.id === RECEPTION_ID);
    expect(reception?.questions?.map((q) => q.id)).toEqual(["rq_meal"]);
    expect(payload.answers).toEqual([
      expect.objectContaining({ questionId: "rq_meal", asked: true }),
      expect.objectContaining({ questionId: "rq_bus", asked: false, prompt: "Bus?" }),
    ]);
    expect(payload.answers?.[0]).not.toHaveProperty("prompt");
    expect(payload.answers?.[0]).not.toHaveProperty("retiredLabel");
  });
});

describe("plus-ones in the organiser household counts", () => {
  it("counts a named plus-one in their household, and a permission alone not at all", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const run = <A, E>(eff: Effect.Effect<A, E, DbService>) =>
      Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));
    const bo = guestNamed(db, "Bo");
    const count = async () =>
      (await run(claimService.getAllHouseholds(BOOTSTRAP_WEDDING_ID))).find(
        (h) => h.familyId === bo.familyId,
      )!.guestCount;
    const before = await count();

    allowPlusOne(db, bo.id);
    expect(await count()).toBe(before);

    seedPlusOne(db, bo.id, { firstName: "Sam" });
    expect(await count()).toBe(before + 1);
  });
});

describe("withPlusOnesAfterInviters", () => {
  const m = (guestId: string, plusOneOf: string | null = null) => ({ guestId, plusOneOf });

  it("keeps a plus-one whose inviter is not in the list, where it was", () => {
    const out = withPlusOnesAfterInviters([m("a"), m("p", "gone"), m("b"), m("q", "a")]);
    expect(out.map((x) => x.guestId)).toEqual(["a", "q", "p", "b"]);
  });

  it("leaves a household with no plus-one as it is", () => {
    const members = [m("a"), m("b")];
    expect(withPlusOnesAfterInviters(members)).toEqual(members);
  });
});

describe("decodePalette", () => {
  it("keeps swatches whose colour is on the allow-list", () => {
    const raw = JSON.stringify([
      { name: "Blush", color: "#f4c2c2" },
      { name: "Marigold", color: "oklch(76% 0.15 75)" },
    ]);
    expect(decodePalette(raw)).toEqual({
      palette: [
        { name: "Blush", color: "#f4c2c2" },
        { name: "Marigold", color: "oklch(76% 0.15 75)" },
      ],
      malformed: false,
    });
  });

  it("drops a stored swatch whose colour is not a colour, so no renderer ever sees it", () => {
    const raw = JSON.stringify([
      { name: "Blue", color: "url(https://attacker.example/p.gif)" },
      { name: "Gold", color: "gold" },
      { name: "Sage", color: "#b2ac88" },
    ]);
    expect(decodePalette(raw)).toEqual({
      palette: [{ name: "Sage", color: "#b2ac88" }],
      malformed: false,
    });
  });
});

describe("claimService.lookup — a household invited to many events", () => {
  it("binds the household's event ids as one parameter, however many there are", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const [family] = db
      .select()
      .from(families)
      .where(eq(families.publicId, "TESTONE-IVY-AA11"))
      .all();
    const [ada] = db.select().from(guests).where(eq(guests.familyId, family!.id)).all();
    const extra = Array.from({ length: 120 }, (_, i) => `evt_bulk_${i}`);
    for (const [i, id] of extra.entries()) {
      db.insert(eventsTable)
        .values({
          id,
          weddingId: family!.weddingId,
          slug: `bulk-${i}`,
          name: `Bulk ${i}`,
          description: "",
          startAt: "2027-01-01T16:00:00+10:00",
          endAt: "2027-01-01T22:00:00+10:00",
          timezone: "Australia/Sydney",
          sortOrder: 100 + i,
        })
        .run();
      db.insert(guestEvents).values({ guestId: ada!.id, eventId: id }).run();
    }

    const statements = recordStatements(db);
    const result = await Effect.runPromise(
      claimService.lookup("TESTONE-IVY-AA11").pipe(Effect.provideService(DbService, db)),
    );

    expect(result.events.map((e) => e.id)).toEqual(expect.arrayContaining(extra));
    const reads = statements.filter(
      (s) => s.sql.includes('from "events" where') && s.sql.includes('"events"."id" in ('),
    );
    expect(reads).toHaveLength(1);
    expect(boundParameterCount(reads[0]!.sql)).toBe(2);
  });
});
