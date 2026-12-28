import { beforeAll, describe, expect, it } from "bun:test";

import { events, guestEvents, guests, imports, rsvps } from "@cire/db";
import { GUEST_RSVP_CONSENT } from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { asc, eq } from "drizzle-orm";

import { jsonBody } from "../test-helpers";
import { changeRoutes } from "../test-helpers/change-routes";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

let auth: OsnTestAuth;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

const EVENTS_SHEET = [
  "Event Name,Start,Timezone,Address",
  "Mehndi,2026-09-18T16:00,Australia/Sydney,1 Sample Street",
  "Reception,2026-09-20T18:00,Australia/Sydney,2 Sample Street",
].join("\n");
const GUESTS_SHEET = [
  "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
  "1,Testfamily,Ada,Testfamily,yes,yes",
].join("\n");

const GONE = {
  error: "This change can no longer be reverted: its restore point is gone",
  reason: "restore_point_gone",
};

type Wedding = ReturnType<typeof changeRoutes>;

const addressed = (name: string, address: string) => (wire: { name: string }[]) =>
  wire.map((event) => (event.name === name ? { ...event, address } : event));

const addSangeet = (wire: readonly object[]) => [
  ...wire,
  {
    name: "Sangeet",
    startAt: "2026-09-19T18:00:00+10:00",
    endAt: "",
    timezone: "Australia/Sydney",
    address: null,
    dressCodeDescription: null,
    dressCodePalette: [],
    pinterestUrl: null,
    mapsUrl: null,
    sortOrder: 2,
  },
];

async function uploadedThenEdited() {
  const wedding = changeRoutes(auth);
  const uploaded = await wedding.apply({ eventsCsv: EVENTS_SHEET, guestsCsv: GUESTS_SHEET });
  const first = await wedding.saveEvents(addSangeet);
  return { ...wedding, uploaded, first };
}

function reply(db: Wedding["db"]) {
  const guest = db.select().from(guests).get()!;
  const now = Temporal.Instant.from("2026-08-01T00:00:00Z");
  for (const event of db.select().from(events).all()) {
    db.insert(guestEvents)
      .values({ guestId: guest.id, eventId: event.id })
      .onConflictDoNothing()
      .run();
    db.insert(rsvps)
      .values({
        id: `rsvp_${event.id}`,
        guestId: guest.id,
        eventId: event.id,
        status: "attending",
        dietaryConsentAt: now,
        dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
        createdAt: now,
      })
      .run();
  }
}

const stored = (db: Wedding["db"]) => ({
  events: db.select().from(events).orderBy(asc(events.id)).all(),
  invitations: db.select().from(guestEvents).orderBy(asc(guestEvents.eventId)).all(),
  replies: db.select().from(rsvps).orderBy(asc(rsvps.id)).all(),
  changes: db.select().from(imports).orderBy(asc(imports.uploadedAt), asc(imports.id)).all(),
});

async function refusesUnchanged(wedding: Wedding, changeId: string) {
  const before = { ...stored(wedding.db), head: await wedding.head() };
  const res = await wedding.post("revert", { changeId });
  expect(await jsonBody(res)).toEqual(GONE);
  expect(res.status).toBe(409);
  expect({ ...stored(wedding.db), head: await wedding.head() }).toEqual(before);
}

describe("a revert of a change whose restore point has gone", () => {
  it("is refused after twelve more event saves, and no event or reply changes", async () => {
    const wedding = await uploadedThenEdited();
    for (let i = 1; i <= 12; i += 1) {
      // eslint-disable-next-line no-await-in-loop -- each save is made at the head the last one left
      await wedding.saveEvents(addressed("Mehndi", `${i} Banksia Lane`));
    }
    reply(wedding.db);
    expect(wedding.db.select().from(rsvps).all()).toHaveLength(3);
    const row = (await wedding.history()).find(({ id }) => id === wedding.first)!;
    expect(row).toMatchObject({ status: "applied", revertable: false });

    await refusesUnchanged(wedding, wedding.first);
  });

  it.each([
    ["events", { beforeEventsR2Key: null }],
    ["guests", { beforeGuestsR2Key: null }],
  ] as const)("is refused when only its %s sheet's key is missing", async (_, missing) => {
    const wedding = await uploadedThenEdited();
    wedding.db.update(imports).set(missing).where(eq(imports.id, wedding.first)).run();
    await refusesUnchanged(wedding, wedding.first);
  });

  it.each(["events", "guests"] as const)(
    "is refused when its %s sheet was deleted after the row was read",
    async (sheet) => {
      const wedding = await uploadedThenEdited();
      const dropped = await wedding.saveEvents((wire) => wire.slice(1));
      await wedding.r2.delete(`imports/${dropped}/before/${sheet}.csv`);
      await refusesUnchanged(wedding, dropped);
    },
  );

  it("is refused for the first change of all, with no upload before it", async () => {
    const wedding = await uploadedThenEdited();
    wedding.db
      .update(imports)
      .set({ beforeEventsR2Key: null, beforeGuestsR2Key: null })
      .where(eq(imports.id, wedding.uploaded))
      .run();
    await refusesUnchanged(wedding, wedding.uploaded);
  });
});

describe("a revert refused for another reason", () => {
  it("answers 500 when the store fails, and works once it is back", async () => {
    const wedding = await uploadedThenEdited();
    const { get } = wedding.r2;
    wedding.r2.get = () => Promise.reject(new Error("injected storage failure"));
    const before = stored(wedding.db);
    const res = await wedding.post("revert", { changeId: wedding.first });
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Storage error" });
    expect(stored(wedding.db)).toEqual(before);

    wedding.r2.get = get;
    expect((await wedding.post("revert", { changeId: wedding.first })).status).toBe(200);
    expect(stored(wedding.db).events.map(({ name }) => name)).not.toContain("Sangeet");
  });

  it("answers 404 for a change that is not this wedding's, as apply does", async () => {
    const wedding = await uploadedThenEdited();
    const now = Temporal.Now.instant();
    insertWedding(wedding.db, {
      id: "wed_other",
      slug: "other",
      displayName: "Other",
      createdAt: now,
      updatedAt: now,
      owners: ["usr_other"],
    });
    wedding.db
      .update(imports)
      .set({ weddingId: "wed_other" })
      .where(eq(imports.id, wedding.first))
      .run();
    const before = stored(wedding.db);
    for (const changeId of [wedding.first, "chg_unknown"]) {
      // eslint-disable-next-line no-await-in-loop -- two requests, one after the other
      const res = await wedding.post("revert", { changeId });
      expect(res.status).toBe(404);
      expect(await jsonBody(res)).toEqual({ error: "Change not found" });
    }
    expect(stored(wedding.db)).toEqual(before);
  });
});
