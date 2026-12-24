import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { registrySettings, weddingHosts, weddings, weddingUpgradePurchases } from "@cire/db";
import { memoryDeletionRecordBucket, SWEEP_STOP_KEY } from "@shared/db-utils/deletion-replay";
import { createRateLimiter } from "@shared/rate-limit";
import { and, eq, sql } from "drizzle-orm";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { createApp } from "../../src/app";
import type { AppOptions } from "../../src/app";
import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import type { TestDb } from "../../src/db/setup";
import { type AiBinding, aiExpected } from "../../src/lib/ai-worker";
import { setExecutionCtx } from "../../src/lib/execution-ctx";
import { CIRE_METRICS } from "../../src/metrics";
import { runCire } from "../../src/observability";
import {
  accountErasureService,
  MAX_LOWER_SEATS_PER_CALL,
  replayRemoveSeats,
} from "../../src/services/account-erasure";
import {
  type AiEndingBinding,
  drainAiEndings,
  ENDINGS_PER_PASS,
  queueGroupEnding,
  queueLoanEndings,
} from "../../src/services/ai-endings";
import { hostsService } from "../../src/services/hosts";
import { maintenanceSweeps } from "../../src/services/maintenance-sweeps";
import { appRequest, beforeStatement, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { captureSpans } from "../test-helpers/capture-spans";
import { instantOf } from "../test-helpers/instant";
import { counterValue } from "../test-helpers/metrics-harness";
import { makeOsnTestAuth } from "../test-helpers/osn-token";
import { insertWedding } from "../test-helpers/wedding";

const NOW = new Date("2026-12-24T04:30:00.000Z");
const NOW_MS = NOW.getTime();
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const ACCOUNT = "acc_leaving";
const P = "usr_leaving";
const P2 = "usr_leaving_second";
const O = "usr_staying";

type Role = "owner" | "editor" | "viewer" | "helper";
type Asked =
  | { readonly method: "endLoans"; readonly group: string; readonly profile?: string }
  | { readonly method: "forgetGroup"; readonly group: string };
interface Row {
  readonly weddingId: string;
  readonly profileId: string;
  readonly failedAt: number | null;
}

const run = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DbService, db)));

function wedding(
  db: TestDb,
  id: string,
  seats: Readonly<Record<string, Role>>,
  deletedAt: Date | null = null,
): void {
  insertWedding(db, {
    id,
    slug: `slug-${id}`,
    displayName: `Wedding ${id}`,
    createdAt: new Date(NOW_MS - 60 * DAY_MS),
    deletedAt,
  });
  for (const [osnProfileId, role] of Object.entries(seats)) {
    db.insert(weddingHosts)
      .values({
        id: `whost_${id}_${osnProfileId}`,
        weddingId: id,
        osnProfileId,
        addedByOsnProfileId: osnProfileId,
        role,
        createdAt: new Date(NOW_MS - 30 * DAY_MS),
      })
      .run();
  }
}

function holdsPayoutAccount(db: TestDb, weddingId: string, profile: string): void {
  db.insert(registrySettings)
    .values({
      weddingId,
      stripeAccountId: `acct_${weddingId}`,
      stripeConnectedByOsnProfileId: profile,
      createdAt: instantOf(NOW),
      updatedAt: instantOf(NOW),
    })
    .run();
}

function queue(
  db: TestDb,
  weddingId: string,
  profileId: string,
  queuedAt = NOW_MS - HOUR_MS,
  failedAt: number | null = null,
): void {
  db.run(
    sql`INSERT INTO ai_endings (wedding_id, profile_id, queued_at, failed_at) VALUES (${weddingId}, ${profileId}, ${queuedAt}, ${failedAt})`,
  );
}

const rowsOf = (db: TestDb): Row[] =>
  db.all<Row>(
    sql`SELECT wedding_id AS weddingId, profile_id AS profileId, failed_at AS failedAt FROM ai_endings ORDER BY wedding_id, profile_id`,
  );

const queued = (db: TestDb) => rowsOf(db).map(({ weddingId, profileId }) => [weddingId, profileId]);

const seated = (db: TestDb) =>
  db
    .select({ weddingId: weddingHosts.weddingId, profile: weddingHosts.osnProfileId })
    .from(weddingHosts)
    .all()
    .map(({ weddingId, profile }) => [weddingId, profile])
    .toSorted();

function worker(answer: (asked: Asked, call: number) => unknown = () => ({ ok: true })) {
  const calls: Asked[] = [];
  const ask = async (asked: Asked) => {
    calls.push(asked);
    return answer(asked, calls.length);
  };
  const binding = {
    endLoans: (input: { group: string; profile?: string }) => ask({ method: "endLoans", ...input }),
    forgetGroup: (input: { group: string }) => ask({ method: "forgetGroup", ...input }),
  } as AiEndingBinding;
  return { binding, calls };
}

const drain = (
  db: TestDb,
  binding: AiEndingBinding | null,
  options: Parameters<typeof drainAiEndings>[1] = {},
) =>
  runCire(
    drainAiEndings(binding, { nowMs: NOW_MS, ...options }).pipe(
      Effect.provideService(DbService, db),
    ),
  );

const endings = (kind: "loans" | "group", outcome: string) =>
  counterValue(CIRE_METRICS.aiEndings, { kind, outcome });

describe("aiExpected", () => {
  it.each([
    [{}, false],
    [{ AI: undefined, AI_EXPECTED: undefined }, false],
    [{ AI_EXPECTED: "false" }, false],
    [{ AI_EXPECTED: "TRUE" }, false],
    [{ AI_EXPECTED: "true" }, true],
    [{ AI: worker().binding as AiBinding }, true],
  ])("reads %j as %s", (env, expected) => {
    expect(aiExpected(env)).toBe(expected);
  });
});

interface Place {
  readonly name: string;
  readonly seed: (db: TestDb) => void;
  readonly act: (db: TestDb, aiExpected: boolean) => Promise<unknown>;
  readonly rows: readonly (readonly [string, string])[];
  readonly left: readonly (readonly [string, string])[];
}

const PLACES: readonly Place[] = [
  {
    name: "a host's removal, its seat",
    seed: (db) => {
      wedding(db, "w1", { [O]: "owner", [P]: "editor", [P2]: "viewer" });
      wedding(db, "w2", { [O]: "owner", [P]: "editor" });
    },
    act: (db, expected) =>
      run(db, hostsService.remove({ weddingId: "w1", osnProfileId: P, aiExpected: expected })),
    rows: [["w1", P]],
    left: [
      ["w1", O],
      ["w1", P2],
      ["w2", O],
      ["w2", P],
    ],
  },
  {
    name: "an erasure, every seat it takes: owned weddings', deleted ones' and those below owner",
    seed: (db) => {
      wedding(db, "w_alone", { [P]: "owner", [P2]: "helper" });
      wedding(db, "w_deleted", { [P]: "owner", [O]: "viewer" }, new Date(NOW_MS - DAY_MS));
      wedding(db, "w_edit", { [O]: "owner", [P]: "editor", [P2]: "viewer" });
      wedding(db, "w_theirs", { [O]: "owner" });
    },
    act: async (db, expected) => {
      const result = await run(
        db,
        accountErasureService.erase({
          accountId: ACCOUNT,
          profileIds: [P, P2],
          now: NOW,
          aiExpected: expected,
        }),
      );
      expect(result.status).toBe("done");
    },
    rows: [
      ["w_alone", P],
      ["w_alone", P2],
      ["w_deleted", P],
      ["w_edit", P],
      ["w_edit", P2],
    ],
    left: [
      ["w_deleted", O],
      ["w_edit", O],
      ["w_theirs", O],
    ],
  },
  {
    name: "the replayed seat removal, the listed seats that go",
    seed: (db) => {
      wedding(db, "w_shared", { [O]: "owner", [P]: "owner", [P2]: "viewer" });
      wedding(db, "w_sole", { [P]: "owner", [O]: "viewer" });
      wedding(db, "w_unlisted", { [O]: "owner", [P]: "editor" });
    },
    act: (db, expected) =>
      run(
        db,
        replayRemoveSeats({
          seats: ["w_shared", "w_sole"].map((weddingId) => ({
            weddingId,
            profileId: P,
            beforeMs: NOW_MS,
          })),
          dryRun: false,
          queueEndingsAtMs: expected ? NOW_MS : null,
        }),
      ),
    rows: [["w_shared", P]],
    left: [
      ["w_shared", O],
      ["w_shared", P2],
      ["w_sole", O],
      ["w_sole", P],
      ["w_unlisted", O],
      ["w_unlisted", P],
    ],
  },
  {
    name: "a purge, the whole wedding",
    seed: (db) => {
      wedding(db, "w_past", { [P]: "owner", [O]: "editor" }, new Date(NOW_MS - 9 * DAY_MS));
      wedding(db, "w_recent", { [P]: "owner" }, new Date(NOW_MS - DAY_MS));
      wedding(db, "w_live", { [P]: "owner" });
    },
    act: (db, expected) =>
      run(db, maintenanceSweeps.purgeDeletedWeddings(NOW, {}, {}, { aiExpected: expected })),
    rows: [["w_past", ""]],
    left: [
      ["w_live", P],
      ["w_recent", P],
    ],
  },
];

describe("what a deletion queues", () => {
  it.each(PLACES)("$name", async ({ seed, act, rows, left }) => {
    const db = createDb(":memory:");
    seed(db);
    await act(db, true);
    expect(queued(db)).toEqual(rows.map((row) => [...row]));
    expect(rowsOf(db).map(({ failedAt }) => failedAt)).toEqual(rows.map(() => null));
    expect(seated(db)).toEqual(left.map((seat) => [...seat]).toSorted());
  });

  it.each(PLACES)(
    "where the Worker is not expected, nothing, and sends no statement for it: $name",
    async ({ seed, act, left }) => {
      const db = createDb(":memory:");
      seed(db);
      const statements = recordStatements(db);
      await act(db, false);
      expect(statements.filter((s) => s.sql.includes("ai_endings"))).toEqual([]);
      expect(queued(db)).toEqual([]);
      expect(seated(db)).toEqual(left.map((seat) => [...seat]).toSorted());
    },
  );

  it("an erasure past its limit of seats below owner queues exactly the seats it took", async () => {
    const db = createDb(":memory:");
    for (let i = 0; i <= MAX_LOWER_SEATS_PER_CALL; i += 1) {
      wedding(db, `w${String(i).padStart(3, "0")}`, { [O]: "owner", [P]: "viewer" });
    }
    const erase = () =>
      run(
        db,
        accountErasureService.erase({
          accountId: ACCOUNT,
          profileIds: [P],
          now: NOW,
          aiExpected: true,
        }),
      );
    expect((await erase()).status).toBe("not_finished");
    expect(queued(db)).toHaveLength(MAX_LOWER_SEATS_PER_CALL);
    const stillSeated = seated(db).filter(([, profile]) => profile === P);
    expect(stillSeated).toHaveLength(1);
    expect(queued(db)).not.toContainEqual(stillSeated[0]!);
    expect((await erase()).status).toBe("done");
    expect(queued(db)).toHaveLength(MAX_LOWER_SEATS_PER_CALL + 1);
  });

  it("a removal of someone with no seat queues nothing", async () => {
    const db = createDb(":memory:");
    wedding(db, "w1", { [O]: "owner" });
    const { removed } = await run(
      db,
      hostsService.remove({ weddingId: "w1", osnProfileId: P, aiExpected: true }),
    );
    expect(removed).toBeNull();
    expect(queued(db)).toEqual([]);
  });

  it.each([
    ["the last owner", { [P]: "owner", [O]: "editor" }, false, "LastOwner"],
    [
      "the owner who holds its payout account",
      { [P]: "owner", [O]: "owner" },
      true,
      "HoldsPayoutAccount",
    ],
  ] as const)("a refused removal of %s queues nothing", async (_label, seats, holder, refusal) => {
    const db = createDb(":memory:");
    wedding(db, "w1", seats);
    if (holder) holdsPayoutAccount(db, "w1", P);
    const refused = await run(
      db,
      Effect.flip(hostsService.remove({ weddingId: "w1", osnProfileId: P, aiExpected: true })),
    );
    expect(refused._tag).toBe(refusal);
    expect(queued(db)).toEqual([]);
  });

  it("an erasure queues neither the seat it keeps for a payout account nor one on a wedding the person did not agree to delete", async () => {
    const db = createDb(":memory:");
    wedding(db, "w_held", { [P]: "owner", [P2]: "owner", [O]: "owner" });
    holdsPayoutAccount(db, "w_held", P);
    await run(
      db,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P, P2],
        now: NOW,
        scope: "host",
        aiExpected: true,
      }),
    );
    expect(queued(db)).toEqual([["w_held", P2]]);

    const unanswered = createDb(":memory:");
    wedding(unanswered, "w_alone", { [P]: "owner" });
    await run(
      unanswered,
      accountErasureService.eraseWithOutcomes({
        accountId: ACCOUNT,
        profileIds: [P],
        now: NOW,
        scope: "host",
        answeredDeletes: new Set(),
        aiExpected: true,
      }),
    );
    expect(queued(unanswered)).toEqual([]);
    expect(seated(unanswered)).toEqual([["w_alone", P]]);
  });

  it("a purge a payment stops after the wedding was read queues nothing", async () => {
    const db = createDb(":memory:");
    wedding(db, "w_past", { [P]: "owner" }, new Date(NOW_MS - 9 * DAY_MS));
    beforeStatement(db, /^select "events_r2_key"/, () => {
      db.insert(weddingUpgradePurchases)
        .values({
          id: "upg_late",
          weddingId: "w_past",
          entitlement: "gold",
          status: "pending",
          createdByOsnProfileId: P,
          createdAt: instantOf(NOW),
          updatedAt: instantOf(NOW),
        })
        .run();
    });
    const result = await run(
      db,
      maintenanceSweeps.purgeDeletedWeddings(NOW, {}, {}, { aiExpected: true }),
    );
    expect(result).toMatchObject({ purged: 0, held: 1 });
    expect(queued(db)).toEqual([]);
  });

  it("a dry run of the replayed seat removal queues nothing", async () => {
    const db = createDb(":memory:");
    wedding(db, "w1", { [O]: "owner", [P]: "owner" });
    await run(
      db,
      replayRemoveSeats({
        seats: [{ weddingId: "w1", profileId: P, beforeMs: NOW_MS }],
        dryRun: true,
        queueEndingsAtMs: NOW_MS,
      }),
    );
    expect(queued(db)).toEqual([]);
  });

  it("a role change queues nothing", async () => {
    const db = createDb(":memory:");
    wedding(db, "w1", { [O]: "owner", [P]: "owner" });
    await run(
      db,
      hostsService.setRole({
        weddingId: "w1",
        osnProfileId: P,
        role: "viewer",
        actorOsnProfileId: O,
      }),
    );
    expect(queued(db)).toEqual([]);
  });

  it("queued twice, a row takes the later time, always past its own, and loses its failure", async () => {
    const db = createDb(":memory:");
    wedding(db, "w1", { [P]: "owner" });
    const loan = async () => {
      await queueLoanEndings(db, eq(weddingHosts.weddingId, "w1"), NOW_MS);
    };
    const group = async () => {
      await queueGroupEnding(db, eq(weddings.id, "w1"), NOW_MS);
    };
    const times = () =>
      db.all(
        sql`SELECT queued_at AS queuedAt, failed_at AS failedAt FROM ai_endings ORDER BY profile_id`,
      );
    queue(db, "w1", P, NOW_MS - HOUR_MS, NOW_MS - 1);
    queue(db, "w1", "", NOW_MS + HOUR_MS, NOW_MS - 1);
    await loan();
    await group();
    expect(times()).toEqual([
      { queuedAt: NOW_MS + HOUR_MS + 1, failedAt: null },
      { queuedAt: NOW_MS, failedAt: null },
    ]);
    await loan();
    expect(times()).toContainEqual({ queuedAt: NOW_MS + 1, failedAt: null });
  });

  it("every place cire-api deletes a seat or a wedding is one of the five that queue", () => {
    const root = join(import.meta.dir, "..", "..", "src");
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
      );
    const deletes =
      /\.delete\(\s*(weddingHosts|weddings)\s*\)|DELETE\s+FROM\s+[`"]?(wedding_hosts|weddings)\b|DELETE\s+FROM\s+\$\{(weddingHosts|weddings)\}/gi;
    const found = Object.fromEntries(
      files(root)
        .filter((path) => path.endsWith(".ts"))
        .map((path) => [
          path.slice(root.length + 1),
          [...readFileSync(path, "utf8").matchAll(deletes)].map((m) => m[1] ?? m[2] ?? m[3]),
        ])
        .filter(([, at]) => (at as unknown[]).length > 0),
    );
    expect(found).toEqual({
      "services/account-erasure.ts": ["weddingHosts", "weddingHosts", "weddingHosts"],
      "services/hosts.ts": ["weddingHosts"],
      "services/maintenance-sweeps.ts": ["weddings"],
    });
  });
});

const twoRows = () => {
  const db = createDb(":memory:");
  queue(db, "w_purged", "", NOW_MS - 3 * HOUR_MS);
  queue(db, "w_left", P, NOW_MS - 2 * HOUR_MS);
  return db;
};

const BOTH: readonly Asked[] = [
  { method: "forgetGroup", group: "w_purged" },
  { method: "endLoans", group: "w_left", profile: P },
];

describe("drainAiEndings", () => {
  it("forgets a whole wedding, ends one person's loans, and deletes both rows on ok", async () => {
    const db = twoRows();
    const ai = worker();
    const before = [await endings("group", "ended"), await endings("loans", "ended")];
    expect(await drain(db, ai.binding)).toEqual({ called: 2, cleared: 2, kept: 0 });
    expect(ai.calls).toEqual([...BOTH]);
    expect(rowsOf(db)).toEqual([]);
    expect([await endings("group", "ended"), await endings("loans", "ended")]).toEqual(
      before.map((n) => n + 1),
    );
  });

  it("calls nothing and logs nothing when no row waits", async () => {
    const db = createDb(":memory:");
    const ai = worker();
    const logs = await captureLogs(async () => {
      await drain(db, ai.binding);
      await drain(db, null);
    });
    expect(ai.calls).toEqual([]);
    expect(logs).toBe("");
  });

  const failures: ReadonlyArray<readonly [string, () => unknown, string, string]> = [
    ["throws", () => Promise.reject(new Error(`${P} is bad`)), "failed", "threw"],
    ["answers nothing", () => null, "failed", "answer_outside_contract"],
    ["answers ok as a string", () => ({ ok: "true" }), "failed", "answer_outside_contract"],
    [
      "answers an error in free text",
      () => ({ ok: false, error: `No such ${P}` }),
      "failed",
      "answer_outside_contract",
    ],
    ["refuses", () => ({ ok: false, error: "bad_request" }), "refused", "bad_request"],
    ["is unavailable", () => ({ ok: false, error: "unavailable" }), "unavailable", "unavailable"],
  ];

  it.each(failures)(
    "keeps both rows when the Worker %s, and the next run sends them again",
    async (_label, answer, outcome, reason) => {
      const db = twoRows();
      const before = [await endings("group", outcome), await endings("loans", outcome)];
      const logs = await captureLogs(async () => {
        expect(await drain(db, worker(answer).binding)).toEqual({ called: 2, cleared: 0, kept: 2 });
      });
      expect(rowsOf(db)).toEqual([
        { weddingId: "w_left", profileId: P, failedAt: NOW_MS },
        { weddingId: "w_purged", profileId: "", failedAt: NOW_MS },
      ]);
      expect([await endings("group", outcome), await endings("loans", outcome)]).toEqual(
        before.map((n) => n + 1),
      );
      expect(logs).toContain("ERROR");
      expect(logs).toContain("Musubi AI ending failed");
      expect(logs).toContain(`"outcome":"${outcome}"`);
      expect(logs).toContain(`"reason":"${reason}"`);
      expect(logs).not.toContain(P);
      expect(logs).not.toContain("w_purged");
      expect(logs).not.toContain("w_left");

      const up = worker();
      await drain(db, up.binding, { nowMs: NOW_MS + DAY_MS });
      expect(up.calls).toEqual([...BOTH]);
      expect(rowsOf(db)).toEqual([]);
    },
  );

  it("keeps a row whose call does not answer in time", async () => {
    const db = createDb(":memory:");
    queue(db, "w_left", P);
    const silent = { endLoans: () => new Promise(() => {}) } as unknown as AiEndingBinding;
    const logs = await captureLogs(async () => {
      expect(await drain(db, silent, { timeoutMs: 20 })).toEqual({
        called: 1,
        cleared: 0,
        kept: 1,
      });
    });
    expect(rowsOf(db)).toEqual([{ weddingId: "w_left", profileId: P, failedAt: NOW_MS }]);
    expect(logs).toContain('"reason":"timed_out"');
  });

  it("gives a call 10 seconds where no limit is passed in", async () => {
    const db = createDb(":memory:");
    queue(db, "w_left", P);
    const flushed = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
    await captureLogs(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          const asked = yield* Deferred.make<void>();
          const silent = {
            endLoans: () => {
              Deferred.doneUnsafe(asked, Effect.void);
              return new Promise(() => {});
            },
          } as unknown as AiEndingBinding;
          const pass = yield* Effect.forkChild(drainAiEndings(silent, { nowMs: NOW_MS }));
          yield* Deferred.await(asked);

          yield* TestClock.adjust("9999 millis");
          yield* flushed;
          expect(pass.pollUnsafe()).toBeUndefined();

          yield* TestClock.adjust("1 millis");
          yield* flushed;
          expect(pass.pollUnsafe()).toBeDefined();
          expect(yield* Fiber.join(pass)).toEqual({ called: 1, cleared: 0, kept: 1 });
        }).pipe(Effect.provide(TestClock.layer()), Effect.provideService(DbService, db)),
      ),
    );
    expect(rowsOf(db)).toEqual([{ weddingId: "w_left", profileId: P, failedAt: NOW_MS }]);
  });

  it("logs one line a pass: the oldest row's reason and age, and how many wait, those it did not read included", async () => {
    const db = twoRows();
    for (let i = 0; i < ENDINGS_PER_PASS; i += 1) queue(db, `w${i}`, P, NOW_MS - HOUR_MS);
    const logs = await captureLogs(() =>
      drain(
        db,
        worker((asked) => ({
          ok: false,
          error: asked.method === "forgetGroup" ? "unavailable" : "bad_request",
        })).binding,
      ),
    );
    expect(logs.match(/Musubi AI ending failed/g)).toHaveLength(1);
    expect(logs).toContain(
      `{"outcome":"unavailable","reason":"unavailable","waiting":${ENDINGS_PER_PASS + 2},"age_hours":3}`,
    );
  });

  it("with rows and no binding, sends nothing, keeps them and logs an error", async () => {
    const db = twoRows();
    const before = await endings("loans", "unavailable");
    const logs = await captureLogs(async () => {
      expect(await drain(db, null)).toEqual({ called: 0, cleared: 0, kept: 2 });
    });
    expect(rowsOf(db).map(({ failedAt }) => failedAt)).toEqual([null, null]);
    expect(logs).toContain("ERROR");
    expect(logs).toContain(
      '{"outcome":"unavailable","reason":"not_bound","waiting":2,"age_hours":3}',
    );
    expect(await endings("loans", "unavailable")).toBe(before + 1);
  });

  it("one bad id among many holds back only its own row", async () => {
    const db = createDb(":memory:");
    for (let i = 0; i < 6; i += 1) queue(db, `w${i}`, P);
    const ai = worker(({ group }) =>
      group === "w3" ? { ok: false, error: "bad_request" } : { ok: true },
    );
    expect(await drain(db, ai.binding)).toEqual({ called: 6, cleared: 5, kept: 1 });
    expect(rowsOf(db)).toEqual([{ weddingId: "w3", profileId: P, failedAt: NOW_MS }]);
  });

  it.each([
    [{ ok: true }, "later", NOW_MS],
    [{ ok: false, error: "unavailable" }, "later", NOW_MS],
    [{ ok: true }, "at the same time", NOW_MS - HOUR_MS],
    [{ ok: true }, "by a clock behind", NOW_MS - 2 * HOUR_MS],
  ] as const)(
    "leaves a row queued again while its call was out (%j, %s)",
    async (answer, _when, againMs) => {
      const db = createDb(":memory:");
      wedding(db, "w1", { [O]: "owner", [P]: "editor" });
      queue(db, "w1", P, NOW_MS - HOUR_MS);
      const ai = worker(async () => {
        await queueLoanEndings(db, eq(weddingHosts.osnProfileId, P), againMs);
        return answer;
      });
      await captureLogs(() => drain(db, ai.binding));
      expect(rowsOf(db)).toEqual([{ weddingId: "w1", profileId: P, failedAt: null }]);

      const next = worker();
      await drain(db, next.binding);
      expect(next.calls).toEqual([{ method: "endLoans", group: "w1", profile: P }]);
      expect(rowsOf(db)).toEqual([]);
    },
  );

  it("more bad rows than a pass sends do not hold the good ones for ever", async () => {
    const db = createDb(":memory:");
    for (let i = 0; i < ENDINGS_PER_PASS + 5; i += 1) queue(db, `w_bad${i}`, P, 1);
    for (let i = 0; i < 5; i += 1) queue(db, `w_good${i}`, P, 1);
    const ai = worker(({ group }) =>
      group.startsWith("w_bad") ? { ok: false, error: "bad_request" } : { ok: true },
    );
    await captureLogs(async () => {
      await drain(db, ai.binding);
      await drain(db, ai.binding, { nowMs: NOW_MS + DAY_MS });
    });
    expect(queued(db).filter(([id]) => id!.startsWith("w_good"))).toEqual([]);
    expect(queued(db)).toHaveLength(ENDINGS_PER_PASS + 5);
  });

  it("leaves out a whole-wedding row whose wedding exists, gives its place to others, and sends a loan row though the person sits there again", async () => {
    const db = createDb(":memory:");
    for (let i = 0; i < ENDINGS_PER_PASS; i += 1) {
      wedding(db, `w_back${i}`, { [P]: "owner" });
      queue(db, `w_back${i}`, "", 1);
    }
    queue(db, "w_back0", P);
    queue(db, "w_gone", "");
    const ai = worker();
    expect(await drain(db, ai.binding)).toEqual({ called: 2, cleared: 2, kept: 0 });
    expect(ai.calls).toEqual([
      { method: "endLoans", group: "w_back0", profile: P },
      { method: "forgetGroup", group: "w_gone" },
    ]);
    expect(rowsOf(db)).toHaveLength(ENDINGS_PER_PASS);
  });

  it("sends at most 20 rows a pass, 4 at once, those that failed last behind the rest", async () => {
    const db = createDb(":memory:");
    queue(db, "w_failed", P, 1, NOW_MS - 1);
    for (let i = 0; i < 20; i += 1) queue(db, `w${i}`, P, NOW_MS - 1_000 + i);
    let out = 0;
    let most = 0;
    const ai = worker(async () => {
      out += 1;
      most = Math.max(most, out);
      await Bun.sleep(1);
      out -= 1;
      return { ok: true };
    });
    const statements = recordStatements(db);
    expect(await drain(db, ai.binding)).toEqual({ called: 20, cleared: 20, kept: 0 });
    expect(most).toBe(4);
    expect(statements).toHaveLength(2);
    expect(queued(db)).toEqual([["w_failed", P]]);
  });

  it("asked for one row, sends that row alone", async () => {
    const db = twoRows();
    queue(db, "w_left", P2);
    queue(db, "w_other", P);
    const ai = worker();
    await drain(db, ai.binding, { only: { weddingId: "w_left", profileId: P } });
    expect(ai.calls).toEqual([{ method: "endLoans", group: "w_left", profile: P }]);
    expect(queued(db)).toEqual([
      ["w_left", P2],
      ["w_other", P],
      ["w_purged", ""],
    ]);
  });

  it("a database that fails is logged, with no statement text, and fails nothing", async () => {
    const db = twoRows();
    db.run(sql`DROP TABLE ai_endings`);
    const logs = await captureLogs(async () => {
      expect(await drain(db, worker().binding)).toEqual({ called: 0, cleared: 0, kept: 0 });
    });
    expect(logs).toContain("Musubi AI ending drain failed");
    expect(logs).not.toContain("wedding_id");
  });

  it("opens a span a pass and a span a call, and puts no id on either", async () => {
    const db = twoRows();
    const spans = await captureSpans(() => drain(db, worker().binding));
    const names = spans.map((span) => span.name);
    expect(names).toContain("cire.ai.endings.drain");
    expect(names.filter((name) => name === "cire.ai.ending")).toHaveLength(2);
    const text = JSON.stringify(spans);
    for (const id of [P, "w_left", "w_purged"]) expect(text).not.toContain(id);
  });
});

describe("the two routes that take one seat", () => {
  const hosts = "/api/organiser/weddings/w1/hosts";

  async function removal(
    path: string,
    actor: string,
    options: Partial<AppOptions>,
    waitUntil?: (promise: Promise<unknown>) => void,
  ) {
    const auth = await makeOsnTestAuth();
    const db = createDb(":memory:");
    wedding(db, "w1", { [O]: "owner", [P]: "editor" });
    queue(db, "w_other", P2);
    const app = createApp(db, {
      osnTestKey: auth.key,
      hostLimiter: createRateLimiter({ maxRequests: 1000, windowMs: 60_000 }),
      ...options,
    });
    const token = await auth.sign(actor);
    const statements = recordStatements(db);
    const fetcher = {
      fetch: (request: Request) => {
        if (waitUntil) setExecutionCtx(request, { waitUntil });
        return app.fetch(request);
      },
    };
    let status = 0;
    const logs = await captureLogs(async () => {
      const res = await appRequest(fetcher, `${hosts}/${path}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` },
      });
      status = res.status;
    });
    return { db, statements, status, logs };
  }

  const ROUTES = [
    ["an owner removes a host", P, O],
    ["a host leaves", "me", P],
  ] as const;

  it.each(ROUTES)(
    "%s: ends that person's loans there, and no other row's",
    async (_, path, actor) => {
      const ai = worker();
      const { db, status } = await removal(path, actor, {
        ai: { binding: ai.binding as AiBinding, expected: true },
        deletionRecordBucket: memoryDeletionRecordBucket(),
        deployedTier: true,
      });
      expect(status).toBe(200);
      expect(ai.calls).toEqual([{ method: "endLoans", group: "w1", profile: P }]);
      expect(queued(db)).toEqual([["w_other", P2]]);
    },
  );

  it.each(ROUTES)("%s: answers before the Worker does", async (_, path, actor) => {
    const later: Promise<unknown>[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ai = worker(async () => {
      await held;
      return { ok: true };
    });
    const { db, status } = await removal(
      path,
      actor,
      { ai: { binding: ai.binding as AiBinding, expected: true } },
      (promise) => later.push(promise),
    );
    expect(status).toBe(200);
    expect(queued(db)).toContainEqual(["w1", P]);
    release();
    await Promise.all(later);
    expect(queued(db)).toEqual([["w_other", P2]]);
  });

  const stopped = async () => {
    const bucket = memoryDeletionRecordBucket();
    await bucket.put(SWEEP_STOP_KEY, "restore");
    return bucket;
  };
  const broken = async () => ({
    ...memoryDeletionRecordBucket(),
    head: () => Promise.reject(new Error("R2 is down")),
  });

  for (const [label, bucket] of [
    ["the sweep stop stands", stopped],
    ["the stop cannot be read", broken],
    ["a deployed tier binds no bucket", async () => null],
  ] as const) {
    it.each(ROUTES)(`%s while ${label}: the row waits for the cron`, async (_, path, actor) => {
      const ai = worker();
      const { db, status } = await removal(path, actor, {
        ai: { binding: ai.binding as AiBinding, expected: true },
        deletionRecordBucket: await bucket(),
        deployedTier: true,
      });
      expect(status).toBe(200);
      expect(ai.calls).toEqual([]);
      expect(rowsOf(db)).toContainEqual({ weddingId: "w1", profileId: P, failedAt: null });
    });
  }

  it.each(ROUTES)(
    "%s, no Worker expected: no row and no statement for one",
    async (_, path, actor) => {
      const { db, statements, status, logs } = await removal(path, actor, {});
      expect(status).toBe(200);
      expect(statements.filter((s) => s.sql.includes("ai_endings"))).toEqual([]);
      expect(queued(db)).toEqual([["w_other", P2]]);
      expect(logs).not.toContain("Musubi AI");
    },
  );

  it("a refused removal calls no one", async () => {
    const ai = worker();
    const { db, status } = await removal("me", O, {
      ai: { binding: ai.binding as AiBinding, expected: true },
    });
    expect(status).toBe(409);
    expect(ai.calls).toEqual([]);
    expect(
      db
        .select()
        .from(weddingHosts)
        .where(and(eq(weddingHosts.weddingId, "w1"), eq(weddingHosts.osnProfileId, O)))
        .all(),
    ).toHaveLength(1);
  });
});
