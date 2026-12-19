import { it, expect, describe } from "@effect/vitest";
import { sessions } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import { makeLogEmailLive } from "@shared/email";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { beforeAll, vi } from "vitest";

import { now, toEpochSeconds } from "../../src/lib/clock";
import { createDurableJtiStore } from "../../src/lib/coordination/durable";
import * as metrics from "../../src/metrics";
import { createAuthService } from "../../src/services/auth";
import { createInMemoryJtiStore } from "../../src/services/auth/stores";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createFakeNamespace } from "../helpers/coordination-namespace";
import {
  createCapturingTestLayer,
  createTestLayer,
  createTestLayerWithSqlite,
} from "../helpers/db";
import { stepUpThroughService } from "../helpers/step-up-link";
import { mintingSession, mintStepUpToken } from "../helpers/step-up-session";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
let auth: ReturnType<typeof createAuthService>;

beforeAll(async () => {
  config = await makeTestAuthConfig();
  auth = createAuthService(config);
});

function makeEmailCapture() {
  const email = makeLogEmailLive();
  return {
    layer: Layer.merge(createTestLayer(), email.layer),
    recorded: () => email.recorded(),
  };
}

const registered = (email: string, handle: string) =>
  Effect.gen(function* () {
    const profile = yield* auth.registerProfile(email, handle);
    return profile;
  });

const refusedWith = <A, E, R>(verify: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    const verified = vi.spyOn(metrics, "metricStepUpVerified");
    return Effect.flip(verify).pipe(
      Effect.map((error) => ({
        error,
        outcomes: verified.mock.calls.map(([result]) => result),
      })),
      Effect.ensuring(Effect.sync(() => verified.mockRestore())),
    );
  });

describe("step-up by emailed link", () => {
  it.effect("begin + complete mints a token that /recovery/generate accepts", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const profile = yield* registered("su-otp@example.com", "suotp");
      const stepUpToken = yield* stepUpThroughService(
        auth,
        profile.accountId,
        "recovery_generate",
        cap.recorded,
      );
      expect(stepUpToken).toMatch(/^eyJ/);

      yield* auth.verifyStepUpForRecoveryGenerate(profile.accountId, stepUpToken);
    }).pipe(Effect.provide(cap.layer));
  });

  it.effect("wrong account rejects a token issued for another", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const alice = yield* registered("su-cross-a@example.com", "sucrossa");
      const bob = yield* registered("su-cross-b@example.com", "sucrossb");

      const stepUpToken = yield* stepUpThroughService(
        auth,
        alice.accountId,
        "recovery_generate",
        cap.recorded,
      );

      const { error: err, outcomes } = yield* refusedWith(
        auth.verifyStepUpForRecoveryGenerate(bob.accountId, stepUpToken),
      );
      expect(err._tag).toBe("AuthError");
      expect(outcomes).toEqual(["wrong_subject"]);
    }).pipe(Effect.provide(cap.layer));
  });

  it.effect("jti replay is rejected", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const profile = yield* registered("su-replay@example.com", "sureplay");
      const stepUpToken = yield* stepUpThroughService(
        auth,
        profile.accountId,
        "recovery_generate",
        cap.recorded,
      );

      const { error: err, outcomes } = yield* refusedWith(
        Effect.gen(function* () {
          yield* auth.verifyStepUpForRecoveryGenerate(profile.accountId, stepUpToken);
          return yield* auth.verifyStepUpForRecoveryGenerate(profile.accountId, stepUpToken);
        }),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toBe("Step-up token already used");
      expect(outcomes).toEqual(["ok", "jti_replay"]);
    }).pipe(Effect.provide(cap.layer));
  });

  it.effect(
    "a token guard that cannot answer refuses the token, and is not counted as a replay",
    () => {
      const cap = makeEmailCapture();
      const fake = createFakeNamespace();
      fake.failWhen((call) => call.store === "step_up_jti");
      const guarded = createAuthService({
        ...config,
        stepUpJtiStore: createDurableJtiStore(fake.ns, () => {}),
      });
      const verified = vi.spyOn(metrics, "metricStepUpVerified");
      return Effect.gen(function* () {
        const profile = yield* guarded.registerProfile("su-jti-down@example.com", "sujtidown");
        const stepUpToken = yield* stepUpThroughService(
          guarded,
          profile.accountId,
          "recovery_generate",
          cap.recorded,
        );

        const err = yield* Effect.flip(
          guarded.verifyStepUpForRecoveryGenerate(profile.accountId, stepUpToken),
        );
        expect(err._tag).toBe("AuthError");
        expect(err.message).toBe("Step-up token could not be verified");
        expect(verified.mock.calls.map(([result]) => result)).not.toContain("jti_replay");
        expect(fake.calls).toEqual([{ store: "step_up_jti", op: "claim" }]);
      }).pipe(
        Effect.provide(cap.layer),
        Effect.ensuring(Effect.sync(() => verified.mockRestore())),
      );
    },
  );

  it.effect("amr-not-allowed is enforced by the verifier", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const profile = yield* registered("su-amr@example.com", "suamr");
      const strictAuth = createAuthService({
        ...config,
        recoveryGenerateAllowedAmr: ["webauthn"],
      });
      const stepUpToken = yield* stepUpThroughService(
        strictAuth,
        profile.accountId,
        "recovery_generate",
        cap.recorded,
      );
      const { error: err, outcomes } = yield* refusedWith(
        strictAuth.verifyStepUpForRecoveryGenerate(profile.accountId, stepUpToken),
      );
      expect(err._tag).toBe("AuthError");
      expect(err.message).toBe("Step-up factor not permitted");
      expect(outcomes).toEqual(["amr_not_allowed"]);
    }).pipe(Effect.provide(cap.layer));
  });

  it.effect("expired token is rejected (beyond clockTolerance)", () => {
    const verified = vi.spyOn(metrics, "metricStepUpVerified");
    return Effect.gen(function* () {
      const profile = yield* registered("su-expiry@example.com", "suexpiry");
      const { familyId } = yield* mintingSession(profile.accountId);
      const { SignJWT } = yield* Effect.tryPromise(() => import("jose"));
      const nowSec = toEpochSeconds(now());
      const expired = yield* Effect.tryPromise(() =>
        new SignJWT({
          sub: profile.accountId,
          aud: "osn-step-up",
          amr: ["otp"],
          jti: crypto.randomUUID(),
          purpose: "recovery_generate",
          osn_fam: familyId,
        })
          .setProtectedHeader({ alg: "ES256", kid: config.jwtKid })
          .setIssuer(config.issuerUrl)
          .setIssuedAt(nowSec - 120)
          .setExpirationTime(nowSec - 120)
          .sign(config.jwtPrivateKey),
      );
      const err = yield* Effect.flip(
        auth.verifyStepUpForRecoveryGenerate(profile.accountId, expired),
      );
      expect(err.message).toBe("Invalid step-up token");
      expect(verified.mock.calls.map(([result]) => result)).toEqual(["invalid"]);
    }).pipe(
      Effect.provide(createTestLayer()),
      Effect.ensuring(Effect.sync(() => verified.mockRestore())),
    );
  });
});

describe("a used step-up token stays used for as long as it verifies", () => {
  const guards = [
    ["the in-memory guard", () => ({})],
    [
      "the coordination store's guard",
      () => ({ stepUpJtiStore: createDurableJtiStore(createFakeNamespace().ns, () => {}) }),
    ],
  ] as const;

  for (const [name, guard] of guards) {
    it.effect(`${name}: presented again just inside the tolerance past exp, it is refused`, () => {
      const svc = createAuthService({ ...config, ...guard() });
      return Effect.gen(function* () {
        vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
        const profile = yield* svc.registerProfile(
          `su-late-${name.length}@example.com`,
          `sulate${name.length}`,
        );
        const token = yield* mintStepUpToken(
          svc,
          profile.accountId,
          "passkey",
          "recovery_generate",
        );
        yield* svc.verifyStepUpForRecoveryGenerate(profile.accountId, token);

        const { exp } = JSON.parse(
          Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"),
        ) as { exp: number };
        vi.setSystemTime((exp + 29) * 1000);
        const again = yield* Effect.result(
          svc.verifyStepUpForRecoveryGenerate(profile.accountId, token),
        );
        expect(again._tag === "Failure" ? again.failure.message : "accepted again").toBe(
          "Step-up token already used",
        );
      }).pipe(
        Effect.provide(createTestLayer()),
        Effect.ensuring(Effect.sync(() => vi.useRealTimers())),
      );
    });
  }
});

describe("verifyStepUpForRecoveryGenerate: purpose binding", () => {
  it.effect("rejects a purposeless token", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const profile = yield* registered("su-rec-nop@example.com", "surecnop");
      const stepUpToken = yield* mintStepUpToken(auth, profile.accountId, "otp");
      const { error: err, outcomes } = yield* refusedWith(
        auth.verifyStepUpForRecoveryGenerate(profile.accountId, stepUpToken),
      );
      expect(err._tag).toBe("AuthError");
      expect(outcomes).toEqual(["wrong_purpose"]);
    }).pipe(Effect.provide(cap.layer));
  });

  it.effect("rejects a token minted for a different purpose", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const profile = yield* registered("su-rec-cross@example.com", "sureccross");
      const stepUpToken = yield* stepUpThroughService(
        auth,
        profile.accountId,
        "email_change",
        cap.recorded,
      );
      const { error: err, outcomes } = yield* refusedWith(
        auth.verifyStepUpForRecoveryGenerate(profile.accountId, stepUpToken),
      );
      expect(err._tag).toBe("AuthError");
      expect(outcomes).toEqual(["wrong_purpose"]);
    }).pipe(Effect.provide(cap.layer));
  });
});

describe("verifyStepUpForAccountDelete: purpose binding", () => {
  it.effect("accepts a token minted with purpose account_delete", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const profile = yield* registered("su-del@example.com", "sudel");
      const stepUpToken = yield* stepUpThroughService(
        auth,
        profile.accountId,
        "account_delete",
        cap.recorded,
      );
      yield* auth.verifyStepUpForAccountDelete(profile.accountId, stepUpToken);
      const err = yield* Effect.flip(
        auth.verifyStepUpForAccountDelete(profile.accountId, stepUpToken),
      );
      expect(err._tag).toBe("AuthError");
    }).pipe(Effect.provide(cap.layer));
  });

  it.effect("rejects a purposeless token (confused-deputy reuse)", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const profile = yield* registered("su-del-noplan@example.com", "sudelnop");
      const stepUpToken = yield* mintStepUpToken(auth, profile.accountId, "otp");
      const { error: err, outcomes } = yield* refusedWith(
        auth.verifyStepUpForAccountDelete(profile.accountId, stepUpToken),
      );
      expect(err._tag).toBe("AuthError");
      expect(outcomes).toEqual(["wrong_purpose"]);
    }).pipe(Effect.provide(cap.layer));
  });

  it.effect("rejects a token minted for a different purpose", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const profile = yield* registered("su-del-cross@example.com", "sudelcross");
      const stepUpToken = yield* stepUpThroughService(
        auth,
        profile.accountId,
        "pulse_app_delete",
        cap.recorded,
      );
      const { error: err, outcomes } = yield* refusedWith(
        auth.verifyStepUpForAccountDelete(profile.accountId, stepUpToken),
      );
      expect(err._tag).toBe("AuthError");
      expect(outcomes).toEqual(["wrong_purpose"]);
    }).pipe(Effect.provide(cap.layer));
  });
});

describe("verifyStepUpForExternalPurpose", () => {
  const HELD_PASSKEY = {
    id: "pk_aaaaaaaaaaaa",
    provenance: "webauthn",
    createdAt: toEpochSeconds(now()) - 30 * 24 * 60 * 60,
  } as const;

  it.effect("returns the verified accountId for a matching purpose", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const profile = yield* registered("su-ext@example.com", "suext");
      const stepUpToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "passkey",
        "pulse_app_delete",
        HELD_PASSKEY,
      );
      const result = yield* auth.verifyStepUpForExternalPurpose(
        stepUpToken,
        "pulse_app_delete",
        profile.id,
      );
      expect(result.accountId).toBe(profile.accountId);
    }).pipe(Effect.provide(cap.layer));
  });

  it.effect("rejects a purpose mismatch", () => {
    const cap = makeEmailCapture();
    return Effect.gen(function* () {
      const profile = yield* registered("su-ext-x@example.com", "suextx");
      const stepUpToken = yield* mintStepUpToken(
        auth,
        profile.accountId,
        "passkey",
        "account_delete",
        HELD_PASSKEY,
      );
      const { error: err, outcomes } = yield* refusedWith(
        auth.verifyStepUpForExternalPurpose(stepUpToken, "pulse_app_delete", profile.id),
      );
      expect(err._tag).toBe("AuthError");
      expect(outcomes).toEqual(["wrong_purpose"]);
    }).pipe(Effect.provide(cap.layer));
  });
});

describe("a step-up token is bound to the session family that minted it", () => {
  const recording = () => {
    const claimed: string[] = [];
    const store = createInMemoryJtiStore();
    const svc = createAuthService({
      ...config,
      stepUpJtiStore: {
        consume: (jti, ttlMs) => {
          claimed.push(jti);
          return store.consume(jti, ttlMs);
        },
      },
    });
    return { svc, claimed };
  };

  const nowSec = () => toEpochSeconds(now());

  const insertSession = (
    accountId: string,
    familyId: string,
    row: Partial<typeof sessions.$inferInsert> = {},
  ) =>
    Effect.gen(function* () {
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.insert(sessions).values({
          id: crypto.randomUUID().replace(/-/g, "").repeat(2),
          accountId,
          familyId,
          expiresAt: nowSec() + 3600,
          createdAt: nowSec(),
          authenticatedAt: nowSec(),
          lastUsedAt: nowSec(),
          ...row,
        }),
      );
    });

  it.effect("refuses a token whose family's only session is restricted, and spends nothing", () => {
    const { svc } = recording();
    return Effect.gen(function* () {
      const profile = yield* svc.registerProfile("bind-r@example.com", "bindr");
      const familyId = "sfam_bindrestr1";
      yield* insertSession(profile.accountId, familyId, {
        expiresAt: nowSec() + 900,
        restrictedUntil: nowSec() + 900,
        restrictedAmr: "otp",
      });
      const token = yield* svc.issueStepUpToken(
        { accountId: profile.accountId, familyId },
        "otp",
        "recovery_generate",
      );
      let outcomes: string[] = [];
      const verified = vi.spyOn(metrics, "metricStepUpVerified");
      const refused = yield* Effect.flip(
        svc.verifyStepUpForRecoveryGenerate(profile.accountId, token),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            outcomes = verified.mock.calls.map(([result]) => result);
            verified.mockRestore();
          }),
        ),
      );
      expect(refused.message).toBe("Invalid step-up token");
      expect(outcomes).toEqual(["session_ended"]);

      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db
          .update(sessions)
          .set({ restrictedUntil: null, restrictedAmr: null })
          .where(eq(sessions.familyId, familyId)),
      );
      yield* svc.verifyStepUpForRecoveryGenerate(profile.accountId, token);
    }).pipe(Effect.provide(createTestLayer()));
  });

  it.effect(
    "refuses a token whose family's only session is past its expiry, and spends nothing",
    () => {
      const { svc } = recording();
      return Effect.gen(function* () {
        const profile = yield* svc.registerProfile("bind-x@example.com", "bindx");
        const familyId = "sfam_bindexpir1";
        yield* insertSession(profile.accountId, familyId, { expiresAt: nowSec() - 1 });
        const token = yield* svc.issueStepUpToken(
          { accountId: profile.accountId, familyId },
          "otp",
          "recovery_generate",
        );
        const refused = yield* Effect.flip(
          svc.verifyStepUpForRecoveryGenerate(profile.accountId, token),
        );
        expect(refused.message).toBe("Invalid step-up token");

        const { db } = yield* Db;
        yield* Effect.promise(() =>
          db
            .update(sessions)
            .set({ expiresAt: nowSec() + 3600 })
            .where(eq(sessions.familyId, familyId)),
        );
        yield* svc.verifyStepUpForRecoveryGenerate(profile.accountId, token);
      }).pipe(Effect.provide(createTestLayer()));
    },
  );

  it.effect("refuses a token that names no family, and claims nothing", () => {
    const { svc, claimed } = recording();
    return Effect.gen(function* () {
      const profile = yield* svc.registerProfile("bind-n@example.com", "bindn");
      yield* mintingSession(profile.accountId);
      const { SignJWT } = yield* Effect.tryPromise(() => import("jose"));
      const unbound = yield* Effect.tryPromise(() =>
        new SignJWT({
          sub: profile.accountId,
          aud: "osn-step-up",
          amr: ["otp"],
          jti: crypto.randomUUID(),
          purpose: "recovery_generate",
        })
          .setProtectedHeader({ alg: "ES256", kid: config.jwtKid })
          .setIssuer(config.issuerUrl)
          .setIssuedAt()
          .setExpirationTime("5m")
          .sign(config.jwtPrivateKey),
      );
      let outcomes: string[] = [];
      const verified = vi.spyOn(metrics, "metricStepUpVerified");
      const refused = yield* Effect.flip(
        svc.verifyStepUpForRecoveryGenerate(profile.accountId, unbound),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            outcomes = verified.mock.calls.map(([result]) => result);
            verified.mockRestore();
          }),
        ),
      );
      expect(refused.message).toBe("Invalid step-up token");
      expect(outcomes).toEqual(["invalid"]);
      expect(claimed).toEqual([]);
    }).pipe(Effect.provide(createTestLayer()));
  });

  it.effect("refuses a token whose family is another account's, and claims nothing", () => {
    const { svc, claimed } = recording();
    return Effect.gen(function* () {
      const mine = yield* svc.registerProfile("bind-a@example.com", "binda");
      const theirs = yield* svc.registerProfile("bind-b@example.com", "bindb");
      const { familyId } = yield* mintingSession(theirs.accountId);
      const token = yield* svc.issueStepUpToken(
        { accountId: mine.accountId, familyId },
        "otp",
        "recovery_generate",
      );
      const refused = yield* Effect.flip(
        svc.verifyStepUpForRecoveryGenerate(mine.accountId, token),
      );
      expect(refused.message).toBe("Invalid step-up token");
      expect(claimed).toEqual([]);
    }).pipe(Effect.provide(createTestLayer()));
  });

  it.effect("refuses a used token as session_ended once its family has ended", () => {
    const { svc } = recording();
    return Effect.gen(function* () {
      const profile = yield* svc.registerProfile("bind-u@example.com", "bindu");
      const minting = yield* mintingSession(profile.accountId);
      const token = yield* svc.issueStepUpToken(minting, "otp", "recovery_generate");
      yield* svc.verifyStepUpForRecoveryGenerate(profile.accountId, token);
      const { db } = yield* Db;
      yield* Effect.promise(() =>
        db.delete(sessions).where(eq(sessions.familyId, minting.familyId)),
      );

      let outcomes: string[] = [];
      const verified = vi.spyOn(metrics, "metricStepUpVerified");
      const refused = yield* Effect.flip(
        svc.verifyStepUpForRecoveryGenerate(profile.accountId, token),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            outcomes = verified.mock.calls.map(([result]) => result);
            verified.mockRestore();
          }),
        ),
      );
      expect(refused.message).toBe("Invalid step-up token");
      expect(outcomes).toEqual(["session_ended"]);
    }).pipe(Effect.provide(createTestLayer()));
  });

  it.effect("finds the family through its own index, not the account's", () => {
    const { svc } = recording();
    const { layer, db, captured } = createCapturingTestLayer();
    return Effect.gen(function* () {
      const profile = yield* svc.registerProfile("bind-i@example.com", "bindi");
      const token = yield* mintStepUpToken(svc, profile.accountId, "otp", "recovery_generate");
      captured.length = 0;
      yield* svc.verifyStepUpForRecoveryGenerate(profile.accountId, token);

      const lookup = captured.find((statement) => /"family_id" = \?/.test(statement.sql));
      expect(lookup).toBeDefined();
      const plan = (
        db.$client
          .query(`EXPLAIN QUERY PLAN ${lookup!.sql}`)
          .all(...(lookup!.params as never[])) as Array<{ detail: string }>
      ).map((row) => row.detail);
      expect(plan).toContainEqual(
        expect.stringMatching(/^SEARCH sessions USING INDEX sessions_family_idx /),
      );
      expect(plan.some((line) => /sessions_account_idx/.test(line))).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.effect("fails, claiming nothing, when the family cannot be read", () => {
    const { svc, claimed } = recording();
    const { layer, sqlite } = createTestLayerWithSqlite();
    return Effect.gen(function* () {
      const profile = yield* svc.registerProfile("bind-f@example.com", "bindf");
      const token = yield* mintStepUpToken(svc, profile.accountId, "otp", "recovery_generate");
      sqlite.run("DROP TABLE sessions");
      const failed = yield* Effect.flip(
        svc.verifyStepUpForRecoveryGenerate(profile.accountId, token),
      );
      expect(failed._tag).toBe("DatabaseError");
      expect(claimed).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
});
