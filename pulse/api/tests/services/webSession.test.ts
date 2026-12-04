import { it, expect } from "@effect/vitest";
import { pulseWebSessions } from "@pulse/db/schema";
import { Db } from "@pulse/db/service";
import { hashToken } from "@shared/crypto/tokens";
import { eq, sql } from "drizzle-orm";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { beforeEach, describe, vi } from "vitest";

vi.mock("../../src/services/graphBridge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/services/graphBridge")>()),
  getProfileDisplays: vi.fn(),
}));

import { GraphBridgeError, getProfileDisplays } from "../../src/services/graphBridge";
import type { ProfileDisplay } from "../../src/services/graphBridge";
import { webSessionService, type WebIdentity } from "../../src/services/webSession";
import { createTestLayer } from "../helpers/db";

const identity: WebIdentity = {
  osnProfileId: "usr_alice",
  osnSub: "pairwise-sub-for-pulse",
  email: "alice@example.com",
  handle: "alice",
  displayName: "Alice",
  avatarUrl: null,
};

// ---------------------------------------------------------------------------
// create
// ---------------------------------------------------------------------------

it.effect("create returns a token that is stored only as a hash", () =>
  Effect.gen(function* () {
    const { token } = yield* webSessionService.create(identity);
    expect(token.length).toBeGreaterThan(20);

    const { db } = yield* Db;
    const rows = yield* Effect.promise(() => db.select().from(pulseWebSessions));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token).not.toBe(token);
    expect(rows[0]?.token).toBe(yield* hashToken(token));
    expect(rows[0]?.osnProfileId).toBe("usr_alice");
    expect(rows[0]?.osnSub).toBe("pairwise-sub-for-pulse");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("create honours the TTL it is given", () =>
  Effect.gen(function* () {
    const before = Date.now();
    const { expiresAt } = yield* webSessionService.create(identity, 60);
    // Bounded either side rather than exact — the clock moves between the two reads.
    expect(expiresAt.getTime()).toBeGreaterThanOrEqual(before + 60_000);
    expect(expiresAt.getTime()).toBeLessThan(before + 60_000 + 5_000);
  }).pipe(Effect.provide(createTestLayer())),
);

// ---------------------------------------------------------------------------
// validate
// ---------------------------------------------------------------------------

it.effect("validate resolves a live token to its login-time identity snapshot", () =>
  Effect.gen(function* () {
    const { token } = yield* webSessionService.create(identity);
    const session = yield* webSessionService.validate(token);
    expect(session.osnProfileId).toBe("usr_alice");
    expect(session.osnSub).toBe("pairwise-sub-for-pulse");
    expect(session.email).toBe("alice@example.com");
    expect(session.handle).toBe("alice");
    expect(session.displayName).toBe("Alice");
    expect(session.avatarUrl).toBeNull();
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("validate fails `expired` for a lapsed token and leaves the row in place", () =>
  Effect.gen(function* () {
    // Negative TTL puts `expiresAt` in the past without waiting on a clock.
    const { token } = yield* webSessionService.create(identity, -1);
    const err = yield* Effect.flip(webSessionService.validate(token));
    expect(err.reason).toBe("expired");

    // Expiry is reported, never deleted — `sweepExpired` owns removal, so a
    // read path stays a read path.
    const { db } = yield* Db;
    const rows = yield* Effect.promise(() => db.select().from(pulseWebSessions));
    expect(rows).toHaveLength(1);
  }).pipe(Effect.provide(createTestLayer())),
);

// ---------------------------------------------------------------------------
// revoke / revokeAllForProfile
// ---------------------------------------------------------------------------

it.effect("revoke drops only the session it names", () =>
  Effect.gen(function* () {
    const first = yield* webSessionService.create(identity);
    const second = yield* webSessionService.create(identity);

    yield* webSessionService.revoke(first.token);

    const err = yield* Effect.flip(webSessionService.validate(first.token));
    expect(err.reason).toBe("missing");
    const survivor = yield* webSessionService.validate(second.token);
    expect(survivor.osnProfileId).toBe("usr_alice");
  }).pipe(Effect.provide(createTestLayer())),
);

// ---------------------------------------------------------------------------
// sweepExpired
// ---------------------------------------------------------------------------

it.effect("sweepExpired deletes lapsed rows, counts them, and spares live ones", () =>
  Effect.gen(function* () {
    yield* webSessionService.create(identity, -1);
    yield* webSessionService.create(identity, -1);
    const live = yield* webSessionService.create(identity);

    const deleted = yield* webSessionService.sweepExpired();
    expect(deleted).toBe(2);

    const { db } = yield* Db;
    const rows = yield* Effect.promise(() => db.select().from(pulseWebSessions));
    expect(rows).toHaveLength(1);
    expect((yield* webSessionService.validate(live.token)).osnProfileId).toBe("usr_alice");
  }).pipe(Effect.provide(createTestLayer())),
);

it.effect("sweepExpired at an earlier `now` leaves a not-yet-expired row alone", () =>
  Effect.gen(function* () {
    yield* webSessionService.create(identity, 60);
    const deleted = yield* webSessionService.sweepExpired(new Date(Date.now() - 60_000));
    expect(deleted).toBe(0);
  }).pipe(Effect.provide(createTestLayer())),
);

// ---------------------------------------------------------------------------
// refreshProfile
// ---------------------------------------------------------------------------

describe("refreshProfile", () => {
  const lookup = vi.mocked(getProfileDisplays);
  /** A whole second, the column's precision, so a stored checkpoint reads back equal. */
  const T0 = new Date("2026-12-01T10:00:00.000Z");
  const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);
  const renamed: ProfileDisplay = {
    id: "usr_alice",
    handle: "alice2",
    displayName: "Alice Renamed",
    avatarUrl: "https://id.example.test/a.png",
  };
  const answers = (display: ProfileDisplay | null) =>
    lookup.mockReturnValue(Effect.succeed(new Map(display ? [[display.id, display]] : [])));

  beforeEach(() => {
    lookup.mockReset();
  });

  /** A live session whose profile columns were last taken from OSN at `checkedAt`. */
  const sessionCheckedAt = (checkedAt: Date | null) =>
    Effect.gen(function* () {
      const { token } = yield* webSessionService.create(identity);
      const { db } = yield* Db;
      yield* Effect.promise(() => db.update(pulseWebSessions).set({ profileCheckedAt: checkedAt }));
      return yield* webSessionService.validate(token);
    });

  const storedRow = Effect.gen(function* () {
    const { db } = yield* Db;
    const rows = yield* Effect.promise(() => db.select().from(pulseWebSessions));
    return rows[0]!;
  });

  it.effect("create stamps the checkpoint, so a fresh sign-in asks OSN nothing", () =>
    Effect.gen(function* () {
      const before = Date.now();
      const { token } = yield* webSessionService.create(identity);
      const session = yield* webSessionService.validate(token);
      expect(session.profileCheckedAt?.getTime()).toBeGreaterThanOrEqual(
        Math.floor(before / 1000) * 1000,
      );
      const answer = yield* webSessionService.refreshProfile(session);
      expect(answer.displayName).toBe("Alice");
      expect(lookup).not.toHaveBeenCalled();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("serves columns checked 4 min 59 s ago as they are, with no OSN call", () =>
    Effect.gen(function* () {
      answers(renamed);
      const session = yield* sessionCheckedAt(T0);
      const answer = yield* webSessionService.refreshProfile(
        session,
        new Date(T0.getTime() + 299_000),
      );
      expect(answer.displayName).toBe("Alice");
      expect(lookup).not.toHaveBeenCalled();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("takes OSN's name, handle and avatar once the columns are five minutes old", () =>
    Effect.gen(function* () {
      answers(renamed);
      const session = yield* sessionCheckedAt(T0);
      const answer = yield* webSessionService.refreshProfile(session, minutes(5));
      expect(lookup).toHaveBeenCalledWith(["usr_alice"]);
      expect(answer).toMatchObject({
        handle: "alice2",
        displayName: "Alice Renamed",
        avatarUrl: "https://id.example.test/a.png",
      });
      const row = yield* storedRow;
      expect(row).toMatchObject({
        handle: "alice2",
        displayName: "Alice Renamed",
        avatarUrl: "https://id.example.test/a.png",
        profileCheckedAt: minutes(5),
      });
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("refreshes a row from before the checkpoint column, and then asks no more", () =>
    Effect.gen(function* () {
      answers(renamed);
      const { token } = yield* webSessionService.create(identity);
      const { db } = yield* Db;
      yield* Effect.promise(() => db.update(pulseWebSessions).set({ profileCheckedAt: null }));
      const answer = yield* webSessionService.refreshProfile(
        yield* webSessionService.validate(token),
        T0,
      );
      expect(answer.displayName).toBe("Alice Renamed");
      expect((yield* storedRow).profileCheckedAt).toEqual(T0);

      lookup.mockClear();
      yield* webSessionService.refreshProfile(yield* webSessionService.validate(token), T0);
      expect(lookup).not.toHaveBeenCalled();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "a failed try on a row with no checkpoint sets one, so the next read asks no more",
    () =>
      Effect.gen(function* () {
        lookup.mockReturnValue(Effect.fail(new GraphBridgeError({ cause: "down" })));
        const { token } = yield* webSessionService.create(identity);
        const { db } = yield* Db;
        yield* Effect.promise(() => db.update(pulseWebSessions).set({ profileCheckedAt: null }));
        yield* webSessionService.refreshProfile(yield* webSessionService.validate(token), T0);
        expect((yield* storedRow).profileCheckedAt).toEqual(T0);

        lookup.mockClear();
        yield* webSessionService.refreshProfile(yield* webSessionService.validate(token), T0);
        expect(lookup).not.toHaveBeenCalled();
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "still answers OSN's values when the row will not take them, and asks again next time",
    () =>
      Effect.gen(function* () {
        answers(renamed);
        const session = yield* sessionCheckedAt(T0);
        const { db } = yield* Db;
        yield* Effect.sync(() =>
          db.run(
            sql`CREATE TRIGGER refuse_session_update BEFORE UPDATE ON pulse_web_sessions BEGIN SELECT RAISE(ABORT, 'refused'); END`,
          ),
        );
        const answer = yield* webSessionService.refreshProfile(session, minutes(10));
        expect(answer.displayName).toBe("Alice Renamed");
        expect((yield* storedRow).profileCheckedAt).toEqual(T0);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("keeps the stored columns when OSN fails, and waits five minutes to ask again", () =>
    Effect.gen(function* () {
      lookup.mockReturnValue(Effect.fail(new GraphBridgeError({ cause: "down" })));
      const { token } = yield* webSessionService.create(identity);
      const { db } = yield* Db;
      yield* Effect.promise(() => db.update(pulseWebSessions).set({ profileCheckedAt: T0 }));
      const answer = yield* webSessionService.refreshProfile(
        yield* webSessionService.validate(token),
        minutes(10),
      );
      expect(answer.displayName).toBe("Alice");
      const row = yield* storedRow;
      expect(row.displayName).toBe("Alice");
      expect(row.profileCheckedAt).toEqual(minutes(10));

      lookup.mockClear();
      yield* webSessionService.refreshProfile(
        yield* webSessionService.validate(token),
        new Date(minutes(10).getTime() + 299_000),
      );
      expect(lookup).not.toHaveBeenCalled();
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("treats a profile OSN does not know as a lookup that did not answer", () =>
    Effect.gen(function* () {
      answers(null);
      const session = yield* sessionCheckedAt(T0);
      const answer = yield* webSessionService.refreshProfile(session, minutes(10));
      expect(answer.displayName).toBe("Alice");
      const row = yield* storedRow;
      expect(row.displayName).toBe("Alice");
      expect(row.profileCheckedAt).toEqual(minutes(10));
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("waits one second for OSN, then aborts the lookup and keeps the stored columns", () =>
    Effect.gen(function* () {
      let signal: AbortSignal | undefined;
      lookup.mockReturnValue(
        Effect.promise((s) => {
          signal = s;
          return new Promise<never>(() => {});
        }),
      );
      const session = yield* sessionCheckedAt(T0);
      const refreshing = yield* Effect.forkChild(
        webSessionService.refreshProfile(session, minutes(10)),
      );
      yield* TestClock.withLive(Effect.sleep("20 millis"));
      yield* TestClock.adjust("999 millis");
      expect(refreshing.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 millis");
      const answer = yield* TestClock.withLive(
        Fiber.join(refreshing).pipe(Effect.timeout("1 second")),
      );
      expect(answer.displayName).toBe("Alice");
      expect(signal?.aborted).toBe(true);
      expect((yield* storedRow).profileCheckedAt).toEqual(minutes(10));
    }).pipe(Effect.provide(createTestLayer()), Effect.provide(TestClock.layer())),
  );

  it.effect("a failed try writes nothing once another request has moved the checkpoint", () =>
    Effect.gen(function* () {
      lookup.mockReturnValue(Effect.fail(new GraphBridgeError({ cause: "down" })));
      const session = yield* sessionCheckedAt(T0);
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.update(pulseWebSessions).set({ profileCheckedAt: minutes(6) }),
      );
      yield* webSessionService.refreshProfile(session, minutes(7));
      expect((yield* storedRow).profileCheckedAt).toEqual(minutes(6));
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a failed try that read no checkpoint writes nothing once another has set one", () =>
    Effect.gen(function* () {
      lookup.mockReturnValue(Effect.fail(new GraphBridgeError({ cause: "down" })));
      const session = yield* sessionCheckedAt(null);
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.update(pulseWebSessions).set({ profileCheckedAt: minutes(6) }),
      );
      yield* webSessionService.refreshProfile(session, minutes(7));
      expect((yield* storedRow).profileCheckedAt).toEqual(minutes(6));
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("OSN's answer lands even after another request's failed try moved the checkpoint", () =>
    Effect.gen(function* () {
      answers(renamed);
      const session = yield* sessionCheckedAt(T0);
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.update(pulseWebSessions).set({ profileCheckedAt: minutes(6) }),
      );
      yield* webSessionService.refreshProfile(session, minutes(7));
      const row = yield* storedRow;
      expect(row.displayName).toBe("Alice Renamed");
      expect(row.profileCheckedAt).toEqual(minutes(7));
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("never brings back a session signed out while OSN was answering", () =>
    Effect.gen(function* () {
      answers(renamed);
      const { token } = yield* webSessionService.create(identity);
      const { db } = yield* Db;
      yield* Effect.promise(() => db.update(pulseWebSessions).set({ profileCheckedAt: T0 }));
      const session = yield* webSessionService.validate(token);
      yield* webSessionService.revoke(token);
      yield* webSessionService.refreshProfile(session, minutes(10));
      const rows = yield* Effect.promise(() =>
        db.select().from(pulseWebSessions).where(eq(pulseWebSessions.id, session.id)),
      );
      expect(rows).toHaveLength(0);
    }).pipe(Effect.provide(createTestLayer())),
  );
});
