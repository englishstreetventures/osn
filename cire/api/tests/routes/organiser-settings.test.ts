import { beforeAll, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, registrySettings, weddingHosts, weddings } from "@cire/db";
import type { HubNamespace } from "@shared/realtime/server";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CHECKLIST_TEMPLATES } from "../../src/lib/checklist-templates";
import {
  appRequest,
  beforeStatement,
  failStatements,
  recordStatements,
  setTier,
} from "../test-helpers";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const CO_HOST = "usr_cohost";
const VIEWER = "usr_viewer";
const STRANGER = "usr_stranger";
const OTHER_EVENT_ID = "evt_other";

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function buildApp() {
  const db = createDb(":memory:");
  seedDb(db);
  const now = Temporal.Now.instant();
  db.insert(weddingHosts)
    .values({
      id: "whost_1",
      weddingId: BOOTSTRAP_WEDDING_ID,
      osnProfileId: CO_HOST,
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
  db.insert(events)
    .values({
      id: OTHER_EVENT_ID,
      weddingId: "wed_other",
      slug: "other-party",
      name: "Other Party",
      description: "",
      startAt: "2099-01-01T16:00:00+10:00",
      endAt: "2099-01-01T22:00:00+10:00",
      timezone: "Australia/Sydney",
      sortOrder: 0,
    })
    .run();
  const app = createApp(db, { osnTestKey: auth.key });
  return { db, app };
}

type App = ReturnType<typeof buildApp>["app"];

async function req(
  app: App,
  method: string,
  path: string,
  profileId?: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (profileId) headers.Authorization = `Bearer ${await auth.sign(profileId)}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return appRequest(app, path, {
    method,
    headers,
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}

const SETTINGS_PATH = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/settings`;

function storedDate(db: TestDb): string | null {
  return db.$client
    .query<{ wedding_date: string | null }, [string]>(
      "SELECT wedding_date FROM weddings WHERE id = ?",
    )
    .get(BOOTSTRAP_WEDDING_ID)!.wedding_date;
}

function firstEventId(db: TestDb): string {
  const row = db
    .select({ id: events.id })
    .from(events)
    .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
    .get();
  if (!row) throw new Error("no seeded event");
  return row.id;
}

describe("GET /api/organiser/weddings/:weddingId/settings", () => {
  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    expect((await req(app, "GET", SETTINGS_PATH)).status).toBe(401);
  });

  it("returns 403 for a non-member", async () => {
    const { app } = buildApp();
    expect((await req(app, "GET", SETTINGS_PATH, STRANGER)).status).toBe(403);
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await req(app, "GET", "/api/organiser/weddings/wed_missing/settings", OWNER);
    expect(res.status).toBe(404);
  });

  it("returns the profile with defaults for the owner", async () => {
    const { app } = buildApp();
    const res = await req(app, "GET", SETTINGS_PATH, OWNER);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { wedding: Record<string, unknown> };
    expect(body.wedding).toEqual({
      id: BOOTSTRAP_WEDDING_ID,
      slug: "cire-wedding",
      displayName: "Cire Wedding",
      country: null,
      weddingMonth: null,
      guestCountEstimate: null,
      currency: "AUD",
      budgetTotalMinor: null,
      rsvpDeadline: null,
      rsvpDeadlineTimezone: null,
      codeStyle: "secure",
    });
  });

  it("admits a VIEWER co-host on the settings read (member-level)", async () => {
    const { app } = buildApp();
    const res = await req(app, "GET", SETTINGS_PATH, VIEWER);
    expect(res.status).toBe(200);
  });
});

describe("PUT /api/organiser/weddings/:weddingId/settings", () => {
  it("returns 401 without a token", async () => {
    const { app } = buildApp();
    expect((await req(app, "PUT", SETTINGS_PATH, undefined, {})).status).toBe(401);
  });

  it("returns 403 for a co-host writing an owner-only field", async () => {
    const { app, db } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, { displayName: "Renamed" });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; fields: string[] };
    expect(body.error).toBe("owner_only_fields");
    expect(body.fields).toEqual(["displayName"]);
    expect(getWedding(db).displayName).toBe("Cire Wedding");
  });

  it("names every owner-only field a co-host reached for", async () => {
    const { app, db } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, {
      displayName: "Renamed",
      guestCountEstimate: 40,
      rsvpDeadline: "2099-02-20",
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { fields: string[] };
    expect(body.fields.toSorted()).toEqual(["displayName", "guestCountEstimate"]);
    expect(getWedding(db).rsvpDeadline).toBeNull();
  });

  it("refuses a co-host CLEARING an owner-only field", async () => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, { weddingMonth: "2099-03" });
    const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, { weddingMonth: null });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { fields: string[] }).fields).toEqual(["weddingMonth"]);
    expect(getWedding(db).weddingMonth).toBe("2099-03");
  });

  it("refuses a co-host writing the month", async () => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, { weddingMonth: "2099-03" });
    const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, { weddingMonth: "2099-04" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "owner_only_fields", fields: ["weddingMonth"] });
    expect(getWedding(db).weddingMonth).toBe("2099-03");
  });

  it("lets an EDITOR co-host set the RSVP deadline", async () => {
    const { app, db } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, {
      rsvpDeadline: "2099-02-20",
      rsvpDeadlineTimezone: "Australia/Sydney",
    });
    expect(res.status).toBe(200);
    const row = getWedding(db);
    expect(row.rsvpDeadline).toBe("2099-02-20");
    expect(row.rsvpDeadlineTimezone).toBe("Australia/Sydney");
  });

  it("answers the month another owner saves while a deadline is on its way in", async () => {
    const { app, db } = buildApp();
    db.update(weddings)
      .set({ weddingMonth: "2099-06" })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    beforeStatement(db, /^update "weddings"/, () => {
      db.update(weddings)
        .set({ weddingMonth: "2099-09", displayName: "Renamed meanwhile" })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        .run();
    });
    const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, { rsvpDeadline: "2099-02-20" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      wedding: {
        displayName: "Renamed meanwhile",
        weddingMonth: "2099-09",
        rsvpDeadline: "2099-02-20",
      },
    });
    expect(getWedding(db)).toMatchObject({ weddingMonth: "2099-09", rsvpDeadline: "2099-02-20" });
  });

  it("lets an EDITOR co-host clear the deadline (zone goes with it)", async () => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, {
      rsvpDeadline: "2099-02-20",
      rsvpDeadlineTimezone: "Australia/Sydney",
    });
    const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, {
      rsvpDeadline: null,
      rsvpDeadlineTimezone: null,
    });
    expect(res.status).toBe(200);
    const row = getWedding(db);
    expect(row.rsvpDeadline).toBeNull();
    expect(row.rsvpDeadlineTimezone).toBeNull();
  });

  it("writes only the columns the patch names, so a co-host can't clobber owner fields", async () => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, { displayName: "Aisha & Ben" });

    await req(app, "PUT", SETTINGS_PATH, OWNER, { displayName: "Aisha & Benjamin" });
    const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, {
      rsvpDeadline: "2099-02-20",
      rsvpDeadlineTimezone: "Australia/Sydney",
    });
    expect(res.status).toBe(200);

    const row = getWedding(db);
    expect(row.rsvpDeadline).toBe("2099-02-20");
    expect(row.displayName).toBe("Aisha & Benjamin");
  });

  describe("a deadline may not be set in the past", () => {
    it("400s a backdated deadline from the owner", async () => {
      const { app, db } = buildApp();
      const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
        rsvpDeadline: "1970-01-01",
        rsvpDeadlineTimezone: "Australia/Sydney",
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("rsvp_deadline_in_past");
      expect(getWedding(db).rsvpDeadline).toBeNull();
    });

    it("400s a backdated deadline from a co-host", async () => {
      const { app } = buildApp();
      const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, { rsvpDeadline: "1970-01-01" });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("rsvp_deadline_in_past");
    });

    it("accepts TODAY — the deadline closes at the END of its day", async () => {
      const { app, db } = buildApp();
      const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Australia/Sydney",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(Temporal.Now.instant().epochMilliseconds);
      const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
        rsvpDeadline: today,
        rsvpDeadlineTimezone: "Australia/Sydney",
      });
      expect(res.status).toBe(200);
      expect(getWedding(db).rsvpDeadline).toBe(today);
    });

    it("400s a new zone alone when the day there is already over", async () => {
      const { app, db } = buildApp();
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Pago_Pago" }).format(
        Temporal.Now.instant().epochMilliseconds,
      );
      db.update(weddings)
        .set({ rsvpDeadline: today, rsvpDeadlineTimezone: "Pacific/Pago_Pago" })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        .run();
      const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
        rsvpDeadlineTimezone: "Pacific/Kiritimati",
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("rsvp_deadline_in_past");
      expect(getWedding(db).rsvpDeadlineTimezone).toBe("Pacific/Pago_Pago");
    });

    it("leaves an already-past deadline alone when the patch doesn't name it", async () => {
      const { app, db } = buildApp();
      db.update(weddings)
        .set({ rsvpDeadline: "1999-01-01", rsvpDeadlineTimezone: "Australia/Sydney" })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        .run();
      const res = await req(app, "PUT", SETTINGS_PATH, OWNER, { guestCountEstimate: 80 });
      expect(res.status).toBe(200);
      expect(getWedding(db).rsvpDeadline).toBe("1999-01-01");
    });

    it("lets a save re-send an unchanged lapsed deadline", async () => {
      const { app, db } = buildApp();
      db.update(weddings)
        .set({ rsvpDeadline: "1999-01-01", rsvpDeadlineTimezone: "Australia/Sydney" })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        .run();
      const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
        displayName: "Aisha & Ben",
        rsvpDeadline: "1999-01-01",
        rsvpDeadlineTimezone: "Australia/Sydney",
      });
      expect(res.status).toBe(200);
      expect(getWedding(db).displayName).toBe("Aisha & Ben");
    });

    it("still lets a lapsed deadline be CLEARED", async () => {
      const { app, db } = buildApp();
      db.update(weddings)
        .set({ rsvpDeadline: "1999-01-01", rsvpDeadlineTimezone: "Australia/Sydney" })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        .run();
      const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, { rsvpDeadline: null });
      expect(res.status).toBe(200);
      const row = getWedding(db);
      expect(row.rsvpDeadline).toBeNull();
      expect(row.rsvpDeadlineTimezone).toBeNull();
    });
  });

  it("records who made the write", async () => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, { guestCountEstimate: 80 });
    expect(getWedding(db).updatedByOsnProfileId).toBe(OWNER);

    await req(app, "PUT", SETTINGS_PATH, CO_HOST, { rsvpDeadline: "2099-02-20" });
    expect(getWedding(db).updatedByOsnProfileId).toBe(CO_HOST);
  });

  it("400s a co-host's malformed deadline before the privilege check", async () => {
    const { app } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, CO_HOST, { rsvpDeadline: "2099-02-31" });
    expect(res.status).toBe(400);
  });

  it("returns 403 read_only_role for a VIEWER co-host", async () => {
    const { app } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, VIEWER, { rsvpDeadline: "2099-02-20" });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("read_only_role");
  });

  it("returns 403 for a non-member", async () => {
    const { app } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, STRANGER, { rsvpDeadline: "2099-02-20" });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("forbidden");
  });

  it("returns 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const res = await req(app, "PUT", "/api/organiser/weddings/wed_missing/settings", OWNER, {});
    expect(res.status).toBe(404);
  });

  it("saves a full profile and persists it", async () => {
    const { app, db } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      displayName: "  Aisha & Ben  ",
      weddingMonth: "2099-03",
      guestCountEstimate: 120,
      currency: "AUD",
      budgetTotalMinor: 4_500_000,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { wedding: { displayName: string; weddingMonth: string } };
    expect(body.wedding.displayName).toBe("Aisha & Ben");
    expect(body.wedding.weddingMonth).toBe("2099-03");

    const row = getWedding(db);
    expect(row.weddingMonth).toBe("2099-03");
    expect(row.guestCountEstimate).toBe(120);
    expect(row.budgetTotalMinor).toBe(4_500_000);
  });

  it("patches only the provided fields", async () => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, { weddingMonth: "2099-03" });
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, { guestCountEstimate: 80 });
    expect(res.status).toBe(200);
    const row = getWedding(db);
    expect(row.weddingMonth).toBe("2099-03");
    expect(row.guestCountEstimate).toBe(80);
    expect(row.displayName).toBe("Cire Wedding");
  });

  it("clears a nullable field with an explicit null", async () => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, { weddingMonth: "2099-03" });
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, { weddingMonth: null });
    expect(res.status).toBe(200);
    expect(getWedding(db).weddingMonth).toBeNull();
  });

  it.each([
    ["a month", "2099-10"],
    ["no month", null],
  ])("takes a save that still sends the date, with %s", async (_sent, month) => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, { weddingMonth: "2099-03" });
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      weddingMonth: month,
      weddingDate: "2099-09-14",
    });
    expect(res.status).toBe(200);
    const { wedding } = (await res.json()) as { wedding: Record<string, unknown> };
    expect(wedding.weddingMonth).toBe(month);
    expect(wedding).not.toHaveProperty("weddingDate");
    expect(getWedding(db).weddingMonth).toBe(month);
    expect(storedDate(db)).toBe(month === null ? null : `${month}-01`);
  });

  it.each([
    ["a date", "2099-09-14"],
    ["a null date", null],
    ["a date that is no day", "20-03-2027"],
  ])("keeps the month when the body holds only %s", async (_sent, weddingDate) => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, { weddingMonth: "2099-03" });
    for (const profile of [OWNER, CO_HOST]) {
      const res = await req(app, "PUT", SETTINGS_PATH, profile, { weddingDate });
      expect(res.status).toBe(200);
      expect(getWedding(db).weddingMonth).toBe("2099-03");
      expect(storedDate(db)).toBe("2099-03-01");
    }
  });

  it("never writes the slug — a slug in the body is ignored", async () => {
    const { app, db } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      slug: "squatted-slug",
      displayName: "Renamed",
    });
    expect(res.status).toBe(200);
    const row = getWedding(db);
    expect(row.slug).toBe("cire-wedding");
    expect(row.displayName).toBe("Renamed");
  });

  it("400s malformed JSON, bad shapes, and impossible months and dates", async () => {
    const { app } = buildApp();
    const rawRes = await appRequest(app, SETTINGS_PATH, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${await auth.sign(OWNER)}`,
        "Content-Type": "application/json",
      },
      body: "{not json",
    });
    expect(rawRes.status).toBe(400);

    for (const bad of [
      { weddingMonth: "2099-13" },
      { weddingMonth: "2099-00" },
      { weddingMonth: "2099-6" },
      { weddingMonth: "2099-06-01" },
      { weddingMonth: "12027-06" },
      { currency: "dollars" },
      { guestCountEstimate: 2.5 },
      { budgetTotalMinor: -1 },
      { displayName: "   " },
      { rsvpDeadline: "01/09/2027" },
      { rsvpDeadline: "2099-02-31" },
      { rsvpDeadlineTimezone: "Mars/Olympus_Mons" },
      { rsvpDeadlineTimezone: "GMT+11" },
      { rsvpDeadlineTimezone: "+05:30" },
      { rsvpDeadlineTimezone: "-14:00" },
    ]) {
      const res = await req(app, "PUT", SETTINGS_PATH, OWNER, bad);
      expect(res.status).toBe(400);
    }
  });

  it("clearing the deadline date also clears its zone", async () => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, {
      rsvpDeadline: "2099-02-20",
      rsvpDeadlineTimezone: "Australia/Sydney",
    });
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, { rsvpDeadline: null });
    expect(res.status).toBe(200);

    const row = getWedding(db);
    expect(row.rsvpDeadline).toBeNull();
    expect(row.rsvpDeadlineTimezone).toBeNull();
    const body = (await res.json()) as { wedding: Record<string, unknown> };
    expect(body.wedding.rsvpDeadlineTimezone).toBeNull();
  });

  it("canonicalises the stored zone rather than storing it verbatim", async () => {
    const { app, db } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      rsvpDeadline: "2099-02-20",
      rsvpDeadlineTimezone: "AUSTRALIA/sydney",
    });
    expect(res.status).toBe(200);

    expect(getWedding(db).rsvpDeadlineTimezone).toBe("Australia/Sydney");
    const body = (await res.json()) as { wedding: { rsvpDeadlineTimezone: string } };
    expect(body.wedding.rsvpDeadlineTimezone).toBe("Australia/Sydney");
  });

  it("refuses to store a zone against a wedding with no deadline date", async () => {
    const { app, db } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      rsvpDeadlineTimezone: "Australia/Sydney",
    });
    expect(res.status).toBe(200);

    const row = getWedding(db);
    expect(row.rsvpDeadline).toBeNull();
    expect(row.rsvpDeadlineTimezone).toBeNull();
  });

  it("accepts a deadline with no zone (read back as UTC)", async () => {
    const { app, db } = buildApp();
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, { rsvpDeadline: "2099-02-20" });
    expect(res.status).toBe(200);
    const row = getWedding(db);
    expect(row.rsvpDeadline).toBe("2099-02-20");
    expect(row.rsvpDeadlineTimezone).toBeNull();
  });

  it("leaves the deadline alone when the patch omits it", async () => {
    const { app, db } = buildApp();
    await req(app, "PUT", SETTINGS_PATH, OWNER, {
      rsvpDeadline: "2099-02-20",
      rsvpDeadlineTimezone: "Australia/Sydney",
    });
    await req(app, "PUT", SETTINGS_PATH, OWNER, { guestCountEstimate: 80 });
    const row = getWedding(db);
    expect(row.rsvpDeadline).toBe("2099-02-20");
    expect(row.rsvpDeadlineTimezone).toBe("Australia/Sydney");
  });
});

describe("a save naming one half of the deadline while another save moves it", () => {
  const SYDNEY = { rsvpDeadline: "2027-02-20", rsvpDeadlineTimezone: "Australia/Sydney" };

  function movedMeanwhile(
    db: TestDb,
    to: { rsvpDeadline: string | null; rsvpDeadlineTimezone: string | null },
  ) {
    db.update(weddings).set(SYDNEY).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
    beforeStatement(db, /^update "weddings"/i, () => {
      db.update(weddings).set(to).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
    });
  }

  const pairOf = (db: TestDb) => {
    const { rsvpDeadline, rsvpDeadlineTimezone } = getWedding(db);
    return { rsvpDeadline, rsvpDeadlineTimezone };
  };

  it("stores no zone once the date is cleared", async () => {
    const { app, db } = buildApp();
    movedMeanwhile(db, { rsvpDeadline: null, rsvpDeadlineTimezone: null });
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      rsvpDeadlineTimezone: "Europe/London",
    });
    expect(res.status).toBe(200);
    expect(pairOf(db)).toEqual({ rsvpDeadline: null, rsvpDeadlineTimezone: null });
  });

  it("sets the zone against the date the other save stored", async () => {
    const { app, db } = buildApp();
    movedMeanwhile(db, { rsvpDeadline: "2027-03-01", rsvpDeadlineTimezone: "Asia/Kolkata" });
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      rsvpDeadlineTimezone: "Europe/London",
    });
    expect(res.status).toBe(200);
    expect(pairOf(db)).toEqual({
      rsvpDeadline: "2027-03-01",
      rsvpDeadlineTimezone: "Europe/London",
    });
  });

  it("holds a date to the zone the other save stored, and refuses one past there", async () => {
    const { app, db } = buildApp();
    const day = (zone: string) => Temporal.Now.zonedDateTimeISO(zone).toPlainDate();
    const west = day("Etc/GMT+12");
    expect(Temporal.PlainDate.compare(west, day("Pacific/Kiritimati"))).toBe(-1);
    db.update(weddings)
      .set({ rsvpDeadline: "2099-01-01", rsvpDeadlineTimezone: "Etc/GMT+12" })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    const now = { rsvpDeadline: "2099-01-01", rsvpDeadlineTimezone: "Pacific/Kiritimati" };
    beforeStatement(db, /^update "weddings"/i, () => {
      db.update(weddings).set(now).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
    });

    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, { rsvpDeadline: west.toString() });

    expect(res.status).toBe(400);
    expect(pairOf(db)).toEqual(now);
  });

  it.each([
    [
      "date",
      { rsvpDeadline: "2027-03-01", rsvpDeadlineTimezone: "Australia/Sydney" },
      { rsvpDeadlineTimezone: "Europe/London" },
      { rsvpDeadline: "2027-03-01", rsvpDeadlineTimezone: "Europe/London" },
    ],
    [
      "zone",
      { rsvpDeadline: "2027-02-20", rsvpDeadlineTimezone: "Asia/Kolkata" },
      { rsvpDeadline: "2027-04-01" },
      { rsvpDeadline: "2027-04-01", rsvpDeadlineTimezone: "Asia/Kolkata" },
    ],
  ])("stores a currency sent with it, though the %s moved", async (_half, to, sent, stored) => {
    const { app, db } = buildApp();
    movedMeanwhile(db, to);
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, { ...sent, currency: "USD" });
    expect(res.status).toBe(200);
    expect(pairOf(db)).toEqual(stored);
    expect(getWedding(db).currency).toBe("USD");
  });

  it("gives up without writing when the deadline moves again under the second try", async () => {
    const { app, db } = buildApp();
    db.update(weddings).set(SYDNEY).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
    const moves = ["2027-03-01", "2027-04-01"];
    const client = db.$client;
    const query = client.query.bind(client);
    Object.defineProperty(client, "query", {
      configurable: true,
      value: (text: string) => {
        if (/^update "weddings"/i.test(text)) {
          client
            .prepare("update weddings set rsvp_deadline = ? where id = ?")
            .run(moves.shift() ?? null, BOOTSTRAP_WEDDING_ID);
        }
        return query(text);
      },
    });

    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      rsvpDeadlineTimezone: "Europe/London",
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "rsvp_deadline_moved" });
    expect(moves).toEqual([]);
    expect(pairOf(db)).toEqual({ ...SYDNEY, rsvpDeadline: "2027-04-01" });
  });

  it("writes when the deadline has moved away and back again", async () => {
    const { app, db } = buildApp();
    const store = (pair: typeof SYDNEY) =>
      db.update(weddings).set(pair).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
    store(SYDNEY);
    beforeStatement(db, /^update "weddings"/i, () => {
      store({ rsvpDeadline: "2027-03-01", rsvpDeadlineTimezone: "Asia/Kolkata" });
      beforeStatement(db, /^select .* from "weddings"/i, () => store(SYDNEY));
    });
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      rsvpDeadlineTimezone: "Europe/London",
    });
    expect(res.status).toBe(200);
    expect(pairOf(db)).toEqual({ ...SYDNEY, rsvpDeadlineTimezone: "Europe/London" });
  });
});

describe("the wedding's currency while money gifts are on", () => {
  function cashGiftsOn(db: TestDb, settles: string | null) {
    const now = Temporal.Now.instant();
    db.insert(registrySettings)
      .values({
        weddingId: BOOTSTRAP_WEDDING_ID,
        published: true,
        cashGiftsEnabled: true,
        stripeAccountId: "acct_couple",
        stripeConnectedByOsnProfileId: OWNER,
        stripeChargesEnabled: true,
        stripeDefaultCurrency: settles,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  it("answers 409 currency_locked_by_cash_gifts and leaves the currency alone", async () => {
    const { app, db } = buildApp();
    cashGiftsOn(db, "AUD");
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, { currency: "USD" });
    expect(res.status).toBe(409);
    expect((await res.json()) as unknown).toEqual({ error: "currency_locked_by_cash_gifts" });
    expect(getWedding(db).currency).toBe("AUD");
  });

  it("names the currency as the reason when half a deadline comes with it and nothing moved", async () => {
    const { app, db } = buildApp();
    cashGiftsOn(db, "AUD");
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      currency: "USD",
      rsvpDeadline: "2099-02-20",
    });
    expect(res.status).toBe(409);
    expect((await res.json()) as unknown).toEqual({ error: "currency_locked_by_cash_gifts" });
    const { currency, rsvpDeadline } = getWedding(db);
    expect({ currency, rsvpDeadline }).toEqual({ currency: "AUD", rsvpDeadline: null });
  });

  it("refuses the same through an organiser session cookie, and 401s a dead one", async () => {
    const { app, db } = buildApp();
    cashGiftsOn(db, "AUD");
    const token = await seedOrganiserSession(db, OWNER);
    const put = (cookie: string) =>
      appRequest(app, SETTINGS_PATH, {
        method: "PUT",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ currency: "USD" }),
      });

    const live = await put(`cire_org_session=${token}`);
    expect(live.status).toBe(409);
    expect((await live.json()) as unknown).toEqual({ error: "currency_locked_by_cash_gifts" });
    expect((await put("cire_org_session=not-a-live-session-token")).status).toBe(401);
    expect(getWedding(db).currency).toBe("AUD");
  });

  it("still saves the rest of a whole-profile form that re-sends the same currency", async () => {
    const { app, db } = buildApp();
    cashGiftsOn(db, "AUD");
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      displayName: "Renamed",
      currency: "AUD",
    });
    expect(res.status).toBe(200);
    expect(getWedding(db).displayName).toBe("Renamed");
  });

  it("refuses a form re-sending the currency it read once another owner has moved it", async () => {
    const { app, db } = buildApp();
    beforeStatement(db, /^update "weddings"/i, () => {
      db.update(weddings)
        .set({ currency: "USD" })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        .run();
      cashGiftsOn(db, "USD");
    });

    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, {
      displayName: "Renamed",
      currency: "AUD",
    });

    expect(res.status).toBe(409);
    expect((await res.json()) as unknown).toEqual({ error: "currency_locked_by_cash_gifts" });
    const row = getWedding(db);
    expect([row.currency, row.displayName]).toEqual(["USD", "Cire Wedding"]);
  });

  it("answers 404, not a lock, when the wedding is gone by the write", async () => {
    const { app, db } = buildApp();
    beforeStatement(db, /^update "weddings"/i, () => {
      db.delete(weddings).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).run();
    });
    const res = await req(app, "PUT", SETTINGS_PATH, OWNER, { currency: "USD" });
    expect(res.status).toBe(404);
  });
});

describe("event location config is not accepted", () => {
  const EVENTS_PATH = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/events`;
  const POINT = { locationLat: -33.8688, locationLng: 151.2093, pricingRegion: "au-nsw" };

  it("404s the removed per-event location write route", async () => {
    const { app, db } = buildApp();
    const res = await req(app, "PUT", `${EVENTS_PATH}/${firstEventId(db)}/location`, OWNER, POINT);
    expect(res.status).toBe(404);
  });

  it("404s the removed settings/geocode route", async () => {
    const { app } = buildApp();
    const res = await req(app, "POST", `${SETTINGS_PATH}/geocode`, OWNER, { query: "Sydney" });
    expect(res.status).toBe(404);
  });

  it("the organiser events read carries no location fields", async () => {
    const { app } = buildApp();
    const res = await req(app, "GET", EVENTS_PATH, OWNER);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row).not.toHaveProperty("locationLat");
      expect(row).not.toHaveProperty("locationLng");
      expect(row).not.toHaveProperty("pricingRegion");
      expect(row).toHaveProperty("address");
    }
  });
});

function getWedding(db: TestDb) {
  const row = db.select().from(weddings).where(eq(weddings.id, BOOTSTRAP_WEDDING_ID)).get();
  if (!row) throw new Error("bootstrap wedding missing");
  return row;
}

describe("a month move tells open checklists", () => {
  type Published = { name: string; kind: unknown };

  function buildWithHub() {
    const { db } = buildApp();
    db.delete(events).where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID)).run();
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    const publishes: Published[] = [];
    const hub: HubNamespace = {
      getByName: (name) => ({
        publish: async (signal) => {
          publishes.push({ name, kind: signal.kind });
          return 1;
        },
        fetch: async () => new Response(null, { status: 426 }),
      }),
    };
    const app = createApp(db, { osnTestKey: auth.key, realtimeHub: hub });
    return { app, db, publishes };
  }

  async function seedStarterTask(app: App) {
    const key = CHECKLIST_TEMPLATES.starter[0]!.key;
    const applied = await req(
      app,
      "POST",
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/tasks/templates/starter`,
      OWNER,
      { items: [key] },
    );
    expect(applied.status).toBe(200);
  }

  const redated = { name: `cire:wedding:${BOOTSTRAP_WEDDING_ID}`, kind: "tasks-changed" };
  const save = (app: App, body: unknown) => req(app, "PUT", SETTINGS_PATH, OWNER, body);

  it("publishes tasks-changed when the save re-dates a seeded task, and only then", async () => {
    const { app, publishes } = buildWithHub();
    expect((await save(app, { weddingMonth: "2099-06" })).status).toBe(200);
    expect(publishes).toStrictEqual([]);

    await seedStarterTask(app);
    publishes.length = 0;

    expect((await save(app, { weddingMonth: "2099-07" })).status).toBe(200);
    expect(publishes).toStrictEqual([redated]);
    expect((await save(app, { weddingMonth: "2099-07" })).status).toBe(200);
    expect((await save(app, { displayName: "Renamed" })).status).toBe(200);
    expect(publishes).toStrictEqual([redated]);
  });

  it("writes the checklist only for a save that carries the month", async () => {
    const { app, db } = buildWithHub();
    await seedStarterTask(app);
    const recorded = recordStatements(db);
    const taskWrites = async (as: string, body: unknown) => {
      recorded.length = 0;
      expect((await req(app, "PUT", SETTINGS_PATH, as, body)).status).toBe(200);
      return recorded.filter((r) => r.sql.startsWith('update "tasks"')).length;
    };
    expect(await taskWrites(OWNER, { displayName: "Renamed" })).toBe(0);
    expect(await taskWrites(CO_HOST, { rsvpDeadline: "2099-02-20" })).toBe(0);
    expect(await taskWrites(OWNER, { weddingMonth: "2099-07" })).toBe(1);
  });

  it("publishes tasks-changed when the month moves the tasks to another event, and only then", async () => {
    const { app, db, publishes } = buildWithHub();
    for (const [i, day] of ["2099-05-15", "2099-06-19"].entries()) {
      db.insert(events)
        .values({
          id: `evt_${i}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          slug: `event-${i}`,
          name: `Event ${i}`,
          description: "",
          startAt: `${day}T15:00:00+10:00`,
          endAt: `${day}T22:00:00+10:00`,
          timezone: "Australia/Sydney",
          sortOrder: i,
        })
        .run();
    }
    expect((await save(app, { weddingMonth: "2099-05" })).status).toBe(200);
    await seedStarterTask(app);
    publishes.length = 0;

    expect((await save(app, { weddingMonth: "2099-04" })).status).toBe(200);
    expect(publishes).toStrictEqual([]);
    expect((await save(app, { weddingMonth: "2099-06" })).status).toBe(200);
    expect(publishes).toStrictEqual([redated]);
  });

  it("publishes nothing for a save carrying a month that is refused", async () => {
    const { app, db, publishes } = buildWithHub();
    await seedStarterTask(app);
    expect((await save(app, { weddingMonth: "2099-07" })).status).toBe(200);
    publishes.length = 0;

    const editor = await req(app, "PUT", SETTINGS_PATH, CO_HOST, { weddingMonth: "2099-08" });
    expect(editor.status).toBe(403);
    expect(((await editor.json()) as { error: string }).error).toBe("owner_only_fields");
    expect((await save(app, { weddingMonth: "not a month" })).status).toBe(400);
    const failure = failStatements(db, (text) => text.startsWith('update "weddings"'));
    expect((await save(app, { weddingMonth: "2099-09" })).status).toBe(500);
    expect(failure.failed()).toBeGreaterThan(0);
    failure.restore();
    expect(publishes).toStrictEqual([]);

    expect((await save(app, { weddingMonth: "2099-10" })).status).toBe(200);
    expect(publishes).toStrictEqual([redated]);
  });
});
