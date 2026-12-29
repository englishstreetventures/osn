import { describe, it, expect } from "bun:test";

import { BOOTSTRAP_WEDDING_ID, families, guests, imports, removedHouseholds } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding } from "../../src/db/setup";
import type { ParsedFamily } from "../../src/schemas/import";
import {
  BEFORE_IMAGE_RETENTION,
  captureBeforeImage,
  pruneBeforeImages,
} from "../../src/services/checkpoint";
import { applyImport, diffAgainstDb } from "../../src/services/import";
import { R2Service, createR2Stub, storeUpload } from "../../src/services/r2-imports";
import { parseEventsCsv, parseGuestsCsv } from "../../src/services/spreadsheet";
import { boundParameterCount, recordStatements } from "../test-helpers";
import { insertWedding } from "../test-helpers/wedding";

const EVENTS = [
  "Event Name,Start,End,Timezone,Location,Address,Dress Code Description,Dress Code Palette,Pinterest URL,Maps URL",
  "Mehndi,2026-09-18T16:00:00+10:00,2026-09-18T22:00:00+10:00,Australia/Sydney,Home,12 Banksia,Bright,,,",
].join("\n");

const GUESTS = [
  "Family ID,Family Name,Guest First Name,Guest Last Name,Mehndi",
  "1,Testfamily,Ada,Testfamily,yes",
].join("\n");

type TestLayer = Layer.Layer<DbService | R2Service>;

function makeLayer(): {
  db: ReturnType<typeof createDb>;
  r2: ReturnType<typeof createR2Stub>;
  layer: TestLayer;
} {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  const r2 = createR2Stub();
  const layer = Layer.merge(Layer.succeed(DbService, db), Layer.succeed(R2Service, r2));
  return { db, r2, layer };
}

async function applyWithCheckpoint(
  db: ReturnType<typeof createDb>,
  r2: ReturnType<typeof createR2Stub>,
  layer: TestLayer,
  importId: string,
  eventsCsv: string,
  guestsCsv: string,
  uploadedAt: number,
): Promise<void> {
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* storeUpload(eventsCsv, guestsCsv, importId);
      const ev = yield* parseEventsCsv(eventsCsv);
      const fam = (yield* parseGuestsCsv(guestsCsv, ev)) as ParsedFamily[];
      const plan = yield* diffAgainstDb(ev, fam, BOOTSTRAP_WEDDING_ID);

      const before = yield* captureBeforeImage(
        importId,
        BOOTSTRAP_WEDDING_ID,
        "both",
        Temporal.Now.instant().epochMilliseconds,
      );
      yield* applyImport(importId, plan, BOOTSTRAP_WEDDING_ID);
      const database = yield* DbService;
      database
        .insert(imports)
        .values({
          id: importId,
          weddingId: BOOTSTRAP_WEDDING_ID,
          uploadedAt,
          format: "csv",
          eventsR2Key: `imports/${importId}/events.csv`,
          guestsR2Key: `imports/${importId}/guests.csv`,
          summary: "{}",
          status: "applied",
          appliedAt: uploadedAt,
          beforeEventsR2Key: before.eventsKey,
          beforeGuestsR2Key: before.guestsKey,
        })
        .run();
      yield* pruneBeforeImages(BOOTSTRAP_WEDDING_ID, r2);
    }).pipe(Effect.provide(layer)),
  );
}

describe("captureBeforeImage", () => {
  it("stores the current state at full fidelity under the before/ prefix", async () => {
    const { db, r2, layer } = makeLayer();
    await applyWithCheckpoint(db, r2, layer, "imp-1", EVENTS, GUESTS, 1_000);

    const [fam] = db
      .select({ publicId: families.publicId })
      .from(families)
      .where(eq(families.weddingId, BOOTSTRAP_WEDDING_ID))
      .all();
    await applyWithCheckpoint(db, r2, layer, "imp-2", EVENTS, GUESTS, 2_000);

    const beforeGuests = r2._store.get("imports/imp-2/before/guests.csv")!;
    expect(beforeGuests).toBeDefined();
    expect(
      beforeGuests
        .split("\r\n")[0]!
        .endsWith(",Family Code,Guest ID,Family Source,Guest Source,Guest Email Record"),
    ).toBe(true);
    expect(beforeGuests).toContain(fam!.publicId);
  });

  it("records the before-keys on the change row", async () => {
    const { db, r2, layer } = makeLayer();
    await applyWithCheckpoint(db, r2, layer, "imp-1", EVENTS, GUESTS, 1_000);
    const [row] = db.select().from(imports).where(eq(imports.id, "imp-1")).all();
    expect(row!.beforeEventsR2Key).toBe("imports/imp-1/before/events.csv");
    expect(row!.beforeGuestsR2Key).toBe("imports/imp-1/before/guests.csv");
    expect(row!.kind).toBe("import");
  });
});

describe("pruneBeforeImages", () => {
  it(`keeps exactly the ${BEFORE_IMAGE_RETENTION} most-recent before-images and reaps the rest`, async () => {
    const { db, r2, layer } = makeLayer();

    const total = BEFORE_IMAGE_RETENTION + 3;
    for (let i = 1; i <= total; i++) {
      // eslint-disable-next-line no-await-in-loop -- sequential apply is the scenario
      await applyWithCheckpoint(db, r2, layer, `imp-${i}`, EVENTS, GUESTS, i * 1_000);
    }

    const rows = db.select().from(imports).where(eq(imports.weddingId, BOOTSTRAP_WEDDING_ID)).all();
    const withImage = rows.filter((r) => r.beforeEventsR2Key !== null);
    expect(withImage).toHaveLength(BEFORE_IMAGE_RETENTION);
    expect(rows).toHaveLength(total);

    const oldest = rows.toSorted((a, b) => a.uploadedAt - b.uploadedAt).slice(0, 3);
    for (const r of oldest) {
      expect(r.beforeEventsR2Key).toBeNull();
      expect(r.beforeGuestsR2Key).toBeNull();
    }

    for (let i = 1; i <= 3; i++) {
      expect(r2._store.get(`imports/imp-${i}/before/events.csv`)).toBeUndefined();
      expect(r2._store.get(`imports/imp-${i}/before/guests.csv`)).toBeUndefined();
    }
    expect(r2._store.get(`imports/imp-${total}/before/events.csv`)).toBeDefined();
  });

  it("NULLs the keys even when the R2 bucket binding is absent (orphaned)", async () => {
    const { db, r2, layer } = makeLayer();
    const total = BEFORE_IMAGE_RETENTION + 1;
    for (let i = 1; i <= total; i++) {
      // eslint-disable-next-line no-await-in-loop
      await applyWithCheckpoint(db, r2, layer, `imp-${i}`, EVENTS, GUESTS, i * 1_000);
    }
    await Effect.runPromise(
      pruneBeforeImages(BOOTSTRAP_WEDDING_ID, undefined).pipe(Effect.provide(layer)),
    );
    const [oldest] = db.select().from(imports).where(eq(imports.id, "imp-1")).all();
    expect(oldest!.beforeEventsR2Key).toBeNull();
    expect(db.select().from(guests).all().length).toBeGreaterThan(0);
  });
});

describe("pruneBeforeImages — a long backlog of stale before-images", () => {
  it("binds the stale import ids as one parameter, however many there are", async () => {
    const { db, layer } = makeLayer();
    const total = BEFORE_IMAGE_RETENTION + 120;
    for (let i = 1; i <= total; i++) {
      db.insert(imports)
        .values({
          id: `imp-backlog-${i}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          uploadedAt: i * 1_000,
          format: "csv",
          eventsR2Key: `imports/imp-backlog-${i}/events.csv`,
          guestsR2Key: `imports/imp-backlog-${i}/guests.csv`,
          summary: "{}",
          status: "applied",
          beforeEventsR2Key: `imports/imp-backlog-${i}/before/events.csv`,
          beforeGuestsR2Key: `imports/imp-backlog-${i}/before/guests.csv`,
        })
        .run();
    }

    const statements = recordStatements(db);
    await Effect.runPromise(
      pruneBeforeImages(BOOTSTRAP_WEDDING_ID, undefined).pipe(Effect.provide(layer)),
    );

    const kept = db
      .select()
      .from(imports)
      .all()
      .filter((r) => r.beforeEventsR2Key !== null);
    expect(kept).toHaveLength(BEFORE_IMAGE_RETENTION);
    const writes = statements.filter((s) => s.sql.startsWith('update "imports"'));
    expect(writes).toHaveLength(1);
    expect(boundParameterCount(writes[0]!.sql)).toBe(3);
  });
});

describe("pruneBeforeImages — the codes of deleted households", () => {
  const HOUR = 3_600_000;
  const base = Math.floor(Temporal.Now.instant().epochMilliseconds / 1_000) * 1_000 - 48 * HOUR;

  function change(
    db: ReturnType<typeof createDb>,
    id: string,
    uploadedAt: number,
    more: { scope?: "events" | "guests"; status?: "applied" | "reverted" } = {},
  ) {
    db.insert(imports)
      .values({
        id,
        weddingId: BOOTSTRAP_WEDDING_ID,
        uploadedAt,
        format: "csv",
        eventsR2Key: "",
        guestsR2Key: "",
        summary: JSON.stringify({ scope: more.scope ?? "guests" }),
        status: more.status ?? "applied",
        beforeEventsR2Key: `imports/${id}/before/events.csv`,
        beforeGuestsR2Key: `imports/${id}/before/guests.csv`,
      })
      .run();
  }
  function gone(
    db: ReturnType<typeof createDb>,
    id: string,
    removedAt: number,
    weddingId?: string,
  ) {
    const at = Temporal.Instant.fromEpochMilliseconds(removedAt);
    db.insert(removedHouseholds)
      .values({
        weddingId: weddingId ?? BOOTSTRAP_WEDDING_ID,
        publicId: `CODE-${id}`,
        householdId: id,
        nameKey: id,
        createdAt: at,
        removedAt: at,
      })
      .run();
  }
  const left = (db: ReturnType<typeof createDb>) =>
    db
      .select({ id: removedHouseholds.householdId })
      .from(removedHouseholds)
      .all()
      .map(({ id }) => id)
      .toSorted();
  const prune = (layer: TestLayer) =>
    Effect.runPromise(
      pruneBeforeImages(BOOTSTRAP_WEDDING_ID, undefined).pipe(Effect.provide(layer)),
    );

  it("go once no change kept is as old as the delete, whatever the event changes' ages", async () => {
    const { db, layer } = makeLayer();
    insertWedding(db, { id: "w_else", slug: "else", displayName: "Else", owners: ["usr_else"] });
    change(db, "events_old", base - HOUR, { scope: "events" });
    for (let i = 0; i <= BEFORE_IMAGE_RETENTION; i += 1)
      change(db, `chg_${i}`, base + i * HOUR + 400);
    gone(db, "of_the_dropped", base + HOUR - 1_000);
    gone(db, "of_the_oldest_kept", base + HOUR);
    gone(db, "late", base + 5 * HOUR);
    gone(db, "elsewhere", base - HOUR, "w_else");
    await prune(layer);
    expect(left(db)).toEqual(["elsewhere", "late", "of_the_oldest_kept"]);
  });

  it("stay for an hour when no change is kept, for one being saved now", async () => {
    const { db, layer } = makeLayer();
    change(db, "undone", base, { status: "reverted" });
    gone(db, "old", base);
    gone(db, "just_now", Temporal.Now.instant().epochMilliseconds - 60_000);
    await prune(layer);
    expect(left(db)).toEqual(["just_now"]);
  });
});
