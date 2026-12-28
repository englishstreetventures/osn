import { describe, it, expect } from "bun:test";

import { sessions, families, guests } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { sessionService, SessionInvalid } from "../../src/services/session";
import { TestDbLayer } from "../db/test-layer";
import { effWith, mintSession } from "../test-helpers";

const withDb = effWith(TestDbLayer);

function pickFamilyId(): Effect.Effect<string, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [first] = yield* Effect.promise(() =>
      Promise.resolve(db.select({ id: families.id }).from(families).all()),
    );
    if (!first) throw new Error("seed missing families");
    return first.id;
  });
}

describe("sessionService.create", () => {
  it(
    "produces a base64url token of 256 bits (43 chars, no padding)",
    withDb(
      Effect.gen(function* () {
        const familyId = yield* pickFamilyId();
        const { token, expiresAt } = yield* mintSession(familyId);
        expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(token).toHaveLength(43);
        expect(token.includes("=")).toBe(false);
        const thirtyDays = 30 * 24 * 60 * 60 * 1000;
        expect(expiresAt.epochMilliseconds).toBeGreaterThan(
          Temporal.Now.instant().epochMilliseconds + thirtyDays - 60_000,
        );
        expect(expiresAt.epochMilliseconds).toBeLessThanOrEqual(
          Temporal.Now.instant().epochMilliseconds + thirtyDays,
        );
      }),
    ),
  );

  it(
    "persists the row with the requested ttl",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const familyId = yield* pickFamilyId();
        const before = Temporal.Now.instant().epochMilliseconds;
        const { token, expiresAt } = yield* mintSession(familyId, 60);
        const [row] = yield* Effect.promise(() =>
          Promise.resolve(db.select().from(sessions).where(eq(sessions.familyId, familyId)).all()),
        );
        expect(row).toBeDefined();
        expect(row!.familyId).toBe(familyId);
        expect(row!.token).not.toBe(token);
        expect(row!.token).toMatch(/^[0-9a-f]{64}$/);
        expect(expiresAt.epochMilliseconds).toBeGreaterThanOrEqual(before + 60_000);
        expect(expiresAt.epochMilliseconds).toBeLessThanOrEqual(before + 61_000);
      }),
    ),
  );

  it(
    "stores the SHA-256 hash of the token rather than the raw token",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const familyId = yield* pickFamilyId();
        const { token } = yield* mintSession(familyId);
        const [rawHit] = yield* Effect.promise(() =>
          Promise.resolve(db.select().from(sessions).where(eq(sessions.token, token)).all()),
        );
        expect(rawHit).toBeUndefined();
        const expectedHash = Array.from(
          new Uint8Array(
            yield* Effect.promise(() =>
              crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
            ),
          ),
        )
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        const [hashHit] = yield* Effect.promise(() =>
          Promise.resolve(db.select().from(sessions).where(eq(sessions.token, expectedHash)).all()),
        );
        expect(hashHit).toBeDefined();
        expect(hashHit!.token).toMatch(/^[0-9a-f]{64}$/);
      }),
    ),
  );

  it(
    "creates distinct tokens on successive calls",
    withDb(
      Effect.gen(function* () {
        const familyId = yield* pickFamilyId();
        const a = yield* mintSession(familyId);
        const b = yield* mintSession(familyId);
        expect(a.token).not.toBe(b.token);
      }),
    ),
  );
});

describe("sessionService.validate", () => {
  it(
    "fails with reason=missing for an unknown token",
    withDb(
      Effect.gen(function* () {
        const error = yield* Effect.flip(sessionService.validate("not-a-real-token"));
        expect(error).toBeInstanceOf(SessionInvalid);
        expect(error.reason).toBe("missing");
      }),
    ),
  );

  it(
    "fails with reason=missing for an empty string",
    withDb(
      Effect.gen(function* () {
        const error = yield* Effect.flip(sessionService.validate(""));
        expect(error.reason).toBe("missing");
      }),
    ),
  );

  it(
    "fails with reason=expired when expiresAt has passed",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const familyId = yield* pickFamilyId();
        const expiredToken = "expired-token-fixture";
        const expiredHash = Array.from(
          new Uint8Array(
            yield* Effect.promise(() =>
              crypto.subtle.digest("SHA-256", new TextEncoder().encode(expiredToken)),
            ),
          ),
        )
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        db.insert(sessions)
          .values({
            id: crypto.randomUUID(),
            familyId,
            token: expiredHash,
            expiresAt: Temporal.Instant.fromEpochMilliseconds(
              Temporal.Now.instant().epochMilliseconds - 1000,
            ),
            createdAt: Temporal.Instant.fromEpochMilliseconds(
              Temporal.Now.instant().epochMilliseconds - 60_000,
            ),
          })
          .run();
        const error = yield* Effect.flip(sessionService.validate(expiredToken));
        expect(error.reason).toBe("expired");
      }),
    ),
  );
});

describe("sessionService.revoke", () => {
  it(
    "removes the row so subsequent validate returns missing",
    withDb(
      Effect.gen(function* () {
        const familyId = yield* pickFamilyId();
        const { token } = yield* mintSession(familyId);
        yield* sessionService.revoke(token);
        const error = yield* Effect.flip(sessionService.validate(token));
        expect(error.reason).toBe("missing");
      }),
    ),
  );

  it(
    "is a no-op for an unknown token",
    withDb(
      Effect.gen(function* () {
        const familyId = yield* pickFamilyId();
        yield* mintSession(familyId);
        yield* sessionService.revoke("does-not-exist");
        const db = yield* DbService;
        expect(db.select().from(sessions).all()).toHaveLength(1);
      }),
    ),
  );
});

describe("sessionService.revokeAllForFamily", () => {
  it(
    "drops every session for that family but leaves others alone",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const allFamilies = yield* Effect.promise(() =>
          Promise.resolve(db.select({ id: families.id }).from(families).all()),
        );
        const target = allFamilies[0]!.id;
        const other = allFamilies[1]!.id;
        const a = yield* mintSession(target);
        const b = yield* mintSession(target);
        const keep = yield* mintSession(other);

        yield* sessionService.revokeAllForFamily(target);

        const errA = yield* Effect.flip(sessionService.validate(a.token));
        const errB = yield* Effect.flip(sessionService.validate(b.token));
        expect(errA.reason).toBe("missing");
        expect(errB.reason).toBe("missing");

        const stillThere = yield* sessionService.validate(keep.token);
        expect(stillThere.familyId).toBe(other);
      }),
    ),
  );
});

describe("sessionService.sweepExpired", () => {
  function insertSession(
    familyId: string,
    expiresAt: Temporal.Instant,
  ): Effect.Effect<void, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const hash = Array.from(
        new Uint8Array(
          yield* Effect.promise(() =>
            crypto.subtle.digest("SHA-256", new TextEncoder().encode(crypto.randomUUID())),
          ),
        ),
      )
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      db.insert(sessions)
        .values({
          id: crypto.randomUUID(),
          familyId,
          token: hash,
          expiresAt,
          createdAt: expiresAt.subtract({ minutes: 1 }),
        })
        .run();
    });
  }

  function countSessions(): Effect.Effect<number, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const rows = yield* Effect.promise(() => Promise.resolve(db.select().from(sessions).all()));
      return rows.length;
    });
  }

  it(
    "deletes expired rows and keeps live ones, returning the deleted count",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const familyRows = yield* Effect.promise(() =>
          Promise.resolve(db.select({ id: families.id }).from(families).all()),
        );
        const familyId = familyRows[0]!.id;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");

        yield* insertSession(familyId, now.subtract({ hours: 30 * 24 }));
        yield* insertSession(familyId, now.subtract({ milliseconds: 1 }));
        yield* insertSession(familyId, now.add({ minutes: 1 }));

        const deleted = yield* sessionService.sweepExpired(now);
        expect(deleted).toBe(2);

        const remaining = yield* countSessions();
        expect(remaining).toBe(1);
      }),
    ),
  );

  it(
    "treats a row expiring exactly at now as expired (boundary <=)",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const familyRows = yield* Effect.promise(() =>
          Promise.resolve(db.select({ id: families.id }).from(families).all()),
        );
        const familyId = familyRows[0]!.id;
        const now = Temporal.Instant.from("2026-06-17T04:00:00.000Z");

        yield* insertSession(familyId, now);

        const deleted = yield* sessionService.sweepExpired(now);
        expect(deleted).toBe(1);
        expect(yield* countSessions()).toBe(0);
      }),
    ),
  );
});

describe("sessionService member", () => {
  function guestOf(familyId: string): Effect.Effect<string, never, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* Effect.promise(() =>
        Promise.resolve(
          db.select({ id: guests.id }).from(guests).where(eq(guests.familyId, familyId)).all(),
        ),
      );
      if (!row) throw new Error("seed family has no guest");
      return row.id;
    });
  }

  it(
    "a rotation of a session already ended mints none and fails as a missing session",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const familyId = yield* pickFamilyId();
        const { token } = yield* mintSession(familyId);
        yield* sessionService.revoke(token);
        const before = yield* Effect.promise(() =>
          Promise.resolve(db.select().from(sessions).where(eq(sessions.familyId, familyId)).all()),
        );
        const error = yield* Effect.flip(sessionService.rotate(familyId, token));
        expect(error).toBeInstanceOf(SessionInvalid);
        expect(error).toMatchObject({ _tag: "SessionInvalid", reason: "missing" });
        const after = yield* Effect.promise(() =>
          Promise.resolve(db.select().from(sessions).where(eq(sessions.familyId, familyId)).all()),
        );
        expect(after).toEqual(before);
      }),
    ),
  );

  it(
    "carries the chosen member through a rotation",
    withDb(
      Effect.gen(function* () {
        const familyId = yield* pickFamilyId();
        const member = yield* guestOf(familyId);
        const { token } = yield* mintSession(familyId);
        yield* sessionService.setMember(token, familyId, member);
        const rotated = yield* sessionService.rotate(familyId, token);
        expect((yield* sessionService.validate(rotated.token)).memberGuestId).toBe(member);
      }),
    ),
  );

  it(
    "keeps a cleared member cleared through a rotation",
    withDb(
      Effect.gen(function* () {
        const familyId = yield* pickFamilyId();
        const member = yield* guestOf(familyId);
        const { token } = yield* mintSession(familyId, 60, member);
        yield* sessionService.setMember(token, familyId, null);
        const rotated = yield* sessionService.rotate(familyId, token);
        expect((yield* sessionService.validate(rotated.token)).memberGuestId).toBeNull();
      }),
    ),
  );

  it(
    "never writes the member of a session from another household",
    withDb(
      Effect.gen(function* () {
        const familyId = yield* pickFamilyId();
        const member = yield* guestOf(familyId);
        const { token } = yield* mintSession(familyId);
        yield* sessionService.setMember(token, "some-other-family", member);
        expect((yield* sessionService.validate(token)).memberGuestId).toBeNull();
      }),
    ),
  );

  it(
    "never names a guest who has left the session's household, and still clears",
    withDb(
      Effect.gen(function* () {
        const db = yield* DbService;
        const people = yield* Effect.promise(() =>
          Promise.resolve(
            db.select({ id: guests.id, familyId: guests.familyId }).from(guests).all(),
          ),
        );
        const stays = people.find((g) =>
          people.some((mate) => mate.id !== g.id && mate.familyId === g.familyId),
        );
        const home = stays!.familyId;
        const leaves = people.find((g) => g.familyId === home && g.id !== stays!.id);
        const elsewhere = people.find((g) => g.familyId !== home)!.familyId;
        const plusOne = "g_plus_one";
        const at = Temporal.Now.instant();
        db.insert(guests)
          .values({
            id: plusOne,
            familyId: home,
            firstName: "Sam",
            plusOneOfGuestId: stays!.id,
            createdAt: at,
            updatedAt: at,
          })
          .run();
        const { token } = yield* mintSession(home, 60, stays!.id);
        db.update(guests).set({ familyId: elsewhere }).where(eq(guests.id, leaves!.id)).run();
        for (const member of [leaves!.id, plusOne, "g_nobody"]) {
          yield* sessionService.setMember(token, home, member);
          expect((yield* sessionService.validate(token)).memberGuestId).toBe(stays!.id);
        }
        yield* sessionService.setMember(token, home, null);
        expect((yield* sessionService.validate(token)).memberGuestId).toBeNull();
      }),
    ),
  );
});
