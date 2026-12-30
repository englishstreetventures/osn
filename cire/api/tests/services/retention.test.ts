import { describe, it, expect } from "bun:test";

import {
  weddings,
  emailConfirmationAsks,
  emailSuppressions,
  families,
  guestCommsLog,
  guests,
  guestEvents,
  events,
  removedHouseholds,
  rsvps,
  rsvpAnswers,
  rsvpHouseholdAnswers,
  rsvpQuestions,
  imports,
  weddingInviteCustomisations,
  registryClaims,
  registryContributions,
  registrySettings,
  registryItems,
  seatingAssignments,
  seatingPlans,
  seatingTables,
  weddingHosts,
} from "@cire/db";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { eq, sql as rawSql } from "drizzle-orm";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { DbService, dbQuery } from "../../src/db";
import { createDb, seedDb, type TestDb } from "../../src/db/setup";
import {
  CIRE_METRICS,
  type GiftSummaryUnmailedReason,
  type GiftSummaryWrittenResult,
} from "../../src/metrics";
import type { DeletableBucket } from "../../src/services/r2-cleanup";
import {
  creationBoundAt,
  creationCutoffSeconds,
  type GiftSummary,
  type GiftSummaryNotice,
  GIFT_SUMMARY_MAX_LISTED,
  GIFT_SUMMARY_STORE_CHUNK_CHARS,
  MAX_LISTED_GIFTS_PER_SWEEP,
  MAX_WEDDINGS_PER_SWEEP,
  packGiftSummaries,
  retentionService,
  RETENTION_AFTER_FINAL_EVENT_MS,
  GIFT_SUMMARY_HOLD_BACK_MS,
} from "../../src/services/retention";
import { weddingsService } from "../../src/services/weddings";
import { TestDbLayer } from "../db/test-layer";
import { beforeStatement, effWith, failStatements, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding } from "../test-helpers/wedding";

const countedYearsFrom = (at: Temporal.Instant, years: number): Temporal.Instant => {
  const day = at.toZonedDateTimeISO("UTC");
  return day
    .with({ day: 1 })
    .add({ years })
    .add({ days: day.day - 1 })
    .toInstant();
};

const withDb = effWith(TestDbLayer);

const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_MS = 365 * DAY_MS;

function createDeleteStub(
  opts: { failKeys?: Set<string>; rejectArray?: boolean; rejectArrayAsync?: boolean } = {},
): DeletableBucket & {
  deleted: Set<string>;
} {
  const deleted = new Set<string>();
  const failKeys = opts.failKeys ?? new Set<string>();
  const removeOne = (key: string) => {
    if (failKeys.has(key)) throw new Error(`forced failure for ${key}`);
    deleted.add(key);
  };
  return {
    deleted,
    delete(keys: string | string[]) {
      if (Array.isArray(keys)) {
        if (opts.rejectArray) throw new Error("array delete unsupported");
        if (opts.rejectArrayAsync) return Promise.reject(new Error("array delete failed"));
        for (const k of keys) removeOne(k);
      } else {
        removeOne(keys);
      }
      return Promise.resolve();
    },
  };
}

function makeWedding(opts: {
  eventDates: (string | { date: string; openEnded: boolean })[];
  withImport?: boolean;
  withBeforeImage?: boolean;
  withInviteImages?: boolean;
  withEventImage?: boolean;
  openEnded?: boolean;
}): Effect.Effect<
  {
    weddingId: string;
    familyId: string;
    guestId: string;
    rsvpId: string;
    sheetKeys: string[];
    assetKeys: string[];
  },
  never,
  DbService
> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const now = Temporal.Now.instant();
    const weddingId = `wed_${crypto.randomUUID()}`;
    const familyId = crypto.randomUUID();
    const guestId = crypto.randomUUID();
    const rsvpId = crypto.randomUUID();

    insertWedding(db, {
      id: weddingId,
      slug: `slug-${weddingId}`,
      displayName: "Test Wedding",
      createdAt: now,
      updatedAt: now,
      owners: ["usr_test"],
    });

    db.insert(families)
      .values({
        id: familyId,
        weddingId,
        publicId: `PUB-${weddingId}`,
        familyName: "Smith",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(guests)
      .values({
        id: guestId,
        familyId,
        firstName: "Alex",
        lastName: "Smith",
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const assetKeys: string[] = [];
    opts.eventDates.forEach((entry, i) => {
      const date = typeof entry === "string" ? entry : entry.date;
      const openEnded = typeof entry === "string" ? (opts.openEnded ?? false) : entry.openEnded;
      const eventImageKey =
        opts.withEventImage && i === 0 ? `assets/${weddingId}/event-${crypto.randomUUID()}` : null;
      if (eventImageKey) assetKeys.push(eventImageKey);
      db.insert(events)
        .values({
          id: `${weddingId}-ev-${i}`,
          weddingId,
          slug: `${weddingId}-ev-${i}`,
          name: `Event ${i}`,
          startAt: `${date}T10:00:00+11:00`,
          endAt: openEnded ? "" : `${date}T12:00:00+11:00`,
          timezone: "Australia/Sydney",
          eventImageKey,
        })
        .run();
    });

    if (opts.withInviteImages) {
      const heroKey = `assets/${weddingId}/hero-${crypto.randomUUID()}`;
      const storyKey = `assets/${weddingId}/story-${crypto.randomUUID()}`;
      assetKeys.push(heroKey, storyKey);
      db.insert(weddingInviteCustomisations)
        .values({
          weddingId,
          heroImageKey: heroKey,
          storyImageKey: storyKey,
          updatedAt: now,
        })
        .run();
    }

    const firstEventId = opts.eventDates.length > 0 ? `${weddingId}-ev-0` : undefined;
    if (firstEventId) {
      db.insert(rsvps)
        .values({
          id: rsvpId,
          guestId,
          eventId: firstEventId,
          status: "attending",
          dietary: "nut allergy",
          dietaryConsentAt: now,
          dietaryConsentVersion: "v1",
          createdAt: now,
        })
        .run();
      for (let i = 0; i < opts.eventDates.length; i++) {
        db.insert(guestEvents)
          .values({ guestId, eventId: `${weddingId}-ev-${i}` })
          .run();
      }
    }

    const sheetKeys: string[] = [];
    if (opts.withImport) {
      const eventsR2Key = `imports/${weddingId}/events.csv`;
      const guestsR2Key = `imports/${weddingId}/guests.csv`;
      sheetKeys.push(eventsR2Key, guestsR2Key);
      const beforeEventsR2Key = opts.withBeforeImage
        ? `imports/${weddingId}/before/events.csv`
        : null;
      const beforeGuestsR2Key = opts.withBeforeImage
        ? `imports/${weddingId}/before/guests.csv`
        : null;
      if (beforeEventsR2Key && beforeGuestsR2Key) {
        sheetKeys.push(beforeEventsR2Key, beforeGuestsR2Key);
      }
      db.insert(imports)
        .values({
          id: crypto.randomUUID(),
          weddingId,
          uploadedAt: now.epochMilliseconds,
          format: "csv",
          eventsR2Key,
          guestsR2Key,
          beforeEventsR2Key,
          beforeGuestsR2Key,
          summary: "{}",
          status: "applied",
        })
        .run();
    }

    return { weddingId, familyId, guestId, rsvpId, sheetKeys, assetKeys };
  });
}

function freshDb(): TestDb {
  const db = createDb(":memory:");
  seedDb(db);
  return db;
}

const runOn = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

const GIFT_STAMP = Temporal.Instant.from("2025-05-11T00:00:00.000Z");

function addGift(
  weddingId: string,
  familyId: string,
  opts: { amountMinor?: number; currency?: string; at?: Temporal.Instant } = {},
): Effect.Effect<void, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const at = opts.at ?? GIFT_STAMP;
    db.insert(registryContributions)
      .values({
        id: `rct_${crypto.randomUUID()}`,
        weddingId,
        itemId: null,
        familyId,
        status: "succeeded",
        amountMinor: opts.amountMinor ?? 5_000,
        currency: opts.currency ?? "AUD",
        stripeCheckoutSessionId: `cs_${crypto.randomUUID()}`,
        createdAt: at,
        updatedAt: at,
      })
      .run();
  });
}

function makeGiftedWedding(
  eventDate: string,
  opts: { withImport?: boolean; amountMinor?: number } = {},
): ReturnType<typeof makeWedding> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const wedding = yield* makeWedding({ eventDates: [eventDate], withImport: opts.withImport });
    db.insert(registrySettings)
      .values({
        weddingId: wedding.weddingId,
        published: true,
        createdAt: GIFT_STAMP,
        updatedAt: GIFT_STAMP,
      })
      .run();
    yield* addGift(wedding.weddingId, wedding.familyId, { amountMinor: opts.amountMinor });
    return wedding;
  });
}

interface StoredTimes {
  startAt: string;
  endAt: string;
}

function makeWeddingWithTimes(
  db: TestDb,
  times: readonly StoredTimes[],
  createdAt: Temporal.Instant = Temporal.Now.instant(),
): { weddingId: string; familyId: string; guestId: string } {
  const now = Temporal.Now.instant();
  const weddingId = `wed_${crypto.randomUUID()}`;
  const familyId = crypto.randomUUID();
  const guestId = crypto.randomUUID();
  insertWedding(db, {
    id: weddingId,
    slug: `slug-${weddingId}`,
    displayName: "Test Wedding",
    createdAt,
    updatedAt: createdAt,
    owners: ["usr_test"],
  });
  db.insert(families)
    .values({
      id: familyId,
      weddingId,
      publicId: `PUB-${weddingId}`,
      familyName: "Smith",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(guests)
    .values({
      id: guestId,
      familyId,
      firstName: "Alex",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  times.forEach(({ startAt, endAt }, i) => {
    db.insert(events)
      .values({
        id: `${weddingId}-ev-${i}`,
        weddingId,
        slug: `${weddingId}-ev-${i}`,
        name: `Event ${i}`,
        startAt,
        endAt,
        timezone: "Australia/Sydney",
      })
      .run();
  });
  return { weddingId, familyId, guestId };
}

const undatedLines = (logs: string): string[] =>
  logs.split("\n").filter((line) => line.includes("kept weddings it cannot date"));

const createdBoundLines = (logs: string): string[] =>
  logs.split("\n").filter((line) => line.includes("three years after they were created"));

const noEventLines = (logs: string): string[] =>
  logs.split("\n").filter((line) => line.includes("deleted weddings that have no events"));

const guestCount = (db: TestDb, guestId: string): number =>
  db.select().from(guests).where(eq(guests.id, guestId)).all().length;

const familyCount = (db: TestDb, weddingId: string): number =>
  db.select().from(families).where(eq(families.weddingId, weddingId)).all().length;

const importsLeft = (db: TestDb, weddingId: string): number =>
  db.select().from(imports).where(eq(imports.weddingId, weddingId)).all().length;

const contributionCount = (db: TestDb, weddingId: string): number =>
  db
    .select()
    .from(registryContributions)
    .where(eq(registryContributions.weddingId, weddingId))
    .all().length;

const storedSummary = (db: TestDb, weddingId: string): string | null =>
  db
    .select({ json: registrySettings.giftSummaryJson })
    .from(registrySettings)
    .where(eq(registrySettings.weddingId, weddingId))
    .get()?.json ?? null;

const written = (result: GiftSummaryWrittenResult) =>
  counterValue(CIRE_METRICS.giftSummaryWritten, { result });

const unmailed = (reason: GiftSummaryUnmailedReason) =>
  counterValue(CIRE_METRICS.giftSummaryUnmailed, { reason });

const undelivered = (logs: string): string[] =>
  logs.split("\n").filter((line) => line.includes("gift summary notices not delivered"));

const SWEEP_AT = Temporal.Instant.from("2026-06-17T04:00:00.000Z");

describe("RETENTION_AFTER_FINAL_EVENT_MS", () => {
  it("is exactly 365 days in milliseconds", () => {
    expect(RETENTION_AFTER_FINAL_EVENT_MS).toBe(YEAR_MS);
  });
});

describe("retentionService.sweepExpiredGuestData", () => {
  it("deletes the swept households' seats without the cascade, and keeps the tables", async () => {
    const db = freshDb();
    const { weddingId, guestId } = await runOn(
      db,
      makeWedding({ eventDates: ["2025-04-01", "2025-05-10"] }),
    );
    const now = Temporal.Now.instant();
    const seatOne = (wedding: string, eventId: string, guest: string, key: string) => {
      db.insert(seatingPlans)
        .values({
          id: `spl_${key}`,
          weddingId: wedding,
          eventId,
          name: "Plan 1",
          selected: true,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(seatingTables)
        .values({
          id: `stb_${key}`,
          weddingId: wedding,
          eventId,
          planId: `spl_${key}`,
          name: "Table 1",
          capacity: 8,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(seatingAssignments)
        .values({
          tableId: `stb_${key}`,
          planId: `spl_${key}`,
          eventId,
          guestId: guest,
          createdAt: now,
        })
        .run();
    };
    seatOne(weddingId, `${weddingId}-ev-0`, guestId, "kept");
    const live = await runOn(db, makeWedding({ eventDates: ["2027-01-10"] }));
    seatOne(live.weddingId, `${live.weddingId}-ev-0`, live.guestId, "live");
    db.$client.exec("PRAGMA foreign_keys = OFF;");

    expect(await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT))).toBe(1);
    expect(
      db.select({ tableId: seatingAssignments.tableId }).from(seatingAssignments).all(),
    ).toEqual([{ tableId: "stb_live" }]);
    expect(
      db
        .select({ id: seatingTables.id })
        .from(seatingTables)
        .all()
        .map((t) => t.id)
        .toSorted(),
    ).toEqual(["stb_kept", "stb_live"]);
    expect(
      db
        .select({ id: seatingPlans.id })
        .from(seatingPlans)
        .all()
        .map((p) => p.id)
        .toSorted(),
    ).toEqual(["spl_kept", "spl_live"]);
  });

  it("deletes the swept households' RSVP answers without the cascade, before the replies behind them, and keeps the questions", async () => {
    const db = freshDb();
    const now = Temporal.Now.instant();
    const answerBoth = (wedding: { weddingId: string; familyId: string; guestId: string }) => {
      const { weddingId, familyId, guestId } = wedding;
      const eventId = `${weddingId}-ev-0`;
      for (const scope of ["person", "household"] as const) {
        db.insert(rsvpQuestions)
          .values({
            id: `rq_${scope}_${weddingId}`,
            weddingId,
            eventId,
            kind: "text",
            scope,
            prompt: "Song?",
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }
      const answered = { eventId, textValue: "Waterloo", updatedAt: now };
      db.insert(rsvpAnswers)
        .values({
          questionId: `rq_person_${weddingId}`,
          guestId,
          answeredBy: "guest",
          ...answered,
        })
        .run();
      db.insert(rsvpHouseholdAnswers)
        .values({
          questionId: `rq_household_${weddingId}`,
          familyId,
          answeredBy: "household",
          ...answered,
        })
        .run();
    };
    const gone = await runOn(db, makeWedding({ eventDates: ["2025-05-10"] }));
    const live = await runOn(db, makeWedding({ eventDates: ["2027-01-10"] }));
    answerBoth(gone);
    answerBoth(live);
    for (const { weddingId } of [gone, live]) {
      const removedAt = Temporal.Now.instant();
      db.insert(removedHouseholds)
        .values({
          weddingId,
          publicId: `GONE-${weddingId}`,
          householdId: `gone_${weddingId}`,
          nameKey: "gone",
          createdAt: removedAt,
          removedAt,
        })
        .run();
    }
    db.$client.exec("PRAGMA foreign_keys = OFF;");
    const statements = recordStatements(db);

    expect(await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT))).toBe(1);
    const deletes = statements
      .map((s) => /^delete from "(rsvp\w*)"/.exec(s.sql)?.[1])
      .filter((table) => table !== undefined);
    expect(deletes).toEqual(["rsvp_answers", "rsvp_household_answers", "rsvps"]);
    expect(db.select({ guestId: rsvpAnswers.guestId }).from(rsvpAnswers).all()).toEqual([
      { guestId: live.guestId },
    ]);
    expect(
      db.select({ familyId: rsvpHouseholdAnswers.familyId }).from(rsvpHouseholdAnswers).all(),
    ).toEqual([{ familyId: live.familyId }]);
    expect(db.select({ id: rsvpQuestions.id }).from(rsvpQuestions).all()).toHaveLength(4);
    expect(
      db.select({ weddingId: removedHouseholds.weddingId }).from(removedHouseholds).all(),
    ).toEqual([{ weddingId: live.weddingId }]);
  });

  it("deletes an expired wedding's email suppressions, households or not, and keeps a live wedding's", async () => {
    const db = freshDb();
    const now = Temporal.Now.instant();
    const suppress = (weddingId: string, guestId: string | null) =>
      db
        .insert(emailSuppressions)
        .values({
          id: crypto.randomUUID(),
          weddingId,
          emailHash: `hash-${weddingId}`,
          guestId,
          reason: "guest_removed",
          createdAt: now,
        })
        .run();
    const withHousehold = await runOn(db, makeWedding({ eventDates: ["2025-04-01"] }));
    suppress(withHousehold.weddingId, withHousehold.guestId);
    const emptied = await runOn(db, makeWedding({ eventDates: ["2025-04-01"] }));
    suppress(emptied.weddingId, null);
    db.delete(families).where(eq(families.id, emptied.familyId)).run();
    const live = await runOn(db, makeWedding({ eventDates: ["2027-01-10"] }));
    suppress(live.weddingId, live.guestId);

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    expect(
      db
        .select({ weddingId: emailSuppressions.weddingId })
        .from(emailSuppressions)
        .all()
        .map((r) => r.weddingId),
    ).toEqual([live.weddingId]);
  });

  it("S1 S2 deletes an expired wedding's comms log and asks, one holding only asks included, and keeps a live wedding's", async () => {
    const db = freshDb();
    const now = Temporal.Now.instant();
    const ask = (weddingId: string) =>
      db
        .insert(emailConfirmationAsks)
        .values({
          weddingId,
          mailboxHash: `hash-${weddingId}`,
          requests: 1,
          requestedAt: now,
        })
        .run();
    const comms = (weddingId: string, guestId: string | null) => {
      ask(weddingId);
      if (guestId) {
        db.insert(guestCommsLog)
          .values({
            id: crypto.randomUUID(),
            weddingId,
            guestId,
            kind: "save_the_date",
            result: "sent",
            createdAt: now,
          })
          .run();
      }
    };
    const expired = await runOn(db, makeWedding({ eventDates: ["2025-04-01"] }));
    comms(expired.weddingId, expired.guestId);
    const bare = await runOn(db, makeWedding({ eventDates: ["2025-04-01"] }));
    ask(bare.weddingId);
    db.delete(families).where(eq(families.id, bare.familyId)).run();
    const live = await runOn(db, makeWedding({ eventDates: ["2027-01-10"] }));
    comms(live.weddingId, live.guestId);

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    expect(
      db
        .select({ weddingId: emailConfirmationAsks.weddingId })
        .from(emailConfirmationAsks)
        .all()
        .map((r) => r.weddingId),
    ).toEqual([live.weddingId]);
    expect(
      db
        .select({ weddingId: guestCommsLog.weddingId })
        .from(guestCommsLog)
        .all()
        .map((r) => r.weddingId),
    ).toEqual([live.weddingId]);
  });

  it(
    "deletes guests + rsvps for a wedding whose final event is >1 year before now",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId, familyId, guestId, rsvpId } = yield* makeWedding({
          eventDates: ["2025-04-01", "2025-05-10"],
        });

        const deleted = yield* retentionService.sweepExpiredGuestData(now);
        expect(deleted).toBe(1);

        const guestRows = yield* dbQuery(() =>
          db.select().from(guests).where(eq(guests.id, guestId)).all(),
        );
        expect(guestRows.length).toBe(0);
        const rsvpRows = yield* dbQuery(() =>
          db.select().from(rsvps).where(eq(rsvps.id, rsvpId)).all(),
        );
        expect(rsvpRows.length).toBe(0);
        const linkRows = yield* dbQuery(() =>
          db.select().from(guestEvents).where(eq(guestEvents.guestId, guestId)).all(),
        );
        expect(linkRows.length).toBe(0);
        const famRows = yield* dbQuery(() =>
          db.select().from(families).where(eq(families.id, familyId)).all(),
        );
        expect(famRows.length).toBe(0);
        const evRows = yield* dbQuery(() =>
          db.select().from(events).where(eq(events.weddingId, weddingId)).all(),
        );
        expect(evRows.length).toBe(2);
        const wedRows = yield* dbQuery(() =>
          db.select().from(weddings).where(eq(weddings.id, weddingId)).all(),
        );
        expect(wedRows.length).toBe(1);
      }),
    ),
  );

  it(
    "sweeps a plus-one with their household",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { familyId, guestId } = yield* makeWedding({ eventDates: ["2025-04-01"] });
        const at = Temporal.Now.instant();
        yield* dbQuery(() =>
          db
            .insert(guests)
            .values({
              id: `${guestId}_plus`,
              familyId,
              firstName: "Sam",
              source: "manual",
              plusOneOfGuestId: guestId,
              createdAt: at,
              updatedAt: at,
            })
            .run(),
        );

        yield* retentionService.sweepExpiredGuestData(now);
        const left = yield* dbQuery(() =>
          db.select().from(guests).where(eq(guests.familyId, familyId)).all(),
        );
        expect(left).toEqual([]);
      }),
    ),
  );

  it("takes the longest-overdue weddings first when the cohort is over the per-run cap, and the rest on the next run, then a wedding due by its creation, ahead of a wedding it cannot date, which it still counts", async () => {
    const db = freshDb();
    const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
    const day = 24 * 60 * 60 * 1000;
    const start = Temporal.Instant.from("2023-01-01T00:00:00.000Z").epochMilliseconds;

    const seeded = await runOn(
      db,
      Effect.gen(function* () {
        const out = [];
        for (let i = MAX_WEDDINGS_PER_SWEEP; i >= 0; i--) {
          const date = epochMillisecondsToIso(start + i * day).slice(0, 10);
          out.push(yield* makeWedding({ eventDates: [date] }));
        }
        return out;
      }),
    );
    const newest = seeded[0]!;
    const oldest = seeded[seeded.length - 1]!;
    makeWeddingWithTimes(db, [{ startAt: "TBD by the couple", endAt: "" }]);
    const byCreation = makeWeddingWithTimes(
      db,
      [{ startAt: "TBD by the couple", endAt: "" }],
      Temporal.Instant.from("2022-01-01T00:00:00.000Z"),
    );

    let firstRun: number | undefined;
    const logs = await captureLogs(async () => {
      firstRun = await runOn(db, retentionService.sweepExpiredGuestData(now));
    });
    expect(firstRun).toBe(MAX_WEDDINGS_PER_SWEEP);
    expect(undatedLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
    expect(createdBoundLines(logs)).toEqual([]);
    expect({
      newest: guestCount(db, newest.guestId),
      oldest: guestCount(db, oldest.guestId),
      byCreation: guestCount(db, byCreation.guestId),
    }).toEqual({ newest: 1, oldest: 0, byCreation: 1 });

    expect(await runOn(db, retentionService.sweepExpiredGuestData(now))).toBe(2);
    expect(guestCount(db, newest.guestId)).toBe(0);
    expect(guestCount(db, byCreation.guestId)).toBe(0);
  });

  const TBD_EVENT: readonly StoredTimes[] = [{ startAt: "TBD by the couple", endAt: "" }];
  it.each([
    {
      olderHas: "an event it cannot date",
      newerHas: "one too",
      older: TBD_EVENT,
      newer: TBD_EVENT,
    },
    { olderHas: "no events", newerHas: "an event it cannot date", older: [], newer: TBD_EVENT },
    { olderHas: "an event it cannot date", newerHas: "no events", older: TBD_EVENT, newer: [] },
  ])(
    "takes the weddings due by their creation oldest first, after the weddings the year rule makes due, when the cap leaves room for one: the older with $olderHas, the newer with $newerHas",
    async ({ older: olderTimes, newer: newerTimes }) => {
      const db = freshDb();
      const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
      const day = 24 * 60 * 60 * 1000;
      const start = Temporal.Instant.from("2023-01-01T00:00:00.000Z").epochMilliseconds;
      const dated = await runOn(
        db,
        Effect.gen(function* () {
          const out = [];
          for (let i = 0; i < MAX_WEDDINGS_PER_SWEEP - 1; i++) {
            const date = epochMillisecondsToIso(start + i * day).slice(0, 10);
            out.push(yield* makeWedding({ eventDates: [date] }));
          }
          return out;
        }),
      );
      const newer = makeWeddingWithTimes(
        db,
        newerTimes,
        Temporal.Instant.from("2022-01-01T00:00:00.000Z"),
      );
      const older = makeWeddingWithTimes(
        db,
        olderTimes,
        Temporal.Instant.from("2021-01-01T00:00:00.000Z"),
      );

      expect(await runOn(db, retentionService.sweepExpiredGuestData(now))).toBe(
        MAX_WEDDINGS_PER_SWEEP,
      );

      expect(dated.filter((w) => guestCount(db, w.guestId) > 0)).toEqual([]);
      expect({
        older: guestCount(db, older.guestId),
        newer: guestCount(db, newer.guestId),
      }).toEqual({ older: 0, newer: 1 });
    },
  );

  it("counts and logs a sweep whose cohort read fails", async () => {
    const db = freshDb();
    await runOn(db, makeWedding({ eventDates: ["2025-04-01"] }));
    const before = await counterValue(CIRE_METRICS.guestDataSwept, { result: "error" });
    const fault = failStatements(db, (sql) => sql.includes('from "weddings" left join "events"'));

    let failed = false;
    const logs = await captureLogs(async () => {
      const exit = await Effect.runPromiseExit(
        retentionService.sweepExpiredGuestData(SWEEP_AT).pipe(Effect.provideService(DbService, db)),
      );
      failed = Exit.isFailure(exit);
    });

    expect(fault.failed()).toBe(1);
    expect(failed).toBe(true);
    expect(logs).toContain("guest-data retention sweep failed");
    expect(await counterValue(CIRE_METRICS.guestDataSwept, { result: "error" })).toBe(before + 1);
  });

  const PAST = { startAt: "2025-03-01T10:00:00+11:00", endAt: "2025-03-01T12:00:00+11:00" };
  it.each([
    {
      shape: "a Start that sorts after every date",
      odd: { startAt: "TBD by the couple", endAt: "" },
      stored: ["TBD by the couple"],
    },
    {
      shape: "a Start that sorts before every cutoff",
      odd: { startAt: "1st Nov 2026 at Wattle Grove", endAt: "" },
      stored: ["1st Nov 2026 at Wattle Grove"],
    },
    { shape: "a blank Start and End", odd: { startAt: "", endAt: "" }, stored: [] },
    {
      shape: "a dated Start and an End that sorts after every date",
      odd: { startAt: "2025-04-01T10:00:00+11:00", endAt: "late, after the speeches" },
      stored: ["late, after the speeches"],
    },
    {
      shape: "a dated Start and an End that sorts before every cutoff",
      odd: { startAt: "2025-04-01T10:00:00+11:00", endAt: "1st Nov 2026 at Wattle Grove" },
      stored: ["1st Nov 2026 at Wattle Grove"],
    },
    {
      shape: "a Start whose date follows a space",
      odd: { startAt: " 2025-04-01T10:00:00+11:00", endAt: "" },
      stored: [],
    },
  ])("keeps and counts a wedding with one event holding $shape", async ({ odd, stored }) => {
    const db = freshDb();
    const { weddingId, guestId } = makeWeddingWithTimes(db, [PAST, odd]);

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
    );

    expect(guestCount(db, guestId)).toBe(1);
    expect(undatedLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
    for (const secret of [weddingId, ...stored]) expect(logs).not.toContain(secret);
  });

  it("keeps and counts a young wedding it cannot date even when a readable event is still ahead", async () => {
    const db = freshDb();
    const { guestId } = makeWeddingWithTimes(db, [
      { startAt: "2027-01-10T10:00:00+11:00", endAt: "" },
      { startAt: "TBD by the couple", endAt: "" },
    ]);

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
    );

    expect(guestCount(db, guestId)).toBe(1);
    expect(undatedLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
  });

  it("does not count a wedding it cannot date that holds no guest data", async () => {
    const db = freshDb();
    const { familyId } = makeWeddingWithTimes(db, [{ startAt: "TBD by the couple", endAt: "" }]);
    db.delete(families).where(eq(families.id, familyId)).run();

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
    );

    expect(undatedLines(logs)).toEqual([]);
  });

  it("deletes a wedding it cannot date three years after it was created, and keeps and counts younger ones", async () => {
    const db = freshDb();
    const createdAt = Temporal.Instant.from("2023-06-16T04:00:00.000Z");
    const old = makeWeddingWithTimes(db, [{ startAt: "TBD by the couple", endAt: "" }], createdAt);
    const youngAt = [
      Temporal.Instant.from("2023-07-17T04:00:00.000Z"),
      Temporal.Instant.from("2023-06-17T05:00:00.000Z"),
      Temporal.Instant.from("2023-06-17T04:00:00.000Z"),
    ];
    const young = youngAt.map((at) =>
      makeWeddingWithTimes(db, [{ startAt: "TBD by the couple", endAt: "" }], at),
    );
    const dated = await runOn(db, makeWedding({ eventDates: ["2025-03-01"] }));

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
    );

    expect(guestCount(db, old.guestId)).toBe(0);
    expect(guestCount(db, dated.guestId)).toBe(0);
    expect(young.map((w) => guestCount(db, w.guestId))).toEqual([1, 1, 1]);
    expect(undatedLines(logs)).toEqual([expect.stringContaining('"weddings":3')]);
    expect(createdBoundLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
    expect(noEventLines(logs)).toEqual([]);
    for (const secret of [
      old.weddingId,
      ...young.map((w) => w.weddingId),
      "TBD by the couple",
      epochMillisecondsToIso(createdAt.epochMilliseconds).slice(0, 10),
      String(Math.floor(createdAt.epochMilliseconds / 1000)),
    ]) {
      expect(logs).not.toContain(secret);
    }
  });

  it.each([
    {
      shape: "a readable event a year and more past",
      readable: { startAt: "2025-03-01T10:00:00+11:00", endAt: "2025-03-01T12:00:00+11:00" },
    },
    {
      shape: "a readable event three months past",
      readable: { startAt: "2026-03-14T10:00:00+11:00", endAt: "2026-03-14T12:00:00+11:00" },
    },
    {
      shape: "a readable event still to come",
      readable: { startAt: "2027-01-10T10:00:00+11:00", endAt: "" },
    },
  ])(
    "deletes a wedding created four years before the run with an event it cannot date and $shape",
    async ({ readable }) => {
      const db = freshDb();
      const { guestId } = makeWeddingWithTimes(
        db,
        [readable, { startAt: "TBD by the couple", endAt: "" }],
        Temporal.Instant.fromEpochMilliseconds(SWEEP_AT.epochMilliseconds - 4 * YEAR_MS),
      );

      const logs = await captureLogs(() =>
        runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
      );

      expect(guestCount(db, guestId)).toBe(0);
      expect(createdBoundLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
    },
  );

  it("keeps a wedding created four years before the run whose dates all read, its final event two months past", async () => {
    const db = freshDb();
    const { guestId } = makeWeddingWithTimes(
      db,
      [{ startAt: "2026-04-15T10:00:00+10:00", endAt: "2026-04-15T12:00:00+10:00" }],
      Temporal.Instant.fromEpochMilliseconds(SWEEP_AT.epochMilliseconds - 4 * YEAR_MS),
    );

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
    );

    expect(guestCount(db, guestId)).toBe(1);
    expect(undatedLines(logs)).toEqual([]);
    expect(createdBoundLines(logs)).toEqual([]);
  });

  it.each([
    {
      shape: "milliseconds",
      stored: Temporal.Instant.from("2022-01-01T00:00:00.000Z").epochMilliseconds,
    },
    { shape: "text", stored: "2022-01-01" },
  ])(
    "keeps and counts a wedding it cannot date whose stored creation time is in $shape",
    async ({ stored }) => {
      const db = freshDb();
      const { weddingId, guestId } = makeWeddingWithTimes(db, [
        { startAt: "TBD by the couple", endAt: "" },
      ]);
      db.run(rawSql`update ${weddings} set created_at = ${stored} where id = ${weddingId}`);

      const logs = await captureLogs(() =>
        runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
      );

      expect(guestCount(db, guestId)).toBe(1);
      expect(undatedLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
      expect(createdBoundLines(logs)).toEqual([]);
    },
  );

  it("deletes a wedding with no events three years after it was created, and keeps younger ones", async () => {
    const db = freshDb();
    const createdAt = Temporal.Instant.from("2023-06-16T04:00:00.000Z");
    const old = makeWeddingWithTimes(db, [], createdAt);
    const young = [
      Temporal.Instant.from("2023-07-17T04:00:00.000Z"),
      Temporal.Instant.from("2023-06-17T05:00:00.000Z"),
      Temporal.Instant.from("2023-06-17T04:00:00.000Z"),
    ].map((at) => makeWeddingWithTimes(db, [], at));
    const undatable = makeWeddingWithTimes(
      db,
      [{ startAt: "TBD by the couple", endAt: "" }],
      Temporal.Instant.from("2023-01-15T00:00:00.000Z"),
    );

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
    );

    expect(guestCount(db, old.guestId)).toBe(0);
    expect(familyCount(db, old.weddingId)).toBe(0);
    expect(guestCount(db, undatable.guestId)).toBe(0);
    expect(young.map((w) => guestCount(db, w.guestId))).toEqual([1, 1, 1]);
    expect(db.select().from(weddings).where(eq(weddings.id, old.weddingId)).all()).toHaveLength(1);
    expect(noEventLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
    expect(createdBoundLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
    expect(undatedLines(logs)).toEqual([]);
    for (const secret of [
      old.weddingId,
      ...young.map((w) => w.weddingId),
      epochMillisecondsToIso(createdAt.epochMilliseconds).slice(0, 10),
      String(Math.floor(createdAt.epochMilliseconds / 1000)),
    ]) {
      expect(logs).not.toContain(secret);
    }
  });

  it.each([
    { shape: "an import", only: "import" as const },
    { shape: "an email opt-out", only: "suppression" as const },
  ])(
    "deletes $shape, the only guest data of a wedding with no events, three years after it was created",
    async ({ only }) => {
      const db = freshDb();
      const sheets = createDeleteStub();
      const wedding = makeWeddingWithTimes(
        db,
        [],
        Temporal.Instant.fromEpochMilliseconds(SWEEP_AT.epochMilliseconds - 4 * YEAR_MS),
      );
      db.delete(guests).where(eq(guests.familyId, wedding.familyId)).run();
      db.delete(families).where(eq(families.id, wedding.familyId)).run();
      const sheetKeys = [
        `imports/${wedding.weddingId}/events.csv`,
        `imports/${wedding.weddingId}/guests.csv`,
      ];
      if (only === "import") {
        db.insert(imports)
          .values({
            id: crypto.randomUUID(),
            weddingId: wedding.weddingId,
            uploadedAt: Temporal.Now.instant().epochMilliseconds,
            format: "csv",
            eventsR2Key: sheetKeys[0]!,
            guestsR2Key: sheetKeys[1]!,
            summary: "{}",
            status: "applied",
          })
          .run();
      } else {
        db.insert(emailSuppressions)
          .values({
            id: crypto.randomUUID(),
            weddingId: wedding.weddingId,
            emailHash: `hash-${wedding.weddingId}`,
            guestId: null,
            reason: "guest_removed",
            createdAt: Temporal.Now.instant(),
          })
          .run();
      }

      const logs = await captureLogs(() =>
        runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT, { sheets })),
      );

      expect(importsLeft(db, wedding.weddingId)).toBe(0);
      expect(
        db
          .select()
          .from(emailSuppressions)
          .where(eq(emailSuppressions.weddingId, wedding.weddingId))
          .all(),
      ).toEqual([]);
      expect([...sheets.deleted].toSorted()).toEqual(only === "import" ? sheetKeys.toSorted() : []);
      expect(noEventLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
    },
  );

  it("does not take a wedding with no events that holds no guest data", async () => {
    const db = freshDb();
    const { familyId } = makeWeddingWithTimes(
      db,
      [],
      Temporal.Instant.fromEpochMilliseconds(SWEEP_AT.epochMilliseconds - 4 * YEAR_MS),
    );
    db.delete(families).where(eq(families.id, familyId)).run();

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
    );

    expect(noEventLines(logs)).toEqual([]);
    expect(undatedLines(logs)).toEqual([]);
  });

  it("keeps a young wedding with no events without counting it, beside a young wedding it cannot date", async () => {
    const db = freshDb();
    const created = Temporal.Instant.from("2025-01-01T00:00:00.000Z");
    const noEvents = makeWeddingWithTimes(db, [], created);
    const undatable = makeWeddingWithTimes(
      db,
      [{ startAt: "TBD by the couple", endAt: "" }],
      created,
    );

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
    );

    expect(guestCount(db, noEvents.guestId)).toBe(1);
    expect(guestCount(db, undatable.guestId)).toBe(1);
    expect(undatedLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
    expect(noEventLines(logs)).toEqual([]);
  });

  it.each([
    {
      shape: "milliseconds",
      stored: Temporal.Instant.from("2022-01-01T00:00:00.000Z").epochMilliseconds,
    },
    { shape: "text", stored: "2022-01-01" },
  ])(
    "keeps and counts a wedding with no events whose stored creation time is in $shape",
    async ({ stored }) => {
      const db = freshDb();
      const { weddingId, guestId } = makeWeddingWithTimes(db, []);
      db.run(rawSql`update ${weddings} set created_at = ${stored} where id = ${weddingId}`);

      const logs = await captureLogs(() =>
        runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
      );

      expect(guestCount(db, guestId)).toBe(1);
      expect(undatedLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
      expect(noEventLines(logs)).toEqual([]);
    },
  );

  it("deletes the guest data of a wedding more than three years old at the first run after its last event is removed", async () => {
    const db = freshDb();
    const wedding = makeWeddingWithTimes(
      db,
      [{ startAt: "2026-03-14T10:00:00+11:00", endAt: "2026-03-14T12:00:00+11:00" }],
      Temporal.Instant.fromEpochMilliseconds(SWEEP_AT.epochMilliseconds - 4 * YEAR_MS),
    );

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));
    expect(guestCount(db, wedding.guestId)).toBe(1);

    db.delete(events).where(eq(events.weddingId, wedding.weddingId)).run();
    await runOn(
      db,
      retentionService.sweepExpiredGuestData(
        Temporal.Instant.fromEpochMilliseconds(SWEEP_AT.epochMilliseconds + DAY_MS),
      ),
    );

    expect(guestCount(db, wedding.guestId)).toBe(0);
    expect(familyCount(db, wedding.weddingId)).toBe(0);
  });

  it(
    "removes the dietary free-text and consent records along with the rsvp row",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { guestId } = yield* makeWedding({ eventDates: ["2024-01-01"] });

        yield* retentionService.sweepExpiredGuestData(now);

        const remaining = yield* dbQuery(() =>
          db.select().from(rsvps).where(eq(rsvps.guestId, guestId)).all(),
        );
        expect(remaining.length).toBe(0);
      }),
    ),
  );

  it(
    "keeps guests + rsvps for a wedding whose final event is <1 year before now",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { guestId, rsvpId } = yield* makeWedding({
          eventDates: ["2026-03-01", "2026-04-15"],
        });

        yield* retentionService.sweepExpiredGuestData(now);

        expect(
          (yield* dbQuery(() => db.select().from(guests).where(eq(guests.id, guestId)).all()))
            .length,
        ).toBe(1);
        expect(
          (yield* dbQuery(() => db.select().from(rsvps).where(eq(rsvps.id, rsvpId)).all())).length,
        ).toBe(1);
      }),
    ),
  );

  it(
    "keeps a RECENT wedding whose events are all open-ended (endAt '' falls back to startAt)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { guestId, rsvpId } = yield* makeWedding({
          eventDates: ["2026-03-01", "2026-04-15"],
          openEnded: true,
        });

        yield* retentionService.sweepExpiredGuestData(now);

        expect(
          (yield* dbQuery(() => db.select().from(guests).where(eq(guests.id, guestId)).all()))
            .length,
        ).toBe(1);
        expect(
          (yield* dbQuery(() => db.select().from(rsvps).where(eq(rsvps.id, rsvpId)).all())).length,
        ).toBe(1);
      }),
    ),
  );

  it(
    "keeps a MIXED wedding: old dated event + recent open-ended event (per-row effective end)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { guestId, rsvpId } = yield* makeWedding({
          eventDates: ["2025-04-01", { date: "2026-04-15", openEnded: true }],
        });

        yield* retentionService.sweepExpiredGuestData(now);

        expect(
          (yield* dbQuery(() => db.select().from(guests).where(eq(guests.id, guestId)).all()))
            .length,
        ).toBe(1);
        expect(
          (yield* dbQuery(() => db.select().from(rsvps).where(eq(rsvps.id, rsvpId)).all())).length,
        ).toBe(1);
      }),
    ),
  );

  it(
    "sweeps a MIXED wedding once every per-row effective end is past the cutoff",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { guestId } = yield* makeWedding({
          eventDates: ["2025-03-01", { date: "2025-04-15", openEnded: true }],
        });

        yield* retentionService.sweepExpiredGuestData(now);

        expect(
          (yield* dbQuery(() => db.select().from(guests).where(eq(guests.id, guestId)).all()))
            .length,
        ).toBe(0);
      }),
    ),
  );

  it(
    "still sweeps an EXPIRED wedding whose events are all open-ended (startAt >1 year ago)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { guestId } = yield* makeWedding({
          eventDates: ["2025-04-01"],
          openEnded: true,
        });

        yield* retentionService.sweepExpiredGuestData(now);

        expect(
          (yield* dbQuery(() => db.select().from(guests).where(eq(guests.id, guestId)).all()))
            .length,
        ).toBe(0);
      }),
    ),
  );

  it(
    "deletes imports rows for an expired wedding",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId } = yield* makeWedding({
          eventDates: ["2024-06-01"],
          withImport: true,
        });

        yield* retentionService.sweepExpiredGuestData(now);

        expect(
          (yield* dbQuery(() =>
            db.select().from(imports).where(eq(imports.weddingId, weddingId)).all(),
          )).length,
        ).toBe(0);
      }),
    ),
  );

  it(
    "treats a wedding whose final event is exactly 1 year + 1ms ago as expired",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { guestId } = yield* makeWedding({ eventDates: ["2025-06-16"] });

        const deleted = yield* retentionService.sweepExpiredGuestData(now);
        expect(deleted).toBeGreaterThanOrEqual(1);
        expect(
          (yield* dbQuery(() => db.select().from(guests).where(eq(guests.id, guestId)).all()))
            .length,
        ).toBe(0);
      }),
    ),
  );

  it(
    "deletes the expired wedding's uploaded-sheet R2 objects (cire-sheets bucket)",
    withDb(
      Effect.gen(function* () {
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { sheetKeys } = yield* makeWedding({
          eventDates: ["2024-06-01"],
          withImport: true,
        });
        expect(sheetKeys.length).toBe(2);

        const sheets = createDeleteStub();
        yield* retentionService.sweepExpiredGuestData(now, { sheets });

        for (const k of sheetKeys) expect(sheets.deleted.has(k)).toBe(true);
        expect(sheets.deleted.size).toBe(2);
      }),
    ),
  );

  it(
    "leaves the KEPT invite's cire-assets images untouched (rows survive the sweep)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId, assetKeys, sheetKeys } = yield* makeWedding({
          eventDates: ["2024-06-01"],
          withImport: true,
          withInviteImages: true,
          withEventImage: true,
        });
        expect(assetKeys.length).toBe(3);

        const sheets = createDeleteStub();
        yield* retentionService.sweepExpiredGuestData(now, { sheets });

        for (const k of sheetKeys) expect(sheets.deleted.has(k)).toBe(true);
        const cust = yield* dbQuery(() =>
          db
            .select()
            .from(weddingInviteCustomisations)
            .where(eq(weddingInviteCustomisations.weddingId, weddingId))
            .all(),
        );
        expect(cust.length).toBe(1);
        expect(cust[0]?.heroImageKey).not.toBeNull();
        const evs = yield* dbQuery(() =>
          db.select().from(events).where(eq(events.weddingId, weddingId)).all(),
        );
        expect(evs.some((e) => e.eventImageKey !== null)).toBe(true);
      }),
    ),
  );

  it(
    "falls back to per-key delete when the binding rejects the array form",
    withDb(
      Effect.gen(function* () {
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { sheetKeys } = yield* makeWedding({
          eventDates: ["2024-06-01"],
          withImport: true,
        });
        const sheets = createDeleteStub({ rejectArray: true });
        yield* retentionService.sweepExpiredGuestData(now, { sheets });
        for (const k of sheetKeys) expect(sheets.deleted.has(k)).toBe(true);
      }),
    ),
  );

  it(
    "does not fall back to per-key delete when the array form rejects asynchronously",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId, guestId, sheetKeys } = yield* makeWedding({
          eventDates: ["2024-06-01"],
          withImport: true,
        });
        const sheets = createDeleteStub({ rejectArrayAsync: true });

        const deleted = yield* retentionService.sweepExpiredGuestData(now, { sheets });
        expect(deleted).toBeGreaterThanOrEqual(1);
        expect(
          (yield* dbQuery(() => db.select().from(guests).where(eq(guests.id, guestId)).all()))
            .length,
        ).toBe(0);
        expect(
          (yield* dbQuery(() =>
            db.select().from(imports).where(eq(imports.weddingId, weddingId)).all(),
          )).length,
        ).toBe(0);
        for (const k of sheetKeys) expect(sheets.deleted.has(k)).toBe(false);
        expect(sheets.deleted.size).toBe(0);
      }),
    ),
  );

  it(
    "does NOT abort the sweep when an R2 delete fails (best-effort)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId, guestId, sheetKeys } = yield* makeWedding({
          eventDates: ["2024-06-01"],
          withImport: true,
        });
        const sheets = createDeleteStub({ failKeys: new Set(sheetKeys), rejectArray: true });

        const deleted = yield* retentionService.sweepExpiredGuestData(now, { sheets });
        expect(deleted).toBeGreaterThanOrEqual(1);
        expect(
          (yield* dbQuery(() => db.select().from(guests).where(eq(guests.id, guestId)).all()))
            .length,
        ).toBe(0);
        expect(
          (yield* dbQuery(() =>
            db.select().from(imports).where(eq(imports.weddingId, weddingId)).all(),
          )).length,
        ).toBe(0);
        for (const k of sheetKeys) expect(sheets.deleted.has(k)).toBe(false);
      }),
    ),
  );

  it(
    "deletes an applied change's before-image objects along with its uploads",
    withDb(
      Effect.gen(function* () {
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { sheetKeys } = yield* makeWedding({
          eventDates: ["2024-06-01"],
          withImport: true,
          withBeforeImage: true,
        });
        expect(sheetKeys.length).toBe(4);

        const sheets = createDeleteStub();
        yield* retentionService.sweepExpiredGuestData(now, { sheets });

        expect([...sheets.deleted].toSorted()).toEqual([...sheetKeys].toSorted());
      }),
    ),
  );

  it(
    "leaves a non-expired wedding's R2 objects untouched",
    withDb(
      Effect.gen(function* () {
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { sheetKeys } = yield* makeWedding({
          eventDates: ["2026-04-15"],
          withImport: true,
        });
        const sheets = createDeleteStub();
        yield* retentionService.sweepExpiredGuestData(now, { sheets });

        for (const k of sheetKeys) expect(sheets.deleted.has(k)).toBe(false);
        expect(sheets.deleted.size).toBe(0);
      }),
    ),
  );

  it(
    "collects R2 keys BEFORE deleting the rows (ordering correctness)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId, sheetKeys } = yield* makeWedding({
          eventDates: ["2024-06-01"],
          withImport: true,
        });

        const sheets = createDeleteStub();
        yield* retentionService.sweepExpiredGuestData(now, { sheets });

        expect(
          (yield* dbQuery(() =>
            db.select().from(imports).where(eq(imports.weddingId, weddingId)).all(),
          )).length,
        ).toBe(0);
        for (const k of sheetKeys) expect(sheets.deleted.has(k)).toBe(true);
        expect(sheets.deleted.size).toBe(sheetKeys.length);
      }),
    ),
  );
});

describe("the parting gift summary", () => {
  it(
    "counts what arrived, and leaves it where the sweep cannot reach",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId, familyId } = yield* makeWedding({
          eventDates: ["2025-04-01", "2025-05-10"],
        });
        const stamp = Temporal.Instant.from("2025-05-11T00:00:00.000Z");
        db.insert(registrySettings)
          .values({
            weddingId,
            published: true,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();
        const item = `reg_${crypto.randomUUID()}`;
        db.insert(registryItems)
          .values({
            id: item,
            weddingId,
            kind: "product",
            title: "Copper pan",
            quantityWanted: 3,
            sortOrder: 0,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();
        for (const [index, [status, quantity]] of (
          [
            ["reserved", 1],
            ["purchased", 2],
            ["released", 5],
          ] as const
        ).entries()) {
          const itemId = `reg_${index}_${crypto.randomUUID()}`;
          db.insert(registryItems)
            .values({
              id: itemId,
              weddingId,
              kind: "product",
              title: `Gift ${index}`,
              quantityWanted: 9,
              sortOrder: index,
              createdAt: stamp,
              updatedAt: stamp,
            })
            .run();
          db.insert(registryClaims)
            .values({
              id: `rcl_${crypto.randomUUID()}`,
              weddingId,
              itemId,
              familyId,
              quantity,
              status,
              createdAt: stamp,
              updatedAt: stamp,
            })
            .run();
        }
        const gift = (
          status: "succeeded" | "pending",
          amountMinor: number,
          currency: string,
          at: Temporal.Instant = stamp,
        ) =>
          db
            .insert(registryContributions)
            .values({
              id: `rct_${crypto.randomUUID()}`,
              weddingId,
              itemId: null,
              familyId,
              status,
              amountMinor,
              currency,
              stripeCheckoutSessionId: `cs_${crypto.randomUUID()}`,
              message: "Enjoy Japan",
              displayName: "The Ashworths",
              createdAt: at,
              updatedAt: at,
            })
            .run();
        gift("succeeded", 12_500, "AUD");
        gift("succeeded", 5_000, "AUD");
        gift("succeeded", 3_000, "JPY", Temporal.Instant.from("2025-05-20T00:00:00.000Z"));
        gift("pending", 99_999, "AUD", Temporal.Instant.from("2026-01-05T00:00:00.000Z"));

        const writtenBefore = yield* Effect.promise(() => written("ok"));
        yield* retentionService.sweepExpiredGuestData(now);
        expect(yield* Effect.promise(() => written("ok"))).toBe(writtenBefore + 1);

        const row = yield* dbQuery(() =>
          db.select().from(registrySettings).where(eq(registrySettings.weddingId, weddingId)).get(),
        );
        expect(row?.giftSummaryAt).not.toBeNull();
        const summary = JSON.parse(row?.giftSummaryJson ?? "{}") as {
          sweptOn: string;
          firstGiftOn: string;
          lastGiftOn: string;
          claims: { reserved: number; purchased: number };
          contributions: GiftSummary["contributions"];
        };
        expect(summary.sweptOn).toBe("2026-06-17");
        expect(summary.firstGiftOn).toBe("2025-05-11");
        expect(summary.lastGiftOn).toBe("2025-05-20");
        expect(summary.claims).toEqual({ reserved: 1, purchased: 2 });
        expect(summary.contributions.count).toBe(3);
        expect(summary.contributions.totals).toEqual([
          { currency: "AUD", amountMinor: 17_500, count: 2 },
          { currency: "JPY", amountMinor: 3_000, count: 1 },
        ]);
        expect(summary.contributions.gifts).toHaveLength(3);
        for (const listed of [
          { on: "2025-05-11", amountMinor: 12_500, currency: "AUD" },
          { on: "2025-05-11", amountMinor: 5_000, currency: "AUD" },
          { on: "2025-05-20", amountMinor: 3_000, currency: "JPY" },
        ]) {
          expect(summary.contributions.gifts).toContainEqual(listed);
        }
        expect(summary.contributions.gifts.at(-1)?.on).toBe("2025-05-20");
        const raw = row?.giftSummaryJson ?? "";
        expect(raw).not.toContain("Ashworth");
        expect(raw).not.toContain("Enjoy Japan");
        expect(raw).not.toContain(familyId);
        const contributionsLeft = yield* dbQuery(() =>
          db
            .select()
            .from(registryContributions)
            .where(eq(registryContributions.weddingId, weddingId))
            .all(),
        );
        expect(contributionsLeft.length).toBe(0);
        const claimsLeft = yield* dbQuery(() =>
          db.select().from(registryClaims).where(eq(registryClaims.weddingId, weddingId)).all(),
        );
        expect(claimsLeft.length).toBe(0);
      }),
    ),
  );

  it("totals gifts stored as aud and AUD on one summary line", async () => {
    const db = freshDb();
    const { weddingId, familyId } = await runOn(db, makeWedding({ eventDates: ["2025-05-10"] }));
    db.insert(registrySettings)
      .values({
        weddingId,
        published: true,
        createdAt: GIFT_STAMP,
        updatedAt: GIFT_STAMP,
      })
      .run();
    await runOn(db, addGift(weddingId, familyId, { currency: "aud", amountMinor: 2_000 }));
    await runOn(db, addGift(weddingId, familyId, { currency: "AUD", amountMinor: 3_000 }));

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    const summary = JSON.parse(storedSummary(db, weddingId) ?? "{}") as GiftSummary;
    expect(summary.contributions.totals).toEqual([
      { currency: "AUD", amountMinor: 5_000, count: 2 },
    ]);
    expect(summary.contributions.gifts.map((gift) => gift.currency)).toEqual(["AUD", "AUD"]);
  });

  it("dates a wedding with only claims, or only money gifts, by the gifts it had", async () => {
    const db = freshDb();
    const claimsOnly = await runOn(db, makeWedding({ eventDates: ["2025-05-10"] }));
    const giftsOnly = await runOn(db, makeWedding({ eventDates: ["2025-05-10"] }));
    for (const { weddingId } of [claimsOnly, giftsOnly]) {
      db.insert(registrySettings)
        .values({
          weddingId,
          published: true,
          createdAt: GIFT_STAMP,
          updatedAt: GIFT_STAMP,
        })
        .run();
    }
    for (const [index, [status, on]] of (
      [
        ["reserved", "2025-04-15"],
        ["purchased", "2025-03-20"],
        ["reserved", "2025-03-02"],
      ] as const
    ).entries()) {
      const at = Temporal.Instant.from(`${on}T09:00:00.000Z`);
      const itemId = `reg_${index}_${crypto.randomUUID()}`;
      db.insert(registryItems)
        .values({
          id: itemId,
          weddingId: claimsOnly.weddingId,
          kind: "product",
          title: `Gift ${index}`,
          quantityWanted: 1,
          sortOrder: index,
          createdAt: at,
          updatedAt: at,
        })
        .run();
      db.insert(registryClaims)
        .values({
          id: `rcl_${crypto.randomUUID()}`,
          weddingId: claimsOnly.weddingId,
          itemId,
          familyId: claimsOnly.familyId,
          quantity: 1,
          status,
          createdAt: at,
          updatedAt: at,
        })
        .run();
    }
    for (const [currency, on] of [
      ["AUD", "2025-05-20"],
      ["AUD", "2025-02-10"],
      ["JPY", "2025-03-15"],
    ] as const) {
      await runOn(
        db,
        addGift(giftsOnly.weddingId, giftsOnly.familyId, {
          currency,
          at: Temporal.Instant.from(`${on}T09:00:00.000Z`),
        }),
      );
    }

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    const range = (weddingId: string) => {
      const summary = JSON.parse(storedSummary(db, weddingId) ?? "{}") as GiftSummary;
      return [summary.firstGiftOn, summary.lastGiftOn];
    };
    expect(range(claimsOnly.weddingId)).toEqual(["2025-03-02", "2025-04-15"]);
    expect(range(giftsOnly.weddingId)).toEqual(["2025-02-10", "2025-05-20"]);
  });

  it(
    "hands the notifier one notice per swept wedding, and only after the detail is gone",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId, familyId } = yield* makeWedding({ eventDates: ["2025-05-10"] });
        const stamp = Temporal.Instant.from("2025-05-11T00:00:00.000Z");
        db.insert(registrySettings)
          .values({
            weddingId,
            published: true,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();
        db.insert(registryContributions)
          .values({
            id: `rct_${crypto.randomUUID()}`,
            weddingId,
            itemId: null,
            familyId,
            status: "succeeded",
            amountMinor: 12_500,
            currency: "AUD",
            stripeCheckoutSessionId: `cs_${crypto.randomUUID()}`,
            message: "Enjoy Japan",
            displayName: "The Ashworths",
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();

        const seen: GiftSummaryNotice[][] = [];
        let rowsLeftWhenNotified = -1;
        const notify = (notices: readonly GiftSummaryNotice[]) =>
          Effect.gen(function* () {
            seen.push([...notices]);
            const left = yield* dbQuery(() =>
              db
                .select()
                .from(registryContributions)
                .where(eq(registryContributions.weddingId, weddingId))
                .all(),
            );
            rowsLeftWhenNotified = left.length;
          });

        yield* retentionService.sweepExpiredGuestData(now, {}, notify);

        expect(seen.length).toBe(1);
        expect(rowsLeftWhenNotified).toBe(0);
        const notice = seen[0]?.[0];
        expect(notice?.weddingId).toBe(weddingId);
        expect(notice?.ownerOsnProfileIds).toEqual(["usr_test"]);
        expect(notice?.retainedFrom).toEqual({ rule: "final-event", on: "2025-05-10" });
        expect(notice?.summary.contributions.count).toBe(1);
        const asText = JSON.stringify(notice);
        expect(asText).not.toContain("Ashworth");
        expect(asText).not.toContain("Enjoy Japan");
      }),
    ),
  );

  it(
    "writes a soft-deleted wedding's summary but mails none of its owners",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId, familyId } = yield* makeWedding({ eventDates: ["2025-05-10"] });
        const stamp = Temporal.Instant.from("2025-05-11T00:00:00.000Z");
        db.insert(registrySettings)
          .values({
            weddingId,
            published: true,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();
        db.insert(registryContributions)
          .values({
            id: `rct_${crypto.randomUUID()}`,
            weddingId,
            itemId: null,
            familyId,
            status: "succeeded",
            amountMinor: 5_000,
            currency: "AUD",
            stripeCheckoutSessionId: `cs_${crypto.randomUUID()}`,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();
        db.update(weddings)
          .set({
            deletedAt: Temporal.Instant.from("2026-06-15T00:00:00.000Z"),
            deletedByOsnProfileId: "usr_test",
          })
          .where(eq(weddings.id, weddingId))
          .run();

        const seen: GiftSummaryNotice[][] = [];
        yield* retentionService.sweepExpiredGuestData(now, {}, (notices) =>
          Effect.sync(() => void seen.push([...notices])),
        );

        expect(seen.flat()).toEqual([]);
        const [settings] = yield* dbQuery(() =>
          db
            .select({ summary: registrySettings.giftSummaryJson })
            .from(registrySettings)
            .where(eq(registrySettings.weddingId, weddingId))
            .all(),
        );
        expect(settings?.summary).not.toBeNull();
      }),
    ),
  );

  it(
    "names every owner of a swept wedding on its notice, oldest seat first, and no co-host",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId, familyId } = yield* makeWedding({ eventDates: ["2025-05-10"] });
        const stamp = Temporal.Instant.from("2025-05-11T00:00:00.000Z");
        const later = Temporal.Instant.fromEpochMilliseconds(
          Temporal.Now.instant().epochMilliseconds + 60_000,
        );
        for (const [osnProfileId, role] of [
          ["usr_second_owner", "owner"],
          ["usr_planner", "editor"],
        ] as const) {
          db.insert(weddingHosts)
            .values({
              id: `whost_${osnProfileId}_${weddingId}`,
              weddingId,
              osnProfileId,
              addedByOsnProfileId: "usr_test",
              role,
              createdAt: later,
            })
            .run();
        }
        db.insert(registrySettings)
          .values({
            weddingId,
            published: true,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();
        db.insert(registryContributions)
          .values({
            id: `rct_${crypto.randomUUID()}`,
            weddingId,
            itemId: null,
            familyId,
            status: "succeeded",
            amountMinor: 5_000,
            currency: "AUD",
            stripeCheckoutSessionId: `cs_${crypto.randomUUID()}`,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();

        const seen: GiftSummaryNotice[] = [];
        yield* retentionService.sweepExpiredGuestData(now, {}, (notices) =>
          Effect.sync(() => {
            seen.push(...notices);
          }),
        );

        const notice = seen.find((n) => n.weddingId === weddingId);
        expect(notice?.ownerOsnProfileIds).toEqual(["usr_test", "usr_second_owner"]);
      }),
    ),
  );

  it(
    "does not call the notifier when the cohort produced no summaries",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId } = yield* makeWedding({ eventDates: ["2025-04-01"] });
        const stamp = Temporal.Instant.from("2025-05-11T00:00:00.000Z");
        db.insert(registrySettings)
          .values({
            weddingId,
            published: true,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();

        let calls = 0;
        yield* retentionService.sweepExpiredGuestData(now, {}, () =>
          Effect.sync(() => {
            calls += 1;
          }),
        );

        expect(calls).toBe(0);
      }),
    ),
  );

  it(
    "sweeps normally when the notifier dies",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId, familyId, guestId } = yield* makeWedding({
          eventDates: ["2025-05-10"],
        });
        const stamp = Temporal.Instant.from("2025-05-11T00:00:00.000Z");
        db.insert(registrySettings)
          .values({
            weddingId,
            published: true,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();
        db.insert(registryContributions)
          .values({
            id: `rct_${crypto.randomUUID()}`,
            weddingId,
            itemId: null,
            familyId,
            status: "succeeded",
            amountMinor: 4_000,
            currency: "AUD",
            stripeCheckoutSessionId: `cs_${crypto.randomUUID()}`,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();

        let deleted: number | undefined;
        const logs = yield* Effect.promise(() =>
          captureLogs(async () => {
            deleted = await Effect.runPromise(
              retentionService
                .sweepExpiredGuestData(now, {}, () =>
                  Effect.die(new Error("mail transport unreachable")),
                )
                .pipe(Effect.provideService(DbService, db)),
            );
          }),
        );

        expect(deleted).toBe(1);
        expect(undelivered(logs)).toEqual([expect.stringContaining('"reason":"defect"')]);
        const guestsLeft = yield* dbQuery(() =>
          db.select().from(guests).where(eq(guests.id, guestId)).all(),
        );
        expect(guestsLeft.length).toBe(0);
        const row = yield* dbQuery(() =>
          db.select().from(registrySettings).where(eq(registrySettings.weddingId, weddingId)).get(),
        );
        expect(row?.giftSummaryJson).not.toBeNull();
      }),
    ),
  );

  it("stops waiting on a notifier that hangs after 30 seconds, and returns what it deleted", async () => {
    const db = freshDb();
    const wedding = await runOn(db, makeGiftedWedding("2025-05-10"));

    let deleted: number | undefined;
    const logs = await captureLogs(async () => {
      deleted = await Effect.runPromise(
        Effect.gen(function* () {
          const reached = yield* Deferred.make<void>();
          const sweep = yield* Effect.forkChild(
            retentionService.sweepExpiredGuestData(SWEEP_AT, {}, () =>
              Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never)),
            ),
          );
          yield* Deferred.await(reached);
          yield* TestClock.withLive(Effect.sleep("20 millis"));

          yield* TestClock.adjust("29 seconds");
          expect(sweep.pollUnsafe()).toBeUndefined();

          yield* TestClock.adjust("1 second");
          const exit = sweep.pollUnsafe();
          expect(exit).toBeDefined();
          return yield* Fiber.join(sweep);
        }).pipe(Effect.provide(TestClock.layer()), Effect.provideService(DbService, db)),
      );
    });

    expect(deleted).toBe(1);
    expect(guestCount(db, wedding.guestId)).toBe(0);
    expect(storedSummary(db, wedding.weddingId)).not.toBeNull();
    expect(undelivered(logs)).toEqual([expect.stringContaining('"reason":"timeout"')]);
  });

  it(
    "writes nothing for a wedding that never had a gift",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
        const { weddingId } = yield* makeWedding({ eventDates: ["2025-04-01"] });
        const stamp = Temporal.Instant.from("2025-05-11T00:00:00.000Z");
        db.insert(registrySettings)
          .values({
            weddingId,
            published: true,
            createdAt: stamp,
            updatedAt: stamp,
          })
          .run();

        yield* retentionService.sweepExpiredGuestData(now);

        const row = yield* dbQuery(() =>
          db.select().from(registrySettings).where(eq(registrySettings.weddingId, weddingId)).get(),
        );
        expect(row?.giftSummaryJson).toBeNull();
      }),
    ),
  );

  it("reads the final events once, in the cohort query, and still dates each notice by its own wedding", async () => {
    const db = createDb(":memory:");
    seedDb(db);
    const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");
    const stamp = Temporal.Instant.from("2025-05-11T00:00:00.000Z");
    const seen: GiftSummaryNotice[] = [];

    const { statements, closedId, openEndedId, undatableId, noEventsId } = await Effect.runPromise(
      Effect.gen(function* () {
        const closed = yield* makeWedding({ eventDates: ["2025-03-01", "2025-05-10"] });
        const openEnded = yield* makeWedding({
          eventDates: ["2025-02-01", { date: "2025-04-20", openEnded: true }],
        });
        const undatable = makeWeddingWithTimes(
          db,
          [{ startAt: "TBD by the couple", endAt: "" }],
          Temporal.Instant.from("2023-01-15T00:00:00.000Z"),
        );
        const noEvents = makeWeddingWithTimes(
          db,
          [],
          Temporal.Instant.from("2023-02-20T00:00:00.000Z"),
        );
        for (const { weddingId, familyId } of [closed, openEnded, undatable, noEvents]) {
          db.insert(registrySettings)
            .values({
              weddingId,
              published: true,
              createdAt: stamp,
              updatedAt: stamp,
            })
            .run();
          db.insert(registryContributions)
            .values({
              id: `rct_${crypto.randomUUID()}`,
              weddingId,
              itemId: null,
              familyId,
              status: "succeeded",
              amountMinor: 5_000,
              currency: "AUD",
              stripeCheckoutSessionId: `cs_${crypto.randomUUID()}`,
              createdAt: stamp,
              updatedAt: stamp,
            })
            .run();
        }

        const recorded = recordStatements(db);
        yield* retentionService.sweepExpiredGuestData(now, {}, (notices) =>
          Effect.sync(() => {
            seen.push(...notices);
          }),
        );
        return {
          statements: recorded,
          closedId: closed.weddingId,
          openEndedId: openEnded.weddingId,
          undatableId: undatable.weddingId,
          noEventsId: noEvents.weddingId,
        };
      }).pipe(Effect.provideService(DbService, db)),
    );

    expect(statements).toHaveLength(21);
    expect(statements.filter((s) => s.sql.includes('join "events"'))).toHaveLength(1);

    const retainedFrom = new Map(seen.map((n) => [n.weddingId, n.retainedFrom]));
    expect(retainedFrom.get(closedId)).toEqual({ rule: "final-event", on: "2025-05-10" });
    expect(retainedFrom.get(openEndedId)).toEqual({ rule: "final-event", on: "2025-04-20" });
    expect(retainedFrom.get(undatableId)).toEqual({ rule: "created", on: "2023-01-15" });
    expect(retainedFrom.get(noEventsId)).toEqual({ rule: "created", on: "2023-02-20" });
  });

  it("stores no summary while the delete does not commit, and counts each gift once when it does", async () => {
    const db = freshDb();
    const sheets = createDeleteStub();
    const wedding = await runOn(db, makeGiftedWedding("2025-06-01", { withImport: true }));
    const writeFailed = await written("write_failed");
    const sweepErrors = await counterValue(CIRE_METRICS.guestDataSwept, { result: "error" });
    const fault = failStatements(db, (sql) => sql.startsWith('delete from "families"'));

    let failed = false;
    const logs = await captureLogs(async () => {
      const exit = await Effect.runPromiseExit(
        retentionService
          .sweepExpiredGuestData(SWEEP_AT, { sheets })
          .pipe(Effect.provideService(DbService, db)),
      );
      failed = Exit.isFailure(exit);
    });

    expect(fault.failed()).toBe(1);
    expect(failed).toBe(true);
    expect(logs).toContain("gift summaries not written");
    expect(await written("write_failed")).toBe(writeFailed + 1);
    expect(await counterValue(CIRE_METRICS.guestDataSwept, { result: "error" })).toBe(
      sweepErrors + 1,
    );
    expect(storedSummary(db, wedding.weddingId)).toBeNull();
    expect(contributionCount(db, wedding.weddingId)).toBe(1);
    expect(importsLeft(db, wedding.weddingId)).toBeGreaterThan(0);
    expect(wedding.sheetKeys.filter((key) => sheets.deleted.has(key))).toEqual([]);

    fault.restore();
    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT, { sheets }));
    const summary = JSON.parse(storedSummary(db, wedding.weddingId) ?? "{}");
    expect(summary.contributions).toEqual({
      count: 1,
      totals: [{ currency: "AUD", amountMinor: 5_000, count: 1 }],
      gifts: [{ on: "2025-05-11", amountMinor: 5_000, currency: "AUD" }],
    });
    expect(contributionCount(db, wedding.weddingId)).toBe(0);
    expect(importsLeft(db, wedding.weddingId)).toBe(0);
    expect(wedding.sheetKeys.every((key) => sheets.deleted.has(key))).toBe(true);
  });

  it("holds back the whole cohort when its gifts cannot be read", async () => {
    const db = freshDb();
    const gifted = await runOn(db, makeGiftedWedding("2025-06-01", { withImport: true }));
    const plain = await runOn(db, makeWedding({ eventDates: ["2025-06-05"] }));
    const before = await written("read_failed");
    const fault = failStatements(db, (sql) => sql.includes('from "registry_contributions"'));
    const sheets = createDeleteStub();

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT, { sheets })),
    );

    expect(fault.failed()).toBe(1);
    expect(logs).toContain("gift summaries not written");
    expect(await written("read_failed")).toBe(before + 2);
    expect(guestCount(db, gifted.guestId)).toBe(1);
    expect(guestCount(db, plain.guestId)).toBe(1);
    expect(sheets.deleted.size).toBe(0);
  });

  it("keeps the summary and deletes on time when the owners cannot be read", async () => {
    const db = freshDb();
    const wedding = await runOn(db, makeGiftedWedding("2025-05-10"));
    const before = await unmailed("owners_unread");
    const fault = failStatements(db, (sql) => sql.includes('join "wedding_hosts"'));
    const seen: GiftSummaryNotice[] = [];

    const logs = await captureLogs(() =>
      runOn(
        db,
        retentionService.sweepExpiredGuestData(SWEEP_AT, {}, (notices) =>
          Effect.sync(() => {
            seen.push(...notices);
          }),
        ),
      ),
    );

    expect(fault.failed()).toBe(1);
    expect(logs).toContain("owners not read");
    expect(logs).not.toContain("gift summaries not written");
    expect(await unmailed("owners_unread")).toBe(before + 1);
    expect(seen).toEqual([]);
    expect(storedSummary(db, wedding.weddingId)).not.toBeNull();
    expect(guestCount(db, wedding.guestId)).toBe(0);
  });

  it("adds a returning wedding's new gifts to the summary it already holds", async () => {
    const db = freshDb();
    const wedding = await runOn(db, makeGiftedWedding("2025-05-10", { amountMinor: 12_500 }));
    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    const later = Temporal.Instant.from("2026-06-18T00:00:00.000Z");
    const familyId = crypto.randomUUID();
    db.insert(families)
      .values({
        id: familyId,
        weddingId: wedding.weddingId,
        publicId: `PUB-late-${familyId}`,
        familyName: "Late",
        createdAt: later,
        updatedAt: later,
      })
      .run();
    await runOn(db, addGift(wedding.weddingId, familyId, { amountMinor: 5_000, at: later }));
    await runOn(
      db,
      addGift(wedding.weddingId, familyId, {
        amountMinor: 3_000,
        currency: "JPY",
        at: Temporal.Instant.from("2026-06-18T01:00:00.000Z"),
      }),
    );
    const itemId = `reg_${crypto.randomUUID()}`;
    db.insert(registryItems)
      .values({
        id: itemId,
        weddingId: wedding.weddingId,
        kind: "product",
        title: "Copper pan",
        quantityWanted: 2,
        sortOrder: 0,
        createdAt: later,
        updatedAt: later,
      })
      .run();
    db.insert(registryClaims)
      .values({
        id: `rcl_${crypto.randomUUID()}`,
        weddingId: wedding.weddingId,
        itemId,
        familyId,
        quantity: 1,
        status: "reserved",
        createdAt: later,
        updatedAt: later,
      })
      .run();
    const seen: GiftSummaryNotice[] = [];

    await runOn(
      db,
      retentionService.sweepExpiredGuestData(
        Temporal.Instant.from("2026-06-20T04:00:00.000Z"),
        {},
        (notices) =>
          Effect.sync(() => {
            seen.push(...notices);
          }),
      ),
    );

    const summary = JSON.parse(storedSummary(db, wedding.weddingId) ?? "{}");
    expect(summary).toEqual({
      sweptOn: "2026-06-20",
      firstGiftOn: "2025-05-11",
      lastGiftOn: "2026-06-18",
      claims: { reserved: 1, purchased: 0 },
      contributions: {
        count: 3,
        totals: [
          { currency: "AUD", amountMinor: 17_500, count: 2 },
          { currency: "JPY", amountMinor: 3_000, count: 1 },
        ],
        gifts: [
          { on: "2025-05-11", amountMinor: 12_500, currency: "AUD" },
          { on: "2026-06-18", amountMinor: 5_000, currency: "AUD" },
          { on: "2026-06-18", amountMinor: 3_000, currency: "JPY" },
        ],
      },
    });
    expect(seen[0]?.summary).toEqual(summary);
  });

  it("keeps a returning wedding's summary as it is, and mails nothing, when it brings no new gift", async () => {
    const db = freshDb();
    const wedding = await runOn(db, makeGiftedWedding("2025-05-10"));
    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));
    const first = storedSummary(db, wedding.weddingId);
    expect(first).not.toBeNull();

    const later = Temporal.Instant.from("2026-06-18T00:00:00.000Z");
    const familyId = crypto.randomUUID();
    db.insert(families)
      .values({
        id: familyId,
        weddingId: wedding.weddingId,
        publicId: `PUB-quiet-${familyId}`,
        familyName: "Quiet",
        createdAt: later,
        updatedAt: later,
      })
      .run();
    const seen: GiftSummaryNotice[] = [];

    await runOn(
      db,
      retentionService.sweepExpiredGuestData(
        Temporal.Instant.from("2026-06-20T04:00:00.000Z"),
        {},
        (notices) =>
          Effect.sync(() => {
            seen.push(...notices);
          }),
      ),
    );

    expect(db.select().from(families).where(eq(families.id, familyId)).all()).toHaveLength(0);
    expect(storedSummary(db, wedding.weddingId)).toBe(first);
    expect(seen).toEqual([]);
  });

  it("deletes on time, but stores and mails nothing, for a gift with no registry row to land on", async () => {
    const db = freshDb();
    const wedding = await runOn(db, makeWedding({ eventDates: ["2025-05-10"] }));
    await runOn(db, addGift(wedding.weddingId, wedding.familyId));
    const okBefore = await written("ok");
    const seen: GiftSummaryNotice[] = [];

    const logs = await captureLogs(() =>
      runOn(
        db,
        retentionService.sweepExpiredGuestData(SWEEP_AT, {}, (notices) =>
          Effect.sync(() => {
            seen.push(...notices);
          }),
        ),
      ),
    );

    expect(guestCount(db, wedding.guestId)).toBe(0);
    expect(logs).toContain("no registry row to land on");
    expect(seen).toEqual([]);
    expect(await written("ok")).toBe(okBefore);
  });
});

describe("each money gift, listed in the kept summary", () => {
  function addGifts(
    db: TestDb,
    weddingId: string,
    familyId: string,
    n: number,
    start: Temporal.Instant,
  ) {
    const rows = Array.from({ length: n }, (_, i) => {
      const at = Temporal.Instant.fromEpochMilliseconds(start.epochMilliseconds + i * 60_000);
      return {
        id: `rct_${crypto.randomUUID()}`,
        weddingId,
        itemId: null,
        familyId,
        status: "succeeded" as const,
        amountMinor: 1_000 + i,
        currency: "AUD",
        stripeCheckoutSessionId: `cs_${crypto.randomUUID()}`,
        createdAt: at,
        updatedAt: at,
      };
    });
    for (let i = 0; i < rows.length; i += 50) {
      db.insert(registryContributions)
        .values(rows.slice(i, i + 50))
        .run();
    }
  }

  async function weddingWithGifts(db: TestDb, eventDate: string, n: number) {
    const wedding = await runOn(db, makeWedding({ eventDates: [eventDate] }));
    db.insert(registrySettings)
      .values({
        weddingId: wedding.weddingId,
        published: true,
        createdAt: GIFT_STAMP,
        updatedAt: GIFT_STAMP,
      })
      .run();
    addGifts(db, wedding.weddingId, wedding.familyId, n, GIFT_STAMP);
    return wedding;
  }

  const kept = (db: TestDb, weddingId: string): GiftSummary | null => {
    const raw = storedSummary(db, weddingId);
    return raw === null ? null : (JSON.parse(raw) as GiftSummary);
  };

  it("lists the oldest gifts up to the cap, and counts and totals every one", async () => {
    const db = freshDb();
    const n = GIFT_SUMMARY_MAX_LISTED + 5;
    const wedding = await weddingWithGifts(db, "2025-06-01", n);

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    const summary = kept(db, wedding.weddingId);
    expect(summary?.contributions.count).toBe(n);
    const total = n * 1_000 + (n * (n - 1)) / 2;
    expect(summary?.contributions.totals).toEqual([
      { currency: "AUD", amountMinor: total, count: n },
    ]);
    expect(summary?.contributions.gifts).toHaveLength(GIFT_SUMMARY_MAX_LISTED);
    expect(summary?.contributions.gifts[0]).toEqual({
      on: "2025-05-11",
      amountMinor: 1_000,
      currency: "AUD",
    });
    expect(summary?.contributions.gifts.at(-1)?.amountMinor).toBe(
      1_000 + GIFT_SUMMARY_MAX_LISTED - 1,
    );
  });

  it("leaves a wedding past the run's budget for the next run, and takes the giftless ones behind it", async () => {
    const db = freshDb();
    const full = MAX_LISTED_GIFTS_PER_SWEEP / GIFT_SUMMARY_MAX_LISTED;
    const fitting = [];
    for (let i = 0; i < full; i++) {
      fitting.push(
        await weddingWithGifts(db, `2025-05-${String(20 + i)}`, GIFT_SUMMARY_MAX_LISTED),
      );
    }
    const over = await weddingWithGifts(db, "2025-06-01", GIFT_SUMMARY_MAX_LISTED);
    const itemId = `reg_${crypto.randomUUID()}`;
    db.insert(registryItems)
      .values({
        id: itemId,
        weddingId: over.weddingId,
        kind: "product",
        title: "Copper pan",
        quantityWanted: 1,
        sortOrder: 0,
        createdAt: GIFT_STAMP,
        updatedAt: GIFT_STAMP,
      })
      .run();
    db.insert(registryClaims)
      .values({
        id: `rcl_${crypto.randomUUID()}`,
        weddingId: over.weddingId,
        itemId,
        familyId: over.familyId,
        quantity: 1,
        status: "reserved",
        createdAt: GIFT_STAMP,
        updatedAt: GIFT_STAMP,
      })
      .run();
    const giftless = await runOn(db, makeWedding({ eventDates: ["2025-06-02"] }));

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
    );

    for (const wedding of fitting) {
      expect(guestCount(db, wedding.guestId)).toBe(0);
      expect(kept(db, wedding.weddingId)?.contributions.gifts).toHaveLength(
        GIFT_SUMMARY_MAX_LISTED,
      );
    }
    expect(guestCount(db, over.guestId)).toBe(1);
    expect(storedSummary(db, over.weddingId)).toBeNull();
    expect(contributionCount(db, over.weddingId)).toBe(GIFT_SUMMARY_MAX_LISTED);
    expect(logs).toContain("deferred to the next run");
    expect(logs).not.toContain(over.weddingId);
    expect(guestCount(db, giftless.guestId)).toBe(0);

    await runOn(
      db,
      retentionService.sweepExpiredGuestData(Temporal.Instant.from("2026-06-18T04:00:00.000Z")),
    );
    expect(guestCount(db, over.guestId)).toBe(0);
    expect(kept(db, over.weddingId)?.contributions.count).toBe(GIFT_SUMMARY_MAX_LISTED);
    expect(kept(db, over.weddingId)?.claims).toEqual({ reserved: 1, purchased: 0 });
  });

  it("never makes a wedding past the hold-back ceiling wait, and lists only what the budget has room for", async () => {
    const db = freshDb();
    const full = MAX_LISTED_GIFTS_PER_SWEEP / GIFT_SUMMARY_MAX_LISTED;
    const fitting = [];
    for (let i = 0; i < full - 1; i++) {
      fitting.push(
        await weddingWithGifts(
          db,
          `2025-04-${String(i + 1).padStart(2, "0")}`,
          GIFT_SUMMARY_MAX_LISTED,
        ),
      );
    }
    const nearlyFull = await weddingWithGifts(db, "2025-04-10", GIFT_SUMMARY_MAX_LISTED - 50);
    const partial = await weddingWithGifts(db, "2025-04-11", GIFT_SUMMARY_MAX_LISTED);
    const none = await weddingWithGifts(db, "2025-04-12", GIFT_SUMMARY_MAX_LISTED);
    const giftless = await runOn(db, makeWedding({ eventDates: ["2025-06-02"] }));

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    for (const wedding of [...fitting, nearlyFull, partial, none, giftless]) {
      expect(guestCount(db, wedding.guestId)).toBe(0);
    }
    for (const wedding of fitting) {
      expect(kept(db, wedding.weddingId)?.contributions.gifts).toHaveLength(
        GIFT_SUMMARY_MAX_LISTED,
      );
    }
    const cut = kept(db, partial.weddingId);
    expect(cut?.contributions.count).toBe(GIFT_SUMMARY_MAX_LISTED);
    expect(cut?.contributions.gifts).toHaveLength(50);
    expect(cut?.contributions.gifts[0]?.amountMinor).toBe(1_000);
    expect(cut?.contributions.gifts.at(-1)?.amountMinor).toBe(1_049);
    const unlisted = kept(db, none.weddingId);
    expect(unlisted?.contributions.count).toBe(GIFT_SUMMARY_MAX_LISTED);
    expect(unlisted?.contributions.gifts).toEqual([]);
    expect(unlisted?.contributions.totals[0]?.count).toBe(GIFT_SUMMARY_MAX_LISTED);
  });

  function returningHousehold(db: TestDb, weddingId: string, at: Temporal.Instant): string {
    const familyId = crypto.randomUUID();
    db.insert(families)
      .values({
        id: familyId,
        weddingId,
        publicId: `PUB-late-${familyId}`,
        familyName: "Late",
        createdAt: at,
        updatedAt: at,
      })
      .run();
    return familyId;
  }

  function keep(db: TestDb, weddingId: string, summary: unknown) {
    db.update(registrySettings)
      .set({ giftSummaryJson: JSON.stringify(summary), giftSummaryAt: GIFT_STAMP })
      .where(eq(registrySettings.weddingId, weddingId))
      .run();
  }

  const storedList = (n: number): GiftSummary => ({
    sweptOn: "2026-06-01",
    firstGiftOn: "2025-05-11",
    lastGiftOn: "2025-05-11",
    claims: { reserved: 0, purchased: 0 },
    contributions: {
      count: n,
      totals: [{ currency: "AUD", amountMinor: n * 1_000 + (n * (n - 1)) / 2, count: n }],
      gifts: Array.from({ length: n }, (_, i) => ({
        on: "2025-05-11",
        amountMinor: 1_000 + i,
        currency: "AUD",
      })),
    },
  });

  it("adds new gifts to a summary kept before gifts were listed, and leaves its counts unknown", async () => {
    const db = freshDb();
    const wedding = await weddingWithGifts(db, "2025-06-01", 3);
    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));
    keep(db, wedding.weddingId, {
      sweptOn: "2026-06-17",
      firstGiftOn: "2025-05-11",
      lastGiftOn: "2025-05-11",
      claims: { reserved: 0, purchased: 0 },
      contributions: { count: 3, totals: [{ currency: "AUD", amountMinor: 3_003 }] },
    });
    const later = Temporal.Instant.from("2026-06-18T00:00:00.000Z");
    const familyId = returningHousehold(db, wedding.weddingId, later);
    await runOn(db, addGift(wedding.weddingId, familyId, { amountMinor: 100, at: later }));
    await runOn(
      db,
      addGift(wedding.weddingId, familyId, {
        amountMinor: 300,
        currency: "JPY",
        at: Temporal.Instant.from("2026-06-18T01:00:00.000Z"),
      }),
    );

    await runOn(
      db,
      retentionService.sweepExpiredGuestData(Temporal.Instant.from("2026-06-20T04:00:00.000Z")),
    );

    const summary = kept(db, wedding.weddingId);
    expect(summary?.contributions.count).toBe(5);
    expect(summary?.contributions.totals).toEqual([
      { currency: "AUD", amountMinor: 3_103 },
      { currency: "JPY", amountMinor: 300, count: 1 },
    ]);
    expect(summary?.contributions.gifts).toEqual([
      { on: "2026-06-18", amountMinor: 100, currency: "AUD" },
      { on: "2026-06-18", amountMinor: 300, currency: "JPY" },
    ]);
  });

  it("merges a stored aud total with a new AUD gift into one summary line", async () => {
    const db = freshDb();
    const wedding = await weddingWithGifts(db, "2025-06-01", 0);
    keep(db, wedding.weddingId, {
      sweptOn: "2026-06-01",
      firstGiftOn: "2025-05-11",
      lastGiftOn: "2025-05-11",
      claims: { reserved: 0, purchased: 0 },
      contributions: {
        count: 1,
        totals: [{ currency: "aud", amountMinor: 2_000, count: 1 }],
        gifts: [{ on: "2025-05-11", amountMinor: 2_000, currency: "aud" }],
      },
    });
    await runOn(db, addGift(wedding.weddingId, wedding.familyId, { amountMinor: 3_000 }));

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    const summary = kept(db, wedding.weddingId);
    expect(summary?.contributions.totals).toEqual([
      { currency: "AUD", amountMinor: 5_000, count: 2 },
    ]);
    expect(summary?.contributions.gifts.map((gift) => gift.currency)).toEqual(["AUD", "AUD"]);
  });

  it("keeps the oldest gifts when a returning wedding's list passes the cap", async () => {
    const db = freshDb();
    const wedding = await weddingWithGifts(db, "2025-06-01", 150);
    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));
    const later = Temporal.Instant.from("2026-06-18T00:00:00.000Z");
    const familyId = returningHousehold(db, wedding.weddingId, later);
    addGifts(db, wedding.weddingId, familyId, 100, later);

    await runOn(
      db,
      retentionService.sweepExpiredGuestData(Temporal.Instant.from("2026-06-20T04:00:00.000Z")),
    );

    const summary = kept(db, wedding.weddingId);
    expect(summary?.contributions.count).toBe(250);
    expect(summary?.contributions.gifts).toHaveLength(GIFT_SUMMARY_MAX_LISTED);
    expect(summary?.contributions.gifts[0]).toEqual({
      on: "2025-05-11",
      amountMinor: 1_000,
      currency: "AUD",
    });
    expect(summary?.contributions.gifts[149]?.on).toBe("2025-05-11");
    expect(summary?.contributions.gifts[150]?.on).toBe("2026-06-18");
  });

  it("counts a returning wedding's stored list against the run's budget", async () => {
    const db = freshDb();
    const room = MAX_LISTED_GIFTS_PER_SWEEP - 100;
    for (let i = 0; i < room / GIFT_SUMMARY_MAX_LISTED; i++) {
      await weddingWithGifts(db, `2025-05-${String(20 + i)}`, GIFT_SUMMARY_MAX_LISTED);
    }
    await weddingWithGifts(db, "2025-05-30", room % GIFT_SUMMARY_MAX_LISTED);
    const returning = await weddingWithGifts(db, "2025-06-01", 1);
    keep(db, returning.weddingId, storedList(150));

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    expect(guestCount(db, returning.guestId)).toBe(1);
    expect(kept(db, returning.weddingId)?.contributions.gifts).toHaveLength(150);
  });

  it("spends none of the budget on a returning wedding with nothing new", async () => {
    const db = freshDb();
    const idle = await weddingWithGifts(db, "2025-05-19", 0);
    keep(db, idle.weddingId, storedList(GIFT_SUMMARY_MAX_LISTED));
    const full = MAX_LISTED_GIFTS_PER_SWEEP / GIFT_SUMMARY_MAX_LISTED;
    const others = [];
    for (let i = 0; i < full; i++) {
      others.push(await weddingWithGifts(db, `2025-05-${String(20 + i)}`, GIFT_SUMMARY_MAX_LISTED));
    }

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    for (const wedding of others) expect(guestCount(db, wedding.guestId)).toBe(0);
    expect(guestCount(db, idle.guestId)).toBe(0);
    expect(kept(db, idle.weddingId)).toEqual(storedList(GIFT_SUMMARY_MAX_LISTED));
  });

  it("lists a negative amount as nothing, and totals what it lists", async () => {
    const db = freshDb();
    const wedding = await weddingWithGifts(db, "2025-06-01", 1);
    await runOn(
      db,
      addGift(wedding.weddingId, wedding.familyId, {
        amountMinor: -500,
        at: Temporal.Instant.from("2025-05-12T00:00:00.000Z"),
      }),
    );

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));

    const summary = kept(db, wedding.weddingId);
    expect(summary?.contributions.gifts).toEqual([
      { on: "2025-05-11", amountMinor: 1_000, currency: "AUD" },
      { on: "2025-05-12", amountMinor: 0, currency: "AUD" },
    ]);
    const listedSum = (summary?.contributions.gifts ?? []).reduce((n, g) => n + g.amountMinor, 0);
    expect(summary?.contributions.totals[0]?.amountMinor).toBe(listedSum);
  });
});

describe("packGiftSummaries", () => {
  const summary = (gifts: number): GiftSummary => ({
    sweptOn: "2026-06-17",
    firstGiftOn: "2025-05-11",
    lastGiftOn: "2025-06-11",
    claims: { reserved: 99, purchased: 99 },
    contributions: {
      count: gifts,
      totals: [{ currency: "AUD", amountMinor: 999_999_999, count: gifts }],
      gifts: Array.from({ length: gifts }, () => ({
        on: "2025-05-11",
        amountMinor: 999_999_999,
        currency: "AUD",
      })),
    },
  });

  it("keeps a run at the budget to a handful of statements, each under the chunk size", () => {
    const summaries = new Map<string, GiftSummary>();
    const full = MAX_LISTED_GIFTS_PER_SWEEP / GIFT_SUMMARY_MAX_LISTED;
    for (let i = 0; i < MAX_WEDDINGS_PER_SWEEP; i++) {
      summaries.set(crypto.randomUUID(), summary(i < full ? GIFT_SUMMARY_MAX_LISTED : 0));
    }
    const packs = packGiftSummaries(summaries);
    expect(packs.length).toBeLessThanOrEqual(6);
    for (const pack of packs) {
      expect(pack.payload.length).toBeLessThanOrEqual(GIFT_SUMMARY_STORE_CHUNK_CHARS);
    }
    const ids = packs.flatMap((pack) => pack.weddingIds);
    expect(ids.toSorted()).toEqual([...summaries.keys()].toSorted());
    for (const pack of packs) {
      const entries = JSON.parse(pack.payload) as { weddingId: string; summary: string }[];
      expect(entries.map((entry) => entry.weddingId)).toEqual(pack.weddingIds);
      for (const entry of entries) {
        expect(JSON.parse(entry.summary)).toEqual(summaries.get(entry.weddingId));
      }
    }
  });

  it("sends a summary longer than the budget alone rather than splitting it", () => {
    const summaries = new Map([
      ["wed_a", summary(1)],
      ["wed_big", summary(GIFT_SUMMARY_MAX_LISTED)],
      ["wed_c", summary(1)],
    ]);
    const packs = packGiftSummaries(summaries, 2_000);
    expect(packs.map((pack) => pack.weddingIds)).toEqual([["wed_a"], ["wed_big"], ["wed_c"]]);
  });
});

describe("the gift summary hold-back ceiling", () => {
  it("is 30 days", () => {
    expect(GIFT_SUMMARY_HOLD_BACK_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it("deletes a wedding more than 30 days past due without its record, and holds back one on the 30th day", async () => {
    const db = freshDb();
    const onCeiling = await runOn(db, makeGiftedWedding("2025-05-18"));
    const pastCeiling = await runOn(db, makeGiftedWedding("2025-05-17"));
    const before = await written("abandoned");
    failStatements(db, (sql) => sql.includes('from "registry_contributions"'));

    const logs = await captureLogs(() =>
      runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
    );

    expect(guestCount(db, onCeiling.guestId)).toBe(1);
    expect(guestCount(db, pastCeiling.guestId)).toBe(0);
    expect(storedSummary(db, pastCeiling.weddingId)).toBeNull();
    expect(logs).toContain("deleted past the 30-day hold-back");
    expect(logs).not.toContain(pastCeiling.weddingId);
    expect(await written("abandoned")).toBe(before + 1);
  });

  it.each([
    {
      shape: "no event it can date",
      onCeiling: { createdAt: "2023-05-18T04:00:00.000Z", dated: [], undated: true },
      pastCeiling: { createdAt: "2023-05-17T04:00:00.000Z", dated: [], undated: true },
    },
    {
      shape: "a readable event three months past",
      onCeiling: { createdAt: "2023-05-18T04:00:00.000Z", dated: ["2026-03-14"], undated: true },
      pastCeiling: { createdAt: "2023-05-17T04:00:00.000Z", dated: ["2026-03-14"], undated: true },
    },
    {
      shape: "no events at all",
      onCeiling: { createdAt: "2023-05-18T04:00:00.000Z", dated: [], undated: false },
      pastCeiling: { createdAt: "2023-05-17T04:00:00.000Z", dated: [], undated: false },
    },
  ])(
    "counts the 30 days from the three years of a wedding it cannot date, with $shape",
    async ({ onCeiling: onCeilingAt, pastCeiling: pastCeilingAt }) => {
      const db = freshDb();
      const undatableGifted = async ({
        createdAt,
        dated,
        undated,
      }: {
        createdAt: string;
        dated: readonly string[];
        undated: boolean;
      }) => {
        const wedding = makeWeddingWithTimes(
          db,
          [
            ...(undated ? [{ startAt: "TBD by the couple", endAt: "" }] : []),
            ...dated.map((day) => ({
              startAt: `${day}T10:00:00+11:00`,
              endAt: `${day}T12:00:00+11:00`,
            })),
          ],
          Temporal.Instant.from(createdAt),
        );
        db.insert(registrySettings)
          .values({
            weddingId: wedding.weddingId,
            published: true,
            createdAt: GIFT_STAMP,
            updatedAt: GIFT_STAMP,
          })
          .run();
        await runOn(db, addGift(wedding.weddingId, wedding.familyId));
        return wedding;
      };
      const onCeiling = await undatableGifted(onCeilingAt);
      const pastCeiling = await undatableGifted(pastCeilingAt);
      const before = await written("abandoned");
      failStatements(db, (sql) => sql.includes('from "registry_contributions"'));

      const logs = await captureLogs(() =>
        runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)),
      );

      expect(guestCount(db, onCeiling.guestId)).toBe(1);
      expect(guestCount(db, pastCeiling.guestId)).toBe(0);
      expect(storedSummary(db, pastCeiling.weddingId)).toBeNull();
      expect(logs).toContain("deleted past the 30-day hold-back");
      expect(await written("abandoned")).toBe(before + 1);
    },
  );

  it("deletes a wedding past the ceiling without its summary when the batch with the summary fails", async () => {
    const db = freshDb();
    const wedding = await runOn(db, makeGiftedWedding("2025-05-01"));
    const abandoned = await written("abandoned");
    const writeFailed = await written("write_failed");
    let updates = 0;
    failStatements(db, (sql) => sql.startsWith('update "registry_settings"') && ++updates === 1);

    let ok = false;
    const logs = await captureLogs(async () => {
      const exit = await Effect.runPromiseExit(
        retentionService.sweepExpiredGuestData(SWEEP_AT).pipe(Effect.provideService(DbService, db)),
      );
      ok = Exit.isSuccess(exit);
    });

    expect(ok).toBe(true);
    expect(logs).toContain("gift summaries not written — held back from the delete");
    expect(logs).toContain("deleted past the 30-day hold-back");
    expect(await written("write_failed")).toBe(writeFailed + 1);
    expect(await written("abandoned")).toBe(abandoned + 1);
    expect(storedSummary(db, wedding.weddingId)).toBeNull();
    expect(guestCount(db, wedding.guestId)).toBe(0);
    expect(contributionCount(db, wedding.weddingId)).toBe(0);
  });

  it("mails nothing about summaries a failed batch did not store, and returns what the retry deleted", async () => {
    const db = freshDb();
    const past = await runOn(db, makeGiftedWedding("2025-05-01"));
    const pastGiftless = await runOn(db, makeWedding({ eventDates: ["2025-05-02"] }));
    const held = await runOn(db, makeGiftedWedding("2025-06-01"));
    const abandoned = await written("abandoned");
    let suppressionDeletes = 0;
    let ownerReads = 0;
    const fault = failStatements(db, (sql) => {
      if (sql.includes('join "wedding_hosts"')) ownerReads += 1;
      return sql.startsWith('delete from "email_suppressions"') && ++suppressionDeletes === 1;
    });
    let calls = 0;

    let deleted: number | undefined;
    await captureLogs(async () => {
      deleted = await runOn(
        db,
        retentionService.sweepExpiredGuestData(SWEEP_AT, {}, () =>
          Effect.sync(() => {
            calls += 1;
          }),
        ),
      );
    });

    expect(fault.failed()).toBe(1);
    expect(deleted).toBe(2);
    expect(await written("abandoned")).toBe(abandoned + 1);
    expect(calls).toBe(0);
    expect(ownerReads).toBe(0);
    expect(storedSummary(db, past.weddingId)).toBeNull();
    expect(storedSummary(db, held.weddingId)).toBeNull();
    expect(guestCount(db, past.guestId)).toBe(0);
    expect(guestCount(db, pastGiftless.guestId)).toBe(0);
    expect(guestCount(db, held.guestId)).toBe(1);
    expect(contributionCount(db, held.weddingId)).toBe(1);
  });
});

describe("a wedding that stops being due while the sweep runs", () => {
  const OLD = Temporal.Instant.from("2023-01-15T00:00:00.000Z");
  const FIRST_DELETE = /^delete from "email_suppressions"/i;
  const IMPORT_READ = /^select "wedding_id", "events_r2_key"/i;

  function uploadLands(db: TestDb, weddingId: string): void {
    db.insert(events)
      .values({
        id: `${weddingId}-new`,
        weddingId,
        slug: `${weddingId}-new`,
        name: "Ceremony",
        startAt: "2027-02-06T10:00:00+11:00",
        endAt: "",
        timezone: "Australia/Sydney",
      })
      .run();
    db.insert(families)
      .values({
        id: crypto.randomUUID(),
        weddingId,
        publicId: `PUB-new-${weddingId}`,
        familyName: "Jones",
        createdAt: SWEEP_AT,
        updatedAt: SWEEP_AT,
      })
      .run();
  }

  const changeStarts = (db: TestDb, weddingId: string): void => {
    db.update(weddings)
      .set({ changeClaim: "tok", changeClaimedAt: SWEEP_AT.epochMilliseconds })
      .where(eq(weddings.id, weddingId))
      .run();
  };

  it.each([
    ["with no events, given one before its import records are read", [], IMPORT_READ],
    ["with no events, given one before the first delete", [], FIRST_DELETE],
    [
      "past its final event, given a later one",
      [{ startAt: "2025-04-01T10:00:00+11:00", endAt: "" }],
      FIRST_DELETE,
    ],
  ])("keeps the guest data of a wedding %s, and takes the others", async (_what, times, at) => {
    const db = freshDb();
    const moved = makeWeddingWithTimes(db, times, OLD);
    const due = makeWeddingWithTimes(db, [], OLD);
    const dueByEvent = makeWeddingWithTimes(db, [
      { startAt: "2025-04-01T10:00:00+11:00", endAt: "" },
    ]);
    beforeStatement(db, at, () => uploadLands(db, moved.weddingId));

    let deleted: number | undefined;
    const logs = await captureLogs(async () => {
      deleted = await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT));
    });

    expect(guestCount(db, moved.guestId)).toBe(1);
    expect(familyCount(db, moved.weddingId)).toBe(2);
    expect(guestCount(db, due.guestId)).toBe(0);
    expect(guestCount(db, dueByEvent.guestId)).toBe(0);
    expect(deleted).toBe(2);
    expect(logs).toMatch(/"weddings":2,"deleted":2,"summaries":0,"heldBack":1/);
    expect(noEventLines(logs)).toEqual([expect.stringContaining('"weddings":1')]);
  });

  it("keeps every row and object of a wedding a change is being applied to, until its claim lapses", async () => {
    const db = freshDb();
    const sheets = createDeleteStub();
    const changing = await runOn(db, makeGiftedWedding("2025-06-01", { withImport: true }));
    const due = await runOn(db, makeGiftedWedding("2025-06-02", { withImport: true }));
    const stored = await written("ok");
    beforeStatement(db, FIRST_DELETE, () => changeStarts(db, changing.weddingId));
    const mailed: string[] = [];
    const sweep = (at: Temporal.Instant) =>
      runOn(
        db,
        retentionService.sweepExpiredGuestData(at, { sheets }, (notices) =>
          Effect.sync(() => {
            mailed.push(...notices.map((n) => n.weddingId));
          }),
        ),
      );

    expect(await sweep(SWEEP_AT)).toBe(1);

    expect(guestCount(db, changing.guestId)).toBe(1);
    expect(importsLeft(db, changing.weddingId)).toBeGreaterThan(0);
    expect(contributionCount(db, changing.weddingId)).toBe(1);
    expect(storedSummary(db, changing.weddingId)).toBeNull();
    expect(changing.sheetKeys.filter((key) => sheets.deleted.has(key))).toEqual([]);
    expect(guestCount(db, due.guestId)).toBe(0);
    expect(storedSummary(db, due.weddingId)).not.toBeNull();
    expect(due.sheetKeys.every((key) => sheets.deleted.has(key))).toBe(true);
    expect(mailed).toEqual([due.weddingId]);
    expect(await written("ok")).toBe(stored + 1);

    expect(await sweep(SWEEP_AT.add({ hours: 24 }))).toBe(1);

    expect(guestCount(db, changing.guestId)).toBe(0);
    expect(changing.sheetKeys.every((key) => sheets.deleted.has(key))).toBe(true);
    expect(mailed).toEqual([due.weddingId, changing.weddingId]);
  });

  it("reports no summary lost for a wedding it kept when the gifts could not be read", async () => {
    const db = freshDb();
    const kept = await runOn(db, makeGiftedWedding("2025-05-01"));
    const taken = await runOn(db, makeGiftedWedding("2025-05-02"));
    const abandoned = await written("abandoned");
    failStatements(db, (sql) => sql.includes('from "registry_contributions"'));
    beforeStatement(db, FIRST_DELETE, () => changeStarts(db, kept.weddingId));

    await captureLogs(() => runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT)));

    expect(guestCount(db, kept.guestId)).toBe(1);
    expect(guestCount(db, taken.guestId)).toBe(0);
    expect(await written("abandoned")).toBe(abandoned + 1);
  });
});

describe("the retention cohort", () => {
  it("sweeps a wedding whose only guest data left is an import", async () => {
    const db = freshDb();
    const sheets = createDeleteStub();
    const wedding = await runOn(db, makeWedding({ eventDates: ["2025-04-01"], withImport: true }));
    db.delete(guests).where(eq(guests.familyId, wedding.familyId)).run();
    db.delete(families).where(eq(families.id, wedding.familyId)).run();

    await runOn(db, retentionService.sweepExpiredGuestData(SWEEP_AT, { sheets }));

    expect(importsLeft(db, wedding.weddingId)).toBe(0);
    expect(wedding.sheetKeys.every((key) => sheets.deleted.has(key))).toBe(true);
  });
});

describe("the three-year bound from creation", () => {
  it("takes no wedding created on the 1 March three years before a 29 February run, until its anniversary", async () => {
    const db = freshDb();
    const undated = [{ startAt: "TBD by the couple", endAt: "" }];
    const firstOfMarch = makeWeddingWithTimes(
      db,
      undated,
      Temporal.Instant.from("2025-03-01T01:00:00.000Z"),
    );
    const lastOfFebruary = makeWeddingWithTimes(
      db,
      undated,
      Temporal.Instant.from("2025-02-28T23:00:00.000Z"),
    );

    await runOn(
      db,
      retentionService.sweepExpiredGuestData(Temporal.Instant.from("2028-02-29T04:00:00.000Z")),
    );

    expect(guestCount(db, firstOfMarch.guestId)).toBe(1);
    expect(guestCount(db, lastOfFebruary.guestId)).toBe(0);
  });

  it("never takes a wedding before its bound, and takes it at every run after", () => {
    const failures: string[] = [];
    const HOUR = 60 * 60 * 1000;
    const minute = 60 * 1000;
    for (
      let day = Temporal.Instant.from("2023-01-01T00:00:00.000Z").epochMilliseconds;
      day < Temporal.Instant.from("2026-01-01T00:00:00.000Z").epochMilliseconds;
      day += DAY_MS
    ) {
      for (const offset of [
        30 * minute,
        3 * HOUR + 59 * minute,
        4 * HOUR + minute,
        23 * HOUR + 30 * minute,
      ]) {
        const createdAt = Math.floor((day + offset) / 1000);
        const bound = creationBoundAt(createdAt).epochMilliseconds;
        const anniversary = countedYearsFrom(Temporal.Instant.fromEpochMilliseconds(day), 3);
        for (let d = -2; d <= 2; d++) {
          for (const at of [0, 4 * HOUR, 23 * HOUR + 59 * minute]) {
            const run = anniversary.epochMilliseconds + d * DAY_MS + at;
            const taken = createdAt < creationCutoffSeconds(run);
            if (taken && bound > run) failures.push(`early: created ${createdAt}, run ${run}`);
            if (bound < run && !taken) failures.push(`late: created ${createdAt}, run ${run}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("is three calendar years on, and 1 March for a wedding created on 29 February", () => {
    const at = (iso: string) =>
      epochMillisecondsToIso(
        creationBoundAt(Temporal.Instant.from(iso).epochMilliseconds / 1000).epochMilliseconds,
      );
    expect(at("2023-11-30T12:00:00.000Z")).toBe("2026-11-30T12:00:00.000Z");
    expect(at("2024-02-29T23:30:00.000Z")).toBe("2027-03-01T00:00:00.000Z");
  });
});

describe("the organiser portal's warning of the three-year bound", () => {
  const AT = SWEEP_AT;
  const undated = [{ startAt: "TBD by the couple", endAt: "" }];
  const boundIn = (days: number) => {
    return countedYearsFrom(AT.add({ hours: days * 24 }), -3);
  };
  const listed = async (db: TestDb, at: Temporal.Instant = AT) => {
    const list = await runOn(db, weddingsService.listForMember("usr_test", at));
    return new Map(list.weddings.map((w) => [w.id, w.guestDataBound]));
  };

  it("warns from the bound, 89 days ahead", async () => {
    const db = freshDb();
    const near = makeWeddingWithTimes(db, undated, boundIn(89));

    expect((await listed(db)).get(near.weddingId)).toEqual({
      state: "near",
      reason: "unreadable-date",
      from: epochMillisecondsToIso(AT.epochMilliseconds + 89 * DAY_MS),
      events: [],
      eventCount: 0,
    });
  });

  it("warns a second inside 90 days of the bound, and not at 90 days", async () => {
    const db = freshDb();
    const createdForBoundAt = (ms: number) => {
      return countedYearsFrom(Temporal.Instant.fromEpochMilliseconds(ms), -3);
    };
    const inside = makeWeddingWithTimes(
      db,
      undated,
      createdForBoundAt(AT.epochMilliseconds + 90 * DAY_MS - 1000),
    );
    const outside = makeWeddingWithTimes(
      db,
      undated,
      createdForBoundAt(AT.epochMilliseconds + 90 * DAY_MS),
    );

    const bounds = await listed(db);

    expect(bounds.get(inside.weddingId)).toMatchObject({ state: "near" });
    expect(bounds.get(outside.weddingId)).toBeUndefined();
  });

  it("says passed exactly for the weddings the sweep takes at the same instant", async () => {
    const db = freshDb();
    const passed = makeWeddingWithTimes(db, undated, boundIn(-1));
    const passedEmpty = makeWeddingWithTimes(db, [], boundIn(-1));
    const near = makeWeddingWithTimes(db, undated, boundIn(30));
    const nearEmpty = makeWeddingWithTimes(db, [], boundIn(30));
    const dated = makeWeddingWithTimes(
      db,
      [{ startAt: "2026-04-15T10:00:00+10:00", endAt: "2026-04-15T12:00:00+10:00" }],
      Temporal.Instant.fromEpochMilliseconds(AT.epochMilliseconds - 4 * YEAR_MS),
    );

    const bounds = await listed(db);
    await runOn(db, retentionService.sweepExpiredGuestData(AT));

    expect(bounds.get(passed.weddingId)).toMatchObject({
      state: "passed",
      reason: "unreadable-date",
    });
    expect(bounds.get(passedEmpty.weddingId)).toMatchObject({
      state: "passed",
      reason: "no-events",
    });
    expect(bounds.get(near.weddingId)).toMatchObject({ state: "near", reason: "unreadable-date" });
    expect(bounds.get(nearEmpty.weddingId)).toMatchObject({ state: "near", reason: "no-events" });
    expect(bounds.get(dated.weddingId)).toBeUndefined();
    expect(
      [passed, passedEmpty, near, nearEmpty, dated].map((w) => guestCount(db, w.guestId)),
    ).toEqual([0, 0, 1, 1, 1]);
  });

  it.each([
    {
      shape: "milliseconds",
      stored: Temporal.Instant.from("2022-01-01T00:00:00.000Z").epochMilliseconds,
    },
    { shape: "text", stored: "2022-01-01" },
  ])("does not warn for a wedding whose stored creation time is in $shape", async ({ stored }) => {
    const db = freshDb();
    const withEvent = makeWeddingWithTimes(db, undated);
    const empty = makeWeddingWithTimes(db, []);
    for (const id of [withEvent.weddingId, empty.weddingId]) {
      db.run(rawSql`update ${weddings} set created_at = ${stored} where id = ${id}`);
    }

    const bounds = await listed(db);

    expect(bounds.get(withEvent.weddingId)).toBeUndefined();
    expect(bounds.get(empty.weddingId)).toBeUndefined();
  });

  it("warns for an End it cannot read beside a Start it can", async () => {
    const db = freshDb();
    const wedding = makeWeddingWithTimes(
      db,
      [{ startAt: "2027-02-06T15:00:00+11:00", endAt: "late" }],
      boundIn(10),
    );

    expect((await listed(db)).get(wedding.weddingId)).toMatchObject({
      state: "near",
      reason: "unreadable-date",
    });
  });

  it("names only the events it cannot date, in the editor's order, at most three, and counts them all", async () => {
    const db = freshDb();
    const wedding = makeWeddingWithTimes(db, [], boundIn(-1));
    const event = (name: string, sortOrder: number, startAt: string) =>
      db
        .insert(events)
        .values({
          id: `${wedding.weddingId}-${sortOrder}`,
          weddingId: wedding.weddingId,
          slug: `ev-${sortOrder}`,
          name,
          startAt,
          endAt: "",
          timezone: "Australia/Sydney",
          sortOrder,
        })
        .run();
    event("Dated", 0, "2027-02-06T15:00:00+11:00");
    event("Fifth", 5, "TBD");
    event("", 2, "TBD");
    event("Third", 3, "2027-02-06");
    event("First", 1, "soon");
    event("Fourth", 4, "TBD");
    const other = makeWeddingWithTimes(db, undated, boundIn(-1));

    const names = await runOn(
      db,
      retentionService.undatedEventNames([wedding.weddingId, other.weddingId]),
    );

    expect(names.get(wedding.weddingId)).toEqual({ names: ["First", "", "Third"], count: 5 });
    expect(names.get(other.weddingId)).toEqual({ names: ["Event 0"], count: 1 });
  });

  it("reads nothing for no weddings", async () => {
    const db = freshDb();
    const statements = recordStatements(db);

    const names = await runOn(db, retentionService.undatedEventNames([]));

    expect(names.size).toBe(0);
    expect(statements).toHaveLength(0);
  });

  it("deletes a household added after the sweep at the next day's run", async () => {
    const db = freshDb();
    const wedding = makeWeddingWithTimes(
      db,
      [
        { startAt: "TBD by the couple", endAt: "" },
        { startAt: "2027-06-17T10:00:00+10:00", endAt: "" },
      ],
      Temporal.Instant.fromEpochMilliseconds(AT.epochMilliseconds - 4 * YEAR_MS),
    );
    await runOn(db, retentionService.sweepExpiredGuestData(AT));
    expect(familyCount(db, wedding.weddingId)).toBe(0);

    const now = Temporal.Now.instant();
    db.insert(families)
      .values({
        id: crypto.randomUUID(),
        weddingId: wedding.weddingId,
        publicId: `PUB-again-${wedding.weddingId}`,
        familyName: "Jones",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    expect(familyCount(db, wedding.weddingId)).toBe(1);

    await runOn(
      db,
      retentionService.sweepExpiredGuestData(
        Temporal.Instant.fromEpochMilliseconds(AT.epochMilliseconds + DAY_MS),
      ),
    );

    expect(familyCount(db, wedding.weddingId)).toBe(0);
  });
});
