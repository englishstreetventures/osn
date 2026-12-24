import { describe, it, expect } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  guestEvents,
  guests,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps as rsvpsTable,
} from "@cire/db";
import { events as eventsData } from "@cire/db/seed";
import {
  GUEST_DIETARY_CONSENT,
  GUEST_RSVP_CONSENT,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
  rsvpConsentVersionFor,
} from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Cause, Effect, Exit } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import {
  isAttestedNameRefusal,
  isReplyChangedRefusal,
  rsvpService,
  type RsvpInput,
} from "../../src/services/rsvp";
import type { AnswerWrites } from "../../src/services/rsvp-answers";
import { pairKey } from "../../src/services/rsvp-changes";
import { TestDbLayer } from "../db/test-layer";
import { effWith, setTier } from "../test-helpers";
import { instantOf } from "../test-helpers/instant";
import { counterValue } from "../test-helpers/metrics-harness";
import { guestNamed, seedPlusOne } from "../test-helpers/plus-one";

const withDb = effWith(TestDbLayer);

const HINDU_ID = eventsData.hindu.id;
const RECEPTION_ID = eventsData.reception.id;

function lookupGuest(firstName: string) {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [row] = yield* Effect.promise(() =>
      Promise.resolve(
        db
          .select({ id: guests.id, familyId: guests.familyId })
          .from(guests)
          .where(eq(guests.firstName, firstName))
          .all(),
      ),
    );
    if (!row) throw new Error(`Guest ${firstName} not found in seed data`);
    return row;
  });
}

describe("rsvpService.recordReply", () => {
  it(
    "upserts — overwrites status on re-submit for same guest+event",
    withDb(
      Effect.gen(function* () {
        const priya = yield* lookupGuest("Ada");
        yield* rsvpService.recordReply({
          guestId: priya.id,
          eventId: HINDU_ID,
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          dietaryConsent: false,
        });
        yield* rsvpService.recordReply({
          guestId: priya.id,
          eventId: HINDU_ID,
          status: "declined",
          dietary: "",
          dietaryPresets: [],
          dietaryConsent: false,
        });

        const rsvps = yield* rsvpService.getRsvpsForFamily(priya.familyId);
        const hinduRsvp = rsvps.find((r) => r.eventId === HINDU_ID);
        expect(hinduRsvp?.status).toBe("declined");
        expect(rsvps.filter((r) => r.eventId === HINDU_ID)).toHaveLength(1);
      }),
    ),
  );

  it(
    "upserts — re-submitted presets replace the stored ones, serialised the same way",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const priya = yield* lookupGuest("Ada");
        const reply = {
          guestId: priya.id,
          eventId: HINDU_ID,
          status: "attending",
          dietary: "",
          dietaryConsent: true,
        } as const;
        const storedPresets = Effect.promise(() =>
          Promise.resolve(
            db
              .select({ presets: rsvpsTable.dietaryPresets })
              .from(rsvpsTable)
              .where(and(eq(rsvpsTable.guestId, priya.id), eq(rsvpsTable.eventId, HINDU_ID)))
              .get(),
          ),
        ).pipe(Effect.map((row) => row?.presets));

        yield* rsvpService.recordReply({ ...reply, dietaryPresets: ["halal"] });
        expect(yield* storedPresets).toBe("halal");

        yield* rsvpService.recordReply({
          ...reply,
          dietaryPresets: ["nuts", "vegetarian", "nuts"],
        });
        expect(yield* storedPresets).toBe("vegetarian,nuts");

        yield* rsvpService.recordReply({ ...reply, dietaryPresets: [], dietaryConsent: false });
        expect(yield* storedPresets).toBe("");
      }),
    ),
  );

  it(
    "stamps a consent record (timestamp + version) when dietaryConsent is true",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const priya = yield* lookupGuest("Ada");
        const before = Math.floor(Date.now() / 1000) * 1000;
        yield* rsvpService.recordReply({
          guestId: priya.id,
          eventId: RECEPTION_ID,
          status: "attending",
          dietary: "Coeliac",
          dietaryPresets: [],
          dietaryConsent: true,
        });

        const [row] = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select({
                at: rsvpsTable.dietaryConsentAt,
                version: rsvpsTable.dietaryConsentVersion,
              })
              .from(rsvpsTable)
              .where(and(eq(rsvpsTable.guestId, priya.id), eq(rsvpsTable.eventId, RECEPTION_ID)))
              .all(),
          ),
        );
        expect(row?.version).toBe(GUEST_DIETARY_CONSENT.version);
        expect(row?.at).toBeInstanceOf(Temporal.Instant);
        expect(row!.at!.epochMilliseconds).toBeGreaterThanOrEqual(before);
      }),
    ),
  );

  it(
    "leaves the consent record null when dietaryConsent is false, and clears it on re-submit",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const priya = yield* lookupGuest("Ada");

        yield* rsvpService.recordReply({
          guestId: priya.id,
          eventId: RECEPTION_ID,
          status: "declined",
          dietary: "",
          dietaryPresets: [],
          dietaryConsent: false,
        });
        const read = () =>
          Effect.promise(() =>
            Promise.resolve(
              db
                .select({
                  at: rsvpsTable.dietaryConsentAt,
                  version: rsvpsTable.dietaryConsentVersion,
                })
                .from(rsvpsTable)
                .where(and(eq(rsvpsTable.guestId, priya.id), eq(rsvpsTable.eventId, RECEPTION_ID)))
                .all(),
            ).then((rows) => rows[0]),
          );
        expect((yield* read())?.at).toBeNull();
        expect((yield* read())?.version).toBeNull();

        yield* rsvpService.recordReply({
          guestId: priya.id,
          eventId: RECEPTION_ID,
          status: "attending",
          dietary: "Halal",
          dietaryPresets: [],
          dietaryConsent: true,
        });
        expect((yield* read())?.version).toBe(GUEST_DIETARY_CONSENT.version);

        yield* rsvpService.recordReply({
          guestId: priya.id,
          eventId: RECEPTION_ID,
          status: "attending",
          dietary: "",
          dietaryPresets: [],
          dietaryConsent: false,
        });
        expect((yield* read())?.at).toBeNull();
        expect((yield* read())?.version).toBeNull();
      }),
    ),
  );

  it(
    "reports consentCurrent false for a record of the wording that named dietary needs alone",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const priya = yield* lookupGuest("Ada");
        yield* rsvpService.recordReply({
          guestId: priya.id,
          eventId: RECEPTION_ID,
          status: "attending",
          dietary: "",
          dietaryPresets: ["halal"],
          dietaryConsent: true,
          consentVersion: GUEST_RSVP_CONSENT.version,
        });

        const current = yield* rsvpService.getRsvpsForFamily(priya.familyId);
        expect(current.find((r) => r.eventId === RECEPTION_ID)?.consentCurrent).toBe(true);

        yield* Effect.promise(() =>
          Promise.resolve(
            db
              .update(rsvpsTable)
              .set({ dietaryConsentVersion: GUEST_DIETARY_CONSENT.version })
              .where(and(eq(rsvpsTable.guestId, priya.id), eq(rsvpsTable.eventId, RECEPTION_ID)))
              .run(),
          ),
        );

        const stale = yield* rsvpService.getRsvpsForFamily(priya.familyId);
        const row = stale.find((r) => r.eventId === RECEPTION_ID);
        expect(row?.consentCurrent).toBe(false);
        expect(row?.dietaryPresets).toEqual(["halal"]);
      }),
    ),
  );
});

describe("rsvpService.submitRsvpsAndList", () => {
  it(
    "upserts multiple guests × events in one batch, preserving status + dietary",
    withDb(
      Effect.gen(function* () {
        const bo = yield* lookupGuest("Bo");
        const cleo = yield* lookupGuest("Cleo");

        yield* rsvpService.submitRsvpsAndList(
          [
            {
              guestId: bo.id,
              eventId: HINDU_ID,
              status: "attending",
              dietary: "",
              dietaryPresets: [],
              dietaryConsent: false,
            },
            {
              guestId: bo.id,
              eventId: RECEPTION_ID,
              status: "declined",
              dietary: "",
              dietaryPresets: [],
              dietaryConsent: false,
            },
            {
              guestId: cleo.id,
              eventId: HINDU_ID,
              status: "maybe",
              dietary: "Vegan, no shellfish",
              dietaryPresets: [],
              dietaryConsent: true,
            },
          ],
          bo.familyId,
        );

        const rsvps = yield* rsvpService.getRsvpsForFamily(bo.familyId);
        expect(rsvps).toHaveLength(3);

        const byPair = new Map(rsvps.map((r) => [`${r.guestId}::${r.eventId}`, r]));
        expect(byPair.get(`${bo.id}::${HINDU_ID}`)?.status).toBe("attending");
        expect(byPair.get(`${bo.id}::${RECEPTION_ID}`)?.status).toBe("declined");
        const cleoHindu = byPair.get(`${cleo.id}::${HINDU_ID}`);
        expect(cleoHindu?.status).toBe("maybe");
        expect(cleoHindu?.dietary).toBe("Vegan, no shellfish");
      }),
    ),
  );

  it(
    "is upsert-correct within a batch — a (guest,event) pair already present is updated in place, not duplicated",
    withDb(
      Effect.gen(function* () {
        const ada = yield* lookupGuest("Ada");

        yield* rsvpService.submitRsvpsAndList(
          [
            {
              guestId: ada.id,
              eventId: HINDU_ID,
              status: "attending",
              dietary: "",
              dietaryPresets: [],
              dietaryConsent: false,
            },
          ],
          ada.familyId,
        );
        yield* rsvpService.submitRsvpsAndList(
          [
            {
              guestId: ada.id,
              eventId: HINDU_ID,
              status: "declined",
              dietary: "",
              dietaryPresets: [],
              dietaryConsent: false,
            },
            {
              guestId: ada.id,
              eventId: RECEPTION_ID,
              status: "attending",
              dietary: "",
              dietaryPresets: [],
              dietaryConsent: false,
            },
          ],
          ada.familyId,
        );

        const rsvps = yield* rsvpService.getRsvpsForFamily(ada.familyId);
        const hindu = rsvps.filter((r) => r.eventId === HINDU_ID);
        expect(hindu).toHaveLength(1);
        expect(hindu[0]!.status).toBe("declined");
        expect(rsvps).toHaveLength(2);
      }),
    ),
  );

  it(
    "stamps the consent record per-pair within a batch (set for the consented pair, null for the rest)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* lookupGuest("Ada");

        yield* rsvpService.submitRsvpsAndList(
          [
            {
              guestId: ada.id,
              eventId: HINDU_ID,
              status: "attending",
              dietary: "Coeliac",
              dietaryPresets: [],
              dietaryConsent: true,
            },
            {
              guestId: ada.id,
              eventId: RECEPTION_ID,
              status: "attending",
              dietary: "",
              dietaryPresets: [],
              dietaryConsent: false,
            },
          ],
          ada.familyId,
        );

        const consentFor = (eventId: string) =>
          Effect.promise(() =>
            Promise.resolve(
              db
                .select({
                  at: rsvpsTable.dietaryConsentAt,
                  version: rsvpsTable.dietaryConsentVersion,
                })
                .from(rsvpsTable)
                .where(and(eq(rsvpsTable.guestId, ada.id), eq(rsvpsTable.eventId, eventId)))
                .all(),
            ).then((rows) => rows[0]),
          );

        expect((yield* consentFor(HINDU_ID))?.version).toBe(GUEST_DIETARY_CONSENT.version);
        expect((yield* consentFor(HINDU_ID))?.at).toBeInstanceOf(Temporal.Instant);
        expect((yield* consentFor(RECEPTION_ID))?.at).toBeNull();
        expect((yield* consentFor(RECEPTION_ID))?.version).toBeNull();
      }),
    ),
  );

  it(
    "an empty batch is a no-op",
    withDb(
      Effect.gen(function* () {
        const ada = yield* lookupGuest("Ada");
        yield* rsvpService.submitRsvpsAndList([], ada.familyId);
        const rsvps = yield* rsvpService.getRsvpsForFamily(ada.familyId);
        expect(rsvps).toHaveLength(0);
      }),
    ),
  );
});

describe("rsvpService.getRsvpsForFamily", () => {
  it("reports consent current only against the copy the person's box shows", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const run = <A, E>(eff: Effect.Effect<A, E, DbService>) =>
      Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const reply = (
      guestId: string,
      consentSource: "guest" | "organiser_attested" | "inviter_attested",
    ) =>
      run(
        rsvpService.recordReply({
          guestId,
          eventId: HINDU_ID,
          status: "attending",
          dietary: "",
          dietaryPresets: ["nuts"],
          dietaryConsent: true,
          consentSource,
          consentVersion: rsvpConsentVersionFor(consentSource, guestId === samId),
        }),
      );

    await reply(samId, "inviter_attested");
    await reply(bo.id, "organiser_attested");
    const rows = await run(rsvpService.getRsvpsForFamily(bo.familyId));
    const sam = rows.find((r) => r.guestId === samId);
    expect(sam?.consentCurrent).toBe(true);
    expect(rows.find((r) => r.guestId === bo.id)?.consentCurrent).toBe(false);
    await reply(bo.id, "guest");
    const currentOf = async () =>
      (await run(rsvpService.getRsvpsForFamily(bo.familyId))).find((r) => r.guestId === bo.id)
        ?.consentCurrent;
    expect(await currentOf()).toBe(true);
    await reply(bo.id, "organiser_attested");
    expect(await currentOf()).toBe(false);
    expect(
      db
        .select({ version: rsvpsTable.dietaryConsentVersion })
        .from(rsvpsTable)
        .where(eq(rsvpsTable.guestId, samId))
        .get()?.version,
    ).toBe(PLUS_ONE_RSVP_ATTESTATION.version);
    expect(Object.keys(sam ?? {}).toSorted()).toEqual(
      [
        "consentCurrent",
        "dietary",
        "dietaryPresets",
        "eventId",
        "guestId",
        "status",
        "submittedBy",
      ].toSorted(),
    );
  });
});

describe("the consent record of a reply that holds answers", () => {
  const setUp = (scope: "person" | "household") => {
    const db = createDb(":memory:");
    seedDb(db);
    const bo = guestNamed(db, "Bo");
    const now = new Date();
    const question = {
      weddingId: BOOTSTRAP_WEDDING_ID,
      kind: "text",
      scope,
      prompt: "A song?",
      createdAt: instantOf(now),
      updatedAt: instantOf(now),
    } as const;
    db.insert(rsvpQuestions)
      .values([
        { ...question, id: "rq_consent", eventId: RECEPTION_ID },
        { ...question, id: "rq_elsewhere", eventId: HINDU_ID },
      ])
      .run();
    const reply = (guestId: string, extra: Partial<RsvpInput>): RsvpInput => ({
      guestId,
      eventId: RECEPTION_ID,
      status: "attending",
      dietary: "",
      dietaryPresets: [],
      dietaryConsent: false,
      ...extra,
    });
    const submit = (input: RsvpInput) =>
      Effect.runPromise(rsvpService.recordReply(input).pipe(Effect.provideService(DbService, db)));
    const answer = {
      questionId: "rq_consent",
      eventId: RECEPTION_ID,
      textValue: "ABBA",
      updatedAt: instantOf(now),
    };
    const hold = (at: { questionId?: string; eventId?: string } = {}) =>
      scope === "person"
        ? db
            .insert(rsvpAnswers)
            .values({ ...answer, ...at, guestId: bo.id, answeredBy: "guest" })
            .run()
        : db
            .insert(rsvpHouseholdAnswers)
            .values({ ...answer, ...at, familyId: bo.familyId, answeredBy: "household" })
            .run();
    const holdElsewhere = () => hold({ questionId: "rq_elsewhere", eventId: HINDU_ID });
    const release = () => {
      db.delete(rsvpAnswers).where(eq(rsvpAnswers.eventId, RECEPTION_ID)).run();
      db.delete(rsvpHouseholdAnswers).where(eq(rsvpHouseholdAnswers.eventId, RECEPTION_ID)).run();
    };
    const recordOf = (guestId: string) =>
      db
        .select({
          version: rsvpsTable.dietaryConsentVersion,
          at: rsvpsTable.dietaryConsentAt,
          source: rsvpsTable.consentSource,
          hostVersion: rsvpsTable.hostAttestedVersion,
          hostAt: rsvpsTable.hostAttestedAt,
          hostBy: rsvpsTable.hostAttestedByOsnProfileId,
        })
        .from(rsvpsTable)
        .where(and(eq(rsvpsTable.guestId, guestId), eq(rsvpsTable.eventId, RECEPTION_ID)))
        .get();
    return { db, bo, reply, submit, hold, holdElsewhere, release, recordOf };
  };

  const rsvpTick = { dietaryConsent: true, consentVersion: GUEST_RSVP_CONSENT.version };
  const outcome = (saving: Promise<unknown>) =>
    saving.then(
      () => "saved",
      (error: { _tag?: string }) => error._tag ?? String(error),
    );

  for (const scope of ["person", "household"] as const) {
    it(`keeps the record behind a ${scope} answer when the box arrives unticked, and clears it once that event's answer is gone`, async () => {
      const { bo, reply, submit, hold, holdElsewhere, release, recordOf } = setUp(scope);
      await submit(reply(bo.id, rsvpTick));
      const given = recordOf(bo.id);
      hold();
      holdElsewhere();
      await submit(reply(bo.id, { status: "maybe" }));
      expect(recordOf(bo.id)).toEqual(given);
      release();
      await submit(reply(bo.id, {}));
      expect(recordOf(bo.id)).toMatchObject({ version: null, at: null });
    });
  }

  it("keeps the RSVP record when the same guest ticks the dietary-only copy", async () => {
    const { db, bo, reply, submit, hold, recordOf } = setUp("person");
    await submit(reply(bo.id, rsvpTick));
    db.update(rsvpsTable)
      .set({ dietaryConsentAt: Temporal.Instant.from("2026-01-02T03:04:05Z") })
      .where(eq(rsvpsTable.guestId, bo.id))
      .run();
    const given = recordOf(bo.id);
    hold();
    await submit(reply(bo.id, { dietary: "Halal", dietaryConsent: true }));
    expect(recordOf(bo.id)).toEqual(given);
  });

  it("refuses the dietary-only copy from another kind of writer while the record covers an answer, and takes it once the answer is gone", async () => {
    for (const scope of ["person", "household"] as const) {
      const { bo, reply, submit, hold, release, recordOf } = setUp(scope);
      await submit(reply(bo.id, rsvpTick));
      const given = recordOf(bo.id);
      hold();
      const organisers = reply(bo.id, {
        dietary: "Halal",
        dietaryConsent: true,
        consentSource: "organiser_attested",
      });
      expect(await outcome(submit(organisers))).toBe("ConsentOutdated");
      expect(recordOf(bo.id)).toEqual(given);
      release();
      expect(await outcome(submit(organisers))).toBe("saved");
      expect(recordOf(bo.id)).toEqual({
        ...given!,
        hostVersion: ORGANISER_DIETARY_ATTESTATION.version,
        hostAt: expect.any(Temporal.Instant),
      });
    }
  });

  it("takes the dietary-only copy from another kind of writer over an answer no record covers", async () => {
    const version = ORGANISER_DIETARY_ATTESTATION.version;
    for (const [given, left] of [
      [{}, { source: "organiser_attested", version, hostVersion: null }],
      [
        { dietary: "Halal", dietaryConsent: true },
        { source: "guest", version: GUEST_DIETARY_CONSENT.version, hostVersion: version },
      ],
    ] as const) {
      const { bo, reply, submit, hold, recordOf } = setUp("person");
      await submit(reply(bo.id, given));
      hold();
      const organisers = {
        dietary: "Vegan",
        dietaryConsent: true,
        consentSource: "organiser_attested",
      } as const;
      expect(await outcome(submit(reply(bo.id, organisers)))).toBe("saved");
      expect(recordOf(bo.id)).toMatchObject(left);
    }
  });

  it("lets another kind of writer save a status, or empty the dietary needs, over a record that covers an answer", async () => {
    const { bo, reply, submit, hold, recordOf } = setUp("person");
    await submit(reply(bo.id, rsvpTick));
    const given = recordOf(bo.id);
    hold();
    await submit(reply(bo.id, { status: "maybe", consentSource: "organiser_attested" }));
    expect(recordOf(bo.id)).toEqual(given);
  });

  const byHost = {
    dietary: "Vegan",
    dietaryConsent: true,
    consentSource: "organiser_attested",
    consentVersion: ORGANISER_RSVP_ATTESTATION.version,
    recordedByOsnProfileId: "usr_host",
  } as const;
  const noHost = { hostVersion: null, hostAt: null, hostBy: null };

  it("puts the guest's own RSVP tick over everything and drops the host's record beside it, whether or not the save brings data", async () => {
    for (const tick of [
      rsvpTick,
      { ...rsvpTick, dietary: "Halal" },
      { consentVersion: GUEST_RSVP_CONSENT.version, answersConsent: "stamp" },
    ] as const) {
      const { bo, reply, submit, hold, recordOf } = setUp("person");
      await submit(reply(bo.id, { dietary: "Halal", dietaryConsent: true }));
      hold();
      await submit(reply(bo.id, byHost));
      expect(recordOf(bo.id)).toMatchObject({
        source: "guest",
        version: GUEST_DIETARY_CONSENT.version,
        hostVersion: ORGANISER_RSVP_ATTESTATION.version,
        hostBy: "usr_host",
      });
      await submit(reply(bo.id, tick));
      expect(recordOf(bo.id)).toMatchObject({
        source: "guest",
        version: GUEST_RSVP_CONSENT.version,
        ...noHost,
      });
    }
  });

  it("takes a guest's dietary-only tick beside a host's record that covers an answer, and drops that record once none is held", async () => {
    const { db, bo, reply, submit, hold, release, recordOf } = setUp("person");
    const needs = reply(bo.id, { dietary: "Halal", dietaryConsent: true });
    await submit(needs);
    hold();
    await submit(reply(bo.id, byHost));
    const first = Temporal.Instant.from("2026-01-02T03:04:05Z");
    db.update(rsvpsTable)
      .set({ dietaryConsentAt: first })
      .where(eq(rsvpsTable.guestId, bo.id))
      .run();
    const { hostVersion, hostAt, hostBy } = recordOf(bo.id)!;
    expect(await outcome(submit(needs))).toBe("saved");
    const ticked = recordOf(bo.id);
    expect(ticked).toMatchObject({
      source: "guest",
      version: GUEST_DIETARY_CONSENT.version,
      hostVersion,
      hostAt,
      hostBy,
    });
    expect(ticked?.at).not.toEqual(first);
    release();
    await submit(needs);
    expect(recordOf(bo.id)).toMatchObject({ source: "guest", ...noHost });
  });

  it("keeps both records when the guest's box arrives unticked over an answer, and drops both with it", async () => {
    const { bo, reply, submit, hold, release, recordOf } = setUp("person");
    await submit(reply(bo.id, { dietary: "Halal", dietaryConsent: true }));
    hold();
    await submit(reply(bo.id, byHost));
    const given = recordOf(bo.id);
    await submit(reply(bo.id, { status: "maybe" }));
    expect(recordOf(bo.id)).toEqual(given);
    release();
    await submit(reply(bo.id, {}));
    expect(recordOf(bo.id)).toMatchObject({ version: null, at: null, ...noHost });
  });

  it("does not keep a plus-one's record for the household's answer", async () => {
    const { db, bo, reply, submit, hold, recordOf } = setUp("household");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const sam = { consentSource: "inviter_attested", plusOne: true } as const;
    await submit(
      reply(samId, {
        ...sam,
        dietaryConsent: true,
        consentVersion: PLUS_ONE_RSVP_ATTESTATION.version,
      }),
    );
    hold();
    await submit(reply(samId, sam));
    expect(recordOf(samId)).toMatchObject({ version: null, at: null });
  });
});

describe("an answer whose checks fail inside the write", () => {
  const setUp = () => {
    const db = createDb(":memory:");
    seedDb(db);
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    const bo = guestNamed(db, "Bo");
    const now = new Date();
    const question = {
      weddingId: BOOTSTRAP_WEDDING_ID,
      createdAt: instantOf(now),
      updatedAt: instantOf(now),
      prompt: "?",
    };
    db.insert(rsvpQuestions)
      .values([
        { ...question, id: "rq_meal", eventId: RECEPTION_ID, kind: "meal", scope: "person" },
        { ...question, id: "rq_bus", eventId: RECEPTION_ID, kind: "yes_no", scope: "household" },
      ])
      .run();
    db.insert(rsvpQuestionOptions)
      .values({
        id: "rqo_beef",
        questionId: "rq_meal",
        label: "Beef",
        sortOrder: 0,
        createdAt: instantOf(now),
      })
      .run();
    const rev = db.select({ rev: rsvpQuestions.rev }).from(rsvpQuestions).get()!.rev;
    const writes = (scope: "person" | "household", plusOne: boolean): AnswerWrites => ({
      familyId: bo.familyId,
      person:
        scope === "household"
          ? []
          : [
              {
                questionId: "rq_meal",
                eventId: RECEPTION_ID,
                guestId: bo.id,
                rev,
                kind: "meal",
                value: { optionId: "rqo_beef" },
                answeredBy: "guest",
                plusOne,
              },
            ],
      household:
        scope === "person"
          ? []
          : [
              {
                questionId: "rq_bus",
                eventId: RECEPTION_ID,
                rev,
                kind: "yes_no",
                value: { boolValue: true },
                answeredBy: "household",
              },
            ],
      personClears: [],
      householdClears: [],
      pairs: new Set([pairKey(bo.id, RECEPTION_ID)]),
    });
    const save = (scope: "person" | "household", extra: Partial<RsvpInput> = {}, plusOne = false) =>
      Effect.runPromise(
        rsvpService
          .submitRsvpsAndList(
            [
              {
                guestId: bo.id,
                eventId: RECEPTION_ID,
                status: "attending",
                dietary: "",
                dietaryPresets: [],
                dietaryConsent: true,
                consentVersion: GUEST_RSVP_CONSENT.version,
                ...extra,
              },
            ],
            bo.familyId,
            undefined,
            writes(scope, plusOne),
          )
          .pipe(
            Effect.as("saved"),
            Effect.catch((e) => Effect.succeed(e._tag)),
            Effect.provideService(DbService, db),
          ),
      );
    const answers = () => [
      ...db.select().from(rsvpAnswers).all(),
      ...db.select().from(rsvpHouseholdAnswers).all(),
    ];
    return { db, bo, save, answers };
  };

  const dietaryOnly = { consentVersion: GUEST_DIETARY_CONSENT.version };
  const cases: Array<{
    when: string;
    reply?: Partial<RsvpInput>;
    before?: (db: ReturnType<typeof setUp>["db"], boId: string) => void;
  }> = [
    { when: "the reply does not attend", reply: { status: "declined" } },
    { when: "the reply holds no consent", reply: { dietaryConsent: false } },
    { when: "the consent is to the dietary-only copy", reply: dietaryOnly },
    {
      when: "the consent is another writer's",
      reply: { consentSource: "organiser_attested" },
    },
    {
      when: "the organiser's consent names a plus-one",
      reply: {
        consentSource: "organiser_attested",
        consentVersion: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
      },
    },
    {
      when: "the only consent is on the reply to another event",
      reply: { dietaryConsent: false },
      before: (db, boId) =>
        db
          .insert(rsvpsTable)
          .values({
            id: "rsvp_elsewhere",
            guestId: boId,
            eventId: HINDU_ID,
            status: "attending",
            dietaryConsentAt: instantOf(new Date()),
            dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
            createdAt: instantOf(new Date()),
          })
          .run(),
    },
    {
      when: "the invitation is gone",
      before: (db, boId) =>
        db
          .delete(guestEvents)
          .where(and(eq(guestEvents.guestId, boId), eq(guestEvents.eventId, RECEPTION_ID)))
          .run(),
    },
    {
      when: "the question is retired",
      before: (db) => db.update(rsvpQuestions).set({ retiredAt: Temporal.Now.instant() }).run(),
    },
    {
      when: "the question moved to a new rev",
      before: (db) => db.update(rsvpQuestions).set({ rev: 99 }).run(),
    },
    {
      when: "the wedding has left gold",
      before: (db) => setTier(db, BOOTSTRAP_WEDDING_ID, "ivory"),
    },
  ];

  for (const scope of ["person", "household"] as const) {
    it(`saves a ${scope} answer whose checks hold`, async () => {
      const { save, answers } = setUp();
      expect(await save(scope)).toBe("saved");
      expect(answers()).toHaveLength(1);
    });

    for (const { when, reply, before } of cases) {
      it(`refuses a ${scope} answer with QuestionChanged when ${when}`, async () => {
        const { db, bo, save, answers } = setUp();
        before?.(db, bo.id);
        expect(await save(scope, reply)).toBe("QuestionChanged");
        expect(answers()).toEqual([]);
      });
    }
  }

  it("takes a plus-one's answer on the organiser's consent for a plus-one, and refuses it on the one for a guest", async () => {
    for (const [consentVersion, outcome] of [
      [ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version, "saved"],
      [ORGANISER_RSVP_ATTESTATION.version, "QuestionChanged"],
    ] as const) {
      const { save, answers } = setUp();
      const reply = { consentSource: "organiser_attested", consentVersion } as const;
      expect(await save("person", reply, true)).toBe(outcome);
      expect(answers()).toHaveLength(outcome === "saved" ? 1 : 0);
    }
  });
});

describe("rsvpService.submitRsvpsAndList with an attested name", () => {
  const setUp = () => {
    const db = createDb(":memory:");
    seedDb(db);
    const run = <A, E>(eff: Effect.Effect<A, E, DbService>) =>
      Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Park" });
    const attested = (attestedName: string, status: "attending" | "declined" = "attending") => ({
      guestId: samId,
      eventId: HINDU_ID,
      status,
      dietary: "",
      dietaryPresets: ["nuts" as const],
      dietaryConsent: true,
      consentSource: "inviter_attested" as const,
      attestedName,
    });
    const stored = () =>
      db
        .select({ status: rsvpsTable.status })
        .from(rsvpsTable)
        .where(eq(rsvpsTable.guestId, samId))
        .all();
    const rename = (firstName: string) =>
      db.update(guests).set({ firstName }).where(eq(guests.id, samId)).run();
    return { db, run, bo, samId, attested, stored, rename };
  };

  it("writes the reply while the row carries the name, trimmed either side", async () => {
    const { run, bo, attested, stored } = setUp();
    await run(rsvpService.submitRsvpsAndList([attested("  Sam Park ")], bo.familyId));
    expect(stored()).toEqual([{ status: "attending" }]);
  });

  it("refuses a reply attested for a name the row no longer carries", async () => {
    const { run, bo, attested, stored, rename } = setUp();
    rename("Alex");
    const refused = await run(
      Effect.flip(rsvpService.submitRsvpsAndList([attested("Sam Park")], bo.familyId)),
    );
    expect(refused._tag).toBe("PlusOneChanged");
    expect(stored()).toEqual([]);
  });

  it("refuses it over a stored reply too, leaving that reply as it was", async () => {
    const { run, bo, attested, stored, rename } = setUp();
    await run(rsvpService.submitRsvpsAndList([attested("Sam Park")], bo.familyId));
    rename("Alex");
    const refused = await run(
      Effect.flip(rsvpService.submitRsvpsAndList([attested("Sam Park", "declined")], bo.familyId)),
    );
    expect(refused._tag).toBe("PlusOneChanged");
    expect(stored()).toEqual([{ status: "attending" }]);
  });

  it("stores the last reply a body gives for a pair, as before", async () => {
    const { run, bo, attested, stored } = setUp();
    const statusOnly = {
      guestId: attested("").guestId,
      eventId: HINDU_ID,
      status: "declined" as const,
      dietary: "",
      dietaryPresets: [],
      dietaryConsent: false,
      consentSource: "inviter_attested" as const,
    };
    const upserted = (status: "attending" | "declined") =>
      counterValue(CIRE_METRICS.rsvpUpserted, { status, source: "guest", result: "ok" });
    const [attending, declined] = [await upserted("attending"), await upserted("declined")];
    await run(
      rsvpService.submitRsvpsAndList([statusOnly, attested("Sam Park", "attending")], bo.familyId),
    );
    expect(stored()).toEqual([{ status: "attending" }]);
    expect(await upserted("attending")).toBe(attending + 1);
    expect(await upserted("declined")).toBe(declined);
    await run(
      rsvpService.submitRsvpsAndList([attested("Sam Park", "attending"), statusOnly], bo.familyId),
    );
    expect(stored()).toEqual([{ status: "declined" }]);
    expect(await upserted("attending")).toBe(attending + 1);
    expect(await upserted("declined")).toBe(declined + 1);
  });

  it("leaves any other write failure a defect, attested or not", async () => {
    const { db, bo, attested } = setUp();
    for (const reply of [
      { ...attested("Sam Park"), eventId: "evt_missing" },
      { ...attested("Sam Park"), eventId: "evt_missing", attestedName: undefined },
    ]) {
      const exit = await Effect.runPromiseExit(
        rsvpService
          .submitRsvpsAndList([reply], bo.familyId)
          .pipe(Effect.provideService(DbService, db)),
      );
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
      expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause)).toBe(false);
    }
  });
});

describe("isReplyChangedRefusal", () => {
  it("knows the refusal as bun:sqlite and D1 each report it, and no other column's", () => {
    const refused = "NOT NULL constraint failed: rsvps.dietary";
    for (const text of [refused, `D1_ERROR: ${refused}: SQLITE_CONSTRAINT`]) {
      expect(isReplyChangedRefusal(new Error(text))).toBe(true);
    }
    for (const text of [`${refused}_presets`, "NOT NULL constraint failed: rsvps.status"]) {
      expect(isReplyChangedRefusal(new Error(text))).toBe(false);
    }
  });
});

describe("isAttestedNameRefusal", () => {
  it("knows the refusal as bun:sqlite and D1 each report it", () => {
    expect(isAttestedNameRefusal(new Error("NOT NULL constraint failed: rsvps.status"))).toBe(true);
    expect(
      isAttestedNameRefusal(
        new Error(
          "D1_ERROR: NOT NULL constraint failed: rsvps.status: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_NOTNULL)",
        ),
      ),
    ).toBe(true);
  });

  it("reads it under a wrapper that keeps the database's text in its cause", () => {
    const wrapped = new Error("Failed query: insert into rsvps …", {
      cause: new Error("D1_ERROR: NOT NULL constraint failed: rsvps.status: SQLITE_CONSTRAINT"),
    });
    expect(isAttestedNameRefusal(wrapped)).toBe(true);
  });

  it("does not take any other failure for it", () => {
    for (const error of [
      new Error("NOT NULL constraint failed: rsvps.dietary"),
      new Error("NOT NULL constraint failed: guests.status"),
      new Error("UNIQUE constraint failed: rsvps.guest_id, rsvps.event_id"),
      new Error("FOREIGN KEY constraint failed"),
      "NOT NULL constraint failed: rsvps.status",
      null,
      undefined,
    ]) {
      expect(isAttestedNameRefusal(error)).toBe(false);
    }
  });
});
