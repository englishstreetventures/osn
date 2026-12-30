import { expect, it } from "@effect/vitest";
import { events, eventSeries } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { vi } from "vitest";

import * as metrics from "../../src/metrics";
import { updateEvent } from "../../src/services/events";
import {
  cancelSeries,
  createSeries,
  expandRRule,
  getSeries,
  listInstances,
  MAX_SERIES_INSTANCES,
  parseRRule,
  updateSeries,
} from "../../src/services/series";
import {
  createCapturingTestLayer,
  createTestLayer,
  createTestLayerWithDb,
  statementKinds,
} from "../helpers/db";
import { iso, moment, nowMs } from "../helpers/time";

const ALICE = { createdByProfileId: "usr_alice", createdByName: "Alice", createdByAvatar: null };
const BOB = { createdByProfileId: "usr_bob", createdByName: "Bob", createdByAvatar: null };
const futureIso = (days: number) => iso(nowMs() + days * 86_400_000);

const provide = <A, E>(effect: Effect.Effect<A, E, any>) =>
  effect.pipe(Effect.provide(createTestLayer()));

it.effect("parseRRule rejects unsupported FREQ", () =>
  Effect.gen(function* () {
    const err = yield* Effect.flip(parseRRule("FREQ=YEARLY;COUNT=2"));
    expect(err._tag).toBe("SeriesRRuleInvalid");
    expect(err.reason).toBe("unsupported_freq");
  }),
);

it.effect("parseRRule rejects missing termination", () =>
  Effect.gen(function* () {
    const err = yield* Effect.flip(parseRRule("FREQ=WEEKLY"));
    expect(err.reason).toBe("missing_termination");
  }),
);

it.effect("parseRRule rejects COUNT > MAX_SERIES_INSTANCES", () =>
  Effect.gen(function* () {
    const err = yield* Effect.flip(parseRRule(`FREQ=WEEKLY;COUNT=${MAX_SERIES_INSTANCES + 1}`));
    expect(err.reason).toBe("too_many_instances");
  }),
);

it.effect("parseRRule rejects BYDAY with MONTHLY", () =>
  Effect.gen(function* () {
    const err = yield* Effect.flip(parseRRule("FREQ=MONTHLY;BYDAY=MO;COUNT=3"));
    expect(err.reason).toBe("parse_error");
  }),
);

it.effect("parseRRule rejects UNTIL before dtstart when dtstart is known", () =>
  Effect.gen(function* () {
    const dtstart = moment("2030-06-04T18:00:00.000Z");
    const err = yield* Effect.flip(
      parseRRule("FREQ=WEEKLY;UNTIL=2030-01-01T00:00:00.000Z", dtstart),
    );
    expect(err.reason).toBe("parse_error");
    expect(err.message).toMatch(/UNTIL/);
  }),
);

it.effect("parseRRule accepts UNTIL at or after dtstart", () =>
  Effect.gen(function* () {
    const dtstart = moment("2030-06-04T18:00:00.000Z");
    const same = yield* parseRRule("FREQ=WEEKLY;UNTIL=2030-06-04T18:00:00.000Z", dtstart);
    expect(iso(same.until!)).toBe("2030-06-04T18:00:00.000Z");
    const later = yield* parseRRule("FREQ=WEEKLY;UNTIL=2031-06-04T18:00:00.000Z", dtstart);
    expect(later.until).not.toBeNull();
  }),
);

it.effect("parseRRule leaves UNTIL unchecked when the caller has no dtstart", () =>
  Effect.gen(function* () {
    const parsed = yield* parseRRule("FREQ=WEEKLY;UNTIL=2030-01-01T00:00:00.000Z");
    expect(parsed.until).not.toBeNull();
  }),
);

it.effect("expandRRule WEEKLY produces N instances 7 days apart", () =>
  Effect.succeed(undefined).pipe(
    Effect.flatMap(() =>
      Effect.sync(() => {
        const dtstart = moment("2030-06-04T18:00:00.000Z");
        const parsed = { freq: "WEEKLY" as const, interval: 1, byDay: null, count: 4, until: null };
        const dates = expandRRule(parsed, dtstart, moment("2100-01-01"));
        expect(dates).toHaveLength(4);
        expect(dates[1]!.epochMilliseconds - dates[0]!.epochMilliseconds).toBe(7 * 86_400_000);
      }),
    ),
  ),
);

it.effect("expandRRule MONTHLY walks by month", () =>
  Effect.sync(() => {
    const dtstart = moment("2030-06-01T18:00:00.000Z");
    const parsed = { freq: "MONTHLY" as const, interval: 1, byDay: null, count: 3, until: null };
    const dates = expandRRule(parsed, dtstart, moment("2100-01-01"));
    expect(dates.map((d) => iso(d))).toEqual([
      "2030-06-01T18:00:00.000Z",
      "2030-07-01T18:00:00.000Z",
      "2030-08-01T18:00:00.000Z",
    ]);
  }),
);

it.effect("expandRRule MONTHLY skips a month without the day, and counts only what it emits", () =>
  Effect.sync(() => {
    const dtstart = moment("2030-01-31T18:00:00.000Z");
    const rule = { freq: "MONTHLY" as const, interval: 1, byDay: null, count: 4, until: null };
    const far = moment("2100-01-01");
    const days = (r: typeof rule, through = far) =>
      expandRRule(r, dtstart, through).map((d) => iso(d).slice(0, 10));
    expect(days(rule)).toEqual(["2030-01-31", "2030-03-31", "2030-05-31", "2030-07-31"]);
    expect(days(rule, moment("2030-04-30T23:00:00Z"))).toEqual(["2030-01-31", "2030-03-31"]);
    expect(
      expandRRule({ ...rule, interval: 12, count: 2 }, moment("2028-02-29T10:00:00Z"), far).map(
        (d) => iso(d),
      ),
    ).toEqual(["2028-02-29T10:00:00.000Z", "2032-02-29T10:00:00.000Z"]);
  }),
);

it.effect("expandRRule WEEKLY keeps the time of day over a month's end, on the days named", () =>
  Effect.sync(() => {
    const rule = { freq: "WEEKLY" as const, interval: 2, byDay: [0, 3], count: 4, until: null };
    expect(
      expandRRule(rule, moment("2030-01-30T23:30:15.000Z"), moment("2100-01-01")).map((d) =>
        iso(d),
      ),
    ).toEqual([
      "2030-01-30T23:30:15.000Z",
      "2030-02-10T23:30:15.000Z",
      "2030-02-13T23:30:15.000Z",
      "2030-02-24T23:30:15.000Z",
    ]);
  }),
);

it.effect("expandRRule returns nothing when the window ends before dtstart", () =>
  Effect.sync(() => {
    const dtstart = moment("2030-06-04T18:00:00.000Z");
    for (const freq of ["WEEKLY", "MONTHLY"] as const) {
      const parsed = { freq, interval: 1, byDay: null, count: 10, until: null };
      expect(expandRRule(parsed, dtstart, moment("2030-01-01T00:00:00.000Z"))).toEqual([]);
    }
  }),
);

it.effect("expandRRule emits a full COUNT even when week 0 emits nothing", () =>
  Effect.sync(() => {
    const dtstart = moment("2030-06-08T18:00:00.000Z");
    expect(dtstart.toZonedDateTimeISO("UTC").dayOfWeek).toBe(6);
    const parsed = {
      freq: "WEEKLY" as const,
      interval: 1,
      byDay: [0],
      count: MAX_SERIES_INSTANCES,
      until: null,
    };
    const dates = expandRRule(parsed, dtstart, moment("2100-01-01"));
    expect(dates).toHaveLength(MAX_SERIES_INSTANCES);
    expect(dates[0]!.epochMilliseconds).toBeGreaterThan(dtstart.epochMilliseconds);
  }),
);

it.effect("createSeries rejects past dtstart", () =>
  provide(
    Effect.gen(function* () {
      const err = yield* Effect.flip(
        createSeries(
          { title: "Past", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: "2020-01-01T00:00:00Z" },
          ALICE,
        ),
      );
      expect(err._tag).toBe("ValidationError");
    }),
  ),
);

it.effect("createSeries rejects invalid RRULE", () =>
  provide(
    Effect.gen(function* () {
      const err = yield* Effect.flip(
        createSeries({ title: "X", rrule: "FREQ=WEEKLY", dtstart: futureIso(5) }, ALICE),
      );
      expect(err._tag).toBe("SeriesRRuleInvalid");
    }),
  ),
);

it.effect("listInstances returns upcoming by default", () =>
  provide(
    Effect.gen(function* () {
      const { series } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=3", dtstart: futureIso(2) },
        ALICE,
      );
      const upcoming = yield* listInstances(series.id, { scope: "upcoming", viewerId: null });
      expect(upcoming.length).toBe(3);
      const past = yield* listInstances(series.id, { scope: "past", viewerId: null });
      expect(past.length).toBe(0);
    }),
  ),
);

it.effect("listInstances on unknown series fails with SeriesNotFound", () =>
  provide(
    Effect.gen(function* () {
      const err = yield* Effect.flip(listInstances("srs_missing", { viewerId: null }));
      expect(err._tag).toBe("SeriesNotFound");
    }),
  ),
);

it.effect("updateSeries propagates to non-override instances only", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { series, instances } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=4", dtstart: futureIso(2), venue: "Original" },
        ALICE,
      );
      yield* updateEvent(instances[1]!.id, { venue: "Custom" }, "usr_alice");

      const result = yield* updateSeries(series.id, { venue: "Updated" }, "usr_alice");
      expect(result.updated).toBe(3);

      const rows = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.seriesId, series.id)),
      );
      const overrideRow = rows.find((r) => r.id === instances[1]!.id)!;
      const normalRow = rows.find((r) => r.id === instances[0]!.id)!;
      expect(overrideRow.venue).toBe("Custom");
      expect(normalRow.venue).toBe("Updated");
    }),
  ),
);

it.effect("cancelSeries cancels future instances and marks series cancelled", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { series } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=3", dtstart: futureIso(2) },
        ALICE,
      );
      const result = yield* cancelSeries(series.id, "usr_alice");
      expect(result.cancelled).toBe(3);

      const rows = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.seriesId, series.id)),
      );
      for (const r of rows) expect(r.status).toBe("cancelled");

      const fresh = yield* getSeries(series.id);
      expect(fresh.status).toBe("cancelled");
    }),
  ),
);

it.effect("patching a series instance flips instanceOverride=true", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { instances } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(2) },
        ALICE,
      );
      yield* updateEvent(instances[0]!.id, { venue: "Changed" }, "usr_alice");
      const rows = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.id, instances[0]!.id)),
      );
      expect(rows[0]!.instanceOverride).toBe(true);

      const other = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.id, instances[1]!.id)),
      );
      expect(other[0]!.instanceOverride).toBe(false);
    }),
  ),
);

it.effect("cancelSeries stamps cancelledAt and the organiser reason on each instance", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { series } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(2) },
        ALICE,
      );
      const before = Math.floor(nowMs() / 1_000);
      yield* cancelSeries(series.id, "usr_alice");
      const after = Math.floor(nowMs() / 1_000);
      const rows = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.seriesId, series.id)),
      );
      expect(rows).toHaveLength(2);
      for (const r of rows) {
        expect(r.cancelledAt).toBeGreaterThanOrEqual(before);
        expect(r.cancelledAt).toBeLessThanOrEqual(after);
        expect(r.cancellationReason).toBe("organiser");
        expect(r.hardDeleteAt).toBeNull();
      }
    }),
  ),
);

it.effect("cancelSeries on an already-cancelled series cancels nothing", () =>
  provide(
    Effect.gen(function* () {
      const { series } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(2) },
        ALICE,
      );
      yield* cancelSeries(series.id, "usr_alice");
      const again = yield* cancelSeries(series.id, "usr_alice");
      expect(again.cancelled).toBe(0);
    }),
  ),
);

it.effect("cancelSeries takes over a host-left instance and keeps its hard-delete date", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { series } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(2) },
        ALICE,
      );
      const [first] = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.seriesId, series.id)).limit(1),
      );
      yield* Effect.promise(() =>
        db
          .update(events)
          .set({
            status: "cancelled",
            cancelledAt: 1_000,
            hardDeleteAt: 9_999_999_999,
            cancellationReason: "host_left",
          })
          .where(eq(events.id, first.id)),
      );
      const result = yield* cancelSeries(series.id, "usr_alice");
      expect(result.cancelled).toBe(2);
      const [after] = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.id, first.id)),
      );
      expect(after.cancellationReason).toBe("organiser");
      expect(after.cancelledAt).toBe(1_000);
      expect(after.hardDeleteAt).toBe(9_999_999_999);
    }),
  ),
);

it.effect("cancelSeries leaves an instance the organiser cancelled on its own untouched", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { series } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=3", dtstart: futureIso(2) },
        ALICE,
      );
      const [first] = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.seriesId, series.id)).limit(1),
      );
      yield* updateEvent(first.id, { status: "cancelled" }, "usr_alice");
      const written = moment(1_000_000);
      yield* Effect.promise(() =>
        db.update(events).set({ updatedAt: written }).where(eq(events.id, first.id)),
      );
      const [own] = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.id, first.id)),
      );

      const result = yield* cancelSeries(series.id, "usr_alice");
      expect(result.cancelled).toBe(2);
      const [after] = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.id, first.id)),
      );
      expect(after.updatedAt.epochMilliseconds).toBe(written.epochMilliseconds);
      expect(after.cancelledAt).toBe(own.cancelledAt);
      expect(after.cancellationReason).toBe("organiser");
    }),
  ),
);

it.effect("updateSeries refuses a cancelled series", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { series } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(2) },
        ALICE,
      );
      yield* cancelSeries(series.id, "usr_alice");
      const spy = vi.spyOn(metrics, "metricSeriesUpdated");
      const err = yield* Effect.flip(updateSeries(series.id, { title: "Renamed" }, "usr_alice"));
      expect(err._tag).toBe("ValidationError");
      expect(spy).toHaveBeenCalledWith("all_future", "conflict");
      spy.mockRestore();
      const rows = yield* Effect.promise(() =>
        db.select().from(events).where(eq(events.seriesId, series.id)),
      );
      for (const r of rows) expect(r.title).toBe("W");
    }),
  ),
);

const seriesRows = (seriesId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    return yield* Effect.promise(() =>
      db.select().from(events).where(eq(events.seriesId, seriesId)).orderBy(events.startTime),
    );
  });

it.effect("updateSeries leaves instances the leave flow owns", () =>
  provide(
    Effect.gen(function* () {
      const { db } = yield* Db;
      const { series, instances } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=3", dtstart: futureIso(2) },
        ALICE,
      );
      yield* Effect.promise(() =>
        db
          .update(events)
          .set({
            status: "cancelled",
            cancelledAt: 1_000,
            cancellationReason: "host_left",
            hardDeleteAt: 9_999_999_999,
          })
          .where(eq(events.id, instances[0]!.id)),
      );
      yield* Effect.promise(() =>
        db
          .update(events)
          .set({ cancellationReason: "host_left", hardDeleteAt: 9_999_999_999 })
          .where(eq(events.id, instances[1]!.id)),
      );
      const result = yield* updateSeries(series.id, { title: "Renamed" }, "usr_alice");
      expect(result.updated).toBe(1);
      const titles = (yield* seriesRows(series.id)).map((r) => r.title);
      expect(titles).toEqual(["W", "W", "Renamed"]);
    }),
  ),
);

it.effect("updateSeries this_and_following updates from the given instance on", () =>
  provide(
    Effect.gen(function* () {
      const { series, instances } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=3", dtstart: futureIso(2) },
        ALICE,
      );
      const result = yield* updateSeries(
        series.id,
        { title: "Later", scope: "this_and_following", from: instances[1]!.id },
        "usr_alice",
      );
      expect(result.updated).toBe(2);
      expect((yield* seriesRows(series.id)).map((r) => r.title)).toEqual(["W", "Later", "Later"]);
    }),
  ),
);

it.effect("updateSeries refuses a from instance outside the series and writes nothing", () =>
  provide(
    Effect.gen(function* () {
      const { series } = yield* createSeries(
        { title: "W", rrule: "FREQ=WEEKLY;COUNT=3", dtstart: futureIso(2) },
        ALICE,
      );
      const other = yield* createSeries(
        { title: "Other", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(10) },
        BOB,
      );
      for (const from of [other.instances[0]!.id, "evt_nonexistent"]) {
        const err = yield* Effect.flip(
          updateSeries(
            series.id,
            { title: "Probe", scope: "this_and_following", from },
            "usr_alice",
          ),
        );
        expect(err._tag).toBe("ValidationError");
      }
      expect((yield* getSeries(series.id)).title).toBe("W");
      expect((yield* seriesRows(series.id)).map((r) => r.title)).toEqual(["W", "W", "W"]);
    }),
  ),
);

it.effect("updateSeries returns the template it wrote without reading it again", () => {
  const { layer, captured } = createCapturingTestLayer();
  return Effect.gen(function* () {
    const { series } = yield* createSeries(
      { title: "W", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(2) },
      ALICE,
    );
    captured.length = 0;
    const result = yield* updateSeries(series.id, { title: "Renamed" }, "usr_alice");
    expect(result.series.title).toBe("Renamed");
    expect(result.updated).toBe(2);
    expect(statementKinds(captured)).toEqual(["select", "update", "update"]);
  }).pipe(Effect.provide(layer));
});

it.effect("updateSeries refuses a series cancelled after it was read, writing no instance", () => {
  let target = "";
  const { layer, captured } = createCapturingTestLayer((sql, sqlite) => {
    if (target && /^update "event_series"/i.test(sql.trimStart())) {
      sqlite.run("UPDATE event_series SET status = 'cancelled' WHERE id = ?", [target]);
      target = "";
    }
  });
  return Effect.gen(function* () {
    const { series } = yield* createSeries(
      { title: "W", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(2) },
      ALICE,
    );
    target = series.id;
    captured.length = 0;
    const err = yield* Effect.flip(updateSeries(series.id, { title: "Renamed" }, "usr_alice"));
    expect(err._tag).toBe("ValidationError");
    expect(statementKinds(captured)).toEqual(["select", "update"]);
    expect((yield* seriesRows(series.id)).map((r) => r.title)).toEqual(["W", "W"]);
  }).pipe(Effect.provide(layer));
});

it.effect("updateSeries leaves instances a series cancel reached between its two writes", () => {
  let target = "";
  const { layer } = createCapturingTestLayer((sql, sqlite) => {
    if (target && /^update "events"/i.test(sql.trimStart())) {
      sqlite.run(
        "UPDATE events SET status = 'cancelled', cancelled_at = 1000, cancellation_reason = 'organiser' WHERE series_id = ?",
        [target],
      );
      target = "";
    }
  });
  return Effect.gen(function* () {
    const { series } = yield* createSeries(
      { title: "W", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(2) },
      ALICE,
    );
    target = series.id;
    const result = yield* updateSeries(series.id, { title: "Renamed" }, "usr_alice");
    expect(result.updated).toBe(0);
    expect((yield* seriesRows(series.id)).map((r) => r.title)).toEqual(["W", "W"]);
  }).pipe(Effect.provide(layer));
});

for (const until of ["nope", "+010000-01-01T00:00:00Z"]) {
  it.effect(`parseRRule rejects UNTIL=${until}`, () =>
    Effect.gen(function* () {
      const rejected = vi.spyOn(metrics, "metricSeriesRruleRejected");
      const err = yield* Effect.flip(parseRRule(`FREQ=WEEKLY;UNTIL=${until}`));
      expect(err.reason).toBe("parse_error");
      expect(rejected).toHaveBeenCalledWith("parse_error");
      rejected.mockRestore();
    }),
  );
}

for (const [freq, third] of [
  ["WEEKLY", "2030-06-18T18:00:00.000Z"],
  ["MONTHLY", "2030-08-04T18:00:00.000Z"],
] as const) {
  it.effect(`a ${freq} rule takes an instance at UNTIL, and not one a second after it`, () =>
    Effect.gen(function* () {
      const dtstart = moment("2030-06-04T18:00:00.000Z");
      const last = (until: string) =>
        Effect.map(parseRRule(`FREQ=${freq};UNTIL=${until}`, dtstart), (rule) =>
          expandRRule(rule, dtstart, moment("2100-01-01")).map((d) => iso(d)),
        );
      const upTo = yield* last(third);
      expect(upTo).toHaveLength(3);
      expect(upTo[2]).toBe(third);
      expect(yield* last(iso(moment(third).epochMilliseconds - 1_000))).toEqual(upTo.slice(0, 2));
    }),
  );
}

it.effect("a day BYDAY names twice makes one instance a week", () =>
  Effect.gen(function* () {
    const dtstart = moment("2030-06-03T18:00:00.000Z");
    const rule = yield* parseRRule("FREQ=WEEKLY;BYDAY=WE,MO,MO;COUNT=4", dtstart);
    const days = expandRRule(rule, dtstart, moment("2100-01-01")).map((d) => iso(d).slice(0, 10));
    expect(days).toEqual(["2030-06-03", "2030-06-05", "2030-06-10", "2030-06-12"]);
  }),
);

const storedSeries = Effect.gen(function* () {
  const { db } = yield* Db;
  return yield* Effect.promise(async () => ({
    series: await db.select().from(eventSeries),
    instances: await db.select().from(events).orderBy(events.startTime),
  }));
});

it.effect(
  "createSeries writes the series and its instances in two statements, and answers what it stored",
  () => {
    const { layer, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const made = yield* createSeries(
        {
          title: "Run club",
          rrule: "FREQ=MONTHLY;COUNT=3",
          dtstart: "2030-06-04T18:00:00.750Z",
          durationMinutes: 90,
        },
        ALICE,
      );
      expect(statementKinds(captured)).toEqual(["insert", "insert"]);
      const stored = yield* storedSeries;
      expect(stored.series.map((r) => JSON.stringify(r))).toEqual([JSON.stringify(made.series)]);
      expect(iso(made.series.materializedThrough)).toBe("2030-08-04T18:00:00.000Z");
      expect(stored.instances.map((r) => JSON.stringify(r))).toEqual(
        made.instances.map((r) => JSON.stringify(r)),
      );
      expect(stored.instances.map((r) => iso(r.startTime))).toEqual([
        "2030-06-04T18:00:00.000Z",
        "2030-07-04T18:00:00.000Z",
        "2030-08-04T18:00:00.000Z",
      ]);
      for (const instance of stored.instances) {
        const lasts = instance.endTime!.epochMilliseconds - instance.startTime.epochMilliseconds;
        expect(lasts).toBe(5_400_000);
      }
    }).pipe(Effect.provide(layer));
  },
);

it.effect("createSeries leaves no series when its instances cannot be written", () => {
  const { layer, db } = createTestLayerWithDb();
  return Effect.gen(function* () {
    db.$client.run(
      "CREATE TRIGGER refuse BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    const counted = vi.spyOn(metrics, "metricSeriesInstancesMaterialized");
    const created = vi.spyOn(metrics, "metricSeriesCreated");
    const err = yield* Effect.flip(
      createSeries({ title: "S", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(7) }, ALICE),
    );
    expect(err._tag).toBe("DatabaseError");
    expect(counted.mock.calls).toEqual([[2, "create", "error"]]);
    expect(created).not.toHaveBeenCalled();
    counted.mockRestore();
    created.mockRestore();
    expect(yield* storedSeries).toEqual({ series: [], instances: [] });
  }).pipe(Effect.provide(layer));
});

it.effect("createSeries stores a series whose rule reaches no date", () =>
  provide(
    Effect.gen(function* () {
      const dtstart = "2030-06-04T18:00:00.000Z";
      const { series, instances } = yield* createSeries(
        { title: "S", rrule: `FREQ=WEEKLY;BYDAY=MO;UNTIL=${dtstart}`, dtstart },
        ALICE,
      );
      expect(instances).toEqual([]);
      expect(iso(series.materializedThrough)).toBe(dtstart);
      expect((yield* storedSeries).series).toHaveLength(1);
    }),
  ),
);

it.effect("listInstances reads the series only when it finds no instance", () => {
  const { layer, captured } = createCapturingTestLayer();
  return Effect.gen(function* () {
    const { series } = yield* createSeries(
      { title: "S", rrule: "FREQ=WEEKLY;COUNT=2", dtstart: futureIso(7) },
      ALICE,
    );
    captured.length = 0;
    expect(yield* listInstances(series.id)).toHaveLength(2);
    expect(statementKinds(captured)).toEqual(["select"]);
    captured.length = 0;
    expect(yield* listInstances(series.id, { scope: "past", viewerId: null })).toEqual([]);
    expect(statementKinds(captured)).toEqual(["select", "select"]);
  }).pipe(Effect.provide(layer));
});
