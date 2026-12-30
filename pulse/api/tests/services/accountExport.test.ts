import { events, eventRsvps, pulseEnrollmentNotices } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";

import { collectExport } from "../../src/services/accountExport";
import { createCapturingTestLayer, createTestLayerWithDb, statementKinds } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";
import { moment } from "../helpers/time";

describe("collectExport", () => {
  it("reads the enrolment beside the profiles' own rows, and lists it last", async () => {
    const { db } = createTestLayerWithDb();
    const h = holdQueries(db);
    const at = moment("2030-06-01T10:00:00.000Z");
    await db.insert(events).values({
      id: "evt_1",
      title: "Party",
      startTime: at,
      createdByProfileId: "usr_alice",
      createdAt: at,
      updatedAt: at,
    });
    await db
      .insert(eventRsvps)
      .values({ id: "rsvp_1", eventId: "evt_1", profileId: "usr_alice", createdAt: at });
    await db
      .insert(pulseEnrollmentNotices)
      .values({ accountId: "acc_1", state: "joined", requestedAt: 1_900_000_000, sentAt: null });

    const holds = ["pulse_enrollment_notices", "event_rsvps", "events", "pulse_close_friends"].map(
      (table) => h.hold(new RegExp(`from "${table}"`)),
    );
    const collected = Effect.runPromise(
      collectExport("acc_1", ["usr_alice"]).pipe(Effect.provide(Layer.succeed(Db, { db: h.db }))),
    );
    await Promise.all(holds.map((hold) => hold.reached));
    for (const hold of holds) hold.release();

    const lines = await collected;
    expect(lines.map((line) => line.section)).toEqual([
      "pulse.rsvps",
      "pulse.events_hosted",
      "pulse.enrolment",
    ]);
    expect(lines.at(-1)!.record).toEqual({
      state: "joined",
      requestedAt: "2030-03-17T17:46:40.000Z",
      sentAt: null,
    });
  });

  it("reads the enrolment alone for an account with no profile", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const lines = await Effect.runPromise(collectExport("acc_1", []).pipe(Effect.provide(layer)));
    expect(lines).toEqual([]);
    expect(statementKinds(captured)).toEqual(["select"]);
  });
});
