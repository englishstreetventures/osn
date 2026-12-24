import { describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, families, guestEvents, guests, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { DesiredFamily, ParsedEvent } from "../../src/schemas/import";
import type { DiffOptions } from "../../src/services/import";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { recordStatements } from "../test-helpers";
import { eventIdsOf, guestNamed, seedPlusOne } from "../test-helpers/plus-one";

const EDITOR: DiffOptions = { scope: "guests", removeManual: true, matchByName: false };
const EDITOR_EVENTS: DiffOptions = { scope: "events", removeManual: true, matchByName: false };
const NO_EVENT = "invited to no event";

const event = (name: string, id?: string): ParsedEvent => ({
  ...(id === undefined ? {} : { id }),
  name,
  startAt: "2026-11-22T18:00:00+11:00",
  endAt: "",
  timezone: "Australia/Sydney",
  location: null,
  address: null,
  dressCodeDescription: null,
  dressCodePalette: [],
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
});

type Seat = [firstName: string, eventNames: string[], id?: string];
const household = (familyName: string, seats: Seat[], id?: string): DesiredFamily => ({
  ...(id === undefined ? {} : { id }),
  familyName,
  guests: seats.map(([firstName, eventNames, guestId]) => ({
    ...(guestId === undefined ? {} : { id: guestId }),
    firstName,
    lastName: familyName,
    nickname: null,
    eventNames,
  })),
});

async function wedding(eventNames: string[], list: DesiredFamily[]) {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const run = <A, E>(eff: Effect.Effect<A, E, DbService>) =>
    Effect.runPromise(eff.pipe(Effect.provideService(DbService, db)));
  const first = await run(
    diffAgainstDb(
      eventNames.map((name) => event(name)),
      list,
      BOOTSTRAP_WEDDING_ID,
    ),
  );
  await run(applyImport("imp_seed", first, BOOTSTRAP_WEDDING_ID));
  const stored = (names = eventNames) =>
    names.map((name) =>
      event(name, db.select().from(events).where(eq(events.name, name)).get()!.id),
    );
  const lines = async (
    evs: ParsedEvent[],
    fams: DesiredFamily[],
    options: DiffOptions,
  ): Promise<string[]> =>
    (await run(diffAgainstDb(evs, fams, BOOTSTRAP_WEDDING_ID, options))).warnings.filter((w) =>
      w.includes(NO_EVENT),
    );
  return { db, run, stored, lines };
}

const BOTH = ["Mehndi", "Reception"];

describe("the preview's line on guests invited to no event", () => {
  it("counts the whole list in its order: a new guest, and one who already had none", async () => {
    const { lines, stored, db } = await wedding(BOTH, [
      household("Silva", [
        ["Ana", BOTH],
        ["Ben", []],
      ]),
    ]);
    const ana = guestNamed(db, "Ana");
    const ben = guestNamed(db, "Ben");
    const silva = (extra: Seat[]) =>
      household("Silva", [["Ana", BOTH, ana.id], ["Ben", [], ben.id], ...extra], ana.familyId);

    expect(await lines(stored(), [silva([])], EDITOR)).toEqual([
      "Once applied, 1 guest on the list is invited to no event, whether or not this change touched them: Ben Silva.",
    ]);
    expect(await lines(stored(), [silva([]), household("Ito", [["Kai", []]])], EDITOR)).toEqual([
      "Once applied, 2 guests on the list are invited to no event, whether or not this change touched them: Ben Silva and Kai Ito.",
    ]);
  });

  it("names a guest with no last name by the first alone", async () => {
    const { lines, stored } = await wedding(BOTH, []);
    const kai: DesiredFamily = {
      familyName: "Ito",
      guests: [{ firstName: "Kai", lastName: "", nickname: null, eventNames: [] }],
    };
    expect((await lines(stored(), [kai], EDITOR))[0]).toEndWith(": Kai.");
  });

  it("names five and counts the rest", async () => {
    const { lines, stored } = await wedding(BOTH, []);
    const seats = (n: number): Seat[] => Array.from({ length: n }, (_, i) => [`G${i + 1}`, []]);
    const [five] = await lines(stored(), [household("Lee", seats(5))], EDITOR);
    expect(five).toEndWith(": G1 Lee, G2 Lee, G3 Lee, G4 Lee and G5 Lee.");
    const [six] = await lines(stored(), [household("Lee", seats(6))], EDITOR);
    expect(six).toStartWith("Once applied, 6 guests");
    expect(six).toEndWith(": G1 Lee, G2 Lee, G3 Lee, G4 Lee, G5 Lee and 1 more.");
    const [many] = await lines(stored(), [household("Lee", seats(60))], EDITOR);
    expect(many).toEndWith("G5 Lee and 55 more.");
  });

  it("says nothing when everyone is invited to something", async () => {
    const { lines, stored } = await wedding(BOTH, []);
    expect(await lines(stored(), [household("Lee", [["Cy", ["Mehndi"]]])], EDITOR)).toEqual([]);
  });

  it("says nothing in a wedding with no events, before or after the change", async () => {
    const none = await wedding([], []);
    expect(await none.lines([], [household("Lee", [["Cy", []]])], EDITOR)).toEqual([]);

    const some = await wedding(BOTH, [household("Lee", [["Cy", BOTH]])]);
    expect(await some.lines([], [household("Lee", [["Cy", []]])], {})).toEqual([]);
    expect(await some.lines([], [], EDITOR_EVENTS)).toEqual([]);
  });

  it("counts a guest whose last event is unticked, and not one the change removes", async () => {
    const { lines, stored, db } = await wedding(BOTH, [
      household("Lee", [
        ["Cy", ["Mehndi"]],
        ["Di", []],
      ]),
    ]);
    const cy = guestNamed(db, "Cy");
    const [line] = await lines(
      stored(),
      [household("Lee", [["Cy", [], cy.id]], cy.familyId)],
      EDITOR,
    );
    expect(line).toStartWith("Once applied, 1 guest ");
    expect(line).toEndWith(": Cy Lee.");
  });

  it("leaves out plus-ones and the host-preview household", async () => {
    const { lines, stored, db } = await wedding(BOTH, [household("Lee", [["Cy", []]])]);
    const cy = guestNamed(db, "Cy");
    seedPlusOne(db, cy.id, { firstName: "Pat" });
    const now = Temporal.Now.instant();
    db.insert(families)
      .values({
        id: "fam_host",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "HOST-0001",
        familyName: "Preview",
        kind: "host",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guests)
      .values({
        id: "gst_host",
        familyId: "fam_host",
        firstName: "Host",
        lastName: "",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const list = [household("Lee", [["Cy", [], cy.id]], cy.familyId)];
    for (const [evs, options] of [
      [stored(), EDITOR],
      [stored(), {}],
      [stored(["Mehndi"]), EDITOR_EVENTS],
    ] satisfies [ParsedEvent[], DiffOptions][]) {
      const [line] = await lines(evs, list, options);
      expect(line).toStartWith("Once applied, 1 guest ");
      expect(line).toEndWith(": Cy Lee.");
    }
  });

  it("costs a guest-list change no read, and is the preview's alone", async () => {
    const { run, lines, stored, db } = await wedding(BOTH, []);
    const log = recordStatements(db);
    const evs = stored();
    const reads = async (eventNames: string[]) => {
      const from = log.length;
      const list = [household("Lee", [["Cy", eventNames]])];
      await run(diffAgainstDb(evs, list, BOOTSTRAP_WEDDING_ID, EDITOR));
      return log.length - from;
    };
    const invited = await reads(["Mehndi"]);
    expect(invited).toBeGreaterThan(0);
    expect(await reads([])).toBe(invited);
    const list = [household("Lee", [["Cy", []]])];
    expect(await lines(evs, list, { ...EDITOR, warnings: false })).toEqual([]);
  });
});

describe("a schedule change", () => {
  it("says who is left with nothing when it removes an event", async () => {
    const { lines, stored, db } = await wedding(BOTH, [
      household("Lee", [
        ["Cy", ["Mehndi"]],
        ["Di", BOTH],
        ["Ed", []],
      ]),
    ]);
    const now = Temporal.Now.instant();
    db.insert(weddings)
      .values({
        id: "wed_other",
        slug: "other",
        displayName: "Other",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(families)
      .values({
        id: "fam_other",
        weddingId: "wed_other",
        publicId: "OTHER-0001",
        familyName: "Other",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guests)
      .values({
        id: "gst_other",
        familyId: "fam_other",
        firstName: "Zed",
        lastName: "Other",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    expect(await lines(stored(["Reception"]), [], EDITOR_EVENTS)).toEqual([
      "Once applied, 2 guests on the list are invited to no event, whether or not this change touched them: Cy Lee and Ed Lee.",
    ]);
  });

  it("says who is left when it gives a wedding its first event", async () => {
    const { lines } = await wedding([], [household("Lee", [["Cy", []]])]);
    expect(await lines([event("Brunch")], [], EDITOR_EVENTS)).toEqual([
      "Once applied, 1 guest on the list is invited to no event, whether or not this change touched them: Cy Lee.",
    ]);
    expect(await lines([], [], EDITOR_EVENTS)).toEqual([]);
  });

  it("reads the list for the preview alone", async () => {
    const { run, stored, db } = await wedding(BOTH, [household("Lee", [["Cy", []]])]);
    const log = recordStatements(db);
    const evs = stored(["Mehndi"]);
    const readsTheList = async (options: DiffOptions) => {
      const from = log.length;
      const plan = await run(diffAgainstDb(evs, [], BOOTSTRAP_WEDDING_ID, options));
      const asked = log.slice(from).some((statement) => /not exists/i.test(statement.sql));
      return [asked, plan.warnings.some((w) => w.includes(NO_EVENT))];
    };
    expect(await readsTheList(EDITOR_EVENTS)).toEqual([true, true]);
    expect(await readsTheList({ ...EDITOR_EVENTS, warnings: false })).toEqual([false, false]);
  });

  it("says nothing when it removes none", async () => {
    const { lines, stored } = await wedding(BOTH, [household("Lee", [["Ed", []]])]);
    expect(await lines([...stored(), event("Brunch")], [], EDITOR_EVENTS)).toEqual([]);
  });
});

describe("an import that keeps hand-added guests", () => {
  async function kept() {
    const made = await wedding(BOTH, [
      household("Lee", [["Cy", BOTH]]),
      household("Ito", [
        ["Kai", BOTH],
        ["Lou", []],
      ]),
    ]);
    const kai = guestNamed(made.db, "Kai");
    const patId = seedPlusOne(made.db, kai.id, { firstName: "Pat" });
    made.db.update(families).set({ source: "manual" }).where(eq(families.id, kai.familyId)).run();
    made.db.update(guests).set({ source: "manual" }).where(eq(guests.familyId, kai.familyId)).run();
    return { ...made, kai, patId, sheet: [household("Lee", [["Cy", BOTH]])] };
  }

  it("leaves their invitations, and their plus-one's, as they were", async () => {
    const { db, run, stored, kai, patId, sheet } = await kept();
    const plan = await run(diffAgainstDb(stored(), sheet, BOOTSTRAP_WEDDING_ID));
    expect(plan.eventLinkRemoves).toEqual([]);
    expect(plan.eventLinkCreates).toEqual([]);
    const before = eventIdsOf(db, kai.id);
    expect(before).toHaveLength(2);
    await run(applyImport("imp_again", plan, BOOTSTRAP_WEDDING_ID));
    expect(eventIdsOf(db, kai.id)).toEqual(before);
    expect(eventIdsOf(db, patId)).toEqual(before);
  });

  it("counts the kept guest with no event, after the sheet's own", async () => {
    const { lines, stored, sheet } = await kept();
    const [line] = await lines(stored(), [...sheet, household("Ng", [["Mia", []]])], {});
    expect(line).toEndWith(": Mia Ng and Lou Ito.");
  });

  it("counts a kept guest whose one event the sheet drops", async () => {
    const { db, run, lines, stored, kai, patId } = await kept();
    const reception = db.select().from(events).where(eq(events.name, "Reception")).get()!.id;
    db.delete(guestEvents).where(eq(guestEvents.eventId, reception)).run();
    const sheetOnly = [household("Lee", [["Cy", ["Reception"]]])];
    const [line] = await lines(stored(["Reception"]), sheetOnly, {});
    expect(line).toEndWith(": Kai Ito and Lou Ito.");
    const plan = await run(diffAgainstDb(stored(["Reception"]), sheetOnly, BOOTSTRAP_WEDDING_ID));
    expect(plan.eventLinkCreates.map((l) => l.guestId)).not.toContain(kai.id);
    expect(plan.eventLinkCreates.map((l) => l.guestId)).not.toContain(patId);
  });
});
