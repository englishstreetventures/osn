import { afterEach, describe, it, expect, beforeAll, setSystemTime } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guests,
  guestEvents,
  imports,
  organiserSessions,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvpQuestions,
  rsvps,
  runOfShowItems,
  seatingAssignments,
  seatingPlans,
  seatingTables,
  tasks,
  weddingHosts,
  weddings,
} from "@cire/db";
import { GUEST_RSVP_CONSENT, ORGANISER_RSVP_ATTESTATION } from "@cire/dietary";
import type { HubNamespace } from "@shared/realtime/server";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { createApp } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { claimRefused } from "../../src/routes/organiser-changes";
import { MAX_EVENTS, MAX_ROWS } from "../../src/schemas/import";
import { ChangeConflict, PREVIEW_EXPIRES_AFTER_MS } from "../../src/services/changes";
import { organiserSessionService } from "../../src/services/organiser-session";
import { createR2Stub } from "../../src/services/r2-imports";
import {
  appRequest,
  beforeStatement,
  failStatements,
  jsonBody,
  recordStatements,
  setTier,
} from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { OLD_CONSENT } from "../test-helpers/old-consent";
import { seedOrganiserSession } from "../test-helpers/organiser-session";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";
import { seedPlusOne } from "../test-helpers/plus-one";
import { insertWedding } from "../test-helpers/wedding";

let auth: OsnTestAuth;
let bearer: string;

const CHANGES_BASE = `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/changes`;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign("usr_dev_bootstrap_owner");
});

const EVENTS_CSV = [
  "Event Name,Start,End,Timezone,Location,Address,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL",
  "Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,Home,12 Banksia,Bright,,,",
  "Reception,2026-09-20T16:00:00+10:00,2026-09-20T18:00:00+10:00,Australia/Sydney,Garden,,Formal,,,",
].join("\n");

const GUESTS_CSV = [
  "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
  "1,Testfamily,Ada,Testfamily,yes,yes",
  "2,Sampleton,Bo,Sampleton,no,yes",
].join("\n");

function buildApp() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const app = createApp(db, { r2, osnTestKey: auth.key });
  return { db, r2, app };
}

function ownerPost(app: ReturnType<typeof buildApp>["app"], path: string, body: object) {
  return appRequest(app, path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
    body: JSON.stringify(body),
  });
}

function ownerGet(app: ReturnType<typeof buildApp>["app"], path: string) {
  return appRequest(app, path, { method: "GET", headers: { Authorization: `Bearer ${bearer}` } });
}

async function headOf(app: ReturnType<typeof buildApp>["app"]): Promise<string> {
  const res = await ownerGet(app, `${CHANGES_BASE}/head`);
  expect(res.status).toBe(200);
  return ((await res.json()) as { revision: string }).revision;
}

async function editorPreview(app: ReturnType<typeof buildApp>["app"], body: object) {
  return ownerPost(app, `${CHANGES_BASE}/preview`, {
    removeManual: true,
    baseRevision: await headOf(app),
    ...body,
  });
}

describe("dress-code palette colours are checked on the server", () => {
  const BEACON = "url(https://attacker.example/p.gif)";

  function editorEvent(color: string) {
    return {
      name: "Mehndi",
      startAt: "2026-09-18T16:00:00+10:00",
      endAt: "",
      timezone: "Australia/Sydney",
      location: null,
      address: null,
      dressCodeDescription: null,
      dressCodePalette: [{ name: "Blue", color }],
      pinterestUrl: null,
      mapsUrl: null,
      sortOrder: 0,
    };
  }

  it("400s an editor draft carrying a palette colour that is not a colour, and stores nothing", async () => {
    const { app, db } = buildApp();
    const res = await editorPreview(app, {
      desiredState: { events: [editorEvent(BEACON)], families: [] },
      scope: "events",
    });
    expect(res.status).toBe(400);
    expect(db.select().from(imports).all()).toHaveLength(0);

    const ok = await editorPreview(app, {
      desiredState: { events: [editorEvent("#00f")], families: [] },
      scope: "events",
    });
    expect(ok.status).toBe(200);
  });

  it("drops a spreadsheet palette pair whose colour is not a colour, keeping the rest", async () => {
    const { app, db } = buildApp();
    const eventsCsv = [
      "Event Name,Start,End,Timezone,Dress Code Palette",
      `Mehndi,2026-09-18T16:00,,Australia/Sydney,Blue:${BEACON}|Sage:#b2ac88`,
    ].join("\n");
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, { eventsCsv });
    expect(preview.status).toBe(200);
    const { changeId } = (await preview.json()) as { changeId: string };
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);

    const [row] = db.select({ palette: events.dressCodePalette }).from(events).all();
    expect(JSON.parse(row!.palette!)).toEqual([{ name: "Sage", color: "#b2ac88" }]);
  });

  it("never serves a stored swatch whose colour is not a colour", async () => {
    const { app, db } = buildApp();
    db.insert(events)
      .values({
        id: "evt_bad_palette",
        weddingId: BOOTSTRAP_WEDDING_ID,
        slug: "mehndi",
        name: "Mehndi",
        description: "",
        startAt: "2026-09-18T16:00:00+10:00",
        endAt: "",
        timezone: "Australia/Sydney",
        dressCodePalette: JSON.stringify([
          { name: "Blue", color: BEACON },
          { name: "Sage", color: "#b2ac88" },
        ]),
        sortOrder: 0,
      })
      .run();

    const res = await ownerGet(app, `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/events`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; dressCodePalette: unknown }[];
    expect(body.find((e) => e.id === "evt_bad_palette")!.dressCodePalette).toEqual([
      { name: "Sage", color: "#b2ac88" },
    ]);
  });
});

describe("an event's description and venue name", () => {
  const LONG = "x".repeat(10_001);
  const editorEvent = (extra: object = {}) => ({
    name: "Kitchen Tea",
    startAt: "2026-11-20T16:00:00+11:00",
    endAt: "",
    timezone: "Australia/Sydney",
    location: null,
    address: "124 Sample Avenue",
    dressCodeDescription: null,
    dressCodePalette: [],
    pinterestUrl: null,
    mapsUrl: null,
    sortOrder: 0,
    ...extra,
  });

  async function previewAndApply(app: ReturnType<typeof buildApp>["app"], body: object) {
    const preview = await editorPreview(app, { ...body, scope: "events" });
    expect(preview.status).toBe(200);
    const json = (await preview.json()) as {
      changeId: string;
      plan: { eventCreates: { event: object }[]; eventUpdates: { event: object }[] };
    };
    const apply = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: json.changeId });
    expect(apply.status).toBe(200);
    return json.plan;
  }

  const stored = (db: ReturnType<typeof buildApp>["db"]) =>
    db
      .select({
        id: events.id,
        description: events.description,
        venueName: events.venueName,
        address: events.address,
      })
      .from(events)
      .all();

  it("sets both from the editor, on create and on update, and the preview's plan carries them", async () => {
    const { app, db } = buildApp();
    const created = await previewAndApply(app, {
      desiredState: {
        events: [
          editorEvent({ description: "High tea.\nGames after.", venueName: "The Glasshouse" }),
        ],
        families: [],
      },
    });
    expect(created.eventCreates[0]!.event).toMatchObject({
      description: "High tea.\nGames after.",
      venueName: "The Glasshouse",
    });
    const [row] = stored(db);
    expect(row).toMatchObject({
      description: "High tea.\nGames after.",
      venueName: "The Glasshouse",
      address: "124 Sample Avenue",
    });

    const updated = await previewAndApply(app, {
      desiredState: {
        events: [editorEvent({ id: row!.id, description: "", venueName: null })],
        families: [],
      },
    });
    expect(updated.eventUpdates[0]!.event).toMatchObject({ description: "", venueName: null });
    expect(stored(db)[0]).toMatchObject({ description: "", venueName: null });
  });

  it("keeps both when an older host's save carries neither", async () => {
    const { app, db } = buildApp();
    await previewAndApply(app, {
      desiredState: {
        events: [editorEvent({ description: "High tea.", venueName: "The Glasshouse" })],
        families: [],
      },
    });
    const [row] = stored(db);
    await previewAndApply(app, {
      desiredState: {
        events: [editorEvent({ id: row!.id, address: "125 Sample Avenue" })],
        families: [],
      },
    });
    expect(stored(db)[0]).toMatchObject({
      description: "High tea.",
      venueName: "The Glasshouse",
      address: "125 Sample Avenue",
    });
  });

  for (const field of ["description", "venueName"] as const) {
    it(`400s an editor draft whose ${field} is over 10,000 characters, and stores nothing`, async () => {
      const { app, db } = buildApp();
      const res = await editorPreview(app, {
        desiredState: { events: [editorEvent({ [field]: LONG })], families: [] },
        scope: "events",
      });
      expect(res.status).toBe(400);
      expect(db.select().from(imports).all()).toHaveLength(0);

      const atCap = await editorPreview(app, {
        desiredState: { events: [editorEvent({ [field]: LONG.slice(1) })], families: [] },
        scope: "events",
      });
      expect(atCap.status).toBe(200);
    });
  }

  it("applies a sheet's Location to the venue name, leaving a blank Address NULL", async () => {
    const { app, db } = buildApp();
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: [
        "Event Name,Start,Timezone,Location,Address",
        "Kitchen Tea,2026-11-20T16:00,Australia/Sydney,The Glasshouse,",
      ].join("\n"),
    });
    expect(preview.status).toBe(200);
    const { changeId } = (await preview.json()) as { changeId: string };
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
    expect(stored(db)[0]).toMatchObject({
      venueName: "The Glasshouse",
      address: null,
      description: "",
    });
  });

  it("warns when a sheet's blank cells would clear an event's venue name or description, and not when the columns are left out", async () => {
    const { app, db } = buildApp();
    await previewAndApply(app, {
      desiredState: {
        events: [editorEvent({ description: "High tea.", venueName: "The Glasshouse" })],
        families: [],
      },
    });
    const warningsFor = async (header: string, row: string) => {
      const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: [header, row].join("\n"),
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { warnings: string[] }).warnings;
    };

    expect(
      await warningsFor(
        "Event Name,Start,Timezone,Location,Address",
        "Kitchen Tea,2026-11-20T16:00,Australia/Sydney,,124 Sample Avenue",
      ),
    ).toEqual(['Event "Kitchen Tea" would lose its venue name.']);
    expect(
      await warningsFor(
        "Event Name,Start,Timezone,Location,Address,Description",
        "Kitchen Tea,2026-11-20T16:00,Australia/Sydney,,124 Sample Avenue,",
      ),
    ).toEqual(['Event "Kitchen Tea" would lose its venue name and description.']);
    expect(
      await warningsFor(
        "Event Name,Start,Timezone,Location,Address,Description",
        "Kitchen Tea,2026-11-20T16:00,Australia/Sydney,The Glasshouse,124 Sample Avenue,",
      ),
    ).toEqual(['Event "Kitchen Tea" would lose its description.']);
    expect(
      await warningsFor(
        "Event Name,Start,Timezone,Address",
        "Kitchen Tea,2026-11-20T16:00,Australia/Sydney,124 Sample Avenue",
      ),
    ).toEqual([]);

    await previewAndApply(app, {
      desiredState: {
        events: [editorEvent({ id: stored(db)[0]!.id, description: "", venueName: null })],
        families: [],
      },
    });
    expect(
      await warningsFor(
        "Event Name,Start,Timezone,Location,Address,Description",
        "Kitchen Tea,2026-11-20T16:00,Australia/Sydney,,124 Sample Avenue,",
      ),
    ).toEqual([]);
  });

  it("keeps the editor's location: null in the change it stores", async () => {
    const { app, r2 } = buildApp();
    const res = await editorPreview(app, {
      desiredState: { events: [editorEvent({ venueName: "The Glasshouse" })], families: [] },
      scope: "events",
    });
    expect(res.status).toBe(200);
    const changes = [...r2._store.values()]
      .filter((text) => text !== "")
      .map((text) => JSON.parse(text) as { events: object[] });
    expect(changes).toHaveLength(1);
    expect(changes[0]!.events[0]).toHaveProperty("location", null);
  });
});

describe("an event's run of show, getting-there notes and guest policy", () => {
  const editorEvent = (extra: object = {}) => ({
    name: "Kitchen Tea",
    startAt: "2026-11-20T16:00:00+11:00",
    endAt: "",
    timezone: "Australia/Sydney",
    location: null,
    description: "",
    venueName: null,
    address: null,
    dressCodeDescription: null,
    dressCodePalette: [],
    pinterestUrl: null,
    mapsUrl: null,
    sortOrder: 0,
    ...extra,
  });
  const RUN = [
    { time: "17:15", label: "Speeches" },
    { time: "16:00", label: "Tea is poured" },
    { time: "16:45", label: "Garden games" },
  ];
  const DETAILS = {
    runOfShow: RUN,
    gettingThere: "Park on Sample Lane.\nThe gate is on the left.",
    childrenPolicy: "adults_only",
    plusOnePolicy: "welcome",
    guestPolicyNote: "Hats encouraged.",
  };

  async function preview(app: ReturnType<typeof buildApp>["app"], eventsBody: object[]) {
    const res = await editorPreview(app, {
      desiredState: { events: eventsBody, families: [] },
      scope: "events",
    });
    expect(res.status).toBe(200);
    return (await res.json()) as {
      changeId: string;
      warnings: string[];
      plan: {
        eventCreates: { event: Record<string, unknown> }[];
        eventUpdates: { event: Record<string, unknown> }[];
      };
    };
  }

  async function previewAndApply(app: ReturnType<typeof buildApp>["app"], eventsBody: object[]) {
    const json = await preview(app, eventsBody);
    const apply = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: json.changeId });
    expect(apply.status).toBe(200);
    return json;
  }

  const row = (db: ReturnType<typeof buildApp>["db"]) =>
    db
      .select({
        id: events.id,
        gettingThere: events.gettingThere,
        childrenPolicy: events.childrenPolicy,
        plusOnePolicy: events.plusOnePolicy,
        guestPolicyNote: events.guestPolicyNote,
        dressCodeDescription: events.dressCodeDescription,
      })
      .from(events)
      .all()[0]!;
  const items = (db: ReturnType<typeof buildApp>["db"]) =>
    db
      .select({
        eventId: runOfShowItems.eventId,
        weddingId: runOfShowItems.weddingId,
        sortOrder: runOfShowItems.sortOrder,
        time: runOfShowItems.time,
        label: runOfShowItems.label,
      })
      .from(runOfShowItems)
      .orderBy(runOfShowItems.eventId, runOfShowItems.sortOrder)
      .all();

  it("stores all three on an event the editor creates, and the preview's plan carries them", async () => {
    const { app, db } = buildApp();
    const created = await previewAndApply(app, [editorEvent(DETAILS)]);
    expect(created.plan.eventCreates[0]!.event).toMatchObject(DETAILS);
    expect(row(db)).toMatchObject({
      gettingThere: DETAILS.gettingThere,
      childrenPolicy: "adults_only",
      plusOnePolicy: "welcome",
      guestPolicyNote: "Hats encouraged.",
    });
    const { id } = row(db);
    expect(items(db)).toEqual(
      RUN.map((item, sortOrder) => ({
        eventId: id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        sortOrder,
        ...item,
      })),
    );
  });

  it("keeps all three when an older host's save carries none of them", async () => {
    const { app, db } = buildApp();
    await previewAndApply(app, [editorEvent(DETAILS)]);
    const { id } = row(db);
    const older = editorEvent({ id, dressCodeDescription: "Garden party" }) as Record<
      string,
      unknown
    >;
    delete older.description;
    delete older.venueName;
    const recorded = recordStatements(db);
    const olderPreview = await preview(app, [older]);
    expect(recorded.filter((s) => s.sql.includes("run_of_show_items"))).toEqual([]);
    const apply = await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId: olderPreview.changeId,
    });
    expect(apply.status).toBe(200);
    expect(row(db)).toMatchObject({
      dressCodeDescription: "Garden party",
      gettingThere: DETAILS.gettingThere,
      childrenPolicy: "adults_only",
      plusOnePolicy: "welcome",
      guestPolicyNote: "Hats encouraged.",
    });
    expect(items(db).map((i) => i.label)).toEqual(RUN.map((i) => i.label));
  });

  it("writes no run-of-show statement for a save that leaves the list as it is", async () => {
    const { app, db } = buildApp();
    await previewAndApply(app, [editorEvent(DETAILS)]);
    const { id } = row(db);
    const unchanged = await preview(app, [
      editorEvent({ ...DETAILS, id, dressCodeDescription: "Garden party" }),
    ]);
    expect(unchanged.plan.eventUpdates[0]!.event).not.toHaveProperty("runOfShow");
    const recorded = recordStatements(db);
    const apply = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: unchanged.changeId });
    expect(apply.status).toBe(200);
    expect(
      recorded.filter((s) => /^\s*(insert|delete)\b[^;]*run_of_show_items/i.test(s.sql)),
    ).toEqual([]);

    await previewAndApply(app, [
      editorEvent({
        ...DETAILS,
        id,
        runOfShow: [
          { time: "16:05", label: "Tea is poured" },
          { time: "17:15", label: "Speeches" },
        ],
      }),
    ]);
    expect(items(db).map(({ sortOrder, time, label }) => ({ sortOrder, time, label }))).toEqual([
      { sortOrder: 0, time: "16:05", label: "Tea is poured" },
      { sortOrder: 1, time: "17:15", label: "Speeches" },
    ]);

    const stored = () => items(db).map(({ time, label }) => `${time} ${label}`);
    await previewAndApply(app, [
      editorEvent({
        ...DETAILS,
        id,
        childrenPolicy: "children_welcome",
        plusOnePolicy: "by_invitation",
        runOfShow: [
          { time: "16:10", label: "Tea is poured" },
          { time: "17:15", label: "Speeches" },
        ],
      }),
    ]);
    expect(stored()).toEqual(["16:10 Tea is poured", "17:15 Speeches"]);
    expect(row(db)).toMatchObject({
      childrenPolicy: "children_welcome",
      plusOnePolicy: "by_invitation",
    });
    await previewAndApply(app, [
      editorEvent({
        ...DETAILS,
        id,
        runOfShow: [
          { time: "16:10", label: "Tea is served" },
          { time: "17:15", label: "Speeches" },
        ],
      }),
    ]);
    expect(stored()).toEqual(["16:10 Tea is served", "17:15 Speeches"]);
  });

  it("stores editor text as a sheet would, so its download re-imports unchanged", async () => {
    const { app, db } = buildApp();
    await previewAndApply(app, [
      editorEvent({
        description: " High tea on the lawn. ",
        venueName: "   ",
        runOfShow: [{ time: "16:00", label: " Tea is poured " }],
        gettingThere: "   ",
        guestPolicyNote: "",
      }),
    ]);
    expect(row(db)).toMatchObject({ gettingThere: null, guestPolicyNote: null });
    expect(items(db).map((i) => i.label)).toEqual(["Tea is poured"]);
    const [stored] = db
      .select({ description: events.description, venueName: events.venueName })
      .from(events)
      .all();
    expect(stored).toEqual({ description: "High tea on the lawn.", venueName: null });

    const download = await ownerGet(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/export/events.csv`,
    );
    expect(download.status).toBe(200);
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: await download.text(),
    });
    expect(res.status).toBe(200);
    const reupload = (await res.json()) as { changeId: string; warnings: string[] };
    expect(reupload.warnings).toEqual([]);
    const recorded = recordStatements(db);
    const apply = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: reupload.changeId });
    expect(apply.status).toBe(200);
    expect(
      recorded.filter((s) => /^\s*(insert|delete)\b[^;]*run_of_show_items/i.test(s.sql)),
    ).toEqual([]);
  });

  it("reads the stored lists when any event states one, and keeps an event's it leaves out", async () => {
    const { app, db } = buildApp();
    await previewAndApply(app, [
      editorEvent(DETAILS),
      editorEvent({
        name: "Reception",
        sortOrder: 1,
        runOfShow: [{ time: "18:00", label: "Doors" }],
      }),
    ]);
    const ids = db.select({ id: events.id, name: events.name }).from(events).all();
    const idOf = (name: string) => ids.find((e) => e.name === name)!.id;
    const reception = editorEvent({
      id: idOf("Reception"),
      name: "Reception",
      sortOrder: 1,
    }) as Record<string, unknown>;
    delete reception.description;
    delete reception.venueName;
    const mixed = await preview(app, [
      editorEvent({ ...DETAILS, id: idOf("Kitchen Tea") }),
      reception,
    ]);
    expect(mixed.warnings).toEqual([]);
    const recorded = recordStatements(db);
    const apply = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: mixed.changeId });
    expect(apply.status).toBe(200);
    expect(
      recorded.filter((s) => /^\s*(insert|delete)\b[^;]*run_of_show_items/i.test(s.sql)),
    ).toEqual([]);
    expect(items(db).map((i) => i.label)).toEqual(
      expect.arrayContaining([...RUN.map((i) => i.label), "Doors"]),
    );
    expect(items(db)).toHaveLength(RUN.length + 1);
  });

  it("removes an event's run of show with the event", async () => {
    const { app, db } = buildApp();
    await previewAndApply(app, [
      editorEvent(DETAILS),
      editorEvent({ name: "Reception", runOfShow: [{ time: "18:00", label: "Doors" }] }),
    ]);
    const reception = db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.name, "Reception"))
      .all()[0]!;
    const kitchenTea = db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.name, "Kitchen Tea"))
      .all()[0]!;
    await previewAndApply(app, [editorEvent({ ...DETAILS, id: kitchenTea.id })]);
    expect(items(db).some((i) => i.eventId === reception.id)).toBe(false);
    expect(items(db)).toHaveLength(RUN.length);
  });

  describe("an editor value the sheet could not carry", () => {
    const over = "x".repeat(10_001);
    it.each([
      ["a time past the clock", { runOfShow: [{ time: "24:00", label: "Late" }] }],
      ["a 12-hour time", { runOfShow: [{ time: "4:00 pm", label: "Tea" }] }],
      ["a time without its leading zero", { runOfShow: [{ time: "4:00", label: "Tea" }] }],
      ["text before the time", { runOfShow: [{ time: "x16:00", label: "Tea" }] }],
      ["a third minute digit", { runOfShow: [{ time: "16:000", label: "Tea" }] }],
      ["a blank label", { runOfShow: [{ time: "16:00", label: "   " }] }],
      ["a label over 200 characters", { runOfShow: [{ time: "16:00", label: "x".repeat(201) }] }],
      [
        "a label holding a line break",
        { runOfShow: [{ time: "16:00", label: "Tea\n17:00 Cake" }] },
      ],
      [
        "41 items",
        { runOfShow: Array.from({ length: 41 }, () => ({ time: "16:00", label: "Tea" })) },
      ],
      ["getting-there notes over 10,000 characters", { gettingThere: over }],
      ["a guest policy note over 10,000 characters", { guestPolicyNote: over }],
      ["an unknown children preset", { childrenPolicy: "kids_ok" }],
      ["an unknown plus-one preset", { plusOnePolicy: "yes" }],
    ])("refuses %s, and stores nothing", async (_case, extra) => {
      const { app, db } = buildApp();
      const res = await editorPreview(app, {
        desiredState: { events: [editorEvent(extra)], families: [] },
        scope: "events",
      });
      expect(res.status).toBe(400);
      expect(db.select().from(imports).all()).toHaveLength(0);
    });

    it("takes every value at its cap", async () => {
      const { app } = buildApp();
      await preview(app, [
        editorEvent({
          runOfShow: Array.from({ length: 40 }, () => ({ time: "23:59", label: "x".repeat(200) })),
          gettingThere: over.slice(1),
          guestPolicyNote: over.slice(1),
        }),
      ]);
    });
  });

  it("warns when a change would clear any of them, and not when it says nothing about them", async () => {
    const { app, db } = buildApp();
    await previewAndApply(app, [editorEvent(DETAILS)]);
    const { id } = row(db);
    const cleared = await preview(app, [
      editorEvent({
        id,
        runOfShow: [],
        gettingThere: null,
        childrenPolicy: null,
        plusOnePolicy: null,
        guestPolicyNote: null,
      }),
    ]);
    expect(cleared.warnings).toEqual([
      'Event "Kitchen Tea" would lose its run of show, getting-there notes, children policy, plus-one policy and guest policy note.',
    ]);
    const { app: fresh, db: freshDb } = buildApp();
    await previewAndApply(fresh, [editorEvent()]);
    const { id: bare } = row(freshDb);
    expect((await preview(fresh, [editorEvent({ id: bare, runOfShow: [] })])).warnings).toEqual([]);

    const sheetWarnings = async (header: string, cells: string) => {
      const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: [header, `Kitchen Tea,2026-11-20T16:00,Australia/Sydney${cells}`].join("\n"),
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { warnings: string[] }).warnings;
    };
    expect(
      await sheetWarnings("Event Name,Start,Timezone,Run of Show,Plus-Ones", ",,Welcome"),
    ).toEqual(['Event "Kitchen Tea" would lose its run of show.']);
    expect(await sheetWarnings("Event Name,Start,Timezone", "")).toEqual([]);
    expect(
      await sheetWarnings(
        "Event Name,Start,Timezone,Run of Show,Getting There,Children,Plus-Ones,Guest Policy Note",
        `,"17:15 Speeches\n16:00 Tea is poured\n16:45 Garden games",Park on Sample Lane.,Adults only,Welcome,Hats encouraged.`,
      ),
    ).toEqual([]);
  });
});

describe("an editor draft is bounded in events and households", () => {
  const event = (i: number) => ({
    name: `Event ${i}`,
    startAt: "2026-09-18T16:00:00+10:00",
    endAt: "",
    timezone: "Australia/Sydney",
    location: null,
    address: null,
    dressCodeDescription: null,
    dressCodePalette: [],
    pinterestUrl: null,
    mapsUrl: null,
    sortOrder: i,
  });

  it(`400s a schedule of more than ${MAX_EVENTS} events`, async () => {
    const { app } = buildApp();
    const schedule = Array.from({ length: MAX_EVENTS + 1 }, (_, i) => event(i));
    const res = await editorPreview(app, {
      desiredState: { events: schedule, families: [] },
      scope: "events",
    });
    expect(res.status).toBe(400);

    const atCap = await editorPreview(app, {
      desiredState: { events: schedule.slice(0, MAX_EVENTS), families: [] },
      scope: "events",
    });
    expect(atCap.status).toBe(200);
  });

  it(`400s a guests save carrying more than ${MAX_EVENTS} events`, async () => {
    const { app } = buildApp();
    const schedule = Array.from({ length: MAX_EVENTS + 1 }, (_, i) => event(i));
    const res = await editorPreview(app, {
      desiredState: { events: schedule, families: [] },
      scope: "guests",
    });
    expect(res.status).toBe(400);

    const atCap = await editorPreview(app, {
      desiredState: { events: schedule.slice(0, MAX_EVENTS), families: [] },
      scope: "guests",
    });
    expect(atCap.status).toBe(200);
  });

  it(`400s more than ${MAX_ROWS} households`, async () => {
    const { app } = buildApp();
    const households = Array.from({ length: MAX_ROWS + 1 }, (_, i) => ({
      familyName: `F${i}`,
      guests: [],
    }));
    const res = await editorPreview(app, {
      desiredState: { events: [], families: households },
      scope: "guests",
    });
    expect(res.status).toBe(400);

    const atCap = await editorPreview(app, {
      desiredState: { events: [], families: households.slice(0, MAX_ROWS) },
      scope: "guests",
    });
    expect(atCap.status).toBe(200);
  });
});

describe("POST /changes/preview + /apply — single-sheet uploads", () => {
  async function seedBothSheets(app: ReturnType<typeof buildApp>["app"]) {
    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await previewRes.json()) as { changeId: string };
    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(200);
  }

  async function previewAndApply(
    app: ReturnType<typeof buildApp>["app"],
    body: Record<string, unknown>,
  ) {
    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, body);
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      changeId: string;
      scope: string;
      plan: Record<string, unknown[]>;
    };
    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: preview.changeId });
    expect(applyRes.status).toBe(200);
    return { preview, summary: ((await applyRes.json()) as { summary: unknown }).summary };
  }

  const EVENTS_ONLY_CSV = [
    "Event Name,Start,End,Timezone,Location,Address,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL",
    "Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,Home,12 Banksia,Bright,,,",
    "Reception,2026-09-20T16:00:00+10:00,2026-09-20T18:00:00+10:00,Australia/Sydney,Garden,,Formal,,,",
    "Sangeet,2026-09-19T18:00:00+10:00,2026-09-19T23:00:00+10:00,Australia/Sydney,Hall,,Festive,,,",
  ].join("\n");

  it("events-only: reconciles the schedule and leaves households, guests and their invites intact", async () => {
    const { app, db } = buildApp();
    await seedBothSheets(app);
    const linksBefore = db.select().from(guestEvents).all().length;
    expect(linksBefore).toBeGreaterThan(0);

    const { preview } = await previewAndApply(app, { eventsCsv: EVENTS_ONLY_CSV });

    expect(preview.scope).toBe("events");
    expect(preview.plan.familyRemoves).toHaveLength(0);
    expect(preview.plan.guestRemoves).toHaveLength(0);
    expect(preview.plan.familyCreates).toHaveLength(0);
    expect(preview.plan.eventCreates).toHaveLength(1);

    expect(db.select().from(events).all()).toHaveLength(3);
    expect(db.select().from(families).all()).toHaveLength(2);
    expect(db.select().from(guests).all()).toHaveLength(2);
    expect(db.select().from(guestEvents).all()).toHaveLength(linksBefore);
  });

  it("guests-only: reconciles households against the EXISTING schedule, leaving events untouched", async () => {
    const { app, db } = buildApp();
    await seedBothSheets(app);
    const eventIdsBefore = db
      .select()
      .from(events)
      .all()
      .map((e) => e.id)
      .toSorted();

    const guestsOnlyCsv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
      "1,Testfamily,Ada,Testfamily,yes,yes",
      "1,Testfamily,Cy,Testfamily,yes,yes",
      "2,Sampleton,Bo,Sampleton,yes,no",
    ].join("\n");

    const { preview } = await previewAndApply(app, { guestsCsv: guestsOnlyCsv });

    expect(preview.scope).toBe("guests");
    expect(preview.plan.eventCreates).toHaveLength(0);
    expect(preview.plan.eventUpdates).toHaveLength(0);
    expect(preview.plan.eventRemoves).toHaveLength(0);

    expect(
      db
        .select()
        .from(events)
        .all()
        .map((e) => e.id)
        .toSorted(),
    ).toEqual(eventIdsBefore);
    expect(db.select().from(guests).all()).toHaveLength(3);
    const bo = db
      .select()
      .from(guests)
      .all()
      .find((g) => g.firstName === "Bo")!;
    expect(db.select().from(guestEvents).where(eq(guestEvents.guestId, bo.id)).all()).toHaveLength(
      1,
    );
  });

  it("events-only never removes households, even with the removeManual toggle on", async () => {
    const { app, db } = buildApp();
    await seedBothSheets(app);

    await previewAndApply(app, { eventsCsv: EVENTS_ONLY_CSV, removeManual: true });

    expect(db.select().from(families).all()).toHaveLength(2);
    expect(db.select().from(guests).all()).toHaveLength(2);
  });

  it("a guests-only sheet naming an event that does not exist is a 422, not a silent drop", async () => {
    const { app } = buildApp();
    await seedBothSheets(app);

    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Sangeet",
        "1,Testfamily,Ada,Testfamily,yes,yes",
      ].join("\n"),
    });
    expect(res.status).toBe(422);
    expect((await res.json()) as { error: string; column: string }).toMatchObject({
      error: "Unmatched event column",
      column: "Sangeet",
    });
  });

  it("400s a spreadsheet body carrying neither sheet", async () => {
    const { app } = buildApp();
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, { removeManual: true });
    expect(res.status).toBe(400);
  });

  it("a legacy row with no stored scope applies as 'both' (the safe default)", async () => {
    const { app, db } = buildApp();
    await seedBothSheets(app);

    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await previewRes.json()) as { changeId: string };

    const [row] = db.select().from(imports).where(eq(imports.id, changeId)).all();
    const summary = JSON.parse(row!.summary) as Record<string, unknown>;
    delete summary.scope;
    db.update(imports)
      .set({ summary: JSON.stringify(summary) })
      .where(eq(imports.id, changeId))
      .run();

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(200);
    expect(db.select().from(events).all()).toHaveLength(2);
    expect(db.select().from(families).all()).toHaveLength(2);
  });

  it("a guests-only apply re-reads the schedule LIVE, not from the preview snapshot", async () => {
    const { app, db } = buildApp();
    await seedBothSheets(app);

    const guestsOnlyCsv = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
      "1,Testfamily,Ada,Testfamily,yes,yes",
    ].join("\n");
    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      guestsCsv: guestsOnlyCsv,
    });
    expect(previewRes.status).toBe(200);
    const { changeId } = (await previewRes.json()) as { changeId: string };

    const [mehndi] = db.select().from(events).where(eq(events.name, "Mehndi")).all();
    db.delete(events).where(eq(events.id, mehndi!.id)).run();

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(422);
    expect(await applyRes.json()).toMatchObject({
      error: "Unmatched event column",
      column: "Mehndi",
      sheet: "guests",
    });
  });

  it("a guests-only upload works on a wedding with no events yet", async () => {
    const { app } = buildApp();
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name",
        "1,Testfamily,Ada,Testfamily",
      ].join("\n"),
    });
    expect(res.status).toBe(200);
    const preview = (await res.json()) as { scope: string; plan: Record<string, unknown[]> };
    expect(preview.scope).toBe("guests");
    expect(preview.plan.familyCreates).toHaveLength(1);
  });

  it("hydration tolerates live event rows the upload parser would reject", async () => {
    const { app, db } = buildApp();
    await seedBothSheets(app);

    db.update(events).set({ address: "-12 Banksia Lane" }).where(eq(events.name, "Mehndi")).run();

    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
        "1,Testfamily,Ada,Testfamily,yes,yes",
      ].join("\n"),
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as { scope: string }).toMatchObject({ scope: "guests" });
  });

  it("refuses a household-only row in an upload — only a revert reads those", async () => {
    const { app } = buildApp();
    await seedBothSheets(app);
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Mehndi,Reception,Family Code,Guest ID",
        "fam_empty,Emptyhouse,,,,,,EMPTY-0001,",
      ].join("\n"),
    });
    expect(res.status).toBe(422);
    expect(await jsonBody(res)).toMatchObject({
      reason: "Guest First Name is required",
      sheet: "guests",
    });
  });

  it("reverts a single-sheet change from its (always full) before-image", async () => {
    const { app, db } = buildApp();
    await seedBothSheets(app);

    const { preview } = await previewAndApply(app, { eventsCsv: EVENTS_ONLY_CSV });
    expect(db.select().from(events).all()).toHaveLength(3);

    const revertRes = await ownerPost(app, `${CHANGES_BASE}/revert`, {
      changeId: preview.changeId,
    });
    expect(revertRes.status).toBe(200);
    expect(db.select().from(events).all()).toHaveLength(2);
    expect(db.select().from(families).all()).toHaveLength(2);
    expect(db.select().from(guests).all()).toHaveLength(2);
  });
});

describe("POST /changes/preview — parse errors locate the problem", () => {
  it("422s formula injection with cell coords and no cell contents", async () => {
    const { app } = buildApp();
    const evil = [
      "Event Name,Start,End,Timezone,Location,Address,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL",
      "=cmd|',2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,,,,,,",
    ].join("\n");

    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: evil,
      guestsCsv: GUESTS_CSV,
    });

    expect(res.status).toBe(422);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.row).toBe(2);
    expect(body.column).toBe(1);
    expect(JSON.stringify(body)).not.toContain("cmd");
    expect(JSON.stringify(body)).not.toContain("=cmd");
  });

  it("reports reason + row + column + sheet for a bad timestamp", async () => {
    const { app } = buildApp();
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: [
        "Event Name,Start,End,Timezone,Location,Address,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL",
        "Mehndi,18/09/2026 16:00,,Australia/Sydney,,,,,,",
      ].join("\n"),
    });

    expect(res.status).toBe(422);
    expect(await jsonBody(res)).toEqual({
      error: "Malformed spreadsheet",
      reason: "Start must be an ISO-8601 timestamp",
      row: 2,
      column: 2,
      sheet: "events",
    });
  });

  it("says WHICH sheet failed when both were uploaded", async () => {
    const { app } = buildApp();
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
        "1,Testfamily,,Testfamily,yes,yes",
      ].join("\n"),
    });

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      reason: "Guest First Name is required",
      sheet: "guests",
      row: 2,
    });
  });

  it("names the missing column and its sheet", async () => {
    const { app } = buildApp();
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: ["Event Name,Start", "Mehndi,2026-09-18T16:00:00+10:00"].join("\n"),
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: "Missing required column",
      column: "Timezone",
      sheet: "events",
    });
  });

  it("accepts a sheet saved with a UTF-8 BOM (Excel's default)", async () => {
    const { app, db } = buildApp();
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: `﻿${EVENTS_CSV}`,
    });
    expect(res.status).toBe(200);
    const preview = (await res.json()) as { plan: { eventCreates: unknown[] } };
    expect(preview.plan.eventCreates).toHaveLength(2);
    expect(db.select().from(events).all()).toHaveLength(0);
  });

  it("reports null coordinates for a whole-file failure (no Error.column bleed)", async () => {
    const { app } = buildApp();
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, { eventsCsv: "" });
    expect(res.status).toBe(422);
    expect(await jsonBody(res)).toEqual({
      error: "Malformed spreadsheet",
      reason: "empty events sheet",
      row: null,
      column: null,
      sheet: "events",
    });
  });

  it("apply reports the same located body as preview, not a bare error", async () => {
    const { app, db, r2 } = buildApp();

    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, { eventsCsv: EVENTS_CSV });
    const { changeId } = (await previewRes.json()) as { changeId: string };
    const [row] = db.select().from(imports).where(eq(imports.id, changeId)).all();
    await r2.put(
      row!.eventsR2Key,
      [
        "Event Name,Start,End,Timezone,Location,Address,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL",
        "Mehndi,18/09/2026 16:00,,Australia/Sydney,,,,,,",
      ].join("\n"),
    );

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(422);
    expect(await jsonBody(applyRes)).toEqual({
      error: "Malformed spreadsheet",
      reason: "Start must be an ISO-8601 timestamp",
      row: 2,
      column: 2,
      sheet: "events",
    });
  });
});

describe("POST /changes/preview + /apply — editor (DesiredState JSON) front door", () => {
  const desiredState = {
    events: [
      {
        name: "Mehndi",
        startAt: "2026-09-18T16:00:00+10:00",
        endAt: "",
        timezone: "Australia/Sydney",
        location: null,
        address: null,
        dressCodeDescription: null,
        dressCodePalette: [],
        pinterestUrl: null,
        mapsUrl: null,
        sortOrder: 0,
      },
    ],
    families: [
      {
        publicId: "EDIT-FAM-0001",
        familyName: "Editorhousehold",
        guests: [
          {
            firstName: "Nia",
            lastName: "Editorhousehold",
            nickname: null,
            eventNames: ["Mehndi"],
          },
        ],
      },
    ],
  };

  it("previews then applies an editor DesiredState draft", async () => {
    const { app, db } = buildApp();

    const previewRes = await editorPreview(app, { desiredState });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      changeId: string;
      plan: { warnings: unknown[] };
    };

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: preview.changeId });
    expect(applyRes.status).toBe(200);
    expect(db.select().from(events).all()).toHaveLength(1);
    expect(db.select().from(families).all()).toHaveLength(1);
    expect(db.select().from(guests).all()).toHaveLength(1);

    const listRes = await ownerGet(app, `${CHANGES_BASE}/list`);
    const list = (await listRes.json()) as { imports: Array<{ kind: string; status: string }> };
    expect(list.imports[0]!.kind).toBe("editor");
    expect(list.imports[0]!.status).toBe("applied");
  });

  it("editor DesiredState manages everything shown — removes a household not in the draft", async () => {
    const { app, db } = buildApp();

    const seed = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId: ((await seed.json()) as { changeId: string }).changeId,
    });
    expect(db.select().from(families).all()).toHaveLength(2);

    const preview = await editorPreview(app, { desiredState });
    await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId: ((await preview.json()) as { changeId: string }).changeId,
    });

    const remaining = db.select().from(families).all();
    expect(remaining.map((f) => f.familyName)).toEqual(["Editorhousehold"]);
  });

  it("rejects a blank household name at the schema boundary (400)", async () => {
    const { app } = buildApp();
    const blankName = {
      ...desiredState,
      families: [{ ...desiredState.families[0]!, familyName: "   " }],
    };
    const res = await editorPreview(app, { desiredState: blankName });
    expect(res.status).toBe(400);
  });

  it("rejects a household name over 10,000 characters, and takes one of 10,000", async () => {
    const { app } = buildApp();
    const named = (familyName: string) => ({
      ...desiredState,
      families: [{ ...desiredState.families[0]!, familyName }],
    });
    expect((await editorPreview(app, { desiredState: named("x".repeat(10_001)) })).status).toBe(
      400,
    );
    expect((await editorPreview(app, { desiredState: named("x".repeat(10_000)) })).status).toBe(
      200,
    );
  });

  describe("an editor value over 10,000 characters", () => {
    const over = "x".repeat(10_001);
    const event = desiredState.events[0]!;
    const family = desiredState.families[0]!;
    const guest = family.guests[0]!;
    const withEvent = (patch: object) => ({ events: [{ ...event, ...patch }], families: [] });
    const withGuest = (patch: object) => ({
      ...desiredState,
      families: [{ ...family, guests: [{ ...guest, ...patch }] }],
    });
    it.each([
      ["the event name", withEvent({ name: over })],
      ["the start", withEvent({ startAt: over })],
      ["the end", withEvent({ endAt: over })],
      ["the timezone", withEvent({ timezone: over })],
      ["the address", withEvent({ address: over })],
      ["the dress code description", withEvent({ dressCodeDescription: over })],
      ["a swatch name", withEvent({ dressCodePalette: [{ name: over, color: "#1f6f50" }] })],
      [
        "a swatch colour",
        withEvent({
          dressCodePalette: [{ name: "Emerald", color: `#1f6f50${" ".repeat(10_001)}` }],
        }),
      ],
      ["the Pinterest link", withEvent({ pinterestUrl: `https://pinterest.test/${over}` })],
      ["the maps link", withEvent({ mapsUrl: `https://maps.test/${over}` })],
      ["the household code", { ...desiredState, families: [{ ...family, publicId: over }] }],
      ["a first name", withGuest({ firstName: over })],
      ["a last name", withGuest({ lastName: over })],
      ["a nickname", withGuest({ nickname: over })],
    ])("is refused in %s, and nothing is stored", async (_field, body) => {
      const { app, db } = buildApp();
      const res = await editorPreview(app, { desiredState: body });
      expect(res.status).toBe(400);
      expect(db.select().from(imports).all()).toHaveLength(0);
    });
  });

  describe("an event's name, times and timezone", () => {
    const event = desiredState.events[0]!;
    const family = desiredState.families[0]!;
    const withEvent = (patch: object) => ({ events: [{ ...event, ...patch }], families: [] });
    const instant = "2026-11-14T15:00:00+11:00";

    it.each([
      ["a free-text start", { startAt: "1st Nov 2026" }],
      ["a start of TBD", { startAt: "TBD" }],
      ["a start with a date and no time", { startAt: "2026-11-01" }],
      ["a start with a space before it", { startAt: ` ${instant}` }],
      ["a start with a space after it", { startAt: `${instant} ` }],
      ["a start with no offset", { startAt: "2026-11-14T15:00" }],
      ["a start with seconds and no offset", { startAt: "2026-11-14T15:00:00" }],
      [
        "a start longer than a cell",
        { startAt: `2026-11-14T15:00:00.${"1".repeat(10_000)}+11:00` },
      ],
      ["a start the clock does not have", { startAt: "2026-13-40T99:99+11:00" }],
      ["a start with an offset of 24 hours", { startAt: "2026-11-14T15:00:00+24:00" }],
      ["a start with an offset of 60 minutes", { startAt: "2026-11-14T15:00:00+10:60" }],
      ["an end of TBD", { endAt: "TBD" }],
      ["an end with a date and no time", { endAt: "2026-11-01" }],
      ["an end of one space", { endAt: " " }],
      ["an end with a space before it", { endAt: " 2026-11-14T17:00:00+11:00" }],
      ["an end with no offset", { endAt: "2026-11-14T17:00" }],
      ["a blank timezone", { timezone: "" }],
      ["a timezone of spaces", { timezone: "  " }],
      ["an abbreviation for a timezone", { timezone: "AEST" }],
      ["a city for a timezone", { timezone: "Sydney" }],
      ["a fixed offset for a timezone", { timezone: "+10:00" }],
      ["a UTC offset for a timezone", { timezone: "UTC+10" }],
      ["a blank name", { name: "" }],
      ["a name of spaces", { name: "   " }],
    ])("refuses %s, and stores nothing", async (_case, patch) => {
      const { app, db } = buildApp();
      const res = await editorPreview(app, { desiredState: withEvent(patch) });
      expect(res.status).toBe(400);
      expect(await jsonBody(res)).toEqual({ error: "Missing or invalid fields" });
      expect(db.select().from(imports).all()).toHaveLength(0);
    });

    it.each([
      ["a start with no seconds", { startAt: "2026-11-14T15:00+11:00" }],
      ["an offset written without its colon", { startAt: "2026-11-14T15:00:00+1100" }],
      ["a start in UTC", { startAt: "2026-11-14T04:00:00Z" }],
      [
        "a start west of UTC",
        { startAt: "2026-11-14T15:00:00-05:00", timezone: "America/New_York" },
      ],
      ["an end", { endAt: "2026-11-14T17:00:00+11:00" }],
      ["a timezone in other letter case", { timezone: "australia/sydney" }],
      ["a name starting with a plus sign", { name: "+1 Drinks" }],
      ["a name starting with an equals sign", { name: "=Emptyhouse" }],
      ["a name of 10,000 characters", { name: "x".repeat(10_000) }],
    ])("takes %s", async (_case, patch) => {
      const { app } = buildApp();
      const res = await editorPreview(app, { desiredState: withEvent(patch) });
      expect(res.status).toBe(200);
    });

    it("refuses at apply a stored schedule change that no longer passes", async () => {
      const { app, db, r2 } = buildApp();
      const preview = await editorPreview(app, { desiredState: withEvent({}), scope: "events" });
      expect(preview.status).toBe(200);
      const { changeId } = (await preview.json()) as { changeId: string };
      const [row] = db.select().from(imports).where(eq(imports.id, changeId)).all();
      const stored = JSON.parse(r2._store.get(row!.eventsR2Key)!) as {
        events: Array<Record<string, unknown>>;
      };
      stored.events[0]!.startAt = "TBD";
      await r2.put(row!.eventsR2Key, JSON.stringify(stored));

      const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
      expect(res.status).toBe(400);
      expect(db.select().from(events).all()).toHaveLength(0);
    });

    it("takes a guests save whose event holds times and a zone it does not write", async () => {
      const { app, db } = buildApp();
      const draft = {
        events: [{ ...event, startAt: "TBD", endAt: "soon", timezone: "AEST" }],
        families: [{ ...family, guests: [{ ...family.guests[0]!, eventNames: [] }] }],
      };
      const preview = await editorPreview(app, { desiredState: draft, scope: "guests" });
      expect(preview.status).toBe(200);
      const { changeId } = (await preview.json()) as { changeId: string };
      const applied = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
      expect(applied.status).toBe(200);
      expect(db.select().from(families).all()).toHaveLength(1);
      expect(db.select().from(events).all()).toHaveLength(0);

      const asSchedule = await editorPreview(app, { desiredState: draft, scope: "events" });
      expect(asSchedule.status).toBe(400);
    });

    it("refuses a guests save carrying an event with no name", async () => {
      const { app } = buildApp();
      const logs = await captureLogs(async () => {
        const res = await editorPreview(app, {
          desiredState: { events: [{ ...event, name: "  " }], families: [] },
          scope: "guests",
        });
        expect(res.status).toBe(400);
      });
      expect(logs).toContain("change refused: an event field fails its rule");
      expect(logs).toContain('"fields":"name"');
    });

    it.each([["startAt"], ["endAt"], ["timezone"]])(
      "holds a guests save's event %s to the cell cap",
      async (field) => {
        const { app, db } = buildApp();
        const guestsSave = async (value: string) =>
          editorPreview(app, {
            desiredState: { events: [{ ...event, [field]: value }], families: [] },
            scope: "guests",
          });
        expect((await guestsSave("x".repeat(10_001))).status).toBe(400);
        expect(db.select().from(imports).all()).toHaveLength(0);
        expect((await guestsSave("x".repeat(10_000))).status).toBe(200);
      },
    );
  });

  describe("an event stored before these checks", () => {
    const LEGACY = {
      name: "",
      startAt: "2026-09-18T16:00",
      endAt: "2026-09-18T22:00",
      timezone: "AEST",
    };

    async function legacyWedding() {
      const built = buildApp();
      await seedSheets(built.app);
      const [mehndi] = built.db.select().from(events).where(eq(events.name, "Mehndi")).all();
      built.db.update(events).set(LEGACY).where(eq(events.id, mehndi!.id)).run();
      return { ...built, legacyId: mehndi!.id };
    }

    function scheduleSave(app: ReturnType<typeof buildApp>["app"], draftEvents: object[]) {
      return editorPreview(app, {
        desiredState: { events: draftEvents, families: [] },
        scope: "events",
      });
    }

    function storedRow(db: ReturnType<typeof buildApp>["db"], id: string) {
      const [row] = db
        .select({
          name: events.name,
          startAt: events.startAt,
          endAt: events.endAt,
          timezone: events.timezone,
          dressCodeDescription: events.dressCodeDescription,
          address: events.address,
        })
        .from(events)
        .where(eq(events.id, id))
        .all();
      return row!;
    }

    it("saves an edit to another of its fields, and keeps the values it had", async () => {
      const { app, db, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      const legacy = draft.events.find((e) => e.id === legacyId)!;
      legacy.dressCodeDescription = "Bright colours";

      await applyChange(app, await scheduleSave(app, draft.events));
      expect(storedRow(db, legacyId)).toMatchObject({
        ...LEGACY,
        dressCodeDescription: "Bright colours",
      });
    });

    it("saves an edit to another event", async () => {
      const { app, db, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      const other = draft.events.find((e) => e.id !== legacyId)!;
      other.address = "1 Garden Lane";

      await applyChange(app, await scheduleSave(app, draft.events));
      expect(storedRow(db, other.id).address).toBe("1 Garden Lane");
      expect(storedRow(db, legacyId)).toMatchObject(LEGACY);
    });

    it("saves the guest list", async () => {
      const { app, db, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      draft.families[0]!.guests[0]!.lastName = "Renamed";

      await applyChange(app, await editorPreview(app, { desiredState: draft, scope: "guests" }));
      expect(db.select().from(guests).where(eq(guests.lastName, "Renamed")).all()).toHaveLength(1);
      expect(storedRow(db, legacyId)).toMatchObject(LEGACY);
    });

    it.each([
      ["its Start, to another time with no offset", { startAt: "2026-09-18T17:00" }],
      ["its End, to free text", { endAt: "late" }],
      ["its blank name, to spaces", { name: "   " }],
      ["its zone, to another zone that does not resolve", { timezone: "Sydney" }],
    ])("refuses a change to %s, and stores nothing", async (_case, patch) => {
      const { app, db, r2, legacyId } = await legacyWedding();
      const changesBefore = db.select().from(imports).all().length;
      const objectsBefore = r2._store.size;
      const draft = draftFromDb(db);
      Object.assign(
        draft.events.find((e) => e.id === legacyId)!,
        patch,
      );

      const res = await scheduleSave(app, draft.events);
      expect(res.status).toBe(400);
      expect(await jsonBody(res)).toEqual({ error: "Missing or invalid fields" });
      expect(db.select().from(imports).all()).toHaveLength(changesBefore);
      expect(r2._store.size).toBe(objectsBefore);
      expect(storedRow(db, legacyId)).toMatchObject(LEGACY);
    });

    it.each([
      [
        "its Start, with a zone that resolves",
        { startAt: "2026-09-18T16:00:00+10:00", timezone: "Australia/Brisbane" },
      ],
      [
        "its End, with a zone that resolves",
        { endAt: "2026-09-18T22:00:00+10:00", timezone: "Australia/Brisbane" },
      ],
      ["its End, by clearing it", { endAt: "" }],
      ["its name", { name: "Mehndi" }],
      ["its zone", { timezone: "Australia/Sydney" }],
    ])("saves a fix to %s, and keeps the rest as stored", async (_case, patch) => {
      const { app, db, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      Object.assign(
        draft.events.find((e) => e.id === legacyId)!,
        patch,
      );

      await applyChange(app, await scheduleSave(app, draft.events));
      expect(storedRow(db, legacyId)).toMatchObject({ ...LEGACY, ...patch });
    });

    it.each([
      ["its Start", { startAt: "2026-09-18T16:00:00+10:00" }],
      ["its End", { endAt: "2026-09-18T22:00:00+00:00" }],
    ])("refuses a fix to %s while its zone does not resolve", async (_case, patch) => {
      const { app, db, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      Object.assign(
        draft.events.find((e) => e.id === legacyId)!,
        patch,
      );

      const res = await scheduleSave(app, draft.events);
      expect(res.status).toBe(400);
      expect(storedRow(db, legacyId)).toMatchObject(LEGACY);
    });

    it("tells a stale draft to reload before it refuses a field the draft changed", async () => {
      const { app, db, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      Object.assign(
        draft.events.find((e) => e.id === legacyId)!,
        { name: "   " },
      );
      db.delete(events).where(eq(events.name, "Reception")).run();

      const res = await scheduleSave(app, draft.events);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { reason: string }).reason).toBe("stale_draft");
    });

    it.each([
      ["no name", { name: "" }],
      ["a Start with no offset", { startAt: LEGACY.startAt }],
      ["an End with no offset", { endAt: LEGACY.endAt }],
      ["a zone that does not resolve", { timezone: LEGACY.timezone }],
    ])("refuses a new event with %s, though a stored one holds it", async (_case, patch) => {
      const { app, db } = await legacyWedding();
      const draft = draftFromDb(db);
      const added = {
        ...draft.events.find((e) => e.name === "Reception")!,
        id: undefined,
        name: "Sangeet",
        sortOrder: draft.events.length,
        ...patch,
      };

      const res = await scheduleSave(app, [...draft.events, added]);
      expect(res.status).toBe(400);
    });

    it("refuses a second event claiming its id with the values it holds", async () => {
      const { app, db, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      const legacy = draft.events.find((e) => e.id === legacyId)!;
      const copy = { ...legacy, name: "Mehndi again", sortOrder: draft.events.length };

      const res = await scheduleSave(app, [...draft.events, copy]);
      expect(res.status).toBe(400);
    });

    it("refuses at apply a stored draft changed to a value the checks refuse", async () => {
      const { app, db, r2, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      draft.events.find((e) => e.id === legacyId)!.dressCodeDescription = "Bright colours";
      const preview = await scheduleSave(app, draft.events);
      expect(preview.status).toBe(200);
      const { changeId } = (await preview.json()) as { changeId: string };
      const [row] = db.select().from(imports).where(eq(imports.id, changeId)).all();
      const stored = JSON.parse(r2._store.get(row!.eventsR2Key)!) as {
        events: Array<Record<string, unknown>>;
      };
      stored.events.find((e) => e.id === legacyId)!.startAt = "2026-09-18T17:00";
      await r2.put(row!.eventsR2Key, JSON.stringify(stored));

      const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
      expect(res.status).toBe(400);
      expect(await jsonBody(res)).toEqual({ error: "Missing or invalid fields" });
      expect(storedRow(db, legacyId)).toMatchObject({ ...LEGACY, dressCodeDescription: "Bright" });
    });

    it("saves a new event beside it, and logs a refusal by field name only", async () => {
      const { app, db } = await legacyWedding();
      const draft = draftFromDb(db);
      const reception = draft.events.find((e) => e.name === "Reception")!;
      const added = {
        ...reception,
        id: undefined,
        name: "Sangeet",
        sortOrder: draft.events.length,
      };
      await applyChange(app, await scheduleSave(app, [...draft.events, added]));
      expect(db.select().from(events).where(eq(events.name, "Sangeet")).all()).toHaveLength(1);

      const logs = await captureLogs(async () => {
        const bad = { ...added, name: "Haldi", startAt: "Saturday at four", timezone: "AEST" };
        const res = await scheduleSave(app, [...draftFromDb(db).events, bad]);
        expect(res.status).toBe(400);
      });
      expect(logs).toContain("change refused: an event field fails its rule");
      expect(logs).toContain("startAt,timezone");
      expect(logs).not.toContain("Saturday at four");
      expect(logs).not.toContain("AEST");
    });

    function commitFixBehind(db: ReturnType<typeof buildApp>["db"], legacyId: string) {
      db.update(events)
        .set({ startAt: "2026-09-18T16:00:00+10:00" })
        .where(eq(events.id, legacyId))
        .run();
      const [wedding] = db
        .select({ rev: weddings.changeRev })
        .from(weddings)
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        .all();
      db.update(weddings)
        .set({ changeRev: wedding!.rev + 1 })
        .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
        .run();
    }

    it("tells the editor to reload when another change lands between the head read and the rows read", async () => {
      const { app, db, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      beforeStatement(db, / from "events" /, () => commitFixBehind(db, legacyId));

      const res = await scheduleSave(app, draft.events);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { reason: string }).reason).toBe("stale_draft");
    });

    it("answers head_moved at apply when another change lands before its rows read", async () => {
      const { app, db, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      draft.events.find((e) => e.id === legacyId)!.dressCodeDescription = "Bright colours";
      const preview = await scheduleSave(app, draft.events);
      expect(preview.status).toBe(200);
      const { changeId } = (await preview.json()) as { changeId: string };
      beforeStatement(db, / from "events" /, () => commitFixBehind(db, legacyId));

      const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
      expect(res.status).toBe(409);
      const body = (await res.json()) as {
        reason: string;
        baseRevision: string;
        currentRevision: string;
      };
      expect(body.reason).toBe("head_moved");
      expect(Number(body.currentRevision)).toBe(Number(body.baseRevision) + 1);
    });

    it("tells the editor to reload when another change holds the wedding as the rows are read", async () => {
      const { app, db, legacyId } = await legacyWedding();
      const draft = draftFromDb(db);
      beforeStatement(db, / from "events" /, () => {
        db.update(events)
          .set({ startAt: "2026-09-18T16:00:00+10:00" })
          .where(eq(events.id, legacyId))
          .run();
        db.update(weddings)
          .set({
            changeClaim: "another-change",
            changeClaimedAt: Temporal.Now.instant().epochMilliseconds,
          })
          .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
          .run();
      });

      const res = await scheduleSave(app, draft.events);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { reason: string }).reason).toBe("stale_draft");
    });

    it("answers head_moved before it holds a field, when another save fixed the row first", async () => {
      const { app, db, legacyId } = await legacyWedding();
      const first = draftFromDb(db);
      first.events.find((e) => e.id === legacyId)!.dressCodeDescription = "Bright colours";
      const pending = await scheduleSave(app, first.events);
      expect(pending.status).toBe(200);
      const { changeId } = (await pending.json()) as { changeId: string };

      const second = draftFromDb(db);
      Object.assign(
        second.events.find((e) => e.id === legacyId)!,
        {
          startAt: "2026-09-18T16:00:00+10:00",
          timezone: "Australia/Brisbane",
        },
      );
      await applyChange(app, await scheduleSave(app, second.events));

      const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { reason: string }).reason).toBe("head_moved");
    });
  });

  it("saves a HOUSEHOLD NAME edit — id-matched rename writes through, code + guests survive", async () => {
    const { app, db } = buildApp();

    const seed = await editorPreview(app, { desiredState });
    await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId: ((await seed.json()) as { changeId: string }).changeId,
    });
    const before = db.select().from(families).all()[0]!;
    const guestBefore = db.select().from(guests).all()[0]!;

    const renamedState = {
      ...desiredState,
      families: [
        {
          id: before.id,
          publicId: before.publicId,
          familyName: "Editor-Renamed Household",
          guests: [
            {
              id: guestBefore.id,
              firstName: guestBefore.firstName,
              lastName: guestBefore.lastName,
              nickname: null,
              eventNames: ["Mehndi"],
            },
          ],
        },
      ],
    };
    const preview = await editorPreview(app, {
      desiredState: renamedState,
    });
    expect(preview.status).toBe(200);
    const previewBody = (await preview.json()) as {
      changeId: string;
      plan: { familyUpdates: unknown[]; familyCreates: unknown[]; familyRemoves: unknown[] };
    };
    expect(previewBody.plan.familyUpdates).toHaveLength(1);
    expect(previewBody.plan.familyCreates).toHaveLength(0);
    expect(previewBody.plan.familyRemoves).toHaveLength(0);

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId: previewBody.changeId,
    });
    expect(applyRes.status).toBe(200);

    const after = db.select().from(families).all()[0]!;
    expect(after.id).toBe(before.id);
    expect(after.familyName).toBe("Editor-Renamed Household");
    expect(after.publicId).toBe(before.publicId);
    expect(db.select().from(guests).all()[0]!.id).toBe(guestBefore.id);
  });

  it("409s an editor row whose stored scope is missing, rather than widening it to 'both'", async () => {
    const { app, db } = buildApp();

    const seed = await editorPreview(app, { desiredState });
    const seedId = ((await seed.json()) as { changeId: string }).changeId;
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: seedId })).status).toBe(200);
    expect(db.select().from(families).all()).toHaveLength(1);

    const previewRes = await editorPreview(app, {
      desiredState: { events: desiredState.events, families: [] },
      scope: "events",
    });
    expect(previewRes.status).toBe(200);
    const { changeId } = (await previewRes.json()) as { changeId: string };

    const [row] = db.select().from(imports).where(eq(imports.id, changeId)).all();
    const summary = JSON.parse(row!.summary) as Record<string, unknown>;
    delete summary.scope;
    db.update(imports)
      .set({ summary: JSON.stringify(summary) })
      .where(eq(imports.id, changeId))
      .run();

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(409);
    expect((await applyRes.json()) as { error: string }).toEqual({
      error: "Change is missing its scope — re-preview",
    });
    expect(db.select().from(families).all()).toHaveLength(1);
    expect(db.select().from(guests).all()).toHaveLength(1);
  });

  it("409s an editor row whose stored scope is present but undecodable, same as a missing one", async () => {
    const { app, db } = buildApp();

    const seed = await editorPreview(app, { desiredState });
    const seedId = ((await seed.json()) as { changeId: string }).changeId;
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: seedId })).status).toBe(200);
    expect(db.select().from(families).all()).toHaveLength(1);

    const previewRes = await editorPreview(app, {
      desiredState: { events: desiredState.events, families: [] },
      scope: "events",
    });
    expect(previewRes.status).toBe(200);
    const { changeId } = (await previewRes.json()) as { changeId: string };

    const [row] = db.select().from(imports).where(eq(imports.id, changeId)).all();
    const summary = JSON.parse(row!.summary) as Record<string, unknown>;
    summary.scope = "everything";
    db.update(imports)
      .set({ summary: JSON.stringify(summary) })
      .where(eq(imports.id, changeId))
      .run();

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(409);
    expect((await applyRes.json()) as { error: string }).toEqual({
      error: "Change is missing its scope — re-preview",
    });
    expect(db.select().from(families).all()).toHaveLength(1);
    expect(db.select().from(guests).all()).toHaveLength(1);
  });

  it("keeps the 'both' fallback for a SHEET row whose stored scope is missing", async () => {
    const { app, db } = buildApp();

    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    expect(previewRes.status).toBe(200);
    const { changeId } = (await previewRes.json()) as { changeId: string };

    const [row] = db.select().from(imports).where(eq(imports.id, changeId)).all();
    const summary = JSON.parse(row!.summary) as Record<string, unknown>;
    delete summary.scope;
    db.update(imports)
      .set({ summary: JSON.stringify(summary) })
      .where(eq(imports.id, changeId))
      .run();

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(200);
    expect(db.select().from(events).all()).toHaveLength(2);
    expect(db.select().from(families).all()).toHaveLength(2);
  });

  it("400s a body carrying BOTH front doors' fields", async () => {
    const { app } = buildApp();

    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      desiredState,
      eventsCsv: EVENTS_CSV,
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string }).toEqual({ error: "Missing or invalid fields" });
  });

  describe("deleting a guest", () => {
    async function seedHousehold(
      app: ReturnType<typeof buildApp>["app"],
      db: ReturnType<typeof buildApp>["db"],
      members: { firstName: string; lastName: string }[],
    ) {
      const seedState = {
        ...desiredState,
        families: [
          {
            publicId: "EDIT-FAM-0001",
            familyName: "Editorhousehold",
            guests: members.map((m) => ({
              firstName: m.firstName,
              lastName: m.lastName,
              nickname: null,
              eventNames: ["Mehndi"],
            })),
          },
        ],
      };
      const preview = await editorPreview(app, { desiredState: seedState });
      const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, {
        changeId: ((await preview.json()) as { changeId: string }).changeId,
      });
      expect(applyRes.status).toBe(200);
      return {
        family: db.select().from(families).all()[0]!,
        guestRows: db.select().from(guests).all(),
        event: db.select().from(events).all()[0]!,
      };
    }

    function draftWithout(
      family: { id: string; publicId: string; familyName: string },
      guestRows: { id: string; firstName: string; lastName: string }[],
      drop: (g: { id: string }) => boolean,
      add: { firstName: string; lastName: string }[] = [],
    ) {
      return {
        ...desiredState,
        families: [
          {
            id: family.id,
            publicId: family.publicId,
            familyName: family.familyName,
            guests: [
              ...guestRows
                .filter((g) => !drop(g))
                .map((g) => ({
                  id: g.id,
                  firstName: g.firstName,
                  lastName: g.lastName,
                  nickname: null,
                  eventNames: ["Mehndi"],
                })),
              ...add.map((a) => ({ ...a, nickname: null, eventNames: ["Mehndi"] })),
            ],
          },
        ],
      };
    }

    it("removes a guest whose first name collides with a sibling's", async () => {
      const { app, db } = buildApp();
      const { family, guestRows } = await seedHousehold(app, db, [
        { firstName: "Sam", lastName: "Editorhousehold" },
        { firstName: "sam ", lastName: "Lee" },
      ]);
      expect(guestRows).toHaveLength(2);
      const doomed = guestRows.find((g) => g.lastName === "Editorhousehold")!;

      const preview = await editorPreview(app, {
        desiredState: draftWithout(family, guestRows, (g) => g.id === doomed.id),
      });
      const { changeId, plan } = (await preview.json()) as {
        changeId: string;
        plan: { guestRemoves: { id: string }[] };
      };
      expect(plan.guestRemoves.map((g) => g.id)).toEqual([doomed.id]);

      const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
      expect(applyRes.status).toBe(200);
      expect(
        db
          .select()
          .from(guests)
          .all()
          .map((g) => g.lastName),
      ).toEqual(["Lee"]);
    });

    it("removes a guest even when a new guest reuses their first name", async () => {
      const { app, db } = buildApp();
      const { family, guestRows } = await seedHousehold(app, db, [
        { firstName: "Nia", lastName: "Editorhousehold" },
        { firstName: "Bo", lastName: "Editorhousehold" },
      ]);
      const doomed = guestRows.find((g) => g.firstName === "Bo")!;

      const preview = await editorPreview(app, {
        desiredState: draftWithout(family, guestRows, (g) => g.id === doomed.id, [
          { firstName: "Bo", lastName: "Newcomer" },
        ]),
      });
      const { changeId, plan } = (await preview.json()) as {
        changeId: string;
        plan: { guestRemoves: { id: string }[]; guestCreates: unknown[] };
      };
      expect(plan.guestRemoves.map((g) => g.id)).toEqual([doomed.id]);
      expect(plan.guestCreates).toHaveLength(1);

      const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
      expect(applyRes.status).toBe(200);
      const after = db.select().from(guests).all();
      expect(after.some((g) => g.id === doomed.id)).toBe(false);
      expect(after.map((g) => g.lastName).toSorted()).toEqual(["Editorhousehold", "Newcomer"]);
    });

    it("keeps the deletion when apply re-diffs from the stored draft", async () => {
      const { app, db } = buildApp();
      const { family, guestRows } = await seedHousehold(app, db, [
        { firstName: "Nia", lastName: "Editorhousehold" },
        { firstName: "Bo", lastName: "Editorhousehold" },
      ]);
      const doomed = guestRows.find((g) => g.firstName === "Bo")!;

      const preview = await editorPreview(app, {
        desiredState: draftWithout(family, guestRows, (g) => g.id === doomed.id, [
          { firstName: "Bo", lastName: "Newcomer" },
        ]),
      });
      const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, {
        changeId: ((await preview.json()) as { changeId: string }).changeId,
      });
      expect(applyRes.status).toBe(200);
      expect(
        db
          .select()
          .from(guests)
          .all()
          .some((g) => g.id === doomed.id),
      ).toBe(false);
    });

    it("derives matchByName from `kind` when the summary predates the field", async () => {
      const { app, db } = buildApp();
      const { family, guestRows } = await seedHousehold(app, db, [
        { firstName: "Nia", lastName: "Editorhousehold" },
        { firstName: "Bo", lastName: "Editorhousehold" },
      ]);
      const doomed = guestRows.find((g) => g.firstName === "Bo")!;

      const preview = await editorPreview(app, {
        desiredState: draftWithout(family, guestRows, (g) => g.id === doomed.id, [
          { firstName: "Bo", lastName: "Newcomer" },
        ]),
      });
      const { changeId } = (await preview.json()) as { changeId: string };

      const row = db.select().from(imports).where(eq(imports.id, changeId)).all()[0]!;
      const legacy = JSON.parse(row.summary) as Record<string, unknown>;
      delete legacy.matchByName;
      db.update(imports)
        .set({ summary: JSON.stringify(legacy) })
        .where(eq(imports.id, changeId))
        .run();

      const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
      expect(applyRes.status).toBe(200);
      expect(
        db
          .select()
          .from(guests)
          .all()
          .some((g) => g.id === doomed.id),
      ).toBe(false);
    });

    it("a legacy summary on an IMPORT change still matches by name", async () => {
      const { app, db } = buildApp();
      await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv: GUESTS_CSV,
      }).then(async (r) =>
        ownerPost(app, `${CHANGES_BASE}/apply`, {
          changeId: ((await r.json()) as { changeId: string }).changeId,
        }),
      );
      const before = db.select().from(guests).all();

      const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv: GUESTS_CSV,
      });
      const { changeId } = (await preview.json()) as { changeId: string };
      const row = db.select().from(imports).where(eq(imports.id, changeId)).all()[0]!;
      const legacy = JSON.parse(row.summary) as Record<string, unknown>;
      delete legacy.matchByName;
      db.update(imports)
        .set({ summary: JSON.stringify(legacy) })
        .where(eq(imports.id, changeId))
        .run();

      const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
      expect(applyRes.status).toBe(200);
      expect(
        db
          .select()
          .from(guests)
          .all()
          .map((g) => g.id)
          .toSorted(),
      ).toEqual(before.map((g) => g.id).toSorted());
    });

    it("409s a draft naming a guest that no longer exists", async () => {
      const { app, db } = buildApp();
      const { family, guestRows } = await seedHousehold(app, db, [
        { firstName: "Nia", lastName: "Editorhousehold" },
        { firstName: "Bo", lastName: "Editorhousehold" },
      ]);

      const gone = guestRows.find((g) => g.firstName === "Bo")!;
      db.delete(guests).where(eq(guests.id, gone.id)).run();

      const res = await editorPreview(app, {
        desiredState: draftWithout(family, guestRows, () => false),
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: string; reason: string };
      expect(body.reason).toBe("stale_draft");
      expect(db.select().from(guests).all()).toHaveLength(1);
    });

    it("leaves a guest-less household alone — the editor carries it in the draft", async () => {
      const { app, db } = buildApp();
      const { family, guestRows } = await seedHousehold(app, db, [
        { firstName: "Nia", lastName: "Editorhousehold" },
      ]);

      const preview = await editorPreview(app, {
        desiredState: draftWithout(family, guestRows, () => true),
      });
      const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, {
        changeId: ((await preview.json()) as { changeId: string }).changeId,
      });
      expect(applyRes.status).toBe(200);
      expect(db.select().from(guests).all()).toHaveLength(0);
      const remaining = db.select().from(families).all();
      expect(remaining.map((f) => f.id)).toEqual([family.id]);
      expect(remaining[0]!.publicId).toBe(family.publicId);
    });
  });
});

describe("a change's warnings are read for its preview only", () => {
  const isWarningRead = (sql: string) =>
    sql.includes("char(31)") ||
    /^select .* from "rsvps" where "rsvps"\."guest_id" in/.test(sql) ||
    /^select .* from (\(select .* from )?"rsvp_questions" inner join "rsvp_household_answers"/.test(
      sql,
    );

  it("warns of the RSVP, the seat and the answers a removal loses, and reads none of them to apply or revert it", async () => {
    const { app, db } = buildApp();
    const seed = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const seedId = ((await seed.json()) as { changeId: string }).changeId;
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: seedId })).status).toBe(200);

    const bo = db.select().from(guests).where(eq(guests.firstName, "Bo")).get()!;
    const reception = db.select().from(events).where(eq(events.name, "Reception")).get()!;
    const now = Temporal.Now.instant();
    db.insert(rsvps)
      .values({
        id: "rsvp_bo",
        guestId: bo.id,
        eventId: reception.id,
        status: "attending",
        createdAt: now,
      })
      .run();
    db.insert(seatingPlans)
      .values({
        id: "spl_rec",
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId: reception.id,
        name: "Plan 1",
        selected: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(seatingTables)
      .values({
        id: "stb_rec",
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId: reception.id,
        planId: "spl_rec",
        name: "Table 1",
        capacity: 8,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(seatingAssignments)
      .values({
        tableId: "stb_rec",
        planId: "spl_rec",
        eventId: reception.id,
        guestId: bo.id,
        createdAt: now,
      })
      .run();

    const ada = db.select().from(guests).where(eq(guests.firstName, "Ada")).get()!;
    const question = {
      weddingId: BOOTSTRAP_WEDDING_ID,
      eventId: reception.id,
      createdAt: now,
      updatedAt: now,
    };
    db.insert(rsvpQuestions)
      .values([
        { ...question, id: "rq_song", kind: "text", scope: "person", prompt: "Song?" },
        { ...question, id: "rq_bus", kind: "yes_no", scope: "household", prompt: "Bus?" },
      ])
      .run();
    db.insert(rsvpAnswers)
      .values({
        questionId: "rq_song",
        eventId: reception.id,
        guestId: bo.id,
        textValue: "Dancing Queen",
        answeredBy: "guest",
        updatedAt: now,
      })
      .run();
    db.insert(rsvpHouseholdAnswers)
      .values(
        [bo.familyId, ada.familyId].map((familyId) => ({
          questionId: "rq_bus",
          eventId: reception.id,
          familyId,
          boolValue: true,
          answeredBy: "household" as const,
          updatedAt: now,
        })),
      )
      .run();

    const recorded = recordStatements(db);
    const warningReads = () => recorded.map((r) => r.sql).filter(isWarningRead).length;
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV.split("\n").slice(0, 2).join("\n"),
    });
    expect(preview.status).toBe(200);
    const body = (await preview.json()) as { changeId: string; warnings: string[] };
    expect(body.warnings.filter((w) => /RSVP|seating chart/.test(w))).toEqual([
      expect.stringMatching(/^Removing guest Bo would lose their RSVP: status=attending/),
      "This change clears 1 seat from the seating chart. Reverting it does not bring them back.",
      "This change deletes 3 answers to your RSVP questions. Reverting it does not bring them back.",
    ]);
    expect(warningReads()).toBe(4);

    const applied = await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId: body.changeId,
      confirmClears: { events: 0, households: 1 },
    });
    expect(applied.status).toBe(200);
    expect(db.select().from(guests).where(eq(guests.firstName, "Bo")).get()).toBeUndefined();
    expect(db.select().from(rsvpHouseholdAnswers).all()).toEqual([]);
    expect(warningReads()).toBe(4);
    const reverted = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: body.changeId });
    expect(reverted.status).toBe(200);
    expect(db.select().from(guests).where(eq(guests.firstName, "Bo")).get()).toBeTruthy();
    expect(warningReads()).toBe(4);
    for (const res of [applied, reverted]) {
      const { summary } = (await res.json()) as { summary: Record<string, unknown> };
      expect(summary.guestsRemoved).toBeTypeOf("number");
      expect(summary).not.toHaveProperty("warnings");
    }

    const unchanged = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const quiet = (await unchanged.json()) as { warnings: string[] };
    expect(quiet.warnings.filter((w) => /RSVP|seating chart/.test(w))).toEqual([]);
    expect(warningReads()).toBe(4);

    const from = recorded.length;
    const scheduleOnly = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV.split("\n")
        .filter((line) => !line.includes("Reception"))
        .join("\n"),
    });
    expect(scheduleOnly.status).toBe(200);
    const heldReads = recorded
      .slice(from)
      .filter((r) => r.sql.includes('inner join "rsvp_household_answers"'));
    expect(heldReads.map((r) => /"guests"|"rsvps"/.test(r.sql))).toEqual([false]);
  });

  it("warns of the answers an un-invite, a removed event and a removed guest lose, and deletes those and no others", async () => {
    const { app, db } = buildApp();
    const withCy = `${GUESTS_CSV}\n2,Sampleton,Cy,Sampleton,no,no`;
    const preview = async (eventsCsv: string, guestsCsv?: string) => {
      const res = await ownerPost(app, `${CHANGES_BASE}/preview`, { eventsCsv, guestsCsv });
      expect(res.status).toBe(200);
      return (await res.json()) as { changeId: string; warnings: string[] };
    };
    const apply = async (changeId: string, confirmClears?: object) =>
      expect(
        (await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId, confirmClears })).status,
      ).toBe(200);
    await apply((await preview(EVENTS_CSV, withCy)).changeId);

    const guest = (name: string) =>
      db.select().from(guests).where(eq(guests.firstName, name)).get()!;
    const eventId = (name: string) =>
      db.select().from(events).where(eq(events.name, name)).get()!.id;
    const [ada, bo] = [guest("Ada"), guest("Bo")];
    const [mehndi, reception] = [eventId("Mehndi"), eventId("Reception")];
    const now = Temporal.Now.instant();
    insertWedding(db, { id: "wed_other", slug: "other", displayName: "Other" });
    db.insert(events)
      .values({
        id: "evt_theirs",
        weddingId: "wed_other",
        slug: "reception",
        name: "Their reception",
        startAt: "2026-09-20T16:00",
        endAt: "",
        timezone: "Australia/Sydney",
      })
      .run();
    db.insert(families)
      .values({
        id: "fam_theirs",
        weddingId: "wed_other",
        publicId: "THEIRS-1",
        familyName: "Theirs",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const question = {
      weddingId: BOOTSTRAP_WEDDING_ID,
      createdAt: now,
      updatedAt: now,
    };
    db.insert(rsvpQuestions)
      .values([
        {
          ...question,
          id: "rq_dance",
          eventId: mehndi,
          kind: "text",
          scope: "person",
          prompt: "?",
        },
        {
          ...question,
          id: "rq_song",
          eventId: reception,
          kind: "text",
          scope: "person",
          prompt: "?",
        },
        {
          ...question,
          id: "rq_bus",
          eventId: reception,
          kind: "yes_no",
          scope: "household",
          prompt: "?",
        },
        {
          ...question,
          id: "rq_theirs",
          weddingId: "wed_other",
          eventId: "evt_theirs",
          kind: "yes_no",
          scope: "household",
          prompt: "?",
        },
      ])
      .run();
    const answer = { textValue: "Yes", answeredBy: "guest" as const, updatedAt: now };
    db.insert(rsvpAnswers)
      .values([
        { ...answer, questionId: "rq_dance", eventId: mehndi, guestId: ada.id },
        { ...answer, questionId: "rq_song", eventId: reception, guestId: ada.id },
        { ...answer, questionId: "rq_song", eventId: reception, guestId: bo.id },
      ])
      .run();
    db.insert(rsvps)
      .values({
        id: "rsvp_bo",
        guestId: bo.id,
        eventId: reception,
        status: "attending",
        dietaryConsentAt: now,
        dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
        createdAt: now,
      })
      .run();
    const yes = { boolValue: true, answeredBy: "household" as const, updatedAt: now };
    db.insert(rsvpHouseholdAnswers)
      .values([
        { ...yes, questionId: "rq_bus", eventId: reception, familyId: ada.familyId },
        { ...yes, questionId: "rq_bus", eventId: reception, familyId: bo.familyId },
        { ...yes, questionId: "rq_theirs", eventId: "evt_theirs", familyId: "fam_theirs" },
      ])
      .run();
    const answers = () => [
      ...db
        .select()
        .from(rsvpAnswers)
        .all()
        .map((a) => `${a.questionId} ${a.guestId}`),
      ...db
        .select()
        .from(rsvpHouseholdAnswers)
        .all()
        .map((a) => `${a.questionId} ${a.familyId}`),
    ];
    const ofAnswers = (warnings: string[]) => warnings.filter((w) => w.includes("RSVP questions"));

    const theirs = "rq_theirs fam_theirs";
    const uninvited = withCy.replace("Ada,Testfamily,yes,yes", "Ada,Testfamily,yes,no");
    const uninvite = await preview(EVENTS_CSV, uninvited);
    expect(ofAnswers(uninvite.warnings)).toEqual([
      "This change deletes 2 answers to your RSVP questions. Reverting it does not bring them back.",
    ]);
    expect(answers()).toHaveLength(6);
    await apply(uninvite.changeId);
    expect(new Set(answers())).toEqual(
      new Set([`rq_dance ${ada.id}`, `rq_song ${bo.id}`, `rq_bus ${bo.familyId}`, theirs]),
    );

    const scheduleAlone = await preview(EVENTS_CSV.split("\n").toSpliced(2, 1).join("\n"));
    expect(ofAnswers(scheduleAlone.warnings)).toEqual([
      "This change deletes 2 answers to your RSVP questions. Reverting it does not bring them back.",
    ]);

    const receptionAlone = EVENTS_CSV.split("\n").toSpliced(1, 1).join("\n");
    const ofReception = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Reception",
      "1,Testfamily,Ada,Testfamily,no",
      "2,Sampleton,Bo,Sampleton,yes",
      "2,Sampleton,Cy,Sampleton,no",
    ];
    const withoutMehndi = await preview(receptionAlone, ofReception.join("\n"));
    expect(ofAnswers(withoutMehndi.warnings)).toEqual([
      "This change deletes 1 answer to your RSVP questions. Reverting it does not bring them back.",
    ]);
    await apply(withoutMehndi.changeId, { events: 1, households: 0 });
    expect(new Set(answers())).toEqual(
      new Set([`rq_song ${bo.id}`, `rq_bus ${bo.familyId}`, theirs]),
    );

    const withoutBo = await preview(receptionAlone, ofReception.toSpliced(2, 1).join("\n"));
    expect(ofAnswers(withoutBo.warnings)).toEqual([
      "This change deletes 2 answers to your RSVP questions. Reverting it does not bring them back.",
    ]);
    await apply(withoutBo.changeId);
    expect(guest("Cy").familyId).toBe(bo.familyId);
    expect(answers()).toEqual([theirs]);
  });

  it("counts the household answers a change deletes because only noes, or no consent, are left behind them", async () => {
    const guestsCsv = (cy: string, bo = "2,Sampleton,Bo,Sampleton,no,yes") =>
      [GUESTS_CSV.split("\n")[0], "1,Testfamily,Ada,Testfamily,yes,yes", bo, cy]
        .filter((line) => line !== "")
        .join("\n");
    const cyComes = "2,Sampleton,Cy,Sampleton,no,yes";
    const without = "";
    const consent = {
      dietaryConsentAt: Temporal.Now.instant(),
      dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
    };
    const cases = [
      { bo: consent, cy: { ...consent, status: "declined" as const }, lost: 1 },
      { bo: consent, cy: { status: "attending" as const }, lost: 1 },
      { bo: consent, cy: null, lost: 1 },
      { bo: consent, cy: { ...consent, status: "maybe" as const }, lost: 0 },
      { bo: {}, cy: { ...consent, status: "attending" as const }, lost: 0 },
      {
        bo: consent,
        cy: {
          dietaryConsentVersion: OLD_CONSENT.guest,
          hostAttestedVersion: ORGANISER_RSVP_ATTESTATION.version,
          status: "attending" as const,
        },
        lost: 0,
      },
      {
        bo: consent,
        cy: { ...consent, status: "declined" as const },
        plusOne: "maybe" as const,
        lost: 1,
      },
      {
        bo: consent,
        cy: { ...consent, status: "declined" as const },
        plusOne: "attending" as const,
        lost: 0,
      },
    ];
    for (const { bo, cy, plusOne, lost } of cases) {
      const { app, db } = buildApp();
      const preview = async (sheet: string) => {
        const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
          eventsCsv: EVENTS_CSV,
          guestsCsv: sheet,
        });
        expect(res.status).toBe(200);
        return (await res.json()) as { changeId: string; warnings: string[] };
      };
      const apply = async (changeId: string) =>
        expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
      await apply((await preview(guestsCsv(cyComes))).changeId);

      const guest = (name: string) =>
        db.select().from(guests).where(eq(guests.firstName, name)).get()!;
      const reception = db.select().from(events).where(eq(events.name, "Reception")).get()!.id;
      const now = Temporal.Now.instant();
      db.insert(rsvpQuestions)
        .values({
          id: "rq_bus",
          weddingId: BOOTSTRAP_WEDDING_ID,
          eventId: reception,
          kind: "yes_no",
          scope: "household",
          prompt: "?",
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(rsvps)
        .values({
          id: "rsvp_bo",
          guestId: guest("Bo").id,
          eventId: reception,
          status: "attending",
          createdAt: now,
          ...bo,
        })
        .run();
      if (cy !== null) {
        db.insert(rsvps)
          .values({
            id: "rsvp_cy",
            guestId: guest("Cy").id,
            eventId: reception,
            createdAt: now,
            ...cy,
          })
          .run();
      }
      if (plusOne !== undefined) {
        db.insert(rsvps)
          .values({
            id: "rsvp_sam",
            guestId: seedPlusOne(db, guest("Cy").id, { firstName: "Sam" }),
            eventId: reception,
            createdAt: now,
            status: plusOne,
          })
          .run();
      }
      db.insert(rsvpHouseholdAnswers)
        .values({
          questionId: "rq_bus",
          eventId: reception,
          familyId: guest("Bo").familyId,
          boolValue: true,
          answeredBy: "household",
          updatedAt: now,
        })
        .run();

      const withoutBo = await preview(guestsCsv(cyComes, without));
      expect(withoutBo.warnings.filter((w) => w.includes("RSVP questions"))).toEqual(
        lost === 0
          ? []
          : [
              "This change deletes 1 answer to your RSVP questions. Reverting it does not bring them back.",
            ],
      );
      await apply(withoutBo.changeId);
      expect(db.select().from(rsvpHouseholdAnswers).all()).toHaveLength(1 - lost);
    }
  });

  it("finishes what an earlier un-invite left, whatever the change: the household's answer and the consent it stood on", async () => {
    const { app, db } = buildApp();
    const change = async (guestsCsv: string, eventsCsv = EVENTS_CSV) => {
      const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, { eventsCsv, guestsCsv });
      const { changeId } = (await preview.json()) as { changeId: string };
      expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
    };
    const invitedToMehndi = GUESTS_CSV.replace("Sampleton,no,yes", "Sampleton,yes,yes");
    await change(invitedToMehndi);

    const guest = (name: string) =>
      db.select().from(guests).where(eq(guests.firstName, name)).get()!;
    const eventId = (name: string) =>
      db.select().from(events).where(eq(events.name, name)).get()!.id;
    const [ada, bo] = [guest("Ada"), guest("Bo")];
    const [mehndi, reception] = [eventId("Mehndi"), eventId("Reception")];
    const now = Temporal.Now.instant();
    const question = {
      weddingId: BOOTSTRAP_WEDDING_ID,
      kind: "yes_no",
      scope: "household",
      prompt: "?",
      createdAt: now,
      updatedAt: now,
    } as const;
    db.insert(rsvpQuestions)
      .values([
        { ...question, id: "rq_bus", eventId: reception },
        { ...question, id: "rq_dance", eventId: mehndi },
      ])
      .run();
    const current = GUEST_RSVP_CONSENT.version;
    const answered = [
      { who: ada, at: reception, questionId: "rq_bus", dietary: "", version: current },
      {
        who: bo,
        at: reception,
        questionId: "rq_bus",
        dietary: "Halal",
        version: OLD_CONSENT.guest,
      },
      { who: bo, at: mehndi, questionId: "rq_dance", dietary: "", version: current },
    ];
    for (const { who, at, questionId, dietary, version } of answered) {
      db.insert(rsvps)
        .values({
          id: `rsvp_${who.id}_${at}`,
          guestId: who.id,
          eventId: at,
          status: "attending",
          dietary,
          dietaryConsentAt: now,
          dietaryConsentVersion: version,
          consentSource: "guest",
          createdAt: now,
        })
        .run();
      db.insert(rsvpHouseholdAnswers)
        .values({
          questionId,
          eventId: at,
          familyId: who.familyId,
          boolValue: true,
          answeredBy: "household",
          updatedAt: now,
        })
        .run();
    }
    db.delete(guestEvents).where(eq(guestEvents.eventId, reception)).run();

    await change(
      invitedToMehndi.replaceAll(",yes,yes", ",yes,no"),
      EVENTS_CSV.replace("Garden", "Lawn"),
    );

    expect(
      db
        .select()
        .from(rsvpHouseholdAnswers)
        .all()
        .map((a) => a.questionId),
    ).toEqual(["rq_dance"]);
    const records = db.select().from(rsvps).all();
    expect(
      Object.fromEntries(records.map((r) => [r.id, [r.dietaryConsentVersion, r.status]])),
    ).toEqual({
      [`rsvp_${ada.id}_${reception}`]: [null, "attending"],
      [`rsvp_${bo.id}_${reception}`]: [OLD_CONSENT.guest, "attending"],
      [`rsvp_${bo.id}_${mehndi}`]: [current, "attending"],
    });
  });

  it("takes the household's answer, and the consent it stood on, when an un-invite leaves only members who said no", async () => {
    const { app, db } = buildApp();
    const change = async (guestsCsv: string) => {
      const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv,
      });
      const { changeId, warnings } = (await preview.json()) as {
        changeId: string;
        warnings: string[];
      };
      expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
      return warnings.filter((w) => w.includes("RSVP questions"));
    };
    const household = (cy: string) =>
      `${GUESTS_CSV}\n2,Sampleton,Cy,Sampleton,no,${cy}\n2,Sampleton,Di,Sampleton,no,no`;
    await change(household("yes"));
    const guest = (name: string) =>
      db.select().from(guests).where(eq(guests.firstName, name)).get()!;
    const [ada, bo, cy] = [guest("Ada"), guest("Bo"), guest("Cy")];
    const reception = db.select().from(events).where(eq(events.name, "Reception")).get()!.id;
    const now = Temporal.Now.instant();
    db.insert(rsvpQuestions)
      .values({
        id: "rq_bus",
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId: reception,
        kind: "yes_no",
        scope: "household",
        prompt: "?",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    for (const { id, status } of [
      { id: ada.id, status: "attending" as const },
      { id: bo.id, status: "declined" as const },
      { id: cy.id, status: "attending" as const },
    ]) {
      db.insert(rsvps)
        .values({
          id: `rsvp_${id}`,
          guestId: id,
          eventId: reception,
          status,
          dietaryConsentAt: now,
          dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
          createdAt: now,
        })
        .run();
    }
    db.insert(rsvpHouseholdAnswers)
      .values(
        [ada.familyId, bo.familyId].map((familyId) => ({
          questionId: "rq_bus",
          eventId: reception,
          familyId,
          boolValue: true,
          answeredBy: "household" as const,
          updatedAt: now,
        })),
      )
      .run();

    expect(await change(household("no"))).toEqual([
      "This change deletes 1 answer to your RSVP questions. Reverting it does not bring them back.",
    ]);

    expect(
      db
        .select()
        .from(rsvpHouseholdAnswers)
        .all()
        .map((a) => a.familyId),
    ).toEqual([ada.familyId]);
    expect(db.select().from(rsvps).where(eq(rsvps.guestId, bo.id)).get()).toMatchObject({
      status: "declined",
      dietaryConsentVersion: null,
      dietaryConsentAt: null,
    });
  });

  it("takes the household's answer when the guest whose consent it stood on is removed, though somebody else is coming", async () => {
    const { app, db } = buildApp();
    const change = async (guestsCsv: string) => {
      const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv,
      });
      const { changeId } = (await preview.json()) as { changeId: string };
      expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
    };
    const withCy = `${GUESTS_CSV}\n2,Sampleton,Cy,Sampleton,no,yes`;
    await change(withCy);
    const guest = (name: string) =>
      db.select().from(guests).where(eq(guests.firstName, name)).get()!;
    const [bo, cy] = [guest("Bo"), guest("Cy")];
    const reception = db.select().from(events).where(eq(events.name, "Reception")).get()!.id;
    const now = Temporal.Now.instant();
    db.insert(rsvpQuestions)
      .values({
        id: "rq_bus",
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId: reception,
        kind: "yes_no",
        scope: "household",
        prompt: "?",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(rsvps)
      .values(
        [bo, cy].map(({ id }) => ({
          id: `rsvp_${id}`,
          guestId: id,
          eventId: reception,
          status: "attending" as const,
          dietaryConsentAt: id === cy.id ? now : null,
          dietaryConsentVersion: id === cy.id ? GUEST_RSVP_CONSENT.version : null,
          createdAt: now,
        })),
      )
      .run();
    db.insert(rsvpHouseholdAnswers)
      .values({
        questionId: "rq_bus",
        eventId: reception,
        familyId: bo.familyId,
        boolValue: true,
        answeredBy: "household",
        updatedAt: now,
      })
      .run();

    await change(withCy.replace(",Cy,Sampleton,no,yes", ",Cy,Sampleton,no,no"));
    expect(db.select().from(rsvpHouseholdAnswers).all()).toHaveLength(1);
    await change(GUESTS_CSV);
    expect(db.select().from(rsvpHouseholdAnswers).all()).toEqual([]);
    expect(db.select().from(rsvps).all()).toMatchObject([{ guestId: bo.id, status: "attending" }]);
  });

  it("reads no warning to revert a change, whatever it saved", async () => {
    const { app, db } = buildApp();
    const change = async (body: object) => {
      const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, body);
      expect(preview.status).toBe(200);
      const { changeId } = (await preview.json()) as { changeId: string };
      expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
      return changeId;
    };
    const revert = async (changeId: string) =>
      expect((await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId })).status).toBe(200);
    await change({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV });

    const recorded = recordStatements(db);
    const warningReads = () => recorded.map((r) => r.sql).filter(isWarningRead).length;
    const withCy = `${GUESTS_CSV}\n3,Charlie,Cy,Charlie,yes,yes`;
    const withSangeet = `${EVENTS_CSV}\nSangeet,2026-09-19T18:00:00+10:00,2026-09-19T23:00:00+10:00,Australia/Sydney,Hall,,Festive,,,`;

    await revert(await change({ eventsCsv: EVENTS_CSV, guestsCsv: withCy }));
    await revert(await change({ guestsCsv: withCy }));
    await revert(await change({ eventsCsv: withSangeet }));

    expect(db.select().from(guests).where(eq(guests.firstName, "Cy")).get()).toBeUndefined();
    expect(db.select().from(events).where(eq(events.name, "Sangeet")).get()).toBeUndefined();
    expect(warningReads()).toBe(0);
  });
});

describe("POST /changes/apply + /revert — one change writes a wedding at a time", () => {
  function holdWedding(db: ReturnType<typeof buildApp>["db"]) {
    db.update(weddings)
      .set({
        changeClaim: "another-change",
        changeClaimedAt: Temporal.Now.instant().epochMilliseconds,
      })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
  }

  it("409s an apply while another change is writing, writes nothing, and the preview applies after", async () => {
    const { app, db, r2 } = buildApp();
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await preview.json()) as { changeId: string };

    holdWedding(db);
    const refused = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(refused.status).toBe(409);
    expect(await jsonBody(refused)).toEqual({
      error: "Another change is being saved — try again in a moment",
      reason: "change_in_progress",
    });
    expect(db.select().from(events).all()).toHaveLength(0);
    expect([...r2._store.keys()].some((k) => k.includes("/before/"))).toBe(false);
    expect(await headOf(app)).toBe("0");

    db.update(weddings)
      .set({ changeClaim: null, changeClaimedAt: null })
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .run();
    const applied = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applied.status).toBe(200);
    expect(db.select().from(events).all()).toHaveLength(2);
  });

  it("returns the head after its own commit, and frees the wedding", async () => {
    const { app, db } = buildApp();
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await preview.json()) as { changeId: string };
    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { revision: string };
    expect(body.revision).toBe(await headOf(app));
    expect(body.revision).toBe("1");
    const [row] = db
      .select({ claim: weddings.changeClaim })
      .from(weddings)
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .all();
    expect(row!.claim).toBeNull();
  });

  it("409s a revert while another change is writing, and restores nothing", async () => {
    const { app, db } = buildApp();
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await preview.json()) as { changeId: string };
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);

    holdWedding(db);
    const refused = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { reason?: string }).reason).toBe("change_in_progress");
    expect(db.select().from(events).all()).toHaveLength(2);
    const [row] = db
      .select({ status: imports.status })
      .from(imports)
      .where(eq(imports.id, changeId))
      .all();
    expect(row!.status).toBe("applied");
  });
});

describe("POST /changes/apply — 409 on stale baseRevision", () => {
  it("409s a preview whose baseRevision moved (a concurrent apply landed)", async () => {
    const { app } = buildApp();

    const previewA = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const idA = ((await previewA.json()) as { changeId: string }).changeId;

    const previewB = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const idB = ((await previewB.json()) as { changeId: string }).changeId;
    const applyB = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: idB });
    expect(applyB.status).toBe(200);

    const applyA = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: idA });
    expect(applyA.status).toBe(409);
    const body = (await applyA.json()) as {
      error: string;
      reason: string;
      baseRevision: string;
      currentRevision: string;
    };
    expect(body.error).toBe("State changed — re-preview");
    expect(body.reason).toBe("head_moved");
    expect(body.baseRevision).toBe("0");
    expect(body.currentRevision).toBe("1");
    expect(body.currentRevision).toBe(await headOf(app));
  });

  it("does NOT 409 when only a second preview (no apply) intervened", async () => {
    const { app } = buildApp();
    const previewA = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const idA = ((await previewA.json()) as { changeId: string }).changeId;
    await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const applyA = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: idA });
    expect(applyA.status).toBe(200);
  });
});

async function seedSheets(app: ReturnType<typeof buildApp>["app"]) {
  const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
    eventsCsv: EVENTS_CSV,
    guestsCsv: GUESTS_CSV,
  });
  const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, {
    changeId: ((await preview.json()) as { changeId: string }).changeId,
  });
  expect(applyRes.status).toBe(200);
}

function draftFromDb(db: ReturnType<typeof buildApp>["db"]) {
  const eventRows = db
    .select()
    .from(events)
    .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
    .all();
  const familyRows = db
    .select()
    .from(families)
    .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
    .all()
    .filter((f) => f.kind !== "host");
  const guestRows = db.select().from(guests).all();
  const links = db.select().from(guestEvents).all();
  const eventName = new Map(eventRows.map((e) => [e.id, e.name]));
  return {
    events: eventRows.map((e) => ({
      id: e.id,
      name: e.name,
      startAt: e.startAt,
      endAt: e.endAt,
      timezone: e.timezone,
      location: null,
      address: e.address,
      dressCodeDescription: e.dressCodeDescription,
      dressCodePalette: [],
      pinterestUrl: e.pinterestUrl,
      mapsUrl: e.mapsUrl,
      sortOrder: e.sortOrder,
    })),
    families: familyRows.map((f) => ({
      id: f.id,
      publicId: f.publicId,
      familyName: f.familyName,
      guests: guestRows
        .filter((g) => g.familyId === f.id)
        .map((g) => ({
          id: g.id,
          firstName: g.firstName,
          lastName: g.lastName,
          nickname: g.nickname,
          eventNames: links.filter((l) => l.guestId === g.id).map((l) => eventName.get(l.eventId)!),
        })),
    })),
  };
}

async function applyChange(app: ReturnType<typeof buildApp>["app"], preview: Response) {
  expect(preview.status).toBe(200);
  const { changeId } = (await preview.json()) as { changeId: string };
  const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
  expect(applyRes.status).toBe(200);
}

describe("GET /changes/head", () => {
  it("is 0 on a wedding with no committed change, and uncacheable", async () => {
    const { app } = buildApp();
    const res = await ownerGet(app, `${CHANGES_BASE}/head`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await jsonBody(res)).toEqual({ revision: "0" });
  });

  it("moves when a change is applied, and again when it is reverted", async () => {
    const { app } = buildApp();
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId, baseRevision } = (await preview.json()) as {
      changeId: string;
      baseRevision: string;
    };
    expect(await headOf(app)).toBe(baseRevision);

    await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    const afterApply = await headOf(app);
    expect(afterApply).not.toBe(baseRevision);

    await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId });
    expect(await headOf(app)).not.toBe(afterApply);
  });

  it("401 with no credential at all", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, `${CHANGES_BASE}/head`, { method: "GET" });
    expect(res.status).toBe(401);
  });

  it("403 for a signed-in stranger, 404 for an unknown wedding", async () => {
    const { app } = buildApp();
    const stranger = await appRequest(app, `${CHANGES_BASE}/head`, {
      method: "GET",
      headers: { Authorization: `Bearer ${await auth.sign("usr_not_a_member")}` },
    });
    expect(stranger.status).toBe(403);
    expect(await jsonBody(stranger)).toEqual({ error: "forbidden" });

    const unknown = await ownerGet(app, "/api/organiser/weddings/wed_nope/changes/head");
    expect(unknown.status).toBe(404);
  });

  it("serves the organiser's session cookie — the way the browser calls it", async () => {
    const { app, db } = buildApp();
    const { token } = await Effect.runPromise(
      organiserSessionService
        .create(
          {
            osnProfileId: "usr_dev_bootstrap_owner",
            osnSub: "pw_owner",
            email: "owner@example.test",
            handle: "owner",
            displayName: "Owner",
            avatarUrl: null,
          },
          Temporal.Now.instant(),
        )
        .pipe(Effect.provideService(DbService, db)),
    );
    const res = await appRequest(app, `${CHANGES_BASE}/head`, {
      method: "GET",
      headers: { cookie: `cire_org_session=${token}` },
    });
    expect(res.status).toBe(200);
    expect(await jsonBody(res)).toEqual({ revision: "0" });

    const forged = await appRequest(app, `${CHANGES_BASE}/head`, {
      method: "GET",
      headers: { cookie: "cire_org_session=nosuchtoken" },
    });
    expect(forged.status).toBe(401);
  });

  it("is per wedding — another wedding's change does not move it", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const before = await headOf(app);
    insertWedding(db, {
      id: "wed_other_head",
      slug: "other-head",
      displayName: "Other",
      createdAt: Temporal.Now.instant(),
      updatedAt: Temporal.Now.instant(),
      owners: ["usr_other_owner"],
    });
    db.insert(imports)
      .values({
        id: "chg_other_wedding",
        weddingId: "wed_other_head",
        uploadedAt: Temporal.Now.instant().epochMilliseconds,
        format: "csv",
        eventsR2Key: "k",
        guestsR2Key: "k",
        summary: "{}",
        status: "applied",
        appliedAt: Temporal.Now.instant().epochMilliseconds,
      })
      .run();
    expect(await headOf(app)).toBe(before);
  });

  it("403 read_only_role for a viewer co-host", async () => {
    const { app, db } = buildApp();
    db.insert(weddingHosts)
      .values({
        id: "whost_head_viewer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_head_viewer",
        addedByOsnProfileId: "usr_dev_bootstrap_owner",
        role: "viewer",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const res = await appRequest(app, `${CHANGES_BASE}/head`, {
      method: "GET",
      headers: { Authorization: `Bearer ${await auth.sign("usr_head_viewer")}` },
    });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "read_only_role" });
  });
});

describe("POST /changes/preview — an editor draft is only as current as its load", () => {
  it("refuses a draft loaded before a co-host added a household, and removes nothing", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);

    const loadedAt = await headOf(app);
    const draft = draftFromDb(db);

    const cohostDraft = draftFromDb(db);
    await applyChange(
      app,
      await editorPreview(app, {
        desiredState: {
          ...cohostDraft,
          families: [...cohostDraft.families, { familyName: "Cohostadded", guests: [] }],
        },
        scope: "guests",
      }),
    );
    expect(db.select().from(families).all()).toHaveLength(3);

    const stale = await editorPreview(app, {
      desiredState: draft,
      scope: "guests",
      baseRevision: loadedAt,
    });
    expect(stale.status).toBe(409);
    expect(await jsonBody(stale)).toEqual({
      error: "State changed — reload the editor",
      reason: "stale_draft",
    });
    expect(db.select().from(families).all()).toHaveLength(3);
    expect(
      db
        .select()
        .from(imports)
        .all()
        .filter((r) => r.status === "preview"),
    ).toHaveLength(0);

    const fresh = await editorPreview(app, { desiredState: draft, scope: "guests" });
    const { plan } = (await fresh.json()) as {
      plan: { familyRemoves: { familyName: string }[] };
    };
    expect(plan.familyRemoves.map((f) => f.familyName)).toEqual(["Cohostadded"]);
  });

  it("refuses a draft loaded before a revert brought a household back", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);

    const withBoth = draftFromDb(db);
    const removal = await editorPreview(app, {
      desiredState: {
        ...withBoth,
        families: withBoth.families.filter((f) => f.familyName !== "Sampleton"),
      },
      scope: "guests",
    });
    const removalId = ((await removal.clone().json()) as { changeId: string }).changeId;
    await applyChange(app, removal);
    expect(db.select().from(families).all()).toHaveLength(1);

    const loadedAt = await headOf(app);
    const draft = draftFromDb(db);

    const revert = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: removalId });
    expect(revert.status).toBe(200);
    expect(db.select().from(families).all()).toHaveLength(2);

    const stale = await editorPreview(app, {
      desiredState: draft,
      scope: "guests",
      baseRevision: loadedAt,
    });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { reason: string }).reason).toBe("stale_draft");
    expect(db.select().from(families).all()).toHaveLength(2);
  });

  it("400s an editor draft that carries no base revision", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      desiredState: draftFromDb(db),
      scope: "guests",
      removeManual: true,
    });
    expect(res.status).toBe(400);
  });

  it("400s an editor draft that does not state removeManual", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      desiredState: draftFromDb(db),
      scope: "guests",
      baseRevision: await headOf(app),
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /changes/preview — a guests-scoped editor save leaves the schedule alone", () => {
  it("emits no event operation even when the draft's event list is empty", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const eventsBefore = db.select().from(events).all();

    const draft = draftFromDb(db);
    draft.families[0]!.guests[0]!.lastName = "Renamed";
    const preview = await editorPreview(app, {
      desiredState: { events: [], families: draft.families },
      scope: "guests",
    });
    expect(preview.status).toBe(200);
    const body = (await preview.clone().json()) as {
      scope: string;
      clears: unknown;
      plan: {
        eventCreates: unknown[];
        eventUpdates: unknown[];
        eventRemoves: unknown[];
        guestUpdates: unknown[];
        eventLinkRemoves: unknown[];
      };
    };
    expect(body.scope).toBe("guests");
    expect(body.plan.eventCreates).toHaveLength(0);
    expect(body.plan.eventUpdates).toHaveLength(0);
    expect(body.plan.eventRemoves).toHaveLength(0);
    expect(body.plan.eventLinkRemoves).toHaveLength(0);
    expect(body.plan.guestUpdates).toHaveLength(1);
    expect(body.clears).toBeNull();

    await applyChange(app, preview);
    expect(db.select().from(events).all()).toEqual(eventsBefore);
    expect(db.select().from(guestEvents).all()).toHaveLength(3);
  });

  it("refuses a draft whose event was renamed since it loaded, rather than dropping its invitations", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const draft = draftFromDb(db);

    const [mehndi] = db.select().from(events).where(eq(events.name, "Mehndi")).all();
    db.update(events).set({ name: "Henna" }).where(eq(events.id, mehndi!.id)).run();

    const res = await editorPreview(app, { desiredState: draft, scope: "guests" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { reason: string }).reason).toBe("stale_draft");
    expect(db.select().from(guestEvents).all()).toHaveLength(3);
  });

  it("refuses a draft whose two events swapped names since it loaded", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const draft = draftFromDb(db);
    const linksBefore = db
      .select()
      .from(guestEvents)
      .all()
      .map((l) => `${l.guestId}::${l.eventId}`)
      .toSorted();

    const [mehndi] = db.select().from(events).where(eq(events.name, "Mehndi")).all();
    const [reception] = db.select().from(events).where(eq(events.name, "Reception")).all();
    db.update(events).set({ name: "Swap" }).where(eq(events.id, mehndi!.id)).run();
    db.update(events).set({ name: "Mehndi" }).where(eq(events.id, reception!.id)).run();
    db.update(events).set({ name: "Reception" }).where(eq(events.id, mehndi!.id)).run();

    const res = await editorPreview(app, { desiredState: draft, scope: "guests" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { reason: string }).reason).toBe("stale_draft");
    expect(
      db
        .select()
        .from(guestEvents)
        .all()
        .map((l) => `${l.guestId}::${l.eventId}`)
        .toSorted(),
    ).toEqual(linksBefore);
  });

  it("refuses a draft carrying an event that has since been deleted", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const draft = draftFromDb(db);
    for (const family of draft.families) {
      for (const guest of family.guests) {
        guest.eventNames = guest.eventNames.filter((n) => n !== "Mehndi");
      }
    }
    const [mehndi] = db.select().from(events).where(eq(events.name, "Mehndi")).all();
    db.delete(guestEvents).where(eq(guestEvents.eventId, mehndi!.id)).run();
    db.delete(events).where(eq(events.id, mehndi!.id)).run();

    const res = await editorPreview(app, { desiredState: draft, scope: "guests" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { reason: string }).reason).toBe("stale_draft");
  });

  it("refuses attendance naming an event that no longer exists", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const draft = draftFromDb(db);
    draft.families[0]!.guests[0]!.eventNames = ["Mehndi", "Afterparty"];

    const res = await editorPreview(app, {
      desiredState: { events: [], families: draft.families },
      scope: "guests",
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { reason: string }).reason).toBe("stale_draft");
  });
});

describe("POST /changes/apply — an editor save that empties a half must be confirmed", () => {
  async function previewClear(
    app: ReturnType<typeof buildApp>["app"],
    body: { desiredState: unknown; scope: "guests" | "events" },
  ) {
    const res = await editorPreview(app, body);
    expect(res.status).toBe(200);
    return (await res.json()) as {
      changeId: string;
      clears: { events: number; households: number } | null;
    };
  }

  it("removes every household only with the preview's count echoed back", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const { changeId, clears } = await previewClear(app, {
      desiredState: { events: draftFromDb(db).events, families: [] },
      scope: "guests",
    });
    expect(clears).toEqual({ events: 0, households: 2 });

    const unconfirmed = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(unconfirmed.status).toBe(400);
    expect(((await unconfirmed.json()) as { reason: string }).reason).toBe("unconfirmed_clear");
    expect(db.select().from(families).all()).toHaveLength(2);

    const mismatched = await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId,
      confirmClears: { events: 0, households: 1 },
    });
    expect(mismatched.status).toBe(409);
    expect(db.select().from(families).all()).toHaveLength(2);

    const confirmed = await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId,
      confirmClears: clears,
    });
    expect(confirmed.status).toBe(200);
    expect(db.select().from(families).all()).toHaveLength(0);
  });

  it("removes every event only with the preview's count echoed back", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const { changeId, clears } = await previewClear(app, {
      desiredState: { events: [], families: [] },
      scope: "events",
    });
    expect(clears).toEqual({ events: 2, households: 0 });

    const unconfirmed = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(unconfirmed.status).toBe(400);
    expect(db.select().from(events).all()).toHaveLength(2);

    const confirmed = await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId,
      confirmClears: clears,
    });
    expect(confirmed.status).toBe(200);
    expect(db.select().from(events).all()).toHaveLength(0);
    expect(db.select().from(families).all()).toHaveLength(2);
  });

  it("asks nothing of a save that still leaves households standing", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const draft = draftFromDb(db);
    const { changeId, clears } = await previewClear(app, {
      desiredState: { ...draft, families: draft.families.slice(0, 1) },
      scope: "guests",
    });
    expect(clears).toBeNull();
    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(200);
    expect(db.select().from(families).all()).toHaveLength(1);
  });

  it("asks nothing of an empty draft on a wedding with nothing to remove", async () => {
    const { app } = buildApp();
    const { changeId, clears } = await previewClear(app, {
      desiredState: { events: [], families: [] },
      scope: "guests",
    });
    expect(clears).toBeNull();
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
  });

  it("400s a confirmation that is not two counts", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    for (const confirmClears of [null, { events: "0", households: 2 }]) {
      const { changeId } = await previewClear(app, {
        desiredState: { events: draftFromDb(db).events, families: [] },
        scope: "guests",
      });
      const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId, confirmClears });
      expect(res.status).toBe(400);
      expect(await jsonBody(res)).toEqual({ error: "Missing or invalid fields" });
      expect(db.select().from(families).all()).toHaveLength(2);
    }
  });

  it("asks nothing of a spreadsheet upload that removes nothing", async () => {
    const { app } = buildApp();
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    expect(((await res.json()) as { clears: unknown }).clears).toBeNull();
  });
});

describe("POST /changes/revert", () => {
  it("reverts an applied change to its before-image", async () => {
    const { app, db } = buildApp();

    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const id = ((await preview.json()) as { changeId: string }).changeId;
    await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: id });
    expect(db.select().from(families).all()).toHaveLength(2);

    const revert = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: id });
    expect(revert.status).toBe(200);
    expect(db.select().from(families).all()).toHaveLength(0);
  });

  it("409s a change that was only previewed, and changes nothing", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const draft = draftFromDb(db);
    const preview = await editorPreview(app, {
      desiredState: { ...draft, families: draft.families.slice(0, 1) },
      scope: "guests",
    });
    const { changeId } = (await preview.json()) as { changeId: string };
    const head = await headOf(app);

    const res = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual({ error: "Change is not applied" });
    expect(db.select().from(families).all()).toHaveLength(2);
    expect(await headOf(app)).toBe(head);
  });

  it("409s a change that is already reverted", async () => {
    const { app, db } = buildApp();
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const id = ((await preview.json()) as { changeId: string }).changeId;
    await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: id });
    expect((await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: id })).status).toBe(200);

    await seedSheets(app);
    const again = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: id });
    expect(again.status).toBe(409);
    expect(db.select().from(families).all()).toHaveLength(2);
  });
});

describe("POST /changes/revert — restores only the half the change saved", () => {
  it("reverting an events-editor save leaves a later guests-editor save standing", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const ada = db.select().from(guests).where(eq(guests.firstName, "Ada")).all()[0]!;
    const bo = db.select().from(guests).where(eq(guests.firstName, "Bo")).all()[0]!;

    const eventsDraft = draftFromDb(db);
    const eventsSave = await editorPreview(app, {
      desiredState: {
        events: eventsDraft.events.filter((e) => e.name !== "Reception"),
        families: [],
      },
      scope: "events",
    });
    const eventsSaveId = ((await eventsSave.clone().json()) as { changeId: string }).changeId;
    await applyChange(app, eventsSave);

    const guestsDraft = draftFromDb(db);
    const testfamily = guestsDraft.families.find((f) => f.familyName === "Testfamily")!;
    const cy = { firstName: "Cy", lastName: "", nickname: null, eventNames: ["Mehndi"] };
    await applyChange(
      app,
      await editorPreview(app, {
        desiredState: {
          ...guestsDraft,
          families: [
            ...guestsDraft.families.filter((f) => f !== testfamily),
            { ...testfamily, guests: [...testfamily.guests, cy] },
          ],
        },
        scope: "guests",
      }),
    );

    const revert = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: eventsSaveId });
    expect(revert.status).toBe(200);

    const reception = db.select().from(events).where(eq(events.name, "Reception")).all()[0]!;
    const invited = db
      .select({ guestId: guestEvents.guestId })
      .from(guestEvents)
      .where(eq(guestEvents.eventId, reception.id))
      .all()
      .map((l) => l.guestId)
      .toSorted();
    expect(invited).toEqual([ada.id, bo.id].toSorted());
    expect(db.select().from(guests).where(eq(guests.firstName, "Cy")).all()).toHaveLength(1);
  });

  describe("who may revert", () => {
    async function appliedChange(
      app: ReturnType<typeof buildApp>["app"],
      db: ReturnType<typeof buildApp>["db"],
    ) {
      const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv: GUESTS_CSV,
      });
      const changeId = ((await preview.clone().json()) as { changeId: string }).changeId;
      await applyChange(app, preview);
      const stillApplied = () => {
        const [row] = db
          .select({ status: imports.status })
          .from(imports)
          .where(eq(imports.id, changeId))
          .all();
        expect(row!.status).toBe("applied");
        expect(db.select().from(families).all()).toHaveLength(2);
      };
      return { changeId, stillApplied };
    }

    it("401s a request with no credential", async () => {
      const { app, db } = buildApp();
      const { changeId, stillApplied } = await appliedChange(app, db);
      const res = await appRequest(app, `${CHANGES_BASE}/revert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changeId }),
      });
      expect(res.status).toBe(401);
      stillApplied();
    });

    it("401s a cookie that names no session", async () => {
      const { app, db } = buildApp();
      const { changeId, stillApplied } = await appliedChange(app, db);
      await seedOrganiserSession(db, "usr_dev_bootstrap_owner");
      const res = await cookiePost(app, `${CHANGES_BASE}/revert`, "nosuchtoken", { changeId });
      expect(res.status).toBe(401);
      stillApplied();
    });

    it("403s a viewer co-host", async () => {
      const { app, db } = buildApp();
      const { changeId, stillApplied } = await appliedChange(app, db);
      db.insert(weddingHosts)
        .values({
          id: "whost_revert_viewer",
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: "usr_revert_viewer",
          addedByOsnProfileId: "usr_dev_bootstrap_owner",
          role: "viewer",
          createdAt: Temporal.Now.instant(),
        })
        .run();
      const res = await appRequest(app, `${CHANGES_BASE}/revert`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await auth.sign("usr_revert_viewer")}`,
        },
        body: JSON.stringify({ changeId }),
      });
      expect(res.status).toBe(403);
      expect(await jsonBody(res)).toEqual({ error: "read_only_role" });
      stillApplied();
    });
  });

  it("answers 402 and changes nothing when a guests revert would pass a cap that shrank since", async () => {
    const { app, db } = buildApp();
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    const guestRows = (n: number) =>
      Array.from({ length: n }, (_, i) => `1,Bigfamily,Guest${i},Bigfamily,no,no`);
    const header = "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception";
    await applyChange(
      app,
      await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv: [header, ...guestRows(101)].join("\n"),
      }),
    );
    const trim = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      guestsCsv: [header, ...guestRows(100)].join("\n"),
    });
    const trimId = ((await trim.clone().json()) as { changeId: string }).changeId;
    await applyChange(app, trim);
    setTier(db, BOOTSTRAP_WEDDING_ID, "ivory");

    const res = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: trimId });
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toMatchObject({
      error: "payment_required",
      tier: "gold",
      limit: 100,
    });
    expect(db.select().from(guests).all()).toHaveLength(100);
    const [row] = db
      .select({ status: imports.status })
      .from(imports)
      .where(eq(imports.id, trimId))
      .all();
    expect(row!.status).toBe("applied");
  });

  it("answers 500, not 402, when a revert's write fails for another reason", async () => {
    const { app, db } = buildApp();
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const changeId = ((await preview.clone().json()) as { changeId: string }).changeId;
    await applyChange(app, preview);
    failStatements(db, (q) => q.startsWith('delete from "families"'));

    const res = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId });
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Revert failed" });
  });

  it("answers 402 when the guests a revert re-creates find the cap reached while it writes", async () => {
    const { app, db } = buildApp();
    const guestRows = (n: number) =>
      Array.from({ length: n }, (_, i) => `1,Bigfamily,Guest${i},Bigfamily,no,no`);
    const header = "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception";
    await applyChange(
      app,
      await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv: [header, ...guestRows(100)].join("\n"),
      }),
    );
    const trim = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      guestsCsv: [header, ...guestRows(99)].join("\n"),
    });
    const trimId = ((await trim.clone().json()) as { changeId: string }).changeId;
    await applyChange(app, trim);
    const [household] = db
      .select({ id: families.id })
      .from(families)
      .where(eq(families.familyName, "Bigfamily"))
      .all();
    beforeStatement(db, /^insert into "guests"/, () => addPlusOne(db, household!.id));
    const headBefore = await headOf(app);

    const res = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: trimId });
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual({
      error: "payment_required",
      entitlement: "capacity",
      tier: "gold",
      limit: 100,
      current: 100,
    });
    expect(await headOf(app)).toBe(String(Number(headBefore) + 1));
    expect(db.select().from(guests).all()).toHaveLength(100);
    const [row] = db
      .select({ status: imports.status })
      .from(imports)
      .where(eq(imports.id, trimId))
      .all();
    expect(row!.status).toBe("applied");
  });
});

function addPlusOne(db: ReturnType<typeof buildApp>["db"], familyId: string): void {
  const [inviter] = db
    .select({ id: guests.id })
    .from(guests)
    .where(eq(guests.familyId, familyId))
    .limit(1)
    .all();
  const now = Temporal.Now.instant();
  db.insert(guests)
    .values({
      id: crypto.randomUUID(),
      familyId,
      firstName: "Plus",
      source: "manual",
      plusOneOfGuestId: inviter!.id,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

describe("POST /changes/preview — provenance default + removeManual toggle", () => {
  async function seedManual(
    app: ReturnType<typeof buildApp>["app"],
    db: ReturnType<typeof buildApp>["db"],
  ) {
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId: ((await preview.json()) as { changeId: string }).changeId,
    });
    const now = Temporal.Now.instant();
    db.insert(families)
      .values({
        id: crypto.randomUUID(),
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "MANUAL-ROUTE-0001",
        familyName: "Handadded",
        source: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  it("default: a CSV re-import leaves the manual household intact", async () => {
    const { app, db } = buildApp();
    await seedManual(app, db);

    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const plan = (
      (await preview.json()) as { plan: { familyRemoves: Array<{ familyName: string }> } }
    ).plan;
    expect(plan.familyRemoves.map((f) => f.familyName)).not.toContain("Handadded");
  });

  it("removeManual=true: the CSV re-import removes the manual household", async () => {
    const { app, db } = buildApp();
    await seedManual(app, db);

    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
      removeManual: true,
    });
    const plan = (
      (await preview.json()) as { plan: { familyRemoves: Array<{ familyName: string }> } }
    ).plan;
    expect(plan.familyRemoves.map((f) => f.familyName)).toContain("Handadded");
  });

  it("apply treats a corrupt stored removeManual as false, not as truthy", async () => {
    const { app, db } = buildApp();
    await seedManual(app, db);

    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await preview.json()) as { changeId: string };

    const row = db.select().from(imports).where(eq(imports.id, changeId)).all()[0]!;
    const summary = JSON.parse(row.summary) as Record<string, unknown>;
    summary.removeManual = "false";
    db.update(imports)
      .set({ summary: JSON.stringify(summary) })
      .where(eq(imports.id, changeId))
      .run();

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(200);
    expect(
      db
        .select()
        .from(families)
        .all()
        .map((f) => f.familyName),
    ).toContain("Handadded");
  });

  it("apply treats a stored removeManual of 1 the same way", async () => {
    const { app, db } = buildApp();
    await seedManual(app, db);

    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await preview.json()) as { changeId: string };

    const row = db.select().from(imports).where(eq(imports.id, changeId)).all()[0]!;
    const summary = JSON.parse(row.summary) as Record<string, unknown>;
    summary.removeManual = 1;
    db.update(imports)
      .set({ summary: JSON.stringify(summary) })
      .where(eq(imports.id, changeId))
      .run();

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(200);
    expect(
      db
        .select()
        .from(families)
        .all()
        .map((f) => f.familyName),
    ).toContain("Handadded");
  });
});

describe("authz — /changes gate", () => {
  it("403s a non-member before parsing the body, not 400", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, `${CHANGES_BASE}/preview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign("usr_not_a_member")}`,
      },
      body: "{not json",
    });
    expect(res.status).toBe(403);
  });

  it("401 without an OSN JWT", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, `${CHANGES_BASE}/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV }),
    });
    expect(res.status).toBe(401);
  });

  it("403 read_only_role for a viewer co-host", async () => {
    const { app, db } = buildApp();
    db.insert(weddingHosts)
      .values({
        id: "whost_changes_viewer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_changes_viewer",
        addedByOsnProfileId: "usr_dev_bootstrap_owner",
        role: "viewer",
        createdAt: Temporal.Now.instant(),
      })
      .run();

    const res = await appRequest(app, `${CHANGES_BASE}/preview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await auth.sign("usr_changes_viewer")}`,
      },
      body: JSON.stringify({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV }),
    });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "read_only_role" });
  });

  describe("who may apply", () => {
    async function previewedChange(
      app: ReturnType<typeof buildApp>["app"],
      db: ReturnType<typeof buildApp>["db"],
    ) {
      const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv: GUESTS_CSV,
      });
      const changeId = ((await preview.json()) as { changeId: string }).changeId;
      const stillPreview = () => {
        const [row] = db
          .select({ status: imports.status })
          .from(imports)
          .where(eq(imports.id, changeId))
          .all();
        expect(row!.status).toBe("preview");
        expect(db.select().from(guests).all()).toHaveLength(0);
      };
      return { changeId, stillPreview };
    }

    it("401s a request with no credential", async () => {
      const { app, db } = buildApp();
      const { changeId, stillPreview } = await previewedChange(app, db);
      const res = await appRequest(app, `${CHANGES_BASE}/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changeId }),
      });
      expect(res.status).toBe(401);
      stillPreview();
    });

    it("401s a cookie that names no session", async () => {
      const { app, db } = buildApp();
      const { changeId, stillPreview } = await previewedChange(app, db);
      await seedOrganiserSession(db, "usr_dev_bootstrap_owner");
      const res = await cookiePost(app, `${CHANGES_BASE}/apply`, "nosuchtoken", { changeId });
      expect(res.status).toBe(401);
      stillPreview();
    });

    it("403s a viewer co-host", async () => {
      const { app, db } = buildApp();
      const { changeId, stillPreview } = await previewedChange(app, db);
      db.insert(weddingHosts)
        .values({
          id: "whost_apply_viewer",
          weddingId: BOOTSTRAP_WEDDING_ID,
          osnProfileId: "usr_apply_viewer",
          addedByOsnProfileId: "usr_dev_bootstrap_owner",
          role: "viewer",
          createdAt: Temporal.Now.instant(),
        })
        .run();
      const res = await appRequest(app, `${CHANGES_BASE}/apply`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await auth.sign("usr_apply_viewer")}`,
        },
        body: JSON.stringify({ changeId }),
      });
      expect(res.status).toBe(403);
      expect(await jsonBody(res)).toEqual({ error: "read_only_role" });
      stillPreview();
    });
  });

  it("lets an editor co-host preview + apply", async () => {
    const { app, db } = buildApp();
    db.insert(weddingHosts)
      .values({
        id: "whost_changes_editor",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_changes_editor",
        addedByOsnProfileId: "usr_dev_bootstrap_owner",
        role: "editor",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const editorBearer = await auth.sign("usr_changes_editor");
    const previewRes = await appRequest(app, `${CHANGES_BASE}/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${editorBearer}` },
      body: JSON.stringify({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV }),
    });
    expect(previewRes.status).toBe(200);
    const id = ((await previewRes.json()) as { changeId: string }).changeId;
    const applyRes = await appRequest(app, `${CHANGES_BASE}/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${editorBearer}` },
      body: JSON.stringify({ changeId: id }),
    });
    expect(applyRes.status).toBe(200);
  });

  it("multi-tenant: a change previewed on one wedding cannot be applied via another", async () => {
    const { app, db } = buildApp();

    const OTHER = "wed_other_changes";
    const now = Temporal.Now.instant();
    insertWedding(db, {
      id: OTHER,
      slug: "other-changes",
      displayName: "Other",
      createdAt: now,
      updatedAt: now,
      owners: ["usr_dev_bootstrap_owner"],
    });

    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const id = ((await preview.json()) as { changeId: string }).changeId;

    const applyOther = await appRequest(app, `/api/organiser/weddings/${OTHER}/changes/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify({ changeId: id }),
    });
    expect(applyOther.status).toBe(404);
  });
});

const ORGANISER_COOKIE_NAME = "cire_org_session";

function cookiePost(
  app: ReturnType<typeof buildApp>["app"],
  path: string,
  sessionToken: string,
  body: object,
  extra: { origin?: string; bearer?: string } = {},
) {
  return appRequest(app, path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: `${ORGANISER_COOKIE_NAME}=${sessionToken}`,
      ...(extra.origin ? { Origin: extra.origin } : {}),
      ...(extra.bearer ? { Authorization: `Bearer ${extra.bearer}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe("authn — the organiser session cookie on /changes", () => {
  const csvBody = { eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV };

  it("lets a live session cookie preview and apply, as a bearer does", async () => {
    const { app, db } = buildApp();
    const session = await seedOrganiserSession(db, "usr_dev_bootstrap_owner");

    const previewRes = await cookiePost(app, `${CHANGES_BASE}/preview`, session, csvBody);
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      changeId: string;
      baseRevision: string;
      plan: { familyCreates: unknown[] };
    };
    expect(preview.baseRevision).toBe("0");
    expect(preview.plan.familyCreates).toHaveLength(2);

    const applyRes = await cookiePost(app, `${CHANGES_BASE}/apply`, session, {
      changeId: preview.changeId,
    });
    expect(applyRes.status).toBe(200);
    expect(db.select().from(events).all()).toHaveLength(2);
    expect(db.select().from(families).all()).toHaveLength(2);
    expect(db.select().from(guests).all()).toHaveLength(2);
  });

  it("401s a cookie that names no session, with no bearer to fall back on", async () => {
    const { app, db } = buildApp();
    await seedOrganiserSession(db, "usr_dev_bootstrap_owner");
    const res = await cookiePost(app, `${CHANGES_BASE}/preview`, "nosuchtoken", csvBody);
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
    expect(db.select().from(imports).all()).toHaveLength(0);
  });

  it("401s the same cookie once its session has expired", async () => {
    const { app, db } = buildApp();
    const session = await seedOrganiserSession(db, "usr_dev_bootstrap_owner");
    expect((await cookiePost(app, `${CHANGES_BASE}/preview`, session, csvBody)).status).toBe(200);
    expect(db.select().from(imports).all()).toHaveLength(1);

    db.update(organiserSessions)
      .set({
        expiresAt: Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds - 60_000,
        ),
      })
      .where(eq(organiserSessions.osnProfileId, "usr_dev_bootstrap_owner"))
      .run();

    const res = await cookiePost(app, `${CHANGES_BASE}/preview`, session, csvBody);
    expect(res.status).toBe(401);
    expect(await jsonBody(res)).toEqual({ error: "unauthorised" });
    expect(db.select().from(imports).all()).toHaveLength(1);
  });

  it("403s a live cookie whose profile is not on the wedding", async () => {
    const { app, db } = buildApp();
    const session = await seedOrganiserSession(db, "usr_not_a_member");
    const res = await cookiePost(app, `${CHANGES_BASE}/preview`, session, csvBody);
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
    expect(db.select().from(imports).all()).toHaveLength(0);
  });

  it("403s a live cookie sent from a foreign origin — the route sits behind the origin guard", async () => {
    const { app, db } = buildApp();
    const session = await seedOrganiserSession(db, "usr_dev_bootstrap_owner");
    const res = await cookiePost(app, `${CHANGES_BASE}/preview`, session, csvBody, {
      origin: "http://evil.example",
    });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden", message: "Origin not allowed" });
    expect(db.select().from(imports).all()).toHaveLength(0);
  });

  it("reads a live cookie before a bearer — the cookie's profile is the caller", async () => {
    const { app, db } = buildApp();
    const session = await seedOrganiserSession(db, "usr_not_a_member");
    const res = await cookiePost(app, `${CHANGES_BASE}/preview`, session, csvBody, { bearer });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "forbidden" });
  });

  it("falls through to the bearer when the cookie names no session", async () => {
    const { app } = buildApp();
    const res = await cookiePost(app, `${CHANGES_BASE}/preview`, "nosuchtoken", csvBody, {
      bearer,
    });
    expect(res.status).toBe(200);
  });
});

describe("POST /changes/apply — 402 on capacity breach", () => {
  function buildLargeGuestsCsv(n: number): string {
    const header = "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception";
    const rows = Array.from({ length: n }, (_, i) => `1,Bigfamily,Guest${i},Bigfamily,no,no`);
    return [header, ...rows].join("\n");
  }

  it("applying a change that would exceed the cap returns 402 with payment_required body and persists no guests", async () => {
    const { app, db } = buildApp();

    const guestsCsv = buildLargeGuestsCsv(101);

    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv,
    });
    expect(previewRes.status).toBe(200);
    const { changeId } = (await previewRes.json()) as { changeId: string };

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(402);
    const body = (await applyRes.json()) as Record<string, unknown>;
    expect(body).toEqual({
      error: "payment_required",
      tier: "gold",
      entitlement: "capacity",
      limit: 100,
      current: 0,
    });

    expect(db.select().from(guests).all()).toHaveLength(0);
    expect(db.select().from(families).all()).toHaveLength(0);
    const [row] = db
      .select({ status: imports.status })
      .from(imports)
      .where(eq(imports.id, changeId))
      .all();
    expect(row!.status).toBe("preview");
  });

  it("the same preview applies after an upgrade — a refused apply does not move the head", async () => {
    const { app, db } = buildApp();
    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: buildLargeGuestsCsv(101),
    });
    const { changeId } = (await previewRes.json()) as { changeId: string };
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(402);
    expect(await headOf(app)).toBe("0");

    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
    expect(db.select().from(guests).all()).toHaveLength(101);
  });

  it("answers 500, not 402, when the write fails for another reason", async () => {
    const { app, db } = buildApp();
    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await previewRes.json()) as { changeId: string };
    failStatements(db, (q) => q.startsWith('insert into "families"'));

    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(res.status).toBe(500);
    expect(await jsonBody(res)).toEqual({ error: "Apply failed" });
  });

  it("answers 402 and moves the head when the cap is reached while the change writes", async () => {
    const { app, db } = buildApp();
    const now = Temporal.Now.instant();
    db.insert(families)
      .values({
        id: "fam_by_hand",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "BYHAND-0001",
        familyName: "Byhand",
        source: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    for (let i = 0; i < 99; i++) {
      db.insert(guests)
        .values({
          id: `g_by_hand_${i}`,
          familyId: "fam_by_hand",
          firstName: `Hand${i}`,
          source: "manual",
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
        "1,Newfamily,Cy,Newfamily,no,no",
      ].join("\n"),
    });
    const { changeId } = (await previewRes.json()) as { changeId: string };
    beforeStatement(db, /^insert into "guests"/, () => addPlusOne(db, "fam_by_hand"));

    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(res.status).toBe(402);
    expect(await jsonBody(res)).toEqual({
      error: "payment_required",
      entitlement: "capacity",
      tier: "gold",
      limit: 100,
      current: 100,
      reason: "head_moved",
    });
    expect(await headOf(app)).toBe("1");
    expect(db.select().from(guests).all()).toHaveLength(100);
    const [row] = db
      .select({ status: imports.status })
      .from(imports)
      .where(eq(imports.id, changeId))
      .all();
    expect(row!.status).toBe("preview");
  });

  it("applying a change within cap succeeds; a Gold wedding admits up to 500", async () => {
    const { app, db } = buildApp();
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");

    const guestsCsv = buildLargeGuestsCsv(101);
    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv,
    });
    const { changeId } = (await previewRes.json()) as { changeId: string };

    const applyRes = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(applyRes.status).toBe(200);
    expect(db.select().from(guests).all()).toHaveLength(101);
  });

  it("names Crimson past 500 on Gold, and no tier past 1000", async () => {
    const { app, db } = buildApp();
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
    const refused = async (n: number) => {
      const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv: buildLargeGuestsCsv(n),
      });
      const { changeId } = (await previewRes.json()) as { changeId: string };
      const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
      expect(res.status).toBe(402);
      return (await res.json()) as { tier: string | null; limit: number };
    };
    expect(await refused(501)).toMatchObject({ tier: "crimson", limit: 500 });
    setTier(db, BOOTSTRAP_WEDDING_ID, "crimson");
    expect(await refused(1001)).toMatchObject({ tier: null, limit: 1000 });
  });
});

describe("POST /changes/apply — a preview expires", () => {
  afterEach(() => {
    setSystemTime();
  });

  type TestApp = ReturnType<typeof buildApp>;

  function previewedAt(db: TestApp["db"], changeId: string, uploadedAt: number) {
    db.update(imports).set({ uploadedAt }).where(eq(imports.id, changeId)).run();
  }

  const expired = () =>
    Temporal.Now.instant().epochMilliseconds - PREVIEW_EXPIRES_AFTER_MS - 60_000;

  function beforeKeys(r2: TestApp["r2"], changeId: string) {
    return [...r2._store.keys()].filter((k) => k.startsWith(`imports/${changeId}/before/`));
  }

  async function sheetPreview(app: TestApp["app"], guestsCsv = GUESTS_CSV) {
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv,
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { changeId: string }).changeId;
  }

  const EXPIRED_BODY = {
    error: "This preview has expired — preview the change again",
    reason: "preview_expired",
  };

  it("refuses an expired spreadsheet preview before reading its sheets", async () => {
    const { app, db, r2 } = buildApp();
    const changeId = await sheetPreview(app);
    previewedAt(db, changeId, expired());
    let reads = 0;
    const get = r2.get.bind(r2);
    r2.get = (key: string) => {
      reads += 1;
      return get(key);
    };

    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual(EXPIRED_BODY);
    expect(reads).toBe(0);
  });

  it("refuses an expired editor preview", async () => {
    const { app, db } = buildApp();
    const previewRes = await editorPreview(app, {
      desiredState: { events: [], families: [] },
      scope: "guests",
    });
    expect(previewRes.status).toBe(200);
    const { changeId } = (await previewRes.json()) as { changeId: string };
    previewedAt(db, changeId, expired());

    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual(EXPIRED_BODY);
  });

  it("refuses a retry before it puts the before-image again", async () => {
    const { app, db, r2 } = buildApp();
    const header = "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception";
    const rows = Array.from({ length: 101 }, (_, i) => `1,Bigfamily,Guest${i},Bigfamily,no,no`);
    const changeId = await sheetPreview(app, [header, ...rows].join("\n"));
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(402);
    expect(beforeKeys(r2, changeId)).toHaveLength(2);

    for (const key of beforeKeys(r2, changeId)) r2._store.delete(key);
    previewedAt(db, changeId, expired());
    setTier(db, BOOTSTRAP_WEDDING_ID, "gold");

    const retry = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(retry.status).toBe(409);
    expect(await jsonBody(retry)).toEqual(EXPIRED_BODY);
    expect(beforeKeys(r2, changeId)).toEqual([]);
  });

  it("leaves a preview whose before-image store failed open to a retry", async () => {
    const { app, db, r2 } = buildApp();
    const changeId = await sheetPreview(app);
    const put = r2.put.bind(r2);
    r2.put = (key: string, value: string) => {
      if (key.includes("/before/")) throw new Error("R2 unavailable");
      return put(key, value);
    };

    const failed = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(failed.status).toBe(500);
    const [wedding] = db
      .select({ rev: weddings.changeRev, claim: weddings.changeClaim })
      .from(weddings)
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .all();
    expect(wedding).toEqual({ rev: 0, claim: null });

    r2.put = put;
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
  });

  it("writes nothing and leaves the wedding free for the next change", async () => {
    const { app, db, r2 } = buildApp();
    const changeId = await sheetPreview(app);
    previewedAt(db, changeId, expired());

    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(409);
    const [row] = db.select().from(imports).where(eq(imports.id, changeId)).all();
    expect(row!.status).toBe("preview");
    expect(row!.beforeEventsR2Key).toBeNull();
    expect(row!.beforeGuestsR2Key).toBeNull();
    expect(beforeKeys(r2, changeId)).toEqual([]);
    expect(db.select().from(families).all()).toHaveLength(0);
    expect(db.select().from(events).all()).toHaveLength(0);
    const [wedding] = db
      .select({ rev: weddings.changeRev, claim: weddings.changeClaim })
      .from(weddings)
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .all();
    expect(wedding).toEqual({ rev: 0, claim: null });

    const fresh = await sheetPreview(app);
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: fresh })).status).toBe(200);
  });

  it("refuses a preview exactly at the cut-off and applies one a millisecond younger", async () => {
    const now = Temporal.Now.instant().epochMilliseconds;
    setSystemTime(now);
    const { app, db, r2 } = buildApp();

    const atCutOff = await sheetPreview(app);
    previewedAt(db, atCutOff, now - PREVIEW_EXPIRES_AFTER_MS);
    let reads = 0;
    const get = r2.get.bind(r2);
    r2.get = (key: string) => {
      reads += 1;
      return get(key);
    };
    const refused = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: atCutOff });
    expect(refused.status).toBe(409);
    expect(await jsonBody(refused)).toEqual(EXPIRED_BODY);
    expect(reads).toBe(0);

    const younger = await sheetPreview(app);
    previewedAt(db, younger, now - PREVIEW_EXPIRES_AFTER_MS + 1);
    const applied = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: younger });
    expect(applied.status).toBe(200);
  });

  it("refuses at the before-image store a preview that reached the cut-off during the apply", async () => {
    const now = Temporal.Now.instant().epochMilliseconds;
    setSystemTime(now);
    const { app, db, r2 } = buildApp();
    const changeId = await sheetPreview(app);
    previewedAt(db, changeId, now - PREVIEW_EXPIRES_AFTER_MS + 1);

    const get = r2.get.bind(r2);
    r2.get = (key: string) => {
      setSystemTime(now + 1);
      return get(key);
    };

    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toEqual(EXPIRED_BODY);
    expect(beforeKeys(r2, changeId)).toEqual([]);
    const [row] = db.select().from(imports).where(eq(imports.id, changeId)).all();
    expect(row!.status).toBe("preview");
    expect(row!.beforeEventsR2Key).toBeNull();
    expect(row!.beforeGuestsR2Key).toBeNull();
    const [wedding] = db
      .select({ rev: weddings.changeRev, claim: weddings.changeClaim })
      .from(weddings)
      .where(eq(weddings.id, BOOTSTRAP_WEDDING_ID))
      .all();
    expect(wedding).toEqual({ rev: 0, claim: null });
  });

  it("answers 404, not expired, for an old change applied through another wedding", async () => {
    const { app, db } = buildApp();
    const OTHER = "wed_other_expiry";
    const now = Temporal.Now.instant();
    insertWedding(db, {
      id: OTHER,
      slug: "other-expiry",
      displayName: "Other",
      createdAt: now,
      updatedAt: now,
      owners: ["usr_dev_bootstrap_owner"],
    });
    const changeId = await sheetPreview(app);
    previewedAt(db, changeId, expired());

    const res = await ownerPost(app, `/api/organiser/weddings/${OTHER}/changes/apply`, {
      changeId,
    });
    expect(res.status).toBe(404);
  });

  it("says the head moved, not expired, when both are true", async () => {
    const { app, db } = buildApp();
    const stale = await sheetPreview(app);
    const other = await sheetPreview(app);
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: other })).status).toBe(200);
    previewedAt(db, stale, expired());

    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: stale });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { reason: string }).reason).toBe("head_moved");
  });
});

describe("POST /changes/apply — change-row guards", () => {
  it("404s an unknown changeId", async () => {
    const { app } = buildApp();
    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: "nonexistent" });
    expect(res.status).toBe(404);
  });

  it("409s a change that has left preview status (TOCTOU defence)", async () => {
    const { app, db } = buildApp();
    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await previewRes.json()) as { changeId: string };
    db.update(imports).set({ status: "applied" }).where(eq(imports.id, changeId)).run();

    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(res.status).toBe(409);
  });

  it("400s an apply body that names `importId` rather than `changeId`", async () => {
    const { app } = buildApp();
    const previewRes = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await previewRes.json()) as { changeId: string };

    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { importId: changeId });
    expect(res.status).toBe(400);
  });
});

describe("the /import alias is gone", () => {
  it("404s the old preview path", async () => {
    const { app } = buildApp();
    const res = await ownerPost(
      app,
      `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/import/preview`,
      { eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV },
    );
    expect(res.status).toBe(404);
  });
});

describe("POST /changes/preview — 1MB payload cap", () => {
  it("413s a body that declares more than 1MB", async () => {
    const { app } = buildApp();
    const res = await appRequest(app, `${CHANGES_BASE}/preview`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bearer}`,
        "Content-Length": String(2 * 1024 * 1024),
      },
      body: JSON.stringify({ eventsCsv: EVENTS_CSV, guestsCsv: GUESTS_CSV }),
    });
    expect(res.status).toBe(413);
  });

  it("413s a body that really is over 1MB when the header is absent", async () => {
    const { app } = buildApp();
    const pad = "x".repeat(100);
    const fat = [
      "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
      ...Array.from(
        { length: 4_900 },
        (_, i) => `${i},Testfamily${pad}${i},Ada${pad}${i},Testfamily${i},yes,yes`,
      ),
    ].join("\n");
    expect(new TextEncoder().encode(fat).length).toBeGreaterThan(1024 * 1024);

    const res = await appRequest(app, `${CHANGES_BASE}/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify({ eventsCsv: EVENTS_CSV, guestsCsv: fat }),
    });
    expect(res.status).toBe(413);
  });
});

describe("GET /changes/list — history paging", () => {
  async function seedChange(app: ReturnType<typeof buildApp>["app"]) {
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    return ((await res.json()) as { changeId: string }).changeId;
  }

  it("names the halves a revert of each change restores", async () => {
    const { app, db } = buildApp();
    const both = await seedChange(app);
    const eventsOnly = (
      (await (
        await ownerPost(app, `${CHANGES_BASE}/preview`, { eventsCsv: EVENTS_CSV })
      ).json()) as { changeId: string }
    ).changeId;
    const guestsOnly = (
      (await (
        await ownerPost(app, `${CHANGES_BASE}/preview`, {
          guestsCsv: "Family ID,Family Name,Guest First Name,Guest Last Name\n1,Testfamily,Ada,T",
        })
      ).json()) as { changeId: string }
    ).changeId;
    db.update(imports).set({ summary: "{}" }).where(eq(imports.id, both)).run();

    const res = await ownerGet(app, `${CHANGES_BASE}/list`);
    const body = (await res.json()) as { imports: { id: string; scope: string }[] };
    const scopeOf = new Map(body.imports.map((i) => [i.id, i.scope]));
    expect(scopeOf.get(both)).toBe("both");
    expect(scopeOf.get(eventsOnly)).toBe("events");
    expect(scopeOf.get(guestsOnly)).toBe("guests");
  });

  it("pages on `?limit` and `?cursor`", async () => {
    const { app, db } = buildApp();
    const id1 = await seedChange(app);
    db.update(imports).set({ uploadedAt: 1_000 }).where(eq(imports.id, id1)).run();
    const id2 = await seedChange(app);
    db.update(imports).set({ uploadedAt: 2_000 }).where(eq(imports.id, id2)).run();
    const id3 = await seedChange(app);
    db.update(imports).set({ uploadedAt: 3_000 }).where(eq(imports.id, id3)).run();

    const page1Res = await ownerGet(app, `${CHANGES_BASE}/list?limit=2`);
    const page1 = (await page1Res.json()) as {
      imports: { id: string }[];
      nextCursor: number | null;
    };
    expect(page1.imports.map((i) => i.id)).toEqual([id3, id2]);
    expect(page1.nextCursor).toBe(2_000);

    const page2Res = await ownerGet(app, `${CHANGES_BASE}/list?limit=2&cursor=2000`);
    const page2 = (await page2Res.json()) as {
      imports: { id: string }[];
      nextCursor: number | null;
    };
    expect(page2.imports.map((i) => i.id)).toEqual([id1]);
    expect(page2.nextCursor).toBeNull();
  });

  it("403s a viewer co-host — the list sits behind the editor gate", async () => {
    const { app, db } = buildApp();
    db.insert(weddingHosts)
      .values({
        id: "whost_list_viewer",
        weddingId: BOOTSTRAP_WEDDING_ID,
        osnProfileId: "usr_list_viewer",
        addedByOsnProfileId: "usr_dev_bootstrap_owner",
        role: "viewer",
        createdAt: Temporal.Now.instant(),
      })
      .run();

    const res = await appRequest(app, `${CHANGES_BASE}/list`, {
      method: "GET",
      headers: { Authorization: `Bearer ${await auth.sign("usr_list_viewer")}` },
    });
    expect(res.status).toBe(403);
    expect(await jsonBody(res)).toEqual({ error: "read_only_role" });
  });

  it("clamps `?limit` to 1..100", async () => {
    const { app } = buildApp();
    await seedChange(app);

    const tiny = await ownerGet(app, `${CHANGES_BASE}/list?limit=0`);
    expect(((await tiny.json()) as { imports: unknown[] }).imports).toHaveLength(1);

    const huge = await ownerGet(app, `${CHANGES_BASE}/list?limit=999`);
    expect(huge.status).toBe(200);
  });
});

describe("wedding scoping: a change is tenant-isolated", () => {
  const OTHER_EVENT = "evt_second_party";
  const OTHER_FAMILY = "fam_second";
  const OTHER_GUEST = "gst_second";

  function addSecondWedding(db: ReturnType<typeof buildApp>["db"]) {
    const now = Temporal.Now.instant();
    insertWedding(db, {
      id: "wed_second",
      slug: "second-wedding",
      displayName: "Second Wedding",
      createdAt: now,
      updatedAt: now,
      owners: ["usr_someone_else"],
    });
    db.insert(events)
      .values({
        id: OTHER_EVENT,
        weddingId: "wed_second",
        slug: "second-party",
        name: "Second Party",
        description: "",
        startAt: "2027-02-02T10:00:00+11:00",
        endAt: "2027-02-02T12:00:00+11:00",
        timezone: "Australia/Sydney",
        address: null,
        dressCodeDescription: null,
        dressCodePalette: null,
        pinterestUrl: null,
        mapsUrl: null,
        sortOrder: 0,
      })
      .run();
    db.insert(families)
      .values({
        id: OTHER_FAMILY,
        weddingId: "wed_second",
        publicId: "SECOND-FAM",
        familyName: "Secondfamily",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guests)
      .values({
        id: OTHER_GUEST,
        familyId: OTHER_FAMILY,
        firstName: "Zoe",
        lastName: "Secondfamily",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  it("previews scoped to the caller's wedding when a second wedding exists", async () => {
    const { app, db } = buildApp();
    addSecondWedding(db);

    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      plan: { eventRemoves: unknown[]; familyRemoves: unknown[]; guestRemoves: unknown[] };
    };
    expect(body.plan.eventRemoves).toHaveLength(0);
    expect(body.plan.familyRemoves).toHaveLength(0);
    expect(body.plan.guestRemoves).toHaveLength(0);
  });

  it("apply only touches the caller's wedding, leaving the other tenant intact", async () => {
    const { app, db } = buildApp();
    addSecondWedding(db);

    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv: GUESTS_CSV,
    });
    const { changeId } = (await res.json()) as { changeId: string };

    const apply = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId });
    expect(apply.status).toBe(200);

    expect(
      db.select().from(events).where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID)).all(),
    ).toHaveLength(2);
    expect(db.select().from(events).where(eq(events.id, OTHER_EVENT)).all()).toHaveLength(1);
    expect(db.select().from(families).where(eq(families.id, OTHER_FAMILY)).all()).toHaveLength(1);
    expect(db.select().from(guests).where(eq(guests.id, OTHER_GUEST)).all()).toHaveLength(1);
  });
});

describe("provenance through the change routes", () => {
  it("an editor save's new household and guest are stored manual, and a sheet re-import keeps them", async () => {
    const { app, db } = buildApp();
    await seedSheets(app);
    const draft = draftFromDb(db);
    draft.families.push({
      familyName: "Handmade",
      guests: [{ firstName: "Cy", lastName: "Handmade", nickname: null, eventNames: ["Mehndi"] }],
    } as (typeof draft.families)[number]);
    await applyChange(app, await editorPreview(app, { desiredState: draft, scope: "guests" }));

    const handmade = db.select().from(families).where(eq(families.familyName, "Handmade")).all();
    expect(handmade.map((f) => f.source)).toEqual(["manual"]);
    const cy = db.select().from(guests).where(eq(guests.firstName, "Cy")).all();
    expect(cy.map((g) => g.source)).toEqual(["manual"]);
    const ada = db.select().from(guests).where(eq(guests.firstName, "Ada")).all();
    expect(ada.map((g) => g.source)).toEqual(["import"]);

    await applyChange(
      app,
      await ownerPost(app, `${CHANGES_BASE}/preview`, {
        eventsCsv: EVENTS_CSV,
        guestsCsv: GUESTS_CSV,
      }),
    );
    expect(
      db.select().from(families).where(eq(families.familyName, "Handmade")).all(),
    ).toHaveLength(1);
  });
});

describe("claimRefused", () => {
  it("names a moved head as head_moved, and a held claim as change_in_progress", () => {
    const set: { status?: number | string } = {};
    expect(
      claimRefused(set, new ChangeConflict({ reason: "moved" }), "State changed — re-preview"),
    ).toEqual({
      error: "State changed — re-preview",
      reason: "head_moved",
    });
    expect(set.status).toBe(409);
    expect(claimRefused(set, new ChangeConflict({ reason: "in_progress" }), "x")).toEqual({
      error: "Another change is being saved — try again in a moment",
      reason: "change_in_progress",
    });
  });
});

describe("a schedule change and the checklist tasks linked to its events", () => {
  type Published = { name: string; kind: unknown };

  function recordingWedding() {
    const db = createDb(":memory:");
    seedBootstrapWedding(db);
    const r2 = createR2Stub();
    const publishes: Published[] = [];
    let rejectNext = false;
    const hub: HubNamespace = {
      getByName: (name) => ({
        publish: async (signal) => {
          publishes.push({ name, kind: (signal as { kind: unknown }).kind });
          if (rejectNext) throw new Error("hub down");
          return 1;
        },
        fetch: async () => new Response(null, { status: 426 }),
      }),
    };
    const app = createApp(db, { r2, osnTestKey: auth.key, realtimeHub: hub });
    return { db, app, publishes, failHub: () => (rejectNext = true) };
  }

  async function linkedWedding() {
    const { db, app, publishes, failHub } = recordingWedding();
    await seedSheets(app);
    const reception = db.select().from(events).where(eq(events.name, "Reception")).get()!;
    const now = Temporal.Now.instant();
    db.insert(tasks)
      .values([
        {
          id: "tsk_cake",
          weddingId: BOOTSTRAP_WEDDING_ID,
          title: "Set up the cake table",
          timeframeBucket: "day_of",
          createdAt: now,
          eventId: reception.id,
          runOffsetMinutes: -60,
        },
        {
          id: "tsk_toast",
          weddingId: BOOTSTRAP_WEDDING_ID,
          title: "Cue the toast",
          timeframeBucket: "day_of",
          createdAt: now,
          eventId: reception.id,
          runOffsetMinutes: 30,
        },
      ])
      .run();
    publishes.length = 0;
    return { db, app, publishes, reception, failHub };
  }

  const WITHOUT_RECEPTION = EVENTS_CSV.split("\n").slice(0, 2).join("\n");
  const confirmClears = { events: 1, households: 0 };

  async function previewDropping(app: ReturnType<typeof buildApp>["app"]) {
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, { eventsCsv: WITHOUT_RECEPTION });
    expect(res.status).toBe(200);
    return (await res.json()) as {
      changeId: string;
      plan: { linkedTasks?: Array<Record<string, unknown>> };
    };
  }

  const task = (db: ReturnType<typeof buildApp>["db"], id: string) =>
    db.select().from(tasks).where(eq(tasks.id, id)).get();

  const listed = async (app: ReturnType<typeof buildApp>["app"]) =>
    (
      (await (await ownerGet(app, `${CHANGES_BASE}/list`)).json()) as {
        imports: Array<{ id: string; summary: Record<string, unknown> }>;
      }
    ).imports;

  it("lists the tasks linked to the event it removes, with the time each would keep", async () => {
    const { app, reception } = await linkedWedding();
    const preview = await previewDropping(app);
    expect(preview.plan.linkedTasks).toEqual([
      {
        id: "tsk_cake",
        title: "Set up the cake table",
        eventId: reception.id,
        offsetMinutes: -60,
        frozenRunAt: "2026-09-20T15:00:00+10:00",
        frozenTimezone: "Australia/Sydney",
      },
      {
        id: "tsk_toast",
        title: "Cue the toast",
        eventId: reception.id,
        offsetMinutes: 30,
        frozenRunAt: "2026-09-20T16:30:00+10:00",
        frozenTimezone: "Australia/Sydney",
      },
    ]);
  });

  it("removes the tasks the organiser chose, keeps the rest unlinked at their time, and records both counts", async () => {
    const { db, app } = await linkedWedding();
    const preview = await previewDropping(app);
    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId: preview.changeId,
      confirmClears,
      removeLinkedTasks: ["tsk_cake"],
    });
    expect(res.status).toBe(200);
    expect(task(db, "tsk_cake")).toBeUndefined();
    expect(task(db, "tsk_toast")).toMatchObject({
      eventId: null,
      runOffsetMinutes: null,
      runAt: "2026-09-20T16:30:00+10:00",
      runTimezone: "Australia/Sydney",
    });
    expect(task(db, "tsk_toast")?.eventRemovedAt).not.toBeNull();
    const [change] = await listed(app);
    expect(change).toMatchObject({
      id: preview.changeId,
      summary: { linkedTasksKept: 1, linkedTasksRemoved: 1 },
    });
  });

  it("keeps every linked task for an apply that names none", async () => {
    const { db, app } = await linkedWedding();
    const preview = await previewDropping(app);
    expect(
      (await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: preview.changeId, confirmClears }))
        .status,
    ).toBe(200);
    for (const id of ["tsk_cake", "tsk_toast"]) {
      expect(task(db, id), id).toMatchObject({ eventId: null, runTimezone: "Australia/Sydney" });
    }
    const [change] = await listed(app);
    expect(change?.summary).toMatchObject({ linkedTasksKept: 2, linkedTasksRemoved: 0 });
  });

  it("records no task counts for a change that met no linked task", async () => {
    const { app } = buildApp();
    await seedSheets(app);
    const [change] = await listed(app);
    expect(change?.summary).not.toHaveProperty("linkedTasksKept");
  });

  it("400s a removal list that is too long or names an empty id, and applies nothing", async () => {
    const { db, app } = await linkedWedding();
    const preview = await previewDropping(app);
    for (const removeLinkedTasks of [
      Array.from({ length: 501 }, (_, i) => `tsk_${i}`),
      [""],
      ["t".repeat(65)],
      "tsk_cake",
    ]) {
      const res = await ownerPost(app, `${CHANGES_BASE}/apply`, {
        changeId: preview.changeId,
        confirmClears,
        removeLinkedTasks,
      });
      expect(res.status).toBe(400);
    }
    expect(db.select().from(events).where(eq(events.name, "Reception")).get()).toBeDefined();
    expect(task(db, "tsk_cake")?.eventId).not.toBeNull();
  });

  it("tells the wedding's open tabs once a change that touched the schedule is applied, and once it is reverted", async () => {
    const { app, publishes } = await linkedWedding();
    const preview = await previewDropping(app);
    expect(publishes).toEqual([]);
    expect(
      (await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: preview.changeId, confirmClears }))
        .status,
    ).toBe(200);
    const topic = `cire:wedding:${BOOTSTRAP_WEDDING_ID}`;
    expect(publishes).toEqual([{ name: topic, kind: "tasks-changed" }]);
    expect(
      (await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: preview.changeId })).status,
    ).toBe(200);
    expect(publishes).toEqual([
      { name: topic, kind: "tasks-changed" },
      { name: topic, kind: "tasks-changed" },
    ]);
  });

  it("tells the open tabs when a change gives an event a run of show and nothing else, and when it is reverted", async () => {
    const { db, app, publishes, reception } = await linkedWedding();
    const [header, mehndi, receptionLine] = EVENTS_CSV.split("\n");
    const eventsCsv = [
      `${header},Run of Show`,
      `${mehndi},`,
      `${receptionLine},"16:30 Speeches\n17:00 Cake is cut"`,
    ].join("\n");
    const res = await ownerPost(app, `${CHANGES_BASE}/preview`, { eventsCsv });
    expect(res.status).toBe(200);
    const { changeId, plan } = (await res.json()) as {
      changeId: string;
      plan: { eventCreates: unknown[]; eventRemoves: unknown[]; linkedTasks?: unknown[] };
    };
    expect(plan.eventCreates).toEqual([]);
    expect(plan.eventRemoves).toEqual([]);
    expect(plan.linkedTasks).toBeUndefined();

    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
    const stored = () =>
      db
        .select({ label: runOfShowItems.label })
        .from(runOfShowItems)
        .where(eq(runOfShowItems.eventId, reception.id))
        .all()
        .map((r) => r.label);
    expect(stored()).toEqual(["Speeches", "Cake is cut"]);
    expect(task(db, "tsk_cake")?.eventId).toBe(reception.id);
    const topic = `cire:wedding:${BOOTSTRAP_WEDDING_ID}`;
    expect(publishes).toEqual([{ name: topic, kind: "tasks-changed" }]);

    expect((await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId })).status).toBe(200);
    expect(stored()).toEqual([]);
    expect(publishes).toEqual([
      { name: topic, kind: "tasks-changed" },
      { name: topic, kind: "tasks-changed" },
    ]);
  });

  it("tells nobody when it refuses a change that touches the schedule before writing it", async () => {
    const { app, publishes } = await linkedWedding();
    const guestsCsv = [
      GUESTS_CSV.split("\n")[0],
      ...Array.from({ length: 102 }, (_, i) => `1,Bigfamily,Guest${i},Bigfamily,no,no`),
    ].join("\n");
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      eventsCsv: EVENTS_CSV,
      guestsCsv,
    });
    const { changeId } = (await preview.json()) as { changeId: string };
    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId,
      confirmClears: { events: 0, households: 2 },
    });
    expect(res.status).toBe(402);
    expect(publishes).toEqual([]);
  });

  it("tells the tabs after a revert whose write failed, and nobody about a revert it refuses", async () => {
    const { db, app, publishes } = await linkedWedding();
    const preview = await previewDropping(app);
    expect(
      (await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: preview.changeId, confirmClears }))
        .status,
    ).toBe(200);
    publishes.length = 0;

    const failure = failStatements(db, (text) => text.startsWith('insert into "events"'));
    const failed = await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: preview.changeId });
    failure.restore();
    expect(failed.status).toBe(500);
    expect(publishes.map((p) => p.kind)).toEqual(["tasks-changed"]);

    expect(
      (await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: preview.changeId })).status,
    ).toBe(200);
    expect(publishes).toHaveLength(2);
    expect(
      (await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: preview.changeId })).status,
    ).toBe(409);
    expect(publishes).toHaveLength(2);
  });

  it("tells the tabs when a revert does nothing but remove events", async () => {
    const { app, publishes } = recordingWedding();
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, { eventsCsv: EVENTS_CSV });
    const { changeId } = (await preview.json()) as { changeId: string };
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
    publishes.length = 0;
    expect((await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId })).status).toBe(200);
    expect(publishes.map((p) => p.kind)).toEqual(["tasks-changed"]);
  });

  it("tells nobody about a change to the guests alone", async () => {
    const { app, publishes } = await linkedWedding();
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, {
      guestsCsv: `${GUESTS_CSV}\n3,Charlie,Cy,Charlie,yes,yes`,
    });
    const { changeId } = (await preview.json()) as { changeId: string };
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
    expect((await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId })).status).toBe(200);
    expect(publishes).toEqual([]);
  });

  it("tells the tabs after an apply whose schedule write failed", async () => {
    const { db, app, publishes } = await linkedWedding();
    const preview = await previewDropping(app);
    const failure = failStatements(db, (text) => text.startsWith('delete from "events"'));
    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, {
      changeId: preview.changeId,
      confirmClears,
    });
    failure.restore();
    expect(res.status).toBe(500);
    expect(publishes.map((p) => p.kind)).toEqual(["tasks-changed"]);
  });

  it("does not fail an apply when the hub rejects the publish", async () => {
    const { db, app, failHub } = await linkedWedding();
    failHub();
    const preview = await previewDropping(app);
    expect(
      (await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: preview.changeId, confirmClears }))
        .status,
    ).toBe(200);
    expect(db.select().from(events).where(eq(events.name, "Reception")).get()).toBeUndefined();
  });

  it("leaves kept tasks unlinked when the change is reverted, and does not bring removed ones back", async () => {
    const { db, app } = await linkedWedding();
    const preview = await previewDropping(app);
    expect(
      (
        await ownerPost(app, `${CHANGES_BASE}/apply`, {
          changeId: preview.changeId,
          confirmClears,
          removeLinkedTasks: ["tsk_cake"],
        })
      ).status,
    ).toBe(200);
    expect(
      (await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId: preview.changeId })).status,
    ).toBe(200);

    const back = db.select().from(events).where(eq(events.name, "Reception")).get();
    expect(back).toBeDefined();
    expect(db.select().from(tasks).where(eq(tasks.eventId, back!.id)).all()).toEqual([]);
    expect(task(db, "tsk_cake")).toBeUndefined();
    expect(task(db, "tsk_toast")).toMatchObject({
      eventId: null,
      runAt: "2026-09-20T16:30:00+10:00",
    });
    expect(task(db, "tsk_toast")?.eventRemovedAt).not.toBeNull();
  });

  it("keeps a task linked to an event a revert removes, unlinked at its time and marked", async () => {
    const { db, app } = await linkedWedding();
    const withSangeet = `${EVENTS_CSV}\nSangeet,2026-09-19T18:00:00+10:00,2026-09-19T23:00:00+10:00,Australia/Sydney,Hall,,Festive,,,`;
    const preview = await ownerPost(app, `${CHANGES_BASE}/preview`, { eventsCsv: withSangeet });
    const { changeId } = (await preview.json()) as { changeId: string };
    expect((await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId })).status).toBe(200);
    const sangeet = db.select().from(events).where(eq(events.name, "Sangeet")).get()!;
    db.update(tasks)
      .set({ eventId: sangeet.id, runOffsetMinutes: -15 })
      .where(eq(tasks.id, "tsk_toast"))
      .run();

    expect((await ownerPost(app, `${CHANGES_BASE}/revert`, { changeId })).status).toBe(200);

    expect(db.select().from(events).where(eq(events.name, "Sangeet")).get()).toBeUndefined();
    expect(task(db, "tsk_toast")).toMatchObject({
      eventId: null,
      runOffsetMinutes: null,
      runAt: "2026-09-19T17:45:00+10:00",
      runTimezone: "Australia/Sydney",
    });
    expect(task(db, "tsk_toast")?.eventRemovedAt).not.toBeNull();
  });
});

describe("a change previewed before every code was re-minted", () => {
  it("is refused at apply, and its preview does not say which style it was made in", async () => {
    const { app, db } = buildApp();
    const preview = await editorPreview(app, {
      desiredState: {
        events: [],
        families: [
          {
            familyName: "Smith",
            guests: [{ firstName: "Ana", lastName: "Smith", nickname: null, eventNames: [] }],
          },
        ],
      },
      scope: "guests",
    });
    expect(preview.status).toBe(200);
    const body = (await preview.json()) as { changeId: string; plan: Record<string, unknown> };
    expect(body.plan.familyCreates).toHaveLength(1);
    expect(body.plan).not.toHaveProperty("codeStyle");
    const remint = await ownerPost(app, `/api/organiser/weddings/${BOOTSTRAP_WEDDING_ID}/remint`, {
      codeStyle: "simple",
    });
    expect(remint.status).toBe(200);
    const res = await ownerPost(app, `${CHANGES_BASE}/apply`, { changeId: body.changeId });
    expect(res.status).toBe(409);
    expect(await jsonBody(res)).toMatchObject({ reason: "head_moved" });
    expect(db.select().from(families).where(eq(families.familyName, "Smith")).all()).toEqual([]);
  });
});
