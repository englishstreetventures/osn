import { describe, it, expect } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, families, guests } from "@cire/db";
import { eq } from "drizzle-orm";
import { Effect, Layer, Schema } from "effect";

import { DbService } from "../../src/db";
import type { Db } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { DesiredState } from "../../src/schemas/import";
import type { ParsedEvent, ParsedFamily } from "../../src/schemas/import";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { parseEventsCsv, parseGuestsCsv } from "../../src/services/spreadsheet";
import { stateExportService } from "../../src/services/state-export";

const EVENTS_CSV = [
  "Event Name,Start,End,Timezone,Location,Address,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL",
  "Mehndi,2026-11-22T18:00:00+11:00,2026-11-22T23:00:00+11:00,Australia/Sydney,,,,,,",
  "Reception,2026-11-28T18:00:00+11:00,2026-11-28T23:00:00+11:00,Australia/Sydney,,,,,,",
].join("\n");

const GUESTS_CSV = [
  "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi,Reception",
  "1,Testfamily,Ada,Testfamily,yes,yes",
  "1,Testfamily,Bo,Testfamily,no,yes",
  "2,Sampleton,Cleo,Sampleton,yes,no",
].join("\n");

async function seededWedding(): Promise<TestDb> {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const layer = Layer.succeed(DbService, db);
  await Effect.runPromise(
    Effect.gen(function* () {
      const ev = yield* parseEventsCsv(EVENTS_CSV);
      const fam = yield* parseGuestsCsv(GUESTS_CSV, ev);
      const plan = yield* diffAgainstDb(ev, fam as ParsedFamily[], BOOTSTRAP_WEDDING_ID);
      yield* applyImport("import-seed", plan, BOOTSTRAP_WEDDING_ID);
    }).pipe(Effect.provide(layer)),
  );
  return db;
}

async function fullFidelityRoundTrip(db: Db): Promise<{ ev: ParsedEvent[]; fam: ParsedFamily[] }> {
  const layer = Layer.succeed(DbService, db);
  return Effect.runPromise(
    Effect.gen(function* () {
      const eventsCsv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "full");
      const guestsCsv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, "full");
      const ev = yield* parseEventsCsv(eventsCsv);
      const fam = yield* parseGuestsCsv(guestsCsv, ev);
      return { ev, fam: fam as ParsedFamily[] };
    }).pipe(Effect.provide(layer)),
  );
}

describe("ID-aware diff — rename by id ⇒ update, not remove+create", () => {
  it("renames an EVENT by id (keeps the row + all its invitations)", async () => {
    const db = await seededWedding();
    const layer = Layer.succeed(DbService, db);
    const { ev, fam } = await fullFidelityRoundTrip(db);

    const mehndi = ev.find((e) => e.name === "Mehndi")!;
    expect(mehndi.id).toBeDefined();
    const renamedEvents = ev.map((e) => (e.id === mehndi.id ? { ...e, name: "Mehndi Night" } : e));
    const renamedFams = fam.map((f) => ({
      ...f,
      guests: f.guests.map((g) => ({
        ...g,
        eventNames: g.eventNames.map((n) => (n === "Mehndi" ? "Mehndi Night" : n)),
      })),
    }));

    const plan = await Effect.runPromise(
      diffAgainstDb(renamedEvents, renamedFams, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );

    expect(plan.eventRemoves).toHaveLength(0);
    expect(plan.eventCreates).toHaveLength(0);
    const upd = plan.eventUpdates.find((u) => u.id === mehndi.id)!;
    expect(upd.event.name).toBe("Mehndi Night");
    expect(plan.eventLinkCreates).toHaveLength(0);
    expect(plan.eventLinkRemoves).toHaveLength(0);
  });

  it("renames a HOUSEHOLD by id (preserves the family row + claim code)", async () => {
    const db = await seededWedding();
    const layer = Layer.succeed(DbService, db);
    const { ev, fam } = await fullFidelityRoundTrip(db);

    const testfam = fam.find((f) => f.familyName === "Testfamily")!;
    expect(testfam.id).toBeDefined();
    expect(testfam.publicId).toBeDefined();
    const renamed = fam.map((f) =>
      f.id === testfam.id ? { ...f, familyName: "Testfamily-Jones" } : f,
    );

    const plan = await Effect.runPromise(
      diffAgainstDb(ev, renamed, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );
    expect(plan.familyRemoves).toHaveLength(0);
    expect(plan.familyCreates).toHaveLength(0);
    expect(plan.guestRemoves).toHaveLength(0);
    expect(plan.guestCreates).toHaveLength(0);
    expect(plan.familyUpdates).toEqual([{ id: testfam.id!, familyName: "Testfamily-Jones" }]);

    await Effect.runPromise(
      applyImport("fam-rename", plan, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );
    const row = db.select().from(families).where(eq(families.id, testfam.id!)).all()[0]!;
    expect(row.familyName).toBe("Testfamily-Jones");
    expect(row.publicId).toBe(testfam.publicId!);
  });

  it("renames a HOUSEHOLD through the EDITOR front door (id-authoritative, no name fallback)", async () => {
    const db = await seededWedding();
    const layer = Layer.succeed(DbService, db);
    const { ev, fam } = await fullFidelityRoundTrip(db);

    const testfam = fam.find((f) => f.familyName === "Testfamily")!;
    const renamed = fam.map((f) =>
      f.id === testfam.id ? { ...f, familyName: "The Test-Family Household" } : f,
    );

    const plan = await Effect.runPromise(
      diffAgainstDb(ev, renamed, BOOTSTRAP_WEDDING_ID, {
        removeManual: true,
        matchByName: false,
      }).pipe(Effect.provide(layer)),
    );
    expect(plan.familyUpdates).toEqual([
      { id: testfam.id!, familyName: "The Test-Family Household" },
    ]);
    expect(plan.familyCreates).toHaveLength(0);
    expect(plan.familyRemoves).toHaveLength(0);

    await Effect.runPromise(
      applyImport("editor-fam-rename", plan, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );
    const row = db.select().from(families).where(eq(families.id, testfam.id!)).all()[0]!;
    expect(row.familyName).toBe("The Test-Family Household");
  });

  it("renames a GUEST first name by id ⇒ update (not remove+create)", async () => {
    const db = await seededWedding();
    const layer = Layer.succeed(DbService, db);
    const { ev, fam } = await fullFidelityRoundTrip(db);

    const renamed = fam.map((f) => ({
      ...f,
      guests: f.guests.map((g) => (g.firstName === "Ada" ? { ...g, firstName: "Adaeze" } : g)),
    }));

    const plan = await Effect.runPromise(
      diffAgainstDb(ev, renamed, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );
    expect(plan.guestCreates).toHaveLength(0);
    expect(plan.guestRemoves).toHaveLength(0);
    const upd = plan.guestUpdates.find((u) => u.firstName === "Adaeze")!;
    expect(upd).toBeDefined();
    await Effect.runPromise(
      applyImport("rename", plan, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );
    const row = db.select().from(guests).where(eq(guests.id, upd.id)).all()[0]!;
    expect(row.firstName).toBe("Adaeze");
  });

  it("an unknown id falls back to name matching, then create", async () => {
    const db = await seededWedding();
    const layer = Layer.succeed(DbService, db);
    const { ev, fam } = await fullFidelityRoundTrip(db);

    const withBogus: ParsedEvent[] = [
      ...ev,
      {
        id: "evt_does_not_exist",
        name: "Sangeet",
        startAt: "2026-11-20T18:00:00+11:00",
        endAt: "",
        timezone: "Australia/Sydney",
        address: null,
        dressCodeDescription: null,
        dressCodePalette: [],
        pinterestUrl: null,
        mapsUrl: null,
        sortOrder: ev.length,
      },
    ];
    const plan = await Effect.runPromise(
      diffAgainstDb(withBogus, fam, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );
    expect(plan.eventCreates.map((c) => c.event.name)).toContain("Sangeet");
    expect(plan.eventRemoves).toHaveLength(0);
  });
});

describe("no-id path is byte-identical to name-matched today", () => {
  it("an id-less first-name change stays remove+create (unchanged behaviour)", async () => {
    const db = await seededWedding();
    const layer = Layer.succeed(DbService, db);
    const { ev, fam } = await Effect.runPromise(
      Effect.gen(function* () {
        const eventsCsv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "import");
        const guestsCsv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, "import");
        const e = yield* parseEventsCsv(eventsCsv);
        const f = yield* parseGuestsCsv(guestsCsv, e);
        return { ev: e, fam: f as ParsedFamily[] };
      }).pipe(Effect.provide(layer)),
    );
    expect(ev.every((e) => e.id === undefined)).toBe(true);
    expect(fam.every((f) => f.id === undefined && f.guests.every((g) => g.id === undefined))).toBe(
      true,
    );

    const renamed = fam.map((f) => ({
      ...f,
      guests: f.guests.map((g) => (g.firstName === "Ada" ? { ...g, firstName: "Adaeze" } : g)),
    }));
    const plan = await Effect.runPromise(
      diffAgainstDb(ev, renamed, BOOTSTRAP_WEDDING_ID).pipe(Effect.provide(layer)),
    );
    expect(plan.guestRemoves.some((r) => r.firstName === "Ada")).toBe(true);
    expect(plan.guestCreates.some((c) => c.firstName === "Adaeze")).toBe(true);
    expect(plan.guestUpdates.every((u) => u.firstName === undefined)).toBe(true);
  });
});

describe("DesiredState schema — canonical desired state both front doors reconcile to", () => {
  it("decodes the parser's full-fidelity output (ids + per-household code present)", async () => {
    const db = await seededWedding();
    const { ev, fam } = await fullFidelityRoundTrip(db);
    const decoded = Schema.decodeUnknownSync(DesiredState)({ events: ev, families: fam });
    expect(decoded.events.length).toBeGreaterThan(0);
    expect(decoded.families.length).toBeGreaterThan(0);
    for (const f of decoded.families) {
      expect(f.id).toBeDefined();
      expect(f.publicId).toBeDefined();
    }
    for (const e of decoded.events) expect(e.id).toBeDefined();
  });

  it("decodes an id-less DesiredState (editor-created / standard import)", () => {
    const decoded = Schema.decodeUnknownSync(DesiredState)({
      events: [
        {
          name: "Mehndi",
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
        },
      ],
      families: [
        {
          familyName: "Testfamily",
          guests: [{ firstName: "Ada", lastName: "Testfamily", nickname: null, eventNames: [] }],
        },
      ],
    });
    expect(decoded.events[0]!.id).toBeUndefined();
    expect(decoded.families[0]!.id).toBeUndefined();
    expect(decoded.families[0]!.publicId).toBeUndefined();
  });
});
