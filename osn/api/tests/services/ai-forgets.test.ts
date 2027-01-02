import { it, expect, describe } from "@effect/vitest";
import { users } from "@osn/db/schema";
import { eq } from "drizzle-orm";
import { Deferred, Effect, Fiber, Layer, Tracer } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, beforeAll, vi } from "vitest";

import { fromEpochSeconds, now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import * as metrics from "../../src/metrics";
import { runHardDeleteSweep } from "../../src/services/account-erasure";
import {
  aiExpected,
  drainAiForgets,
  queueProfileForgets,
  queueWalletForget,
  type AiForgetBinding,
} from "../../src/services/ai-forgets";
import { createAuthService } from "../../src/services/auth";
import { NO_DELETION_APPS } from "../../src/services/deletion-apps";
import { createProfileService } from "../../src/services/profile";
import { runLocalSweeps } from "../../src/services/sweeps";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { capturedLogs } from "../helpers/captured-logs";
import { createTestLayerWithSqlite } from "../helpers/db";

const NOW = 1_800_000_000;
const NOW_MS = NOW * 1_000;
const AT = fromEpochSeconds(NOW);
const HOUR_MS = 3_600_000;
const HOUR = 3_600;

type Sqlite = ReturnType<typeof createTestLayerWithSqlite>["sqlite"];
type Asked = Parameters<AiForgetBinding["forget"]>[0];
type Kind = "wallet" | "profile";

let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  auth = createAuthService(await makeTestAuthConfig());
});

afterEach(() => {
  vi.restoreAllMocks();
});

const countForgets = () => vi.spyOn(metrics, "metricAiForgets");

function seedAccount(sqlite: Sqlite, name: string, profiles: readonly string[]): void {
  sqlite.run(
    "INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at) VALUES (?, ?, ?, 0, 0)",
    [`acc_${name}`, `${name}@example.com`, `pku_${name}`],
  );
  profiles.forEach((profile, i) => {
    sqlite.run(
      "INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      [`usr_${profile}`, `acc_${name}`, profile, i === 0 ? 1 : 0, i, i],
    );
  });
}

function openWallet(sqlite: Sqlite, name: string): void {
  sqlite.run("INSERT INTO ai_wallets (account_id, wallet_id, created_at) VALUES (?, ?, 0)", [
    `acc_${name}`,
    `wal_${name}`,
  ]);
}

function dueForDeletion(sqlite: Sqlite, name: string): void {
  const now = toEpochSeconds(clockNow());
  const past = now - 86_400;
  sqlite.run("UPDATE accounts SET deleted_at = ? WHERE id = ?", [now - 8 * 86_400, `acc_${name}`]);
  sqlite.run(
    "INSERT INTO deletion_jobs (account_id, soft_deleted_at, hard_delete_at, pulse_done_at, zap_done_at, cire_done_at) VALUES (?, ?, ?, ?, ?, ?)",
    [`acc_${name}`, now - 8 * 86_400, past, past, past, past],
  );
}

function queue(
  sqlite: Sqlite,
  kind: Kind,
  id: string,
  queuedAt = NOW_MS - HOUR_MS,
  failedAt: number | null = null,
): void {
  sqlite.run("INSERT INTO ai_forgets (kind, id, queued_at, failed_at) VALUES (?, ?, ?, ?)", [
    kind,
    id,
    queuedAt,
    failedAt,
  ]);
}

const queued = (sqlite: Sqlite) =>
  sqlite
    .query("SELECT kind, id, failed_at AS failedAt FROM ai_forgets ORDER BY kind DESC, id")
    .all() as { kind: Kind; id: string; failedAt: number | null }[];

const queuedIds = (sqlite: Sqlite) => queued(sqlite).map(({ id }) => id);

function worker(answer: (asked: Asked, call: number) => unknown = () => ({ ok: true })) {
  const calls: Asked[] = [];
  const binding = {
    forget: async (asked: Asked) => {
      calls.push(asked);
      return answer(asked, calls.length);
    },
  } as AiForgetBinding;
  return { binding, calls };
}

const seeded = () => {
  const { layer, sqlite, db } = createTestLayerWithSqlite();
  queue(sqlite, "wallet", "wal_gone", NOW_MS - 3 * HOUR_MS);
  queue(sqlite, "profile", "usr_gone", NOW_MS - 2 * HOUR_MS);
  return { layer, sqlite, db };
};

describe("aiExpected", () => {
  it.each([
    [{}, false],
    [{ AI: undefined, AI_EXPECTED: undefined }, false],
    [{ AI_EXPECTED: "false" }, false],
    [{ AI_EXPECTED: "TRUE" }, false],
    [{ AI_EXPECTED: "true" }, true],
    [{ AI: worker().binding }, true],
  ])("reads %j as %s", (env, expected) => {
    expect(aiExpected(env)).toBe(expected);
  });
});

describe("what a deletion queues", () => {
  for (const [label, expected, rows] of [
    [
      "the wallet and every profile where the Worker is expected",
      true,
      ["wal_a", "usr_a", "usr_b"],
    ],
    ["the wallet alone where it is not", false, ["wal_a"]],
  ] as const) {
    it.effect(`a hard delete queues ${label}, and nothing of another account`, () => {
      const { layer, sqlite } = createTestLayerWithSqlite();
      seedAccount(sqlite, "a", ["a", "b"]);
      openWallet(sqlite, "a");
      dueForDeletion(sqlite, "a");
      seedAccount(sqlite, "other", ["other"]);
      openWallet(sqlite, "other");
      return Effect.gen(function* () {
        expect(yield* runHardDeleteSweep({ aiExpected: expected, supportExpected: false })).toEqual(
          { purged: 1 },
        );
        expect(queuedIds(sqlite)).toEqual([...rows]);
        expect(sqlite.query("SELECT account_id AS id FROM ai_wallets").all()).toEqual([
          { id: "acc_other" },
        ]);
      }).pipe(Effect.provide(layer));
    });
  }

  it.effect("a hard delete of an account with no wallet queues none", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    seedAccount(sqlite, "a", ["a"]);
    dueForDeletion(sqlite, "a");
    return Effect.gen(function* () {
      expect(yield* runHardDeleteSweep({ aiExpected: false, supportExpected: false })).toEqual({
        purged: 1,
      });
      expect(queued(sqlite)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  for (const [expected, rows] of [
    [true, ["usr_b"]],
    [false, []],
  ] as const) {
    it.effect(
      `deleteProfile queues ${expected ? "its profile" : "nothing"}, expected: ${expected}`,
      () => {
        const { layer, sqlite } = createTestLayerWithSqlite();
        seedAccount(sqlite, "a", ["a", "b"]);
        openWallet(sqlite, "a");
        const profiles = createProfileService(auth, {
          aiExpected: expected,
          supportExpected: false,
        });
        return Effect.gen(function* () {
          yield* profiles.deleteProfile("acc_a", "usr_b");
          expect(queuedIds(sqlite)).toEqual([...rows]);
        }).pipe(Effect.provide(layer));
      },
    );
  }

  it.effect("a refused deleteProfile queues nothing", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    seedAccount(sqlite, "a", ["a"]);
    seedAccount(sqlite, "other", ["other", "other2"]);
    const profiles = createProfileService(auth, { aiExpected: true, supportExpected: false });
    return Effect.gen(function* () {
      yield* Effect.flip(profiles.deleteProfile("acc_a", "usr_a"));
      yield* Effect.flip(profiles.deleteProfile("acc_a", "usr_other2"));
      expect(queued(sqlite)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it("queued twice, a row takes the later time and loses its failure", async () => {
    const { sqlite, db } = createTestLayerWithSqlite();
    seedAccount(sqlite, "a", ["a"]);
    openWallet(sqlite, "a");
    queue(sqlite, "wallet", "wal_a", NOW_MS - HOUR_MS, NOW_MS - 1);
    queue(sqlite, "profile", "usr_a", NOW_MS - HOUR_MS, NOW_MS - 1);
    await queueWalletForget(db, "acc_a", AT);
    await queueProfileForgets(db, eq(users.accountId, "acc_a"), AT);
    expect(
      sqlite.query("SELECT queued_at AS queuedAt, failed_at AS failedAt FROM ai_forgets").all(),
    ).toEqual([
      { queuedAt: NOW_MS, failedAt: null },
      { queuedAt: NOW_MS, failedAt: null },
    ]);
  });
});

describe("drainAiForgets", () => {
  it.effect("sends every row in one call and deletes them on ok", () => {
    const { layer, sqlite } = seeded();
    const ai = worker();
    return Effect.gen(function* () {
      const counted = countForgets();
      expect(yield* drainAiForgets(ai.binding, { now: AT })).toEqual({
        called: 2,
        cleared: 2,
        kept: 0,
      });
      expect(ai.calls).toEqual([{ wallets: ["wal_gone"], profiles: ["usr_gone"] }]);
      expect(queued(sqlite)).toEqual([]);
      expect(counted.mock.calls.toSorted()).toEqual([
        ["profile", "forgotten", 1],
        ["wallet", "forgotten", 1],
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("calls nothing and logs nothing when no row waits", () => {
    const { layer } = createTestLayerWithSqlite();
    const logs = capturedLogs();
    const ai = worker();
    return Effect.gen(function* () {
      yield* drainAiForgets(ai.binding, { now: AT });
      yield* drainAiForgets(null, { now: AT });
      expect(ai.calls).toEqual([]);
      expect(logs.lines).toEqual([]);
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  const failures: ReadonlyArray<readonly [string, () => unknown, string, string]> = [
    ["throws", () => Promise.reject(new Error("usr_gone is bad")), "failed", "threw"],
    ["answers nothing", () => null, "failed", "answer_outside_contract"],
    ["answers ok as a string", () => ({ ok: "true" }), "failed", "answer_outside_contract"],
    [
      "answers an error in free text",
      () => ({ ok: false, error: "No such usr_gone" }),
      "failed",
      "answer_outside_contract",
    ],
    ["refuses", () => ({ ok: false, error: "bad_request" }), "refused", "bad_request"],
    ["is unavailable", () => ({ ok: false, error: "unavailable" }), "unavailable", "unavailable"],
  ];

  for (const [label, answer, outcome, reason] of failures) {
    it.effect(`keeps both rows when the Worker ${label}, and the next run sends them again`, () => {
      const { layer, sqlite } = seeded();
      const logs = capturedLogs();
      const down = worker(answer);
      const up = worker();
      return Effect.gen(function* () {
        const counted = countForgets();
        expect(yield* drainAiForgets(down.binding, { now: AT })).toEqual({
          called: 2,
          cleared: 0,
          kept: 2,
        });
        expect(queued(sqlite)).toEqual([
          { kind: "wallet", id: "wal_gone", failedAt: NOW_MS },
          { kind: "profile", id: "usr_gone", failedAt: NOW_MS },
        ]);
        expect(counted.mock.calls.toSorted()).toEqual([
          ["profile", outcome, 1],
          ["wallet", outcome, 1],
        ]);
        expect(logs.errors().map((line) => line.message)).toEqual([
          ["Musubi AI forget failed", { outcome, reason, waiting: 2, age_hours: 3 }],
        ]);
        const text = JSON.stringify(logs.lines);
        expect(text).not.toContain("usr_gone");
        expect(text).not.toContain("wal_gone");

        counted.mockClear();
        yield* drainAiForgets(up.binding, { now: fromEpochSeconds(NOW + 6 * HOUR) });
        expect(up.calls).toEqual([{ wallets: ["wal_gone"], profiles: ["usr_gone"] }]);
        expect(queued(sqlite)).toEqual([]);
      }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
    });
  }

  it.live("keeps the rows when the Worker does not answer in time", () => {
    const { layer, sqlite } = seeded();
    const logs = capturedLogs();
    const binding: AiForgetBinding = { forget: () => new Promise(() => {}) };
    return Effect.gen(function* () {
      expect(yield* drainAiForgets(binding, { now: AT, timeoutMs: 20 })).toEqual({
        called: 2,
        cleared: 0,
        kept: 2,
      });
      expect(queued(sqlite).map(({ failedAt }) => failedAt)).toEqual([NOW_MS, NOW_MS]);
      expect((logs.errors()[0]!.message as unknown[])[1]).toMatchObject({
        outcome: "failed",
        reason: "timed_out",
      });
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  it.effect("gives a call 10 seconds where no limit is passed in", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    queue(sqlite, "wallet", "wal_gone");
    const logs = capturedLogs();
    const flushed = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
    return Effect.gen(function* () {
      const asked = yield* Deferred.make<void>();
      const silent: AiForgetBinding = {
        forget: () => {
          Deferred.doneUnsafe(asked, Effect.void);
          return new Promise(() => {});
        },
      };
      const pass = yield* Effect.forkChild(drainAiForgets(silent, { now: AT }));
      yield* Deferred.await(asked);

      yield* TestClock.adjust("9999 millis");
      yield* flushed;
      expect(pass.pollUnsafe()).toBeUndefined();

      yield* TestClock.adjust("1 millis");
      yield* flushed;
      expect(pass.pollUnsafe()).toBeDefined();
      expect(yield* Fiber.join(pass)).toEqual({ called: 1, cleared: 0, kept: 1 });
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  it.effect("logs how many wait and the oldest one's age, in whole hours", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    queue(sqlite, "profile", "usr_gone", NOW_MS - 2 * HOUR_MS - 1);
    const logs = capturedLogs();
    return Effect.gen(function* () {
      yield* drainAiForgets(worker(() => ({ ok: false, error: "unavailable" })).binding, {
        now: AT,
      });
      expect(logs.errors().map((line) => line.message)).toEqual([
        [
          "Musubi AI forget failed",
          { outcome: "unavailable", reason: "unavailable", waiting: 1, age_hours: 2 },
        ],
      ]);
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  it.effect("with rows and no binding, sends nothing, keeps them and logs an error", () => {
    const { layer, sqlite } = seeded();
    const logs = capturedLogs();
    return Effect.gen(function* () {
      const counted = countForgets();
      expect(yield* drainAiForgets(null, { now: AT })).toEqual({ called: 0, cleared: 0, kept: 2 });
      expect(queued(sqlite).map(({ failedAt }) => failedAt)).toEqual([null, null]);
      expect(logs.errors().map((line) => line.message)).toEqual([
        [
          "Musubi AI forget failed",
          { outcome: "unavailable", reason: "not_bound", waiting: 2, age_hours: 3 },
        ],
      ]);
      expect(counted.mock.calls.toSorted()).toEqual([
        ["profile", "unavailable", 1],
        ["wallet", "unavailable", 1],
      ]);
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  it.effect("counts the rows it did not read among those that wait", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    for (let i = 0; i < 205; i += 1) queue(sqlite, "profile", `usr_${i}`);
    const logs = capturedLogs();
    const ai = worker((_asked, call) =>
      call < 3 ? { ok: false, error: "unavailable" } : { ok: true },
    );
    return Effect.gen(function* () {
      const kept = yield* drainAiForgets(null, { now: AT });
      expect(kept).toEqual({ called: 0, cleared: 0, kept: 200 });
      expect(yield* drainAiForgets(ai.binding, { now: AT })).toEqual({
        called: 200,
        cleared: 100,
        kept: 100,
      });
      expect(
        logs.errors().map((line) => (line.message as [string, { waiting: number }])[1].waiting),
      ).toEqual([205, 105]);
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  it.effect("two bad ids at opposite ends do not hold the rest for ever", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const ids = Array.from({ length: 200 }, (_, i) => `usr_${String(i).padStart(3, "0")}`);
    const bad = ["usr_000", "usr_199"];
    for (const id of ids) queue(sqlite, "profile", id);
    const ai = worker(({ profiles }) =>
      bad.some((id) => profiles.includes(id)) ? { ok: false, error: "bad_request" } : { ok: true },
    );
    return Effect.gen(function* () {
      for (let run = 0; run < 200 && queued(sqlite).length > bad.length; run += 1) {
        yield* drainAiForgets(ai.binding, { now: fromEpochSeconds(NOW + run * 6 * HOUR) });
      }
      expect(queuedIds(sqlite)).toEqual(bad);
    }).pipe(Effect.provide(layer));
  });

  it.effect("one bad id among many holds back fewer each run, until it alone waits", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const ids = Array.from({ length: 8 }, (_, i) => `usr_${i}`);
    for (const id of ids) queue(sqlite, "profile", id);
    const ai = worker(({ profiles }) =>
      profiles.includes("usr_3") ? { ok: false, error: "bad_request" } : { ok: true },
    );
    return Effect.gen(function* () {
      const left: number[] = [];
      for (let run = 0; run < 4; run += 1) {
        const before = ai.calls.length;
        yield* drainAiForgets(ai.binding, { now: fromEpochSeconds(NOW + run * 6 * HOUR) });
        expect(ai.calls.length - before).toBeLessThanOrEqual(3);
        left.push(queued(sqlite).length);
      }
      expect(left).toEqual([4, 2, 1, 1]);
      expect(queuedIds(sqlite)).toEqual(["usr_3"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("sends the two halves at the same time", () => {
    const { layer, sqlite } = seeded();
    let release = () => {};
    const both = new Promise<void>((resolve) => {
      release = resolve;
    });
    let halves = 0;
    const ai = worker(async (_asked, call) => {
      if (call === 1) return { ok: false, error: "unavailable" };
      halves += 1;
      if (halves === 2) release();
      await both;
      return { ok: true };
    });
    return Effect.gen(function* () {
      expect(yield* drainAiForgets(ai.binding, { now: AT })).toEqual({
        called: 2,
        cleared: 2,
        kept: 0,
      });
      expect(queued(sqlite)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  for (const [answer, when, again] of [
    [{ ok: true }, "later", AT],
    [{ ok: false, error: "unavailable" }, "later", AT],
    [{ ok: true }, "at the same time", fromEpochSeconds(NOW - HOUR)],
    [{ ok: true }, "by a clock behind", fromEpochSeconds(NOW - 2 * HOUR)],
  ] as const) {
    it(`leaves a row queued again ${when} while its call was out (answer ok: ${answer.ok})`, async () => {
      const { layer, sqlite, db } = createTestLayerWithSqlite();
      queue(sqlite, "profile", "usr_back", NOW_MS - HOUR_MS);
      const ai = worker(async () => {
        seedAccount(sqlite, "a", ["back"]);
        await queueProfileForgets(db, eq(users.id, "usr_back"), again);
        sqlite.run("DELETE FROM users WHERE id = 'usr_back'");
        return answer;
      });
      const run = (binding: AiForgetBinding, at: number) =>
        Effect.runPromise(
          drainAiForgets(binding, { now: fromEpochSeconds(at) }).pipe(Effect.provide(layer)),
        );
      await run(ai.binding, NOW);
      expect(queued(sqlite)).toEqual([{ kind: "profile", id: "usr_back", failedAt: null }]);
      const next = worker();
      await run(next.binding, NOW + 6 * HOUR);
      expect(next.calls).toEqual([{ wallets: [], profiles: ["usr_back"] }]);
      expect(queued(sqlite)).toEqual([]);
    });
  }

  it.effect(
    "leaves out a row whose profile or wallet exists, and gives its place to others",
    () => {
      const { layer, sqlite } = createTestLayerWithSqlite();
      const back = Array.from({ length: 200 }, (_, i) => `back${i}`);
      seedAccount(sqlite, "a", back);
      openWallet(sqlite, "a");
      for (const name of back) queue(sqlite, "profile", `usr_${name}`, 1);
      queue(sqlite, "wallet", "wal_a", 1);
      queue(sqlite, "wallet", "usr_back0", 2);
      queue(sqlite, "profile", "usr_gone");
      const ai = worker();
      return Effect.gen(function* () {
        yield* drainAiForgets(ai.binding, { now: AT });
        expect(ai.calls).toEqual([{ wallets: ["usr_back0"], profiles: ["usr_gone"] }]);
        expect(queued(sqlite)).toHaveLength(201);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("sends at most 200 rows a pass, those that failed last behind the rest", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    queue(sqlite, "profile", "usr_failed", 1, NOW_MS - 1);
    for (let i = 0; i < 200; i += 1) queue(sqlite, "profile", `usr_${i}`, NOW_MS - 1_000 + i);
    const ai = worker();
    return Effect.gen(function* () {
      yield* drainAiForgets(ai.binding, { now: AT });
      expect(ai.calls).toHaveLength(1);
      expect(ai.calls[0]!.profiles).toHaveLength(200);
      expect(queuedIds(sqlite)).toEqual(["usr_failed"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("puts no id on a span", () => {
    const { layer } = seeded();
    const spans: Tracer.NativeSpan[] = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    return Effect.gen(function* () {
      yield* drainAiForgets(worker().binding, { now: AT });
      expect(spans.map((span) => span.name)).toContain("musubi_ai.forgets.drain");
      const text = JSON.stringify(
        spans.map((span) => ({ name: span.name, attributes: [...span.attributes] })),
      );
      expect(text).not.toContain("_gone");
    }).pipe(Effect.provide(layer), Effect.provide(Layer.succeed(Tracer.Tracer)(tracer)));
  });
});

describe("runLocalSweeps", () => {
  it.effect("forgets what its own hard delete queued", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    seedAccount(sqlite, "a", ["a"]);
    openWallet(sqlite, "a");
    dueForDeletion(sqlite, "a");
    const ai = worker();
    return Effect.gen(function* () {
      yield* runLocalSweeps(NO_DELETION_APPS, 4, undefined, undefined, {
        binding: ai.binding,
        expected: true,
      });
      expect(ai.calls).toEqual([{ wallets: ["wal_a"], profiles: ["usr_a"] }]);
      expect(queued(sqlite)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
});
