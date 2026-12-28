import { beforeAll, describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  budgetItems,
  events,
  families,
  guestEvents,
  guests,
  rsvps,
  runOfShowItems,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import { createR2Stub } from "../../src/services/r2-imports";
import { appRequest, recordStatements } from "../test-helpers";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import type { OsnTestAuth } from "../test-helpers/osn-token";

const W = BOOTSTRAP_WEDDING_ID;
const WEDDING = `/api/organiser/weddings/${W}`;
const now = Temporal.Instant.from("2026-10-01T00:00:00Z");
const stamps = { createdAt: now, updatedAt: now };

let auth: OsnTestAuth;
let bearer: string;

beforeAll(async () => {
  auth = await makeOsnTestAuth();
  bearer = await auth.sign("usr_dev_bootstrap_owner");
});

type EventRow = typeof events.$inferInsert;
type PortalEvent = Record<string, unknown> & { id: string; name: string };

const DETAILS = {
  venueName: "The Glasshouse",
  address: "124 Sample Avenue",
  description: "High tea.\nGames after.",
  dressCodeDescription: "Garden party",
  dressCodePalette: JSON.stringify([
    { name: "Sage", color: "#b2ac88" },
    { name: "Ivory", color: "#fffff0" },
  ]),
  mapsUrl: "https://maps.example.test/glasshouse",
  pinterestUrl: "https://pinterest.example.test/board",
  gettingThere: "Park on Sample Lane.",
  childrenPolicy: "adults_only",
  plusOnePolicy: "welcome",
  guestPolicyNote: "Hats encouraged.",
} as const satisfies Partial<EventRow>;

const eventRow = (name: string, over: Partial<EventRow> = {}): EventRow => ({
  id: `evt_${name}`,
  weddingId: W,
  slug: name.toLowerCase(),
  name,
  description: "",
  startAt: "2026-11-20T16:00:00+11:00",
  endAt: "2026-11-20T18:00:00+11:00",
  timezone: "Australia/Sydney",
  sortOrder: 0,
  ...over,
});

const FULL = eventRow("Tea", DETAILS);
const PLAIN = [
  eventRow("Ceremony", { address: "1 Sample Street" }),
  eventRow("Dinner", { address: "2 Sample Street", sortOrder: 1 }),
  eventRow("Brunch", { address: "3 Sample Street", sortOrder: 2 }),
];

interface Preview {
  changeId: string;
  warnings: string[];
  clears: { events: number; households: number } | null;
  loses: boolean;
  eventsChanged: number;
  replyRemoves: number;
  budgetLinesLost: number;
  invitationRemoves: number;
  plan: Record<string, { id: string }[]>;
}

function wedding(rows: readonly EventRow[]) {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  if (rows.length > 0)
    db.insert(events)
      .values([...rows])
      .run();
  for (const row of rows) {
    if (row.id !== FULL.id) continue;
    db.insert(runOfShowItems)
      .values([
        { eventId: row.id, weddingId: W, sortOrder: 0, time: "17:15", label: "Speeches" },
        { eventId: row.id, weddingId: W, sortOrder: 1, time: "16:00", label: "Tea is poured" },
      ])
      .run();
  }
  const app = createApp(db, { r2: createR2Stub(), osnTestKey: auth.key });
  const get = (path: string) =>
    appRequest(app, `${WEDDING}${path}`, { headers: { Authorization: `Bearer ${bearer}` } });
  const post = (path: string, body: object) =>
    appRequest(app, `${WEDDING}/changes/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });
  const draft = async () => {
    const listed = (await (await get("/events")).json()) as PortalEvent[];
    for (const event of listed) event.dressCodePalette ??= [];
    return listed;
  };
  const read = async (res: Response) => {
    expect(res.status).toBe(200);
    return (await res.json()) as Preview;
  };
  const upload = async (body: object) => read(await post("preview", body));
  const save = async (wire: readonly object[], households: readonly object[] = []) => {
    const { revision } = (await (await get("/changes/head")).json()) as { revision: string };
    return upload({
      desiredState: { events: wire, families: households },
      scope: households.length > 0 ? "guests" : "events",
      removeManual: true,
      baseRevision: revision,
    });
  };
  const apply = async (preview: Preview) => {
    const res = await post("apply", {
      changeId: preview.changeId,
      ...(preview.clears && { confirmClears: preview.clears }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { createdEventIds: string[]; revision: string };
  };
  const history = async ({ changeId }: Preview) => {
    const { imports } = (await (await get("/changes/list")).json()) as {
      imports: { id: string; summary: Record<string, unknown> }[];
    };
    return imports.find((row) => row.id === changeId)!.summary;
  };
  return { db, get, draft, save, upload, apply, history };
}

type Wedding = ReturnType<typeof wedding>;

const edited = (rows: readonly PortalEvent[], name: string, over: object) =>
  rows.map((row) => (row.name === name ? { ...row, ...over } : row));

const without = (rows: readonly PortalEvent[], name: string) =>
  rows.filter((row) => row.name !== name);

const newEvent = (name: string) => ({
  name,
  startAt: "2026-11-21T10:00:00+11:00",
  endAt: "",
  timezone: "Australia/Sydney",
  address: null,
  dressCodeDescription: null,
  dressCodePalette: [],
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 9,
});

function invite(
  { db }: Wedding,
  id: string,
  eventIds: readonly string[],
  over: Partial<typeof families.$inferInsert> = {},
) {
  db.insert(families)
    .values({ id: `fam_${id}`, weddingId: W, publicId: id, familyName: id, ...stamps, ...over })
    .run();
  db.insert(guests)
    .values({
      id: `g_${id}`,
      familyId: `fam_${id}`,
      firstName: id,
      lastName: "Testfamily",
      ...stamps,
    })
    .run();
  for (const eventId of eventIds) {
    db.insert(guestEvents)
      .values({ guestId: `g_${id}`, eventId })
      .run();
  }
}

const household = (id: string, eventNames: readonly string[]) => ({
  id: `fam_${id}`,
  familyName: id,
  guests: [{ id: `g_${id}`, firstName: id, lastName: "Testfamily", nickname: null, eventNames }],
});

const reply = ({ db }: Wedding, id: string, eventId: string, status: "attending" | "declined") =>
  db
    .insert(rsvps)
    .values({
      id: `rsvp_${id}_${eventId}`,
      guestId: `g_${id}`,
      eventId,
      status,
      createdAt: now,
    })
    .run();

const line = (
  { db }: Wedding,
  name: string,
  eventIds: string | null,
  unitPriceMinor: number | null = 5000,
) =>
  db
    .insert(budgetItems)
    .values({
      id: `line_${name}`,
      weddingId: W,
      category: "catering",
      name,
      unitPriceMinor,
      perHeadEventIds: eventIds,
      ...stamps,
    })
    .run();

describe("loses is false when a change takes nothing away", () => {
  it("an edit, a rename, a new time and every detail said another way", async () => {
    const api = wedding([FULL]);
    const change = await api.save(
      edited(await api.draft(), "Tea", {
        name: "Kitchen Tea",
        startAt: "2026-11-21T09:00:00+11:00",
        endAt: "2026-11-21T10:00:00+11:00",
        timezone: "Australia/Melbourne",
        venueName: "The Pavilion",
        address: "9 Sample Road",
        description: "Cake.",
        dressCodeDescription: "Black tie",
        dressCodePalette: [{ name: "Navy", color: "#000080" }],
        mapsUrl: "https://maps.example.test/pavilion",
        pinterestUrl: "https://pinterest.example.test/other",
        runOfShow: [{ time: "09:00", label: "Doors" }],
        gettingThere: "Take the ferry.",
        childrenPolicy: "children_welcome",
        plusOnePolicy: "by_invitation",
        guestPolicyNote: "No hats.",
      }),
    );
    expect(change).toMatchObject({ loses: false, warnings: [], eventsChanged: 1 });
  });

  it("a new event", async () => {
    const api = wedding(PLAIN);
    expect(await api.save([...(await api.draft()), newEvent("Picnic")])).toMatchObject({
      loses: false,
      eventsChanged: 0,
      replyRemoves: 0,
      budgetLinesLost: 0,
    });
  });

  it("the first event of a wedding with guests, though the preview has a line for the host", async () => {
    const api = wedding([]);
    invite(api, "Ada", []);
    const change = await api.save([newEvent("Ceremony")]);
    expect(change.warnings).toHaveLength(1);
    expect(change.warnings[0]).toContain("invited to no event");
    expect(change.loses).toBe(false);
  });

  it("a save beside a stored link or palette the portal is never sent", async () => {
    const api = wedding([
      ...PLAIN,
      eventRow("Legacy", {
        sortOrder: 3,
        mapsUrl: "javascript:alert(1)",
        pinterestUrl: "ftp://files.example.test/board",
        dressCodePalette: "not json",
      }),
      eventRow("Older", {
        sortOrder: 4,
        dressCodePalette: JSON.stringify([{ name: "Blue", color: "url(https://x.example.test)" }]),
      }),
    ]);
    const change = await api.save(edited(await api.draft(), "Dinner", { address: "4 New Street" }));
    expect(change).toMatchObject({ loses: false, warnings: [], eventsChanged: 1 });
  });

  it("a detail that held only spaces", async () => {
    const api = wedding([
      eventRow("Tea", { venueName: " ", address: "  ", description: " ", guestPolicyNote: "\n" }),
    ]);
    const change = await api.save(
      edited(await api.draft(), "Tea", {
        venueName: null,
        address: null,
        description: "",
        guestPolicyNote: null,
      }),
    );
    expect(change).toMatchObject({ loses: false, warnings: [], eventsChanged: 0 });
  });

  it("a save from a portal that sends none of the optional details", async () => {
    const api = wedding([FULL]);
    const wire = (await api.draft()).map(
      ({
        venueName: _venueName,
        description: _description,
        runOfShow: _runOfShow,
        gettingThere: _gettingThere,
        childrenPolicy: _childrenPolicy,
        plusOnePolicy: _plusOnePolicy,
        guestPolicyNote: _guestPolicyNote,
        ...rest
      }) => rest,
    );
    expect(await api.save(wire)).toMatchObject({ loses: false, warnings: [], eventsChanged: 0 });
  });

  it("a guests save that adds an invitation", async () => {
    const api = wedding(PLAIN);
    invite(api, "Ada", ["evt_Ceremony"]);
    const change = await api.save(await api.draft(), [household("Ada", ["Ceremony", "Dinner"])]);
    expect(change).toMatchObject({ loses: false, eventsChanged: 0 });
  });
});

describe("loses is true, and the warning names it, for each detail cleared", () => {
  const CLEARED = [
    ["venue name", { venueName: null }],
    ["address", { address: null }],
    ["address", { address: " " }],
    ["description", { description: "" }],
    ["dress code", { dressCodeDescription: null }],
    ["dress code", { dressCodeDescription: "  " }],
    ["dress code palette", { dressCodePalette: [] }],
    ["Maps link", { mapsUrl: null }],
    ["Pinterest link", { pinterestUrl: null }],
    ["end time", { endAt: "" }],
    ["run of show", { runOfShow: [] }],
    ["getting-there notes", { gettingThere: null }],
    ["children policy", { childrenPolicy: null }],
    ["plus-one policy", { plusOnePolicy: null }],
    ["guest policy note", { guestPolicyNote: null }],
  ] as const;

  for (const [detail, cleared] of CLEARED) {
    it(`${detail}, sent as ${JSON.stringify(Object.values(cleared)[0])}`, async () => {
      const api = wedding([FULL, ...PLAIN]);
      const change = await api.save(edited(await api.draft(), "Tea", cleared));
      expect(change).toMatchObject({
        loses: true,
        warnings: [`Event "Tea" would lose its ${detail}.`],
        eventsChanged: 1,
      });
    });
  }

  it("all that a sheet of names and starts leaves out and so clears", async () => {
    const api = wedding([FULL]);
    const change = await api.upload({
      eventsCsv: ["Event Name,Start,Timezone", "Tea,2026-11-20T16:00,Australia/Sydney"].join("\n"),
    });
    expect(change).toMatchObject({
      loses: true,
      warnings: [
        'Event "Tea" would lose its address, dress code, dress code palette, Maps link, Pinterest link and end time.',
      ],
    });
  });
});

describe("loses is true when a row goes", () => {
  it("an event, though it held nothing else", async () => {
    const api = wedding(PLAIN);
    expect(await api.save(without(await api.draft(), "Dinner"))).toMatchObject({
      loses: true,
      warnings: [],
      eventsChanged: 0,
    });
  });

  it("the only event, which the preview also asks to have confirmed", async () => {
    const api = wedding([FULL]);
    expect(await api.save([])).toMatchObject({
      loses: true,
      clears: { events: 1, households: 0 },
    });
  });

  it("a guest, a household with nobody in it, and an invitation", async () => {
    const api = wedding(PLAIN);
    invite(api, "Ada", ["evt_Ceremony", "evt_Dinner"]);
    api.db
      .insert(families)
      .values({ id: "fam_empty", weddingId: W, publicId: "EMPTY", familyName: "Empty", ...stamps })
      .run();
    const wire = await api.draft();
    const ada = household("Ada", ["Ceremony", "Dinner"]);
    const empty = { id: "fam_empty", familyName: "Empty", guests: [] };
    const losesWith = async (...households: object[]) => (await api.save(wire, households)).loses;

    expect(await losesWith(ada, empty)).toBe(false);
    expect(await losesWith({ ...ada, guests: [] }, empty)).toBe(true);
    expect(await losesWith(ada)).toBe(true);
    expect(await losesWith(household("Ada", ["Ceremony"]), empty)).toBe(true);
  });
});

describe("eventsChanged counts the events a change alters, not the ones it matches", () => {
  it("one of three, while the plan still writes all three", async () => {
    const api = wedding(PLAIN);
    const change = await api.save(edited(await api.draft(), "Dinner", { address: "9 New Street" }));
    expect(change.eventsChanged).toBe(1);
    expect(change.plan.eventUpdates!.map((update) => update.id).toSorted()).toEqual([
      "evt_Brunch",
      "evt_Ceremony",
      "evt_Dinner",
    ]);
  });

  it("none when nothing was edited, or only the stored position", async () => {
    const api = wedding([FULL, ...PLAIN]);
    const wire = await api.draft();
    expect(await api.save(wire)).toMatchObject({ eventsChanged: 0, loses: false });
    expect(await api.save(edited(wire, "Dinner", { sortOrder: 40 }))).toMatchObject({
      eventsChanged: 0,
    });
  });

  for (const [field, value] of [
    ["name", "High Tea"],
    ["startAt", "2026-11-20T16:30:00+11:00"],
    ["endAt", "2026-11-20T18:30:00+11:00"],
    ["timezone", "Australia/Melbourne"],
    ["runOfShow", [{ time: "16:00", label: "Tea is poured" }]],
    [
      "dressCodePalette",
      [
        { name: "Sage", color: "#b2ac89" },
        { name: "Ivory", color: "#fffff0" },
      ],
    ],
  ] as const) {
    it(`one when only its ${field} was edited`, async () => {
      const api = wedding([FULL, ...PLAIN]);
      const change = await api.save(edited(await api.draft(), "Tea", { [field]: value }));
      expect(change).toMatchObject({ eventsChanged: 1, loses: false });
    });
  }

  it("one when only a time or a label in its run of show was edited", async () => {
    const api = wedding([FULL]);
    const wire = await api.draft();
    const changedBy = async (runOfShow: object[]) =>
      (await api.save(edited(wire, "Tea", { runOfShow }))).eventsChanged;
    const speeches = { time: "17:15", label: "Speeches" };
    const poured = { time: "16:00", label: "Tea is poured" };
    expect(await changedBy([speeches, poured])).toBe(0);
    expect(await changedBy([{ ...speeches, time: "17:30" }, poured])).toBe(1);
    expect(await changedBy([{ ...speeches, label: "Toasts" }, poured])).toBe(1);
  });

  it("none for an old row with spaces at the ends of its text", async () => {
    const api = wedding([
      eventRow("Legacy", {
        name: " Tea ",
        startAt: " 2026-11-20T16:00:00+11:00 ",
        endAt: "2026-11-20T18:00:00+11:00 ",
        timezone: " Australia/Sydney ",
        venueName: " The Glasshouse ",
        address: "124 Sample Avenue\n",
        description: " High tea. ",
        dressCodeDescription: " Garden party ",
        dressCodePalette: JSON.stringify([{ name: " Sage ", color: " #b2ac88 " }]),
        mapsUrl: "https://maps.example.test/glasshouse ",
        gettingThere: " Park on Sample Lane. ",
        guestPolicyNote: " Hats encouraged. ",
      }),
    ]);
    api.db
      .insert(runOfShowItems)
      .values({
        eventId: "evt_Legacy",
        weddingId: W,
        sortOrder: 0,
        time: "16:00",
        label: " Tea is poured ",
      })
      .run();
    const change = await api.save([
      {
        ...newEvent("Tea"),
        id: "evt_Legacy",
        startAt: "2026-11-20T16:00:00+11:00",
        endAt: "2026-11-20T18:00:00+11:00",
        venueName: "The Glasshouse",
        address: "124 Sample Avenue",
        description: "High tea.",
        dressCodeDescription: "Garden party",
        dressCodePalette: [{ name: "Sage", color: "#b2ac88" }],
        mapsUrl: "https://maps.example.test/glasshouse",
        gettingThere: "Park on Sample Lane.",
        guestPolicyNote: "Hats encouraged.",
        runOfShow: [{ time: "16:00", label: "Tea is poured" }],
      },
    ]);
    expect(change).toMatchObject({ eventsChanged: 0, loses: false });
  });

  for (const fidelity of ["import", "full"]) {
    it(`none for a re-upload of the exported sheet, fidelity ${fidelity}`, async () => {
      const api = wedding([{ ...FULL, sortOrder: 7 }, ...PLAIN]);
      const eventsCsv = await (await api.get(`/export/events.csv?fidelity=${fidelity}`)).text();
      expect(await api.upload({ eventsCsv })).toMatchObject({
        eventsChanged: 0,
        loses: false,
        warnings: [],
      });
    });
  }
});

describe("what a deleted event takes, counted for the host", () => {
  it("counts guests' replies to it, not to another event, nor the hosts' own preview household's", async () => {
    const api = wedding(PLAIN);
    invite(api, "Ada", ["evt_Dinner", "evt_Brunch"]);
    invite(api, "Bo", ["evt_Dinner"]);
    invite(api, "Host", ["evt_Dinner"], { kind: "host" });
    reply(api, "Ada", "evt_Dinner", "attending");
    reply(api, "Bo", "evt_Dinner", "declined");
    reply(api, "Ada", "evt_Brunch", "attending");
    reply(api, "Host", "evt_Dinner", "attending");
    const change = await api.save(without(await api.draft(), "Dinner"));
    expect(change).toMatchObject({ loses: true, replyRemoves: 2, invitationRemoves: 2 });
  });

  it("counts the per-head budget lines that name it", async () => {
    const api = wedding(PLAIN);
    line(api, "alone", JSON.stringify(["evt_Dinner"]));
    line(api, "two events", JSON.stringify(["evt_Ceremony", "evt_Dinner"]));
    line(api, "every event", null);
    line(api, "another event", JSON.stringify(["evt_Ceremony"]));
    line(api, "unreadable", "not json");
    line(api, "no longer per head", JSON.stringify(["evt_Dinner"]), null);
    const change = await api.save(without(await api.draft(), "Dinner"));
    expect(change.budgetLinesLost).toBe(2);
  });

  it("counts a line on the deleted event and another, and no line whose list cannot be read", async () => {
    const linesLost = async (eventIds: string) => {
      const api = wedding(PLAIN);
      line(api, "canapes", eventIds);
      return (await api.save(without(await api.draft(), "Dinner"))).budgetLinesLost;
    };
    expect(await linesLost(JSON.stringify(["evt_Ceremony", "evt_Dinner"]))).toBe(1);
    expect(await linesLost("not json")).toBe(0);
  });

  it("keeps each count beside the plan, never inside it", async () => {
    const api = wedding(PLAIN);
    const { plan } = await api.save(without(await api.draft(), "Dinner"));
    for (const key of [
      "loses",
      "eventsChanged",
      "replyRemoves",
      "budgetLinesLost",
      "invitationRemoves",
    ]) {
      expect(plan).not.toHaveProperty(key);
    }
  });

  it("reads neither replies nor budget lines for a plain save, nor when a deletion is applied", async () => {
    const api = wedding(PLAIN);
    const wire = await api.draft();
    const statements = recordStatements(api.db);
    const reads = () =>
      statements.filter(
        ({ sql }) =>
          /^select/i.test(sql) &&
          (sql.includes('from "budget_items"') || sql.includes('from "rsvps"')),
      ).length;
    await api.save(edited(wire, "Dinner", { address: "9 New Street" }));
    expect(reads()).toBe(0);
    const deletion = await api.save(without(wire, "Dinner"));
    expect(reads()).toBe(2);
    await api.apply(deletion);
    expect(reads()).toBe(2);
  });

  it("reads no event detail for a guests save", async () => {
    const api = wedding(PLAIN);
    invite(api, "Ada", ["evt_Ceremony"]);
    const wire = await api.draft();
    const statements = recordStatements(api.db);
    await api.save(wire, [household("Ada", ["Ceremony"])]);
    const ofEvents = statements.filter(({ sql }) => /^select .* from "events"/is.test(sql));
    expect(ofEvents.length).toBeGreaterThan(0);
    for (const { sql } of ofEvents) expect(sql).not.toContain('"address"');
  });
});

describe("the history says which events a change touched", () => {
  it("one save of three events names the one", async () => {
    const api = wedding(PLAIN);
    const change = await api.save(edited(await api.draft(), "Dinner", { name: "Reception" }));
    expect(await api.history(change)).toMatchObject({
      eventUpdates: 1,
      events: [{ name: "Reception", change: "changed" }],
    });
  });

  it("says which was added, changed and removed", async () => {
    const api = wedding(PLAIN);
    const wire = edited(await api.draft(), "Dinner", { address: "9 New Street" });
    const change = await api.save([...without(wire, "Brunch"), newEvent("Picnic")]);
    expect(await api.history(change)).toMatchObject({
      eventCreates: 1,
      eventUpdates: 1,
      eventRemoves: 1,
      events: [
        { name: "Picnic", change: "added" },
        { name: "Dinner", change: "changed" },
        { name: "Brunch", change: "removed" },
      ],
    });
  });

  it("names no event when there are more than three", async () => {
    const api = wedding(PLAIN);
    const wire = await api.draft();
    for (const event of wire) event.address = "9 New Street";
    const history = await api.history(await api.save([...wire, newEvent("Picnic")]));
    expect(history).toMatchObject({ eventCreates: 1, eventUpdates: 3 });
    expect(history).not.toHaveProperty("events");
  });

  it("has an empty list for a save that changed none", async () => {
    const api = wedding(PLAIN);
    const history = await api.history(await api.save(await api.draft()));
    expect(history).toMatchObject({ eventUpdates: 0, events: [] });
  });
});

describe("apply names the events it made", () => {
  it("answers the stored ids, which the preview's are not, in the order they were sent", async () => {
    const api = wedding(PLAIN);
    const preview = await api.save([
      ...(await api.draft()),
      newEvent("Picnic"),
      newEvent("Farewell"),
    ]);
    const { createdEventIds } = await api.apply(preview);
    const nameOf = (id: string) =>
      api.db.select({ name: events.name }).from(events).where(eq(events.id, id)).get()?.name;
    expect(createdEventIds.map(nameOf)).toEqual(["Picnic", "Farewell"]);
    for (const { id } of preview.plan.eventCreates!) expect(createdEventIds).not.toContain(id);
  });

  it("answers none for a save that made none", async () => {
    const api = wedding(PLAIN);
    const preview = await api.save(
      edited(await api.draft(), "Dinner", { address: "9 New Street" }),
    );
    expect((await api.apply(preview)).createdEventIds).toEqual([]);
  });
});
