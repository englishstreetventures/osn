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
  weddings,
  weddingHosts,
} from "@cire/db";
import {
  GUEST_RSVP_CONSENT,
  MAX_TEXT_ANSWER_CHARS,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
  PLUS_ONE_RSVP_ATTESTATION,
} from "@cire/dietary";
import { createRateLimiter } from "@shared/rate-limit";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { and, eq, sql } from "drizzle-orm";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import {
  appRequest,
  beforeStatement,
  failStatements,
  recordStatements,
  setTier,
} from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { OLD_CONSENT } from "../test-helpers/old-consent";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { seedPlusOne } from "../test-helpers/plus-one";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";
import { insertWedding } from "../test-helpers/wedding";

const ATTESTED = {
  dietaryConsent: true,
  dietaryAttestation: ORGANISER_RSVP_ATTESTATION.version,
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
  options: AppOptions = {},
) {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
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
  const app = createApp(db, {
    osnTestKey: auth.key,
    organiserRsvpLimiter,
    organiserRsvpReadLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
    derivedKeySecret: "oidc-secret",
    ...options,
  });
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

  it.each(["PUT", "GET"])(
    "refuses a limited organiser's %s before the editor gate's query",
    async (method) => {
      const send = async (allowed: boolean) => {
        const { db, app } = buildApp(
          { check: () => allowed },
          { organiserRsvpReadLimiter: { check: () => allowed } },
        );
        const session = await seedOrganiserSession(db, OWNER);
        const path = rsvpPath(db);
        const statements = recordStatements(db);
        const res = await appRequest(app, path, {
          method,
          headers: { "Content-Type": "application/json", cookie: `cire_org_session=${session}` },
          ...(method === "PUT" && { body: JSON.stringify(OK_BODY) }),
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
    },
  );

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
    expect(await res.json()).toEqual({
      error: "Dietary requirements need the guest's consent to store",
    });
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
    expect(row?.version).toBe(ORGANISER_RSVP_ATTESTATION.version);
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
      .set({
        rsvpDeadline: "2020-01-01",
        rsvpDeadlineTimezone: "UTC",
        updatedAt: Temporal.Now.instant(),
      })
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
    const consentAt = Temporal.Instant.from("2026-09-20T10:00:00Z");
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: adaId,
        eventId: hindu,
        status: "attending",
        dietary: "Coeliac",
        dietaryPresets: "gluten,other",
        dietaryConsentAt: consentAt,
        dietaryConsentVersion: OLD_CONSENT.guest,
        consentSource: "guest",
        createdAt: consentAt,
      })
      .run();

    const res = await put(app, rsvpPath(db), OWNER, { status: "maybe" });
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
      status: "maybe",
      dietary: "Coeliac",
      presets: "gluten,other",
      at: consentAt,
      version: OLD_CONSENT.guest,
      source: "guest",
    });
  });

  it("refuses a guest's dietary data attested in the plus-one wording", async () => {
    const { db, app } = buildApp();
    const res = await put(app, rsvpPath(db), OWNER, {
      status: "attending",
      dietaryPresets: ["vegan"],
      dietaryConsent: true,
      dietaryAttestation: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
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
        dietaryConsentVersion: OLD_CONSENT.plusOne,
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
      toldToCaterer: false,
    });
    expect(stored()).toEqual({ status: "maybe", presets: "halal", source: "inviter_attested" });

    const replaced = await put(app, path, OWNER, { status: "attending", dietaryPresets: [] });
    expect(replaced.status).toBe(200);
    expect(stored()).toEqual({ status: "attending", presets: "", source: "organiser_attested" });
  });

  it("says after a save whether the caterer may be told the needs on file", async () => {
    const { db, app } = buildApp();
    const bo = guestByName(db, "Bo");
    const reception = eventBySlug(db, "reception");
    const path = rsvpPath(db, "Bo", "reception");
    const told = async (body: Record<string, unknown>) => {
      const res = await put(app, path, OWNER, body);
      expect(res.status).toBe(200);
      return ((await res.json()) as { rsvp: { toldToCaterer: boolean } }).rsvp.toldToCaterer;
    };
    const attested = {
      status: "attending",
      dietary: "No nuts",
      dietaryConsent: true,
      dietaryAttestation: ORGANISER_RSVP_ATTESTATION.version,
    };
    db.insert(rsvps)
      .values({
        id: crypto.randomUUID(),
        guestId: bo,
        eventId: reception,
        status: "maybe",
        dietaryPresets: "halal",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    expect(await told({ status: "attending" })).toBe(false);
    expect(await told(attested)).toBe(true);
    expect(await told({ status: "maybe" })).toBe(false);
    expect(await told({ status: "attending" })).toBe(true);
    db.update(families).set({ deactivatedAt: Temporal.Now.instant() }).run();
    expect(await told({ status: "attending" })).toBe(false);
    expect(await told(attested)).toBe(false);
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
        dietaryConsentVersion: OLD_CONSENT.plusOne,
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
      dietaryAttestation: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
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
      version: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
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
    const now = Temporal.Now.instant();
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
      createdAt: now,
      updatedAt: now,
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
        createdAt: now,
      })
      .run();
    const stored = () => ({
      person: db.select().from(rsvpAnswers).all(),
      household: db.select().from(rsvpHouseholdAnswers).all(),
      replies: db.select().from(rsvps).all(),
    });
    return { db, app, stored, path: rsvpPath(db, "Bo", "reception") };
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
      ...ATTESTED,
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
      expect((await save({ ...ATTESTED, answers: [mealAnswer, bus] })).status).toBe(200);
      setTier(db, BOOTSTRAP_WEDDING_ID, "ivory");
      const before = stored();
      const clearMeal = { questionId: MEAL, clear: true };
      await expectRefused(
        await save({ ...ATTESTED, answers: [clearMeal, { ...bus, boolValue: false }] }),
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
        ...ATTESTED,
        answers: [{ questionId: HENNA, rev: 1, textValue: "hi" }],
      },
      { status: "declined", ...ATTESTED, answers: [mealAnswer] },
      { status: "maybe", dietary: "", ...ATTESTED, answers: [mealAnswer] },
      {
        status: "declined",
        ...ATTESTED,
        answers: [{ questionId: BUS, rev: 1, boolValue: true }],
      },
      {
        status: "attending",
        ...ATTESTED,
        answers: [{ questionId: MEAL, rev: 1, textValue: "Beef" }],
      },
      {
        status: "attending",
        ...ATTESTED,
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
      const res = await put(app, path, EDITOR, { status: "attending", ...ATTESTED, answers });
      await expectRefused(res, 409, "question_changed");
    }
    nothingWritten(stored());
  });

  it("refuses answers without the organiser's RSVP attestation with 422 consent_required, writing nothing", async () => {
    const { app, path, stored } = setUp();
    const oldTick = { dietaryConsent: true, dietaryAttestation: OLD_CONSENT.organiser };
    const bodies: unknown[] = [
      { status: "attending", answers: [mealAnswer] },
      {
        status: "attending",
        dietaryAttestation: ORGANISER_RSVP_ATTESTATION.version,
        answers: [mealAnswer],
      },
      { status: "attending", ...oldTick, answers: [mealAnswer] },
      { status: "attending", dietary: "", ...oldTick, answers: [mealAnswer] },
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
        ...ATTESTED,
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
      const body = { status: "attending", ...dietaryEdit, ...ATTESTED };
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
      ...ATTESTED,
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
      ...ATTESTED,
      answers: [{ questionId: BUS, rev: 1, boolValue: true }],
    });
    expect(res.status).toBe(200);
    expect(stored().household.map((a) => a.boolValue)).toEqual([true]);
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
        ...ATTESTED,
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
    const at = Temporal.Instant.from("2026-12-01T10:00:00Z");
    const eventId = eventBySlug(db, "reception");
    db.insert(rsvps)
      .values({
        id: `rsvp_${guestId}`,
        guestId,
        eventId,
        status: "attending",
        dietary: "Halal",
        dietaryConsentAt: at,
        dietaryConsentVersion: plusOne
          ? PLUS_ONE_RSVP_ATTESTATION.version
          : GUEST_RSVP_CONSENT.version,
        consentSource: plusOne ? "inviter_attested" : "guest",
        createdAt: at,
      })
      .run();
    db.insert(rsvpAnswers)
      .values({
        questionId: MEAL,
        eventId,
        guestId,
        optionId: BEEF,
        answeredBy: plusOne ? "household" : "guest",
        updatedAt: at,
      })
      .run();
  };
  const samPath = (db: TestDb, samId: string) =>
    `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests/${samId}/rsvps/${eventBySlug(db, "reception")}`;

  it("refuses dietary needs under an attestation it no longer takes, changing nothing, and takes the current one", async () => {
    const { db, app, path, stored } = setUp();
    const samId = seedPlusOne(db, guestByName(db, "Bo"), { firstName: "Sam", lastName: "Lee" });
    const needs = { status: "attending", dietary: "No nuts", dietaryConsent: true };
    const plusOne = { dietaryAttestedName: "Sam Lee" };
    const refuseOld = async () => {
      for (const dietaryAttestation of Object.values(OLD_CONSENT)) {
        for (const [at, named] of [
          [path, {}],
          [samPath(db, samId), plusOne],
        ] as const) {
          await expectRefused(
            await put(app, at, EDITOR, { ...needs, ...named, dietaryAttestation }),
            422,
            "dietary_attestation_outdated",
          );
        }
      }
    };
    await refuseOld();
    expect(stored().replies).toEqual([]);
    guestAnswered(db, guestByName(db, "Bo"), false);
    guestAnswered(db, samId, true);
    const before = stored();
    await refuseOld();
    expect(stored()).toEqual(before);

    expect((await put(app, path, EDITOR, { ...needs, ...ATTESTED })).status).toBe(200);
    expect(
      (
        await put(app, samPath(db, samId), EDITOR, {
          ...needs,
          ...plusOne,
          dietaryAttestation: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
        })
      ).status,
    ).toBe(200);
    expect(stored().replies.map((r) => [r.consentSource, r.hostAttestedVersion])).toEqual([
      ["guest", ORGANISER_RSVP_ATTESTATION.version],
      ["inviter_attested", ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version],
    ]);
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
      reply?.hostAttestedVersion,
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

  it("drops the record behind a cleared household answer from the other members' replies, and keeps one that stands for a dietary need", async () => {
    for (const dietaryEdit of [{}, { dietary: "" }]) {
      for (const dietary of ["", "Halal"]) {
        const { db, app, path, stored } = setUp();
        const at = Temporal.Instant.from("2026-12-01T10:00:00Z");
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
              dietaryConsentAt: at,
              dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
              createdAt: at,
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
            updatedAt: at,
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
            : { dietary, version: GUEST_RSVP_CONSENT.version, at: at },
        );
      }
    }
  });

  it("keeps the host's record behind a plus-one's meal when another member clears the household's answer", async () => {
    const { db, app, path, stored } = setUp();
    const bo = guestByName(db, "Bo");
    const samId = seedPlusOne(db, bo, { firstName: "Sam", lastName: "Lee" });
    heldFor(db, bo);
    busFor(db, bo);
    heldFor(db, samId, {
      dietaryConsentVersion: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
      consentSource: "organiser_attested",
      dietaryAttestedByOsnProfileId: OWNER,
      recordedByOsnProfileId: OWNER,
    });
    mealFor(db, samId);
    const sams = () => stored().replies.find((r) => r.guestId === samId);
    const before = sams();
    const cleared = { status: "attending", answers: [{ questionId: BUS, clear: true }] };
    expect((await put(app, path, EDITOR, cleared)).status).toBe(200);
    expect(stored().household).toEqual([]);
    expect(sams()).toEqual(before);
    expect((await opened(app, samPath(db, samId))).answers).toHaveLength(1);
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

  it("400s a basis or a confirmed removal past its bounds, deleting and writing nothing", async () => {
    const { db, app, path, stored } = setUp();
    heldFor(db, guestByName(db, "Bo"), { dietary: "Halal" });
    const before = stored();
    const { basis } = await opened(app, path);
    const kinds = ["dietary", "meal", "answers", "household_answers"];
    for (const past of [
      { basis: `${basis}0`, confirmedRemoval: kinds },
      { basis, confirmedRemoval: ["dietary", "everything"] },
      { basis, confirmedRemoval: [...kinds, "dietary"] },
    ]) {
      const res = await put(app, path, EDITOR, { status: "declined", ...past });
      expect(res.status).toBe(400);
      expect(stored()).toEqual(before);
    }
    const within = { status: "declined", basis, confirmedRemoval: kinds };
    expect((await put(app, path, EDITOR, within)).status).toBe(200);
  });

  it("400s an over-long text answer and an answer of two values, writing nothing", async () => {
    const { app, path, stored } = setUp();
    for (const answers of [
      [{ questionId: SONG, rev: 1, textValue: "x".repeat(MAX_TEXT_ANSWER_CHARS + 1) }],
      [{ ...mealAnswer, boolValue: true }],
      [{ ...mealAnswer, guestId: "someone" }],
    ]) {
      const res = await put(app, path, EDITOR, { status: "attending", ...ATTESTED, answers });
      expect(res.status).toBe(400);
    }
    nothingWritten(stored());
  });

  const heldFor = (db: TestDb, guestId: string, set: Partial<typeof rsvps.$inferInsert> = {}) => {
    const at = Temporal.Instant.from("2026-12-01T10:00:00Z");
    db.insert(rsvps)
      .values({
        id: `rsvp_${guestId}`,
        guestId,
        eventId: eventBySlug(db, "reception"),
        status: "attending",
        dietaryConsentAt: at,
        dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
        consentSource: "guest",
        createdAt: at,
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
  type Kind = "dietary" | "meal" | "answers" | "household_answers";
  interface Opened {
    name: string;
    plusOne: boolean;
    reply: { status: string; dietary: string; dietaryPresets: string[] } | null;
    canAsk: boolean;
    questions: { id: string }[];
    answers: { questionId: string; guestId: string | null }[];
    hidden: Kind[];
    removedBy: { declined: Kind[]; maybe: Kind[] };
    basis: string;
  }
  const get = async (app: App, path: string, profileId: string | undefined): Promise<Response> =>
    appRequest(app, path, {
      headers: profileId ? { Authorization: `Bearer ${await auth.sign(profileId)}` } : {},
    });
  const opened = async (app: App, path: string): Promise<Opened> => {
    const res = await get(app, path, EDITOR);
    expect(res.status).toBe(200);
    return (await res.json()) as Opened;
  };
  const NOTHING_LEFT = {
    status: "declined",
    dietary: "",
    dietaryPresets: "",
    dietaryConsentVersion: null,
    dietaryConsentAt: null,
    dietaryAttestedByOsnProfileId: null,
    hostAttestedVersion: null,
    hostAttestedAt: null,
    hostAttestedByOsnProfileId: null,
    consentSource: "organiser_attested",
  } as const;
  const confirmed = async (app: App, path: string, body: { status: "declined" | "maybe" }) => {
    const { basis, removedBy } = await opened(app, path);
    return put(app, path, EDITOR, {
      ...body,
      basis,
      confirmedRemoval: removedBy[body.status],
    });
  };
  const WRITE_PATHS = [{}, { dietary: "" }];

  const besideAt = Temporal.Instant.from("2026-12-02T10:00:00Z");
  const beside = (hostAttestedVersion: string, by = OWNER) => ({
    hostAttestedVersion,
    hostAttestedAt: besideAt,
    hostAttestedByOsnProfileId: by,
  });
  const firstOf = (reply: typeof rsvps.$inferSelect | undefined) => ({
    source: reply?.consentSource,
    version: reply?.dietaryConsentVersion,
    at: reply?.dietaryConsentAt,
    by: reply?.dietaryAttestedByOsnProfileId,
  });
  const besideOf = (reply: typeof rsvps.$inferSelect | undefined) => ({
    version: reply?.hostAttestedVersion,
    at: reply?.hostAttestedAt,
    by: reply?.hostAttestedByOsnProfileId,
  });
  const NO_RECORD = { version: null, at: null, by: null };
  const people = (db: TestDb) => {
    const bo = guestByName(db, "Bo");
    const samId = seedPlusOne(db, bo, { firstName: "Sam", lastName: "Lee" });
    return [
      {
        guestId: bo,
        path: rsvpPath(db, "Bo", "reception"),
        source: "guest",
        copies: [GUEST_RSVP_CONSENT.version, OLD_CONSENT.guest],
        tick: ATTESTED,
      },
      {
        guestId: samId,
        path: samPath(db, samId),
        source: "inviter_attested",
        copies: [PLUS_ONE_RSVP_ATTESTATION.version, OLD_CONSENT.plusOne],
        tick: {
          dietaryConsent: true,
          dietaryAttestation: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
          dietaryAttestedName: "Sam Lee",
        },
      },
    ] as const;
  };
  const TICKED_SAVES: [string, object][] = [
    ["dietary needs", { dietary: "No nuts" }],
    ["an answer", { answers: [mealAnswer] }],
    ["both", { dietary: "No nuts", answers: [mealAnswer] }],
    [
      "emptied dietary needs and one answer fewer",
      { dietary: "", answers: [{ questionId: MEAL, clear: true }] },
    ],
  ];

  it.each(TICKED_SAVES)(
    "keeps a guest's or household's own record whole when a host's tick brings %s, and stores the tick beside it, the latest host's alone",
    async (_what, save) => {
      for (const who of [0, 1] as const) {
        for (const copy of [0, 1] as const) {
          const { db, app, stored } = setUp();
          const { guestId, path, source, copies, tick } = people(db)[who];
          heldFor(db, guestId, {
            dietary: "Halal",
            dietaryConsentVersion: copies[copy],
            consentSource: source,
          });
          songFor(db, guestId);
          const own = firstOf(stored().replies[0]);
          for (const host of [EDITOR, OWNER]) {
            db.delete(rsvpAnswers).where(eq(rsvpAnswers.questionId, MEAL)).run();
            mealFor(db, guestId);
            const res = await put(app, path, host, { status: "attending", ...tick, ...save });
            expect(res.status).toBe(200);
            const [reply] = stored().replies;
            expect(firstOf(reply)).toEqual(own);
            expect(besideOf(reply)).toEqual({
              version: tick.dietaryAttestation,
              at: expect.any(Temporal.Instant),
              by: host,
            });
            expect((await opened(app, path)).hidden).toEqual([]);
          }
        }
      }
    },
  );

  it.each(TICKED_SAVES)(
    "makes a host's tick that brings %s the reply's first record where it holds none, or another host's",
    async (_what, save) => {
      for (const who of [0, 1] as const) {
        for (const held of ["none", "a host's", "a host's of an older wording"] as const) {
          const { db, app, stored } = setUp();
          const { guestId, path, tick } = people(db)[who];
          heldFor(
            db,
            guestId,
            held === "none"
              ? { dietaryConsentVersion: null, dietaryConsentAt: null }
              : {
                  dietaryConsentVersion:
                    held === "a host's"
                      ? tick.dietaryAttestation
                      : [OLD_CONSENT.organiser, OLD_CONSENT.organiserPlusOne][who],
                  consentSource: "organiser_attested",
                  dietaryAttestedByOsnProfileId: OWNER,
                },
          );
          songFor(db, guestId);
          mealFor(db, guestId);
          const before = stored().replies[0];
          const res = await put(app, path, EDITOR, { status: "attending", ...tick, ...save });
          expect(res.status).toBe(200);
          const [reply] = stored().replies;
          expect(firstOf(reply)).toEqual({
            source: "organiser_attested",
            version: tick.dietaryAttestation,
            at: expect.any(Temporal.Instant),
            by: EDITOR,
          });
          expect(reply?.dietaryConsentAt).not.toEqual(before?.dietaryConsentAt);
          expect(besideOf(reply)).toEqual(NO_RECORD);
        }
      }
    },
  );

  it("shows an answer that only the host's record covers, and none under a host's record of another person's wording or of dietary needs alone", async () => {
    for (const who of [0, 1] as const) {
      const { db, app } = setUp();
      const { guestId, path, source, copies, tick } = people(db)[who];
      heldFor(db, guestId, { dietaryConsentVersion: copies[1], consentSource: source });
      mealFor(db, guestId);
      for (const [version, hidden] of [
        [tick.dietaryAttestation, []],
        [people(setUp().db)[who === 0 ? 1 : 0].tick.dietaryAttestation, ["meal"]],
        [OLD_CONSENT.organiser, ["meal"]],
        [OLD_CONSENT.organiserPlusOne, ["meal"]],
      ] as const) {
        db.update(rsvps).set(beside(version)).run();
        const seen = await opened(app, path);
        expect([version, seen.hidden]).toEqual([version, [...hidden]]);
        expect(seen.answers).toHaveLength(hidden.length === 0 ? 1 : 0);
      }
    }
  });

  it("keeps both records through a host's save with no tick while either covers what is held, and drops both with the last of it", async () => {
    const clear = (questionId: string) => ({
      status: "attending",
      answers: [{ questionId, clear: true }],
    });
    for (const dietaryEdit of WRITE_PATHS) {
      const { db, app, path, stored } = setUp();
      const bo = guestByName(db, "Bo");
      heldFor(db, bo, {
        dietaryConsentVersion: OLD_CONSENT.guest,
        ...beside(ORGANISER_RSVP_ATTESTATION.version),
      });
      mealFor(db, bo);
      songFor(db, bo);
      const [before] = stored().replies;
      for (const save of [{ status: "maybe" }, clear(SONG)]) {
        expect((await put(app, path, EDITOR, { ...save, ...dietaryEdit })).status).toBe(200);
        expect(firstOf(stored().replies[0])).toEqual(firstOf(before));
        expect(besideOf(stored().replies[0])).toEqual(besideOf(before));
      }
      expect((await put(app, path, EDITOR, { ...clear(MEAL), ...dietaryEdit })).status).toBe(200);
      expect(stored().replies[0]).toMatchObject({ ...NOTHING_LEFT, status: "attending" });
    }
  });

  it("drops a guest's record on a host's save that clears the last thing it covers, and keeps one that covers the household's answer or stands over dietary needs", async () => {
    const cleared = { status: "attending", answers: [{ questionId: SONG, clear: true }] };
    for (const [version, dietary, body, kept] of [
      [OLD_CONSENT.guest, "", cleared, false],
      [OLD_CONSENT.guest, "", { ...cleared, dietary: "" }, false],
      [OLD_CONSENT.guest, "Halal", { status: "attending", dietary: "" }, false],
      [OLD_CONSENT.guest, "Halal", cleared, true],
      [GUEST_RSVP_CONSENT.version, "", cleared, true],
      [GUEST_RSVP_CONSENT.version, "", { ...cleared, dietary: "" }, true],
    ] as const) {
      const { db, app, path, stored } = setUp();
      const [bo, cleo] = [guestByName(db, "Bo"), guestByName(db, "Cleo")];
      heldFor(db, bo, { dietary, dietaryConsentVersion: version });
      heldFor(db, cleo);
      songFor(db, bo);
      busFor(db, bo);
      const replyOf = (id: string) => stored().replies.find((r) => r.guestId === id);
      const [bos, cleos, household] = [replyOf(bo), replyOf(cleo), stored().household];
      expect((await put(app, path, EDITOR, body)).status).toBe(200);
      expect([version, body, firstOf(replyOf(bo))]).toEqual([
        version,
        body,
        kept ? firstOf(bos) : { source: "organiser_attested", ...NO_RECORD },
      ]);
      expect(replyOf(cleo)).toEqual(cleos);
      expect(stored().household).toEqual(household);
      expect(household).toHaveLength(1);
    }
  });

  it("keeps both records of a no while the host's covers the household's answer, and drops both when another member clears it", async () => {
    for (const dietaryEdit of WRITE_PATHS) {
      const { db, app, path, stored } = setUp();
      const [bo, cleo] = [guestByName(db, "Bo"), guestByName(db, "Cleo")];
      heldFor(db, bo, {
        dietary: "Halal",
        dietaryConsentVersion: OLD_CONSENT.guest,
        ...beside(ORGANISER_RSVP_ATTESTATION.version),
      });
      heldFor(db, cleo, { dietaryConsentVersion: null, dietaryConsentAt: null });
      busFor(db, bo);
      const bos = () => stored().replies.find((r) => r.guestId === bo);
      const before = bos();
      expect((await confirmed(app, path, { status: "declined", ...dietaryEdit })).status).toBe(200);
      expect(bos()).toMatchObject({ status: "declined", dietary: "" });
      expect(firstOf(bos())).toEqual(firstOf(before));
      expect(besideOf(bos())).toEqual(besideOf(before));

      const cleos = rsvpPath(db, "Cleo", "reception");
      const cleared = { status: "attending", answers: [{ questionId: BUS, clear: true }] };
      expect((await put(app, cleos, EDITOR, cleared)).status).toBe(200);
      expect(bos()).toMatchObject(NOTHING_LEFT);
    }
  });

  it("says a reply rests on a host's word once a host's record stands beside the guest's", async () => {
    const { db, app, path } = setUp();
    heldFor(db, guestByName(db, "Bo"), { dietary: "Halal" });
    expect((await opened(app, path)).reply).toMatchObject({ consentSource: "guest" });
    const saved = async (body: object) =>
      (
        (await (await put(app, path, EDITOR, { status: "attending", ...body })).json()) as {
          rsvp: { consentSource: string };
        }
      ).rsvp.consentSource;
    expect(await saved({})).toBe("guest");
    for (const [, save] of TICKED_SAVES) {
      expect(await saved({ ...ATTESTED, ...save })).toBe("organiser_attested");
    }
    expect((await opened(app, path)).reply).toMatchObject({ consentSource: "organiser_attested" });
  });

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

      const no = { status: "declined", ...dietaryEdit } as const;
      expect((await confirmed(app, path, no)).status).toBe(200);
      expect(stored().person.map((a) => a.guestId)).toEqual([cleo]);
      expect(stored().household).toHaveLength(1);
      expect(replyOf(bo)).toMatchObject({
        status: "declined",
        consentSource: "guest",
        dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
      });

      const cleos = rsvpPath(db, "Cleo", "reception");
      expect((await confirmed(app, cleos, no)).status).toBe(200);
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
    for (const version of [OLD_CONSENT.guest, GUEST_RSVP_CONSENT.version]) {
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

  it("a confirmed no takes a guest's dietary needs, their answers and their record together, and no other column", async () => {
    const { db, app, path, stored } = setUp();
    const bo = guestByName(db, "Bo");
    heldFor(db, bo, { dietary: "Halal" });
    mealFor(db, bo);
    busFor(db, bo);
    heldFor(db, guestByName(db, "Cleo"), { status: "declined" });
    const before = stored().replies.find((r) => r.guestId === bo);
    expect((await confirmed(app, path, { status: "declined" })).status).toBe(200);
    expect([...stored().person, ...stored().household]).toEqual([]);
    expect(stored().replies.find((r) => r.guestId === bo)).toEqual({
      ...before!,
      ...NOTHING_LEFT,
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
      const maybe = { status: "maybe", ...dietaryEdit } as const;
      expect((await confirmed(app, samPath(db, samId), maybe)).status).toBe(200);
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
        confirmed(app, samPath(db, samId), { status: "declined", ...dietaryEdit, ...name });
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

  const songFor = (db: TestDb, guestId: string, textValue = "Waterloo") =>
    db
      .insert(rsvpAnswers)
      .values({
        questionId: SONG,
        eventId: eventBySlug(db, "reception"),
        guestId,
        textValue,
        answeredBy: "guest",
        updatedAt: Temporal.Now.instant(),
      })
      .run();
  const expectUnconfirmed = async (res: Response, removes: Kind[]) => {
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "removal_unconfirmed", removes });
  };

  const HOLDS: [string, Kind, (db: TestDb, bo: string, status: "attending" | "maybe") => void][] = [
    ["dietary text", "dietary", (db, bo, status) => heldFor(db, bo, { status, dietary: "Halal" })],
    [
      "dietary picks on no record",
      "dietary",
      (db, bo, status) =>
        heldFor(db, bo, { status, dietaryPresets: "halal", dietaryConsentVersion: null }),
    ],
    [
      "a meal",
      "meal",
      (db, bo, status) => {
        heldFor(db, bo, { status });
        mealFor(db, bo);
      },
    ],
    [
      "an answer on a record that does not cover it",
      "answers",
      (db, bo, status) => {
        heldFor(db, bo, { status, dietaryConsentVersion: OLD_CONSENT.guest });
        songFor(db, bo);
      },
    ],
    [
      "the household's answer",
      "household_answers",
      (db, bo, status) => {
        heldFor(db, bo, { status });
        heldFor(db, guestByName(db, "Cleo"), { status: "declined" });
        busFor(db, bo);
      },
    ],
  ];

  it.each(HOLDS)(
    "refuses a no that would delete %s until it is confirmed over the reply as it was read, changing nothing",
    async (_held, kind, seed) => {
      for (const status of ["attending", "maybe"] as const) {
        for (const dietaryEdit of WRITE_PATHS) {
          const { db, app, path, stored } = setUp();
          seed(db, guestByName(db, "Bo"), status);
          const before = stored();
          const { basis, removedBy } = await opened(app, path);
          expect(removedBy).toEqual({ declined: [kind], maybe: [] });
          const others = (["dietary", "meal", "answers", "household_answers"] as const).filter(
            (k) => k !== kind,
          );
          for (const unconfirmed of [
            {},
            { basis },
            { confirmedRemoval: [kind] },
            { basis, confirmedRemoval: others },
          ]) {
            const no = { status: "declined", ...dietaryEdit, ...unconfirmed };
            await expectUnconfirmed(await put(app, path, EDITOR, no), [kind]);
            expect(stored()).toEqual(before);
          }
          const no = { status: "declined", ...dietaryEdit, basis, confirmedRemoval: [kind] };
          expect((await put(app, path, EDITOR, no)).status).toBe(200);
          const { person, household, replies } = stored();
          expect([person, household]).toEqual([[], []]);
          expect(replies.find((r) => r.guestId === guestByName(db, "Bo"))).toMatchObject(
            NOTHING_LEFT,
          );
        }
      }
    },
  );

  it("names every kind a no would delete, and none that stays: the household's while Cleo may come, or one this save clears", async () => {
    const { db, app, path, stored } = setUp();
    const bo = guestByName(db, "Bo");
    db.insert(rsvpQuestions)
      .values({
        ...db.select().from(rsvpQuestions).where(eq(rsvpQuestions.id, SONG)).get()!,
        id: "rq_speech",
      })
      .run();
    heldFor(db, bo, { dietary: "Halal" });
    heldFor(db, guestByName(db, "Cleo"), { status: "maybe" });
    mealFor(db, bo);
    songFor(db, bo);
    db.insert(rsvpAnswers)
      .values({
        ...db.select().from(rsvpAnswers).where(eq(rsvpAnswers.questionId, SONG)).get()!,
        questionId: "rq_speech",
      })
      .run();
    busFor(db, bo);
    const no = (body: object) => put(app, path, EDITOR, { status: "declined", ...body });
    const personal: Kind[] = ["dietary", "meal", "answers"];
    await expectUnconfirmed(await no({}), personal);

    db.update(rsvps)
      .set({ status: "declined" })
      .where(eq(rsvps.guestId, guestByName(db, "Cleo")))
      .run();
    await expectUnconfirmed(await no({}), [...personal, "household_answers"]);

    const { basis, removedBy } = await opened(app, path);
    expect(removedBy).toEqual({ declined: [...personal, "household_answers"], maybe: [] });
    const clear = (questionId: string) => ({ questionId, clear: true });
    await expectUnconfirmed(await no({ answers: [clear(MEAL), clear(BUS)] }), [
      "dietary",
      "answers",
    ]);
    for (const answers of [[clear(SONG)], [mealAnswer]]) {
      await expectUnconfirmed(await no({ answers }), [...personal, "household_answers"]);
    }
    const cleared = await no({
      basis,
      confirmedRemoval: ["dietary"],
      answers: [MEAL, SONG, "rq_speech", BUS].map(clear),
    });
    expect(cleared.status).toBe(200);
    expect([...stored().person, ...stored().household]).toEqual([]);
  });

  it("a no leaves a record only where it covers an answer still held, and never on a plus-one's", async () => {
    const kept = { dietary: "", dietaryPresets: "", dietaryAttestedByOsnProfileId: null };
    const covers = { ...kept, dietaryConsentVersion: GUEST_RSVP_CONSENT.version };
    for (const dietaryEdit of WRITE_PATHS) {
      for (const [version, left] of [
        [GUEST_RSVP_CONSENT.version, { ...covers, consentSource: "guest" }],
        [OLD_CONSENT.guest, NOTHING_LEFT],
      ] as const) {
        const { db, app, stored } = setUp();
        const [bo, cleo] = [guestByName(db, "Bo"), guestByName(db, "Cleo")];
        const samId = seedPlusOne(db, bo, { firstName: "Sam" });
        heldFor(db, bo, { dietary: "Halal", dietaryConsentVersion: version });
        heldFor(db, cleo);
        heldFor(db, samId, {
          dietaryPresets: "halal",
          dietaryConsentVersion: PLUS_ONE_RSVP_ATTESTATION.version,
          consentSource: "inviter_attested",
        });
        busFor(db, bo);
        for (const [guestId, path] of [
          [bo, rsvpPath(db, "Bo", "reception")],
          [samId, samPath(db, samId)],
        ] as const) {
          const { basis } = await opened(app, path);
          const res = await put(app, path, EDITOR, {
            status: "declined",
            ...dietaryEdit,
            basis,
            confirmedRemoval: ["dietary"],
          });
          expect(res.status).toBe(200);
          expect(stored().replies.find((r) => r.guestId === guestId)).toMatchObject(
            guestId === bo ? left : NOTHING_LEFT,
          );
        }
        expect(stored().household).toHaveLength(1);
      }
    }
  });

  it("takes a no that deletes nothing with no confirmation and no basis", async () => {
    for (const dietaryEdit of WRITE_PATHS) {
      const { db, app, path, stored } = setUp();
      const bo = guestByName(db, "Bo");
      const samId = seedPlusOne(db, bo, { firstName: "Sam" });
      heldFor(db, bo);
      heldFor(db, guestByName(db, "Cleo"));
      busFor(db, bo);
      const no = { status: "declined", ...dietaryEdit };
      expect((await put(app, path, EDITOR, no)).status).toBe(200);
      expect((await put(app, samPath(db, samId), EDITOR, no)).status).toBe(200);
      expect(stored().household).toHaveLength(1);
    }
  });

  it("refuses a plus-one's maybe that would delete the household's answers until it is confirmed, and asks nothing for a member's", async () => {
    for (const dietaryEdit of WRITE_PATHS) {
      const { db, app, path, stored } = setUp();
      const bo = guestByName(db, "Bo");
      const samId = seedPlusOne(db, bo, { firstName: "Sam" });
      heldFor(db, bo);
      mealFor(db, bo);
      heldFor(db, guestByName(db, "Cleo"), { status: "declined" });
      heldFor(db, samId, {
        dietary: "Halal",
        dietaryConsentVersion: PLUS_ONE_RSVP_ATTESTATION.version,
        consentSource: "inviter_attested",
      });
      mealFor(db, samId);
      busFor(db, bo);
      const maybe = { status: "maybe", ...dietaryEdit };
      expect((await put(app, path, EDITOR, { status: "maybe" })).status).toBe(200);
      expect((await opened(app, samPath(db, samId))).removedBy.maybe).toEqual([]);

      db.delete(rsvpAnswers).where(eq(rsvpAnswers.guestId, bo)).run();
      db.update(rsvps).set({ status: "declined" }).where(eq(rsvps.guestId, bo)).run();
      const before = stored();
      await expectUnconfirmed(await put(app, samPath(db, samId), EDITOR, maybe), [
        "household_answers",
      ]);
      expect(stored()).toEqual(before);
      const { basis, removedBy } = await opened(app, samPath(db, samId));
      expect(removedBy).toEqual({
        declined: ["dietary", "meal", "household_answers"],
        maybe: ["household_answers"],
      });
      const agreed = { ...maybe, basis, confirmedRemoval: removedBy.maybe };
      expect((await put(app, samPath(db, samId), EDITOR, agreed)).status).toBe(200);
      expect(stored().household).toEqual([]);
      expect(stored().person.map((a) => a.guestId)).toEqual([samId]);
    }
  });

  it("refuses with 422 answer_invalid a no that carries a dietary need or an answer, ticked or not, storing nothing", async () => {
    const { app, path, stored } = setUp();
    for (const body of [
      { dietary: "Halal" },
      { dietary: "Halal", ...ATTESTED },
      { dietaryPresets: ["halal"], ...ATTESTED },
      { dietaryPresets: ["halal"] },
      { ...ATTESTED, answers: [mealAnswer] },
    ]) {
      const res = await put(app, path, EDITOR, { status: "declined", ...body });
      await expectRefused(res, 422, "answer_invalid");
    }
    nothingWritten(stored());
  });

  const moves: [string, (db: TestDb, bo: string) => void][] = [
    ["a no", (db) => db.update(rsvps).set({ status: "declined" }).run()],
    ["dietary text", (db) => db.update(rsvps).set({ dietary: "No nuts" }).run()],
    ["dietary picks", (db) => db.update(rsvps).set({ dietaryPresets: "nuts" }).run()],
    [
      "a consent record",
      (db) =>
        db.update(rsvps).set({ dietaryConsentVersion: ORGANISER_RSVP_ATTESTATION.version }).run(),
    ],
    [
      "a host's record beside it",
      (db) => db.update(rsvps).set(beside(ORGANISER_RSVP_ATTESTATION.version)).run(),
    ],
    [
      "an answer changed in the same second",
      (db) => db.update(rsvpAnswers).set({ textValue: "Dancing Queen" }).run(),
    ],
    ["an answer taken back", (db) => db.delete(rsvpAnswers).run()],
    ["a meal", (db, bo) => mealFor(db, bo)],
    [
      "the household's answer",
      (db) => db.update(rsvpHouseholdAnswers).set({ boolValue: false }).run(),
    ],
  ];
  const answeredReply = (db: TestDb) => {
    const bo = guestByName(db, "Bo");
    heldFor(db, bo, { dietary: "Halal" });
    songFor(db, bo);
    busFor(db, bo);
    return bo;
  };
  const saves: [string, object][] = [
    ["attending", { status: "attending" }],
    ["attending with a dietary edit", { status: "attending", dietary: "", dietaryPresets: [] }],
    ["maybe", { status: "maybe" }],
    ["a clear", { status: "attending", answers: [{ questionId: SONG, clear: true }] }],
    ["a confirmed no", { status: "declined", confirmedRemoval: ["dietary", "meal", "answers"] }],
  ];

  it.each(moves)(
    "refuses with 409 reply_changed a save made over a reply that has since gained %s, before its answers are checked, and takes it once read again",
    async (_moved, move) => {
      for (const [, save] of saves) {
        const { db, app, path, stored } = setUp();
        const bo = answeredReply(db);
        const { basis } = await opened(app, path);
        expect((await opened(app, path)).basis).toBe(basis);
        move(db, bo);
        const before = stored();
        await expectRefused(await put(app, path, EDITOR, { ...save, basis }), 409, "reply_changed");
        const stale = { questionId: SONG, rev: 0, textValue: "Old" };
        await expectRefused(
          await put(app, path, EDITOR, { status: "attending", basis, answers: [stale] }),
          409,
          "reply_changed",
        );
        expect(stored()).toEqual(before);
        const again = await opened(app, path);
        expect(again.basis).not.toBe(basis);
        expect((await put(app, path, EDITOR, { ...save, basis: again.basis })).status).toBe(200);
      }
    },
  );

  it.each(moves)(
    "refuses with 409 reply_changed, deleting and writing nothing, a save when the reply gains %s between its read and its write",
    async (_moved, move) => {
      for (const [, save] of saves) {
        const { db, app, path, stored } = setUp();
        const bo = answeredReply(db);
        const { basis } = await opened(app, path);
        let moved: ReturnType<typeof stored> | undefined;
        beforeStatement(db, /^(insert|delete|update)/i, () => {
          move(db, bo);
          moved = stored();
        });
        await expectRefused(await put(app, path, EDITOR, { ...save, basis }), 409, "reply_changed");
        expect(moved).toBeDefined();
        expect(stored()).toEqual(moved!);
      }
    },
  );

  const landing: [string, (db: TestDb, bo: string) => void][] = [
    [
      "dietary text",
      (db, bo) => db.update(rsvps).set({ dietary: "Halal" }).where(eq(rsvps.guestId, bo)).run(),
    ],
    [
      "dietary picks",
      (db, bo) =>
        db.update(rsvps).set({ dietaryPresets: "halal" }).where(eq(rsvps.guestId, bo)).run(),
    ],
    ["a meal", (db, bo) => mealFor(db, bo)],
    ["an answer", (db, bo) => songFor(db, bo)],
    ["the household's answer", (db, bo) => busFor(db, bo)],
  ];
  it.each(landing)(
    "refuses with 409 reply_changed, deleting nothing, a no with no basis when the reply gains %s between its read and its write",
    async (_what, land) => {
      for (const dietaryEdit of WRITE_PATHS) {
        const { db, app, path, stored } = setUp();
        const bo = guestByName(db, "Bo");
        heldFor(db, bo);
        heldFor(db, guestByName(db, "Cleo"), { status: "declined" });
        let landed: ReturnType<typeof stored> | undefined;
        beforeStatement(db, /^(insert|delete|update)/i, () => {
          land(db, bo);
          landed = stored();
        });
        const no = { status: "declined", ...dietaryEdit };
        await expectRefused(await put(app, path, EDITOR, no), 409, "reply_changed");
        expect(landed).toBeDefined();
        expect(stored()).toEqual(landed!);
      }
    },
  );

  it("refuses a plus-one's maybe or no with no basis when the household gives an answer it would delete before the write", async () => {
    for (const status of ["maybe", "declined"]) {
      const { db, app, stored } = setUp();
      const bo = guestByName(db, "Bo");
      const samId = seedPlusOne(db, bo, { firstName: "Sam" });
      for (const name of ["Bo", "Cleo"]) heldFor(db, guestByName(db, name), { status: "declined" });
      heldFor(db, samId, { dietaryConsentVersion: null });
      beforeStatement(db, /^(insert|delete|update)/i, () => busFor(db, bo));
      await expectRefused(
        await put(app, samPath(db, samId), EDITOR, { status }),
        409,
        "reply_changed",
      );
      expect(stored().household).toHaveLength(1);
      expect(stored().replies.find((r) => r.guestId === samId)?.status).toBe("attending");
    }
  });

  it("refuses a leaving reply when whether anyone else of the household may come changes before the write, with a basis or without", async () => {
    const cases = [
      { of: "a member's no", plusOne: false, status: "declined" },
      { of: "a plus-one's no", plusOne: true, status: "declined" },
      { of: "a plus-one's maybe", plusOne: true, status: "maybe" },
    ] as const;
    for (const { of, plusOne, status } of cases) {
      for (const [was, becomes, withBasis] of [
        ["maybe", "declined", true],
        ["maybe", "declined", false],
        ["declined", "maybe", true],
      ] as const) {
        const { db, app, path, stored } = setUp();
        const [bo, cleo] = [guestByName(db, "Bo"), guestByName(db, "Cleo")];
        const samId = seedPlusOne(db, bo, { firstName: "Sam" });
        heldFor(db, bo, { status: plusOne ? "declined" : "attending" });
        heldFor(db, cleo, { status: was });
        busFor(db, bo);
        const target = plusOne ? samPath(db, samId) : path;
        const { basis, removedBy } = await opened(app, target);
        expect(removedBy[status]).toEqual(was === "declined" ? ["household_answers"] : []);
        beforeStatement(db, /^(insert|delete|update)/i, () => {
          db.update(rsvps).set({ status: becomes }).where(eq(rsvps.guestId, cleo)).run();
        });
        const res = await put(app, target, EDITOR, {
          status,
          ...(withBasis ? { basis, confirmedRemoval: removedBy[status] } : {}),
        });
        expect([of, was, res.status, await res.json()]).toEqual([
          of,
          was,
          409,
          { error: "reply_changed" },
        ]);
        expect(stored().household).toHaveLength(1);
      }
    }
  });

  it("refuses a plus-one's reply that would delete a household answer changed or given since its read, and no other of theirs for one", async () => {
    for (const held of [true, false]) {
      const { db, app, stored } = setUp();
      const bo = guestByName(db, "Bo");
      const samId = seedPlusOne(db, bo, { firstName: "Sam" });
      for (const name of ["Bo", "Cleo"]) heldFor(db, guestByName(db, name), { status: "declined" });
      heldFor(db, samId, { status: "attending", dietaryConsentVersion: null });
      if (held) busFor(db, bo);
      const path = samPath(db, samId);
      const { basis, removedBy } = await opened(app, path);
      const change = () =>
        held ? db.update(rsvpHouseholdAnswers).set({ boolValue: false }).run() : busFor(db, bo);
      beforeStatement(db, /^(insert|delete|update)/i, change);
      const no = { status: "declined", basis, confirmedRemoval: removedBy.declined };
      await expectRefused(await put(app, path, EDITOR, no), 409, "reply_changed");
      expect(stored().household).toHaveLength(1);

      db.update(rsvpHouseholdAnswers).set({ boolValue: true }).run();
      beforeStatement(db, /^(insert|delete|update)/i, () => {
        db.update(rsvpHouseholdAnswers).set({ boolValue: false }).run();
      });
      expect((await put(app, path, EDITOR, { status: "attending", basis })).status).toBe(200);
    }
  });

  const leavingReplies = [
    { of: "a member's no", plusOne: false, status: "declined" },
    { of: "a plus-one's no", plusOne: true, status: "declined" },
    { of: "a plus-one's maybe", plusOne: true, status: "maybe" },
  ] as const;
  const reply = (db: TestDb, guestId: string, status: "attending" | "declined" | "maybe") =>
    db.update(rsvps).set({ status }).where(eq(rsvps.guestId, guestId)).run();

  it("refuses a leaving reply, deleting nothing, when one household save brings the last other no and an answer before the write, with a basis or without", async () => {
    for (const { of, plusOne, status } of leavingReplies) {
      for (const withBasis of [true, false]) {
        for (const dietaryEdit of WRITE_PATHS) {
          const { db, app, path, stored } = setUp();
          const [bo, cleo] = [guestByName(db, "Bo"), guestByName(db, "Cleo")];
          const samId = seedPlusOne(db, bo, { firstName: "Sam" });
          heldFor(db, samId, { status: "declined", dietaryConsentVersion: null });
          heldFor(db, bo, { status: "maybe" });
          heldFor(db, cleo, { status: "declined" });
          const [target, last] = plusOne ? [samPath(db, samId), bo] : [path, cleo];
          reply(db, cleo, plusOne ? "declined" : "maybe");
          const { basis, removedBy } = await opened(app, target);
          expect(removedBy[status]).toEqual([]);
          let landed: ReturnType<typeof stored> | undefined;
          beforeStatement(db, /^(insert|delete|update)/i, () => {
            reply(db, last, "declined");
            busFor(db, bo);
            landed = stored();
          });
          const save = { status, ...dietaryEdit, ...(withBasis ? { basis } : {}) };
          const res = await put(app, target, EDITOR, save);
          expect([of, withBasis, res.status, await res.json()]).toEqual([
            of,
            withBasis,
            409,
            { error: "reply_changed" },
          ]);
          expect(landed?.household).toHaveLength(1);
          expect(stored()).toEqual(landed!);
        }
      }
    }
  });

  it("takes a plus-one's leaving reply when what another save of the household changed leaves it no answer to delete", async () => {
    const landings: {
      of: string;
      bo: "declined" | "maybe";
      held: boolean;
      land: (db: TestDb, bo: string) => void;
      left: number;
    }[] = [
      {
        of: "an answer while a member may still come",
        bo: "maybe",
        held: false,
        land: (db, bo) => busFor(db, bo),
        left: 1,
      },
      {
        of: "the last no and no answer",
        bo: "maybe",
        held: false,
        land: (db, bo) => reply(db, bo, "declined"),
        left: 0,
      },
      {
        of: "the last no and the one answer cleared",
        bo: "maybe",
        held: true,
        land: (db, bo) => {
          reply(db, bo, "declined");
          db.delete(rsvpHouseholdAnswers).run();
        },
        left: 0,
      },
      {
        of: "a yes and an answer",
        bo: "declined",
        held: false,
        land: (db, bo) => {
          reply(db, bo, "attending");
          busFor(db, bo);
        },
        left: 1,
      },
      {
        of: "the one answer cleared",
        bo: "declined",
        held: true,
        land: (db) => db.delete(rsvpHouseholdAnswers).run(),
        left: 0,
      },
    ];
    for (const { of, bo: boSaid, held, land, left } of landings) {
      for (const status of ["declined", "maybe"] as const) {
        for (const withBasis of held && boSaid === "declined" ? [true] : [true, false]) {
          const { db, app, stored } = setUp();
          const [bo, cleo] = [guestByName(db, "Bo"), guestByName(db, "Cleo")];
          const samId = seedPlusOne(db, bo, { firstName: "Sam" });
          heldFor(db, samId, { dietaryConsentVersion: null });
          heldFor(db, bo, { status: boSaid });
          heldFor(db, cleo, { status: "declined" });
          if (held) busFor(db, bo);
          const target = samPath(db, samId);
          const { basis, removedBy } = await opened(app, target);
          beforeStatement(db, /^(insert|delete|update)/i, () => land(db, bo));
          const save = {
            status,
            ...(withBasis ? { basis, confirmedRemoval: removedBy[status] } : {}),
          };
          const res = await put(app, target, EDITOR, save);
          expect([of, status, withBasis, res.status]).toEqual([of, status, withBasis, 200]);
          expect(stored().household).toHaveLength(left);
        }
      }
    }
  });

  it("lets a change to one member's reply pass when another's save removes nothing of the household's", async () => {
    for (const confirmedRemoval of [[], ["meal"]]) {
      const { db, app, path } = setUp();
      const [bo, cleo] = [guestByName(db, "Bo"), guestByName(db, "Cleo")];
      heldFor(db, bo);
      if (confirmedRemoval.length > 0) mealFor(db, bo);
      heldFor(db, cleo);
      const { basis } = await opened(app, path);
      db.update(rsvps).set({ dietary: "Halal" }).where(eq(rsvps.guestId, cleo)).run();
      beforeStatement(db, /^(insert|delete|update)/i, () => {
        db.update(rsvps).set({ status: "declined" }).where(eq(rsvps.guestId, cleo)).run();
      });
      const no = { status: "declined", basis, confirmedRemoval };
      expect((await put(app, path, EDITOR, no)).status).toBe(200);
    }
  });

  it("names a renamed plus-one before anything else that moved, and takes one with no last name", async () => {
    const { db, app } = setUp();
    const samId = seedPlusOne(db, guestByName(db, "Bo"), { firstName: "Sam" });
    const path = samPath(db, samId);
    const { name, plusOne, basis } = await opened(app, path);
    expect({ name, plusOne }).toEqual({ name: "Sam", plusOne: true });
    const body = {
      status: "attending",
      basis,
      dietaryAttestedName: name,
      dietaryConsent: true,
      dietaryAttestation: ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version,
      answers: [mealAnswer],
    };
    expect((await put(app, path, EDITOR, body)).status).toBe(200);

    const again = await opened(app, path);
    db.update(guests).set({ firstName: "Alex" }).where(eq(guests.id, samId)).run();
    for (const questionsToo of [false, true]) {
      if (questionsToo) db.update(rsvpQuestions).set({ rev: 2 }).run();
      const renamed = { ...body, basis: again.basis, status: "declined" };
      await expectRefused(await put(app, path, EDITOR, renamed), 409, "plus_one_changed");
      const { dietaryAttestedName: _name, ...unnamed } = renamed;
      await expectRefused(await put(app, path, EDITOR, unnamed), 409, "reply_changed");
    }
  });

  it("refuses with 409 plus_one_changed a save with no basis when the plus-one is renamed between its read and its write, by either write path", async () => {
    for (const edit of [{}, { dietary: "" }]) {
      const { db, app, stored } = setUp();
      const samId = seedPlusOne(db, guestByName(db, "Bo"), { firstName: "Sam" });
      beforeStatement(db, /^(insert|delete|update)/i, () => {
        db.update(guests).set({ firstName: "Alex" }).where(eq(guests.id, samId)).run();
      });
      const body = { status: "maybe", dietaryAttestedName: "Sam", ...edit };
      await expectRefused(
        await put(app, samPath(db, samId), EDITOR, body),
        409,
        "plus_one_changed",
      );
      expect(stored().replies).toEqual([]);
    }
  });

  it("saves an attending or a maybe with no basis over whatever is stored, and runs one statement more with one", async () => {
    const { db, app, path, stored } = setUp();
    answeredReply(db);
    const { basis } = await opened(app, path);
    const recorded = recordStatements(db);
    const count = async (body: object) => {
      recorded.length = 0;
      expect((await put(app, path, EDITOR, body)).status).toBe(200);
      return recorded.length;
    };
    const guarded = await count({ status: "attending", basis });
    expect(await count({ status: "attending" })).toBe(guarded - 1);
    db.update(rsvps).set({ status: "declined" }).run();
    for (const body of [{ status: "maybe" }, { status: "attending", dietary: "" }] as const) {
      expect((await put(app, path, EDITOR, body)).status).toBe(200);
      expect(stored().replies.map((r) => r.status)).toEqual([body.status]);
    }
  });

  it("tells nothing of a hidden answer's value, and makes a basis that only this server can make, for this reply alone", async () => {
    const { db, app, path } = setUp();
    const unanswered = await opened(app, path);
    expect((await opened(app, rsvpPath(db, "Bo", "hindu"))).basis).not.toBe(unanswered.basis);

    const bo = guestByName(db, "Bo");
    heldFor(db, bo, { status: "maybe" });
    songFor(db, bo, "Waterloo");
    const { basis: waterloo, ...seen } = await opened(app, path);
    db.update(rsvpAnswers).set({ textValue: "Zadok" }).run();
    const { basis: zadok, ...alsoSeen } = await opened(app, path);
    expect(seen).toEqual(alsoSeen);
    expect(seen).toMatchObject({ answers: [], hidden: ["answers"] });
    expect(JSON.stringify(alsoSeen)).not.toContain("Zadok");
    const elsewhere = createApp(db, { osnTestKey: auth.key, derivedKeySecret: "another-secret" });
    expect(new Set([waterloo, zadok, (await opened(elsewhere, path)).basis]).size).toBe(3);
    expect((await opened(app, path)).basis).toBe(zadok);
  });

  it("reads one reply for the form: the name, the reply, the live questions, the answers the couple may see and what each status would delete", async () => {
    const { db, app, path } = setUp();
    const bo = guestByName(db, "Bo");
    const now = Temporal.Now.instant();
    db.insert(rsvpQuestionOptions)
      .values([
        { id: "rqo_fish", questionId: MEAL, label: "Fish", sortOrder: 2, createdAt: now },
        { id: "rqo_tofu", questionId: MEAL, label: "Tofu", sortOrder: 1, createdAt: now },
        {
          id: "rqo_lamb",
          questionId: MEAL,
          label: "Lamb",
          sortOrder: 3,
          createdAt: now,
          retiredAt: now,
        },
      ])
      .run();
    db.update(rsvpQuestions).set({ sortOrder: 2 }).where(eq(rsvpQuestions.id, MEAL)).run();
    db.update(rsvpQuestions).set({ sortOrder: 1 }).where(eq(rsvpQuestions.id, BUS)).run();
    db.update(rsvpQuestions).set({ retiredAt: now }).where(eq(rsvpQuestions.id, SONG)).run();
    heldFor(db, bo, { dietary: "Halal", dietaryPresets: "halal,other" });
    mealFor(db, bo);
    db.update(rsvpAnswers).set({ optionId: "rqo_lamb" }).run();
    songFor(db, bo);
    busFor(db, bo);

    const res = await get(app, path, OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const eventId = eventBySlug(db, "reception");
    const value = { optionId: null, textValue: null, boolValue: null, optionRetired: false };
    expect(await res.json()).toEqual({
      name: "Bo Sampleton",
      plusOne: false,
      reply: {
        status: "attending",
        dietary: "Halal",
        dietaryPresets: ["halal", "other"],
        consentSource: "guest",
      },
      canAsk: true,
      questions: [
        { id: BUS, eventId, kind: "yes_no", scope: "household", prompt: BUS, rev: 1, options: [] },
        {
          id: MEAL,
          eventId,
          kind: "meal",
          scope: "person",
          prompt: MEAL,
          rev: 1,
          options: [
            { id: BEEF, label: "Beef" },
            { id: "rqo_tofu", label: "Tofu" },
            { id: "rqo_fish", label: "Fish" },
          ],
        },
      ],
      answers: [
        {
          ...value,
          questionId: SONG,
          eventId,
          guestId: bo,
          textValue: "Waterloo",
          asked: false,
          prompt: SONG,
        },
        { ...value, questionId: BUS, eventId, guestId: null, boolValue: true, asked: true },
        {
          ...value,
          questionId: MEAL,
          eventId,
          guestId: bo,
          optionId: "rqo_lamb",
          optionRetired: true,
          retiredLabel: "Lamb",
          asked: true,
        },
      ],
      hidden: [],
      removedBy: { declined: ["dietary", "meal", "answers"], maybe: [] },
      basis: expect.stringMatching(/^[0-9a-f]{64}$/),
    });

    const cleo = await opened(app, rsvpPath(db, "Cleo", "reception"));
    expect(cleo).toMatchObject({ reply: null, removedBy: { declined: [], maybe: [] } });
    expect(cleo.answers.map((a) => a.questionId)).toEqual([BUS]);
  });

  it("refuses the read to anyone who may not record a reply, and for a guest or an event that is not the wedding's to record", async () => {
    const { db, app, path } = setUp();
    const now = Temporal.Now.instant();
    db.insert(families)
      .values([
        {
          id: "fam_host",
          weddingId: BOOTSTRAP_WEDDING_ID,
          publicId: "HOSTPRV-HAZ-HH00",
          familyName: "Host",
          kind: "host",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "fam_other",
          weddingId: "wed_other",
          publicId: "OTHER-FIG-ZZ99",
          familyName: "Other",
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();
    for (const [id, familyId] of [
      ["g_host", "fam_host"],
      ["g_other", "fam_other"],
    ] as const) {
      db.insert(guests)
        .values({ id, familyId, firstName: "Zed", createdAt: now, updatedAt: now })
        .run();
      db.insert(guestEvents)
        .values({ guestId: id, eventId: eventBySlug(db, "reception") })
        .run();
    }
    db.insert(events)
      .values({
        id: "evt_other",
        weddingId: "wed_other",
        slug: "party",
        name: "Party",
        startAt: "",
        endAt: "",
        timezone: "UTC",
      })
      .run();
    db.insert(guestEvents)
      .values({ guestId: guestByName(db, "Bo"), eventId: "evt_other" })
      .run();
    const at = (guestId: string, eventId: string) =>
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/guests/${guestId}/rsvps/${eventId}`;
    const reception = eventBySlug(db, "reception");
    const cases: [string | undefined, string, number, string | undefined][] = [
      [undefined, path, 401, undefined],
      [VIEWER, path, 403, "read_only_role"],
      [STRANGER, path, 403, undefined],
      ["usr_bob", path, 403, undefined],
      [EDITOR, at("g_nobody", reception), 404, "guest_not_found"],
      [EDITOR, at("g_other", reception), 404, "guest_not_found"],
      [EDITOR, at("g_host", reception), 404, "guest_not_found"],
      [EDITOR, at(guestByName(db, "Bo"), "evt_other"), 404, "event_not_found"],
      [EDITOR, at(guestByName(db, "Bo"), "evt_nope"), 404, "event_not_found"],
      [EDITOR, rsvpPath(db, "Ada", "mehendi"), 409, "guest_not_invited_to_event"],
    ];
    for (const [who, target, status, error] of cases) {
      const res = await get(app, target, who);
      const body = (await res.json()) as { error: string; basis?: string };
      expect([target, res.status]).toEqual([target, status]);
      if (error !== undefined) expect(body.error).toBe(error);
      expect(body.basis).toBeUndefined();
    }
  });

  it("opens the read to an editor's live session cookie, and to no dead session or bad token", async () => {
    const { db, app, path } = setUp();
    heldFor(db, guestByName(db, "Bo"), { dietary: "Halal" });
    const cookie = (token: string) => ({ cookie: `cire_org_session=${token}` });
    const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
    const live = await seedOrganiserSession(db, EDITOR);
    const refused: [string, Record<string, string>][] = [
      ["a session nobody has", cookie("no-such-session")],
      ["a session under another secret", cookie(live.slice(0, -4) + "AAAA")],
      ["a malformed token", bearer("not.a.token")],
      ["an expired token", bearer(await auth.sign(EDITOR, { expiresIn: "-120s" }))],
      ["another issuer's token", bearer(await auth.sign(EDITOR, { issuer: "https://a.test" }))],
    ];
    for (const [what, headers] of refused) {
      const res = await appRequest(app, path, { headers });
      expect([what, res.status]).toEqual([what, 401]);
      expect(await res.text()).not.toContain("Halal");
    }
    const res = await appRequest(app, path, { headers: cookie(live) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ reply: { dietary: "Halal" } });
  });

  it("leaves a declined reply's dietary needs out of the read, and still names them among what a no deletes", async () => {
    const { db, app, path } = setUp();
    heldFor(db, guestByName(db, "Bo"), { dietary: "Halal", dietaryPresets: "halal,other" });
    for (const [status, dietary, dietaryPresets] of [
      ["declined", "", []],
      ["maybe", "Halal", ["halal", "other"]],
    ] as const) {
      db.update(rsvps).set({ status }).run();
      const seen = await opened(app, path);
      expect(seen.reply).toMatchObject({ status, dietary, dietaryPresets: [...dietaryPresets] });
      expect(seen.removedBy.declined).toEqual(["dietary"]);
    }
  });

  it("shows no answer behind a maybe, a record that does not cover it, a withdrawn invite, another household or another event, and says which kinds are kept", async () => {
    const { db, app, path } = setUp();
    const [ada, bo, cleo] = [
      guestByName(db, "Ada"),
      guestByName(db, "Bo"),
      guestByName(db, "Cleo"),
    ];
    heldFor(db, ada);
    mealFor(db, ada);
    busFor(db, ada);
    heldFor(db, cleo);
    mealFor(db, cleo);
    const hindu = eventBySlug(db, "hindu");
    heldFor(db, bo, { id: "rsvp_bo_hindu", eventId: hindu });
    db.insert(rsvpAnswers)
      .values({
        questionId: HENNA,
        eventId: hindu,
        guestId: bo,
        textValue: "Left hand",
        answeredBy: "guest",
        updatedAt: Temporal.Now.instant(),
      })
      .run();
    expect(await opened(app, path)).toMatchObject({ reply: null, answers: [], hidden: [] });

    heldFor(db, bo, { status: "maybe" });
    mealFor(db, bo);
    songFor(db, bo);
    const behindMaybe = await opened(app, path);
    expect(behindMaybe).toMatchObject({ answers: [], hidden: ["meal", "answers"] });

    db.update(rsvps)
      .set({ status: "attending", dietaryConsentVersion: OLD_CONSENT.guest })
      .where(eq(rsvps.guestId, bo))
      .run();
    expect(await opened(app, path)).toMatchObject({ answers: [], hidden: ["meal", "answers"] });

    busFor(db, bo);
    db.update(rsvps).set({ status: "maybe" }).run();
    expect((await opened(app, path)).hidden).toEqual(["meal", "answers", "household_answers"]);
    db.update(rsvps).set({ status: "attending" }).where(eq(rsvps.guestId, cleo)).run();
    const household = await opened(app, path);
    expect(household.answers.map((a) => a.questionId)).toEqual([BUS]);
    expect(household.hidden).toEqual(["meal", "answers"]);

    db.update(rsvps).set({ dietaryConsentVersion: GUEST_RSVP_CONSENT.version }).run();
    db.update(rsvps).set({ status: "attending" }).where(eq(rsvps.guestId, bo)).run();
    expect((await opened(app, path)).hidden).toEqual([]);
    db.update(families).set({ deactivatedAt: Temporal.Now.instant() }).run();
    expect(await opened(app, path)).toMatchObject({
      answers: [],
      hidden: ["meal", "answers", "household_answers"],
    });
  });

  it("offers no question below gold, and still shows the answers on file with their wording", async () => {
    const { db, app, path } = setUp();
    const bo = guestByName(db, "Bo");
    heldFor(db, bo);
    mealFor(db, bo);
    setTier(db, BOOTSTRAP_WEDDING_ID, "ivory");
    const { canAsk, questions, answers } = await opened(app, path);
    expect({ canAsk, questions }).toEqual({ canAsk: false, questions: [] });
    expect(answers).toEqual([
      expect.objectContaining({
        questionId: MEAL,
        optionId: BEEF,
        asked: false,
        prompt: MEAL,
        retiredLabel: "Beef",
        optionRetired: false,
      }),
    ]);

    const gold = setUp();
    gold.db.delete(rsvpQuestions).run();
    expect(await opened(gold.app, gold.path)).toMatchObject({ canAsk: true, questions: [] });
  });

  it("reads behind a limit of its own, 60 a minute, apart from the save's", async () => {
    const one = createRateLimiter({ maxRequests: 1, windowMs: 60_000 });
    const { db, app } = buildApp(one, { organiserRsvpReadLimiter: undefined });
    const path = rsvpPath(db);
    for (let read = 0; read < 60; read++) {
      expect((await get(app, path, OWNER)).status).toBe(200);
    }
    expect((await get(app, path, OWNER)).status).toBe(429);
    expect((await put(app, path, OWNER, OK_BODY)).status).toBe(200);
    expect((await put(app, path, OWNER, OK_BODY)).status).toBe(429);
    expect((await get(app, path, EDITOR)).status).toBe(200);
  });

  it("with no secret to make a basis, answers the read 503, refuses a save that names one and never waves a removal through", async () => {
    const { db, app } = buildApp(undefined, { derivedKeySecret: null });
    const path = rsvpPath(db, "Bo", "reception");
    heldFor(db, guestByName(db, "Bo"), { dietary: "Halal" });
    const read = await get(app, path, EDITOR);
    expect([read.status, await read.json()]).toEqual([503, { error: "unavailable" }]);
    const basis = "0".repeat(64);
    const no = { status: "declined", confirmedRemoval: ["dietary"] };
    await expectRefused(await put(app, path, EDITOR, { ...no, basis }), 409, "reply_changed");
    await expectUnconfirmed(await put(app, path, EDITOR, no), ["dietary"]);
    expect((await put(app, path, EDITOR, OK_BODY)).status).toBe(200);
    expect(db.select().from(rsvps).get()?.dietary).toBe("Halal");
  });

  it("writes no name, answer, dietary need or prompt to the log when it refuses or fails", async () => {
    const { db, app, path } = setUp();
    const bo = answeredReply(db);
    const { basis } = await opened(app, path);
    const logs = await captureLogs(async () => {
      await put(app, path, EDITOR, { status: "declined" });
      songFor(db, guestByName(db, "Cleo"), "Zadok");
      db.update(rsvpAnswers).set({ textValue: "Zadok" }).where(eq(rsvpAnswers.guestId, bo)).run();
      await put(app, path, EDITOR, { status: "attending", basis });
      failStatements(db, (text) => /"rsvps"|basis_/.test(text));
      await expectRefused(await get(app, path, EDITOR), 500, "Internal error");
      await expectRefused(
        await put(app, path, EDITOR, { status: "attending" }),
        500,
        "Internal error",
      );
    });
    expect(logs.split("\n").map((line) => line.replace(/^\[.*?\] (\w+) \(#\d+\)/, "$1"))).toEqual([
      "INFO: organiser rsvp: a removal was not confirmed",
      "WARN: organiser rsvp: the reply changed since it was read",
      "ERROR: organiser rsvp request failed",
      JSON.stringify({ weddingId: BOOTSTRAP_WEDDING_ID, operation: "read" }),
      "ERROR: organiser rsvp request failed",
      JSON.stringify({ weddingId: BOOTSTRAP_WEDDING_ID, operation: "record" }),
    ]);
    for (const told of ["Sampleton", "Halal", "Waterloo", "Zadok", SONG, basis]) {
      expect(logs).not.toContain(told);
    }
  });
});
