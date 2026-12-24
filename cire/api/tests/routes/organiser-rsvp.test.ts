import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  guests,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvpQuestionOptions,
  rsvpQuestions,
  rsvps,
  weddings,
  weddingHosts,
} from "@cire/db";
import {
  GUEST_DIETARY_CONSENT,
  GUEST_RSVP_CONSENT,
  MAX_TEXT_ANSWER_CHARS,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
  PLUS_ONE_DIETARY_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
} from "@cire/dietary";
import { createRateLimiter } from "@shared/rate-limit";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq, sql } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { appRequest, recordStatements, setTier } from "../test-helpers";
import { instantOf } from "../test-helpers/instant";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { seedPlusOne } from "../test-helpers/plus-one";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";
import { insertWedding } from "../test-helpers/wedding";

const ATTESTED = {
  dietaryConsent: true,
  dietaryAttestation: ORGANISER_DIETARY_ATTESTATION.version,
};

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_editor";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function eventBySlug(db: TestDb, slug: string): string {
  const row = db.select({ id: events.id }).from(events).where(eq(events.slug, slug)).get();
  if (!row) throw new Error(`no event ${slug}`);
  return row.id;
}

function guestByName(db: TestDb, firstName: string): string {
  const row = db
    .select({ id: guests.id })
    .from(guests)
    .where(eq(guests.firstName, firstName))
    .get();
  if (!row) throw new Error(`no guest ${firstName}`);
  return row.id;
}

function buildApp(
  organiserRsvpLimiter: RateLimiterBackend = createRateLimiter({
    maxRequests: 1000,
    windowMs: 60_000,
  }),
) {
  const db = createDb(":memory:");
  seedDb(db);
  const now = new Date();
  db.insert(weddingHosts)
    .values({
      id: "whost_editor",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: EDITOR,
      addedByOsnProfileId: OWNER,
      role: "editor",
      createdAt: now,
    })
    .run();
  db.insert(weddingHosts)
    .values({
      id: "whost_viewer",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: VIEWER,
      addedByOsnProfileId: OWNER,
      role: "viewer",
      createdAt: now,
    })
    .run();
  insertWedding(db, {
    id: "wed_other",
    slug: "other-wedding",
    displayName: "Other Wedding",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_bob"],
  });
  const app = createApp(db, { osnTestKey: auth.key, organiserRsvpLimiter });
  return { db, app };
}

type App = ReturnType<typeof buildApp>["app"];

async function put(
  app: App,
  path: string,
  profileId: string | undefined,
  body: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  return appRequest(app, path, { method: "PUT", headers, body: JSON.stringify(body) });
}

const rsvpPath = (db: TestDb, guestName = "Ada", slug = "hindu") =>
  `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests/${guestByName(db, guestName)}/rsvps/${eventBySlug(db, slug)}`;

const OK_BODY = { status: "attending" as const };

describe("PUT /api/organiser/weddings/:weddingId/guests/:guestId/rsvps/:eventId", () => {
  it("returns 401 without a token (guest session / anonymous rejected)", async () => {
    const { db, app } = buildApp();
    expect((await put(app, rsvpPath(db), undefined, OK_BODY)).status).toBe(401);
  });

  it("returns 429 once an organiser passes the per-user limit, and no row is written", async () => {
    const { db, app } = buildApp(createRateLimiter({ maxRequests: 1, windowMs: 60_000 }));
    expect((await put(app, rsvpPath(db), OWNER, OK_BODY)).status).toBe(200);
    const refused = await put(app, rsvpPath(db, "Ada", "reception"), OWNER, OK_BODY);
    expect(refused.status).toBe(429);
    expect(
      db
        .select({ id: rsvps.id })
        .from(rsvps)
        .where(eq(rsvps.eventId, eventBySlug(db, "reception")))
        .all(),
    ).toEqual([]);
    expect((await put(app, rsvpPath(db, "Ada", "reception"), EDITOR, OK_BODY)).status).toBe(200);
  });

  it("refuses a limited organiser before the editor gate's query", async () => {
    const send = async (allowed: boolean) => {
      const { db, app } = buildApp({ check: () => allowed });
      const session = await seedOrganiserSession(db, OWNER);
      const path = rsvpPath(db);
      const statements = recordStatements(db);
      const res = await appRequest(app, path, {
        method: "PUT",
        headers: { "Content-Type": "application/json", cookie: `cire_org_session=${session}` },
        body: JSON.stringify(OK_BODY),
      });
      return { res, sql: statements.map((s) => s.sql) };
    };

    const refused = await send(false);
    expect(refused.res.status).toBe(429);
    expect(refused.sql).toHaveLength(1);
    expect(refused.sql[0]).toMatch(/from "organiser_sessions"/);

    const allowed = await send(true);
    expect(allowed.res.status).toBe(200);
    expect(allowed.sql[0]).toMatch(/from "organiser_sessions"/);
    expect(allowed.sql.slice(1).some((text) => /"wedding_hosts"/.test(text))).toBe(true);
  });

  it("returns 403 read_only_role for a viewer co-host", async () => {
    const { db, app } = buildApp();
    const res = await put(app, rsvpPath(db), VIEWER, OK_BODY);
    expect(res.status).toBe(403);
    const data = (await res.json()) as { error: string };
    expect(data.error).toBe("read_only_role");
  });

  it("returns 403 forbidden for a non-member stranger", async () => {
    const { db, app } = buildApp();
    expect((await put(app, rsvpPath(db), STRANGER, OK_BODY)).status).toBe(403);
  });

  it("returns 200 for an editor and writes an organiser-attested row", async () => {
    const { db, app } = buildApp();
    const res = await put(app, rsvpPath(db), EDITOR, OK_BODY);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { rsvp: { consentSource: string; status: string } };
    expect(data.rsvp.consentSource).toBe("organiser_attested");
    expect(data.rsvp.status).toBe("attending");

    const row = db
      .select({ source: rsvps.consentSource, recordedBy: rsvps.recordedByOsnProfileId })
      .from(rsvps)
      .where(
        and(eq(rsvps.guestId, guestByName(db, "Ada")), eq(rsvps.eventId, eventBySlug(db, "hindu"))),
      )
      .get();
    expect(row).toEqual({ source: "organiser_attested", recordedBy: EDITOR });
  });

  it("returns 400 for an out-of-set status", async () => {
    const { db, app } = buildApp();
    expect((await put(app, rsvpPath(db), OWNER, { status: "going" })).status).toBe(400);
  });

  it("returns 413 for a body over the bound, without reading it whole, and writes no row", async () => {
    const { db, app } = buildApp();
    const { body, seen } = countedStream(new Uint8Array(8 * 1024).fill(0x20), 1_000);
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${await auth.sign(EDITOR)}`,
    };
    const res = await appRequest(app, rsvpPath(db), {
      ...streamedInit(body, headers),
      method: "PUT",
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Payload too large" });
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(40);
    expect(db.select().from(rsvps).all()).toEqual([]);
  });

  it("returns 409 when the guest is not invited to the event (mehendi)", async () => {
    const { db, app } = buildApp();
    const res = await put(app, rsvpPath(db, "Ada", "mehendi"), OWNER, OK_BODY);
    expect(res.status).toBe(409);
    const data = (await res.json()) as { error: string };
    expect(data.error).toBe("guest_not_invited_to_event");
  });

  it("returns 422 when dietary is submitted without an attestation", async () => {
    const { db, app } = buildApp();
    const res = await put(app, rsvpPath(db), OWNER, {
      status: "attending",
      dietary: "Vegetarian",
    });
    expect(res.status).toBe(422);
  });

  it("returns 422 when PRESETS alone are submitted without an attestation", async () => {
    const { db, app } = buildApp();
    const guestId = guestByName(db, "Ada");
    const eventId = eventBySlug(db, "hindu");
    const res = await put(app, rsvpPath(db), OWNER, {
      status: "attending",
      dietaryPresets: ["halal", "nuts"],
    });
    expect(res.status).toBe(422);
    const data = (await res.json()) as { error: string };
    expect(data.error).toBe("Dietary requirements need the guest's consent to store");

    const row = db
      .select({ presets: rsvps.dietaryPresets })
      .from(rsvps)
      .where(and(eq(rsvps.guestId, guestId), eq(rsvps.eventId, eventId)))
      .get();
    expect(row).toBeUndefined();
  });

  it("returns 200 + stores presets when a preset-only reply IS attested", async () => {
    const { db, app } = buildApp();
    const guestId = guestByName(db, "Ada");
    const eventId = eventBySlug(db, "hindu");
    const res = await put(app, rsvpPath(db), OWNER, {
      status: "attending",
      dietaryPresets: ["nuts", "vegetarian", "nuts"],
      ...ATTESTED,
    });
    expect(res.status).toBe(200);
    const row = db
      .select({
        presets: rsvps.dietaryPresets,
        dietary: rsvps.dietary,
        at: rsvps.dietaryConsentAt,
      })
      .from(rsvps)
      .where(and(eq(rsvps.guestId, guestId), eq(rsvps.eventId, eventId)))
      .get();
    expect(row?.presets).toBe("vegetarian,nuts");
    expect(row?.dietary).toBe("");
    expect(row?.at).toBeInstanceOf(Temporal.Instant);
  });

  it("returns 200 + persists consent record when dietary is attested", async () => {
    const { db, app } = buildApp();
    const res = await put(app, rsvpPath(db), OWNER, {
      status: "attending",
      dietary: "Coeliac",
      ...ATTESTED,
    });
    expect(res.status).toBe(200);
    const row = db
      .select({
        dietary: rsvps.dietary,
        at: rsvps.dietaryConsentAt,
        version: rsvps.dietaryConsentVersion,
      })
      .from(rsvps)
      .where(
        and(eq(rsvps.guestId, guestByName(db, "Ada")), eq(rsvps.eventId, eventBySlug(db, "hindu"))),
      )
      .get();
    expect(row?.dietary).toBe("Coeliac");
    expect(row?.at).toBeInstanceOf(Temporal.Instant);
    expect(row?.version).toBe(ORGANISER_DIETARY_ATTESTATION.version);
  });

  it.each([
    { label: "no attestation version", dietaryAttestation: undefined },
    { label: "another attestation version", dietaryAttestation: "organiser-2000-01-01" },
  ])("returns 422 for attested dietary data with $label", async ({ dietaryAttestation }) => {
    const { db, app } = buildApp();
    const res = await put(app, rsvpPath(db), OWNER, {
      status: "attending",
      dietaryPresets: ["vegetarian"],
      dietaryConsent: true,
      dietaryAttestation,
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("dietary_attestation_outdated");
    const row = db
      .select({ presets: rsvps.dietaryPresets })
      .from(rsvps)
      .where(
        and(eq(rsvps.guestId, guestByName(db, "Ada")), eq(rsvps.eventId, eventBySlug(db, "hindu"))),
      )
      .get();
    expect(row).toBeUndefined();
  });

  it("returns 404 for an unknown wedding (multi-tenant isolation)", async () => {
    const { db, app } = buildApp();
    const path = `/api/organiser/weddings/wed_does_not_exist/guests/${guestByName(db, "Ada")}/rsvps/${eventBySlug(db, "hindu")}`;
    expect((await put(app, path, OWNER, OK_BODY)).status).toBe(404);
  });

  it("returns 403 when a member of ANOTHER wedding targets the bootstrap wedding", async () => {
    const { db, app } = buildApp();
    expect((await put(app, rsvpPath(db), "usr_bob", OK_BODY)).status).toBe(403);
  });

  it("still records an RSVP after the wedding's RSVP deadline has passed", async () => {
    const { db, app } = buildApp();
    db.update(weddings)
      .set({ rsvpDeadline: "2020-01-01", rsvpDeadlineTimezone: "UTC", updatedAt: new Date() })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();

    const res = await put(app, rsvpPath(db), OWNER, OK_BODY);
    expect(res.status).toBe(200);
  });
});

describe("PUT …/rsvps/:eventId — a status-only reply over a guest's own answer", () => {
  it("keeps the guest's dietary answer, consent record and source", async () => {
    const { db, app } = buildApp();
    const adaId = guestByName(db, "Ada");
    const hindu = eventBySlug(db, "hindu");
    const consentAt = new Date("2026-09-20T10:00:00Z");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        dietary: "Coeliac",
        dietaryPresets: "gluten,other",
        dietaryConsentAt: instantOf(consentAt),
        dietaryConsentVersion: GUEST_DIETARY_CONSENT.version,
        consentSource: "guest",
        createdAt: instantOf(consentAt),
      })
      .run();

    const res = await put(app, rsvpPath(db), OWNER, { status: "declined" });
    expect(res.status).toBe(200);
    const row = db
      .select({
        status: rsvps.status,
        dietary: rsvps.dietary,
        presets: rsvps.dietaryPresets,
        at: rsvps.dietaryConsentAt,
        version: rsvps.dietaryConsentVersion,
        source: rsvps.consentSource,
      })
      .from(rsvps)
      .where(and(eq(rsvps.guestId, adaId), eq(rsvps.eventId, hindu)))
      .get();
    expect(row).toEqual({
      status: "declined",
      dietary: "Coeliac",
      presets: "gluten,other",
      at: instantOf(consentAt),
      version: GUEST_DIETARY_CONSENT.version,
      source: "guest",
    });
  });

  it("refuses a guest's dietary data attested in the plus-one wording", async () => {
    const { db, app } = buildApp();
    const res = await put(app, rsvpPath(db), OWNER, {
      status: "attending",
      dietaryPresets: ["vegan"],
      dietaryConsent: true,
      dietaryAttestation: ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe("dietary_attestation_mismatch");
  });
});

describe("PUT …/rsvps/:eventId — a plus-one's reply", () => {
  it("records a status-only reply, and refuses dietary data attested in the guest wording", async () => {
    const { db, app } = buildApp();
    const samId = seedPlusOne(db, guestByName(db, "Ada"), { firstName: "Sam" });
    const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests/${samId}/rsvps/${eventBySlug(db, "hindu")}`;

    expect((await put(app, path, OWNER, OK_BODY)).status).toBe(200);

    const refused = await put(app, path, OWNER, {
      status: "attending",
      dietaryPresets: ["halal"],
      ...ATTESTED,
    });
    expect(refused.status).toBe(422);
    expect(((await refused.json()) as { error: string }).error).toBe(
      "plus_one_dietary_unavailable",
    );
    const row = db
      .select({ presets: rsvps.dietaryPresets })
      .from(rsvps)
      .where(eq(rsvps.guestId, samId))
      .get();
    expect(row?.presets).toBe("");
  });

  it("keeps the household's dietary answer on a status-only body, and replaces it once a dietary field is sent", async () => {
    const { db, app } = buildApp();
    const samId = seedPlusOne(db, guestByName(db, "Ada"), { firstName: "Sam" });
    const hindu = eventBySlug(db, "hindu");
    const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests/${samId}/rsvps/${hindu}`;
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: samId,
        eventId: hindu,
        status: "attending",
        dietaryPresets: "halal",
        dietaryConsentAt: Temporal.Now.instant(),
        dietaryConsentVersion: PLUS_ONE_DIETARY_ATTESTATION.version,
        consentSource: "inviter_attested",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const stored = () =>
      db
        .select({
          status: rsvps.status,
          presets: rsvps.dietaryPresets,
          source: rsvps.consentSource,
        })
        .from(rsvps)
        .where(eq(rsvps.guestId, samId))
        .get();

    const kept = await put(app, path, OWNER, { status: "maybe" });
    expect(kept.status).toBe(200);
    expect(((await kept.json()) as { rsvp: unknown }).rsvp).toEqual({
      guestId: samId,
      eventId: hindu,
      status: "maybe",
      dietary: "",
      dietaryPresets: ["halal"],
      consentSource: "inviter_attested",
    });
    expect(stored()).toEqual({ status: "maybe", presets: "halal", source: "inviter_attested" });

    const replaced = await put(app, path, OWNER, { status: "declined", dietaryPresets: [] });
    expect(replaced.status).toBe(200);
    expect(stored()).toEqual({ status: "declined", presets: "", source: "organiser_attested" });
  });

  it("treats an empty free-text field alone as a dietary edit", async () => {
    const { db, app } = buildApp();
    const samId = seedPlusOne(db, guestByName(db, "Ada"), { firstName: "Sam" });
    const hindu = eventBySlug(db, "hindu");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: samId,
        eventId: hindu,
        status: "attending",
        dietaryPresets: "halal",
        dietaryConsentAt: Temporal.Now.instant(),
        dietaryConsentVersion: PLUS_ONE_DIETARY_ATTESTATION.version,
        consentSource: "inviter_attested",
        createdAt: Temporal.Now.instant(),
      })
      .run();

    const res = await put(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests/${samId}/rsvps/${hindu}`,
      OWNER,
      { status: "maybe", dietary: "" },
    );
    expect(res.status).toBe(200);
    const row = db
      .select({ presets: rsvps.dietaryPresets, source: rsvps.consentSource })
      .from(rsvps)
      .where(eq(rsvps.guestId, samId))
      .get();
    expect(row).toEqual({ presets: "", source: "organiser_attested" });
  });

  it("stores dietary data attested in the plus-one wording for the name the row carries", async () => {
    const { db, app } = buildApp();
    const samId = seedPlusOne(db, guestByName(db, "Ada"), { firstName: "Sam", lastName: "Lee" });
    const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests/${samId}/rsvps/${eventBySlug(db, "hindu")}`;
    const body = {
      status: "attending",
      dietaryPresets: ["halal"],
      dietaryConsent: true,
      dietaryAttestation: ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
    };
    const stored = () =>
      db
        .select({
          presets: rsvps.dietaryPresets,
          version: rsvps.dietaryConsentVersion,
          source: rsvps.consentSource,
        })
        .from(rsvps)
        .where(eq(rsvps.guestId, samId))
        .get();

    const renamed = await put(app, path, OWNER, { ...body, dietaryAttestedName: "Alex Lee" });
    expect(renamed.status).toBe(409);
    expect(((await renamed.json()) as { error: string }).error).toBe("plus_one_changed");
    expect(stored()).toBeUndefined();

    const unnamed = await put(app, path, OWNER, body);
    expect(unnamed.status).toBe(409);
    expect(stored()).toBeUndefined();

    const res = await put(app, path, OWNER, { ...body, dietaryAttestedName: "Sam Lee" });
    expect(res.status).toBe(200);
    expect(stored()).toEqual({
      presets: "halal",
      version: ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
      source: "organiser_attested",
    });
    const attestedBy = db
      .select({ by: rsvps.dietaryAttestedByOsnProfileId })
      .from(rsvps)
      .where(eq(rsvps.guestId, samId))
      .get();
    expect(attestedBy?.by).toBe(OWNER);
  });
});

describe("PUT …/rsvps/:eventId — answers to the couple's questions", () => {
  const MEAL = "rq_meal";
  const BUS = "rq_bus";
  const SONG = "rq_song";
  const HENNA = "rq_henna";
  const BEEF = "rqo_beef";

  const setUp = (tier: "ivory" | "gold" = "gold") => {
    const { db, app } = buildApp();
    setTier(db, BOOTSTRAP_WEDDING_ID, tier);
    const now = new Date();
    const question = (
      id: string,
      slug: string,
      kind: "text" | "yes_no" | "meal",
      scope: "person" | "household",
    ) => ({
      id,
      weddingId: BOOTSTRAP_WEDDING_ID,
      eventId: eventBySlug(db, slug),
      kind,
      scope,
      prompt: id,
      rev: 1,
      createdAt: instantOf(now),
      updatedAt: instantOf(now),
    });
    db.insert(rsvpQuestions)
      .values([
        question(MEAL, "reception", "meal", "person"),
        question(BUS, "reception", "yes_no", "household"),
        question(SONG, "reception", "text", "person"),
        question(HENNA, "hindu", "text", "person"),
      ])
      .run();
    db.insert(rsvpQuestionOptions)
      .values({
        id: BEEF,
        questionId: MEAL,
        label: "Beef",
        sortOrder: 0,
        createdAt: instantOf(now),
      })
      .run();
    const stored = () => ({
      person: db.select().from(rsvpAnswers).all(),
      household: db.select().from(rsvpHouseholdAnswers).all(),
      replies: db.select().from(rsvps).all(),
    });
    return { db, app, stored, path: rsvpPath(db, "Bo", "reception") };
  };

  const ATTESTED_RSVP = {
    dietaryConsent: true,
    dietaryAttestation: ORGANISER_RSVP_ATTESTATION.version,
  };
  const mealAnswer = { questionId: MEAL, rev: 1, optionId: BEEF };

  const expectRefused = async (res: Response, status: number, error: string) => {
    expect(res.status).toBe(status);
    expect(((await res.json()) as { error: string }).error).toBe(error);
  };

  const nothingWritten = (stored: {
    person: unknown[];
    household: unknown[];
    replies: unknown[];
  }) => {
    expect(stored.person).toEqual([]);
    expect(stored.household).toEqual([]);
    expect(stored.replies).toEqual([]);
  };

  it("refuses answers on a wedding below gold with 402 and writes nothing", async () => {
    const { app, path, stored } = setUp("ivory");
    const res = await put(app, path, EDITOR, {
      status: "attending",
      ...ATTESTED_RSVP,
      answers: [mealAnswer],
    });
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ error: "payment_required", tier: "gold" });
    nothingWritten(stored());
  });

  it("clears answers on a wedding below gold, and refuses a value beside them with 402, by either write path", async () => {
    for (const dietaryEdit of [{}, { dietary: "" }]) {
      const { db, app, path, stored } = setUp();
      const bus = { questionId: BUS, rev: 1, boolValue: true };
      const save = (body: object) =>
        put(app, path, EDITOR, { status: "attending", ...dietaryEdit, ...body });
      expect((await save({ ...ATTESTED_RSVP, answers: [mealAnswer, bus] })).status).toBe(200);
      setTier(db, BOOTSTRAP_WEDDING_ID, "ivory");
      const before = stored();
      const clearMeal = { questionId: MEAL, clear: true };
      await expectRefused(
        await save({ ...ATTESTED_RSVP, answers: [clearMeal, { ...bus, boolValue: false }] }),
        402,
        "payment_required",
      );
      expect(stored()).toEqual(before);
      expect((await save({ answers: [clearMeal, { questionId: BUS, clear: true }] })).status).toBe(
        200,
      );
      const { person, household, replies } = stored();
      expect([person, household]).toEqual([[], []]);
      expect(replies[0]?.dietaryConsentVersion).toBeNull();
    }
  });

  it("refuses with 422 answer_invalid, writing nothing, an answer the guest may not give", async () => {
    const { app, path, stored } = setUp();
    const bodies: unknown[] = [
      {
        status: "attending",
        ...ATTESTED_RSVP,
        answers: [{ questionId: HENNA, rev: 1, textValue: "hi" }],
      },
      { status: "declined", ...ATTESTED_RSVP, answers: [mealAnswer] },
      { status: "maybe", dietary: "", ...ATTESTED_RSVP, answers: [mealAnswer] },
      {
        status: "declined",
        ...ATTESTED_RSVP,
        answers: [{ questionId: BUS, rev: 1, boolValue: true }],
      },
      {
        status: "attending",
        ...ATTESTED_RSVP,
        answers: [{ questionId: MEAL, rev: 1, textValue: "Beef" }],
      },
      {
        status: "attending",
        ...ATTESTED_RSVP,
        answers: [{ questionId: "rq_nope", rev: 1, boolValue: true }],
      },
    ];
    for (const body of bodies) {
      await expectRefused(await put(app, path, EDITOR, body), 422, "answer_invalid");
    }
    nothingWritten(stored());
  });

  it("refuses with 409 question_changed an answer to wording that has moved on, writing nothing", async () => {
    const { app, path, stored } = setUp();
    for (const answers of [
      [{ ...mealAnswer, rev: 0 }],
      [{ questionId: BUS, rev: 2, boolValue: true }],
    ]) {
      const res = await put(app, path, EDITOR, { status: "attending", ...ATTESTED_RSVP, answers });
      await expectRefused(res, 409, "question_changed");
    }
    nothingWritten(stored());
  });

  it("refuses answers without the organiser's RSVP attestation with 422 consent_required, writing nothing", async () => {
    const { app, path, stored } = setUp();
    const bodies: unknown[] = [
      { status: "attending", answers: [mealAnswer] },
      {
        status: "attending",
        dietaryAttestation: ORGANISER_RSVP_ATTESTATION.version,
        answers: [mealAnswer],
      },
      { status: "attending", ...ATTESTED, answers: [mealAnswer] },
      { status: "attending", dietary: "", ...ATTESTED, answers: [mealAnswer] },
    ];
    for (const body of bodies) {
      await expectRefused(await put(app, path, EDITOR, body), 422, "consent_required");
    }
    nothingWritten(stored());
  });

  it("refuses a plus-one's answers attested for a name they no longer have with 409, writing nothing", async () => {
    const { db, app, stored } = setUp();
    const samId = seedPlusOne(db, guestByName(db, "Bo"), { firstName: "Sam", lastName: "Lee" });
    const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests/${samId}/rsvps/${eventBySlug(db, "reception")}`;
    for (const dietaryEdit of [{}, { dietary: "" }, { dietary: "Halal" }]) {
      const res = await put(app, path, EDITOR, {
        status: "attending",
        ...dietaryEdit,
        dietaryConsent: true,
        dietaryAttestation: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
        dietaryAttestedName: "Alex Lee",
        answers: [mealAnswer],
      });
      await expectRefused(res, 409, "plus_one_changed");
    }
    nothingWritten(stored());
  });

  it("refuses with 409 question_changed an answer whose question changes during the write, by either write path", async () => {
    for (const dietaryEdit of [{}, { dietary: "" }]) {
      const { db, app, path, stored } = setUp();
      db.run(
        sql`CREATE TRIGGER reworded AFTER INSERT ON rsvps BEGIN UPDATE rsvp_questions SET rev = rev + 1; END`,
      );
      const res = await put(app, path, EDITOR, {
        status: "attending",
        ...dietaryEdit,
        ...ATTESTED_RSVP,
        answers: [mealAnswer],
      });
      await expectRefused(res, 409, "question_changed");
      expect(stored().person).toEqual([]);
    }
  });

  it("attests the reply that carries an answer as the organiser who recorded it, by either write path, and no reply without one", async () => {
    const attestedByEditor = {
      dietaryConsentVersion: ORGANISER_RSVP_ATTESTATION.version,
      consentSource: "organiser_attested",
      dietaryAttestedByOsnProfileId: EDITOR,
      dietaryConsentAt: expect.any(Temporal.Instant),
    };
    const unattested = {
      dietaryConsentVersion: null,
      consentSource: "organiser_attested",
      dietaryAttestedByOsnProfileId: null,
      dietaryConsentAt: null,
    };
    for (const dietaryEdit of [{}, { dietary: "" }]) {
      const { app, path, stored } = setUp();
      const saved = await counterValue(CIRE_METRICS.rsvpAnswerSaved, {
        kind: "meal",
        writer: "organiser",
      });
      const body = { status: "attending", ...dietaryEdit, ...ATTESTED_RSVP };
      expect((await put(app, path, EDITOR, { ...body, answers: [] })).status).toBe(200);
      expect(stored().replies).toEqual([expect.objectContaining(unattested)]);
      expect((await put(app, path, EDITOR, { ...body, answers: [mealAnswer] })).status).toBe(200);
      expect(stored().replies).toEqual([expect.objectContaining(attestedByEditor)]);
      expect(stored().person).toEqual([
        expect.objectContaining({ questionId: MEAL, optionId: BEEF, answeredBy: "organiser" }),
      ]);
      expect(
        (await counterValue(CIRE_METRICS.rsvpAnswerSaved, { kind: "meal", writer: "organiser" })) -
          saved,
      ).toBe(1);
    }
  });

  it("stores the attestation whole on a first status-only reply that brings an answer", async () => {
    const { app, path, stored } = setUp();
    const res = await put(app, path, EDITOR, {
      status: "attending",
      ...ATTESTED_RSVP,
      answers: [mealAnswer],
    });
    expect(res.status).toBe(200);
    expect(stored().replies).toEqual([
      expect.objectContaining({
        dietaryConsentVersion: ORGANISER_RSVP_ATTESTATION.version,
        consentSource: "organiser_attested",
        dietaryAttestedByOsnProfileId: EDITOR,
        dietaryConsentAt: expect.any(Temporal.Instant),
      }),
    ]);
  });

  it("takes a household answer on a guest who declines while another member is stored as attending", async () => {
    const { db, app, path, stored } = setUp();
    const cleo = rsvpPath(db, "Cleo", "reception");
    expect((await put(app, cleo, EDITOR, OK_BODY)).status).toBe(200);
    const res = await put(app, path, EDITOR, {
      status: "declined",
      ...ATTESTED_RSVP,
      answers: [{ questionId: BUS, rev: 1, boolValue: true }],
    });
    expect(res.status).toBe(200);
    expect(stored().household.map((a) => a.boolValue)).toEqual([true]);
  });

  it("keeps a guest's own covering consent when a status-only body adds an answer, and replaces one that does not cover it", async () => {
    const { db, app, path, stored } = setUp();
    const givenAt = new Date("2026-12-01T10:00:00Z");
    const guestConsent = (dietaryConsentVersion: string) => ({
      dietaryConsentVersion,
      dietaryConsentAt: instantOf(givenAt),
      consentSource: "guest" as const,
      dietaryAttestedByOsnProfileId: null,
    });
    db.insert(rsvps)
      .values({
        id: "rsvp_bo",
        guestId: guestByName(db, "Bo"),
        eventId: eventBySlug(db, "reception"),
        status: "attending",
        dietary: "Halal",
        ...guestConsent(GUEST_RSVP_CONSENT.version),
        createdAt: instantOf(givenAt),
      })
      .run();
    const body = { status: "attending", ...ATTESTED_RSVP, answers: [mealAnswer] };
    expect((await put(app, path, EDITOR, body)).status).toBe(200);
    expect(stored().replies).toEqual([
      expect.objectContaining({ dietary: "Halal", ...guestConsent(GUEST_RSVP_CONSENT.version) }),
    ]);

    db.update(rsvps).set(guestConsent(GUEST_DIETARY_CONSENT.version)).run();
    expect((await put(app, path, EDITOR, body)).status).toBe(200);
    expect(stored().replies).toEqual([
      expect.objectContaining({
        dietary: "Halal",
        dietaryConsentVersion: ORGANISER_RSVP_ATTESTATION.version,
        consentSource: "organiser_attested",
        dietaryAttestedByOsnProfileId: EDITOR,
      }),
    ]);
    expect(stored().replies[0]?.dietaryConsentAt?.epochMilliseconds).toBeGreaterThan(
      givenAt.getTime(),
    );
  });

  it("drops the consent record with the last answer it stood for on a status-only reply, and keeps one that stands for anything else", async () => {
    const clearMeal = { status: "attending", answers: [{ questionId: MEAL, clear: true }] };
    const none = {
      dietaryConsentVersion: null,
      dietaryConsentAt: null,
      consentSource: "organiser_attested",
      dietaryAttestedByOsnProfileId: null,
    };
    const record = {
      dietaryConsentVersion: ORGANISER_RSVP_ATTESTATION.version,
      dietaryConsentAt: expect.any(Temporal.Instant),
      consentSource: "organiser_attested",
      dietaryAttestedByOsnProfileId: OWNER,
    };
    const alsoHeld: [string, object, object][] = [
      ["nothing else", {}, none],
      ["a note", { dietary: "Halal" }, record],
      ["a preset", { dietaryPresets: ["halal"] }, record],
      ["a second answer", { more: [{ questionId: SONG, rev: 1, textValue: "Waterloo" }] }, record],
      ["the household's answer", { more: [{ questionId: BUS, rev: 1, boolValue: true }] }, record],
    ];
    for (const [held, { more = [], ...dietary }, left] of alsoHeld as [
      string,
      { more?: unknown[] },
      object,
    ][]) {
      const { app, path, stored } = setUp();
      const first = await put(app, path, OWNER, {
        status: "attending",
        ...dietary,
        ...ATTESTED_RSVP,
        answers: [mealAnswer, ...more],
      });
      expect({ held, status: first.status }).toEqual({ held, status: 200 });
      expect(stored().replies).toEqual([expect.objectContaining(record)]);
      expect((await put(app, path, EDITOR, clearMeal)).status).toBe(200);
      const { person, replies } = stored();
      expect(person.some((a) => a.questionId === MEAL)).toBe(false);
      expect({ held, reply: replies[0] }).toEqual({ held, reply: expect.objectContaining(left) });
    }
  });

  const guestAnswered = (db: TestDb, guestId: string, plusOne: boolean) => {
    const at = new Date("2026-12-01T10:00:00Z");
    const eventId = eventBySlug(db, "reception");
    db.insert(rsvps)
      .values({
        id: `rsvp_${guestId}`,
        guestId,
        eventId,
        status: "attending",
        dietary: "Halal",
        dietaryConsentAt: instantOf(at),
        dietaryConsentVersion: plusOne
          ? PLUS_ONE_RSVP_ATTESTATION.version
          : GUEST_RSVP_CONSENT.version,
        consentSource: plusOne ? "inviter_attested" : "guest",
        createdAt: instantOf(at),
      })
      .run();
    db.insert(rsvpAnswers)
      .values({
        questionId: MEAL,
        eventId,
        guestId,
        optionId: BEEF,
        answeredBy: plusOne ? "household" : "guest",
        updatedAt: instantOf(at),
      })
      .run();
  };
  const samPath = (db: TestDb, samId: string) =>
    `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests/${samId}/rsvps/${eventBySlug(db, "reception")}`;

  it("refuses dietary needs under the dietary-only attestation over an answer on the guest's own record, changing nothing", async () => {
    const { db, app, path, stored } = setUp();
    const samId = seedPlusOne(db, guestByName(db, "Bo"), { firstName: "Sam", lastName: "Lee" });
    guestAnswered(db, guestByName(db, "Bo"), false);
    guestAnswered(db, samId, true);
    const before = stored();
    const needs = { status: "attending", dietary: "No nuts", dietaryConsent: true };
    const plusOne = { dietaryAttestedName: "Sam Lee" };
    await expectRefused(
      await put(app, path, EDITOR, { ...needs, ...ATTESTED }),
      422,
      "dietary_attestation_outdated",
    );
    await expectRefused(
      await put(app, samPath(db, samId), EDITOR, {
        ...needs,
        ...plusOne,
        dietaryAttestation: ORGANISER_PLUS_ONE_DIETARY_ATTESTATION.version,
      }),
      422,
      "dietary_attestation_outdated",
    );
    expect(stored()).toEqual(before);

    expect((await put(app, path, EDITOR, { ...needs, ...ATTESTED_RSVP })).status).toBe(200);
    expect(
      (
        await put(app, samPath(db, samId), EDITOR, {
          ...needs,
          ...plusOne,
          dietaryAttestation: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
        })
      ).status,
    ).toBe(200);
    expect(new Set(stored().replies.map((r) => r.consentSource))).toEqual(
      new Set(["organiser_attested"]),
    );
  });

  it("answers with the consent source the reply holds after the save", async () => {
    const { db, app, path, stored } = setUp();
    guestAnswered(db, guestByName(db, "Bo"), false);
    const saved = async (body: object) => {
      const res = await put(app, path, EDITOR, { status: "attending", ...body });
      expect(res.status).toBe(200);
      return ((await res.json()) as { rsvp: { consentSource: string } }).rsvp.consentSource;
    };
    expect(await saved({ dietary: "" })).toBe("guest");
    expect(stored().replies[0]?.consentSource).toBe("guest");
    expect(await saved({ dietary: "", answers: [{ questionId: MEAL, clear: true }] })).toBe(
      "organiser_attested",
    );
    expect(stored().replies[0]?.consentSource).toBe("organiser_attested");
  });

  it("refuses to clear a plus-one's answer under a name they no longer have with 409, keeping it", async () => {
    for (const dietaryEdit of [{}, { dietary: "" }]) {
      const { db, app, stored } = setUp();
      const samId = seedPlusOne(db, guestByName(db, "Bo"), { firstName: "Sam", lastName: "Lee" });
      guestAnswered(db, samId, true);
      const before = stored();
      const clear = (name: object) =>
        put(app, samPath(db, samId), EDITOR, {
          status: "attending",
          ...dietaryEdit,
          ...name,
          answers: [{ questionId: MEAL, clear: true }],
        });
      for (const name of [{ dietaryAttestedName: "Alex Lee" }, {}]) {
        await expectRefused(await clear(name), 409, "plus_one_changed");
        expect(stored()).toEqual(before);
      }
      expect((await clear({ dietaryAttestedName: "Sam Lee" })).status).toBe(200);
      expect(stored().person).toEqual([]);
    }
  });

  it("stamps a plus-one's record only for a save that names them, by either write path", async () => {
    const consentOf = (reply: typeof rsvps.$inferSelect | undefined) => [
      reply?.consentSource,
      reply?.dietaryConsentVersion,
      reply?.dietaryConsentAt,
      reply?.dietaryAttestedByOsnProfileId,
    ];
    for (const dietaryEdit of [{}, { dietary: "" }]) {
      for (const dietaryAttestedName of ["Alex Lee", "", "Sam Lee"]) {
        const { db, app, stored } = setUp();
        const samId = seedPlusOne(db, guestByName(db, "Bo"), { firstName: "Sam", lastName: "Lee" });
        guestAnswered(db, samId, true);
        const before = stored();
        const res = await put(app, samPath(db, samId), EDITOR, {
          status: "attending",
          ...dietaryEdit,
          dietaryConsent: true,
          dietaryAttestation: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
          dietaryAttestedName,
        });
        expect(res.status).toBe(dietaryAttestedName === "Alex Lee" ? 409 : 200);
        const after = stored();
        expect(after.person).toEqual(before.person);
        expect(consentOf(after.replies[0])).toEqual(consentOf(before.replies[0]));
      }
    }
  });

  it("stamps the organiser's own tick over the record of a reply that keeps an answer, for a guest and for a plus-one they name", async () => {
    const { db, app, path, stored } = setUp();
    const boId = guestByName(db, "Bo");
    const samId = seedPlusOne(db, boId, { firstName: "Sam", lastName: "Lee" });
    guestAnswered(db, boId, false);
    guestAnswered(db, samId, true);
    db.insert(rsvpAnswers)
      .values({
        questionId: SONG,
        eventId: eventBySlug(db, "reception"),
        guestId: samId,
        textValue: "Any waltz",
        answeredBy: "household",
        updatedAt: Temporal.Now.instant(),
      })
      .run();
    const tick = { status: "attending", dietary: "", dietaryConsent: true };
    const saves: [string, string, object][] = [
      [boId, path, { dietaryAttestation: ORGANISER_RSVP_ATTESTATION.version }],
      [
        samId,
        samPath(db, samId),
        {
          dietaryAttestation: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
          dietaryAttestedName: "Sam Lee",
          answers: [{ questionId: SONG, clear: true }],
        },
      ],
    ];
    for (const [guestId, target, named] of saves) {
      expect((await put(app, target, EDITOR, { ...tick, ...named })).status).toBe(200);
      expect(stored().replies.find((r) => r.guestId === guestId)).toMatchObject({
        consentSource: "organiser_attested",
        dietaryConsentVersion: (named as { dietaryAttestation: string }).dietaryAttestation,
        dietaryAttestedByOsnProfileId: EDITOR,
      });
    }
    expect(stored().person).toHaveLength(2);
  });

  it("drops the record behind a cleared household answer from the other members' replies, and keeps one that stands for a dietary need", async () => {
    for (const dietaryEdit of [{}, { dietary: "" }]) {
      for (const dietary of ["", "Halal"]) {
        const { db, app, path, stored } = setUp();
        const at = new Date("2026-12-01T10:00:00Z");
        const eventId = eventBySlug(db, "reception");
        const [bo, cleo] = [guestByName(db, "Bo"), guestByName(db, "Cleo")];
        for (const guestId of [bo, cleo]) {
          db.insert(rsvps)
            .values({
              id: `rsvp_${guestId}`,
              guestId,
              eventId,
              status: "attending",
              dietary: guestId === cleo ? dietary : "",
              dietaryConsentAt: instantOf(at),
              dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
              createdAt: instantOf(at),
            })
            .run();
        }
        const { familyId } = db
          .select({ familyId: guests.familyId })
          .from(guests)
          .where(eq(guests.id, bo))
          .get()!;
        db.insert(rsvpHouseholdAnswers)
          .values({
            questionId: BUS,
            eventId,
            familyId,
            boolValue: true,
            answeredBy: "household",
            updatedAt: instantOf(at),
          })
          .run();
        const res = await put(app, path, EDITOR, {
          status: "attending",
          ...dietaryEdit,
          answers: [{ questionId: BUS, clear: true }],
        });
        expect(res.status).toBe(200);
        const cleos = stored().replies.find((r) => r.guestId === cleo);
        expect({
          dietary,
          version: cleos?.dietaryConsentVersion,
          at: cleos?.dietaryConsentAt,
        }).toEqual(
          dietary === ""
            ? { dietary, version: null, at: null }
            : { dietary, version: GUEST_RSVP_CONSENT.version, at: instantOf(at) },
        );
      }
    }
  });

  it("takes a plus-one's own answer under their attestation, and refuses it for the household's", async () => {
    for (const dietaryEdit of [{}, { dietary: "" }]) {
      const { db, app, stored } = setUp();
      const samId = seedPlusOne(db, guestByName(db, "Bo"), { firstName: "Sam", lastName: "Lee" });
      const path = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests/${samId}/rsvps/${eventBySlug(db, "reception")}`;
      const body = {
        status: "attending",
        ...dietaryEdit,
        dietaryConsent: true,
        dietaryAttestation: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
        dietaryAttestedName: "Sam Lee",
      };
      await expectRefused(
        await put(app, path, EDITOR, {
          ...body,
          answers: [{ questionId: BUS, rev: 1, boolValue: true }],
        }),
        422,
        "consent_required",
      );
      nothingWritten(stored());
      expect((await put(app, path, EDITOR, { ...body, answers: [mealAnswer] })).status).toBe(200);
      expect(stored().person.map((a) => a.guestId)).toEqual([samId]);
      expect(stored().replies).toEqual([
        expect.objectContaining({
          guestId: samId,
          dietaryConsentVersion: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
        }),
      ]);
    }
  });

  it("400s an over-long text answer and an answer of two values, writing nothing", async () => {
    const { app, path, stored } = setUp();
    for (const answers of [
      [{ questionId: SONG, rev: 1, textValue: "x".repeat(MAX_TEXT_ANSWER_CHARS + 1) }],
      [{ ...mealAnswer, boolValue: true }],
      [{ ...mealAnswer, guestId: "someone" }],
    ]) {
      const res = await put(app, path, EDITOR, { status: "attending", ...ATTESTED_RSVP, answers });
      expect(res.status).toBe(400);
    }
    nothingWritten(stored());
  });

  const heldFor = (db: TestDb, guestId: string, set: Partial<typeof rsvps.$inferInsert> = {}) => {
    const at = new Date("2026-12-01T10:00:00Z");
    db.insert(rsvps)
      .values({
        id: `rsvp_${guestId}`,
        guestId,
        eventId: eventBySlug(db, "reception"),
        status: "attending",
        dietaryConsentAt: instantOf(at),
        dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
        consentSource: "guest",
        createdAt: instantOf(at),
        ...set,
      })
      .run();
  };
  const mealFor = (db: TestDb, guestId: string) =>
    db
      .insert(rsvpAnswers)
      .values({
        questionId: MEAL,
        eventId: eventBySlug(db, "reception"),
        guestId,
        optionId: BEEF,
        answeredBy: "guest",
        updatedAt: Temporal.Now.instant(),
      })
      .run();
  const busFor = (db: TestDb, guestId: string) => {
    const { familyId } = db
      .select({ familyId: guests.familyId })
      .from(guests)
      .where(eq(guests.id, guestId))
      .get()!;
    db.insert(rsvpHouseholdAnswers)
      .values({
        questionId: BUS,
        eventId: eventBySlug(db, "reception"),
        familyId,
        boolValue: true,
        answeredBy: "household",
        updatedAt: Temporal.Now.instant(),
      })
      .run();
  };
  const WRITE_PATHS = [{}, { dietary: "" }];

  it("a no removes the guest's answers and the record they stood on, by either write path, and leaves the household's while another member may come", async () => {
    for (const dietaryEdit of WRITE_PATHS) {
      const { db, app, path, stored } = setUp();
      const [bo, cleo] = [guestByName(db, "Bo"), guestByName(db, "Cleo")];
      for (const id of [bo, cleo]) {
        heldFor(db, id);
        mealFor(db, id);
      }
      busFor(db, bo);
      const replyOf = (id: string) => stored().replies.find((r) => r.guestId === id);

      const no = { status: "declined", ...dietaryEdit };
      expect((await put(app, path, EDITOR, no)).status).toBe(200);
      expect(stored().person.map((a) => a.guestId)).toEqual([cleo]);
      expect(stored().household).toHaveLength(1);
      expect(replyOf(bo)).toMatchObject({
        status: "declined",
        consentSource: "guest",
        dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
      });

      const cleos = rsvpPath(db, "Cleo", "reception");
      expect((await put(app, cleos, EDITOR, no)).status).toBe(200);
      expect([...stored().person, ...stored().household]).toEqual([]);
      const spent = {
        status: "declined",
        dietaryConsentVersion: null,
        dietaryConsentAt: null,
        dietaryAttestedByOsnProfileId: null,
      };
      expect(replyOf(bo)).toMatchObject(spent);
      expect(replyOf(cleo)).toMatchObject({ ...spent, consentSource: "organiser_attested" });
    }
  });

  it("a status-only no takes a record of any copy with nothing under it, naming who wrote the reply, and a maybe leaves it", async () => {
    for (const version of [GUEST_DIETARY_CONSENT.version, GUEST_RSVP_CONSENT.version]) {
      const { db, app, path, stored } = setUp();
      heldFor(db, guestByName(db, "Bo"), { dietaryConsentVersion: version });
      expect((await put(app, path, EDITOR, { status: "maybe" })).status).toBe(200);
      expect(stored().replies).toMatchObject([
        { status: "maybe", dietaryConsentVersion: version, consentSource: "guest" },
      ]);
      expect((await put(app, path, EDITOR, { status: "declined" })).status).toBe(200);
      expect(stored().replies).toMatchObject([
        {
          status: "declined",
          dietaryConsentVersion: null,
          dietaryConsentAt: null,
          consentSource: "organiser_attested",
        },
      ]);
    }
  });

  it("a status-only no keeps a guest's dietary needs, their record and its source while their answers go", async () => {
    const { db, app, path, stored } = setUp();
    const bo = guestByName(db, "Bo");
    heldFor(db, bo, { dietary: "Halal" });
    mealFor(db, bo);
    busFor(db, bo);
    heldFor(db, guestByName(db, "Cleo"), { status: "declined" });
    const [before] = stored().replies;
    expect((await put(app, path, EDITOR, { status: "declined" })).status).toBe(200);
    expect([...stored().person, ...stored().household]).toEqual([]);
    expect(stored().replies.find((r) => r.guestId === bo)).toEqual({
      ...before!,
      status: "declined",
      recordedByOsnProfileId: EDITOR,
    });
  });

  it("a plus-one's maybe takes the household's answers when nobody else there is coming, by either write path, and leaves their own", async () => {
    for (const dietaryEdit of WRITE_PATHS) {
      const { db, app, stored } = setUp();
      const [bo, cleo] = [guestByName(db, "Bo"), guestByName(db, "Cleo")];
      const samId = seedPlusOne(db, bo, { firstName: "Sam" });
      for (const id of [bo, cleo]) heldFor(db, id, { status: "declined" });
      heldFor(db, samId, {
        dietaryConsentVersion: PLUS_ONE_RSVP_ATTESTATION.version,
        consentSource: "inviter_attested",
      });
      mealFor(db, samId);
      busFor(db, bo);
      const maybe = { status: "maybe", ...dietaryEdit };
      expect((await put(app, samPath(db, samId), EDITOR, maybe)).status).toBe(200);
      expect(stored().household).toEqual([]);
      expect(stored().person.map((a) => a.guestId)).toEqual([samId]);
      const versions = Object.fromEntries(
        stored().replies.map((r) => [r.guestId, r.dietaryConsentVersion]),
      );
      expect(versions).toEqual({
        [bo]: null,
        [cleo]: null,
        [samId]: PLUS_ONE_RSVP_ATTESTATION.version,
      });
    }
  });

  it("holds any reply of a plus-one's to the name the body gives, by either write path, and asks for none", async () => {
    for (const dietaryEdit of WRITE_PATHS) {
      const { db, app, stored } = setUp();
      const samId = seedPlusOne(db, guestByName(db, "Bo"), { firstName: "Sam", lastName: "Lee" });
      const yes = (name: object) =>
        put(app, samPath(db, samId), EDITOR, { status: "attending", ...dietaryEdit, ...name });
      await expectRefused(await yes({ dietaryAttestedName: "Alex Lee" }), 409, "plus_one_changed");
      expect(stored().replies).toEqual([]);
      for (const name of [{ dietaryAttestedName: "Sam Lee" }, {}]) {
        expect((await yes(name)).status).toBe(200);
      }
    }
  });

  it("holds a plus-one's no to the name the body gives, by either write path, and asks for none", async () => {
    for (const dietaryEdit of WRITE_PATHS) {
      const { db, app, stored } = setUp();
      const samId = seedPlusOne(db, guestByName(db, "Bo"), { firstName: "Sam", lastName: "Lee" });
      const answered = () => {
        db.delete(rsvps).run();
        db.delete(rsvpAnswers).run();
        heldFor(db, samId, {
          dietaryConsentVersion: PLUS_ONE_RSVP_ATTESTATION.version,
          consentSource: "inviter_attested",
        });
        mealFor(db, samId);
        return stored();
      };
      const no = (name: object) =>
        put(app, samPath(db, samId), EDITOR, { status: "declined", ...dietaryEdit, ...name });
      const before = answered();
      await expectRefused(await no({ dietaryAttestedName: "Alex Lee" }), 409, "plus_one_changed");
      expect(stored()).toEqual(before);
      for (const name of [{ dietaryAttestedName: "Sam Lee" }, {}]) {
        answered();
        expect((await no(name)).status).toBe(200);
        expect(stored().person).toEqual([]);
      }
    }
  });
});
