import { describe, expect, it } from "bun:test";

import {
  events,
  families,
  guestAccountLinks,
  guestEvents,
  guests,
  imports,
  rsvpChanges,
  rsvpHouseholdAnswers,
  rsvpQuestions,
  rsvps,
  seatingAssignments,
  seatingPlans,
  seatingTables,
  sessions,
} from "@cire/db";
import { GUEST_RSVP_CONSENT } from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { asc, eq, isNull, ne, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { DbService } from "../../src/db";
import { createDb, type TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import type { DesiredFamily, DesiredGuest, ImportPlan } from "../../src/schemas/import";
import { accountLinkService } from "../../src/services/account-link";
import { captureBeforeImage } from "../../src/services/checkpoint";
import { claimService } from "../../src/services/claim";
import {
  applyImport,
  diffAgainstDb,
  type DiffedPlan,
  type DiffOptions,
} from "../../src/services/import";
import { createR2Stub, R2Service } from "../../src/services/r2-imports";
import { revertImport } from "../../src/services/revert";
import { rsvpService } from "../../src/services/rsvp";
import { sessionService } from "../../src/services/session";
import { parseCsv } from "../../src/services/spreadsheet";
import { stateExportService } from "../../src/services/state-export";
import { beforeStatement, mintSession } from "../test-helpers";
import { fullWeddingStatements, WEDDING_CHILD_TABLES } from "../test-helpers/full-wedding";
import { insertGuestAccountLink } from "../test-helpers/guest-account-link";
import { counterValue } from "../test-helpers/metrics-harness";
import { seedPlusOne } from "../test-helpers/plus-one";
import { insertWedding } from "../test-helpers/wedding";

const W = "wed_move";
const CEREMONY = "evt_ceremony";
const PARTY = "evt_party";
const now = Temporal.Now.instant();

interface Seat {
  readonly id: string;
  readonly externalId?: string;
  readonly source?: "import" | "manual";
}

function seedHousehold(
  db: TestDb,
  id: string,
  familyName: string,
  seats: readonly (string | Seat)[],
  at: { id: string; kind?: "guest" | "host"; events?: readonly string[] } = { id: W },
): void {
  db.insert(families)
    .values({
      id,
      weddingId: at.id,
      publicId: `CODE-${id}`,
      familyName,
      kind: at.kind ?? "guest",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  seats.forEach((entry, sortOrder) => {
    const seat: Seat = typeof entry === "string" ? { id: entry } : entry;
    db.insert(guests)
      .values({
        id: seat.id,
        familyId: id,
        firstName: seat.id.slice(2),
        lastName: familyName,
        sortOrder,
        externalId: seat.externalId ?? null,
        source: seat.source ?? "import",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    for (const eventId of at.events ?? [CEREMONY]) {
      db.insert(guestEvents).values({ guestId: seat.id, eventId }).run();
    }
  });
}

function wedding(households: Readonly<Record<string, readonly (string | Seat)[]>>): TestDb {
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
        endAt: "2027-01-01T11:00",
        timezone: "UTC",
        sortOrder,
      })
      .run();
  }
  for (const [name, seats] of Object.entries(households)) {
    seedHousehold(db, `fam_${name}`, name, seats);
  }
  return db;
}

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

interface Change {
  readonly move?: Readonly<Record<string, string>>;
  readonly drop?: readonly string[];
  readonly externalIds?: Readonly<Record<string, string | null>>;
}

function settled(db: TestDb, wanted: Change, weddingId = W): DesiredFamily[] {
  const households = db
    .select()
    .from(families)
    .where(sql`${families.weddingId} = ${weddingId} AND ${families.kind} <> 'host'`)
    .all();
  const rows = db
    .select()
    .from(guests)
    .where(isNull(guests.plusOneOfGuestId))
    .orderBy(asc(guests.sortOrder), asc(guests.id))
    .all()
    .filter((g) => wanted.drop?.includes(g.id) !== true);
  const invitations = db.select().from(guestEvents).all();
  const placeOf = (g: (typeof rows)[number]) => wanted.move?.[g.id] ?? g.familyId;
  const record = (g: (typeof rows)[number]): DesiredGuest => ({
    id: g.id,
    firstName: g.firstName,
    lastName: g.lastName,
    nickname: g.nickname,
    eventNames: [],
    eventIds: invitations.filter((i) => i.guestId === g.id).map((i) => i.eventId),
    sortOrder: g.sortOrder,
    ...(wanted.externalIds?.[g.id] === undefined ? {} : { externalId: wanted.externalIds[g.id] }),
    ...(placeOf(g) === g.familyId ? {} : { moved: true }),
  });
  const guestsOf = (familyId: string) => rows.filter((g) => placeOf(g) === familyId).map(record);
  const made = [...new Set(Object.values(wanted.move ?? {}))].filter(
    (id) => !households.some((h) => h.id === id),
  );
  return [
    ...households.map((h) => ({
      id: h.id,
      familyName: h.familyName,
      settled: true,
      guests: guestsOf(h.id),
    })),
    ...made.map((id) => ({ familyName: id, settled: true, guests: guestsOf(id) })),
  ];
}

const diff = (
  db: TestDb,
  desired: readonly DesiredFamily[],
  options: DiffOptions = {},
  weddingId = W,
) => run(db, diffAgainstDb([], desired, weddingId, { scope: "guests", ...options }));

async function change(db: TestDb, wanted: Change, weddingId = W): Promise<DiffedPlan> {
  const plan = await diff(db, settled(db, wanted, weddingId), {}, weddingId);
  await run(db, applyImport("chg", plan, weddingId));
  return plan;
}

const householdOf = (db: TestDb, guestId: string): string | undefined =>
  db.select({ id: guests.familyId }).from(guests).where(eq(guests.id, guestId)).get()?.id;

const reply = (guestId: string, submittedByGuestId: string | null = null, viaLink = false) => ({
  id: `rsvp_${guestId}`,
  guestId,
  eventId: CEREMONY,
  status: "attending" as const,
  submittedByGuestId,
  submittedViaLink: viaLink,
  createdAt: now,
});

function dump(db: TestDb): Record<string, string[]> {
  return Object.fromEntries(
    ["weddings", ...WEDDING_CHILD_TABLES].map((table) => [
      table,
      db.$client
        .prepare(`SELECT * FROM ${table}`)
        .all()
        .map((row) => JSON.stringify(row))
        .toSorted(),
    ]),
  );
}

const link = (db: TestDb, guestId: string, osnAccountId: string) =>
  insertGuestAccountLink(db, { guestId, osnAccountId, osnProfileId: `usr_${guestId}` });

function insertPlusOne(db: TestDb, id: string, inviter: string): void {
  db.insert(guests)
    .values({
      id,
      familyId: householdOf(db, inviter)!,
      firstName: id.slice(2),
      source: "manual",
      plusOneOfGuestId: inviter,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(guestEvents).values({ guestId: id, eventId: CEREMONY }).run();
}

const links = (db: TestDb) =>
  Object.fromEntries(
    db
      .select()
      .from(guestAccountLinks)
      .all()
      .map((l) => [l.guestId, [l.familyId, l.osnAccountId]]),
  );

describe("a guest moved to another household", () => {
  it("M1: keeps their row and all that hangs on it, with their plus-one, and the log rows follow", async () => {
    const db = createDb(":memory:");
    for (const statement of fullWeddingStatements(W, { now })) db.run(statement);
    const ada = `gst_${W}`;
    const home = `fam_${W}`;
    const at = { id: W, events: [`evt_${W}`] };
    seedHousehold(db, "fam_lee", "Lee", ["g_Cy"], at);
    db.insert(guests)
      .values({
        id: "g_Bea",
        familyId: home,
        firstName: "Bea",
        lastName: "",
        sortOrder: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guestEvents)
      .values({ guestId: "g_Bea", eventId: `evt_${W}` })
      .run();
    db.insert(rsvps)
      .values({
        ...reply("g_Bea"),
        eventId: `evt_${W}`,
        dietaryConsentAt: now,
        dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
      })
      .run();
    db.update(guestAccountLinks)
      .set({ updatedAt: now.subtract({ hours: 24 }) })
      .run();
    db.update(guests).set({ nickname: "Addie" }).where(eq(guests.id, ada)).run();
    const plusOne = seedPlusOne(db, ada, { firstName: "Pat" });
    db.insert(rsvps)
      .values({ ...reply(plusOne, ada), eventId: `evt_${W}` })
      .run();
    for (const guestId of [plusOne, "g_Bea"]) {
      db.insert(rsvpChanges)
        .values({ weddingId: W, familyId: home, guestId, kind: "reply_new", createdAt: now })
        .run();
    }
    const people = () =>
      db
        .select()
        .from(guests)
        .orderBy(asc(guests.id))
        .all()
        .map(({ updatedAt: _touched, ...row }) => row);
    const accounts = () => db.select().from(guestAccountLinks).all();
    const log = () => db.select().from(rsvpChanges).orderBy(asc(rsvpChanges.seq)).all();
    const goes = new Set([ada, plusOne]);
    const moved = <T extends { familyId: string }>(rows: T[], idOf: (row: T) => string) =>
      rows.map((row) =>
        goes.has(idOf(row)) ? Object.assign({}, row, { familyId: "fam_lee" }) : row,
      );
    const wanted = {
      people: moved(people(), (g) => g.id),
      accounts: moved(accounts(), (l) => l.guestId),
      log: moved(log(), (c) => c.guestId),
    };
    const before = dump(db);

    const plan = await change(db, { move: { [ada]: "fam_lee" } });

    expect(plan.guestMoves).toMatchObject([{ id: ada, firstName: "Ada", familyId: "fam_lee" }]);
    expect(plan.guestCreates).toEqual([]);
    expect(plan.guestRemoves).toEqual([]);
    expect(people()).toEqual(wanted.people);
    expect(accounts()).toEqual(wanted.accounts);
    expect(log()).toEqual(wanted.log);
    const after = dump(db);
    for (const table of ["guests", "guest_account_links", "rsvp_changes", "sessions"]) {
      delete before[table];
      delete after[table];
    }
    expect(after).toEqual(before);
    const lee = await run(db, claimService.lookup("CODE-fam_lee"));
    expect(lee.members.map((m) => m.guestId).toSorted()).toEqual([ada, "g_Cy", plusOne].toSorted());
    expect(lee.rsvps.map((r) => r.guestId).toSorted()).toEqual([ada, plusOne].toSorted());
  });

  it("M2: ends their own sessions and the old household's with no member, and no other", async () => {
    const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
    const open = (familyId: string, member: string | null) =>
      run(db, mintSession(familyId, undefined, member)).then((s) => s.token);
    const ended = {
      theirs: await open("fam_Smith", "g_Ben"),
      nobodys: await open("fam_Smith", null),
    };
    const kept = {
      left: await open("fam_Smith", "g_Ana"),
      there: await open("fam_Lee", "g_Cy"),
      undecided: await open("fam_Lee", null),
    };

    const counted = await counterValue(CIRE_METRICS.guestMoved, { via: "upload" });
    await change(db, { move: { g_Ben: "fam_Lee" } });
    expect(await counterValue(CIRE_METRICS.guestMoved, { via: "upload" })).toBe(counted + 1);

    for (const token of Object.values(ended)) {
      expect((await run(db, Effect.flip(sessionService.validate(token))))._tag).toBe(
        "SessionInvalid",
      );
    }
    const read = (token: string) => run(db, sessionService.validate(token));
    expect(await read(kept.left)).toMatchObject({ familyId: "fam_Smith", memberGuestId: "g_Ana" });
    expect(await read(kept.there)).toMatchObject({ familyId: "fam_Lee", memberGuestId: "g_Cy" });
    expect(await read(kept.undecided)).toMatchObject({ familyId: "fam_Lee", memberGuestId: null });
    expect(db.select().from(sessions).all()).toHaveLength(3);
  });

  describe("M3: one account is linked once in a household", () => {
    it("a seat already there keeps its link, and the dropped one's replies lose their mark", async () => {
      const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
      link(db, "g_Ben", "acc_x");
      link(db, "g_Cy", "acc_x");
      db.insert(rsvps)
        .values([
          reply("g_Ana", "g_Ben", true),
          reply("g_Ben", "g_Ben", true),
          reply("g_Cy", "g_Cy", true),
        ])
        .run();

      await change(db, { move: { g_Ben: "fam_Lee" } });

      expect(links(db)).toEqual({ g_Cy: ["fam_Lee", "acc_x"] });
      const marked = db.select().from(rsvps).where(eq(rsvps.submittedViaLink, true)).all();
      expect(marked.map((r) => r.guestId)).toEqual(["g_Cy"]);
    });

    it("a seat that leaves in the same change, moved or removed, gives way", async () => {
      const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy", "g_Di"] });
      link(db, "g_Ana", "acc_y");
      link(db, "g_Ben", "acc_x");
      link(db, "g_Cy", "acc_x");
      link(db, "g_Di", "acc_y");

      await change(db, {
        move: { g_Ana: "fam_Lee", g_Ben: "fam_Lee", g_Di: "fam_New" },
        drop: ["g_Cy"],
      });

      expect(links(db)).toEqual({
        g_Ana: ["fam_Lee", "acc_y"],
        g_Ben: ["fam_Lee", "acc_x"],
        g_Di: [householdOf(db, "g_Di")!, "acc_y"],
      });
    });

    it("of two arriving with one account, the first by guest id keeps it", async () => {
      const db = wedding({ Smith: ["g_Ana", "g_Eve"], Jones: ["g_Dan"], Lee: ["g_Cy"] });
      link(db, "g_Eve", "acc_x");
      link(db, "g_Dan", "acc_x");

      await change(db, { move: { g_Eve: "fam_Lee", g_Dan: "fam_Lee" } });

      expect(links(db)).toEqual({ g_Dan: ["fam_Lee", "acc_x"] });
    });

    it("two guests of one account who swap households both keep theirs", async () => {
      const db = wedding({ Smith: ["g_Ana"], Lee: ["g_Ben"] });
      link(db, "g_Ana", "acc_x");
      link(db, "g_Ben", "acc_x");

      await change(db, { move: { g_Ana: "fam_Lee", g_Ben: "fam_Smith" } });

      expect(links(db)).toEqual({ g_Ana: ["fam_Lee", "acc_x"], g_Ben: ["fam_Smith", "acc_x"] });
    });

    it("so does a chain of three", async () => {
      const db = wedding({ One: ["g_Ana"], Two: ["g_Ben"], Three: ["g_Cy"], Four: ["g_Di"] });
      for (const id of ["g_Ana", "g_Ben", "g_Cy"]) link(db, id, "acc_x");

      await change(db, { move: { g_Ana: "fam_Two", g_Ben: "fam_Three", g_Cy: "fam_Four" } });

      expect(links(db)).toEqual({
        g_Ana: ["fam_Two", "acc_x"],
        g_Ben: ["fam_Three", "acc_x"],
        g_Cy: ["fam_Four", "acc_x"],
      });
    });

    it("a link made for a guest who moves before it is written is refused", async () => {
      const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
      beforeStatement(db, /^insert into "guest_account_links"/, () => {
        db.update(guests).set({ familyId: "fam_Lee" }).where(eq(guests.id, "g_Ben")).run();
      });

      const refused = await run(
        db,
        Effect.flip(
          accountLinkService.link({
            familyId: "fam_Smith",
            guestId: "g_Ben",
            osnAccountId: "acc_x",
            osnProfileId: "usr_x",
            signIn: null,
            confirmed: true,
            emailNoticeVersion: null,
          }),
        ),
      );

      expect(refused._tag).toBe("GuestNotInFamily");
      expect(links(db)).toEqual({});
    });
  });

  describe("M4: a move writes nothing outside the wedding's own guest households", () => {
    const seeded = () => {
      const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
      insertWedding(db, { id: "wed_b", slug: "wed-b", displayName: "B", owners: ["usr_b"] });
      seedHousehold(db, "fam_b", "Other", ["g_Bo"], { id: "wed_b", events: [] });
      seedHousehold(db, "fam_host", "Host", ["g_Host"], { id: W, kind: "host", events: [] });
      insertPlusOne(db, "g_Pat", "g_Ben");
      for (const id of ["g_Ana", "g_Ben", "g_Bo", "g_Host"]) {
        link(db, id, `acc_${id}`);
        const familyId = householdOf(db, id)!;
        db.insert(sessions)
          .values({
            id: `ses_${id}`,
            familyId,
            token: `tok_${id}`,
            memberGuestId: id,
            expiresAt: now.add({ hours: 24 }),
            createdAt: now,
          })
          .run();
      }
      return db;
    };
    const planned = (id: string, fromFamilyId: string, familyId: string): ImportPlan => ({
      eventCreates: [],
      eventUpdates: [],
      eventRemoves: [],
      familyCreates: [],
      familyUpdates: [],
      familyRemoves: [],
      guestCreates: [],
      guestUpdates: [],
      guestRemoves: [],
      eventLinkCreates: [],
      eventLinkRemoves: [],
      warnings: [],
      guestMoves: [{ id, firstName: id, fromFamilyId, familyId }],
    });
    for (const [name, plan] of [
      ["another wedding's guest", planned("g_Bo", "fam_b", "fam_Lee")],
      ["a target in another wedding", planned("g_Ben", "fam_Smith", "fam_b")],
      ["the host household as the target", planned("g_Ben", "fam_Smith", "fam_host")],
      ["a guest of the host household", planned("g_Host", "fam_host", "fam_Lee")],
      ["a target that does not exist", planned("g_Ben", "fam_Smith", "fam_gone")],
      [
        "a guest who left the household the plan read them in",
        planned("g_Ben", "fam_b", "fam_Lee"),
      ],
      ["a plus-one without the guest who brings them", planned("g_Pat", "fam_Smith", "fam_Lee")],
      [
        "a removal of another wedding's guest",
        {
          ...planned("g_Bo", "fam_b", "fam_Lee"),
          guestMoves: undefined,
          guestRemoves: [{ id: "g_Bo", firstName: "Bo" }],
        },
      ],
    ] as const) {
      it(name, async () => {
        const db = seeded();
        const before = dump(db);
        await run(db, applyImport("chg", plan, W));
        expect(dump(db)).toEqual(before);
      });
    }

    it("and the same plan with the wedding's own guest and households writes", async () => {
      const db = seeded();
      await run(db, applyImport("chg", planned("g_Ben", "fam_Smith", "fam_Lee"), W));
      expect(householdOf(db, "g_Ben")).toBe("fam_Lee");
    });
  });

  it("M7: an editor save with a guest under another household is refused as stale", async () => {
    const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
    const draft = settled(db, { move: { g_Ben: "fam_Lee" } }).map(
      ({ settled: _server, ...family }) =>
        Object.assign(family, {
          guests: family.guests.map(({ moved: _couple, ...guest }) => guest),
        }),
    );
    const refused = await run(
      db,
      Effect.flip(
        diffAgainstDb([], draft, W, { scope: "guests", matchByName: false, removeManual: true }),
      ),
    );
    expect(refused).toMatchObject({ _tag: "StaleDesiredState", unresolved: 1 });
  });

  it("M9: neither household's invite names a guest of the other as who sent a reply", async () => {
    const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
    db.insert(rsvps)
      .values([reply("g_Ana", "g_Ben"), reply("g_Ben", "g_Ana"), reply("g_Cy", "g_Cy")])
      .run();
    const sendersSeen = async () => {
      const out: Record<string, unknown> = {};
      for (const familyId of ["fam_Smith", "fam_Lee"]) {
        const invite = await run(db, claimService.lookup(`CODE-${familyId}`));
        const listed = await run(db, rsvpService.getRsvpsForFamily(familyId));
        const saved = await run(db, rsvpService.submitRsvpsAndList([], familyId));
        for (const [read, rows] of Object.entries({
          invite: invite.rsvps,
          listed,
          saved: saved.rsvps,
        })) {
          for (const r of rows) out[`${read} ${r.guestId}`] = r.submittedBy?.firstName ?? null;
        }
      }
      return out;
    };
    const apart = Object.fromEntries(
      ["invite", "listed", "saved"].flatMap((read) => [
        [`${read} g_Ana`, null],
        [`${read} g_Ben`, null],
        [`${read} g_Cy`, "Cy"],
      ]),
    );

    await change(db, { move: { g_Ben: "fam_Lee" } });
    expect(await sendersSeen()).toEqual(apart);

    await run(
      db,
      rsvpService.submitRsvpsAndList(
        [
          {
            guestId: "g_Ben",
            eventId: CEREMONY,
            status: "declined",
            dietary: "",
            dietaryPresets: [],
            dietaryConsent: false,
            submittedByGuestId: "g_Ana",
          },
        ],
        "fam_Smith",
      ),
    );
    expect(
      db.select().from(rsvps).where(eq(rsvps.guestId, "g_Ben")).get()?.submittedByGuestId,
    ).toBe("g_Ana");
    expect(await sendersSeen()).toEqual(apart);
  });

  it("makes the households the guests go to in the change that moves them, however many", async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `g_N${i}`);
    const db = wedding({ Smith: ids });
    db.run(
      sql`CREATE TRIGGER no_move BEFORE UPDATE OF family_id ON guests BEGIN SELECT RAISE(ABORT, 'stopped'); END`,
    );
    const move = Object.fromEntries(ids.slice(1).map((id) => [id, `Home ${id}`]));
    await expect(change(db, { move })).rejects.toThrow();
    expect(db.select().from(families).all()).toHaveLength(1);

    db.run(sql`DROP TRIGGER no_move`);
    await change(db, { move });
    const made = db.select().from(families).where(ne(families.id, "fam_Smith")).all();
    expect(made).toHaveLength(59);
    expect(made[0]).toEqual({
      id: householdOf(db, "g_N1")!,
      weddingId: W,
      publicId: expect.any(String),
      familyName: "Home g_N1",
      kind: "guest",
      codeSharedAt: null,
      codeChangedAt: null,
      firstOpenedAt: null,
      deactivatedAt: null,
      source: "import",
      createdAt: expect.any(Temporal.Instant),
      updatedAt: expect.any(Temporal.Instant),
    });
  });

  it("keeps a household saved with nobody in it, beside a guest who moves", async () => {
    const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
    const desired = [
      ...settled(db, { move: { g_Ben: "fam_Lee" } }),
      { familyName: "Nobody yet", guests: [] },
    ];
    await run(db, applyImport("chg", await diff(db, desired), W));
    expect(householdOf(db, "g_Ben")).toBe("fam_Lee");
    expect(db.select({ name: families.familyName }).from(families).all()).toContainEqual({
      name: "Nobody yet",
    });
  });

  describe.each([
    [
      "the guest",
      (db: TestDb) =>
        run(
          db,
          rsvpService.submitRsvpsAndList(
            [
              {
                guestId: "g_Ben",
                eventId: CEREMONY,
                status: "declined",
                dietary: "",
                dietaryPresets: [],
                dietaryConsent: false,
                submittedByGuestId: "g_Ben",
              },
            ],
            "fam_Smith",
            {
              weddingId: W,
              changes: [{ guestId: "g_Ben", eventId: CEREMONY, kind: "reply_new" }],
              actorGuestId: "g_Ben",
            },
          ),
        ),
    ],
    [
      "a host",
      (db: TestDb) =>
        run(
          db,
          rsvpService.recordStatus({
            weddingId: W,
            familyId: "fam_Smith",
            guestId: "g_Ben",
            eventId: CEREMONY,
            status: "declined",
            recordedByOsnProfileId: "usr_owner",
            plusOne: false,
          }),
        ),
    ],
  ])("a reply saved by %s as the guest moves", (_, save) => {
    const race = async (meanwhile: (db: TestDb) => void) => {
      const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
      beforeStatement(db, /^insert into "rsvps"/, () => meanwhile(db));
      await save(db);
      return {
        saved: db.select({ guest: rsvps.guestId, status: rsvps.status }).from(rsvps).all(),
        logged: db
          .select({ guest: rsvpChanges.guestId, household: rsvpChanges.familyId })
          .from(rsvpChanges)
          .all(),
      };
    };
    const moves = (db: TestDb) =>
      db.update(guests).set({ familyId: "fam_Lee" }).where(eq(guests.id, "g_Ben")).run();
    const inLee = {
      saved: [{ guest: "g_Ben", status: "declined" as const }],
      logged: [{ guest: "g_Ben", household: "fam_Lee" }],
    };

    it("is logged under the household they are in", async () => {
      expect(await race(moves)).toEqual(inLee);
    });

    it("is kept when the household they left is gone", async () => {
      expect(
        await race((db) => {
          moves(db);
          db.delete(families).where(eq(families.id, "fam_Smith")).run();
        }),
      ).toEqual(inLee);
    });
  });

  describe("M10: the household's answers a move deletes are warned of, and no others", () => {
    const LOST =
      "This change deletes 1 answer to your RSVP questions. Reverting it does not bring them back.";
    const asked = () => {
      const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
      db.insert(rsvpQuestions)
        .values({
          id: "rq_bus",
          weddingId: W,
          eventId: CEREMONY,
          kind: "yes_no",
          scope: "household",
          prompt: "Bus?",
          createdAt: now,
          updatedAt: now,
        })
        .run();
      return db;
    };
    const answered = (db: TestDb, familyId: string) =>
      db
        .insert(rsvpHouseholdAnswers)
        .values({
          questionId: "rq_bus",
          eventId: CEREMONY,
          familyId,
          boolValue: true,
          answeredBy: "household",
          updatedAt: now,
        })
        .run();
    const consented = (guestId: string) => ({
      ...reply(guestId),
      dietaryConsentAt: now,
      dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
    });
    const cases: {
      name: string;
      holder: string;
      replies: (typeof rsvps.$inferInsert)[];
      move: Record<string, string>;
      lost: boolean;
    }[] = [
      {
        name: "the one whose consent they rest on moves out",
        holder: "fam_Smith",
        replies: [reply("g_Ana"), consented("g_Ben")],
        move: { g_Ben: "fam_Lee" },
        lost: true,
      },
      {
        name: "everyone moves out",
        holder: "fam_Lee",
        replies: [consented("g_Cy")],
        move: { g_Cy: "fam_Smith" },
        lost: true,
      },
      {
        name: "somebody left behind still stands behind them",
        holder: "fam_Smith",
        replies: [consented("g_Ana"), consented("g_Ben")],
        move: { g_Ben: "fam_Lee" },
        lost: false,
      },
      {
        name: "somebody who can stand behind them moves in as the last one leaves",
        holder: "fam_Lee",
        replies: [consented("g_Ben"), consented("g_Cy")],
        move: { g_Ben: "fam_Lee", g_Cy: "fam_Smith" },
        lost: false,
      },
      {
        name: "somebody who said no moves in as the last one leaves",
        holder: "fam_Lee",
        replies: [{ ...consented("g_Ben"), status: "declined" }, consented("g_Cy")],
        move: { g_Ben: "fam_Lee", g_Cy: "fam_Smith" },
        lost: true,
      },
      {
        name: "the last one coming is the plus-one of the one who moves out",
        holder: "fam_Smith",
        replies: [
          { ...consented("g_Ana"), status: "declined" },
          consented("g_Ben"),
          reply("g_Pat"),
        ],
        move: { g_Ben: "fam_Lee" },
        lost: true,
      },
    ];
    for (const c of cases) {
      it(c.name, async () => {
        const db = asked();
        answered(db, c.holder);
        if (c.replies.some((r) => r.guestId === "g_Pat")) insertPlusOne(db, "g_Pat", "g_Ben");
        db.insert(rsvps).values(c.replies).run();

        const plan = await change(db, { move: c.move });

        expect(plan.warnings.filter((w) => w === LOST)).toHaveLength(c.lost ? 1 : 0);
        expect(plan.loses).toBe(c.lost);
        expect(db.select().from(rsvpHouseholdAnswers).all()).toHaveLength(c.lost ? 0 : 1);
      });
    }
  });
});

describe("a revert puts moved guests and their IDs back", () => {
  function workspace(db: TestDb) {
    const r2 = createR2Stub();
    const layer = Layer.merge(Layer.succeed(DbService, db), Layer.succeed(R2Service, r2));
    let at = 0;
    return {
      r2,
      save: async (id: string, wanted: Change | readonly DesiredFamily[]) => {
        const desired = "length" in wanted ? wanted : settled(db, wanted as Change);
        const plan = await diff(db, desired, { removeManual: "length" in wanted });
        const before = await Effect.runPromise(
          captureBeforeImage(id, W, "guests", Temporal.Now.instant().epochMilliseconds).pipe(
            Effect.provide(layer),
          ),
        );
        await run(db, applyImport(id, plan, W));
        at += 1;
        db.insert(imports)
          .values({
            id,
            weddingId: W,
            uploadedAt: at,
            format: "csv",
            eventsR2Key: "",
            guestsR2Key: "",
            summary: JSON.stringify({ scope: "guests" }),
            status: "applied",
            appliedAt: at,
            beforeEventsR2Key: before.eventsKey,
            beforeGuestsR2Key: before.guestsKey,
          })
          .run();
        return before;
      },
      revert: (id: string) =>
        Effect.runPromise(revertImport(id, W).pipe(Effect.provide(layer), Effect.scoped)),
    };
  }
  const homes = (db: TestDb) =>
    db
      .select({
        id: families.id,
        name: families.familyName,
        code: families.publicId,
        guest: guests.id,
        sortOrder: guests.sortOrder,
      })
      .from(families)
      .leftJoin(guests, eq(guests.familyId, families.id))
      .orderBy(asc(families.id), asc(guests.sortOrder), asc(guests.id))
      .all();

  it("M5: they go back to their place with their reply, and the household the import made goes", async () => {
    const db = wedding({ Smith: ["g_Ana", "g_Ben", "g_Cy"], Lee: ["g_Di"] });
    db.insert(rsvps)
      .values([reply("g_Ben"), reply("g_Cy")])
      .run();
    const plusOne = seedPlusOne(db, "g_Ben", { firstName: "Pat" });
    link(db, "g_Ben", "acc_x");
    const before = { homes: homes(db), rsvps: db.select().from(rsvps).all(), links: links(db) };
    const { save, revert } = workspace(db);

    await save("chg_1", { move: { g_Ben: "fam_New", g_Cy: "fam_Lee" } });
    expect(householdOf(db, plusOne)).toBe(householdOf(db, "g_Ben")!);
    expect(homes(db)).not.toEqual(before.homes);
    const counted = await counterValue(CIRE_METRICS.guestMoved, { via: "revert" });
    await revert("chg_1");
    expect(await counterValue(CIRE_METRICS.guestMoved, { via: "revert" })).toBe(counted + 2);

    expect(homes(db)).toEqual(before.homes);
    expect(db.select().from(rsvps).all()).toEqual(before.rsvps);
    expect(links(db)).toEqual(before.links);
  });

  it("a guest who took the place of one of the same first name is never read as them", async () => {
    const db = wedding({ Lee: ["g_Ana", { id: "g_Ben", externalId: "wj-ben" }] });
    const { save, revert } = workspace(db);
    const [lee] = settled(db, { drop: ["g_Ben"] });
    await save("chg_1", [
      {
        ...lee!,
        guests: [
          ...lee!.guests,
          {
            firstName: "Ben",
            lastName: "Okafor",
            nickname: null,
            eventNames: ["Ceremony"],
            externalId: "wj-okafor",
          },
        ],
      },
    ]);
    const later = db.select().from(guests).where(eq(guests.lastName, "Okafor")).get()!;
    db.insert(rsvps).values(reply(later.id, later.id)).run();
    link(db, later.id, "acc_x");
    const { token } = await run(db, mintSession("fam_Lee", undefined, later.id));

    await revert("chg_1");

    const bens = db.select().from(guests).where(eq(guests.firstName, "Ben")).all();
    expect(bens).toMatchObject([{ lastName: "Lee", externalId: "wj-ben", familyId: "fam_Lee" }]);
    expect(bens[0]!.id).not.toBe(later.id);
    expect(db.select().from(rsvps).all()).toEqual([]);
    expect(links(db)).toEqual({});
    expect((await run(db, Effect.flip(sessionService.validate(token))))._tag).toBe(
      "SessionInvalid",
    );
  });

  it.each([
    ["alone", (home: DesiredFamily) => [{ ...home, guests: home.guests.slice(1) }]],
    ["with their household", () => []],
  ])(
    "a guest deleted %s and brought back is the same guest to an earlier revert, and keeps all they have since",
    async (_, left) => {
      const db = wedding({ Smith: ["g_Ana", "g_Ben"], Lee: ["g_Cy"] });
      const { save, revert } = workspace(db);
      await save("chg_older", { externalIds: { g_Cy: "wj-3" } });
      const [smith, lee] = settled(db, {});
      await save("chg_delete", [...left(smith!), lee!]);
      expect(householdOf(db, "g_Ana")).toBeUndefined();

      await revert("chg_delete");

      const { id: ana } = db.select().from(guests).where(eq(guests.firstName, "Ana")).get()!;
      const at = { createdAt: now, updatedAt: now };
      const event = { weddingId: W, eventId: CEREMONY };
      db.insert(rsvps)
        .values({
          ...reply(ana, ana, true),
          dietary: "No nuts",
          dietaryConsentAt: now,
          dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
        })
        .run();
      link(db, ana, "acc_ana");
      db.insert(seatingPlans)
        .values({ id: "plan", name: "Plan", ...event, ...at })
        .run();
      db.insert(seatingTables)
        .values({ id: "table", planId: "plan", name: "One", capacity: 8, ...event, ...at })
        .run();
      db.insert(seatingAssignments)
        .values({
          tableId: "table",
          planId: "plan",
          eventId: CEREMONY,
          guestId: ana,
          createdAt: now,
          seat: 2,
        })
        .run();
      const theirs = () => ({
        homes: homes(db),
        replies: db.select().from(rsvps).all(),
        links: db.select().from(guestAccountLinks).all(),
        seats: db.select().from(seatingAssignments).all(),
      });
      const before = theirs();

      await revert("chg_older");

      expect(
        db
          .select({ externalId: guests.externalId })
          .from(guests)
          .where(eq(guests.id, "g_Cy"))
          .get(),
      ).toEqual({ externalId: null });
      expect(theirs()).toEqual(before);
      expect(ana).toBe("g_Ana");
    },
  );

  describe("the id a before-image has for a guest is taken from no row that holds it", () => {
    const deleted = async () => {
      const db = wedding({ Smith: ["g_Ana", "g_Ben"] });
      const space = workspace(db);
      const { guestsKey } = await space.save("chg_1", { drop: ["g_Ana"] });
      const list = (more: (rows: readonly string[]) => readonly string[]) => {
        const lines = space.r2._store.get(guestsKey)!.split("\n");
        space.r2._store.set(guestsKey, [...lines, ...more(lines)].join("\n"));
      };
      return { db, list, revert: () => space.revert("chg_1") };
    };
    const rowOf = (db: TestDb, id: string) =>
      db.select().from(guests).where(eq(guests.id, id)).get();
    const anas = (db: TestDb) =>
      db
        .select({ id: guests.id })
        .from(guests)
        .where(sql`${guests.firstName} = 'Ana' AND ${guests.familyId} = 'fam_Smith'`)
        .all()
        .map((g) => g.id);

    it.each([
      [
        "a guest of another wedding",
        (db: TestDb) => {
          insertWedding(db, {
            id: "wed_b",
            slug: "wed_b",
            displayName: "B",
            createdAt: now,
            updatedAt: now,
            owners: ["usr_b"],
          });
          seedHousehold(db, "fam_b", "Silva", ["g_Ana"], { id: "wed_b", events: [] });
        },
      ],
      [
        "a guest of the couple's own household",
        (db: TestDb) =>
          seedHousehold(db, "fam_host", "Silva", ["g_Ana"], { id: W, kind: "host", events: [] }),
      ],
    ])("%s", async (_, holds) => {
      const { db, revert } = await deleted();
      holds(db);
      const held = rowOf(db, "g_Ana");
      await revert();
      expect(rowOf(db, "g_Ana")).toEqual(held);
      expect(anas(db)).toEqual([expect.not.stringMatching(/^g_Ana$/)]);
    });

    it("a plus-one", async () => {
      const { db, revert } = await deleted();
      insertPlusOne(db, "g_Ana", "g_Ben");
      const held = rowOf(db, "g_Ana");
      await revert();
      expect(rowOf(db, "g_Ana")).toEqual(held);
      expect(anas(db)).toEqual(["g_Ana"]);
    });

    it("a guest the same before-image lists twice, whose id goes to the first of the two", async () => {
      const { db, list, revert } = await deleted();
      list((lines) => lines.filter((line) => line.includes("g_Ana")));
      await revert();
      expect(anas(db)).toHaveLength(2);
      expect(rowOf(db, "g_Ana")).toMatchObject({ familyId: "fam_Smith", sortOrder: 0 });
    });

    it("a guest who is still there, though the before-image lists them twice", async () => {
      const { db, list, revert } = await deleted();
      list((lines) => lines.filter((line) => line.includes("g_Ben")));
      db.insert(rsvps).values(reply("g_Ben")).run();
      await revert();
      expect(db.select({ guest: rsvps.guestId }).from(rsvps).all()).toEqual([{ guest: "g_Ben" }]);
      expect(db.select().from(guests).where(eq(guests.firstName, "Ben")).all()).toHaveLength(2);
      expect(rowOf(db, "g_Ana")).toMatchObject({ familyId: "fam_Smith" });
    });
  });

  for (const order of ["older", "younger"] as const) {
    it(`M6: a household deleted since comes back with its code, beside an ${order} one of its name`, async () => {
      const db = wedding({ Lee: ["g_Cy"] });
      const lost = () => seedHousehold(db, "fam_lost", "Smith", ["g_Ben"]);
      const other = () => seedHousehold(db, "fam_other", "Smith", ["g_Dan"]);
      for (const seed of order === "older" ? [other, lost] : [lost, other]) seed();
      db.insert(rsvps)
        .values([reply("g_Ben"), reply("g_Dan")])
        .run();
      const codes = () =>
        Object.fromEntries(homes(db).map((h) => [h.guest ?? `nobody in ${h.id}`, h.code]));
      const replied = () => db.select().from(rsvps).orderBy(asc(rsvps.id)).all();
      const before = { codes: codes(), rsvps: replied() };
      const { save, revert } = workspace(db);

      await save("chg_first", { externalIds: { g_Cy: "wj-3" } });
      await save("chg_move", { move: { g_Ben: "fam_Lee" } });
      await save(
        "chg_delete",
        settled(db, {}).filter((h) => h.id !== "fam_lost"),
      );
      expect(homes(db).map((h) => h.id)).not.toContain("fam_lost");

      await revert("chg_move");

      expect(codes()).toEqual(before.codes);
      expect(replied()).toEqual(before.rsvps);
      expect(householdOf(db, "g_Dan")).toBe("fam_other");
      const remade = householdOf(db, "g_Ben")!;

      await revert("chg_first");

      expect(codes()).toEqual(before.codes);
      expect(replied()).toEqual(before.rsvps);
      expect(householdOf(db, "g_Ben")).toBe(remade);
      expect(householdOf(db, "g_Dan")).toBe("fam_other");
    });
  }

  describe("M8: the ID a guest came with", () => {
    const ids = (db: TestDb) =>
      Object.fromEntries(
        db
          .select()
          .from(guests)
          .all()
          .map((g) => [g.id, g.externalId]),
      );
    const sheet = (db: TestDb, fidelity: "import" | "full" | "snapshot") =>
      run(db, stateExportService.guestsCsv(W, fidelity)).then((csv) => parseCsv(csv));

    it("is put back as it was, and is in no download", async () => {
      const db = wedding({
        Smith: [{ id: "g_Ana", externalId: "wj-1" }, { id: "g_Ben", externalId: "wj-2" }, "g_Cy"],
        Lee: ["g_Di"],
        Empty: [],
      });
      const before = ids(db);
      const { save, revert } = workspace(db);

      await save("chg_1", { externalIds: { g_Ana: "wj-9", g_Ben: null, g_Cy: "wj-3" } });
      expect(ids(db)).toEqual({ g_Ana: "wj-9", g_Ben: null, g_Cy: "wj-3", g_Di: null });
      const [header, ...rows] = await sheet(db, "snapshot");
      expect(header!.at(-1)).toBe("Guest External ID");
      expect(new Set(rows.map((r) => r.length))).toEqual(new Set([header!.length]));
      expect(rows.map((r) => r.at(-1)).toSorted()).toEqual(["", "", "", "wj-3", "wj-9"]);
      for (const fidelity of ["import", "full"] as const) {
        expect(JSON.stringify(await sheet(db, fidelity))).not.toMatch(/External ID|wj-/);
      }

      await revert("chg_1");
      expect(ids(db)).toEqual(before);
    });

    it("is cleared by a before-image from a wedding that had none, which has no column for it", async () => {
      const db = wedding({ Smith: ["g_Ana", "g_Ben"] });
      const { save, revert, r2 } = workspace(db);

      const { guestsKey } = await save("chg_1", {
        externalIds: { g_Ana: "wj-1", g_Ben: "wj-2" },
      });
      const [header] = parseCsv(r2._store.get(guestsKey)!);
      expect(header!.at(-1)).toBe("Guest Email Record");
      expect(ids(db)).toEqual({ g_Ana: "wj-1", g_Ben: "wj-2" });

      await revert("chg_1");
      expect(ids(db)).toEqual({ g_Ana: null, g_Ben: null });
    });
  });
});
