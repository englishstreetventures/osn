import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  guestEvents,
  rsvpHouseholdAnswers,
  rsvpQuestions,
  rsvps,
} from "@cire/db";
import {
  MAX_LIVE_QUESTIONS_PER_EVENT,
  ORGANISER_PLUS_ONE_RSVP_ATTESTATION,
  ORGANISER_RSVP_ATTESTATION,
} from "@cire/dietary";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { rsvpBasisKeyFor } from "../../src/lib/rsvp-basis";
import { organiserRsvpService } from "../../src/services/organiser-rsvp";
import { heldAnswers } from "../../src/services/rsvp-answers";
import { recordStatements, setTier } from "../test-helpers";
import { guestNamed, seedPlusOne } from "../test-helpers/plus-one";

const ROOM_LEFT = 50;

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

const planOf = (db: TestDb, sql: string, params: unknown[]): string =>
  db.$client
    .query<{ detail: string }, string[]>(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...(params as string[]))
    .map((row) => row.detail)
    .join("\n");

function asked() {
  const db = createDb(":memory:");
  seedDb(db);
  setTier(db, BOOTSTRAP_WEDDING_ID, "gold");
  const ada = guestNamed(db, "Ada");
  const samId = seedPlusOne(db, ada.id, { firstName: "Sam" });
  const { eventId } = db.select().from(guestEvents).where(eq(guestEvents.guestId, ada.id)).get()!;
  const now = Temporal.Now.instant();
  db.insert(rsvpQuestions)
    .values(
      Array.from({ length: MAX_LIVE_QUESTIONS_PER_EVENT }, (_, i) => ({
        id: `rq_${i}`,
        weddingId: BOOTSTRAP_WEDDING_ID,
        eventId,
        kind: "text" as const,
        scope: i === 0 ? ("household" as const) : ("person" as const),
        prompt: `${i}?`,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .run();
  const { rev } = db.select().from(rsvpQuestions).get()!;
  return { db, adaId: ada.id, samId, eventId, rev };
}

describe("an organiser's read and save of one reply", () => {
  it("bind few enough values, on every path, to leave room below D1's 100", async () => {
    const { db, adaId, samId, eventId, rev } = asked();
    const key = rsvpBasisKeyFor("secret")!;
    const seen = recordStatements(db);
    for (const [guestId, name, attestation] of [
      [adaId, "", ORGANISER_RSVP_ATTESTATION.version],
      [samId, "Sam", ORGANISER_PLUS_ONE_RSVP_ATTESTATION.version],
    ] as const) {
      const target = { weddingId: BOOTSTRAP_WEDDING_ID, guestId, eventId };
      const save = async (over: Partial<Parameters<typeof organiserRsvpService.record>[0]>) => {
        const { basis, removedBy } = await run(db, organiserRsvpService.read(target, key));
        const status = over.status ?? "attending";
        await run(
          db,
          organiserRsvpService.record(
            {
              ...target,
              actorOsnProfileId: "usr_host",
              status,
              dietary: null,
              dietaryConsent: false,
              dietaryAttestation: "",
              dietaryAttestedName: name,
              basis,
              confirmedRemoval: status === "attending" ? [] : removedBy[status],
              ...over,
            },
            key,
          ),
        );
      };
      const answers = Array.from({ length: MAX_LIVE_QUESTIONS_PER_EVENT }, (_, i) => ({
        questionId: `rq_${i}`,
        rev,
        textValue: "Yes",
      })).slice(guestId === samId ? 1 : 0);
      const ticked = { dietaryConsent: true, dietaryAttestation: attestation };
      await save({ ...ticked, answers });
      await save({ ...ticked, answers, dietary: { text: "Halal", presets: ["halal"] } });
      await save({ dietary: { text: "", presets: [] } });
      await save({ status: "maybe" });
      await save({ status: "declined" });
    }
    expect(seen.length).toBeGreaterThan(20);
    const over = seen
      .filter((s) => s.params.length > ROOM_LEFT)
      .map((s) => `${s.params.length} binds: ${s.sql.slice(0, 80)}`);
    expect(over).toEqual([]);
  });

  it("finds the event's questions by the event, not by reading the wedding's", async () => {
    const { db, adaId, eventId } = asked();
    const seen = recordStatements(db);
    const target = { weddingId: BOOTSTRAP_WEDDING_ID, guestId: adaId, eventId };
    await run(db, organiserRsvpService.read(target, rsvpBasisKeyFor("secret")!));
    const read = seen.find((s) => s.sql.includes("asked_question"))!;
    expect(planOf(db, read.sql, [...read.params])).toMatch(
      /SEARCH asked_question USING INDEX \S+ \(event_id=\?\)/,
    );
  });
});

describe("the household answers' indexes", () => {
  it("find what one household holds at one event without reading every household's answer there", () => {
    const { db } = asked();
    const { sql, params } = db
      .select({ held: heldAnswers })
      .from(rsvps)
      .where(and(eq(rsvps.guestId, "g_1"), eq(rsvps.eventId, "evt_1")))
      .toSQL();
    expect(planOf(db, sql, params)).toMatch(
      /SEARCH held_household USING (COVERING )?INDEX rsvp_household_answers_family_event_idx \(family_id=\? AND event_id=\?\)/,
    );
  });

  it("find a question's answers by the question when it or its event is deleted", () => {
    const { db } = asked();
    const { sql, params } = db
      .delete(rsvpHouseholdAnswers)
      .where(and(eq(rsvpHouseholdAnswers.questionId, "q"), eq(rsvpHouseholdAnswers.eventId, "e")))
      .toSQL();
    expect(planOf(db, sql, params)).toMatch(
      /SEARCH rsvp_household_answers USING INDEX sqlite_autoindex_rsvp_household_answers_1 \(question_id=\?\)/,
    );
  });
});
