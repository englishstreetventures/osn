import { afterEach, describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, runOfShowItems, tasks } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { asc, eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import type { ImportPlan, ParsedEvent } from "../../src/schemas/import";
import { currentEventsAsParsed } from "../../src/services/changes";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { parseEventsCsv } from "../../src/services/spreadsheet";
import { stateExportService } from "../../src/services/state-export";
import { mockFetch, recordStatements } from "../test-helpers";

const W = BOOTSTRAP_WEDDING_ID;
const SEEDED_AT = Temporal.Instant.from("2026-01-01T00:00:00Z");
const PIN = "https://pin.it/abc123";
const BOARD = "https://www.pinterest.com/example/board/";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const plain = (id: string, sortOrder: number): typeof events.$inferInsert => ({
  id,
  weddingId: W,
  slug: id,
  name: `Event ${id}`,
  description: "A description",
  startAt: `2027-09-1${sortOrder}T18:00:00+10:00`,
  endAt: `2027-09-1${sortOrder}T22:00:00+10:00`,
  timezone: "Australia/Sydney",
  venueName: "Hall",
  address: "1 Sample Street",
  city: "Sydney",
  country: "AU",
  dressCodeDescription: "Bright",
  dressCodePalette: JSON.stringify([{ name: "Gold", color: "#ffd700" }]),
  pinterestUrl: BOARD,
  mapsUrl: "https://maps.example.com/hall",
  gettingThere: "Park behind",
  childrenPolicy: "children_welcome",
  plusOnePolicy: "by_invitation",
  guestPolicyNote: "Ask us",
  sortOrder,
  createdAt: SEEDED_AT,
  updatedAt: SEEDED_AT,
});

function seeded(changes: Record<string, Partial<typeof events.$inferInsert>> = {}): TestDb {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  for (const [sortOrder, id] of ["a", "b", "c"].entries()) {
    db.insert(events)
      .values({ ...plain(id, sortOrder), ...changes[id] })
      .run();
    db.insert(runOfShowItems)
      .values({ eventId: id, weddingId: W, sortOrder: 0, time: "18:00", label: "Doors" })
      .run();
  }
  db.insert(tasks)
    .values({
      id: "tsk",
      weddingId: W,
      title: "Book the hall",
      timeframeBucket: "12m",
      sortOrder: 0,
      status: "open",
      templateId: "tpl_example",
      dueSource: "template",
      dueOffsetDays: -30,
      dueAt: "2027-08-11",
      createdAt: SEEDED_AT,
    })
    .run();
  return db;
}

const run = <A>(db: TestDb, effect: Effect.Effect<A, unknown, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

const rows = (db: TestDb) => ({
  events: db.select().from(events).orderBy(asc(events.id)).all(),
  runOfShow: db
    .select()
    .from(runOfShowItems)
    .orderBy(asc(runOfShowItems.eventId), asc(runOfShowItems.sortOrder))
    .all(),
  due: db.select({ dueAt: tasks.dueAt }).from(tasks).all(),
});

const withoutStamp = ({ events: all, ...rest }: ReturnType<typeof rows>) => ({
  ...rest,
  events: all.map(({ updatedAt: _updatedAt, ...event }) => event),
});

const stamped = (db: TestDb) =>
  rows(db).events.flatMap(({ id, updatedAt }) => (updatedAt!.equals(SEEDED_AT) ? [] : [id]));

type Door = (db: TestDb, edit: (list: ParsedEvent[]) => ParsedEvent[]) => Promise<ImportPlan>;

const editor: Door = (db, edit) =>
  run(
    db,
    Effect.gen(function* () {
      return yield* diffAgainstDb(edit(yield* currentEventsAsParsed(W)), [], W, {
        scope: "events",
        removeManual: true,
        matchByName: false,
      });
    }),
  );

const upload: Door = (db, edit) =>
  run(
    db,
    Effect.gen(function* () {
      const sheet = yield* stateExportService.eventsCsv(W);
      return yield* diffAgainstDb(edit(yield* parseEventsCsv(sheet)), [], W, { scope: "events" });
    }),
  );

const DOORS = [
  ["a save from the Events page", editor],
  ["an upload", upload],
] as const;

const patch = (name: string, change: Partial<ParsedEvent>) => (list: ParsedEvent[]) =>
  list.map((event) => (event.name === name ? { ...event, ...change } : event));

const CHANGES: readonly [string, (list: ParsedEvent[]) => ParsedEvent[], readonly string[]][] = [
  ["nothing", (list) => list, []],
  ["one event's address", patch("Event b", { address: "2 Sample Street" }), ["b"]],
  ["one event's city", patch("Event b", { place: { city: "Perth", country: "AU" } }), ["b"]],
  ["one event's place cleared", patch("Event b", { place: null }), ["b"]],
  [
    "a run of show and nothing else",
    patch("Event b", { runOfShow: [{ time: "19:00", label: "Dinner" }] }),
    ["b"],
  ],
  ["a cleared run of show", patch("Event b", { runOfShow: [] }), ["b"]],
  ["one event's place in the list", patch("Event b", { sortOrder: 7 }), ["b"]],
  [
    "the first event's day, which the checklist counts from",
    patch("Event a", { startAt: "2027-09-12T18:00:00+10:00" }),
    ["a"],
  ],
  [
    "two events, one in each of two details",
    (list) =>
      patch("Event a", { guestPolicyNote: null })(patch("Event c", { description: "" })(list)),
    ["a", "c"],
  ],
];

describe("the event rows an apply writes", () => {
  for (const [door, plan] of DOORS) {
    it.each(CHANGES)(
      `${door} that changes %s writes that and no more`,
      async (_, edit, changed) => {
        const db = seeded();
        const full = seeded();
        const planned = await plan(db, edit);
        expect(planned.eventUpdates.map(({ id }) => id).toSorted()).toEqual(["a", "b", "c"]);

        const statements = recordStatements(db);
        const summary = await run(db, applyImport("chg", planned, W));
        expect(statements.filter(({ sql }) => /^update "events"/i.test(sql))).toHaveLength(
          changed.length,
        );
        expect(stamped(db)).toEqual([...changed]);

        const { eventsLeftAlone: _alone, ...everyRow } = planned;
        expect(await run(full, applyImport("chg", everyRow, W))).toEqual(summary);
        expect(stamped(full)).toEqual(["a", "b", "c"]);
        expect(withoutStamp(rows(db))).toEqual(withoutStamp(rows(full)));
      },
    );
  }

  it.each([
    [[{ time: "19:00", label: "Dinner" }], [{ time: "19:00", label: "Dinner" }]],
    [[], []],
    [undefined, [{ time: "18:00", label: "Doors" }]],
  ])("a run of show sent as %j is stored as %j", async (sent, stored) => {
    const db = seeded();
    await run(db, applyImport("chg", await editor(db, patch("Event b", { runOfShow: sent })), W));
    const kept = rows(db).runOfShow.filter(({ eventId }) => eventId === "b");
    expect(kept.map(({ time, label }) => ({ time, label }))).toEqual(stored);
    expect(rows(db).runOfShow.filter(({ eventId }) => eventId !== "b")).toHaveLength(2);
  });

  it.each([
    ["spaces at its ends", { venueName: " Hall ", address: "1 Sample Street  " }],
    ["no palette", { dressCodePalette: null }],
    ["a palette that does not parse", { dressCodePalette: "{" }],
    [
      "a palette written another way",
      { dressCodePalette: '[ {"name":"Gold","color":"#ffd700"} ]' },
    ],
    ["a link that is not http(s)", { mapsUrl: "javascript:alert(1)" }],
  ])("a stored event with %s is left as a write of every event leaves it", async (_, stored) => {
    for (const [, plan] of DOORS) {
      const db = seeded({ b: stored });
      const full = seeded({ b: stored });
      // eslint-disable-next-line no-await-in-loop -- one door after the other
      const planned = await plan(db, (list) => list);
      const { eventsLeftAlone: _alone, ...everyRow } = planned;
      // eslint-disable-next-line no-await-in-loop -- one door after the other
      await run(db, applyImport("chg", planned, W));
      // eslint-disable-next-line no-await-in-loop -- one door after the other
      await run(full, applyImport("chg", everyRow, W));
      expect(withoutStamp(rows(db))).toEqual(withoutStamp(rows(full)));
    }
  });

  it("a stored short link is looked up again, as a write of every event does", async () => {
    const asked: string[] = [];
    globalThis.fetch = mockFetch(async (input) => {
      asked.push(String(input));
      return new Response(null, { status: 301, headers: { location: BOARD } });
    });
    const db = seeded({ b: { pinterestUrl: PIN } });
    await run(db, applyImport("chg", await editor(db, (list) => list), W));
    expect(asked).toEqual([PIN]);
    expect(db.select().from(events).where(eq(events.id, "b")).get()!.pinterestUrl).toBe(BOARD);
    expect(stamped(db)).toEqual(["b"]);
  });
});

describe("the checklist's dates when no kept event is written", () => {
  it.each([
    ["the first event is deleted", (list: ParsedEvent[]) => list.slice(1), "2027-08-12"],
    [
      "an earlier event is added",
      (list: ParsedEvent[]) => [
        ...list,
        { ...list[0]!, id: undefined, name: "Mehndi", startAt: "2027-09-05T18:00:00+10:00" },
      ],
      "2027-08-06",
    ],
  ] as const)("follow the wedding when %s", async (_, edit, dueAt) => {
    const db = seeded();
    await run(db, applyImport("chg", await editor(db, edit), W));
    expect(stamped(db).filter((id) => ["a", "b", "c"].includes(id))).toEqual([]);
    expect(rows(db).due).toEqual([{ dueAt }]);
  });
});
