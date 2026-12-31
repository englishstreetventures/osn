import { it, expect, describe } from "@effect/vitest";
import { users } from "@osn/db/schema";
import { eq } from "drizzle-orm";
import { Deferred, Effect, Fiber, Layer, Tracer } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, beforeAll, vi } from "vitest";

import { fromEpochSeconds, now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import * as metrics from "../../src/metrics";
import { runHardDeleteSweep } from "../../src/services/account-erasure";
import type { AiForgetBinding } from "../../src/services/ai-forgets";
import { createAuthService } from "../../src/services/auth";
import { NO_DELETION_APPS } from "../../src/services/deletion-apps";
import { createProfileService } from "../../src/services/profile";
import {
  drainSupportForgets,
  queueSupportForgets,
  supportExpected,
  type SupportForgetBinding,
} from "../../src/services/support-forgets";
import { runLocalSweeps } from "../../src/services/sweeps";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { capturedLogs } from "../helpers/captured-logs";
import { createTestLayerWithSqlite } from "../helpers/db";

const NOW = 1_800_000_000;
const NOW_MS = NOW * 1_000;
const AT = fromEpochSeconds(NOW);
const HOUR_MS = 3_600_000;

const after = (milliseconds: number) => AT.add({ milliseconds });

type Sqlite = ReturnType<typeof createTestLayerWithSqlite>["sqlite"];
type Asked = Parameters<SupportForgetBinding["forget"]>[0];

interface Row {
  readonly id: string;
  readonly queuedAt: number;
  readonly answeredAt: number | null;
  readonly failedAt: number | null;
}

let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  auth = createAuthService(await makeTestAuthConfig());
});

afterEach(() => {
  vi.restoreAllMocks();
});

const countForgets = () => vi.spyOn(metrics, "metricSupportForgets");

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
  id: string,
  { queuedAt = NOW_MS - HOUR_MS, answeredAt = null, failedAt = null }: Partial<Row> = {},
): void {
  sqlite.run(
    "INSERT INTO support_forgets (profile_id, queued_at, answered_at, failed_at) VALUES (?, ?, ?, ?)",
    [id, queuedAt, answeredAt, failedAt],
  );
}

const queued = (sqlite: Sqlite) =>
  sqlite
    .query(
      "SELECT profile_id AS id, queued_at AS queuedAt, answered_at AS answeredAt, failed_at AS failedAt FROM support_forgets ORDER BY profile_id",
    )
    .all() as Row[];

const queuedIds = (sqlite: Sqlite) => queued(sqlite).map(({ id }) => id);

function worker(answer: (asked: Asked, call: number) => unknown = () => ({ ok: true })) {
  const calls: (readonly string[])[] = [];
  const binding = {
    forget: async (asked: Asked) => {
      calls.push(asked.profiles.toSorted());
      return answer(asked, calls.length);
    },
  } as SupportForgetBinding;
  return { binding, calls };
}

const seeded = () => {
  const { layer, sqlite, db } = createTestLayerWithSqlite();
  queue(sqlite, "usr_gone", { queuedAt: NOW_MS - 3 * HOUR_MS });
  queue(sqlite, "usr_gone2", { queuedAt: NOW_MS - 2 * HOUR_MS });
  return { layer, sqlite, db };
};

describe("supportExpected", () => {
  it.each([
    [{}, false],
    [{ SUPPORT: undefined, SUPPORT_EXPECTED: undefined }, false],
    [{ SUPPORT: null }, false],
    [{ SUPPORT_EXPECTED: "false" }, false],
    [{ SUPPORT_EXPECTED: "TRUE" }, false],
    [{ SUPPORT_EXPECTED: "true" }, true],
    [{ SUPPORT: worker().binding }, true],
  ])("reads %j as %s", (env, expected) => {
    expect(supportExpected(env)).toBe(expected);
  });
});

describe("what a deletion queues", () => {
  for (const [label, expected, rows] of [
    ["every profile of the account where the Worker is expected", true, ["usr_a", "usr_b"]],
    ["nothing where it is not, as on production", false, []],
  ] as const) {
    it.effect(`a hard delete queues ${label}, and no other account's`, () => {
      const { layer, sqlite } = createTestLayerWithSqlite();
      seedAccount(sqlite, "a", ["a", "b"]);
      dueForDeletion(sqlite, "a");
      seedAccount(sqlite, "other", ["other"]);
      return Effect.gen(function* () {
        expect(
          yield* runHardDeleteSweep({ aiExpected: !expected, supportExpected: expected, now: AT }),
        ).toEqual({ purged: 1 });
        expect(queued(sqlite)).toEqual(
          rows.map((id) => ({ id, queuedAt: NOW_MS, answeredAt: null, failedAt: null })),
        );
      }).pipe(Effect.provide(layer));
    });
  }

  for (const [expected, rows] of [
    [true, ["usr_b"]],
    [false, []],
  ] as const) {
    it.effect(
      `deleteProfile queues ${expected ? "its profile" : "nothing"}, expected: ${expected}`,
      () => {
        const { layer, sqlite } = createTestLayerWithSqlite();
        seedAccount(sqlite, "a", ["a", "b"]);
        const profiles = createProfileService(auth, {
          aiExpected: !expected,
          supportExpected: expected,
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
    const profiles = createProfileService(auth, { aiExpected: false, supportExpected: true });
    return Effect.gen(function* () {
      yield* Effect.flip(profiles.deleteProfile("acc_a", "usr_a"));
      yield* Effect.flip(profiles.deleteProfile("acc_a", "usr_other2"));
      expect(queued(sqlite)).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it("queued again, a row takes the later time, always past its own, and is asked anew", async () => {
    const { sqlite, db } = createTestLayerWithSqlite();
    seedAccount(sqlite, "a", ["a", "ahead"]);
    queue(sqlite, "usr_a", { answeredAt: 5, failedAt: 6 });
    queue(sqlite, "usr_ahead", { queuedAt: NOW_MS + 9, answeredAt: 5, failedAt: 6 });
    await queueSupportForgets(db, eq(users.accountId, "acc_a"), AT);
    expect(queued(sqlite)).toEqual([
      { id: "usr_a", queuedAt: NOW_MS, answeredAt: null, failedAt: null },
      { id: "usr_ahead", queuedAt: NOW_MS + 10, answeredAt: null, failedAt: null },
    ]);
  });
});

describe("drainSupportForgets", () => {
  it.effect(
    "asks for a row twice, an hour or more apart, and deletes it at the second answer",
    () => {
      const { layer, sqlite } = seeded();
      const support = worker();
      const logs = capturedLogs();
      const both = ["usr_gone", "usr_gone2"];
      return Effect.gen(function* () {
        const counted = countForgets();
        expect(yield* drainSupportForgets(support.binding, { now: AT })).toEqual({
          called: 2,
          answered: 2,
          kept: 0,
        });
        expect(support.calls).toEqual([both]);
        expect(queued(sqlite)).toEqual([
          {
            id: "usr_gone",
            queuedAt: NOW_MS - 3 * HOUR_MS,
            answeredAt: NOW_MS,
            failedAt: null,
          },
          {
            id: "usr_gone2",
            queuedAt: NOW_MS - 2 * HOUR_MS,
            answeredAt: NOW_MS,
            failedAt: null,
          },
        ]);

        expect(yield* drainSupportForgets(support.binding, { now: after(HOUR_MS - 1) })).toEqual({
          called: 0,
          answered: 0,
          kept: 0,
        });
        expect(support.calls).toHaveLength(1);

        expect(yield* drainSupportForgets(support.binding, { now: after(HOUR_MS) })).toEqual({
          called: 2,
          answered: 2,
          kept: 0,
        });
        expect(support.calls).toEqual([both, both]);
        expect(queued(sqlite)).toEqual([]);
        expect(counted.mock.calls).toEqual([
          ["answered", 2],
          ["answered", 2],
        ]);
        expect(logs.lines).toEqual([]);
      }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
    },
  );

  it.effect("settles a first ask and a second in one pass", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    queue(sqlite, "usr_first");
    queue(sqlite, "usr_second", { answeredAt: NOW_MS - HOUR_MS });
    const support = worker();
    return Effect.gen(function* () {
      yield* drainSupportForgets(support.binding, { now: AT });
      expect(support.calls).toEqual([["usr_first", "usr_second"]]);
      expect(queued(sqlite)).toEqual([
        { id: "usr_first", queuedAt: NOW_MS - HOUR_MS, answeredAt: NOW_MS, failedAt: null },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("calls nothing and logs nothing when no row waits, bound or not", () => {
    const { layer } = createTestLayerWithSqlite();
    const logs = capturedLogs();
    const support = worker();
    return Effect.gen(function* () {
      yield* drainSupportForgets(support.binding, { now: AT });
      yield* drainSupportForgets(null, { now: AT });
      expect(support.calls).toEqual([]);
      expect(logs.lines).toEqual([]);
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  const failures: ReadonlyArray<readonly [string, () => unknown, string, string]> = [
    ["throws", () => Promise.reject(new Error("usr_gone is bad")), "failed", "threw"],
    ["answers nothing", () => null, "failed", "answer_outside_contract"],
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
    it.effect(`keeps the rows when the Worker ${label}, and the next run sends them again`, () => {
      const { layer, sqlite } = seeded();
      const logs = capturedLogs();
      const down = worker(answer);
      const up = worker();
      return Effect.gen(function* () {
        const counted = countForgets();
        expect(yield* drainSupportForgets(down.binding, { now: AT })).toEqual({
          called: 2,
          answered: 0,
          kept: 2,
        });
        expect(
          queued(sqlite).map(({ id, answeredAt, failedAt }) => [id, answeredAt, failedAt]),
        ).toEqual([
          ["usr_gone", null, NOW_MS],
          ["usr_gone2", null, NOW_MS],
        ]);
        expect(counted.mock.calls).toEqual([
          [outcome, 1],
          [outcome, 1],
        ]);
        expect(logs.errors().map((line) => line.message)).toEqual([
          ["Musubi support forget failed", { outcome, reason, waiting: 2, age_hours: 3 }],
        ]);
        expect(JSON.stringify(logs.lines)).not.toContain("usr_gone");

        yield* drainSupportForgets(up.binding, { now: after(6 * HOUR_MS) });
        expect(up.calls).toEqual([["usr_gone", "usr_gone2"]]);
        expect(queued(sqlite).map(({ answeredAt, failedAt }) => [answeredAt, failedAt])).toEqual([
          [NOW_MS + 6 * HOUR_MS, null],
          [NOW_MS + 6 * HOUR_MS, null],
        ]);
      }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
    });
  }

  it.effect("keeps a row whose second ask fails, and deletes it at the next answer", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const answeredAt = NOW_MS - 6 * HOUR_MS;
    queue(sqlite, "usr_gone", { queuedAt: 1, answeredAt });
    const down = worker(() => ({ ok: false, error: "unavailable" }));
    return Effect.gen(function* () {
      yield* drainSupportForgets(down.binding, { now: AT });
      expect(queued(sqlite)).toEqual([
        { id: "usr_gone", queuedAt: 1, answeredAt, failedAt: NOW_MS },
      ]);
      yield* drainSupportForgets(worker().binding, { now: after(1) });
      expect(queued(sqlite)).toEqual([]);
    }).pipe(Effect.provide(layer), Effect.provide(capturedLogs().layer));
  });

  it.effect("gives a call 10 seconds", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    queue(sqlite, "usr_gone");
    const logs = capturedLogs();
    const flushed = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
    return Effect.gen(function* () {
      const asked = yield* Deferred.make<void>();
      const silent: SupportForgetBinding = {
        forget: () => {
          Deferred.doneUnsafe(asked, Effect.void);
          return new Promise(() => {});
        },
      };
      const pass = yield* Effect.forkChild(drainSupportForgets(silent, { now: AT }));
      yield* Deferred.await(asked);

      yield* TestClock.adjust("9999 millis");
      yield* flushed;
      expect(pass.pollUnsafe()).toBeUndefined();

      yield* TestClock.adjust("1 millis");
      yield* flushed;
      expect(pass.pollUnsafe()).toBeDefined();
      expect(yield* Fiber.join(pass)).toEqual({ called: 1, answered: 0, kept: 1 });
      expect(queued(sqlite)[0]).toMatchObject({ answeredAt: null, failedAt: NOW_MS });
      expect(logs.errors().map((line) => line.message)).toEqual([
        [
          "Musubi support forget failed",
          { outcome: "failed", reason: "timed_out", waiting: 1, age_hours: 1 },
        ],
      ]);
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  it.effect(
    "with rows and no binding, sends nothing, keeps them and logs one error with no id",
    () => {
      const { layer, sqlite } = seeded();
      const before = queued(sqlite);
      const logs = capturedLogs();
      return Effect.gen(function* () {
        const counted = countForgets();
        expect(yield* drainSupportForgets(null, { now: AT })).toEqual({
          called: 0,
          answered: 0,
          kept: 2,
        });
        expect(queued(sqlite)).toEqual(before);
        expect(logs.errors().map((line) => line.message)).toEqual([
          [
            "Musubi support forget failed",
            { outcome: "unavailable", reason: "not_bound", waiting: 2, age_hours: 3 },
          ],
        ]);
        expect(JSON.stringify(logs.lines)).not.toContain("usr_gone");
        expect(counted.mock.calls).toEqual([["unavailable", 2]]);
      }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
    },
  );

  it.effect("counts the rows it did not read among those that wait", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    for (let i = 0; i < 205; i += 1) queue(sqlite, `usr_${i}`);
    const logs = capturedLogs();
    const support = worker((_asked, call) =>
      call < 3 ? { ok: false, error: "unavailable" } : { ok: true },
    );
    return Effect.gen(function* () {
      expect(yield* drainSupportForgets(support.binding, { now: AT })).toEqual({
        called: 200,
        answered: 100,
        kept: 100,
      });
      expect(
        logs.errors().map((line) => (line.message as [string, { waiting: number }])[1].waiting),
      ).toEqual([105]);
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  it.effect("one bad id among many holds back fewer each run, until it alone waits", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    for (let i = 0; i < 8; i += 1) queue(sqlite, `usr_${i}`);
    const support = worker(({ profiles }) =>
      profiles.includes("usr_3") ? { ok: false, error: "bad_request" } : { ok: true },
    );
    return Effect.gen(function* () {
      const unanswered: number[] = [];
      for (let run = 0; run < 4; run += 1) {
        const before = support.calls.length;
        yield* drainSupportForgets(support.binding, { now: after(run) });
        expect(support.calls.length - before).toBeLessThanOrEqual(3);
        unanswered.push(queued(sqlite).filter(({ answeredAt }) => answeredAt === null).length);
      }
      expect(unanswered).toEqual([4, 2, 1, 1]);
    }).pipe(Effect.provide(layer), Effect.provide(capturedLogs().layer));
  });

  it.effect("two bad ids at opposite ends do not hold the rest for ever", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const bad = ["usr_00", "usr_39"];
    for (let i = 0; i < 40; i += 1) queue(sqlite, `usr_${String(i).padStart(2, "0")}`);
    const support = worker(({ profiles }) =>
      bad.some((id) => profiles.includes(id)) ? { ok: false, error: "bad_request" } : { ok: true },
    );
    const unanswered = () =>
      queued(sqlite).flatMap(({ id, answeredAt }) => (answeredAt === null ? [id] : []));
    return Effect.gen(function* () {
      for (let run = 0; run < 200 && unanswered().length > bad.length; run += 1) {
        yield* drainSupportForgets(support.binding, { now: after(run) });
      }
      expect(unanswered()).toEqual(bad);
    }).pipe(Effect.provide(layer), Effect.provide(capturedLogs().layer));
  });

  it.effect("sends the two halves at the same time", () => {
    const { layer } = seeded();
    const both = Promise.withResolvers<void>();
    let halves = 0;
    const support = worker(async (_asked, call) => {
      if (call === 1) return { ok: false, error: "unavailable" };
      halves += 1;
      if (halves === 2) both.resolve();
      await both.promise;
      return { ok: true };
    });
    return Effect.gen(function* () {
      expect(yield* drainSupportForgets(support.binding, { now: AT })).toEqual({
        called: 2,
        answered: 2,
        kept: 0,
      });
    }).pipe(Effect.provide(layer));
  });

  for (const [when, held, answer] of [
    ["at its first ask", null, { ok: true }],
    ["at its second ask", NOW_MS - 2 * HOUR_MS, { ok: true }],
    ["when the call fails", null, { ok: false, error: "unavailable" }],
  ] as const) {
    it(`leaves a row queued again while its call was out: ${when}`, async () => {
      const { layer, sqlite, db } = createTestLayerWithSqlite();
      queue(sqlite, "usr_back", { answeredAt: held });
      const support = worker(async () => {
        seedAccount(sqlite, "a", ["back"]);
        await queueSupportForgets(db, eq(users.id, "usr_back"), fromEpochSeconds(NOW - 3_600));
        sqlite.run("DELETE FROM users WHERE id = 'usr_back'");
        return answer;
      });
      await Effect.runPromise(
        drainSupportForgets(support.binding, { now: AT }).pipe(
          Effect.provide(layer),
          Effect.provide(capturedLogs().layer),
        ),
      );
      expect(queued(sqlite)).toEqual([
        { id: "usr_back", queuedAt: NOW_MS - HOUR_MS + 1, answeredAt: null, failedAt: null },
      ]);
    });
  }

  it.effect("sends no profile that still exists, and gives its place to others", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const back = Array.from({ length: 200 }, (_, i) => `back${i}`);
    seedAccount(sqlite, "a", back);
    for (const name of back) queue(sqlite, `usr_${name}`, { queuedAt: 1 });
    queue(sqlite, "usr_gone");
    const support = worker();
    return Effect.gen(function* () {
      yield* drainSupportForgets(support.binding, { now: AT });
      expect(support.calls).toEqual([["usr_gone"]]);
      expect(queued(sqlite).filter(({ answeredAt }) => answeredAt === null)).toHaveLength(200);
    }).pipe(Effect.provide(layer));
  });

  it.effect("sends at most 200 rows a pass, the longest without an ask first", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const last = NOW_MS - HOUR_MS;
    queue(sqlite, "usr_failed", { queuedAt: 1, failedAt: last });
    queue(sqlite, "usr_failed_again", { queuedAt: 1, answeredAt: 2, failedAt: last });
    queue(sqlite, "usr_answered", { queuedAt: 1, answeredAt: last });
    for (let i = 0; i < 200; i += 1) queue(sqlite, `usr_${i}`, { queuedAt: last - 200 + i });
    const support = worker();
    return Effect.gen(function* () {
      yield* drainSupportForgets(support.binding, { now: AT });
      expect(support.calls).toHaveLength(1);
      expect(support.calls[0]).toHaveLength(200);
      expect(
        queued(sqlite).flatMap(({ id, answeredAt }) => (answeredAt === NOW_MS ? [] : [id])),
      ).toEqual(["usr_answered", "usr_failed", "usr_failed_again"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("never fails: a database that does is logged, with no id", () => {
    const { layer, sqlite } = seeded();
    sqlite.run("ALTER TABLE support_forgets RENAME TO support_forgets_away");
    const support = worker();
    const logs = capturedLogs();
    return Effect.gen(function* () {
      expect(yield* drainSupportForgets(support.binding, { now: AT })).toEqual({
        called: 0,
        answered: 0,
        kept: 0,
      });
      expect(support.calls).toEqual([]);
      expect(logs.errors().map((line) => (line.message as unknown[])[0])).toEqual([
        "Musubi support forget drain failed",
      ]);
      expect(JSON.stringify(logs.lines)).not.toContain("usr_gone");
    }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
  });

  it.effect(
    "logs a summary alone when the write after the call fails, and asks again for the same rows",
    () => {
      const { layer, sqlite } = seeded();
      sqlite.run(
        "CREATE TRIGGER no_answers BEFORE UPDATE ON support_forgets BEGIN SELECT RAISE(ABORT, 'full'); END",
      );
      const support = worker();
      const logs = capturedLogs();
      return Effect.gen(function* () {
        yield* drainSupportForgets(support.binding, { now: AT });
        yield* drainSupportForgets(support.binding, { now: AT });
        expect(support.calls).toEqual([
          ["usr_gone", "usr_gone2"],
          ["usr_gone", "usr_gone2"],
        ]);
        const line = [
          "Musubi support forget drain failed",
          { _tag: "UnknownError", message: "An error occurred in Effect.tryPromise" },
        ];
        expect(logs.errors().map(({ message }) => message)).toEqual([line, line]);
      }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
    },
  );

  for (const [label, queuedAt, age] of [
    ["a part of an hour as the whole hours before it", NOW_MS - 2.5 * HOUR_MS, 2],
    ["a time past the clock as none", NOW_MS + 1, 0],
  ] as const) {
    it.effect(`logs ${label}`, () => {
      const { layer, sqlite } = createTestLayerWithSqlite();
      queue(sqlite, "usr_gone", { queuedAt });
      const logs = capturedLogs();
      return Effect.gen(function* () {
        yield* drainSupportForgets(null, { now: AT });
        expect(logs.errors().map((line) => (line.message as unknown[])[1])).toEqual([
          { outcome: "unavailable", reason: "not_bound", waiting: 1, age_hours: age },
        ]);
      }).pipe(Effect.provide(layer), Effect.provide(logs.layer));
    });
  }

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
      yield* drainSupportForgets(worker().binding, { now: AT });
      expect(
        spans
          .filter(({ name }) => name === "musubi_support.forgets.drain")
          .map(({ attributes }) => Object.fromEntries(attributes)),
      ).toEqual([{ called: 2, answered: 2, kept: 0 }]);
      expect(
        JSON.stringify(spans.map(({ name, attributes }) => [name, [...attributes]])),
      ).not.toContain("_gone");
    }).pipe(Effect.provide(layer), Effect.provide(Layer.succeed(Tracer.Tracer)(tracer)));
  });
});

describe("runLocalSweeps", () => {
  const swept = (
    sqlite: Sqlite,
    ai: AiForgetBinding["forget"],
    support: SupportForgetBinding["forget"],
  ) => {
    seedAccount(sqlite, "a", ["a"]);
    dueForDeletion(sqlite, "a");
    return runLocalSweeps(
      NO_DELETION_APPS,
      4,
      undefined,
      undefined,
      { binding: { forget: ai }, expected: true },
      { binding: { forget: support }, expected: true },
    );
  };
  const ok = async () => ({ ok: true }) as const;
  const broken = () => Promise.reject(new Error("down"));
  const aiRows = (sqlite: Sqlite) => sqlite.query("SELECT id FROM ai_forgets").all();

  it.effect(
    "asks the support Worker for what its own hard delete queued, whatever the AI Worker does",
    () => {
      const { layer, sqlite } = createTestLayerWithSqlite();
      const support = worker();
      return Effect.gen(function* () {
        yield* swept(sqlite, broken, support.binding.forget);
        expect(support.calls).toEqual([["usr_a"]]);
        expect(queued(sqlite)).toMatchObject([{ id: "usr_a", answeredAt: expect.any(Number) }]);
        expect(aiRows(sqlite)).toEqual([{ id: "usr_a" }]);
      }).pipe(Effect.provide(layer), Effect.provide(capturedLogs().layer));
    },
  );

  it.effect("empties the AI Worker's queue though the support Worker fails", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      yield* swept(sqlite, ok, broken);
      expect(aiRows(sqlite)).toEqual([]);
      expect(queued(sqlite)).toMatchObject([
        { id: "usr_a", answeredAt: null, failedAt: expect.any(Number) },
      ]);
    }).pipe(Effect.provide(layer), Effect.provide(capturedLogs().layer));
  });

  it.effect(
    "queues nothing for a support Worker that is not expected beside an AI one that is",
    () => {
      const { layer, sqlite } = createTestLayerWithSqlite();
      seedAccount(sqlite, "a", ["a"]);
      dueForDeletion(sqlite, "a");
      return Effect.gen(function* () {
        yield* runLocalSweeps(NO_DELETION_APPS, 4, undefined, undefined, {
          binding: { forget: broken },
          expected: true,
        });
        expect(aiRows(sqlite)).toEqual([{ id: "usr_a" }]);
        expect(queued(sqlite)).toEqual([]);
      }).pipe(Effect.provide(layer), Effect.provide(capturedLogs().layer));
    },
  );
});
