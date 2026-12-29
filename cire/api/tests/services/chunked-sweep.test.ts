import { describe, expect, it } from "bun:test";

import {
  BOOTSTRAP_WEDDING_ID,
  imports,
  organiserSessions,
  realtimeSubscribeBudget,
  rsvpChanges,
  sessions,
  vendorClaims,
} from "@cire/db";
import { parseDeploymentEnvironment } from "@shared/observability/config";
import { Temporal } from "@shared/temporal";
import { sql } from "drizzle-orm";
import { Cause, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { DbService } from "../../src/db";
import { createDb, seedBootstrapWedding, type TestDb } from "../../src/db/setup";
import { CIRE_METRICS } from "../../src/metrics";
import { runCire } from "../../src/observability";
import {
  SWEEP_CHUNK_ROWS,
  SWEEP_CHUNKS_PER_RUN,
  sweepChunksFor,
  sweepInChunks,
} from "../../src/services/chunked-sweep";
import { maintenanceSweeps, PREVIEW_STALE_AFTER_MS } from "../../src/services/maintenance-sweeps";
import { organiserSessionService } from "../../src/services/organiser-session";
import type { DeletableBucket } from "../../src/services/r2-cleanup";
import { sweepRealtimeSubscribeBudget } from "../../src/services/realtime";
import { RSVP_CHANGE_RETENTION_MS, rsvpChangeService } from "../../src/services/rsvp-changes";
import { sessionService } from "../../src/services/session";
import { failStatements, recordStatements } from "../test-helpers";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";

const NOW = Temporal.Instant.from("2026-07-30T04:00:00.000Z");
const NOW_S = NOW.epochMilliseconds / 1000;
const CAP = SWEEP_CHUNK_ROWS * SWEEP_CHUNKS_PER_RUN;
const CAP_LINE = "scheduled sweep hit its per-run cap";

const consecutiveNumbersCte = (from: number, count: number) =>
  sql.raw(
    `WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM n WHERE i < ${from + count - 1})`,
  );

const sheetsOf = (id: string) => [`imports/${id}/events.csv`, `imports/${id}/guests.csv`];

interface SweepCase {
  readonly name: string;
  readonly label: string;
  readonly metric: string;
  readonly seed: (db: TestDb, from: number, count: number, due: boolean) => void;
  readonly ids: (db: TestDb) => string[];
  readonly sweep: (sheets?: DeletableBucket) => Effect.Effect<number, unknown, DbService>;
}

const CASES: readonly SweepCase[] = [
  {
    name: "guest sessions",
    label: "guest_sessions",
    metric: CIRE_METRICS.sessionSwept,
    seed: (db, from, count, due) => {
      db.run(
        sql`${consecutiveNumbersCte(from, count)} INSERT INTO sessions (id, family_id, token, expires_at, created_at) SELECT 'row_' || i, 'fam_sweep', 'token_' || i, ${due ? NOW_S : NOW_S + 1}, 1 FROM n`,
      );
    },
    ids: (db) =>
      db
        .select({ id: sessions.id })
        .from(sessions)
        .all()
        .map((row) => row.id),
    sweep: () => sessionService.sweepExpired(NOW),
  },
  {
    name: "organiser sessions",
    label: "organiser_sessions",
    metric: CIRE_METRICS.organiserSessionSwept,
    seed: (db, from, count, due) => {
      db.run(
        sql`${consecutiveNumbersCte(from, count)} INSERT INTO organiser_sessions (id, token, osn_profile_id, osn_sub, expires_at, created_at) SELECT 'row_' || i, 'token_' || i, 'usr_sweep', 'sub', ${due ? NOW_S : NOW_S + 1}, 1 FROM n`,
      );
    },
    ids: (db) =>
      db
        .select({ id: organiserSessions.id })
        .from(organiserSessions)
        .all()
        .map((row) => row.id),
    sweep: () => organiserSessionService.sweepExpired(NOW),
  },
  {
    name: "vendor claims",
    label: "vendor_claims",
    metric: CIRE_METRICS.vendorClaimsSwept,
    seed: (db, from, count, due) => {
      db.run(
        sql`${consecutiveNumbersCte(from, count)} INSERT INTO vendor_claims (id, directory_vendor_id, token_hash, email, created_at, expires_at) SELECT 'row_' || i, 'dv_sweep', 'hash_' || i, 'v@example.test', 1, ${due ? NOW_S : NOW_S + 1} FROM n`,
      );
    },
    ids: (db) =>
      db
        .select({ id: vendorClaims.id })
        .from(vendorClaims)
        .all()
        .map((row) => row.id),
    sweep: () => maintenanceSweeps.sweepExpiredVendorClaims(NOW),
  },
  {
    name: "stale previews",
    label: "stale_previews",
    metric: CIRE_METRICS.stalePreviewsSwept,
    seed: (db, from, count, due) => {
      const cutoff = NOW.epochMilliseconds - PREVIEW_STALE_AFTER_MS;
      db.run(
        sql`${consecutiveNumbersCte(from, count)} INSERT INTO imports (id, wedding_id, uploaded_at, format, events_r2_key, guests_r2_key, summary, status) SELECT 'row_' || i, ${BOOTSTRAP_WEDDING_ID}, ${due ? cutoff - 1 : cutoff}, 'csv', 'imports/row_' || i || '/events.csv', 'imports/row_' || i || '/guests.csv', '{}', 'preview' FROM n`,
      );
    },
    ids: (db) =>
      db
        .select({ id: imports.id })
        .from(imports)
        .all()
        .map((row) => row.id),
    sweep: (sheets) => maintenanceSweeps.sweepStalePreviews(NOW, { sheets }),
  },
  {
    name: "the rsvp change log",
    label: "rsvp_changes",
    metric: CIRE_METRICS.rsvpChangeSwept,
    seed: (db, from, count, due) => {
      const cutoff = NOW_S - RSVP_CHANGE_RETENTION_MS / 1000;
      db.run(
        sql`${consecutiveNumbersCte(from, count)} INSERT INTO rsvp_changes (wedding_id, family_id, guest_id, kind, created_at) SELECT ${BOOTSTRAP_WEDDING_ID}, 'fam_sweep', 'row_' || i, 'reply_new', ${due ? cutoff - 1 : cutoff} FROM n`,
      );
    },
    ids: (db) =>
      db
        .select({ id: rsvpChanges.guestId })
        .from(rsvpChanges)
        .all()
        .map((row) => row.id),
    sweep: () => rsvpChangeService.sweepExpired(NOW),
  },
];

function makeDb(): TestDb {
  const db = createDb(":memory:");
  seedBootstrapWedding(db);
  db.run(
    sql`INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES ('fam_sweep', ${BOOTSTRAP_WEDDING_ID}, 'SWEEP-0001', 'Sweep', 1, 1)`,
  );
  db.run(
    sql`INSERT INTO directory_vendors (id, name, listed, created_at, updated_at) VALUES ('dv_sweep', 'Vendor', 'draft', 1, 1)`,
  );
  return db;
}

function recordingSheets(): { bucket: DeletableBucket; deleted: string[] } {
  const deleted: string[] = [];
  return {
    deleted,
    bucket: {
      delete: (keys) => {
        deleted.push(...(Array.isArray(keys) ? keys : [keys]));
      },
    },
  };
}

const runOn = <A, E>(db: TestDb, effect: Effect.Effect<A, E, DbService>) =>
  runCire(effect.pipe(Effect.provideService(DbService, db)));

describe.each(CASES)("the nightly sweep of $name", (sweepCase) => {
  it("runs one statement on a night with nothing due, or less than a chunk", async () => {
    const db = makeDb();
    const statements = recordStatements(db);
    const quiet = await captureLogs(async () => {
      expect(await runOn(db, sweepCase.sweep())).toBe(0);
    });
    expect(statements).toHaveLength(1);

    sweepCase.seed(db, 1, 1, true);
    statements.length = 0;
    const usual = await captureLogs(async () => {
      expect(await runOn(db, sweepCase.sweep())).toBe(1);
    });
    expect(statements).toHaveLength(1);
    expect(quiet + usual).not.toContain(CAP_LINE);
  });

  it("goes on to a second chunk when the first is full, and keeps a row not yet due", async () => {
    const db = makeDb();
    sweepCase.seed(db, 1, SWEEP_CHUNK_ROWS + 1, true);
    sweepCase.seed(db, 900_001, 1, false);
    const statements = recordStatements(db);
    const logs = await captureLogs(async () => {
      expect(await runOn(db, sweepCase.sweep())).toBe(SWEEP_CHUNK_ROWS + 1);
    });
    expect(statements).toHaveLength(2);
    expect(sweepCase.ids(db)).toEqual(["row_900001"]);
    expect(logs).not.toContain(CAP_LINE);
  });

  it("stops at the cap, says so, and leaves the rest for the next night", async () => {
    const db = makeDb();
    sweepCase.seed(db, 1, CAP + 1, true);
    const sheets = recordingSheets();
    const statements = recordStatements(db);
    const logs = await captureLogs(async () => {
      expect(await runOn(db, sweepCase.sweep(sheets.bucket))).toBe(CAP);
    });
    expect(statements).toHaveLength(SWEEP_CHUNKS_PER_RUN);
    expect(logs).toContain("WARN");
    expect(logs.split(CAP_LINE)).toHaveLength(2);
    expect(logs).toContain(sweepCase.label);

    const left = sweepCase.ids(db);
    expect(left).toHaveLength(1);
    if (sweepCase.label === "stale_previews") {
      const gone = Array.from({ length: CAP + 1 }, (_, i) => `row_${i + 1}`).filter(
        (id) => !left.includes(id),
      );
      expect(sheets.deleted.toSorted()).toEqual(gone.flatMap(sheetsOf).toSorted());
    }

    expect(await runOn(db, sweepCase.sweep(sheets.bucket))).toBe(1);
    expect(sweepCase.ids(db)).toEqual([]);
  });

  it("keeps the count, and the sheets reaped, of a chunk that went before one that failed", async () => {
    const db = makeDb();
    sweepCase.seed(db, 1, SWEEP_CHUNK_ROWS + 1, true);
    const sheets = recordingSheets();
    const before = {
      ok: await counterValue(sweepCase.metric, { result: "ok" }),
      error: await counterValue(sweepCase.metric, { result: "error" }),
    };
    let deletes = 0;
    failStatements(db, (statement) => statement.startsWith("delete") && ++deletes === 2);

    let exit: Exit.Exit<number, unknown> | undefined;
    await captureLogs(async () => {
      exit = await runOn(db, Effect.exit(sweepCase.sweep(sheets.bucket)));
    });

    expect(exit !== undefined && Exit.isFailure(exit) && Cause.hasFails(exit.cause)).toBe(true);
    expect((await counterValue(sweepCase.metric, { result: "ok" })) - before.ok).toBe(
      SWEEP_CHUNK_ROWS,
    );
    expect((await counterValue(sweepCase.metric, { result: "error" })) - before.error).toBe(1);
    const left = sweepCase.ids(db);
    expect(left).toHaveLength(1);
    if (sweepCase.label === "stale_previews") {
      expect(sheets.deleted).toHaveLength(2 * SWEEP_CHUNK_ROWS);
      expect(left.flatMap(sheetsOf).filter((key) => sheets.deleted.includes(key))).toEqual([]);
    }
  });

  it.each([
    [SWEEP_CHUNK_ROWS, 2, false],
    [CAP, SWEEP_CHUNKS_PER_RUN, true],
  ])("clears exactly %i rows in %i statements", async (due, sent, warned) => {
    const db = makeDb();
    sweepCase.seed(db, 1, due, true);
    const statements = recordStatements(db);
    const logs = await captureLogs(async () => {
      expect(await runOn(db, sweepCase.sweep())).toBe(due);
    });
    expect(statements).toHaveLength(sent);
    expect(logs.includes(CAP_LINE)).toBe(warned);
    expect(sweepCase.ids(db)).toEqual([]);
  });
});

describe("the nightly sweep of the realtime budget", () => {
  const seed = (db: TestDb, count: number, day: string) =>
    db.run(
      sql`${consecutiveNumbersCte(1, count)} INSERT INTO realtime_subscribe_budget (osn_profile_id, day, subscribes) SELECT 'usr_' || i, ${day}, 1 FROM n`,
    );

  it("runs one statement on a usual night, and goes on past a full chunk, keeping today's rows", async () => {
    const db = makeDb();
    seed(db, 1, "2026-07-30");
    const statements = recordStatements(db);
    expect(await runOn(db, sweepRealtimeSubscribeBudget(NOW))).toBe(0);
    expect(statements).toHaveLength(1);

    seed(db, SWEEP_CHUNK_ROWS + 1, "2026-07-29");
    statements.length = 0;
    expect(await runOn(db, sweepRealtimeSubscribeBudget(NOW))).toBe(SWEEP_CHUNK_ROWS + 1);
    expect(statements).toHaveLength(2);
    expect(
      db.select({ day: realtimeSubscribeBudget.day }).from(realtimeSubscribeBudget).all(),
    ).toEqual([{ day: "2026-07-30" }]);
  });

  it("stops at its cap and names itself", async () => {
    const db = makeDb();
    seed(db, CAP + 1, "2026-07-29");
    const logs = await captureLogs(async () => {
      expect(await runOn(db, sweepRealtimeSubscribeBudget(NOW))).toBe(CAP);
    });
    expect(logs).toContain(CAP_LINE);
    expect(logs).toContain("realtime_subscribe_budget");
  });
});

describe("sweepInChunks on a held clock", () => {
  const onTestClock = <A, E>(effect: Effect.Effect<A, E>) =>
    runCire(effect.pipe(Effect.provide(TestClock.layer())));

  it("deletes 100 full chunks on production, then stops and logs a cap of 50,000 rows", async () => {
    let chunks = 0;
    let deleted: number | undefined;
    const logs = await captureLogs(async () => {
      deleted = await onTestClock(
        Effect.gen(function* () {
          const run = yield* Effect.forkChild(
            sweepInChunks(
              "guest_sessions",
              sweepChunksFor("production"),
              Effect.sync(() => {
                chunks += 1;
                return SWEEP_CHUNK_ROWS;
              }),
            ),
          );
          yield* TestClock.adjust("10 minutes");
          return yield* Fiber.join(run);
        }),
      );
    });
    expect(chunks).toBe(100);
    expect(deleted).toBe(50_000);
    expect(logs.split(CAP_LINE)).toHaveLength(2);
    expect(logs).toMatch(/"cap":\s*50000\b/);
  });

  it.each(["staging", "dev", undefined, "produktion"])(
    "allows 3 chunks where OSN_ENV is %p",
    (tier) => {
      expect(sweepChunksFor(parseDeploymentEnvironment(tier))).toBe(3);
    },
  );

  it("waits 75 ms between two chunks, and not after the last", async () => {
    const answers = [SWEEP_CHUNK_ROWS, 1];
    let chunks = 0;
    await onTestClock(
      Effect.gen(function* () {
        const run = yield* Effect.forkChild(
          sweepInChunks(
            "guest_sessions",
            3,
            Effect.sync(() => answers[chunks++]!),
          ),
        );
        yield* TestClock.adjust("74 millis");
        expect(chunks).toBe(1);
        yield* TestClock.adjust("1 millis");
        expect(chunks).toBe(2);
        expect(run.pollUnsafe()).toEqual(Exit.succeed(SWEEP_CHUNK_ROWS + 1));
      }),
    );
  });
});
