import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestEvents,
  guests,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps,
  seatingAssignments,
  seatingPlans,
  seatingTables,
  weddingHosts,
} from "@cire/db";
import {
  GUEST_DIETARY_CONSENT,
  GUEST_RSVP_CONSENT,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
} from "@cire/dietary";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { MAX_CATERING_EXPORT_ROWS } from "../../src/services/catering-export";
import { MAX_RSVP_ANSWER_ROWS } from "../../src/services/rsvp-answers-view";
import { appRequest, failStatements, recordStatements, setTier } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { OLD_CONSENT } from "../test-helpers/old-consent";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";
import { zipTexts } from "../test-helpers/zip";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const HELPER = "usr_helper";
const STRANGER = "usr_bob";

const W = BOOTSTRAP_WEDDING_ID;
const REC = "evt_rec";
const CER = "evt_cer";
const OTHER_EVENT = "evt_other";

const MEAL = "rq_meal";
const BUS = "rq_bus";
const SONG = "rq_song";
const OLD = "rq_old";
const LAMB = "rqo_lamb";
const VEG = "rqo_veg";
const FISH = "rqo_fish";

const HIDDEN = "HIDDEN";

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

type Status = "attending" | "declined" | "maybe";

interface GuestFixture {
  id: string;
  familyId: string;
  firstName: string;
  lastName?: string;
  plusOneOf?: string;
  sortOrder?: number;
}

function addGuest(db: TestDb, guest: GuestFixture, eventIds: readonly string[]) {
  const now = Temporal.Now.instant();
  db.insert(guests)
    .values({
      id: guest.id,
      familyId: guest.familyId,
      firstName: guest.firstName,
      lastName: guest.lastName ?? "",
      plusOneOfGuestId: guest.plusOneOf ?? null,
      sortOrder: guest.sortOrder ?? 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  for (const eventId of eventIds) {
    db.insert(guestEvents).values({ guestId: guest.id, eventId }).run();
  }
}

function addFamily(db: TestDb, id: string, weddingId: string, familyName: string, extra = {}) {
  const now = Temporal.Now.instant();
  db.insert(families)
    .values({
      id,
      weddingId,
      publicId: `CODE-${id}`,
      familyName,
      createdAt: now,
      updatedAt: now,
      ...extra,
    })
    .run();
}

function addReply(
  db: TestDb,
  guestId: string,
  eventId: string,
  status: Status,
  opts: {
    consent?: "guest" | "inviter_attested" | "organiser_attested" | null;
    dietary?: string;
    presets?: string;
  } = {},
) {
  const source = opts.consent === undefined ? "guest" : opts.consent;
  const version = {
    guest: GUEST_RSVP_CONSENT.version,
    inviter_attested: PLUS_ONE_RSVP_ATTESTATION.version,
    organiser_attested: ORGANISER_RSVP_ATTESTATION.version,
  };
  db.insert(rsvps)
    .values({
      id: `rsvp_${guestId}_${eventId}`,
      guestId,
      eventId,
      status,
      dietary: opts.dietary ?? "",
      dietaryPresets: opts.presets ?? "",
      dietaryConsentAt: source === null ? null : Temporal.Now.instant(),
      dietaryConsentVersion: source === null ? null : version[source],
      consentSource: source ?? "guest",
      createdAt: Temporal.Now.instant(),
    })
    .run();
}

type Value = { optionId: string } | { textValue: string } | { boolValue: boolean };

function answer(
  db: TestDb,
  questionId: string,
  guestId: string,
  value: Value,
  opts: { by?: "guest" | "household" | "organiser"; eventId?: string } = {},
) {
  db.insert(rsvpAnswers)
    .values({
      questionId,
      eventId: opts.eventId ?? REC,
      guestId,
      answeredBy: opts.by ?? "guest",
      updatedAt: Temporal.Now.instant(),
      ...value,
    })
    .run();
}

function householdAnswer(db: TestDb, questionId: string, familyId: string, value: Value) {
  db.insert(rsvpHouseholdAnswers)
    .values({
      questionId,
      eventId: REC,
      familyId,
      answeredBy: "household",
      updatedAt: Temporal.Now.instant(),
      ...value,
    })
    .run();
}

function addQuestion(
  db: TestDb,
  id: string,
  eventId: string,
  kind: "text" | "yes_no" | "meal",
  scope: "person" | "household",
  prompt: string,
  opts: { weddingId?: string; sortOrder?: number; retired?: boolean } = {},
) {
  const now = Temporal.Now.instant();
  db.insert(rsvpQuestions)
    .values({
      id,
      weddingId: opts.weddingId ?? W,
      eventId,
      kind,
      scope,
      prompt,
      sortOrder: opts.sortOrder ?? 0,
      retiredAt: opts.retired ? now : null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function buildDb(tier: "ivory" | "gold" | "crimson" = "gold"): TestDb {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const now = Temporal.Now.instant();
  for (const [id, osnProfileId, role] of [
    ["whost_editor", EDITOR, "editor"],
    ["whost_viewer", VIEWER, "viewer"],
    ["whost_helper", HELPER, "helper"],
  ] as const) {
    db.insert(weddingHosts)
      .values({ id, weddingId: W, osnProfileId, addedByOsnProfileId: OWNER, role, createdAt: now })
      .run();
  }
  insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other", owners: [STRANGER] });
  setTier(db, W, tier);
  setTier(db, "wed_other", "gold");

  const event = (id: string, weddingId: string, name: string, sortOrder: number) => ({
    id,
    weddingId,
    slug: id,
    name,
    startAt: "2027-03-01T15:00",
    endAt: "",
    timezone: "Australia/Sydney",
    sortOrder,
  });
  db.insert(events)
    .values([
      event(CER, W, "Ceremony", 0),
      event(REC, W, "Reception", 1),
      event(OTHER_EVENT, "wed_other", `${HIDDEN} reception`, 0),
    ])
    .run();

  addQuestion(db, MEAL, REC, "meal", "person", "Main course", { sortOrder: 0 });
  addQuestion(db, SONG, REC, "text", "person", "A song?", { sortOrder: 1 });
  addQuestion(db, BUS, REC, "yes_no", "household", "Bus home?", { sortOrder: 2 });
  addQuestion(db, OLD, REC, "text", "person", "First dance?", { sortOrder: 3, retired: true });
  addQuestion(db, "rq_other", OTHER_EVENT, "text", "person", "Theirs", { weddingId: "wed_other" });
  db.insert(rsvpQuestionOptions)
    .values([
      { id: LAMB, questionId: MEAL, label: "Lamb", sortOrder: 0, createdAt: now },
      { id: VEG, questionId: MEAL, label: "Vegetarian", sortOrder: 1, createdAt: now },
      {
        id: FISH,
        questionId: MEAL,
        label: "Fish",
        sortOrder: 2,
        retiredAt: now,
        createdAt: now,
      },
      {
        id: "rqo_unpicked",
        questionId: MEAL,
        label: "Goose",
        sortOrder: 3,
        retiredAt: now,
        createdAt: now,
      },
    ])
    .run();

  addFamily(db, "fam_a", W, "Alpha");
  addGuest(db, { id: "g_ada", familyId: "fam_a", firstName: "Ada", lastName: "A", sortOrder: 0 }, [
    REC,
    CER,
  ]);
  addGuest(db, { id: "g_bo", familyId: "fam_a", firstName: "Bo", sortOrder: 1 }, [REC]);
  addReply(db, "g_ada", REC, "attending", { dietary: " No onion ", presets: "vegan,nuts,other" });
  addReply(db, "g_ada", CER, "attending", { consent: null });
  addReply(db, "g_bo", REC, "attending");
  answer(db, MEAL, "g_ada", { optionId: LAMB });
  answer(db, MEAL, "g_bo", { optionId: FISH }, { by: "household" });
  answer(db, SONG, "g_ada", { textValue: "Waterloo" });
  answer(db, OLD, "g_ada", { textValue: "Slow" });
  householdAnswer(db, BUS, "fam_a", { boolValue: true });

  addFamily(db, "fam_p", W, "Papa");
  addGuest(db, { id: "g_pat", familyId: "fam_p", firstName: "Pat", sortOrder: 0 }, [REC]);
  addGuest(
    db,
    { id: "g_gus", familyId: "fam_p", firstName: "Gus", plusOneOf: "g_pat", sortOrder: 0 },
    [REC],
  );
  addReply(db, "g_pat", REC, "attending");
  addReply(db, "g_gus", REC, "attending", { consent: "inviter_attested", presets: "halal" });
  answer(db, MEAL, "g_pat", { optionId: VEG });
  householdAnswer(db, BUS, "fam_p", { boolValue: false });

  addFamily(db, "fam_d", W, "Delta");
  addGuest(db, { id: "g_dee", familyId: "fam_d", firstName: "Dee" }, [REC]);
  addReply(db, "g_dee", REC, "attending", { consent: "organiser_attested" });
  answer(db, MEAL, "g_dee", { optionId: LAMB }, { by: "organiser" });

  hideFrom(db);
  return db;
}

function hideFrom(db: TestDb) {
  const now = Temporal.Now.instant();
  addFamily(db, "fam_no", W, `${HIDDEN} declined`);
  addGuest(db, { id: "g_no", familyId: "fam_no", firstName: "Nadia" }, [REC]);
  addReply(db, "g_no", REC, "declined", { dietary: `${HIDDEN} note`, presets: "kosher" });
  addGuest(db, { id: "g_may", familyId: "fam_no", firstName: "May", sortOrder: 1 }, [REC]);
  addReply(db, "g_may", REC, "maybe");

  addFamily(db, "fam_bare", W, "Bare");
  addGuest(db, { id: "g_bare", familyId: "fam_bare", firstName: "Barney" }, [REC]);
  addReply(db, "g_bare", REC, "attending", {
    consent: null,
    dietary: `${HIDDEN} note`,
    presets: "kosher",
  });

  addFamily(db, "fam_host", W, `${HIDDEN} host`, { kind: "host" });
  addGuest(db, { id: "g_host", familyId: "fam_host", firstName: "Host" }, [REC]);
  addReply(db, "g_host", REC, "attending", { dietary: `${HIDDEN} note`, presets: "kosher" });

  addFamily(db, "fam_gone", W, `${HIDDEN} withdrawn`, { deactivatedAt: now });
  addGuest(db, { id: "g_gone", familyId: "fam_gone", firstName: "Gwen" }, [REC]);
  addReply(db, "g_gone", REC, "attending", { dietary: `${HIDDEN} note`, presets: "kosher" });

  for (const guestId of ["g_no", "g_may", "g_bare", "g_host", "g_gone"]) {
    answer(db, MEAL, guestId, { optionId: LAMB });
    answer(db, SONG, guestId, { textValue: `${HIDDEN} song of ${guestId}` });
  }
  for (const familyId of ["fam_no", "fam_bare", "fam_host", "fam_gone"]) {
    householdAnswer(db, BUS, familyId, { boolValue: true });
  }

  addFamily(db, "fam_x", "wed_other", `${HIDDEN} Xeno`);
  addGuest(db, { id: "g_xeno", familyId: "fam_x", firstName: "Xeno" }, [OTHER_EVENT]);
  addReply(db, "g_xeno", OTHER_EVENT, "attending");
  answer(db, "rq_other", "g_xeno", { textValue: `${HIDDEN} theirs` }, { eventId: OTHER_EVENT });
}

const generous = () => createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 });

function appOn(db: TestDb, exportLimiter = generous()) {
  return createApp(db, {
    osnTestKey: auth.key,
    exportLimiter,
    archiveLimiter: generous(),
    effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
  });
}
type App = ReturnType<typeof createApp>;

async function get(app: App, path: string, profileId?: string, method = "GET"): Promise<Response> {
  const headers: Record<string, string> = {};
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, { method, headers });
}

const base = `/api/organiser/weddings/${W}`;
const answersPath = (eventId: string) => `${base}/rsvp-answers?event=${eventId}`;
const EXPORTS = ["rsvp-answers.csv", "catering.csv", "catering-totals.csv"] as const;

async function linesOf(app: App, file: string): Promise<string[]> {
  const res = await get(app, `${base}/${file}`, OWNER);
  expect(res.status).toBe(200);
  return (await res.text()).split("\r\n");
}

interface View {
  answers: {
    questionId: string;
    guestId: string | null;
    familyId: string;
    firstName: string | null;
    lastName: string | null;
    familyName: string;
    optionId: string | null;
    textValue: string | null;
    boolValue: boolean | null;
    optionRetired: boolean;
    answeredBy: string;
  }[];
  complete: boolean;
  meal: {
    questionId: string;
    attending: number;
    confirmed: { optionId: string; label: string; count: number }[];
    needsReview: { guestId: string; optionId: string; label: string }[];
    noChoice: { guestId: string }[];
  } | null;
}

async function view(app: App, eventId = REC, as = VIEWER): Promise<View> {
  const res = await get(app, answersPath(eventId), as);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toContain("no-store");
  return (await res.json()) as View;
}

const ANSWERS_CSV = [
  "Event,Question,Question Retired,Household,Guest,Answer,Answered By",
  "Reception,Main course,No,Alpha,Ada A,Lamb,Guest",
  "Reception,Main course,No,Alpha,Bo,Fish (removed),Household",
  "Reception,Main course,No,Delta,Dee,Lamb,Organiser",
  "Reception,Main course,No,Papa,Pat,Vegetarian,Guest",
  "Reception,A song?,No,Alpha,Ada A,Waterloo,Guest",
  "Reception,Bus home?,No,Alpha,,Yes,Household",
  "Reception,Bus home?,No,Papa,,No,Household",
  "Reception,First dance?,Yes,Alpha,Ada A,Slow,Guest",
];

const CATERING_CSV = [
  "Event,Table,Household,Guest,Meal,Dietary,Dietary Notes",
  "Ceremony,,Alpha,Ada A,,,",
  "Reception,Table 1,Alpha,Ada A,Lamb,Vegan; Nuts; Other,No onion",
  "Reception,,Alpha,Bo,Fish (removed),,",
  "Reception,,Bare,Barney,No choice,,",
  "Reception,,Delta,Dee,Lamb,,",
  "Reception,,Papa,Pat,Vegetarian,,",
  "Reception,,Papa,Gus,No choice,Halal,",
];

const TOTALS_CSV = [
  "Event,Status,Meal,Guests",
  "Ceremony,Attending,,1",
  "Reception,Attending,,6",
  "Reception,Confirmed,Lamb,2",
  "Reception,Confirmed,Vegetarian,1",
  "Reception,Needs review,Fish (removed),1",
  "Reception,No choice,,2",
];

function seatAll(db: TestDb) {
  const now = Temporal.Now.instant();
  const plan = (id: string, selected: boolean) => ({
    id,
    weddingId: W,
    eventId: REC,
    name: id,
    selected,
    createdAt: now,
    updatedAt: now,
  });
  db.insert(seatingPlans)
    .values([plan("spl_used", true), plan("spl_spare", false)])
    .run();
  const table = (id: string, planId: string, name: string) => ({
    id,
    weddingId: W,
    eventId: REC,
    planId,
    name,
    capacity: 10,
    createdAt: now,
    updatedAt: now,
  });
  db.insert(seatingTables)
    .values([table("stb_1", "spl_used", "Table 1"), table("stb_spare", "spl_spare", "Spare table")])
    .run();
  const seat = (tableId: string, planId: string, guestId: string) => ({
    tableId,
    planId,
    eventId: REC,
    guestId,
    createdAt: now,
  });
  db.insert(seatingAssignments)
    .values([
      seat("stb_1", "spl_used", "g_ada"),
      seat("stb_spare", "spl_spare", "g_ada"),
      seat("stb_spare", "spl_spare", "g_bo"),
    ])
    .run();
  return seat;
}

describe("who may read and take away the answers", () => {
  it("shows the answers to every co-host at any tier, and to nobody else", async () => {
    for (const tier of ["ivory", "gold"] as const) {
      const app = appOn(buildDb(tier));
      for (const who of [OWNER, EDITOR, VIEWER]) {
        expect((await get(app, answersPath(REC), who)).status).toBe(200);
      }
      const helper = await get(app, answersPath(REC), HELPER);
      expect(helper.status).toBe(403);
      expect((await get(app, answersPath(REC), STRANGER)).status).toBe(403);
      expect((await get(app, answersPath(REC))).status).toBe(401);
    }
  });

  it("holds both screen reads to one allowance per person, before any query, apart from the writes' own", async () => {
    const db = buildDb();
    const app = createApp(db, {
      osnTestKey: auth.key,
      effectDb: effectDbFor(localD1Binding(db.$client), "fetch"),
      rsvpQuestionReadLimiter: createRateLimiter({ maxRequests: 2, windowMs: 60_000 }),
      rsvpQuestionLimiter: generous(),
    });
    const questionsList = `${base}/rsvp-questions?event=${REC}`;
    expect((await get(app, answersPath(REC), VIEWER)).status).toBe(200);
    expect((await get(app, questionsList, VIEWER)).status).toBe(200);
    const statements = recordStatements(db);
    for (const path of [answersPath(REC), questionsList]) {
      expect((await get(app, path, VIEWER)).status).toBe(429);
    }
    expect(statements.filter((s) => /rsvp_/.test(s.sql))).toEqual([]);
    expect((await get(app, answersPath(REC), EDITOR)).status).toBe(200);
    expect((await get(app, `${base}/rsvp-questions/rq_none`, EDITOR, "DELETE")).status).toBe(404);
  });

  it("refuses another wedding's event, an unknown one and a missing one", async () => {
    const app = appOn(buildDb());
    for (const eventId of [OTHER_EVENT, "evt_nope"]) {
      const res = await get(app, answersPath(eventId), VIEWER);
      expect({ eventId, status: res.status, body: await res.json() }).toEqual({
        eventId,
        status: 404,
        body: { error: "event_not_found" },
      });
    }
    for (const query of ["", "?event=", "?event=a%20b"]) {
      expect((await get(app, `${base}/rsvp-answers${query}`, VIEWER)).status).toBe(400);
    }
  });

  it("gives the files to an owner at any tier, and to no editor, viewer, helper, stranger or signed-out caller", async () => {
    for (const tier of ["ivory", "gold"] as const) {
      const app = appOn(buildDb(tier));
      for (const file of EXPORTS) {
        const res = await get(app, `${base}/${file}`, OWNER);
        expect({ file, tier, status: res.status }).toEqual({ file, tier, status: 200 });
        expect(res.headers.get("content-type")).toContain("text/csv");
        expect(res.headers.get("cache-control")).toBe("no-store");
        expect(res.headers.get("content-disposition")).toBe(
          `attachment; filename="cire-${file.replace(".csv", "")}-cire-wedding.csv"`,
        );
        for (const who of [EDITOR, VIEWER, HELPER, STRANGER]) {
          const refused = await get(app, `${base}/${file}`, who);
          expect({ file, who, status: refused.status, body: await refused.json() }).toEqual({
            file,
            who,
            status: 403,
            body: { error: "forbidden" },
          });
        }
        expect((await get(app, `${base}/${file}`)).status).toBe(401);
      }
    }
  });

  it("spends the shared export allowance on each file", async () => {
    for (const file of EXPORTS) {
      const app = appOn(buildDb(), createRateLimiter({ maxRequests: 1, windowMs: 60_000 }));
      expect((await get(app, `${base}/${file}`, OWNER)).status).toBe(200);
      expect((await get(app, `${base}/${file}`, OWNER)).status).toBe(429);
    }
  });
});

describe("what the readers show", () => {
  it("prints no answer, meal or need of a guest who is not coming, gave no consent, is withdrawn, is the host's preview or is another wedding's", async () => {
    const db = buildDb();
    const seat = seatAll(db);
    db.update(rsvps).set({ dietaryPresets: "nuts" }).where(eq(rsvps.guestId, "g_may")).run();
    db.insert(seatingAssignments)
      .values(["g_no", "g_may", "g_bare", "g_gone"].map((g) => seat("stb_1", "spl_used", g)))
      .run();
    const app = appOn(db);
    const shown = await view(app);
    expect(JSON.stringify(shown)).not.toContain(HIDDEN);
    expect(new Set(shown.answers.map((a) => a.guestId ?? a.familyId))).toEqual(
      new Set(["g_ada", "g_bo", "g_dee", "g_pat", "fam_a", "fam_p"]),
    );
    expect(await linesOf(app, "rsvp-answers.csv")).toEqual(ANSWERS_CSV);
    expect(await linesOf(app, "catering.csv")).toEqual([
      ...CATERING_CSV.slice(0, 4),
      "Reception,Table 1,Bare,Barney,No choice,,",
      ...CATERING_CSV.slice(5),
    ]);
    expect(await linesOf(app, "catering-totals.csv")).toEqual(TOTALS_CSV);
    expect(await linesOf(app, "seating.csv")).toEqual([
      "Event,Table,Seat,Capacity,Guest,Household,RSVP,Meal,Dietary,Dietary Notes",
      "Reception,Table 1,,10,Ada A,Alpha,Attending,Lamb,Vegan; Nuts; Other,No onion",
      "Reception,Table 1,,10,Barney,Bare,Attending,No choice,,",
      `Reception,Table 1,,10,Nadia,${HIDDEN} declined,Declined,,,`,
      `Reception,Table 1,,10,May,${HIDDEN} declined,Maybe,,Nuts,`,
      `Reception,Table 1,,10,Gwen,${HIDDEN} withdrawn,Invite withdrawn,,,`,
    ]);
  });

  it("keeps a maybe's answers, hides them from the couple, and shows them to the household that can clear them", async () => {
    const db = buildDb();
    const publicId = "TESTPAP-OAK-PP55";
    db.update(families).set({ publicId }).where(eq(families.id, "fam_p")).run();
    const app = appOn(db);
    const held = () => ({
      person: db.select().from(rsvpAnswers).where(eq(rsvpAnswers.guestId, "g_pat")).all(),
      household: db
        .select()
        .from(rsvpHouseholdAnswers)
        .where(eq(rsvpHouseholdAnswers.familyId, "fam_p"))
        .all(),
    });
    const before = held();
    expect([before.person.length, before.household.length]).toEqual([1, 1]);
    const undecided = async (guestId: string, body: object = {}) => {
      const res = await appRequest(app, `${base}/guests/${guestId}/rsvps/${REC}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await auth.sign(EDITOR)}`,
        },
        body: JSON.stringify({ status: "maybe", ...body }),
      });
      expect(res.status).toBe(200);
    };
    await undecided("g_gus");
    for (const body of [{}, { dietary: "" }]) {
      await undecided("g_pat", body);
      expect(held()).toEqual(before);
      const shown = await view(app);
      expect(shown.answers.filter((a) => a.familyId === "fam_p")).toEqual([]);

      const claim = await appRequest(app, "/api/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicId }),
      });
      expect(claim.status).toBe(200);
      const { answers } = (await claim.json()) as {
        answers: { questionId: string; guestId: string | null; asked: boolean }[];
      };
      expect(answers.map((a) => [a.questionId, a.guestId, a.asked])).toEqual([
        [MEAL, "g_pat", true],
        [BUS, null, true],
      ]);
    }
  });

  it("puts every attending guest in one meal bucket, and a dish taken off the menu in none of the confirmed ones", async () => {
    const { answers, meal, complete } = await view(appOn(buildDb()));
    expect(complete).toBe(true);
    expect(meal).toEqual({
      questionId: MEAL,
      attending: 6,
      confirmed: [
        { optionId: LAMB, label: "Lamb", count: 2 },
        { optionId: VEG, label: "Vegetarian", count: 1 },
      ],
      needsReview: [
        {
          guestId: "g_bo",
          firstName: "Bo",
          lastName: "",
          familyName: "Alpha",
          optionId: FISH,
          label: "Fish",
        },
      ],
      noChoice: [
        { guestId: "g_bare", firstName: "Barney", lastName: "", familyName: "Bare" },
        { guestId: "g_gus", firstName: "Gus", lastName: "", familyName: "Papa" },
      ],
    } as never);
    expect(answers[0]).toEqual({
      questionId: MEAL,
      guestId: "g_ada",
      familyId: "fam_a",
      firstName: "Ada",
      lastName: "A",
      familyName: "Alpha",
      optionId: LAMB,
      textValue: null,
      boolValue: null,
      optionRetired: false,
      answeredBy: "guest",
    });
    expect(answers.map((a) => [a.questionId, a.optionRetired, a.boolValue])).toEqual([
      [MEAL, false, null],
      [MEAL, true, null],
      [MEAL, false, null],
      [MEAL, false, null],
      [SONG, false, null],
      [BUS, false, true],
      [BUS, false, false],
      [OLD, false, null],
    ]);
    expect(answers[5]).toMatchObject({ guestId: null, firstName: null, lastName: null });
  });

  it("puts a plus-one straight after the guest who brought them, though both hold one place in the household", async () => {
    const db = buildDb();
    const seat = seatAll(db);
    addGuest(db, { id: "g_aba", familyId: "fam_p", firstName: "Aba", sortOrder: 1 }, [REC]);
    addReply(db, "g_aba", REC, "attending");
    answer(db, MEAL, "g_gus", { optionId: LAMB }, { by: "household" });
    answer(db, MEAL, "g_aba", { optionId: LAMB });
    db.insert(seatingAssignments)
      .values(["g_gus", "g_pat", "g_aba"].map((g) => seat("stb_1", "spl_used", g)))
      .run();
    const app = appOn(db);
    const papas = async (file: string) =>
      (await linesOf(app, file))
        .map((line) => /\b(?:Pat|Gus|Aba)\b/.exec(line)?.[0])
        .filter((name) => name !== undefined);
    for (const file of [
      "rsvp-answers.csv",
      "catering.csv",
      "seating.csv",
      "seating.csv?plans=all",
    ]) {
      expect({ file, order: await papas(file) }).toEqual({ file, order: ["Pat", "Gus", "Aba"] });
    }
    db.delete(rsvpAnswers).where(eq(rsvpAnswers.questionId, MEAL)).run();
    const { meal } = await view(app);
    expect(meal?.noChoice.map((g) => g.guestId).slice(-3)).toEqual(["g_pat", "g_gus", "g_aba"]);
  });

  it("has no meal buckets for an event that asks no meal, or whose meal question is retired", async () => {
    const db = buildDb();
    const app = appOn(db);
    expect(await view(app, CER)).toEqual({ answers: [], complete: true, meal: null });

    db.update(rsvpQuestions)
      .set({ retiredAt: Temporal.Now.instant() })
      .where(eq(rsvpQuestions.id, MEAL))
      .run();
    const { answers, meal } = await view(app);
    expect(meal).toBeNull();
    expect(answers.filter((a) => a.questionId === MEAL)).toHaveLength(4);
    expect(await linesOf(app, "catering-totals.csv")).toEqual([
      "Event,Status,Meal,Guests",
      "Ceremony,Attending,,1",
      "Reception,Attending,,6",
    ]);
    const catering = await linesOf(app, "catering.csv");
    expect(catering[2]).toBe("Reception,,Alpha,Ada A,,Vegan; Nuts; Other,No onion");
  });

  it("names no dish while the meal question offers none, and counts everyone as having no choice", async () => {
    const db = buildDb();
    addQuestion(db, "rq_bare", CER, "meal", "person", "Canapes");
    const app = appOn(db);
    expect((await view(app, CER)).meal).toMatchObject({
      questionId: "rq_bare",
      attending: 1,
      confirmed: [],
      needsReview: [],
      noChoice: [{ guestId: "g_ada" }],
    });
    expect((await linesOf(app, "catering-totals.csv")).slice(1, 4)).toEqual([
      "Ceremony,Attending,,1",
      "Ceremony,No choice,,1",
      "Reception,Attending,,6",
    ]);
  });

  it("counts a guest's dish under the question asked now, and not one of a question it replaced", async () => {
    const db = buildDb();
    db.update(rsvpQuestions)
      .set({ retiredAt: Temporal.Now.instant() })
      .where(eq(rsvpQuestions.id, MEAL))
      .run();
    addQuestion(db, "rq_meal2", REC, "meal", "person", "Dinner", { sortOrder: 9 });
    db.insert(rsvpQuestionOptions)
      .values({
        id: "rqo_pie",
        questionId: "rq_meal2",
        label: "Pie",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    answer(db, "rq_meal2", "g_pat", { optionId: "rqo_pie" });
    const app = appOn(db);
    expect((await view(app)).meal).toMatchObject({
      questionId: "rq_meal2",
      attending: 6,
      confirmed: [{ optionId: "rqo_pie", label: "Pie", count: 1 }],
      needsReview: [],
    });
    expect(await linesOf(app, "catering-totals.csv")).toEqual([
      "Event,Status,Meal,Guests",
      "Ceremony,Attending,,1",
      "Reception,Attending,,6",
      "Reception,Confirmed,Pie,1",
      "Reception,No choice,,5",
    ]);
  });

  it("shows a household answer only while a member attends and a member's own reply holds consent that names answers", async () => {
    const db = buildDb();
    const app = appOn(db);
    const busFamilies = async () =>
      (await view(app)).answers.filter((a) => a.questionId === BUS).map((a) => a.familyId);
    const pat = and(eq(rsvps.guestId, "g_pat"), eq(rsvps.eventId, REC));
    expect(await busFamilies()).toEqual(["fam_a", "fam_p"]);

    for (const dietaryConsentVersion of [null, GUEST_DIETARY_CONSENT.version]) {
      db.update(rsvps).set({ dietaryConsentVersion }).where(pat).run();
      expect(await busFamilies()).toEqual(["fam_a"]);
    }

    for (const [dietaryConsentVersion, shown] of [
      [ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version, ["fam_a"]],
      [ORGANISER_RSVP_ATTESTATION.version, ["fam_a", "fam_p"]],
    ] as const) {
      db.update(rsvps)
        .set({ consentSource: "organiser_attested", dietaryConsentVersion })
        .where(pat)
        .run();
      expect(await busFamilies()).toEqual([...shown]);
    }

    db.update(rsvps)
      .set({
        status: "declined",
        consentSource: "guest",
        dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
        dietaryConsentAt: Temporal.Now.instant(),
      })
      .where(pat)
      .run();
    expect(await busFamilies()).toEqual(["fam_a", "fam_p"]);

    db.update(rsvps).set({ status: "declined" }).where(eq(rsvps.guestId, "g_gus")).run();
    expect(await busFamilies()).toEqual(["fam_a"]);

    db.update(rsvps).set({ status: "attending" }).where(eq(rsvps.guestId, "g_gus")).run();
    db.$client.exec("PRAGMA foreign_keys = OFF");
    db.delete(guestEvents).where(eq(guestEvents.guestId, "g_gus")).run();
    expect(await busFamilies()).toEqual(["fam_a"]);
    const guestsListed = (await linesOf(app, "catering.csv")).map((line) => line.split(",")[3]);
    expect(guestsListed).not.toContain("Gus");
    expect(await linesOf(app, "catering-totals.csv")).toContain("Reception,Attending,,4");
    const { meal } = await view(app);
    expect(meal?.attending).toBe(4);
    expect(meal?.noChoice.map((g) => g.guestId)).toEqual(["g_bare"]);
  });

  it("shows an answer only under consent to the copy that names answers, for the person it is about", async () => {
    const db = buildDb();
    seatAll(db);
    const app = appOn(db);
    const of = (guestId: string) => and(eq(rsvps.guestId, guestId), eq(rsvps.eventId, REC));
    const shownOf = async (guestId: string) =>
      (await view(app)).answers.filter((a) => a.guestId === guestId).length;
    expect(await shownOf("g_ada")).toBe(3);
    for (const dietaryConsentVersion of [
      GUEST_DIETARY_CONSENT.version,
      ORGANISER_RSVP_ATTESTATION.version,
    ]) {
      db.update(rsvps).set({ dietaryConsentVersion }).where(of("g_ada")).run();
      expect(await shownOf("g_ada")).toBe(0);
      expect((await view(app)).meal?.noChoice.map((g) => g.guestId)).toContain("g_ada");
      expect((await linesOf(app, "rsvp-answers.csv")).join()).not.toContain("Ada A");
      expect(await linesOf(app, "catering.csv")).toContain(
        "Reception,Table 1,Alpha,Ada A,No choice,Vegan; Nuts; Other,No onion",
      );
      expect((await linesOf(app, "seating.csv"))[1]).toBe(
        "Reception,Table 1,,10,Ada A,Alpha,Attending,No choice,Vegan; Nuts; Other,No onion",
      );
      expect(await linesOf(app, "catering-totals.csv")).toContain("Reception,Confirmed,Lamb,1");
    }

    answer(db, MEAL, "g_gus", { optionId: VEG }, { by: "organiser" });
    const gus = (dietaryConsentVersion: string) =>
      db
        .update(rsvps)
        .set({ consentSource: "organiser_attested", dietaryConsentVersion })
        .where(of("g_gus"))
        .run();
    gus(ORGANISER_RSVP_ATTESTATION.version);
    expect(await shownOf("g_gus")).toBe(0);
    gus(ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version);
    expect(await shownOf("g_gus")).toBe(1);
  });

  it("shows the dietary needs of a reply stored under a wording the API no longer takes, in the RSVPs table and in catering.csv", async () => {
    const db = buildDb();
    const app = appOn(db);
    for (const [guestId, name, household, consentSource, dietaryConsentVersion] of [
      ["g_ada", "Ada A", "Alpha", "guest", OLD_CONSENT.firstGuest],
      ["g_ada", "Ada A", "Alpha", "guest", OLD_CONSENT.guest],
      ["g_dee", "Dee", "Delta", "organiser_attested", OLD_CONSENT.guest],
      ["g_dee", "Dee", "Delta", "organiser_attested", OLD_CONSENT.organiser],
      ["g_gus", "Gus", "Papa", "inviter_attested", OLD_CONSENT.plusOne],
      ["g_gus", "Gus", "Papa", "organiser_attested", OLD_CONSENT.organiserPlusOne],
    ] as const) {
      const at = and(eq(rsvps.guestId, guestId), eq(rsvps.eventId, REC));
      db.update(rsvps)
        .set({
          dietary: "No onion",
          dietaryPresets: "vegan,other",
          consentSource,
          dietaryConsentVersion,
        })
        .where(at)
        .run();
      const table = (await (await get(app, `${base}/rsvps`, OWNER)).json()) as {
        events: { id: string; guests: { guestId: string }[] }[];
      };
      const row = table.events
        .find((e) => e.id === REC)
        ?.guests.find((guest) => guest.guestId === guestId);
      expect([dietaryConsentVersion, row]).toEqual([
        dietaryConsentVersion,
        expect.objectContaining({ dietary: "No onion", dietaryPresets: ["vegan", "other"] }),
      ]);
      const lines = await linesOf(app, "catering.csv");
      const start = `Reception,,${household},${name},`;
      expect([dietaryConsentVersion, lines.find((line) => line.startsWith(start))]).toEqual([
        dietaryConsentVersion,
        `${start}No choice,Vegan; Other,No onion`,
      ]);
    }
  });

  it("reads the table from the plan in use, and leaves it blank for a guest only a spare plan seats", async () => {
    const db = buildDb();
    seatAll(db);
    const catering = await linesOf(appOn(db), "catering.csv");
    expect(catering).toEqual(CATERING_CSV);
  });

  it("guards every cell a guest or a host typed against a spreadsheet formula", async () => {
    const db = buildDb();
    seatAll(db);
    const evil = '=HYPERLINK("http://evil.test")';
    const quoted = `"'=HYPERLINK(""http://evil.test"")"`;
    db.update(rsvpQuestions).set({ prompt: evil }).where(eq(rsvpQuestions.id, SONG)).run();
    db.update(rsvpAnswers).set({ textValue: evil }).where(eq(rsvpAnswers.questionId, SONG)).run();
    db.update(rsvpQuestionOptions)
      .set({ label: evil })
      .where(eq(rsvpQuestionOptions.id, LAMB))
      .run();
    db.update(rsvps).set({ dietary: evil }).where(eq(rsvps.guestId, "g_ada")).run();
    db.update(seatingTables).set({ name: evil }).where(eq(seatingTables.id, "stb_1")).run();
    const app = appOn(db);
    expect(await linesOf(app, "rsvp-answers.csv")).toContain(
      `Reception,${quoted},No,Alpha,Ada A,${quoted},Guest`,
    );
    expect(await linesOf(app, "catering.csv")).toContain(
      `Reception,${quoted},Alpha,Ada A,${quoted},Vegan; Nuts; Other,${quoted}`,
    );
    expect(await linesOf(app, "catering-totals.csv")).toContain(`Reception,Confirmed,${quoted},2`);
    expect(await linesOf(app, "seating.csv")).toContain(
      `Reception,${quoted},,10,Ada A,Alpha,Attending,${quoted},Vegan; Nuts; Other,${quoted}`,
    );
  });
});

function crowd(db: TestDb, count: number, questionId: string | null) {
  const run = (sql: string) => db.$client.run(sql);
  const n = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count}) SELECT i FROM n`;
  addFamily(db, "fam_crowd", W, "Zulu");
  run(
    `INSERT INTO guests (id, family_id, first_name, sort_order, created_at, updated_at) SELECT 'z_' || i, 'fam_crowd', 'Zed' || i, i, 0, 0 FROM (${n})`,
  );
  run(`INSERT INTO guest_events (guest_id, event_id) SELECT 'z_' || i, '${REC}' FROM (${n})`);
  run(
    `INSERT INTO rsvps (id, guest_id, event_id, status, dietary_consent_version, dietary_consent_at, created_at) SELECT 'rz_' || i, 'z_' || i, '${REC}', 'attending', '${GUEST_RSVP_CONSENT.version}', 0, 0 FROM (${n})`,
  );
  if (questionId !== null) {
    run(
      `INSERT INTO rsvp_answers (question_id, event_id, guest_id, text_value, answered_by, updated_at) SELECT '${questionId}', '${REC}', 'z_' || i, 'Zed answer', 'guest', 0 FROM (${n})`,
    );
  }
}

describe("the ceilings", () => {
  it("cuts the answers one row past the ceiling, retired questions' first, and says so without a name", async () => {
    const db = buildDb();
    const shown = ANSWERS_CSV.length - 1;
    crowd(db, MAX_RSVP_ANSWER_ROWS - shown + 1, SONG);
    const app = appOn(db);
    const statements = recordStatements(db);
    let lines: string[] = [];
    const logs = await captureLogs(async () => {
      lines = await linesOf(app, "rsvp-answers.csv");
    });
    const read = statements.filter((s) => s.sql.includes("rsvp_household_answers"));
    expect(read.map((s) => s.rowCounts)).toEqual([[MAX_RSVP_ANSWER_ROWS + 1]]);
    expect(lines).toHaveLength(1 + MAX_RSVP_ANSWER_ROWS);
    expect(lines.some((line) => line.startsWith("Reception,Bus home?"))).toBe(true);
    expect(lines.some((line) => line.startsWith("Reception,First dance?"))).toBe(false);
    expect(logs).toContain("rsvp-answers.csv exceeds the export ceiling; cut");
    expect(logs).toContain(`exportCap: ${MAX_RSVP_ANSWER_ROWS}`);
    expect(logs).toContain(W);
    for (const secret of ["Zed", "Zulu", "Waterloo", "Main course", "Lamb"]) {
      expect(logs).not.toContain(secret);
    }

    let cut: View | undefined;
    const viewLogs = await captureLogs(async () => {
      cut = await view(app);
    });
    expect(cut?.complete).toBe(false);
    expect(cut?.answers).toHaveLength(MAX_RSVP_ANSWER_ROWS);
    expect(cut?.answers.some((a) => a.questionId === OLD)).toBe(false);
    expect(viewLogs).toContain("rsvp answers view exceeds its ceiling; cut");
    expect(viewLogs).toContain(W);
    expect(viewLogs).toContain(`rowCap: ${MAX_RSVP_ANSWER_ROWS}`);
    expect(viewLogs).not.toContain("Zed");
  });

  it("prints answers at the ceiling whole, and says nothing", async () => {
    const db = buildDb();
    crowd(db, MAX_RSVP_ANSWER_ROWS - (ANSWERS_CSV.length - 1), SONG);
    const app = appOn(db);
    let lines: string[] = [];
    let whole: View | undefined;
    const logs = await captureLogs(async () => {
      lines = await linesOf(app, "rsvp-answers.csv");
      whole = await view(app);
    });
    expect(lines).toHaveLength(1 + MAX_RSVP_ANSWER_ROWS);
    expect(lines.at(-1)).toContain("First dance?");
    expect(whole?.complete).toBe(true);
    expect(logs).not.toContain("exceeds");
  });

  it("cuts catering.csv the same way, and never the totals' counts", async () => {
    const db = buildDb();
    const shown = CATERING_CSV.length - 1;
    crowd(db, MAX_CATERING_EXPORT_ROWS - shown + 1, null);
    const app = appOn(db);
    const statements = recordStatements(db);
    let lines: string[] = [];
    const logs = await captureLogs(async () => {
      lines = await linesOf(app, "catering.csv");
    });
    const read = statements.filter((s) => s.sql.includes("seating_assignments"));
    expect(read.map((s) => s.rowCounts)).toEqual([[MAX_CATERING_EXPORT_ROWS + 1]]);
    expect(lines).toHaveLength(1 + MAX_CATERING_EXPORT_ROWS);
    expect(logs).toContain("catering.csv exceeds the export ceiling; cut");
    expect(logs).toContain(W);
    expect(logs).toContain(`exportCap: ${MAX_CATERING_EXPORT_ROWS}`);
    expect(logs).not.toContain("Zed");
    expect(logs).not.toContain("No onion");
    expect(await linesOf(app, "catering-totals.csv")).toContain(
      `Reception,Attending,,${MAX_CATERING_EXPORT_ROWS - shown + 1 + 6}`,
    );
  });

  it("cuts the totals at the ceiling too, and says so without a name", async () => {
    const db = buildDb();
    const more = MAX_CATERING_EXPORT_ROWS - 4;
    const run = (sql: string) => db.$client.run(sql);
    const n = (count: number) =>
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count}) SELECT i FROM n`;
    const addEvents = (count: number, prefix: string) =>
      run(
        `INSERT INTO events (id, wedding_id, slug, name, start_at, end_at, timezone, sort_order) SELECT '${prefix}' || i, '${W}', '${prefix}' || i, 'Zed event', '2027-03-02T10:00', '', 'UTC', 9 FROM (${n(count)})`,
      );
    addEvents(more - 1, "evt_z");
    const app = appOn(db);
    let lines: string[] = [];
    const whole = await captureLogs(async () => {
      lines = await linesOf(app, "catering-totals.csv");
    });
    expect(lines).toHaveLength(TOTALS_CSV.length + more - 1);
    expect(whole).not.toContain("exceeds");

    addEvents(1, "evt_zz");
    const logs = await captureLogs(async () => {
      lines = await linesOf(app, "catering-totals.csv");
    });
    expect(lines).toHaveLength(TOTALS_CSV.length + more - 1);
    expect(lines.slice(0, TOTALS_CSV.length)).toEqual(TOTALS_CSV);
    expect(logs).toContain("catering-totals.csv exceeds the export ceiling; cut");
    expect(logs).not.toContain("Zed");
  });

  it("prints catering.csv at the ceiling whole, and says nothing", async () => {
    const db = buildDb();
    crowd(db, MAX_CATERING_EXPORT_ROWS - (CATERING_CSV.length - 1), null);
    const app = appOn(db);
    let lines: string[] = [];
    const logs = await captureLogs(async () => {
      lines = await linesOf(app, "catering.csv");
    });
    expect(lines).toHaveLength(1 + MAX_CATERING_EXPORT_ROWS);
    expect(logs).not.toContain("exceeds");
  });
});

describe("what a read costs", () => {
  it("reaches every row by an index, and a household's replies through its own guests", async () => {
    const db = buildDb();
    seatAll(db);
    const app = appOn(db);
    const statements = recordStatements(db);
    await view(app);
    for (const file of [...EXPORTS, "seating.csv"]) await linesOf(app, file);
    const reads = statements.filter((s) =>
      /rsvp_(questions|answers|household_answers)/.test(s.sql),
    );
    expect(reads).toHaveLength(7);
    const steps = reads.flatMap(({ sql, params }) =>
      (
        db.$client.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(params as never[])) as {
          detail: string;
        }[]
      ).map((row) => row.detail),
    );
    expect(steps.filter((step) => /^SCAN (?!shown$)/.test(step))).toEqual([]);
    const household = steps.filter((step) => /seen_(attending|consent)_(member|reply)/.test(step));
    expect(household.length).toBeGreaterThan(0);
    expect(
      household.filter((step) => !/\((family_id|guest_id=\? AND event_id)=\?\)/.test(step)),
    ).toEqual([]);
  });
});

describe("a read that fails, and what the trace carries", () => {
  it("answers a plain 500 and logs the file or the step, never a name or an answer", async () => {
    const db = buildDb();
    const app = appOn(db);
    failStatements(db, (sql) => sql.includes("rsvp_questions"));
    for (const [path, line] of [
      [answersPath(REC), `"operation":"answers"`],
      ...EXPORTS.map((file) => [`${base}/${file}`, `"export":"${file}"`] as const),
    ] as const) {
      let res: Response | undefined;
      const logs = await captureLogs(async () => {
        res = await get(app, path, OWNER);
      });
      expect({ path, status: res?.status, body: await res?.json() }).toEqual({
        path,
        status: 500,
        body: { error: "Internal error" },
      });
      expect(logs).toContain(line);
      for (const secret of ["Ada", "Alpha", "Lamb", "Waterloo", "No onion", "Main course"]) {
        expect(logs).not.toContain(secret);
      }
    }
  });

  it("answers the view with a 500 when the app has no Effect handle", async () => {
    const app = createApp(buildDb(), { osnTestKey: auth.key, exportLimiter: generous() });
    let res: Response | undefined;
    const logs = await captureLogs(async () => {
      res = await get(app, answersPath(REC), VIEWER);
    });
    expect(res?.status).toBe(500);
    expect(logs).toContain("rsvp question request failed");
  });

  it("names one span per read, with no answer, name or prompt on it", async () => {
    const app = appOn(buildDb());
    const spans = await captureSpans(async () => {
      await view(app);
      for (const file of EXPORTS) await get(app, `${base}/${file}`, OWNER);
    });
    const names = spans.map((s) => s.name);
    for (const name of [
      "cire.rsvp-answers.view",
      "cire.rsvp-export.answersCsv",
      "cire.catering.csv",
      "cire.catering.totalsCsv",
    ]) {
      expect(names).toContain(name);
    }
    const carried = JSON.stringify(spans);
    for (const secret of ["Ada", "Alpha", "Lamb", "Waterloo", "No onion", "Main course"]) {
      expect(carried).not.toContain(secret);
    }
  });
});

describe("the whole-wedding download", () => {
  it("holds the answers and both catering files, at any tier, and names each in the README", async () => {
    const db = buildDb("ivory");
    const app = appOn(db);
    const res = await get(app, `${base}/archive`, OWNER, "POST");
    expect(res.status).toBe(200);
    const texts = zipTexts(new Uint8Array(await res.arrayBuffer()));
    const fileOf = (name: string) =>
      [...texts.entries()].find(([path]) => path.endsWith(`/${name}`))?.[1];
    expect(fileOf("rsvp-question-answers.csv")?.split("\r\n")).toEqual(ANSWERS_CSV);
    expect(fileOf("catering.csv")).toContain("Reception,,Alpha,Ada A,Lamb");
    expect(fileOf("catering-totals.csv")?.split("\r\n")).toEqual(TOTALS_CSV);
    for (const name of ["rsvp-question-answers.csv", "catering.csv", "catering-totals.csv"]) {
      expect(fileOf("README.txt")).toMatch(new RegExp(`^${name.replace(".", "\\.")} {2,}\\S`, "m"));
    }
  });
});
