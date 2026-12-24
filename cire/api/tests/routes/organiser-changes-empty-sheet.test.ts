import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestEvents,
  guests,
  imports,
  weddingHosts,
} from "@cire/db";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const CHANGES = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/changes`;
const EVENTS_HEADER = "Event Name,Start,End,Timezone,Maps URL";
const GUESTS_HEADER = "Family ID,Family Name,Guest First Name,Guest Last Name";
const EVENTS_CSV = [
  EVENTS_HEADER,
  "Mehndi,2026-09-18T16:00,,Australia/Sydney,",
  "Reception,2026-09-20T16:00,,Australia/Sydney,",
].join("\n");
const GUESTS_CSV = [
  `${GUESTS_HEADER},Mehndi,Reception`,
  "1,Testfamily,Ada,Testfamily,yes,yes",
  "2,Sampleton,Bo,Sampleton,no,yes",
].join("\n");

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign("usr_dev_bootstrap_owner");
});

function build() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const app = createApp(db, { r2, osnTestKey: auth.key });
  const post = (op: string, body: object) =>
    appRequest(app, `${CHANGES}/${op}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
  const change = async (body: object, confirm: object = {}): Promise<string> => {
    const preview = await post("preview", body);
    expect(preview.status).toBe(200);
    const { changeId } = (await preview.json()) as { changeId: string };
    expect((await post("apply", { changeId, ...confirm })).status).toBe(200);
    return changeId;
  };
  return { db, r2, post, change };
}

const counts = (db: TestDb) => ({
  events: db.select().from(events).all().length,
  households: db.select().from(families).all().length,
  guests: db.select().from(guests).all().length,
  invitations: db.select().from(guestEvents).all().length,
});

const FULL = { events: 2, households: 2, guests: 2, invitations: 3 };
const EMPTY = { events: 0, households: 0, guests: 0, invitations: 0 };

const noRows = (sheet: "events" | "guests") => ({
  error: "Malformed spreadsheet",
  reason: `no rows in ${sheet} sheet`,
  row: null,
  column: null,
  sheet,
});

describe("an upload whose sheet has a header and no rows", () => {
  it.each([
    ["an events header alone", { eventsCsv: EVENTS_HEADER }, "events"],
    ["an events header and a line break", { eventsCsv: `${EVENTS_HEADER}\r\n` }, "events"],
    ["events rows of blank cells", { eventsCsv: `${EVENTS_HEADER}\n,,,,\n  ,,,,` }, "events"],
    ["a guests header alone", { guestsCsv: GUESTS_HEADER }, "guests"],
    ["guests rows of blank cells", { guestsCsv: `${GUESTS_HEADER}\n,,,\n , , , ` }, "guests"],
    [
      "guests rows that name nobody",
      { guestsCsv: `${GUESTS_HEADER},Mehndi\nfam-001,,,,yes` },
      "guests",
    ],
    [
      "a guests row that ends before any name",
      { guestsCsv: `${GUESTS_HEADER},Mehndi\nfam-001` },
      "guests",
    ],
    [
      "a guests header whose event columns match no event",
      { guestsCsv: `${GUESTS_HEADER},Ceremony` },
      "guests",
    ],
    [
      "a guests header beside a full events sheet",
      { eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_HEADER },
      "guests",
    ],
    [
      "an events header beside a full guests sheet",
      { eventsCsv: EVENTS_HEADER, guestsCsv: GUESTS_CSV },
      "events",
    ],
  ] as const)("is refused at preview: %s", async (_, body, sheet) => {
    const { db, post, change } = build();
    await change({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV });
    const stored = db.select().from(imports).all().length;

    const res = await post("preview", body);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual(noRows(sheet));
    expect(db.select().from(imports).all()).toHaveLength(stored);
    expect(counts(db)).toEqual(FULL);
  });

  it("still names the missing column of a file that has no header", async () => {
    const { post } = build();
    const res = await post("preview", { guestsCsv: "Testfamily,Ada" });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: "Missing required column",
      column: "Family ID",
      sheet: "guests",
    });
  });

  it.each([
    ["family", "1,Testfamily,,", "Guest First Name is required"],
    ["first", "1,,Ada,", "Family Name is required"],
    ["last", "1,,,Testfamily", "Family Name is required"],
  ])("reads a row that holds a %s name alone", async (_, row, reason) => {
    const { post } = build();
    const res = await post("preview", { guestsCsv: `${GUESTS_HEADER}\n${row}` });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ reason, row: 2 });
  });

  it("passes over a row that names nobody beside rows that do", async () => {
    const { db, change } = build();
    await change({ eventsCsv: EVENTS_CSV });
    const [header, ...rows] = GUESTS_CSV.split("\n");
    await change({
      guestsCsv: [header, "9,,,,yes,yes", rows[0], "9", " , , , ,,", rows[1]].join("\n"),
    });
    expect(counts(db)).toEqual(FULL);
  });

  it.each([
    ["events", EVENTS_HEADER],
    ["guests", GUESTS_HEADER],
  ] as const)("is refused at apply when the stored %s sheet has none", async (sheet, header) => {
    const { db, r2, post, change } = build();
    await change({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV });
    const preview = await post(
      "preview",
      sheet === "events" ? { eventsCsv: EVENTS_CSV } : { guestsCsv: GUESTS_CSV },
    );
    const { changeId } = (await preview.json()) as { changeId: string };
    const row = db.select().from(imports).where(eq(imports.id, changeId)).get()!;
    await r2.put(sheet === "events" ? row.eventsR2Key : row.guestsR2Key, header);

    const res = await post("apply", { changeId, confirmClears: { events: 0, households: 2 } });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual(noRows(sheet));
    expect(counts(db)).toEqual(FULL);
  });
});

describe("a revert to a wedding that was empty", () => {
  it("empties it again after both sheets", async () => {
    const { db, post, change } = build();
    const changeId = await change({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV });
    expect(counts(db)).toEqual(FULL);
    expect((await post("revert", { changeId })).status).toBe(200);
    expect(counts(db)).toEqual(EMPTY);
  });

  it("empties each half again after one sheet at a time", async () => {
    const { db, post, change } = build();
    const eventsChange = await change({ eventsCsv: EVENTS_CSV });
    const guestsChange = await change({ guestsCsv: GUESTS_CSV });
    expect((await post("revert", { changeId: guestsChange })).status).toBe(200);
    expect(counts(db)).toEqual({ ...EMPTY, events: 2 });
    expect((await post("revert", { changeId: eventsChange })).status).toBe(200);
    expect(counts(db)).toEqual(EMPTY);
  });

  it("brings back an event dropped before there was a guest", async () => {
    const { db, post, change } = build();
    await change({ eventsCsv: EVENTS_CSV });
    const dropped = await change(
      { eventsCsv: EVENTS_CSV.split("\n").slice(0, 2).join("\n") },
      { confirmClears: { events: 1, households: 0 } },
    );
    expect(counts(db)).toEqual({ ...EMPTY, events: 1 });
    expect((await post("revert", { changeId: dropped })).status).toBe(200);
    expect(counts(db)).toEqual({ ...EMPTY, events: 2 });
  });

  it("replays an earlier upload that was stored with a header alone", async () => {
    const { db, r2, post, change } = build();
    const earlier = await change({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV });
    const later = await change({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV });
    const row = db.select().from(imports).where(eq(imports.id, earlier)).get()!;
    await r2.put(row.eventsR2Key, EVENTS_HEADER);
    await r2.put(row.guestsR2Key, GUESTS_HEADER);
    db.update(imports).set({ uploadedAt: 1 }).where(eq(imports.id, earlier)).run();
    db.update(imports)
      .set({ beforeEventsR2Key: null, beforeGuestsR2Key: null })
      .where(eq(imports.id, later))
      .run();

    expect((await post("revert", { changeId: later })).status).toBe(200);
    expect(counts(db)).toEqual(EMPTY);
    expect(db.select().from(weddingHosts).all().length).toBeGreaterThan(0);
  });
});
