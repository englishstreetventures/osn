import { it, expect, describe } from "@effect/vitest";
import { Temporal } from "@shared/temporal";
import { Effect, Fiber, Logger } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, vi } from "vitest";

import * as metrics from "../../src/metrics";
import {
  EMAIL_CHANGE_RETENTION_SECONDS,
  RETENTION_SWEEP_CHUNK,
  RETENTION_SWEEP_MAX_CHUNKS,
  RETENTION_SWEEP_PAUSE_MS,
  runEmailChangeSweep,
  runHandleHoldSweep,
  runOrganisationInviteSweep,
  runSecurityEventSweep,
  SECURITY_EVENT_RETENTION_SECONDS,
} from "../../src/services/retention";
import { createTestLayerWithSqlite } from "../helpers/db";

afterEach(() => {
  vi.restoreAllMocks();
});

type Sqlite = ReturnType<typeof createTestLayerWithSqlite>["sqlite"];

const NOW_MS = 1_900_000_000_000;
const NOW_SEC = NOW_MS / 1000;

const numbered = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)`;

const SWEEPS = [
  {
    table: "security_events",
    sweep: runSecurityEventSweep,
    cutoff: NOW_SEC - SECURITY_EVENT_RETENTION_SECONDS,
    seed: (sqlite: Sqlite, prefix: string, count: number, at: number) =>
      sqlite.run(
        `${numbered}
         INSERT INTO security_events (id, account_id, kind, created_at)
         SELECT ? || i, 'acc_gone', 'email_changed', ? FROM n`,
        [count, prefix, at],
      ),
    keys: (sqlite: Sqlite) =>
      (sqlite.query("SELECT id AS k FROM security_events").all() as { k: string }[]).map(
        (r) => r.k,
      ),
  },
  {
    table: "email_changes",
    sweep: runEmailChangeSweep,
    cutoff: NOW_SEC - EMAIL_CHANGE_RETENTION_SECONDS,
    seed: (sqlite: Sqlite, prefix: string, count: number, at: number) =>
      sqlite.run(
        `${numbered}
         INSERT INTO email_changes (id, account_id, previous_email, new_email, completed_at)
         SELECT ? || i, 'acc_gone', 'a@example.com', 'b@example.com', ? FROM n`,
        [count, prefix, at],
      ),
    keys: (sqlite: Sqlite) =>
      (sqlite.query("SELECT id AS k FROM email_changes").all() as { k: string }[]).map((r) => r.k),
  },
  {
    table: "handle_holds",
    sweep: runHandleHoldSweep,
    cutoff: NOW_SEC,
    seed: (sqlite: Sqlite, prefix: string, count: number, at: number) =>
      sqlite.run(
        `${numbered}
         INSERT INTO handle_holds (handle, account_id, release_at, created_at)
         SELECT printf('%-64s', ? || i), NULL, ?, 0 FROM n`,
        [count, prefix, at],
      ),
    keys: (sqlite: Sqlite) =>
      (sqlite.query("SELECT rtrim(handle) AS k FROM handle_holds").all() as { k: string }[]).map(
        (r) => r.k,
      ),
  },
] as const;

const capture = (table: string) => {
  const lines: { level: string; message: unknown; annotations: Record<string, unknown> }[] = [];
  const layer = Logger.layer([
    Logger.map(Logger.formatStructured, (line) => {
      lines.push(line);
    }),
  ]);
  const warnings = () =>
    lines.filter(
      (line) =>
        line.level === "WARN" &&
        String(line.message).includes(`retention.sweep.${table} ended on a full chunk`),
    );
  return { layer, warnings };
};

const until = (done: () => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 100 && !done(); i++) yield* Effect.yieldNow;
  });

const settle = Effect.gen(function* () {
  for (let i = 0; i < 20; i++) yield* Effect.yieldNow;
});

describe.each(SWEEPS)("the $table sweep", ({ table, sweep, cutoff, seed, keys }) => {
  it.effect("deletes rows past the window, from its first second, and keeps rows inside", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      seed(sqlite, "old_", 2, cutoff - 1);
      seed(sqlite, "edge_", 1, cutoff);
      seed(sqlite, "new_", 2, cutoff + 1);

      const result = yield* sweep({ now: Temporal.Instant.fromEpochMilliseconds(NOW_MS) });

      expect(result.deleted).toBe(3);
      expect(keys(sqlite).toSorted()).toEqual(["new_1", "new_2"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "deletes at most its cap a pass, warns when it ends on a full chunk, and the next pass goes on",
    () => {
      const { layer, sqlite } = createTestLayerWithSqlite();
      const log = capture(table);
      const recorded = vi.spyOn(metrics, "metricRetentionSweep");
      const cap = RETENTION_SWEEP_CHUNK * RETENTION_SWEEP_MAX_CHUNKS;
      return Effect.gen(function* () {
        seed(sqlite, "old_", cap + 10, cutoff - 1);
        seed(sqlite, "new_", 1, cutoff + 1);

        const fiber = yield* Effect.forkChild(
          sweep({ now: Temporal.Instant.fromEpochMilliseconds(NOW_MS) }),
        );
        const afterFirstChunk = cap + 11 - RETENTION_SWEEP_CHUNK;
        yield* until(() => keys(sqlite).length === afterFirstChunk);
        expect(keys(sqlite)).toHaveLength(afterFirstChunk);
        yield* TestClock.adjust(RETENTION_SWEEP_PAUSE_MS - 1);
        yield* settle;
        expect(keys(sqlite)).toHaveLength(afterFirstChunk);
        yield* TestClock.adjust(1);
        const first = yield* Fiber.join(fiber);
        expect(first.deleted).toBe(cap);
        expect(keys(sqlite)).toHaveLength(11);
        expect(log.warnings()).toHaveLength(1);
        expect(log.warnings()[0]!.annotations).toEqual({
          chunks: RETENTION_SWEEP_MAX_CHUNKS,
          deleted: cap,
        });

        const second = yield* sweep({ now: Temporal.Instant.fromEpochMilliseconds(NOW_MS) });
        expect(second.deleted).toBe(10);
        expect(keys(sqlite)).toEqual(["new_1"]);
        expect(log.warnings()).toHaveLength(1);

        const third = yield* sweep({ now: Temporal.Instant.fromEpochMilliseconds(NOW_MS) });
        expect(third.deleted).toBe(0);
        expect(recorded.mock.calls).toEqual([
          [table, cap, RETENTION_SWEEP_PAUSE_MS / 1000],
          [table, 10, 0],
          [table, 0, 0],
        ]);
      }).pipe(Effect.provide(layer), Effect.provide(log.layer));
    },
  );

  it.effect("counts the pass when its delete fails", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const recorded = vi.spyOn(metrics, "metricRetentionSweep");
    return Effect.gen(function* () {
      sqlite.run(`DROP TABLE ${table}`);

      const exit = yield* Effect.exit(
        sweep({ now: Temporal.Instant.fromEpochMilliseconds(NOW_MS) }),
      );

      expect(exit._tag).toBe("Failure");
      expect(JSON.stringify(exit)).toContain("DatabaseError");
      expect(recorded.mock.calls).toEqual([[table, 0, expect.any(Number)]]);
    }).pipe(Effect.provide(layer));
  });
});

describe("the organisation_invites sweep", () => {
  const seedInvites = (sqlite: Sqlite, count: number, expiresAt: number, from = 1) => {
    sqlite.run(
      `INSERT OR IGNORE INTO accounts (id, email, passkey_user_id, created_at, updated_at)
       VALUES ('acc_inv', 'inv@example.com', 'pk-user-inv', 0, 0)`,
    );
    sqlite.run(
      `INSERT OR IGNORE INTO users (id, account_id, handle, is_default, created_at, updated_at)
       VALUES ('usr_owner', 'acc_inv', 'owner', 1, 0, 0)`,
    );
    sqlite.run(
      `INSERT OR IGNORE INTO organisations (id, handle, name, owner_id, created_at, updated_at)
       VALUES ('org_inv', 'acme', 'Acme', 'usr_owner', 0, 0)`,
    );
    sqlite.run(
      `${numbered}
       INSERT INTO users (id, account_id, handle, is_default, created_at, updated_at)
       SELECT 'usr_' || (i + ?), 'acc_inv', 'invitee_' || (i + ?), 0, 0, 0 FROM n`,
      [count, from - 1, from - 1],
    );
    sqlite.run(
      `${numbered}
       INSERT INTO organisation_invites
         (id, organisation_id, profile_id, invited_by, kind, role, created_at, expires_at)
       SELECT 'orgi_' || (i + ?), 'org_inv', 'usr_' || (i + ?), 'usr_owner', 'member', 'member', 0, ?
       FROM n`,
      [count, from - 1, from - 1, expiresAt],
    );
  };
  const inviteKeys = (sqlite: Sqlite) =>
    (
      sqlite.query("SELECT id AS k FROM organisation_invites ORDER BY id").all() as {
        k: string;
      }[]
    ).map((r) => r.k);

  it.effect("deletes invites from the second they expire, and keeps live ones", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      seedInvites(sqlite, 2, NOW_SEC - 1, 1);
      seedInvites(sqlite, 1, NOW_SEC, 3);
      seedInvites(sqlite, 2, NOW_SEC + 1, 4);

      const result = yield* runOrganisationInviteSweep({
        now: Temporal.Instant.fromEpochMilliseconds(NOW_MS),
      });

      expect(result.deleted).toBe(3);
      expect(inviteKeys(sqlite)).toEqual(["orgi_4", "orgi_5"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("deletes at most one chunk a pass, and warns when the chunk came back full", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    const log = capture("organisation_invites");
    return Effect.gen(function* () {
      seedInvites(sqlite, RETENTION_SWEEP_CHUNK + 1, NOW_SEC - 1);

      const first = yield* runOrganisationInviteSweep({
        now: Temporal.Instant.fromEpochMilliseconds(NOW_MS),
      });
      expect(first.deleted).toBe(RETENTION_SWEEP_CHUNK);
      expect(inviteKeys(sqlite)).toHaveLength(1);
      expect(log.warnings()).toHaveLength(1);
      expect(log.warnings()[0]!.annotations).toEqual({
        chunks: 1,
        deleted: RETENTION_SWEEP_CHUNK,
      });

      const second = yield* runOrganisationInviteSweep({
        now: Temporal.Instant.fromEpochMilliseconds(NOW_MS),
      });
      expect(second.deleted).toBe(1);
      expect(inviteKeys(sqlite)).toEqual([]);
    }).pipe(Effect.provide(layer), Effect.provide(log.layer));
  });
});

describe("the handle_holds sweep", () => {
  it.effect("never deletes a hold whose deletion is pending", () => {
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      sqlite.run(
        `INSERT INTO accounts (id, email, passkey_user_id, created_at, updated_at)
         VALUES ('acc_pending', 'pending@example.com', 'pk-user-pending', 0, 0)`,
      );
      sqlite.run(
        `INSERT INTO handle_holds (handle, account_id, release_at, created_at)
         VALUES (printf('%-64s', 'pending_hold'), 'acc_pending', NULL, 0)`,
      );
      SWEEPS[2].seed(sqlite, "released_", 1, NOW_SEC - 1);

      const result = yield* runHandleHoldSweep({
        now: Temporal.Instant.fromEpochMilliseconds(NOW_MS),
      });

      expect(result.deleted).toBe(1);
      expect(SWEEPS[2].keys(sqlite)).toEqual(["pending_hold"]);
    }).pipe(Effect.provide(layer));
  });
});
