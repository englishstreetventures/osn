import { describe, it, expect } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  events,
  families,
  guestEvents,
  guests,
  runOfShowItems,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService, dbQuery } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import { formatWallTime } from "../../src/lib/event-time";
import type { ParsedFamily } from "../../src/schemas/import";
import { diffAgainstDb } from "../../src/services/import";
import { parseCsv, parseEventsCsv, parseGuestsCsv } from "../../src/services/spreadsheet";
import { stateExportService } from "../../src/services/state-export";
import { TestDbLayer } from "../db/test-layer";
import { effWith } from "../test-helpers";
import { guestNamed, seedPlusOne } from "../test-helpers/plus-one";
import { insertWedding } from "../test-helpers/wedding";

const withDb = effWith(TestDbLayer);

const lines = (csv: string) => csv.split("\r\n");

describe("stateExportService.eventsCsv", () => {
  it(
    "writes the exact import-template header row",
    withDb(
      Effect.gen(function* () {
        const csv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID);
        expect(lines(csv)[0]).toBe(
          "Event Name,Start,Timezone,End,Location,Address,City,Country,Description,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL,Run of Show,Getting There,Children,Plus-Ones,Guest Policy Note",
        );
      }),
    ),
  );

  it(
    "appends the Event ID column under fidelity=full",
    withDb(
      Effect.gen(function* () {
        const csv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "full");
        expect(lines(csv)[0]!.endsWith(",Event ID")).toBe(true);
        const db = yield* DbService;
        const [anyEvent] = yield* dbQuery(() =>
          db
            .select({ id: events.id })
            .from(events)
            .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
            .all(),
        );
        expect(csv).toContain(anyEvent!.id);
      }),
    ),
  );

  it(
    "writes Start/End as local wall clocks, never with the derived UTC offset",
    withDb(
      Effect.gen(function* () {
        const csv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID);
        expect(csv).toMatch(/,\d{4}-\d{2}-\d{2}T\d{2}:\d{2},/);
        expect(csv).not.toMatch(/T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})/);

        const db = yield* DbService;
        const stored = yield* dbQuery(() =>
          db
            .select({ startAt: events.startAt })
            .from(events)
            .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
            .all(),
        );
        expect(stored.some((e) => /[+-]\d{2}:\d{2}$/.test(e.startAt))).toBe(true);
      }),
    ),
  );
});

describe("stateExportService.guestsCsv", () => {
  it(
    "writes the fixed + nickname headers then one column per event, and neutral fam-NNN ids",
    withDb(
      Effect.gen(function* () {
        const csv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID);
        const header = lines(csv)[0]!;
        expect(
          header.startsWith(
            "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,",
          ),
        ).toBe(true);
        expect(lines(csv)[1]!.startsWith("fam-001,")).toBe(true);
        const db = yield* DbService;
        const codes = yield* dbQuery(() =>
          db
            .select({ publicId: families.publicId })
            .from(families)
            .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
            .all(),
        );
        for (const c of codes) expect(csv).not.toContain(c.publicId);
      }),
    ),
  );

  it(
    "appends Family Code + Guest ID under fidelity=full and uses internal family ids",
    withDb(
      Effect.gen(function* () {
        const csv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, "full");
        expect(lines(csv)[0]!.endsWith(",Family Code,Guest ID")).toBe(true);
        const db = yield* DbService;
        const fams = yield* dbQuery(() =>
          db
            .select({ id: families.id, publicId: families.publicId })
            .from(families)
            .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
            .all(),
        );
        for (const f of fams) {
          expect(csv).toContain(f.id);
          expect(csv).toContain(f.publicId);
        }
      }),
    ),
  );

  it(
    "excludes host-preview families",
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
        const csv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, "full");
        expect(csv).not.toContain("Hosty");
        expect(csv).not.toContain("HOST-AAAA");
      }),
    ),
  );
});

describe("stateExportService.guestsCsv — snapshot fidelity", () => {
  const seedGuestless = Effect.gen(function* () {
    const db = yield* DbService;
    const now = Temporal.Now.instant();
    db.insert(families)
      .values({
        id: "fam_guestless",
        weddingId: BOOTSTRAP_WEDDING_ID,
        publicId: "EMPTY-0001",
        familyName: "Emptyhouse",
        createdAt: now,
        updatedAt: now,
      })
      .run();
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
  });

  it(
    "writes a household-only row for a guest-less household, and only at snapshot fidelity",
    withDb(
      Effect.gen(function* () {
        yield* seedGuestless;
        const snapshot = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, "snapshot");
        const header = lines(snapshot)[0]!;
        expect(header).toBe(
          `${lines(yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, "full"))[0]},Family Source,Guest Source,Guest Email Record`,
        );
        const row = lines(snapshot).find((l) => l.includes("Emptyhouse"))!;
        const cells = row.split(",");
        const eventColumns = header.split(",").length - 11;
        expect(cells).toEqual([
          "fam_guestless",
          "Emptyhouse",
          "",
          "",
          "",
          "",
          ...Array.from({ length: eventColumns }, () => ""),
          "EMPTY-0001",
          "",
          "import",
          "",
          "",
        ]);
        expect(snapshot).not.toContain("HOST-AAAA");

        for (const fidelity of ["import", "full"] as const) {
          const csv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, fidelity);
          expect(csv).not.toContain("Emptyhouse");
        }
      }),
    ),
  );

  it(
    "writes every guest row as wide as its header, with no consent record for a guest with no address",
    withDb(
      Effect.gen(function* () {
        for (const fidelity of ["import", "full", "snapshot"] as const) {
          const [header, ...rows] = parseCsv(
            yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, fidelity),
          ).filter((row) => row.some((cell) => cell !== ""));
          expect(rows.length).toBeGreaterThan(0);
          for (const row of rows) expect(row).toHaveLength(header!.length);
          if (fidelity === "snapshot") {
            const recordAt = header!.indexOf("Guest Email Record");
            for (const row of rows) expect(row[recordAt]).toBe("");
          }
        }
      }),
    ),
  );

  it(
    "writes the events sheet as full fidelity does, except for stored Start/End",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const stored = yield* dbQuery(() =>
          db.select().from(events).where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID)).all(),
        );
        const snapshot = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "snapshot");
        const full = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "full");
        expect(lines(snapshot)[0]).toBe(lines(full)[0]);
        let expected = full;
        for (const e of stored) {
          expected = expected.replace(
            `,${formatWallTime(e.startAt)},${e.timezone},${formatWallTime(e.endAt)},`,
            `,${e.startAt},${e.timezone},${e.endAt},`,
          );
        }
        expect(snapshot).toBe(expected);
        expect(stored.every((e) => snapshot.includes(e.startAt))).toBe(true);
      }),
    ),
  );

  it(
    "writes values that start = + - @ without the spreadsheet guard, where a download keeps it",
    withDb(
      Effect.gen(function* () {
        yield* seedGuestless;
        const db = yield* DbService;
        yield* dbQuery(() =>
          db
            .update(events)
            .set({ address: "-12 Smith Street" })
            .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
            .run(),
        );
        yield* dbQuery(() =>
          db
            .update(families)
            .set({ familyName: "=Emptyhouse" })
            .where(eq(families.id, "fam_guestless"))
            .run(),
        );

        const snapEvents = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "snapshot");
        const snapGuests = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, "snapshot");
        expect(snapEvents).toContain(",-12 Smith Street,");
        expect(snapGuests).toContain(",=Emptyhouse,");
        expect(snapEvents).not.toContain("'-12");
        expect(snapGuests).not.toContain("'=Emptyhouse");

        const fullEvents = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "full");
        expect(fullEvents).toContain(",'-12 Smith Street,");
      }),
    ),
  );

  it(
    "round-trips through the snapshot reader to a plan that changes nothing, guest-less household included",
    withDb(
      Effect.gen(function* () {
        yield* seedGuestless;
        const eventsCsv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "snapshot");
        const guestsCsv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, "snapshot");
        const parsedEvents = yield* parseEventsCsv(eventsCsv, { snapshot: true });
        const parsedFamilies = yield* parseGuestsCsv(guestsCsv, parsedEvents, { snapshot: true });
        expect(parsedFamilies.find((f) => f.id === "fam_guestless")!.guests).toHaveLength(0);

        const plan = yield* diffAgainstDb(
          parsedEvents,
          parsedFamilies as ParsedFamily[],
          BOOTSTRAP_WEDDING_ID,
        );
        expect(plan.familyCreates).toHaveLength(0);
        expect(plan.familyUpdates).toHaveLength(0);
        expect(plan.familyRemoves).toHaveLength(0);
        expect(plan.guestCreates).toHaveLength(0);
        expect(plan.guestUpdates).toHaveLength(0);
        expect(plan.guestRemoves).toHaveLength(0);
        expect(plan.eventLinkCreates).toHaveLength(0);
        expect(plan.eventLinkRemoves).toHaveLength(0);
      }),
    ),
  );
});

describe("round trip: export → parse → diff is a fixpoint", () => {
  const assertFixpoint = (fidelity: "import" | "full") =>
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        yield* dbQuery(() =>
          db
            .update(events)
            .set({
              venueName: "The Glasshouse",
              gettingThere: "- park on Sample Lane\n- the gate is on the left",
              childrenPolicy: "adults_only",
              plusOnePolicy: "welcome",
              guestPolicyNote: "Hats; -sunscreen",
            })
            .where(eq(events.name, "Kitchen Tea"))
            .run(),
        );
        const [kitchenTea] = yield* dbQuery(() =>
          db.select({ id: events.id }).from(events).where(eq(events.name, "Kitchen Tea")).all(),
        );
        yield* dbQuery(() =>
          db
            .insert(runOfShowItems)
            .values([
              {
                eventId: kitchenTea!.id,
                weddingId: BOOTSTRAP_WEDDING_ID,
                sortOrder: 0,
                time: "17:15",
                label: "Speeches; =toasts",
              },
              {
                eventId: kitchenTea!.id,
                weddingId: BOOTSTRAP_WEDDING_ID,
                sortOrder: 1,
                time: "16:00",
                label: "Tea is poured",
              },
            ])
            .run(),
        );
        const eventsCsv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, fidelity);
        const guestsCsv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, fidelity);

        const parsedEvents = yield* parseEventsCsv(eventsCsv);
        const parsedFamilies = yield* parseGuestsCsv(guestsCsv, parsedEvents);

        const plan = yield* diffAgainstDb(
          parsedEvents,
          parsedFamilies as ParsedFamily[],
          BOOTSTRAP_WEDDING_ID,
        );
        expect(plan.eventCreates).toHaveLength(0);
        expect(plan.eventRemoves).toHaveLength(0);
        expect(plan.familyCreates).toHaveLength(0);
        expect(plan.familyRemoves).toHaveLength(0);
        expect(plan.guestCreates).toHaveLength(0);
        expect(plan.guestUpdates).toHaveLength(0);
        expect(plan.guestRemoves).toHaveLength(0);
        expect(plan.eventLinkCreates).toHaveLength(0);
        expect(plan.eventLinkRemoves).toHaveLength(0);
        expect(plan.warnings).toHaveLength(0);

        for (const eu of plan.eventUpdates) {
          const [row] = yield* dbQuery(() =>
            db.select().from(events).where(eq(events.id, eu.id)).all(),
          );
          expect(eu.event.name).toBe(row!.name);
          expect(eu.event.startAt).toBe(row!.startAt);
          expect(eu.event.endAt).toBe(row!.endAt);
          expect(eu.event.timezone).toBe(row!.timezone);
          expect(eu.event.address ?? null).toBe(row!.address);
          expect(eu.event.venueName).toBe(row!.venueName);
          expect(eu.event.description).toBe(row!.description);
          expect(eu.event.dressCodeDescription ?? null).toBe(row!.dressCodeDescription);
          expect(JSON.stringify(eu.event.dressCodePalette)).toBe(row!.dressCodePalette!);
          expect(eu.event.sortOrder).toBe(row!.sortOrder);
          expect(eu.event.gettingThere).toBe(row!.gettingThere);
          expect(eu.event.childrenPolicy).toBe(row!.childrenPolicy);
          expect(eu.event.plusOnePolicy).toBe(row!.plusOnePolicy);
          expect(eu.event.guestPolicyNote).toBe(row!.guestPolicyNote);
          expect(eu.event).not.toHaveProperty("runOfShow");
        }
      }),
    );

  it("holds at import fidelity", assertFixpoint("import"));
  it("holds at full fidelity", assertFixpoint("full"));
});

describe("round trip: hostile + sparse inputs", () => {
  it(
    "survives events named after the fidelity columns and sparse optional fields, at both fidelities",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        db.insert(events)
          .values({
            id: "evt_guest_id",
            weddingId: BOOTSTRAP_WEDDING_ID,
            slug: "guest-id",
            name: "Guest ID",
            description: "",
            startAt: "2026-12-01T10:00:00+11:00",
            endAt: "",
            timezone: "Australia/Sydney",
            sortOrder: 90,
          })
          .run();
        db.insert(events)
          .values({
            id: "evt_family_code",
            weddingId: BOOTSTRAP_WEDDING_ID,
            slug: "family-code",
            name: "Family Code",
            description: "",
            startAt: "2026-12-02T10:00:00+11:00",
            endAt: "",
            timezone: "Australia/Sydney",
            sortOrder: 91,
          })
          .run();
        const [someGuest] = yield* dbQuery(() =>
          db
            .select({ id: guests.id })
            .from(guests)
            .innerJoin(families, eq(guests.familyId, families.id))
            .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
            .all(),
        );
        db.insert(guestEvents).values({ guestId: someGuest!.id, eventId: "evt_guest_id" }).run();
        db.insert(guestEvents).values({ guestId: someGuest!.id, eventId: "evt_family_code" }).run();
        db.update(guests).set({ nickname: "Nicky" }).where(eq(guests.id, someGuest!.id)).run();

        for (const fidelity of ["import", "full"] as const) {
          const eventsCsv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, fidelity);
          const guestsCsv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, fidelity);
          const parsedEvents = yield* parseEventsCsv(eventsCsv);
          const parsedFamilies = yield* parseGuestsCsv(guestsCsv, parsedEvents);
          const plan = yield* diffAgainstDb(
            parsedEvents,
            parsedFamilies as ParsedFamily[],
            BOOTSTRAP_WEDDING_ID,
          );
          expect(plan.eventCreates).toHaveLength(0);
          expect(plan.eventRemoves).toHaveLength(0);
          expect(plan.familyCreates).toHaveLength(0);
          expect(plan.familyRemoves).toHaveLength(0);
          expect(plan.guestCreates).toHaveLength(0);
          expect(plan.guestUpdates).toHaveLength(0);
          expect(plan.guestRemoves).toHaveLength(0);
          expect(plan.eventLinkCreates).toHaveLength(0);
          expect(plan.eventLinkRemoves).toHaveLength(0);
          const sparse = plan.eventUpdates.find((eu) => eu.id === "evt_family_code")!;
          expect(sparse.event.endAt).toBe("");
          expect(sparse.event.address).toBeNull();
        }
      }),
    ),
  );
});

describe("defensive normalisation", () => {
  it(
    "strips palette delimiters and drops non-http(s) URLs so the export stays importable",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const [anyEvent] = yield* dbQuery(() =>
          db
            .select({ id: events.id })
            .from(events)
            .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
            .all(),
        );
        db.update(events)
          .set({
            dressCodePalette: JSON.stringify([{ name: "Blue|Gold: dusk", color: "#123456" }]),
            pinterestUrl: "javascript:alert(1)",
          })
          .where(eq(events.id, anyEvent!.id))
          .run();

        const csv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID);
        const parsed = yield* parseEventsCsv(csv);
        const row = (yield* dbQuery(() =>
          db.select().from(events).where(eq(events.id, anyEvent!.id)).all(),
        ))[0]!;
        const reParsed = parsed.find((e) => e.name === row.name)!;
        expect(reParsed.dressCodePalette).toHaveLength(1);
        expect(reParsed.dressCodePalette[0]!.color).toBe("#123456");
        expect(reParsed.pinterestUrl).toBeNull();
      }),
    ),
  );
});

describe("empty wedding", () => {
  it(
    "exports header-only sheets for a wedding with no events or guests",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Now.instant();
        insertWedding(db, {
          id: "wed_empty",
          slug: "empty-wedding",
          displayName: "Empty Wedding",
          createdAt: now,
          updatedAt: now,
          owners: ["usr_empty"],
        });

        const eventsCsv = yield* stateExportService.eventsCsv("wed_empty");
        const guestsCsv = yield* stateExportService.guestsCsv("wed_empty");
        expect(lines(eventsCsv)).toHaveLength(1);
        expect(lines(guestsCsv)).toHaveLength(1);
        expect(lines(guestsCsv)[0]).toBe(
          "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Guest Email",
        );
        const parsedEvents = yield* parseEventsCsv(eventsCsv, { snapshot: true });
        expect(parsedEvents).toHaveLength(0);
        const parsedFamilies = yield* parseGuestsCsv(guestsCsv, parsedEvents, {
          snapshot: true,
        });
        expect(parsedFamilies).toHaveLength(0);
      }),
    ),
  );
});

describe("round trip with a plus-one named", () => {
  for (const fidelity of ["import", "full", "snapshot"] as const) {
    it(`is still a fixpoint at ${fidelity} fidelity, and the sheet omits the plus-one`, async () => {
      const db = createDb(":memory:");
      seedDb(db);
      const bo = guestNamed(db, "Bo");
      const samId = seedPlusOne(db, bo.id, { firstName: "Samwise", lastName: "Plusone" });

      const plan = await Effect.runPromise(
        Effect.gen(function* () {
          const eventsCsv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, fidelity);
          const guestsCsv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, fidelity);
          expect(guestsCsv).not.toContain("Samwise");
          expect(guestsCsv).not.toContain(samId);
          const parsedEvents = yield* parseEventsCsv(eventsCsv, {
            snapshot: fidelity === "snapshot",
          });
          const parsedFamilies = yield* parseGuestsCsv(guestsCsv, parsedEvents, {
            snapshot: fidelity === "snapshot",
          });
          return yield* diffAgainstDb(
            parsedEvents,
            parsedFamilies as ParsedFamily[],
            BOOTSTRAP_WEDDING_ID,
          );
        }).pipe(Effect.provideService(DbService, db)),
      );
      expect(plan.guestCreates).toHaveLength(0);
      expect(plan.guestUpdates).toHaveLength(0);
      expect(plan.guestRemoves).toHaveLength(0);
      expect(plan.eventLinkCreates).toHaveLength(0);
      expect(plan.eventLinkRemoves).toHaveLength(0);
      expect(plan.warnings).toHaveLength(0);
    });
  }
});

describe("round trip: values the formula guard changes", () => {
  it(
    "come back as stored at both fidelities, event header included",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const [event] = yield* dbQuery(() =>
          db
            .select({ id: events.id })
            .from(events)
            .where(eq(events.weddingId, BOOTSTRAP_WEDDING_ID))
            .all(),
        );
        db.update(events)
          .set({
            name: "+1 Drinks",
            address: "-12 Smith Street",
            dressCodeDescription: "Black tie\n- no white\n- no denim",
          })
          .where(eq(events.id, event!.id))
          .run();
        const [guest] = yield* dbQuery(() =>
          db
            .select({ id: guests.id, familyId: guests.familyId })
            .from(guests)
            .innerJoin(families, eq(guests.familyId, families.id))
            .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
            .all(),
        );
        db.update(families)
          .set({ familyName: "=Emptyhouse" })
          .where(eq(families.id, guest!.familyId))
          .run();
        db.update(guests).set({ lastName: "Dash;-Smith" }).where(eq(guests.id, guest!.id)).run();
        db.insert(guestEvents)
          .values({ guestId: guest!.id, eventId: event!.id })
          .onConflictDoNothing()
          .run();

        for (const fidelity of ["import", "full"] as const) {
          const eventsCsv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, fidelity);
          const guestsCsv = yield* stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, fidelity);
          expect(lines(guestsCsv)[0]).toContain(",'+1 Drinks");
          expect(guestsCsv).toContain(",'=Emptyhouse,");
          expect(eventsCsv).toContain("\n'- no white\n'- no denim");

          const parsedEvents = yield* parseEventsCsv(eventsCsv);
          const parsedFamilies = yield* parseGuestsCsv(guestsCsv, parsedEvents);
          const plan = yield* diffAgainstDb(
            parsedEvents,
            parsedFamilies as ParsedFamily[],
            BOOTSTRAP_WEDDING_ID,
          );
          expect(plan.eventCreates).toHaveLength(0);
          expect(plan.eventRemoves).toHaveLength(0);
          expect(plan.familyCreates).toHaveLength(0);
          expect(plan.familyRemoves).toHaveLength(0);
          expect(plan.guestCreates).toHaveLength(0);
          expect(plan.guestUpdates).toHaveLength(0);
          expect(plan.guestRemoves).toHaveLength(0);
          expect(plan.eventLinkCreates).toHaveLength(0);
          expect(plan.eventLinkRemoves).toHaveLength(0);
          const update = plan.eventUpdates.find((eu) => eu.id === event!.id)!;
          expect(update.event.name).toBe("+1 Drinks");
          expect(update.event.address).toBe("-12 Smith Street");
          expect(update.event.dressCodeDescription).toBe("Black tie\n- no white\n- no denim");
          const family = parsedFamilies.find((f) => f.familyName === "=Emptyhouse");
          expect(family?.guests.map((g) => g.lastName)).toContain("Dash;-Smith");
        }
      }),
    ),
  );

  it(
    "re-imports a description at the cap written as a dash list",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const description = "- bring a hat\n".repeat(715).slice(0, 10_000);
        db.update(events).set({ description }).where(eq(events.name, "Kitchen Tea")).run();

        const eventsCsv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "import");
        expect(eventsCsv).toContain("\n'- bring a hat\n'- bring a hat");
        const parsed = yield* parseEventsCsv(eventsCsv);
        expect(parsed.find((e) => e.name === "Kitchen Tea")?.description).toBe(description);
      }),
    ),
  );

  it(
    "re-imports getting-there notes and a guest policy note at the cap written as dash lists",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const notes = "- park on the lane\n".repeat(560).slice(0, 10_000);
        db.update(events)
          .set({ gettingThere: notes, guestPolicyNote: notes })
          .where(eq(events.name, "Kitchen Tea"))
          .run();

        const eventsCsv = yield* stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "import");
        const parsed = yield* parseEventsCsv(eventsCsv);
        const kitchenTea = parsed.find((e) => e.name === "Kitchen Tea");
        expect(kitchenTea?.gettingThere).toBe(notes);
        expect(kitchenTea?.guestPolicyNote).toBe(notes);
      }),
    ),
  );
});

describe("the sheets, whole", () => {
  const now = Temporal.Instant.from("2026-08-01T00:00:00Z");
  const stamps = { createdAt: now, updatedAt: now };

  function build() {
    const db = createDb(":memory:");
    insertWedding(db, {
      id: "wed_sheets",
      slug: "sheets",
      displayName: "Sheets",
      createdAt: now,
      updatedAt: now,
      owners: ["usr_sheets"],
    });
    db.insert(events)
      .values({
        id: "evt",
        weddingId: "wed_sheets",
        slug: "reception",
        name: "Reception",
        startAt: "2026-09-20T18:00:00+10:00",
        endAt: "",
        timezone: "Australia/Sydney",
        ...stamps,
      })
      .run();
    for (const [id, familyName] of [
      ["f1", "sampleton"],
      ["f2", " Testfamily"],
      ["f3", "Adder"],
    ] as const) {
      db.insert(families)
        .values({ id, weddingId: "wed_sheets", familyName, publicId: `CODE-${id}`, ...stamps })
        .run();
    }
    for (const [id, familyId, firstName, sortOrder] of [
      ["g4", "f3", "Dee", 1],
      ["g3", "f3", "Cy", 1],
      ["g5", "f3", "Eve", 0],
      ["g1", "f1", "Bo", 0],
      ["g2", "f2", "Ada", 0],
    ] as const) {
      db.insert(guests)
        .values({ id, familyId, firstName, lastName: "Guest", sortOrder, ...stamps })
        .run();
    }
    db.insert(guestEvents).values({ guestId: "g3", eventId: "evt" }).run();
    return (fidelity: "import" | "full") =>
      Effect.runPromise(
        Effect.all([
          stateExportService.eventsCsv("wed_sheets", fidelity),
          stateExportService.guestsCsv("wed_sheets", fidelity),
        ]).pipe(Effect.provideService(DbService, db)),
      );
  }

  it("puts households by name and guests by their place, then id", async () => {
    const [, guestsCsv] = await build()("import");
    expect(lines(guestsCsv).slice(1).filter(Boolean)).toEqual([
      "fam-001,Adder,Eve,Guest,,,",
      "fam-001,Adder,Cy,Guest,,,x",
      "fam-001,Adder,Dee,Guest,,,",
      "fam-002,sampleton,Bo,Guest,,,",
      "fam-003, Testfamily,Ada,Guest,,,",
    ]);
  });

  it("leaves each unset detail of an event blank, with its id at full fidelity alone", async () => {
    const sheet = build();
    const row = `Reception,2026-09-20T18:00,Australia/Sydney${",".repeat(15)}`;
    expect(lines((await sheet("import"))[0])[1]).toBe(row);
    expect(lines((await sheet("full"))[0])[1]).toBe(`${row},evt`);
  });
});
