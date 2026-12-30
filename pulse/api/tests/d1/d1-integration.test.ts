import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setSystemTime,
  spyOn,
} from "bun:test";

import type { D1Database as DrizzleD1 } from "@cloudflare/workers-types";
import {
  eventComms,
  eventLineup,
  eventRsvps,
  events,
  eventSeries,
  pulseAccountOnboarding,
  pulseAccountPurges,
  pulseDeletionJobs,
  pulseEnrollmentNotices,
  pulseProfileAccounts,
  pulseUsers,
  pulseWebSessions,
} from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { createSchemaSql } from "@pulse/db/testing";
import { createD1Db, insertManyViaJsonEach } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { Miniflare } from "miniflare";

import * as metrics from "../../src/metrics";
import {
  cancelErasure,
  getDeletionStatus,
  previewDeletion,
  purgeAccount,
  requestErasure,
  runEventCancellationSweep,
  runHardDeleteSweep,
} from "../../src/services/accountErasure";
import { deleteEvent, listEvents } from "../../src/services/events";
import { completeOnboarding } from "../../src/services/onboarding";
import { inviteGuests, upsertRsvp } from "../../src/services/rsvps";
import { cancelSeries, createSeries } from "../../src/services/series";
import { webSessionService, type WebIdentity } from "../../src/services/webSession";
import { holdQueries } from "../helpers/held-query";
import { iso, moment, nowMs } from "../helpers/time";

/* eslint-disable no-await-in-loop */

let mf: Miniflare;
let layer: Layer.Layer<Db>;
let rawDb: ReturnType<typeof createD1Db>;

const run = <A, E>(eff: Effect.Effect<A, E, Db>): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provide(layer)));

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  const d1 = (await mf.getD1Database("DB")) as unknown as DrizzleD1;
  for (const stmt of createSchemaSql()) {
    await d1.prepare(stmt).run();
  }
  rawDb = createD1Db(d1);
  layer = Layer.succeed(Db, { db: rawDb });
});

afterAll(async () => {
  await mf?.dispose();
});

beforeEach(async () => {
  await rawDb.delete(pulseDeletionJobs);
  await rawDb.delete(pulseAccountPurges);
});

describe("pulse/api account erasure over real D1 (Miniflare)", () => {
  it("requestErasure commits a batch and getDeletionStatus reads it back", async () => {
    const out = await run(
      requestErasure({ profileId: "usr_p1", accountId: "acc_1", reason: "user_request" }),
    );
    expect(out.newlyScheduled).toBe(true);

    const status = await run(getDeletionStatus("usr_p1"));
    expect(status.scheduled).toBe(true);
  });

  it("only the account's last profile to leave asks left, and the last hard delete takes onboarding", async () => {
    const account = "acc_d1_two_profiles";
    await rawDb.insert(pulseProfileAccounts).values([
      { profileId: "usr_d1_first", accountId: account },
      { profileId: "usr_d1_last", accountId: account },
    ]);
    await rawDb.insert(pulseAccountOnboarding).values({ accountId: account, interests: "[]" });
    const notice = async () =>
      (
        await rawDb
          .select({ state: pulseEnrollmentNotices.state })
          .from(pulseEnrollmentNotices)
          .where(eq(pulseEnrollmentNotices.accountId, account))
          .all()
      )[0];
    const onboarding = () =>
      rawDb
        .select({ accountId: pulseAccountOnboarding.accountId })
        .from(pulseAccountOnboarding)
        .where(eq(pulseAccountOnboarding.accountId, account))
        .all();

    await run(requestErasure({ profileId: "usr_d1_first", accountId: account }));
    expect(await notice()).toBeUndefined();
    const last = await run(requestErasure({ profileId: "usr_d1_last", accountId: account }));
    expect(await notice()).toEqual({ state: "left" });

    expect(await run(runHardDeleteSweep({ nowMs: last.scheduledFor * 1_000 }))).toEqual({
      purged: 2,
    });
    expect(await onboarding()).toEqual([]);
    expect(await notice()).toBeUndefined();
  });

  it("cancelErasure clears the job via the async batch path", async () => {
    const now = moment();
    const hosted = (id: string) => ({
      id,
      title: id,
      startTime: moment(now.epochMilliseconds + 86_400_000),
      status: "upcoming" as const,
      visibility: "public" as const,
      guestListVisibility: "public" as const,
      joinPolicy: "open" as const,
      allowInterested: true,
      commsChannels: '["email"]',
      instanceOverride: false,
      createdByProfileId: "usr_p2",
      createdByName: "Leaving Host",
      createdAt: now,
      updatedAt: now,
    });
    await rawDb.insert(events).values(hosted("evt_p2_live"));
    await rawDb.insert(events).values({
      ...hosted("evt_p2_called_off"),
      status: "cancelled",
      cancelledAt: 1_000,
      cancellationReason: "organiser",
    });
    const read = async (id: string) =>
      (await rawDb.select().from(events).where(eq(events.id, id)).all())[0]!;

    await run(requestErasure({ profileId: "usr_p2", accountId: "acc_2" }));
    const left = await read("evt_p2_live");
    expect(left.status).toBe("cancelled");
    expect(left.cancellationReason).toBe("host_left");
    expect(left.hardDeleteAt).toBeGreaterThan(0);
    const calledOff = await read("evt_p2_called_off");
    expect(calledOff.hardDeleteAt).toBe(left.hardDeleteAt);
    expect(calledOff.cancellationReason).toBe("organiser");

    const cancelled = await run(cancelErasure("usr_p2"));
    expect(cancelled.cancelled).toBe(true);

    const status = await run(getDeletionStatus("usr_p2"));
    expect(status.scheduled).toBe(false);

    const restored = await read("evt_p2_live");
    expect(restored.status).toBe("upcoming");
    expect(restored.cancelledAt).toBeNull();
    expect(restored.cancellationReason).toBeNull();
    expect(restored.hardDeleteAt).toBeNull();
    const kept = await read("evt_p2_called_off");
    expect(kept.status).toBe("cancelled");
    expect(kept.cancelledAt).toBe(1_000);
    expect(kept.cancellationReason).toBe("organiser");
    expect(kept.hardDeleteAt).toBeNull();
  });

  it("purges an account that hosted more than 100 events", async () => {
    const now = moment();
    const hosted = Array.from({ length: 150 }, (_, i) => ({
      id: `evt_bulk_${i}`,
      title: `Event ${i}`,
      startTime: now,
      status: "upcoming" as const,
      visibility: "public" as const,
      guestListVisibility: "public" as const,
      joinPolicy: "open" as const,
      allowInterested: true,
      commsChannels: '["email"]',
      instanceOverride: false,
      createdByProfileId: "usr_bulk",
      createdByName: "Bulk Host",
      createdAt: now,
      updatedAt: now,
    }));
    await rawDb.run(insertManyViaJsonEach(events, hosted));

    const out = await run(purgeAccount("acc_bulk", ["usr_bulk"], { deleteEverything: true }));
    expect(out).toMatchObject({ purged: 1, alreadyProcessed: false });

    const left = await rawDb.select({ id: events.id }).from(events).all();
    expect(left.filter((e) => e.id.startsWith("evt_bulk_"))).toHaveLength(0);
  });

  it("keeps an answered series' instance for its guests and deletes the series, on D1's foreign keys", async () => {
    const { series } = await run(
      createSeries(
        {
          title: "Kept and gone",
          rrule: "FREQ=WEEKLY;COUNT=2",
          dtstart: iso(nowMs() + 2 * 86_400_000),
        },
        { createdByProfileId: "usr_keep", createdByName: "Keeper", createdByAvatar: null },
      ),
    );
    const instances = await rawDb
      .select({ id: events.id })
      .from(events)
      .where(eq(events.seriesId, series.id))
      .all();
    expect(instances).toHaveLength(2);
    const [kept, gone] = instances.map((row) => row.id) as [string, string];

    const out = await run(
      purgeAccount("acc_keep", ["usr_keep"], {
        answers: {
          [`pulse:event:${kept}`]: { choice: "cancel" },
          [`pulse:series:${series.id}`]: { choice: "delete" },
        },
      }),
    );

    expect(out.kept).toHaveLength(1);
    const left = await rawDb
      .select({ id: events.id, seriesId: events.seriesId, status: events.status })
      .from(events)
      .where(eq(events.createdByProfileId, "usr_keep"))
      .all();
    expect(left).toEqual([{ id: kept, seriesId: null, status: "cancelled" }]);
    expect(gone).not.toBe(kept);
    expect(
      await rawDb.select().from(eventSeries).where(eq(eventSeries.id, series.id)).all(),
    ).toEqual([]);
  });

  it("previews a series as one action and folds past 100 actions, grouped in one read on D1", async () => {
    const { series } = await run(
      createSeries(
        {
          title: "Grouped",
          rrule: "FREQ=WEEKLY;COUNT=3",
          dtstart: iso(nowMs() + 2 * 86_400_000),
        },
        { createdByProfileId: "usr_group", createdByName: "Grouper", createdByAvatar: null },
      ),
    );
    const actions = await run(previewDeletion(["usr_group"], 1_900_000_000));
    expect(actions.map((a) => [a.id, a.label])).toEqual([
      [`pulse:series:${series.id}`, 'You host 3 upcoming events of "Grouped".'],
    ]);

    const now = moment(nowMs() + 86_400_000);
    await rawDb.run(
      insertManyViaJsonEach(
        events,
        Array.from({ length: 101 }, (_, i) => ({
          id: `evt_fold_${i}`,
          title: `Fold ${i}`,
          startTime: now,
          status: "upcoming" as const,
          visibility: "public" as const,
          guestListVisibility: "public" as const,
          joinPolicy: "open" as const,
          allowInterested: true,
          commsChannels: '["email"]',
          instanceOverride: false,
          createdByProfileId: "usr_group",
          createdByName: "Grouper",
          createdAt: now,
          updatedAt: now,
        })),
      ),
    );
    const folded = await run(previewDeletion(["usr_group"], 1_900_000_000));
    expect(folded.map((a) => [a.id, a.label])).toEqual([
      ["pulse:events:all", "You host 104 upcoming events."],
    ]);
  });

  it("purgeAccount is idempotent via the replay ledger (batch insert on D1)", async () => {
    const first = await run(purgeAccount("acc_3", ["usr_p3"]));
    expect(first).toMatchObject({ purged: 1, alreadyProcessed: false });

    const second = await run(purgeAccount("acc_3", ["usr_p3"]));
    expect(second).toMatchObject({ purged: 0, alreadyProcessed: true });
  });
});

describe("pulse/api series cancel over real D1 (Miniflare)", () => {
  it("cancelSeries sends one batch and counts the instances it cancelled", async () => {
    const { series } = await run(
      createSeries(
        {
          title: "Weekly on D1",
          rrule: "FREQ=WEEKLY;COUNT=3",
          dtstart: iso(nowMs() + 2 * 86_400_000),
        },
        { createdByProfileId: "usr_series", createdByName: "Series Host", createdByAvatar: null },
      ),
    );
    const batch = spyOn(rawDb as unknown as { batch: (...a: unknown[]) => unknown }, "batch");
    try {
      const first = await run(cancelSeries(series.id, "usr_series"));
      expect(first.cancelled).toBe(3);
      expect(batch).toHaveBeenCalledTimes(1);
    } finally {
      batch.mockRestore();
    }
    const instances = await rawDb.select().from(events).where(eq(events.seriesId, series.id)).all();
    expect(instances.map((r) => [r.status, r.cancellationReason])).toEqual([
      ["cancelled", "organiser"],
      ["cancelled", "organiser"],
      ["cancelled", "organiser"],
    ]);
    const [closed] = await rawDb
      .select()
      .from(eventSeries)
      .where(eq(eventSeries.id, series.id))
      .all();
    expect(closed!.status).toBe("cancelled");
    expect((await run(cancelSeries(series.id, "usr_series"))).cancelled).toBe(0);
  });
});

describe("pulse/api web session revokes over real D1 (Miniflare)", () => {
  const START = moment("2030-01-01T00:00:00Z").epochMilliseconds;
  const at = (seconds: number): Temporal.Instant => {
    const now = moment(START + seconds * 1_000);
    setSystemTime(now.epochMilliseconds);
    return now;
  };
  const who = (osnProfileId: string): WebIdentity => ({
    osnProfileId,
    osnSub: "sub",
    email: null,
    handle: null,
    displayName: null,
    avatarUrl: null,
  });
  const PROFILES = Array.from({ length: 50 }, (_, i) => `usr_d1_revoked_${i}`);

  beforeEach(async () => {
    await rawDb.delete(pulseWebSessions);
  });
  afterEach(() => {
    setSystemTime();
  });

  it("ends the sessions of 50 profiles, refuses a sign-in that began before, and takes one that began after", async () => {
    const began = at(0);
    await run(webSessionService.create(who(PROFILES[0]!), began));
    await run(webSessionService.create(who(PROFILES[49]!), began));
    const other = await run(webSessionService.create(who("usr_d1_other"), began));

    at(1);
    expect(await run(webSessionService.revokeAllForProfiles(PROFILES))).toBe(2);
    expect(await rawDb.select().from(pulseWebSessions)).toHaveLength(51);
    await run(webSessionService.validate(other.token));

    at(3);
    const refusal = await run(Effect.flip(webSessionService.create(who(PROFILES[0]!), began)));
    expect(refusal._tag).toBe("WebSessionRevoked");
    expect(await rawDb.select().from(pulseWebSessions)).toHaveLength(51);

    const next = await run(webSessionService.create(who(PROFILES[0]!), at(4)));
    await run(webSessionService.validate(next.token));

    at(60);
    expect(await run(webSessionService.revokeAllForProfiles([PROFILES[0]!]))).toBe(1);
    at(5);
    await run(webSessionService.revokeAllForProfiles([PROFILES[0]!]));
    const [mark] = await rawDb
      .select()
      .from(pulseWebSessions)
      .where(eq(pulseWebSessions.id, `pwr_${PROFILES[0]!}`));
    expect(mark!.createdAt).toEqual(moment(START + 60_000));
    expect(mark!.expiresAt).toEqual(moment(START + 3_660_000));
  });
});

describe("pulse/api writes that share one batch over real D1 (Miniflare)", () => {
  const HOST = { createdByProfileId: "usr_one", createdByName: "One", createdByAvatar: null };
  const nextWeek = () => iso(nowMs() + 7 * 86_400_000);
  const only = (id: string) => eq(events.id, id);
  const add = async (id: string, values: Partial<typeof events.$inferInsert> = {}) => {
    const at = moment();
    await rawDb.insert(events).values({
      id,
      title: id,
      startTime: moment(nextWeek()),
      createdByProfileId: HOST.createdByProfileId,
      createdAt: at,
      updatedAt: at,
      ...values,
    });
  };
  const answer = (eventId: string, profileId: string) =>
    run(upsertRsvp(eventId, profileId, { status: "going", shareSource: "instagram" }));
  const batches = () => spyOn(rawDb as unknown as { batch: (...a: unknown[]) => unknown }, "batch");
  const weekly = { title: "Weekly", rrule: "FREQ=WEEKLY;COUNT=3" };

  beforeEach(async () => {
    for (const table of [eventRsvps, eventComms, eventLineup, events, eventSeries]) {
      await rawDb.delete(table);
    }
  });

  it("deletes an answered event with everything that hangs off it", async () => {
    await add("evt_full");
    await answer("evt_full", "usr_guest");
    const at = moment();
    await rawDb.insert(eventComms).values({
      id: "blast_full",
      eventId: "evt_full",
      channel: "email",
      body: "hi",
      sentByProfileId: "usr_one",
      createdAt: at,
    });
    await rawDb.insert(eventLineup).values({
      id: "lnp_full",
      eventId: "evt_full",
      artistName: "A",
      slotStart: at,
      slotEnd: at,
      createdAt: at,
    });
    const batch = batches();
    try {
      await run(deleteEvent("evt_full", "usr_one"));
      expect(batch).toHaveBeenCalledTimes(1);
    } finally {
      batch.mockRestore();
    }
    for (const table of [events, eventRsvps, eventComms, eventLineup]) {
      expect(await rawDb.select().from(table).all()).toEqual([]);
    }
  });

  it("refuses to delete an event the host's leave cancelled, and keeps its replies", async () => {
    await add("evt_left");
    await answer("evt_left", "usr_guest");
    await run(requestErasure({ profileId: "usr_one", accountId: "acc_one" }));
    const refusal = await run(Effect.flip(deleteEvent("evt_left", "usr_one")));
    expect(refusal._tag).toBe("ValidationError");
    expect(await rawDb.select().from(eventRsvps).all()).toHaveLength(1);
  });

  it("stores a first reply, its profile and its source, and refuses one to a cancelled event", async () => {
    await add("evt_reply");
    await rawDb.delete(pulseUsers);
    const stored = await answer("evt_reply", "usr_guest");
    expect(stored).toMatchObject({ status: "going", shareSourceFirst: "instagram" });
    expect((await rawDb.select().from(pulseUsers).all()).map((u) => u.profileId)).toEqual([
      "usr_guest",
    ]);
    const again = await run(
      upsertRsvp("evt_reply", "usr_guest", { status: "maybe", shareSource: "tiktok" }),
    );
    expect(again).toMatchObject({
      status: "maybe",
      shareSourceFirst: "instagram",
      shareSourceLast: "tiktok",
    });

    await rawDb.update(events).set({ status: "cancelled" }).where(only("evt_reply"));
    const refusal = await run(
      Effect.flip(upsertRsvp("evt_reply", "usr_late", { status: "going" })),
    );
    expect(refusal._tag).toBe("ValidationError");
    expect((await rawDb.select().from(eventRsvps).all()).map((r) => r.profileId)).toEqual([
      "usr_guest",
    ]);
  });

  it("invites more guests than a statement holds parameters, once each", async () => {
    await add("evt_many");
    await answer("evt_many", "usr_g0");
    const profileIds = Array.from({ length: 150 }, (_, i) => `usr_g${i}`);
    const invite = () => run(inviteGuests("evt_many", "usr_one", { profileIds }));
    expect(await invite()).toEqual({ invited: 149 });
    expect(await invite()).toEqual({ invited: 0 });
    expect(await rawDb.select().from(eventRsvps).all()).toHaveLength(150);
  });

  it("stores a series and its instances in one batch, and neither when the instances fail", async () => {
    const batch = batches();
    try {
      const { series, instances } = await run(
        createSeries({ ...weekly, dtstart: nextWeek(), durationMinutes: 90 }, HOST),
      );
      expect(batch).toHaveBeenCalledTimes(1);
      const stored = await rawDb.select().from(events).where(eq(events.seriesId, series.id)).all();
      expect(stored).toHaveLength(3);
      expect(stored.map((e) => e.id).toSorted()).toEqual(instances.map((e) => e.id).toSorted());
      for (const e of stored) {
        expect(e.endTime!.epochMilliseconds - e.startTime.epochMilliseconds).toBe(90 * 60_000);
      }
    } finally {
      batch.mockRestore();
    }

    await rawDb.delete(events);
    await rawDb.delete(eventSeries);
    await rawDb.run(
      "CREATE TRIGGER refuse_instances BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    try {
      const failure = await run(
        Effect.flip(createSeries({ ...weekly, dtstart: nextWeek() }, HOST)),
      );
      expect(failure._tag).toBe("DatabaseError");
      expect(await rawDb.select().from(eventSeries).all()).toEqual([]);
    } finally {
      await rawDb.run("DROP TRIGGER refuse_instances");
    }
  });

  it("cancels a series with its host's leave, brings it back, and deletes it once it is empty", async () => {
    const { series } = await run(createSeries({ ...weekly, dtstart: nextWeek() }, HOST));
    const state = async () => ({
      series: (await rawDb.select().from(eventSeries).all()).map((s) => s.status),
      events: (await rawDb.select().from(events).all()).map((e) => e.status),
    });
    const leave = () =>
      run(requestErasure({ profileId: "usr_one", accountId: "acc_one", reason: "user_request" }));

    await leave();
    expect(await state()).toEqual({
      series: ["cancelled"],
      events: ["cancelled", "cancelled", "cancelled"],
    });
    await run(cancelErasure("usr_one"));
    expect(await state()).toEqual({
      series: ["active"],
      events: ["upcoming", "upcoming", "upcoming"],
    });

    await leave();
    await add("evt_made_since", { seriesId: series.id });
    const due = (await rawDb.select().from(events).where(eq(events.seriesId, series.id)).all())
      .map((e) => e.hardDeleteAt ?? 0)
      .reduce((a, b) => Math.max(a, b));
    expect(await run(runEventCancellationSweep({ nowMs: due * 1_000 }))).toEqual({ purged: 3 });
    expect((await rawDb.select().from(events).all()).map((e) => e.id)).toEqual(["evt_made_since"]);
    expect(await rawDb.select().from(eventSeries).all()).toHaveLength(1);

    await rawDb
      .update(events)
      .set({ status: "cancelled", hardDeleteAt: due })
      .where(only("evt_made_since"));
    expect(await run(runEventCancellationSweep({ nowMs: due * 1_000 }))).toEqual({ purged: 1 });
    expect(await state()).toEqual({ series: [], events: [] });
  });

  it("stores a derived status once however many reads derive it", async () => {
    await add("evt_started", { startTime: moment(nowMs() - 60_000) });
    const counted = spyOn(metrics, "metricEventStatusTransitionBatch");
    const h = holdQueries(rawDb);
    const read = async () => {
      const list = listEvents({}).pipe(Effect.provide(Layer.succeed(Db, { db: h.db })));
      return (await Effect.runPromise(list)).map((e) => e.status);
    };
    try {
      const write = h.hold(/^update "events"/);
      const late = read();
      await write.reached;
      expect(await read()).toEqual(["ongoing"]);
      write.release();
      expect(await late).toEqual(["ongoing"]);
      expect(counted.mock.calls).toEqual([["upcoming", "ongoing", 1]]);
    } finally {
      counted.mockRestore();
    }
    const [stored] = await rawDb.select().from(events).where(only("evt_started")).all();
    expect(stored!.status).toBe("ongoing");
  });

  it("completes onboarding in one batch, and answers what the first completion stored", async () => {
    await rawDb
      .insert(pulseProfileAccounts)
      .values({ profileId: "usr_onboards", accountId: "acc_onboards" });
    const away = spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network"));
    const batch = batches();
    const complete = (interests: string[]) =>
      run(
        completeOnboarding("usr_onboards", {
          interests,
          notificationsOptIn: false,
          eventRemindersOptIn: false,
          notificationsPerm: "prompt",
          locationPerm: "prompt",
        }),
      );
    try {
      expect((await complete(["music"])).interests).toEqual(["music"]);
      expect(batch).toHaveBeenCalledTimes(1);
      expect((await complete(["food"])).interests).toEqual(["music"]);
    } finally {
      batch.mockRestore();
      away.mockRestore();
    }
  });
});
