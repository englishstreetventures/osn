import { it, expect, describe } from "@effect/vitest";
import { accounts, appEnrollments } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { and, eq, isNull } from "drizzle-orm";
import { Effect, Fiber, Layer } from "effect";
import { afterEach, vi } from "vitest";

import { makeHeldHandleDigest } from "../../src/lib/handle-hold";
import * as metrics from "../../src/metrics";
import { cancelErasure, requestErasure } from "../../src/services/account-erasure";
import { joinApp, leaveApp } from "../../src/services/app-enrollments";
import { createTestLayer, createTestLayerWithSqlite } from "../helpers/db";
import { holdQueries } from "../helpers/held-query";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A test database whose statements can be held ({@link holdQueries}). */
function held() {
  const { db, email } = createTestLayerWithSqlite();
  const queries = holdQueries(db);
  return {
    layer: Layer.merge(Layer.succeed(Db, { db: queries.db }), email.layer),
    hold: queries.hold,
  };
}

const seedAccount = Effect.gen(function* () {
  const { db } = yield* Db;
  const accountId = "acc_" + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const now = new Date();
  yield* Effect.promise(() =>
    db.insert(accounts).values({
      id: accountId,
      email: `${accountId}@example.com`,
      passkeyUserId: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    }),
  );
  return accountId;
});

/** The apps of `accountId`'s open enrolment rows, one entry per row. */
const openRows = (accountId: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.promise(() =>
      db
        .select({ app: appEnrollments.app })
        .from(appEnrollments)
        .where(and(eq(appEnrollments.accountId, accountId), isNull(appEnrollments.leftAt)))
        .orderBy(appEnrollments.app),
    );
    return rows.map((row) => row.app);
  });

/** The `left_at` of the enrolment row `id`. */
const leftAtOf = (id: string) =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const [row] = yield* Effect.promise(() =>
      db
        .select({ leftAt: appEnrollments.leftAt })
        .from(appEnrollments)
        .where(eq(appEnrollments.id, id)),
    );
    return row?.leftAt;
  });

describe("app enrolments", () => {
  it.live("two joins at once for one account and app open one row", () => {
    const h = held();
    return Effect.gen(function* () {
      const accountId = yield* seedAccount;

      // The first join waits at its insert while the second runs to the end.
      const insert = h.hold(/^insert into "app_enrollments"/);
      const first = yield* Effect.forkChild(joinApp(accountId, "pulse"));
      yield* Effect.promise(() => insert.reached);
      expect(yield* joinApp(accountId, "pulse")).toEqual({ enrolled: true });
      insert.release();

      expect(yield* Fiber.join(first)).toEqual({ enrolled: false });
      expect(yield* openRows(accountId)).toEqual(["pulse"]);
    }).pipe(Effect.provide(h.layer));
  });

  it.effect(
    "one leave closes every open row of the account and app, and leaves closed rows and other apps' as they are",
    () => {
      // Two open rows of one app, as a database held before the unique index.
      const { layer, sqlite } = createTestLayerWithSqlite();
      sqlite.run("DROP INDEX app_enrollments_active_idx");
      return Effect.gen(function* () {
        const left = vi.spyOn(metrics, "metricAppEnrollmentLeft");
        const accountId = yield* seedAccount;
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db.insert(appEnrollments).values([
            { id: "aenr_pulse_closed", accountId, app: "pulse", joinedAt: 90, leftAt: 95 },
            { id: "aenr_pulse_one", accountId, app: "pulse", joinedAt: 100, leftAt: null },
            { id: "aenr_pulse_two", accountId, app: "pulse", joinedAt: 101, leftAt: null },
            { id: "aenr_zap", accountId, app: "zap", joinedAt: 102, leftAt: null },
          ]),
        );

        expect(yield* leaveApp(accountId, "pulse")).toEqual({ closed: true });
        expect(yield* openRows(accountId)).toEqual(["zap"]);
        expect(yield* leftAtOf("aenr_pulse_closed")).toBe(95);
        expect(left).toHaveBeenLastCalledWith("pulse", "ok", 2);

        // Nothing open is left to close, and the counter adds nothing.
        expect(yield* leaveApp(accountId, "pulse")).toEqual({ closed: false });
        expect(left).toHaveBeenLastCalledWith("pulse", "ok", 0);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("a leave while the account's deletion is pending stays left after a cancel", () =>
    Effect.gen(function* () {
      // The leave lands in the soft delete's own second, the time the cancel
      // reopens rows by.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
      const accountId = yield* seedAccount;
      yield* joinApp(accountId, "pulse");
      yield* joinApp(accountId, "zap");
      yield* requestErasure({
        accountId,
        cancel: null,
        heldHandleDigest: makeHeldHandleDigest(undefined),
      });

      expect(yield* leaveApp(accountId, "pulse")).toEqual({ closed: true });
      expect(yield* cancelErasure(accountId)).toEqual({ cancelled: true });

      expect(yield* openRows(accountId)).toEqual(["zap"]);
    }).pipe(Effect.provide(createTestLayer())),
  );
});
