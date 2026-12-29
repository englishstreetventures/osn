import { beforeAll, describe, expect, it } from "bun:test";

import {
  directoryVendorCategories,
  directoryVendors,
  events,
  vendorAvailability,
  type VendorAvailabilityStatus,
} from "@cire/db";
import { createRateLimiter } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import {
  appRequest,
  beforeStatement,
  failStatements,
  jsonBody,
  recordStatements,
  refusal,
  setTier,
} from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { countedStream, streamedInit } from "../test-helpers/streamed-body";
import { insertWedding } from "../test-helpers/wedding";

const ADMIN = "usr_admin";
const MEMBER = "usr_member";
const STRANGER = "usr_stranger";
const OWNER = "usr_owner";
const OTHER_OWNER = "usr_other_owner";

const ORG = "org_mine";
const OTHER_ORG = "org_other";
const LISTING = "dv_mine";
const WEDDING = "wed_mine";
const OTHER_WEDDING = "wed_other";

const DAY_MS = 86_400_000;
const day = (offset: number): string =>
  epochMillisecondsToIso(Temporal.Now.instant().epochMilliseconds + offset * DAY_MS).slice(0, 10);
const inYears = (years: number): string =>
  Temporal.Now.plainDateISO("UTC").add({ years }).toString();

let auth: OsnTestAuth;
beforeAll(async () => {
  auth = await makeOsnTestAuth();
});

function addListing(db: TestDb, id: string, over: Partial<typeof directoryVendors.$inferInsert>) {
  const now = Temporal.Now.instant();
  db.insert(directoryVendors)
    .values({
      id,
      name: id,
      listed: "live",
      createdAt: now,
      updatedAt: now,
      ...over,
    })
    .run();
  db.insert(directoryVendorCategories).values({ directoryVendorId: id, category: "venue" }).run();
}

function addEvent(db: TestDb, id: string, startAt: string, sortOrder = 0, weddingId = WEDDING) {
  db.insert(events)
    .values({
      id,
      weddingId,
      slug: id,
      name: `Name of ${id}`,
      startAt,
      endAt: startAt,
      timezone: "Australia/Sydney",
      sortOrder,
    })
    .run();
}

function mark(db: TestDb, date: string, status: VendorAvailabilityStatus, id = LISTING) {
  db.insert(vendorAvailability).values({ directoryVendorId: id, date, status }).run();
}

const stored = (db: TestDb, id = LISTING) =>
  db
    .select({ date: vendorAvailability.date, status: vendorAvailability.status })
    .from(vendorAvailability)
    .where(eq(vendorAvailability.directoryVendorId, id))
    .orderBy(vendorAvailability.date)
    .all();

function build({ listing = true }: { listing?: boolean } = {}) {
  const db = createDb(":memory:");
  insertWedding(db, { id: WEDDING, slug: "mine", displayName: "Mine", owners: [OWNER] });
  insertWedding(db, {
    id: OTHER_WEDDING,
    slug: "other",
    displayName: "Other",
    owners: [OTHER_OWNER],
  });
  setTier(db, WEDDING, "crimson");
  setTier(db, OTHER_WEDDING, "crimson");
  if (listing) addListing(db, LISTING, { ownerOrgId: ORG });
  const app = createApp(db, {
    osnTestKey: auth.key,
    orgMembership: async (orgId, profileId) => {
      if (orgId === ORG && profileId === ADMIN) return "admin";
      if (orgId === ORG && profileId === MEMBER) return "member";
      if (orgId === OTHER_ORG && profileId === STRANGER) return "admin";
      return null;
    },
    vendorPortalLimiter: createRateLimiter({ maxRequests: 100, windowMs: 60_000 }),
  });
  const send = async (method: string, path: string, profileId?: string, body?: unknown) =>
    appRequest(app, path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(profileId ? { Authorization: `Bearer ${await auth.sign(profileId)}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return {
    db,
    request: (path: string, init: RequestInit) => appRequest(app, path, init),
    patchRaw: async (init: RequestInit) =>
      appRequest(app, `/api/vendor/orgs/${ORG}/availability`, {
        ...init,
        method: "PATCH",
        headers: { ...init.headers, Authorization: `Bearer ${await auth.sign(ADMIN)}` },
      }),
    read: (profileId?: string, orgId = ORG) =>
      send("GET", `/api/vendor/orgs/${orgId}/availability`, profileId),
    save: (changes: unknown, profileId: string | undefined = ADMIN, orgId = ORG) =>
      send("PATCH", `/api/vendor/orgs/${orgId}/availability`, profileId, { changes }),
    saveSignedOut: (changes: unknown) =>
      send("PATCH", `/api/vendor/orgs/${ORG}/availability`, undefined, { changes }),
    browse: (profileId = OWNER, query = "") =>
      send("GET", `/api/organiser/weddings/${WEDDING}/directory${query}`, profileId),
    calendar: (profileId: string | undefined = OWNER, id = LISTING) =>
      send("GET", `/api/organiser/weddings/${WEDDING}/directory/${id}/availability`, profileId),
  };
}

describe("who may use a vendor's calendar", () => {
  it("401 signed out, and nothing is written", async () => {
    const { db, read, saveSignedOut } = build();
    expect((await read()).status).toBe(401);
    expect((await saveSignedOut([{ date: day(5), status: "available" }])).status).toBe(401);
    expect(stored(db)).toEqual([]);
  });

  it("403 to someone outside the organisation, and nothing is written", async () => {
    const { db, read, save } = build();
    const refused = await save([{ date: day(5), status: "available" }], STRANGER);
    expect(refused.status).toBe(403);
    expect(await jsonBody(refused)).toEqual({ error: "not_org_member" });
    expect((await read(STRANGER)).status).toBe(403);
    expect(stored(db)).toEqual([]);
  });

  it("lets a member who is not an admin save", async () => {
    const { db, save } = build();
    const res = await save([{ date: day(5), status: "booked" }], MEMBER);
    expect(res.status).toBe(200);
    expect(stored(db)).toEqual([{ date: day(5), status: "booked" }]);
  });

  it("writes only the calendar of the organisation named", async () => {
    const { db, save } = build();
    addListing(db, "dv_theirs", { ownerOrgId: OTHER_ORG });
    mark(db, day(5), "booked", "dv_theirs");
    await save([
      { date: day(5), status: null },
      { date: day(6), status: "available" },
    ]);
    expect(stored(db, "dv_theirs")).toEqual([{ date: day(5), status: "booked" }]);
  });

  const paths: [string, string, string, RequestInit][] = [
    ["the vendor's read", ADMIN, `/api/vendor/orgs/${ORG}/availability`, {}],
    [
      "a save",
      ADMIN,
      `/api/vendor/orgs/${ORG}/availability`,
      { method: "PATCH", body: JSON.stringify({ changes: [{ date: day(5), status: "booked" }] }) },
    ],
    [
      "the couple's read",
      OWNER,
      `/api/organiser/weddings/${WEDDING}/directory/${LISTING}/availability`,
      {},
    ],
  ];
  for (const [name, profileId, path, init] of paths) {
    it(`takes a live session cookie for ${name}, and refuses a dead one or another key's token`, async () => {
      const { db, request } = build();
      const as = async (headers: Record<string, string>) =>
        (await request(path, { ...init, headers })).status;
      expect(await as({ cookie: "cire_org_session=not-a-live-session-token" })).toBe(401);
      const foreign = await makeOsnTestAuth();
      expect(await as({ Authorization: `Bearer ${await foreign.sign(profileId)}` })).toBe(401);
      expect(stored(db)).toEqual([]);
      const token = await seedOrganiserSession(db, profileId);
      expect(await as({ cookie: `cire_org_session=${token}` })).toBe(200);
    });
  }
});

describe("a calendar with nothing to write to", () => {
  it("reads as null and refuses a save with 404 when there is no listing", async () => {
    const { db, read, save } = build({ listing: false });
    const res = await read(ADMIN);
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ availability: null });
    const refused = await save([{ date: day(5), status: "available" }]);
    expect(refused.status).toBe(404);
    expect(await jsonBody(refused)).toEqual({ error: "listing_not_found" });
    expect(db.select().from(vendorAvailability).all()).toEqual([]);
  });

  it("409 while the listing is a claim awaiting an operator, and shows no days", async () => {
    const { db, read, save } = build({ listing: false });
    addListing(db, LISTING, { reviewOrgId: ORG, listed: "draft" });
    mark(db, day(9), "booked");
    const refused = await save([{ date: day(5), status: "available" }]);
    expect(refused.status).toBe(409);
    expect(await jsonBody(refused)).toEqual({ error: "listing_awaiting_confirmation" });
    expect(stored(db)).toEqual([{ date: day(9), status: "booked" }]);
    const { availability } = (await jsonBody(await read(ADMIN))) as {
      availability: { state: string; days: unknown[] };
    };
    expect(availability.state).toBe("awaiting_confirmation");
    expect(availability.days).toEqual([]);
  });

  it("404, not a success, when the listing changes owner before the write", async () => {
    const { db, save } = build();
    beforeStatement(db, /vendor_availability/, () => {
      db.update(directoryVendors).set({ ownerOrgId: OTHER_ORG }).run();
    });
    expect((await save([{ date: day(5), status: "available" }])).status).toBe(404);
    expect(stored(db)).toEqual([]);
  });

  it("deletes nothing when the listing changes owner before a clear", async () => {
    const { db, save } = build();
    mark(db, day(-3), "booked");
    mark(db, day(5), "booked");
    beforeStatement(db, /vendor_availability/, () => {
      db.update(directoryVendors).set({ ownerOrgId: OTHER_ORG }).run();
    });
    expect((await save([{ date: day(5), status: null }])).status).toBe(404);
    expect(stored(db)).toEqual([
      { date: day(-3), status: "booked" },
      { date: day(5), status: "booked" },
    ]);
  });
});

describe("a database that fails", () => {
  const change = [{ date: day(5), status: "booked" }];
  const calls: [string, (api: ReturnType<typeof build>) => Promise<Response>][] = [
    ["the vendor's read", (api) => api.read(ADMIN)],
    ["a save", (api) => api.save(change)],
    ["the couple's read", (api) => api.calendar()],
  ];
  for (const [name, call] of calls) {
    it(`500 for ${name}, never an empty answer`, async () => {
      const api = build();
      const failure = failStatements(api.db, (sql) => sql.includes("vendor_availability"));
      const res = await call(api);
      expect(res.status).toBe(500);
      expect(await jsonBody(res)).toEqual({ error: "Internal error" });
      failure.restore();
      expect(stored(api.db)).toEqual([]);
    });
  }
});

describe("the count of saves", () => {
  const change = [{ date: day(5), status: "booked" }];
  const outcomes: [string, () => ReturnType<typeof build>][] = [
    ["ok", () => build()],
    ["no_listing", () => build({ listing: false })],
    [
      "awaiting_confirmation",
      () => {
        const api = build({ listing: false });
        addListing(api.db, LISTING, { reviewOrgId: ORG });
        return api;
      },
    ],
    [
      "error",
      () => {
        const api = build();
        failStatements(api.db, (sql) => sql.includes("vendor_availability"));
        return api;
      },
    ],
  ];
  const all = () =>
    Promise.all(
      outcomes.map(([outcome]) => counterValue(CIRE_METRICS.vendorAvailabilitySaves, { outcome })),
    );
  for (const [index, [outcome, setUp]] of outcomes.entries()) {
    it(`counts one ${outcome}, and nothing else`, async () => {
      const { save } = setUp();
      const before = await all();
      await save(change);
      const after = await all();
      expect(after.map((count, i) => count - before[i]!)).toEqual(
        outcomes.map((_, i) => (i === index ? 1 : 0)),
      );
    });
  }
});

describe("a save the API refuses", () => {
  const many = Array.from({ length: 201 }, (_, i) => ({ date: day(i + 1), status: "available" }));
  const cases: [string, unknown][] = [
    ["no changes", []],
    ["over 200 changes", many],
    ["a day that does not exist", [{ date: `${inYears(1).slice(0, 4)}-02-30`, status: "booked" }]],
    ["a day with a time on it", [{ date: `${day(5)}T10:00`, status: "booked" }]],
    ["a status it does not know", [{ date: day(5), status: "holiday" }]],
    ["a change with no status", [{ date: day(5) }]],
    ["a `from` it does not know", [{ date: day(5), status: "booked", from: "holiday" }]],
    [
      "one day twice",
      [
        { date: day(5), status: "booked" },
        { date: day(5), status: null },
      ],
    ],
    [
      "a day past the last one",
      [
        { date: day(5), status: "booked" },
        { date: inYears(4), status: "booked" },
      ],
    ],
  ];
  for (const [name, changes] of cases) {
    it(`400 for ${name}, and nothing is written`, async () => {
      const { db, save } = build();
      expect((await save(changes)).status).toBe(400);
      expect(stored(db)).toEqual([]);
    });
  }

  it("400 for a body that is not JSON", async () => {
    const { patchRaw } = build();
    expect((await patchRaw({ body: "{" })).status).toBe(400);
  });

  it("413 for a body over the bound, without reading it whole", async () => {
    const { db, patchRaw } = build();
    const change = JSON.stringify({ changes: [{ date: day(5), status: "booked" }] });
    const declared = await patchRaw({ body: change.padEnd(16 * 1024 + 1) });
    expect(declared.status).toBe(413);
    expect(await jsonBody(declared)).toEqual({ error: "Payload too large" });

    const { body, seen } = countedStream(new TextEncoder().encode(change.padEnd(1024)), 1024);
    expect((await patchRaw(streamedInit(body, {}))).status).toBe(413);
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(32);
    expect(stored(db)).toEqual([]);
  });
});

describe("a saved calendar", () => {
  it("adds, changes and clears days, and answers what is stored", async () => {
    const { db, save, read } = build();
    mark(db, day(5), "tentative");
    mark(db, day(6), "booked");
    mark(db, day(7), "blocked");
    const res = await save([
      { date: day(5), status: "booked" },
      { date: day(6), status: null },
      { date: day(8), status: "available" },
    ]);
    const days = [
      { date: day(5), status: "booked" },
      { date: day(7), status: "blocked" },
      { date: day(8), status: "available" },
    ];
    expect(res.status).toBe(200);
    const body = await jsonBody(res);
    expect(body).toEqual({
      availability: { state: "open", listed: "live", first: day(-1), last: inYears(3), days },
    });
    expect(stored(db)).toEqual(days as ReturnType<typeof stored>);
    expect(await jsonBody(await read(ADMIN))).toEqual(body);
  });

  it("applies a change with `from` only while that is still what is stored", async () => {
    const { db, save } = build();
    for (const offset of [5, 6, 7, 8]) mark(db, day(offset), "booked");
    mark(db, day(9), "available");
    mark(db, day(10), "tentative");
    const res = await save([
      { date: day(4), status: "available", from: null },
      { date: day(5), status: "available", from: null },
      { date: day(6), status: null, from: "available" },
      { date: day(7), status: "available", from: "tentative" },
      { date: day(8), status: "available" },
      { date: day(9), status: null, from: "available" },
      { date: day(10), status: "blocked", from: "tentative" },
    ]);
    const days = [
      { date: day(4), status: "available" },
      { date: day(5), status: "booked" },
      { date: day(6), status: "booked" },
      { date: day(7), status: "booked" },
      { date: day(8), status: "available" },
      { date: day(10), status: "blocked" },
    ];
    expect(res.status).toBe(200);
    expect(
      ((await jsonBody(res)) as { availability: { days: unknown } }).availability.days,
    ).toEqual(days);
    expect(stored(db)).toEqual(days as ReturnType<typeof stored>);
  });

  it("takes 200 changes at once, each at its longest", async () => {
    const { db, save } = build();
    const changes = Array.from({ length: 200 }, (_, i) => ({
      date: day(i + 1),
      status: "available",
      from: "tentative",
    }));
    expect((await save(changes)).status).toBe(200);
    expect((await save(changes.map(({ date, status }) => ({ date, status })))).status).toBe(200);
    expect(stored(db)).toHaveLength(200);
  });

  it("leaves a passed day out of the vendor's read", async () => {
    const { db, read } = build();
    mark(db, day(-3), "booked");
    mark(db, day(5), "booked");
    const { availability } = (await jsonBody(await read(ADMIN))) as {
      availability: { days: unknown };
    };
    expect(availability.days).toEqual([{ date: day(5), status: "booked" }]);
  });

  it("holds no status but its four, whoever writes it", () => {
    const { db } = build();
    const write = () => mark(db, day(5), "holiday" as VendorAvailabilityStatus);
    expect(refusal(write)).toContain("vendor_availability_status_ck");
  });

  it("clears its last marked day", async () => {
    const { db, save } = build();
    mark(db, day(5), "booked");
    const res = await save([{ date: day(5), status: null }]);
    expect(res.status).toBe(200);
    expect(stored(db)).toEqual([]);
  });

  it("skips a day that has passed, saves the rest, and drops passed days", async () => {
    const { db, save } = build();
    mark(db, day(-3), "booked");
    const res = await save([
      { date: day(-2), status: "available" },
      { date: day(5), status: "available" },
    ]);
    expect(res.status).toBe(200);
    expect(stored(db)).toEqual([{ date: day(5), status: "available" }]);
  });

  it("takes the first and last days of its window", async () => {
    const { db, save } = build();
    const res = await save([
      { date: day(-1), status: "available" },
      { date: inYears(3), status: "booked" },
    ]);
    expect(res.status).toBe(200);
    expect(stored(db)).toHaveLength(2);
  });

  it("goes with its listing", () => {
    const { db } = build();
    mark(db, day(5), "booked");
    db.delete(directoryVendors).where(eq(directoryVendors.id, LISTING)).run();
    expect(db.select().from(vendorAvailability).all()).toEqual([]);
  });
});

type Browsed = {
  total: number;
  listings: { id: string; availability: unknown[] }[];
};

describe("what the directory tells a couple", () => {
  it("answers for each event with a marked day, and says unavailable for booked and blocked", async () => {
    const { db, browse, calendar } = build();
    addEvent(db, "evt_late", `${day(43)}T10:00:00+10:00`, 0);
    addEvent(db, "evt_free", `${day(40)}T18:00:00+10:00`, 1);
    addEvent(db, "evt_hold", `${day(41)}T18:00:00+10:00`, 2);
    addEvent(db, "evt_off", `${day(42)}T18:00:00+10:00`, 3);
    addEvent(db, "evt_unknown", `${day(44)}T18:00:00+10:00`, 4);
    mark(db, day(40), "available");
    mark(db, day(41), "tentative");
    mark(db, day(42), "blocked");
    mark(db, day(43), "booked");
    const res = await browse();
    const text = await res.clone().text();
    expect(text).not.toContain("booked");
    expect(text).not.toContain("blocked");
    const { listings } = (await jsonBody(res)) as Browsed;
    const answer = (id: string, offset: number, status: string) => ({
      eventId: id,
      eventName: `Name of ${id}`,
      day: day(offset),
      status,
    });
    expect(listings[0]!.availability).toEqual([
      answer("evt_free", 40, "available"),
      answer("evt_hold", 41, "tentative"),
      answer("evt_off", 42, "unavailable"),
      answer("evt_late", 43, "unavailable"),
    ]);

    const opened = await calendar();
    const openedText = await opened.clone().text();
    expect(opened.status).toBe(200);
    expect(openedText).not.toContain("booked");
    expect(openedText).not.toContain("blocked");
    const body = (await jsonBody(opened)) as {
      availability: { days: unknown[]; events: { eventId: string; day: string }[] };
    };
    expect(body.availability.days).toEqual([
      { date: day(40), status: "available" },
      { date: day(41), status: "tentative" },
      { date: day(42), status: "unavailable" },
      { date: day(43), status: "unavailable" },
    ]);
    expect(body.availability.events.map((event) => [event.eventId, event.day])).toEqual([
      ["evt_free", day(40)],
      ["evt_hold", day(41)],
      ["evt_off", day(42)],
      ["evt_late", day(43)],
      ["evt_unknown", day(44)],
    ]);
  });

  it("lists two events of one day in the couple's own order", async () => {
    const { db, browse, calendar } = build();
    addEvent(db, "evt_a_dinner", `${day(40)}T18:00:00+10:00`, 2);
    addEvent(db, "evt_b_vows", `${day(40)}T15:00:00+10:00`, 1);
    mark(db, day(40), "available");
    const { listings } = (await jsonBody(await browse())) as Browsed;
    const ids = (answers: unknown[]) =>
      (answers as { eventId: string }[]).map((answer) => answer.eventId);
    expect(ids(listings[0]!.availability)).toEqual(["evt_b_vows", "evt_a_dinner"]);
    const { availability } = (await jsonBody(await calendar())) as {
      availability: { events: unknown[] };
    };
    expect(ids(availability.events)).toEqual(["evt_b_vows", "evt_a_dinner"]);
  });

  it("goes by the day written on the event, not its day in UTC", async () => {
    const { db, browse } = build();
    addEvent(db, "evt_morning", `${day(40)}T08:00:00+11:00`);
    mark(db, day(39), "booked");
    mark(db, day(40), "available");
    const { listings } = (await jsonBody(await browse())) as Browsed;
    expect(listings[0]!.availability).toEqual([
      {
        eventId: "evt_morning",
        eventName: "Name of evt_morning",
        day: day(40),
        status: "available",
      },
    ]);
  });

  it("follows an event moved to another day", async () => {
    const { db, browse } = build();
    addEvent(db, "evt_moved", `${day(40)}T18:00:00+10:00`);
    mark(db, day(40), "booked");
    mark(db, day(47), "available");
    const first = (await jsonBody(await browse())) as Browsed;
    expect(first.listings[0]!.availability).toEqual([
      { eventId: "evt_moved", eventName: "Name of evt_moved", day: day(40), status: "unavailable" },
    ]);
    db.update(events)
      .set({ startAt: `${day(47)}T18:00:00+10:00` })
      .where(eq(events.id, "evt_moved"))
      .run();
    const { listings } = (await jsonBody(await browse())) as Browsed;
    expect(listings[0]!.availability).toEqual([
      { eventId: "evt_moved", eventName: "Name of evt_moved", day: day(47), status: "available" },
    ]);
  });

  it("says nothing with no events, past events, or another wedding's events", async () => {
    const { db, browse, calendar } = build();
    addEvent(db, "evt_past", `${day(-5)}T18:00:00+10:00`);
    addEvent(db, "evt_theirs", `${day(40)}T18:00:00+10:00`, 0, OTHER_WEDDING);
    addEvent(db, "evt_garbled", "soon", 1);
    mark(db, day(-5), "available");
    mark(db, day(40), "available");
    const { listings } = (await jsonBody(await browse())) as Browsed;
    expect(listings[0]!.availability).toEqual([]);
    const body = (await jsonBody(await calendar())) as {
      availability: { days: unknown[]; events: unknown[] };
    };
    expect(body.availability.events).toEqual([]);
    expect(body.availability.days).toEqual([{ date: day(40), status: "available" }]);
  });

  it("still lists every vendor when the availability read fails", async () => {
    const { db, browse } = build();
    addEvent(db, "evt_one", `${day(40)}T18:00:00+10:00`);
    mark(db, day(40), "available");
    const failure = failStatements(db, (sql) => sql.includes("vendor_availability"));
    const res = await browse();
    expect(res.status).toBe(200);
    const { listings, total } = (await jsonBody(res)) as Browsed;
    expect(failure.failed()).toBeGreaterThan(0);
    expect(total).toBe(1);
    expect(listings.map((listing) => [listing.id, listing.availability])).toEqual([[LISTING, []]]);
  });

  for (const listings of [1, 16, 50]) {
    it(`looks marks up by day, never reading a whole calendar, for ${listings} listings`, async () => {
      const { db, browse } = build();
      for (let i = 1; i < listings; i++) addListing(db, `dv_extra_${i}`, {});
      addEvent(db, "evt_one", `${day(40)}T18:00:00+10:00`);
      addEvent(db, "evt_two", `${day(41)}T18:00:00+10:00`, 1);
      const recorded = recordStatements(db);
      expect((await browse(OWNER, "?limit=50")).status).toBe(200);
      const read = recorded.filter((statement) => statement.sql.includes("vendor_availability"));
      expect(read).toHaveLength(1);
      const plan = db.$client
        .prepare(`EXPLAIN QUERY PLAN ${read[0]!.sql}`)
        .all(...(read[0]!.params as never[])) as { detail: string }[];
      const steps = plan.map((step) => step.detail).join("\n");
      expect(steps).toMatch(/vendor_availability[^\n]*\(directory_vendor_id=\? AND date=\?\)/);
      expect(steps).toMatch(/events[^\n]*wedding_id=\?/);
    });
  }
});

describe("who may open a listing's calendar", () => {
  it("401 signed out, 403 to another wedding's couple", async () => {
    const { calendar } = build();
    expect((await calendar(OTHER_OWNER)).status).toBe(403);
    expect((await calendar("")).status).toBe(401);
  });

  it("200 on Ivory", async () => {
    const { db, calendar } = build();
    setTier(db, WEDDING, "ivory");
    mark(db, day(5), "available");
    const res = await calendar();
    expect(res.status).toBe(200);
    expect(JSON.stringify(await jsonBody(res))).toContain(day(5));
  });

  it("404 for a listing the directory does not show, or that is not there", async () => {
    const { db, calendar } = build();
    addListing(db, "dv_draft", { listed: "draft" });
    mark(db, day(5), "booked", "dv_draft");
    expect((await calendar(OWNER, "dv_draft")).status).toBe(404);
    expect((await calendar(OWNER, "dv_none")).status).toBe(404);
    expect(await jsonBody(await calendar(OWNER, "dv_draft"))).toEqual({
      error: "listing_not_found",
    });
  });
});
