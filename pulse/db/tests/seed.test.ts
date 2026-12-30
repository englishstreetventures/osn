import { Database } from "bun:sqlite";

import { Temporal } from "@shared/temporal";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { describe, it, expect } from "vitest";

import * as schema from "../src/schema";
import {
  buildSeedEvents,
  buildSeedRsvps,
  buildSeedSeries,
  buildSeedSeriesInstances,
} from "../src/seed";
import { applySchema } from "../src/testing";

function createTestDb() {
  const sqlite = new Database(":memory:");
  applySchema(sqlite);
  return drizzle({ client: sqlite });
}

describe("buildSeedEvents", () => {
  it("finished events: startTime and endTime are both in the past", () => {
    const now = Temporal.Now.instant();
    const finished = buildSeedEvents(now).filter((r) => r.status === "finished");
    for (const r of finished) {
      expect(r.startTime.epochMilliseconds).toBeLessThan(now.epochMilliseconds);
      expect(r.endTime!.epochMilliseconds).toBeLessThan(now.epochMilliseconds);
    }
  });

  it("ongoing events: startTime is in the past, endTime is in the future", () => {
    const now = Temporal.Now.instant();
    const ongoing = buildSeedEvents(now).filter((r) => r.status === "ongoing");
    for (const r of ongoing) {
      expect(r.startTime.epochMilliseconds).toBeLessThan(now.epochMilliseconds);
      expect(r.endTime!.epochMilliseconds).toBeGreaterThan(now.epochMilliseconds);
    }
  });

  it("upcoming events: startTime is in the future", () => {
    const now = Temporal.Now.instant();
    const upcoming = buildSeedEvents(now).filter((r) => r.status === "upcoming");
    for (const r of upcoming) {
      expect(r.startTime.epochMilliseconds).toBeGreaterThan(now.epochMilliseconds);
    }
  });
});

describe("seed idempotency", () => {
  it("inserting twice does not duplicate rows", async () => {
    const db = createTestDb();
    const now = Temporal.Now.instant();
    const seedData = buildSeedEvents(now);

    await db.insert(schema.events).values(seedData).onConflictDoNothing();
    await db.insert(schema.events).values(seedData).onConflictDoNothing();

    const rows = await db.select().from(schema.events);
    expect(rows).toHaveLength(15);
  });
});

describe("buildSeedRsvps", () => {
  it("no duplicate (eventId, profileId) pairs", () => {
    const pairs = new Set<string>();
    for (const r of buildSeedRsvps()) {
      const pair = `${r.eventId}:${r.profileId}`;
      expect(pairs.has(pair)).toBe(false);
      pairs.add(pair);
    }
  });
});

describe("RSVP seed idempotency", () => {
  it("inserting RSVPs twice does not duplicate rows", async () => {
    const db = createTestDb();
    const now = Temporal.Now.instant();
    await db.insert(schema.eventSeries).values(buildSeedSeries(now)).onConflictDoNothing();
    const allEvents = [...buildSeedEvents(now), ...buildSeedSeriesInstances(now)];
    await db.insert(schema.events).values(allEvents).onConflictDoNothing();
    const rsvps = buildSeedRsvps();

    await db.insert(schema.eventRsvps).values(rsvps).onConflictDoNothing();
    await db.insert(schema.eventRsvps).values(rsvps).onConflictDoNothing();

    const rows = await db.select().from(schema.eventRsvps);
    expect(rows).toHaveLength(85);
  });
});

describe("series seed idempotency", () => {
  it("inserting series + instances twice does not duplicate rows", async () => {
    const db = createTestDb();
    const now = Temporal.Now.instant();
    const series = buildSeedSeries(now);
    const instances = buildSeedSeriesInstances(now);

    await db.insert(schema.eventSeries).values(series).onConflictDoNothing();
    await db.insert(schema.eventSeries).values(series).onConflictDoNothing();
    await db.insert(schema.events).values(instances).onConflictDoNothing();
    await db.insert(schema.events).values(instances).onConflictDoNothing();

    expect(await db.select().from(schema.eventSeries)).toHaveLength(2);
    expect(await db.select().from(schema.events)).toHaveLength(14);
  });
});
