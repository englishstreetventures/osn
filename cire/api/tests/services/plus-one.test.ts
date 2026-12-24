import { beforeEach, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  guestEvents,
  guests,
  rsvpAnswers,
  rsvpChanges,
  rsvpHouseholdAnswers,
  rsvpQuestions,
  rsvps,
  weddings,
} from "@cire/db";
import { events as eventsData } from "@cire/db/seed";
import { GUEST_RSVP_CONSENT } from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { and, eq, isNotNull } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import type { Db } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { hostCodeService } from "../../src/services/host-code";
import { buildCreatePlusOne, plusOneService } from "../../src/services/plus-one";
import { BASE_GUEST_CAP } from "../../src/services/tiers";
import { beforeStatement, recordStatements, setTier } from "../test-helpers";
import { instantOf } from "../test-helpers/instant";
import {
  allowPlusOne,
  eventIdsOf,
  fillToCap,
  guestNamed,
  seedPlusOne,
} from "../test-helpers/plus-one";

let db: TestDb;

beforeEach(() => {
  db = createDb(":memory:");
  seedDb(db);
});

const run = <A, E>(eff: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));

const tagOf = <A, E extends { _tag: string }>(eff: Effect.Effect<A, E, DbService>) =>
  run(eff.pipe(Effect.match({ onFailure: (e) => e._tag, onSuccess: () => "ok" })));

const failureOf = <A, E extends object>(eff: Effect.Effect<A, E, DbService>) =>
  run(
    eff.pipe(
      Effect.match({ onFailure: (e): unknown => ({ ...e }), onSuccess: (): unknown => "ok" }),
    ),
  );

function changeLog() {
  return db
    .select({
      weddingId: rsvpChanges.weddingId,
      familyId: rsvpChanges.familyId,
      guestId: rsvpChanges.guestId,
      eventId: rsvpChanges.eventId,
      kind: rsvpChanges.kind,
    })
    .from(rsvpChanges)
    .orderBy(rsvpChanges.seq)
    .all();
}

function plusOnesOf(inviterId: string) {
  return db.select().from(guests).where(eq(guests.plusOneOfGuestId, inviterId)).all();
}

const allowedOf = (guestId: string) =>
  db.select({ a: guests.plusOneAllowed }).from(guests).where(eq(guests.id, guestId)).get()?.a;

function confirmedIn(familyId: string) {
  return db
    .select({ guestId: guests.id, firstName: guests.firstName, lastName: guests.lastName })
    .from(guests)
    .where(and(eq(guests.familyId, familyId), isNotNull(guests.plusOneOfGuestId)))
    .all();
}

describe("plusOneService.save", () => {
  it("names a plus-one in the inviter's household, invited to the inviter's events", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);

    const result = await run(
      plusOneService.save(bo.familyId, bo.id, { firstName: "  Sam ", lastName: " Guest " }),
    );

    expect(result.created).toBe(true);
    expect(result.plusOne.firstName).toBe("Sam");
    expect(result.plusOne.lastName).toBe("Guest");
    expect(result.plusOne.plusOneOf).toBe(bo.id);
    expect(result.plusOne.eventIds.toSorted()).toEqual(eventIdsOf(db, bo.id));

    const [row] = plusOnesOf(bo.id);
    expect(row).toMatchObject({
      id: result.plusOne.guestId,
      familyId: bo.familyId,
      source: "manual",
      plusOneAllowed: false,
      sortOrder: bo.sortOrder,
    });
    expect(eventIdsOf(db, row!.id)).toEqual(eventIdsOf(db, bo.id));
  });

  it("renames the existing plus-one instead of naming a second", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    const first = await run(
      plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" }),
    );
    const second = await run(
      plusOneService.save(bo.familyId, bo.id, { firstName: "Samira", lastName: "Khan" }),
    );

    expect(second.created).toBe(false);
    expect(second.plusOne.guestId).toBe(first.plusOne.guestId);
    expect(plusOnesOf(bo.id)).toHaveLength(1);
    expect(plusOnesOf(bo.id)[0]).toMatchObject({ firstName: "Samira", lastName: "Khan" });
  });

  it("refuses a guest without permission", async () => {
    const bo = guestNamed(db, "Bo");
    expect(
      await tagOf(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" })),
    ).toBe("PlusOneNotAllowed");
    expect(plusOnesOf(bo.id)).toHaveLength(0);
  });

  it("refuses a guest from another household", async () => {
    const bo = guestNamed(db, "Bo");
    const ada = guestNamed(db, "Ada");
    allowPlusOne(db, bo.id);
    expect(
      await tagOf(plusOneService.save(ada.familyId, bo.id, { firstName: "Sam", lastName: "" })),
    ).toBe("PlusOneGuestNotFound");
  });

  it("refuses a plus-one bringing a plus-one", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    allowPlusOne(db, samId);
    expect(
      await tagOf(plusOneService.save(bo.familyId, samId, { firstName: "Pat", lastName: "" })),
    ).toBe("PlusOneCannotInvite");
  });

  it("refuses the host preview household", async () => {
    const now = new Date();
    db.insert(families)
      .values({
        id: "fam_host",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "HOST-TEST-0001",
        familyName: "Host",
        kind: "host",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guests)
      .values({
        id: "g_host",
        familyId: "fam_host",
        firstName: "Host",
        plusOneAllowed: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    expect(
      await tagOf(plusOneService.save("fam_host", "g_host", { firstName: "Sam", lastName: "" })),
    ).toBe("PlusOnePreview");
  });

  it("refuses once the RSVP deadline has passed", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    db.update(weddings)
      .set({ rsvpDeadline: "2000-01-01", rsvpDeadlineTimezone: "UTC" })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    expect(
      await tagOf(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" })),
    ).toBe("PlusOneRsvpClosed");
  });

  it("refuses a household whose row is gone", async () => {
    expect(
      await tagOf(
        plusOneService.save("fam_missing", "g_missing", { firstName: "S", lastName: "" }),
      ),
    ).toBe("PlusOneHouseholdGone");
  });

  it("counts a new plus-one against the guest cap", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    const now = new Date();
    db.insert(families)
      .values({
        id: "fam_fill",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "FILL-0001",
        familyName: "Filler",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const current = db
      .select({ id: guests.id })
      .from(guests)
      .innerJoin(families, eq(guests.familyId, families.id))
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
      .all().length;
    for (let i = current; i < BASE_GUEST_CAP; i++) {
      db.insert(guests)
        .values({
          id: `g_fill_${i}`,
          familyId: "fam_fill",
          firstName: `Filler${i}`,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    setTier(db, BOOTSTRAP_WEDDING_ID, "ivory");

    expect(
      await tagOf(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" })),
    ).toBe("CapacityExceeded");
    expect(plusOnesOf(bo.id)).toHaveLength(0);
  });
});

describe("plusOneService.save — a household rename", () => {
  const giveDietary = (guestId: string) =>
    db
      .insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId,
        eventId: eventsData.hindu.id,
        status: "attending",
        dietary: "No sesame",
        dietaryPresets: "nuts,other",
        dietaryConsentAt: Temporal.Now.instant(),
        dietaryConsentVersion: "inviter-2026-09-27",
        consentSource: "inviter_attested",
        createdAt: Temporal.Now.instant(),
      })
      .run();
  const replyOf = (guestId: string) =>
    db
      .select({
        status: rsvps.status,
        dietary: rsvps.dietary,
        dietaryPresets: rsvps.dietaryPresets,
        dietaryConsentAt: rsvps.dietaryConsentAt,
        dietaryConsentVersion: rsvps.dietaryConsentVersion,
      })
      .from(rsvps)
      .where(eq(rsvps.guestId, guestId))
      .get();

  it("clears the plus-one's dietary answers and consent record, and keeps the status", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    giveDietary(samId);

    const result = await run(
      plusOneService.save(bo.familyId, bo.id, { firstName: "Alex", lastName: "" }),
    );

    expect(result).toMatchObject({ created: false, dietaryCleared: true });
    expect(plusOnesOf(bo.id)[0]).toMatchObject({ firstName: "Alex" });
    expect(replyOf(samId)).toEqual({
      status: "attending",
      dietary: "",
      dietaryPresets: "",
      dietaryConsentAt: null,
      dietaryConsentVersion: null,
    });
  });

  it("clears only the plus-one's answers when their household renames them, and none when an organiser does", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const now = new Date();
    db.insert(rsvpQuestions)
      .values({
        id: "rq_song",
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId: eventsData.hindu.id,
        kind: "text",
        scope: "person",
        prompt: "A song?",
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
      })
      .run();
    db.insert(rsvpAnswers)
      .values(
        [bo.id, samId].map((guestId) => ({
          questionId: "rq_song",
          eventId: eventsData.hindu.id,
          guestId,
          textValue: "ABBA",
          answeredBy: "household" as const,
          updatedAt: instantOf(now),
        })),
      )
      .run();
    const answered = () =>
      db
        .select({ guestId: rsvpAnswers.guestId })
        .from(rsvpAnswers)
        .all()
        .map((a) => a.guestId)
        .toSorted();
    const save = (firstName: string) =>
      run(plusOneService.save(bo.familyId, bo.id, { firstName, lastName: "" }));

    const renamed = () =>
      run(
        plusOneService.renameAsOrganiser({
          weddingId: BOOTSTRAP_WEDDING_ID,
          inviterGuestId: bo.id,
          name: { firstName: "Samuel", lastName: "" },
        }),
      );
    const plusOne = expect.objectContaining({ guestId: samId, firstName: "Samuel" });
    const kept = { dietaryCleared: false, answersCleared: false };
    expect(await renamed()).toEqual({ plusOne, changed: true, ...kept });
    expect(await renamed()).toEqual({ plusOne, changed: false, ...kept });
    expect(answered()).toEqual([bo.id, samId].toSorted());
    expect((await save("Samuel")).answersCleared).toBe(false);
    expect(answered()).toEqual([bo.id, samId].toSorted());

    expect(await save("Alex")).toMatchObject({ answersCleared: true, dietaryCleared: false });
    expect(answered()).toEqual([bo.id]);
    expect((await save("Robin")).answersCleared).toBe(false);
  });

  it("clears a host's record that stands alone, and says no dietary answer went", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: samId,
        eventId: eventsData.hindu.id,
        status: "attending",
        hostAttestedAt: Temporal.Now.instant(),
        hostAttestedVersion: "organiser-plus-one-2026-12-15",
        hostAttestedByOsnProfileId: "usr_cohost",
        createdAt: Temporal.Now.instant(),
      })
      .run();

    const result = await run(
      plusOneService.save(bo.familyId, bo.id, { firstName: "Alex", lastName: "" }),
    );

    expect(result).toMatchObject({ dietaryCleared: false });
    expect(db.select().from(rsvps).where(eq(rsvps.guestId, samId)).get()).toMatchObject({
      status: "attending",
      hostAttestedAt: null,
      hostAttestedVersion: null,
      hostAttestedByOsnProfileId: null,
    });
  });

  it("clears both consent records, and the hosts they named", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: samId,
        eventId: eventsData.hindu.id,
        status: "attending",
        dietary: "No sesame",
        dietaryConsentAt: Temporal.Now.instant(),
        dietaryConsentVersion: "organiser-plus-one-2026-10-01",
        consentSource: "organiser_attested",
        recordedByOsnProfileId: "usr_cohost",
        dietaryAttestedByOsnProfileId: "usr_cohost",
        hostAttestedAt: Temporal.Now.instant(),
        hostAttestedVersion: "organiser-plus-one-2026-12-15",
        hostAttestedByOsnProfileId: "usr_cohost",
        createdAt: Temporal.Now.instant(),
      })
      .run();

    await run(plusOneService.save(bo.familyId, bo.id, { firstName: "Alex", lastName: "" }));

    const row = db
      .select({
        attestedBy: rsvps.dietaryAttestedByOsnProfileId,
        recordedBy: rsvps.recordedByOsnProfileId,
        hostAt: rsvps.hostAttestedAt,
        hostVersion: rsvps.hostAttestedVersion,
        hostBy: rsvps.hostAttestedByOsnProfileId,
      })
      .from(rsvps)
      .where(eq(rsvps.guestId, samId))
      .get();
    expect(row).toEqual({
      attestedBy: null,
      recordedBy: "usr_cohost",
      hostAt: null,
      hostVersion: null,
      hostBy: null,
    });
  });

  it("clears nothing, and says so, when the name does not change", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Guest" });
    giveDietary(samId);

    const result = await run(
      plusOneService.save(bo.familyId, bo.id, { firstName: " Sam ", lastName: "Guest" }),
    );

    expect(result.dietaryCleared).toBe(false);
    expect(replyOf(samId)?.dietary).toBe("No sesame");
  });

  it("writes only the replies that hold something to clear", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    giveDietary(samId);
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: samId,
        eventId: eventsData.reception.id,
        status: "declined",
        dietary: "",
        dietaryPresets: "",
        consentSource: "inviter_attested",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    db.$client.run("create temp table rsvp_writes (n integer not null)");
    db.$client.run("insert into rsvp_writes values (0)");
    db.$client.run(
      "create temp trigger count_rsvp_writes after update on rsvps begin update rsvp_writes set n = n + 1; end",
    );

    await run(plusOneService.save(bo.familyId, bo.id, { firstName: "Alex", lastName: "" }));

    expect(db.$client.query("select n from rsvp_writes").get()).toEqual({ n: 1 });
    expect(replyOf(samId)?.dietary).toBe("");
  });

  it("leaves another guest's dietary answers alone", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    giveDietary(samId);
    giveDietary(bo.id);

    await run(plusOneService.save(bo.familyId, bo.id, { firstName: "Alex", lastName: "" }));

    expect(replyOf(bo.id)?.dietary).toBe("No sesame");
  });

  it("clears nothing on naming a new plus-one", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    const result = await run(
      plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" }),
    );
    expect(result).toMatchObject({ created: true, dietaryCleared: false });
  });

  it("answers not-found, and names nobody, when the plus-one goes between the read and the rename", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    giveDietary(samId);
    const client = db.$client;
    const prepare = client.prepare.bind(client);
    Object.defineProperty(client, "query", {
      configurable: true,
      value: (sql: string) => {
        if (sql.startsWith('update "rsvps"')) prepare("delete from guests where id = ?").run(samId);
        return prepare(sql);
      },
    });

    expect(
      await tagOf(plusOneService.save(bo.familyId, bo.id, { firstName: "Alex", lastName: "" })),
    ).toBe("PlusOneGuestNotFound");
    expect(db.select().from(guests).where(eq(guests.firstName, "Alex")).all()).toEqual([]);
    expect(changeLog()).toEqual([]);
  });

  it("clears a reply given between the read and the rename", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const client = db.$client;
    const prepare = client.prepare.bind(client);
    let raced = false;
    Object.defineProperty(client, "query", {
      configurable: true,
      value: (sql: string) => {
        if (!raced && (sql.startsWith('update "rsvps"') || sql.startsWith('update "guests"'))) {
          raced = true;
          giveDietary(samId);
        }
        return prepare(sql);
      },
    });

    await run(plusOneService.save(bo.familyId, bo.id, { firstName: "Alex", lastName: "" }));

    expect(raced).toBe(true);
    expect(replyOf(samId)).toMatchObject({ dietary: "", dietaryConsentVersion: null });
  });

  it("clears nothing, and says so, when the same rename landed first", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    giveDietary(samId);
    const now = new Date();
    db.insert(rsvpQuestions)
      .values({
        id: "rq_song",
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId: eventsData.hindu.id,
        kind: "text",
        scope: "person",
        prompt: "A song?",
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
      })
      .run();
    const song = {
      questionId: "rq_song",
      eventId: eventsData.hindu.id,
      guestId: samId,
      answeredBy: "household" as const,
      updatedAt: instantOf(now),
    };
    db.insert(rsvpAnswers)
      .values({ ...song, textValue: "Sam's song" })
      .run();
    beforeStatement(db, /^update "rsvps" set "dietary"/, () => {
      db.update(guests).set({ firstName: "Alex" }).where(eq(guests.id, samId)).run();
      db.update(rsvpAnswers).set({ textValue: "Alex's song" }).run();
    });

    const result = await run(
      plusOneService.save(bo.familyId, bo.id, { firstName: "Alex", lastName: "" }),
    );

    expect(result).toMatchObject({
      plusOne: { guestId: samId, firstName: "Alex" },
      dietaryCleared: false,
      answersCleared: false,
    });
    expect(replyOf(samId)?.dietary).toBe("No sesame");
    expect(db.select().from(rsvpAnswers).all()).toEqual([
      expect.objectContaining({ textValue: "Alex's song" }),
    ]);
    expect(changeLog()).toEqual([]);
  });

  it("keeps the answers when an organiser corrects the name", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sma" });
    giveDietary(samId);

    await run(
      plusOneService.renameAsOrganiser({
        weddingId: BOOTSTRAP_WEDDING_ID,
        inviterGuestId: bo.id,
        name: { firstName: "Sam", lastName: "" },
      }),
    );

    expect(replyOf(samId)?.dietaryConsentVersion).toBe("inviter-2026-09-27");
    expect(replyOf(samId)?.dietary).toBe("No sesame");
  });
});

describe("buildCreatePlusOne — the double submit", () => {
  it("writes nothing and copies no invitation when the inviter already has a plus-one", async () => {
    const bo = guestNamed(db, "Bo");
    const winner = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const statements = buildCreatePlusOne(db, {
      newId: "g_loser",
      inviterGuestId: bo.id,
      familyId: bo.familyId,
      weddingId: BOOTSTRAP_WEDDING_ID,
      sortOrder: bo.sortOrder,
      name: { firstName: "Pat", lastName: "" },
      now: new Date(),
    });
    for (const stmt of statements) await stmt;

    expect(plusOnesOf(bo.id).map((g) => g.id)).toEqual([winner]);
    expect(db.select().from(guestEvents).where(eq(guestEvents.guestId, "g_loser")).all()).toEqual(
      [],
    );
    expect(changeLog()).toEqual([]);
  });
});

describe("buildCreatePlusOne — the rules checked inside the insert", () => {
  function create(inviter: { id: string; familyId: string; sortOrder: number }, newId: string) {
    return buildCreatePlusOne(db, {
      newId,
      inviterGuestId: inviter.id,
      familyId: inviter.familyId,
      weddingId: BOOTSTRAP_WEDDING_ID,
      sortOrder: inviter.sortOrder,
      name: { firstName: "Pat", lastName: "" },
      now: new Date(),
    });
  }

  it("writes nothing for an inviter whose permission is off", async () => {
    const bo = guestNamed(db, "Bo");
    for (const stmt of create(bo, "g_new")) await stmt;
    expect(plusOnesOf(bo.id)).toEqual([]);
    expect(db.select().from(guestEvents).where(eq(guestEvents.guestId, "g_new")).all()).toEqual([]);
  });

  it("writes nothing when the wedding has no room for one more guest", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    fillToCap(db);
    for (const stmt of create(bo, "g_new")) await stmt;
    expect(plusOnesOf(bo.id)).toEqual([]);
  });

  it("writes nothing for an inviter outside the named household", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    for (const stmt of create({ ...bo, familyId: "fam_other" }, "g_new")) await stmt;
    expect(plusOnesOf(bo.id)).toEqual([]);
  });

  it("writes the plus-one with the fields `.values()` would have written", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    for (const stmt of create(bo, "g_new")) await stmt;
    const [row] = plusOnesOf(bo.id);
    expect(row).toMatchObject({
      id: "g_new",
      familyId: bo.familyId,
      firstName: "Pat",
      lastName: "",
      nickname: null,
      sortOrder: bo.sortOrder,
      externalId: null,
      source: "manual",
      plusOneAllowed: false,
      plusOneOfGuestId: bo.id,
    });
    expect(row!.createdAt).toBeInstanceOf(Date);
    expect(eventIdsOf(db, "g_new")).toEqual(eventIdsOf(db, bo.id));
  });
});

describe("plusOneService.save — the rules change after the lookup, before the write", () => {
  function beforeCreateWrite(stage: () => void): void {
    const client = db.$client;
    const prepare = client.prepare.bind(client);
    let staged = false;
    Object.defineProperty(client, "query", {
      configurable: true,
      value: (sql: string) => {
        if (!staged && sql.startsWith('insert into "guests"')) {
          staged = true;
          stage();
        }
        return prepare(sql);
      },
    });
  }

  it("refuses when the permission was turned off, and names no one", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    beforeCreateWrite(() => {
      db.update(guests).set({ plusOneAllowed: false }).where(eq(guests.id, bo.id)).run();
    });
    expect(
      await tagOf(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" })),
    ).toBe("PlusOneNotAllowed");
    expect(plusOnesOf(bo.id)).toEqual([]);
  });

  it("refuses when the last place under the cap was taken, and names no one", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    beforeCreateWrite(() => fillToCap(db));
    expect(
      await tagOf(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" })),
    ).toBe("CapacityExceeded");
    expect(plusOnesOf(bo.id)).toEqual([]);
  });

  it("answers as any request would when the household went meanwhile", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    beforeCreateWrite(() => {
      db.delete(families).where(eq(families.id, bo.familyId)).run();
    });
    expect(
      await tagOf(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" })),
    ).toBe("PlusOneHouseholdGone");
  });

  it("names the plus-one past the Ivory cap once the wedding is on Gold", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    fillToCap(db);
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    const result = await run(
      plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" }),
    );
    expect(result.created).toBe(true);
    expect(plusOnesOf(bo.id)).toHaveLength(1);
  });
});

describe("plusOneService.remove", () => {
  it("removes the plus-one with their replies and invitations", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    db.insert(rsvps)
      .values({
        id: "r_sam",
        guestId: samId,
        eventId: eventsData.hindu.id,
        status: "attending",
        consentSource: "inviter_attested",
        createdAt: Temporal.Now.instant(),
      })
      .run();

    expect(await run(plusOneService.remove(bo.familyId, bo.id))).toEqual({ removed: true });
    expect(plusOnesOf(bo.id)).toHaveLength(0);
    expect(db.select().from(rsvps).where(eq(rsvps.guestId, samId)).all()).toEqual([]);
    expect(eventIdsOf(db, samId)).toEqual([]);
    expect(guestNamed(db, "Bo").id).toBe(bo.id);
  });

  it("takes the household's answers at an event where the plus-one was the only one coming, by either side's removal, and no others", async () => {
    const bo = guestNamed(db, "Bo");
    const cleo = guestNamed(db, "Cleo");
    const ada = guestNamed(db, "Ada");
    const [hindu, reception] = [eventsData.hindu.id, eventsData.reception.id];
    const now = new Date();
    db.delete(guestEvents)
      .where(eq(guestEvents.guestId, guestNamed(db, "Dot").id))
      .run();
    db.insert(rsvpQuestions)
      .values(
        [hindu, reception].map((eventId) => ({
          id: `rq_${eventId}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          eventId,
          kind: "yes_no" as const,
          scope: "household" as const,
          prompt: "Bus?",
          createdAt: instantOf(now),
          updatedAt: instantOf(now),
        })),
      )
      .run();
    const consent = {
      dietaryConsentAt: instantOf(now),
      dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
      createdAt: instantOf(now),
    };
    const recordsAt = (eventId: string) =>
      db
        .select({ version: rsvps.dietaryConsentVersion })
        .from(rsvps)
        .where(eq(rsvps.eventId, eventId))
        .all()
        .map((r) => r.version);
    const removals: (() => Effect.Effect<unknown, unknown, DbService>)[] = [
      () => plusOneService.remove(bo.familyId, bo.id),
      () =>
        plusOneService.setGuestPermission({
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: bo.id,
          allowed: false,
          removePlusOnes: confirmedIn(bo.familyId),
        }),
      () =>
        plusOneService.setHouseholdPermission({
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: bo.familyId,
          allowed: false,
          removePlusOnes: confirmedIn(bo.familyId),
        }),
    ];
    for (const remove of removals) {
      const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
      db.delete(rsvps).run();
      db.delete(rsvpHouseholdAnswers).run();
      const reply = (guestId: string, eventId: string, status: "attending" | "declined") => ({
        id: `r_${guestId}_${eventId}`,
        guestId,
        eventId,
        status,
        ...consent,
      });
      db.insert(rsvps)
        .values([
          reply(samId, hindu, "attending"),
          reply(bo.id, hindu, "declined"),
          reply(cleo.id, hindu, "declined"),
          reply(samId, reception, "attending"),
          reply(bo.id, reception, "declined"),
        ])
        .run();
      db.insert(rsvpHouseholdAnswers)
        .values(
          [
            [bo.familyId, hindu],
            [bo.familyId, reception],
            [ada.familyId, hindu],
          ].map(([familyId, eventId]) => ({
            questionId: `rq_${eventId}`,
            eventId: eventId!,
            familyId: familyId!,
            boolValue: true,
            answeredBy: "household" as const,
            updatedAt: instantOf(now),
          })),
        )
        .run();

      await run(remove());

      expect(plusOnesOf(bo.id)).toEqual([]);
      expect(
        db
          .select()
          .from(rsvpHouseholdAnswers)
          .all()
          .map((a) => `${a.familyId} ${a.eventId}`)
          .toSorted(),
      ).toEqual([`${bo.familyId} ${reception}`, `${ada.familyId} ${hindu}`].toSorted());
      expect(recordsAt(hindu)).toEqual([null, null]);
      expect(recordsAt(reception)).toEqual([GUEST_RSVP_CONSENT.version]);
    }
  });

  it("takes a household's answer no member's reply holds consent for, though a member is coming", async () => {
    const bo = guestNamed(db, "Bo");
    const now = new Date();
    const reception = eventsData.reception.id;
    db.insert(rsvpQuestions)
      .values({
        id: "rq_bus",
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId: reception,
        kind: "yes_no",
        scope: "household",
        prompt: "Bus?",
        createdAt: instantOf(now),
        updatedAt: instantOf(now),
      })
      .run();
    for (const version of [null, GUEST_RSVP_CONSENT.version]) {
      seedPlusOne(db, bo.id, { firstName: "Sam" });
      db.delete(rsvps).run();
      db.delete(rsvpHouseholdAnswers).run();
      db.insert(rsvps)
        .values({
          id: "r_bo",
          guestId: bo.id,
          eventId: reception,
          status: "attending",
          dietaryConsentVersion: version,
          dietaryConsentAt: version === null ? null : instantOf(now),
          createdAt: instantOf(now),
        })
        .run();
      db.insert(rsvpHouseholdAnswers)
        .values({
          questionId: "rq_bus",
          eventId: reception,
          familyId: bo.familyId,
          boolValue: true,
          answeredBy: "household",
          updatedAt: instantOf(now),
        })
        .run();
      await run(plusOneService.remove(bo.familyId, bo.id));
      expect(db.select().from(rsvpHouseholdAnswers).all()).toHaveLength(version === null ? 0 : 1);
    }
  });

  it("refuses once the RSVP deadline has passed", async () => {
    const bo = guestNamed(db, "Bo");
    seedPlusOne(db, bo.id, { firstName: "Sam" });
    db.update(weddings)
      .set({ rsvpDeadline: "2000-01-01" })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    expect(await tagOf(plusOneService.remove(bo.familyId, bo.id))).toBe("PlusOneRsvpClosed");
    expect(plusOnesOf(bo.id)).toHaveLength(1);
  });
});

describe("plusOneService.setGuestPermission", () => {
  it("turns one guest's permission on and off", async () => {
    const bo = guestNamed(db, "Bo");
    const on = await run(
      plusOneService.setGuestPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: bo.id,
        allowed: true,
        removePlusOnes: [],
      }),
    );
    expect(on).toEqual({ guestId: bo.id, plusOneAllowed: true, plusOneRemoved: false });
    const allowed = () =>
      db.select({ a: guests.plusOneAllowed }).from(guests).where(eq(guests.id, bo.id)).get()?.a;
    expect(allowed()).toBe(true);

    await run(
      plusOneService.setGuestPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: bo.id,
        allowed: false,
        removePlusOnes: [],
      }),
    );
    expect(allowed()).toBe(false);
  });

  it("refuses to turn it off over a named plus-one unless they are confirmed for removal", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Lee" });
    const input = { weddingId: BOOTSTRAP_WEDDING_ID, guestId: bo.id, allowed: false };

    expect(
      await failureOf(plusOneService.setGuestPermission({ ...input, removePlusOnes: [] })),
    ).toEqual({
      _tag: "PlusOneNamed",
      named: 1,
    });
    expect(plusOnesOf(bo.id)).toHaveLength(1);
    expect(allowedOf(bo.id)).toBe(true);

    const result = await run(
      plusOneService.setGuestPermission({
        ...input,
        removePlusOnes: [{ guestId: samId, firstName: "Sam", lastName: "Lee" }],
      }),
    );
    expect(result).toEqual({ guestId: bo.id, plusOneAllowed: false, plusOneRemoved: true });
    expect(plusOnesOf(bo.id)).toHaveLength(0);
    expect(allowedOf(bo.id)).toBe(false);
  });

  it("refuses a plus-one's own row", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    expect(
      await tagOf(
        plusOneService.setGuestPermission({
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: samId,
          allowed: true,
          removePlusOnes: [],
        }),
      ),
    ).toBe("PlusOneCannotInvite");
  });

  it("refuses a guest of another wedding", async () => {
    const bo = guestNamed(db, "Bo");
    expect(
      await tagOf(
        plusOneService.setGuestPermission({
          weddingId: "wed_other",
          guestId: bo.id,
          allowed: true,
          removePlusOnes: [],
        }),
      ),
    ).toBe("PlusOneGuestNotFound");
  });
});

describe("plusOneService.setHouseholdPermission", () => {
  it("sets every member's permission and skips the household's plus-ones", async () => {
    const bo = guestNamed(db, "Bo");
    const cleo = guestNamed(db, "Cleo");
    const samId = seedPlusOne(db, cleo.id, { firstName: "Sam" });

    const result = await run(
      plusOneService.setHouseholdPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: bo.familyId,
        allowed: true,
        removePlusOnes: [],
      }),
    );
    expect(result).toEqual({
      familyId: bo.familyId,
      plusOneAllowed: true,
      guestsUpdated: 3,
      plusOnesRemoved: 0,
    });
    const rows = db
      .select({ id: guests.id, allowed: guests.plusOneAllowed })
      .from(guests)
      .where(eq(guests.familyId, bo.familyId))
      .all();
    for (const row of rows) expect(row.allowed).toBe(row.id !== samId);
  });

  it("refuses to turn it off over named plus-ones unless they are confirmed for removal", async () => {
    const bo = guestNamed(db, "Bo");
    seedPlusOne(db, bo.id, { firstName: "Sam" });
    seedPlusOne(db, guestNamed(db, "Cleo").id, { firstName: "Pat" });
    const input = { weddingId: BOOTSTRAP_WEDDING_ID, familyId: bo.familyId, allowed: false };

    expect(
      await failureOf(plusOneService.setHouseholdPermission({ ...input, removePlusOnes: [] })),
    ).toEqual({ _tag: "PlusOneNamed", named: 2 });

    const result = await run(
      plusOneService.setHouseholdPermission({ ...input, removePlusOnes: confirmedIn(bo.familyId) }),
    );
    expect(result.plusOnesRemoved).toBe(2);
    expect(
      db
        .select()
        .from(guests)
        .where(and(eq(guests.familyId, bo.familyId), isNotNull(guests.plusOneOfGuestId)))
        .all(),
    ).toEqual([]);
  });

  it("refuses a household of another wedding", async () => {
    const bo = guestNamed(db, "Bo");
    expect(
      await tagOf(
        plusOneService.setHouseholdPermission({
          weddingId: "wed_other",
          familyId: bo.familyId,
          allowed: true,
          removePlusOnes: [],
        }),
      ),
    ).toBe("PlusOneFamilyNotFound");
  });
});

describe("plusOneService — a removal the organiser was not shown", () => {
  const off = (
    guestId: string,
    removePlusOnes: { guestId: string; firstName: string; lastName: string }[],
  ) =>
    plusOneService.setGuestPermission({
      weddingId: BOOTSTRAP_WEDDING_ID,
      guestId,
      allowed: false,
      removePlusOnes,
    });
  const householdOff = (
    familyId: string,
    removePlusOnes: { guestId: string; firstName: string; lastName: string }[],
  ) =>
    plusOneService.setHouseholdPermission({
      weddingId: BOOTSTRAP_WEDDING_ID,
      familyId,
      allowed: false,
      removePlusOnes,
    });

  it("one guest: refuses when the plus-one was replaced by someone new", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const shown = confirmedIn(bo.familyId);
    db.delete(guests).where(eq(guests.id, samId)).run();
    const kitId = seedPlusOne(db, bo.id, { firstName: "Kit" });

    expect(await failureOf(off(bo.id, shown))).toEqual({ _tag: "PlusOneNamed", named: 1 });
    expect(plusOnesOf(bo.id).map((g) => g.id)).toEqual([kitId]);
    expect(allowedOf(bo.id)).toBe(true);
  });

  it("one guest: refuses when the same row was renamed", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Lee" });
    const shown = confirmedIn(bo.familyId);
    db.update(guests).set({ firstName: "Kit", lastName: "Ng" }).where(eq(guests.id, samId)).run();

    expect(await failureOf(off(bo.id, shown))).toEqual({ _tag: "PlusOneNamed", named: 1 });
    expect(plusOnesOf(bo.id)).toMatchObject([{ id: samId, firstName: "Kit" }]);
    expect(allowedOf(bo.id)).toBe(true);
  });

  it("compares each half of the name exactly", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Lee" });
    for (const [firstName, lastName] of [
      ["sam", "Lee"],
      ["Sam ", "Lee"],
      ["Sam", ""],
      ["Sam Lee", ""],
    ] as const) {
      expect(await failureOf(off(bo.id, [{ guestId: samId, firstName, lastName }]))).toEqual({
        _tag: "PlusOneNamed",
        named: 1,
      });
    }
    expect(plusOnesOf(bo.id)).toHaveLength(1);
  });

  it("a household: refuses when one of its plus-ones was renamed, and removes none", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const patId = seedPlusOne(db, guestNamed(db, "Cleo").id, { firstName: "Pat" });
    const shown = confirmedIn(bo.familyId);
    db.update(guests).set({ firstName: "Kit" }).where(eq(guests.id, patId)).run();

    expect(await failureOf(householdOff(bo.familyId, shown))).toEqual({
      _tag: "PlusOneNamed",
      named: 2,
    });
    expect(
      confirmedIn(bo.familyId)
        .map((g) => g.guestId)
        .toSorted(),
    ).toEqual([samId, patId].toSorted());
    expect(allowedOf(bo.id)).toBe(true);
  });

  it("a household: refuses when a plus-one was named after the confirmation", async () => {
    const bo = guestNamed(db, "Bo");
    seedPlusOne(db, bo.id, { firstName: "Sam" });
    const shown = confirmedIn(bo.familyId);
    seedPlusOne(db, guestNamed(db, "Dot").id, { firstName: "Pat" });

    expect(await failureOf(householdOff(bo.familyId, shown))).toEqual({
      _tag: "PlusOneNamed",
      named: 2,
    });
    expect(confirmedIn(bo.familyId)).toHaveLength(2);
  });

  it("counts a list entry with a missing field as confirming no one", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Lee" });
    const broken = { guestId: samId, firstName: "Sam", lastName: null as unknown as string };

    expect(await failureOf(off(bo.id, [broken]))).toEqual({ _tag: "PlusOneNamed", named: 1 });
    expect(plusOnesOf(bo.id)).toHaveLength(1);
  });

  it("goes ahead when a confirmed plus-one was already taken back, removing the rest", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    seedPlusOne(db, guestNamed(db, "Cleo").id, { firstName: "Pat" });
    const shown = confirmedIn(bo.familyId);
    db.delete(guests).where(eq(guests.id, samId)).run();

    const result = await run(householdOff(bo.familyId, shown));
    expect(result).toMatchObject({ plusOneAllowed: false, plusOnesRemoved: 1 });
    expect(confirmedIn(bo.familyId)).toEqual([]);
    expect(allowedOf(bo.id)).toBe(false);
  });

  it("goes ahead, removing no one, when every confirmed plus-one is already gone", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const shown = confirmedIn(bo.familyId);
    db.delete(guests).where(eq(guests.id, samId)).run();

    expect(await run(off(bo.id, shown))).toEqual({
      guestId: bo.id,
      plusOneAllowed: false,
      plusOneRemoved: false,
    });
    expect(allowedOf(bo.id)).toBe(false);
  });

  it("never reaches a plus-one outside the scope, even one on the list", async () => {
    const ada = guestNamed(db, "Ada");
    const bo = guestNamed(db, "Bo");
    const adaPlusOne = seedPlusOne(db, ada.id, { firstName: "Sam" });
    seedPlusOne(db, bo.id, { firstName: "Pat" });
    const everyone = [...confirmedIn(ada.familyId), ...confirmedIn(bo.familyId)];

    expect(await run(off(bo.id, everyone))).toMatchObject({ plusOneRemoved: true });
    expect(await run(householdOff(bo.familyId, everyone))).toMatchObject({ plusOnesRemoved: 0 });
    expect(plusOnesOf(ada.id).map((g) => g.id)).toEqual([adaPlusOne]);
    expect(plusOnesOf(bo.id)).toEqual([]);
  });

  it("removes a plus-one with their replies and invitations, and counts only the plus-one", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    db.insert(rsvps)
      .values({
        id: "r_sam",
        guestId: samId,
        eventId: eventsData.hindu.id,
        status: "attending",
        consentSource: "inviter_attested",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    expect(eventIdsOf(db, samId).length).toBeGreaterThan(0);

    const result = await run(householdOff(bo.familyId, confirmedIn(bo.familyId)));
    expect(result.plusOnesRemoved).toBe(1);
    expect(db.select().from(rsvps).where(eq(rsvps.guestId, samId)).all()).toEqual([]);
    expect(eventIdsOf(db, samId)).toEqual([]);
  });
});

describe("plusOneService — a plus-one named after the lookup, before the write", () => {
  function beforePermissionWrite(stage: () => void): void {
    const client = db.$client;
    const prepare = client.prepare.bind(client);
    let staged = false;
    Object.defineProperty(client, "query", {
      configurable: true,
      value: (sql: string) => {
        if (!staged && sql.startsWith('update "guests" set "plus_one_allowed"')) {
          staged = true;
          stage();
        }
        return prepare(sql);
      },
    });
  }

  it("refuses a plain turn-off, and leaves the permission on", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    let samId = "";
    beforePermissionWrite(() => {
      samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    });

    expect(
      await failureOf(
        plusOneService.setGuestPermission({
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: bo.id,
          allowed: false,
          removePlusOnes: [],
        }),
      ),
    ).toEqual({ _tag: "PlusOneNamed", named: 1 });
    expect(plusOnesOf(bo.id).map((g) => g.id)).toEqual([samId]);
    expect(allowedOf(bo.id)).toBe(true);
  });

  it("refuses a confirmed household removal, and deletes no one", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const shown = confirmedIn(bo.familyId);
    let patId = "";
    beforePermissionWrite(() => {
      patId = seedPlusOne(db, guestNamed(db, "Cleo").id, { firstName: "Pat" });
    });

    expect(
      await failureOf(
        plusOneService.setHouseholdPermission({
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: bo.familyId,
          allowed: false,
          removePlusOnes: shown,
        }),
      ),
    ).toEqual({ _tag: "PlusOneNamed", named: 2 });
    expect(
      confirmedIn(bo.familyId)
        .map((g) => g.guestId)
        .toSorted(),
    ).toEqual([samId, patId].toSorted());
    expect(allowedOf(bo.id)).toBe(true);
  });
});

describe("plusOneService — the permission-off write is one batch", () => {
  function batchingDb() {
    const calls: number[] = [];
    const batching: Db = Object.create(db);
    Object.defineProperty(batching, "batch", {
      value: async (statements: PromiseLike<unknown>[]) => {
        calls.push(statements.length);
        const out: unknown[] = [];
        for (const statement of statements) out.push(await statement);
        return out;
      },
    });
    return { batching, calls };
  }
  const runOn = <A, E>(handle: Db, eff: Effect.Effect<A, E, DbService>) =>
    Effect.runPromise(eff.pipe(Effect.ignore, Effect.provideService(DbService, handle)));

  it("sends the guarded write, any delete and the read of who is left together", async () => {
    const bo = guestNamed(db, "Bo");
    const { batching, calls } = batchingDb();
    const household = (
      allowed: boolean,
      removePlusOnes: { guestId: string; firstName: string; lastName: string }[],
    ) =>
      plusOneService.setHouseholdPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: bo.familyId,
        allowed,
        removePlusOnes,
      });

    await runOn(batching, household(false, []));
    seedPlusOne(db, bo.id, { firstName: "Sam" });
    await runOn(batching, household(false, confirmedIn(bo.familyId)));
    await runOn(batching, household(true, []));
    expect(calls).toEqual([2, 5]);
  });
});

describe("plusOneService — names that JSON has to escape", () => {
  it("confirms and removes plus-ones whose names carry quotes, backslashes and non-ASCII", async () => {
    const names = [
      { firstName: "O'Brien", lastName: "" },
      { firstName: "Zoë", lastName: "Ångström" },
      { firstName: 'Jo "JJ"', lastName: "back\\slash" },
      { firstName: "🎉 Ana", lastName: "李" },
    ];
    const inviters = ["Bo", "Cleo", "Dot"].map((n) => guestNamed(db, n));
    for (const [i, inviter] of inviters.entries()) seedPlusOne(db, inviter.id, names[i]!);
    const bo = inviters[0]!;
    const shown = confirmedIn(bo.familyId);
    expect(shown).toHaveLength(3);

    const result = await run(
      plusOneService.setHouseholdPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: bo.familyId,
        allowed: false,
        removePlusOnes: shown,
      }),
    );
    expect(result.plusOnesRemoved).toBe(3);

    const ada = guestNamed(db, "Ada");
    const anaId = seedPlusOne(db, ada.id, names[3]!);
    expect(
      await run(
        plusOneService.setGuestPermission({
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: ada.id,
          allowed: false,
          removePlusOnes: [{ guestId: anaId, ...names[3]! }],
        }),
      ),
    ).toMatchObject({ plusOneRemoved: true });
  });
});

describe("the inviter's removal", () => {
  it("removes their plus-one through the foreign key", () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    db.delete(guests).where(eq(guests.id, bo.id)).run();
    expect(db.select().from(guests).where(eq(guests.id, samId)).all()).toEqual([]);
  });
});

describe("plusOneService — the branches either side of each rule", () => {
  it("writes nothing for a rename to the same name", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Guest" });
    db.update(guests)
      .set({ updatedAt: new Date("2020-01-01T00:00:00Z") })
      .where(eq(guests.id, samId))
      .run();
    const stamp = () =>
      db.select({ at: guests.updatedAt }).from(guests).where(eq(guests.id, samId)).get()?.at;
    const before = stamp();
    const result = await run(
      plusOneService.save(bo.familyId, bo.id, { firstName: " Sam ", lastName: "Guest" }),
    );
    expect(result).toMatchObject({ created: false, plusOne: { guestId: samId, firstName: "Sam" } });
    expect(stamp()).toEqual(before);
  });

  it("deletes nothing when permission goes ON, whoever the list confirms", async () => {
    const bo = guestNamed(db, "Bo");
    seedPlusOne(db, bo.id, { firstName: "Sam" });
    const result = await run(
      plusOneService.setGuestPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: bo.id,
        allowed: true,
        removePlusOnes: confirmedIn(bo.familyId),
      }),
    );
    expect(result.plusOneRemoved).toBe(false);
    expect(plusOnesOf(bo.id)).toHaveLength(1);

    const household = await run(
      plusOneService.setHouseholdPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: bo.familyId,
        allowed: true,
        removePlusOnes: confirmedIn(bo.familyId),
      }),
    );
    expect(household.plusOnesRemoved).toBe(0);
    expect(plusOnesOf(bo.id)).toHaveLength(1);
  });

  it("turns a household off without the flag when no plus-one is named", async () => {
    const bo = guestNamed(db, "Bo");
    const result = await run(
      plusOneService.setHouseholdPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: bo.familyId,
        allowed: false,
        removePlusOnes: [],
      }),
    );
    expect(result).toMatchObject({ plusOneAllowed: false, guestsUpdated: 3, plusOnesRemoved: 0 });
  });

  it("sets an empty household without complaint", async () => {
    const now = new Date();
    db.insert(families)
      .values({
        id: "fam_empty",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "EMPTY-0001",
        familyName: "Empty",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const result = await run(
      plusOneService.setHouseholdPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: "fam_empty",
        allowed: true,
        removePlusOnes: [],
      }),
    );
    expect(result).toEqual({
      familyId: "fam_empty",
      plusOneAllowed: true,
      guestsUpdated: 0,
      plusOnesRemoved: 0,
    });
  });

  it("lets a household take its plus-one back after permission is gone", async () => {
    const bo = guestNamed(db, "Bo");
    seedPlusOne(db, bo.id, { firstName: "Sam" });
    db.update(guests).set({ plusOneAllowed: false }).where(eq(guests.id, bo.id)).run();
    expect(await run(plusOneService.remove(bo.familyId, bo.id))).toEqual({ removed: true });
  });

  it("refuses to remove another household's plus-one", async () => {
    const ada = guestNamed(db, "Ada");
    const bo = guestNamed(db, "Bo");
    seedPlusOne(db, ada.id, { firstName: "Sam" });
    expect(await tagOf(plusOneService.remove(bo.familyId, ada.id))).toBe("PlusOneGuestNotFound");
    expect(plusOnesOf(ada.id)).toHaveLength(1);
  });
});

describe("plusOneService — the host-preview household", () => {
  it("is outside both organiser writes", async () => {
    await Effect.runPromise(
      hostCodeService
        .ensureForWedding(BOOTSTRAP_WEDDING_ID, "cire-wedding")
        .pipe(Effect.provideService(DbService, db)),
    );
    const [host] = db
      .select({ familyId: families.id, guestId: guests.id })
      .from(guests)
      .innerJoin(families, eq(guests.familyId, families.id))
      .where(eq(families.kind, "host"))
      .all();
    expect(
      await tagOf(
        plusOneService.setGuestPermission({
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: host!.guestId,
          allowed: true,
          removePlusOnes: [],
        }),
      ),
    ).toBe("PlusOneGuestNotFound");
    expect(
      await tagOf(
        plusOneService.setHouseholdPermission({
          weddingId: BOOTSTRAP_WEDDING_ID,
          familyId: host!.familyId,
          allowed: true,
          removePlusOnes: [],
        }),
      ),
    ).toBe("PlusOneFamilyNotFound");
    const row = db
      .select({ allowed: guests.plusOneAllowed })
      .from(guests)
      .where(eq(guests.id, host!.guestId))
      .get();
    expect(row?.allowed).toBe(false);
  });
});

describe("plusOneService — statements per write", () => {
  it("names in five statements, renames in five, removes in five, and a repeat remove in one", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    const recorded = recordStatements(db);
    const count = async (eff: Effect.Effect<unknown, unknown, DbService>) => {
      const before = recorded.length;
      await run(eff);
      return recorded.length - before;
    };
    expect(
      await count(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" })),
    ).toBe(5);
    expect(
      await count(plusOneService.save(bo.familyId, bo.id, { firstName: "Samira", lastName: "" })),
    ).toBe(5);
    expect(
      await count(plusOneService.save(bo.familyId, bo.id, { firstName: "Samira", lastName: "" })),
    ).toBe(1);
    expect(await count(plusOneService.remove(bo.familyId, bo.id))).toBe(5);
    expect(await count(plusOneService.remove(bo.familyId, bo.id))).toBe(1);
  });

  it("turns permission off in one batch: the write, any delete and a read of who is left", async () => {
    const bo = guestNamed(db, "Bo");
    const recorded = recordStatements(db);
    const count = async (eff: Effect.Effect<unknown, unknown, DbService>) => {
      const before = recorded.length;
      await run(eff.pipe(Effect.ignore));
      return recorded.length - before;
    };
    const household = (
      removePlusOnes: { guestId: string; firstName: string; lastName: string }[],
    ) =>
      plusOneService.setHouseholdPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: bo.familyId,
        allowed: false,
        removePlusOnes,
      });
    expect(await count(household([]))).toBe(3);
    seedPlusOne(db, bo.id, { firstName: "Sam" });
    expect(await count(household([]))).toBe(3);
    expect(confirmedIn(bo.familyId)).toHaveLength(1);
    expect(allowedOf(bo.id)).toBe(true);
    expect(await count(household(confirmedIn(bo.familyId)))).toBe(6);
    expect(confirmedIn(bo.familyId)).toEqual([]);
  });

  it("sets a household's permission from one read", async () => {
    const bo = guestNamed(db, "Bo");
    const recorded = recordStatements(db);
    await run(
      plusOneService.setHouseholdPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: bo.familyId,
        allowed: true,
        removePlusOnes: [],
      }),
    );
    expect(recorded).toHaveLength(2);
  });
});

describe("plusOneService — the RSVP change log", () => {
  const change = (
    familyId: string,
    guestId: string,
    kind: "plus_one_added" | "plus_one_renamed" | "plus_one_removed",
  ) => ({
    weddingId: BOOTSTRAP_WEDDING_ID,
    familyId,
    guestId,
    eventId: null,
    kind,
  });

  it("logs one row per household add, rename and remove, keyed on the inviter", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);

    await run(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" }));
    expect(changeLog()).toEqual([change(bo.familyId, bo.id, "plus_one_added")]);

    await run(plusOneService.save(bo.familyId, bo.id, { firstName: "Samira", lastName: "" }));
    await run(plusOneService.remove(bo.familyId, bo.id));
    expect(changeLog()).toEqual([
      change(bo.familyId, bo.id, "plus_one_added"),
      change(bo.familyId, bo.id, "plus_one_renamed"),
      change(bo.familyId, bo.id, "plus_one_removed"),
    ]);
  });

  it("logs nothing for a rename to the same name, or a remove with nobody named", async () => {
    const bo = guestNamed(db, "Bo");
    seedPlusOne(db, bo.id, { firstName: "Sam" });
    await run(plusOneService.save(bo.familyId, bo.id, { firstName: " Sam ", lastName: "" }));
    const ada = guestNamed(db, "Ada");
    await run(plusOneService.remove(ada.familyId, ada.id));
    expect(changeLog()).toEqual([]);
  });

  it("logs nothing when a write is refused", async () => {
    const bo = guestNamed(db, "Bo");
    await tagOf(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" }));
    expect(changeLog()).toEqual([]);

    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    db.update(weddings)
      .set({ rsvpDeadline: "2000-01-01", rsvpDeadlineTimezone: "UTC" })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    expect(
      await tagOf(plusOneService.save(bo.familyId, bo.id, { firstName: "Pat", lastName: "" })),
    ).toBe("PlusOneRsvpClosed");
    expect(await tagOf(plusOneService.remove(bo.familyId, bo.id))).toBe("PlusOneRsvpClosed");
    expect(plusOnesOf(bo.id).map((g) => g.id)).toEqual([samId]);
    expect(changeLog()).toEqual([]);
  });

  it("logs nothing for the host preview", async () => {
    const now = new Date();
    db.insert(families)
      .values({
        id: "fam_host",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "HOST-TEST-0002",
        familyName: "Host",
        kind: "host",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guests)
      .values({
        id: "g_host",
        familyId: "fam_host",
        firstName: "Host",
        plusOneAllowed: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    expect(
      await tagOf(plusOneService.save("fam_host", "g_host", { firstName: "Sam", lastName: "" })),
    ).toBe("PlusOnePreview");
    expect(changeLog()).toEqual([]);
  });

  it("logs nothing when the guest cap refuses a new plus-one", async () => {
    const bo = guestNamed(db, "Bo");
    allowPlusOne(db, bo.id);
    const now = new Date();
    db.insert(families)
      .values({
        id: "fam_fill",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "FILL-0002",
        familyName: "Filler",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const current = db
      .select({ id: guests.id })
      .from(guests)
      .innerJoin(families, eq(guests.familyId, families.id))
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
      .all().length;
    for (let i = current; i < BASE_GUEST_CAP; i++) {
      db.insert(guests)
        .values({
          id: `g_fill_${i}`,
          familyId: "fam_fill",
          firstName: `Filler${i}`,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    setTier(db, BOOTSTRAP_WEDDING_ID, "ivory");
    expect(
      await tagOf(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "" })),
    ).toBe("CapacityExceeded");
    expect(changeLog()).toEqual([]);
  });

  it("logs nothing for the organiser's writes", async () => {
    const bo = guestNamed(db, "Bo");
    seedPlusOne(db, bo.id, { firstName: "Sma" });
    await run(
      plusOneService.renameAsOrganiser({
        weddingId: BOOTSTRAP_WEDDING_ID,
        inviterGuestId: bo.id,
        name: { firstName: "Sam", lastName: "" },
      }),
    );
    await run(
      plusOneService.setGuestPermission({
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: bo.id,
        allowed: false,
        removePlusOnes: confirmedIn(bo.familyId),
      }),
    );
    expect(plusOnesOf(bo.id)).toEqual([]);
    expect(changeLog()).toEqual([]);
  });

  it("logs a rename of the last name alone", async () => {
    const bo = guestNamed(db, "Bo");
    seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Lee" });
    await run(plusOneService.save(bo.familyId, bo.id, { firstName: "Sam", lastName: "Li" }));
    expect(changeLog()).toEqual([change(bo.familyId, bo.id, "plus_one_renamed")]);
  });

  it("logs no rename when another device gave the same name first", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const client = db.$client;
    const prepare = client.prepare.bind(client);
    let raced = false;
    Object.defineProperty(client, "query", {
      configurable: true,
      value: (sql: string) => {
        if (!raced && sql.startsWith('insert into "rsvp_changes"')) {
          raced = true;
          prepare("update guests set first_name = 'Alex' where id = ?").run(samId);
        }
        return prepare(sql);
      },
    });
    await run(plusOneService.save(bo.familyId, bo.id, { firstName: "Alex", lastName: "" }));
    expect(raced).toBe(true);
    expect(changeLog()).toEqual([]);
  });

  it("logs no removal when the plus-one is gone before the remove's batch", async () => {
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const client = db.$client;
    const prepare = client.prepare.bind(client);
    let raced = false;
    Object.defineProperty(client, "query", {
      configurable: true,
      value: (sql: string) => {
        if (!raced && sql.startsWith('insert into "rsvp_changes"')) {
          raced = true;
          prepare("delete from guests where id = ?").run(samId);
        }
        return prepare(sql);
      },
    });
    expect(await run(plusOneService.remove(bo.familyId, bo.id))).toEqual({ removed: false });
    expect(raced).toBe(true);
    expect(changeLog()).toEqual([]);
  });
});
