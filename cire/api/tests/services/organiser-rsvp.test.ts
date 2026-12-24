import { beforeEach, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestEvents,
  guests,
  rsvpChanges,
  rsvps,
} from "@cire/db";
import {
  GUEST_RSVP_CONSENT,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
  PLUS_ONE_DIETARY_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
} from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { organiserRsvpService } from "../../src/services/organiser-rsvp";
import { dietaryConsentVersionFor, rsvpService } from "../../src/services/rsvp";
import { instantOf } from "../test-helpers/instant";
import { seedPlusOne } from "../test-helpers/plus-one";
import { insertWedding } from "../test-helpers/wedding";

let db: TestDb;
let adaId: string;

const ORGANISER = "usr_organiser";

function eventBySlug(slug: string): string {
  const row = db.select({ id: events.id }).from(events).where(eq(events.slug, slug)).get();
  if (!row) throw new Error(`no event ${slug}`);
  return row.id;
}

const run = <A, E>(eff: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));

function seedForeignWedding() {
  const now = new Date();
  insertWedding(db, {
    id: "wed_foreign",
    slug: "foreign",
    displayName: "Foreign Wedding",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_foreign_owner"],
  });
  db.insert(families)
    .values({
      id: "fam_foreign",
      weddingId: "wed_foreign",
      publicId: "FOREIGN-FIG-ZZ99",
      familyName: "Foreigner",
      kind: "guest",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(guests)
    .values({
      id: "guest_foreign",
      familyId: "fam_foreign",
      firstName: "Zed",
      lastName: "Foreigner",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(events)
    .values({
      id: "evt_foreign",
      weddingId: "wed_foreign",
      slug: "foreign-party",
      name: "Foreign Party",
      description: "",
      startAt: "2027-05-01T16:00:00+10:00",
      endAt: "2027-05-01T22:00:00+10:00",
      timezone: "Australia/Sydney",
      sortOrder: 0,
    })
    .run();
  db.insert(guestEvents).values({ guestId: "guest_foreign", eventId: "evt_foreign" }).run();
}

beforeEach(() => {
  db = createDb(":memory:");
  seedDb(db);
  const ada = db.select({ id: guests.id }).from(guests).where(eq(guests.firstName, "Ada")).get();
  if (!ada) throw new Error("seed missing Ada");
  adaId = ada.id;
});

describe("organiserRsvpService.record", () => {
  it("VISIBLY OVERWRITES a prior guest reply (guest → organiser)", async () => {
    const hindu = eventBySlug("hindu");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: adaId,
        eventId: hindu,
        status: "declined",
        dietary: "",
        consentSource: "guest",
        createdAt: Temporal.Now.instant(),
      })
      .run();

    await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        dietary: { text: "", presets: [] },
        dietaryConsent: false,
        dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "",
      }),
    );

    const rows = db
      .select({ status: rsvps.status, source: rsvps.consentSource })
      .from(rsvps)
      .where(and(eq(rsvps.guestId, adaId), eq(rsvps.eventId, hindu)))
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("attending");
    expect(rows[0]?.source).toBe("organiser_attested");
  });

  it("does NOT stamp a dietary consent record when dietary is empty", async () => {
    const hindu = eventBySlug("hindu");
    await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        dietary: { text: "", presets: [] },
        dietaryConsent: true,
        dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "",
      }),
    );
    const row = db
      .select({ at: rsvps.dietaryConsentAt, version: rsvps.dietaryConsentVersion })
      .from(rsvps)
      .where(and(eq(rsvps.guestId, adaId), eq(rsvps.eventId, hindu)))
      .get();
    expect(row?.at).toBeNull();
    expect(row?.version).toBeNull();
  });

  it("rejects an event the guest is NOT invited to (GuestNotInvitedToEvent)", async () => {
    const mehendi = eventBySlug("mehendi");
    const err = await run(
      organiserRsvpService
        .record({
          actorOsnProfileId: ORGANISER,
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: adaId,
          eventId: mehendi,
          status: "attending",
          dietary: { text: "", presets: [] },
          dietaryConsent: false,
          dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
          dietaryAttestedName: "",
        })
        .pipe(Effect.flip),
    );
    expect(err._tag).toBe("GuestNotInvitedToEvent");
    const row = db
      .select({ id: rsvps.id })
      .from(rsvps)
      .where(and(eq(rsvps.guestId, adaId), eq(rsvps.eventId, mehendi)))
      .get();
    expect(row).toBeUndefined();
  });

  it("TENANCY: organiser of wedding A cannot write wedding B's guest (GuestNotInWedding)", async () => {
    seedForeignWedding();
    const err = await run(
      organiserRsvpService
        .record({
          actorOsnProfileId: ORGANISER,
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: "guest_foreign",
          eventId: "evt_foreign",
          status: "attending",
          dietary: { text: "", presets: [] },
          dietaryConsent: false,
          dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
          dietaryAttestedName: "",
        })
        .pipe(Effect.flip),
    );
    expect(err._tag).toBe("GuestNotInWedding");
    const row = db
      .select({ id: rsvps.id })
      .from(rsvps)
      .where(eq(rsvps.guestId, "guest_foreign"))
      .get();
    expect(row).toBeUndefined();
  });

  it("TENANCY: rejects an event that belongs to another wedding (EventNotInWedding)", async () => {
    seedForeignWedding();
    const err = await run(
      organiserRsvpService
        .record({
          actorOsnProfileId: ORGANISER,
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: adaId,
          eventId: "evt_foreign",
          status: "attending",
          dietary: { text: "", presets: [] },
          dietaryConsent: false,
          dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
          dietaryAttestedName: "",
        })
        .pipe(Effect.flip),
    );
    expect(err._tag).toBe("EventNotInWedding");
  });

  it("rejects a host-preview family guest (GuestNotInWedding)", async () => {
    const now = new Date();
    db.insert(families)
      .values({
        id: "fam_host",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "HOSTPRV-HAZ-HH00",
        familyName: "Host Preview",
        kind: "host",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guests)
      .values({
        id: "guest_host",
        familyId: "fam_host",
        firstName: "Wedding",
        lastName: "Host",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const hindu = eventBySlug("hindu");
    db.insert(guestEvents).values({ guestId: "guest_host", eventId: hindu }).run();

    const err = await run(
      organiserRsvpService
        .record({
          actorOsnProfileId: ORGANISER,
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: "guest_host",
          eventId: hindu,
          status: "attending",
          dietary: { text: "", presets: [] },
          dietaryConsent: false,
          dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
          dietaryAttestedName: "",
        })
        .pipe(Effect.flip),
    );
    expect(err._tag).toBe("GuestNotInWedding");
  });
});

describe("organiserRsvpService.record — a plus-one's household-given dietary answer", () => {
  const consentAt = new Date("2026-09-20T10:00:00Z");

  function seedHouseholdReply() {
    const samId = seedPlusOne(db, adaId, { firstName: "Sam" });
    const hindu = eventBySlug("hindu");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: samId,
        eventId: hindu,
        status: "attending",
        dietary: "No sesame",
        dietaryPresets: "halal,other",
        dietaryConsentAt: instantOf(consentAt),
        dietaryConsentVersion: PLUS_ONE_RSVP_ATTESTATION.version,
        consentSource: "inviter_attested",
        createdAt: instantOf(consentAt),
      })
      .run();
    return { samId, hindu };
  }

  function storedRow(guestId: string, eventId: string) {
    return db
      .select({
        status: rsvps.status,
        dietary: rsvps.dietary,
        presets: rsvps.dietaryPresets,
        at: rsvps.dietaryConsentAt,
        version: rsvps.dietaryConsentVersion,
        source: rsvps.consentSource,
        hostVersion: rsvps.hostAttestedVersion,
      })
      .from(rsvps)
      .where(and(eq(rsvps.guestId, guestId), eq(rsvps.eventId, eventId)))
      .all();
  }

  it("a status-only recording sets the status and keeps the answer, its consent record and its source", async () => {
    const { samId, hindu } = seedHouseholdReply();

    const result = await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: samId,
        eventId: hindu,
        status: "maybe",
        dietary: null,
        dietaryConsent: false,
        dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "",
      }),
    );

    const rows = storedRow(samId, hindu);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      status: "maybe",
      dietary: "No sesame",
      presets: "halal,other",
      at: instantOf(consentAt),
      version: PLUS_ONE_RSVP_ATTESTATION.version,
      source: "inviter_attested",
      hostVersion: null,
    });
    expect(result).toEqual({
      guestId: samId,
      eventId: hindu,
      status: "maybe",
      dietary: "No sesame",
      dietaryPresets: ["halal", "other"],
      consentSource: "inviter_attested",
    });

    const famId = db
      .select({ familyId: guests.familyId })
      .from(guests)
      .where(eq(guests.id, samId))
      .get()?.familyId;
    if (!famId) throw new Error("no family");
    const family = await run(rsvpService.getRsvpsForFamily(famId));
    const sams = family.find((r) => r.guestId === samId && r.eventId === hindu);
    expect(sams?.consentCurrent).toBe(true);
  });

  it("a status-only recording over a household reply with no dietary data repoints the source to the organiser", async () => {
    const samId = seedPlusOne(db, adaId, { firstName: "Sam" });
    const hindu = eventBySlug("hindu");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: samId,
        eventId: hindu,
        status: "attending",
        consentSource: "inviter_attested",
        createdAt: instantOf(consentAt),
      })
      .run();

    await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: samId,
        eventId: hindu,
        status: "declined",
        dietary: null,
        dietaryConsent: false,
        dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "",
      }),
    );

    const [row] = storedRow(samId, hindu);
    expect(row?.status).toBe("declined");
    expect(row?.source).toBe("organiser_attested");
    expect(row?.dietary).toBe("");
    expect(row?.version).toBeNull();
  });

  it("a status-only recording keeps the source while a consent record is held without answers", async () => {
    const samId = seedPlusOne(db, adaId, { firstName: "Sam" });
    const hindu = eventBySlug("hindu");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: samId,
        eventId: hindu,
        status: "attending",
        dietaryConsentAt: instantOf(consentAt),
        dietaryConsentVersion: PLUS_ONE_DIETARY_ATTESTATION.version,
        consentSource: "inviter_attested",
        createdAt: instantOf(consentAt),
      })
      .run();

    await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: samId,
        eventId: hindu,
        status: "maybe",
        dietary: null,
        dietaryConsent: false,
        dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "",
      }),
    );

    const [row] = storedRow(samId, hindu);
    expect(row?.source).toBe("inviter_attested");
    expect(row?.version).toBe(PLUS_ONE_DIETARY_ATTESTATION.version);
  });

  it("a status-only recording with no prior reply writes an organiser-attested row with no dietary data", async () => {
    const samId = seedPlusOne(db, adaId, { firstName: "Sam" });
    const hindu = eventBySlug("hindu");

    await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: samId,
        eventId: hindu,
        status: "attending",
        dietary: null,
        dietaryConsent: false,
        dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "",
      }),
    );

    expect(storedRow(samId, hindu)).toEqual([
      {
        status: "attending",
        dietary: "",
        presets: "",
        at: null,
        version: null,
        source: "organiser_attested",
        hostVersion: null,
      },
    ]);
  });

  it("a dietary edit replaces the household's answer and stamps the organiser as its source", async () => {
    const { samId, hindu } = seedHouseholdReply();

    await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: samId,
        eventId: hindu,
        status: "maybe",
        dietary: { text: "", presets: [] },
        dietaryConsent: false,
        dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "",
      }),
    );

    expect(storedRow(samId, hindu)).toEqual([
      {
        status: "maybe",
        dietary: "",
        presets: "",
        at: null,
        version: null,
        source: "organiser_attested",
        hostVersion: null,
      },
    ]);
  });

  it("a dietary edit under the guest wording is refused for a plus-one, and the household's answer stays", async () => {
    const { samId, hindu } = seedHouseholdReply();

    const err = await run(
      organiserRsvpService
        .record({
          actorOsnProfileId: ORGANISER,
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: samId,
          eventId: hindu,
          status: "maybe",
          dietary: { text: "", presets: ["vegan"] },
          dietaryConsent: true,
          dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
          dietaryAttestedName: "",
        })
        .pipe(Effect.flip),
    );

    expect(err._tag).toBe("PlusOneDietaryUnavailable");
    expect(storedRow(samId, hindu)[0]?.presets).toBe("halal,other");
    expect(storedRow(samId, hindu)[0]?.source).toBe("inviter_attested");
  });

  it("a status-only recording for a member keeps their own answer, its consent record and its source", async () => {
    const hindu = eventBySlug("hindu");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        dietary: "Coeliac",
        dietaryConsentAt: instantOf(consentAt),
        dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
        consentSource: "guest",
        createdAt: instantOf(consentAt),
      })
      .run();

    await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: adaId,
        eventId: hindu,
        status: "maybe",
        dietary: null,
        dietaryConsent: false,
        dietaryAttestation: "",
        dietaryAttestedName: "",
      }),
    );

    expect(storedRow(adaId, hindu)).toEqual([
      {
        status: "maybe",
        dietary: "Coeliac",
        presets: "",
        at: instantOf(consentAt),
        version: GUEST_RSVP_CONSENT.version,
        source: "guest",
        hostVersion: null,
      },
    ]);
    const famId = db
      .select({ familyId: guests.familyId })
      .from(guests)
      .where(eq(guests.id, adaId))
      .get()?.familyId;
    if (!famId) throw new Error("no family");
    const family = await run(rsvpService.getRsvpsForFamily(famId));
    expect(family.find((r) => r.guestId === adaId && r.eventId === hindu)?.consentCurrent).toBe(
      true,
    );
  });

  it("a dietary edit for a member stamps the organiser's attestation over a guest's answer that holds no record", async () => {
    const hindu = eventBySlug("hindu");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        dietary: "Coeliac",
        consentSource: "guest",
        createdAt: instantOf(consentAt),
      })
      .run();

    await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        dietary: { text: "", presets: ["vegan"] },
        dietaryConsent: true,
        dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "",
      }),
    );

    const [row] = storedRow(adaId, hindu);
    expect(row?.presets).toBe("vegan");
    expect(row?.dietary).toBe("");
    expect(row?.source).toBe("organiser_attested");
    expect(row?.at).toBeInstanceOf(Temporal.Instant);
    expect(row?.version).toBe(dietaryConsentVersionFor("organiser_attested"));
  });

  it("a dietary edit under the plus-one wording stores the answer, and that wording's version beside the household's record", async () => {
    const { samId, hindu } = seedHouseholdReply();

    await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: samId,
        eventId: hindu,
        status: "attending",
        dietary: { text: "", presets: ["vegan"] },
        dietaryConsent: true,
        dietaryAttestation: ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
        dietaryAttestedName: " Sam ",
      }),
    );

    const [row] = storedRow(samId, hindu);
    expect(row?.presets).toBe("vegan");
    expect(row?.dietary).toBe("");
    expect(row).toMatchObject({
      source: "inviter_attested",
      at: instantOf(consentAt),
      version: PLUS_ONE_RSVP_ATTESTATION.version,
    });
    expect(row?.hostVersion).toBe(ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version);
    expect(row?.hostVersion).toBe(dietaryConsentVersionFor("organiser_attested", true));

    const famId = db
      .select({ familyId: guests.familyId })
      .from(guests)
      .where(eq(guests.id, samId))
      .get()?.familyId;
    if (!famId) throw new Error("no family");
    const family = await run(rsvpService.getRsvpsForFamily(famId));
    expect(family.find((r) => r.guestId === samId && r.eventId === hindu)?.consentCurrent).toBe(
      false,
    );
  });

  it("a plus-one's dietary edit attested for a name the row no longer carries is refused", async () => {
    const { samId, hindu } = seedHouseholdReply();

    const err = await run(
      organiserRsvpService
        .record({
          actorOsnProfileId: ORGANISER,
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: samId,
          eventId: hindu,
          status: "attending",
          dietary: { text: "", presets: ["vegan"] },
          dietaryConsent: true,
          dietaryAttestation: ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
          dietaryAttestedName: "Alex",
        })
        .pipe(Effect.flip),
    );

    expect(err._tag).toBe("PlusOneChanged");
    expect(storedRow(samId, hindu)[0]?.presets).toBe("halal,other");
    expect(storedRow(samId, hindu)[0]?.source).toBe("inviter_attested");
  });

  it("a member's dietary edit under the plus-one wording is refused", async () => {
    const hindu = eventBySlug("hindu");

    const err = await run(
      organiserRsvpService
        .record({
          actorOsnProfileId: ORGANISER,
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: adaId,
          eventId: hindu,
          status: "attending",
          dietary: { text: "", presets: ["vegan"] },
          dietaryConsent: true,
          dietaryAttestation: ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
          dietaryAttestedName: "",
        })
        .pipe(Effect.flip),
    );

    expect(err._tag).toBe("DietaryAttestationMismatch");
    expect(storedRow(adaId, hindu)).toEqual([]);
  });
});

describe("organiserRsvpService.record — which organiser wrote, and who attested", () => {
  const SECOND = "usr_second_organiser";

  function attribution(guestId: string, eventId: string) {
    return db
      .select({
        source: rsvps.consentSource,
        recordedBy: rsvps.recordedByOsnProfileId,
        attestedBy: rsvps.dietaryAttestedByOsnProfileId,
      })
      .from(rsvps)
      .where(and(eq(rsvps.guestId, guestId), eq(rsvps.eventId, eventId)))
      .get();
  }

  const recordFor = (
    actor: string,
    eventId: string,
    dietary: { text: string; presets: [] | ["vegan"] } | null,
  ) =>
    run(
      organiserRsvpService.record({
        actorOsnProfileId: actor,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: adaId,
        eventId,
        status: "maybe",
        dietary,
        dietaryConsent: dietary !== null,
        dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "",
      }),
    );

  it("names the organiser as writer and attester of a dietary answer", async () => {
    const hindu = eventBySlug("hindu");
    await recordFor(ORGANISER, hindu, { text: "", presets: ["vegan"] });
    expect(attribution(adaId, hindu)).toEqual({
      source: "organiser_attested",
      recordedBy: ORGANISER,
      attestedBy: ORGANISER,
    });
  });

  it("names no attester when the answer holds no dietary data", async () => {
    const hindu = eventBySlug("hindu");
    await recordFor(ORGANISER, hindu, { text: "", presets: [] });
    expect(attribution(adaId, hindu)).toEqual({
      source: "organiser_attested",
      recordedBy: ORGANISER,
      attestedBy: null,
    });
  });

  it("a status-only save over a guest's dietary answer names the organiser, not as attester", async () => {
    const hindu = eventBySlug("hindu");
    await run(
      rsvpService.recordReply({
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        dietary: "No nuts",
        dietaryPresets: ["nuts", "other"],
        dietaryConsent: true,
      }),
    );
    await recordFor(ORGANISER, hindu, null);
    expect(attribution(adaId, hindu)).toEqual({
      source: "guest",
      recordedBy: ORGANISER,
      attestedBy: null,
    });
  });

  it("a second organiser's status-only save keeps the first one as attester", async () => {
    const hindu = eventBySlug("hindu");
    await recordFor(ORGANISER, hindu, { text: "", presets: ["vegan"] });
    await recordFor(SECOND, hindu, null);
    expect(attribution(adaId, hindu)).toEqual({
      source: "organiser_attested",
      recordedBy: SECOND,
      attestedBy: ORGANISER,
    });
  });

  it("a status-only save over a row holding no consent record clears a stray attester", async () => {
    const hindu = eventBySlug("hindu");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        consentSource: "organiser_attested",
        recordedByOsnProfileId: ORGANISER,
        dietaryAttestedByOsnProfileId: ORGANISER,
        createdAt: Temporal.Now.instant(),
      })
      .run();
    await recordFor(SECOND, hindu, null);
    expect(attribution(adaId, hindu)).toEqual({
      source: "organiser_attested",
      recordedBy: SECOND,
      attestedBy: null,
    });
  });

  it("a household's own reply after an organiser's clears both", async () => {
    const hindu = eventBySlug("hindu");
    await recordFor(ORGANISER, hindu, { text: "", presets: ["vegan"] });
    await run(
      rsvpService.recordReply({
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        dietary: "",
        dietaryPresets: ["vegan"],
        dietaryConsent: true,
      }),
    );
    expect(attribution(adaId, hindu)).toEqual({
      source: "guest",
      recordedBy: null,
      attestedBy: null,
    });
  });

  it("a plus-one's first reply lands through the guarded write, timestamps in seconds", async () => {
    const samId = seedPlusOne(db, adaId, { firstName: "Sam" });
    const hindu = eventBySlug("hindu");
    const before = Math.floor(Date.now() / 1000);

    await run(
      organiserRsvpService.record({
        actorOsnProfileId: ORGANISER,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: samId,
        eventId: hindu,
        status: "attending",
        dietary: { text: "", presets: ["vegan"] },
        dietaryConsent: true,
        dietaryAttestation: ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "Sam",
      }),
    );

    const raw = db.$client
      .query(
        "SELECT created_at, dietary_consent_at, submitted_via_link, recorded_by_osn_profile_id, dietary_attested_by_osn_profile_id FROM rsvps WHERE guest_id = ?",
      )
      .get(samId) as {
      created_at: number;
      dietary_consent_at: number;
      submitted_via_link: number;
      recorded_by_osn_profile_id: string;
      dietary_attested_by_osn_profile_id: string;
    };
    expect(raw.created_at).toBeGreaterThanOrEqual(before);
    expect(raw.created_at).toBeLessThan(before + 60);
    expect(raw.dietary_consent_at).toBe(raw.created_at);
    expect(raw.submitted_via_link).toBe(0);
    expect(raw.recorded_by_osn_profile_id).toBe(ORGANISER);
    expect(raw.dietary_attested_by_osn_profile_id).toBe(ORGANISER);
  });
});

describe("organiserRsvpService.record — the change log", () => {
  function logged() {
    return db
      .select({
        weddingId: rsvpChanges.weddingId,
        familyId: rsvpChanges.familyId,
        guestId: rsvpChanges.guestId,
        eventId: rsvpChanges.eventId,
        kind: rsvpChanges.kind,
        actorGuestId: rsvpChanges.actorGuestId,
        actorOsnProfileId: rsvpChanges.actorOsnProfileId,
      })
      .from(rsvpChanges)
      .all();
  }

  const familyOf = (guestId: string) =>
    db.select({ familyId: guests.familyId }).from(guests).where(eq(guests.id, guestId)).get()!
      .familyId;

  const save = (
    guestId: string,
    eventId: string,
    dietary: { text: string; presets: [] } | null,
    actor = ORGANISER,
    status: "maybe" | "declined" = "maybe",
  ) =>
    run(
      organiserRsvpService.record({
        actorOsnProfileId: actor,
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId,
        eventId,
        status,
        dietary,
        dietaryConsent: false,
        dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
        dietaryAttestedName: "",
      }),
    );

  it("logs a status-only save on a plus-one's household reply, naming the organiser", async () => {
    const samId = seedPlusOne(db, adaId, { firstName: "Sam" });
    const hindu = eventBySlug("hindu");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: samId,
        eventId: hindu,
        status: "attending",
        dietary: "No sesame",
        dietaryPresets: "",
        dietaryConsentAt: Temporal.Instant.from("2026-09-20T10:00:00Z"),
        dietaryConsentVersion: PLUS_ONE_DIETARY_ATTESTATION.version,
        consentSource: "inviter_attested",
        createdAt: Temporal.Instant.from("2026-09-20T10:00:00Z"),
      })
      .run();

    await save(samId, hindu, null);

    expect(logged()).toEqual([
      {
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: familyOf(samId),
        guestId: samId,
        eventId: hindu,
        kind: "host_status_set",
        actorGuestId: null,
        actorOsnProfileId: ORGANISER,
      },
    ]);
  });

  it("logs every status-only save, on a member's reply or none, one row each", async () => {
    const hindu = eventBySlug("hindu");
    const reception = eventBySlug("reception");
    await run(
      rsvpService.recordReply({
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        dietary: "No nuts",
        dietaryPresets: [],
        dietaryConsent: true,
      }),
    );
    await save(adaId, hindu, null);
    await save(adaId, hindu, null, "usr_second_organiser");
    await save(adaId, reception, null);
    expect(logged().map((r) => [r.eventId, r.kind, r.actorOsnProfileId])).toEqual([
      [hindu, "host_status_set", ORGANISER],
      [hindu, "host_status_set", "usr_second_organiser"],
      [reception, "host_status_set", ORGANISER],
    ]);
  });

  it("logs nothing for a full reply, dietary answer included, unless it is a no", async () => {
    const full = { text: "", presets: [] } as { text: string; presets: [] };
    await save(adaId, eventBySlug("hindu"), full);
    expect(logged()).toEqual([]);
    await save(adaId, eventBySlug("hindu"), full, ORGANISER, "declined");
    expect(logged()).toMatchObject([
      { guestId: adaId, kind: "host_status_set", actorGuestId: null, actorOsnProfileId: ORGANISER },
    ]);
  });

  const refusedStatusSave = async (guestId: string, eventId: string) =>
    (
      await run(
        organiserRsvpService
          .record({
            actorOsnProfileId: ORGANISER,
            weddingId: BOOTSTRAP_WEDDING_ID,
            guestId,
            eventId,
            status: "declined",
            dietary: null,
            dietaryConsent: false,
            dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
            dietaryAttestedName: "",
          })
          .pipe(Effect.flip),
      )
    )._tag;

  it("logs nothing when the guest is not invited to the event", async () => {
    expect(await refusedStatusSave(adaId, eventBySlug("mehendi"))).toBe("GuestNotInvitedToEvent");
    expect(logged()).toEqual([]);
  });

  it("logs nothing, and writes no reply, for another wedding's guest", async () => {
    seedForeignWedding();
    expect(await refusedStatusSave("guest_foreign", "evt_foreign")).toBe("GuestNotInWedding");
    expect(logged()).toEqual([]);
    expect(db.select().from(rsvps).where(eq(rsvps.guestId, "guest_foreign")).all()).toEqual([]);
  });

  it("logs nothing, and writes no reply, for another wedding's event", async () => {
    seedForeignWedding();
    expect(await refusedStatusSave(adaId, "evt_foreign")).toBe("EventNotInWedding");
    expect(logged()).toEqual([]);
    expect(db.select().from(rsvps).where(eq(rsvps.eventId, "evt_foreign")).all()).toEqual([]);
  });

  it("logs nothing when the status write itself fails", async () => {
    db.$client.exec(
      "CREATE TRIGGER fail_rsvp_insert BEFORE INSERT ON rsvps BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );
    const exit = await Effect.runPromiseExit(
      organiserRsvpService
        .record({
          actorOsnProfileId: ORGANISER,
          weddingId: BOOTSTRAP_WEDDING_ID,
          guestId: adaId,
          eventId: eventBySlug("hindu"),
          status: "declined",
          dietary: null,
          dietaryConsent: false,
          dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
          dietaryAttestedName: "",
        })
        .pipe(Effect.provideService(DbService, db)),
    );
    expect(exit._tag).toBe("Failure");
    expect(logged()).toEqual([]);
  });
});

describe("rsvpService.recordReply with an attested name", () => {
  const reply = (guestId: string, eventId: string) => ({
    guestId,
    eventId,
    status: "attending" as const,
    dietary: "",
    dietaryPresets: ["vegan" as const],
    dietaryConsent: true,
    consentSource: "organiser_attested" as const,
    plusOne: true,
    recordedByOsnProfileId: ORGANISER,
  });

  it("writes nothing once the row carries another name", async () => {
    const samId = seedPlusOne(db, adaId, { firstName: "Sam" });
    const hindu = eventBySlug("hindu");
    db.update(guests).set({ firstName: "Alex" }).where(eq(guests.id, samId)).run();

    const refused = await run(
      Effect.flip(rsvpService.recordReply({ ...reply(samId, hindu), attestedName: "Sam" })),
    );

    expect(refused._tag).toBe("PlusOneChanged");
    expect(db.select({ id: rsvps.id }).from(rsvps).where(eq(rsvps.guestId, samId)).all()).toEqual(
      [],
    );
  });

  it("stores no consent time and no attester when there is no consent", async () => {
    const samId = seedPlusOne(db, adaId, { firstName: "Sam" });
    const hindu = eventBySlug("hindu");

    await run(
      rsvpService.recordReply({
        ...reply(samId, hindu),
        dietaryPresets: [],
        dietaryConsent: false,
        attestedName: "Sam",
      }),
    );

    const raw = db.$client
      .query(
        "SELECT dietary_consent_at, dietary_consent_version, recorded_by_osn_profile_id, dietary_attested_by_osn_profile_id FROM rsvps WHERE guest_id = ?",
      )
      .get(samId);
    expect(raw).toEqual({
      dietary_consent_at: null,
      dietary_consent_version: null,
      recorded_by_osn_profile_id: ORGANISER,
      dietary_attested_by_osn_profile_id: null,
    });
  });

  it("updates an existing reply while the name still matches", async () => {
    const samId = seedPlusOne(db, adaId, { firstName: "Sam", lastName: "Guest" });
    const hindu = eventBySlug("hindu");
    await run(rsvpService.recordReply({ ...reply(samId, hindu), status: "declined" }));

    await run(rsvpService.recordReply({ ...reply(samId, hindu), attestedName: " Sam Guest " }));

    const rows = db
      .select({ status: rsvps.status })
      .from(rsvps)
      .where(eq(rsvps.guestId, samId))
      .all();
    expect(rows).toEqual([{ status: "attending" }]);
  });
});
