import { describe, expect, it } from "bun:test";

import { events, families, guestEvents, guests, rsvps } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, type TestDb } from "../../src/db/setup";
import { serialiseCsv } from "../../src/lib/csv";
import type { DesiredFamily, ImportPlan, RowAnswer } from "../../src/schemas/import";
import { currentEventsAsParsed } from "../../src/services/changes";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { parseCsv, parseGuestsCsv } from "../../src/services/spreadsheet";
import { stateExportService } from "../../src/services/state-export";
import {
  settleGuests,
  settleWithJoy,
  splitSameName,
  type StoredGuest,
  type StoredHousehold,
  type StoredWedding,
  type WhoIsWho,
} from "../../src/services/upload-match";
import { translateWithJoy } from "../../src/services/withjoy";
import { seedPlusOne } from "../test-helpers/plus-one";
import { insertWedding } from "../test-helpers/wedding";

const W = "wed_match";
const CEREMONY = "evt_ceremony";
const PARTY = "evt_party";
const now = Temporal.Now.instant();

interface Named {
  readonly first: string;
  readonly last: string;
  readonly id: string | null;
  readonly byHand: boolean;
}

function named(text: string): Named {
  const [, name = "", id, star] = /^([^#*]*)(?:#([^*]+))?(\*)?$/.exec(text)!;
  const [first = "", ...last] = name.split(" ");
  return { first, last: last.join(" "), id: id ?? null, byHand: star !== undefined };
}

type Rooms = Readonly<Record<string, readonly string[]>>;

function wedding(homes: Rooms, names: Readonly<Record<string, string>> = {}): TestDb {
  const db = createDb(":memory:");
  insertWedding(db, {
    id: W,
    slug: W,
    displayName: W,
    tier: "crimson",
    createdAt: now,
    updatedAt: now,
    owners: ["usr_owner"],
  });
  for (const [sortOrder, [id, name]] of [
    [CEREMONY, "Ceremony"],
    [PARTY, "Party"],
  ].entries()) {
    db.insert(events)
      .values({
        id: id!,
        weddingId: W,
        slug: id!,
        name: name!,
        startAt: "2027-01-01T10:00",
        endAt: "",
        timezone: "UTC",
        sortOrder,
      })
      .run();
  }
  for (const [room, people] of Object.entries(homes)) {
    db.insert(families)
      .values({
        id: room,
        weddingId: W,
        publicId: `CODE-${room}`,
        familyName: names[room] ?? room,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    people.map(named).forEach((g, sortOrder) => {
      const id = `${`${g.first} ${g.last}`.trim()}@${room}`.replaceAll(" ", "_");
      db.insert(guests)
        .values({
          id,
          familyId: room,
          firstName: g.first,
          lastName: g.last,
          sortOrder,
          externalId: g.id,
          source: g.byHand ? "manual" : "import",
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(guestEvents).values({ guestId: id, eventId: CEREMONY }).run();
    });
  }
  return db;
}

function rooms(db: TestDb): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const made = new Map<string, number>();
  for (const f of db
    .select()
    .from(families)
    .where(eq(families.weddingId, W))
    .orderBy(sql`rowid`)
    .all()) {
    let label = f.id;
    if (f.publicId !== `CODE-${f.id}`) {
      const n = (made.get(f.familyName) ?? 0) + 1;
      made.set(f.familyName, n);
      label = `new ${f.familyName}${n > 1 ? ` ${n}` : ""}`;
    }
    out[label] = db
      .select()
      .from(guests)
      .where(and(eq(guests.familyId, f.id), isNull(guests.plusOneOfGuestId)))
      .orderBy(asc(guests.sortOrder), sql`rowid`)
      .all()
      .map((g) => {
        const name = `${g.firstName} ${g.lastName}`.trim();
        const [was, from] = g.id.replaceAll("_", " ").split("@");
        const mark = from === undefined ? "+" : was === name ? "" : `${was}>`;
        const moved = from === undefined || from === f.id ? "" : `@${from}`;
        return `${mark}${name}${g.externalId === null ? "" : `#${g.externalId}`}${moved}`;
      });
  }
  return out;
}

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

type Choice = "same" | "new" | "keep" | "move";

interface UploadOptions {
  readonly template?: boolean;
  readonly main?: string | null;
  readonly side?: Readonly<Record<string, readonly string[]>>;
  readonly answers?: Readonly<Record<string, Choice>>;
  readonly removeManual?: boolean;
}

function withJoyFile(parties: readonly (readonly string[])[], options: UploadOptions): string {
  const side = Object.entries(options.side ?? {});
  return serialiseCsv(
    [
      "First Name",
      "Last Name",
      "Name on Envelope (Optional)",
      "Party (Optional)",
      ...(options.template ? [] : ["ID"]),
      ...side.map(([name]) => `RSVP / ${name}`),
    ],
    parties.flatMap((party, i) =>
      party.map((text) => {
        const g = named(text);
        return [
          g.first,
          g.last,
          "",
          `party ${i}`,
          ...(options.template ? [] : [g.id ?? ""]),
          ...side.map(([, replied]) => (replied.includes(g.first) ? "Accept" : "")),
        ];
      }),
    ),
  );
}

interface Settled {
  readonly who: WhoIsWho;
  readonly unanswered: number;
  readonly settled: readonly DesiredFamily[];
  readonly plan: ImportPlan;
}

function settleFile(
  db: TestDb,
  content: string,
  options: UploadOptions,
  answers: ReadonlyMap<number, RowAnswer>,
): Promise<Settled> {
  const removeManual = options.removeManual ?? false;
  return run(
    db,
    Effect.gen(function* () {
      const schedule = yield* currentEventsAsParsed(W);
      const translated = yield* translateWithJoy(content, schedule, {
        mainEvent: options.main === undefined ? "Ceremony" : options.main,
        answers,
      });
      const parties = yield* parseGuestsCsv(translated!.csv, schedule, { withJoy: true });
      const {
        families: settled,
        who,
        unanswered,
      } = yield* settleWithJoy(parties, W, { removeManual, events: schedule });
      const plan = yield* diffAgainstDb(schedule, settled, W, { scope: "guests", removeManual });
      return { who, unanswered, settled, plan };
    }),
  );
}

async function preview(
  db: TestDb,
  parties: readonly (readonly string[])[],
  options: UploadOptions = {},
): Promise<Settled> {
  const content = withJoyFile(parties, options);
  const wanted = new Map(Object.entries(options.answers ?? {}));
  const given = new Map<number, RowAnswer>();
  for (let round = 0; ; round += 1) {
    const result = await settleFile(db, content, options, given);
    let changed = false;
    const give = (row: number, about: string, answer: Omit<RowAnswer, "about">) => {
      const had = given.get(row);
      const next = { ...(had?.about === about ? had : {}), ...answer, about };
      if (JSON.stringify(next) === JSON.stringify(had)) return;
      given.set(row, next);
      changed = true;
    };
    for (const q of result.who.identity) {
      const choice = wanted.get(`${q.now}?`) ?? wanted.get(q.now);
      if (choice === "same" || choice === "new") give(q.row, q.about, { person: choice });
    }
    for (const q of result.who.regrouped) {
      const choice = wanted.get(q.guest);
      if (choice === "keep" || choice === "move") give(q.row, q.about, { place: choice });
    }
    if (!changed) return result;
    if (round > 5) throw new Error("the questions never settle");
  }
}

async function upload(
  db: TestDb,
  parties: readonly (readonly string[])[],
  options: UploadOptions = {},
): Promise<Settled> {
  const result = await preview(db, parties, options);
  expect(result.unanswered).toBe(0);
  await run(db, applyImport("chg", result.plan, W));
  return result;
}

const OPS = [
  "familyCreates",
  "familyUpdates",
  "familyRemoves",
  "guestCreates",
  "guestUpdates",
  "guestRemoves",
  "eventLinkCreates",
  "eventLinkRemoves",
] as const;

function changes(plan: ImportPlan): Record<string, number> {
  return Object.fromEntries(
    [
      ...OPS.map((op) => [op, plan[op].length] as const),
      ["moves", plan.guestMoves?.length ?? 0] as const,
    ].filter(([, n]) => n !== 0),
  );
}

const asked = (who: WhoIsWho) => who.identity.map((q) => `${q.now} is ${q.was}`);
const regrouped = (who: WhoIsWho) => who.regrouped.map((q) => q.guest);

describe("settleWithJoy", () => {
  it("S1: an ID keeps its row through a new surname", async () => {
    const married = wedding({ H1: ["Ana Silva#1"] });
    expect((await upload(married, [["Ana Lee#1"]])).who.identity).toEqual([]);
    expect(rooms(married)).toEqual({ H1: ["Ana Silva>Ana Lee#1"] });
  });

  for (const [was, is] of [
    ["John Silva#1", "Jane Silva#1"],
    ["John#1", "Jane#1"],
    ["John Silva#1", "Jane Lee#1"],
  ] as const) {
    it(`S1: ${was} is ${is} only when the couple says so`, async () => {
      const db = wedding({ H1: [was] });
      const row = `${was.slice(0, -2)}@H1`.replaceAll(" ", "_");
      db.update(guests).set({ nickname: "Johnny" }).run();
      db.insert(rsvps)
        .values({
          id: "rsvp_1",
          guestId: row,
          eventId: CEREMONY,
          status: "attending",
          createdAt: now,
        })
        .run();
      const open = await preview(db, [[is]]);
      expect(open.unanswered).toBe(1);
      expect(open.who.identity).toEqual([
        {
          row: 2,
          about: expect.any(String),
          now: is.slice(0, -2),
          was: was.slice(0, -2),
          fileWith: [],
          with: [],
          answer: null,
        },
      ]);
      expect(changes(open.plan)).toEqual({ guestUpdates: 1 });

      const kept = await preview(db, [[is]], { answers: { [is.slice(0, -2)]: "same" } });
      expect(kept.who.identity[0]!.answer).toBe("same");
      expect(changes(kept.plan)).toEqual({ guestUpdates: 1 });

      const { who } = await upload(db, [[is]], { answers: { [is.slice(0, -2)]: "new" } });
      expect(who.identity[0]!.answer).toBe("new");
      expect(who.leaving).toEqual({ items: [was.slice(0, -2)], more: 0 });
      const all = db.select().from(guests).all();
      expect(all).toHaveLength(1);
      expect(all[0]!.id).not.toBe(row);
      expect(all[0]).toMatchObject({ externalId: "1", nickname: null });
      expect(db.select().from(rsvps).all()).toEqual([]);
      expect(db.select().from(families).all()[0]!.publicId).not.toBe("CODE-H1");
    });
  }

  it("S1: a guest added by hand who is answered new stays without the ID, and two rows of one ID do not crash", async () => {
    const byHand = wedding({ H1: ["John Silva#1*"] });
    const stays = await upload(byHand, [["Jane Silva#1"]], { answers: { "Jane Silva": "new" } });
    expect(stays.who.leaving.items).toEqual([]);
    expect(rooms(byHand)).toEqual({ H1: ["John Silva"], "new Silva": ["+Jane Silva#1"] });

    const twice = { H1: ["John Silva#1"], H2: ["Jane Silva#1"] };
    const agrees = await preview(wedding(twice), [["Jane Silva#1"]]);
    expect(agrees.who).toMatchObject({ identity: [], leaving: { items: ["John Silva"] } });
    expect(asked((await preview(wedding(twice), [["Kim Silva#1"]])).who)).toEqual([
      "Kim Silva is John Silva",
    ]);
  });

  it("S2: the same guests in the same households are found without a question, unless their number differs", async () => {
    for (const file of [
      [["John Smith", "Mary Smith"], ["John Smith"]],
      [["Priya", "Arun"]],
      [["Priya"]],
    ]) {
      const db = wedding({});
      await upload(db, file, { template: true });
      const before = rooms(db);
      const again = await upload(db, file, { template: true });
      expect(changes(again.plan)).toEqual({});
      expect(again.who.identity).toEqual([]);
      expect(rooms(db)).toEqual(before);
    }

    const couple = ["John Smith", "Mary Smith"];
    const twins = wedding({ H1: couple, H2: couple });
    const inOrder = await upload(twins, [
      ["John Smith#1", "Mary Smith#2"],
      ["John Smith#3", "Mary Smith#4"],
    ]);
    expect(inOrder.who.identity).toEqual([]);
    expect(rooms(twins)).toEqual({
      H1: ["John Smith#1", "Mary Smith#2"],
      H2: ["John Smith#3", "Mary Smith#4"],
    });

    for (const [stored, file, questions] of [
      [{ H1: couple }, [couple, couple], couple],
      [{ H1: couple, H2: couple }, [couple], couple],
      [{ H1: ["John Smith"] }, [["John Smith"], ["John Smith"]], ["John Smith"]],
    ] as const) {
      const { who } = await preview(wedding(stored), file, { template: true });
      expect(asked(who)).toEqual(questions.map((name) => `${name} is ${name}`));
    }

    const alone = [["John Smith"]];
    expect(
      asked((await preview(wedding({ H1: ["John Smith*"] }), alone, { template: true })).who),
    ).toEqual(["John Smith is John Smith"]);
    expect(
      asked((await preview(wedding({ H1: ["John Smith"] }), alone, { template: true })).who),
    ).toEqual([]);
  });

  it("S3: a guest is found in the company of another who is certain", async () => {
    for (const [ben, benNow] of [
      ["Ben Lee#2", "Ben Lee#9"],
      ["Ben#2", "Ben#9"],
    ] as const) {
      const db = wedding({ H1: ["Ana Lee#1", ben] });
      const { who } = await upload(db, [["Ana Lee#1", benNow]]);
      expect(who).toMatchObject({ identity: [], regrouped: [], leaving: { items: [] } });
      expect(rooms(db)).toEqual({ H1: ["Ana Lee#1", benNow] });
    }

    const third = wedding({ H1: ["Ana Lee", "Ben Lee"] });
    const added = await upload(third, [["Ana Lee", "Ben Lee", "Cara Lee"]], { template: true });
    expect(added.who).toMatchObject({ identity: [], apart: { items: [] } });
    expect(rooms(third)).toEqual({ H1: ["Ana Lee", "Ben Lee", "+Cara Lee"] });

    const renumbered = wedding({
      H1: ["Ana Lee#1", "Ben Lee#2"],
      H2: ["Carla Roe#3", "Dan Roe#4"],
    });
    expect(
      (
        await upload(renumbered, [
          ["Carla Roe#7", "Dan Roe#8"],
          ["Ana Lee#5", "Ben Lee#6"],
        ])
      ).who.identity,
    ).toEqual([]);
    expect(rooms(renumbered)).toEqual({
      H1: ["Ana Lee#5", "Ben Lee#6"],
      H2: ["Carla Roe#7", "Dan Roe#8"],
    });
  });

  it("S4: a full name with nothing beside it asks, and nobody joins on the guess", async () => {
    const file = [["John Smith", "Mary Smith"]];
    for (const stored of [{ H1: ["John Smith"] }, { H1: ["John Smith", "Jane Smith*"] }]) {
      const db = wedding(stored);
      const open = await preview(db, file, { template: true });
      expect(asked(open.who)[0]).toBe("John Smith is John Smith");
      expect(open.who.apart.items).toEqual([]);
      const mary = open.settled.find((f) => f.guests.some((g) => g.firstName === "Mary"))!;
      expect(mary.id === undefined).toBe(stored.H1.length === 1);
      expect(open.plan.guestCreates.filter((g) => g.familyId === "H1")).toEqual([]);

      await upload(db, file, {
        template: true,
        answers: { "John Smith": "same", "Mary Smith": "new" },
      });
      expect(rooms(db)).toEqual({
        H1: [...stored.H1.map((n) => n.replace("*", "")), "+Mary Smith"],
      });
    }

    for (const stored of [
      ["John Smith", "Guest"],
      ["Ann Lee", "Guest"],
    ]) {
      const { who } = await preview(wedding({ H1: stored }), [["John Smyth", "Guest"]], {
        template: true,
      });
      expect(who).toMatchObject({ identity: [], leaving: { items: stored } });
    }

    const split = wedding({ H1: ["Ana Lee", "Ben Roe"], H2: ["Carla Roe"] });
    const parties = [["Ana Lee"], ["Ben Roe", "Carla Roe"]];
    const first = await preview(split, parties, { template: true });
    expect(asked(first.who)).toContain("Ben Roe is Ben Roe");
    expect(first.who.leaving.items).toEqual([]);
    expect(changes(first.plan)).toEqual({});
    const answered = await preview(split, parties, {
      template: true,
      answers: { "Ana Lee": "same", "Ben Roe": "same", "Carla Roe": "same" },
    });
    expect(answered.who.regrouped).toEqual([
      {
        row: 3,
        about: expect.any(String),
        guest: "Ben Roe",
        with: ["Ana Lee"],
        fileWith: ["Carla Roe"],
        joins: ["Carla Roe"],
        inTheWay: [],
        answer: "keep",
      },
    ]);
    expect(changes(answered.plan)).toEqual({});
  });

  it("S5: in the party's own household a first name is enough, and one left over on each side asks", async () => {
    const married = wedding({ H1: ["John Smith", "Jane Doe"] });
    const { who } = await upload(married, [["John Smith", "Jane Smith"]], {
      template: true,
      answers: { "John Smith": "same" },
    });
    expect(asked(who)).toEqual(["John Smith is John Smith"]);
    expect(rooms(married)).toEqual({ H1: ["John Smith", "Jane Doe>Jane Smith"] });

    const corrected = wedding({ H1: ["Jon Smith", "Mary Smith"] });
    const file = [["John Smith", "Mary Smith"]];
    const open = await preview(corrected, file, { template: true });
    expect(asked(open.who).toSorted()).toEqual([
      "John Smith is Jon Smith",
      "Mary Smith is Mary Smith",
    ]);
    expect(changes(open.plan)).toEqual({ guestUpdates: 1 });
    await upload(corrected, file, {
      template: true,
      answers: { "John Smith": "same", "Mary Smith": "same" },
    });
    expect(rooms(corrected)).toEqual({ H1: ["Jon Smith>John Smith", "Mary Smith"] });

    const twoJos = wedding({ H1: ["Ana Lee#1", "Jo Lee*", "Jo Kim*"] });
    expect((await upload(twoJos, [["Ana Lee#1", "Jo Park#8", "Jo Hill#9"]])).who.identity).toEqual(
      [],
    );
    expect(rooms(twoJos)).toEqual({
      H1: ["Ana Lee#1", "Jo Lee", "Jo Kim", "+Jo Park#8", "+Jo Hill#9"],
    });

    for (const [stored, party, options] of [
      ["Ana Lee#1", ["Ana Lee#1", "Bob Ray#2"], {}],
      [
        "Ana Lee",
        ["Ana Lee", "Bob Ray"],
        { template: true, answers: { "Ana Lee": "same" } as const },
      ],
    ] as const) {
      const db = wedding({ H1: [stored] });
      seedPlusOne(db, "Ana_Lee@H1", { firstName: "Bob", lastName: "Ray" });
      const here = await upload(db, [party], options);
      expect(here.who.plusOnes).toEqual({ items: ["Bob Ray"], more: 0 });
      expect(changes(here.plan)).toEqual({});
    }

    const leaves = wedding({ H1: ["Ana Lee#1", "Carla Roe#3"] });
    seedPlusOne(leaves, "Ana_Lee@H1", { firstName: "Bob", lastName: "Ray" });
    const without = await upload(leaves, [["Carla Roe#3", "Bob Ray#2"]]);
    expect(without.who).toMatchObject({ plusOnes: { items: [] }, leaving: { items: ["Ana Lee"] } });
    expect(rooms(leaves)).toEqual({ H1: ["Carla Roe#3", "+Bob Ray#2"] });
  });

  it("S6: nobody new joins people the file has apart from them", async () => {
    const shared = { H1: ["Ana Lee#1", "Carla Roe#3"] };
    const file = [["Ana Lee#1", "Ben Lee#2"], ["Carla Roe#3"]];
    const kept = wedding(shared);
    const apart = await upload(kept, file);
    expect(apart.who.apart).toEqual({ items: ["Ben Lee"], more: 0 });
    expect(regrouped(apart.who)).toEqual(["Carla Roe"]);
    expect(rooms(kept)).toEqual({ H1: ["Ana Lee#1", "Carla Roe#3"], "new Lee": ["+Ben Lee#2"] });

    const moved = wedding(shared);
    const together = await upload(moved, file, { answers: { "Carla Roe": "move" } });
    expect(together.who.apart.items).toEqual([]);
    expect(rooms(moved)).toEqual({
      H1: ["Ana Lee#1", "+Ben Lee#2"],
      "new Roe": ["Carla Roe#3@H1"],
    });

    const crossed = wedding({
      H1: ["Ana Lee#1", "Carla Roe#3"],
      H2: ["Ben Lee#2", "Dan Fox#4"],
    });
    const parties = [["Ana Lee#1", "Ben Lee#2"], ["Carla Roe#3"], ["Dan Fox#4"]];
    const { who } = await preview(crossed, parties);
    const ben = {
      row: 3,
      about: expect.any(String),
      guest: "Ben Lee",
      with: ["Dan Fox"],
      fileWith: ["Ana Lee"],
      answer: "keep" as const,
    };
    expect(who.regrouped.find((q) => q.guest === "Ben Lee")).toEqual({
      ...ben,
      joins: [],
      inTheWay: ["Carla Roe"],
    });
    const free = await preview(crossed, parties, { answers: { "Carla Roe": "move" } });
    expect(free.who.regrouped.find((q) => q.guest === "Ben Lee")).toEqual({
      ...ben,
      joins: ["Ana Lee"],
      inTheWay: [],
    });

    const later = wedding({ H1: ["Ana Lee#1", "Gran Lee*"] });
    await upload(later, [["Ana Lee#1", "Eve Lee#5"]], { answers: { "Eve Lee": "new" } });
    expect(rooms(later)).toEqual({ H1: ["Ana Lee#1", "Gran Lee", "+Eve Lee#5"] });
  });

  it("S7: what the couple set in Cire stays, and what the file has beyond it is named", async () => {
    const db = wedding({ H1: ["Ana Lee#1", "Ben Lee#2", "Cy Lee#3"] }, { H1: "Lee" });
    for (const id of ["evt_drinks_1", "evt_drinks_2"]) {
      db.insert(events)
        .values({
          id,
          weddingId: W,
          slug: id,
          name: "Drinks",
          startAt: "2027-01-01T10:00",
          endAt: "",
          timezone: "UTC",
          sortOrder: 5,
        })
        .run();
    }
    db.update(families).set({ familyName: "The Lees" }).run();
    db.update(guests).set({ nickname: "Annie" }).where(eq(guests.firstName, "Ana")).run();
    db.delete(guestEvents).run();
    db.insert(guestEvents)
      .values([
        { guestId: "Ana_Lee@H1", eventId: PARTY },
        { guestId: "Ben_Lee@H1", eventId: CEREMONY },
        { guestId: "Ben_Lee@H1", eventId: "evt_drinks_2" },
      ])
      .run();

    const file = [["Ana Lee#1", "Ben Lee#2", "Cy Lee#3"]];
    const { who, plan } = await upload(db, file, { side: { Drinks: ["Ben"] } });
    expect(who.notInvited).toEqual({
      items: [{ guest: "Ana Lee", events: ["Ceremony"] }],
      more: 0,
    });
    expect(plan.eventLinkCreates).toEqual([{ guestId: "Cy_Lee@H1", eventId: CEREMONY }]);
    expect(changes(plan)).toEqual({ eventLinkCreates: 1 });
    expect(db.select().from(families).all()[0]!.familyName).toBe("The Lees");
    expect(db.select().from(guests).all()[0]!.nickname).toBe("Annie");
  });

  it("S8: the same file twice plans no change, with a guest added by hand between two of its own", async () => {
    const db = wedding({});
    const file = [["Ana Lee#1", "Ben Lee#2"], ["Carla Roe#3"]];
    await upload(db, file);
    const [home] = db
      .select()
      .from(families)
      .orderBy(sql`rowid`)
      .all();
    db.update(guests).set({ sortOrder: 2 }).where(eq(guests.firstName, "Ben")).run();
    db.insert(guests)
      .values({
        id: "Kid_Lee@H1",
        familyId: home!.id,
        firstName: "Kid",
        lastName: "Lee",
        sortOrder: 1,
        source: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const { plan, who } = await upload(db, file);
    expect(changes(plan)).toEqual({});
    expect(who).toMatchObject({ identity: [], regrouped: [], added: { items: [] } });
    const more = await preview(db, [...file, ["Dan Fox#4"]]);
    expect(more.who.added).toEqual({ items: ["Dan Fox"], more: 0 });
    expect((await preview(wedding({}), file)).who.added.items).toEqual([]);
  });

  it("S9: a template uploaded after an export clears no ID", async () => {
    const db = wedding({ H1: ["Ana Lee#1", "Ben Lee#2"], H2: ["Carla Roe#3"] });
    const { plan } = await upload(db, [["Ana Lee", "Ben Lee"], ["Carla Roe"]], { template: true });
    expect(changes(plan)).toEqual({});
  });

  it("S10: a regrouped guest goes only when chosen, and the household they empty stays", async () => {
    const file = [["Ana Lee#1", "Ben Lee#2"]];
    for (const ben of [["Ben Lee#2"], ["Ben Lee#2", "Zoe Fox#7"]]) {
      const stored = { H1: ["Ana Lee#1"], H2: ben };
      const keeps = wedding(stored, { H2: "Okafor" });
      const { who } = await upload(keeps, file);
      expect(regrouped(who)).toEqual(["Ben Lee"]);
      expect(who.emptied.items).toEqual([]);
      expect(rooms(keeps)).toEqual({ H1: ["Ana Lee#1"], H2: ["Ben Lee#2"] });

      const moves = wedding(stored, { H2: "Okafor" });
      const chosen = await upload(moves, file, { answers: { "Ben Lee": "move" } });
      expect(chosen.who.emptied).toEqual({ items: ["Okafor"], more: 0 });
      expect(chosen.plan.familyRemoves).toEqual([]);
      const after = { H1: ["Ana Lee#1", "Ben Lee#2@H2"], H2: [] };
      expect(rooms(moves)).toEqual(after);

      const next = await upload(moves, file);
      expect(changes(next.plan)).toEqual({});
      expect(next.who).toMatchObject({ regrouped: [], emptied: { items: [] } });
      expect(rooms(moves)).toEqual(after);
    }
  });

  it("S1: the other of two rows with one ID is not matched by its name either", async () => {
    const db = wedding({ H1: ["Jane Silva#1"], H2: ["Jane Silva#1", "Kim Roe#2"] });
    const { who } = await upload(db, [["Jane Silva#1"], ["Jane Silva", "Kim Roe#2"]]);
    expect(who).toMatchObject({ identity: [], leaving: { items: ["Jane Silva"] } });
    expect(rooms(db)).toEqual({ H1: ["Jane Silva#1"], H2: ["Kim Roe#2", "+Jane Silva"] });
  });

  it("S1: a guest is not asked about once there is no room to say who they are not", () => {
    for (const [ruledOut, ask] of [
      ["d".repeat(99), true],
      ["d".repeat(100), false],
    ] as const) {
      const about = `g${"1".repeat(49)} h${"1".repeat(48)}`;
      const [id = "", home = ""] = about.split(" ");
      const cire = {
        households: ["H0", home].map((h) => ({ id: h, familyName: h, source: "import" as const })),
        guests: [row(ruledOut, "H0", "John Smith"), row(id, home, "John Smith")],
        invitations: [],
      };
      const [john] = party(["John Smith"], 2).guests;
      const guest = { ...john!, answer: { about: `${ruledOut} H0`, person: "new" as const } };
      const { who, unanswered } = settleGuests([{ familyName: "File", guests: [guest] }], cire, {
        removeManual: false,
        events: [],
      });
      expect(unanswered).toBe(ask ? 1 : 0);
      expect(who.identity[0]!.about).toBe(ask ? `${about} ${ruledOut}` : `${ruledOut} H0`);
    }
  });

  it("S2: guests of one name pair off around the one the couple ruled out", async () => {
    const lone = wedding({ H1: ["John Smith"], H2: ["John Smith"] });
    const file = withJoyFile(
      [
        ["John Smith", "Mary Smith"],
        ["John Smith", "Kim Smith"],
      ],
      { template: true },
    );
    const ruledOut = new Map([[2, { about: "John_Smith@H1 H1", person: "new" as const }]]);
    const settle = (db: TestDb, content: string, answers: ReadonlyMap<number, RowAnswer>) =>
      settleFile(db, content, { template: true }, answers);
    expect((await settle(lone, file, new Map())).who.identity.map((q) => q.about)).toEqual([
      "John_Smith@H1 H1",
      "John_Smith@H2 H2",
    ]);
    expect((await settle(lone, file, ruledOut)).who.identity.map((q) => [q.row, q.about])).toEqual([
      [2, "John_Smith@H2 H2 John_Smith@H1"],
      [4, "John_Smith@H1 H1"],
    ]);

    const couple = ["John Smith", "Mary Smith"];
    const twins = wedding({ H1: couple, H2: couple });
    const second = new Map([[4, { about: "John_Smith@H2 H2", person: "new" as const }]]);
    const { settled, who } = await settle(
      twins,
      withJoyFile([couple, couple], { template: true }),
      second,
    );
    expect(who.leaving.items).toEqual([]);
    expect(settled.map((f) => [f.id, f.guests.map((g) => g.sheetRow)])).toEqual([
      ["H1", [4, 5]],
      ["H2", [2, 3]],
    ]);
  });

  it("S2: a hand-added guest with no last name, alone, is asked about, and each household once", async () => {
    const db = wedding({ H1: ["Priya*"], H2: ["Priya*"] });
    const { who } = await preview(db, [["Priya"], ["Priya"]], { template: true });
    expect(who.identity.map((q) => q.about)).toEqual(["Priya@H1 H1", "Priya@H2 H2"]);
  });

  it("S3: company is told by the rarer name where many households share the others", async () => {
    const couple = ["John Smith", "Mary Smith"];
    const many = Array.from({ length: 60 }, (_, i) => [`H${i}`, couple] as const);
    const db = wedding({ ...Object.fromEntries(many), Own: [...couple, "Ann Roe"] });
    const { who, plan } = await preview(db, [[...couple, "Ann Roe", "Kit Roe"]], {
      template: true,
    });
    expect(who).toMatchObject({ identity: [], regrouped: [], leaving: { more: 70 } });
    expect(plan.guestCreates.map((g) => g.familyId)).toEqual(["Own"]);
  });

  it("S3: two first names alone are no company, and one full name beside them is", async () => {
    const strangers = await preview(
      wedding({ H1: ["Priya", "Arun", "Dan Roe"] }),
      [["Priya", "Arun", "Cy Lee"]],
      { template: true },
    );
    expect(strangers.who.leaving.items).toEqual(["Priya", "Arun", "Dan Roe"]);
    const known = await preview(
      wedding({ H1: ["Priya", "Ana Lee", "Dan Roe"] }),
      [["Priya", "Ana Lee", "Cy Lee", "Eli Lee"]],
      { template: true },
    );
    expect(known.who).toMatchObject({ identity: [], leaving: { items: ["Dan Roe"] } });
  });

  it("S5: two IDs are two people, one missing ID is not, and only the last one each side is asked about", async () => {
    for (const [stored, jo, stays] of [
      ["Jo Kim#2", "Jo Park", true],
      ["Jo Kim*", "Jo Park#9", true],
      ["Jo Kim#2", "Jo Park#9", false],
    ] as const) {
      const db = wedding({ H1: ["Ana Lee#1", stored] });
      const { plan } = await preview(db, [["Ana Lee#1", jo]]);
      expect(plan.guestCreates).toHaveLength(stays ? 0 : 1);
    }
    for (const [stored, file, questions] of [
      [["Bo Kim"], ["Dee Roe"], ["Dee Roe is Bo Kim"]],
      [["Bo Kim#2"], ["Dee Roe#3"], []],
      [["Bo Kim", "Cy Kim"], ["Dee Roe"], []],
      [["Bo Kim"], ["Dee Roe", "Eli Roe"], []],
    ] as const) {
      const db = wedding({ H1: ["Ana Lee#1", ...stored] });
      expect(asked((await preview(db, [["Ana Lee#1", ...file]])).who)).toEqual([...questions]);
    }
  });

  it("S5: a plus-one is one guest of the file, the one without an ID, and goes with who invited them", async () => {
    const withBob = (stored: Rooms, inviter: string) => {
      const db = wedding(stored);
      seedPlusOne(db, inviter, { firstName: "Bob", lastName: "Ray" });
      return db;
    };
    const two = withBob({ H1: ["Ana Lee#1"] }, "Ana_Lee@H1");
    const once = await upload(two, [["Ana Lee#1", "Bob Ray", "Bob Ray#8"]]);
    expect(once.who.plusOnes).toEqual({ items: ["Bob Ray"], more: 0 });
    expect(rooms(two)).toEqual({ H1: ["Ana Lee#1", "+Bob Ray#8"] });

    const last = withBob({ H1: ["Ana Lee#1"] }, "Ana_Lee@H1");
    await upload(last, [["Ana Lee#1", "Bob Ray#8", "Bob Ray#9"]]);
    expect(rooms(last)).toEqual({ H1: ["Ana Lee#1", "+Bob Ray#8"] });

    const moves = withBob({ H1: ["Ana Lee#1"], H2: ["Ben Lee#2"] }, "Ben_Lee@H2");
    const moved = await upload(moves, [["Ana Lee#1", "Ben Lee#2", "Bob Ray#8"]], {
      answers: { "Ben Lee": "move" },
    });
    expect(moved.who.plusOnes.items).toEqual(["Bob Ray"]);
    expect(rooms(moves)).toEqual({ H1: ["Ana Lee#1", "Ben Lee#2@H2"], H2: [] });

    const beside = withBob({ H1: ["Ana Lee#1"], H2: ["Bob Ray"] }, "Ana_Lee@H1");
    const file = [
      ["Ana Lee#1", "Bob Ray"],
      ["Bob Ray", "Cy Fox"],
    ];
    expect((await preview(beside, file)).who.identity.map((q) => q.row)).toEqual([4]);
    const leftOver = await preview(beside, [["Ana Lee#1", "Bob Ray"]]);
    expect(leftOver.who.identity.map((q) => q.about)).toEqual(["Bob_Ray@H2 H2"]);
  });

  it("S6: where their party's own household is shared, a new guest joins the one with most of only their party", async () => {
    const shared = ["Ana Lee#1", "Abe Lee#2", "Ada Lee#3", "Carla Roe#7"];
    const family = ["Ana Lee#1", "Abe Lee#2", "Ada Lee#3", "Ben Lee#4", "Cy Lee#5"];
    for (const [stored, more, home] of [
      [{ H1: shared, H2: ["Ben Lee#4"], H3: ["Cy Lee#5"] }, [], "H2"],
      [{ H1: shared, H2: ["Ben Lee#4"], H3: ["Cy Lee#5", "Di Lee#6"] }, ["Di Lee#6"], "H3"],
    ] as const) {
      const db = wedding(stored);
      const { who } = await upload(db, [[...family, ...more, "New Lee#9"], ["Carla Roe#7"]]);
      expect(who.apart.items).toEqual([]);
      expect(rooms(db)[home]!.at(-1)).toBe("+New Lee#9");
    }
  });

  it("S6: a new guest beside one who moves is not apart, and a question names five at most", async () => {
    const db = wedding({ H1: ["Ana Lee#1", "Carla Roe#3"], H2: ["Ben Lee#2", "Dan Fox#4"] });
    const file = [["Ana Lee#1", "Ben Lee#2", "Eve Lee#5"], ["Carla Roe#3"], ["Dan Fox#4"]];
    const { who } = await upload(db, file, { answers: { "Ben Lee": "move" } });
    expect(who.apart.items).toEqual([]);
    expect(rooms(db)["new Lee"]).toEqual(["Ben Lee#2@H2", "+Eve Lee#5"]);

    const crowd = (name: string, from: number) =>
      Array.from({ length: 7 }, (_, i) => `${name} N${i}#${from + i}`);
    const [ann, bob, cat] = [crowd("Ann", 10), crowd("Bob", 20), crowd("Cat", 30)];
    for (const [parties, joins, inTheWay] of [
      [[[...ann, "Zoe Fox#1"], bob], 5, 0],
      [[[...ann, "Zoe Fox#1"], bob, cat], 0, 5],
    ] as const) {
      const q = (
        await preview(
          wedding({ H1: parties.length === 2 ? ann : [...ann, ...cat], H2: [...bob, "Zoe Fox#1"] }),
          parties,
        )
      ).who.regrouped.find((r) => r.guest === "Zoe Fox");
      expect(q!.with).toHaveLength(5);
      expect(q!.fileWith).toHaveLength(5);
      expect(q!.joins).toHaveLength(joins);
      expect(q!.inTheWay).toHaveLength(inTheWay);
    }
  });

  it("S7: an invitation stays for an event the upload keeps, by its ID or its name, and goes with one it drops", () => {
    const cire: StoredWedding = {
      ...stored([[row("g1", "H0", "Ana Lee"), row("g2", "H0", "Ben Lee", { source: "manual" })]]),
      invitations: ["g1", "g2"].flatMap((guestId) =>
        [
          ["kept", "Old name"],
          ["again", "Party"],
          ["gone", "Brunch"],
        ].map(([eventId, eventName]) => ({ guestId, eventId: eventId!, eventName: eventName! })),
      ),
    };
    const { families: settled } = settleGuests([party(["Ana Lee"], 2)], cire, {
      removeManual: false,
      events: [
        { id: "kept", name: "New name" },
        { id: "made", name: "party" },
      ],
    });
    expect(settled[0]!.guests.map((g) => g.eventIds)).toEqual([
      ["kept", "again"],
      ["kept", "again"],
    ]);
  });

  it("S8: nobody is called added before a first file has given anyone an ID", async () => {
    const { who } = await preview(wedding({ H1: ["Ana Lee", "Ben Lee"] }), [
      ["Ana Lee#1", "Ben Lee#2", "Cy Lee#3"],
    ]);
    expect(who).toMatchObject({ identity: [], added: { items: [], more: 0 } });
  });

  it("S10: those who move keep the file's order after those who stay, and the same answers hold after it", async () => {
    const db = wedding({ H1: ["Ana Lee"], H2: ["Ben Lee"], H3: ["Cy Lee"] });
    const content = withJoyFile([["Ana Lee", "Ben Lee", "Cy Lee"]], { template: true });
    const answers = new Map(
      ["Ana_Lee@H1 H1", "Ben_Lee@H2 H2", "Cy_Lee@H3 H3"].map((about, i) => [
        i + 2,
        { about, person: "same" as const, ...(i === 0 ? {} : { place: "move" as const }) },
      ]),
    );
    const { plan, unanswered } = await settleFile(db, content, { template: true }, answers);
    expect(unanswered).toBe(0);
    await run(db, applyImport("chg", plan, W));
    const after = { H1: ["Ana Lee", "Ben Lee@H2", "Cy Lee@H3"], H2: [], H3: [] };
    expect(rooms(db)).toEqual(after);
    const again = await settleFile(db, content, { template: true }, answers);
    expect(again.unanswered).toBe(0);
    expect(changes(again.plan)).toEqual({});
  });

  it("S10: a move answered for a guest who is where their party is placed changes nothing", async () => {
    const db = wedding({ H1: ["Ana Lee#1", "Abe Lee#2", "Carla Roe#7"], H2: ["Ben Lee#4"] });
    const content = withJoyFile(
      [["Ana Lee#1", "Abe Lee#2", "Ben Lee#4", "New Lee#9"], ["Carla Roe#7"]],
      {},
    );
    const answers = new Map([[4, { about: "Ben_Lee@H2 H2", place: "move" as const }]]);
    const { who, plan } = await settleFile(db, content, {}, answers);
    expect(regrouped(who)).toEqual(["Carla Roe"]);
    await run(db, applyImport("chg", plan, W));
    expect(rooms(db)).toEqual({
      H1: ["Ana Lee#1", "Abe Lee#2", "Carla Roe#7"],
      H2: ["Ben Lee#4", "+New Lee#9"],
    });
  });

  it("S8: a first file whose import stops part way is finished by the same file, with one household a party", async () => {
    const db = wedding({});
    const file = Array.from({ length: 60 }, (_, i) => [`Guest${i} Lee#${i}`]);
    const emptyHouseholds = () => Object.values(rooms(db)).filter((people) => people.length === 0);
    db.run(
      sql`CREATE TRIGGER stop_part_way BEFORE INSERT ON guests WHEN NEW.first_name = 'Guest59' BEGIN SELECT RAISE(ABORT, 'stopped'); END`,
    );
    await expect(upload(db, file)).rejects.toThrow();
    expect(Object.keys(rooms(db)).length).toBeGreaterThan(0);
    expect(emptyHouseholds()).toEqual([]);

    db.run(sql`DROP TRIGGER stop_part_way`);
    await upload(db, file);
    expect(Object.values(rooms(db)).flat()).toHaveLength(60);
    expect(Object.keys(rooms(db))).toHaveLength(60);
    expect(emptyHouseholds()).toEqual([]);
  });

  it("S10: Keep says nothing of who the guest is", async () => {
    const db = wedding({ H1: ["Ana Lee", "Ben Lee"], H2: ["Dan Fox", "Eve Fox"] });
    const kept = await upload(db, [["Ana Lee", "Ben Lee", "Dan Fox", "Eve Fox"]], {
      template: true,
      answers: { "Dan Fox": "keep", "Eve Fox": "keep" },
    });
    expect(kept.who.identity).toEqual([]);
    expect(regrouped(kept.who)).toEqual(["Dan Fox", "Eve Fox"]);
    expect(changes(kept.plan)).toEqual({});
  });
});

interface Side {
  readonly rooms: readonly (readonly StoredGuest[])[];
}

const stored = (sides: Side["rooms"]): StoredWedding => ({
  households: sides.map((_, i) => ({ id: `H${i}`, familyName: "Smith", source: "import" })),
  guests: sides.flat(),
  invitations: [],
});

const row = (id: string, familyId: string, name: string, rest: Partial<StoredGuest> = {}) => {
  const [firstName = "", lastName = ""] = name.split(" ");
  return {
    id,
    familyId,
    firstName,
    lastName,
    nickname: null,
    sortOrder: 0,
    source: "import",
    externalId: null,
    plusOneOf: null,
    ...rest,
  } satisfies StoredGuest;
};

const party = (names: readonly string[], firstRow: number): DesiredFamily => ({
  familyName: "Smith",
  guests: names.map((name, i) => {
    const [firstName = "", lastName = ""] = name.split(" ");
    return { firstName, lastName, nickname: null, eventNames: [], sheetRow: firstRow + i };
  }),
});

const UNDER_MUTATION = process.env.CIRE_MUTATION_RUN === "1";

describe.skipIf(UNDER_MUTATION)("settleGuests at the size of a full sheet", () => {
  const shapes: Record<string, (i: number, side: "file" | "cire") => readonly string[]> = {
    "one guest to a household": () => ["John Smith"],
    "two of one name to a household": () => ["John Smith", "John Smith"],
    "one of the name and one of their own": (i, side) => ["John Smith", `${side}${i} Smith`],
    "two of the name and one of their own": (i, side) => [
      "John Smith",
      "Mary Smith",
      `${side}${i} Smith`,
    ],
  };

  type File = readonly [readonly DesiredFamily[], StoredWedding];

  function fileOf(shape: (i: number, side: "file" | "cire") => readonly string[], n: number): File {
    const size = shape(0, "file").length;
    const count = Math.floor(n / size);
    return [
      Array.from({ length: count }, (_, i) => party(shape(i, "file"), 2 + i * size)),
      stored(
        Array.from({ length: count + 1 }, (_, i) =>
          shape(i, "cire").map((name, j) => row(`g${i}-${j}`, `H${i}`, name)),
        ),
      ),
    ];
  }

  const cpuTime = () => {
    const { user, system } = process.cpuUsage();
    return user + system;
  };

  async function timeOf(work: () => unknown): Promise<number> {
    const long = 50_000;
    let runs = 1;
    const batch = async () => {
      const start = cpuTime();
      for (let i = 0; i < runs; i += 1) await work();
      return cpuTime() - start;
    };
    while ((await batch()) < long) runs *= 2;
    const batches = [await batch(), await batch(), await batch()];
    return Math.min(...batches) / runs;
  }

  async function growthOf(file: (n: number) => File, from = 1000): Promise<number> {
    const settle = (n: number) => {
      const [parties, cire] = file(n);
      return () => settleGuests(parties, cire, { removeManual: false, events: [] });
    };
    const small = await timeOf(settle(from));
    return (await timeOf(settle(8 * from))) / small;
  }

  for (const [name, shape] of Object.entries(shapes)) {
    it(`S11: ${name}: the time grows with the guests, not with their square`, async () => {
      expect(await growthOf((n) => fileOf(shape, n))).toBeLessThan(32);
    });
  }

  it.each([1, 2, 3, 4])(
    "S11: guests of one name who are each not %i of those in Cire: the time grows with the guests",
    async (refusals) => {
      const id = (kind: string, i: number) => `${kind}${i}`.padEnd(36, "-");
      const inCire = (n: number) => Array.from({ length: n + 1 }, (_, i) => i);
      const file = (n: number): File => [
        Array.from({ length: n }, (_, i) => {
          const refused = Array.from({ length: refusals }, (__, k) => (i + k) % n);
          const [last = 0, ...before] = refused;
          const about = [id("g", last), id("H", last), ...before.map((k) => id("g", k))].join(" ");
          const [guest] = party(["John Smith"], 2 + i).guests;
          return { familyName: "Smith", guests: [{ ...guest!, answer: { about, person: "new" } }] };
        }),
        {
          households: inCire(n).map((i) => ({
            id: id("H", i),
            familyName: "Smith",
            source: "import",
          })),
          guests: inCire(n).map((i) => row(id("g", i), id("H", i), "John Smith")),
          invitations: [],
        },
      ];
      expect(await growthOf(file, 250)).toBeLessThan(32);
    },
  );

  it("S11: one party of new guests beside a stored one: the time grows with the party", async () => {
    const file = (n: number): File => [
      [party(["Ann Roe", ...Array.from({ length: n }, (_, i) => `New${i} Roe`)], 2)],
      stored([[row("g0", "H0", "Ann Roe", { externalId: "1" })]]),
    ];
    expect(await growthOf(file)).toBeLessThan(32);
  });

  it("S11: a Cire sheet's households of one name and one guest's name: the time grows with them", async () => {
    const time = (n: number) => {
      const db = wedding(
        Object.fromEntries(Array.from({ length: n }, (_, i) => [`H${i}`, ["Guest Smith"]])),
        Object.fromEntries(Array.from({ length: n }, (_, i) => [`H${i}`, "Guest"])),
      );
      const sheet = {
        familyName: "Guest",
        guests: Array.from({ length: n }, (_, i) => ({
          firstName: "Guest",
          lastName: "",
          nickname: null,
          eventNames: [],
          sheetHousehold: `${i}`,
        })),
      };
      return timeOf(() => run(db, splitSameName([sheet], W)));
    };
    const small = await time(300);
    expect((await time(2400)) / small).toBeLessThan(32);
  });

  it("S11: a household of 5,000 and a party of 5,000 of one name", () => {
    const names = Array.from({ length: 5000 }, () => "John Smith");
    const cire = stored([names.slice(1).map((name, i) => row(`g${i}`, "H0", name))]);
    const start = cpuTime();
    const { who } = settleGuests([party(names, 2)], cire, { removeManual: false, events: [] });
    expect(cpuTime() - start).toBeLessThan(2_000_000);
    expect(who.identity).toEqual([]);
  });
});

async function uploadSheet(db: TestDb, csv: string): Promise<ImportPlan> {
  const plan = await run(
    db,
    Effect.gen(function* () {
      const schedule = yield* currentEventsAsParsed(W);
      const parsed = yield* parseGuestsCsv(csv, schedule);
      const split = yield* splitSameName(parsed, W);
      return yield* diffAgainstDb(schedule, split, W, { scope: "guests" });
    }),
  );
  await run(db, applyImport("chg", plan, W));
  return plan;
}

describe("splitSameName", () => {
  const SMITHS = { H1: "Smith", H2: "smith " };
  const twoSmiths = () =>
    wedding({ H1: ["John Smith", "Mary Smith"], H2: ["John Smith", "Ann Smith"] }, SMITHS);
  const download = (db: TestDb, fidelity: "import" | "full") =>
    run(db, stateExportService.downloadGuestsCsv(W, fidelity));
  const edited = (csv: string, edit: (rows: string[][]) => string[][]) => {
    const [header = [], ...rows] = parseCsv(csv);
    return serialiseCsv(header, edit(rows), { guard: false });
  };

  for (const fidelity of ["import", "full"] as const) {
    describe(`S12: a ${fidelity} download with two Smith households`, () => {
      it("uploaded again changes nothing", async () => {
        for (const people of [
          { H1: ["John Smith", "Mary Smith"], H2: ["John Smith", "Ann Smith"] },
          { H1: ["John Smith"], H2: ["John Smith", "Ann Smith"] },
          { H1: ["John Smith", "Ann Smith"], H2: ["John Smith"] },
          { H1: ["John Smith"], H2: ["John Smith"] },
          { H1: ["John"], H2: ["John"], H3: ["John"] },
        ] as Rooms[]) {
          const db = wedding(people, { ...SMITHS, H3: "Smith" });
          db.update(guests).set({ nickname: "Jack" }).where(eq(guests.familyId, "H2")).run();
          const csv = await download(db, fidelity);
          expect(changes(await uploadSheet(db, csv))).toEqual({});
          const backwards = edited(csv, (sheet) => sheet.toReversed());
          const plan = await uploadSheet(db, backwards);
          expect(changes(plan).guestCreates).toBeUndefined();
          expect(changes(plan).familyRemoves).toBeUndefined();
        }
      });

      it("keeps the row of a guest whose surname the sheet corrects", async () => {
        for (const second of [["John Smith", "Ann Smith"], ["Ann Smith"]]) {
          const db = wedding({ H1: ["John Smith", "Mary Smith"], H2: second }, SMITHS);
          const csv = edited(await download(db, fidelity), (sheet) => {
            sheet[2]![3] = "Smyth";
            return sheet;
          });
          expect(changes(await uploadSheet(db, csv))).toEqual({ guestUpdates: 1 });
          const [first, last] = second[0]!.split(" ");
          expect(rooms(db).H2![0]).toBe(`${first} ${last}>${first} Smyth`);
        }
      });

      it("reads a third Smith under a Family ID of its own as a third household", async () => {
        const db = twoSmiths();
        const csv = edited(await download(db, fidelity), (sheet) => [
          ...sheet,
          ["third", "Smith", "Zoe", "Smith", ...sheet[0]!.slice(4).map(() => "")],
        ]);
        await uploadSheet(db, csv);
        expect(rooms(db)).toEqual({
          H1: ["John Smith", "Mary Smith"],
          H2: ["John Smith", "Ann Smith"],
          "new Smith": ["+Zoe Smith"],
        });
        expect(db.select().from(families).all()).toHaveLength(3);
      });

      it("keeps the code and the guests of one when the other is renamed or deleted", async () => {
        const kept = { H1: ["John Smith", "Mary Smith"], H2: ["John Smith", "Ann Smith"] };
        for (const gone of ["H1", "H2"] as const) {
          const stays = gone === "H1" ? "H2" : "H1";
          const inSheet = (rowAt: number) => (rowAt < 2 ? "H1" : "H2");
          const deleted = twoSmiths();
          await uploadSheet(
            deleted,
            edited(await download(deleted, fidelity), (sheet) =>
              sheet.filter((_, i) => inSheet(i) === stays),
            ),
          );
          expect(rooms(deleted)).toEqual({ [stays]: kept[stays] });

          const renamed = twoSmiths();
          await uploadSheet(
            renamed,
            edited(await download(renamed, fidelity), (sheet) =>
              sheet.map((cells, i) =>
                inSheet(i) === gone ? [cells[0]!, "Smythe", ...cells.slice(2)] : cells,
              ),
            ),
          );
          expect(rooms(renamed)[stays]).toEqual(kept[stays]);
        }
      });

      it("reads one Smith household as today, whatever its Family IDs say", async () => {
        const db = wedding({ H1: ["John Smith", "Mary Smith"] }, SMITHS);
        const csv = edited(await download(db, fidelity), (sheet) => [
          sheet[0]!,
          ["other", ...sheet[1]!.slice(1)],
        ]);
        expect(changes(await uploadSheet(db, csv))).toEqual({});
      });
    });
  }

  it("S12: joins the parts that go to one household, and leaves a Guest ID of another as it is read today", async () => {
    const db = wedding(
      { H1: ["John Smith", "Mary Smith"], H2: ["John Smith", "Ann Smith"], H3: ["Cy Lee"] },
      { ...SMITHS, H3: "Lee" },
    );
    const cells = (family: string, first: string, id: string) =>
      `${family},Smith,${first},Smith,${id}`;
    const plan = await uploadSheet(
      db,
      [
        "Family ID,Family Name,Guest First Name,Guest Last Name,Guest ID",
        cells("a", "John", "John_Smith@H1"),
        cells("b", "Mary", "Mary_Smith@H1"),
        cells("c", "John", "John_Smith@H2"),
        cells("c", "Ann", "Ann_Smith@H2"),
        cells("c", "Cy", "Cy_Lee@H3"),
        "d,Lee,Cy,Lee,Cy_Lee@H3",
      ].join("\n"),
    );
    expect(plan.guestMoves).toBeUndefined();
    expect(rooms(db)).toEqual({
      H1: ["John Smith", "Mary Smith"],
      H2: ["John Smith", "Ann Smith", "+Cy Smith"],
      H3: ["Cy Lee"],
    });
  });

  it("S12: a new Smith does not take the place of one the sheet leaves out", async () => {
    const db = twoSmiths();
    const csv = edited(await download(db, "import"), (sheet) => [
      ...sheet.slice(0, 2),
      ["third", "Smith", "Zoe", "Smith", ...sheet[0]!.slice(4).map(() => "")],
    ]);
    await uploadSheet(db, csv);
    expect(rooms(db)).toEqual({ H1: ["John Smith", "Mary Smith"], "new Smith": ["+Zoe Smith"] });
  });

  it("S12: where many households share a name, a part goes by its rarer one, else to the oldest left", async () => {
    const homes = Array.from({ length: 60 }, (_, i) => `H${i}`);
    const db = wedding(
      Object.fromEntries(
        homes.map((home, i) => [home, ["John Smith", `Own${i} Smith`, "Kim Smith"]]),
      ),
      Object.fromEntries(homes.map((home) => [home, "Smith"])),
    );
    const parts = [["John Smith"], ["John Smith", "Own7 Smith"], ["John Smith"], ["John Smith"]];
    const split = await run(
      db,
      splitSameName(
        [
          {
            familyName: "Smith",
            guests: parts.flatMap((names, i) =>
              party(names, 2).guests.map((guest) =>
                Object.assign(guest, { sheetHousehold: `${i}` }),
              ),
            ),
          },
        ],
        W,
      ),
    );
    expect(split.map((family) => family.id)).toEqual(["H0", "H7", "H1", "H2"]);
  });

  it("S12: a part goes where most of its rarer names are, then by the common ones, and with none of its own by the rarest", async () => {
    const own: Record<number, readonly string[]> = {
      2: ["Ro Smith"],
      3: ["Lu Smith"],
      9: ["Ro Smith", "Al Smith"],
      12: ["Al Smith"],
      20: ["Lu Smith"],
      25: ["Sue Smith"],
      30: ["Pat Smith"],
    };
    const homes = Array.from({ length: 60 }, (_, i) => `H${i}`);
    const db = wedding(
      Object.fromEntries(
        homes.map((home, i) => [
          home,
          ["John Smith", ...(i < 4 ? [] : ["Kim Smith"]), `Own${i} Smith`, ...(own[i] ?? [])],
        ]),
      ),
      Object.fromEntries(homes.map((home) => [home, "Smith"])),
    );
    const parts = [
      ["John Smith", "Ro Smith", "Al Smith"],
      ["Kim Smith", "Lu Smith"],
      ["John Smith", "Kim Smith"],
      ["Kim Smith", "John Smith"],
      ["Pat Smith", "Sue Smith"],
    ];
    const sheet = parts.flatMap((names, i) =>
      party(names, 2).guests.map((guest) => Object.assign(guest, { sheetHousehold: `${i}` })),
    );
    const split = await run(db, splitSameName([{ familyName: "Smith", guests: sheet }], W));
    expect(split.map((family) => family.id)).toEqual(["H9", "H20", "H4", "H5", "H25"]);
  });

  it("S12: a Guest ID says which of two like households a part is", async () => {
    const db = wedding({ H1: ["John Smith"], H2: ["John Smith"] }, SMITHS);
    db.update(guests).set({ nickname: "Jack" }).where(eq(guests.familyId, "H2")).run();
    const csv = await download(db, "full");
    const idAt = parseCsv(csv)[0]!.indexOf("Guest ID");
    expect(
      changes(
        await uploadSheet(
          db,
          edited(csv, (sheet) => sheet.toReversed()),
        ),
      ),
    ).toEqual({});
    const blank = edited(csv, ([first = [], second = []]) => [
      second.map((cell, i) => (i === idAt ? "" : cell)),
      first,
    ]);
    expect(changes(await uploadSheet(db, blank))).toEqual({});
  });
});

function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRSTS = ["Ana", "Ben", "Cy"] as const;
const LASTS = ["", "Lee", "Roe"] as const;
const E1 = { id: "e1", name: "Ceremony" };
const E2 = { id: "e2", name: "Party" };

interface FileGuest {
  readonly first: string;
  readonly last: string;
  readonly id: string | null;
  readonly events: readonly string[];
}

interface SmallCase {
  readonly cire: StoredWedding;
  readonly file: readonly (readonly FileGuest[])[];
  readonly removeManual: boolean;
}

function smallCase(random: () => number): SmallCase {
  const below = (n: number) => Math.floor(random() * n);
  const pick = <T>(from: readonly T[]): T => from[below(from.length)]!;
  const ids = ["1", "2", "3", "4", "5", "6"].toSorted(() => random() - 0.5);
  const freeIds = [...ids];
  const homes = below(4);
  const households: StoredHousehold[] = Array.from({ length: homes }, (_, i) => ({
    id: `H${i}`,
    familyName: `Family ${i}`,
    source: random() < 0.25 ? "manual" : "import",
  }));
  const people: StoredGuest[] = [];
  const allIds = random() < 0.5;
  const count = homes === 0 ? 0 : 1 + below(4);
  for (let i = 0; i < count; i += 1) {
    people.push(
      row(`g${i}`, `H${below(homes)}`, "", {
        firstName: pick(FIRSTS),
        lastName: pick(LASTS),
        nickname: `nick ${i}`,
        sortOrder: i,
        source: random() < 0.3 ? "manual" : "import",
        externalId: allIds || random() < 0.4 ? freeIds.pop()! : null,
      }),
    );
  }
  for (const inviter of people.slice()) {
    if (random() > 0.1) continue;
    people.push(
      row(`p${inviter.id}`, inviter.familyId, "", {
        firstName: pick(FIRSTS),
        lastName: pick(LASTS),
        source: "manual",
        plusOneOf: inviter.id,
      }),
    );
  }
  const order = new Map(households.map((h, i) => [h.id, i]));
  const invitations = people.flatMap((g) =>
    [E1, E2]
      .filter(() => random() < 0.5)
      .map((e) => ({ guestId: g.id, eventId: e.id, eventName: e.name })),
  );

  const template = random() < 0.4;
  const parties: FileGuest[][] = Array.from({ length: 1 + below(3) }, () => []);
  const main = random() < 0.7 ? [E1.name] : [];
  const usedIds = new Set<string>();
  const total = 1 + below(4);
  for (let i = 0; i < total; i += 1) {
    const like = people.length > 0 && random() < 0.75 ? pick(people) : undefined;
    let first = like?.firstName ?? pick(FIRSTS);
    let last = like?.lastName ?? pick(LASTS);
    if (random() < 0.12) first = pick(FIRSTS);
    if (random() < 0.12) last = pick(LASTS);
    let id = template ? null : random() < 0.7 ? (like?.externalId ?? pick(ids)) : pick(ids);
    if (id !== null && (usedIds.has(id) || random() < 0.1)) id = null;
    if (id !== null) usedIds.add(id);
    const home = like === undefined ? below(parties.length) : order.get(like.familyId)!;
    const at = random() < 0.7 ? home % parties.length : below(parties.length);
    parties[at]!.push({
      first,
      last,
      id,
      events: [...main, ...(random() < 0.4 ? [E2.name] : [])],
    });
  }
  return {
    cire: {
      households,
      guests: people.toSorted((a, b) => order.get(a.familyId)! - order.get(b.familyId)!),
      invitations,
    },
    file: parties.filter((p) => p.length > 0),
    removeManual: random() < 0.15,
  };
}

function partiesOf(
  file: SmallCase["file"],
  answers: ReadonlyMap<number, RowAnswer>,
): DesiredFamily[] {
  let sheetRow = 1;
  return file.map((guestsOf) => ({
    familyName: "File",
    guests: guestsOf.map((g) => {
      sheetRow += 1;
      const answer = answers.get(sheetRow);
      return {
        firstName: g.first,
        lastName: g.last,
        nickname: null,
        eventNames: g.events,
        sheetRow,
        ...(g.id === null ? {} : { externalId: g.id }),
        ...(answer === undefined ? {} : { answer }),
      };
    }),
  }));
}

function applied(
  cire: StoredWedding,
  settled: readonly DesiredFamily[],
  removeManual: boolean,
  minted: { n: number },
): StoredWedding {
  const goes = (r: { readonly source: string }) => removeManual || r.source === "import";
  const listed = new Map(settled.flatMap((f) => (f.id === undefined ? [] : [[f.id, f] as const])));
  const households = cire.households.filter((h) => listed.has(h.id) || !goes(h));
  const people: StoredGuest[] = [];
  const invitations: StoredWedding["invitations"][number][] = [];
  const ids = new Map([E1, E2].map((e) => [e.name, e.id]));
  const rowOf = new Map(cire.guests.map((g) => [g.id, g]));
  const inviteTo = (guestId: string, eventIds: readonly string[]) =>
    invitations.push(
      ...[E1, E2]
        .filter((e) => eventIds.includes(e.id))
        .map((e) => ({ guestId, eventId: e.id, eventName: e.name })),
    );
  for (const family of settled) {
    expect(family.settled).toBe(true);
    let home = family.id;
    if (home === undefined) {
      home = `N${minted.n++}`;
      households.push({ id: home, familyName: family.familyName, source: "import" });
    } else {
      expect(family.familyName).toBe(cire.households.find((h) => h.id === home)!.familyName);
    }
    for (const g of family.guests) {
      const was = g.id === undefined ? undefined : rowOf.get(g.id);
      if (was !== undefined && was.familyId !== home) expect(g.moved).toBe(true);
      const id = was?.id ?? `n${minted.n++}`;
      people.push({
        id,
        familyId: home,
        firstName: g.firstName,
        lastName: g.lastName,
        nickname: g.nickname,
        sortOrder: g.sortOrder!,
        source: was?.source ?? "import",
        externalId: g.externalId === undefined ? (was?.externalId ?? null) : g.externalId,
        plusOneOf: null,
      });
      inviteTo(id, g.eventIds ?? g.eventNames.map((name) => ids.get(name)!));
    }
  }
  const placed = new Set(people.map((g) => g.id));
  for (const g of cire.guests) {
    if (g.plusOneOf !== null || placed.has(g.id)) continue;
    const homeStays = households.some((h) => h.id === g.familyId);
    if (!homeStays || goes(g)) continue;
    throw new Error("a guest who stays is not in the settled households");
  }
  for (const g of cire.guests) {
    const inviter = people.find((p) => p.id === g.plusOneOf);
    if (inviter === undefined) continue;
    people.push({ ...g, familyId: inviter.familyId });
    inviteTo(
      g.id,
      cire.invitations.filter((i) => i.guestId === g.id).map((i) => i.eventId),
    );
  }
  const age = new Map(households.map((h, i) => [h.id, i]));
  return {
    households,
    guests: people.toSorted(
      (a, b) =>
        age.get(a.familyId)! - age.get(b.familyId)! ||
        Number(a.plusOneOf !== null) - Number(b.plusOneOf !== null) ||
        a.sortOrder - b.sortOrder,
    ),
    invitations,
  };
}

const byId = (w: StoredWedding) => ({
  households: w.households,
  guests: w.guests.toSorted((a, b) => (a.id < b.id ? -1 : 1)),
  invitations: w.invitations
    .map((i) => `${i.guestId} ${i.eventId}`)
    .filter((text) => !text.startsWith("p"))
    .toSorted(),
});

const nameOf = (g: { readonly firstName: string; readonly lastName: string }) =>
  `${g.firstName} ${g.lastName}`.trim();

function pairsOf(settled: readonly DesiredFamily[]) {
  return settled.flatMap((f) =>
    f.guests.flatMap((g) =>
      g.sheetRow === undefined
        ? []
        : [{ row: g.sheetRow, guestId: g.id, moved: g.moved === true, home: f.id }],
    ),
  );
}

function checkRules(
  { cire, file, removeManual }: SmallCase,
  answers: ReadonlyMap<number, RowAnswer>,
  result: ReturnType<typeof settleGuests>,
  after: StoredWedding,
): void {
  const inFile = file.flatMap((p, partyAt) => p.map((g) => ({ ...g, partyAt, size: p.length })));
  const rows = new Map(cire.guests.map((g) => [g.id, g]));
  const homeSize = (id: string) =>
    cire.guests.filter((g) => g.familyId === id && g.plusOneOf === null).length;
  const answerAbout = (at: number, r: StoredGuest) => {
    const [guestId, , ...declined] = answers.get(at)?.about.split(" ") ?? [];
    if (guestId === r.id) return answers.get(at)!.person;
    return declined.includes(r.id) ? "new" : undefined;
  };
  const pairs = pairsOf(result.families);
  const found = pairs.flatMap((p) =>
    p.guestId === undefined ? [] : [{ ...p, g: inFile[p.row - 2]!, r: rows.get(p.guestId)! }],
  );

  for (const { row: at, g, r } of found) {
    const says = answerAbout(at, r);
    expect(says).not.toBe("new");
    if (says === "same") continue;
    const sameFirst = g.first === r.firstName;
    const byIdToo = g.id !== null && g.id === r.externalId;
    const company = found.some(
      (o) => o.row !== at && o.g.partyAt === g.partyAt && o.r.familyId === r.familyId,
    );
    const alone =
      g.size === 1 && homeSize(r.familyId) === 1 && r.source === "import" && g.last === r.lastName;
    expect(sameFirst && (byIdToo || company || alone)).toBe(true);
    if (!byIdToo && g.id !== null && r.externalId !== null) {
      const keepsId = (o: FileGuest, i: number) =>
        o.id === r.externalId && answerAbout(i + 2, r) !== "new";
      expect(inFile.some(keepsId)).toBe(false);
    }
  }
  expect(new Set(found.map((p) => p.guestId)).size).toBe(found.length);

  const plusOnes = result.who.plusOnes.items.length;
  expect(new Set(pairs.map((p) => p.row)).size + plusOnes).toBe(inFile.length);

  const afterIds = new Set(after.guests.map((g) => g.id));
  const gone = cire.guests.filter((g) => g.plusOneOf === null && !afterIds.has(g.id));
  expect(result.who.leaving.items.toSorted()).toEqual(gone.map(nameOf).toSorted());
  for (const g of gone) expect(g.source === "import" || removeManual).toBe(true);
  for (const h of cire.households) {
    if (after.households.some((a) => a.id === h.id)) continue;
    const had = cire.guests.filter((g) => g.familyId === h.id && g.plusOneOf === null);
    expect(had.length).toBeGreaterThan(0);
    expect(had.every((g) => gone.includes(g))).toBe(true);
  }

  const partyOfGuest = new Map<string, number>();
  const newGuests = after.guests.filter((g) => !rows.has(g.id));
  for (const p of found) partyOfGuest.set(p.guestId!, p.g.partyAt);
  const settledNew = pairs.filter((p) => p.guestId === undefined);
  newGuests.forEach((g, i) => partyOfGuest.set(g.id, inFile[settledNew[i]!.row - 2]!.partyAt));
  const movedIds = new Set(pairs.filter((p) => p.moved).map((p) => p.guestId!));
  const guestsAfter = after.guests.filter((g) => g.plusOneOf === null);
  for (const a of guestsAfter) {
    for (const b of guestsAfter) {
      if (a.id >= b.id || a.familyId !== b.familyId) continue;
      if (
        rows.get(a.id)?.familyId !== undefined &&
        rows.get(a.id)?.familyId === rows.get(b.id)?.familyId
      )
        continue;
      if (movedIds.has(a.id) || movedIds.has(b.id)) continue;
      const [partyA, partyB] = [partyOfGuest.get(a.id), partyOfGuest.get(b.id)];
      if (partyA !== undefined && partyA === partyB) continue;
      expect([partyA, partyB].filter((p) => p === undefined)).toHaveLength(1);
      const [joins, host] = partyA === undefined ? [b, a] : [a, b];
      expect(rows.has(host.id)).toBe(true);
      expect(
        guestsAfter.some(
          (m) =>
            partyOfGuest.get(m.id) === partyOfGuest.get(joins.id) &&
            m.familyId === host.familyId &&
            rows.get(m.id)?.familyId === host.familyId,
        ),
      ).toBe(true);
    }
  }
  for (const { guestId, moved, row: at, home } of pairs) {
    if (guestId === undefined || !moved) continue;
    expect(answers.get(at)?.place).toBe("move");
    expect(home).not.toBe(rows.get(guestId)!.familyId);
  }
}

const BATCHES = 12;
const CASES = UNDER_MUTATION ? 200 : 1000;

describe("S13: every small case, answered every way", () => {
  const seen = { asked: 0, moved: 0, kept: 0, newPeople: 0, plusOnes: 0, apart: 0, leaves: 0 };

  function explore(small: SmallCase, answers: ReadonlyMap<number, RowAnswer>, depth: number): void {
    if (depth > 14) throw new Error("the questions never settle");
    const options = { removeManual: small.removeManual, events: [E1, E2] };
    const result = settleGuests(partiesOf(small.file, answers), small.cire, options);
    const { who } = result;
    const answer = (q: { row: number; about: string }, choice: Omit<RowAnswer, "about">) => {
      const had = answers.get(q.row);
      const next = { ...(had?.about === q.about ? had : {}), ...choice, about: q.about };
      explore(small, new Map([...answers, [q.row, next]]), depth + 1);
    };

    const open = who.identity.find((q) => q.answer === null);
    expect(result.unanswered > 0).toBe(open !== undefined);
    if (open !== undefined) {
      const openRows = new Set(who.identity.filter((q) => q.answer === null).map((q) => q.row));
      for (const family of result.families) {
        if (family.id === undefined) continue;
        for (const g of family.guests) {
          if (g.id !== undefined) continue;
          const mates = family.guests.filter(
            (m) => m.id !== undefined && m.sheetRow !== undefined && !openRows.has(m.sheetRow),
          );
          expect(mates.length).toBeGreaterThan(0);
        }
      }
      answer(open, { person: "same" });
      answer(open, { person: "new" });
      return;
    }
    const undecided = who.regrouped.find(
      (q) => answers.get(q.row)?.about !== q.about || answers.get(q.row)?.place === undefined,
    );
    if (undecided !== undefined) {
      answer(undecided, { place: "keep" });
      answer(undecided, { place: "move" });
      return;
    }

    const minted = { n: 0 };
    const after = applied(small.cire, result.families, small.removeManual, minted);
    checkRules(small, answers, result, after);
    const again = settleGuests(partiesOf(small.file, answers), after, options);
    const twice = applied(after, again.families, small.removeManual, minted);
    expect(byId(twice)).toEqual(byId(after));
    expect(again.who.leaving.items).toEqual([]);

    seen.leaves += 1;
    seen.asked += who.identity.length;
    seen.newPeople += who.identity.filter((q) => q.answer === "new").length;
    seen.moved += who.regrouped.filter((q) => q.answer === "move").length;
    seen.kept += who.regrouped.filter((q) => q.answer === "keep").length;
    seen.plusOnes += who.plusOnes.items.length;
    seen.apart += who.apart.items.length;
  }

  const explored = new Set<number>();
  function exploreBatch(batch: number): void {
    if (explored.has(batch)) return;
    explored.add(batch);
    const random = seeded(20261229 + batch);
    for (let i = 0; i < CASES; i += 1) {
      const small = smallCase(random);
      try {
        explore(small, new Map(), 0);
      } catch (error) {
        throw new Error(`case ${i}: ${JSON.stringify(small)}`, { cause: error });
      }
    }
  }

  const batches = Array.from({ length: BATCHES }, (_, batch) => batch);
  for (const batch of batches) {
    it(`the same file and answers again plan no change, nobody is taken for another person or put with strangers without a word, and everyone who goes is named (${batch + 1} of ${BATCHES})`, () => {
      exploreBatch(batch);
    });
  }

  it("the cases reach every kind of question and answer", () => {
    for (const batch of batches) exploreBatch(batch);
    for (const n of Object.values(seen)) expect(n).toBeGreaterThan(50);
  });
});
