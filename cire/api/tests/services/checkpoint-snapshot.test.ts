import { describe, expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, events, families, guestEvents, guests } from "@cire/db";
import { ORGANISER_EMAIL_ATTESTATION } from "@cire/guest-email";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { ChangeScope } from "../../src/schemas/import";
import { captureBeforeImage } from "../../src/services/checkpoint";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { R2Service, createR2Stub } from "../../src/services/r2-imports";
import { parseEventsCsv, parseGuestsCsv } from "../../src/services/spreadsheet";
import { stateExportService } from "../../src/services/state-export";
import { recordStatements } from "../test-helpers";

const EVENTS = [
  "Event Name,Start,Timezone",
  "Mehndi,2026-09-18T16:00,Australia/Sydney",
  "Guest Email,2026-09-20T18:00,Australia/Sydney",
].join("\n");
const GUESTS = [
  "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi",
  "1,Testfamily,Ada,Testfamily,yes",
  "1,Testfamily,Bo,Testfamily,yes",
].join("\n");

const FULL_HEADER =
  "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Guest Email,Mehndi,Guest Email," +
  "Family Code,Guest ID,Family Source,Guest Source,Guest Email Record";
const SCHEDULE_HEADER =
  "Family ID,Family Name,Guest First Name,Guest Last Name,Guest Nickname,Mehndi,Guest Email," +
  "Guest ID,Family Source,Guest Source";

async function build() {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const layer = Layer.merge(Layer.succeed(DbService, db), Layer.succeed(R2Service, r2));
  const run = <A>(effect: Effect.Effect<A, unknown, DbService | R2Service>) =>
    Effect.runPromise(effect.pipe(Effect.provide(layer)));
  await run(
    Effect.gen(function* () {
      const parsed = yield* parseEventsCsv(EVENTS);
      const wanted = yield* parseGuestsCsv(GUESTS, parsed);
      yield* applyImport(
        "seed",
        yield* diffAgainstDb(parsed, wanted, BOOTSTRAP_WEDDING_ID),
        BOOTSTRAP_WEDDING_ID,
      );
    }),
  );
  const ada = db.select().from(guests).where(eq(guests.firstName, "Ada")).get()!;
  db.update(guests)
    .set({
      email: "ada@example.com",
      emailSource: "organiser_attested",
      emailConsentAt: Temporal.Instant.from("2026-08-01T00:00:00Z"),
      emailConsentVersion: ORGANISER_EMAIL_ATTESTATION.version,
      emailAttestedByOsnProfileId: "usr_dev_bootstrap_owner",
    })
    .where(eq(guests.id, ada.id))
    .run();
  const guestEmailEvent = db.select().from(events).where(eq(events.name, "Guest Email")).get()!;
  db.insert(guestEvents).values({ guestId: ada.id, eventId: guestEmailEvent.id }).run();
  const capture = async (scope: ChangeScope) => {
    const keys = await run(
      captureBeforeImage(
        `chg-${scope}`,
        BOOTSTRAP_WEDDING_ID,
        scope,
        Temporal.Now.instant().epochMilliseconds,
      ),
    );
    return { events: r2._store.get(keys.eventsKey)!, guests: r2._store.get(keys.guestsKey)! };
  };
  return { db, run, capture, ada };
}

describe("captureBeforeImage, by the change's scope", () => {
  it("leaves the address, its record and the household code out of an events change", async () => {
    const { capture, db } = await build();
    const sheet = (await capture("events")).guests;
    expect(sheet.split("\r\n")[0]).toBe(SCHEDULE_HEADER);
    expect(sheet).not.toContain("ada@example.com");
    expect(sheet).not.toContain(ORGANISER_EMAIL_ATTESTATION.version);
    for (const { publicId } of db.select().from(families).all()) {
      expect(sheet).not.toContain(publicId);
    }
  });

  it.each(["guests", "both"] as const)("keeps all three for a %s change", async (scope) => {
    const { capture, db } = await build();
    const sheet = (await capture(scope)).guests;
    expect(sheet.split("\r\n")[0]).toBe(FULL_HEADER);
    expect(sheet).toContain("ada@example.com");
    expect(sheet).toContain(ORGANISER_EMAIL_ATTESTATION.version);
    expect(sheet).toContain(db.select().from(families).get()!.publicId);
  });

  it("leaves the ID a guest has from another service out of an events change, and nothing else", async () => {
    const { capture, db, ada } = await build();
    db.update(guests).set({ externalId: "wjid-ada" }).where(eq(guests.id, ada.id)).run();
    const header = (sheet: string) => sheet.split("\r\n")[0];
    const schedule = (await capture("events")).guests;
    expect(header(schedule)).toBe(SCHEDULE_HEADER);
    expect(schedule).not.toContain("wjid-ada");
    const both = (await capture("both")).guests;
    expect(header(both)).toBe(`${FULL_HEADER},Guest External ID`);
    expect(both).toContain("wjid-ada");
  });

  it("writes the sheets the exports write, from one read of events, households and invitations", async () => {
    const { capture, db, run } = await build();
    const exported = await run(
      Effect.all({
        events: stateExportService.eventsCsv(BOOTSTRAP_WEDDING_ID, "snapshot"),
        guests: stateExportService.guestsCsv(BOOTSTRAP_WEDDING_ID, "snapshot"),
      }),
    );
    const statements = recordStatements(db);
    expect(await capture("both")).toEqual(exported);
    expect(statements).toHaveLength(3);
    expect(statements.filter(({ sql }) => /from "events"/.test(sql))).toHaveLength(1);
  });
});

describe("reading an events change's guests sheet back", () => {
  it("reads the attendance of an event called Guest Email, and no address", async () => {
    const { capture, run, ada } = await build();
    const sheets = await capture("events");
    const read = await run(
      Effect.gen(function* () {
        const parsed = yield* parseEventsCsv(sheets.events, { snapshot: true });
        return yield* parseGuestsCsv(sheets.guests, parsed, { snapshot: true });
      }),
    );
    const people = read.flatMap((family) => family.guests);
    expect(people).toHaveLength(2);
    expect(people.find(({ id }) => id === ada.id)?.eventNames).toEqual(["Mehndi", "Guest Email"]);
    for (const guest of people) {
      expect(guest).not.toHaveProperty("email");
      expect(guest).not.toHaveProperty("emailRecord");
    }
    for (const family of read) expect(family).not.toHaveProperty("publicId");
  });

  it("tells the address from the attendance in a sheet that holds both columns", async () => {
    const { capture, run, ada } = await build();
    const sheets = await capture("both");
    const read = await run(
      Effect.gen(function* () {
        const parsed = yield* parseEventsCsv(sheets.events, { snapshot: true });
        return yield* parseGuestsCsv(sheets.guests, parsed, { snapshot: true });
      }),
    );
    expect(read.flatMap((f) => f.guests).find(({ id }) => id === ada.id)).toMatchObject({
      email: "ada@example.com",
      eventNames: ["Mehndi", "Guest Email"],
    });
  });
});
