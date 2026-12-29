import { describe, it, expect } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, families, guestEvents, guests, rsvps } from "@cire/db";
import { events as eventsSeed } from "@cire/db/seed";
import { serialisePresets, type DietaryPreset } from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { and, eq, inArray } from "drizzle-orm";
import { Cause, Effect, Exit } from "effect";

import type { Db } from "../../src/db";
import { DbService, dbQuery } from "../../src/db";
import { withD1Session } from "../../src/db/d1-session";
import { EffectDbService, effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedDb } from "../../src/db/setup";
import { rsvpExportService, toCsv, sanitiseCsvCell } from "../../src/services/rsvp-export";
import type { RsvpView } from "../../src/services/rsvp-export";
import { failingReadOf, loggingBinding, runWithFailingRead } from "../test-helpers/d1-bindings";
import { allowPlusOne, guestNamed, seedPlusOne } from "../test-helpers/plus-one";
import { insertWedding } from "../test-helpers/wedding";

const withDb =
  <A>(effect: Effect.Effect<A, unknown, DbService | EffectDbService>) =>
  () => {
    const testDb = createDb(":memory:");
    seedDb(testDb);
    const effectDb = effectDbFor(localD1Binding(testDb.$client), "fetch");
    return Effect.runPromise(
      effect.pipe(
        Effect.provideService(DbService, testDb),
        Effect.provideService(EffectDbService, effectDb),
      ),
    );
  };

function eventName(data: { events: { id: string; name: string }[] }, eventId: string): string {
  return data.events.find((e) => e.id === eventId)!.name;
}

function rsvp(
  db: Db,
  guestId: string,
  eventId: string,
  status: "attending" | "declined" | "maybe",
  dietary = "",
  consentSource: "guest" | "organiser_attested" = "guest",
  presets: readonly DietaryPreset[] = [],
) {
  db.insert(rsvps)
    .values({
      id: crypto.randomUUID(),
      guestId,
      eventId,
      status,
      dietary,
      dietaryPresets: serialisePresets(presets),
      consentSource,
      createdAt: Temporal.Now.instant(),
    })
    .run();
}

function guestByName(db: Db, firstName: string): Effect.Effect<{ id: string }> {
  return Effect.gen(function* () {
    const rows = yield* Effect.promise(() =>
      Promise.resolve(
        db.select({ id: guests.id }).from(guests).where(eq(guests.firstName, firstName)).all(),
      ),
    );
    const row = rows[0];
    if (!row) throw new Error(`no guest named ${firstName}`);
    return row;
  });
}

function eventBySlug(db: Db, slug: string): Effect.Effect<{ id: string }> {
  return Effect.gen(function* () {
    const rows = yield* Effect.promise(() =>
      Promise.resolve(db.select({ id: events.id }).from(events).where(eq(events.slug, slug)).all()),
    );
    const row = rows[0];
    if (!row) throw new Error(`no event ${slug}`);
    return row;
  });
}

describe("rsvpExportService.build", () => {
  it(
    "excludes host-kind families",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        db.insert(families)
          .values({
            id: "fam_host",
            weddingId: BOOTSTRAP_WEDDING_ID,
            publicId: "HOST-AAAA",
            familyName: "Wedding Host",
            kind: "host",
            createdAt: now,
            updatedAt: now,
          })
          .run();
        db.insert(guests)
          .values({
            id: "gst_host",
            familyId: "fam_host",
            firstName: "Hosty",
            lastName: "McHost",
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          })
          .run();

        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        expect(data.rows).toHaveLength(6);
        expect(data.rows.find((r) => r.firstName === "Hosty")).toBeUndefined();
        expect(data.rows.find((r) => r.familyCode.startsWith("HOST-"))).toBeUndefined();
      }),
    ),
  );

  it(
    "orders rows alphabetically by family code",
    withDb(
      Effect.gen(function* () {
        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const codes = data.rows.map((r) => r.familyCode);
        expect(codes).toEqual([...codes].toSorted());
      }),
    ),
  );

  it(
    "orders event columns by start time",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const eventRows = yield* Effect.promise(() =>
          Promise.resolve(db.select({ id: events.id, startAt: events.startAt }).from(events).all()),
        );
        const startById = new Map(eventRows.map((e) => [e.id, e.startAt]));
        const starts = data.events.map(
          (e) => Temporal.Instant.from(startById.get(e.id) ?? "").epochMilliseconds,
        );
        for (let i = 1; i < starts.length; i += 1) {
          expect(starts[i]! >= starts[i - 1]!).toBe(true);
        }
      }),
    ),
  );

  it(
    "distinguishes attending / not-attending / maybe / no-response / not-invited cells",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        const hindu = yield* eventBySlug(db, "hindu");
        const reception = yield* eventBySlug(db, "reception");

        rsvp(db, ada.id, catholic.id, "attending", "Nut allergy");
        rsvp(db, ada.id, hindu.id, "declined");

        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const adaRow = data.rows.find((r) => r.firstName === "Ada")!;
        expect(adaRow).toBeDefined();

        const cellFor = (eventId: string) =>
          adaRow.cells[data.events.findIndex((e) => e.id === eventId)];

        expect(cellFor(catholic.id)).toBe("attending");
        expect(cellFor(hindu.id)).toBe("not_attending");
        expect(cellFor(reception.id)).toBe("no_response");
        const kitchenTea = yield* eventBySlug(db, "kitchen-tea");
        expect(cellFor(kitchenTea.id)).toBe("not_invited");
      }),
    ),
  );

  it(
    "maps the schema 'maybe' status to a distinct maybe cell",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const reception = yield* eventBySlug(db, "reception");
        rsvp(db, ada.id, reception.id, "maybe");
        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const adaRow = data.rows.find((r) => r.firstName === "Ada")!;
        const cell = adaRow.cells[data.events.findIndex((e) => e.id === reception.id)];
        expect(cell).toBe("maybe");
      }),
    ),
  );

  it(
    "keeps a DIFFERENT dietary note per event instead of picking one",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        const reception = yield* eventBySlug(db, "reception");
        rsvp(db, ada.id, catholic.id, "attending", "Fish only");
        rsvp(db, ada.id, reception.id, "attending", "Vegetarian");

        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const adaRow = data.rows.find((r) => r.firstName === "Ada")!;
        const at = (eventId: string) =>
          adaRow.dietary[data.events.findIndex((e) => e.id === eventId)];
        expect(at(catholic.id)).toBe("Fish only");
        expect(at(reception.id)).toBe("Vegetarian");

        const csv = toCsv(data);
        const [header, ...lines] = csv.split("\r\n");
        const cols = header!.split(",");
        const row = lines.find((l) => l.includes("Ada"))!.split(",");
        expect(row[cols.indexOf(`${eventName(data, catholic.id)} Dietary`)]).toBe("Fish only");
        expect(row[cols.indexOf(`${eventName(data, reception.id)} Dietary`)]).toBe("Vegetarian");
      }),
    ),
  );

  it(
    "blanks the dietary cell for an event the guest declined, keeping the stored answer",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        rsvp(db, ada.id, catholic.id, "declined", "Fish only");

        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const adaRow = data.rows.find((r) => r.firstName === "Ada")!;
        const idx = data.events.findIndex((e) => e.id === catholic.id);
        expect(adaRow.cells[idx]).toBe("not_attending");
        expect(adaRow.dietary[idx]).toBe("");
      }),
    ),
  );

  it(
    "blanks the dietary cell for an event the guest is no longer invited to",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        rsvp(db, ada.id, catholic.id, "attending", "Fish only");
        db.delete(guestEvents)
          .where(and(eq(guestEvents.guestId, ada.id), eq(guestEvents.eventId, catholic.id)))
          .run();

        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const adaRow = data.rows.find((r) => r.firstName === "Ada")!;
        const idx = data.events.findIndex((e) => e.id === catholic.id);
        expect(adaRow.cells[idx]).toBe("not_invited");
        expect(adaRow.dietary[idx]).toBe("");
      }),
    ),
  );

  it(
    "leaves a guest with no invites entirely blank (all not-invited)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        db.insert(families)
          .values({
            id: "fam_lonely",
            weddingId: BOOTSTRAP_WEDDING_ID,
            publicId: "AAAA-LONELY-0000",
            familyName: "Lonely",
            createdAt: now,
            updatedAt: now,
          })
          .run();
        db.insert(guests)
          .values({
            id: "gst_lonely",
            familyId: "fam_lonely",
            firstName: "Lonely",
            lastName: "Guest",
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          })
          .run();

        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const lonely = data.rows.find((r) => r.firstName === "Lonely")!;
        expect(lonely).toBeDefined();
        expect(lonely.cells.every((c) => c === "not_invited")).toBe(true);
      }),
    ),
  );

  it(
    "is scoped to the wedding — another wedding's guests do not leak in",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        insertWedding(db, {
          id: "wed_other_scope",
          slug: "other-scope",
          displayName: "Other Scope",
          createdAt: now,
          updatedAt: now,
          owners: ["usr_other"],
        });
        db.insert(families)
          .values({
            id: "fam_x",
            weddingId: "wed_other_scope",
            publicId: "OTHER-XXXX",
            familyName: "Outsider",
            createdAt: now,
            updatedAt: now,
          })
          .run();
        db.insert(guests)
          .values({
            id: "gst_x",
            familyId: "fam_x",
            firstName: "Outsider",
            lastName: "Person",
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          })
          .run();

        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        expect(data.rows).toHaveLength(6);
        expect(data.rows.find((r) => r.firstName === "Outsider")).toBeUndefined();
      }),
    ),
  );
});

describe("rsvp-export CSV serialisation", () => {
  it(
    "emits the fixed columns + a status/dietary PAIR per event + Recorded By + Plus-one Of",
    withDb(
      Effect.gen(function* () {
        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const csv = toCsv(data);
        const header = csv.split("\r\n")[0]!.split(",");
        expect(header.slice(0, 4)).toEqual([
          "Family Code",
          "Family Name",
          "Guest First Name",
          "Guest Last Name",
        ]);
        expect(header.slice(-2)).toEqual(["Recorded By", "Plus-one Of"]);
        expect(header).not.toContain("Dietary Requirements");
        expect(header.slice(4, -2)).toEqual(
          data.events.flatMap((e) => [e.name, `${e.name} Dietary`]),
        );
        expect(header.length).toBe(4 + data.events.length * 2 + 2);
        expect(csv).not.toContain('"');
        for (const line of csv.split("\r\n").slice(1)) {
          expect(line.split(",").length).toBe(header.length);
        }
      }),
    ),
  );

  it(
    "labels an organiser-attested reply 'Organiser' in the Recorded By column",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        rsvp(db, ada.id, catholic.id, "attending", "", "organiser_attested");
        const bo = yield* guestByName(db, "Bo");
        const reception = yield* eventBySlug(db, "reception");
        rsvp(db, bo.id, reception.id, "attending", "", "guest");
        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const adaRow = data.rows.find((r) => r.firstName === "Ada");
        const boRow = data.rows.find((r) => r.firstName === "Bo");
        expect(adaRow?.recordedBy).toBe("organiser");
        expect(boRow?.recordedBy).toBe("guest");
        const noReply = data.rows.find((r) => r.recordedBy === "");
        expect(noReply).toBeDefined();
        const csv = toCsv(data);
        expect(csv).toContain("Organiser");
      }),
    ),
  );

  it(
    "renders cell labels in CSV (Attending / Not attending / No response / blank)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        const hindu = yield* eventBySlug(db, "hindu");
        rsvp(db, ada.id, catholic.id, "attending");
        rsvp(db, ada.id, hindu.id, "declined");
        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const csv = toCsv(data);
        expect(csv).toContain("Attending");
        expect(csv).toContain("Not attending");
        expect(csv).toContain("No response");
      }),
    ),
  );

  it(
    "writes presets into the caterer's dietary cell, with the free text after them",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        const hindu = yield* eventBySlug(db, "hindu");
        const reception = yield* eventBySlug(db, "reception");
        rsvp(db, ada.id, catholic.id, "attending", "", "guest", ["vegetarian", "nuts"]);
        rsvp(db, ada.id, hindu.id, "attending", "No onion", "guest", ["other"]);
        rsvp(db, ada.id, reception.id, "attending", "Coeliac");

        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const adaRow = data.rows.find((r) => r.firstName === "Ada")!;
        const dietaryFor = (eventId: string) =>
          adaRow.dietary[data.events.findIndex((e) => e.id === eventId)];

        expect(dietaryFor(catholic.id)).toBe("Vegetarian; Nuts");
        expect(dietaryFor(hindu.id)).toBe("Other; No onion");
        expect(dietaryFor(reception.id)).toBe("Coeliac");

        const csv = toCsv(data);
        expect(csv).toContain("Vegetarian; Nuts");
      }),
    ),
  );

  it("sanitises formula-injection cells with a leading quote", () => {
    expect(sanitiseCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(sanitiseCsvCell("+1")).toBe("'+1");
    expect(sanitiseCsvCell("-1")).toBe("'-1");
    expect(sanitiseCsvCell("@cmd")).toBe("'@cmd");
    expect(sanitiseCsvCell("  =EVIL()")).toBe("  '=EVIL()");
    expect(sanitiseCsvCell("Ada")).toBe("Ada");
    expect(sanitiseCsvCell("")).toBe("");
  });

  it(
    "quotes fields containing commas (RFC 4180) after sanitisation",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        rsvp(db, ada.id, catholic.id, "attending", "Vegetarian, no nuts");
        const data = yield* rsvpExportService.build(BOOTSTRAP_WEDDING_ID);
        const csv = toCsv(data);
        expect(csv).toContain('"Vegetarian, no nuts"');
      }),
    ),
  );
});

describe("rsvpExportService.buildView (in-dashboard read-only view)", () => {
  it(
    "lists every wedding event, even ones with no responses (empty + zeroed)",
    withDb(
      Effect.gen(function* () {
        const view = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
        expect(view.events.length).toBeGreaterThan(0);
        for (const e of view.events) {
          expect(e.guests).toHaveLength(0);
          expect(e.attending).toBe(0);
          expect(e.responded).toBe(0);
        }
      }),
    ),
  );

  it(
    "groups responded guests under their event with correct counts + dietary",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const bo = yield* guestByName(db, "Bo");
        const catholic = yield* eventBySlug(db, "catholic");
        rsvp(db, ada.id, catholic.id, "attending", "Gluten free");
        rsvp(db, bo.id, catholic.id, "declined");

        const view = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
        const event = view.events.find((e) => e.id === catholic.id)!;
        expect(event.attending).toBe(1);
        expect(event.declined).toBe(1);
        expect(event.maybe).toBe(0);
        expect(event.responded).toBe(2);
        expect(event.guests).toHaveLength(2);

        const adaRow = event.guests.find((g) => g.guestId === ada.id)!;
        expect(adaRow.status).toBe("attending");
        expect(adaRow.dietary).toBe("Gluten free");
        const boRow = event.guests.find((g) => g.guestId === bo.id)!;
        expect(boRow.status).toBe("declined");
      }),
    ),
  );

  it(
    "parses the presets column back into the dashboard view's guest rows",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        rsvp(db, ada.id, catholic.id, "attending", "No onion", "guest", ["nuts", "vegetarian"]);

        const view = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
        const event = view.events.find((e) => e.id === catholic.id)!;
        const adaRow = event.guests.find((g) => g.guestId === ada.id)!;
        expect(adaRow.dietaryPresets).toEqual(["vegetarian", "nuts"]);
        expect(adaRow.dietary).toBe("No onion");
      }),
    ),
  );

  it(
    "carries who sent each reply, and whether through a linked account",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const bo = yield* guestByName(db, "Bo");
        const catholic = yield* eventBySlug(db, "catholic");
        const [adaRow] = yield* Effect.promise(() =>
          Promise.resolve(
            db
              .select({ familyId: guests.familyId })
              .from(guests)
              .where(eq(guests.id, ada.id))
              .all(),
          ),
        );
        if (!adaRow) throw new Error("missing guest");
        const [boRow] = yield* Effect.promise(() =>
          Promise.resolve(
            db.select({ familyId: guests.familyId }).from(guests).where(eq(guests.id, bo.id)).all(),
          ),
        );
        if (!boRow) throw new Error("missing guest");
        expect(boRow.familyId).not.toBe(adaRow.familyId);
        const cyId = crypto.randomUUID();
        db.insert(guests)
          .values({
            id: cyId,
            familyId: adaRow.familyId,
            firstName: "Cy",
            lastName: "Testfamily",
            sortOrder: 99,
            createdAt: Temporal.Now.instant(),
            updatedAt: Temporal.Now.instant(),
          })
          .run();
        rsvp(db, ada.id, catholic.id, "attending");
        rsvp(db, bo.id, catholic.id, "attending");
        db.update(rsvps)
          .set({ submittedByGuestId: cyId, submittedViaLink: true })
          .where(and(eq(rsvps.guestId, ada.id), eq(rsvps.eventId, catholic.id)))
          .run();
        db.update(rsvps)
          .set({ submittedByGuestId: ada.id, submittedViaLink: false })
          .where(and(eq(rsvps.guestId, bo.id), eq(rsvps.eventId, catholic.id)))
          .run();

        const view = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
        const event = view.events.find((e) => e.id === catholic.id)!;
        expect(event.guests.find((g) => g.guestId === ada.id)!.submittedBy).toEqual({
          guestId: cyId,
          firstName: "Cy",
          viaLink: true,
        });
        expect(event.guests.find((g) => g.guestId === bo.id)!.submittedBy).toBeNull();
      }),
    ),
  );

  it(
    "computes noResponse = invited − responded (never negative)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        rsvp(db, ada.id, catholic.id, "attending");
        const view = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
        const event = view.events.find((e) => e.id === catholic.id)!;
        expect(event.invited).toBeGreaterThanOrEqual(event.responded);
        expect(event.noResponse).toBe(event.invited - event.responded);
        expect(event.noResponse).toBeGreaterThanOrEqual(0);
      }),
    ),
  );

  it(
    "lists invited-but-unresponded guests, dropping them once they reply",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");

        let view = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
        let event = view.events.find((e) => e.id === catholic.id)!;
        expect(event.unresponded.some((g) => g.guestId === ada.id)).toBe(true);
        expect(event.guests.some((g) => g.guestId === ada.id)).toBe(false);

        rsvp(db, ada.id, catholic.id, "attending");
        view = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
        event = view.events.find((e) => e.id === catholic.id)!;
        expect(event.unresponded.some((g) => g.guestId === ada.id)).toBe(false);
        expect(event.guests.some((g) => g.guestId === ada.id)).toBe(true);
      }),
    ),
  );

  it(
    "says when a host wrote a reply last, without the host's profile id",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        const hindu = yield* eventBySlug(db, "hindu");
        rsvp(db, ada.id, catholic.id, "attending", "No nuts");
        rsvp(db, ada.id, hindu.id, "attending");
        db.update(rsvps)
          .set({ status: "declined", recordedByOsnProfileId: "usr_cohost" })
          .where(eq(rsvps.eventId, catholic.id))
          .run();
        const view = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
        const rowFor = (eventId: string) =>
          view.events.find((e) => e.id === eventId)!.guests.find((g) => g.guestId === ada.id)!;
        expect(rowFor(catholic.id)).toMatchObject({
          consentSource: "guest",
          statusRecordedByHost: true,
        });
        expect(rowFor(hindu.id).statusRecordedByHost).toBe(false);
        db.update(rsvps)
          .set({ hostAttestedVersion: "organiser-1", hostAttestedByOsnProfileId: "usr_attester" })
          .where(eq(rsvps.eventId, hindu.id))
          .run();
        const attested = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
        expect(
          attested.events
            .flatMap((e) => e.guests)
            .filter((g) => g.guestId === ada.id)
            .map((g) => g.consentSource)
            .toSorted(),
        ).toEqual(["guest", "organiser_attested"]);
        expect(JSON.stringify([view, attested])).not.toMatch(/usr_cohost|usr_attester/);
      }),
    ),
  );

  it(
    "leaves a declined reply's dietary needs out of the view, and shows a yes's and a maybe's",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const ada = yield* guestByName(db, "Ada");
        const catholic = yield* eventBySlug(db, "catholic");
        rsvp(db, ada.id, catholic.id, "declined", "No nuts", "guest", ["nuts"]);
        for (const [status, dietary, dietaryPresets] of [
          ["declined", "", []],
          ["attending", "No nuts", ["nuts"]],
          ["maybe", "No nuts", ["nuts"]],
        ] as const) {
          db.update(rsvps).set({ status }).run();
          const view = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
          expect(view.events.flatMap((e) => e.guests)).toEqual([
            expect.objectContaining({ status, dietary, dietaryPresets: [...dietaryPresets] }),
          ]);
        }
      }),
    ),
  );

  it(
    "excludes a host-preview family's RSVPs from the view",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        const catholic = yield* eventBySlug(db, "catholic");
        db.insert(families)
          .values({
            id: "fam_host_view",
            weddingId: BOOTSTRAP_WEDDING_ID,
            publicId: "HOST-VIEWAAAAAAAAAAAAAAAAAAAAAAAA",
            familyName: "Wedding Host",
            kind: "host",
            createdAt: now,
            updatedAt: now,
          })
          .run();
        db.insert(guests)
          .values({
            id: "gst_host_view",
            familyId: "fam_host_view",
            firstName: "Hosty",
            lastName: "Preview",
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        rsvp(db, "gst_host_view", catholic.id, "attending");

        const view = yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID);
        const event = view.events.find((e) => e.id === catholic.id)!;
        expect(event.guests.find((g) => g.guestId === "gst_host_view")).toBeUndefined();
        expect(event.attending).toBe(0);
      }),
    ),
  );
});

describe("rsvpExportService.buildView — plus-ones in the tallies", () => {
  const setUp = () => {
    const db = createDb(":memory:");
    seedDb(db);
    const run = <A, E>(eff: Effect.Effect<A, E, DbService | EffectDbService>) =>
      Effect.runPromise(
        eff.pipe(
          Effect.provideService(DbService, db),
          Effect.provideService(EffectDbService, effectDbFor(localD1Binding(db.$client), "fetch")),
        ),
      );
    const hindu = (view: RsvpView) => view.events.find((e) => e.id === HINDU)!;
    return { db, run, hindu };
  };
  const HINDU = eventsSeed.hindu.id;

  const replyAs = (db: Db, guestId: string, status: "attending" | "declined") =>
    db
      .insert(rsvps)
      .values({
        id: `r_${guestId}`,
        guestId,
        eventId: HINDU,
        status,
        consentSource: "inviter_attested",
        createdAt: Temporal.Now.instant(),
      })
      .run();

  const moveLast = (db: Db, guestId: string) =>
    db.update(guests).set({ sortOrder: 9 }).where(eq(guests.id, guestId)).run();

  it("adds nothing for a permission with no plus-one named", async () => {
    const { db, run, hindu } = setUp();
    const before = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    allowPlusOne(db, guestNamed(db, "Bo").id);
    const after = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    expect(after.invited).toBe(before.invited);
    expect(after.attending).toBe(before.attending);
  });

  it("counts a named plus-one as invited, and as attending once they reply", async () => {
    const { db, run, hindu } = setUp();
    const bo = guestNamed(db, "Bo");
    const before = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));

    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const named = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    expect(named.invited).toBe(before.invited + 1);
    expect(named.unresponded.find((g) => g.guestId === samId)?.plusOneOf).toBe(bo.id);

    db.insert(rsvps)
      .values({
        id: "r_sam",
        guestId: samId,
        eventId: HINDU,
        status: "attending",
        consentSource: "inviter_attested",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const replied = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    expect(replied.attending).toBe(before.attending + 1);
    expect(replied.guests.find((g) => g.guestId === samId)).toMatchObject({
      plusOneOf: bo.id,
      consentSource: "inviter_attested",
    });
    expect(
      replied.guests.filter((g) => g.guestId !== samId).every((g) => g.plusOneOf === null),
    ).toBe(true);
  });

  it("names the inviter on a plus-one's entries, and on no one else's", async () => {
    const { db, run, hindu } = setUp();
    const samId = seedPlusOne(db, guestNamed(db, "Bo").id, { firstName: "Sam" });
    const silent = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    expect(silent.unresponded.find((g) => g.guestId === samId)?.plusOneOfName).toBe("Bo Sampleton");
    expect(
      silent.unresponded.filter((g) => g.guestId !== samId).every((g) => g.plusOneOfName === null),
    ).toBe(true);

    replyAs(db, samId, "attending");
    const replied = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    expect(replied.guests.find((g) => g.guestId === samId)?.plusOneOfName).toBe("Bo Sampleton");
  });

  it("names the inviter on a reply to an event neither is invited to any more", async () => {
    const { db, run, hindu } = setUp();
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    replyAs(db, samId, "attending");
    db.delete(guestEvents)
      .where(and(eq(guestEvents.eventId, HINDU), inArray(guestEvents.guestId, [bo.id, samId])))
      .run();

    const event = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    expect(event.unresponded.find((g) => g.guestId === bo.id)).toBeUndefined();
    expect(event.guests.find((g) => g.guestId === samId)?.plusOneOfName).toBe("Bo Sampleton");
  });

  it("lists a plus-one straight after their inviter, not by the sort order copied at naming", async () => {
    const { db, run, hindu } = setUp();
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    moveLast(db, bo.id);

    const event = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    const order = event.unresponded.map((g) => g.guestId);
    expect(order.indexOf(samId)).toBe(order.indexOf(bo.id) + 1);

    replyAs(db, bo.id, "attending");
    replyAs(db, samId, "attending");
    const replied = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    const repliedOrder = replied.guests.map((g) => g.guestId);
    expect(repliedOrder.indexOf(samId)).toBe(repliedOrder.indexOf(bo.id) + 1);
  });

  it("marks a plus-one's CSV row with their inviter, last column, straight after the inviter", async () => {
    const { db, run } = setUp();
    const bo = guestNamed(db, "Bo");
    seedPlusOne(db, bo.id, { firstName: "Sam", lastName: "Lee" });
    moveLast(db, bo.id);

    const data = await run(rsvpExportService.build(BOOTSTRAP_WEDDING_ID));
    const names = data.rows.map((r) => r.firstName);
    expect(names.indexOf("Sam")).toBe(names.indexOf("Bo") + 1);
    expect(data.rows.find((r) => r.firstName === "Sam")?.plusOneOfName).toBe("Bo Sampleton");
    expect(
      data.rows.filter((r) => r.firstName !== "Sam").every((r) => r.plusOneOfName === ""),
    ).toBe(true);

    const lines = toCsv(data).split("\r\n");
    expect(lines[0]!.split(",").at(-1)).toBe("Plus-one Of");
    expect(
      lines
        .find((l) => l.includes(",Sam,Lee,"))!
        .split(",")
        .at(-1),
    ).toBe("Bo Sampleton");
    expect(
      lines
        .find((l) => l.includes(",Bo,Sampleton,"))!
        .split(",")
        .at(-1),
    ).toBe("");
  });

  it("files a reply the household typed for its plus-one as 'Household' in the CSV", async () => {
    const { db, run } = setUp();
    const samId = seedPlusOne(db, guestNamed(db, "Bo").id, { firstName: "Sam" });
    replyAs(db, samId, "attending");
    const data = await run(rsvpExportService.build(BOOTSTRAP_WEDDING_ID));
    const sam = data.rows.find((r) => r.firstName === "Sam")!;
    expect(sam.recordedBy).toBe("household");
    const line = toCsv(data)
      .split("\r\n")
      .find((l) => l.includes(",Sam,"))!
      .split(",");
    expect(line.at(-2)).toBe("Household");
  });

  it("files a plus-one as 'Organiser' once an organiser has recorded any of their replies", async () => {
    const { db, run } = setUp();
    const samId = seedPlusOne(db, guestNamed(db, "Bo").id, { firstName: "Sam" });
    replyAs(db, samId, "attending");
    db.insert(rsvps)
      .values({
        id: "r_sam_reception",
        guestId: samId,
        eventId: eventsSeed.reception.id,
        status: "declined",
        consentSource: "organiser_attested",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const data = await run(rsvpExportService.build(BOOTSTRAP_WEDDING_ID));
    expect(data.rows.find((r) => r.firstName === "Sam")?.recordedBy).toBe("organiser");
  });

  it("keeps 'Organiser' when the household's reply is read after the organiser's", async () => {
    const { db, run } = setUp();
    const samId = seedPlusOne(db, guestNamed(db, "Bo").id, { firstName: "Sam" });
    db.insert(rsvps)
      .values([
        {
          id: "r_sam_hindu",
          guestId: samId,
          eventId: HINDU,
          status: "declined",
          consentSource: "organiser_attested",
          createdAt: Temporal.Now.instant(),
        },
        {
          id: "r_sam_reception",
          guestId: samId,
          eventId: eventsSeed.reception.id,
          status: "attending",
          consentSource: "inviter_attested",
          createdAt: Temporal.Now.instant(),
        },
      ])
      .run();
    const data = await run(rsvpExportService.build(BOOTSTRAP_WEDDING_ID));
    expect(data.rows.find((r) => r.firstName === "Sam")?.recordedBy).toBe("organiser");
    const line = toCsv(data)
      .split("\r\n")
      .find((l) => l.includes(",Sam,"))!
      .split(",");
    expect(line.at(-2)).toBe("Organiser");
  });

  const recordedByCell = (csv: string, firstName: string) =>
    csv
      .split("\r\n")
      .find((l) => l.includes(`,${firstName},`))!
      .split(",")
      .at(-2);

  it("files a household reply whose status an organiser set as 'Household (status by organiser)'", async () => {
    const { db, run } = setUp();
    const samId = seedPlusOne(db, guestNamed(db, "Bo").id, { firstName: "Sam" });
    replyAs(db, samId, "attending");
    db.update(rsvps)
      .set({ status: "declined", recordedByOsnProfileId: "usr_cohost" })
      .where(eq(rsvps.guestId, samId))
      .run();
    const data = await run(rsvpExportService.build(BOOTSTRAP_WEDDING_ID));
    expect(data.rows.find((r) => r.firstName === "Sam")?.recordedBy).toBe("household_host_status");
    const csv = toCsv(data);
    expect(recordedByCell(csv, "Sam")).toBe("Household (status by organiser)");
    expect(csv).not.toContain("usr_cohost");
  });

  it("files a guest's own reply whose status an organiser set as 'Guest (status by organiser)'", async () => {
    const { db, run } = setUp();
    const bo = guestNamed(db, "Bo");
    db.insert(rsvps)
      .values({
        id: "r_bo_hindu",
        guestId: bo.id,
        eventId: HINDU,
        status: "declined",
        dietary: "No nuts",
        consentSource: "guest",
        recordedByOsnProfileId: "usr_cohost",
        createdAt: Temporal.Now.instant(),
      })
      .run();
    const data = await run(rsvpExportService.build(BOOTSTRAP_WEDDING_ID));
    expect(data.rows.find((r) => r.firstName === "Bo")?.recordedBy).toBe("guest_host_status");
    expect(recordedByCell(toCsv(data), "Bo")).toBe("Guest (status by organiser)");
  });

  it("marks a guest when an organiser set any one of their replies, read first or last", async () => {
    const { db, run } = setUp();
    const bo = guestNamed(db, "Bo");
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });
    const reply = (
      id: string,
      guestId: string,
      eventId: string,
      consentSource: "guest" | "inviter_attested",
      recordedByOsnProfileId: string | null,
    ) => ({
      id,
      guestId,
      eventId,
      status: "attending" as const,
      consentSource,
      recordedByOsnProfileId,
      createdAt: Temporal.Now.instant(),
    });
    db.insert(rsvps)
      .values([
        reply("r_bo_hindu", bo.id, HINDU, "guest", "usr_cohost"),
        reply("r_bo_reception", bo.id, eventsSeed.reception.id, "guest", null),
        reply("r_sam_hindu", samId, HINDU, "inviter_attested", null),
        reply("r_sam_reception", samId, eventsSeed.reception.id, "inviter_attested", "usr_cohost"),
      ])
      .run();
    const data = await run(rsvpExportService.build(BOOTSTRAP_WEDDING_ID));
    expect(data.rows.find((r) => r.firstName === "Bo")?.recordedBy).toBe("guest_host_status");
    expect(data.rows.find((r) => r.firstName === "Sam")?.recordedBy).toBe("household_host_status");
  });

  it("keeps 'Organiser' over a status an organiser set on another reply", async () => {
    const { db, run } = setUp();
    const samId = seedPlusOne(db, guestNamed(db, "Bo").id, { firstName: "Sam" });
    db.insert(rsvps)
      .values([
        {
          id: "r_sam_hindu",
          guestId: samId,
          eventId: HINDU,
          status: "declined",
          consentSource: "inviter_attested",
          recordedByOsnProfileId: "usr_cohost",
          createdAt: Temporal.Now.instant(),
        },
        {
          id: "r_sam_reception",
          guestId: samId,
          eventId: eventsSeed.reception.id,
          status: "attending",
          consentSource: "organiser_attested",
          recordedByOsnProfileId: "usr_cohost",
          createdAt: Temporal.Now.instant(),
        },
      ])
      .run();
    const data = await run(rsvpExportService.build(BOOTSTRAP_WEDDING_ID));
    expect(data.rows.find((r) => r.firstName === "Sam")?.recordedBy).toBe("organiser");
    expect(recordedByCell(toCsv(data), "Sam")).toBe("Organiser");

    db.update(rsvps).set({ consentSource: "inviter_attested" }).run();
    const recordedBy = async () =>
      (await run(rsvpExportService.build(BOOTSTRAP_WEDDING_ID))).rows.find(
        (r) => r.firstName === "Sam",
      )?.recordedBy;
    expect(await recordedBy()).toBe("household_host_status");
    db.update(rsvps).set({ hostAttestedVersion: "organiser-plus-one-1" }).run();
    expect(await recordedBy()).toBe("organiser");
  });

  it("names no inviter outside the plus-one's own household", async () => {
    const { db, run, hindu } = setUp();
    const now = Temporal.Now.instant();
    insertWedding(db, {
      id: "wed_other",
      slug: "other-wedding",
      displayName: "Other",
      createdAt: now,
      updatedAt: now,
      owners: ["usr_other"],
    });
    db.insert(families)
      .values({
        id: "fam_other",
        weddingId: "wed_other",
        publicId: "OTHER-XXXX",
        familyName: "Outsider",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(guests)
      .values({
        id: "gst_outsider",
        familyId: "fam_other",
        firstName: "Outsider",
        lastName: "Person",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const samId = seedPlusOne(db, guestNamed(db, "Bo").id, { firstName: "Sam" });
    const kitId = seedPlusOne(db, guestNamed(db, "Cleo").id, { firstName: "Kit" });
    db.update(guests).set({ plusOneOfGuestId: "gst_outsider" }).where(eq(guests.id, samId)).run();
    db.update(guests)
      .set({ plusOneOfGuestId: guestNamed(db, "Ada").id })
      .where(eq(guests.id, kitId))
      .run();
    replyAs(db, samId, "attending");

    const event = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    const entries = [...event.guests, ...event.unresponded];
    expect(entries.find((g) => g.guestId === samId)?.plusOneOfName).toBeNull();
    expect(entries.find((g) => g.guestId === kitId)?.plusOneOfName).toBeNull();
    expect(JSON.stringify(event)).not.toContain("Outsider");
  });

  it("names an inviter with no last name without a trailing space", async () => {
    const { db, run, hindu } = setUp();
    const bo = guestNamed(db, "Bo");
    db.update(guests).set({ lastName: "" }).where(eq(guests.id, bo.id)).run();
    const samId = seedPlusOne(db, bo.id, { firstName: "Sam" });

    const view = hindu(await run(rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID)));
    expect(view.unresponded.find((g) => g.guestId === samId)?.plusOneOfName).toBe("Bo");
    const data = await run(rsvpExportService.build(BOOTSTRAP_WEDDING_ID));
    expect(data.rows.find((r) => r.firstName === "Sam")?.plusOneOfName).toBe("Bo");
  });
});

describe("rsvpExportService.buildView — the Effect path", () => {
  it.each([
    ["events", (q: string) => q.includes(`from "events"`)],
    ["the invited counts", (q: string) => q.includes("count(")],
    ["rsvps", (q: string) => q.includes(`from "rsvps"`)],
    [
      "the invited guests",
      (q: string) => q.includes(`from "guest_events"`) && !q.includes("count("),
    ],
  ] as const)("a failed read of %s dies rather than failing typed", async (_read, matches) => {
    const run = await runWithFailingRead(rsvpExportService.buildView, matches);
    expect(run.matched).toBe(1);
    expect(run.died).toBe(true);
    expect(run.failedTyped).toBe(false);
  });
});

describe("rsvpExportService.build — the Effect path", () => {
  it.each(["events", "guests", "rsvps"])(
    "a failed read of %s dies rather than failing typed",
    async (table) => {
      const run = await runWithFailingRead(rsvpExportService.build, (query) =>
        query.includes(`from "${table}"`),
      );
      expect(run.matched).toBe(1);
      expect(run.died).toBe(true);
      expect(run.failedTyped).toBe(false);
    },
  );

  it("each concurrent request prepares its own statements on its own session", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const base = localD1Binding(db.$client);
    const handle = effectDbFor(base, "fetch");
    const logA: string[] = [];
    const logB: string[] = [];
    const runIn = (log: string[]) =>
      withD1Session(
        loggingBinding(base, (query) => log.push(query)),
        () =>
          Effect.runPromise(
            rsvpExportService
              .build(BOOTSTRAP_WEDDING_ID)
              .pipe(Effect.provideService(EffectDbService, handle)),
          ),
      );
    await Promise.all([runIn(logA), runIn(logB)]);
    expect(logA).toHaveLength(3);
    expect(logB).toHaveLength(3);
  });

  it("does not render the bound wedding id in the failure", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const binding = failingReadOf(localD1Binding(db.$client), (query) =>
      query.includes('from "events"'),
    );
    const exit = await Effect.runPromiseExit(
      rsvpExportService
        .build(BOOTSTRAP_WEDDING_ID)
        .pipe(Effect.provideService(EffectDbService, effectDbFor(binding, "fetch"))),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      expect(Cause.pretty(exit.cause)).not.toContain(BOOTSTRAP_WEDDING_ID);
    }
  });
});

function plantInvitedHost(db: Db, eventId: string) {
  const now = Temporal.Now.instant();
  db.insert(families)
    .values({
      id: "fam_host_invited",
      weddingId: BOOTSTRAP_WEDDING_ID,
      publicId: "HOST-INVT",
      familyName: "Invited Host",
      kind: "host",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(guests)
    .values({
      id: "gst_host_invited",
      familyId: "fam_host_invited",
      firstName: "Hosta",
      lastName: "Invited",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(guestEvents).values({ guestId: "gst_host_invited", eventId }).run();
}

describe("rsvpExportService.buildView — host families", () => {
  it(
    "leaves an invited host-family guest out of invited and unresponded",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const [catholic] = yield* dbQuery(() =>
          db.select().from(events).where(eq(events.slug, "catholic")).all(),
        );
        const eventOf = (view: RsvpView) => view.events.find((e) => e.id === catholic!.id)!;
        const before = eventOf(yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID));
        plantInvitedHost(db, catholic!.id);
        const after = eventOf(yield* rsvpExportService.buildView(BOOTSTRAP_WEDDING_ID));
        expect(before.invited).toBeGreaterThan(0);
        expect(after.invited).toBe(before.invited);
        expect(after.unresponded.map((g) => g.guestId)).not.toContain("gst_host_invited");
        expect(after.unresponded).toHaveLength(before.unresponded.length);
      }),
    ),
  );
});
