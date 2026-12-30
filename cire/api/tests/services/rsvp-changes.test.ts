import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  families,
  guests,
  hostRsvpNotices,
  rsvpChanges,
  weddingHosts,
} from "@cire/db";
import { events as eventsData } from "@cire/db/seed";
import { Temporal } from "@shared/temporal";
import { and, asc, eq, sql } from "drizzle-orm";
import { Cause, Effect, Exit } from "effect";

import { commitBatch, DbService } from "../../src/db";
import { createDb, seedDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import {
  buildHostStatusStatement,
  buildRecordStatement,
  buildUnseenHouseholdsQuery,
  buildUnseenPairsQuery,
  classifyRsvpChanges,
  FEED_ITEM_LIMIT,
  pairKey,
  RSVP_CHANGE_RETENTION_MS,
  rsvpChangeService,
  summariseHouseholds,
  summarisePairs,
  UNSEEN_PAIR_LIMIT,
  UNSEEN_SCAN_LIMIT,
  type PriorReply,
  type RsvpChangeError,
} from "../../src/services/rsvp-changes";
import { beforeStatement } from "../test-helpers";
import { counterValue } from "../test-helpers/metrics-harness";
import { insertWedding, ownerSeat } from "../test-helpers/wedding";

const OWNER = "usr_dev_bootstrap_owner";
const EDITOR = "usr_changes_editor";
const RECORDER = "usr_changes_recorder";
const HINDU = eventsData.hindu.id;
const RECEPTION = eventsData.reception.id;

function fixture() {
  const db = createDb(":memory:");
  seedDb(db);
  const rows = db
    .select({ id: guests.id, firstName: guests.firstName, familyId: guests.familyId })
    .from(guests)
    .all();
  const ada = rows.find((g) => g.firstName === "Ada")!;
  const bo = rows.find((g) => g.firstName === "Bo")!;
  return { db, ada, bo };
}

const seatEditor = (db: TestDb) =>
  db
    .insert(weddingHosts)
    .values({ ...ownerSeat(BOOTSTRAP_WEDDING_ID, EDITOR), role: "editor" })
    .run();

async function ok<A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>): Promise<A> {
  const exit = await Effect.runPromiseExit(effect.pipe(Effect.provideService(DbService, db)));
  if (Exit.isFailure(exit)) throw new Error(`expected success, got ${Cause.pretty(exit.cause)}`);
  return exit.value;
}

function seedMates(
  db: TestDb,
  { id, familyId }: { id: string; familyId: string },
  count: number,
): string[] {
  const at = Temporal.Now.instant();
  const mates = Array.from({ length: count }, (_, i) => `${id}-${i}`);
  db.insert(guests)
    .values(
      mates.map((mate) => ({
        id: mate,
        familyId,
        firstName: "Mate",
        createdAt: at,
        updatedAt: at,
      })),
    )
    .run();
  return mates;
}

async function record(
  db: TestDb,
  changes: {
    guestId: string;
    eventId: string | null;
    kind: "reply_new" | "reply_edited" | "plus_one_added";
  }[],
  at = Temporal.Now.instant(),
) {
  const statement = buildRecordStatement(db, { weddingId: BOOTSTRAP_WEDDING_ID, changes }, at);
  if (statement) await commitBatch(db, [statement]);
}

async function recordHostStatus(
  db: TestDb,
  who: { id: string; familyId: string },
  eventId: string,
  at = Temporal.Now.instant(),
) {
  await commitBatch(db, [
    buildHostStatusStatement(
      db,
      {
        weddingId: BOOTSTRAP_WEDDING_ID,
        guestId: who.id,
        eventId,
        osnProfileId: RECORDER,
      },
      at,
    ),
  ]);
}

const reply = (
  guestId: string,
  eventId: string,
  status: "attending" | "declined" | "maybe",
  dietary = "",
  dietaryPresets: readonly ("vegetarian" | "nuts" | "halal")[] = [],
) => ({ guestId, eventId, status, dietary, dietaryPresets });

describe("classifyRsvpChanges", () => {
  const prior = (entries: [string, string, PriorReply][]) =>
    new Map(entries.map(([g, e, p]) => [pairKey(g, e), p]));

  it("calls changed dietary text an edit", () => {
    const before = prior([["g1", "e1", { status: "attending", dietary: "", dietaryPresets: "" }]]);
    expect(classifyRsvpChanges(before, [reply("g1", "e1", "attending", "no nuts")])).toEqual([
      { guestId: "g1", eventId: "e1", kind: "reply_edited" },
    ]);
  });

  it("calls changed dietary picks an edit, whatever order they arrive in", () => {
    const before = prior([
      ["g1", "e1", { status: "attending", dietary: "", dietaryPresets: "vegetarian,nuts" }],
    ]);
    expect(
      classifyRsvpChanges(before, [reply("g1", "e1", "attending", "", ["nuts", "vegetarian"])]),
    ).toEqual([]);
    expect(
      classifyRsvpChanges(before, [reply("g1", "e1", "attending", "", ["vegetarian"])]),
    ).toEqual([{ guestId: "g1", eventId: "e1", kind: "reply_edited" }]);
  });

  it("classifies a pair named twice in one body once, from its last entry", () => {
    const before = prior([["g1", "e1", { status: "attending", dietary: "", dietaryPresets: "" }]]);
    expect(
      classifyRsvpChanges(before, [
        reply("g1", "e1", "declined"),
        reply("g2", "e1", "attending"),
        reply("g1", "e1", "attending"),
      ]),
    ).toEqual([{ guestId: "g2", eventId: "e1", kind: "reply_new" }]);
  });
});

describe("buildRecordStatement", () => {
  it("returns nothing to run for no changes", () => {
    const { db } = fixture();
    expect(
      buildRecordStatement(
        db,
        { weddingId: BOOTSTRAP_WEDDING_ID, changes: [] },
        Temporal.Now.instant(),
      ),
    ).toBeNull();
  });

  it("writes every change, plus-one kinds with no event, in one statement", async () => {
    const { db, ada } = fixture();
    const at = Temporal.Instant.from("2026-09-20T10:00:00Z");
    const statement = buildRecordStatement(
      db,
      {
        weddingId: BOOTSTRAP_WEDDING_ID,
        changes: [
          { guestId: ada.id, eventId: HINDU, kind: "reply_new" },
          { guestId: ada.id, eventId: null, kind: "plus_one_added" },
        ],
        actorGuestId: ada.id,
      },
      at,
    );
    expect(statement).not.toBeNull();
    await commitBatch(db, [statement!]);
    const rows = db.select().from(rsvpChanges).orderBy(asc(rsvpChanges.seq)).all();
    expect(rows).toEqual([
      {
        seq: rows[0]!.seq,
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: ada.familyId,
        guestId: ada.id,
        eventId: HINDU,
        kind: "reply_new",
        createdAt: Temporal.Instant.from("2026-09-20T10:00:00Z"),
        actorGuestId: ada.id,
        actorOsnProfileId: null,
      },
      {
        seq: rows[0]!.seq + 1,
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: ada.familyId,
        guestId: ada.id,
        eventId: null,
        kind: "plus_one_added",
        createdAt: Temporal.Instant.from("2026-09-20T10:00:00Z"),
        actorGuestId: ada.id,
        actorOsnProfileId: null,
      },
    ]);
  });

  it("writes no row for a guest who is gone, and the rest of the set", async () => {
    const { db, ada } = fixture();
    await record(db, [
      { guestId: "g_gone", eventId: HINDU, kind: "reply_new" },
      { guestId: ada.id, eventId: HINDU, kind: "reply_new" },
    ]);
    const rows = db.select().from(rsvpChanges).all();
    expect(rows.map((r) => r.guestId)).toEqual([ada.id]);
  });

  it("binds the whole change set as one parameter, so 200 rows stay under D1's cap", () => {
    const { db, ada } = fixture();
    const changes = Array.from({ length: 200 }, (_, i) => ({
      guestId: `${ada.id}-${i}`,
      eventId: HINDU,
      kind: "reply_new" as const,
    }));
    const statement = buildRecordStatement(
      db,
      { weddingId: BOOTSTRAP_WEDDING_ID, changes },
      Temporal.Now.instant(),
    ) as unknown as { toSQL(): { params: unknown[] } };
    expect(statement.toSQL().params.length).toBeLessThan(10);
  });
});

describe("buildHostStatusStatement", () => {
  it("writes one host_status_set row naming the organiser, not a household member", async () => {
    const { db, ada } = fixture();
    const at = Temporal.Instant.from("2026-09-21T10:00:00Z");
    await recordHostStatus(db, ada, HINDU, at);
    const rows = db.select().from(rsvpChanges).all();
    expect(rows).toEqual([
      {
        seq: rows[0]!.seq,
        weddingId: BOOTSTRAP_WEDDING_ID,
        familyId: ada.familyId,
        guestId: ada.id,
        eventId: HINDU,
        kind: "host_status_set",
        createdAt: at,
        actorGuestId: null,
        actorOsnProfileId: RECORDER,
      },
    ]);
  });
});

describe("summariseHouseholds", () => {
  const group = (
    familyId: string,
    kind: "reply_new" | "reply_edited" | "plus_one_added",
    last: number,
    extra: { households?: number; scanned?: number } = {},
  ) => ({
    familyId,
    familyName: familyId.toUpperCase(),
    kind,
    last,
    at: last * 10,
    households: extra.households ?? 2,
    scanned: extra.scanned ?? 5,
  });

  it("is empty when nothing is unseen", () => {
    expect(summariseHouseholds([])).toEqual({ households: 0, truncated: false, items: [] });
  });

  it("folds groups into households, newest first, kinds in a fixed order", () => {
    const summary = summariseHouseholds([
      group("fam_a", "plus_one_added", 8),
      group("fam_b", "reply_edited", 9),
      group("fam_a", "reply_new", 7),
      group("fam_b", "reply_new", 6),
    ]);
    expect(summary).toEqual({
      households: 2,
      truncated: false,
      items: [
        {
          familyId: "fam_b",
          familyName: "FAM_B",
          kinds: ["reply_new", "reply_edited"],
          at: "1970-01-01T00:01:30.000Z",
        },
        {
          familyId: "fam_a",
          familyName: "FAM_A",
          kinds: ["reply_new", "plus_one_added"],
          at: "1970-01-01T00:01:20.000Z",
        },
      ],
    });
  });

  it("calls the count a floor only past the scan limit", () => {
    expect(
      summariseHouseholds([group("fam_a", "reply_new", 1, { scanned: UNSEEN_SCAN_LIMIT })])
        .truncated,
    ).toBe(false);
    expect(
      summariseHouseholds([group("fam_a", "reply_new", 1, { scanned: UNSEEN_SCAN_LIMIT + 1 })])
        .truncated,
    ).toBe(true);
  });
});

describe("summarisePairs", () => {
  const pair = (guestId: string, first: number, last: number) => ({
    guestId,
    eventId: "e1",
    first,
    last,
  });

  it("marks nothing when nothing is unseen", () => {
    expect(summarisePairs([], 3)).toEqual({ markSeq: 0, rows: [] });
  });

  it("marks up to the newest change it read when every pair is shown", () => {
    expect(summarisePairs([pair("g1", 4, 12), pair("g2", 5, 6)], 3)).toEqual({
      markSeq: 12,
      rows: [
        { guestId: "g1", eventId: "e1" },
        { guestId: "g2", eventId: "e1" },
      ],
    });
  });

  it("marks up to the newest change when exactly the limit is shown", () => {
    const summary = summarisePairs([pair("g1", 4, 40), pair("g2", 5, 6)], 2);
    expect(summary.rows).toHaveLength(2);
    expect(summary.markSeq).toBe(40);
  });

  it("stops the marker just below the first pair left out", () => {
    const summary = summarisePairs([pair("g1", 4, 40), pair("g2", 5, 6), pair("g3", 9, 9)], 2);
    expect(summary.rows.map((r) => r.guestId)).toEqual(["g1", "g2"]);
    expect(summary.markSeq).toBe(8);
  });
});

describe("rsvpChangeService.feed", () => {
  it("shows only changes past this organiser's own marker", async () => {
    const { db, ada, bo } = fixture();
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }]);
    const first = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(first.households).toBe(1);

    const table = await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER));
    await ok(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, table.markSeq));
    await record(db, [{ guestId: bo.id, eventId: RECEPTION, kind: "reply_edited" }]);

    const owner = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(owner.items.map((i) => i.familyId)).toEqual([bo.familyId]);
    expect((await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER))).rows).toEqual([
      { guestId: bo.id, eventId: RECEPTION },
    ]);

    const editor = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, EDITOR));
    expect(editor.households).toBe(2);
  });

  it("names the household from its current row", async () => {
    const { db, ada } = fixture();
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }]);
    const [family] = db
      .select({ familyName: families.familyName })
      .from(families)
      .where(eq(families.id, ada.familyId))
      .all();
    const feed = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(feed.items[0]!.familyName).toBe(family!.familyName);
  });

  it("never shows another wedding's changes", async () => {
    const { db, ada } = fixture();
    const now = Temporal.Now.instant();
    insertWedding(db, {
      id: "wed_elsewhere",
      slug: "elsewhere",
      displayName: "Elsewhere",
      createdAt: now,
      updatedAt: now,
      owners: [OWNER],
    });
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }]);
    const feed = await ok(db, rsvpChangeService.feed("wed_elsewhere", OWNER));
    expect(feed.households).toBe(0);
    expect(await ok(db, rsvpChangeService.unseenRows("wed_elsewhere", OWNER))).toEqual({
      markSeq: 0,
      rows: [],
    });
  });

  it("leaves an organiser's status saves out of the card and the badges", async () => {
    const { db, ada, bo } = fixture();
    await recordHostStatus(db, ada, HINDU);
    expect(await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER))).toEqual({
      households: 0,
      truncated: false,
      items: [],
    });
    expect(await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER))).toEqual({
      markSeq: 0,
      rows: [],
    });

    await record(db, [{ guestId: bo.id, eventId: RECEPTION, kind: "reply_edited" }]);
    await recordHostStatus(db, ada, RECEPTION);
    const feed = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(feed.households).toBe(1);
    expect(feed.items.map((i) => [i.familyId, i.kinds])).toEqual([[bo.familyId, ["reply_edited"]]]);
    const table = await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(table.rows).toEqual([{ guestId: bo.id, eventId: RECEPTION }]);
    const [boRow] = db
      .select({ seq: rsvpChanges.seq })
      .from(rsvpChanges)
      .where(eq(rsvpChanges.kind, "reply_edited"))
      .all();
    expect(table.markSeq).toBe(boRow!.seq);
  });

  it("badges household changes on either side of organiser saves", async () => {
    const { db, ada, bo } = fixture();
    await record(db, [{ guestId: bo.id, eventId: HINDU, kind: "reply_new" }]);
    for (let i = 0; i < 3; i++) await recordHostStatus(db, ada, HINDU);
    await record(db, [{ guestId: ada.id, eventId: RECEPTION, kind: "reply_new" }]);
    const feed = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(feed.households).toBe(2);
    expect(feed.truncated).toBe(false);
    const table = await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(table.rows).toEqual([
      { guestId: bo.id, eventId: HINDU },
      { guestId: ada.id, eventId: RECEPTION },
    ]);
  });

  it("keeps a status save out once an organiser's erasure has removed their id", async () => {
    const { db, ada } = fixture();
    await recordHostStatus(db, ada, HINDU);
    db.update(rsvpChanges)
      .set({ actorOsnProfileId: "" })
      .where(eq(rsvpChanges.actorOsnProfileId, RECORDER))
      .run();
    expect(db.select({ kind: rsvpChanges.kind }).from(rsvpChanges).all()).toEqual([
      { kind: "host_status_set" },
    ]);
    expect(await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER))).toEqual({
      households: 0,
      truncated: false,
      items: [],
    });
    expect(await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER))).toEqual({
      markSeq: 0,
      rows: [],
    });
  });

  it("reads each window once, through the household index, ranging on seq", () => {
    const { db } = fixture();
    for (const build of [buildUnseenHouseholdsQuery, buildUnseenPairsQuery]) {
      const { sql: text, params } = build(db, BOOTSTRAP_WEDDING_ID, OWNER).toSQL();
      const lines = db.$client
        .query<{ detail: string }, never[]>(`EXPLAIN QUERY PLAN ${text}`)
        .all(...(params as never[]))
        .map((r) => r.detail)
        .filter((detail) => /\b(SEARCH|SCAN) rsvp_changes\b/.test(detail));
      expect(lines).toEqual([
        expect.stringMatching(
          /^SEARCH rsvp_changes USING (COVERING )?INDEX rsvp_changes_wedding_actor_idx \(wedding_id=\? AND actor_osn_profile_id=\? AND rowid>\?\)$/,
        ),
      ]);
    }
    expect(UNSEEN_SCAN_LIMIT).toBe(5000);
    expect(UNSEEN_PAIR_LIMIT).toBe(500);
  });
});

describe("rsvpChangeService.markSeen", () => {
  it("clamps to the newest household change, past any later status save", async () => {
    const { db, ada } = fixture();
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }]);
    await recordHostStatus(db, ada, RECEPTION);
    const [household] = db
      .select({ seq: rsvpChanges.seq })
      .from(rsvpChanges)
      .where(eq(rsvpChanges.kind, "reply_new"))
      .all();
    expect(await ok(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, 1_000_000))).toBe(
      household!.seq,
    );
  });

  it("never moves the marker past the wedding's newest change", async () => {
    const { db, ada } = fixture();
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }]);
    const [newest] = db.select({ seq: rsvpChanges.seq }).from(rsvpChanges).all();
    const seen = await ok(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, 1_000_000));
    expect(seen).toBe(newest!.seq);

    await record(db, [{ guestId: ada.id, eventId: RECEPTION, kind: "reply_new" }]);
    const table = await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(table.rows).toEqual([{ guestId: ada.id, eventId: RECEPTION }]);
  });

  it("never moves the marker backwards", async () => {
    const { db, ada } = fixture();
    await record(db, [
      { guestId: ada.id, eventId: HINDU, kind: "reply_new" },
      { guestId: ada.id, eventId: RECEPTION, kind: "reply_new" },
    ]);
    const table = await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER));
    await ok(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, table.markSeq));
    const again = await ok(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, 0));
    expect(again).toBe(table.markSeq);
  });
});

describe("rsvpChangeService.setDigest", () => {
  const notices = (db: TestDb, profile: string) =>
    db
      .select()
      .from(hostRsvpNotices)
      .where(
        and(
          eq(hostRsvpNotices.weddingId, BOOTSTRAP_WEDDING_ID),
          eq(hostRsvpNotices.osnProfileId, profile),
        ),
      )
      .all()[0];

  it("turns the digest off and on for one organiser only", async () => {
    const { db } = fixture();
    seatEditor(db);
    await ok(db, rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, EDITOR, false));
    expect(notices(db, EDITOR)?.digestEnabled).toBe(false);
    expect(notices(db, OWNER)?.digestEnabled ?? true).toBe(true);
    await ok(db, rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, EDITOR, true));
    expect(notices(db, EDITOR)?.digestEnabled).toBe(true);
  });

  it("starts a re-enabled digest after the changes made while it was off", async () => {
    const { db, ada } = fixture();
    seatEditor(db);
    await ok(db, rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, EDITOR, false));
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }]);
    const [newest] = db.select({ seq: rsvpChanges.seq }).from(rsvpChanges).all();
    await ok(db, rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, EDITOR, true));
    expect(notices(db, EDITOR)?.digestSeq).toBe(newest!.seq);
  });

  it("leaves a digest that was already on where it was", async () => {
    const { db, ada } = fixture();
    seatEditor(db);
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }]);
    await ok(db, rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, EDITOR, true));
    expect(notices(db, EDITOR)?.digestSeq).toBe(0);
  });

  const AT = Temporal.Instant.from("2026-09-27T04:00:00Z");
  const setAt = (db: TestDb, enabled: boolean, seconds: number) =>
    ok(db, rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, EDITOR, enabled, AT.add({ seconds })));
  const generation = (db: TestDb) => notices(db, EDITOR)?.digestGeneration;

  it("raises the generation when a digest that was off goes on, and at no other write", async () => {
    const { db } = fixture();
    seatEditor(db);
    await setAt(db, true, 0);
    expect(generation(db)).toBe(0);
    await setAt(db, false, 1);
    expect(generation(db)).toBe(0);
    await setAt(db, true, 2);
    const raised = generation(db)!;
    expect(raised).toBeGreaterThan(0);

    await setAt(db, true, 3);
    await ok(
      db,
      rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, EDITOR, 0, AT.add({ seconds: 4 })),
    );
    await setAt(db, false, 5);
    await setAt(db, false, 6);
    expect(generation(db)).toBe(raised);
  });

  it("never gives a generation twice, even within a second or with a clock behind", async () => {
    const { db } = fixture();
    seatEditor(db);
    const seen: number[] = [];
    for (const seconds of [0, 0, -60]) {
      // oxlint-disable-next-line no-await-in-loop -- one switch after the other
      await setAt(db, false, seconds);
      // oxlint-disable-next-line no-await-in-loop -- one switch after the other
      await setAt(db, true, seconds);
      seen.push(generation(db)!);
    }
    expect(new Set(seen).size).toBe(3);
    expect(seen).toEqual(seen.toSorted((a, b) => a - b));
  });

  it("raises the generation once when two switch-ons meet", async () => {
    const { db } = fixture();
    seatEditor(db);
    await setAt(db, false, 0);
    let first: number | undefined;
    beforeStatement(db, /^insert into "host_rsvp_notices"/i, () => {
      db.update(hostRsvpNotices).set({ digestEnabled: true, digestGeneration: 1 }).run();
      first = generation(db);
    });
    await setAt(db, true, 1);
    expect(first).toBe(1);
    expect(generation(db)).toBe(1);
  });
});

describe("the notice row a mark-seen or a switch-on writes", () => {
  const WRITES = [
    [
      "a mark-seen",
      (now?: Temporal.Instant) => rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, EDITOR, 0, now),
    ],
    [
      "a switch-on",
      (now?: Temporal.Instant) =>
        rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, EDITOR, true, now),
    ],
  ] as const;
  const updatedAt = (db: TestDb) =>
    db.select({ at: hostRsvpNotices.updatedAt }).from(hostRsvpNotices).all();

  it.each(WRITES)("%s never moves its time back, and moves it on", async (_n, write) => {
    const { db } = fixture();
    seatEditor(db);
    const later = Temporal.Instant.from("2026-09-27T04:00:10Z");
    const latest = Temporal.Instant.from("2026-09-27T04:00:11Z");
    await ok<unknown, RsvpChangeError>(db, write(later));
    await ok<unknown, RsvpChangeError>(db, write(Temporal.Instant.from("2026-09-27T04:00:05Z")));
    expect(updatedAt(db)).toEqual([{ at: later }]);
    await ok<unknown, RsvpChangeError>(db, write(latest));
    expect(updatedAt(db)).toEqual([{ at: latest }]);
  });

  it.each(WRITES)("%s leaves none for a host whose seat goes first", async (_n, write) => {
    const { db } = fixture();
    seatEditor(db);
    beforeStatement(db, /^insert into "host_rsvp_notices"/i, () => {
      db.delete(weddingHosts).where(eq(weddingHosts.osnProfileId, EDITOR)).run();
    });
    await ok<unknown, RsvpChangeError>(db, write());
    expect(
      db.select().from(weddingHosts).where(eq(weddingHosts.osnProfileId, EDITOR)).all(),
    ).toEqual([]);
    expect(updatedAt(db)).toEqual([]);
  });
});

describe("rsvpChangeService.sweepExpired", () => {
  it("deletes rows older than the retention window and nothing newer", async () => {
    const { db, ada } = fixture();
    const now = Temporal.Instant.from("2026-09-27T04:00:00Z");
    const old = now.subtract({ milliseconds: RSVP_CHANGE_RETENTION_MS + 1000 });
    const fresh = now.subtract({ milliseconds: RSVP_CHANGE_RETENTION_MS - 60_000 });
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }], old);
    await record(db, [{ guestId: ada.id, eventId: RECEPTION, kind: "reply_new" }], fresh);
    const deleted = await ok(db, rsvpChangeService.sweepExpired(now));
    expect(deleted).toBe(1);
    expect(db.select({ eventId: rsvpChanges.eventId }).from(rsvpChanges).all()).toEqual([
      { eventId: RECEPTION },
    ]);
  });

  it("deletes an organiser's status saves on the same 90 days", async () => {
    const { db, ada } = fixture();
    const now = Temporal.Instant.from("2026-09-27T04:00:00Z");
    const old = now.subtract({ milliseconds: RSVP_CHANGE_RETENTION_MS + 1000 });
    const fresh = now.subtract({ milliseconds: RSVP_CHANGE_RETENTION_MS - 60_000 });
    await recordHostStatus(db, ada, HINDU, old);
    await recordHostStatus(db, ada, RECEPTION, fresh);
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }], old);
    expect(await ok(db, rsvpChangeService.sweepExpired(now))).toBe(2);
    expect(
      db.select({ eventId: rsvpChanges.eventId, kind: rsvpChanges.kind }).from(rsvpChanges).all(),
    ).toEqual([{ eventId: RECEPTION, kind: "host_status_set" }]);
  });
});

describe("rsvp_changes cascade", () => {
  it("goes with its household", async () => {
    const { db, ada, bo } = fixture();
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }]);
    await record(db, [{ guestId: bo.id, eventId: HINDU, kind: "reply_new" }]);
    await recordHostStatus(db, ada, RECEPTION);
    db.delete(families).where(eq(families.id, ada.familyId)).run();
    expect(db.select({ familyId: rsvpChanges.familyId }).from(rsvpChanges).all()).toEqual([
      { familyId: bo.familyId },
    ]);
  });
});

describe("typed failures", () => {
  const flip = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
    Effect.runPromise(effect.pipe(Effect.flip, Effect.provideService(DbService, db)));

  it("fails both feed reads as RsvpChangeError, never a defect", async () => {
    const { db } = fixture();
    db.run(sql`DROP TABLE rsvp_changes`);
    expect(await flip(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER))).toMatchObject({
      _tag: "RsvpChangeError",
      op: "feed",
    });
    expect(await flip(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER))).toMatchObject(
      { _tag: "RsvpChangeError", op: "feed" },
    );
  });

  it("fails markSeen, setDigest and sweepExpired as RsvpChangeError, never a defect", async () => {
    const { db } = fixture();
    db.run(sql`DROP TABLE host_rsvp_notices`);
    expect(
      await flip(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, 1)),
    ).toMatchObject({ _tag: "RsvpChangeError", op: "seen" });
    expect(
      await flip(db, rsvpChangeService.setDigest(BOOTSTRAP_WEDDING_ID, OWNER, false)),
    ).toMatchObject({ _tag: "RsvpChangeError", op: "digest" });

    db.run(sql`DROP TABLE rsvp_changes`);
    const before = await counterValue(CIRE_METRICS.rsvpChangeSwept, { result: "error" });
    expect(await flip(db, rsvpChangeService.sweepExpired(Temporal.Now.instant()))).toMatchObject({
      _tag: "RsvpChangeError",
      op: "sweep",
    });
    expect(await counterValue(CIRE_METRICS.rsvpChangeSwept, { result: "error" })).toBe(before + 1);
  });

  it("counts the rows a sweep deletes", async () => {
    const { db, ada } = fixture();
    const now = Temporal.Instant.from("2026-09-27T04:00:00Z");
    const old = now.subtract({ milliseconds: RSVP_CHANGE_RETENTION_MS + 1000 });
    await record(
      db,
      [
        { guestId: ada.id, eventId: HINDU, kind: "reply_new" },
        { guestId: ada.id, eventId: RECEPTION, kind: "reply_new" },
      ],
      old,
    );
    const before = await counterValue(CIRE_METRICS.rsvpChangeSwept, { result: "ok" });
    await ok(db, rsvpChangeService.sweepExpired(now));
    expect(await counterValue(CIRE_METRICS.rsvpChangeSwept, { result: "ok" })).toBe(before + 2);
  });
});

describe("markSeen on a wedding with no changes", () => {
  it("stores 0 whatever is sent", async () => {
    const { db } = fixture();
    expect(await ok(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, 42))).toBe(0);
  });
});

describe("the feed's limits", () => {
  it("calls exactly the scan limit whole, and one more row a floor", async () => {
    const { db, ada } = fixture();
    const mates = seedMates(db, ada, 10);
    const changes = Array.from({ length: UNSEEN_SCAN_LIMIT }, (_, i) => ({
      guestId: mates[i % 10]!,
      eventId: HINDU,
      kind: "reply_edited" as const,
    }));
    await record(db, changes);
    const full = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(full).toMatchObject({ households: 1, truncated: false });

    await record(db, [{ guestId: ada.id, eventId: RECEPTION, kind: "reply_new" }]);
    const over = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(over).toMatchObject({ households: 1, truncated: true });
  });

  it("badges the oldest pairs first, and marks seen only what it badged", async () => {
    const { db, ada, bo } = fixture();
    await record(db, [{ guestId: bo.id, eventId: HINDU, kind: "reply_new" }]);
    const flood = seedMates(db, ada, UNSEEN_PAIR_LIMIT + 100).map((guestId) => ({
      guestId,
      eventId: HINDU,
      kind: "reply_new" as const,
    }));
    await record(db, flood);

    const first = await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(first.rows).toHaveLength(UNSEEN_PAIR_LIMIT);
    expect(first.rows[0]).toEqual({ guestId: bo.id, eventId: HINDU });
    await ok(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, first.markSeq));

    const second = await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER));
    const shown = new Set([...first.rows, ...second.rows].map((r) => r.guestId));
    expect(second.rows).toHaveLength(101);
    expect(shown.size).toBe(UNSEEN_PAIR_LIMIT + 101);
    await ok(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, second.markSeq));
    expect(await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER))).toEqual({
      markSeq: 0,
      rows: [],
    });
  });

  it("does not let one household's repeated edits crowd another out of the card", async () => {
    const { db, ada, bo } = fixture();
    await record(db, [{ guestId: bo.id, eventId: HINDU, kind: "reply_new" }]);
    const mates = seedMates(db, ada, 50);
    for (let i = 0; i < 20; i++) {
      await record(
        db,
        mates.map((guestId) => ({
          guestId,
          eventId: HINDU,
          kind: "reply_edited" as const,
        })),
      );
    }
    const feed = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(feed.households).toBe(2);
    expect(feed.items.map((i) => i.familyId)).toEqual([ada.familyId, bo.familyId]);
    const table = await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(table.rows).toHaveLength(51);
  });

  it("names only the five households with the newest change, and counts them all", async () => {
    const { db } = fixture();
    const now = Temporal.Now.instant();
    for (let i = 0; i < FEED_ITEM_LIMIT + 2; i++) {
      db.insert(families)
        .values({
          id: `fam_n${i}`,
          weddingId: BOOTSTRAP_WEDDING_ID,
          publicId: `NEWEST-${i}`,
          familyName: `N${i}`,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const [guestId] = seedMates(db, { id: `g_n${i}`, familyId: `fam_n${i}` }, 1);
      await record(db, [{ guestId: guestId!, eventId: HINDU, kind: "reply_new" }]);
    }
    const feed = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(feed.households).toBe(FEED_ITEM_LIMIT + 2);
    expect(feed.items.map((i) => i.familyId)).toEqual([
      "fam_n6",
      "fam_n5",
      "fam_n4",
      "fam_n3",
      "fam_n2",
    ]);
  });

  it("marks seen only the window it read when one pair fills it", async () => {
    const { db, ada, bo } = fixture();
    const mates = seedMates(db, ada, 10);
    for (let round = 0; round < Math.ceil((UNSEEN_SCAN_LIMIT + 10) / 200); round++) {
      await record(
        db,
        Array.from({ length: 200 }, (_, i) => ({
          guestId: mates[i % 10]!,
          eventId: HINDU,
          kind: "reply_edited" as const,
        })),
      );
    }
    await record(db, [{ guestId: bo.id, eventId: HINDU, kind: "reply_new" }]);
    const [boRow] = db
      .select({ seq: rsvpChanges.seq })
      .from(rsvpChanges)
      .where(eq(rsvpChanges.guestId, bo.id))
      .all();

    const first = await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(first.rows).toHaveLength(10);
    expect(first.markSeq).toBeLessThan(boRow!.seq);
    await ok(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, first.markSeq));

    const later = new Set<string>();
    for (let visit = 0; visit < 3; visit++) {
      const next = await ok(db, rsvpChangeService.unseenRows(BOOTSTRAP_WEDDING_ID, OWNER));
      for (const row of next.rows) later.add(row.guestId);
      await ok(db, rsvpChangeService.markSeen(BOOTSTRAP_WEDDING_ID, OWNER, next.markSeq));
    }
    expect(later.has(bo.id)).toBe(true);
  });

  it("dates each household's latest change from the stored time", async () => {
    const { db, ada } = fixture();
    const at = Temporal.Instant.from("2026-09-20T10:00:00Z");
    await record(db, [{ guestId: ada.id, eventId: HINDU, kind: "reply_new" }], at);
    const feed = await ok(db, rsvpChangeService.feed(BOOTSTRAP_WEDDING_ID, OWNER));
    expect(feed.items[0]!.at).toBe("2026-09-20T10:00:00.000Z");
  });
});
