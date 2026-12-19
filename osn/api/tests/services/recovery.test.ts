import { it, expect, describe } from "@effect/vitest";
import { recoveryCodes } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { hashRecoveryCode } from "@shared/crypto";
import { Temporal } from "@shared/temporal";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { beforeAll } from "vitest";

import { createDurableCoordination } from "../../src/lib/coordination/durable";
import type { RecoveryLockoutStore } from "../../src/lib/recovery-lockout-store";
import { createAuthService } from "../../src/services/auth";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { settle } from "../helpers/background";
import { createFakeNamespace } from "../helpers/coordination-namespace";
import { createTestLayer } from "../helpers/db";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
});

const registered = (email: string, handle: string) =>
  Effect.gen(function* () {
    const profile = yield* auth.registerProfile(email, handle);
    return profile;
  });

describe("generateRecoveryCodesForAccount", () => {
  it.effect("returns a fresh 10-code batch, format xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xxxx-xxxx", () =>
    Effect.gen(function* () {
      const profile = yield* registered("alice@example.com", "alice");
      const { recoveryCodes: codes } = yield* auth.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      expect(codes).toHaveLength(10);
      for (const c of codes) {
        expect(c).toMatch(/^[0-9a-f]{4}(-[0-9a-f]{4}){7}$/);
      }
      const active = yield* auth.countActiveRecoveryCodes(profile.accountId);
      expect(active.active).toBe(10);
      expect(active.total).toBe(10);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("regenerating replaces the previous set entirely", () =>
    Effect.gen(function* () {
      const profile = yield* registered("bob@example.com", "bob");
      const first = yield* auth.generateRecoveryCodesForAccount(profile.accountId);
      const second = yield* auth.generateRecoveryCodesForAccount(profile.accountId);

      const counts = yield* auth.countActiveRecoveryCodes(profile.accountId);
      expect(counts.total).toBe(10);

      const result = yield* Effect.flip(
        auth.consumeRecoveryCode("bob@example.com", first.recoveryCodes[0]!),
      );
      expect(result._tag).toBe("AuthError");

      yield* auth.consumeRecoveryCode("bob@example.com", second.recoveryCodes[0]!);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("countActiveRecoveryCodes", () => {
  it.effect("returns {active: 9, total: 10} after one code is consumed", () =>
    Effect.gen(function* () {
      const profile = yield* registered("count-a@example.com", "counta");
      const { recoveryCodes: codes } = yield* auth.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      yield* auth.consumeRecoveryCode("count-a@example.com", codes[0]!);
      const counts = yield* auth.countActiveRecoveryCodes(profile.accountId);
      expect(counts.active).toBe(9);
      expect(counts.total).toBe(10);
      expect(counts.generatedAt).toBeTypeOf("number");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "returns {active: 0, total: 0} for a fresh account with no codes (SUM-over-zero-rows NULL coalesce)",
    () =>
      Effect.gen(function* () {
        const profile = yield* registered("count-none@example.com", "countnone");
        const counts = yield* auth.countActiveRecoveryCodes(profile.accountId);
        expect(counts).toEqual({ active: 0, total: 0, generatedAt: null });
      }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("consumeRecoveryCode", () => {
  it.effect("succeeds on first use and returns the right profile", () =>
    Effect.gen(function* () {
      const profile = yield* registered("carol@example.com", "carol");
      const { recoveryCodes: codes } = yield* auth.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      const { profile: consumed } = yield* auth.consumeRecoveryCode("carol@example.com", codes[0]!);
      expect(consumed.id).toBe(profile.id);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("reusing the same code fails (single-use)", () =>
    Effect.gen(function* () {
      const profile = yield* registered("dan@example.com", "dan");
      const { recoveryCodes: codes } = yield* auth.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      yield* auth.consumeRecoveryCode("dan@example.com", codes[0]!);
      const err = yield* Effect.flip(auth.consumeRecoveryCode("dan@example.com", codes[0]!));
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("accepts identifier as handle", () =>
    Effect.gen(function* () {
      const profile = yield* registered("eve@example.com", "eve");
      const { recoveryCodes: codes } = yield* auth.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      const { profile: consumed } = yield* auth.consumeRecoveryCode("eve", codes[0]!);
      expect(consumed.id).toBe(profile.id);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("unknown identifier fails with generic AuthError", () =>
    Effect.gen(function* () {
      const err = yield* Effect.flip(
        auth.consumeRecoveryCode("nobody@example.com", "abcd-1234-5678-ef00"),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toBe("Invalid request");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("unknown identifier and wrong-code return the same generic error", () =>
    Effect.gen(function* () {
      const profile = yield* registered("same-error@example.com", "sameerr");
      yield* auth.generateRecoveryCodesForAccount(profile.accountId);

      const unknown = yield* Effect.flip(
        auth.consumeRecoveryCode("nobody@example.com", "abcd-1234-5678-ef00"),
      );
      const wrong = yield* Effect.flip(
        auth.consumeRecoveryCode("same-error@example.com", "abcd-1234-5678-ef00"),
      );

      expect(unknown._tag).toBe("AuthError");
      expect(wrong._tag).toBe("AuthError");
      expect(unknown.message).toBe(wrong.message);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("wrong code for a known account fails with the same message", () =>
    Effect.gen(function* () {
      const profile = yield* registered("frank@example.com", "frank");
      yield* auth.generateRecoveryCodesForAccount(profile.accountId);
      const err = yield* Effect.flip(
        auth.consumeRecoveryCode("frank@example.com", "dead-beef-cafe-0000"),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toBe("Invalid request");
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("revokes all existing sessions on successful consume", () =>
    Effect.gen(function* () {
      const profile = yield* registered("gus@example.com", "gus");
      const { recoveryCodes: codes } = yield* auth.generateRecoveryCodesForAccount(
        profile.accountId,
      );

      const first = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );
      const second = yield* auth.issueTokens(
        profile.id,
        profile.accountId,
        profile.email,
        profile.handle,
        profile.displayName,
      );

      yield* auth.consumeRecoveryCode("gus@example.com", codes[0]!);

      const e1 = yield* Effect.flip(auth.verifyRefreshToken(first.refreshToken));
      const e2 = yield* Effect.flip(auth.verifyRefreshToken(second.refreshToken));
      expect(e1._tag).toBe("AuthError");
      expect(e2._tag).toBe("AuthError");
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("completeRecoveryLogin", () => {
  it.effect("returns a fresh session + PublicProfile", () =>
    Effect.gen(function* () {
      const profile = yield* registered("hank@example.com", "hank");
      const { recoveryCodes: codes } = yield* auth.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      const result = yield* auth.completeRecoveryLogin("hank@example.com", codes[0]!);
      expect(result.profile.id).toBe(profile.id);
      expect(result.session.accessToken).toMatch(/^eyJ/);
      expect(result.session.refreshToken).toMatch(/^ses_/);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("recovery-code lockout", () => {
  const freshAuth = () => createAuthService(config);

  it.effect("5 fails then a correct code is still rejected (locked)", () =>
    Effect.gen(function* () {
      const svc = freshAuth();
      const profile = yield* svc.registerProfile("lock-a@example.com", "locka");
      const { recoveryCodes: codes } = yield* svc.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      for (let i = 0; i < 5; i++) {
        const err = yield* Effect.flip(
          svc.consumeRecoveryCode("lock-a@example.com", "dead-beef-cafe-0000"),
        );
        expect(err._tag).toBe("AuthError");
      }
      const lockedErr = yield* Effect.flip(
        svc.consumeRecoveryCode("lock-a@example.com", codes[0]!),
      );
      expect(lockedErr._tag).toBe("AuthError");
      expect(lockedErr.message).toBe("Invalid request");

      const { db } = yield* Db;
      const rows = yield* Effect.promise(() =>
        db
          .select({ usedAt: recoveryCodes.usedAt })
          .from(recoveryCodes)
          .where(eq(recoveryCodes.accountId, profile.accountId)),
      );
      expect(rows).toHaveLength(10);
      for (const row of rows) {
        expect(row.usedAt).toBeNull();
      }
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("a successful consume resets the counter", () =>
    Effect.gen(function* () {
      const svc = freshAuth();
      const profile = yield* svc.registerProfile("lock-reset@example.com", "lockreset");
      const { recoveryCodes: codes } = yield* svc.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      for (let i = 0; i < 4; i++) {
        yield* Effect.flip(
          svc.consumeRecoveryCode("lock-reset@example.com", "dead-beef-cafe-0000"),
        );
      }
      yield* settle(svc.consumeRecoveryCode("lock-reset@example.com", codes[0]!));
      for (let i = 0; i < 4; i++) {
        yield* Effect.flip(
          svc.consumeRecoveryCode("lock-reset@example.com", "dead-beef-cafe-0000"),
        );
      }
      const { profile: consumed } = yield* svc.consumeRecoveryCode(
        "lock-reset@example.com",
        codes[1]!,
      );
      expect(consumed.id).toBe(profile.id);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("lockout is isolated per account", () =>
    Effect.gen(function* () {
      const svc = freshAuth();
      const victim = yield* svc.registerProfile("lock-victim@example.com", "lockvictim");
      const other = yield* svc.registerProfile("lock-other@example.com", "lockother");
      const { recoveryCodes: otherCodes } = yield* svc.generateRecoveryCodesForAccount(
        other.accountId,
      );
      yield* svc.generateRecoveryCodesForAccount(victim.accountId);
      for (let i = 0; i < 5; i++) {
        yield* Effect.flip(
          svc.consumeRecoveryCode("lock-victim@example.com", "dead-beef-cafe-0000"),
        );
      }
      const { profile: consumed } = yield* svc.consumeRecoveryCode(
        "lock-other@example.com",
        otherCodes[0]!,
      );
      expect(consumed.id).toBe(other.id);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("unknown-identifier fails never lock a real account", () =>
    Effect.gen(function* () {
      const svc = freshAuth();
      const profile = yield* svc.registerProfile("lock-unknown@example.com", "lockunknown");
      const { recoveryCodes: codes } = yield* svc.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      for (let i = 0; i < 10; i++) {
        yield* Effect.flip(svc.consumeRecoveryCode("ghost@example.com", "dead-beef-cafe-0000"));
      }
      const { profile: consumed } = yield* svc.consumeRecoveryCode(
        "lock-unknown@example.com",
        codes[0]!,
      );
      expect(consumed.id).toBe(profile.id);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("writes a recovery_code_lockout security-event row on lockout", () =>
    Effect.gen(function* () {
      const svc = freshAuth();
      const profile = yield* svc.registerProfile("lock-sev@example.com", "locksev");
      yield* svc.generateRecoveryCodesForAccount(profile.accountId);
      for (let i = 0; i < 5; i++) {
        yield* Effect.flip(
          settle(svc.consumeRecoveryCode("lock-sev@example.com", "dead-beef-cafe-0000")),
        );
      }
      const { events } = yield* svc.listUnacknowledgedSecurityEvents(profile.accountId);
      expect(events.some((e) => e.kind === "recovery_code_lockout")).toBe(true);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("recovery-code lockout store unavailable", () => {
  const unreachable: RecoveryLockoutStore = {
    backend: "memory",
    status: () => Promise.resolve({ status: "unknown" as const }),
    recordFailure: () => Promise.resolve("unknown"),
    reset: () => Promise.resolve(),
  };

  it.effect("refuses a CORRECT code with the generic error and consumes nothing", () =>
    Effect.gen(function* () {
      const svc = createAuthService({ ...config, recoveryLockoutStore: unreachable });
      const profile = yield* svc.registerProfile("lock-down@example.com", "lockdown");
      const { recoveryCodes: codes } = yield* svc.generateRecoveryCodesForAccount(
        profile.accountId,
      );

      const err = yield* Effect.flip(
        settle(svc.consumeRecoveryCode("lock-down@example.com", codes[0]!)),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toBe("Invalid request");

      const { db } = yield* Db;
      const rows = yield* Effect.promise(() =>
        db
          .select({ usedAt: recoveryCodes.usedAt })
          .from(recoveryCodes)
          .where(eq(recoveryCodes.accountId, profile.accountId)),
      );
      expect(rows.every((row) => row.usedAt === null)).toBe(true);
      const { events } = yield* svc.listUnacknowledgedSecurityEvents(profile.accountId);
      expect(events.some((e) => e.kind === "recovery_code_lockout")).toBe(false);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("refuses through the Durable Object counter when every object call fails", () =>
    Effect.gen(function* () {
      const fake = createFakeNamespace();
      fake.failWhen(() => true);
      const svc = createAuthService({
        ...config,
        recoveryLockoutStore: createDurableCoordination(fake.ns, () => {}).recoveryLockoutStore,
      });
      const profile = yield* svc.registerProfile("lock-do@example.com", "lockdo");
      const { recoveryCodes: codes } = yield* svc.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      const err = yield* Effect.flip(svc.consumeRecoveryCode("lock-do@example.com", codes[0]!));
      expect(err.message).toBe("Invalid request");
      expect(fake.calls.map((call) => `${call.store}.${call.op}`)).toEqual([
        "recovery_lockout.count",
        "recovery_lockout.increment",
      ]);
    }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("writes no lockout event when a failure cannot be recorded", () =>
    Effect.gen(function* () {
      const svc = createAuthService({
        ...config,
        recoveryLockoutStore: {
          ...unreachable,
          status: () => Promise.resolve({ status: "open" as const, failures: 0 }),
        },
      });
      const profile = yield* svc.registerProfile("lock-nowrite@example.com", "locknowrite");
      yield* svc.generateRecoveryCodesForAccount(profile.accountId);
      for (let i = 0; i < 6; i++) {
        const err = yield* Effect.flip(
          settle(svc.consumeRecoveryCode("lock-nowrite@example.com", "dead-beef-cafe-0000")),
        );
        expect(err.message).toBe("Invalid request");
      }
      const { events } = yield* svc.listUnacknowledgedSecurityEvents(profile.accountId);
      expect(events.some((e) => e.kind === "recovery_code_lockout")).toBe(false);
    }).pipe(Effect.provide(createTestLayer())),
  );
});

describe("peppered recovery code hashing and legacy read compatibility", () => {
  const PEPPER = "p".repeat(32);
  const PREVIOUS_PEPPER = "q".repeat(32);

  it.effect(
    "stores HMAC-peppered hashes when sessionIpPepper is configured and consumes them",
    () =>
      Effect.gen(function* () {
        const svc = createAuthService({ ...config, sessionIpPepper: PEPPER });
        const profile = yield* svc.registerProfile("peppered@example.com", "peppered");
        const { recoveryCodes: codes } = yield* svc.generateRecoveryCodesForAccount(
          profile.accountId,
        );

        const { db } = yield* Db;
        const rows = yield* Effect.promise(() =>
          db
            .select({ codeHash: recoveryCodes.codeHash })
            .from(recoveryCodes)
            .where(eq(recoveryCodes.accountId, profile.accountId)),
        );
        const storedHashes = new Set(rows.map((r) => r.codeHash));
        expect(storedHashes.has(hashRecoveryCode(codes[0]!, PEPPER))).toBe(true);
        expect(storedHashes.has(hashRecoveryCode(codes[0]!))).toBe(false);

        const { profile: consumed } = yield* svc.consumeRecoveryCode(
          "peppered@example.com",
          codes[0]!,
        );
        expect(consumed.id).toBe(profile.id);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "consumes legacy unsalted SHA-256 rows (64-bit and 128-bit) once and rejects replay",
    () =>
      Effect.gen(function* () {
        const svc = createAuthService({ ...config, sessionIpPepper: PEPPER });
        const profile = yield* svc.registerProfile("legacy-rc@example.com", "legacyrc");
        const legacy64 = "abcd-1234-5678-ef00";
        const legacy128 = "0123-4567-89ab-cdef-fedc-ba98-7654-3210";
        const nowSec = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db.insert(recoveryCodes).values([
            {
              id: "rec_legacy640001",
              accountId: profile.accountId,
              codeHash: hashRecoveryCode(legacy64),
              usedAt: null,
              createdAt: nowSec,
            },
            {
              id: "rec_legacy128001",
              accountId: profile.accountId,
              codeHash: hashRecoveryCode(legacy128),
              usedAt: null,
              createdAt: nowSec,
            },
          ]),
        );

        const r1 = yield* svc.consumeRecoveryCode("legacy-rc@example.com", legacy64);
        expect(r1.profile.id).toBe(profile.id);

        const replay = yield* Effect.flip(
          svc.consumeRecoveryCode("legacy-rc@example.com", legacy64),
        );
        expect(replay._tag).toBe("AuthError");
        expect(replay.message).toBe("Invalid request");

        const r2 = yield* svc.consumeRecoveryCode("legacy-rc@example.com", legacy128);
        expect(r2.profile.id).toBe(profile.id);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect(
    "accepts codes hashed under sessionIpPepperPrevious during rotation and rejects unknown peppers",
    () =>
      Effect.gen(function* () {
        const before = createAuthService({ ...config, sessionIpPepper: PREVIOUS_PEPPER });
        const profile = yield* before.registerProfile("rot-rc@example.com", "rotrc");
        const { recoveryCodes: codes } = yield* before.generateRecoveryCodesForAccount(
          profile.accountId,
        );

        const withoutPrevious = createAuthService({ ...config, sessionIpPepper: PEPPER });
        const rejected = yield* Effect.flip(
          withoutPrevious.consumeRecoveryCode("rot-rc@example.com", codes[0]!),
        );
        expect(rejected._tag).toBe("AuthError");

        const withPrevious = createAuthService({
          ...config,
          sessionIpPepper: PEPPER,
          sessionIpPepperPrevious: PREVIOUS_PEPPER,
        });
        const { profile: consumed } = yield* withPrevious.consumeRecoveryCode(
          "rot-rc@example.com",
          codes[0]!,
        );
        expect(consumed.id).toBe(profile.id);
      }).pipe(Effect.provide(createTestLayer())),
  );

  it.effect("treats empty string sessionIpPepper as unset without throwing", () =>
    Effect.gen(function* () {
      const svc = createAuthService({ ...config, sessionIpPepper: "" });
      const profile = yield* svc.registerProfile("empty-pep@example.com", "emptypep");
      const { recoveryCodes: codes } = yield* svc.generateRecoveryCodesForAccount(
        profile.accountId,
      );
      const { profile: consumed } = yield* svc.consumeRecoveryCode(
        "empty-pep@example.com",
        codes[0]!,
      );
      expect(consumed.id).toBe(profile.id);
    }).pipe(Effect.provide(createTestLayer())),
  );
});
