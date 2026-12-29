import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  directoryVendors,
  events,
  families,
  guestEvents,
  guests,
  rsvpAnswers,
  rsvpQuestions,
  rsvps,
  seatingAssignments,
  seatingPlans,
  seatingTables,
  vendorAvailability,
} from "@cire/db";
import { GUEST_RSVP_CONSENT } from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { EffectDbService, effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { budgetService } from "../../src/services/budget";
import { claimService } from "../../src/services/claim";
import { coupleCalendar, eventAvailability } from "../../src/services/couple-availability";
import { offerDetails } from "../../src/services/enquiry-details";
import { stateExportService } from "../../src/services/state-export";
import { weddingArchiveService } from "../../src/services/wedding-archive";
import { setTier } from "../test-helpers";

const W = BOOTSTRAP_WEDDING_ID;
const CODE = "ORDER-AAA-0001";
const LISTING = "dir_order";
const now = Temporal.Instant.from("2026-10-01T00:00:00Z");
const stamps = { createdAt: now, updatedAt: now };

const STORED = [
  { name: "Someday", startAt: "to be decided", sortOrder: 0 },
  { name: "Dinner", startAt: "2099-11-14T18:00:00+11:00", sortOrder: 1 },
  { name: "Toast", startAt: "2099-11-14T15:00:00+11:00", sortOrder: 3 },
  { name: "Vows", startAt: "2099-11-14T15:00", sortOrder: 2 },
  { name: "Tea", startAt: "2099-11-13T21:00:00-10:00", sortOrder: 4 },
];
const DATED = ["Tea", "Vows", "Toast", "Dinner"];
const BY_DATE = [...DATED, "Someday"];

function seeded(): TestDb {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  setTier(db, W, "gold");
  db.insert(families)
    .values({ id: "fam", weddingId: W, publicId: CODE, familyName: "Testfamily", ...stamps })
    .run();
  db.insert(guests)
    .values({ id: "g", familyId: "fam", firstName: "Ada", lastName: "Testfamily", ...stamps })
    .run();
  db.insert(directoryVendors)
    .values({ id: LISTING, name: "Hall", listed: "live", ...stamps })
    .run();
  for (const { name, startAt, sortOrder } of STORED) {
    const id = `evt_${name}`;
    const of = { weddingId: W, eventId: id };
    db.insert(events)
      .values({
        id,
        weddingId: W,
        slug: id,
        name,
        startAt,
        endAt: "",
        timezone: "Australia/Sydney",
        sortOrder,
        eventImageKey: `assets/${W}/${id}`,
      })
      .run();
    db.insert(guestEvents).values({ guestId: "g", eventId: id }).run();
    db.insert(rsvps)
      .values({
        id: `rsvp_${name}`,
        guestId: "g",
        eventId: id,
        status: "attending",
        dietaryConsentAt: now,
        dietaryConsentVersion: GUEST_RSVP_CONSENT.version,
        createdAt: now,
      })
      .run();
    db.insert(rsvpQuestions)
      .values({ id: `q_${name}`, ...of, kind: "text", scope: "person", prompt: "Song?", ...stamps })
      .run();
    db.insert(rsvpAnswers)
      .values({
        questionId: `q_${name}`,
        eventId: id,
        guestId: "g",
        textValue: "Any",
        answeredBy: "guest",
        updatedAt: now,
      })
      .run();
    db.insert(seatingPlans)
      .values({ id: `p_${name}`, ...of, name: "Plan", selected: true, ...stamps })
      .run();
    db.insert(seatingTables)
      .values({ id: `t_${name}`, ...of, planId: `p_${name}`, name: "One", capacity: 8, ...stamps })
      .run();
    db.insert(seatingAssignments)
      .values({
        tableId: `t_${name}`,
        planId: `p_${name}`,
        eventId: id,
        guestId: "g",
        createdAt: now,
      })
      .run();
  }
  for (const date of ["2099-11-13", "2099-11-14"]) {
    db.insert(vendorAvailability)
      .values({ directoryVendorId: LISTING, date, status: "available" })
      .run();
  }
  return db;
}

const run = <A, E>(effect: Effect.Effect<A, E, DbService | EffectDbService>): Promise<A> => {
  const db = seeded();
  return Effect.runPromise(
    effect.pipe(
      Effect.provideService(DbService, db),
      Effect.provideService(EffectDbService, effectDbFor(localD1Binding(db.$client), "fetch")),
    ),
  );
};

const named = (rows: readonly { name: string }[]) => rows.map((row) => row.name);

const firstCells = (csv: string) => [
  ...new Set(
    csv
      .split("\r\n")
      .slice(1)
      .filter(Boolean)
      .map((line) => line.split(",")[0]!),
  ),
];

describe("every list of a wedding's events is in date order, whatever order it is stored in", () => {
  it("the guests' invite, two events at one start keeping their stored order", async () => {
    expect(named((await run(claimService.lookup(CODE))).events)).toEqual(BY_DATE);
  });

  it("the portal's own list", async () => {
    expect(named(await run(claimService.listEvents(W, "cire-wedding")))).toEqual(BY_DATE);
  });

  it("the budget's event picker", async () => {
    expect(named((await run(budgetService.get(W))).events)).toEqual(BY_DATE);
  });

  it("the sheets for import, rows and attendance columns alike", async () => {
    expect(firstCells(await run(stateExportService.eventsCsv(W)))).toEqual(BY_DATE);
    const [header = ""] = (await run(stateExportService.guestsCsv(W))).split("\r\n");
    expect(header.split(",").filter((column) => BY_DATE.includes(column))).toEqual(BY_DATE);
  });

  it("the archive's files, and its pictures", async () => {
    const plan = await run(weddingArchiveService.read(W));
    for (const file of [
      "rsvp-question-answers.csv",
      "catering.csv",
      "catering-totals.csv",
      "seating.csv",
      "seating-plans.csv",
    ]) {
      const { text } = plan.data.find(({ path }) => path.endsWith(file))!;
      expect([file, firstCells(text)]).toEqual([file, BY_DATE]);
    }
    expect(plan.files.map((picture) => picture.what)).toEqual(
      BY_DATE.map((name) => `Event image: ${name}`),
    );
  });

  it("a vendor's calendar, and the marks beside its listing", async () => {
    const calendar = await run(coupleCalendar(W, LISTING));
    expect(calendar!.events.map((event) => event.eventName)).toEqual(DATED);
    const marked = await run(eventAvailability(W, [LISTING]));
    expect(marked.get(LISTING)!.map((event) => event.eventName)).toEqual(DATED);
  });

  it("the events an enquiry offers to send", async () => {
    expect(named((await run(offerDetails(W))).events)).toEqual(DATED);
  });
});
