import { describe, expect, it } from "bun:test";

import { weddingHosts, weddingReplayHolds, weddings } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import type { Db } from "../../src/db";
import { RESTORE_WINDOW_S } from "../../src/db/live-wedding";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { runCire } from "../../src/observability";
import {
  CIRE_HOLD_REASONS,
  HELD_WEDDING_KIND,
  holdWedding,
  placeWeddingHolds,
  readWeddingHolds,
  releaseWeddingHolds,
  WeddingHoldError,
} from "../../src/services/deletion-replay-holds";
import { captureSpans } from "../test-helpers/capture-spans";
import { insertWedding } from "../test-helpers/wedding";

const S = 1_000;
const SINCE_MS = Temporal.Instant.from("2026-10-01T00:00:00.000Z").epochMilliseconds + 500;
const UNTIL_MS = SINCE_MS + 2 * 3_600 * S;
const SINCE_S = Math.floor(SINCE_MS / S);
const UNTIL_S = Math.ceil(UNTIL_MS / S);
const CLOSED_AT_S = SINCE_S - RESTORE_WINDOW_S;
const DAY_S = 86_400;
const HEX_KEY = /^[0-9a-f]{32}$/;

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

function wedding(
  db: TestDb,
  id: string,
  deletedAtS: number | null,
  owners: readonly string[] = [`usr_owner_${id}`],
) {
  insertWedding(db, {
    id,
    slug: `slug-${id}`,
    displayName: `Wedding ${id}`,
    deletedAt: deletedAtS === null ? null : Temporal.Instant.fromEpochMilliseconds(deletedAtS * S),
    owners,
    createdAt: Temporal.Instant.fromEpochMilliseconds((SINCE_S - 60 * DAY_S) * S),
  });
}

const setDeletedAt = (db: TestDb, id: string, deletedAtS: number | null) =>
  db
    .update(weddings)
    .set({
      deletedAt:
        deletedAtS === null ? null : Temporal.Instant.fromEpochMilliseconds(deletedAtS * S),
    })
    .where(eq(weddings.id, id))
    .run();

const dropOwnerSeats = (db: TestDb, id: string) =>
  db
    .update(weddingHosts)
    .set({ role: "editor" })
    .where(and(eq(weddingHosts.weddingId, id), eq(weddingHosts.role, "owner")))
    .run();

interface HoldRow {
  weddingId: string;
  since: number;
  deletedAtS: number;
  released: boolean;
  key: string;
}

const holdRows = (db: TestDb): HoldRow[] =>
  db
    .select()
    .from(weddingReplayHolds)
    .all()
    .map((row) => ({
      weddingId: row.weddingId,
      since: row.since,
      deletedAtS: row.deletedAt.epochMilliseconds / S,
      released: row.releasedAt !== null,
      key: row.key,
    }))
    .toSorted((a, b) => a.weddingId.localeCompare(b.weddingId) || a.since - b.since);

const keyOf = (db: TestDb, weddingId: string, since = SINCE_MS): string =>
  holdRows(db).find((row) => row.weddingId === weddingId && row.since === since)!.key;

describe("placeWeddingHolds", () => {
  it("holds each deleted wedding with an owner whose window was open at the restore point, under a random key", async () => {
    const db = createDb(":memory:");
    wedding(db, "wed_open", CLOSED_AT_S + 1);
    wedding(db, "wed_late", UNTIL_S - 1);
    wedding(db, "wed_closed", CLOSED_AT_S);
    wedding(db, "wed_after", UNTIL_S);
    wedding(db, "wed_live", null);
    wedding(db, "wed_ownerless", SINCE_S - DAY_S, []);
    db.insert(weddingHosts)
      .values({
        id: "whost_editor",
        weddingId: "wed_ownerless",
        osnProfileId: "usr_editor",
        addedByOsnProfileId: "usr_editor",
        role: "editor",
        createdAt: Temporal.Instant.fromEpochMilliseconds(SINCE_MS),
      })
      .run();

    expect(await run(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false))).toBe(2);

    const rows = holdRows(db);
    expect(rows.map(({ key: _key, ...row }) => row)).toEqual([
      { weddingId: "wed_late", since: SINCE_MS, deletedAtS: UNTIL_S - 1, released: false },
      { weddingId: "wed_open", since: SINCE_MS, deletedAtS: CLOSED_AT_S + 1, released: false },
    ]);
    for (const row of rows) {
      expect(row.key).toMatch(HEX_KEY);
      expect(row.key).not.toContain(row.weddingId);
    }
    expect(rows[0]!.key).not.toBe(rows[1]!.key);
    const placedAt = db.select({ at: weddingReplayHolds.placedAt }).from(weddingReplayHolds).all();
    for (const { at } of placedAt) {
      expect(
        Math.abs(at.epochMilliseconds - Temporal.Now.instant().epochMilliseconds),
      ).toBeLessThan(60 * S);
    }
  });

  it("places nothing again for the same restore point, released or not", async () => {
    const db = createDb(":memory:");
    wedding(db, "wed_a", SINCE_S - DAY_S);
    wedding(db, "wed_b", SINCE_S - DAY_S);
    expect(await run(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false))).toBe(2);
    expect(await run(db, releaseWeddingHolds([keyOf(db, "wed_a")]))).toBe(1);
    const before = holdRows(db);

    expect(await run(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false))).toBe(0);
    expect(await run(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, true))).toBe(0);
    expect(holdRows(db)).toEqual(before);
  });

  it("holds a wedding again, under a new key, for a later restore point", async () => {
    const db = createDb(":memory:");
    wedding(db, "wed_a", SINCE_S - DAY_S);
    expect(await run(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false))).toBe(1);
    const first = keyOf(db, "wed_a");
    expect(await run(db, releaseWeddingHolds([first]))).toBe(1);

    const later = SINCE_MS + DAY_S * S;
    expect(await run(db, placeWeddingHolds(later, later + 3_600 * S, false))).toBe(1);
    expect(holdRows(db).map((row) => [row.since, row.released])).toEqual([
      [SINCE_MS, true],
      [later, false],
    ]);
    expect(keyOf(db, "wed_a", later)).not.toBe(first);
  });

  it("on a dry run counts what it would hold and writes nothing", async () => {
    const db = createDb(":memory:");
    wedding(db, "wed_a", SINCE_S - DAY_S);
    wedding(db, "wed_b", SINCE_S - 2 * DAY_S);
    wedding(db, "wed_closed", CLOSED_AT_S);
    expect(await run(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, true))).toBe(2);
    expect(holdRows(db)).toEqual([]);
    expect(await run(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false))).toBe(2);
  });
});

describe("holdWedding", () => {
  it("holds a deleted wedding with an owner seat, at its deleted_at, and no live or ownerless one", async () => {
    const db = createDb(":memory:");
    wedding(db, "wed_held", SINCE_S - DAY_S);
    wedding(db, "wed_live", null);
    wedding(db, "wed_ownerless", SINCE_S - DAY_S, []);
    wedding(db, "wed_bystander", SINCE_S - DAY_S);

    expect(await run(db, holdWedding("wed_held", SINCE_MS))).toBe(1);
    expect(await run(db, holdWedding("wed_live", SINCE_MS))).toBe(0);
    expect(await run(db, holdWedding("wed_ownerless", SINCE_MS))).toBe(0);
    expect(holdRows(db).map(({ key: _key, ...row }) => row)).toEqual([
      { weddingId: "wed_held", since: SINCE_MS, deletedAtS: SINCE_S - DAY_S, released: false },
    ]);
    expect(keyOf(db, "wed_held")).toMatch(HEX_KEY);
  });

  it("moves an unreleased hold to the wedding's current deleted_at, under the same key", async () => {
    const db = createDb(":memory:");
    wedding(db, "wed_a", SINCE_S - DAY_S);
    wedding(db, "wed_b", SINCE_S - DAY_S);
    await run(db, holdWedding("wed_a", SINCE_MS));
    await run(db, holdWedding("wed_b", SINCE_MS));
    const key = keyOf(db, "wed_a");
    const bystander = holdRows(db).find((row) => row.weddingId === "wed_b");

    setDeletedAt(db, "wed_a", SINCE_S + 60);
    expect(await run(db, holdWedding("wed_a", SINCE_MS))).toBe(1);
    expect(await run(db, holdWedding("wed_a", SINCE_MS))).toBe(0);

    const rows = holdRows(db);
    expect(rows.find((row) => row.weddingId === "wed_a")).toEqual({
      weddingId: "wed_a",
      since: SINCE_MS,
      deletedAtS: SINCE_S + 60,
      released: false,
      key,
    });
    expect(rows.find((row) => row.weddingId === "wed_b")).toEqual(bystander);
  });

  it("never touches a released hold", async () => {
    const db = createDb(":memory:");
    wedding(db, "wed_a", SINCE_S - DAY_S);
    await run(db, holdWedding("wed_a", SINCE_MS));
    await run(db, releaseWeddingHolds([keyOf(db, "wed_a")]));
    const before = holdRows(db);

    setDeletedAt(db, "wed_a", SINCE_S + 60);
    expect(await run(db, holdWedding("wed_a", SINCE_MS))).toBe(0);
    expect(holdRows(db)).toEqual(before);
  });
});

describe("readWeddingHolds", () => {
  const NOW_MS = SINCE_MS + 3 * DAY_S * S;
  const PASSED_AT_S = Math.floor(NOW_MS / S) - RESTORE_WINDOW_S;

  it("lists each hold that still applies by its key, with whether the wedding's window has passed", async () => {
    const db = createDb(":memory:");
    wedding(db, "wed_open", PASSED_AT_S + 1);
    wedding(db, "wed_edge", PASSED_AT_S);
    wedding(db, "wed_old", PASSED_AT_S - DAY_S);
    for (const id of ["wed_open", "wed_edge", "wed_old"]) await run(db, holdWedding(id, SINCE_MS));

    const entries = await run(db, readWeddingHolds(NOW_MS));
    expect(entries.toSorted((a, b) => (a.subject ?? "").localeCompare(b.subject ?? ""))).toEqual([
      {
        key: keyOf(db, "wed_edge"),
        kind: HELD_WEDDING_KIND,
        reason: "window_passed",
        subject: "wed_edge",
      },
      {
        key: keyOf(db, "wed_old"),
        kind: HELD_WEDDING_KIND,
        reason: "window_passed",
        subject: "wed_old",
      },
      {
        key: keyOf(db, "wed_open"),
        kind: HELD_WEDDING_KIND,
        reason: "window_open",
        subject: "wed_open",
      },
    ]);
    expect(HELD_WEDDING_KIND).toBe("held_wedding");
    db.run(sql`UPDATE weddings SET deleted_at = 'not a time' WHERE id = 'wed_open'`);
    db.run(
      sql`UPDATE wedding_replay_holds SET deleted_at = 'not a time' WHERE wedding_id = 'wed_open'`,
    );
    const unreadable = await run(db, readWeddingHolds(NOW_MS));
    expect(unreadable.find(({ subject }) => subject === "wed_open")?.reason).toBe("window_passed");
    expect([...CIRE_HOLD_REASONS].toSorted()).toEqual(["window_open", "window_passed"]);
  });

  it("lists no released hold, no restored wedding, no wedding deleted again, and none left without an owner", async () => {
    const db = createDb(":memory:");
    for (const id of ["wed_released", "wed_restored", "wed_again", "wed_ownerless", "wed_kept"]) {
      wedding(db, id, SINCE_S - DAY_S);
      await run(db, holdWedding(id, SINCE_MS));
    }
    await run(db, releaseWeddingHolds([keyOf(db, "wed_released")]));
    setDeletedAt(db, "wed_restored", null);
    setDeletedAt(db, "wed_again", SINCE_S + DAY_S);
    dropOwnerSeats(db, "wed_ownerless");

    expect(await run(db, readWeddingHolds(NOW_MS))).toEqual([
      {
        key: keyOf(db, "wed_kept"),
        kind: HELD_WEDDING_KIND,
        reason: "window_open",
        subject: "wed_kept",
      },
    ]);
  });
});

describe("releaseWeddingHolds", () => {
  it("releases the holds its keys name, once each, and no other", async () => {
    const db = createDb(":memory:");
    wedding(db, "wed_a", SINCE_S - DAY_S);
    wedding(db, "wed_b", SINCE_S - DAY_S);
    await run(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false));
    const a = keyOf(db, "wed_a");

    expect(await run(db, releaseWeddingHolds([a, "f".repeat(32)]))).toBe(1);
    expect(await run(db, releaseWeddingHolds([a]))).toBe(0);
    expect(await run(db, releaseWeddingHolds([]))).toBe(0);
    expect(holdRows(db).map((row) => [row.weddingId, row.released])).toEqual([
      ["wed_a", true],
      ["wed_b", false],
    ]);
    const [released] = db
      .select({ at: weddingReplayHolds.releasedAt })
      .from(weddingReplayHolds)
      .where(eq(weddingReplayHolds.key, a))
      .all();
    expect(
      Math.abs(released!.at!.epochMilliseconds - Temporal.Now.instant().epochMilliseconds),
    ).toBeLessThan(60 * S);
  });

  it("on a dry run counts the unreleased holds its keys name and writes nothing", async () => {
    const db = createDb(":memory:");
    for (const id of ["wed_a", "wed_b", "wed_c"]) wedding(db, id, SINCE_S - DAY_S);
    await run(db, placeWeddingHolds(SINCE_MS, UNTIL_MS, false));
    await run(db, releaseWeddingHolds([keyOf(db, "wed_a")]));
    const before = holdRows(db);

    const keys = [keyOf(db, "wed_a"), keyOf(db, "wed_b"), "0".repeat(32)];
    expect(await run(db, releaseWeddingHolds(keys, true))).toBe(1);
    expect(holdRows(db)).toEqual(before);
  });
});

describe("a statement that fails", () => {
  const broken = new Proxy(
    {},
    {
      get: () => () => {
        throw new Error("d1 down");
      },
    },
  ) as unknown as Db;
  const failureOf = <A>(effect: Effect.Effect<A, WeddingHoldError, DbService>) =>
    Effect.runPromise(Effect.flip(effect).pipe(Effect.provideService(DbService, broken)));

  it("fails each call with a WeddingHoldError naming its step", async () => {
    const cases: Array<
      [Effect.Effect<unknown, WeddingHoldError, DbService>, WeddingHoldError["op"]]
    > = [
      [placeWeddingHolds(SINCE_MS, UNTIL_MS, false), "place"],
      [placeWeddingHolds(SINCE_MS, UNTIL_MS, true), "place"],
      [holdWedding("wed_a", SINCE_MS), "hold"],
      [readWeddingHolds(SINCE_MS), "read"],
      [releaseWeddingHolds(["a".repeat(32)]), "release"],
      [releaseWeddingHolds(["a".repeat(32)], true), "release"],
    ];
    for (const [effect, op] of cases) {
      const error = await failureOf(effect);
      expect(error).toBeInstanceOf(WeddingHoldError);
      expect({ tag: error._tag, op: error.op }).toEqual({ tag: "WeddingHoldError", op });
      expect(error.cause).toBeInstanceOf(Error);
    }
  });
});

describe("the spans", () => {
  it("names each call's span, flags a dry run where a call has one, and carries no wedding id or key", async () => {
    const db = createDb(":memory:");
    wedding(db, "wed_span", SINCE_S - DAY_S);
    let key = "";
    const spans = await captureSpans(() =>
      runCire(
        Effect.gen(function* () {
          yield* placeWeddingHolds(SINCE_MS, UNTIL_MS, true);
          yield* placeWeddingHolds(SINCE_MS, UNTIL_MS, false);
          yield* holdWedding("wed_span", SINCE_MS);
          const [entry] = yield* readWeddingHolds(SINCE_MS);
          key = entry!.key;
          yield* releaseWeddingHolds([key], true);
          yield* releaseWeddingHolds([key], false);
        }).pipe(Effect.provideService(DbService, db)),
      ),
    );

    expect(spans.filter((span) => span.name.startsWith("cire.deletion_replay."))).toEqual([
      { name: "cire.deletion_replay.place_holds", attributes: { dry_run: true } },
      { name: "cire.deletion_replay.place_holds", attributes: { dry_run: false } },
      { name: "cire.deletion_replay.hold_wedding", attributes: {} },
      { name: "cire.deletion_replay.read_holds", attributes: {} },
      { name: "cire.deletion_replay.release_holds", attributes: { dry_run: true } },
      { name: "cire.deletion_replay.release_holds", attributes: { dry_run: false } },
    ]);
    expect(key).toMatch(HEX_KEY);
    expect(JSON.stringify(spans)).not.toContain("wed_span");
    expect(JSON.stringify(spans)).not.toContain(key);
  });
});
