import { Database } from "bun:sqlite";

import { r2DeletionRecordStore } from "@shared/db-utils/deletion-records";
import {
  type DeletionRecordBucket,
  memoryDeletionRecordBucket,
  operatorListKey,
  REPLAY_MAX_AGE_MS,
  REPLAY_MAX_RECORDS,
} from "@shared/db-utils/deletion-replay";
import { Db } from "@zap/db/service";
import { applySchema } from "@zap/db/testing";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Effect, Layer } from "effect";
import { describe, expect, it } from "vitest";

import { createDeletionReplayRoutes } from "../../src/routes/deletionReplay";
import { purgeAccount } from "../../src/services/accountErasure";
import { ZAP_REPLAY_STATEMENT_BUDGET } from "../../src/services/deletionReplay";
import { seedChat, seedMember, seedMessage } from "../helpers/db";

// The operator's replay of zap-api's deletion records after a restore of its
// database. Each case erases an account the way osn-api's fan-out does (a
// record, then `purgeAccount`), "restores" a snapshot taken before, replays,
// and checks the restored rows. Every case keeps a bystander's chat and
// checks that nothing of it moved.

const SECRET = "zap-replay-secret-for-tests-0123456789abcdef";
const ME = "usr_me";
const THEM = "usr_them";
const OTHER = "usr_other";

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

/** A database whose every statement is counted. */
function database(bytes?: Uint8Array) {
  const sqlite = bytes === undefined ? new Database(":memory:") : Database.deserialize(bytes);
  if (bytes === undefined) applySchema(sqlite);
  const statements: string[] = [];
  const db = drizzle({ client: sqlite, logger: { logQuery: (sql) => statements.push(sql) } });
  const layer = Layer.succeed(Db, { db });
  const run = <A, E>(effect: Effect.Effect<A, E, Db>) =>
    Effect.runPromise(effect.pipe(Effect.provide(layer)));
  const dump = () =>
    JSON.stringify(
      (
        sqlite
          .query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
          )
          .all() as { name: string }[]
      ).map(({ name }) => [name, sqlite.query(`SELECT * FROM "${name}" ORDER BY rowid`).all()]),
    );
  return { sqlite, statements, layer, run, dump };
}

/** Me alone in one chat, me and them in another, and the bystander's chat; erased after the snapshot. */
async function world() {
  const live = database();
  const bucket = memoryDeletionRecordBucket();
  const store = r2DeletionRecordStore(bucket);
  const seeded = await live.run(
    Effect.gen(function* () {
      const alone = yield* seedChat({ type: "group", createdByProfileId: ME });
      yield* seedMember(alone.id, ME, "admin");
      yield* seedMessage(alone.id, ME, "bWluZQ", new Date());
      const shared = yield* seedChat({ type: "dm", createdByProfileId: ME });
      yield* seedMember(shared.id, ME);
      yield* seedMember(shared.id, THEM);
      const bystander = yield* seedChat({ type: "dm", createdByProfileId: THEM });
      yield* seedMember(bystander.id, THEM);
      yield* seedMember(bystander.id, OTHER);
      yield* seedMessage(bystander.id, OTHER, "dGhlaXJz", new Date());
      return { alone, shared, bystander };
    }),
  );
  const snapshot = { bytes: live.sqlite.serialize(), at: Date.now() };
  /** osn-api's fan-out reaching Zap: the record, then the erasure. */
  const erase = async (accountId: string, profileIds: string[]) => {
    await Effect.runPromise(
      store.write({ v: 1, kind: "account_erased", at: Date.now(), accountId, profileIds }),
    );
    await live.run(purgeAccount(accountId, profileIds));
  };
  return { live, bucket, seeded, snapshot, erase };
}

type World = Awaited<ReturnType<typeof world>>;

function restore(
  w: World,
  options: {
    bucket?: DeletionRecordBucket | null;
    secret?: string | undefined;
    now?: () => number;
  } = {},
) {
  const restored = database(w.snapshot.bytes);
  const route = createDeletionReplayRoutes(
    options.bucket === undefined ? w.bucket : options.bucket,
    restored.layer,
    {
      now: options.now ?? (() => Date.now() + 60_000),
      secret: () => ("secret" in options ? options.secret : SECRET),
    },
  );
  const call = async (
    body: Record<string, unknown>,
    authorization: string | null = `Bearer ${SECRET}`,
  ): Promise<Answer> => {
    const res = await route.handle(
      new Request("http://localhost/internal/deletion-records/replay", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(authorization === null ? {} : { authorization }),
        },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const bodyOf = (extra: Record<string, unknown> = {}) => {
    const run = Date.now();
    return { since: w.snapshot.at, restoredAt: run + 1_000, run, dryRun: false, ...extra };
  };
  const replay = async (extra: Record<string, unknown> = {}) => {
    const body = bodyOf(extra);
    const answers: Answer[] = [];
    let cursor: unknown;
    for (let i = 0; i < 20; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each call goes on from the last
      const answer = await call({ ...body, ...(cursor ? { cursor } : {}) });
      expect(answer.status).toBe(200);
      answers.push(answer);
      if (answer.body.done === true) break;
      cursor = answer.body.cursor;
    }
    const counted = { applied: 0, unchanged: 0, refused: 0, needs_operator: 0 };
    for (const answer of answers) {
      const c = (answer.body.counts as Record<string, Record<string, number>>).account_erased!;
      for (const key of Object.keys(counted) as (keyof typeof counted)[]) counted[key] += c[key]!;
    }
    return { answers, counts: counted, body };
  };
  const chatsOf = (profileId: string) =>
    restored.sqlite
      .query("SELECT chat_id FROM chat_members WHERE profile_id = ? ORDER BY chat_id")
      .all(profileId);
  return { ...restored, call, bodyOf, replay, chatsOf };
}

describe("an account erasure Zap made after the restore point", () => {
  it("is made again on the restored rows, bounded to its profiles, and the bystander's chat is untouched", async () => {
    const w = await world();
    await w.erase("acc_me", [ME]);
    const r = restore(w);
    const bystander = () =>
      JSON.stringify(
        ["chats", "chat_members", "messages"].map((table) =>
          r.sqlite
            .query(
              `SELECT * FROM ${table} WHERE ${table === "chats" ? "id" : "chat_id"} = ? ORDER BY rowid`,
            )
            .all(w.seeded.bystander.id),
        ),
      );
    const bystanderBefore = bystander();
    expect(r.chatsOf(ME)).toHaveLength(2);

    const { counts } = await r.replay();

    expect(counts).toEqual({ applied: 1, unchanged: 0, refused: 0, needs_operator: 0 });
    expect(r.chatsOf(ME)).toEqual([]);
    expect(r.sqlite.query("SELECT id FROM chats WHERE id = ?").get(w.seeded.alone.id)).toBeNull();
    // THEM keeps the shared chat; the bystander's chat, its members and its
    // message are as they were.
    expect(r.chatsOf(THEM)).toHaveLength(2);
    expect(bystander()).toBe(bystanderBefore);
  });

  it("changes nothing on a second run, and counts its record unchanged", async () => {
    const w = await world();
    await w.erase("acc_me", [ME]);
    const r = restore(w);
    await r.replay();
    const after = r.dump();
    const again = await r.replay();
    expect(r.dump()).toBe(after);
    expect(again.counts).toEqual({ applied: 0, unchanged: 1, refused: 0, needs_operator: 0 });
  });

  it("writes nothing on a dry run, and counts what the live run then does", async () => {
    const w = await world();
    await w.erase("acc_me", [ME]);
    const r = restore(w);
    const before = r.dump();
    const keys = JSON.stringify((await w.bucket.list({ prefix: "" })).objects);
    const dry = await r.replay({ dryRun: true });
    expect(r.dump()).toBe(before);
    expect(JSON.stringify((await w.bucket.list({ prefix: "" })).objects)).toBe(keys);
    expect(dry.answers.every((a) => a.body.operatorList === null)).toBe(true);
    const live = await r.replay();
    expect(live.counts).toEqual(dry.counts);
  });

  it("takes every profile an account's records name, and counts its earlier records unchanged", async () => {
    const w = await world();
    await w.erase("acc_me", [ME]);
    await Effect.runPromise(
      r2DeletionRecordStore(w.bucket).write({
        v: 1,
        kind: "account_erased",
        at: Date.now() + 1,
        accountId: "acc_me",
        profileIds: [THEM],
      }),
    );
    const r = restore(w);
    const { counts } = await r.replay();
    expect(counts).toEqual({ applied: 1, unchanged: 1, refused: 0, needs_operator: 0 });
    expect(r.chatsOf(THEM)).toEqual([]);
  });
});

describe("a run", () => {
  it("pages accounts past one call's budget, each call inside it, and lists an unreadable record once", async () => {
    const w = await world();
    const accounts = Array.from({ length: 7 }, (_, i) => `acc_page${i}`);
    for (const [i, accountId] of accounts.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- in order
      await w.erase(accountId, [`usr_page${i}`]);
    }
    await w.bucket.put(`records/${String(Date.now())}-account_erased-${"c".repeat(32)}.json`, "{");
    const r = restore(w);
    const body = r.bodyOf();
    const perCall: number[] = [];
    let cursor: unknown;
    for (let i = 0; i < 10; i += 1) {
      const before = r.statements.length;
      // oxlint-disable-next-line no-await-in-loop -- each call goes on from the last
      const answer = await r.call({ ...body, ...(cursor ? { cursor } : {}) });
      expect(answer.status).toBe(200);
      perCall.push(r.statements.length - before);
      if (answer.body.done === true) break;
      cursor = answer.body.cursor;
    }
    expect(perCall.length).toBeGreaterThan(1);
    expect(Math.max(...perCall)).toBeLessThanOrEqual(ZAP_REPLAY_STATEMENT_BUDGET);
    // A dry run of the same window reads the ledger once, in one call; a
    // rerun finds every account erased and spends a statement on each.
    const again = restore(w);
    const dry = await again.call(again.bodyOf({ dryRun: true }));
    expect(dry.body.done).toBe(true);
    expect(again.statements).toHaveLength(1);
    const rerun = await r.replay();
    expect(rerun.answers).toHaveLength(1);
    expect(rerun.counts.applied).toBe(0);
    const list = await w.bucket.get(operatorListKey(body.since, body.run));
    const entries = (JSON.parse((await list?.text()) ?? "{}") as { entries: unknown[] }).entries;
    expect(entries).toEqual([
      { key: expect.any(String), kind: "account_erased", reason: "unreadable", subject: null },
    ]);
  });

  it("answers 409 for a cursor whose record is not in the window", async () => {
    const w = await world();
    await w.erase("acc_me", [ME]);
    const r = restore(w);
    const answer = await r.call({
      ...r.bodyOf(),
      cursor: `${String(Date.now())}-account_erased-${"d".repeat(32)}`,
    });
    expect(answer).toEqual({ status: 409, body: { error: "window_changed" } });
  });
});

describe("who may call it", () => {
  it("refuses, before any read of the bucket or the database, every caller without the secret", async () => {
    const w = await world();
    let bucketCalls = 0;
    const counted: DeletionRecordBucket = {
      put: (...a) => ((bucketCalls += 1), w.bucket.put(...a)),
      delete: (...a) => ((bucketCalls += 1), w.bucket.delete(...a)),
      get: (...a) => ((bucketCalls += 1), w.bucket.get(...a)),
      head: (...a) => ((bucketCalls += 1), w.bucket.head(...a)),
      list: (...a) => ((bucketCalls += 1), w.bucket.list(...a)),
    };
    const on = restore(w, { bucket: counted });
    const body = on.bodyOf({ dryRun: true });
    for (const authorization of [
      null,
      "Bearer wrong-secret-0123456789abcdef0123456789",
      // The secret osn-api and zap-api share, and an app's token.
      "Bearer internal-service-secret-0123456789abcdef",
      "Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ1c3JfbWUifQ.c2ln",
      "ARC eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ1c3JfbWUifQ.c2ln",
      SECRET,
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect((await on.call(body, authorization)).status).toBe(401);
    }
    for (const secret of [undefined, "x".repeat(31)]) {
      const off = restore(w, { bucket: counted, secret });
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect((await off.call(body)).status).toBe(501);
      expect(off.statements).toEqual([]);
    }
    expect((await on.call({ since: "soon" })).status).toBe(422);
    expect(bucketCalls).toBe(0);
    expect(on.statements).toEqual([]);
  });

  it("refuses inputs out of bounds, a missing bucket, a failing one and a window too large, reading no row", async () => {
    const w = await world();
    const r = restore(w);
    const now = Date.now();
    const body = r.bodyOf();
    for (const [extra, error] of [
      [{ since: now + 60_000 - REPLAY_MAX_AGE_MS - 1_000 }, "bad_restore_point"],
      [{ since: now + 120_000 }, "bad_restore_point"],
      [{ restoredAt: body.since }, "bad_restored_at"],
      [{ restoredAt: now + 120_000 }, "bad_restored_at"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      expect(await r.call({ ...body, ...extra })).toEqual({ status: 400, body: { error } });
    }
    // Each bound's own edge is in bounds, read against the route's clock held still.
    const fixed = Date.now() + 60_000;
    const edge = restore(w, { now: () => fixed });
    for (const extra of [{ since: fixed - REPLAY_MAX_AGE_MS }, { restoredAt: fixed }]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      const answer = await edge.call({ ...edge.bodyOf(), ...extra });
      expect({ extra, status: answer.status }).toEqual({ extra, status: 200 });
    }
    expect((await r.call({ ...body, cursor: "acc_x" })).status).toBe(422);
    const none = restore(w, { bucket: null });
    expect(await none.call(body)).toEqual({ status: 501, body: { error: "no_bucket" } });
    const listless = restore(w, {
      bucket: { ...w.bucket, list: () => Promise.reject(new Error("r2 down")) },
    });
    expect(await listless.call(body)).toEqual({
      status: 503,
      body: { error: "bucket_unavailable" },
    });
    for (let i = 0; i <= REPLAY_MAX_RECORDS; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- seeding keys alone
      await w.bucket.put(
        `records/${String(w.snapshot.at + i)}-account_erased-${String(i).padStart(32, "0")}.json`,
        "{}",
      );
    }
    expect(await r.call(r.bodyOf())).toEqual({
      status: 409,
      body: { error: "window_too_large", records: REPLAY_MAX_RECORDS + 1 },
    });
    expect([r.statements, none.statements, listless.statements]).toEqual([[], [], []]);
  });

  it("names no account or profile in its answers", async () => {
    const w = await world();
    await w.erase("acc_me", [ME]);
    const r = restore(w);
    const run = await r.replay();
    const said = JSON.stringify(run.answers);
    for (const id of ["acc_me", ME]) expect(said).not.toContain(id);
  });
});
